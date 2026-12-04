'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ListOrdered,
  MessageSquareText,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useV1AdminHubInbox, useV1AdminOpsSummary, useV1AdminOverview } from '@/hooks/use-v1-api';
import { AdminKpiGridSkeleton, AdminStatusPill } from '@/components/admin';
import { adminActionLabel, adminTargetTypeLabel } from '@/lib/admin-labels';
import { extractErrorMessage } from '@/lib/error-message';
import { adminLiveBase, resultsHref } from '@/lib/tournament-live-routes';
import type { V1AdminHubTournamentCount } from '@/types/api';

// ── Date helpers ──────────────────────────────────────────────────────────
function formatRelativeTime(dateStr: string): string {
  try {
    const ts = new Date(dateStr).getTime();
    if (Number.isNaN(ts)) return dateStr; // unparseable → show raw, not "NaN일 전"
    const diff = Date.now() - ts;
    if (diff < 0) return '방금 전'; // future (clock skew) → clamp, not "-5분 전"
    const minutes = Math.floor(diff / 60_000);
    if (minutes < 1) return '방금 전';
    if (minutes < 60) return `${minutes}분 전`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}시간 전`;
    const days = Math.floor(hours / 24);
    return `${days}일 전`;
  } catch {
    return dateStr;
  }
}

// ── Descriptors ───────────────────────────────────────────────────────────
interface WarningItem {
  key: string;
  label: string;
  value: number;
  tone: 'warning' | 'danger';
  href: string;
  sub?: string;
}

type DashboardViewTab = 'today' | 'overview';
type TodoQueueTab = 'all' | 'registrations' | 'results';

interface UnifiedTodoRow {
  key: string;
  kind: 'registrations' | 'results';
  tagLabel: string;
  tournamentId: string;
  title: string;
  count: number;
  href: string;
  linkLabel: string;
}

/**
 * 빠른 실행 4열 카드 (POSCO-MDS QuickActionsRow 패턴).
 * 운영자가 가장 자주 진입하는 4개 목적지를 1클릭 카드로 노출한다.
 */
function QuickActionsRow({
  pendingRegistrations,
  pendingInquiries,
  tournamentsInProgress,
}: {
  pendingRegistrations?: number;
  pendingInquiries?: number;
  tournamentsInProgress?: number;
}) {
  const actions = [
    {
      key: 'ops',
      href: '/admin/ops/tournaments',
      icon: Activity,
      label: '현장 운영 콘솔',
      desc:
        typeof tournamentsInProgress === 'number'
          ? `진행 중 대회 ${tournamentsInProgress}개 보드 열기`
          : '진행 중 대회 · 구장 보드 열기',
    },
    {
      key: 'registrations',
      href: '/admin/tournaments',
      icon: ClipboardCheck,
      label: '신청 승인 처리',
      desc:
        typeof pendingRegistrations === 'number'
          ? `미승인 대회 신청 ${pendingRegistrations}건 검토`
          : '대회별 참가 신청 목록 보기',
    },
    {
      key: 'leagues',
      href: '/admin/league-matches',
      icon: ListOrdered,
      label: '정규 리그 관리',
      desc: '일정 보드 · 템플릿 · 순위표 관리',
    },
    {
      key: 'inquiries',
      href: '/admin/inquiries',
      icon: MessageSquareText,
      label: '문의 인박스',
      desc:
        typeof pendingInquiries === 'number'
          ? `미답변 사용자 문의 ${pendingInquiries}건 확인`
          : '미답변 사용자 문의 바로가기',
    },
  ];

  return (
    <section aria-label="빠른 작업" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
      {actions.map((action) => {
        const Icon = action.icon;
        return (
          <Link
            key={action.key}
            href={action.href}
            className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] px-4 py-3.5 shadow-[var(--shadow-card)] hover:border-blue-300 hover:bg-[var(--card-surface-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 min-h-[64px]"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--blue50)] text-[var(--blue700)]">
              <Icon size={18} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)] truncate">
                {action.label}
              </span>
              <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)] truncate mt-0.5">
                {action.desc}
              </span>
            </span>
          </Link>
        );
      })}
    </section>
  );
}

/**
 * 대회별 미승인 신청 · 결과 확정 대기를 단일 SectionHeader + 탭 카드로 통합한다.
 */
function UnifiedTournamentQueueCard({
  registrationRows,
  resultRows,
}: {
  registrationRows: V1AdminHubTournamentCount[];
  resultRows: V1AdminHubTournamentCount[];
}) {
  const [tab, setTab] = useState<TodoQueueTab>('all');

  const items: UnifiedTodoRow[] = [
    ...registrationRows.map((row) => ({
      key: `reg-${row.tournamentId}`,
      kind: 'registrations' as const,
      tagLabel: '미승인 신청',
      tournamentId: row.tournamentId,
      title: row.title || '(제목 없음)',
      count: row.count,
      href: `/admin/tournaments/${row.tournamentId}/registrations`,
      linkLabel: '신청 관리',
    })),
    ...resultRows.map((row) => ({
      key: `res-${row.tournamentId}`,
      kind: 'results' as const,
      tagLabel: '결과 확정',
      tournamentId: row.tournamentId,
      title: row.title || '(제목 없음)',
      count: row.count,
      href: resultsHref(adminLiveBase(row.tournamentId)),
      linkLabel: '결과 확정',
    })),
  ];

  if (items.length === 0) return null;

  const visibleItems = tab === 'all' ? items : items.filter((item) => item.kind === tab);

  const tabs: { key: TodoQueueTab; label: string; count: number }[] = [
    { key: 'all', label: '전체', count: items.length },
    { key: 'registrations', label: '미승인 신청', count: registrationRows.length },
    { key: 'results', label: '결과 확정 대기', count: resultRows.length },
  ];

  return (
    <section
      aria-label="대회별 대기 항목"
      className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] shadow-[var(--shadow-card)] overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-[var(--border)]">
        <div className="min-w-0">
          <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)] flex items-center gap-2">
            <span>대회별 대기 항목</span>
            <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] tabular-nums">
              {items.length}
            </span>
          </h2>
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mt-0.5">
            처리가 필요한 대회를 누르면 해당 운영 탭으로 바로 이동해요.
          </p>
        </div>
        <div role="tablist" aria-label="대회별 대기 분류" className="flex items-center gap-1 rounded-xl bg-[var(--surface-soft)] p-1">
          {tabs.map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.key)}
                className={[
                  'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-[length:var(--font-size-caption)] font-semibold transition-colors',
                  'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                  active
                    ? 'bg-[var(--card-surface)] text-[var(--text-strong)] shadow-[var(--shadow-card)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-strong)]',
                ].join(' ')}
              >
                <span>{item.label}</span>
                <span className="tabular-nums opacity-80">{item.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {visibleItems.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
            선택한 분류에 대기 중인 대회가 없어요.
          </p>
        </div>
      ) : (
        <ul>
          {visibleItems.map((row) => (
            <li
              key={row.key}
              className="flex items-center gap-3 px-5 py-3 border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--card-surface-muted)] transition-colors"
            >
              <span
                className={[
                  'shrink-0 rounded-md px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold',
                  row.kind === 'registrations'
                    ? 'bg-[var(--tint-orange)] text-[var(--orange700)]'
                    : 'bg-[var(--tint-red)] text-[var(--red700)]',
                ].join(' ')}
              >
                {row.tagLabel}
              </span>
              <span className="flex-1 min-w-0 truncate text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">
                {row.title}
              </span>
              <span className="shrink-0 rounded-full bg-[var(--surface-soft)] px-2.5 py-0.5 text-[length:var(--font-size-caption)] font-bold tabular-nums text-[var(--text-strong)]">
                {row.count}건
              </span>
              <Link
                href={row.href}
                aria-label={`${row.title} ${row.linkLabel}`}
                className="shrink-0 inline-flex items-center gap-0.5 min-h-[44px] px-2 text-[length:var(--font-size-label)] font-semibold text-[var(--blue700)] hover:underline transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
              >
                {row.linkLabel}
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * 할 일 섹션 — 데스크톱 1.7fr 왼쪽 주 작업 공간.
 * R1 색 규율에 맞춰 대기 건수 KPI 3종은 차분한 무채색 분할 카드에 굵은 tabular 숫자로 표시한다.
 */
function InboxSection({
  data,
  isPending,
  isError,
  error,
  refetch,
}: {
  data: ReturnType<typeof useV1AdminHubInbox>['data'];
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}) {
  const totalTodo =
    (data?.pendingRegistrations.total ?? 0) +
    (data?.resultReviewPending.total ?? 0) +
    (data?.pendingInquiries ?? 0);

  return (
    <section aria-label="할 일" className="tm-content-enter">
      {isPending ? (
        <AdminKpiGridSkeleton count={3} />
      ) : isError ? (
        <div className="p-4 bg-[var(--red50)] border border-[var(--tint-red-border)] rounded-2xl flex items-center gap-3">
          <p className="text-[length:var(--font-size-body-sm)] text-[var(--red700)] flex-1">
            {extractErrorMessage(error, '할 일 목록을 불러오지 못했어요.')}
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="text-[length:var(--font-size-body-sm)] text-[var(--red700)] font-semibold underline underline-offset-2 min-h-[44px] px-2 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
          >
            다시 시도
          </button>
        </div>
      ) : !data ? null : (
        <div className="flex flex-col gap-4">
          {/* Monochrome 3-Column KPI Strip (R1: 대기 숫자는 무채색, 경고와 분리) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)]">
            {[
              {
                key: 'reg',
                label: '미승인 대회 신청',
                value: data.pendingRegistrations.total,
                hint:
                  data.pendingRegistrations.tournaments.length > 0
                    ? `${data.pendingRegistrations.tournaments.length}개 대회 대기 중`
                    : '대기 중인 신청 없음',
                href: '/admin/tournaments',
                cta: '대회 목록 →',
                ariaLabel: `미승인 대회 신청: ${data.pendingRegistrations.total}건`,
              },
              {
                key: 'res',
                label: '결과 확정 대기',
                value: data.resultReviewPending.total,
                hint:
                  data.resultReviewPending.tournaments.length > 0
                    ? `${data.resultReviewPending.tournaments.length}개 대회 확정 필요`
                    : '확정 대기 경기 없음',
                href: '/admin/ops/tournaments',
                cta: '현장 운영 →',
                ariaLabel: `결과 확정 대기: ${data.resultReviewPending.total}건`,
              },
              {
                key: 'inq',
                label: '미답변 문의',
                value: data.pendingInquiries,
                hint: data.pendingInquiries > 0 ? '답변 대기 중' : '모두 답변 완료',
                href: '/admin/inquiries',
                cta: '문의 열기 →',
                ariaLabel: `미답변 문의: ${data.pendingInquiries}건`,
              },
            ].map((kpi) => (
              <Link
                key={kpi.key}
                href={kpi.href}
                aria-label={kpi.ariaLabel}
                className="flex flex-col justify-between gap-2 px-5 py-4 hover:bg-[var(--card-surface-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]"
              >
                <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                  {kpi.label}
                </span>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[length:var(--font-size-heading)] font-bold tabular-nums text-[var(--text-strong)] leading-none">
                    {kpi.value.toLocaleString()}
                  </span>
                  <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)] whitespace-nowrap shrink-0">
                    {kpi.cta}
                  </span>
                </div>
                <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  {kpi.hint}
                </span>
              </Link>
            ))}
          </div>

          {totalTodo === 0 && (
            <div className="flex items-center gap-3 p-4 bg-[var(--green50)] border border-[var(--border)] rounded-2xl">
              <CheckCircle2 size={18} className="text-green-500 shrink-0" aria-hidden="true" />
              <p className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                지금은 처리할 일이 없어요.
              </p>
            </div>
          )}

          <UnifiedTournamentQueueCard
            registrationRows={data.pendingRegistrations.tournaments}
            resultRows={data.resultReviewPending.tournaments}
          />
        </div>
      )}
    </section>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────
export default function AdminOverviewPage() {
  const { data: inboxData, isPending: inboxPending, isError: inboxError, error: inboxErr, refetch: inboxRefetch } =
    useV1AdminHubInbox();
  const { data: overview, isPending, isError, refetch } = useV1AdminOverview();
  const {
    data: opsSummary,
    isPending: opsPending,
    isError: opsError,
    refetch: opsRefetch,
  } = useV1AdminOpsSummary();

  const [viewTab, setViewTab] = useState<DashboardViewTab>('today');
  const [showNormalAlerts, setShowNormalAlerts] = useState(false);

  const opsCountsReady = !opsPending && !opsError;
  const warningItems: WarningItem[] = [
    { key: 'suspended', label: '정지 회원', value: overview?.users.suspended ?? 0, tone: 'danger', href: '/admin/users?status=suspended' },
    { key: 'blocked', label: '차단 회원', value: overview?.users.blocked ?? 0, tone: 'danger', href: '/admin/users?status=blocked' },
    { key: 'withdrawal_pending', label: '탈퇴 대기', value: overview?.users.withdrawalPending ?? 0, tone: 'warning', href: '/admin/users?status=withdrawal_pending' },
    { key: 'cancelled', label: '취소 매치', value: overview?.matches.cancelled ?? 0, tone: 'warning', href: '/admin/matches?status=cancelled' },
    ...(opsCountsReady
      ? [
          { key: 'push', label: '웹 푸시 실패', value: opsSummary?.pushFailures5m ?? 0, tone: 'warning' as const, href: '/admin/monitoring?tab=push', sub: '최근 5분' },
          { key: 'sms', label: 'SMS · 인증 실패', value: opsSummary?.smsFailures5m ?? 0, tone: 'warning' as const, href: '/admin/monitoring?tab=sms', sub: '최근 5분' },
        ]
      : []),
  ];

  const activeWarnings = warningItems.filter((item) => item.value > 0);
  const zeroWarnings = warningItems.filter((item) => item.value === 0);

  const handleRefreshAll = () => {
    void inboxRefetch();
    void refetch();
    void opsRefetch();
  };

  return (
    <div className="flex flex-col gap-4">
      {/* ── Hero header + Primary creation actions ────────────────────────── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[length:var(--font-size-heading)] font-bold text-[var(--text-strong)] leading-tight">
            대시보드
          </h1>
          <p className="mt-1 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
            미승인 신청 · 결과 확정 · 현장 이상 항목을 우선순위로 모았어요.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/admin/league-matches/new"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] hover:bg-[var(--card-surface-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            새 정규 리그
          </Link>
          <Link
            href="/admin/tournaments/new"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--button-fill-primary)] px-4 text-[length:var(--font-size-label)] font-semibold text-[var(--button-text-primary)] hover:bg-[var(--blue600)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <Plus size={16} aria-hidden="true" />
            새 대회 만들기
          </Link>
        </div>
      </div>

      {/* ── 1-line Live Context Status Strip (LIMS Style) ─────────────────── */}
      <div
        aria-label="실시간 운영 상태 요약"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 py-2 shadow-[var(--shadow-card)]"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[length:var(--font-size-caption)] text-[var(--text-body)]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-strong)]">
            <span
              className={`h-2 w-2 rounded-full ${isError || opsError ? 'bg-[var(--orange500)]' : 'bg-[var(--green600)]'}`}
              aria-hidden="true"
            />
            {isError || opsError ? '일부 지표 확인 필요' : '실시간 운영 정상'}
          </span>
          {!inboxPending && !inboxError && inboxData && (
            <Link
              href="/admin/tournaments?status=in_progress"
              aria-label={`진행중 대회: ${inboxData.tournamentsInProgress}개`}
              className="inline-flex items-center gap-1 font-semibold text-[var(--blue700)] hover:underline focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
            >
              <span>진행중 대회</span>
              <span className="tabular-nums font-bold">{inboxData.tournamentsInProgress}개</span>
            </Link>
          )}
          {!isPending && !isError && overview && (
            <>
              <span className="tabular-nums">
                활성 매치 <strong className="font-semibold text-[var(--text-strong)]">{overview.matches.recruiting ?? 0}건</strong>
              </span>
              {overview.matches.cancelled > 0 && (
                <Link
                  href="/admin/matches?status=cancelled"
                  className="tabular-nums font-semibold text-[var(--orange700)] hover:underline"
                >
                  취소 매치 {overview.matches.cancelled}건
                </Link>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          onClick={handleRefreshAll}
          aria-label="대시보드 새로고침"
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <RefreshCw size={13} aria-hidden="true" />
          <span>새로고침</span>
        </button>
      </div>

      {/* ── View Switcher Tabs (오늘의 운영 | 플랫폼 전체 현황) ────────────── */}
      <div className="flex items-center justify-between border-b border-[var(--border)]">
        <div role="tablist" aria-label="대시보드 보기" className="flex items-center gap-1">
          {(
            [
              { key: 'today', label: '오늘의 운영' },
              { key: 'overview', label: '플랫폼 전체 현황' },
            ] as const
          ).map((item) => {
            const active = viewTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setViewTab(item.key)}
                className={[
                  'min-h-[44px] px-3.5 text-[length:var(--font-size-body-sm)] font-semibold border-b-2 -mb-px transition-colors',
                  'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                  active
                    ? 'border-[var(--blue500)] text-[var(--blue700)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-strong)]',
                ].join(' ')}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {viewTab === 'today' ? (
        <>
          <QuickActionsRow
            pendingRegistrations={inboxData?.pendingRegistrations.total}
            pendingInquiries={inboxData?.pendingInquiries}
            tournamentsInProgress={inboxData?.tournamentsInProgress}
          />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(320px,1fr)] lg:items-start">
            {/* ── 왼쪽 1.7fr 주 작업 공간: 할 일 KPI + 대회별 통합 대기열 ─── */}
            <div className="min-w-0">
              <InboxSection
                data={inboxData}
                isPending={inboxPending}
                isError={inboxError}
                error={inboxErr}
                refetch={inboxRefetch}
              />
            </div>

            {/* ── 오른쪽 1fr 보조 레일: 이상·경보 + 플랫폼 현황 + 최근 활동 ── */}
            <div className="min-w-0 flex flex-col gap-4">
              {!isPending && !isError && (
                <section
                  aria-label="주의 필요 항목"
                  className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)]"
                >
                  <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-[var(--border)]">
                    <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
                      이상 · 경보
                    </h2>
                    <span
                      className={[
                        'rounded-full px-2.5 py-0.5 text-[length:var(--font-size-caption)] font-bold tabular-nums',
                        activeWarnings.length > 0
                          ? 'bg-[var(--tint-orange)] text-[var(--orange700)]'
                          : 'bg-[var(--green50)] text-[var(--green700)]',
                      ].join(' ')}
                    >
                      {activeWarnings.length > 0 ? `주의 ${activeWarnings.length}건` : '정상'}
                    </span>
                  </div>

                  {opsError && (
                    <div
                      role="alert"
                      className="m-3 flex flex-wrap items-center gap-3 p-3.5 bg-[var(--red50)] border border-[var(--tint-red-border)] rounded-xl"
                    >
                      <AlertTriangle size={18} className="text-[var(--red700)] shrink-0" aria-hidden="true" />
                      <p className="flex-1 min-w-[180px] text-[length:var(--font-size-caption)] text-[var(--red700)]">
                        운영 실패 지표(웹 푸시 · SMS)를 불러오지 못했어요. 아래 상태에는 반영되지 않았어요.
                      </p>
                      <button
                        type="button"
                        onClick={() => void opsRefetch()}
                        className="text-[length:var(--font-size-caption)] text-[var(--red700)] font-semibold underline underline-offset-2 min-h-[44px] px-2 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                      >
                        다시 시도
                      </button>
                    </div>
                  )}

                  {activeWarnings.length === 0 ? (
                    <div className="flex items-center gap-3 m-3 p-3.5 bg-[var(--green50)] border border-[var(--border)] rounded-xl">
                      <CheckCircle2 size={17} className="text-green-500 shrink-0" aria-hidden="true" />
                      <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]">
                        지금은 조치가 필요한 항목이 없어요.
                      </p>
                    </div>
                  ) : (
                    <ul>
                      {activeWarnings.map((item) => (
                        <li key={item.key} className="border-b border-[var(--border)] last:border-b-0">
                          <Link
                            href={item.href}
                            aria-label={item.sub ? `${item.label}(${item.sub}): ${item.value}건` : `${item.label}: ${item.value}건`}
                            className="flex min-h-[48px] items-center justify-between gap-3 px-5 py-2.5 hover:bg-[var(--card-surface-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]"
                          >
                            <div className="min-w-0">
                              <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">{item.label}</span>
                              {item.sub ? (
                                <span className="ml-1.5 text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{item.sub}</span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={[
                                  'rounded-full px-2.5 py-0.5 text-[length:var(--font-size-caption)] font-bold tabular-nums',
                                  item.tone === 'danger'
                                    ? 'bg-[var(--tint-red)] text-[var(--red700)]'
                                    : 'bg-[var(--tint-orange)] text-[var(--orange700)]',
                                ].join(' ')}
                              >
                                {item.value}건
                              </span>
                              <ArrowRight size={13} className="text-[var(--text-muted)]" aria-hidden="true" />
                            </div>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}

                  {/* FoldedEmpty — 0건 정상 지표는 1줄로 접어 두고 필요 시 펼쳐 본다 */}
                  {zeroWarnings.length > 0 && (
                    <div className="border-t border-[var(--border)]">
                      <button
                        type="button"
                        aria-expanded={showNormalAlerts}
                        onClick={() => setShowNormalAlerts((prev) => !prev)}
                        className="flex w-full min-h-[44px] items-center justify-between gap-2 px-5 py-2 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)] hover:bg-[var(--card-surface-muted)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]"
                      >
                        <span>{showNormalAlerts ? '정상 항목 접기' : `정상 항목 ${zeroWarnings.length}건 보기`}</span>
                        {showNormalAlerts ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                      </button>
                      {showNormalAlerts && (
                        <ul
                          aria-label="정상 상태 지표"
                          className="grid grid-cols-2 gap-2 border-t border-[var(--border)] bg-[var(--surface-soft)] p-3"
                        >
                          {zeroWarnings.map((item) => (
                            <li key={item.key}>
                              <Link
                                href={item.href}
                                className="flex min-h-[44px] items-center justify-between gap-2 rounded-lg bg-[var(--card-surface)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                              >
                                <span className="truncate">{item.label}</span>
                                <span className="tabular-nums font-semibold">0</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* ── 플랫폼 현황 통합 카드 ─────────────────────────────────── */}
              <section
                aria-label="플랫폼 현황"
                className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)]"
              >
                <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-[var(--border)]">
                  <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">현황</h2>
                  <Link
                    href="/admin/monitoring"
                    className="inline-flex items-center gap-0.5 text-[length:var(--font-size-caption)] text-[var(--blue700)] font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                  >
                    모니터링
                    <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                </div>
                {isPending ? (
                  <div className="p-4">
                    <AdminKpiGridSkeleton count={4} />
                  </div>
                ) : isError ? (
                  <div className="m-3 p-4 bg-[var(--red50)] border border-[var(--tint-red-border)] rounded-xl flex items-center gap-3">
                    <p className="text-[length:var(--font-size-body-sm)] text-[var(--red700)] flex-1">현황 데이터를 불러오지 못했어요.</p>
                    <button
                      type="button"
                      onClick={() => refetch()}
                      className="text-[length:var(--font-size-body-sm)] text-[var(--red700)] font-semibold underline underline-offset-2 min-h-[44px] px-2 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                    >
                      다시 시도
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2">
                    {[
                      { label: '활성 회원', value: overview?.users.active ?? 0, unit: '명', href: '/admin/users?status=active' },
                      { label: '활성 매치', value: overview?.matches.recruiting ?? 0, unit: '건', href: '/admin/matches?status=recruiting' },
                      { label: '활성 팀', value: overview?.teams.active ?? 0, unit: '개', href: '/admin/teams?status=active' },
                      { label: '모집 중 팀매치', value: overview?.teamMatches.recruiting ?? 0, unit: '건', href: '/admin/team-matches?status=recruiting' },
                    ].map((stat, idx) => (
                      <Link
                        key={stat.label}
                        href={stat.href}
                        aria-label={`${stat.label}: ${stat.value}${stat.unit}`}
                        className={[
                          'flex flex-col justify-between gap-1 px-5 py-4 hover:bg-[var(--card-surface-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
                          idx % 2 === 0 ? 'border-r border-[var(--border)]' : '',
                          idx < 2 ? 'border-b border-[var(--border)]' : '',
                        ].join(' ')}
                      >
                        <span className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">{stat.label}</span>
                        <span className="text-[length:var(--font-size-subhead)] font-bold tabular-nums text-[var(--text-strong)]">
                          {stat.value.toLocaleString()}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </section>

              {/* ── 최근 운영 활동 통합 카드 ──────────────────────────────── */}
              {!isPending && !isError && (
                <section
                  aria-label="최근 운영 활동"
                  className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] shadow-[var(--shadow-card)] overflow-hidden"
                >
                  <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
                    <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">최근 운영 활동</h2>
                    <Link
                      href="/admin/monitoring?tab=audit"
                      className="flex items-center gap-0.5 text-[length:var(--font-size-caption)] text-[var(--blue700)] font-semibold hover:underline transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded min-h-[44px] px-1"
                    >
                      전체 보기
                      <ArrowRight size={12} aria-hidden="true" />
                    </Link>
                  </div>

                  {!overview?.recentActions?.length ? (
                    <div className="py-8 text-center">
                      <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">최근 운영 활동이 없어요.</p>
                    </div>
                  ) : (
                    <ul role="list">
                      {overview.recentActions.map((action) => (
                        <li
                          key={action.actionLogId}
                          className="flex items-center gap-3 px-5 py-3 border-b border-[var(--border)] last:border-0"
                        >
                          <AdminStatusPill status={action.targetType} label={adminTargetTypeLabel(action.targetType)} />
                          <span className="flex-1 min-w-0 text-[length:var(--font-size-label)] font-medium text-[var(--text-body)] truncate">
                            {adminActionLabel(action.actionType)}
                          </span>
                          <time
                            dateTime={action.createdAt}
                            className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] shrink-0 tabular-nums"
                          >
                            {formatRelativeTime(action.createdAt)}
                          </time>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          </div>
        </>
      ) : (
        /* ── Tab 2: 플랫폼 전체 현황 ──────────────────────────────────────── */
        <div className="flex flex-col gap-5">
          <section
            aria-label="플랫폼 핵심 지표"
            className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)] overflow-hidden"
          >
            {[
              { label: '활성 회원', value: overview?.users.active ?? 0, href: '/admin/users?status=active' },
              { label: '활성 팀', value: overview?.teams.active ?? 0, href: '/admin/teams?status=active' },
              { label: '활성 매치', value: overview?.matches.recruiting ?? 0, href: '/admin/matches?status=recruiting' },
              { label: '진행중 대회', value: inboxData?.tournamentsInProgress ?? 0, href: '/admin/tournaments?status=in_progress' },
              { label: '모집 중 팀매치', value: overview?.teamMatches.recruiting ?? 0, href: '/admin/team-matches?status=recruiting' },
            ].map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="flex flex-col gap-1 px-5 py-4 hover:bg-[var(--card-surface-muted)] transition-colors"
              >
                <span className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">{item.label}</span>
                <span className="text-[length:var(--font-size-heading)] font-bold tabular-nums text-[var(--text-strong)]">
                  {item.value.toLocaleString()}
                </span>
              </Link>
            ))}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section
              aria-label="전체 상태 점검표"
              className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)] overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
                <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">시스템 · 이상 지표 전체</h2>
                <Link href="/admin/monitoring" className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)] hover:underline">
                  모니터링 콘솔 →
                </Link>
              </div>
              <ul>
                {warningItems.map((item) => (
                  <li key={item.key} className="border-b border-[var(--border)] last:border-b-0">
                    <Link
                      href={item.href}
                      className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-[var(--card-surface-muted)] transition-colors"
                    >
                      <span className="text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">
                        {item.label}
                        {item.sub ? <span className="ml-1.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">({item.sub})</span> : null}
                      </span>
                      <span
                        className={[
                          'rounded-full px-2.5 py-0.5 text-[length:var(--font-size-caption)] font-bold tabular-nums',
                          item.value > 0
                            ? item.tone === 'danger'
                              ? 'bg-[var(--tint-red)] text-[var(--red700)]'
                              : 'bg-[var(--tint-orange)] text-[var(--orange700)]'
                            : 'bg-[var(--surface-soft)] text-[var(--text-muted)]',
                        ].join(' ')}
                      >
                        {item.value}건
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>

            <section
              aria-label="최근 감사 로그"
              className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)] overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
                <h2 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">최근 감사 로그</h2>
                <Link href="/admin/monitoring?tab=audit" className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)] hover:underline">
                  전체 보기 →
                </Link>
              </div>
              {!overview?.recentActions?.length ? (
                <div className="py-10 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
                  최근 운영 활동이 없어요.
                </div>
              ) : (
                <ul>
                  {overview.recentActions.map((action) => (
                    <li
                      key={action.actionLogId}
                      className="flex items-center gap-3 px-5 py-3 border-b border-[var(--border)] last:border-0"
                    >
                      <AdminStatusPill status={action.targetType} label={adminTargetTypeLabel(action.targetType)} />
                      <span className="flex-1 min-w-0 text-[length:var(--font-size-label)] font-medium text-[var(--text-body)] truncate">
                        {adminActionLabel(action.actionType)}
                      </span>
                      <time dateTime={action.createdAt} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] tabular-nums">
                        {formatRelativeTime(action.createdAt)}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
