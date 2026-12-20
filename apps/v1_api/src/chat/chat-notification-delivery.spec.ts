import type { GameOperationClaim } from '../jobs/v1-game-operations-worker.service';
import type { PushDeliverySummary } from '../notifications/web-push.service';
import {
  CHAT_PUSH_RETRY_DELAYS_MS,
  CHAT_PUSH_RETRY_TYPE,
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

function setup(options: { due?: unknown[]; listening?: string[]; disabled?: string[]; retryRow?: unknown } = {}) {
  const tx = {
    $queryRaw: jest.fn(async () => options.due ?? []),
    v1ChatRoomParticipant: { findMany: jest.fn(async () => (options.listening ?? []).map((userId) => ({ userId }))) },
    v1NotificationPreference: { findMany: jest.fn(async () => (options.disabled ?? []).map((userId) => ({ userId }))) },
    v1Notification: { findUnique: jest.fn(async () => options.retryRow ?? null) },
  };
  const prisma = { v1OutboxEvent: { createMany: jest.fn(async () => ({ count: 1 })) } };
  const webPush = { sendToUser: jest.fn(async (_userId: string, _payload: unknown): Promise<PushDeliverySummary> => reached) };
  const service = new ChatPushDeliveryService(prisma as never, webPush, () => NOW);
  return { tx, prisma, webPush, service };
}

async function runAfterCommit(event: GameOperationClaim) {
  for (const effect of event.afterCommit ?? []) await effect();
}

describe('ChatPushDeliveryService.pushHandler', () => {
  it('보낼 때가 된 방의 줄을 한 문장으로 가져가고, 커밋 뒤에만 사람마다 한 번 그 줄의 최신 내용으로 보낸다', async () => {
    const { tx, webPush, service } = setup({ due: [row('user-a'), row('user-c')], listening: ['user-a', 'user-c'] });
    const event = claim('CHAT_PUSH', { roomId: 'room-1' });

    await service.pushHandler(event, tx as never);

    const [[lock, ...lockValues], [claimSql, ...values]] = tx.$queryRaw.mock.calls as unknown as Array<[string[], ...unknown[]]>;
    // Same lock order as sendMessage (room row, then its notification rows).
    expect(lock.join('?')).toContain('FROM v1_chat_rooms WHERE id = ? FOR UPDATE');
    expect(lockValues).toEqual(['room-1']);
    expect(claimSql.join('?')).toContain('SET push_due_at = NULL');
    expect(values).toEqual(['room-1']);
    expect(webPush.sendToUser).not.toHaveBeenCalled();
    await runAfterCommit(event);
    expect(webPush.sendToUser).toHaveBeenCalledTimes(2);
    expect(webPush.sendToUser).toHaveBeenCalledWith('user-a', { notificationId: 'n-user-a', title: '심사 준비 QA 풋살팀', body: '최신 메시지', url: '/chat/room-1' });
    expect(webPush.sendToUser).toHaveBeenCalledWith('user-c', expect.objectContaining({ notificationId: 'n-user-c' }));
  });

  it('그새 읽었거나, 방을 껐거나 나갔거나, 채팅 알림을 끈 사람에게는 보내지 않는다', async () => {
    const { tx, webPush, service } = setup({
      due: [row('read', { readAt: NOW }), row('muted'), row('off'), row('ok')],
      listening: ['read', 'off', 'ok'],
      disabled: ['off'],
    });
    const event = claim('CHAT_PUSH', { roomId: 'room-1' });

    await service.pushHandler(event, tx as never);
    await runAfterCommit(event);

    expect(tx.v1ChatRoomParticipant.findMany).toHaveBeenCalledWith({
      where: { chatRoomId: 'room-1', userId: { in: ['muted', 'off', 'ok'] }, status: 'active', OR: [{ mutedUntil: null }, { mutedUntil: { lte: NOW } }] },
      select: { userId: true },
    });
    expect(webPush.sendToUser.mock.calls.map(([userId]) => userId)).toEqual(['ok']);
  });

  it('모양이 어긋난 일감은 아무것도 읽거나 보내지 않는다', async () => {
    const { tx, webPush, service } = setup();
    const event = claim('CHAT_PUSH', { room: 'room-1' });

    await service.pushHandler(event, tx as never);
    await runAfterCommit(event);

    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(webPush.sendToUser).not.toHaveBeenCalled();
  });

  it('어느 기기에도 닿지 않고 실패만 있으면 그 줄·합친 수·차수로 재시도 일감을 넣는다 · 닿았거나 기기가 없으면 넣지 않는다', async () => {
    const { tx, prisma, webPush, service } = setup({ due: [row('miss'), row('hit'), row('nodevice')], listening: ['miss', 'hit', 'nodevice'] });
    webPush.sendToUser.mockImplementation(async (userId: string) => (
      userId === 'miss' ? missed : userId === 'hit' ? reached : summary({ delivered: 0, failed: 0 }, { delivered: 0, failed: 0 })
    ));
    const event = claim('CHAT_PUSH', { roomId: 'room-1' });

    await service.pushHandler(event, tx as never);
    await runAfterCommit(event);

    expect(prisma.v1OutboxEvent.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1OutboxEvent.createMany).toHaveBeenCalledWith({
      data: [{
        businessKey: 'chat-push-retry:n-miss:3:1', aggregateType: 'CHAT_ROOM', aggregateId: 'room-1', type: CHAT_PUSH_RETRY_TYPE,
        payload: { notificationId: 'n-miss', mergedCount: 3, attempt: 1 },
        availableAt: new Date(NOW.getTime() + CHAT_PUSH_RETRY_DELAYS_MS[0]),
      }],
      skipDuplicates: true,
    });
  });

  it('한 사람의 발송이 던져도 다른 사람에게는 보낸다', async () => {
    const { tx, webPush, service } = setup({ due: [row('boom'), row('ok')], listening: ['boom', 'ok'] });
    webPush.sendToUser.mockImplementation(async (userId: string) => {
      if (userId === 'boom') throw new Error('adapter crashed');
      return reached;
    });
    const event = claim('CHAT_PUSH', { roomId: 'room-1' });

    await service.pushHandler(event, tx as never);
    await expect(runAfterCommit(event)).resolves.toBeUndefined();

    expect(webPush.sendToUser).toHaveBeenCalledWith('ok', expect.anything());
  });
});

describe('ChatPushDeliveryService.retryHandler', () => {
  const stored = (extra: Record<string, unknown> = {}) => ({ ...row('user-a'), targetId: 'room-1', pushDueAt: null, ...extra });

  it('같은 내용이 아직 안 읽힌 채 남아 있으면 다시 보내고, 또 실패하면 다음 차수를 잡는다', async () => {
    const { tx, prisma, webPush, service } = setup({ retryRow: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockResolvedValue(missed);
    const event = claim(CHAT_PUSH_RETRY_TYPE, { notificationId: 'n-user-a', mergedCount: 3, attempt: 1 });

    await service.retryHandler(event, tx as never);
    await runAfterCommit(event);

    expect(webPush.sendToUser).toHaveBeenCalledWith('user-a', expect.objectContaining({ notificationId: 'n-user-a', body: '최신 메시지' }));
    expect(prisma.v1OutboxEvent.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ businessKey: 'chat-push-retry:n-user-a:3:2', availableAt: new Date(NOW.getTime() + CHAT_PUSH_RETRY_DELAYS_MS[1]) })],
    }));
  });

  it('마지막 차수가 실패하면 더 잡지 않는다', async () => {
    const { tx, prisma, webPush, service } = setup({ retryRow: stored(), listening: ['user-a'] });
    webPush.sendToUser.mockResolvedValue(missed);
    const event = claim(CHAT_PUSH_RETRY_TYPE, { notificationId: 'n-user-a', mergedCount: 3, attempt: CHAT_PUSH_RETRY_DELAYS_MS.length });

    await service.retryHandler(event, tx as never);
    await runAfterCommit(event);

    expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
    expect(prisma.v1OutboxEvent.createMany).not.toHaveBeenCalled();
  });

  it.each([
    ['읽었으면', { readAt: NOW }],
    ['새 메시지가 합쳐졌으면', { mergedCount: 4 }],
    ['새 푸시가 이미 잡혀 있으면', { pushDueAt: NOW }],
  ])('%s 낡은 재시도라 보내지 않는다', async (_name, extra) => {
    const { tx, webPush, service } = setup({ retryRow: stored(extra), listening: ['user-a'] });
    const event = claim(CHAT_PUSH_RETRY_TYPE, { notificationId: 'n-user-a', mergedCount: 3, attempt: 1 });

    await service.retryHandler(event, tx as never);
    await runAfterCommit(event);

    expect(webPush.sendToUser).not.toHaveBeenCalled();
  });
});

describe('pushNeedsRetry', () => {
  it('한 채널이라도 닿았으면 다시 보내지 않는다(다른 기기에 같은 알림이 두 번 뜨지 않게)', () => {
    expect(pushNeedsRetry(summary({ delivered: 0, failed: 2 }, { delivered: 1, failed: 0 }))).toBe(false);
    expect(pushNeedsRetry(summary({ delivered: 0, failed: 0 }, { delivered: 0, failed: 1 }))).toBe(true);
  });
});
