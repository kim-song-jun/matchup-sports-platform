import { ForbiddenException, Injectable } from '@nestjs/common';
import { AdminContextService } from '../common/admin-context.service';
import { kstCalendarDate } from '../common/kst-datetime';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, DAILY_METRIC_KEYS, type DailyMetricKey, isoDate } from './daily-metrics';
import type { AdminMetricsPeriod } from './dto/admin-metrics-query.dto';

const DEFAULT_PERIOD: AdminMetricsPeriod = 30;

type Count = number | null;

export type AdminMetricsDay = {
  date: string;
  activeUsers: Count;
  applications: { match: Count; teamMatch: Count; tournament: Count };
  signup: { completed: Count; onboardingCompleted: Count; firstApplication: Count };
  notifications: { sent: Count; read: Count };
};

export type AdminMetricsSummary = {
  from: string;
  to: string;
  activeUsersAverage: Count;
  applications: { match: Count; teamMatch: Count; tournament: Count; total: Count };
  signup: { completed: Count; onboardingCompleted: Count; firstApplication: Count };
  notifications: { sent: Count; read: Count };
};

export type AdminMetricsResponse = {
  days: AdminMetricsPeriod;
  aggregatedAt: string | null;
  current: AdminMetricsSummary;
  previous: AdminMetricsSummary;
  daily: AdminMetricsDay[];
};

/**
 * 어드민 사용자 지표. 밤 배치가 만든 집계 표(V1DailyMetric)만 읽는다 — 회원·신청 원본 표를 열 때마다 훑지 않는다.
 * 값이 없는 날(배치 전, 활동 기록 시작 전)은 0 이 아니라 null 이다.
 */
@Injectable()
export class AdminMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
  ) {}

  async getMetrics(actorUserId: string, period?: AdminMetricsPeriod, now: Date = new Date()): Promise<AdminMetricsResponse> {
    const admin = await this.adminContext.getActiveAdmin(actorUserId);
    if (admin.adminRole === 'support') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '지표는 owner·ops 관리자만 볼 수 있어요.' });
    }
    const days = period ?? DEFAULT_PERIOD;
    const today = kstCalendarDate(now);
    const currentFrom = addDays(today, -days);
    const previousFrom = addDays(today, -2 * days);

    const rows = await this.prisma.v1DailyMetric.findMany({
      where: { date: { gte: previousFrom, lt: today } },
      select: { date: true, key: true, value: true, updatedAt: true },
    });
    const values = new Map<string, number>();
    let aggregatedAt: Date | null = null;
    for (const row of rows) {
      values.set(`${isoDate(row.date)}|${row.key}`, row.value);
      if (!aggregatedAt || row.updatedAt > aggregatedAt) aggregatedAt = row.updatedAt;
    }
    const dailyBetween = (from: Date, to: Date) => {
      const result: AdminMetricsDay[] = [];
      for (let day = from; day < to; day = addDays(day, 1)) result.push(dayOf(isoDate(day), values));
      return result;
    };

    const daily = dailyBetween(currentFrom, today);
    return {
      days,
      aggregatedAt: aggregatedAt?.toISOString() ?? null,
      current: summarize(daily),
      previous: summarize(dailyBetween(previousFrom, currentFrom)),
      daily,
    };
  }
}

function dayOf(date: string, values: Map<string, number>): AdminMetricsDay {
  const get = (key: DailyMetricKey): Count => values.get(`${date}|${key}`) ?? null;
  return {
    date,
    activeUsers: get(DAILY_METRIC_KEYS.activeUsers),
    applications: {
      match: get(DAILY_METRIC_KEYS.applicationsMatch),
      teamMatch: get(DAILY_METRIC_KEYS.applicationsTeamMatch),
      tournament: get(DAILY_METRIC_KEYS.applicationsTournament),
    },
    signup: {
      completed: get(DAILY_METRIC_KEYS.signupCompleted),
      onboardingCompleted: get(DAILY_METRIC_KEYS.onboardingCompleted),
      firstApplication: get(DAILY_METRIC_KEYS.firstApplication),
    },
    notifications: {
      sent: get(DAILY_METRIC_KEYS.notificationsSent),
      read: get(DAILY_METRIC_KEYS.notificationsRead),
    },
  };
}

function summarize(daily: AdminMetricsDay[]): AdminMetricsSummary {
  const sum = (pick: (day: AdminMetricsDay) => Count): Count => {
    const known = daily.map(pick).filter((value): value is number => value !== null);
    return known.length ? known.reduce((total, value) => total + value, 0) : null;
  };
  const activeDays = daily.filter((day) => day.activeUsers !== null).length;
  const activeTotal = sum((day) => day.activeUsers);
  const match = sum((day) => day.applications.match);
  const teamMatch = sum((day) => day.applications.teamMatch);
  const tournament = sum((day) => day.applications.tournament);
  const parts = [match, teamMatch, tournament].filter((value): value is number => value !== null);
  return {
    from: daily[0]?.date ?? '',
    to: daily[daily.length - 1]?.date ?? '',
    activeUsersAverage: activeTotal === null ? null : Math.round(activeTotal / activeDays),
    applications: { match, teamMatch, tournament, total: parts.length ? parts.reduce((a, b) => a + b, 0) : null },
    signup: {
      completed: sum((day) => day.signup.completed),
      onboardingCompleted: sum((day) => day.signup.onboardingCompleted),
      firstApplication: sum((day) => day.signup.firstApplication),
    },
    notifications: { sent: sum((day) => day.notifications.sent), read: sum((day) => day.notifications.read) },
  };
}
