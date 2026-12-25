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
    v1AdminActionLog: { count: jest.fn(), createMany: jest.fn().mockResolvedValue({ count: 0 }) },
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

  it('masks the userId as a sha256 8-char hash and keeps only the last 6 chars of the endpoint suffix', async () => {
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

    const expectedHash = createHash('sha256').update('user-1').digest('hex').slice(0, 8);
    expect(result[0].userIdHash).toBe(expectedHash);
    expect(result[0].endpointSuffix).toBe('ghijkl');
    expect(result[0]).not.toHaveProperty('userId');
  });

  // ── SMS / 인증 실패 로그 ───────────────────────────────────────────────
  it('recentSmsFailures returns the stored masked tail as-is and never exposes a raw phone number', async () => {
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
      orderBy: { createdAt: 'desc' },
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

  it('monitoringSummary counts 24h error groups, unacked push/sms, and audit entries since KST midnight', async () => {
    prisma.v1ErrorLog.count.mockResolvedValue(4);
    prisma.v1WebPushFailureLog.count.mockResolvedValue(2);
    prisma.v1SmsEventLog.count.mockResolvedValue(5);
    prisma.v1AdminActionLog.count.mockResolvedValue(11);

    const result = await service.monitoringSummary();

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

    // 에러는 lastSeenAt 24시간 창 — occurredAt/createdAt 이 아니라 "마지막 활동" 기준이다.
    const errorWhere = prisma.v1ErrorLog.count.mock.calls[0][0].where;
    const errorCutoff = errorWhere.lastSeenAt.gte as Date;
    expect(Date.now() - errorCutoff.getTime()).toBeGreaterThanOrEqual(24 * 60 * 60_000 - 1_000);
    expect(Date.now() - errorCutoff.getTime()).toBeLessThanOrEqual(24 * 60 * 60_000 + 1_000);

    // 푸시·SMS 는 시간 창이 아니라 미확인 누적이다.
    expect(prisma.v1WebPushFailureLog.count).toHaveBeenCalledWith({ where: { acknowledgedAt: null } });
    expect(prisma.v1SmsEventLog.count).toHaveBeenCalledWith({ where: { acknowledgedAt: null } });

    // 감사 "오늘"은 KST 자정 — UTC 자정도, 최근 24시간도 아니다.
    const auditWhere = prisma.v1AdminActionLog.count.mock.calls[0][0].where;
    const auditCutoff = auditWhere.createdAt.gte as Date;
    const KST_OFFSET_MS = 9 * 60 * 60_000;
    expect((auditCutoff.getTime() + KST_OFFSET_MS) % 86_400_000).toBe(0);
    expect(auditCutoff.getTime()).toBeLessThanOrEqual(Date.now());
    expect(Date.now() - auditCutoff.getTime()).toBeLessThan(86_400_000);
  });

  describe('monitoringSummary loginAnomalies', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

    it('reports the 24h count and the latest anomaly as active while the last detection is under 30 minutes old', async () => {
      prisma.v1SecurityAnomaly.count.mockResolvedValue(2);
      prisma.v1SecurityAnomaly.findFirst.mockResolvedValue({
        startedAt: minutesAgo(50),
        lastDetectedAt: minutesAgo(12),
        failedCount: 128,
        accountCount: 91,
        ipCount: 37,
      });

      const { loginAnomalies } = await service.monitoringSummary();

      expect(loginAnomalies).toMatchObject({
        last24hCount: 2,
        latest: { failedCount: 128, accountCount: 91, ipCount: 37, active: true },
      });
      const countWhere = prisma.v1SecurityAnomaly.count.mock.calls[0][0].where;
      expect(countWhere.kind).toBe('login_spray');
      expect(Date.now() - (countWhere.startedAt.gte as Date).getTime()).toBeGreaterThanOrEqual(24 * 60 * 60_000 - 1_000);
      expect(prisma.v1SecurityAnomaly.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { lastDetectedAt: 'desc' } }),
      );
    });

    it('still shows an old latest anomaly but marks it inactive', async () => {
      prisma.v1SecurityAnomaly.count.mockResolvedValue(0);
      prisma.v1SecurityAnomaly.findFirst.mockResolvedValue({
        startedAt: minutesAgo(3 * 24 * 60),
        lastDetectedAt: minutesAgo(3 * 24 * 60 - 20),
        failedCount: 40,
        accountCount: 12,
        ipCount: 5,
      });

      const { loginAnomalies } = await service.monitoringSummary();

      expect(loginAnomalies).toMatchObject({ last24hCount: 0, latest: { failedCount: 40, active: false } });
    });
  });

  it('ackSmsFailures updates only the still-unacknowledged ids and writes a batched audit insert in one transaction', async () => {
    prisma.v1SmsEventLog.findMany.mockResolvedValue([{ id: 'sms-2' }, { id: 'sms-3' }]);

    await service.ackSmsFailures(['sms-1', 'sms-2', 'sms-3'], admin);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.v1SmsEventLog.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['sms-1', 'sms-2', 'sms-3'] }, acknowledgedAt: null },
      select: { id: true },
    });
    expect(prisma.v1SmsEventLog.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['sms-2', 'sms-3'] } },
      data: { acknowledgedAt: expect.any(Date) },
    });
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledWith({
      data: [
        { adminUserId: admin.id, action: 'sms_event_log.ack', targetType: 'sms_event_log', targetId: 'sms-2' },
        { adminUserId: admin.id, action: 'sms_event_log.ack', targetType: 'sms_event_log', targetId: 'sms-3' },
      ],
    });
  });

  it('ackSmsFailures does nothing when every id is already acknowledged', async () => {
    prisma.v1SmsEventLog.findMany.mockResolvedValue([]);

    await service.ackSmsFailures(['sms-1'], admin);

    expect(prisma.v1SmsEventLog.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.createMany).not.toHaveBeenCalled();
  });

  it('ack records acknowledgedAt/acknowledgedBy in one bulk update and batches audit logs via createMany inside one transaction', async () => {
    prisma.v1WebPushFailureLog.findMany.mockResolvedValue([{ id: 'fail-1' }, { id: 'fail-2' }]);

    await service.acknowledgeFailures(['fail-1', 'fail-2'], admin);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.v1WebPushFailureLog.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['fail-1', 'fail-2'] }, acknowledgedAt: null },
      select: { id: true },
    });
    expect(prisma.v1WebPushFailureLog.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['fail-1', 'fail-2'] } },
      data: expect.objectContaining({ acknowledgedBy: 'admin-user-1' }),
    });
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledWith({
      data: [
        { adminUserId: admin.id, action: 'web_push_failure_log.ack', targetType: 'web_push_failure_log', targetId: 'fail-1' },
        { adminUserId: admin.id, action: 'web_push_failure_log.ack', targetType: 'web_push_failure_log', targetId: 'fail-2' },
      ],
    });
  });

  it('only updates and logs the ids that were actually still unacknowledged, skipping the rest silently', async () => {
    // Caller asked to ack 3 ids, but only 'fail-2' is still unacknowledged
    // (fail-1 was already acked, fail-3 doesn't exist / belongs to someone else's batch).
    prisma.v1WebPushFailureLog.findMany.mockResolvedValue([{ id: 'fail-2' }]);

    await service.acknowledgeFailures(['fail-1', 'fail-2', 'fail-3'], admin);

    expect(prisma.v1WebPushFailureLog.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['fail-2'] } },
      data: expect.objectContaining({ acknowledgedBy: 'admin-user-1' }),
    });
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledWith({
      data: [
        { adminUserId: admin.id, action: 'web_push_failure_log.ack', targetType: 'web_push_failure_log', targetId: 'fail-2' },
      ],
    });
  });

  it('does nothing (no update, no audit log) when every id is already acknowledged', async () => {
    prisma.v1WebPushFailureLog.findMany.mockResolvedValue([]);

    await service.acknowledgeFailures(['fail-1'], admin);

    expect(prisma.v1WebPushFailureLog.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.createMany).not.toHaveBeenCalled();
  });

  it('propagates the error instead of swallowing it when an audit log write fails inside the transaction', async () => {
    // NOTE: this test only proves the service does not catch-and-swallow the error — the
    // $transaction mock below just re-throws whatever the callback throws, it does not
    // exercise real Prisma rollback/atomicity. Actual rollback behavior is Prisma's
    // responsibility and is covered by the real interactive-transaction contract, not
    // by this mock.
    prisma.v1WebPushFailureLog.findMany.mockResolvedValue([{ id: 'fail-1' }]);
    prisma.v1AdminActionLog.createMany.mockRejectedValueOnce(new Error('audit log write failed'));
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => Promise<unknown>) => {
      // Mirrors the shape of a real Prisma interactive transaction (a thrown error inside
      // the callback rejects the $transaction call), but this is still a mock: it does not
      // verify that any writes made before the throw were actually rolled back in a DB.
      return cb(prisma);
    });

    await expect(service.acknowledgeFailures(['fail-1'], admin)).rejects.toThrow('audit log write failed');
  });
});
