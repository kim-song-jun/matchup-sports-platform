'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { Download, Table2, BarChart3 } from 'lucide-react';
import { AdminButton, AdminLinkButton } from '@/components/admin/admin-button';
import { AdminEmpty } from '@/components/admin/admin-empty';
import { AdminKpiGridSkeleton, AdminTableSkeleton } from '@/components/admin/admin-skeleton';
import { AdminPageHeader } from '@/components/admin/admin-page-header';
import { MetricsFunnel } from '@/components/admin/metrics/metrics-funnel';
import { MetricsLineChart, type LineSeries } from '@/components/admin/metrics/metrics-line-chart';
import { MetricsTable, TableValue, type MetricsTableColumn } from '@/components/admin/metrics/metrics-table';
import { useAdminMetrics } from '@/hooks/use-admin-metrics';
import { V1ApiError } from '@/lib/api-client';
import { formatAdminKstDateTime, formatKstMonthDaySlash, formatKstWeekday, formatMonthDay } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { ADMIN_METRICS_PERIODS, type AdminMetricsDay, type AdminMetricsPeriod, type AdminMetricsResponse } from '@/types/admin-metrics';
import {
  biggestDropOff,
  buildFunnel,
  buildMetricsCsv,
  buildWeeklyRows,
  dayApplicationsTotal,
  downloadCsv,
  formatCount,
  formatPercent,
  metricsCsvFilename,
  pointChange,
  readRatePercent,
  relativeChange,
  type FunnelStep,
  type MetricChange,
  type WeeklyRow,
} from './metrics-model';

const DEFAULT_PERIOD: AdminMetricsPeriod = 30;

function hasAnyRecord(daily: readonly AdminMetricsDay[]): boolean {
  return daily.some(
    (day) =>
      day.activeUsers !== null ||
      Object.values(day.applications).some((value) => value !== null) ||
      Object.values(day.signup).some((value) => value !== null) ||
      Object.values(day.notifications).some((value) => value !== null),
  );
}

function rangeLabel(from: string, to: string): string {
  return `${formatMonthDay(from) ?? from} ~ ${formatMonthDay(to) ?? to}`;
}

// ── 조각 ───────────────────────────────────────────────────────────────────

function PeriodSwitch({ value, onChange }: { value: AdminMetricsPeriod; onChange: (days: AdminMetricsPeriod) => void }) {
  return (
    <div role="group" aria-label="집계 기간" className="tm-on-tint inline-flex rounded-control bg-[var(--surface-soft)] p-1">
      {ADMIN_METRICS_PERIODS.map((period) => {
        const selected = period === value;
        return (
          <button
            key={period}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(period)}
            className={[
              'relative tm-admin-hit min-h-[var(--admin-control-h,36px)] rounded-chip px-3 text-[length:var(--font-size-label)] transition-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]',
              selected
                ? 'bg-[var(--card-surface)] font-semibold text-[var(--text-strong)]'
                : 'font-medium text-[var(--text-muted)] hover:text-[var(--text-strong)]',
            ].join(' ')}
          >
            {period}일
          </button>
        );
      })}
    </div>
  );
}

function ChangeLine({ change, unit, versus }: { change: MetricChange | null; unit: '%' | '%p'; versus: string }) {
  if (change === null) {
    return <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{versus}과 비교할 기록이 아직 없어요</p>;
  }
  if (change.direction === 'flat') {
    return (
      <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
        <span className="font-semibold text-[var(--text-body)]">변화 없어요</span> · {versus}과 같아요
      </p>
    );
  }
  const up = change.direction === 'up';
  return (
    <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
      <span className={`font-semibold ${up ? 'text-[var(--green700)]' : 'text-[var(--red700)]'}`}>
        <span aria-hidden="true">{up ? '▲' : '▼'}</span> {change.amount}
        {unit}
        <span className="sr-only"> {up ? '늘었어요' : '줄었어요'}</span>
      </span>{' '}
      {versus}보다
    </p>
  );
}

function KpiTile({ label, value, change, unit = '%', versus, note }: { label: string; value: string; change: MetricChange | null; unit?: '%' | '%p'; versus: string; note?: string }) {
  return (
    <div className="flex flex-col gap-2 bg-[var(--card-surface)] p-4 md:p-5">
      <p className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">{label}</p>
      <p className="text-[length:var(--font-size-heading)] font-bold leading-none tracking-[-0.03em] text-[var(--text-strong)] md:text-[length:var(--font-size-kpi)]">
        <TableValue text={value} />
      </p>
      <ChangeLine change={change} unit={unit} versus={versus} />
      {note && <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{note}</p>}
    </div>
  );
}

