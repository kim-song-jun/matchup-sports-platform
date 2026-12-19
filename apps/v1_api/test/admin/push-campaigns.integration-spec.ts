import { randomUUID } from 'node:crypto';
import { buildPushAudienceWhere, type PushAudienceInput } from '../../src/admin/admin-push-audience';
import { AdminPushHistoryService } from '../../src/admin/admin-push-history.service';
import { PUSH_CAMPAIGN_DELIVER_TYPE, PushCampaignDeliveryService } from '../../src/admin/push-campaign-delivery';
import { PushCampaignReader } from '../../src/admin/push-campaign-reader';
import type { GameOperationClaim } from '../../src/jobs/v1-game-operations-worker.service';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * 발송 캠페인의 대상 조건과 청크 발송을 실제 DB 로 본다. 조건은 중첩 relation 필터(종목·지역 트리·동의)이고,
 * 발송의 중복 방지는 알림 업무 키의 유일 제약과 캠페인 행의 판 번호·청크 비교(CAS)에 기대므로 mock 으로는 증명되지 않는다.
 */
describe('push campaigns (real DB)', () => {
  const prisma = new PrismaService();
  const run = randomUUID().slice(0, 8);
  const now = new Date('2026-12-19T05:00:00.000Z'); // 14:00 KST
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const id = () => randomUUID();
  const users = {
    soccer: id(), running: id(), seoul: id(), gangnam: id(), busan: id(),
    away31: id(), away29: id(), neverLoggedIn: id(), joined29: id(), joined31: id(),
    adYes: id(), adFlagOnly: id(), adNo: id(), adNoPreference: id(), noticeOff: id(),
  };
  const sports = { soccer: id(), running: id() };
  const regions = { seoul: id(), gangnam: id(), busan: id(), bulk: id() };
  const bulkUsers = Array.from({ length: 150 }, () => id());
  const adminUserId = id();
  const adminId = id();
  const campaignIds: string[] = [];
  const mine = [...Object.values(users), ...bulkUsers, adminUserId];
  const nameOf = (userId: string) => Object.entries(users).find(([, value]) => value === userId)?.[0] ?? userId;

  async function recipients(input: PushAudienceInput, among: Array<keyof typeof users>): Promise<string[]> {
    const rows = await prisma.v1User.findMany({
      where: { AND: [buildPushAudienceWhere({ now, ...input }), { id: { in: among.map((key) => users[key]) } }] },
      select: { id: true },
    });
    return rows.map((row) => nameOf(row.id)).sort();
  }

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for this integration verification');
    await prisma.$connect();
    await prisma.v1Sport.createMany({ data: [
      { id: sports.soccer, code: `pc_soccer_${run}`, name: `campaign soccer ${run}` },
      { id: sports.running, code: `pc_running_${run}`, name: `campaign running ${run}` },
    ] });
    await prisma.v1Region.create({ data: { id: regions.seoul, code: `PC_SEOUL_${run}`, name: `서울 ${run}`, level: 1 } });
    await prisma.v1Region.createMany({ data: [
      { id: regions.gangnam, parentId: regions.seoul, code: `PC_GANGNAM_${run}`, name: `강남구 ${run}`, level: 2 },
      { id: regions.busan, code: `PC_BUSAN_${run}`, name: `부산 ${run}`, level: 1 },
      { id: regions.bulk, code: `PC_BULK_${run}`, name: `대량 ${run}`, level: 1 },
    ] });
    const base = (userId: string) => ({ id: userId, accountStatus: 'active' as const, onboardingStatus: 'completed' as const, createdAt: daysAgo(400) });
    await prisma.v1User.createMany({ data: [
      ...Object.values(users).map(base),
      ...bulkUsers.map(base),
      { ...base(adminUserId), accountStatus: 'active' as const },
    ] });
    await prisma.v1User.update({ where: { id: users.away31 }, data: { lastLoginAt: daysAgo(31) } });
    await prisma.v1User.update({ where: { id: users.away29 }, data: { lastLoginAt: daysAgo(29) } });
    await prisma.v1User.update({ where: { id: users.joined29 }, data: { createdAt: daysAgo(29) } });
    await prisma.v1User.update({ where: { id: users.joined31 }, data: { createdAt: daysAgo(31) } });
    await prisma.v1UserSportPreference.createMany({ data: [
      { userId: users.soccer, sportId: sports.soccer },
      { userId: users.running, sportId: sports.running },
    ] });
    await prisma.v1UserRegion.createMany({ data: [
      { userId: users.seoul, regionId: regions.seoul },
      { userId: users.gangnam, regionId: regions.gangnam },
      { userId: users.busan, regionId: regions.busan },
      ...bulkUsers.map((userId) => ({ userId, regionId: regions.bulk })),
    ] });
    await prisma.v1NotificationPreference.createMany({ data: [
      { userId: users.adYes, marketingEnabled: true, marketingConsentedAt: daysAgo(10) },
      { userId: users.adFlagOnly, marketingEnabled: true },
      { userId: users.adNo, marketingEnabled: false },
      { userId: users.noticeOff, noticeEnabled: false, marketingEnabled: true, marketingConsentedAt: daysAgo(10) },
      { userId: bulkUsers[7], noticeEnabled: false },
    ] });
    await prisma.v1AdminUser.create({ data: { id: adminId, userId: adminUserId, adminRole: 'ops' } });
  });

  afterAll(async () => {
    try {
      await prisma.v1Notification.deleteMany({ where: { recipientUserId: { in: mine } } });
      await prisma.v1OutboxEvent.deleteMany({ where: { aggregateId: { in: campaignIds } } });
      await prisma.v1StatusChangeLog.deleteMany({ where: { targetId: { in: campaignIds } } });
      await prisma.v1PushCampaign.deleteMany({ where: { id: { in: campaignIds } } });
      await prisma.v1AdminActionLog.deleteMany({ where: { adminUserId: adminId } });
      await prisma.v1AdminUser.deleteMany({ where: { id: adminId } });
      await prisma.v1NotificationPreference.deleteMany({ where: { userId: { in: mine } } });
      await prisma.v1UserRegion.deleteMany({ where: { userId: { in: mine } } });
      await prisma.v1UserSportPreference.deleteMany({ where: { userId: { in: mine } } });
      await prisma.v1UserProfile.deleteMany({ where: { userId: { in: mine } } });
      await prisma.v1User.deleteMany({ where: { id: { in: mine } } });
      await prisma.v1Region.deleteMany({ where: { id: { in: [regions.gangnam, regions.busan, regions.bulk] } } });
      await prisma.v1Region.deleteMany({ where: { id: regions.seoul } });
      await prisma.v1Sport.deleteMany({ where: { id: { in: Object.values(sports) } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  describe('대상 조건 — 고른 쪽만 남고 고르지 않은 쪽은 빠진다', () => {
    it('종목', async () => {
      expect(await recipients({ target: 'broadcast', segments: { sportIds: [sports.soccer] } }, ['soccer', 'running', 'seoul'])).toEqual(['soccer']);
      expect(await recipients({ target: 'broadcast', segments: { sportIds: [sports.soccer, sports.running] } }, ['soccer', 'running', 'seoul'])).toEqual(['running', 'soccer']);
    });

    it('지역은 바로 아래 지역까지 — 서울을 고르면 강남구도, 부산은 아니다', async () => {
      expect(await recipients({ target: 'broadcast', segments: { regionIds: [regions.seoul] } }, ['seoul', 'gangnam', 'busan', 'soccer'])).toEqual(['gangnam', 'seoul']);
      expect(await recipients({ target: 'broadcast', segments: { regionIds: [regions.gangnam] } }, ['seoul', 'gangnam', 'busan'])).toEqual(['gangnam']);
    });

    it('마지막 로그인 — 30일 넘게 안 들어온 사람(기록 없음 포함) / 30일 안에 들어온 사람', async () => {
      const among: Array<keyof typeof users> = ['away31', 'away29', 'neverLoggedIn'];
      expect(await recipients({ target: 'broadcast', segments: { lastLogin: { rule: 'inactive_over', days: 30 } } }, among)).toEqual(['away31', 'neverLoggedIn']);
      expect(await recipients({ target: 'broadcast', segments: { lastLogin: { rule: 'active_within', days: 30 } } }, among)).toEqual(['away29']);
    });

    it('가입 시기', async () => {
      const among: Array<keyof typeof users> = ['joined29', 'joined31', 'soccer'];
      expect(await recipients({ target: 'broadcast', segments: { joinedFrom: daysAgo(30) } }, among)).toEqual(['joined29']);
      expect(await recipients({ target: 'broadcast', segments: { joinedFrom: daysAgo(60), joinedTo: daysAgo(30) } }, among)).toEqual(['joined31']);
    });

    it('광고성이면 동의 기록이 있는 광고 수신 동의자만 — 기록 없는 켜짐·미동의·설정 없음은 빠진다', async () => {
      const among: Array<keyof typeof users> = ['adYes', 'adFlagOnly', 'adNo', 'adNoPreference'];
      expect(await recipients({ target: 'broadcast', advertisement: true }, among)).toEqual(['adYes']);
      expect(await recipients({ target: 'broadcast' }, among)).toEqual(['adFlagOnly', 'adNo', 'adNoPreference', 'adYes']);
    });
  });

  describe('보드 읽기', () => {
    const viewer = { id: adminId, userId: adminUserId, adminRole: 'ops' as const, status: 'active' as const };
    const history = new AdminPushHistoryService(prisma);
    const reader = new PushCampaignReader(prisma);

    it('발송됨 최근 7일 숫자는 캠페인 발송과 옛 방식 발송을 함께 세고, 7일보다 오래된 것은 세지 않는다', async () => {
      const before = (await reader.summary(viewer, history)).sentLast7Days;
      const sent = await prisma.v1PushCampaign.create({ data: {
        status: 'sent', title: `최근 캠페인 ${run}`, target: 'broadcast', createdByAdminUserId: adminId, sendStartedAt: new Date(), sentAt: new Date(),
      } });
      campaignIds.push(sent.id);
      const legacy = (createdAt: Date) => prisma.v1AdminActionLog.create({ data: {
        adminUserId: adminId, action: 'push.manual_send', targetType: 'push', targetId: 'broadcast', createdAt,
        afterJson: { title: `옛 방식 ${run}`, target: 'broadcast', sent: 1, skipped: 0, failed: 0 },
      } });
      await legacy(new Date());
      await legacy(new Date(Date.now() - 30 * 86_400_000));

      expect((await reader.summary(viewer, history)).sentLast7Days - before).toBe(2);
    });

    it('1명 대상 발송은 목록과 상세에 받는 회원의 닉네임을 싣는다', async () => {
      await prisma.v1UserProfile.create({ data: { userId: users.soccer, nickname: `민수 ${run}` } });
      const single = await prisma.v1PushCampaign.create({ data: {
        status: 'draft', title: `1명 초안 ${run}`, target: 'user', targetUserId: users.soccer, estimatedRecipients: 1, createdByAdminUserId: adminId,
      } });
      campaignIds.push(single.id);

      const listed = await reader.list({ status: 'draft', limit: 50 }, viewer, history);
      expect(listed.items).toContainEqual(expect.objectContaining({ id: single.id, targetUserName: `민수 ${run}` }));
      expect(await reader.detail(single.id, viewer)).toMatchObject({ targetUserName: `민수 ${run}`, estimatedRecipients: 1 });
    });
  });

  describe('청크 발송', () => {
    const webPush = { sendToUser: jest.fn().mockResolvedValue({ subscriptions: 0, delivered: 0, failed: 0, disabled: false, native: { devices: 0, delivered: 0, failed: 0, disabled: false } }) };
    const service = new PushCampaignDeliveryService(prisma, webPush as never, {}, () => now);
    const claim = (campaignId: string, chunk: number): GameOperationClaim => ({
      id: id(), businessKey: `t:${chunk}`, aggregateType: 'V1_PUSH_CAMPAIGN', aggregateId: campaignId, revisionId: null, type: PUSH_CAMPAIGN_DELIVER_TYPE,
      payload: { campaignId, version: 1, chunk }, attempts: 1, retryGeneration: 0, version: 0, leaseOwner: 'w', leaseUntil: now, afterCommit: [],
    });
    async function deliver(campaignId: string, chunk: number, failBeforeCommit = false) {
      const job = claim(campaignId, chunk);
      await prisma.$transaction(async (tx) => {
        await service.deliverHandler(job, tx);
        if (failBeforeCommit) throw new Error('worker died before commit');
      });
      for (const effect of job.afterCommit ?? []) await effect();
    }

    it('커밋 전에 죽은 청크는 통째로 다시 하고, 이미 끝난 청크 일감이 다시 와도 한 사람에게 한 번만 간다', async () => {
      const campaign = await prisma.v1PushCampaign.create({ data: {
        status: 'sending', title: `청크 시험 ${run}`, target: 'broadcast', regionIds: [regions.bulk], createdByAdminUserId: adminId, sendStartedAt: now,
      } });
      campaignIds.push(campaign.id);

      await expect(deliver(campaign.id, 0, true)).rejects.toThrow('worker died before commit');
      expect(await prisma.v1Notification.count({ where: { pushCampaignId: campaign.id } })).toBe(0);

      await deliver(campaign.id, 0);
      await deliver(campaign.id, 0);
      await deliver(campaign.id, 1);
      await deliver(campaign.id, 1);

      const rows = await prisma.v1Notification.findMany({ where: { pushCampaignId: campaign.id }, select: { recipientUserId: true } });
      expect(rows).toHaveLength(149);
      expect(new Set(rows.map((row) => row.recipientUserId)).size).toBe(149);
      expect(rows.some((row) => row.recipientUserId === bulkUsers[7])).toBe(false);
      expect(webPush.sendToUser).toHaveBeenCalledTimes(149);
      expect(await prisma.v1PushCampaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({
        status: 'sent', recipientCount: 149, skippedCount: 1, deliveryChunk: 2,
      });
      expect(await prisma.v1OutboxEvent.count({ where: { aggregateId: campaign.id, type: PUSH_CAMPAIGN_DELIVER_TYPE } })).toBe(1);

      // 결과 집계: 푸시 열람(pushOpenedAt)과 알림함 읽음(readAt)을 따로 센다. 다른 캠페인·캠페인 밖 알림은 세지 않는다.
      const [pushOpened, readOnly1, readOnly2] = rows.slice(0, 3).map((row) => row.recipientUserId);
      const at = new Date(now.getTime() + 60_000);
      await prisma.v1Notification.updateMany({ where: { pushCampaignId: campaign.id, recipientUserId: pushOpened }, data: { pushOpenedAt: at, readAt: at } });
      await prisma.v1Notification.updateMany({ where: { pushCampaignId: campaign.id, recipientUserId: { in: [readOnly1, readOnly2] } }, data: { readAt: at } });
      const other = await prisma.v1PushCampaign.create({ data: {
        status: 'sent', title: `다른 캠페인 ${run}`, target: 'broadcast', createdByAdminUserId: adminId, sendStartedAt: now, sentAt: now,
      } });
      campaignIds.push(other.id);
      await prisma.v1Notification.create({ data: {
        recipientUserId: bulkUsers[0], targetType: 'notice', title: 'x', pushCampaignId: other.id, businessKey: `other-${run}`, pushOpenedAt: at, readAt: at,
      } });
      const reader = new PushCampaignReader(prisma);
      const viewer = { id: adminId, userId: adminUserId, adminRole: 'ops' as const, status: 'active' as const };
      expect((await reader.detail(campaign.id, viewer)).results).toMatchObject({ recipients: 149, opened: 1, read: 3 });
      expect((await reader.detail(other.id, viewer)).results).toMatchObject({ opened: 1, read: 1 });
    });
  });
});
