'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, SlidersHorizontal, X } from 'lucide-react';
import { InfoDisclosure } from '@/components/v1-ui/info-disclosure';
import {
  useV1AdminUsers,
  useV1ChangeUserStatus,
} from '@/hooks/use-v1-api';
import { extractErrorMessage } from '@/lib/error-message';
import { formatAuthProviders, formatGender, formatUserTitleWithRealName } from '@/lib/format-user';
import { formatAdminDate } from '@/lib/date-utils';
import { ADMIN_USER_MULTI_FILTERS, ADMIN_USER_PROVIDER_OPTIONS, ADMIN_USER_SIGNUP_OPTIONS, adminUserSignupLabel } from '@/lib/admin-user-filters';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useAdminUrlListQuery } from '../use-admin-url-list-query';
import {
  AdminPageHeader,
  AdminFilterBar,
  AdminDataTable,
  AdminRowMenu,
  AdminStatusPill,
  AdminReasonModal,
  AdminEmpty,
  AdminTableSkeleton,
  STATUS_META,
  useAdminToast,
  AdminToasts,
} from '@/components/admin';
import type { V1AdminUserRow } from '@/types/api';

// 회원 표기(제목·성별·로그인 수단)는 상세 페이지와 공유하는 lib/format-user.ts 단일 소스 —
// 두 화면이 각자 복제한 로직이 갈라져 같은 회원이 다른 이름으로 보이던 결함이 있었다.

function getTeamRoleCounts(row: V1AdminUserRow) {
  return {
    owner: row.teamRoleCounts?.owner ?? 0,
    manager: row.teamRoleCounts?.manager ?? 0,
    member: row.teamRoleCounts?.member ?? 0,
  };
}

// ── Status options for moderation modal ──────────────────────────────────────
const USER_STATUS_OPTIONS = (
  ['active', 'suspended', 'blocked'] as const
).map((v) => ({
  value: v,
  label: STATUS_META[v]?.label ?? v,
}));

// ── Status filter chips ───────────────────────────────────────────────────────
const USER_STATUS_FILTER_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'active', label: '활성' },
  { value: 'suspended', label: '정지' },
  { value: 'blocked', label: '차단' },
  { value: 'withdrawal_pending', label: '탈퇴 대기' },
  { value: 'deleted', label: '삭제' },
];

const PAGE_SIZE = 20;

// ── Page ──────────────────────────────────────────────────────────────────────
export default function AdminUsersPage() {
  return (
    <Suspense fallback={null}>
      <AdminUsersPageContent />
    </Suspense>
  );
}

