import { extractErrorCode, extractErrorMessage, isGloballyHandledError } from '@/lib/error-message';

export type InvitationActionError = {
  message: string;
  /** 이미 처리되거나 취소돼 더 누를 수 없는 초대 — 목록을 다시 불러와야 한다. */
  settled: boolean;
};

/**
 * 수락·거절 실패 문구. 서버는 이 코드들의 메시지를 영어로 주므로(TEAM_FULL 만 한국어)
 * 코드별로 문구를 정하고, TEAM_FULL 만 서버 문구를 그대로 쓴다.
 * 전역 안내 창이 이미 떠 있는 게이트 오류면 null.
 */
export function describeInvitationActionError(err: unknown, action: 'accept' | 'decline'): InvitationActionError | null {
  if (isGloballyHandledError(err)) return null;
  switch (extractErrorCode(err)) {
    case 'TEAM_FULL':
      return { message: extractErrorMessage(err, '정원이 다 찬 팀이라 초대를 수락할 수 없어요.'), settled: false };
    case 'TEAM_NOT_ACTIVE':
      return { message: '지금은 활동하지 않는 팀이라 초대를 수락할 수 없어요.', settled: false };
    case 'STATE_CONFLICT':
    case 'NOT_FOUND':
      return { message: '이미 처리됐거나 취소된 초대예요. 목록을 새로 불러왔어요.', settled: true };
    case 'PERMISSION_DENIED':
      return { message: '나에게 온 초대만 처리할 수 있어요.', settled: false };
    default:
      return {
        message: `초대를 ${action === 'accept' ? '수락' : '거절'}하지 못했어요. 잠시 후 다시 시도해 주세요.`,
        settled: false,
      };
  }
}
