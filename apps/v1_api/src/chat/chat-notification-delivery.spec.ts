import type { GameOperationClaim } from '../jobs/v1-game-operations-worker.service';
import type { PushDeliverySummary } from '../notifications/web-push.service';
import {
  CHAT_PUSH_RETRY_DELAYS_MS,
  CHAT_PUSH_SEND_TYPE,
  ChatPushDeliveryService,
  pushNeedsRetry,
} from './chat-notification-delivery';

const NOW = new Date('2026-12-20T12:00:00Z');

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
const stored = (extra: Record<string, unknown> = {}) => ({ ...row('user-a'), targetId: 'room-1', pushDueAt: null, ...extra });

/** An in-memory outbox shared by the worker's transaction and its after-commit client. */
function setup(options: { due?: unknown[]; listening?: string[]; disabled?: string[]; stored?: unknown } = {}) {
  const outbox = new Map<string, { type: string; payload: unknown; availableAt: Date; status: string }>();
  const createMany = jest.fn(async ({ data }: { data: Array<{ businessKey: string; type: string; payload: unknown; availableAt: Date }> }) => {
    for (const event of data) if (!outbox.has(event.businessKey)) outbox.set(event.businessKey, { ...event, status: 'PENDING' });
    return { count: data.length };
  });
  const deleteMany = jest.fn(async ({ where }: { where: { businessKey: string; status: string } }) => {
    const event = outbox.get(where.businessKey);
    if (event?.status !== where.status) return { count: 0 };
    outbox.delete(where.businessKey);
    return { count: 1 };
  });
  const tx = {
    $queryRaw: jest.fn(async () => options.due ?? []),
    v1ChatRoomParticipant: { findMany: jest.fn(async () => (options.listening ?? []).map((userId) => ({ userId }))) },
    v1NotificationPreference: { findMany: jest.fn(async () => (options.disabled ?? []).map((userId) => ({ userId }))) },
    v1Notification: { findUnique: jest.fn(async () => options.stored ?? null) },
    v1OutboxEvent: { createMany },
  };
  const prisma = { v1OutboxEvent: { deleteMany } };
  const webPush = { sendToUser: jest.fn(async (_userId: string, _payload: unknown): Promise<PushDeliverySummary> => reached) };
  const service = new ChatPushDeliveryService(prisma as never, webPush, () => NOW);
  return { tx, outbox, createMany, deleteMany, webPush, service };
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

  it('다음 차수 일감을 안전망으로 먼저 커밋하고, 커밋 뒤에 보내 닿으면 그 안전망을 지운다', async () => {
    const { tx, outbox, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);

    expect(webPush.sendToUser).not.toHaveBeenCalled();
    expect(outbox.get('chat-push-send:n-user-a:3:2')).toMatchObject({
      payload: { notificationId: 'n-user-a', mergedCount: 3, attempt: 2 }, availableAt: new Date(NOW.getTime() + CHAT_PUSH_RETRY_DELAYS_MS[0]),
    });
    await runAfterCommit(event);
    expect(webPush.sendToUser).toHaveBeenCalledWith('user-a', { notificationId: 'n-user-a', title: '심사 준비 QA 풋살팀', body: '최신 메시지', url: '/chat/room-1' });
    expect(outbox.size).toBe(0);
  });

  it('커밋 뒤 보내기 전에 죽어도(커밋 뒤 작업이 돌지 않음) 안전망 일감이 다시 돌아 한 번 보낸다', async () => {
    const { tx, outbox, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });

    await service.sendHandler(sendEvent(1), tx as never);
    // crash: the first attempt's after-commit send never runs.
    const recovered = outbox.get('chat-push-send:n-user-a:3:2')!;
    const retry = claim(CHAT_PUSH_SEND_TYPE, recovered.payload);
    await service.sendHandler(retry, tx as never);
    await runAfterCommit(retry);

    expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
    expect(outbox.has('chat-push-send:n-user-a:3:3')).toBe(false);
  });

  it('보내기가 던지면 안전망을 남겨 다음 차수가 다시 보낸다', async () => {
    const { tx, outbox, deleteMany, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockRejectedValueOnce(new Error('adapter crashed'));
    const event = sendEvent(1);

    await service.sendHandler(event, tx as never);
    await expect(runAfterCommit(event)).resolves.toBeUndefined();

    expect(deleteMany).not.toHaveBeenCalled();
    expect(outbox.has('chat-push-send:n-user-a:3:2')).toBe(true);
  });

  it.each([
    ['어느 기기에도 닿지 않고 실패만 있으면 안전망을 남긴다', missed, true],
    ['기기가 하나도 없으면 실패가 아니라 안전망을 지운다', noDevice, false],
  ])('%s', async (_name, result, kept) => {
    const { tx, outbox, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockResolvedValueOnce(result);
    const event = sendEvent(2);

    await service.sendHandler(event, tx as never);
    await runAfterCommit(event);

    expect(outbox.get('chat-push-send:n-user-a:3:3')?.availableAt).toEqual(kept ? new Date(NOW.getTime() + CHAT_PUSH_RETRY_DELAYS_MS[1]) : undefined);
  });

  it('마지막 차수는 안전망 없이 한 번만 보낸다', async () => {
    const { tx, createMany, webPush, service } = setup({ stored: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockResolvedValue(missed);
    const event = sendEvent(CHAT_PUSH_RETRY_DELAYS_MS.length + 1);

    await service.sendHandler(event, tx as never);
    await runAfterCommit(event);

    expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
    expect(createMany).not.toHaveBeenCalled();
  });

  it.each([
    ['읽었으면', { readAt: NOW }, ['user-a']],
    ['새 메시지가 합쳐졌으면', { mergedCount: 4 }, ['user-a']],
    ['새 푸시가 이미 잡혀 있으면', { pushDueAt: NOW }, ['user-a']],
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
});
