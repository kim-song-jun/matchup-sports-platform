import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request = require('supertest');
import { CHAT_PUSH_SEND_TYPE, CHAT_PUSH_TYPE } from '../../src/chat/chat-notification-delivery';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createV1IntegrationApp } from '../integration/integration-app';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';

/** `X-Client-Message-Id` is stored per sender: a resend of the same attempt returns the stored message instead of a second row. */
describe('chat client message ids with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  const base = `/api/v1/chat/rooms/${ids.room}/messages`;
  const otherRoom = '9a190000-0000-4000-8000-0000000000a6';

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const team = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team }, select: { sportId: true, regionId: true } });
    const otherTeam = await prisma.v1Team.create({ data: { ownerUserId: ids.b, sportId: team.sportId, regionId: team.regionId, name: '전송 id QA 다른 팀', memberCount: 1 } });
    await prisma.v1ChatRoom.create({ data: { id: otherRoom, teamId: otherTeam.id, lastMessageAt: new Date() } });
  });
  afterAll(async () => { await cleanup?.(); });

  const send = (cid: string | null, content: string, userId: string = ids.b) => {
    const req = request(app.getHttpServer()).post(base).set('x-v1-user-id', userId);
    return (cid === null ? req : req.set('X-Client-Message-Id', cid)).send({ content });
  };
  const rowsWith = (cid: string) => prisma.v1ChatMessage.count({ where: { clientMessageId: cid } });
  /** The room's notification rows and push jobs: what a send writes besides the message. */
  const sideEffects = async () => ({
    notifications: await prisma.v1Notification.findMany({
      where: { targetId: ids.room },
      select: { id: true, recipientUserId: true, mergedCount: true, body: true, createdAt: true, pushDueAt: true, readAt: true },
      orderBy: { id: 'asc' },
    }),
    pushJobs: await prisma.v1OutboxEvent.count({ where: { aggregateId: ids.room, type: CHAT_PUSH_TYPE } }),
    sendJobs: await prisma.v1OutboxEvent.count({ where: { aggregateId: ids.room, type: CHAT_PUSH_SEND_TYPE } }),
  });
  /** Starts the room's notifications afresh, so the next send's rows count only that send. */
  const readAllNotifications = () =>
    prisma.v1Notification.updateMany({ where: { targetId: ids.room, readAt: null }, data: { readAt: new Date() } });

  it('a resend with the same id returns the stored message and adds no row or notification', async () => {
    const cid = 'cid-resend-0001';
    const first = await send(cid, '토요일 7시에 봐요').expect(201);
    const afterFirst = await sideEffects();
    expect(afterFirst.notifications.some((n) => n.readAt === null)).toBe(true);
    expect(afterFirst.pushJobs).toBeGreaterThan(0);

    const again = await send(cid, '토요일 7시에 봐요').expect(201);

    expect(again.body.data).toMatchObject({ messageId: first.body.data.messageId, content: '토요일 7시에 봐요', clientMessageId: cid });
    expect(await rowsWith(cid)).toBe(1);
    // Not merged in again (mergedCount, body), no new or moved push (pushDueAt, CHAT_PUSH / CHAT_PUSH_SEND jobs).
    expect(await sideEffects()).toEqual(afterFirst);
  });

  it('concurrent sends with the same id store one row and both answer with it', async () => {
    const cid = 'cid-race-0001';
    await readAllNotifications();
    const [a, b] = await Promise.all([send(cid, '동시에'), send(cid, '동시에')]);

    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.data.messageId).toBe(b.body.data.messageId);
    expect(await rowsWith(cid)).toBe(1);
    // The losing request's transaction rolled back whole: its message was never merged into the recipients' rows.
    const unread = (await sideEffects()).notifications.filter((n) => n.readAt === null);
    expect(unread.length).toBeGreaterThan(0);
    expect(unread.map((n) => n.mergedCount)).toEqual(unread.map(() => 1));
  });

  it('the same id is independent per sender, and sends without an id never collide', async () => {
    const cid = 'cid-per-sender-0001';
    const fromB = await send(cid, 'B 가 보냄', ids.b).expect(201);
    const fromC = await send(cid, 'C 가 보냄', ids.c).expect(201);
    expect(fromB.body.data.messageId).not.toBe(fromC.body.data.messageId);

    await send(null, '아이디 없음 1').expect(201);
    await send(null, '아이디 없음 2').expect(201);
    expect(await prisma.v1ChatMessage.count({ where: { chatRoomId: ids.room, body: { startsWith: '아이디 없음' } } })).toBe(2);
  });

  it('an id the sender already used in another room is a 409 and stores nothing', async () => {
    const cid = 'cid-other-room-0001';
    await prisma.v1ChatMessage.create({ data: { chatRoomId: otherRoom, senderUserId: ids.b, body: '다른 방', clientMessageId: cid } });

    const res = await send(cid, '이 방').expect(409);

    expect(res.body.code).toBe('CHAT_CLIENT_MESSAGE_ID_CONFLICT');
    expect(await rowsWith(cid)).toBe(1);
  });

  it('the unique index rejects a second row for the same sender and id', async () => {
    const cid = 'cid-index-0001';
    await prisma.v1ChatMessage.create({ data: { chatRoomId: ids.room, senderUserId: ids.a, body: '첫 줄', clientMessageId: cid } });

    await expect(
      prisma.v1ChatMessage.create({ data: { chatRoomId: ids.room, senderUserId: ids.a, body: '둘째 줄', clientMessageId: cid } }),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });

  it('the message list shows the id only on the viewer\'s own messages', async () => {
    const cid = 'cid-list-0001';
    const sent = await send(cid, '목록 확인').expect(201);

    const asSender = await request(app.getHttpServer()).get(base).set('x-v1-user-id', ids.b).expect(200);
    const asOther = await request(app.getHttpServer()).get(base).set('x-v1-user-id', ids.a).expect(200);
    const pick = (res: request.Response) => res.body.data.items.find((m: { messageId: string }) => m.messageId === sent.body.data.messageId);

    expect(pick(asSender).clientMessageId).toBe(cid);
    expect(pick(asOther).clientMessageId).toBeNull();
  });
});
