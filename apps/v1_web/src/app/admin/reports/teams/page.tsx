'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AdminButton,
  AdminDataTable,
  AdminEmpty,
  AdminLinkButton,
  AdminPageHeader,
  AdminReasonModal,
  AdminStatusPill,
  AdminToasts,
  STATUS_META,
  useAdminToast,
} from '@/components/admin';
import type { AdminTableColumn } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1AdminReportedTeams, useV1ChangeTeamStatus } from '@/hooks/admin/use-v1-admin-moderation';
import { extractErrorCode, extractOperatorErrorMessage } from '@/lib/error-message';
import { formatAdminDateTime } from '@/lib/date-utils';
import {
  dissolutionBlockerItemSummary,
  dissolutionBlockerTitle,
  dissolutionBlockersFromError,
} from '@/lib/team-dissolution-blockers';
import { inquiryReportReasonLabel } from '@/lib/v1-status-labels';
import type { V1AdminReportedTeamRow, V1TeamDissolutionBlocker } from '@/types/api';

const TEAM_STATUS_OPTIONS = [
  { value: 'active', label: STATUS_META['active']?.label ?? '활성' },
  { value: 'suspended', label: STATUS_META['suspended']?.label ?? '정지' },
  { value: 'archived', label: STATUS_META['archived']?.label ?? '보관' },
];

type StatusModalNotice =
  | { kind: 'archive_blocked'; message: string; blockers: V1TeamDissolutionBlocker[] }
  | { kind: 'restore_name_taken'; message: string; teamId: string };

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
  const canWrite = useAdminCanWrite();
  const { data, isPending, isError, error, refetch } = useV1AdminReportedTeams(REPORTED_TEAMS_LIMIT);
  const statusMutation = useV1ChangeTeamStatus();
  const { toasts, showToast } = useAdminToast();
  const [modalRow, setModalRow] = useState<V1AdminReportedTeamRow | null>(null);
  const [statusNotice, setStatusNotice] = useState<StatusModalNotice | null>(null);

  const handleStatusSubmit = (status: string, reason: string) => {
    if (!modalRow) return;
    const teamId = modalRow.teamId;
    setStatusNotice(null);
    statusMutation.mutate(
      { id: teamId, status, reason },
      {
        onSuccess: () => {
          setModalRow(null);
          setStatusNotice(null);
          showToast('팀 상태를 변경했어요.', 'success');
          void refetch();
        },
        onError: (err) => {
          const blockers = dissolutionBlockersFromError(err);
          if (blockers) {
            setStatusNotice({
              kind: 'archive_blocked',
              message: extractOperatorErrorMessage(err, '보관을 막는 항목이 있어요. 먼저 정리해 주세요.'),
              blockers,
            });
            return;
          }
          if (extractErrorCode(err) === 'TEAM_RESTORE_NAME_TAKEN') {
            setStatusNotice({
              kind: 'restore_name_taken',
              message: extractOperatorErrorMessage(err, '같은 종목·지역에 같은 이름의 팀이 있어 복구할 수 없어요.'),
              teamId,
            });
            return;
          }
          showToast(extractOperatorErrorMessage(err, '처리 중 오류가 발생했어요.'), 'error');
        },
      },
    );
  };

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
        eyebrow="회원·팀"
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
              <div className="flex items-center justify-end gap-1.5">
                <AdminLinkButton
                  href={`/admin/teams/${encodeURIComponent(row.teamId)}`}
                  variant="ghost"
                  size="sm"
                >
                  팀 상세
                </AdminLinkButton>
                {canWrite ? (
                  <AdminButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setStatusNotice(null);
                      setModalRow(row);
                    }}
                  >
                    상태 변경
                  </AdminButton>
                ) : null}
              </div>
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

      <AdminReasonModal
        open={Boolean(modalRow)}
        title="팀 상태 변경"
        currentStatus={modalRow?.status ?? undefined}
        statusOptions={TEAM_STATUS_OPTIONS}
        onSubmit={handleStatusSubmit}
        onClose={() => {
          if (!statusMutation.isPending) {
            setModalRow(null);
            setStatusNotice(null);
          }
        }}
        pending={statusMutation.isPending}
        error={
          statusNotice?.kind === 'archive_blocked' ? (
            <>
              <p className="font-semibold">{statusNotice.message}</p>
              <ul className="mt-2 flex flex-col gap-2" aria-label="보관을 막는 항목">
                {statusNotice.blockers.map((blocker) => (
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
          ) : statusNotice?.kind === 'restore_name_taken' ? (
            <>
              <p className="font-semibold">{statusNotice.message}</p>
              <p className="mt-1">팀 상세에서 이름을 바꾼 뒤 다시 보관을 풀어 주세요.</p>
              <AdminLinkButton
                href={`/admin/teams/${encodeURIComponent(statusNotice.teamId)}`}
                variant="secondary"
                size="sm"
                className="mt-2"
              >
                팀 상세에서 이름 바꾸기
              </AdminLinkButton>
            </>
          ) : null
        }
      />

      <AdminToasts toasts={toasts} />
    </>
  );
}
