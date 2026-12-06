'use client';

import { useState } from 'react';
import { useAdminPushHistory } from '@/hooks/use-admin-push-history';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import { adminPushGenderLabel, adminPushTargetLabel } from '@/lib/admin-labels';
import type { AdminPushHistoryItem } from '@/types/admin-push-history';
import type { V1AdminPushSendTarget } from '@/types/api';
import { AdminButton } from './admin-button';
import { AdminDataTable, type AdminTableColumn } from './admin-data-table';
import { AdminEmpty } from './admin-empty';
import { AdminInlineError } from './admin-inline-error';
import { AdminSelect } from './admin-select';
import { PushHistoryDetail } from './push-history-detail';

const TARGET_OPTIONS = [
  { value: '', label: '모든 발송' },
  { value: 'broadcast', label: '전체 발송' },
  { value: 'competition', label: '대회·리그 참가팀' },
  { value: 'user', label: '특정 회원' },
] as const;

const columns: AdminTableColumn<AdminPushHistoryItem>[] = [
  { key: 'title', header: '제목', render: (row) => <span className="block max-w-sm whitespace-pre-wrap break-words font-semibold">{row.title ?? '제목 미보관'}</span> },
  { key: 'createdAt', header: '발송 시각', width: 'w-[148px]', render: (row) => <span className="whitespace-nowrap text-[var(--text-muted)]">{formatAdminDateTime(row.createdAt)}</span> },
  {
    key: 'target', header: '대상', width: 'w-[180px]', render: (row) => (
      <span className="block max-w-xs break-words">
        {adminPushTargetLabel(row.target)}
        {row.target === 'competition' && <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{row.competition?.title ?? '대회·리그 이름 미보관'}</span>}
        {row.gender && <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{adminPushGenderLabel(row.gender)}</span>}
      </span>
    ),
  },
  { key: 'sender', header: '발송자', width: 'w-[120px]', render: (row) => <span className="whitespace-nowrap">{row.sender.name ?? '미보관'}</span> },
  { key: 'sent', header: '알림함 생성', align: 'right', width: 'w-[112px]', render: (row) => <span className="whitespace-nowrap tabular-nums">{row.sent === null ? '미보관' : `${row.sent.toLocaleString()}건`}</span> },
];

export function PushHistoryView() {
  const [target, setTarget] = useState<V1AdminPushSendTarget | undefined>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const query = useAdminPushHistory(target);
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">관리자가 직접 보낸 푸시 이력이에요. 자동 경기·채팅 알림은 포함하지 않아요.</p>
        <AdminSelect
          hideLabel
          ariaLabel="발송 대상 필터"
          value={target ?? ''}
          onChange={(value) => setTarget(value === '' ? undefined : value as V1AdminPushSendTarget)}
          options={TARGET_OPTIONS}
        />
      </div>
      <AdminDataTable columns={columns} rows={rows} keyExtractor={(row) => row.id} loading={query.isPending}
        error={query.isError && !query.data ? extractErrorMessage(query.error, '발송 이력을 불러오지 못했어요.') : undefined}
        onRetry={() => void query.refetch()} fitContainer dense tableMaxWidth="max-w-none"
        stickyActions={false}
        onRowClick={(row) => { setSelectedId(row.id); setOpen(true); }}
        rowClickLabel={(row) => `${row.title ?? '제목 미보관'} 발송 상세 보기`}
        renderMobileCard={(row) => (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                {adminPushTargetLabel(row.target)}
                {row.target === 'competition' && row.competition?.title ? ` · ${row.competition.title}` : ''}
              </span>
              <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                {formatAdminDateTime(row.createdAt)}
              </span>
            </div>
            <p className="truncate text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
              {row.title ?? '제목 미보관'}
            </p>
            <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
              {row.sender.name ?? '미보관'} · {row.sent === null ? '미보관' : `알림함 ${row.sent.toLocaleString()}건`}
            </p>
          </div>
        )}
        empty={<AdminEmpty title="발송 이력이 없어요" description="선택한 대상에 해당하는 수동 발송 기록이 없어요." />}
      />
      {query.isError && query.data && <AdminInlineError message="최신 이력을 불러오지 못했어요. 현재 보관된 목록을 표시하고 있어요." onRetry={() => void query.refetch()} />}
      {query.hasNextPage && (
        <div className="flex justify-center">
          <AdminButton variant="secondary" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? '불러오는 중…' : '이력 더 보기'}
          </AdminButton>
        </div>
      )}
      <PushHistoryDetail id={selectedId} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
