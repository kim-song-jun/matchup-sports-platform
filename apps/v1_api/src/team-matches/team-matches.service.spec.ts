/**
 * team-matches.service.spec.ts
 *
 * Service-layer contract tests for TeamMatchesService.
 * Each test asserts real observable behaviour: guard throws, state transitions,
 * eligibility rules, idempotent no-ops, approveApplication side-effects.
 * No mock-verifying-mock (assertions never just mirror what we told the mock to return).
 */
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { excludeUnfilledSlotFixturesWhere } from '../common/competition/unfilled-slot-gate';
import { leagueTeamsVisibleMatchWhere, PUBLIC_COMPETITION_TEAM_MATCH_WHERE } from '../common/competition/competition-visibility';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { formatKstMonthDayTime } from '../common/kst-datetime';
import { GamesService } from '../games/games.service';
import { FUTSAL_V1_CONFIG } from '../tournaments/competition-config/competition-config.presets';
import { excludeUnscheduledLeagueFixturesWhere, friendlyTeamMatchWhere } from './team-match-public-where';
import { TeamMatchesService } from './team-matches.service';
import { V1AuthUser } from '../auth/v1-auth-user';

// ─── fixtures ────────────────────────────────────────────────────────────────

const manager: V1AuthUser = {
  id: 'manager-user',
  email: 'm@teameet.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
};

const suspended: V1AuthUser = {
  id: 'suspended-user',
  email: 's@teameet.v1',
  accountStatus: 'suspended',
  onboardingStatus: 'completed',
};

const FUTURE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const PAST = new Date(Date.now() - 24 * 60 * 60 * 1000);

function teamMatchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tm-1',
    hostTeamId: 'team-host',
    platformManaged: false,
    createdByUserId: manager.id,
    sportId: 'sport-1',
    regionId: 'region-1',
    title: '풋살 상대팀 모집',
    description: null,
    imageUrl: null,
    listImageUrl: null,
    placeName: '잠실 풋살장',
    placeAddress: null,
    placeLatitude: null,
    placeLongitude: null,
    placeProvider: null,
    placeProviderId: null,
    startAt: FUTURE,
    endAt: null,
    deadlineAt: null,
    formatNote: null,
    matchFormat: null,
    matchStyle: [],
    uniformColor: null,
    genderRule: null,
    costNote: null,
    status: 'recruiting',
    approvedApplicantTeamId: null,
    leagueId: null,
    cancelledAt: null,
    minSportLevelId: null,
    maxSportLevelId: null,
    minSportLevel: null,
    maxSportLevel: null,
    deletedAt: null,
    createdAt: new Date('2026-06-01T00:00:00Z'),
    updatedAt: new Date('2026-06-01T00:00:00Z'),
    ...overrides,
  };
}

function publicTeamMatchDetailRow(overrides: Record<string, unknown> = {}) {
  return {
    ...teamMatchRow(overrides),
    sport: { id: 'sport-1', name: '풋살' },
    region: { id: 'region-1', name: '서울' },
    minSportLevel: null,
    maxSportLevel: null,
    hostTeam: {
      id: 'team-host',
      name: '호스트팀',
      ownerUserId: manager.id,
      status: 'active',
      profile: null,
      trustScore: null,
      memberships: [],
    },
    approvedApplicantTeam: null,
    applications: [],
  };
}

function applicationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'app-1',
    teamMatchId: 'tm-1',
    applicantTeamId: 'team-applicant',
    appliedByUserId: 'applicant-user',
    status: 'requested',
    message: null,
    reviewedByUserId: null,
    reviewedAt: null,
    withdrawnAt: null,
    createdAt: new Date('2026-06-02T00:00:00Z'),
    updatedAt: new Date('2026-06-02T00:00:00Z'),
    ...overrides,
  };
}

function applicationWithTeamMatch(appOverrides: Record<string, unknown> = {}, tmOverrides: Record<string, unknown> = {}) {
  return {
    ...applicationRow(appOverrides),
    teamMatch: teamMatchRow(tmOverrides),
  };
}

// ─── test setup ──────────────────────────────────────────────────────────────

