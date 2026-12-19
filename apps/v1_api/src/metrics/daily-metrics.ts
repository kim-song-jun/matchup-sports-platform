import { Prisma } from '@prisma/client';
import { KST_OFFSET_MS } from '../common/kst-datetime';

/** V1DailyMetric.key — 밤 배치가 쓰고 어드민 지표 API 가 읽는다. */
export const DAILY_METRIC_KEYS = {
  activeUsers: 'active_users',
  applicationsMatch: 'applications_match',
  applicationsTeamMatch: 'applications_team_match',
  applicationsTournament: 'applications_tournament',
  // 아래 셋은 그날 계정을 만든 회원 묶음(코호트)이 지금까지 어디까지 갔는지다. 날짜 = 계정 생성일.
  signupCompleted: 'signup_completed',
  onboardingCompleted: 'onboarding_completed',
  firstApplication: 'first_application',
  // 그날 만든 앱 안 알림과 그중 지금까지 읽힌 수.
  notificationsSent: 'notifications_sent',
  notificationsRead: 'notifications_read',
} as const;
export type DailyMetricKey = (typeof DAILY_METRIC_KEYS)[keyof typeof DAILY_METRIC_KEYS];

/** 회원별 일별 활동 기록 보관 기간(Q-retention=90d). 활성 사용자는 이 기간만 다시 센다. */
export const DAILY_ACTIVITY_RETENTION_DAYS = 90;

/** 활동 기록 밖 지표를 밤마다 다시 세는 기간 — API 최장 기간(90일)과 그 직전 같은 길이 기간. */
export const DAILY_METRICS_RECOMPUTE_DAYS = 180;

/** 시드·QA 계정 도메인. 운영자(V1AdminUser 행이 있는 계정)와 함께 모든 지표에서 뺀다. */
export const METRICS_EXCLUDED_EMAIL_SUFFIX = '@teameet.test';

/** 지표에 세는 회원. 아래 SQL 조각과 같은 조건이다 — 한쪽을 바꾸면 다른 쪽도 바꾼다. */
export const COUNTED_USER_WHERE: Prisma.V1UserWhereInput = {
  AND: [
    { adminUser: { is: null } },
    // email 이 null 인 계정(애플 등)은 NOT LIKE 가 null 이 되어 빠지므로 따로 넣는다.
    { OR: [{ email: null }, { NOT: { email: { endsWith: METRICS_EXCLUDED_EMAIL_SUFFIX } } }] },
  ],
};

export function countedUserSql(alias: 'u'): Prisma.Sql {
  const u = Prisma.raw(alias);
  return Prisma.sql`NOT EXISTS (SELECT 1 FROM v1_admin_users au WHERE au.user_id = ${u}.id)
    AND (${u}.email IS NULL OR ${u}.email NOT LIKE ${`%${METRICS_EXCLUDED_EMAIL_SUFFIX}`})`;
}

const DAY_MS = 24 * 60 * 60_000;

/** `@db.Date` 값(UTC 자정 Date)을 'YYYY-MM-DD' 로. */
export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** KST 날짜(UTC 자정 Date)가 시작되는 실제 시각. */
export function kstDateStartAt(date: Date): Date {
  return new Date(date.getTime() - KST_OFFSET_MS);
}
