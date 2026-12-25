/**
 * chat.service.spec.ts
 *
 * Real contract tests for ChatService:
 *   - 비-참가자(non-participant) send/read → 403 PERMISSION_DENIED
 *   - 이미 나간(left) 참가자 sendMessage → 403 PERMISSION_DENIED
 *   - 비활성 채팅방에 메시지 전송 → 409 STATE_CONFLICT
 *   - sendMessage: 공백-only content → 400 VALIDATION_FAILED
 *   - sendMessage: 정상 전송 후 v1ChatRoom.lastMessageAt 업데이트 + 알림 생성
 *   - leave: 이미 나간 참가자 재퇴장 시도 → 409 ALREADY_PROCESSED (멱등성)
 *   - resolve(match): 채팅방 없을 때 새로 생성(created=true), 두 번 호출 시 created=false
 *   - assertCanUseMatchChat: 비-참가자 → 403
 *
 * Each test asserts REAL behavior (error codes, return shapes, side-effect calls).
 * No test merely verifies that a mock returned what we told it to return.
 */
import { Prisma } from '@prisma/client';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { matchChatReadableWhere, matchChatReaderUserWhere } from './chat-entitlement';
import { ChatService } from './chat.service';
import { CHAT_PUSH_COALESCE_MS, CHAT_PUSH_TYPE } from './chat-notification-delivery';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

// ─── shared test fixtures ──────────────────────────────────────────────────────

const userA = { id: 'user-a', email: 'a@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const userB = { id: 'user-b', email: 'b@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };

/** Minimal V1ChatRoom row as the single-room selects load it. */
type SenderProfile = { nickname: string | null; displayName: string | null; profileImageUrl: string | null };

function makeRoom(overrides: Record<string, unknown> = {}) {
  return {
    id: 'room-1',
    matchId: 'match-1',
    teamId: null,
    teamMatchId: null,
    status: 'active',
    lastMessageAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    match: { id: 'match-1', title: '테스트 매치' },
    team: null,
    teamMatch: null,
    participants: [
      {
        id: 'participant-a',
        chatRoomId: 'room-1',
        userId: userA.id,
        status: 'active',
        pinnedAt: null,
        mutedUntil: null,
        leftAt: null,
        lastReadMessageId: null,
        visibleFromAt: new Date('1970-01-01T00:00:00.000Z'),
        createdAt: new Date(),
        updatedAt: new Date(),
        user: { id: userA.id, profile: { nickname: 'A닉', displayName: null, profileImageUrl: null } as SenderProfile },
      },
    ],
    messages: [],
    ...overrides,
  };
}

/** 팀 채팅방 — 보내는 사람은 그 팀의 활성 팀원이다(`v1TeamMembership.findFirst` 를 따로 채운다). */
function makeTeamRoom(teamId: string) {
  return makeRoom({ matchId: null, match: null, teamId, team: { id: teamId, name: `팀 ${teamId}` } });
}

/** Participant row inside getRoomParticipant (participants filtered by userId). */
function makeRoomForParticipant(userId: string, participantStatus = 'active', roomStatus = 'active') {
  return {
    ...makeRoom({ status: roomStatus }),
    participants: [
      {
        id: `participant-${userId}`,
        chatRoomId: 'room-1',
        userId,
        status: participantStatus,
        pinnedAt: null,
        mutedUntil: null,
        leftAt: null,
        lastReadMessageId: null,
        visibleFromAt: new Date('1970-01-01T00:00:00.000Z'),
        createdAt: new Date(),
        updatedAt: new Date(),
        user: { id: userId, profile: { nickname: '닉네임', displayName: null, profileImageUrl: null } },
      },
    ],
  };
}

/** Room with sender userA + two other active recipients (user-2, user-3), for push/notification fan-out tests. */
function roomWithTwoRecipients() {
  return {
    ...makeRoom(),
    participants: [
      { id: 'part-a', chatRoomId: 'room-1', userId: userA.id, status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: userA.id, profile: { nickname: 'A', displayName: null, profileImageUrl: null } } },
      { id: 'part-b', chatRoomId: 'room-1', userId: 'user-2', status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: 'user-2', profile: { nickname: 'B', displayName: null, profileImageUrl: null } } },
      { id: 'part-c', chatRoomId: 'room-1', userId: 'user-3', status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: 'user-3', profile: { nickname: 'C', displayName: null, profileImageUrl: null } } },
    ],
  };
}

/** `ShareCardOverlay` 가 일정 카드를 덧입힐 때 읽는 일정 행. */
function scheduleRow(id: string, teamId = 'team-1', teamMatchId: string | null = null, visibility = 'PUBLIC') {
  return { id, teamId, teamMatchId, visibility, state: 'SCHEDULED', startAt: new Date('2026-10-04T10:00:00Z'), rsvpDeadlineAt: null, guestRecruitment: null };
}

/** `ShareCardOverlay` 가 매치 카드를 덧입힐 때 읽는 매치 행(모집 중·시작 전). */
function matchRow(id: string, title: string, placeName: string | null) {
  return {
    id, hostUserId: 'host-user', status: 'recruiting', title, startAt: new Date('2026-10-04T10:00:00Z'), endAt: null, deadlineAt: null,
    proceedConfirmedAt: null, maxParticipants: 10, placeName, imageUrl: null, sport: { code: 'futsal' }, participants: [], applications: [],
  };
}

// ─── test suite ────────────────────────────────────────────────────────────────


// The page's safetyVersion is keyed with the session secret.
const savedSessionSecret = process.env.V1_SESSION_SECRET;
beforeAll(() => {
  process.env.V1_SESSION_SECRET = 'x'.repeat(48);
});
afterAll(() => {
  if (savedSessionSecret === undefined) delete process.env.V1_SESSION_SECRET;
  else process.env.V1_SESSION_SECRET = savedSessionSecret;
});

