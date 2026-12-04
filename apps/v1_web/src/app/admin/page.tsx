'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import { useV1AdminHubInbox, useV1AdminOpsSummary, useV1AdminOverview } from '@/hooks/use-v1-api';
import {
  AdminKpiCard,
  AdminKpiGridSkeleton,
  AdminPageHeader,
  AdminStatusPill,
} from '@/components/admin';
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


// ── Warning item descriptor ───────────────────────────────────────────────
interface WarningItem {
  key: string;
  label: string;
  value: number;
  tone: 'warning' | 'danger';
  href: string;
  sub?: string;
}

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
 * 대회별 미승인 신청 · 결과 확정 대기를 한 카드의 탭으로 통합해 중복 카드와 세로 낭비를 줄인다.
 * 기본 '전체' 탭에서는 두 대기열을 함께 보여 기존 딥링크 접근성을 그대로 유지한다.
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
      className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-3 border-b border-[var(--border)]">
        <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
          대회별 대기 항목
        </h3>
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
                    ? 'bg-[var(--card-surface)] text-[var(--text-strong)] shadow-xs'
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
              className="flex items-center gap-3 px-5 py-3 border-b border-[var(--border)] last:border-b-0"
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
              <span className="flex-1 min-w-0 truncate text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">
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
 * 할 일 섹션 — 데스크톱 2컬럼 왼쪽 주 작업 공간.
 * 3개 핵심 처리 KPI + 진행중 대회 요약 링크 + 통합 대기열 탭을 둔다.
 */
