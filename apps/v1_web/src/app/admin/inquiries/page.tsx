'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Suspense, useState } from 'react';
import { X } from 'lucide-react';
import {
  AdminButton,
  AdminDataTable,
  AdminDetailFilterRow,
  AdminEmpty,
  AdminLinkButton,
  AdminListFilterBar,
  AdminPageHeader,
  AdminSelect,
  AdminInquiryStatusPill,
  AdminToasts,
  useAdminToast,
} from '@/components/admin';
import { useV1AdminInquiries } from '@/hooks/admin/use-v1-admin-moderation';
import { formatAdminDateTimeShort } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { INQUIRY_REPORT_REASON_OPTIONS, inquiryReportReasonLabel } from '@/lib/v1-status-labels';
import type {
  AdminListFilters,
  V1AdminInquiryRow,
  V1InquiryCategory,
  V1InquiryReportReason,
  V1InquiryStatus,
} from '@/types/api';
import { GuestInquiryPurgePanel } from './guest-inquiry-purge-panel';
import { InquiryQuickDrawer } from './inquiry-quick-drawer';
import { useInquiryListQuery } from './use-inquiry-list-query';

const STATUS_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'received', label: '접수' },
  { value: 'reviewing', label: '검토' },
  { value: 'answered', label: '답변' },
  { value: 'closed', label: '종결' },
];

const CATEGORY_OPTIONS: Array<{ value: '' | V1InquiryCategory; label: string }> = [
  { value: '', label: '전체 분류' },
  { value: 'account', label: '계정' },
  { value: 'match', label: '매치' },
  { value: 'team', label: '팀' },
  { value: 'tournament', label: '대회' },
  { value: 'payment_refund', label: '결제/환불' },
  { value: 'report', label: '신고' },
  { value: 'other', label: '기타' },
  { value: 'tournament_hosting', label: '대회 개설' },
  { value: 'partnership', label: '제휴' },
];

const STATUS_LABEL: Record<V1InquiryStatus, string> = {
  received: '접수',
  reviewing: '검토중',
  answered: '답변완료',
  closed: '종결',
};

const CATEGORY_LABEL: Record<V1InquiryCategory, string> = {
  account: '계정',
  match: '매치',
  team: '팀',
  tournament: '대회',
  payment_refund: '결제/환불',
  report: '신고',
  other: '기타',
  tournament_hosting: '대회 개설',
  partnership: '제휴',
};

// 신고 사유는 분류가 'report'일 때만 의미가 있다 — 다른 분류에서는 항상 null이라 보여줄 게 없다.
const REPORT_REASON_OPTIONS: Array<{ value: '' | V1InquiryReportReason; label: string }> = [
  { value: '', label: '전체 사유' },
  ...INQUIRY_REPORT_REASON_OPTIONS,
];

function requesterLabel(row: V1AdminInquiryRow) {
  if (row.isGuest) return '비회원';
  return row.requesterName ?? row.requesterEmail ?? row.userId?.slice(0, 8) ?? '알 수 없음';
}

function requesterContact(row: V1AdminInquiryRow) {
  const email = row.isGuest ? row.guestEmail : row.requesterEmail;
  const phone = row.isGuest ? row.guestPhone : null;
  if (email && phone) return `${email} · ${phone}`;
  return email ?? phone ?? '-';
}

const PAGE_SIZE = 20;

// useSearchParams 는 Suspense 경계를 요구한다(Next.js App Router).
export default function AdminInquiriesPage() {
  return (
    <Suspense fallback={null}>
      <AdminInquiriesPageContent />
    </Suspense>
  );
}

