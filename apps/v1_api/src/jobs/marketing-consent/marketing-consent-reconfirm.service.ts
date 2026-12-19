import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  formatKstKoreanDate,
  marketingReconfirmNoticeAt,
} from '../../marketing-consent/marketing-consent-policy';
import { notificationCopyFor } from '../../notifications/notifications.service';
import type { PushDeliverySummary, WebPushService } from '../../notifications/web-push.service';
import type { SmsSender } from '../../verification/sms/sms-sender';
import type { GameOperationHandler } from '../v1-game-operations-worker.service';

export const MARKETING_CONSENT_RECONFIRM_TYPE = 'MARKETING_CONSENT_RECONFIRM';

/**
 * Text-message top-up for members with no reachable push device. Off unless
 * MARKETING_RECONFIRM_SMS_ENABLED=true: the wording waits for legal review.
 */
export function marketingReconfirmSmsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MARKETING_RECONFIRM_SMS_ENABLED?.trim().toLowerCase() === 'true';
}

export function buildMarketingReconfirmSmsText(consentedAt: Date): string {
  return [
    '[팀밋] 광고성 정보 수신 동의 확인 안내',
    `${formatKstKoreanDate(consentedAt)}에 팀밋 앱 푸시 광고 수신에 동의했어요. 계속 받으려면 그대로 두면 돼요.`,
    '그만 받으려면 팀밋 앱 내 정보 › 알림 설정에서 끄세요.',
  ].join('\n');
}

/**
 * Queues the `cycle`-th reconfirmation notice for one consent. The key carries the consent time, so a
 * withdrawal followed by a new consent starts a separate chain and the old one finds itself stale.
 */
export async function scheduleMarketingConsentReconfirm(
  tx: Prisma.TransactionClient,
  input: { userId: string; consentedAt: Date; cycle: number },
): Promise<void> {
  const consentedAt = input.consentedAt.toISOString();
  const businessKey = `marketing-consent-reconfirm:${input.userId}:${consentedAt}:${input.cycle}`;
  const availableAt = marketingReconfirmNoticeAt(input.consentedAt, input.cycle);
  const payload = JSON.stringify({ userId: input.userId, consentedAt, cycle: input.cycle });
  await tx.$executeRaw`
    INSERT INTO v1_outbox_events (id, business_key, aggregate_type, aggregate_id, type, payload, available_at, status, attempts, retry_generation, version, created_at, updated_at)
    VALUES (${randomUUID()}, ${businessKey}, 'USER', ${input.userId}, ${MARKETING_CONSENT_RECONFIRM_TYPE}, ${payload}::jsonb, ${availableAt}, 'PENDING'::"V1OutboxStatus", 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT (business_key) DO NOTHING
  `;
}

type ReconfirmPayload = { userId: string; consentedAt: string; cycle: number };

function totalDelivered(summary: PushDeliverySummary): number {
  return summary.delivered + summary.native.delivered;
}

export class MarketingConsentReconfirmService {
  private readonly logger = new Logger(MarketingConsentReconfirmService.name);

  constructor(
    private readonly webPush?: Pick<WebPushService, 'sendToUser'>,
    private readonly sms?: SmsSender,
    private readonly smsEnabled: boolean = marketingReconfirmSmsEnabled(),
  ) {}

  readonly handler: GameOperationHandler = async (claim, tx) => {
    const { userId, consentedAt, cycle } = this.payload(claim.payload);
    const user = await tx.v1User.findUnique({
      where: { id: userId },
      select: {
        accountStatus: true,
        phone: true,
        notificationPreference: { select: { marketingEnabled: true, marketingConsentedAt: true } },
      },
    });
    const preference = user?.notificationPreference;
    // Withdrawn, re-consented (a newer chain exists) or the account is gone: this chain ends here.
    if (
      user === null
      || user.accountStatus !== 'active'
      || !preference?.marketingEnabled
      || preference.marketingConsentedAt?.toISOString() !== consentedAt
    ) return;

    const consentDate = new Date(consentedAt);
    await scheduleMarketingConsentReconfirm(tx, { userId, consentedAt: consentDate, cycle: cycle + 1 });

    const copy = notificationCopyFor('marketing_consent_reconfirm', 'system', null, {
      when: formatKstKoreanDate(consentDate),
    });
    const businessKey = `marketing-consent-reconfirm:${consentedAt}:${cycle}:${userId}`;
    const existing = await tx.v1Notification.findUnique({ where: { businessKey }, select: { id: true } });
    if (existing !== null) return;
    const notification = await tx.v1Notification.create({
      data: {
        recipientUserId: userId,
        targetType: 'system',
        targetId: null,
        title: copy.title,
        body: copy.defaultBody,
        deepLink: copy.deepLink,
        businessKey,
      },
      select: { id: true },
    });

    const send = () => this.deliver({ userId, phone: user.phone, consentDate, notificationId: notification.id, copy });
    if (claim.afterCommit === undefined) {
      await send();
      return;
    }
    claim.afterCommit.push(send);
  };

  private async deliver(input: {
    userId: string;
    phone: string | null;
    consentDate: Date;
    notificationId: string;
    copy: { title: string; defaultBody: string; deepLink: string | null };
  }): Promise<void> {
    let delivered = 0;
    if (this.webPush) {
      try {
        const summary = await this.webPush.sendToUser(input.userId, {
          notificationId: input.notificationId,
          title: input.copy.title,
          body: input.copy.defaultBody,
          url: input.copy.deepLink ?? undefined,
        });
        delivered = totalDelivered(summary);
      } catch (error: unknown) {
        this.logger.warn(`marketing reconfirm push failed (user=${input.userId}): ${String(error)}`);
      }
    }
    if (delivered > 0 || !this.smsEnabled) return;
    if (!this.sms?.enabled || !input.phone) {
      this.logger.warn(`marketing reconfirm reached no push device and no text message could be sent (user=${input.userId})`);
      return;
    }
    try {
      await this.sms.send(input.phone, buildMarketingReconfirmSmsText(input.consentDate));
    } catch (error: unknown) {
      // The sender already logged the provider failure; the inbox notice stays.
      this.logger.warn(`marketing reconfirm text message failed (user=${input.userId}): ${String(error)}`);
    }
  }

  private payload(payload: unknown): ReconfirmPayload {
    const value = payload as Partial<ReconfirmPayload> | null;
    if (
      typeof value !== 'object'
      || value === null
      || typeof value.userId !== 'string'
      || value.userId.length === 0
      || typeof value.consentedAt !== 'string'
      || Number.isNaN(Date.parse(value.consentedAt))
      || typeof value.cycle !== 'number'
      || !Number.isInteger(value.cycle)
      || value.cycle < 1
    ) {
      throw new Error('MARKETING_CONSENT_RECONFIRM payload requires userId, consentedAt and a positive cycle');
    }
    return { userId: value.userId, consentedAt: value.consentedAt, cycle: value.cycle };
  }
}
