/**
 * chat.service.team-contact.spec.ts
 *
 * "팀 컨택의 채팅 흡수" §3.3, §3.5, §3.6 계약 테스트:
 *   - sendMessage: 컨택이 requested(미만료)면 409 TEAM_CONTACT_NOT_ACCEPTED 로 막는다
 *   - sendMessage: 컨택이 accepted 면 통과한다
 *   - sendMessage: requested 인데 만료 시각이 지났으면 expired 로 계산해 막는다
 *   - resolve(team_contact): 나중에 들어오는 운영진의 참가자 visibleFromAt = room.createdAt
 *   - rooms(): 목록 항목에 teamContact 블록 + mySide 가 실린다
 *
 * Each test asserts REAL behavior (error codes, mutation payloads, return shapes).
 */
import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService } from './chat.service';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

const userU1 = { id: 'u1', email: 'u1@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const userU2 = { id: 'u2', email: 'u2@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };

/** team_contact 채팅방 fixture — chat.service.spec.ts 의 makeRoom() 패턴을 따른다. */
function makeRoom(status: string, expiresAt = new Date(Date.now() + 86400000), toTeamMemberships: Array<{ id: string }> = []) {
  return {
    id: 'room-1', status: 'active', matchId: null, teamId: null, teamMatchId: null, teamContactId: 'c1',
    match: null, team: null, teamMatch: null,
    teamContact: { id: 'c1', fromTeamId: 'A', toTeamId: 'B', status, expiresAt, declineReason: null, fromTeam: { id: 'A', name: '가팀' }, toTeam: { id: 'B', name: '나팀', memberships: toTeamMemberships } },
    participants: [{ id: 'p1', userId: 'u1', status: 'active', visibleFromAt: new Date(0), pinnedAt: null, mutedUntil: null, lastReadMessageId: null, user: { id: 'u1', profile: null } }],
    messages: [],
  };
}

