import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { V1ActiveAdmin } from '../common/admin-context.service';
import { LOGIN_SECURITY_POLICY, LOGIN_SPRAY_ANOMALY_KIND } from '../auth/login-security/login-security.policy';

export interface PushFailureSummary {
  id: string;
  userIdHash: string;
  endpointSuffix: string;
  statusCode: number | null;
  occurredAt: Date;
  acknowledgedAt: Date | null;
}

/**
 * SMS/인증 실패 요약. 저장 시점에 이미 번호 끝 4자리(phoneMasked)로만 적재되므로
 * 푸시 실패(userIdHash 해싱)와 달리 조회 시점의 추가 마스킹이 필요 없다.
 */
export interface SmsFailureSummary {
  id: string;
  eventType: string;
  resultCode: string | null;
  phoneMasked: string;
  provider: string | null;
  detail: string | null;
  createdAt: Date;
  acknowledgedAt: Date | null;
}

/** 운영 대시보드 KPI — 최근 5분 실패 건수. */
export interface AdminOpsSummary {
  pushFailures5m: number;
  smsFailures5m: number;
}

/**
 * 모니터링 허브 상단 신호 스트립 — "지금 사람이 봐야 할 것"의 개수 4종.
 * 에러는 ack 개념이 없어 최근 24시간 활동(lastSeenAt 기준, 접힌 그룹 행 수)을,
 * 푸시·SMS 는 미확인(acknowledgedAt null) 누적을, 감사는 오늘 발생량을 센다.
 */
export interface AdminMonitoringSummary {
  errorsLast24h: number;
  server5xxToday: number;
  recentServer5xx: { start: string; count: number }[];
  server5xxTrend: { hour: string; count: number }[];
  topServer5xxRoutes: { route: string | null; count: number }[];
  lastServerErrorAt: string | null;
  lastClientErrorAt: string | null;
  pushUnacked: number;
  smsUnacked: number;
  auditToday: number;
  loginAnomalies: AdminLoginAnomaliesSignal;
}

/**
 * "로그인 이상" 신호 — 로그인 실패 급증(password spray)으로 열린 이상 기록. `last24hCount` 는 최근 24시간에 시작된
 * 이상 기록 수, `latest` 는 시점과 무관하게 가장 최근에 감지된 1건(없으면 null)이다. `active` 는 마지막 감지 후
 * 30분 안이라 지금 모든 이메일 로그인이 추가 인증을 요구하는 중이라는 뜻이다.
 */
export interface AdminLoginAnomaliesSignal {
  last24hCount: number;
  latest: {
    startedAt: Date;
    lastDetectedAt: Date;
    failedCount: number;
    accountCount: number;
    ipCount: number;
    active: boolean;
  } | null;
}

@Injectable()
export class AdminOpsService {
  constructor(private readonly prisma: PrismaService) {}

  async recentPushFailures(limit: number): Promise<PushFailureSummary[]> {
    const failures = await this.prisma.v1WebPushFailureLog.findMany({
      orderBy: { occurredAt: 'desc' },
      take: limit,
    });

    return failures.map((failure) => ({
      id: failure.id,
      userIdHash: createHash('sha256').update(failure.userId).digest('hex').slice(0, 8),
      endpointSuffix: failure.endpointSuffix.slice(-6),
      statusCode: failure.statusCode,
      occurredAt: failure.occurredAt,
      acknowledgedAt: failure.acknowledgedAt,
    }));
  }

  async acknowledgeFailures(ids: string[], admin: V1ActiveAdmin): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // updateMany는 몇 건이 바뀌었는지(count)만 알려주고 어떤 id가 실제로 바뀌었는지는
      // 알려주지 않는다 — 감사 로그가 실제 상태 변경과 어긋나지 않도록, 대상 id를 먼저
      // 조회해 그 id들에 대해서만 업데이트+로그를 남긴다.
      const toAck = await tx.v1WebPushFailureLog.findMany({
        where: { id: { in: ids }, acknowledgedAt: null },
        select: { id: true },
      });
      if (toAck.length === 0) return;

      await tx.v1WebPushFailureLog.updateMany({
        where: { id: { in: toAck.map((row) => row.id) } },
        data: { acknowledgedAt: new Date(), acknowledgedBy: admin.userId },
      });

