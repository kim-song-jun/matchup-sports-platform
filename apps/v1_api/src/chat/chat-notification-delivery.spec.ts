import type { GameOperationClaim } from '../jobs/v1-game-operations-worker.service';
import { PUSH_REQUEST_TIMEOUT_MS } from '../notifications/native-push.types';
import type { PushDeliverySummary } from '../notifications/web-push.service';
import {
  CHAT_PUSH_LEASE_MS,
  CHAT_PUSH_LEASE_RECHECK_MS,
  CHAT_PUSH_RETRY_DELAYS_MS,
  CHAT_PUSH_SAFETY_NET_MS,
  CHAT_PUSH_SEND_DEADLINE_MS,
  CHAT_PUSH_SEND_TYPE,
  ChatPushDeliveryService,
  pushNeedsRetry,
} from './chat-notification-delivery';

const NOW = new Date('2026-12-20T12:00:00Z');
const LEASE_CLAIM_SQL = [
  'UPDATE v1_notifications n SET push_in_flight_until = ? WHERE n.id = ? AND n.merged_count = ?',
  'AND n.read_at IS NULL AND n.push_due_at IS NULL AND (n.pushed_merged_count IS NULL OR n.pushed_merged_count <> n.merged_count)',
  'AND (n.push_in_flight_until IS NULL OR n.push_in_flight_until <= ?)',
  "AND EXISTS ( SELECT 1 FROM v1_chat_room_participants p WHERE p.chat_room_id = n.target_id AND p.user_id = n.recipient_user_id AND p.status = 'active'",
  'AND (p.muted_until IS NULL OR p.muted_until <= ?) )',
  'AND NOT EXISTS ( SELECT 1 FROM v1_notification_preferences pref WHERE pref.user_id = n.recipient_user_id AND pref.chat_enabled = false )',
].join(' ');

function summary(web: { delivered: number; failed: number }, native: { delivered: number; failed: number }): PushDeliverySummary {
  return {
    subscriptions: web.delivered + web.failed, ...web, disabled: false,
    native: { devices: native.delivered + native.failed, ...native, disabled: false },
  };
}
const reached = summary({ delivered: 1, failed: 0 }, { delivered: 0, failed: 0 });
const missed = summary({ delivered: 0, failed: 1 }, { delivered: 0, failed: 1 });
const noDevice = summary({ delivered: 0, failed: 0 }, { delivered: 0, failed: 0 });

function claim(type: string, payload: unknown): GameOperationClaim {
  return {
    id: 'event-1', businessKey: 'key', aggregateType: 'CHAT_ROOM', aggregateId: 'room-1', revisionId: null, type, payload,
    attempts: 1, retryGeneration: 0, version: 1, leaseOwner: 'worker', leaseUntil: NOW, afterCommit: [],
  };
}

const row = (recipientUserId: string, extra: Record<string, unknown> = {}) => ({
  id: `n-${recipientUserId}`, recipientUserId, title: '심사 준비 QA 풋살팀', body: '최신 메시지', deepLink: '/chat/room-1',
  mergedCount: 3, readAt: null, ...extra,
});
const stored = (extra: Record<string, unknown> = {}) => ({
  ...row('user-a'), targetId: 'room-1', pushDueAt: null, pushedMergedCount: null, pushInFlightUntil: null, ...extra,
});

