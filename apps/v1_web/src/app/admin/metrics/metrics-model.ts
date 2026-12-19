import type {
  AdminMetricsDay,
  AdminMetricsResponse,
  AdminMetricsSignup,
  MetricCount,
} from '@/types/admin-metrics';

/**
 * 지표 화면의 계산 규칙. 값이 없는 날(null)은 0 이 아니라 "기록 없음"이라 합계·평균에서 빠지고,
 * 전부 없으면 결과도 null 이다 — 서버 집계(admin-metrics.service)와 같은 규칙이다.
 */

export function sumKnown(values: readonly MetricCount[]): MetricCount {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

export function averageKnown(values: readonly MetricCount[]): MetricCount {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? Math.round(known.reduce((total, value) => total + value, 0) / known.length) : null;
}

/** 읽음률(%). 보낸 알림이 없거나 기록이 없으면 null — 0% 가 아니다. */
export function readRatePercent(sent: MetricCount, read: MetricCount): number | null {
  if (sent === null || read === null || sent <= 0) return null;
  return (read / sent) * 100;
}

export function formatCount(value: MetricCount): string {
  return value === null ? '–' : value.toLocaleString('ko-KR');
}

export function formatPercent(value: number | null): string {
  return value === null ? '–' : `${Math.round(value)}%`;
}

export type ChangeDirection = 'up' | 'down' | 'flat';

export interface MetricChange {
  direction: ChangeDirection;
  /** 증감 크기. 건수는 %, 읽음률은 %p 다. 방향은 `direction` 이 따로 가진다. */
  amount: number;
}

function directionOf(delta: number): ChangeDirection {
  if (delta > 0) return 'up';
  if (delta < 0) return 'down';
  return 'flat';
}

/** 직전 기간 대비 증감(%). 직전 값이 없거나 0 이면 비율을 낼 수 없어 null. */
export function relativeChange(current: MetricCount, previous: MetricCount): MetricChange | null {
  if (current === null || previous === null || previous === 0) return null;
  const percent = Math.round(((current - previous) / previous) * 100);
  return { direction: directionOf(percent), amount: Math.abs(percent) };
}

/** 두 비율의 차이(%p). */
export function pointChange(current: number | null, previous: number | null): MetricChange | null {
  if (current === null || previous === null) return null;
  const points = Math.round(current) - Math.round(previous);
  return { direction: directionOf(points), amount: Math.abs(points) };
}

// ── 가입 퍼널 ──────────────────────────────────────────────────────────────

export type FunnelStepKey = keyof AdminMetricsSignup;

export interface FunnelStep {
  key: FunnelStepKey;
  label: string;
  count: MetricCount;
  /** 가입 완료 대비 비율(0~1). 기준이 없거나 0 이면 null. */
  share: number | null;
}

const FUNNEL_LABELS: ReadonlyArray<{ key: FunnelStepKey; label: string }> = [
  { key: 'completed', label: '가입 완료' },
  { key: 'onboardingCompleted', label: '온보딩 완료' },
  { key: 'firstApplication', label: '첫 신청' },
];

export function buildFunnel(signup: AdminMetricsSignup): FunnelStep[] {
  const base = signup.completed;
  return FUNNEL_LABELS.map(({ key, label }) => {
    const count = signup[key];
    return { key, label, count, share: count !== null && base !== null && base > 0 ? count / base : null };
  });
}

export interface FunnelDropOff {
  from: FunnelStep;
  to: FunnelStep;
  lost: number;
}

/** 이웃한 두 단계 사이에서 잃은 사람이 가장 많은 곳. 잃은 사람이 없으면 null. */
export function biggestDropOff(steps: readonly FunnelStep[]): FunnelDropOff | null {
  let worst: FunnelDropOff | null = null;
  for (let index = 1; index < steps.length; index += 1) {
    const from = steps[index - 1];
    const to = steps[index];
    if (from.count === null || to.count === null) continue;
    const lost = from.count - to.count;
    if (lost > 0 && (worst === null || lost > worst.lost)) worst = { from, to, lost };
  }
  return worst;
}

// ── 주별 요약 ──────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

function utcMs(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

/** 'YYYY-MM-DD' 가 속한 주의 월요일. 날짜 문자열 그대로 UTC 로 계산하므로 브라우저 시간대와 무관하다. */
export function mondayOf(date: string): string {
  const ms = utcMs(date);
  const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
  return new Date(ms - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}

export type WeekStatus = 'full' | 'inProgress' | 'partial';

export interface WeeklyRow {
  /** 그 주의 월요일. */
  weekStart: string;
  /** 이 기간 안에서 실제로 합친 일수(1~7). */
  dayCount: number;
  /** full: 7일 모두 · inProgress: 마지막 날이 일요일 전이라 아직 진행 중인 주 · partial: 기간이 주 중간에서 시작. */
  status: WeekStatus;
  activeAverage: MetricCount;
  signupCompleted: MetricCount;
  firstApplication: MetricCount;
  applicationsTotal: MetricCount;
  readRate: number | null;
}

export function dayApplicationsTotal(day: AdminMetricsDay): MetricCount {
  return sumKnown([day.applications.match, day.applications.teamMatch, day.applications.tournament]);
}

/** 월~일 주 단위 합계. 가장 최근 주가 맨 앞이다. */
export function buildWeeklyRows(daily: readonly AdminMetricsDay[]): WeeklyRow[] {
  const lastDate = daily[daily.length - 1]?.date;
  const weeks = new Map<string, AdminMetricsDay[]>();
  for (const day of daily) {
    const start = mondayOf(day.date);
    const bucket = weeks.get(start);
    if (bucket) bucket.push(day);
    else weeks.set(start, [day]);
  }
  return [...weeks.entries()]
    .map(([weekStart, days]): WeeklyRow => {
      const status: WeekStatus =
        days.length === 7 ? 'full' : days[days.length - 1].date === lastDate ? 'inProgress' : 'partial';
      return {
        weekStart,
        dayCount: days.length,
        status,
        activeAverage: averageKnown(days.map((day) => day.activeUsers)),
        signupCompleted: sumKnown(days.map((day) => day.signup.completed)),
        firstApplication: sumKnown(days.map((day) => day.signup.firstApplication)),
        applicationsTotal: sumKnown(days.map(dayApplicationsTotal)),
        readRate: readRatePercent(
          sumKnown(days.map((day) => day.notifications.sent)),
          sumKnown(days.map((day) => day.notifications.read)),
        ),
      };
    })
    .sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1));
}

// ── CSV ────────────────────────────────────────────────────────────────────

const CSV_HEADER = [
  '날짜',
  '활성 사용자',
  '매치 신청',
  '팀매치 신청',
  '대회 신청',
  '가입 완료',
  '온보딩 완료',
  '첫 신청',
  '알림 발송',
  '알림 읽음',
  '알림 읽음률(%)',
] as const;

function csvCell(value: MetricCount | string): string {
  return value === null ? '' : String(value);
}

/** 일별 원본 그대로. 기록이 없는 칸은 0 이 아니라 빈 칸이다. 셀은 날짜·숫자뿐이라 따옴표 처리가 필요 없다. */
export function buildMetricsCsv(daily: readonly AdminMetricsDay[]): string {
  const rows = daily.map((day) => {
    const rate = readRatePercent(day.notifications.sent, day.notifications.read);
    return [
      day.date,
      day.activeUsers,
      day.applications.match,
      day.applications.teamMatch,
      day.applications.tournament,
      day.signup.completed,
      day.signup.onboardingCompleted,
      day.signup.firstApplication,
      day.notifications.sent,
      day.notifications.read,
      rate === null ? null : Math.round(rate * 10) / 10,
    ].map(csvCell);
  });
  return [CSV_HEADER as readonly string[], ...rows].map((row) => row.join(',')).join('\r\n');
}

export function metricsCsvFilename(response: Pick<AdminMetricsResponse, 'current'>): string {
  const { from, to } = response.current;
  return `teameet-metrics-${from}_${to}.csv`;
}

/** Excel 이 UTF-8 로 읽도록 앞에 BOM 을 붙여 내려받는다(없으면 한글 머리글이 깨진다). */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([String.fromCharCode(0xfeff), csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
