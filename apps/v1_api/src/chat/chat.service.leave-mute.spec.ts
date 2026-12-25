/**
 * Leaving a chat room and muting it, walked through the real service on a stateful in-memory fake. Two team-match
 * rooms and three managers give the controls a narrowing change needs: leaving one room leaves the other room and the
 * other members alone, and a muted member differs from an unmuted one in the same room. Room row locks are modelled
 * (`FOR UPDATE` holds until the transaction ends), so a leave that races a send can be walked through step by step.
 */
import { Prisma } from '@prisma/client';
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

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

/** Lets every request that can make progress without waiting on a lock or a gate do so. */
const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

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
  const statusLogs: Row[] = [];
  const roomLocks = new Map<string, Promise<void>>();
  /** Runs at the named point of a send, so a test can let another request act in between. */
  const hooks: {
    beforeMerge?: () => Promise<void>;
    afterRecipientsChosen?: () => Promise<void>;
    beforeParticipantUpdate?: () => Promise<void>;
    beforeRoomLock?: () => Promise<void>;
  } = {};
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
      createMany: jest.fn(async ({ data }: { data: Row[] }) => {
        if (rooms.some((r) => r.teamMatchId === data[0].teamMatchId)) return { count: 0 };
        rooms.push({ id: `room-${rooms.length + 1}`, createdAt: ROOM_CREATED_AT, lastMessageAt: null, ...data[0] });
        return { count: 1 };
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: Row }) => rooms.find((r) => r.teamMatchId === where.teamMatchId)),
      findFirst: jest.fn(async ({ where }: { where: Row }) => roomShape(rooms.find((r) => r.id === where.id))),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    v1ChatRoomParticipant: {
      findUnique: jest.fn(async ({ where }: { where: Row }) => participants.find(participantKey(where)) ?? null),
      findFirst: jest.fn(async ({ where }: { where: Row }) => participants.find(
        (p) => p.chatRoomId === where.chatRoomId && p.userId === where.userId && p.status === where.status,
      ) ?? null),
      createMany: jest.fn(async ({ data }: { data: Row[] }) => {
        for (const row of data) {
          if (!participants.some((p) => p.chatRoomId === row.chatRoomId && p.userId === row.userId)) {
            participants.push({ id: `p-${participants.length}`, mutedUntil: null, pinnedAt: null, ...row });
          }
        }
      }),
      update: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        await hooks.beforeParticipantUpdate?.();
        const target = participants.find(participantKey(where));
        if (!target || (where.status !== undefined && target.status !== where.status)) {
          throw new Prisma.PrismaClientKnownRequestError('Record to update not found.', { code: 'P2025', clientVersion: 'test' });
        }
        Object.assign(target, data);
        return target;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const target = where.id
          ? participants.find((p) => p.id === where.id && (where.visibleFromAt !== null || p.visibleFromAt === null))
          : participants.find((p) => p.chatRoomId === where.chatRoomId && p.userId === where.userId && p.status === where.status);
        if (target) Object.assign(target, data);
        return { count: target ? 1 : 0 };
      }),
      // Recipient selection and the write-time recheck: room, status, sender exclusion and the `in` narrowing come from
      // the query; entitlement is the managers' membership.
      findMany: jest.fn(async ({ where }: { where: Row }) => participants.filter((p) => {
        const match = roomMatch(rooms.find((r) => r.id === p.chatRoomId)!);
        return p.chatRoomId === where.chatRoomId && p.status === where.status && p.userId !== where.userId.not
          && (!where.userId.in || where.userId.in.includes(p.userId))
          && (!where.OR || where.OR.some((clause: Row) => (clause.mutedUntil === null ? p.mutedUntil === null || p.mutedUntil === undefined : p.mutedUntil <= clause.mutedUntil.lte)))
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
    v1NotificationPreference: { findMany: jest.fn(async () => { await hooks.afterRecipientsChosen?.(); return []; }) },
    v1Notification: {
      createMany: jest.fn(async ({ data }: { data: Row[] }) => { notifications.push(...data); }),
      updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const rows = notifications.filter((n) => n.recipientUserId === where.recipientUserId && n.targetId === where.targetId && !n.readAt);
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      }),
    },
    v1OutboxEvent: { createMany: jest.fn(async () => ({ count: 1 })) },
    v1StatusChangeLog: { create: jest.fn(async ({ data }: { data: Row }) => { statusLogs.push(data); return data; }) },
    // Each transaction gets its own `$queryRaw`: a room's `FOR UPDATE` waits for the holder and is released when the
    // transaction ends. The merge statement is where a send can be paused with its recipients already chosen.
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => {
      const held: Array<() => void> = [];
      const tx = {
        ...prisma,
        $queryRaw: jest.fn(async (strings: string[], ...values: unknown[]) => {
          const text = strings.join('?');
          if (/FROM v1_chat_rooms WHERE id = \? FOR UPDATE/.test(text)) {
            await hooks.beforeRoomLock?.();
            const roomId = String(values[0]);
            while (roomLocks.has(roomId)) await roomLocks.get(roomId);
            let release!: () => void;
            roomLocks.set(roomId, new Promise<void>((resolve) => { release = () => { roomLocks.delete(roomId); resolve(); }; }));
            held.push(release);
          } else if (/UPDATE v1_notifications n/.test(text)) {
            await hooks.beforeMerge?.();
          }
          return [];
        }),
      };
      try {
        return await callback(tx);
      } finally {
        for (const release of held) release();
      }
    }),
  };
  return { prisma, participants, notifications, messages, statusLogs, hooks, as: (id: string) => { caller = id; } };
}

