/**
 * tournament-bracket.service.spec.ts
 *
 * Contract tests for Cluster B — admin bracket operations:
 *   - Admin role gates (non-admin 403, support 403)
 *   - createGroup: tournament-not-found, happy path + audit log
 *   - createGroupTeam: group not found, registration not found, not confirmed, duplicate, happy path
 *   - createFixture: tournament not found, group mismatch, same-team guard (AGF-3), happy path
 *   - recordResult: fixture not found, unassigned teams (AGF-1), hasPenalty guards (AGF-2),
 *       knockout draw guard (AGF-4), happy path upsert + status→completed
 *   - recalculateStandings: 승점/골득실 집계 + position 정렬 검증 + deterministic tie-break (TB-4)
 *   - getBracket: 전체 구조 반환 검증
 *
 * 관찰 가능한 동작(반환 형태 또는 throw 종류)만 검증한다. Mock 자체를 검증하지 않는다.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AdminContextService } from '../common/admin-context.service';
import { TournamentBracketService, withScorerRealNames } from './tournament-bracket.service';
import { GamesService } from '../games/games.service';
import { NotificationsService } from '../notifications/notifications.service';
import * as scheduleNotice from './fixture-schedule-notice';
import { toldTeams } from '../../test/helpers/fixture-schedule-store';
import { FOOTBALL_V1_CONFIG } from './competition-config/competition-config';
import { kindAwareFindFirst } from '../../test/helpers/kind-aware-find-first';
import { competitionFieldDelegate } from '../../test/helpers/competition-field-delegate';
import { assignSlotInTx } from './slots/tournament-slot.service';
import { assertSidesNotSlotLinked, assignTournamentFixtureSideInTx, type GroupEnrollment, createEmptyTournamentFixtureInTx, createGroupInTx, softDeleteTournamentFixtureInTx } from './tournament-bracket-tx';

// ─── fixtures ────────────────────────────────────────────────────────────────

const ownerUser = {
  id: 'owner-user-id',
  email: 'owner@test.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const supportUser = {
  id: 'support-user-id',
  email: 'support@test.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const nonAdminUser = {
  id: 'plain-user-id',
  email: 'user@test.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const ownerAdmin = {
  id: 'owner-admin-id',
  userId: 'owner-user-id',
  adminRole: 'owner' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};
const supportAdmin = {
  id: 'support-admin-id',
  userId: 'support-user-id',
  adminRole: 'support' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};

function tournamentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tournament-1',
    sportId: 'sport-1',
    title: '테스트 대회',
    status: 'in_progress',
    format: 'group_knockout',
    kind: 'regular_tournament' as const,
    registrationDeadlineAt: null,
    scheduledAt: null,
    venue: null,
    teamCount: 8,
    minPlayers: 6,
    maxPlayers: 10,
    entryFee: 0,
    competitionConfigVersionId: '11111111-1111-4111-8111-111111111111',
    competitionConfig: FOOTBALL_V1_CONFIG,
    deletedAt: null,
    createdAt: new Date('2026-06-14T00:00:00Z'),
    updatedAt: new Date('2026-06-14T00:00:00Z'),
    ...overrides,
  };
}

function groupRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'group-1',
    tournamentId: 'tournament-1',
    name: 'A조',
    phase: 'group',
    bracketTrack: 'overall',
    sortOrder: 0,
    advanceCount: null,
    createdAt: new Date('2026-06-14T00:00:00Z'),
    updatedAt: new Date('2026-06-14T00:00:00Z'),
    ...overrides,
  };
}

function registrationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'reg-1',
    tournamentId: 'tournament-1',
    teamId: 'team-1',
    appliedByUserId: 'manager-user',
    status: 'confirmed',
    ...overrides,
  };
}

function fixtureRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fixture-1',
    tournamentId: 'tournament-1',
    tournament: tournamentRow({ status: 'closed' }),
    groupId: 'group-1',
    round: 'group_a',
    fixtureNumber: 1,
    legNumber: 1,
    parentFixtureId: null,
    homeRegistrationId: 'reg-1',
    awayRegistrationId: 'reg-2',
    videos: [],
    scheduledAt: null,
    venue: null,
    status: 'scheduled',
    competitionConfigVersionId: '11111111-1111-4111-8111-111111111111',
    createdAt: new Date('2026-06-14T00:00:00Z'),
    updatedAt: new Date('2026-06-14T00:00:00Z'),
    ...overrides,
  };
}

/** updateTournamentMatchInTx 의 raw 조회 순서: 자기 경기 잠금 → 대진 상세 잠금 → 팀 매치 잠금. */
function queueFixtureUpdateRaw(queryRaw: jest.Mock, gameRow: Record<string, unknown>, teamMatchRow: Record<string, unknown>) {
  queryRaw
    .mockResolvedValueOnce([gameRow])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([teamMatchRow]);
}

function canonicalDetailsRow(overrides: Record<string, unknown> = {}) {
  return {
    tournament: tournamentRow({ status: "closed" }),
    teamMatchId: 'fixture-1',
    tournamentId: 'tournament-1',
    groupId: 'group-1',
    round: 'group_a',
    fixtureNumber: 1,
    legNumber: 1,
    parentTeamMatchId: null,
    homeRegistrationId: 'reg-1',
    awayRegistrationId: 'reg-2',
    teamMatch: {
      id: 'fixture-1',
      tournamentId: 'tournament-1',
      deletedAt: null,
      title: '테스트 경기',
      hostTeamId: 'team-old',
      approvedApplicantTeamId: 'team-away',
      startAt: null,
      endAt: null,
      placeName: null,
      status: 'matched',
      homeSlotId: null,
      awaySlotId: null,
      createdAt: new Date('2026-06-14T00:00:00Z'),
      updatedAt: new Date('2026-06-14T00:00:00Z'),
      _count: { operationAudits: 0 },
      game: {
        id: 'game-1',
        state: 'SCHEDULED',
        sourceType: 'TEAM_MATCH',
        teamMatchId: 'fixture-1',
        currentOfficialRevisionId: null,
        currentOfficialRevision: null,
        version: 3,
        _count: { events: 0 },
        resultRevisions: [],
        sides: [
          { id: 'side-home', sideKey: 'HOME', teamId: 'team-old' },
          { id: 'side-away', sideKey: 'AWAY', teamId: 'team-away' },
        ],
      },
    },
    ...overrides,
  };
}

function canonicalBracketRow(overrides: Record<string, unknown> = {}) {
  const base = canonicalDetailsRow();
  return {
    ...base,
    createdAt: new Date('2026-06-14T00:00:00Z'),
    updatedAt: new Date('2026-06-14T00:00:00Z'),
    homeRegistration: { team: { name: '서울 FC' } },
    awayRegistration: { team: { name: '부산 SC' } },
    teamMatch: {
      ...base.teamMatch,
      videos: [],
      game: {
        ...base.teamMatch.game,
        participants: [],
        events: [],
        currentOfficialRevision: null,
      },
    },
    ...overrides,
  };
}

/**
 * `deleteFixture()` 가 실제로 select 하는 모양. 기본값은 "아무것도 매달려 있지 않은 대진"이라
 * 지울 수 있고, 테스트마다 막는 요소만 덮어쓴다. `_count` 를 빼면 삭제 가드가 스펙에서만
 * 통하는 거짓이 된다.
 */
function deletableFixtureRow(overrides: Record<string, unknown> = {}) {
  return {
    round: 'group_a',
    fixtureNumber: 1,
    legNumber: 1,
    game: null,
    result: null,
    _count: { operationAudits: 0, staffScopes: 0 },
    ...overrides,
  };
}

// R3 §4-3단계: canonical Game official revision 경로
// (V1Game.currentOfficialRevision)에서 결과를 읽는다 -- fixture.game 모양을 흉내낸다.
function gameOfficialResultRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'game-1',
    sourceType: 'TEAM_MATCH',
    teamMatchId: 'fixture-1',
    version: 3,
    _count: { events: 0 },
    resultRevisions: [],
    sides: [
      { id: 'side-home', sideKey: 'HOME' },
      { id: 'side-away', sideKey: 'AWAY' },
    ],
    participants: [],
    events: [],
    currentOfficialRevision: {
      id: 'revision-1',
      state: 'OFFICIAL',
      score: { home: 2, away: 1 },
      officialAt: new Date('2026-06-14T00:00:00Z'),
      createdAt: new Date('2026-06-14T00:00:00Z'),
      updatedAt: new Date('2026-06-14T00:00:00Z'),
    },
    ...overrides,
  };
}

function canonicalStandingsDetail(
  game: ReturnType<typeof gameOfficialResultRow>,
  homeRegistrationId = 'reg-1',
  awayRegistrationId = 'reg-2',
) {
  return {
    groupId: 'group-1',
    homeRegistrationId,
    awayRegistrationId,
    teamMatch: {
      id: 'fixture-1',
      tournamentId: 'tournament-1',
      deletedAt: null,
      leagueId: null,
      status: 'completed',
      game,
    },
  };
}

jest.mock('./slots/tournament-slot.service', () => ({
  ...jest.requireActual('./slots/tournament-slot.service'),
  assignSlotInTx: jest.fn(),
}));
const mockAssignSlotInTx = assignSlotInTx as jest.Mock;

// ─── test suite ───────────────────────────────────────────────────────────────

