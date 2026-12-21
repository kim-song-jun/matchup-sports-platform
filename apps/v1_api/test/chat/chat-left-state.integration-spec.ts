import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { ChatService } from '../../src/chat/chat.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RealtimeGateway } from '../../src/realtime/realtime.gateway';
import { createV1IntegrationApp } from '../integration/integration-app';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';

const FAR_FUTURE = '9999-12-31T23:59:59.999Z';

/**
 * Participant state that must not outlive a stay in a room, with PostgreSQL. Two team rooms (the fixture team's and a second
 * team's) and several members give each check a control: what one member leaves behind in one room is cleared, while the same
 * member's other room and the other members of the same room keep theirs.
 */
describe('chat participant state across leaving, removal, re-approval and empty rooms with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  let chat: ChatService;
  let secondTeamId: string;
  let secondRoomId: string;
  let sportId: string;
  let regionId: string;

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    chat = app.get(ChatService);
    await createChatSafetyFixture(prisma);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    sportId = home.sportId;
    regionId = home.regionId;
    const second = await prisma.v1Team.create({ data: {
      ownerUserId: ids.outsider, sportId, regionId, name: 'Left State QA Second', memberCount: 2,
      memberships: { create: [{ userId: ids.outsider, role: 'owner' }, { userId: ids.b, role: 'member' }] },
    } });
    secondTeamId = second.id;
    secondRoomId = (await prisma.v1ChatRoom.create({ data: {
      teamId: second.id, lastMessageAt: new Date(),
      participants: { create: [ids.outsider, ids.b].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
    } })).id;
  });
  afterAll(async () => { await cleanup?.(); });

  const http = () => request(app.getHttpServer());
  const send = (userId: string, roomId: string, content: string) => http().post(`/api/v1/chat/rooms/${roomId}/messages`)
    .set('x-v1-user-id', userId).send({ content });
  const settle = (userId: string, roomId: string, body: Record<string, unknown>) => http().patch(`/api/v1/chat/rooms/${roomId}/me`)
    .set('x-v1-user-id', userId).send(body);
  const pinAndMute = (userId: string, roomId: string) => settle(userId, roomId, { pinned: true, mutedUntil: FAR_FUTURE }).expect(200);
  const participant = (userId: string, roomId: string) => prisma.v1ChatRoomParticipant.findUniqueOrThrow({
    where: { chatRoomId_userId: { chatRoomId: roomId, userId } },
  });
  const unreadRows = (recipientUserId: string, roomId: string) => prisma.v1Notification.count({
    where: { recipientUserId, targetType: 'chat', targetId: roomId, readAt: null },
  });
  const settingsOf = async (userId: string, roomId: string) => {
    const row = await participant(userId, roomId);
    return { status: row.status, pinned: row.pinnedAt !== null, muted: row.mutedUntil !== null };
  };
  const notificationReads = (events: jest.SpyInstance) => events.mock.calls
    .filter(([, event]) => event === 'notification:read').map(([userId, , payload]) => [userId, payload]);
  const unreadIn = async (userId: string, roomId: string) => {
    const page = await http().get('/api/v1/chat/rooms?limit=50').set('x-v1-user-id', userId).expect(200);
    return (page.body.data.items as Array<{ roomId: string; unreadCount: number }>).find((item) => item.roomId === roomId)?.unreadCount;
  };
  const say = (chatRoomId: string, senderUserId: string, sentAt: Date) => prisma.v1ChatMessage.create({
    data: { chatRoomId, senderUserId, body: '안 읽은 메시지', sentAt },
  });
  const pause = () => new Promise((resolve) => setTimeout(resolve, 25));
  /** A team room where every member sees the room's whole history. */
  const makeTeamRoom = async (name: string, ownerId: string, memberIds: string[]) => {
    const team = await prisma.v1Team.create({ data: {
      ownerUserId: ownerId, sportId, regionId, name, memberCount: memberIds.length + 1,
      memberships: { create: [{ userId: ownerId, role: 'owner' as const }, ...memberIds.map((userId) => ({ userId, role: 'member' as const }))] },
    } });
    const room = await prisma.v1ChatRoom.create({ data: {
      teamId: team.id, lastMessageAt: new Date(),
      participants: { create: [ownerId, ...memberIds].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
    } });
    return { team, room };
  };
  const createMatch = (title: string) => prisma.v1Match.create({ data: {
    hostUserId: ids.a, sportId, regionId, title, placeName: 'Left State QA Court',
    startAt: new Date('2030-01-01T12:00:00Z'), maxParticipants: 10, status: 'recruiting',
    participants: { create: { userId: ids.a, role: 'host' as const, status: 'active' as const } },
  } });
  const approveInto = async (matchId: string, userId: string) => {
    await prisma.v1MatchParticipant.upsert({
      where: { matchId_userId: { matchId, userId } },
      create: { matchId, userId, role: 'participant', status: 'active', approvedAt: new Date() },
      update: { status: 'active', cancelledAt: null, approvedAt: new Date() },
    });
    await prisma.$transaction((tx) => chat.joinMatchChatOnApproval(tx, { matchId, hostUserId: ids.a, userId, approvedAt: new Date() }));
  };
  /** Resolves once a request is waiting on a room lock, so a test cannot release its holder too early. */
  const untilBlockedOnRoomLock = async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const [{ waiting }] = await prisma.$queryRaw<Array<{ waiting: bigint }>>`
        SELECT count(*) AS waiting FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query ILIKE '%v1_chat_rooms%FOR UPDATE%' AND pid <> pg_backend_pid()`;
      if (Number(waiting) > 0) return;
      await pause();
    }
    throw new Error('no request is waiting on the room lock');
  };

  it('leaving the team clears the member\'s pin and mute and reads that room\'s chat notifications; the other room and the other members keep theirs', async () => {
    await send(ids.c, ids.room, '팀 채팅이에요').expect(201);
    await send(ids.outsider, secondRoomId, '둘째 팀 채팅이에요').expect(201);
    await pinAndMute(ids.b, ids.room);
    await pinAndMute(ids.b, secondRoomId);
    await settle(ids.a, ids.room, { pinned: true }).expect(200);
    expect(await unreadRows(ids.b, ids.room)).toBe(1);
    expect(await unreadRows(ids.b, secondRoomId)).toBe(1);

    const events = jest.spyOn(app.get(RealtimeGateway), 'emitToUser');
    await http().post(`/api/v1/teams/${ids.team}/leave`).set('x-v1-user-id', ids.b).send({}).expect(201);
    const reads = notificationReads(events);
    events.mockRestore();

    expect(await settingsOf(ids.b, ids.room)).toEqual({ status: 'left', pinned: false, muted: false });
    expect(await unreadRows(ids.b, ids.room)).toBe(0);
    expect(reads).toEqual([[ids.b, { targetType: 'chat', targetId: ids.room, count: 1 }]]);
    expect(await settingsOf(ids.b, secondRoomId)).toEqual({ status: 'active', pinned: true, muted: true });
    expect(await unreadRows(ids.b, secondRoomId)).toBe(1);
    expect(await settingsOf(ids.a, ids.room)).toEqual({ status: 'active', pinned: true, muted: false });
    expect(await unreadRows(ids.a, ids.room)).toBe(1);
  });

  it('being removed from the team does the same for the removed member only', async () => {
    await send(ids.a, ids.room, '내보내기 전 메시지').expect(201);
    await pinAndMute(ids.c, ids.room);
    expect(await unreadRows(ids.c, ids.room)).toBe(1);
    const membership = await prisma.v1TeamMembership.findFirstOrThrow({ where: { teamId: ids.team, userId: ids.c } });

    const events = jest.spyOn(app.get(RealtimeGateway), 'emitToUser');
    await http().post(`/api/v1/team-memberships/${membership.id}/remove`).set('x-v1-user-id', ids.a).send({}).expect(201);
    const reads = notificationReads(events);
    events.mockRestore();

    expect(await settingsOf(ids.c, ids.room)).toEqual({ status: 'left', pinned: false, muted: false });
    expect(await unreadRows(ids.c, ids.room)).toBe(0);
    expect(reads).toEqual([[ids.c, { targetType: 'chat', targetId: ids.room, count: 1 }]]);
    expect(await settingsOf(ids.a, ids.room)).toEqual({ status: 'active', pinned: true, muted: false });
  });

  it('a row left behind with a pin and mute (by an earlier version) comes back clean on an explicit open, and nobody else\'s settings change', async () => {
    await prisma.v1TeamMembership.update({
      where: { id: (await prisma.v1TeamMembership.findFirstOrThrow({ where: { teamId: ids.team, userId: ids.b } })).id },
      data: { status: 'active', leftAt: null },
    });
    await prisma.v1ChatRoomParticipant.update({
      where: { chatRoomId_userId: { chatRoomId: ids.room, userId: ids.b } },
      data: { pinnedAt: new Date(), mutedUntil: new Date(FAR_FUTURE) },
    });

    await http().post('/api/v1/chat/rooms/resolve').set('x-v1-user-id', ids.b).send({ targetType: 'team', targetId: ids.team }).expect(201);

    expect(await settingsOf(ids.b, ids.room)).toEqual({ status: 'active', pinned: false, muted: false });
    expect(await settingsOf(ids.b, secondRoomId)).toEqual({ status: 'active', pinned: true, muted: true });
    expect(await settingsOf(ids.a, ids.room)).toEqual({ status: 'active', pinned: true, muted: false });
  });

  it('approving a participant who was cancelled and approved again starts their match chat without the old pin and mute', async () => {
    const match = await createMatch('Left State QA Match');
    await approveInto(match.id, ids.b);
    await approveInto(match.id, ids.c);
    const roomId = (await prisma.v1ChatRoom.findUniqueOrThrow({ where: { matchId: match.id } })).id;
    await pinAndMute(ids.b, roomId);
    await pinAndMute(ids.c, roomId);

    // b cancels out of the match (the chat row stays), then the host approves b again.
    await prisma.v1MatchParticipant.update({
      where: { matchId_userId: { matchId: match.id, userId: ids.b } }, data: { status: 'cancelled', cancelledAt: new Date() },
    });
    await approveInto(match.id, ids.b);

    expect(await settingsOf(ids.b, roomId)).toEqual({ status: 'active', pinned: false, muted: false });
    expect(await settingsOf(ids.c, roomId)).toEqual({ status: 'active', pinned: true, muted: true });
  });

  describe('unread count right after a member comes back', () => {
    it('match approval: the messages from before the new approval stay hidden — nothing unread — while the other member keeps hers and the new ones count', async () => {
      const match = await createMatch('Left State QA Match Unread');
      await approveInto(match.id, ids.b);
      await approveInto(match.id, ids.c);
      const roomId = (await prisma.v1ChatRoom.findUniqueOrThrow({ where: { matchId: match.id } })).id;
      await pause();
      await say(roomId, ids.a, new Date());
      await pause();
      await say(roomId, ids.a, new Date());
      expect(await unreadIn(ids.b, roomId)).toBe(2);
      expect(await unreadIn(ids.c, roomId)).toBe(2);
      const otherRoomBefore = await unreadIn(ids.b, secondRoomId);
      expect(otherRoomBefore).toBeGreaterThan(0);

      await prisma.v1MatchParticipant.update({
        where: { matchId_userId: { matchId: match.id, userId: ids.b } }, data: { status: 'cancelled', cancelledAt: new Date() },
      });
      await pause();
      await approveInto(match.id, ids.b);

      expect(await unreadIn(ids.b, roomId)).toBe(0);
      expect(await unreadIn(ids.c, roomId)).toBe(2);
      expect(await unreadIn(ids.b, secondRoomId)).toBe(otherRoomBefore);
      await pause();
      await say(roomId, ids.a, new Date());
      expect(await unreadIn(ids.b, roomId)).toBe(1);
      expect(await unreadIn(ids.c, roomId)).toBe(3);
    });

    it('team room: opening it again and a new join approval both start with nothing unread — before and after the first open — and the member who stayed keeps her count', async () => {
      const { team, room } = await makeTeamRoom('Left State QA Third', ids.a, [ids.c, ids.b]);
      // outsider left the team earlier; both b and outsider have a chat row marked left.
      await prisma.v1TeamMembership.create({ data: { teamId: team.id, userId: ids.outsider, role: 'member', status: 'left', leftAt: new Date() } });
      await prisma.v1ChatRoomParticipant.create({ data: {
        chatRoomId: room.id, userId: ids.outsider, status: 'left', leftAt: new Date(), visibleFromAt: new Date('2020-01-01'),
      } });
      await prisma.v1ChatRoomParticipant.update({
        where: { chatRoomId_userId: { chatRoomId: room.id, userId: ids.b } }, data: { status: 'left', leftAt: new Date() },
      });
      await say(room.id, ids.a, new Date());
      await pause();
      await say(room.id, ids.a, new Date());
      expect(await unreadIn(ids.c, room.id)).toBe(2);

      await http().post('/api/v1/chat/rooms/resolve').set('x-v1-user-id', ids.b).send({ targetType: 'team', targetId: team.id }).expect(201);
      expect(await unreadIn(ids.b, room.id)).toBe(0);
      await http().get(`/api/v1/chat/rooms/${room.id}/messages`).set('x-v1-user-id', ids.b).expect(200);
      expect(await unreadIn(ids.b, room.id)).toBe(0);

      const applied = await http().post(`/api/v1/teams/${team.id}/join-applications`).set('x-v1-user-id', ids.outsider).send({}).expect(201);
      await http().post(`/api/v1/team-join-applications/${applied.body.data.applicationId}/approve`).set('x-v1-user-id', ids.a).send({}).expect(201);
      expect(await settingsOf(ids.outsider, room.id)).toMatchObject({ status: 'active' });
      expect(await unreadIn(ids.outsider, room.id)).toBe(0);
      await http().get(`/api/v1/chat/rooms/${room.id}/messages`).set('x-v1-user-id', ids.outsider).expect(200);
      expect(await unreadIn(ids.outsider, room.id)).toBe(0);

      expect(await unreadIn(ids.c, room.id)).toBe(2);
      await pause();
      await say(room.id, ids.a, new Date());
      expect(await unreadIn(ids.b, room.id)).toBe(1);
      expect(await unreadIn(ids.outsider, room.id)).toBe(1);
      expect(await unreadIn(ids.c, room.id)).toBe(3);
    });

    it('team contact: opening a left room again keeps the read position — only what arrived while away is unread — and the other room and member keep theirs', async () => {
      const makeContactRoom = async (message: string) => {
        const contact = await prisma.v1TeamContact.create({ data: {
          fromTeamId: ids.team, toTeamId: secondTeamId, requestedByUserId: ids.a, message, status: 'requested',
          expiresAt: new Date('2099-01-01T00:00:00Z'),
        } });
        const room = await prisma.v1ChatRoom.create({ data: {
          teamContactId: contact.id, lastMessageAt: new Date(),
          participants: { create: [ids.a, ids.outsider].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
        } });
        return { contact, room };
      };
      const away = await makeContactRoom('나갔다 돌아오는 컨택');
      const control = await makeContactRoom('그대로 있는 컨택');
      const after = (room: { createdAt: Date }, seconds: number) => new Date(room.createdAt.getTime() + seconds * 1000);
      const first = await say(away.room.id, ids.a, after(away.room, 1));
      await say(away.room.id, ids.a, after(away.room, 2));
      await say(control.room.id, ids.a, after(control.room, 1));
      await prisma.v1ChatRoomParticipant.update({
        where: { chatRoomId_userId: { chatRoomId: away.room.id, userId: ids.outsider } },
        data: { status: 'left', leftAt: new Date(), lastReadMessageId: first.id },
      });
      expect(await unreadIn(ids.outsider, control.room.id)).toBe(1);

      await http().post('/api/v1/chat/rooms/resolve').set('x-v1-user-id', ids.outsider)
        .send({ targetType: 'team_contact', targetId: away.contact.id }).expect(201);

      expect(await unreadIn(ids.outsider, away.room.id)).toBe(1);
      expect(await unreadIn(ids.outsider, control.room.id)).toBe(1);
      expect(await participant(ids.a, away.room.id)).toMatchObject({ lastReadMessageId: null });
    });
  });

  it('a message sent by someone whose leave commits while it waits for the room lock is refused — nothing is stored after the member left', async () => {
    const { room } = await makeTeamRoom('Left State QA Race', ids.a, [ids.c, ids.b]);
    const other = await makeTeamRoom('Left State QA Race Other', ids.outsider, [ids.b]);
    let lockTaken!: () => void;
    let release!: () => void;
    const locked = new Promise<void>((resolve) => { lockTaken = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    const leaving = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_chat_rooms WHERE id = ${room.id} FOR UPDATE`;
      await tx.v1ChatRoomParticipant.update({
        where: { chatRoomId_userId: { chatRoomId: room.id, userId: ids.b } }, data: { status: 'left', leftAt: new Date() },
      });
      lockTaken();
      await released;
    }, { timeout: 30_000, maxWait: 10_000 });
    await locked;

    const sending = send(ids.b, room.id, '나가는 중에 보내요').then((res) => res);
    await untilBlockedOnRoomLock();
    release();
    await leaving;
    const refused = await sending;

    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('PERMISSION_DENIED');
    expect(await prisma.v1ChatMessage.count({ where: { chatRoomId: room.id, senderUserId: ids.b } })).toBe(0);
    // The other members of the room and the sender's other room are unaffected.
    await send(ids.c, room.id, '남은 사람은 보내요').expect(201);
    await send(ids.b, other.room.id, '다른 방은 그대로예요').expect(201);
  });

  describe('a room with nothing visible to the viewer', () => {
    let contactRoomId: string;

    beforeAll(async () => {
      const contact = await prisma.v1TeamContact.create({ data: {
        fromTeamId: ids.team, toTeamId: secondTeamId, requestedByUserId: ids.a, message: '컨택해요', status: 'requested',
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      } });
      contactRoomId = (await prisma.v1ChatRoom.create({ data: {
        teamContactId: contact.id, lastMessageAt: new Date('2026-01-02T00:00:00Z'),
        participants: { create: [ids.a, ids.outsider].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
      } })).id;
      await prisma.v1ChatMessage.create({ data: { chatRoomId: contactRoomId, senderUserId: ids.a, body: '컨택 요청이에요', sentAt: new Date('2026-01-02T00:00:00Z') } });
      // The only message is the requester's, and the receiving manager has blocked the requester.
      await prisma.v1ChatUserBlock.create({ data: { blockerUserId: ids.outsider, blockedUserId: ids.a } });
      const row = (recipientUserId: string, targetId: string) => prisma.v1Notification.create({
        data: { recipientUserId, targetType: 'chat', targetId, title: '컨택 알림' },
      });
      await row(ids.outsider, contactRoomId);
      await row(ids.a, contactRoomId);
      await row(ids.outsider, secondRoomId);
    });

    const messages = (userId: string) => http().get(`/api/v1/chat/rooms/${contactRoomId}/messages`).set('x-v1-user-id', userId).expect(200);

    it('opening it reads that viewer\'s notifications for the room — not another room\'s, not the other member\'s', async () => {
      expect(await unreadRows(ids.outsider, contactRoomId)).toBe(1);
      const events = jest.spyOn(app.get(RealtimeGateway), 'emitToUser');

      const page = await messages(ids.outsider);
      const reads = notificationReads(events);
      events.mockRestore();

      expect(page.body.data.items).toEqual([]);
      expect(await unreadRows(ids.outsider, contactRoomId)).toBe(0);
      expect(reads).toEqual([[ids.outsider, { targetType: 'chat', targetId: contactRoomId, count: 1 }]]);
      expect(await unreadRows(ids.outsider, secondRoomId)).toBe(1);
      expect(await unreadRows(ids.a, contactRoomId)).toBe(1);
    });

    it('waits for a send in flight and leaves the bell unread when that send left a message visible', async () => {
      const contact = await prisma.v1TeamContact.create({ data: {
        fromTeamId: ids.team, toTeamId: secondTeamId, requestedByUserId: ids.a, message: '진행 중인 전송', status: 'requested',
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      } });
      const busyRoomId = (await prisma.v1ChatRoom.create({ data: {
        teamContactId: contact.id, lastMessageAt: new Date('2026-01-02T00:00:00Z'),
        participants: { create: [ids.a, ids.outsider].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
      } })).id;
      await prisma.v1Notification.create({ data: { recipientUserId: ids.outsider, targetType: 'chat', targetId: busyRoomId, title: '컨택 알림' } });

      let lockTaken!: () => void;
      let release!: () => void;
      const locked = new Promise<void>((resolve) => { lockTaken = resolve; });
      const released = new Promise<void>((resolve) => { release = resolve; });
      const inFlightSend = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM v1_chat_rooms WHERE id = ${busyRoomId} FOR UPDATE`;
        await tx.v1ChatMessage.create({ data: { chatRoomId: busyRoomId, senderUserId: ids.b, body: '아직 커밋되지 않은 메시지' } });
        lockTaken();
        await released;
      }, { timeout: 30_000, maxWait: 10_000 });
      await locked;
      const opening = http().get(`/api/v1/chat/rooms/${busyRoomId}/messages`).set('x-v1-user-id', ids.outsider).then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 500));
      release();
      await inFlightSend;
      const page = await opening;

      expect(page.status).toBe(200);
      expect(page.body.data.items).toEqual([]);
      expect(await unreadRows(ids.outsider, busyRoomId)).toBe(1);
    });

    it('a viewer who sees messages is not read by merely listing them — the read marker does that', async () => {
      const page = await messages(ids.a);

      expect(page.body.data.items).toHaveLength(1);
      expect(await unreadRows(ids.a, contactRoomId)).toBe(1);
    });
  });
});
