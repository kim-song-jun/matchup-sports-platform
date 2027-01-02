import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AdminOpsService } from './admin-ops.service';
import { createHash } from 'node:crypto';

const admin = { id: 'admin-row-1', userId: 'admin-user-1', adminRole: 'ops' as const, status: 'active' as const };

describe('AdminOpsService', () => {
  let service: AdminOpsService;
  const prisma = {
    v1WebPushFailureLog: { findMany: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
    v1SmsEventLog: { findMany: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
    v1ErrorLog: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn(), aggregate: jest.fn().mockResolvedValue({ _sum: { occurrenceCount: 17 } }), findFirst: jest.fn().mockResolvedValue(null) },
    v1AdminActionLog: { count: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'audit-1' }), createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    v1SecurityAnomaly: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    // $transaction executes the callback with a tx proxy delegating back to the
    // same mock model object so individual model-mock assertions still work.
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
    const moduleRef = await Test.createTestingModule({
      providers: [
        AdminOpsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(AdminOpsService);
  });

  it('masks the userId as a sha256 8-char hash, keeps only the last 6 chars of the endpoint suffix, and orders unacked rows first', async () => {
    prisma.v1WebPushFailureLog.findMany.mockResolvedValue([
      {
        id: 'fail-1',
        userId: 'user-1',
        endpointSuffix: 'abcdefghijkl',
        statusCode: 500,
        occurredAt: new Date('2026-07-19T00:00:00Z'),
        acknowledgedAt: null,
      },
    ]);

    const result = await service.recentPushFailures(20);

    expect(prisma.v1WebPushFailureLog.findMany).toHaveBeenCalledWith({
      orderBy: [{ acknowledgedAt: { sort: 'asc', nulls: 'first' } }, { occurredAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    const expectedHash = createHash('sha256').update('user-1').digest('hex').slice(0, 8);
    expect(result[0].userIdHash).toBe(expectedHash);
    expect(result[0].endpointSuffix).toBe('ghijkl');
    expect(result[0]).not.toHaveProperty('userId');

    await service.recentPushFailures(50, true);
    expect(prisma.v1WebPushFailureLog.findMany).toHaveBeenLastCalledWith({
      where: { acknowledgedAt: null },
      orderBy: [{ acknowledgedAt: { sort: 'asc', nulls: 'first' } }, { occurredAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
  });

  // ── SMS / 인증 실패 로그 ───────────────────────────────────────────────
  it('recentSmsFailures returns the stored masked tail as-is, never exposes a raw phone number, and orders unacked rows first', async () => {
    prisma.v1SmsEventLog.findMany.mockResolvedValue([
      {
        id: 'sms-1',
        eventType: 'SMS_SEND_FAILED',
        resultCode: '400',
        phoneMasked: '5678',
        provider: 'solapi',
        detail: 'Bad Request',
        createdAt: new Date('2026-07-25T00:00:00Z'),
        acknowledgedAt: null,
      },
    ]);

    const result = await service.recentSmsFailures(20);

    expect(prisma.v1SmsEventLog.findMany).toHaveBeenCalledWith({
      orderBy: [{ acknowledgedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    // 마스킹은 기록 시점(SmsEventLogService)에 끝나므로 조회는 저장값을 그대로 통과시킨다.
    expect(result[0].phoneMasked).toBe('5678');
    expect(result[0].eventType).toBe('SMS_SEND_FAILED');
    expect(result[0].provider).toBe('solapi');
  });

  it('opsSummary counts push and sms failures in the last 5 minutes', async () => {
    prisma.v1WebPushFailureLog.count.mockResolvedValue(3);
    prisma.v1SmsEventLog.count.mockResolvedValue(7);

    const result = await service.opsSummary();

    expect(result).toEqual({ pushFailures5m: 3, smsFailures5m: 7 });
    // 집계 기준은 발생 시각이며 5분 창을 넘어서는 안 된다.
    const smsWhere = prisma.v1SmsEventLog.count.mock.calls[0][0].where;
    const cutoff = smsWhere.createdAt.gte as Date;
    expect(Date.now() - cutoff.getTime()).toBeGreaterThanOrEqual(5 * 60_000 - 1_000);
    expect(Date.now() - cutoff.getTime()).toBeLessThanOrEqual(5 * 60_000 + 1_000);
  });

  it('monitoringSummary consolidates all signals and 5xx traffic into 2 parallel SQL queries with KST midnight cutoff', async () => {
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          errorsLast24h: 4,
          pushUnacked: 2,
          smsUnacked: 5,
          auditToday: 11,
          server5xxToday: 17,
          lastServerErrorAt: null,
          lastClientErrorAt: null,
          anomalyLast24hCount: 0,
          anomalyStartedAt: null,
          anomalyLastDetectedAt: null,
          anomalyFailedCount: null,
          anomalyAccountCount: null,
          anomalyIpCount: null,
        },
      ])
      .mockResolvedValueOnce([{ hours: [], routes: [], minutes: [] }]);

    const result = await service.monitoringSummary();

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      errorsLast24h: 4,
      server5xxToday: 17,
      recentServer5xx: Array.from({ length: 12 }, () => ({ start: expect.any(String), count: 0 })),
      server5xxTrend: Array.from({ length: 24 }, () => ({ hour: expect.any(String), count: 0 })),
      topServer5xxRoutes: [],
      lastServerErrorAt: null,
      lastClientErrorAt: null,
      pushUnacked: 2,
      smsUnacked: 5,
      auditToday: 11,
      loginAnomalies: { last24hCount: 0, latest: null },
    });

    // 감사·5xx "오늘"은 KST 자정 — 첫 번째 SQL 파라미터로 전달된 날짜 중 KST 자정(UTC+9 경계)이 포함된다.
    const KST_OFFSET_MS = 9 * 60 * 60_000;
    const summaryArgs = prisma.$queryRaw.mock.calls[0].slice(1) as unknown[];
    const dates = summaryArgs.filter((v): v is Date => v instanceof Date);
    expect(dates.some((d) => (d.getTime() + KST_OFFSET_MS) % 86_400_000 === 0 && Date.now() - d.getTime() < 86_400_000)).toBe(true);
    expect(dates.some((d) => Math.abs(Date.now() - d.getTime() - 24 * 60 * 60_000) < 2_000)).toBe(true);
  });

  describe('monitoringSummary loginAnomalies', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

    it('reports the 24h count and the latest anomaly as active while the last detection is under 30 minutes old', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            errorsLast24h: 0,
            pushUnacked: 0,
            smsUnacked: 0,
            auditToday: 0,
            server5xxToday: 0,
            lastServerErrorAt: null,
            lastClientErrorAt: null,
            anomalyLast24hCount: 2,
            anomalyStartedAt: minutesAgo(50),
            anomalyLastDetectedAt: minutesAgo(12),
            anomalyFailedCount: 128,
            anomalyAccountCount: 91,
            anomalyIpCount: 37,
          },
        ])
        .mockResolvedValueOnce([{ hours: [], routes: [], minutes: [] }]);

      const { loginAnomalies } = await service.monitoringSummary();

      expect(loginAnomalies).toMatchObject({
        last24hCount: 2,
        latest: { failedCount: 128, accountCount: 91, ipCount: 37, active: true },
      });
    });

    it('still shows an old latest anomaly but marks it inactive', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([
          {
            errorsLast24h: 0,
            pushUnacked: 0,
            smsUnacked: 0,
            auditToday: 0,
            server5xxToday: 0,
            lastServerErrorAt: null,
            lastClientErrorAt: null,
            anomalyLast24hCount: 0,
            anomalyStartedAt: minutesAgo(3 * 24 * 60),
            anomalyLastDetectedAt: minutesAgo(3 * 24 * 60 - 20),
            anomalyFailedCount: 40,
            anomalyAccountCount: 12,
            anomalyIpCount: 5,
          },
        ])
        .mockResolvedValueOnce([{ hours: [], routes: [], minutes: [] }]);

      const { loginAnomalies } = await service.monitoringSummary();

      expect(loginAnomalies).toMatchObject({ last24hCount: 0, latest: { failedCount: 40, active: false } });
    });
  });

  it('ackSmsFailures atomically updates still-unacknowledged ids via UPDATE ... RETURNING and writes batched audit logs in one transaction', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'sms-2' }, { id: 'sms-3' }]);

    await service.ackSmsFailures(['sms-1', 'sms-2', 'sms-3'], admin);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.v1SmsEventLog.findMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledWith({
      data: [
        { adminUserId: admin.id, action: 'sms_event_log.ack', targetType: 'sms_event_log', targetId: 'sms-2' },
        { adminUserId: admin.id, action: 'sms_event_log.ack', targetType: 'sms_event_log', targetId: 'sms-3' },
      ],
    });
  });

  it('ackSmsFailures does nothing when every id is already acknowledged', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]);

    await service.ackSmsFailures(['sms-1'], admin);

    expect(prisma.v1AdminActionLog.createMany).not.toHaveBeenCalled();
  });

  it('acknowledgeFailures atomically updates unacked ids via UPDATE ... RETURNING and batches audit logs in one transaction', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'fail-1' }, { id: 'fail-2' }]);

    await service.acknowledgeFailures(['fail-1', 'fail-2'], admin);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.v1WebPushFailureLog.findMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledWith({
      data: [
        { adminUserId: admin.id, action: 'web_push_failure_log.ack', targetType: 'web_push_failure_log', targetId: 'fail-1' },
        { adminUserId: admin.id, action: 'web_push_failure_log.ack', targetType: 'web_push_failure_log', targetId: 'fail-2' },
      ],
    });
  });

  it('only logs the ids returned by UPDATE ... RETURNING when some were already acknowledged', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'fail-2' }]);

    await service.acknowledgeFailures(['fail-1', 'fail-2', 'fail-3'], admin);

    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledWith({
      data: [
        { adminUserId: admin.id, action: 'web_push_failure_log.ack', targetType: 'web_push_failure_log', targetId: 'fail-2' },
      ],
    });
  });

  it('ackAllPushFailures and ackAllSmsFailures acknowledge all unacked rows in one updateMany and write a single summary audit row', async () => {
    prisma.v1WebPushFailureLog.updateMany.mockResolvedValueOnce({ count: 142 });
    prisma.v1SmsEventLog.updateMany.mockResolvedValueOnce({ count: 0 });

    const pushRes = await service.ackAllPushFailures(admin);
    expect(pushRes).toEqual({ acknowledgedCount: 142 });
    expect(prisma.v1WebPushFailureLog.updateMany).toHaveBeenCalledWith({
      where: { acknowledgedAt: null },
      data: { acknowledgedAt: expect.any(Date), acknowledgedBy: admin.userId },
    });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        adminUserId: admin.id,
        action: 'web_push_failure_log.ack_all',
        targetType: 'web_push_failure_log',
        targetId: 'all',
        afterJson: expect.objectContaining({ acknowledgedCount: 142 }),
      }),
    });

    const smsRes = await service.ackAllSmsFailures(admin);
    expect(smsRes).toEqual({ acknowledgedCount: 0 });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
  });

  it('does nothing (no audit log) when every id is already acknowledged', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]);

    await service.acknowledgeFailures(['fail-1'], admin);

    expect(prisma.v1AdminActionLog.createMany).not.toHaveBeenCalled();
  });

  it('propagates the error instead of swallowing it when an audit log write fails inside the transaction', async () => {
    // NOTE: this test only proves the service does not catch-and-swallow the error — the
    // $transaction mock below just re-throws whatever the callback throws, it does not
    // exercise real Prisma rollback/atomicity. Actual rollback behavior is Prisma's
    // responsibility and is covered by the real interactive-transaction contract, not
    // by this mock.
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'fail-1' }]);
    prisma.v1AdminActionLog.createMany.mockRejectedValueOnce(new Error('audit log write failed'));
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => Promise<unknown>) => {
      // Mirrors the shape of a real Prisma interactive transaction (a thrown error inside
      // the callback rejects the $transaction call), but this is still a mock: it does not
      // verify that any writes made before the throw were actually rolled back in a DB.
      return cb(prisma);
    });

    await expect(service.acknowledgeFailures(['fail-1'], admin)).rejects.toThrow('audit log write failed');
  });

  it('launcher runs 1 single SQL EXISTS query with KST day boundaries and maps tournaments & leagues accurately', async () => {
    const fixedNow = new Date('2026-12-20T15:30:00.000Z'); // KST 2026-12-21 00:30
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 't-today',
        title: '겨울 풋살컵',
        venue: '강남 구장',
        kind: 'regular_tournament',
        status: 'in_progress',
        startsAt: new Date('2026-12-21T01:00:00.000Z'),
        endsAt: new Date('2026-12-21T09:00:00.000Z'),
        hasTodayGame: true,
      },
      {
        id: 't-draft',
        title: '초안 대회',
        venue: null,
        kind: null,
        status: 'draft',
        startsAt: null,
        endsAt: null,
        hasTodayGame: false,
      },
      {
        id: 'l-active',
        title: '마포 주말 리그',
        venue: '무시되는 값',
        kind: 'regular_league',
        status: 'in_progress',
        startsAt: new Date('2026-09-30T00:00:00.000Z'),
        endsAt: new Date('2027-03-01T00:00:00.000Z'),
        hasTodayGame: true,
      },
      {
        id: 'l-hold',
        title: '보류 리그',
        venue: null,
        kind: 'regular_league',
        status: 'on_hold',
        startsAt: new Date('2026-11-01T00:00:00.000Z'),
        endsAt: new Date('2027-03-01T00:00:00.000Z'),
        hasTodayGame: false,
      },
    ]);

    const res = await service.launcher(fixedNow);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(res.todayKey).toBe('2026-12-21');
    expect(res.items).toEqual([
      {
        id: 't-today',
        kind: 'tournament',
        title: '겨울 풋살컵',
        venue: '강남 구장',
        status: 'in_progress',
        startsAt: '2026-12-21T01:00:00.000Z',
        endsAt: '2026-12-21T09:00:00.000Z',
        runnable: true,
        hasTodayGame: true,
      },
      {
        id: 't-draft',
        kind: 'tournament',
        title: '초안 대회',
        venue: null,
        status: 'draft',
        startsAt: null,
        endsAt: null,
        runnable: false,
        hasTodayGame: false,
      },
      {
        id: 'l-active',
        kind: 'league',
        title: '마포 주말 리그',
        venue: null,
        status: 'in_progress',
        state: 'active',
        startsAt: '2026-09-30T00:00:00.000Z',
        endsAt: '2027-03-01T00:00:00.000Z',
        runnable: true,
        hasTodayGame: true,
      },
      {
        id: 'l-hold',
        kind: 'league',
        title: '보류 리그',
        venue: null,
        status: 'on_hold',
        state: 'on_hold',
        startsAt: '2026-11-01T00:00:00.000Z',
        endsAt: '2027-03-01T00:00:00.000Z',
        runnable: false,
        hasTodayGame: false,
      },
    ]);
  });
});