function InboxSection() {
  const { data, isPending, isError, error, refetch } = useV1AdminHubInbox();

  const totalTodo =
    (data?.pendingRegistrations.total ?? 0) +
    (data?.resultReviewPending.total ?? 0) +
    (data?.pendingInquiries ?? 0);

  return (
    <section aria-label="할 일" className="tm-content-enter">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">할 일</h2>
        {!isPending && !isError && data && (
          <Link
            href="/admin/tournaments?status=in_progress"
            aria-label={`진행중 대회: ${data.tournamentsInProgress}개`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <span>진행중 대회</span>
            <span className="tabular-nums font-bold text-[var(--text-strong)]">{data.tournamentsInProgress}개</span>
            <ArrowRight size={12} aria-hidden="true" />
          </Link>
        )}
      </div>
      {isPending ? (
        <AdminKpiGridSkeleton count={3} />
      ) : isError ? (
        <div className="p-4 bg-[var(--red50)] border border-[var(--tint-red-border)] rounded-xl flex items-center gap-3">
          <p className="text-sm text-[var(--red700)] flex-1">
            {extractErrorMessage(error, '할 일 목록을 불러오지 못했어요.')}
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="text-sm text-[var(--red700)] font-semibold underline underline-offset-2 min-h-[44px] px-2 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
          >
            다시 시도
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <AdminKpiCard
              label="미승인 대회 신청"
              value={data.pendingRegistrations.total}
              tone={data.pendingRegistrations.total > 0 ? 'warning' : 'neutral'}
              href="/admin/tournaments"
              ariaLabel={`미승인 대회 신청: ${data.pendingRegistrations.total}건`}
            />
            <AdminKpiCard
              label="결과 확정 대기"
              value={data.resultReviewPending.total}
              tone={data.resultReviewPending.total > 0 ? 'warning' : 'neutral'}
              href="/admin/ops/tournaments"
              ariaLabel={`결과 확정 대기: ${data.resultReviewPending.total}건`}
            />
            <AdminKpiCard
              label="미답변 문의"
              value={data.pendingInquiries}
              tone={data.pendingInquiries > 0 ? 'warning' : 'neutral'}
              href="/admin/inquiries"
              ariaLabel={`미답변 문의: ${data.pendingInquiries}건`}
            />
          </div>

          {totalTodo === 0 && (
            <div className="flex items-center gap-3 p-4 bg-[var(--green50)] border border-green-100 rounded-xl">
              <CheckCircle2 size={18} className="text-green-500 shrink-0" aria-hidden="true" />
              <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]">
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
  const { data: overview, isPending, isError, refetch } = useV1AdminOverview();
  const {
    data: opsSummary,
    isPending: opsPending,
    isError: opsError,
    refetch: opsRefetch,
  } = useV1AdminOpsSummary();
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

  return (
    <>
      <AdminPageHeader
        title="대시보드"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)] lg:items-start">
        {/* ── 왼쪽 주 작업 공간: 할 일 + 대회별 통합 대기열 ───────────────── */}
        <div className="min-w-0">
          <InboxSection />
        </div>

        {/* ── 오른쪽 보조 레일: 이상·경보 + 플랫폼 현황 + 최근 운영 활동 ────── */}
        <div className="min-w-0 flex flex-col gap-5">
          {!isPending && !isError && (
            <section aria-label="주의 필요 항목">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">이상 · 경보</h2>
                {zeroWarnings.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={showNormalAlerts}
                    onClick={() => setShowNormalAlerts((prev) => !prev)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                  >
                    <span>{showNormalAlerts ? '정상 항목 접기' : `정상 항목 ${zeroWarnings.length}건 보기`}</span>
                    {showNormalAlerts ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                  </button>
                )}
              </div>

              {opsError && (
                <div
                  role="alert"
                  className="mb-3 flex flex-wrap items-center gap-3 p-4 bg-[var(--red50)] border border-[var(--tint-red-border)] rounded-xl"
                >
                  <AlertTriangle size={18} className="text-[var(--red700)] shrink-0" aria-hidden="true" />
                  <p className="flex-1 min-w-[200px] text-[length:var(--font-size-body-sm)] text-[var(--red700)]">
                    운영 실패 지표(웹 푸시 · SMS)를 불러오지 못했어요. 아래 상태에는 반영되지 않았어요.
                  </p>
                  <button
                    type="button"
                    onClick={() => void opsRefetch()}
                    className="text-sm text-[var(--red700)] font-semibold underline underline-offset-2 min-h-[44px] px-2 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                  >
                    다시 시도
                  </button>
                </div>
              )}

              {activeWarnings.length === 0 ? (
                <div className="flex items-center gap-3 p-4 bg-[var(--green50)] border border-green-100 rounded-xl">
                  <CheckCircle2 size={18} className="text-green-500 shrink-0" aria-hidden="true" />
                  <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]">지금은 조치가 필요한 항목이 없어요.</p>
                </div>
              ) : (
                <ul className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]">
                  {activeWarnings.map((item) => (
                    <li key={item.key} className="border-b border-[var(--border)] last:border-b-0">
                      <Link
                        href={item.href}
                        aria-label={item.sub ? `${item.label}(${item.sub}): ${item.value}건` : `${item.label}: ${item.value}건`}
                        className="flex min-h-[48px] items-center justify-between gap-3 px-4 py-2.5 hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]"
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

              {showNormalAlerts && zeroWarnings.length > 0 && (
                <ul
                  aria-label="정상 상태 지표"
                  className="mt-2 grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3"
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
            </section>
          )}

          {/* ── 플랫폼 현황 (quiet 2x2 unified strip) ────────────────────── */}
          <section aria-label="플랫폼 현황">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)] mb-3">현황</h2>
            {isPending ? (
              <AdminKpiGridSkeleton count={4} />
            ) : isError ? (
              <div className="p-4 bg-[var(--red50)] border border-[var(--tint-red-border)] rounded-xl flex items-center gap-3">
                <p className="text-sm text-[var(--red700)] flex-1">현황 데이터를 불러오지 못했어요.</p>
                <button
                  type="button"
                  onClick={() => refetch()}
                  className="text-sm text-[var(--red700)] font-semibold underline underline-offset-2 min-h-[44px] px-2 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                >
                  다시 시도
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]">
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
                      'flex flex-col justify-between gap-1 p-4 hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
                      idx % 2 === 0 ? 'border-r border-[var(--border)]' : '',
                      idx < 2 ? 'border-b border-[var(--border)]' : '',
                    ].join(' ')}
                  >
                    <span className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">{stat.label}</span>
                    <span className="text-[length:var(--font-size-title)] font-bold tabular-nums text-[var(--text-strong)]">
                      {stat.value.toLocaleString()}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* ── Recent actions panel ──────────────────────────────────────── */}
          {!isPending && !isError && (
            <section aria-label="최근 운영 활동" className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)]">
              <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
                <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">최근 운영 활동</h2>
                <Link
                  href="/admin/monitoring?tab=audit"
                  className="flex items-center gap-0.5 text-[length:var(--font-size-label)] text-[var(--blue700)] font-medium hover:underline transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded min-h-[44px] px-1"
                >
                  전체 보기
                  <ArrowRight size={13} aria-hidden="true" />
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
                      className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border)] last:border-0"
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
  );
}
