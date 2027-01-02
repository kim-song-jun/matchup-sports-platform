'use client';

import { AlertCircle } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useV1AdminOpsLauncher } from '@/hooks/admin/use-v1-admin-console';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { formatAdminKstDateTime } from '@/lib/date-utils';
import {
  AdminButton,
  AdminDataTable,
  AdminEmpty,
  AdminFilterBar,
  AdminLeagueStatePill,
  AdminLinkButton,
  AdminListSkeleton,
  AdminStatusPill,
  leagueStatePillLabel,
} from '@/components/admin';
import { formatDayLabel, kstDayKey } from '@/components/tournament-live/ops-board-model';
import type { V1AdminOpsLauncherItem } from '@/types/api';
import { tournamentStatusLabel } from '@/lib/v1-status-labels';

/**
 * 운영 진입 목록의 한 행 — 대회와 리그가 같은 표에 섞여 나온다.
 *
 * `status` 는 저장 상태 그대로라 대회와 리그가 같은 필터를 쓴다. 알약은 대회가 `tournamentStatusLabel`,
 * 리그가 `AdminLeagueStatePill` 로 그린다.
 */
type OpsRow = V1AdminOpsLauncherItem & { readonly key: string };

const KIND_LABEL: Record<OpsRow['kind'], string> = { tournament: '대회', league: '리그' };

type OpsStatusFilter = '' | 'in_progress' | 'open' | 'scheduled' | 'completed' | 'on_hold';

const OPS_STATUS_FILTER_OPTIONS: Array<{ value: OpsStatusFilter; label: string }> = [
  { value: '', label: '전체' },
  { value: 'in_progress', label: '진행 중' },
  { value: 'open', label: '모집 중' },
  { value: 'scheduled', label: '예정' },
  { value: 'completed', label: '완료' },
  { value: 'on_hold', label: '보류' },
];

/** 운영 보드처럼 「완료」는 취소를 뺀다. 리그 취소는 따로 없어 남은 행은 종료로 묶는다(`leagueLifecycleLabel`). */
function matchesStatusFilter(row: OpsRow, filter: OpsStatusFilter): boolean {
  if (filter === '') return true;
  if (filter === 'scheduled') return row.status === 'draft' || row.status === 'closed';
  if (filter === 'completed') return row.status === 'completed' || (row.kind === 'league' && row.status === 'cancelled');
  return row.status === filter;
}

