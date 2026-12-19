import { ConflictException } from '@nestjs/common';
import { V1CompetitionConfigStatus, V1GameSideKey } from '@prisma/client';
import { AdminContextService } from '../../src/common/admin-context.service';
import { OperationAuditWriterService } from '../../src/common/audit/operation-audit-writer.service';
import { GameTakeoverService } from '../../src/games/game-takeover.service';
import { GamesService } from '../../src/games/games.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TournamentBracketService } from '../../src/tournaments/tournament-bracket.service';
import { drainOutboxWorker } from '../helpers/drain-outbox-worker';
import { FOOTBALL_V1_CONFIG } from '../../src/tournaments/competition-config/competition-config';
import { runCompetitionConfigContractPhaseBackfill } from '../../src/tournaments/competition-config/competition-config-backfill';
import { TournamentStaffAccessService } from '../../src/tournaments/staff/tournament-staff-access.service';

import { noopNotifications } from '../helpers/noop-notifications';

const ids = {
  user: '66000000-0000-4000-8000-000000000001',
  admin: '66000000-0000-4000-8000-000000000002',
  sport: '66000000-0000-4000-8000-000000000003',
  region: '66000000-0000-4000-8000-000000000004',
  homeTeam: '66000000-0000-4000-8000-000000000005',
  awayTeam: '66000000-0000-4000-8000-000000000006',
  tournament: '66000000-0000-4000-8000-000000000007',
  invalidTournament: '66000000-0000-4000-8000-000000000008',
  group: '66000000-0000-4000-8000-000000000009',
  homeRegistration: '66000000-0000-4000-8000-000000000010',
  awayRegistration: '66000000-0000-4000-8000-000000000011',
  homePlayer: '66000000-0000-4000-8000-000000000012',
  awayPlayer: '66000000-0000-4000-8000-000000000013',
  retiredConfig: '66000000-0000-4000-8000-000000000014',
} as const;