/** An in-memory outbox and notification row shared by the worker's transaction and its after-commit client. */
function setup(options: {
  due?: unknown[]; listening?: string[]; disabled?: string[]; stored?: Record<string, unknown>; sendDeadlineMs?: number; clock?: () => Date;
} = {}) {
  const outbox = new Map<string, { type: string; payload: unknown; availableAt: Date; status: string }>();
  const createMany = jest.fn(async ({ data }: { data: Array<{ businessKey: string; type: string; payload: unknown; availableAt: Date }> }) => {
    for (const event of data) if (!outbox.has(event.businessKey)) outbox.set(event.businessKey, { ...event, status: 'PENDING' });
    return { count: data.length };
  });
  const pullForward = jest.fn(async ({ where, data }: { where: { businessKey: string; status: string }; data: { availableAt: Date; version: unknown } }) => {
    const event = outbox.get(where.businessKey);
    if (event?.status !== where.status) return { count: 0 };
    expect(data.version).toEqual({ increment: 1 });
    event.availableAt = data.availableAt;
    return { count: 1 };
  });
  const notification: Record<string, unknown> | null = options.stored ? { ...options.stored } : null;
  const listening = [...(options.listening ?? [])];
  const disabled = [...(options.disabled ?? [])];
  /** Runs just before the claim statement, as another transaction committing between the reads and the claim. */
  const beforeClaim = { run: () => {} };
  const record = jest.fn();
  // The three row writes, run against the in-memory row by their exact SQL.
  const raw = jest.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    const text = sql.join('?').replace(/\s+/g, ' ').trim();
    if (text === 'UPDATE v1_notifications SET pushed_merged_count = ? WHERE id = ? AND merged_count = ?') {
      record(...values);
      const [count, id, current] = values;
      if (!notification || notification.id !== id || notification.mergedCount !== current) return 0;
      notification.pushedMergedCount = count;
      return 1;
    }
    if (text.startsWith('UPDATE v1_notifications n SET push_in_flight_until = ?')) {
      beforeClaim.run();
      // The claim carries every eligibility check itself (one atomic statement); the fake applies the same ones.
      expect(text).toBe(LEASE_CLAIM_SQL);
      const [lease, id, current, now] = values as [Date, string, number, Date, Date];
      const held = notification?.pushInFlightUntil as Date | null | undefined;
      const recipient = notification?.recipientUserId as string;
      const eligible = notification && notification.id === id && notification.mergedCount === current
        && notification.readAt === null && notification.pushDueAt === null && notification.pushedMergedCount !== current
        && !(held && held > now) && listening.includes(recipient) && !disabled.includes(recipient);
      if (!eligible) return 0;
      notification.pushInFlightUntil = lease;
      return 1;
    }
    if (text === 'UPDATE v1_notifications SET push_in_flight_until = NULL WHERE id = ? AND push_in_flight_until = ?') {
      const [id, lease] = values as [string, Date];
      const held = notification?.pushInFlightUntil as Date | null | undefined;
      if (!notification || notification.id !== id || held?.getTime() !== lease.getTime()) return 0;
      notification.pushInFlightUntil = null;
      return 1;
    }
    throw new Error(`unexpected SQL: ${text}`);
  });
  const tx = {
    $queryRaw: jest.fn(async () => options.due ?? []),
    v1ChatRoomParticipant: { findMany: jest.fn(async () => listening.map((userId) => ({ userId }))) },
    v1NotificationPreference: { findMany: jest.fn(async () => disabled.map((userId) => ({ userId }))) },
    v1Notification: { findUnique: jest.fn(async () => (notification ? { ...notification } : null)) },
    v1OutboxEvent: { createMany },
    $executeRaw: raw,
  };
  const prisma = { v1OutboxEvent: { updateMany: pullForward }, $executeRaw: raw };
  const webPush = {
    sendToUser: jest.fn(async (_userId: string, _payload: unknown, _options?: { signal?: AbortSignal; deadline?: number }): Promise<PushDeliverySummary> => reached),
  };
  const service = new ChatPushDeliveryService(prisma as never, webPush, options.clock ?? (() => NOW), options.sendDeadlineMs);
  return { tx, outbox, createMany, pullForward, record, notification, listening, disabled, beforeClaim, webPush, service };
}

async function runAfterCommit(event: GameOperationClaim) {
  for (const effect of event.afterCommit ?? []) await effect();
}

