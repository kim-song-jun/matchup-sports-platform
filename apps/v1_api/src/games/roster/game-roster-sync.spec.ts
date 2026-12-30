import type { Prisma } from '@prisma/client';
import { fillLeagueTeamRoster } from '../../league-matches/league-roster-autofill';
import {
  carryArrivals,
  carryStarted,
  handleCompetitionRosterResync,
  syncCompetitionTeamRosters,
  syncGameSideRoster,
  syncTeamMemberFallbackRosters,
  syncTeamRostersWithinPeriod,
} from './game-roster-sync';

jest.mock('../../league-matches/league-roster-autofill', () => ({
  fillLeagueTeamRoster: jest.fn(async (_tx: unknown, _leagueId: string, registration: { id: string; teamId: string }) => ({
    kind: 'filled',
    registrationId: registration.id,
    teamId: registration.teamId,
    added: 1,
    skipped: [],
  })),
  notifyLeagueRosterFillOutcomes: jest.fn(),
}));

interface FakeGame {
  readonly id: string;
  /** null 이면 대회 경기. */
  readonly leagueId: string | null;
  readonly tournamentId: string | null;
  readonly teamIds: readonly string[];
}

interface Options {
  readonly games?: readonly FakeGame[];
  /** 잠금을 기다리는 사이 커밋된 경기 시작을 흉내 낸다 — 잠근 뒤 읽으면 이 상태가 보인다. */
  readonly stateAfterLock?: string;
  /** 리그 → 명단 행 없는 확정 신청. */
  readonly emptyRegistrations?: Record<string, Array<{ id: string; teamId: string }>>;
  /** 활성 선수가 있는 확정 참가 명단을 가진 리그. */
  readonly leaguesWithRoster?: readonly string[];
  /** 선수 이력(현재 또는 제거된 행)이 하나라도 있는 확정 참가 명단을 가진 리그. */
  readonly leaguesWithRegistrationHistory?: readonly string[];
  /** 시작 전 경기 조회가 차례로 돌려줄 경기 id(없으면 `games` 에서 계산). */
  readonly upcomingSequence?: ReadonlyArray<readonly string[]>;
}

