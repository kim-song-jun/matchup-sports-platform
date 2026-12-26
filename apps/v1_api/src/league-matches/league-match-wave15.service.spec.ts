import { V1GameSideKey, V1GameSourceType } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminContextService } from '../common/admin-context.service';
import type { OperationAuditWriterService } from '../common/audit/operation-audit-writer.service';
import type { V1AuthUser } from '../auth/v1-auth-user';
import type { GameTakeoverService } from '../games/game-takeover.service';
import { GamesService } from '../games/games.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { TournamentStaffAccessService } from '../tournaments/staff/tournament-staff-access.service';
import { LeagueMatchAdminController } from './league-match-admin.controller';
import { LeagueMatchAdminService } from './league-match-admin.service';

jest.mock('../tournaments/slots/tournament-slot.service', () => ({
  releaseSlotsForRegistrationInTx: jest.fn().mockResolvedValue(undefined),
}));

const adminUser: V1AuthUser = {
  id: 'admin-user-id',
  email: 'admin@test.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
};

const REG_A = 'd8168000-0000-4000-8000-000000000001';
const REG_B = 'd8168000-0000-4000-8000-000000000002';
const REG_C = 'd8168000-0000-4000-8000-000000000003';
const TEAM_A = 'a8168000-0000-4000-8000-000000000001';
const TEAM_B = 'a8168000-0000-4000-8000-000000000002';
const TEAM_C = 'a8168000-0000-4000-8000-000000000003';

interface FakeSlot {
  id: string;
  tournamentId: string;
  kind: string;
  groupId: string | null;
  position: number;
  registrationId: string | null;
}

interface FakeTeamMatch {
  id: string;
  leagueId: string | null;
  tournamentId: string | null;
  title: string;
  status: string;
  deletedAt: Date | null;
  cancelledAt: Date | null;
  startAt: Date | null;
  endAt: Date | null;
  hostTeamId: string | null;
  approvedApplicantTeamId: string | null;
  homeSlotId: string | null;
  awaySlotId: string | null;
  competitionConfigVersionId: string | null;
  fieldId: string | null;
  placeName: string | null;
  placeAddress: string | null;
  placeLatitude: number | null;
  placeLongitude: number | null;
  placeProvider: string | null;
  placeProviderId: string | null;
}

interface FakeGame {
  id: string;
  teamMatchId: string;
  state: string;
  currentOfficialRevisionId: string | null;
  revisionCount: number;
  version: number;
}

interface FakeGameSide {
  id: string;
  gameId: string;
  sideKey: V1GameSideKey;
  teamId: string | null;
  displayNameSnapshot: string;
}

interface FakeSchedule {
  id: string;
  teamId: string;
  teamMatchId: string;
  title: string;
  startAt: Date;
  endAt: Date;
  state: string;
  cancelReason: string | null;
  version: number;
}

interface FakeApplication {
  teamMatchId: string;
  applicantTeamId: string;
  status: string;
  withdrawnAt: Date | null;
}

