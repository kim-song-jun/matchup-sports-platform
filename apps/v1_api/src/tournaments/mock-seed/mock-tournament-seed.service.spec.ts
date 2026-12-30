import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MockTournamentSeedService, mockGroupCapacities, mockNamedFinals, readLineupMinPlayers } from './mock-tournament-seed.service';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { competitionFieldDelegate } from '../../../test/helpers/competition-field-delegate';

/**
 * schema.prisma 원문에서 모델별 필드 맵을 만든다.
 * mock prisma 는 payload/select 를 검증하지 않고 로컬 generated client 는 stale 일 수 있어서,
 * "실제로 존재하는 필드인가"를 판정할 권위가 스키마 원문밖에 없다.
 */
function parseSchemaModels(): Map<string, Map<string, string>> {
  const schema = readFileSync(join(__dirname, '../../../prisma/schema.prisma'), 'utf8');
  const models = new Map<string, Map<string, string>>();
  const modelPattern = /model (\w+) \{([\s\S]*?)\n\}/g;
  let match: RegExpExecArray | null;
  while ((match = modelPattern.exec(schema)) !== null) {
    const fields = new Map<string, string>();
    for (const rawLine of match[2].split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('//') || line.startsWith('@@')) continue;
      const [name, type] = line.split(/\s+/);
      if (!name || !type) continue;
      fields.set(name, type.replace(/[?[\]]/g, ''));
    }
    models.set(match[1], fields);
  }
  return models;
}

/** select 트리를 따라 내려가며 각 단계의 키가 그 모델에 실재하는지 확인한다. */
function unknownSelectFields(
  models: Map<string, Map<string, string>>,
  modelName: string,
  select: Record<string, unknown>,
  path = modelName,
): string[] {
  const fields = models.get(modelName);
  if (!fields) return [`${path}: 모델 없음`];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(select)) {
    const fieldType = fields.get(key);
    if (!fieldType) {
      problems.push(`${path}.${key}`);
      continue;
    }
    const nested = (value as { select?: Record<string, unknown> })?.select;
    if (nested) problems.push(...unknownSelectFields(models, fieldType, nested, `${path}.${key}`));
  }
  return problems;
}

const user: V1AuthUser = { id: 'admin-1', email: 'a@teameet.v1', accountStatus: 'active', onboardingStatus: 'completed' };

