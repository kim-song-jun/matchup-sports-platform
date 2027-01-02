import { Injectable } from '@nestjs/common';
import { Prisma, V1TournamentStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { V1ActiveAdmin } from '../common/admin-context.service';
import { LOGIN_SECURITY_POLICY, LOGIN_SPRAY_ANOMALY_KIND } from '../auth/login-security/login-security.policy';
import { LEAGUE_STATE_BY_STATUS } from '../tournaments/league-competition-mirror';
import type { LeagueState } from '../league-matches/league-state';

const KST_DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const NOT_RUNNABLE_TOURNAMENT_STATUSES = new Set<string>(['draft', 'completed', 'cancelled']);

export type AdminOpsLauncherItem =
  | {
      id: string;
      kind: 'tournament';
      title: string;
      venue: string | null;
      status: V1TournamentStatus;
      startsAt: string | null;
      endsAt: string | null;
      runnable: boolean;
      hasTodayGame: boolean;
    }
  | {
      id: string;
      kind: 'league';
      title: string;
      venue: null;
      status: V1TournamentStatus;
      state: LeagueState;
      startsAt: string | null;
      endsAt: string | null;
      runnable: boolean;
      hasTodayGame: boolean;
    };

export interface AdminOpsLauncherResponse {
  todayKey: string;
  items: AdminOpsLauncherItem[];
}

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

  async recentPushFailures(limit: number, unackedOnly = false): Promise<PushFailureSummary[]> {
    // 미확인 행을 항상 상단에 배치해 최근 100건의 확인됨 뒤에 오래된 미확인이 영구 매몰되지 않게 한다.
    const failures = await this.prisma.v1WebPushFailureLog.findMany({
      ...(unackedOnly ? { where: { acknowledgedAt: null } } : {}),
      orderBy: [{ acknowledgedAt: { sort: 'asc', nulls: 'first' } }, { occurredAt: 'desc' }, { id: 'desc' }],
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
    if (ids.length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      // 원자적 UPDATE ... RETURNING id 로 TOCTOU 경합과 선행 SELECT 왕복을 동시에 제거한다.
      const now = new Date();
      const updated = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE v1_web_push_failure_logs
        SET acknowledged_at = ${now}, acknowledged_by = ${admin.userId}
        WHERE id = ANY(${ids}::text[])
          AND acknowledged_at IS NULL
        RETURNING id
      `;
      if (updated.length === 0) return;

      // 감사 로그를 같은 트랜잭션에 묶어, 로그 기록 실패로 ack 자체가 부분 커밋된
      // 채로 500이 나는 상황(update는 이미 커밋됐는데 응답만 실패)을 막는다.
      await this.logBatchAckActions(tx, admin, 'web_push_failure_log.ack', 'web_push_failure_log', updated);
    });
  }

  async ackAllPushFailures(admin: V1ActiveAdmin): Promise<{ acknowledgedCount: number }> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const { count } = await tx.v1WebPushFailureLog.updateMany({
        where: { acknowledgedAt: null },
        data: { acknowledgedAt: now, acknowledgedBy: admin.userId },
      });
      if (count > 0) {
        await tx.v1AdminActionLog.create({
          data: {
            adminUserId: admin.id,
            action: 'web_push_failure_log.ack_all',
            targetType: 'web_push_failure_log',
            targetId: 'all',
            afterJson: { acknowledgedCount: count, ackedAt: now.toISOString() },
          },
        });
      }
      return { acknowledgedCount: count };
    });
  }

  async pushFailuresLast5Minutes(): Promise<number> {
    return this.prisma.v1WebPushFailureLog.count({
      where: { occurredAt: { gte: new Date(Date.now() - 5 * 60_000) } },
    });
  }

  async recentSmsFailures(limit: number, unackedOnly = false): Promise<SmsFailureSummary[]> {
    const failures = await this.prisma.v1SmsEventLog.findMany({
      ...(unackedOnly ? { where: { acknowledgedAt: null } } : {}),
      orderBy: [{ acknowledgedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }, { id: 'desc' }],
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

  /** 모니터링 허브 신호 스트립·5xx 추이를 2개의 병렬 SQL 쿼리로 집계한다(기존 12쿼리 → 2쿼리). */
  async monitoringSummary(): Promise<AdminMonitoringSummary> {
    // "오늘"은 운영자가 실제로 쓰는 한국 시간(KST) 자정부터다 — 서버 TZ(UTC) 자정을
    // 쓰면 KST 오전 9시까지 어제 활동이 "오늘"로 집계된다. KST 는 DST 가 없어
    // 고정 오프셋 계산이 안전하다.
    const KST_OFFSET_MS = 9 * 60 * 60_000;
    const hourMs = 3_600_000;
    const now = Date.now();
    const kstMidnight = new Date(
      Math.floor((now + KST_OFFSET_MS) / 86_400_000) * 86_400_000 - KST_OFFSET_MS,
    );
    const since24h = new Date(now - 24 * hourMs);
    const trendStartMs = (Math.floor(now / hourMs) - 23) * hourMs;
    const trendStart = new Date(trendStartMs);
    const recentStartMs = Math.floor(now / 300_000) * 300_000 - 11 * 300_000;
    const recentBucketStart = new Date(Math.floor(recentStartMs / hourMs) * hourMs);
    const recentStartMinute = recentStartMs / 60_000;

    const [summaryRows, trafficRows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          errorsLast24h: number;
          pushUnacked: number;
          smsUnacked: number;
          auditToday: number;
          server5xxToday: number;
          lastServerErrorAt: Date | string | null;
          lastClientErrorAt: Date | string | null;
          anomalyLast24hCount: number;
          anomalyStartedAt: Date | string | null;
          anomalyLastDetectedAt: Date | string | null;
          anomalyFailedCount: number | null;
          anomalyAccountCount: number | null;
          anomalyIpCount: number | null;
        }>
      >`
        SELECT
          (SELECT COUNT(*)::int FROM v1_error_logs WHERE last_seen_at >= ${since24h}) AS "errorsLast24h",
          (SELECT COUNT(*)::int FROM v1_web_push_failure_logs WHERE acknowledged_at IS NULL) AS "pushUnacked",
          (SELECT COUNT(*)::int FROM v1_sms_event_logs WHERE acknowledged_at IS NULL) AS "smsUnacked",
          (SELECT COUNT(*)::int FROM v1_admin_action_logs WHERE created_at >= ${kstMidnight}) AS "auditToday",
          (SELECT COALESCE(SUM(occurrence_count), 0)::int
             FROM v1_error_logs
            WHERE source = 'server' AND status_code >= 500 AND status_code < 600 AND window_bucket >= ${kstMidnight}) AS "server5xxToday",
          (SELECT last_seen_at FROM v1_error_logs WHERE source = 'server' ORDER BY last_seen_at DESC LIMIT 1) AS "lastServerErrorAt",
          (SELECT last_seen_at FROM v1_error_logs WHERE source = 'client' ORDER BY last_seen_at DESC LIMIT 1) AS "lastClientErrorAt",
          (SELECT COUNT(*)::int FROM v1_security_anomalies WHERE kind = ${LOGIN_SPRAY_ANOMALY_KIND}::"V1SecurityAnomalyKind" AND started_at >= ${since24h}) AS "anomalyLast24hCount",
          latest_a.started_at AS "anomalyStartedAt",
          latest_a.last_detected_at AS "anomalyLastDetectedAt",
          latest_a.failed_count AS "anomalyFailedCount",
          latest_a.account_count AS "anomalyAccountCount",
          latest_a.ip_count AS "anomalyIpCount"
        FROM (SELECT 1) AS _one
        LEFT JOIN LATERAL (
          SELECT started_at, last_detected_at, failed_count, account_count, ip_count
          FROM v1_security_anomalies
          WHERE kind = ${LOGIN_SPRAY_ANOMALY_KIND}::"V1SecurityAnomalyKind"
          ORDER BY last_detected_at DESC
          LIMIT 1
        ) latest_a ON TRUE
      `,
      this.prisma.$queryRaw<
        Array<{
          hours: Array<{ bucket: string; count: number }>;
          routes: Array<{ route: string | null; count: number }>;
          minutes: Array<{ slot: number; count: number }>;
        }>
      >`
        WITH err_24h AS (
          SELECT window_bucket, route, occurrence_count, minute_counts
          FROM v1_error_logs
          WHERE source = 'server'
            AND status_code >= 500 AND status_code < 600
            AND window_bucket >= ${trendStart}
        )
        SELECT
          COALESCE(
            (SELECT json_agg(json_build_object('bucket', to_char(h.window_bucket, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'count', h.cnt))
             FROM (SELECT window_bucket, SUM(occurrence_count)::int AS cnt FROM err_24h GROUP BY window_bucket) h),
            '[]'::json
          ) AS hours,
          COALESCE(
            (SELECT json_agg(json_build_object('route', r.route, 'count', r.cnt) ORDER BY r.cnt DESC, r.route ASC)
             FROM (SELECT route, SUM(occurrence_count)::int AS cnt FROM err_24h GROUP BY route ORDER BY cnt DESC, route ASC LIMIT 5) r),
            '[]'::json
          ) AS routes,
          COALESCE(
            (SELECT json_agg(json_build_object('slot', m.slot, 'count', m.cnt))
             FROM (
               SELECT (kv.key::int / 5) AS slot, SUM(kv.value::int)::int AS cnt
               FROM err_24h e
               CROSS JOIN LATERAL jsonb_each_text(e.minute_counts) kv
               WHERE e.window_bucket >= ${recentBucketStart}
                 AND kv.key::int >= ${recentStartMinute}
               GROUP BY 1
             ) m),
            '[]'::json
          ) AS minutes
      `,
    ]);

    const s = summaryRows[0];
    const t = trafficRows[0];
    const toDateOrNull = (value: Date | string | null | undefined): Date | null =>
      value ? (value instanceof Date ? value : new Date(value)) : null;

    const lastServerError = toDateOrNull(s?.lastServerErrorAt);
    const lastClientError = toDateOrNull(s?.lastClientErrorAt);
    const anomalyStartedAt = toDateOrNull(s?.anomalyStartedAt);
    const anomalyLastDetectedAt = toDateOrNull(s?.anomalyLastDetectedAt);

    const loginAnomalies: AdminLoginAnomaliesSignal = {
      last24hCount: Number(s?.anomalyLast24hCount ?? 0),
      latest:
        anomalyStartedAt && anomalyLastDetectedAt
          ? {
              startedAt: anomalyStartedAt,
              lastDetectedAt: anomalyLastDetectedAt,
              failedCount: Number(s?.anomalyFailedCount ?? 0),
              accountCount: Number(s?.anomalyAccountCount ?? 0),
              ipCount: Number(s?.anomalyIpCount ?? 0),
              active: anomalyLastDetectedAt.getTime() > now - LOGIN_SECURITY_POLICY.sprayActiveMs,
            }
          : null,
    };

    const recentCounts = new Map((t?.minutes ?? []).map((row) => [Number(row.slot), Number(row.count)]));
    const hourCounts = new Map((t?.hours ?? []).map((row) => [Date.parse(row.bucket), Number(row.count)]));

    return {
      errorsLast24h: Number(s?.errorsLast24h ?? 0),
      server5xxToday: Number(s?.server5xxToday ?? 0),
      recentServer5xx: Array.from({ length: 12 }, (_, index) => {
        const time = recentStartMs + index * 300_000;
        return { start: new Date(time).toISOString(), count: recentCounts.get(time / 300_000) ?? 0 };
      }),
      server5xxTrend: Array.from({ length: 24 }, (_, index) => {
        const time = trendStartMs + index * hourMs;
        return { hour: new Date(time).toISOString(), count: hourCounts.get(time) ?? 0 };
      }),
      topServer5xxRoutes: (t?.routes ?? []).map((row) => ({ route: row.route ?? null, count: Number(row.count) })),
      lastServerErrorAt: lastServerError ? lastServerError.toISOString() : null,
      lastClientErrorAt: lastClientError ? lastClientError.toISOString() : null,
      pushUnacked: Number(s?.pushUnacked ?? 0),
      smsUnacked: Number(s?.smsUnacked ?? 0),
      auditToday: Number(s?.auditToday ?? 0),
      loginAnomalies,
    };
  }

  /** acknowledgeFailures(웹 푸시)와 동일 계약 — 원자적 UPDATE ... RETURNING id 로 미확인만 갱신하고 감사 로그를 남긴다. */
  async ackSmsFailures(ids: string[], admin: V1ActiveAdmin): Promise<void> {
    if (ids.length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE v1_sms_event_logs
        SET acknowledged_at = ${now}
        WHERE id = ANY(${ids}::text[])
          AND acknowledged_at IS NULL
        RETURNING id
      `;
      if (updated.length === 0) return;

      // V1SmsEventLog 에는 acknowledgedBy 컬럼이 없다 — "누가 확인했는지"는 이 감사 로그가
      // 소유하며, 같은 트랜잭션에 묶어 ack 와 감사 기록이 어긋나지 않게 한다.
      await this.logBatchAckActions(tx, admin, 'sms_event_log.ack', 'sms_event_log', updated);
    });
  }

  async ackAllSmsFailures(admin: V1ActiveAdmin): Promise<{ acknowledgedCount: number }> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const { count } = await tx.v1SmsEventLog.updateMany({
        where: { acknowledgedAt: null },
        data: { acknowledgedAt: now },
      });
      if (count > 0) {
        await tx.v1AdminActionLog.create({
          data: {
            adminUserId: admin.id,
            action: 'sms_event_log.ack_all',
            targetType: 'sms_event_log',
            targetId: 'all',
            afterJson: { acknowledgedCount: count, ackedAt: now.toISOString() },
          },
        });
      }
      return { acknowledgedCount: count };
    });
  }

  /**
   * 대회·리그 현장 운영 런처(`/admin/ops/tournaments`) 단일 조회.
   *
   * 기존 프론트엔드는 `/admin/tournaments` 4종 커서 순회 + `/admin/league-matches` + 상위 8곳 운영 보드
   * 워터폴(20~176회 HTTP)로 오늘 경기를 판정했다. 기존 `(tournament_id, start_at)`·`(league_id, start_at)`
   * B-tree 인덱스를 타는 단일 SQL `EXISTS`로 전수 판정해 상한과 팬아웃을 동시에 제거한다.
   */
  async launcher(now = new Date()): Promise<AdminOpsLauncherResponse> {
    const todayKey = KST_DAY_FORMATTER.format(now);
    const todayStartUtc = new Date(`${todayKey}T00:00:00+09:00`);
    const todayEndUtc = new Date(todayStartUtc.getTime() + 86_400_000);

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        title: string;
        venue: string | null;
        kind: string | null;
        status: string;
        startsAt: Date | null;
        endsAt: Date | null;
        hasTodayGame: boolean;
      }>
    >`
      SELECT
        t.id,
        t.title,
        t.venue,
        t.kind::text AS kind,
        t.status::text AS status,
        t.scheduled_at AS "startsAt",
        t.scheduled_end_at AS "endsAt",
        CASE
          WHEN t.kind = 'regular_league'::"V1CompetitionKind" THEN (
            t.status = 'in_progress'::"V1TournamentStatus"
            AND EXISTS (
              SELECT 1 FROM v1_team_matches tm
              WHERE tm.league_id = t.id
                AND tm.deleted_at IS NULL
                AND tm.start_at >= ${todayStartUtc}
                AND tm.start_at < ${todayEndUtc}
            )
          )
          ELSE (
            t.status NOT IN ('draft'::"V1TournamentStatus", 'completed'::"V1TournamentStatus", 'cancelled'::"V1TournamentStatus")
            AND EXISTS (
              SELECT 1
              FROM v1_team_matches tm
              INNER JOIN v1_tournament_match_details d ON d.team_match_id = tm.id
              WHERE tm.tournament_id = t.id
                AND tm.deleted_at IS NULL
                AND tm.start_at >= ${todayStartUtc}
                AND tm.start_at < ${todayEndUtc}
            )
          )
        END AS "hasTodayGame"
      FROM v1_tournaments t
      WHERE t.deleted_at IS NULL
        AND (
          t.kind IS NULL
          OR t.kind = 'regular_tournament'::"V1CompetitionKind"
          OR (
            t.kind = 'regular_league'::"V1CompetitionKind"
            AND t.scheduled_at IS NOT NULL
            AND t.scheduled_end_at IS NOT NULL
            AND t.region_id IS NOT NULL
          )
        )
      ORDER BY t.scheduled_at DESC NULLS LAST, t.created_at DESC, t.id DESC
    `;

    const items: AdminOpsLauncherItem[] = rows.map((row) => {
      const status = row.status as V1TournamentStatus;
      const startsAt = row.startsAt ? row.startsAt.toISOString() : null;
      const endsAt = row.endsAt ? row.endsAt.toISOString() : null;
      if (row.kind === 'regular_league') {
        const state = LEAGUE_STATE_BY_STATUS[status];
        return {
          id: row.id,
          kind: 'league',
          title: row.title,
          venue: null,
          status,
          state,
          startsAt,
          endsAt,
          runnable: state === 'active',
          hasTodayGame: Boolean(row.hasTodayGame),
        };
      }
      return {
        id: row.id,
        kind: 'tournament',
        title: row.title,
        venue: row.venue,
        status,
        startsAt,
        endsAt,
        runnable: !NOT_RUNNABLE_TOURNAMENT_STATUSES.has(row.status),
        hasTodayGame: Boolean(row.hasTodayGame),
      };
    });

    return { todayKey, items };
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