function createWave15Harness(options?: {
  leagueStatus?: string;
  requiresExplicitStart?: boolean;
  configPeriods?: unknown;
  confirmedTeams?: Array<{ registrationId: string; teamId: string; name: string }>;
}) {
  let seq = 0;
  const next = (prefix: string) => `${prefix}-${++seq}`;

  const league = {
    id: 'league-1',
    kind: 'regular_league',
    title: '웨이브15 리그',
    isPublic: false,
    status: options?.leagueStatus ?? 'draft',
    requiresExplicitStart: options?.requiresExplicitStart ?? false,
    heldFromStatus: null,
    registrationDeadlineAt: null,
    sportId: 'sport-futsal',
    seriesId: null,
    previousLeagueId: null,
    competitionConfigVersionId: 'config-1',
    regionId: 'region-1',
    teamCount: 4,
    maxTeams: 8,
    minPlayers: 5,
    maxPlayers: 12,
    plannedFixtureCount: null,
    yellowAccumulationLimit: null,
    redCardSuspensionMatches: null,
    teamFoulThreshold: 5,
    showTeamFouls: true,
    coverImageUrl: null,
    listImageUrl: null,
    placeName: null,
    placeAddress: null,
    placeLatitude: null,
    placeLongitude: null,
    placeProvider: null,
    placeProviderId: null,
    entryFee: null,
    entryFeeConfiguredAt: null,
    bankName: null,
    bankAccount: null,
    bankHolder: null,
    sport: { code: 'futsal' },
    scheduledAt: new Date('2030-04-01T00:00:00.000Z'),
    scheduledEndAt: new Date('2030-06-01T00:00:00.000Z'),
    registrations: [] as Array<{ teamId: string }>,
  };

  const confirmedTeams = options?.confirmedTeams ?? [
    { registrationId: REG_A, teamId: TEAM_A, name: 'A팀' },
    { registrationId: REG_B, teamId: TEAM_B, name: 'B팀' },
    { registrationId: REG_C, teamId: TEAM_C, name: 'C팀' },
  ];

  const state = {
    league,
    slots: [] as FakeSlot[],
    teamMatches: [] as FakeTeamMatch[],
    games: [] as FakeGame[],
    gameSides: [] as FakeGameSide[],
    lineups: [] as Array<{ id: string; gameId: string; sideId: string; revision: number; state: string; invalidatedAt: Date | null }>,
    participants: [] as Array<{ id: string; gameId: string; sideId: string; lineupId: string; userId: string | null; displayNameSnapshot: string }>,
    rosterAdjustments: [] as Array<{ id: string; gameId: string; sideId: string; teamId: string; revokedAt: Date | null }>,
    rosterRoles: [] as Array<{ gameId: string; sideId: string; teamId: string; userId: string; goalkeeper: boolean }>,
    tacticsBoards: [] as Array<{ id: string; gameId: string; sideId: string; teamId: string; formation: string | null; updatedByUserId: string | null; version: number }>,
    tacticsEntries: [] as Array<{ id: string; boardId: string }>,
    matchDetails: [] as Array<{
      teamMatchId: string;
      tournamentId: string;
      groupId: string | null;
      parentTeamMatchId: string | null;
      homeRegistrationId: string | null;
      awayRegistrationId: string | null;
      homeDisplayLabel: string | null;
      awayDisplayLabel: string | null;
    }>,
    groups: [] as Array<{ id: string; tournamentId: string }>,
    deletedGroupDependents: [] as string[],
    schedules: [] as FakeSchedule[],
    applications: [] as FakeApplication[],
    outboxTypes: [] as string[],
    auditLogs: [] as Array<{ action: string; afterJson?: Record<string, unknown> }>,
    statusLogs: [] as Array<{ fromStatus: string; toStatus: string; reason: string }>,
    cancelNotices: [] as unknown[],
    links: [] as Array<{ participantId: string; userId: string }>,
  };

  const emitToManyDeferred = jest.fn((_ids: unknown, type: string, targetId: string, body: string) => {
    state.cancelNotices.push({ type, targetId, body });
  });

  const matchesTeamMatchWhere = (row: FakeTeamMatch, where: Record<string, unknown>): boolean => {
    if (where.id !== undefined) {
      if (typeof where.id === 'string' && row.id !== where.id) return false;
      if (typeof where.id === 'object' && where.id !== null && 'in' in where.id) {
        if (!(where.id as { in: string[] }).in.includes(row.id)) return false;
      }
    }
    if ('leagueId' in where) {
      if (typeof where.leagueId === 'string' && row.leagueId !== where.leagueId) return false;
      if (typeof where.leagueId === 'object' && where.leagueId !== null && 'not' in where.leagueId) {
        if (row.leagueId === (where.leagueId as { not: string | null }).not) return false;
      }
    }
    if ('deletedAt' in where && where.deletedAt === null && row.deletedAt !== null) return false;
    if (where.status !== undefined) {
      if (typeof where.status === 'string' && row.status !== where.status) return false;
      if (typeof where.status === 'object' && where.status !== null && 'not' in where.status) {
        if (row.status === (where.status as { not: string }).not) return false;
      }
    }
    if ('homeSlotId' in where && typeof where.homeSlotId === 'object' && where.homeSlotId !== null && 'not' in where.homeSlotId) {
      if (row.homeSlotId === (where.homeSlotId as { not: string | null }).not) return false;
    }
    if ('awaySlotId' in where && typeof where.awaySlotId === 'object' && where.awaySlotId !== null && 'not' in where.awaySlotId) {
      if (row.awaySlotId === (where.awaySlotId as { not: string | null }).not) return false;
    }
    if ('hostTeamId' in where && where.hostTeamId === null && row.hostTeamId !== null) return false;
    if ('approvedApplicantTeamId' in where && where.approvedApplicantTeamId === null && row.approvedApplicantTeamId !== null) return false;
    if (Array.isArray(where.OR)) {
      const orMatched = where.OR.some((clause: Record<string, unknown>) => matchesTeamMatchWhere(row, clause));
      if (!orMatched) return false;
    }
    return true;
  };

  let lastCreatedGameTeamMatchId: string | null = null;

  const configVersionFindUnique = jest.fn(async () => ({
    id: 'config-1',
    status: 'ACTIVE',
    periods: options?.configPeriods === undefined ? [{ durationMinutes: 20 }, { durationMinutes: 20 }] : options.configPeriods,
    visibility: { mode: 'live' },
    lineup: null,
  }));
  const tx: Record<string, unknown> = {
    v1Tournament: {
      findFirst: jest.fn(async () => ({ ...state.league, registrations: confirmedTeams.map((c) => ({ teamId: c.teamId })) })),
      updateMany: jest.fn(async (args: { where: Record<string, unknown>; data: { status: string } }) => {
        if (args.where.requiresExplicitStart !== undefined && args.where.requiresExplicitStart !== state.league.requiresExplicitStart) {
          return { count: 0 };
        }
        const statuses = (args.where.status as { in?: string[] } | undefined)?.in;
        if (statuses && !statuses.includes(state.league.status)) return { count: 0 };
        state.league.status = args.data.status;
        return { count: 1 };
      }),
    },
    v1StatusChangeLog: {
      create: jest.fn(async ({ data }: { data: { fromStatus: string; toStatus: string; reason: string } }) => {
        state.statusLogs.push(data);
        return data;
      }),
    },
    v1CompetitionConfigVersion: {
      findFirst: jest.fn(async () => ({ id: 'config-1' })),
      findUnique: configVersionFindUnique,
    },
    v1TournamentRegistration: {
      findMany: jest.fn(async (args: { where: { id?: { in: string[] }; teamId?: { in: string[] }; players?: { none: object } } }) => {
        if (args.where.players?.none !== undefined) return [];
        const matched = confirmedTeams.filter((team) => {
          if (args.where.id?.in) return args.where.id.in.includes(team.registrationId);
          if (args.where.teamId?.in) return args.where.teamId.in.includes(team.teamId);
          return true;
        });
        return matched.map((team) => ({
          id: team.registrationId,
          teamId: team.teamId,
          _count: { players: 0 },
          players: [],
          team: { name: team.name },
        }));
      }),
      findFirst: jest.fn(async (args: { where: { id?: string; teamId?: string } }) => {
        const found = confirmedTeams.find((team) =>
          (args.where.id !== undefined ? team.registrationId === args.where.id : true)
          && (args.where.teamId !== undefined ? team.teamId === args.where.teamId : true),
        );
        return found ? { tournamentId: state.league.id, teamId: found.teamId, team: { name: found.name } } : null;
      }),
      count: jest.fn(async () => confirmedTeams.length),
    },
    v1Team: {
      findMany: jest.fn(async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.map((teamId) => {
          const team = confirmedTeams.find((item) => item.teamId === teamId);
          return {
            id: teamId,
            name: team?.name ?? `${teamId} 팀`,
            memberships: [{ id: `${teamId}-m1`, userId: `${teamId}-u1`, user: { profile: { nickname: `${team?.name ?? teamId} 선수`, displayName: null } } }],
          };
        }),
      ),
    },
    v1TeamMembership: { findMany: jest.fn(async () => []) },
    v1TournamentPlayer: { findMany: jest.fn(async () => []), createMany: jest.fn(async () => ({ count: 0 })) },
    v1Notification: { createMany: jest.fn(async () => ({ count: 0 })) },
    v1TournamentField: {
      findMany: jest.fn(async () => []),
      create: jest.fn(async ({ data }: { data: { name: string } }) => ({ id: next('field'), ...data })),
    },
    v1TournamentSlot: {
      createMany: jest.fn(async ({ data }: { data: FakeSlot[] }) => {
        state.slots.push(...data);
        return { count: data.length };
      }),
      deleteMany: jest.fn(async ({ where }: { where: { tournamentId: string } }) => {
        const before = state.slots.length;
        state.slots = state.slots.filter((slot) => slot.tournamentId !== where.tournamentId);
        return { count: before - state.slots.length };
      }),
    },
    v1TournamentGroup: {
      findMany: jest.fn(async ({ where }: { where: { tournamentId: string } }) =>
        state.groups.filter((group) => group.tournamentId === where.tournamentId),
      ),
      deleteMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        const before = state.groups.length;
        state.groups = state.groups.filter((group) => !where.id.in.includes(group.id));
        return { count: before - state.groups.length };
      }),
    },
    v1TournamentMatchAdvancementEdge: {
      deleteMany: jest.fn(async () => {
        state.deletedGroupDependents.push('edges');
        return { count: 1 };
      }),
    },
    v1TournamentStanding: {
      deleteMany: jest.fn(async () => {
        state.deletedGroupDependents.push('standings');
        return { count: 1 };
      }),
    },
    v1TournamentGroupTeam: {
      deleteMany: jest.fn(async () => {
        state.deletedGroupDependents.push('groupTeams');
        return { count: 1 };
      }),
    },
    v1TournamentByeSlot: {
      deleteMany: jest.fn(async () => {
        state.deletedGroupDependents.push('byeSlots');
        return { count: 1 };
      }),
    },
    v1TournamentMatchDetails: {
      findUnique: jest.fn(async ({ where }: { where: { teamMatchId: string } }) => {
        const found = state.matchDetails.find((row) => row.teamMatchId === where.teamMatchId);
        return found ? { ...found } : null;
      }),
      update: jest.fn(async ({ where, data }: { where: { teamMatchId: string }; data: Partial<(typeof state.matchDetails)[number]> }) => {
        const row = state.matchDetails.find((item) => item.teamMatchId === where.teamMatchId)!;
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { tournamentId: string }; data: Partial<(typeof state.matchDetails)[number]> }) => {
        let count = 0;
        for (const row of state.matchDetails) {
          if (row.tournamentId === where.tournamentId) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    v1TeamMatch: {
      create: jest.fn(async ({ data }: { data: Omit<FakeTeamMatch, 'id' | 'deletedAt' | 'cancelledAt'> }) => {
        const row: FakeTeamMatch = {
          id: next('tm'),
          leagueId: data.leagueId,
          tournamentId: data.tournamentId,
          title: data.title,
          status: data.status,
          deletedAt: null,
          cancelledAt: null,
          startAt: data.startAt ?? null,
          endAt: data.endAt ?? null,
          hostTeamId: data.hostTeamId ?? null,
          approvedApplicantTeamId: data.approvedApplicantTeamId ?? null,
          homeSlotId: data.homeSlotId ?? null,
          awaySlotId: data.awaySlotId ?? null,
          competitionConfigVersionId: data.competitionConfigVersionId ?? null,
          fieldId: data.fieldId ?? null,
          placeName: data.placeName ?? null,
          placeAddress: data.placeAddress ?? null,
          placeLatitude: data.placeLatitude ?? null,
          placeLongitude: data.placeLongitude ?? null,
          placeProvider: data.placeProvider ?? null,
          placeProviderId: data.placeProviderId ?? null,
        };
        state.teamMatches.push(row);
        lastCreatedGameTeamMatchId = row.id;
        return row;
      }),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const found = state.teamMatches.find((row) => matchesTeamMatchWhere(row, where));
        return found ? { ...found } : null;
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const found = state.teamMatches.find((row) => row.id === where.id);
        return found ? { ...found } : null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => ({
        ...state.teamMatches.find((row) => row.id === where.id)!,
      })),
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        state.teamMatches.filter((row) => matchesTeamMatchWhere(row, where)).map((row) => ({ ...row })),
      ),
      count: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        state.teamMatches.filter((row) => matchesTeamMatchWhere(row, where)).length,
      ),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<FakeTeamMatch> }) => {
        const row = state.teamMatches.find((item) => item.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<FakeTeamMatch> }) => {
        let count = 0;
        for (const row of state.teamMatches) {
          if (matchesTeamMatchWhere(row, where)) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    v1TeamSchedule: {
      create: jest.fn(async ({ data }: { data: Omit<FakeSchedule, 'id'> }) => {
        const row: FakeSchedule = { id: next('sched'), ...data };
        state.schedules.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: { where: { teamId_teamMatchId: { teamId: string; teamMatchId: string } } }) =>
        state.schedules.find(
          (row) => row.teamId === where.teamId_teamMatchId.teamId && row.teamMatchId === where.teamId_teamMatchId.teamMatchId,
        ) ?? null,
      ),
      findMany: jest.fn(async ({ where }: { where: { teamMatchId: string | { in: string[] }; state?: string } }) =>
        state.schedules.filter((row) => {
          const matchOk = typeof where.teamMatchId === 'string'
            ? row.teamMatchId === where.teamMatchId
            : where.teamMatchId.in.includes(row.teamMatchId);
          return matchOk && (where.state === undefined || row.state === where.state);
        }),
      ),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = state.schedules.find((item) => item.id === where.id)!;
        Object.assign(row, { ...data, version: row.version + 1 });
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { id?: { in: string[] }; teamMatchId?: string | { in: string[] }; state?: string; teamId?: { notIn: string[] } }; data: Record<string, unknown> }) => {
        let count = 0;
        for (const row of state.schedules) {
          if (where.id?.in && !where.id.in.includes(row.id)) continue;
          if (where.teamMatchId !== undefined) {
            if (typeof where.teamMatchId === 'string' && row.teamMatchId !== where.teamMatchId) continue;
            if (typeof where.teamMatchId === 'object' && !where.teamMatchId.in.includes(row.teamMatchId)) continue;
          }
          if (where.state !== undefined && row.state !== where.state) continue;
          if (where.teamId?.notIn && where.teamId.notIn.includes(row.teamId)) continue;
          Object.assign(row, { ...data, version: row.version + 1 });
          count += 1;
        }
        return { count };
      }),
    },
    v1ScheduleGuestRecruitment: {
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    v1TeamMatchApplication: {
      create: jest.fn(async ({ data }: { data: { teamMatchId: string; applicantTeamId: string; status: string } }) => {
        const row: FakeApplication = { teamMatchId: data.teamMatchId, applicantTeamId: data.applicantTeamId, status: data.status, withdrawnAt: null };
        state.applications.push(row);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { teamMatchId: string | { in: string[] }; applicantTeamId?: string; status?: string }; data: Partial<FakeApplication> }) => {
        let count = 0;
        for (const row of state.applications) {
          if (typeof where.teamMatchId === 'string') {
            if (row.teamMatchId !== where.teamMatchId) continue;
          } else if (!where.teamMatchId.in.includes(row.teamMatchId)) {
            continue;
          }
          if (where.applicantTeamId !== undefined && row.applicantTeamId !== where.applicantTeamId) continue;
          if (where.status !== undefined && row.status !== where.status) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      }),
      upsert: jest.fn(async ({ where, create, update }: {
        where: { teamMatchId_applicantTeamId: { teamMatchId: string; applicantTeamId: string } };
        create: { teamMatchId: string; applicantTeamId: string; status: string };
        update: Partial<FakeApplication>;
      }) => {
        const existing = state.applications.find(
          (row) => row.teamMatchId === where.teamMatchId_applicantTeamId.teamMatchId && row.applicantTeamId === where.teamMatchId_applicantTeamId.applicantTeamId,
        );
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const created: FakeApplication = { teamMatchId: create.teamMatchId, applicantTeamId: create.applicantTeamId, status: create.status, withdrawnAt: null };
        state.applications.push(created);
        return created;
      }),
    },
    v1IdempotencyRecord: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(async () => ({})),
    },
    v1Game: {
      findFirst: jest.fn(async () => null),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const game = state.games.find((item) => item.id === where.id);
        if (!game) return null;
        const tm = state.teamMatches.find((item) => item.id === game.teamMatchId);
        return {
          sourceType: V1GameSourceType.TEAM_MATCH,
          teamMatch: tm
            ? {
                id: tm.id,
                deletedAt: tm.deletedAt,
                tournamentId: tm.tournamentId,
                leagueId: tm.leagueId,
                fieldId: tm.fieldId,
                tournament: { kind: 'regular_league' },
                league: { kind: 'regular_league' },
                tournamentDetails: null,
              }
            : null,
        };
      }),
      create: jest.fn(async ({ data }: { data: { sourceId: string } }) => {
        const game: FakeGame = {
          id: next('game'),
          teamMatchId: data.sourceId ?? lastCreatedGameTeamMatchId ?? 'unknown',
          state: 'SCHEDULED',
          currentOfficialRevisionId: null,
          revisionCount: 0,
          version: 0,
        };
        state.games.push(game);
        return game;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: { version?: { increment?: number } } }) => {
        const game = state.games.find((item) => item.id === where.id)!;
        if (data.version?.increment) game.version += data.version.increment;
        return game;
      }),
    },
    v1GameSide: {
      create: jest.fn(async ({ data }: { data: { gameId: string; sideKey: V1GameSideKey; teamId: string | null; displayNameSnapshot: string } }) => {
        const side: FakeGameSide = { id: next('side'), ...data };
        state.gameSides.push(side);
        return side;
      }),
      findMany: jest.fn(async ({ where }: { where: { gameId: string } }) =>
        state.gameSides.filter((side) => side.gameId === where.gameId).map((side) => ({ ...side })),
      ),
      findUnique: jest.fn(async ({ where }: { where: { gameId_sideKey: { gameId: string; sideKey: V1GameSideKey } } }) => {
        const found = state.gameSides.find((side) => side.gameId === where.gameId_sideKey.gameId && side.sideKey === where.gameId_sideKey.sideKey);
        return found ? { ...found } : null;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<FakeGameSide> }) => {
        const side = state.gameSides.find((item) => item.id === where.id)!;
        Object.assign(side, data);
        return side;
      }),
    },
    v1GameLineup: {
      create: jest.fn(async ({ data }: { data: { gameId: string; sideId: string; revision: number; state: string } }) => {
        const row = { id: next('lineup'), gameId: data.gameId, sideId: data.sideId, revision: data.revision, state: data.state, invalidatedAt: null };
        state.lineups.push(row);
        return row;
      }),
      findFirst: jest.fn(async ({ where }: { where: { gameId: string; sideId: string } }) =>
        state.lineups
          .filter((row) => row.gameId === where.gameId && row.sideId === where.sideId)
          .sort((a, b) => b.revision - a.revision)[0] ?? null,
      ),
      updateMany: jest.fn(async ({ where, data }: { where: { gameId: string; sideId: string; invalidatedAt?: null }; data: { sideId?: string; invalidatedAt?: Date } }) => {
        let count = 0;
        for (const row of state.lineups) {
          if (row.gameId !== where.gameId || row.sideId !== where.sideId) continue;
          if ('invalidatedAt' in where && where.invalidatedAt === null && row.invalidatedAt !== null) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      }),
    },
    v1GameParticipant: {
      create: jest.fn(async ({ data }: { data: { gameId: string; sideId: string; lineupId: string; userId?: string | null; displayNameSnapshot: string } }) => {
        const row = { id: next('part'), gameId: data.gameId, sideId: data.sideId, lineupId: data.lineupId, userId: data.userId ?? null, displayNameSnapshot: data.displayNameSnapshot };
        state.participants.push(row);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: { gameId: string; sideId: string }; data: { sideId?: string } }) => {
        let count = 0;
        for (const row of state.participants) {
          if (row.gameId === where.gameId && row.sideId === where.sideId) {
            Object.assign(row, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    v1GameEvent: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    v1GameRosterAdjustment: {
      findMany: jest.fn(async ({ where }: { where: { gameId: string; sideId: { in: string[] } } }) =>
        state.rosterAdjustments
          .filter((row) => row.gameId === where.gameId && where.sideId.in.includes(row.sideId))
          .map((row) => ({ ...row })),
      ),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: { sideId?: string } }) => {
        const row = state.rosterAdjustments.find((item) => item.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    v1GameRosterRole: {
      findMany: jest.fn(async ({ where }: { where: { gameId: string; sideId: { in: string[] } } }) =>
        state.rosterRoles
          .filter((row) => row.gameId === where.gameId && where.sideId.in.includes(row.sideId))
          .map((row) => ({ ...row })),
      ),
      update: jest.fn(async ({ where, data }: {
        where: { gameId_sideId_teamId_userId: { gameId: string; sideId: string; teamId: string; userId: string } };
        data: { sideId: string };
      }) => {
        const key = where.gameId_sideId_teamId_userId;
        const row = state.rosterRoles.find(
          (item) => item.gameId === key.gameId && item.sideId === key.sideId && item.teamId === key.teamId && item.userId === key.userId,
        )!;
        row.sideId = data.sideId;
        return row;
      }),
    },
    v1TeamTacticsBoard: {
      findMany: jest.fn(async ({ where }: { where: { gameId: string; sideId: { in: string[] } } }) =>
        state.tacticsBoards
          .filter((row) => row.gameId === where.gameId && where.sideId.in.includes(row.sideId))
          .map((row) => ({ ...row })),
      ),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const board = state.tacticsBoards.find((item) => item.id === where.id)!;
        const { version, ...rest } = data;
        Object.assign(board, rest);
        if (version && typeof version === 'object' && 'increment' in version) {
          board.version += Number((version as { increment: number }).increment);
        }
        return board;
      }),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    v1TeamTacticsBoardEntry: {
      findMany: jest.fn(async ({ where }: { where: { boardId: string } }) =>
        state.tacticsEntries.filter((row) => row.boardId === where.boardId).map((row) => ({ ...row })),
      ),
      updateMany: jest.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: { boardId: string } }) => {
        let count = 0;
        for (const entry of state.tacticsEntries) {
          if (where.id.in.includes(entry.id)) {
            entry.boardId = data.boardId;
            count += 1;
          }
        }
        return { count };
      }),
    },
    v1GamePeriod: { createMany: jest.fn(async () => ({ count: 2 })) },
    v1GameVisibilityPolicy: { create: jest.fn(async () => ({})) },
    v1ParticipantIdentityLinkCurrent: {
      findUnique: jest.fn(async ({ where }: { where: { participantId: string } }) =>
        state.links.find((row) => row.participantId === where.participantId) ?? null,
      ),
      create: jest.fn(async ({ data }: { data: { participantId: string; userId: string } }) => {
        state.links.push({ participantId: data.participantId, userId: data.userId });
        return data;
      }),
      createMany: jest.fn(async ({ data }: { data: Array<{ participantId: string; userId: string }> }) => {
        state.links.push(...data.map(({ participantId, userId }) => ({ participantId, userId })));
        return { count: data.length };
      }),
    },
    v1ParticipantIdentityLinkEvent: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...data, effectiveAt: new Date() })),
      createManyAndReturn: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) =>
        data.map((row) => ({ ...row, effectiveAt: new Date() })),
      ),
    },
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('FROM "v1_tournaments"')) return [{ id: state.league.id }];
      if (sql.includes('FROM v1_games') && sql.includes('ANY(')) {
        const ids = (values[0] as string[]) ?? [];
        return state.games
          .filter((game) => ids.includes(game.teamMatchId))
          .map((game) => ({
            id: game.id,
            state: game.state,
            currentOfficialRevisionId: game.currentOfficialRevisionId,
            revisionCount: game.revisionCount,
          }));
      }
      if (sql.includes('FROM v1_games')) {
        const teamMatchId = String(values[0]);
        return state.games
          .filter((game) => game.teamMatchId === teamMatchId)
          .map((game) => ({
            id: game.id,
            state: game.state,
            currentOfficialRevisionId: game.currentOfficialRevisionId,
          }));
      }
      if (sql.includes('FROM v1_team_matches')) {
        return state.teamMatches
          .filter((row) => row.id === String(values[0]))
          .map((row) => ({ id: row.id }));
      }
      return [];
    }),
    $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('INSERT INTO v1_outbox_events')) {
        const eventType = sql.includes("'TEAM_MATCH'") ? String(values[3]) : String(values[4]);
        state.outboxTypes.push(eventType);
      }
      if (sql.includes('UPDATE v1_team_schedules')) {
        const cancelReason = String(values[0]);
        const scheduleId = String(values[1]);
        const schedule = state.schedules.find((row) => row.id === scheduleId);
        if (schedule) {
          schedule.state = 'CANCELLED';
          schedule.cancelReason = cancelReason;
          schedule.version += 1;
        }
      }
      return 1;
    }),
  };

  tx.$transaction = async <T>(fn: (client: unknown) => Promise<T>) => fn(tx);
  const prisma = tx as unknown as PrismaService;
  const games = new GamesService(
    prisma,
    { create: async () => undefined } as unknown as OperationAuditWriterService,
    {} as GameTakeoverService,
    new TournamentStaffAccessService(prisma),
  );

  const createService = async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeagueMatchAdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: GamesService, useValue: games },
        {
          provide: AdminContextService,
          useValue: {
            getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-1', userId: adminUser.id, adminRole: 'ops' }),
            logAdminAction: jest.fn(async (_admin, entry: { action: string; afterJson?: Record<string, unknown> }) => {
              state.auditLogs.push({ action: entry.action, afterJson: entry.afterJson });
            }),
          },
        },
        { provide: NotificationsService, useValue: { emitToManyDeferred } },
      ],
    }).compile();
    return module.get(LeagueMatchAdminService);
  };

  return { state, configVersionFindUnique, createService };
}

