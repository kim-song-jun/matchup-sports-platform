import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { CHAT_PUSH_SEND_TYPE, CHAT_PUSH_TYPE, ChatPushDeliveryService } from '../../src/chat/chat-notification-delivery';
import { V1GameOperationsWorkerService, type GameOperationHandler } from '../../src/jobs/v1-game-operations-worker.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import type { PushDeliverySummary } from '../../src/notifications/web-push.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createV1IntegrationApp } from '../integration/integration-app';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';

const otherRoom = '9a190000-0000-4000-8000-0000000000a1';
const otherTeam = '9a190000-0000-4000-8000-0000000000a2';
const reached: PushDeliverySummary = {
  subscriptions: 1, delivered: 1, failed: 0, disabled: false, native: { devices: 0, delivered: 0, failed: 0, disabled: false },
};

describe('chat notifications merge per room and push through the outbox (PostgreSQL)', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const team = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    await prisma.v1Team.create({ data: { id: otherTeam, ownerUserId: ids.a, sportId: team.sportId, regionId: team.regionId, name: '두 번째 QA 팀', memberCount: 2,
      memberships: { create: [ids.a, ids.b].map((userId) => ({ userId, role: userId === ids.a ? 'owner' : 'member' })) } } });
    await prisma.v1ChatRoom.create({ data: { id: otherRoom, teamId: otherTeam, lastMessageAt: new Date(), participants: { create: [ids.a, ids.b].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) } } });
  });
  afterAll(async () => { await cleanup?.(); });

  const send = (roomId: string, from: string, content: string) => request(app.getHttpServer())
    .post(`/api/v1/chat/rooms/${roomId}/messages`).set('x-v1-user-id', from).send({ content }).expect(201);
  const rows = (recipientUserId: string, roomId = ids.room) => prisma.v1Notification.findMany({
    where: { recipientUserId, targetType: 'chat', targetId: roomId }, orderBy: { createdAt: 'asc' },
  });
  const pushEvents = (roomId = ids.room) => prisma.v1OutboxEvent.findMany({ where: { type: CHAT_PUSH_TYPE, aggregateId: roomId } });
  type FakePush = { sendToUser: jest.Mock<Promise<PushDeliverySummary>, [string, unknown, { signal?: AbortSignal }?]> };
  const fakePush = (): FakePush => ({ sendToUser: jest.fn(async (_userId: string, _payload: unknown, _options?: { signal?: AbortSignal }) => reached) });
  /** Push calls for one room (the worker drains the whole queue, so other rooms' due pushes may go out too). */
  const sentTo = (webPush: FakePush, roomId: string) => webPush.sendToUser.mock.calls
    .filter(([, payload]) => (payload as { url?: string }).url === `/chat/${roomId}`)
    .map(([userId, payload]) => [userId, payload]);
  /** Pretend the room's queued chat jobs are due now (test-only time travel; the outbox trigger requires a version bump). */
  const jobsDue = (roomId: string) => prisma.v1OutboxEvent.updateMany({
    where: { aggregateId: roomId, type: { in: [CHAT_PUSH_TYPE, CHAT_PUSH_SEND_TYPE] }, status: { in: ['PENDING', 'RETRY'] } },
    data: { availableAt: new Date(Date.now() - 1_000), version: { increment: 1 } },
  });
  /**
   * Runs the real worker (claim, lock, handler, complete, then after-commit effects) until nothing is due, and waits
   * for the sends it started. `crash` drops the send jobs' after-commit sends, as if the process died after commit.
   * `beforeClaim` runs once, just before a send job's lease claim, as another request committing in between.
   */
  const drainWorker = async (webPush: FakePush, options: { crash?: boolean; beforeClaim?: () => Promise<unknown> } = {}) => {
    const service = new ChatPushDeliveryService(prisma, webPush);
    const worker = new V1GameOperationsWorkerService(prisma);
    const started: Array<Promise<unknown>> = [];
    let beforeClaim = options.beforeClaim;
    const sendJob: GameOperationHandler = async (claim, tx) => {
      const client = new Proxy(tx, {
        get(target, prop, receiver) {
          if (prop !== '$executeRaw') return Reflect.get(target, prop, receiver);
          return async (sql: TemplateStringsArray, ...values: unknown[]) => {
            if (beforeClaim && sql.join('?').includes('SET push_in_flight_until')) {
              const hook = beforeClaim;
              beforeClaim = undefined;
              await hook();
            }
            return target.$executeRaw(sql, ...values);
          };
        },
      });
      await service.sendHandler(claim, client);
      const effects = claim.afterCommit?.splice(0) ?? [];
      if (options.crash) return;
      claim.afterCommit?.push(() => {
        const sending = Promise.all(effects.map((effect) => effect())).then(() => undefined);
        started.push(sending);
        return sending;
      });
    };
    worker.registerHandler(CHAT_PUSH_TYPE, service.pushHandler);
    worker.registerHandler(CHAT_PUSH_SEND_TYPE, sendJob);
    for (let rounds = 0; rounds < 50 && await worker.processOne(); rounds++) {
      await Promise.all(started);
    }
    await Promise.all(started);
  };
  /** Pretend the send lease of every row in the room has run out. */
  const leaseEnds = (roomId: string) => prisma.v1Notification.updateMany({
    where: { targetId: roomId, pushInFlightUntil: { not: null } }, data: { pushInFlightUntil: new Date(Date.now() - 1_000) },
  });
  /** Pretend the coalescing window of every armed row in the room has passed. */
  const windowEnds = (roomId = ids.room) => prisma.v1Notification.updateMany({
    where: { targetId: roomId, pushDueAt: { not: null } }, data: { pushDueAt: new Date(Date.now() - 1_000) },
  });

  it('first message: one unread row per recipient (not the sender) and one push event for the room', async () => {
    await send(ids.room, ids.b, '첫 메시지');

    for (const recipient of [ids.a, ids.c]) {
      const [row, ...more] = await rows(recipient);
      expect(more).toHaveLength(0);
      expect(row).toMatchObject({ body: '첫 메시지', mergedCount: 1, readAt: null, deepLink: `/chat/${ids.room}` });
      expect(row.pushDueAt).not.toBeNull();
    }
    expect(await rows(ids.b)).toHaveLength(0);
    expect(await pushEvents()).toHaveLength(1);
  });

  it('a message inside the window updates the same unread row and joins the pending push', async () => {
    const [before] = await rows(ids.a);
    await prisma.v1Notification.updateMany({ where: { targetId: ids.room, pushDueAt: { not: null } }, data: { pushDueAt: new Date(Date.now() + 60_000) } });

    await send(ids.room, ids.b, '두 번째');

    const [after, ...more] = await rows(ids.a);
    expect(more).toHaveLength(0);
    expect(after).toMatchObject({ id: before.id, body: '두 번째', mergedCount: 2, readAt: null });
    expect(after.createdAt.getTime()).toBeGreaterThan(before.createdAt.getTime());
    expect(await pushEvents()).toHaveLength(1);
  });

  it('a message after a pending due passed (worker late) keeps that due and re-enqueues its event under the same key', async () => {
    await windowEnds();
    const [{ pushDueAt: passed }] = await rows(ids.a);

    await send(ids.room, ids.b, '세 번째');
    await send(ids.room, ids.b, '세 번째');

    const [row] = await rows(ids.a);
    expect(row).toMatchObject({ body: '세 번째', mergedCount: 4 });
    expect(row.pushDueAt).toEqual(passed);
    const events = await pushEvents();
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.businessKey)).toContain(`chat-push:${ids.room}:${passed!.getTime()}`);
  });

  it('the worker pushes each due row once with its latest text; a duplicate event and the next attempt send nothing', async () => {
    const webPush = fakePush();
    await windowEnds();
    await jobsDue(ids.room);

    await drainWorker(webPush);
    // The next attempts (committed as a safety net) run too: the content was already pushed.
    await jobsDue(ids.room);
    await drainWorker(webPush);

    const [rowA] = await rows(ids.a);
    expect(sentTo(webPush, ids.room).map(([userId]) => userId).sort()).toEqual([ids.a, ids.c].sort());
    expect(sentTo(webPush, ids.room)).toContainEqual([ids.a, expect.objectContaining({ notificationId: rowA.id, body: '세 번째', url: `/chat/${ids.room}` })]);
    expect(rowA).toMatchObject({ pushDueAt: null, pushedMergedCount: rowA.mergedCount, pushInFlightUntil: null });
    expect(await prisma.v1OutboxEvent.count({ where: { aggregateId: ids.room, status: { notIn: ['COMPLETED'] } } })).toBe(0);
  });

  it('after the recipient reads the row, the next message opens a new row; the other recipient keeps merging', async () => {
    const [read] = await rows(ids.a);
    await request(app.getHttpServer()).patch(`/api/v1/notifications/${read.id}/read`).set('x-v1-user-id', ids.a).expect(200);

    await send(ids.room, ids.b, '읽은 뒤');

    const rowsA = await rows(ids.a);
    expect(rowsA).toHaveLength(2);
    expect(rowsA[0]).toMatchObject({ id: read.id, body: '세 번째', mergedCount: 4 });
    expect(rowsA[0].readAt).not.toBeNull();
    expect(rowsA[1]).toMatchObject({ body: '읽은 뒤', mergedCount: 1, readAt: null });
    expect(await rows(ids.c)).toEqual([expect.objectContaining({ body: '읽은 뒤', mergedCount: 5 })]);
  });

  it('another room keeps its own row', async () => {
    await send(otherRoom, ids.b, '다른 방');

    expect(await rows(ids.a, otherRoom)).toEqual([expect.objectContaining({ body: '다른 방', mergedCount: 1 })]);
    expect(await rows(ids.a)).toHaveLength(2);
  });

  it('never merges into a keyless row (written before merging) that shares the room target', async () => {
    const legacy = await prisma.v1Notification.create({ data: { recipientUserId: ids.c, targetType: 'chat', targetId: ids.room, title: '심사 준비 QA 풋살팀', body: '예전 알림' } });

    await send(ids.room, ids.b, '컨택 뒤');

    expect(await prisma.v1Notification.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({ body: '예전 알림', mergedCount: 1, readAt: null });
    expect((await rows(ids.c)).filter((row) => row.body === '컨택 뒤')).toEqual([expect.objectContaining({ mergedCount: 6 })]);
  });

  it('reading the room (PATCH me) reads its chat rows up to the read message and its keyless pre-merge rows; other rooms stay unread', async () => {
    const readUpTo = (userId: string, messageId: string) => request(app.getHttpServer())
      .patch(`/api/v1/chat/rooms/${ids.room}/me`).set('x-v1-user-id', userId).send({ lastReadMessageId: messageId }).expect(200);
    const messages = await prisma.v1ChatMessage.findMany({ where: { chatRoomId: ids.room, body: { in: ['첫 메시지', '컨택 뒤'] } }, orderBy: { sentAt: 'asc' } });
    const [first, latest] = messages;
    expect(latest.body).toBe('컨택 뒤');
    const unreadChatRows = async (userId: string, roomId = ids.room) => (await rows(userId, roomId))
      .filter((row) => row.readAt === null && row.businessKey?.startsWith('chat-room:'));
    const legacyRow = async () => (await rows(ids.c)).find((row) => row.businessKey === null);

    // The merged row already carries a newer message than the one read: it stays unread. The keyless row from before
    // merging has no message link; this room is not a team-contact room, so it can only be a chat message: read.
    await readUpTo(ids.c, first.id);
    expect(await unreadChatRows(ids.c)).toEqual([expect.objectContaining({ body: '컨택 뒤', mergedCount: 6 })]);
    expect((await legacyRow())?.readAt).not.toBeNull();

    await readUpTo(ids.c, latest.id);
    expect(await unreadChatRows(ids.c)).toEqual([]);

    expect(await unreadChatRows(ids.a)).toHaveLength(1);
    await readUpTo(ids.a, latest.id);
    expect(await unreadChatRows(ids.a)).toEqual([]);
    expect(await unreadChatRows(ids.a, otherRoom)).toEqual([expect.objectContaining({ body: '다른 방', readAt: null })]);
  });

  it('a send waiting on the room lock takes its sentAt after the lock, so a room commits in sentAt order', async () => {
    let release!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => { locked = resolve; });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_chat_rooms WHERE id = ${otherRoom} FOR UPDATE`;
      locked();
      await new Promise<void>((resolve) => { release = resolve; });
    }, { timeout: 15_000 });
    await isLocked;
    const sending = send(otherRoom, ids.b, '잠금 대기').then((response) => response);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const releasedAt = new Date();
    release();
    await holder;
    await sending;

    const message = await prisma.v1ChatMessage.findFirstOrThrow({ where: { chatRoomId: otherRoom, body: '잠금 대기' } });
    expect(message.sentAt.getTime()).toBeGreaterThanOrEqual(releasedAt.getTime());
  });

  it('concurrent sends in one room leave the unread row on the latest message (text, time and count)', async () => {
    const [before] = (await rows(ids.a, otherRoom)).filter((row) => row.readAt === null);
    const bodies = Array.from({ length: 6 }, (_, index) => `동시 ${index}`);

    await Promise.all(bodies.map((body) => send(otherRoom, ids.b, body)));

    const messages = await prisma.v1ChatMessage.findMany({ where: { chatRoomId: otherRoom, body: { in: bodies } } });
    const latestAt = Math.max(...messages.map((message) => message.sentAt.getTime()));
    const [after, ...more] = (await rows(ids.a, otherRoom)).filter((row) => row.readAt === null);
    expect(more).toHaveLength(0);
    expect(after).toMatchObject({ id: before.id, mergedCount: before.mergedCount + bodies.length });
    expect(after.createdAt.getTime()).toBe(latestAt);
    expect(messages.filter((message) => message.sentAt.getTime() === latestAt).map((message) => message.body)).toContain(after.body);
  });

  it('a lagging worker still pushes at the original due while the conversation goes on, then the next message opens a new window', async () => {
    const webPush = fakePush();
    const passed = new Date(Date.now() - 5_000);
    await prisma.v1Notification.updateMany({ where: { targetId: otherRoom, readAt: null }, data: { pushDueAt: passed } });

    await send(otherRoom, ids.b, '이어서 1');
    await send(otherRoom, ids.b, '이어서 2');

    const [row] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
    expect(row.pushDueAt).toEqual(passed);
    const lateKey = `chat-push:${otherRoom}:${passed.getTime()}`;
    expect((await pushEvents(otherRoom)).filter((event) => event.businessKey === lateKey)).toHaveLength(1);

    await jobsDue(otherRoom);
    await drainWorker(webPush);
    expect(sentTo(webPush, otherRoom)).toEqual([[ids.a, expect.objectContaining({ notificationId: row.id, body: '이어서 2' })]]);

    const sentAfterPush = Date.now();
    await send(otherRoom, ids.b, '새 창');
    const [next] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
    expect(next.pushDueAt!.getTime()).toBeGreaterThanOrEqual(sentAfterPush);
  });

  it('a passed due whose push event was poisoned does not block pushes: the next message re-arms the row and it is sent', async () => {
    const webPush = fakePush();
    const dead = new Date(Date.now() - 60_000);
    await prisma.v1Notification.updateMany({ where: { targetId: otherRoom, readAt: null }, data: { pushDueAt: dead } });
    await prisma.v1OutboxEvent.create({ data: {
      businessKey: `chat-push:${otherRoom}:${dead.getTime()}`, aggregateType: 'CHAT_ROOM', aggregateId: otherRoom,
      type: CHAT_PUSH_TYPE, payload: { roomId: otherRoom }, availableAt: dead, status: 'POISONED',
    } });
    const sentFrom = Date.now();

    await send(otherRoom, ids.b, '독 뒤');

    const [row] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
    expect(row.pushDueAt!.getTime()).toBeGreaterThanOrEqual(sentFrom);
    expect((await pushEvents(otherRoom)).map((event) => event.businessKey)).toContain(`chat-push:${otherRoom}:${row.pushDueAt!.getTime()}`);
    await windowEnds(otherRoom);
    await jobsDue(otherRoom);
    await drainWorker(webPush);
    expect(sentTo(webPush, otherRoom)).toContainEqual([ids.a, expect.objectContaining({ notificationId: row.id, body: '독 뒤' })]);
  });

  it('a crash between the send job commit and the send itself is recovered by the committed next attempt', async () => {
    const webPush = fakePush();
    await send(otherRoom, ids.b, '죽기 직전');
    await windowEnds(otherRoom);
    await jobsDue(otherRoom);
    // The row was pushed by the tests above, so it carries that earlier merged count; the crash must leave it there.
    const [before] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
    expect(before.pushedMergedCount).not.toBe(before.mergedCount);

    await drainWorker(webPush, { crash: true });
    expect(sentTo(webPush, otherRoom)).toEqual([]);
    const [row] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
    expect(row).toMatchObject({ id: before.id, mergedCount: before.mergedCount, pushedMergedCount: before.pushedMergedCount });
    expect(row.pushInFlightUntil).not.toBeNull(); // taken in the send job's commit, never released
    const nextAttempt = await prisma.v1OutboxEvent.findUniqueOrThrow({ where: { businessKey: `chat-push-send:${row.id}:${row.mergedCount}:2` } });
    expect(nextAttempt.status).toBe('PENDING');
    expect(nextAttempt.availableAt.getTime()).toBeGreaterThan(row.pushInFlightUntil!.getTime());

    // The next attempt runs at the safety-net delay, after the lease has run out.
    await leaseEnds(otherRoom);
    await jobsDue(otherRoom);
    await drainWorker(webPush);
    expect(sentTo(webPush, otherRoom)).toEqual([[ids.a, expect.objectContaining({ notificationId: row.id, body: '죽기 직전' })]]);
    expect((await prisma.v1Notification.findUniqueOrThrow({ where: { id: row.id } })).pushedMergedCount).toBe(row.mergedCount);
  });

  it('while an earlier send of the row is in flight, the newer content waits for it and then goes out', async () => {
    const webPush = fakePush();
    await send(otherRoom, ids.b, '잡힌 동안');
    const [row] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
    const heldUntil = new Date(Date.now() + 40_000);
    await prisma.v1Notification.update({ where: { id: row.id }, data: { pushInFlightUntil: heldUntil } });
    await windowEnds(otherRoom);
    await jobsDue(otherRoom);

    await drainWorker(webPush);
    expect(sentTo(webPush, otherRoom)).toEqual([]);
    const waiting = await prisma.v1OutboxEvent.findMany({
      where: { businessKey: { startsWith: `chat-push-send:${row.id}:${row.mergedCount}:1:wait:` }, status: 'PENDING' },
    });
    expect(waiting).toHaveLength(1);
    expect((await prisma.v1Notification.findUniqueOrThrow({ where: { id: row.id } })).pushInFlightUntil).toEqual(heldUntil);

    // The earlier send settles and releases the row; the re-check sends the newer content.
    await prisma.v1Notification.update({ where: { id: row.id }, data: { pushInFlightUntil: null } });
    await jobsDue(otherRoom);
    await drainWorker(webPush);
    expect(sentTo(webPush, otherRoom)).toEqual([[ids.a, expect.objectContaining({ notificationId: row.id, body: '잡힌 동안' })]]);
    expect(await prisma.v1Notification.findUniqueOrThrow({ where: { id: row.id } }))
      .toMatchObject({ pushedMergedCount: row.mergedCount, pushInFlightUntil: null });
  });

  it('a read committed between the send job\'s checks and its claim is seen by the claim: nothing is sent', async () => {
    const webPush = fakePush();
    await send(otherRoom, ids.b, '읽기 직전');
    const [row] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
    await windowEnds(otherRoom);
    await jobsDue(otherRoom);

    await drainWorker(webPush, {
      beforeClaim: () => request(app.getHttpServer()).patch(`/api/v1/notifications/${row.id}/read`).set('x-v1-user-id', ids.a).expect(200),
    });
    expect(sentTo(webPush, otherRoom)).toEqual([]);
    const after = await prisma.v1Notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.readAt).not.toBeNull();
    expect(after.pushInFlightUntil).toBeNull();

    // The re-check the failed claim left behind finds the row read and sends nothing either.
    await jobsDue(otherRoom);
    await drainWorker(webPush);
    expect(sentTo(webPush, otherRoom)).toEqual([]);
  });

  describe.each([
    {
      change: 'the recipient muted the room',
      apply: () => request(app.getHttpServer()).patch(`/api/v1/chat/rooms/${otherRoom}/me`).set('x-v1-user-id', ids.a)
        .send({ mutedUntil: new Date(Date.now() + 3_600_000).toISOString() }).expect(200),
      undo: () => request(app.getHttpServer()).patch(`/api/v1/chat/rooms/${otherRoom}/me`).set('x-v1-user-id', ids.a)
        .send({ mutedUntil: null }).expect(200),
    },
    {
      change: 'the recipient left the room',
      apply: () => prisma.v1ChatRoomParticipant.update({ where: { chatRoomId_userId: { chatRoomId: otherRoom, userId: ids.a } }, data: { status: 'left' } }),
      undo: () => prisma.v1ChatRoomParticipant.update({ where: { chatRoomId_userId: { chatRoomId: otherRoom, userId: ids.a } }, data: { status: 'active' } }),
    },
    {
      // No endpoint sets chatEnabled yet; the row is what the claim reads.
      change: 'the recipient turned chat notifications off',
      apply: () => prisma.v1NotificationPreference.upsert({ where: { userId: ids.a }, create: { userId: ids.a, chatEnabled: false }, update: { chatEnabled: false } }),
      undo: () => prisma.v1NotificationPreference.update({ where: { userId: ids.a }, data: { chatEnabled: true } }),
    },
  ])('$change between the send job\'s checks and its claim', ({ apply, undo }) => {
    it('is seen by the claim: nothing is sent and the row is not held', async () => {
      const webPush = fakePush();
      await send(otherRoom, ids.b, '바뀌기 직전');
      const [row] = (await rows(ids.a, otherRoom)).filter((r) => r.readAt === null);
      await windowEnds(otherRoom);
      await jobsDue(otherRoom);

      try {
        await drainWorker(webPush, { beforeClaim: async () => { await apply(); } });
        expect(sentTo(webPush, otherRoom)).toEqual([]);
        expect(await prisma.v1Notification.findUniqueOrThrow({ where: { id: row.id } }))
          .toMatchObject({ pushInFlightUntil: null, pushedMergedCount: null });
      } finally {
        await undo();
        // Read, so the re-check the failed claim left behind finds it stale and the next case starts from a fresh row.
        await prisma.v1Notification.update({ where: { id: row.id }, data: { readAt: new Date() } });
      }
      await jobsDue(otherRoom);
      await drainWorker(webPush);
      expect(sentTo(webPush, otherRoom)).toEqual([]);
    });
  });

  it('reading a team-contact room reads every unread chat row of the reader there — the contact notification and pre-merge chat rows; other rooms and other users stay unread', async () => {
    const contactRoomFor = async (fromTeamId: string, toTeamId: string) => {
      const contact = await prisma.v1TeamContact.create({ data: {
        fromTeamId, toTeamId, requestedByUserId: ids.a, message: 'hello', status: 'accepted', expiresAt: new Date(Date.now() + 86_400_000),
      } });
      return prisma.v1ChatRoom.create({ data: {
        teamContactId: contact.id, lastMessageAt: new Date(),
        participants: { create: [ids.a, ids.b].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
      } });
    };
    const room = await contactRoomFor(ids.team, otherTeam);
    const untouchedRoom = await contactRoomFor(otherTeam, ids.team);
    const message = await prisma.v1ChatMessage.create({ data: { chatRoomId: room.id, senderUserId: ids.b, body: '컨택 방 메시지' } });
    // The real team-contact notification path (fire-and-forget), so the row has exactly the shape production writes.
    const emitted = async (userId: string, roomId: string) => {
      await app.get(NotificationsService).emitNotification(userId, 'team_contact_accepted', roomId);
      let row = await prisma.v1Notification.findFirst({ where: { recipientUserId: userId, targetId: roomId } });
      for (let waited = 0; !row && waited < 50; waited++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        row = await prisma.v1Notification.findFirst({ where: { recipientUserId: userId, targetId: roomId } });
      }
      return row!;
    };
    const preMerge = (userId: string, roomId: string, body: string) => prisma.v1Notification.create({ data: {
      recipientUserId: userId, targetType: 'chat', targetId: roomId, title: '두 번째 QA 팀', body, deepLink: `/chat/${roomId}`,
    } });
    const contactRow = await emitted(ids.a, room.id);
    expect(contactRow).toMatchObject({ targetType: 'chat', businessKey: null, title: '팀 컨택이 수락됐어요', deepLink: `/chat/${room.id}` });
    const readerRows = [contactRow, await preMerge(ids.a, room.id, '예전 채팅 1'), await preMerge(ids.a, room.id, '예전 채팅 2')];
    // Rows that must stay unread: another user in this room (two of them), and the reader in two other rooms.
    // `emitted` finds its row by user and room, so it runs before the hand-written row of the same pair exists.
    const stayRows = [
      await emitted(ids.b, room.id), await preMerge(ids.b, room.id, '다른 사람 예전 채팅'),
      await emitted(ids.a, untouchedRoom.id), await preMerge(ids.a, untouchedRoom.id, '다른 컨택 방 예전 채팅'),
      await preMerge(ids.a, otherRoom, '다른 방 예전 채팅'),
    ];

    await request(app.getHttpServer()).patch(`/api/v1/chat/rooms/${room.id}/me`).set('x-v1-user-id', ids.a).send({ lastReadMessageId: message.id }).expect(200);

    const readAt = async (id: string) => (await prisma.v1Notification.findUniqueOrThrow({ where: { id } })).readAt;
    expect((await Promise.all(readerRows.map(({ id }) => readAt(id)))).map((value) => value !== null)).toEqual([true, true, true]);
    expect(await Promise.all(stayRows.map(({ id }) => readAt(id)))).toEqual([null, null, null, null, null]);
  });

  it('a muted recipient and a recipient who blocked the sender get no row change; the others do', async () => {
    await request(app.getHttpServer()).patch(`/api/v1/chat/rooms/${ids.room}/me`).set('x-v1-user-id', ids.c)
      .send({ mutedUntil: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    await request(app.getHttpServer()).post(`/api/v1/chat/rooms/${ids.room}/messages/${ids.message}/block`).set('x-v1-user-id', ids.a).send({}).expect(201);
    const before = { a: await rows(ids.a), c: await rows(ids.c) };

    await send(ids.room, ids.b, '조용히');

    expect(await rows(ids.a)).toEqual(before.a);
    expect(await rows(ids.c)).toEqual(before.c);
    await send(ids.room, ids.c, '음소거한 사람도 보낼 수는 있다');
    expect((await rows(ids.b)).at(-1)).toMatchObject({ body: '음소거한 사람도 보낼 수는 있다', mergedCount: 1 });
  });
});
