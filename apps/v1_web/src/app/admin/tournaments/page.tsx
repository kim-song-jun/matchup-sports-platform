'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { Plus, Calendar, Clock, Users, Coins } from 'lucide-react';
import { useV1AdminTournaments } from '@/hooks/admin/use-v1-admin-tournaments';
import type { V1Tournament } from '@/types/api';
import { formatAdminKstDateTimeShort, formatEntryFee } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { tournamentStatusLabel } from '@/lib/v1-status-labels';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { MD_UP_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useAdminUrlListQuery } from '../use-admin-url-list-query';
import { useAdminVisibilityParam } from '../use-admin-visibility-param';
import {
  AdminButton,
  AdminPageHeader,
  AdminDataTable,
  AdminLinkButton,
  AdminRowMenu,
  AdminStatusPill,
  AdminDetailFilterRow,
  AdminListFilterBar,
  AdminEmpty,
  AdminTableSkeleton,
  AdminToasts,
  useAdminToast,
} from '@/components/admin';
import type { AdminToastVariant } from '@/components/admin/admin-toast';
import { AdminVisibilityFilter, adminVisibilityTags } from '@/components/admin/admin-visibility-filter';
import {
  AdminVisibilityBadge,
  useTournamentVisibilityMenuAction,
} from '@/components/admin/competition-visibility-row-action';
import { tournamentVisibilityHiddenReason } from '@/components/admin/tournaments/tournament-visibility-control';
import { MockSeedPanel } from '@/components/admin/tournaments/mock-seed-panel';

// ── Helpers ───────────────────────────────────────────────────────────────

function formatDateRange(startStr: string | null, endStr: string | null): { start: string; end: string | null } {
  const start = formatAdminKstDateTimeShort(startStr);
  if (start === '—') return { start, end: null };
  const end = formatAdminKstDateTimeShort(endStr);
  if (end === '—' || end === start) return { start, end: null };
  return { start, end };
}

// ── Status filter options ─────────────────────────────────────────────────

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: '전체' },
  ...(['draft', 'open', 'closed', 'in_progress', 'completed', 'cancelled'] as const).map((value) => ({
    value,
    label: tournamentStatusLabel(value),
  })),
];

const PAGE_SIZE = 20;

// ── Page ──────────────────────────────────────────────────────────────────

export default function AdminTournamentsPage() {
  // useSearchParams(조건을 URL에 두는 목록 훅)는 Suspense 경계가 필요하다 (users/matches 페이지와 동일 구조)
  return (
    <Suspense fallback={null}>
      <AdminTournamentsPageContent />
    </Suspense>
  );
}

