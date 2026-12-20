import { extractErrorCode, extractErrorMessage } from '@/lib/error-message';

/** 개인정보처리방침 3·7절의 탈퇴 유예기간과 같은 값이어야 한다. */
export const WITHDRAWAL_GRACE_NOTICE =
  '탈퇴를 요청하면 30일 뒤 계정과 개인정보가 삭제돼요. 그 전에 다시 로그인하면 직접 취소할 수 있어요. 다만 신청할 때 빠진 팀과 경기 명단은 돌아오지 않아요.';

export type WithdrawalErrorGuidance = {
  title: string;
  message: string;
  /**
   * Where the user can clear the blocker; null when the app cannot. A blocker with a path hides the e-mail deletion
   * route, which next to it would read as a way around the block.
   */
  resolve: { href: string; label: string } | null;
};

const MY_TEAMS = { href: '/my/teams', label: '내 팀 보기' } as const;
const MY_JOINED_MATCHES = { href: '/my/matches/joined', label: '매치 보기' } as const;

export function getWithdrawalErrorGuidance(error: unknown): WithdrawalErrorGuidance {
  const message = extractErrorMessage(error, '탈퇴 요청을 접수하지 못했어요. 잠시 후 다시 시도해 주세요.');

  switch (extractErrorCode(error)) {
    case 'WITHDRAWAL_BLOCKED_ACTIVE_MATCH':
      return { title: '진행 중인 매치를 먼저 정리해 주세요', message, resolve: MY_JOINED_MATCHES };
    case 'WITHDRAWAL_BLOCKED_TEAM_AUTHORITY':
      return { title: '팀 관리 권한을 먼저 넘겨 주세요', message, resolve: MY_TEAMS };
    case 'ADMIN_WITHDRAWAL_FORBIDDEN':
      return { title: '운영자 권한을 먼저 해제해 주세요', message, resolve: null };
    default:
      return { title: '탈퇴 요청을 접수하지 못했어요', message, resolve: null };
  }
}
