import { randomUUID } from 'node:crypto';
import type { V1ActiveAdmin } from '../common/admin-context.service';
import type { PushCampaignWriteDto } from './dto/push-campaign.dto';
import { PUSH_CAMPAIGN_DELIVER_TYPE, PUSH_CAMPAIGN_EXPIRE_TYPE } from './push-campaign-delivery';
import { PushCampaignsService } from './push-campaigns.service';

type Row = Record<string, unknown> & { id: string; status: string; version: number };
const kst = (local: string) => new Date(`${local}+09:00`);
const admin = (role: V1ActiveAdmin['adminRole'], name: string): V1ActiveAdmin => ({ id: `admin-${name}`, userId: `user-${name}`, adminRole: role, status: 'active' });
const ownerA = admin('owner', 'owner-a');
const ownerB = admin('owner', 'owner-b');
const opsA = admin('ops', 'ops-a');
const opsB = admin('ops', 'ops-b');
const RECIPIENT = '11111111-1111-4111-8111-111111111111';
const OTHER_RECIPIENT = '22222222-2222-4222-8222-222222222222';

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, condition]) => {
    const value = row[key];
    if (condition !== null && typeof condition === 'object' && !(condition instanceof Date)) {
      const c = condition as { not?: unknown; in?: unknown[]; gte?: Date };
      if ('not' in c) return value !== c.not;
      if (c.in) return c.in.includes(value);
      if (c.gte) return value instanceof Date && value >= c.gte;
    }
    return value === condition;
  });
}

/** 서비스가 쓰는 Prisma 표면만 흉내 낸 메모리 DB. 트랜잭션은 롤백하지 않는다 — 서비스는 검사를 쓰기보다 먼저 한다. */
function fakeDb(options: { owners?: number; audience?: number; noticeOff?: number } = {}) {
  const campaigns = new Map<string, Row>();
  const outbox: Array<Record<string, unknown>> = [];
  const notifications: Array<Record<string, unknown>> = [];
  const statusLogs: Array<Record<string, unknown>> = [];
  const admins = [ownerA, ownerB, opsA, opsB];
  const apply = (row: Row, data: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(data)) {
      row[key] = value !== null && typeof value === 'object' && 'increment' in value ? (row[key] as number) + (value as { increment: number }).increment : value;
    }
    return row;
  };
  const tx = {
    $queryRaw: jest.fn(async () => []),
    $executeRaw: jest.fn(async () => 0),
    v1PushCampaign: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = apply({
          id: randomUUID(), status: 'draft', version: 1, scheduledAt: null, nightDeferred: false, submittedAt: null, expiresAt: null,
          approvedByAdminUserId: null, approvedAt: null, sendStartedAt: null, createdAt: new Date(),
        } as Row, data);
        campaigns.set(row.id, row);
        return { ...row };
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => (campaigns.has(where.id) ? { ...campaigns.get(where.id) } : null)),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => [...campaigns.values()].find((row) => matches(row, where)) ?? null),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ ...apply(campaigns.get(where.id) as Row, data) })),
    },
    v1AdminUser: {
      count: jest.fn(async () => options.owners ?? 2),
      findMany: jest.fn(async ({ where }: { where: { id: { not?: string; in?: string[] } } }) => admins
        .filter((row) => (where.id.not === undefined || row.id !== where.id.not) && (where.id.in === undefined || where.id.in.includes(row.id)))
        .map((row) => ({ id: row.id, userId: row.userId }))),
    },
    v1User: {
      count: jest.fn(async ({ where }: { where: { AND?: unknown[] } }) => (where.AND?.length === 2 && 'notificationPreference' in (where.AND[1] as object) ? options.noticeOff ?? 0 : options.audience ?? 5)),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id })),
    },
    v1OutboxEvent: { createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => { outbox.push(...data); }) },
    v1Notification: { createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => { notifications.push(...data); }) },
    v1StatusChangeLog: { create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { statusLogs.push(data); }) },
  };
  const prisma = { ...tx, $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
  return { prisma, campaigns, outbox, notifications, statusLogs };
}

