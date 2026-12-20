import type { GameOperationClaim } from '../jobs/v1-game-operations-worker.service';
import { PUSH_CAMPAIGN_CHUNK_SIZE, PUSH_CAMPAIGN_DELIVER_TYPE, PushCampaignDeliveryService } from './push-campaign-delivery';

const kst = (local: string) => new Date(`${local}+09:00`);
const CAMPAIGN_ID = 'c0000000-0000-4000-8000-000000000001';
type Event = { businessKey: string; type: string; payload: { campaignId: string; version: number; chunk?: number }; availableAt: Date };

/**
 * 워커가 쓰는 Prisma 표면의 메모리 판. 대상 조건(where)은 실제 DB 시험이 본다 — 여기서는 수신자 목록을 id 순으로 넘기고
 * 청크·커서·업무 키·판 번호 규칙만 본다. 알림 업무 키는 실제 DB 처럼 유일하다.
 */
function world(options: { users: number; noticeOff?: Set<string>; campaign?: Record<string, unknown> }) {
  const users = Array.from({ length: options.users }, (_, index) => `u${String(index).padStart(4, '0')}`);
  const campaign: Record<string, unknown> = {
    id: CAMPAIGN_ID, status: 'sending', version: 3, title: '공지', body: '본문', deepLink: '/home', isAdvertisement: false, target: 'broadcast',
    targetUserId: null, competitionId: null, gender: null, sportIds: [], regionIds: [], lastLoginRule: null, lastLoginDays: null, joinedFrom: null, joinedTo: null,
    urgentReason: null, sendStartedAt: null, deliveryCursor: null, deliveryChunk: 0, recipientCount: 0, skippedCount: 0,
    webSubscriptions: 0, webDelivered: 0, webFailed: 0, nativeDevices: 0, nativeDelivered: 0, nativeFailed: 0,
    ...options.campaign,
  };
  const notifications = new Map<string, Record<string, unknown>>();
  const events: Event[] = [];
  const statusLogs: Array<Record<string, unknown>> = [];
  const matches = (where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => campaign[key] === value);
  const tx = {
    $queryRaw: jest.fn(async () => []),
    v1PushCampaign: {
      findUnique: jest.fn(async () => ({ ...campaign })),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (!matches(where)) return { count: 0 };
        for (const [key, value] of Object.entries(data)) {
          campaign[key] = value !== null && typeof value === 'object' && 'increment' in value ? (campaign[key] as number) + (value as { increment: number }).increment : value;
        }
        return { count: 1 };
      }),
    },
    v1User: {
      findMany: jest.fn(async ({ where, take }: { where: { AND?: Array<{ id?: { gt: string } }> }; take: number }) => {
        const after = where.AND?.[1]?.id?.gt;
        return users.filter((id) => after === undefined || id > after).slice(0, take)
          .map((id) => ({ id, notificationPreference: options.noticeOff?.has(id) ? { noticeEnabled: false } : null }));
      }),
    },
    v1Notification: {
      findMany: jest.fn(async ({ where }: { where: { businessKey: { in: string[] } } }) => where.businessKey.in.filter((key) => notifications.has(key)).map((businessKey) => ({ businessKey }))),
      createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
        for (const row of data) if (!notifications.has(row.businessKey as string)) notifications.set(row.businessKey as string, row);
      }),
    },
    v1OutboxEvent: { createMany: jest.fn(async ({ data }: { data: Event[] }) => { for (const event of data) if (!events.some((e) => e.businessKey === event.businessKey)) events.push(event); }) },
    v1StatusChangeLog: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { statusLogs.push(data); }) },
  };
  const prisma = { v1PushCampaign: { update: tx.v1PushCampaign.updateMany } };
  const webPush = { sendToUser: jest.fn(async (_userId: string, _payload: { notificationId?: string }) => ({ subscriptions: 1, delivered: 1, failed: 0, disabled: false, native: { devices: 1, delivered: 0, failed: 1, disabled: false } })) };
  return { campaign, notifications, events, statusLogs, tx, prisma, webPush, users };
}

const claim = (payload: Event['payload']): GameOperationClaim => ({
  id: 'job', businessKey: 'k', aggregateType: 'V1_PUSH_CAMPAIGN', aggregateId: CAMPAIGN_ID, revisionId: null, type: PUSH_CAMPAIGN_DELIVER_TYPE,
  payload, attempts: 1, retryGeneration: 0, version: 0, leaseOwner: 'w', leaseUntil: new Date(), afterCommit: [],
});

async function run(w: ReturnType<typeof world>, service: PushCampaignDeliveryService, payload: Event['payload']) {
  const job = claim(payload);
  await service.deliverHandler(job, w.tx as never);
  for (const effect of job.afterCommit ?? []) await effect();
}

const daytime = () => kst('2026-12-19T14:00:00');

