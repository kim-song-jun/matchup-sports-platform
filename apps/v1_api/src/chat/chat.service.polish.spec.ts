import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService } from './chat.service';
import { chatSafetyVersion } from './chat-safety-version';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

const userA = { id: 'user-a', email: 'a@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const userB = { id: 'user-b', email: 'b@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };

function makeRoom(visibleFromAt: Date | null = new Date('1970-01-01T00:00:00.000Z')) {
  return {
    id: 'room-1',
    matchId: 'match-1',
    teamId: null,
    teamMatchId: null,
    status: 'active',
    lastMessageAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    match: { id: 'match-1', title: 'Test match' },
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
        visibleFromAt,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: { id: userA.id, profile: { nickname: 'Alice', displayName: null, profileImageUrl: null } },
      },
    ],
    messages: [],
  };
}


// The page's safetyVersion is keyed with the session secret.
const savedSessionSecret = process.env.V1_SESSION_SECRET;
beforeAll(() => {
  process.env.V1_SESSION_SECRET = 'x'.repeat(48);
});
afterAll(() => {
  if (savedSessionSecret === undefined) delete process.env.V1_SESSION_SECRET;
  else process.env.V1_SESSION_SECRET = savedSessionSecret;
});

describe('ChatService room polish', () => {
  let service: ChatService;
  let prisma: {
    v1ChatRoom: { findFirst: jest.Mock; findUnique: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    v1Match: { findFirst: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock };
    v1MatchParticipant: { findFirst: jest.Mock; groupBy: jest.Mock };
    v1ChatMessage: { findMany: jest.Mock; findFirst: jest.Mock; findUnique: jest.Mock; create: jest.Mock; count: jest.Mock };
    v1ChatRoomParticipant: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    v1Notification: { createMany: jest.Mock; updateMany: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    v1ChatUserBlock: { findMany: jest.Mock };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  let realtime: { emitToUser: jest.Mock };

  beforeEach(async () => {
    realtime = { emitToUser: jest.fn() };
    prisma = {
      v1ChatRoom: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      v1Match: {
        findMany: jest.fn().mockResolvedValue([]),
        // 열람 시작(matchChatHistory) — 승인 시각이 없는 참가자: 예전처럼 입장 시각부터 보인다.
        findUnique: jest.fn().mockResolvedValue({ hostUserId: 'host-user', participants: [] }),
        findFirst: jest.fn().mockResolvedValue({
          hostUserId: 'host-user',
          participants: [{ userId: userA.id, role: 'participant' }],
        }),
      },
      v1MatchParticipant: { findFirst: jest.fn().mockResolvedValue({ id: 'match-participant-a' }), groupBy: jest.fn().mockResolvedValue([]) },
      v1ChatMessage: { findMany: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn(), create: jest.fn(), count: jest.fn() },
      v1ChatRoomParticipant: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      v1Notification: { createMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1StatusChangeLog: { create: jest.fn() },
      v1ChatUserBlock: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    const p = prisma;
    prisma.$transaction.mockImplementation((cb: (tx: typeof p) => Promise<unknown>) => cb(p));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: realtime },
        { provide: getLoggerToken(ChatService.name), useValue: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } },
      ],
    }).compile();

    service = module.get(ChatService);
  });

  /** 처음 여는 개인매치 참가자(열람 경계 없음) — 승인 시각 09:00, 방 생성 08:00. */
  function firstEntryAfterApproval(existingJoinedLines: number) {
    const approvedAt = new Date('2026-06-21T09:00:00Z');
    prisma.v1ChatRoom.findFirst.mockResolvedValue({ ...makeRoom(null), createdAt: new Date('2026-06-21T08:00:00Z') });
    prisma.v1Match.findUnique.mockResolvedValue({ hostUserId: 'host-user', participants: [{ approvedAt }] });
    prisma.v1ChatMessage.count.mockResolvedValue(existingJoinedLines);
    prisma.v1ChatMessage.create.mockImplementation(async ({ data }: { data: { sentAt: Date } }) => ({
      id: 'join-1', body: 'Alice님이 들어왔어요', sentAt: data.sentAt,
    }));
    prisma.v1ChatRoomParticipant.updateMany.mockResolvedValue({ count: 1 });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ visibleFromAt: approvedAt });
    prisma.v1ChatMessage.findMany.mockResolvedValue([]);
    prisma.v1ChatRoom.findUnique.mockResolvedValue({
      id: 'room-1', matchId: 'match-1', teamId: null, teamMatchId: null, teamMatch: null, teamContactId: null, teamContact: null,
    });
    // 입장 줄 전달 대상 조회(보낸 사람 제외)에는 B 가 남아 있고, 목록용 참여자 조회는 비어 있다.
    prisma.v1ChatRoomParticipant.findMany.mockImplementation(async ({ where }: { where: { userId?: { not: string } } }) =>
      where.userId?.not === userA.id ? [{ userId: userB.id }] : [],
    );
    return approvedAt;
  }

  it('개인매치 참가자가 방을 처음 열면 \'들어왔어요\'를 입장 시각이 아니라 참가 승인 시각에 남긴다', async () => {
    const approvedAt = firstEntryAfterApproval(0);

    await service.messages(userA, 'room-1', { limit: 30 });
    await new Promise(setImmediate);

    expect(prisma.v1ChatRoomParticipant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'participant-a', visibleFromAt: null }, data: { visibleFromAt: approvedAt } }),
    );
    expect(prisma.v1ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ chatRoomId: 'room-1', senderUserId: userA.id, messageType: 'system', systemEventType: 'joined', sentAt: approvedAt }),
    }));
    // 지난 시각의 줄 — 방 목록 정렬(lastMessageAt)은 더 늦을 때만 밀고, 열려 있는 방에 실시간으로 밀어 넣지 않는다.
    expect(prisma.v1ChatRoom.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'room-1', OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: approvedAt } }] },
    }));
    expect(prisma.v1ChatRoom.update).not.toHaveBeenCalled();
    expect(realtime.emitToUser).not.toHaveBeenCalled();
  });

  it('이미 \'들어왔어요\'가 있는 참가자가 방을 나갔다 다시 열면 지금 시각에 남기고 다른 참여자에게 실시간으로 알린다', async () => {
    const approvedAt = firstEntryAfterApproval(1);

    await service.messages(userA, 'room-1', { limit: 30 });
    await new Promise(setImmediate);

    const sentAt = prisma.v1ChatMessage.create.mock.calls[0][0].data.sentAt as Date;
    expect(sentAt.getTime()).toBeGreaterThan(approvedAt.getTime());
    expect(prisma.v1ChatRoom.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { lastMessageAt: sentAt } }));
    // 저장한 입장 줄이 방의 다른 참여자에게 chat:message 로 뜬다 — 들어온 본인은 받지 않는다.
    expect(realtime.emitToUser.mock.calls).toEqual([
      [userB.id, 'chat:message', expect.objectContaining({ messageId: 'join-1', roomId: 'room-1', messageType: 'system', systemEventType: 'joined' })],
    ]);
  });

  it('시스템 줄도 방을 잠그고, 방의 마지막 메시지보다 1ms 이상 뒤에 남기며 방 시각을 앞으로만 민다 · 지난 시각 줄은 그 시각 그대로', async () => {
    const last = new Date('2026-12-20T12:00:00.000Z');
    prisma.$queryRaw.mockResolvedValue([{ lastMessageAt: last }]);
    prisma.v1ChatMessage.create.mockImplementation(async ({ data }: { data: { body: string; sentAt: Date } }) => ({ id: 'line', ...data }));

    const now = await service.recordSystemLine(prisma as never, { chatRoomId: 'room-1', userId: userA.id, event: null, body: '컨택을 수락했어요', at: new Date(last.getTime() - 5) });
    const past = await service.recordSystemLine(prisma as never, { chatRoomId: 'room-1', userId: userA.id, event: null, body: '예전 줄', at: new Date(last.getTime() - 60_000), backdated: true });

    const [[lock, ...lockValues]] = prisma.$queryRaw.mock.calls as unknown as Array<[string[], ...unknown[]]>;
    expect(lock.join('?')).toContain('FROM v1_chat_rooms WHERE id = ? FOR UPDATE');
    expect(lockValues).toEqual(['room-1']);
    expect(now.sentAt).toEqual(new Date(last.getTime() + 1));
    expect(past.sentAt).toEqual(new Date(last.getTime() - 60_000));
    expect(prisma.v1ChatRoom.updateMany.mock.calls.map(([args]) => args)).toEqual([
      { where: { id: 'room-1', OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: now.sentAt } }] }, data: { lastMessageAt: now.sentAt } },
      { where: { id: 'room-1', OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: past.sentAt } }] }, data: { lastMessageAt: past.sentAt } },
    ]);
    expect(prisma.v1ChatRoom.update).not.toHaveBeenCalled();
  });

  describe('block version around the page read', () => {
    const blockAt = (n: number) => ({ blockerUserId: `blocker-${n}`, blockedUserId: userA.id, createdAt: new Date(2026, 11, 21, 0, 0, n) });
    let blocks: Array<ReturnType<typeof blockAt>>;
    beforeEach(() => {
      blocks = [];
      prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom(new Date('2026-06-21T09:00:00Z')));
      prisma.v1ChatUserBlock.findMany.mockImplementation(async () => [...blocks]);
    });

    it('returns the version read on both sides of an undisturbed page read, reading the page once', async () => {
      prisma.v1ChatMessage.findMany.mockResolvedValue([]);
      const page = await service.messages(userA, 'room-1', { limit: 30 });
      expect(page.safetyVersion).toBe(chatSafetyVersion(userA.id, []));
      expect(prisma.v1ChatMessage.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1ChatUserBlock.findMany).toHaveBeenCalledTimes(2);
    });

    it('reads the page again when a block lands during the read, and returns the version after it', async () => {
      prisma.v1ChatMessage.findMany.mockImplementation(async () => {
        if (prisma.v1ChatMessage.findMany.mock.calls.length === 1) blocks.push(blockAt(1));
        return [];
      });
      const page = await service.messages(userA, 'room-1', { limit: 30 });
      expect(prisma.v1ChatMessage.findMany).toHaveBeenCalledTimes(2);
      expect(page.safetyVersion).toBe(chatSafetyVersion(userA.id, [blockAt(1)]));
    });

    it('returns no page while blocks keep changing: a retryable 503 CHAT_SAFETY_CHANGING', async () => {
      prisma.v1ChatMessage.findMany.mockImplementation(async () => {
        blocks.push(blockAt(prisma.v1ChatMessage.findMany.mock.calls.length));
        return [];
      });
      const read = service.messages(userA, 'room-1', { limit: 30 });
      await expect(read).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(read).rejects.toMatchObject({ response: { code: 'CHAT_SAFETY_CHANGING' } });
      expect(prisma.v1ChatMessage.findMany).toHaveBeenCalledTimes(2);
    });

    it('an older page follows the same rule, so a block made while scrolling up is noticed too', async () => {
      prisma.v1ChatMessage.findMany.mockImplementation(async () => {
        if (prisma.v1ChatMessage.findMany.mock.calls.length === 1) blocks.push(blockAt(1));
        return [];
      });
      const page = await service.messages(userA, 'room-1', { limit: 30, cursor: 'message-9' });
      expect(prisma.v1ChatMessage.findMany).toHaveBeenCalledTimes(2);
      expect(page.safetyVersion).toBe(chatSafetyVersion(userA.id, [blockAt(1)]));
    });
  });

  it('returns visible messages with Kakao-style unread counts', async () => {
    const visibleFromAt = new Date('2026-06-21T09:00:00Z');
    const messageSentAt = new Date('2026-06-21T10:00:00Z');
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom(visibleFromAt));
    prisma.v1ChatMessage.findMany.mockResolvedValue([
      {
        id: 'message-1',
        chatRoomId: 'room-1',
        senderUserId: userA.id,
        body: 'ping',
        status: 'sent',
        messageType: 'text',
        systemEventType: null,
        sentAt: messageSentAt,
        senderUser: { id: userA.id, profile: { nickname: 'Alice', displayName: null, profileImageUrl: null } },
      },
      {
        id: 'join-1',
        chatRoomId: 'room-1',
        senderUserId: userB.id,
        body: 'Bob joined',
        status: 'sent',
        messageType: 'system',
        systemEventType: 'joined',
        sentAt: new Date('2026-06-21T09:30:00Z'),
        senderUser: { id: userB.id, profile: { nickname: 'Bob', displayName: null, profileImageUrl: null } },
      },
    ]);
    // 읽은 사람 조회(chatMessageReaders): A 는 이 메시지까지 읽었고 B 는 아직이다. C 도 안 읽었지만 A 와 차단 관계다.
    prisma.$queryRaw.mockResolvedValue([
      { userId: userA.id, visibleFromAt, lastReadAt: messageSentAt, blockedWith: [] },
      { userId: userB.id, visibleFromAt, lastReadAt: null, blockedWith: [] },
      { userId: 'user-c', visibleFromAt, lastReadAt: null, blockedWith: [userA.id] },
    ]);

    // Both readers are still entitled to the room.
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userA.id }, { userId: userB.id }, { userId: 'user-c' }]);

    const result = await service.messages(userA, 'room-1', { limit: 30 });

    expect(prisma.v1ChatMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ chatRoomId: 'room-1', sentAt: { gte: visibleFromAt } }),
      }),
    );
    // 차단 쌍은 화면에 나온 사람 메시지의 보낸 사람만 묻는다 — 시스템 줄(B)은 읽음 수가 없어 빠진다.
    expect(prisma.$queryRaw.mock.calls[0].slice(1)).toEqual([[userA.id], [userA.id], 'room-1']);
    expect(result.items).toEqual([
      expect.objectContaining({ messageId: 'message-1', messageType: 'text', unreadCount: 1 }),
      expect.objectContaining({ messageId: 'join-1', messageType: 'system', systemEventType: 'joined', unreadCount: 0 }),
    ]);
  });

  it('사진 메시지는 imageUrl 을 싣고 읽지 않은 수에 들어간다 — 숨김 메시지는 사진도 내리지 않는다', async () => {
    const visibleFromAt = new Date('2026-06-21T09:00:00Z');
    const sentAt = new Date('2026-06-21T10:00:00Z');
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom(visibleFromAt));
    const imageMessage = (id: string, status: string) => ({
      id,
      chatRoomId: 'room-1',
      senderUserId: userA.id,
      body: '사진',
      status,
      messageType: 'image',
      systemEventType: null,
      sentAt,
      attachmentAsset: { url: `/uploads/2026/10/${id}.jpg` },
      senderUser: { id: userA.id, profile: { nickname: 'Alice', displayName: null, profileImageUrl: null } },
    });
    prisma.v1ChatMessage.findMany.mockResolvedValue([imageMessage('photo-1', 'sent'), imageMessage('photo-2', 'hidden')]);
    prisma.$queryRaw.mockResolvedValue([
      { userId: userA.id, visibleFromAt, lastReadAt: sentAt, blockedWith: [] },
      { userId: userB.id, visibleFromAt, lastReadAt: null, blockedWith: [] },
    ]);

    // Both readers are still entitled to the room.
    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userA.id }, { userId: userB.id }, { userId: 'user-c' }]);

    const result = await service.messages(userA, 'room-1', { limit: 30 });

    expect(prisma.v1ChatMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ include: expect.objectContaining({ attachmentAsset: { select: expect.objectContaining({ url: true }) } }) }),
    );
    expect(result.items).toEqual([
      expect.objectContaining({ messageId: 'photo-1', messageType: 'image', content: '사진', imageUrl: '/uploads/2026/10/photo-1.jpg', unreadCount: 1 }),
      expect.objectContaining({ messageId: 'photo-2', content: null, imageUrl: null }),
    ]);
  });

  it('공유 메시지는 shareCard 를 싣는다 — 숨김 메시지는 카드도 내리지 않는다', async () => {
    const visibleFromAt = new Date('2026-06-21T09:00:00Z');
    const sentAt = new Date('2026-06-21T10:00:00Z');
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom(visibleFromAt));
    const card = { kind: 'match', targetId: 'm-1', title: '토요일 풋살', startAt: '2026-06-27T10:00:00.000Z', place: '잠실', sub: null, route: '/matches/m-1' };
    const shareMessage = (id: string, status: string) => ({
      id, chatRoomId: 'room-1', senderUserId: userA.id, body: '[매치] 토요일 풋살', status, messageType: 'share',
      systemEventType: null, sentAt, attachmentAsset: null, shareCard: card,
      senderUser: { id: userA.id, profile: { nickname: 'Alice', displayName: null, profileImageUrl: null } },
    });
    prisma.v1ChatMessage.findMany.mockResolvedValue([shareMessage('share-1', 'sent'), shareMessage('share-2', 'hidden')]);
    prisma.v1Match.findMany.mockResolvedValue([{
      id: 'm-1', hostUserId: 'host-user', status: 'recruiting', title: '토요일 풋살', startAt: new Date('2026-06-27T10:00:00Z'), endAt: null,
      deadlineAt: null, proceedConfirmedAt: null, maxParticipants: 10, placeName: '잠실', imageUrl: null, sport: { code: 'futsal' }, participants: [], applications: [],
    }]);
    prisma.$queryRaw.mockResolvedValue([
      { userId: userA.id, visibleFromAt, lastReadAt: sentAt, blockedWith: [] },
      { userId: userB.id, visibleFromAt, lastReadAt: null, blockedWith: [] },
    ]);

    prisma.v1ChatRoomParticipant.findMany.mockResolvedValue([{ userId: userA.id }, { userId: userB.id }]);

    const result = await service.messages(userA, 'room-1', { limit: 30 });

    expect(result.items).toEqual([
      expect.objectContaining({ messageId: 'share-1', messageType: 'share', shareCard: expect.objectContaining(card), unreadCount: 1 }),
      expect.objectContaining({ messageId: 'share-2', content: null, shareCard: null }),
    ]);
  });

  it('rejects read markers before the participant visible window', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom(new Date('2026-06-21T09:00:00Z')));
    prisma.v1ChatMessage.findUnique.mockResolvedValue({
      id: 'old-message',
      chatRoomId: 'room-1',
      sentAt: new Date('2026-06-21T08:59:00Z'),
    });

    await expect(service.updateMe(userA, 'room-1', { lastReadMessageId: 'old-message' })).rejects.toThrow(BadRequestException);
    expect(prisma.v1ChatRoomParticipant.update).not.toHaveBeenCalled();
  });
});
