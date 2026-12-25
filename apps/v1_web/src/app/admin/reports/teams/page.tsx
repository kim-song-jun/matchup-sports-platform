'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AdminDataTable, AdminEmpty, AdminLinkButton, AdminPageHeader, AdminStatusPill } from '@/components/admin';
import type { AdminTableColumn } from '@/components/admin';
import { useV1AdminReportedTeams } from '@/hooks/admin/use-v1-admin-moderation';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { formatAdminDateTime } from '@/lib/date-utils';
import { inquiryReportReasonLabel } from '@/lib/v1-status-labels';
import type { V1AdminReportedTeamRow } from '@/types/api';

// 목록에서 참조하는 건수만큼 가져온다 — 별도 페이지네이션 없이 한 화면에 다 보여준다
// (서버가 이미 건수 내림차순으로 정렬해 준다, 스펙 §7(b)).
const REPORTED_TEAMS_LIMIT = 50;

/** 색만으로 상태를 구분하지 않는다 — '정지됨'/'활성' 텍스트를 항상 함께 보여준다. */
function teamStatusLabel(status: string | null): string {
  if (status === 'suspended') return '정지됨';
  if (status === 'active') return '활성';
  return '알 수 없음';
}

/** 팀이 삭제됐을 수 있다(널) — 딥링크 자체는 teamId 만 있으면 여전히 유효하므로 링크는 유지한다. */
function teamNameLabel(row: V1AdminReportedTeamRow): string {
  return row.name ?? `삭제된 팀 (${row.teamId.slice(0, 8)})`;
}

export default function AdminReportedTeamsPage() {
  const router = useRouter();
  const { data, isPending, isError, error, refetch } = useV1AdminReportedTeams(REPORTED_TEAMS_LIMIT);

  const rows = data?.items ?? [];
  const windowDays = data?.windowDays ?? 30;
  const errorMessage = isError
    ? extractOperatorErrorMessage(error, '신고 누적 팀 목록을 불러오지 못했어요.')
    : undefined;

  const columns: AdminTableColumn<V1AdminReportedTeamRow>[] = [
    {
      key: 'team',
      header: '팀',
      // items-start 가 없으면 flex-col 의 기본 align-items: stretch 가 상태 pill 을 열 폭
      // 전체로 늘린다 — alpha 캡처에서 파란 배지가 팀 칸을 가득 채운 것이 이것이다.
      render: (row) => (
        <div className="flex flex-col items-start gap-1">
          {/* #657 딥링크 재사용 — 그 팀의 신고만 필터된 문의 목록으로 이동한다. */}
          <Link
            href={`/admin/inquiries?category=report&reportedTeamId=${encodeURIComponent(row.teamId)}`}
            onClick={(event) => event.stopPropagation()}
            className="font-medium text-[var(--text-strong)] hover:text-[var(--blue700)] hover:underline transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
          >
            {teamNameLabel(row)}
          </Link>
          {row.status ? (
            <AdminStatusPill status={row.status} label={teamStatusLabel(row.status)} />
          ) : (
            <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">상태 알 수 없음</span>
          )}
        </div>
      ),
    },
    {
      key: 'recentCount',
      header: `최근 ${windowDays}일`,
      align: 'center',
      width: 'w-[104px]',
      render: (row) => <span className="tabular-nums text-[var(--text-body)]">{row.recentCount}</span>,
    },
    {
      key: 'totalCount',
      header: '전체',
      align: 'center',
      width: 'w-[80px]',
      render: (row) => (
        <span className="tabular-nums font-semibold text-[var(--text-strong)]">{row.totalCount}</span>
      ),
    },
    {
      key: 'topReason',
      header: '주요 사유',
      width: 'w-[120px]',
      render: (row) => (
        <span className="text-[var(--text-muted)]">
          {row.topReason ? inquiryReportReasonLabel(row.topReason) : '—'}
        </span>
      ),
    },
    {
      key: 'lastReportedAt',
      header: '마지막 신고',
      width: 'w-[140px]',
      render: (row) => (
        <span className="whitespace-nowrap text-[var(--text-muted)]">
          {row.lastReportedAt ? formatAdminDateTime(row.lastReportedAt) : '—'}
        </span>
      ),
    },
  ];

  return (
    <>
      <AdminPageHeader
        eyebrow="콘텐츠"
        title="신고 누적 팀"
        description="누적 신고가 많은 순이에요."
        back={{ fallbackHref: '/admin/inquiries', label: '문의 관리' }}
      />

      <div className="tm-content-enter">
        <AdminDataTable<V1AdminReportedTeamRow>
          columns={columns}
          rows={rows}
          keyExtractor={(row) => row.teamId}
          loading={isPending && rows.length === 0}
          error={errorMessage}
          onRetry={() => void refetch()}
          onRowClick={(row) => router.push(`/admin/inquiries?category=report&reportedTeamId=${encodeURIComponent(row.teamId)}`)}
          rowClickLabel={(row) => `${teamNameLabel(row)} 신고 문의 보기`}
          fitContainer
          stickyActions={false}
          renderMobileCard={(row) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {row.status ? (
                    <AdminStatusPill status={row.status} label={teamStatusLabel(row.status)} />
                  ) : (
                    <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">상태 알 수 없음</span>
                  )}
                  <span className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                    {row.topReason ? inquiryReportReasonLabel(row.topReason) : '사유 없음'}
                  </span>
                </div>
                <span className="shrink-0 text-[length:var(--font-size-micro)] font-semibold tabular-nums text-[var(--text-strong)]">
                  전체 {row.totalCount}건 · 최근 {windowDays}일 {row.recentCount}건
                </span>
              </div>
              <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                {teamNameLabel(row)}
              </p>
              <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                마지막 신고 {row.lastReportedAt ? formatAdminDateTime(row.lastReportedAt) : '—'}
              </p>
            </div>
          )}
          renderActions={(row) =>
            row.name ? (
              <AdminLinkButton
                href={`/admin/teams/${encodeURIComponent(row.teamId)}`}
                variant="ghost"
                size="sm"
              >
                팀 상세
              </AdminLinkButton>
            ) : null
          }
          empty={
            <AdminEmpty
              title="신고 누적된 팀이 없어요"
              description="같은 팀이 반복 신고되면 여기에 표시돼요."
            />
          }
          tableMaxWidth="max-w-none"
        />
      </div>
    </>
  );
}
