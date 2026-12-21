/**
 * Leaving a chat room and muting it, walked through the real service on a stateful in-memory fake. Two team-match
 * rooms and three managers give the controls a narrowing change needs: leaving one room leaves the other room and the
 * other members alone, and a muted member differs from an unmuted one in the same room.
 */
import { Test } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService } from './chat.service';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

type Row = Record<string, any>;

const user = (id: string) => ({ id, email: `${id}@teameet.v1`, accountStatus: 'active' as const, onboardingStatus: 'completed' as const });
const hostCaptain = user('host-captain');
const awayCaptain = user('away-captain');
const awayManager = user('away-manager');
const ROOM_CREATED_AT = new Date('2026-10-11T00:00:00.000Z');
const FUTURE = new Date('2999-01-01T00:00:00.000Z');

function world() {
  const memberships: Row[] = [
    { userId: hostCaptain.id, teamId: 'team-host', role: 'owner', status: 'active' },
    { userId: awayCaptain.id, teamId: 'team-away', role: 'owner', status: 'active' },
    { userId: awayManager.id, teamId: 'team-away', role: 'manager', status: 'active' },
  ];
  const matches: Record<string, Row> = {
    'tm-1': { id: 'tm-1', hostTeamId: 'team-host', approvedApplicantTeamId: 'team-away', platformManaged: false, createdByUserId: null },
    'tm-2': { id: 'tm-2', hostTeamId: 'team-host', approvedApplicantTeamId: 'team-away', platformManaged: false, createdByUserId: null },
  };
  const rooms: Row[] = [];
  const participants: Row[] = [];
  const notifications: Row[] = [];
  const messages: Row[] = [];
  let caller = hostCaptain.id;

  const isManager = (userId: string, teamId: string | null) => memberships.some(
    (m) => m.userId === userId && m.teamId === teamId && m.status === 'active' && ['owner', 'manager'].includes(m.role),
  );
  const roomMatch = (room: Row) => matches[room.teamMatchId];
  const withUser = (row: Row) => ({ ...row, user: { id: row.userId, profile: { nickname: row.userId, displayName: null, profileImageUrl: null } } });
  const roomShape = (room: Row | undefined) => room && ({
    ...room, matchId: null, teamId: null, teamContactId: null, match: null, team: null, teamContact: null, messages: [],
    teamMatch: { title: '팀 매치', ...roomMatch(room) },
    participants: participants.filter((p) => p.chatRoomId === room.id && p.userId === caller).map(withUser),
  });
  const participantKey = (where: Row) => (where.id
    ? (p: Row) => p.id === where.id
    : (p: Row) => p.chatRoomId === where.chatRoomId_userId.chatRoomId && p.userId === where.chatRoomId_userId.userId);

  const prisma: Row = {
    v1ChatRoom: {
      findUnique: jest.fn(async ({ where }: { where: Row }) => rooms.find((r) => r.teamMatchId === where.teamMatchId) ?? null),
      create: jest.fn(async ({ data }: { data: Row }) => {
        const room = { id: `room-${rooms.length + 1}`, createdAt: ROOM_CREATED_AT, lastMessageAt: null, ...data };
        rooms.push(room);
        return room;
      }),
      findFirst: jest.fn(async ({ where }: { where: Row }) => roomShape(rooms.find((r) => r.id === where.id))),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    v1ChatRoomParticipant: {
      findUnique: jest.fn(async ({ where }: { where: Row }) => participants.find(participantKey(where)) ?? null),
      create: jest.fn(async ({ data }: { data: Row }) => { participants.push({ id: `p-${participants.length}`, mutedUntil: null, pinnedAt: null, ...data }); }),
      createMany: jest.fn(async ({ data }: { data: Row[] }) => {
        for (const row of data) {
          if (!participants.some((p) => p.chatRoomId === row.chatRoomId && p.userId === row.userId)) {
            participants.push({ id: `p-${participants.length}`, mutedUntil: null, pinnedAt: null, ...row });
          }
        }
      }),
      update: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const target = participants.find(participantKey(where))!;
        Object.assign(target, data);
        return target;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const target = participants.find((p) => p.id === where.id && (where.visibleFromAt !== null || p.visibleFromAt === null));
        if (target) Object.assign(target, data);
        return { count: target ? 1 : 0 };
      }),
      // Recipient selection: room, status and sender exclusion come from the query; entitlement is the managers' membership.
      findMany: jest.fn(async ({ where }: { where: Row }) => participants.filter((p) => {
        const match = roomMatch(rooms.find((r) => r.id === p.chatRoomId)!);
        return p.chatRoomId === where.chatRoomId && p.status === where.status && p.userId !== where.userId.not
          && (isManager(p.userId, match.hostTeamId) || isManager(p.userId, match.approvedApplicantTeamId));
      })),
    },
    v1TeamMatch: {
      findFirst: jest.fn(async ({ where }: { where: Row }) => {
        const match = matches[where.id];
        return isManager(caller, match.hostTeamId) || isManager(caller, match.approvedApplicantTeamId) ? match : null;
      }),
    },
    v1TeamMembership: {
      findMany: jest.fn(async ({ where }: { where: Row }) => memberships.filter(
        (m) => where.teamId.in.includes(m.teamId) && where.role.in.includes(m.role) && m.status === where.status,
      )),
    },
    v1AdminUser: { findFirst: jest.fn(async () => null) },
    v1ChatMessage: {
      create: jest.fn(async ({ data }: { data: Row }) => {
        const message = { id: `message-${messages.length + 1}`, sentAt: new Date(), messageType: 'text', ...data };
        messages.push(message);
        return message;
      }),
      findFirst: jest.fn(async ({ where }: { where: Row }) => messages.find(
        (m) => m.chatRoomId === where.chatRoomId && m.senderUserId === where.senderUserId && m.systemEventType === where.systemEventType,
      ) ?? null),
    },
    $queryRaw: jest.fn(async () => []),
    v1NotificationPreference: { findMany: jest.fn(async () => []) },
    v1Notification: {
      createMany: jest.fn(async ({ data }: { data: Row[] }) => { notifications.push(...data); }),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    v1OutboxEvent: { createMany: jest.fn(async () => ({ count: 1 })) },
    v1StatusChangeLog: { create: jest.fn(async () => ({})) },
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma)),
  };
  return { prisma, participants, notifications, as: (id: string) => { caller = id; } };
}

