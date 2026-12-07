import type { V1GameRosterSummary, V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import { teamGameDetailHref, teamGameRosterHref } from '@/lib/team-game-links';

/**
 * 팀 경기("다가오는 경기") 한 줄의 명단 상태와 입구 — 팀 상세 일정 탭의 달력 목록(`team-schedule-calendar.tsx`)이 쓴다.
 * 예전에는 이 파일이 팀 상세의 "다가오는 경기" 카드를 그렸는데, 일정 탭 E안(2026-12-03)에서 경기·훈련·이벤트가 한 목록으로
 * 합쳐지며 카드는 없어지고 규칙만 남았다(Task 179 팀 A, Task 180 G7).
 * 대회·리그는 계산된 경기 명단 요약 → 경기 명단 화면, 친선은 명단 제출 여부 → 명단(팀장·매니저만).
 * 팀원도 경기 상세와 대회·리그 명단을 보기 전용으로 연다. 출전하는 경기에만 "내 출전" 칩(서버 판정).
 */
export type UpcomingGameStatusTone = 'ok' | 'warn' | 'muted';

export const UPCOMING_GAME_STATUS_COLOR: Record<UpcomingGameStatusTone, string> = {
  ok: 'var(--green700)',
  warn: 'var(--orange700)',
  muted: 'var(--text-caption)',
};

export function upcomingGameRosterStatus(game: V1TeamUpcomingGame): { text: string; tone: UpcomingGameStatusTone } {
  if (game.competitionKind === 'FRIENDLY') {
    // "명단 제출"은 할 일(버튼 이름)로도 읽혀 완료 상태가 흐렸다(L15) — 상태는 "제출 완료 / 제출 전".
    // 친선도 리그·대회와 같은 말 "명단"을 쓴다(2026-12-07 이름 통일 — 예전엔 "참석명단").
    return game.lineupState === 'DONE'
      ? { text: '명단 제출 완료', tone: 'ok' }
      : { text: '명단 제출 전', tone: 'warn' };
  }
  if (game.rosterSummary === null) return { text: '참가 명단 확정 전', tone: 'muted' };
  return { text: formatRosterSummary(game.rosterSummary), tone: 'ok' };
}

/** "10명 출전 · 1명 빠짐 · 결장 1명 · 출전정지 1명" — 0 인 항목은 뺀다. */
export function formatRosterSummary(summary: V1GameRosterSummary): string {
  const parts = [`${summary.participating}명 출전`];
  if (summary.excluded > 0) parts.push(`${summary.excluded}명 빠짐`);
  if (summary.unavailable > 0) parts.push(`결장 ${summary.unavailable}명`);
  if (summary.suspended > 0) parts.push(`출전정지 ${summary.suspended}명`);
  return parts.join(' · ');
}

/**
 * 경기 상세는 누구나, 명단은 열 수 있는 사람에게만 낸다(`lib/team-game-links.ts` 가 홈 카드와 같은 규칙을 쥔다).
 * 팀장·매니저의 명단 버튼은 고치러 가는 입구라 "명단"(친선도 같은 말), 팀원은 보기 전용이라 "명단 보기"다.
 */
export function upcomingGameLinks(teamId: string, game: V1TeamUpcomingGame, canManage: boolean): { href: string; label: string }[] {
  const target = { competitionKind: game.competitionKind, competitionId: game.tournamentId, teamMatchId: game.teamMatchId };
  const detail = teamGameDetailHref(target);
  const roster = teamGameRosterHref({
    ...target,
    teamId,
    gameId: game.gameId,
    rosterAvailable: game.rosterSummary !== null,
    canManage,
  });
  const rosterLabel = canManage ? '명단' : '명단 보기';
  return [
    ...(detail !== null ? [{ href: detail, label: '경기 상세' }] : []),
    ...(roster !== null ? [{ href: roster, label: rosterLabel }] : []),
  ];
}
