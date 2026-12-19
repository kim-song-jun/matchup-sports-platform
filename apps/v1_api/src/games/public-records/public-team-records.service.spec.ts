import { PUBLIC_COMPETITION_WHERE, publicCompetitionTeamMatchSql } from '../../common/competition/competition-visibility';
import type { PrismaService } from '../../prisma/prisma.service';
import { PublicTeamRecordsService } from './public-team-records.service';

function buildBackfilledGoalPrisma(goalEvents: unknown[] | null, resultParticipants: unknown[] = []): PrismaService {
  const playedAt = new Date('2026-08-09T02:00:00.000Z');
  const officialAt = new Date('2026-08-10T02:00:00.000Z');
  const factFindMany = jest.fn().mockResolvedValue([
    {
      id: 'fact-1',
      revisionId: 'revision-1',
      gameId: 'game-1',
      opponentTeamId: 'team-2',
      tournamentId: 'tournament-1',
      result: 'WON',
      goalsFor: 1,
      goalsAgainst: 0,
      playedAt,
      resultRevision: {
        resultParticipants,
        score: { home: 1, away: 0 },
        // 이 골은 V1GameEvent 에 없다 — 리비전 JSON 에만 존재한다.
        goalEvents,
        game: {
          currentOfficialRevisionId: 'revision-1',
          visibilityPolicy: { mode: 'LIVE' },
          teamMatchId: null,
          sides: [
            { id: 'side-home', sideKey: 'HOME', teamId: 'team-1' },
            { id: 'side-away', sideKey: 'AWAY', teamId: 'team-2' },
          ],
          participants: [
            { id: 'participant-1', sideId: 'side-home', userId: 'user-1', displayNameSnapshot: '김도윤', jerseyNumber: 7 },
          ],
        },
      },
      officialAt,
    },
  ]);
  const prisma = {
    v1GameOperationFlag: { findUnique: jest.fn().mockResolvedValue({ value: 'on' }) },
    v1Team: {
      findUnique: jest.fn().mockResolvedValue({ id: 'team-1', name: '서울 유나이티드', profile: null }),
      findMany: jest.fn().mockResolvedValue([{ id: 'team-2', name: '부산 FC', profile: null }]),
    },
    v1TeamRecordFact: { findMany: factFindMany },
    v1Tournament: {
      // BE-5: 대회 제목과 리그 제목을 같은 테이블에서 읽는다 — `kind` 로 갈린다.
      findMany: jest.fn(async ({ where }: { where: { kind?: string } }) =>
        where.kind === 'regular_league' ? [] : [{ id: 'tournament-1', title: '주말 리그' }],
      ),
    },
    v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
    // 이벤트 테이블은 비어 있다 — 골은 리비전 JSON 에만 있다.
    v1GameEvent: { findMany: jest.fn().mockResolvedValue([]) },
    v1ParticipantIdentityLinkCurrent: {
      findMany: jest.fn().mockResolvedValue([{ participantId: 'participant-1', linkId: 'link-1', userId: 'user-1' }]),
    },
    v1UserRecordConsent: {
      findMany: jest.fn().mockResolvedValue([{ userId: 'user-1', state: 'GRANTED' }]),
    },
    v1ParticipantConsentSnapshot: { findMany: jest.fn().mockResolvedValue([]) },
    v1UserProfile: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([{ id: 'fact-1', playedAt }])
      .mockResolvedValueOnce([
        { category: 'tournament', played: 1, won: 1, drawn: 0, lost: 0, goalsFor: 1, goalsAgainst: 0 },
      ])
      .mockResolvedValueOnce([{ season: '2026', tournament: 1, league: 0, friendly: 0 }]),
  } as unknown as PrismaService;
  return prisma;
}

