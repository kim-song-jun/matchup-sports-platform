import { HttpException } from '@nestjs/common';
import { Prisma, V1GameEventType, V1GameResultRevisionState, V1GameSideKey, V1GameSourceType } from '@prisma/client';
import { OperationAuditWriterService } from '../../src/common/audit/operation-audit-writer.service';
import { GameTakeoverService } from '../../src/games/game-takeover.service';
import { GamesService, canonicalGameCommandPayloadHash } from '../../src/games/games.service';
import type { GameCommandContext, GameSourceCreationInput } from '../../src/games/games.types';
import { V1GameOperationsWorkerService } from '../../src/jobs/v1-game-operations-worker.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TournamentStaffAccessService } from '../../src/tournaments/staff/tournament-staff-access.service';
import { TournamentResultReviewService } from '../../src/tournament-operations/results/tournament-result-review.service';
import { assertSlotFixturesNotStarted, loadSlotUsingFixtures } from '../../src/tournaments/slots/slot-fixtures';
import { GameResultVoidProjectionService } from '../../src/game-operations/game-result-void-projection.service';

// Task 22 gap G-3: the DIRECTOR_OFFICIALIZE 403-denial path did not leave a
// `V1OperationAudit` row, and the success-path audit did not carry the
// flag's decision-time `{ value, version }` snapshot. See
// `.github/tasks/22-tournament-result-review-officialize.md` T-C / G-3.
//
// Deliberately a separate spec + id namespace from
// `tournament-officialize.integration-spec.ts`: that suite is one
// sequential, expectedVersion-chained state-machine story and must not have
// negative/audit-focused cases interleaved into it (see that suite's own
// "Mock data strategy" note + this task's R-4).
const ids = {
  platformOps: '86000000-0000-4000-8000-000000000001',
  director: '86000000-0000-4000-8000-000000000002',
  sport: '86000000-0000-4000-8000-000000000010',
  region: '86000000-0000-4000-8000-000000000011',
  hostTeam: '86000000-0000-4000-8000-000000000020',
  opponentTeam: '86000000-0000-4000-8000-000000000021',
  tournament: '86000000-0000-4000-8000-000000000030',
  hostRegistration: '86000000-0000-4000-8000-000000000031',
  opponentRegistration: '86000000-0000-4000-8000-000000000032',
  denialFixture: '86000000-0000-4000-8000-000000000040',
  successFixture: '86000000-0000-4000-8000-000000000041',
  resetFixture: '86000000-0000-4000-8000-000000000042',
  nextFixture: '86000000-0000-4000-8000-000000000043',
  directorAssignment: '86000000-0000-4000-8000-000000000060',
} as const;

const prisma = new PrismaService();
const games = new GamesService(prisma, new OperationAuditWriterService(), new GameTakeoverService(), new TournamentStaffAccessService(prisma));
const staffAccess = new TournamentStaffAccessService(prisma);
const resultReview = new TournamentResultReviewService(prisma, staffAccess, new OperationAuditWriterService());
Object.assign(resultReview, { games });

const authUser = (id: string) => ({
  id,
  email: `${id}@task22g3.example.test`,
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
});

function sourceContext(payload: unknown, commandId: string): GameCommandContext {
  return {
    actor: { actorType: 'USER', actorUserId: ids.platformOps, role: 'platform_ops' },
    expectedVersion: 0,
    durableCommandId: commandId,
    payloadHash: canonicalGameCommandPayloadHash(payload),
  };
}

