import { randomUUID } from 'node:crypto';
import type { V1OnboardingStatus } from '@prisma/client';
import {
  DAILY_METRICS_ROLLUP_SCAN_TYPE,
  DailyMetricsRollupService,
  purgeExpiredDailyActivity,
  rollupDailyMetrics,
} from '../../src/jobs/daily-metrics/daily-metrics-rollup.service';
import { AdminContextService } from '../../src/common/admin-context.service';
import { V1GameOperationsWorkerService } from '../../src/jobs/v1-game-operations-worker.service';
import { AdminMetricsService } from '../../src/metrics/admin-metrics.service';
import { DailyActivityRecorder } from '../../src/metrics/daily-activity.recorder';
import { DAILY_METRIC_KEYS } from '../../src/metrics/daily-metrics';
import { PrismaService } from '../../src/prisma/prisma.service';

// 이 파일은 복제된 일회용 DB 에서 돈다. 창(window)이 지금과 겹치지 않게 지난 날짜를 "지금"으로 쓴다.
// 2026-03-10 12:00 KST — 집계 창은 2025-12-10 ~ 2026-03-09.
const NOW = new Date('2026-03-10T03:00:00.000Z');
const date = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('daily activity and admin metrics against PostgreSQL', () => {
  const prisma = new PrismaService();
  const run = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  let matchId: string;
  let sportId: string;

  async function member(key: string, createdAt: string, status: V1OnboardingStatus, options: { email?: string; profile?: boolean } = {}) {
    const user = await prisma.v1User.create({
      data: {
        email: options.email ?? `${key}-${run}@integration.test`,
        onboardingStatus: status,
        createdAt: new Date(createdAt),
        ...(options.profile === false ? {} : { profile: { create: { nickname: `${key}-${run}` } } }),
      },
    });
    ids[key] = user.id;
    return user.id;
  }

  async function metrics(): Promise<Record<string, number>> {
    const rows = await prisma.v1DailyMetric.findMany({ where: { date: { gte: date('2026-03-07'), lte: date('2026-03-09') } } });
    return Object.fromEntries(rows.map((row) => [`${row.date.toISOString().slice(0, 10)} ${row.key}`, row.value]));
  }

  beforeAll(async () => {
    await prisma.$connect();
    await member('host', '2025-01-01T00:00:00.000Z', 'completed');
    // 3/8 KST 에 계정을 만든 회원들
    await member('a', '2026-03-08T01:00:00.000Z', 'completed');
    await member('b', '2026-03-08T02:00:00.000Z', 'signup_done');
    await member('c', '2026-03-08T03:00:00.000Z', 'social_terms_required', { profile: false });
    await member('staff', '2026-03-08T04:00:00.000Z', 'completed');
    await member('qa', '2026-03-08T05:00:00.000Z', 'completed', { email: `qa-${run}@teameet.test` });
    // 3/9 00:01 KST
    await member('d', '2026-03-08T15:01:00.000Z', 'completed');
    await member('boss', '2025-01-01T00:00:00.000Z', 'completed');
    await prisma.v1AdminUser.createMany({
      data: [
        { userId: ids.staff, adminRole: 'support' },
        { userId: ids.boss, adminRole: 'owner' },
      ],
    });

    sportId = (await prisma.v1Sport.create({ data: { code: `metrics-${run}`, name: '풋살' } })).id;
    matchId = (await prisma.v1Match.create({
      data: { hostUserId: ids.host, sportId, title: `지표-${run}`, placeName: '시험 구장', maxParticipants: 10, startAt: new Date('2026-03-20T10:00:00.000Z') },
    })).id;
    await prisma.v1MatchApplication.createMany({
      data: [
        { matchId, applicantUserId: ids.a, createdAt: new Date('2026-03-08T14:55:00.000Z') }, // 3/8 23:55 KST
        { matchId, applicantUserId: ids.d, createdAt: new Date('2026-03-08T15:05:00.000Z') }, // 3/9 00:05 KST
        { matchId, applicantUserId: ids.staff, createdAt: new Date('2026-03-08T06:00:00.000Z') },
        { matchId, applicantUserId: ids.qa, createdAt: new Date('2026-03-08T06:00:00.000Z') },
      ],
    });
    await prisma.v1Notification.createMany({
      data: [
        { recipientUserId: ids.a, targetType: 'system', title: '읽음', createdAt: new Date('2026-03-08T03:00:00.000Z'), readAt: new Date('2026-03-08T04:00:00.000Z') },
        { recipientUserId: ids.a, targetType: 'system', title: '안 읽음', createdAt: new Date('2026-03-08T03:00:00.000Z') },
        { recipientUserId: ids.staff, targetType: 'system', title: '운영자', createdAt: new Date('2026-03-08T03:00:00.000Z') },
      ],
    });
  });

  afterEach(async () => {
    await prisma.$executeRaw`DELETE FROM v1_user_daily_activities`;
    await prisma.$executeRaw`DELETE FROM v1_daily_metrics`;
    await prisma.v1OutboxEvent.deleteMany({ where: { type: DAILY_METRICS_ROLLUP_SCAN_TYPE } });
  });

  afterAll(async () => {
    await prisma.v1Notification.deleteMany({ where: { recipientUserId: { in: Object.values(ids) } } });
    await prisma.v1MatchApplication.deleteMany({ where: { matchId } });
    await prisma.v1Match.deleteMany({ where: { id: matchId } });
    await prisma.v1Sport.deleteMany({ where: { id: sportId } });
    await prisma.v1AdminUser.deleteMany({ where: { userId: { in: Object.values(ids) } } });
    await prisma.v1User.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await prisma.$disconnect();
  });

  it('keeps one activity row per member and KST day across servers and repeat requests', async () => {
    const first = new DailyActivityRecorder(prisma);
    const second = new DailyActivityRecorder(prisma);
    await first.record(ids.a, new Date('2026-03-08T01:00:00.000Z'));
    await first.record(ids.a, new Date('2026-03-08T14:55:00.000Z')); // 23:55 KST, same day
    await second.record(ids.a, new Date('2026-03-08T10:00:00.000Z'));
    await second.record(ids.a, new Date('2026-03-08T15:05:00.000Z')); // 00:05 KST, next day

    const rows = await prisma.v1UserDailyActivity.findMany({ where: { userId: ids.a }, orderBy: { activityDate: 'asc' } });
    expect(rows.map((row) => row.activityDate.toISOString().slice(0, 10))).toEqual(['2026-03-08', '2026-03-09']);
  });

  it('rolls up active users, applications, notifications and the signup funnel without admins or QA accounts, and twice gives the same rows', async () => {
    await prisma.v1UserDailyActivity.createMany({
      data: [
        ...['a', 'b', 'staff', 'qa'].map((key) => ({ userId: ids[key], activityDate: date('2026-03-08') })),
        ...['a', 'd'].map((key) => ({ userId: ids[key], activityDate: date('2026-03-09') })),
      ],
    });

    await rollupDailyMetrics(prisma, NOW);
    const once = await metrics();
    const total = await prisma.v1DailyMetric.count();
    await rollupDailyMetrics(prisma, NOW);

    expect(await metrics()).toEqual(once);
    expect(await prisma.v1DailyMetric.count()).toBe(total);
    expect(once).toMatchObject({
      [`2026-03-08 ${DAILY_METRIC_KEYS.activeUsers}`]: 2,
      [`2026-03-09 ${DAILY_METRIC_KEYS.activeUsers}`]: 2,
      [`2026-03-08 ${DAILY_METRIC_KEYS.applicationsMatch}`]: 1,
      [`2026-03-09 ${DAILY_METRIC_KEYS.applicationsMatch}`]: 1,
      [`2026-03-07 ${DAILY_METRIC_KEYS.applicationsMatch}`]: 0,
      [`2026-03-08 ${DAILY_METRIC_KEYS.notificationsSent}`]: 2,
      [`2026-03-08 ${DAILY_METRIC_KEYS.notificationsRead}`]: 1,
      // a·b 가입 완료, 그중 a 만 온보딩 완료이자 신청. c 는 약관 단계에 멈춤.
      [`2026-03-08 ${DAILY_METRIC_KEYS.signupCompleted}`]: 2,
      [`2026-03-08 ${DAILY_METRIC_KEYS.onboardingCompleted}`]: 1,
      [`2026-03-08 ${DAILY_METRIC_KEYS.firstApplication}`]: 1,
      [`2026-03-09 ${DAILY_METRIC_KEYS.signupCompleted}`]: 1,
      [`2026-03-09 ${DAILY_METRIC_KEYS.firstApplication}`]: 1,
    });
    // 활동 기록이 처음 생긴 날 전은 "0명"이 아니라 값이 없다.
    expect(once).not.toHaveProperty(`2026-03-07 ${DAILY_METRIC_KEYS.activeUsers}`);
    // 창 밖(어제 다음 날)은 쓰지 않는다.
    expect(await prisma.v1DailyMetric.count({ where: { date: { gte: date('2026-03-10') } } })).toBe(0);
  });

  it('freezes active users of every expiring day (0 for a day with no rows) before deleting, and keeps an aggregate counted while complete', async () => {
    // 2026-06-10 12:00 KST → 보관 경계는 2026-03-12(이날부터 남긴다).
    const later = new Date('2026-06-10T03:00:00.000Z');
    await prisma.v1DailyMetric.create({ data: { date: date('2026-03-05'), key: DAILY_METRIC_KEYS.activeUsers, value: 5 } });
    await prisma.v1UserDailyActivity.createMany({
      data: [
        { userId: ids.a, activityDate: date('2026-03-05') },
        { userId: ids.a, activityDate: date('2026-03-11') },
        { userId: ids.staff, activityDate: date('2026-03-11') },
        { userId: ids.a, activityDate: date('2026-03-12') },
      ],
    });

    await expect(purgeExpiredDailyActivity(prisma, later)).resolves.toBe(3);

    const kept = await prisma.v1UserDailyActivity.findMany();
    expect(kept.map((row) => row.activityDate.toISOString().slice(0, 10))).toEqual(['2026-03-12']);
    const frozen = await prisma.v1DailyMetric.findMany({ where: { key: DAILY_METRIC_KEYS.activeUsers }, orderBy: { date: 'asc' } });
    // 기록 시작일(3/5)부터 경계 전날(3/11)까지 빠짐없이 — 기록이 없던 3/6~3/10 은 0명이다.
    expect(frozen.map((row) => [row.date.toISOString().slice(0, 10), row.value])).toEqual([
      ['2026-03-05', 5],
      ['2026-03-06', 0],
      ['2026-03-07', 0],
      ['2026-03-08', 0],
      ['2026-03-09', 0],
      ['2026-03-10', 0],
      ['2026-03-11', 1],
    ]);
  });

  it('keeps the 90-day comparison period current: a later read is recounted, a frozen active-user count is kept', async () => {
    // 2025-11-10 은 NOW 기준 120일 전 — days=90 의 직전 기간 안이고 활동 기록 보관(90일) 밖이다.
    const old = await prisma.v1Notification.create({
      data: { recipientUserId: ids.b, targetType: 'system', title: '직전 기간', createdAt: new Date('2025-11-10T03:00:00.000Z') },
    });
    await prisma.v1DailyMetric.create({ data: { date: date('2025-11-10'), key: DAILY_METRIC_KEYS.activeUsers, value: 7 } });
    await prisma.v1UserDailyActivity.create({ data: { userId: ids.a, activityDate: date('2026-03-09') } });
    const readOn = async () => (await prisma.v1DailyMetric.findUnique({
      where: { date_key: { date: date('2025-11-10'), key: DAILY_METRIC_KEYS.notificationsRead } },
    }))?.value;

    await rollupDailyMetrics(prisma, NOW);
    expect(await readOn()).toBe(0);
    await prisma.v1Notification.update({ where: { id: old.id }, data: { readAt: new Date('2026-03-01T00:00:00.000Z') } });
    await rollupDailyMetrics(prisma, NOW);

    expect(await readOn()).toBe(1);
    const frozen = await prisma.v1DailyMetric.findUnique({ where: { date_key: { date: date('2025-11-10'), key: DAILY_METRIC_KEYS.activeUsers } } });
    expect(frozen?.value).toBe(7);
    await prisma.v1Notification.delete({ where: { id: old.id } });
  });

  it('runs as a worker job inside the claim transaction and books the next 00:10 KST slot', async () => {
    await prisma.v1UserDailyActivity.create({ data: { userId: ids.a, activityDate: date('2026-03-09') } });
    const businessKey = `daily-metrics-spec:${run}`;
    await prisma.v1OutboxEvent.create({
      data: {
        businessKey, aggregateType: 'METRICS', aggregateId: 'daily-metrics-rollup', type: DAILY_METRICS_ROLLUP_SCAN_TYPE,
        payload: {}, availableAt: new Date(Date.now() - 1_000),
      },
    });
    const worker = new V1GameOperationsWorkerService(prisma);
    worker.registerHandler(DAILY_METRICS_ROLLUP_SCAN_TYPE, new DailyMetricsRollupService(prisma).scanHandler);

    await expect(worker.processOne()).resolves.toBe(true);

    const scans = await prisma.v1OutboxEvent.findMany({ where: { type: DAILY_METRICS_ROLLUP_SCAN_TYPE }, select: { businessKey: true, status: true, availableAt: true } });
    expect(scans.find((row) => row.businessKey === businessKey)?.status).toBe('COMPLETED');
    const next = scans.filter((row) => row.status === 'PENDING');
    expect(next).toHaveLength(1);
    expect(next[0].availableAt.getUTCHours() * 60 + next[0].availableAt.getUTCMinutes()).toBe(15 * 60 + 10);
    // 진짜 "지금" 기준으로 돌았으니 어제까지의 집계 행이 생겼다.
    expect(await prisma.v1DailyMetric.count({ where: { key: DAILY_METRIC_KEYS.applicationsMatch } })).toBeGreaterThan(0);
  });

  it('serves the aggregates to owner and refuses a support admin', async () => {
    await prisma.v1UserDailyActivity.create({ data: { userId: ids.a, activityDate: date('2026-03-09') } });
    await rollupDailyMetrics(prisma, NOW);
    const service = new AdminMetricsService(prisma, new AdminContextService(prisma));

    const result = await service.getMetrics(ids.boss, 7, NOW);
    expect(result.daily.map((day) => day.date)).toEqual([
      '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09',
    ]);
    expect(result.daily[6]).toMatchObject({ activeUsers: 1, applications: { match: 1 }, signup: { completed: 1, firstApplication: 1 } });
    expect(result.daily[5]).toMatchObject({ activeUsers: null, notifications: { sent: 2, read: 1 } });
    await expect(service.getMetrics(ids.staff, 7, NOW)).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
  });
});
