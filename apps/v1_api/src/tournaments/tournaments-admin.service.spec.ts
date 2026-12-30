/**
 * tournaments-admin.service.spec.ts
 *
 * Contract tests for V1Tournament admin CRUD: admin-role gates, status-transition
 * rules, player-range / sport validation, and idempotent same-status change.
 * Each test asserts observable behaviour (returned shape or thrown error),
 * never a mock for its own sake.
 */
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminContextService } from '../common/admin-context.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CompetitionConfigRegistry } from './competition-config/competition-config-registry';
import { TournamentCompetitionConfig } from './competition-config/tournament-competition-config';
import { FUTSAL_V1_CONFIG } from './competition-config/competition-config.presets';
import { competitionConfigContentHash, validateCompetitionConfig } from './competition-config/competition-config';
import { TournamentsAdminService } from './tournaments-admin.service';
import { kindAwareFindFirst } from '../../test/helpers/kind-aware-find-first';

const ownerAuthUser = { id: 'owner-user-id', email: 'admin@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const supportAuthUser = { id: 'support-user-id', email: 'support@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const nonAdminAuthUser = { id: 'plain-user-id', email: 'user@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };

const ownerAdminRecord = { id: 'owner-admin-id', userId: 'owner-user-id', adminRole: 'owner' as const, status: 'active' as const, user: { accountStatus: 'active' as const } };
const supportAdminRecord = { id: 'support-admin-id', userId: 'support-user-id', adminRole: 'support' as const, status: 'active' as const, user: { accountStatus: 'active' as const } };

function tournamentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tournament-1',
    kind: 'regular_tournament',
    sportId: 'sport-1',
    title: '테스트 대회',
    status: 'draft',
    registrationDeadlineAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    coverImageUrl: null,
    listImageUrl: null,
    showDetailImage: true,
    venueAddress: null,
    venueProvider: null,
    venueProviderId: null,
    parkingInfo: null,
    teamCount: 8,
    minPlayers: 6,
    maxPlayers: 10,
    minMatchesPerTeam: null,
    genderCategory: null,
    genderMinMale: null,
    genderMaxMale: null,
    genderMinFemale: null,
    genderMaxFemale: null,
    entryFee: 120000,
    bankName: null,
    bankAccount: null,
    bankHolder: null,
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
    createdByAdminUserId: 'owner-admin-id',
    createdAt: new Date('2026-06-14T00:00:00.000Z'),
    updatedAt: new Date('2026-06-14T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

// tournamentRow()의 기본 updatedAt — update() 호출부의 CAS(expectedVersion)를 통과시키려면
// dto.expectedVersion을 이 값과 맞춰야 한다(달리 오버라이드한 테스트는 없음).
const TOURNAMENT_ROW_UPDATED_AT = '2026-06-14T00:00:00.000Z';

describe('TournamentsAdminService', () => {
  let service: TournamentsAdminService;
  let fetchSpy: jest.SpyInstance;
  let notifications: { emitNotificationToMany: jest.Mock; emitToManyDeferred: jest.Mock };
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };

    v1TournamentStaffAssignment: { findFirst: jest.Mock };
    v1Sport: { findUnique: jest.Mock };
    v1Tournament: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      groupBy: jest.Mock;
    };
    v1AdminActionLog: { create: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock; count: jest.Mock };
    v1CompetitionConfigVersion: { findFirst: jest.Mock; findUnique: jest.Mock };
    v1TournamentMatchDetails: { count: jest.Mock; findFirst: jest.Mock };
    v1TournamentGroup: { count: jest.Mock; updateMany: jest.Mock };
    v1TournamentStagePeriodSetting: { deleteMany: jest.Mock };
    v1TournamentStageTieBreakSetting: { findMany: jest.Mock };
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    v1TournamentStanding: { count: jest.Mock };
    // 대회 종료 시 후기 요청 알림 수신자(참가 확정 팀의 owner/manager) 조회용.
    v1TournamentRegistration: { findMany: jest.Mock };
    // 대진표 공개 직후 경기 일정 알림 조회용.
    v1TeamMatch: { findMany: jest.Mock };
    v1TeamMembership: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },

      v1TournamentStaffAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      v1Sport: { findUnique: jest.fn() },
      v1Tournament: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }), count: jest.fn().mockResolvedValue(0) },
      // "출전 인원" 기능(LineupSizeConfigResolver/TournamentCompetitionConfig.change) 전용
      // — 대부분의 기존 테스트는 lineupMaxPlayers를 전혀 안 보내거나 종목이 football/futsal이
      // 아니라 이 경로를 안 타므로 unconfigured mock(undefined 반환)으로 둬도 무해하다.
      v1CompetitionConfigVersion: { findFirst: jest.fn(), findUnique: jest.fn() },
      v1TournamentMatchDetails: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
      v1TournamentGroup: { count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentStagePeriodSetting: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentStageTieBreakSetting: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'tournament-1' }]),
      v1TournamentRegistration: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentStanding: { count: jest.fn() },
      $transaction: jest.fn(),
    };
    const p = prisma;
    (prisma.$transaction as jest.Mock).mockImplementation((cb: (tx: typeof p) => Promise<unknown>) => cb(p));

    // 장소 좌표는 클라이언트가 고른 값만 저장한다 — 서버가 외부 지오코딩을 부르면 안 된다.
    fetchSpy = jest.spyOn(global, 'fetch');
    notifications = { emitNotificationToMany: jest.fn().mockResolvedValue(undefined), emitToManyDeferred: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TournamentsAdminService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(TournamentsAdminService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    fetchSpy.mockRestore();
  });

  // ─── admin-role gates ───────────────────────────────────────────────────────

  it('create: non-admin → 403 PERMISSION_DENIED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.create(nonAdminAuthUser, { sportId: 'sport-1', title: 'x' })).rejects.toThrow(ForbiddenException);
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: support admin cannot mutate → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    await expect(service.create(supportAuthUser, { sportId: 'sport-1', title: 'x' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
  });

  it('list: non-admin → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.list(nonAdminAuthUser, {})).rejects.toThrow(ForbiddenException);
  });

  it('list: director sees only assigned tournament rows and the same scoped status counts', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    prisma.v1TournamentStaffAssignment.findFirst.mockResolvedValue({ id: 'assignment-1', tournamentId: 'own', version: 1 });
    const rows = [tournamentRow({ id: 'own', status: 'open' }), tournamentRow({ id: 'other', status: 'open' })]
      .map((row) => ({ ...row, _count: { registrations: 0 } }));
    const visible = (where: { staffAssignments?: unknown }) => where.staffAssignments ? rows.slice(0, 1) : rows;
    prisma.v1Tournament.findMany.mockImplementation(({ where }) => Promise.resolve(visible(where)));
    prisma.v1Tournament.groupBy.mockImplementation(({ where }) => Promise.resolve([{ status: 'open', _count: { _all: visible(where).length } }]));
    const result = await service.list(nonAdminAuthUser, {});
    expect(result.items.map((row) => row.id)).toEqual(['own']);
    expect(result.summary).toMatchObject({ total: 1, byStatus: { open: 1 } });
  });

  it('director access to an unassigned tournament is denied before loading its detail', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.get(nonAdminAuthUser, 'other')).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.v1Tournament.findFirst).not.toHaveBeenCalled();
  });

  // ─── create validation ──────────────────────────────────────────────────────

  it('create: minPlayers > maxPlayers → 400 PLAYER_RANGE_INVALID', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    await expect(
      service.create(ownerAuthUser, { sportId: 'sport-1', title: 'x', teamCount: 8, minPlayers: 10, maxPlayers: 6 }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_PLAYER_RANGE_INVALID' } });
  });

  it('create: missing teamCount → 400 TOURNAMENT_TEAM_COUNT_REQUIRED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);

    await expect(service.create(ownerAuthUser, { sportId: 'sport-1', title: 'x' })).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_TEAM_COUNT_REQUIRED' },
    });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: unknown sportId → 400 SPORT_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue(null);
    await expect(service.create(ownerAuthUser, { sportId: 'ghost', title: 'x', teamCount: 8 })).rejects.toMatchObject({
      response: { code: 'SPORT_NOT_FOUND' },
    });
  });

  it('create: scheduledEndAt before scheduledAt → 400 TOURNAMENT_SCHEDULE_RANGE_INVALID', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);

    await expect(
      service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: 'x',
        teamCount: 8,
        scheduledAt: '2026-08-15T09:00:00.000Z',
        scheduledEndAt: '2026-08-14T18:00:00.000Z',
      }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_SCHEDULE_RANGE_INVALID' } });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: paid tournament without complete bank details is rejected', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);

    await expect(
      service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: '유료 대회',
        teamCount: 8,
        entryFee: 50000,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_PAYMENT_INSTRUCTIONS_REQUIRED' },
    });
    expect(prisma.v1Sport.findUnique).not.toHaveBeenCalled();
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: owner with valid input → returns draft tournament + writes audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow());

    const result = await service.create(ownerAuthUser, {
      sportId: 'sport-1',
      title: '테스트 대회',
      teamCount: 12,
      entryFee: 120000,
      bankName: '국민은행',
      bankAccount: '123-456',
      bankHolder: '팀밋',
      scheduledAt: '2026-08-15T09:00:00.000Z',
      scheduledEndAt: '2026-08-16T18:00:00.000Z',
    });

    expect(result).toMatchObject({
      id: 'tournament-1',
      kind: 'regular_tournament',
      status: 'draft',
      registrationCount: 0,
      entryFee: 120000,
      scheduledEndAt: null,
    });
    expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          teamCount: 12,
          scheduledAt: new Date('2026-08-15T09:00:00.000Z'),
          scheduledEndAt: new Date('2026-08-16T18:00:00.000Z'),
        }),
      }),
    );
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'tournament.create', targetType: 'tournament' }) }),
    );
  });

  it('create: two images and hidden detail persist and round-trip', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Tournament.create.mockImplementation(async ({ data }) => tournamentRow(data));
    const result = await service.create(ownerAuthUser, {
      sportId: 'sport-1', title: '이미지 대회', teamCount: 8,
      coverImageUrl: '/uploads/detail.webp', listImageUrl: '/uploads/list.webp', showDetailImage: false,
    });
    expect(result).toMatchObject({ coverImageUrl: '/uploads/detail.webp', listImageUrl: '/uploads/list.webp', showDetailImage: false });
  });

  it('update: visibility changes preserve both photos and unrelated edits preserve visibility', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    let stored = tournamentRow({ coverImageUrl: '/uploads/detail.webp', listImageUrl: '/uploads/list.webp' });
    prisma.v1Tournament.findFirst.mockImplementation(async () => ({ ...stored, _count: { registrations: 0 } }));
    prisma.v1Tournament.updateMany.mockImplementation(async ({ data }) => { stored = { ...stored, ...data }; return { count: 1 }; });
    const hidden = await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, showDetailImage: false });
    expect(hidden).toMatchObject({ showDetailImage: false, coverImageUrl: '/uploads/detail.webp', listImageUrl: '/uploads/list.webp' });
    const edited = await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: stored.updatedAt.toISOString(), title: '새 제목' });
    expect(edited.showDetailImage).toBe(false);
  });

  // ─── venue snapshot (장소 검색에서 고른 값만 저장) ─────────────────────────────

  const PICKED_VENUE = {
    venue: '잠실종합운동장',
    venueAddress: '서울 송파구 올림픽로 25',
    venueLatitude: 37.5,
    venueLongitude: 127.07,
    venueProvider: 'kakao',
    venueProviderId: '8301',
  };

  it('create: stores the picked venue snapshot as-is and never calls an external geocoder', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow({ venue: '잠실종합운동장' }));

    await service.create(ownerAuthUser, { sportId: 'sport-1', title: '테스트 대회', teamCount: 8, ...PICKED_VENUE });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venue: '잠실종합운동장',
          venueAddress: '서울 송파구 올림픽로 25',
          latitude: 37.5,
          longitude: 127.07,
          venueProvider: 'kakao',
          venueProviderId: '8301',
        }),
      }),
    );
  });

  it('create: a typed-in venue name keeps every pin column null', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow({ venue: '동네 운동장' }));

    await service.create(ownerAuthUser, { sportId: 'sport-1', title: '테스트 대회', teamCount: 8, venue: '동네 운동장' });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venue: '동네 운동장', venueAddress: null, latitude: null, longitude: null, venueProvider: null, venueProviderId: null,
        }),
      }),
    );
  });

  it('create: a partial pin is rejected with PLACE_SNAPSHOT_INCOMPLETE before anything is written', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });

    await expect(
      service.create(ownerAuthUser, { sportId: 'sport-1', title: '테스트 대회', teamCount: 8, venue: '잠실', venueLatitude: 37.5 }),
    ).rejects.toMatchObject({ response: { code: 'PLACE_SNAPSHOT_INCOMPLETE' } });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: no venue → every venue column is null', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow());

    await service.create(ownerAuthUser, { sportId: 'sport-1', title: '테스트 대회', teamCount: 8 });

    expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ venue: null, venueAddress: null, latitude: null, longitude: null, venueProvider: null, venueProviderId: null }),
      }),
    );
  });

  // ─── 대회 표면 봉쇄 ───────────────────────────────────────────────────────────
  // **`changeStatus` 가 이 연쇄의 첫 고리다.** 백필 리그는 `draft` 로 들어오는데,
  // 전이표가 `draft: ['open','cancelled']` 라 종류 조건이 없으면 운영자가 리그를 `open`
  // 으로 바꿀 수 있다. 그 순간 등록 게이트(`status === 'open'`)와 후기 게이트
  // (`status === 'completed'`)가 차례로 열린다 — 다른 PR 의 봉쇄들이 상태 게이트에
  // 기대고 있던 부분이 함께 무너진다.
  // **트랜잭션 안 재조회 2곳**(CAS 실패 후)은 바깥 존재확인이 먼저 막아 단순 호출로는
  // 도달하지 않는다. 그 가드의 존재 이유(두 조회 사이에 행이 바뀜)를 재현해 안쪽을 직접 태운다.
  // 바깥은 정상 대회, 안쪽(select 에 bracketPublishedAt 이 있는 호출)은 리그로 보이게 한다.
  it('publishBracket: 트랜잭션 안 재조회가 리그 행을 막는다 (바깥 통과 후 바뀐 경우)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(
      (args: { select?: Record<string, unknown>; where?: Record<string, unknown> }) =>
        args.select && 'bracketPublishedAt' in args.select
          ? kindAwareFindFirst({ bracketPublishedAt: null, deletedAt: null, kind: 'regular_league' })(args)
          : Promise.resolve(tournamentRow({ bracketPublishedAt: null })),
    );
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 0 }); // CAS 실패 → 재조회로 간다

    await expect(service.publishBracket(ownerAuthUser, 'tournament-1')).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_NOT_FOUND' },
    });
    // 봉쇄가 없으면 리그 행이 돌아와 `TOURNAMENT_BRACKET_PUBLISH_CONFLICT` 가 난다 —
    // 코드가 갈리므로 이 단언이 안쪽 가드를 실제로 검증한다.
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  // 나머지 어드민 경로도 같은 조건으로 막힌다. 각각 **쓰기/노출이 일어나지 않는지**까지 본다.
  it.each([
    ['get', (svc: TournamentsAdminService) => svc.get(ownerAuthUser, 'league-1')],
    ['update', (svc: TournamentsAdminService) => svc.update(ownerAuthUser, 'league-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '바뀐 제목' })],
    ['publishBracket', (svc: TournamentsAdminService) => svc.publishBracket(ownerAuthUser, 'league-1')],
    ['unpublishBracket', (svc: TournamentsAdminService) => svc.unpublishBracket(ownerAuthUser, 'league-1')],
  ])('%s: 리그 id 로는 열리지 않고 쓰기도 일어나지 않는다', async (_name, call) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst(tournamentRow({ kind: 'regular_league' })),
    );
    // 봉쇄가 없으면 실제로 성공하도록 채운다 — 비워 두면 아래 단언이 게이트가 아니라
    // 깨진 mock 덕에 통과한다.
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({}));
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    await expect(call(service)).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_NOT_FOUND' },
    });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it.each(['draft', 'closed', 'open'])('changeStatus: %s에서 지난 마감으로 접수 시작·재개할 수 없다', async (status) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst(tournamentRow({ status, entryFee: 0, registrationDeadlineAt: new Date(Date.now() - 60000) })));
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'open', reason: '접수 재개' })).rejects.toMatchObject({ response: { code: 'REGISTRATION_DEADLINE_PASSED' } });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
  });

  it('changeStatus: 리그 id 는 상태를 바꿀 수 없다 — 쓰기·감사로그 모두 일어나지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst(tournamentRow({ status: 'draft', entryFee: 0, kind: 'regular_league' })),
    );
    // 봉쇄가 없으면 이 전이가 **실제로 성공하도록** 나머지 mock 을 채운다 — 비워 두면
    // 봉쇄를 지웠을 때 downstream 이 죽어 아래 단언이 게이트가 아니라 깨진 mock 덕에 통과한다.
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'open' }));

    await expect(
      service.changeStatus(ownerAuthUser, 'league-1', { status: 'open' }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });

    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('changeStatus: 대회 id 와 kind=null(R1 이전 행)은 그대로 전이된다', async () => {
    // 막는 것만 보면 전부 404 로 만들어도 통과한다. 통과해야 할 것도 확인한다.
    for (const kind of ['regular_tournament', null]) {
      jest.clearAllMocks();
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockImplementation(
        kindAwareFindFirst(tournamentRow({ status: 'draft', entryFee: 0, kind })),
      );
      prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'open' }));

      await expect(
        service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'open' }),
      ).resolves.toMatchObject({ previousStatus: 'draft', status: 'open' });
    }
  });

  // ─── status transitions ───────────────────────────────────────────────────────

  it('changeStatus: draft → open succeeds and records previous/next', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'draft', entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'open' }));

    const result = await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'open' });

    expect(result).toMatchObject({ previousStatus: 'draft', status: 'open', alreadyInStatus: false });
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ fromStatus: 'draft', toStatus: 'open' }) }),
    );
  });

  it('changeStatus: paid tournament without bank details cannot be opened', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'draft' }));

    await expect(
      service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'open' }),
    ).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_PAYMENT_INSTRUCTIONS_REQUIRED' },
    });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
  });

  it('changeStatus: open → completed (skipping in_progress) → 409 TRANSITION_INVALID', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'open' }));
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'completed' })).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_STATUS_TRANSITION_INVALID' },
    });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
  });

  it.each([
    ['in_progress', 'open'],
    ['completed', 'open'],
    ['completed', 'closed'],
    ['completed', 'cancelled'],
    ['cancelled', 'open'],
    ['cancelled', 'in_progress'],
  ] as const)('changeStatus: %s → %s 는 여전히 409 TRANSITION_INVALID', async (from, to) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: from, entryFee: 0 }));
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: to, reason: '사유' })).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_STATUS_TRANSITION_INVALID' },
    });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
  });

  it('changeStatus: 시작한 경기 없는 진행 중 대회는 사유와 함께 접수 마감으로 복귀한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));
    const result = await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'closed', reason: '시작을 잘못 눌렀어요' });
    expect(result).toMatchObject({ previousStatus: 'in_progress', status: 'closed', alreadyInStatus: false });
    expect(prisma.v1Tournament.update).toHaveBeenCalledWith({ where: { id: 'tournament-1' }, data: { status: 'closed' } });
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      fromStatus: 'in_progress', toStatus: 'closed', reason: '시작을 잘못 눌렀어요',
    }) }));
    expect(notifications.emitNotificationToMany).not.toHaveBeenCalled();
  });

  it('changeStatus: 시작·기록·결과가 있는 경기는 접수 마감 복귀를 차단한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue({ teamMatchId: 'started-match' });
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'closed', reason: '실수' }))
      .rejects.toMatchObject({ response: { code: 'TOURNAMENT_ALREADY_STARTED' } });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('changeStatus: 대회 잠금 이후에 상태를 읽어 동시 변경을 덮어쓰지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    let locked = false;
    prisma.$executeRaw.mockImplementation(async () => { locked = true; return 1; });
    prisma.v1Tournament.findFirst.mockImplementation(async () => {
      expect(locked).toBe(true);
      return tournamentRow({ status: 'completed' });
    });
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'closed', reason: '실수' }))
      .rejects.toMatchObject({ response: { code: 'TOURNAMENT_STATUS_TRANSITION_INVALID' } });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
  });

  it('get: 진행 중 대회는 시작 경기 유무에 따라 시작 되돌리기 가능 여부를 내려준다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ ...tournamentRow({ status: 'in_progress' }), _count: { registrations: 0, announcements: 0 } });
    expect(await service.get(ownerAuthUser, 'tournament-1')).toMatchObject({ canRevertStart: true });
    prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue({ teamMatchId: 'started-match' });
    expect(await service.get(ownerAuthUser, 'tournament-1')).toMatchObject({ canRevertStart: false });
  });

  it.each([
    ['completed', 'in_progress'],
    ['cancelled', 'draft'],
    ['in_progress', 'closed'],
  ] as const)('changeStatus: %s → %s 되돌리기는 사유가 있어야 하고 감사 로그에 사유가 남는다', async (from, to) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: from, entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: to }));

    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: to, reason: '  ' })).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_STATUS_REASON_REQUIRED' },
    });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();

    const result = await service.changeStatus(ownerAuthUser, 'tournament-1', { status: to, reason: ' 잘못 눌렀어요 ' });

    expect(result).toMatchObject({ previousStatus: from, status: to, alreadyInStatus: false });
    expect(prisma.v1Tournament.update).toHaveBeenCalledWith({ where: { id: 'tournament-1' }, data: { status: to } });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'tournament.status', reason: '잘못 눌렀어요' }) }),
    );
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ fromStatus: from, toStatus: to, reason: '잘못 눌렀어요' }) }),
    );
    expect(notifications.emitNotificationToMany).not.toHaveBeenCalled();
  });

  it.each(['draft', 'open', 'closed', 'in_progress'] as const)('changeStatus: %s 대회 취소는 사유 필수이며 감사 기록에 저장한다', async (from) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: from }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'cancelled' }));
    for (const reason of [undefined, '', ' \n\t ']) {
      await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'cancelled', reason })).rejects.toMatchObject({
        response: { code: 'TOURNAMENT_STATUS_REASON_REQUIRED' },
      });
    }
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'cancelled', reason: ' 폭우로 안전 확보 불가 ' })).resolves.toMatchObject({ status: 'cancelled' });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'tournament.status', reason: '폭우로 안전 확보 불가' }) }));
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ fromStatus: from, toStatus: 'cancelled', reason: '폭우로 안전 확보 불가' }) }));
  });

  it('changeStatus: 복구한 초안은 다시 열 수 있다 (cancelled → draft → open)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'draft', entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'open' }));
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'open' })).resolves.toMatchObject({
      previousStatus: 'draft',
      status: 'open',
    });
  });

  it('changeStatus: 되돌렸다가 다시 완료해도 후기 요청 알림은 두 번 가지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress', entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'completed' }));
    prisma.v1StatusChangeLog.count.mockResolvedValue(1);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([{ team: { memberships: [{ userId: 'owner-a' }] } }]);

    await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'completed' });

    expect(prisma.v1StatusChangeLog.count).toHaveBeenCalledWith({
      where: { targetType: 'tournament', targetId: 'tournament-1', toStatus: 'completed' },
    });
    expect(notifications.emitNotificationToMany).not.toHaveBeenCalled();
  });

  // 대회가 끝나는 순간이 후기를 쓰는 시점이다. 이 알림이 없으면 사용자가 대회 페이지를
  // 다시 찾아 들어오지 않는 한 후기를 쓸 계기가 없다. 수신자는 대회 후기 작성 권한과
  // 정확히 같아야 한다 — 넓으면 못 쓰는 알림, 좁으면 누락.
  //
  // 2026-08-18 에 상대 팀 후기를 모든 참가 멤버에게 열었으므로(#554) 수신자도 active 멤버
  // 전원이다. 그 전 규칙(owner/manager)을 그대로 뒀더니 프로덕션에서 작성 가능 164명 중
  // 29명만 알림을 받았다.
  it('changeStatus: in_progress → completed 시 참가팀 active 멤버 전원에게 후기 요청 알림을 보낸다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress', entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'completed' }));
    const tournament = { title: '테스트 대회' };
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { tournament, team: { memberships: [{ userId: 'owner-a' }, { userId: 'manager-a' }, { userId: 'member-a' }] } },
      // 같은 사람이 두 팀에 속해 있으면 알림은 한 번만 가야 한다.
      { tournament, team: { memberships: [{ userId: 'manager-a' }, { userId: 'owner-b' }] } },
    ]);

    await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'completed' });

    // 본문 자리에는 문장 대신 대회 이름이 들어간다.
    expect(notifications.emitNotificationToMany).toHaveBeenCalledWith(
      ['owner-a', 'manager-a', 'member-a', 'owner-b'],
      'tournament_completed_review_request',
      'tournament-1',
      undefined,
      { vars: { title: '테스트 대회' } },
    );
    // 조회 조건이 후기 권한과 갈리면 못 쓰는 사람에게 알림이 간다 — 조건 자체를 고정한다.
    const args = prisma.v1TournamentRegistration.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({
      tournamentId: 'tournament-1',
      status: 'confirmed',
      team: { status: 'active', deletedAt: null },
    });
    // 역할 필터가 되살아나면 팀원이 다시 알림에서 빠진다 — 조회·선택 양쪽을 고정한다.
    //
    // 문자열 매칭(`JSON.stringify(args).not.toContain('owner')`) 대신 구조로 본다:
    // 그 방식은 팀명·주석·픽스처 데이터에 'owner' 가 우연히 섞이기만 해도 깨지고(오탐),
    // 정작 확인하려는 것은 "role 필터가 있는가" 하나다.
    expect(args.where.team.memberships.some).toEqual({ status: 'active' });
    expect(args.where.team.memberships.some).not.toHaveProperty('role');
    expect(args.select.team.select.memberships.where).toEqual({ status: 'active' });
    expect(args.select.team.select.memberships.where).not.toHaveProperty('role');
  });

  // 알림은 전이의 부수 효과다 — 전이는 트랜잭션에서 이미 커밋됐으므로, 수신자 조회나 발송이
  // 넘어져도 API 는 성공을 돌려줘야 한다. 여기서 던지면 DB 는 completed 인데 운영자 화면은
  // "완료 처리 실패"로 보이고, 재시도하면 alreadyInStatus 로 돌아와 더 헷갈린다.
  it('changeStatus: 후기 요청 수신자 조회가 실패해도 completed 전이는 성공으로 응답한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress', entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'completed' }));
    prisma.v1TournamentRegistration.findMany.mockRejectedValue(new Error('db connection lost'));

    const result = await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'completed' });

    expect(result).toMatchObject({ status: 'completed', previousStatus: 'in_progress' });
  });

  it('changeStatus: 후기 요청 알림 발송이 실패해도 completed 전이는 성공으로 응답한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress', entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'completed' }));
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { tournament: { title: '테스트 대회' }, team: { memberships: [{ userId: 'owner-a' }] } },
    ]);
    notifications.emitNotificationToMany.mockRejectedValueOnce(new Error('notification infra down'));

    const result = await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'completed' });

    expect(result).toMatchObject({ status: 'completed' });
    expect(notifications.emitNotificationToMany).toHaveBeenCalled();
  });

  it('changeStatus: completed 외 전이에서는 후기 요청 알림을 보내지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'draft', entryFee: 0 }));
    prisma.v1Tournament.update.mockResolvedValue(tournamentRow({ status: 'open' }));

    await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'open' });

    expect(notifications.emitNotificationToMany).not.toHaveBeenCalled();
  });

  it('changeStatus: same status is idempotent (no write)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'open' }));
    const result = await service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'open' });
    expect(result).toMatchObject({ status: 'open', alreadyInStatus: true });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
  });

  it('changeStatus: completed → draft is not a revert path (409)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'completed' }));
    await expect(service.changeStatus(ownerAuthUser, 'tournament-1', { status: 'draft', reason: '사유' })).rejects.toThrow(ConflictException);
  });

  // ─── bracket publish (Task 109 Track 6) ────────────────────────────────────────

  it('publishBracket: not-yet-published tournament → sets bracketPublishedAt + writes audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ bracketPublishedAt: null }));
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.publishBracket(ownerAuthUser, 'tournament-1');

    expect(result.alreadyPublished).toBe(false);
    expect(result.bracketPublishedAt).toEqual(expect.any(String));
    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith({
      where: { id: 'tournament-1', deletedAt: null, bracketPublishedAt: null },
      // 즉시 공개는 남아 있던 예약을 함께 비운다(공개된 뒤의 예약은 의미가 없다).
      data: { bracketPublishedAt: expect.any(Date), bracketPublishScheduledAt: null },
    });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'tournament.bracket_publish' }) }),
    );
    // 대진표 공개는 대회 status와 무관한 이벤트라 status-change 로그는 남기지 않는다.
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  describe('publishBracket 경기 일정 알림', () => {
    const startAt = new Date(Date.now() + 7 * 86_400_000);
    const fixtureRow = {
      id: 'fixture-1',
      startAt,
      placeName: '상암구장',
      updatedAt: new Date('2026-06-14T00:00:00Z'),
      hostTeamId: 'team-a',
      hostTeam: { name: '마포 FC' },
      approvedApplicantTeamId: 'team-b',
      approvedApplicantTeam: { name: '합정 유나이티드' },
    };

    function arrangeFixtures() {
      prisma.v1TeamMatch.findMany.mockResolvedValue([fixtureRow]);
      prisma.v1TournamentRegistration.findMany.mockResolvedValue([{ teamId: 'team-a', players: [{ userId: 'player-a' }] }]);
      prisma.v1TeamMembership.findMany.mockResolvedValue([
        { teamId: 'team-a', userId: 'captain-a', role: 'owner' },
        { teamId: 'team-a', userId: 'player-a', role: 'member' },
        { teamId: 'team-b', userId: 'captain-b', role: 'owner' },
        { teamId: 'team-b', userId: 'bench-b', role: 'member' },
      ]);
    }
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    it('즉시 공개가 일어나면 두 팀의 임원과 참가 명단 선수에게 대회·경기 id 를 묶어 알린다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      // 진입 확인은 공개 전, 알림을 준비하는 조회는 공개 뒤의 행을 본다.
      prisma.v1Tournament.findFirst
        .mockResolvedValueOnce(tournamentRow({ bracketPublishedAt: null }))
        .mockResolvedValue(tournamentRow({ bracketPublishedAt: new Date() }));
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
      arrangeFixtures();

      await service.publishBracket(ownerAuthUser, 'tournament-1');
      await flush();

      expect(notifications.emitToManyDeferred).toHaveBeenCalledTimes(2); // 팀마다 상대가 달라 내용이 갈린다
      const [resolveRecipients, type, targetId, , options] = notifications.emitToManyDeferred.mock.calls[0];
      expect(type).toBe('competition_fixture_scheduled');
      expect(targetId).toBe('tournament-1:fixture-1');
      expect(options).toMatchObject({ vars: { title: '테스트 대회' }, competitionKind: 'regular_tournament' });
      const recipients = (await Promise.all(notifications.emitToManyDeferred.mock.calls.map(([resolve]) => resolve() as Promise<string[]>)))
        .flat()
        .sort();
      expect(recipients).toEqual(['captain-a', 'captain-b', 'player-a']); // 명단 밖 팀원(bench-b)은 제외
      expect(typeof resolveRecipients).toBe('function');
    });

    it('이미 공개된 대진표를 다시 공개하려 하면 알리지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ bracketPublishedAt: new Date() }));
      arrangeFixtures();

      const result = await service.publishBracket(ownerAuthUser, 'tournament-1');
      await flush();

      expect(result.alreadyPublished).toBe(true);
      expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
    });

    const bookedKeys = () =>
      prisma.$executeRaw.mock.calls
        .flatMap(([, ...values]: [unknown, ...unknown[]]) => values)
        .filter((value: unknown): value is string => typeof value === 'string' && value.startsWith('bracket-publish-notice:'));

    it('예약 공개는 지금 알리지 않고, 예약 시각에 알림을 보낼 작업을 같은 트랜잭션에서 예약한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ bracketPublishedAt: null }));
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
      arrangeFixtures();

      const scheduledAt = new Date(Date.now() + 86_400_000);
      await service.publishBracket(ownerAuthUser, 'tournament-1', scheduledAt);
      await flush();

      expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
      expect(bookedKeys()).toEqual([`bracket-publish-notice:tournament-1:${scheduledAt.toISOString()}`]);
    });

    it('예약을 받지 못했으면(경합에서 졌으면) 알림 작업도 예약하지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ bracketPublishedAt: null }));
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.publishBracket(ownerAuthUser, 'tournament-1', new Date(Date.now() + 86_400_000))).rejects.toMatchObject({
        response: { code: 'TOURNAMENT_BRACKET_ALREADY_PUBLISHED' },
      });

      expect(bookedKeys()).toEqual([]);
    });
  });

  it('publishBracket: concurrent requests produce one transition and one audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    let winnerPublishedAt: Date | null = null;
    prisma.v1Tournament.updateMany.mockImplementation(
      ({ data }: { data: { bracketPublishedAt: Date } }) => {
        if (winnerPublishedAt) return Promise.resolve({ count: 0 });
        winnerPublishedAt = data.bracketPublishedAt;
        return Promise.resolve({ count: 1 });
      },
    );
    // 진입 존재 확인과 CAS 실패 후 재조회가 **같은 메서드**(findFirst)를 쓴다 — 대회 표면
    // 헬퍼로 이관하면서 재조회의 `findUnique` 가 없어졌기 때문이다. 이 저장소가 이미 쓰는
    // 방식대로 **select 형태로 어느 호출인지 구분**한다(public-tournament-records 스펙과 동일).
    prisma.v1Tournament.findFirst.mockImplementation((args: { select?: Record<string, unknown> }) =>
      args.select && 'bracketPublishedAt' in args.select
        ? Promise.resolve({ bracketPublishedAt: winnerPublishedAt, deletedAt: null })
        : Promise.resolve(tournamentRow({ bracketPublishedAt: null })),
    );

    const results = await Promise.all([
      service.publishBracket(ownerAuthUser, 'tournament-1'),
      service.publishBracket(ownerAuthUser, 'tournament-1'),
    ]);

    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ alreadyPublished: false }),
        expect.objectContaining({ alreadyPublished: true }),
      ]),
    );
    expect(new Set(results.map((result) => result.bracketPublishedAt)).size).toBe(1);
    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledTimes(2);
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
  });

  it('publishBracket: 예약 시각이 지나 이미 공개 중이면 재예약을 받지 않는다(재비공개 방지)', async () => {
    // 예약 공개는 조회 시점 판정이라 시각이 지나도 bracketPublishedAt 은 null 이다.
    // 여기서 미래 예약을 그대로 받으면 이미 공개된 대진표가 다시 감춰진다.
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(
      tournamentRow({
        bracketPublishedAt: null,
        bracketPublishScheduledAt: new Date(Date.now() - 60_000),
      }),
    );

    const result = await service.publishBracket(
      ownerAuthUser,
      'tournament-1',
      new Date(Date.now() + 86_400_000),
    );

    expect(result.alreadyPublished).toBe(true);
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('publishBracket: 아직 오지 않은 예약이 있으면 재예약은 미래 조건 가드와 함께 기록된다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(
      tournamentRow({
        bracketPublishedAt: null,
        bracketPublishScheduledAt: new Date(Date.now() + 3_600_000),
      }),
    );
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    const next = new Date(Date.now() + 7_200_000);
    const result = await service.publishBracket(ownerAuthUser, 'tournament-1', next);

    expect(result.bracketPublishScheduledAt).toBe(next.toISOString());
    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          bracketPublishedAt: null,
          // 이미 지난 예약(=공개 상태)에는 덮어쓰지 않도록 하는 레이스 가드
          OR: [{ bracketPublishScheduledAt: null }, { bracketPublishScheduledAt: { gt: expect.any(Date) } }],
        }),
        data: { bracketPublishScheduledAt: next },
      }),
    );
  });

  it('publishBracket: already published → idempotent no-op (no write)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const publishedAt = new Date('2026-07-01T00:00:00.000Z');
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ bracketPublishedAt: publishedAt }));

    const result = await service.publishBracket(ownerAuthUser, 'tournament-1');

    expect(result).toEqual({
      tournamentId: 'tournament-1',
      bracketPublishedAt: publishedAt.toISOString(),
      bracketPublishScheduledAt: null,
      alreadyPublished: true,
    });
    expect(prisma.v1Tournament.update).not.toHaveBeenCalled();
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('publishBracket: non-admin → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.publishBracket(nonAdminAuthUser, 'tournament-1')).rejects.toThrow(ForbiddenException);
    expect(prisma.v1Tournament.findFirst).not.toHaveBeenCalled();
  });

  it('publishBracket: support admin cannot mutate → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    await expect(service.publishBracket(supportAuthUser, 'tournament-1')).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
  });

  it('publishBracket: unknown tournament → 404', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);
    await expect(service.publishBracket(ownerAuthUser, 'ghost')).rejects.toThrow(NotFoundException);
  });

  // ─── not found ────────────────────────────────────────────────────────────────

  it('get: unknown id → 404 TOURNAMENT_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);
    await expect(service.get(ownerAuthUser, 'ghost')).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });
    await expect(service.get(ownerAuthUser, 'ghost')).rejects.toThrow(NotFoundException);
  });

  // 신청 팀 수는 취소·미제출 신청을 세지 않는다 — 어드민 개요 "신청 팀"이 실제 참가 후보 수를 말해야 한다.
  describe('신청 팀 수는 유효 신청만 센다', () => {
    const activeRegistrationCount = { select: { registrations: { where: { status: { notIn: ['draft', 'cancelled'] } } } } };

    it('list: 행마다 취소·미제출 신청을 뺀 수를 쓴다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findMany.mockResolvedValue([{ ...tournamentRow(), _count: { registrations: 3 } }]);
      prisma.v1Tournament.groupBy.mockResolvedValue([]);

      await service.list(ownerAuthUser, { limit: 20 });

      expect(prisma.v1Tournament.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ include: { _count: activeRegistrationCount } }),
      );
    });

    it('get: 개요 카드(operationCounts)와 신청 수(registrationCount)가 같은 유효 신청 수를 쓰고 공지 수는 그대로 센다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockResolvedValue({
        ...tournamentRow(),
        _count: { registrations: 3, announcements: 2 },
      });
      prisma.v1TournamentMatchDetails.count.mockResolvedValue(0);

      const result = await service.get(ownerAuthUser, 'tournament-1');

      expect(prisma.v1Tournament.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            _count: { select: { ...activeRegistrationCount.select, announcements: true } },
          }),
        }),
      );
      expect(result.registrationCount).toBe(3);
      expect(result.operationCounts).toMatchObject({ registrations: 3, announcements: 2 });
    });
  });

  // ─── list shape ───────────────────────────────────────────────────────────────

  it('list: returns items with registrationCount + pageInfo', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findMany.mockResolvedValue([{ ...tournamentRow(), _count: { registrations: 3 } }]);
    prisma.v1Tournament.groupBy.mockResolvedValue([
      { status: 'open', _count: { _all: 4 } },
      { status: 'completed', _count: { _all: 2 } },
    ]);
    const result = await service.list(ownerAuthUser, { limit: 20 });
    expect(result.items[0]).toMatchObject({ id: 'tournament-1', registrationCount: 3 });
    expect(result.pageInfo).toMatchObject({ hasNext: false, nextCursor: null });
    expect(result.summary).toEqual({
      total: 6,
      byStatus: { draft: 0, open: 4, closed: 0, in_progress: 0, completed: 2, cancelled: 0 },
    });
  });

  describe('list: visibility filter', () => {
    type Clause = {
      isPublic?: boolean;
      status?: string | { not: string };
      OR?: Clause[];
      AND?: Clause[];
    };
    const row = (id: string, isPublic: boolean, status: string) => ({
      ...tournamentRow({ id, status }),
      isPublic,
      _count: { registrations: 0 },
    });
    const stored = [
      row('pub-1', true, 'open'),
      row('pub-2', true, 'completed'),
      row('hid-1', false, 'open'),
      row('hid-2', false, 'draft'),
      row('cancelled-pub-1', true, 'cancelled'),
      row('cancelled-pub-2', true, 'cancelled'),
      row('cancelled-hid', false, 'cancelled'),
    ];

    // Evaluates the visibility/status parts of the where the service builds, so assertions are on returned rows.
    function matches(r: (typeof stored)[number], c: Clause): boolean {
      if (c.isPublic !== undefined && r.isPublic !== c.isPublic) return false;
      if (typeof c.status === 'string' && r.status !== c.status) return false;
      if (c.status && typeof c.status === 'object' && r.status === c.status.not) return false;
      if (c.OR && !c.OR.some((sub) => matches(r, sub))) return false;
      if (c.AND && !c.AND.every((sub) => matches(r, sub))) return false;
      return true;
    }

    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findMany.mockImplementation(async (args) => stored.filter((r) => matches(r, args.where)));
      prisma.v1Tournament.groupBy.mockImplementation(async (args) => {
        const counts = new Map<string, number>();
        for (const r of stored.filter((x) => matches(x, args.where))) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
        return [...counts].map(([status, count]) => ({ status, _count: { _all: count } }));
      });
    });

    it('public means published and not cancelled; hidden is everything else', async () => {
      const pub = await service.list(ownerAuthUser, { limit: 20, visibility: 'public' });
      expect(pub.items.map((item) => item.id)).toEqual(['pub-1', 'pub-2']);
      const hid = await service.list(ownerAuthUser, { limit: 20, visibility: 'hidden' });
      expect(hid.items.map((item) => item.id)).toEqual(['hid-1', 'hid-2', 'cancelled-pub-1', 'cancelled-pub-2', 'cancelled-hid']);
    });

    it('status counts and total follow the same visibility filter', async () => {
      const pub = await service.list(ownerAuthUser, { limit: 20, visibility: 'public' });
      expect(pub.summary.byStatus.cancelled).toBe(0);
      expect(pub.summary.total).toBe(2);
      const hid = await service.list(ownerAuthUser, { limit: 20, visibility: 'hidden' });
      expect(hid.summary.byStatus.cancelled).toBe(3);
      expect(hid.summary.total).toBe(5);
    });

    it('a status filter combines with visibility instead of replacing it', async () => {
      const result = await service.list(ownerAuthUser, { limit: 20, visibility: 'public', status: 'cancelled' });
      expect(result.items).toEqual([]);
    });

    it('no visibility keeps every row', async () => {
      const all = await service.list(ownerAuthUser, { limit: 20 });
      expect(all.items).toHaveLength(7);
    });
  });

  it('get: returns collection counts for all operation tabs', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({
      ...tournamentRow(),
      // The operation count comes from canonical TeamMatchDetails rows below;
      // the tournament relation count is intentionally not used here.
      _count: { registrations: 7, announcements: 3 },
    });
    prisma.v1TournamentMatchDetails.count.mockResolvedValue(11);

    const result = await service.get(ownerAuthUser, 'tournament-1');

    expect(result.operationCounts).toEqual({ registrations: 7, fixtures: 11, announcements: 3 });
    expect(prisma.v1TournamentMatchDetails.count).toHaveBeenCalledWith({
      where: {
        tournamentId: 'tournament-1',
        teamMatch: {
          deletedAt: null,
          tournamentId: 'tournament-1',
          game: { sourceType: 'TEAM_MATCH' },
        },
      },
    });
  });

  // ─── update ──────────────────────────────────────────────────────────────────

  describe('update: tournament format', () => {
    function arrange(overrides: Record<string, unknown> = {}) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockResolvedValue({ ...tournamentRow(overrides), _count: { registrations: 5, announcements: 0 } });
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
    }

    it.each(['league', 'knockout', 'group_knockout'] as const)('saves %s before brackets exist, even with registrations', async (format) => {
      arrange({ format: format === 'league' ? 'knockout' : 'league' });
      prisma.v1Tournament.updateMany.mockImplementation(async ({ data }) => {
        prisma.v1Tournament.findFirst.mockResolvedValue({ ...tournamentRow({ ...data }), _count: { registrations: 5, announcements: 0 } });
        return { count: 1 };
      });
      const result = await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, format });
      expect(result.format).toBe(format);
      expect(result.formatChangeBlockedReason).toBeNull();
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { format } }));
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
        beforeJson: expect.objectContaining({ format: format === 'league' ? 'knockout' : 'league' }),
        afterJson: expect.objectContaining({ format }),
      }) }));
    });

    it.each(['fixtures', 'groups', 'in_progress', 'completed'])('blocks format changes with %s', async (condition) => {
      arrange({ format: 'group_knockout', status: ['in_progress', 'completed'].includes(condition) ? condition : 'open' });
      if (condition === 'fixtures') prisma.v1TournamentMatchDetails.count.mockResolvedValue(1);
      if (condition === 'groups') prisma.v1TournamentGroup.count.mockResolvedValue(1);
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, format: 'knockout' }))
        .rejects.toMatchObject({ response: { code: 'TOURNAMENT_FORMAT_LOCKED' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('rechecks structure under the bracket mutation lock before writing', async () => {
      arrange({ format: 'group_knockout' });
      prisma.v1TournamentGroup.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, format: 'knockout' }))
        .rejects.toMatchObject({ response: { code: 'TOURNAMENT_FORMAT_LOCKED' } });
      expect(prisma.$executeRaw).toHaveBeenCalled();
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('allows other edits and resending the same format after brackets exist', async () => {
      arrange({ format: 'knockout', status: 'in_progress' });
      prisma.v1TournamentGroup.count.mockResolvedValue(2);
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, format: 'knockout', title: '새 이름' });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { format: 'knockout', title: '새 이름' } }));
    });

    it('admin detail includes the reason for a group-only bracket lock', async () => {
      arrange();
      prisma.v1TournamentGroup.count.mockResolvedValue(1);
      const result = await service.get(ownerAuthUser, 'tournament-1');
      expect(result.formatChangeBlockedReason).toContain('경기와 조를 모두 삭제');
    });
  });

  describe('동점 순서 (대회별 설정)', () => {
    const GOALS_FIRST = ['points', 'goal_difference', 'goals_for', 'head_to_head', 'fair_play', 'fewest_goals_against', 'seeded_draw'];
    const DEFAULT_ORDER = ['points', 'head_to_head', 'goal_difference', 'goals_for', 'fair_play', 'fewest_goals_against', 'seeded_draw'];
    const LEGACY_GOALS_FIRST = ['points', 'goal_difference', 'goals_for', 'head_to_head', 'fair_play', 'seeded_draw'];
    // The "official group result" probe is the only match-details lookup that filters on group phase.
    const officialGroupResultProbe = (exists: boolean) =>
      prisma.v1TournamentMatchDetails.findFirst.mockImplementation(async ({ where }: { where: { group?: unknown } }) =>
        where.group !== undefined && exists ? { teamMatchId: 'fixture-1' } : null);
    function arrange(overrides: Record<string, unknown> = {}) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockResolvedValue({ ...tournamentRow(overrides), _count: { registrations: 5, announcements: 0 } });
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
    }

    it('create: 고른 순서를 저장하고, 기본 순서나 생략은 null 로 둔다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
      prisma.v1Tournament.create.mockImplementation(async ({ data }) => tournamentRow(data));

      const custom = await service.create(ownerAuthUser, { sportId: 'sport-1', title: '대회', teamCount: 8, tieBreakOrder: GOALS_FIRST });
      expect(prisma.v1Tournament.create.mock.calls[0][0].data.tieBreakOrder).toEqual(GOALS_FIRST);
      expect(custom.tieBreakOrder).toEqual(GOALS_FIRST);

      const explicitDefault = await service.create(ownerAuthUser, { sportId: 'sport-1', title: '대회', teamCount: 8, tieBreakOrder: DEFAULT_ORDER });
      expect(prisma.v1Tournament.create.mock.calls[1][0].data.tieBreakOrder).toBeUndefined();
      expect(explicitDefault.tieBreakOrder).toEqual(DEFAULT_ORDER);

      const omitted = await service.create(ownerAuthUser, { sportId: 'sport-1', title: '대회', teamCount: 8 });
      expect(prisma.v1Tournament.create.mock.calls[2][0].data.tieBreakOrder).toBeUndefined();
      expect(omitted.tieBreakOrder).toEqual(DEFAULT_ORDER);
    });

    it('create: 잘못된 순서는 대회를 만들기 전에 400 으로 거절한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
      await expect(service.create(ownerAuthUser, { sportId: 'sport-1', title: '대회', teamCount: 8, tieBreakOrder: ['points', 'seeded_draw'] }))
        .rejects.toMatchObject({ response: { code: 'TIE_BREAK_ORDER_INVALID' } });
      expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
    });

    it('update: 결과가 없으면 순서를 바꾸고 감사 기록에 바뀐 순서를 남긴다', async () => {
      arrange();
      officialGroupResultProbe(false);
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { tieBreakOrder: GOALS_FIRST } }));
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
        beforeJson: expect.objectContaining({ tieBreakOrder: DEFAULT_ORDER }),
        afterJson: expect.objectContaining({ tieBreakOrder: GOALS_FIRST }),
      }) }));
    });

    it('update: null 을 보내면 기본 순서로 되돌린다', async () => {
      arrange({ tieBreakOrder: GOALS_FIRST });
      officialGroupResultProbe(false);
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: null });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { tieBreakOrder: Prisma.DbNull } }));
    });

    it('update: 예선 공식 결과가 하나라도 있으면 순서 변경을 409 TIE_BREAK_ORDER_LOCKED 로 막는다', async () => {
      arrange();
      officialGroupResultProbe(true);
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST }))
        .rejects.toMatchObject({ response: { code: 'TIE_BREAK_ORDER_LOCKED' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('update: 기본 순서로 되돌리는 것도 순서 변경이라 결과가 있으면 막는다', async () => {
      arrange({ tieBreakOrder: GOALS_FIRST });
      officialGroupResultProbe(true);
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: null }))
        .rejects.toMatchObject({ response: { code: 'TIE_BREAK_ORDER_LOCKED' } });
    });

    it('update: 결과가 있어도 같은 순서를 다시 보내는 저장은 막지 않는다 — 다른 칸만 고친다', async () => {
      arrange({ tieBreakOrder: GOALS_FIRST });
      officialGroupResultProbe(true);
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST, title: '새 이름' });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { title: '새 이름' } }));
    });

    it('update: 기본 순서를 명시한 저장도 안 건드린 대회와 같아 결과가 있어도 통과한다', async () => {
      arrange();
      officialGroupResultProbe(true);
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: DEFAULT_ORDER, title: '새 이름' });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { title: '새 이름' } }));
    });

    it('update: 순서를 안 보내면 저장 전에 결과 조회도 하지 않고 순서를 건드리지 않는다', async () => {
      arrange({ tieBreakOrder: GOALS_FIRST });
      officialGroupResultProbe(true);
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '새 이름' });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { title: '새 이름' } }));
      const writeOrder = prisma.v1Tournament.updateMany.mock.invocationCallOrder[0];
      const probeOrders = prisma.v1TournamentMatchDetails.findFirst.mock.calls
        .map(([args], index) => (args.where.group !== undefined ? prisma.v1TournamentMatchDetails.findFirst.mock.invocationCallOrder[index] : null))
        .filter((order): order is number => order !== null);
      expect(probeOrders.filter((order) => order < writeOrder)).toEqual([]);
    });

    it('update: 잠금 확인 뒤 락 안에서 한 번 더 확인한다 — 그 사이 결과가 확정되면 막는다', async () => {
      arrange();
      prisma.v1TournamentMatchDetails.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ teamMatchId: 'fixture-1' });
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST }))
        .rejects.toMatchObject({ response: { code: 'TIE_BREAK_ORDER_LOCKED' } });
      expect(prisma.$executeRaw).toHaveBeenCalled();
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('update: 결과 확정이 쥔 경기 행 잠금이 풀릴 때까지 기다린 뒤에 락 안에서 확인한다', async () => {
      arrange();
      officialGroupResultProbe(false);
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST });
      const gameLockCall = prisma.$queryRaw.mock.calls.findIndex(([strings]) => strings.join('').includes('FROM v1_games'));
      expect(gameLockCall).toBeGreaterThanOrEqual(0);
      const gameLockOrder = prisma.$queryRaw.mock.invocationCallOrder[gameLockCall];
      const writeOrder = prisma.v1Tournament.updateMany.mock.invocationCallOrder[0];
      const probesBetweenLockAndWrite = prisma.v1TournamentMatchDetails.findFirst.mock.calls
        .map(([args], index) => (args.where.group !== undefined ? prisma.v1TournamentMatchDetails.findFirst.mock.invocationCallOrder[index] : null))
        .filter((order): order is number => order !== null && order > gameLockOrder && order < writeOrder);
      expect(probesBetweenLockAndWrite).toHaveLength(1);
    });

    it('update: 순서를 안 바꾸는 저장은 경기 행을 잠그지 않는다', async () => {
      arrange({ tieBreakOrder: GOALS_FIRST });
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST, title: '새 이름' });
      expect(prisma.$queryRaw.mock.calls.some(([strings]) => strings.join('').includes('FROM v1_games'))).toBe(false);
    });

    it('update: 잘못된 순서는 결과 조회 전에 400 으로 거절한다', async () => {
      arrange();
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: ['points', 'head_to_head', 'goal_difference', 'goals_for', 'fair_play', 'points'] }))
        .rejects.toMatchObject({ response: { code: 'TIE_BREAK_ORDER_INVALID' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('get: 지금 쓰는 순서를 돌려주고, 결과가 생기면 잠긴 이유를 같이 준다', async () => {
      arrange({ tieBreakOrder: GOALS_FIRST });
      officialGroupResultProbe(false);
      const open = await service.get(ownerAuthUser, 'tournament-1');
      expect(open.tieBreakOrder).toEqual(GOALS_FIRST);
      expect(open.tieBreakOrderBlockedReason).toBeNull();

      officialGroupResultProbe(true);
      const locked = await service.get(ownerAuthUser, 'tournament-1');
      expect(locked.tieBreakOrderBlockedReason).toContain('결과');
    });

    it('get: 저장한 순서가 없는 대회는 기본 순서를 보여준다', async () => {
      arrange();
      officialGroupResultProbe(false);
      expect((await service.get(ownerAuthUser, 'tournament-1')).tieBreakOrder).toEqual(DEFAULT_ORDER);
    });

    it('create: 옛 6칸 순서는 추첨 앞에 최소 실점을 넣은 7칸으로 저장한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
      prisma.v1Tournament.create.mockImplementation(async ({ data }) => tournamentRow(data));
      await service.create(ownerAuthUser, { sportId: 'sport-1', title: '대회', teamCount: 8, tieBreakOrder: LEGACY_GOALS_FIRST });
      expect(prisma.v1Tournament.create.mock.calls[0][0].data.tieBreakOrder).toEqual(GOALS_FIRST);
    });

    it('update: 단계 설정이 있는 단계의 결과는 대회 순서를 잠그지 않는다(MD-QA #186)', async () => {
      arrange();
      prisma.v1TournamentStageTieBreakSetting.findMany.mockResolvedValue([{ stageKey: 'main' }]);
      // Only the stage with its own order has results; the probe excludes it, so nothing inheriting has a confirmed result.
      prisma.v1TournamentMatchDetails.findFirst.mockImplementation(async ({ where }: { where: { group?: { is?: { OR?: unknown } } } }) =>
        where.group?.is?.OR !== undefined ? null : { teamMatchId: 'fixture-1' });
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST });
      expect(prisma.v1TournamentMatchDetails.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
        group: { is: { phase: 'group', OR: [{ stageKey: null }, { stageKey: { notIn: ['main'] } }] } },
      }) }));
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { tieBreakOrder: GOALS_FIRST } }));
    });

    it('update: 대회 순서를 따르는 단계에 결과가 있으면 여전히 409 이고 사유가 단계 설정을 안내한다', async () => {
      arrange();
      prisma.v1TournamentStageTieBreakSetting.findMany.mockResolvedValue([{ stageKey: 'main' }]);
      officialGroupResultProbe(true);
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, tieBreakOrder: GOALS_FIRST }))
        .rejects.toMatchObject({ response: { code: 'TIE_BREAK_ORDER_LOCKED', message: expect.stringContaining('단계별 동점 순서') } });
    });
  });

  describe('6강 결승 직행 순서 (MD-QA #186)', () => {
    const SIX_STATE = { rounds: ['r1', 'r2', 'r3', 'semi', 'final'], winners: {}, bye: null, manual: false, sourceVersion: null, needsReview: false };
    const GD_FIRST = ['goal_difference', 'goals_for', 'fewest_goals_against'];
    function arrangeSixTeam(overrides: Record<string, unknown> = {}) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst.mockResolvedValue({
        ...tournamentRow({ format: 'knockout', teamCount: 6, sixTeamMode: true, sixTeamBracket: SIX_STATE, ...overrides }),
        _count: { registrations: 6, announcements: 0 },
      });
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
    }

    it('update: 결과가 없으면 순서를 저장하고 감사 기록에 남긴다', async () => {
      arrangeSixTeam();
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sixTeamDirectFinalOrder: GD_FIRST });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ sixTeamDirectFinalOrder: GD_FIRST }) }));
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
        beforeJson: expect.objectContaining({ sixTeamDirectFinalOrder: ['goals_for', 'goal_difference', 'fewest_goals_against'] }),
        afterJson: expect.objectContaining({ sixTeamDirectFinalOrder: GD_FIRST }),
      }) }));
    });

    it('update: 6강 첫 세 경기 중 하나라도 확정되면 409 SIX_TEAM_ORDER_LOCKED', async () => {
      arrangeSixTeam();
      prisma.v1TournamentMatchDetails.findFirst.mockImplementation(async ({ where }: { where: { teamMatchId?: { in: string[] } } }) =>
        where.teamMatchId?.in?.join() === 'r1,r2,r3' ? { teamMatchId: 'r1' } : null);
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sixTeamDirectFinalOrder: GD_FIRST }))
        .rejects.toMatchObject({ response: { code: 'SIX_TEAM_ORDER_LOCKED' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('update: 같은 순서를 다시 보내면 잠겨 있어도 통과하고, 6강 방식이 아니면 400', async () => {
      arrangeSixTeam({ sixTeamDirectFinalOrder: GD_FIRST });
      prisma.v1TournamentMatchDetails.findFirst.mockResolvedValue({ teamMatchId: 'r1' });
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sixTeamDirectFinalOrder: GD_FIRST, title: '새 이름' });
      expect(prisma.v1Tournament.updateMany.mock.calls[0][0].data).not.toHaveProperty('sixTeamDirectFinalOrder');

      prisma.v1Tournament.findFirst.mockResolvedValue({ ...tournamentRow(), _count: { registrations: 0, announcements: 0 } });
      await expect(service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sixTeamDirectFinalOrder: GD_FIRST }))
        .rejects.toMatchObject({ response: { code: 'SIX_TEAM_ORDER_INVALID' } });
    });

    it('get: 지금 쓰는 순서와 잠긴 이유를 돌려준다', async () => {
      arrangeSixTeam();
      prisma.v1TournamentMatchDetails.findFirst.mockImplementation(async ({ where }: { where: { teamMatchId?: unknown } }) =>
        where.teamMatchId !== undefined ? { teamMatchId: 'r1' } : null);
      const result = await service.get(ownerAuthUser, 'tournament-1');
      expect(result.sixTeamDirectFinalOrder).toEqual(['goals_for', 'goal_difference', 'fewest_goals_against']);
      expect(result.sixTeamDirectFinalOrderBlockedReason).toContain('6강 경기 결과');
    });
  });

  describe('update: sport change re-pins the competition config', () => {
    const sports: Record<string, { id: string; code: string }> = {
      'sport-1': { id: 'sport-1', code: 'futsal' },
      'sport-2': { id: 'sport-2', code: 'football' },
    };
    const versionBySportCode: Record<string, string> = { futsal: 'futsal-default-version', football: 'football-default-version' };

    function arrange(row: Record<string, unknown>) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Tournament.findFirst
        .mockResolvedValueOnce(tournamentRow(row))
        .mockResolvedValue({ ...tournamentRow(row), _count: { registrations: 0 } });
      prisma.v1Sport.findUnique.mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(sports[where.id] ?? null));
      prisma.v1CompetitionConfigVersion.findFirst.mockImplementation(
        ({ where }: { where: { sportCode: string } }) => Promise.resolve({ id: versionBySportCode[where.sportCode], version: 1, contentHash: 'h' }),
      );
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
    }

    it('futsal pin without fixtures -> football: sportId and the football default version are written in one CAS update', async () => {
      arrange({ sportId: 'sport-1', competitionConfigVersionId: 'futsal-default-version' });

      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-2' });

      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith({
        where: { id: 'tournament-1', updatedAt: new Date(TOURNAMENT_ROW_UPDATED_AT) },
        data: { sportId: 'sport-2', competitionConfigVersionId: 'football-default-version' },
      });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          beforeJson: expect.objectContaining({ sportId: 'sport-1', competitionConfigVersionId: 'futsal-default-version' }),
          afterJson: expect.objectContaining({ sportId: 'sport-2', competitionConfigVersionId: 'football-default-version' }),
        }),
      });
    });

    it('clears stage and group period overrides because they stay pinned to the previous sport config', async () => {
      arrange({ sportId: 'sport-1', competitionConfigVersionId: 'futsal-default-version' });
      prisma.v1TournamentStagePeriodSetting.deleteMany.mockResolvedValue({ count: 2 });
      prisma.v1TournamentGroup.updateMany.mockResolvedValue({ count: 1 });

      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-2' });

      expect(prisma.v1TournamentStagePeriodSetting.deleteMany).toHaveBeenCalledWith({ where: { tournamentId: 'tournament-1' } });
      expect(prisma.v1TournamentGroup.updateMany).toHaveBeenCalledWith({
        where: { tournamentId: 'tournament-1', competitionConfigVersionId: { not: null } },
        data: { periods: Prisma.DbNull, competitionConfigVersionId: null },
      });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ afterJson: expect.objectContaining({ periodOverridesCleared: 3 }) }),
      });
    });

    it('keeps stage and group period overrides when the sport stays the same', async () => {
      arrange({ sportId: 'sport-1', competitionConfigVersionId: 'futsal-default-version' });

      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-1', title: '새 이름' });

      expect(prisma.v1TournamentStagePeriodSetting.deleteMany).not.toHaveBeenCalled();
      expect(prisma.v1TournamentGroup.updateMany).not.toHaveBeenCalled();
    });

    it('a CAS conflict leaves nothing to commit: the single updateMany carries both columns and no audit log is written', async () => {
      arrange({ sportId: 'sport-1', competitionConfigVersionId: 'futsal-default-version' });
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-2' }),
      ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_VERSION_CONFLICT' } });
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });

    it('fixtures exist -> 409 TOURNAMENT_SPORT_LOCKED, no config lookup and no write', async () => {
      arrange({ sportId: 'sport-1', competitionConfigVersionId: 'futsal-default-version' });
      prisma.v1TournamentMatchDetails.count.mockResolvedValue(1);

      await expect(
        service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-2' }),
      ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_SPORT_LOCKED' } });
      expect(prisma.v1CompetitionConfigVersion.findFirst).not.toHaveBeenCalled();
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it.each(['in_progress', 'completed'])('%s tournament -> 409 TOURNAMENT_SPORT_LOCKED', async (status) => {
      arrange({ sportId: 'sport-1', status });

      await expect(
        service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-2' }),
      ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_SPORT_LOCKED' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('fixtures that appear between the pre-check and the CAS still block the change', async () => {
      arrange({ sportId: 'sport-1' });
      prisma.v1TournamentMatchDetails.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);

      await expect(
        service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-2' }),
      ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_SPORT_LOCKED' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('resending the same sportId leaves the pin untouched, even with fixtures', async () => {
      arrange({ sportId: 'sport-1', competitionConfigVersionId: 'custom-pinned-version' });
      prisma.v1TournamentMatchDetails.count.mockResolvedValue(3);

      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-1' });

      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith({
        where: { id: 'tournament-1', updatedAt: new Date(TOURNAMENT_ROW_UPDATED_AT) },
        data: { sportId: 'sport-1' },
      });
      expect(prisma.v1CompetitionConfigVersion.findFirst).not.toHaveBeenCalled();
    });
  });

  it('update: an unknown changed sport is rejected before the CAS write or audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow());
    prisma.v1Sport.findUnique.mockResolvedValue(null);

    await expect(service.update(ownerAuthUser, 'tournament-1', {
      expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'unknown-sport',
    })).rejects.toMatchObject({ response: { code: 'SPORT_NOT_FOUND' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('update: partial field (title only) persists updated value', async () => {
    // Arrange: admin resolves, existing tournament found, update returns patched row,
    // and get() (called at the end of update()) also resolves via findFirst+_count.
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({ title: '원래 제목' });
    const updated = tournamentRow({ title: '새 제목' });
    prisma.v1Tournament.findFirst
      // first call inside update() to load existing
      .mockResolvedValueOnce(existing)
      // second call inside get() which update() delegates to
      .mockResolvedValueOnce({ ...updated, _count: { registrations: 0 } });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '새 제목' });

    expect(result).toMatchObject({ id: 'tournament-1', title: '새 제목' });
    // Only `title` was in the dto — verify update was called with exactly that field.
    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title: '새 제목' }) }),
    );
  });

  it('update: venue with a picked snapshot replaces the whole snapshot', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({ venue: '기존 장소', latitude: 1, longitude: 1 });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, _count: { registrations: 0 } });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, ...PICKED_VENUE });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venue: '잠실종합운동장', venueAddress: '서울 송파구 올림픽로 25', latitude: 37.5, longitude: 127.07, venueProvider: 'kakao', venueProviderId: '8301',
        }),
      }),
    );
  });

  it('update: renaming the venue without a pin clears the old coordinates and provider', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({ venue: '기존 장소', latitude: 5, longitude: 5, venueProvider: 'kakao', venueProviderId: '1' });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, _count: { registrations: 0 } });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, venue: '다른 이름' });

    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venue: '다른 이름', venueAddress: null, latitude: null, longitude: null, venueProvider: null, venueProviderId: null,
        }),
      }),
    );
  });

  it('update: clearing venue and editable text fields persists null, including the venue snapshot', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({
      venue: '기존 장소',
      parkingInfo: '기존 주차 안내',
      latitude: 5,
      longitude: 5,
      entryFee: 0,
      bankName: '기존 은행',
      rulesText: '기존 규정',
    });
    const updated = tournamentRow({
      venue: null,
      parkingInfo: null,
      latitude: null,
      longitude: null,
      bankName: null,
      rulesText: null,
    });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...updated, _count: { registrations: 0 } });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    await service.update(ownerAuthUser, 'tournament-1', {
      expectedVersion: TOURNAMENT_ROW_UPDATED_AT,
      venue: null,
      parkingInfo: null,
      bankName: null,
      rulesText: null,
    });

    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          venue: null,
          venueAddress: null,
          venueProvider: null,
          venueProviderId: null,
          parkingInfo: null,
          latitude: null,
          longitude: null,
          bankName: null,
          rulesText: null,
        }),
      }),
    );
  });

  it('update: venue not included in dto → leaves the venue snapshot untouched', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({ venue: '기존 장소', latitude: 5, longitude: 5 });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, _count: { registrations: 0 } });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '제목만 변경' });

    const updateCallData = prisma.v1Tournament.updateMany.mock.calls[0][0].data;
    for (const key of ['venue', 'venueAddress', 'latitude', 'longitude', 'venueProvider', 'venueProviderId']) {
      expect(updateCallData).not.toHaveProperty(key);
    }
  });

  it.each([
    ['address only', { venueAddress: '서울 마포구' }],
    ['pin only', { venueLatitude: 37.5, venueLongitude: 126.9, venueProvider: 'kakao', venueProviderId: 'p1' }],
  ])('update: venue fields without venue (%s) → 400 PLACE_NAME_REQUIRED and nothing is written', async (_label, place) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({ venue: '기존 장소' });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, _count: { registrations: 0 } });

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '제목', ...place }),
    ).rejects.toMatchObject({ status: 400, response: { code: 'PLACE_NAME_REQUIRED' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: rejects scheduledEndAt earlier than final scheduledAt', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(
      tournamentRow({ scheduledAt: new Date('2026-08-15T09:00:00.000Z') }),
    );

    await expect(
      service.update(ownerAuthUser, 'tournament-1', {
        expectedVersion: TOURNAMENT_ROW_UPDATED_AT,
        scheduledEndAt: '2026-08-14T18:00:00.000Z',
      }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_SCHEDULE_RANGE_INVALID' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  // ─── 명단 제출 마감 ≥ 신청 마감 ─────────────────────────────────────────────
  // 명단 마감이 신청 마감보다 앞서면 신청을 받는 중에 명단이 먼저 닫혀, 늦게 확정된 팀은
  // 명단을 한 번도 못 낸다(alpha 실데이터: 생성 마법사 기본값 D-7 < D-3).
  describe('roster deadline order', () => {
    const REG = '2026-10-12T14:59:00.000Z';
    const BEFORE_REG = '2026-10-08T14:59:00.000Z';
    const AFTER_REG = '2026-10-13T14:59:00.000Z';
    const createDto = (deadlines: { registrationDeadlineAt?: string; rosterDeadlineAt?: string }) => ({
      sportId: 'sport-1',
      title: '테스트 대회',
      teamCount: 8,
      ...deadlines,
    });
    function arrangeCreate() {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
      prisma.v1Tournament.create.mockResolvedValue(tournamentRow());
    }
    function arrangeUpdate(existing: Record<string, unknown>) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      const row = tournamentRow({ rosterDeadlineAt: null, ...existing });
      prisma.v1Tournament.findFirst
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({ ...row, _count: { registrations: 0 } });
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
    }

    it('create: 명단 마감이 신청 마감보다 앞서면 400 ROSTER_DEADLINE_BEFORE_REGISTRATION_DEADLINE', async () => {
      arrangeCreate();
      await expect(
        service.create(ownerAuthUser, createDto({ registrationDeadlineAt: REG, rosterDeadlineAt: BEFORE_REG })),
      ).rejects.toMatchObject({ response: { code: 'ROSTER_DEADLINE_BEFORE_REGISTRATION_DEADLINE' } });
      expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
    });

    it.each([
      ['같은 시각', REG],
      ['뒤', AFTER_REG],
    ])('create: 명단 마감이 신청 마감과 %s면 통과한다', async (_label, roster) => {
      arrangeCreate();
      await service.create(ownerAuthUser, createDto({ registrationDeadlineAt: REG, rosterDeadlineAt: roster }));
      expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ rosterDeadlineAt: new Date(roster) }) }),
      );
    });

    it('create: 명단 마감을 비우면 검사하지 않고 마감 없이 저장한다', async () => {
      arrangeCreate();
      await service.create(ownerAuthUser, createDto({ registrationDeadlineAt: REG }));
      expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ rosterDeadlineAt: null }) }),
      );
    });

    it('update: 기존 신청 마감보다 앞선 명단 마감으로 바꾸면 400', async () => {
      arrangeUpdate({ registrationDeadlineAt: new Date(REG) });
      await expect(
        service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, rosterDeadlineAt: BEFORE_REG }),
      ).rejects.toMatchObject({ response: { code: 'ROSTER_DEADLINE_BEFORE_REGISTRATION_DEADLINE' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it('update: 신청 마감만 기존 명단 마감 뒤로 미뤄도 합친 값으로 막는다', async () => {
      arrangeUpdate({ rosterDeadlineAt: new Date(BEFORE_REG) });
      await expect(
        service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, registrationDeadlineAt: REG }),
      ).rejects.toMatchObject({ response: { code: 'ROSTER_DEADLINE_BEFORE_REGISTRATION_DEADLINE' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['같거나 뒤로 바꾸면', { rosterDeadlineAt: AFTER_REG }],
      ['명단 마감을 비우면', { rosterDeadlineAt: null }],
    ])('update: 명단 마감을 %s 통과한다', async (_label, patch) => {
      arrangeUpdate({ registrationDeadlineAt: new Date(REG), rosterDeadlineAt: new Date(BEFORE_REG) });
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, ...patch });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalled();
    });

    it('update: 순서가 어긋난 기존 대회라도 마감을 안 건드리는 수정은 막지 않는다', async () => {
      arrangeUpdate({ registrationDeadlineAt: new Date(REG), rosterDeadlineAt: new Date(BEFORE_REG) });
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '제목만 변경' });
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalled();
    });
  });

  it('update: minPlayers > maxPlayers (merged with existing) → 400 TOURNAMENT_PLAYER_RANGE_INVALID', async () => {
    // Existing has minPlayers=6, maxPlayers=10. Sending minPlayers=11 should fail
    // the merged-range check (11 > 10).
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ minPlayers: 6, maxPlayers: 10 }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, minPlayers: 11 }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_PLAYER_RANGE_INVALID' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: sending only maxPlayers that falls below existing minPlayers → 400', async () => {
    // Existing: minPlayers=6, maxPlayers=10. Sending maxPlayers=3 makes merged (6,3) invalid.
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ minPlayers: 6, maxPlayers: 10 }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, maxPlayers: 3 }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_PLAYER_RANGE_INVALID' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: non-existent tournament → 404 TOURNAMENT_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await expect(
      service.update(ownerAuthUser, 'ghost-tournament', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '변경 시도' }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: emits audit log with before/after titles', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({ title: '이전 제목' });
    const updated = tournamentRow({ title: '이후 제목' });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...updated, _count: { registrations: 0 } });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '이후 제목' });

    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'tournament.update',
          targetType: 'tournament',
          targetId: 'tournament-1',
          beforeJson: expect.objectContaining({ title: '이전 제목' }),
          afterJson: expect.objectContaining({ title: '이후 제목' }),
        }),
      }),
    );
  });

  // X03 회귀 테스트 — 관리자 두 탭이 같은 대회를 동시 편집하면 나중 저장(stale)이 CAS 충돌
  // 경고 없이 앞선 저장을 조용히 덮어쓰던 결함. 아래 두 테스트가 두 방어선을 각각 증명한다.
  it('update: stale expectedVersion (다른 값이 이미 저장된 뒤) → 409 TOURNAMENT_VERSION_CONFLICT, 쓰기 시도 자체가 없음', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({}));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', {
        expectedVersion: '2020-01-01T00:00:00.000Z',
        title: 'B탭이 보낸 낡은 편집',
      }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_VERSION_CONFLICT' } });

    // 빠른 실패 — existing.updatedAt과 다르면 트랜잭션/쓰기 자체를 시도하지 않는다.
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: expectedVersion은 일치했지만 원자적 갱신 시점에 이미 바뀌어 있음(count=0) → 409 TOURNAMENT_VERSION_CONFLICT', async () => {
    // 사전 체크(existing.updatedAt) 통과 후, 실제 쓰기 직전 다른 트랜잭션이 먼저 커밋된
    // 경합 상황을 재현한다 — updateMany의 where절(id+updatedAt)이 0건을 갱신하면 원자적
    // CAS가 이 경우도 잡아야 한다(사전 체크 하나만으로는 이 창을 못 막는다).
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({}));
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.update(ownerAuthUser, 'tournament-1', {
        expectedVersion: TOURNAMENT_ROW_UPDATED_AT,
        title: '경합에서 진 편집',
      }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_VERSION_CONFLICT' } });

    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'tournament-1', updatedAt: new Date(TOURNAMENT_ROW_UPDATED_AT) },
      }),
    );
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('create: rejects an impossible mixed gender quota', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);

    await expect(
      service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: '혼성 대회',
        teamCount: 8,
        maxPlayers: 10,
        genderCategory: 'mixed',
        genderMinMale: 6,
        genderMinFemale: 5,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_GENDER_QUOTA_CONFIG_INVALID' },
    });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: persists a valid mixed gender quota', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Tournament.create.mockResolvedValue(
      tournamentRow({
        genderCategory: 'mixed',
        genderMinMale: 2,
        genderMaxMale: 6,
        genderMinFemale: 2,
        genderMaxFemale: 6,
      }),
    );

    const result = await service.create(ownerAuthUser, {
      sportId: 'sport-1',
      title: '혼성 대회',
      teamCount: 8,
      genderCategory: 'mixed',
      genderMinMale: 2,
      genderMaxMale: 6,
      genderMinFemale: 2,
      genderMaxFemale: 6,
    });

    expect(result).toMatchObject({
      genderCategory: 'mixed',
      genderMinMale: 2,
      genderMaxMale: 6,
      genderMinFemale: 2,
      genderMaxFemale: 6,
    });
  });

  it('update: changing maxPlayers revalidates the retained mixed quota', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(
      tournamentRow({
        maxPlayers: 10,
        genderCategory: 'mixed',
        genderMinMale: 5,
        genderMinFemale: 4,
      }),
    );

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, maxPlayers: 8 }),
    ).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_GENDER_QUOTA_CONFIG_INVALID' },
    });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: genderCategory null clears a saved category and the four mixed bounds with it', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    let stored = tournamentRow({
      genderCategory: 'mixed',
      genderMinMale: 2,
      genderMaxMale: 6,
      genderMinFemale: 2,
      genderMaxFemale: 6,
    });
    prisma.v1Tournament.findFirst.mockImplementation(async () => ({ ...stored, _count: { registrations: 0 } }));
    prisma.v1Tournament.updateMany.mockImplementation(async ({ data }) => { stored = { ...stored, ...data }; return { count: 1 }; });

    const result = await service.update(ownerAuthUser, 'tournament-1', {
      expectedVersion: TOURNAMENT_ROW_UPDATED_AT,
      genderCategory: null,
    });

    expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          genderCategory: null,
          genderMinMale: null,
          genderMaxMale: null,
          genderMinFemale: null,
          genderMaxFemale: null,
        }),
      }),
    );
    expect(result).toMatchObject({
      genderCategory: null,
      genderMinMale: null,
      genderMaxMale: null,
      genderMinFemale: null,
      genderMaxFemale: null,
    });
  });

  it('update: omitting genderCategory keeps the saved category and its bounds', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    let stored = tournamentRow({ genderCategory: 'mixed', genderMinMale: 2, genderMaxMale: 6 });
    prisma.v1Tournament.findFirst.mockImplementation(async () => ({ ...stored, _count: { registrations: 0 } }));
    prisma.v1Tournament.updateMany.mockImplementation(async ({ data }) => { stored = { ...stored, ...data }; return { count: 1 }; });

    const result = await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '새 제목' });

    expect(result).toMatchObject({ genderCategory: 'mixed', genderMinMale: 2, genderMaxMale: 6 });
    const [{ data }] = prisma.v1Tournament.updateMany.mock.calls.at(-1) as [{ data: Record<string, unknown> }];
    expect(data).not.toHaveProperty('genderCategory');
  });

  it('create: rejects a gender maximum above the roster capacity', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);

    await expect(
      service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: '혼성 대회',
        teamCount: 8,
        maxPlayers: 10,
        genderCategory: 'mixed',
        genderMaxFemale: 11,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_GENDER_QUOTA_CONFIG_INVALID' },
    });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  // ─── "출전 인원" (lineup size) ──────────────────────────────────────────────

  it('create: sport without competition-config coverage + no lineupMaxPlayers → competitionConfigVersionId stays null (unchanged baseline)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' }); // no `code` — e.g. 배드민턴 등 아직 미지원 종목
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow());

    await service.create(ownerAuthUser, { sportId: 'sport-1', title: 'x', teamCount: 8 });

    expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ competitionConfigVersionId: null }) }),
    );
    expect(prisma.v1CompetitionConfigVersion.findFirst).not.toHaveBeenCalled();
  });

  it('create: explicit lineupMaxPlayers on an unsupported sport → 422 COMPETITION_CONFIG_SPORT_UNSUPPORTED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'badminton' });

    await expect(
      service.create(ownerAuthUser, { sportId: 'sport-1', title: 'x', teamCount: 8, lineupMaxPlayers: 5 }),
    ).rejects.toMatchObject({ response: { code: 'COMPETITION_CONFIG_SPORT_UNSUPPORTED' } });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: unsupported lineupMaxPlayers value for a supported sport → 422 LINEUP_SIZE_UNSUPPORTED, listing valid options', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });

    await expect(
      service.create(ownerAuthUser, { sportId: 'sport-1', title: 'x', teamCount: 8, lineupMaxPlayers: 7 }),
    ).rejects.toMatchObject({
      response: { code: 'LINEUP_SIZE_UNSUPPORTED', message: expect.stringContaining('5명/6명') },
    });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('create: reuses an existing competition-config version when its content already matches (find-or-create hit)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue({
      id: 'existing-config-version-6',
      version: 2,
      contentHash: 'hash-6',
    });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow());

    await service.create(ownerAuthUser, {
      sportId: 'sport-1',
      title: 'x',
      teamCount: 8,
      lineupMaxPlayers: 6,
    });

    expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ competitionConfigVersionId: 'existing-config-version-6' }),
      }),
    );
  });

  it('create: sport has competition-config coverage but lineupMaxPlayers omitted → defaults to the canonical maxPlayers', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue({
      id: 'default-futsal-config-version',
      version: 1,
      contentHash: 'hash-default',
    });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow());

    await service.create(ownerAuthUser, { sportId: 'sport-1', title: 'x', teamCount: 8 });

    // futsal-v1의 canonical maxPlayers(6)로 조회했는지는 findFirst 호출 인자(where.contentHash)로
    // 직접 검증할 수 없으니(콘텐츠 해시라 불투명) 대신 find-or-create가 실제로 실행됐다는 것과
    // 그 결과가 대회에 반영됐다는 것을 검증한다 — canonical 기본값 파생 자체는
    // lineup-size.spec.ts가 순수 함수 단위로 이미 증명한다.
    expect(prisma.v1CompetitionConfigVersion.findFirst).toHaveBeenCalled();
    expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ competitionConfigVersionId: 'default-futsal-config-version' }),
      }),
    );
  });

  it('create: returns the saved futsal lineup and substitution policy from its pinned config version', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue({
      id: 'futsal-lineup-6-limited-4',
      version: 2,
      contentHash: 'hash-futsal-lineup-6-limited-4',
    });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow({
      competitionConfigVersionId: 'futsal-lineup-6-limited-4',
    }));
    prisma.v1CompetitionConfigVersion.findUnique.mockResolvedValue({
      lineup: {
        minPlayers: 3,
        maxPlayers: 6,
        substitutions: 'limited',
        maxSubstitutions: 4,
      },
    });

    const result = await service.create(ownerAuthUser, {
      sportId: 'sport-1',
      title: '풋살 대회',
      teamCount: 8,
      lineupMaxPlayers: 6,
      substitutionMode: 'limited',
      maxSubstitutions: 4,
    });

    expect(result).toMatchObject({
      competitionConfigVersionId: 'futsal-lineup-6-limited-4',
      lineupMaxPlayers: 6,
      lineupMinPlayers: 3,
      substitutionMode: 'limited',
      maxSubstitutions: 4,
    });
  });

  it.each([null, 4])('create: returns the persisted minMatchesPerTeam value (%s)', async (minMatchesPerTeam) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Tournament.create.mockResolvedValue(tournamentRow({ minMatchesPerTeam }));

    const result = await service.create(ownerAuthUser, {
      sportId: 'sport-1',
      title: '리그 방식 대회',
      format: 'league',
      teamCount: 8,
      minMatchesPerTeam,
    });

    expect(result.minMatchesPerTeam).toBe(minMatchesPerTeam);
  });

  it('create: fails config reads before writing a tournament or audit row', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue({
      id: 'futsal-lineup-6',
      version: 1,
      contentHash: 'hash-futsal-lineup-6',
    });
    prisma.v1CompetitionConfigVersion.findUnique.mockRejectedValue(new Error('config read failed'));

    await expect(service.create(ownerAuthUser, {
      sportId: 'sport-1',
      title: '풋살 대회',
      teamCount: 8,
      lineupMaxPlayers: 6,
    })).rejects.toThrow('config read failed');

    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });

  it('update: lineupMaxPlayers on an in_progress tournament → 409 TOURNAMENT_LINEUP_SIZE_LOCKED, no reads/writes', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, lineupMaxPlayers: 6 }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_LINEUP_SIZE_LOCKED' } });
    expect(prisma.v1CompetitionConfigVersion.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: lineupMaxPlayers on a completed tournament → 409 TOURNAMENT_LINEUP_SIZE_LOCKED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'completed' }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, lineupMaxPlayers: 6 }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_LINEUP_SIZE_LOCKED' } });
  });

  it('update: changing sportId and lineupMaxPlayers in the same request → 400 TOURNAMENT_LINEUP_SIZE_SPORT_CHANGE_CONFLICT', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ sportId: 'sport-1', status: 'draft' }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, sportId: 'sport-2', lineupMaxPlayers: 6 }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_LINEUP_SIZE_SPORT_CHANGE_CONFLICT' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  it('update: draft tournament + valid lineupMaxPlayers → resolves a version and pins it via TournamentCompetitionConfig.change()', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({
      sportId: 'sport-1',
      status: 'draft',
      competitionConfigVersionId: 'old-config-version',
    });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing) // update()'s own `existing` fetch
      .mockResolvedValueOnce({
        // get()'s re-fetch at the end of update() — includes the `sport` relation
        // (get()'s query asks for `sport: { select: { code: true } }`) and the
        // newly-pinned competitionConfigVersionId, both needed by loadLineupInfo().
        ...tournamentRow({ competitionConfigVersionId: 'new-config-version-6' }),
        sport: { code: 'futsal' },
        _count: { registrations: 0, fixtures: 0, announcements: 0 },
      });
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue({
      id: 'new-config-version-6',
      version: 3,
      contentHash: 'hash-6-new',
    });
    prisma.v1CompetitionConfigVersion.findUnique.mockResolvedValue({
      ...FUTSAL_V1_CONFIG,
      lineup: { ...FUTSAL_V1_CONFIG.lineup, minPlayers: 3, maxPlayers: 6 },
    });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    // 같은 트랜잭션의 설정 핀 쓰기도 Prisma @updatedAt을 갱신한다.
    const freshVersionAfterConfigChange = '2026-09-17T03:00:00.000Z';
    const changeSpy = jest.spyOn(TournamentCompetitionConfig.prototype, 'changeInTransaction').mockResolvedValue({
      changed: true,
      currentCompetitionConfigVersionId: 'new-config-version-6',
      expectedVersion: freshVersionAfterConfigChange,
      previewHash: 'hash-6-new',
      impact: { fixtureCount: 0, completedFixtureCount: 0, standingCount: 0, requiresRecalculation: false },
      confirmationRequired: false,
      teamMatchesRepointed: 0,
    });

    try {
      await service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, lineupMaxPlayers: 6 });
      expect(changeSpy).toHaveBeenCalledWith(
        prisma,
        ownerAuthUser,
        'tournament-1',
        expect.objectContaining({
          competitionConfigVersionId: 'new-config-version-6',
          expectedVersion: existing.updatedAt.toISOString(),
        }),
      );
      // 후속 일반 필드 쓰기도 설정 핀이 발행한 새 버전으로 CAS해야 한다.
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'tournament-1', updatedAt: new Date(freshVersionAfterConfigChange) },
        }),
      );
    } finally {
      changeSpy.mockRestore();
    }
  });

  it('update: lineupMaxPlayers blocked when change() reports confirmationRequired (already-recorded results)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(
      tournamentRow({ sportId: 'sport-1', status: 'closed', competitionConfigVersionId: 'old-config-version' }),
    );
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValue({
      id: 'new-config-version-6',
      version: 3,
      contentHash: 'hash-6-new',
    });

    const changeSpy = jest.spyOn(TournamentCompetitionConfig.prototype, 'changeInTransaction').mockResolvedValue({
      changed: false,
      currentCompetitionConfigVersionId: 'old-config-version',
      requestedCompetitionConfigVersionId: 'new-config-version-6',
      expectedVersion: new Date().toISOString(),
      previewHash: 'hash-6-new',
      impact: { fixtureCount: 4, completedFixtureCount: 2, standingCount: 2, requiresRecalculation: true },
      confirmationRequired: true,
      teamMatchesRepointed: 0,
    });

    try {
      await expect(
        service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, lineupMaxPlayers: 6 }),
      ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_LINEUP_SIZE_LOCKED' } });
      expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
    } finally {
      changeSpy.mockRestore();
    }
  });

  // ─── "교체 방식/횟수" (substitution policy) ─────────────────────────────────

  it('create: substitutionMode "rolling" together with an explicit maxSubstitutions → 400 TOURNAMENT_SUBSTITUTION_POLICY_INVALID', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);

    await expect(
      service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: 'x',
        teamCount: 8,
        substitutionMode: 'rolling',
        maxSubstitutions: 5,
      }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_SUBSTITUTION_POLICY_INVALID' } });
    expect(prisma.v1Tournament.create).not.toHaveBeenCalled();
  });

  it('update: substitutionMode on an in_progress tournament → 409 TOURNAMENT_LINEUP_SIZE_LOCKED (same lock as lineup size)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, substitutionMode: 'rolling' }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_LINEUP_SIZE_LOCKED' } });
    expect(prisma.v1Tournament.updateMany).not.toHaveBeenCalled();
  });

  /**
   * alpha 실측: 교체 방식만 담은 PATCH 가 "이미 기록된 경기 결과가 있어 **출전 인원**을
   * 변경할 수 없어요"로 거부됐다. 운영자는 출전 인원을 건드리지도 않았으므로 무엇이
   * 막혔는지 알 수 없고, 손대지도 않은 필드를 고치려 들게 된다. 두 필드군이 한 게이트를
   * 공유하는 것은 맞지만 **메시지는 시도한 것**을 말해야 한다.
   */
  it('update: 교체 설정만 바꿨다면 잠금 메시지도 교체 설정이라고 말한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));

    // 포함 검사만으로는 '출전 인원·교체 설정' 과 구분되지 않는다 — 손대지 않은 필드가
    // **빠져 있는지**가 이 테스트의 핵심이므로 메시지를 직접 꺼내 본다.
    const message = await service
      .update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, substitutionMode: 'rolling' })
      .then(
        () => { throw new Error('거부되지 않았다'); },
        (err: { response?: { code?: string; message?: string } }) => {
          expect(err.response?.code).toBe('TOURNAMENT_LINEUP_SIZE_LOCKED');
          return err.response?.message ?? '';
        },
      );
    expect(message).toContain('교체 설정');
    expect(message).not.toContain('출전 인원');
  });

  it('update: 출전 인원만 바꿨다면 잠금 메시지도 출전 인원이라고 말한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, lineupMaxPlayers: 5 }),
    ).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_LINEUP_SIZE_LOCKED', message: expect.stringContaining('출전 인원을') },
    });
  });

  /**
   * 이 잠금은 **이 폼에서만** 막히는 것이고 소급 영향을 확인하는 전용 경로로는 바꿀 수 있다.
   * 문구가 "변경할 수 없어요"로 끝나면 운영자는 영구 불가로 읽고 엉뚱한 우회를 시도한다 —
   * alpha 실측에서 경기 결과를 void 해도 풀리지 않는 것을 확인했다(게이트가 세는
   * startedGameCount 는 결과뿐 아니라 라인업·이벤트·경기 상태까지 보므로 void 로는 0이
   * 되지 않는다). 되돌릴 방법이 있는데 없다고 믿게 두면 안 된다.
   */
  it('update: 잠금 메시지가 현재 화면에서 바꿀 수 없는 이유를 명확히 알린다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));

    const message = await service
      .update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, substitutionMode: 'rolling' })
      .then(
        () => { throw new Error('거부되지 않았다'); },
        (err: { response?: { message?: string } }) => err.response?.message ?? '',
      );

    expect(message).toContain('교체 설정');
    expect(message).toContain('이 화면에서는 바꿀 수 없어요');
  });

  it('sportChangeBlockedReason 과 종목 변경 잠금은 삭제되지 않은 경기와 진행 상태만 본다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const row = (overrides: Record<string, unknown> = {}) => ({
      ...tournamentRow(overrides),
      _count: { registrations: 0, announcements: 0 },
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row({ status: 'open' }));
    prisma.v1TournamentMatchDetails.count.mockResolvedValue(0);

    const openResult = await service.get(ownerAuthUser, 'tournament-1');
    expect(openResult.sportChangeBlockedReason).toBeNull();
    expect(prisma.v1TournamentMatchDetails.count).toHaveBeenCalledWith({
      where: { tournamentId: 'tournament-1', teamMatch: { deletedAt: null } },
    });
    const activeStructureCounts = prisma.v1TournamentMatchDetails.count.mock.calls.filter(
      ([args]) => args?.where?.teamMatch?.game === undefined,
    );
    expect(activeStructureCounts).toHaveLength(1);

    prisma.v1TournamentMatchDetails.count.mockResolvedValue(1);
    const lockedResult = await service.get(ownerAuthUser, 'tournament-1');
    expect(lockedResult.sportChangeBlockedReason).toBe('대진이 만들어진 뒤에는 종목을 바꿀 수 없어요.');

    prisma.v1Tournament.findFirst.mockResolvedValue(row({ status: 'in_progress' }));
    const startedResult = await service.get(ownerAuthUser, 'tournament-1');
    expect(startedResult.sportChangeBlockedReason).toBe('대회가 시작된 뒤에는 종목을 바꿀 수 없어요.');
  });

  it('update: 둘 다 바꿨다면 둘 다 말한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ status: 'in_progress' }));

    await expect(
      service.update(ownerAuthUser, 'tournament-1', { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, lineupMaxPlayers: 5, substitutionMode: 'rolling' }),
    ).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_LINEUP_SIZE_LOCKED', message: expect.stringContaining('출전 인원·교체 설정') },
    });
  });

  it('update: identical named config re-save reuses the pinned version without a content-hash collision', async () => {
    const config = { ...FUTSAL_V1_CONFIG, periods: [{ code: 'SINGLE_PERIOD', label: '단일', durationMinutes: 31, extraTime: false }] };
    const pin = { ...config, id: 'named-pin', name: '운영자 지정 풋살', version: 1, contentHash: competitionConfigContentHash(config) };
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ competitionConfigVersionId: pin.id, sport: { code: 'futsal' }, _count: { registrations: 0, fixtures: 0, announcements: 0 } }));
    prisma.v1CompetitionConfigVersion.findUnique.mockResolvedValue(pin);
    prisma.v1CompetitionConfigVersion.findFirst.mockImplementation(async ({ where }) => {
      if (where.name === pin.name) return pin;
      return where.contentHash ? null : { id: 'canonical-pin' };
    });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
    const createVersion = jest.spyOn(CompetitionConfigRegistry.prototype, 'createVersion');
    const change = jest.spyOn(TournamentCompetitionConfig.prototype, 'changeInTransaction');
    try {
      await expect(service.update(ownerAuthUser, 'tournament-1', {
        expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '새 제목', lineupMaxPlayers: 6, substitutionMode: 'rolling',
      })).resolves.toMatchObject({ id: 'tournament-1' });
      expect(createVersion).not.toHaveBeenCalled();
      expect(change).not.toHaveBeenCalled();
      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ title: '새 제목' }) }));
    } finally {
      createVersion.mockRestore();
      change.mockRestore();
    }
  });

  it('update: changing a v1 config without catalog keys remains valid through the version write guard', async () => {
    const { positions: _positions, formations: _formations, ...lineup } = FUTSAL_V1_CONFIG.lineup;
    const pin = { ...FUTSAL_V1_CONFIG, lineup, id: 'old-v1-pin', name: '기존 풋살 설정' };
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1Tournament.findFirst.mockResolvedValue(tournamentRow({ competitionConfigVersionId: pin.id, sport: { code: 'futsal' }, _count: { registrations: 0, fixtures: 0, announcements: 0 } }));
    prisma.v1CompetitionConfigVersion.findUnique.mockResolvedValueOnce(pin).mockResolvedValueOnce(null).mockResolvedValue(pin);
    prisma.v1CompetitionConfigVersion.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: pin.id });
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });
    const createVersion = jest.spyOn(CompetitionConfigRegistry.prototype, 'createVersion').mockImplementation(async (_user, _id, dto) => {
      validateCompetitionConfig(dto.config);
      expect(dto.config.lineup).not.toHaveProperty('positions');
      expect(dto.config.lineup).not.toHaveProperty('formations');
      return { id: 'new-v1-pin', version: 2, contentHash: 'new-v1-hash' } as never;
    });
    const change = jest.spyOn(TournamentCompetitionConfig.prototype, 'changeInTransaction').mockResolvedValue({
      confirmationRequired: false, expectedVersion: TOURNAMENT_ROW_UPDATED_AT,
    } as never);
    try {
      await expect(service.update(ownerAuthUser, 'tournament-1', {
        expectedVersion: TOURNAMENT_ROW_UPDATED_AT, substitutionMode: 'limited', maxSubstitutions: 5,
      })).resolves.toMatchObject({ id: 'tournament-1' });
      expect(createVersion).toHaveBeenCalledWith(ownerAuthUser, pin.id, expect.objectContaining({ config: expect.objectContaining({ lineup: expect.objectContaining({ substitutions: 'limited', maxSubstitutions: 5 }) }) }), 'tournament-1', '기존 풋살 설정');
    } finally {
      createVersion.mockRestore();
      change.mockRestore();
    }
  });

  it.each([false, true])('update: resaving or changing substitutionMode preserves pinned periods and other sections (change=%s)', async (changeSubstitution) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    const existing = tournamentRow({
      sportId: 'sport-1',
      status: 'draft',
      competitionConfigVersionId: 'pinned-config-version',
    });
    prisma.v1Tournament.findFirst
      .mockResolvedValueOnce(existing) // update()'s own `existing` fetch
      .mockResolvedValueOnce({
        ...tournamentRow({ competitionConfigVersionId: 'new-config-version' }),
        sport: { code: 'futsal' },
        _count: { registrations: 0, fixtures: 0, announcements: 0 },
      });
    prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    // 현재 pin된 버전은 canonical(6명/무제한)이 아니라 관리자가 이미 커스터마이즈한
    // 값(5명/제한 3회)이다 — substitutionMode만 바꿔도 이 5명이 그대로 유지돼야 한다.
    prisma.v1CompetitionConfigVersion.findUnique
      .mockResolvedValueOnce({
        ...FUTSAL_V1_CONFIG,
        periods: [{ code: 'P1', label: '단판', durationMinutes: 30, extraTime: false }, { code: 'ET1', label: '연장', durationMinutes: 10, extraTime: true }],
        result: { ...FUTSAL_V1_CONFIG.result, penaltyShootout: { earlyStop: false } },
        lineup: { ...FUTSAL_V1_CONFIG.lineup, minPlayers: 3, maxPlayers: 5, substitutions: 'limited', maxSubstitutions: 3 },
      }) // update()가 override 병합 전에 읽는 "지금 pin된 값"
      .mockResolvedValueOnce(undefined) // findOrCreateVersion의 content_hash 충돌 검사(충돌 없음)
      .mockResolvedValue({
        lineup: { minPlayers: 3, maxPlayers: 5, substitutions: 'rolling', maxSubstitutions: null },
      }); // update() 끝의 get() 재조회(loadLineupInfo)용 — 이 테스트는 값 자체를 검증하지 않는다.
    prisma.v1CompetitionConfigVersion.findFirst
      .mockResolvedValueOnce(undefined) // find-or-create: 이 content_hash의 버전은 아직 없음
      .mockResolvedValueOnce({ id: 'latest-version-id' }); // 계열의 최신 버전(신규 버전의 base)
    prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

    const createVersionSpy = jest
      .spyOn(CompetitionConfigRegistry.prototype, 'createVersion')
      .mockResolvedValue({
        id: 'new-config-version',
        version: 4,
        contentHash: 'hash-new',
      } as never);
    const changeSpy = jest.spyOn(TournamentCompetitionConfig.prototype, 'changeInTransaction').mockResolvedValue({
      changed: true,
      currentCompetitionConfigVersionId: 'new-config-version',
      expectedVersion: new Date().toISOString(),
      previewHash: 'hash-new',
      impact: { fixtureCount: 0, completedFixtureCount: 0, standingCount: 0, requiresRecalculation: false },
      confirmationRequired: false,
      teamMatchesRepointed: 0,
    });

    try {
      await service.update(ownerAuthUser, 'tournament-1', changeSubstitution
        ? { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, substitutionMode: 'rolling' }
        : { expectedVersion: TOURNAMENT_ROW_UPDATED_AT, title: '수정 제목', lineupMaxPlayers: 5, substitutionMode: 'limited', maxSubstitutions: 3 });
      expect(createVersionSpy).toHaveBeenCalledWith(
        ownerAuthUser,
        'latest-version-id',
        expect.objectContaining({
          config: expect.objectContaining({
            periods: [{ code: 'P1', label: '단판', durationMinutes: 30, extraTime: false }, { code: 'ET1', label: '연장', durationMinutes: 10, extraTime: true }],
            events: FUTSAL_V1_CONFIG.events,
            result: { ...FUTSAL_V1_CONFIG.result, penaltyShootout: { earlyStop: false } },
            tieBreak: FUTSAL_V1_CONFIG.tieBreak,
            visibility: FUTSAL_V1_CONFIG.visibility,
            lineup: expect.objectContaining({
              maxPlayers: 5, // 그대로 유지 — canonical(6)로 리셋되지 않는다
              substitutions: changeSubstitution ? 'rolling' : 'limited',
              maxSubstitutions: changeSubstitution ? null : 3,
            }),
          }),
        }),
        'tournament-1',
        // 종목 기본값과 다른 내용은 친선 기본 계열이 아니라 대회 전용 계열에 발행한다.
        'futsal-tournament-rules-v1',
      );
    } finally {
      createVersionSpy.mockRestore();
      changeSpy.mockRestore();
    }
  });

  describe('scoreboardDisplayOptions create/update/serialize', () => {
    it('create: omits scoreboardDisplayOptions when undefined and serializes null', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
      prisma.v1Tournament.create.mockResolvedValue(tournamentRow());

      const result = await service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: '전광판 기본 대회',
        teamCount: 8,
      });

      const createCall = prisma.v1Tournament.create.mock.calls[0][0] as { data: Record<string, unknown> };
      expect(createCall.data).not.toHaveProperty('scoreboardDisplayOptions');
      expect(result.scoreboardDisplayOptions).toBeNull();
    });

    it('create: normalizes partial scoreboardDisplayOptions and persists all 5 keys', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
      const normalized = { standing: false, fouls: true, cards: false, scorers: true, clock: true };
      prisma.v1Tournament.create.mockResolvedValue(tournamentRow({ scoreboardDisplayOptions: normalized }));

      const result = await service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: '전광판 설정 대회',
        teamCount: 8,
        scoreboardDisplayOptions: { standing: false, cards: false },
      });

      expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ scoreboardDisplayOptions: normalized }),
        }),
      );
      expect(result.scoreboardDisplayOptions).toEqual(normalized);
    });

    it('create: persists Prisma.DbNull when explicit null is given', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1Sport.findUnique.mockResolvedValue({ id: 'sport-1' });
      prisma.v1Tournament.create.mockResolvedValue(tournamentRow({ scoreboardDisplayOptions: null }));

      await service.create(ownerAuthUser, {
        sportId: 'sport-1',
        title: '전광판 제한 없음',
        teamCount: 8,
        scoreboardDisplayOptions: null,
      });

      expect(prisma.v1Tournament.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ scoreboardDisplayOptions: Prisma.DbNull }),
        }),
      );
    });

    it('update: persists normalized scoreboardDisplayOptions even in_progress and emits before/after audit log', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      const nextOptions = { standing: true, fouls: false, cards: true, scorers: false, clock: true };
      const existing = tournamentRow({ status: 'in_progress', scoreboardDisplayOptions: null });
      const updated = tournamentRow({ status: 'in_progress', scoreboardDisplayOptions: nextOptions });
      prisma.v1Tournament.findFirst
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce({ ...updated, _count: { registrations: 0 } });
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update(ownerAuthUser, 'tournament-1', {
        expectedVersion: TOURNAMENT_ROW_UPDATED_AT,
        scoreboardDisplayOptions: { fouls: false, scorers: false },
      });

      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith({
        where: { id: 'tournament-1', updatedAt: new Date(TOURNAMENT_ROW_UPDATED_AT) },
        data: expect.objectContaining({ scoreboardDisplayOptions: nextOptions }),
      });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'tournament.update',
            beforeJson: expect.objectContaining({ scoreboardDisplayOptions: null }),
            afterJson: expect.objectContaining({ scoreboardDisplayOptions: nextOptions }),
          }),
        }),
      );
      expect(result.scoreboardDisplayOptions).toEqual(nextOptions);
    });

    it('update: resets scoreboardDisplayOptions to Prisma.DbNull when null is passed', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      const prevOptions = { standing: false, fouls: true, cards: true, scorers: true, clock: true };
      const existing = tournamentRow({ scoreboardDisplayOptions: prevOptions });
      const updated = tournamentRow({ scoreboardDisplayOptions: null });
      prisma.v1Tournament.findFirst
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce({ ...updated, _count: { registrations: 0 } });
      prisma.v1Tournament.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update(ownerAuthUser, 'tournament-1', {
        expectedVersion: TOURNAMENT_ROW_UPDATED_AT,
        scoreboardDisplayOptions: null,
      });

      expect(prisma.v1Tournament.updateMany).toHaveBeenCalledWith({
        where: { id: 'tournament-1', updatedAt: new Date(TOURNAMENT_ROW_UPDATED_AT) },
        data: expect.objectContaining({ scoreboardDisplayOptions: Prisma.DbNull }),
      });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            beforeJson: expect.objectContaining({ scoreboardDisplayOptions: prevOptions }),
            afterJson: expect.objectContaining({ scoreboardDisplayOptions: null }),
          }),
        }),
      );
      expect(result.scoreboardDisplayOptions).toBeNull();
    });
  });
});
