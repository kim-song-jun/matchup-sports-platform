import type { V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import type { V1TeamScheduleListItem } from '@/types/api';

/** 팀 일정 달력 시험용 — 서버 응답 모양 그대로(일정 목록 줄 + 다가오는 경기). */
export function schedule(overrides: Partial<V1TeamScheduleListItem> = {}): V1TeamScheduleListItem {
  return {
    id: 'sc-1',
    title: '정기 훈련',
    type: 'TRAINING',
    startAt: '2026-12-05T10:00:00.000Z',
    endAt: '2026-12-05T12:00:00.000Z',
    timezone: 'Asia/Seoul',
    capacity: 14,
    rsvpDeadlineAt: null,
    visibility: 'MEMBERS',
    state: 'SCHEDULED',
    version: 1,
    teamMatchId: null,
    linkedMatch: null,
    matchConfirmed: null,
    goingCount: 3,
    waitlistedCount: 0,
    myAttendanceStatus: null,
    ...overrides,
  };
}

export function game(overrides: Partial<V1TeamUpcomingGame> = {}): V1TeamUpcomingGame {
  return {
    gameId: 'g-1',
    source: 'TEAM_MATCH',
    competitionKind: 'LEAGUE',
    teamMatchId: 'tm-1',
    sideId: 'side-1',
    title: '(테스트) 겨울 리그 2R',
    opponentName: '망원 FC',
    scheduledAt: '2026-12-05T05:00:00.000Z',
    tournamentId: 'league-1',
    tournamentTitle: null,
    lineupState: 'MISSING',
    rosterSummary: { participating: 11, excluded: 1, unavailable: 0, suspended: 0 },
    viewerParticipating: false,
    ...overrides,
  };
}