const sideId = (gameId: string, teamId: string) => `side-${gameId}-${teamId}`;
const LEAGUE_GAME: FakeGame = { id: 'g1', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-A', 'team-B'] };

type StringFilter = string | { in?: string[]; not?: null };
interface UpcomingWhere {
  sides: { some: { teamId: StringFilter } };
  teamMatch: { AND: [{ OR: Array<{ leagueId?: StringFilter; tournamentId?: StringFilter }> }] };
}

/**
 * 잠금(`$queryRaw`)·빈 리그 명단 채우기·상태 읽기의 순서를 기록하는 fake. 기준 명단은 비어 있어(팀 없음)
 * 계산은 null 로 끝난다 — 이 스펙은 명단 계산이 아니라 잠금 순서만 본다.
 */
function fakeTx(options: Options = {}) {
  const games = options.games ?? [LEAGUE_GAME];
  const gameById = new Map(games.map((game) => [game.id, game]));
  const upcoming = [...(options.upcomingSequence ?? [])];
  const calls: string[] = [];
  const upcomingQueries: string[] = [];
  const fillBatchQueries: number[] = [];
  const locked = new Set<string>();
  const row = (game: FakeGame, teamFilter?: readonly string[]) => ({
    id: game.id,
    teamMatch: { tournamentId: game.tournamentId, leagueId: game.leagueId },
    sides: game.teamIds
      .filter((id) => teamFilter === undefined || teamFilter.includes(id))
      .map((id) => ({ id: sideId(game.id, id), teamId: id })),
  });
  const upcomingRows = (where: UpcomingWhere) => {
    const teamFilter = where.sides.some.teamId;
    const teamIds = typeof teamFilter === 'string' ? [teamFilter] : (teamFilter.in ?? []);
    const leagueFilter = where.teamMatch.AND[0].OR[0].leagueId;
    const competitionIds = typeof leagueFilter === 'string'
      ? [leagueFilter]
      : (Array.isArray(leagueFilter?.in) ? leagueFilter.in : null);
    upcomingQueries.push(`${competitionIds ? competitionIds.join(',') : 'all'}:${teamIds.join(',')}`);
    const ids =
      upcoming.shift() ??
      games
        .filter((game) => game.teamIds.some((id) => teamIds.includes(id)))
        .filter((game) => competitionIds === null || competitionIds.includes(game.leagueId ?? game.tournamentId ?? ''))
        .map((game) => game.id);
    return ids.map((id) => row(gameById.get(id) ?? { ...LEAGUE_GAME, id }, teamIds));
  };
  const tx = {
    // 같은 대상의 대기 이벤트 닫기(completeQueuedDuplicates).
    $executeRaw: jest.fn(async () => {
      calls.push('complete-duplicates');
      return 0;
    }),
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, id: string) => {
      const sql = strings.join('?');
      if (sql.includes('v1_tournaments')) calls.push(`competition:${id}`);
      else if (sql.includes('v1_games')) {
        calls.push(`lock:${id}`);
        locked.add(id);
      } else calls.push(`raw:${sql}`);
      return [];
    }),
    v1Game: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        calls.push(`read-state:${where.id}`);
        const game = gameById.get(where.id) ?? { ...LEAGUE_GAME, id: where.id };
        return {
          id: game.id,
          state: locked.has(game.id) ? (options.stateAfterLock ?? 'SCHEDULED') : 'SCHEDULED',
          teamMatch: { id: `tm-${game.id}`, tournamentId: game.tournamentId, leagueId: game.leagueId, startAt: new Date('2099-01-01T00:00:00Z') },
          sides: game.teamIds.map((teamId) => ({ id: sideId(game.id, teamId), teamId })),
        };
      }),
      findMany: jest.fn(
        async ({
          where,
          select,
        }: {
          where: { id?: { in: string[] }; AND?: [UpcomingWhere] } & Partial<UpcomingWhere>;
          select?: { sides?: { where?: { id?: { in: string[] } } } };
        }) => {
        if (where.id !== undefined) {
          const onlySides = select?.sides?.where?.id?.in;
          return where.id.in.flatMap((id) => {
            if (!gameById.has(id)) return [];
            const found = row(gameById.get(id)!);
            return [{ ...found, sides: found.sides.filter((side) => onlySides === undefined || onlySides.includes(side.id)) }];
          });
        }
        return upcomingRows(where.AND !== undefined ? where.AND[0] : (where as UpcomingWhere));
        },
      ),
    },
    v1GameSide: {
      findMany: jest.fn(async ({ where }: { where: { gameId: string } }) =>
        row(gameById.get(where.gameId) ?? { ...LEAGUE_GAME, id: where.gameId }).sides,
      ),
    },
    v1TournamentRegistration: {
      findMany: jest.fn(
        async ({
          where,
        }: {
          where: {
            tournamentId?: unknown;
            teamId?: string | { in: string[] };
            OR?: Array<{ tournamentId: string; teamId: { in: string[] } }>;
            players?: { none?: object; some?: object };
          };
        }) => {
          if (where.players?.some !== undefined) {
            const asked = (where.tournamentId as { in: string[] }).in;
            const askedTeams = typeof where.teamId === 'string' ? [where.teamId] : (where.teamId?.in ?? []);
            const history = options.leaguesWithRegistrationHistory ?? options.leaguesWithRoster ?? [];
            const activeOnly = 'removedAt' in where.players.some && where.players.some.removedAt === null;
            const matched = history.filter((id) => asked.includes(id));
            const filtered = activeOnly ? matched.filter((id) => (options.leaguesWithRoster ?? []).includes(id)) : matched;
            return filtered.flatMap((id) =>
              (askedTeams.length > 0 ? askedTeams : ['team-A']).map((teamId) => ({ tournamentId: id, teamId })),
            );
          }
          if (where.players?.none === undefined) return [];
          if (where.OR !== undefined) {
            fillBatchQueries.push(where.OR.length);
            const found: Array<{ id: string; teamId: string; tournamentId: string }> = [];
            for (const branch of where.OR) {
              calls.push(`fill-query:${branch.tournamentId}:${branch.teamId.in.join(',')}`);
              for (const reg of options.emptyRegistrations?.[branch.tournamentId] ?? []) {
                if (branch.teamId.in.includes(reg.teamId)) {
                  found.push({ ...reg, tournamentId: branch.tournamentId });
                }
              }
            }
            return found;
          }
          const leagueId = where.tournamentId as string;
          const teamFilter = where.teamId as { in: string[] };
          calls.push(`fill-query:${leagueId}:${teamFilter.in.join(',')}`);
          return (options.emptyRegistrations?.[leagueId] ?? []).filter((reg) => teamFilter.in.includes(reg.teamId));
        },
      ),
      findFirst: jest.fn(async () => null),
    },
    v1Tournament: { findFirst: jest.fn(async () => ({ title: '가을 리그' })) },
    v1Team: { findMany: jest.fn(async () => []) },
    v1GameLineup: { findFirst: jest.fn(), create: jest.fn() },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, calls, upcomingQueries, fillBatchQueries, raw: tx };
}

