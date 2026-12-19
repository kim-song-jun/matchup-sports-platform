import { createHmac, randomBytes } from 'crypto';

export const SOLAPI_SEND_URL = 'https://api.solapi.com/messages/v4/send';

/** Solapi request signature: HMAC-SHA256(date + salt) keyed with the API secret. Shared by SMS and Kakao alimtalk. */
export function solapiAuthorization(apiKey: string, apiSecret: string): string {
  const date = new Date().toISOString();
  const salt = randomBytes(32).toString('hex');
  const signature = createHmac('sha256', apiSecret).update(date + salt).digest('hex');
  return `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
}
