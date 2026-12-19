import type { Prisma } from '@prisma/client';
import { isQuietHour } from '../common/quiet-hours';

/**
 * Shared rules for advertising sends (정보통신망법 제50조). Campaign senders build every advertising
 * push through these so the "(광고)" prefix, sender name, opt-out line and recipient filter cannot drift apart.
 */
export const ADVERTISING_TITLE_PREFIX = '(광고)';
export const ADVERTISING_SENDER_NAME = '팀밋';
export const ADVERTISING_OPT_OUT_NOTICE = '수신거부: 내 정보 › 알림 설정';

/**
 * Members an advertising message may go to: active accounts holding a recorded consent.
 * `marketingConsentedAt` is required as well as the flag, so a flag set without a consent record never counts.
 */
export function advertisingRecipientWhere(): Prisma.V1UserWhereInput {
  return {
    accountStatus: 'active',
    deletedAt: null,
    notificationPreference: { is: { marketingEnabled: true, marketingConsentedAt: { not: null } } },
  };
}

/** "(광고) 팀밋 · {title}". A prefix the author already typed is replaced, not doubled. */
export function advertisingTitle(title: string): string {
  const leading = new RegExp(`^(?:\\(광고\\)\\s*|${ADVERTISING_SENDER_NAME}\\s*·\\s*)+`);
  const core = title.trim().replace(leading, '');
  return `${ADVERTISING_TITLE_PREFIX} ${ADVERTISING_SENDER_NAME} · ${core}`;
}

/** Body with the opt-out line as its last line. */
export function advertisingBody(body: string): string {
  const core = body.trimEnd();
  if (core.endsWith(ADVERTISING_OPT_OUT_NOTICE)) return core;
  return core.length === 0 ? ADVERTISING_OPT_OUT_NOTICE : `${core}\n${ADVERTISING_OPT_OUT_NOTICE}`;
}

/** Advertising never goes out 21:00–09:00 KST; there is no separate night consent (S10). */
export function advertisingSendAllowedAt(at: Date): boolean {
  return !isQuietHour(at);
}