describe('ChatService — team_contact', () => {
  let service: ChatService;
  const realtimeGateway = { emitToUser: jest.fn() } as unknown as RealtimeGateway;
  const logger = { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() };

  let prisma: {
    v1ChatRoom: { findFirst: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock; create: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    v1ChatMessage: { findMany: jest.Mock; findUnique: jest.Mock; create: jest.Mock; count: jest.Mock; groupBy: jest.Mock };
    v1ChatRoomParticipant: { create: jest.Mock; findUnique: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    v1Notification: { createMany: jest.Mock; updateMany: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    v1NotificationPreference: { findMany: jest.Mock };
    v1TeamContact: { findFirst: jest.Mock; updateMany: jest.Mock };
    v1TeamMembership: { findFirst: jest.Mock };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      v1ChatRoom: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1ChatMessage: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), count: jest.fn().mockResolvedValue(0), groupBy: jest.fn().mockResolvedValue([]) },
      v1ChatRoomParticipant: { create: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue({ id: 'p-u1' }), findMany: jest.fn().mockResolvedValue([]), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1Notification: { createMany: jest.fn().mockResolvedValue({ count: 0 }), updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
      v1NotificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamContact: { findFirst: jest.fn().mockResolvedValue({ fromTeamId: 'A', toTeamId: 'B' }), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TeamMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'membership-1' }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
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

  it('컨택이 requested 면 전송을 409 TEAM_CONTACT_NOT_ACCEPTED 로 막는다', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom('requested'));

    await expect(service.sendMessage(userU1, 'room-1', { content: '안녕하세요' })).rejects.toMatchObject({
      response: { code: 'TEAM_CONTACT_NOT_ACCEPTED' },
    });
    await expect(service.sendMessage(userU1, 'room-1', { content: '안녕하세요' })).rejects.toThrow(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('컨택이 accepted 면 전송이 통과한다', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom('accepted'));
    prisma.v1ChatMessage.create.mockResolvedValue({
      id: 'msg-1', chatRoomId: 'room-1', senderUserId: userU1.id, body: '안녕하세요', status: 'sent', sentAt: new Date(),
    });

    const result = await service.sendMessage(userU1, 'room-1', { content: '안녕하세요' });

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(result).toMatchObject({ roomId: 'room-1', content: '안녕하세요' });
  });

  it('requested 인데 만료 시각이 지났으면 expired 로 계산해 막는다', async () => {
    prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom('requested', new Date(Date.now() - 1000)));

    await expect(service.sendMessage(userU1, 'room-1', { content: '안녕하세요' })).rejects.toMatchObject({
      response: { code: 'TEAM_CONTACT_NOT_ACCEPTED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('resolve 로 나중에 들어오는 운영진은 visibleFromAt 이 방 생성 시각이다', async () => {
    const createdAt = new Date('2026-08-01T00:00:00.000Z');
    prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', teamContactId: 'c1', status: 'active', createdAt });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue(null);
    prisma.v1ChatRoomParticipant.create.mockResolvedValue({});

    await service.resolve(userU2, { targetType: 'team_contact', targetId: 'c1' });

    expect(prisma.v1ChatRoomParticipant.create).toHaveBeenCalledWith({
      data: { chatRoomId: 'room-1', userId: userU2.id, status: 'active', visibleFromAt: createdAt },
    });
  });

  it.each([
    ['null', null],
    ['방 생성 시각보다 늦은 값', new Date('2026-08-05T00:00:00.000Z')],
  ])('이미 active 인 참가자의 visibleFromAt 이 %s 이면 방 생성 시각으로 당긴다', async (_label, visibleFromAt) => {
    const createdAt = new Date('2026-08-01T00:00:00.000Z');
    prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', teamContactId: 'c1', status: 'active', createdAt });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'p2', status: 'active', visibleFromAt });

    await service.resolve(userU2, { targetType: 'team_contact', targetId: 'c1' });

    expect(prisma.v1ChatRoomParticipant.create).not.toHaveBeenCalled();
    expect(prisma.v1ChatRoomParticipant.update).toHaveBeenCalledWith({ where: { id: 'p2' }, data: { visibleFromAt: createdAt } });
  });

  it('나갔다가 직접 다시 연 컨택 방은 읽은 위치를 그대로 두고 열람 경계만 방 생성 시각으로 되돌린다 — 고정·알림 끄기는 지운다', async () => {
    const createdAt = new Date('2026-08-01T00:00:00.000Z');
    prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', teamContactId: 'c1', status: 'active', createdAt });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({
      id: 'p2', status: 'left', visibleFromAt: createdAt, lastReadMessageId: 'read-before-leaving', pinnedAt: new Date(), mutedUntil: new Date(),
    });

    await service.resolve(userU2, { targetType: 'team_contact', targetId: 'c1' });

    expect(prisma.v1ChatRoomParticipant.update).toHaveBeenCalledWith({
      where: { id: 'p2' },
      data: { status: 'active', leftAt: null, visibleFromAt: createdAt, pinnedAt: null, mutedUntil: null },
    });
  });

  it('페이지 진입 resolve(keepLeft)는 나간 컨택 방을 그대로 둔다', async () => {
    const createdAt = new Date('2026-08-01T00:00:00.000Z');
    prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', teamContactId: 'c1', status: 'active', createdAt });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'p2', status: 'left', visibleFromAt: createdAt });

    await service.resolve(userU2, { targetType: 'team_contact', targetId: 'c1', keepLeft: true });

    expect(prisma.v1ChatRoomParticipant.update).not.toHaveBeenCalled();
  });

  it('이미 active 이고 visibleFromAt 이 방 생성 시각 이하면 건드리지 않는다', async () => {
    const createdAt = new Date('2026-08-01T00:00:00.000Z');
    prisma.v1ChatRoom.findUnique.mockResolvedValue({ id: 'room-1', teamContactId: 'c1', status: 'active', createdAt });
    prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'p2', status: 'active', visibleFromAt: createdAt });

    await service.resolve(userU2, { targetType: 'team_contact', targetId: 'c1' });

    expect(prisma.v1ChatRoomParticipant.update).not.toHaveBeenCalled();
  });

  it('방 목록 항목에 teamContact 블록과 mySide 가 실린다 — 방마다 멤버십을 따로 조회하지 않는다', async () => {
    // u1 은 fromTeam(A) 의 owner 지 toTeam(B) 소속이 아니므로(include 된 toTeam.memberships 가 빈 배열) mySide 는 'from'.
    prisma.v1ChatRoom.findMany.mockResolvedValueOnce([makeRoom('accepted')]);

    const result = await service.rooms(userU1, {});

    expect(result.items[0].teamContact).toMatchObject({
      contactId: 'c1',
      status: 'accepted',
      declineReason: null,
      mySide: 'from',
      fromTeam: { id: 'A', name: '가팀' },
      toTeam: { id: 'B', name: '나팀' },
    });
    expect(result.items[0].linkedTarget).toMatchObject({ type: 'team_contact', route: '/teams/B' });
    expect(result.items[0].teamContact?.toTeam).toEqual({ id: 'B', name: '나팀' });
    // N+1 방지: 목록 조회 include 가 호출자 기준 멤버십을 실어 오므로 별도 findFirst 가 없다.
    expect(prisma.v1TeamMembership.findFirst).not.toHaveBeenCalled();
    const select = prisma.v1ChatRoom.findMany.mock.calls[0][0].select;
    expect(select.teamContact.select.toTeam.select.memberships.where).toMatchObject({ userId: 'u1', status: 'active' });
  });

  it('받는 팀 운영진이면 mySide 가 to 다', async () => {
    prisma.v1ChatRoom.findMany.mockResolvedValue([makeRoom('requested', undefined, [{ id: 'm-to' }])]);

    const result = await service.rooms(userU1, {});

    expect(result.items[0].teamContact).toMatchObject({ mySide: 'to' });
    expect(result.items[0].linkedTarget).toMatchObject({ route: '/teams/A' });
  });

  // 컨택의 수락·거절은 이 방 안에서만 한다 — 컨택이 끝나기 전에 나가면 받는 팀 운영진이 그 컨택을 처리할 곳을 잃는다.
  const PAST = new Date(Date.now() - 1000);
  describe.each([
    ['요청 중(requested)', 'requested', undefined, false],
    ['수락됨(accepted)', 'accepted', undefined, false],
    ['거절됨(declined)', 'declined', undefined, true],
    ['철회됨(withdrawn)', 'withdrawn', undefined, true],
    ['만료됨(expired)', 'expired', undefined, true],
    ['요청 중인데 만료 시각이 지남', 'requested', PAST, true],
  ] as const)('컨택 방 나가기 — %s', (_label, status, expiresAt, leavable) => {
    it(leavable ? 'detail 이 canLeave 를 열고, leave 가 참여를 끝내며 이 방의 알림을 모두 읽음 처리한다' : 'detail 이 canLeave=false 를 알리고, leave 는 409 TEAM_CONTACT_ACTIVE 로 아무것도 바꾸지 않는다', async () => {
      prisma.v1ChatRoom.findFirst.mockResolvedValue(makeRoom(status, expiresAt));
      prisma.v1ChatRoomParticipant.findUnique.mockResolvedValue({ id: 'p-u1', status: 'active' });

      const detail = await service.detail(userU1, 'room-1');
      expect(detail).toMatchObject(leavable
        ? { canLeave: true, leaveBlockedReason: null }
        : { canLeave: false, leaveBlockedReason: 'TEAM_CONTACT_ACTIVE' });

      if (leavable) {
        await expect(service.leave(userU1, 'room-1', {})).resolves.toMatchObject({ roomId: 'room-1', status: 'left' });
        // The contact's own notifications share this target and no longer need a separate guard: the contact is over.
        expect(prisma.v1Notification.updateMany).toHaveBeenCalledWith({
          where: { recipientUserId: 'u1', targetType: 'chat', targetId: 'room-1', readAt: null },
          data: { readAt: expect.any(Date) },
        });
      } else {
        await expect(service.leave(userU1, 'room-1', {})).rejects.toMatchObject({ response: { code: 'TEAM_CONTACT_ACTIVE' } });
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.v1ChatRoomParticipant.updateMany).not.toHaveBeenCalled();
        expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
      }
    });
  });
});
