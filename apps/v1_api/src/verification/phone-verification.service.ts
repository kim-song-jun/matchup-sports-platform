import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, verifyPassword } from '../auth/password-hash';
import { releaseExpiredSignupPhone } from '../auth/empty-signup-account';
import { findPhoneRegistration } from './phone-registered';
import { isPhoneVerificationEnforced } from './phone-verification-access';
import { issuePhoneProofToken, type PhoneProofPurpose } from './phone-proof-token';
import { SMS_EVENT_TYPE, SmsEventLogService } from './sms-event-log.service';
import { VerificationDispatcherService } from './verification-dispatcher.service';

const CODE_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
// 동일 번호로 유료 SMS 를 반복 발송(SMS 폭탄·과금 남용)하지 못하게 막는 재발송 쿨다운.
const RESEND_COOLDOWN_MS = 30 * 1000;

/**
 * 회원가입 전(pre-account) 공개 휴대폰 인증 — MT SMS OTP.
 * userId 가 없으므로 phone 기준 V1PhoneVerificationChallenge(codeHash) 로 코드를 발급/대조한다.
 * 성공 시 issueProof() 로 proofToken 을 발급해 register 에서 재검증한다.
 */
@Injectable()
export class PhoneVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: VerificationDispatcherService,
    private readonly smsEventLog: SmsEventLogService,
  ) {}

  /**
   * 휴대폰 인증 강제 여부(register/social 게이팅). 인증은 핵심 anti-abuse 통제이므로 **fail-closed** —
   * 기본적으로 항상 필수다. SOLAPI 시크릿 누락 같은 설정 실수가 인증을 조용히 선택사항으로 만들지
   * 못하도록, 비활성화는 명시적 환경변수(V1_PHONE_VERIFICATION_DISABLED=true)로만 허용한다(비상용 opt-out).
   * (이 경우 issueChallenge 는 provider 미설정이면 503 SMS_NOT_CONFIGURED 로 실패하므로, 시크릿이
   *  없으면 가입이 진행되지 못하고 막힌다.)
   */
  get enabled(): boolean {
    return isPhoneVerificationEnforced();
  }

  async issueChallenge(phone: string, requesterIp?: string | null): Promise<{ expiresAt: string; devCode?: string }> {
    await this.assertResendCooldown(phone);
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const codeHash = await hashPassword(code);
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);

    let stored = false as boolean;
    try {
      await this.dispatcher.send('phone', phone, code, {
        requesterIp,
        beforeDelivery: async () => {
          await this.prisma.v1PhoneVerificationChallenge.upsert({
            where: { phone },
            update: { codeHash, expiresAt, attemptCount: 0, verifiedAt: null },
            create: { phone, codeHash, expiresAt },
          });
          stored = true;
        },
      });
    } catch (err) {
      // 발송 실패 시 방금 만든 챌린지를 정리해, 사용자가 재발송 쿨다운에 걸리지 않고 즉시 재요청할 수 있게 한다.
      if (stored) await this.prisma.v1PhoneVerificationChallenge.deleteMany({ where: { phone } });
      throw err;
    }

    const echo = await this.dispatcher.mayEchoCode({ channel: 'phone', address: phone });
    return { expiresAt: expiresAt.toISOString(), ...(echo ? { devCode: code } : {}) };
  }

  async verifyCode(phone: string, code: string): Promise<boolean> {
    const challenge = await this.prisma.v1PhoneVerificationChallenge.findUnique({ where: { phone } });
    if (!challenge || challenge.expiresAt.getTime() < Date.now()) throw noPendingChallenge();
    const attemptCount = await this.reserveAttempt(phone, challenge.codeHash);
    // verifiedAt 여부와 무관하게 항상 제출된 코드를 codeHash 와 대조한다 — verifiedAt 만으로 단락하면
    // 번호만 아는 쪽이 임의 코드로 proofToken 을 가져갈 수 있다.
    const matches = await verifyPassword(code, challenge.codeHash);
    if (!matches) {
      await this.smsEventLog.record({
        eventType: SMS_EVENT_TYPE.CODE_MISMATCH,
        phone,
        detail: `pre-account 인증 시도 ${attemptCount}/${MAX_ATTEMPTS}`,
      });
      throw new BadRequestException({
        code: 'VERIFICATION_CODE_MISMATCH',
        message: '인증번호가 올바르지 않아요.',
      });
    }

    // 정답은 시도로 세지 않는다(예약을 돌려준다) — 올바른 코드 재제출은 상한과 무관하게 멱등 성공한다.
    // codeHash 를 조건에 둬서, 대조하는 사이 새 번호가 발급됐으면 옛 번호로 새 챌린지를 검증하지 않는다.
    const settled = await this.prisma.v1PhoneVerificationChallenge.updateMany({
      where: { phone, codeHash: challenge.codeHash },
      data: { attemptCount: { decrement: 1 }, verifiedAt: challenge.verifiedAt ?? new Date() },
    });
    if (settled.count === 0) throw noPendingChallenge();
    return true;
  }

  /**
   * 대조보다 먼저 시도 한 번을 원자적으로 예약한다. 대조 뒤에 세면 상한을 넘긴 뒤에 낸 정답이 통과하고,
   * 동시에 보낸 추측들이 모두 낡은 횟수를 읽어 상한을 넘긴다. 읽은 챌린지(codeHash)에 묶어, 그사이 새로
   * 발급된 번호의 시도를 옛 번호 제출이 깎지 않게 한다.
   */
  private async reserveAttempt(phone: string, codeHash: string): Promise<number> {
    try {
      const reserved = await this.prisma.v1PhoneVerificationChallenge.update({
        where: { phone, codeHash, attemptCount: { lt: MAX_ATTEMPTS } },
        data: { attemptCount: { increment: 1 } },
        select: { attemptCount: true },
      });
      return reserved.attemptCount;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) throw error;
      const current = await this.prisma.v1PhoneVerificationChallenge.findUnique({ where: { phone }, select: { codeHash: true } });
      if (current?.codeHash !== codeHash) throw noPendingChallenge();
      await this.smsEventLog.record({
        eventType: SMS_EVENT_TYPE.TOO_MANY_ATTEMPTS,
        phone,
        detail: `pre-account 인증 시도 ${MAX_ATTEMPTS}회 초과`,
      });
      throw new BadRequestException({
        code: 'VERIFICATION_TOO_MANY_ATTEMPTS',
        message: '시도 횟수를 초과했어요. 인증번호를 다시 받아 주세요.',
      });
    }
  }

  /**
   * Only answer this after verifyCode() has proven the caller holds the number. A number held by an expired,
   * abandoned social signup is released first, so it is reported as free.
   */
  async lookupRegistration(phone: string) {
    await releaseExpiredSignupPhone(this.prisma, phone);
    return findPhoneRegistration(this.prisma, phone);
  }

  issueProof(phone: string, purpose: PhoneProofPurpose = 'signup'): string {
    return issuePhoneProofToken(phone, purpose);
  }

  // 마지막 발송 시각 = expiresAt - CODE_TTL_MS (verify 는 expiresAt 를 바꾸지 않으므로 신뢰 가능).
  // 쿨다운 내 재발송은 429 성격의 에러로 막아 동일 번호 유료 SMS 남용을 차단한다.
  private async assertResendCooldown(phone: string): Promise<void> {
    const existing = await this.prisma.v1PhoneVerificationChallenge.findUnique({
      where: { phone },
      select: { expiresAt: true },
    });
    if (!existing) return;
    const elapsed = Date.now() - (existing.expiresAt.getTime() - CODE_TTL_MS);
    if (elapsed < RESEND_COOLDOWN_MS) {
      const retryAfter = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
      await this.smsEventLog.record({
        eventType: SMS_EVENT_TYPE.RESEND_COOLDOWN,
        phone,
        detail: `pre-account 재발송 쿨다운 ${retryAfter}초 남음`,
      });
      throw new BadRequestException({
        code: 'VERIFICATION_RESEND_COOLDOWN',
        message: `잠시 후 다시 시도해 주세요. (${retryAfter}초 뒤에 다시 받을 수 있어요)`,
      });
    }
  }
}

function noPendingChallenge(): BadRequestException {
  return new BadRequestException({
    code: 'VERIFICATION_NO_PENDING',
    message: '유효한 인증 요청이 없어요. 인증번호를 다시 받아 주세요.',
  });
}
