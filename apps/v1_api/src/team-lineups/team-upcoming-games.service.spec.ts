import { Test } from '@nestjs/testing';
import { computeGameRoster } from '../games/roster/game-roster-computation';
import { loadCompetitionRosterBase, loadGameRoster } from '../games/roster/game-roster-loader';
import { loadTeamCompetitionGameOrder } from '../tournaments/discipline/team-game-order';
import { PrismaService } from '../prisma/prisma.service';
import { LineupTodoService } from './lineup-todo.service';
import { TeamUpcomingGamesService } from './team-upcoming-games.service';
import { loadTeamUpcomingRosterSummaries } from './team-upcoming-roster-summaries';

// 명단 계산 입력(DB 로더)만 대체한다. 계산 자체(`computeGameRoster`)는 진짜를 쓴다.
jest.mock('../games/roster/game-roster-loader', () => ({
  loadCompetitionRosterBase: jest.fn(),
  loadGameRoster: jest.fn(),
}));
jest.mock('../tournaments/discipline/team-game-order', () => ({
  loadTeamCompetitionGameOrder: jest.fn().mockResolvedValue([]),
}));
jest.mock('./team-upcoming-roster-summaries', () => ({
  loadTeamUpcomingRosterSummaries: jest.fn(),
}));

const NOW = new Date('2026-09-29T15:00:00.000Z');
const PAST = new Date('2026-09-28T10:00:00.000Z');
const LEAGUE_KICKOFF = new Date('2026-09-29T16:10:00.000Z');
const FRIENDLY_KICKOFF = new Date('2026-10-03T10:00:00.000Z');
const OTHER_TEAM_KICKOFF = new Date('2026-09-29T15:30:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LEAGUE_STARTED = new Date(LEAGUE_KICKOFF.getTime() + MINUTE);
const LEAGUE_GRACE_OVER = new Date(LEAGUE_KICKOFF.getTime() + 3 * HOUR + MINUTE);

const TEAM_A = 'team-a';
const TEAM_B = 'team-b';
const TEAM_X = 'team-x';
// 시각이 정해진 경기가 하나도 없는 대회에 나가는 팀.
const TEAM_T = 'team-t';
const OPPONENT = 'team-opponent';
const LEAGUE_ID = 'league-1';
const TOURNAMENT_ID = 'tournament-1';

// 대조군: 두 선수가 같은 팀의 같은 경기를 보되 한 명은 명단에서 빠져 있다.
const PLAYER_IN = 'user-in';
const PLAYER_OUT = 'user-out';
const OUTSIDER = 'user-outsider';

interface FakeMatch {
  id: string;
  startAt: Date | null;
  hostTeamId: string;
  hostName: string;
  kind: 'LEAGUE' | 'FRIENDLY' | 'TOURNAMENT';
  placeName: string | null;
  /** 대회 경기의 라운드 코드. 대회 경기만 쓴다. */
  round?: string;
  fixtureNumber?: number;
}

const MATCHES: FakeMatch[] = [
  { id: 'match-past', startAt: PAST, hostTeamId: TEAM_A, hostName: '팀A', kind: 'FRIENDLY', placeName: null },
  { id: 'match-league', startAt: LEAGUE_KICKOFF, hostTeamId: TEAM_A, hostName: '팀A', kind: 'LEAGUE', placeName: '망원 유수지 풋살장' },
  { id: 'match-friendly', startAt: FRIENDLY_KICKOFF, hostTeamId: TEAM_A, hostName: '팀A', kind: 'FRIENDLY', placeName: '합정 풋살장' },
  { id: 'match-b', startAt: new Date('2026-10-05T10:00:00.000Z'), hostTeamId: TEAM_B, hostName: '팀B', kind: 'FRIENDLY', placeName: null },
  { id: 'match-x', startAt: OTHER_TEAM_KICKOFF, hostTeamId: TEAM_X, hostName: '남의 팀', kind: 'FRIENDLY', placeName: null },
];

type LineupRow = { id: string; gameId: string; sideId: string; revision: number; state: 'DRAFT' | 'SUBMITTED' | 'LOCKED' };

interface FakeDb {
  lineups: LineupRow[];
  participants: Array<{ lineupId: string; userId: string }>;
  /** 결과가 나가 `completed` 가 된 팀매치. 나머지는 `matched`. */
  completedTeamMatchIds?: string[];
  /** 이 시험에서만 더하는 경기 — 공용 `MATCHES` 를 기대하는 다른 시험을 흔들지 않는다. */
  extraMatches?: FakeMatch[];
}

function toTeamMatchRow(match: FakeMatch) {
  const isLeague = match.kind === 'LEAGUE';
  const isTournament = match.kind === 'TOURNAMENT';
  return {
    id: match.id,
    startAt: match.startAt,
    hostTeamId: match.hostTeamId,
    hostTeam: { name: match.hostName },
    approvedApplicantTeamId: OPPONENT,
    approvedApplicantTeam: { name: '상대 FC' },
    leagueId: isLeague ? LEAGUE_ID : null,
    tournamentId: isTournament ? TOURNAMENT_ID : null,
    tournament: isTournament ? { title: '퀸즈컵' } : null,
    tournamentDetails: isTournament
      ? {
          round: match.round ?? 'league_r1',
          legNumber: 1,
          fixtureNumber: match.fixtureNumber ?? 1,
          // 조별 라운드(`league_rN`)만 조별 단계이고, 결선 라운드 코드는 단계 이름과 같다.
          group: { name: 'A조', phase: (match.round ?? 'league_r1').startsWith('league_r') ? 'group' : match.round },
        }
      : null,
    league: isLeague ? { title: '가을 정규 리그' } : null,
    game: { id: `game-${match.id}` },
  };
}

// 팀 A 의 활성 팀원. OUTSIDER 는 어느 팀에도 없다.
const TEAM_A_MEMBERS = new Set([PLAYER_IN, PLAYER_OUT]);

function buildPrisma(db: FakeDb) {
  const matches = [...MATCHES, ...(db.extraMatches ?? [])];
  const sides = matches.flatMap((match) => [
    { id: `side-${match.id}-home`, gameId: `game-${match.id}`, teamId: match.hostTeamId, game: { teamMatchId: match.id } },
    { id: `side-${match.id}-away`, gameId: `game-${match.id}`, teamId: OPPONENT, game: { teamMatchId: match.id } },
  ]);
  return {
    v1Team: { findFirst: jest.fn(({ where }: { where: { id: string } }) => Promise.resolve({ id: where.id })) },
    v1TeamMembership: {
      findFirst: jest.fn(({ where }: { where: { teamId: string; userId: string } }) =>
        Promise.resolve(where.teamId === TEAM_A && TEAM_A_MEMBERS.has(where.userId) ? { id: `m-${where.userId}` } : null),
      ),
    },
    v1TeamMatch: {
      findMany: jest.fn((args: {
        where: {
          leagueId?: unknown;
          status?: string;
          startAt?: { gte: Date };
          AND?: Array<{ startAt?: null; OR?: Array<{ startAt?: { gte?: Date } }> }>;
          OR?: Array<Record<string, { in: string[] }>>;
        };
      }) => {
        // 리그 주차 계산용 형제 대진 조회.
        if (args.where.leagueId !== undefined) return Promise.resolve([{ leagueId: LEAGUE_ID, startAt: LEAGUE_KICKOFF }]);
        const teamIds = args.where.OR?.[0]?.hostTeamId?.in;
        const scheduleBranches = args.where.AND?.flatMap((clause) => clause.OR ?? []) ?? [];
        const startAt = args.where.startAt?.gte ?? scheduleBranches
          .find((condition) => condition.startAt?.gte !== undefined)?.startAt?.gte ?? new Date(0);
        // 시각 미정 경기는 `startAt: null` 을 건 별도 쿼리에서만 후보가 되고, 시각 있는 쿼리는 시각 있는 경기만 받는다.
        const isUntimedQuery = args.where.AND?.some((clause) => clause.startAt === null) ?? false;
        const statusOf = (match: FakeMatch) => (db.completedTeamMatchIds?.includes(match.id) ? 'completed' : 'matched');
        const scheduled = (match: FakeMatch) =>
          isUntimedQuery ? match.startAt === null : match.startAt !== null && match.startAt >= startAt;
        return Promise.resolve(
          matches.filter(
            (match) =>
              statusOf(match) === args.where.status &&
              scheduled(match) &&
              (teamIds === undefined || teamIds.includes(match.hostTeamId)),
          ).map(toTeamMatchRow),
        );
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve({ placeName: matches.find((match) => match.id === where.id)?.placeName ?? null }),
      ),
    },
    v1GameSide: {
      findMany: jest.fn(({ where }: { where: { gameId: { in: string[] }; teamId?: string } }) =>
        Promise.resolve(sides.filter((side) => where.gameId.in.includes(side.gameId) && (where.teamId === undefined || side.teamId === where.teamId))),
      ),
    },
    v1GameLineup: {
      findMany: jest.fn(({ where }: { where: { gameId?: { in: string[] }; sideId?: { in: string[] }; state?: { in: string[] } } }) => {
        const scoped = db.lineups.filter(
          (lineup) =>
            (where.gameId !== undefined ? where.gameId.in.includes(lineup.gameId) : (where.sideId?.in ?? []).includes(lineup.sideId)) &&
            (where.state === undefined || where.state.in.includes(lineup.state)),
        );
        // distinct sideId + revision desc: 사이드마다 최신 한 행.
        const latest = new Map<string, LineupRow>();
        for (const lineup of scoped) {
          const current = latest.get(lineup.sideId);
          if (current === undefined || lineup.revision > current.revision) latest.set(lineup.sideId, lineup);
        }
        return Promise.resolve([...latest.values()]);
      }),
    },
    v1GameParticipant: {
      findMany: jest.fn(({ where }: { where: { lineupId: { in: string[] }; userId: string } }) =>
        Promise.resolve(db.participants.filter((row) => where.lineupId.in.includes(row.lineupId) && row.userId === where.userId)),
      ),
    },
  };
}

const entry = (userId: string) => ({ userId, accountLinked: true, displayNameSnapshot: userId, jerseyNumber: null, sourceParticipantId: `p-${userId}` });

async function buildService(db: FakeDb) {
  const prisma = buildPrisma(db);
  const moduleRef = await Test.createTestingModule({
    providers: [LineupTodoService, TeamUpcomingGamesService, { provide: PrismaService, useValue: prisma }],
  }).compile();
  return { service: moduleRef.get(TeamUpcomingGamesService), prisma, moduleRef };
}

beforeEach(() => {
  // 팀 A 리그 경기의 참가 명단은 IN·OUT 두 명이고 OUT 은 이번 경기에서 뺐다.
  jest.mocked(loadCompetitionRosterBase).mockImplementation(async () => ({
    source: 'REGISTRATION',
    entries: [entry(PLAYER_IN), entry(PLAYER_OUT)],
  }));
  jest.mocked(loadGameRoster).mockImplementation(async (_tx, _target, preloaded) => {
    const computation = computeGameRoster({
      base: preloaded!.base!.entries,
      adjustments: [{ id: 'adj', userId: PLAYER_OUT, reason: null, actorUserId: 'm', actorRole: 'TEAM_MANAGER', createdAt: NOW, revokedAt: null }],
      unavailabilities: [],
      gameStartAt: LEAGUE_KICKOFF,
      suspensionVerdicts: new Map(),
    });
    return { computation } as never;
  });
  jest.mocked(loadTeamUpcomingRosterSummaries).mockImplementation(async (_tx, _teamId, games) =>
    new Map(games.map((game) => [game.gameId, {
      teamMatchId: game.competitionKind === 'FRIENDLY' ? 'match-friendly' : 'match-league',
      sideId: game.competitionKind === 'FRIENDLY' ? 'side-match-friendly-home' : 'side-match-league-home',
      summary: null,
      participantUserIds: game.competitionKind === 'FRIENDLY' ? null : new Set([PLAYER_IN]),
    }])),
  );
});

describe('TeamUpcomingGamesService.nextForMemberships — 홈 "다음 경기"', () => {
  const emptyDb = (): FakeDb => ({ lineups: [], participants: [] });

  it('지난 경기를 빼고 리그·친선이 섞인 내 팀 경기 중 가장 가까운 하나를 고른다', async () => {
    const { service, moduleRef } = await buildService(emptyDb());
    try {
      const next = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_A, role: 'member' }], NOW);
      expect(next).toMatchObject({
        gameId: 'game-match-league',
        teamMatchId: 'match-league',
        competitionKind: 'LEAGUE',
        competitionId: LEAGUE_ID,
        opponentName: '상대 FC',
        placeName: '망원 유수지 풋살장',
        teamId: TEAM_A,
        participantCount: 1,
      });
    } finally {
      await moduleRef.close();
    }
  });

  it('킥오프가 지나도 결과가 나가기 전이면 3시간까지 그 경기에 머물고, 3시간이 지나면 다음 친선 경기로 넘어간다', async () => {
    const { service, moduleRef } = await buildService(emptyDb());
    const memberships = [{ teamId: TEAM_A, role: 'member' }];
    try {
      const at = async (now: Date) => (await service.nextForMemberships(PLAYER_IN, memberships, now))?.gameId;
      expect(await at(LEAGUE_STARTED)).toBe('game-match-league');
      expect(await at(new Date(LEAGUE_KICKOFF.getTime() + 3 * HOUR))).toBe('game-match-league');
      const next = await service.nextForMemberships(PLAYER_IN, memberships, LEAGUE_GRACE_OVER);
      expect(next).toMatchObject({ gameId: 'game-match-friendly', competitionKind: 'FRIENDLY', participantCount: null });
    } finally {
      await moduleRef.close();
    }
  });

  it('결과가 나가 팀매치가 완료되면 3시간 안이어도 바로 다음 경기로 넘어간다', async () => {
    const { service, moduleRef } = await buildService({ ...emptyDb(), completedTeamMatchIds: ['match-league'] });
    try {
      const next = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_A, role: 'member' }], LEAGUE_STARTED);
      expect(next?.gameId).toBe('game-match-friendly');
    } finally {
      await moduleRef.close();
    }
  });

  it('출전 명단에 든 선수는 출전, 이번 경기에서 빠진 선수는 출전 아님으로 같은 경기를 다르게 본다', async () => {
    const { service, moduleRef } = await buildService(emptyDb());
    try {
      const memberships = [{ teamId: TEAM_A, role: 'member' }];
      const asIn = await service.nextForMemberships(PLAYER_IN, memberships, NOW);
      const asOut = await service.nextForMemberships(PLAYER_OUT, memberships, NOW);
      expect(asIn?.gameId).toBe('game-match-league');
      expect(asOut?.gameId).toBe('game-match-league');
      expect(asIn?.viewerParticipating).toBe(true);
      expect(asOut?.viewerParticipating).toBe(false);
    } finally {
      await moduleRef.close();
    }
  });

  it('친선은 최신 제출본 참석명단에 든 사람만 출전 — 임시 저장만 있으면 아무도 아니고, 다시 열린 초안은 제출본을 밀어내지 않는다', async () => {
    const afterLeague = LEAGUE_GRACE_OVER;
    const memberships = [{ teamId: TEAM_A, role: 'member' }];
    const submitted: FakeDb = {
      lineups: [{ id: 'lineup-1', gameId: 'game-match-friendly', sideId: 'side-match-friendly-home', revision: 1, state: 'SUBMITTED' }],
      participants: [{ lineupId: 'lineup-1', userId: PLAYER_IN }],
    };
    const draftOnly: FakeDb = {
      lineups: [{ id: 'lineup-1', gameId: 'game-match-friendly', sideId: 'side-match-friendly-home', revision: 1, state: 'DRAFT' }],
      participants: [{ lineupId: 'lineup-1', userId: PLAYER_IN }],
    };
    // 제출 뒤 정정하려고 연 초안(OUT 을 새로 넣음)은 아직 제출 전이라 출전 판정은 직전 제출본을 따른다.
    const reopened: FakeDb = {
      lineups: [
        { id: 'lineup-1', gameId: 'game-match-friendly', sideId: 'side-match-friendly-home', revision: 1, state: 'SUBMITTED' },
        { id: 'lineup-2', gameId: 'game-match-friendly', sideId: 'side-match-friendly-home', revision: 2, state: 'DRAFT' },
      ],
      participants: [
        { lineupId: 'lineup-1', userId: PLAYER_IN },
        { lineupId: 'lineup-2', userId: PLAYER_OUT },
      ],
    };

    const results: Record<string, [boolean | undefined, boolean | undefined]> = {};
    for (const [label, db] of Object.entries({ submitted, draftOnly, reopened })) {
      const { service, moduleRef } = await buildService(db);
      try {
        const asIn = await service.nextForMemberships(PLAYER_IN, memberships, afterLeague);
        const asOut = await service.nextForMemberships(PLAYER_OUT, memberships, afterLeague);
        results[label] = [asIn?.viewerParticipating, asOut?.viewerParticipating];
      } finally {
        await moduleRef.close();
      }
    }
    expect(results).toEqual({ submitted: [true, false], draftOnly: [false, false], reopened: [true, false] });
  });

  it('팀이 여럿이면 팀을 가리지 않고 가장 가까운 경기를 고른다', async () => {
    const { service, moduleRef } = await buildService(emptyDb());
    try {
      const next = await service.nextForMemberships(
        PLAYER_IN,
        [
          { teamId: TEAM_B, role: 'owner' },
          { teamId: TEAM_A, role: 'member' },
        ],
        NOW,
      );
      expect(next?.gameId).toBe('game-match-league');
      expect(next?.viewerCanManage).toBe(false);
    } finally {
      await moduleRef.close();
    }
  });

  it('팀장·매니저 팀의 경기면 관리 권한이 true 다', async () => {
    const { service, moduleRef } = await buildService(emptyDb());
    try {
      const asManager = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_A, role: 'manager' }], NOW);
      const asMember = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_A, role: 'member' }], NOW);
      expect([asManager?.viewerCanManage, asMember?.viewerCanManage]).toEqual([true, false]);
    } finally {
      await moduleRef.close();
    }
  });

  it('내 팀이 아닌 팀의 경기는 더 가까워도 나오지 않는다', async () => {
    const { service, moduleRef } = await buildService(emptyDb());
    try {
      // TEAM_X 의 경기(15:30)가 팀 A 의 다음 경기(16:10)보다 빠르다.
      const next = await service.nextForMemberships(OUTSIDER, [{ teamId: TEAM_A, role: 'member' }], NOW);
      expect(next?.teamId).toBe(TEAM_A);
      expect(await service.nextForMemberships(OUTSIDER, [], NOW)).toBeNull();
    } finally {
      await moduleRef.close();
    }
  });
});

