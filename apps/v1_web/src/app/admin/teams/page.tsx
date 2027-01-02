'use client';

import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useV1MasterSports,
  useV1MasterRegions,
} from '@/hooks/use-v1-api';
import {
  useV1AdminTeams,
  useV1ChangeTeamStatus,
} from '@/hooks/admin/use-v1-admin-moderation';
import type { V1AdminTeamRow, V1TeamDissolutionBlocker } from '@/types/api';
import { formatAdminDate } from '@/lib/date-utils';
import { extractErrorCode, extractOperatorErrorMessage } from '@/lib/error-message';
import {
  dissolutionBlockerItemSummary,
  dissolutionBlockerTitle,
  dissolutionBlockersFromError,
} from '@/lib/team-dissolution-blockers';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useAdminUrlListQuery } from '../use-admin-url-list-query';
import {
  AdminButton,
  AdminPageHeader,
  AdminDataTable,
  AdminInlineError,
  AdminLinkButton,
  AdminSelect,
  AdminStatusPill,
  AdminFilterBar,
  AdminReasonModal,
  AdminEmpty,
  STATUS_META,
  useAdminToast,
  AdminToasts,
} from '@/components/admin';

// ── Status filter options ─────────────────────────────────────────────────

const STATUS_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'active', label: '활성' },
  { value: 'suspended', label: '정지' },
  { value: 'archived', label: '보관' },
];

const REASON_MODAL_STATUS_OPTIONS = [
  { value: 'active', label: STATUS_META['active']?.label ?? '활성' },
  { value: 'suspended', label: STATUS_META['suspended']?.label ?? '정지' },
  { value: 'archived', label: STATUS_META['archived']?.label ?? '보관' },
];

const PAGE_SIZE = 20;
const TEAM_SCALAR_FILTERS = ['sportId', 'regionId'] as const;

type ArchiveBlocked = { message: string; blockers: V1TeamDissolutionBlocker[] };
type RestoreNameTaken = { message: string; teamId: string };
type ModalNotice = ({ kind: 'archive_blocked' } & ArchiveBlocked) | ({ kind: 'restore_name_taken' } & RestoreNameTaken);