function AdminInquiriesPageContent() {
  const router = useRouter();
  const {
    search, setSearch, debouncedSearch, activeStatus, setActiveStatus,
    activeCategory, setActiveCategory, activeReportReason, setActiveReportReason,
    activeReportedTeamId, setActiveReportedTeamId, page, setPage,
  } = useInquiryListQuery({
    statuses: STATUS_OPTIONS, categories: CATEGORY_OPTIONS, reportReasons: REPORT_REASON_OPTIONS,
  });
  const { toasts, showToast } = useAdminToast();
  const [drawerInquiryId, setDrawerInquiryId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const filters: AdminListFilters = {
    ...(debouncedSearch ? { q: debouncedSearch } : {}),
    ...(activeStatus ? { status: activeStatus } : {}),
    ...(activeCategory ? { category: activeCategory } : {}),
    ...(activeCategory === 'report' && activeReportReason ? { reportReason: activeReportReason } : {}),
    ...(activeReportedTeamId ? { reportedTeamId: activeReportedTeamId } : {}),
    page,
    limit: PAGE_SIZE,
  };

  const { data: firstPage, isPending, isFetching, isError, error, refetch } =
    useV1AdminInquiries(filters);

  const rows = firstPage?.items ?? [];
  const pageInfo = firstPage?.pageInfo;
  const errorMessage = isError ? extractOperatorErrorMessage(error, '문의 목록을 불러오지 못했어요.') : undefined;
  const statusOptions = STATUS_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? firstPage?.summary.byStatus[option.value] : firstPage?.summary.total,
  }));
  const categoryCounts = firstPage?.summary.byCategory;
  const categoryTotal = categoryCounts
    ? Object.values(categoryCounts).reduce((sum, count) => sum + count, 0)
    : undefined;
  const categoryOptions = CATEGORY_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? categoryCounts?.[option.value] : categoryTotal,
  }));
  const reportReasonCounts = firstPage?.summary.byReportReason;
  const reportReasonTotal = firstPage?.summary.reportReasonTotal;
  const reportReasonOptions = REPORT_REASON_OPTIONS.map((option) => ({
    ...option,
    count: option.value ? reportReasonCounts?.[option.value] : reportReasonTotal,
  }));

  // 넓은 화면은 칩 줄 옆에, 폰은 「상세 필터」 패널 안에 — 같은 두 셀렉트를 폭만 달리해 그린다.
  const categorySelect = (fullWidth: boolean) => (
    <AdminSelect
      hideLabel
      fullWidth={fullWidth}
      ariaLabel="문의 분류 필터"
      value={activeCategory}
      onChange={setActiveCategory}
      options={categoryOptions.map((option) => ({
        value: option.value,
        label: `${option.label} ${typeof option.count === 'number' ? option.count.toLocaleString('ko-KR') : '—'}`,
      }))}
    />
  );
  const reasonSelect = (fullWidth: boolean) => (
    <AdminSelect
      hideLabel
      fullWidth={fullWidth}
      ariaLabel="신고 사유 필터"
      value={activeReportReason}
      onChange={setActiveReportReason}
      options={reportReasonOptions.map((option) => ({
        value: option.value,
        label: `${option.label} ${typeof option.count === 'number' ? option.count.toLocaleString('ko-KR') : '—'}`,
      }))}
    />
  );
  const showReason = activeCategory === 'report';

  const detailTags = [
    ...(activeCategory
      ? [{
          key: 'category',
          label: `분류: ${CATEGORY_OPTIONS.find((option) => option.value === activeCategory)?.label ?? activeCategory}`,
          onRemove: () => setActiveCategory(''),
        }]
      : []),
    ...(showReason && activeReportReason
      ? [{
          key: 'reportReason',
          label: `신고 사유: ${REPORT_REASON_OPTIONS.find((option) => option.value === activeReportReason)?.label ?? activeReportReason}`,
          onRemove: () => setActiveReportReason(''),
        }]
      : []),
  ];

  return (
    <>
      <AdminPageHeader
        eyebrow="콘텐츠"
        title="문의 관리"
        action={
          // /admin/reports/teams 는 이 링크가 유일한 진입점이다 — 사이드바·허브 어디에도
          // 없어 URL 직접 입력으로만 도달 가능한 고아 화면이었다(전수 감사 확인). 신고
          // 문의를 다루는 이 화면이 신고 랭킹의 자연스러운 부모다.
          <AdminLinkButton href="/admin/reports/teams" variant="secondary">
            신고 누적 팀 랭킹
          </AdminLinkButton>
        }
      />

      <div className="tm-content-enter flex flex-col gap-4">
        <GuestInquiryPurgePanel categoryLabel={CATEGORY_LABEL} showToast={showToast} />

        {/* 신고 누적 팀 목록(#657 딥링크)에서 넘어온 팀 필터 — 보이지 않는 필터가 목록을
            좁히면 "왜 결과가 없지?"가 된다. 걸려 있는 동안은 항상 표시하고 해제 수단을 준다. */}
        {activeReportedTeamId ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--tint-blue-border)] bg-[var(--tint-blue)] px-4 py-3">
            <p className="text-[length:var(--font-size-body-sm)] text-[var(--blue700)]">
              이 팀의 신고만 보는 중이에요{' '}
              <span className="font-mono text-2xs text-[var(--blue700)]">({activeReportedTeamId})</span>
            </p>
            <AdminButton
              variant="ghost"
              size="sm"
              onClick={() => setActiveReportedTeamId('')}
              aria-label="팀 필터 해제"
              icon={<X size={15} aria-hidden="true" />}
              className="text-[var(--blue700)] hover:bg-white/60"
            >
              필터 해제
            </AdminButton>
          </div>
        ) : null}

        <AdminListFilterBar
          searchLabel="문의 검색"
          searchPlaceholder="제목, 내용, 사용자 검색"
          searchValue={search}
          onSearchChange={setSearch}
          statusOptions={statusOptions}
          activeStatus={activeStatus}
          onStatusChange={setActiveStatus}
          detailLabel="문의 상세 필터"
          inline={<>{categorySelect(false)}{showReason ? reasonSelect(false) : null}</>}
          panel={
            <>
              <AdminDetailFilterRow label="분류">{categorySelect(true)}</AdminDetailFilterRow>
              {showReason ? <AdminDetailFilterRow label="신고 사유">{reasonSelect(true)}</AdminDetailFilterRow> : null}
            </>
          }
          tags={detailTags}
          hasAnyFilter={Boolean(search.trim() || activeStatus || activeCategory || activeReportedTeamId)}
          onReset={() => {
            setSearch('');
            setActiveStatus('');
            setActiveCategory('');
            setActiveReportReason('');
            setActiveReportedTeamId('');
          }}
        />

        {/* 문의는 제목·분류·상태를 한눈에 훑고 처리 대상을 고르는 목록이다. 카드 그리드로는
            항목이 한둘일 때 화면 대부분이 비고, 제목이 카드 폭에 맞춰 잘렸다. */}
        <AdminDataTable<V1AdminInquiryRow>
          rows={rows}
          keyExtractor={(row) => row.inquiryId}
          loading={isPending && rows.length === 0}
          error={errorMessage}
          onRetry={() => void refetch()}
          empty={<AdminEmpty title="문의가 없어요" description="검색어나 필터를 바꿔서 확인해 보세요." />}
          skeletonRows={8}
          pagination={
            pageInfo?.totalPages
              ? {
                  page: pageInfo.page ?? page,
                  totalPages: pageInfo.totalPages,
                  total: pageInfo.total ?? 0,
                  limit: pageInfo.limit ?? PAGE_SIZE,
                  onPageChange: setPage,
                  loading: isFetching,
                }
              : undefined
          }
          tableMaxWidth="max-w-none"
          stickyActions
          onRowClick={(row) => router.push(`/admin/inquiries/${encodeURIComponent(row.inquiryId)}`)}
          rowClickLabel={(row) => `${row.title} 상세 보기`}
          renderActions={(row) => (
            <AdminButton
              variant="secondary"
              size="sm"
              onClick={() => {
                setDrawerInquiryId(row.inquiryId);
                setDrawerOpen(true);
              }}
            >
              빠른 처리
            </AdminButton>
          )}
          rowTone={(row) => (row.status === 'received' ? 'warning' : undefined)}
          renderMobileCard={(row) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AdminInquiryStatusPill status={row.status} label={STATUS_LABEL[row.status]} />
                  <span className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                    {CATEGORY_LABEL[row.category]}
                    {row.reportReason ? ` · ${inquiryReportReasonLabel(row.reportReason)}` : ''}
                  </span>
                </div>
                <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                  {formatAdminDateTimeShort(row.createdAt)}
                </span>
              </div>
              <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                {row.title}
              </p>
              <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
                {requesterLabel(row)} · 답변 {row.replyCount}건
              </p>
            </div>
          )}
          columns={[
            {
              key: 'createdAt',
              header: '접수',
              width: 'w-[132px]',
              sortValue: (row) => row.createdAt,
              render: (row) => (
                <span className="whitespace-nowrap text-[var(--text-muted)]">{formatAdminDateTimeShort(row.createdAt)}</span>
              ),
            },
            {
              key: 'status',
              header: '상태',
              width: 'w-[104px]',
              sortValue: (row) => STATUS_LABEL[row.status],
              render: (row) => <AdminInquiryStatusPill status={row.status} label={STATUS_LABEL[row.status]} />,
            },
            {
              key: 'category',
              header: '분류',
              width: 'w-[96px]',
              render: (row) => (
                <span className="text-[var(--text-muted)]">
                  {CATEGORY_LABEL[row.category]}
                  {row.reportReason ? (
                    <span className="block text-2xs text-[var(--text-muted)]">
                      {inquiryReportReasonLabel(row.reportReason)}
                    </span>
                  ) : null}
                </span>
              ),
            },
            {
              key: 'title',
              header: '제목',
              render: (row) => (
                <Link
                  href={`/admin/inquiries/${row.inquiryId}`}
                  onClick={(event) => event.stopPropagation()}
                  className="block max-w-[420px] truncate font-medium text-[var(--text-strong)] hover:text-[var(--blue700)] hover:underline transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
                  title={row.title}
                >
                  {row.title}
                </Link>
              ),
            },
            {
              key: 'requester',
              header: '문의자',
              width: 'w-[160px]',
              render: (row) => (
                <span className="block truncate text-[var(--text-muted)]" title={requesterContact(row)}>
                  {requesterLabel(row)}
                </span>
              ),
            },
            {
              key: 'replyCount',
              header: '답변',
              align: 'center',
              width: 'w-[64px]',
              render: (row) => <span className="tabular-nums text-[var(--text-muted)]">{row.replyCount}</span>,
            },
          ]}
        />
      </div>

      {drawerInquiryId ? (
        <InquiryQuickDrawer
          inquiryId={drawerInquiryId}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onToast={showToast}
        />
      ) : null}

      <AdminToasts toasts={toasts} />
    </>
  );
}