describe('ChatService — 채팅방 나가기·알림 끄기', () => {
  let w: ReturnType<typeof world>;
  let service: ChatService;
  const realtimeGateway = { emitToUser: jest.fn() };
  const logger = { warn: jest.fn() };
  const notified = (roomId: string) => w.notifications.filter((n) => n.targetId === roomId).map((n) => n.recipientUserId).sort();
  const unread = (userId: string, roomId: string) => w.notifications.filter((n) => n.recipientUserId === userId && n.targetId === roomId && !n.readAt);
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

  it('나가기는 그 방의 내 안 읽은 알림만 읽는다 — 다른 방과 같은 방의 다른 참여자 알림은 그대로다', async () => {
    const row = (recipientUserId: string, targetId: string) => ({ id: `${recipientUserId}@${targetId}`, recipientUserId, targetType: 'chat', targetId, readAt: null });
    w.notifications.push(row(awayManager.id, 'room-1'), row(awayManager.id, 'room-2'), row(awayCaptain.id, 'room-1'));
    w.as(awayManager.id);

    await service.leave(awayManager, 'room-1', {});

    expect(w.notifications.filter((n) => !n.readAt).map((n) => n.id).sort())
      .toEqual([`${awayCaptain.id}@room-1`, `${awayManager.id}@room-2`].sort());
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(awayManager.id, 'notification:read', { targetType: 'chat', targetId: 'room-1', count: 1 });
  });

  it('고정·알림 끄기를 지우지 않고 나간 행(이전 버전이 남긴 것)도 다시 들어갈 때 깨끗이 시작한다 — 다른 방·다른 참여자 설정은 그대로다', async () => {
    const staleLeft = { status: 'left', leftAt: new Date(), pinnedAt: new Date(), mutedUntil: FUTURE };
    Object.assign(participant(awayManager.id, 'room-1'), staleLeft, { lastReadMessageId: 'read-in-room-1' });
    Object.assign(participant(awayManager.id, 'room-2'), { pinnedAt: new Date(), mutedUntil: FUTURE });
    Object.assign(participant(awayCaptain.id, 'room-1'), { pinnedAt: new Date(), mutedUntil: FUTURE });
    w.as(awayManager.id);

    await service.resolve(awayManager, { targetType: 'team_match', targetId: 'tm-1' });

    // The read position stays, so only messages that arrived while the member was away count as unread.
    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'active', pinnedAt: null, mutedUntil: null, lastReadMessageId: 'read-in-room-1' });
    expect(participant(awayManager.id, 'room-2')).toMatchObject({ pinnedAt: expect.any(Date), mutedUntil: FUTURE });
    expect(participant(awayCaptain.id, 'room-1')).toMatchObject({ pinnedAt: expect.any(Date), mutedUntil: FUTURE });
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

  it('나가기와 메시지 전송이 겹쳐도 — 보내는 쪽이 받는 사람을 고른 뒤 나가도 — 나간 사람에게 안 읽은 채팅 알림이 남지 않는다', async () => {
    const choseRecipients = deferred();
    const proceed = deferred();
    w.hooks.beforeMerge = async () => { choseRecipients.resolve(); await proceed.promise; };

    w.as(hostCaptain.id);
    const sending = service.sendMessage(hostCaptain, 'room-1', { content: '겹쳐요' });
    await choseRecipients.promise;
    w.as(awayManager.id);
    const leaving = service.leave(awayManager, 'room-1', {});
    await settle();
    proceed.resolve();
    await Promise.all([sending, leaving]);

    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'left' });
    expect(unread(awayManager.id, 'room-1')).toEqual([]);
    // The message itself was sent and the other member still got it.
    expect(notified('room-1')).toEqual([awayCaptain.id, awayManager.id].sort());
  });

  it('나가는 사람 본인의 전송이 나가기와 겹쳐도 — 자격을 확인한 뒤 나가기가 먼저 커밋되면 — 나간 뒤에 메시지가 들어가지 않는다', async () => {
    w.as(awayManager.id);
    // The send has passed its eligibility check; the leave commits before the send takes the room lock.
    w.hooks.beforeRoomLock = async () => {
      w.hooks.beforeRoomLock = undefined;
      await service.leave(awayManager, 'room-1', {});
    };

    await expect(service.sendMessage(awayManager, 'room-1', { content: '나가는 중에 보내요' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });

    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'left' });
    expect(w.messages.filter((message) => message.chatRoomId === 'room-1' && message.senderUserId === awayManager.id)).toEqual([]);
    expect(notified('room-1')).toEqual([]);
    // The leaver can still send in the room they stayed in, and the other member in this one.
    await service.sendMessage(awayManager, 'room-2', { content: '다른 방은 그대로예요' });
    w.as(awayCaptain.id);
    await service.sendMessage(awayCaptain, 'room-1', { content: '남은 사람은 보내요' });
    expect(w.messages.map((message) => `${message.chatRoomId}:${message.senderUserId}`).sort())
      .toEqual([`room-1:${awayCaptain.id}`, `room-2:${awayManager.id}`].sort());
  });

  it('받는 사람을 고른 뒤 잠금 없이 나간 사람(팀 탈퇴 등)에게는 알림 행을 쓰지 않는다', async () => {
    w.hooks.afterRecipientsChosen = async () => { Object.assign(participant(awayManager.id, 'room-1'), { status: 'left' }); };

    w.as(hostCaptain.id);
    await service.sendMessage(hostCaptain, 'room-1', { content: '그새 나갔어요' });

    expect(notified('room-1')).toEqual([awayCaptain.id]);
  });

  it('받는 사람을 고른 뒤 알림을 끈 사람에게는 알림 행·알림 이벤트를 만들지 않고, 대화는 실시간으로 받는다', async () => {
    w.hooks.afterRecipientsChosen = async () => { participant(awayManager.id, 'room-1').mutedUntil = FUTURE; };

    w.as(hostCaptain.id);
    await service.sendMessage(hostCaptain, 'room-1', { content: '그새 껐어요' });

    expect(notified('room-1')).toEqual([awayCaptain.id]);
    expect(liveTo(awayManager.id)).toHaveLength(1);
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith(awayManager.id, 'notification:new', expect.anything());
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalledWith(awayManager.id, 'notification:updated', expect.anything());
  });

  it('고정·알림 끄기 요청이 나가기와 겹쳐 나간 뒤에 쓰이려 하면 막힌다 — 나간 행에 고정·음소거가 남지 않는다', async () => {
    w.as(awayManager.id);
    // The request has passed its active-member check; the member leaves before its write lands.
    w.hooks.beforeParticipantUpdate = async () => {
      w.hooks.beforeParticipantUpdate = undefined;
      await service.leave(awayManager, 'room-1', {});
    };

    await expect(service.updateMe(awayManager, 'room-1', { mutedUntil: FUTURE.toISOString(), pinned: true })).rejects.toMatchObject({
      response: { code: 'NOT_FOUND' },
    });

    expect(participant(awayManager.id, 'room-1')).toMatchObject({ status: 'left', pinnedAt: null, mutedUntil: null });
  });

  it('같은 사람의 나가기가 동시에 두 번 와도 한 번만 처리된다 — 두 번째는 409 이고 이력은 한 줄이다', async () => {
    w.as(awayManager.id);

    const results = await Promise.allSettled([service.leave(awayManager, 'room-1', {}), service.leave(awayManager, 'room-1', {})]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [failure] = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    expect(failure.reason).toMatchObject({ response: { code: 'ALREADY_PROCESSED' } });
    expect(w.statusLogs.filter((log) => log.targetId === participant(awayManager.id, 'room-1').id)).toHaveLength(1);
  });
});