// 대진은 공개됐는데 어드민이 경기 시각을 아직 넣지 않은 대회 경기.
const untimedFixture = (id: string, hostTeamId: string, round: string, fixtureNumber: number): FakeMatch => ({
  id,
  startAt: null,
  hostTeamId,
  hostName: hostTeamId === TEAM_T ? '시각 미정 팀' : '팀A',
  kind: 'TOURNAMENT',
  placeName: null,
  round,
  fixtureNumber,
});

describe('TeamUpcomingGamesService — 시각 미정 대회 경기도 다음 경기다', () => {
  const memberships = [{ teamId: TEAM_T, role: 'member' }];
  const untimedOnly = (): FakeDb => ({
    lineups: [],
    participants: [],
    // 일부러 진행 순서와 반대로 늘어놓는다 — 결승, 조별 2라운드, 조별 1라운드.
    extraMatches: [
      untimedFixture('match-t-final', TEAM_T, 'final', 1),
      untimedFixture('match-t-r2', TEAM_T, 'league_r2', 2),
      untimedFixture('match-t-r1', TEAM_T, 'league_r1', 1),
    ],
  });

  it('시각 있는 경기가 하나도 없으면 홈 "다음 경기"가 시각 미정 경기 중 대회 진행 순서상 첫 경기를 가리킨다', async () => {
    const { service, moduleRef } = await buildService(untimedOnly());
    try {
      const next = await service.nextForMemberships(PLAYER_IN, memberships, NOW);
      expect(next).toMatchObject({
        gameId: 'game-match-t-r1',
        teamMatchId: 'match-t-r1',
        competitionKind: 'TOURNAMENT',
        competitionId: TOURNAMENT_ID,
        title: '퀸즈컵 · A조 · 조별리그 1라운드',
        opponentName: '상대 FC',
        scheduledAt: null,
        teamId: TEAM_T,
        viewerCanManage: false,
      });
    } finally {
      await moduleRef.close();
    }
  });

  it('팀장도 같은 경기를 받고 관리 권한만 다르다', async () => {
    const { service, moduleRef } = await buildService(untimedOnly());
    try {
      const next = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_T, role: 'owner' }], NOW);
      expect(next).toMatchObject({ gameId: 'game-match-t-r1', scheduledAt: null, viewerCanManage: true });
    } finally {
      await moduleRef.close();
    }
  });

  it('시각 있는 경기가 있으면 다른 팀의 시각 미정 경기보다 항상 앞선다 — 가장 먼 친선 경기여도', async () => {
    const { service, moduleRef } = await buildService(untimedOnly());
    try {
      const both = [...memberships, { teamId: TEAM_B, role: 'owner' }];
      // 팀 B 의 유일한 경기는 10/5 친선이다. 그래도 시각 미정 경기(팀 T)보다 먼저다.
      const next = await service.nextForMemberships(PLAYER_IN, both, NOW);
      expect(next).toMatchObject({ gameId: 'game-match-b', competitionKind: 'FRIENDLY' });
      expect(next?.scheduledAt).toEqual(new Date('2026-10-05T10:00:00.000Z'));
    } finally {
      await moduleRef.close();
    }
  });

  it('팀 상세 목록은 시각 있는 경기 뒤에 시각 미정 경기를 진행 순서대로 붙이고 scheduledAt 을 null 로 내린다', async () => {
    const db: FakeDb = {
      lineups: [],
      participants: [],
      extraMatches: [
        untimedFixture('match-a-final', TEAM_A, 'final', 1),
        untimedFixture('match-a-r1', TEAM_A, 'league_r1', 1),
      ],
    };
    const { service, moduleRef } = await buildService(db);
    try {
      const list = await service.listForTeam({ id: PLAYER_IN } as never, TEAM_A, NOW);
      expect(list.items.map((item) => [item.gameId, item.scheduledAt])).toEqual([
        ['game-match-league', LEAGUE_KICKOFF],
        ['game-match-friendly', FRIENDLY_KICKOFF],
        ['game-match-a-r1', null],
        ['game-match-a-final', null],
      ]);
    } finally {
      await moduleRef.close();
    }
  });

  it('결과가 나가 완료된 시각 미정 경기는 다음 경기에서 빠진다', async () => {
    const { service, moduleRef } = await buildService({ ...untimedOnly(), completedTeamMatchIds: ['match-t-r1'] });
    try {
      const next = await service.nextForMemberships(PLAYER_IN, memberships, NOW);
      expect(next?.gameId).toBe('game-match-t-r2');
    } finally {
      await moduleRef.close();
    }
  });
});