function OpsTable({ rows, empty }: { rows: OpsRow[]; empty: string }) {
  const router = useRouter();
  return (
    <AdminDataTable<OpsRow>
      tableId="ops-tournaments"
      rows={rows}
      keyExtractor={(row) => row.key}
      tableMaxWidth="max-w-none"
      fitContainer
      stickyActions={false}
      onRowClick={(row) => router.push(`/admin/live/${encodeURIComponent(row.id)}/operations`)}
      rowClickLabel={(row) => `${row.title} 운영 보드 열기`}
      actionsHeader="다음 할 일"
      renderMobileCard={(row) => (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {row.kind === 'league' ? (
                <AdminLeagueStatePill state={row.state} status={row.status} />
              ) : (
                <AdminStatusPill status={row.status} label={tournamentStatusLabel(row.status)} />
              )}
              <span
                className={[
                  'inline-flex shrink-0 rounded-md px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold',
                  row.kind === 'league' ? 'bg-[var(--tint-blue)] text-[var(--blue700)]' : 'bg-[var(--surface-soft)] text-[var(--text-muted)]',
                ].join(' ')}
              >
                {KIND_LABEL[row.kind]}
              </span>
            </div>
            <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
              {row.startsAt ? formatAdminKstDateTime(row.startsAt) : '미정'}
            </span>
          </div>
          <p
            className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]"
            title={row.title}
          >
            {row.title}
          </p>
          {row.venue ? (
            <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
              {row.venue}
            </p>
          ) : null}
        </div>
      )}
      columns={[
        {
          key: 'status',
          header: '상태',
          width: 'w-[104px]',
          sortValue: (row) => (row.kind === 'league' ? leagueStatePillLabel(row.state, row.status) : tournamentStatusLabel(row.status)),
          render: (row) =>
            row.kind === 'league' ? (
              <AdminLeagueStatePill state={row.state} status={row.status} />
            ) : (
              <AdminStatusPill status={row.status} label={tournamentStatusLabel(row.status)} />
            ),
        },
        {
          key: 'title',
          header: '대회·리그',
          sortValue: (row) => row.title,
          render: (row) => (
            <div className="min-w-0">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className={[
                    'inline-flex shrink-0 rounded-md px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold',
                    row.kind === 'league' ? 'bg-[var(--tint-blue)] text-[var(--blue700)]' : 'bg-[var(--surface-soft)] text-[var(--text-muted)]',
                  ].join(' ')}
                >
                  {KIND_LABEL[row.kind]}
                </span>
                <span
                  className="block truncate font-medium text-[var(--text-strong)]"
                  title={row.title}
                >
                  {row.title}
                </span>
              </span>
              {row.venue ? <span className="block truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{row.venue}</span> : null}
            </div>
          ),
        },
        {
          key: 'schedule',
          header: '시작 일정',
          width: 'w-[168px]',
          sortValue: (row) => row.startsAt ?? null,
          render: (row) => <span className="whitespace-nowrap text-[var(--text-muted)]">{row.startsAt ? formatAdminKstDateTime(row.startsAt) : '미정'}</span>,
        },
      ]}
      renderActions={(row) => (
        <AdminLinkButton
          href={`/admin/live/${encodeURIComponent(row.id)}/operations`}
          variant="accent"
          size="sm"
          aria-label={`${row.title} 운영 보드 열기`}
        >
          운영 보드 열기
        </AdminLinkButton>
      )}
      empty={<AdminEmpty title={empty} />}
      skeletonRows={3}
    />
  );
}

/**
 * 대회·리그 현장 운영 런처. 서버(`GET /admin/ops/launcher`)가 단일 SQL `EXISTS` 로 모든 진행 가능 대회·리그의
 * 오늘 경기 유무를 상한 없이 판정해 돌려주므로 1회 요청으로 화면을 완성한다.
 * 오늘 경기가 있는 곳이 하나뿐이면 곧장 그 운영 보드를 열고, 「다른 대회 고르기」(`?pick=1`)로 왔을 때는 머문다.
 */
