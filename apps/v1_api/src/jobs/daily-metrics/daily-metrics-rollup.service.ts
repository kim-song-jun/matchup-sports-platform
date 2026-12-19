import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { USER_SIGNUP_WHERE } from '../../admin/admin-user-filters';
import { kstCalendarDate } from '../../common/kst-datetime';
import {
  addDays,
  COUNTED_USER_WHERE,
  countedUserSql,
  DAILY_ACTIVITY_RETENTION_DAYS,
  DAILY_METRIC_KEYS,
  DAILY_METRICS_RECOMPUTE_DAYS,
  type DailyMetricKey,
  isoDate,
  kstDateStartAt,
} from '../../metrics/daily-metrics';
import type { PrismaService } from '../../prisma/prisma.service';
import type { GameOperationHandler } from '../v1-game-operations-worker.service';

export const DAILY_METRICS_ROLLUP_SCAN_TYPE = 'DAILY_METRICS_ROLLUP_SCAN';

/** KST 00:10 — 어제 하루가 끝난 뒤. */
const RUN_AFTER_KST_MIDNIGHT_MS = 10 * 60_000;

type MetricsDb = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw' | 'v1User'>;
type MetricRow = { date: string; key: DailyMetricKey; value: number };
type DayCount = { day: Date; value: number };

/** 하루 한 번(KST 00:10) 지표를 다시 계산하고, 90일이 지난 회원별 활동 기록을 지운다. */
export class DailyMetricsRollupService {
  private readonly logger = new Logger(DailyMetricsRollupService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 다음 슬롯만 따로 먼저 커밋해 집계가 실패해도 체인이 끊기지 않는다. 집계·정리는 워커 트랜잭션 안에서 돌려
   * 마감을 넘기면 함께 취소된다 — 밖에서 돌리면 재시도와 겹쳐 같은 일이 두 번 돈다.
   */
  readonly scanHandler: GameOperationHandler = async (_claim, tx) => {
    const now = new Date();
    await this.prisma.$transaction((scheduleTx) => scheduleNextDailyMetricsRollup(scheduleTx, now));
    const written = await rollupDailyMetrics(tx, now);
    const purged = await purgeExpiredDailyActivity(tx, now);
    this.logger.log(`daily metrics: wrote ${written} rows, purged ${purged} activity rows`);
  };
}

export function nextDailyMetricsRollupSlot(now: Date): Date {
  const todaySlot = new Date(kstDateStartAt(kstCalendarDate(now)).getTime() + RUN_AFTER_KST_MIDNIGHT_MS);
  return todaySlot.getTime() > now.getTime() ? todaySlot : addDays(todaySlot, 1);
}

/** 같은 슬롯은 같은 키라 워커가 몇 대든, 몇 번 재시작하든 한 번만 예약된다. */
export async function scheduleNextDailyMetricsRollup(tx: Prisma.TransactionClient, now: Date): Promise<void> {
  const slot = nextDailyMetricsRollupSlot(now);
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `daily-metrics-rollup:${slot.toISOString()}`,
        aggregateType: 'METRICS',
        aggregateId: 'daily-metrics-rollup',
        type: DAILY_METRICS_ROLLUP_SCAN_TYPE,
        payload: { scheduledFor: slot.toISOString() },
        availableAt: slot,
      },
    ],
    skipDuplicates: true,
  });
}

/**
 * 어제까지 다시 계산해 덮어쓴다. 원본 표는 날짜 범위 인덱스로만 읽는다.
 * 신청·알림·가입 단계는 API 가 보여 주는 가장 긴 비교 범위(90일 + 직전 90일)를 다시 센다 — 읽음·온보딩·첫 신청은
 * 나중에도 바뀌고, 나중에 운영자가 된 계정도 빠져야 한다. 활성 사용자는 기록이 남은 90일만 다시 세고, 그 전 날짜는
 * 지울 때 굳힌 값을 둔다. 기록이 처음 생긴 날 전은 쓰지 않는다 — 0 으로 채우면 "기록 전"과 "0명"이 구분되지 않는다.
 */
