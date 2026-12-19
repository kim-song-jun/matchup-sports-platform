import { Injectable } from '@nestjs/common';
import { SOLAPI_SEND_URL, solapiAuthorization } from '../../verification/sms/solapi-auth';
import type { AlimtalkTemplate } from './alimtalk-request';

const SOLAPI_TIMEOUT_MS = 8000;

const TEMPLATE_ENV: Readonly<Record<AlimtalkTemplate, string>> = {
  day_before: 'SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE',
  fixture_schedule: 'SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE',
};

const ALLOWLIST_ENV = 'ALIMTALK_RECIPIENT_ALLOWLIST';
const REQUIRE_ALLOWLIST_ENV = 'ALIMTALK_REQUIRE_ALLOWLIST';

/** Why alimtalk is off. `null` means it can send. */
export type AlimtalkDisabledReason = 'not_configured' | 'allowlist_required';

/** Result of one send. `code` is what gets stored on the notification row: never a phone number or message text. */
export interface AlimtalkSendResult {
  readonly accepted: boolean;
  readonly code: string;
}

/**
 * Kakao alimtalk through the Solapi account that already sends verification texts. Enabled only when the API key,
 * secret, sender number, Kakao sender profile (pfId) and every template id are set. `disableSms` is always on: a
 * failed alimtalk is never replaced by a paid text message.
 *
 * `ALIMTALK_RECIPIENT_ALLOWLIST` (comma-separated numbers) limits sending to those numbers. Any non-empty value
 * restricts, even one with no readable number, so a typo never opens it to everyone. Only the alpha compose sets
 * `ALIMTALK_REQUIRE_ALLOWLIST=true`, which turns alimtalk off while the list is empty.
 */
@Injectable()
export class SolapiAlimtalkSender {
  private env(name: string): string {
    return process.env[name]?.trim() ?? '';
  }

  get disabledReason(): AlimtalkDisabledReason | null {
    const configured = ['SOLAPI_API_KEY', 'SOLAPI_API_SECRET', 'SOLAPI_SENDER_NUMBER', 'SOLAPI_KAKAO_PF_ID', ...Object.values(TEMPLATE_ENV)].every(
      (name) => this.env(name).length > 0,
    );
    if (!configured) return 'not_configured';
    return this.env(REQUIRE_ALLOWLIST_ENV) === 'true' && this.env(ALLOWLIST_ENV).length === 0 ? 'allowlist_required' : null;
  }

  get enabled(): boolean {
    return this.disabledReason === null;
  }

  /** Whether this number may receive alimtalk. Numbers compare by digits, so `010-1234-5678` equals `01012345678`. */
  isRecipientAllowed(phone: string): boolean {
    const list = this.env(ALLOWLIST_ENV);
    if (list.length === 0) return true;
    const digits = phone.replace(/\D/g, '');
    return list.split(',').some((entry) => {
      const allowed = entry.replace(/\D/g, '');
      return allowed.length > 0 && allowed === digits;
    });
  }

  /** Never throws: a timeout, network error or rejection comes back as a code. */
  async send(to: string, template: AlimtalkTemplate, variables: Record<string, string>): Promise<AlimtalkSendResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SOLAPI_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(SOLAPI_SEND_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: solapiAuthorization(this.env('SOLAPI_API_KEY'), this.env('SOLAPI_API_SECRET')),
        },
        body: JSON.stringify({
          message: {
            to: to.replace(/\D/g, ''),
            from: this.env('SOLAPI_SENDER_NUMBER'),
            kakaoOptions: {
              pfId: this.env('SOLAPI_KAKAO_PF_ID'),
              templateId: this.env(TEMPLATE_ENV[template]),
              variables,
              disableSms: true,
            },
          },
        }),
        signal: controller.signal,
      });
    } catch {
      return { accepted: false, code: controller.signal.aborted ? 'TIMEOUT' : 'NETWORK' };
    } finally {
      clearTimeout(timer);
    }
    // Only the provider's status/error code is kept: the response body can echo the recipient number.
    const body = (await res.json().catch(() => null)) as { statusCode?: unknown; errorCode?: unknown } | null;
    const providerCode = typeof body?.errorCode === 'string' ? body.errorCode : typeof body?.statusCode === 'string' ? body.statusCode : null;
    const code = providerCode === null ? String(res.status) : `${res.status}:${providerCode}`.slice(0, 64);
    return { accepted: res.ok, code };
  }
}
