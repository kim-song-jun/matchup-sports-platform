import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { assertEmailFree } from '../auth/email-holder';
import { assertRecentLogin } from '../auth/link-caller-guards';
import { normalizeEmail } from '../auth/normalize-email';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { VerificationService } from '../verification/verification.service';
import type { EmailChangeRequestDto, EmailChangeVerifyDto } from './dto/email-change.dto';
import { EMAIL_CHANGE_TOKEN_TTL_SECONDS, issueEmailChangeToken } from './email-change-token';

/**
 * The two steps before `PATCH /me/profile` may change the account email: mail a code to the new address, check it.
 * The session proves the account and the mailed code proves the address; the profile save then spends the token.
 *
 * `request` is the only step that checks how recent the sign-in is (every account); the 10 minutes the `emailChangeToken` lives bound
 * the window for the save.
 */
@Injectable()
export class EmailChangeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verification: VerificationService,
  ) {}

  /** `sessionAgeSeconds` is null when the request has no cookie session (non-production header identity). */
  async requestCode(user: V1AuthUser, dto: EmailChangeRequestDto, sessionAgeSeconds: number | null) {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '지금 계정 상태에서는 정보를 바꿀 수 없어요.' });
    }
    // Every account, not only a password account whose login ID this is: a verified email also lets Kakao/Apple attach
    // themselves to the account, so a stolen old session must not be able to point it at the thief's mailbox.
    assertRecentLogin(sessionAgeSeconds, 'email_change');
    const email = normalizeEmail(dto.email);

    const caller = await this.prisma.v1User.findUnique({ where: { id: user.id }, select: { email: true } });
    if (!caller) throw new NotFoundException({ code: 'NOT_FOUND', message: '계정을 찾지 못했어요. 다시 로그인해 주세요.' });
    if (caller.email !== null && normalizeEmail(caller.email) === email) {
      throw new BadRequestException({ code: 'EMAIL_UNCHANGED', message: '지금 쓰는 이메일과 같아요.' });
    }
    await assertEmailFree(this.prisma, user.id, email);

    return this.verification.requestEmailChangeCode(user.id, email);
  }

  async verifyCode(userId: string, dto: EmailChangeVerifyDto) {
    const email = await this.verification.consumeEmailChangeCode(userId, dto.code);
    return { emailChangeToken: issueEmailChangeToken(userId, email), expiresInSeconds: EMAIL_CHANGE_TOKEN_TTL_SECONDS };
  }
}
