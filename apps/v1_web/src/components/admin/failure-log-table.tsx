'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { AdminButton, AdminDataTable, AdminEmpty } from '@/components/admin';
import type { AdminTableColumn } from '@/components/admin';

const MAX_BULK_ACK = 100;

/**
 * 실패 로그 테이블 공통 골격 — push-failure-table 과 sms-failure-table 이
 * 컬럼 정의만 다르고 ack 열·로딩·에러·빈 상태 코드가 사실상 동일하게 복제돼
 * 있었다(전수 감사 diff 실측 98%). 도메인 컬럼은 각 테이블 소관으로 남기고,
 * 공통 골격만 여기서 책임진다.
 */
export function FailureLogTable<T extends { id: string; acknowledgedAt: string | null }>({
  columns,
  rows,
  isLoading,
  isError,
  error,
  onRetry,
  onAck,
  onAckAll,
  totalUnackedCount,
  ackPending,
  ackAriaLabel,
  canWrite = true,
  emptyTitle,
  emptyDescription,
  renderMobileCard,
}: {
  /** 도메인 컬럼(확인 열 제외) — 확인 열은 골격이 항상 마지막에 붙인다 */
  columns: AdminTableColumn<T>[];
  rows: T[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  onAck: (ids: string[]) => void;
  /** 미확인 전체를 1회 트랜잭션으로 확인하는 서버 일괄 엔드포인트 콜백(100건 초과 잠김 해소). */
  onAckAll?: () => void;
  /** 서버 전체 미확인 누적 건수(100건 초과 시 실제 전체 건수 표기용). */
  totalUnackedCount?: number;
  ackPending: boolean;
  /** 같은 유형의 행끼리도 스크린리더에서 구분되게 하는 행별 라벨 */
  ackAriaLabel: (row: T) => string;
  /** false(support 읽기 전용)면 확인 버튼을 숨기고 상태만 보여준다 */
  canWrite?: boolean;
  emptyTitle: string;
  emptyDescription?: string;
  renderMobileCard?: (row: T) => ReactNode;
}) {
  const unackedIds = useMemo(
    () => rows.filter((row) => !row.acknowledgedAt).map((row) => row.id),
    [rows],
  );
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  useEffect(() => {
    const valid = new Set(unackedIds);
    setSelectedKeys((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [unackedIds]);

  const selectedUnackedIds = useMemo(() => {
    const selectedSet = new Set(selectedKeys);
    return unackedIds.filter((id) => selectedSet.has(id));
  }, [unackedIds, selectedKeys]);
  const effectiveTotalUnacked = Math.max(totalUnackedCount ?? 0, unackedIds.length);
  const showBulkControls = canWrite && effectiveTotalUnacked >= 2;

  const renderAckControl = (row: T) =>
    row.acknowledgedAt ? (
      <span className="inline-flex items-center gap-1 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
        <CheckCircle2 size={13} aria-hidden="true" />
        확인됨
      </span>
    ) : !canWrite ? (
      <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">미확인</span>
    ) : (
      <AdminButton
        type="button"
        variant="accent"
        size="sm"
        onClick={() => onAck([row.id])}
        disabled={ackPending}
        aria-label={ackAriaLabel(row)}
      >
        확인
      </AdminButton>
    );

  const allColumns: AdminTableColumn<T>[] = [
    ...columns,
    {
      key: 'ack',
      header: '확인',
      align: 'center',
      width: 'w-[88px]',
      sortable: false,
      render: renderAckControl,
    },
  ];

  const ackAllBatch = unackedIds.slice(0, MAX_BULK_ACK);
  const selectedBatch = selectedUnackedIds.slice(0, MAX_BULK_ACK);
  const ackAllCount = onAckAll ? effectiveTotalUnacked : ackAllBatch.length;

  return (
    <div className="flex flex-col gap-3">
      {showBulkControls ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            미확인 <strong className="font-semibold tabular-nums text-[var(--text-strong)]">{effectiveTotalUnacked.toLocaleString('ko-KR')}건</strong>
            {!onAckAll && unackedIds.length > MAX_BULK_ACK ? ` (최대 ${MAX_BULK_ACK}건씩 일괄 확인)` : null}
          </p>
          <AdminButton
            type="button"
            variant="secondary"
            size="sm"
            disabled={ackPending}
            onClick={() => (onAckAll ? onAckAll() : onAck(ackAllBatch))}
          >
            미확인 모두 확인 ({ackAllCount}건)
          </AdminButton>
        </div>
      ) : null}

      <AdminDataTable<T>
        columns={allColumns}
        rows={rows}
        keyExtractor={(row) => row.id}
        loading={isLoading}
        error={isError ? extractOperatorErrorMessage(error, '실패 기록을 불러오지 못했어요.') : undefined}
        onRetry={onRetry}
        empty={<AdminEmpty title={emptyTitle} description={emptyDescription} />}
        tableMaxWidth="max-w-none"
        fitContainer
        selectable={showBulkControls}
        selectedKeys={showBulkControls ? selectedKeys : undefined}
        onSelectionChange={showBulkControls ? setSelectedKeys : undefined}
        isRowSelectable={showBulkControls ? (row) => !row.acknowledgedAt : undefined}
        bulkActions={
          showBulkControls && selectedBatch.length > 0 ? (
            <AdminButton
              type="button"
              variant="primary"
              size="sm"
              disabled={ackPending}
              onClick={() => onAck(selectedBatch)}
            >
              선택 {selectedBatch.length}건 확인
            </AdminButton>
          ) : undefined
        }
        renderMobileCard={
          renderMobileCard
            ? (row) => (
                <div className="flex flex-col gap-2">
                  {renderMobileCard(row)}
                  <div className="flex justify-end border-t border-[var(--border)] pt-2">
                    {renderAckControl(row)}
                  </div>
                </div>
              )
            : undefined
        }
      />
    </div>
  );
}
