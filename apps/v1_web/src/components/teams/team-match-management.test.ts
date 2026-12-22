import { describe, expect, it } from 'vitest';
import type { V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import type { V1MyTeamMatch } from '@/types/api';
import { groupMatchManagementRows, toMatchManagementRows } from './team-match-management';

const NOW = new Date('2026-12-22T00:00:00.000Z');
const FUTURE = '2026-12-27T10:00:00.000Z';
const PAST = '2026-12-15T10:00:00.000Z';

function match(overrides: Partial<V1MyTeamMatch> & { teamMatchId: string }): V1MyTeamMatch {
  return {
    title: `매치 ${overrides.teamMatchId}`,
    sportName: '풋살',
    startsAt: FUTURE,
    status: 'recruiting',
    relation: 'host_team',
    detailRoute: `/team-matches/${overrides.teamMatchId}`,
    manageRoute: `/team-matches/${overrides.teamMatchId}`,
    ...overrides,
  };
}

function game(teamMatchId: string, lineupState: V1TeamUpcomingGame['lineupState']): V1TeamUpcomingGame {
  return {
    gameId: `g-${teamMatchId}`, source: 'TEAM_MATCH', competitionKind: 'FRIENDLY', teamMatchId, sideId: 's', title: '친선',
    opponentName: '상대', scheduledAt: FUTURE, tournamentId: null, tournamentTitle: null, lineupState, rosterSummary: null, viewerParticipating: false,
  };
}

function rowFor(item: V1MyTeamMatch, games: V1TeamUpcomingGame[] = []) {
  const [row] = toMatchManagementRows({ matches: [item], upcomingGames: games, now: NOW });
  return row;
}

describe('매치 관리 줄 모델', () => {
  it('모집 중인 우리 팀 매치는 예정이고 [신청 확인]이 관리 화면으로 간다', () => {
    const row = rowFor(match({ teamMatchId: 'm1' }));
    expect(row).toMatchObject({ section: 'upcoming', status: { label: '모집 중' }, action: { label: '신청 확인', href: '/team-matches/m1' } });
  });

  it('신청 마감 표시(displayState)와 마감된 상태는 [모집 마감]으로 보인다', () => {
    expect(rowFor(match({ teamMatchId: 'm2', status: 'recruiting', displayState: 'closed' })).status.label).toBe('모집 마감');
    expect(rowFor(match({ teamMatchId: 'm3', status: 'closed' })).status.label).toBe('모집 마감');
  });

  it('관리 경로가 없으면(일반 팀원) 신청 확인 버튼이 없다', () => {
    expect(rowFor(match({ teamMatchId: 'm4', manageRoute: null })).action).toBeNull();
  });

  it('신청만 낸 매치는 [신청 중]이고 버튼이 없다', () => {
    const row = rowFor(match({ teamMatchId: 'm5', relation: 'requested', manageRoute: null }));
    expect(row).toMatchObject({ section: 'upcoming', status: { label: '신청 중' }, action: null });
  });

  it('확정됐고 참석 명단이 비어 있으면 처리할 일이다', () => {
    const row = rowFor(match({ teamMatchId: 'm6', status: 'matched' }), [game('m6', 'MISSING')]);
    expect(row).toMatchObject({ section: 'todo', status: { label: '명단 미제출' }, action: { label: '참석 명단', href: '/team-matches/m6/lineup' } });
  });

  it('명단이 있으면 예정이고 [명단 보기]다 — 작성 중이면 그렇게 보인다', () => {
    expect(rowFor(match({ teamMatchId: 'm7', status: 'matched' }), [game('m7', 'DONE')])).toMatchObject({ section: 'upcoming', status: { label: '명단 제출' }, action: { label: '명단 보기' } });
    expect(rowFor(match({ teamMatchId: 'm8', status: 'matched' }), [game('m8', 'DRAFT')]).status.label).toBe('명단 작성 중');
  });

  it('명단 상태를 모르는 확정 매치(팀 경기 목록에 없거나 아직 못 받음)는 제출된 것처럼 보이지 않고 [명단 확인]이다', () => {
    expect(rowFor(match({ teamMatchId: 'm9', status: 'matched' }))).toMatchObject({
      section: 'upcoming', status: { label: '명단 확인', tone: 'grey' }, action: { label: '명단 보기', href: '/team-matches/m9/lineup' },
    });
  });

  it('시작한 확정 매치는 끝났다고 단정하지 않고 [결과 입력 가능]이다 — 호스트는 [경기 기록], 상대팀은 [결과 확인]', () => {
    expect(rowFor(match({ teamMatchId: 'm10', status: 'matched', startsAt: PAST, isLive: true }))).toMatchObject({
      section: 'todo', status: { label: '결과 입력 가능' }, action: { label: '경기 기록', href: '/team-matches/m10/result' },
    });
    expect(rowFor(match({ teamMatchId: 'm11', status: 'matched', startsAt: PAST, relation: 'approved', manageRoute: null }))).toMatchObject({
      section: 'todo', status: { label: '결과 입력 가능' }, action: { label: '결과 확인', href: '/team-matches/m11/result/approval' },
    });
  });

  it('결과가 확정된 매치와 시작 시각이 지난 모집은 지난 매치다', () => {
    expect(rowFor(match({ teamMatchId: 'm12', status: 'completed', startsAt: PAST }))).toMatchObject({ section: 'past', action: { label: '결과 보기', href: '/team-matches/m12/result' } });
    expect(rowFor(match({ teamMatchId: 'm13', status: 'recruiting', startsAt: PAST }))).toMatchObject({ section: 'past', status: { label: '마감' }, action: null });
    expect(rowFor(match({ teamMatchId: 'm14', status: 'expired', startsAt: PAST })).section).toBe('past');
  });

  it('리그 대진과 거절·철회된 신청은 목록에서 빠진다', () => {
    const rows = toMatchManagementRows({
      matches: [
        match({ teamMatchId: 'a', league: { leagueId: 'l', title: '리그' } }),
        match({ teamMatchId: 'b', relation: 'rejected' }),
        match({ teamMatchId: 'c', relation: 'withdrawn' }),
        match({ teamMatchId: 'd' }),
      ],
      upcomingGames: [],
      now: NOW,
    });
    expect(rows.map((row) => row.key)).toEqual(['d']);
  });

  it('묶음은 처리할 일·예정은 가까운 순, 지난 매치는 최근 순이다', () => {
    const rows = toMatchManagementRows({
      matches: [
        match({ teamMatchId: 'late', startsAt: '2027-01-10T10:00:00.000Z' }),
        match({ teamMatchId: 'soon', startsAt: FUTURE }),
        match({ teamMatchId: 'old', status: 'completed', startsAt: '2026-11-01T10:00:00.000Z' }),
        match({ teamMatchId: 'recent', status: 'completed', startsAt: PAST }),
      ],
      upcomingGames: [],
      now: NOW,
    });
    const grouped = groupMatchManagementRows(rows);
    expect(grouped.upcoming.map((row) => row.key)).toEqual(['soon', 'late']);
    expect(grouped.past.map((row) => row.key)).toEqual(['recent', 'old']);
    expect(grouped.todo).toEqual([]);
  });
});
