'use client';

import {
  useV1AckAllPushFailures,
  useV1AckPushFailures,
  useV1AdminMonitoringSummary,
  useV1RecentPushFailures,
} from '@/hooks/admin/use-v1-admin-console';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { AdminToasts, useAdminToast } from '@/components/admin';
import { FailureLogTable } from './failure-log-table';
import type { AdminTableColumn } from '@/components/admin';
import type { V1PushFailureSummary } from '@/types/api';

// 도메인 컬럼만 정의한다 — ack 열·로딩·에러·빈 상태는 FailureLogTable 골격 소관
// (sms-failure-table 과 98% 동일 복제였던 것을 골격으로 수렴).
const COLUMNS: AdminTableColumn<V1PushFailureSummary>[] = [
  {
    key: 'userIdHash',
    header: '사용자',
    render: (failure) => (
      <span className="font-mono text-[length:var(--font-size-label)] text-[var(--text-body)]">
        {failure.userIdHash}
      </span>
    ),
  },
  {
    key: 'endpointSuffix',
    header: '구독',
    render: (failure) => (
      <span className="font-mono text-[length:var(--font-size-label)] text-[var(--text-muted)]">
        …{failure.endpointSuffix}
      </span>
    ),
  },
  {
    key: 'statusCode',
    header: '상태 코드',
    align: 'center',
    width: 'w-[88px]',
    render: (failure) => (
      <span className="tabular-nums text-[var(--text-body)]">{failure.statusCode ?? '—'}</span>
    ),
  },
  {
    key: 'occurredAt',
    header: '발생 시각',
    render: (failure) => (
      <span className="text-[var(--text-muted)] whitespace-nowrap">{formatAdminDateTime(failure.occurredAt)}</span>
    ),
  },
];

// ── Component ─────────────────────────────────────────────────────────────
export function PushFailureTable() {
  const canWrite = useAdminCanWrite();
  const { toasts, showToast } = useAdminToast();
  const { data: failures, isLoading, isError, error, refetch } = useV1RecentPushFailures(100);
  const { data: monitoringSummary } = useV1AdminMonitoringSummary();
  const ackMutation = useV1AckPushFailures();
  const ackAllMutation = useV1AckAllPushFailures();

  return (
    <>
      <FailureLogTable<V1PushFailureSummary>
        columns={COLUMNS}
        rows={failures ?? []}
        isLoading={isLoading}
        isError={isError}
        error={error}
        onRetry={() => void refetch()}
        onAck={(ids) =>
          ackMutation.mutate(ids, {
            onSuccess: () =>
              showToast(ids.length > 1 ? `${ids.length}건을 일괄 확인 처리했어요.` : '확인 처리했어요.', 'success'),
            onError: (err) => showToast(extractOperatorErrorMessage(err, '확인 처리에 실패했어요.'), 'error'),
          })
        }
        onAckAll={() =>
          ackAllMutation.mutate(undefined, {
            onSuccess: (res) =>
              showToast(`${res.acknowledgedCount.toLocaleString('ko-KR')}건을 모두 확인 처리했어요.`, 'success'),
            onError: (err) => showToast(extractOperatorErrorMessage(err, '일괄 확인 처리에 실패했어요.'), 'error'),
          })
        }
        totalUnackedCount={monitoringSummary?.pushUnacked}
        ackPending={ackMutation.isPending || ackAllMutation.isPending}
        ackAriaLabel={(failure) => `${failure.userIdHash} 실패 알림 확인`}
        canWrite={canWrite}
        emptyTitle="최근 실패 기록이 없어요"
        renderMobileCard={(failure) => (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                {failure.userIdHash}
              </span>
              <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                {formatAdminDateTime(failure.occurredAt)}
              </span>
            </div>
            <p className="font-mono text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
              구독 …{failure.endpointSuffix} · 상태 코드 {failure.statusCode ?? '—'}
            </p>
          </div>
        )}
      />
      <AdminToasts toasts={toasts} />
    </>
  );
}
