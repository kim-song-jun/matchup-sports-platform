import { extractErrorCode, extractOperatorErrorMessage } from '@/lib/error-message';

/** Admin-roster and user-account guards whose server sentences are English; the operator needs the reason in Korean. */
const ADMIN_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  ALREADY_ADMIN: '이미 운영자예요.',
  LAST_OWNER: '마지막 최고운영자는 변경할 수 없어요. 다른 최고운영자를 먼저 지정해 주세요.',
  SELF_MODIFICATION: '본인 운영 권한은 직접 바꿀 수 없어요. 다른 최고운영자에게 요청해 주세요.',
  ADMIN_ACCOUNT_INACTIVE: '활성 상태가 아닌 회원 계정에는 운영자 권한을 줄 수 없어요.',
  SELF_LOCKOUT: '운영자 본인 계정은 직접 중지하거나 삭제할 수 없어요.',
  ADMIN_ACCESS_ACTIVE: '운영자 권한이 있는 계정이에요. 운영자 목록에서 권한을 먼저 회수해 주세요.',
};

/** Operator-screen error text for admin and user-account actions: the code's Korean reason first, then the server's own 4xx sentence. */
export function adminErrorMessage(err: unknown, fallback: string): string {
  const code = extractErrorCode(err);
  if (code !== null && Object.hasOwn(ADMIN_ERROR_MESSAGES, code)) return ADMIN_ERROR_MESSAGES[code];
  return extractOperatorErrorMessage(err, fallback);
}