const firstIndex = (calls: readonly string[], prefix: string) => calls.findIndex((call) => call.startsWith(prefix));
const lastIndex = (calls: readonly string[], prefix: string) =>
  calls.reduce((last, call, index) => (call.startsWith(prefix) ? index : last), -1);

beforeEach(() => jest.clearAllMocks());

describe('명단 쓰기 잠금 순서 — 대회 행(KEY SHARE) → 빈 리그 명단 채우기 → 경기(id 순)', () => {
  it('한 사이드: 그 팀 신청만 채운 뒤 경기를 잠그고, 잠근 뒤 읽은 상태로 시작된 경기에는 쓰지 않는다', async () => {
    const { tx, calls, raw } = fakeTx({
      stateAfterLock: 'LIVE',
      emptyRegistrations: { 'league-1': [{ id: 'reg-A', teamId: 'team-A' }, { id: 'reg-B', teamId: 'team-B' }] },
    });
    await expect(syncGameSideRoster(tx, { gameId: 'g1', sideId: sideId('g1', 'team-A') })).resolves.toBe(false);

    expect(calls.filter((call) => /^(competition|fill-query|lock):/.test(call))).toEqual([
      'competition:league-1',
      'fill-query:league-1:team-A',
      'lock:g1',
    ]);
    expect(firstIndex(calls, 'lock:g1')).toBeLessThan(firstIndex(calls, 'read-state:g1'));
    // 상대 사이드(team-B)의 빈 신청은 이 사이드를 쓰는 트랜잭션이 건드리지 않는다.
    expect(fillLeagueTeamRoster).toHaveBeenCalledTimes(1);
    expect(fillLeagueTeamRoster).toHaveBeenCalledWith(tx, 'league-1', { id: 'reg-A', teamId: 'team-A' });
    expect(raw.v1GameLineup.create).not.toHaveBeenCalled();
  });

  it('대회 경기는 채울 것이 없고 대회 행만 먼저 잡는다', async () => {
    const { tx, calls } = fakeTx({ games: [{ id: 'g1', leagueId: null, tournamentId: 'cup-1', teamIds: ['team-A'] }] });
    await syncGameSideRoster(tx, { gameId: 'g1', sideId: sideId('g1', 'team-A') });
    expect(calls.filter((call) => /^(competition|fill-query|lock):/.test(call))).toEqual(['competition:cup-1', 'lock:g1']);
  });
});

