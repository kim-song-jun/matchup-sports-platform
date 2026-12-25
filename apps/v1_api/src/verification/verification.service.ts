import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, V1AuthProvider, V1VerificationChannel, V1VerificationPurpose } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, verifyPassword } from '../auth/password-hash';
import { releaseExpiredSignupPhone } from '../auth/empty-signup-account';
import { pendingAccountLinkClaims, signInThenLinkConflict } from '../auth/social-link-conflict';
import { isUnfinishedSocialSignup } from '../auth/social-signup-access';
import { V1AuthUser } from '../auth/v1-auth-user';
import { withdrawalPendingUntil } from '../users/withdrawal-grace';
import { SMS_EVENT_TYPE, SmsEventLogService } from './sms-event-log.service';
import type { OtpEmailPurpose } from './email/otp-email-template';
import { VerificationDispatcherService } from './verification-dispatcher.service';

const CODE_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
// 동일 번호로 유료 SMS 를 반복 발송하지 못하게 막는 재발송 쿨다운(대상 번호 기준).
const RESEND_COOLDOWN_MS = 30 * 1000;

/**
 * 발송 총량 상한(24시간 이동 창).
 *
 * 쿨다운은 **간격**만 벌릴 뿐 **총량**을 막지 못한다 -- 30초마다 계속 부르면 하루
 * 2,800건이 나간다. `requestPhone` 은 대상 번호가 요청자 소유인지 확인하지 않으므로
 * (소유 증명은 코드 입력 단계에서만 이뤄진다) 계정 하나로 임의의 제3자 번호에 유료
 * SMS 를 무제한 보낼 수 있었다.
 *
 * 컨트롤러의 `@Throttle` 만으로는 부족하다: IP 기준이라 회선을 바꾸면 우회되고,
 * `V1ThrottlerGuard` 가 NODE_ENV !== 'production' 이면 통째로 스킵한다. 그래서 실제
 * 방어선은 발송 기록(v1_verification_tokens) 을 세는 이 상한이고, `@Throttle` 은
 * 같은 형제 경로(auth/phone/issue)와 맞춘 1차 방어일 뿐이다.
 *
 * 값의 근거: 정상 사용자는 오타 정정·수신 실패를 감안해도 하루 몇 건이면 충분하다.
 * 번호를 바꿔 가며 뿌리는 것을 막으려면 요청자 기준 상한도 함께 있어야 한다.
 */
const SEND_QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_SENDS_PER_TARGET = 5;
const MAX_SENDS_PER_USER = 10;

/** 코드의 목적마다 보낼 메일 문구. 휴대폰 코드는 문구를 고르지 않는다. */
const EMAIL_PURPOSE_OF: Record<V1VerificationPurpose, OtpEmailPurpose> = {
  contact: 'verify',
  email_login_link: 'login_email_link',
  email_change: 'email_change',
};

/** 운영자 표(SMS·인증 실패)의 상세 칸 머리에 붙는 채널 이름. */
const CHANNEL_LABEL: Record<V1VerificationChannel, string> = { phone: '휴대폰', email: '이메일' };