function setup(options?: Parameters<typeof fakeDb>[0]) {
  const db = fakeDb(options);
  const adminContext = { logAdminAction: jest.fn(async () => ({ actionLogId: 'log', statusChangeLogId: null })) };
  const reader = { detail: jest.fn(async (id: string) => ({ id })) };
  const webPush = { sendToUser: jest.fn(async () => ({ subscriptions: 1, delivered: 1, failed: 0, disabled: false, native: { devices: 0, delivered: 0, failed: 0, disabled: false } })) };
  const service = new PushCampaignsService(db.prisma as never, adminContext as never, reader as never, {} as never, webPush as never);
  return { ...db, service, adminContext, webPush };
}

const notice = (extra: Partial<PushCampaignWriteDto> = {}): PushCampaignWriteDto => ({ target: 'broadcast', title: '12월 서울 리그 참가 신청이 열렸어요', ...extra });
const ad = (extra: Partial<PushCampaignWriteDto> = {}) => notice({ isAdvertisement: true, title: '겨울 리그 얼리버드', deepLink: '/events', ...extra });
const code = (promise: Promise<unknown>) => promise.then(() => 'resolved', (error: { response?: { code?: string } }) => error.response?.code ?? String(error));

async function draft(ctx: ReturnType<typeof setup>, dto: PushCampaignWriteDto, by: V1ActiveAdmin): Promise<Row> {
  const { id } = await ctx.service.create(dto, by) as { id: string };
  return ctx.campaigns.get(id) as Row;
}

