import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { isQuietHour } from '../../common/quiet-hours';
import { PrismaService } from '../../prisma/prisma.service';
import { alimtalkRecipientPhone } from './alimtalk-recipient';
import { alimtalkVariables, type AlimtalkRequest } from './alimtalk-request';
import { SolapiAlimtalkSender } from './solapi-alimtalk-sender';

export type AlimtalkOutcome =
  | 'disabled'
  | 'push_delivered'
  | 'quiet_hours'
  | 'no_link'
  | 'ineligible'
  | 'not_allowlisted'
  | 'already_claimed'
  | 'sent'
  | 'failed';

/** Stored in `alimtalk_result_code` when the recipient is outside `ALIMTALK_RECIPIENT_ALLOWLIST`. */
export const ALIMTALK_NOT_ALLOWLISTED_CODE = 'NOT_ALLOWLISTED';

export interface AlimtalkFallbackInput {
  readonly userId: string;
  readonly notificationId: string;
  /** In-app path of the notification (its deep link); the button opens it. */
  readonly linkPath: string | undefined;
  /** Web pushes plus app-device pushes the push services accepted for this notification. */
  readonly pushDelivered: number;
  readonly request: AlimtalkRequest;
  readonly now?: Date;
}

/**
 * Sends the alimtalk for a notification whose push reached no device. Recipients must have the notification's
 * category switched on, a verified phone number and an active account; nothing goes out between 21:00 and 09:00 KST,
 * matching the reminder scan's rest. A notification row is claimed with a conditional update before the send, so a
 * retried job or two concurrent deliveries send it once. Never throws: alimtalk failures do not touch the
 * notification or the job that created it.
 */
@Injectable()
export class AlimtalkService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: SolapiAlimtalkSender,
    @InjectPinoLogger(AlimtalkService.name) private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    const reason = this.sender.disabledReason;
    if (reason === 'not_configured') this.logger.warn('Kakao alimtalk not configured (SOLAPI_KAKAO_*) — alimtalk disabled');
    if (reason === 'allowlist_required') {
      this.logger.warn('ALIMTALK_REQUIRE_ALLOWLIST is set but ALIMTALK_RECIPIENT_ALLOWLIST is empty — alimtalk disabled');
    }
  }

  async sendIfPushMissed(input: AlimtalkFallbackInput): Promise<AlimtalkOutcome> {
    try {
      return await this.deliver(input);
    } catch (err: unknown) {
      this.logger.warn({ notificationId: input.notificationId, err }, 'alimtalk delivery failed');
      return 'failed';
    }
  }

  private async deliver(input: AlimtalkFallbackInput): Promise<AlimtalkOutcome> {
    if (!this.sender.enabled) return 'disabled';
    if (input.pushDelivered > 0) return 'push_delivered';
    const now = input.now ?? new Date();
    if (isQuietHour(now)) return 'quiet_hours';
    if (input.linkPath === undefined || !input.linkPath.startsWith('/')) return 'no_link';

    const user = await this.prisma.v1User.findUnique({
      where: { id: input.userId },
      select: {
        phone: true,
        phoneVerifiedAt: true,
        accountStatus: true,
        deletedAt: true,
        profile: { select: { nickname: true, displayName: true } },
        notificationPreference: { select: { matchEnabled: true, teamMatchEnabled: true } },
      },
    });
    const phone = user === null ? null : alimtalkRecipientPhone(user);
    if (user === null || phone === null || user.notificationPreference?.[input.request.prefField] === false) return 'ineligible';

    const allowed = this.sender.isRecipientAllowed(phone);
    const claimed = await this.prisma.v1Notification.updateMany({
      where: { id: input.notificationId, recipientUserId: input.userId, alimtalkAttemptedAt: null },
      data: allowed ? { alimtalkAttemptedAt: now } : { alimtalkAttemptedAt: now, alimtalkResultCode: ALIMTALK_NOT_ALLOWLISTED_CODE },
    });
    if (claimed.count !== 1) return 'already_claimed';
    if (!allowed) return 'not_allowlisted';

    const name = user.profile?.nickname ?? user.profile?.displayName ?? '회원';
    const result = await this.sender.send(phone, input.request.template, alimtalkVariables(input.request, name, input.linkPath));
    await this.prisma.v1Notification.update({
      where: { id: input.notificationId },
      data: { alimtalkResultCode: result.code },
    });
    if (!result.accepted) {
      this.logger.warn({ notificationId: input.notificationId, code: result.code }, 'alimtalk rejected');
      return 'failed';
    }
    return 'sent';
  }
}
