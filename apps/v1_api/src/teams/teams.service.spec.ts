/**
 * teams.service.spec.ts
 *
 * Service-layer contract tests for TeamsService.
 * Each test asserts observable behaviour: correct HTTP error status/code,
 * right state transition, idempotent no-op, or computed guard logic.
 * No test asserts only that a mock returned what we told it to return.
 */
import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { ChatService } from '../chat/chat.service';
import { ShareCardOverlay } from '../chat/share-cards/share-card.overlay';
import { ShareCardResolver } from '../chat/share-cards/share-card.resolve';
import { NotificationsService } from '../notifications/notifications.service';
import { WebPushService } from '../notifications/web-push.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TeamsService } from './teams.service';

// ─── Shared fixtures ─────────────────────────────────────────────────────────

const owner = {
  id: 'owner-user',
  email: 'owner@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const manager = {
  id: 'manager-user',
  email: 'manager@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const member = {
  id: 'member-user',
  email: 'member@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const suspended = {
  id: 'suspended-user',
  email: 'suspended@teameet.v1',
  accountStatus: 'suspended' as const,
  onboardingStatus: 'completed' as const,
};

function teamRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'team-1',
    name: '테스트팀',
    status: 'active',
    joinPolicy: 'approval_required',
    memberCount: 5,
    managerCount: 1,
    membersVisible: true,
    recordsVisible: true,
    ownerUserId: owner.id,
    createdAt: new Date('2026-05-01T00:00:00.000Z'),
    updatedAt: new Date('2026-06-01T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function membershipRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'mem-1',
    teamId: 'team-1',
    userId: owner.id,
    role: 'owner' as const,
    status: 'active' as const,
    joinedAt: new Date('2026-01-01'),
    leftAt: null,
    removedByUserId: null,
    team: teamRow(),
    ...overrides,
  };
}

function applicationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'app-1',
    teamId: 'team-1',
    applicantUserId: member.id,
    status: 'requested',
    message: null,
    createdAt: new Date('2026-06-01'),
    reviewedByUserId: null,
    reviewedAt: null,
    withdrawnAt: null,
    team: teamRow(),
    ...overrides,
  };
}

// ─── Invitation fixtures ──────────────────────────────────────────────────────

