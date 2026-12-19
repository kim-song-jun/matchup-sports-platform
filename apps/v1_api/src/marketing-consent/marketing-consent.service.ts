import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, V1MarketingConsentSource } from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { scheduleMarketingConsentReconfirm } from '../jobs/marketing-consent/marketing-consent-reconfirm.service';
import { NotificationsService, type NotificationEventType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  formatKstKoreanDateTime,
  MARKETING_TERMS_POLICY_CODE,
  nextMarketingReconfirmDueAt,
} from './marketing-consent-policy';

type DeliveredNotification = NonNullable<Awaited<ReturnType<NotificationsService['createInTransaction']>>>;

/** A committed consent change whose result notice still has to be pushed after the transaction. */
export interface PendingMarketingConsentNotice {
  readonly userId: string;
  readonly type: NotificationEventType;
  readonly notification: DeliveredNotification;
}

export interface MarketingConsentState {
  readonly marketingEnabled: boolean;
  readonly consentedAt: string | null;
  readonly source: V1MarketingConsentSource | null;
  readonly nextReconfirmDueAt: string | null;
}

export function toMarketingConsentState(
  preference: {
    marketingEnabled: boolean;
    marketingConsentedAt?: Date | null;
    marketingConsentSource?: V1MarketingConsentSource | null;
  } | null,
  now: Date = new Date(),
): MarketingConsentState {
  const consentedAt = preference?.marketingConsentedAt ?? null;
  return {
    marketingEnabled: preference?.marketingEnabled ?? false,
    consentedAt: consentedAt?.toISOString() ?? null,
    source: preference?.marketingConsentSource ?? null,
    nextReconfirmDueAt: consentedAt ? nextMarketingReconfirmDueAt(consentedAt, now).toISOString() : null,
  };
}

/**
 * Records one consent change: append the event, mirror it onto the preference row (the only place
 * senders read), schedule the 2-year reconfirmation or close the signup terms record, and leave the
 * result notice in the inbox. Everything happens in the caller's transaction.
 */
export async function applyMarketingConsentChange(
  tx: Prisma.TransactionClient,
  notifications: Pick<NotificationsService, 'createInTransaction'>,
  input: {
    userId: string;
    enabled: boolean;
    source: V1MarketingConsentSource;
    termsDocumentId: string | null;
    at: Date;
  },
): Promise<PendingMarketingConsentNotice | null> {
  const { userId, enabled, source, termsDocumentId, at } = input;
  const event = await tx.v1MarketingConsentEvent.create({
    data: { userId, decision: enabled ? 'granted' : 'withdrawn', source, termsDocumentId, occurredAt: at },
    select: { id: true },
  });
  const consent = {
    marketingEnabled: enabled,
    marketingConsentedAt: enabled ? at : null,
    marketingConsentSource: enabled ? source : null,
  };
  await tx.v1NotificationPreference.upsert({
    where: { userId },
    update: consent,
    create: { userId, ...consent },
  });
  if (enabled) {
    await scheduleMarketingConsentReconfirm(tx, { userId, consentedAt: at, cycle: 1 });
  } else {
    await revokeSignupMarketingTerms(tx, userId, event.id, at);
  }
  const type: NotificationEventType = enabled ? 'marketing_consent_granted' : 'marketing_consent_withdrawn';
  const notification = await notifications.createInTransaction(tx, userId, type, {
    vars: { when: formatKstKoreanDateTime(at) },
    businessKey: `marketing-consent:${event.id}`,
  });
  return notification === null ? null : { userId, type, notification };
}

/** Pushes a committed result notice. Never throws — the inbox row is already stored. */
export function deliverMarketingConsentNotice(
  notifications: Pick<NotificationsService, 'deliverCreated'>,
  notice: PendingMarketingConsentNotice | null,
): void {
  if (notice === null) return;
  notifications.deliverCreated(notice.userId, notice.type, notice.notification);
}

/** A withdrawal also closes an accepted signup document, so the terms history never reads "agreed" while sending is off. */
async function revokeSignupMarketingTerms(
  tx: Prisma.TransactionClient,
  userId: string,
  eventId: string,
  at: Date,
): Promise<void> {
  const latest = await tx.v1ManagedTermsConsentEvent.findFirst({
    where: { userId, context: 'signup', document: { policy: { code: MARKETING_TERMS_POLICY_CODE } } },
    orderBy: [{ decidedAt: 'desc' }, { recordedAt: 'desc' }],
    select: { documentId: true, decision: true },
  });
  if (latest?.decision !== 'accepted') return;
  await tx.v1ManagedTermsConsentEvent.create({
    data: {
      documentId: latest.documentId,
      userId,
      context: 'signup',
      decision: 'revoked',
      decidedAt: at,
      source: 'web',
      versionVerified: true,
      dedupeKey: `web:marketing-withdrawn:${userId}:${eventId}`,
    },
  });
}

@Injectable()
export class MarketingConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Settings toggle. Repeating the current state records nothing and sends no notice. */
  async update(user: V1AuthUser, enabled: boolean): Promise<MarketingConsentState & { processedAt: string }> {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Account cannot be modified' });
    }
    const at = new Date();
    const { preference, notice } = await this.prisma.$transaction(async (tx) => {
      await tx.v1NotificationPreference.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } });
      // Serialises two taps on the toggle so each change is recorded exactly once.
      await tx.$queryRaw`SELECT id FROM v1_notification_preferences WHERE user_id = ${user.id} FOR UPDATE`;
      const current = await tx.v1NotificationPreference.findUniqueOrThrow({ where: { userId: user.id } });
      const unchanged = enabled
        ? current.marketingEnabled && current.marketingConsentedAt !== null
        : !current.marketingEnabled;
      if (unchanged) return { preference: current, notice: null };
      const pending = await applyMarketingConsentChange(tx, this.notifications, {
        userId: user.id,
        enabled,
        source: 'settings',
        termsDocumentId: null,
        at,
      });
      const next = await tx.v1NotificationPreference.findUniqueOrThrow({ where: { userId: user.id } });
      return { preference: next, notice: pending };
    });
    deliverMarketingConsentNotice(this.notifications, notice);
    return { ...toMarketingConsentState(preference, at), processedAt: at.toISOString() };
  }
}