describe('PublicTeamRecordsService', () => {
  it('orders, filters, and presents team records by the match date instead of correction time', async () => {
    const playedAt = new Date('2026-08-09T02:00:00.000Z');
    const officialAt = new Date('2026-08-20T11:00:00.000Z');
    const factFindMany = jest.fn().mockResolvedValue([
      {
        id: 'fact-1',
        revisionId: 'revision-2',
        gameId: 'game-1',
        opponentTeamId: 'team-2',
        tournamentId: 'tournament-1',
        result: 'WON',
        goalsFor: 2,
        goalsAgainst: 1,
        playedAt,
        resultRevision: {
          score: { home: 2, away: 1 },
          goalEvents: null,
          game: {
            currentOfficialRevisionId: 'revision-2',
            // 공개 가시성 정책이 없으면 서비스가 fail-closed 로 hidden 처리해 행이 전부 걸러진다
            // (형제 서비스 public-tournament-records 와 같은 규칙). 실제 응답에는 항상 실려 온다.
            visibilityPolicy: { mode: 'LIVE' },
            teamMatchId: null,
            sides: [
              { id: 'side-home', sideKey: 'HOME', teamId: 'team-1' },
              { id: 'side-away', sideKey: 'AWAY', teamId: 'team-2' },
            ],
            participants: [],
          },
        },
        officialAt,
      },
    ]);
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'fact-1', playedAt }])
      .mockResolvedValueOnce([
        { category: 'tournament', played: 1, won: 1, drawn: 0, lost: 0, goalsFor: 2, goalsAgainst: 1 },
      ])
      .mockResolvedValueOnce([{ season: '2026', tournament: 1, league: 0, friendly: 0 }]);
    const prisma = {
      // 공개 가시성 판정(PUBLIC_LIVE 플래그)을 서비스가 조회한다 — 같은 디렉터리의
      // public-tournament-records 계열 스펙과 같은 모킹 관례를 따른다.
      v1GameOperationFlag: { findUnique: jest.fn().mockResolvedValue({ value: 'on' }) },
      v1Team: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'team-1',
          name: '서울 유나이티드',
          profile: { logoUrl: '/team-1.png' },
        }),
        findMany: jest.fn().mockResolvedValue([
          { id: 'team-2', name: '부산 FC', profile: { logoUrl: '/team-2.png' } },
        ]),
      },
      v1TeamRecordFact: { findMany: factFindMany },
      // BE-5: 대회 제목과 리그 제목을 **같은 테이블**에서 읽는다 — `kind` 로 갈린다.
      v1Tournament: {
        findMany: jest.fn(async ({ where }: { where: { kind?: string } }) =>
          where.kind === 'regular_league' ? [] : [{ id: 'tournament-1', title: '주말 리그' }],
        ),
      },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1GameEvent: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: queryRaw,
    } as unknown as PrismaService;

    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {
      season: '2026',
    });

    expect(factFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['fact-1'] } },
      }),
    );
    const pageQuery = queryRaw.mock.calls[0]?.[0] as { strings?: readonly string[] };
    expect(pageQuery.strings?.join(' ')).toContain('ORDER BY trf.played_at DESC, trf.id DESC');
    expect(pageQuery.strings?.join(' ')).toContain('trf.played_at >=');
    for (const callIndex of [0, 1, 2]) {
      const sql = (queryRaw.mock.calls[callIndex]?.[0] as { strings?: readonly string[] }).strings?.join(' ');
      expect(sql).toContain(publicCompetitionTeamMatchSql('tm').sql);
    }
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        playedAt: playedAt.toISOString(),
        type: 'tournament',
        leagueId: null,
        leagueTitle: null,
      }),
    );
    expect(result.items[0]).not.toHaveProperty('officialAt');
    // 시즌 드롭다운 선택지는 하드코딩된 연도 목록이 아니라 이 팀 전용 3번째 $queryRaw
    // 결과를 그대로 반영해야 한다.
    expect(result.availableSeasons).toEqual(['2026']);
    // 시즌 목록 줄마다 보이는 경기 수 — 같은 쿼리의 종류별 수를 합쳐 전체 수를 만든다.
    expect(result.seasonCounts).toEqual([
      { season: '2026', played: 1, byType: { tournament: 1, league: 0, friendly: 0 } },
    ]);
    const seasonSql = (queryRaw.mock.calls[2]?.[0] as { strings?: readonly string[] }).strings?.join(' ');
    // 수는 요약과 같은 기준(결과 비공개 제외)이어야 하고, 시즌 후보 자체는 결과 비공개 경기도 남긴다.
    expect(seasonSql).toContain("COUNT(*) FILTER (WHERE vp.mode IN ('LIVE', 'OFFICIAL_ONLY')");
    expect(seasonSql).toContain("vp.mode IN ('LIVE', 'STATUS_ONLY', 'OFFICIAL_ONLY')");
    expect(seasonSql).toContain('GROUP BY season');
    // 전체 요약 + 종류별 구간 집계가 한 그룹 쿼리 결과에서 함께 나온다 -- tournament
    // 카테고리 1건만 있었으니 league/friendly 는 0으로 채워져야 한다(값을 지어내지 않는다).
    expect(result.summary).toEqual({
      played: 1,
      won: 1,
      drawn: 0,
      lost: 0,
      goalsFor: 2,
      goalsAgainst: 1,
      byType: {
        tournament: { played: 1, won: 1, drawn: 0, lost: 0, goalsFor: 2, goalsAgainst: 1 },
        league: { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 },
        friendly: { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 },
      },
    });
  });

  it('classifies a league team-match fact and resolves its leagueId/leagueTitle through the team match', async () => {
    const playedAt = new Date('2026-08-09T02:00:00.000Z');
    const factFindMany = jest.fn().mockResolvedValue([
      {
        id: 'fact-league-1',
        revisionId: 'revision-9',
        gameId: 'game-9',
        opponentTeamId: 'team-2',
        tournamentId: null,
        result: 'LOST',
        goalsFor: 0,
        goalsAgainst: 3,
        playedAt,
        resultRevision: {
          score: { home: 0, away: 3 },
          goalEvents: null,
          game: {
            currentOfficialRevisionId: 'revision-9',
            visibilityPolicy: { mode: 'LIVE' },
            teamMatchId: 'team-match-9',
            sides: [
              { id: 'side-home', sideKey: 'HOME', teamId: 'team-1' },
              { id: 'side-away', sideKey: 'AWAY', teamId: 'team-2' },
            ],
            participants: [],
          },
        },
      },
    ]);
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'fact-league-1', playedAt }])
      .mockResolvedValueOnce([
        { category: 'league', played: 1, won: 0, drawn: 0, lost: 1, goalsFor: 0, goalsAgainst: 3 },
      ])
      .mockResolvedValueOnce([{ season: '2026', tournament: 1, league: 0, friendly: 0 }]);
    const teamMatchFindMany = jest.fn().mockResolvedValue([{ id: 'team-match-9', leagueId: 'league-1' }]);
    const leagueFindMany = jest.fn().mockResolvedValue([{ id: 'league-1', title: '2026 여름 정규 리그' }]);
    const prisma = {
      v1GameOperationFlag: { findUnique: jest.fn().mockResolvedValue({ value: 'on' }) },
      v1Team: {
        findUnique: jest.fn().mockResolvedValue({ id: 'team-1', name: '서울 유나이티드', profile: null }),
        findMany: jest.fn().mockResolvedValue([{ id: 'team-2', name: '부산 FC', profile: null }]),
      },
      v1TeamRecordFact: { findMany: factFindMany },
      v1Tournament: {
        // BE-5: 대회 제목과 리그 제목을 같은 테이블에서 읽는다 — `kind` 로 갈린다.
        findMany: jest.fn(async (args: { where: { kind?: string } }) =>
          args.where.kind === 'regular_league' ? leagueFindMany(args) : [],
        ),
      },
      v1TeamMatch: { findMany: teamMatchFindMany },
      v1GameEvent: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: queryRaw,
    } as unknown as PrismaService;

    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {});

    expect(teamMatchFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['team-match-9'] } } }),
    );
    // BE-5: 리그도 통합 축에서 읽으므로 `kind` 조건이 함께 붙는다 — 그게 빠지면 리그가
    // 아닌 대회가 리그 제목으로 붙을 수 있으니 조건도 함께 단언한다.
    expect(leagueFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['league-1'] }, kind: 'regular_league', ...PUBLIC_COMPETITION_WHERE } }),
    );
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        type: 'league',
        leagueId: 'league-1',
        leagueTitle: '2026 여름 정규 리그',
        tournamentId: null,
        tournamentTitle: null,
      }),
    );
  });

  it('sends the type filter to the raw page query and skips league/tournament lookups when nothing needs them', async () => {
    const playedAt = new Date('2026-08-09T02:00:00.000Z');
    const factFindMany = jest.fn().mockResolvedValue([
      {
        id: 'fact-friendly-1',
        revisionId: 'revision-3',
        gameId: 'game-3',
        opponentTeamId: null,
        tournamentId: null,
        result: 'DRAWN',
        goalsFor: 1,
        goalsAgainst: 1,
        playedAt,
        resultRevision: {
          score: { home: 1, away: 1 },
          goalEvents: null,
          game: {
            currentOfficialRevisionId: 'revision-3',
            visibilityPolicy: { mode: 'LIVE' },
            teamMatchId: 'team-match-3',
            sides: [
              { id: 'side-home', sideKey: 'HOME', teamId: 'team-1' },
              { id: 'side-away', sideKey: 'AWAY', teamId: null },
            ],
            participants: [],
          },
        },
      },
    ]);
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'fact-friendly-1', playedAt }])
      .mockResolvedValueOnce([
        { category: 'friendly', played: 1, won: 0, drawn: 1, lost: 0, goalsFor: 1, goalsAgainst: 1 },
      ])
      .mockResolvedValueOnce([{ season: '2026', tournament: 1, league: 0, friendly: 0 }]);
    const teamMatchFindMany = jest.fn().mockResolvedValue([{ id: 'team-match-3', leagueId: null }]);
    const leagueFindMany = jest.fn();
    const prisma = {
      v1GameOperationFlag: { findUnique: jest.fn().mockResolvedValue({ value: 'on' }) },
      v1Team: {
        findUnique: jest.fn().mockResolvedValue({ id: 'team-1', name: '서울 유나이티드', profile: null }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      v1TeamRecordFact: { findMany: factFindMany },
      v1Tournament: {
        // BE-5: 대회 제목과 리그 제목을 같은 테이블에서 읽는다 — `kind` 로 갈린다.
        findMany: jest.fn(async (args: { where: { kind?: string } }) =>
          args.where.kind === 'regular_league' ? leagueFindMany(args) : [],
        ),
      },
      v1TeamMatch: { findMany: teamMatchFindMany },
      v1GameEvent: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: queryRaw,
    } as unknown as PrismaService;

    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', { type: 'friendly' });

    const pageQuery = queryRaw.mock.calls[0]?.[0] as { strings?: readonly string[] };
    expect(pageQuery.strings?.join(' ')).toContain('trf.tournament_id IS NULL AND tm.league_id IS NULL');
    // leagueIds 는 전부 null 이었으니 v1Tournament.findMany 는 아예 호출되지 않아야 한다
    // (N+1 방지 배치 조회가 빈 배열일 때 여전히 왕복을 만들지 않는지 확인).
    expect(leagueFindMany).not.toHaveBeenCalled();
    expect(result.items[0]).toEqual(expect.objectContaining({ type: 'friendly', leagueId: null }));
  });

  /**
   * 백필된 골은 `V1GameEvent` 행이 아니라 공식 리비전의 `goalEvents`(JSON)에만 있다.
   * consent 조회 대상을 이벤트 테이블에서만 모으면 그런 골의 참가자는 `consentMap` 에
   * 없어서 `profileHref` 가 영영 붙지 않는다(Copilot 리뷰 지적).
   *
   * 이름 게이팅에서는 이 구멍이 드러나지 않았다 — 정책 공개 기본값에서
   * `resolveParticipantNameEligible` 이 consent 를 보지 않고 항상 true 를 돌려주기
   * 때문이다. 프로필 링크가 처음으로 이 경로를 실제로 사용한다.
   */
  it('백필된 골(goalEvents JSON)의 참가자도 동의 조회 대상에 포함해 프로필 링크가 붙는다', async () => {
    const prisma = buildBackfilledGoalPrisma([
      // 이 골은 V1GameEvent 에 없다 — 리비전 JSON 에만 존재한다.
      { id: 'goal-1', sideId: 'side-home', participantId: 'participant-1', minute: 12, period: 1, ownGoal: false },
    ]);

    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {});

    expect(result.items[0].events[0]).toEqual(
      expect.objectContaining({ participantName: '김도윤', profileHref: '/users/user-1' }),
    );
  });

  it('득점자를 기록하지 않은 익명 골은 가짜 이름 없이 participantName 이 null 이다', async () => {
    const prisma = buildBackfilledGoalPrisma([
      { id: 'goal-1', sideId: 'side-home', participantId: 'participant-1', minute: 12, period: 1, ownGoal: false },
      { id: 'goal-2', sideId: 'side-home', participantId: null, playerNameSnapshot: null, minute: 30, period: 1, ownGoal: false },
      { id: 'goal-3', sideId: 'side-home', participantId: null, playerNameSnapshot: '게스트 득점자', minute: 40, period: 2, ownGoal: false },
    ]);

    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {});

    const names = result.items[0].events.map((event) => event.participantName);
    expect(names).toEqual(['김도윤', null, '게스트 득점자']);
  });

  describe('몰수 표시(isForfeit)', () => {
    type RevisionOutcome = { outcomeReason: string; reason: string | null };

    function forfeitFact(
      n: number,
      outcome: RevisionOutcome,
      result: 'WON' | 'LOST',
      policyMode: 'LIVE' | 'STATUS_ONLY' = 'LIVE',
    ) {
      return {
        id: `fact-${n}`,
        revisionId: `revision-${n}`,
        gameId: `game-${n}`,
        opponentTeamId: 'team-2',
        tournamentId: 'tournament-1',
        result,
        goalsFor: result === 'WON' ? 1 : 0,
        goalsAgainst: result === 'WON' ? 0 : 1,
        playedAt: new Date(`2026-08-0${n}T02:00:00.000Z`),
        resultRevision: {
          score: { home: 1, away: 0 },
          goalEvents: null,
          ...outcome,
          game: {
            currentOfficialRevisionId: `revision-${n}`,
            visibilityPolicy: { mode: policyMode },
            teamMatchId: null,
            sides: [
              { id: 'side-home', sideKey: 'HOME', teamId: 'team-1' },
              { id: 'side-away', sideKey: 'AWAY', teamId: 'team-2' },
            ],
            participants: [],
          },
        },
      };
    }

    function buildPrisma(facts: ReturnType<typeof forfeitFact>[]) {
      // 실제 Prisma 처럼 select 에 없는 필드는 돌려주지 않는다 — select 누락이 실패로 드러나게 한다.
      const findMany = jest.fn(async (args: { select: { resultRevision: { select: Record<string, unknown> } } }) =>
        facts.map((fact) => {
          const selected = args.select.resultRevision.select;
          const { outcomeReason, reason, ...rest } = fact.resultRevision;
          return {
            ...fact,
            resultRevision: {
              ...rest,
              ...(selected.outcomeReason === true ? { outcomeReason } : {}),
              ...(selected.reason === true ? { reason } : {}),
            },
          };
        }),
      );
      return {
        v1GameOperationFlag: { findUnique: jest.fn().mockResolvedValue({ value: 'on' }) },
        v1Team: {
          findUnique: jest.fn().mockResolvedValue({ id: 'team-1', name: '서울 유나이티드', profile: null }),
          findMany: jest.fn().mockResolvedValue([{ id: 'team-2', name: '부산 FC', profile: null }]),
        },
        v1TeamRecordFact: { findMany: findMany },
        v1Tournament: { findMany: jest.fn().mockResolvedValue([{ id: 'tournament-1', title: '주말 리그' }]) },
        v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
        v1GameEvent: { findMany: jest.fn().mockResolvedValue([]) },
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce(facts.map((fact) => ({ id: fact.id, playedAt: fact.playedAt })))
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ season: '2026', tournament: 1, league: 0, friendly: 0 }]),
      } as unknown as PrismaService;
    }

    it('몰수승·몰수패 행만 isForfeit 이고 정상 종료·중단 행은 아니다', async () => {
      const prisma = buildPrisma([
        forfeitFact(1, { outcomeReason: 'FORFEIT', reason: null }, 'WON'),
        forfeitFact(2, { outcomeReason: 'NORMAL', reason: '[LEAGUE_RESULT_CORRECTION] [LEAGUE_FORFEIT] 불참' }, 'LOST'),
        forfeitFact(3, { outcomeReason: 'NORMAL', reason: null }, 'WON'),
        forfeitFact(4, { outcomeReason: 'ABANDONED', reason: null }, 'WON'),
      ]);

      const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {});

      expect(result.items.map((item) => [item.gameId, item.isForfeit])).toEqual([
        ['game-1', true],
        ['game-2', true],
        ['game-3', false],
        ['game-4', false],
      ]);
    });

    it('결과를 가린 status_only 경기는 몰수 여부도 드러내지 않는다', async () => {
      const prisma = buildPrisma([forfeitFact(1, { outcomeReason: 'FORFEIT', reason: null }, 'WON', 'STATUS_ONLY')]);

      const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {});

      expect(result.items[0]).toEqual(expect.objectContaining({ result: null, isForfeit: false }));
    });
  });
});

