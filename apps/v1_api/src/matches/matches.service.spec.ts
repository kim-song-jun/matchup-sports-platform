/**
 * matches.service.spec.ts
 *
 * Service-layer contract tests for MatchesService.
 * Each test asserts real observable behaviour (thrown error type/code, returned
 * shape, state-transition correctness).  No test verifies only that a mock was
 * called with what we told it to return.
 *
 * Covered contracts
 *   1. 비-호스트 취소 → 403 PERMISSION_DENIED
 *   2. 이미 취소된 매치 재취소 → 409 ALREADY_PROCESSED (idempotent guard)
 *   3. 완료된 매치 취소 시도 → 409 STATE_CONFLICT
 *   4. 정원 초과 신청 승인 → 409 FULL (approveApplication)
 *   5. 비-호스트 신청 승인 → 403 PERMISSION_DENIED
 *   6. 비-requested 상태 신청 철회 → 409 STATE_CONFLICT
 *   7. 타인 신청 철회 → 403 PERMISSION_DENIED
 *   8. 비활성 계정 취소 → 403 PERMISSION_DENIED
 */
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { MatchesService } from './matches.service';
import { V1AuthUser } from '../auth/v1-auth-user';

// ─── fixtures ────────────────────────────────────────────────────────────────

const host: V1AuthUser = {
  id: 'host-user-id',
  email: 'host@teameet.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
};

const otherUser: V1AuthUser = {
  id: 'other-user-id',
  email: 'other@teameet.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
};

const inactiveUser: V1AuthUser = {
  id: 'inactive-user-id',
  email: 'banned@teameet.v1',
  accountStatus: 'suspended',
  onboardingStatus: 'completed',
};

const FUTURE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // +7 days
const PAST = new Date(Date.now() - 24 * 60 * 60 * 1000);       // -1 day

function matchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'match-1',
    hostUserId: host.id,
    sportId: 'sport-1',
    regionId: 'region-1',
    title: '테스트 매치',
    description: null,
    imageUrl: null,
    placeName: '강남역',
    placeAddress: null,
    isOnline: false,
    placeLatitude: null,
    placeLongitude: null,
    placeProvider: null,
    placeProviderId: null,
    startAt: FUTURE,
    endAt: null,
    deadlineAt: null,
    maxParticipants: 6,
    levelNote: null,
    genderRule: null,
    costNote: null,
    minSportLevelId: null,
    maxSportLevelId: null,
    minSportLevel: null,
    maxSportLevel: null,
    status: 'recruiting',
    proceedConfirmedAt: null as Date | null,
    cancelledAt: null,
    completedAt: null,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    updatedAt: new Date('2026-06-01T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function applicationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'app-1',
    matchId: 'match-1',
    applicantUserId: otherUser.id,
    status: 'requested',
    message: null,
    reviewedByUserId: null,
    reviewedAt: null,
    withdrawnAt: null,
    createdAt: new Date('2026-06-02T00:00:00.000Z'),
    updatedAt: new Date('2026-06-02T00:00:00.000Z'),
    match: matchRow({ maxParticipants: 6, status: 'recruiting', startAt: FUTURE }),
    ...overrides,
  };
}

// ─── suite ───────────────────────────────────────────────────────────────────