describe('PushCampaignDeliveryService', () => {
  it('청크마다 이어 보내 모두에게 한 번씩, 공지 알림을 끈 사람은 건너뛰고 마지막 청크에서 발송됨으로 끝낸다', async () => {
    const w = world({ users: 250, noticeOff: new Set(['u0005', 'u0150']) });
    const service = new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime);
    for (let chunk = 0; chunk < 3; chunk += 1) await run(w, service, { campaignId: CAMPAIGN_ID, version: 3, chunk });
    expect(w.notifications.size).toBe(248);
    expect(w.webPush.sendToUser).toHaveBeenCalledTimes(248);
    expect(w.campaign).toMatchObject({ status: 'sent', recipientCount: 248, skippedCount: 2, deliveryChunk: 3, webDelivered: 248, nativeFailed: 248 });
    expect(w.events.map((event) => event.payload.chunk)).toEqual([1, 2]);
    expect([...w.notifications.values()][0]).toMatchObject({ pushCampaignId: CAMPAIGN_ID, targetType: 'notice', title: '공지' });
  });

  it('구독·기기를 조회하지 못한 수신자는 그 채널의 실패로 센다(등록된 것이 없는 사람과 구분)', async () => {
    const w = world({ users: 3 });
    w.webPush.sendToUser
      .mockResolvedValueOnce({ subscriptions: 0, delivered: 0, failed: 0, disabled: false, errored: true, native: { devices: 1, delivered: 1, failed: 0, disabled: false } } as never)
      .mockResolvedValueOnce({ subscriptions: 1, delivered: 1, failed: 0, disabled: false, native: { devices: 0, delivered: 0, failed: 0, disabled: false, errored: true } } as never)
      .mockResolvedValueOnce({ subscriptions: 0, delivered: 0, failed: 0, disabled: false, native: { devices: 0, delivered: 0, failed: 0, disabled: false } } as never);
    await run(w, new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(w.campaign).toMatchObject({ webSubscriptions: 1, webDelivered: 1, webFailed: 1, nativeDevices: 1, nativeDelivered: 1, nativeFailed: 1 });
  });

  it('바로 보낸 발송(처음부터 sending)도 첫 청크에서 시작 시각을 한 번 고정하고, 다음 청크가 바꾸지 않는다', async () => {
    const w = world({ users: 150 });
    await run(w, new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(w.campaign.sendStartedAt).toEqual(daytime());
    const later = () => kst('2026-12-19T14:05:00');
    await run(w, new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, later), { campaignId: CAMPAIGN_ID, version: 3, chunk: 1 });
    expect(w.campaign).toMatchObject({ status: 'sent', sendStartedAt: daytime(), sentAt: later() });
  });

  it('푸시마다 그 사람의 알림 행 id 를 실어 보낸다 — 푸시를 열면 그 행의 열람으로 남는다', async () => {
    const w = world({ users: 3 });
    await run(w, new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    const rows = [...w.notifications.values()] as Array<{ id: string; recipientUserId: string }>;
    expect(w.webPush.sendToUser.mock.calls.map(([userId, payload]) => [userId, payload.notificationId]).sort())
      .toEqual(rows.map((row) => [row.recipientUserId, row.id]).sort());
  });

  it('같은 청크 일감이 다시 와도(재시도·중복) 아무것도 보내지 않는다', async () => {
    const w = world({ users: 150 });
    const service = new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime);
    await run(w, service, { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    await run(w, service, { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(w.notifications.size).toBe(PUSH_CAMPAIGN_CHUNK_SIZE);
    expect(w.webPush.sendToUser).toHaveBeenCalledTimes(PUSH_CAMPAIGN_CHUNK_SIZE);
  });

  it('워커가 재시작돼도 커서에서 이어 가고, 이미 알림이 있는 사람에게는 푸시를 다시 보내지 않는다', async () => {
    const w = world({ users: 150 });
    await run(w, new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    // 앞 청크와 겹치는 행이 이미 있는 경우(다른 경로로 먼저 생긴 행)도 업무 키가 막는다.
    w.notifications.set(`push-campaign:${CAMPAIGN_ID}:u0120`, { businessKey: 'pre-existing' });
    const restarted = new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime);
    await run(w, restarted, { campaignId: CAMPAIGN_ID, version: 3, chunk: 1 });
    expect(w.notifications.size).toBe(150);
    expect(w.webPush.sendToUser).toHaveBeenCalledTimes(149);
    expect(w.campaign).toMatchObject({ status: 'sent', recipientCount: 149 });
  });

  it('고쳐서 판 번호가 바뀐 발송의 옛 일감은 아무것도 하지 않는다', async () => {
    const w = world({ users: 10, campaign: { status: 'scheduled', version: 4 } });
    await run(w, new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, {}, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(w.notifications.size).toBe(0);
    expect(w.campaign.status).toBe('scheduled');
  });

  it('밤에는 일반 발송을 다음 9시로 미루고, 긴급 공지는 그대로 보낸다', async () => {
    const night = () => kst('2026-12-19T21:30:00');
    const plain = world({ users: 10, campaign: { status: 'scheduled' } });
    await run(plain, new PushCampaignDeliveryService(plain.prisma as never, plain.webPush as never, {}, night), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(plain.notifications.size).toBe(0);
    expect(plain.campaign.status).toBe('scheduled');
    expect(plain.events).toEqual([expect.objectContaining({ availableAt: kst('2026-12-20T09:00:00'), payload: { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 } })]);

    const urgent = world({ users: 10, campaign: { urgentReason: '구장 침수' } });
    await run(urgent, new PushCampaignDeliveryService(urgent.prisma as never, urgent.webPush as never, {}, night), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(urgent.notifications.size).toBe(10);
  });

  it('광고 고정 틀 확인 설정이 꺼져 있으면 보내지 않고 멈춘다. 켜져 있으면 틀을 씌워 보낸다', async () => {
    const blocked = world({ users: 5, campaign: { isAdvertisement: true } });
    await run(blocked, new PushCampaignDeliveryService(blocked.prisma as never, blocked.webPush as never, {}, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(blocked.notifications.size).toBe(0);
    expect(blocked.campaign.status).toBe('cancelled');

    const open = world({ users: 5, campaign: { isAdvertisement: true, title: '얼리버드' } });
    await run(open, new PushCampaignDeliveryService(open.prisma as never, open.webPush as never, { PUSH_AD_TEMPLATE_APPROVED: 'true' }, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect([...open.notifications.values()][0]).toMatchObject({ title: '(광고) 팀밋 · 얼리버드', body: '본문\n수신거부: 내 정보 › 알림 설정' });
  });

  it.each([
    ['(광고) 얼리버드', '본문', '본문\n수신거부: 내 정보 › 알림 설정'],
    ['팀밋 · (광고) 얼리버드', null, '수신거부: 내 정보 › 알림 설정'],
  ])('광고 제목 %s 은 머리가 한 번만 붙고, 본문 %s 끝에 수신거부 안내가 붙는다', async (title, body, sentBody) => {
    const w = world({ users: 1, campaign: { isAdvertisement: true, title, body } });
    await run(w, new PushCampaignDeliveryService(w.prisma as never, w.webPush as never, { PUSH_AD_TEMPLATE_APPROVED: 'true' }, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect([...w.notifications.values()][0]).toMatchObject({ title: '(광고) 팀밋 · 얼리버드', body: sentBody });
  });

  it('광고는 밤에 일감이 돌아도 보내지 않고 9시로 미룬다 — 같은 광고가 낮에는 나간다', async () => {
    const night = () => kst('2026-12-19T21:30:00');
    const ad = world({ users: 5, campaign: { isAdvertisement: true } });
    await run(ad, new PushCampaignDeliveryService(ad.prisma as never, ad.webPush as never, { PUSH_AD_TEMPLATE_APPROVED: 'true' }, night), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(ad.notifications.size).toBe(0);
    expect(ad.webPush.sendToUser).not.toHaveBeenCalled();
    expect(ad.events).toEqual([expect.objectContaining({ availableAt: kst('2026-12-20T09:00:00') })]);

    const sameAdByDay = world({ users: 5, campaign: { isAdvertisement: true } });
    await run(sameAdByDay, new PushCampaignDeliveryService(sameAdByDay.prisma as never, sameAdByDay.webPush as never, { PUSH_AD_TEMPLATE_APPROVED: 'true' }, daytime), { campaignId: CAMPAIGN_ID, version: 3, chunk: 0 });
    expect(sameAdByDay.notifications.size).toBe(5);
  });

  describe('승인 대기 만료', () => {
    const expire = async (w: ReturnType<typeof world>, now: Date, version = 3) => {
      const service = new PushCampaignDeliveryService(w.prisma as never, undefined, {}, () => now);
      // 만료 조건(expiresAt <= now)은 updateMany where 에 있다 — 메모리 판은 같은 비교를 직접 한다.
      w.tx.v1PushCampaign.updateMany.mockImplementationOnce(async ({ where, data }) => {
        const due = (w.campaign.expiresAt as Date) <= (where.expiresAt as { lte: Date }).lte;
        if (!due || w.campaign.version !== where.version || w.campaign.status !== where.status) return { count: 0 };
        Object.assign(w.campaign, data);
        return { count: 1 };
      });
      await service.expireHandler(claim({ campaignId: CAMPAIGN_ID, version }), w.tx as never);
    };

    it('만료 시각이 되면 승인 대기를 만료로 바꾼다', async () => {
      const w = world({ users: 0, campaign: { status: 'pending_approval', expiresAt: kst('2026-12-20T14:00:00') } });
      await expire(w, kst('2026-12-20T13:59:59'));
      expect(w.campaign.status).toBe('pending_approval');
      await expire(w, kst('2026-12-20T14:00:00'));
      expect(w.campaign.status).toBe('expired');
      expect(w.statusLogs).toEqual([expect.objectContaining({ toStatus: 'expired', reason: 'approval_expired' })]);
    });

    it('고쳐서 다시 요청한 발송(다른 판)의 옛 만료 일감은 무시한다', async () => {
      const w = world({ users: 0, campaign: { status: 'pending_approval', version: 5, expiresAt: kst('2026-12-20T14:00:00') } });
      await expire(w, kst('2026-12-21T00:00:00'), 3);
      expect(w.campaign.status).toBe('pending_approval');
    });
  });
});