async function captureFailure(operation: () => Promise<unknown>): Promise<unknown> {
  try {
    await operation();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to fail');
}

function expectHttpCode(error: unknown, status: number, code: string) {
  expect(error).toBeInstanceOf(HttpException);
  const exception = error as HttpException;
  expect(exception.getStatus()).toBe(status);
  expect(exception.getResponse()).toEqual(expect.objectContaining({ code }));
}

async function grantTakeover(gameId: string, userId: string, seed: string): Promise<string> {
  const grant = await games.requestTakeover(authUser(userId), gameId, {
    clientInstanceId: `task22g3-${seed}-client`,
    lastSequence: 0,
  });
  return grant.takeoverToken;
}

async function buildTournamentGame(fixtureId: string): Promise<string> {
  const config = await prisma.v1CompetitionConfigVersion.findFirstOrThrow({
    where: { name: 'football-v1', status: 'ACTIVE' },
    orderBy: { version: 'desc' },
  });
  const input: GameSourceCreationInput = {
    sourceType: V1GameSourceType.TEAM_MATCH,
    sourceId: fixtureId,
    competitionConfigVersionId: config.id,
    sides: [
      { sideKey: V1GameSideKey.HOME, teamId: ids.hostTeam, displayNameSnapshot: 'Task 22 G-3 Host' },
      { sideKey: V1GameSideKey.AWAY, teamId: ids.opponentTeam, displayNameSnapshot: 'Task 22 G-3 Opponent' },
    ],
    participants: [
      { sourceParticipantId: `host-player-${fixtureId}`, sideKey: V1GameSideKey.HOME, displayNameSnapshot: 'Host One' },
      { sourceParticipantId: `away-player-${fixtureId}`, sideKey: V1GameSideKey.AWAY, displayNameSnapshot: 'Opponent One' },
    ],
  };
  const created = await prisma.$transaction((tx) =>
    games.createFromSourceInTransaction(tx, input, sourceContext(input, `task22g3-source-${fixtureId}`)),
  );
  return created.gameId;
}

/** Drives SCHEDULED -> LIVE -> ENDED with one attributed home GOAL, producing
 * exactly one auto-derived SUBMITTED revision scored 1-0, then officializes
 * it as platform_ops so a director has a current-official revision to
 * attempt voiding. */
async function buildOfficialGame(fixtureId: string): Promise<{ gameId: string; officialRevisionId: string }> {
  const gameId = await buildTournamentGame(fixtureId);
  const home = await prisma.v1GameSide.findFirstOrThrow({ where: { gameId, sideKey: V1GameSideKey.HOME } });
  const away = await prisma.v1GameSide.findFirstOrThrow({ where: { gameId, sideKey: V1GameSideKey.AWAY } });
  const scorer = await prisma.v1GameParticipant.findFirstOrThrow({ where: { gameId, sideId: home.id } });
  // GamesService.assertLineupsSubmittedForStart requires a SUBMITTED/LOCKED
  // lineup on every side before `start` is allowed. createFromSourceInTransaction
  // already creates a DRAFT revision-1 lineup per side at game creation, so
  // flip those straight to SUBMITTED (bypassing
  // GamesService.saveLineup/submitLineup) rather than perturbing every
  // expectedVersion literal in this helper's callers.
  await prisma.v1GameLineup.updateMany({
    where: { gameId, sideId: { in: [home.id, away.id] }, revision: 1 },
    data: { state: 'SUBMITTED' },
  });
  const startToken = await grantTakeover(gameId, ids.platformOps, `start-${gameId}`);
  await games.executeCommand(authUser(ids.platformOps), gameId, 'start', `task22g3-start-${gameId}`, {
    expectedVersion: 0,
    clientCommandId: `task22g3-start-${gameId}`,
    takeoverToken: startToken,
    occurredAt: new Date().toISOString(),
    payload: {},
  });
  const goalToken = await grantTakeover(gameId, ids.platformOps, `goal-${gameId}`);
  await games.appendEvent(authUser(ids.platformOps), gameId, `task22g3-goal-${gameId}`, {
    expectedVersion: 1,
    clientEventId: `task22g3-goal-${gameId}`,
    takeoverToken: goalToken,
    type: V1GameEventType.GOAL,
    sideId: home.id,
    participantId: scorer.id,
    period: 1,
    clockMs: 60_000,
    occurredAt: new Date().toISOString(),
    payload: {},
  });
  const endToken = await grantTakeover(gameId, ids.platformOps, `end-${gameId}`);
  await games.executeCommand(authUser(ids.platformOps), gameId, 'end', `task22g3-end-${gameId}`, {
    expectedVersion: 2,
    clientCommandId: `task22g3-end-${gameId}`,
    takeoverToken: endToken,
    occurredAt: new Date().toISOString(),
    payload: {},
  });
  const submitted = await prisma.v1GameResultRevision.findFirstOrThrow({ where: { gameId } });
  const previewHash = canonicalGameCommandPayloadHash({
    score: submitted.score,
    goalEvents: submitted.goalEvents,
    eventsHash: submitted.eventsHash,
    mvpParticipantId: submitted.mvpParticipantId,
  });
  const officialized = await resultReview.officializeResultRevision(
    authUser(ids.platformOps),
    gameId,
    submitted.id,
    `task22g3-officialize-${gameId}`,
    {
      expectedVersion: 3,
      clientCommandId: `task22g3-officialize-${gameId}`,
      projectionPreviewHash: previewHash,
    },
  );
  return { gameId, officialRevisionId: officialized.revisionId };
}

describe('Task 22 G-3: DIRECTOR_OFFICIALIZE denial audit + flag snapshot', () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required for the Task 22 G-3 integration verification');
    }
    await prisma.$connect();
    await prisma.v1User.createMany({
      data: [ids.platformOps, ids.director].map((id, index) => ({
        id,
        email: `task22g3-${index}@example.test`,
        accountStatus: 'active',
        onboardingStatus: 'completed',
      })),
    });
    await prisma.v1AdminUser.create({
      data: { userId: ids.platformOps, adminRole: 'ops', status: 'active' },
    });
    const sport = await prisma.v1Sport.upsert({
      where: { code: 'football' },
      create: { id: ids.sport, code: 'football', name: 'Task 22 G-3 Football' },
      update: {},
    });
    await prisma.v1Region.create({
      data: { id: ids.region, code: 'TASK22G3_REGION', name: 'Task 22 G-3 Region', level: 1 },
    });
    await prisma.v1Team.createMany({
      data: [
        { id: ids.hostTeam, ownerUserId: ids.platformOps, sportId: sport.id, regionId: ids.region, name: 'Task 22 G-3 Host' },
        { id: ids.opponentTeam, ownerUserId: ids.platformOps, sportId: sport.id, regionId: ids.region, name: 'Task 22 G-3 Opponent' },
      ],
    });
    await prisma.v1Tournament.create({
      data: { id: ids.tournament, sportId: sport.id, title: 'Task 22 G-3 tournament' },
    });
    await prisma.v1TournamentRegistration.createMany({
      data: [
        { id: ids.hostRegistration, tournamentId: ids.tournament, teamId: ids.hostTeam, appliedByUserId: ids.platformOps, status: 'confirmed' },
        { id: ids.opponentRegistration, tournamentId: ids.tournament, teamId: ids.opponentTeam, appliedByUserId: ids.platformOps, status: 'confirmed' },
      ],
    });
    const config = await prisma.v1CompetitionConfigVersion.findFirstOrThrow({
      where: { name: 'football-v1', status: 'ACTIVE' },
      orderBy: { version: 'desc' },
    });
    await prisma.v1TeamMatch.createMany({
      data: [
        { id: ids.denialFixture, tournamentId: ids.tournament, hostTeamId: ids.hostTeam, approvedApplicantTeamId: ids.opponentTeam, createdByUserId: ids.platformOps, sportId: sport.id, title: 'Task 22 G-3 denial match', status: 'matched', competitionConfigVersionId: config.id },
        { id: ids.successFixture, tournamentId: ids.tournament, hostTeamId: ids.hostTeam, approvedApplicantTeamId: ids.opponentTeam, createdByUserId: ids.platformOps, sportId: sport.id, title: 'Task 22 G-3 success match', status: 'matched', competitionConfigVersionId: config.id },
        ...[ids.resetFixture, ids.nextFixture].map(id => ({ id, tournamentId: ids.tournament, hostTeamId: ids.hostTeam, approvedApplicantTeamId: ids.opponentTeam, createdByUserId: ids.platformOps, sportId: sport.id, title: 'Void reset regression', status: 'matched' as const, competitionConfigVersionId: config.id })),
      ],
    });
    await prisma.v1TournamentMatchDetails.createMany({
      data: [
        { teamMatchId: ids.denialFixture, tournamentId: ids.tournament, round: 'group', fixtureNumber: 1, homeRegistrationId: ids.hostRegistration, awayRegistrationId: ids.opponentRegistration },
        { teamMatchId: ids.successFixture, tournamentId: ids.tournament, round: 'group', fixtureNumber: 2, homeRegistrationId: ids.hostRegistration, awayRegistrationId: ids.opponentRegistration },
        ...[ids.resetFixture, ids.nextFixture].map((teamMatchId, index) => ({ teamMatchId, tournamentId: ids.tournament, round: 'group', fixtureNumber: index + 3, homeRegistrationId: ids.hostRegistration, awayRegistrationId: ids.opponentRegistration })),
      ],
    });
    await prisma.v1TournamentStaffAssignment.create({
      data: {
        id: ids.directorAssignment,
        tournamentId: ids.tournament,
        userId: ids.director,
        role: 'TOURNAMENT_DIRECTOR',
        grantedByUserId: ids.platformOps,
      },
    });
    await prisma.v1GameOperationFlag.upsert({
      where: { key: 'DIRECTOR_OFFICIALIZE' },
      create: { key: 'DIRECTOR_OFFICIALIZE', value: 'off', ownerActor: 'platform_ops' },
      update: { value: 'off' },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('audits an assigned director void with the flag off and persists the new pointer', async () => {
    const { gameId, officialRevisionId } = await buildOfficialGame(ids.denialFixture);
    await prisma.v1GameOperationFlag.update({ where: { key: 'DIRECTOR_OFFICIALIZE' }, data: { value: 'off' } });
    const before = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    const result = await resultReview.voidResultRevision(authUser(ids.director), gameId, officialRevisionId, 'director-full-void', {
      expectedVersion: before.version, clientCommandId: 'director-full-void', reason: 'assigned director full management',
      confirmationText: '결과 무효',
    });
    expect(result.revisionState).toBe('VOID');
    const game = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    expect(game.currentOfficialRevisionId).toBe(result.revisionId);
    expect(game.version).toBeGreaterThan(before.version);
    const audits = await prisma.v1OperationAudit.findMany({ where: { resourceType: 'GAME', resourceId: gameId, action: 'RESULT_REVISION_VOID' } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorType: 'USER', actorUserId: ids.director, tournamentId: ids.tournament });
    expect(audits[0].after).toMatchObject({ actorRole: 'tournament_director', authorizationSubject: `assignment:${ids.directorAssignment}@0`, authorizationPolicy: 'assigned_tournament_full_management' });
  });

  it('audits an allowed director void with the same scoped authorization while the flag is on', async () => {
    const { gameId, officialRevisionId } = await buildOfficialGame(ids.successFixture);

    await prisma.v1GameOperationFlag.update({ where: { key: 'DIRECTOR_OFFICIALIZE' }, data: { value: 'on' } });

    const gameBeforeVoid = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    const voided = await resultReview.voidResultRevision(authUser(ids.director), gameId, officialRevisionId, 'task22g3-void-allowed', {
      expectedVersion: gameBeforeVoid.version,
      clientCommandId: 'task22g3-void-allowed',
      reason: 'director voids the result while the gate is on',
      confirmationText: '결과 무효',
    });
    expect(voided.revisionState).toBe('VOID');

    const game = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    expect(game.currentOfficialRevisionId).toBe(voided.revisionId);

    const auditRows = await prisma.v1OperationAudit.findMany({
      where: { resourceType: 'GAME', resourceId: gameId, action: 'RESULT_REVISION_VOID' },
    });
    expect(auditRows).toHaveLength(1);
    const audit = auditRows[0];
    expect(audit.actorType).toBe('USER');
    expect(audit.actorUserId).toBe(ids.director);
    expect(audit.tournamentId).toBe(ids.tournament);
    expect(audit.teamMatchId).toBe(ids.successFixture);
    expect(audit.after).toMatchObject({
      revisionId: voided.revisionId,
      revisionState: 'VOID',
      actorRole: 'tournament_director',
      authorizationSubject: `assignment:${ids.directorAssignment}@0`,
      authorizationPolicy: 'assigned_tournament_full_management',
    });

    // Reaffirms the flag gate is not itself audited by this lane (Task 5's
    // ownership); only the gated result-review commands are.
    await prisma.v1GameOperationFlag.update({ where: { key: 'DIRECTOR_OFFICIALIZE' }, data: { value: 'off' } });
  });
});

describe('결과 무효 후 시작 전 복구 — 실제 PostgreSQL', () => {
  beforeAll(async () => { await prisma.$connect(); });
  afterAll(async () => { await prisma.$disconnect(); });

  it('새 무효와 복구를 한 번에 처리하며 다음 경기 진행을 차단하고 시간·진출 연결을 보존한다', async () => {
    const source = await buildOfficialGame(ids.resetFixture);
    const nextGameId = await buildTournamentGame(ids.nextFixture);
    const game = await prisma.v1Game.findUniqueOrThrow({ where: { id: source.gameId } });
    const startAt = new Date('2026-11-27T14:00:00.000Z');
    await prisma.v1TeamMatch.update({ where: { id: ids.resetFixture }, data: { startAt, placeName: '복구 검증 구장' } });
    await prisma.v1TournamentMatchAdvancementEdge.create({ data: { tournamentId: ids.tournament, sourceTeamMatchId: ids.resetFixture, targetTeamMatchId: ids.nextFixture, sourceOutcome: 'WINNER', targetSide: 'HOME' } });
    await prisma.v1Game.update({ where: { id: nextGameId }, data: { state: 'LIVE' } });
    const command = { expectedVersion: game.version, clientCommandId: 'void-reset-new', reason: '잘못된 경기 결과', confirmationText: '결과 무효' as const, resetToScheduled: true };
    await expect(resultReview.voidResultRevision(authUser(ids.platformOps), game.id, source.officialRevisionId, command.clientCommandId, command)).rejects.toMatchObject({ response: { code: 'NEXT_FIXTURE_CONFLICT' } });
    expect((await prisma.v1Game.findUniqueOrThrow({ where: { id: game.id } })).currentOfficialRevisionId).toBe(source.officialRevisionId);
    await prisma.v1Game.update({ where: { id: nextGameId }, data: { state: 'SCHEDULED' } });
    // 팀이 원래 경기에 정해 둔 값(출전 제외·골키퍼·후보)
    const homeSide = await prisma.v1GameSide.findFirstOrThrow({ where: { gameId: game.id, sideKey: V1GameSideKey.HOME } });
    const choice = { gameId: game.id, sideId: homeSide.id, teamId: ids.hostTeam, userId: ids.director };
    await prisma.v1GameRosterAdjustment.create({ data: { ...choice, action: 'EXCLUDE', actorUserId: ids.platformOps, actorRole: 'ADMIN' } });
    await prisma.v1GameRosterRole.create({ data: { ...choice, goalkeeper: true } });
    await prisma.v1GameParticipant.updateMany({ where: { gameId: game.id, sideId: homeSide.id }, data: { started: false } });
    const result = await resultReview.voidResultRevision(authUser(ids.platformOps), game.id, source.officialRevisionId, command.clientCommandId, command);
    expect(result.replacement).toBeDefined();
    const newHomeSide = await prisma.v1GameSide.findFirstOrThrow({ where: { gameId: result.replacement!.gameId, sideKey: V1GameSideKey.HOME } });
    const carried = { gameId: result.replacement!.gameId, sideId: newHomeSide.id };
    expect(await prisma.v1GameRosterAdjustment.count({ where: { ...carried, userId: ids.director, revokedAt: null } })).toBe(1);
    expect(await prisma.v1GameRosterRole.count({ where: { ...carried, userId: ids.director, goalkeeper: true } })).toBe(1);
    expect(await prisma.v1GameParticipant.findFirst({ where: carried })).toMatchObject({ displayNameSnapshot: 'Host One', started: false });
    const created = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: result.replacement!.fixtureId }, include: { game: true } });
    expect(created).toMatchObject({ startAt, placeName: '복구 검증 구장', status: 'matched' });
    expect(created.game).toMatchObject({ state: 'SCHEDULED', currentOfficialRevisionId: null });
    expect(await prisma.v1GameEvent.count({ where: { gameId: result.replacement!.gameId } })).toBe(0);
    expect(await prisma.v1TournamentMatchAdvancementEdge.findFirst({ where: { sourceTeamMatchId: created.id, targetTeamMatchId: ids.nextFixture } })).toMatchObject({ sourceOutcome: 'WINNER', targetSide: 'HOME' });
    expect((await prisma.v1TournamentMatchDetails.findUniqueOrThrow({ where: { teamMatchId: ids.nextFixture } })).homeRegistrationId).toBeNull();
    expect(await prisma.v1GameEvent.count({ where: { gameId: game.id } })).toBeGreaterThan(0);
  });

  it('감사 저장 실패 시 무효 경기 보관과 새 경기 생성도 모두 롤백한다', async () => {
    const game = await prisma.v1Game.findUniqueOrThrow({ where: { teamMatchId: ids.successFixture } });
    const before = await prisma.v1TeamMatch.count({ where: { tournamentId: ids.tournament } });
    const failing = new TournamentResultReviewService(prisma, staffAccess, {
      create: async () => { throw new Error('audit write failed'); },
    } as unknown as OperationAuditWriterService);
    Object.assign(failing, { games });
    await expect(failing.voidResultRevision(authUser(ids.platformOps), game.id, game.currentOfficialRevisionId!, 'void-reset-rollback', {
      expectedVersion: game.version, clientCommandId: 'void-reset-rollback', reason: '복구 실패 검증', confirmationText: '결과 무효', resetToScheduled: true,
    })).rejects.toThrow('audit write failed');
    expect(await prisma.v1TeamMatch.count({ where: { tournamentId: ids.tournament } })).toBe(before);
    expect((await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: ids.successFixture } })).deletedAt).toBeNull();
    expect((await prisma.v1Game.findUniqueOrThrow({ where: { id: game.id } })).version).toBe(game.version);
  });

  it('이미 VOID인 부전승 경기는 기록을 보존하고 편집 가능한 새 예정 경기로 복구하며 재전송은 같은 결과를 돌려준다', async () => {
    const game = await prisma.v1Game.findUniqueOrThrow({ where: { teamMatchId: ids.denialFixture } });
    const source = await prisma.v1TournamentGroup.create({ data: { tournamentId: ids.tournament, name: '12강', phase: 'round12', sortOrder: 0 } });
    const target = await prisma.v1TournamentGroup.create({ data: { tournamentId: ids.tournament, name: '8강', phase: 'quarter', sortOrder: 1 } });
    const slot = await prisma.v1TournamentSlot.create({ data: { tournamentId: ids.tournament, groupId: source.id, kind: 'BYE', position: 1, byeSortOrder: 0, registrationId: ids.hostRegistration } });
    await prisma.v1TournamentGroupTeam.create({ data: { groupId: source.id, registrationId: ids.hostRegistration, isBye: true, sortOrder: 0 } });
    await prisma.v1TeamMatch.update({ where: { id: ids.denialFixture }, data: { homeSlotId: slot.id } });
    await prisma.v1TournamentMatchDetails.update({ where: { teamMatchId: ids.denialFixture }, data: { groupId: target.id } });
    const eventCount = await prisma.v1GameEvent.count({ where: { gameId: game.id } });
    const revisionCount = await prisma.v1GameResultRevision.count({ where: { gameId: game.id } });
    const command = { expectedVersion: game.version, clientCommandId: 'void-reset-bye', reason: '부전승 배정 수정', confirmationText: '결과 무효' as const, resetToScheduled: true };
    const result = await resultReview.voidResultRevision(authUser(ids.platformOps), game.id, game.currentOfficialRevisionId!, command.clientCommandId, command);
    expect(result.replacement).toBeDefined();
    const replacement = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: result.replacement!.fixtureId }, include: { game: true, tournamentDetails: true } });
    expect(replacement).toMatchObject({ status: 'matched', homeSlotId: slot.id, hostTeamId: ids.hostTeam, approvedApplicantTeamId: ids.opponentTeam, deletedAt: null });
    expect(replacement.game).toMatchObject({ state: 'SCHEDULED', currentOfficialRevisionId: null, version: 0 });
    expect(replacement.tournamentDetails).toMatchObject({ groupId: target.id, round: 'group', fixtureNumber: 1, homeRegistrationId: ids.hostRegistration });
    await prisma.$transaction(async tx => { assertSlotFixturesNotStarted(await loadSlotUsingFixtures(tx, [slot.id])); });
    expect(await prisma.v1GameEvent.count({ where: { gameId: game.id } })).toBe(eventCount);
    expect(await prisma.v1GameResultRevision.count({ where: { gameId: game.id } })).toBe(revisionCount);
    expect((await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: ids.denialFixture } })).deletedAt).not.toBeNull();
    const replay = await resultReview.voidResultRevision(authUser(ids.platformOps), game.id, game.currentOfficialRevisionId!, command.clientCommandId, command);
    expect(replay).toMatchObject({ replayed: true, replacement: result.replacement });
    await prisma.$transaction(tx => new GameResultVoidProjectionService().projectInTransaction(tx, game.currentOfficialRevisionId!));
    const audit = await prisma.v1OperationAudit.findFirstOrThrow({ where: { resourceId: game.id, requestId: command.clientCommandId } });
    expect(audit.after).toMatchObject({ replacement: result.replacement });
    expect(audit.reason).toBe(command.reason);
  });
});