export function TournamentOpsPickerClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const todayHeadingId = useId();
  const allHeadingId = useId();
  const [fallbackTodayKey] = useState(() => kstDayKey(new Date().toISOString()));
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<OpsStatusFilter>('');
  const autoOpened = useRef(false);

  const launcher = useV1AdminOpsLauncher();
  const settled = !launcher.isPending;
  const todayKey = launcher.data?.todayKey ?? fallbackTodayKey;

  const rows = useMemo<OpsRow[]>(
    () => (launcher.data?.items ?? []).map((item) => ({ ...item, key: `${item.kind}:${item.id}` })),
    [launcher.data?.items],
  );
  const todayRows = useMemo(() => rows.filter((row) => row.hasTodayGame), [rows]);
  const soleTodayId = todayRows.length === 1 ? todayRows[0].id : null;

  const pick = searchParams.get('pick') === '1';
  useEffect(() => {
    if (autoOpened.current || pick || !settled || launcher.isError || soleTodayId === null) return;
    autoOpened.current = true;
    router.replace(`/admin/live/${encodeURIComponent(soleTodayId)}/operations`);
  }, [pick, settled, launcher.isError, soleTodayId, router]);

  const needle = search.trim().toLowerCase();
  const matches = (row: OpsRow) => needle === '' || row.title.toLowerCase().includes(needle);
  const shownToday = todayRows.filter(matches);
  const shownAll = rows.filter((row) => matches(row) && matchesStatusFilter(row, statusFilter));

  if (launcher.isError) {
    return (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)]">
        <AdminEmpty
          role="alert"
          icon={<AlertCircle size={40} className="text-[var(--red700)]" />}
          title="오류가 발생했어요"
          description={extractOperatorErrorMessage(launcher.error, '대회·리그 목록을 불러오지 못했어요.')}
          action={
            <AdminButton variant="secondary" size="sm" onClick={() => void launcher.refetch()}>
              다시 시도하기
            </AdminButton>
          }
        />
      </div>
    );
  }

  const runnableCount = rows.filter((row) => row.runnable).length;

  return (
    <div className="tm-content-enter flex flex-col gap-5">
      {/* ── Option A Ops Summary Strip (monochrome hairline) ────────────────── */}
      <div className="grid grid-cols-3 divide-x divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card-surface)]">
        <div className="px-3.5 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">오늘 경기</p>
          <p className="mt-0.5 text-[length:var(--font-size-subhead)] font-bold tabular-nums text-[var(--text-strong)]">
            {settled ? `${todayRows.length}곳` : '—'}
          </p>
        </div>
        <div className="px-3.5 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">운영 가능</p>
          <p className="mt-0.5 text-[length:var(--font-size-subhead)] font-bold tabular-nums text-[var(--text-strong)]">
            {settled ? `${runnableCount}곳` : '—'}
          </p>
        </div>
        <div className="px-3.5 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">전체 대회·리그</p>
          <p className="mt-0.5 text-[length:var(--font-size-subhead)] font-bold tabular-nums text-[var(--text-strong)]">
            {settled ? `${rows.length}곳` : '—'}
          </p>
        </div>
      </div>

      <section aria-labelledby={todayHeadingId} className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={todayHeadingId} className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
            오늘 경기 있는 대회·리그{settled ? ` ${shownToday.length}` : ''}
          </h2>
          <span className="text-[length:var(--font-size-caption)] tabular-nums text-[var(--text-muted)]">{`${todayKey.slice(0, 4)}. ${formatDayLabel(todayKey)}`}</span>
        </div>
        {!settled ? (
          <AdminListSkeleton rows={2} />
        ) : shownToday.length === 0 ? (
          <p className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-4 text-[length:var(--font-size-label)] text-[var(--text-muted)]">
            오늘 경기가 있는 대회·리그가 없어요.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {shownToday.map((row) => (
              <div
                key={row.key}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[var(--green600)] shrink-0" aria-hidden="true" />
                    {row.kind === 'league' ? (
                      <AdminLeagueStatePill state={row.state} status={row.status} />
                    ) : (
                      <AdminStatusPill status={row.status} label={tournamentStatusLabel(row.status)} />
                    )}
                    <span
                      className={[
                        'inline-flex shrink-0 rounded-md px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold',
                        row.kind === 'league' ? 'bg-[var(--tint-blue)] text-[var(--blue700)]' : 'bg-[var(--surface-soft)] text-[var(--text-muted)]',
                      ].join(' ')}
                    >
                      {KIND_LABEL[row.kind]}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]" title={row.title}>
                    {row.title}
                  </p>
                  <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
                    {row.venue ? `${row.venue} · ` : ''}
                    {row.startsAt ? formatAdminKstDateTime(row.startsAt) : '미정'}
                  </p>
                </div>
                <AdminLinkButton
                  href={`/admin/live/${encodeURIComponent(row.id)}/operations`}
                  variant="primary"
                  size="sm"
                  aria-label={`${row.title} 운영 보드 열기`}
                  className="shrink-0"
                >
                  운영 보드 열기
                </AdminLinkButton>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby={allHeadingId} className="flex flex-col gap-2.5">
        <h2 id={allHeadingId} className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
          전체{settled ? ` ${shownAll.length}` : ''}
        </h2>
        <AdminFilterBar
          searchLabel="대회·리그 이름으로 찾기"
          searchPlaceholder="대회·리그 이름으로 찾기"
          searchValue={search}
          onSearchChange={setSearch}
          statusGroupLabel="상태 필터"
          statusOptions={OPS_STATUS_FILTER_OPTIONS}
          activeStatus={statusFilter}
          onStatusChange={(value) => setStatusFilter(value as OpsStatusFilter)}
        />
        {settled ? <OpsTable rows={shownAll} empty="찾는 대회·리그가 없어요" /> : <AdminListSkeleton rows={5} />}
      </section>
    </div>
  );
}