@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: VerificationDispatcherService,
    private readonly smsEventLog: SmsEventLogService,
  ) {}

  async requestEmail(authUser: V1AuthUser) {
    const user = await this.loadUser(authUser.id);
    if (!user.email) {
      throw new BadRequestException({
        code: 'EMAIL_REQUIRED',
        message: '인증할 이메일이 없어요. 이메일을 먼저 등록해 주세요.',
      });
    }
    if (user.emailVerifiedAt) {
      return { sent: false, alreadyVerified: true, channel: 'email' as const };
    }
    this.assertEmailDeliverable('contact', user.email);
    await this.assertResendCooldown('email', user.email);
    // 상한은 issue() 안에서 잠금 아래 확인한다 — 이메일도 같은 상한을 쓴다(유료는
    // 아니지만 발신 도메인 평판을 태우고, 남의 주소로 반복 발송하는 괴롭힘 경로는 동일).
    return this.issue('email', user.id, user.email, 'contact');
  }

  async requestPhone(authUser: V1AuthUser, phone: string, requesterIp?: string | null) {
    const user = await this.loadUser(authUser.id);
    // An unfinished social signup may ask for a number somebody else holds. Saying so before the code is entered would
    // hand anyone the link token of whoever owns the number; `confirm` answers once the code proves they hold it.
    if (!isUnfinishedSocialSignup(user.onboardingStatus)) {
      const owner = await this.prisma.v1User.findFirst({
        where: { phone, id: { not: user.id } },
        select: { id: true },
      });
      if (owner) throw phoneConflict(user, owner.id);
    }
    if (user.phoneVerifiedAt && user.phone === phone) {
      return { sent: false, alreadyVerified: true, channel: 'phone' as const };
    }
    await this.assertResendCooldown('phone', phone);
    return this.issue('phone', user.id, phone, 'contact', requesterIp);
  }

  /**
   * 대상(번호·이메일) 기준 재발송 쿨다운 — 로그인 사용자가 임의 대상으로 유료 SMS·메일을 반복 발송하는 남용 차단.
   * 마지막 발송 기록은 발송 실패 시 `issue()` 가 지우므로 실패한 시도는 쿨다운을 걸지 않는다.
   * 쿨다운과 발송 상한은 목적을 가리지 않고 센다 — 막으려는 것은 코드의 종류가 아니라 그 대상에게 나간 메일·문자의 양이다.
   */
  private async assertResendCooldown(
    channel: V1VerificationChannel,
    target: string,
    db: Pick<Prisma.TransactionClient, 'v1VerificationToken'> = this.prisma,
  ) {
    const recent = await db.v1VerificationToken.findFirst({
      where: { channel, target },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (!recent || Date.now() - recent.createdAt.getTime() >= RESEND_COOLDOWN_MS) return;
    const retryAfter = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - recent.createdAt.getTime())) / 1000);
    await this.smsEventLog.record({
      eventType: SMS_EVENT_TYPE.RESEND_COOLDOWN,
      phone: target,
      detail: `${CHANNEL_LABEL[channel]} · 재발송 대기 ${retryAfter}초`,
    });
    throw new BadRequestException({
      code: 'VERIFICATION_RESEND_COOLDOWN',
      message: `잠시 후 다시 시도해 주세요. (${retryAfter}초 뒤에 다시 받을 수 있어요)`,
    });
  }

  /**
   * 24시간 이동 창 기준 발송 총량 확인. 대상(피해자가 될 수 있는 번호)과 요청자
   * 양쪽을 본다 -- 대상만 세면 번호를 바꿔 가며 뿌리는 것을 못 막고, 요청자만 세면
   * 여러 계정으로 한 번호를 때리는 것을 못 막는다.
   *
   * 세는 대상은 실제로 나간 발송이다: `issue()` 는 발송이 실패하면 방금 만든 토큰을
   * 지우므로(같은 파일), 남아 있는 행 = 실제로 보낸 건이다.
   */
  private async assertSendQuota(
    tx: Prisma.TransactionClient,
    channel: V1VerificationChannel,
    userId: string,
    target: string,
  ) {
    const since = new Date(Date.now() - SEND_QUOTA_WINDOW_MS);
    const [targetSends, userSends] = await Promise.all([
      tx.v1VerificationToken.count({ where: { channel, target, createdAt: { gte: since } } }),
      tx.v1VerificationToken.count({ where: { channel, userId, createdAt: { gte: since } } }),
    ]);
    if (targetSends < MAX_SENDS_PER_TARGET && userSends < MAX_SENDS_PER_USER) return;

    await this.smsEventLog.record({
      eventType: SMS_EVENT_TYPE.SEND_QUOTA_EXCEEDED,
      phone: target,
      detail: `${CHANNEL_LABEL[channel]} · 24시간 발송 상한 도달 (대상 ${targetSends}/${MAX_SENDS_PER_TARGET}, 요청자 ${userSends}/${MAX_SENDS_PER_USER})`,
    });
    throw new HttpException(
      {
        code: 'VERIFICATION_SEND_QUOTA_EXCEEDED',
        // 24시간 "이동 창"이라 실제 대기는 가장 오래된 발송이 창에서 빠질 때까지다 —
        // 항상 24시간을 기다려야 하는 것처럼 적으면 사실과 다르다.
        message: '인증번호를 너무 많이 요청했어요. 최대 24시간 뒤에 다시 시도할 수 있어요.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  async confirm(authUser: V1AuthUser, channel: V1VerificationChannel, code: string) {
    const token = await this.checkPendingCode(authUser.id, channel, 'contact', code);
    // The code proved the number is theirs; an expired, abandoned signup holding it no longer blocks the save below.
    if (channel === 'phone') await releaseExpiredSignupPhone(this.prisma, token.target, authUser.id);

    const now = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        if (channel === 'email') {
          const bound = await tx.v1User.updateMany({
            where: { id: authUser.id, email: token.target },
            data: { emailVerifiedAt: now },
          });
          if (bound.count !== 1) {
            throw new BadRequestException({
              code: 'VERIFICATION_TARGET_CHANGED',
              message: '인증할 이메일이 변경됐어요. 인증번호를 다시 받아 주세요.',
            });
          }
          await tx.v1AuthIdentity.updateMany({
            where: { userId: authUser.id, provider: V1AuthProvider.email, status: 'active' },
            data: { email: token.target, providerUserKey: token.target },
          });
        } else {
          await tx.v1User.update({
            where: { id: authUser.id },
            data: { phoneVerifiedAt: now, phone: token.target },
          });
        }
        const consumed = await tx.v1VerificationToken.updateMany({
          where: { id: token.id, consumedAt: null },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) {
          throw new ConflictException({
            code: 'ALREADY_PROCESSED',
            message: '이미 사용된 인증번호예요. 인증번호를 다시 받아 주세요.',
          });
        }
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        if (channel === 'email') {
          throw new ConflictException({ code: 'EMAIL_CONFLICT', message: '이미 다른 계정에서 사용 중인 이메일이에요.' });
        }
        // The holder may have claimed the number a moment ago; without one there is no account to link to.
        const holder = await this.prisma.v1User.findFirst({
          where: { phone: token.target, id: { not: authUser.id } },
          select: { id: true, accountStatus: true },
        });
        // The code just proved the number is theirs, so saying that a withdrawal is holding it leaks nothing.
        const pendingWithdrawal =
          holder?.accountStatus === 'withdrawal_pending'
            ? { withdrawalPendingUntil: await withdrawalPendingUntil(this.prisma, holder) }
            : undefined;
        throw phoneConflict(await this.loadUser(authUser.id), holder?.id, pendingWithdrawal);
      }
      throw error;
    }

    const refreshed = await this.loadUser(authUser.id);
    return {
      verified: true,
      channel,
      verification: {
        emailVerified: Boolean(refreshed.emailVerifiedAt),
        phoneVerified: Boolean(refreshed.phoneVerifiedAt),
      },
    };
  }

  /**
   * 사용자의 가장 최근 미사용 코드를 대조한다 — 만료·시도 상한·불일치는 여기서 거절하고, 맞으면 그 토큰을 돌려준다
   * (소비는 호출자가 자기 쓰기와 함께 한다). 같은 목적으로 보낸 코드만 본다.
   */
  private async checkPendingCode(userId: string, channel: V1VerificationChannel, purpose: V1VerificationPurpose, code: string) {
    const token = await this.prisma.v1VerificationToken.findFirst({
      where: { userId, channel, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!token) {
      throw new BadRequestException({
        code: 'VERIFICATION_NO_PENDING',
        message: '유효한 인증 요청이 없어요. 인증번호를 다시 받아 주세요.',
      });
    }
    // 인증 실패 기록은 email 채널에서도 남긴다("인증 실패" 트래킹이 목적) — 다만 저장
    // 컬럼은 번호 끝 4자리(phoneMasked)라, 전화번호 형태가 아닌 이메일 대상은 항상
    // '****' 로 마스킹된다(로컬파트 숫자 유출 방지). 어느 채널인지는 detail 로 구분한다.
    // 시도는 대조보다 먼저, 상한 조건을 단 한 번의 갱신으로 예약한다 — 읽고 나서 올리면 동시 추측이 상한을 넘긴다.
    let attemptCount: number;
    try {
      ({ attemptCount } = await this.prisma.v1VerificationToken.update({
        where: { id: token.id, attemptCount: { lt: MAX_ATTEMPTS } },
        data: { attemptCount: { increment: 1 } },
        select: { attemptCount: true },
      }));
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) throw error;
      await this.smsEventLog.record({
        eventType: SMS_EVENT_TYPE.TOO_MANY_ATTEMPTS,
        phone: token.target,
        detail: `${CHANNEL_LABEL[channel]} · 인증 시도 ${MAX_ATTEMPTS}회 초과`,
      });
      throw new BadRequestException({
        code: 'VERIFICATION_TOO_MANY_ATTEMPTS',
        message: '시도 횟수를 초과했어요. 인증번호를 다시 받아 주세요.',
      });
    }

    const matches = await verifyPassword(code, token.codeHash);
    if (!matches) {
      await this.smsEventLog.record({
        eventType: SMS_EVENT_TYPE.CODE_MISMATCH,
        phone: token.target,
        detail: `${CHANNEL_LABEL[channel]} · 인증 시도 ${attemptCount}/${MAX_ATTEMPTS}`,
      });
      throw new BadRequestException({
        code: 'VERIFICATION_CODE_MISMATCH',
        message: '인증번호가 올바르지 않아요.',
      });
    }
    return token;
  }

  /**
   * 로그인한 계정에 이메일 로그인을 추가하기 위해, 아직 이 계정의 것이 아닌 주소로 인증번호를 보낸다.
   * 주소를 다른 계정이 쓰는지·계정이 추가할 수 있는 상태인지는 호출자가 이미 확인했다. 여기서는 발송 쿨다운·총량 상한만 건다.
   */
  requestEmailLinkCode(userId: string, email: string) {
    return this.requestPurposeEmailCode(userId, email, 'email_login_link');
  }

  /** `requestEmailLinkCode` 로 보낸 코드를 대조해 소비하고, 코드를 받은 주소를 돌려준다. */
  consumeEmailLinkCode(userId: string, code: string): Promise<string> {
    return this.consumePurposeCode(userId, 'email_login_link', code);
  }

  /** 계정 이메일을 바꾸기 위해 새 주소로 인증번호를 보낸다. 주소 충돌·계정 상태·최근 로그인은 호출자가 이미 확인했다. */
  requestEmailChangeCode(userId: string, email: string) {
    return this.requestPurposeEmailCode(userId, email, 'email_change');
  }

  /** `requestEmailChangeCode` 로 보낸 코드를 대조해 소비하고, 코드를 받은 주소를 돌려준다. */
  consumeEmailChangeCode(userId: string, code: string): Promise<string> {
    return this.consumePurposeCode(userId, 'email_change', code);
  }

  /**
   * 이 주소로 코드를 전할 길이 없으면 아무도 이 단계를 끝낼 수 없다. 주소를 보고 판정한다 — 코드를 응답에 싣는 개발 환경도
   * 시험 주소에만 그렇게 하므로, 메일 발송이 없는 환경에서 실제 주소는 여기서 거절된다.
   */
  private assertEmailDeliverable(purpose: V1VerificationPurpose, email: string) {
    try {
      this.dispatcher.assertDeliveryAvailable('email', email);
    } catch (err) {
      this.logger.error(`${purpose} code requested but email delivery is not configured for this address (SES_REGION/EMAIL_FROM)`);
      throw err;
    }
  }

  /** 로그인한 계정이 아직 자기 것으로 증명하지 않은 주소로 보내는 목적별 인증번호. 쿨다운·24시간 발송 상한은 목적과 무관하게 센다. */
  private async requestPurposeEmailCode(userId: string, email: string, purpose: Exclude<V1VerificationPurpose, 'contact'>) {
    this.assertEmailDeliverable(purpose, email);
    await this.assertResendCooldown('email', email);
    const issued = await this.issue('email', userId, email, purpose);
    return {
      sent: true as const,
      maskedTarget: issued.target,
      expiresInSeconds: CODE_TTL_MS / 1000,
      resendAvailableInSeconds: RESEND_COOLDOWN_MS / 1000,
      ...(issued.devCode === undefined ? {} : { devCode: issued.devCode }),
    };
  }

  /** 같은 목적으로 보낸 가장 최근 이메일 코드를 대조해 한 번만 소비하고, 코드를 받은 주소를 돌려준다. */
  private async consumePurposeCode(userId: string, purpose: Exclude<V1VerificationPurpose, 'contact'>, code: string): Promise<string> {
    const token = await this.checkPendingCode(userId, 'email', purpose, code);
    const consumed = await this.prisma.v1VerificationToken.updateMany({
      where: { id: token.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw new ConflictException({
        code: 'ALREADY_PROCESSED',
        message: '이미 사용된 인증번호예요. 인증번호를 다시 받아 주세요.',
      });
    }
    return token.target;
  }

  private async issue(
    channel: V1VerificationChannel,
    userId: string,
    target: string,
    purpose: V1VerificationPurpose,
    requesterIp?: string | null,
  ) {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const codeHash = await hashPassword(code);

    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    // 문자는 하루 상한에 한 통을 잡은 뒤에 이 트랜잭션이 돈다 — 상한이 거절하면 이전 코드를 폐기하지 않는다.
    const createToken = () =>
      this.prisma.$transaction(async (tx) => {
        // 상한 확인과 토큰 생성 사이에 다른 요청이 끼어들면 상한이 무의미해진다 --
        // 병렬로 N 개를 던지면 전부 "아직 여유 있음"을 읽고 통과한다. 확인과 기록을 한
        // 트랜잭션에 묶고 advisory lock 으로 직렬화한다(형제 레인들과 같은 방식:
        // attendance.service.ts / guest-recruitment.service.ts 의 lockIdempotencyScope).
        //
        // 상한이 둘(대상 번호 / 요청자)이므로 잠금도 둘이다. 대상 하나만 잠그면 같은
        // 사용자가 **서로 다른 번호로** 병렬 요청할 때 요청자 상한이 그대로 레이스로
        // 뚫린다. 순서는 항상 요청자 → 대상으로 고정한다 -- 모든 호출부가 같은 순서로
        // 잡으면 서로를 기다리는 고리(교착)가 생기지 않는다.
        const userScope = JSON.stringify(['verification-send-user', channel, userId]);
        const targetScope = JSON.stringify(['verification-send-target', channel, target]);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userScope}, 0))`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${targetScope}, 0))`;
        // 잠금 밖의 쿨다운 확인은 빠른 거절일 뿐이다 — 같은 대상으로 동시에 들어온 요청은 둘 다 그걸 통과하므로 잠금 아래에서 다시 본다.
        await this.assertResendCooldown(channel, target, tx);
        await this.assertSendQuota(tx, channel, userId, target);
        // 새 코드는 같은 목적의 이전 코드만 폐기한다 — 다른 흐름이 보낸 코드는 그대로 쓸 수 있어야 한다.
        await tx.v1VerificationToken.updateMany({
          where: { userId, channel, purpose, consumedAt: null },
          data: { consumedAt: new Date() },
        });
        return tx.v1VerificationToken.create({
          data: { userId, channel, purpose, target, codeHash, expiresAt },
        });
      });

    let created: { id: string } | null = null as { id: string } | null;
    try {
      await this.dispatcher.send(channel, target, code, {
        emailPurpose: EMAIL_PURPOSE_OF[purpose],
        userId,
        requesterIp,
        beforeDelivery: async () => {
          created = await createToken();
        },
      });
    } catch (err) {
      // 발송 실패 시 방금 만든 토큰을 삭제해, 사용자가 재발송 쿨다운(대상 번호 기준)에 걸리지 않고 즉시 재요청할 수 있게 한다.
      if (created) await this.prisma.v1VerificationToken.deleteMany({ where: { id: created.id } });
      throw err;
    }

    return {
      sent: true,
      channel,
      target: maskTarget(channel, target),
      // 프론트가 서버 TTL 기준으로 카운트다운하도록 만료 시각을 내려준다(클라이언트 하드코딩 드리프트 방지).
      expiresAt: expiresAt.toISOString(),
      ...((await this.dispatcher.mayEchoCode({ channel, address: target, userId })) ? { devCode: code } : {}),
    };
  }

  private async loadUser(id: string) {
    const user = await this.prisma.v1User.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        phone: true,
        emailVerifiedAt: true,
        phoneVerifiedAt: true,
        onboardingStatus: true,
        authIdentities: { where: { status: 'active' }, select: { provider: true, providerUserKey: true } },
      },
    });
    if (!user) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: '사용자를 찾을 수 없어요.' });
    }
    return user;
  }
}

/**
 * A number held by another account. For a social signup that has not finished, the holder is the person's own
 * existing account, so the way forward is to sign in there and link the provider; anyone else just picks another number.
 */
function phoneConflict(
  user: {
    id: string;
    onboardingStatus: string;
    authIdentities: { provider: string; providerUserKey: string }[];
  },
  holderUserId: string | undefined,
  pendingWithdrawal?: { withdrawalPendingUntil: string | null },
) {
  if (holderUserId !== undefined && isUnfinishedSocialSignup(user.onboardingStatus)) {
    const claims = pendingAccountLinkClaims(user.id, user.authIdentities);
    if (claims) return signInThenLinkConflict('PHONE_CONFLICT', claims, [holderUserId], pendingWithdrawal);
  }
  return new ConflictException({
    code: 'PHONE_CONFLICT',
    message: '이미 다른 계정에서 사용 중인 번호예요.',
  });
}

function maskTarget(channel: V1VerificationChannel, target: string) {
  if (channel === 'email') {
    const [local, domain] = target.split('@');
    if (!domain) return '***';
    return `${local.slice(0, 2)}***@${domain}`;
  }
  return target.length >= 4 ? `***${target.slice(-4)}` : '***';
}