describe('MatchesService', () => {
  let service: MatchesService;
  let prisma: {
    v1User: { findUnique: jest.Mock };
    v1Match: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      groupBy: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    v1MatchApplication: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    v1MatchParticipant: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      groupBy: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      upsert: jest.Mock;
    };
    v1StatusChangeLog: { create: jest.Mock; createMany: jest.Mock; findFirst: jest.Mock };
    v1Sport: { findFirst: jest.Mock };
    v1Region: { findFirst: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };

  let notifications: { emitNotification: jest.Mock; emitNotificationToMany: jest.Mock };
  let chat: { joinMatchChatOnApproval: jest.Mock; deliverSystemLine: jest.Mock };

  beforeEach(async () => {
    prisma = {
      v1User: { findUnique: jest.fn().mockResolvedValue({ phone: '01012345678', profile: { realName: '호스트 실명', gender: 'male' } }) },
      v1Match: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
      },
      v1MatchApplication: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1MatchParticipant: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        upsert: jest.fn(),
      },
      v1StatusChangeLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      v1Sport: { findFirst: jest.fn() },
      v1Region: { findFirst: jest.fn() },
      $transaction: jest.fn(),
      // approveApplication은 정원 TOCTOU 방지를 위해 트랜잭션 안에서
      // tx.$queryRaw`... FOR UPDATE`로 match 행을 잠근다 (matches.service.ts:645).
      $queryRaw: jest.fn().mockResolvedValue(undefined),
    };

    // Default $transaction: execute callback with prisma itself
    (prisma.$transaction as jest.Mock).mockImplementation(
      (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
    );

    notifications = {
      emitNotification: jest.fn().mockResolvedValue(undefined),
      emitNotificationToMany: jest.fn().mockResolvedValue(undefined),
    };

    chat = {
      joinMatchChatOnApproval: jest.fn().mockResolvedValue({ messageId: 'joined-line' }),
      deliverSystemLine: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MatchesService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: ChatService, useValue: chat },
      ],
    }).compile();

    service = module.get(MatchesService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── 9. #3 최근 장소 조회 ────────────────────────────────────────────────

  it('recentVenues: 호출자 소유 매치만 최신순으로 조회하고 placeName을 애플리케이션에서 dedup한다', async () => {
    // 같은 placeName이 여러 행(가장 최근 것이 먼저)으로 섞여 와도 최초 1개만 남아야 한다 —
    // Prisma `distinct` + `orderBy: createdAt`은 Postgres DISTINCT ON 규칙상
    // orderBy가 distinct 필드로 시작하지 않으면 의도한 순서를 보장 못 해 서비스가
    // 직접 dedup한다(회귀 방지).
    prisma.v1Match.findMany.mockResolvedValue([
      { placeName: '한강공원 축구장', placeAddress: '서울 영등포구 여의동로 330', placeLatitude: 37.5282, placeLongitude: 126.9326, placeProvider: 'kakao', placeProviderId: '12345' },
      { placeName: '한강공원 축구장', placeAddress: '서울 영등포구 여의동로 330(구주소)', placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null },
      { placeName: '강남역', placeAddress: null, placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null },
    ]);

    await expect(service.recentVenues(host)).resolves.toEqual({
      items: [
        { placeName: '한강공원 축구장', addressText: '서울 영등포구 여의동로 330', latitude: 37.5282, longitude: 126.9326, provider: 'kakao', providerPlaceId: '12345' },
        { placeName: '강남역', addressText: null, latitude: null, longitude: null, provider: null, providerPlaceId: null },
      ],
    });
    expect(prisma.v1Match.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { hostUserId: host.id, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    );
  });

  it('recentVenues: 앞뒤 공백만 다른 레거시 값은 trim 후 같은 장소로 dedup되고, 공백뿐인 값은 제외한다', async () => {
    prisma.v1Match.findMany.mockResolvedValue([
      { placeName: '  ', placeAddress: null }, // 공백뿐 — 제외
      { placeName: '한강공원 축구장 ', placeAddress: '주소1' }, // trim 전 다른 문자열
      { placeName: '한강공원 축구장', placeAddress: '주소2' }, // trim 후 위와 동일 장소
    ]);

    await expect(service.recentVenues(host)).resolves.toEqual({
      items: [{ placeName: '한강공원 축구장', addressText: '주소1' }],
    });
  });

  // ─── 1. 비-호스트 취소 → 403 ──────────────────────────────────────────────

  it('complete: 참가 조건 미달 보류는 진행 확인 없이 완료할 수 없다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ startAt: PAST, participants: [] }));
    await expect(service.complete(host, 'match-1', { participants: [] })).rejects.toMatchObject({ response: { code: 'STATE_CONFLICT' } });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  it('complete: 호스트가 모든 활성 참가자의 참여 여부를 확정하면 매치와 참가자 기록을 함께 완료한다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({
      startAt: PAST,
      proceedConfirmedAt: new Date(),
      participants: [
        { id: 'host-participant', userId: host.id, role: 'host', status: 'active' },
        { id: 'guest-participant', userId: otherUser.id, role: 'participant', status: 'active' },
      ],
    }));
    prisma.v1Match.update.mockResolvedValue(matchRow({ status: 'completed', completedAt: new Date() }));
    prisma.v1MatchParticipant.update.mockResolvedValue({});
    prisma.v1MatchApplication.findMany.mockResolvedValue([{ applicantUserId: 'waiting-user' }]);
    prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.complete(host, 'match-1', {
      participants: [{ participantId: 'guest-participant', status: 'completed' }],
    });

    expect(result).toMatchObject({
      matchId: 'match-1',
      status: 'completed',
      completedParticipants: 2,
      noShowParticipants: 0,
      expiredApplications: 1,
    });
    expect(prisma.v1Match.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'match-1' },
      data: expect.objectContaining({ status: 'completed', completedAt: expect.any(Date) }),
    }));
    expect(prisma.v1MatchParticipant.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'guest-participant' },
      data: expect.objectContaining({ status: 'completed', completedAt: expect.any(Date) }),
    }));
    expect(notifications.emitNotificationToMany).toHaveBeenCalledWith(
      [otherUser.id],
      'match_completed',
      'match-1',
      expect.any(String),
    );
  });

  it('complete: 불참으로 지정된 참가자에게만 match_no_show를, 참여한 참가자에게는 match_completed만 보낸다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({
      startAt: PAST,
      proceedConfirmedAt: new Date(),
      participants: [
        { id: 'host-participant', userId: host.id, role: 'host', status: 'active' },
        { id: 'attended-participant', userId: otherUser.id, role: 'participant', status: 'active' },
        { id: 'absent-participant', userId: 'absent-user', role: 'participant', status: 'active' },
        { id: 'absent-participant-2', userId: 'absent-user-2', role: 'participant', status: 'active' },
      ],
    }));
    prisma.v1Match.update.mockResolvedValue(matchRow({ status: 'completed', completedAt: new Date() }));
    prisma.v1MatchParticipant.update.mockResolvedValue({});
    prisma.v1MatchApplication.findMany.mockResolvedValue([]);
    prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 0 });

    await service.complete(host, 'match-1', {
      participants: [
        { participantId: 'attended-participant', status: 'completed' },
        { participantId: 'absent-participant', status: 'no_show' },
        { participantId: 'absent-participant-2', status: 'no_show' },
      ],
    });

    expect(notifications.emitNotificationToMany).toHaveBeenCalledWith(
      ['absent-user', 'absent-user-2'],
      'match_no_show',
      'match-1',
      expect.any(String),
    );
    expect(notifications.emitNotificationToMany).toHaveBeenCalledWith(
      [otherUser.id],
      'match_completed',
      'match-1',
      expect.any(String),
    );
  });

  it('complete: 참가하지 않는 호스트를 참가자로 다시 만들거나 완료 인원에 포함하지 않는다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({
      startAt: PAST,
      proceedConfirmedAt: new Date(),
      participants: [
        { id: 'host-participant', userId: host.id, role: 'host', status: 'cancelled' },
        { id: 'guest-participant', userId: otherUser.id, role: 'participant', status: 'active' },
      ],
    }));
    prisma.v1Match.update.mockResolvedValue(matchRow({ status: 'completed', completedAt: new Date() }));
    prisma.v1MatchParticipant.update.mockResolvedValue({});

    const result = await service.complete(host, 'match-1', {
      participants: [{ participantId: 'guest-participant', status: 'completed' }],
    });

    expect(result.completedParticipants).toBe(1);
    expect(prisma.v1MatchParticipant.update).toHaveBeenCalledTimes(1);
    expect(prisma.v1MatchParticipant.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'guest-participant' },
    }));
    expect(prisma.v1MatchParticipant.upsert).not.toHaveBeenCalled();
  });

  it('complete: 활성 참가자를 빠뜨리면 완료하지 않는다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({
      startAt: PAST,
      proceedConfirmedAt: new Date(),
      participants: [
        { id: 'host-participant', userId: host.id, role: 'host', status: 'active' },
        { id: 'guest-participant', userId: otherUser.id, role: 'participant', status: 'active' },
      ],
    }));

    await expect(service.complete(host, 'match-1', { participants: [] })).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED' },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  it('complete: 동일 참석 payload 재시도는 저장된 완료 결과로 수렴하고 알림을 중복 발송하지 않는다', async () => {
    const completedAt = new Date('2026-09-23T05:00:00.000Z');
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({
      status: 'completed',
      completedAt,
      participants: [
        { id: 'host-participant', userId: host.id, role: 'host', status: 'completed' },
        { id: 'guest-participant', userId: otherUser.id, role: 'participant', status: 'completed' },
      ],
    }));

    await expect(service.complete(host, 'match-1', {
      participants: [{ participantId: 'guest-participant', status: 'completed' }],
    })).resolves.toMatchObject({
      matchId: 'match-1',
      status: 'completed',
      completedAt,
      completedParticipants: 2,
      noShowParticipants: 0,
      expiredApplications: 0,
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
    expect(prisma.v1MatchParticipant.update).not.toHaveBeenCalled();
    expect(notifications.emitNotificationToMany).not.toHaveBeenCalled();
  });

  it('complete: 이미 확정된 참석 상태와 다른 재시도는 성공으로 위장하지 않는다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({
      status: 'completed',
      completedAt: new Date('2026-09-23T05:00:00.000Z'),
      participants: [
        { id: 'host-participant', userId: host.id, role: 'host', status: 'completed' },
        { id: 'guest-participant', userId: otherUser.id, role: 'participant', status: 'no_show' },
      ],
    }));

    await expect(service.complete(host, 'match-1', {
      participants: [{ participantId: 'guest-participant', status: 'completed' }],
    })).rejects.toMatchObject({ response: { code: 'ALREADY_PROCESSED' } });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
    expect(notifications.emitNotificationToMany).not.toHaveBeenCalled();
  });

  it('cancel: 호스트가 아닌 사용자가 취소하면 403 PERMISSION_DENIED를 던진다', async () => {
    // getHostMatch 내부 v1Match.findFirst → 매치 존재, but hostUserId != otherUser.id
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ hostUserId: host.id }));

    await expect(service.cancel(otherUser, 'match-1', {})).rejects.toThrow(ForbiddenException);
    await expect(service.cancel(otherUser, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    // 실제 DB 업데이트는 전혀 호출되면 안 된다
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  // ─── 2. 이미 취소된 매치 재취소 → 409 ALREADY_PROCESSED ─────────────────

  it('cancel: 이미 cancelled 상태인 매치를 다시 취소하면 409 ALREADY_PROCESSED를 던진다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ hostUserId: host.id, status: 'cancelled' }),
    );

    await expect(service.cancel(host, 'match-1', {})).rejects.toThrow(ConflictException);
    await expect(service.cancel(host, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'ALREADY_PROCESSED' },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  // ─── 3. 완료된 매치 취소 시도 → 409 STATE_CONFLICT ───────────────────────

  it('cancel: completed 매치를 취소하면 409 STATE_CONFLICT를 던진다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ hostUserId: host.id, status: 'completed' }),
    );

    await expect(service.cancel(host, 'match-1', {})).rejects.toThrow(ConflictException);
    await expect(service.cancel(host, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  // ─── 4. 정원 초과 신청 승인 → 409 FULL ───────────────────────────────────

  it('approveApplication: 참가자 수 == maxParticipants 이면 409 FULL을 던진다', async () => {
    const MAX = 6;
    // getApplicationWithMatch → application with match
    prisma.v1MatchApplication.findFirst.mockResolvedValue(
      applicationRow({
        match: matchRow({ maxParticipants: MAX, status: 'recruiting', startAt: FUTURE }),
      }),
    );
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ maxParticipants: MAX, status: 'recruiting', startAt: FUTURE }),
    );
    // getActiveParticipantCount → already full
    prisma.v1MatchParticipant.count.mockResolvedValue(MAX);

    await expect(service.approveApplication(host, 'app-1', {})).rejects.toThrow(ConflictException);
    await expect(service.approveApplication(host, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'FULL', message: '정원이 모두 찼어요. 기존 참가자의 승인을 취소하면 승인할 수 있어요.' },
    });
    expect(chat.joinMatchChatOnApproval).not.toHaveBeenCalled();
    expect(prisma.v1MatchApplication.update).not.toHaveBeenCalled();
    // TOCTOU 방지 락이 정원 재검증보다 먼저, 올바른 matchId로 걸렸는지 확인한다.
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.$queryRaw.mock.calls[0]).toContain('match-1');
  });

  it('approveApplication: 락 획득 뒤 매치가 취소 상태면 참가자를 만들지 않는다', async () => {
    prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow());
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ status: 'cancelled' }));

    await expect(service.approveApplication(host, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1MatchApplication.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1MatchParticipant.upsert).not.toHaveBeenCalled();
  });

  it('approveApplication: 철회가 먼저 확정돼 requested 전이가 실패하면 참가자를 만들지 않는다', async () => {
    prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow());
    prisma.v1Match.findFirst.mockResolvedValue(matchRow());
    prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.approveApplication(host, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1MatchParticipant.upsert).not.toHaveBeenCalled();
  });

  it('approveApplication: 승인과 같은 트랜잭션에서 매치 채팅에 승인 시각으로 등록하고, 커밋 뒤 입장 줄을 알린다', async () => {
    prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow());
    prisma.v1Match.findFirst.mockResolvedValue(matchRow());
    prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 1 });
    prisma.v1MatchParticipant.upsert.mockResolvedValue({ id: 'participant-1' });

    await service.approveApplication(host, 'app-1', {});

    const approvedAt = prisma.v1MatchParticipant.upsert.mock.calls[0][0].create.approvedAt;
    expect(chat.joinMatchChatOnApproval).toHaveBeenCalledWith(prisma, {
      matchId: 'match-1', hostUserId: host.id, userId: applicationRow().applicantUserId, approvedAt,
    });
    expect(chat.deliverSystemLine).toHaveBeenCalledWith({ messageId: 'joined-line' });
  });

  describe('approveApplication: 신청 마감 시각 이후', () => {
    it('마감 전에 들어온 대기 신청은 마감 시각이 지나도 경기 시작 전이면 승인된다', async () => {
      const match = matchRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: PAST });
      prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow({ match }));
      prisma.v1Match.findFirst.mockResolvedValue(match);
      prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1MatchParticipant.upsert.mockResolvedValue({ id: 'participant-1' });

      await expect(service.approveApplication(host, 'app-1', {})).resolves.toMatchObject({
        applicationId: 'app-1',
        status: 'approved',
      });
      expect(prisma.v1MatchParticipant.upsert).toHaveBeenCalledTimes(1);
    });

    it('마감 시각이 지나도 정원이 찼으면 여전히 FULL 로 막힌다', async () => {
      const match = matchRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: PAST, maxParticipants: 6 });
      prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow({ match }));
      prisma.v1Match.findFirst.mockResolvedValue(match);
      prisma.v1MatchParticipant.count.mockResolvedValue(6);

      await expect(service.approveApplication(host, 'app-1', {})).rejects.toMatchObject({
        response: { code: 'FULL' },
      });
      expect(prisma.v1MatchParticipant.upsert).not.toHaveBeenCalled();
    });

    it.each([
      ['경기 시작 시각이 지났으면', { status: 'recruiting', startAt: PAST, deadlineAt: PAST }],
      ['호스트가 직접 마감한 매치면', { status: 'closed', startAt: FUTURE, deadlineAt: PAST }],
      ['취소된 매치면', { status: 'cancelled', startAt: FUTURE, deadlineAt: null }],
    ])('%s 승인할 수 없다', async (_label, overrides) => {
      const match = matchRow(overrides);
      prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow({ match }));
      prisma.v1Match.findFirst.mockResolvedValue(match);

      await expect(service.approveApplication(host, 'app-1', {})).rejects.toMatchObject({
        response: { code: 'STATE_CONFLICT' },
      });
      expect(prisma.v1MatchParticipant.upsert).not.toHaveBeenCalled();
    });
  });

  // ─── 5. 비-호스트 신청 승인 → 403 PERMISSION_DENIED ─────────────────────

  it('approveApplication: 호스트가 아닌 사용자가 승인하면 403 PERMISSION_DENIED를 던진다', async () => {
    prisma.v1MatchApplication.findFirst.mockResolvedValue(
      applicationRow({
        // match.hostUserId == host.id, but caller is otherUser
        match: matchRow({ hostUserId: host.id }),
      }),
    );

    await expect(service.approveApplication(otherUser, 'app-1', {})).rejects.toThrow(ForbiddenException);
    await expect(service.approveApplication(otherUser, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    expect(prisma.v1MatchApplication.update).not.toHaveBeenCalled();
  });

  // ─── 6. 비-requested 상태 신청 철회 → 409 STATE_CONFLICT ─────────────────

  it('withdrawApplication: 시작한 매치의 approved 신청 철회는 409 STATE_CONFLICT를 던진다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ startAt: PAST }));
    prisma.v1MatchApplication.findFirst.mockResolvedValue(
      applicationRow({
        applicantUserId: otherUser.id,
        status: 'approved',
      }),
    );

    await expect(service.withdrawApplication(otherUser, 'app-1', {})).rejects.toThrow(ConflictException);
    await expect(service.withdrawApplication(otherUser, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1MatchApplication.update).not.toHaveBeenCalled();
  });

  it('withdrawApplication: 승인이 먼저 확정돼 requested 전이가 실패하면 withdrawn으로 보고하지 않는다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow());
    prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow());
    prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.withdrawApplication(otherUser, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  describe('changeParticipant: 호스트의 승인 취소·불참 처리를 당사자에게 알린다', () => {
    const participantRow = {
      id: 'participant-1',
      matchId: 'match-1',
      userId: otherUser.id,
      applicationId: 'app-1',
      role: 'participant',
      status: 'active',
    };

    function arrangeParticipant(matchOverrides: Record<string, unknown> = {}) {
      prisma.v1MatchParticipant.findUnique.mockResolvedValue(participantRow);
      prisma.v1Match.findFirst.mockResolvedValue(matchRow(matchOverrides));
      prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1MatchParticipant.update.mockResolvedValue({});
    }

    it('승인 취소는 참가자에게 사유가 담긴 match_participant_removed 를 보내고 응답 모양은 그대로다', async () => {
      arrangeParticipant();

      const result = await service.changeParticipant(host, 'participant-1', 'removed', { reason: ' 인원 조정 ' });

      expect(result).toEqual({
        matchId: 'match-1',
        participantId: 'participant-1',
        applicationId: 'app-1',
        status: 'removed',
        applicationStatus: 'cancelled_by_host',
        detailRoute: '/matches/match-1',
      });
      expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
      expect(notifications.emitNotification).toHaveBeenCalledWith(
        otherUser.id,
        'match_participant_removed',
        'match-1',
        '"테스트 매치" 매치 참가 승인이 취소됐어요. 사유: 인원 조정',
      );
    });

    it('불참 처리도 참가자에게 사유와 함께 match_no_show 로 알린다', async () => {
      arrangeParticipant({ startAt: PAST });

      await service.changeParticipant(host, 'participant-1', 'no_show', { reason: '연락 없이 불참' });

      expect(notifications.emitNotification).toHaveBeenCalledWith(
        otherUser.id,
        'match_no_show',
        'match-1',
        '"테스트 매치" 매치 불참으로 기록됐어요. 사유: 연락 없이 불참',
      );
    });

    it('신청 상태가 바뀌어 처리에 실패하면 알리지 않는다', async () => {
      arrangeParticipant();
      prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.changeParticipant(host, 'participant-1', 'removed', { reason: '인원 조정' })).rejects.toBeInstanceOf(ConflictException);

      expect(notifications.emitNotification).not.toHaveBeenCalled();
    });

    it('호스트가 아니면 403 이고 알리지 않는다', async () => {
      arrangeParticipant();

      await expect(service.changeParticipant(otherUser, 'participant-1', 'removed', { reason: '인원 조정' })).rejects.toBeInstanceOf(ForbiddenException);

      expect(notifications.emitNotification).not.toHaveBeenCalled();
    });
  });

  describe('호스트가 승인을 취소한 신청자의 화면', () => {
    const removedViewerMatch = (overrides: Record<string, unknown> = {}) => matchRow({
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [],
      applications: [{ id: 'app-1', applicantUserId: otherUser.id, status: 'cancelled_by_host' }],
      hostUser: { id: host.id, profile: { nickname: '호스트', displayName: null, profileImageUrl: null }, reputationSummary: null },
      ...overrides,
    });

    it('detail: 본인 viewer 에 호스트가 남긴 사유를 실어 준다', async () => {
      prisma.v1Match.findFirst.mockResolvedValue(removedViewerMatch());
      prisma.v1StatusChangeLog.findFirst.mockResolvedValue({ reason: '인원 조정' });

      const result = await service.detail(otherUser, 'match-1');

      expect(prisma.v1StatusChangeLog.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { targetType: 'match_application', targetId: 'app-1', toStatus: 'cancelled_by_host' },
      }));
      expect(result.viewer).toMatchObject({ state: 'cancelled_by_host', applicationId: 'app-1', endedReason: '인원 조정' });
    });

    it('detail: 다른 상태의 신청자와 비로그인에게는 사유를 조회하지도 내려주지도 않는다', async () => {
      prisma.v1Match.findFirst.mockResolvedValue(removedViewerMatch({
        applications: [{ id: 'app-2', applicantUserId: otherUser.id, status: 'rejected' }],
      }));

      const rejected = await service.detail(otherUser, 'match-1');
      const guest = await service.detail(null, 'match-1');

      expect(prisma.v1StatusChangeLog.findFirst).not.toHaveBeenCalled();
      expect(rejected.viewer).not.toHaveProperty('endedReason');
      expect(guest.viewer).not.toHaveProperty('endedReason');
    });

    it('myMatches: includeRemoved 를 켜야 호스트가 승인을 취소한 매치를 최근 30일 범위로 더한다', async () => {
      await service.myMatches(otherUser, { mode: 'joined' });
      expect(prisma.v1Match.findMany.mock.calls[0][0].where.OR).toHaveLength(2);

      await service.myMatches(otherUser, { mode: 'joined', includeRemoved: true });
      const clauses = prisma.v1Match.findMany.mock.calls[1][0].where.OR;
      expect(clauses).toHaveLength(3);
      expect(clauses[2]).toMatchObject({
        status: { not: 'cancelled' },
        applications: { some: { applicantUserId: otherUser.id, status: 'cancelled_by_host' } },
      });
      const since: Date = clauses[2].applications.some.reviewedAt.gte;
      const days = (Date.now() - since.getTime()) / (24 * 60 * 60 * 1000);
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThan(30.1);
    });

    it('myMatches: 승인이 취소된 매치의 viewerState 는 cancelled_by_host 로 내려간다', async () => {
      prisma.v1Match.findMany.mockResolvedValue([removedViewerMatch()]);

      const result = await service.myMatches(otherUser, { mode: 'joined', includeRemoved: true });

      expect(result.items[0]).toMatchObject({ viewerState: 'cancelled_by_host', viewer: { state: 'cancelled_by_host', applicationId: 'app-1' } });
    });
  });

  describe('거절된 신청자의 화면과 재신청 알림', () => {
    const rejectedAt = new Date('2026-12-20T03:00:00.000Z');
    const withApplication = (status: string, reviewedAt: Date | null = null) => matchRow({
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [],
      applications: [applicationRow({ status, reviewedAt })],
      hostUser: { id: host.id, profile: { nickname: '호스트', displayName: null, profileImageUrl: null }, reputationSummary: null },
    });

    it('detail: 거절된 본인에게만 거절 시각을 내려 주고, 다른 상태·호스트·비로그인에는 내려 주지 않는다', async () => {
      prisma.v1Match.findFirst.mockResolvedValue(withApplication('rejected', rejectedAt));
      const rejected = await service.detail(otherUser, 'match-1');
      expect(rejected.viewer).toMatchObject({ state: 'rejected', applicationId: 'app-1', rejectedAt });

      // 재신청하면 reviewedAt 이 비워져 이전 거절 시각이 남지 않는다.
      prisma.v1Match.findFirst.mockResolvedValue(withApplication('requested', null));
      expect((await service.detail(otherUser, 'match-1')).viewer).not.toHaveProperty('rejectedAt');

      // 호스트가 승인을 취소한 신청자도 reviewedAt 이 있지만 거절 시각으로 쓰이면 안 된다.
      prisma.v1Match.findFirst.mockResolvedValue(withApplication('cancelled_by_host', rejectedAt));
      expect((await service.detail(otherUser, 'match-1')).viewer).not.toHaveProperty('rejectedAt');

      prisma.v1Match.findFirst.mockResolvedValue(withApplication('rejected', rejectedAt));
      expect((await service.detail(host, 'match-1')).viewer).not.toHaveProperty('rejectedAt');
      expect((await service.detail(null, 'match-1')).viewer).not.toHaveProperty('rejectedAt');
    });

    describe('createApplication 의 호스트 알림', () => {
      const KST_DAY_END = new Date('2026-12-22T14:30:00.000Z'); // 12/22 23:30 KST
      const KST_NEXT_DAY = new Date('2026-12-22T15:30:00.000Z'); // 12/23 00:30 KST
      const open = matchRow({ participants: [], maxParticipants: 6 });

      // 날짜만 고정하고 나머지 타이머는 그대로 둔다 — 서비스는 Date 만 읽고 목 Promise 는 타이머가 필요 없다.
      beforeEach(() => jest.useFakeTimers({
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
      }));
      afterEach(() => jest.useRealTimers());

      async function apply(at: Date, user: V1AuthUser, previous: string | null, matchId = 'match-1') {
        jest.setSystemTime(at);
        const row = { ...open, id: matchId, applications: previous ? [applicationRow({ id: 'app-1', matchId, applicantUserId: user.id, status: previous })] : [] };
        prisma.v1Match.findFirst.mockResolvedValue(row);
        prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 1 });
        prisma.v1MatchApplication.create.mockResolvedValue(applicationRow({ matchId, applicantUserId: user.id }));
        notifications.emitNotification.mockClear();
        await service.createApplication(user, matchId, {});
        expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
        return notifications.emitNotification.mock.calls[0] as [string, string, string, string, { businessKey: string } | undefined];
      }

      it('첫 신청은 매번 알리고(묶음 키 없음), 재신청은 같은 신청자·같은 매치·같은 한국 날짜면 같은 키로 묶는다', async () => {
        const first = await apply(KST_DAY_END, otherUser, null);
        expect(first[0]).toBe(host.id);
        expect(first[1]).toBe('match_application_received');
        expect(first[4]).toBeUndefined();

        const early = await apply(new Date('2026-12-21T15:00:00.000Z'), otherUser, 'rejected'); // 12/22 00:00 KST
        const late = await apply(KST_DAY_END, otherUser, 'rejected');
        expect(early[4]?.businessKey).toBeDefined();
        expect(late[4]?.businessKey).toBe(early[4]?.businessKey);
      });

      it('날짜·신청자·매치가 하나라도 다르면 키가 달라 호스트에게 따로 알려 준다', async () => {
        const base = (await apply(KST_DAY_END, otherUser, 'rejected'))[4]?.businessKey;
        const nextDay = (await apply(KST_NEXT_DAY, otherUser, 'rejected'))[4]?.businessKey;
        const otherApplicant = (await apply(KST_DAY_END, { ...otherUser, id: 'third-user-id' }, 'rejected'))[4]?.businessKey;
        const otherMatch = (await apply(KST_DAY_END, otherUser, 'rejected', 'match-2'))[4]?.businessKey;

        expect(new Set([base, nextDay, otherApplicant, otherMatch]).size).toBe(4);
      });

      it.each(['withdrawn', 'expired', 'cancelled_by_host'])('%s 뒤 재신청도 같은 묶음 키를 쓴다', async (previous) => {
        const rejectedKey = (await apply(KST_DAY_END, otherUser, 'rejected'))[4]?.businessKey;
        expect((await apply(KST_DAY_END, otherUser, previous))[4]?.businessKey).toBe(rejectedKey);
      });
    });
  });

  it('rejectApplication: 신청 취소와 경쟁해 requested 전이가 실패하면 거절 성공으로 보고하지 않는다', async () => {
    prisma.v1MatchApplication.findFirst.mockResolvedValue(applicationRow());
    prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.rejectApplication(host, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  // ─── 7. 타인 신청 철회 → 403 PERMISSION_DENIED ───────────────────────────

  it('withdrawApplication: 본인이 아닌 사용자가 철회하면 403 PERMISSION_DENIED를 던진다', async () => {
    prisma.v1MatchApplication.findFirst.mockResolvedValue(
      applicationRow({
        applicantUserId: otherUser.id, // owner is otherUser
        status: 'requested',
      }),
    );

    // host is not the applicant → should be forbidden
    await expect(service.withdrawApplication(host, 'app-1', {})).rejects.toThrow(ForbiddenException);
    await expect(service.withdrawApplication(host, 'app-1', {})).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    expect(prisma.v1MatchApplication.update).not.toHaveBeenCalled();
  });

  // ─── 8. 비활성 계정 취소 → 403 PERMISSION_DENIED ─────────────────────────

  it('cancel: accountStatus=suspended 계정이 취소하면 403 PERMISSION_DENIED를 던진다', async () => {
    // getHostMatch will succeed (inactiveUser is the host in this test)
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ hostUserId: inactiveUser.id, status: 'recruiting' }),
    );

    await expect(service.cancel(inactiveUser, 'match-1', {})).rejects.toThrow(ForbiddenException);
    await expect(service.cancel(inactiveUser, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    // assertActiveAccount fires before getHostMatch, so DB should never be queried
    expect(prisma.v1Match.findFirst).not.toHaveBeenCalled();
  });

  // ─── 2026-08-27 감사 M-A-personal-match-state ────────────────────────────
  // status='recruiting'인데 startAt이 이미 지난("만료") 매치는 raw status 만으로는 다른
  // 종료 상태와 구분되지 않는다. getApiStatus/getDisplayState/update()/cancel()은 이미 이
  // 판정을 쓰는데 getEligibilityReason()과 edit()의 editable 계산은 빠져 있었다.

  it('createApplication: 시작 시각이 지난 매치는 마감시각이 없어도(deadlineAt:null) 신청을 막는다', async () => {
    const expiredMatch = matchRow({
      hostUserId: host.id,
      status: 'recruiting',
      startAt: PAST,
      deadlineAt: null,
      maxParticipants: 6,
      participants: [],
      applications: [],
    });
    prisma.v1Match.findFirst.mockResolvedValue(expiredMatch);

    await expect(service.createApplication(otherUser, 'match-1', {})).rejects.toThrow(ConflictException);
    await expect(service.createApplication(otherUser, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'EXPIRED' },
    });
    expect(prisma.v1MatchApplication.create).not.toHaveBeenCalled();
  });

  it('createApplication: 시작 시각이 아직 남은 매치는 정상적으로 신청을 접수한다 (회귀 방지)', async () => {
    const openMatch = matchRow({
      hostUserId: host.id,
      status: 'recruiting',
      startAt: FUTURE,
      deadlineAt: null,
      maxParticipants: 6,
      participants: [],
      applications: [],
    });
    prisma.v1Match.findFirst.mockResolvedValue(openMatch);
    prisma.v1MatchApplication.create.mockResolvedValue({
      id: 'app-new',
      matchId: 'match-1',
      status: 'requested',
    });

    await expect(service.createApplication(otherUser, 'match-1', {})).resolves.toMatchObject({
      status: 'requested',
      viewerState: 'requested',
    });
  });

  it('createApplication: 잠금 대기 중 같은 사용자의 신청이 접수되면 중복 생성 대신 충돌을 반환한다', async () => {
    const available = matchRow({ participants: [], applications: [] });
    const alreadyRequested = matchRow({ participants: [], applications: [applicationRow()] });
    let releaseLock: () => void = () => undefined;
    let signalWaiting: () => void = () => undefined;
    const lockWaiting = new Promise<void>((resolve) => { signalWaiting = resolve; });
    const locked = new Promise<void>((resolve) => { releaseLock = resolve; });
    let competingRequestCommitted = false;
    prisma.v1Match.findFirst.mockImplementation(async () => competingRequestCommitted ? alreadyRequested : available);
    prisma.$queryRaw.mockImplementation(async () => { signalWaiting(); await locked; });
    prisma.v1MatchApplication.create.mockResolvedValue(applicationRow());

    const response = service.createApplication(otherUser, 'match-1', {});
    await lockWaiting;
    competingRequestCommitted = true;
    releaseLock();

    await expect(response).rejects.toMatchObject({ response: { code: 'ALREADY_REQUESTED' } });
    expect(prisma.v1MatchApplication.create).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });

  it.each([
    ['다른 참가자가 마지막 자리를 채운', 'another-user', 'FULL'],
    ['신청자가 이미 참가자로 승인된', otherUser.id, 'ALREADY_PARTICIPANT'],
  ])('createApplication: 잠금 대기 중 %s 경우 새 신청을 거부한다', async (_description, participantUserId, code) => {
    const available = matchRow({ maxParticipants: 1, participants: [], applications: [] });
    const occupied = matchRow({
      maxParticipants: 1,
      participants: [{ id: 'participant-1', userId: participantUserId, role: 'participant', status: 'active' }],
      applications: [],
    });
    let releaseLock: () => void = () => undefined;
    let signalWaiting: () => void = () => undefined;
    const lockWaiting = new Promise<void>((resolve) => { signalWaiting = resolve; });
    const locked = new Promise<void>((resolve) => { releaseLock = resolve; });
    let concurrentChangeCommitted = false;
    prisma.v1Match.findFirst.mockImplementation(async () => concurrentChangeCommitted ? occupied : available);
    prisma.$queryRaw.mockImplementation(async () => { signalWaiting(); await locked; });
    prisma.v1MatchApplication.create.mockResolvedValue(applicationRow());

    const response = service.createApplication(otherUser, 'match-1', {});
    await lockWaiting;
    concurrentChangeCommitted = true;
    releaseLock();

    await expect(response).rejects.toMatchObject({ response: { code } });
    expect(prisma.v1MatchApplication.create).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });

  it('edit: 참가 조건 미달로 시작 시각이 지난 매치는 보류에서 수정 가능하다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ hostUserId: host.id, status: 'recruiting', startAt: PAST }),
    );
    prisma.v1MatchParticipant.count.mockResolvedValue(1);

    const result = await service.edit(host, 'match-1');

    expect(result.editable).toBe(true);
    expect(result.lockedReason).toBeNull();
    expect(result.status).toBe('on_hold');
  });

  it('edit: 시작 시각이 남은 recruiting 매치는 editable:true를 반환한다 (회귀 방지)', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ hostUserId: host.id, status: 'recruiting', startAt: FUTURE }),
    );
    prisma.v1MatchParticipant.count.mockResolvedValue(1);

    const result = await service.edit(host, 'match-1');

    expect(result.editable).toBe(true);
    expect(result.lockedReason).toBeNull();
  });

  it('list: status 생략 기본 탐색은 진행중·종료 확인 중·최근 완료 매치를 7일 범위로 포함한다', async () => {
    prisma.v1Match.findMany.mockResolvedValue([]);

    await service.list(null, {});

    // 첫 조회가 공개 범위 전체(묶음 판정용)다 — 공통 조건을 그대로 쓴다.
    const where = prisma.v1Match.findMany.mock.calls[0][0].where;
    expect(where.status).toBeUndefined();
    expect(where.OR).toEqual([
      {
        status: { in: ['recruiting', 'closed'] },
        OR: [
          { startAt: { gte: expect.any(Date) } },
          { endAt: { gte: expect.any(Date) } },
          { endAt: null, startAt: { gte: expect.any(Date) } },
        ],
      },
      {
        status: 'completed',
        OR: [
          { completedAt: { gte: expect.any(Date) } },
          { completedAt: null, startAt: { gte: expect.any(Date) } },
        ],
      },
    ]);
  });

  // 2026-10-29: 레벨 조건을 객체로 펼쳐 위 공개 범위 OR 를 덮어썼다 — 레벨만 골라도 종료·취소 매치가 나왔다.
  it('list: 레벨 필터는 공개 범위 OR 를 남긴 채 AND 로 더한다', async () => {
    prisma.v1Match.findMany.mockResolvedValue([]);

    await service.list(null, { levelCodes: 'beginner' });

    const where = prisma.v1Match.findMany.mock.calls[0][0].where;
    expect(where.OR).toContainEqual(expect.objectContaining({ status: 'completed' }));
    expect(where.AND).toContainEqual({
      OR: [{
        minSportLevel: { is: { code: { in: ['beginner'] } } },
        maxSportLevel: { is: { code: { in: ['beginner', 'novice', 'intermediate', 'advanced'] } } },
      }],
    });
  });

  it('list: 검색어는 지역명도 찾는다', async () => {
    prisma.v1Match.findMany.mockResolvedValue([]);

    await service.list(null, { query: '마포' });

    const where = prisma.v1Match.findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({
      OR: expect.arrayContaining([{ region: { name: { contains: '마포', mode: 'insensitive' } } }]),
    });
  });

  // 2026-10-21: 서버가 상태 묶음 순서(진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기)로 페이지를 채운다.
  // 첫 조회(select)는 공개 범위 전체로 묶음을 정하고(참가 인원은 groupBy), 묶음마다 id 만 읽어 쪽을 정한 뒤 그 id 로 한 번 include 해 읽는다.
  // 이 mock 은 Prisma 처럼 커서 행을 where 와 무관하게 찾아 그 자리부터 읽고 take 만큼 돌려준다(정렬은 넘긴 행 순서를 그대로 쓴다).
  function serveList(rows: Array<Record<string, any>>) {
    prisma.v1Match.findMany.mockImplementation(async (args: any) => {
      if (!args.where?.id?.in) return rows;
      const ids: string[] = args.where.id.in;
      const group = rows.filter((row) => ids.includes(row.id));
      if (args.include) return group;
      const from = args.cursor ? Math.max(0, group.findIndex((row) => row.id === args.cursor.id)) : 0;
      return group.slice(from, from + args.take).map((row) => ({ id: row.id }));
    });
    prisma.v1MatchParticipant.groupBy.mockImplementation(async (args: any) => {
      const counts = new Map<string, { matchId: string; status: string; role: string; _count: { _all: number } }>();
      for (const row of rows) {
        for (const participant of row.participants ?? []) {
          if (!args.where.status.in.includes(participant.status)) continue;
          const key = `${row.id}|${participant.status}|${participant.role}`;
          const entry = counts.get(key) ?? { matchId: row.id, status: participant.status, role: participant.role, _count: { _all: 0 } };
          entry._count._all += 1;
          counts.set(key, entry);
        }
      }
      return [...counts.values()];
    });
  }
  const listRow = (id: string, overrides: Record<string, unknown> = {}) =>
    matchRow({ id, sport: { id: 'sport-1', name: '풋살' }, region: null, participants: [], hostUser: { id: host.id, profile: null, reputationSummary: null }, ...overrides });
  const groupCalls = () => prisma.v1Match.findMany.mock.calls.map(([args]: [any]) => args).filter((args: any) => args.orderBy && args.where?.id?.in);
  const loadCalls = () => prisma.v1Match.findMany.mock.calls.map(([args]: [any]) => args).filter((args: any) => args.include);

  describe('list: 쪽을 id 로 정한 뒤 무거운 include 는 그 쪽 id 로 한 번만 읽는다', () => {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;
    const player = { role: 'participant', status: 'active' };
    const rows = [
      listRow('ended', { status: 'completed', startAt: new Date(now - 48 * HOUR) }),
      listRow('closed', { deadlineAt: new Date(now - HOUR) }),
      listRow('scheduled', { participants: [player], proceedConfirmedAt: new Date(now - HOUR) }),
      listRow('open-a'),
      listRow('open-b'),
      listRow('live', { startAt: new Date(now - HOUR), endAt: new Date(now + HOUR), participants: [player], proceedConfirmedAt: new Date(now - 2 * HOUR) }),
    ];

    it('여러 묶음에 걸친 쪽도 include 조회는 1번이고, 쪽에 든 id 만 담는다', async () => {
      serveList(rows);

      const first = await service.list(null, { limit: 3 });

      expect(first.items.map((item: { matchId: string }) => item.matchId)).toEqual(['live', 'open-a', 'open-b']);
      expect(loadCalls()).toHaveLength(1);
      expect(loadCalls()[0].where).toEqual({ id: { in: ['live', 'open-a', 'open-b'] } });
      expect(groupCalls().length).toBeGreaterThan(1);
      for (const args of groupCalls()) {
        expect(args.include).toBeUndefined();
        expect(args.select).toEqual({ id: true });
      }

      prisma.v1Match.findMany.mockClear();
      const second = await service.list(null, { limit: 3, cursor: first.pageInfo.nextCursor! });
      expect(second.items.map((item: { matchId: string }) => item.matchId)).toEqual(['scheduled', 'closed', 'ended']);
      expect(loadCalls()).toHaveLength(1);
      expect(loadCalls()[0].where).toEqual({ id: { in: ['scheduled', 'closed', 'ended'] } });
    });

    it('빈 결과면 include 조회를 하지 않는다', async () => {
      serveList([]);

      await service.list(null, {});

      expect(loadCalls()).toHaveLength(0);
    });

    it('묶음 판정용 첫 조회는 참가자 행을 싣지 않고, 참가 인원은 같은 where 로 상태·역할별로 센다', async () => {
      serveList(rows);

      await service.list(null, { sportId: 'sport-1' });

      const candidateArgs = prisma.v1Match.findMany.mock.calls[0][0];
      expect(candidateArgs.select.participants).toBeUndefined();
      expect(prisma.v1MatchParticipant.groupBy).toHaveBeenCalledWith({
        by: ['matchId', 'status', 'role'],
        where: { status: { in: ['active', 'completed', 'no_show'] }, match: candidateArgs.where },
        _count: { _all: true },
      });
    });
  });

  describe('list: 사이트맵 갱신 시각', () => {
    it('완료된 매치는 completedAt 과 updatedAt 을 각각 내고, 완료 전이면 completedAt 은 null 이다', async () => {
      serveList([
        listRow('done', { status: 'completed', completedAt: new Date('2026-09-01T10:00:00.000Z'), updatedAt: new Date('2026-09-03T00:00:00.000Z') }),
        listRow('open', { completedAt: null, updatedAt: new Date('2026-10-05T07:08:09.000Z') }),
      ]);

      const result = await service.list(null, {});

      const byId = new Map(result.items.map((item: any) => [item.matchId, item]));
      expect(byId.get('done')).toMatchObject({ completedAt: new Date('2026-09-01T10:00:00.000Z'), updatedAt: new Date('2026-09-03T00:00:00.000Z') });
      expect(byId.get('open')).toMatchObject({ completedAt: null, updatedAt: new Date('2026-10-05T07:08:09.000Z') });
    });
  });

  describe('list: 상태 묶음 순서', () => {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;
    const player = { role: 'participant', status: 'active' };
    const rows = [
      listRow('ended', { status: 'completed', startAt: new Date(now - 48 * HOUR) }),
      listRow('closed', { deadlineAt: new Date(now - HOUR) }),
      listRow('scheduled', { participants: [player], proceedConfirmedAt: new Date(now - HOUR) }),
      listRow('open'),
      listRow('live', { startAt: new Date(now - HOUR), endAt: new Date(now + HOUR), participants: [player], proceedConfirmedAt: new Date(now - 2 * HOUR) }),
    ];

    it('진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기 순서로 채운다', async () => {
      serveList(rows);

      const result = await service.list(null, {});

      expect(result.items.map((item: { matchId: string }) => item.matchId)).toEqual(['live', 'open', 'scheduled', 'closed', 'ended']);
      expect(result.pageInfo.hasNext).toBe(false);
    });

    it('한 묶음을 끝까지 보낸 뒤 다음 묶음으로 넘어가고, 다음 페이지는 남은 묶음부터 이어 읽는다', async () => {
      serveList(rows);

      const first = await service.list(null, { limit: 2 });
      expect(first.items.map((item: { matchId: string }) => item.matchId)).toEqual(['live', 'open']);
      expect(first.pageInfo).toEqual({ nextCursor: expect.stringMatching(/^open:open@\d+$/), hasNext: true });

      prisma.v1Match.findMany.mockClear();
      const second = await service.list(null, { limit: 2, cursor: first.pageInfo.nextCursor! });

      expect(second.items.map((item: { matchId: string }) => item.matchId)).toEqual(['scheduled', 'closed']);
      // 이어 읽는 묶음에서만 커서를 쓴다 — 앞 묶음(진행 중)은 다시 읽지 않는다.
      expect(groupCalls()[0]).toMatchObject({ where: { id: { in: ['open'] } }, cursor: { id: 'open' } });
      expect(groupCalls().some((args: any) => args.where.id.in.includes('live'))).toBe(false);
    });

    it('정렬 메뉴는 신청 가능 묶음 안의 순서만 바꾼다', async () => {
      serveList(rows);

      await service.list(null, { sort: 'latest' });

      const byGroup = (id: string) => groupCalls().find((args: any) => args.where.id.in.includes(id));
      expect(byGroup('open').orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
      expect(byGroup('scheduled').orderBy).toEqual([{ startAt: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]);
      expect(byGroup('ended').orderBy).toEqual([{ startAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    });
  });

  // 활동 지역 우선: 상태 묶음 순서는 그대로 두고, 각 묶음 앞에 "내 지역" 하위 묶음이 선다. 하위 묶음 이름은 커서에 그대로 실린다.
  describe('list: 활동 지역 우선(preferRegionId)', () => {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;
    const player = { role: 'participant', status: 'active' };
    const SEOUL = 'region-seoul';
    // 지역은 구/군 단위에 저장된다 — 시/도(SEOUL)를 주면 그 하위 구/군(마포)도 내 지역이다.
    const mine = { regionId: 'region-mapo', region: { id: 'region-mapo', name: '마포구', parentId: SEOUL } };
    const other = { regionId: 'region-busan-haeundae', region: { id: 'region-busan-haeundae', name: '해운대구', parentId: 'region-busan' } };
    const noRegion = { regionId: null, region: null };
    const liveRow = (id: string, area: Record<string, unknown>) =>
      listRow(id, { startAt: new Date(now - HOUR), endAt: new Date(now + HOUR), participants: [player], proceedConfirmedAt: new Date(now - 2 * HOUR), ...area });
    const endedRow = (id: string, area: Record<string, unknown>) => listRow(id, { status: 'completed', startAt: new Date(now - 48 * HOUR), ...area });
    const rows = [
      liveRow('live-other', other),
      liveRow('live-mine', mine),
      listRow('open-other-a', other),
      listRow('open-mine', mine),
      listRow('open-no-region', noRegion),
      endedRow('ended-other', other),
      endedRow('ended-mine', mine),
    ];
    const ids = (result: { items: Array<{ matchId: string }> }) => result.items.map((item) => item.matchId);

    it('지역을 주지 않으면 묶음 안 순서 그대로다', async () => {
      serveList(rows);

      expect(ids(await service.list(null, {}))).toEqual(['live-other', 'live-mine', 'open-other-a', 'open-mine', 'open-no-region', 'ended-other', 'ended-mine']);
    });

    it('상태 묶음 순서는 그대로 두고, 각 묶음 안에서 내 지역(시/도의 구/군 포함)이 먼저다 — 지역 없는 글은 그 밖 무리다', async () => {
      serveList(rows);

      const result = await service.list(null, { preferRegionId: SEOUL });

      expect(ids(result)).toEqual(['live-mine', 'live-other', 'open-mine', 'open-other-a', 'open-no-region', 'ended-mine', 'ended-other']);
    });

    it('다른 지역의 진행 중 경기가 내 지역의 끝난 경기보다 위에 있다 — 묶음 순서가 지역보다 먼저다', async () => {
      serveList([endedRow('ended-mine', mine), liveRow('live-other', other)]);

      expect(ids(await service.list(null, { preferRegionId: SEOUL }))).toEqual(['live-other', 'ended-mine']);
    });

    it('내 지역 하위 묶음을 가로지르며 이어 읽어도 겹치거나 빠지지 않고, 커서에는 하위 묶음 이름이 실린다', async () => {
      serveList(rows);

      const first = await service.list(null, { preferRegionId: SEOUL, limit: 3 });
      expect(ids(first)).toEqual(['live-mine', 'live-other', 'open-mine']);
      expect(first.pageInfo.nextCursor).toMatch(/^open~region:open-mine@\d+$/);

      const second = await service.list(null, { preferRegionId: SEOUL, limit: 3, cursor: first.pageInfo.nextCursor! });
      expect(ids(second)).toEqual(['open-other-a', 'open-no-region', 'ended-mine']);
    });

    it('내 지역 하위 묶음도 원래 묶음의 정렬을 쓴다', async () => {
      serveList(rows);

      await service.list(null, { preferRegionId: SEOUL, sort: 'latest' });

      const byGroup = (id: string) => groupCalls().find((args: any) => args.where.id.in.includes(id));
      expect(byGroup('open-mine').orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
      expect(byGroup('open-other-a').orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
      expect(byGroup('ended-mine').orderBy).toEqual([{ startAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    });

    it('빈 문자열은 지역을 주지 않은 것과 같다', async () => {
      serveList(rows);

      expect(ids(await service.list(null, { preferRegionId: '' }))).toEqual(['live-other', 'live-mine', 'open-other-a', 'open-mine', 'open-no-region', 'ended-other', 'ended-mine']);
    });
  });

  describe('list: 묶음 기준 시각은 첫 페이지에서 고정돼 커서로 이어진다', () => {
    const T0 = new Date('2026-10-03T12:00:00.000Z');
    const DAY = 24 * 60 * 60 * 1000;
    const HOUR = 60 * 60 * 1000;

    beforeEach(() => {
      // Date 만 가짜로 돌린다 -- 나머지 타이머까지 가로채면 mock Promise 체인이 멈춘다.
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] });
      jest.setSystemTime(T0);
      serveList([listRow('a', { startAt: new Date(T0.getTime() + HOUR) }), listRow('b', { startAt: new Date(T0.getTime() + 3 * HOUR) })]);
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('1페이지 마지막 행이 시작해 버린 뒤에도 2페이지는 1페이지의 기준 시각으로 묶음을 정한다', async () => {
      const first = await service.list(null, { limit: 1 });
      expect(first.pageInfo.nextCursor).toBe(`open:a@${T0.getTime()}`);

      jest.setSystemTime(new Date(T0.getTime() + 2 * HOUR));
      prisma.v1Match.findMany.mockClear();
      const second = await service.list(null, { limit: 1, cursor: first.pageInfo.nextCursor! });

      // 지금 시각이면 a 는 이미 시작했지만, 기준 시각(T0)으로는 여전히 신청 가능 묶음이라 그 뒤의 b 를 이어 읽는다.
      expect(second.items.map((item: { matchId: string }) => item.matchId)).toEqual(['b']);
      expect(groupCalls()[0]).toMatchObject({ cursor: { id: 'a' }, take: 3 });
      expect(groupCalls()[0].skip).toBeUndefined();
    });

    it('이어받은 기준 시각은 묶음 판정에만 쓰고 가시성 조건은 실제 현재 시각을 쓴다', async () => {
      const later = new Date(T0.getTime() + 2 * HOUR);
      jest.setSystemTime(later);

      await service.list(null, { limit: 1, cursor: `open:a@${T0.getTime()}` });

      const visibility = prisma.v1Match.findMany.mock.calls[0][0].where.OR[0].OR;
      expect(visibility).toEqual([
        { startAt: { gte: later } },
        { endAt: { gte: new Date(later.getTime() - 7 * DAY) } },
        { endAt: null, startAt: { gte: new Date(later.getTime() - 7 * DAY) } },
      ]);
    });

    it('조작된 과거 시각은 묶음 판정만 옮길 뿐 공개 이력 범위(publicHistoryFrom)를 넓히지 못한다', async () => {
      const tampered = new Date(T0.getTime() - 30 * DAY);

      await service.list(null, { limit: 1, cursor: `open:a@${tampered.getTime()}` });

      expect(prisma.v1Match.findMany.mock.calls[0][0].where.OR[0].OR[1]).toEqual({ endAt: { gte: new Date(T0.getTime() - 7 * DAY) } });
    });

    it('미래 시각 커서는 현재 시각으로 내린다 — 미래 시각으로 판정하면 a·b 가 끝난 경기로 밀린다', async () => {
      const result = await service.list(null, { limit: 1, cursor: `open:a@${T0.getTime() + 30 * DAY}` });

      expect(result.items.map((item: { matchId: string }) => item.matchId)).toEqual(['b']);
    });

    it('커서 행이 그사이 where 를 벗어나도 아직 못 본 다음 행을 건너뛰지 않는다', async () => {
      // a 가 목록에서 빠졌다(공개 범위 밖) — 커서는 여전히 a 를 가리킨다.
      serveList([listRow('b', { startAt: new Date(T0.getTime() + 3 * HOUR) }), listRow('c', { startAt: new Date(T0.getTime() + 4 * HOUR) })]);

      const result = await service.list(null, { limit: 1, cursor: `open:a@${T0.getTime()}` });

      expect(result.items.map((item: { matchId: string }) => item.matchId)).toEqual(['b']);
      expect(result.pageInfo.hasNext).toBe(true);
    });

    it('시각이 깨진 커서는 첫 페이지부터 다시 읽는다', async () => {
      await service.list(null, { limit: 1, cursor: 'open:a@oops' });

      expect(groupCalls()[0].cursor).toBeUndefined();
    });

    it.each(['upcoming:a', 'past:a@1700000000000', 'latest:a'])('예전 형식 커서(%s)는 첫 페이지부터 다시 읽는다', async (cursor) => {
      await service.list(null, { limit: 1, cursor });

      expect(groupCalls()[0].cursor).toBeUndefined();
    });

    it('최신순도 묶음 순서를 지키고 커서에 기준 시각을 싣는다', async () => {
      const result = await service.list(null, { limit: 1, sort: 'latest' });

      expect(result.pageInfo.nextCursor).toMatch(/^open:[ab]@\d+$/);
    });
  });

  it('list: 추천순은 신청 마감이 지나지 않은 모집 행만 조회한다', async () => {
    prisma.v1Match.findMany.mockResolvedValue([]);

    await service.list(null, { sort: 'recommended' });

    const where = prisma.v1Match.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ in: ['recruiting'] });
    expect(where.AND).toEqual(expect.arrayContaining([
      { OR: [{ deadlineAt: null }, { deadlineAt: { gte: expect.any(Date) } }] },
    ]));
  });

  it('list: 시작 후 종료 전에는 진행중, 종료 뒤 완료 전에는 종료 확인 필요 상태를 내려준다', async () => {
    const now = Date.now();
    const common = {
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [{ role: 'participant', status: 'active' }],
      proceedConfirmedAt: new Date(),
      hostUser: { id: host.id, profile: null, reputationSummary: null },
    };
    serveList([
      matchRow({ ...common, id: 'in-progress', startAt: new Date(now - 30 * 60 * 1000), endAt: new Date(now + 30 * 60 * 1000) }),
      matchRow({ ...common, id: 'pending-completion', startAt: new Date(now - 2 * 60 * 60 * 1000), endAt: new Date(now - 60 * 60 * 1000) }),
    ]);

    const result = await service.list(null, {});

    expect(result.items.map((item: { displayState: string }) => item.displayState)).toEqual(['in_progress', 'completion_pending']);
  });

  // 감사 결함 회귀 방지(2026-08-27): toListItem()이 host를 아예 내려주지 않아 프론트가
  // 항상 목업 호스트 이름으로 폴백했다(모든 카드가 '김정민' 등 동일 이름). detail()과 같은
  // hostUser include를 목록 직렬화에도 그대로 매핑하는지 고정한다.
  it('list: 각 아이템에 실제 호스트(hostUser)를 매핑해 내려준다', async () => {
    prisma.v1Match.findMany.mockResolvedValue([
      matchRow({
        hostUserId: 'host-1',
        sport: { id: 'sport-1', name: '풋살' },
        region: null,
        participants: [],
        hostUser: {
          id: 'host-1',
          profile: { nickname: '박지훈', displayName: null, profileImageUrl: null },
          reputationSummary: { trustState: 'verified' },
        },
      }),
    ]);

    const result = await service.list(null, {});

    expect(result.items[0].host).toEqual({
      userId: 'host-1',
      displayName: '박지훈',
      profileImageUrl: null,
      trustState: 'verified',
    });
  });

  it('list: status=completed 조회는 startAt 필터를 적용하지 않는다 (지난 매치를 의도적으로 조회)', async () => {
    prisma.v1Match.findMany.mockResolvedValue([]);

    await service.list(null, { status: 'completed' });

    const where = prisma.v1Match.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('completed');
    expect(where.startAt).toBeUndefined();
  });

  // ─── 개인매치 참가비 노출 (2026-09-22 리뷰 대응) ───────────────────────────
  // 리뷰에서 실제로 발견된 회귀: rulesText가 levelNote·genderRule·costNote를 합쳐 내려보내
  // 상세 화면의 "규칙" 카드와 "참가비"·"성별 조건" 행에 같은 값이 중복 노출됐다. rulesText는
  // levelNote만 담아야 하고, genderRule·costNote는 그 자체로 별도 필드에 유지돼야 한다.

  it('list/detail: rulesText에는 levelNote만 담고, genderRule·costNote는 별도 필드로 유지한다 (규칙 카드 중복 노출 방지)', async () => {
    const row = matchRow({
      hostUserId: 'host-1',
      levelNote: '풋살화 착용, 지각 시 미리 연락',
      genderRule: '남',
      costNote: '10,000원/1인',
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [],
      hostUser: {
        id: 'host-1',
        profile: { nickname: '박지훈', displayName: null, profileImageUrl: null },
        reputationSummary: { trustState: 'verified' },
      },
    });

    prisma.v1Match.findMany.mockResolvedValue([row]);
    const listResult = await service.list(null, {});
    expect(listResult.items[0].rulesText).toBe('풋살화 착용, 지각 시 미리 연락');
    expect(listResult.items[0].genderRule).toBe('남');
    expect(listResult.items[0].costNote).toBe('10,000원/1인');

    prisma.v1Match.findFirst.mockResolvedValue(row);
    const detailResult = await service.detail(null, 'match-1');
    expect(detailResult.rulesText).toBe('풋살화 착용, 지각 시 미리 연락');
    expect(detailResult.genderRule).toBe('남');
    expect(detailResult.costNote).toBe('10,000원/1인');
  });

  it.each([
    ['any', '성별 무관'],
    ['무관', '성별 무관'],
    ['남녀 혼성', null],
  ])('list/detail: 저장된 성별 조건 %s 은 원문 대신 정본으로 내보낸다', async (stored, expected) => {
    const row = matchRow({
      genderRule: stored,
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [],
      hostUser: { id: host.id, profile: null, reputationSummary: null },
    });
    prisma.v1Match.findMany.mockResolvedValue([row]);
    prisma.v1Match.findFirst.mockResolvedValue(row);

    expect((await service.list(null, {})).items[0].genderRule).toBe(expected);
    expect((await service.detail(null, 'match-1')).genderRule).toBe(expected);
  });

  it('list/detail: levelNote가 없으면 rulesText는 genderRule·costNote를 대신 채우지 않고 null이다', async () => {
    const row = matchRow({
      hostUserId: 'host-1',
      levelNote: null,
      genderRule: '남',
      costNote: '10,000원/1인',
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [],
      hostUser: { id: 'host-1', profile: null, reputationSummary: null },
    });

    prisma.v1Match.findMany.mockResolvedValue([row]);
    expect((await service.list(null, {})).items[0].rulesText).toBeNull();

    prisma.v1Match.findFirst.mockResolvedValue(row);
    expect((await service.detail(null, 'match-1')).rulesText).toBeNull();
  });

  it('detail: physical matches default to isOnline=false and explicitly online matches expose true', async () => {
    const physical = matchRow({
      isOnline: false,
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [],
      hostUser: { id: host.id, profile: null, reputationSummary: null },
    });
    prisma.v1Match.findFirst.mockResolvedValue(physical);

    expect((await service.detail(null, 'match-1') as Record<string, unknown>).isOnline).toBe(false);

    prisma.v1Match.findFirst.mockResolvedValue({ ...physical, isOnline: true });
    expect((await service.detail(null, 'match-1') as Record<string, unknown>).isOnline).toBe(true);
  });

  it('edit: costNote를 폼에 포함해 반환한다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ costNote: '5,000원/1인' }));

    const result = await service.edit(host, 'match-1');

    expect(result.form.costNote).toBe('5,000원/1인');
  });

  it('create: costNote를 그대로 저장한다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Match.create.mockResolvedValue(matchRow({ costNote: '10,000원/1인' }));
    prisma.v1MatchParticipant.create.mockResolvedValue({ id: 'participant-1' });

    await service.create(host, {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '테스트 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 10,
      manualPlaceName: '강남역',
      costNote: '10,000원/1인',
    });

    expect(prisma.v1Match.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ costNote: '10,000원/1인' }) }),
    );
  });

  it('create: 고른 장소 스냅샷(좌표·provider·id)을 그대로 저장한다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Match.create.mockResolvedValue(matchRow());
    prisma.v1MatchParticipant.create.mockResolvedValue({ id: 'participant-1' });

    await service.create(host, {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '테스트 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 10,
      manualPlaceName: '망원 풋살장',
      addressText: '서울 마포구 월드컵로 1',
      placeLatitude: 37.55,
      placeLongitude: 126.9,
      placeProvider: 'kakao',
      placeProviderId: '777',
    });

    expect(prisma.v1Match.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          placeName: '망원 풋살장',
          placeAddress: '서울 마포구 월드컵로 1',
          placeLatitude: 37.55,
          placeLongitude: 126.9,
          placeProvider: 'kakao',
          placeProviderId: '777',
        }),
      }),
    );
  });

  it('create: 핀 정보가 일부만 오면 400 PLACE_SNAPSHOT_INCOMPLETE 이고 저장하지 않는다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });

    await expect(
      service.create(host, {
        sportId: 'sport-1',
        regionId: 'region-1',
        title: '테스트 매치',
        startsAt: FUTURE.toISOString(),
        capacity: 10,
        manualPlaceName: '망원 풋살장',
        placeLatitude: 37.55,
        placeLongitude: 126.9,
      }),
    ).rejects.toMatchObject({ response: { code: 'PLACE_SNAPSHOT_INCOMPLETE' } });
    expect(prisma.v1Match.create).not.toHaveBeenCalled();
  });

  it('update: 이름만 보내면 옛 핀(좌표·provider·id)을 null 로 지운다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    const current = matchRow({
      status: 'recruiting',
      startAt: FUTURE,
      placeName: '망원 풋살장',
      placeLatitude: 37.55,
      placeLongitude: 126.9,
      placeProvider: 'kakao',
      placeProviderId: '777',
    });
    prisma.v1Match.findFirst.mockResolvedValue(current);
    prisma.v1Match.update.mockResolvedValue(current);
    prisma.v1MatchParticipant.findMany.mockResolvedValue([]);
    prisma.v1MatchApplication.findMany.mockResolvedValue([]);

    await service.update(host, 'match-1', {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '테스트 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 10,
      manualPlaceName: '동네 운동장',
      version: current.updatedAt.toISOString(),
    });

    expect(prisma.v1Match.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          placeName: '동네 운동장',
          placeLatitude: null,
          placeLongitude: null,
          placeProvider: null,
          placeProviderId: null,
        }),
      }),
    );
  });

  it('create: costNote 미입력 시 null로 저장한다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Match.create.mockResolvedValue(matchRow());
    prisma.v1MatchParticipant.create.mockResolvedValue({ id: 'participant-1' });

    await service.create(host, {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '테스트 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 10,
      manualPlaceName: '강남역',
    });

    expect(prisma.v1Match.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ costNote: null }) }),
    );
  });

  it('create: hostParticipates=false면 호스트 참가자를 만들지 않는다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Match.create.mockResolvedValue(matchRow());

    const result = await service.create(host, {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '용병 모집 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 10,
      hostParticipates: false,
      manualPlaceName: '강남 풋살장',
    });

    expect(prisma.v1MatchParticipant.create).not.toHaveBeenCalled();
    expect(result.hostParticipantId).toBeUndefined();
  });

  it('create: hostParticipates를 생략하면 기존처럼 호스트 참가자를 만든다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Match.create.mockResolvedValue(matchRow());
    prisma.v1MatchParticipant.create.mockResolvedValue({ id: 'host-participant' });

    const result = await service.create(host, {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '함께 뛰는 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 10,
      manualPlaceName: '강남 풋살장',
    });

    expect(prisma.v1MatchParticipant.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: host.id, role: 'host', status: 'active' }),
    }));
    expect(result.hostParticipantId).toBe('host-participant');
  });

  it('create: 주최자가 참가하는데 정원이 1명이면 400 VALIDATION_FAILED', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });

    await expect(service.create(host, {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '테스트 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 1,
      manualPlaceName: '강남역',
    })).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED', details: { field: 'capacity' } },
    });
    expect(prisma.v1Match.create).not.toHaveBeenCalled();
  });

  it('create: 주최자가 참가하지 않으면 정원 1명도 허용한다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    prisma.v1Match.create.mockResolvedValue(matchRow({ maxParticipants: 1 }));

    const result = await service.create(host, {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '용병 1명 모집',
      startsAt: FUTURE.toISOString(),
      capacity: 1,
      hostParticipates: false,
      manualPlaceName: '강남역',
    });

    expect(prisma.v1MatchParticipant.create).not.toHaveBeenCalled();
    expect(result.hostParticipantId).toBeUndefined();
  });

  it('update: hostParticipates=false면 활성 호스트를 취소하고 정원 계산에서도 제외한다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    const current = matchRow({ status: 'recruiting', startAt: FUTURE });
    prisma.v1Match.findFirst.mockResolvedValue(current);
    prisma.v1MatchParticipant.count
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(1);
    prisma.v1Match.update.mockResolvedValue(matchRow({ maxParticipants: 2 }));

    await service.update(host, 'match-1', {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '용병만 모집하는 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 2,
      hostParticipates: false,
      manualPlaceName: current.placeName,
      version: current.updatedAt.toISOString(),
    });

    expect(prisma.v1MatchParticipant.upsert).not.toHaveBeenCalled();
    expect(prisma.v1MatchParticipant.updateMany).toHaveBeenCalledWith({
      where: { matchId: 'match-1', userId: host.id, role: 'host', status: 'active' },
      data: { status: 'cancelled', cancelledAt: expect.any(Date) },
    });
    expect(prisma.v1Match.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ maxParticipants: 2 }),
    }));
  });

  it('update: 주최자가 참가하는데 정원이 1명이면 400 VALIDATION_FAILED', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    const current = matchRow({ status: 'recruiting', startAt: FUTURE });
    prisma.v1Match.findFirst.mockResolvedValue(current);

    await expect(service.update(host, 'match-1', {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '테스트 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 1,
      hostParticipates: true,
      manualPlaceName: '강남역',
      version: current.updatedAt.toISOString(),
    })).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED', details: { field: 'capacity' } },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  it('myMatches: 완료 경기의 불참 상태를 viewer.participantStatus로 내려준다', async () => {
    prisma.v1Match.findMany.mockResolvedValue([
      matchRow({
        status: 'completed',
        startAt: PAST,
        sport: { id: 'sport-1', name: '풋살' },
        region: null,
        participants: [{
          id: 'guest-participant',
          userId: otherUser.id,
          role: 'participant',
          status: 'no_show',
          applicationId: 'application-1',
        }],
        applications: [{
          id: 'application-1',
          applicantUserId: otherUser.id,
          status: 'approved',
        }],
        hostUser: {
          id: host.id,
          profile: { nickname: '호스트', displayName: null, profileImageUrl: null },
          reputationSummary: { trustState: 'verified' },
        },
      }),
    ]);

    const result = await service.myMatches(otherUser, { mode: 'joined' });

    const findManyArgs = prisma.v1Match.findMany.mock.calls[0][0];
    expect(findManyArgs.where.OR[0].participants.some.status.in).toEqual([
      'active',
      'completed',
      'no_show',
    ]);
    expect(findManyArgs.include.participants.where.OR).toContainEqual({
      userId: otherUser.id,
      status: 'no_show',
    });

    expect(result.items[0]).toMatchObject({
      viewerState: 'participant',
      viewer: {
        state: 'participant',
        participantId: 'guest-participant',
        participantStatus: 'no_show',
      },
    });
  });

  it('detail: 본인의 불참 행을 읽어 viewer 를 불참 참가자로 내려주고 인원에는 넣지 않는다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({
        status: 'completed',
        startAt: PAST,
        sport: { id: 'sport-1', name: '풋살' },
        region: null,
        participants: [{
          id: 'guest-participant',
          userId: otherUser.id,
          role: 'participant',
          status: 'no_show',
          applicationId: 'application-1',
        }],
        applications: [{ id: 'application-1', applicantUserId: otherUser.id, status: 'approved' }],
        hostUser: {
          id: host.id,
          profile: { nickname: '호스트', displayName: null, profileImageUrl: null },
          reputationSummary: { trustState: 'verified' },
        },
      }),
    );

    const result = await service.detail(otherUser, 'match-1');

    expect(prisma.v1Match.findFirst.mock.calls[0][0].include.participants.where.OR).toContainEqual({
      userId: otherUser.id,
      status: 'no_show',
    });
    expect(result).toMatchObject({
      participantCount: 0,
      viewer: { state: 'participant', participantId: 'guest-participant', participantStatus: 'no_show' },
    });
  });

  it('detail: 비로그인 조회는 불참 행을 읽지 않는다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({
      status: 'completed',
      startAt: PAST,
      sport: { id: 'sport-1', name: '풋살' },
      region: null,
      participants: [],
      applications: [],
      hostUser: { id: host.id, profile: { nickname: '호스트', displayName: null, profileImageUrl: null }, reputationSummary: null },
    }));

    await service.detail(null, 'match-1');

    expect(prisma.v1Match.findFirst.mock.calls[0][0].include.participants.where).toEqual({
      status: { in: ['active', 'completed'] },
    });
  });

  it('update: costNote를 갱신한다', async () => {
    prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
    prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-1' });
    const current = matchRow({ costNote: null, status: 'recruiting', startAt: FUTURE });
    prisma.v1Match.findFirst.mockResolvedValue(current);
    prisma.v1Match.update.mockResolvedValue(matchRow({ costNote: '5,000원' }));

    await service.update(host, 'match-1', {
      sportId: 'sport-1',
      regionId: 'region-1',
      title: '테스트 매치',
      startsAt: FUTURE.toISOString(),
      capacity: 10,
      manualPlaceName: '강남역',
      costNote: '5,000원',
      version: current.updatedAt.toISOString(),
    });

    expect(prisma.v1Match.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ costNote: '5,000원' }) }),
    );
  });

  // ─── 모집 마감 / 다시 열기 (2026-09-07 제보 대응) ─────────────────────────

  it('close: 대기 중이던 신청서를 expired로 넘기고 그 신청자에게만 알린다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ status: 'recruiting', startAt: FUTURE }));
    prisma.v1MatchApplication.findMany.mockResolvedValue([
      { applicantUserId: 'applicant-1' },
      { applicantUserId: 'applicant-2' },
    ]);
    prisma.v1MatchApplication.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.close(host, 'match-1', {});

    expect(result).toMatchObject({ status: 'closed', expiredApplications: 2 });
    expect(prisma.v1Match.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'closed' } }),
    );
    expect(prisma.v1MatchApplication.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { matchId: 'match-1', status: 'requested' },
        data: expect.objectContaining({ status: 'expired' }),
      }),
    );
    expect(notifications.emitNotificationToMany).toHaveBeenCalledWith(
      ['applicant-1', 'applicant-2'],
      'match_closed',
      'match-1',
      expect.stringContaining('마감'),
    );
  });

  it('close: 이미 닫힌 매치를 또 닫으면 409 ALREADY_PROCESSED (취소와 달리 상태를 덮지 않는다)', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ status: 'closed' }));

    await expect(service.close(host, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'ALREADY_PROCESSED' },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  it('close: 호스트가 아니면 403 PERMISSION_DENIED', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(matchRow({ hostUserId: host.id }));

    await expect(service.close(otherUser, 'match-1', {})).rejects.toThrow(ForbiddenException);
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  it.each(['cancelled', 'completed'])('reopen: 최초 조회 뒤 %s로 바뀐 매치를 되살리지 않는다', async (status) => {
    prisma.v1Match.findFirst
      .mockResolvedValueOnce(matchRow({ status: 'closed' }))
      .mockResolvedValueOnce(matchRow({ status }));
    prisma.v1Match.update.mockResolvedValue(matchRow());
    await expect(service.reopen(host, 'match-1', {})).rejects.toMatchObject({ response: { code: 'STATE_CONFLICT' } });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  it('reopen: 지난 마감 시각을 지워 다시 모집 상태로 만든다 (안 지우면 눌러도 그대로 마감으로 보인다)', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ status: 'closed', startAt: FUTURE, deadlineAt: PAST }),
    );
    prisma.v1Match.update.mockResolvedValue(
      matchRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: null }),
    );

    const result = await service.reopen(host, 'match-1', {});

    expect(result).toMatchObject({ status: 'recruiting', deadlineAt: null });
    expect(prisma.v1Match.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'recruiting', deadlineAt: null } }),
    );
  });

  it('reopen: 마감 시각이 지나 displayState만 닫힌 recruiting 매치도 되돌린다', async () => {
    // 호스트가 close()를 누른 적이 없어도 화면에는 똑같이 "신청 마감"으로 보인다 —
    // 이 경로를 빼면 다시 열기가 한쪽에서만 듣는다.
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: PAST }),
    );
    prisma.v1Match.update.mockResolvedValue(
      matchRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: null }),
    );

    await service.reopen(host, 'match-1', {});

    // 응답의 deadlineAt 은 mock 이 돌려준 값이라 아무것도 증명하지 못한다 —
    // **무엇을 쓰라고 보냈는지**를 본다.
    expect(prisma.v1Match.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'recruiting', deadlineAt: null } }),
    );
  });

  it('reopen: 새 마감 시각을 주면 그 값으로 갱신한다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ status: 'closed', startAt: FUTURE, deadlineAt: PAST }),
    );
    prisma.v1Match.update.mockResolvedValue(matchRow({ status: 'recruiting' }));
    const nextDeadline = new Date(FUTURE.getTime() - 60 * 60 * 1000);

    await service.reopen(host, 'match-1', { deadlineAt: nextDeadline.toISOString() });

    expect(prisma.v1Match.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'recruiting', deadlineAt: nextDeadline } }),
    );
  });

  it('reopen: 아직 남은 마감 시각은 건드리지 않고, 이미 모집 중이면 409 ALREADY_PROCESSED', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ status: 'recruiting', startAt: FUTURE, deadlineAt: FUTURE }),
    );

    await expect(service.reopen(host, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'ALREADY_PROCESSED' },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  it('reopen: 시작 시각이 지난 매치는 되돌릴 수 없다 (409 STATE_CONFLICT)', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ status: 'closed', startAt: PAST, deadlineAt: PAST }),
    );

    await expect(service.reopen(host, 'match-1', {})).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  it('reopen: 새 마감 시각이 경기 시작 이후면 400 VALIDATION_FAILED', async () => {
    prisma.v1Match.findFirst.mockResolvedValue(
      matchRow({ status: 'closed', startAt: FUTURE, deadlineAt: PAST }),
    );
    const afterStart = new Date(FUTURE.getTime() + 60 * 60 * 1000).toISOString();

    await expect(service.reopen(host, 'match-1', { deadlineAt: afterStart })).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED', details: { field: 'deadlineAt' } },
    });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
  });

  describe('list: 첫 페이지 건수(totalCount·facets)', () => {
    const SPORT_A = '11111111-1111-4111-8111-111111111111';
    const SPORT_B = '22222222-2222-4222-8222-222222222222';
    const todayRange = /"startAt":\{"gte":"[^"]+","lt":"/;
    const wherePassed = (call: number, fn: 'groupBy' | 'count' | 'findMany') => JSON.stringify(prisma.v1Match[fn].mock.calls[call][0].where);

    beforeEach(() => {
      prisma.$queryRaw.mockResolvedValue([]);
    });

    it('모집 중 토글·칩은 정원이 찬 글(id)을 뺀다 — 같은 종목·시간이어도 가득 찬 글은 신청할 수 없다', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'full-match' }]);
      prisma.v1Match.groupBy.mockResolvedValue([]);
      prisma.v1Match.count.mockResolvedValue(0);

      await service.list(null, { recruitingOnly: true, includeFacets: true });

      // 목록·종목 건수·오늘 칩·모집 중 칩 모두 같은 제외 목록을 건다.
      for (const where of [wherePassed(0, 'findMany'), wherePassed(0, 'groupBy'), wherePassed(0, 'count'), wherePassed(1, 'count')]) {
        expect(where).toContain('"id":{"notIn":["full-match"]}');
      }
    });

    it('모집 중 칩은 토글이 꺼져 있어도 정원 찬 글을 빼고 세고, 목록·종목 건수는 빼지 않는다', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'full-match' }]);
      prisma.v1Match.groupBy.mockResolvedValue([]);
      prisma.v1Match.count.mockResolvedValue(0);

      await service.list(null, { includeFacets: true });

      expect(wherePassed(1, 'count')).toContain('"id":{"notIn":["full-match"]}');
      for (const where of [wherePassed(0, 'findMany'), wherePassed(0, 'groupBy'), wherePassed(0, 'count')]) {
        expect(where).not.toContain('notIn');
      }
    });

    it('모집 중 토글을 쓰지 않고 건수도 요청하지 않으면 정원 조회를 하지 않는다', async () => {
      await service.list(null, {});

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('종목 건수는 종목 필터만 뺀 where 로, 전체 건수는 그 합에서 필터된 종목만 골라 센다', async () => {
      prisma.v1Match.groupBy.mockResolvedValue([
        { sportId: SPORT_B, _count: { _all: 2 } },
        { sportId: SPORT_A, _count: { _all: 3 } },
      ]);
      prisma.v1Match.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1);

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
      prisma.v1Match.groupBy.mockResolvedValue([]);
      prisma.v1Match.count.mockResolvedValue(0);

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
      prisma.v1Match.groupBy.mockResolvedValue([]);
      prisma.v1Match.count.mockResolvedValue(0);

      await service.list(null, { today: true, includeFacets: true });

      expect(wherePassed(0, 'findMany')).toMatch(todayRange);
      expect(wherePassed(0, 'groupBy')).toMatch(todayRange);
      expect(wherePassed(1, 'count')).toMatch(todayRange); // 모집 중 칩도 오늘만 센다
    });

    it('커서가 있는 다음 페이지는 건수를 다시 세지 않고 응답에도 싣지 않는다', async () => {
      const next = await service.list(null, { includeFacets: true, cursor: 'open:00000000-0000-4000-8000-000000000000@1700000000000' });

      expect(prisma.v1Match.groupBy).not.toHaveBeenCalled();
      expect(prisma.v1Match.count).not.toHaveBeenCalled();
      expect(next.pageInfo).not.toHaveProperty('totalCount');
      expect(next).not.toHaveProperty('facets');
    });

    it('includeFacets 를 요청하지 않으면 groupBy·count 를 부르지 않고 응답에도 싣지 않는다', async () => {
      const first = await service.list(null, { sportId: SPORT_A });
      const explicitOff = await service.list(null, { includeFacets: false });

      expect(prisma.v1Match.groupBy).not.toHaveBeenCalled();
      expect(prisma.v1Match.count).not.toHaveBeenCalled();
      for (const res of [first, explicitOff]) {
        expect(res.pageInfo).not.toHaveProperty('totalCount');
        expect(res).not.toHaveProperty('facets');
      }
    });

    it.each([
      ['구형 id 단독 커서', 'legacy-id'],
      ['모르는 구간 접두사', 'bogus:00000000-0000-4000-8000-000000000000@1700000000000'],
    ])('%s 는 첫 그룹부터 다시 읽으므로 요청 시 건수를 싣는다', async (_name, cursor) => {
      prisma.v1Match.groupBy.mockResolvedValue([{ sportId: SPORT_A, _count: { _all: 2 } }]);
      prisma.v1Match.count.mockResolvedValue(0);

      const res = await service.list(null, { includeFacets: true, cursor });

      expect(prisma.v1Match.groupBy).toHaveBeenCalledTimes(1);
      expect(res.pageInfo.totalCount).toBe(2);
      expect(res.facets).toBeDefined();
    });

    it('깨진 커서는 첫 페이지로 읽으므로 요청 시 건수를 싣는다', async () => {
      prisma.v1Match.groupBy.mockResolvedValue([{ sportId: SPORT_A, _count: { _all: 2 } }]);
      prisma.v1Match.count.mockResolvedValue(0);

      const res = await service.list(null, { includeFacets: true, cursor: 'upcoming:broken@not-a-time' });

      expect(prisma.v1Match.groupBy).toHaveBeenCalledTimes(1);
      expect(res.pageInfo.totalCount).toBe(2);
      expect(res.facets).toBeDefined();
    });
  });
});