describe('TournamentBracketService', () => {
  let service: TournamentBracketService;
  let prisma: {
    v1TournamentField: ReturnType<typeof competitionFieldDelegate>;
    v1AdminUser: { findUnique: jest.Mock };

    v1TournamentStaffAssignment: { findFirst: jest.Mock };
    v1Tournament: { findFirst: jest.Mock; update: jest.Mock };
    v1TournamentSlot: { findMany: jest.Mock; findFirst: jest.Mock };
    v1TournamentGroup: { findFirst: jest.Mock; create: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock; delete: jest.Mock };
    v1TournamentByeSlot: { findMany: jest.Mock; findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; count: jest.Mock; create: jest.Mock; update: jest.Mock; delete: jest.Mock };
    v1TournamentGroupTeam: { delete: jest.Mock; findUnique: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
    v1TournamentStagePeriodSetting: { findUnique: jest.Mock };
    v1TournamentMatchDetails: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; count: jest.Mock; aggregate: jest.Mock; create: jest.Mock; update: jest.Mock };
    v1TeamMatch: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
    v1TournamentMatchAdvancementEdge: { findMany: jest.Mock; deleteMany: jest.Mock; create: jest.Mock };
    v1TeamSchedule: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock; create: jest.Mock; updateMany: jest.Mock };
    v1TournamentRegistration: { findFirst: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock };
    v1GameResultRevision: { findUnique: jest.Mock; findFirst: jest.Mock };
    v1IdempotencyRecord: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; upsert: jest.Mock };
    v1Game: { update: jest.Mock; findMany: jest.Mock };
    v1GameVisibilityPolicy: { update: jest.Mock };
    v1GameParticipant: { findMany: jest.Mock; updateMany: jest.Mock };
    v1GameEvent: { findMany: jest.Mock; updateMany: jest.Mock };
    v1GameLineup: { findFirst: jest.Mock; updateMany: jest.Mock; create: jest.Mock };
    v1GameSide: { findMany: jest.Mock; update: jest.Mock };
    v1GameRosterAdjustment: { findMany: jest.Mock; updateMany: jest.Mock };
    v1GameRosterRole: { findMany: jest.Mock };
    v1TeamTacticsBoard: { findMany: jest.Mock; deleteMany: jest.Mock };
    v1TournamentPlayer: { findMany: jest.Mock };
    v1TournamentStanding: { deleteMany: jest.Mock; createMany: jest.Mock; upsert: jest.Mock; findMany: jest.Mock; count: jest.Mock };
    v1User: { findMany: jest.Mock };
    v1TournamentOverallStanding: { createMany: jest.Mock; deleteMany: jest.Mock };
    v1AdminActionLog: { create: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    $executeRawUnsafe: jest.Mock;
    $queryRaw: jest.Mock;
  };
  let games: { createFromSourceInTransaction: jest.Mock };
  // Only the delivery edge is replaced: the before/after capture the service performs stays real.
  let notice: jest.SpiedFunction<typeof scheduleNotice.notifyFixtureSchedule>;

  beforeEach(async () => {
    notice = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined);
    prisma = {
      v1TournamentField: competitionFieldDelegate(),
      v1AdminUser: { findUnique: jest.fn() },

      v1TournamentStaffAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      v1Tournament: { findFirst: jest.fn().mockResolvedValue(tournamentRow({ status: 'closed' })), update: jest.fn() },
      v1TournamentSlot: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      v1TournamentGroup: { findFirst: jest.fn(), create: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
      v1TournamentByeSlot: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), findUniqueOrThrow: jest.fn(), count: jest.fn().mockResolvedValue(0), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
      v1TournamentGroupTeam: { delete: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({ id: 'group-team-auto', groupId: 'group-1', registrationId: 'reg-1', isBye: false, sortOrder: 0, createdAt: new Date('2026-06-14T00:00:00Z') }), update: jest.fn() },
      v1TournamentStagePeriodSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      v1TournamentMatchDetails: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn().mockImplementation(async () => canonicalDetailsRow()),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _max: { fixtureNumber: null } }),
        create: jest.fn().mockResolvedValue({ teamMatchId: 'fixture-1' }),
        update: jest.fn(),
      },
      v1TeamMatch: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'fixture-1',
          tournamentId: 'tournament-1',
          hostTeamId: null,
          approvedApplicantTeamId: null,
          startAt: null,
          placeName: null,
          status: 'matched',
          createdAt: new Date('2026-06-14T00:00:00Z'),
          updatedAt: new Date('2026-06-14T00:00:00Z'),
        }),
        create: jest.fn().mockResolvedValue({ id: 'fixture-1' }),
        update: jest.fn(),
      },
      v1TournamentMatchAdvancementEdge: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }), create: jest.fn().mockResolvedValue({ id: 'edge-1' }) },
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), update: jest.fn(), create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentRegistration: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
      },
      v1GameResultRevision: { findUnique: jest.fn().mockResolvedValue({ state: 'VOID' }), findFirst: jest.fn().mockResolvedValue(null) },
      v1IdempotencyRecord: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({}), upsert: jest.fn().mockResolvedValue({}) },
      v1GameVisibilityPolicy: { update: jest.fn().mockResolvedValue({}) },
      v1GameParticipant: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1GameEvent: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1Game: { update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
      v1GameLineup: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
      },
      v1GameSide: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
      v1GameRosterAdjustment: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1GameRosterRole: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamTacticsBoard: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentPlayer: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentStanding: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }), createMany: jest.fn().mockResolvedValue({ count: 0 }), upsert: jest.fn(), findMany: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      v1User: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentOverallStanding: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      $transaction: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
      // 명단 등번호는 raw 로 읽는다(생성된 클라이언트에 컬럼이 아직 없다).
      // 기본은 빈 배열 — "아무도 번호를 안 달았다".
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    games = { createFromSourceInTransaction: jest.fn().mockResolvedValue({ gameId: 'game-1' }) };

    const p = prisma;
    (prisma.$transaction as jest.Mock).mockImplementation(
      (cb: (tx: typeof p) => Promise<unknown>) => cb(p),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TournamentBracketService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: GamesService, useValue: games },
        { provide: NotificationsService, useValue: { emitToManyDeferred: jest.fn() } },
      ],
    }).compile();

    service = module.get(TournamentBracketService);
  });

  it('display labels on an official fixture never rewrite teams, results or edges', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const row = canonicalDetailsRow();
    row.teamMatch.game.state = 'ENDED';
    row.teamMatch.game.currentOfficialRevision = { state: 'OFFICIAL' } as never;
    const detail = { ...row, homeDisplayLabel: null, awayDisplayLabel: null, teamMatch: { ...row.teamMatch, homeSlot: null, awaySlot: null } };
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(detail);
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(detail);
    const result = await service.updateFixture(ownerUser, 'fixture-1', { displayTitle: '개막전', homeDisplayLabel: '준결승 A 승자' });
    expect(result).toMatchObject({ id: 'fixture-1', displayTitle: '개막전', homeDisplayLabel: '준결승 A 승자', startedTeamChange: null });
    expect(prisma.v1TournamentMatchDetails.update).toHaveBeenCalledWith({ where: { teamMatchId: 'fixture-1' }, data: { homeDisplayLabel: '준결승 A 승자' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    expect(prisma.v1Game.update).not.toHaveBeenCalled();
    expect(prisma.v1GameSide.update).not.toHaveBeenCalled();
  });
  it.each([supportUser, nonAdminUser])('display-label mutation obeys the existing write gate for $id', async user => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(user.id === supportUser.id ? supportAdmin : null);
    await expect(service.updateFixture(user, 'fixture-1', { homeDisplayLabel: '수정' })).rejects.toThrow(ForbiddenException);
    expect(prisma.v1TournamentMatchDetails.update).not.toHaveBeenCalled();
  });
  afterEach(() => {
    jest.clearAllMocks();
    notice.mockRestore();
  });

  // ─── admin role gates ──────────────────────────────────────────────────────

  it('createGroup: non-admin → 403 PERMISSION_DENIED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(
      service.createGroup(nonAdminUser, 'tournament-1', { name: 'A조' }),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.v1TournamentGroup.create).not.toHaveBeenCalled();
  });

  it('createGroup: support admin cannot mutate → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdmin);
    await expect(
      service.createGroup(supportUser, 'tournament-1', { name: 'A조' }),
    ).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
  });

  it('recordResult: non-admin → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(
      service.recordResult(nonAdminUser, 'fixture-1', { homeScore: 1, awayScore: 0 }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('updateBracketSources: support admin cannot mutate → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdmin);
    await expect(service.updateBracketSources(supportUser, 'fixture-1', { homeSourceFixtureId: null }))
      .rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
  });

  it('updateBracketSources: Wave 15 DAG 는 다른 bracketTrack·단계를 넘어 LOSER 5·6위전을 연결하고 순환 연결(BRACKET_SOURCE_CYCLE)은 막는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'knockout', status: 'closed' }));

    // 1. 8강(quarter) 패자 2명을 5·6위전(round12/other track)에 LOSER 로 연결 허용
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValueOnce({ tournamentId: 'tournament-1' });
    prisma.v1TournamentMatchAdvancementEdge.findMany
      .mockResolvedValueOnce([{ id: 'e-semi', sourceTeamMatchId: 'qf-1', sourceOutcome: 'WINNER', targetTeamMatchId: 'sf-1', targetSide: 'HOME' }]);
    prisma.v1TournamentMatchDetails.findMany
      .mockResolvedValueOnce([
        { teamMatchId: 'f56', group: { phase: 'quarter', bracketTrack: 'lower' } },
        { teamMatchId: 'qf-1', group: { phase: 'quarter', bracketTrack: 'overall' } },
        { teamMatchId: 'qf-2', group: { phase: 'quarter', bracketTrack: 'overall' } },
      ])
      .mockResolvedValueOnce([
        { teamMatchId: 'f56', legNumber: 1, parentTeamMatchId: null, homeRegistrationId: null, awayRegistrationId: null, group: { phase: 'quarter' }, teamMatch: { status: 'matched', game: { state: 'SCHEDULED', currentOfficialRevisionId: null } } },
        { teamMatchId: 'qf-1', legNumber: 1, parentTeamMatchId: null, homeRegistrationId: 'r1', awayRegistrationId: 'r2', group: { phase: 'quarter' }, teamMatch: { status: 'matched', game: { state: 'SCHEDULED', currentOfficialRevisionId: null } } },
        { teamMatchId: 'qf-2', legNumber: 1, parentTeamMatchId: null, homeRegistrationId: 'r3', awayRegistrationId: 'r4', group: { phase: 'quarter' }, teamMatch: { status: 'matched', game: { state: 'SCHEDULED', currentOfficialRevisionId: null } } },
      ]);
    (prisma as unknown as { v1TournamentMatchAdvancementEdge: { findFirst?: jest.Mock } }).v1TournamentMatchAdvancementEdge = {
      ...prisma.v1TournamentMatchAdvancementEdge,
      findFirst: jest.fn().mockResolvedValue(null),
    } as never;

    const linked = await service.updateBracketSources(ownerUser, 'f56', {
      homeSourceFixtureId: 'qf-1',
      homeSourceOutcome: 'LOSER',
      awaySourceFixtureId: 'qf-2',
      awaySourceOutcome: 'LOSER',
    });
    expect(linked.bracketSources).toEqual([
      { fixtureId: 'qf-1', side: 'HOME', outcome: 'LOSER' },
      { fixtureId: 'qf-2', side: 'AWAY', outcome: 'LOSER' },
    ]);

    // 2. 순환 연결(qf-1 -> sf-1 -> final, 그런데 qf-1 원천으로 final 지정) -> BRACKET_SOURCE_CYCLE
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValueOnce({ tournamentId: 'tournament-1' });
    prisma.v1TournamentMatchAdvancementEdge.findMany.mockResolvedValueOnce([
      { id: 'e1', sourceTeamMatchId: 'qf-1', sourceOutcome: 'WINNER', targetTeamMatchId: 'sf-1', targetSide: 'HOME' },
      { id: 'e2', sourceTeamMatchId: 'sf-1', sourceOutcome: 'WINNER', targetTeamMatchId: 'final-1', targetSide: 'HOME' },
    ]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValueOnce([
      { teamMatchId: 'final-1', group: { phase: 'final', bracketTrack: 'overall' } },
      { teamMatchId: 'qf-1', group: { phase: 'quarter', bracketTrack: 'overall' } },
    ]);

    await expect(service.updateBracketSources(ownerUser, 'qf-1', { homeSourceFixtureId: 'final-1', homeSourceOutcome: 'WINNER' }))
      .rejects.toMatchObject({ response: { code: 'BRACKET_SOURCE_CYCLE' } });
    expect(prisma.v1TournamentMatchAdvancementEdge.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('swapFixtureSides: 시작 전 경기의 홈·원정 팀·라벨·슬롯·진출선·게임 사이드를 원자적으로 맞바꾸고 시작된 경기는 409 로 막는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue({ tournamentId: 'tournament-1' });
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'knockout', status: 'open', sixTeamBracket: null }));

    const row = canonicalBracketRow({
      homeRegistrationId: 'reg-home',
      awayRegistrationId: 'reg-away',
      homeDisplayLabel: '홈시드 1',
      awayDisplayLabel: '원정시드 2',
      group: { phase: 'quarter' },
      teamMatch: {
        ...canonicalBracketRow().teamMatch,
        status: 'matched',
        deletedAt: null,
        hostTeamId: 'team-home',
        approvedApplicantTeamId: 'team-away',
        homeSlotId: 'slot-home',
        awaySlotId: 'slot-away',
        homeSlot: { kind: 'ENTRY', byeSortOrder: null, group: { phase: 'quarter' } },
        awaySlot: { kind: 'ENTRY', byeSortOrder: null, group: { phase: 'quarter' } },
        game: {
          id: 'game-1',
          sourceType: 'TEAM_MATCH',
          teamMatchId: 'fixture-1',
          state: 'SCHEDULED',
          currentOfficialRevisionId: null,
          _count: { events: 2 },
          sides: [
            { id: 'side-home', sideKey: 'HOME', teamId: 'team-home', displayNameSnapshot: '서울 FC' },
            { id: 'side-away', sideKey: 'AWAY', teamId: 'team-away', displayNameSnapshot: '부산 SC' },
          ],
        },
      },
    });
    const swappedRow = canonicalBracketRow({
      homeRegistrationId: 'reg-away',
      awayRegistrationId: 'reg-home',
      homeDisplayLabel: '원정시드 2',
      awayDisplayLabel: '홈시드 1',
      homeRegistration: { team: { name: '부산 SC' } },
      awayRegistration: { team: { name: '서울 FC' } },
      advancementTargets: [{ sourceTeamMatchId: 'src-1', sourceOutcome: 'WINNER', targetSide: 'AWAY' }],
      teamMatch: {
        ...row.teamMatch,
        homeSlotId: 'slot-away',
        awaySlotId: 'slot-home',
        homeSlot: { kind: 'ENTRY', byeSortOrder: null, displayLabel: null },
        awaySlot: { kind: 'ENTRY', byeSortOrder: null, displayLabel: null },
        videos: [],
        game: {
          ...row.teamMatch.game,
          version: 4,
          participants: [],
          events: [],
          resultRevisions: [],
          currentOfficialRevision: null,
        },
      },
    });
    prisma.v1GameSide.findMany.mockResolvedValue(row.teamMatch.game.sides);
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(row);
    prisma.v1TournamentMatchAdvancementEdge.findMany.mockResolvedValueOnce([
      { id: 'edge-in', tournamentId: 'tournament-1', sourceTeamMatchId: 'src-1', sourceOutcome: 'WINNER', targetTeamMatchId: 'fixture-1', targetSide: 'HOME' },
    ]);
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValueOnce(swappedRow);

    // 「경기 시작 취소」로 되돌린 골만 남은 경기는 바꿀 수 있다.
    prisma.v1GameEvent.findMany.mockResolvedValue([
      { id: 'goal', gameId: 'game-1', type: 'GOAL', reversesEventId: null },
      { id: 'undo', gameId: 'game-1', type: 'CORRECTION', reversesEventId: 'goal' },
    ]);

    const res = await service.swapFixtureSides(ownerUser, 'fixture-1');
    expect(prisma.v1TournamentMatchDetails.update).toHaveBeenCalledWith({
      where: { teamMatchId: 'fixture-1' },
      data: { homeRegistrationId: 'reg-away', awayRegistrationId: 'reg-home', homeDisplayLabel: '원정시드 2', awayDisplayLabel: '홈시드 1' },
    });
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith({
      where: { id: 'fixture-1' },
      data: { hostTeamId: 'team-away', approvedApplicantTeamId: 'team-home', homeSlotId: 'slot-away', awaySlotId: 'slot-home' },
    });
    expect(prisma.v1TournamentMatchAdvancementEdge.create).toHaveBeenCalledWith({
      data: { tournamentId: 'tournament-1', sourceTeamMatchId: 'src-1', sourceOutcome: 'WINNER', targetTeamMatchId: 'fixture-1', targetSide: 'AWAY' },
    });
    expect(prisma.v1GameSide.update).toHaveBeenCalledWith({
      where: { id: 'side-home' },
      data: { teamId: 'team-away', displayNameSnapshot: '부산 SC' },
    });
    expect(prisma.v1GameSide.update).toHaveBeenCalledWith({
      where: { id: 'side-away' },
      data: { teamId: 'team-home', displayNameSnapshot: '서울 FC' },
    });
    // 「경기 시작 취소」로 남은 기록도 팀을 따라 옮긴다 — 임시 키를 거쳐 홈 ↔ 원정.
    const eventMoves = prisma.v1GameEvent.updateMany.mock.calls.map(([args]) => [args.where.sideId, args.data.sideId]);
    const tempSideId = eventMoves[0][1];
    expect(eventMoves).toEqual([['side-home', tempSideId], ['side-away', 'side-home'], [tempSideId, 'side-away']]);
    expect(res).toMatchObject({ homeRegistrationId: 'reg-away', awayRegistrationId: 'reg-home', homeSlotId: 'slot-away', awaySlotId: 'slot-home' });

    // 되돌리지 않은 골이 하나라도 있으면 막는다.
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(row);
    prisma.v1GameEvent.findMany.mockResolvedValueOnce([{ id: 'goal', gameId: 'game-1', type: 'GOAL', reversesEventId: null }]);
    await expect(service.swapFixtureSides(ownerUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'FIXTURE_ALREADY_STARTED' } });

    // 진행 중(LIVE) 경기는 FIXTURE_ALREADY_STARTED 로 차단
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce({
      ...row,
      teamMatch: { ...row.teamMatch, game: { ...row.teamMatch.game, state: 'LIVE' } },
    });
    await expect(service.swapFixtureSides(ownerUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'FIXTURE_ALREADY_STARTED' } });
  });

  // ─── createGroup ──────────────────────────────────────────────────────────

  it('createGroup: tournament not found → 404 TOURNAMENT_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);
    await expect(
      service.createGroup(ownerUser, 'ghost-tournament', { name: 'A조' }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });
  });

  it('createGroup: valid input → returns group + writes audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.create.mockResolvedValue(groupRow());

    const result = await service.createGroup(ownerUser, 'tournament-1', {
      name: 'A조',
      phase: 'group',
      sortOrder: 0,
    });

    expect(result).toMatchObject({
      id: 'group-1',
      name: 'A조',
      phase: 'group',
      tournamentId: 'tournament-1',
    });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'tournament.bracket.group.create',
          targetType: 'tournament_group',
        }),
      }),
    );
  });

  it.each(['group', 'semi'])('N개 토너먼트 %s 조 이름은 구조 변경 없이 저장하고 설정 revision을 갱신한다', async phase => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const previous = groupRow({ phase, name: '기존 이름', tournament: { format: 'league_knockouts', kind: 'regular_tournament' } });
    const config = { groups: [{ id: previous.id, name: '기존 이름', capacity: 6, legs: 1 }], finals: [{ name: '프리미어', rules: [{ groupId: previous.id, rank: 1 }] }] };
    prisma.v1TournamentGroup.findUnique.mockResolvedValue(previous);
    prisma.v1TournamentGroup.update.mockResolvedValue({ ...previous, name: '새 이름' });
    prisma.v1Tournament.findFirst.mockResolvedValue({ multiFinals: config });
    const result = await service.updateGroup(ownerUser, previous.id, { name: ' 새 이름 ' });
    expect(result.name).toBe('새 이름');
    const data = prisma.v1Tournament.update.mock.calls[0][0].data;
    expect(data.multiFinalsRevision).toEqual({ increment: 1 });
    expect(data.multiFinals.finals).toEqual(config.finals);
    expect(data.multiFinals.groups[0].name).toBe(phase === 'group' ? '새 이름' : '기존 이름');
    expect(prisma.v1TournamentGroup.update).toHaveBeenCalledWith({ where: { id: previous.id }, data: { name: '새 이름' } });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalled();
  });

  it('N개 토너먼트의 이름 수정 경로로 진출 수를 바꾸거나 빈 이름을 저장할 수 없다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentGroup.findUnique.mockResolvedValue(groupRow({ tournament: { format: 'league_knockouts', kind: 'regular_tournament' } }));
    await expect(service.updateGroup(ownerUser, 'group-1', { advanceCount: 1 })).rejects.toMatchObject({ response: { code: 'MULTI_FINAL_SELECTION_REQUIRED' } });
    await expect(service.updateGroup(ownerUser, 'group-1', { name: '  ' })).rejects.toMatchObject({ response: { code: 'GROUP_NAME_REQUIRED' } });
    expect(prisma.v1TournamentGroup.update).not.toHaveBeenCalled();
  });

  it('상·하위 결선이 사용하는 조는 advanceCount를 2로 유지한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const sourceGroup = groupRow({
      id: 'group-source', phase: 'group', advanceCount: 2,
      tournament: { format: 'group_knockout', kind: 'regular_tournament' },
    });
    prisma.v1TournamentGroup.findUnique.mockResolvedValue(sourceGroup);
    prisma.v1TournamentGroup.update.mockResolvedValue(sourceGroup);
    prisma.v1TournamentSlot.findFirst.mockResolvedValue({ id: 'rank-upper-1' });

    await expect(service.updateGroup(ownerUser, 'group-source', { advanceCount: 1 })).rejects.toMatchObject({
      response: { code: 'BRACKET_TRACK_ADVANCE_COUNT_LOCKED' },
    });
    expect(prisma.v1TournamentGroup.update).not.toHaveBeenCalled();
  });

  it('createGroup: advanceCount provided → persisted and returned in output', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.create.mockResolvedValue(groupRow({ advanceCount: 2 }));

    const result = await service.createGroup(ownerUser, 'tournament-1', {
      name: 'A조',
      phase: 'group',
      sortOrder: 0,
      advanceCount: 2,
    });

    // advanceCount persisted to Prisma
    expect(prisma.v1TournamentGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ advanceCount: 2 }),
      }),
    );
    // advanceCount round-trips through serializer
    expect(result).toMatchObject({ id: 'group-1', advanceCount: 2 });
  });

  it('createGroup: advanceCount omitted → persisted as null, output is null', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.create.mockResolvedValue(groupRow({ advanceCount: null }));

    const result = await service.createGroup(ownerUser, 'tournament-1', { name: 'B조' });

    expect(prisma.v1TournamentGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ advanceCount: null }),
      }),
    );
    expect(result).toMatchObject({ advanceCount: null });
  });

  // ─── 리그 대회 차단 규칙 ────────────────────────────────────────────────────

  describe('리그 대회 차단 규칙', () => {
    it('format=league인 대회에 knockout 조를 만들면 LEAGUE_KNOCKOUT_GROUP_FORBIDDEN으로 거부한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'league' }));

      await expect(
        service.createGroup(ownerUser, 'tournament-1', { name: '4강', phase: 'semi', sortOrder: 1 }),
      ).rejects.toMatchObject({
        response: { code: 'LEAGUE_KNOCKOUT_GROUP_FORBIDDEN' },
      });
      expect(prisma.v1TournamentGroup.create).not.toHaveBeenCalled();
    });

    it('format=league인 대회에 advanceCount를 설정하면 LEAGUE_ADVANCE_COUNT_FORBIDDEN으로 거부한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'league' }));

      await expect(
        service.createGroup(ownerUser, 'tournament-1', {
          name: 'A조',
          phase: 'group',
          sortOrder: 1,
          advanceCount: 2,
        }),
      ).rejects.toMatchObject({
        response: { code: 'LEAGUE_ADVANCE_COUNT_FORBIDDEN' },
      });
      expect(prisma.v1TournamentGroup.create).not.toHaveBeenCalled();
    });

    // 위 두 케이스는 **가드**(format/kind)를 본다. 아래는 그보다 앞의 **대회 표면 봉쇄** —
    // 리그 id 는 가드에 닿기도 전에 대회 조회에서 막혀야 한다(조회가 헬퍼를 거치는지).
    it('리그 id 는 조 생성 자체가 막힌다 — 조 행이 만들어지지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockImplementation(
        kindAwareFindFirst(tournamentRow({ kind: 'regular_league' })),
      );
      // 봉쇄가 없으면 실제로 성공하도록 채운다.
      prisma.v1TournamentGroup.create.mockResolvedValue(groupRow({ phase: 'group' }));

      await expect(
        service.createGroup(ownerUser, 'league-1', { name: 'A조', phase: 'group', sortOrder: 1 }),
      ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });
      expect(prisma.v1TournamentGroup.create).not.toHaveBeenCalled();
    });

    it('kind=regular_league 는 format 이 group_knockout 이어도 knockout 조를 거부한다', async () => {
      // **이 조합이 통합 백필이 실제로 만드는 행이다.** 백필은 `format` 을 쓰지 않아
      // 스키마 기본값 `group_knockout` 이 들어간다 — 가드가 `format` 만 보던 동안
      // 정규 리그 시즌에서는 **예외 없이 즉시 return** 했다(no-op).
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(
        tournamentRow({ format: 'group_knockout', kind: 'regular_league' }),
      );

      await expect(
        service.createGroup(ownerUser, 'tournament-1', { name: '4강', phase: 'semi', sortOrder: 1 }),
      ).rejects.toMatchObject({
        response: { code: 'LEAGUE_KNOCKOUT_GROUP_FORBIDDEN' },
      });
      expect(prisma.v1TournamentGroup.create).not.toHaveBeenCalled();
    });

    it('format=league + kind=null 은 여전히 리그다 — kind 축을 더해도 원래 판정이 바뀌지 않는다', async () => {
      // 두 조건은 OR 이다. `kind` 를 보게 만들면서 `format` 판정이 약해지면, 리그 방식으로
      // 진행하는 옛 대회(kind 미지정)에 토너먼트 조가 다시 만들어진다.
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(
        tournamentRow({ format: 'league', kind: null }),
      );

      await expect(
        service.createGroup(ownerUser, 'tournament-1', { name: '4강', phase: 'semi', sortOrder: 1 }),
      ).rejects.toMatchObject({
        response: { code: 'LEAGUE_KNOCKOUT_GROUP_FORBIDDEN' },
      });
      expect(prisma.v1TournamentGroup.create).not.toHaveBeenCalled();
    });

    it('format=group_knockout + kind=null(R1 이전 행)은 리그가 아니다 — knockout 조를 그대로 만든다', async () => {
      // 위 수정이 만들 수 있는 **반대 방향 회귀**를 막는다: `kind` 를 보게 하면서
      // null 까지 리그로 묶으면 마이그레이션 전에 만들어진 대회가 리그 규칙에 걸린다.
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(
        tournamentRow({ format: 'group_knockout', kind: null }),
      );
      prisma.v1TournamentGroup.create.mockResolvedValue(groupRow({ phase: 'semi' }));

      await expect(
        service.createGroup(ownerUser, 'tournament-1', { name: '4강', phase: 'semi', sortOrder: 1 }),
      ).resolves.toBeDefined();
    });

    it('format=group_knockout인 대회는 knockout 조를 그대로 만들 수 있다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'group_knockout' }));
      prisma.v1TournamentGroup.create.mockResolvedValue(groupRow({ phase: 'semi' }));

      await expect(
        service.createGroup(ownerUser, 'tournament-1', { name: '4강', phase: 'semi', sortOrder: 1 }),
      ).resolves.toBeDefined();
    });
  });

  // ─── createGroupTeam ──────────────────────────────────────────────────────

  it('createGroupTeam: group not in tournament → 404 GROUP_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(null);

    await expect(
      service.createGroupTeam(ownerUser, 'tournament-1', {
        groupId: 'ghost-group',
        registrationId: 'reg-1',
      }),
    ).rejects.toMatchObject({ response: { code: 'GROUP_NOT_FOUND' } });
  });

  it('createGroupTeam: registration not in tournament → 404 REGISTRATION_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(null);

    await expect(
      service.createGroupTeam(ownerUser, 'tournament-1', {
        groupId: 'group-1',
        registrationId: 'ghost-reg',
      }),
    ).rejects.toMatchObject({ response: { code: 'REGISTRATION_NOT_FOUND' } });
  });

  it('createGroupTeam: registration not confirmed → 409 REGISTRATION_NOT_CONFIRMED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(
      registrationRow({ status: 'paid' }),
    );

    await expect(
      service.createGroupTeam(ownerUser, 'tournament-1', {
        groupId: 'group-1',
        registrationId: 'reg-1',
      }),
    ).rejects.toMatchObject({ response: { code: 'REGISTRATION_NOT_CONFIRMED' } });
  });

  it('createGroupTeam: duplicate in same group → 409 TEAM_ALREADY_IN_GROUP', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow());
    prisma.v1TournamentGroupTeam.findUnique.mockResolvedValue({
      id: 'gt-1',
      groupId: 'group-1',
      registrationId: 'reg-1',
    });

    await expect(
      service.createGroupTeam(ownerUser, 'tournament-1', {
        groupId: 'group-1',
        registrationId: 'reg-1',
      }),
    ).rejects.toMatchObject({ response: { code: 'TEAM_ALREADY_IN_GROUP' } });
    expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
  });

  it('createGroupTeam: 다른 조별 조에 이미 있는 팀 → 409 TEAM_IN_OTHER_GROUP, 만들지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow());
    prisma.v1TournamentGroupTeam.findUnique.mockResolvedValue(null);
    prisma.v1TournamentGroupTeam.findFirst.mockResolvedValue({ registrationId: 'reg-1' });

    await expect(service.createGroupTeam(ownerUser, 'tournament-1', { groupId: 'group-1', registrationId: 'reg-1' }))
      .rejects.toMatchObject({ response: {
        code: 'TEAM_IN_OTHER_GROUP',
        message: '다른 조에 있는 팀은 이 조에 넣을 수 없어요. 그 조에서 먼저 빼 주세요.',
        details: { registrationId: 'reg-1', groupId: 'group-1' },
      } });
    expect(prisma.v1TournamentGroupTeam.findFirst).toHaveBeenCalledWith({
      where: { registrationId: { in: ['reg-1'] }, groupId: { not: 'group-1' }, group: { tournamentId: 'tournament-1', phase: 'group' } },
      select: { registrationId: true },
    });
    expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
  });

  it('createGroupTeam: 결선 단계 조는 다른 조 편성을 보지 않는다 (대조군)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'quarter' }));
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow());
    prisma.v1TournamentGroupTeam.findUnique.mockResolvedValue(null);
    prisma.v1TournamentGroupTeam.findFirst.mockResolvedValue({ id: 'gt-other' });
    prisma.v1TournamentGroupTeam.create.mockResolvedValue({ id: 'gt-1', groupId: 'group-1', registrationId: 'reg-1', sortOrder: 0, createdAt: new Date('2026-06-14T00:00:00Z') });

    await expect(service.createGroupTeam(ownerUser, 'tournament-1', { groupId: 'group-1', registrationId: 'reg-1' })).resolves.toMatchObject({ registrationId: 'reg-1' });
    expect(prisma.v1TournamentGroupTeam.findFirst).not.toHaveBeenCalled();
  });

  it('createGroupTeam: confirmed + not-duplicate → created', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow());
    prisma.v1TournamentGroupTeam.findUnique.mockResolvedValue(null);
    prisma.v1TournamentGroupTeam.create.mockResolvedValue({
      id: 'gt-1',
      groupId: 'group-1',
      registrationId: 'reg-1',
      sortOrder: 0,
      createdAt: new Date('2026-06-14T00:00:00Z'),
    });

    const result = await service.createGroupTeam(ownerUser, 'tournament-1', {
      groupId: 'group-1',
      registrationId: 'reg-1',
    });

    expect(result).toMatchObject({ groupId: 'group-1', registrationId: 'reg-1' });
  });

  it('부전승을 조별리그 팀 배정에 허용하지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    await expect(service.createGroupTeam(ownerUser, 'tournament-1', { groupId: 'group-1', registrationId: 'reg-1', isBye: true }))
      .rejects.toMatchObject({ response: { code: 'BYE_PHASE_INVALID' } });
  });

  it('12강의 다섯 번째 부전승은 저장하지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'round12' }));
    prisma.v1TournamentGroupTeam.findMany.mockResolvedValue(Array.from({ length: 4 }, () => ({ isBye: true })));
    await expect(service.createGroupTeam(ownerUser, 'tournament-1', { groupId: 'group-1', registrationId: 'reg-1', isBye: true }))
      .rejects.toMatchObject({ response: { code: 'ROUND12_CAPACITY' } });
  });


  it('16강에는 부전승이 없다 — 조 팀 부전승 지정은 BYE_PHASE_INVALID 이고 아무것도 만들지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'round16' }));
    await expect(service.createGroupTeam(ownerUser, 'tournament-1', { groupId: 'group-1', registrationId: 'reg-1', isBye: true }))
      .rejects.toMatchObject({ response: { code: 'BYE_PHASE_INVALID' } });
    expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
  });

  describe('라운드별 부전승 저장', () => {
    const dto = { groupId: 'group-1', registrationId: 'reg-1', sortOrder: 3 };
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'round12' }));
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow());
      const saved = { id: 'gt-1', ...dto, isBye: true, createdAt: new Date('2026-10-05T00:00:00Z') };
      prisma.v1TournamentGroupTeam.create.mockResolvedValue(saved);
      prisma.v1TournamentGroupTeam.update.mockResolvedValue(saved);
    });
    it.each([
      { description: '3위 팀은 상위 결선에 배정할 수 없다', registrationId: 'reg-3', rejected: true },
      { description: '실제 1위 팀은 상위 결선 부전승으로 배정할 수 있다', registrationId: 'reg-1', rejected: false },
    ])('분리 결선 부전승: $description', async ({ registrationId, rejected }) => {
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ id: 'group-upper', phase: 'quarter', bracketTrack: 'upper' }));
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: registrationId }));
      prisma.v1TournamentByeSlot.findMany.mockResolvedValue([]);
      prisma.v1TournamentGroupTeam.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'gt-upper-bye', ...data, createdAt: new Date('2026-10-12T00:00:00Z'),
      }));
      prisma.v1TournamentGroupTeam.findMany.mockImplementation(async ({ where }: { where: { groupId: string } }) =>
        where.groupId === 'group-upper' ? [] : ['reg-1', 'reg-2', 'reg-3', 'reg-4'].map((id, index) => ({
          id: `source-${index + 1}`, groupId: 'group-source', registrationId: id,
          registration: { team: { name: id } }, sortOrder: index,
        })),
      );
      prisma.v1TournamentSlot.findMany.mockResolvedValue([1, 2].map((position) => ({
        id: `slot-upper-${position}`, tournamentId: 'tournament-1', kind: 'GROUP_RANK', groupId: 'group-upper',
        sourceGroupId: 'group-source', position, registrationId: null,
        group: { id: 'group-upper', name: '상위 8강', phase: 'quarter', bracketTrack: 'upper' },
        sourceGroup: { name: 'A조', sortOrder: 0 },
      })) as never);
      prisma.v1TournamentStanding.findMany.mockResolvedValue([
        { groupId: 'group-source', registrationId: 'reg-1', position: 1, wins: 3, draws: 0, losses: 0, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-2', position: 2, wins: 2, draws: 0, losses: 1, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-3', position: 3, wins: 1, draws: 0, losses: 2, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-4', position: 4, wins: 0, draws: 0, losses: 3, recalculatedAt: null },
      ] as never);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
        ['reg-1', 'reg-2', 1, 0], ['reg-1', 'reg-3', 1, 0], ['reg-1', 'reg-4', 1, 0],
        ['reg-2', 'reg-3', 1, 0], ['reg-2', 'reg-4', 1, 0], ['reg-3', 'reg-4', 1, 0],
      ].map(([homeRegistrationId, awayRegistrationId, home, away]) => ({
        groupId: 'group-source', homeRegistrationId, awayRegistrationId,
        teamMatch: { game: { currentOfficialRevision: { state: 'OFFICIAL', score: { home, away }, officialAt: new Date('2026-10-01T00:00:00Z') } } },
      })) as never);

      const request = { groupId: 'group-upper', registrationId, sortOrder: 3 };
      if (rejected) {
        await expect(service.createBye(ownerUser, 'tournament-1', request)).rejects.toMatchObject({
          response: { code: 'BRACKET_TRACK_RANK_MISMATCH' },
        });
        expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
      } else {
        await expect(service.createBye(ownerUser, 'tournament-1', request)).resolves.toMatchObject({
          groupId: 'group-upper', registrationId: 'reg-1', isBye: true,
        });
        expect(prisma.v1TournamentGroupTeam.create).toHaveBeenCalledWith(expect.objectContaining({
          data: expect.objectContaining({ groupId: 'group-upper', registrationId: 'reg-1', isBye: true }),
        }));
      }
    });
    it('팀 없이 부전승 네 자리를 독립적으로 저장하고 다섯 번째는 거절한다', async () => {
      const rows: Array<Record<string, unknown>> = [];
      prisma.v1TournamentByeSlot.findMany.mockImplementation(async () => [...rows]);
      prisma.v1TournamentByeSlot.create.mockImplementation(async ({ data }) => { const row = { id: 'slot-' + rows.length, ...data, createdAt: new Date() }; rows.push(row); return row; });
      for (const sortOrder of [0, 3, 4, 7]) {
        expect(await service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', sortOrder })).toMatchObject({ registrationId: null, isBye: true, sortOrder });
      }
      expect(new Set(rows.map((row) => row.id)).size).toBe(4);
      await expect(service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', sortOrder: 1 })).rejects.toMatchObject({ response: { code: 'BYE_CAPACITY' } });
      expect(prisma.v1TournamentRegistration.findFirst).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
      expect(games.createFromSourceInTransaction).not.toHaveBeenCalled();
    });
    it('미정 자리에 팀을 배정해도 동일 id와 위치를 유지한다', async () => {
      const existing = { id: 'slot-1', groupId: 'group-1', sortOrder: 3, createdAt: new Date() };
      prisma.v1TournamentByeSlot.findMany.mockResolvedValue([existing]);
      prisma.v1TournamentGroupTeam.create.mockImplementation(async ({ data }) => ({ ...existing, ...data }));
      expect(await service.createBye(ownerUser, 'tournament-1', { ...dto, byeId: 'slot-1' })).toMatchObject({ id: 'slot-1', registrationId: 'reg-1', sortOrder: 3 });
      expect(prisma.v1TournamentByeSlot.delete).toHaveBeenCalledWith({ where: { id: 'slot-1' } });
      prisma.v1TournamentByeSlot.findMany.mockResolvedValue([]);
      prisma.v1TournamentGroupTeam.findMany.mockResolvedValue([{ ...existing, registrationId: 'reg-1', isBye: true }]);
      prisma.v1TournamentByeSlot.create.mockImplementation(async ({ data }) => ({ ...existing, ...data }));
      expect(await service.createBye(ownerUser, 'tournament-1', { ...dto, byeId: 'slot-1', registrationId: null })).toMatchObject({ id: 'slot-1', registrationId: null, sortOrder: 3 });
      expect(prisma.v1TournamentGroupTeam.delete).toHaveBeenCalledWith({ where: { id: 'slot-1' } });
    });
    describe('템플릿 BYE 자리에 연결된 부전승', () => {
      const linkedSlot = { id: 'slot-bye-1' };
      const placed = { id: 'gt-1', groupId: 'group-1', sortOrder: 0, registrationId: 'reg-A', isBye: true, createdAt: new Date() };
      beforeEach(() => {
        prisma.v1TournamentSlot.findFirst.mockResolvedValue(linkedSlot);
        prisma.v1TournamentGroupTeam.findMany.mockResolvedValue([placed]);
        mockAssignSlotInTx.mockReset();
      });
      it('같은 위치에서 팀을 바꾸면 자리 트랜잭션에 위임하고 부전승 행을 직접 고치지 않는다', async () => {
        prisma.v1TournamentGroupTeam.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...placed, registrationId: 'reg-B' }); // 중복 검사 → 위임 뒤 재조회
        const result = await service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', byeId: 'gt-1', sortOrder: 0, registrationId: 'reg-B' });
        expect(mockAssignSlotInTx).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'slot-bye-1', 'reg-B');
        expect(prisma.v1TournamentSlot.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { groupId: 'group-1', byeSortOrder: 0 } }));
        expect(prisma.v1TournamentGroupTeam.update).not.toHaveBeenCalled();
        expect(result).toMatchObject({ id: 'gt-1', registrationId: 'reg-B', isBye: true, sortOrder: 0 });
      });
      it('같은 위치에서 비우면 자리를 null 로 위임하고 빈 ByeSlot 을 응답한다', async () => {
        prisma.v1TournamentGroupTeam.findFirst.mockResolvedValue(null);
        prisma.v1TournamentByeSlot.findUniqueOrThrow.mockResolvedValue({ id: 'gt-1', groupId: 'group-1', sortOrder: 0, createdAt: new Date() });
        const result = await service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', byeId: 'gt-1', sortOrder: 0, registrationId: null });
        expect(mockAssignSlotInTx).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'slot-bye-1', null);
        expect(prisma.v1TournamentGroupTeam.delete).not.toHaveBeenCalled();
        expect(result).toMatchObject({ id: 'gt-1', registrationId: null, isBye: true, sortOrder: 0 });
      });
      it.each([1, 2, 3, 5, 6])('홈·어웨이 교환 후 표시 위치 %i에서도 연결된 자리로 팀 변경을 위임한다', async (sortOrder) => {
        const moved = { ...placed, sortOrder };
        prisma.v1TournamentGroupTeam.findMany.mockResolvedValue([moved]);
        prisma.v1TournamentSlot.findFirst.mockImplementation(async ({ where }) =>
          where.byeSortOrder === sortOrder ? linkedSlot : null);
        prisma.v1TournamentGroupTeam.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...moved, registrationId: 'reg-B' });

        const result = await service.createBye(ownerUser, 'tournament-1', {
          groupId: 'group-1', byeId: 'gt-1', sortOrder, registrationId: 'reg-B',
        });

        expect(mockAssignSlotInTx).toHaveBeenCalledWith(expect.anything(), expect.anything(), linkedSlot.id, 'reg-B');
        expect(prisma.v1TournamentGroupTeam.update).not.toHaveBeenCalled();
        expect(result).toMatchObject({ registrationId: 'reg-B', sortOrder });
      });
      it('연결된 부전승을 다른 위치로 옮기면 409 SLOT_LINKED 이고 아무것도 바꾸지 않는다', async () => {
        await expect(service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', byeId: 'gt-1', sortOrder: 3, registrationId: 'reg-A' }))
          .rejects.toMatchObject({ response: { code: 'SLOT_LINKED' } });
        expect(mockAssignSlotInTx).not.toHaveBeenCalled();
        expect(prisma.v1TournamentGroupTeam.update).not.toHaveBeenCalled();
      });
      it('연결되지 않은 부전승은 자리 트랜잭션을 거치지 않고 기존대로 저장한다 (대조군)', async () => {
        prisma.v1TournamentSlot.findFirst.mockResolvedValue(null);
        const saved = { ...placed, registrationId: 'reg-B' };
        prisma.v1TournamentGroupTeam.update.mockResolvedValue(saved);
        await service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', byeId: 'gt-1', sortOrder: 0, registrationId: 'reg-B' });
        expect(mockAssignSlotInTx).not.toHaveBeenCalled();
        expect(prisma.v1TournamentGroupTeam.update).toHaveBeenCalled();
      });
      it('팀으로 찾은 행이 부전승이 아니면 연결 위치여도 자리 트랜잭션에 위임하지 않는다', async () => {
        const nonBye = { ...placed, isBye: false };
        prisma.v1TournamentGroupTeam.findMany.mockResolvedValue([nonBye]);
        prisma.v1TournamentGroupTeam.findFirst.mockResolvedValue(null);
        prisma.v1TournamentGroupTeam.update.mockResolvedValue({ ...nonBye, isBye: true });
        await service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', sortOrder: 0, registrationId: 'reg-A' });
        expect(mockAssignSlotInTx).not.toHaveBeenCalled();
      });
    });
    it('다른 조의 부전승 id를 수정하지 않는다', async () => {
      await expect(service.createBye(ownerUser, 'tournament-1', { ...dto, byeId: 'foreign-slot' })).rejects.toMatchObject({ response: { code: 'BYE_NOT_FOUND' } });
      expect(prisma.v1TournamentGroupTeam.update).not.toHaveBeenCalled();
    });
    it('같은 대진 위치에 미정 부전승을 중복 생성하지 않는다', async () => {
      prisma.v1TournamentByeSlot.findMany.mockResolvedValue([{ id: 'slot-1', groupId: 'group-1', sortOrder: 3 }]);
      await expect(service.createBye(ownerUser, 'tournament-1', { groupId: 'group-1', sortOrder: 3 })).rejects.toMatchObject({ response: { code: 'BYE_POSITION_OCCUPIED' } });
    });
    it.each(['round12', 'quarter', 'semi'])('%s에 한 팀만으로 부전승을 저장한다', async (phase) => {
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase }));
      expect(await service.createBye(ownerUser, 'tournament-1', dto)).toMatchObject({ registrationId: 'reg-1', isBye: true, sortOrder: 3 });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });
    it('이미 조에 배정된 팀도 부전승으로 전환하고 위치를 저장한다', async () => {
      prisma.v1TournamentGroupTeam.findMany.mockResolvedValue([{ id: 'gt-1', registrationId: 'reg-1', isBye: false, sortOrder: 0 }]);
      expect(await service.createBye(ownerUser, 'tournament-1', dto)).toMatchObject({ isBye: true, sortOrder: 3 });
      expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
    });
    it('현재 라운드의 경기 참가팀을 부전승으로 전환하지 않는다', async () => {
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue({ teamMatchId: 'fixture-1' });
      await expect(service.createBye(ownerUser, 'tournament-1', dto)).rejects.toMatchObject({ response: { code: 'BYE_TEAM_HAS_MATCH' } });
    });
    it('4강에서 다섯 번째 대진표 위치를 거절한다', async () => {
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'semi' }));
      await expect(service.createBye(ownerUser, 'tournament-1', { ...dto, sortOrder: 4 })).rejects.toMatchObject({ response: { code: 'BYE_POSITION_INVALID' } });
    });
    it('결승 부전승을 거절한다', async () => {
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'final' }));
      await expect(service.createBye(ownerUser, 'tournament-1', dto)).rejects.toMatchObject({ response: { code: 'BYE_PHASE_INVALID' } });
    });
    it.each(['round64', 'round32', 'round16'])('%s 부전승 자리를 저장한다', async (phase) => {
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase }));
      await expect(service.createBye(ownerUser, 'tournament-1', dto)).resolves.toMatchObject({ isBye: true, sortOrder: dto.sortOrder });
      expect(prisma.v1TournamentByeSlot.create).not.toHaveBeenCalled();
      expect(prisma.v1TournamentGroupTeam.create).toHaveBeenCalledWith({ data: {
        groupId: dto.groupId, registrationId: dto.registrationId, isBye: true, sortOrder: dto.sortOrder,
      } });
    });
    it('12강에 이미 부전승 네 팀이 있으면 다섯 번째를 거절한다', async () => {
      prisma.v1TournamentGroupTeam.findMany.mockResolvedValue(Array.from({ length: 4 }, (_, i) => ({ id: 'gt-' + i, registrationId: 'other-' + i, isBye: true })));
      await expect(service.createBye(ownerUser, 'tournament-1', dto)).rejects.toMatchObject({ response: { code: 'BYE_CAPACITY' } });
    });
    describe('경기 일정 알림', () => {
      const snapshot = (id: string, host: string | null, away: string | null) => ({
        id, startAt: new Date('2026-12-24T09:00:00.000Z'), placeName: null, updatedAt: new Date('2026-12-01T00:00:00Z'),
        hostTeamId: host, hostTeam: host === null ? null : { name: host },
        approvedApplicantTeamId: away, approvedApplicantTeam: away === null ? null : { name: away },
      });

      it('부전승으로 상대가 정해진 경기의 두 팀에게만 알리고 무관한 경기의 팀은 알리지 않는다', async () => {
        let captures = 0;
        prisma.v1TeamMatch.findMany.mockImplementation((async (args: { where?: { AND?: unknown[] } }) => {
          if (args.where?.AND === undefined) return [];
          captures += 1;
          return [captures === 1 ? snapshot('fixture-1', 'team-a', null) : snapshot('fixture-1', 'team-a', 'team-b'), snapshot('fixture-2', 'team-p', 'team-q')];
        }) as never);
        await service.createBye(ownerUser, 'tournament-1', dto);
        expect(notice).toHaveBeenCalledTimes(1);
        const [, input] = notice.mock.calls[0];
        expect(input.competitionId).toBe('tournament-1');
        expect(toldTeams(input as never)).toEqual(['team-a', 'team-b']);
      });
      it('거절된 부전승은 알리지 않는다', async () => {
        prisma.v1TournamentGroupTeam.findMany.mockResolvedValue(Array.from({ length: 4 }, (_, i) => ({ id: 'gt-' + i, registrationId: 'other-' + i, isBye: true })));
        await expect(service.createBye(ownerUser, 'tournament-1', dto)).rejects.toMatchObject({ response: { code: 'BYE_CAPACITY' } });
        expect(notice).not.toHaveBeenCalled();
      });
    });
  });

  // ─── createFixture ────────────────────────────────────────────────────────

  it('createFixture: tournament not found → 404', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await expect(
      service.createFixture(ownerUser, 'ghost', { round: 'group_a', fixtureNumber: 1 }),
    ).rejects.toThrow(NotFoundException);
  });

  it('createFixture: groupId not in tournament → 404 GROUP_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(null);

    await expect(
      service.createFixture(ownerUser, 'tournament-1', {
        groupId: 'ghost-group',
        round: 'group_a',
        fixtureNumber: 1,
      }),
    ).rejects.toMatchObject({ response: { code: 'GROUP_NOT_FOUND' } });
  });

  it('createFixture: valid input → returns fixture with scheduled status', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({
      ...canonicalDetailsRow().teamMatch,
      hostTeamId: null,
      approvedApplicantTeamId: null,
    });

    const result = await service.createFixture(ownerUser, 'tournament-1', {
      groupId: 'group-1',
      round: 'group_a',
      fixtureNumber: 1,
    });

    expect(result).toMatchObject({
      id: 'fixture-1',
      round: 'group_a',
      fixtureNumber: 1,
      status: 'scheduled',
    });
  });

  it('createFixture: 단계 재정의가 있으면 새 경기와 Game이 그 설정 버전을 고정한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'final' }));
    prisma.v1TournamentStagePeriodSetting.findUnique.mockResolvedValue({ competitionConfigVersionId: 'config-final' });
    prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({
      ...canonicalDetailsRow().teamMatch,
      hostTeamId: null,
      approvedApplicantTeamId: null,
    });

    await service.createFixture(ownerUser, 'tournament-1', {
      groupId: 'group-1',
      round: '결승',
      fixtureNumber: 1,
    });

    expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ competitionConfigVersionId: 'config-final' }),
    }));
    expect(games.createFromSourceInTransaction).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ competitionConfigVersionId: 'config-final' }),
      expect.any(Object),
    );
  });

  it('createFixture: 새 결승을 조별 경기보다 이른 시각으로 만들면 409 로 막고 만들지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase: 'final' }));
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      { startAt: new Date('2026-10-10T23:00:00.000Z'), tournamentDetails: { round: 'league_r1', group: { phase: 'group' } } },
    ]);

    await expect(
      service.createFixture(ownerUser, 'tournament-1', { groupId: 'group-1', round: '결승', fixtureNumber: 1, scheduledAt: '2026-10-10T22:00:00.000Z' }),
    ).rejects.toMatchObject({ response: { code: 'FIXTURE_SCHEDULE_STAGE_ORDER' } });
    expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
  });

  it('createFixture: 번호를 이동한 옛 좌표에 새 게임 ID를 생성한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    const baseKey = 'tournament-fixture:tournament-1:group_a:1:1';
    prisma.v1IdempotencyRecord.findMany.mockResolvedValue([{ idempotencyKey: baseKey, resourceId: 'old-match' }]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ teamMatchId: 'old-match', tournamentId: 'tournament-1' }]);
    prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({ ...canonicalDetailsRow().teamMatch, hostTeamId: null, approvedApplicantTeamId: null });
    await service.createFixture(ownerUser, 'tournament-1', { groupId: 'group-1', round: 'group_a', fixtureNumber: 1 });
    expect(prisma.v1IdempotencyRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ idempotencyKey: baseKey + ':revision:1' }) }));
    expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ id: expect.not.stringMatching(/^old-match$/) }) }));
  });

  describe('createFixture: 경기 번호 할당', () => {
    const arrange = () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
      prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({ ...canonicalDetailsRow().teamMatch, hostTeamId: null, approvedApplicantTeamId: null });
    };
    const createdTitles = () => prisma.v1TeamMatch.create.mock.calls.map((call: [{ data: { title: string } }]) => call[0].data.title);

    it('번호를 생략하면 대회 전체(보관된 경기 포함)의 최대 번호 + 1 로 정하고, 그 번호로 멱등 좌표를 잡는다', async () => {
      arrange();
      prisma.v1TournamentMatchDetails.aggregate.mockResolvedValue({ _max: { fixtureNumber: 9 } });
      await service.createFixture(ownerUser, 'tournament-1', { groupId: 'group-1', round: 'group_a' });
      expect(prisma.v1TournamentMatchDetails.aggregate).toHaveBeenCalledWith({ where: { tournamentId: 'tournament-1' }, _max: { fixtureNumber: true } });
      expect(prisma.v1TournamentMatchDetails.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tournamentId: 'tournament-1', round: 'group_a', fixtureNumber: 10, legNumber: 1 } }),
      );
      expect(createdTitles()).toEqual(['테스트 대회 · A조 · group_a 10']);
    });

    it('경기가 하나도 없는 대회는 1번부터 시작한다', async () => {
      arrange();
      await service.createFixture(ownerUser, 'tournament-1', { groupId: 'group-1', round: 'group_a' });
      expect(createdTitles()).toEqual(['테스트 대회 · A조 · group_a 1']);
    });

    it('번호를 보내면 그대로 쓰고 최대 번호를 읽지 않는다', async () => {
      arrange();
      prisma.v1TournamentMatchDetails.aggregate.mockResolvedValue({ _max: { fixtureNumber: 9 } });
      await service.createFixture(ownerUser, 'tournament-1', { groupId: 'group-1', round: 'group_a', fixtureNumber: 3 });
      expect(prisma.v1TournamentMatchDetails.aggregate).not.toHaveBeenCalled();
      expect(createdTitles()).toEqual(['테스트 대회 · A조 · group_a 3']);
    });
  });

  // 같은 번호 재시도(멱등 재생). 요청 해시와 저장된 경기에서 다시 만든 해시가 같아야 기존 경기를 돌려준다.
  describe('createFixture: 장소 핀 명시 재시도', () => {
    const request = {
      groupId: 'group-1', round: 'group_a', fixtureNumber: 1,
      homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2',
      venue: '망원 구장', venueAddress: '서울 마포구', venueLatitude: 37.55, venueLongitude: 126.9,
      venueProvider: 'kakao', venueProviderId: '555',
    } as const;

    /** 저장 행 = 위 요청을 resolvePlaceSnapshot 으로 저장한 모양. 바꿀 칸만 넘긴다. */
    function arrangeReplay(stored: Partial<{
      placeProviderId: string | null; placeProvider: string | null; placeAddress: string | null;
      placeLatitude: number | null; placeLongitude: number | null;
    }> = {}) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-x' });
      const stored_ = canonicalDetailsRow();
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue({
        ...stored_,
        teamMatch: {
          ...stored_.teamMatch,
          placeName: '망원 구장', placeAddress: '서울 마포구', placeLatitude: 37.55, placeLongitude: 126.9,
          placeProvider: 'kakao', placeProviderId: '555',
          ...stored,
        },
      });
    }

    it('번호+장소+핀을 그대로 다시 보내면 409 없이 기존 경기를 돌려주고 새로 만들지 않는다', async () => {
      arrangeReplay();
      const result = await service.createFixture(ownerUser, 'tournament-1', { ...request });
      expect(result).toMatchObject({ id: 'fixture-1', fixtureNumber: 1 });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });

    // 저장값은 resolvePlaceSnapshot 이 trim 한 값이라, 공백이 붙은 재시도도 같은 요청으로 읽혀야 한다.
    it.each([
      ['핀 id', { venueProviderId: ' 555 ' }],
      ['장소 이름', { venue: ' 망원 구장 ' }],
    ])('공백이 붙은 %s 로 다시 보내도 기존 경기를 돌려주고 새로 만들지 않는다', async (_case, padded) => {
      arrangeReplay();
      const result = await service.createFixture(ownerUser, 'tournament-1', { ...request, ...padded });
      expect(result).toMatchObject({ id: 'fixture-1', fixtureNumber: 1 });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });

    it('같은 번호에 다른 핀이면 COMMAND_IDEMPOTENCY_PAYLOAD_REUSE 로 거부한다', async () => {
      arrangeReplay();
      await expect(service.createFixture(ownerUser, 'tournament-1', { ...request, venueProviderId: '999' }))
        .rejects.toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE' } });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });

    // 같은 핀 id 라도 저장된 주소·좌표와 다르면 다른 요청이다 — 성공 재생으로 돌려주면 새 장소가 반영된 줄 안다.
    it.each([
      ['좌표', { venueLatitude: 37.56 }],
      ['주소', { venueAddress: '서울 마포구 망원동' }],
    ])('같은 핀인데 %s 가 다르면 COMMAND_IDEMPOTENCY_PAYLOAD_REUSE 로 거부한다', async (_case, changed) => {
      arrangeReplay();
      await expect(service.createFixture(ownerUser, 'tournament-1', { ...request, ...changed }))
        .rejects.toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE' } });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });

    it('저장된 경기에 핀이 없는데 핀을 명시한 요청이면 거부한다', async () => {
      arrangeReplay({ placeProviderId: null, placeProvider: null, placeLatitude: null, placeLongitude: null });
      await expect(service.createFixture(ownerUser, 'tournament-1', { ...request }))
        .rejects.toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE' } });
    });

    // 회귀 방지: 핀 없는 요청은 대회 기본 장소의 id 를 물려받아 저장될 수 있다 — 저장값을 무조건 해시에 넣으면 이 재시도가 새로 깨진다.
    it('핀 없는 재시도는 저장된 경기에 provider id 가 있어도 기존 경기를 돌려준다', async () => {
      arrangeReplay();
      const { venueAddress, venueLatitude, venueLongitude, venueProvider, venueProviderId, ...unpinned } = request;
      void [venueAddress, venueLatitude, venueLongitude, venueProvider, venueProviderId];
      const result = await service.createFixture(ownerUser, 'tournament-1', unpinned);
      expect(result).toMatchObject({ id: 'fixture-1' });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });
  });

  // 요청 고유 키: 번호를 서버가 정하는 요청이 응답 유실로 재전송돼도 같은 경기를 돌려준다.
  describe('createFixture: 요청 고유 키(clientCommandId)', () => {
    const KEY_A = '0b0c6d0e-1111-4a11-8a11-111111111111';
    const KEY_B = '0b0c6d0e-2222-4a22-8a22-222222222222';
    type IdempotencyWhere = { actorUserId: string; action: string; idempotencyKey: string; expiresAt?: { gt: Date } };
    type IdempotencyRow = { actorUserId: string; action: string; resourceType: string; resourceId: string; idempotencyKey: string; payloadHash: string; responseBody: Record<string, unknown>; expiresAt: Date };
    type UpsertArgs = { where: { actorUserId_action_resourceType_resourceId_idempotencyKey: Omit<IdempotencyRow, 'payloadHash' | 'responseBody' | 'expiresAt'> }; create: IdempotencyRow; update: Partial<IdempotencyRow> };

    /**
     * 기록 테이블을 흉내 낸다 — upsert 로 쌓인 행을 findFirst 가 where 로 찾는다(좌표 멱등의 revision 조회는 못 찾는다).
     * 유일 제약(actor·action·type·resourceId·key)은 실제처럼 적용한다: 같은 키면 갱신, 아니면 추가.
     */
    function arrange() {
      const rows: IdempotencyRow[] = [];
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
      prisma.v1TeamMatch.create.mockResolvedValue({ id: 'fixture-1' });
      prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({ ...canonicalDetailsRow().teamMatch, hostTeamId: null, approvedApplicantTeamId: null });
      prisma.v1IdempotencyRecord.upsert.mockImplementation(async ({ where, create, update }: UpsertArgs) => {
        const identity = where.actorUserId_action_resourceType_resourceId_idempotencyKey;
        const existing = rows.find((row) => (Object.keys(identity) as Array<keyof typeof identity>).every((key) => row[key] === identity[key]));
        if (existing) { Object.assign(existing, update); return existing; }
        rows.push({ ...create });
        return create;
      });
      prisma.v1IdempotencyRecord.findFirst.mockImplementation(async ({ where }: { where: IdempotencyWhere }) =>
        rows.find((row) => row.actorUserId === where.actorUserId && row.action === where.action && row.idempotencyKey === where.idempotencyKey
          && (!where.expiresAt || row.expiresAt > where.expiresAt.gt)) ?? null);
      return rows;
    }
    const clientRecords = () => prisma.v1IdempotencyRecord.upsert.mock.calls.map((call: [UpsertArgs]) => call[0].create);
    const request = { groupId: 'group-1', round: 'group_a' } as const;
    // 처음 만든 경기가 번호 1 로 저장된 상태에서, 재전송 때 서버가 그 경기를 상세에서 다시 읽는다.
    const storedFixture = () => ({ ...canonicalDetailsRow(), teamMatch: { ...canonicalDetailsRow().teamMatch, hostTeamId: null, approvedApplicantTeamId: null,
      game: { ...canonicalDetailsRow().teamMatch.game, sides: [{ sideKey: 'HOME', teamId: null }, { sideKey: 'AWAY', teamId: null }], competitionConfigVersionId: null }, competitionConfigVersionId: null } });

    it('번호를 생략한 요청을 같은 키로 다시 보내면 첫 경기를 돌려주고 새 경기·새 번호를 만들지 않는다', async () => {
      const rows = arrange();
      prisma.v1TournamentMatchDetails.aggregate.mockResolvedValue({ _max: { fixtureNumber: 4 } });
      const first = await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(1);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorUserId: 'owner-user-id', action: 'tournament_fixture_client_create', resourceType: 'TEAM_MATCH', resourceId: 'fixture-1', idempotencyKey: `tournament-fixture-client:tournament-1:${KEY_A}` });

      // 응답이 끊겨 다시 누르면 그 사이 다른 경기가 생겨 최대 번호가 6 이 된 상태 — 키 없이 보냈다면 7번 빈 경기가 또 생겼을 것이다.
      prisma.v1TournamentMatchDetails.aggregate.mockResolvedValue({ _max: { fixtureNumber: 6 } });
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(storedFixture());
      const second = await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });

      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(1);
      expect(rows).toHaveLength(1);
      expect(prisma.v1TournamentMatchDetails.aggregate).toHaveBeenCalledTimes(1);
      expect(prisma.v1TournamentMatchDetails.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
        where: { teamMatchId: 'fixture-1', tournamentId: 'tournament-1', teamMatch: { deletedAt: null } },
      }));
      expect(first.fixtureNumber).toBe(5);
      expect(second).toEqual(first);
      // A replay hands back the first response; it is not a second creation to announce.
      expect(notice).toHaveBeenCalledTimes(1);
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
    });

    // 해시 입력에서 필드 하나만 빠져도 그 필드를 바꾼 재전송이 첫 경기로 조용히 재생된다 — 필드마다 한 케이스씩 걸어 빠진 필드 이름이 실패에 드러나게 한다.
    const pinned = { venue: '망원 구장', venueAddress: '서울 마포구', venueLatitude: 37.55, venueLongitude: 126.9, venueProvider: 'kakao', venueProviderId: '555' };
    it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
      ['groupId', {}, { groupId: 'group-2' }],
      ['round', {}, { round: 'group_b' }],
      ['fixtureNumber', {}, { fixtureNumber: 3 }],
      ['legNumber', {}, { legNumber: 2 }],
      ['parentFixtureId', {}, { parentFixtureId: '0b0c6d0e-3333-4a33-8a33-333333333333' }],
      ['homeRegistrationId', {}, { homeRegistrationId: 'reg-1' }],
      ['awayRegistrationId', {}, { awayRegistrationId: 'reg-2' }],
      ['scheduledAt', {}, { scheduledAt: '2026-10-20T10:00:00.000Z' }],
      ['venue', {}, { venue: '망원 구장' }],
      ['venueProviderId', pinned, { ...pinned, venueProviderId: '999' }],
      ['venueAddress', pinned, { ...pinned, venueAddress: '서울 강남구' }],
      ['venueLatitude', pinned, { ...pinned, venueLatitude: 37.56 }],
      ['venueLongitude', pinned, { ...pinned, venueLongitude: 126.91 }],
    ])('같은 키에 %s 만 바뀐 내용이면 409 PAYLOAD_REUSE 이고 새로 만들지 않는다', async (_field, first, changed) => {
      const rows = arrange();
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-x' });
      await service.createFixture(ownerUser, 'tournament-1', { ...request, ...first, clientCommandId: KEY_A });
      await expect(service.createFixture(ownerUser, 'tournament-1', { ...request, ...changed, clientCommandId: KEY_A }))
        .rejects.toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE' } });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(1);
      expect(rows).toHaveLength(1);
    });

    it('대조군: 장소 필드를 공백만 다르게 보낸 재전송은 같은 요청이라 첫 경기를 돌려준다', async () => {
      const rows = arrange();
      await service.createFixture(ownerUser, 'tournament-1', { ...request, ...pinned, clientCommandId: KEY_A });
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(storedFixture());
      const again = await service.createFixture(ownerUser, 'tournament-1', {
        ...request, ...pinned, venueAddress: ' 서울 마포구 ', venueProvider: ' kakao ', clientCommandId: KEY_A,
      });
      expect(again).toMatchObject({ id: 'fixture-1' });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(1);
      expect(rows).toHaveLength(1);
    });

    it('같은 키인데 첫 경기가 지워졌으면 409 RESOURCE_GONE 이고 새 경기를 몰래 만들지 않는다', async () => {
      arrange();
      await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(null);
      await expect(service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A }))
        .rejects.toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_RESOURCE_GONE' } });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(1);
    });

    it('대회 기본 장소는 해시에 들어가지 않는다 — 첫 요청 뒤 대회 장소가 바뀌어도 같은 키·같은 본문은 첫 경기를 돌려준다', async () => {
      const rows = arrange();
      await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ venue: '다른 관리자가 바꾼 구장' }));
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(storedFixture());
      const again = await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      expect(again).toMatchObject({ id: 'fixture-1' });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(1);
      expect(rows).toHaveLength(1);
    });

    it('만료된 기록은 없는 것으로 본다 — 보관 기간(30일, 전역 멱등 계약)이 지난 키는 새 경기를 만들고 새 기록을 남긴다', async () => {
      const rows = arrange();
      await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      expect(rows[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
      rows[0].expiresAt = new Date(Date.now() - 1000);
      prisma.v1TeamMatch.create.mockResolvedValue({ id: 'fixture-2' });
      prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({ ...canonicalDetailsRow().teamMatch, id: 'fixture-2', hostTeamId: null, approvedApplicantTeamId: null });
      await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(2);
      expect(rows.map((row) => row.resourceId)).toEqual(['fixture-1', 'fixture-2']);
      expect(prisma.v1IdempotencyRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ expiresAt: { gt: expect.any(Date) } }),
      }));
    });

    it('처음 돌려준 응답을 그대로 재생한다 — 그 사이 다른 관리자가 번호·일정을 바꿔도 같은 키 재전송 본문은 첫 응답과 같다', async () => {
      const rows = arrange();
      const first = await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      expect(rows[0].responseBody).toEqual(first);
      expect(JSON.parse(JSON.stringify(rows[0].responseBody))).toEqual(rows[0].responseBody);

      const moved = storedFixture();
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce({
        ...moved,
        fixtureNumber: 9,
        teamMatch: { ...moved.teamMatch, startAt: new Date('2026-12-24T09:00:00Z'), updatedAt: new Date('2026-12-01T00:00:00Z') },
      });
      const again = await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });

      expect(again).toEqual(first);
      expect(again.fixtureNumber).not.toBe(9);
      expect(again.scheduledAt).toBeNull();
    });

    it('좌표 재생으로 키를 묶을 때도 그때 돌려준 본문을 저장하고, 같은 키 재전송은 그 본문을 돌려준다', async () => {
      const rows = arrange();
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-x' });
      const numbered = { ...request, fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2', venue: '망원 구장', clientCommandId: KEY_B };
      const stored = canonicalDetailsRow();
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce({ ...stored, teamMatch: { ...stored.teamMatch, placeName: '망원 구장' } });
      const replayed = await service.createFixture(ownerUser, 'tournament-1', numbered);
      expect(rows[0].responseBody).toEqual(replayed);

      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce({ ...stored, fixtureNumber: 7, teamMatch: { ...stored.teamMatch, placeName: '망원 구장' } });
      await expect(service.createFixture(ownerUser, 'tournament-1', numbered)).resolves.toEqual(replayed);
    });

    // 좌표 재생은 이전에 묶어 둔 같은 (경기, 키) 행의 유일 제약과 부딪친다 — 만료 행은 지워지지 않고 남아 있다.
    it('만료된 같은 (경기, 키) 행이 남아 있어도 좌표 재생이 오류 없이 기록을 갱신한다(30일 뒤로)', async () => {
      const rows = arrange();
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-x' });
      const numbered = { ...request, fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2', venue: '망원 구장', clientCommandId: KEY_B };
      const stored = { ...canonicalDetailsRow(), teamMatch: { ...canonicalDetailsRow().teamMatch, placeName: '망원 구장' } };
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue(stored);
      await service.createFixture(ownerUser, 'tournament-1', numbered);
      rows[0].expiresAt = new Date(Date.now() - 1000);

      await expect(service.createFixture(ownerUser, 'tournament-1', numbered)).resolves.toMatchObject({ id: 'fixture-1' });

      expect(rows).toHaveLength(1);
      expect(rows[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
      expect(prisma.v1IdempotencyRecord.upsert).toHaveBeenLastCalledWith(expect.objectContaining({
        where: { actorUserId_action_resourceType_resourceId_idempotencyKey: {
          actorUserId: 'owner-user-id', action: 'tournament_fixture_client_create', resourceType: 'TEAM_MATCH',
          resourceId: 'fixture-1', idempotencyKey: `tournament-fixture-client:tournament-1:${KEY_B}`,
        } },
      }));
    });

    // 번호를 함께 보낸 키 요청이 좌표 멱등으로 재생돼도 키를 그 경기에 묶는다 — 그 뒤 경기가 지워지면 같은 키는 새 경기가 아니라 RESOURCE_GONE.
    it('번호와 키를 함께 보낸 요청이 좌표로 재생되면 키 기록을 남기고, 그 경기가 지워진 뒤 같은 키는 RESOURCE_GONE', async () => {
      const rows = arrange();
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-x' });
      // 좌표 재생은 저장된 경기 내용이 요청과 같아야 한다 — 저장 행(canonicalDetailsRow)의 등록·장소에 맞춘다.
      const numbered = { ...request, fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2', venue: '망원 구장', clientCommandId: KEY_B };
      const stored = canonicalDetailsRow();
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce({ ...stored, teamMatch: { ...stored.teamMatch, placeName: '망원 구장' } });
      const replayed = await service.createFixture(ownerUser, 'tournament-1', numbered);
      expect(replayed).toMatchObject({ id: 'fixture-1' });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ resourceId: stored.teamMatchId, idempotencyKey: `tournament-fixture-client:tournament-1:${KEY_B}` });

      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(null);
      await expect(service.createFixture(ownerUser, 'tournament-1', numbered))
        .rejects.toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_RESOURCE_GONE' } });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });

    describe('첫 요청 뒤 홈 팀 등록이 취소된 경우', () => {
      const withTeams = { ...request, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2' };
      const confirmed = () => ['reg-1', 'reg-2'].map((id) => ({ id, teamId: `team-${id}`, team: { id: `team-${id}`, name: id }, players: [] }));

      it('같은 키 재전송은 등록 검증보다 먼저 첫 경기를 재생한다', async () => {
        const rows = arrange();
        prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-x' });
        prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmed());
        await service.createFixture(ownerUser, 'tournament-1', { ...withTeams, clientCommandId: KEY_A });
        prisma.v1TournamentRegistration.findFirst.mockResolvedValue(null);
        prisma.v1TournamentMatchDetails.findFirst.mockResolvedValueOnce(storedFixture());
        const again = await service.createFixture(ownerUser, 'tournament-1', { ...withTeams, clientCommandId: KEY_A });
        expect(again).toMatchObject({ id: 'fixture-1' });
        expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(1);
        expect(rows).toHaveLength(1);
      });

      it('대조군: 키 없는 요청은 그대로 HOME_REGISTRATION_INVALID 로 거절된다', async () => {
        arrange();
        prisma.v1TournamentRegistration.findFirst.mockResolvedValue(null);
        await expect(service.createFixture(ownerUser, 'tournament-1', withTeams))
          .rejects.toMatchObject({ response: { code: 'HOME_REGISTRATION_INVALID' } });
        expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
      });

      it('대조군: 키는 있어도 기록이 없는 첫 요청이면 등록 검증이 그대로 걸린다', async () => {
        const rows = arrange();
        prisma.v1TournamentRegistration.findFirst.mockResolvedValue(null);
        await expect(service.createFixture(ownerUser, 'tournament-1', { ...withTeams, clientCommandId: KEY_A }))
          .rejects.toMatchObject({ response: { code: 'HOME_REGISTRATION_INVALID' } });
        expect(rows).toHaveLength(0);
      });

      it('같은 키에 본문이 다르면 사전 재생 조회에서도 PAYLOAD_REUSE 로 거절한다', async () => {
        arrange();
        prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-x' });
        prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmed());
        await service.createFixture(ownerUser, 'tournament-1', { ...withTeams, clientCommandId: KEY_A });
        prisma.v1TournamentRegistration.findFirst.mockResolvedValue(null);
        await expect(service.createFixture(ownerUser, 'tournament-1', { ...withTeams, round: 'group_b', clientCommandId: KEY_A }))
          .rejects.toMatchObject({ response: { code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE' } });
      });
    });

    it('대조군: 키 없이 두 번 보내면 매번 새 경기를 만들고 기록을 남기지 않는다', async () => {
      arrange();
      prisma.v1TournamentMatchDetails.aggregate.mockResolvedValueOnce({ _max: { fixtureNumber: 4 } }).mockResolvedValueOnce({ _max: { fixtureNumber: 5 } });
      await service.createFixture(ownerUser, 'tournament-1', { ...request });
      await service.createFixture(ownerUser, 'tournament-1', { ...request });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(2);
      expect(clientRecords()).toEqual([]);
    });

    it('대조군: 다른 키는 새 경기를 만들고 각자 자기 키로 기록한다', async () => {
      arrange();
      await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_B });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(2);
      expect(clientRecords().map((row: IdempotencyRow) => row.idempotencyKey)).toEqual([
        `tournament-fixture-client:tournament-1:${KEY_A}`,
        `tournament-fixture-client:tournament-1:${KEY_B}`,
      ]);
    });

    it('대조군: 다른 대회에서 같은 키를 써도 서로 독립이다', async () => {
      arrange();
      prisma.v1Tournament.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => tournamentRow({ id: where.id }));
      await service.createFixture(ownerUser, 'tournament-1', { ...request, clientCommandId: KEY_A });
      await service.createFixture(ownerUser, 'tournament-2', { ...request, clientCommandId: KEY_A });
      expect(prisma.v1TeamMatch.create).toHaveBeenCalledTimes(2);
      expect(clientRecords().map((row: IdempotencyRow) => row.idempotencyKey)).toEqual([
        `tournament-fixture-client:tournament-1:${KEY_A}`,
        `tournament-fixture-client:tournament-2:${KEY_A}`,
      ]);
    });
  });

  // W9-V2 — 저장되는 팀매치 제목도 화면과 같은 경기 이름을 쓴다(조별은 조 이름 + 라운드, 결선은 라운드만).
  it.each([
    ['조별 경기', { groupId: 'group-1', round: '조별 2라운드', fixtureNumber: 1 }, '테스트 대회 · A조 · 조별 2라운드 1'],
    ['조 없는 결선 2차전', { round: '4강', fixtureNumber: 3, legNumber: 2 }, '테스트 대회 · 4강 2차 3'],
  ])('createFixture: %s 의 팀매치 제목', async (_case, dto, title) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({
      ...canonicalDetailsRow().teamMatch,
      hostTeamId: null,
      approvedApplicantTeamId: null,
    });

    await service.createFixture(ownerUser, 'tournament-1', dto);

    expect(prisma.v1TeamMatch.create.mock.calls.map((call: [{ data: { title: string } }]) => call[0].data.title)).toEqual([title]);
  });

  it('createFixture: missing canonical parent is rejected', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue(null);
    await expect(
      service.createFixture(ownerUser, 'tournament-1', {
        parentFixtureId: 'legacy-parent',
        round: 'semi_final',
        fixtureNumber: 1,
      }),
    ).rejects.toMatchObject({ response: { code: 'PARENT_MATCH_NOT_FOUND' } });
  });

  // ─── 명단 등번호·이름이 경기 참가자로 이어지는가 (Task 167 A1) ─────────────────
  //
  // 여기가 대회 경기의 참가자가 만들어지는 **유일한 자리**다. 받는 쪽
  // (`createFromSourceInTransaction`)은 진작에 `jerseyNumber` 를 썼는데 **보내는 쪽만
  // 비어 있어서**, 팀장이 명단에 넣은 번호가 경기로 이어지지 않았다.

  /** 홈·어웨이 각 1명씩 명단이 있는 대진을 만드는 준비. */
  function arrangeFixtureWithRoster(options: {
    jerseysByPlayerId?: Array<{ id: string; jersey_number: number | null }>;
    homeNickname?: string | null;
  } = {}) {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ id: 'reg-home' });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      {
        id: 'reg-home',
        teamId: 'team-home',
        team: { id: 'team-home', name: '홈 팀' },
        players: [
          {
            id: 'player-home',
            userId: 'user-home',
            realName: '홍길동',
            registrationId: 'reg-home',
            user: {
              profile:
                options.homeNickname === undefined
                  ? { nickname: '길동이', displayName: null }
                  : { nickname: options.homeNickname, displayName: null },
            },
          },
        ],
      },
      {
        id: 'reg-away',
        teamId: 'team-away',
        team: { id: 'team-away', name: '어웨이 팀' },
        players: [
          {
            id: 'player-away',
            userId: 'user-away',
            realName: '김철수',
            registrationId: 'reg-away',
            user: { profile: { nickname: '철수', displayName: null } },
          },
        ],
      },
    ]);
    prisma.v1TournamentPlayer.findMany.mockResolvedValue([
      { id: 'player-home', registrationId: 'reg-home', userId: 'user-home', removedAt: null },
      { id: 'player-away', registrationId: 'reg-away', userId: 'user-away', removedAt: null },
    ]);
    prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({
      ...canonicalDetailsRow().teamMatch,
      hostTeamId: 'team-home',
      approvedApplicantTeamId: 'team-away',
      game: {
        ...canonicalDetailsRow().teamMatch.game,
        sides: [
          { id: 'side-home', sideKey: 'HOME', teamId: 'team-home' },
          { id: 'side-away', sideKey: 'AWAY', teamId: 'team-away' },
        ],
      },
    });
    prisma.$queryRaw.mockResolvedValue(options.jerseysByPlayerId ?? []);
  }

  /** `createFromSourceInTransaction` 에 넘어간 참가자 배열. */
  function participantsSent() {
    const call = games.createFromSourceInTransaction.mock.calls.at(-1);
    return (call?.[1] as { participants: Array<Record<string, unknown>> }).participants;
  }

  it('명단에 적은 등번호가 경기 참가자로 넘어간다', async () => {
    arrangeFixtureWithRoster({
      jerseysByPlayerId: [
        { id: 'player-home', jersey_number: 7 },
        { id: 'player-away', jersey_number: 10 },
      ],
    });

    await service.createFixture(ownerUser, 'tournament-1', {
      groupId: 'group-1',
      round: 'group_a',
      fixtureNumber: 1,
      homeRegistrationId: 'reg-home',
      awayRegistrationId: 'reg-away',
    } as never);

    expect(participantsSent()).toEqual([
      expect.objectContaining({ sourceParticipantId: 'player-home', jerseyNumber: 7 }),
      expect.objectContaining({ sourceParticipantId: 'player-away', jerseyNumber: 10 }),
    ]);
  });

  it('번호를 안 단 선수는 번호 없이 간다 — 0 으로 채우지 않는다', async () => {
    // 맵에 아예 없는 것이 "번호 없음" 이다. `?? 0` 같은 폴백을 넣으면 **아무도 안 단 번호가
    // 전원 0 번**이 되어 명단과 어긋난다.
    arrangeFixtureWithRoster({ jerseysByPlayerId: [{ id: 'player-home', jersey_number: 7 }] });

    await service.createFixture(ownerUser, 'tournament-1', {
      groupId: 'group-1',
      round: 'group_a',
      fixtureNumber: 1,
      homeRegistrationId: 'reg-home',
      awayRegistrationId: 'reg-away',
    } as never);

    const sent = participantsSent();
    expect(sent[0]).toMatchObject({ sourceParticipantId: 'player-home', jerseyNumber: 7 });
    expect(sent[1].jerseyNumber).toBeUndefined();
  });

  it('참가자 이름은 닉네임이다 — 실명을 경기 기록에 싣지 않는다', async () => {
    // 정본 §3: "명단은 등번호 + 이름(닉네임)", 명단 공개도 등번호·이름. 실명은 자격
    // 가드에만 쓰라고 받은 값이라 관전 화면까지 흐르면 안 된다.
    arrangeFixtureWithRoster();

    await service.createFixture(ownerUser, 'tournament-1', {
      groupId: 'group-1',
      round: 'group_a',
      fixtureNumber: 1,
      homeRegistrationId: 'reg-home',
      awayRegistrationId: 'reg-away',
    } as never);

    const sent = participantsSent();
    expect(sent[0].displayNameSnapshot).toBe('길동이');
    expect(sent[0].displayNameSnapshot).not.toBe('홍길동');
  });

  /**
   * **폴백은 실명이 아니라 `'팀원'` 이다.** 예전엔 실명으로 떨어뜨리며 "이름 없는 참가자보다
   * 낫다"고 정당화했는데, 스키마상 이 폴백의 실제 발동 조건은 **프로필 행 부재** 하나뿐이고
   * (`V1TournamentPlayer.userId` non-null · `V1UserProfile.nickname` non-null),
   * **읽는 쪽 게이팅도 정확히 그 조건에서 스냅샷을 그대로 반환한다** — 두 폴백이 같은
   * 구멍으로 함께 뚫려 방어가 되지 않았다. 팀 매치 쪽이 이미 `'팀원'` 이고 그쪽이 맞다.
   */
  it('닉네임이 없으면 팀원으로 폴백한다 — 실명을 스냅샷에 남기지 않는다', async () => {
    arrangeFixtureWithRoster({ homeNickname: null });

    await service.createFixture(ownerUser, 'tournament-1', {
      groupId: 'group-1',
      round: 'group_a',
      fixtureNumber: 1,
      homeRegistrationId: 'reg-home',
      awayRegistrationId: 'reg-away',
    } as never);

    expect(participantsSent()[0].displayNameSnapshot).toBe('팀원');
    expect(participantsSent()[0].displayNameSnapshot).not.toBe('홍길동');
  });

  it('createFixture: missing source pin rejects before fixture persistence', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(tournamentRow())
      .mockResolvedValueOnce(tournamentRow({ competitionConfigVersionId: '' }));

    await expect(
      service.createFixture(ownerUser, 'tournament-1', {
        round: 'group_a',
        fixtureNumber: 2,
      }),
    ).rejects.toMatchObject({ response: { code: 'COMPETITION_CONFIG_REQUIRED' } });

    expect(games.createFromSourceInTransaction).not.toHaveBeenCalled();
  });

  it('recordResult: rejects the generic tournament result writer without persistence', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);

    await expect(
      service.recordResult(ownerUser, 'fixture-1', { homeScore: 2, awayScore: 1 }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_RESULT_DERIVED_ONLY' } });

    expect(prisma.v1Game.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('deleteFixtureResult: rejects legacy result deletion without persistence', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);

    await expect(service.deleteFixtureResult(ownerUser, 'fixture-1')).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_RESULT_DERIVED_ONLY' },
    });

    expect(prisma.v1Game.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });


  // AGF-3: createFixture — 같은 팀 홈/어웨이 배정 차단
  it('createFixture: same team for home and away → 400 FIXTURE_SAME_TEAM', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
    // 동일 registrationId에 대한 confirmed 등록 mock
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(
      registrationRow({ id: 'reg-1' }),
    );

    await expect(
      service.createFixture(ownerUser, 'tournament-1', {
        groupId: 'group-1',
        round: 'group_a',
        fixtureNumber: 1,
        homeRegistrationId: 'reg-1',
        awayRegistrationId: 'reg-1',
      }),
    ).rejects.toMatchObject({ response: { code: 'FIXTURE_SAME_TEAM' } });
  });

  // ─── recalculateStandings ─────────────────────────────────────────────────
  // R3 §4-3단계: 순위 계산 입력을 V1Game.currentOfficialRevision(신규 경로)에서
  // 읽는다 -- 별도 legacy result row 없이도 동작해야 한다.

  it('recalculateStandings: 2 fixtures(백필된 nested score) → wins/draws/losses/points/position 올바르게 집계', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());

    // group A 2팀, 1 경기 결과: reg-1 이김 (2:1) → reg-1 3점, reg-2 0점.
    // GAME_BACKFILL이 쓰는 nested { regulation, penalty } 형태로 스코어를 준다.
    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      {
        ...groupRow(),
        groupTeams: [
          { registrationId: 'reg-1' },
          { registrationId: 'reg-2' },
        ],

      },
    ]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalStandingsDetail(
        gameOfficialResultRow({
          currentOfficialRevision: {
            id: 'revision-1',
            state: 'OFFICIAL',
            score: { regulation: { home: 2, away: 1 }, penalty: null, goals: [], incomplete: false },
            officialAt: new Date('2026-06-14T00:00:00Z'),
            createdAt: new Date('2026-06-14T00:00:00Z'),
            updatedAt: new Date('2026-06-14T00:00:00Z'),
          },
        }),
      ),
    ]);
    prisma.v1TournamentStanding.createMany.mockResolvedValue({ count: 2 });

    const summary = await service.recalculateStandings(ownerUser, 'tournament-1');

    expect(summary).toMatchObject({ tournamentId: 'tournament-1', groupCount: 1 });

    // position=1 팀은 reg-1 (승점 3, position=1)
    const createdRows = ((prisma.v1TournamentStanding.createMany as jest.Mock).mock.calls[0]?.[0]?.data ?? []) as Array<Record<string, unknown>>;
    const pos1 = createdRows.find((r) => r.position === 1);
    const pos2 = createdRows.find((r) => r.position === 2);
    expect(pos1).toMatchObject({ registrationId: 'reg-1', points: 3, wins: 1 });
    expect(pos2).toMatchObject({ registrationId: 'reg-2', points: 0, losses: 1 });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalled();

    // 불변식(§7.1): recalculateAndUpsertGroupStandings가 호출되는 경로는 같은 tx에서
    // recalculateAndUpsertOverallStandings도 호출해야 한다 — 조별 화면과 통합 화면이
    // 어긋나지 않도록. 같은 승자(reg-1, 승점 3)가 통합 순위에도 반영되었는지 확인.
    const overallRows = ((prisma.v1TournamentOverallStanding.createMany as jest.Mock).mock.calls[0]?.[0]?.data ?? []) as Array<Record<string, unknown>>;
    expect(overallRows.length).toBe(2);
    const overallPos1 = overallRows.find((r) => r.position === 1);
    expect(overallPos1).toMatchObject({
      tournamentId: 'tournament-1',
      registrationId: 'reg-1',
      points: 3,
      wins: 1,
    });
  });

  it('recalculateStandings: draw fixture(라이브 종료된 평평한 score) → both teams get 1 point', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());

    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      {
        ...groupRow(),
        groupTeams: [{ registrationId: 'reg-1' }, { registrationId: 'reg-2' }],

      },
    ]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalStandingsDetail(
        gameOfficialResultRow({
          currentOfficialRevision: {
            id: 'revision-2',
            state: 'OFFICIAL',
            score: { home: 1, away: 1 },
            officialAt: new Date('2026-06-14T00:00:00Z'),
            createdAt: new Date('2026-06-14T00:00:00Z'),
            updatedAt: new Date('2026-06-14T00:00:00Z'),
          },
        }),
      ),
    ]);
    prisma.v1TournamentStanding.createMany.mockResolvedValue({ count: 2 });

    await service.recalculateStandings(ownerUser, 'tournament-1');

    const createdRows = ((prisma.v1TournamentStanding.createMany as jest.Mock).mock.calls[0]?.[0]?.data ?? []) as Array<Record<string, unknown>>;
    for (const row of createdRows) {
      // 무승부이므로 양 팀 모두 points=1, draws=1
      expect(row.points).toBe(1);
      expect(row.draws).toBe(1);
    }
  });

  it('recalculateStandings: VOID로 무효화된 결과는 순위 계산에서 제외된다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());

    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      {
        ...groupRow(),
        groupTeams: [{ registrationId: 'reg-1' }, { registrationId: 'reg-2' }],

      },
    ]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalStandingsDetail(
        gameOfficialResultRow({
          currentOfficialRevision: {
            id: 'revision-void',
            state: 'VOID',
            score: { home: 2, away: 1 },
            officialAt: null,
            createdAt: new Date('2026-06-14T00:00:00Z'),
            updatedAt: new Date('2026-06-14T00:00:00Z'),
          },
        }),
      ),
    ]);
    prisma.v1TournamentStanding.createMany.mockResolvedValue({ count: 2 });

    await service.recalculateStandings(ownerUser, 'tournament-1');

    // 경기 없음과 동일 — 둘 다 0승0무0패, seeded draw로만 순서가 갈린다.
    const createdRows = ((prisma.v1TournamentStanding.createMany as jest.Mock).mock.calls[0]?.[0]?.data ?? []) as Array<Record<string, unknown>>;
    for (const row of createdRows) {
      expect(row).toMatchObject({ points: 0, wins: 0, draws: 0, losses: 0 });
    }
  });

  it('recalculateStandings: canonical TeamMatch가 없는 legacy fixture 결과는 순위에 포함하지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());

    // canonical Details 조회에 포함되지 않은 legacy fixture의 result는 읽지 않는다.
    // 이 모양이 남아 있어도 canonical migration이 완료되기 전에는 순위를 조용히
    // 재구성하지 않고, 양 팀의 초기 0점만 유지해야 한다.
    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      {
        ...groupRow(),
        groupTeams: [{ registrationId: 'reg-1' }, { registrationId: 'reg-2' }],

      },
    ]);
    prisma.v1TournamentStanding.createMany.mockResolvedValue({ count: 2 });

    await service.recalculateStandings(ownerUser, 'tournament-1');

    const createdRows = ((prisma.v1TournamentStanding.createMany as jest.Mock).mock.calls[0]?.[0]?.data ?? []) as Array<Record<string, unknown>>;
    const home = createdRows.find((r) => r.registrationId === 'reg-1');
    const away = createdRows.find((r) => r.registrationId === 'reg-2');
    expect(home).toMatchObject({ points: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0 });
    expect(away).toMatchObject({ points: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0 });
  });

  it('recalculateStandings: 새 경로 OFFICIAL 리비전과 레거시 result가 둘 다 있으면 새 경로 스코어가 이긴다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());

    // canonical Details 경로는 1:1 무승부를 제공한다. 남아 있는 legacy fixture
    // 모양의 result가 달라도 canonical 결과만 집계해야 한다.
    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      {
        ...groupRow(),
        groupTeams: [{ registrationId: 'reg-1' }, { registrationId: 'reg-2' }],

      },
    ]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalStandingsDetail(
        gameOfficialResultRow({
          currentOfficialRevision: {
            id: 'revision-priority',
            state: 'OFFICIAL',
            score: { home: 1, away: 1 },
            officialAt: new Date('2026-06-14T00:00:00Z'),
            createdAt: new Date('2026-06-14T00:00:00Z'),
            updatedAt: new Date('2026-06-14T00:00:00Z'),
          },
        }),
      ),
    ]);
    prisma.v1TournamentStanding.createMany.mockResolvedValue({ count: 2 });

    await service.recalculateStandings(ownerUser, 'tournament-1');

    const createdRows = ((prisma.v1TournamentStanding.createMany as jest.Mock).mock.calls[0]?.[0]?.data ?? []) as Array<Record<string, unknown>>;
    for (const row of createdRows) {
      expect(row).toMatchObject({ points: 1, draws: 1, goalsFor: 1 });
    }
  });

  it('recalculateStandings: complete tie → seeded draw decides the full position order (TB-4)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());

    // 3팀 모두 0점 0골 — 완전 동점
    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      {
        ...groupRow(),
        groupTeams: [
          { registrationId: 'reg-c' },
          { registrationId: 'reg-a' },
          { registrationId: 'reg-b' },
        ],
 // 경기 없음
      },
    ]);
    prisma.v1TournamentStanding.createMany.mockResolvedValue({ count: 3 });

    await service.recalculateStandings(ownerUser, 'tournament-1');

    const createdRows = ((prisma.v1TournamentStanding.createMany as jest.Mock).mock.calls[0]?.[0]?.data ?? []) as Array<Record<string, unknown>>;
    expect(createdRows).toEqual([
      expect.objectContaining({ position: 1, registrationId: 'reg-b' }),
      expect.objectContaining({ position: 2, registrationId: 'reg-c' }),
      expect.objectContaining({ position: 3, registrationId: 'reg-a' }),
    ]);
  });

  // ─── getBracket ───────────────────────────────────────────────────────────

  it('getBracket: tournament not found → 404', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await expect(service.getBracket(ownerUser, 'ghost')).rejects.toThrow(NotFoundException);
  });

  it('getBracket: an empty canonical competition returns no fixtures', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    expect((await service.getBracket(ownerUser, 'tournament-1')).fixtures).toEqual([]);
  });

  it('getBracket: canonical Details without a TeamMatch game fails typed', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalBracketRow({
        teamMatch: { ...canonicalDetailsRow().teamMatch, videos: [], game: null },
      }),
    ]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    await expect(service.getBracket(ownerUser, 'tournament-1')).rejects.toMatchObject({
      response: {
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        details: { teamMatchIds: ['fixture-1'] },
      },
    });
  });

  it('getBracket: canonical tournament TeamMatch without Details fails closed', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([{ id: 'orphan-match' }]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    await expect(service.getBracket(ownerUser, 'tournament-1')).rejects.toMatchObject({
      response: {
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        details: { teamMatchIds: ['orphan-match'] },
      },
    });
  });

  it('getBracket: null-kind tournament also rejects canonical TeamMatch without Details', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ kind: null }));
    prisma.v1TournamentGroup.findMany.mockResolvedValue([]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([{ id: 'orphan-match' }]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    await expect(service.getBracket(ownerUser, 'tournament-1')).rejects.toMatchObject({
      response: {
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        details: { teamMatchIds: ['orphan-match'] },
      },
    });
  });

  it('getBracket: canonical TeamMatch with an unsupported Game source fails closed', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalBracketRow({
        teamMatch: {
          ...canonicalDetailsRow().teamMatch,
          videos: [],
          game: {
            ...canonicalDetailsRow().teamMatch.game,
            sourceType: 'COMPETITION_FIXTURE',
            teamMatchId: 'fixture-1',
          },
        },
      }),
    ]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    await expect(service.getBracket(ownerUser, 'tournament-1')).rejects.toMatchObject({
      response: {
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        details: { teamMatchIds: ['fixture-1'] },
      },
    });
  });

  it.each([
    ['deleted canonical TeamMatch', { deletedAt: new Date('2026-06-15T00:00:00Z') }],
    ['canonical TeamMatch owned by another tournament', { tournamentId: 'other-tournament' }],
  ])('getBracket: %s fails closed', async (_label, teamMatchOverride) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalBracketRow({
        teamMatch: {
          ...canonicalDetailsRow().teamMatch,
          ...teamMatchOverride,
          videos: [],
        },
      }),
    ]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    await expect(service.getBracket(ownerUser, 'tournament-1')).rejects.toMatchObject({
      response: {
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        details: { teamMatchIds: ['fixture-1'] },
      },
    });
  });

  it('getBracket: named diagram color is stable even without preliminary standings', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue({ ...tournamentRow(), multiFinals: { finals: [{name:'챔피언',colorIndex:7,rules:[],thirdPlace:false}] } });
    prisma.v1TournamentGroup.findMany.mockResolvedValue([{ ...groupRow({id:'named',name:'결승',phase:'final',sortOrder:0}), bracketTrack:'챔피언',groupTeams:[],byeSlots:[] }]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);
    const result = await service.getBracket(ownerUser,'tournament-1');
    expect(result.groups[0]).toMatchObject({bracketColorIndex:7,bracketTrack:'챔피언'});
  });

  it('getBracket: displays third-place before final without rewriting stored groups', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    const groups = [
      { ...groupRow({ id: 'final', name: '결승', phase: 'final', sortOrder: 0 }), groupTeams: [], byeSlots: [] },
      { ...groupRow({ id: 'third', name: '3·4위전', phase: 'third_place', sortOrder: 99 }), groupTeams: [], byeSlots: [] },
      { ...groupRow({ id: 'semi', name: '4강', phase: 'semi', sortOrder: 100 }), groupTeams: [], byeSlots: [] },
    ];
    const before = JSON.stringify(groups);
    prisma.v1TournamentGroup.findMany.mockResolvedValue(groups);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);
    const result = await service.getBracket(ownerUser, 'tournament-1');
    expect(result.groups.map(group => group.name)).toEqual(['4강', '3·4위전', '결승']);
    expect(JSON.stringify(groups)).toBe(before);
    expect(prisma.v1TournamentGroup.create).not.toHaveBeenCalled();
    expect(prisma.v1TournamentMatchDetails.update).not.toHaveBeenCalled();
  });

  it('getBracket: returns groups/fixtures/standings structure', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      {
        ...groupRow(),
        groupTeams: [
          {
            id: 'gt-1',
            groupId: 'group-1',
            registrationId: 'reg-1',
            sortOrder: 0,
            createdAt: new Date('2026-06-14T00:00:00Z'),
            registration: { team: { name: '서울 FC' } },
          },
        ],
      },
    ]);
    const canonicalResultRow = canonicalBracketRow({
      teamMatch: {
        ...canonicalDetailsRow().teamMatch,
        videos: [],
        game: {
          ...gameOfficialResultRow(),
          state: 'ENDED',
          sourceType: 'TEAM_MATCH',
        },
      },
    });
    // The response is keyed by the stable TeamMatch UUID even if an expand/read
    // query ever returns the same canonical row twice.
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([canonicalResultRow, canonicalResultRow]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([
      {
        id: 'standing-1',
        groupId: 'group-1',
        registrationId: 'reg-1',
        points: 3,
        wins: 1,
        draws: 0,
        losses: 0,
        goalsFor: 2,
        goalsAgainst: 1,
        position: 1,
        recalculatedAt: new Date('2026-06-14T00:00:00Z'),
        registration: { team: { name: '서울 FC' } },
      },
    ]);

    const result = await service.getBracket(ownerUser, 'tournament-1');

    expect(result).toHaveProperty('groups');
    expect(result).toHaveProperty('fixtures');
    expect(result).toHaveProperty('standings');
    expect(result.groups).toHaveLength(1);
    expect(result.fixtures).toHaveLength(1);
    // 신규 경로(V1Game.currentOfficialRevision)에서 조립된 result — 레거시 필드 형태
    // (homeScore/awayScore/hasPenalty/homePenaltyScore/awayPenaltyScore/goals) 그대로.
    expect(result.fixtures[0].result).toMatchObject({
      homeScore: 2,
      awayScore: 1,
      hasPenalty: false,
      homePenaltyScore: null,
      awayPenaltyScore: null,
      note: null,
      goals: [],
    });
    expect(result.standings[0]).toMatchObject({
      registrationId: 'reg-1',
      points: 3,
      position: 1,
      goalDifference: 1,
    });

    // advanceCount is surfaced on group
    expect(result.groups[0]).toMatchObject({ advanceCount: null });

    // teamName fields are populated (not raw UUIDs)
    expect(result.groups[0].groupTeams[0]).toMatchObject({
      registrationId: 'reg-1',
      teamName: '서울 FC',
    });
    expect(result.fixtures[0]).toMatchObject({
      homeRegistrationId: 'reg-1',
      homeTeamName: '서울 FC',
      awayRegistrationId: 'reg-2',
      awayTeamName: '부산 SC',
    });
    expect(result.standings[0]).toMatchObject({
      registrationId: 'reg-1',
      teamName: '서울 FC',
    });
  });

  it('getBracket: TBD when registration is null', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([
      { ...groupRow(), groupTeams: [] },
    ]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalBracketRow({
        homeRegistrationId: null,
        awayRegistrationId: null,
        homeRegistration: null,
        awayRegistration: null,
        teamMatch: {
          ...canonicalDetailsRow().teamMatch,
          videos: [],
          // TBD registrations are valid canonical rows; the TeamMatch game
          // still exists and remains the authoritative source.
          game: {
            ...canonicalDetailsRow().teamMatch.game,
            sourceType: 'TEAM_MATCH',
            state: 'SCHEDULED',
            participants: [],
            events: [],
            currentOfficialRevision: null,
          },
        },
      }),
    ]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    const result = await service.getBracket(ownerUser, 'tournament-1');

    expect(result.fixtures[0]).toMatchObject({
      homeTeamName: 'TBD',
      awayTeamName: 'TBD',
    });
  });

  it('getBracket: 정정(CORRECTION)으로 취소된 골은 goals[]에서 빠진다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([{ ...groupRow(), groupTeams: [] }]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      canonicalBracketRow({
        teamMatch: {
          ...canonicalDetailsRow().teamMatch,
          videos: [],
          game: {
            ...gameOfficialResultRow({
          participants: [{ id: 'participant-1', sideId: 'side-home', displayNameSnapshot: '김선수' }],
          // event-goal-1 은 나중에 event-correction-1(reversesEventId로 되돌림)에 의해
          // 취소됐다 -- type: 'GOAL' 필터만으로는 CORRECTION 자체가 GOAL이 아니라서 걸러지지
          // 않는다(이 저장소에서 이미 한 번 샌 버그와 동일한 함정). event-goal-2는 유효.
          events: [
            {
              id: 'event-goal-1',
              type: 'GOAL',
              sideId: 'side-home',
              participantId: 'participant-1',
              clockMs: 60_000,
              reversesEventId: null,
            },
            {
              id: 'event-correction-1',
              type: 'CORRECTION',
              sideId: 'side-home',
              participantId: null,
              clockMs: 65_000,
              reversesEventId: 'event-goal-1',
            },
            {
              id: 'event-goal-2',
              type: 'GOAL',
              sideId: 'side-away',
              participantId: null,
              clockMs: 120_000,
              reversesEventId: null,
            },
          ],
            }),
            state: 'ENDED',
            sourceType: 'TEAM_MATCH',
          },
        },
      }),
    ]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);

    const result = await service.getBracket(ownerUser, 'tournament-1');

    expect(result.fixtures[0].result?.goals).toEqual([
      expect.objectContaining({ id: 'event-goal-2', team: 'away', playerId: null }),
    ]);
    expect(result.fixtures[0].result?.goals).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'event-goal-1' })]),
    );
  });

  it('getBracket: slimmer query skips participants/events for SCHEDULED games and batches hydration only for needed games', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1TournamentGroup.findMany.mockResolvedValue([{ ...groupRow(), groupTeams: [] }]);
    const scheduled = canonicalBracketRow({
      teamMatchId: 'fx-sched',
      teamMatch: {
        ...canonicalDetailsRow().teamMatch,
        id: 'fx-sched',
        videos: [],
        game: {
          ...canonicalDetailsRow().teamMatch.game,
          id: 'game-sched',
          teamMatchId: 'fx-sched',
          state: 'SCHEDULED',
          currentOfficialRevision: null,
        },
      },
    });
    const officialSnapshot = canonicalBracketRow({
      teamMatchId: 'fx-snap',
      fixtureNumber: 2,
      teamMatch: {
        ...canonicalDetailsRow().teamMatch,
        id: 'fx-snap',
        videos: [],
        game: {
          id: 'game-snap',
          sourceType: 'TEAM_MATCH',
          teamMatchId: 'fx-snap',
          state: 'ENDED',
          version: 4,
          _count: { events: 1 },
          resultRevisions: [],
          sides: [
            { id: 'side-home', sideKey: 'HOME' },
            { id: 'side-away', sideKey: 'AWAY' },
          ],
          currentOfficialRevision: {
            id: 'rev-snap',
            state: 'OFFICIAL',
            score: { home: 1, away: 0 },
            goalEvents: [
              { id: 'goal-snap', sideId: 'side-home', participantId: 'part-1', minute: 12, period: 1, ownGoal: false, playerNameSnapshot: null },
            ],
            officialAt: new Date('2026-06-14T00:00:00Z'),
            createdAt: new Date('2026-06-14T00:00:00Z'),
            updatedAt: new Date('2026-06-14T00:00:00Z'),
          },
        },
      },
    });
    const officialLegacy = canonicalBracketRow({
      teamMatchId: 'fx-leg',
      fixtureNumber: 3,
      teamMatch: {
        ...canonicalDetailsRow().teamMatch,
        id: 'fx-leg',
        videos: [],
        game: {
          id: 'game-leg',
          sourceType: 'TEAM_MATCH',
          teamMatchId: 'fx-leg',
          state: 'ENDED',
          version: 4,
          _count: { events: 1 },
          resultRevisions: [],
          sides: [
            { id: 'side-home', sideKey: 'HOME' },
            { id: 'side-away', sideKey: 'AWAY' },
          ],
          currentOfficialRevision: {
            id: 'rev-leg',
            state: 'OFFICIAL',
            score: { home: 0, away: 2 },
            goalEvents: null,
            officialAt: new Date('2026-06-14T00:00:00Z'),
            createdAt: new Date('2026-06-14T00:00:00Z'),
            updatedAt: new Date('2026-06-14T00:00:00Z'),
          },
        },
      },
    });
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([scheduled, officialSnapshot, officialLegacy]);
    prisma.v1TournamentStanding.findMany.mockResolvedValue([]);
    prisma.v1GameParticipant.findMany.mockResolvedValue([
      { id: 'part-1', gameId: 'game-snap', sideId: 'side-home', userId: 'u-1', displayNameSnapshot: '김골' },
      { id: 'part-2', gameId: 'game-leg', sideId: 'side-away', userId: null, displayNameSnapshot: '박레거시' },
    ]);
    prisma.v1GameEvent.findMany.mockResolvedValue([
      {
        id: 'ev-leg-1',
        gameId: 'game-leg',
        type: 'GOAL',
        sideId: 'side-away',
        participantId: 'part-2',
        clockMs: 300_000,
        reversesEventId: null,
        payload: null,
        sequence: 1,
        correctsEventId: null,
      },
    ]);

    prisma.v1User.findMany.mockResolvedValue([{ id: 'u-1', profile: { realName: '김실명' } }]);

    const result = await service.getBracket(ownerUser, 'tournament-1');

    expect(prisma.v1GameParticipant.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1GameParticipant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { gameId: { in: ['game-snap', 'game-leg'] } },
      }),
    );
    // 골 복원용 1번 + 기록 있는 경기의 살아 있는 기록 판정 1번.
    expect(prisma.v1GameEvent.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.v1GameEvent.findMany).toHaveBeenNthCalledWith(1,
      expect.objectContaining({
        where: expect.objectContaining({ gameId: { in: ['game-leg'] } }),
      }),
    );
    expect(result.fixtures.find((f) => f.id === 'fx-sched')?.result).toBeNull();
    expect(result.fixtures.find((f) => f.id === 'fx-snap')?.result?.goals).toEqual([
      { id: 'goal-snap', team: 'home', playerId: 'part-1', playerName: '김골', playerUserId: 'u-1', playerRealName: '김실명', minute: 12 },
    ]);
    expect(result.fixtures.find((f) => f.id === 'fx-leg')?.result?.goals).toEqual([
      { id: 'ev-leg-1', team: 'away', playerId: 'part-2', playerName: '박레거시', playerUserId: null, minute: 5 },
    ]);
  });

  // ─── updateFixture / deleteFixture: 신규 경로 기준 결과 존재 가드 ──────────────

  it('updateFixture: missing canonical match returns not found without writing', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);

    await expect(service.updateFixture(ownerUser, 'fixture-1', { scheduledAt: '2026-08-01T09:00:00.000Z' })).rejects.toMatchObject({
      response: { code: 'FIXTURE_NOT_FOUND' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('deleteFixture: missing canonical match returns not found without writing', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);

    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({
      response: { code: 'FIXTURE_NOT_FOUND' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('updateFixture: soft-deleted canonical TeamMatch is a 404 with no transaction or audit mutation', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, deletedAt: new Date('2026-08-01T00:00:00.000Z') },
    }));

    await expect(service.updateFixture(ownerUser, 'fixture-1', { venue: '새 경기장' })).rejects.toMatchObject({
      response: { code: 'FIXTURE_NOT_FOUND' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('deleteFixture: soft-deleted canonical TeamMatch is a 404 before Game/result checks', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, deletedAt: new Date('2026-08-01T00:00:00.000Z') },
    }));

    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({
      response: { code: 'FIXTURE_NOT_FOUND' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it.each([
    ['address only', { venueAddress: '서울 마포구' }],
    ['pin only', { venueLatitude: 37.5, venueLongitude: 126.9, venueProvider: 'kakao', venueProviderId: 'p1' }],
  ])('updateFixture: venue fields without venue (%s) → 400 PLACE_NAME_REQUIRED before any read or write', async (_label, place) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());

    await expect(service.updateFixture(ownerUser, 'fixture-1', place)).rejects.toMatchObject({
      status: 400,
      response: { code: 'PLACE_NAME_REQUIRED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('updateFixture: TeamMatch deleted after the pre-read is rejected by the transaction lock', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: new Date('2026-08-01T00:00:00.000Z') });

    await expect(service.updateFixture(ownerUser, 'fixture-1', { venue: '경기장' })).rejects.toMatchObject({
      response: { code: 'FIXTURE_NOT_FOUND' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('updateFixture: 신규 경로에 OFFICIAL 결과가 있으면 팀 변경이 409로 막힌다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, game: { ...canonicalDetailsRow().teamMatch.game, currentOfficialRevisionId: 'revision-1', currentOfficialRevision: { state: 'OFFICIAL' } } },
    }));

    await expect(
      service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' }),
    ).rejects.toMatchObject({ response: { code: 'FIXTURE_RESULT_MUST_BE_VOIDED' } });
  });

  it('updateFixture: OFFICIAL 경기의 번호만 수정하고 변경 전·후 번호를 감사에 남긴다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const base = canonicalDetailsRow({ group: { name: 'A조' } });
    const detail = {
      ...base,
      teamMatch: {
        ...base.teamMatch,
        status: 'completed',
        game: {
          ...base.teamMatch.game,
          state: 'ENDED',
          currentOfficialRevisionId: 'revision-1',
          currentOfficialRevision: { state: 'OFFICIAL' },
        },
      },
    };
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(detail);
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(detail);
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue(null);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([{ id: 'reg-1', teamId: 'team-old', team: { name: '홈' } }, { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이' } }]);
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'ENDED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: 'revision-1' }, { id: 'fixture-1', deletedAt: null });
    prisma.v1GameResultRevision.findUnique.mockResolvedValue({ state: 'OFFICIAL' });
    prisma.v1TeamMatch.update.mockResolvedValue(detail.teamMatch);
    expect(await service.updateFixture(ownerUser, 'fixture-1', { fixtureNumber: 7 })).toMatchObject({ id: 'fixture-1', fixtureNumber: 7 });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ beforeJson: { fixtureNumber: 1 }, afterJson: expect.objectContaining({ fixtureNumber: 7 }) }) }));
    expect(prisma.v1Game.update).not.toHaveBeenCalled();
    expect(prisma.v1TournamentMatchAdvancementEdge.deleteMany).not.toHaveBeenCalled();
  });

  it('updateFixture: scheduledAt null 은 1970 시각이 아니라 일정 비우기로 저장되고 단계 순서 검사를 타지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const detail = canonicalDetailsRow({ group: { name: 'A조' } });
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(detail);
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(detail);
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue(null);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([{ id: 'reg-1', teamId: 'team-old', team: { name: '홈' } }, { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이' } }]);
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
    prisma.v1TeamMatch.update.mockResolvedValue({ ...detail.teamMatch, startAt: null });

    await service.updateFixture(ownerUser, 'fixture-1', { scheduledAt: null });

    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ startAt: null }) }));
    // The stage-order check would read sibling fixtures; the only reads here are the notice's before/after capture of this fixture.
    expect(prisma.v1TeamMatch.findMany.mock.calls.map(([args]) => args.where.AND[1])).toEqual([{ id: { in: ['fixture-1'] } }, { id: { in: ['fixture-1'] } }]);
  });

  describe('경기 일정 알림 대상', () => {
    const KICKOFF = new Date('2026-12-24T09:00:00.000Z');
    const snapshotRow = (id: string, startAt: Date | null) => ({
      id,
      startAt,
      placeName: null,
      updatedAt: new Date('2026-12-01T00:00:00Z'),
      hostTeamId: 'team-home',
      hostTeam: { name: '홈' },
      approvedApplicantTeamId: 'team-away',
      approvedApplicantTeam: { name: '어웨이' },
    });

    it('시각을 고치면 고치기 전 시각과 고친 뒤 시각을 같은 조작의 알림 대상으로 넘긴다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      const detail = canonicalDetailsRow({ group: { name: 'A조' } });
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(detail);
      prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(detail);
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue(null);
      prisma.v1TournamentRegistration.findMany.mockResolvedValue([{ id: 'reg-1', teamId: 'team-old', team: { name: '홈' } }, { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이' } }]);
      queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
      prisma.v1TeamMatch.update.mockResolvedValue({ ...detail.teamMatch, startAt: KICKOFF });
      // The stage-order check reads the fixture's own row; nothing else in the tournament is scheduled.
      Object.assign(prisma.v1TeamMatch, { findFirst: jest.fn().mockResolvedValue(null) });
      Object.assign(prisma, { v1CompetitionConfigVersion: { findUnique: jest.fn().mockResolvedValue(null) } });
      const previous = new Date('2026-12-20T09:00:00.000Z');
      // Other conflict checks read team matches too; only the notice's captures ask for this fixture by id.
      let captures = 0;
      prisma.v1TeamMatch.findMany.mockImplementation(async (args: { where?: { AND?: Array<{ id?: unknown }> } }) =>
        args.where?.AND?.[1]?.id === undefined ? [] : [snapshotRow('fixture-1', ++captures === 1 ? previous : KICKOFF)],
      );

      await service.updateFixture(ownerUser, 'fixture-1', { scheduledAt: KICKOFF.toISOString() });

      expect(notice).toHaveBeenCalledTimes(1);
      const [, input] = notice.mock.calls[0];
      expect(input.competitionId).toBe('tournament-1');
      expect(input.before?.get('fixture-1')?.startAt).toEqual(previous);
      expect(input.after).toEqual([expect.objectContaining({ id: 'fixture-1', startAt: KICKOFF })]);
    });

    it('거절된 수정은 알림 대상을 만들지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);

      await expect(service.updateFixture(ownerUser, 'fixture-1', { scheduledAt: KICKOFF.toISOString() })).rejects.toMatchObject({ response: { code: 'FIXTURE_NOT_FOUND' } });

      expect(notice).not.toHaveBeenCalled();
    });

    it('경기를 만들면 새 경기 하나를 이전 상태 없이 알림 대상으로 넘긴다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow());
      prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({ ...canonicalDetailsRow().teamMatch, hostTeamId: null, approvedApplicantTeamId: null });
      prisma.v1TeamMatch.findMany.mockResolvedValue([snapshotRow('fixture-1', KICKOFF)]);

      await service.createFixture(ownerUser, 'tournament-1', { groupId: 'group-1', round: 'group_a', fixtureNumber: 1 });

      expect(notice).toHaveBeenCalledTimes(1);
      const [, input] = notice.mock.calls[0];
      expect(input.competitionId).toBe('tournament-1');
      expect(input.after).toEqual([expect.objectContaining({ id: 'fixture-1', startAt: KICKOFF })]);
      expect(input.before).toBeUndefined();
    });
  });

  it('updateFixture: 결과가 VOID면 팀 변경이 막히지 않는다(결과 없음과 동일 취급)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, game: { ...canonicalDetailsRow().teamMatch.game, currentOfficialRevision: { state: 'VOID' } } },
    }));
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: 'reg-3' }));
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { id: 'reg-3', teamId: 'team-new', team: { name: '새 팀' } },
      { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이 팀' } },
    ]);
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: 'revision-void' }, { id: 'fixture-1', deletedAt: null });
    prisma.v1TeamMatch.update.mockResolvedValue({ id: 'fixture-1', tournamentId: 'tournament-1', title: '테스트 경기', startAt: null, placeName: null, status: 'matched', createdAt: new Date('2026-06-14T00:00:00Z'), updatedAt: new Date('2026-06-14T00:00:00Z') });

    const result = await service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' });
    expect(result).toMatchObject({ id: 'fixture-1' });
  });

  it('updateFixture: 진행 중 경기의 팀 교체는 서비스에서 막히지 않고 사유가 없으면 400 으로 거절된다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, game: { ...canonicalDetailsRow().teamMatch.game, state: 'LIVE' } },
    }));
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: 'reg-3' }));
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { id: 'reg-3', teamId: 'team-new', team: { name: '새 팀' } },
      { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이 팀' } },
    ]);
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'LIVE', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });

    await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' }))
      .rejects.toMatchObject({ response: { code: 'TEAM_CHANGE_REASON_REQUIRED' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('updateFixture: 사이드의 팀이 바뀌면 그 사이드의 전술보드를 같은 트랜잭션에서 지운다', async () => {
    // 팀 교체는 결과가 나오기 전이면 정상 운영 동작이다(FIXTURE_HAS_RESULT 는 결과가
    // 있을 때만 막는다). 그런데 전술보드는 sideId 로 붙어 있고 자기 teamId 를 따로 들고
    // 있어서, 지우지 않으면 옛 팀의 배치가 새 팀 자리에 남는다 — 읽기 쪽 불변식 검사가
    // 409 로 막아 주지만 아무도 그 보드를 고칠 수 없어 영구히 잠긴다.
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: 'reg-3' }));
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { id: 'reg-3', teamId: 'team-new', team: { name: '새 팀' } },
      { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이 팀' } },
    ]);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue({
      team: { id: 'team-new', name: '새로 들어온 팀' },
    });
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
    prisma.v1TeamMatch.update.mockResolvedValue({ id: 'fixture-1', tournamentId: 'tournament-1', title: '테스트 경기', startAt: null, placeName: null, status: 'matched', createdAt: new Date('2026-06-14T00:00:00Z'), updatedAt: new Date('2026-06-14T00:00:00Z') });

    await service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' });

    expect(prisma.v1GameSide.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'side-home' },
        data: expect.objectContaining({ teamId: 'team-new' }),
      }),
    );
    expect(prisma.v1TeamTacticsBoard.deleteMany).toHaveBeenCalledWith({
      where: { gameId: 'game-1', sideId: 'side-home' },
    });
  });

  it('updateFixture: 사이드의 팀이 그대로면 전술보드를 지우지 않는다', async () => {
    // 일정·장소만 고치는 흔한 호출에서 팀의 전술보드가 날아가면 안 된다.
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, hostTeamId: 'team-same', game: { ...canonicalDetailsRow().teamMatch.game, sides: [{ id: 'side-home', sideKey: 'HOME', teamId: 'team-same' }, { id: 'side-away', sideKey: 'AWAY', teamId: 'team-away' }] } },
    }));
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, hostTeamId: 'team-same', game: { ...canonicalDetailsRow().teamMatch.game, sides: [{ id: 'side-home', sideKey: 'HOME', teamId: 'team-same' }, { id: 'side-away', sideKey: 'AWAY', teamId: 'team-away' }] } },
    }));
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: 'reg-3' }));
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { id: 'reg-3', teamId: 'team-same', team: { name: '그대로인 팀' } },
      { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이 팀' } },
    ]);
    // 배정된 팀이 이미 그 사이드의 팀과 같다 → sideTeamUpdates 가 비어야 한다.
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue({
      team: { id: 'team-same', name: '그대로인 팀' },
    });
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
    prisma.v1TeamMatch.update.mockResolvedValue({ id: 'fixture-1', tournamentId: 'tournament-1', title: '테스트 경기', startAt: null, placeName: null, status: 'matched', createdAt: new Date('2026-06-14T00:00:00Z'), updatedAt: new Date('2026-06-14T00:00:00Z') });

    await service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' });

    expect(prisma.v1GameSide.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamTacticsBoard.deleteMany).not.toHaveBeenCalled();
  });

  it('updateFixture: 단건 팀 변경 시 findFirst 중복 없이 findMany·Promise.all 로 검증한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([]);

    await expect(
      service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-missing' }),
    ).rejects.toMatchObject({ response: { code: 'HOME_REGISTRATION_INVALID' } });

    expect(prisma.v1TournamentRegistration.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1TournamentRegistration.findUnique).toHaveBeenCalledTimes(1);
  });

  it('updateFixture: 팀을 바꾸지 않으면 등록 조회 없이 수정한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const detail = canonicalDetailsRow({ group: { name: 'A조' } });
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(detail);
    prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(detail);
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue(null);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([{ id: 'reg-1', teamId: 'team-old', team: { name: '홈' } }, { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이' } }]);
    queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
    prisma.v1TeamMatch.update.mockResolvedValue(detail.teamMatch);

    await service.updateFixture(ownerUser, 'fixture-1', { fixtureNumber: 9 });

    expect(prisma.v1TournamentRegistration.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1TournamentRegistration.findUnique).not.toHaveBeenCalled();
    // Only the post-lock updateTournamentMatchInTx participant/registration lookup runs once (not pre-check).
    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenCalledTimes(1);
  });

  describe('swapGroupFixtureTeams — 구조화된 에러 코드', () => {
    const swapFixtureRow = (id: string, overrides: Record<string, unknown> = {}) => ({
      teamMatchId: id,
      groupId: 'group-1',
      homeRegistrationId: `${id}-home`,
      awayRegistrationId: `${id}-away`,
      teamMatch: {
        status: 'matched',
        homeSlotId: null,
        awaySlotId: null,
        game: { state: 'SCHEDULED', _count: { events: 0, resultRevisions: 0 } },
        ...((overrides.teamMatch as Record<string, unknown> | undefined) ?? {}),
      },
      ...overrides,
    });

    it('서로 다른 조이거나 경기가 2건이 아니면 400 GROUP_TEAM_SWAP_INVALID 를 반환한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1Game.findMany.mockResolvedValue([{ id: 'g1' }, { id: 'g2' }]);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([swapFixtureRow('f1')]);

      await expect(
        service.swapGroupFixtureTeams(ownerUser, 'tournament-1', {
          firstFixtureId: 'f1',
          secondFixtureId: 'f2',
          firstAssignment: 'f1-home|f1-away||',
          secondAssignment: 'f2-home|f2-away||',
        }),
      ).rejects.toMatchObject({ status: 400, response: { code: 'GROUP_TEAM_SWAP_INVALID' } });
    });

    it('시작했거나 기록이 있는 경기는 409 FIXTURE_ALREADY_STARTED 를 반환한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1Game.findMany.mockResolvedValue([{ id: 'g1' }, { id: 'g2' }]);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
        swapFixtureRow('f1', { teamMatch: { status: 'matched', homeSlotId: null, awaySlotId: null, game: { state: 'LIVE', _count: { events: 0, resultRevisions: 0 } } } }),
        swapFixtureRow('f2'),
      ]);

      await expect(
        service.swapGroupFixtureTeams(ownerUser, 'tournament-1', {
          firstFixtureId: 'f1',
          secondFixtureId: 'f2',
          firstAssignment: 'f1-home|f1-away||',
          secondAssignment: 'f2-home|f2-away||',
        }),
      ).rejects.toMatchObject({ status: 409, response: { code: 'FIXTURE_ALREADY_STARTED' } });
    });

    it('팀 배정이 바뀐 상태면 409 GROUP_TEAM_SWAP_STALE 를 반환한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1Game.findMany.mockResolvedValue([{ id: 'g1' }, { id: 'g2' }]);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
        swapFixtureRow('f1'),
        swapFixtureRow('f2'),
      ]);

      await expect(
        service.swapGroupFixtureTeams(ownerUser, 'tournament-1', {
          firstFixtureId: 'f1',
          secondFixtureId: 'f2',
          firstAssignment: 'stale|assignment||',
          secondAssignment: 'f2-home|f2-away||',
        }),
      ).rejects.toMatchObject({ status: 409, response: { code: 'GROUP_TEAM_SWAP_STALE' } });
    });
  });

  it('deleteFixture: 신규 경로에 OFFICIAL 결과가 있으면 삭제가 409로 막힌다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, game: { ...canonicalDetailsRow().teamMatch.game, currentOfficialRevisionId: 'revision-1', currentOfficialRevision: { state: 'OFFICIAL' } } },
    }));

    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({
      response: { code: 'FIXTURE_HAS_RESULT' },
    });
  });

  it('deleteFixture: pre-start scheduled match is removed without deleting Game or audit history', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).resolves.toEqual({ deleted: true });
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith({ where: { id: 'fixture-1' }, data: { status: 'archived', deletedAt: expect.any(Date), homeSlotId: null, awaySlotId: null } });
    expect(prisma.v1Game.update).toHaveBeenCalledWith({ where: { id: 'game-1' }, data: { state: 'CANCELLED', version: { increment: 1 } } });
    expect(prisma.v1TournamentMatchDetails.update).toHaveBeenCalledWith({ where: { teamMatchId: 'fixture-1' }, data: { groupId: null, parentTeamMatchId: null, round: 'group_a:deleted:fixture-1' } });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalled();
  });
  it('deleteFixture: in-progress tournament can delete an unstarted match', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({ tournament: tournamentRow() }));
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).resolves.toEqual({ deleted: true });
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith({ where: { id: 'fixture-1' }, data: { status: 'archived', deletedAt: expect.any(Date), homeSlotId: null, awaySlotId: null } });
    expect(prisma.v1Game.update).toHaveBeenCalledWith({ where: { id: 'game-1' }, data: { state: 'CANCELLED', version: { increment: 1 } } });
  });
  it('deleteFixture: started game cannot be deleted in a pre-start tournament', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const row = canonicalDetailsRow();
    row.teamMatch.game.state = 'LIVE';
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(row);
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'FIXTURE_ALREADY_STARTED' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it.each(['completed', 'cancelled', 'on_hold'])('deleteFixture: %s tournament still blocks an unstarted match', async (status) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({ tournament: tournamentRow({ status }) }));
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'FIXTURE_ALREADY_STARTED' } });
    expect(prisma.v1Game.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it.each(['LIVE', 'PAUSED', 'ENDED', 'CANCELLED'])('deleteFixture: in-progress tournament still protects a %s game', async (state) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    const row = canonicalDetailsRow({ tournament: tournamentRow() });
    row.teamMatch.game.state = state;
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(row);
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'FIXTURE_ALREADY_STARTED' } });
    expect(prisma.v1Game.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('deleteFixture: non-admin cannot remove a fixture', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.deleteFixture(nonAdminUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.v1TournamentMatchDetails.findUnique).not.toHaveBeenCalled();
  });
  it('deleteFixture: league canonical rows remain outside the tournament surface', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
    prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst(tournamentRow({ kind: 'regular_league' })));
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });
  it('deleteFixture: assigned downstream teams block deletion and preserve connections', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentMatchAdvancementEdge.findMany.mockResolvedValue([{ target: canonicalDetailsRow() }]);
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({ response: { code: 'FIXTURE_DOWNSTREAM_ASSIGNED' } });
    expect(prisma.v1TournamentMatchAdvancementEdge.deleteMany).not.toHaveBeenCalled();
    expect(prisma.v1Game.update).not.toHaveBeenCalled();
  });
  it('deleteFixture: unassigned next fixture survives while its removed source is disconnected', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
    prisma.v1TournamentMatchAdvancementEdge.findMany.mockResolvedValue([{ target: canonicalDetailsRow({ teamMatchId: 'quarter-1', homeRegistrationId: null, awayRegistrationId: null }) }]);
    await expect(service.deleteFixture(ownerUser, 'fixture-1')).resolves.toEqual({ deleted: true });
    expect(prisma.v1TournamentMatchAdvancementEdge.deleteMany).toHaveBeenCalledWith({ where: { OR: [{ sourceTeamMatchId: 'fixture-1' }, { targetTeamMatchId: 'fixture-1' }] } });
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledTimes(1);
  });

  it('deleteFixture: canonical Details without a TEAM_MATCH game fails typed', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
    prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({
      teamMatch: { ...canonicalDetailsRow().teamMatch, game: null },
    }));

    await expect(service.deleteFixture(ownerUser, 'fixture-1')).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_MATCH_GAME_MISSING' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });


  // ─── 조별리그 조 편성 정합: 경기에 들어가는 팀은 그 조에 편성돼 있어야 순위표에 나온다 ───

  describe('조 편성 정합', () => {
    type GroupTeamRow = { id: string; groupId: string; registrationId: string; sortOrder: number };
    let groupTeams: GroupTeamRow[];

    const PHASES: Record<string, string> = { 'group-1': 'group', 'group-2': 'group', 'group-3': 'quarter', 'group-final': 'final', 'group-third': 'third_place' };

    /** 조 편성 테이블을 메모리 상태로 흉내낸다 — 호출 횟수가 아니라 결과 행을 검증하기 위해서다. */
    function useStatefulGroupTeams(initial: GroupTeamRow[]) {
      groupTeams = [...initial];
      prisma.v1TournamentGroupTeam.findMany.mockImplementation(async ({ where }: { where: { groupId: string } }) =>
        groupTeams.filter((team) => team.groupId === where.groupId));
      prisma.v1TournamentGroupTeam.create.mockImplementation(async ({ data }: { data: Omit<GroupTeamRow, 'id'> }) => {
        const row = { id: `gt-${groupTeams.length + 1}`, ...data };
        groupTeams.push(row);
        return row;
      });
      type Where = { isBye?: boolean; registrationId?: { in: string[] }; groupId?: { not: string }; group?: { tournamentId: string; phase: string } };
      prisma.v1TournamentGroupTeam.findFirst.mockImplementation(async ({ where }: { where: Where }) => {
        if (where.isBye === true) return null; // 부전승 검사 쿼리
        const { registrationId, groupId, group } = where;
        if (registrationId === undefined || group === undefined) throw new Error('조 편성 조회의 모양이 달라졌어요');
        return groupTeams.find((team) =>
          registrationId.in.includes(team.registrationId) && (groupId === undefined || team.groupId !== groupId.not) &&
          group.tournamentId === 'tournament-1' && PHASES[team.groupId] === group.phase) ?? null;
      });
    }

    function arrangeCreateFixture(phase: 'group' | 'final' | 'third_place') {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'league' }));
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ phase }));
      prisma.v1TournamentRegistration.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => registrationRow({ id: where.id }));
      prisma.v1TournamentRegistration.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({ ...registrationRow({ id, teamId: `team-${id}` }), team: { id: `team-${id}`, name: id }, players: [] })));
      prisma.v1TeamMatch.findUniqueOrThrow.mockResolvedValue({ ...canonicalDetailsRow().teamMatch, hostTeamId: null, approvedApplicantTeamId: null });
    }

    function useSettledUpperRank(targetGroupId = 'group-upper') {
      prisma.v1TournamentSlot.findMany.mockResolvedValue([1, 2].map((position) => ({
        id: `slot-upper-${position}`, tournamentId: 'tournament-1', kind: 'GROUP_RANK', groupId: targetGroupId,
        sourceGroupId: 'group-source', position, registrationId: null,
        group: { id: targetGroupId, name: '상위 결승', phase: 'final', bracketTrack: 'upper' },
        sourceGroup: { name: 'A조', sortOrder: 0 },
      })) as never);
      prisma.v1TournamentGroupTeam.findMany.mockResolvedValue(
        ['reg-1', 'reg-2', 'reg-3', 'reg-4'].map((registrationId) => ({
          groupId: 'group-source', registrationId, registration: { team: { name: registrationId } },
        })) as never,
      );
      prisma.v1TournamentStanding.findMany.mockResolvedValue([
        { groupId: 'group-source', registrationId: 'reg-1', position: 1, wins: 3, draws: 0, losses: 0, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-2', position: 2, wins: 2, draws: 0, losses: 1, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-3', position: 3, wins: 1, draws: 0, losses: 2, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-4', position: 4, wins: 0, draws: 0, losses: 3, recalculatedAt: null },
      ] as never);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
        ['reg-1', 'reg-2', 1, 0], ['reg-1', 'reg-3', 1, 0], ['reg-1', 'reg-4', 1, 0],
        ['reg-2', 'reg-3', 1, 0], ['reg-2', 'reg-4', 1, 0], ['reg-3', 'reg-4', 1, 0],
      ].map(([homeRegistrationId, awayRegistrationId, homeScore, awayScore]) => ({
        groupId: 'group-source', homeRegistrationId, awayRegistrationId,
        teamMatch: { game: { currentOfficialRevision: { state: 'OFFICIAL', score: { home: homeScore, away: awayScore }, officialAt: new Date('2026-10-01T00:00:00Z') } } },
      })) as never);
    }

    it('직접 경기 생성도 상위 결선에 3·4위 팀을 넣지 않는다', async () => {
      arrangeCreateFixture('final');
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ id: 'group-upper', phase: 'final', bracketTrack: 'upper' }));
      useSettledUpperRank();

      await expect(service.createFixture(ownerUser, 'tournament-1', {
        groupId: 'group-upper', round: '결승', fixtureNumber: 1, homeRegistrationId: 'reg-3', awayRegistrationId: 'reg-4',
      } as never)).rejects.toMatchObject({ response: { code: 'BRACKET_TRACK_RANK_MISMATCH' } });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });

    it('직접 경기 생성은 실제 상위 후보 두 팀을 같은 트랙 결승에 허용한다', async () => {
      arrangeCreateFixture('final');
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ id: 'group-upper', phase: 'final', bracketTrack: 'upper' }));
      useSettledUpperRank();

      await service.createFixture(ownerUser, 'tournament-1', {
        groupId: 'group-upper', round: '결승', fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2',
      } as never);

      expect(prisma.v1TeamMatch.create).toHaveBeenCalled();
    });

    it('경기 수정도 상위 결선에 3·4위 팀을 직접 넣지 않는다', async () => {
      arrangeCreateFixture('final');
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ id: 'group-upper', phase: 'final', bracketTrack: 'upper' }));
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({ groupId: 'group-upper' }));
      useSettledUpperRank();

      await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' })).rejects.toMatchObject({
        response: { code: 'BRACKET_TRACK_RANK_MISMATCH' },
      });
      expect(prisma.v1TournamentMatchDetails.update).not.toHaveBeenCalled();
    });

    it('편성 안 된 팀으로 조별리그 경기를 만들면 그 조에 편성한다 — 이미 편성된 팀은 중복 행 없이 그대로', async () => {
      arrangeCreateFixture('group');
      useStatefulGroupTeams([{ id: 'gt-existing', groupId: 'group-1', registrationId: 'reg-1', sortOrder: 3 }]);

      await service.createFixture(ownerUser, 'tournament-1', {
        groupId: 'group-1', round: '조별 1라운드', fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2',
      } as never);

      expect(groupTeams.map(({ registrationId, sortOrder }) => ({ registrationId, sortOrder }))).toEqual([
        { registrationId: 'reg-1', sortOrder: 3 },
        { registrationId: 'reg-2', sortOrder: 4 },
      ]);
    });

    it('빈 조에 첫 경기를 만들면 두 팀이 0, 1 순서로 편성된다', async () => {
      arrangeCreateFixture('group');
      useStatefulGroupTeams([]);

      await service.createFixture(ownerUser, 'tournament-1', {
        groupId: 'group-1', round: '조별 1라운드', fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2',
      } as never);

      expect(groupTeams.map(({ registrationId, sortOrder }) => ({ registrationId, sortOrder }))).toEqual([
        { registrationId: 'reg-1', sortOrder: 0 },
        { registrationId: 'reg-2', sortOrder: 1 },
      ]);
    });

    it('결선 단계 조의 경기는 조 편성을 건드리지 않는다', async () => {
      arrangeCreateFixture('final');
      useStatefulGroupTeams([]);

      await service.createFixture(ownerUser, 'tournament-1', {
        groupId: 'group-1', round: '결승', fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2',
      } as never);

      expect(groupTeams).toEqual([]);
    });

    it('조 없는 경기는 조 편성을 건드리지 않는다', async () => {
      arrangeCreateFixture('group');
      useStatefulGroupTeams([]);

      await service.createFixture(ownerUser, 'tournament-1', {
        round: '4강', fixtureNumber: 1, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2',
      } as never);

      expect(groupTeams).toEqual([]);
    });

    it('조별 경기의 팀을 바꾸면 새 팀이 그 조에 편성된다', async () => {
      arrangeCreateFixture('group');
      useStatefulGroupTeams([{ id: 'gt-existing', groupId: 'group-1', registrationId: 'reg-2', sortOrder: 0 }]);
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
      prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
      queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
      prisma.v1TeamMatch.update.mockResolvedValue({ id: 'fixture-1', tournamentId: 'tournament-1', title: '테스트 경기', startAt: null, placeName: null, status: 'matched', createdAt: new Date('2026-06-14T00:00:00Z'), updatedAt: new Date('2026-06-14T00:00:00Z') });
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue({ team: { id: 'team-reg-3', name: 'reg-3' } });

      await service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' });

      expect(groupTeams.map(({ registrationId }) => registrationId)).toEqual(['reg-2', 'reg-3']);
    });

    describe('한 팀 한 조 — TEAM_IN_OTHER_GROUP', () => {
      const inGroup2 = { id: 'gt-b1', groupId: 'group-2', registrationId: 'reg-1', sortOrder: 0 };
      const createIn = (home: string, away: string) =>
        service.createFixture(ownerUser, 'tournament-1', {
          groupId: 'group-1', round: '조별 1라운드', fixtureNumber: 1, homeRegistrationId: home, awayRegistrationId: away,
        } as never);
      const registrationsOf = () => groupTeams.map(({ groupId, registrationId }) => `${groupId}:${registrationId}`);

      it('다른 조별 조에 편성된 팀으로 조 경기를 만들면 409 이고 상대 팀도 편성하지 않는다', async () => {
        arrangeCreateFixture('group');
        useStatefulGroupTeams([inGroup2]);

        await expect(createIn('reg-1', 'reg-2')).rejects.toMatchObject({ response: { code: 'TEAM_IN_OTHER_GROUP', message: '다른 조에 있는 팀은 이 조에 넣을 수 없어요. 그 조에서 먼저 빼 주세요.' } });

        expect(registrationsOf()).toEqual(['group-2:reg-1']);
        expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
      });

      it('같은 조에도 이미 편성된 팀은 다른 조와 겹쳐 있어도 허용한다 — 이미 겹친 옛 데이터는 그대로', async () => {
        arrangeCreateFixture('group');
        useStatefulGroupTeams([inGroup2, { id: 'gt-a1', groupId: 'group-1', registrationId: 'reg-1', sortOrder: 0 }]);

        await createIn('reg-1', 'reg-2');

        expect(registrationsOf()).toEqual(['group-2:reg-1', 'group-1:reg-1', 'group-1:reg-2']);
      });

      it('어느 조에도 없는 팀은 지금처럼 그 조에 자동 편성된다 (대조군)', async () => {
        arrangeCreateFixture('group');
        useStatefulGroupTeams([]);

        await createIn('reg-1', 'reg-2');

        expect(registrationsOf()).toEqual(['group-1:reg-1', 'group-1:reg-2']);
      });

      it('결선 단계 조에만 편성된 팀은 조별 경기에 넣을 수 있다 (조별 단계끼리만 센다)', async () => {
        arrangeCreateFixture('group');
        useStatefulGroupTeams([{ id: 'gt-q1', groupId: 'group-3', registrationId: 'reg-1', sortOrder: 0 }]);

        await createIn('reg-1', 'reg-2');

        expect(registrationsOf()).toEqual(['group-3:reg-1', 'group-1:reg-1', 'group-1:reg-2']);
      });

      it('결선 단계 조의 경기는 다른 조 편성을 보지 않는다', async () => {
        arrangeCreateFixture('final');
        useStatefulGroupTeams([inGroup2]);

        await createIn('reg-1', 'reg-2');

        expect(registrationsOf()).toEqual(['group-2:reg-1']);
        expect(prisma.v1TournamentGroupTeam.findFirst).not.toHaveBeenCalledWith(expect.objectContaining({ select: { registrationId: true } }));
      });

      it('PATCH 로 다른 조 팀을 넣어도 409 이고 경기는 바뀌지 않는다', async () => {
        arrangeCreateFixture('group');
        useStatefulGroupTeams([{ id: 'gt-b3', groupId: 'group-2', registrationId: 'reg-3', sortOrder: 0 }]);
        prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow());
        prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
        queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
        prisma.v1TournamentRegistration.findUnique.mockResolvedValue({ team: { id: 'team-reg-3', name: 'reg-3' } });

        await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' })).rejects.toMatchObject({ response: { code: 'TEAM_IN_OTHER_GROUP' } });

        expect(prisma.v1TournamentMatchDetails.update).not.toHaveBeenCalled();
        expect(registrationsOf()).toEqual(['group-2:reg-3']);
      });
    });

    describe('결승 · 3·4위전 같은 팀 금지', () => {
      type FixtureRow = { teamMatchId: string; groupPhase: string | null; round?: string; home: string | null; away: string | null };
      let placed: FixtureRow[];
      type Side = { homeRegistrationId?: { in: string[] }; awayRegistrationId?: { in: string[] } };
      type Stage = { group?: { phase: string }; groupId?: null; round?: { in: string[] } };
      type Where = { AND?: [{ OR: Stage[] }, { OR: Side[] }] };

      /** 대회의 결승·3·4위전 경기를 메모리로 흉내낸다 — where 조건을 실제로 해석해 "누가 어디 있나"로 답한다. */
      function useFixturesInStage(rows: FixtureRow[]) {
        placed = rows;
        prisma.v1TournamentMatchDetails.findFirst.mockImplementation(async ({ where }: { where: Where }) => {
          if (where.AND === undefined) return null;
          const [stages, sides] = where.AND;
          const inStage = (row: FixtureRow) => stages.OR.some((stage) => stage.group !== undefined
            ? row.groupPhase === stage.group.phase
            : row.groupPhase === null && (stage.round?.in.includes(row.round ?? '') ?? false));
          const hit = placed.find((row) => inStage(row) && sides.OR.some((side) =>
            (side.homeRegistrationId?.in.includes(row.home ?? '') ?? false) || (side.awayRegistrationId?.in.includes(row.away ?? '') ?? false)));
          return hit === undefined ? null : { homeRegistrationId: hit.home, awayRegistrationId: hit.away };
        });
      }
      const createIn = (groupId: string, home: string | null, away: string | null) =>
        service.createFixture(ownerUser, 'tournament-1', { groupId, round: '3·4위전', fixtureNumber: 1, homeRegistrationId: home, awayRegistrationId: away } as never);
      const finalists = [{ teamMatchId: 'fx-final', groupPhase: 'final', home: 'reg-1', away: 'reg-2' }];

      it('결승 경기에 있는 팀을 3·4위전에 넣으면 409 FINALIST_IN_THIRD_PLACE 이고 경기를 만들지 않는다', async () => {
        arrangeCreateFixture('third_place');
        useStatefulGroupTeams([]);
        useFixturesInStage(finalists);

        await expect(createIn('group-third', 'reg-3', 'reg-2')).rejects.toMatchObject({
          response: { code: 'FINALIST_IN_THIRD_PLACE', details: { registrationId: 'reg-2' } },
        });
        expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
      });

      it('결승 조에 편성만 된 팀도 3·4위전에 넣을 수 없다', async () => {
        arrangeCreateFixture('third_place');
        useStatefulGroupTeams([{ id: 'gt-f1', groupId: 'group-final', registrationId: 'reg-1', sortOrder: 0 }]);
        useFixturesInStage([]);

        await expect(createIn('group-third', 'reg-1', 'reg-3')).rejects.toMatchObject({ response: { code: 'FINALIST_IN_THIRD_PLACE' } });
      });

      it('결승에 없는 팀(4강 패자)끼리는 3·4위전을 만들 수 있다 — 대조군', async () => {
        arrangeCreateFixture('third_place');
        useStatefulGroupTeams([{ id: 'gt-f1', groupId: 'group-final', registrationId: 'reg-1', sortOrder: 0 }]);
        useFixturesInStage(finalists);

        await createIn('group-third', 'reg-3', 'reg-4');

        expect(prisma.v1TeamMatch.create).toHaveBeenCalled();
      });

      it('3·4위전에 있는 팀을 결승에 넣어도 막는다 (반대 방향)', async () => {
        arrangeCreateFixture('final');
        useStatefulGroupTeams([]);
        useFixturesInStage([{ teamMatchId: 'fx-third', groupPhase: 'third_place', home: 'reg-3', away: 'reg-4' }]);

        await expect(createIn('group-final', 'reg-1', 'reg-4')).rejects.toMatchObject({
          response: { code: 'THIRD_PLACE_TEAM_IN_FINAL', details: { registrationId: 'reg-4' } },
        });
      });

      it('4강 같은 다른 단계 경기는 보지 않는다 — 결승 팀이 4강에도 있는 건 정상', async () => {
        arrangeCreateFixture('third_place');
        useStatefulGroupTeams([]);
        useFixturesInStage([{ teamMatchId: 'fx-semi', groupPhase: 'semi', home: 'reg-1', away: 'reg-3' }]);

        await createIn('group-third', 'reg-3', 'reg-4');

        expect(prisma.v1TeamMatch.create).toHaveBeenCalled();
      });

      it('PATCH 로 결승 팀을 3·4위전 경기에 넣어도 409 이고 경기는 바뀌지 않는다', async () => {
        arrangeCreateFixture('third_place');
        useStatefulGroupTeams([]);
        useFixturesInStage(finalists);
        prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({ groupId: 'group-third', homeRegistrationId: 'reg-3', awayRegistrationId: 'reg-4' }));
        prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
        queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
        prisma.v1TournamentRegistration.findUnique.mockResolvedValue({ team: { id: 'team-reg-3', name: 'reg-3' } });

        await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-1' })).rejects.toMatchObject({
          response: { code: 'FINALIST_IN_THIRD_PLACE' },
        });
        expect(prisma.v1TournamentMatchDetails.update).not.toHaveBeenCalled();
      });

      it('이 경기가 이미 갖고 있는 팀을 그대로 다시 보내면 막지 않는다 — 옛 데이터의 일정만 고칠 수 있다', async () => {
        arrangeCreateFixture('third_place');
        useStatefulGroupTeams([]);
        useFixturesInStage(finalists);
        prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({ groupId: 'group-third', homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-4' }));
        prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow());
        queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
        prisma.v1TeamMatch.update.mockResolvedValue({ id: 'fixture-1', tournamentId: 'tournament-1', title: '테스트 경기', startAt: null, placeName: null, status: 'matched', createdAt: new Date('2026-06-14T00:00:00Z'), updatedAt: new Date('2026-06-14T00:00:00Z') });
        prisma.v1TournamentRegistration.findUnique.mockResolvedValue({ team: { id: 'team-reg-1', name: 'reg-1' } });

        await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-4' })).resolves.toBeDefined();
      });

      describe('조 없는 경기 — 공개 화면은 라운드 이름으로 결승·3·4위전을 가른다', () => {
        const createGroupless = (round: string, home: string | null, away: string | null) =>
          service.createFixture(ownerUser, 'tournament-1', { round, fixtureNumber: 1, homeRegistrationId: home, awayRegistrationId: away } as never);

        it('조 있는 결승의 팀을 조 없는 3·4위전에 넣으면 409 이다', async () => {
          arrangeCreateFixture('third_place');
          useStatefulGroupTeams([]);
          useFixturesInStage(finalists);

          await expect(createGroupless('3·4위전', 'reg-3', 'reg-2')).rejects.toMatchObject({
            response: { code: 'FINALIST_IN_THIRD_PLACE', details: { registrationId: 'reg-2' } },
          });
          expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
        });

        it('조 없는 결승에 있는 팀도 조 없는 3·4위전에 넣을 수 없다 — 영어 라운드 값(third_place)도 같다', async () => {
          arrangeCreateFixture('third_place');
          useStatefulGroupTeams([]);
          useFixturesInStage([{ teamMatchId: 'fx-final', groupPhase: null, round: '결승', home: 'reg-1', away: 'reg-2' }]);

          await expect(createGroupless('third_place', 'reg-1', 'reg-3')).rejects.toMatchObject({ response: { code: 'FINALIST_IN_THIRD_PLACE' } });
        });

        it('조 없는 3·4위전의 팀을 조 없는 결승에 넣어도 막는다 (반대 방향)', async () => {
          arrangeCreateFixture('final');
          useStatefulGroupTeams([]);
          useFixturesInStage([{ teamMatchId: 'fx-third', groupPhase: null, round: '3·4위전', home: 'reg-3', away: 'reg-4' }]);

          await expect(createGroupless('결승', 'reg-1', 'reg-4')).rejects.toMatchObject({ response: { code: 'THIRD_PLACE_TEAM_IN_FINAL' } });
        });

        it('결승이 아닌 조 없는 경기(4강)의 팀과, 결승에 없는 팀은 3·4위전에 넣을 수 있다 — 대조군', async () => {
          arrangeCreateFixture('third_place');
          useStatefulGroupTeams([]);
          useFixturesInStage([
            { teamMatchId: 'fx-final', groupPhase: null, round: '결승', home: 'reg-1', away: 'reg-2' },
            { teamMatchId: 'fx-semi', groupPhase: null, round: '4강', home: 'reg-3', away: 'reg-4' },
          ]);

          await createGroupless('3·4위전', 'reg-3', 'reg-4');

          expect(prisma.v1TeamMatch.create).toHaveBeenCalled();
        });

        it('PATCH 로 결승 팀을 조 없는 3·4위전에 넣어도 409 이고 경기는 바뀌지 않는다', async () => {
          arrangeCreateFixture('third_place');
          useStatefulGroupTeams([]);
          useFixturesInStage(finalists);
          prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(canonicalDetailsRow({ groupId: null, round: '3·4위전', homeRegistrationId: 'reg-3', awayRegistrationId: 'reg-4' }));
          prisma.v1TournamentMatchDetails.findUniqueOrThrow.mockResolvedValue(canonicalDetailsRow({ groupId: null, round: '3·4위전' }));
          queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
          prisma.v1TournamentRegistration.findUnique.mockResolvedValue({ team: { id: 'team-reg-1', name: 'reg-1' } });

          await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-1' })).rejects.toMatchObject({
            response: { code: 'FINALIST_IN_THIRD_PLACE' },
          });
          expect(prisma.v1TournamentMatchDetails.update).not.toHaveBeenCalled();
        });
      });

      it('결승·3·4위전 조에 팀을 직접 편성할 때도 반대쪽 팀은 409 다', async () => {
        prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
        prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'league' }));
        prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ id: 'group-third', phase: 'third_place' }));
        prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: 'reg-1' }));
        prisma.v1TournamentGroupTeam.findUnique.mockResolvedValue(null);
        useStatefulGroupTeams([{ id: 'gt-f1', groupId: 'group-final', registrationId: 'reg-1', sortOrder: 0 }]);
        useFixturesInStage([]);

        await expect(service.createGroupTeam(ownerUser, 'tournament-1', { groupId: 'group-third', registrationId: 'reg-1' } as never))
          .rejects.toMatchObject({ response: { code: 'FINALIST_IN_THIRD_PLACE' } });
        expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
      });
    });

    it('상위 결선 조에 3위 팀을 직접 추가해도 순위 확인 없이 통과시키지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'league' }));
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ id: 'group-upper', phase: 'final', bracketTrack: 'upper' }));
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: 'reg-3' }));
      prisma.v1TournamentGroupTeam.findUnique.mockResolvedValue(null);
      prisma.v1TournamentSlot.findMany.mockResolvedValue([{
        id: 'slot-upper-1', tournamentId: 'tournament-1', kind: 'GROUP_RANK', groupId: 'group-upper',
        sourceGroupId: 'group-source', position: 1, registrationId: null,
        group: { name: '상위 결승', phase: 'final', bracketTrack: 'upper' },
        sourceGroup: { name: 'A조', sortOrder: 0 },
      }] as never);
      prisma.v1TournamentGroupTeam.findMany.mockResolvedValue([
        ...['reg-1', 'reg-2', 'reg-3', 'reg-4'].map((registrationId) => ({
          groupId: 'group-source', registrationId, registration: { team: { name: registrationId } },
        })),
      ] as never);
      prisma.v1TournamentStanding.findMany.mockResolvedValue([
        { groupId: 'group-source', registrationId: 'reg-1', position: 1, wins: 3, draws: 0, losses: 0, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-2', position: 2, wins: 2, draws: 0, losses: 1, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-3', position: 3, wins: 1, draws: 0, losses: 2, recalculatedAt: null },
        { groupId: 'group-source', registrationId: 'reg-4', position: 4, wins: 0, draws: 0, losses: 3, recalculatedAt: null },
      ] as never);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
        ['reg-1', 'reg-2', 1, 0], ['reg-1', 'reg-3', 1, 0], ['reg-1', 'reg-4', 1, 0],
        ['reg-2', 'reg-3', 1, 0], ['reg-2', 'reg-4', 1, 0], ['reg-3', 'reg-4', 1, 0],
      ].map(([homeRegistrationId, awayRegistrationId, homeScore, awayScore]) => ({
        groupId: 'group-source', homeRegistrationId, awayRegistrationId,
        teamMatch: { game: { currentOfficialRevision: { state: 'OFFICIAL', score: { home: homeScore, away: awayScore }, officialAt: new Date('2026-10-01T00:00:00Z') } } },
      })) as never);

      await expect(service.createGroupTeam(ownerUser, 'tournament-1', {
        groupId: 'group-upper', registrationId: 'reg-3',
      } as never)).rejects.toMatchObject({ response: { code: 'BRACKET_TRACK_RANK_MISMATCH' } });
      expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
    });

    it('상위 결선 조에는 실제 1위 팀을 직접 편성할 수 있다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ format: 'group_knockout', kind: 'regular_tournament' }));
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(groupRow({ id: 'group-upper', phase: 'final', bracketTrack: 'upper' }));
      prisma.v1TournamentRegistration.findFirst.mockResolvedValue(registrationRow({ id: 'reg-1' }));
      prisma.v1TournamentGroupTeam.findUnique.mockResolvedValue(null);
      prisma.v1TournamentGroupTeam.create.mockResolvedValue({
        id: 'gt-upper-1', groupId: 'group-upper', registrationId: 'reg-1', isBye: false, sortOrder: 0,
        createdAt: new Date('2026-06-14T00:00:00Z'),
      });
      useSettledUpperRank('group-upper');

      await expect(service.createGroupTeam(ownerUser, 'tournament-1', {
        groupId: 'group-upper', registrationId: 'reg-1',
      } as never)).resolves.toMatchObject({ groupId: 'group-upper', registrationId: 'reg-1' });
      expect(prisma.v1TournamentGroupTeam.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ groupId: 'group-upper', registrationId: 'reg-1' }),
      }));
    });

    describe('removeGroupTeam', () => {
      function arrangeRemove(registrationId: string, phase: 'group' | 'quarter' = 'group') {
        prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
        prisma.v1TournamentGroupTeam.findUnique.mockImplementation(async () => ({
          id: 'gt-1', groupId: 'group-1', registrationId, isBye: false, sortOrder: 0, group: { tournamentId: 'tournament-1', phase },
        }));
        // 경기가 붙은 팀은 reg-busy 뿐이다.
        prisma.v1TournamentMatchDetails.count.mockImplementation(async ({ where }: { where: { OR: Array<Record<string, string>> } }) =>
          where.OR.some((side) => Object.values(side).includes('reg-busy')) ? 2 : 0);
      }

      it('그 조에 경기가 남아 있는 팀의 편성 해제는 409 로 막고 아무것도 지우지 않는다', async () => {
        arrangeRemove('reg-busy');

        await expect(service.removeGroupTeam(ownerUser, 'gt-1')).rejects.toMatchObject({
          response: { code: 'GROUP_TEAM_HAS_FIXTURES' },
        });
        expect(prisma.v1TournamentGroupTeam.delete).not.toHaveBeenCalled();
        expect(prisma.v1TournamentStanding.deleteMany).not.toHaveBeenCalled();
      });

      it('경기가 없는 팀의 편성 해제는 성공하고 순위 행도 정리한다', async () => {
        arrangeRemove('reg-idle');

        await expect(service.removeGroupTeam(ownerUser, 'gt-1')).resolves.toEqual({ deleted: true });
        expect(prisma.v1TournamentGroupTeam.delete).toHaveBeenCalledWith({ where: { id: 'gt-1' } });
        expect(prisma.v1TournamentStanding.deleteMany).toHaveBeenCalledWith({
          where: { groupId: 'group-1', registrationId: 'reg-idle' },
        });
      });

      it('연결된 BYE 자리의 부전승 행 삭제는 409 SLOT_LINKED 이고 지우지 않는다', async () => {
        prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
        prisma.v1TournamentGroupTeam.findUnique.mockImplementation(async () => ({
          id: 'gt-1', groupId: 'group-1', registrationId: 'reg-A', isBye: true, sortOrder: 3, group: { tournamentId: 'tournament-1', phase: 'round12' },
        }));
        prisma.v1TournamentSlot.findFirst.mockResolvedValue({ id: 'slot-bye-2' });
        await expect(service.removeGroupTeam(ownerUser, 'gt-1')).rejects.toMatchObject({ response: { code: 'SLOT_LINKED' } });
        expect(prisma.v1TournamentSlot.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { groupId: 'group-1', byeSortOrder: 3 } }));
        expect(prisma.v1TournamentGroupTeam.delete).not.toHaveBeenCalled();
      });

      it('연결되지 않은 부전승 행 삭제는 기존대로 허용한다 (대조군)', async () => {
        prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
        prisma.v1TournamentGroupTeam.findUnique.mockImplementation(async () => ({
          id: 'gt-1', groupId: 'group-1', registrationId: 'reg-A', isBye: true, sortOrder: 3, group: { tournamentId: 'tournament-1', phase: 'round12' },
        }));
        await expect(service.removeGroupTeam(ownerUser, 'gt-1')).resolves.toEqual({ deleted: true });
      });

      it('결선 단계 조의 편성 해제는 기존대로 허용한다', async () => {
        arrangeRemove('reg-busy', 'quarter');

        await expect(service.removeGroupTeam(ownerUser, 'gt-1')).resolves.toEqual({ deleted: true });
      });
    });
  });

  // ─── 대진 …InTx 추출 함수 (tournament-bracket-tx.ts) ─────────────────────────

  const activeAdmin = { id: 'owner-admin-id', userId: 'owner-user-id', adminRole: 'owner' as const, status: 'active' as const };

  describe('createGroupInTx', () => {
    function makeTx(created: Record<string, unknown>) {
      return {
        v1TournamentGroup: { create: jest.fn().mockResolvedValue(created) },
        v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'log-1' }) },
        v1StatusChangeLog: { create: jest.fn() },
      };
    }

    it('입력을 빠짐없이 저장하고(결선 조의 advanceCount 포함) 감사 로그에 어드민 행 id 를 남긴다', async () => {
      const tx = makeTx(groupRow({ id: 'group-9', name: '조별 A', phase: 'group', sortOrder: 3, advanceCount: 2 }));

      const created = await createGroupInTx(tx as never, activeAdmin, 'tournament-1', {
        name: '조별 A', phase: 'group', sortOrder: 3, advanceCount: 2,
      });

      expect(created.id).toBe('group-9');
      expect(tx.v1TournamentGroup.create).toHaveBeenCalledWith({
        data: { tournamentId: 'tournament-1', name: '조별 A', phase: 'group', sortOrder: 3, advanceCount: 2, bracketTrack: 'overall' },
      });
      expect(tx.v1AdminActionLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          adminUserId: 'owner-admin-id',
          action: 'tournament.bracket.group.create',
          targetType: 'tournament_group',
          targetId: 'group-9',
          afterJson: { tournamentId: 'tournament-1', name: '조별 A', phase: 'group', bracketTrack: 'overall' },
        }),
      });
    });

    it('advanceCount 가 null 이면 null 로 저장한다 (0 이나 undefined 로 바뀌지 않는다)', async () => {
      const tx = makeTx(groupRow({ id: 'group-10', name: '결승', phase: 'final', advanceCount: null }));

      await createGroupInTx(tx as never, activeAdmin, 'tournament-1', { name: '결승', phase: 'final', sortOrder: 0, advanceCount: null });

      expect(tx.v1TournamentGroup.create).toHaveBeenCalledWith({
        data: { tournamentId: 'tournament-1', name: '결승', phase: 'final', sortOrder: 0, advanceCount: null, bracketTrack: 'overall' },
      });
    });
  });

  describe('softDeleteTournamentFixtureInTx', () => {
    const linkedRow = (overrides: { gameState?: string } = {}) => canonicalDetailsRow({
      teamMatch: {
        ...canonicalDetailsRow().teamMatch,
        homeSlotId: 'slot-h',
        awaySlotId: 'slot-a',
        game: { ...canonicalDetailsRow().teamMatch.game, state: overrides.gameState ?? 'SCHEDULED' },
      },
    });

    it('자리에 연결된 경기를 지우면 두 자리 연결이 같은 update 로 풀린다 (자리 삭제가 FK 로 막히지 않게)', async () => {
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(linkedRow());

      await softDeleteTournamentFixtureInTx(prisma as never, activeAdmin, 'fixture-1');

      expect(prisma.v1TeamMatch.update).toHaveBeenCalledTimes(1);
      expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith({
        where: { id: 'fixture-1' },
        data: { status: 'archived', deletedAt: expect.any(Date), homeSlotId: null, awaySlotId: null },
      });
      expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ targetId: 'fixture-1', toStatus: 'archived', actorType: 'admin', actorUserId: 'owner-user-id' }),
      });
    });

    it('시작된 경기는 지우지 못하고 자리 연결도 그대로 둔다', async () => {
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(linkedRow({ gameState: 'LIVE' }));

      await expect(softDeleteTournamentFixtureInTx(prisma as never, activeAdmin, 'fixture-1')).rejects.toMatchObject({
        response: { code: 'FIXTURE_ALREADY_STARTED' },
      });
      expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    });

    it('대회 행 잠금은 호출자의 몫이다 — 이 함수는 v1_tournaments 를 raw 로 건드리지 않는다', async () => {
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(linkedRow());

      await softDeleteTournamentFixtureInTx(prisma as never, activeAdmin, 'fixture-1');

      const sql = prisma.$queryRaw.mock.calls.map((call) => Array.from(call[0] as readonly string[]).join('?'));
      expect(sql.length).toBeGreaterThan(0);
      expect(sql.some((text) => /\bv1_tournaments\b/.test(text))).toBe(false);
      expect(sql.some((text) => text.includes('v1_games'))).toBe(true);
    });
  });

  describe('assignTournamentFixtureSideInTx', () => {
    const resultRow = { id: 'fixture-1', tournamentId: 'tournament-1', title: '테스트 경기', startAt: null, placeName: null, status: 'matched', createdAt: new Date('2026-06-14T00:00:00Z'), updatedAt: new Date('2026-06-14T00:00:00Z') };
    const arrange = () => {
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue({ tournamentId: 'tournament-1', groupId: 'group-1' });
      queueFixtureUpdateRaw(prisma.$queryRaw, { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null }, { id: 'fixture-1', deletedAt: null });
      prisma.v1TeamMatch.update.mockResolvedValue(resultRow);
    };

    it('어웨이를 null 로 비우면 어웨이 사이드만 "미정" 으로 돌아가고 홈은 건드리지 않는다', async () => {
      arrange();
      prisma.v1TournamentRegistration.findMany.mockResolvedValue([{ id: 'reg-1', teamId: 'team-old', team: { name: '홈' } }]);

      await assignTournamentFixtureSideInTx(prisma as never, { games } as never, activeAdmin, { fixtureId: 'fixture-1', side: 'AWAY', registrationId: null, enrollmentSink: [] });

      expect(prisma.v1TournamentMatchDetails.update).toHaveBeenCalledWith({
        where: { teamMatchId: 'fixture-1' },
        data: { homeRegistrationId: 'reg-1', awayRegistrationId: null },
      });
      expect(prisma.v1GameSide.update).toHaveBeenCalledTimes(1);
      expect(prisma.v1GameSide.update).toHaveBeenCalledWith({
        where: { id: 'side-away' },
        data: { teamId: null, displayNameSnapshot: '어웨이 팀 미정' },
      });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ adminUserId: 'owner-admin-id', action: 'tournament.bracket.fixture.update', targetId: 'fixture-1' }),
      });
    });

    it('홈에 팀을 넣으면 홈 사이드만 바뀌고 어웨이 배정은 그대로다 (대조군)', async () => {
      arrange();
      prisma.v1TournamentRegistration.findMany.mockResolvedValue([
        { id: 'reg-3', teamId: 'team-new', team: { name: '새 팀' } },
        { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이 팀' } },
      ]);

      await assignTournamentFixtureSideInTx(prisma as never, { games } as never, activeAdmin, { fixtureId: 'fixture-1', side: 'HOME', registrationId: 'reg-3', enrollmentSink: [] });

      expect(prisma.v1TournamentMatchDetails.update).toHaveBeenCalledWith({
        where: { teamMatchId: 'fixture-1' },
        data: { homeRegistrationId: 'reg-3', awayRegistrationId: 'reg-2' },
      });
      expect(prisma.v1GameSide.update).toHaveBeenCalledTimes(1);
      expect(prisma.v1GameSide.update).toHaveBeenCalledWith({ where: { id: 'side-home' }, data: expect.objectContaining({ teamId: 'team-new' }) });
    });

    it('자리 경로(enrollmentSink)는 다른 조 팀도 그 자리에서 거절하지 않고, 새 편성만 sink 에 쌓는다 — 검사는 호출자가 이전 편성을 푼 뒤 한다', async () => {
      arrange();
      prisma.v1TournamentGroup.findFirst.mockResolvedValue({ phase: 'group' });
      // 다른 조 편성 조회(부전승 검사가 아닌 findFirst)는 항상 걸리게 해 둔다: 즉시 검사가 남아 있으면 이 테스트는 409 로 빨개진다.
      prisma.v1TournamentGroupTeam.findFirst.mockImplementation(async ({ where }: { where: { isBye?: boolean } }) => (where.isBye === true ? null : { id: 'gt-other' }));
      prisma.v1TournamentRegistration.findMany.mockResolvedValue([
        { id: 'reg-3', teamId: 'team-new', team: { name: '새 팀' } },
        { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이 팀' } },
      ]);
      const enrollmentSink: GroupEnrollment[] = [];

      await assignTournamentFixtureSideInTx(prisma as never, { games } as never, activeAdmin, { fixtureId: 'fixture-1', side: 'HOME', registrationId: 'reg-3', enrollmentSink });

      expect(prisma.v1TournamentGroupTeam.create).toHaveBeenCalledWith({ data: expect.objectContaining({ groupId: 'group-1', registrationId: 'reg-3' }) });
      expect(enrollmentSink).toEqual([{ groupId: 'group-1', registrationId: 'reg-3' }]);
    });

    it('이미 그 조에 편성된 팀은 sink 에 쌓지 않는다 — 새로 만든 편성만 끝 상태 검사 대상이다 (대조군)', async () => {
      arrange();
      prisma.v1TournamentGroup.findFirst.mockResolvedValue({ phase: 'group' });
      prisma.v1TournamentGroupTeam.findMany.mockResolvedValue([{ registrationId: 'reg-3', sortOrder: 0 }]);
      prisma.v1TournamentRegistration.findMany.mockResolvedValue([
        { id: 'reg-3', teamId: 'team-new', team: { name: '새 팀' } },
        { id: 'reg-2', teamId: 'team-away', team: { name: '어웨이 팀' } },
      ]);
      const enrollmentSink: GroupEnrollment[] = [];

      await assignTournamentFixtureSideInTx(prisma as never, { games } as never, activeAdmin, { fixtureId: 'fixture-1', side: 'HOME', registrationId: 'reg-3', enrollmentSink });

      expect(prisma.v1TournamentGroupTeam.create).not.toHaveBeenCalled();
      expect(enrollmentSink).toEqual([]);
    });

    it('없는 경기는 404 이고 아무것도 쓰지 않는다', async () => {
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(null);

      await expect(
        assignTournamentFixtureSideInTx(prisma as never, { games } as never, activeAdmin, { fixtureId: 'ghost', side: 'HOME', registrationId: 'reg-1', enrollmentSink: [] }),
      ).rejects.toMatchObject({ response: { code: 'FIXTURE_NOT_FOUND' } });
      expect(prisma.v1TournamentMatchDetails.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });
  });

  describe('assertSidesNotSlotLinked', () => {
    const current = { homeSlotId: 'slot-h', awaySlotId: null, homeRegistrationId: 'reg-1', awayRegistrationId: 'reg-2' };

    it('자리에 연결된 사이드를 다른 팀으로 바꾸거나 비우려 하면 SLOT_LINKED', () => {
      expect(() => assertSidesNotSlotLinked(current, { homeRegistrationId: 'reg-3' })).toThrow(
        expect.objectContaining({ response: expect.objectContaining({ code: 'SLOT_LINKED' }) }),
      );
      expect(() => assertSidesNotSlotLinked(current, { homeRegistrationId: null })).toThrow(
        expect.objectContaining({ response: expect.objectContaining({ code: 'SLOT_LINKED' }) }),
      );
    });

    it('자리에 연결되지 않은 반대쪽 사이드는 자유롭게 바꾼다 (대조군)', () => {
      expect(() => assertSidesNotSlotLinked(current, { awayRegistrationId: 'reg-3' })).not.toThrow();
      expect(() => assertSidesNotSlotLinked(current, { awayRegistrationId: null })).not.toThrow();
    });

    it('연결된 사이드라도 현재와 같은 값이거나 보내지 않았으면 통과한다 (일정·장소만 고치는 요청)', () => {
      expect(() => assertSidesNotSlotLinked(current, { homeRegistrationId: 'reg-1' })).not.toThrow();
      expect(() => assertSidesNotSlotLinked(current, {})).not.toThrow();
    });

    it('원정 쪽만 연결돼 있으면 원정만 막는다', () => {
      const awayLinked = { ...current, homeSlotId: null, awaySlotId: 'slot-a' };
      expect(() => assertSidesNotSlotLinked(awayLinked, { awayRegistrationId: 'reg-9' })).toThrow(
        expect.objectContaining({ response: expect.objectContaining({ code: 'SLOT_LINKED' }) }),
      );
      expect(() => assertSidesNotSlotLinked(awayLinked, { homeRegistrationId: 'reg-9' })).not.toThrow();
    });
  });

  describe('updateFixture 의 SLOT_LINKED 배선', () => {
    const linkedRow = (slots: { homeSlotId: string | null; awaySlotId: string | null }, official = false) => canonicalDetailsRow({
      teamMatch: {
        ...canonicalDetailsRow().teamMatch,
        ...slots,
        game: { ...canonicalDetailsRow().teamMatch.game, ...(official ? { currentOfficialRevisionId: 'revision-1', currentOfficialRevision: { state: 'OFFICIAL' } } : {}) },
      },
    });

    it('홈이 자리에 연결된 경기의 홈을 PATCH 로 바꾸면 409 SLOT_LINKED 이고 트랜잭션도 열지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(linkedRow({ homeSlotId: 'slot-h', awaySlotId: null }));

      await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' })).rejects.toMatchObject({
        response: { code: 'SLOT_LINKED' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('연결되지 않은 홈을 바꾸는 요청은 SLOT_LINKED 를 거치지 않고 다음 가드(결과 잠금)까지 간다 (대조군)', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1TournamentMatchDetails.findUnique.mockResolvedValue(linkedRow({ homeSlotId: null, awaySlotId: 'slot-a' }, true));

      await expect(service.updateFixture(ownerUser, 'fixture-1', { homeRegistrationId: 'reg-3' })).rejects.toMatchObject({
        response: { code: 'FIXTURE_RESULT_MUST_BE_VOIDED' },
      });
    });
  });

  describe('deleteGroup (deleteTournamentGroupInTx)', () => {
    const arrange = (count: Partial<Record<'groupTeams' | 'byeSlots' | 'tournamentMatchDetails' | 'slots' | 'rankSlots', number>> = {}) => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1TournamentGroup.findUnique.mockResolvedValue({
        ...groupRow(),
        _count: { groupTeams: 0, byeSlots: 0, tournamentMatchDetails: 0, slots: 0, rankSlots: 0, ...count },
      });
    };

    it.each([
      { name: '조 편성 팀', count: { groupTeams: 1 }, code: 'GROUP_HAS_TEAMS' },
      { name: '미정 부전승 자리', count: { byeSlots: 1 }, code: 'GROUP_HAS_TEAMS' },
      { name: '경기', count: { tournamentMatchDetails: 2 }, code: 'GROUP_HAS_FIXTURES' },
      { name: '이 조에 속한 자리', count: { slots: 3 }, code: 'GROUP_HAS_SLOTS' },
      { name: '다른 조의 순위 자리가 이 조를 원천으로 삼는 경우', count: { rankSlots: 1 }, code: 'GROUP_HAS_SLOTS' },
      { name: '팀과 자리가 함께 있으면 팀이 먼저 (기존 우선순위 유지)', count: { groupTeams: 1, slots: 1 }, code: 'GROUP_HAS_TEAMS' },
    ])('$name → 409 $code 이고 조를 지우지 않는다', async ({ count, code }) => {
      arrange(count);

      await expect(service.deleteGroup(ownerUser, 'group-1')).rejects.toMatchObject({ response: { code } });
      expect(prisma.v1TournamentGroup.delete).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });

    it('아무것도 매달려 있지 않으면 지우고 감사 로그에 이전 이름·단계를 남긴다 (대조군)', async () => {
      arrange();

      await expect(service.deleteGroup(ownerUser, 'group-1')).resolves.toEqual({ deleted: true });

      expect(prisma.v1TournamentGroup.delete).toHaveBeenCalledWith({ where: { id: 'group-1' } });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'tournament.bracket.group.delete', targetId: 'group-1', beforeJson: { name: 'A조', phase: 'group' } }),
      });
    });

    it('없는 조는 404 이고 트랜잭션을 열지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1TournamentGroup.findUnique.mockResolvedValue(null);

      await expect(service.deleteGroup(ownerUser, 'ghost')).rejects.toMatchObject({ response: { code: 'GROUP_NOT_FOUND' } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('createEmptyTournamentFixtureInTx', () => {
    const tournament = {
      id: 'tournament-1', sportId: 'sport-1', regionId: null, venue: '서울 경기장', title: '테스트 대회',
      venueAddress: null, latitude: null, longitude: null, venueProvider: null, venueProviderId: null,
      competitionConfigVersionId: '11111111-1111-4111-8111-111111111111',
    };
    const input = { tournament, groupId: 'group-1', round: 'league_r1', fixtureNumber: 1, legNumber: 1, homeSlotId: 'slot-h', awaySlotId: 'slot-a' };
    const arrange = () => { prisma.v1TournamentGroup.findFirst.mockResolvedValue({ name: 'A조' }); };

    it('팀 없이 자리 두 개에 연결된 경기를 만들고 Game 사이드는 "미정" 이름으로 시작한다', async () => {
      arrange();

      await expect(createEmptyTournamentFixtureInTx(prisma as never, { games } as never, activeAdmin, input)).resolves.toEqual({ id: 'fixture-1' });

      expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          tournamentId: 'tournament-1', hostTeamId: null, approvedApplicantTeamId: null,
          homeSlotId: 'slot-h', awaySlotId: 'slot-a', status: 'matched', placeName: '서울 경기장',
          title: '테스트 대회 · A조 · 조별리그 1라운드 1',
        }),
      }));
      expect(prisma.v1TournamentMatchDetails.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ groupId: 'group-1', round: 'league_r1', fixtureNumber: 1, legNumber: 1, homeRegistrationId: null, awayRegistrationId: null }),
      }));
      expect(games.createFromSourceInTransaction).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ sides: [
          { sideKey: 'HOME', teamId: null, displayNameSnapshot: '홈 팀 미정' },
          { sideKey: 'AWAY', teamId: null, displayNameSnapshot: '어웨이 팀 미정' },
        ] }),
        expect.objectContaining({ durableCommandId: 'tournament-fixture:tournament-1:league_r1:1:1' }),
      );
      expect(prisma.v1TeamSchedule.create).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'tournament.bracket.fixture.create', targetId: 'fixture-1' }),
      });
    });

    it('대회 기본 장소의 주소·좌표·출처를 경기 장소 칸으로 그대로 복사한다', async () => {
      arrange();
      const pinned = {
        ...tournament,
        venueAddress: '서울 마포구 월드컵로 1', latitude: 37.55, longitude: 126.9, venueProvider: 'kakao', venueProviderId: '1234',
      };

      await createEmptyTournamentFixtureInTx(prisma as never, { games } as never, activeAdmin, { ...input, tournament: pinned });

      expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          placeName: '서울 경기장', placeAddress: '서울 마포구 월드컵로 1',
          placeLatitude: 37.55, placeLongitude: 126.9, placeProvider: 'kakao', placeProviderId: '1234',
        }),
      }));
    });

    it('출처 없이 좌표만 남은 옛 대회 행은 핀을 버리고 이름만 복사한다', async () => {
      arrange();
      const legacy = { ...tournament, latitude: 37.1, longitude: 127.1 };

      await createEmptyTournamentFixtureInTx(prisma as never, { games } as never, activeAdmin, { ...input, tournament: legacy });

      expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ placeName: '서울 경기장', placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null }),
      }));
    });

    it('자리가 없는 경기(null)는 슬롯 컬럼을 null 로 만든다 (대조군)', async () => {
      arrange();

      await createEmptyTournamentFixtureInTx(prisma as never, { games } as never, activeAdmin, { ...input, homeSlotId: null, awaySlotId: null });

      expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ homeSlotId: null, awaySlotId: null }),
      }));
    });

    it('같은 좌표를 지웠다 다시 만들면 소프트 삭제 이력 수를 반영한 새 멱등 키를 쓴다', async () => {
      arrange();
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([{ teamMatchId: 'old-1' }]);

      await createEmptyTournamentFixtureInTx(prisma as never, { games } as never, activeAdmin, input);

      expect(games.createFromSourceInTransaction).toHaveBeenCalledWith(
        prisma,
        expect.anything(),
        expect.objectContaining({ durableCommandId: 'tournament-fixture:tournament-1:league_r1:1:1:revision:1' }),
      );
    });

    it('이미 쓰는 좌표는 409 FIXTURE_NUMBER_CONFLICT 이고 아무것도 만들지 않는다', async () => {
      arrange();
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue({ teamMatchId: 'existing' });

      await expect(createEmptyTournamentFixtureInTx(prisma as never, { games } as never, activeAdmin, input)).rejects.toMatchObject({
        response: { code: 'FIXTURE_NUMBER_CONFLICT' },
      });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });

    it('이 대회에 없는 조는 404 GROUP_NOT_FOUND', async () => {
      prisma.v1TournamentGroup.findFirst.mockResolvedValue(null);

      await expect(createEmptyTournamentFixtureInTx(prisma as never, { games } as never, activeAdmin, input)).rejects.toMatchObject({
        response: { code: 'GROUP_NOT_FOUND' },
      });
      expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    });
  });

  describe('getBracket — 자리·게임 블록', () => {
    const slotRow = (overrides: Record<string, unknown>) => ({
      id: 'slot-x', tournamentId: 'tournament-1', kind: 'ENTRY', groupId: null, position: 1, byeSortOrder: null, sourceGroupId: null, registrationId: null,
      createdAt: new Date('2026-06-14T00:00:00Z'), updatedAt: new Date('2026-06-14T00:00:00Z'),
      group: null, sourceGroup: null, registration: null, ...overrides,
    });
    const arrange = (fixtures: unknown[], slots: unknown[] = []) => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdmin);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
      prisma.v1TournamentGroup.findMany.mockResolvedValue([]);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue(fixtures);
      prisma.v1TournamentStanding.findMany.mockResolvedValue([]);
      prisma.v1TournamentSlot.findMany.mockResolvedValue(slots);
    };

    it('최상위 slots[] 에 라벨·팀 이름·등록 id 를 싣고, 이 대회 자리만 읽는다', async () => {
      arrange([], [
        slotRow({ id: 'slot-1', groupId: 'group-1', position: 1, group: { name: 'A조', phase: 'group' }, registrationId: 'reg-1', registration: { team: { name: '서울 FC' } } }),
        slotRow({ id: 'slot-2', kind: 'GROUP_RANK', groupId: 'group-f', sourceGroupId: 'group-1', position: 1, group: { name: '4강', phase: 'semi' }, sourceGroup: { name: 'A조' } }),
      ]);

      const result = await service.getBracket(ownerUser, 'tournament-1');

      expect(result.slots).toEqual([
        { id: 'slot-1', kind: 'ENTRY', groupId: 'group-1', bracketTrack: 'overall', sourceGroupId: null, position: 1, byeSortOrder: null, label: 'A조 1번', automaticLabel: 'A조 1번', displayLabel: null, registrationId: 'reg-1', teamName: '서울 FC' },
        { id: 'slot-2', kind: 'GROUP_RANK', groupId: 'group-f', bracketTrack: 'overall', sourceGroupId: 'group-1', position: 1, byeSortOrder: null, label: 'A조 1위', automaticLabel: 'A조 1위', displayLabel: null, registrationId: null, teamName: null },
      ]);
      expect(prisma.v1TournamentSlot.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tournamentId: 'tournament-1' } }));
    });

    it('경기마다 homeSlotId/awaySlotId 와 game 블록(버전·라이브 기록·최신 리비전)을 싣는다', async () => {
      const base = canonicalBracketRow();
      arrange([{
        ...base,
        teamMatch: {
          ...base.teamMatch,
          homeSlotId: 'slot-1',
          awaySlotId: null,
          game: {
            ...base.teamMatch.game,
            version: 5,
            _count: { events: 2 },
            resultRevisions: [{ id: 'rev-2', state: 'DRAFT', score: { home: 1, away: 1, penalties: { home: 4, away: 3 } }, reason: '[quick-result]', supersedesId: 'rev-void' }],
          },
        },
      }]);
      prisma.v1GameEvent.findMany.mockResolvedValue([{ id: 'goal', gameId: 'game-1', type: 'GOAL', reversesEventId: null }]);

      const result = await service.getBracket(ownerUser, 'tournament-1');

      expect(result.fixtures[0]).toMatchObject({
        homeSlotId: 'slot-1',
        awaySlotId: null,
        game: {
          id: 'game-1', state: 'SCHEDULED', version: 5, hasLiveRecords: true,
          latestRevision: { id: 'rev-2', state: 'DRAFT', score: { home: 1, away: 1, penalties: { home: 4, away: 3 } }, entryMethod: 'quick' },
        },
      });
    });

    it('자리도 리비전도 없는 경기는 null/빈 값을 그대로 낸다 (대조군 — 기존 경기 응답이 깨지지 않는다)', async () => {
      arrange([canonicalBracketRow()]);

      const result = await service.getBracket(ownerUser, 'tournament-1');

      expect(result.slots).toEqual([]);
      expect(result.fixtures[0]).toMatchObject({
        homeSlotId: null, awaySlotId: null,
        game: { version: 3, hasLiveRecords: false, hasOfficialResult: false, latestRevision: null },
      });
    });
  });

  // ─── …InTx 추출 함수 끝 (새 describe 는 이 줄 위에 추가한다) ───

});

describe('withScorerRealNames — 어드민 득점 순위의 운영진 실명', () => {
  const goals = [
    { id: 'g1', playerUserId: 'u1', playerName: '골잡이' },
    { id: 'g2', playerUserId: 'u2', playerName: '실명없음' },
    { id: 'g3', playerUserId: null, playerName: '게스트' },
  ];

  it('실명이 있는 득점자에게만 playerRealName 을 붙이고, 나머지는 키를 만들지 않는다', () => {
    const [linked, noRealName, guest] = withScorerRealNames(goals, new Map([['u1', '김실명']]));

    expect(linked).toEqual({ id: 'g1', playerUserId: 'u1', playerName: '골잡이', playerRealName: '김실명' });
    expect(noRealName).not.toHaveProperty('playerRealName');
    expect(guest).not.toHaveProperty('playerRealName');
  });
});