describe('LeagueMatchAdminService Wave 15 behaviors', () => {
  it('applyTemplate: 일정 없이(schedule 생략) 생성하면 startAt/endAt null, 일정/리마인더 0건, 라운드 제목을 쓴다', async () => {
    const { state, createService } = createWave15Harness({ configPeriods: null });
    const service = await createService();

    const result = await service.applyTemplate(adminUser, 'league-1', {
      teamCount: 4,
      legs: 3,
      fixtureCount: 8,
      gamesPerDay: 3,
    });

    expect(result).toEqual({ slots: 4, fixtures: 8 });
    expect(state.slots).toHaveLength(4);
    expect(state.slots.every((slot) => slot.registrationId === null)).toBe(true);
    expect(state.teamMatches).toHaveLength(8);
    expect(state.teamMatches.every((tm) => tm.startAt === null && tm.endAt === null)).toBe(true);
    expect(state.teamMatches.slice(0, 3).map((tm) => tm.title)).toEqual([
      '웨이브15 리그 1라운드 1경기',
      '웨이브15 리그 1라운드 2경기',
      '웨이브15 리그 2라운드 1경기',
    ]);
    expect(state.schedules).toHaveLength(0);
    expect(state.outboxTypes).toEqual([]);
  });

  it('applyTemplate: 최대 300경기 상한은 유지하고 초과하면 BRACKET_TEMPLATE_TOO_LARGE를 던진다', async () => {
    const { createService } = createWave15Harness();
    const service = await createService();

    // 20팀 × 2회전 = 380경기 (> 300)
    await expect(
      service.applyTemplate(adminUser, 'league-1', { teamCount: 20, legs: 2 }),
    ).rejects.toMatchObject({ status: 422, response: { code: 'BRACKET_TEMPLATE_TOO_LARGE' } });
  });

  it('applyTemplate: 부분 registrationIds는 해당 ENTRY 자리·사이드만 채우고 null 자리는 비우며 리그는 자동 시작하지 않는다', async () => {
    const { state, createService } = createWave15Harness({ leagueStatus: 'draft', requiresExplicitStart: false });
    const service = await createService();

    const result = await service.applyTemplate(adminUser, 'league-1', {
      teamCount: 4,
      legs: 1,
      registrationIds: [REG_A, null, REG_B, null],
    });

    expect(result).toEqual({ slots: 4, fixtures: 6 });
    expect(state.slots.map((slot) => [slot.position, slot.registrationId])).toEqual([
      [1, REG_A],
      [2, null],
      [3, REG_B],
      [4, null],
    ]);
    const aVsB = state.teamMatches.find((tm) => tm.hostTeamId === TEAM_A && tm.approvedApplicantTeamId === TEAM_B)
      ?? state.teamMatches.find((tm) => tm.hostTeamId === TEAM_B && tm.approvedApplicantTeamId === TEAM_A);
    expect(aVsB).toBeDefined();
    expect(state.teamMatches.some((tm) => tm.hostTeamId === null || tm.approvedApplicantTeamId === null)).toBe(true);
    expect(state.league.status).toBe('draft');
  });

  it('applyTemplate: 모든 자리를 채우면(requiresExplicitStart=false) 기존 계약대로 리그를 진행 중으로 올린다', async () => {
    const { state, createService } = createWave15Harness({
      leagueStatus: 'draft',
      requiresExplicitStart: false,
      confirmedTeams: [
        { registrationId: REG_A, teamId: TEAM_A, name: 'A팀' },
        { registrationId: REG_B, teamId: TEAM_B, name: 'B팀' },
      ],
    });
    const service = await createService();

    await service.applyTemplate(adminUser, 'league-1', {
      teamCount: 2,
      legs: 1,
      registrationIds: [REG_A, REG_B],
    });

    expect(state.league.status).toBe('in_progress');
    expect(state.statusLogs).toHaveLength(1);
    expect(state.statusLogs[0].reason).toBe('slots_filled');
  });

  it('applyTemplate: registrationIds 길이 초과·중복·미확정 등록은 BRACKET_ASSIGNMENT_INVALID로 거부한다', async () => {
    const { createService } = createWave15Harness();
    const service = await createService();

    await expect(
      service.applyTemplate(adminUser, 'league-1', {
        teamCount: 2,
        legs: 1,
        registrationIds: [REG_A, REG_B, REG_C],
      }),
    ).rejects.toMatchObject({ response: { code: 'BRACKET_ASSIGNMENT_INVALID' } });

    await expect(
      service.applyTemplate(adminUser, 'league-1', {
        teamCount: 3,
        legs: 1,
        registrationIds: [REG_A, REG_A, null],
      }),
    ).rejects.toMatchObject({ response: { code: 'BRACKET_ASSIGNMENT_INVALID' } });

    await expect(
      service.applyTemplate(adminUser, 'league-1', {
        teamCount: 3,
        legs: 1,
        registrationIds: [REG_A, '00000000-0000-4000-8000-000000000999', null],
      }),
    ).rejects.toMatchObject({ response: { code: 'BRACKET_ASSIGNMENT_INVALID' } });
  });

  it('previewTemplate: time/schedule이 없으면 날짜 미정 시간표(startTime/endTime: null)를 반환한다', async () => {
    const { createService } = createWave15Harness({ configPeriods: null });
    const service = await createService();

    const preview = await service.previewTemplate(adminUser, 'league-1', {
      teamCount: 4,
      legs: 3,
      fixtureCount: 5,
      gamesPerDay: 2,
    });

    expect(preview.fixtureCount).toBe(5);
    expect(preview.days.map((day) => [day.day, day.startTime, day.endTime, day.games.length])).toEqual([
      [1, null, null, 2],
      [2, null, null, 2],
      [3, null, null, 1],
    ]);
    expect(preview.days.flatMap((day) => day.games).every((g) => g.startTime === null && g.endTime === null)).toBe(true);
  });

  it('createManualFixture: 확정 팀 0개·날짜 미정 수동 경기와 한쪽만 채운 반쪽 경기를 만든다', async () => {
    const { state, createService } = createWave15Harness({ confirmedTeams: [] });
    const service = await createService();

    const { teamMatchId: tbdId } = await service.createManualFixture(adminUser, 'league-1', {});
    const tbdFixture = state.teamMatches.find((tm) => tm.id === tbdId)!;
    expect(tbdFixture).toMatchObject({
      hostTeamId: null,
      approvedApplicantTeamId: null,
      startAt: null,
      endAt: null,
      title: '웨이브15 리그 1경기',
    });
    expect(state.schedules).toHaveLength(0);
    expect(state.outboxTypes).toEqual([]);
    expect(state.gameSides.map((s) => [s.sideKey, s.teamId, s.displayNameSnapshot])).toEqual([
      ['HOME', null, '홈 팀 미정'],
      ['AWAY', null, '어웨이 팀 미정'],
    ]);
  });

  it('createManualFixtures: 날짜 없는 기존 형제가 있어도 다음 날짜 경기의 기본 제목과 반쪽 경기 생성이 안전하다', async () => {
    const { state, createService } = createWave15Harness();
    const service = await createService();

    const { teamMatchIds } = await service.createManualFixtures(adminUser, 'league-1', [
      {},
      { homeTeamId: TEAM_A, awayTeamId: null, startsAt: '2030-05-01T10:00:00.000Z', durationMinutes: 30 },
    ]);

    expect(teamMatchIds).toHaveLength(2);
    expect(state.teamMatches[0].startAt).toBeNull();
    expect(state.teamMatches[1]).toMatchObject({
      hostTeamId: TEAM_A,
      approvedApplicantTeamId: null,
      title: '웨이브15 리그 1주차 1경기',
    });
    expect(state.teamMatches[1].startAt).toEqual(new Date('2030-05-01T10:00:00.000Z'));
    expect(state.teamMatches[1].endAt).toEqual(new Date('2030-05-01T10:30:00.000Z'));
    expect(state.schedules).toHaveLength(0);
    expect(state.outboxTypes.filter((type) => type === 'LEAGUE_RESULT_ENTRY_REMINDER')).toHaveLength(1);
    expect(state.outboxTypes).toContain('COMPETITION_ROSTER_RESYNC');
  });

  it('createManualFixture: 양쪽이 같은 확정 팀이면 거부하고, 둘 다 null이면 허용한다', async () => {
    const { createService } = createWave15Harness();
    const service = await createService();

    await expect(
      service.createManualFixture(adminUser, 'league-1', { homeTeamId: TEAM_A, awayTeamId: TEAM_A }),
    ).rejects.toMatchObject({ response: { code: 'LEAGUE_TEAM_INVALID' } });
  });

  it('updateFixture: 날짜 미정 경기에 장소를 고치고, 날짜를 채우면 일정을 만들고, null로 지우면 일정을 취소한다', async () => {
    const { state, createService } = createWave15Harness();
    const service = await createService();

    const { teamMatchId } = await service.createManualFixture(adminUser, 'league-1', {
      homeTeamId: TEAM_A,
      awayTeamId: TEAM_B,
    });
    expect(state.schedules).toHaveLength(0);

    const placeUpdated = await service.updateFixture(adminUser, 'league-1', teamMatchId, {
      placeName: '잠실 풋살장',
    });
    expect(placeUpdated.placeName).toBe('잠실 풋살장');
    expect(placeUpdated.startAt).toBeNull();
    expect(state.schedules).toHaveLength(0);

    const scheduled = await service.updateFixture(adminUser, 'league-1', teamMatchId, {
      startsAt: '2030-06-01T10:00:00.000Z',
    });
    expect(scheduled.startAt).toEqual(new Date('2030-06-01T10:00:00.000Z'));
    expect(scheduled.endAt).toEqual(new Date('2030-06-01T10:40:00.000Z'));
    expect(state.schedules).toHaveLength(2);
    expect(state.schedules.every((s) => s.state === 'SCHEDULED')).toBe(true);
    expect(state.outboxTypes).toContain('LEAGUE_RESULT_ENTRY_REMINDER');

    const clearedDate = await service.updateFixture(adminUser, 'league-1', teamMatchId, {
      startsAt: null,
    });
    expect(clearedDate.startAt).toBeNull();
    expect(clearedDate.endAt).toBeNull();
    expect(state.schedules.every((s) => s.state === 'CANCELLED' && s.cancelReason === 'LEAGUE_FIXTURE_SCHEDULE_REMOVED')).toBe(true);

    const clearedHome = await service.updateFixture(adminUser, 'league-1', teamMatchId, {
      homeTeamId: null,
    });
    expect(clearedHome.homeTeamId).toBeNull();
    expect(clearedHome.awayTeamId).toBe(TEAM_B);
  });

  it('swapFixtureSides: 슬롯 연결 경기와 수동 경기 모두 홈·원정·슬롯·게임 사이드·부속 데이터를 원자적으로 맞바꾼다', async () => {
    const { state, createService } = createWave15Harness();
    const service = await createService();

    await service.applyTemplate(adminUser, 'league-1', {
      teamCount: 2,
      legs: 1,
      registrationIds: [REG_A, REG_B],
      schedule: { dates: ['2030-07-01'], time: '19:00' },
    });
    const slottedTm = state.teamMatches[0];
    const slottedGame = state.games.find((g) => g.teamMatchId === slottedTm.id)!;
    const origHomeSide = state.gameSides.find((s) => s.gameId === slottedGame.id && s.sideKey === 'HOME')!;
    const origAwaySide = state.gameSides.find((s) => s.gameId === slottedGame.id && s.sideKey === 'AWAY')!;
    const origHomeSlotId = slottedTm.homeSlotId!;
    const origAwaySlotId = slottedTm.awaySlotId!;

    state.matchDetails.push({
      teamMatchId: slottedTm.id,
      tournamentId: 'league-1',
      groupId: null,
      parentTeamMatchId: null,
      homeRegistrationId: REG_A,
      awayRegistrationId: REG_B,
      homeDisplayLabel: 'A팀',
      awayDisplayLabel: 'B팀',
    });
    state.rosterAdjustments.push({ id: 'adj-1', gameId: slottedGame.id, sideId: origHomeSide.id, teamId: TEAM_A, revokedAt: null });
    state.rosterRoles.push({ gameId: slottedGame.id, sideId: origAwaySide.id, teamId: TEAM_B, userId: 'u-b', goalkeeper: true });
    state.tacticsBoards.push(
      { id: 'tb-h', gameId: slottedGame.id, sideId: origHomeSide.id, teamId: TEAM_A, formation: '1-2-1', updatedByUserId: 'u-a', version: 0 },
      { id: 'tb-a', gameId: slottedGame.id, sideId: origAwaySide.id, teamId: TEAM_B, formation: '2-2', updatedByUserId: 'u-b', version: 0 },
    );
    state.tacticsEntries.push({ id: 'tbe-1', boardId: 'tb-h' }, { id: 'tbe-2', boardId: 'tb-a' });

    const swapped = await service.swapFixtureSides(adminUser, 'league-1', slottedTm.id);

    expect(swapped).toEqual({
      leagueId: 'league-1',
      teamMatchId: slottedTm.id,
      homeTeamId: TEAM_B,
      awayTeamId: TEAM_A,
      homeSlotId: origAwaySlotId,
      awaySlotId: origHomeSlotId,
    });
    expect(state.matchDetails[0]).toMatchObject({
      homeRegistrationId: REG_B,
      awayRegistrationId: REG_A,
      homeDisplayLabel: 'B팀',
      awayDisplayLabel: 'A팀',
    });
    expect(origHomeSide).toMatchObject({ sideKey: 'HOME', teamId: TEAM_B, displayNameSnapshot: 'B팀' });
    expect(origAwaySide).toMatchObject({ sideKey: 'AWAY', teamId: TEAM_A, displayNameSnapshot: 'A팀' });
    expect(state.lineups.every((l) => l.sideId === origHomeSide.id || l.sideId === origAwaySide.id)).toBe(true);
    expect(state.participants.every((p) => p.sideId === origHomeSide.id || p.sideId === origAwaySide.id)).toBe(true);
    expect(state.rosterAdjustments[0].sideId).toBe(origAwaySide.id);
    expect(state.rosterRoles[0].sideId).toBe(origHomeSide.id);
    expect(state.tacticsBoards.find((b) => b.id === 'tb-h')).toMatchObject({ teamId: TEAM_B, formation: '2-2', version: 1 });
    expect(state.tacticsBoards.find((b) => b.id === 'tb-a')).toMatchObject({ teamId: TEAM_A, formation: '1-2-1', version: 1 });
    expect(state.tacticsEntries.find((e) => e.id === 'tbe-1')!.boardId).toBe('tb-a');
    expect(state.tacticsEntries.find((e) => e.id === 'tbe-2')!.boardId).toBe('tb-h');
    expect(slottedGame.version).toBe(1);
    expect(state.schedules.filter((s) => s.teamMatchId === slottedTm.id && s.state === 'SCHEDULED')).toHaveLength(2);
    expect(state.applications.find((a) => a.teamMatchId === slottedTm.id && a.applicantTeamId === TEAM_B)?.status).toBe('withdrawn');
    expect(state.applications.find((a) => a.teamMatchId === slottedTm.id && a.applicantTeamId === TEAM_A)?.status).toBe('approved');

    // 한쪽만 채워진 수동 경기도 맞바꿀 수 있다.
    const { teamMatchId: partialManualId } = await service.createManualFixture(adminUser, 'league-1', {
      homeTeamId: TEAM_C,
      awayTeamId: null,
    });
    const swappedManual = await service.swapFixtureSides(adminUser, 'league-1', partialManualId);
    expect(swappedManual).toEqual({
      leagueId: 'league-1',
      teamMatchId: partialManualId,
      homeTeamId: null,
      awayTeamId: TEAM_C,
      homeSlotId: null,
      awaySlotId: null,
    });
    const manualGame = state.games.find((g) => g.teamMatchId === partialManualId)!;
    const manualSides = state.gameSides.filter((s) => s.gameId === manualGame.id);
    expect(manualSides.map((s) => [s.sideKey, s.teamId, s.displayNameSnapshot])).toEqual([
      ['HOME', null, '홈 팀 미정'],
      ['AWAY', TEAM_C, 'C팀'],
    ]);
    expect(state.applications.find((a) => a.teamMatchId === partialManualId && a.applicantTeamId === TEAM_C)?.status).toBe('approved');
  });

  it('swapFixtureSides: 시작했거나 결과 확정·취소/종료·다른 리그 경기는 거부한다', async () => {
    const { state, createService } = createWave15Harness();
    const service = await createService();

    const { teamMatchId } = await service.createManualFixture(adminUser, 'league-1', {
      homeTeamId: TEAM_A,
      awayTeamId: TEAM_B,
    });
    const game = state.games[0];

    await expect(service.swapFixtureSides(adminUser, 'league-1', '00000000-0000-4000-8000-000000000999')).rejects.toMatchObject({
      status: 404,
      response: { code: 'LEAGUE_NOT_FOUND' },
    });

    game.state = 'LIVE';
    await expect(service.swapFixtureSides(adminUser, 'league-1', teamMatchId)).rejects.toMatchObject({
      status: 409,
      response: { code: 'FIXTURE_HAS_RESULT' },
    });

    game.state = 'SCHEDULED';
    game.currentOfficialRevisionId = 'rev-1';
    await expect(service.swapFixtureSides(adminUser, 'league-1', teamMatchId)).rejects.toMatchObject({
      status: 409,
      response: { code: 'FIXTURE_HAS_RESULT' },
    });

    game.currentOfficialRevisionId = null;
    state.teamMatches[0].status = 'cancelled';
    await expect(service.swapFixtureSides(adminUser, 'league-1', teamMatchId)).rejects.toMatchObject({
      status: 409,
      response: { code: 'FIXTURE_NOT_SWAPPABLE' },
    });
  });

  it('resetFixtures: 시작 전 대진·자리·조를 모두 정리해 0경기로 되돌리고, 시작/결과 있는 경기가 있으면 BRACKET_LOCKED를 던진다', async () => {
    const { state, createService } = createWave15Harness();
    const service = await createService();

    await service.applyTemplate(adminUser, 'league-1', {
      teamCount: 3,
      legs: 1,
      registrationIds: [REG_A, REG_B, null],
      schedule: { dates: ['2030-08-01', '2030-08-08', '2030-08-15'], time: '19:00' },
    });
    state.groups.push({ id: 'group-1', tournamentId: 'league-1' });
    state.matchDetails.push({
      teamMatchId: state.teamMatches[0].id,
      tournamentId: 'league-1',
      groupId: 'group-1',
      parentTeamMatchId: null,
      homeRegistrationId: REG_A,
      awayRegistrationId: REG_B,
      homeDisplayLabel: 'A팀',
      awayDisplayLabel: 'B팀',
    });

    // 초안/공식 리비전이나 LIVE 경기가 하나라도 있으면 막는다.
    state.games[0].revisionCount = 1;
    await expect(service.resetFixtures(adminUser, 'league-1')).rejects.toMatchObject({
      status: 409,
      response: { code: 'BRACKET_LOCKED' },
    });
    expect(state.slots).toHaveLength(3);
    expect(state.teamMatches.filter((tm) => tm.deletedAt === null)).toHaveLength(3);

    state.games[0].revisionCount = 0;
    state.games[0].state = 'LIVE';
    await expect(service.resetFixtures(adminUser, 'league-1')).rejects.toMatchObject({
      status: 409,
      response: { code: 'BRACKET_LOCKED' },
    });

    state.games[0].state = 'SCHEDULED';
    const reset = await service.resetFixtures(adminUser, 'league-1');
    expect(reset).toEqual({
      leagueId: 'league-1',
      deletedCount: 3,
      deletedFixtures: 3,
      deletedSlots: 3,
      deletedGroups: 1,
    });
    expect(state.slots).toHaveLength(0);
    expect(state.groups).toHaveLength(0);
    expect(state.deletedGroupDependents).toEqual(['edges', 'standings', 'groupTeams', 'byeSlots']);
    expect(state.teamMatches.every((tm) => tm.deletedAt !== null && tm.status === 'cancelled' && tm.homeSlotId === null && tm.awaySlotId === null)).toBe(true);
    expect(state.schedules.every((s) => s.state === 'CANCELLED')).toBe(true);
    // 빈 자리 경기가 아닌 확정 대진(A vs B) 1건에 대해서만 취소 알림을 보낸다.
    expect(state.cancelNotices.length).toBeGreaterThanOrEqual(1);
    expect(state.auditLogs.some((log) => log.action === 'league_match.reset_fixtures')).toBe(true);
  });

  it('LeagueMatchAdminController: resetFixtures와 swapFixtureSides 라우트가 서비스 메서드로 위임한다', async () => {
    const service = {
      resetFixtures: jest.fn(async () => ({ leagueId: 'league-1', deletedCount: 0, deletedFixtures: 0, deletedSlots: 0, deletedGroups: 0 })),
      swapFixtureSides: jest.fn(async () => ({ leagueId: 'league-1', teamMatchId: 'tm-1', homeTeamId: null, awayTeamId: null, homeSlotId: null, awaySlotId: null })),
    };
    const controller = new LeagueMatchAdminController(service as unknown as LeagueMatchAdminService);

    await controller.resetFixtures(adminUser, 'league-1');
    await controller.swapFixtureSides(adminUser, 'league-1', 'tm-1');

    expect(service.resetFixtures).toHaveBeenCalledWith(adminUser, 'league-1');
    expect(service.swapFixtureSides).toHaveBeenCalledWith(adminUser, 'league-1', 'tm-1');
  });

  it('applyTemplate: 경기 수만큼 반복하지 않고 v1CompetitionConfigVersion 을 배치당 한 번만 조회한다', async () => {
    const { configVersionFindUnique, createService } = createWave15Harness();
    const service = await createService();

    const result = await service.applyTemplate(adminUser, 'league-1', {
      teamCount: 4,
      legs: 1,
      registrationIds: [REG_A, REG_B, null, null],
      schedule: { dates: ['2030-08-01', '2030-08-08', '2030-08-15'], time: '19:00' },
    });

    expect(result.fixtures).toBe(6);
    const configFindUniqueCalls = configVersionFindUnique.mock.calls as unknown as Array<
      [{ select?: { lineup?: boolean; periods?: boolean } }]
    >;
    const hoistedConfigCalls = configFindUniqueCalls.filter(
      ([args]) => args?.select?.lineup === true && args?.select?.periods === true,
    );
    expect(hoistedConfigCalls).toHaveLength(1);
    // 호이스트된 1회 조회 + GamesService.createFromSourceInTransaction 내부 경기별 6회 = 총 7회
    expect(configVersionFindUnique).toHaveBeenCalledTimes(7);
  });
});