describe('TeamUpcomingGamesService.listForTeam — 팀 상세 "다가오는 경기"의 내 출전', () => {
  // 친선 참석명단은 OUT 만 제출했다 — 리그와 반대로 갈려야 칩이 경기마다 따로 판정되는지 드러난다.
  const db = (): FakeDb => ({
    lineups: [{ id: 'lineup-f', gameId: 'game-match-friendly', sideId: 'side-match-friendly-home', revision: 1, state: 'SUBMITTED' }],
    participants: [{ lineupId: 'lineup-f', userId: PLAYER_OUT }],
  });

  it('같은 팀원이라도 출전하는 경기에만 viewerParticipating 이 true 이고 목록 자체는 같다', async () => {
    const { service, moduleRef } = await buildService(db());
    try {
      const asIn = await service.listForTeam({ id: PLAYER_IN } as never, TEAM_A, NOW);
      const asOut = await service.listForTeam({ id: PLAYER_OUT } as never, TEAM_A, NOW);
      const view = (items: Array<{ gameId: string; viewerParticipating: boolean }>) =>
        Object.fromEntries(items.map((item) => [item.gameId, item.viewerParticipating]));

      expect(view(asIn.items)).toEqual({ 'game-match-league': true, 'game-match-friendly': false });
      expect(view(asOut.items)).toEqual({ 'game-match-league': false, 'game-match-friendly': true });
    } finally {
      await moduleRef.close();
    }
  });

  it('킥오프가 지난 경기는 결과 전이어도 바로 빠진다 — 3시간 머무는 것은 홈 "다음 경기" 뿐이다', async () => {
    const { service, moduleRef } = await buildService(db());
    try {
      const list = await service.listForTeam({ id: PLAYER_IN } as never, TEAM_A, LEAGUE_STARTED);
      const home = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_A, role: 'member' }], LEAGUE_STARTED);
      expect(list.items.map((item) => item.gameId)).toEqual(['game-match-friendly']);
      expect(home?.gameId).toBe('game-match-league');
    } finally {
      await moduleRef.close();
    }
  });

  it('팀원이 아니면 목록을 받지 못한다(403)', async () => {
    const { service, moduleRef } = await buildService(db());
    try {
      await expect(service.listForTeam({ id: OUTSIDER } as never, TEAM_A, NOW)).rejects.toMatchObject({ status: 403 });
    } finally {
      await moduleRef.close();
    }
  });
});