export async function rollupDailyMetrics(db: MetricsDb, now: Date): Promise<number> {
  const today = kstCalendarDate(now);
  const activityFrom = addDays(today, -DAILY_ACTIVITY_RETENTION_DAYS);
  const from = addDays(today, -DAILY_METRICS_RECOMPUTE_DAYS);
  const fromAt = utcTimestamp(kstDateStartAt(from));
  const toAt = utcTimestamp(kstDateStartAt(today));
  const days = dateRange(from, today);
  const rows: MetricRow[] = [];
  const push = (key: DailyMetricKey, counts: Map<string, number>, onlyFrom?: string) => {
    for (const day of days) {
      if (onlyFrom && day < onlyFrom) continue;
      rows.push({ date: day, key, value: counts.get(day) ?? 0 });
    }
  };

  const trackingStart = await activityTrackingStart(db);
  if (trackingStart) {
    const active = await db.$queryRaw<DayCount[]>`
      SELECT a.activity_date AS day, count(*)::int AS value
      FROM v1_user_daily_activities a JOIN v1_users u ON u.id = a.user_id
      WHERE a.activity_date >= ${isoDate(activityFrom)}::date AND a.activity_date < ${isoDate(today)}::date
        AND ${countedUserSql('u')}
      GROUP BY a.activity_date`;
    const activeFrom = [trackingStart, isoDate(activityFrom)].sort()[1];
    push(DAILY_METRIC_KEYS.activeUsers, byDay(active), activeFrom);
  }

  const matchApplications = await db.$queryRaw<DayCount[]>`
    SELECT (m.created_at + INTERVAL '9 hours')::date AS day, count(*)::int AS value
    FROM v1_match_applications m JOIN v1_users u ON u.id = m.applicant_user_id
    WHERE m.created_at >= ${fromAt} AND m.created_at < ${toAt} AND ${countedUserSql('u')}
    GROUP BY 1`;
  push(DAILY_METRIC_KEYS.applicationsMatch, byDay(matchApplications));

  const teamMatchApplications = await db.$queryRaw<DayCount[]>`
    SELECT (t.created_at + INTERVAL '9 hours')::date AS day, count(*)::int AS value
    FROM v1_team_match_applications t JOIN v1_users u ON u.id = t.applied_by_user_id
    WHERE t.created_at >= ${fromAt} AND t.created_at < ${toAt} AND ${countedUserSql('u')}
    GROUP BY 1`;
  push(DAILY_METRIC_KEYS.applicationsTeamMatch, byDay(teamMatchApplications));

  // 작성 중(draft) 신청서는 아직 신청이 아니다. 시각은 신청서를 처음 만든 때다.
  const tournamentRegistrations = await db.$queryRaw<DayCount[]>`
    SELECT (r.created_at + INTERVAL '9 hours')::date AS day, count(*)::int AS value
    FROM v1_tournament_registrations r JOIN v1_users u ON u.id = r.applied_by_user_id
    WHERE r.created_at >= ${fromAt} AND r.created_at < ${toAt} AND r.status <> 'draft' AND ${countedUserSql('u')}
    GROUP BY 1`;
  push(DAILY_METRIC_KEYS.applicationsTournament, byDay(tournamentRegistrations));

  const notifications = await db.$queryRaw<Array<{ day: Date; sent: number; read: number }>>`
    SELECT (n.created_at + INTERVAL '9 hours')::date AS day, count(*)::int AS sent, count(n.read_at)::int AS read
    FROM v1_notifications n JOIN v1_users u ON u.id = n.recipient_user_id
    WHERE n.created_at >= ${fromAt} AND n.created_at < ${toAt} AND ${countedUserSql('u')}
    GROUP BY 1`;
  push(DAILY_METRIC_KEYS.notificationsSent, byDay(notifications.map((row) => ({ day: row.day, value: row.sent }))));
  push(DAILY_METRIC_KEYS.notificationsRead, byDay(notifications.map((row) => ({ day: row.day, value: row.read }))));

  const funnel = await signupFunnel(db, kstDateStartAt(from), kstDateStartAt(today));
  push(DAILY_METRIC_KEYS.signupCompleted, funnel.signupCompleted);
  push(DAILY_METRIC_KEYS.onboardingCompleted, funnel.onboardingCompleted);
  push(DAILY_METRIC_KEYS.firstApplication, funnel.firstApplication);

  await upsertMetrics(db, rows);
  return rows.length;
}

/**
 * 보관 기간이 지난 활동 기록을 지운다. 지우기 전에 기록 시작일부터 경계 전날까지 모든 날짜의 활성 사용자 수를 집계 표에
 * 굳힌다 — 기록이 한 줄도 없던 날은 0 이다. 이미 값이 있으면 기록이 온전할 때 센 값이라 그대로 둔다(밤 배치가 며칠
 * 멈췄어도 그 날짜가 "값 없음"이 되지 않게).
 */