/** 보관(archived)을 막는 항목 — 토스트로는 다 못 읽어 상태 변경 모달 안에 남긴다. */
function ArchiveBlockedNotice({ message, blockers }: ArchiveBlocked) {
  return (
    <>
      <p className="font-semibold">{message}</p>
      <ul className="mt-2 flex flex-col gap-2" aria-label="보관을 막는 항목">
        {blockers.map((blocker) => (
          <li key={blocker.kind}>
            <p className="font-semibold">{dissolutionBlockerTitle(blocker.kind, blocker.items.length)}</p>
            <ul className="mt-1 list-disc pl-4">
              {blocker.items.map((item) => (
                <li key={item.id} className="break-words">{dissolutionBlockerItemSummary(item)}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}

/** 보관 해제가 같은 이름의 팀 때문에 막혔을 때 — 이름을 바꾸는 곳(팀 상세)으로 잇는다. */
function RestoreNameTakenNotice({ message, teamId }: RestoreNameTaken) {
  return (
    <>
      <p className="font-semibold">{message}</p>
      <p className="mt-1">보관 팀의 이름을 바꾼 뒤 다시 보관을 풀어 주세요.</p>
      <AdminLinkButton
        href={`/admin/teams/${encodeURIComponent(teamId)}`}
        variant="secondary"
        size="sm"
        className="mt-2"
      >
        팀 상세에서 이름 바꾸기
      </AdminLinkButton>
    </>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────

export default function AdminTeamsPage() {
  // useSearchParams(조건을 URL에 두는 목록 훅)는 Suspense 경계가 필요하다 (users/matches 페이지와 동일 구조)
  return (
    <Suspense fallback={null}>
      <AdminTeamsPageContent />
    </Suspense>
  );
}

function AdminTeamsPageContent() {
  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  const router = useRouter();
  const regionNameById = useMemo(
    () => new Map((regions.data ?? []).map((r) => [r.id, r.name])),
    [regions.data],
  );
  // ── Admin capabilities ─────────────────────────────────────────────
  const canWrite = useAdminCanWrite();

  // ── Filter state — 검색 debounce·상태 필터·page 리셋은 공용 훅이 담당 ─────
  // 조건(?q=&status=&page=)은 URL에 남아 상세에 다녀와도 유지된다(MD-QA #21).
  const {
    search,
    setSearch,
    activeStatus,
    setActiveStatus,
    filters,
    buildPagination,
    selectedFilters,
    setSingleFilter,
  } = useAdminUrlListQuery(STATUS_OPTIONS, PAGE_SIZE, undefined, TEAM_SCALAR_FILTERS);

  const { data, isPending, isFetching, isError, error, refetch } = useV1AdminTeams(filters);
  const rows = data?.items ?? [];
  const pageInfo = data?.pageInfo;
  const statusOptions = STATUS_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? data?.summary.byStatus[option.value] : data?.summary.total,
  }));


  // ── Moderation modal ───────────────────────────────────────────────
  const [modalRow, setModalRow] = useState<V1AdminTeamRow | null>(null);
  const [modalNotice, setModalNotice] = useState<ModalNotice | null>(null);
  const mutation = useV1ChangeTeamStatus();
  const setModalTarget = (row: V1AdminTeamRow | null) => {
    setModalNotice(null);
    setModalRow(row);
  };

  // ── Toast ──────────────────────────────────────────────────────────
  const { toasts, showToast } = useAdminToast();

  const handleModalSubmit = (status: string, reason: string) => {
    if (!modalRow) return;
    const teamId = modalRow.teamId;
    setModalNotice(null);
    mutation.mutate(
      { id: teamId, status, reason },
      {
        onSuccess: () => {
          setModalTarget(null);
          showToast('팀 상태를 변경했어요.', 'success');
        },
        onError: (err) => {
          const blockers = dissolutionBlockersFromError(err);
          if (blockers) {
            setModalNotice({ kind: 'archive_blocked', message: extractOperatorErrorMessage(err, '보관을 막는 항목이 있어요. 먼저 정리해 주세요.'), blockers });
            return;
          }
          if (extractErrorCode(err) === 'TEAM_RESTORE_NAME_TAKEN') {
            setModalNotice({ kind: 'restore_name_taken', message: extractOperatorErrorMessage(err, '같은 종목·지역에 같은 이름의 팀이 있어 복구할 수 없어요.'), teamId });
            return;
          }
          showToast(extractOperatorErrorMessage(err, '처리 중 오류가 발생했어요.'), 'error');
        },
      },
    );
  };

  // ── Loading / error for initial load ───────────────────────────────
  const isInitialLoad = isPending && rows.length === 0;
  const errorMessage =
    isError && rows.length === 0
      ? extractOperatorErrorMessage(error, '팀 목록을 불러오지 못했어요.')
      : undefined;

  return (
    <>
      <AdminPageHeader
        eyebrow="플랫폼"
        title="팀 관리"
      />

      <div className="tm-content-enter flex flex-col gap-4">
        {/* Filter bar */}
        <AdminFilterBar
          searchLabel="팀명·팀장 이름·이메일 검색"
          searchPlaceholder="팀명·팀장 이름·이메일 검색"
          searchValue={search}
          onSearchChange={setSearch}
          statusOptions={statusOptions}
          activeStatus={activeStatus}
          onStatusChange={setActiveStatus}
          rightSlot={
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <AdminSelect
                hideLabel
                ariaLabel="팀 종목 필터"
                active={Boolean(selectedFilters.sportId)}
                value={selectedFilters.sportId ?? ''}
                disabled={sports.isPending}
                onChange={(val) => setSingleFilter('sportId', val)}
                options={[
                  { value: '', label: '전체 종목' },
                  ...(selectedFilters.sportId && !sports.data?.some((sport) => sport.id === selectedFilters.sportId)
                    ? [{ value: selectedFilters.sportId, label: '선택한 종목' }]
                    : []),
                  ...(sports.data?.map((sport) => ({ value: sport.id, label: sport.name })) ?? []),
                ]}
              />
              <AdminSelect
                hideLabel
                ariaLabel="팀 지역 필터"
                active={Boolean(selectedFilters.regionId)}
                value={selectedFilters.regionId ?? ''}
                disabled={regions.isPending}
                onChange={(val) => setSingleFilter('regionId', val)}
                options={[
                  { value: '', label: '전체 지역' },
                  ...(selectedFilters.regionId && !regions.data?.some((region) => region.id === selectedFilters.regionId)
                    ? [{ value: selectedFilters.regionId, label: '선택한 지역' }]
                    : []),
                  ...(regions.data?.map((region) => ({
                    value: region.id,
                    label: region.parentId
                      ? `${regionNameById.get(region.parentId) ?? ''} ${region.name}`
                      : region.name,
                  })) ?? []),
                ]}
              />
              {Boolean(search || activeStatus || selectedFilters.sportId || selectedFilters.regionId) && (
                <AdminButton
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setActiveStatus('');
                    setSingleFilter('sportId', '');
                    setSingleFilter('regionId', '');
                  }}
                >
                  필터 초기화
                </AdminButton>
              )}
            </div>
          }
        />
        {sports.isError || regions.isError ? (
          <AdminInlineError
            message="분류 정보를 불러오지 못했어요."
            onRetry={() => { void sports.refetch(); void regions.refetch(); }}
          />
        ) : null}

        {/* Card list */}
        <AdminDataTable<V1AdminTeamRow>
          rows={rows}
          keyExtractor={(r) => r.teamId}
          // 자매 목록(matches·team-matches)과 같은 행 진입 계약 — "상세 보기" 버튼으로만
          // 진입 가능하던 유일한 목록 2개(users·teams) 중 하나였다.
          onRowClick={(row) => router.push(`/admin/teams/${encodeURIComponent(row.teamId)}`)}
          rowClickLabel={(row) => `${row.name} 상세 보기`}
          tableMaxWidth="max-w-none"
          fitContainer
          stickyActions={false}
          rowTone={(row) =>
            row.status === 'suspended' || row.status === 'archived' ? 'warning' : undefined
          }
          renderMobileCard={(row) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AdminStatusPill status={row.status} />
                  <span className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                    {row.sportName}{row.regionName ? ` · ${row.regionName}` : ''}
                  </span>
                </div>
                <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                  {formatAdminDate(row.createdAt)}
                </span>
              </div>
              <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                {row.name}
              </p>
              <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
                팀장 {row.ownerName ?? '미정'} · 멤버 {row.memberCount} / 매니저 {row.managerCount}
              </p>
            </div>
          )}
          columns={[
            {
              key: 'name',
              header: '팀',
              render: (row) => (
                <span className="block truncate font-medium text-[var(--text-strong)]" title={row.name}>
                  {row.name}
                </span>
              ),
            },
            {
              key: 'status',
              header: '상태',
              width: 'w-[104px]',
              sortValue: (row) => STATUS_META[row.status]?.label ?? row.status,
              render: (row) => <AdminStatusPill status={row.status} />,
            },
            {
              key: 'sportName',
              header: '종목',
              width: 'w-[104px]',
              render: (row) => <span className="text-[var(--text-muted)]">{row.sportName}</span>,
            },
            {
              key: 'ownerName',
              header: '팀장',
              width: 'w-[132px]',
              render: (row) => (
                <Link
                  href={`/admin/users/${encodeURIComponent(row.ownerUserId)}`}
                  onClick={(e) => e.stopPropagation()}
                  className="block truncate text-[var(--blue700)] hover:underline"
                >
                  {row.ownerName ?? '회원 상세'}
                </Link>
              ),
            },
            { key: 'region', header: '지역', render: (row) => <span className="text-[var(--text-muted)]">{row.regionName ?? '미등록'}</span> },
            {
              key: 'members',
              header: '멤버 / 매니저',
              align: 'center',
              width: 'w-[116px]',
              sortValue: (row) => row.memberCount,
              render: (row) => (
                <span className="tabular-nums whitespace-nowrap text-[var(--text-muted)]">
                  {row.memberCount} / {row.managerCount}
                </span>
              ),
            },
            {
              key: 'createdAt',
              header: '생성',
              width: 'w-[112px]',
              sortValue: (row) => row.createdAt,
              render: (row) => (
                <span className="whitespace-nowrap text-[var(--text-muted)]">{formatAdminDate(row.createdAt)}</span>
              ),
            },
          ]}
          renderActions={canWrite ? (row) => (
            <AdminButton
              variant="secondary"
              size="sm"
              onClick={() => setModalTarget(row)}
            >
              상태 변경
            </AdminButton>
          ) : undefined}
          loading={isInitialLoad}
          empty={
            <AdminEmpty
              title="검색 결과가 없어요"
              description="검색어나 필터를 변경해 보세요."
            />
          }
          error={errorMessage}
          onRetry={() => void refetch()}
          skeletonRows={8}
          pagination={buildPagination(pageInfo, isFetching)}
        />

        {/* Load more */}

        {/* Loading more skeleton */}
      </div>

      {/* Moderation modal */}
      <AdminReasonModal
        open={!!modalRow}
        title="팀 상태 변경"
        currentStatus={modalRow?.status}
        statusOptions={REASON_MODAL_STATUS_OPTIONS}
        onSubmit={handleModalSubmit}
        onClose={() => setModalTarget(null)}
        pending={mutation.isPending}
        error={
          modalNotice?.kind === 'archive_blocked' ? (
            <ArchiveBlockedNotice {...modalNotice} />
          ) : modalNotice?.kind === 'restore_name_taken' ? (
            <RestoreNameTakenNotice {...modalNotice} />
          ) : null
        }
      />

      {/* Toasts */}
      <AdminToasts toasts={toasts} />
    </>
  );
}
