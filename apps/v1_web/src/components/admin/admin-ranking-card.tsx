'use client';

import { useMemo, type ReactNode } from 'react';
import { AdminEmpty } from './admin-empty';
import { AdminInteractiveTh, AdminTableColumnPopover } from './admin-table-column-popover';
import { sortAdminRows, useAdminTableState } from './admin-table-state';

export interface AdminRankingRow {
  key: string;
  name: string;
  sub?: ReactNode;
  played?: number;
  value: number;
  displayValue: string;
  /** 표준 경쟁 순위(1-based). 전달 시 동점자 전원에게 상위 강조를 적용한다. */
  rank?: number;
  /** 순위 표시 라벨(예: '공동 1위', '1위'). 미전달 시 index+1 을 쓴다. */
  rankLabel?: string;
  /** 0~100 비례 막대 너비(%). 미전달 시 숫자만 표시한다. */
  barPercent?: number;
}

export type AdminRankingBarTone = 'blue' | 'green' | 'amber';

const BAR_FILL: Record<AdminRankingBarTone, string> = {
  blue: 'bg-[var(--blue500)]',
  green: 'bg-[var(--green500)]',
  amber: 'bg-[var(--orange500)]',
};

function rankBadgeClass(rankZeroBased: number): string {
  if (rankZeroBased <= 2) return 'text-[var(--blue600)] font-bold';
  return 'text-[var(--text-muted)] font-semibold';
}

interface AdminRankingCardProps {
  title: string;
  description?: string;
  badge?: string;
  icon?: ReactNode;
  rows: readonly AdminRankingRow[];
  valueLabel: string;
  showPlayed?: boolean;
  barTone?: AdminRankingBarTone;
  emptyTitle?: string;
  emptyDescription?: string;
  compactEmpty?: boolean;
}

interface RankingCol {
  key: 'rank' | 'name' | 'played' | 'value';
  header: string;
  align: 'left' | 'center' | 'right';
  widthClass?: string;
}

/**
 * 어드민 공용 순위·집계 카드 — 상단 헤더 + 비례 막대(desktop) + 단일 인터랙티브 테이블(정렬·너비·순서 조절).
 */
