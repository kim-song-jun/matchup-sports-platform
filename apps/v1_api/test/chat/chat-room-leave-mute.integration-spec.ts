import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { moveReadMarker, recordChatNotifications } from '../../src/chat/chat-notification-delivery';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RealtimeGateway } from '../../src/realtime/realtime.gateway';
import { createV1IntegrationApp } from '../integration/integration-app';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';

/**
 * Two team-match rooms between the fixture team (owner `a`) and an away team (owner `outsider`), plus the fixture's team
 * room. Leaving one room must leave the other room and the other member alone.
 */
describe('leaving and muting chat rooms with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  let matchIds: [string, string];
  let roomIds: [string, string];
  let awayTeamId: string;
  const away = ids.outsider;

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    const awayTeam = await prisma.v1Team.create({ data: {
      ownerUserId: away, sportId: home.sportId, regionId: home.regionId, name: 'Leave QA Away',
      memberships: { create: [{ userId: away, role: 'owner' }] },
    } });
    const makeMatch = (title: string) => prisma.v1TeamMatch.create({ data: {
      title, sportId: home.sportId, regionId: home.regionId, placeName: 'Leave QA Court', startAt: new Date('2030-01-01T12:00:00Z'),
      createdByUserId: ids.a, hostTeamId: ids.team, approvedApplicantTeamId: awayTeam.id, status: 'matched',
    } });
    awayTeamId = awayTeam.id;
    matchIds = [(await makeMatch('Leave QA 1')).id, (await makeMatch('Leave QA 2')).id];
  });
  afterAll(async () => { await cleanup?.(); });

  const http = () => request(app.getHttpServer());
  const resolve = (userId: string, targetId: string, keepLeft?: boolean) => http().post('/api/v1/chat/rooms/resolve')
    .set('x-v1-user-id', userId).send({ targetType: 'team_match', targetId, ...(keepLeft === undefined ? {} : { keepLeft }) });
  const send = (userId: string, roomId: string, content = '채팅이에요') => http().post(`/api/v1/chat/rooms/${roomId}/messages`)
    .set('x-v1-user-id', userId).send({ content });
  const leave = (userId: string, roomId: string) => http().post(`/api/v1/chat/rooms/${roomId}/leave`).set('x-v1-user-id', userId).send({});
  const listed = async (userId: string) => (await http().get('/api/v1/chat/rooms').query({ limit: 50 }).set('x-v1-user-id', userId).expect(200))
    .body.data.items as Array<{ roomId: string; unreadCount: number; muted: boolean }>;
  const listedIds = async (userId: string) => (await listed(userId)).map((item) => item.roomId);
  const status = async (userId: string, roomId: string) => (await prisma.v1ChatRoomParticipant.findUniqueOrThrow({
    where: { chatRoomId_userId: { chatRoomId: roomId, userId } },
  })).status;
  const unreadRows = (recipientUserId: string, roomId: string) => prisma.v1Notification.count({
    where: { recipientUserId, targetType: 'chat', targetId: roomId, readAt: null },
  });
  /** Unread messages the bell holds for the room: a message either adds a row or merges into the unread one. */
  const unreadMessages = async (recipientUserId: string, roomId: string) => (await prisma.v1Notification.aggregate({
    where: { recipientUserId, targetType: 'chat', targetId: roomId, readAt: null }, _sum: { mergedCount: true },
  }))._sum.mergedCount ?? 0;

  it('opens both rooms for both managers and lists them', async () => {
    const opened: string[] = [];
    for (const matchId of matchIds) {
      opened.push((await resolve(ids.a, matchId).expect(201)).body.data.roomId);
      await resolve(away, matchId).expect(201);
    }
    roomIds = [opened[0], opened[1]];
    expect(await listedIds(away)).toEqual(expect.arrayContaining(roomIds));
    await send(ids.a, roomIds[0], '첫 방 안녕하세요').expect(201);
    await send(ids.a, roomIds[1], '둘째 방 안녕하세요').expect(201);
    expect(await unreadRows(away, roomIds[0])).toBe(1);
  });

  it('leaving removes the room from that member\'s list and reads its chat notifications; the other room and member are untouched', async () => {
    const events = jest.spyOn(app.get(RealtimeGateway), 'emitToUser');
    const res = await leave(away, roomIds[0]).expect(201);
    expect(res.body.data).toMatchObject({ roomId: roomIds[0], status: 'left' });
    expect(events).toHaveBeenCalledWith(away, 'notification:read', { targetType: 'chat', targetId: roomIds[0], count: 1 });
    events.mockRestore();

    expect(await listedIds(away)).toEqual([roomIds[1]]);
    expect(await unreadRows(away, roomIds[0])).toBe(0);
    expect(await unreadRows(away, roomIds[1])).toBe(1);
    expect(await listedIds(ids.a)).toEqual(expect.arrayContaining(roomIds));
    expect(await status(ids.a, roomIds[0])).toBe('active');
    expect(await status(away, roomIds[1])).toBe('active');
    await leave(away, roomIds[0]).expect(409);
    await http().get(`/api/v1/chat/rooms/${roomIds[0]}`).set('x-v1-user-id', away).expect(403);
  });

  it('a new message does not bring the left room back or notify the leaver', async () => {
    const before = await prisma.v1Notification.count({ where: { recipientUserId: away, targetId: roomIds[0] } });
    const events = jest.spyOn(app.get(RealtimeGateway), 'emitToUser');
    await send(ids.a, roomIds[0], '나간 뒤에 보내요').expect(201);
    expect(events.mock.calls.some(([id, event]) => id === away && event === 'chat:message')).toBe(false);
    events.mockRestore();

    expect(await status(away, roomIds[0])).toBe('left');
    expect(await listedIds(away)).toEqual([roomIds[1]]);
    expect(await prisma.v1Notification.count({ where: { recipientUserId: away, targetId: roomIds[0] } })).toBe(before);
  });

  it('an automatic resolve keeps the room left; opening it on purpose brings it back', async () => {
    await resolve(away, matchIds[0], true).expect(201);
    expect(await status(away, roomIds[0])).toBe('left');
    expect(await listedIds(away)).toEqual([roomIds[1]]);

    await resolve(away, matchIds[0]).expect(201);
    expect(await status(away, roomIds[0])).toBe('active');
    expect(await listedIds(away)).toEqual(expect.arrayContaining(roomIds));
  });

  it('a team chat cannot be left; muting it keeps the unread count rising and the live message coming', async () => {
    await leave(ids.b, ids.room).expect(409);
    expect(await status(ids.b, ids.room)).toBe('active');

    await http().patch(`/api/v1/chat/rooms/${ids.room}/me`).set('x-v1-user-id', ids.b)
      .send({ mutedUntil: '9999-12-31T23:59:59.999Z' }).expect(200);
    const before = (await listed(ids.b)).find((item) => item.roomId === ids.room)!;
    expect(before.muted).toBe(true);
    const rowsBefore = await prisma.v1Notification.count({ where: { recipientUserId: ids.b, targetId: ids.room } });
    const unreadBefore = await unreadMessages(ids.a, ids.room);
    const events = jest.spyOn(app.get(RealtimeGateway), 'emitToUser');
    await send(ids.c, ids.room, '음소거한 방').expect(201);

    const after = (await listed(ids.b)).find((item) => item.roomId === ids.room)!;
    expect(after.unreadCount).toBe(before.unreadCount + 1);
    expect(events.mock.calls.some(([id, event]) => id === ids.b && event === 'chat:message')).toBe(true);
    events.mockRestore();
    expect(await prisma.v1Notification.count({ where: { recipientUserId: ids.b, targetId: ids.room } })).toBe(rowsBefore);
    // Another member of the same room is unaffected by b's mute.
    expect(await unreadMessages(ids.a, ids.room)).toBe(unreadBefore + 1);
  });

  it('refuses to leave a team contact room until the contact ends — the room is where it is accepted or declined', async () => {
    const contact = await prisma.v1TeamContact.create({ data: {
      fromTeamId: ids.team, toTeamId: awayTeamId, requestedByUserId: ids.a, message: 'hello', status: 'requested', expiresAt: new Date('2099-01-01T00:00:00Z'),
    } });
    const room = await prisma.v1ChatRoom.create({ data: {
      teamContactId: contact.id, participants: { create: [{ userId: away, visibleFromAt: new Date('2020-01-01') }] },
    } });
    const detail = async () => (await http().get(`/api/v1/chat/rooms/${room.id}`).set('x-v1-user-id', away).expect(200)).body.data;

    expect(await detail()).toMatchObject({ canLeave: false, leaveBlockedReason: 'TEAM_CONTACT_ACTIVE' });
    expect((await leave(away, room.id).expect(409)).body.code).toBe('TEAM_CONTACT_ACTIVE');
    await prisma.v1TeamContact.update({ where: { id: contact.id }, data: { status: 'accepted' } });
    expect(await detail()).toMatchObject({ canLeave: false, leaveBlockedReason: 'TEAM_CONTACT_ACTIVE' });
    await leave(away, room.id).expect(409);
    expect(await status(away, room.id)).toBe('active');

    await prisma.v1TeamContact.update({ where: { id: contact.id }, data: { status: 'declined' } });
    expect(await detail()).toMatchObject({ canLeave: true, leaveBlockedReason: null });
    await leave(away, room.id).expect(201);
    expect(await status(away, room.id)).toBe('left');
  });

  it('writes no notification row for a member who left after the recipients were chosen', async () => {
    await prisma.v1ChatRoomParticipant.update({ where: { chatRoomId_userId: { chatRoomId: roomIds[1], userId: away } }, data: { status: 'left' } });
    const before = await prisma.v1Notification.count({ where: { recipientUserId: away, targetId: roomIds[1] } });

    const result = await prisma.$transaction((tx) => recordChatNotifications(tx, {
      roomId: roomIds[1], messageId: 'message-after-leave', sentAt: new Date(), recipientUserIds: [away, ids.a], title: 't', body: 'b',
    }));

    expect([...result.created.keys(), ...result.merged]).toEqual([ids.a]);
    expect(await prisma.v1Notification.count({ where: { recipientUserId: away, targetId: roomIds[1] } })).toBe(before);
    await resolve(away, matchIds[1]).expect(201);
    expect(await status(away, roomIds[1])).toBe('active');
  });

  it('writes no notification row for a member who muted the room after the recipients were chosen', async () => {
    await prisma.v1ChatRoomParticipant.update({
      where: { chatRoomId_userId: { chatRoomId: roomIds[1], userId: away } }, data: { mutedUntil: new Date('2999-01-01T00:00:00Z') },
    });
    const before = await prisma.v1Notification.count({ where: { recipientUserId: away, targetId: roomIds[1] } });

    const result = await prisma.$transaction((tx) => recordChatNotifications(tx, {
      roomId: roomIds[1], messageId: 'message-after-mute', sentAt: new Date(), recipientUserIds: [away, ids.a], title: 't', body: 'b',
    }));

    expect([...result.created.keys(), ...result.merged]).toEqual([ids.a]);
    expect(await prisma.v1Notification.count({ where: { recipientUserId: away, targetId: roomIds[1] } })).toBe(before);
    await prisma.v1ChatRoomParticipant.update({ where: { chatRoomId_userId: { chatRoomId: roomIds[1], userId: away } }, data: { mutedUntil: null } });
  });

  it('a leave waits for the room lock a send holds, so it cannot slip between the send\'s recipient choice and its writes', async () => {
    let lockTaken!: () => void;
    let release!: () => void;
    const taken = new Promise<void>((resolveLock) => { lockTaken = resolveLock; });
    const gate = new Promise<void>((resolveGate) => { release = resolveGate; });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_chat_rooms WHERE id = ${roomIds[1]} FOR UPDATE`;
      lockTaken();
      await gate;
    });
    await taken;

    let finished = false;
    const leaving = leave(away, roomIds[1]).then((res) => { finished = true; return res; });
    await new Promise((resolveWait) => setTimeout(resolveWait, 400));
    expect(finished).toBe(false);
    release();
    await holder;
    expect((await leaving).status).toBe(201);
    expect(await status(away, roomIds[1])).toBe('left');
    await resolve(away, matchIds[1]).expect(201);
  });

  it('two concurrent leaves by the same member end in one success, one 409 and one status log row', async () => {
    const participantId = (await prisma.v1ChatRoomParticipant.findUniqueOrThrow({
      where: { chatRoomId_userId: { chatRoomId: roomIds[1], userId: away } },
    })).id;
    const logsBefore = await prisma.v1StatusChangeLog.count({ where: { targetType: 'chat_room_participant', targetId: participantId, toStatus: 'left' } });

    const codes = (await Promise.all([leave(away, roomIds[1]), leave(away, roomIds[1])])).map((res) => res.status).sort();

    expect(codes).toEqual([201, 409]);
    expect(await prisma.v1StatusChangeLog.count({ where: { targetType: 'chat_room_participant', targetId: participantId, toStatus: 'left' } })).toBe(logsBefore + 1);
  });

  it('a read marker, pin or mute write that lands after the member left changes nothing', async () => {
    // The previous test left `away` out of the second room.
    expect(await status(away, roomIds[1])).toBe('left');
    const last = await prisma.v1ChatMessage.findFirstOrThrow({ where: { chatRoomId: roomIds[1] }, orderBy: { sentAt: 'desc' } });

    const moved = await moveReadMarker(prisma, {
      roomId: roomIds[1], userId: away, lastReadMessageId: last.id, readUpTo: last.sentAt, now: new Date(),
      pinnedAt: new Date(), mutedUntil: new Date('2999-01-01T00:00:00Z'),
    });

    expect(moved).toBeNull();
    expect(await prisma.v1ChatRoomParticipant.findUniqueOrThrow({
      where: { chatRoomId_userId: { chatRoomId: roomIds[1], userId: away } },
    })).toMatchObject({ status: 'left', pinnedAt: null, mutedUntil: null });
    await resolve(away, matchIds[1]).expect(201);
  });
});