const authUser = {
  id: ids.user,
  email: 'task6-l3@example.test',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const prisma = new PrismaService();
const games = new GamesService(prisma, new OperationAuditWriterService(), new GameTakeoverService(), new TournamentStaffAccessService(prisma));
const adminContext = new AdminContextService(prisma);
const bracket = new TournamentBracketService(prisma, adminContext, games, noopNotifications);

async function captureFailure(action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to fail');
}

describe('Task 6 L3 tournament fixture Game adapter', () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required for Task 6 L3 integration verification');
    }
    await prisma.$connect();
    await prisma.v1User.create({
      data: {
        id: ids.user,
        email: authUser.email,
        accountStatus: 'active',
        onboardingStatus: 'completed',
        // 참가자 이름은 **닉네임이 먼저다**(`participantDisplayName`). 프로필이 없으면
        // 그 규칙이 폴백으로 떨어져 이 스펙이 무엇을 재는지 흐려진다 — 여기서 재려는 건
        // "대진 생성이 등록 명단의 그 사람을 참가자로 잇는가" 이고, 이름은 그 증거다.
        profile: { create: { nickname: '어댑터닉' } },
      },
    });
    await prisma.v1AdminUser.create({
      data: { id: ids.admin, userId: ids.user, adminRole: 'owner', status: 'active' },
    });
    await prisma.v1Sport.create({
      data: { id: ids.sport, code: 'soccer', name: 'Task 6 L3 Football' },
    });
    await prisma.v1Region.create({
      data: { id: ids.region, code: 'task6-l3-region', name: 'Task 6 L3 Region', level: 1 },
    });
    await prisma.v1Team.createMany({
      data: [
        {
          id: ids.homeTeam,
          ownerUserId: ids.user,
          sportId: ids.sport,
          regionId: ids.region,
          name: 'Task 6 Home',
        },
        {
          id: ids.awayTeam,
          ownerUserId: ids.user,
          sportId: ids.sport,
          regionId: ids.region,
          name: 'Task 6 Away',
        },
      ],
    });
    await prisma.v1CompetitionConfigVersion.create({
      data: {
        id: ids.retiredConfig,
        sportCode: 'football',
        name: 'task6-l3-retired',
        version: 1,
        status: V1CompetitionConfigStatus.RETIRED,
        periods: FOOTBALL_V1_CONFIG.periods,
        events: FOOTBALL_V1_CONFIG.events,
        lineup: FOOTBALL_V1_CONFIG.lineup,
        result: FOOTBALL_V1_CONFIG.result,
        tieBreak: FOOTBALL_V1_CONFIG.tieBreak,
        visibility: FOOTBALL_V1_CONFIG.visibility,
        contentHash: 'task6-l3-retired-config',
      },
    });
    await prisma.v1Tournament.createMany({
      data: [
        {
          id: ids.tournament,
          sportId: ids.sport,
          title: 'Task 6 L3 Tournament',
          status: 'in_progress',
        },
        {
          id: ids.invalidTournament,
          sportId: ids.sport,
          title: 'Task 6 L3 Invalid Pin Tournament',
          status: 'in_progress',
          competitionConfigVersionId: ids.retiredConfig,
        },
      ],
    });
    // ids.tournament above is created without an explicit
    // competitionConfigVersionId — the v1_pin_tournament_competition_config
    // trigger used to fill it in automatically (soccer -> the seeded
    // football-v1 config), but that trigger is part of the deferred
    // contract-phase migration; see
    // docs/ops/task9-competition-config-contract-phase.md. Run the same
    // production backfill CLI here (idempotent) so this fixture's tournament
    // ends up pinned exactly the way it will be in production once the
    // backfill CLI has run. ids.invalidTournament is deliberately left
    // pinned to the explicit RETIRED config above — the backfill only fills
    // in NULL values, so it will not touch that row.
    await runCompetitionConfigContractPhaseBackfill(prisma);
    await prisma.v1TournamentGroup.create({
      data: { id: ids.group, tournamentId: ids.tournament, name: 'A', phase: 'group' },
    });
    await prisma.v1TournamentRegistration.createMany({
      data: [
        {
          id: ids.homeRegistration,
          tournamentId: ids.tournament,
          teamId: ids.homeTeam,
          appliedByUserId: ids.user,
          status: 'confirmed',
        },
        {
          id: ids.awayRegistration,
          tournamentId: ids.tournament,
          teamId: ids.awayTeam,
          appliedByUserId: ids.user,
          status: 'confirmed',
        },
      ],
    });
    await prisma.v1TournamentPlayer.createMany({
      data: [
        {
          id: ids.homePlayer,
          registrationId: ids.homeRegistration,
          userId: ids.user,
          realName: 'Home Player',
          eligibilityStatus: 'non_pro',
        },
        {
          id: ids.awayPlayer,
          registrationId: ids.awayRegistration,
          userId: ids.user,
          realName: 'Away Player',
          eligibilityStatus: 'non_pro',
        },
      ],
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('creates one pinned Game atomically and replays the durable fixture command', async () => {
    const request = {
      groupId: ids.group,
      round: 'group_a',
      fixtureNumber: 41,
      homeRegistrationId: ids.homeRegistration,
      awayRegistrationId: ids.awayRegistration,
      venue: 'Court A',
    };
    const [first, replay] = await Promise.all([
      bracket.createFixture(authUser, ids.tournament, request),
      bracket.createFixture(authUser, ids.tournament, request),
    ]);
    const fixture = await prisma.v1TeamMatch.findUniqueOrThrow({
      where: { id: first.id },
      include: {
        tournamentDetails: true,
        game: {
          include: {
            sides: { orderBy: { sideKey: 'asc' } },
            participants: { orderBy: { displayNameSnapshot: 'asc' } },
          },
        },
      },
    });

    expect(replay.id).toBe(first.id);
    expect(fixture.game).not.toBeNull();
    expect(fixture.game?.competitionConfigVersionId).toBe(fixture.competitionConfigVersionId);
    expect(fixture.game?.sides).toHaveLength(2);
    expect(fixture.game?.sides).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sideKey: V1GameSideKey.AWAY,
        teamId: ids.awayTeam,
        displayNameSnapshot: 'Task 6 Away',
      }),
      expect.objectContaining({
        sideKey: V1GameSideKey.HOME,
        teamId: ids.homeTeam,
        displayNameSnapshot: 'Task 6 Home',
      }),
    ]));
    // **실명이 아니라 닉네임이다.** 두 명단 행이 같은 계정을 가리키므로 둘 다 같은 닉네임이
    // 된다 — 실명(`Away Player`/`Home Player`)이 여기 나오면 규칙이 안 걸린 것이다.
    expect(fixture.game?.participants.map((participant) => participant.displayNameSnapshot)).toEqual([
      '어댑터닉',
      '어댑터닉',
    ]);
    expect(
      await prisma.v1TeamMatch.count({
        where: { tournamentId: ids.tournament, tournamentDetails: { is: { round: 'group_a', fixtureNumber: 41 } } },
      }),
    ).toBe(1);

    const changedPayload = await captureFailure(() =>
      bracket.createFixture(authUser, ids.tournament, { ...request, venue: 'Court B' }),
    );
    expect(changedPayload).toBeInstanceOf(ConflictException);
    expect((changedPayload as ConflictException).getStatus()).toBe(409);
    expect(changedPayload).toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE' } });
  });

  /* TBD(팀 미정)로 만든 결선 경기에 나중에 팀을 배정하면, 예전에는 fixture 의
     home/awayRegistrationId 만 바뀌고 V1GameSide.teamId 는 null 로 남았다. 라인업 접근 판정은
     `side.teamId === actor.teamId` 로 내 사이드를 찾으므로 배정된 팀의 매니저조차 자기 사이드를
     못 받았고, 라인업이 없으면 경기 시작도 막혀 그 경기를 진행할 방법이 사라졌다.
     8강 결과 확정 → 4강 자동 배정도 fixture 만 갱신하므로 같은 상태를 만든다. */
  it('moves the game sides onto the newly assigned teams when a TBD fixture gets its teams', async () => {
    const created = await bracket.createFixture(authUser, ids.tournament, {
      groupId: ids.group,
      round: 'semi_final',
      fixtureNumber: 77,
      // 팀 미정으로 생성 — 결선 대진을 미리 깔아두는 실제 운영 흐름이다
    });

    const before = await prisma.v1TeamMatch.findUniqueOrThrow({
      where: { id: created.id },
      include: { game: { include: { sides: { orderBy: { sideKey: 'asc' } } } } },
    });
    expect(before.game?.sides.map((side) => side.teamId)).toEqual([null, null]);

    await bracket.updateFixture(authUser, created.id, {
      homeRegistrationId: ids.homeRegistration,
      awayRegistrationId: ids.awayRegistration,
    });
    // Task 179: 팀 배정 뒤 명단은 워커 후속 이벤트(COMPETITION_ROSTER_RESYNC)가 채운다.
    await drainOutboxWorker(prisma);

    const after = await prisma.v1TeamMatch.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        game: {
          include: {
            sides: { orderBy: { sideKey: 'asc' } },
            participants: true,
          },
        },
      },
    });
    const home = after.game?.sides.find((side) => side.sideKey === V1GameSideKey.HOME);
    const away = after.game?.sides.find((side) => side.sideKey === V1GameSideKey.AWAY);

    // 사이드가 실제 팀으로 옮겨져야 매니저가 자기 라인업을 열 수 있다
    expect(home?.teamId).toBe(ids.homeTeam);
    expect(away?.teamId).toBe(ids.awayTeam);
    // 표시 이름도 "홈 팀 미정" 에서 실제 팀명으로 바뀌어야 한다
    expect(home?.displayNameSnapshot).not.toBe('홈 팀 미정');
    expect(away?.displayNameSnapshot).not.toBe('어웨이 팀 미정');

    // 실사용자 발견 결함(2026-09-16): 사이드는 옮겨졌는데 참가자는 하나도 안 들어와서
    // "라인업이 없어요"로 계속 남았다 — TBD 슬롯에 팀을 배정하는 것도 createFixture 의
    // 최초 참가자 복사와 똑같이 그 팀의 확정 신청 명단을 채워 넣어야 한다.
    const homeParticipants = after.game?.participants.filter((p) => p.sideId === home?.id) ?? [];
    const awayParticipants = after.game?.participants.filter((p) => p.sideId === away?.id) ?? [];
    expect(homeParticipants).toHaveLength(1);
    expect(awayParticipants).toHaveLength(1);
    expect(homeParticipants[0].userId).toBe(ids.user);
    expect(awayParticipants[0].userId).toBe(ids.user);
    // 여기도 실명이 아니라 닉네임이어야 한다.
    expect(homeParticipants[0].displayNameSnapshot).toBe('어댑터닉');
    expect(awayParticipants[0].displayNameSnapshot).toBe('어댑터닉');
    const links = await prisma.v1ParticipantIdentityLinkCurrent.findMany({
      where: { participantId: { in: [homeParticipants[0].id, awayParticipants[0].id] } },
    });
    expect(links.map((link) => link.userId).sort()).toEqual([ids.user, ids.user]);
  });

  it('rolls back the fixture when its tournament pin is not active', async () => {
    const failure = await captureFailure(() =>
      bracket.createFixture(authUser, ids.invalidTournament, {
        round: 'group_a',
        fixtureNumber: 42,
      }),
    );

    expect(failure).toBeInstanceOf(ConflictException);
    expect((failure as ConflictException).getStatus()).toBe(409);
    expect(failure).toMatchObject({ response: { code: 'COMPETITION_CONFIG_REQUIRED' } });
    expect(
      await prisma.v1TeamMatch.count({
        where: { tournamentId: ids.invalidTournament, tournamentDetails: { is: { fixtureNumber: 42 } } },
      }),
    ).toBe(0);
    expect(await prisma.v1Game.count({ where: { teamMatch: { tournamentId: ids.invalidTournament } } })).toBe(0);
  });

  it('rejects generic result create/delete without legacy rows, revisions, or events', async () => {
    const fixture = await prisma.v1TeamMatch.findFirstOrThrow({
      where: { tournamentId: ids.tournament, tournamentDetails: { is: { round: 'group_a', fixtureNumber: 41 } } },
      include: { game: true },
    });
    const createFailure = await captureFailure(() =>
      bracket.recordResult(authUser, fixture.id, { homeScore: 1, awayScore: 0 }),
    );
    const deleteFailure = await captureFailure(() =>
      bracket.deleteFixtureResult(authUser, fixture.id),
    );

    expect(createFailure).toBeInstanceOf(ConflictException);
    expect((createFailure as ConflictException).getStatus()).toBe(409);
    expect(createFailure).toMatchObject({ response: { code: 'TOURNAMENT_RESULT_DERIVED_ONLY' } });
    expect(deleteFailure).toBeInstanceOf(ConflictException);
    expect((deleteFailure as ConflictException).getStatus()).toBe(409);
    expect(deleteFailure).toMatchObject({ response: { code: 'TOURNAMENT_RESULT_DERIVED_ONLY' } });
    expect(await prisma.v1GameResultRevision.count({ where: { gameId: fixture.game!.id } })).toBe(0);
    expect(await prisma.v1GameEvent.count({ where: { gameId: fixture.game!.id } })).toBe(0);
    console.log(
      'TASK6_L3=PASS fixture=1 game=1 pin_copy=1 replay_same=1 generic_result_rejected=1 drafts=0',
    );
  });

  it('persists four independent TBD bye slots and assigns a team without changing slot identity', async () => {
    const group = await prisma.v1TournamentGroup.create({ data: { tournamentId: ids.tournament, phase: 'round12', name: 'TBD 12강' } });
    const beforeGames = await prisma.v1Game.count({ where: { teamMatch: { tournamentId: ids.tournament } } });
    const slots = [];
    for (const sortOrder of [0, 3, 4, 7]) slots.push(await bracket.createBye(authUser, ids.tournament, { groupId: group.id, sortOrder }));
    expect(new Set(slots.map((slot) => slot.id)).size).toBe(4);
    expect(slots.every((slot) => slot.registrationId === null)).toBe(true);
    const assigned = await bracket.createBye(authUser, ids.tournament, { groupId: group.id, byeId: slots[0].id, sortOrder: 0, registrationId: ids.homeRegistration });
    expect(assigned).toMatchObject({ id: slots[0].id, registrationId: ids.homeRegistration, sortOrder: 0 });
    expect(await prisma.v1Game.count({ where: { teamMatch: { tournamentId: ids.tournament } } })).toBe(beforeGames);
    const cleared = await bracket.createBye(authUser, ids.tournament, { groupId: group.id, byeId: slots[0].id, sortOrder: 0, registrationId: null });
    expect(cleared).toMatchObject({ id: slots[0].id, registrationId: null });
    const invalidId = '66000000-0000-4000-8000-000000000099';
    await expect(prisma.v1TournamentGroupTeam.create({ data: { id: invalidId, groupId: group.id, registrationId: null as never, isBye: false } })).rejects.toThrow();
    expect(await prisma.v1TournamentGroupTeam.count({ where: { id: invalidId } })).toBe(0);
    for (const slot of slots) await bracket.removeGroupTeam(authUser, slot.id);
    expect(await prisma.v1TournamentGroupTeam.count({ where: { groupId: group.id } })).toBe(0);
    await bracket.deleteGroup(authUser, group.id);
  });

  it('archives an unstarted fixture with real Game/audit FKs and allows its original number to be reused', async () => {
    await prisma.v1Tournament.update({ where: { id: ids.tournament }, data: { status: 'closed' } });
    try {
      const created = await bracket.createFixture(authUser, ids.tournament, { groupId: ids.group, round: 'delete_before_start', fixtureNumber: 88 });
      const original = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: created.id }, include: { game: true, _count: { select: { operationAudits: true } } } });
      expect(original.game).not.toBeNull();
      await expect(bracket.deleteFixture(authUser, created.id)).resolves.toEqual({ deleted: true });
      const archived = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: created.id }, include: { game: true, tournamentDetails: true, _count: { select: { operationAudits: true } } } });
      expect(archived.deletedAt).not.toBeNull();
      expect(archived.game?.id).toBe(original.game?.id);
      expect(archived.game?.state).toBe('CANCELLED');
      expect(archived._count.operationAudits).toBe(original._count.operationAudits);
      expect(archived.tournamentDetails?.groupId).toBeNull();
      expect((await bracket.getBracket(authUser, ids.tournament)).fixtures.some((fixture) => fixture.id === created.id)).toBe(false);
      const recreated = await bracket.createFixture(authUser, ids.tournament, { groupId: ids.group, round: 'delete_before_start', fixtureNumber: 88 });
      expect(recreated.id).not.toBe(created.id);
      expect(await prisma.v1AdminActionLog.count({ where: { targetId: created.id, action: 'tournament.bracket.fixture.delete' } })).toBe(1);
    } finally {
      await prisma.v1Tournament.update({ where: { id: ids.tournament }, data: { status: 'in_progress' } });
    }
  });
});
