import { KST_OFFSET_MS } from '../common/kst-datetime';

/**
 * Managed terms policy code that makes a signup-context optional policy the marketing consent item.
 * Operators create the policy in the admin terms screen; without a published document the signup step shows nothing.
 */
export const MARKETING_TERMS_POLICY_CODE = 'signup_marketing';

/** Consent is reconfirmed every 2 years from the consent date (정보통신망법 시행령 제62조의3). */
export const MARKETING_RECONFIRM_INTERVAL_YEARS = 2;
export const MARKETING_RECONFIRM_LEAD_DAYS = 30;
const RECONFIRM_SEND_HOUR_KST = 10;

function kstDateParts(at: Date) {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), day: shifted.getUTCDate() };
}

/** KST midnight of the `cycle`-th 2-year anniversary of the consent date. */
export function marketingReconfirmDueAt(consentedAt: Date, cycle: number): Date {
  const { year, month, day } = kstDateParts(consentedAt);
  return new Date(Date.UTC(year + MARKETING_RECONFIRM_INTERVAL_YEARS * cycle, month, day) - KST_OFFSET_MS);
}

/** When the `cycle`-th reconfirmation notice goes out: 10:00 KST, 30 days before the anniversary. */
export function marketingReconfirmNoticeAt(consentedAt: Date, cycle: number): Date {
  const { year, month, day } = kstDateParts(consentedAt);
  return new Date(
    Date.UTC(year + MARKETING_RECONFIRM_INTERVAL_YEARS * cycle, month, day - MARKETING_RECONFIRM_LEAD_DAYS, RECONFIRM_SEND_HOUR_KST)
      - KST_OFFSET_MS,
  );
}

/** The anniversary whose notice has not gone out yet at `now`. */
export function nextMarketingReconfirmDueAt(consentedAt: Date, now: Date): Date {
  let cycle = 1;
  while (marketingReconfirmNoticeAt(consentedAt, cycle).getTime() <= now.getTime()) cycle += 1;
  return marketingReconfirmDueAt(consentedAt, cycle);
}

/** "2026년 12월 19일" */
export function formatKstKoreanDate(at: Date): string {
  const { year, month, day } = kstDateParts(at);
  return `${year}년 ${month + 1}월 ${day}일`;
}

/** "2026년 12월 19일 14:32" */
export function formatKstKoreanDateTime(at: Date): string {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${formatKstKoreanDate(at)} ${hh}:${mm}`;
}

/**
 * Whether advertising may go out. A bare `marketingEnabled=true` without a recorded consent (rows from
 * before consent was recorded) is not consent, so every response reports it as off.
 */
export function hasMarketingConsent(
  preference: { marketingEnabled: boolean; marketingConsentedAt?: Date | null } | null | undefined,
): boolean {
  return Boolean(preference?.marketingEnabled && preference.marketingConsentedAt);
}