function ChartCard({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
      <h2 id={headingId} className="text-[length:var(--font-size-body)] font-semibold text-[var(--text-strong)]">
        {title}
      </h2>
      <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{description}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-3 text-[length:var(--font-size-caption)] leading-relaxed text-[var(--text-muted)]">{children}</p>;
}

function weekLabel(row: WeeklyRow): string {
  const start = formatKstMonthDaySlash(row.weekStart) ?? row.weekStart;
  if (row.status === 'inProgress') return `${start} 주 (진행 중, ${row.dayCount}일)`;
  if (row.status === 'partial') return `${start} 주 (${row.dayCount}일만)`;
  return `${start} 주`;
}

// ── 본문 ───────────────────────────────────────────────────────────────────

function MetricsBody({ data, tableView, refreshing }: { data: AdminMetricsResponse; tableView: boolean; refreshing: boolean }) {
  const { current, previous, daily } = data;
  const versus = `직전 ${data.days}일`;

  const labels = useMemo(
    () => ({
      axis: daily.map((day) => formatKstMonthDaySlash(day.date) ?? day.date),
      title: daily.map((day) => `${formatMonthDay(day.date) ?? day.date} (${formatKstWeekday(day.date) ?? ''})`),
    }),
    [daily],
  );
  const weeklyRows = useMemo(() => buildWeeklyRows(daily), [daily]);
  const funnel = useMemo(() => buildFunnel(current.signup), [current.signup]);
  const dropOff = biggestDropOff(funnel);
  const readRate = readRatePercent(current.notifications.sent, current.notifications.read);
  const previousReadRate = readRatePercent(previous.notifications.sent, previous.notifications.read);
  const dailyRate = useMemo(() => daily.map((day) => readRatePercent(day.notifications.sent, day.notifications.read)), [daily]);
  const newestFirst = useMemo(() => [...daily].reverse(), [daily]);
  const dayName = (day: AdminMetricsDay) => `${formatMonthDay(day.date) ?? day.date} (${formatKstWeekday(day.date) ?? ''})`;

  const applicationSeries: LineSeries[] = [
    { key: 'match', label: '매치', tone: 'blue', values: daily.map((day) => day.applications.match) },
    { key: 'teamMatch', label: '팀매치', tone: 'orange', values: daily.map((day) => day.applications.teamMatch) },
    { key: 'tournament', label: '대회', tone: 'purple', values: daily.map((day) => day.applications.tournament) },
  ];

  const activeColumns: MetricsTableColumn<AdminMetricsDay>[] = [
    { key: 'date', header: '날짜', sortValue: (day) => day.date, render: dayName },
    { key: 'active', header: '활성 사용자', numeric: true, sortValue: (day) => day.activeUsers, render: (day) => <TableValue text={formatCount(day.activeUsers)} /> },
  ];
  const funnelColumns: MetricsTableColumn<FunnelStep>[] = [
    { key: 'step', header: '단계', sortValue: (step) => step.label, render: (step) => step.label },
    { key: 'count', header: '인원', numeric: true, sortValue: (step) => step.count, render: (step) => <TableValue text={formatCount(step.count)} /> },
    {
      key: 'share',
      header: '가입 완료 대비',
      numeric: true,
      sortValue: (step) => step.share,
      render: (step) => <TableValue text={step.share === null ? '–' : `${Math.round(step.share * 100)}%`} />,
    },
  ];
  const applicationColumns: MetricsTableColumn<AdminMetricsDay>[] = [
    { key: 'date', header: '날짜', sortValue: (day) => day.date, render: dayName },
    { key: 'match', header: '매치', numeric: true, sortValue: (day) => day.applications.match, render: (day) => <TableValue text={formatCount(day.applications.match)} /> },
    { key: 'teamMatch', header: '팀매치', numeric: true, sortValue: (day) => day.applications.teamMatch, render: (day) => <TableValue text={formatCount(day.applications.teamMatch)} /> },
    { key: 'tournament', header: '대회', numeric: true, sortValue: (day) => day.applications.tournament, render: (day) => <TableValue text={formatCount(day.applications.tournament)} /> },
    { key: 'total', header: '합계', numeric: true, sortValue: (day) => dayApplicationsTotal(day), render: (day) => <TableValue text={formatCount(dayApplicationsTotal(day))} /> },
  ];
  const notificationColumns: MetricsTableColumn<AdminMetricsDay>[] = [
    { key: 'date', header: '날짜', sortValue: (day) => day.date, render: dayName },
    { key: 'sent', header: '보낸 알림', numeric: true, sortValue: (day) => day.notifications.sent, render: (day) => <TableValue text={formatCount(day.notifications.sent)} /> },
    { key: 'read', header: '읽은 알림', numeric: true, sortValue: (day) => day.notifications.read, render: (day) => <TableValue text={formatCount(day.notifications.read)} /> },
    {
      key: 'rate',
      header: '읽음률',
      numeric: true,
      sortValue: (day) => readRatePercent(day.notifications.sent, day.notifications.read),
      render: (day) => <TableValue text={formatPercent(readRatePercent(day.notifications.sent, day.notifications.read))} />,
    },
  ];
  const weeklyColumns: MetricsTableColumn<WeeklyRow>[] = [
    { key: 'week', header: '주 시작', sortValue: (row) => row.weekStart, render: weekLabel },
    { key: 'active', header: '평균 활성', numeric: true, sortValue: (row) => row.activeAverage, render: (row) => <TableValue text={formatCount(row.activeAverage)} /> },
    { key: 'signup', header: '가입 완료', numeric: true, sortValue: (row) => row.signupCompleted, render: (row) => <TableValue text={formatCount(row.signupCompleted)} /> },
    { key: 'first', header: '첫 신청', numeric: true, sortValue: (row) => row.firstApplication, render: (row) => <TableValue text={formatCount(row.firstApplication)} /> },
    { key: 'apps', header: '신청 합', numeric: true, sortValue: (row) => row.applicationsTotal, render: (row) => <TableValue text={formatCount(row.applicationsTotal)} /> },
    { key: 'rate', header: '알림 읽음률', numeric: true, sortValue: (row) => row.readRate, render: (row) => <TableValue text={formatPercent(row.readRate)} /> },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div
        className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--list-row-border)] bg-[var(--list-row-border)] lg:grid-cols-4"
        role="group"
        aria-label={`${rangeLabel(current.from, current.to)} 요약`}
      >
        <KpiTile
          label="하루 평균 활성 사용자"
          value={formatCount(current.activeUsersAverage)}
          change={relativeChange(current.activeUsersAverage, previous.activeUsersAverage)}
          versus={versus}
        />
        <KpiTile
          label="가입 완료"
          value={formatCount(current.signup.completed)}
          change={relativeChange(current.signup.completed, previous.signup.completed)}
          versus={versus}
        />
        <KpiTile
          label="신청 (3종 합)"
          value={formatCount(current.applications.total)}
          change={relativeChange(current.applications.total, previous.applications.total)}
          versus={versus}
          note="매치·팀매치·대회"
        />
        <KpiTile
          label="알림 열람률"
          value={formatPercent(readRate)}
          change={pointChange(readRate, previousReadRate)}
          unit="%p"
          versus={versus}
          note="앱 안 알림 기준 · 푸시는 기록 전"
        />
      </div>

      <ChartCard title="하루 활성 사용자" description="그날 로그인 상태로 한 번이라도 쓴 회원 수예요.">
        {tableView ? (
          <MetricsTable caption="하루 활성 사용자 표" columns={activeColumns} rows={newestFirst} getKey={(day) => day.date} scrollable />
        ) : (
          <MetricsLineChart
            title={`지난 ${data.days}일 하루 활성 사용자`}
            series={[{ key: 'active', label: '활성 사용자', tone: 'blue', values: daily.map((day) => day.activeUsers) }]}
            xLabels={labels.axis}
            pointTitles={labels.title}
            formatValue={(value) => `${value.toLocaleString('ko-KR')}명`}
            referenceLine={current.activeUsersAverage === null ? null : { value: current.activeUsersAverage, label: `평균 ${current.activeUsersAverage.toLocaleString('ko-KR')}` }}
            area
            refreshing={refreshing}
          />
        )}
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="가입 퍼널" description="이 기간에 계정을 만든 회원이 지금까지 어디까지 갔는지예요. 비율은 가입 완료 대비예요.">
          {tableView ? (
            <MetricsTable caption="가입 퍼널 표" columns={funnelColumns} rows={funnel} getKey={(step) => step.key} />
          ) : (
            <MetricsFunnel rows={funnel} baseLabel="가입 완료" refreshing={refreshing} />
          )}
          <Note>
            {dropOff
              ? `가장 큰 이탈: ${dropOff.from.label} → ${dropOff.to.label} (${formatCount(dropOff.from.count)} → ${formatCount(dropOff.to.count)}). `
              : ''}
            최근에 가입한 회원은 아직 다음 단계로 가는 중이라 낮게 보일 수 있어요.
          </Note>
        </ChartCard>

        <ChartCard title="일별 신청 수" description="신청한 시각 기준이고, 취소·철회된 신청도 포함해요.">
          {tableView ? (
            <MetricsTable caption="일별 신청 수 표" columns={applicationColumns} rows={newestFirst} getKey={(day) => day.date} scrollable />
          ) : (
            <MetricsLineChart
              title="일별 신청 수"
              series={applicationSeries}
              xLabels={labels.axis}
              pointTitles={labels.title}
              formatValue={(value) => `${value.toLocaleString('ko-KR')}건`}
              refreshing={refreshing}
            />
          )}
        </ChartCard>

        <ChartCard title="알림 열람률" description="보낸 앱 안 알림 중 읽은 비율이에요.">
          {tableView ? (
            <MetricsTable caption="알림 열람률 표" columns={notificationColumns} rows={newestFirst} getKey={(day) => day.date} scrollable />
          ) : (
            <MetricsLineChart
              title="일별 앱 안 알림 읽음률"
              series={[{ key: 'rate', label: '읽음률', tone: 'blue', values: dailyRate }]}
              xLabels={labels.axis}
              pointTitles={labels.title}
              formatValue={(value) => `${Math.round(value)}%`}
              formatTick={(value) => `${value}%`}
              minScaleMax={100}
              refreshing={refreshing}
            />
          )}
          <Note>
            푸시 열람은 아직 기록 전이라 앱 안 알림만 센 숫자예요. 보낸 알림이 없는 날은 빈칸이고, 최근 알림은 아직 읽는 중이라 낮게 보일 수 있어요.
          </Note>
        </ChartCard>

        <ChartCard title="주별 요약" description="월~일 주 단위 합계예요. CSV 로 내려받으면 일별 숫자 전체를 받아요.">
          <MetricsTable caption="주별 요약 표" columns={weeklyColumns} rows={weeklyRows} getKey={(row) => row.weekStart} />
          <Note>7일이 안 되는 주는 이 기간 안의 날짜만 합쳤어요.</Note>
        </ChartCard>
      </div>
    </div>
  );
}