function makeWorld(teamCount = 4) {
  const teams = Array.from({ length: teamCount }, (_, i) => ({
    id: `team-${i}`,
    name: `팀${i}`,
    memberships: [
      { userId: `owner-${i}`, role: 'owner', user: { email: `owner${i}@teameet.test`, profile: { nickname: `팀장${i}` } } },
      { userId: `member-${i}-1`, role: 'member', user: { email: `m${i}a@teameet.test`, profile: { nickname: `선수${i}A` } } },
      { userId: `member-${i}-2`, role: 'member', user: { email: `m${i}b@teameet.test`, profile: { nickname: `선수${i}B` } } },
    ],
  }));
  const results: Array<Record<string, unknown>> = [];
  const players: Array<Record<string, unknown>> = [];
  const playerRecords: Array<Record<string, unknown>> = [];
  const teamMatches: Array<Record<string, unknown>> = [];
  const games: Array<{ gameId: string; version: number; lastSequence: number }> = [];
  const events: Array<{ gameId: string; sideId: string }> = [];
  const operationHeaders: Array<{ operation: string; headerIdempotencyKey: unknown; bodyIdempotencyKey: unknown }> = [];
  const actorContexts: Array<Record<string, unknown>> = [];
  const registrationTeams = new Map<string, string>();
  const tx = {
    v1TournamentField: competitionFieldDelegate(),
    v1Tournament: { create: jest.fn(async ({ data }: never) => ({ ...(data as object), id: 'tour-1', multiFinalsRevision: 0 })) },
    v1TournamentRegistration: {
      create: jest.fn(async ({ data }: never) => {
        const id = `reg-${registrationTeams.size + 1}`;
        registrationTeams.set(id, (data as { teamId: string }).teamId);
        return { ...(data as object), id };
      }),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, teamId: registrationTeams.get(id) ?? '' }))),
    },
    v1TournamentPlayer: {
      createMany: jest.fn(async ({ data }: { data: unknown[] }) => {
        players.push(...(data as never[]));
        playerRecords.push(...(data as Array<Record<string, unknown>>).map((row, index) => ({ ...row, id: `player-${playerRecords.length + index + 1}`, removedAt: null })));
        return { count: data.length };
      }),
      findMany: jest.fn(async ({ where }: { where: { registrationId?: string; id?: { in: string[] } } }) => {
        const rows = where.id
          ? playerRecords.filter((player) => where.id!.in.includes(player.id as string))
          : playerRecords.filter((player) => player.registrationId === where.registrationId);
        return rows.map((player) => ({
          id: player.id,
          registrationId: player.registrationId,
          userId: player.userId,
          removedAt: null,
          user: { profile: { nickname: `별명-${String(player.userId)}`, displayName: `표시-${String(player.userId)}` } },
        }));
      }),
    },
    v1TournamentGroup: { create: jest.fn(async () => ({ id: 'group-1' })), findFirst: jest.fn(async () => ({ id: 'group-1' })) },
    v1TournamentGroupTeam: { createMany: jest.fn(async () => ({ count: 0 })) },
    v1TeamMatch: {
      create: jest.fn(async ({ data }: never) => { teamMatches.push(data as never); return { id: (data as { id: string }).id }; }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    v1TournamentMatchDetails: {
      create: jest.fn(async ({ data }: never) => data),
      findMany: jest.fn(async ({ where }: { where: { teamMatchId: { in: string[] } } }) => where.teamMatchId.in.map((teamMatchId) => ({ teamMatchId, group: null }))),
    },
    v1TournamentMatchAdvancementEdge: { create: jest.fn(async ({ data }: never) => ({ id: 'edge', ...(data as object) })) },
    // 단계별 경기 시간 재정의 — 시드 대회에는 없으므로 기본 설정을 쓴다.
    v1TournamentStagePeriodSetting: { findUnique: jest.fn(async () => null) },
    v1IdempotencyRecord: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    v1TeamSchedule: { count: jest.fn().mockResolvedValue(0), create: jest.fn() },
    $executeRaw: jest.fn(),
  };
  const prisma = {
    v1Sport: { findFirst: jest.fn().mockResolvedValue({ id: 'sport-futsal', code: 'futsal' }) },
    v1CompetitionConfigVersion: {
      findFirst: jest.fn().mockResolvedValue({ id: 'config-1', lineup: { minPlayers: 3, maxPlayers: 11 } }),
      findUnique: jest.fn().mockResolvedValue({ id: 'config-1', lineup: { minPlayers: 3, maxPlayers: 11 } }),
    },
    v1Game: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const game = games.find((row) => row.gameId === where.id);
        return game === undefined
          ? null
          : {
              ...game,
              sides: [{ id: `side-home-${where.id}`, sideKey: 'HOME' }, { id: `side-away-${where.id}`, sideKey: 'AWAY' }],
              participants: [
                { id: `participant-home-${where.id}`, sideId: `side-home-${where.id}` },
                { id: `participant-away-${where.id}`, sideId: `side-away-${where.id}` },
              ],
            };
      }),
      resultRevisions: { findUnique: jest.fn() },
    },
    v1GameResultRevision: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, score: { home: 0, away: 0 }, goalEvents: [], eventsHash: 'events-hash', mvpParticipantId: null })),
    },
    v1Team: { findMany: jest.fn().mockResolvedValue(teams) },
    v1TournamentMatchDetails: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(12) },
    v1GameSide: { findMany: jest.fn().mockResolvedValue([]) },
    v1GameLineup: { findMany: jest.fn().mockResolvedValue([{ sideId: 'side-1' }, { sideId: 'side-2' }]) },
    $transaction: jest.fn(async (cb: (t: unknown) => Promise<unknown>) => cb(tx)),
  };
  const adminContext = {
    getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-row', role: 'ops' }),
    logAdminAction: jest.fn(),
  };
  const gamesService = {
    createFromSourceInTransaction: jest.fn(async (_tx: unknown, input: { sourceId: string; participants: Array<{ userId: string; displayNameSnapshot: string }> }, context: { actor: Record<string, unknown> }) => {
      actorContexts.push(context.actor);
      const game = { gameId: `game-${games.length + 1}`, sourceType: 'TEAM_MATCH', sourceId: input.sourceId, competitionConfigVersionId: 'config-1', state: 'SCHEDULED', version: 0 };
      games.push({ gameId: game.gameId, version: 0, lastSequence: 0 });
      return game;
    }),
    requestTakeover: jest.fn(async (_user: unknown, gameId: string) => ({ gameId, takeoverToken: 'takeover-token', version: 4, lastSequence: 9, expiresAt: new Date().toISOString() })),
    executeCommand: jest.fn(async (_user: unknown, gameId: string, command: string, headerIdempotencyKey: unknown, dto: { clientCommandId: unknown }) => {
      operationHeaders.push({ operation: command, headerIdempotencyKey, bodyIdempotencyKey: dto.clientCommandId });
      return command === 'start'
        ? { gameId, state: 'LIVE', version: 1, durableCommandId: String(dto.clientCommandId), replayed: false }
        : { gameId, state: 'ENDED', version: 2, durableCommandId: String(dto.clientCommandId), replayed: false, revisionId: `revision-${gameId}`, revision: 1, revisionState: 'SUBMITTED' };
    }),
    appendEvent: jest.fn(async (_user: unknown, gameId: string, headerIdempotencyKey: unknown, dto: { expectedVersion: number; sideId?: string; clientEventId: unknown }) => {
      operationHeaders.push({ operation: 'event', headerIdempotencyKey, bodyIdempotencyKey: dto.clientEventId });
      events.push({ gameId, sideId: dto.sideId ?? '' });
      return {
        gameId,
        state: 'LIVE',
        version: dto.expectedVersion + 1,
        durableCommandId: 'event',
        replayed: false,
        clientEventId: 'event',
        sequence: dto.expectedVersion,
        event: {},
      };
    }),
  };
  const resultReview = {
    officializeResultRevision: jest.fn(async (_user: unknown, gameId: string, _revisionId: string, headerIdempotencyKey: unknown, dto: { clientCommandId: unknown }) => {
      operationHeaders.push({ operation: 'officialize', headerIdempotencyKey, bodyIdempotencyKey: dto.clientCommandId });
      results.push({ gameId });
      return { gameId };
    }),
  };
  const multiFinals = {
    setup: jest.fn().mockResolvedValue({}),
    preview: jest.fn().mockResolvedValue({ revision: 1, previewHash: 'hash' }),
    generate: jest.fn().mockResolvedValue({}),
  };
  const stages = {
    get: jest.fn().mockResolvedValue({ revision: 0 }),
    generate: jest.fn().mockResolvedValue({ revision: 1 }),
    randomize: jest.fn().mockResolvedValue({ revision: 2 }),
  };
  const service = new MockTournamentSeedService(prisma as never, adminContext as never, gamesService as never, resultReview as never, multiFinals as never, stages as never);
  return { service, prisma, tx, results, players, teamMatches, games, events, operationHeaders, actorContexts, adminContext, gamesService, resultReview, multiFinals, stages };
}

