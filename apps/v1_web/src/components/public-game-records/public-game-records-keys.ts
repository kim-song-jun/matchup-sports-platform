import type { TeamRecordCategory } from './types';

/**
 * Apart from use-public-game-records.ts on purpose: lib/query-keys.ts is in the root bundle and imports these keys,
 * so they must not drag the hooks (and what the hooks import) along. Identity-independent reads — no sweep on login.
 */
export const publicGameRecordsKeys = {
  all: ['v1', 'public-game-records'] as const,
  schedule: (tournamentId: string, filters: { round?: string; groupId?: string }) =>
    [...publicGameRecordsKeys.all, 'schedule', tournamentId, filters] as const,
  match: (tournamentId: string, fixtureId: string) =>
    [...publicGameRecordsKeys.all, 'match', tournamentId, fixtureId] as const,
  teamRecords: (teamId: string, season: string | undefined, type: TeamRecordCategory | null) =>
    [...publicGameRecordsKeys.all, 'team-records', teamId, season ?? null, type] as const,
  userRecords: (userId: string, season: string | undefined, type: TeamRecordCategory | null, teamId?: string) =>
    [...publicGameRecordsKeys.all, 'user-records', userId, season ?? null, type, teamId ?? null] as const,
  /** 필터 없는 한 건짜리 조회 — 팀별 합계·시즌 목록(필터 선택지)과 내 팀 카드의 `내 기록` 줄이 같이 읽는다. */
  userRecordsOverview: (userId: string) => [...publicGameRecordsKeys.all, 'user-records-overview', userId] as const,
  /** 팀 기록 탭의 선수 기록 — 팀원 전용이지만 같은 기록 묶음에 둔다(신원 전환 때 `v1` 접두사로 함께 지워진다). */
  teamPlayerRecords: (teamId: string, season: string | undefined, type: TeamRecordCategory | null) =>
    [...publicGameRecordsKeys.all, 'team-player-records', teamId, season ?? null, type] as const,
  playerRecords: (tournamentId: string) =>
    [...publicGameRecordsKeys.all, 'player-records', tournamentId] as const,
  /** 리그 하나의 모든 경기 기록 — `leagueFixtureRecord` 의 prefix. */
  leagueFixtureRecords: (leagueId: string) =>
    [...publicGameRecordsKeys.all, 'league-fixture-record', leagueId] as const,
  leagueFixtureRecord: (leagueId: string, teamMatchId: string) =>
    [...publicGameRecordsKeys.leagueFixtureRecords(leagueId), teamMatchId] as const,
};