describe('홈 "다음 경기" 읽기 비용', () => {
  type ReadArgs = { where: { status?: string; AND?: Array<{ startAt?: null }> } };
  const isUntimedRead = ([args]: [ReadArgs]) => args.where.AND?.some((clause) => clause.startAt === null) ?? false;
  const isCandidateRead = ([args]: [ReadArgs]) => args.where.status === 'matched';
  const untimedExtras = (): FakeMatch[] => [
    untimedFixture('match-a-r1', TEAM_A, 'league_r1', 1),
    untimedFixture('match-t-r1', TEAM_T, 'league_r1', 1),
  ];

  it('시각 있는 경기가 있으면 시각 미정 대진을 읽지 않고, 홈 카드가 쓰지 않는 라인업 상태도 읽지 않는다', async () => {
    const { service, prisma, moduleRef } = await buildService({ lineups: [], participants: [], extraMatches: untimedExtras() });
    try {
      const next = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_A, role: 'member' }], NOW);

      expect(next?.gameId).toBe('game-match-league');
      const reads = prisma.v1TeamMatch.findMany.mock.calls.filter(isCandidateRead as never) as unknown as Array<[ReadArgs]>;
      expect(reads).toHaveLength(1);
      expect(reads.some(isUntimedRead)).toBe(false);
      expect(prisma.v1GameLineup.findMany).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  it('시각 있는 경기가 하나도 없을 때만 시각 미정 대진을 읽는다', async () => {
    const { service, prisma, moduleRef } = await buildService({ lineups: [], participants: [], extraMatches: untimedExtras() });
    try {
      const next = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_T, role: 'member' }], NOW);

      expect(next?.gameId).toBe('game-match-t-r1');
      const reads = prisma.v1TeamMatch.findMany.mock.calls.filter(isCandidateRead as never) as unknown as Array<[ReadArgs]>;
      expect(reads.map(isUntimedRead)).toEqual([false, true]);
    } finally {
      await moduleRef.close();
    }
  });

  it('다음 경기의 기준 명단과 팀 경기 순서를 한꺼번에 읽는다 — 하나가 끝나야 다음을 시작하면 멈춘다', async () => {
    const { service, moduleRef } = await buildService({ lineups: [], participants: [] });
    try {
      let started = 0;
      let release!: () => void;
      const bothStarted = new Promise<void>((resolve) => (release = resolve));
      const gate = async () => {
        if (++started === 2) release();
        await bothStarted;
      };
      const base = { source: 'REGISTRATION' as const, entries: [entry(PLAYER_IN), entry(PLAYER_OUT)] };
      jest.mocked(loadCompetitionRosterBase).mockImplementationOnce(async () => {
        await gate();
        return base;
      });
      jest.mocked(loadTeamCompetitionGameOrder).mockImplementationOnce(async () => {
        await gate();
        return [];
      });

      const next = await service.nextForMemberships(PLAYER_IN, [{ teamId: TEAM_A, role: 'member' }], NOW);

      expect(started).toBe(2);
      expect(next).toMatchObject({ gameId: 'game-match-league', viewerParticipating: true, participantCount: 1 });
    } finally {
      await moduleRef.close();
    }
  });

  it('어느 시각·어느 팀 조합에서도 다음 경기 목록의 첫 경기와 같다', async () => {
    const { moduleRef } = await buildService({ lineups: [], participants: [], extraMatches: untimedExtras() });
    try {
      const lineupTodos = moduleRef.get(LineupTodoService);
      const options = { startedWithinMs: 3 * HOUR, includeUntimedTournamentGames: true };
      const cases: Array<[string[], Date]> = [
        [[TEAM_A], NOW],
        [[TEAM_A], LEAGUE_STARTED],
        [[TEAM_A], LEAGUE_GRACE_OVER],
        [[TEAM_A], new Date(FRIENDLY_KICKOFF.getTime() + HOUR)],
        [[TEAM_T], NOW],
        [[TEAM_A, TEAM_T], NOW],
        [[TEAM_A, TEAM_B, TEAM_T], LEAGUE_GRACE_OVER],
        [[TEAM_B], new Date('2026-10-06T00:00:00.000Z')],
        [[], NOW],
      ];
      for (const [teamIds, now] of cases) {
        const first = (await lineupTodos.listUpcomingForTeams(teamIds, now, options))[0] ?? null;
        const next = await lineupTodos.nextUpcomingForTeams(teamIds, now, options);
        const expected = first === null ? null : Object.fromEntries(Object.entries(first).filter(([key]) => key !== 'lineupState'));
        expect({ teamIds, now, next }).toEqual({ teamIds, now, next: expected });
      }
    } finally {
      await moduleRef.close();
    }
  });

  it('목록 수집은 시각 있는 경기와 시각 미정 경기를 한꺼번에 읽는다 — 하나가 끝나야 다른 하나를 시작하면 멈춘다', async () => {
    const { prisma, moduleRef } = await buildService({ lineups: [], participants: [], extraMatches: untimedExtras() });
    try {
      const lineupTodos = moduleRef.get(LineupTodoService);
      const answer = prisma.v1TeamMatch.findMany.getMockImplementation() as (args: ReadArgs) => Promise<unknown>;
      let release!: () => void;
      const bothStarted = new Promise<void>((resolve) => (release = resolve));
      let started = 0;
      prisma.v1TeamMatch.findMany.mockImplementation(((args: ReadArgs) => {
        if (args.where.status === 'matched' && ++started === 2) release();
        return args.where.status === 'matched' ? bothStarted.then(() => answer(args)) : answer(args);
      }) as never);

      const list = await lineupTodos.listUpcomingForTeams([TEAM_A, TEAM_T], NOW, { includeUntimedTournamentGames: true });

      expect(started).toBe(2);
      expect(list.map((game) => game.gameId)).toEqual([
        'game-match-league',
        'game-match-friendly',
        'game-match-a-r1',
        'game-match-t-r1',
      ]);
    } finally {
      await moduleRef.close();
    }
  });
});