function AdminUsersPageContent() {
  const router = useRouter();

  // 검색 debounce·상태 필터·page=1 리셋·페이지네이션 조립은 공용 훅이 담당한다. 조건은 URL에 남아
  // 상세에 다녀와도 유지되고, 허용 목록에 없는 ?status= 는 조용히 '전체'로 떨어진다(서버 400 방지).
  // (커서 누적 대신 페이지 단위 교체 — 회원 목록은 "몇 명 중 어디쯤"이 보여야 한다.)
  const {
    search,
    setSearch,
    activeStatus,
    setActiveStatus,
    filters,
    resetToFirstPage,
    buildPagination,
    selectedFilters,
    setMultiFilter,
  } = useAdminUrlListQuery(USER_STATUS_FILTER_OPTIONS, PAGE_SIZE, ADMIN_USER_MULTI_FILTERS);

  // Modal & detail filter popover state
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedRow, setSelectedRow] = useState<V1AdminUserRow | null>(null);
  const [detailFilterOpen, setDetailFilterOpen] = useState(false);
  const detailFilterWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!detailFilterOpen) return;
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setDetailFilterOpen(false);
    }
    function handleOutside(event: MouseEvent) {
      if (detailFilterWrapRef.current && !detailFilterWrapRef.current.contains(event.target as Node)) {
        setDetailFilterOpen(false);
      }
    }
    document.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [detailFilterOpen]);

  const { toasts, showToast } = useAdminToast();

  // Capability check
  const canWrite = useAdminCanWrite();

  const {
    data: firstPage,
    isPending,
    isFetching,
    isError,
    error,
    refetch,
  } = useV1AdminUsers(filters);

  // Mutation
  const changeStatusMutation = useV1ChangeUserStatus();

  const rows = firstPage?.items ?? [];
  const pageInfo = firstPage?.pageInfo;
  const statusOptions = USER_STATUS_FILTER_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? firstPage?.summary.byStatus[option.value] : firstPage?.summary.total,
  }));

  // Submit moderation modal
  function handleModalSubmit(status: string, reason: string) {
    if (!selectedRow) return;
    changeStatusMutation.mutate(
      { id: selectedRow.userId, status, reason },
      {
        onSuccess: () => {
          setModalOpen(false);
          setSelectedRow(null);
          // 방금 바꾼 행이 최신 상태로 다시 그려지도록 첫 페이지부터 받아온다.
          resetToFirstPage();
          showToast('회원 상태를 변경했어요.', 'success');
        },
        onError: (err) => {
          showToast(extractErrorMessage(err, '상태 변경에 실패했어요.'), 'error');
        },
      },
    );
  }

  const errorMessage = isError
    ? extractErrorMessage(error, '회원 목록을 불러오지 못했어요.')
    : undefined;

  const selectedSignupValues = selectedFilters.signup?.split(',').filter(Boolean) ?? [];
  const selectedProviderValues = selectedFilters.providers?.split(',').filter(Boolean) ?? [];
  const activeDetailCount = selectedSignupValues.length + selectedProviderValues.length;
  const hasAnyFilter = Boolean(search.trim() || activeStatus || activeDetailCount > 0);

  return (
    <>
      <AdminPageHeader
        eyebrow="플랫폼"
        title="회원 관리"
      />

      <div className="tm-content-enter flex flex-col gap-4">
        {/* 1-row Filter bar + 상세 필터 팝오버 */}
        <div ref={detailFilterWrapRef} className="relative flex flex-col gap-2.5">
          <AdminFilterBar
            searchLabel="닉네임·이메일·전화번호 검색"
            searchPlaceholder="닉네임·이메일·전화번호 검색"
            searchValue={search}
            onSearchChange={setSearch}
            statusOptions={statusOptions}
            activeStatus={activeStatus}
            onStatusChange={(v) => setActiveStatus(v)}
            rightSlot={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-expanded={detailFilterOpen}
                  aria-controls="admin-users-detail-filters"
                  onClick={() => setDetailFilterOpen((prev) => !prev)}
                  className={[
                    'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-[length:var(--font-size-label)] font-semibold transition-colors whitespace-nowrap',
                    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                    detailFilterOpen || activeDetailCount > 0
                      ? 'border-blue-500 bg-[var(--blue50)] text-[var(--blue700)]'
                      : 'border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-strong)] hover:bg-[var(--surface-soft)]',
                  ].join(' ')}
                >
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  <span>상세 필터</span>
                  {activeDetailCount > 0 && (
                    <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-bold tabular-nums text-white leading-none">
                      {activeDetailCount}
                    </span>
                  )}
                </button>
                {hasAnyFilter ? (
                  <button
                    type="button"
                    className="inline-flex min-h-[44px] items-center rounded-xl px-2.5 text-[length:var(--font-size-label)] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                    onClick={() => {
                      setSearch('');
                      setActiveStatus('');
                      setMultiFilter('signup', []);
                      setMultiFilter('providers', []);
                    }}
                  >
                    필터 초기화
                  </button>
                ) : null}
              </div>
            }
          />

          {activeDetailCount > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="적용된 상세 필터">
              {selectedSignupValues.map((val) => {
                const label = ADMIN_USER_SIGNUP_OPTIONS.find((opt) => opt.value === val)?.label ?? val;
                return (
                  <button
                    key={`tag-signup-${val}`}
                    type="button"
                    onClick={() => setMultiFilter('signup', selectedSignupValues.filter((item) => item !== val))}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-caption)] font-medium text-[var(--text-strong)] hover:bg-[var(--border)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                  >
                    <span>가입 상태: {label}</span>
                    <X size={12} aria-hidden="true" />
                  </button>
                );
              })}
              {selectedProviderValues.map((val) => {
                const label = ADMIN_USER_PROVIDER_OPTIONS.find((opt) => opt.value === val)?.label ?? val;
                return (
                  <button
                    key={`tag-provider-${val}`}
                    type="button"
                    onClick={() => setMultiFilter('providers', selectedProviderValues.filter((item) => item !== val))}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-caption)] font-medium text-[var(--text-strong)] hover:bg-[var(--border)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                  >
                    <span>로그인: {label}</span>
                    <X size={12} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}

          {detailFilterOpen && (
            <div
              id="admin-users-detail-filters"
              role="region"
              aria-label="회원 상세 필터"
              className="flex flex-col gap-3.5 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4 shadow-lg"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
                <span className="shrink-0 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] sm:w-20 sm:pt-3">가입 상태</span>
                <div className="min-w-0 flex-1">
                  <AdminFilterBar
                    hideSearch searchValue="" onSearchChange={() => {}}
                    statusGroupLabel="가입 상태 필터"
                    statusOptions={ADMIN_USER_SIGNUP_OPTIONS.map((option) => ({ ...option, count: option.value ? firstPage?.summary.bySignup?.[option.value] : firstPage?.summary.signupTotal }))}
                    selectedStatuses={selectedSignupValues}
                    onStatusesChange={(values) => setMultiFilter('signup', values)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
                <span className="shrink-0 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] sm:w-20 sm:pt-3">로그인 수단</span>
                <div className="min-w-0 flex-1">
                  <AdminFilterBar
                    hideSearch searchValue="" onSearchChange={() => {}}
                    statusGroupLabel="로그인 수단 필터"
                    statusOptions={ADMIN_USER_PROVIDER_OPTIONS.map((option) => ({ ...option, count: option.value ? firstPage?.summary.byProvider?.[option.value] : firstPage?.summary.providerTotal }))}
                    selectedStatuses={selectedProviderValues}
                    onStatusesChange={(values) => setMultiFilter('providers', values)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                <div className="tm-text-caption text-[var(--text-muted)]">
                  <InfoDisclosure lead="여러 개 고를 수 있어요 · 숫자는 겹쳐서 더해도 전체와 달라요">
                    <div className="flex flex-col gap-1">
                      <p>필수정보 완료는 가입 시 약관·기본 프로필 기준이며, 온보딩 완료자를 포함해요. 가입 미완료에는 입력 보류도 포함해요.</p>
                      <p>복수 선택할 수 있어요. 같은 그룹은 하나라도, 다른 그룹은 모두 일치하는 회원을 표시해요. 여러 수단을 연결한 회원은 목록에서 한 명으로 세요.</p>
                      <p>필터 숫자는 검색어와 다른 그룹 조건을 적용한 인원이에요. 완료 상태와 로그인 수단이 겹칠 수 있어 숫자를 더한 값은 전체와 다를 수 있어요.</p>
                    </div>
                  </InfoDisclosure>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailFilterOpen(false)}
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--surface-soft)] px-4 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] hover:bg-[var(--border)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                >
                  닫기
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Card list */}
        {/* 회원 한 명에 8개 지표가 붙는데 카드 2열로는 값이 서로 붙어 읽히지 않았다.
            숫자는 컬럼으로 세워야 회원 간 비교가 된다. */}
        <AdminDataTable<V1AdminUserRow>
          rows={rows}
          keyExtractor={(row) => row.userId}
          // 자매 목록(matches·team-matches)과 같은 행 진입 계약 — "상세" 버튼으로만
          // 진입 가능하던 유일한 목록 2개(users·teams) 중 하나였다.
          onRowClick={(row) => router.push(`/admin/users/${encodeURIComponent(row.userId)}`)}
          rowClickLabel={(row) => `${formatUserTitleWithRealName(row)} 상세 보기`}
          tableMaxWidth="max-w-none"
          fitContainer
          dense
          rowTone={(row) =>
            row.accountStatus === 'blocked' || row.accountStatus === 'deleted'
              ? 'danger'
              : row.accountStatus === 'suspended' || row.accountStatus === 'withdrawal_pending'
                ? 'warning'
                : undefined
          }
          renderMobileCard={(row) => {
            const teamRoles = getTeamRoleCounts(row);
            return (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AdminStatusPill status={row.accountStatus} label={row.accountStatus === 'deleted' ? (row.deletedAt ? '최종 삭제 완료' : '이용 중지(삭제 상태)') : undefined} />
                    {row.adminRole ? (
                      <span className="shrink-0 rounded bg-[var(--blue50)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--blue700)]">
                        운영자
                      </span>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                    가입 {formatAdminDate(row.createdAt)}
                  </span>
                </div>
                <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                  {formatUserTitleWithRealName(row)}
                  {row.email ? (
                    <span className="ml-1.5 font-normal text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                      {row.email}
                    </span>
                  ) : null}
                </p>
                <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
                  {adminUserSignupLabel(row.signupStage)} · {formatAuthProviders(row.authProviders)} · 소속 {row.membershipCount} ({teamRoles.owner}/{teamRoles.manager}/{teamRoles.member})
                </p>
              </div>
            );
          }}
          columns={[
            {
              key: 'user',
              header: '회원',
              render: (row) => (
                <div className="min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium text-[var(--text-strong)]">{formatUserTitleWithRealName(row)}</span>
                    {row.adminRole ? (
                      <span className="shrink-0 rounded bg-[var(--blue50)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--blue700)]">
                        운영자
                      </span>
                    ) : null}
                  </span>
                  {row.email ? (
                    <span className="block truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]" title={row.email}>
                      {row.email}
                    </span>
                  ) : null}
                </div>
              ),
            },
            {
              key: 'accountStatus',
              header: '상태',
              width: 'w-[104px]',
              render: (row) => <AdminStatusPill status={row.accountStatus} label={row.accountStatus === 'deleted' ? (row.deletedAt ? '최종 삭제 완료' : '이용 중지(삭제 상태)') : undefined} />,
            },
            {
              key: 'signupStage',
              header: '가입 상태',
              width: 'w-[132px]',
              render: (row) => <span className="text-[var(--text-muted)]">{adminUserSignupLabel(row.signupStage)}</span>,
            },
            {
              key: 'gender',
              header: '성별',
              width: 'w-[72px]',
              render: (row) => <span className="text-[var(--text-muted)]">{formatGender(row.gender)}</span>,
            },
            {
              key: 'authProviders',
              header: '로그인',
              width: 'w-[124px]',
              render: (row) => (
                <span className="block truncate text-[var(--text-muted)]" title={formatAuthProviders(row.authProviders)}>
                  {formatAuthProviders(row.authProviders)}
                </span>
              ),
            },
            {
              key: 'activity',
              header: '매치 / 소유팀',
              align: 'center',
              width: 'w-[110px]',
              render: (row) => (
                <span className="tabular-nums whitespace-nowrap text-[var(--text-muted)]">
                  {row.hostedMatchCount} / {row.ownedTeamCount}
                </span>
              ),
            },
            {
              key: 'membership',
              header: '소속 (팀장/매니저/멤버)',
              align: 'center',
              width: 'w-[168px]',
              render: (row) => {
                const teamRoles = getTeamRoleCounts(row);
                return (
                  <span className="tabular-nums whitespace-nowrap text-[var(--text-muted)]">
                    {row.membershipCount}
                    <span className="text-[var(--text-muted)]">
                      {' '}
                      ({teamRoles.owner}/{teamRoles.manager}/{teamRoles.member})
                    </span>
                  </span>
                );
              },
            },
            {
              key: 'createdAt',
              header: '가입',
              width: 'w-[104px]',
              render: (row) => (
                <span className="whitespace-nowrap text-[var(--text-muted)]">{formatAdminDate(row.createdAt)}</span>
              ),
            },
            {
              key: 'lastLoginAt',
              header: '최근 로그인',
              width: 'w-[112px]',
              render: (row) => (
                <span className="whitespace-nowrap text-[var(--text-muted)]">{formatAdminDate(row.lastLoginAt)}</span>
              ),
            },
          ]}
          renderActions={(row) => {
            const userLabel = row.nickname ?? row.displayName ?? '회원';
            return (
              <div className="flex items-center gap-1">
                <Link
                  href={`/admin/users/${row.userId}`}
                  className={[
                    'inline-flex items-center justify-center gap-1 min-h-[38px] md:min-h-[32px] md:h-[32px] px-2.5 rounded-lg text-[length:var(--font-size-caption)] font-medium',
                    'text-[var(--blue700)] bg-[var(--blue50)] hover:bg-[var(--blue100)] transition-colors whitespace-nowrap',
                    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                  ].join(' ')}
                  aria-label={`${userLabel} 상세 보기`}
                >
                  <Eye size={14} aria-hidden="true" />
                  상세
                </Link>
                {canWrite ? (
                  <AdminRowMenu
                    label={userLabel}
                    actions={[
                      {
                        key: 'change-status',
                        label: '상태 변경',
                        onSelect: () => {
                          setSelectedRow(row);
                          setModalOpen(true);
                        },
                      },
                    ]}
                  />
                ) : null}
              </div>
            );
          }}
          loading={isPending && rows.length === 0}
          empty={
            <AdminEmpty
              title="조건에 맞는 회원이 없어요"
              description="검색어나 상태 필터를 변경해 보세요."
            />
          }
          error={errorMessage}
          onRetry={() => void refetch()}
          skeletonRows={8}
          pagination={buildPagination(pageInfo, isFetching)}
        />
      </div>

      {/* Reason modal */}
      <AdminReasonModal
        open={modalOpen}
        title="회원 상태 변경"
        currentStatus={selectedRow?.accountStatus}
        statusOptions={USER_STATUS_OPTIONS}
        onSubmit={handleModalSubmit}
        onClose={() => {
          if (!changeStatusMutation.isPending) {
            setModalOpen(false);
            setSelectedRow(null);
          }
        }}
        pending={changeStatusMutation.isPending}
      />

      {/* Toasts */}
      <AdminToasts toasts={toasts} />
    </>
  );
}