describe.each(['events', 'revision'] as const)('팀 전적 자책골 (%s)', (source) => {
  it('실제 선수 정보는 유지하고 상대팀 득점 영역에 표시한다', async () => {
    const goal = { id: 'og-1', sideId: 'side-away', participantId: 'participant-1', minute: 3, period: 1, ownGoal: true };
    const prisma = buildBackfilledGoalPrisma(source === 'revision' ? [goal] : null);
    if (source === 'events') {
      jest.mocked(prisma.v1GameEvent.findMany).mockResolvedValue([
        { id: 'og-1', gameId: 'game-1', type: 'OWN_GOAL', sideId: 'side-away', participantId: 'participant-1', period: 1, clockMs: 180000, payload: null, reversesEventId: null },
      ] as never);
    }
    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {});
    expect(result.items[0].events).toEqual([expect.objectContaining({ type: 'OWN_GOAL', side: 'opponent', participantName: '김도윤', jerseyNumber: 7, profileHref: '/users/user-1' })]);
  });
});


describe('team record corrected cards', () => {
  it('publishes the same corrected card snapshot and profile as match records', async () => {
    const prisma = buildBackfilledGoalPrisma([], [{ participantId: 'participant-1', sideId: 'side-home',
      cards: { yellow: 0, red: 1, events: [{ id: 'red', card: 'RED', minute: 5, period: 2 }] } }]);
    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {});
    expect(result.items[0].events).toEqual([expect.objectContaining({ type: 'CARD', cardColor: 'RED',
      period: 2, clockMs: 300000, participantName: '김도윤', profileHref: '/users/user-1' })]);
  });
});

