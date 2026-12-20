import type { TeamMatchDetailViewModel } from './team-matches.types';

/** The recruiting list a viewer who cannot apply here is sent to (`recruitingOnly` is the server filter). */
export const OPEN_TEAM_MATCHES_HREF = '/team-matches?recruitingOnly=1';

type MatchState = Pick<TeamMatchDetailViewModel['match'], 'apiStatus' | 'closed' | 'live' | 'completionPending' | 'league'>;

/** The game is under way or over — the cases where its own teams only came to watch. */
export function isTeamMatchInPlayOrOver(mode: TeamMatchDetailViewModel['mode'], match: MatchState): boolean {
  return mode === 'cancelled'
    || Boolean(match.live)
    || Boolean(match.completionPending)
    || match.apiStatus === 'completed'
    || match.apiStatus === 'expired'
    || match.apiStatus === 'cancelled';
}

/**
 * Why a viewer cannot apply to this match, or null while applying is still possible. Only the match's own
 * state counts: whether this particular viewer may apply (sport, team, login) stays with the apply button.
 */
export function teamMatchUnavailableReason(mode: TeamMatchDetailViewModel['mode'], match: MatchState): string | null {
  if (mode === 'cancelled' || match.apiStatus === 'cancelled') return '취소된 팀매치라 신청할 수 없어요';
  if (match.live) return '지금 경기 중이라 신청은 끝났어요';
  if (match.completionPending) return '경기가 끝나 결과를 확인하고 있어요';
  if (match.apiStatus === 'completed') return '끝난 경기라 신청할 수 없어요';
  if (match.apiStatus === 'expired') return '경기 시간이 지나 신청할 수 없어요';
  // League fixtures have no application at all; `closed` there only means the opponent is fixed.
  if (match.league && match.closed) return '리그 경기라 따로 신청하지 않아요';
  if (match.closed) return match.apiStatus === 'matched' ? '상대 팀이 정해져 신청이 끝났어요' : '신청이 마감된 팀매치예요';
  return null;
}
