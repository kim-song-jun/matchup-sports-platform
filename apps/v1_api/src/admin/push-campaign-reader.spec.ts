import type { V1ActiveAdmin } from '../common/admin-context.service';
import { PushCampaignReader } from './push-campaign-reader';

const viewer: V1ActiveAdmin = { id: 'admin-1', userId: 'user-admin', adminRole: 'ops', status: 'active' };
const NOW = new Date('2026-12-19T03:00:00.000Z');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RECIPIENT = '11111111-1111-4111-8111-111111111111';

const row = (patch: Record<string, unknown> = {}) => ({
  id: '22222222-2222-4222-8222-222222222222', status: 'draft', version: 1, title: '안내', isAdvertisement: false, urgentReason: null,
  target: 'broadcast', targetUserId: null, competitionId: null, gender: null, sportIds: [], regionIds: [], lastLoginRule: null, lastLoginDays: null,
  joinedFrom: null, joinedTo: null, requestedSendAt: null, scheduledAt: null, nightDeferred: false, estimatedRecipients: null,
  createdByAdminUser: null, approvedByAdminUser: null, rejectedByAdminUser: null, cancelledByAdminUser: null,
  createdAt: NOW, submittedAt: null, expiresAt: null, sentAt: null, recipientCount: 0, sendStartedAt: null,
  body: null, deepLink: null, rejectedAt: null, rejectionReason: null, cancelledAt: null, approvedAt: null,
  skippedCount: 0, webSubscriptions: 0, webDelivered: 0, webFailed: 0, nativeDevices: 0, nativeDelivered: 0, nativeFailed: 0,
  ...patch,
});

function setup() {
  const prisma = {
    v1PushCampaign: { findMany: jest.fn(), findUnique: jest.fn(), groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    v1User: { findMany: jest.fn().mockResolvedValue([]) },
    v1Notification: { groupBy: jest.fn().mockResolvedValue([]) },
    v1AdminActionLog: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const history = { countSince: jest.fn().mockResolvedValue(0), list: jest.fn() };
  return { prisma, history, reader: new PushCampaignReader(prisma as never) };
}

describe('PushCampaignReader', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval'] });
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  describe('발송됨 칸의 숫자', () => {
    it('최근 7일 숫자는 캠페인 발송과 옛 방식 발송을 같은 시작 시각으로 센다 — 목록이 두 출처를 함께 보여 주기 때문이다', async () => {
      const ctx = setup();
      ctx.prisma.v1PushCampaign.count.mockResolvedValue(2);
      ctx.history.countSince.mockResolvedValue(3);

      expect((await ctx.reader.summary(viewer, ctx.history as never)).sentLast7Days).toBe(5);

      const since = new Date(NOW.getTime() - WEEK_MS);
      expect(ctx.prisma.v1PushCampaign.count).toHaveBeenCalledWith({ where: { status: 'sent', sentAt: { gte: since } } });
      expect(ctx.history.countSince).toHaveBeenCalledWith(since);
    });
  });

  describe('최고운영자의 본인 발송 승인', () => {
    const owner: V1ActiveAdmin = { ...viewer, adminRole: 'owner' };
    const own = (patch: Record<string, unknown> = {}) => row({
      status: 'pending_approval',
      createdByAdminUserId: viewer.id,
      createdByAdminUser: { id: viewer.id, adminRole: 'owner', user: { profile: null } },
      ...patch,
    });

    it.each([
      ['owner 의 일반 발송', owner, false, true],
      ['owner 의 광고 발송', owner, true, false],
      ['ops 의 일반 발송', viewer, false, false],
    ])('%s: 승인 버튼은 규칙대로, 반려는 본인에게 없다', async (_name, who, isAdvertisement, canApprove) => {
      const ctx = setup();
      ctx.prisma.v1PushCampaign.findUnique.mockResolvedValue(own({ isAdvertisement }));
      expect((await ctx.reader.detail(own().id, who)).viewer).toMatchObject({ canApprove, canReject: false });
    });

    it('owner 의 「내가 승인할 것」 수에는 자기가 만든 일반 발송도 든다', async () => {
      const ctx = setup();
      await ctx.reader.summary(owner, ctx.history as never);
      expect(ctx.prisma.v1PushCampaign.count).toHaveBeenCalledWith({
        where: { status: 'pending_approval', OR: [{ createdByAdminUserId: { not: owner.id } }, { isAdvertisement: false }] },
      });
    });
  });

  describe('1명 대상 발송의 받는 회원', () => {
    const profileSelect = { id: true, profile: { select: { nickname: true, displayName: true } } };

    it('목록과 상세가 회원 이름(닉네임, 없으면 표시 이름)을 싣고, 이메일·전화번호는 읽지도 않는다', async () => {
      const ctx = setup();
      const single = row({ id: '33333333-3333-4333-8333-333333333333', target: 'user', targetUserId: RECIPIENT });
      ctx.prisma.v1PushCampaign.findMany.mockResolvedValue([single, row()]);
      ctx.prisma.v1PushCampaign.findUnique.mockResolvedValue(single);
      ctx.prisma.v1User.findMany.mockResolvedValue([{ id: RECIPIENT, profile: { nickname: '민수', displayName: '김민수' } }]);

      const listed = await ctx.reader.list({ status: 'draft' } as never, viewer, ctx.history as never);
      expect(listed.items).toEqual([
        expect.objectContaining({ target: 'user', targetUserId: RECIPIENT, targetUserName: '민수' }),
        expect.objectContaining({ target: 'broadcast', targetUserId: null, targetUserName: null }),
      ]);
      expect((await ctx.reader.detail(single.id, viewer)).targetUserName).toBe('민수');
      expect(ctx.prisma.v1User.findMany).toHaveBeenCalledWith({ where: { id: { in: [RECIPIENT] } }, select: profileSelect });
    });

    it('닉네임이 없으면 표시 이름을, 둘 다 없으면 null 을 준다', async () => {
      const ctx = setup();
      ctx.prisma.v1PushCampaign.findMany.mockResolvedValue([row({ target: 'user', targetUserId: RECIPIENT })]);
      ctx.prisma.v1User.findMany.mockResolvedValue([{ id: RECIPIENT, profile: { nickname: '', displayName: '김민수' } }]);
      expect((await ctx.reader.list({ status: 'draft' } as never, viewer, ctx.history as never)).items[0]).toMatchObject({ targetUserName: '김민수' });

      ctx.prisma.v1User.findMany.mockResolvedValue([{ id: RECIPIENT, profile: null }]);
      expect((await ctx.reader.list({ status: 'draft' } as never, viewer, ctx.history as never)).items[0]).toMatchObject({ targetUserName: null });
    });

    it('받는 회원이 없는 목록은 회원을 조회하지 않는다', async () => {
      const ctx = setup();
      ctx.prisma.v1PushCampaign.findMany.mockResolvedValue([row()]);
      await ctx.reader.list({ status: 'draft' } as never, viewer, ctx.history as never);
      expect(ctx.prisma.v1User.findMany).not.toHaveBeenCalled();
    });
  });
});