describe('TeamMatchesService', () => {
  let service: TeamMatchesService;
  let prisma: {
    v1User: { findUnique: jest.Mock };
    v1TeamMembership: { findFirst: jest.Mock; findMany: jest.Mock };
    v1TeamMatch: { findFirst: jest.Mock; findMany: jest.Mock; count: jest.Mock; groupBy: jest.Mock; create: jest.Mock; update: jest.Mock };
    v1TeamMatchApplication: { count: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    // 매치 ↔ 팀일정 연동(레인 schedule): create()/approveApplication()/cancel()/update()가 같은
    // 트랜잭션 안에서 team-schedules.service.ts의 평문 함수(createTeamMatchScheduleInTx 등)를
    // 호출하며 이 tx 프록시(=prisma 목)를 그대로 넘긴다. v1TeamSchedule 델리게이트가 없으면
    // "Cannot read properties of undefined"로 깨진다.
    v1TeamSchedule: { create: jest.Mock; findMany: jest.Mock; updateMany: jest.Mock };
    v1Sport: { findFirst: jest.Mock };
    v1Region: { findFirst: jest.Mock };
    v1Team: { findFirst: jest.Mock; findMany: jest.Mock };
    v1Game: { findUnique: jest.Mock; updateMany: jest.Mock };
    v1GameSide: { update: jest.Mock };
    v1GameParticipant: { createManyAndReturn: jest.Mock };
    // approveApplication의 초기 라인업 스냅샷(hydrateApprovedAwaySnapshot)이 신원 연결까지
    // 만드는지 검증하는 데 필요하다 — createSourceRosterIdentityLinks(games.service.ts)가
    // 이 두 델리게이트를 직접 호출한다(GamesService 목 우회, 모듈 레벨 함수라서).
    v1ParticipantIdentityLinkEvent: { createManyAndReturn: jest.Mock };
    v1ParticipantIdentityLinkCurrent: { createMany: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock; createMany: jest.Mock };
    v1AdminUser: { findFirst: jest.Mock; findMany: jest.Mock };
    v1PostEventReview: { findMany: jest.Mock };
    v1IdempotencyRecord: { findFirst: jest.Mock };
    v1CompetitionConfigVersion: { findFirst: jest.Mock; findUnique: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
  };
  let notifications: { emitNotification: jest.Mock; emitToManyDeferred: jest.Mock };
  let games: { createFromSourceInTransaction: jest.Mock };

  beforeEach(async () => {
    prisma = {
      v1User: { findUnique: jest.fn().mockResolvedValue({ phone: '01012345678', profile: { realName: '매니저 실명', gender: 'male' } }) },
      v1TeamMembership: { findFirst: jest.fn(), findMany: jest.fn() },
      v1TeamMatch: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), groupBy: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn() },
      v1TeamSchedule: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1TeamMatchApplication: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      v1Sport: { findFirst: jest.fn() },
      v1Region: { findFirst: jest.fn() },
      v1Team: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'team-applicant',
          name: 'Applicant Team',
          memberships: [],
        }),
        findMany: jest.fn(),
      },
      v1Game: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'game-1',
          sides: [{ id: 'side-away', sideKey: 'AWAY', teamId: null }],
          lineups: [{ id: 'lineup-away', sideId: 'side-away', revision: 1 }],
        }),
      },
      v1GameSide: { update: jest.fn().mockResolvedValue({}) },
      v1GameParticipant: { createManyAndReturn: jest.fn().mockResolvedValue([]) },
      v1ParticipantIdentityLinkEvent: { createManyAndReturn: jest.fn().mockResolvedValue([]) },
      v1ParticipantIdentityLinkCurrent: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1StatusChangeLog: { create: jest.fn(), createMany: jest.fn() },
      v1AdminUser: { findFirst: jest.fn(), findMany: jest.fn() },
      v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
      v1IdempotencyRecord: { findFirst: jest.fn().mockResolvedValue(null) },
      v1CompetitionConfigVersion: { findFirst: jest.fn().mockResolvedValue({ id: 'config-1' }), findUnique: jest.fn() },
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue(undefined),
      $executeRaw: jest.fn().mockResolvedValue(undefined),
    };

    // Default: $transaction executes the callback with the same prisma proxy
    (prisma.$transaction as jest.Mock).mockImplementation(
      (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
    );

    notifications = {
      emitNotification: jest.fn().mockResolvedValue(undefined),
      emitToManyDeferred: jest.fn(),
    };
    games = {
      createFromSourceInTransaction: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeamMatchesService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: GamesService, useValue: games },
      ],
    }).compile();

    service = module.get(TeamMatchesService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── #3 최근 장소 조회 ──────────────────────────────────────────────────────

  it('recentVenues: owner/manager 권한 없는 사용자는 403 PERMISSION_DENIED (조회 자체 미실행)', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue(null); // not a manager

    await expect(service.recentVenues(manager, 'team-host')).rejects.toThrow(ForbiddenException);
    expect(prisma.v1TeamMatch.findMany).not.toHaveBeenCalled();
  });

  it('recentVenues: 이 팀이 호스트인 팀매치만 최신순으로 조회하고 placeName을 애플리케이션에서 dedup한다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    // 같은 placeName이 여러 행(가장 최근 것이 먼저)으로 섞여 와도 최초 1개만 남아야 한다 —
    // Prisma `distinct` + `orderBy: createdAt`은 Postgres DISTINCT ON 규칙상
    // orderBy가 distinct 필드로 시작하지 않으면 의도한 순서를 보장 못 해 서비스가
    // 직접 dedup한다(회귀 방지).
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      { placeName: '풋살파크 강서', placeAddress: '서울 강서구', placeLatitude: 37.55, placeLongitude: 126.84, placeProvider: 'kakao', placeProviderId: '9001' },
      { placeName: '풋살파크 강서', placeAddress: '서울 강서구(구주소)', placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null },
      { placeName: '잠실 풋살장', placeAddress: null, placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null },
    ]);

    await expect(service.recentVenues(manager, 'team-host')).resolves.toEqual({
      items: [
        { placeName: '풋살파크 강서', addressText: '서울 강서구', latitude: 37.55, longitude: 126.84, provider: 'kakao', providerPlaceId: '9001' },
        { placeName: '잠실 풋살장', addressText: null, latitude: null, longitude: null, provider: null, providerPlaceId: null },
      ],
    });
    expect(prisma.v1TeamMatch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          hostTeamId: 'team-host',
          deletedAt: null,
          OR: [{ tournamentId: null }, { leagueId: { not: null } }],
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    );
  });

  it('recentVenues: 앞뒤 공백만 다른 레거시 값은 trim 후 같은 장소로 dedup되고, 공백뿐인 값은 제외한다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      { placeName: '  ', placeAddress: null }, // 공백뿐 — 제외
      { placeName: '풋살파크 강서 ', placeAddress: '주소1' }, // trim 전 다른 문자열
      { placeName: '풋살파크 강서', placeAddress: '주소2' }, // trim 후 위와 동일 장소
    ]);

    await expect(service.recentVenues(manager, 'team-host')).resolves.toEqual({
      items: [{ placeName: '풋살파크 강서', addressText: '주소1' }],
    });
  });

  // ─── create: guard tests ───────────────────────────────────────────────────

  it('create: 정지된 계정은 403 PERMISSION_DENIED', async () => {
    // assertActiveAccount throws before any DB call
    await expect(
      service.create(suspended, {
        hostTeamId: 'team-host',
        sportId: 'sport-1',
        regionId: 'region-1',
        title: '풋살 상대팀 모집',
        startsAt: FUTURE.toISOString(),
        manualPlaceName: '잠실',
      }),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'PERMISSION_DENIED' },
    });
    expect(prisma.v1TeamMembership.findFirst).not.toHaveBeenCalled();
  });

  it('create: owner/manager 권한 없는 사용자는 403 PERMISSION_DENIED', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue(null); // not a manager
    await expect(
      service.create(manager, {
        hostTeamId: 'team-host',
        sportId: 'sport-1',
        regionId: 'region-1',
        title: '풋살 상대팀 모집',
        startsAt: FUTURE.toISOString(),
        manualPlaceName: '잠실',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('create: host team 종목과 다른 종목은 400 VALIDATION_FAILED', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({
      id: 'mem-1',
      team: { sportId: 'sport-football' },
    });

    await expect(
      service.create(manager, {
        hostTeamId: 'team-host',
        sportId: 'sport-futsal',
        regionId: 'region-1',
        title: '다른 종목 팀매치',
        startsAt: FUTURE.toISOString(),
        manualPlaceName: '잠실',
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'VALIDATION_FAILED',
        details: { field: 'sportId' },
      },
    });
    expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
  });

  it('create: 고른 장소 스냅샷(좌표·provider·id)을 그대로 저장한다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1', team: { sportId: 'sport-1' } });
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Team.findFirst.mockResolvedValue({
      id: 'team-host',
      name: 'Host Team',
      memberships: [{ id: 'mem-1', userId: manager.id, role: 'owner', user: { profile: { nickname: '매니저', displayName: null } } }],
    });
    prisma.v1TeamMatch.create.mockResolvedValue(teamMatchRow());
    prisma.v1StatusChangeLog.create.mockResolvedValue({});
    games.createFromSourceInTransaction.mockResolvedValue({
      gameId: 'game-1',
      sourceType: 'TEAM_MATCH',
      sourceId: 'tm-1',
      competitionConfigVersionId: 'config-1',
      state: 'SCHEDULED',
      version: 0,
    });

    await service.create(manager, {
      hostTeamId: 'team-host',
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '장소 스냅샷 팀매치',
      startsAt: FUTURE.toISOString(),
      manualPlaceName: '망원 풋살장',
      addressText: '서울 마포구 월드컵로 1',
      placeLatitude: 37.55,
      placeLongitude: 126.9,
      placeProvider: 'kakao',
      placeProviderId: '777',
    });

    expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        placeName: '망원 풋살장',
        placeAddress: '서울 마포구 월드컵로 1',
        placeLatitude: 37.55,
        placeLongitude: 126.9,
        placeProvider: 'kakao',
        placeProviderId: '777',
      }),
    });
  });

  it('create: 핀 정보가 일부만 오면 400 PLACE_SNAPSHOT_INCOMPLETE 이고 저장하지 않는다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1', team: { sportId: 'sport-1' } });

    await expect(
      service.create(manager, {
        hostTeamId: 'team-host',
        sportId: 'sport-1',
        regionId: 'region-1',
        title: '부분 핀',
        startsAt: FUTURE.toISOString(),
        manualPlaceName: '망원 풋살장',
        placeProvider: 'kakao',
      }),
    ).rejects.toMatchObject({ status: 400, response: { code: 'PLACE_SNAPSHOT_INCOMPLETE' } });
    expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
  });

  it('update: 핀 정보가 일부만 오면 400 PLACE_SNAPSHOT_INCOMPLETE 이고 저장하지 않는다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ hostTeam: { sportId: 'sport-1' } }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1', team: { sportId: 'sport-1' } });

    await expect(
      service.update(manager, 'tm-1', {
        hostTeamId: 'team-host',
        sportId: 'sport-1',
        regionId: 'region-1',
        title: '부분 핀',
        startsAt: FUTURE.toISOString(),
        manualPlaceName: '망원 풋살장',
        placeLatitude: 37.55,
        version: '2026-06-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({ status: 400, response: { code: 'PLACE_SNAPSHOT_INCOMPLETE' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('create / update: 상대팀 부담금이 총비용보다 크면 400 VALIDATION_FAILED 이고 저장하지 않는다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1', team: { sportId: 'sport-1' } });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ hostTeam: { sportId: 'sport-1' } }));
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    const dto = {
      hostTeamId: 'team-host',
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '비용 초과',
      startsAt: FUTURE.toISOString(),
      manualPlaceName: '망원 풋살장',
      costNote: '총 50,000원 · 상대팀 80,000원',
    };

    await expect(service.create(manager, dto)).rejects.toMatchObject({
      status: 400,
      response: { code: 'VALIDATION_FAILED', details: { field: 'costNote' } },
    });
    await expect(service.update(manager, 'tm-1', { ...dto, version: '2026-06-01T00:00:00.000Z' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'VALIDATION_FAILED', details: { field: 'costNote' } },
    });
    expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('create: 비용 규칙 도입 전에 만들어진 모집의 재시도는 400 이 아니라 저장된 결과를 다시 돌려준다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1', team: { sportId: 'sport-1' } });
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1IdempotencyRecord.findFirst.mockResolvedValue({ resourceId: 'tm-1' });
    const existing = teamMatchRow({ hostTeamId: 'team-host', startAt: FUTURE });
    (prisma.v1TeamMatch as any).findUniqueOrThrow = jest.fn().mockResolvedValue(existing);
    jest.spyOn(service as any, 'resolveTeamGameActorRole').mockResolvedValue('owner');
    jest.spyOn(service as any, 'loadPersistedGameSourceInput').mockResolvedValue({});
    games.createFromSourceInTransaction.mockResolvedValue({
      gameId: 'game-1', sourceType: 'TEAM_MATCH', sourceId: 'tm-1', competitionConfigVersionId: 'config-1', state: 'SCHEDULED', version: 0,
    });

    await expect(service.create(manager, {
      hostTeamId: 'team-host',
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '비용 초과',
      startsAt: FUTURE.toISOString(),
      manualPlaceName: '망원 풋살장',
      costNote: '총 50,000원 · 상대팀 80,000원',
    }, 'cmd-1')).resolves.toBeDefined();
    expect(prisma.v1TeamMatch.create).not.toHaveBeenCalled();
  });

  it('create: 신청 마감시간을 v1_team_matches에 저장한다', async () => {
    const deadlineAt = new Date(FUTURE.getTime() - 24 * 60 * 60 * 1000);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({
      id: 'mem-1',
      team: { sportId: 'sport-1' },
    });
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Team.findFirst.mockResolvedValue({
      id: 'team-host',
      name: 'Host Team',
      memberships: [{ id: 'mem-1', userId: manager.id, role: 'owner', user: { profile: { nickname: '매니저', displayName: null } } }],
    });
    prisma.v1TeamMatch.create.mockResolvedValue(teamMatchRow({ deadlineAt }));
    prisma.v1StatusChangeLog.create.mockResolvedValue({});
    games.createFromSourceInTransaction.mockResolvedValue({
      gameId: 'game-1',
      sourceType: 'TEAM_MATCH',
      sourceId: 'tm-1',
      competitionConfigVersionId: 'config-1',
      state: 'SCHEDULED',
      version: 0,
    });

    await service.create(manager, {
      hostTeamId: 'team-host',
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '마감시간 저장 팀매치',
      startsAt: FUTURE.toISOString(),
      deadlineAt: deadlineAt.toISOString(),
      manualPlaceName: '잠실',
    });

    expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ deadlineAt }),
    });
  });

  // Copilot 리뷰 finding(PR #295): matchFormat/matchStyle/uniformColor를 dto 값 그대로
  // (trim 없이) 저장하면 공백뿐인 문자열이 남아, "구조화 필드가 채워져 있다"는 잘못된
  // 판정(hasStructuredConditions)으로 이어질 수 있다. 저장 직전에 항상 trim되는지 검증한다.
  it('create: matchFormat/matchStyle/uniformColor 공백을 trim하고, 공백뿐인 항목은 제거한다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({
      id: 'mem-1',
      team: { sportId: 'sport-1' },
    });
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1', code: 'futsal' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Team.findFirst.mockResolvedValue({
      id: 'team-host',
      name: 'Host Team',
      memberships: [{ id: 'mem-1', userId: manager.id, role: 'owner', user: { profile: { nickname: '매니저', displayName: null } } }],
    });
    prisma.v1TeamMatch.create.mockResolvedValue(teamMatchRow());
    prisma.v1StatusChangeLog.create.mockResolvedValue({});
    games.createFromSourceInTransaction.mockResolvedValue({
      gameId: 'game-1',
      sourceType: 'TEAM_MATCH',
      sourceId: 'tm-1',
      competitionConfigVersionId: 'config-1',
      state: 'SCHEDULED',
      version: 0,
    });

    await service.create(manager, {
      hostTeamId: 'team-host',
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '경기조건 trim 검증 팀매치',
      imageUrl: '/uploads/detail.webp',
      listImageUrl: '  /uploads/list.webp  ',
      startsAt: FUTURE.toISOString(),
      manualPlaceName: '잠실',
      matchFormat: '  6:6  ',
      matchStyle: ['  친선  ', '   ', '매너 중시'],
      uniformColor: '  ',
    });

    expect(prisma.v1TeamMatch.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        matchFormat: '6:6',
        imageUrl: '/uploads/detail.webp',
        listImageUrl: '/uploads/list.webp',
        matchStyle: ['친선', '매너 중시'],
        uniformColor: null,
      }),
    });
  });

  it('update: host team 종목과 다른 종목으로 변경할 수 없다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ hostTeam: { sportId: 'sport-football' } }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({
      id: 'mem-1',
      team: { sportId: 'sport-football' },
    });

    await expect(
      service.update(manager, 'tm-1', {
        hostTeamId: 'team-host',
        sportId: 'sport-futsal',
        regionId: 'region-1',
        title: '종목 변경 시도',
        startsAt: FUTURE.toISOString(),
        manualPlaceName: '잠실',
        version: '2026-06-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'VALIDATION_FAILED',
        details: { field: 'sportId' },
      },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  // ─── cancel: 상태 머신 ────────────────────────────────────────────────────

  it('update: Game이 핀한 TeamMatch 종목을 바꾸면 409 COMPETITION_CONFIG_IMMUTABLE', async () => {
    // hostTeam.sportId는 시도하는 dto.sportId('sport-2')와 일치시켜, host-team 불일치
    // 체크(먼저 발화)를 통과시키고 순수하게 pin 불변식만 검증한다.
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ hostTeam: { sportId: 'sport-2' } }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    await expect(
      service.update(manager, 'tm-1', {
        hostTeamId: 'team-host',
        sportId: 'sport-2',
        regionId: 'region-1',
        title: '풀살 상대팀 모집',
        startsAt: FUTURE.toISOString(),
        manualPlaceName: '잠실',
        version: teamMatchRow().updatedAt.toISOString(),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'COMPETITION_CONFIG_IMMUTABLE' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('cancel: 이미 취소된 팀매치 재취소 → 409 ALREADY_PROCESSED', async () => {
    // getManageableTeamMatch: team match exists + membership exists
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ status: 'cancelled' }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    await expect(service.cancel(manager, 'tm-1', {})).rejects.toMatchObject({
      status: 409,
      response: { code: 'ALREADY_PROCESSED' },
    });
    // Must not touch DB for the actual update
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('cancel: 완료된 팀매치 취소 → 409 STATE_CONFLICT', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ status: 'completed' }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    await expect(service.cancel(manager, 'tm-1', {})).rejects.toMatchObject({
      status: 409,
      response: { code: 'STATE_CONFLICT' },
    });
  });

  it('cancel: 상대팀 없는 과거 매치는 마감 상태에서 취소할 수 있다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ status: 'recruiting', startAt: PAST }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 0 });
    const result = await service.cancel(manager, 'tm-1', {});
    expect(result).toMatchObject({ teamMatchId: 'tm-1', status: 'cancelled', cancelledApplications: 0 });
  });

  describe('cancel: 상대팀 알림의 취소 사유', () => {
    const cancelMatched = async (dto: { reason?: string | null }) => {
      prisma.v1TeamMatch.findFirst.mockResolvedValue(
        teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'team-applicant' }),
      );
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
      prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 0 });
      await service.cancel(manager, 'tm-1', dto);
      return notifications.emitToManyDeferred.mock.calls.find(([, type]) => type === 'team_match_cancelled');
    };

    it('호스트가 적은 사유를 상대팀 알림 본문에 담는다', async () => {
      const call = await cancelMatched({ reason: '  구장 사정으로 어려워졌어요  ' });
      expect(call?.[3]).toBe(`"${teamMatchRow().title}" 팀매치가 취소됐어요. 사유: 구장 사정으로 어려워졌어요`);
    });

    it.each([undefined, null, '', '   '])('사유가 %j 이면 알림에 사유 문구를 붙이지 않는다', async (reason) => {
      const call = await cancelMatched({ reason });
      expect(call?.[3]).toBe(`"${teamMatchRow().title}" 팀매치가 취소됐어요.`);
    });
  });

  it('cancel: 리그 대진(leagueId 有)은 호스트 팀이 직접 취소할 수 없다 → 409 LEAGUE_FIXTURE_HOST_CANCEL_FORBIDDEN', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ leagueId: 'league-1', status: 'matched', approvedApplicantTeamId: 'team-applicant' }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    await expect(service.cancel(manager, 'tm-1', { reason: '일정 변경' })).rejects.toMatchObject({
      status: 409,
      response: { code: 'LEAGUE_FIXTURE_HOST_CANCEL_FORBIDDEN' },
    });
    // 취소 전이·신청 일괄 거절 어느 쪽도 실행되면 안 된다
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatchApplication.updateMany).not.toHaveBeenCalled();
  });

  // ─── myTeamMatches: status 필터 + 정렬 결정성 ──────────────────────────────

  it('myTeamMatches: closed/recruiting 필터가 마감 기한 파생 상태를 공개 목록과 같은 기준으로 적용한다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { status: 'closed', scope: 'hosted' });
    const closedWhere = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
    expect(closedWhere.status).toBeUndefined();
    expect(closedWhere.AND).toEqual(expect.arrayContaining([
      expect.objectContaining({
        OR: expect.arrayContaining([
          expect.objectContaining({
            status: 'recruiting',
            leagueId: null,
            tournamentId: null,
            approvedApplicantTeamId: null,
            OR: [{ deadlineAt: { lte: expect.any(Date) } }, { startAt: { lte: expect.any(Date) } }],
          }),
        ]),
      }),
    ]));

    prisma.v1TeamMatch.findMany.mockClear();
    await service.myTeamMatches(manager, { status: 'recruiting', scope: 'hosted' });
    const recruitingWhere = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
    expect(recruitingWhere.status).toBeUndefined();
    expect(recruitingWhere.AND).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'recruiting',
        OR: expect.arrayContaining([
          expect.objectContaining({
            AND: expect.arrayContaining([
              expect.objectContaining({ OR: expect.arrayContaining([{ deadlineAt: null }, { deadlineAt: { gt: expect.any(Date) } }]) }),
            ]),
          }),
        ]),
      }),
    ]));
  });

  it('myTeamMatches: 매치 상태 필터(cancelled)가 DB 쿼리에 실제로 적용된다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { status: 'cancelled' });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    expect(args.where.status).toBe('cancelled');
  });

  it('myTeamMatches: expired는 DB status가 아니라 startAt 과거 조건으로 매핑된다 (list()와 동일)', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { status: 'expired' });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    expect(args.where.status).toBeUndefined();
    expect(args.where.startAt.lt).toBeInstanceOf(Date);
  });

  it('myTeamMatches: kind=friendly 는 공유 해석과 같은 조건(리그·대회 제외, 상세가 열리는 것)을 AND 로 건다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { scope: 'hosted', kind: 'friendly' });
    expect(prisma.v1TeamMatch.findMany.mock.calls[0][0].where.AND).toEqual(expect.arrayContaining([friendlyTeamMatchWhere()]));

    prisma.v1TeamMatch.findMany.mockClear();
    await service.myTeamMatches(manager, { scope: 'hosted' });
    expect(prisma.v1TeamMatch.findMany.mock.calls[0][0].where.AND).not.toEqual(expect.arrayContaining([friendlyTeamMatchWhere()]));
  });

  it('myTeamMatches: scope=applied 에 status=approved 를 주면 승인된 신청만 조회·노출한다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-applicant', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { scope: 'applied', status: 'approved', kind: 'friendly', from: '2026-12-21T00:00:00.000Z' });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    expect(args.where.OR).toEqual([{ applications: { some: { applicantTeamId: { in: ['team-applicant'] }, status: 'approved' } } }]);
    expect(args.include.applications.where).toEqual({ applicantTeamId: { in: ['team-applicant'] }, status: 'approved' });
  });

  it('myTeamMatches: from 은 startAt 하한으로 걸리고 커서·정렬은 그대로다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { scope: 'all', from: '2026-12-21T03:00:00.000Z', cursor: 'cursor-1', limit: 50 });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    expect(args.where.AND).toEqual(expect.arrayContaining([{ startAt: { gte: new Date('2026-12-21T03:00:00.000Z') } }]));
    expect(args.cursor).toEqual({ id: 'cursor-1' });
    expect(args.orderBy).toEqual([{ startAt: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    expect(args.take).toBe(51);
  });

  it('myTeamMatches: from 이 없으면 startAt 하한을 걸지 않는다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { scope: 'all' });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    expect(JSON.stringify(args.where.AND)).not.toContain('"gte"');
    expect(args.where.startAt).toBeUndefined();
  });

  it('myTeamMatches: from 과 expired 를 함께 보내면 두 조건이 모두 걸린다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { status: 'expired', from: '2026-01-01T00:00:00.000Z' });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    expect(args.where.startAt.lt).toBeInstanceOf(Date);
    expect(args.where.AND).toEqual(expect.arrayContaining([{ startAt: { gte: new Date('2026-01-01T00:00:00.000Z') } }]));
  });

  it('myTeamMatches: 신청 상태 필터(requested)는 내 신청 상태로 걸리고 hosted 분기를 제외한다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-applicant', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.myTeamMatches(manager, { status: 'requested' });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    // 호스트 매치에는 "내 신청"이 없으므로 hostTeamId 분기가 있으면 안 된다
    expect(args.where.OR).toEqual([
      {
        applications: {
          some: expect.objectContaining({ status: 'requested' }),
        },
      },
    ]);
    // 노출되는 신청도 필터 상태와 일치해야 한다
    expect(args.include.applications.where.status).toBe('requested');
  });

  it('myTeamMatches: created는 현재 팀 소속이 없어도 실제 생성자 기준으로 이력을 반환한다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      {
        ...teamMatchRow(),
        sport: { name: '풋살' },
        hostTeam: { id: 'team-host', name: '성수 FC' },
        league: null,
        applications: [],
      },
    ]);

    const result = await service.myTeamMatches(manager, { scope: 'created' });

    const args = prisma.v1TeamMatch.findMany.mock.calls[0][0];
    expect(args.where.OR).toEqual([{ createdByUserId: manager.id }]);
    expect(result.items[0]).toMatchObject({
      teamMatchId: 'tm-1',
      relation: 'created_by_me',
      teamId: 'team-host',
      teamName: '성수 FC',
      manageRoute: null,
    });
  });

  it('myTeamMatches: 호스트팀 일반 멤버에게 관리 dead-end 경로를 내리지 않는다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'member' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      {
        ...teamMatchRow(),
        sport: { name: '풋살' },
        hostTeam: { id: 'team-host', name: '성수 FC' },
        league: null,
        applications: [],
      },
    ]);

    const result = await service.myTeamMatches(manager, { scope: 'hosted' });

    expect(result.items[0]).toMatchObject({ relation: 'host_team', manageRoute: null });
  });

  it('myTeamMatches: created returns a platform recruitment before a host team is assigned', async () => {
    // Given the persisted shape produced by AdminTeamMatchRecruitmentsService.create.
    prisma.v1TeamMembership.findMany.mockResolvedValue([]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([{
      ...teamMatchRow({ hostTeamId: null, platformManaged: true, tournamentId: null }),
      sport: { name: '풋살' },
      hostTeam: null,
      league: null,
      applications: [],
    }]);

    // When the creator opens their created-match history.
    const result = await service.myTeamMatches(manager, { scope: 'created' });

    // Then the real recruitment remains visible without inventing a team or granting management.
    expect(result.items).toEqual([expect.objectContaining({
      teamMatchId: 'tm-1',
      startsAt: FUTURE,
      relation: 'created_by_me',
      teamId: null,
      teamName: null,
      manageRoute: null,
      detailRoute: '/team-matches/tm-1',
    })]);
  });

  it('myTeamMatches: applied keeps the applicant team context before the platform assigns a host', async () => {
    // Given an active team with a pending application to a platform recruitment.
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-applicant', role: 'member' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([{
      ...teamMatchRow({ hostTeamId: null, platformManaged: true, tournamentId: null }),
      sport: { name: '풋살' },
      hostTeam: null,
      league: null,
      applications: [{ ...applicationRow(), applicantTeam: { id: 'team-applicant', name: '망원 FC' } }],
    }]);

    // When a member opens their team's application history.
    const result = await service.myTeamMatches(manager, { scope: 'applied' });

    // Then the unassigned host does not hide the application or grant a host management action.
    expect(result.items).toEqual([expect.objectContaining({
      relation: 'requested', teamId: 'team-applicant', teamName: '망원 FC',
      applicationId: 'app-1', manageRoute: null,
    })]);
  });

  it.each([
    { condition: 'a non-platform recruitment without a host', overrides: { hostTeamId: null, platformManaged: false } },
    { condition: 'a platform recruitment without a start time', overrides: { hostTeamId: null, platformManaged: true, startAt: null } },
    { condition: 'a platform recruitment with a mismatched host relation', overrides: { hostTeamId: 'team-host', platformManaged: true } },
  ])('myTeamMatches: created preserves the integrity error for $condition', async ({ overrides }) => {
    // Given an invalid persisted recruitment, rather than the supported platform no-host state.
    prisma.v1TeamMembership.findMany.mockResolvedValue([]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([{
      ...teamMatchRow({ ...overrides, tournamentId: null }),
      sport: { name: '풋살' },
      hostTeam: null,
      league: null,
      applications: [],
    }]);

    // When the creator queries the list, then the API keeps its actionable integrity failure.
    await expect(service.myTeamMatches(manager, { scope: 'created' })).rejects.toMatchObject({
      response: { code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID' },
      status: 409,
    });
  });

  it('myTeamMatches: 현재 owner인 생성자의 관리 경로는 실제 상세 라우트로 연결한다', async () => {
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      {
        ...teamMatchRow(),
        sport: { name: '풋살' },
        hostTeam: { id: 'team-host', name: '성수 FC' },
        league: null,
        applications: [],
      },
    ]);

    const result = await service.myTeamMatches(manager, { scope: 'created' });

    expect(result.items[0]).toMatchObject({
      relation: 'created_by_me',
      manageRoute: '/team-matches/tm-1',
    });
  });

  it('list/myTeamMatches: cursor 페이지네이션 orderBy가 유일 tie-breaker(id)로 끝난다', async () => {
    // 리그 일괄 생성 행은 startAt·createdAt이 동일할 수 있어 tie-breaker 없이는
    // 페이지 경계에서 행이 누락/중복된다.
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);
    await service.list(null, {});
    await service.list(null, { sort: 'latest' });

    prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
    await service.myTeamMatches(manager, {});

    // 목록의 첫 조회(묶음 판정용 select)는 정렬이 없다 — 정렬해 읽는 호출만 본다(묶음별 정렬은 list-status-groups.spec.ts).
    for (const [args] of prisma.v1TeamMatch.findMany.mock.calls.filter(([args]: [any]) => args.orderBy)) {
      expect(args.orderBy.at(-1)).toEqual({ id: 'desc' });
    }
  });

  // 2026-10-29: 레벨 조건을 객체로 펼쳐 대회 경기 제외 OR 를 덮어썼다.
  it('list: 레벨 필터는 대회 경기 제외 OR 를 남긴 채 AND 로 더한다', async () => {
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.list(null, { levelCodes: 'advanced' });

    const where = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ tournamentId: null }, { leagueId: { not: null } }]);
    expect(where.AND).toContainEqual({
      OR: [{
        minSportLevel: { is: { code: { in: ['beginner', 'novice', 'intermediate', 'advanced'] } } },
        maxSportLevel: { is: { code: { in: ['advanced'] } } },
      }],
    });
  });

  it('list: 기본 조회의 공개 범위는 그대로다 — 경기 전 마감 행도 신청마감으로 노출한다', async () => {
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.list(null, {});

    // 첫 조회가 공개 범위 전체(묶음 판정용)다.
    const args = { where: prisma.v1TeamMatch.findMany.mock.calls[0][0].where };
    expect(args.where.status).toBeUndefined();
    expect(args.where.startAt).toBeUndefined();
    expect(args.where.AND).toEqual([
      PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
      excludeUnfilledSlotFixturesWhere(),
      {
        OR: [
          { status: { in: ['recruiting', 'closed'] }, startAt: { gte: expect.any(Date) } },
          { status: 'matched' },
          {
            status: 'completed',
            OR: [
              { completedAt: { gte: expect.any(Date) } },
              { completedAt: null, startAt: { gte: expect.any(Date) } },
            ],
          },
        ],
      },
      {
        OR: [
          { hostTeam: { deletedAt: null, status: 'active' } },
          { hostTeamId: null, leagueId: null, tournamentId: null },
        ],
      },
      { status: { notIn: ['cancelled', 'archived'] } },
      excludeUnscheduledLeagueFixturesWhere(),
      // 일반 팀매치만: 경기 기록이 취소된 매치와 끝날 시각이 지나도록 시작하지 않은 상대 확정 매치는 뺀다.
      { OR: [{ leagueId: { not: null } }, { NOT: { game: { is: { state: 'CANCELLED' } } } }] },
      {
        OR: [
          { leagueId: { not: null } },
          { status: { not: 'matched' } },
          { game: { is: { state: { in: ['LIVE', 'PAUSED', 'ENDED'] } } } },
          { endAt: { gte: expect.any(Date) } },
          { endAt: null, OR: [{ startAt: null }, { startAt: { gte: expect.any(Date) } }] },
        ],
      },
      // 비로그인은 접수 전·접수 중 리그의 대진을 목록에서 보지 않는다.
      leagueTeamsVisibleMatchWhere(),
    ]);
  });

  // 2026-10-21: 서버가 상태 묶음 순서(진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기 → 일정 미정)로 페이지를
  // 채운다. 첫 조회(select)는 공개 범위 전체로 묶음을 정하고, 묶음마다 id 목록으로 읽는다 — 이 mock 은 Prisma 처럼 커서
  // 행을 where 와 무관하게 찾아 그 자리부터 읽고 take 만큼 돌려준다(정렬은 넘긴 행 순서를 그대로 쓴다).
  // 호스트팀 없는 플랫폼 모집 행 -- 신뢰점수 배치 조회 없이 list() 를 끝까지 태운다.
  const platformRow = (id: string, overrides: Record<string, unknown> = {}) => ({
    ...teamMatchRow({ id, hostTeamId: null, platformManaged: true, createdByUserId: 'admin-user', tournamentId: null, ...overrides }),
    sport: { id: 'sport-1', name: '풋살' },
    region: { id: 'region-1', name: '서울' },
    minSportLevel: null,
    maxSportLevel: null,
    hostTeam: null,
    approvedApplicantTeam: null,
    applications: [],
    game: (overrides.game as { state: string } | undefined) ?? null,
  });
  // 묶음 판정용 첫 조회(id 조건 없음) → 묶음별 id 조회(select id·orderBy) → 쪽 id 로 한 번 include 해 읽기.
  function serveList(rows: Array<Record<string, any>>) {
    prisma.v1TeamMatch.findMany.mockImplementation(async (args: any) => {
      if (!args.where?.id?.in) return rows;
      const ids: string[] = args.where.id.in;
      const group = rows.filter((row) => ids.includes(row.id));
      if (args.include) return group;
      const from = args.cursor ? Math.max(0, group.findIndex((row) => row.id === args.cursor.id)) : 0;
      return group.slice(from, from + args.take).map((row) => ({ id: row.id }));
    });
  }
  const groupCalls = () => prisma.v1TeamMatch.findMany.mock.calls.map(([args]: [any]) => args).filter((args: any) => args.orderBy && args.where?.id?.in);
  const loadCalls = () => prisma.v1TeamMatch.findMany.mock.calls.map(([args]: [any]) => args).filter((args: any) => args.include);

  describe('list: 쪽을 id 로 정한 뒤 무거운 include 는 그 쪽 id 로 한 번만 읽는다', () => {
    it('여러 묶음에 걸친 쪽도 include 조회는 1번이고, 쪽에 든 id 만 담는다 — 묶음별 조회는 id 만 읽는다', async () => {
      serveList([
        platformRow('ended', { status: 'completed', startAt: new Date(Date.now() - 48 * 60 * 60 * 1000) }),
        platformRow('open-a'),
        platformRow('open-b'),
        platformRow('open-c'),
      ]);

      const first = await service.list(null, { limit: 2 });
      expect(first.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['open-a', 'open-b']);
      expect(loadCalls()).toHaveLength(1);
      expect(loadCalls()[0].where).toEqual({ id: { in: ['open-a', 'open-b'] } });

      prisma.v1TeamMatch.findMany.mockClear();
      const second = await service.list(null, { limit: 2, cursor: first.pageInfo.nextCursor! });
      expect(second.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['open-c', 'ended']);
      expect(groupCalls().length).toBeGreaterThan(1);
      for (const args of groupCalls()) {
        expect(args.include).toBeUndefined();
        expect(args.select).toEqual({ id: true });
      }
      expect(loadCalls()).toHaveLength(1);
      expect(loadCalls()[0].where).toEqual({ id: { in: ['open-c', 'ended'] } });
    });
  });

  describe('시간을 정하지 않은 경기', () => {
    const host = { id: 'team-host', name: '홈 팀', ownerUserId: 'u', status: 'active', sport: { id: 'sport-1', name: '풋살' }, profile: null, trustScore: null, memberships: [] };
    const leagueRow = (id: string, overrides: Record<string, unknown> = {}) => platformRow(id, {
      hostTeamId: host.id, platformManaged: false, status: 'matched', leagueId: 'league-1', approvedApplicantTeamId: 'team-away', ...overrides,
    });
    const withHost = (row: Record<string, unknown>) => ({ ...row, hostTeam: host, league: { id: 'league-1', title: '주말 리그' } });

    it('list·myTeamMatches: 리그 대진은 시간이 정해질 때까지 목록 조건에서 뺀다', async () => {
      prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-host', role: 'owner' }]);
      prisma.v1TeamMatch.findMany.mockResolvedValue([]);

      await service.list(null, {});
      await service.myTeamMatches(manager, { scope: 'all' });

      const [listArgs] = prisma.v1TeamMatch.findMany.mock.calls[0];
      const [mineArgs] = prisma.v1TeamMatch.findMany.mock.calls.at(-1);
      expect(listArgs.where.AND).toContainEqual({ NOT: { leagueId: { not: null }, startAt: null } });
      expect(mineArgs.where.AND).toContainEqual({ NOT: { leagueId: { not: null }, startAt: null } });
    });

    it('list: 친선 매치에 시작 시각이 없으면 잘못된 데이터로 알린다', async () => {
      serveList([platformRow('broken', { startAt: null }), platformRow('open')]);

      await expect(service.list(null, {})).rejects.toMatchObject({ response: { code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID' }, status: 409 });
    });

    it('detail: 리그 대진은 시간 없이 내려보낸다', async () => {
      prisma.v1TeamMatch.findFirst.mockResolvedValue(withHost(leagueRow('tbd', { startAt: null })));

      const result = await service.detail(null, 'tbd');

      expect(result.startsAt).toBeNull();
    });
  });

  describe('detail: 구조화 조건이 없는 매치의 rulesText', () => {
    it.each([
      [null, null],
      ['가벼운 친선 경기', '가벼운 친선 경기'],
    ])('formatNote=%s 이면 성별·등급을 섞지 않고 %s 를 내려요', async (formatNote, expected) => {
      prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({
        formatNote, genderRule: '성별 무관', minSportLevel: { code: 'c', name: 'C' },
        sport: { id: 'sport-1', name: '풋살' }, region: { id: 'region-1', name: '송파구' },
        applications: [], league: null, game: null,
        hostTeam: { id: 'team-host', name: '홈 팀', ownerUserId: 'u', status: 'active', sport: { id: 'sport-1', name: '풋살' }, profile: null, trustScore: null, memberships: [] },
      }));

      const result = await service.detail(null, 'tm-1');

      expect(result.rulesText).toBe(expected);
    });
  });

  describe('list: 사이트맵 갱신 시각', () => {
    it('완료된 경기는 completedAt 과 updatedAt 을 각각 내고, 완료 전이면 completedAt 은 null 이다', async () => {
      serveList([
        platformRow('done', { status: 'completed', completedAt: new Date('2026-09-01T10:00:00.000Z'), updatedAt: new Date('2026-09-03T00:00:00.000Z') }),
        platformRow('open', { completedAt: null, updatedAt: new Date('2026-10-05T07:08:09.000Z') }),
      ]);

      const result = await service.list(null, {});

      const byId = new Map(result.items.map((item: any) => [item.teamMatchId, item]));
      expect(byId.get('done')).toMatchObject({ completedAt: new Date('2026-09-01T10:00:00.000Z'), updatedAt: new Date('2026-09-03T00:00:00.000Z') });
      expect(byId.get('open')).toMatchObject({ completedAt: null, updatedAt: new Date('2026-10-05T07:08:09.000Z') });
    });
  });

  describe('list: 상태 묶음 순서', () => {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;
    const rows = [
      platformRow('ended', { status: 'completed', startAt: new Date(now - 48 * HOUR) }),
      platformRow('closed', { deadlineAt: new Date(now - HOUR), startAt: new Date(now + 24 * HOUR) }),
      platformRow('scheduled', { status: 'matched', approvedApplicantTeamId: 'team-b', startAt: new Date(now + 24 * HOUR), game: { state: 'SCHEDULED' } }),
      platformRow('open', { deadlineAt: null, startAt: new Date(now + 24 * HOUR) }),
      platformRow('live', { status: 'matched', approvedApplicantTeamId: 'team-b', startAt: new Date(now - HOUR), game: { state: 'LIVE' } }),
    ];

    it('진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기 순서로 채운다', async () => {
      serveList(rows);

      const result = await service.list(null, {});

      expect(result.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['live', 'open', 'scheduled', 'closed', 'ended']);
    });

    it('각 항목에 자기가 속한 묶음을 싣는다 — 지역을 주지 않으면 내 지역 표시는 모두 꺼져 있다', async () => {
      serveList(rows);

      const result = await service.list(null, {});

      expect(result.items.map((item: { teamMatchId: string; listGroup: string; listPreferredRegion: boolean }) => [item.teamMatchId, item.listGroup, item.listPreferredRegion])).toEqual([
        ['live', 'live', false],
        ['open', 'open', false],
        ['scheduled', 'scheduled', false],
        ['closed', 'closed', false],
        ['ended', 'ended', false],
      ]);
    });

    it('한 묶음을 끝까지 보낸 뒤 다음 묶음으로 넘어가고, 다음 페이지는 남은 묶음부터 이어 읽는다', async () => {
      serveList(rows);

      const first = await service.list(null, { limit: 2 });
      expect(first.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['live', 'open']);
      expect(first.pageInfo).toEqual({ nextCursor: expect.stringMatching(/^open:open@\d+$/), hasNext: true });

      prisma.v1TeamMatch.findMany.mockClear();
      const second = await service.list(null, { limit: 2, cursor: first.pageInfo.nextCursor! });

      expect(second.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['scheduled', 'closed']);
      expect(groupCalls()[0]).toMatchObject({ where: { id: { in: ['open'] } }, cursor: { id: 'open' } });
      expect(groupCalls().some((args: any) => args.where.id.in.includes('live'))).toBe(false);
    });

    it('정렬 메뉴는 신청 가능 묶음 안의 순서만 바꾼다', async () => {
      serveList(rows);

      await service.list(null, { sort: 'deadline' });

      const byGroup = (id: string) => groupCalls().find((args: any) => args.where.id.in.includes(id));
      expect(byGroup('open').orderBy).toEqual([{ deadlineAt: { sort: 'asc', nulls: 'last' } }, { startAt: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]);
      expect(byGroup('closed').orderBy).toEqual([{ startAt: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    });
  });

  // 활동 지역 우선: 상태 묶음 순서는 그대로 두고, 각 묶음 앞에 "내 지역" 하위 묶음이 선다. 하위 묶음 이름은 커서에 그대로 실린다.
  describe('list: 활동 지역 우선(preferRegionId)', () => {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;
    const SEOUL = 'region-seoul';
    // 지역은 구/군 단위에 저장된다 — 시/도(SEOUL)를 주면 그 하위 구/군(마포)도 내 지역이다.
    const inDistrict = { regionId: 'region-mapo', region: { id: 'region-mapo', name: '마포구', parentId: SEOUL } };
    const area = (id: string, regionId: string | null, overrides: Record<string, unknown> = {}) => ({ ...platformRow(id, { regionId, ...overrides }), region: regionId ? { id: regionId, name: '지역', parentId: null } : null });
    const liveRow = (id: string, regionId: string | null) => area(id, regionId, { status: 'matched', approvedApplicantTeamId: 'team-b', startAt: new Date(now - HOUR), game: { state: 'LIVE' } });
    const openRow = (id: string, regionId: string | null) => area(id, regionId, { deadlineAt: null, startAt: new Date(now + 24 * HOUR) });
    const endedRow = (id: string, regionId: string | null) => area(id, regionId, { status: 'completed', startAt: new Date(now - 48 * HOUR) });
    const rows = [
      liveRow('live-other', 'region-busan'),
      liveRow('live-mine', SEOUL),
      openRow('open-other-a', 'region-busan'),
      { ...openRow('open-district', 'region-mapo'), ...inDistrict },
      openRow('open-other-b', 'region-incheon'),
      endedRow('ended-other', 'region-busan'),
      endedRow('ended-mine', SEOUL),
    ];
    const ids = (result: { items: Array<{ teamMatchId: string }> }) => result.items.map((item) => item.teamMatchId);

    it('지역을 주지 않으면 묶음 안 순서 그대로다', async () => {
      serveList(rows);

      expect(ids(await service.list(null, {}))).toEqual(['live-other', 'live-mine', 'open-other-a', 'open-district', 'open-other-b', 'ended-other', 'ended-mine']);
    });

    it('상태 묶음 순서는 그대로 두고, 각 묶음 안에서 내 지역(시/도의 구/군 포함)이 먼저다', async () => {
      serveList(rows);

      expect(ids(await service.list(null, { preferRegionId: SEOUL }))).toEqual(['live-mine', 'live-other', 'open-district', 'open-other-a', 'open-other-b', 'ended-mine', 'ended-other']);
    });

    it('각 항목에 묶음과 내 지역 여부를 싣는다 — 같은 묶음 안에서 내 지역이 먼저다', async () => {
      serveList(rows);

      const result = await service.list(null, { preferRegionId: SEOUL });

      expect(result.items.map((item: { teamMatchId: string; listGroup: string; listPreferredRegion: boolean }) => [item.teamMatchId, item.listGroup, item.listPreferredRegion])).toEqual([
        ['live-mine', 'live', true],
        ['live-other', 'live', false],
        ['open-district', 'open', true],
        ['open-other-a', 'open', false],
        ['open-other-b', 'open', false],
        ['ended-mine', 'ended', true],
        ['ended-other', 'ended', false],
      ]);
    });

    it('다른 지역의 진행 중 경기가 내 지역의 끝난 경기보다 위에 있다 — 묶음 순서가 지역보다 먼저다', async () => {
      serveList([endedRow('ended-mine', SEOUL), liveRow('live-other', 'region-busan')]);

      expect(ids(await service.list(null, { preferRegionId: SEOUL }))).toEqual(['live-other', 'ended-mine']);
    });

    it('내 지역 하위 묶음을 가로지르며 이어 읽어도 겹치거나 빠지지 않고, 커서에는 하위 묶음 이름이 실린다', async () => {
      serveList(rows);

      const first = await service.list(null, { preferRegionId: SEOUL, limit: 3 });
      expect(ids(first)).toEqual(['live-mine', 'live-other', 'open-district']);
      expect(first.pageInfo.nextCursor).toMatch(/^open~region:open-district@\d+$/);

      const second = await service.list(null, { preferRegionId: SEOUL, limit: 3, cursor: first.pageInfo.nextCursor! });
      expect(ids(second)).toEqual(['open-other-a', 'open-other-b', 'ended-mine']);
    });

    it('내 지역 하위 묶음도 원래 묶음의 정렬을 쓴다', async () => {
      serveList(rows);

      await service.list(null, { preferRegionId: SEOUL, sort: 'deadline' });

      const byGroup = (id: string) => groupCalls().find((args: any) => args.where.id.in.includes(id));
      const deadline = [{ deadlineAt: { sort: 'asc', nulls: 'last' } }, { startAt: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }];
      expect(byGroup('open-district').orderBy).toEqual(deadline);
      expect(byGroup('open-other-a').orderBy).toEqual(deadline);
      expect(byGroup('ended-mine').orderBy).toEqual([{ startAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    });
  });

  describe('list: 묶음 기준 시각은 첫 페이지에서 고정돼 커서로 이어진다', () => {
    const T0 = new Date('2026-10-03T12:00:00.000Z');
    const DAY = 24 * 60 * 60 * 1000;
    const HOUR = 60 * 60 * 1000;
    const openRow = (id: string, offsetMs: number) => platformRow(id, { deadlineAt: null, startAt: new Date(T0.getTime() + offsetMs) });

    beforeEach(() => {
      // Date 만 가짜로 돌린다 -- 나머지 타이머까지 가로채면 mock Promise 체인이 멈춘다.
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
      jest.setSystemTime(T0);
      serveList([openRow('a', HOUR), openRow('b', 3 * HOUR)]);
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('1페이지 마지막 행이 시작해 버린 뒤에도 2페이지는 1페이지의 기준 시각으로 묶음을 정한다', async () => {
      const first = await service.list(null, { limit: 1 });
      expect(first.pageInfo.nextCursor).toBe(`open:a@${T0.getTime()}`);

      jest.setSystemTime(new Date(T0.getTime() + 2 * HOUR));
      prisma.v1TeamMatch.findMany.mockClear();
      const second = await service.list(null, { limit: 1, cursor: first.pageInfo.nextCursor! });

      expect(second.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['b']);
      expect(groupCalls()[0]).toMatchObject({ cursor: { id: 'a' } });
      expect(groupCalls()[0].skip).toBeUndefined();
    });

    it('이어받은 기준 시각은 묶음 판정에만 쓰고 가시성 조건은 실제 현재 시각을 쓴다', async () => {
      const later = new Date(T0.getTime() + 2 * HOUR);
      jest.setSystemTime(later);

      await service.list(null, { limit: 1, cursor: `open:a@${T0.getTime()}` });

      const where = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
      expect(where.AND[0]).toEqual(PUBLIC_COMPETITION_TEAM_MATCH_WHERE);
      const visibility = where.AND[2].OR;
      expect(visibility[0]).toEqual({ status: { in: ['recruiting', 'closed'] }, startAt: { gte: later } });
      expect(visibility[2].OR).toEqual([
        { completedAt: { gte: new Date(later.getTime() - 7 * DAY) } },
        { completedAt: null, startAt: { gte: new Date(later.getTime() - 7 * DAY) } },
      ]);
    });

    it('조작된 과거 시각은 묶음 판정만 옮길 뿐 공개 이력 범위(publicHistoryFrom)를 넓히지 못한다', async () => {
      const tampered = new Date(T0.getTime() - 30 * DAY);

      await service.list(null, { limit: 1, cursor: `open:a@${tampered.getTime()}` });

      const where = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
      expect(where.AND[2].OR[2].OR[0]).toEqual({ completedAt: { gte: new Date(T0.getTime() - 7 * DAY) } });
    });

    it('미래 시각 커서는 현재 시각으로 내린다 — 미래 시각으로 판정하면 a·b 가 신청 마감으로 밀린다', async () => {
      const result = await service.list(null, { limit: 1, cursor: `open:a@${T0.getTime() + 30 * DAY}` });

      expect(result.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['b']);
    });

    it('커서 행이 그사이 where 를 벗어나도 아직 못 본 다음 행을 건너뛰지 않는다', async () => {
      serveList([openRow('b', 3 * HOUR), openRow('c', 4 * HOUR)]);

      const result = await service.list(null, { limit: 1, cursor: `open:a@${T0.getTime()}` });

      expect(result.items.map((item: { teamMatchId: string }) => item.teamMatchId)).toEqual(['b']);
      expect(result.pageInfo.hasNext).toBe(true);
    });

    it('시각이 깨진 커서는 첫 페이지부터 다시 읽는다', async () => {
      await service.list(null, { limit: 1, cursor: 'open:a@oops' });

      expect(groupCalls()[0].cursor).toBeUndefined();
    });

    it.each(['upcoming:a', 'past:a@1700000000000', 'unscheduled:a@1700000000000x', 'latest:a'])('예전 형식 커서(%s)는 첫 페이지부터 다시 읽는다', async (cursor) => {
      await service.list(null, { limit: 1, cursor });

      expect(groupCalls()[0].cursor).toBeUndefined();
    });

    it('최신순도 묶음 순서를 지키고 커서에 기준 시각을 싣는다', async () => {
      const result = await service.list(null, { limit: 1, sort: 'latest' });

      expect(result.pageInfo.nextCursor).toMatch(/^open:[ab]@\d+$/);
    });
  });

  it('list: 추천순은 모집 가능한 행과 진행 중인 확정 경기를 조회한다', async () => {
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.list(null, { sort: 'recommended' });

    const where = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ in: ['recruiting', 'matched'] });
    expect(where.AND).toEqual(expect.arrayContaining([
      { OR: [{ status: 'matched' }, { deadlineAt: null }, { deadlineAt: { gt: expect.any(Date) } }] },
    ]));
  });

  it('close: 모집 중 팀매치를 closed로 전환하고 pending 신청을 expired 처리한다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ status: 'recruiting', startAt: FUTURE }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'closed' }));
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 2 });
    prisma.v1StatusChangeLog.create.mockResolvedValue({});

    const result = await service.close(manager, 'tm-1', { reason: '모집 완료' });

    expect(result.status).toBe('closed');
    expect(result.expiredApplications).toBe(2);
    expect(prisma.v1TeamMatchApplication.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ teamMatchId: 'tm-1', status: 'requested' }),
        data: expect.objectContaining({ status: 'expired' }),
      }),
    );
    expect(notifications.emitToManyDeferred).toHaveBeenCalledWith(
      expect.any(Function),
      'team_match_closed',
      'tm-1',
      expect.any(String),
    );
  });

  it('close: 사전 조회 뒤 승인된 팀매치는 잠금 후 matched를 보존하고 마감하지 않는다', async () => {
    prisma.v1TeamMatch.findFirst
      .mockResolvedValueOnce(teamMatchRow({ status: 'recruiting', startAt: FUTURE }))
      .mockResolvedValueOnce(teamMatchRow({
        status: 'matched',
        startAt: FUTURE,
        approvedApplicantTeamId: 'team-applicant',
      }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'closed' }));
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 0 });
    prisma.v1StatusChangeLog.create.mockResolvedValue({});

    await expect(service.close(manager, 'tm-1', { reason: '모집 완료' })).rejects.toMatchObject({ status: 409 });

    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatchApplication.updateMany).not.toHaveBeenCalled();
    expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
  });

  it('close: 마감 자동 closed여도 경기 시작 후에는 기존 수동 마감 제한을 유지한다', async () => {
    const now = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(now);
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ status: 'recruiting', startAt: new Date(now.getTime() - 60_000), deadlineAt: new Date(now.getTime() - 120_000), hostTeam: { id: 'team-host', sportId: 'sport-1' } }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1', team: { sportId: 'sport-1', name: '호스트팀' } });

    try {
      await expect(service.close(manager, 'tm-1', { reason: '모집 완료' })).rejects.toMatchObject({ status: 409 });
      expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatchApplication.updateMany).not.toHaveBeenCalled();
      expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('reopen: closed 팀매치를 recruiting으로 되돌린다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ status: 'closed', startAt: FUTURE }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'recruiting' }));
    prisma.v1StatusChangeLog.create.mockResolvedValue({});

    const result = await service.reopen(manager, 'tm-1', { reason: '추가 모집' });

    expect(result.status).toBe('recruiting');
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'recruiting' }) }),
    );
  });

  it('reopen: precheck 뒤 트랜잭션 대기 중 deadlineAt이 지나면 잠금 후 재조회에서 거부한다', async () => {
    const initialNow = new Date('2026-10-12T03:00:00.000Z');
    const deadlineAt = new Date(initialNow.getTime() + 500);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(initialNow);
    prisma.v1TeamMatch.findFirst
      .mockResolvedValueOnce(teamMatchRow({ status: 'closed', startAt: FUTURE, deadlineAt }))
      .mockResolvedValueOnce(teamMatchRow({ status: 'closed', startAt: FUTURE, deadlineAt }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'recruiting' }));
    prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
      jest.advanceTimersByTime(1_000);
      return callback(prisma);
    });

    try {
      await expect(service.reopen(manager, 'tm-1', { reason: '추가 모집' })).rejects.toMatchObject({ status: 409 });
      expect(prisma.v1TeamMatch.findFirst).toHaveBeenCalledTimes(2);
      expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
      expect(String(prisma.$queryRaw.mock.calls.at(-1)?.[0])).toContain('FOR UPDATE');
    } finally {
      jest.useRealTimers();
    }
  });

  it('reopen: startAt과 같은 순간에는 재개를 거부한다', async () => {
    const boundary = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(boundary);
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ status: 'closed', startAt: boundary, deadlineAt: FUTURE }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'recruiting' }));

    try {
      await expect(service.reopen(manager, 'tm-1', { reason: '추가 모집' })).rejects.toMatchObject({ status: 409 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('reopen: deadlineAt 경계부터는 재개 성공이 즉시 마감 상태로 뒤집히지 않도록 거부한다', async () => {
    const now = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(now);
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ status: 'closed', startAt: FUTURE, deadlineAt: now }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    try {
      await expect(service.reopen(manager, 'tm-1', { reason: '추가 모집' })).rejects.toMatchObject({ status: 409 });
      expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('remove: 신청 이력 없는 마감 팀매치는 삭제할 수 있다', async () => {
    const row = teamMatchRow({ startAt: PAST });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(row);
    prisma.v1TeamMatch.update.mockImplementation(async ({ data }) => Object.assign(row, data));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    expect(await service.remove(manager, 'tm-1')).toEqual({ teamMatchId: 'tm-1', deleted: true });
    expect(row.status).toBe('archived');
    expect(row.deletedAt).toBeInstanceOf(Date);
  });

  it('remove: 철회된 신청도 이력이 있으면 취소 경로를 사용해야 한다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ startAt: PAST }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatchApplication.count.mockResolvedValue(1);
    await expect(service.remove(manager, 'tm-1')).rejects.toMatchObject({ status: 409 });
  });

  it('remove: 확정 상대팀이 있는 팀매치는 삭제할 수 없다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'opponent' }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    await expect(service.remove(manager, 'tm-1')).rejects.toMatchObject({ status: 409 });
  });

  it('edit: 상대팀 없는 과거 매치는 마감 상태로 수정할 수 있다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ status: 'recruiting', startAt: PAST }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    const result = await service.edit(manager, 'tm-1');

    expect(result.editable).toBe(true);
    expect(result.lockedReason).toBeNull();
    expect(result.status).toBe('closed');
  });

  // ─── withdrawApplication: 상태 머신 ───────────────────────────────────────

  it('withdrawApplication: requested가 아닌 신청 취소 → 409 ALREADY_PROCESSED', async () => {
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(
      applicationWithTeamMatch({ status: 'withdrawn' }),
    );
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' }); // can manage applicant team

    await expect(
      service.withdrawApplication(manager, 'app-1', {}),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'ALREADY_PROCESSED' },
    });
    expect(prisma.v1TeamMatchApplication.update).not.toHaveBeenCalled();
  });

  // ─── approveApplication: 승인 후 매칭 상태 전이 ───────────────────────────

  it('approveApplication: 승인 성공 시 teamMatchStatus가 matched로 반환', async () => {
    const app = applicationWithTeamMatch({ status: 'requested' }, { status: 'recruiting', startAt: FUTURE });
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    const updatedTm = teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'team-applicant' });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow());
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    prisma.v1TeamMatch.update.mockResolvedValue(updatedTm);
    prisma.v1StatusChangeLog.createMany.mockResolvedValue({ count: 2 });

    const result = await service.approveApplication(manager, 'app-1', {});

    expect(result.status).toBe('approved');
    expect(result.teamMatchStatus).toBe('matched');
    expect(result.approvedApplicantTeamId).toBe('team-applicant');
    // 서비스가 실제로 status='matched'를 update에 전달하는지 검증(stub 반환값 echo 방지)
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'matched' }) }),
    );
  });

  // 실사고: 친선 팀 매치에서 결과가 OFFICIAL로 확정되고 팀 전적은 정상 반영됐는데
  // 득점자로 지정된 상대팀(신청팀) 선수의 개인 기록(`GET /users/:id/records`)은 항상
  // 비어 있었다. 원인은 이 승인 경로다 — hydrateApprovedAwaySnapshot이 상대팀 명단으로
  // 초기 라인업 참가자 행을 만들면서 userId를 싣지 않았고(신원 연결의 열쇠), 그래서
  // 신원 연결(V1ParticipantIdentityLinkCurrent)이 단 하나도 생기지 않았다. 팀장이
  // saveLineup으로 라인업을 다시 저장하지 않는 한(이미 명단이 맞아 보여 저장할 이유가
  // 없다) 이 스냅샷이 최신 리비전으로 남아 결과가 이 참가자 id를 그대로 참조한다.
  it('approveApplication: 상대팀 신청 승인 시 초기 라인업 스냅샷에도 신원 연결(ROSTER_ASSERTED)을 만든다', async () => {
    const app = applicationWithTeamMatch({ status: 'requested' }, { status: 'recruiting', startAt: FUTURE });
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow());
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    prisma.v1TeamMatch.update.mockResolvedValue(
      teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'team-applicant' }),
    );
    prisma.v1StatusChangeLog.createMany.mockResolvedValue({ count: 2 });

    // 상대팀(신청팀)에는 계정에 연동된 멤버 2명이 있다 — 둘 다 게스트가 아니다.
    prisma.v1Team.findFirst.mockResolvedValue({
      id: 'team-applicant',
      name: 'Applicant Team',
      memberships: [
        { userId: 'away-user-1', user: { profile: { nickname: '어웨이1', displayName: null } } },
        { userId: 'away-user-2', user: { profile: { nickname: null, displayName: '어웨이2' } } },
      ],
    });
    prisma.v1GameParticipant.createManyAndReturn.mockResolvedValue([
      { id: 'participant-away-1', userId: 'away-user-1' },
      { id: 'participant-away-2', userId: 'away-user-2' },
    ]);
    const effectiveAt = new Date('2026-06-03T00:00:00Z');
    prisma.v1ParticipantIdentityLinkEvent.createManyAndReturn.mockResolvedValue([
      { participantId: 'participant-away-1', linkId: 'link-1', userId: 'away-user-1', effectiveAt },
      { participantId: 'participant-away-2', linkId: 'link-2', userId: 'away-user-2', effectiveAt },
    ]);

    await service.approveApplication(manager, 'app-1', {});

    // 참가자 스냅샷 자체가 userId를 실어야 한다 — 아니면 아래 연결도 만들어질 수 없다.
    expect(prisma.v1GameParticipant.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ userId: 'away-user-1' }),
          expect.objectContaining({ userId: 'away-user-2' }),
        ]),
      }),
    );
    // 이 두 호출이 고쳐지기 전에는 통째로 빠져 있었다 — participant.userId 컬럼만으로는
    // 공개 자격 판정(isParticipantPubliclyEligible)을 절대 통과하지 못한다.
    expect(prisma.v1ParticipantIdentityLinkEvent.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            participantId: 'participant-away-1',
            userId: 'away-user-1',
            action: 'ROSTER_ASSERTED',
            actorType: 'SYSTEM',
            systemActor: 'TEAM_MATCH_AWAY_ROSTER_SYNC',
          }),
          expect.objectContaining({
            participantId: 'participant-away-2',
            userId: 'away-user-2',
            action: 'ROSTER_ASSERTED',
            actorType: 'SYSTEM',
            systemActor: 'TEAM_MATCH_AWAY_ROSTER_SYNC',
          }),
        ]),
      }),
    );
    expect(prisma.v1ParticipantIdentityLinkCurrent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ participantId: 'participant-away-1', userId: 'away-user-1', linkId: 'link-1' }),
          expect.objectContaining({ participantId: 'participant-away-2', userId: 'away-user-2', linkId: 'link-2' }),
        ]),
      }),
    );
  });

  it('approveApplication: 락을 기다리는 동안 다른 상대팀이 매칭되면 두 번째 승인을 거부한다', async () => {
    const app = applicationWithTeamMatch({ status: 'requested' }, { status: 'recruiting', startAt: FUTURE });
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'other-team' }),
    );

    await expect(service.approveApplication(manager, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1TeamMatchApplication.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('approveApplication: 이미 approved 상태 신청 재승인 → 409 STATE_CONFLICT', async () => {
    const app = applicationWithTeamMatch({ status: 'approved' }, { status: 'recruiting', startAt: FUTURE });
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    await expect(
      service.approveApplication(manager, 'app-1', {}),
    ).rejects.toMatchObject({ status: 409 });
    // Transaction should not start
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('approveApplication: 팀매치가 이미 matched 상태 → 409 STATE_CONFLICT', async () => {
    // startAt is future but team match status is already 'matched'
    const app = applicationWithTeamMatch({ status: 'requested' }, { status: 'matched', startAt: FUTURE });
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

    await expect(
      service.approveApplication(manager, 'app-1', {}),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('approveApplication: 마감 후에도 시작 전에는 접수된 신청을 확정한다', async () => {
    const app = applicationWithTeamMatch({ status: 'requested' }, { status: 'recruiting', startAt: FUTURE, deadlineAt: PAST });
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ deadlineAt: PAST }));
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 1 });
    prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'team-applicant' }));
    const result = await service.approveApplication(manager, 'app-1', {});
    expect(result.status).toBe('approved');
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'matched' }) }));
  });

  it('approveApplication: 다른 대기 신청을 자동 거절하면 상태 로그와 알림을 남긴다', async () => {
    const app = applicationWithTeamMatch({ status: 'requested' }, { status: 'recruiting', startAt: FUTURE });
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow());
    prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
      { id: 'app-other', applicantTeamId: 'team-other' },
    ]);
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 });
    prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'team-applicant' }));
    prisma.v1StatusChangeLog.createMany.mockResolvedValue({ count: 3 });

    await service.approveApplication(manager, 'app-1', {});

    expect(prisma.v1StatusChangeLog.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          targetId: 'app-other',
          fromStatus: 'requested',
          toStatus: 'rejected',
          reason: 'another_team_match_application_approved',
        }),
      ]),
    });
    expect(notifications.emitToManyDeferred).toHaveBeenCalledWith(
      expect.any(Function),
      'team_match_closed',
      'tm-1',
      expect.stringContaining('다른 팀으로 정해졌어요. 다른 팀매치를 둘러봐요.'),
    );
    expect(notifications.emitToManyDeferred).not.toHaveBeenCalledWith(
      expect.any(Function),
      'team_match_application_rejected',
      expect.anything(),
      expect.anything(),
    );
  });

  // ─── getApiStatus: expired 분기 ───────────────────────────────────────────

  it.each([
    ['any', '성별 무관'],
    ['무관', '성별 무관'],
    ['남', '남'],
    ['남녀 혼성', null],
  ])('detail: 저장된 genderRule %s 은 응답에서 %s 로 정규화된다 (내부 코드 원문 비노출)', async (stored, expected) => {
    const teamMatch = {
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, genderRule: stored }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: manager.id,
        status: 'active',
        profile: null,
        trustScore: null,
        memberships: [],
      },
      approvedApplicantTeam: null,
      applications: [],
    };
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(null, 'tm-1');
    expect(result.genderRule).toBe(expected);
  });

  it('detail: 상대팀 없이 startAt이 과거면 closed를 반환 (NOT_FOUND_OR_ARCHIVED 전이 없음)', async () => {
    // Unmatched past recruitment is closed; cancellation is the separate visibility gate.
    const teamMatch = publicTeamMatchDetailRow({ status: 'recruiting', startAt: PAST });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(null, 'tm-1');
    expect(result.status).toBe('closed');
    expect(result.displayState).toBe('closed');
    expect(result.lifecycle.onHoldReason).toBeNull();
  });

  describe('detail: 고정된 경기 설정에서는 피리어드만 읽는다', () => {
    const configRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'config-pinned',
      periods: FUTSAL_V1_CONFIG.periods,
      events: FUTSAL_V1_CONFIG.events,
      lineup: FUTSAL_V1_CONFIG.lineup,
      result: FUTSAL_V1_CONFIG.result,
      tieBreak: FUTSAL_V1_CONFIG.tieBreak,
      visibility: FUTSAL_V1_CONFIG.visibility,
      ...overrides,
    });

    beforeEach(() => {
      prisma.v1TeamMatch.findFirst.mockResolvedValue(publicTeamMatchDetailRow({ competitionConfigVersionId: 'config-pinned' }));
      prisma.v1Team.findMany.mockResolvedValue([]);
    });

    it('라인업 포지션 사전이 빈 배열로 저장된 설정이어도 상세는 그 설정의 피리어드를 돌려준다', async () => {
      prisma.v1CompetitionConfigVersion.findUnique.mockResolvedValue(
        configRow({ lineup: { ...FUTSAL_V1_CONFIG.lineup, positions: [] } }),
      );

      const result = await service.detail(null, 'tm-1');

      expect(result.periods).toEqual(FUTSAL_V1_CONFIG.periods);
    });

    it('피리어드 자체가 올바르지 않으면 COMPETITION_CONFIG_INVALID 로 거절한다', async () => {
      prisma.v1CompetitionConfigVersion.findUnique.mockResolvedValue(configRow({ periods: [] }));

      await expect(service.detail(null, 'tm-1')).rejects.toMatchObject({
        status: 422,
        response: { code: 'COMPETITION_CONFIG_INVALID' },
      });
    });

    it('고정된 설정 버전 행이 없으면 COMPETITION_CONFIG_REQUIRED 로 거절한다', async () => {
      prisma.v1CompetitionConfigVersion.findUnique.mockResolvedValue(null);

      await expect(service.detail(null, 'tm-1')).rejects.toMatchObject({
        status: 409,
        response: { code: 'COMPETITION_CONFIG_REQUIRED' },
      });
    });
  });

  it('detail: 미매칭 모집 팀매치는 신청 마감 시각부터 closed로 노출한다', async () => {
    const now = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(now);
    const teamMatch = publicTeamMatchDetailRow({ status: 'recruiting', startAt: new Date(now.getTime() + 60_000), deadlineAt: now });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);

    try {
      const result = await service.detail(null, 'tm-1');

      expect(result.status).toBe('closed');
      expect(result.displayState).toBe('closed');
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['미래 마감', { status: 'recruiting', deadlineAt: FUTURE }, 'recruiting', 'recruiting'],
    ['마감 시각 없음', { status: 'recruiting', deadlineAt: null }, 'recruiting', 'recruiting'],
    ['이미 마감된 글', { status: 'closed', deadlineAt: PAST }, 'closed', 'closed'],
    ['마감 뒤 경기 시작', { status: 'recruiting', startAt: PAST, deadlineAt: PAST }, 'closed', 'closed'],
    ['시작 뒤 수동 마감', { status: 'closed', startAt: PAST, deadlineAt: null }, 'closed', 'closed'],
    ['리그 모집의 기존 표시', { status: 'recruiting', leagueId: 'league-1', deadlineAt: PAST }, 'recruiting', 'closed'],
    ['대회 모집의 기존 표시', { status: 'recruiting', tournamentId: 'tournament-1', deadlineAt: PAST }, 'recruiting', 'closed'],
    ['상대팀 확정 모집의 기존 표시', { status: 'recruiting', approvedApplicantTeamId: 'team-away', deadlineAt: PAST }, 'recruiting', 'closed'],
    ['상대팀이 이미 매칭된 글', { status: 'matched', approvedApplicantTeamId: 'team-away', deadlineAt: PAST }, 'matched', 'matched'],
    ['종료된 글', { status: 'completed', deadlineAt: PAST }, 'completed', 'completed'],
  ])('detail: 신청 마감 전후에도 %s 상태는 기존 범위를 유지한다', async (_label, overrides, expectedStatus, expectedDisplayState) => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(publicTeamMatchDetailRow(overrides));
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(null, 'tm-1');

    expect(result.status).toBe(expectedStatus);
    expect(result.displayState).toBe(expectedDisplayState);
  });

  it('detail: 공개 일정에 남는 리그 취소 경기의 상세는 취소 상태로 제공한다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...publicTeamMatchDetailRow({ status: 'cancelled', leagueId: 'league-1' }),
      league: { id: 'league-1', title: '공개 리그' },
    });
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(null, 'tm-1');

    expect(result).toMatchObject({ status: 'cancelled', league: { leagueId: 'league-1' } });
    expect(result.lifecycle.canEdit).toBe(false);
    expect(result.lifecycle.canDelete).toBe(false);
  });

  it.each(['cancelled', 'archived'])('detail: %s is absent for guests and the original host', async (status) => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(publicTeamMatchDetailRow({ status }));
    for (const viewer of [null, manager]) {
      await expect(service.detail(viewer, 'tm-1')).rejects.toMatchObject({ status: 404, response: { code: 'NOT_FOUND_OR_ARCHIVED' } });
    }
  });

  it('detail: 마감 시각과 같은 순간에도 새 신청을 닫고 이미 접수된 신청은 승인할 수 있다', async () => {
    const now = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(now);
    try {
      const app = applicationWithTeamMatch(
        { status: 'requested' },
        { status: 'recruiting', startAt: new Date(now.getTime() + 60_000), deadlineAt: now },
      );
      prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(app);
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
      prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ deadlineAt: now }));
      prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1TeamMatch.update.mockResolvedValue(teamMatchRow({ status: 'matched', approvedApplicantTeamId: 'team-applicant' }));

      const result = await service.approveApplication(manager, 'app-1', {});

      expect(result.status).toBe('approved');
    } finally {
      jest.useRealTimers();
    }
  });

  it('detail: 관리 액션 플래그는 원본 상태와 관리 권한에 맞춰 제공한다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...publicTeamMatchDetailRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: PAST }),
      hostTeam: {
        ...publicTeamMatchDetailRow().hostTeam,
        memberships: [{ userId: manager.id, role: 'manager', status: 'active' }],
      },
    });
    prisma.v1Team.findMany.mockResolvedValue([]);
    prisma.v1TeamMatchApplication.count.mockResolvedValue(0);

    const result = await service.detail(manager, 'tm-1');

    expect(result.lifecycle).toEqual(expect.objectContaining({
      canCloseRecruitment: true,
      canReopenRecruitment: false,
    }));
  });

  it('detail: 마감 자동 closed 이후 경기 시작 시에는 수동 마감 액션을 숨긴다', async () => {
    const now = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(now);
    const detail = publicTeamMatchDetailRow({
      status: 'recruiting',
      startAt: new Date(now.getTime() - 60_000),
      deadlineAt: new Date(now.getTime() - 120_000),
    });
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...detail,
      hostTeam: { ...detail.hostTeam, memberships: [{ userId: manager.id, role: 'manager', status: 'active' }] },
    });
    prisma.v1Team.findMany.mockResolvedValue([]);
    prisma.v1TeamMatchApplication.count.mockResolvedValue(0);

    try {
      const result = await service.detail(manager, 'tm-1');
      expect(result.status).toBe('closed');
      expect(result.lifecycle.canCloseRecruitment).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['재개 가능한 수동 마감', { status: 'closed', startAt: FUTURE, deadlineAt: null }, true],
    ['기한이 지난 자동 마감', { status: 'closed', startAt: FUTURE, deadlineAt: PAST }, false],
  ])('detail: %s에는 재개 가능 여부를 정확히 표시한다', async (_label, overrides, canReopenRecruitment) => {
    const detail = publicTeamMatchDetailRow({ ...overrides, hostTeamId: 'team-host' });
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...detail,
      hostTeam: { ...detail.hostTeam, memberships: [{ userId: manager.id, role: 'manager', status: 'active' }] },
    });
    prisma.v1Team.findMany.mockResolvedValue([]);
    prisma.v1TeamMatchApplication.count.mockResolvedValue(0);

    const result = await service.detail(manager, 'tm-1');

    expect(result.lifecycle.canReopenRecruitment).toBe(canReopenRecruitment);
  });

  it('detail: 마감 시각과 같은 순간부터 재개 버튼을 제공하지 않는다', async () => {
    const now = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(now);
    const detail = publicTeamMatchDetailRow({ status: 'closed', startAt: new Date(now.getTime() + 60_000), deadlineAt: now });
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...detail,
      hostTeam: { ...detail.hostTeam, memberships: [{ userId: manager.id, role: 'manager', status: 'active' }] },
    });
    prisma.v1Team.findMany.mockResolvedValue([]);
    prisma.v1TeamMatchApplication.count.mockResolvedValue(0);

    try {
      const result = await service.detail(manager, 'tm-1');
      expect(result.lifecycle.canReopenRecruitment).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('detail: 경기 시작 시각과 같은 순간부터 재개 버튼을 제공하지 않는다', async () => {
    const now = new Date('2026-10-12T03:00:00.000Z');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
    jest.setSystemTime(now);
    const detail = publicTeamMatchDetailRow({ status: 'closed', startAt: now, deadlineAt: FUTURE });
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...detail,
      hostTeam: { ...detail.hostTeam, memberships: [{ userId: manager.id, role: 'manager', status: 'active' }] },
    });
    prisma.v1Team.findMany.mockResolvedValue([]);
    prisma.v1TeamMatchApplication.count.mockResolvedValue(0);

    try {
      const result = await service.detail(manager, 'tm-1');
      expect(result.lifecycle.canReopenRecruitment).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  // Task 17: the result-entry/approval screens call `/games/:gameId/...` and
  // have no other route to learn the Game id for a team match — detail() must
  // surface it.
  it('detail: 연결된 Game이 있으면 gameId를 응답에 포함한다', async () => {
    const teamMatch = {
      ...teamMatchRow({ status: 'matched', startAt: FUTURE }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: manager.id,
        status: 'active',
        profile: null,
        trustScore: null,
        memberships: [],
      },
      approvedApplicantTeam: null,
      applications: [],
      game: { id: 'game-abc' },
    };
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(null, 'tm-1');
    expect(result.gameId).toBe('game-abc');
  });

  it('detail: 연결된 Game이 없으면 gameId는 null이다', async () => {
    const teamMatch = {
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: manager.id,
        status: 'active',
        profile: null,
        trustScore: null,
        memberships: [],
      },
      approvedApplicantTeam: null,
      applications: [],
      game: null,
    };
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(null, 'tm-1');
    expect(result.gameId).toBeNull();
  });

  it('detail: 호스트팀 일반 멤버는 신청 관리 권한이 없으므로 host_team 상태가 아니다', async () => {
    const teamMatch = {
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: 'owner-user',
        status: 'active',
        profile: null,
        trustScore: null,
        memberships: [{ id: 'mem-1', userId: manager.id, role: 'member', status: 'active' }],
      },
      approvedApplicantTeam: null,
      applications: [],
    };
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer.state).toBe('none');
    expect(result.viewer.manageableHostTeam).toBe(false);
  });

  it('detail: 플랫폼 HOME 팀 운영진은 참가 권한만 있고 모집 운영자 상태를 얻지 않는다', async () => {
    const teamMatch = {
      ...teamMatchRow({
        status: 'matched',
        startAt: FUTURE,
        platformManaged: true,
        approvedApplicantTeamId: 'team-away',
        createdByUserId: 'admin-user',
      }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: 'HOME 참가팀',
        ownerUserId: manager.id,
        status: 'active',
        profile: null,
        trustScore: null,
        memberships: [{ id: 'mem-home', userId: manager.id, role: 'owner', status: 'active' }],
      },
      approvedApplicantTeam: {
        id: 'team-away',
        name: 'AWAY 참가팀',
        memberships: [],
      },
      applications: [],
      game: { id: 'game-platform' },
    };
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer).toMatchObject({
      state: 'none',
      manageableHostTeam: true,
      participantMember: true,
      manageRoute: null,
    });
  });

  // 후기 자격은 역할을 안 가린다(reviews.service.ts resolveReviewerTeams: 두 팀의 active 멤버
  // 전원). 그런데 `viewer.state` 는 host 팀 owner/manager 에게만 'host_team' 을, 신청서를 낸
  // 한 사람에게만 'approved' 를 준다 — 바로 위 테스트가 그 사실을 고정하고 있다. 그래서 화면이
  // state 로 후기 진입점을 게이팅하면 양 팀 일반 팀원이 통째로 잘려 나간다. participantMember 는
  // 그 판정을 위해 따로 내려주는 값이라, state 와 독립적으로 계약을 고정한다.
  function detailRowWithOpponent(hostMemberships: unknown[], applicantMemberships: unknown[], opponent: boolean) {
    return {
      ...teamMatchRow({ status: 'completed', startAt: FUTURE }),
      approvedApplicantTeamId: opponent ? 'team-applicant' : null,
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: 'owner-user',
        status: 'active',
        profile: null,
        trustScore: null,
        memberships: hostMemberships,
      },
      approvedApplicantTeam: opponent
        ? { id: 'team-applicant', name: '신청팀', memberships: applicantMemberships }
        : null,
      applications: [],
    };
  }

  it('detail: 호스트팀 일반 멤버도 상대가 확정된 경기에서는 참가팀 소속으로 표시된다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      detailRowWithOpponent([{ id: 'mem-1', userId: manager.id, role: 'member', status: 'active' }], [], true),
    );
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer.state).toBe('none');
    expect(result.viewer.manageableHostTeam).toBe(false);
    expect(result.viewer.participantMember).toBe(true);
  });

  it('detail: 신청팀 일반 멤버도 참가팀 소속으로 표시된다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      detailRowWithOpponent([], [{ userId: manager.id, role: 'member', status: 'active' }], true),
    );
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer.participantMember).toBe(true);
  });

  // 결과 승인 게이트(2026-08-24). 화면은 예전에 `state === 'approved'` 로 "상대팀 담당자"를
  // 판정했는데, 그 값은 **신청서를 낸 사람 한 명**에게만 붙는다. 리그 대진은 운영자가 신청서를
  // 대신 만들기 때문에 상대팀의 owner 도 manager 도 승인 화면에 닿지 못했고, 결과가
  // SUBMITTED 에서 멈춰 순위표가 갱신되지 않았다(alpha 실측: 원정팀 owner 의 state 가 'none').
  // 그래서 아래 두 테스트는 **state 와 무관하게** 멤버십 역할만으로 갈리는 것을 고정한다 —
  // applications 를 비워 둔 채(= 신청서를 낸 적 없는 사용자) 판정이 나오는 것이 핵심이다.
  it('detail: 신청팀 owner/manager 는 신청서를 직접 내지 않았어도 결과 승인 권한이 있다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      detailRowWithOpponent([], [{ userId: manager.id, role: 'manager', status: 'active' }], true),
    );
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer.state).toBe('none');
    expect(result.viewer.manageableOpponentTeam).toBe(true);
    expect(result.viewer.manageableHostTeam).toBe(false);
  });

  it('detail: 신청팀 일반 멤버는 결과 승인 권한이 없다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      detailRowWithOpponent([], [{ userId: manager.id, role: 'member', status: 'active' }], true),
    );
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer.manageableOpponentTeam).toBe(false);
  });

  it('detail: 어느 팀에도 속하지 않으면 참가팀 소속이 아니다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(detailRowWithOpponent([], [], true));
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer.participantMember).toBe(false);
  });

  // 상대가 확정되기 전에는 후기 대상 자체가 없다 — 소속만으로 열어 주면 안 된다.
  it('detail: 상대팀이 확정되지 않았으면 호스트팀 멤버여도 참가팀 소속이 아니다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(
      detailRowWithOpponent([{ id: 'mem-1', userId: manager.id, role: 'member', status: 'active' }], [], false),
    );
    prisma.v1Team.findMany.mockResolvedValue([]);

    const result = await service.detail(manager, 'tm-1');

    expect(result.viewer.participantMember).toBe(false);
  });

  it('approveApplication: 신청자가 없을 때 404 NOT_FOUND', async () => {
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(null);

    await expect(
      service.approveApplication(manager, 'ghost-app', {}),
    ).rejects.toThrow(NotFoundException);
  });

  // ─── 팀신뢰점수 live 재계산 (후속과제: 캐시가 72시간 경과만으로 안 갱신되는 문제) ──────

  const OLD_SUBMITTED_AT = new Date(Date.now() - 100 * 60 * 60 * 1000); // 100h ago (>72h reveal window)

  /**
   * targetTeamId/reviewerTeamId in-필터로 팀별 candidate 리뷰를 되돌려주는 v1PostEventReview mock.
   *
   * reviewerTeamId를 행마다 지정할 수 있다 — 신뢰점수 집계가 "팀 평균 1표"라서, 같은 상대팀이 여러
   * 경기에서 준 평점은 몇 건이든 1표로 접힌다. 평가한 팀 수가 등급을 정하므로(3팀 이상 verified)
   * 등급을 다루는 케이스는 평가팀을 서로 다르게 줘야 한다. 생략하면 기존처럼 단일 상대팀으로 채운다.
   */
  function mockPostEventReviewsByTeam(
    reviewsByTeam: Record<string, Array<{ sourceId: string; rating: number; reviewerTeamId?: string }>>,
  ) {
    prisma.v1PostEventReview.findMany.mockImplementation((args: { where: Record<string, unknown> }) => {
      const where = args.where as { targetTeamId?: { in: string[] }; reviewerTeamId?: { in: string[] } };
      if (where.targetTeamId) {
        const teamIds = where.targetTeamId.in;
        const rows = teamIds.flatMap((teamId) =>
          (reviewsByTeam[teamId] ?? []).map((review) => ({
            targetTeamId: teamId,
            sourceType: 'team_match',
            sourceId: review.sourceId,
            sourceGroupId: null,
            sportId: 'sport-1',
            reviewerTeamId: review.reviewerTeamId ?? `opponent-of-${teamId}`,
            rating: review.rating,
            submittedAt: OLD_SUBMITTED_AT,
          })),
        );
        return Promise.resolve(rows);
      }
      if (where.reviewerTeamId) {
        return Promise.resolve([]); // no reciprocal reviews needed — reveal is via 72h elapsed
      }
      return Promise.resolve([]);
    });
  }

  it('detail: 확정 어웨이팀도 홈팀과 같은 로고·매너·승수 정보를 반환한다', async () => {
    mockPostEventReviewsByTeam({
      'team-away': [
        { sourceId: 'tm-away-a', rating: 5, reviewerTeamId: 'rival-1' },
        { sourceId: 'tm-away-b', rating: 4, reviewerTeamId: 'rival-2' },
        { sourceId: 'tm-away-c', rating: 5, reviewerTeamId: 'rival-3' },
      ],
    });
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...teamMatchRow({
        status: 'matched',
        approvedApplicantTeamId: 'team-away',
      }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '홈팀',
        ownerUserId: manager.id,
        status: 'active',
        sport: { id: 'sport-1', name: '풋살' },
        profile: { logoUrl: '/uploads/home.png', skillNote: null, minSportLevel: { name: '중급' }, maxSportLevel: { name: '중급' } },
        trustScore: null,
        memberships: [],
      },
      approvedApplicantTeam: {
        id: 'team-away',
        name: '어웨이팀',
        sport: { id: 'sport-1', name: '풋살' },
        profile: { logoUrl: '/uploads/away.png', skillNote: null, minSportLevel: { name: '고급' }, maxSportLevel: { name: '고급' } },
        trustScore: { trustState: 'sample', mannerScore: 1 },
        memberships: [],
      },
      applications: [{
        ...applicationRow({
          id: 'app-away',
          applicantTeamId: 'team-away',
          status: 'approved',
        }),
        applicantTeam: { id: 'team-away', name: '어웨이팀' },
      }],
      game: { id: 'game-1' },
      league: null,
    });
    prisma.$queryRaw.mockResolvedValue([
      { teamId: 'team-host', wins: 4n },
      { teamId: 'team-away', wins: 7n },
    ]);

    const result = await service.detail(null, 'tm-1');

    expect(result.approvedOpponentTeam).toMatchObject({
      teamId: 'team-away',
      name: '어웨이팀',
      logoUrl: '/uploads/away.png',
      sportName: '풋살',
      levelLabel: '고급',
      trustState: 'verified',
      ratingScore: 4.67,
      ratingCount: 3,
      mannerScore: 4.67,
      wins: 7,
      applicationId: 'app-away',
    });
  });

  it('list: 캐시된 trustState(sample)와 다른 live 재계산 값(verified)을 반환한다', async () => {
    // 서로 다른 3개 팀이 평가 → 3표 → verified. (같은 팀이 3경기에서 준 것이면 팀 평균 1표로 접혀
    // estimated가 되므로, 등급을 검증하려면 평가팀을 나눠야 한다.)
    mockPostEventReviewsByTeam({
      'team-host': [
        { sourceId: 'tm-a', rating: 5, reviewerTeamId: 'rival-1' },
        { sourceId: 'tm-b', rating: 5, reviewerTeamId: 'rival-2' },
        { sourceId: 'tm-c', rating: 5, reviewerTeamId: 'rival-3' },
      ],
    });
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      {
        ...teamMatchRow({ hostTeamId: 'team-host' }),
        sport: { id: 'sport-1', name: '풋살' },
        region: { id: 'region-1', name: '서울' },
        minSportLevel: null,
        maxSportLevel: null,
        hostTeam: {
          id: 'team-host',
          name: '호스트팀',
          ownerUserId: manager.id,
          status: 'active',
          profile: null,
          trustScore: { trustState: 'sample' }, // stale cache — DB never re-aggregated
          memberships: [],
        },
        approvedApplicantTeam: null,
        applications: [],
      },
    ]);

    prisma.$queryRaw.mockResolvedValue([{ teamId: 'team-host', wins: 3n }]);

    const result = await service.list(null, {});

    expect(result.items).toHaveLength(1);
    expect(result.items[0].hostTeam!.trustState).toBe('verified');
    expect(result.items[0].hostTeam!.mannerScore).toBe(5);
    expect(result.items[0].hostTeam!.wins).toBe(3);
  });

  it('list: 플랫폼 모집은 호스트팀 없이 공개 목록에 노출된다', async () => {
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      {
        ...teamMatchRow({
          hostTeamId: null,
          platformManaged: true,
          createdByUserId: 'admin-user',
          leagueId: null,
          tournamentId: null,
        }),
        sport: { id: 'sport-1', name: '풋살' },
        region: { id: 'region-1', name: '서울' },
        minSportLevel: null,
        maxSportLevel: null,
        hostTeam: null,
        approvedApplicantTeam: null,
        applications: [],
      },
    ]);

    const result = await service.list(null, {});

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      teamMatchId: 'tm-1',
      status: 'recruiting',
      platformManaged: true,
      hostTeam: null,
    });
    expect(prisma.v1PostEventReview.findMany).not.toHaveBeenCalled();
  });

  it('list: 플랫폼 모집은 팀 배정 뒤에도 출처와 양 팀을 함께 노출한다', async () => {
    prisma.v1TeamMatch.findMany.mockResolvedValue([
      {
        ...teamMatchRow({
          hostTeamId: 'team-home',
          platformManaged: true,
          approvedApplicantTeamId: 'team-away',
          status: 'matched',
          leagueId: null,
          tournamentId: null,
        }),
        sport: { id: 'sport-1', name: '풋살' },
        region: { id: 'region-1', name: '서울' },
        minSportLevel: null,
        maxSportLevel: null,
        hostTeam: {
          id: 'team-home',
          name: '홈 유나이티드',
          ownerUserId: 'home-owner',
          status: 'active',
          profile: null,
          trustScore: null,
        },
        approvedApplicantTeam: { id: 'team-away', name: '어웨이 FC' },
        applications: [],
      },
    ]);
    prisma.$queryRaw.mockResolvedValue([]);

    const result = await service.list(null, {});

    expect(result.items[0]).toMatchObject({
      teamMatchId: 'tm-1',
      status: 'matched',
      platformManaged: true,
      hostTeam: { teamId: 'team-home', name: '홈 유나이티드' },
      approvedOpponentTeam: { teamId: 'team-away', name: '어웨이 FC' },
    });
  });

  it('applications: 신청 팀이 2개 이상일 때 배치 크로스토크 없이 각 팀의 live 값을 정확히 매핑한다', async () => {
    // A팀은 서로 다른 3개 팀에게 평가받아 3표(verified), B팀은 1팀 1표(estimated).
    mockPostEventReviewsByTeam({
      'team-applicant-a': [
        { sourceId: 'tm-x', rating: 5, reviewerTeamId: 'rival-1' },
        { sourceId: 'tm-y', rating: 5, reviewerTeamId: 'rival-2' },
        { sourceId: 'tm-z', rating: 5, reviewerTeamId: 'rival-3' },
      ],
      'team-applicant-b': [{ sourceId: 'tm-w', rating: 2 }],
    });
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatchRow({ status: 'recruiting' }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
      applicationRow({
        id: 'app-a',
        applicantTeamId: 'team-applicant-a',
        applicantTeam: {
          id: 'team-applicant-a',
          name: 'A팀',
          sport: { id: 'sport-1', name: '풋살' },
          profile: null,
          trustScore: { trustState: 'sample', mannerScore: null, matchCount: 7 },
        },
        appliedByUser: { id: 'user-a', profile: { nickname: '에이', displayName: null, profileImageUrl: null } },
      }),
      applicationRow({
        id: 'app-b',
        applicantTeamId: 'team-applicant-b',
        applicantTeam: {
          id: 'team-applicant-b',
          name: 'B팀',
          sport: { id: 'sport-1', name: '풋살' },
          profile: null,
          trustScore: { trustState: 'sample', mannerScore: null, matchCount: 2 },
        },
        appliedByUser: { id: 'user-b', profile: { nickname: '비', displayName: null, profileImageUrl: null } },
      }),
    ]);

    const result = await service.applications(manager, 'tm-1', {});

    const teamA = result.items.find(
      (item: (typeof result.items)[number]) => item.applicantTeam.teamId === 'team-applicant-a',
    );
    const teamB = result.items.find(
      (item: (typeof result.items)[number]) => item.applicantTeam.teamId === 'team-applicant-b',
    );

    // A팀은 3건 만점 리뷰 → verified/5점. B팀은 1건 낮은 점수 리뷰 → estimated/2점.
    // A팀의 값이 B팀에 섞여 들어가면(크로스토크) 이 assertion이 깨진다.
    expect(teamA?.applicantTeam.trustState).toBe('verified');
    expect(teamA?.applicantTeam.score).toBe(5);
    expect(teamA?.applicantTeam.ratingScore).toBe(5);
    expect(teamA?.applicantTeam.sportName).toBe('풋살');
    expect(teamA?.applicantTeam.matchCount).toBe(7); // matchCount는 스코프 밖 — 기존 캐시값 유지
    expect(teamB?.applicantTeam.trustState).toBe('estimated');
    expect(teamB?.applicantTeam.score).toBe(2);
    expect(teamB?.applicantTeam.matchCount).toBe(2);
  });

  // ─── getPublicTeamMatch: hostTeam.trustScore를 노출하지 않는 경로는 live 재계산을 건너뛴다 ──

  it('applicationEligibility: 응답이 hostTeam.trustScore를 쓰지 않으므로 live 재계산 쿼리를 건너뛴다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, hostTeamId: 'team-host' }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: 'owner-user',
        status: 'active',
        profile: null,
        trustScore: { trustState: 'sample' }, // 쓰이지 않아야 하는 값
        memberships: [],
      },
      approvedApplicantTeam: null,
      applications: [],
    });
    prisma.v1Team.findMany.mockResolvedValue([
      { id: 'team-applicant', name: '신청팀', sportId: 'sport-1', memberships: [{ role: 'manager' }] },
    ]);

    const result = await service.applicationEligibility(manager, 'tm-1', {});

    expect(result.teams[0].eligible).toBe(true);
    // computeRevealedTeamTrustBatch가 실행되면 v1PostEventReview.findMany가 최소 1회 호출된다.
    // eligibility 응답은 hostTeam.trustScore를 전혀 노출하지 않으므로 이 쿼리 자체가 없어야 한다 —
    // includeTrust 플래그를 되돌리면(항상 재계산) 이 assertion이 깨진다.
    expect(prisma.v1PostEventReview.findMany).not.toHaveBeenCalled();
  });

  it('createApplication: 신청 제출 성공 경로는 hostTeam.trustScore를 쓰지 않으므로 live 재계산 쿼리를 건너뛴다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-applicant', team: { sportId: 'sport-1' } }); // assertCanManageTeam(applicantTeamId)
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, hostTeamId: 'team-host' }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: 'owner-user',
        status: 'active',
        profile: null,
        trustScore: { trustState: 'sample' }, // 쓰이지 않아야 하는 값
        memberships: [],
      },
      approvedApplicantTeam: null,
      applications: [],
    });
    prisma.v1TeamMatchApplication.create.mockResolvedValue({
      id: 'app-new',
      teamMatchId: 'tm-1',
      applicantTeamId: 'team-applicant',
      status: 'requested',
    });
    prisma.v1StatusChangeLog.create.mockResolvedValue({});

    const result = await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' });

    expect(result.status).toBe('requested');
    // 신청 제출(POST)은 쓰기 경로의 critical path다 — 응답에 노출되지 않는 hostTeam 신뢰점수를 위해
    // 추가 쿼리를 태우면 안 된다.
    expect(prisma.v1PostEventReview.findMany).not.toHaveBeenCalled();
  });

  it('createApplication: 호스트 팀장·매니저 알림 제목에 신청한 팀을, 본문에 우리 팀과 일시를 싣는다(H1-teammatch-applied)', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-applicant', team: { sportId: 'sport-1', name: '합정 유나이티드' } });
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, hostTeamId: 'team-host', title: '토요일 저녁 친선전' }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: { id: 'team-host', name: '마포 FC', ownerUserId: 'owner-user', status: 'active', profile: null, trustScore: null, memberships: [] },
      approvedApplicantTeam: null,
      applications: [],
    });
    prisma.v1TeamMatchApplication.create.mockResolvedValue({ id: 'app-new', teamMatchId: 'tm-1', applicantTeamId: 'team-applicant', status: 'requested' });
    prisma.v1StatusChangeLog.create.mockResolvedValue({});

    await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' });

    expect(notifications.emitToManyDeferred).toHaveBeenCalledWith(
      expect.any(Function),
      'team_match_application_received',
      'tm-1',
      undefined,
      { vars: { name: '합정 유나이티드', team: '마포 FC', when: formatKstMonthDayTime(FUTURE) } },
    );
  });

  describe('createApplication: 플랫폼 모집 운영자 알림', () => {
    const operatorWhere = {
      status: 'active', revokedAt: null, adminRole: { in: ['owner', 'ops'] }, user: { accountStatus: 'active' },
    };

    function arrange(overrides: Record<string, unknown> = {}) {
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-applicant', team: { sportId: 'sport-1', name: '신청 팀' } });
      prisma.v1TeamMatch.findFirst.mockResolvedValue({
        ...teamMatchRow({
          status: 'recruiting', startAt: FUTURE, hostTeamId: null, platformManaged: true,
          createdByUserId: 'admin-user', leagueId: null, tournamentId: null, title: '토요일 친선전', ...overrides,
        }),
        sport: { id: 'sport-1', name: '풋살' }, region: { id: 'region-1', name: '서울' },
        minSportLevel: null, maxSportLevel: null, hostTeam: null, approvedApplicantTeam: null, applications: [],
      });
      prisma.v1TeamMatchApplication.create.mockResolvedValue({ id: 'app-platform', teamMatchId: 'tm-1', applicantTeamId: 'team-applicant', status: 'requested' });
      prisma.v1StatusChangeLog.create.mockResolvedValue({ id: 'log-1' });
    }

    async function recipients() {
      const [resolve] = notifications.emitToManyDeferred.mock.calls[0];
      return (resolve as () => Promise<string[]>)();
    }

    it('생성자가 지금도 활성 운영자면 그 1명에게만, 신청 팀 이름과 모집 제목으로 보낸다', async () => {
      arrange();
      prisma.v1AdminUser.findFirst.mockResolvedValue({ userId: 'admin-user' });

      const result = await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' });

      expect(result).toMatchObject({ applicationId: 'app-platform', status: 'requested' });
      expect(notifications.emitToManyDeferred).toHaveBeenCalledWith(
        expect.any(Function), 'admin_team_match_application_received', 'tm-1', undefined,
        { vars: { name: '신청 팀', title: '토요일 친선전' }, businessKey: 'tm-app-admin:log-1' },
      );
      expect(await recipients()).toEqual(['admin-user']);
      expect(prisma.v1AdminUser.findFirst).toHaveBeenCalledWith({ where: { userId: 'admin-user', ...operatorWhere }, select: { userId: true } });
      expect(prisma.v1AdminUser.findMany).not.toHaveBeenCalled();
    });

    it('생성자의 운영 권한이 회수됐으면 활성 owner·ops 전원에게 보낸다(support 는 조회 기준에서 빠진다)', async () => {
      arrange();
      prisma.v1AdminUser.findFirst.mockResolvedValue(null);
      prisma.v1AdminUser.findMany.mockResolvedValue([{ userId: 'op-1' }, { userId: 'op-2' }]);

      await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' });

      expect(await recipients()).toEqual(['op-1', 'op-2']);
      expect(prisma.v1AdminUser.findMany).toHaveBeenCalledWith({ where: operatorWhere, select: { userId: true } });
    });

    it('신청한 본인이 수신자면 제외하고, 생성자 본인 신청이면 전원 폴백 없이 아무에게도 보내지 않는다', async () => {
      arrange();
      prisma.v1AdminUser.findFirst.mockResolvedValue({ userId: manager.id });
      await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' });
      expect(await recipients()).toEqual([]);
      expect(prisma.v1AdminUser.findMany).not.toHaveBeenCalled();
    });

    it.each([
      ['비플랫폼 모집', { platformManaged: false }],
      ['리그 연결', { leagueId: 'league-1' }],
      ['대회 연결', { tournamentId: 'tour-1' }],
    ])('%s 는 운영자에게 보내지 않는다', async (_label, overrides) => {
      arrange(overrides);
      await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' }).catch(() => undefined);
      expect(notifications.emitToManyDeferred).not.toHaveBeenCalledWith(
        expect.anything(), 'admin_team_match_application_received', expect.anything(), undefined, expect.anything(),
      );
    });

    it('모집이 마감된 매치는 신청 자체가 거부되어 알림도 없다', async () => {
      arrange({ status: 'closed' });
      await expect(service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' })).rejects.toMatchObject({ response: { code: 'NOT_RECRUITING' } });
      expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
    });
  });

  it('createApplication: 신청 마감시간이 지나면 새 신청을 거부한다', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-applicant', team: { sportId: 'sport-1' } });
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: PAST }),
      hostTeam: { id: 'team-host', memberships: [], trustScore: null },
      applications: [],
    });

    await expect(
      service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' }),
    ).rejects.toMatchObject({ response: { code: 'NOT_RECRUITING' } });
    expect(prisma.v1TeamMatchApplication.create).not.toHaveBeenCalled();
  });

  // ─── C2 후속 — 서버 중복 신청 가드 ──────────────────────────────────────────
  //
  // 화면(team-matches-client.tsx)의 '신청 취소' 버튼이 다른 팀으로 **새 신청**을 보내던 결함은
  // 프론트에서 막았지만, 서버에는 그 결과물("한 사용자가 같은 팀매치에 살아 있는 신청서 2건")을
  // 막는 가드가 없어 옛 번들·직접 호출·경합으로 그대로 다시 생길 수 있었다. 유령 신청서가 생기면
  // 호스트가 그쪽을 승인하는 순간 approveApplication 이 진짜 신청을 자동 거절해, 사용자가 신청한
  // 적 없는 팀이 상대팀으로 확정된다.
  //
  // 판정 단위는 **팀**이다 — unique 제약도 신청·철회 권한도 팀 단위다. 그래서 같은 팀 중복은
  // 기존 어휘(ALREADY_REQUESTED)로 수렴시키고, DB 가 못 막는 "같은 사용자 × 다른 팀"만 새 코드로
  // 막는다. 아래 전 케이스에서 화면용 include(applications)는 비워 둔다 — 중복 판정이 그 목록에
  // 기대면(사용자 필터가 걸려 있다) 같은 팀의 다른 매니저가 낸 신청서를 놓치기 때문이다.
  describe('createApplication: 중복 신청 가드', () => {
    beforeEach(() => {
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-applicant', team: { sportId: 'sport-1' } });
      prisma.v1TeamMatch.findFirst.mockResolvedValue({
        ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, hostTeamId: 'team-host' }),
        sport: { id: 'sport-1', name: '풋살' },
        region: { id: 'region-1', name: '서울' },
        minSportLevel: null,
        maxSportLevel: null,
        hostTeam: { id: 'team-host', memberships: [], trustScore: null },
        approvedApplicantTeam: null,
        applications: [],
      });
      prisma.v1StatusChangeLog.create.mockResolvedValue({});
      prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1TeamMatchApplication.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => Promise.resolve({ id: 'app-new', ...data }),
      );
    });

    it('같은 사용자가 다른 팀으로 신청 중이면 두 번째 신청을 만들지 않는다', async () => {
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
        applicationRow({ id: 'app-alpha', applicantTeamId: 'team-alpha', appliedByUserId: manager.id, status: 'requested' }),
      ]);

      await expect(
        service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-bravo' }),
      ).rejects.toMatchObject({ response: { code: 'ALREADY_REQUESTED_WITH_ANOTHER_TEAM' } });
      expect(prisma.v1TeamMatchApplication.create).not.toHaveBeenCalled();
    });

    it('같은 팀의 다른 매니저가 이미 신청했으면 unique 위반이 아니라 409 ALREADY_REQUESTED 로 수렴한다', async () => {
      // 이 행은 화면용 include 에는 안 보인다(appliedByUserId 가 내가 아니다). 종전 코드는 못 보고
      // create() 로 직행해 @@unique([teamMatchId, applicantTeamId]) 를 때렸고, 이 저장소엔 전역
      // P2002 필터가 없어 raw 500 이 됐다.
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
        applicationRow({ id: 'app-peer', applicantTeamId: 'team-applicant', appliedByUserId: 'peer-manager', status: 'requested' }),
      ]);

      await expect(
        service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' }),
      ).rejects.toMatchObject({ response: { code: 'ALREADY_REQUESTED' } });
      expect(prisma.v1TeamMatchApplication.create).not.toHaveBeenCalled();
    });

    it('철회한 신청서는 자리를 차지하지 않는다 — 다른 팀으로 다시 신청할 수 있다', async () => {
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
        applicationRow({ id: 'app-alpha', applicantTeamId: 'team-alpha', appliedByUserId: manager.id, status: 'withdrawn' }),
      ]);

      const result = await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-bravo' });

      expect(result.status).toBe('requested');
      expect(prisma.v1TeamMatchApplication.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ applicantTeamId: 'team-bravo', appliedByUserId: manager.id }),
        }),
      );
    });

    it('같은 팀의 철회된 신청서는 새로 만들지 않고 그 행을 되살린다(다른 매니저가 철회했어도)', async () => {
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
        applicationRow({ id: 'app-peer', applicantTeamId: 'team-applicant', appliedByUserId: 'peer-manager', status: 'withdrawn' }),
      ]);

      const result = await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' });

      expect(result).toMatchObject({ applicationId: 'app-peer', status: 'requested' });
      expect(prisma.v1TeamMatchApplication.create).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatchApplication.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'app-peer', status: 'withdrawn' } }),
      );
    });

    it('선행 판정 이후 경합 상대가 신청서를 만들면 잠금 뒤 재판정에서 걸러낸다', async () => {
      // 1회차(트랜잭션 진입 전) 원장은 비어 있고, 2회차(팀매치 행 잠금 이후)에 경합 상대의
      // 신청서가 보인다 — 종전 코드는 진입 전 판정만 믿고 그대로 create() 했다.
      prisma.v1TeamMatchApplication.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          applicationRow({ id: 'app-race', applicantTeamId: 'team-applicant', appliedByUserId: 'peer-manager', status: 'requested' }),
        ]);

      await expect(
        service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' }),
      ).rejects.toMatchObject({ response: { code: 'ALREADY_REQUESTED' } });
      expect(prisma.v1TeamMatchApplication.create).not.toHaveBeenCalled();
      // 재판정이 의미를 가지려면 그 사이 다른 요청이 끼어들지 못해야 한다 — 같은 팀매치 행을
      // FOR UPDATE 로 잠근 뒤 다시 읽는 것이 그 보장이다(approveApplication 과 같은 행·같은 순서라
      // 두 경로가 교차 교착에 빠지지 않는다). 사용자 단위 중복은 unique 제약이 팀 단위라 DB 가
      // 막아주지 못하므로, 이 직렬화가 유일한 방어다.
      const lockedStatements = prisma.$queryRaw.mock.calls.map((call) => (call[0] as string[]).join(' ')).join('\n');
      expect(lockedStatements).toContain('v1_team_matches');
      expect(lockedStatements).toContain('FOR UPDATE');
    });
  });

  // ─── 신청 팀의 종목이 팀매치 종목과 같아야 한다 ─────────────────────────────────
  //
  // create()/update()는 hostTeam.sportId !== dto.sportId를 이미 400으로 막는 불변식인데,
  // 신청자 쪽만 비어 있어 다른 종목 팀이 그대로 신청 → 승인까지 갈 수 있었다. 승인은
  // approveApplication이 나머지 requested 신청을 자동 거절하고 AWAY 를 되돌릴 수 없게
  // 핀하므로, 이 검증이 빠지면 사고를 사후에 되돌릴 방법이 없다.
  describe('createApplication / applicationEligibility: 신청 팀 종목이 팀매치 종목과 달라야 한다', () => {
    beforeEach(() => {
      // teamMatchRow 기본 sportId는 'sport-1'(풋살) — 신청팀은 다른 종목('sport-badminton')으로 준다.
      prisma.v1TeamMatch.findFirst.mockResolvedValue({
        ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, hostTeamId: 'team-host' }),
        sport: { id: 'sport-1', name: '풋살' },
        region: { id: 'region-1', name: '서울' },
        minSportLevel: null,
        maxSportLevel: null,
        hostTeam: { id: 'team-host', memberships: [], trustScore: null },
        approvedApplicantTeam: null,
        applications: [],
      });
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([]);
    });

    it('createApplication: 종목이 다른 팀으로는 신청 자체가 막힌다(409 SPORT_MISMATCH)', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValue({
        id: 'mem-badminton',
        team: { sportId: 'sport-badminton' },
      });

      await expect(
        service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-badminton' }),
      ).rejects.toMatchObject({ response: { code: 'SPORT_MISMATCH' } });
      expect(prisma.v1TeamMatchApplication.create).not.toHaveBeenCalled();
    });

    it('applicationEligibility: 종목이 다른 팀은 eligible:false + SPORT_MISMATCH, 같은 종목 팀은 그대로 eligible:true', async () => {
      // U가 배드민턴 팀(최근 생성 → 먼저 옴)과 풋살 팀을 함께 관리한다. 종목 필터가 없던
      // 종전 코드는 두 팀 모두 eligible:true를 줬고, 화면의 `find(t => t.eligible)`가 배열의
      // 첫 팀(배드민턴)을 그대로 골라 CTA가 됐다.
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 'team-badminton', name: '배드민턴클럽', sportId: 'sport-badminton', memberships: [{ role: 'owner' }] },
        { id: 'team-futsal', name: '풋살팀', sportId: 'sport-1', memberships: [{ role: 'manager' }] },
      ]);

      const eligibility = await service.applicationEligibility(manager, 'tm-1', {});

      expect(eligibility.teams).toMatchObject([
        { teamId: 'team-badminton', eligible: false, reasonCode: 'SPORT_MISMATCH' },
        { teamId: 'team-futsal', eligible: true, reasonCode: 'OK' },
      ]);
    });

    // 신청 팀 고르기 화면은 이 응답으로 팀 행을 그린다. 엠블럼이 응답에 없으면 화면은 팀 id 로 만든
    // 임시 무늬(identicon)밖에 그릴 수 없어, 팀이 등록한 엠블럼·기본 제공 엠블럼이 있어도 안 보였다.
    it('applicationEligibility: 각 팀이 등록한 엠블럼(logoUrl)을 함께 내려준다 — 엠블럼이 없는 팀은 null', async () => {
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 'team-uploaded', name: '업로드팀', sportId: 'sport-1', memberships: [{ role: 'owner' }], profile: { logoUrl: '/uploads/logo.png' } },
        { id: 'team-preset', name: '기본 엠블럼팀', sportId: 'sport-1', memberships: [{ role: 'manager' }], profile: { logoUrl: '/images/team-logos/team-logo-03.jpg' } },
        { id: 'team-none', name: '엠블럼 없는 팀', sportId: 'sport-1', memberships: [{ role: 'manager' }], profile: null },
      ]);

      const eligibility = await service.applicationEligibility(manager, 'tm-1', {});

      expect(eligibility.teams.map((team) => [team.teamId, team.logoUrl])).toEqual([
        ['team-uploaded', '/uploads/logo.png'],
        ['team-preset', '/images/team-logos/team-logo-03.jpg'],
        ['team-none', null],
      ]);
      // 목이 profile 을 줘도 쿼리가 profile 을 고르지 않으면 실제 DB 에서는 logoUrl 이 항상 null 이다.
      expect(prisma.v1Team.findMany).toHaveBeenCalledWith(expect.objectContaining({
        include: expect.objectContaining({ profile: { select: { logoUrl: true } } }),
      }));
    });
  });

  // ─── 자격 판정과 생성 가드는 같은 사실을 본다 ───────────────────────────────────
  //
  // 위 가드가 409 로 막는 조합을 applicationEligibility 가 eligible:true 로 내려주면, 화면에는
  // 누를 수 있는데 **반드시 실패하는** 버튼이 남는다(막다른 길). 종전에 정확히 그랬다 — 자격
  // 판정은 화면용 include(applications: `OR:[{status:'approved'},{appliedByUserId: 나}]`)를 쓰고
  // 가드는 신청 원장을 써서 근거가 갈렸다. 아래 테스트는 문구가 아니라 **두 경로의 결론이
  // 같은가**를 잡는다 — 한쪽만 되돌리면 그 자리에서 깨진다.
  describe('applicationEligibility: 생성 가드와 같은 결론을 낸다', () => {
    beforeEach(() => {
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-applicant', team: { sportId: 'sport-1' } });
      prisma.v1TeamMatch.findFirst.mockResolvedValue({
        ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, hostTeamId: 'team-host' }),
        sport: { id: 'sport-1', name: '풋살' },
        region: { id: 'region-1', name: '서울' },
        minSportLevel: null,
        maxSportLevel: null,
        hostTeam: { id: 'team-host', memberships: [], trustScore: null },
        approvedApplicantTeam: null,
        // 화면용 include 는 비워 둔다 — 자격 판정이 여기에 기대고 있으면(사용자 필터가 걸려
        // 있어 동료의 신청서가 안 보인다) 아래 단언이 옛 결론(eligible:true)으로 깨진다.
        applications: [],
      });
      prisma.v1StatusChangeLog.create.mockResolvedValue({});
      prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1TeamMatchApplication.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => Promise.resolve({ id: 'app-new', ...data }),
      );
    });

    it('같은 팀의 다른 매니저가 신청 중이면 신청 불가로 내려주고, 그 신청서 id 도 함께 준다', async () => {
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 'team-applicant', name: '신청팀', sportId: 'sport-1', memberships: [{ role: 'manager' }] },
      ]);
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
        applicationRow({ id: 'app-peer', applicantTeamId: 'team-applicant', appliedByUserId: 'peer-manager', status: 'requested' }),
      ]);

      const eligibility = await service.applicationEligibility(manager, 'tm-1', {});

      expect(eligibility.teams[0]).toMatchObject({
        teamId: 'team-applicant',
        eligible: false,
        reasonCode: 'ALREADY_REQUESTED',
        // 같은 팀 신청서는 이 팀 매니저 누구나 철회할 수 있다 — id 를 줘야 화면이
        // '신청 취소' 로 빠져나갈 길을 만든다. null 이면 다시 막다른 길이다.
        applicationId: 'app-peer',
      });

      // 그리고 실제로 눌렀을 때의 결론과 같아야 한다.
      await expect(
        service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' }),
      ).rejects.toMatchObject({ response: { code: 'ALREADY_REQUESTED' } });
    });

    it('내가 다른 팀으로 신청 중이면 나머지 관리 팀도 신청 불가로 내려준다', async () => {
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 'team-alpha', name: '알파', sportId: 'sport-1', memberships: [{ role: 'owner' }] },
        { id: 'team-bravo', name: '브라보', sportId: 'sport-1', memberships: [{ role: 'manager' }] },
      ]);
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
        applicationRow({ id: 'app-alpha', applicantTeamId: 'team-alpha', appliedByUserId: manager.id, status: 'requested' }),
      ]);

      const eligibility = await service.applicationEligibility(manager, 'tm-1', {});

      expect(eligibility.teams).toMatchObject([
        { teamId: 'team-alpha', eligible: false, reasonCode: 'ALREADY_REQUESTED', applicationId: 'app-alpha' },
        { teamId: 'team-bravo', eligible: false, reasonCode: 'ALREADY_REQUESTED_WITH_ANOTHER_TEAM' },
      ]);

      await expect(
        service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-bravo' }),
      ).rejects.toMatchObject({ response: { code: 'ALREADY_REQUESTED_WITH_ANOTHER_TEAM' } });
    });

    it('철회된 신청서는 자격을 막지 않는다 — 가드도 통과시키므로 자격도 통과시켜야 한다', async () => {
      // 반대 방향 회귀 가드. 원장을 보게 됐다고 죽은 신청서(withdrawn/rejected)까지 막으면
      // 정당한 재신청이 화면에서 사라진다 — 가드는 통과시키는데 화면만 잠기는 반대편 갈림이다.
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 'team-applicant', name: '신청팀', sportId: 'sport-1', memberships: [{ role: 'manager' }] },
      ]);
      prisma.v1TeamMatchApplication.findMany.mockResolvedValue([
        applicationRow({ id: 'app-peer', applicantTeamId: 'team-applicant', appliedByUserId: 'peer-manager', status: 'withdrawn' }),
      ]);

      const eligibility = await service.applicationEligibility(manager, 'tm-1', {});

      expect(eligibility.teams[0]).toMatchObject({ teamId: 'team-applicant', eligible: true, reasonCode: 'OK' });

      const created = await service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' });
      expect(created.status).toBe('requested');
    });

    it('createApplication: deadlineAt 경계와 같은 시각부터 새 신청을 거부한다', async () => {
      const now = new Date('2026-10-12T03:00:00.000Z');
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
      jest.setSystemTime(now);
      prisma.v1TeamMatch.findFirst.mockResolvedValue({
        ...teamMatchRow({ status: 'recruiting', startAt: new Date(now.getTime() + 60_000), deadlineAt: now, hostTeamId: 'team-host' }),
        sport: { id: 'sport-1', name: '풋살' }, region: { id: 'region-1', name: '서울' },
        minSportLevel: null, maxSportLevel: null,
        hostTeam: { id: 'team-host', memberships: [], trustScore: null }, approvedApplicantTeam: null, applications: [],
      });
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-applicant', team: { sportId: 'sport-1' } });
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 'team-applicant', name: '신청팀', sportId: 'sport-1', memberships: [{ role: 'manager' }] },
      ]);

      try {
        const eligibility = await service.applicationEligibility(manager, 'tm-1', {});
        expect(eligibility.teams[0]).toMatchObject({ eligible: false, reasonCode: 'NOT_RECRUITING' });
        await expect(service.createApplication(manager, 'tm-1', { applicantTeamId: 'team-applicant' }))
          .rejects.toMatchObject({ response: { code: 'NOT_RECRUITING' } });
        expect(prisma.v1TeamMatchApplication.create).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('withdrawApplication: 승인과 경쟁해 requested 전이가 실패하면 취소 성공으로 보고하지 않는다', async () => {
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(applicationWithTeamMatch());
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.withdrawApplication(manager, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'ALREADY_PROCESSED' },
    });
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  it('rejectApplication: 신청 취소와 경쟁해 requested 전이가 실패하면 거절 성공으로 보고하지 않는다', async () => {
    prisma.v1TeamMatchApplication.findFirst.mockResolvedValue(applicationWithTeamMatch());
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
    prisma.v1TeamMatchApplication.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.rejectApplication(manager, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  it('detail(getPublicTeamMatch): 단일 조회도 캐시가 아닌 live 재계산된 hostTeam trustState를 반환한다', async () => {
    mockPostEventReviewsByTeam({
      'team-host': [{ sourceId: 'tm-a', rating: 4 }],
    });
    const teamMatch = {
      ...teamMatchRow({ status: 'recruiting', startAt: FUTURE, hostTeamId: 'team-host' }),
      sport: { id: 'sport-1', name: '풋살' },
      region: { id: 'region-1', name: '서울' },
      minSportLevel: null,
      maxSportLevel: null,
      hostTeam: {
        id: 'team-host',
        name: '호스트팀',
        ownerUserId: manager.id,
        status: 'active',
        profile: null,
        trustScore: { trustState: 'sample' }, // stale cache
        memberships: [],
      },
      approvedApplicantTeam: null,
      applications: [],
    };
    prisma.v1TeamMatch.findFirst.mockResolvedValue(teamMatch);
    prisma.v1Team.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockResolvedValue([{ teamId: 'team-host', wins: 2n }]);

    const result = await service.detail(null, 'tm-1');

    expect(result.hostTeam!.trustState).toBe('estimated');
    expect(result.hostTeam!.mannerScore).toBe(4);
    expect(result.hostTeam!.wins).toBe(2);
  });

  it('detail(getPublicTeamMatch): private regular-league parent resolves as the normal 404', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(null);

    await expect(service.detail(null, 'tm-private-league')).rejects.toMatchObject({
      status: 404,
      response: { code: 'NOT_FOUND_OR_ARCHIVED' },
    });

    expect(prisma.v1TeamMatch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
            excludeUnfilledSlotFixturesWhere(),
          ]),
        }),
      }),
    );
  });

  it('list: default discovery includes completed team matches from the last seven days', async () => {
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    const before = Date.now();
    await service.list(null, {});
    const after = Date.now();

    const where = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual(PUBLIC_COMPETITION_TEAM_MATCH_WHERE);
    const visibility = where.AND[2];
    expect(where.status).toBeUndefined();
    expect(visibility).toEqual({
      OR: [
        { status: { in: ['recruiting', 'closed'] }, startAt: { gte: expect.any(Date) } },
        { status: 'matched' },
        {
          status: 'completed',
          OR: [
            { completedAt: { gte: expect.any(Date) } },
            { completedAt: null, startAt: { gte: expect.any(Date) } },
          ],
        },
      ],
    });
    const cutoff = visibility.OR[2].OR[0].completedAt.gte as Date;
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(before - 7 * 24 * 60 * 60 * 1000);
    expect(cutoff.getTime()).toBeLessThanOrEqual(after - 7 * 24 * 60 * 60 * 1000);
  });

  it('list: explicit completed status keeps full history without the public window', async () => {
    prisma.v1TeamMatch.findMany.mockResolvedValue([]);

    await service.list(null, { status: 'completed' });

    const where = prisma.v1TeamMatch.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('completed');
    expect(where.completedAt).toBeUndefined();
  });

  describe('list: 첫 페이지 건수(totalCount·facets)', () => {
    const SPORT_A = '11111111-1111-4111-8111-111111111111';
    const SPORT_B = '22222222-2222-4222-8222-222222222222';
    const todayRange = /"startAt":\{"gte":"[^"]+","lt":"/;
    const wherePassed = (call: number, fn: 'groupBy' | 'count' | 'findMany') => JSON.stringify(prisma.v1TeamMatch[fn].mock.calls[call][0].where);

    it('종목 건수는 종목 필터만 뺀 where 로, 전체 건수는 그 합에서 필터된 종목만 골라 센다', async () => {
      prisma.v1TeamMatch.groupBy.mockResolvedValue([
        { sportId: SPORT_B, _count: { _all: 2 } },
        { sportId: SPORT_A, _count: { _all: 3 } },
      ]);
      prisma.v1TeamMatch.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1);

      const filtered = await service.list(null, { sportId: SPORT_A, includeFacets: true });

      expect(filtered.pageInfo.totalCount).toBe(3);
      expect(filtered.facets).toEqual({ sports: [{ sportId: SPORT_A, count: 3 }, { sportId: SPORT_B, count: 2 }], today: 4, recruiting: 1 });
      // 목록은 종목 필터를 걸고, 종목 건수는 걸지 않는다(다른 종목 칩이 0 이 되면 안 된다).
      expect(wherePassed(0, 'findMany')).toContain(SPORT_A);
      expect(wherePassed(0, 'groupBy')).not.toContain(SPORT_A);

      const unfiltered = await service.list(null, { includeFacets: true });
      expect(unfiltered.pageInfo.totalCount).toBe(5);
    });

    it('오늘·모집 중 칩 건수는 나머지 필터는 그대로 두고 각자의 토글을 켠 where 로 센다', async () => {
      prisma.v1TeamMatch.groupBy.mockResolvedValue([]);
      prisma.v1TeamMatch.count.mockResolvedValue(0);

      await service.list(null, { sportId: SPORT_A, includeFacets: true });

      // count 호출 순서: 0 = 오늘 칩, 1 = 모집 중 칩.
      const todayChip = wherePassed(0, 'count');
      expect(todayChip).toMatch(todayRange);
      expect(todayChip).not.toContain('"deadlineAt":null');
      expect(todayChip).toContain(SPORT_A);
      const recruitingChip = wherePassed(1, 'count');
      expect(recruitingChip).toContain('"deadlineAt":null');
      expect(recruitingChip).not.toMatch(todayRange);
      expect(recruitingChip).toContain(SPORT_A);
      // 토글이 꺼져 있으면 목록과 종목 건수에는 어느 토글도 걸리지 않는다.
      for (const where of [wherePassed(0, 'findMany'), wherePassed(0, 'groupBy')]) {
        expect(where).not.toMatch(todayRange);
        expect(where).not.toContain('"deadlineAt":null');
      }
    });

    it('켜 둔 토글은 목록·종목 건수·반대편 칩 건수에 모두 유지된다', async () => {
      prisma.v1TeamMatch.groupBy.mockResolvedValue([]);
      prisma.v1TeamMatch.count.mockResolvedValue(0);

      await service.list(null, { today: true, includeFacets: true });

      expect(wherePassed(0, 'findMany')).toMatch(todayRange);
      expect(wherePassed(0, 'groupBy')).toMatch(todayRange);
      expect(wherePassed(1, 'count')).toMatch(todayRange); // 모집 중 칩도 오늘만 센다
    });

    it('커서가 있는 다음 페이지는 건수를 다시 세지 않고 응답에도 싣지 않는다', async () => {
      const next = await service.list(null, { includeFacets: true, cursor: 'open:00000000-0000-4000-8000-000000000000@1700000000000' });

      expect(prisma.v1TeamMatch.groupBy).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatch.count).not.toHaveBeenCalled();
      expect(next.pageInfo).not.toHaveProperty('totalCount');
      expect(next).not.toHaveProperty('facets');
    });
    it('includeFacets 를 요청하지 않으면 groupBy·count 를 부르지 않고 응답에도 싣지 않는다', async () => {
      const first = await service.list(null, { sportId: SPORT_A });
      const explicitOff = await service.list(null, { includeFacets: false });

      expect(prisma.v1TeamMatch.groupBy).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatch.count).not.toHaveBeenCalled();
      for (const res of [first, explicitOff]) {
        expect(res.pageInfo).not.toHaveProperty('totalCount');
        expect(res).not.toHaveProperty('facets');
      }
    });

    it.each([
      ['구형 id 단독 커서', 'legacy-id'],
      ['모르는 구간 접두사', 'bogus:00000000-0000-4000-8000-000000000000@1700000000000'],
    ])('%s 는 첫 그룹부터 다시 읽으므로 요청 시 건수를 싣는다', async (_name, cursor) => {
      prisma.v1TeamMatch.groupBy.mockResolvedValue([{ sportId: SPORT_A, _count: { _all: 2 } }]);
      prisma.v1TeamMatch.count.mockResolvedValue(0);

      const res = await service.list(null, { includeFacets: true, cursor });

      expect(prisma.v1TeamMatch.groupBy).toHaveBeenCalledTimes(1);
      expect(res.pageInfo.totalCount).toBe(2);
      expect(res.facets).toBeDefined();
    });

    it('깨진 커서는 첫 페이지로 읽으므로 요청 시 건수를 싣는다', async () => {
      prisma.v1TeamMatch.groupBy.mockResolvedValue([{ sportId: SPORT_A, _count: { _all: 2 } }]);
      prisma.v1TeamMatch.count.mockResolvedValue(0);

      const res = await service.list(null, { includeFacets: true, cursor: 'open:broken@not-a-time' });

      expect(prisma.v1TeamMatch.groupBy).toHaveBeenCalledTimes(1);
      expect(res.pageInfo.totalCount).toBe(2);
      expect(res.facets).toBeDefined();
    });
  });
});