const invitee = {
  id: 'invitee-user',
  email: 'invitee@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

function invitationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inv-1',
    teamId: 'team-1',
    invitedUserId: invitee.id,
    invitedByUserId: manager.id,
    status: 'pending' as const,
    message: null,
    createdAt: new Date('2026-06-01'),
    updatedAt: new Date('2026-06-10T09:00:00Z'),
    respondedAt: null,
    team: { id: 'team-1', name: '테스트팀', status: 'active', memberCount: 5 },
    invitedUser: { profile: { nickname: '초대받은이', displayName: null } },
    ...overrides,
  };
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('TeamsService', () => {
  let service: TeamsService;
  let prisma: {
    v1Team: { findFirst: jest.Mock; findMany: jest.Mock; count: jest.Mock; groupBy: jest.Mock; update: jest.Mock; create: jest.Mock; updateMany: jest.Mock; findUniqueOrThrow: jest.Mock };
    v1TeamProfile: { upsert: jest.Mock };
    v1TeamRecruitment: { updateMany: jest.Mock };
    v1TeamContactBlock: { findMany: jest.Mock };
    v1TeamMatch: { findFirst: jest.Mock };
    v1TeamMembership: { findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock; create: jest.Mock; upsert: jest.Mock; findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; updateMany: jest.Mock; count: jest.Mock };
    v1TeamJoinApplication: { findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock; create: jest.Mock; count: jest.Mock };
    v1TeamInvitation: { findUnique: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock; updateMany: jest.Mock; findUniqueOrThrow: jest.Mock };
    v1User: { findUnique: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock; createMany: jest.Mock; findMany: jest.Mock };
    // 팀 이탈 시 대회 명단도 함께 정리한다(roster-cleanup).
    v1TournamentPlayer: { findMany: jest.Mock; updateMany: jest.Mock };
    // 멤버십이 바뀌면 팀원 기준(폴백) 리그 명단 재계산 이벤트를 남긴다.
    $executeRaw: jest.Mock;
    // 팀 이탈 시 앞으로의 일정 참석·대기를 비운다.
    v1ScheduleAttendance: { findMany: jest.Mock };
    v1Sport: { findFirst: jest.Mock };
    v1Region: { findFirst: jest.Mock };
    v1ChatRoom: { findUnique: jest.Mock; update: jest.Mock; updateMany: jest.Mock; create: jest.Mock; upsert: jest.Mock };
    v1ChatRoomParticipant: { findUnique: jest.Mock; findMany: jest.Mock; update: jest.Mock; updateMany: jest.Mock; create: jest.Mock; upsert: jest.Mock };
    v1ChatMessage: { create: jest.Mock };
    v1Notification: { updateMany: jest.Mock };
    v1PostEventReview: { findMany: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };
  let realtime: { emitToUser: jest.Mock };
  let notifications: {
    emitNotification: jest.Mock;
    emitNotificationToMany: jest.Mock;
    emitToManyDeferred: jest.Mock;
    markTeamInvitationHandled: jest.Mock;
    markTeamInvitationCancelled: jest.Mock;
    refreshTeamJoinApplicationsLine: jest.Mock;
    recordTeamInvitationAccepted: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      v1Team: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(1), groupBy: jest.fn().mockResolvedValue([{ sportId: 'sport-1', _count: { _all: 1 } }]), update: jest.fn(), create: jest.fn(), updateMany: jest.fn(), findUniqueOrThrow: jest.fn() },
      v1TeamProfile: { upsert: jest.fn() },
      v1TeamRecruitment: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TeamContactBlock: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(null) },
      v1TeamMembership: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        create: jest.fn(),
        upsert: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn().mockResolvedValue(1),
      },
      v1TeamJoinApplication: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
      },
      v1TeamInvitation: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
      v1User: { findUnique: jest.fn() },
      v1StatusChangeLog: { create: jest.fn(), createMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentPlayer: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      v1ScheduleAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      v1Sport: { findFirst: jest.fn() },
      v1Region: { findFirst: jest.fn() },
      v1ChatRoom: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn(), upsert: jest.fn() },
      v1ChatRoomParticipant: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), update: jest.fn(), updateMany: jest.fn(), create: jest.fn(), upsert: jest.fn() },
      v1ChatMessage: { create: jest.fn() },
      v1Notification: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
    };

    // Default: $transaction executes the callback with prisma itself as tx
    (prisma.$transaction as jest.Mock).mockImplementation(
      (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
    );
    prisma.$queryRaw.mockResolvedValue([]);
    // 새 팀원을 넣기 직전의 정원 재확인 — 기본은 자리가 있는 팀.
    prisma.v1Team.findUniqueOrThrow.mockResolvedValue(teamRow());
    prisma.v1ChatRoom.upsert.mockResolvedValue({ id: 'room-1' });
    prisma.v1ChatRoomParticipant.upsert.mockResolvedValue({ id: 'participant-1' });
    prisma.v1ChatRoomParticipant.updateMany.mockResolvedValue({ count: 1 });
    prisma.v1ChatMessage.create.mockImplementation(async ({ data }: { data: { body: string; sentAt: Date } }) => ({
      id: 'system-line-1',
      body: data.body,
      sentAt: data.sentAt,
    }));
    realtime = { emitToUser: jest.fn() };
    prisma.v1User.findUnique.mockResolvedValue({
      phone: '01012345678',
      profile: { realName: '새 멤버 실명', gender: 'male', displayName: '새 멤버', nickname: '새멤버' },
    });

    notifications = {
      emitNotification: jest.fn().mockResolvedValue(undefined),
      emitNotificationToMany: jest.fn().mockResolvedValue(undefined),
      emitToManyDeferred: jest.fn(),
      markTeamInvitationHandled: jest.fn().mockResolvedValue(undefined),
      markTeamInvitationCancelled: jest.fn().mockResolvedValue(undefined),
      refreshTeamJoinApplicationsLine: jest.fn().mockResolvedValue(undefined),
      recordTeamInvitationAccepted: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeamsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        // 입장·퇴장 줄은 실제 ChatService 가 저장·전달한다 — 실시간 게이트웨이만 바꿔 끼운다.
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: RealtimeGateway, useValue: realtime },
        { provide: WebPushService, useValue: { sendToUser: jest.fn() } },
        { provide: getLoggerToken(ChatService.name), useValue: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } },
      ],
    }).compile();

    service = module.get(TeamsService);
  });

  /**
   * 팀 채팅 방 두 개(room-1 = team-1, room-2 = 다른 팀)와 참여자 행. 입장·퇴장 줄의 전달 대상 조회는
   * chatRoomId·status·userId.not 만 흉내 낸다(조건이 빠지면 Prisma 처럼 그 조건을 걸지 않는다).
   */
  function seedTeamChatRooms(participants: Array<{ chatRoomId: string; userId: string; status: 'active' | 'left' }>) {
    const rooms = [
      { id: 'room-1', teamId: 'team-1' },
      { id: 'room-2', teamId: 'team-2' },
    ].map((room) => ({ ...room, matchId: null, teamMatchId: null, teamMatch: null, teamContactId: null, teamContact: null }));
    prisma.v1ChatRoom.findUnique.mockImplementation(async ({ where }: { where: { id?: string; teamId?: string } }) =>
      rooms.find((room) => (where.id !== undefined ? room.id === where.id : room.teamId === where.teamId)) ?? null,
    );
    prisma.v1ChatRoomParticipant.findMany.mockImplementation(
      async ({ where }: { where: { chatRoomId?: string; status?: string; userId?: { not?: string } } }) =>
        participants
          .filter((row) => where.chatRoomId === undefined || row.chatRoomId === where.chatRoomId)
          .filter((row) => where.status === undefined || row.status === where.status)
          .filter((row) => where.userId?.not === undefined || row.userId !== where.userId.not)
          .map(({ userId }) => ({ userId })),
    );
  }

  function chatMessageEmits() {
    return realtime.emitToUser.mock.calls.filter((call: unknown[]) => call[1] === 'chat:message');
  }

  afterEach(() => jest.clearAllMocks());

  it('create blocks an incomplete creator profile in the service layer', async () => {
    prisma.v1User.findUnique.mockResolvedValueOnce({
      phone: null,
      profile: { realName: null, gender: 'male' },
    });

    await expect(
      service.create(owner, {
        sportId: 'sport-1',
        regionId: 'region-seoul',
        name: '생성되면 안 되는 팀',
        joinPolicy: 'approval_required',
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: 'PROFILE_COMPLETION_REQUIRED',
        details: { missingFields: ['realName', 'phone'] },
      },
    });
    expect(prisma.v1Team.create).not.toHaveBeenCalled();
  });

  describe('team region validation', () => {
    it('create allows a city-level region for city-wide teams', async () => {
      prisma.v1Sport.findFirst.mockResolvedValueOnce({ id: 'sport-1' });
      prisma.v1Region.findFirst.mockResolvedValueOnce({ id: 'region-seoul' });
      prisma.v1Team.create.mockResolvedValueOnce(teamRow({ id: 'team-city', regionId: 'region-seoul' }));
      prisma.v1TeamMembership.create.mockResolvedValueOnce(membershipRow({ id: 'mem-city', teamId: 'team-city' }));
      prisma.v1StatusChangeLog.createMany.mockResolvedValueOnce({ count: 2 });

      await expect(
        service.create(owner, {
          sportId: 'sport-1',
          regionId: 'region-seoul',
          name: '서울 전체 팀',
          logoUrl: '/images/team-logos/team-logo-04.jpg',
          joinPolicy: 'approval_required',
        }),
      ).resolves.toMatchObject({
        teamId: 'team-city',
        membershipId: 'mem-city',
      });

      expect(prisma.v1Region.findFirst).toHaveBeenCalledWith({
        where: { id: 'region-seoul', isActive: true, level: { in: [1, 2] } },
        select: { id: true },
      });
      expect(prisma.v1Team.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            membersVisible: true,
            regionId: 'region-seoul',
            profile: {
              create: expect.objectContaining({
                logoUrl: '/images/team-logos/team-logo-04.jpg',
              }),
            },
          }),
        }),
      );
    });

    it('update allows a city-level region for city-wide teams', async () => {
      const updatedAt = new Date('2026-06-01T00:00:00.000Z');
      const nextUpdatedAt = new Date('2026-06-02T00:00:00.000Z');
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ updatedAt, membersVisible: true }),
        memberships: [membershipRow({ role: 'owner', userId: owner.id })],
      });
      prisma.v1Sport.findFirst.mockResolvedValueOnce({ id: 'sport-1' });
      prisma.v1Region.findFirst.mockResolvedValueOnce({ id: 'region-seoul' });
      prisma.v1Team.update.mockResolvedValueOnce({
        ...teamRow({ id: 'team-1', updatedAt: nextUpdatedAt, membersVisible: true }),
      });
      prisma.v1TeamProfile.upsert.mockResolvedValueOnce({ teamId: 'team-1' });

      await expect(
        service.update(owner, 'team-1', {
          version: updatedAt.toISOString(),
          sportId: 'sport-1',
          regionId: 'region-seoul',
          name: '서울 전체 팀',
          logoUrl: '/images/team-logos/team-logo-07.jpg',
          coverImageUrl: null,
          introduction: null,
          activityAreaText: null,
          activityDays: [],
          activityFrequency: null,
          activityTimeSlots: [],
          activityTypes: [],
          activityMemo: null,
          skillLevelText: null,
          minLevelCode: null,
          maxLevelCode: null,
          genderRule: null,
          joinPolicy: 'approval_required',
          memberGoalCount: null,
          membersVisibilityEnabled: true,
        }),
      ).resolves.toMatchObject({
        teamId: 'team-1',
        version: nextUpdatedAt.toISOString(),
        membersVisibilityEnabled: true,
      });

      expect(prisma.v1Region.findFirst).toHaveBeenCalledWith({
        where: { id: 'region-seoul', isActive: true, level: { in: [1, 2] } },
        select: { id: true },
      });
      expect(prisma.v1Team.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            regionId: 'region-seoul',
          }),
        }),
      );
      expect(prisma.v1TeamProfile.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { teamId: 'team-1' },
          update: expect.objectContaining({
            logoUrl: '/images/team-logos/team-logo-07.jpg',
          }),
          create: expect.objectContaining({
            logoUrl: '/images/team-logos/team-logo-07.jpg',
          }),
        }),
      );
    });
  });

  describe('기록 공개(recordsVisibilityEnabled)', () => {
    const updatePayload = (extra: Record<string, unknown>) => ({
      version: new Date('2026-06-01T00:00:00.000Z').toISOString(),
      sportId: 'sport-1',
      regionId: 'region-seoul',
      name: '테스트팀',
      logoUrl: null,
      coverImageUrl: null,
      introduction: null,
      activityAreaText: null,
      activityDays: [],
      activityFrequency: null,
      activityTimeSlots: [],
      activityTypes: [],
      activityMemo: null,
      skillLevelText: null,
      minLevelCode: null,
      maxLevelCode: null,
      genderRule: null,
      joinPolicy: 'approval_required' as const,
      memberGoalCount: null,
      ...extra,
    });
    const arrangeUpdate = (recordsVisible: boolean) => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ updatedAt: new Date('2026-06-01T00:00:00.000Z'), recordsVisible }),
        memberships: [membershipRow({ role: 'owner', userId: owner.id })],
      });
      prisma.v1Sport.findFirst.mockResolvedValueOnce({ id: 'sport-1' });
      prisma.v1Region.findFirst.mockResolvedValueOnce({ id: 'region-seoul' });
      prisma.v1Team.update.mockResolvedValueOnce({ ...teamRow({ updatedAt: new Date('2026-06-02T00:00:00.000Z'), recordsVisible: !recordsVisible }) });
      prisma.v1TeamProfile.upsert.mockResolvedValueOnce({ teamId: 'team-1' });
    };

    it('홈구장: 장소 칸을 안 보낸 저장은 건드리지 않고, 이름이 null 이면 비운다', async () => {
      const savedProfile = async (extra: Record<string, unknown>) => {
        arrangeUpdate(true);
        await service.update(owner, 'team-1', updatePayload(extra));
        return prisma.v1TeamProfile.upsert.mock.calls.at(-1)![0].update;
      };

      expect(await savedProfile({})).not.toHaveProperty('placeName');
      expect(await savedProfile({ placeName: null })).toMatchObject({ placeName: null, placeLatitude: null });
      expect(await savedProfile({ placeName: ' 동네 운동장 ' })).toMatchObject({ placeName: '동네 운동장', placeProvider: null });
    });

    it('끄면 recordsVisible=false로 저장하고 변경 이력을 남긴다', async () => {
      arrangeUpdate(true);
      prisma.v1Team.update.mockReset();
      prisma.v1Team.update.mockResolvedValueOnce({ ...teamRow({ updatedAt: new Date('2026-06-02T00:00:00.000Z'), recordsVisible: false }) });

      const result = await service.update(owner, 'team-1', updatePayload({ recordsVisibilityEnabled: false }));

      expect(result.recordsVisibilityEnabled).toBe(false);
      expect(prisma.v1Team.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ recordsVisible: false }) }),
      );
      expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          targetType: 'team',
          targetId: 'team-1',
          fromStatus: 'records_visible',
          toStatus: 'records_hidden',
          reason: 'records_visibility_changed_by_owner',
        }),
      });
    });

    it('필드를 보내지 않으면 지금 값을 그대로 두고 이력도 남기지 않는다', async () => {
      arrangeUpdate(false);
      prisma.v1Team.update.mockReset();
      prisma.v1Team.update.mockResolvedValueOnce({ ...teamRow({ updatedAt: new Date('2026-06-02T00:00:00.000Z'), recordsVisible: false }) });
      prisma.v1StatusChangeLog.create.mockClear();

      await service.update(owner, 'team-1', updatePayload({}));

      expect(prisma.v1Team.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ recordsVisible: false }) }),
      );
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    });
  });

  describe('팀 이름 중복 (H2)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
    // 같은 종목·지역·다른 지역·다른 종목·해체된 팀을 함께 둔 작은 표 — where 조건대로 거른다.
    const existing = [
      { id: 'team-a', sportId: 'sport-1', regionId: 'region-mapo', name: ' FC 서울 ', status: 'active', deletedAt: null },
      { id: 'team-b', sportId: 'sport-1', regionId: 'region-gangnam', name: 'FC 강남', status: 'active', deletedAt: null },
      { id: 'team-c', sportId: 'sport-2', regionId: 'region-mapo', name: 'FC 마포', status: 'active', deletedAt: null },
      // 해체 시각이 없는 옛 보관 행(운영팀 보관).
      { id: 'team-d', sportId: 'sport-1', regionId: 'region-mapo', name: 'FC 해체', status: 'archived', deletedAt: null },
      // 규칙 전부터 있던 중복 — team-a 와 같은 이름.
      { id: 'team-e', sportId: 'sport-1', regionId: 'region-mapo', name: 'fc 서울', status: 'active', deletedAt: null },
      // 팀장이 해체한 팀: 복구 기간 안 / 지남, 운영팀이 보관한 팀(H3).
      { id: 'team-f', sportId: 'sport-1', regionId: 'region-mapo', name: 'FC 방금 해체', status: 'archived', deletedAt: daysAgo(29) },
      { id: 'team-g', sportId: 'sport-1', regionId: 'region-mapo', name: 'FC 오래 해체', status: 'archived', deletedAt: daysAgo(31) },
      { id: 'team-h', sportId: 'sport-1', regionId: 'region-mapo', name: 'FC 운영 보관', status: 'archived', deletedAt: daysAgo(1) },
      // 가운데 공백 두 칸.
      { id: 'team-i', sportId: 'sport-1', regionId: 'region-mapo', name: 'FC  성수', status: 'active', deletedAt: null },
    ];
    const archivedByActor: Record<string, 'user' | 'admin'> = { 'team-f': 'user', 'team-g': 'user', 'team-h': 'admin' };
    type StatusClause = { status: string | { not: string }; deletedAt?: null };
    type Where = { sportId: string; regionId: string; OR: StatusClause[]; id?: { not: string } };
    const matchesStatus = (team: (typeof existing)[number], clause: StatusClause) =>
      (typeof clause.status === 'string' ? team.status === clause.status : team.status !== clause.status.not) &&
      (clause.deletedAt === undefined || team.deletedAt === clause.deletedAt);

    beforeEach(() => {
      prisma.v1Team.findMany.mockImplementation(({ where }: { where: Where }) =>
        Promise.resolve(
          existing.filter((team) =>
            team.sportId === where.sportId &&
            team.regionId === where.regionId &&
            where.OR.some((clause) => matchesStatus(team, clause)) &&
            (!where.id || team.id !== where.id.not),
          ),
        ),
      );
      prisma.v1StatusChangeLog.findMany.mockImplementation(({ where }: { where: { targetId: { in: string[] } } }) =>
        Promise.resolve(
          where.targetId.in.flatMap((targetId) => (archivedByActor[targetId] ? [{ targetId, actorType: archivedByActor[targetId] }] : [])),
        ),
      );
      prisma.v1Sport.findFirst.mockResolvedValue({ id: 'sport-1' });
      prisma.v1Region.findFirst.mockResolvedValue({ id: 'region-mapo' });
      prisma.v1User.findUnique.mockResolvedValue({ phone: '01012345678', profile: { realName: '팀장', gender: 'male' } });
      prisma.v1Team.create.mockResolvedValue(teamRow({ id: 'team-new' }));
      prisma.v1TeamMembership.create.mockResolvedValue(membershipRow({ id: 'mem-new', teamId: 'team-new' }));
      prisma.v1StatusChangeLog.createMany.mockResolvedValue({ count: 2 });
    });

    const createAs = (sportId: string, regionId: string, name: string) =>
      service.create(owner, { sportId, regionId, name, joinPolicy: 'approval_required' });

    it('같은 종목·지역에서 앞뒤 공백·대소문자만 다른 이름은 409 TEAM_NAME_TAKEN(해요체 안내)이고 팀을 만들지 않는다', async () => {
      await expect(createAs('sport-1', 'region-mapo', 'fc 서울  ')).rejects.toMatchObject({
        status: 409,
        response: { code: 'TEAM_NAME_TAKEN', message: '같은 종목·지역에 같은 이름의 팀이 있어요. 다른 이름을 써 주세요.' },
      });
      expect(prisma.v1Team.create).not.toHaveBeenCalled();
    });

    it('공백 개수·전각 영문·조합형 한글만 다른 이름도 같은 이름으로 막고, 공백을 아예 뺀 이름은 다른 이름이다', async () => {
      const decomposed = 'FC 성수'.normalize('NFD');
      expect(decomposed).not.toBe('FC 성수');
      for (const name of ['fc 성수', 'ＦＣ 성수', decomposed, 'FC\u3000성수']) {
        await expect(createAs('sport-1', 'region-mapo', name)).rejects.toMatchObject({ status: 409, response: { code: 'TEAM_NAME_TAKEN' } });
      }
      await expect(service.nameAvailability(owner, { name: 'ＦＣ 성수', sportId: 'sport-1', regionId: 'region-mapo' })).resolves.toEqual({ available: false });
      expect(prisma.v1Team.create).not.toHaveBeenCalled();

      await expect(createAs('sport-1', 'region-mapo', 'FC성수')).resolves.toMatchObject({ teamId: 'team-new' });
    });

    it('다른 지역·다른 종목의 같은 이름과, 복구 기간이 지났거나 운영팀이 보관한 팀의 이름은 막지 않는다', async () => {
      await expect(createAs('sport-1', 'region-mapo', 'FC 강남')).resolves.toMatchObject({ teamId: 'team-new' });
      await expect(createAs('sport-1', 'region-mapo', 'FC 마포')).resolves.toMatchObject({ teamId: 'team-new' });
      await expect(createAs('sport-1', 'region-mapo', 'FC 해체')).resolves.toMatchObject({ teamId: 'team-new' });
      await expect(createAs('sport-1', 'region-mapo', 'fc 오래 해체')).resolves.toMatchObject({ teamId: 'team-new' });
      await expect(createAs('sport-1', 'region-mapo', 'FC 운영 보관')).resolves.toMatchObject({ teamId: 'team-new' });
      expect(prisma.v1Team.create).toHaveBeenCalledTimes(5);
    });

    it('팀장이 해체해 아직 직접 복구할 수 있는 팀은 이름을 계속 차지한다(H3 30일)', async () => {
      await expect(createAs('sport-1', 'region-mapo', ' fc 방금 해체')).rejects.toMatchObject({ status: 409, response: { code: 'TEAM_NAME_TAKEN' } });
      await expect(service.nameAvailability(owner, { name: 'FC 방금 해체', sportId: 'sport-1', regionId: 'region-mapo' })).resolves.toEqual({ available: false });
      await expect(updateAs('team-x', { name: 'FC 새 이름', regionId: 'region-mapo' }, 'FC 방금 해체')).rejects.toMatchObject({ response: { code: 'TEAM_NAME_TAKEN' } });
      expect(prisma.v1Team.create).not.toHaveBeenCalled();
    });

    function updateAs(teamId: string, current: { name: string; regionId: string }, name: string) {
      const updatedAt = new Date('2026-06-01T00:00:00.000Z');
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ id: teamId, name: current.name, sportId: 'sport-1', regionId: current.regionId, updatedAt }),
        memberships: [membershipRow({ teamId, role: 'owner', userId: owner.id })],
      });
      // 막힌 호출은 update 까지 가지 않으므로 Once 로 쌓으면 다음 호출이 앞 팀의 값을 받는다.
      prisma.v1Team.update.mockResolvedValue(teamRow({ id: teamId, updatedAt: new Date('2026-06-02T00:00:00.000Z') }));
      prisma.v1TeamProfile.upsert.mockResolvedValue({ teamId });
      return service.update(owner, teamId, {
        version: updatedAt.toISOString(), sportId: 'sport-1', regionId: 'region-mapo', name,
        logoUrl: null, coverImageUrl: null, introduction: null, activityAreaText: null, activityDays: [], activityFrequency: null,
        activityTimeSlots: [], activityTypes: [], activityMemo: null, skillLevelText: null, minLevelCode: null, maxLevelCode: null,
        genderRule: null, joinPolicy: 'approval_required', memberGoalCount: null, membersVisibilityEnabled: true,
      });
    }

    it('이미 있던 중복 팀도 이름을 그대로 두면 다른 항목을 고칠 수 있다', async () => {
      await expect(updateAs('team-e', { name: 'fc 서울', regionId: 'region-mapo' }, 'FC 서울')).resolves.toMatchObject({ teamId: 'team-e' });
    });

    it('수정으로 다른 팀의 이름을 가져가거나, 같은 이름이 있는 지역으로 옮기면 막는다', async () => {
      await expect(updateAs('team-x', { name: 'FC 새 이름', regionId: 'region-mapo' }, 'FC 서울')).rejects.toMatchObject({ response: { code: 'TEAM_NAME_TAKEN' } });
      await expect(updateAs('team-y', { name: 'FC 서울', regionId: 'region-gangnam' }, 'FC 서울')).rejects.toMatchObject({ response: { code: 'TEAM_NAME_TAKEN' } });
      // 대조군: 옮겨 간 지역에 그 이름이 없으면 된다.
      await expect(updateAs('team-b', { name: 'FC 강남', regionId: 'region-gangnam' }, 'FC 강남')).resolves.toMatchObject({ teamId: 'team-b' });
    });

    it('수정 중인 팀의 이름·종목·지역이 그대로면 이름 확인도 저장처럼 통과한다(이미 있던 중복 팀)', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({ name: 'fc 서울', sportId: 'sport-1', regionId: 'region-mapo' });
      await expect(service.nameAvailability(owner, { name: 'FC  서울', sportId: 'sport-1', regionId: 'region-mapo', excludeTeamId: 'team-e' })).resolves.toEqual({ available: true });
      // 대조군: 다른 팀이 그 이름을 가져가려 하면 여전히 불가다.
      prisma.v1Team.findFirst.mockResolvedValueOnce({ name: 'FC 새 이름', sportId: 'sport-1', regionId: 'region-mapo' });
      await expect(service.nameAvailability(owner, { name: 'FC 서울', sportId: 'sport-1', regionId: 'region-mapo', excludeTeamId: 'team-x' })).resolves.toEqual({ available: false });
    });

    it('이름 확인 조회는 가능/불가만 답하고, 수정 중인 팀 자신은 세지 않는다', async () => {
      await expect(service.nameAvailability(owner, { name: 'FC 서울', sportId: 'sport-1', regionId: 'region-mapo' })).resolves.toEqual({ available: false });
      await expect(service.nameAvailability(owner, { name: 'FC 서울', sportId: 'sport-1', regionId: 'region-gangnam' })).resolves.toEqual({ available: true });
      await expect(service.nameAvailability(owner, { name: 'FC 강남', sportId: 'sport-1', regionId: 'region-gangnam', excludeTeamId: 'team-b' })).resolves.toEqual({ available: true });
    });
  });

  describe('list — 사이트맵 갱신 시각', () => {
    const listRow = (id: string, updatedAt: Date) => ({
      ...teamRow({ id, updatedAt }),
      sport: { id: 'sport-1', name: 'Futsal' },
      region: null,
      profile: null,
      memberships: [],
      joinApplications: [],
      trustScore: null,
      ownerUser: { id: owner.id, profile: { nickname: 'owner-nick', displayName: '오너', profileImageUrl: null } },
    });

    it('팀마다 자기 행의 updatedAt 을 ISO 문자열로 낸다', async () => {
      prisma.v1Team.findMany.mockResolvedValueOnce([
        listRow('team-a', new Date('2026-07-02T03:04:05.000Z')),
        listRow('team-b', new Date('2026-09-10T11:12:13.000Z')),
      ]);

      const result = await service.list(null, {});

      expect(result.items.map(({ id, updatedAt }) => [id, updatedAt])).toEqual([
        ['team-a', '2026-07-02T03:04:05.000Z'],
        ['team-b', '2026-09-10T11:12:13.000Z'],
      ]);
    });
  });

  describe('팀원 모집 — 목록 항목·종목 변경', () => {
    const recruitingRow = (overrides: Record<string, unknown>, recruitment: Record<string, unknown> | null) => ({
      ...teamRow(overrides),
      sport: { id: 'sport-1', name: 'Futsal' },
      region: null,
      profile: { memberGoalCount: 10 },
      memberships: [],
      joinApplications: [],
      trustScore: null,
      ownerUser: { id: owner.id, profile: { nickname: 'owner-nick', displayName: '오너', profileImageUrl: null } },
      recruitment,
    });
    const openRecruitment = {
      positions: ['ALA', 'PIVO'],
      ageGroups: ['20s'],
      message: '주말 아침 풋살',
      startedAt: new Date('2026-01-01T00:00:00.000Z'),
      endsAt: new Date('2099-01-31T00:00:00.000Z'),
      closedAt: null,
    };

    it('모집 중이면 포지션·나이대·문구·기간을 싣고, 정원이 찼거나 끈 모집·시작 전 모집은 null 이다', async () => {
      prisma.v1Team.findMany.mockResolvedValueOnce([
        recruitingRow({ id: 'open' }, openRecruitment),
        recruitingRow({ id: 'full', memberCount: 10 }, openRecruitment),
        recruitingRow({ id: 'off' }, { ...openRecruitment, closedAt: new Date('2026-06-01T00:00:00.000Z') }),
        recruitingRow({ id: 'later' }, { ...openRecruitment, startedAt: new Date('2099-01-01T00:00:00.000Z') }),
        recruitingRow({ id: 'none' }, null),
      ]);

      const result = await service.list(null, {});

      expect(result.items.map(({ id, recruitment }) => [id, recruitment])).toEqual([
        [
          'open',
          { positions: ['ALA', 'PIVO'], ageGroups: ['20s'], message: '주말 아침 풋살', startedAt: '2026-01-01T00:00:00.000Z', endsAt: '2099-01-31T00:00:00.000Z' },
        ],
        ['full', null],
        ['off', null],
        ['later', null],
        ['none', null],
      ]);
    });

    function updateDto(sportId: string) {
      return {
        version: '2026-06-01T00:00:00.000Z',
        sportId,
        regionId: 'region-seoul',
        name: '테스트팀',
        joinPolicy: 'approval_required' as const,
        memberGoalCount: null,
        membersVisibilityEnabled: true,
      };
    }

    it.each([
      ['종목을 바꾸면 켜 둔 모집을 끝낸다(구하던 포지션 코드가 새 종목에 없다)', 'sport-2', true],
      ['종목이 그대로면 모집을 건드리지 않는다', 'sport-1', false],
    ])('%s', async (_, nextSportId, closes) => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ sportId: 'sport-1', regionId: 'region-seoul' }),
        memberships: [membershipRow({ role: 'owner', userId: owner.id })],
      });
      prisma.v1Sport.findFirst.mockResolvedValueOnce({ id: nextSportId });
      prisma.v1Region.findFirst.mockResolvedValueOnce({ id: 'region-seoul' });
      prisma.v1Team.update.mockResolvedValueOnce(teamRow({ updatedAt: new Date('2026-06-02T00:00:00.000Z') }));
      prisma.v1TeamProfile.upsert.mockResolvedValueOnce({ teamId: 'team-1' });

      await service.update(owner, 'team-1', updateDto(nextSportId));

      if (closes) {
        expect(prisma.v1TeamRecruitment.updateMany).toHaveBeenCalledWith({
          where: { teamId: 'team-1', closedAt: null },
          data: { closedAt: expect.any(Date), closedReason: 'sport_changed' },
        });
      } else {
        expect(prisma.v1TeamRecruitment.updateMany).not.toHaveBeenCalled();
      }
    });
  });

  describe('list — 활동 요약', () => {
    /**
     * 구조화된 값(요일·시간대)과 팀이 직접 쓴 메모가 같은 말을 하면 카드 한 줄이 통째로
     * 중복이 된다 — alpha 실측(2026-09-07) 활동 줄 7개 중 4개가 그랬다:
     *   "수·일 · 저녁 · 매주 수·일 저녁 · 서울 송파구"
     * 메모가 더 구체적이므로(매주·지역) 메모를 남기고 중복된 구조화 조각을 뺀다.
     */
    function rowWithProfile(profile: Record<string, unknown>) {
      return {
        ...teamRow(),
        name: '활동팀',
        sport: { id: 'sport-1', name: 'Futsal' },
        region: null,
        profile,
        memberships: [],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: { nickname: 'owner-nick', displayName: '오너', profileImageUrl: null } },
      };
    }

    async function summaryOf(profile: Record<string, unknown>) {
      prisma.v1Team.findMany.mockResolvedValueOnce([rowWithProfile(profile)]);
      const result = await service.list(null, {});
      return result.items[0].activitySummary;
    }

    it('메모가 요일·시간대를 이미 말하면 그 조각을 빼고 메모만 남긴다', async () => {
      const summary = await summaryOf({
        activityDays: ['wed', 'sun'],
        activityTimeSlots: ['evening'],
        activityNote: '매주 수·일 저녁 · 서울 송파구',
      });

      expect(summary).toBe('매주 수·일 저녁 · 서울 송파구');
      // 예전 동작. 이 문자열이 다시 나오면 중복이 되살아난 것이다.
      expect(summary).not.toBe('수·일 · 저녁 · 매주 수·일 저녁 · 서울 송파구');
    });

    it('메모에 없는 조각은 그대로 남긴다 — 중복만 빼지 정보를 버리지 않는다', async () => {
      const summary = await summaryOf({
        activityDays: ['wed', 'sun'],
        activityTimeSlots: ['evening'],
        activityFrequency: 'weekly_1',
        activityNote: '우천시 취소',
      });

      expect(summary).toContain('우천시 취소');
      expect(summary).toContain('수·일');
      expect(summary).toContain('저녁');
    });

    it('띄어쓰기가 달라도 같은 말로 본다 — 주 1회 vs 매주1회', async () => {
      // 이 케이스가 없으면 noteRepeats 의 공백 무시(squash)가 테스트로 보호되지 않는다.
      // 변이(squash 제거)로 확인했다: 이 테스트가 있어야 red 가 난다.
      const summary = await summaryOf({
        activityFrequency: 'weekly_1',
        activityNote: '매주1회 실내구장',
      });

      expect(summary).toBe('매주1회 실내구장');
      expect(summary).not.toContain('주 1회 · ');
    });

    it('한 글자 요일은 메모에 우연히 걸려도 지우지 않는다 — 금 vs 금액 협의', async () => {
      // 한글은 단어 경계가 없어 '금액' 안의 '금' 을 가릴 수 없다. 중복은 보기 나쁠 뿐이지만
      // 삭제는 정보를 잃으므로, 한 글자 라벨은 아예 제외 대상에서 뺀다(#1123 Copilot).
      const summary = await summaryOf({
        activityDays: ['fri'],
        activityNote: '금액 협의',
      });

      expect(summary).toBe('금 · 금액 협의');
    });

    it('두 글자 이상이면 예전대로 중복을 뺀다 — 길이 가드가 기능을 죽이지 않는다', async () => {
      const summary = await summaryOf({
        activityDays: ['wed', 'sun'],
        activityNote: '매주 수·일 저녁',
      });

      expect(summary).toBe('매주 수·일 저녁');
    });

    it('메모가 없으면 구조화된 값만으로 예전과 같이 만든다', async () => {
      const summary = await summaryOf({
        activityDays: ['wed', 'sun'],
        activityTimeSlots: ['evening'],
      });

      expect(summary).toBe('수·일 · 저녁');
    });

    it('메모만 있으면 메모만 쓴다', async () => {
      expect(await summaryOf({ activityNote: '제로투' })).toBe('제로투');
    });

    it('활동 정보가 아무것도 없으면 null 이다 — 빈 줄을 만들지 않는다', async () => {
      expect(await summaryOf({})).toBeNull();
    });
  });

  describe('list', () => {
    it('종목 건수는 종목 필터만 뺀 where 로 세고, 전체 건수는 필터된 종목의 건수다. 다음 페이지는 건수를 싣지 않는다', async () => {
      const sportA = '11111111-1111-4111-8111-111111111111';
      const sportB = '22222222-2222-4222-8222-222222222222';
      prisma.v1Team.groupBy.mockResolvedValue([
        { sportId: sportB, _count: { _all: 2 } },
        { sportId: sportA, _count: { _all: 3 } },
      ]);

      const first = await service.list(null, { sportId: sportA, query: '팀', includeFacets: true });

      expect(first.pageInfo.totalCount).toBe(3);
      expect(first.facets).toEqual({ sports: [{ sportId: sportA, count: 3 }, { sportId: sportB, count: 2 }] });
      expect(JSON.stringify(prisma.v1Team.findMany.mock.calls[0][0].where)).toContain(sportA);
      const sportWhere = JSON.stringify(prisma.v1Team.groupBy.mock.calls[0][0].where);
      expect(sportWhere).not.toContain(sportA);
      expect(sportWhere).toContain('팀'); // 다른 필터는 그대로 건다

      prisma.v1Team.groupBy.mockClear();
      const notRequested = await service.list(null, { sportId: sportA });
      expect(prisma.v1Team.groupBy).not.toHaveBeenCalled();
      expect(notRequested.pageInfo).not.toHaveProperty('totalCount');
      expect(notRequested).not.toHaveProperty('facets');
      const next = await service.list(null, { cursor: 'team-1', includeFacets: true });
      expect(prisma.v1Team.groupBy).not.toHaveBeenCalled();
      expect(next.pageInfo).not.toHaveProperty('totalCount');
      expect(next).not.toHaveProperty('facets');
    });

    // MD-QA #176 — 생성 시각이 같은 팀이 많으면(시드) 그 사이 순서가 요청마다 달라져 "더 보기"에 같은 팀이 또 나왔다.
    // activity 는 순서를 메모리에서 정한다 — 순서 자체는 통합 테스트(team-list-sort)가 DB 로 검증한다.
    it.each([undefined, 'latest', 'member_count'] as const)('정렬(%s)의 마지막 기준은 id 다 — 커서로 이어 읽어도 겹치거나 빠지지 않게', async (sort) => {
      await service.list(null, { sort, cursor: 'team-1' });

      const args = prisma.v1Team.findMany.mock.calls.at(-1)[0];
      expect(args.orderBy.at(-1)).toEqual({ id: 'desc' });
      expect(args.cursor).toEqual({ id: 'team-1' });
    });

    it.each([
      [undefined, [{ createdAt: 'desc' }, { id: 'desc' }]],
      ['latest', [{ createdAt: 'desc' }, { id: 'desc' }]],
      ['member_count', [{ memberCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]],
    ] as const)('정렬(%s)은 서로 다른 기준으로 순서를 정한다', async (sort, expected) => {
      await service.list(null, { sort });

      expect(prisma.v1Team.findMany.mock.calls.at(-1)[0].orderBy).toEqual(expected);
    });

    // 활동 많은순에 지역 우선을 얹는다 — 내 지역 팀이 앞 무리, 나머지는 그 뒤. 걸러 내지는 않는다.
    describe('활동 많은순 — preferRegionId', () => {
      const SEOUL = 'region-seoul';
      // 순서를 정하는 첫 조회(select)와 페이지 본문을 읽는 둘째 조회(where.id.in)를 구분해 답한다.
      const ordering = [
        { id: 'seoul-gangnam', createdAt: new Date('2026-03-01T00:00:00Z'), regionId: 'region-gangnam', region: { parentId: SEOUL } },
        { id: 'seoul-province', createdAt: new Date('2026-02-01T00:00:00Z'), regionId: SEOUL, region: { parentId: null } },
        { id: 'busan-hot', createdAt: new Date('2026-01-01T00:00:00Z'), regionId: 'region-busan-haeundae', region: { parentId: 'region-busan' } },
        { id: 'gyeonggi', createdAt: new Date('2026-04-01T00:00:00Z'), regionId: 'region-suwon', region: { parentId: 'region-gyeonggi' } },
      ];
      const hosted = [
        { hostTeamId: 'busan-hot', _count: { _all: 9 } },
        { hostTeamId: 'gyeonggi', _count: { _all: 5 } },
        { hostTeamId: 'seoul-gangnam', _count: { _all: 2 } },
      ];

      beforeEach(() => {
        (prisma.v1TeamMatch as unknown as { groupBy: jest.Mock }).groupBy = jest.fn().mockResolvedValue(hosted);
        prisma.v1Team.findMany.mockImplementation(async (args: { select?: unknown; where: { id?: { in: string[] } } }) =>
          args.select
            ? [...ordering]
            : (args.where.id?.in ?? []).map((id) => ({
                ...teamRow({ id }),
                name: id,
                sport: { id: 'sport-1', name: 'Futsal' },
                region: null,
                profile: null,
                memberships: [],
                joinApplications: [],
                trustScore: null,
                ownerUser: { id: owner.id, profile: { nickname: 'owner-nick', displayName: '오너', profileImageUrl: null } },
              })));
      });

      const ids = async (query: Parameters<TeamsService['list']>[1]) => (await service.list(null, { sort: 'activity', ...query })).items.map((item) => item.id);

      it('지역을 주지 않으면 지역과 무관하게 활동순이다', async () => {
        expect(await ids({})).toEqual(['busan-hot', 'gyeonggi', 'seoul-gangnam', 'seoul-province']);
      });

      it('시/도를 주면 그 지역(하위 구/군 포함) 팀이 앞 무리가 되고, 각 무리 안에서는 활동순이다', async () => {
        // 앞 무리: 강남(2건) → 서울 전체(0건). 뒤 무리: 부산(9건) → 경기(5건) — 활동이 더 많아도 내 지역 팀 뒤다.
        expect(await ids({ preferRegionId: SEOUL })).toEqual(['seoul-gangnam', 'seoul-province', 'busan-hot', 'gyeonggi']);
      });

      it('어느 팀과도 맞지 않는 지역이면 순서를 바꾸지 않고, 팀을 걸러 내지도 않는다', async () => {
        expect(await ids({ preferRegionId: 'region-none' })).toEqual(['busan-hot', 'gyeonggi', 'seoul-gangnam', 'seoul-province']);
      });

      it('빈 문자열은 지역을 주지 않은 것과 같다', async () => {
        expect(await ids({ preferRegionId: '' })).toEqual(['busan-hot', 'gyeonggi', 'seoul-gangnam', 'seoul-province']);
      });

      it('더 보기로 이어 읽어도 같은 순서에서 겹치거나 빠지지 않는다', async () => {
        const first = await service.list(null, { sort: 'activity', preferRegionId: SEOUL, limit: 3 });
        expect(first.items.map((item) => item.id)).toEqual(['seoul-gangnam', 'seoul-province', 'busan-hot']);
        expect(first.pageInfo).toMatchObject({ hasNext: true, nextCursor: 'busan-hot' });

        const next = await service.list(null, { sort: 'activity', preferRegionId: SEOUL, limit: 3, cursor: first.pageInfo.nextCursor ?? undefined });
        expect(next.items.map((item) => item.id)).toEqual(['gyeonggi']);
        expect(next.pageInfo.hasNext).toBe(false);
      });

      it('활동순이 아닌 정렬에서는 무시한다', async () => {
        prisma.v1Team.findMany.mockResolvedValue([]);
        await service.list(null, { sort: 'latest', preferRegionId: SEOUL });

        const args = prisma.v1Team.findMany.mock.calls.at(-1)[0];
        expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
        expect(JSON.stringify(args.where)).not.toContain(SEOUL);
      });
    });

    // 목록 카드는 팀원 중 "나" 의 멤버십만 쓴다. 상세용 include(활성 팀원 전원 + 프로필)로 읽던 때와 응답이 같아야 한다.
    describe('목록 전용 include — 내 멤버십만 읽어도 응답이 같다', () => {
      const profileOf = (nickname: string) => ({ profile: { nickname, displayName: null, profileImageUrl: null } });
      const stored = [
        {
          ...teamRow({ id: 'team-a', memberCount: 3 }),
          sport: { id: 'sport-1', name: 'Futsal', code: 'futsal' },
          region: null,
          profile: { memberGoalCount: 3, description: '소개', activityDays: [], activityTimeSlots: [], activityTypes: [] },
          trustScore: null,
          ownerUser: { id: owner.id, ...profileOf('owner-nick') },
          recruitment: null,
          allMemberships: [
            membershipRow({ id: 'a-owner', teamId: 'team-a', userId: owner.id, role: 'owner' }),
            membershipRow({ id: 'a-manager', teamId: 'team-a', userId: manager.id, role: 'manager' }),
            membershipRow({ id: 'a-left', teamId: 'team-a', userId: member.id, role: 'member', status: 'left' }),
          ],
          allJoinApplications: [{ id: 'a-app', teamId: 'team-a', applicantUserId: member.id, status: 'requested', createdAt: new Date('2026-06-02T00:00:00.000Z') }],
        },
        {
          ...teamRow({ id: 'team-b', memberCount: 2, joinPolicy: 'approval_required' }),
          sport: { id: 'sport-1', name: 'Futsal', code: 'futsal' },
          region: null,
          profile: null,
          trustScore: null,
          ownerUser: { id: manager.id, ...profileOf('manager-nick') },
          recruitment: null,
          allMemberships: [
            membershipRow({ id: 'b-owner', teamId: 'team-b', userId: manager.id, role: 'owner' }),
            membershipRow({ id: 'b-removed', teamId: 'team-b', userId: owner.id, role: 'member', status: 'removed' }),
          ],
          allJoinApplications: [
            { id: 'b-old', teamId: 'team-b', applicantUserId: owner.id, status: 'approved', createdAt: new Date('2026-05-01T00:00:00.000Z') },
            { id: 'b-new', teamId: 'team-b', applicantUserId: owner.id, status: 'rejected', createdAt: new Date('2026-06-01T00:00:00.000Z') },
          ],
        },
        {
          ...teamRow({ id: 'team-c', memberCount: 1, joinPolicy: 'closed' }),
          sport: { id: 'sport-1', name: 'Futsal', code: 'futsal' },
          region: null,
          profile: null,
          trustScore: null,
          ownerUser: { id: member.id, ...profileOf('member-nick') },
          recruitment: null,
          allMemberships: [membershipRow({ id: 'c-owner', teamId: 'team-c', userId: member.id, role: 'owner' })],
          allJoinApplications: [],
        },
      ];

      // Applies the include's memberships/joinApplications filters the way Prisma would.
      const matches = (row: Record<string, any>, where: Record<string, any>): boolean =>
        where.OR ? where.OR.some((clause: Record<string, any>) => matches(row, clause)) : Object.entries(where).every(([key, value]) => row[key] === value);
      function serveTeams() {
        prisma.v1Team.findMany.mockImplementation(async (args: any) => {
          const ids: string[] | undefined = args.where?.id?.in;
          return stored
            .filter((team) => !ids || ids.includes(team.id))
            .map(({ allMemberships, allJoinApplications, ...team }) => {
              const row: Record<string, unknown> = { ...team };
              const memberships = args.include.memberships;
              if (memberships) {
                row.memberships = allMemberships
                  .filter((membership) => matches(membership, memberships.where))
                  .map((membership) => {
                    if (memberships.select) return Object.fromEntries(Object.keys(memberships.select).map((key) => [key, (membership as any)[key]]));
                    const user = stored.find((t) => t.ownerUser.id === membership.userId)?.ownerUser;
                    return { ...membership, user: { profile: user?.profile ?? null } };
                  });
              }
              const applications = args.include.joinApplications;
              if (applications) {
                row.joinApplications = allJoinApplications
                  .filter((application) => matches(application, applications.where))
                  .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
                  .slice(0, applications.take);
              }
              return row;
            });
        });
      }

      const viewers = [['비로그인', null], ['팀장', owner], ['매니저', manager], ['나간 팀원·신청자', member]] as const;

      it.each(viewers)('%s: 목록·순서 지정 목록 응답이 상세 include 로 읽던 때와 같다', async (_, viewer) => {
        serveTeams();
        const listInclude = jest.spyOn(service as any, 'teamListInclude');
        const fresh = { list: await service.list(viewer, {}), ordered: await service.listItemsInOrder(viewer, ['team-c', 'team-a', 'team-b']) };

        listInclude.mockImplementation((user: any) => (service as any).teamInclude(user));
        const legacy = { list: await service.list(viewer, {}), ordered: await service.listItemsInOrder(viewer, ['team-c', 'team-a', 'team-b']) };
        listInclude.mockRestore();

        expect(fresh).toEqual(legacy);
        expect(fresh.list.items.map((item) => [item.id, item.viewerRole, item.viewerJoinState])).toEqual(
          viewer === null
            ? [['team-a', 'none', 'none'], ['team-b', 'none', 'none'], ['team-c', 'none', 'none']]
            : viewer === owner
              ? [['team-a', 'owner', 'member'], ['team-b', 'none', 'rejected'], ['team-c', 'none', 'none']]
              : viewer === manager
                ? [['team-a', 'manager', 'member'], ['team-b', 'owner', 'member'], ['team-c', 'none', 'none']]
                : [['team-a', 'none', 'requested'], ['team-b', 'none', 'none'], ['team-c', 'owner', 'member']],
        );
      });

      it('로그인하면 내 멤버십 행만, 비로그인이면 멤버십을 아예 읽지 않는다 — 팀원 프로필은 싣지 않는다', async () => {
        serveTeams();

        await service.list(member, {});
        expect(prisma.v1Team.findMany.mock.calls.at(-1)[0].include.memberships).toEqual({
          where: { userId: member.id },
          select: { id: true, userId: true, role: true, status: true },
        });

        await service.list(null, {});
        expect(prisma.v1Team.findMany.mock.calls.at(-1)[0].include.memberships).toBe(false);
      });
    });

    it('includes the owner in each list item', async () => {
      prisma.v1Team.findMany.mockResolvedValueOnce([
        {
          ...teamRow(),
          name: '테스트팀',
          sport: { id: 'sport-1', name: 'Soccer' },
          region: null,
          profile: null,
          memberships: [
            {
              ...membershipRow({ id: 'owner-membership', role: 'owner', userId: owner.id }),
              user: { profile: { nickname: 'owner-nick', displayName: '오너', profileImageUrl: null } },
            },
            {
              ...membershipRow({ id: 'manager-membership', role: 'manager', userId: manager.id }),
              user: { profile: { nickname: 'manager-nick', displayName: '감독님', profileImageUrl: null } },
            },
          ],
          joinApplications: [],
          trustScore: null,
          ownerUser: {
            id: owner.id,
            profile: { nickname: 'owner-nick', displayName: '오너', profileImageUrl: 'https://example.com/owner.png' },
          },
        },
      ]);

      const result = await service.list(null, { includeFacets: true });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].owner).toEqual({
        userId: owner.id,
        displayName: 'owner-nick',
        profileImageUrl: 'https://example.com/owner.png',
      });
      // 목록 카드가 매니저 이름을 쓰지 않는다(G12 팀장 줄 제거) — 더는 내려 보내지 않는다.
      expect(result.items[0]).not.toHaveProperty('manager');
      expect(result.pageInfo.totalCount).toBe(1);
      expect(result.facets).toEqual({ sports: [{ sportId: 'sport-1', count: 1 }] });
      expect(prisma.v1Team.groupBy).toHaveBeenCalledWith({
        by: ['sportId'],
        where: expect.objectContaining({ status: 'active', deletedAt: null }),
        _count: { _all: true },
      });
    });

    it('falls back to "팀장" when the owner has no profile name', async () => {
      prisma.v1Team.findMany.mockResolvedValueOnce([
        {
          ...teamRow(),
          name: '테스트팀',
          sport: { id: 'sport-1', name: 'Soccer' },
          region: null,
          profile: null,
          memberships: [
            {
              ...membershipRow({ id: 'owner-membership', role: 'owner', userId: owner.id }),
              user: { profile: { nickname: 'owner-nick', displayName: null, profileImageUrl: null } },
            },
            {
              ...membershipRow({ id: 'member-membership', role: 'member', userId: member.id }),
              user: { profile: { nickname: 'member-nick', displayName: null, profileImageUrl: null } },
            },
          ],
          joinApplications: [],
          trustScore: null,
          ownerUser: { id: owner.id, profile: null },
        },
      ]);

      const result = await service.list(null, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0].owner).toEqual({
        userId: owner.id,
        displayName: '팀장',
        profileImageUrl: null,
      });
    });

    it('returns live-recalculated trustState instead of the stale V1TeamTrustScore cache', async () => {
      prisma.v1Team.findMany.mockResolvedValueOnce([
        {
          ...teamRow({ id: 'team-live' }),
          name: '실시간팀',
          sport: { id: 'sport-1', name: 'Soccer' },
          region: null,
          profile: null,
          memberships: [],
          joinApplications: [],
          // 캐시는 예전 verified 상태를 그대로 들고 있지만(72시간 경과 직후 cron이 없어 갱신 누락),
          // 아직 상대팀이 리뷰를 제출하지 않았고 72시간도 지나지 않아 실제로는 공개된 리뷰가 0건이다.
          trustScore: { trustState: 'verified', mannerScore: null, matchCount: 3 },
          ownerUser: { id: owner.id, profile: null },
        },
      ]);
      // candidates: 팀이 받은 리뷰 1건, 방금 제출되어 아직 reveal 조건(상호제출 또는 72시간 경과) 미충족.
      prisma.v1PostEventReview.findMany.mockResolvedValueOnce([
        {
          targetTeamId: 'team-live',
          sourceId: 'tm-1',
          reviewerTeamId: 'opponent-team',
          rating: 5,
          submittedAt: new Date(),
        },
      ]);
      // reverse: 상대팀은 아직 리뷰를 제출하지 않았다.
      prisma.v1PostEventReview.findMany.mockResolvedValueOnce([]);

      const result = await service.list(null, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0].trustState).toBe('none');
    });
  });

  describe('myTeams', () => {
    it('returns live-recalculated trust instead of the stale V1TeamTrustScore cache', async () => {
      prisma.v1TeamMembership.findMany.mockResolvedValueOnce([
        {
          ...membershipRow({ id: 'mem-live', teamId: 'team-live', userId: owner.id, role: 'owner' }),
          team: {
            ...teamRow({ id: 'team-live' }),
            sport: { id: 'sport-1', name: 'Soccer' },
            region: null,
            profile: null,
            // 캐시는 예전 verified/4.8점을 들고 있지만 아직 상호제출/72시간 reveal 조건을 만족하지 못한다.
            trustScore: { trustState: 'verified', mannerScore: 4.8 },
          },
        },
      ]);
      prisma.v1PostEventReview.findMany.mockResolvedValueOnce([
        {
          targetTeamId: 'team-live',
          sourceId: 'tm-1',
          reviewerTeamId: 'opponent-team',
          rating: 5,
          submittedAt: new Date(),
        },
      ]);
      prisma.v1PostEventReview.findMany.mockResolvedValueOnce([]);

      const result = await service.myTeams(owner, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0].trust).toEqual({ trustState: 'none', score: null });
    });

    it('returns each team\'s stored genderRule as-is, null when it was never set', async () => {
      const row = (id: string, profile: { genderRule: string | null } | null) => ({
        ...membershipRow({ id: `mem-${id}`, teamId: id, userId: owner.id, role: 'owner' }),
        team: {
          ...teamRow({ id }),
          sport: { id: 'sport-1', name: 'Soccer' },
          region: null,
          profile: profile && {
            logoUrl: null, coverImageUrl: null, description: null, activityNote: null, activityDays: [], activityFrequency: null,
            activityTimeSlots: [], activityTypes: [], skillNote: null, memberGoalCount: null, ...profile,
          },
          trustScore: null,
        },
      });
      prisma.v1TeamMembership.findMany.mockResolvedValueOnce([
        row('team-unset', { genderRule: null }),
        row('team-no-profile', null),
        row('team-female', { genderRule: '여' }),
      ]);
      prisma.v1PostEventReview.findMany.mockResolvedValue([]);

      const result = await service.myTeams(owner, {});

      expect(result.items.map((item) => [item.teamId, item.genderRule])).toEqual([
        ['team-unset', null],
        ['team-no-profile', null],
        ['team-female', '여'],
      ]);
    });
  });

  describe('detail (getPublicTeam)', () => {
    it('returns live-recalculated trustState instead of the stale V1TeamTrustScore cache', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ id: 'team-live' }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [],
        joinApplications: [],
        trustScore: { trustState: 'verified', mannerScore: null, matchCount: 3 },
        ownerUser: { id: owner.id, profile: null },
      });
      prisma.v1PostEventReview.findMany.mockResolvedValueOnce([
        {
          targetTeamId: 'team-live',
          sourceId: 'tm-1',
          reviewerTeamId: 'opponent-team',
          rating: 5,
          submittedAt: new Date(),
        },
      ]);
      prisma.v1PostEventReview.findMany.mockResolvedValueOnce([]);

      const result = await service.detail(null, 'team-live');

      expect(result.trustState).toBe('none');
    });
  });

  // contactPolicy 는 팀 운영진에게만 노출한다. 공개하면 스펙 §8 의 "컨택 거절 사유를 구분할 수
  // 없어야 한다" 는 성질이 깨진다 — 상대 팀 정책이 'open' 인 것이 보이는데 컨택이 거절되면
  // "우리가 차단당했다" 가 곧바로 역산되기 때문이다.
  describe('contact policy visibility', () => {
    function contactPolicyRow(contactPolicy: string) {
      return {
        ...teamRow({ contactPolicy }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [
          {
            ...membershipRow({ id: 'manager-membership', role: 'manager', userId: manager.id }),
            user: { profile: { nickname: 'manager', displayName: null, profileImageUrl: null } },
          },
          {
            ...membershipRow({ id: 'member-membership', role: 'member', userId: member.id }),
            user: { profile: { nickname: 'member', displayName: null, profileImageUrl: null } },
          },
        ],
        joinApplications: [],
        trustScore: null,
        ownerUser: {
          id: owner.id,
          profile: { nickname: 'owner', displayName: null, profileImageUrl: null },
        },
      };
    }

    it('detail exposes contactPolicy to team managers', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce(contactPolicyRow('closed'));

      const result = await service.detail(manager, 'team-1');

      expect(result.contactPolicy).toBe('closed');
    });

    it('detail hides contactPolicy from anonymous viewers so a rejected sender cannot infer a block', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce(contactPolicyRow('open'));

      const result = await service.detail(null, 'team-1');

      expect(result.contactPolicy).toBeUndefined();
    });

    it('detail hides contactPolicy from ordinary members', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce(contactPolicyRow('open'));

      const result = await service.detail(member, 'team-1');

      expect(result.contactPolicy).toBeUndefined();
    });

    // 팀 상세 상단의 '최근 3개월 N경기' — 목록 카드와 같은 집계(countRecentPlayedByTeam)를 이 팀 하나로 돌린다.
    it('detail reports the recent three-month public official match count for this team', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce(contactPolicyRow('open'));
      prisma.$queryRaw.mockResolvedValueOnce([{ teamId: 'team-1', played: 14 }]);

      const result = await service.detail(null, 'team-1');

      expect(result.recentMatchCount).toBe(14);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    // 팀 상세 홈의 모집 띠("N명 지원") — 이번 모집을 시작한 뒤 들어온 대기·승인 신청 수만 센다. 모집 중이 아니면 세지도 않는다.
    it('detail adds the applicant count to an open recruitment and skips the count when none is open', async () => {
      const startedAt = new Date('2026-12-01T03:00:00.000Z');
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...contactPolicyRow('open'),
        recruitment: { positions: ['ala'], ageGroups: [], message: null, startedAt, endsAt: new Date('2099-01-01T00:00:00.000Z'), closedAt: null },
      });
      prisma.v1TeamJoinApplication.count.mockResolvedValueOnce(3);

      const open = await service.detail(null, 'team-1');

      expect(open.recruitment).toMatchObject({ positions: ['ala'], applicantCount: 3 });
      expect(prisma.v1TeamJoinApplication.count).toHaveBeenCalledWith({
        where: { teamId: 'team-1', status: { in: ['requested', 'approved'] }, createdAt: { gte: startedAt } },
      });

      prisma.v1TeamJoinApplication.count.mockClear();
      prisma.v1Team.findFirst.mockResolvedValueOnce({ ...contactPolicyRow('open'), recruitment: null });
      const none = await service.detail(null, 'team-1');
      expect(none.recruitment).toBeNull();
      expect(prisma.v1TeamJoinApplication.count).not.toHaveBeenCalled();
    });

    // 팀 상세 '신생팀' 배지의 원재료 — 화면이 만든 날짜로 3개월 미만인지 판단한다.
    // 팀 상세 상단 배너의 종목 색 — 웹이 종목 코드로 색을 고른다.
    it('detail reports the sport code with the sport', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({ ...contactPolicyRow('open'), sport: { id: 'sport-1', name: '풋살', code: 'futsal' } });

      const result = await service.detail(null, 'team-1');

      expect(result.sport).toEqual({ sportId: 'sport-1', name: '풋살', code: 'futsal' });
    });

    it('detail reports when the team was created', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({ ...contactPolicyRow('open'), createdAt: new Date('2026-10-01T03:00:00.000Z') });

      const result = await service.detail(null, 'team-1');

      expect(result.createdAt).toBe('2026-10-01T03:00:00.000Z');
    });

    it('detail reports 0 recent matches when the team has no counted games', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce(contactPolicyRow('open'));

      const result = await service.detail(null, 'team-1');

      expect(result.recentMatchCount).toBe(0);
    });
  });

  // 컨택 보내기 버튼용 canSendContact — 세 거절 사유를 한 값으로 합쳐 내려야 한다(스펙 §8(b)).
  describe('canSendContact', () => {
    const outsider = { ...member, id: 'outsider-1' };

    function targetTeam(contactPolicy: string) {
      return {
        ...teamRow({ contactPolicy }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [
          {
            ...membershipRow({ id: 'owner-membership', role: 'owner', userId: owner.id }),
            user: { profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
          },
        ],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
      };
    }

    function setup(options: {
      policy: string;
      senders?: string[];
      blocks?: Array<{ teamId: string; blockedTeamId: string }>;
      recruiting?: boolean;
    }) {
      prisma.v1Team.findFirst.mockResolvedValueOnce(targetTeam(options.policy));
      prisma.v1TeamMembership.findMany.mockResolvedValue((options.senders ?? ['my-team']).map((teamId) => ({ teamId })));
      // 조회 조건(OR)을 실제로 평가한다 — 방향 하나를 빼먹으면 막힌 팀이 안 막힌 것으로 나온다.
      type Cond = { teamId: string | { in: string[] }; blockedTeamId: string | { in: string[] } };
      const hit = (cond: string | { in: string[] }, value: string) => (typeof cond === 'string' ? cond === value : cond.in.includes(value));
      prisma.v1TeamContactBlock.findMany.mockImplementation(async ({ where }: { where: { OR: Cond[] } }) =>
        (options.blocks ?? []).filter((row) => where.OR.some((cond) => hit(cond.teamId, row.teamId) && hit(cond.blockedTeamId, row.blockedTeamId))),
      );
      prisma.v1TeamMatch.findFirst.mockResolvedValue(options.recruiting ? { id: 'tm-1' } : null);
    }

    it('받는 상태(open)이고 막힌 팀이 없으면 true', async () => {
      setup({ policy: 'open' });
      expect((await service.detail(outsider, 'team-1')).canSendContact).toBe(true);
    });

    it('closed·차단·모집 중 아님 세 사유는 모두 같은 false 로 합쳐진다', async () => {
      setup({ policy: 'closed' });
      const closed = await service.detail(outsider, 'team-1');

      setup({ policy: 'open', blocks: [{ teamId: 'team-1', blockedTeamId: 'my-team' }] });
      const blockedByThem = await service.detail(outsider, 'team-1');

      setup({ policy: 'recruiting_only', recruiting: false });
      const notRecruiting = await service.detail(outsider, 'team-1');

      expect([closed, blockedByThem, notRecruiting].map((result) => result.canSendContact)).toEqual([false, false, false]);
      // 사유를 가를 수 있는 원시 값은 여전히 내려가지 않는다.
      expect([closed, blockedByThem, notRecruiting].map((result) => result.contactPolicy)).toEqual([undefined, undefined, undefined]);
    });

    it('내가 차단한 쪽도 막힌 것으로 보고, 모집 중이면 recruiting_only 도 true', async () => {
      setup({ policy: 'open', blocks: [{ teamId: 'my-team', blockedTeamId: 'team-1' }] });
      expect((await service.detail(outsider, 'team-1')).canSendContact).toBe(false);

      setup({ policy: 'recruiting_only', recruiting: true });
      expect((await service.detail(outsider, 'team-1')).canSendContact).toBe(true);
    });

    it.each([
      { leagueId: null, tournamentId: 'cup-1', deletedAt: null, accepts: false },
      { leagueId: 'league-1', tournamentId: 'league-1', deletedAt: null, accepts: false },
      { leagueId: null, tournamentId: null, deletedAt: new Date(), accepts: false },
      { leagueId: null, tournamentId: null, deletedAt: null, accepts: true },
    ])('컨택 CTA도 유효한 친선 모집만 본다: %j', async ({ accepts, ...ownership }) => {
      setup({ policy: 'recruiting_only' });
      const row = { id: 'tm-1', hostTeamId: 'team-1', status: 'recruiting', ...ownership };
      prisma.v1TeamMatch.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
        Object.entries(where).every(([key, value]) => row[key as keyof typeof row] === value) ? row : null,
      );
      expect((await service.detail(outsider, 'team-1')).canSendContact).toBe(accepts);
    });

    it('내 팀이 여럿이면 하나라도 보낼 수 있을 때 true, 전부 막혔을 때만 false', async () => {
      setup({ policy: 'open', senders: ['a', 'b'], blocks: [{ teamId: 'team-1', blockedTeamId: 'a' }] });
      expect((await service.detail(outsider, 'team-1')).canSendContact).toBe(true);

      setup({
        policy: 'open',
        senders: ['a', 'b'],
        blocks: [{ teamId: 'team-1', blockedTeamId: 'a' }, { teamId: 'b', blockedTeamId: 'team-1' }],
      });
      expect((await service.detail(outsider, 'team-1')).canSendContact).toBe(false);
    });

    it('보낼 팀이 없는 사람·비로그인·이 팀 멤버에게는 값을 내리지 않는다', async () => {
      setup({ policy: 'closed', senders: [] });
      expect((await service.detail(outsider, 'team-1')).canSendContact).toBeUndefined();

      prisma.v1Team.findFirst.mockResolvedValueOnce(targetTeam('closed'));
      expect((await service.detail(null, 'team-1')).canSendContact).toBeUndefined();

      // 이 팀 멤버가 다른 팀의 운영진이어도 자기 팀에는 컨택을 보내지 않는다.
      prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'my-team' }]);
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...targetTeam('closed'),
        memberships: [
          {
            ...membershipRow({ id: 'member-membership', role: 'member', userId: member.id }),
            user: { profile: { nickname: 'member', displayName: null, profileImageUrl: null } },
          },
        ],
      });
      expect((await service.detail(member, 'team-1')).canSendContact).toBeUndefined();
    });
  });

  describe('member list visibility', () => {
    it('detail allows active members to preview members even when public visibility is disabled', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: false }),
        name: 'Private team',
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [
          {
            ...membershipRow({ id: 'member-viewer', role: 'member', userId: member.id }),
            user: { profile: { nickname: 'viewer', displayName: null, profileImageUrl: null } },
          },
          {
            ...membershipRow({ id: 'owner-membership', role: 'owner', userId: owner.id }),
            user: { profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
          },
        ],
        joinApplications: [],
        trustScore: null,
        ownerUser: {
          id: owner.id,
          profile: { nickname: 'owner', displayName: null, profileImageUrl: null },
        },
      });

      const result = await service.detail(member, 'team-1');

      expect(result.membersVisibilityEnabled).toBe(false);
      expect(result.canViewMembers).toBe(true);
      expect(result.membersPreview).toHaveLength(2);
    });

    it('membersPreview excludes the viewer own inactive (left) membership even though it is fetched for viewer.role calculation', async () => {
      // teamInclude()의 memberships where절은 "status: active OR userId: 조회자"라서, 이미
      // 팀을 나간 조회자 본인의 멤버십도 viewer.role 계산을 위해 함께 내려온다. 그 행이
      // membersPreview에 그대로 섞이면 탈퇴한 사람이 현재 멤버처럼(그리고 삭제됐을 수 있는
      // 프로필로 연결되는 깨진 링크와 함께) 보인다 — teams.service.ts의 active 필터가 이를 막는다.
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: true }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [
          {
            ...membershipRow({ id: 'owner-membership', role: 'owner', userId: owner.id, status: 'active' }),
            user: { profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
          },
          {
            ...membershipRow({ id: 'member-left', role: 'member', userId: member.id, status: 'left', leftAt: new Date('2026-01-01') }),
            user: { profile: { nickname: 'viewer', displayName: null, profileImageUrl: null } },
          },
        ],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
      });

      const result = await service.detail(member, 'team-1');

      expect(result.canViewMembers).toBe(true);
      expect(result.membersPreview).toHaveLength(1);
      expect(result.membersPreview[0].userId).toBe(owner.id);
      expect(result.membersPreview.some((entry) => entry.userId === member.id)).toBe(false);
    });

    it('members exposes private profile fields only for the ordinary member viewer own row', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: false }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [membershipRow({ role: 'member', userId: member.id })],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: null },
      });
      prisma.v1TeamMembership.findMany.mockResolvedValueOnce([
        {
          ...membershipRow({ id: 'member-viewer', role: 'member', userId: member.id }),
          user: {
            phone: '010-1111-2222',
            profile: {
              nickname: 'viewer',
              displayName: 'Viewer Real Name',
              realName: 'Viewer Real Name',
              profileImageUrl: null,
              birthDate: new Date('1995-04-03'),
              gender: 'female',
            },
          },
        },
        {
          ...membershipRow({ id: 'other-member', role: 'member', userId: 'other-user' }),
          user: {
            phone: '010-9999-8888',
            profile: {
              nickname: 'other',
              displayName: 'Other Real Name',
              realName: 'Other Real Name',
              profileImageUrl: null,
              birthDate: new Date('1990-01-02'),
              gender: 'male',
            },
          },
        },
      ]);

      const result = await service.members(member, 'team-1', {});

      expect(result.membersVisibilityEnabled).toBe(false);
      expect(result.viewerRole).toBe('member');
      expect(result.items).toHaveLength(2);
      expect(result.items[0]).toMatchObject({
        userId: member.id,
        realName: 'Viewer Real Name',
        phone: '010-1111-2222',
        birthDate: new Date('1995-04-03'),
        gender: 'female',
      });
      expect(result.items[1]).toMatchObject({
        userId: 'other-user',
        realName: null,
        phone: null,
        birthDate: null,
        gender: null,
      });
    });

    it('members reports all active owners independently of roster filters and pagination', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: true }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [membershipRow({ role: 'owner', userId: owner.id })],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: null },
      });
      prisma.v1TeamMembership.findMany.mockResolvedValueOnce([
        {
          ...membershipRow({ id: 'removed-manager', role: 'manager', status: 'removed', userId: manager.id }),
          user: { phone: null, profile: null },
        },
        {
          ...membershipRow({ id: 'next-removed-manager', role: 'manager', status: 'removed', userId: 'next-manager' }),
          user: { phone: null, profile: null },
        },
      ]);
      prisma.v1TeamMembership.count.mockResolvedValueOnce(2);

      const result = await service.members(owner, 'team-1', {
        cursor: 'previous-membership',
        limit: 1,
        role: 'manager',
        status: 'removed',
      });

      expect(result.summary.ownerCount).toBe(2);
      expect(result.items).toHaveLength(1);
      expect(result.pageInfo).toEqual({ nextCursor: 'removed-manager', hasNext: true });
      expect(prisma.v1TeamMembership.count).toHaveBeenCalledWith({
        where: { teamId: 'team-1', role: 'owner', status: 'active' },
      });
    });

    it.each([
      { viewer: owner, role: 'owner' as const },
      { viewer: manager, role: 'manager' as const },
    ])('members exposes roster-required profile fields to an active $role', async ({ viewer, role }) => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: false }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [membershipRow({ role, userId: viewer.id })],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: null },
      });
      prisma.v1TeamMembership.findMany.mockResolvedValueOnce([
        {
          ...membershipRow({ id: 'roster-member', role: 'member', userId: 'roster-user' }),
          user: {
            phone: '010-2222-3333',
            profile: {
              nickname: 'roster',
              displayName: 'Roster Real Name',
              realName: 'Roster Real Name',
              profileImageUrl: null,
              birthDate: new Date('1993-07-08'),
              gender: 'male',
            },
          },
        },
      ]);

      const result = await service.members(viewer, 'team-1', {});

      expect(result.viewerRole).toBe(role);
      expect(result.items[0]).toMatchObject({
        userId: 'roster-user',
        realName: 'Roster Real Name',
        phone: '010-2222-3333',
        birthDate: new Date('1993-07-08'),
        gender: 'male',
      });
    });

    describe('former members (status=left|removed)', () => {
      function publicTeamViewedBy(viewerMembership: ReturnType<typeof membershipRow> | null) {
        prisma.v1Team.findFirst.mockResolvedValueOnce({
          ...teamRow({ membersVisible: true }),
          sport: { id: 'sport-1', name: 'Soccer' },
          region: null,
          profile: null,
          memberships: viewerMembership ? [viewerMembership] : [],
          joinApplications: [],
          trustScore: null,
          ownerUser: { id: owner.id, profile: null },
        });
      }

      it.each([
        { label: 'a signed-out visitor', viewer: null, membership: null, status: 'left' as const },
        { label: 'an ordinary member', viewer: member, membership: membershipRow({ role: 'member', userId: member.id }), status: 'removed' as const },
        {
          label: 'the former member themself',
          viewer: member,
          membership: membershipRow({ role: 'member', status: 'left', userId: member.id }),
          status: 'left' as const,
        },
      ])('are refused to $label even when the roster is public', async ({ viewer, membership, status }) => {
        publicTeamViewedBy(membership);

        await expect(service.members(viewer, 'team-1', { status })).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'TEAM_MEMBER_HISTORY_FORBIDDEN' }),
        });
        expect(prisma.v1TeamMembership.findMany).not.toHaveBeenCalled();
      });

      it.each([
        { viewer: owner, role: 'owner' as const },
        { viewer: manager, role: 'manager' as const },
      ])('stay visible to an active $role', async ({ viewer, role }) => {
        publicTeamViewedBy(membershipRow({ role, userId: viewer.id }));
        prisma.v1TeamMembership.findMany.mockResolvedValueOnce([
          { ...membershipRow({ id: 'gone', role: 'member', status: 'removed', userId: 'gone-user' }), user: { phone: null, profile: null } },
        ]);

        const result = await service.members(viewer, 'team-1', { status: 'removed' });

        expect(result.items.map((item) => item.userId)).toEqual(['gone-user']);
        expect(prisma.v1TeamMembership.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: expect.objectContaining({ teamId: 'team-1', status: 'removed' }) }),
        );
      });

      function rosterRow(status: 'active' | 'left' | 'removed') {
        return {
          ...membershipRow({ id: `row-${status}`, role: 'member', status, userId: `${status}-user` }),
          user: {
            phone: '010-4444-5555',
            profile: {
              nickname: `${status}-nick`,
              displayName: `${status} Display`,
              realName: `${status} Real Name`,
              profileImageUrl: null,
              birthDate: new Date('1992-02-03'),
              gender: 'female',
            },
          },
        };
      }

      it.each([
        { viewer: owner, role: 'owner' as const, status: 'left' as const },
        { viewer: owner, role: 'owner' as const, status: 'removed' as const },
        { viewer: manager, role: 'manager' as const, status: 'left' as const },
        { viewer: manager, role: 'manager' as const, status: 'removed' as const },
      ])('hide private profile fields of $status rows from an active $role', async ({ viewer, role, status }) => {
        publicTeamViewedBy(membershipRow({ role, userId: viewer.id }));
        prisma.v1TeamMembership.findMany.mockResolvedValueOnce([rosterRow(status)]);

        const result = await service.members(viewer, 'team-1', { status });

        expect(result.items).toHaveLength(1);
        expect(result.items[0]).toMatchObject({
          userId: `${status}-user`,
          displayName: `${status}-nick`,
          status,
          realName: null,
          phone: null,
          birthDate: null,
          gender: null,
        });
      });

      it.each([
        { viewer: owner, role: 'owner' as const },
        { viewer: manager, role: 'manager' as const },
      ])('keep private profile fields of active rows for the same $role', async ({ viewer, role }) => {
        publicTeamViewedBy(membershipRow({ role, userId: viewer.id }));
        prisma.v1TeamMembership.findMany.mockResolvedValueOnce([rosterRow('active')]);

        const result = await service.members(viewer, 'team-1', {});

        expect(result.items[0]).toMatchObject({
          userId: 'active-user',
          realName: 'active Real Name',
          phone: '010-4444-5555',
          birthDate: new Date('1992-02-03'),
          gender: 'female',
        });
      });

      it('never gives an ordinary member the private profile fields of other active rows', async () => {
        publicTeamViewedBy(membershipRow({ role: 'member', userId: member.id }));
        prisma.v1TeamMembership.findMany.mockResolvedValueOnce([rosterRow('active')]);

        const result = await service.members(member, 'team-1', {});

        expect(result.items[0]).toMatchObject({
          userId: 'active-user',
          realName: null,
          phone: null,
          birthDate: null,
          gender: null,
        });
      });
    });

    it('detail allows non-members to preview members when public visibility is enabled', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: true }),
        name: 'Public team',
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [
          {
            ...membershipRow({ id: 'owner-membership', role: 'owner', userId: owner.id }),
            user: { profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
          },
        ],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
      });

      const result = await service.detail(null, 'team-1');

      expect(result.membersVisibilityEnabled).toBe(true);
      expect(result.canViewMembers).toBe(true);
      expect(result.membersPreview).toHaveLength(1);
    });

    it('members allows non-members to list public members without internal contact fields', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: true }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: null },
      });
      prisma.v1TeamMembership.findMany.mockResolvedValueOnce([
        {
          ...membershipRow({ id: 'owner-membership', role: 'owner', userId: owner.id }),
          user: {
            phone: '010-0000-0000',
            profile: {
              nickname: 'owner',
              displayName: 'Owner',
              realName: 'Owner Real',
              profileImageUrl: null,
              birthDate: new Date('1990-01-01'),
              gender: 'male',
            },
          },
        },
      ]);

      const result = await service.members(null, 'team-1', {});

      expect(result.viewerRole).toBe('none');
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        displayName: 'owner',
        realName: null,
        phone: null,
        birthDate: null,
        gender: null,
      });
    });

    it('members blocks non-members when public visibility is disabled', async () => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        ...teamRow({ membersVisible: false }),
        sport: { id: 'sport-1', name: 'Soccer' },
        region: null,
        profile: null,
        memberships: [],
        joinApplications: [],
        trustScore: null,
        ownerUser: { id: owner.id, profile: null },
      });

      await expect(service.members(null, 'team-1', {})).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'MEMBERS_VISIBILITY_DISABLED' }),
      });
      expect(prisma.v1TeamMembership.findMany).not.toHaveBeenCalled();
    });
  });

  // ─── removeMembership: owner 제거 불가 ──────────────────────────────────────

  it('removeMembership: owner 멤버십은 제거할 수 없다 → 409 STATE_CONFLICT', async () => {
    // owner가 본인을 제거하려 해도, 또는 다른 owner 역할도 동일
    const ownerMembership = membershipRow({ role: 'owner', userId: member.id });
    // getMembershipWithTeam(target) → owner 역할 멤버십, getManagementActor(caller) → owner 본인
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(ownerMembership) // getMembershipWithTeam (the target)
      .mockResolvedValueOnce({ role: 'owner' }); // getManagementActor (caller IS owner)

    // owner 멤버십 제거는 ConflictException(409, code=STATE_CONFLICT) — ForbiddenException 아님
    await expect(
      service.removeMembership(owner, 'mem-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'STATE_CONFLICT' }),
    });
  });

  // ─── removeMembership: 비-owner는 제거 불가 (getManagementActor) ──────────────────

  it('removeMembership: owner가 아닌 사용자는 멤버 제거를 시도해도 403', async () => {
    const targetMembership = membershipRow({ role: 'member', userId: member.id, userId2: 'target' });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(targetMembership) // getMembershipWithTeam
      .mockResolvedValueOnce(null);            // getManagementActor → not owner → throws

    await expect(
      service.removeMembership(manager, 'mem-1', {}),
    ).rejects.toThrow(ForbiddenException);
  });

  // ─── leaveTeam: 본인 self-leave ────────────────────────────────────────────

  it('leaveTeam: 마지막 active owner는 나갈 수 없다 → 409 LAST_OWNER_CANNOT_LEAVE', async () => {
    const ownerMembership = membershipRow({ role: 'owner', userId: owner.id, status: 'active' });
    prisma.v1Team.findFirst.mockResolvedValueOnce({
      ...teamRow(),
      memberships: [ownerMembership],
    });
    prisma.v1TeamMembership.count.mockResolvedValueOnce(0); // no other active owner

    await expect(
      service.leaveTeam(owner, 'team-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LAST_OWNER_CANNOT_LEAVE' }),
    });
    // R15-005: last-owner 체크는 $transaction 내부(row lock 하에서) 실행되어야 하며,
    // 실패 시 트랜잭션이 롤백되어 membership 업데이트는 발생하지 않는다.
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.v1TeamMembership.updateMany).not.toHaveBeenCalled();
  });

  it('leaveTeam: 다른 active owner가 있으면 owner도 나갈 수 있다', async () => {
    const ownerMembership = membershipRow({ id: 'mem-owner', role: 'owner', userId: owner.id, status: 'active' });
    prisma.v1Team.findFirst.mockResolvedValueOnce({
      ...teamRow(),
      memberships: [ownerMembership],
    });
    prisma.v1TeamMembership.count.mockResolvedValueOnce(1); // another active owner exists
    prisma.v1ChatRoom.findUnique.mockResolvedValueOnce(null); // no chat room
    prisma.v1TeamMembership.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.v1TeamMembership.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'mem-owner',
      teamId: 'team-1',
      status: 'left',
    });
    prisma.v1Team.update.mockResolvedValueOnce({ memberCount: 4, managerCount: 1 });

    const result = await service.leaveTeam(owner, 'team-1', {});

    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.v1TeamMembership.updateMany).toHaveBeenCalledWith({
      where: { id: 'mem-owner', teamId: 'team-1', status: 'active' },
      data: { status: 'left', leftAt: expect.any(Date) },
    });
    expect(result).toMatchObject({ membershipId: 'mem-owner', status: 'left', memberCount: 4 });
  });

  it('leaveTeam: 일반 멤버는 나가면 status=left + memberCount decrement + 채팅 참가자 정리', async () => {
    const memberMembership = membershipRow({
      id: 'mem-member',
      role: 'member',
      userId: member.id,
      status: 'active',
    });
    prisma.v1Team.findFirst.mockResolvedValueOnce({
      ...teamRow(),
      memberships: [memberMembership],
    });
    seedTeamChatRooms([
      { chatRoomId: 'room-1', userId: owner.id, status: 'active' },
      { chatRoomId: 'room-1', userId: manager.id, status: 'active' },
      { chatRoomId: 'room-1', userId: member.id, status: 'left' },
      { chatRoomId: 'room-2', userId: 'other-team-user', status: 'active' },
    ]);
    const order: string[] = [];
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => Promise<unknown>) => {
      const committed = await cb(prisma);
      order.push('commit');
      return committed;
    });
    realtime.emitToUser.mockImplementation((userId: string, event: string) => order.push(`${event}:${userId}`));
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValueOnce({ id: 'participant-1', status: 'active' });
    prisma.v1TeamMembership.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.v1TeamMembership.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'mem-member',
      teamId: 'team-1',
      status: 'left',
    });
    prisma.v1Team.update.mockResolvedValueOnce({ memberCount: 4, managerCount: 1 });
    prisma.v1TeamMembership.findMany.mockResolvedValueOnce([{ userId: owner.id }, { userId: manager.id }, { userId: member.id }]);

    const result = await service.leaveTeam(member, 'team-1', {});
    await new Promise(setImmediate);

    // 팀 채팅에 '나갔어요' 한 줄(H1-left) — 방의 마지막 메시지 시각도 옮긴다.
    expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ chatRoomId: 'room-1', body: '새멤버님이 나갔어요', messageType: 'system', systemEventType: 'left' }),
      }),
    );
    expect(prisma.v1ChatRoom.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'room-1' }) }));
    // 커밋 뒤에 그 방에 남은 참여자에게만 실시간으로 뜬다 — 다른 팀 방·나간 본인은 받지 않는다.
    expect(order).toEqual(['commit', `chat:message:${owner.id}`, `chat:message:${manager.id}`]);
    expect(chatMessageEmits()[0][2]).toEqual({
      messageId: 'system-line-1',
      roomId: 'room-1',
      content: '새멤버님이 나갔어요',
      status: 'sent',
      sentAt: expect.any(Date),
      senderUserId: member.id,
      messageType: 'system',
      systemEventType: 'left',
    });
    // 팀장·매니저에게만, 나간 본인은 빼고 — 지금 멤버 수를 싣는다.
    expect(notifications.emitNotificationToMany).toHaveBeenCalledWith([owner.id, manager.id], 'team_member_left', 'team-1', undefined, {
      vars: { team: '테스트팀', name: '새멤버', count: '4' },
    });
    expect(prisma.v1TeamMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teamId: 'team-1', status: 'active', role: { in: ['owner', 'manager'] } } }),
    );
    // 앞으로의 일정에서 떠난 사람의 참석·대기를 비운다.
    expect(prisma.v1ScheduleAttendance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: member.id, schedule: expect.objectContaining({ teamId: { in: ['team-1'] } }) }),
      }),
    );

    // owner-only 확인 경로(count/row lock)는 member에게는 호출되지 않는다
    expect(prisma.v1TeamMembership.count).not.toHaveBeenCalled();
    // The only raw statements are the chat room lock: the shared leave routine takes it, then the '나갔어요' line takes it again.
    expect((prisma.$queryRaw.mock.calls as Array<[string[]]>).map(([sql]) => sql.join('?').trim()))
      .toEqual(Array(2).fill(expect.stringContaining('FROM v1_chat_rooms WHERE id = ? FOR UPDATE')));
    expect(prisma.v1Team.update).toHaveBeenCalledWith({
      where: { id: 'team-1' },
      data: { memberCount: { decrement: 1 } },
    });
    expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalledWith({
      where: { id: 'participant-1', status: 'active' },
      data: { status: 'left', leftAt: expect.any(Date), pinnedAt: null, mutedUntil: null },
    });
    expect(result).toMatchObject({ membershipId: 'mem-member', status: 'left', memberCount: 4 });
    // 참가 명단 없이 팀원 기준으로 뛰는 리그 경기도 다시 계산한다(대회 명단 정리 0건이어도) — 이 트랜잭션은
    // 팀·멤버십 행을 쥐고 있어 경기를 잠그지 않고 후속 이벤트만 남긴다.
    const resync = prisma.$executeRaw.mock.calls.filter((call: unknown[]) => call[5] === 'COMPETITION_ROSTER_RESYNC');
    expect(resync.map((call: unknown[]) => JSON.parse(String(call[6])))).toEqual([{ scope: 'teamMembers', teamId: 'team-1' }]);
  });

  it('leaveTeam: manager가 나가면 tx 내부에서 재조회한 role로 managerCount를 decrement한다(바깥에서 읽은 stale role 무시)', async () => {
    // 바깥(tx 밖)에서 읽은 membership은 role='member'였지만, tx 내부 재조회(findUniqueOrThrow)는
    // role='manager'를 반환하도록 해 "바깥 role 대신 tx 내부 재조회 결과를 쓴다"를 직접 증명한다.
    const memberMembership = membershipRow({
      id: 'mem-manager',
      role: 'member',
      userId: member.id,
      status: 'active',
    });
    prisma.v1Team.findFirst.mockResolvedValueOnce({
      ...teamRow(),
      memberships: [memberMembership],
    });
    prisma.v1ChatRoom.findUnique.mockResolvedValueOnce(null);
    prisma.v1TeamMembership.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.v1TeamMembership.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'mem-manager',
      teamId: 'team-1',
      status: 'left',
      role: 'manager',
    });
    prisma.v1Team.update.mockResolvedValueOnce({ memberCount: 4, managerCount: 0 });

    await service.leaveTeam(member, 'team-1', {});

    expect(prisma.v1Team.update).toHaveBeenCalledWith({
      where: { id: 'team-1' },
      data: { memberCount: { decrement: 1 }, managerCount: { decrement: 1 } },
    });
  });

  it('leaveTeam: membership이 트랜잭션 중 이미 처리되면 409 CONCURRENT_UPDATE', async () => {
    const memberMembership = membershipRow({
      id: 'mem-member',
      role: 'member',
      userId: member.id,
      status: 'active',
    });
    prisma.v1Team.findFirst.mockResolvedValueOnce({
      ...teamRow(),
      memberships: [memberMembership],
    });
    // updateMany의 조건부 guard(where: status='active')가 0건을 매칭한 상황을 시뮬레이션
    // (동시 요청이 먼저 이 membership을 'left'로 바꿔버린 경우)
    prisma.v1TeamMembership.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      service.leaveTeam(member, 'team-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CONCURRENT_UPDATE' }),
    });
    expect(prisma.v1Team.update).not.toHaveBeenCalled();
  });

  it('leaveTeam: 팀에 소속되지 않은 사용자는 403', async () => {
    prisma.v1Team.findFirst.mockResolvedValueOnce({
      ...teamRow(),
      memberships: [],
    });

    await expect(
      service.leaveTeam(member, 'team-1', {}),
    ).rejects.toThrow(ForbiddenException);
  });

  // ─── changeMembershipRole: owner 역할을 일반 API로 변경 불가 ────────────────

  it('changeMembershipRole: 대상이 owner인 경우 역할 변경 불가 → 409 STATE_CONFLICT', async () => {
    const ownerTarget = membershipRow({ role: 'owner', userId: 'target-user', status: 'active' });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(ownerTarget) // getMembershipWithTeam
      .mockResolvedValueOnce({ role: 'owner' }); // getManagementActor (caller is owner)

    await expect(
      service.changeMembershipRole(owner, 'mem-target', { role: 'manager' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'STATE_CONFLICT' }),
    });
  });

  // ─── changeMembershipRole: 매니저 수 한도 초과 → 409 MANAGER_LIMIT_EXCEEDED ─

  it('changeMembershipRole: 매니저가 이미 5명일 때 member→manager 승격 불가 → 409 MANAGER_LIMIT_EXCEEDED', async () => {
    const memberTarget = membershipRow({
      role: 'member',
      userId: 'target-user',
      status: 'active',
      team: teamRow({ managerCount: 5 }),
    });

    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(memberTarget) // getMembershipWithTeam
      .mockResolvedValueOnce({ role: 'owner' }); // getManagementActor

    await expect(
      service.changeMembershipRole(owner, 'mem-target', { role: 'manager' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'MANAGER_LIMIT_EXCEEDED' }),
    });
  });

  it('changeMembershipRole: R15-004 — concurrent promotions bypass outer cap check → 409 MANAGER_LIMIT_EXCEEDED inside tx', async () => {
    // Outer check passes (managerCount=4), but by the time the transaction runs the
    // count is already at 5; the atomic updateMany returns count=0 → 409.
    const memberTarget = membershipRow({
      role: 'member',
      userId: 'target-user',
      status: 'active',
      team: teamRow({ managerCount: 4 }), // outer pre-check passes
    });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(memberTarget)
      .mockResolvedValueOnce({ role: 'owner' });
    // Inside the transaction: conditional updateMany finds managerCount >= 5 → returns 0
    prisma.v1Team.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      service.changeMembershipRole(owner, 'mem-target', { role: 'manager' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'MANAGER_LIMIT_EXCEEDED' }),
    });
    expect(prisma.v1TeamMembership.update).not.toHaveBeenCalled();
  });

  // ─── changeMembershipRole: 이미 같은 역할이면 no-op ──────────────────────────

  it('changeMembershipRole: 이미 manager인 멤버를 manager로 변경하면 DB 업데이트 없이 현재 상태 반환', async () => {
    const managerTarget = membershipRow({
      role: 'manager',
      userId: 'target-user',
      status: 'active',
      team: teamRow({ managerCount: 1 }),
    });

    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(managerTarget) // getMembershipWithTeam
      .mockResolvedValueOnce({ role: 'owner' }); // getManagementActor

    const result = await service.changeMembershipRole(owner, 'mem-1', { role: 'manager' });

    // No DB update was triggered
    expect(prisma.v1TeamMembership.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      membershipId: 'mem-1',
      role: 'manager',
    });
  });

  // ─── changeMembershipRole: R15-003 — concurrent ownership delegation ──────

  it('changeMembershipRole: R15-003 — concurrent ownership delegation → 409 CONCURRENT_UPDATE', async () => {
    // Target is a manager; caller claims to be owner. But inside the transaction,
    // updateMany finds the caller is no longer owner (already demoted) → 409.
    const managerTarget = membershipRow({
      id: 'mem-target',
      role: 'manager',
      userId: 'target-user',
      status: 'active',
      teamId: 'team-1',
    });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(managerTarget) // getMembershipWithTeam
      .mockResolvedValueOnce({ role: 'owner' }) // getManagementActor
      .mockResolvedValueOnce({ id: 'owner-mem', userId: owner.id, teamId: 'team-1' }); // findFirst(currentOwner)
    // Inside the transaction: owner was already demoted concurrently
    prisma.v1TeamMembership.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      service.changeMembershipRole(owner, 'mem-target', { role: 'owner' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CONCURRENT_UPDATE' }),
    });
    expect(prisma.v1Team.update).not.toHaveBeenCalled();
  });

  // ─── 역할 변경 알림(H1-roles) ─────────────────────────────────────────────

  describe('역할 변경 알림', () => {
    const flush = () => new Promise(setImmediate);

    function arrangeRoleChange(fromRole: 'member' | 'manager') {
      prisma.v1TeamMembership.findFirst
        .mockResolvedValueOnce(membershipRow({ id: 'mem-t', role: fromRole, userId: 'target-user', team: teamRow({ name: '마포 FC', managerCount: 2 }) }))
        .mockResolvedValueOnce({ role: 'owner' });
      prisma.v1Team.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1Team.findUniqueOrThrow.mockResolvedValue(teamRow({ managerCount: 3 }));
      prisma.v1Team.update.mockResolvedValue(teamRow({ managerCount: 1 }));
      prisma.v1TeamMembership.update.mockResolvedValue({ id: 'mem-t', teamId: 'team-1', role: fromRole === 'member' ? 'manager' : 'member' });
    }

    it('매니저로 지정하면 지정된 본인에게만 "매니저가 되었어요"', async () => {
      arrangeRoleChange('member');
      await service.changeMembershipRole(owner, 'mem-t', { role: 'manager' });

      expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
      expect(notifications.emitNotification).toHaveBeenCalledWith('target-user', 'team_manager_assigned', 'team-1', undefined, {
        vars: { team: '마포 FC' },
      });
    });

    it('멤버로 내리면 본인에게 "매니저에서 멤버로 바뀌었어요"', async () => {
      arrangeRoleChange('manager');
      await service.changeMembershipRole(owner, 'mem-t', { role: 'member' });

      expect(notifications.emitNotification).toHaveBeenCalledWith('target-user', 'team_manager_revoked', 'team-1', undefined, {
        vars: { team: '마포 FC' },
      });
    });

    it('팀장을 넘기면 새 팀장과 나머지 매니저가 받고, 넘긴 본인은 받지 않는다', async () => {
      prisma.v1TeamMembership.findFirst
        .mockResolvedValueOnce(membershipRow({ id: 'mem-new', role: 'manager', userId: 'new-owner', team: teamRow({ name: '마포 FC' }) }))
        .mockResolvedValueOnce({ role: 'owner' })
        .mockResolvedValueOnce({ id: 'mem-owner', userId: owner.id, teamId: 'team-1' });
      prisma.v1TeamMembership.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1TeamMembership.update.mockResolvedValue({ id: 'mem-new', teamId: 'team-1', role: 'owner' });
      prisma.v1Team.update.mockResolvedValue(teamRow());
      // 발송 시점의 매니저: 방금 내려온 전 팀장 + 다른 매니저 한 명
      prisma.v1TeamMembership.findMany.mockResolvedValue([{ userId: owner.id }, { userId: 'manager-2' }]);
      prisma.v1User.findUnique.mockResolvedValue({ profile: { nickname: '새팀장', displayName: null } });

      await service.changeMembershipRole(owner, 'mem-new', { role: 'owner' });
      await flush();

      expect(notifications.emitNotification).toHaveBeenCalledWith('new-owner', 'team_owner_received', 'team-1', undefined, {
        vars: { team: '마포 FC' },
      });
      expect(notifications.emitNotificationToMany).toHaveBeenCalledWith(['manager-2'], 'team_owner_changed', 'team-1', undefined, {
        vars: { team: '마포 FC', name: '새팀장' },
      });
    });
  });

  // ─── approveJoinApplication: 닫힌 팀에는 승인 불가 → 409 STATE_CONFLICT ──────

  it('approveJoinApplication: joinPolicy=closed 팀은 신청 승인 불가 → 409 STATE_CONFLICT', async () => {
    const closedTeamApplication = applicationRow({
      status: 'requested',
      team: teamRow({ joinPolicy: 'closed', status: 'active' }),
    });

    // assertManagerOrOwner: caller is manager
    prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ id: 'mgr-mem' });
    prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(closedTeamApplication);

    await expect(
      service.approveJoinApplication(manager, 'app-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'STATE_CONFLICT' }),
    });
    // Critically: the transaction must NOT have run
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('approveJoinApplication: full team cannot approve a requested application', async () => {
    const application = applicationRow({
      status: 'requested',
      team: teamRow({ joinPolicy: 'approval_required', status: 'active', memberCount: 5 }),
    });

    prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(application);
    prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ id: 'manager-mem', role: 'manager' });
    prisma.v1Team.findUniqueOrThrow.mockResolvedValueOnce(teamRow({ memberCount: 5, profile: { memberGoalCount: 5 } }));

    await expect(
      service.approveJoinApplication(manager, 'app-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TEAM_FULL' }),
    });
    // 트랜잭션 안에서 던지므로 승인 표시는 되돌려지고, 팀원은 늘지 않는다.
    expect(prisma.v1TeamMembership.upsert).not.toHaveBeenCalled();
    expect(prisma.v1Team.update).not.toHaveBeenCalled();
  });

  // ─── approveJoinApplication: 이미 처리된 신청 → 409 STATE_CONFLICT ───────────

  it('approveJoinApplication: 이미 approved인 신청은 다시 승인 불가 → 409 STATE_CONFLICT', async () => {
    const alreadyApproved = applicationRow({
      status: 'approved',
      team: teamRow({ joinPolicy: 'approval_required', status: 'active' }),
    });

    prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ id: 'mgr-mem' }); // assertManagerOrOwner
    prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(alreadyApproved);

    await expect(
      service.approveJoinApplication(manager, 'app-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'STATE_CONFLICT' }),
    });
  });

  it('approveJoinApplication: requested 신청 승인 → 멤버십/팀 채팅 참가자를 upsert로 활성화', async () => {
    const application = applicationRow({
      status: 'requested',
      team: teamRow({ joinPolicy: 'approval_required', status: 'active', memberCount: 5 }),
    });
    const membership = membershipRow({
      id: 'new-member-mem',
      teamId: application.teamId,
      userId: application.applicantUserId,
      role: 'member',
      status: 'active',
    });

    prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(application);
    prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ id: 'manager-mem', role: 'manager' });
    prisma.v1TeamJoinApplication.update.mockResolvedValue({ ...application, status: 'approved' });
    prisma.v1TeamMembership.findUnique.mockResolvedValue(null);
    prisma.v1TeamMembership.upsert.mockResolvedValue(membership);
    prisma.v1Team.update.mockResolvedValue(teamRow({ memberCount: 6 }));
    prisma.v1ChatRoom.findUnique.mockResolvedValue(null);
    prisma.v1ChatRoom.upsert.mockResolvedValue({ id: 'team-room-1' });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue(null);
    prisma.v1ChatRoomParticipant.upsert.mockResolvedValue({ id: 'team-room-participant-1' });
    prisma.v1StatusChangeLog.create.mockResolvedValue({ id: 'chat-log-1' });
    prisma.v1StatusChangeLog.createMany.mockResolvedValue({ count: 2 });

    const result = await service.approveJoinApplication(manager, application.id, { note: '환영합니다.' });

    expect(result).toMatchObject({
      applicationId: application.id,
      status: 'approved',
      joinState: 'member',
      membershipId: 'new-member-mem',
      memberCount: 6,
    });
    expect(prisma.v1TeamMembership.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { teamId_userId: { teamId: application.teamId, userId: application.applicantUserId } },
      }),
    );
    expect(prisma.v1ChatRoom.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { teamId: application.teamId },
        create: { teamId: application.teamId, status: 'active' },
      }),
    );
    expect(prisma.v1ChatRoomParticipant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { chatRoomId_userId: { chatRoomId: 'team-room-1', userId: application.applicantUserId } },
      }),
    );
    expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalledWith({
      where: { id: 'team-room-participant-1', status: 'active', visibleFromAt: null },
      data: { visibleFromAt: expect.any(Date) },
    });
    expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        chatRoomId: 'team-room-1',
        senderUserId: application.applicantUserId,
        body: '새멤버님이 들어왔어요',
        messageType: 'system',
        systemEventType: 'joined',
      }),
      select: { id: true, body: true, sentAt: true },
    });
    expect(notifications.emitNotification).toHaveBeenCalledWith(
      application.applicantUserId,
      'team_join_application_accepted',
      application.teamId,
      '"테스트팀" 팀 가입이 승인됐어요.',
    );
    // 처리한 신청은 팀장·매니저의 가입 신청 줄에서 빠진다(남은 건수로 다시 센다).
    expect(notifications.refreshTeamJoinApplicationsLine).toHaveBeenCalledWith(application.teamId, 'recount');
    // 새 팀원은 팀원 기준(폴백) 리그 경기 명단에 후속 이벤트로 들어간다.
    const resync = prisma.$executeRaw.mock.calls.filter((call: unknown[]) => call[5] === 'COMPETITION_ROSTER_RESYNC');
    expect(resync.map((call: unknown[]) => JSON.parse(String(call[6])))).toEqual([
      { scope: 'teamMembers', teamId: application.teamId },
    ]);
  });

  describe('approveJoinApplication: 팀 채팅에 다시 들어올 때', () => {
    const arrangeApproval = (existing: { id: string; status: 'active' | 'left' }) => {
      const application = applicationRow({
        status: 'requested',
        team: teamRow({ joinPolicy: 'approval_required', status: 'active', memberCount: 5 }),
      });
      prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(application);
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ id: 'manager-mem', role: 'manager' });
      prisma.v1TeamJoinApplication.update.mockResolvedValue({ ...application, status: 'approved' });
      prisma.v1TeamMembership.findUnique.mockResolvedValue(null);
      prisma.v1TeamMembership.upsert.mockResolvedValue(membershipRow({ teamId: application.teamId, userId: application.applicantUserId, role: 'member', status: 'active' }));
      prisma.v1Team.update.mockResolvedValue(teamRow({ memberCount: 6 }));
      prisma.v1ChatRoom.upsert.mockResolvedValue({ id: 'team-room-1' });
      prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue(existing);
      prisma.v1ChatRoomParticipant.upsert.mockResolvedValue({ id: existing.id });
      prisma.v1StatusChangeLog.create.mockResolvedValue({ id: 'chat-log-1' });
      return application;
    };
    const participantUpdate = () => (prisma.v1ChatRoomParticipant.upsert.mock.calls[0][0] as { update: Record<string, unknown> }).update;

    it('나가 있던 행은 이전 고정·알림 끄기·읽은 위치 없이 다시 시작한다', async () => {
      const application = arrangeApproval({ id: 'team-room-participant-1', status: 'left' });

      await service.approveJoinApplication(manager, application.id, {});

      expect(participantUpdate()).toEqual({
        status: 'active', leftAt: null, lastReadMessageId: null, visibleFromAt: null, pinnedAt: null, mutedUntil: null,
      });
    });

    it('이미 참여 중인 행의 고정·알림 끄기는 건드리지 않는다', async () => {
      const application = arrangeApproval({ id: 'team-room-participant-1', status: 'active' });

      await service.approveJoinApplication(manager, application.id, {});

      expect(participantUpdate()).toEqual({ status: 'active', leftAt: null });
    });
  });

  // ─── withdrawJoinApplication: 본인이 아닌 사용자가 철회 불가 → 403 ───────────

  it('withdrawJoinApplication: 신청자 본인이 아닌 사용자가 철회 시도하면 403 PERMISSION_DENIED', async () => {
    const otherUsersApplication = applicationRow({
      applicantUserId: 'someone-else',
      status: 'requested',
    });

    prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(otherUsersApplication);

    await expect(
      service.withdrawJoinApplication(member, 'app-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
    // Verify the correct exception type
    await prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(otherUsersApplication);
    await expect(
      service.withdrawJoinApplication(member, 'app-1', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ─── withdrawJoinApplication: 이미 withdrawn → 409 ALREADY_PROCESSED ────────

  it('withdrawJoinApplication: 이미 withdrawn 상태인 신청 재철회 시도 → 409 ALREADY_PROCESSED', async () => {
    const withdrawnApp = applicationRow({
      applicantUserId: member.id,
      status: 'withdrawn',
    });

    prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(withdrawnApp);

    await expect(
      service.withdrawJoinApplication(member, 'app-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ALREADY_PROCESSED' }),
    });
  });

  // ─── createJoinApplication: 계정 정지 시 신청 불가 → 403 PERMISSION_DENIED ──

  it('createJoinApplication: 정지된 계정(suspended)은 팀 가입 신청 불가 → 403 PERMISSION_DENIED', async () => {
    // assertActiveAccount throws before any DB call
    await expect(
      service.createJoinApplication(suspended, 'team-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
    // Crucially: no DB queries were made
    expect(prisma.v1Team.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1TeamJoinApplication.findFirst).not.toHaveBeenCalled();
  });

  // ─── createJoinApplication: 닫힌 팀 신청 → 409 JOIN_CLOSED ──────────────────

  it('createJoinApplication: joinPolicy=closed 팀에 가입 신청 → 409 JOIN_CLOSED', async () => {
    const closedTeam = {
      ...teamRow({ joinPolicy: 'closed' }),
      sport: { id: 's-1', name: '풋살' },
      region: null,
      profile: null,
      memberships: [],
      joinApplications: [],
      trustScore: null,
      ownerUser: { id: owner.id, profile: null },
    };

    prisma.v1Team.findFirst.mockResolvedValueOnce(closedTeam);

    await expect(
      service.createJoinApplication(member, 'team-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'JOIN_CLOSED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('createJoinApplication: full team cannot receive join applications', async () => {
    const fullTeam = {
      ...teamRow({ joinPolicy: 'approval_required', memberCount: 5 }),
      sport: { id: 's-1', name: 'sport' },
      region: null,
      profile: { memberGoalCount: 5 },
      memberships: [],
      joinApplications: [],
      trustScore: null,
      ownerUser: { id: owner.id, profile: null },
    };

    prisma.v1Team.findFirst.mockResolvedValueOnce(fullTeam);

    await expect(
      service.createJoinApplication(member, 'team-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TEAM_FULL' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('createJoinApplication: 팀장·매니저의 가입 신청 줄을 새 신청으로 올린다(H1-join-burst)', async () => {
    const openTeam = {
      ...teamRow({ joinPolicy: 'approval_required', memberCount: 5 }),
      sport: { id: 's-1', name: 'sport' },
      region: null,
      profile: { memberGoalCount: 10 },
      memberships: [
        {
          id: 'owner-mem',
          userId: owner.id,
          teamId: 'team-1',
          role: 'owner',
          status: 'active',
          joinedAt: new Date('2026-01-01'),
          user: { profile: { nickname: 'owner', displayName: null, profileImageUrl: null } },
        },
      ],
      joinApplications: [],
      trustScore: null,
      ownerUser: { id: owner.id, profile: null },
    };
    const createdApplication = applicationRow({
      id: 'app-new',
      teamId: 'team-1',
      applicantUserId: member.id,
      status: 'requested',
    });

    prisma.v1Team.findFirst.mockResolvedValueOnce(openTeam);
    prisma.v1TeamJoinApplication.create.mockResolvedValueOnce(createdApplication);
    prisma.v1StatusChangeLog.create.mockResolvedValueOnce({ id: 'log-1' });

    const result = await service.createJoinApplication(member, 'team-1', {
      message: 'I want to join.',
    });

    expect(result).toMatchObject({
      applicationId: 'app-new',
      teamId: 'team-1',
      status: 'requested',
      joinState: 'requested',
    });
    expect(notifications.refreshTeamJoinApplicationsLine).toHaveBeenCalledWith('team-1', 'arrival');
    expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
  });


  // ─── createJoinApplication: 이미 멤버인 경우 → 409 ALREADY_MEMBER ──────────

  it('createJoinApplication: 이미 팀 멤버인 사용자가 가입 신청 → 409 ALREADY_MEMBER', async () => {
    const teamWithActiveMembership = {
      ...teamRow({ joinPolicy: 'approval_required' }),
      sport: { id: 's-1', name: '풋살' },
      region: null,
      profile: null,
      memberships: [
        {
          id: 'mem-existing',
          userId: member.id,
          teamId: 'team-1',
          role: 'member',
          status: 'active',
          joinedAt: new Date('2026-01-01'),
          user: { profile: { nickname: '테스트유저', displayName: null, profileImageUrl: null } },
        },
      ],
      joinApplications: [],
      trustScore: null,
      ownerUser: { id: owner.id, profile: null },
    };

    prisma.v1Team.findFirst.mockResolvedValueOnce(teamWithActiveMembership);

    await expect(
      service.createJoinApplication(member, 'team-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ALREADY_MEMBER' }),
    });
  });

  // ─── rejectJoinApplication: 비-매니저 거절 시도 → 403 ───────────────────────

  it('rejectJoinApplication: 일반 멤버(member)가 신청 거절 시도 → 403 PERMISSION_DENIED', async () => {
    // assertManagerOrOwner: findFirst returns null → not a manager/owner
    prisma.v1TeamMembership.findFirst.mockResolvedValueOnce(null);
    prisma.v1TeamJoinApplication.findFirst.mockResolvedValueOnce(applicationRow());

    await expect(
      service.rejectJoinApplication(member, 'app-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // ─── removeMembership: 비활성 멤버십 제거 → 409 ALREADY_PROCESSED ────────────

  it('removeMembership: 이미 inactive(left) 상태인 멤버십 제거 시도 → 409 ALREADY_PROCESSED', async () => {
    const inactiveMembership = membershipRow({
      role: 'member',
      userId: 'target-user',
      status: 'left',
    });

    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(inactiveMembership) // getMembershipWithTeam
      .mockResolvedValueOnce({ role: 'owner' }); // getManagementActor

    await expect(
      service.removeMembership(owner, 'mem-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ALREADY_PROCESSED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // ─── manager 권한 확장: member 대상은 관리 가능, 다른 manager/owner 는 불가 ────

  it('changeMembershipRole: manager가 member를 manager로 승격할 수 있다 (member 대상 관리 허용)', async () => {
    const memberTarget = membershipRow({
      role: 'member',
      userId: 'target-user',
      status: 'active',
      team: teamRow({ managerCount: 1 }),
    });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(memberTarget) // getMembershipWithTeam (target)
      .mockResolvedValueOnce({ role: 'manager' }); // getManagementActor (caller is manager)
    // R15-004: atomic cap check via updateMany (count < 5)
    prisma.v1Team.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.v1Team.findUniqueOrThrow.mockResolvedValueOnce({ id: 'team-1', managerCount: 2 });
    prisma.v1TeamMembership.update.mockResolvedValue({
      id: 'mem-1',
      teamId: 'team-1',
      role: 'manager',
    });

    const result = await service.changeMembershipRole(manager, 'mem-1', { role: 'manager' });

    expect(prisma.v1TeamMembership.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { role: 'manager' } }),
    );
    expect(result).toMatchObject({ role: 'manager', managerCount: 2 });
  });

  it('changeMembershipRole: manager는 다른 manager의 역할을 변경할 수 없다 → 403 PERMISSION_DENIED', async () => {
    const managerTarget = membershipRow({
      role: 'manager',
      userId: 'other-manager',
      status: 'active',
      team: teamRow({ managerCount: 2 }),
    });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(managerTarget) // getMembershipWithTeam (target)
      .mockResolvedValueOnce({ role: 'manager' }); // getManagementActor (caller is manager)

    await expect(
      service.changeMembershipRole(manager, 'mem-1', { role: 'member' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('removeMembership: manager가 member를 추방할 수 있다 (member 대상 관리 허용)', async () => {
    const memberTarget = membershipRow({
      role: 'member',
      userId: 'target-user',
      status: 'active',
    });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(memberTarget) // getMembershipWithTeam (target)
      .mockResolvedValueOnce({ role: 'manager' }); // getManagementActor (caller is manager)
    prisma.v1TeamMembership.update.mockResolvedValue({
      id: 'mem-1',
      teamId: 'team-1',
      status: 'removed',
    });
    prisma.v1Team.update.mockResolvedValue({ memberCount: 4 });
    prisma.v1ChatRoom.findUnique.mockResolvedValue(null); // 채팅방 없음 → 참가자 정리 early-return

    const result = await service.removeMembership(manager, 'mem-1', {});

    expect(prisma.v1TeamMembership.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'removed',
          leftAt: expect.any(Date),
          removedByUserId: manager.id,
        }),
      }),
    );
    expect(result).toMatchObject({ status: 'removed', memberCount: 4 });
    // 내보내진 본인에게만, 이유 없이 — 내보낸 매니저에게는 가지 않는다(H1-removed).
    expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
    expect(notifications.emitNotification).toHaveBeenCalledWith('target-user', 'team_membership_removed', 'team-1', undefined, {
      vars: { team: '테스트팀' },
    });
    // 앞으로의 일정에서 떠난 사람의 참석·대기를 비운다.
    expect(prisma.v1ScheduleAttendance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'target-user', schedule: expect.objectContaining({ teamId: { in: ['team-1'] } }) }),
      }),
    );
  });

  it('removeMembership: 팀 채팅에는 탈퇴와 같은 "나갔어요" 줄만 남는다 — 내보냈다는 사실을 드러내지 않는다', async () => {
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(membershipRow({ role: 'member', userId: 'target-user' }))
      .mockResolvedValueOnce({ role: 'owner' });
    prisma.v1TeamMembership.update.mockResolvedValue({ id: 'mem-1', teamId: 'team-1', status: 'removed' });
    prisma.v1Team.update.mockResolvedValue({ memberCount: 4 });
    seedTeamChatRooms([
      { chatRoomId: 'room-1', userId: owner.id, status: 'active' },
      { chatRoomId: 'room-1', userId: member.id, status: 'active' },
      { chatRoomId: 'room-1', userId: 'target-user', status: 'left' },
      { chatRoomId: 'room-2', userId: 'other-team-user', status: 'active' },
    ]);
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'participant-t', status: 'active' });
    prisma.v1User.findUnique.mockResolvedValue({ profile: { nickname: '선수14', displayName: null } });

    await service.removeMembership(owner, 'mem-1', {});
    await new Promise(setImmediate);

    expect(prisma.v1ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(prisma.v1ChatMessage.create.mock.calls[0][0].data).toMatchObject({
      chatRoomId: 'room-1',
      senderUserId: 'target-user',
      body: '선수14님이 나갔어요',
      systemEventType: 'left',
    });
    // 내보낸 팀장을 포함해 방에 남은 참여자에게 같은 줄이 실시간으로 — 다른 팀 방엔 가지 않는다.
    const emits = chatMessageEmits();
    expect(emits.map((call: unknown[]) => call[0])).toEqual([owner.id, member.id]);
    expect(emits[0][2]).toMatchObject({ roomId: 'room-1', content: '선수14님이 나갔어요', systemEventType: 'left' });
  });

  describe('팀 채팅에서 나가는 참여자 행', () => {
    const seedRooms = (target: string, targetStatus: 'active' | 'left') => {
      seedTeamChatRooms([
        { chatRoomId: 'room-1', userId: owner.id, status: 'active' },
        { chatRoomId: 'room-1', userId: target, status: targetStatus },
        { chatRoomId: 'room-2', userId: 'other-team-user', status: 'active' },
      ]);
      prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'participant-t', status: targetStatus });
    };
    const readRows = () => realtime.emitToUser.mock.calls.filter((call: unknown[]) => call[1] === 'notification:read');
    const leaveTeamAs = (user: typeof member) => {
      prisma.v1Team.findFirst.mockResolvedValueOnce({ ...teamRow(), memberships: [membershipRow({ id: 'mem-member', role: 'member', userId: user.id, status: 'active' })] });
      prisma.v1TeamMembership.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.v1TeamMembership.findUniqueOrThrow.mockResolvedValueOnce({ id: 'mem-member', teamId: 'team-1', status: 'left' });
      prisma.v1Team.update.mockResolvedValueOnce({ memberCount: 4, managerCount: 1 });
      prisma.v1TeamMembership.findMany.mockResolvedValueOnce([{ userId: owner.id }]);
      return service.leaveTeam(user, 'team-1', {});
    };
    const removeMemberOf = (userId: string) => {
      prisma.v1TeamMembership.findFirst
        .mockResolvedValueOnce(membershipRow({ role: 'member', userId }))
        .mockResolvedValueOnce({ role: 'owner' });
      prisma.v1TeamMembership.update.mockResolvedValue({ id: 'mem-1', teamId: 'team-1', status: 'removed' });
      prisma.v1Team.update.mockResolvedValue({ memberCount: 4 });
      return service.removeMembership(owner, 'mem-1', {});
    };

    it('자진 탈퇴: 고정·알림 끄기를 지우고 그 팀 방의 안 읽은 채팅 알림만 읽는다', async () => {
      seedRooms(member.id, 'active');
      prisma.v1Notification.updateMany.mockResolvedValue({ count: 2 });

      await leaveTeamAs(member);

      expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalledWith({
        where: { id: 'participant-t', status: 'active' },
        data: { status: 'left', leftAt: expect.any(Date), pinnedAt: null, mutedUntil: null },
      });
      expect(prisma.v1Notification.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1Notification.updateMany).toHaveBeenCalledWith({
        where: { recipientUserId: member.id, targetType: 'chat', targetId: 'room-1', readAt: null },
        data: { readAt: expect.any(Date) },
      });
      expect(readRows()).toEqual([[member.id, 'notification:read', { targetType: 'chat', targetId: 'room-1', count: 2 }]]);
    });

    it('추방: 같은 절차로 내보낸다 — 알림은 내보내진 사람의 것만 읽는다', async () => {
      seedRooms('target-user', 'active');
      prisma.v1Notification.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1User.findUnique.mockResolvedValue({ profile: { nickname: '선수14', displayName: null } });

      await removeMemberOf('target-user');

      expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalledWith({
        where: { id: 'participant-t', status: 'active' },
        data: { status: 'left', leftAt: expect.any(Date), pinnedAt: null, mutedUntil: null },
      });
      expect(prisma.v1Notification.updateMany).toHaveBeenCalledWith({
        where: { recipientUserId: 'target-user', targetType: 'chat', targetId: 'room-1', readAt: null },
        data: { readAt: expect.any(Date) },
      });
      expect(readRows()).toEqual([['target-user', 'notification:read', { targetType: 'chat', targetId: 'room-1', count: 1 }]]);
    });

    it('이미 나가 있던 행이면 아무것도 쓰지 않고 읽지도 알리지도 않는다', async () => {
      seedRooms(member.id, 'left');

      await leaveTeamAs(member);

      expect(prisma.v1ChatRoomParticipant.updateMany).not.toHaveBeenCalled();
      expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
      expect(readRows()).toEqual([]);
    });
  });

  it('removeMembership: manager는 다른 manager를 추방할 수 없다 → 403 PERMISSION_DENIED', async () => {
    const managerTarget = membershipRow({
      role: 'manager',
      userId: 'other-manager',
      status: 'active',
    });
    prisma.v1TeamMembership.findFirst
      .mockResolvedValueOnce(managerTarget) // getMembershipWithTeam (target)
      .mockResolvedValueOnce({ role: 'manager' }); // getManagementActor (caller is manager)

    await expect(
      service.removeMembership(manager, 'mem-1', {}),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // ════════════════════════════════════════════════════════════════════════════
  // 팀 멤버 초대 (createInvitation / acceptInvitation / declineInvitation / cancelInvitation)
  // ════════════════════════════════════════════════════════════════════════════

  // ─── createInvitation ───────────────────────────────────────────────────────

  describe('createInvitation', () => {
    /** 공통 성공 셋업: manager 권한 + 활성 팀 + 등록된 이메일 + 기존 초대 없음 */
    function setupCreateInvitationSuccess(callerRole: 'owner' | 'manager' = 'manager') {
      // assertManagerOrOwner → getManagementActor
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: callerRole });
      // v1Team.findFirst (팀 조회)
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        id: 'team-1',
        name: '테스트팀',
        status: 'active',
      });
      // v1User.findUnique (초대할 이메일 → 유저 조회)
      prisma.v1User.findUnique.mockResolvedValueOnce({ id: invitee.id });
      // v1TeamMembership.findUnique (기존 멤버 여부)
      prisma.v1TeamMembership.findUnique.mockResolvedValueOnce(null);
      // v1TeamInvitation.findFirst (대기 중 초대 여부)
      prisma.v1TeamInvitation.findFirst.mockResolvedValueOnce(null);
    }

    it('비멤버 이메일 초대 성공 → invitationId 반환 + alreadyInvited=false', async () => {
      setupCreateInvitationSuccess();
      prisma.v1TeamInvitation.create.mockResolvedValueOnce({
        id: 'inv-new',
        status: 'pending',
      });

      const result = await service.createInvitation(
        manager,
        'team-1',
        { invitedEmail: invitee.email },
      );

      expect(result.invitationId).toBe('inv-new');
      expect(result.status).toBe('pending');
      expect(result.alreadyInvited).toBe(false);
      expect(prisma.v1TeamInvitation.create).toHaveBeenCalledTimes(1);
    });

    it('대소문자가 섞인 이메일도 저장된 표준형으로 계정을 찾는다', async () => {
      setupCreateInvitationSuccess();
      prisma.v1TeamInvitation.create.mockResolvedValueOnce({ id: 'inv-case', status: 'pending' });

      await service.createInvitation(
        manager,
        'team-1',
        { invitedEmail: 'Owner@Teameet.Co.Kr' },
      );

      expect(prisma.v1User.findUnique).toHaveBeenCalledWith({
        where: { email: 'owner@teameet.co.kr' },
        select: { id: true },
      });
    });

    it('존재하지 않는 이메일 초대 → 404 USER_NOT_FOUND', async () => {
      // assertManagerOrOwner → getManagementActor
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'owner' });
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        id: 'team-1', name: '팀', status: 'active',
      });
      // 이메일에 해당하는 유저 없음
      prisma.v1User.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.createInvitation(owner, 'team-1', { invitedEmail: 'nobody@unknown.com' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'USER_NOT_FOUND' }),
      });
      // 초대 레코드는 생성되지 않아야 함
      expect(prisma.v1TeamInvitation.create).not.toHaveBeenCalled();
    });

    it('이미 active 멤버 초대 → 409 ALREADY_MEMBER', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'owner' });
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        id: 'team-1', name: '팀', status: 'active',
      });
      prisma.v1User.findUnique.mockResolvedValueOnce({ id: invitee.id });
      // 기존 active 멤버십 존재
      prisma.v1TeamMembership.findUnique.mockResolvedValueOnce({ status: 'active' });

      await expect(
        service.createInvitation(owner, 'team-1', { invitedEmail: invitee.email }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'ALREADY_MEMBER' }),
      });
      expect(prisma.v1TeamInvitation.create).not.toHaveBeenCalled();
    });

    it('정원이 찬 팀은 초대를 보낼 수 없다 → 409 TEAM_FULL', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'owner' });
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        id: 'team-1',
        name: '팀',
        status: 'active',
        memberCount: 5,
        profile: { memberGoalCount: 5 },
      });

      await expect(
        service.createInvitation(owner, 'team-1', { invitedEmail: invitee.email }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'TEAM_FULL' }),
      });
      expect(prisma.v1User.findUnique).not.toHaveBeenCalled();
      expect(prisma.v1TeamInvitation.create).not.toHaveBeenCalled();
    });

    it('manager 권한으로 초대 가능 (owner 가 아니어도 성공)', async () => {
      setupCreateInvitationSuccess('manager');
      prisma.v1TeamInvitation.create.mockResolvedValueOnce({
        id: 'inv-mgr',
        status: 'pending',
      });

      const result = await service.createInvitation(
        manager,
        'team-1',
        { invitedEmail: invitee.email },
      );

      expect(result.alreadyInvited).toBe(false);
      expect(result.invitationId).toBe('inv-mgr');
    });

    it('일반 멤버(member)는 초대할 수 없다 → 403 PERMISSION_DENIED', async () => {
      // getManagementActor → null (member 는 owner/manager 가 아님)
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.createInvitation(
          { ...member, accountStatus: 'active', onboardingStatus: 'completed' },
          'team-1',
          { invitedEmail: invitee.email },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      });
      expect(prisma.v1TeamInvitation.create).not.toHaveBeenCalled();
    });

    it('이미 pending 인 초대 재시도 → alreadyInvited=true (트랜잭션·생성 skip)', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'owner' });
      prisma.v1Team.findFirst.mockResolvedValueOnce({
        id: 'team-1', name: '팀', status: 'active',
      });
      prisma.v1User.findUnique.mockResolvedValueOnce({ id: invitee.id });
      prisma.v1TeamMembership.findUnique.mockResolvedValueOnce(null);
      // 대기 중 초대가 이미 있다
      prisma.v1TeamInvitation.findFirst.mockResolvedValueOnce({ id: 'inv-existing' });

      const result = await service.createInvitation(
        owner,
        'team-1',
        { invitedEmail: invitee.email },
      );

      expect(result.alreadyInvited).toBe(true);
      expect(result.invitationId).toBe('inv-existing');
      // DB 변경 없어야 함
      expect(prisma.v1TeamInvitation.create).not.toHaveBeenCalled();
      expect(prisma.v1TeamInvitation.update).not.toHaveBeenCalled();
    });
  });

  // ─── acceptInvitation ───────────────────────────────────────────────────────

  describe('acceptInvitation', () => {
    function mockMissingChatParticipant() {
      prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue(null);
    }

    it('full team cannot accept a pending invitation', async () => {
      const inv = invitationRow({
        invitedUserId: invitee.id,
        status: 'pending',
        team: { id: 'team-1', name: '테스트팀', status: 'active', memberCount: 5, profile: { memberGoalCount: 5 } },
      });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);

      await expect(service.acceptInvitation(invitee, 'inv-1')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'TEAM_FULL' }),
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('초대받은 본인이 수락 → membership active + memberCount increment', async () => {
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'pending' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);

      // 트랜잭션 내부
      // R15-002: updateMany with conditional status check
      prisma.v1TeamInvitation.updateMany.mockResolvedValueOnce({ count: 1 });
      // findUniqueOrThrow returns the accepted invitation
      prisma.v1TeamInvitation.findUniqueOrThrow.mockResolvedValueOnce({ id: 'inv-1', status: 'accepted' });
      // v1TeamMembership.findUnique (wasActive 체크) → 기존 멤버십 없음
      prisma.v1TeamMembership.findUnique.mockResolvedValueOnce(null);
      // upsert → 새 멤버십 생성
      prisma.v1TeamMembership.upsert.mockResolvedValueOnce({
        id: 'mem-new',
        teamId: 'team-1',
        userId: invitee.id,
        role: 'member',
        status: 'active',
        joinedAt: new Date(),
      });
      // memberCount increment
      prisma.v1Team.update.mockResolvedValueOnce({ id: 'team-1', memberCount: 6 });
      prisma.v1StatusChangeLog.createMany.mockResolvedValue({ count: 1 });
      mockMissingChatParticipant();
      seedTeamChatRooms([
        { chatRoomId: 'room-1', userId: manager.id, status: 'active' },
        { chatRoomId: 'room-1', userId: invitee.id, status: 'active' },
        { chatRoomId: 'room-2', userId: 'other-team-user', status: 'active' },
      ]);

      const result = await service.acceptInvitation(invitee, 'inv-1');
      await new Promise(setImmediate);

      expect(result.status).toBe('accepted');
      expect(result.alreadyProcessed).toBe(false);
      expect(result.membershipId).toBe('mem-new');
      // 그 초대의 도착 알림만 — 초대 행의 updatedAt(보낸 시각) 이후 것을 '수락했어요'로 바꾼다(W2-V5·V7).
      expect(notifications.markTeamInvitationHandled).toHaveBeenCalledWith({
        userId: invitee.id,
        teamId: 'team-1',
        teamName: '테스트팀',
        sentAt: new Date('2026-06-10T09:00:00Z'),
        result: 'accepted',
      });
      // memberCount increment 가 호출됐어야 함
      expect(prisma.v1Team.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ memberCount: { increment: 1 } }),
        }),
      );
      expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalledWith({
        where: { id: 'participant-1', status: 'active', visibleFromAt: null },
        data: { visibleFromAt: expect.any(Date) },
      });
      expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          chatRoomId: 'room-1',
          senderUserId: invitee.id,
          body: '새멤버님이 들어왔어요',
          messageType: 'system',
          systemEventType: 'joined',
        }),
        select: { id: true, body: true, sentAt: true },
      });
      // 들어온 본인·다른 팀 방을 빼고 그 방 참여자에게 '들어왔어요'가 실시간으로 뜬다.
      expect(chatMessageEmits()).toEqual([
        [manager.id, 'chat:message', expect.objectContaining({ roomId: 'room-1', content: '새멤버님이 들어왔어요', systemEventType: 'joined' })],
      ]);
      // 초대한 사람의 '초대 수락' 줄에 더한다 — 수락 시각은 저장한 respondedAt 과 같은 값이다.
      const [accepted] = notifications.recordTeamInvitationAccepted.mock.calls[0];
      expect(accepted).toMatchObject({ inviterUserId: manager.id, teamId: 'team-1', invitationId: 'inv-1' });
      expect(prisma.v1TeamInvitation.updateMany.mock.calls[0][0].data.respondedAt).toBe(accepted.acceptedAt);
    });

    it('본인 아닌 유저가 수락 시도 → 403 PERMISSION_DENIED', async () => {
      // 초대: invitedUserId = invitee, 하지만 호출자 = member (다른 유저)
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'pending' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);

      await expect(
        service.acceptInvitation(member, 'inv-1'), // member.id ≠ invitee.id
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('이미 accepted → alreadyProcessed=true (트랜잭션 skip)', async () => {
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'accepted' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);
      // idempotency: 기존 멤버십 조회
      prisma.v1TeamMembership.findUnique.mockResolvedValueOnce({ id: 'mem-existing' });

      const result = await service.acceptInvitation(invitee, 'inv-1');

      expect(result.alreadyProcessed).toBe(true);
      expect(result.status).toBe('accepted');
      expect(result.membershipId).toBe('mem-existing');
      // 트랜잭션이 실행되지 않아야 함
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('이미 active 멤버였으면 memberCount increment 안 함 (wasActive 분기)', async () => {
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'pending' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);

      prisma.v1TeamInvitation.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.v1TeamInvitation.findUniqueOrThrow.mockResolvedValueOnce({ id: 'inv-1', status: 'accepted' });
      // wasActive = true: 기존 active 멤버십 존재
      prisma.v1TeamMembership.findUnique.mockResolvedValueOnce({
        id: 'mem-already',
        status: 'active',
        joinedAt: new Date('2026-01-01'),
      });
      prisma.v1TeamMembership.upsert.mockResolvedValueOnce({
        id: 'mem-already',
        teamId: 'team-1',
        userId: invitee.id,
        role: 'member',
        status: 'active',
        joinedAt: new Date('2026-01-01'),
      });
      prisma.v1StatusChangeLog.createMany.mockResolvedValue({ count: 1 });
      mockMissingChatParticipant();

      const result = await service.acceptInvitation(invitee, 'inv-1');

      expect(result.alreadyProcessed).toBe(false);
      // wasActive=true → v1Team.update(memberCount increment) 가 호출되지 않아야 함
      expect(prisma.v1Team.update).not.toHaveBeenCalled();
      expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalled();
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    it('R15-002: invitation cancelled between outer read and transaction → 409 STATE_CONFLICT', async () => {
      // Outer read sees pending invitation; inside the transaction updateMany matches 0
      // rows (another actor cancelled it), so acceptance is rejected.
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'pending' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);
      prisma.v1TeamInvitation.updateMany.mockResolvedValueOnce({ count: 0 }); // concurrent cancel

      await expect(service.acceptInvitation(invitee, 'inv-1')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'STATE_CONFLICT' }),
      });
      expect(prisma.v1TeamMembership.upsert).not.toHaveBeenCalled();
    });
  });

  // ─── declineInvitation ──────────────────────────────────────────────────────

  describe('declineInvitation', () => {
    it('본인이 거절 → status=declined + alreadyProcessed=false', async () => {
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'pending' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);
      prisma.v1TeamInvitation.update.mockResolvedValueOnce({ id: 'inv-1', status: 'declined' });

      const result = await service.declineInvitation(invitee, 'inv-1');

      expect(result.status).toBe('declined');
      expect(result.alreadyProcessed).toBe(false);
      expect(prisma.v1TeamInvitation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'declined' }),
        }),
      );
      expect(notifications.markTeamInvitationHandled).toHaveBeenCalledWith({
        userId: invitee.id,
        teamId: 'team-1',
        teamName: '테스트팀',
        sentAt: new Date('2026-06-10T09:00:00Z'),
        result: 'declined',
      });
      // 초대한 사람에게만 '○○님이 초대를 거절했어요'(H1-invite-declined) — 거절한 본인은 받지 않는다.
      expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
      expect(notifications.emitNotification).toHaveBeenCalledWith(manager.id, 'team_invitation_declined', 'team-1', undefined, {
        vars: { team: '테스트팀', name: '초대받은이' },
      });
    });

    it('본인 아닌 유저의 거절 시도는 초대 알림을 건드리지 않는다', async () => {
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(invitationRow({ invitedUserId: invitee.id, status: 'pending' }));

      await expect(service.declineInvitation(member, 'inv-1')).rejects.toBeDefined();

      expect(notifications.markTeamInvitationHandled).not.toHaveBeenCalled();
      expect(notifications.emitNotification).not.toHaveBeenCalled();
    });

    it('본인 아닌 유저가 거절 시도 → 403 PERMISSION_DENIED', async () => {
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'pending' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);

      await expect(
        service.declineInvitation(member, 'inv-1'), // member.id ≠ invitee.id
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      });
      expect(prisma.v1TeamInvitation.update).not.toHaveBeenCalled();
    });

    it('이미 declined → alreadyProcessed=true (update skip)', async () => {
      const inv = invitationRow({ invitedUserId: invitee.id, status: 'declined' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce(inv);

      const result = await service.declineInvitation(invitee, 'inv-1');

      expect(result.alreadyProcessed).toBe(true);
      expect(result.status).toBe('declined');
      expect(prisma.v1TeamInvitation.update).not.toHaveBeenCalled();
    });
  });

  // ─── cancelInvitation ───────────────────────────────────────────────────────

  describe('cancelInvitation', () => {
    it('manager/owner 가 pending 초대 취소 → status=cancelled + alreadyCancelled=false', async () => {
      // assertManagerOrOwner
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'manager' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce({
        id: 'inv-1',
        teamId: 'team-1',
        invitedUserId: invitee.id,
        status: 'pending',
        updatedAt: new Date('2026-06-10T09:00:00Z'),
        team: { name: '테스트팀' },
      });
      prisma.v1TeamInvitation.update.mockResolvedValueOnce({ id: 'inv-1', status: 'cancelled' });

      const result = await service.cancelInvitation(manager, 'team-1', 'inv-1');

      expect(result.status).toBe('cancelled');
      expect(result.alreadyCancelled).toBe(false);
      expect(prisma.v1TeamInvitation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: 'cancelled' },
        }),
      );
      expect(notifications.markTeamInvitationCancelled).toHaveBeenCalledWith(invitee.id, 'team-1', '테스트팀', new Date('2026-06-10T09:00:00Z'));
    });

    it('이미 cancelled 인 초대 취소 → alreadyCancelled=true (update skip)', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'owner' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce({
        id: 'inv-1',
        teamId: 'team-1',
        status: 'cancelled',
      });

      const result = await service.cancelInvitation(owner, 'team-1', 'inv-1');

      expect(result.alreadyCancelled).toBe(true);
      expect(result.status).toBe('cancelled');
      expect(prisma.v1TeamInvitation.update).not.toHaveBeenCalled();
      expect(notifications.markTeamInvitationCancelled).not.toHaveBeenCalled();
    });

    it('일반 멤버는 초대 취소 불가 → 403 PERMISSION_DENIED', async () => {
      // getManagementActor → null (member 권한 없음)
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.cancelInvitation(member, 'team-1', 'inv-1'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      });
      expect(prisma.v1TeamInvitation.update).not.toHaveBeenCalled();
    });

    it('accepted 된 초대는 취소 불가 → 409 STATE_CONFLICT', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'owner' });
      prisma.v1TeamInvitation.findUnique.mockResolvedValueOnce({
        id: 'inv-1',
        teamId: 'team-1',
        status: 'accepted',
      });

      await expect(
        service.cancelInvitation(owner, 'team-1', 'inv-1'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'STATE_CONFLICT' }),
      });
      expect(prisma.v1TeamInvitation.update).not.toHaveBeenCalled();
    });
  });

  describe('listInvitations', () => {
    it('manager/owner 가 pending 초대 목록 조회 → invitedUser displayName fallback 포함', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'manager' }); // assertManagerOrOwner
      prisma.v1TeamInvitation.findMany.mockResolvedValueOnce([
        {
          id: 'inv-1',
          teamId: 'team-1',
          invitedUserId: invitee.id,
          status: 'pending',
          message: '같이 해요',
          createdAt: new Date('2026-06-01'),
          invitedUser: { id: invitee.id, profile: { nickname: 'nick', displayName: null, profileImageUrl: null } },
        },
      ]);
      prisma.v1TeamInvitation.findMany.mockResolvedValueOnce([]);

      const result = await service.listInvitations(manager, 'team-1');

      expect(result.teamId).toBe('team-1');
      expect(result.items).toHaveLength(1);
      // displayName null → nickname fallback
      expect(result.items[0]).toMatchObject({
        invitationId: 'inv-1',
        invitedUserId: invitee.id,
        status: 'pending',
        invitedUser: { userId: invitee.id, displayName: 'nick' },
      });
    });

    it('지난 초대는 최근 30일에 수락·거절·취소로 끝난 것만, 끝난 시각과 함께 내린다', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce({ role: 'owner' });
      const closedAt = new Date('2026-09-29T15:00:00.000Z');
      prisma.v1TeamInvitation.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          id: 'inv-old',
          teamId: 'team-1',
          invitedUserId: 'u-17',
          status: 'declined',
          message: null,
          createdAt: new Date('2026-09-20'),
          updatedAt: closedAt,
          invitedUser: { id: 'u-17', profile: { nickname: '선수17', displayName: null, profileImageUrl: null } },
        },
      ]);

      const before = Date.now();
      const result = await service.listInvitations(owner, 'team-1');
      const after = Date.now();

      expect(result.items).toEqual([]);
      expect(result.pastItems).toEqual([
        expect.objectContaining({ invitationId: 'inv-old', status: 'declined', closedAt, invitedUser: expect.objectContaining({ displayName: '선수17' }) }),
      ]);
      const pastWhere = prisma.v1TeamInvitation.findMany.mock.calls[1][0].where;
      expect(pastWhere.status).toEqual({ in: ['accepted', 'declined', 'cancelled'] });
      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      expect(pastWhere.updatedAt.gte.getTime()).toBeGreaterThanOrEqual(before - thirtyDays);
      expect(pastWhere.updatedAt.gte.getTime()).toBeLessThanOrEqual(after - thirtyDays);
    });

    it('일반 멤버는 초대 목록 조회 불가 → 403 PERMISSION_DENIED', async () => {
      prisma.v1TeamMembership.findFirst.mockResolvedValueOnce(null); // getManagementActor → null
      await expect(
        service.listInvitations(member, 'team-1'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      });
      expect(prisma.v1TeamInvitation.findMany).not.toHaveBeenCalled();
    });
  });

  describe('myInvitations', () => {
    it('받은 pending 초대 목록 → team/invitedBy 투영 + introductionPreview 120자 컷', async () => {
      const longIntro = 'a'.repeat(200);
      prisma.v1TeamInvitation.findMany.mockResolvedValueOnce([
        {
          id: 'inv-1',
          teamId: 'team-1',
          status: 'pending',
          message: null,
          createdAt: new Date('2026-06-01'),
          team: { id: 'team-1', name: '테스트팀', sportId: 'sport-1', status: 'active', profile: { logoUrl: null, description: longIntro } },
          invitedByUser: { id: manager.id, profile: { nickname: '매니저', displayName: null, profileImageUrl: null } },
        },
      ]);

      const result = await service.myInvitations(invitee);

      // 본인이 받은 pending 초대만 조회
      expect(prisma.v1TeamInvitation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { invitedUserId: invitee.id, status: 'pending' } }),
      );
      expect(result.items).toHaveLength(1);
      expect(result.items[0].team).toMatchObject({ teamId: 'team-1', name: '테스트팀', sportId: 'sport-1' });
      expect(result.items[0].team.introductionPreview).toHaveLength(120); // 200자 → 120 컷
      expect(result.items[0].invitedBy.displayName).toBe('매니저'); // displayName null → nickname fallback
    });
  });

  describe('myJoinApplications', () => {
    it('승인 대기 건이 처리 완료 건보다 항상 앞에 오고, 두 그룹을 따로 조회한다', async () => {
      prisma.v1TeamJoinApplication.findMany
        .mockResolvedValueOnce([
          {
            id: 'app-pending',
            teamId: 'team-1',
            status: 'requested',
            message: '가입하고 싶어요',
            createdAt: new Date('2026-06-01'),
            reviewedAt: null,
            withdrawnAt: null,
            team: { id: 'team-1', name: '대기팀', sportId: 'sport-1', profile: { logoUrl: null, description: null } },
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'app-rejected',
            teamId: 'team-2',
            status: 'rejected',
            message: null,
            createdAt: new Date('2026-06-20'), // 대기 건보다 최신이지만 뒤에 와야 한다
            reviewedAt: new Date('2026-06-21'),
            withdrawnAt: null,
            team: { id: 'team-2', name: '거절팀', sportId: 'sport-1', profile: { logoUrl: null, description: null } },
          },
        ]);

      const result = await service.myJoinApplications(invitee);

      // 본인 신청만 조회 — requested / not requested 두 그룹
      expect(prisma.v1TeamJoinApplication.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { applicantUserId: invitee.id, status: 'requested' } }),
      );
      expect(prisma.v1TeamJoinApplication.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { applicantUserId: invitee.id, status: { not: 'requested' } } }),
      );
      expect(result.items.map((item) => item.applicationId)).toEqual(['app-pending', 'app-rejected']);
      expect(result.items[0].team).toMatchObject({ teamId: 'team-1', name: '대기팀' });
      expect(result.items[1].status).toBe('rejected');
    });

    it('팀 소개는 120자로 자른다', async () => {
      prisma.v1TeamJoinApplication.findMany
        .mockResolvedValueOnce([
          {
            id: 'app-1',
            teamId: 'team-1',
            status: 'requested',
            message: null,
            createdAt: new Date('2026-06-01'),
            reviewedAt: null,
            withdrawnAt: null,
            team: { id: 'team-1', name: '팀', sportId: 'sport-1', profile: { logoUrl: null, description: 'a'.repeat(200) } },
          },
        ])
        .mockResolvedValueOnce([]);

      const result = await service.myJoinApplications(invitee);

      expect(result.items[0].team.introductionPreview).toHaveLength(120);
    });
  });

  describe('invitation account guard', () => {
    it('acceptInvitation: 비활성(suspended) 계정은 초대 수락 불가 → 403 (조회 전 차단)', async () => {
      await expect(
        service.acceptInvitation(suspended, 'inv-1'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      });
      expect(prisma.v1TeamInvitation.findUnique).not.toHaveBeenCalled();
    });

    it('declineInvitation: 비활성(suspended) 계정은 초대 거절 불가 → 403 (조회 전 차단)', async () => {
      await expect(
        service.declineInvitation(suspended, 'inv-1'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      });
      expect(prisma.v1TeamInvitation.findUnique).not.toHaveBeenCalled();
    });
  });
});
