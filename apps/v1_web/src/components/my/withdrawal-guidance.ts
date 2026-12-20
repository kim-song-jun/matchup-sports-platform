import { extractErrorCode, extractErrorDetails, extractErrorMessage } from '@/lib/error-message';

/** 개인정보처리방침 3·7절의 탈퇴 유예기간과 같은 값이어야 한다. */
export const WITHDRAWAL_GRACE_NOTICE =
  '탈퇴를 요청하면 30일 뒤 계정과 개인정보가 삭제돼요. 그 전에 다시 로그인하면 직접 취소할 수 있어요. 다만 신청할 때 빠진 팀과 경기 명단은 돌아오지 않아요.';

export type WithdrawalResolveLink = { href: string; label: string };

export type WithdrawalErrorGuidance = {
  title: string;
  message: string;
  /**
   * Where the user can clear the blocker; empty when the app cannot. A blocker with a path hides the e-mail deletion
   * route, which next to it would read as a way around the block.
   */
  resolve: readonly WithdrawalResolveLink[];
};

const MY_TEAMS: WithdrawalResolveLink = { href: '/my/teams', label: '내 팀 보기' };
// Hosted and joined matches are different lists: the blocking match is only on the one that matches the user's role in it.
const MY_CREATED_MATCHES: WithdrawalResolveLink = { href: '/my/matches/created', label: '내가 만든 매치 보기' };
const MY_JOINED_MATCHES: WithdrawalResolveLink = { href: '/my/matches/joined', label: '참여한 매치 보기' };

/** `details.roles` of WITHDRAWAL_BLOCKED_ACTIVE_MATCH. An answer without a usable role points at both lists rather than guess one. */
function matchResolveLinks(error: unknown): readonly WithdrawalResolveLink[] {
  const details = extractErrorDetails(error);
  const roles = details && typeof details === 'object' && Array.isArray((details as { roles?: unknown }).roles)
    ? (details as { roles: unknown[] }).roles
    : [];
  const links = [
    ...(roles.includes('host') ? [MY_CREATED_MATCHES] : []),
    ...(roles.includes('participant') ? [MY_JOINED_MATCHES] : []),
  ];
  return links.length > 0 ? links : [MY_CREATED_MATCHES, MY_JOINED_MATCHES];
}

export function getWithdrawalErrorGuidance(error: unknown): WithdrawalErrorGuidance {
  const message = extractErrorMessage(error, '탈퇴 요청을 접수하지 못했어요. 잠시 후 다시 시도해 주세요.');

  switch (extractErrorCode(error)) {
    case 'WITHDRAWAL_BLOCKED_ACTIVE_MATCH':
      return { title: '진행 중인 매치를 먼저 정리해 주세요', message, resolve: matchResolveLinks(error) };
    case 'WITHDRAWAL_BLOCKED_TEAM_AUTHORITY':
      return { title: '팀 관리 권한을 먼저 넘겨 주세요', message, resolve: [MY_TEAMS] };
    case 'ADMIN_WITHDRAWAL_FORBIDDEN':
      return { title: '운영자 권한을 먼저 해제해 주세요', message, resolve: [] };
    default:
      return { title: '탈퇴 요청을 접수하지 못했어요', message, resolve: [] };
  }
}
