import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { createV1IntegrationApp } from '../integration/integration-app';

const DAY_MS = 24 * 60 * 60 * 1000;
const run = randomUUID().slice(0, 8);
const ids = {
  ops: randomUUID(),
  support: randomUUID(),
  guest: randomUUID(),
  ownerA: randomUUID(),
  ownerB: randomUUID(),
  sharedPlayer: randomUUID(),
  uniqueB: randomUUID(),
};

describe('Wave 3 real-Postgres contracts: /admin/ops/launcher, addTeamsByAdmin, assignTeamsByLabel', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let db: PrismaService;
  let sportId: string;
  let regionId: string;
  let configVersionId: string;
  const createdTournamentIds: string[] = [];
  const createdTeamIds: string[] = [];

  const as = (userId: string) => ({
    get: (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('x-v1-user-id', userId),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer()).post(`/api/v1${path}`).set('x-v1-user-id', userId).send(body),
  });

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    db = app.get(PrismaService);
    const terms = app.get(ManagedTermsRuntimeService);
    const required = (await terms.currentSignupTerms()).items
      .filter((item) => item.requirement === 'required')
      .map((item) => item.documentId);

    for (const [key, id] of Object.entries(ids)) {
      await db.v1User.create({
        data: {
          id,
          email: `w3-${key}-${run}@integration.test`,
          accountStatus: 'active',
          onboardingStatus: 'completed',
          profile: {
            create: {
              nickname: `w3-${key}-${run}`,
              realName: `실명${key}`,
              gender: 'male',
              birthDate: '1995-05-05',
            },
          },
        },
      });
      if (required.length > 0) {
        await terms.acceptSignupTerms(id, required);
      }
    }

    await db.v1AdminUser.createMany({
      data: [
        { userId: ids.ops, adminRole: 'ops' },
        { userId: ids.support, adminRole: 'support' },
      ],
    });

    sportId = (await db.v1Sport.create({ data: { code: `w3-futsal-${run}`, name: '풋살' } })).id;
    regionId = (await db.v1Region.create({ data: { code: `w3-reg-${run}`, name: '서울', level: 2 } })).id;
    configVersionId = (await db.v1CompetitionConfigVersion.findFirstOrThrow({ select: { id: true } })).id;
  }, 60_000);

  afterAll(async () => {
    try {
      const gameIds: string[] = [];
      if (createdTournamentIds.length > 0) {
        const matches = await db.v1TeamMatch.findMany({
          where: {
            OR: [
              { tournamentId: { in: createdTournamentIds } },
              { leagueId: { in: createdTournamentIds } },
            ],
          },
          select: { id: true },
        });
        const matchIds = matches.map((m) => m.id);
        if (matchIds.length > 0) {
          const games = await db.v1Game.findMany({
            where: { teamMatchId: { in: matchIds } },
            select: { id: true },
          });
          gameIds.push(...games.map((g) => g.id));
          await db.v1TeamSchedule.deleteMany({ where: { teamMatchId: { in: matchIds } } });
          await db.v1Game.deleteMany({ where: { teamMatchId: { in: matchIds } } });
          await db.v1TournamentMatchDetails.deleteMany({ where: { teamMatchId: { in: matchIds } } });
          await db.v1TeamMatch.deleteMany({ where: { id: { in: matchIds } } });
        }
        await db.v1Tournament.deleteMany({ where: { id: { in: createdTournamentIds } } });
      }
      const outboxAggregateIds = [...createdTournamentIds, ...createdTeamIds, ...gameIds];
      if (outboxAggregateIds.length > 0) {
        await db.v1OutboxEvent.deleteMany({ where: { aggregateId: { in: outboxAggregateIds } } });
      }
      if (createdTeamIds.length > 0) {
        await db.v1TeamMembership.deleteMany({ where: { teamId: { in: createdTeamIds } } });
        await db.v1TeamProfile.deleteMany({ where: { teamId: { in: createdTeamIds } } });
        await db.v1Team.deleteMany({ where: { id: { in: createdTeamIds } } });
      }
      const adminRows = await db.v1AdminUser.findMany({
        where: { userId: { in: [ids.ops, ids.support] } },
        select: { id: true },
      });
      const adminIds = adminRows.map((a) => a.id);
      if (adminIds.length > 0) {
        await db.v1AdminActionLog.deleteMany({ where: { adminUserId: { in: adminIds } } });
        await db.v1StatusChangeLog.deleteMany({ where: { adminUserId: { in: adminIds } } });
      }
      await db.v1ManagedTermsConsentEvent.deleteMany({ where: { userId: { in: Object.values(ids) } } });
      await db.v1AdminUser.deleteMany({ where: { userId: { in: [ids.ops, ids.support] } } });
      await db.v1User.deleteMany({ where: { id: { in: Object.values(ids) } } });
      await db.v1Region.deleteMany({ where: { id: regionId } });
      await db.v1Sport.deleteMany({ where: { id: sportId } });
    } finally {
      await cleanup?.();
    }
  });

  it('GET /admin/ops/launcher returns accurate hasTodayGame via single SQL EXISTS and enforces active-admin RBAC', async () => {
    const now = new Date();
    const kstTodayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const todayNoon = new Date(`${kstTodayKey}T12:00:00+09:00`);
    const yesterdayNoon = new Date(todayNoon.getTime() - DAY_MS);

    const tToday = await db.v1Tournament.create({
      data: {
        sportId,
        title: `W3-오늘대회-${run}`,
        kind: 'regular_tournament',
        status: 'in_progress',
        scheduledAt: todayNoon,
      },
    });
    const tYesterday = await db.v1Tournament.create({
      data: {
        sportId,
        title: `W3-어제대회-${run}`,
        kind: 'regular_tournament',
        status: 'in_progress',
        scheduledAt: yesterdayNoon,
      },
    });
    const tDraft = await db.v1Tournament.create({
      data: {
        sportId,
        title: `W3-초안대회-${run}`,
        kind: 'regular_tournament',
        status: 'draft',
        scheduledAt: todayNoon,
      },
    });
    const lActive = await db.v1Tournament.create({
      data: {
        sportId,
        regionId,
        title: `W3-오늘리그-${run}`,
        kind: 'regular_league',
        status: 'in_progress',
        scheduledAt: yesterdayNoon,
        scheduledEndAt: new Date(todayNoon.getTime() + 7 * DAY_MS),
      },
    });
    const lIncomplete = await db.v1Tournament.create({
      data: {
        sportId,
        regionId: null,
        title: `W3-불완전리그-${run}`,
        kind: 'regular_league',
        status: 'in_progress',
        scheduledAt: yesterdayNoon,
        scheduledEndAt: null,
      },
    });
    createdTournamentIds.push(tToday.id, tYesterday.id, tDraft.id, lActive.id, lIncomplete.id);

    // Tournament today match (with tournamentDetails)
    const tmToday = await db.v1TeamMatch.create({
      data: {
        sportId,
        tournamentId: tToday.id,
        title: `W3-오늘경기-${run}`,
        startAt: todayNoon,
        status: 'matched',
      },
    });
    await db.v1TournamentMatchDetails.create({
      data: { teamMatchId: tmToday.id, tournamentId: tToday.id, round: 'r1', fixtureNumber: 1 },
    });

    // Tournament yesterday match
    const tmYesterday = await db.v1TeamMatch.create({
      data: {
        sportId,
        tournamentId: tYesterday.id,
        title: `W3-어제경기-${run}`,
        startAt: yesterdayNoon,
        status: 'matched',
      },
    });
    await db.v1TournamentMatchDetails.create({
      data: { teamMatchId: tmYesterday.id, tournamentId: tYesterday.id, round: 'r1', fixtureNumber: 1 },
    });

    // Draft tournament today match (must still report hasTodayGame: false because draft is not runnable)
    const tmDraft = await db.v1TeamMatch.create({
      data: {
        sportId,
        tournamentId: tDraft.id,
        title: `W3-초안경기-${run}`,
        startAt: todayNoon,
        status: 'matched',
      },
    });
    await db.v1TournamentMatchDetails.create({
      data: { teamMatchId: tmDraft.id, tournamentId: tDraft.id, round: 'r1', fixtureNumber: 1 },
    });

    // Active regular league today match (uses leagueId, no tournamentDetails)
    await db.v1TeamMatch.create({
      data: {
        sportId,
        leagueId: lActive.id,
        title: `W3-리그오늘경기-${run}`,
        startAt: todayNoon,
        status: 'matched',
      },
    });

    // Non-admin rejected with 403
    await as(ids.guest).get('/admin/ops/launcher').expect(403);

    // Read-only support admin allowed
    const res = await as(ids.support).get('/admin/ops/launcher').expect(200);
    expect(res.body.data.todayKey).toBe(kstTodayKey);
    const byId = new Map<string, Record<string, unknown>>(
      (res.body.data.items as Array<Record<string, unknown>>).map((row) => [String(row.id), row]),
    );

    expect(byId.get(tToday.id)).toMatchObject({ kind: 'tournament', runnable: true, hasTodayGame: true });
    expect(byId.get(tYesterday.id)).toMatchObject({ kind: 'tournament', runnable: true, hasTodayGame: false });
    expect(byId.get(tDraft.id)).toMatchObject({ kind: 'tournament', runnable: false, hasTodayGame: false });
    expect(byId.get(lActive.id)).toMatchObject({ kind: 'league', state: 'active', runnable: true, hasTodayGame: true });
    expect(byId.has(lIncomplete.id)).toBe(false);
  });

  it('set-based addTeamsByAdmin + assignTeamsByLabel execute real PostgreSQL unnest bulk writes cleanly', async () => {
    const tournament = await db.v1Tournament.create({
      data: {
        sportId,
        title: `W3-벌크대회-${run}`,
        kind: 'regular_tournament',
        status: 'open',
        format: 'group_knockout',
        teamCount: 8,
        genderCategory: 'mixed',
        maxPlayers: 10,
      },
    });
    createdTournamentIds.push(tournament.id);

    const teamA = await db.v1Team.create({
      data: {
        ownerUserId: ids.ownerA,
        sportId,
        regionId,
        name: `W3-팀A-${run}`,
        profile: { create: { genderRule: '무관' } },
      },
    });
    const teamB = await db.v1Team.create({
      data: {
        ownerUserId: ids.ownerB,
        sportId,
        regionId,
        name: `W3-팀B-${run}`,
        profile: { create: { genderRule: '무관' } },
      },
    });
    createdTeamIds.push(teamA.id, teamB.id);

    await db.v1TeamMembership.createMany({
      data: [
        { teamId: teamA.id, userId: ids.ownerA, role: 'owner', status: 'active' },
        { teamId: teamA.id, userId: ids.sharedPlayer, role: 'member', status: 'active' },
        { teamId: teamB.id, userId: ids.ownerB, role: 'owner', status: 'active' },
        { teamId: teamB.id, userId: ids.sharedPlayer, role: 'member', status: 'active' },
        { teamId: teamB.id, userId: ids.uniqueB, role: 'member', status: 'active' },
      ],
    });

    // Seed TWO cancelled registrations + soft-deleted player to exercise BOTH multi-revive jsonb_to_recordset paths
    const cancelledRegA = await db.v1TournamentRegistration.create({
      data: {
        tournamentId: tournament.id,
        teamId: teamA.id,
        appliedByUserId: ids.ownerA,
        status: 'cancelled',
      },
    });
    const cancelledRegB = await db.v1TournamentRegistration.create({
      data: {
        tournamentId: tournament.id,
        teamId: teamB.id,
        appliedByUserId: ids.ownerB,
        status: 'cancelled',
      },
    });
    await db.v1TournamentPlayer.create({
      data: {
        registrationId: cancelledRegA.id,
        userId: ids.ownerA,
        realName: '이전이름',
        removedAt: new Date(Date.now() - DAY_MS),
      },
    });

    // 1) Set-based addTeamsByAdmin: revives 2 cancelled registrations + colliding soft-deleted ownerA (all-null goalkeeper/jerseyNumber!) + deduplicates sharedPlayer
    const addRes = await as(ids.ops)
      .post(`/admin/tournaments/${tournament.id}/registrations`, { teamIds: [teamA.id, teamB.id] })
      .expect(201);

    expect(addRes.body.data.alreadyRegisteredTeamIds).toEqual([]);
    expect(addRes.body.data.added).toHaveLength(2);
    const addedA = addRes.body.data.added.find((t: { teamId: string }) => t.teamId === teamA.id);
    const addedB = addRes.body.data.added.find((t: { teamId: string }) => t.teamId === teamB.id);
    expect(addedA).toMatchObject({ registrationId: cancelledRegA.id, playerCount: 2, skippedPlayerCount: 0 });
    expect(addedB).toMatchObject({ registrationId: cancelledRegB.id, playerCount: 2, skippedPlayerCount: 1 }); // sharedPlayer skipped on teamB

    const revivedOwnerPlayer = await db.v1TournamentPlayer.findUniqueOrThrow({
      where: { registrationId_userId: { registrationId: cancelledRegA.id, userId: ids.ownerA } },
    });
    expect(revivedOwnerPlayer.removedAt).toBeNull();
    expect(revivedOwnerPlayer.realName).toBe('실명ownerA');

    // 2) Set-based assignTeamsByLabel: scheduled fixtures (including pre-existing cancelled schedule update!) + unscheduled single-side fixture (all-null end_at/away)
    const group = await db.v1TournamentGroup.create({
      data: { tournamentId: tournament.id, name: 'A조', phase: 'group', sortOrder: 0 },
    });
    const kickoff1 = new Date(Date.now() + 2 * DAY_MS);
    const kickoff2 = new Date(Date.now() + 3 * DAY_MS);

    const makePlaceholderFixture = async (num: number, startAt: Date | null, homeLabel: string, awayLabel: string | null) => {
      const tm = await db.v1TeamMatch.create({
        data: {
          sportId,
          tournamentId: tournament.id,
          title: `W3-예선-${num}-${run}`,
          startAt,
          status: 'matched',
          competitionConfigVersionId: configVersionId,
        },
      });
      await db.v1TournamentMatchDetails.create({
        data: {
          teamMatchId: tm.id,
          tournamentId: tournament.id,
          groupId: group.id,
          round: 'group_r1',
          fixtureNumber: num,
          homeDisplayLabel: homeLabel,
          awayDisplayLabel: awayLabel,
        },
      });
      const game = await db.v1Game.create({
        data: {
          sourceType: 'TEAM_MATCH',
          teamMatchId: tm.id,
          state: 'SCHEDULED',
          competitionConfigVersionId: configVersionId,
          sides: {
            create: [
              { sideKey: 'HOME', displayNameSnapshot: homeLabel },
              { sideKey: 'AWAY', displayNameSnapshot: awayLabel ?? '어웨이 팀 미정' },
            ],
          },
        },
      });
      return { tm, game };
    };

    const f1 = await makePlaceholderFixture(1, kickoff1, '시드1', '시드2');
    const f2 = await makePlaceholderFixture(2, kickoff2, '시드2', '시드1');
    const f3Unscheduled = await makePlaceholderFixture(3, null, '시드3', null);

    // Pre-existing cancelled schedule on f1 for teamA to exercise the jsonb_to_recordset schedule UPDATE branch
    await db.v1TeamSchedule.create({
      data: {
        teamId: teamA.id,
        teamMatchId: f1.tm.id,
        title: '이전 제목',
        type: 'MATCH',
        startAt: kickoff1,
        endAt: new Date(kickoff1.getTime() + 60 * 60 * 1000),
        timezone: 'Asia/Seoul',
        visibility: 'TEAM',
        state: 'CANCELLED',
        cancelReason: 'BRACKET_TEAM_CHANGED',
        version: 1,
      },
    });

    const assignRes = await as(ids.ops)
      .post(`/admin/tournaments/${tournament.id}/fixtures/assign-labels`, {
        assignments: [
          { label: '시드1', registrationId: addedA.registrationId },
          { label: '시드2', registrationId: addedB.registrationId },
        ],
      })
      .expect(201);

    expect(assignRes.body.data).toEqual({ fixtureCount: 2, sideCount: 4 });

    // Also test single-side + unscheduled (all-null end_at and away) assignment
    const assignUnscheduledRes = await as(ids.ops)
      .post(`/admin/tournaments/${tournament.id}/fixtures/assign-labels`, {
        assignments: [{ label: '시드3', registrationId: addedA.registrationId }],
      })
      .expect(201);
    expect(assignUnscheduledRes.body.data).toEqual({ fixtureCount: 1, sideCount: 1 });

    const f3Detail = await db.v1TournamentMatchDetails.findUniqueOrThrow({ where: { teamMatchId: f3Unscheduled.tm.id } });
    expect(f3Detail).toMatchObject({ homeRegistrationId: addedA.registrationId, awayRegistrationId: null });

    const revivedSchedule = await db.v1TeamSchedule.findUniqueOrThrow({
      where: { teamId_teamMatchId: { teamId: teamA.id, teamMatchId: f1.tm.id } },
    });
    expect(revivedSchedule).toMatchObject({ state: 'SCHEDULED', cancelReason: null, version: 2 });

    // Verify all persisted DB tables updated cleanly via real PostgreSQL unnest
    const updatedDetails = await db.v1TournamentMatchDetails.findMany({
      where: { teamMatchId: { in: [f1.tm.id, f2.tm.id] } },
      orderBy: { fixtureNumber: 'asc' },
    });
    expect(updatedDetails[0]).toMatchObject({
      homeRegistrationId: addedA.registrationId,
      awayRegistrationId: addedB.registrationId,
    });
    expect(updatedDetails[1]).toMatchObject({
      homeRegistrationId: addedB.registrationId,
      awayRegistrationId: addedA.registrationId,
    });

    const updatedMatches = await db.v1TeamMatch.findMany({
      where: { id: { in: [f1.tm.id, f2.tm.id] } },
      orderBy: { startAt: 'asc' },
    });
    expect(updatedMatches[0]).toMatchObject({ hostTeamId: teamA.id, approvedApplicantTeamId: teamB.id });
    expect(updatedMatches[0].endAt).not.toBeNull();
    expect(updatedMatches[1]).toMatchObject({ hostTeamId: teamB.id, approvedApplicantTeamId: teamA.id });

    const sides = await db.v1GameSide.findMany({
      where: { gameId: f1.game.id },
      orderBy: { sideKey: 'asc' },
    });
    expect(sides.find((s) => s.sideKey === 'HOME')).toMatchObject({ teamId: teamA.id, displayNameSnapshot: teamA.name });
    expect(sides.find((s) => s.sideKey === 'AWAY')).toMatchObject({ teamId: teamB.id, displayNameSnapshot: teamB.name });

    const enrolled = await db.v1TournamentGroupTeam.findMany({ where: { groupId: group.id } });
    expect(enrolled.map((e) => e.registrationId).sort()).toEqual([addedA.registrationId, addedB.registrationId].sort());

    const schedules = await db.v1TeamSchedule.findMany({ where: { teamMatchId: { in: [f1.tm.id, f2.tm.id] } } });
    expect(schedules).toHaveLength(4);
  });
});
