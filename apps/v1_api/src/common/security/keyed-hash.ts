import { createHmac, randomBytes } from 'node:crypto';
import { V1SessionConfigurationError } from '../../auth/v1-session';

const MINIMUM_SECRET_LENGTH = 32;

let processLocalSecret: Buffer | undefined;

/**
 * Production boot already refuses a session secret shorter than 32 characters, so the throw below only
 * guards direct callers. Outside production a missing secret gets a per-process random key instead of a
 * public constant: keys stay unlinkable to their inputs and merely reset on restart.
 */
function keyedHashSecret(): string | Buffer {
  const secret = process.env.V1_SESSION_SECRET;
  if (secret && secret.length >= MINIMUM_SECRET_LENGTH) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new V1SessionConfigurationError('V1_SESSION_SECRET must contain at least 32 characters in production');
  }
  processLocalSecret ??= randomBytes(32);
  return processLocalSecret;
}

/**
 * Stable, non-reversible identifier for counting by an email, phone number or IP without storing it.
 * Each `purpose` derives its own key, so the same value hashed for two purposes cannot be joined.
 */
export function keyedHash(purpose: string, value: string): string {
  const purposeKey = createHmac('sha256', keyedHashSecret()).update(purpose).digest();
  return createHmac('sha256', purposeKey).update(value).digest('base64url');
}