describe('후속 이벤트 워커 핸들러', () => {
  const games: FakeGame[] = [
    { id: 'g3', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-A', 'team-C'] },
    { id: 'g1', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-B', 'team-A'] },
  ];

  it('대기 이벤트를 먼저 닫고, 대회 행 → 채우기 → 팀의 시작 전 경기(id 순)로 잡은 뒤에는 새로 잡지 않는다', async () => {
    const { tx, calls } = fakeTx({ games, emptyRegistrations: { 'league-1': [{ id: 'reg-A', teamId: 'team-A' }] } });
    await handleCompetitionRosterResync(tx, {
      id: 'event-1',
      payload: { scope: 'competitionTeam', competitionId: 'league-1', teamId: 'team-A' },
    });

    expect(calls[0]).toBe('complete-duplicates');
    expect(calls.filter((call) => /^(competition|fill-query|lock):/.test(call))).toEqual([
      'competition:league-1',
      'fill-query:league-1:team-A',
      'lock:g1',
      'lock:g3',
    ]);
  });

  it('경기 대상: 그 경기의 두 팀 신청을 채우고 잠근 뒤 판정해, 그 사이 시작된 경기에는 쓰지 않는다', async () => {
    const { tx, calls, raw } = fakeTx({ games, stateAfterLock: 'LIVE' });
    await expect(handleCompetitionRosterResync(tx, { id: 'event-1', payload: { scope: 'game', gameId: 'g1' } })).resolves.toBe(0);
    expect(calls).toContain('fill-query:league-1:team-A,team-B');
    expect(lastIndex(calls, 'fill-query:')).toBeLessThan(firstIndex(calls, 'lock:g1'));
    expect(firstIndex(calls, 'lock:g1')).toBeLessThan(firstIndex(calls, 'read-state:g1'));
    expect(raw.v1GameLineup.create).not.toHaveBeenCalled();
  });

  it('시작된 경기: 팀이 바뀐 사이드는 명단 계산까지 가지만 일반 경기 대상 이벤트는 쓰지 않는다', async () => {
    const tournamentGames: FakeGame[] = [{ id: 'g1', leagueId: null, tournamentId: 'tour-1', teamIds: ['team-A', 'team-B'] }];
    const side = sideId('g1', 'team-A');
    const started = fakeTx({ games: tournamentGames, stateAfterLock: 'LIVE' });
    await handleCompetitionRosterResync(started.tx, { id: 'event-1', payload: { scope: 'startedGameSide', gameId: 'g1', sideId: side } });
    expect(started.raw.v1TournamentRegistration.findFirst).toHaveBeenCalled();
    expect(started.calls.filter((call) => call.startsWith('lock:'))).toEqual(['lock:g1']);

    const ordinary = fakeTx({ games: tournamentGames, stateAfterLock: 'LIVE' });
    await handleCompetitionRosterResync(ordinary.tx, { id: 'event-2', payload: { scope: 'game', gameId: 'g1' } });
    expect(ordinary.raw.v1TournamentRegistration.findFirst).not.toHaveBeenCalled();
  });

  it('시작된 경기여도 취소된 경기의 명단은 맞추지 않는다', async () => {
    const { tx, raw } = fakeTx({ games: [{ id: 'g1', leagueId: null, tournamentId: 'tour-1', teamIds: ['team-A', 'team-B'] }], stateAfterLock: 'CANCELLED' });
    await handleCompetitionRosterResync(tx, { id: 'event-1', payload: { scope: 'startedGameSide', gameId: 'g1', sideId: sideId('g1', 'team-A') } });
    expect(raw.v1TournamentRegistration.findFirst).not.toHaveBeenCalled();
  });

  it('모양이 다른 payload 는 던진다 — 재시도 끝에 POISONED 로 드러난다', async () => {
    const { tx, calls } = fakeTx();
    await expect(handleCompetitionRosterResync(tx, { id: 'event-1', payload: { scope: 'competitionTeam' } })).rejects.toThrow(
      'Invalid COMPETITION_ROSTER_RESYNC payload',
    );
    expect(calls).toEqual([]);
  });
});

describe('여러 대회·리그 재계산', () => {
  it('결장 기간이 두 리그에 걸치면 대회 행 둘 → 리그별 채우기 → 경기 셋을 id 순으로, 그 뒤엔 새로 잡지 않는다', async () => {
    const { tx, calls, upcomingQueries, fillBatchQueries } = fakeTx({
      games: [
        { id: 'g3', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-A'] },
        { id: 'g1', leagueId: 'league-2', tournamentId: 'league-2', teamIds: ['team-A'] },
        { id: 'g2', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-A'] },
      ],
    });
    await syncTeamRostersWithinPeriod(tx, {
      teamId: 'team-A',
      startsAt: new Date('2099-01-01T00:00:00Z'),
      endsAt: new Date('2099-02-01T00:00:00Z'),
    });
    expect(calls.filter((call) => /^(competition|fill-query|lock):/.test(call))).toEqual([
      'competition:league-1',
      'competition:league-2',
      'fill-query:league-1:team-A',
      'fill-query:league-2:team-A',
      'lock:g1',
      'lock:g2',
      'lock:g3',
    ]);
    // findUpcomingTeamSides 는 두 리그를 한 번의 batched v1Game.findMany(IN) 로 읽는다.
    expect(upcomingQueries).toContain('league-1,league-2:team-A');
    // 두 리그 모두 빈 등록이 없으므로 사전 일괄 조회 1회만 실행하고 fillLeagueTeamRoster 는 부르지 않는다.
    expect(fillBatchQueries).toEqual([2]);
    expect(fillLeagueTeamRoster).not.toHaveBeenCalled();
  });

  it('빈 등록이 있는 리그만 fillEmptyLeagueRosters 를 호출하고 나머지 리그는 건너뛴다', async () => {
    const { tx, calls, fillBatchQueries } = fakeTx({
      games: [
        { id: 'g1', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-A'] },
        { id: 'g2', leagueId: 'league-2', tournamentId: 'league-2', teamIds: ['team-A'] },
      ],
      emptyRegistrations: { 'league-1': [{ id: 'reg-1', teamId: 'team-A' }] },
    });
    await syncTeamRostersWithinPeriod(tx, {
      teamId: 'team-A',
      startsAt: new Date('2099-01-01T00:00:00Z'),
      endsAt: new Date('2099-02-01T00:00:00Z'),
    });
    expect(fillLeagueTeamRoster).toHaveBeenCalledTimes(1);
    expect(fillLeagueTeamRoster).toHaveBeenCalledWith(tx, 'league-1', { id: 'reg-1', teamId: 'team-A' });
    // 사전 일괄 조회 1회(OR 2개) + 빈 등록이 발견된 league-1 의 fillEmptyLeagueRosters 1회.
    expect(fillBatchQueries).toEqual([2]);
    expect(calls.filter((call) => call.startsWith('fill-query:'))).toEqual([
      'fill-query:league-1:team-A',
      'fill-query:league-2:team-A',
      'fill-query:league-1:team-A',
    ]);
  });

  it('등록 선수 이력이 전혀 없는 리그만 팀원 폴백으로 동기화한다', async () => {
    const { tx, calls } = fakeTx({
      games: [
        { id: 'g1', leagueId: 'league-registered', tournamentId: 'league-registered', teamIds: ['team-A'] },
        { id: 'g4', leagueId: 'league-removed', tournamentId: 'league-removed', teamIds: ['team-A'] },
        { id: 'g2', leagueId: 'league-fallback', tournamentId: 'league-fallback', teamIds: ['team-A'] },
        { id: 'g3', leagueId: null, tournamentId: 'cup-1', teamIds: ['team-A'] },
      ],
      leaguesWithRoster: ['league-registered'],
      leaguesWithRegistrationHistory: ['league-registered', 'league-removed'],
    });
    await syncTeamMemberFallbackRosters(tx, ['team-A']);
    // The active roster is empty in league-removed, but its removed rows still suppress member fallback.
    expect(calls.filter((call) => /^(competition|lock):/.test(call))).toEqual(['competition:league-fallback', 'lock:g2']);
  });

  it('시작 전 경기가 없으면 아무것도 잡지 않는다', async () => {
    const { tx, calls } = fakeTx({ games: [] });
    await expect(syncTeamMemberFallbackRosters(tx, ['team-A'])).resolves.toBe(0);
    expect(calls).toEqual([]);
  });

  it('잠그기 전 조회와 잠근 뒤 조회 사이에 끼어든 경기는 잡지 않고 409 로 끝낸다(재시도 가능)', async () => {
    const { tx, calls } = fakeTx({
      games: [
        { id: 'g1', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-A'] },
        { id: 'g2', leagueId: 'league-1', tournamentId: 'league-1', teamIds: ['team-A'] },
      ],
      // 잠근 뒤 다시 읽을 때 다른 트랜잭션이 커밋한 g1(더 작은 id)이 보인다.
      upcomingSequence: [['g2'], ['g1', 'g2']],
    });
    await expect(syncCompetitionTeamRosters(tx, { competitionId: 'league-1', teamId: 'team-A' })).rejects.toMatchObject({
      response: { code: 'COMMAND_CONCURRENCY_CONFLICT', details: { gameIds: ['g1'] } },
    });
    expect(calls.filter((call) => call.startsWith('lock:'))).toEqual(['lock:g2']);
  });
});

describe('carryArrivals — 새 리비전이 화면에 보이던 검인을 잇는다', () => {
  const at = (hhmm: string) => new Date(`2099-01-01T${hhmm}:00Z`);
  const account = (userId: string, jerseyNumber: number | null = null) => ({ userId, displayNameSnapshot: `선수 ${userId}`, jerseyNumber });
  const guest = (name: string) => ({ userId: null, displayNameSnapshot: name, jerseyNumber: null });

  it('계정은 계정으로 잇고(등번호가 바뀌어도), 명단에서 빠진 사람의 검인은 누구에게도 옮겨 가지 않는다', () => {
    const shown = [
      { userId: 'u1', displayNameSnapshot: '선수 u1', arrivedAt: at('09:40') },
      { userId: 'u2', displayNameSnapshot: '선수 u2', arrivedAt: at('09:41') },
      { userId: 'u3', displayNameSnapshot: '선수 u3', arrivedAt: null },
    ];
    expect(carryArrivals(shown, [account('u3'), account('u1', 7), account('u4')])).toEqual([null, at('09:40'), null]);
  });

  it('계정 없는 행은 이름으로, 같은 이름은 보이던 순서대로 1:1 — 계정 행과는 이름이 같아도 섞지 않는다', () => {
    const shown = [
      { userId: null, displayNameSnapshot: '김철수', arrivedAt: at('09:30') },
      { userId: null, displayNameSnapshot: '김철수', arrivedAt: null },
      { userId: 'u9', displayNameSnapshot: '이영희', arrivedAt: at('09:35') },
    ];
    expect(carryArrivals(shown, [guest('김철수'), guest('김철수'), guest('김철수'), guest('이영희')])).toEqual([
      at('09:30'),
      null,
      null,
      null,
    ]);
  });
});

describe('syncGameSideRoster — REVOKED 동의 일괄 이월', () => {
  it('REVOKED 동의가 여러 명이어도 link 조회와 snapshot 생성을 한 번의 배치로 처리한다', async () => {
    const tx = {
      $queryRaw: jest.fn(async () => []),
      v1Game: {
        findMany: jest.fn(async () => [
          {
            teamMatch: { tournamentId: 'cup-1', leagueId: null },
            sides: [{ teamId: 'team-A' }],
          },
        ]),
        findUnique: jest.fn(async () => ({
          id: 'g1',
          state: 'SCHEDULED',
          competitionConfig: { lineup: { positions: [{ code: 'GK', goalkeeper: true }] } },
          teamMatch: { id: 'tm-1', tournamentId: 'cup-1', leagueId: null, startAt: null },
          sides: [{ id: 'side-1', teamId: 'team-A' }],
        })),
      },
      v1TournamentRegistration: {
        findFirst: jest.fn(async () => ({
          id: 'reg-1',
          players: [
            { id: 'tp-1', userId: 'u-1', goalkeeper: false, user: { profile: { nickname: '선수1', displayName: '선수1' } } },
            { id: 'tp-2', userId: 'u-2', goalkeeper: false, user: { profile: { nickname: '선수2', displayName: '선수2' } } },
            { id: 'tp-3', userId: 'u-3', goalkeeper: false, user: { profile: { nickname: '선수3', displayName: '선수3' } } },
          ],
        })),
      },
      v1TournamentPlayer: { findMany: jest.fn(async () => []) },
      v1GameRosterRole: { findMany: jest.fn(async () => []) },
      v1GameRosterAdjustment: { findMany: jest.fn(async () => []) },
      v1TeamMatch: { findMany: jest.fn(async () => []) },
      v1Tournament: { findFirst: jest.fn(async () => ({ disciplineConfig: null })), findUnique: jest.fn(async () => ({ disciplineConfig: null })) },
      v1GameLineup: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({ id: 'lineup-1', revision: 1, state: 'SUBMITTED', formation: null, supersedesId: null })
          .mockResolvedValueOnce({ revision: 1 }),
        findMany: jest.fn(async () => [{ id: 'lineup-1', sideId: 'side-1', revision: 1, state: 'SUBMITTED' }]),
        create: jest.fn(async () => ({ id: 'lineup-2', revision: 2 })),
      },
      v1GameParticipant: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            { userId: 'u-1', displayNameSnapshot: '이전1', jerseyNumber: null, position: null },
          ])
          .mockResolvedValueOnce([{ id: 'old-p1' }, { id: 'old-p2' }])
          .mockResolvedValueOnce([]),
        createManyAndReturn: jest.fn(async () => [
          { id: 'new-p1', userId: 'u-1' },
          { id: 'new-p2', userId: 'u-2' },
          { id: 'new-p3', userId: 'u-3' },
        ]),
      },
      v1ParticipantIdentityLinkCurrent: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            { userId: 'u-1', linkId: 'old-link-1' },
            { userId: 'u-2', linkId: 'old-link-2' },
          ])
          .mockResolvedValueOnce([
            { participantId: 'new-p1', linkId: 'new-link-1' },
            { participantId: 'new-p2', linkId: 'new-link-2' },
          ]),
        createMany: jest.fn(async () => ({ count: 3 })),
      },
      v1ParticipantIdentityLinkEvent: {
        createManyAndReturn: jest.fn(async ({ data }: { data: Array<{ participantId: string; linkId: string; userId: string }> }) =>
          data.map((row) => ({ ...row, effectiveAt: new Date() })),
        ),
      },
      v1ParticipantConsentSnapshot: {
        findMany: jest.fn(async () => [
          { linkId: 'old-link-1', state: 'REVOKED', policyHash: 'hash-1', actorUserId: 'u-1' },
          { linkId: 'old-link-2', state: 'REVOKED', policyHash: 'hash-2', actorUserId: 'u-2' },
        ]),
        createMany: jest.fn(async () => ({ count: 2 })),
        create: jest.fn(),
      },
      v1OperationAudit: {
        create: jest.fn(async () => ({ id: 'audit-1' })),
      },
    };

    const changed = await syncGameSideRoster(tx as unknown as Prisma.TransactionClient, {
      gameId: 'g1',
      sideId: 'side-1',
    });

    expect(changed).toBe(true);
    expect(tx.v1ParticipantConsentSnapshot.create).not.toHaveBeenCalled();
    expect(tx.v1ParticipantConsentSnapshot.createMany).toHaveBeenCalledTimes(1);
    expect(tx.v1ParticipantConsentSnapshot.createMany).toHaveBeenCalledWith({
      data: [
        {
          participantId: 'new-p1',
          linkId: 'new-link-1',
          consentVersion: 1,
          state: 'REVOKED',
          policyHash: 'hash-1',
          actorUserId: 'u-1',
        },
        {
          participantId: 'new-p2',
          linkId: 'new-link-2',
          consentVersion: 1,
          state: 'REVOKED',
          policyHash: 'hash-2',
          actorUserId: 'u-2',
        },
      ],
    });
  });
});

describe('carryStarted', () => {
  const row = (userId: string, started?: boolean) => ({ userId, displayNameSnapshot: userId, jerseyNumber: null, arrivedAt: null, started });

  it('후보를 고른 명단은 그대로 이월하고 새로 들어온 선수는 후보다', () => {
    expect(carryStarted([row('a', true), row('b', false)], [row('a'), row('b'), row('c')])).toEqual([true, false, false]);
  });

  it('후보가 없으면 모두 선발이다', () => {
    expect(carryStarted([row('a', true)], [row('a'), row('c')])).toEqual([true, true]);
  });
});