// ── 화면 ───────────────────────────────────────────────────────────────────

export function MetricsClient() {
  const [days, setDays] = useState<AdminMetricsPeriod>(DEFAULT_PERIOD);
  const [tableView, setTableView] = useState(false);
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useAdminMetrics(days);

  const forbidden = isError && error instanceof V1ApiError && error.statusCode === 403;
  const records = data ? hasAnyRecord(data.daily) : false;

  const description = data
    ? `${rangeLabel(data.current.from, data.current.to)} · 어제까지 집계예요 · 매일 00:10에 갱신해요`
    : '어제까지 집계한 사용자 활동 숫자예요';

  if (forbidden) {
    return (
      <>
        <AdminPageHeader eyebrow="운영" title="사용자 지표" />
        <AdminEmpty
          title="지표를 볼 수 없는 계정이에요"
          description="지표는 최고운영자와 운영 권한 계정만 볼 수 있어요. 필요하면 최고운영자에게 권한을 요청해 주세요."
          action={
            <AdminLinkButton href="/admin" variant="secondary" size="sm">
              대시보드로 돌아가기
            </AdminLinkButton>
          }
        />
      </>
    );
  }

  return (
    <>
      <AdminPageHeader eyebrow="운영" title="사용자 지표" description={description} />
      <div className="mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <PeriodSwitch value={days} onChange={setDays} />
        <AdminButton
          size="sm"
          variant="secondary"
          aria-pressed={tableView}
          icon={tableView ? <BarChart3 size={14} aria-hidden="true" /> : <Table2 size={14} aria-hidden="true" />}
          onClick={() => setTableView((prev) => !prev)}
        >
          {tableView ? '차트로 보기' : '표로 보기'}
        </AdminButton>
        <AdminButton
          size="sm"
          variant="secondary"
          icon={<Download size={14} aria-hidden="true" />}
          // 기간을 바꾸는 동안에는 직전 기간 데이터가 남아 있어, 선택한 기간과 다른 파일이 나가지 않게 막는다.
          disabled={!data || !records || isPlaceholderData}
          onClick={() => data && downloadCsv(metricsCsvFilename(data), buildMetricsCsv(data.daily))}
        >
          CSV 내려받기
        </AdminButton>
        {data && (
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {data.aggregatedAt ? `마지막 집계 ${formatAdminKstDateTime(data.aggregatedAt)}` : '아직 집계된 기록이 없어요'}
          </p>
        )}
      </div>

      {isPending ? (
        <div aria-busy="true" aria-label="지표를 불러오는 중이에요">
          <AdminKpiGridSkeleton count={4} />
          <AdminTableSkeleton rows={6} cols={4} />
        </div>
      ) : isError || !data ? (
        <AdminEmpty
          role="alert"
          title="지표를 불러오지 못했어요"
          description={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
          action={
            <AdminButton variant="secondary" size="sm" onClick={() => void refetch()}>
              다시 시도하기
            </AdminButton>
          }
        />
      ) : !records ? (
        <AdminEmpty
          title="아직 집계된 지표가 없어요"
          description="매일 00:10에 어제 숫자를 계산해요. 첫 집계가 끝나면 이곳에서 볼 수 있어요."
        />
      ) : (
        <MetricsBody data={data} tableView={tableView} refreshing={isPlaceholderData} />
      )}
    </>
  );
}