function AdminTournamentsPageContent() {
  const canWrite = useAdminCanWrite();
  // 폰은 만들기 버튼 하나만 둔다 — 리그 만들기는 리그 관리 화면에도 있다.
  const wide = useMediaQuery(MD_UP_MEDIA_QUERY);

  // 검색 debounce·상태 필터·page 리셋은 공용 훅이 담당 (M1 표준 — users/teams와 동일).
  // 조건(?q=&status=&page=)은 URL에 남아 상세에 다녀와도 유지된다(MD-QA #21).
  const { search, setSearch, activeStatus, setActiveStatus, filters, buildPagination, resetToFirstPage } =
    useAdminUrlListQuery(STATUS_OPTIONS, PAGE_SIZE);

  // 공개 여부 필터도 ?visibility= 로 URL 에 남긴다.
  const [visibility, setVisibility] = useAdminVisibilityParam(resetToFirstPage);

  const { toasts, showToast } = useAdminToast();

  const { data, isPending, isFetching, isError, error, refetch } =
    useV1AdminTournaments(visibility ? { ...filters, visibility } : filters);
  const rows = data?.items ?? [];
  const pageInfo = data?.pageInfo;
  const statusOptions = STATUS_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? data?.summary.byStatus[option.value] : data?.summary.total,
  }));

  const isInitialLoad = isPending && rows.length === 0;

  const errorMessage =
    isError && rows.length === 0
      ? extractOperatorErrorMessage(error, '대회 목록을 불러오지 못했어요.')
      : undefined;

  return (
    <>
      <AdminPageHeader
        eyebrow="플랫폼"
        title="대회 관리"
        action={
          canWrite ? (
            <div className="flex flex-wrap gap-2">
              <AdminLinkButton
                href="/admin/tournaments/new"
                variant="primary"
                icon={<Plus size={15} aria-hidden="true" />}
                aria-label="새 대회 만들기"
              >
                대회 만들기
              </AdminLinkButton>
              {wide ? (
                <AdminLinkButton href="/admin/league-matches/new" variant="secondary">
                  정규 리그 만들기
                </AdminLinkButton>
              ) : null}
            </div>
          ) : undefined
        }
      />

      <div className="tm-content-enter flex flex-col gap-4">
        <MockSeedPanel />
        {/* "backend has no q" 주석 때문에 검색이 죽어 있었다 — 백엔드는 처음부터
            q(제목 contains, insensitive)를 지원한다. tournaments-admin.service.ts list 참조 */}
        <AdminListFilterBar
          searchLabel="대회명 검색"
          searchPlaceholder="대회명 검색"
          searchValue={search}
          onSearchChange={setSearch}
          statusOptions={statusOptions}
          activeStatus={activeStatus}
          onStatusChange={setActiveStatus}
          detailLabel="대회 상세 필터"
          inline={<AdminVisibilityFilter value={visibility} onChange={setVisibility} />}
          panel={
            <AdminDetailFilterRow label="공개 여부">
              <AdminVisibilityFilter hideLabel fullWidth value={visibility} onChange={setVisibility} />
            </AdminDetailFilterRow>
          }
          tags={adminVisibilityTags(visibility, () => setVisibility(''))}
          hasAnyFilter={Boolean(search.trim() || activeStatus || visibility)}
          onReset={() => {
            setSearch('');
            setActiveStatus('');
            setVisibility('');
          }}
        />

        {/* Card list */}
        {isInitialLoad ? (
          <AdminTableSkeleton rows={8} />
        ) : (
          <AdminDataTable<V1Tournament>
            rows={rows}
            keyExtractor={(r) => r.id}
            pagination={buildPagination(pageInfo, isFetching)}
            tableMaxWidth="max-w-none"
            fitContainer
            stickyActions={false}
            rowTone={(row) =>
              row.status === 'in_progress' ? 'active' : row.status === 'cancelled' ? 'danger' : undefined
            }
            columns={[
              {
                key: 'schedule',
                header: '일정',
                sortValue: (row) => row.scheduledAt ?? null,
                // Start and end stack on two lines so the column's min width is one timestamp, not the whole range.
                width: 'w-[96px]',
                render: (row) => {
                  const { start, end } = formatDateRange(row.scheduledAt, row.scheduledEndAt);
                  return (
                    <span className="block text-[var(--text-muted)]">
                      <span className="block whitespace-nowrap">{start}</span>
                      {' '}
                      {end ? <span className="block whitespace-nowrap">~ {end}</span> : null}
                    </span>
                  );
                },
              },
              {
                key: 'status',
                header: '상태',
                sortValue: (row) => tournamentStatusLabel(row.status),
                width: 'w-[92px]',
                render: (row) => <AdminStatusPill status={row.status} label={tournamentStatusLabel(row.status)} />,
              },
              {
                key: 'visibility',
                header: '공개',
                sortValue: (row) => ((row.isPublic ?? true) ? 1 : 0),
                width: 'w-[92px]',
                render: (row) => (
                  <AdminVisibilityBadge
                    isPublic={row.isPublic ?? true}
                    hiddenReason={tournamentVisibilityHiddenReason(row.status)}
                  />
                ),
              },
              {
                key: 'title',
                header: '대회',
                sortValue: (row) => row.title,
                render: (row) => (
                  <div className="min-w-[132px]">
                    <Link
                      href={`/admin/tournaments/${encodeURIComponent(row.id)}`}
                      className="block truncate font-semibold text-[var(--text-strong)] hover:text-[var(--blue700)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                      title={row.title}
                    >
                      {row.title}
                    </Link>
                    {row.venue ? (
                      <span className="block truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                        {row.venue}
                      </span>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'deadline',
                header: '접수 마감',
                sortValue: (row) => row.registrationDeadlineAt ?? null,
                width: 'w-[92px]',
                render: (row) => (
                  <span className="whitespace-nowrap text-[var(--text-muted)]">
                    {formatAdminKstDateTimeShort(row.registrationDeadlineAt)}
                  </span>
                ),
              },
              {
                key: 'registrationCount',
                header: '참가팀',
                align: 'center',
                sortValue: (row) => row.registrationCount,
                width: 'min-w-[76px] w-[80px]',
                render: (row) => (
                  <span className="tabular-nums text-[var(--text-muted)]">{row.registrationCount}</span>
                ),
              },
              {
                key: 'entryFee',
                header: '참가비',
                align: 'right',
                sortValue: (row) => row.entryFee,
                width: 'min-w-[96px] w-[104px]',
                render: (row) => (
                  <span className="tabular-nums whitespace-nowrap text-[var(--text-muted)]">
                    {formatEntryFee(row.entryFee)}
                  </span>
                ),
              },
            ]}
            renderMobileCard={(row) => {
              const { start } = formatDateRange(row.scheduledAt, row.scheduledEndAt);
              return (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <AdminStatusPill status={row.status} label={tournamentStatusLabel(row.status)} />
                      <AdminVisibilityBadge
                        isPublic={row.isPublic ?? true}
                        hiddenReason={tournamentVisibilityHiddenReason(row.status)}
                      />
                    </div>
                    <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                      {start}
                    </span>
                  </div>
                  <Link
                    href={`/admin/tournaments/${encodeURIComponent(row.id)}`}
                    className="block truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]"
                  >
                    {row.title}
                  </Link>
                  <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
                    {row.venue ? `${row.venue} · ` : ''}마감 {formatAdminKstDateTimeShort(row.registrationDeadlineAt)} · {row.registrationCount}팀 · {formatEntryFee(row.entryFee)}
                  </p>
                </div>
              );
            }}
            renderActions={(row) => <TournamentRowActions row={row} onToast={showToast} />}
            loading={isInitialLoad}
            empty={
              <AdminEmpty
                title="검색 결과가 없어요"
                description="필터를 변경해 보세요."
              />
            }
            error={errorMessage}
            onRetry={() => void refetch()}
            skeletonRows={8}
          />
        )}

        {/* Load more */}
        {/* 페이지 이동 실패는 목록이 비어 보이지 않으므로 따로 알린다. */}
        {isError && rows.length > 0 && (
          <div className="flex flex-col items-center gap-2">
            <p className="text-[length:var(--font-size-label)] text-[var(--red700)]" role="alert">
              {extractOperatorErrorMessage(error, '목록을 불러오지 못했어요.')}
            </p>
            <AdminButton
              variant="secondary"
              size="md"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              {isFetching ? '불러오는 중…' : '다시 시도'}
            </AdminButton>
          </div>
        )}

      </div>

      <AdminToasts toasts={toasts} />
    </>
  );
}

function TournamentRowActions({
  row,
  onToast,
}: {
  row: V1Tournament;
  onToast: (message: string, variant?: AdminToastVariant) => void;
}) {
  const detailHref = `/admin/tournaments/${encodeURIComponent(row.id)}`;
  const isInProgress = row.status === 'in_progress';
  const visibility = useTournamentVisibilityMenuAction({
    tournamentId: row.id,
    title: row.title,
    status: row.status,
    isPublic: row.isPublic ?? true,
    onToast,
  });

  const menuActions = [
    ...(isInProgress ? [{ key: 'detail', label: '상세 보기', href: detailHref }] : []),
    ...(visibility.action ? [visibility.action] : []),
  ];

  return (
    <div className="flex items-center gap-1">
      {isInProgress ? (
        <AdminLinkButton
          href={`/admin/live/${encodeURIComponent(row.id)}/operations`}
          variant="accent"
          size="sm"
          aria-label={`${row.title} 운영 보드`}
        >
          운영 보드
        </AdminLinkButton>
      ) : (
        <AdminLinkButton
          href={detailHref}
          variant="subtle"
          size="sm"
          aria-label={`${row.title} 상세 보기`}
        >
          상세 보기
        </AdminLinkButton>
      )}
      <AdminRowMenu label={row.title} actions={menuActions} />
      {visibility.modal}
    </div>
  );
}
