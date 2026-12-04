/**
 * Contract tests for POST /admin/tournaments/:id/format-switch
 * (TournamentsAdminService.switchFormat).
 */
import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { AdminContextService } from '../common/admin-context.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { kindAwareFindFirst } from '../../test/helpers/kind-aware-find-first';
import { TournamentsAdminService } from './tournaments-admin.service';

const ownerAuthUser = {
  id: 'owner-user-id',
  email: 'admin@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const ownerAdminRecord = {
  id: 'owner-admin-id',
  userId: 'owner-user-id',
  adminRole: 'owner' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};

function makeTournamentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tournament-1',
    kind: 'regular_tournament',
    sportId: 'sport-1',
    sport: { code: 'futsal' },
    title: '전환 테스트 대회',
    status: 'draft',
    format: 'knockout',
    stagePlan: null,
    stagePlanRevision: 1,
    multiFinals: null,
    multiFinalsRevision: 0,
    sixTeamBracket: null,
    sixTeamMode: false,
    tieBreakOrder: null,
    sixTeamDirectFinalOrder: null,
    registrationDeadlineAt: null,
    rosterDeadlineAt: null,
    bracketPublishedAt: null,
    bracketPublishScheduledAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    venueAddress: null,
    venueProvider: null,
    venueProviderId: null,
    parkingInfo: null,
    latitude: null,
    longitude: null,
    coverImageUrl: null,
    listImageUrl: null,
    showDetailImage: true,
    teamCount: 12,
    minPlayers: 6,
    maxPlayers: 10,
    minMatchesPerTeam: null,
    competitionConfigVersionId: null,
    isPublic: true,
    genderCategory: null,
    genderMinMale: null,
    genderMaxMale: null,
    genderMinFemale: null,
    genderMaxFemale: null,
    entryFee: 0,
    bankName: null,
    bankAccount: null,
    bankHolder: null,
    yellowAccumulationLimit: null,
    redCardSuspensionMatches: null,
    teamFoulThreshold: null,
    showTeamFouls: true,
    rulesText: null,
    refundPolicyText: null,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    _count: { registrations: 0, announcements: 0 },
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

