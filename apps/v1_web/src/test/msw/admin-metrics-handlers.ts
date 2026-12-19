import { http, HttpResponse } from 'msw';
import {
  ADMIN_METRICS_PERIODS,
  type AdminMetricsDay,
  type AdminMetricsPeriod,
  type AdminMetricsResponse,
  type AdminMetricsSummary,
  type MetricCount,
} from '@/types/admin-metrics';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 샘플의 마지막 날(어제). 실제 API 는 호출 시점의 어제(KST)까지를 준다. */
export const ADMIN_METRICS_FIXTURE_LAST_DATE = '2026-12-18';
export const ADMIN_METRICS_FIXTURE_AGGREGATED_AT = '2026-12-18T15:10:03.000Z';

function shiftDate(date: string, offsetDays: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** 날짜 번호(0 = 샘플 기준 가장 오래된 날)로 만드는 결정적 샘플. 난수를 쓰지 않아 시험이 흔들리지 않는다. */
function sampleDay(date: string, index: number): AdminMetricsDay {
  const wave = Math.round(60 * Math.sin(index / 2));
  const completed = 30 + (index % 7) * 2;
  const onboardingCompleted = Math.round(completed * 0.75);
  const sent = 300 + (index % 5) * 10;
  return {
    date,
    activeUsers: 500 + wave,
    applications: { match: 16 + (index % 4), teamMatch: 5 + (index % 3), tournament: 2 + (index % 2) },
    signup: { completed, onboardingCompleted, firstApplication: Math.round(onboardingCompleted * 0.4) },
    notifications: { sent, read: Math.round(sent * 0.62) },
  };
}

function sumKnown(values: MetricCount[]): MetricCount {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

function summarize(daily: AdminMetricsDay[]): AdminMetricsSummary {
  const activeKnown = daily.filter((day) => day.activeUsers !== null);
  const activeTotal = sumKnown(daily.map((day) => day.activeUsers));
  const match = sumKnown(daily.map((day) => day.applications.match));
  const teamMatch = sumKnown(daily.map((day) => day.applications.teamMatch));
  const tournament = sumKnown(daily.map((day) => day.applications.tournament));
  return {
    from: daily[0]?.date ?? '',
    to: daily[daily.length - 1]?.date ?? '',
    activeUsersAverage: activeTotal === null ? null : Math.round(activeTotal / activeKnown.length),
    applications: { match, teamMatch, tournament, total: sumKnown([match, teamMatch, tournament]) },
    signup: {
      completed: sumKnown(daily.map((day) => day.signup.completed)),
      onboardingCompleted: sumKnown(daily.map((day) => day.signup.onboardingCompleted)),
      firstApplication: sumKnown(daily.map((day) => day.signup.firstApplication)),
    },
    notifications: {
      sent: sumKnown(daily.map((day) => day.notifications.sent)),
      read: sumKnown(daily.map((day) => day.notifications.read)),
    },
  };
}

/** `mutate` 로 일별 값을 고쳐(예: 특정 날을 null 로) 같은 규칙으로 current·previous 를 다시 만든다. */
export function buildAdminMetricsFixture(
  days: AdminMetricsPeriod,
  mutate?: (day: AdminMetricsDay, indexFromOldest: number) => AdminMetricsDay,
): AdminMetricsResponse {
  const all: AdminMetricsDay[] = [];
  for (let index = 0; index < days * 2; index += 1) {
    const day = sampleDay(shiftDate(ADMIN_METRICS_FIXTURE_LAST_DATE, index - days * 2 + 1), index);
    all.push(mutate ? mutate(day, index) : day);
  }
  const previous = all.slice(0, days);
  const daily = all.slice(days);
  return {
    days,
    aggregatedAt: ADMIN_METRICS_FIXTURE_AGGREGATED_AT,
    current: summarize(daily),
    previous: summarize(previous),
    daily,
  };
}

function requestedDays(request: Request): AdminMetricsPeriod | null {
  const raw = new URL(request.url).searchParams.get('days');
  if (raw === null) return 30;
  const parsed = Number(raw);
  return ADMIN_METRICS_PERIODS.find((period) => period === parsed) ?? null;
}

export const adminMetricsMswHandlers = [
  http.get('*/api/v1/admin/metrics', ({ request }) => {
    const days = requestedDays(request);
    if (days === null) {
      return HttpResponse.json(
        { status: 'error', statusCode: 400, code: 'VALIDATION_ERROR', message: '기간은 7·30·90일 중에서 골라 주세요.', timestamp: new Date().toISOString() },
        { status: 400 },
      );
    }
    return HttpResponse.json({ status: 'success', data: buildAdminMetricsFixture(days), timestamp: new Date().toISOString() });
  }),
];
