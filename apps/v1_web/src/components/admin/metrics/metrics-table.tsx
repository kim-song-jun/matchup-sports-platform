'use client';

import { useMemo, type ReactNode } from 'react';
import { AdminInteractiveTh, AdminTableColumnPopover } from '../admin-table-column-popover';
import { compareAdminValues, extractReactText, useAdminTableState } from '../admin-table-state';

export interface MetricsTableColumn<Row> {
  key: string;
  header: string;
  numeric?: boolean;
  render: (row: Row) => ReactNode;
  sortValue?: (row: Row) => string | number | Date | boolean | null | undefined;
}

interface MetricsTableProps<Row> {
  caption: string;
  columns: readonly MetricsTableColumn<Row>[];
  rows: readonly Row[];
  getKey: (row: Row) => string;
  /** 줄이 많은 표(일별 90줄)가 카드를 밀어내지 않게 높이를 제한한다. */
  scrollable?: boolean;
}

/** 기록 없음('–')은 눈으로는 대시, 스크린리더에는 "기록 없음"으로 읽힌다. 숫자 0 과 섞이지 않는다. */
export function TableValue({ text }: { text: string }) {
  if (text !== '–') return <>{text}</>;
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">기록 없음</span>
    </>
  );
}

export function MetricsTable<Row>({ caption, columns, rows, getKey, scrollable = false }: MetricsTableProps<Row>) {
  const tableState = useAdminTableState({
    tableId: `metrics:${caption}`,
    columns,
  });

  const displayRows = useMemo(() => {
    if (!tableState.internalSort) return rows;
    const target = columns.find((col) => col.key === tableState.internalSort?.key);
    if (!target) return rows;
    const direction = tableState.internalSort.direction;
    return [...rows]
      .map((row, index) => ({
        row,
        index,
        value: target.sortValue ? target.sortValue(row) : extractReactText(target.render(row)),
      }))
      .sort((a, b) => {
        const cmp = compareAdminValues(a.value, b.value, direction);
        return cmp !== 0 ? cmp : a.index - b.index;
      })
      .map((entry) => entry.row);
  }, [rows, columns, tableState.internalSort]);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-end">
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
      </div>
      <div
        role="region"
        aria-label={caption}
        tabIndex={0}
        className={`relative ${scrollable ? 'max-h-80' : ''} overflow-auto rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]`}
      >
        <table className="w-full border-collapse text-[length:var(--font-size-label)]">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 z-10 bg-[var(--card-surface)]">
            <tr className="border-b border-[var(--border)]">
              {tableState.visibleColumns.map((column) => (
                <AdminInteractiveTh
                  key={column.key}
                  colKey={column.key}
                  header={column.header}
                  align={column.numeric ? 'right' : 'left'}
                  customWidth={tableState.columnWidths[column.key]}
                  isSorted={tableState.internalSort?.key === column.key}
                  sortDirection={tableState.internalSort?.direction ?? 'asc'}
                  onSortClick={() => tableState.toggleInternalSort(column.key)}
                  canReorder={tableState.visibleColumns.length > 1}
                  isDragging={tableState.draggingKey === column.key}
                  dropSide={tableState.dragOverKey === column.key ? tableState.dragOverSide : null}
                  onDragStart={(event) => tableState.onHeaderDragStart(column.key, event)}
                  onDragOver={(event) => tableState.onHeaderDragOver(column.key, event)}
                  onDragLeave={(event) => tableState.onHeaderDragLeave(column.key, event)}
                  onDrop={(event) => tableState.onHeaderDrop(column.key, event)}
                  onDragEnd={tableState.onHeaderDragEnd}
                  isResizing={tableState.resizingKey === column.key}
                  onStartResize={(x, w) => tableState.startResize(column.key, x, w)}
                  onResetWidth={() => tableState.resetColumnWidth(column.key)}
                  className="bg-[var(--card-surface)] px-3 py-2 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]"
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {displayRows.map((row) => (
              <tr key={getKey(row)} className="border-b border-[var(--list-row-border)] last:border-b-0">
                {tableState.visibleColumns.map((column) => {
                  const customWidth = tableState.columnWidths[column.key];
                  return (
                    <td
                      key={column.key}
                      style={
                        typeof customWidth === 'number'
                          ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` }
                          : undefined
                      }
                      className={`whitespace-nowrap px-3 py-2 text-[var(--text-strong)] ${column.numeric ? 'text-right tabular-nums' : 'text-left'} ${typeof customWidth === 'number' ? 'overflow-hidden' : ''}`}
                    >
                      {column.render(row)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