// Task 22 T-B: fills the 6 remaining QA-scenario test gaps left after G-3
// (Q-16/Q-17 were covered incidentally by the two `it`s above). See
// `.github/tasks/22-tournament-result-review-officialize.md` T-B / G-4.
// Deliberately its own top-level describe with a fully self-contained id
// sub-range (`86000000-...0001{00-16}`) so it neither collides with nor
// depends on the G-3 fixtures above -- every helper below is re-declared
// (shadowed) inside this describe's own scope rather than reusing the
// module-level `ids`/`buildTournamentGame`/`sourceContext` from the G-3
// block, which are hard-wired to G-3's own team/actor ids. `prisma`,
// `games`, `staffAccess`, and `resultReview` (the module-level service
// instances) are reused as-is: reusing one PrismaService connection per
// spec *file* -- not per describe -- already matches how every other V1
// integration spec in this repo is structured.
describe('Task 22 T-B: QA scenario gap coverage (Q-02/04/07/08/11/13)', () => {
  const ids = {
    platformOps: '86000000-0000-4000-8000-000000000100',
    sport: '86000000-0000-4000-8000-000000000101',
    region: '86000000-0000-4000-8000-000000000102',
    hostTeam: '86000000-0000-4000-8000-000000000103',
    opponentTeam: '86000000-0000-4000-8000-000000000104',
    tournament: '86000000-0000-4000-8000-000000000105',
    hostRegistration: '86000000-0000-4000-8000-000000000106',
    opponentRegistration: '86000000-0000-4000-8000-000000000107',
    fixtureQ02: '86000000-0000-4000-8000-000000000110',
    fixtureQ04: '86000000-0000-4000-8000-000000000111',
    fixtureQ08: '86000000-0000-4000-8000-000000000113',
    fixtureQ10: '86000000-0000-4000-8000-000000000112',
    fixtureQ11A: '86000000-0000-4000-8000-000000000114',
    fixtureQ11B: '86000000-0000-4000-8000-000000000115',
    fixtureQ13: '86000000-0000-4000-8000-000000000116',
  } as const;

  function sourceContext(payload: unknown, commandId: string): GameCommandContext {
    return {
      actor: { actorType: 'USER', actorUserId: ids.platformOps, role: 'platform_ops' },
      expectedVersion: 0,
      durableCommandId: commandId,
      payloadHash: canonicalGameCommandPayloadHash(payload),
    };
  }

  async function buildTournamentGame(fixtureId: string): Promise<string> {
    const config = await prisma.v1CompetitionConfigVersion.findFirstOrThrow({
      where: { name: 'football-v1', status: 'ACTIVE' },
      orderBy: { version: 'desc' },
    });
    const input: GameSourceCreationInput = {
      sourceType: V1GameSourceType.TEAM_MATCH,
      sourceId: fixtureId,
      competitionConfigVersionId: config.id,
      sides: [
        { sideKey: V1GameSideKey.HOME, teamId: ids.hostTeam, displayNameSnapshot: 'Task 22 T-B Host' },
        { sideKey: V1GameSideKey.AWAY, teamId: ids.opponentTeam, displayNameSnapshot: 'Task 22 T-B Opponent' },
      ],
      participants: [
        { sourceParticipantId: `host-player-${fixtureId}`, sideKey: V1GameSideKey.HOME, displayNameSnapshot: 'Host One' },
        { sourceParticipantId: `away-player-${fixtureId}`, sideKey: V1GameSideKey.AWAY, displayNameSnapshot: 'Opponent One' },
      ],
    };
    const created = await prisma.$transaction((tx) =>
      games.createFromSourceInTransaction(tx, input, sourceContext(input, `task22tb-source-${fixtureId}`)),
    );
    return created.gameId;
  }

  /** Drives SCHEDULED -> LIVE -> ENDED with one attributed home GOAL,
   * producing exactly one auto-derived SUBMITTED revision scored 1-0. */
  async function endGameWithHomeGoal(gameId: string): Promise<{ homeSideId: string; scorerId: string }> {
    const home = await prisma.v1GameSide.findFirstOrThrow({ where: { gameId, sideKey: V1GameSideKey.HOME } });
    const away = await prisma.v1GameSide.findFirstOrThrow({ where: { gameId, sideKey: V1GameSideKey.AWAY } });
    const scorer = await prisma.v1GameParticipant.findFirstOrThrow({ where: { gameId, sideId: home.id } });
    // GamesService.assertLineupsSubmittedForStart requires a SUBMITTED/LOCKED
    // lineup on every side before `start` is allowed. createFromSourceInTransaction
    // already creates a DRAFT revision-1 lineup per side at game creation, so
    // flip those straight to SUBMITTED (bypassing
    // GamesService.saveLineup/submitLineup) rather than perturbing every
    // expectedVersion literal in this helper's callers.
    await prisma.v1GameLineup.updateMany({
      where: { gameId, sideId: { in: [home.id, away.id] }, revision: 1 },
      data: { state: 'SUBMITTED' },
    });
    const startToken = await grantTakeover(gameId, ids.platformOps, `start-${gameId}`);
    await games.executeCommand(authUser(ids.platformOps), gameId, 'start', `task22tb-start-${gameId}`, {
      expectedVersion: 0,
      clientCommandId: `task22tb-start-${gameId}`,
      takeoverToken: startToken,
      occurredAt: new Date().toISOString(),
      payload: {},
    });
    const goalToken = await grantTakeover(gameId, ids.platformOps, `goal-${gameId}`);
    await games.appendEvent(authUser(ids.platformOps), gameId, `task22tb-goal-${gameId}`, {
      expectedVersion: 1,
      clientEventId: `task22tb-goal-${gameId}`,
      takeoverToken: goalToken,
      type: V1GameEventType.GOAL,
      sideId: home.id,
      participantId: scorer.id,
      period: 1,
      clockMs: 60_000,
      occurredAt: new Date().toISOString(),
      payload: {},
    });
    const endToken = await grantTakeover(gameId, ids.platformOps, `end-${gameId}`);
    await games.executeCommand(authUser(ids.platformOps), gameId, 'end', `task22tb-end-${gameId}`, {
      expectedVersion: 2,
      clientCommandId: `task22tb-end-${gameId}`,
      takeoverToken: endToken,
      occurredAt: new Date().toISOString(),
      payload: {},
    });
    return { homeSideId: home.id, scorerId: scorer.id };
  }

  function previewHash(revision: { score: unknown; goalEvents: unknown; eventsHash: string; mvpParticipantId: string | null }): string {
    return canonicalGameCommandPayloadHash({
      score: revision.score,
      goalEvents: revision.goalEvents,
      eventsHash: revision.eventsHash,
      mvpParticipantId: revision.mvpParticipantId,
    });
  }

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required for the Task 22 T-B integration verification');
    }
    await prisma.$connect();
    await prisma.v1User.create({
      data: { id: ids.platformOps, email: `${ids.platformOps}@task22tb.example.test`, accountStatus: 'active', onboardingStatus: 'completed' },
    });
    await prisma.v1AdminUser.create({
      data: { userId: ids.platformOps, adminRole: 'ops', status: 'active' },
    });
    // `where: { code: 'football' }` finds the row the earlier G-3 describe
    // in this same file already created and leaves it untouched -- Postgres
    // does NOT rewrite its id to `ids.sport` in that case. Every downstream
    // FK reference below must therefore use this upsert's *returned* row id
    // (whichever describe happened to create it first), not the `ids.sport`
    // literal.
    const sport = await prisma.v1Sport.upsert({
      where: { code: 'football' },
      create: { id: ids.sport, code: 'football', name: 'Task 22 T-B Football' },
      update: {},
    });
    await prisma.v1Region.create({
      data: { id: ids.region, code: 'TASK22TB_REGION', name: 'Task 22 T-B Region', level: 1 },
    });
    await prisma.v1Team.createMany({
      data: [
        { id: ids.hostTeam, ownerUserId: ids.platformOps, sportId: sport.id, regionId: ids.region, name: 'Task 22 T-B Host' },
        { id: ids.opponentTeam, ownerUserId: ids.platformOps, sportId: sport.id, regionId: ids.region, name: 'Task 22 T-B Opponent' },
      ],
    });
    await prisma.v1Tournament.create({
      data: { id: ids.tournament, sportId: sport.id, title: 'Task 22 T-B tournament' },
    });
    await prisma.v1TournamentRegistration.createMany({
      data: [
        { id: ids.hostRegistration, tournamentId: ids.tournament, teamId: ids.hostTeam, appliedByUserId: ids.platformOps, status: 'confirmed' },
        { id: ids.opponentRegistration, tournamentId: ids.tournament, teamId: ids.opponentTeam, appliedByUserId: ids.platformOps, status: 'confirmed' },
      ],
    });
    const config = await prisma.v1CompetitionConfigVersion.findFirstOrThrow({
      where: { name: 'football-v1', status: 'ACTIVE' },
      orderBy: { version: 'desc' },
    });
    const canonicalFixtures = [
      [ids.fixtureQ02, 1], [ids.fixtureQ04, 2], [ids.fixtureQ08, 4], [ids.fixtureQ10, 3],
      [ids.fixtureQ11A, 5], [ids.fixtureQ11B, 6], [ids.fixtureQ13, 7],
    ] as const;
    await prisma.v1TeamMatch.createMany({
      data: canonicalFixtures.map(([id]) => ({ id, tournamentId: ids.tournament, hostTeamId: ids.hostTeam, approvedApplicantTeamId: ids.opponentTeam, createdByUserId: ids.platformOps, sportId: sport.id, title: `Task 22 T-B match ${id}`, status: 'matched' as const, competitionConfigVersionId: config.id })),
    });
    await prisma.v1TournamentMatchDetails.createMany({
      data: canonicalFixtures.map(([teamMatchId, fixtureNumber]) => ({ teamMatchId, tournamentId: ids.tournament, round: 'group', fixtureNumber, homeRegistrationId: ids.hostRegistration, awayRegistrationId: ids.opponentRegistration })),
    });
    await prisma.v1GameOperationFlag.upsert({
      where: { key: 'DIRECTOR_OFFICIALIZE' },
      create: { key: 'DIRECTOR_OFFICIALIZE', value: 'off', ownerActor: 'platform_ops' },
      update: { value: 'off' },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('Q-02: SUBMITTED base 를 곧바로 재제출로 대체하고 supersedesId 가 그 base 를 가리킨다', async () => {
    // Task 166: 예전엔 base 가 SUPPLEMENT_REQUESTED/REJECTED 였다 — 즉 "어드민이 팀에게
    // 되돌려 보냈다" 를 전제했다. 정본 §4 가 그 왕복을 없애 base 가 SUBMITTED 다.
    const gameId = await buildTournamentGame(ids.fixtureQ02);
    const { homeSideId, scorerId } = await endGameWithHomeGoal(gameId);
    const submitted = await prisma.v1GameResultRevision.findFirstOrThrow({ where: { gameId } });
    expect(submitted.state).toBe(V1GameResultRevisionState.SUBMITTED);

    const successor = await resultReview.supersedeAndSubmit(
      authUser(ids.platformOps),
      gameId,
      submitted.id,
      'task22tb-q02-resubmit',
      {
        expectedVersion: 3,
        clientCommandId: 'task22tb-q02-resubmit',
        score: { home: 1, away: 0 },
        actualParticipants: [
          {
            participantId: scorerId,
            sideId: homeSideId,
            started: true,
            goals: 1,
            cards: { yellow: 0, red: 0 },
            goalkeeper: false,
          },
        ],
        eventsHash: 'task22tb-q02-resubmitted-hash',
        reason: 'lineup card attached, resubmitting',
      },
    );
    expect(successor.revisionState).toBe(V1GameResultRevisionState.SUBMITTED);
    const successorRow = await prisma.v1GameResultRevision.findUniqueOrThrow({ where: { id: successor.revisionId } });
    expect(successorRow.supersedesId).toBe(submitted.id);
    // base 는 그대로 SUBMITTED 다 — supersede 는 predecessor 를 건드리지 않는다.
    // 그래서 "대체됐다" 는 사실은 `state` 가 아니라 `supersedesId` 로만 알 수 있고,
    // officialize 가 그것으로 stale 확정을 막는다(tournament-officialize 스펙).
    const baseAfter = await prisma.v1GameResultRevision.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(baseAfter.state).toBe(V1GameResultRevisionState.SUBMITTED);
  });

  it('Q-04: an outbox unique-key collision deep inside a successful-looking mutate() rolls the whole successor back atomically', async () => {
    const gameId = await buildTournamentGame(ids.fixtureQ04);
    const { homeSideId, scorerId } = await endGameWithHomeGoal(gameId);
    const submitted = await prisma.v1GameResultRevision.findFirstOrThrow({ where: { gameId } });

    expect(submitted.state).toBe(V1GameResultRevisionState.SUBMITTED);

    // Pre-occupy the exact `v1_outbox_events.business_key` the successor's
    // GAME_RESULT_SUBMITTED write will try to insert (revision 2 -- the base
    // stays revision 1 because supersede never mutates it, so the successor
    // is revision 2 just as before Task 166 removed the reject step). This
    // is the *last* statement `supersedeAndSubmit`'s mutate() callback runs,
    // deep inside the same interactive transaction that already created the
    // successor DRAFT row, attached its participant, and bumped it to
    // SUBMITTED -- a genuine unique-constraint failure late in an otherwise
    // fully successful-looking mutation, not a mock/spy.
    await prisma.v1OutboxEvent.create({
      data: {
        businessKey: `game:${gameId}:revision:2:submitted`,
        aggregateType: 'GAME',
        aggregateId: gameId,
        type: 'GAME_RESULT_SUBMITTED',
        payload: {},
      },
    });

    const revisionCountBefore = await prisma.v1GameResultRevision.count({ where: { gameId } });
    const participantCountBefore = await prisma.v1GameResultParticipant.count({ where: { resultRevision: { gameId } } });
    const gameBefore = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });

    const collided = await captureFailure(() =>
      resultReview.supersedeAndSubmit(authUser(ids.platformOps), gameId, submitted.id, 'task22tb-q04-resubmit', {
        expectedVersion: 3,
        clientCommandId: 'task22tb-q04-resubmit',
        score: { home: 1, away: 0 },
        actualParticipants: [
          {
            participantId: scorerId,
            sideId: homeSideId,
            started: true,
            goals: 1,
            cards: { yellow: 0, red: 0 },
            goalkeeper: false,
          },
        ],
        eventsHash: 'task22tb-q04-resubmitted-hash',
        reason: 'lineup confirmed, resubmitting',
      }),
    );
    expectHttpCode(collided, 409, 'COMMAND_CONCURRENCY_CONFLICT');

    // Nothing the mutate() callback wrote before the outbox insert survives:
    // no revision-2 row, no orphaned participant row, and the game's
    // version/pointer are exactly what they were before this attempt (not
    // bumped a second time).
    expect(await prisma.v1GameResultRevision.count({ where: { gameId } })).toBe(revisionCountBefore);
    expect(await prisma.v1GameResultRevision.findFirst({ where: { gameId, revision: 2 } })).toBeNull();
    expect(await prisma.v1GameResultParticipant.count({ where: { resultRevision: { gameId } } })).toBe(participantCountBefore);
    const gameAfter = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    expect(gameAfter.version).toBe(gameBefore.version);
    expect(gameAfter.currentOfficialRevisionId).toBeNull();

    // The colliding outbox row planted above was only ever meant to make
    // ONE specific insert inside the mutate() transaction fail; it must not
    // linger as a real (permanently-failing, since its payload has no
    // revisionId) job for Q-13's worker to later stumble into and drain.
    await prisma.v1OutboxEvent.delete({
      where: { businessKey: `game:${gameId}:revision:2:submitted` },
    });
  });

  // Q-07 은 여기 있었다: "레거시 SUPPLEMENT_REQUESTED 행은 고칠 수는 있고 확정할 수는
  // 없다". contract 마이그레이션(20260903150000)이 그 값을 없애면서 **시드할 대상 자체가
  // 사라져** 삭제했다. 그 마이그레이션이 옛 행을 두 갈래로 나눠 보내고, 각 갈래의 계약은
  // 이미 다른 케이스가 잡고 있다:
  //   · 되살린 갈래(SUBMITTED)  → Q-02 (SUBMITTED base 재제출이 성공한다)
  //   · 얼린 갈래(CHANGE_REQUESTED) → Q-08 (재제출 409·확정 409)
  // 갈래를 나누는 판정 자체는 SQL 이라 여기서 못 잰다 — 시드 DB 실행 증거는 PR 본문에 있다.
  it('Q-08: a directly-seeded CHANGE_REQUESTED revision (a team-match-only state in real traffic) is still rejected as terminal on the tournament route', async () => {
    const gameId = await buildTournamentGame(ids.fixtureQ08);
    // CHANGE_REQUESTED is only ever produced by GamesService.decideResultRevision
    // on the team-match axis; the tournament route this suite exercises has
    // no code path that reaches it. The revision-state-machine already lists
    // it as terminal (games/core/revision-state-machine.ts), so this is a
    // negative control seeded directly at the DB layer (a plain create() --
    // there is no BEFORE INSERT guard on v1_game_result_revisions, only
    // BEFORE UPDATE/DELETE) proving that inclusion actually fires on the
    // tournament route rather than being dead code.
    const seeded = await prisma.v1GameResultRevision.create({
      data: {
        gameId,
        revision: 1,
        state: V1GameResultRevisionState.CHANGE_REQUESTED,
        score: { home: 0, away: 0 },
        eventsHash: 'task22tb-q08-seeded-hash',
        createdByActorType: 'USER',
        createdByUserId: ids.platformOps,
        reason: 'seeded directly: CHANGE_REQUESTED has no reachable tournament-route producer',
      },
    });

    // Task 166 이 반려·보완 요청 명령을 없애 review 레인에 남은 명령은 재제출이다.
    // CHANGE_REQUESTED 는 base 가 될 수 없으므로 409 로 막힌다 — 이 코드는
    // TERMINAL_REVISION_IMMUTABLE 이 아니라 재제출 전용 코드다(그 구분이 계약이다).
    const resubmitAttempt = await captureFailure(() =>
      resultReview.supersedeAndSubmit(authUser(ids.platformOps), gameId, seeded.id, 'task22tb-q08-resubmit', {
        expectedVersion: 0,
        clientCommandId: 'task22tb-q08-resubmit',
        score: { home: 1, away: 0 },
        actualParticipants: [],
        eventsHash: 'task22tb-q08-resubmit-hash',
        reason: 'attempted resubmission from a CHANGE_REQUESTED row',
      }),
    );
    expectHttpCode(resubmitAttempt, 409, 'RESULT_RESUBMISSION_NOT_ALLOWED');

    const officializeAttempt = await captureFailure(() =>
      resultReview.officializeResultRevision(authUser(ids.platformOps), gameId, seeded.id, 'task22tb-q08-officialize', {
        expectedVersion: 0,
        clientCommandId: 'task22tb-q08-officialize',
        projectionPreviewHash: previewHash(seeded),
      }),
    );
    expectHttpCode(officializeAttempt, 409, 'TERMINAL_REVISION_IMMUTABLE');

    const game = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    expect(game.version).toBe(0);
    expect(game.currentOfficialRevisionId).toBeNull();
    const revisionAfter = await prisma.v1GameResultRevision.findUniqueOrThrow({ where: { id: seeded.id } });
    expect(revisionAfter.state).toBe(V1GameResultRevisionState.CHANGE_REQUESTED);
  });

  it('Q-10: 이미 공식 결과가 있는 경기는 옛 SUBMITTED 행으로 다시 확정할 수 없다', async () => {
    // Task 166 contract 가 발견한 구멍이다. STANDARD 흐름의 승계 검사는 "더 새 리비전이
    // 이 행을 대체했나" 만 본다 — 그래서 **승계되지 않은** 옛 SUBMITTED 행은 경기에 이미
    // 공식 결과가 있어도 확정을 통과했고, `currentOfficialRevisionId` 를 빼앗았다.
    // (contract 마이그레이션이 옛 반려 행을 되살릴 때 이 구멍을 피해 조건을 걸었지만,
    //  코드가 스스로 닫혀야 한다 — 이 케이스가 그 가드를 잡는다.)
    const gameId = await buildTournamentGame(ids.fixtureQ10);
    await endGameWithHomeGoal(gameId);
    const submitted = await prisma.v1GameResultRevision.findFirstOrThrow({ where: { gameId } });

    // ① 정상 확정 — 가드가 첫 확정을 막으면 안 된다.
    await resultReview.officializeResultRevision(authUser(ids.platformOps), gameId, submitted.id, 'task166-q10-official', {
      expectedVersion: 3,
      clientCommandId: 'task166-q10-official',
      projectionPreviewHash: previewHash(submitted),
    });
    const afterOfficial = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    expect(afterOfficial.currentOfficialRevisionId).toBe(submitted.id);

    // ② 승계되지 않은 옛 SUBMITTED 행을 직접 심는다 — contract 마이그레이션이 옛 반려
    //    행을 SUBMITTED 로 되살렸을 때 만들어질 수 있었던 바로 그 모양이다.
    const stale = await prisma.v1GameResultRevision.create({
      data: {
        gameId,
        revision: 99,
        state: V1GameResultRevisionState.SUBMITTED,
        score: { home: 9, away: 9 },
        eventsHash: 'task166-q10-stale-hash',
        createdByActorType: 'USER',
        createdByUserId: ids.platformOps,
        reason: 'seeded: an un-superseded SUBMITTED row on a game that already has an official result',
      },
    });

    // ③ 이걸 확정하려 하면 막혀야 한다 — 막히지 않으면 9:9 가 공식 결과가 된다.
    const attempt = await captureFailure(() =>
      resultReview.officializeResultRevision(authUser(ids.platformOps), gameId, stale.id, 'task166-q10-steal', {
        expectedVersion: afterOfficial.version,
        clientCommandId: 'task166-q10-steal',
        projectionPreviewHash: previewHash(stale),
      }),
    );
    expectHttpCode(attempt, 409, 'RESULT_ALREADY_OFFICIAL');

    const afterAttempt = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    expect(afterAttempt.currentOfficialRevisionId).toBe(submitted.id);
    const staleAfter = await prisma.v1GameResultRevision.findUniqueOrThrow({ where: { id: stale.id } });
    expect(staleAfter.state).toBe(V1GameResultRevisionState.SUBMITTED);
  });

  it('Q-11: cross-game current-pointer and supersedes corruption is rejected by the composite FKs at the database layer', async () => {
    const gameAId = await buildTournamentGame(ids.fixtureQ11A);
    // `endGameWithHomeGoal`의 반환값(득점자 + HOME side)을 버리지 않고 받는다 —
    // 아래 correction draft가 실제 참가자를 담기 위해 필요하다.
    const endedA = await endGameWithHomeGoal(gameAId);
    const submittedA = await prisma.v1GameResultRevision.findFirstOrThrow({ where: { gameId: gameAId } });
    const officialA = await resultReview.officializeResultRevision(
      authUser(ids.platformOps),
      gameAId,
      submittedA.id,
      'task22tb-q11-officialize-a',
      {
        expectedVersion: 3,
        clientCommandId: 'task22tb-q11-officialize-a',
        projectionPreviewHash: previewHash(submittedA),
      },
    );

    const gameBId = await buildTournamentGame(ids.fixtureQ11B);
    await endGameWithHomeGoal(gameBId);
    const submittedB = await prisma.v1GameResultRevision.findFirstOrThrow({ where: { gameId: gameBId } });

    // 1) current_official_revision_id corruption: point game A's pointer at
    // a revision that belongs to game B. `v1_games_current_revision_fk`
    // enforces (id, current_official_revision_id) -> (game_id, id) on
    // v1_game_result_revisions, so a plain Prisma update (no app code
    // involved) must be rejected by Postgres itself.
    const gameABefore = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameAId } });
    const pointerCorruption = await captureFailure(() =>
      prisma.v1Game.update({ where: { id: gameAId }, data: { currentOfficialRevisionId: submittedB.id } }),
    );
    expect(pointerCorruption).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((pointerCorruption as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
    const gameAAfter = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameAId } });
    expect(gameAAfter.currentOfficialRevisionId).toBe(gameABefore.currentOfficialRevisionId);
    expect(gameAAfter.currentOfficialRevisionId).toBe(officialA.revisionId);

    // 2) supersedes_id corruption: a DRAFT correction on game A must not be
    // able to point supersedesId at a revision from game B either.
    // `v1_result_revisions_supersedes_fk` enforces (game_id, supersedes_id)
    // -> (game_id, id) the same way. This targets a DRAFT row specifically
    // (not a terminal one) so `v1_block_terminal_revision_mutation` does not
    // intercept the update before the FK is ever evaluated -- this is
    // exclusively a test of the FK, not of the terminal-immutability
    // trigger already covered by Q-06/Q-07/Q-08/Q-09.
    const correctionDraft = await resultReview.createResultCorrection(authUser(ids.platformOps), gameAId, 'task22tb-q11-correction', {
      expectedVersion: 4,
      clientCommandId: 'task22tb-q11-correction',
      baseRevisionId: officialA.revisionId,
      reason: 'draft used only to exercise the supersedes FK',
      changes: {
        score: { home: 1, away: 0 },
        // 이 draft는 supersedes FK를 때리기 위한 도구일 뿐이지만, 빈 배열은
        // 그 자체가 결함 입력이다(개인기록 0행). 실제 득점자를 담아 둔다.
        actualParticipants: [
          {
            participantId: endedA.scorerId,
            sideId: endedA.homeSideId,
            started: true,
            goals: 1,
            cards: { yellow: 0, red: 0 },
            goalkeeper: false,
          },
        ],
        eventsHash: 'task22tb-q11-correction-hash',
      },
    });
    const draftBefore = await prisma.v1GameResultRevision.findUniqueOrThrow({ where: { id: correctionDraft.revisionId } });
    expect(draftBefore.state).toBe(V1GameResultRevisionState.DRAFT);

    const supersedesCorruption = await captureFailure(() =>
      prisma.v1GameResultRevision.update({ where: { id: correctionDraft.revisionId }, data: { supersedesId: submittedB.id } }),
    );
    expect(supersedesCorruption).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((supersedesCorruption as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
    const draftAfter = await prisma.v1GameResultRevision.findUniqueOrThrow({ where: { id: correctionDraft.revisionId } });
    expect(draftAfter.supersedesId).toBe(draftBefore.supersedesId);
    expect(draftAfter.supersedesId).toBe(officialA.revisionId);
  });

  it('Q-13: a genuine projection-handler failure leaves the outbox row RETRY with incremented attempts and never touches the already-committed sync revision', async () => {
    const gameId = await buildTournamentGame(ids.fixtureQ13);
    await endGameWithHomeGoal(gameId);
    const submitted = await prisma.v1GameResultRevision.findFirstOrThrow({ where: { gameId } });
    expect(submitted.state).toBe(V1GameResultRevisionState.SUBMITTED);

    // Drain the real GAME_RESULT_SUBMITTED event 'end' already queued, so
    // the only outbox row left pending afterward is the one this test
    // injects below.
    const worker = new V1GameOperationsWorkerService(prisma);
    let drainGuard = 0;
    // eslint-disable-next-line no-await-in-loop
    while (await worker.processOne()) {
      drainGuard += 1;
      if (drainGuard > 50) throw new Error('Task 22 T-B Q-13 pre-drain guard exceeded');
    }

    // Inject a GAME_RESULT_OFFICIAL outbox event that references this
    // revision while it is still SUBMITTED (it is never officialized in
    // this test). This is not a mock or a spy: the real
    // GameResultOfficialProjectionService.handler's own
    // lockOfficialRevision() genuinely throws "... is not OFFICIAL" for
    // exactly this input -- the same production validation a stale or
    // corrupted outbox row would hit for real.
    const businessKey = `game:${gameId}:revision:${submitted.revision}:officialize-simulated-failure`;
    await prisma.v1OutboxEvent.create({
      data: {
        businessKey,
        aggregateType: 'GAME',
        aggregateId: gameId,
        revisionId: submitted.id,
        type: 'GAME_RESULT_OFFICIAL',
        payload: { revisionId: submitted.id },
        // Explicit, well-in-the-past `availableAt` rather than relying on
        // the column's `now()` default: claimOne() and this insert are two
        // separate statements/transactions, so leaving it to the DB default
        // makes "is this row claimable yet" a race against
        // `worker.processOne()`'s own immediately-following transaction's
        // CURRENT_TIMESTAMP. Pinning it in the past removes that race
        // entirely -- this test wants an already-due job, not one that
        // merely usually looks due.
        availableAt: new Date(Date.now() - 60_000),
      },
    });

    const processed = await worker.processOne();
    expect(processed).toBe(true);

    const outboxRow = await prisma.v1OutboxEvent.findUniqueOrThrow({ where: { businessKey } });
    expect(outboxRow.status).toBe('RETRY');
    expect(outboxRow.attempts).toBe(1);
    expect(outboxRow.lastError).not.toBeNull();
    expect(outboxRow.lastError).toContain('is not OFFICIAL');

    // The synchronous command boundary already committed this revision (and
    // the game's version) well before the worker ever ran -- the async
    // projection failure above must not have touched either: the sync
    // command boundary and the async projection worker are isolated failure
    // domains.
    const revisionAfter = await prisma.v1GameResultRevision.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(revisionAfter.state).toBe(V1GameResultRevisionState.SUBMITTED);
    const gameAfter = await prisma.v1Game.findUniqueOrThrow({ where: { id: gameId } });
    expect(gameAfter.currentOfficialRevisionId).toBeNull();
  });
});