describe('ChatService — 채팅방 나가기·알림 끄기', () => {
  let w: ReturnType<typeof world>;
  let service: ChatService;
  const realtimeGateway = { emitToUser: jest.fn() };
  const logger = { warn: jest.fn() };
  const notified = (roomId: string) => w.notifications.filter((n) => n.targetId === roomId).map((n) => n.recipientUserId).sort();
  const participant = (userId: string, roomId: string) => w.participants.find((p) => p.userId === userId && p.chatRoomId === roomId)!;
  const liveTo = (userId: string) => realtimeGateway.emitToUser.mock.calls.filter(([id, event]) => id === userId && event === 'chat:message');

  beforeEach(async () => {
    w = world();
    const module = await Test.createTestingModule({
      providers: [
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: PrismaService, useValue: w.prisma },
        { provide: RealtimeGateway, useValue: realtimeGateway },
        { provide: getLoggerToken(ChatService.name), useValue: logger },
      ],
    }).compile();
    service = module.get(ChatService);
    // Both rooms exist and everyone is enrolled, as after the first open of each.
    w.as(hostCaptain.id);
    await service.resolve(hostCaptain, { targetType: 'team_match', targetId: 'tm-1' });
    await service.resolve(hostCaptain, { targetType: 'team_match', targetId: 'tm-2' });
    jest.clearAllMocks();
    w.notifications.length = 0;
  });

  it('나간 사람은 그 방 알림·실시간 메시지를 더 받지 않고, 다른 방과 다른 참여자는 그대로다', async () => {
    w.as(awayManager.id);
    await service.leave(awayManager, 'room-1', {});
    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'left' });
    expect(participant(awayManager.id, 'room-2')).toMatchObject({ status: 'active' });
    expect(participant(awayCaptain.id, 'room-1')).toMatchObject({ status: 'active' });
    jest.clearAllMocks();

    w.as(hostCaptain.id);
    await service.sendMessage(hostCaptain, 'room-1', { content: '첫 방' });
    await service.sendMessage(hostCaptain, 'room-2', { content: '둘째 방' });

    expect(notified('room-1')).toEqual([awayCaptain.id]);
    expect(notified('room-2')).toEqual([awayCaptain.id, awayManager.id].sort());
    expect(liveTo(awayManager.id)).toHaveLength(1);
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith(awayManager.id, 'chat:message', expect.objectContaining({ roomId: 'room-1' }));
  });

  it('새 메시지가 와도 나간 방이 되살아나지 않는다', async () => {
    w.as(awayManager.id);
    await service.leave(awayManager, 'room-1', {});

    w.as(hostCaptain.id);
    await service.sendMessage(hostCaptain, 'room-1', { content: '또 보내요' });
    w.as(awayCaptain.id);
    await service.sendMessage(awayCaptain, 'room-1', { content: '답장이에요' });

    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'left' });
    // The host's message notified the away captain, the away captain's reply notified the host; never the leaver.
    expect(notified('room-1')).toEqual([awayCaptain.id, hostCaptain.id]);
  });

  it('나갈 때 고정·알림 끄기가 지워져, 다시 들어가면 깨끗한 상태로 시작한다', async () => {
    Object.assign(participant(awayManager.id, 'room-1'), { pinnedAt: new Date(), mutedUntil: FUTURE });
    w.as(awayManager.id);

    await service.leave(awayManager, 'room-1', {});
    await service.resolve(awayManager, { targetType: 'team_match', targetId: 'tm-1' });

    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'active', pinnedAt: null, mutedUntil: null });
  });

  it('화면 진입 때 자동으로 부른 resolve(keepLeft)는 나간 방을 두고, 직접 연 resolve 만 다시 들어간다', async () => {
    w.as(awayManager.id);
    await service.leave(awayManager, 'room-1', {});

    await service.resolve(awayManager, { targetType: 'team_match', targetId: 'tm-1', keepLeft: true });
    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'left' });

    await service.resolve(awayManager, { targetType: 'team_match', targetId: 'tm-1' });
    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'active', leftAt: null });
  });

  it('keepLeft 도 자격 없는 사용자에게는 방을 열어 주지 않는다', async () => {
    const outsider = user('outsider');
    w.as(outsider.id);

    await expect(service.resolve(outsider, { targetType: 'team_match', targetId: 'tm-1', keepLeft: true })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
  });

  it('알림을 끈 참여자는 알림 행·푸시 일감만 받지 않고 실시간 메시지는 받는다 — 같은 방 다른 참여자는 그대로 받는다', async () => {
    participant(awayManager.id, 'room-1').mutedUntil = FUTURE;

    w.as(hostCaptain.id);
    await service.sendMessage(hostCaptain, 'room-1', { content: '조용히' });

    expect(notified('room-1')).toEqual([awayCaptain.id]);
    expect(liveTo(awayManager.id)).toHaveLength(1);
    expect(liveTo(awayCaptain.id)).toHaveLength(1);
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith(awayManager.id, 'notification:new', expect.anything());
  });

  it('알림 끄기는 방마다 따로다 — 한 방을 꺼도 다른 방 알림은 온다', async () => {
    participant(awayManager.id, 'room-1').mutedUntil = FUTURE;

    w.as(hostCaptain.id);
    await service.sendMessage(hostCaptain, 'room-2', { content: '다른 방' });

    expect(notified('room-2')).toEqual([awayCaptain.id, awayManager.id].sort());
  });
});