describe('TournamentsAdminService.switchFormat', () => {
  let service: TournamentsAdminService;
  let currentRow: ReturnType<typeof makeTournamentRow>;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1TournamentStaffAssignment: { findFirst: jest.Mock };
    v1Tournament: { findFirst: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    v1TeamMatch: { findFirst: jest.Mock; update: jest.Mock };
    v1TournamentRegistration: { count: jest.Mock };
    v1TournamentGroup: {
      count: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      delete: jest.Mock;
    };
    v1TournamentMatchDetails: { count: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock };
    v1TournamentSlot: { findMany: jest.Mock; deleteMany: jest.Mock };
    v1TournamentGroupTeam: { findMany: jest.Mock; deleteMany: jest.Mock };
    v1TournamentStanding: { findMany: jest.Mock; deleteMany: jest.Mock };
    v1TournamentByeSlot: { findMany: jest.Mock; deleteMany: jest.Mock };
    v1TournamentOverallStanding: { findMany: jest.Mock; deleteMany: jest.Mock };
    v1TournamentMatchAdvancementEdge: { findMany: jest.Mock };
    v1TeamSchedule: { findMany: jest.Mock };
    v1TournamentStageTieBreakSetting: { findMany: jest.Mock; deleteMany: jest.Mock };
    v1TournamentStagePeriodSetting: { deleteMany: jest.Mock };
    v1AdminActionLog: { create: jest.Mock };
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    currentRow = makeTournamentRow();
    prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(ownerAdminRecord) },
      v1TournamentStaffAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      v1Tournament: {
        findFirst: jest.fn().mockImplementation((args) => kindAwareFindFirst(currentRow)(args)),
        findUnique: jest.fn().mockImplementation(() => Promise.resolve(currentRow)),
        update: jest.fn().mockImplementation(async ({ data }) => {
          currentRow = {
            ...currentRow,
            format: data.format ?? currentRow.format,
            teamCount: data.teamCount ?? currentRow.teamCount,
            stagePlan: data.stagePlan === Prisma.DbNull ? null : (data.stagePlan ?? currentRow.stagePlan),
            stagePlanRevision: currentRow.stagePlanRevision + 1,
            sixTeamMode: data.sixTeamMode ?? currentRow.sixTeamMode,
            sixTeamBracket: data.sixTeamBracket === Prisma.DbNull ? null : currentRow.sixTeamBracket,
          };
          return currentRow;
        }),
      },
      v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
      v1TournamentRegistration: { count: jest.fn().mockResolvedValue(0) },
      v1TournamentGroup: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        delete: jest.fn().mockResolvedValue({}),
      },
      v1TournamentMatchDetails: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      v1TournamentSlot: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentGroupTeam: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentStanding: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentByeSlot: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentOverallStanding: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentMatchAdvancementEdge: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentStageTieBreakSetting: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1TournamentStagePeriodSetting: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'log-1' }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'tournament-1' }]),
      $transaction: jest.fn(),
    };
    const p = prisma;
    prisma.$transaction.mockImplementation((cb: (tx: typeof p) => Promise<unknown>) => cb(p));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TournamentsAdminService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: { emitNotificationToMany: jest.fn() } },
      ],
    }).compile();

    service = module.get(TournamentsAdminService);
  });

  it('knockout -> staged 전환 시 기본 1단계 stagePlan(≤8팀 분할)을 자동 생성하고 format을 league_knockouts로 바꾼다', async () => {
    const result = await service.switchFormat(ownerAuthUser, 'tournament-1', {
      mode: 'staged',
      teamCount: 12,
    });

    expect(prisma.v1Tournament.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'tournament-1' },
        data: expect.objectContaining({
          format: 'league_knockouts',
          teamCount: 12,
          multiFinals: Prisma.DbNull,
          stagePlan: expect.objectContaining({
            version: 1,
            stages: [
              expect.objectContaining({
                key: 'preliminary',
                pools: expect.arrayContaining([
                  expect.objectContaining({ key: 'preliminary-1', capacity: 6, format: 'league' }),
                  expect.objectContaining({ key: 'preliminary-2', capacity: 6, format: 'league' }),
                ]),
              }),
            ],
          }),
        }),
      }),
    );
    expect(result.format).toBe('league_knockouts');
    expect(result.stagePlan).toBeDefined();
  });

  it('staged -> group_knockout 전환 시 clearExistingBracket=true 이면 조·대진·단계 설정을 정리하고 전환한다', async () => {
    currentRow = makeTournamentRow({
      format: 'league_knockouts',
      stagePlan: {
        version: 1,
        stages: [{ key: 'preliminary', name: '예선', pools: [{ key: 'preliminary-1', name: 'A조', format: 'league', capacity: 6, legs: 1, sources: [] }, { key: 'preliminary-2', name: 'B조', format: 'league', capacity: 6, legs: 1, sources: [] }] }],
      },
    });
    prisma.v1TournamentGroup.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    prisma.v1TournamentGroup.findMany.mockResolvedValueOnce([{ id: 'grp-1', name: 'A조', phase: 'group' }]);
    prisma.v1TournamentGroup.findUnique.mockResolvedValueOnce({
      id: 'grp-1',
      tournamentId: 'tournament-1',
      name: 'A조',
      phase: 'group',
      _count: { groupTeams: 0, byeSlots: 0, tournamentMatchDetails: 0, slots: 0, rankSlots: 0 },
    });

    const result = await service.switchFormat(ownerAuthUser, 'tournament-1', {
      mode: 'group_knockout',
      clearExistingBracket: true,
    });

    expect(prisma.v1TournamentGroup.delete).toHaveBeenCalledWith({ where: { id: 'grp-1' } });
    expect(prisma.v1TournamentStageTieBreakSetting.deleteMany).toHaveBeenCalledWith({ where: { tournamentId: 'tournament-1' } });
    expect(prisma.v1TournamentStagePeriodSetting.deleteMany).toHaveBeenCalledWith({ where: { tournamentId: 'tournament-1' } });
    expect(prisma.v1Tournament.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          format: 'group_knockout',
          stagePlan: Prisma.DbNull,
          multiFinals: Prisma.DbNull,
        }),
      }),
    );
    expect(result.format).toBe('group_knockout');
  });

  it('in_progress 상태이거나 시작한 경기가 있으면 409 TOURNAMENT_FORMAT_LOCKED 를 던진다', async () => {
    currentRow = makeTournamentRow({ status: 'in_progress' });
    await expect(
      service.switchFormat(ownerAuthUser, 'tournament-1', { mode: 'league' }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_FORMAT_LOCKED' } });

    currentRow = makeTournamentRow({ status: 'closed' });
    prisma.v1TeamMatch.findFirst.mockResolvedValueOnce({ id: 'started-tm-1' });
    await expect(
      service.switchFormat(ownerAuthUser, 'tournament-1', { mode: 'league', clearExistingBracket: true }),
    ).rejects.toThrow(ConflictException);
  });

  it('조나 경기가 있는데 clearExistingBracket 없이 전환하면 409 BRACKET_RESET_REQUIRED 를 던진다', async () => {
    prisma.v1TournamentGroup.count.mockResolvedValueOnce(2);
    prisma.v1TournamentMatchDetails.count.mockResolvedValueOnce(3);

    await expect(
      service.switchFormat(ownerAuthUser, 'tournament-1', { mode: 'league' }),
    ).rejects.toMatchObject({
      response: { code: 'BRACKET_RESET_REQUIRED', details: { groupCount: 2, fixtureCount: 3 } },
    });
  });
});