export async function purgeExpiredDailyActivity(db: MetricsDb, now: Date): Promise<number> {
  const cutoff = isoDate(addDays(kstCalendarDate(now), -DAILY_ACTIVITY_RETENTION_DAYS));
  const trackingStart = await activityTrackingStart(db);
  if (trackingStart && trackingStart < cutoff) {
    await db.$executeRaw`
      INSERT INTO v1_daily_metrics ("date", "key", "value", updated_at)
      SELECT d.day, ${DAILY_METRIC_KEYS.activeUsers}::text, COALESCE(c.value, 0), CURRENT_TIMESTAMP
      FROM (
        SELECT generate_series(${trackingStart}::date::timestamp, (${cutoff}::date - 1)::timestamp, INTERVAL '1 day')::date AS day
      ) d
      LEFT JOIN (
        SELECT a.activity_date AS day, sum(CASE WHEN ${countedUserSql('u')} THEN 1 ELSE 0 END)::int AS value
        FROM v1_user_daily_activities a JOIN v1_users u ON u.id = a.user_id
        WHERE a.activity_date < ${cutoff}::date
        GROUP BY a.activity_date
      ) c ON c.day = d.day
      ON CONFLICT ("date", "key") DO NOTHING`;
  }
  return db.$executeRaw`DELETE FROM v1_user_daily_activities WHERE activity_date < ${cutoff}::date`;
}

async function activityTrackingStart(db: MetricsDb): Promise<string | null> {
  const [row] = await db.$queryRaw<Array<{ activity: Date | null; metric: Date | null }>>`
    SELECT (SELECT min(activity_date) FROM v1_user_daily_activities) AS activity,
           (SELECT min("date") FROM v1_daily_metrics WHERE "key" = ${DAILY_METRIC_KEYS.activeUsers}) AS metric`;
  const starts = [row?.activity, row?.metric].filter((value): value is Date => value instanceof Date).map(isoDate);
  return starts.length ? starts.sort()[0] : null;
}

/** 가입 단계 정의는 회원 목록 필터(admin-user-filters)와 같은 것을 쓴다. 첫 신청은 가입 완료 회원 중에서 센다. */
async function signupFunnel(db: MetricsDb, fromAt: Date, toAt: Date) {
  const cohort: Prisma.V1UserWhereInput[] = [
    { createdAt: { gte: fromAt, lt: toAt } },
    USER_SIGNUP_WHERE.required_complete,
    COUNTED_USER_WHERE,
  ];
  const completed = await db.v1User.findMany({ where: { AND: cohort }, select: { createdAt: true, onboardingStatus: true } });
  const applied = await db.v1User.findMany({
    where: {
      AND: [
        ...cohort,
        {
          OR: [
            { matchApplications: { some: {} } },
            { teamMatchApplications: { some: {} } },
            { tournamentRegistrationsApplied: { some: { status: { not: 'draft' } } } },
          ],
        },
      ],
    },
    select: { createdAt: true },
  });
  return {
    signupCompleted: countByKstDay(completed.map((user) => user.createdAt)),
    onboardingCompleted: countByKstDay(completed.filter((user) => user.onboardingStatus === 'completed').map((user) => user.createdAt)),
    firstApplication: countByKstDay(applied.map((user) => user.createdAt)),
  };
}

async function upsertMetrics(db: MetricsDb, rows: MetricRow[]): Promise<void> {
  if (rows.length === 0) return;
  const values = Prisma.join(
    rows.map((row) => Prisma.sql`(${row.date}::date, ${row.key}, ${row.value}::int, CURRENT_TIMESTAMP)`),
  );
  await db.$executeRaw`
    INSERT INTO v1_daily_metrics ("date", "key", "value", updated_at) VALUES ${values}
    ON CONFLICT ("date", "key") DO UPDATE SET "value" = EXCLUDED."value", updated_at = EXCLUDED.updated_at`;
}

/** created_at 은 UTC 를 담은 timestamp(without time zone)라, 비교값도 세션 시간대와 무관한 UTC timestamp 로 넘긴다. */
function utcTimestamp(at: Date): Prisma.Sql {
  return Prisma.sql`(${at.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}

function dateRange(from: Date, toExclusive: Date): string[] {
  const days: string[] = [];
  for (let day = from; day < toExclusive; day = addDays(day, 1)) days.push(isoDate(day));
  return days;
}

function byDay(rows: DayCount[]): Map<string, number> {
  return new Map(rows.map((row) => [isoDate(row.day), Number(row.value)]));
}

function countByKstDay(timestamps: Date[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const at of timestamps) {
    const day = isoDate(kstCalendarDate(at));
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return counts;
}