describe('ChatService', () => {
  let service: ChatService;
  const realtimeGateway = { emitToUser: jest.fn() };
  let prisma: {
    v1ChatRoom: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      createMany: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      update: jest.Mock;
    };
    v1ChatMessage: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      count: jest.Mock;
    };
    v1ChatRoomParticipant: {
      createMany: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      upsert: jest.Mock;
    };
    v1Notification: { createMany: jest.Mock; updateMany: jest.Mock };
    v1NotificationPreference: { findMany: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    v1Match: { findFirst: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock };
    v1MatchParticipant: { findFirst: jest.Mock; groupBy: jest.Mock };
    v1TeamMembership: { findFirst: jest.Mock; findMany: jest.Mock };
    v1TeamMatch: { findFirst: jest.Mock; findMany: jest.Mock };
    v1UploadAsset: { findFirst: jest.Mock };
    v1TeamSchedule: { findFirst: jest.Mock; findMany: jest.Mock };
    v1TeamContact: { findFirst: jest.Mock };
    v1Team: { findFirst: jest.Mock; findMany: jest.Mock };
    v1TeamInviteLink: { findUnique: jest.Mock };
    v1Inquiry: { create: jest.Mock };
    v1OutboxEvent: { create: jest.Mock; createMany: jest.Mock; findMany: jest.Mock };
    v1ChatUserBlock: { findMany: jest.Mock };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  const logger = { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() };

  beforeEach(async () => {
    prisma = {
      v1ChatRoom: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
      },
      v1ChatMessage: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        count: jest.fn(),
      },
      v1ChatRoomParticipant: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn(),
        // The send's re-check under the room lock: the sender is still an active participant unless a case says otherwise.
        findFirst: jest.fn().mockResolvedValue({ id: 'part-a' }),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        upsert: jest.fn(),
      },
      v1Notification: { createMany: jest.fn().mockResolvedValue({ count: 0 }), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1NotificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'log-1' }) },
      v1Match: {
        findMany: jest.fn().mockResolvedValue([]),
        // 열람 시작(matchChatHistory) — 승인 시각이 없는 참가자: 예전처럼 입장 시각부터 보인다.
        findUnique: jest.fn().mockResolvedValue({ hostUserId: 'host-user', participants: [] }),
        findFirst: jest.fn().mockResolvedValue({
          status: 'recruiting',
          hostUserId: 'host-user',
          participants: [{ userId: userA.id, role: 'participant', status: 'active' }],
        }),
      },
      v1MatchParticipant: { findFirst: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      v1TeamMembership: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      v1TeamMatch: { findFirst: jest.fn(), findMany: jest.fn() },
      v1UploadAsset: { findFirst: jest.fn() },
      v1TeamSchedule: { findFirst: jest.fn(), findMany: jest.fn() },
      v1TeamContact: { findFirst: jest.fn() },
      // Every team the page asks about is live unless a case narrows it.
      v1Team: { findFirst: jest.fn(), findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))) },
      v1TeamInviteLink: { findUnique: jest.fn() },
      v1Inquiry: { create: jest.fn() },
      v1OutboxEvent: { create: jest.fn().mockResolvedValue({}), createMany: jest.fn().mockResolvedValue({ count: 1 }), findMany: jest.fn().mockResolvedValue([]) },
      v1ChatUserBlock: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    // Default $transaction: pass-through (runs the callback with the same prisma stub)
    const p = prisma;
    (prisma.$transaction as jest.Mock).mockImplementation((cb: (tx: typeof p) => Promise<unknown>) => cb(p));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: realtimeGateway },
        { provide: getLoggerToken(ChatService.name), useValue: logger },
      ],
    }).compile();

    service = module.get(ChatService);
  });

  afterEach(() => jest.clearAllMocks());

  const denyMatchChat = () => prisma.v1Match.findFirst.mockImplementation(async (args?: { select?: { hostUserId?: boolean } }) =>
      args?.select?.hostUserId ? null : { id: 'match-1' });

  // ─── 1. 비-참가자는 메시지 전송 불가 ─────────────────────────────────────────

  it('sendMessage: 채팅방에 참가하지 않은 사용자 → 403 PERMISSION_DENIED', async () => {
    // getRoomParticipant returns a room, but participants array is empty (user B is not a participant)
    prisma.v1ChatRoom.findFirst.mockResolvedValue({
      ...makeRoom(),
      participants: [], // userB is not in this room
    });

    await expect(service.sendMessage(userB, 'room-1', { content: '안녕하세요' })).rejects.toThrow(ForbiddenException);

    // No message should be created
    expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
  });

  // ─── 2. 이미 나간 참가자는 메시지 전송 불가 ────────────────────────────────────

  it('sendMessage: status=left 참가자 → 403 PERMISSION_DENIED (getActiveParticipantRoom 거부)', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id, 'left'));

    await expect(service.sendMessage(userA, 'room-1', { content: '테스트' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
  });

  it('sendMessage: 채팅 참가 행이 active여도 현재 매치 참가 자격이 없으면 403', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id));
    denyMatchChat();

    await expect(service.sendMessage(userA, 'room-1', { content: '권한이 끝난 뒤 메시지' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
  });

  // ─── 3. 비활성 채팅방에 메시지 전송 → 409 STATE_CONFLICT ─────────────────────

  it('sendMessage: room.status=archived → 409 STATE_CONFLICT', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id, 'active', 'archived'));

    await expect(service.sendMessage(userA, 'room-1', { content: '메시지' })).rejects.toMatchObject({
      response: { code: 'STATE_CONFLICT' },
    });
    expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
  });

  // ─── 4. 공백-only content → 400 VALIDATION_FAILED ───────────────────────────

  it('sendMessage: 공백만 있는 content → 400 VALIDATION_FAILED', async () => {
    // No DB calls should happen — guard fires before room lookup
    await expect(service.sendMessage(userA, 'room-1', { content: '   ' })).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED', details: { field: 'content' } },
    });
    await expect(service.sendMessage(userA, 'room-1', { content: '   ' })).rejects.toThrow(BadRequestException);
    expect(prisma.v1ChatRoom.findFirst).not.toHaveBeenCalled();
  });

  // ─── 5. 정상 전송: lastMessageAt 업데이트 + 알림 생성 ─────────────────────────

  it('sendMessage: 정상 전송 시 lastMessageAt 업데이트 + 수신자 알림 생성', async () => {
    const sentAt = new Date('2026-06-21T10:00:00Z');
    const createdMessage = { id: 'msg-1', chatRoomId: 'room-1', senderUserId: userA.id, body: '안녕하세요', status: 'sent', sentAt };

    // Room has two active participants: userA (sender) and userB (recipient)
    const roomWithTwoParticipants = {
      ...makeRoom(),
      participants: [
        { id: 'part-a', chatRoomId: 'room-1', userId: userA.id, status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: userA.id, profile: { nickname: 'A', displayName: null, profileImageUrl: null } } },
        { id: 'part-b', chatRoomId: 'room-1', userId: userB.id, status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: userB.id, profile: { nickname: 'B', displayName: null, profileImageUrl: null } } },
      ],
    };
    prisma.v1ChatRoom.findFirst.mockResolvedValue(roomWithTwoParticipants);
    prisma.v1ChatMessage.create.mockResolvedValue(createdMessage);
    prisma.v1ChatRoom.update.mockResolvedValue({});
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userB.id }]); // recipients (not sender)
    prisma.v1Notification.createMany.mockResolvedValue({ count: 1 });

    const result = await service.sendMessage(userA, 'room-1', { content: '안녕하세요' });

    // Return shape must include messageId, roomId, content, status, sentAt
    expect(result).toMatchObject({ messageId: 'msg-1', roomId: 'room-1', content: '안녕하세요', status: 'sent' });

    // lastMessageAt must be updated on the room
    expect(prisma.v1ChatRoom.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastMessageAt: sentAt }) }),
    );

    // Notification must be created for the OTHER participant (userB), not the sender
    expect(prisma.v1Notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ recipientUserId: userB.id, targetType: 'chat', targetId: 'room-1' }),
        ]),
      }),
    );
  });

  describe('sendMessage: 사진 (Task 181)', () => {
    const roomWithRecipient = () => ({
      ...makeRoom(),
      participants: [
        { id: 'part-a', chatRoomId: 'room-1', userId: userA.id, status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: userA.id, profile: { nickname: 'A', displayName: null, profileImageUrl: null } } },
      ],
    });

    it('자기 이미지 업로드면 image 메시지로 저장하고, 미리보기 body 는 "사진"·알림은 "사진을 보냈어요"', async () => {
      const sentAt = new Date('2026-06-21T10:00:00Z');
      prisma.v1ChatRoom.findFirst.mockResolvedValue(roomWithRecipient());
      prisma.v1UploadAsset.findFirst.mockResolvedValue({ id: 'asset-1', url: '/uploads/2026/10/a.jpg' });
      prisma.v1ChatMessage.create.mockResolvedValue({ id: 'msg-img', chatRoomId: 'room-1', senderUserId: userA.id, body: '사진', status: 'sent', messageType: 'image', sentAt });
      prisma.v1ChatRoom.update.mockResolvedValue({});
      prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userB.id }]);

      const result = await service.sendMessage(userA, 'room-1', { imageUrl: '/uploads/2026/10/a.jpg' });

      // 소유자·종류까지 걸어 찾는다 — 남의 업로드·영상은 못 싣는다.
      expect(prisma.v1UploadAsset.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { url: '/uploads/2026/10/a.jpg', ownerUserId: userA.id, kind: 'image' } }),
      );
      expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ body: '사진', messageType: 'image', attachmentAssetId: 'asset-1' }),
      });
      expect(result).toMatchObject({ messageId: 'msg-img', messageType: 'image', content: '사진', imageUrl: '/uploads/2026/10/a.jpg' });
      expect(prisma.v1Notification.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: [expect.objectContaining({ recipientUserId: userB.id, body: '사진을 보냈어요' })] }),
      );
    });

    it('남의 업로드·없는 URL 이면 400 이고 메시지를 만들지 않는다', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(roomWithRecipient());
      prisma.v1UploadAsset.findFirst.mockResolvedValue(null);

      await expect(service.sendMessage(userA, 'room-1', { imageUrl: '/uploads/2026/10/other.jpg' })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'imageUrl' } },
      });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    it('content 와 imageUrl 을 함께 보내거나 둘 다 없으면 400', async () => {
      await expect(service.sendMessage(userA, 'room-1', { content: '안녕', imageUrl: '/uploads/a.jpg' })).rejects.toThrow(BadRequestException);
      await expect(service.sendMessage(userA, 'room-1', {})).rejects.toThrow(BadRequestException);
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });
  });

  describe('sendMessage: 일정·매치 공유 (Task 181 ②)', () => {
    const sentAt = new Date('2026-10-01T10:00:00Z');
    const arrangeSend = (room: ReturnType<typeof makeRoom> = makeRoom()) => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(room);
      prisma.v1ChatMessage.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'msg-share', sentAt, status: 'sent', ...data }));
      prisma.v1ChatRoom.update.mockResolvedValue({});
      prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userB.id }]);
      // No team match is hidden unless a case says so.
      prisma.v1TeamMatch.findMany.mockResolvedValue([]);
    };

    it('팀원이 팀 매치 일정을 공유하면 상대 팀도 열 수 있는 팀 매치 화면 카드로 저장한다', async () => {
      arrangeSend(makeTeamRoom('team-1'));
      prisma.v1TeamSchedule.findFirst.mockResolvedValue({ id: 'sch-1', teamId: 'team-1', teamMatchId: 'tm-1', title: '토요일 친선', startAt: new Date('2026-10-04T10:00:00Z'), visibility: 'TEAM', state: 'SCHEDULED' });
      prisma.v1Team.findFirst.mockResolvedValue({ name: '번개 FC', sport: { code: 'futsal' } });
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
      prisma.v1TeamMatch.findFirst.mockResolvedValue({ id: 'tm-1', placeName: '잠실 풋살장', leagueId: null, tournamentId: null });

      const result = await service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-1' } });

      const card = { kind: 'team_schedule', targetId: 'sch-1', title: '토요일 친선', startAt: '2026-10-04T10:00:00.000Z', place: '잠실 풋살장', sub: '번개 FC', route: '/team-matches/tm-1' };
      expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ messageType: 'share', body: '[일정] 토요일 친선', shareCard: { ...card, v: 2, sportCode: 'futsal', imageUrl: null, avatar: false, source: 'pick' } }),
      });
      expect(result).toMatchObject({ messageType: 'share', content: '[일정] 토요일 친선', shareCard: card });
      expect(prisma.v1Notification.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: [expect.objectContaining({ body: '일정을 공유했어요' })] }),
      );
    });

    it('대회·리그 경기 일정은 팀 매치 화면(대회 경기면 404)이 아니라 공개 경기 상세로 연다', async () => {
      arrangeSend(makeTeamRoom('team-1'));
      prisma.v1TeamSchedule.findFirst.mockResolvedValue({ id: 'sch-c', teamId: 'team-1', teamMatchId: 'tm-c', title: '공식 경기', startAt: new Date('2026-10-04T10:00:00Z'), visibility: 'TEAM', state: 'SCHEDULED' });
      prisma.v1Team.findFirst.mockResolvedValue({ name: '번개 FC', sport: { code: 'futsal' } });
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });

      // 리그 대진은 tournamentId 도 리그 id 로 채워져 있다(league-fixture-creation.ts).
      prisma.v1TeamMatch.findFirst.mockResolvedValue({ id: 'tm-c', placeName: '잠실', leagueId: 'league-1', tournamentId: 'league-1' });
      const league = await service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-c' } });
      expect(league.shareCard).toMatchObject({ route: '/league-matches/league-1/fixtures/tm-c', place: '잠실' });

      prisma.v1TeamMatch.findFirst.mockResolvedValue({ id: 'tm-c', placeName: '잠실', leagueId: null, tournamentId: 'cup-1' });
      const tournament = await service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-c' } });
      expect(tournament.shareCard).toMatchObject({ route: '/tournaments/cup-1/matches/tm-c' });
      expect(prisma.v1ChatMessage.create).toHaveBeenLastCalledWith({
        data: expect.objectContaining({ shareCard: expect.objectContaining({ route: '/tournaments/cup-1/matches/tm-c' }) }),
      });
    });

    it('이미 /team-matches/:id 로 보낸 대회·리그 일정 카드는 읽을 때 경기 상세로 열린다 · 친선·다른 카드는 그대로', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom());
      prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([]);
      const card = (id: string, kind: string, route: string) => ({
        id,
        chatRoomId: 'room-1',
        senderUserId: userB.id,
        senderUser: { id: userB.id, profile: { nickname: 'B', displayName: null, profileImageUrl: null } },
        body: '[일정] 경기',
        status: 'sent',
        messageType: 'share',
        systemEventType: null,
        attachmentAsset: null,
        sentAt: new Date('2026-10-01T10:00:00Z'),
        shareCard: { kind, targetId: `sch-${id}`, title: '경기', startAt: null, place: null, sub: null, route },
      });
      prisma.v1ChatMessage.findMany.mockResolvedValue([
        card('friendly', 'team_schedule', '/team-matches/tm-friendly'),
        card('league', 'team_schedule', '/team-matches/tm-league'),
        card('cup', 'team_schedule', '/team-matches/tm-cup'),
        card('plain', 'team_schedule', '/teams/team-1/schedules/sch-plain'),
        card('match', 'match', '/matches/m-1'),
      ]);
      const rows = [
        { id: 'tm-friendly', leagueId: null, tournamentId: null },
        { id: 'tm-league', leagueId: 'league-1', tournamentId: 'league-1' },
        { id: 'tm-cup', leagueId: null, tournamentId: 'cup-1' },
      ];
      prisma.v1TeamMatch.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
        rows.filter((row) => where.id.in.includes(row.id)),
      );
      // 이 케이스는 경로만 본다 — 일정은 모두 공개라 카드가 그대로 나온다.
      prisma.v1TeamSchedule.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => scheduleRow(id, 'team-1', null, 'PUBLIC')),
      );
      prisma.v1Match.findMany.mockResolvedValue([matchRow('sch-match', '경기', '성수')]);

      const result = await service.messages(userA, 'room-1', { limit: 30 });

      expect(result.items.map((item) => item.shareCard?.route)).toEqual([
        '/team-matches/tm-friendly',
        '/league-matches/league-1/fixtures/tm-league',
        '/tournaments/cup-1/matches/tm-cup',
        '/teams/team-1/schedules/sch-plain',
        '/matches/m-1',
      ]);
      expect(prisma.v1TeamMatch.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: { in: ['tm-friendly', 'tm-league', 'tm-cup'] } }) }),
      );
    });

    it('팀원이 아니면 비공개 팀 일정을 공유할 수 없다(400, 존재를 드러내지 않음) · 공개 일정은 된다', async () => {
      arrangeSend();
      prisma.v1TeamSchedule.findFirst.mockResolvedValue({ id: 'sch-2', teamId: 'team-2', teamMatchId: null, title: '팀 훈련', startAt: new Date('2026-10-05T10:00:00Z'), visibility: 'TEAM', state: 'SCHEDULED' });
      prisma.v1Team.findFirst.mockResolvedValue({ name: '천둥 FC', sport: { code: 'futsal' } });
      prisma.v1TeamMembership.findFirst.mockResolvedValue(null);

      await expect(service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-2' } })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'share' } },
      });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();

      prisma.v1TeamSchedule.findFirst.mockResolvedValue({ id: 'sch-2', teamId: 'team-2', teamMatchId: null, title: '공개 연습', startAt: new Date('2026-10-05T10:00:00Z'), visibility: 'PUBLIC', state: 'SCHEDULED' });
      const result = await service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-2' } });
      expect(result.shareCard).toMatchObject({ route: '/teams/team-2/schedules/sch-2', place: null, sub: '천둥 FC' });
    });

    it('매치 공유는 매치 화면 카드 · 알림은 "매치를 공유했어요"', async () => {
      arrangeSend();
      const entitlement = await prisma.v1Match.findFirst();
      prisma.v1Match.findFirst.mockImplementation(async (args?: { select?: { placeName?: boolean } }) =>
        args?.select?.placeName ? { id: 'match-9', title: '수요일 저녁 풋살', startAt: new Date('2026-10-08T11:00:00Z'), placeName: '성수 풋살파크', status: 'recruiting', imageUrl: null, sport: { code: 'futsal' } } : entitlement,
      );

      const result = await service.sendMessage(userA, 'room-1', { share: { kind: 'match', targetId: 'match-9' } });

      // 소켓·POST 응답의 카드는 방 기준 스냅숏이라 읽을 때 덧입히는 값(live·viewer)이 없다.
      expect(result.shareCard).toEqual({
        kind: 'match', targetId: 'match-9', title: '수요일 저녁 풋살', startAt: '2026-10-08T11:00:00.000Z', place: '성수 풋살파크', sub: null, route: '/matches/match-9',
        source: 'pick', sport: { code: 'futsal' }, image: null, live: null, viewer: null, rsvp: null,
      });
      // 받는 사람 화면에 붙는 소켓 페이로드도 같은 방 기준 카드다 — `live === null` 이 웹이 목록을 다시 받는 신호.
      expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(userB.id, 'chat:message', expect.objectContaining({ shareCard: result.shareCard }));
      expect(prisma.v1Notification.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: [expect.objectContaining({ body: '매치를 공유했어요 · 수요일 저녁 풋살' })] }),
      );
    });

    it('취소·끝난 일정, 취소·보관된 매치는 공유할 수 없다 — 카드는 스냅숏이라 받는 사람이 진행되는 줄 안다', async () => {
      arrangeSend(makeTeamRoom('team-1'));
      prisma.v1TeamSchedule.findFirst.mockResolvedValue({ id: 'sch-3', teamId: 'team-1', teamMatchId: null, title: '취소된 훈련', startAt: new Date('2026-10-05T10:00:00Z'), visibility: 'TEAM', state: 'CANCELLED' });
      prisma.v1Team.findFirst.mockResolvedValue({ name: '번개 FC', sport: { code: 'futsal' } });
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
      await expect(service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-3' } })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'share' } },
      });

      // 팀 방에서는 매치 열람 권한 확인이 필요 없으므로 매치 조회는 공유 대상 조회 하나뿐이다.
      prisma.v1Match.findFirst.mockResolvedValue({ id: 'match-x', title: '취소된 매치', startAt: new Date('2026-10-08T11:00:00Z'), placeName: '성수', status: 'cancelled' });
      await expect(service.sendMessage(userA, 'room-1', { share: { kind: 'match', targetId: 'match-x' } })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'share' } },
      });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    it('취소·삭제된 팀 매치나 숨겨진 대회·리그 경기에 걸린 일정은 공유할 수 없다 — 일정 상세도 그 일정을 못 찾는다', async () => {
      arrangeSend(makeTeamRoom('team-1'));
      prisma.v1TeamSchedule.findFirst.mockResolvedValue({ id: 'sch-1', teamId: 'team-1', teamMatchId: 'tm-1', title: '토요일 친선', startAt: new Date('2026-10-04T10:00:00Z'), visibility: 'TEAM', state: 'SCHEDULED' });
      prisma.v1Team.findFirst.mockResolvedValue({ name: '번개 FC', sport: { code: 'futsal' } });
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'mem-1' });
      prisma.v1TeamMatch.findFirst.mockResolvedValue({ id: 'tm-1', placeName: '잠실', leagueId: null, tournamentId: null });
      prisma.v1TeamMatch.findMany.mockResolvedValue([{ id: 'tm-1' }]);

      await expect(service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-1' } })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', message: '공유할 일정을 찾을 수 없어요.', details: { field: 'share' } },
      });
      expect(prisma.v1TeamMatch.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { AND: expect.arrayContaining([{ id: { in: ['tm-1'] } }]) } }),
      );
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    it('검증을 빠져나온 이상한 종류는 매치 분기로 떨어지지 않고 400 — 아무 매치나 카드가 되지 않게', async () => {
      arrangeSend();
      await expect(
        service.sendMessage(userA, 'room-1', { share: {} as unknown as { kind: 'match'; targetId: string } }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED', details: { field: 'share' } } });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    it('공유와 텍스트·사진을 함께 보내면 400', async () => {
      await expect(service.sendMessage(userA, 'room-1', { content: '이거 봐', share: { kind: 'match', targetId: 'match-9' } })).rejects.toThrow(BadRequestException);
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });
  });

  describe('sendMessage: 붙여넣은 주소가 카드가 된다', () => {
    const sentAt = new Date('2026-12-21T10:00:00Z');
    const TEAM_ID = '0b8f0c2e-5d3a-4c1e-9a77-2f1d6b3a4c5d';
    const OTHER_TEAM_ID = '1c9a1d3f-6e4b-4d2f-8b88-3a2e7c4b5d6e';
    const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    const teamUrl = (id = TEAM_ID) => `https://teameet.co.kr/teams/${id}`;
    const team = (extra: Record<string, unknown> = {}) => ({ id: TEAM_ID, name: '번개 FC', sport: { code: 'futsal' }, region: { name: '송파구' }, profile: null, ...extra });
    const inviteLink = (extra: Record<string, unknown> = {}) => ({
      id: 'link-1', expiresAt: new Date(Date.now() + 86_400_000), revokedAt: null,
      team: { id: 'team-1', name: '번개 FC', status: 'active', deletedAt: null, sport: { name: '풋살', code: 'futsal' }, region: { name: '송파구', parent: null }, profile: null }, ...extra,
    });
    const originalFrontendUrl = process.env.FRONTEND_URL;
    const arrangeSend = () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom());
      prisma.v1ChatMessage.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'msg-link', sentAt, status: 'sent', messageType: 'text', ...data }));
      prisma.v1ChatRoom.update.mockResolvedValue({});
      prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userB.id }]);
    };
    const created = () => (prisma.v1ChatMessage.create.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    const notified = () => (prisma.v1Notification.createMany.mock.calls[0][0] as { data: { body: string }[] }).data[0].body;

    beforeEach(() => {
      process.env.FRONTEND_URL = 'https://teameet.co.kr';
      arrangeSend();
    });
    afterEach(() => {
      if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = originalFrontendUrl;
    });

    it('우리 주소를 붙이면 카드를 함께 저장하되 메시지는 글 그대로 둔다 — 알림은 「[팀] 제목」이다', async () => {
      prisma.v1Team.findFirst.mockResolvedValue(team());
      const content = `여기 봐요 ${teamUrl()} 어때요`;

      const result = await service.sendMessage(userA, 'room-1', { content });

      expect(created()).toMatchObject({ body: content, shareCard: { kind: 'team', targetId: TEAM_ID, route: `/teams/${TEAM_ID}`, title: '번개 FC', source: 'link' } });
      expect(created()).not.toHaveProperty('messageType');
      expect(result).toMatchObject({ messageType: 'text', content, shareCard: { kind: 'team', targetId: TEAM_ID, source: 'link', live: null } });
      expect(notified()).toBe('[팀] 번개 FC');
    });

    it('상대 경로도 카드가 되고, 고르는 길의 공유는 그대로 「공유 메시지」로 저장된다 — 두 길이 섞이지 않는다', async () => {
      prisma.v1Team.findFirst.mockResolvedValue(team());

      await service.sendMessage(userA, 'room-1', { content: `/teams/${TEAM_ID}` });
      await service.sendMessage(userA, 'room-1', { share: { kind: 'team', targetId: TEAM_ID } });

      const [link, pick] = prisma.v1ChatMessage.create.mock.calls.map(([args]) => (args as { data: Record<string, unknown> }).data);
      expect(link).toMatchObject({ body: `/teams/${TEAM_ID}`, shareCard: { source: 'link' } });
      expect(link).not.toHaveProperty('messageType');
      expect(pick).toMatchObject({ messageType: 'share', body: '[팀] 번개 FC', shareCard: { source: 'pick' } });
    });

    it('열 수 없는 대상의 주소(없는 팀)는 카드 없이 글로만 남고 보내기는 성공한다 — 알림은 글이다', async () => {
      prisma.v1Team.findFirst.mockResolvedValue(null);
      const content = `이 팀 ${teamUrl()}`;

      const result = await service.sendMessage(userA, 'room-1', { content });

      expect(created()).toEqual(expect.objectContaining({ body: content }));
      expect(created()).not.toHaveProperty('shareCard');
      expect(result).toMatchObject({ messageType: 'text', content, shareCard: null });
      expect(notified()).toBe(content);
    });

    it('못 만든 이유는 주소·대상 id 없이 종류만 디버그 로그에 남긴다', async () => {
      prisma.v1Team.findFirst.mockResolvedValue(null);

      await service.sendMessage(userA, 'room-1', { content: teamUrl() });

      expect(logger.debug).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(logger.debug.mock.calls[0]);
      expect(logged).toContain('team');
      expect(logged).not.toContain(TEAM_ID);
      expect(logged).not.toContain('teameet.co.kr');
    });

    it.each([
      ['다른 사이트 주소', `https://evil.example/teams/${TEAM_ID}`],
      ['우리 주소지만 카드가 없는 화면', 'https://teameet.co.kr/home'],
      ['주소가 아닌 글', '내일 모두 늦지 마세요'],
      ['형식이 틀린 id', 'https://teameet.co.kr/teams/not-a-uuid'],
    ])('%s 는 조회 없이 글이다', async (_label, content) => {
      await service.sendMessage(userA, 'room-1', { content });

      expect(created()).not.toHaveProperty('shareCard');
      expect(prisma.v1Team.findFirst).not.toHaveBeenCalled();
      expect(logger.debug).not.toHaveBeenCalled();
    });

    it('주소가 둘이어도 첫 번째 하나만 카드가 된다', async () => {
      prisma.v1Team.findFirst.mockResolvedValue(team());

      await service.sendMessage(userA, 'room-1', { content: `${teamUrl()} 그리고 ${teamUrl(OTHER_TEAM_ID)}` });

      expect(prisma.v1Team.findFirst).toHaveBeenCalledTimes(1);
      expect(created()).toMatchObject({ shareCard: { targetId: TEAM_ID } });
    });

    it('첫 주소가 열리지 않아도 뒤 주소를 대신 카드로 만들지 않는다', async () => {
      prisma.v1Team.findFirst.mockResolvedValue(null);

      await service.sendMessage(userA, 'room-1', { content: `${teamUrl()} 그리고 ${teamUrl(OTHER_TEAM_ID)}` });

      expect(prisma.v1Team.findFirst).toHaveBeenCalledTimes(1);
      expect(created()).not.toHaveProperty('shareCard');
    });

    it('조회가 장애로 실패하면 삼키지 않고 보내기도 실패한다 — 카드 없는 글로 조용히 바뀌지 않는다', async () => {
      prisma.v1Team.findFirst.mockRejectedValue(new Error('connection lost'));

      await expect(service.sendMessage(userA, 'room-1', { content: teamUrl() })).rejects.toThrow('connection lost');
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    it('글과 고른 공유를 함께 보내면 주소를 읽지 않고 400 이다', async () => {
      prisma.v1Team.findFirst.mockResolvedValue(team());

      await expect(service.sendMessage(userA, 'room-1', { content: teamUrl(), share: { kind: 'team', targetId: OTHER_TEAM_ID } })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    describe('팀 초대 주소', () => {
      const inviteUrl = `https://teameet.co.kr/invite/${TOKEN}`;

      it('쓸 수 있는 링크는 카드가 되고 알림·푸시에는 토큰이 없다', async () => {
        prisma.v1TeamInviteLink.findUnique.mockResolvedValue(inviteLink());

        const result = await service.sendMessage(userA, 'room-1', { content: `우리 팀 와요 ${inviteUrl}` });

        expect(created()).toMatchObject({ body: `우리 팀 와요 ${inviteUrl}`, shareCard: { kind: 'team_invite', targetId: 'link-1', route: `/invite/${TOKEN}`, source: 'link' } });
        expect(notified()).toBe('[초대] 번개 FC');
        expect(JSON.stringify(prisma.v1Notification.createMany.mock.calls)).not.toContain(TOKEN);
        expect(result).toMatchObject({ shareCard: { kind: 'team_invite', targetId: 'link-1' } });
      });

      it.each([
        ['만료', { expiresAt: new Date(Date.now() - 1000) }],
        ['폐기', { revokedAt: new Date(Date.now() - 1000) }],
        ['없는 링크', null],
      ])('죽은 링크(%s)는 카드가 되지 않고 알림 글의 토큰은 가려진다', async (_label, link) => {
        prisma.v1TeamInviteLink.findUnique.mockResolvedValue(link === null ? null : inviteLink(link));

        await service.sendMessage(userA, 'room-1', { content: `우리 팀 와요 ${inviteUrl}` });

        expect(created()).not.toHaveProperty('shareCard');
        expect(notified()).toBe('우리 팀 와요 https://teameet.co.kr/invite/[redacted]');
        expect(JSON.stringify(logger.debug.mock.calls)).not.toContain(TOKEN);
      });

      it('카드 없는 글의 알림도 토큰을 싣지 않는다 — 형식이 틀린 토큰이나 다른 경로의 초대 주소도 마찬가지', async () => {
        await service.sendMessage(userA, 'room-1', { content: `https://teameet.co.kr/invite/${TOKEN}/extra` });

        expect(prisma.v1TeamInviteLink.findUnique).not.toHaveBeenCalled();
        expect(notified()).not.toContain(TOKEN);
      });
    });
  });

  describe('공유 카드 — 공개가 아닌 팀 일정은 그 팀의 채팅방에서만 (보낼 때·읽을 때)', () => {
    const sentAt = new Date('2026-10-01T10:00:00Z');
    const FOREIGN_ROOM_ONLY = '이 일정은 팀 채팅방에서만 공유할 수 있어요.';
    const owner = { id: 'mem-1', role: 'owner' };

    const teamMatchRoom = () => makeRoom({
      matchId: null, match: null, teamMatchId: 'tm-room',
      teamMatch: { id: 'tm-room', title: '친선', hostTeamId: 'team-1', approvedApplicantTeamId: 'team-2', platformManaged: false, createdByUserId: null },
    });
    const contactRoom = () => makeRoom({
      matchId: null, match: null, teamContactId: 'c1',
      teamContact: {
        id: 'c1', fromTeamId: 'team-1', toTeamId: 'team-2', status: 'accepted', expiresAt: new Date(Date.now() + 86_400_000), declineReason: null,
        fromTeam: { id: 'team-1', name: '가팀' }, toTeam: { id: 'team-2', name: '나팀', memberships: [] },
      },
    });
    /** 보내는 사람은 team-1 의 팀장이고, 각 방의 입장 자격(팀원·팀 매치 운영진·컨택 운영진·매치 참가자)도 갖췄다. */
    const arrange = (room: ReturnType<typeof makeRoom>, schedule: { visibility: string; title?: string; teamMatchId?: string | null }) => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(room);
      prisma.v1ChatMessage.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'msg-share', sentAt, status: 'sent', ...data }));
      prisma.v1ChatRoom.update.mockResolvedValue({});
      prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userB.id }]);
      prisma.v1TeamMembership.findFirst.mockResolvedValue(owner);
      prisma.v1TeamMatch.findFirst.mockResolvedValue({ hostTeamId: 'team-1', approvedApplicantTeamId: 'team-2', platformManaged: false, createdByUserId: null });
      prisma.v1TeamContact.findFirst.mockResolvedValue({ fromTeamId: 'team-1', toTeamId: 'team-2' });
      prisma.v1TeamMatch.findMany.mockResolvedValue([]);
      prisma.v1Team.findFirst.mockResolvedValue({ name: '번개 FC', sport: { code: 'futsal' } });
      prisma.v1TeamSchedule.findFirst.mockResolvedValue({
        id: 'sch-1', teamId: 'team-1', teamMatchId: schedule.teamMatchId ?? null, title: schedule.title ?? '비공개 훈련',
        startAt: new Date('2026-10-04T10:00:00Z'), visibility: schedule.visibility, state: 'SCHEDULED',
      });
    };
    const share = () => service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-1' } });

    const foreignRooms: [string, () => ReturnType<typeof makeRoom>][] = [
      ['매치 방', () => makeRoom()],
      ['팀 매치 방(두 팀)', teamMatchRoom],
      ['컨택 방', contactRoom],
      ['다른 팀의 방', () => makeTeamRoom('team-9')],
    ];
    // 팀 내 공개(TEAM·MEMBERS)는 그 팀의 방에만. PRIVATE(팀장·매니저만)는 어느 방에도 못 보낸다.
    const teamOnly = ['TEAM', 'MEMBERS'];
    const NOT_FOUND = '공유할 일정을 찾을 수 없어요.';

    describe.each(foreignRooms)('%s', (_name, room) => {
      it.each(teamOnly)('%s 일정은 400 으로 막고 메시지·알림을 만들지 않는다', async (visibility) => {
        arrange(room(), { visibility });

        await expect(share()).rejects.toMatchObject({
          response: { code: 'VALIDATION_FAILED', message: FOREIGN_ROOM_ONLY, details: { field: 'share' } },
        });
        expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
        expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
      });

      it('공개(PUBLIC) 일정은 보낼 수 있다', async () => {
        arrange(room(), { visibility: 'PUBLIC' });

        const result = await share();

        expect(result.shareCard).toMatchObject({ kind: 'team_schedule', targetId: 'sch-1', title: '비공개 훈련' });
        expect(prisma.v1ChatMessage.create).toHaveBeenCalledTimes(1);
      });
    });

    it.each(teamOnly)('%s 일정은 그 팀의 채팅방에는 보낼 수 있다', async (visibility) => {
      arrange(makeTeamRoom('team-1'), { visibility });

      const result = await share();

      expect(result.shareCard).toMatchObject({ kind: 'team_schedule', targetId: 'sch-1', route: '/teams/team-1/schedules/sch-1' });
    });

    it.each([
      ['그 팀의 방', () => makeTeamRoom('team-1')],
      ...foreignRooms,
    ])('PRIVATE 일정은 팀장이어도 %s 에 보낼 수 없다 — 팀 방에도 일반 팀원이 있고, 일정 존재를 드러내지 않는 같은 400', async (_name, room) => {
      arrange(room(), { visibility: 'PRIVATE' });

      await expect(share()).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', message: NOT_FOUND, details: { field: 'share' } },
      });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
      expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
    });

    it('일정 팀의 팀원이 아니면 방 규칙보다 열람 확인이 먼저라 일정이 있다는 사실도 드러내지 않는다', async () => {
      arrange(makeRoom(), { visibility: 'TEAM' });
      prisma.v1TeamMembership.findFirst.mockResolvedValue(null);

      await expect(share()).rejects.toMatchObject({ response: { message: NOT_FOUND } });
    });

    it('매치 공유는 방 종류와 무관하다', async () => {
      arrange(teamMatchRoom(), { visibility: 'TEAM' });
      prisma.v1Match.findFirst.mockResolvedValue({ id: 'match-9', title: '수요일 저녁 풋살', startAt: new Date('2026-10-08T11:00:00Z'), placeName: '성수 풋살파크', status: 'recruiting', imageUrl: null, sport: { code: 'futsal' } });

      const result = await service.sendMessage(userA, 'room-1', { share: { kind: 'match', targetId: 'match-9' } });

      expect(result.shareCard).toMatchObject({ kind: 'match', targetId: 'match-9' });
    });

    it('카드 제목·장소의 전화번호는 스냅숏과 본문에 가려서 담는다 · 팀 일정 알림에는 제목을 싣지 않는다', async () => {
      arrange(makeTeamRoom('team-1'), { visibility: 'TEAM', title: '문의 010-1234-5678', teamMatchId: 'tm-1' });
      prisma.v1TeamMatch.findFirst.mockResolvedValue({ id: 'tm-1', placeName: '잠실 02-123-4567 앞', leagueId: null, tournamentId: null, hostTeamId: 'team-1', approvedApplicantTeamId: 'team-2', platformManaged: false, createdByUserId: null });

      const result = await share();

      expect(result.shareCard).toMatchObject({ title: '문의 ***-****-****', place: '잠실 ***-****-**** 앞' });
      expect(result.content).toBe('[일정] 문의 ***-****-****');
      expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith({ data: expect.objectContaining({ body: '[일정] 문의 ***-****-****', shareCard: expect.objectContaining({ title: '문의 ***-****-****' }) }) });
      expect(prisma.v1Notification.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: [expect.objectContaining({ body: '일정을 공유했어요' })] }),
      );
    });

    describe('이미 저장된 카드를 읽을 때', () => {
      const stored = (id: string, targetId: string, extra: Partial<{ kind: string; title: string; place: string | null; route: string }> = {}) => ({
        id, chatRoomId: 'room-1', senderUserId: userB.id,
        senderUser: { id: userB.id, profile: { nickname: 'B', displayName: null, profileImageUrl: null } },
        body: `[일정] ${extra.title ?? '비공개 훈련'}`, status: 'sent', messageType: 'share', systemEventType: null, attachmentAsset: null,
        sentAt: new Date('2026-10-01T10:00:00Z'),
        shareCard: {
          kind: extra.kind ?? 'team_schedule', targetId, title: extra.title ?? '비공개 훈련', startAt: '2026-10-04T10:00:00.000Z',
          place: extra.place ?? '잠실 풋살장', sub: '번개 FC', route: extra.route ?? `/teams/team-1/schedules/${targetId}`,
        },
      });
      /** `operatorOf` — 읽는 사람이 팀장·매니저인 팀(없으면 일반 팀원). */
      const arrangeRead = (room: ReturnType<typeof makeRoom>, messages: ReturnType<typeof stored>[], schedules: ReturnType<typeof scheduleRow>[], operatorOf: string[] = []) => {
        prisma.v1ChatRoom.findFirst.mockResolvedValue(room);
        prisma.v1TeamMembership.findFirst.mockResolvedValue(owner);
        prisma.v1TeamMembership.findMany.mockResolvedValue(operatorOf.map((teamId) => ({ teamId, role: 'manager' })));
        prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([]);
        prisma.v1ChatMessage.findMany.mockResolvedValue(messages);
        prisma.v1TeamSchedule.findMany.mockResolvedValue(schedules);
      };
      const schedules = [
        scheduleRow('sch-team', 'team-1', null, 'TEAM'),
        scheduleRow('sch-private', 'team-1', null, 'PRIVATE'),
        scheduleRow('sch-public', 'team-1', null, 'PUBLIC'),
        scheduleRow('sch-other', 'team-2', null, 'MEMBERS'),
      ];
      const page = () => [
        stored('m1', 'sch-team'),
        stored('m2', 'sch-private'),
        stored('m3', 'sch-public', { title: '공개 연습 010-9999-8888' }),
        stored('m4', 'sch-other'),
        stored('m5', 'sch-gone'),
        stored('m6', 'match-1', { kind: 'match', title: '수요일 풋살', place: '성수', route: '/matches/match-1' }),
        stored('m7', 'sch-team'),
      ];
      /** 가려진 카드 — 제목·일시·장소·종목·이미지 없이 접힌 「볼 수 없음」 한 줄이고 경로·보조 줄만 남는다. */
      const redacted = (targetId: string, route = `/teams/team-1/schedules/${targetId}`) => ({
        kind: 'team_schedule', targetId, title: '팀 일정', startAt: null, place: null, sub: '번개 FC', route, sport: null, image: null,
        live: expect.objectContaining({ state: 'unavailable', collapsed: true }), viewer: null,
      });
      /** 일정이 모두에게 사라졌으면 팀 화면도 없을 수 있어 보조 줄·경로까지 내리지 않는다. */
      const gone = (targetId: string) => ({ ...redacted(targetId, '/teams'), sub: null });

      it('다른 방(매치 방)에서는 공개가 아닌 일정 카드를 제목·일시·장소 없이 내리고 경로는 남긴다 · 공개·매치 카드는 그대로', async () => {
        arrangeRead(makeRoom(), page(), schedules);
        prisma.v1Match.findMany.mockResolvedValue([matchRow('match-1', '수요일 풋살', '성수')]);

        const { items } = await service.messages(userA, 'room-1', { limit: 30 });

        expect(items.map((item) => item.shareCard)).toMatchObject([
          redacted('sch-team'),
          redacted('sch-private'),
          expect.objectContaining({ kind: 'team_schedule', targetId: 'sch-public', title: '공개 연습 ***-****-****', startAt: '2026-10-04T10:00:00.000Z', place: '잠실 풋살장', sub: '번개 FC', route: '/teams/team-1/schedules/sch-public' }),
          redacted('sch-other'),
          gone('sch-gone'),
          expect.objectContaining({ kind: 'match', targetId: 'match-1', title: '수요일 풋살', startAt: '2026-10-04T10:00:00.000Z', place: '성수', sub: '번개 FC', route: '/matches/match-1' }),
          redacted('sch-team'),
        ]);
        // 본문 대체 문구도 같은 값 — 카드만 가리고 content 로 제목이 새지 않게.
        expect(items.map((item) => item.content)).toEqual([
          '[일정] 팀 일정', '[일정] 팀 일정', '[일정] 공개 연습 ***-****-****', '[일정] 팀 일정', '[일정] 팀 일정', '[매치] 수요일 풋살', '[일정] 팀 일정',
        ]);
        // 저장된 스냅숏은 건드리지 않고, 페이지당 일정 조회는 중복 없이 한 번이다.
        expect(prisma.v1TeamSchedule.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.v1TeamSchedule.findMany).toHaveBeenCalledWith({
          where: { id: { in: ['sch-team', 'sch-private', 'sch-public', 'sch-other', 'sch-gone'] } },
          select: expect.objectContaining({ id: true, teamId: true, teamMatchId: true, visibility: true }),
        });
      });

      it('스냅숏이 손상된 공유 메시지는 저장된 원문 본문(제목·전화번호)을 내보내지 않고 일반 문구로 닫는다', async () => {
        const broken = { ...stored('m9', 'sch-team', { title: '비공개 훈련 010-1234-5678' }), shareCard: { kind: 'team_schedule', title: 42 } } as unknown as ReturnType<typeof stored>;
        arrangeRead(makeRoom(), [broken], schedules);

        const { items } = await service.messages(userA, 'room-1', { limit: 30 });

        expect(items[0].shareCard).toBeNull();
        expect(items[0].content).toBe('[공유] 볼 수 없는 항목이에요');
      });

      it('그 팀의 방에서는 팀 내 공개 일정의 제목·일시·장소를 그대로 보이고 다른 팀 일정 카드만 내린다', async () => {
        arrangeRead(makeTeamRoom('team-1'), page().slice(0, 4), schedules);

        const { items } = await service.messages(userA, 'room-1', { limit: 30 });

        expect(items[0].shareCard).toMatchObject({ title: '비공개 훈련', startAt: '2026-10-04T10:00:00.000Z', place: '잠실 풋살장' });
        expect(items[0].content).toBe('[일정] 비공개 훈련');
        expect(items[3].shareCard).toMatchObject(redacted('sch-other'));
      });

      describe('이미 저장된 PRIVATE 일정 카드 — 팀장·매니저에게만', () => {
        it('그 팀의 방에서도 일반 팀원에게는 가린다', async () => {
          arrangeRead(makeTeamRoom('team-1'), [stored('m2', 'sch-private')], schedules, []);

          const { items } = await service.messages(userA, 'room-1', { limit: 30 });

          expect(items[0].shareCard).toMatchObject(redacted('sch-private'));
          expect(items[0].content).toBe('[일정] 팀 일정');
          expect(prisma.v1TeamMembership.findMany).toHaveBeenCalledWith({
            where: { userId: userA.id, status: 'active', teamId: { in: ['team-1', 'team-2'] } },
            select: { teamId: true, role: true },
          });
        });

        it('그 팀의 방에서 팀장·매니저에게는 그대로 보인다', async () => {
          arrangeRead(makeTeamRoom('team-1'), [stored('m2', 'sch-private')], schedules, ['team-1']);

          const { items } = await service.messages(userA, 'room-1', { limit: 30 });

          expect(items[0].shareCard).toMatchObject({ title: '비공개 훈련', startAt: '2026-10-04T10:00:00.000Z', place: '잠실 풋살장' });
          expect(items[0].content).toBe('[일정] 비공개 훈련');
        });

        it('다른 팀의 팀장·매니저이거나 다른 방이면 팀장이어도 가린다', async () => {
          arrangeRead(makeTeamRoom('team-1'), [stored('m2', 'sch-private')], schedules, ['team-2']);
          expect((await service.messages(userA, 'room-1', { limit: 30 })).items[0].shareCard).toMatchObject(redacted('sch-private'));

          arrangeRead(makeRoom(), [stored('m2', 'sch-private')], schedules, ['team-1']);
          expect((await service.messages(userA, 'room-1', { limit: 30 })).items[0].shareCard).toMatchObject(redacted('sch-private'));
        });

        it('본문 페이지는 일정 팀마다 내 역할을 한 번에 묻고, 그 팀의 방이면 응답 칸을 싣는다', async () => {
          arrangeRead(makeTeamRoom('team-1'), [stored('m1', 'sch-team'), stored('m2', 'sch-other')], schedules);
          prisma.v1TeamMembership.findMany.mockResolvedValue([{ teamId: 'team-1', role: 'member' }, { teamId: 'team-2', role: 'member' }]);

          const { items } = await service.messages(userA, 'room-1', { limit: 30 });

          expect(prisma.v1TeamMembership.findMany).toHaveBeenCalledTimes(1);
          expect(items[0].shareCard?.rsvp).toEqual({ teamId: 'team-1', open: true, response: null });
          // 다른 팀(team-2)의 일정은 이 방(team-1)에서 가려진다 — 그 팀의 팀원이어도 응답 칸은 없다.
          expect(items[1].shareCard?.rsvp).toBeNull();
        });
      });

      describe('일정 상세가 못 여는 일정의 카드 — 삭제된 일정처럼 가린다', () => {
        type TeamRow = { id: string; status: string; deletedAt: Date | null };
        const live = { id: 'team-1', status: 'active', deletedAt: null };
        const schedule = scheduleRow;
        /** DB 대신: 팀은 `where` 의 status·deletedAt 으로 걸러 내고, 숨길 팀 매치는 DB 가 이미 가려 낸 id 로 준다. */
        const arrangeLiveness = (
          teams: TeamRow[],
          schedules: ReturnType<typeof schedule>[],
          hiddenMatchIds: string[] = [],
          room = makeRoom(),
          operatorOf: string[] = [],
        ) => {
          prisma.v1Team.findMany.mockImplementation(async ({ where }: { where: { id: { in: string[] }; status: string; deletedAt: null } }) =>
            teams.filter((team) => where.id.in.includes(team.id) && team.status === where.status && team.deletedAt === where.deletedAt).map(({ id }) => ({ id })),
          );
          prisma.v1TeamMatch.findMany.mockResolvedValue(hiddenMatchIds.map((id) => ({ id })));
          arrangeRead(room, schedules.map((row) => stored(`m-${row.id}`, row.id)), schedules, operatorOf);
        };
        const titles = async () => (await service.messages(userA, 'room-1', { limit: 30 })).items.map((item) => item.shareCard?.title);

        it('살아 있는 팀의 공개 일정 카드는 그대로 보인다', async () => {
          arrangeLiveness([live], [schedule('sch-a')]);

          expect(await titles()).toEqual(['비공개 훈련']);
        });

        it.each([
          ['보관된', { ...live, status: 'archived' }],
          ['정지된', { ...live, status: 'suspended' }],
          ['삭제된', { ...live, deletedAt: new Date('2026-12-01T00:00:00Z') }],
        ])('%s 팀의 공개 일정 카드는 가린다 — 팀 일정 상세가 404 인 일정이다', async (_label, team) => {
          arrangeLiveness([team, { id: 'team-2', status: 'active', deletedAt: null }], [schedule('sch-a'), schedule('sch-b', 'team-2')]);

          // 같은 페이지의 살아 있는 팀 카드는 그대로 보인다.
          expect(await titles()).toEqual(['팀 일정', '비공개 훈련']);
        });

        it('숨겨진 팀 매치(취소·보관·삭제, 삭제·보류된 대회·리그)에 걸린 일정 카드만 가린다 — 살아 있는 팀 매치·일반 일정은 그대로', async () => {
          arrangeLiveness(
            [live],
            [schedule('sch-hidden', 'team-1', 'tm-hidden'), schedule('sch-live', 'team-1', 'tm-live'), schedule('sch-plain')],
            ['tm-hidden'],
          );

          expect(await titles()).toEqual(['팀 일정', '비공개 훈련', '비공개 훈련']);
          // 숨길 팀 매치는 이 페이지 일정이 가리키는 팀 매치 안에서만 찾는다(팀의 모든 경기를 훑지 않는다).
          expect(prisma.v1TeamMatch.findMany).toHaveBeenCalledTimes(1);
          expect(prisma.v1TeamMatch.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { AND: expect.arrayContaining([{ id: { in: ['tm-hidden', 'tm-live'] } }]) } }),
          );
        });

        it('팀·팀 매치는 페이지당 한 번씩 묶어 묻고, 팀 매치에 걸린 일정이 없으면 팀 매치를 묻지 않는다', async () => {
          arrangeLiveness([live, { id: 'team-2', status: 'active', deletedAt: null }], [schedule('sch-a'), schedule('sch-b', 'team-2'), schedule('sch-c')]);

          await titles();

          expect(prisma.v1Team.findMany).toHaveBeenCalledTimes(1);
          expect(prisma.v1Team.findMany).toHaveBeenCalledWith({ where: { id: { in: ['team-1', 'team-2'] }, status: 'active', deletedAt: null }, select: { id: true } });
          expect(prisma.v1TeamMatch.findMany).not.toHaveBeenCalled();
        });

        it('보관된 팀의 일정은 팀 방에서 팀장·매니저가 읽어도 가린다', async () => {
          arrangeLiveness([{ ...live, status: 'archived' }], [schedule('sch-private', 'team-1', null, 'PRIVATE')], [], makeTeamRoom('team-1'), ['team-1']);

          expect(await titles()).toEqual(['팀 일정']);
        });
      });

      it('팀 일정 카드가 없는 페이지는 일정을 조회하지 않는다', async () => {
        arrangeRead(makeRoom(), [stored('m6', 'match-1', { kind: 'match', title: '수요일 풋살', place: '성수', route: '/matches/match-1' })], []);

        await service.messages(userA, 'room-1', { limit: 30 });

        expect(prisma.v1TeamSchedule.findMany).not.toHaveBeenCalled();
      });
    });

    describe('신고 — 문의 본문에는 신고자가 그 방에서 본 모습만 담는다', () => {
      const TITLE = '비공개 훈련';
      const reportCard = (kind: 'team_schedule' | 'match', targetId: string, title = TITLE) => ({
        kind, targetId, title, startAt: '2026-10-04T10:00:00.000Z', place: '잠실 풋살장', sub: '번개 FC', route: `/teams/team-1/schedules/${targetId}`,
      });
      /** 신고 대상은 userB 가 보낸 공유 메시지. 저장된 `body` 는 보낼 때의 원문이다. */
      const arrangeReport = (
        room: ReturnType<typeof makeRoom>,
        message: { messageType?: string; body: string; shareCard: ReturnType<typeof reportCard> | null },
        schedule: { visibility: string } | null,
        operatorOf: string[] = [],
      ) => {
        prisma.v1ChatRoom.findFirst.mockResolvedValue(room);
        prisma.v1TeamMembership.findFirst.mockResolvedValue(owner);
        prisma.v1TeamMembership.findMany.mockResolvedValue(operatorOf.map((teamId) => ({ teamId, role: 'manager' })));
        prisma.v1ChatMessage.findFirst.mockResolvedValue({
          id: 'msg-1', chatRoomId: 'room-1', senderUserId: userB.id, status: 'sent', messageType: 'share', attachmentAsset: null, ...message,
        });
        prisma.v1TeamSchedule.findMany.mockResolvedValue(schedule ? [scheduleRow('sch-1', 'team-1', null, schedule.visibility)] : []);
        prisma.v1Inquiry.create.mockResolvedValue({ id: 'inq-1', category: 'report', title: '채팅 메시지 신고', relatedType: 'user', relatedId: userB.id, createdAt: new Date('2026-10-02T00:00:00Z') });
      };
      const report = async () => {
        await service.reportMessage(userA, 'room-1', 'msg-1', { reason: 'spam', detail: '  광고예요 ' });
        return (prisma.v1Inquiry.create.mock.calls[0][0] as { data: { body: string } }).data.body;
      };
      const shareMessage = (title = TITLE, kind: 'team_schedule' | 'match' = 'team_schedule', targetId = 'sch-1') => ({
        body: `[${kind === 'match' ? '매치' : '일정'}] ${title}`, shareCard: reportCard(kind, targetId, title),
      });

      it('다른 방에서 팀 내 공개 일정 카드를 신고하면 문의 본문에 원래 제목이 없고, 가려진 문구와 카드 증거만 있다', async () => {
        arrangeReport(makeRoom(), shareMessage(), { visibility: 'TEAM' });

        const body = await report();

        expect(body).not.toContain(TITLE);
        expect(body).toContain('내용: [일정] 팀 일정\n카드: team_schedule sch-1\n추가 설명: 광고예요');
      });

      it('그 팀의 방에서 일정을 볼 수 있는 팀원이 신고하면 보던 그대로 제목이 담긴다', async () => {
        arrangeReport(makeTeamRoom('team-1'), shareMessage(), { visibility: 'TEAM' });

        const body = await report();

        expect(body).toContain('내용: [일정] 비공개 훈련\n카드: team_schedule sch-1');
      });

      it('팀 방에서도 일반 팀원은 PRIVATE 카드를 가려서 신고하고, 팀장·매니저는 보던 제목 그대로 신고한다', async () => {
        arrangeReport(makeTeamRoom('team-1'), shareMessage(), { visibility: 'PRIVATE' }, []);
        const asMember = await report();

        prisma.v1Inquiry.create.mockClear();
        arrangeReport(makeTeamRoom('team-1'), shareMessage(), { visibility: 'PRIVATE' }, ['team-1']);
        const asOperator = await report();

        expect(asMember).not.toContain(TITLE);
        expect(asMember).toContain('내용: [일정] 팀 일정');
        expect(asOperator).toContain('내용: [일정] 비공개 훈련');
      });

      it('이미 지워진 일정 카드와 옛 행에 남은 전화번호도 신고서에는 보이는 모습 그대로 — 공개 일정은 전화번호만 가린다', async () => {
        arrangeReport(makeRoom(), shareMessage('문의 010-1234-5678 훈련'), null);
        const gone = await report();

        prisma.v1Inquiry.create.mockClear();
        arrangeReport(makeRoom(), shareMessage('공개 연습 010-1234-5678'), { visibility: 'PUBLIC' });
        const publicCard = await report();

        expect(gone).not.toMatch(/010|훈련/);
        expect(gone).toContain('내용: [일정] 팀 일정');
        expect(publicCard).toContain('내용: [일정] 공개 연습 ***-****-****\n카드: team_schedule sch-1');
        expect(publicCard).not.toContain('010-1234-5678');
      });

      it('스냅숏이 손상된 공유 메시지는 신고서에도 원문 본문 대신 일반 문구를 담는다', async () => {
        arrangeReport(makeRoom(), { body: '[일정] 비공개 훈련 010-1234-5678', shareCard: null }, null);

        const body = await report();

        expect(body).not.toMatch(/010|훈련/);
        expect(body).toContain('내용: [공유] 볼 수 없는 항목이에요');
      });

      it('매치 카드·일반 텍스트 메시지는 그대로 담고, 텍스트에는 카드 증거 줄이 없다', async () => {
        arrangeReport(makeRoom(), shareMessage('수요일 풋살', 'match', 'match-1'), null);
        prisma.v1Match.findMany.mockResolvedValue([matchRow('match-1', '수요일 풋살', '잠실 풋살장')]);
        const matchCard = await report();

        prisma.v1Inquiry.create.mockClear();
        arrangeReport(makeRoom(), { messageType: 'text', body: '안녕하세요 010-1234-5678', shareCard: null }, null);
        const text = await report();

        expect(matchCard).toContain('내용: [매치] 수요일 풋살\n카드: match match-1');
        expect(text).toContain('내용: 안녕하세요 010-1234-5678\n추가 설명: 광고예요');
        expect(text).not.toContain('카드:');
      });

      describe('붙여넣은 초대 링크의 토큰은 신고서에 남지 않는다', () => {
        const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

        it.each([
          ['카드가 없는 글', { messageType: 'text', body: `우리 팀 와요 https://teameet.co.kr/invite/${TOKEN} 오세요`, shareCard: null }, '내용: 우리 팀 와요 https://teameet.co.kr/invite/[redacted] 오세요\n추가 설명'],
          ['다른 카드가 붙은 글(앞 주소가 카드, 뒤 초대 주소는 글에만)', { messageType: 'text', body: `/matches/match-1 그리고 /invite/${TOKEN}`, shareCard: { ...reportCard('match', 'match-1', '수요일 풋살'), source: 'link' } }, '내용: /matches/match-1 그리고 /invite/[redacted]\n카드: match match-1'],
        ])('%s', async (_label, message, expected) => {
          arrangeReport(makeRoom(), message as never, null);
          prisma.v1Match.findMany.mockResolvedValue([matchRow('match-1', '수요일 풋살', '잠실 풋살장')]);

          const body = await report();

          expect(body).toContain(expected);
          expect(body).not.toContain(TOKEN);
          expect(JSON.stringify(prisma.v1OutboxEvent.create.mock.calls)).not.toContain(TOKEN);
        });

        it('신고자가 쓴 설명은 그대로 두고, 토큰이 없는 글은 바뀌지 않는다', async () => {
          arrangeReport(makeRoom(), { messageType: 'text', body: '내일 모여요 https://teameet.co.kr/teams/team-1', shareCard: null }, null);

          expect(await report()).toContain('내용: 내일 모여요 https://teameet.co.kr/teams/team-1\n추가 설명: 광고예요');
        });
      });
    });
  });

  it('updateMe: stores mutedUntil for app notification mute', async () => {
    const mutedUntil = '2026-07-08T00:00:00.000Z';
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id));
    prisma.v1ChatRoomParticipant.update.mockResolvedValue({
      id: 'participant-user-a',
      chatRoomId: 'room-1',
      userId: userA.id,
      status: 'active',
      pinnedAt: null,
      mutedUntil: new Date(mutedUntil),
      lastReadMessageId: null,
    });

    const result = await service.updateMe(userA, 'room-1', { mutedUntil });

    expect(prisma.v1ChatRoomParticipant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { chatRoomId_userId: { chatRoomId: 'room-1', userId: userA.id }, status: 'active' },
        data: expect.objectContaining({ mutedUntil: new Date(mutedUntil) }),
      }),
    );
    expect(result).toMatchObject({ roomId: 'room-1', mutedUntil: new Date(mutedUntil), status: 'active' });
    // 읽음 표시가 없으면 알림을 건드리지 않는다.
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  describe('updateMe: 읽음 표시가 그 방의 채팅 알림을 읽는다', () => {
    const readSentAt = new Date('2026-06-21T10:00:00Z');
    const markerRow = (readNotifications: number) => ({ pinnedAt: null, mutedUntil: null, lastReadMessageId: 'msg-9', status: 'active', readNotifications });
    /** The read-marker statement as `[sql, ...values]`. */
    const markerCalls = () => prisma.$queryRaw.mock.calls
      .map(([strings, ...values]) => [(strings as string[]).join('?'), ...values] as [string, ...unknown[]])
      .filter(([sql]) => sql.includes('v1_chat_room_participants'));

    beforeEach(() => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id));
      prisma.v1ChatMessage.findUnique.mockResolvedValue({ id: 'msg-9', chatRoomId: 'room-1', sentAt: readSentAt });
    });

    it('읽음 표시와 알림 읽음을 한 문장으로 쓰고(트랜잭션 없이 원자적), 읽힌 행 수를 그 사용자에게 알린다', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([markerRow(2)]);

      const result = await service.updateMe(userA, 'room-1', { lastReadMessageId: 'msg-9' });

      const [[sql, ...values], ...more] = markerCalls();
      expect(more).toHaveLength(0);
      expect(sql).toMatch(/WITH participant AS \(\s*UPDATE v1_chat_room_participants/);
      expect(sql).toMatch(/read_rows AS \(\s*UPDATE v1_notifications/);
      expect(sql).toMatch(/read_at IS NULL/);
      expect(sql).toMatch(/EXISTS \(SELECT 1 FROM participant\)/);
      // A member who left meanwhile keeps the pin and mute that leaving cleared.
      expect(sql).toMatch(/AND user_id = \?\s+AND status = 'active'\s+RETURNING/);
      // Only a merged row (keyed) that took a newer message than the one read is held back; keyless and other rows are read in every room.
      expect(sql).toMatch(/business_key IS NULL\s+OR business_key NOT LIKE \?\s+OR created_at <= \?/);
      expect(sql).not.toMatch(/team_contact_id/);
      expect(values).toEqual(expect.arrayContaining(['msg-9', userA.id, 'room-1', 'chat-room:%', readSentAt]));
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.v1ChatRoomParticipant.update).not.toHaveBeenCalled();
      expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(userA.id, 'notification:read', { targetType: 'chat', targetId: 'room-1', count: 2 });
      expect(result).toEqual({ roomId: 'room-1', pinned: false, mutedUntil: null, lastReadMessageId: 'msg-9', status: 'active' });
    });

    it('같이 온 고정·음소거는 같은 문장에 싣고, 안 온 값은 그대로 둔다', async () => {
      const mutedUntil = '2026-07-08T00:00:00.000Z';
      prisma.$queryRaw.mockResolvedValueOnce([{ ...markerRow(0), mutedUntil: new Date(mutedUntil) }]);

      await service.updateMe(userA, 'room-1', { lastReadMessageId: 'msg-9', mutedUntil });

      const [[sql, ...values]] = markerCalls();
      expect(sql).toMatch(/pinned_at = CASE WHEN \?::boolean THEN \?::timestamp\(3\) ELSE pinned_at END/);
      // pinned 은 안 왔으니 유지(false, null), mutedUntil 은 바꿈(true, ISO).
      expect(values).toEqual(expect.arrayContaining([false, null, true, mutedUntil]));
    });

    it('읽힌 행이 없으면 알리지 않는다', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([markerRow(0)]);

      await service.updateMe(userA, 'room-1', { lastReadMessageId: 'msg-9' });

      expect(markerCalls()).toHaveLength(1);
      expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith(userA.id, 'notification:read', expect.anything());
    });

    it('참가 행이 갱신되지 않으면 404 이고 아무것도 알리지 않는다', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([]);

      await expect(service.updateMe(userA, 'room-1', { lastReadMessageId: 'msg-9' })).rejects.toThrow(NotFoundException);
      expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
    });

    it('문장이 실패하면 요청이 실패하고 아무것도 알리지 않는다', async () => {
      prisma.$queryRaw.mockRejectedValueOnce(new Error('notification write failed'));

      await expect(service.updateMe(userA, 'room-1', { lastReadMessageId: 'msg-9' })).rejects.toThrow('notification write failed');
      expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
    });
  });

  // ─── 6. leave 멱등성: 이미 나간 참가자 재퇴장 → 409 ALREADY_PROCESSED ────────

  it('leave: 이미 나간(left) 참가자가 다시 leave → 409 ALREADY_PROCESSED, 이력·읽음 처리도 하지 않는다', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id, 'left'));
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: `participant-${userA.id}`, status: 'left' });

    await expect(service.leave(userA, 'room-1', {})).rejects.toMatchObject({
      response: { code: 'ALREADY_PROCESSED' },
    });
    await expect(service.leave(userA, 'room-1', {})).rejects.toThrow(ConflictException);

    expect(prisma.v1ChatRoomParticipant.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
  });

  it('leave: 읽은 뒤 다른 요청이 먼저 나가 조건부 갱신이 0건이면 409 이고 이력·읽음 처리를 하지 않는다', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id));
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: `participant-${userA.id}`, status: 'active' });
    prisma.v1ChatRoomParticipant.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.leave(userA, 'room-1', {})).rejects.toMatchObject({ response: { code: 'ALREADY_PROCESSED' } });

    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
  });

  describe('leave', () => {
    const arrangeLeave = (room: Record<string, unknown>, readCount = 0) => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(room);
      prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: `participant-${userA.id}`, status: 'active' });
      prisma.v1ChatRoomParticipant.updateMany.mockResolvedValue({ count: 1 });
      prisma.v1Notification.updateMany.mockResolvedValue({ count: readCount });
    };
    const lockStatements = () => prisma.$queryRaw.mock.calls
      .map(([strings]: [string[]]) => strings.join('?'))
      .filter((text: string) => /FROM v1_chat_rooms WHERE id = \? FOR UPDATE/.test(text));

    it('개인 매치 방: 참여를 끝내고 고정·알림 끄기를 지우며, 그 방의 안 읽은 채팅 알림을 읽음 처리해 배지를 알린다', async () => {
      arrangeLeave(makeRoomForParticipant(userA.id), 2);

      const result = await service.leave(userA, 'room-1', {});

      expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalledWith({
        where: { id: `participant-${userA.id}`, status: 'active' },
        data: expect.objectContaining({ status: 'left', pinnedAt: null, mutedUntil: null }),
      });
      expect(prisma.v1Notification.updateMany).toHaveBeenCalledWith({
        where: { recipientUserId: userA.id, targetType: 'chat', targetId: 'room-1', readAt: null },
        data: { readAt: expect.any(Date) },
      });
      expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ targetId: `participant-${userA.id}`, fromStatus: 'active', toStatus: 'left' }),
      });
      expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(userA.id, 'notification:read', { targetType: 'chat', targetId: 'room-1', count: 2 });
      expect(result).toMatchObject({ roomId: 'room-1', status: 'left' });
    });

    it('읽을 알림이 없으면 읽음 이벤트를 보내지 않는다', async () => {
      arrangeLeave(makeRoomForParticipant(userA.id), 0);

      await service.leave(userA, 'room-1', {});

      expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
    });

    it('방 행을 잠근 뒤에 참여 상태를 바꾸고 알림을 읽는다 — sendMessage 와 같은 잠금이라 둘이 겹치지 않는다', async () => {
      arrangeLeave(makeRoomForParticipant(userA.id), 1);
      const order: string[] = [];
      prisma.$queryRaw.mockImplementation(async (strings: string[]) => {
        if (/FOR UPDATE/.test(strings.join('?'))) order.push('lock');
        return [];
      });
      prisma.v1ChatRoomParticipant.updateMany.mockImplementation(async () => { order.push('leave'); return { count: 1 }; });
      prisma.v1Notification.updateMany.mockImplementation(async () => { order.push('read'); return { count: 1 }; });

      await service.leave(userA, 'room-1', {});

      expect(order).toEqual(['lock', 'leave', 'read']);
      expect(lockStatements()).toHaveLength(1);
    });

    it('팀 채팅은 나갈 수 없다 — 팀을 나갈 때 함께 나가고, 알림만 끌 수 있다', async () => {
      arrangeLeave(makeTeamRoom('team-1'));

      await expect(service.leave(userA, 'room-1', {})).rejects.toMatchObject({
        response: { code: 'TEAM_CHAT_LEAVE_NOT_ALLOWED' },
      });
      expect(prisma.v1ChatRoomParticipant.updateMany).not.toHaveBeenCalled();
      expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('resolve — 나간 방', () => {
    const arrangeLeftMatchRoom = () => {
      prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', matchId: 'match-1', status: 'active', createdAt: new Date() });
      prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'participant-a', status: 'left' });
    };

    it('직접 연 resolve 는 나간 방에 다시 들어간다', async () => {
      arrangeLeftMatchRoom();

      await service.resolve(userA, { targetType: 'match', targetId: 'match-1' });

      expect(prisma.v1ChatRoomParticipant.update).toHaveBeenCalledWith({
        where: { id: 'participant-a' },
        data: expect.objectContaining({ status: 'active', leftAt: null }),
      });
    });

    it('keepLeft(화면 진입 때 자동으로 부른 resolve)는 나간 방을 되살리지 않는다', async () => {
      arrangeLeftMatchRoom();

      await expect(service.resolve(userA, { targetType: 'match', targetId: 'match-1', keepLeft: true }))
        .resolves.toMatchObject({ roomId: 'room-1', created: false });

      expect(prisma.v1ChatRoomParticipant.update).not.toHaveBeenCalled();
    });

    it('keepLeft 여도 아직 한 번도 들어가지 않은 방은 만들어 준다', async () => {
      prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', matchId: 'match-1', status: 'active', createdAt: new Date() });
      prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue(null);

      await service.resolve(userA, { targetType: 'match', targetId: 'match-1', keepLeft: true });

      expect(prisma.v1ChatRoomParticipant.createMany).toHaveBeenCalledWith({
        data: [{ chatRoomId: 'room-1', userId: userA.id, status: 'active', visibleFromAt: null }],
        skipDuplicates: true,
      });
    });
  });

  // ─── 7. resolve(match): get-or-create 멱등성 ─────────────────────────────────

  // ─── 10. sendMessage: chat:message + notification:new 실시간 emit ───────────

  it('sendMessage: a one-member team message reaches both sender tabs without a self notification', async () => {
    // Given two tabs listening on the same authenticated user channel in a one-member team room.
    const sentAt = new Date('2026-10-08T10:00:00Z');
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom({
      matchId: null, match: null, teamId: 'team-1', team: { id: 'team-1', name: '동기화 테스트 팀' },
    }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'membership-a' });
    prisma.v1ChatMessage.create.mockResolvedValue({
      id: 'msg-own', chatRoomId: 'room-1', senderUserId: userA.id,
      body: '두 탭에 보이는 메시지', messageType: 'text', status: 'sent', sentAt,
    });
    prisma.v1ChatRoom.update.mockResolvedValue({});
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([]);
    const tabA: unknown[] = [];
    const tabB: unknown[] = [];
    realtimeGateway.emitToUser.mockImplementation((userId: string, event: string, payload: unknown) => {
      if (userId === userA.id && event === 'chat:message') {
        tabA.push(payload);
        tabB.push(payload);
      }
    });

    // When the real service persists a message from this account.
    try {
      await service.sendMessage(userA, 'room-1', { content: '두 탭에 보이는 메시지' });
    } finally {
      realtimeGateway.emitToUser.mockReset();
    }

    // Then both user-channel subscribers receive the committed message, without inbox or push work.
    const expected = [expect.objectContaining({
      messageId: 'msg-own', roomId: 'room-1', senderUserId: userA.id,
      content: '두 탭에 보이는 메시지', messageType: 'text', status: 'sent', sentAt,
    })];
    expect(tabA).toEqual(expected);
    expect(tabB).toEqual(expected);
    expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
    expect(prisma.v1NotificationPreference.findMany).not.toHaveBeenCalled();
    expect(prisma.v1OutboxEvent.createMany).not.toHaveBeenCalled();
  });

  it('sendMessage: chat:message and the response carry the sender profile in the message-list shape', async () => {
    const sentAt = new Date('2026-12-20T10:00:00Z');
    const room = makeRoom({
      matchId: null, match: null, teamId: 'team-1', team: { id: 'team-1', name: '동기화 테스트 팀' },
    });
    room.participants[0].user.profile = { nickname: null, displayName: '표시 이름', profileImageUrl: '/uploads/a.png' };
    prisma.v1ChatRoom.findFirst.mockResolvedValue(room);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'membership-a' });
    prisma.v1ChatMessage.create.mockResolvedValue({
      id: 'msg-profile', chatRoomId: 'room-1', senderUserId: userA.id, body: '안녕', messageType: 'text', status: 'sent', sentAt,
    });
    prisma.v1ChatRoom.update.mockResolvedValue({});
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: 'user-2' }]);

    const result = await service.sendMessage(userA, 'room-1', { content: '안녕' });

    const sender = { userId: userA.id, displayName: '표시 이름', profileImageUrl: '/uploads/a.png' };
    expect(result.sender).toEqual(sender);
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-2', 'chat:message', expect.objectContaining({ sender }));
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(userA.id, 'chat:message', expect.objectContaining({ sender }));
  });

  it('sendMessage: the client message id is echoed in the response and the sender\'s chat:message only, and is null when omitted', async () => {
    const sentAt = new Date('2026-12-20T10:00:00Z');
    const created = { id: 'msg-cid', chatRoomId: 'room-1', senderUserId: userA.id, body: '안녕', messageType: 'text', status: 'sent', sentAt };
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom({ matchId: null, match: null, teamId: 'team-1', team: { id: 'team-1', name: '팀' } }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'membership-a' });
    prisma.v1ChatMessage.create.mockResolvedValue(created);
    prisma.v1ChatRoom.update.mockResolvedValue({});
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: 'user-2' }]);

    const withId = await service.sendMessage(userA, 'room-1', { content: '안녕' }, 'c1d2e3f4-0000-4000-8000-000000000001');
    const without = await service.sendMessage(userA, 'room-1', { content: '안녕' });

    expect(withId.clientMessageId).toBe('c1d2e3f4-0000-4000-8000-000000000001');
    expect(without.clientMessageId).toBeNull();
    const emitted = realtimeGateway.emitToUser.mock.calls.filter(([, event]) => event === 'chat:message');
    expect(emitted.map(([userId, , payload]) => [userId, payload.clientMessageId])).toEqual([
      [userA.id, 'c1d2e3f4-0000-4000-8000-000000000001'],
      ['user-2', null],
      [userA.id, null],
      ['user-2', null],
    ]);
  });

  describe('sendMessage: a stored client message id', () => {
    const cid = 'c1d2e3f4-0000-4000-8000-000000000009';
    const sentAt = new Date('2026-12-20T10:00:00Z');
    const stored = {
      id: 'msg-original', chatRoomId: 'room-1', senderUserId: userA.id, body: '안녕', messageType: 'text', status: 'sent',
      sentAt, shareCard: null, attachmentAsset: null, clientMessageId: cid,
    };
    const arrangeRoom = () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom({ matchId: null, match: null, teamId: 'team-1', team: { id: 'team-1', name: '팀' } }));
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'membership-a' });
      prisma.v1ChatRoom.update.mockResolvedValue({});
      prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: 'user-2' }]);
    };

    it('a resend returns the stored message without a new row, notification or push, and re-emits to the sender only', async () => {
      arrangeRoom();
      prisma.v1ChatMessage.findUnique.mockResolvedValue(stored);

      const result = await service.sendMessage(userA, 'room-1', { content: '안녕' }, cid);

      expect(result).toMatchObject({ messageId: 'msg-original', roomId: 'room-1', content: '안녕', sentAt, clientMessageId: cid, senderUserId: userA.id });
      expect(prisma.v1ChatMessage.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { senderUserId_clientMessageId: { senderUserId: userA.id, clientMessageId: cid } } }),
      );
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
      expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
      expect(prisma.v1OutboxEvent.createMany).not.toHaveBeenCalled();
      expect(realtimeGateway.emitToUser.mock.calls.map(([userId, event]) => [userId, event])).toEqual([[userA.id, 'chat:message']]);
    });

    it('a resend of a share message returns the card view the first response carried, not the stored record', async () => {
      arrangeRoom();
      const storedCard = {
        v: 2, kind: 'team_schedule', targetId: 'sch-1', title: '토요일 친선', startAt: '2026-10-04T10:00:00.000Z', place: '잠실 풋살장',
        sub: '번개 FC', route: '/team-matches/tm-1', sportCode: 'futsal', imageUrl: null, avatar: false, source: 'pick',
      };
      prisma.v1ChatMessage.findUnique.mockResolvedValue({ ...stored, messageType: 'share', body: '[일정] 토요일 친선', shareCard: storedCard });

      const result = await service.sendMessage(userA, 'room-1', { share: { kind: 'team_schedule', targetId: 'sch-1' } }, cid);

      expect(result.shareCard).toMatchObject({
        kind: 'team_schedule', targetId: 'sch-1', title: '토요일 친선', place: '잠실 풋살장', sub: '번개 FC', route: '/team-matches/tm-1',
        source: 'pick', sport: { code: 'futsal' }, image: null,
      });
      expect(result.shareCard).not.toHaveProperty('sportCode');
      expect(result.shareCard).not.toHaveProperty('v');
    });

    describe.each(['hidden', 'deleted'])('a resend of a message %s since it was sent', (status) => {
      const asset = { url: '/uploads/2026/12/photo.jpg', originalName: 'photo.jpg', byteSize: BigInt(1024), mimeType: 'image/jpeg' };
      const card = {
        v: 2, kind: 'team_schedule', targetId: 'sch-1', title: '토요일 친선', startAt: null, place: null, sub: null,
        route: '/team-matches/tm-1', sportCode: null, imageUrl: null, avatar: false, source: 'pick',
      };
      it.each([
        ['text', { messageType: 'text', body: '안녕' }],
        ['image', { messageType: 'image', body: '사진', attachmentAsset: asset }],
        ['share', { messageType: 'share', body: '[일정] 토요일 친선', shareCard: card }],
      ])('%s: the response and the sender\'s chat:message keep the status and carry no content', async (_kind, row) => {
        arrangeRoom();
        prisma.v1ChatMessage.findUnique.mockResolvedValue({ ...stored, ...row, status });

        const result = await service.sendMessage(userA, 'room-1', { content: '안녕' }, cid);

        const hiddenView = { messageId: 'msg-original', status, content: null, imageUrl: null, shareCard: null, file: null, clientMessageId: cid };
        expect(result).toMatchObject(hiddenView);
        expect(realtimeGateway.emitToUser).toHaveBeenCalledTimes(1);
        expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(userA.id, 'chat:message', expect.objectContaining(hiddenView));
      });
    });

    it('a resend is answered even after the room stopped accepting messages', async () => {
      arrangeRoom();
      prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom({ matchId: null, match: null, teamId: 'team-1', team: { id: 'team-1', name: '팀' }, status: 'archived' }));
      prisma.v1ChatMessage.findUnique.mockResolvedValue(stored);

      await expect(service.sendMessage(userA, 'room-1', { content: '안녕' }, cid)).resolves.toMatchObject({ messageId: 'msg-original' });
    });

    it('the same id stored in another room is a 409 CHAT_CLIENT_MESSAGE_ID_CONFLICT and stores nothing', async () => {
      arrangeRoom();
      prisma.v1ChatMessage.findUnique.mockResolvedValue({ ...stored, chatRoomId: 'room-other' });

      await expect(service.sendMessage(userA, 'room-1', { content: '안녕' }, cid)).rejects.toMatchObject({
        status: 409,
        response: { code: 'CHAT_CLIENT_MESSAGE_ID_CONFLICT' },
      });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
      expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
    });

    it('losing the insert race (P2002) answers with the row the other request stored, without notifying again', async () => {
      arrangeRoom();
      prisma.v1ChatMessage.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(stored);
      prisma.v1ChatMessage.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
      );

      const result = await service.sendMessage(userA, 'room-1', { content: '안녕' }, cid);

      expect(result).toMatchObject({ messageId: 'msg-original', clientMessageId: cid });
      expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith({ data: expect.objectContaining({ clientMessageId: cid }) });
      expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
      expect(realtimeGateway.emitToUser.mock.calls.map(([userId]) => userId)).toEqual([userA.id]);
    });

    it('a P2002 without a client message id is not swallowed', async () => {
      arrangeRoom();
      const conflict = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
      prisma.v1ChatMessage.create.mockRejectedValue(conflict);

      await expect(service.sendMessage(userA, 'room-1', { content: '안녕' })).rejects.toBe(conflict);
      expect(prisma.v1ChatMessage.findUnique).not.toHaveBeenCalled();
    });
  });

  it('messages: clientMessageId is exposed only on the viewer\'s own messages', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom());
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([]);
    const row = (id: string, senderUserId: string, clientMessageId: string | null) => ({
      id, chatRoomId: 'room-1', senderUserId, clientMessageId,
      senderUser: { id: senderUserId, profile: { nickname: senderUserId, displayName: null, profileImageUrl: null } },
      body: '안녕', status: 'sent', messageType: 'text', systemEventType: null, attachmentAsset: null, shareCard: null,
      sentAt: new Date('2026-12-20T10:00:00Z'),
    });
    prisma.v1ChatMessage.findMany.mockResolvedValue([row('mine', userA.id, 'cid-a'), row('theirs', userB.id, 'cid-b')]);

    const result = await service.messages(userA, 'room-1', { limit: 30 });

    expect(result.items.map((item) => [item.messageId, item.clientMessageId])).toEqual([['mine', 'cid-a'], ['theirs', null]]);
    expect(prisma.v1ChatMessage.findMany).toHaveBeenCalledTimes(1);
  });

  it('sendMessage: a failed transaction broadcasts no sender message', async () => {
    // Given an authorized participant and a transaction that cannot persist the message.
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id));
    prisma.$transaction.mockRejectedValueOnce(new Error('transaction failed'));

    // When sending fails, then no tab may see a message that was not stored.
    await expect(service.sendMessage(userA, 'room-1', { content: '저장되지 않은 메시지' })).rejects.toThrow('transaction failed');
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
    expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
  });

  it('sendMessage: loss of team entitlement emits no sender event', async () => {
    // Given an old active chat participant whose team membership was revoked.
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom({ matchId: null, match: null, teamId: 'team-1' }));
    prisma.v1TeamMembership.findFirst.mockResolvedValue(null);

    // When the old tab sends, then permission denial remains authoritative for persistence and realtime.
    await expect(service.sendMessage(userA, 'room-1', { content: '권한이 끝난 메시지' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
  });

  it('sendMessage: emits chat:message and notification:new to every other active recipient', async () => {
    const sentAt = new Date('2026-06-21T10:00:00Z');
    const createdMessage = { id: 'msg-1', chatRoomId: 'room-1', senderUserId: userA.id, body: 'hello', status: 'sent', sentAt };
    const roomWithThreeParticipants = {
      ...makeRoom(),
      participants: [
        { id: 'part-a', chatRoomId: 'room-1', userId: userA.id, status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: userA.id, profile: { nickname: 'A', displayName: null, profileImageUrl: null } } },
        { id: 'part-b', chatRoomId: 'room-1', userId: 'user-2', status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: 'user-2', profile: { nickname: 'B', displayName: null, profileImageUrl: null } } },
        { id: 'part-c', chatRoomId: 'room-1', userId: 'user-3', status: 'active', pinnedAt: null, mutedUntil: null, leftAt: null, lastReadMessageId: null, createdAt: new Date(), updatedAt: new Date(), user: { id: 'user-3', profile: { nickname: 'C', displayName: null, profileImageUrl: null } } },
      ],
    };
    prisma.v1ChatRoom.findFirst.mockResolvedValue(roomWithThreeParticipants);
    prisma.v1ChatMessage.create.mockResolvedValue(createdMessage);
    prisma.v1ChatRoom.update.mockResolvedValue({});
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: 'user-2' }, { userId: 'user-3' }]);
    prisma.v1Notification.createMany.mockResolvedValue({ count: 2 });

    await service.sendMessage(userA, 'room-1', { content: 'hello' });

    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(
      'user-2',
      'chat:message',
      expect.objectContaining({ roomId: 'room-1', content: 'hello' }),
    );
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(
      'user-2',
      'notification:new',
      expect.objectContaining({ targetType: 'chat', targetId: 'room-1' }),
    );
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(
      'user-3',
      'chat:message',
      expect.objectContaining({ roomId: 'room-1', content: 'hello' }),
    );
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(
      userA.id, 'chat:message', expect.objectContaining({ roomId: 'room-1', content: 'hello' }),
    );
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith(userA.id, 'notification:new', expect.anything());
  });

  // ─── 11. sendMessage: 방당 알림 한 줄 + 푸시 일감(outbox) ─────────────────────

  /** `$queryRaw` is called as a tagged template: (strings, ...values). The merge UPDATE is the one that names merged_count. */
  const mergeCalls = () => prisma.$queryRaw.mock.calls.filter(([strings]) => (strings as string[]).join('?').includes('merged_count'));
  /** What the merge UPDATE returns; the room lock and other raw reads return no rows. */
  const mergeReturns = (rows: Array<{ recipientUserId: string; pushDueAt: Date }>) => {
    prisma.$queryRaw.mockImplementation(async (strings: string[]) => (strings.join('?').includes('merged_count') ? rows : []));
  };

  /** Participant rows honoring the `userId: { in }` narrowing the notification write applies, as the database does. */
  const participantRows = (rows: Array<{ userId: string; mutedUntil?: Date | null }>) => async ({ where }: { where: { userId?: { in?: string[] } } }) =>
    rows.filter((row) => !where.userId?.in || where.userId.in.includes(row.userId));

  const arrangeTwoRecipients = (messageId: string, body: string, sentAt: Date) => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(roomWithTwoRecipients());
    prisma.v1ChatMessage.create.mockResolvedValue({ id: messageId, chatRoomId: 'room-1', senderUserId: userA.id, body, status: 'sent', sentAt });
    prisma.v1ChatRoom.update.mockResolvedValue({});
    prisma.v1ChatRoomParticipant.findMany.mockImplementation(participantRows([{ userId: 'user-2' }, { userId: 'user-3' }]));
  };

  it('sendMessage: 알림 행과 푸시 일감을 메시지와 같은 트랜잭션에 넣고, 요청 안에서는 푸시를 보내지 않는다', async () => {
    const sentAt = new Date('2026-06-21T10:00:00Z');
    const dueAt = new Date(sentAt.getTime() + CHAT_PUSH_COALESCE_MS);
    arrangeTwoRecipients('msg-push', 'hello push', sentAt);
    const insideTransaction: string[] = [];
    let open = false;
    prisma.$transaction.mockImplementationOnce(async (cb: (tx: typeof prisma) => Promise<unknown>) => {
      open = true;
      try { return await cb(prisma); } finally { open = false; }
    });
    prisma.v1Notification.createMany.mockImplementationOnce(async () => { if (open) insideTransaction.push('notifications'); return { count: 2 }; });
    prisma.v1OutboxEvent.createMany.mockImplementationOnce(async () => { if (open) insideTransaction.push('outbox'); return { count: 1 }; });

    await service.sendMessage(userA, 'room-1', { content: 'hello push' });

    expect(insideTransaction).toEqual(['notifications', 'outbox']);
    const rows = prisma.v1Notification.createMany.mock.calls[0][0].data as Array<Record<string, unknown>>;
    expect(rows.map((row) => row.recipientUserId)).toEqual(['user-2', 'user-3']);
    for (const row of rows) {
      expect(row).toMatchObject({
        businessKey: `chat-room:room-1:${row.recipientUserId}:msg-push`,
        targetType: 'chat', targetId: 'room-1', title: '테스트 매치', body: 'hello push', deepLink: '/chat/room-1',
        createdAt: sentAt, pushDueAt: dueAt,
      });
    }
    // 수신자가 몇 명이든 일감은 방·창마다 한 줄이다.
    expect(prisma.v1OutboxEvent.createMany).toHaveBeenCalledWith({
      data: [{ businessKey: `chat-push:room-1:${dueAt.getTime()}`, aggregateType: 'CHAT_ROOM', aggregateId: 'room-1', type: CHAT_PUSH_TYPE, payload: { roomId: 'room-1' }, availableAt: dueAt }],
      skipDuplicates: true,
    });
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-2', 'notification:new', { targetType: 'chat', targetId: 'room-1' });
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-3', 'notification:new', { targetType: 'chat', targetId: 'room-1' });
  });

  it('sendMessage: 안 읽은 알림이 있는 수신자는 그 줄에 합치고(새 행·배지 없음), 없는 수신자에게만 새 행을 만든다', async () => {
    const sentAt = new Date('2026-06-21T10:00:00Z');
    const dueAt = new Date(sentAt.getTime() + CHAT_PUSH_COALESCE_MS);
    arrangeTwoRecipients('msg-2', '두 번째', sentAt);
    mergeReturns([{ recipientUserId: 'user-2', pushDueAt: dueAt }]);

    await service.sendMessage(userA, 'room-1', { content: '두 번째' });

    const [merge] = mergeCalls();
    expect(merge.slice(1)).toEqual(expect.arrayContaining([['user-2', 'user-3'], 'room-1', '두 번째', '테스트 매치', sentAt, dueAt]));
    expect(prisma.v1Notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ recipientUserId: 'user-3' })] });
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-2', 'chat:message', expect.objectContaining({ content: '두 번째' }));
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith('user-2', 'notification:new', expect.anything());
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-2', 'notification:updated', { targetType: 'chat', targetId: 'room-1' });
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-3', 'notification:new', { targetType: 'chat', targetId: 'room-1' });
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith('user-3', 'notification:updated', expect.anything());
  });

  it('sendMessage: 모두의 줄에 이미 앞선 푸시 시각이 있으면 그 푸시에 합류해 일감을 더 넣지 않는다', async () => {
    const sentAt = new Date('2026-06-21T10:00:01Z');
    const earlierDue = new Date('2026-06-21T10:00:02Z');
    arrangeTwoRecipients('msg-3', '세 번째', sentAt);
    mergeReturns([
      { recipientUserId: 'user-2', pushDueAt: earlierDue },
      { recipientUserId: 'user-3', pushDueAt: earlierDue },
    ]);

    await service.sendMessage(userA, 'room-1', { content: '세 번째' });

    expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
    expect(prisma.v1OutboxEvent.createMany).not.toHaveBeenCalled();
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith(expect.anything(), 'notification:new', expect.anything());
  });

  it('sendMessage: 합친 줄의 푸시 시각이 이번 창으로 새로 잡히면(지난 푸시가 이미 나감) 새 행이 없어도 일감을 넣는다', async () => {
    const sentAt = new Date('2026-06-21T10:00:05Z');
    const dueAt = new Date(sentAt.getTime() + CHAT_PUSH_COALESCE_MS);
    arrangeTwoRecipients('msg-4', '네 번째', sentAt);
    mergeReturns([
      { recipientUserId: 'user-2', pushDueAt: dueAt },
      { recipientUserId: 'user-3', pushDueAt: new Date('2026-06-21T10:00:06Z') },
    ]);

    await service.sendMessage(userA, 'room-1', { content: '네 번째' });

    expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
    expect(prisma.v1OutboxEvent.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ businessKey: `chat-push:room-1:${dueAt.getTime()}`, availableAt: dueAt })],
    }));
  });

  it('sendMessage: 이미 지난 푸시 시각은 미루지 않고 그 시각의 일감을 같은 키로 다시 넣는다(워커가 늦을 때)', async () => {
    const sentAt = new Date('2026-06-21T10:00:10Z');
    const dueAt = new Date(sentAt.getTime() + CHAT_PUSH_COALESCE_MS);
    const lateDue = new Date('2026-06-21T10:00:04Z');
    arrangeTwoRecipients('msg-late', '늦은 워커', sentAt);
    mergeReturns([{ recipientUserId: 'user-2', pushDueAt: lateDue }]);

    await service.sendMessage(userA, 'room-1', { content: '늦은 워커' });

    const [merge] = mergeCalls();
    expect((merge[0] as string[]).join('?')).toMatch(/push_due_at = COALESCE\(n\.push_due_at, \?\)/);
    // user-2 keeps the passed due (re-enqueued under its own key); user-3's new row opens this send's window.
    expect(prisma.v1OutboxEvent.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ businessKey: `chat-push:room-1:${lateDue.getTime()}`, availableAt: lateDue }),
        expect.objectContaining({ businessKey: `chat-push:room-1:${dueAt.getTime()}`, availableAt: dueAt }),
      ],
      skipDuplicates: true,
    });
  });

  it('sendMessage: 지난 푸시 시각의 일감이 영구 실패(POISONED)했으면 그 줄들을 이번 시각으로 옮겨 새 일감으로 보낸다', async () => {
    const sentAt = new Date('2026-06-21T10:00:20Z');
    const dueAt = new Date(sentAt.getTime() + CHAT_PUSH_COALESCE_MS);
    const deadDue = new Date('2026-06-21T10:00:04Z');
    arrangeTwoRecipients('msg-poisoned', '독 뒤', sentAt);
    mergeReturns([{ recipientUserId: 'user-2', pushDueAt: deadDue }]);
    prisma.v1OutboxEvent.findMany.mockResolvedValueOnce([{ businessKey: `chat-push:room-1:${deadDue.getTime()}` }]);

    await service.sendMessage(userA, 'room-1', { content: '독 뒤' });

    expect(prisma.v1OutboxEvent.findMany).toHaveBeenCalledWith({
      where: { businessKey: { in: [`chat-push:room-1:${deadDue.getTime()}`] }, status: 'POISONED' },
      select: { businessKey: true },
    });
    expect(prisma.v1Notification.updateMany).toHaveBeenCalledWith({
      where: { targetType: 'chat', targetId: 'room-1', pushDueAt: { in: [deadDue] } },
      data: { pushDueAt: dueAt },
    });
    expect(prisma.v1OutboxEvent.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ businessKey: `chat-push:room-1:${dueAt.getTime()}`, availableAt: dueAt })],
      skipDuplicates: true,
    });
  });

  it('sendMessage: 아직 기다리는 푸시 시각은 일감 상태를 묻지 않는다', async () => {
    const sentAt = new Date('2026-06-21T10:00:01Z');
    arrangeTwoRecipients('msg-pending', '대기', sentAt);
    mergeReturns([
      { recipientUserId: 'user-2', pushDueAt: new Date('2026-06-21T10:00:02Z') },
      { recipientUserId: 'user-3', pushDueAt: new Date('2026-06-21T10:00:02Z') },
    ]);

    await service.sendMessage(userA, 'room-1', { content: '대기' });

    expect(prisma.v1OutboxEvent.findMany).not.toHaveBeenCalled();
    expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
  });

  it('sendMessage: 합치기는 앞선 메시지로 줄의 문구·시각을 되돌리지 않는다(단조)', async () => {
    arrangeTwoRecipients('msg-mono', '단조', new Date('2026-06-21T10:00:00Z'));

    await service.sendMessage(userA, 'room-1', { content: '단조' });

    const sql = (mergeCalls()[0][0] as string[]).join('?');
    expect(sql).toMatch(/title = CASE WHEN \? >= n\.created_at THEN \? ELSE n\.title END/);
    expect(sql).toMatch(/body = CASE WHEN \? >= n\.created_at THEN \? ELSE n\.body END/);
    expect(sql).toMatch(/created_at = GREATEST\(n\.created_at, \?\)/);
  });

  it('sendMessage: 보낸 시각은 방의 마지막 메시지보다 항상 1ms 이상 뒤다(같은 밀리초에 두 메시지 없음)', async () => {
    const last = new Date(Date.now() + 60_000);
    arrangeTwoRecipients('msg-mono-time', '연속', new Date('2026-06-21T10:00:00Z'));
    prisma.$queryRaw.mockImplementation(async (strings: string[]) => (
      /last_message_at AS "lastMessageAt" FROM v1_chat_rooms WHERE id = \? FOR UPDATE/.test(strings.join('?')) ? [{ lastMessageAt: last }] : []
    ));

    await service.sendMessage(userA, 'room-1', { content: '연속' });

    expect(prisma.v1ChatMessage.create.mock.calls[0][0].data.sentAt).toEqual(new Date(last.getTime() + 1));
  });

  it('sendMessage: 방 행을 잠근 뒤에 보낸 시각을 정해 메시지를 만든다(방 안 커밋 순서 = 보낸 시각 순서)', async () => {
    arrangeTwoRecipients('msg-lock', '잠금', new Date('2026-06-21T10:00:00Z'));
    const order: string[] = [];
    let lockedAt = 0;
    prisma.$queryRaw.mockImplementation(async (strings: string[]) => {
      if (/FROM v1_chat_rooms WHERE id = \? FOR UPDATE/.test(strings.join('?'))) { order.push('lock'); lockedAt = Date.now(); }
      return [];
    });
    prisma.v1ChatMessage.create.mockImplementationOnce(async ({ data }: { data: { sentAt: Date } }) => {
      order.push('create');
      expect(data.sentAt.getTime()).toBeGreaterThanOrEqual(lockedAt);
      return { id: 'msg-lock', chatRoomId: 'room-1', senderUserId: userA.id, body: '잠금', status: 'sent', sentAt: data.sentAt };
    });

    await service.sendMessage(userA, 'room-1', { content: '잠금' });

    expect(order).toEqual(['lock', 'create']);
  });

  it('sendMessage: 알림 저장이 실패하면 메시지도 남지 않고 아무에게도 알리지 않는다(한 트랜잭션)', async () => {
    arrangeTwoRecipients('msg-fail', 'hello', new Date('2026-06-21T10:00:00Z'));
    prisma.v1OutboxEvent.createMany.mockRejectedValueOnce(new Error('db down'));

    await expect(service.sendMessage(userA, 'room-1', { content: 'hello' })).rejects.toThrow('db down');
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
  });

  it('sendMessage: chatEnabled=false 수신자는 채팅 메시지만 받고 알림함·배지·푸시는 받지 않는다', async () => {
    arrangeTwoRecipients('msg-muted-pref', 'quiet', new Date('2026-06-21T10:00:00Z'));
    // user-2 disabled chat notifications; user-3 has no preference row (default enabled)
    prisma.v1NotificationPreference.findMany.mockResolvedValue([{ userId: 'user-2', chatEnabled: false }]);

    await service.sendMessage(userA, 'room-1', { content: 'quiet' });

    expect(prisma.v1NotificationPreference.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: { in: ['user-2', 'user-3'] } } }),
    );
    expect(mergeCalls()[0].slice(1)).toContainEqual(['user-3']);
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-2', 'chat:message', expect.anything());
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith('user-2', 'notification:new', expect.anything());
    expect(prisma.v1Notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ recipientUserId: 'user-3', targetType: 'chat', targetId: 'room-1' })],
    });
  });

  it('sendMessage: 방 알림을 끈 수신자는 알림 행·배지·푸시만 건너뛰고 실시간 메시지는 그대로 받는다', async () => {
    arrangeTwoRecipients('msg-room-muted', 'quiet', new Date('2026-06-21T10:00:00Z'));
    const future = new Date(Date.now() + 3_600_000);
    prisma.v1ChatRoomParticipant.findMany.mockImplementation(participantRows([{ userId: 'user-2', mutedUntil: future }, { userId: 'user-3', mutedUntil: null }]));

    await service.sendMessage(userA, 'room-1', { content: 'quiet' });

    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-2', 'chat:message', expect.anything());
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith('user-3', 'chat:message', expect.anything());
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith('user-2', 'notification:new', expect.anything());
    expect(mergeCalls()[0].slice(1)).toContainEqual(['user-3']);
    expect(prisma.v1Notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ recipientUserId: 'user-3', targetType: 'chat', targetId: 'room-1' })],
    });
  });

  it('sendMessage: 알림 끄기 기한이 지난 수신자는 다시 알림을 받는다', async () => {
    arrangeTwoRecipients('msg-mute-expired', 'again', new Date('2026-06-21T10:00:00Z'));
    prisma.v1ChatRoomParticipant.findMany.mockImplementation(participantRows([{ userId: 'user-2', mutedUntil: new Date(Date.now() - 1_000) }, { userId: 'user-3', mutedUntil: null }]));

    await service.sendMessage(userA, 'room-1', { content: 'again' });

    expect(mergeCalls()[0].slice(1)).toContainEqual(['user-2', 'user-3']);
  });

  it('sendMessage: 알림을 받을 사람이 없으면 알림 행도 푸시 일감도 쓰지 않는다', async () => {
    arrangeTwoRecipients('msg-none', 'quiet', new Date('2026-06-21T10:00:00Z'));
    prisma.v1NotificationPreference.findMany.mockResolvedValue([
      { userId: 'user-2', chatEnabled: false },
      { userId: 'user-3', chatEnabled: false },
    ]);

    await service.sendMessage(userA, 'room-1', { content: 'quiet' });

    expect(mergeCalls()).toHaveLength(0);
    expect(prisma.v1Notification.createMany).not.toHaveBeenCalled();
    expect(prisma.v1OutboxEvent.createMany).not.toHaveBeenCalled();
  });

  it('resolve(match): 첫 호출 시 created=true, 두 번째 호출 시 created=false (멱등성)', async () => {
    // First call: no existing room → create
    const newRoom = { id: 'room-new', matchId: 'match-1', status: 'active', createdAt: new Date(), updatedAt: new Date() };
    prisma.v1ChatRoom.findUnique.mockResolvedValueOnce(null);
    prisma.v1ChatRoom.findUniqueOrThrow.mockResolvedValueOnce(newRoom);
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValueOnce(null);

    const first = await service.resolve(userA, { targetType: 'match', targetId: 'match-1' });
    expect(first).toMatchObject({ roomId: 'room-new', roomType: 'match', created: true, route: '/chat/room-new' });
    expect(prisma.v1Match.findFirst).toHaveBeenCalledWith({
      where: { id: 'match-1', ...matchChatReadableWhere(userA.id) },
      select: {
        status: true,
        hostUserId: true,
        participants: {
          where: { status: { in: ['active', 'completed'] } },
          select: { userId: true, role: true, status: true },
        },
      },
    });

    // Second call: room already exists → return existing, created=false
    prisma.v1ChatRoom.findUnique.mockResolvedValueOnce(newRoom);
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValueOnce({ id: 'participant-a', status: 'active' });

    const second = await service.resolve(userA, { targetType: 'match', targetId: 'match-1' });
    expect(second).toMatchObject({ roomId: 'room-new', roomType: 'match', created: false, route: '/chat/room-new' });

    // Room should only be created ONCE
    expect(prisma.v1ChatRoom.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1ChatRoomParticipant.createMany).toHaveBeenCalledWith({
      data: [{ chatRoomId: 'room-new', userId: userA.id, status: 'active', visibleFromAt: null }],
      skipDuplicates: true,
    });
  });

  it('resolve(team): returns the v1 web chat page route for active team members', async () => {
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'team-member-1' });
    prisma.v1ChatRoom.findUnique.mockResolvedValueOnce(null);
    prisma.v1ChatRoom.findUniqueOrThrow.mockResolvedValueOnce({ id: 'team-room-1', teamId: 'team-1', status: 'active' });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValueOnce(null);

    const result = await service.resolve(userA, { targetType: 'team', targetId: 'team-1' });

    expect(result).toMatchObject({
      roomId: 'team-room-1',
      roomType: 'team',
      created: true,
      route: '/chat/team-room-1',
    });
  });

  // 감사 결함 회귀 방지(2026-08-27): 결과 제출로 V1TeamMatch.status가 matched→completed로
  // 넘어간 뒤에도 팀 owner/manager는 채팅을 계속 열 수 있어야 한다. 예전엔
  // assertCanUseTeamMatchChat이 status:'matched'로 exact-match 해서, completed가 된 팀매치의
  // resolve/detail/sendMessage 전부가 409 STATE_CONFLICT('Team match chat is available after
  // matching')로 죽었다 — 버튼은 여전히 활성인데 눌러도 반응이 없는 증상의 원인.
  it('resolve(team_match): completed 상태에서도 팀 owner/manager 는 채팅을 연다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue({
      hostTeamId: 'team-host', approvedApplicantTeamId: 'team-guest',
    });
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'membership-1' });
    prisma.v1ChatRoom.findUnique.mockResolvedValueOnce(null);
    prisma.v1ChatRoom.findUniqueOrThrow.mockResolvedValueOnce({ id: 'tm-room-1', teamMatchId: 'tm-1', status: 'active' });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValueOnce(null);

    const result = await service.resolve(userA, { targetType: 'team_match', targetId: 'tm-1' });

    expect(result).toMatchObject({ roomId: 'tm-room-1', roomType: 'team_match', created: true, route: '/chat/tm-room-1' });
    // status가 matched/completed 둘 다 통과하도록 findFirst where에 in 조건이 전달됐는지도
    // 함께 고정한다 — 이 단언 없이는 하드코딩된 'matched'로 되돌아가도 이 테스트는 여전히
    // 통과한다(위 mockResolvedValue가 무조건 값을 돌려주므로).
    const where = prisma.v1TeamMatch.findFirst.mock.calls[0][0].where;
    expect(where.OR).toContainEqual(expect.objectContaining({
      platformManaged: false, status: { in: ['matched', 'completed'] },
    }));
  });

  it('resolve(team_match): 채팅 자격이 없는 경우 403 PERMISSION_DENIED', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue(null);

    await expect(service.resolve(userA, { targetType: 'team_match', targetId: 'tm-1' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
  });

  it('leave: 플랫폼 모집을 만든 운영자는 필수 참여자이므로 퇴장할 수 없다', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom({
      matchId: null, match: null, teamMatchId: 'platform-1',
      teamMatch: { id: 'platform-1', title: 'Platform', platformManaged: true,
        createdByUserId: userA.id, hostTeamId: null, approvedApplicantTeamId: null },
    }));
    await expect(service.leave(userA, 'room-1', {})).rejects.toMatchObject({
      response: { code: 'PLATFORM_OPERATOR_REQUIRED' },
    });
    expect(prisma.v1ChatRoomParticipant.updateMany).not.toHaveBeenCalled();
  });

  it('detail: 플랫폼 모집을 만든 운영자와 팀 채팅 멤버는 canLeave 가 false 고, 그 사유를 서버 코드로 알린다', async () => {
    prisma.v1TeamMatch.findFirst.mockResolvedValue({ id: 'platform-1' });
    prisma.v1ChatRoom.findFirst.mockResolvedValue({
      ...makeRoomForParticipant(userA.id),
      matchId: null, match: null, teamMatchId: 'platform-1',
      teamMatch: { id: 'platform-1', title: 'Platform', platformManaged: true,
        createdByUserId: userA.id, hostTeamId: null, approvedApplicantTeamId: null },
    });

    await expect(service.detail(userA, 'room-1')).resolves.toMatchObject({
      canLeave: false, leaveBlockedReason: 'PLATFORM_OPERATOR_REQUIRED',
    });
  });

  it('detail: 개인 매치 방 참여자는 canLeave 가 true 다', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoomForParticipant(userA.id));
    prisma.v1Match.findFirst.mockResolvedValue({ hostUserId: userB.id, status: 'recruiting', participants: [{ userId: userA.id, role: 'participant', status: 'active' }] });

    await expect(service.detail(userA, 'room-1')).resolves.toMatchObject({ canLeave: true, leaveBlockedReason: null });
    // The detail describes the caller through `me`; it lists no other participants.
    expect(await service.detail(userA, 'room-1')).not.toHaveProperty('participants');
  });

  // ─── 8. resolve(match): 비-참가자 → 403 PERMISSION_DENIED ──────────────────

  it('resolve(match): 매치 비-참가자 사용자 → 403 PERMISSION_DENIED', async () => {
    denyMatchChat();

    await expect(service.resolve(userB, { targetType: 'match', targetId: 'match-1' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    await expect(service.resolve(userB, { targetType: 'match', targetId: 'match-1' })).rejects.toThrow(ForbiddenException);

    // No room should be resolved/created
    expect(prisma.v1ChatRoom.findUnique).not.toHaveBeenCalled();
    expect(prisma.v1ChatRoom.createMany).not.toHaveBeenCalled();
  });

  it('resolve(match): 참가자가 없는 주최자에게 안내 가능한 409를 반환하고 방을 만들지 않는다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue({ status: 'recruiting', hostUserId: userA.id, participants: [] });
    prisma.v1ChatRoom.findUnique.mockResolvedValue(null);

    await expect(service.resolve(userA, { targetType: 'match', targetId: 'match-1' })).rejects.toMatchObject({
      response: {
        code: 'MATCH_CHAT_PARTICIPANTS_REQUIRED',
        message: '아직 참여자가 없어 채팅을 시작할 수 없어요. 신청자를 승인한 뒤 이용해 주세요.',
      },
    });
    expect(prisma.v1ChatRoom.createMany).not.toHaveBeenCalled();
  });

  it('resolve(match): 취소된 매치는 방이 없으면 MATCH_CHAT_CLOSED 409 로 만들지 않고, 이미 있으면 읽기 전용으로 연다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue({ status: 'cancelled', hostUserId: userA.id, participants: [] });
    prisma.v1ChatRoom.findUnique.mockResolvedValueOnce(null);

    await expect(service.resolve(userA, { targetType: 'match', targetId: 'match-1' })).rejects.toMatchObject({
      response: { code: 'MATCH_CHAT_CLOSED' },
    });
    expect(prisma.v1ChatRoom.createMany).not.toHaveBeenCalled();

    prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', matchId: 'match-1', status: 'active' });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'participant-a', status: 'active' });
    await expect(service.resolve(userA, { targetType: 'match', targetId: 'match-1' })).resolves.toMatchObject({
      roomId: 'room-1',
      created: false,
    });
    expect(prisma.v1ChatRoom.createMany).not.toHaveBeenCalled();
  });

  it('resolve(match): 본인이 참가하지 않는 주최자도 승인 참가자가 있으면 채팅방에 입장한다', async () => {
    prisma.v1Match.findFirst.mockResolvedValue({
      status: 'recruiting',
      hostUserId: userA.id,
      participants: [{ userId: userB.id, role: 'participant', status: 'active' }],
    });
    prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', matchId: 'match-1', status: 'active' });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue(null);

    await expect(service.resolve(userA, { targetType: 'match', targetId: 'match-1' })).resolves.toMatchObject({
      roomId: 'room-1',
      roomType: 'match',
      created: false,
    });
    expect(prisma.v1ChatRoomParticipant.createMany).toHaveBeenCalledWith({
      data: [{ chatRoomId: 'room-1', userId: userA.id, status: 'active', visibleFromAt: null }],
      skipDuplicates: true,
    });
  });

  // ─── 9. detail: 존재하지 않는 방 → 404 NOT_FOUND ───────────────────────────

  it('detail: 존재하지 않는 roomId → 404 NOT_FOUND', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(null);

    await expect(service.detail(userA, 'ghost-room')).rejects.toMatchObject({
      response: { code: 'NOT_FOUND' },
    });
    await expect(service.detail(userA, 'ghost-room')).rejects.toThrow(NotFoundException);
  });
  // ─── 10. 읽기는 목록 규칙을 따르고, 쓰기만 따로 막는다 ───────────────────────────

  describe('개인 매치 방 읽기 전용', () => {
    const hostRoom = () => makeRoomForParticipant(userA.id);
    const arrangeMatch = (match: { status: string; participants: { userId: string; role: string; status: string }[] }) =>
      prisma.v1Match.findFirst.mockResolvedValue({ hostUserId: userA.id, ...match });

    it('detail: 확정 참가자가 없는 주최자도 방이 열리고 composer 가 PARTICIPANTS_NOT_CONFIRMED 로 막힌다', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(hostRoom());
      arrangeMatch({ status: 'recruiting', participants: [{ userId: userA.id, role: 'host', status: 'active' }] });

      await expect(service.detail(userA, 'room-1')).resolves.toMatchObject({
        composer: { canSend: false, blockedReason: 'PARTICIPANTS_NOT_CONFIRMED' },
      });
    });

    it('detail: 참가자가 확정된 주최자는 composer 가 열린다', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(hostRoom());
      arrangeMatch({ status: 'recruiting', participants: [{ userId: userB.id, role: 'participant', status: 'active' }] });

      await expect(service.detail(userA, 'room-1')).resolves.toMatchObject({ composer: { canSend: true, blockedReason: null } });
    });

    it('detail: 취소된 매치는 참가자가 확정돼 있어도 MATCH_CANCELLED', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(hostRoom());
      arrangeMatch({ status: 'cancelled', participants: [{ userId: userB.id, role: 'participant', status: 'active' }] });

      await expect(service.detail(userA, 'room-1')).resolves.toMatchObject({
        composer: { canSend: false, blockedReason: 'MATCH_CANCELLED' },
      });
    });

    it('messages: 읽기 전용 방도 메시지 목록은 열린다', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(hostRoom());
      arrangeMatch({ status: 'cancelled', participants: [] });
      prisma.v1ChatMessage.findMany.mockResolvedValue([]);
      prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([]);

      await expect(service.messages(userA, 'room-1', {})).resolves.toMatchObject({ items: [] });
    });

    it('sendMessage: 취소된 매치 → 409 MATCH_CHAT_CLOSED', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(hostRoom());
      arrangeMatch({ status: 'cancelled', participants: [{ userId: userB.id, role: 'participant', status: 'active' }] });

      await expect(service.sendMessage(userA, 'room-1', { content: '안녕' })).rejects.toMatchObject({
        response: { code: 'MATCH_CHAT_CLOSED' },
      });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });

    it('sendMessage: 확정 참가자가 없는 주최자 → 409 MATCH_CHAT_PARTICIPANTS_REQUIRED', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(hostRoom());
      arrangeMatch({ status: 'recruiting', participants: [{ userId: userA.id, role: 'host', status: 'active' }] });

      await expect(service.sendMessage(userA, 'room-1', { content: '안녕' })).rejects.toMatchObject({
        response: { code: 'MATCH_CHAT_PARTICIPANTS_REQUIRED' },
      });
      expect(prisma.v1ChatMessage.create).not.toHaveBeenCalled();
    });
  });
});