      // 감사 로그를 같은 트랜잭션에 묶어, 로그 기록 실패로 ack 자체가 부분 커밋된
      // 채로 500이 나는 상황(updateMany는 이미 커밋됐는데 응답만 실패)을 막는다.
      await this.logBatchAckActions(tx, admin, 'web_push_failure_log.ack', 'web_push_failure_log', toAck);
    });
  }

  async pushFailuresLast5Minutes(): Promise<number> {
    return this.prisma.v1WebPushFailureLog.count({
      where: { occurredAt: { gte: new Date(Date.now() - 5 * 60_000) } },
    });
  }

  async recentSmsFailures(limit: number): Promise<SmsFailureSummary[]> {
    const failures = await this.prisma.v1SmsEventLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return failures.map((failure) => ({
      id: failure.id,
      eventType: failure.eventType,
      resultCode: failure.resultCode,
      phoneMasked: failure.phoneMasked,
      provider: failure.provider,
      detail: failure.detail,
      createdAt: failure.createdAt,
      acknowledgedAt: failure.acknowledgedAt,
    }));
  }

  async smsFailuresLast5Minutes(): Promise<number> {
    return this.prisma.v1SmsEventLog.count({
      where: { createdAt: { gte: new Date(Date.now() - 5 * 60_000) } },
    });
  }

  /** 대시보드 KPI 두 건을 한 번의 왕복으로 모아 준다. */
  async opsSummary(): Promise<AdminOpsSummary> {
    const [pushFailures5m, smsFailures5m] = await Promise.all([
      this.pushFailuresLast5Minutes(),
      this.smsFailuresLast5Minutes(),
    ]);
    return { pushFailures5m, smsFailures5m };
  }

  /** 모니터링 허브 신호 스트립 4종을 한 번의 왕복으로 모아 준다. */
  async monitoringSummary(): Promise<AdminMonitoringSummary> {
    // "오늘"은 운영자가 실제로 쓰는 한국 시간(KST) 자정부터다 — 서버 TZ(UTC) 자정을
    // 쓰면 KST 오전 9시까지 어제 활동이 "오늘"로 집계된다. KST 는 DST 가 없어
    // 고정 오프셋 계산이 안전하다.
    const KST_OFFSET_MS = 9 * 60 * 60_000;
    const now = Date.now();
    const kstMidnight = new Date(
      Math.floor((now + KST_OFFSET_MS) / 86_400_000) * 86_400_000 - KST_OFFSET_MS,
    );

    const [errorsLast24h, pushUnacked, smsUnacked, auditToday, loginAnomalies, serverFailures, [server, client], traffic] = await Promise.all([
      // 에러 로그는 (fingerprint, windowBucket) 으로 접힌 행이므로 이 수는
      // "최근 24시간에 활동한 에러 그룹 수"다 — 발생 총량(occurrenceCount 합)이 아니다.
      this.prisma.v1ErrorLog.count({
        where: { lastSeenAt: { gte: new Date(now - 24 * 60 * 60_000) } },
      }),
      this.prisma.v1WebPushFailureLog.count({ where: { acknowledgedAt: null } }),
      this.prisma.v1SmsEventLog.count({ where: { acknowledgedAt: null } }),
      this.prisma.v1AdminActionLog.count({ where: { createdAt: { gte: kstMidnight } } }),
      this.loginAnomaliesSignal(now),
      this.prisma.v1ErrorLog.aggregate({
        where: { source: 'server', statusCode: { gte: 500, lt: 600 }, windowBucket: { gte: kstMidnight } },
        _sum: { occurrenceCount: true },
      }),
      Promise.all((['server', 'client'] as const).map((source) =>
        this.prisma.v1ErrorLog.findFirst({
          where: { source }, orderBy: { lastSeenAt: 'desc' }, select: { lastSeenAt: true },
        }),
      )),
      this.failureTraffic(now),
    ]);

    return {
      ...traffic,
      errorsLast24h, pushUnacked, smsUnacked, auditToday, loginAnomalies,
      server5xxToday: serverFailures._sum.occurrenceCount ?? 0,
      lastServerErrorAt: server?.lastSeenAt.toISOString() ?? null,
      lastClientErrorAt: client?.lastSeenAt.toISOString() ?? null,
    };
  }

  private async failureTraffic(now: number) {
    const hourMs = 3_600_000;
    const start = (Math.floor(now / hourMs) - 23) * hourMs;
    const where = { source: 'server', statusCode: { gte: 500, lt: 600 }, windowBucket: { gte: new Date(start) } };
    const recentStart = Math.floor(now / 300_000) * 300_000 - 11 * 300_000;
    const [hours, routes, minutes] = await Promise.all([
      this.prisma.v1ErrorLog.groupBy({ by: ['windowBucket'], where, _sum: { occurrenceCount: true } }),
      this.prisma.v1ErrorLog.groupBy({
        by: ['route'], where, _sum: { occurrenceCount: true },
        orderBy: [{ _sum: { occurrenceCount: 'desc' } }, { route: 'asc' }], take: 5,
      }),
      this.prisma.$queryRaw<{ slot: number; count: number }[]>`
        SELECT (m.key::int / 5) AS slot, SUM(m.value::int)::int AS count
        FROM v1_error_logs l CROSS JOIN LATERAL jsonb_each_text(l.minute_counts) m
        WHERE l.source = 'server' AND l.status_code BETWEEN 500 AND 599
          AND l.window_bucket >= ${new Date(Math.floor(recentStart / hourMs) * hourMs).toISOString()}::timestamp
          AND m.key::int >= ${recentStart / 60_000}
        GROUP BY 1
      `,
    ]);
    const recentCounts = new Map(minutes.map((row) => [row.slot, row.count]));
    const counts = new Map(hours.map((row) => [row.windowBucket.getTime(), row._sum.occurrenceCount ?? 0]));
    return {
      recentServer5xx: Array.from({ length: 12 }, (_, index) => {
        const time = recentStart + index * 300_000;
        return { start: new Date(time).toISOString(), count: recentCounts.get(time / 300_000) ?? 0 };
      }),
      server5xxTrend: Array.from({ length: 24 }, (_, index) => {
        const time = start + index * hourMs;
        return { hour: new Date(time).toISOString(), count: counts.get(time) ?? 0 };
      }),
      topServer5xxRoutes: routes.map((row) => ({ route: row.route, count: row._sum.occurrenceCount ?? 0 })),
    };
  }

  private async loginAnomaliesSignal(now: number): Promise<AdminLoginAnomaliesSignal> {
    const [last24hCount, latest] = await Promise.all([
      this.prisma.v1SecurityAnomaly.count({
        where: { kind: LOGIN_SPRAY_ANOMALY_KIND, startedAt: { gte: new Date(now - 24 * 60 * 60_000) } },
      }),
      this.prisma.v1SecurityAnomaly.findFirst({
        where: { kind: LOGIN_SPRAY_ANOMALY_KIND },
        orderBy: { lastDetectedAt: 'desc' },
        select: { startedAt: true, lastDetectedAt: true, failedCount: true, accountCount: true, ipCount: true },
      }),
    ]);
    return {
      last24hCount,
      latest: latest && {
        ...latest,
        active: latest.lastDetectedAt.getTime() > now - LOGIN_SECURITY_POLICY.sprayActiveMs,
      },
    };
  }

  /** acknowledgeFailures(웹 푸시)와 동일 계약 — 실제로 미확인인 id만 갱신하고 건별 감사 로그를 남긴다. */
  async ackSmsFailures(ids: string[], admin: V1ActiveAdmin): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const toAck = await tx.v1SmsEventLog.findMany({
        where: { id: { in: ids }, acknowledgedAt: null },
        select: { id: true },
      });
      if (toAck.length === 0) return;

      await tx.v1SmsEventLog.updateMany({
        where: { id: { in: toAck.map((row) => row.id) } },
        data: { acknowledgedAt: new Date() },
      });

      // V1SmsEventLog 에는 acknowledgedBy 컬럼이 없다 — "누가 확인했는지"는 이 감사 로그가
      // 소유하며, 같은 트랜잭션에 묶어 ack 와 감사 기록이 어긋나지 않게 한다.
      await this.logBatchAckActions(tx, admin, 'sms_event_log.ack', 'sms_event_log', toAck);
    });
  }

  private async logBatchAckActions(
    tx: Prisma.TransactionClient,
    admin: V1ActiveAdmin,
    action: string,
    targetType: string,
    rows: ReadonlyArray<{ id: string }>,
  ): Promise<void> {
    await tx.v1AdminActionLog.createMany({
      data: rows.map(({ id }) => ({
        adminUserId: admin.id,
        action,
        targetType,
        targetId: id,
      })),
    });
  }
}