describe('MatchesService — on-hold lifecycle', () => {
  const makeService = (row: ReturnType<typeof matchRow>, count = 1, history = 0) => {
    const db: any = {
      v1Match: { findFirst: jest.fn().mockImplementation(async () => row.deletedAt ? null : row), update: jest.fn().mockImplementation(async ({ data }) => Object.assign(row, data)) },
      v1MatchParticipant: { upsert: jest.fn().mockResolvedValue({ id: 'host-participant' }), count: jest.fn().mockImplementation(async ({ where }) => where.role === 'host' ? (count > 0 ? 1 : 0) : where.role === 'participant' ? Math.max(0, count - 1) : count), findMany: jest.fn().mockResolvedValue(count > 1 ? [{ userId: otherUser.id }] : []) },
      v1MatchApplication: { count: jest.fn().mockResolvedValue(history), findMany: jest.fn().mockResolvedValue([]) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    db.$transaction = async (fn: any) => fn(db);
    const notifications: any = { emitNotificationToMany: jest.fn().mockResolvedValue(undefined) };
    return { service: new MatchesService(db, notifications, {} as ChatService), db };
  };

  it('past match with no confirmed applicants is editable on hold', async () => {
    const { service } = makeService(matchRow({ startAt: PAST }));
    expect(await service.edit(host, 'match-1')).toMatchObject({ editable: true, status: 'on_hold' });
  });

  it('zero participants in a one-person recruitment stays on hold and can be deleted', async () => {
    const { service } = makeService(matchRow({ startAt: PAST, maxParticipants: 1 }), 0);
    expect(await service.edit(host, 'match-1')).toMatchObject({ editable: true, status: 'on_hold' });
    await expect(service.confirmProceed(host, 'match-1')).rejects.toBeInstanceOf(ConflictException);
    expect(await service.remove(host, 'match-1')).toEqual({ matchId: 'match-1', deleted: true });
  });

  it('a nonparticipating host can confirm one active guest below capacity', async () => {
    const { service, db } = makeService(matchRow({ deadlineAt: PAST }), 1);
    db.v1MatchParticipant.count.mockImplementation(async ({ where }: any) => where.role === 'host' ? 0 : 1);
    expect(await service.confirmProceed(host, 'match-1')).toMatchObject({ status: 'scheduled' });
  });

  it('pending applications do not permit proceeding without confirmed participants', async () => {
    const { service } = makeService(matchRow({ startAt: PAST }), 1, 3);
    await expect(service.confirmProceed(host, 'match-1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('under-capacity match stays on hold until the host confirms', async () => {
    const { service } = makeService(matchRow({ startAt: PAST, endAt: FUTURE }), 3);
    expect(await service.edit(host, 'match-1')).toMatchObject({ status: 'on_hold' });
    expect(await service.confirmProceed(host, 'match-1')).toMatchObject({ status: 'in_progress' });
    expect(await service.edit(host, 'match-1')).toMatchObject({ status: 'in_progress', editable: false });
  });

  it('returns to on hold when the last confirmed guest leaves after the host confirms', async () => {
    const row = matchRow({ startAt: PAST, endAt: FUTURE, proceedConfirmedAt: new Date() });
    const { service, db } = makeService(row, 2);
    expect(await service.edit(host, 'match-1')).toMatchObject({ status: 'in_progress' });
    db.v1MatchParticipant.count.mockImplementation(async ({ where }: any) => where.role === 'host' ? 1 : where.role === 'participant' ? 0 : 1);
    expect(await service.edit(host, 'match-1')).toMatchObject({ status: 'on_hold', editable: true });
  });

  it('rejects cancellation after a confirmed match has begun', async () => {
    const { service, db } = makeService(matchRow({ startAt: PAST, endAt: FUTURE, proceedConfirmedAt: new Date() }), 3);
    await expect(service.cancel(host, 'match-1', {})).rejects.toMatchObject({ response: { code: 'STATE_CONFLICT' } });
    expect(db.v1Match.update).not.toHaveBeenCalled();
  });

  it('confirmation before kickoff is scheduled, not in progress', async () => {
    const { service } = makeService(matchRow({ deadlineAt: PAST }), 3);
    expect(await service.confirmProceed(host, 'match-1')).toMatchObject({ status: 'scheduled' });
  });

  it('fully confirmed match follows normal kickoff and cannot be edited', async () => {
    const { service } = makeService(matchRow({ startAt: PAST, endAt: FUTURE }), 6);
    expect(await service.edit(host, 'match-1')).toMatchObject({ status: 'in_progress', editable: false });
  });

  it('non-host cannot confirm or delete', async () => {
    const { service } = makeService(matchRow({ startAt: PAST, endAt: FUTURE }), 3);
    await expect(service.confirmProceed(otherUser, 'match-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(otherUser, 'match-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('past match with no application history can be deleted', async () => {
    const { service } = makeService(matchRow({ startAt: PAST }));
    expect(await service.remove(host, 'match-1')).toEqual({ matchId: 'match-1', deleted: true });
    await expect(service.edit(host, 'match-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rescheduling clears the proceed decision and requires existing participants to reapply', async () => {
    const row = matchRow({ proceedConfirmedAt: new Date() });
    const { service, db } = makeService(row, 3);
    const active = new Set([otherUser.id, 'participant-2']);
    db.v1Sport = { findFirst: jest.fn().mockResolvedValue({ id: 'sport-1' }) };
    db.v1Region = { findFirst: jest.fn().mockResolvedValue({ id: 'region-1' }) };
    db.v1MatchParticipant.findMany.mockImplementation(async () => [...active].map(userId => ({ userId })));
    db.v1MatchParticipant.updateMany = jest.fn().mockImplementation(async () => { const count = active.size; active.clear(); return { count }; });
    const applications = [{ status: 'approved' }, { status: 'requested' }];
    db.v1MatchApplication.updateMany = jest.fn().mockImplementation(async ({ where, data }) => {
      let count = 0;
      for (const application of applications) if (application.status === where.status) { application.status = data.status; count++; }
      return { count };
    });
    let saved = row;
    db.v1Match.update.mockImplementation(async ({ data }: { data: Partial<typeof row> }) => { saved = { ...saved, ...data }; return saved; });
    const result = await service.update(host, 'match-1', {
      sportId: 'sport-1', regionId: 'region-1', title: row.title, manualPlaceName: '새 구장', capacity: 6,
      startsAt: new Date(FUTURE.getTime() + 86400000).toISOString(), version: row.updatedAt.toISOString(),
    });
    expect(result.status).toBe('recruiting');
    expect(saved.proceedConfirmedAt).toBeNull();
    expect(active.size).toBe(0);
    expect(applications.map(a => a.status)).toEqual(['withdrawn', 'expired']);
  });

  it('editing only the description preserves a closed match and its proceed decision', async () => {
    const confirmedAt = new Date();
    const row = matchRow({ status: 'closed', proceedConfirmedAt: confirmedAt, deadlineAt: PAST });
    const { service, db } = makeService(row, 3);
    db.v1Sport = { findFirst: jest.fn().mockResolvedValue({ id: 'sport-1' }) };
    db.v1Region = { findFirst: jest.fn().mockResolvedValue({ id: 'region-1' }) };
    const result = await service.update(host, 'match-1', {
      sportId: 'sport-1', regionId: 'region-1', title: row.title, description: '설명 수정', manualPlaceName: row.placeName,
      capacity: row.maxParticipants, startsAt: row.startAt.toISOString(), deadlineAt: PAST.toISOString(),
      version: row.updatedAt.toISOString(),
    });
    expect(result.status).toBe('closed');
    expect(row.proceedConfirmedAt).toEqual(confirmedAt);
    expect(await service.edit(host, 'match-1')).toMatchObject({ status: 'scheduled' });
  });

  it('withdrawn application history still prevents deletion', async () => {
    const { service } = makeService(matchRow({ startAt: PAST }), 1, 1);
    await expect(service.remove(host, 'match-1')).rejects.toBeInstanceOf(ConflictException);
  });
});