describe('팀 기록 공개 OFF (recordsVisible=false)', () => {
  function buildHiddenPrisma(membership: { id: string } | null) {
    const prisma = buildBackfilledGoalPrisma([]) as unknown as {
      v1Team: { findUnique: jest.Mock };
      v1TeamMembership?: { findFirst: jest.Mock };
    };
    prisma.v1Team.findUnique = jest.fn().mockResolvedValue({ id: 'team-1', name: '서울 유나이티드', recordsVisible: false, profile: null });
    prisma.v1TeamMembership = { findFirst: jest.fn().mockResolvedValue(membership) };
    return prisma as unknown as PrismaService & { v1TeamMembership: { findFirst: jest.Mock } };
  }

  it('비로그인은 TEAM_RECORDS_HIDDEN(403)으로 막고 멤버십 조회도 하지 않는다', async () => {
    const prisma = buildHiddenPrisma(null);
    await expect(new PublicTeamRecordsService(prisma).getRecords('team-1', {})).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'TEAM_RECORDS_HIDDEN' }),
    });
    expect(prisma.v1TeamMembership.findFirst).not.toHaveBeenCalled();
  });

  it('로그인했어도 활동 멤버가 아니면 막는다', async () => {
    const prisma = buildHiddenPrisma(null);
    await expect(new PublicTeamRecordsService(prisma).getRecords('team-1', {}, 'outsider')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TEAM_RECORDS_HIDDEN' }),
    });
    expect(prisma.v1TeamMembership.findFirst).toHaveBeenCalledWith({
      where: { teamId: 'team-1', userId: 'outsider', status: 'active' },
      select: { id: true },
    });
  });

  it('활동 멤버는 그대로 본다', async () => {
    const prisma = buildHiddenPrisma({ id: 'membership-1' });
    const result = await new PublicTeamRecordsService(prisma).getRecords('team-1', {}, 'member-1');
    expect(result.teamId).toBe('team-1');
  });

  it('기록 공개가 켜져 있으면(기본값) 누구나 보고 멤버십을 조회하지 않는다', async () => {
    const prisma = buildHiddenPrisma(null);
    prisma.v1Team.findUnique = jest.fn().mockResolvedValue({ id: 'team-1', name: '서울 유나이티드', recordsVisible: true, profile: null });
    await expect(new PublicTeamRecordsService(prisma).getRecords('team-1', {})).resolves.toBeDefined();
    expect(prisma.v1TeamMembership.findFirst).not.toHaveBeenCalled();
  });
});