describe('ChatPushDeliveryService.pushHandler', () => {
  it('보낼 때가 된 방의 줄을 한 문장으로 가져가고, 같은 커밋에 사람마다 발송 일감을 넣으며 직접 보내지는 않는다', async () => {
    const { tx, outbox, webPush, service } = setup({ due: [row('user-a'), row('user-c')], listening: ['user-a', 'user-c'] });
    const event = claim('CHAT_PUSH', { roomId: 'room-1' });

    await service.pushHandler(event, tx as never);

    const [[lock, ...lockValues], [claimSql, ...values]] = tx.$queryRaw.mock.calls as unknown as Array<[string[], ...unknown[]]>;
    // Same lock order as sendMessage (room row, then its notification rows).
    expect(lock.join('?')).toContain('FROM v1_chat_rooms WHERE id = ? FOR UPDATE');
    expect(lockValues).toEqual(['room-1']);
    expect(claimSql.join('?')).toContain('SET push_due_at = NULL');
    expect(values).toEqual(['room-1']);
    expect([...outbox.entries()]).toEqual([
      ['chat-push-send:n-user-a:3:1', { type: CHAT_PUSH_SEND_TYPE, payload: { notificationId: 'n-user-a', mergedCount: 3, attempt: 1 }, availableAt: NOW, status: 'PENDING', businessKey: 'chat-push-send:n-user-a:3:1', aggregateType: 'CHAT_ROOM', aggregateId: 'room-1' }],
      ['chat-push-send:n-user-c:3:1', expect.objectContaining({ payload: { notificationId: 'n-user-c', mergedCount: 3, attempt: 1 } })],
    ]);
    expect(event.afterCommit).toEqual([]);
    expect(webPush.sendToUser).not.toHaveBeenCalled();
  });

  it('그새 읽었거나, 방을 껐거나 나갔거나, 채팅 알림을 끈 사람에게는 발송 일감을 넣지 않는다', async () => {
    const { tx, outbox, service } = setup({
      due: [row('read', { readAt: NOW }), row('muted'), row('off'), row('ok')],
      listening: ['read', 'off', 'ok'],
      disabled: ['off'],
    });

    await service.pushHandler(claim('CHAT_PUSH', { roomId: 'room-1' }), tx as never);

    expect(tx.v1ChatRoomParticipant.findMany).toHaveBeenCalledWith({
      where: { chatRoomId: 'room-1', userId: { in: ['muted', 'off', 'ok'] }, status: 'active', OR: [{ mutedUntil: null }, { mutedUntil: { lte: NOW } }] },
      select: { userId: true },
    });
    expect([...outbox.keys()]).toEqual(['chat-push-send:n-ok:3:1']);
  });

  it('모양이 어긋난 일감은 아무것도 읽거나 넣지 않는다', async () => {
    const { tx, createMany, service } = setup();

    await service.pushHandler(claim('CHAT_PUSH', { room: 'room-1' }), tx as never);

    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe('ChatPushDeliveryService.sendHandler', () => {
  const sendEvent = (attempt: number) => claim(CHAT_PUSH_SEND_TYPE, { notificationId: 'n-user-a', mergedCount: 3, attempt });
  const at = (ms: number) => new Date(NOW.getTime() + ms);

  it('다음 차수를 가장 느린 발송보다 뒤에 먼저 커밋하고, 커밋 뒤 보내 닿으면 행에 보낸 내용(합친 수)을 남긴다', async () => {
    const { tx, outbox, notification, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);

    expect(webPush.sendToUser).not.toHaveBeenCalled();
    expect(outbox.get('chat-push-send:n-user-a:3:2')).toMatchObject({
      payload: { notificationId: 'n-user-a', mergedCount: 3, attempt: 2 }, availableAt: at(CHAT_PUSH_SAFETY_NET_MS),
    });
    expect(CHAT_PUSH_SAFETY_NET_MS).toBeGreaterThan(CHAT_PUSH_RETRY_DELAYS_MS[0]);
    await runAfterCommit(event);
    expect(webPush.sendToUser).toHaveBeenCalledWith(
      'user-a', { notificationId: 'n-user-a', title: '심사 준비 QA 풋살팀', body: '최신 메시지', url: '/chat/room-1' }, { signal: expect.any(AbortSignal), deadline: expect.any(Number) },
    );
    expect(webPush.sendToUser.mock.calls[0][2]?.signal?.aborted).toBe(false);
    // The web push request (not cancellable once started) is bounded by this same deadline.
    expect(webPush.sendToUser.mock.calls[0][2]?.deadline).toBe(at(CHAT_PUSH_SEND_DEADLINE_MS).getTime());
    expect(notification?.pushedMergedCount).toBe(3);
  });

  it('발송이 첫 재시도 간격보다 오래 걸려도, 그 뒤에 도는 다음 차수는 이미 보낸 내용이라 다시 보내지 않는다', async () => {
    const { tx, outbox, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    let land!: (summary: PushDeliverySummary) => void;
    webPush.sendToUser.mockImplementationOnce(() => new Promise((resolve) => { land = resolve; }));
    const first = sendEvent(1);
    await service.sendHandler(first, tx as never);
    const sending = runAfterCommit(first);

    land(reached);
    await sending;
    const next = claim(CHAT_PUSH_SEND_TYPE, outbox.get('chat-push-send:n-user-a:3:2')!.payload);
    await service.sendHandler(next, tx as never);
    await runAfterCommit(next);

    expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
    expect(outbox.has('chat-push-send:n-user-a:3:3')).toBe(false);
  });

  it('발송 마감은 행을 잡은 때부터 센다 — 커밋이 늦어 늦게 시작해도 마감은 잡은 때 + 한도다', async () => {
    let now = NOW;
    const { tx, webPush, service } = setup({ stored: stored(), listening: ['user-a'], clock: () => now });
    const event = sendEvent(1);
    await service.sendHandler(event, tx as never);

    now = at(3_000); // commit and the worker's bookkeeping took 3s
    await runAfterCommit(event);

    expect(webPush.sendToUser.mock.calls[0][2]?.deadline).toBe(at(CHAT_PUSH_SEND_DEADLINE_MS).getTime());
    expect(CHAT_PUSH_LEASE_MS - CHAT_PUSH_SEND_DEADLINE_MS).toBeGreaterThanOrEqual(5_000);
  });

  it('남은 시간만큼만 기다렸다가 끊는다 — 늦게 시작한 발송도 행을 잡은 때 + 한도에 끊긴다', async () => {
    let now = NOW;
    const { tx, webPush, service } = setup({ stored: stored(), listening: ['user-a'], clock: () => now, sendDeadlineMs: 60_000 });
    webPush.sendToUser.mockImplementationOnce(() => new Promise(() => undefined));
    const event = sendEvent(1);
    await service.sendHandler(event, tx as never);

    now = at(60_000 - 30); // 30ms left
    const sending = runAfterCommit(event);
    const settled = await Promise.race([sending.then(() => 'settled'), new Promise((resolve) => setTimeout(resolve, 1_000, 'waiting'))]);

    expect(settled).toBe('settled');
    expect(webPush.sendToUser.mock.calls[0][2]?.signal?.aborted).toBe(true);
  });

  it('커밋이 마감을 넘겨 끝났으면 보내지 않고, 행을 놓고 다음 차수를 재시도 간격으로 당긴다', async () => {
    let now = NOW;
    const { tx, outbox, notification, webPush, service } = setup({ stored: stored(), listening: ['user-a'], clock: () => now });
    const event = sendEvent(1);
    await service.sendHandler(event, tx as never);

    now = at(CHAT_PUSH_SEND_DEADLINE_MS + 1_000);
    await runAfterCommit(event);

    expect(webPush.sendToUser).not.toHaveBeenCalled();
    expect(notification?.pushInFlightUntil).toBeNull();
    expect(notification?.pushedMergedCount).toBeNull();
    expect(outbox.get('chat-push-send:n-user-a:3:2')?.availableAt).toEqual(at(CHAT_PUSH_SEND_DEADLINE_MS + 1_000 + CHAT_PUSH_RETRY_DELAYS_MS[0]));
  });

  it('발송을 기다리는 한도는 요청 제한 4번(한 기기의 최악)보다 길고 다음 차수 지연보다 짧다', () => {
    expect(4 * PUSH_REQUEST_TIMEOUT_MS).toBeLessThan(CHAT_PUSH_SEND_DEADLINE_MS);
    expect(CHAT_PUSH_SEND_DEADLINE_MS).toBeLessThan(CHAT_PUSH_SAFETY_NET_MS);
  });

  it('한도 안에 끝나지 않은 발송은 다음 차수를 당기지 않고 두며, 늦게라도 닿으면 그때 보낸 기록을 남긴다', async () => {
    const { tx, outbox, pullForward, notification, webPush, service } = setup({ stored: stored(), listening: ['user-a'], sendDeadlineMs: 20 });
    let land!: (summary: PushDeliverySummary) => void;
    webPush.sendToUser.mockImplementationOnce(() => new Promise((resolve) => { land = resolve; }));
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);
    await runAfterCommit(event);

    expect(pullForward).not.toHaveBeenCalled();
    expect(outbox.get('chat-push-send:n-user-a:3:2')?.availableAt).toEqual(at(CHAT_PUSH_SAFETY_NET_MS));
    expect(notification?.pushedMergedCount).toBeNull();
    expect(notification?.pushInFlightUntil).toEqual(at(CHAT_PUSH_LEASE_MS));
    // Aborted at the deadline, so the push services start nothing more for it (they report what had already landed).
    expect(webPush.sendToUser.mock.calls[0][2]?.signal?.aborted).toBe(true);
    land(reached);
    await new Promise(setImmediate);
    expect(notification?.pushedMergedCount).toBe(3);
    expect(notification?.pushInFlightUntil).toBeNull();
  });

  it('커밋 뒤 보내기 전에 죽어도(커밋 뒤 작업이 돌지 않음) 다음 차수가 돌아 한 번 보낸다', async () => {
    let now = NOW;
    const { tx, outbox, webPush, service } = setup({ stored: stored(), listening: ['user-a'], clock: () => now });

    await service.sendHandler(sendEvent(1), tx as never);
    // crash: the first attempt's after-commit send never runs, so its lease is never released; it has expired by the
    // time the next attempt is due.
    const retry = claim(CHAT_PUSH_SEND_TYPE, outbox.get('chat-push-send:n-user-a:3:2')!.payload);
    now = outbox.get('chat-push-send:n-user-a:3:2')!.availableAt;
    await service.sendHandler(retry, tx as never);
    await runAfterCommit(retry);

    expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
    expect(CHAT_PUSH_LEASE_MS).toBeGreaterThan(CHAT_PUSH_SEND_DEADLINE_MS);
    expect(CHAT_PUSH_LEASE_MS).toBeLessThan(CHAT_PUSH_SAFETY_NET_MS);
  });

  it('보내는 동안 행을 잡아 두고, 끝나면(닿았든 실패했든) 놓는다', async () => {
    const { tx, notification, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockResolvedValueOnce(missed);
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);
    expect(notification?.pushInFlightUntil).toEqual(at(CHAT_PUSH_LEASE_MS));
    await runAfterCommit(event);

    expect(notification?.pushInFlightUntil).toBeNull();
  });

  it('늦게 끝나는 옛 내용의 발송이 있으면 새 내용의 발송은 기다렸다가 보내, 기기에는 늘 최신 글이 남는다', async () => {
    let now = NOW;
    const { tx, outbox, notification, webPush, service } = setup({ stored: stored(), listening: ['user-a'], clock: () => now, sendDeadlineMs: 20 });
    // The device shows whichever push landed last (same notification id = same collapse id).
    const landed: string[] = [];
    let landOld!: () => void;
    webPush.sendToUser.mockImplementation(async (_userId, payload) => {
      landed.push((payload as { body: string }).body);
      return reached;
    });
    webPush.sendToUser.mockImplementationOnce((_userId, payload) => new Promise((resolve) => {
      landOld = () => { landed.push((payload as { body: string }).body); resolve(reached); };
    }));
    const old = sendEvent(1);
    await service.sendHandler(old, tx as never);
    await runAfterCommit(old); // past the deadline, still in flight

    notification!.mergedCount = 4;
    notification!.body = '더 새 메시지';
    now = at(1_000);
    const newer = claim(CHAT_PUSH_SEND_TYPE, { notificationId: 'n-user-a', mergedCount: 4, attempt: 1 });
    await service.sendHandler(newer, tx as never);

    expect(newer.afterCommit).toEqual([]);
    expect(outbox.has('chat-push-send:n-user-a:4:2')).toBe(false);
    const recheckKey = `chat-push-send:n-user-a:4:1:wait:${now.getTime()}`;
    expect(outbox.get(recheckKey)).toMatchObject({
      payload: { notificationId: 'n-user-a', mergedCount: 4, attempt: 1 }, availableAt: at(1_000 + CHAT_PUSH_LEASE_RECHECK_MS),
    });

    landOld();
    await new Promise(setImmediate);
    expect(notification?.pushInFlightUntil).toBeNull();
    expect(notification?.pushedMergedCount).toBeNull(); // the old send carried 3, the row is at 4
    now = outbox.get(recheckKey)!.availableAt;
    const recheck = claim(CHAT_PUSH_SEND_TYPE, outbox.get(recheckKey)!.payload);
    await service.sendHandler(recheck, tx as never);
    await runAfterCommit(recheck);

    expect(landed).toEqual(['최신 메시지', '더 새 메시지']);
    expect(notification?.pushedMergedCount).toBe(4);
  });

  it('놓지 못하고 끝난 발송의 잡기는 시간이 지나면 풀려 새 발송이 보낸다', async () => {
    const { tx, webPush, service } = setup({ stored: stored({ pushInFlightUntil: NOW }), listening: ['user-a'] });
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);
    await runAfterCommit(event);

    expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['보내기가 던지면', (webPush: { sendToUser: jest.Mock }) => webPush.sendToUser.mockRejectedValueOnce(new Error('adapter crashed'))],
    ['어느 기기에도 닿지 않고 실패만 있으면', (webPush: { sendToUser: jest.Mock }) => webPush.sendToUser.mockResolvedValueOnce(missed)],
    ['앱 기기를 조회하지 못했으면', (webPush: { sendToUser: jest.Mock }) => webPush.sendToUser.mockResolvedValueOnce({ ...noDevice, native: { ...noDevice.native, errored: true } })],
  ])('%s 보낸 기록 없이 다음 차수를 재시도 간격으로 당긴다', async (_name, arrange) => {
    const { tx, outbox, notification, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    arrange(webPush);
    const event = sendEvent(2);

    await service.sendHandler(event, tx as never);
    await expect(runAfterCommit(event)).resolves.toBeUndefined();

    expect(outbox.get('chat-push-send:n-user-a:3:3')?.availableAt).toEqual(at(CHAT_PUSH_RETRY_DELAYS_MS[1]));
    expect(notification?.pushedMergedCount).toBeNull();
  });

  it('기기가 하나도 없으면 실패가 아니라 끝난 것으로 남기고 다음 차수를 당기지 않는다', async () => {
    const { tx, outbox, notification, pullForward, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockResolvedValueOnce(noDevice);
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);
    await runAfterCommit(event);

    expect(pullForward).not.toHaveBeenCalled();
    expect(outbox.get('chat-push-send:n-user-a:3:2')?.availableAt).toEqual(at(CHAT_PUSH_SAFETY_NET_MS));
    expect(notification?.pushedMergedCount).toBe(3);
  });

  it('보내는 사이 새 메시지가 합쳐졌으면 보낸 기록을 남기지 않는다(새 내용은 자기 푸시로 간다)', async () => {
    const { tx, notification, record, service } = setup({ stored: stored(), listening: ['user-a'] });
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);
    notification!.mergedCount = 4;
    await runAfterCommit(event);

    expect(record).toHaveBeenCalledTimes(1);
    expect(notification?.pushedMergedCount).toBeNull();
  });

  it('마지막 차수는 다음 차수 없이 한 번만 보낸다', async () => {
    const { tx, createMany, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockResolvedValue(missed);
    const event = sendEvent(CHAT_PUSH_RETRY_DELAYS_MS.length + 1);

    await service.sendHandler(event, tx as never);
    await runAfterCommit(event);

    expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
    expect(createMany).not.toHaveBeenCalled();
  });

  it.each([
    ['읽음', (s: ReturnType<typeof setup>) => { s.notification!.readAt = NOW; }],
    ['방 알림 끔', (s: ReturnType<typeof setup>) => { s.listening.splice(0); }],
    ['채팅 알림 끔', (s: ReturnType<typeof setup>) => { s.disabled.push('user-a'); }],
    ['새 메시지 합침', (s: ReturnType<typeof setup>) => { s.notification!.mergedCount = 4; }],
  ])('확인한 뒤 잡기 전에 %s 이 커밋되면 잡지 못해 보내지도 다음 차수를 넣지도 않는다', async (_name, change) => {
    const s = setup({ stored: stored(), listening: ['user-a'] });
    s.beforeClaim.run = () => change(s);
    const event = sendEvent(1);

    await s.service.sendHandler(event, s.tx as never);
    await runAfterCommit(event);

    expect(s.webPush.sendToUser).not.toHaveBeenCalled();
    expect(s.notification?.pushInFlightUntil).toBeNull();
    expect(s.outbox.has('chat-push-send:n-user-a:3:2')).toBe(false);
  });

  it.each([
    ['읽었으면', { readAt: NOW }, ['user-a']],
    ['새 메시지가 합쳐졌으면', { mergedCount: 4 }, ['user-a']],
    ['새 푸시가 이미 잡혀 있으면', { pushDueAt: NOW }, ['user-a']],
    ['이 내용을 이미 보냈으면', { pushedMergedCount: 3 }, ['user-a']],
    ['그새 방을 껐으면', {}, []],
  ])('%s 낡은 일감이라 보내지도 다음 차수를 넣지도 않는다', async (_name, extra, listening) => {
    const { tx, createMany, webPush, service } = setup({ stored: stored(extra), listening });
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);
    await runAfterCommit(event);

    expect(webPush.sendToUser).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });
});

describe('pushNeedsRetry', () => {
  it('한 채널이라도 닿았으면 다시 보내지 않는다(다른 기기에 같은 알림이 두 번 뜨지 않게)', () => {
    expect(pushNeedsRetry(summary({ delivered: 0, failed: 2 }, { delivered: 1, failed: 0 }))).toBe(false);
    expect(pushNeedsRetry(summary({ delivered: 0, failed: 0 }, { delivered: 0, failed: 1 }))).toBe(true);
  });

  it('웹 구독 조회가 실패해도 앱 기기에 닿았으면 다시 보내지 않고, 아무 데도 닿지 않았으면 다시 보낸다', () => {
    const webErrored = { ...noDevice, errored: true as const };
    expect(pushNeedsRetry({ ...webErrored, native: { devices: 1, delivered: 1, failed: 0, disabled: false } })).toBe(false);
    expect(pushNeedsRetry(webErrored)).toBe(true);
  });

  it('기기 조회가 실패했으면(기기 없음과 달리) 다시 보낸다', () => {
    expect(pushNeedsRetry({ ...noDevice, native: { ...noDevice.native, errored: true } })).toBe(true);
    expect(pushNeedsRetry(noDevice)).toBe(false);
  });
});
