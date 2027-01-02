import { loadChampionNames, loadCompetitionMatchDates, loadCompetitionMatchDay, loadNextMatches } from './competition-list-matches';

const now = new Date('2026-12-29T10:00:00Z'); // KST 19:00
type Db = Parameters<typeof loadCompetitionMatchDay>[0];

const dayMatch = (id: string, state: string, overrides: Record<string, unknown> = {}) => ({
  id, startAt: new Date('2026-12-29T11:00:00Z'), placeName: '구장', field: null, homeSlot: null, awaySlot: null, tournamentDetails: null, tournament: null,
  league: { id: 'league', title: '화요 리그' },
  hostTeam: { name: '홈', profile: null }, approvedApplicantTeam: { name: '원정', profile: { logoUrl: '/a.png' } },
  game: { id: `game-${id}`, state, visibilityPolicy: { mode: 'LIVE' }, sides: [], currentOfficialRevision: null, resultRevisions: [] },
  ...overrides,
});

function matchDayDb(first: Date | null, rows: unknown[]) {
  return {
    v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(first && { startAt: first }), findMany: jest.fn().mockResolvedValue(rows) },
    v1GameOperationFlag: { findUnique: jest.fn().mockResolvedValue({ enabled: true }), findFirst: jest.fn().mockResolvedValue({ enabled: true }) },
    v1GameEvent: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as Db;
}

describe('오늘 경기 칸', () => {
  it('진행 중 → 예정 → 종료 순서로 주고, 숨긴 경기와 취소한 경기는 뺀다', async () => {
    const hidden = dayMatch('hidden', 'SCHEDULED');
    hidden.game.visibilityPolicy.mode = 'HIDDEN';
    const db = matchDayDb(new Date('2026-12-29T01:00:00Z'), [dayMatch('ended', 'ENDED'), dayMatch('next', 'SCHEDULED'), hidden, dayMatch('live', 'LIVE'), dayMatch('gone', 'CANCELLED')]);
    const day = await loadCompetitionMatchDay(db, 'all', now);
    expect(day).toMatchObject({ date: '2026-12-29', isToday: true });
    expect(day.matches.map((match) => [match.id, match.state])).toEqual([['live', 'live'], ['next', 'scheduled'], ['ended', 'ended']]);
    expect(day.matches[1]).toMatchObject({ competition: { id: 'league', title: '화요 리그', kind: 'league' }, home: { name: '홈', logoUrl: null }, away: { logoUrl: '/a.png' }, score: null });
  });

  it('승부차기 점수를 함께 주되, 점수를 가리는 경기는 통째로 가린다', async () => {
    const shootout = (id: string, mode: string) => {
      const row = dayMatch(id, 'ENDED');
      row.game = { ...row.game, visibilityPolicy: { mode }, currentOfficialRevision: { state: 'OFFICIAL', score: { home: 1, away: 1, penalties: { home: 4, away: 3 } } } as never };
      return row;
    };
    const day = await loadCompetitionMatchDay(matchDayDb(new Date('2026-12-29T01:00:00Z'), [shootout('open', 'LIVE'), shootout('masked', 'STATUS_ONLY')]), 'all', now);
    expect(day.matches.map((match) => match.score)).toEqual([{ home: 1, away: 1, penalties: { home: 4, away: 3 } }, null]);
  });

  it('오늘 경기가 없으면 가장 가까운 날이고, 예정도 없으면 날짜가 없다', async () => {
    // KST 로는 1월 3일이다.
    const later = await loadCompetitionMatchDay(matchDayDb(new Date('2027-01-02T16:00:00Z'), [dayMatch('later', 'SCHEDULED')]), 'league', now);
    expect(later).toMatchObject({ date: '2027-01-03', isToday: false });
    expect(await loadCompetitionMatchDay(matchDayDb(null, []), 'all', now)).toEqual({ date: null, isToday: false, matches: [] });
  });

  it('다음 경기에는 결과를 미리 넣어 끝난 경기를 담지 않는다', async () => {
    const db = matchDayDb(new Date('2027-01-02T16:00:00Z'), [dayMatch('done', 'ENDED'), dayMatch('later', 'SCHEDULED')]);
    const day = await loadCompetitionMatchDay(db, 'all', now);
    expect(day.matches.map((match) => match.id)).toEqual(['later']);
    // 날짜를 고를 때도 끝난 경기만 있는 앞날은 건너뛴다.
    expect(jest.mocked(db.v1TeamMatch.findFirst).mock.calls[0][0]?.where).toMatchObject({
      AND: [expect.anything(), expect.anything(), { OR: [expect.anything(), { game: { is: { state: { not: 'ENDED' } } } }] }],
    });
  });
});

