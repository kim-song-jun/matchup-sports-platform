/**
 * GET /admin/metrics 응답. 계약 정본은 docs/api/domains/admin-and-ops.md "사용자 지표".
 * 값이 없는 날(집계 전, 활동 기록 시작 전)은 0 이 아니라 null 이다.
 */
export const ADMIN_METRICS_PERIODS = [7, 30, 90] as const;
export type AdminMetricsPeriod = (typeof ADMIN_METRICS_PERIODS)[number];

export type MetricCount = number | null;

export interface AdminMetricsApplications {
  match: MetricCount;
  teamMatch: MetricCount;
  tournament: MetricCount;
}

export interface AdminMetricsSignup {
  completed: MetricCount;
  onboardingCompleted: MetricCount;
  firstApplication: MetricCount;
}

export interface AdminMetricsNotifications {
  sent: MetricCount;
  read: MetricCount;
}

export interface AdminMetricsDay {
  /** KST 달력 날짜 'YYYY-MM-DD'. */
  date: string;
  activeUsers: MetricCount;
  applications: AdminMetricsApplications;
  signup: AdminMetricsSignup;
  notifications: AdminMetricsNotifications;
}

export interface AdminMetricsSummary {
  from: string;
  to: string;
  activeUsersAverage: MetricCount;
  applications: AdminMetricsApplications & { total: MetricCount };
  signup: AdminMetricsSignup;
  notifications: AdminMetricsNotifications;
}

export interface AdminMetricsResponse {
  days: AdminMetricsPeriod;
  /** 가장 최근 집계 시각(ISO). 아직 집계된 행이 없으면 null. */
  aggregatedAt: string | null;
  current: AdminMetricsSummary;
  previous: AdminMetricsSummary;
  /** 오래된 날부터 어제(KST)까지 `days` 개. */
  daily: AdminMetricsDay[];
}
