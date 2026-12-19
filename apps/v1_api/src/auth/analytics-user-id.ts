import { createHmac } from 'node:crypto';

export const GA_USER_ID_ENABLED_ENV = 'GA_USER_ID_ENABLED';
export const GA_USER_ID_SECRET_ENV = 'GA_USER_ID_SECRET';

/** Same floor as the session secret: a short key makes the pseudonym guessable from the member's UUID. */
const MIN_KEY_LENGTH = 32;

/**
 * The only member identifier the web may hand to Google Analytics: HMAC-SHA256 of the member UUID under a
 * server-only key, so neither the UUID nor anything derived from it without the key reaches GA. The key is
 * separate from V1_SESSION_SECRET on purpose; rotating it re-keys every member in GA.
 *
 * Null while the switch is not exactly `true` or the key is missing or short, which keeps the web from sending
 * any `user_id` before the privacy policy that lists it is published.
 */
export function analyticsUserId(userId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env[GA_USER_ID_ENABLED_ENV]?.trim().toLowerCase() !== 'true') return null;
  const key = env[GA_USER_ID_SECRET_ENV]?.trim();
  if (!key || key.length < MIN_KEY_LENGTH) return null;
  return createHmac('sha256', key).update(userId).digest('hex');
}