describe('MockTournamentSeedService', () => {
  const originalFlag = process.env.V1_ENABLE_MOCK_SEED;
  beforeEach(() => { process.env.V1_ENABLE_MOCK_SEED = 'true'; });
  afterAll(() => { process.env.V1_ENABLE_MOCK_SEED = originalFlag; });
  it('단계별 목업은 기본 두 단계를 저장하고 실제 단계 생성·배정 경로로 연결한다', async () => {
    const { service, tx, stages, gamesService, resultReview } = makeWorld();
    const created = await service.createTournament(user, { format: 'staged', teamCount: 4, status: 'in_progress' });
    expect(tx.v1Tournament.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      format: 'league_knockouts', stagePlan: expect.objectContaining({ stages: [
        expect.objectContaining({ name: '예선', pools: [expect.objectContaining({ capacity: 4, format: 'league' })] }),
        expect.objectContaining({ name: '본선', pools: [expect.objectContaining({ capacity: 2, format: 'knockout' })] }),
      ] }),
    }) }));
    expect(stages.generate).toHaveBeenCalledWith(user, 'tour-1', { expectedRevision: 0 });
    expect(stages.randomize).toHaveBeenCalledWith(user, 'tour-1', { expectedRevision: 1 });
    expect(created).toMatchObject({ format: 'staged', teamCount: 4, status: 'in_progress' });
    expect(created.title).toContain('단계별 대회');
    expect(gamesService.executeCommand).not.toHaveBeenCalled();
    expect(resultReview.officializeResultRevision).not.toHaveBeenCalled();
  });
  it.each([{ withResults: true }, { reviewReady: true }, { status: 'completed' as const }])('단계별 목업의 결과 옵션 %j를 저장 전에 거절한다', async input => {
    const { service, prisma } = makeWorld();
    await expect(service.createTournament(user, { format: 'staged', ...input })).rejects.toMatchObject({ response: { code: 'MOCK_SEED_STATUS_UNSUPPORTED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('순위별 리그의 후기가능 옵션은 종료 상태를 요구하고 생성 전에 거절한다', async () => {
    const {service,prisma}=makeWorld(20);
    await expect(service.createTournament(user,{format:'ranked_leagues',teamCount:20,status:'in_progress',reviewReady:true})).rejects.toMatchObject({response:{code:'MOCK_SEED_STATUS_UNSUPPORTED'}});
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // 데이터를 대량 생성하는 기능이라 프로덕션에서 눌릴 여지 자체를 없앤다.
  // NODE_ENV 로는 alpha 와 프로덕션을 구분할 수 없어서 전용 플래그를 쓴다.
  it('플래그가 꺼져 있으면 404 로 존재조차 감춘다', async () => {
    process.env.V1_ENABLE_MOCK_SEED = '';
    const { service, prisma } = makeWorld();

    await expect(service.createTournament(user, {})).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // 이 테스트가 없어서 alpha 에서 500 이 났다: 존재하지 않는 `jerseyNumber` 를 createMany 에 넘겼는데,
  // 로컬 generated Prisma client 가 stale 이라 tsc 가 통과했고 mock prisma 는 where/data 를 검증하지
  // 않아 유닛테스트도 통과했다. 그래서 mock 이 아니라 **schema.prisma 원문**을 권위로 삼아
  // 서비스가 실제로 넘긴 필드가 모델에 존재하는지 대조한다.
  /* 공개 상세 프리젠터(`tournament-detail.presenter.ts`)는 `bracketPublishedAt` 이
     비어 있으면 groups/fixtures 를 빈 배열로 감춘다. 목업이 그 값을 안 채워서,
     경기를 30개 만들어 놓고도 "진행중" 대회의 대진표·일정이 관중에게 통째로 빈
     화면으로 보였다(2026-08-18 alpha 실측: 목업 2건 모두 공개 fixtures 0건).
     모집중은 아직 대진이 없는 게 정상이므로 그때만 비운다. */
  it('진행중·종료 목업은 대진표를 공개 상태로 만든다', async () => {
    const { service, tx } = makeWorld();
    await service.createTournament(user, { format: 'league', teamCount: 4, status: 'in_progress' });
    const created = tx.v1Tournament.create.mock.calls[0][0] as { data: { bracketPublishedAt: Date | null } };
    expect(created.data.bracketPublishedAt).toBeInstanceOf(Date);
  });

  it.each([{ withResults: true }, { reviewReady: true }])('모집중 목업에 결과를 채우면 400 MOCK_SEED_STATUS_UNSUPPORTED 로 막는다 (%j)', async (extra) => {
    const { service, prisma } = makeWorld();
    const err = await service.createTournament(user, { format: 'group_knockout', teamCount: 4, status: 'open', ...extra }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err.getResponse() as { code: string }).code).toBe('MOCK_SEED_STATUS_UNSUPPORTED');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('모집중 목업은 대진표를 아직 공개하지 않는다', async () => {
    const { service, tx } = makeWorld();
    await service.createTournament(user, { format: 'league', teamCount: 4, status: 'open' });
    const created = tx.v1Tournament.create.mock.calls[0][0] as { data: { bracketPublishedAt: Date | null } };
    expect(created.data.bracketPublishedAt).toBeNull();
  });

  it('명단 payload 의 모든 필드가 schema.prisma 의 V1TournamentPlayer 에 실재한다', async () => {
    const { service, players } = makeWorld();
    await service.createTournament(user, { format: 'league', teamCount: 4 });
    expect(players.length).toBeGreaterThan(0);

    const schema = readFileSync(join(__dirname, '../../../prisma/schema.prisma'), 'utf8');
    const model = /model V1TournamentPlayer \{([\s\S]*?)\n\}/.exec(schema);
    expect(model).not.toBeNull();
    const scalarFields = new Set(
      model![1]
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('//') && !line.startsWith('@@'))
        .map((line) => line.split(/\s+/)[0]),
    );
    expect(scalarFields.has('realName')).toBe(true); // 파서 자체가 망가지면 이 단언이 먼저 깨진다

    const unknownFields = [...new Set(players.flatMap((row) => Object.keys(row)))].filter(
      (field) => !scalarFields.has(field),
    );
    expect(unknownFields).toEqual([]);
  });

  it('실제 목업 시드 경기 생성 경로는 실명과 다른 프로필 닉네임을 참가자 스냅샷에 쓴다', async () => {
    const { service, gamesService, players } = makeWorld();
    await service.createTournament(user, { format: 'league', teamCount: 4 });

    const source = gamesService.createFromSourceInTransaction.mock.calls[0]?.[1] as unknown as {
      participants: Array<{ userId: string; displayNameSnapshot: string }>;
    };
    expect(source.participants.length).toBeGreaterThan(0);
    const participant = source.participants[0]!;
    const realName = players.find((player) => player.userId === participant.userId)?.realName;
    expect(realName).toBeDefined();
    expect(participant.displayNameSnapshot).toBe(`별명-${participant.userId}`);
    expect(participant.displayNameSnapshot).not.toBe(realName);
  });

  // alpha 에는 ACTIVE config 가 5개 있고 종목마다 라인업 하한이 다르다(풋살 3명 · 축구 7명).
  // 종목을 안 맞추고 최신 것을 집으면 대회 종목과 어긋난 규칙이 박힌다.
  it('종목의 기본 규칙 config 를 고른다', async () => {
    const { service, prisma } = makeWorld(4);

    await service.createTournament(user, { format: 'league', teamCount: 4 });

    expect(prisma.v1CompetitionConfigVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ sportCode: 'futsal', name: 'futsal-v1', status: 'ACTIVE', contentHash: expect.any(String) }) }),
    );
  });

  it('축구를 고르면 축구 종목과 축구 팀으로만 만든다', async () => {
    const { service, prisma } = makeWorld(4);
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-soccer', code: 'soccer' });

    const result = await service.createTournament(user, { sport: 'soccer', format: 'league', teamCount: 4 });

    expect(prisma.v1Sport.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { code: 'soccer' } }));
    expect(prisma.v1CompetitionConfigVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ sportCode: 'football', name: 'football-v1' }) }),
    );
    expect(prisma.v1Team.findMany.mock.calls[0][0].where).toMatchObject({ sportId: 'sport-soccer' });
    expect(result.title).toContain('축구 11인');
  });

  it('축구 종목이 없으면 다른 종목으로 만들지 않는다', async () => {
    const { service, prisma } = makeWorld(4);
    prisma.v1Sport.findFirst.mockResolvedValue(null);

    await expect(service.createTournament(user, { sport: 'soccer' })).rejects.toMatchObject({ response: { code: 'NO_SPORT' } });
  });

  it('순위별 결선 리그 목업은 축구를 거절한다', async () => {
    const { service } = makeWorld(4);

    await expect(service.createTournament(user, { sport: 'soccer', format: 'ranked_leagues', teamCount: 8 }))
      .rejects.toMatchObject({ response: { code: 'MOCK_SEED_SPORT_UNSUPPORTED' } });
  });

  // alpha 실측: ACTIVE config 가 minPlayers 7 인데 목업이 멤버 4명 팀을 뽑아, 라인업 화면에서
  // "포지션 자리가 비어 있어요"로 제출 자체가 막혔다. 하한은 config 에서 읽어야 한다.
  it('라인업 최소 인원을 config 에서 읽어 팀 조회 조건에 쓴다', async () => {
    const { service, prisma } = makeWorld(4);
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue({
      id: 'config-1',
      lineup: { minPlayers: 3, maxPlayers: 11 },
    });

    await service.createTournament(user, { format: 'league', teamCount: 4 });

    const where = prisma.v1Team.findMany.mock.calls[0][0].where as { memberCount?: { gte?: number } };
    expect(where.memberCount).toEqual({ gte: 3 });
  });

  it('config 의 lineup 값이 이상하면 안전한 하한으로 되돌린다', () => {
    expect(readLineupMinPlayers({ minPlayers: 7 })).toBe(7);
    expect(readLineupMinPlayers(null)).toBe(3);
    expect(readLineupMinPlayers({ minPlayers: 0 })).toBe(3);
    expect(readLineupMinPlayers({ minPlayers: 'seven' })).toBe(3);
  });

  // 기본은 라인업을 비워 둔다 — 라인업 제출 자체가 손으로 테스트할 대상이기 때문이다.
  it('withLineups 를 주지 않으면 라인업을 건드리지 않는다', async () => {
    const { service, prisma } = makeWorld(4);

    const result = await service.createTournament(user, { format: 'league', teamCount: 4 });

    expect(prisma.v1Game.findMany).not.toHaveBeenCalled();
    expect(result.lineupsSubmitted).toBe(0);
  });

  // 눌러 보고 400 으로 알게 되면 사용자가 조건을 스스로 좁힐 수 없다 — 화면이 미리 상한을 안다.
  it('availability 가 쓸 수 있는 팀 수와 상한을 함께 돌려준다', async () => {
    const { service } = makeWorld(4);

    await expect(service.availability()).resolves.toEqual({
      enabled: true,
      usableTeamCount: 4,
      maxTeamCount: 4,
      // 화면이 "몇 명 이상 팀만 쓸 수 있는지"를 설명하려면 이 값이 필요하다.
      minPlayersPerTeam: 3,
      rankedLeagueUsableTeamCount: 0,
      rankedLeagueMaxTeamCount: 0,
    });
  });

  // 하한을 지어내면(기본값 3) 화면은 정상처럼 보이는데 생성은 NO_COMPETITION_CONFIG 로 막힌다.
  // 만들 수 있는 팀 수를 0 으로 닫아 버튼까지 잠근다 — 패널 자체는 남긴다(enabled 는 환경 플래그).
  it('종목의 ACTIVE config 가 없으면 availability 가 만들 수 있는 팀 수를 0 으로 닫는다', async () => {
    const { service, prisma } = makeWorld(4);
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue(null);

    await expect(service.availability()).resolves.toEqual({
      enabled: true,
      usableTeamCount: 0,
      maxTeamCount: 0,
      minPlayersPerTeam: 0,
    });
    expect(prisma.v1Team.findMany).not.toHaveBeenCalled();
  });

  it('종목 자체가 없으면 config 를 찾지 않고 0 으로 닫는다', async () => {
    const { service, prisma } = makeWorld(4);
    prisma.v1Sport.findFirst.mockResolvedValue(null);

    await expect(service.availability()).resolves.toEqual({
      enabled: true,
      usableTeamCount: 0,
      maxTeamCount: 0,
      minPlayersPerTeam: 0,
    });
    expect(prisma.v1CompetitionConfigVersion.findFirst).not.toHaveBeenCalled();
  });

  it('플래그가 꺼져 있으면 availability 도 0 을 돌려준다', async () => {
    process.env.V1_ENABLE_MOCK_SEED = '';
    const { service, prisma } = makeWorld(4);

    await expect(service.availability()).resolves.toEqual({
      enabled: false,
      usableTeamCount: 0,
      maxTeamCount: 0,
      minPlayersPerTeam: 0,
    });
    expect(prisma.v1Team.findMany).not.toHaveBeenCalled();
  });

  it('canonical TeamMatch와 TEAM_MATCH Game을 같은 config pin으로 만든다', async () => {
    const { service, tx, teamMatches, games, gamesService, actorContexts } = makeWorld(4);

    const result = await service.createTournament(user, { format: 'league', teamCount: 4 });

    expect(teamMatches).toHaveLength(6);
    const fields = await tx.v1TournamentField.findMany({ where: { tournamentId: 'tour-1' } });
    expect(fields).toHaveLength(1);
    expect(teamMatches.every((match) => match.fieldId === fields[0].id)).toBe(true);
    expect(games).toHaveLength(6);
    expect(gamesService.createFromSourceInTransaction).toHaveBeenCalledTimes(6);
    expect(actorContexts).toHaveLength(6);
    expect(actorContexts.every((actor) => actor.actorType === 'USER' && actor.actorUserId === user.id && actor.role === 'platform_ops' && actor.tournamentId === 'tour-1')).toBe(true);
    expect(result.gamesCreated).toBe(6);
  });

  // alpha 실측: 4팀 요청은 창이 teamCount*4=16 이라 "사용 가능 3팀"으로 실패했는데 8팀 요청은
  // 창이 32 라 성공했다 — 조건을 못 채우는 소규모 테스트 팀들이 창을 차지한 것이다.
  // 조회 창을 요청 팀 수에 비례시키면 안 된다.
  it('후보 조회 창을 요청 팀 수에 비례시키지 않는다', async () => {
    const { service, prisma } = makeWorld(4);
    await service.createTournament(user, { format: 'league', teamCount: 4 });

    const args = prisma.v1Team.findMany.mock.calls[0][0] as { take: number; where: { memberCount?: unknown } };
    expect(args.take).toBeGreaterThanOrEqual(100);
    // 멤버 3명 미만인 팀은 애초에 후보가 아니다 — DB 에서 걸러 창을 낭비하지 않는다.
    expect(args.where.memberCount).toEqual({ gte: 3 });
  });

  // alpha 에서 13개 대회 생성이 전부 "사용 가능 1팀"으로 실패했다: 후보를 오래된 팀 순으로
  // teamCount*4 개만 가져오는데 그 범위가 실사용자 팀으로 가득 차서, 정작 전원이 테스트
  // 계정인 QA 스쿼드 팀들이 후보에 들지도 못했다. 필터는 DB 쿼리 단계에 있어야 한다.
  it('테스트 계정 팀 조건을 DB where 에서 건다', async () => {
    const { service, prisma } = makeWorld(4);
    await service.createTournament(user, { format: 'league', teamCount: 4 });

    const where = prisma.v1Team.findMany.mock.calls[0][0].where as {
      memberships?: { every?: { user?: { email?: { endsWith?: string } } } };
    };
    expect(where.memberships?.every?.user?.email?.endsWith).toBe('@teameet.test');
  });

  // alpha 에는 실사용자 팀(대행FC 등)이 섞여 있다. 목업 대회가 그 팀을 끌어들이면
  // 실제 사용자 마이페이지에 가짜 대회가 뜨고 후기 대상까지 된다 — 통째로 제외해야 한다.
  it('실사용자가 한 명이라도 섞인 팀은 쓰지 않는다', async () => {
    const { service, prisma } = makeWorld(4);
    const teams = await prisma.v1Team.findMany();
    teams[0].memberships[1].user.email = 'real.person@gmail.com';
    prisma.v1Team.findMany.mockResolvedValue(teams);

    // 4팀이 필요한데 하나가 실사용자 팀이라 3팀만 남는다 → 반쪽 대회를 만들지 않고 실패한다.
    await expect(service.createTournament(user, { format: 'league', teamCount: 4 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // jerseyNumber 와 같은 종류의 두 번째 결함: 닉네임을 V1User 에서 고르려 했는데 실제로는
  // V1UserProfile 에 있다. select 도 payload 와 같은 방식으로 스키마에 대조한다.
  it('팀 조회 select 의 모든 경로가 schema.prisma 에 실재한다', async () => {
    const { service, prisma } = makeWorld();
    await service.createTournament(user, { format: 'league', teamCount: 4 });

    const select = prisma.v1Team.findMany.mock.calls[0][0].select as Record<string, unknown>;
    const models = parseSchemaModels();
    expect(models.get('V1Team')?.has('memberships')).toBe(true); // 파서가 망가지면 여기서 먼저 깨진다

    expect(unknownSelectFields(models, 'V1Team', select)).toEqual([]);
  });

  // 명단이 needs_review 로 남으면 "명단까지 채워진 대회"가 아니다 — 실 시드와 같은 값을 쓴다.
  it('명단은 non_pro 로 확정 상태로 넣는다', async () => {
    const { service, players } = makeWorld();
    await service.createTournament(user, { format: 'league', teamCount: 4 });
    expect(players.every((row) => row.eligibilityStatus === 'non_pro')).toBe(true);
  });

  it('라인업은 만들지 않는다 — 라인업 제출은 손으로 테스트하는 게 목적이다', async () => {
    const { service, tx } = makeWorld();

    await service.createTournament(user, { format: 'league', teamCount: 4 });

    expect(tx.v1TeamMatch.create).toHaveBeenCalled();
    expect(tx).not.toHaveProperty('v1GameLineup');
  });

  it('명단은 항상 실제 userId 로 채운다 — 그래야 상대 선수 후기 대상이 생긴다', async () => {
    const { service, players } = makeWorld(4);

    await service.createTournament(user, { format: 'league', teamCount: 4 });

    expect(players.length).toBeGreaterThan(0);
    expect(players.every((p) => typeof p.userId === 'string' && (p.userId as string).length > 0)).toBe(true);
  });

  it('리그는 라운드로빈으로 전 팀이 맞붙는다 (4팀 → 6경기)', async () => {
    const { service, teamMatches } = makeWorld(4);

    const result = await service.createTournament(user, { format: 'league', teamCount: 4 });

    expect(result.fixtureCount).toBe(6);
    expect(teamMatches).toHaveLength(6);
  });

  it('토너먼트는 단판 대진으로 짝을 짓는다 (4팀 → 2경기)', async () => {
    const { service } = makeWorld(4);

    const result = await service.createTournament(user, { format: 'knockout', teamCount: 4 });

    // 4강 2 + 결승 1 + 3·4위전 1
    expect(result.fixtureCount).toBe(4);
  });

  it('8팀 knockout 결과는 canonical 이벤트 기준 regulation 동점을 만들지 않는다', async () => {
    const { service, events, gamesService, operationHeaders } = makeWorld(8);

    await service.createTournament(user, { format: 'knockout', teamCount: 8, reviewReady: true });

    const eventsByGame = new Map<string, Map<string, number>>();
    for (const event of events) {
      const bySide = eventsByGame.get(event.gameId) ?? new Map<string, number>();
      bySide.set(event.sideId, (bySide.get(event.sideId) ?? 0) + 1);
      eventsByGame.set(event.gameId, bySide);
    }
    // 8강 4 + 4강 2 + 결승 · 3·4위전 — 결과를 결승까지 채운다
    expect(gamesService.requestTakeover).toHaveBeenCalledTimes(8);
    expect(operationHeaders).not.toHaveLength(0);
    expect(operationHeaders.every(({ headerIdempotencyKey, bodyIdempotencyKey }) =>
      typeof headerIdempotencyKey === 'string' &&
      headerIdempotencyKey.length > 0 &&
      headerIdempotencyKey === bodyIdempotencyKey,
    )).toBe(true);
    expect(eventsByGame.size).toBe(8);
    for (const [gameId, bySide] of eventsByGame.entries()) {
      expect(new Set([
        bySide.get(`side-home-${gameId}`) ?? 0,
        bySide.get(`side-away-${gameId}`) ?? 0,
      ]).size).toBeGreaterThan(1);
    }
  });

  it('조별리그+토너먼트는 4강에 이어 결승·3·4위전까지 만들고 4강 승패를 연결한다 (4팀 → 6+4)', async () => {
    const { service, tx } = makeWorld(4);

    const result = await service.createTournament(user, { format: 'group_knockout', teamCount: 4 });

    expect(result.fixtureCount).toBe(10);
    const edges = tx.v1TournamentMatchAdvancementEdge.create.mock.calls.map(([args]) => (args as { data: { sourceOutcome: string; targetSide: string } }).data);
    expect(edges.map((edge) => `${edge.sourceOutcome}:${edge.targetSide}`)).toEqual(['WINNER:HOME', 'WINNER:AWAY', 'LOSER:HOME', 'LOSER:AWAY']);
    const rounds = tx.v1TournamentMatchDetails.create.mock.calls.map(([args]) => (args as unknown as { data: { round: string; homeRegistrationId: string | null } }).data);
    expect(rounds.slice(-2).map((row) => [row.round, row.homeRegistrationId])).toEqual([['결승', null], ['3·4위전', null]]);
  });

  // 후기 대상은 "공식 결과가 있는 완료 경기"에서만 열린다 — 결과 없이 종료시키면 쓸 게 없다.
  it('후기 작성 가능으로 만들면 경기 결과까지 채운다', async () => {
    const { service, results, teamMatches } = makeWorld(4);

    await service.createTournament(user, { format: 'league', teamCount: 4, reviewReady: true });

    expect(results).toHaveLength(teamMatches.length);
  });

  it('토너먼트 라운드 이름은 대진 크기를 따른다 (32팀 → 32강)', async () => {
    const { service, tx } = makeWorld(32);

    await service.createTournament(user, { format: 'knockout', teamCount: 32 });

    const rounds = tx.v1TournamentMatchDetails.create.mock.calls.map(([arg]) => (arg as { data: { round: string } }).data.round);
    expect(rounds).toEqual(Array(16).fill('32강'));
  });

  it('조는 4팀 안팎으로 고르게 나눈다', () => {
    expect(mockGroupCapacities(32)).toEqual([4, 4, 4, 4, 4, 4, 4, 4]);
    expect(mockGroupCapacities(10)).toEqual([4, 3, 3]);
    expect(mockGroupCapacities(6)).toEqual([3, 3]);
    expect(mockGroupCapacities(5)).toEqual([5]);
    expect(mockGroupCapacities(2)).toEqual([2]);
  });

  it('결선은 각 조 윗순위 절반이 상위, 나머지가 하위 토너먼트로 간다 — 각 결선은 2팀 이상', () => {
    for (const teamCount of [2, 3, 4, 5, 6, 7, 10, 16, 32]) {
      const capacities = mockGroupCapacities(teamCount);
      const finals = mockNamedFinals(capacities);
      // 모든 조의 모든 순위가 정확히 한 결선에 연결된다.
      expect(finals.flatMap((final) => final.rules)).toHaveLength(teamCount);
      for (const final of finals) expect(final.rules.length).toBeGreaterThanOrEqual(2);
    }
    expect(mockNamedFinals([4, 4]).map((final) => final.rules)).toEqual([
      [{ groupId: '0', rank: 1 }, { groupId: '0', rank: 2 }, { groupId: '1', rank: 1 }, { groupId: '1', rank: 2 }],
      [{ groupId: '0', rank: 3 }, { groupId: '0', rank: 4 }, { groupId: '1', rank: 3 }, { groupId: '1', rank: 4 }],
    ]);
  });

  it('정규리그+N개 토너먼트는 실제 예선 편성 경로로 4팀씩 조를 짜고 결선 규칙을 저장한다', async () => {
    const { service, multiFinals, teamMatches } = makeWorld(8);

    await service.createTournament(user, { format: 'league_knockouts', teamCount: 8 });

    expect(teamMatches).toHaveLength(0);
    expect(multiFinals.setup).toHaveBeenCalledWith(user, 'tour-1', expect.objectContaining({
      expectedRevision: 0,
      groups: [
        { name: 'A조', capacity: 4, legs: 1, registrationIds: ['reg-1', 'reg-2', 'reg-3', 'reg-4'] },
        { name: 'B조', capacity: 4, legs: 1, registrationIds: ['reg-5', 'reg-6', 'reg-7', 'reg-8'] },
      ],
      finals: mockNamedFinals([4, 4]),
    }));
    // 결과를 채우지 않으면 예선 순위가 없으니 결선 대진은 만들지 않는다.
    expect(multiFinals.generate).not.toHaveBeenCalled();
  });

  it('정규리그+N개 토너먼트의 라인업 제출 수는 명단 동기화가 올린 제출본 사이드 수다', async () => {
    const { service, prisma } = makeWorld(8);

    const result = await service.createTournament(user, { format: 'league_knockouts', teamCount: 8, withLineups: true });

    expect(result.lineupsSubmitted).toBe(2);
    expect(prisma.v1GameLineup.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ state: 'SUBMITTED', invalidatedAt: null }),
      distinct: ['sideId'],
    }));
  });

  it('정규리그+N개 토너먼트의 명단 동기화가 워커와 겹쳐 409 를 받으면 잠깐 뒤 다시 한다', async () => {
    const { service, prisma, tx } = makeWorld(8);
    prisma.v1GameSide.findMany.mockResolvedValue([{ id: 'side-1', gameId: 'game-1' }]);
    prisma.$transaction
      .mockImplementationOnce(async (cb: (t: unknown) => Promise<unknown>) => cb(tx))
      .mockRejectedValueOnce(new ConflictException({ code: 'COMMAND_CONCURRENCY_CONFLICT' }))
      .mockResolvedValueOnce(true);

    await service.createTournament(user, { format: 'league_knockouts', teamCount: 8 });

    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('명단 동기화 409 가 5번 이어지면 멈추고 409 를 올린다', async () => {
    jest.useFakeTimers();
    try {
      const { service, prisma, tx } = makeWorld(8);
      prisma.v1GameSide.findMany.mockResolvedValue([{ id: 'side-1', gameId: 'game-1' }]);
      prisma.$transaction
        .mockImplementationOnce(async (cb: (t: unknown) => Promise<unknown>) => cb(tx))
        .mockRejectedValue(new ConflictException({ code: 'COMMAND_CONCURRENCY_CONFLICT' }));

      const created = expect(service.createTournament(user, { format: 'league_knockouts', teamCount: 8 }))
        .rejects.toBeInstanceOf(ConflictException);
      await jest.runAllTimersAsync();
      await created;
      expect(prisma.$transaction).toHaveBeenCalledTimes(1 + 5);
    } finally {
      jest.useRealTimers();
    }
  });

  it('409 가 아닌 명단 동기화 오류는 다시 하지 않는다', async () => {
    const { service, prisma, tx } = makeWorld(8);
    prisma.v1GameSide.findMany.mockResolvedValue([{ id: 'side-1', gameId: 'game-1' }]);
    prisma.$transaction
      .mockImplementationOnce(async (cb: (t: unknown) => Promise<unknown>) => cb(tx))
      .mockRejectedValue(new Error('boom'));

    await expect(service.createTournament(user, { format: 'league_knockouts', teamCount: 8 })).rejects.toThrow('boom');
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('정규리그+N개 토너먼트는 결선 결과를 채우지 않으므로 종료 상태로 만들지 않는다', async () => {
    const { service, prisma } = makeWorld(8);

    await expect(service.createTournament(user, { format: 'league_knockouts', teamCount: 8, status: 'completed' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('한 조 라운드로빈에 결과까지 채우는 건 16팀까지만 — 그 위는 프록시 시간 안에 못 끝난다', async () => {
    const { service, prisma } = makeWorld(32);

    for (const dto of [
      { format: 'league' as const, teamCount: 17, withResults: true },
      { format: 'group_knockout' as const, teamCount: 32, status: 'completed' as const },
      { format: 'league' as const, teamCount: 20, reviewReady: true },
    ]) {
      await expect(service.createTournament(user, dto)).rejects.toMatchObject({ response: { code: 'MOCK_SEED_TOO_MANY_RESULTS' } });
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('명단을 채울 팀이 부족하면 반쪽 대회를 만들지 않고 실패한다', async () => {
    const { service } = makeWorld(2);

    await expect(service.createTournament(user, { teamCount: 8 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('대회 이름에 날짜와 조건이 들어간다', async () => {
    const { service } = makeWorld(4);

    const result = await service.createTournament(user, { format: 'league', teamCount: 4, status: 'completed' });

    expect(result.title).toContain('(목업)');
    expect(result.title).toContain('리그 4팀 종료');
  });
});