export function AdminRankingCard({
  title,
  description,
  badge,
  icon,
  rows,
  valueLabel,
  showPlayed = true,
  barTone = 'blue',
  emptyTitle = '아직 집계할 기록이 없어요.',
  emptyDescription,
  compactEmpty = false,
}: AdminRankingCardProps) {
  const columns = useMemo<RankingCol[]>(
    () => [
      { key: 'rank', header: '순위', align: 'center', widthClass: 'w-16' },
      { key: 'name', header: '이름', align: 'left' },
      ...(showPlayed ? [{ key: 'played' as const, header: '경기', align: 'center' as const, widthClass: 'w-16' }] : []),
      { key: 'value', header: valueLabel, align: 'right', widthClass: 'w-36' },
    ],
    [showPlayed, valueLabel],
  );

  const tableState = useAdminTableState({
    tableId: `ranking:${title}`,
    columns,
  });

  const displayRows = useMemo(() => {
    const indexed = rows.map((row, index) => ({ row, originalIndex: index }));
    if (!tableState.internalSort) return indexed;
    const { key, direction } = tableState.internalSort;
    return sortAdminRows(
      indexed,
      (entry) => {
        if (key === 'rank') return entry.row.rank ?? entry.originalIndex + 1;
        if (key === 'name') return entry.row.name;
        if (key === 'played') return entry.row.played ?? 0;
        return entry.row.value;
      },
      direction,
    );
  }, [rows, tableState.internalSort]);

  return (
    <section className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
      <div className="px-4 py-3.5 border-b border-[var(--list-row-border)] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {icon && (
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-soft)] text-[var(--text-body)]" aria-hidden="true">
                {icon}
              </span>
            )}
            <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">{title}</h3>
          </div>
          {description ? (
            <p className="mt-1 text-[length:var(--font-size-caption)] leading-relaxed text-[var(--text-muted)]">{description}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {badge ? (
            <span className="shrink-0 rounded-full bg-[var(--surface-soft)] px-2.5 py-1 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
              {badge}
            </span>
          ) : null}
          {rows.length > 0 ? (
            <AdminTableColumnPopover
              orderedColumns={tableState.orderedColumns}
              hiddenSet={tableState.hiddenSet}
              columnWidths={tableState.columnWidths}
              isCustomized={tableState.isCustomized}
              onToggleVisibility={tableState.toggleColumnVisibility}
              onMoveByStep={tableState.moveColumnByStep}
              onResetColumnWidth={tableState.resetColumnWidth}
              onResetAll={tableState.resetAll}
            />
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        compactEmpty ? (
          <div className="px-4 py-6 text-center">
            <p className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-muted)]">{emptyTitle}</p>
            {emptyDescription ? (
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{emptyDescription}</p>
            ) : null}
          </div>
        ) : (
          <div className="p-4">
            <AdminEmpty title={emptyTitle} description={emptyDescription} />
          </div>
        )
      ) : (
        <div className="relative overflow-x-auto rounded-b-xl">
          <table className="w-full min-w-[340px] text-[length:var(--font-size-label)] text-[var(--text-body)]">
            <colgroup>
              {tableState.visibleColumns.map((col) => {
                const customWidth = tableState.columnWidths[col.key];
                return (
                  <col
                    key={col.key}
                    data-col-key={col.key}
                    style={typeof customWidth === 'number' ? { width: `${customWidth}px` } : undefined}
                  />
                );
              })}
            </colgroup>
            <thead className="sticky top-0 bg-[var(--card-surface)] border-b border-[var(--list-row-border)] text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              <tr>
                {tableState.visibleColumns.map((col) => (
                  <AdminInteractiveTh
                    key={col.key}
                    colKey={col.key}
                    header={col.header}
                    align={col.align}
                    customWidth={tableState.columnWidths[col.key]}
                    isSorted={tableState.internalSort?.key === col.key}
                    sortDirection={tableState.internalSort?.direction ?? 'asc'}
                    onSortClick={() => tableState.toggleInternalSort(col.key)}
                    canReorder={tableState.visibleColumns.length > 1}
                    onDragStart={(event) => tableState.onHeaderDragStart(col.key, event)}
                    onDragOver={(event) => tableState.onHeaderDragOver(col.key, event)}
                    onDragLeave={(event) => tableState.onHeaderDragLeave(col.key, event)}
                    onDrop={(event) => tableState.onHeaderDrop(col.key, event)}
                    onDragEnd={tableState.onHeaderDragEnd}
                    onStartResize={(x, w, thEl) => tableState.startResize(col.key, x, w, thEl)}
                    onResetWidth={() => tableState.resetColumnWidth(col.key)}
                    className={`px-3 py-2.5 font-semibold ${tableState.columnWidths[col.key] ? '' : (col.widthClass ?? '')}`}
                  />
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--list-row-border)]">
              {displayRows.map(({ row, originalIndex }) => (
                <tr key={row.key} className="hover:bg-[var(--card-surface-muted)] transition-colors">
                  {tableState.visibleColumns.map((col) => {
                    const customWidth = tableState.columnWidths[col.key];
                    const widthStyle =
                      typeof customWidth === 'number'
                        ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` }
                        : undefined;
                    if (col.key === 'rank') {
                      return (
                        <td
                          key={col.key}
                          style={widthStyle}
                          className={`px-3 py-3 text-center tabular-nums align-middle whitespace-nowrap ${customWidth ? 'overflow-hidden' : ''}`}
                        >
                          <span className={`inline-flex h-6 min-w-6 items-center justify-center text-[length:var(--font-size-label)] ${rankBadgeClass((row.rank ?? originalIndex + 1) - 1)}`}>
                            {row.rankLabel ?? originalIndex + 1}
                          </span>
                        </td>
                      );
                    }
                    if (col.key === 'name') {
                      return (
                        <td
                          key={col.key}
                          style={widthStyle}
                          className={`px-3 py-3 align-middle min-w-0 ${customWidth ? 'overflow-hidden' : ''}`}
                        >
                          <div className="font-semibold text-[var(--text-strong)]">{row.name}</div>
                          {row.sub ? (
                            <div className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{row.sub}</div>
                          ) : null}
                        </td>
                      );
                    }
                    if (col.key === 'played') {
                      return (
                        <td
                          key={col.key}
                          style={widthStyle}
                          className={`px-3 py-3 text-center tabular-nums text-[var(--text-muted)] align-middle ${customWidth ? 'overflow-hidden' : ''}`}
                        >
                          {row.played ?? 0}
                        </td>
                      );
                    }
                    return (
                      <td
                        key={col.key}
                        style={widthStyle}
                        className={`px-3.5 py-3 text-right tabular-nums align-middle ${customWidth ? 'overflow-hidden' : ''}`}
                      >
                        <div className="inline-flex items-center justify-end gap-2">
                          {typeof row.barPercent === 'number' ? (
                            <span
                              aria-hidden="true"
                              className="hidden sm:inline-block h-1.5 w-16 overflow-hidden rounded-full bg-[var(--surface-soft)]"
                            >
                              <span
                                className={`block h-full rounded-full ${BAR_FILL[barTone]}`}
                                style={{ width: `${row.barPercent <= 0 ? 0 : Math.max(8, Math.min(100, row.barPercent))}%` }}
                              />
                            </span>
                          ) : null}
                          <span className="font-bold whitespace-nowrap text-[var(--text-strong)]">{row.displayValue}</span>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