describe('달력의 경기 있는 날', () => {
  it('KST 한 달을 묻고 날짜를 겹치지 않게 준다', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { startAt: new Date('2026-12-01T01:00:00Z') }, { startAt: new Date('2026-12-01T05:00:00Z') }, { startAt: new Date('2026-12-31T14:59:00Z') },
    ]);
    expect(await loadCompetitionMatchDates({ v1TeamMatch: { findMany } } as never, 'all', '2026-12', now)).toEqual(['2026-12-01', '2026-12-31']);
    expect(findMany.mock.calls[0][0].where.AND[1]).toEqual({ startAt: { gte: new Date('2026-11-30T15:00:00Z'), lt: new Date('2026-12-31T15:00:00Z') } });
  });
});

describe('진행 중인 줄의 다음 경기', () => {
  it('지금 하는 경기가 먼저고, 없으면 가장 이른 경기다. 리그는 주차, 대회는 라운드로 부른다', async () => {
    const row = (competition: Record<string, string | null>, startAt: string, state: string, round?: string) => ({
      leagueId: null, tournamentId: null, ...competition, startAt: new Date(startAt), game: { state },
      tournamentDetails: round ? { round, legNumber: 1, group: null } : null,
    });
    const findMany = jest.fn()
      .mockResolvedValueOnce([
        row({ leagueId: 'league' }, '2026-12-29T09:00:00Z', 'SCHEDULED'),
        row({ leagueId: 'league' }, '2026-12-29T10:00:00Z', 'LIVE'),
        row({ tournamentId: 'cup' }, '2027-01-03T05:00:00Z', 'SCHEDULED', 'quarter'),
        row({ tournamentId: 'cup' }, '2027-01-04T05:00:00Z', 'SCHEDULED', 'semi'),
      ])
      .mockResolvedValueOnce([
        { leagueId: 'league', startAt: new Date('2026-12-22T10:00:00Z') }, { leagueId: 'league', startAt: new Date('2026-12-29T10:00:00Z') },
      ]);
    const next = await loadNextMatches({ v1TeamMatch: { findMany } } as never, ['league', 'cup'], now);
    expect(next.get('league')).toEqual({ startAt: '2026-12-29T10:00:00.000Z', live: true, label: '2주차' });
    expect(next.get('cup')).toMatchObject({ startAt: '2027-01-03T05:00:00.000Z', live: false, label: '8강' });
  });

  it('물을 대회가 없으면 조회하지 않는다', async () => {
    const findMany = jest.fn();
    expect((await loadNextMatches({ v1TeamMatch: { findMany } } as never, [], now)).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('종료된 줄의 우승팀', () => {
  const final = (mode: string, score: Record<string, unknown>) => ({
    tournamentId: 'cup', homeRegistration: { team: { name: '홈' } }, awayRegistration: { team: { name: '원정' } },
    teamMatch: { game: { visibilityPolicy: { mode }, currentOfficialRevision: { state: 'OFFICIAL', score } } },
  });
  const champion = async (finals: unknown[]) => {
    const db = { v1TournamentMatchDetails: { findMany: jest.fn().mockResolvedValue(finals) } } as never;
    return (await loadChampionNames(db, [{ id: 'cup', kind: 'regular_tournament', format: 'knockout', stagePlan: null }])).get('cup');
  };

  it('결승 결과로 정하고 비기면 승부차기로 가린다', async () => {
    expect(await champion([final('LIVE', { home: 1, away: 3 })])).toBe('원정');
    expect(await champion([final('OFFICIAL_ONLY', { home: 1, away: 1, penalties: { home: 4, away: 2 } })])).toBe('홈');
  });

  it('점수를 숨긴 결승이나 결승이 둘인 대회는 우승팀을 말하지 않는다', async () => {
    expect(await champion([final('HIDDEN', { home: 1, away: 3 })])).toBeUndefined();
    expect(await champion([final('LIVE', { home: 1, away: 3 }), final('LIVE', { home: 2, away: 0 })])).toBeUndefined();
  });
});