describe('PushCampaignsService', () => {
  const originalFlag = process.env.PUSH_AD_TEMPLATE_APPROVED;
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval'] });
    jest.setSystemTime(kst('2026-12-19T14:00:00'));
    delete process.env.PUSH_AD_TEMPLATE_APPROVED;
  });
  afterEach(() => {
    jest.useRealTimers();
    if (originalFlag === undefined) delete process.env.PUSH_AD_TEMPLATE_APPROVED;
    else process.env.PUSH_AD_TEMPLATE_APPROVED = originalFlag;
  });

  describe('2인 승인', () => {
    it('작성자 본인은 승인할 수 없고, 다른 ops 는 승인해 바로 발송 일감을 남긴다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice(), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      expect(row.status).toBe('pending_approval');
      expect(await code(ctx.service.approve(row.id, { expectedVersion: row.version }, opsA))).toBe('CAMPAIGN_SELF_APPROVAL');
      expect(row.status).toBe('pending_approval');

      await ctx.service.approve(row.id, { expectedVersion: row.version }, opsB);
      expect(row).toMatchObject({ status: 'sending', approvedByAdminUserId: opsB.id });
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toEqual([
        expect.objectContaining({ availableAt: kst('2026-12-19T14:00:00'), payload: { campaignId: row.id, version: row.version, chunk: 0 } }),
      ]);
    });

    it('최고운영자는 자기가 만든 발송을 승인할 수 있지만 반려는 다른 운영자만 한다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice(), ownerA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, ownerA);
      expect(await code(ctx.service.reject(row.id, { expectedVersion: row.version, reason: '사유' }, ownerA))).toBe('CAMPAIGN_SELF_APPROVAL');

      await ctx.service.approve(row.id, { expectedVersion: row.version }, ownerA);
      expect(row).toMatchObject({ status: 'sending', approvedByAdminUserId: ownerA.id });
    });

    it('승인자가 본 판이 아니면 막고, 승인 뒤 내용을 고치면 승인이 풀린다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice({ requestedSendAt: kst('2026-12-19T18:00:00').toISOString() }), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      expect(await code(ctx.service.approve(row.id, { expectedVersion: 1 }, opsB))).toBe('CAMPAIGN_VERSION_CONFLICT');
      await ctx.service.approve(row.id, { expectedVersion: row.version }, opsB);
      expect(row.status).toBe('scheduled');

      const before = row.version;
      await ctx.service.update(row.id, { ...notice({ title: '고친 제목' }), expectedVersion: before }, opsA);
      expect(row).toMatchObject({ status: 'draft', version: before + 1, approvedByAdminUserId: null, scheduledAt: null });
      // 예약해 둔 발송 일감은 옛 판 번호라 워커가 무시한다(push-campaign-delivery.spec).
    });
  });

  describe('광고성(S08~S12, Q-adowner=a)', () => {
    beforeEach(() => { process.env.PUSH_AD_TEMPLATE_APPROVED = 'true'; });

    it('ops 는 광고를 만들 수 없고 owner 는 만든다', async () => {
      const ctx = setup();
      expect(await code(ctx.service.create(ad(), opsA))).toBe('CAMPAIGN_AD_OWNER_ONLY');
      expect((await draft(ctx, ad(), ownerA)).isAdvertisement).toBe(true);
    });

    it('광고 승인은 다른 owner 만 — ops 는 거절', async () => {
      const ctx = setup();
      const row = await draft(ctx, ad(), ownerA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, ownerA);
      expect(await code(ctx.service.approve(row.id, { expectedVersion: row.version }, opsA))).toBe('CAMPAIGN_AD_OWNER_ONLY');
      expect(await code(ctx.service.approve(row.id, { expectedVersion: row.version }, ownerA))).toBe('CAMPAIGN_SELF_APPROVAL');
      await ctx.service.approve(row.id, { expectedVersion: row.version }, ownerB);
      expect(row.status).toBe('sending');
    });

    it('owner 가 1명이면 광고를 만들 수도 요청할 수도 없다', async () => {
      expect(await code(setup({ owners: 1 }).service.create(ad(), ownerA))).toBe('CAMPAIGN_AD_NEEDS_TWO_OWNERS');
      expect(await code(setup({ owners: 2 }).service.create(ad(), ownerA))).toBe('resolved');
    });

    it('광고는 긴급 예외를 쓸 수 없다 — 저장도, 긴급 발송도 거절', async () => {
      const ctx = setup();
      expect(await code(ctx.service.create(ad({ urgentReason: '구장 침수' }), ownerA))).toBe('CAMPAIGN_AD_URGENT_NOT_ALLOWED');
      const row = await draft(ctx, ad(), ownerA);
      expect(await code(ctx.service.sendUrgent(row.id, { expectedVersion: 1 }, ownerA))).toBe('CAMPAIGN_AD_URGENT_NOT_ALLOWED');
      expect(ctx.outbox).toHaveLength(0);
    });

    it('밤에는 광고를 「바로」로 요청할 수 없고, 낮 시간 예약은 된다', async () => {
      const ctx = setup();
      jest.setSystemTime(kst('2026-12-19T22:10:00'));
      const now = await draft(ctx, ad(), ownerA);
      expect(await code(ctx.service.submit(now.id, { expectedVersion: 1 }, ownerA))).toBe('CAMPAIGN_AD_QUIET_HOURS');
      expect(now.status).toBe('draft');
      const later = await draft(ctx, ad({ requestedSendAt: kst('2026-12-20T10:00:00').toISOString() }), ownerA);
      await ctx.service.submit(later.id, { expectedVersion: 1 }, ownerA);
      expect(later).toMatchObject({ status: 'pending_approval', scheduledAt: kst('2026-12-20T10:00:00') });
    });

    it('법무가 틀을 확인하기 전에는 실발송 요청을 막고 내 기기 시험 발송만 된다', async () => {
      delete process.env.PUSH_AD_TEMPLATE_APPROVED;
      const ctx = setup();
      const row = await draft(ctx, ad({ body: '참가비 10% 할인돼요.' }), ownerA);
      expect(await code(ctx.service.submit(row.id, { expectedVersion: 1 }, ownerA))).toBe('CAMPAIGN_AD_TEMPLATE_UNAPPROVED');
      expect(row.status).toBe('draft');

      await ctx.service.testSend(row.id, ownerA);
      expect(ctx.webPush.sendToUser).toHaveBeenCalledWith(ownerA.userId, {
        title: '[시험] (광고) 팀밋 · 겨울 리그 얼리버드',
        body: '참가비 10% 할인돼요.\n수신거부: 내 정보 › 알림 설정',
        url: '/events',
      });
      expect(ctx.notifications).toHaveLength(0);
    });

    it.each([
      ['웹 구독', { errored: true }, {}],
      ['앱 기기', {}, { errored: true }],
    ])('시험 발송에서 %s 조회가 실패하면 보냈다고 하지 않고 오류로 알린다', async (_name, web, native) => {
      const ctx = setup();
      const row = await draft(ctx, ad(), ownerA);
      ctx.webPush.sendToUser.mockResolvedValueOnce({
        subscriptions: 0, delivered: 0, failed: 0, disabled: false, ...web, native: { devices: 0, delivered: 0, failed: 0, disabled: false, ...native },
      } as never);
      expect(await code(ctx.service.testSend(row.id, ownerA))).toBe('PUSH_TEST_SEND_LOOKUP_FAILED');
    });

    it('시험 발송은 감사 기록이 실패하면 푸시를 보내지 않는다', async () => {
      const ctx = setup();
      const row = await draft(ctx, ad(), ownerA);
      ctx.adminContext.logAdminAction.mockRejectedValueOnce(new Error('audit down'));
      await expect(ctx.service.testSend(row.id, ownerA)).rejects.toThrow('audit down');
      expect(ctx.webPush.sendToUser).not.toHaveBeenCalled();
    });

    it('광고 링크는 앱 안 이벤트 페이지만', async () => {
      const ctx = setup();
      expect(await code(ctx.service.create(ad({ deepLink: '/matches' }), ownerA))).toBe('CAMPAIGN_AD_LINK_NOT_EVENT_PAGE');
      expect(await code(ctx.service.create(ad({ deepLink: '/tournaments/campaigns/winter' }), ownerA))).toBe('resolved');
    });
  });

  describe('야간(D3, P22-night=a)', () => {
    it('밤에 요청한 일반 공지는 다음 9시 예정이고, 밤에 승인하면 9시로 예약된다', async () => {
      const ctx = setup();
      jest.setSystemTime(kst('2026-12-19T22:40:00'));
      const row = await draft(ctx, notice(), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      expect(row).toMatchObject({ status: 'pending_approval', scheduledAt: kst('2026-12-20T09:00:00'), nightDeferred: true });
      jest.setSystemTime(kst('2026-12-19T23:10:00'));
      await ctx.service.approve(row.id, { expectedVersion: row.version }, opsB);
      expect(row).toMatchObject({ status: 'scheduled', scheduledAt: kst('2026-12-20T09:00:00') });
      expect(ctx.outbox.find((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toMatchObject({ availableAt: kst('2026-12-20T09:00:00') });
    });

    it('9시가 지나 승인하면 묻고, 「지금 보내기」를 고르면 바로 나간다', async () => {
      const ctx = setup();
      jest.setSystemTime(kst('2026-12-19T22:40:00'));
      const row = await draft(ctx, notice(), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      jest.setSystemTime(kst('2026-12-20T10:30:00'));
      expect(await code(ctx.service.approve(row.id, { expectedVersion: row.version }, opsB))).toBe('CAMPAIGN_SEND_TIME_PASSED');
      expect(row.status).toBe('pending_approval');
      await ctx.service.approve(row.id, { expectedVersion: row.version, lateSend: 'now' }, opsB);
      expect(row.status).toBe('sending');
    });

    it('긴급 공지는 밤에 승인 없이 바로 나가고, 사유를 감사 로그에 남기고, 다른 owner·ops 에게 알린다', async () => {
      const ctx = setup();
      jest.setSystemTime(kst('2026-12-19T22:51:00'));
      const row = await draft(ctx, notice({ urgentReason: '내일 오전 경기 구장 침수로 취소' }), opsA);
      await ctx.service.sendUrgent(row.id, { expectedVersion: 1 }, opsA);
      expect(row.status).toBe('sending');
      expect(ctx.outbox.find((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toMatchObject({ availableAt: kst('2026-12-19T22:51:00') });
      expect(ctx.adminContext.logAdminAction).toHaveBeenCalledWith(opsA, expect.objectContaining({ action: 'push_campaign.urgent_send', reason: '내일 오전 경기 구장 침수로 취소' }), expect.anything());
      expect(ctx.notifications.map((row) => row.recipientUserId).sort()).toEqual([ownerA.userId, ownerB.userId, opsB.userId].sort());
    });

    it('긴급 1명 발송은 승인 요청 길로 못 보내고 send-urgent 로만 — 사유 기록과 다른 owner·ops 알림이 남는다', async () => {
      const ctx = setup();
      jest.setSystemTime(kst('2026-12-19T22:51:00'));
      const row = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT, urgentReason: '구장 침수' }), opsA);
      expect(await code(ctx.service.submit(row.id, { expectedVersion: 1 }, opsA))).toBe('CAMPAIGN_URGENT_SEND_REQUIRED');
      expect(row.status).toBe('draft');
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toHaveLength(0);

      await ctx.service.sendUrgent(row.id, { expectedVersion: 1 }, opsA);
      expect(row.status).toBe('sending');
      expect(ctx.adminContext.logAdminAction).toHaveBeenCalledWith(opsA, expect.objectContaining({ action: 'push_campaign.urgent_send', reason: '구장 침수' }), expect.anything());
      expect(ctx.notifications.map((n) => n.recipientUserId).sort()).toEqual([ownerA.userId, ownerB.userId, opsB.userId].sort());

      // 긴급이 아닌 1명 발송은 그대로 승인 없이 요청되고, 밤이면 다음 9시로 미룬다.
      const plain = await draft(ctx, notice({ target: 'user', targetUserId: OTHER_RECIPIENT }), opsA);
      await ctx.service.submit(plain.id, { expectedVersion: 1 }, opsA);
      expect(plain.status).toBe('scheduled');
    });

    it('승인을 거치는 긴급 공지는 밤에 승인되면 바로 나가고, 요청·승인 감사 기록에 사유가 남는다', async () => {
      const ctx = setup();
      jest.setSystemTime(kst('2026-12-19T22:51:00'));
      const row = await draft(ctx, notice({ urgentReason: '내일 오전 경기 구장 침수로 취소' }), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      await ctx.service.approve(row.id, { expectedVersion: row.version }, opsB);
      expect(row.status).toBe('sending');
      expect(ctx.adminContext.logAdminAction).toHaveBeenCalledWith(opsA, expect.objectContaining({
        action: 'push_campaign.submit', reason: '내일 오전 경기 구장 침수로 취소', afterJson: expect.objectContaining({ urgent: true }),
      }), expect.anything());
      expect(ctx.adminContext.logAdminAction).toHaveBeenCalledWith(opsB, expect.objectContaining({
        action: 'push_campaign.approve', reason: '내일 오전 경기 구장 침수로 취소', afterJson: expect.objectContaining({ urgent: true }),
      }), expect.anything());

      const plain = await draft(ctx, notice({ title: '주말 구장 점검 안내' }), opsA);
      await ctx.service.submit(plain.id, { expectedVersion: 1 }, opsA);
      await ctx.service.approve(plain.id, { expectedVersion: plain.version }, opsB);
      expect(plain.status).toBe('scheduled');
      expect(ctx.adminContext.logAdminAction).toHaveBeenCalledWith(opsB, expect.objectContaining({ action: 'push_campaign.approve', targetId: plain.id, reason: null }), expect.anything());
    });

    it('사유가 없으면 긴급으로 보낼 수 없다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice(), opsA);
      expect(await code(ctx.service.sendUrgent(row.id, { expectedVersion: 1 }, opsA))).toBe('CAMPAIGN_URGENT_REASON_REQUIRED');
      expect(row.status).toBe('draft');
    });
  });

  describe('취소', () => {
    it('화면이 본 판이 아니면 막는다 — 고쳐서 다시 승인된 새 예약을 옛 버튼이 취소하지 못한다', async () => {
      const ctx = setup();
      const at = kst('2026-12-19T18:00:00').toISOString();
      const row = await draft(ctx, notice({ requestedSendAt: at }), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      await ctx.service.approve(row.id, { expectedVersion: row.version }, opsB);
      const seen = row.version;
      await ctx.service.update(row.id, { ...notice({ title: '고친 제목', requestedSendAt: at }), expectedVersion: seen }, opsA);
      await ctx.service.submit(row.id, { expectedVersion: row.version }, opsA);
      await ctx.service.approve(row.id, { expectedVersion: row.version }, opsB);
      expect(row.status).toBe('scheduled');

      expect(await code(ctx.service.cancel(row.id, { expectedVersion: seen }, ownerA))).toBe('CAMPAIGN_VERSION_CONFLICT');
      expect(row.status).toBe('scheduled');
      await ctx.service.cancel(row.id, { expectedVersion: row.version }, ownerA);
      expect(row).toMatchObject({ status: 'cancelled', cancelledByAdminUserId: ownerA.id });
    });
  });

  describe('만료(Q-expiry=24h)', () => {
    it('요청하면 24시간 뒤 만료 일감을 남기고, 예약 시각이 더 이르면 그때로 잡는다', async () => {
      const ctx = setup();
      const plain = await draft(ctx, notice(), opsA);
      await ctx.service.submit(plain.id, { expectedVersion: 1 }, opsA);
      expect(plain.expiresAt).toEqual(kst('2026-12-20T14:00:00'));
      const early = await draft(ctx, notice({ requestedSendAt: kst('2026-12-19T16:00:00').toISOString() }), opsA);
      await ctx.service.submit(early.id, { expectedVersion: 1 }, opsA);
      expect(early.expiresAt).toEqual(kst('2026-12-19T16:00:00'));
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_EXPIRE_TYPE).map((event) => event.availableAt))
        .toEqual([kst('2026-12-20T14:00:00'), kst('2026-12-19T16:00:00')]);
    });

    it('만료 일감이 늦어도 만료 시각이 지난 승인 대기는 긴급 발송으로 우회할 수 없다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice({ urgentReason: '구장 침수' }), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      jest.setSystemTime(kst('2026-12-20T13:59:00'));
      expect(row.status).toBe('pending_approval');
      jest.setSystemTime(kst('2026-12-20T14:00:00'));
      expect(await code(ctx.service.sendUrgent(row.id, { expectedVersion: row.version }, opsA))).toBe('CAMPAIGN_EXPIRED');
      expect(row.status).toBe('expired');
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toHaveLength(0);
    });

    it('만료 전 승인 대기는 긴급 발송으로 바로 보낼 수 있다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice({ urgentReason: '구장 침수' }), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      jest.setSystemTime(kst('2026-12-20T13:59:00'));
      await ctx.service.sendUrgent(row.id, { expectedVersion: row.version }, opsA);
      expect(row.status).toBe('sending');
    });

    it('만료 뒤 승인하면 만료로 바꾸고 거절한다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice(), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      jest.setSystemTime(kst('2026-12-20T14:00:00'));
      expect(await code(ctx.service.approve(row.id, { expectedVersion: row.version }, opsB))).toBe('CAMPAIGN_EXPIRED');
      expect(row.status).toBe('expired');
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toHaveLength(0);
    });
  });

  describe('초안의 예상 인원', () => {
    it('저장할 때 센 인원(공지 알림을 끈 사람 제외)을 초안에 남기고, 1명 대상은 1명이다', async () => {
      const ctx = setup({ audience: 10, noticeOff: 3 });
      const bulk = await draft(ctx, notice(), opsA);
      const single = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT }), opsA);
      expect(bulk.estimatedRecipients).toBe(7);
      expect(single.estimatedRecipients).toBe(1);
    });

    it('고치면 승인 요청 때의 숫자가 아니라 고친 조건으로 다시 센다', async () => {
      const ctx = setup({ audience: 10, noticeOff: 3 });
      const row = await draft(ctx, notice(), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      expect(row.estimatedRecipients).toBe(7);

      ctx.prisma.v1User.count.mockImplementation(async ({ where }: { where: { AND?: unknown[] } }) => (where.AND?.length === 2 && 'notificationPreference' in (where.AND[1] as object) ? 1 : 40));
      await ctx.service.update(row.id, { ...notice({ gender: 'female' }), expectedVersion: row.version }, opsA);
      expect(row).toMatchObject({ status: 'draft', estimatedRecipients: 39 });
    });
  });

  describe('1명 발송(P22-single=a)', () => {
    it('승인 없이 바로 발송 일감을 남긴다', async () => {
      const ctx = setup();
      const row = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT }), opsA);
      await ctx.service.submit(row.id, { expectedVersion: 1 }, opsA);
      expect(row).toMatchObject({ status: 'sending', approvedByAdminUserId: null });
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toHaveLength(1);
    });

    it('같은 사람·같은 내용을 10분 안에 다시 보내면 첫 발송을 돌려주고, 다른 사람에게는 그대로 보낸다', async () => {
      const ctx = setup();
      const first = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT }), opsA);
      await ctx.service.submit(first.id, { expectedVersion: 1 }, opsA);
      jest.setSystemTime(kst('2026-12-19T14:09:00'));
      const again = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT }), opsB);
      expect(await ctx.service.submit(again.id, { expectedVersion: 1 }, opsB)).toEqual({ id: first.id, replayed: true });
      expect(again.status).toBe('cancelled');
      const other = await draft(ctx, notice({ target: 'user', targetUserId: OTHER_RECIPIENT }), opsB);
      await ctx.service.submit(other.id, { expectedVersion: 1 }, opsB);
      expect(other.status).toBe('sending');
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toHaveLength(2);
    });

    it('10분이 지나면 같은 내용도 다시 보낸다', async () => {
      const ctx = setup();
      const first = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT }), opsA);
      await ctx.service.submit(first.id, { expectedVersion: 1 }, opsA);
      jest.setSystemTime(kst('2026-12-19T14:10:01'));
      const again = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT }), opsA);
      await ctx.service.submit(again.id, { expectedVersion: 1 }, opsA);
      expect(again.status).toBe('sending');
    });

    it('긴급 발송도 같은 사람·같은 내용이 10분 안에 나갔으면 첫 발송을 돌려주고 새로 보내지 않는다', async () => {
      const ctx = setup();
      const first = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT }), opsA);
      await ctx.service.submit(first.id, { expectedVersion: 1 }, opsA);
      jest.setSystemTime(kst('2026-12-19T14:05:00'));
      const urgent = await draft(ctx, notice({ target: 'user', targetUserId: RECIPIENT, urgentReason: '구장 침수' }), opsB);
      expect(await ctx.service.sendUrgent(urgent.id, { expectedVersion: 1 }, opsB)).toEqual({ id: first.id, replayed: true });
      expect(urgent.status).toBe('cancelled');
      expect(ctx.outbox.filter((event) => event.type === PUSH_CAMPAIGN_DELIVER_TYPE)).toHaveLength(1);
      expect(ctx.notifications).toHaveLength(0);

      const other = await draft(ctx, notice({ target: 'user', targetUserId: OTHER_RECIPIENT, urgentReason: '구장 침수' }), opsB);
      await ctx.service.sendUrgent(other.id, { expectedVersion: 1 }, opsB);
      expect(other).toMatchObject({ status: 'sending', submittedAt: kst('2026-12-19T14:05:00') });
      // 긴급으로 나간 1명 발송도 뒤따르는 일반 요청의 중복 기준이 된다.
      const again = await draft(ctx, notice({ target: 'user', targetUserId: OTHER_RECIPIENT }), opsA);
      expect(await ctx.service.submit(again.id, { expectedVersion: 1 }, opsA)).toEqual({ id: other.id, replayed: true });
    });

    it('1명 대상에는 조건·광고를 붙일 수 없다', async () => {
      process.env.PUSH_AD_TEMPLATE_APPROVED = 'true';
      const ctx = setup();
      expect(await code(ctx.service.create(notice({ target: 'user', targetUserId: RECIPIENT, gender: 'female' }), opsA))).toBe('CAMPAIGN_SEGMENT_BULK_ONLY');
      expect(await code(ctx.service.create(ad({ target: 'user', targetUserId: RECIPIENT }), ownerA))).toBe('CAMPAIGN_AD_BULK_ONLY');
    });
  });
});
