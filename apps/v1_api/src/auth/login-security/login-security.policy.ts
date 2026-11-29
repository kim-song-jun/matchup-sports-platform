import { keyedHash } from '../../common/security/keyed-hash';

/** Every login-hardening threshold lives here so ops can retune them from production data in one place. */
export const LOGIN_SECURITY_POLICY = {
  /** An email with this many failures inside the window must pass an email code on its next login. */
  accountFailureThreshold: 3,
  accountFailureWindowMs: 15 * 60_000,

  /** Spray detection: at least `failureThreshold` failures across at least `accountThreshold` emails inside the window. */
  sprayWindowMs: 10 * 60_000,
  sprayFailureThreshold: 30,
  sprayAccountThreshold: 10,
  /** While the last detection is this recent, every email login needs an email code. */
  sprayActiveMs: 30 * 60_000,

  codeTtlMs: 5 * 60_000,
  maxCodeAttempts: 5,
  resendCooldownMs: 30_000,
  /** Codes issued or resent per email per 24h, decoys included. */
  sendCapPerDay: 5,
  sendCapWindowMs: 24 * 60 * 60_000,
  /** A challenge token stops working (resend included) this long after it was issued. */
  challengeMaxAgeMs: 30 * 60_000,

  attemptRetentionMs: 30 * 24 * 60 * 60_000,
  challengeRetentionMs: 7 * 24 * 60 * 60_000,
} as const;

export const LOGIN_SPRAY_ANOMALY_KIND = 'login_spray' as const;

/** Outbox event type the worker turns into a Slack message. */
export const SECURITY_LOGIN_ANOMALY_TYPE = 'SECURITY_LOGIN_ANOMALY';

const EMAIL_KEY_PURPOSE = 'teameet:login-attempt:email-key:v1';
const IP_KEY_PURPOSE = 'teameet:login-attempt:ip-key:v1';

/** Stable, non-reversible identifier of a normalized email for attempt counting. */
export function loginEmailKey(normalizedEmail: string): string {
  return keyedHash(EMAIL_KEY_PURPOSE, normalizedEmail);
}

export function loginIpKey(ip: string | undefined | null): string | null {
  const trimmed = ip?.trim();
  return trimmed ? keyedHash(IP_KEY_PURPOSE, trimmed) : null;
}

export interface LoginAttemptKeys {
  emailKey: string;
  ipKey: string | null;
}

export function loginAttemptKeys(normalizedEmail: string, ip: string | undefined | null): LoginAttemptKeys {
  return { emailKey: loginEmailKey(normalizedEmail), ipKey: loginIpKey(ip) };
}
