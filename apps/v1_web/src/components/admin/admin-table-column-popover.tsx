'use client';

import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, GripVertical, RotateCcw, X } from 'lucide-react';
import type { AdminTableBaseColumn, AdminTableSortDirection } from './admin-table-state';

export interface AdminTableColumnPopoverProps {
  orderedColumns: readonly AdminTableBaseColumn[];
  hiddenSet: ReadonlySet<string>;
  columnWidths: Readonly<Record<string, number>>;
  isCustomized: boolean;
  onToggleVisibility: (key: string) => void;
  onMoveByStep: (key: string, delta: -1 | 1) => void;
  onResetColumnWidth: (key: string) => void;
  onResetAll: () => void;
}

/**
 * 테이블 상단 유틸리티의 「컬럼 설정」 팝오버 —
 * 컬럼 표시/숨김, 키보드·버튼 기반 순서 이동, 너비 확인·개별 초기화, 전체 초기화를 제공한다.
 */
export function AdminTableColumnPopover({
  orderedColumns,
  hiddenSet,
  columnWidths,
  isCustomized,
  onToggleVisibility,
  onMoveByStep,
  onResetColumnWidth,
  onResetAll,
}: AdminTableColumnPopoverProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const visibleCount = orderedColumns.filter((c) => !hiddenSet.has(c.key)).length;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onMouseDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative flex items-center gap-1.5">
      {isCustomized ? (
        <button
          type="button"
          onClick={onResetAll}
          className="relative tm-admin-hit inline-flex h-7 items-center gap-1 rounded-md px-2 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <RotateCcw size={12} aria-hidden="true" />
          <span>초기화</span>
        </button>
      ) : null}

      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setOpen((prev) => !prev)}
        className={[
          'relative tm-admin-hit inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[length:var(--font-size-caption)] font-semibold transition-colors',
          'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
          open || isCustomized
            ? 'border-[var(--blue500)]/50 bg-[var(--blue50)]/60 text-[var(--blue700)]'
            : 'border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:bg-[var(--surface-soft)]',
        ].join(' ')}
      >
        <Columns3 size={13} aria-hidden="true" />
        <span>컬럼 설정</span>
      </button>

      {open ? (
        <div
          id={popoverId}
          role="dialog"
          aria-label="테이블 컬럼 설정"
          className="absolute right-0 top-full z-40 mt-1.5 w-[280px] rounded-xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-dropdown)]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--list-row-border)] px-3 py-2.5">
            <div>
              <p className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)]">컬럼 설정</p>
              <p className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                표시·순서·너비는 이 표에 자동 저장돼요.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              aria-label="컬럼 설정 닫기"
              className="relative tm-admin-hit inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <ul className="max-h-[280px] divide-y divide-[var(--list-row-border)] overflow-y-auto px-1.5 py-1">
            {orderedColumns.map((col, idx) => {
              const visible = !hiddenSet.has(col.key);
              const disableHide = visible && visibleCount <= 1;
              const width = columnWidths[col.key];
              const canMove = col.reorderable !== false;
              return (
                <li key={col.key} className="flex items-center justify-between gap-2 px-1.5 py-1.5">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-[length:var(--font-size-caption)] font-medium text-[var(--text-strong)]">
                    <input
                      type="checkbox"
                      checked={visible}
                      disabled={disableHide}
                      onChange={() => onToggleVisibility(col.key)}
                      className="h-3.5 w-3.5 shrink-0 rounded border-[var(--border-strong)] accent-[var(--blue500)] disabled:cursor-not-allowed disabled:opacity-40"
                    />
                    <span className="truncate">{col.header}</span>
                  </label>

                  <div className="flex shrink-0 items-center gap-1">
                    {typeof width === 'number' ? (
                      <button
                        type="button"
                        onClick={() => onResetColumnWidth(col.key)}
                        aria-label={`${col.header} 너비 초기화`}
                        title="클릭하여 기본 너비로 되돌리기"
                        className="inline-flex items-center gap-0.5 rounded bg-[var(--surface-soft)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-medium tabular-nums text-[var(--text-muted)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500"
                      >
                        <span>{width}px</span>
                        <X size={10} aria-hidden="true" />
                      </button>
                    ) : null}

                    {canMove ? (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveByStep(col.key, -1)}
                          aria-label={`${col.header} 왼쪽으로 이동`}
                          className="relative tm-admin-hit inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-blue-500"
                        >
                          <ArrowUp size={12} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedColumns.length - 1}
                          onClick={() => onMoveByStep(col.key, 1)}
                          aria-label={`${col.header} 오른쪽으로 이동`}
                          className="relative tm-admin-hit inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-blue-500"
                        >
                          <ArrowDown size={12} aria-hidden="true" />
                        </button>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-between gap-2 border-t border-[var(--list-row-border)] px-3 py-2">
            <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
              {visibleCount}/{orderedColumns.length}개 표시
            </span>
            <button
              type="button"
              disabled={!isCustomized}
              onClick={() => {
                onResetAll();
                setOpen(false);
                triggerRef.current?.focus();
              }}
              className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue600)] transition-colors hover:text-[var(--blue700)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-500 rounded"
            >
              모든 설정 초기화
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface AdminInteractiveThProps {
  colKey: string;
  header: string;
  align?: 'left' | 'center' | 'right';
  className?: string;
  defaultWidth?: number;
  customWidth?: number;
  canSort?: boolean;
  isSorted?: boolean;
  sortDirection?: AdminTableSortDirection;
  onSortClick?: () => void;
  canReorder?: boolean;
  isDragging?: boolean;
  dropSide?: 'left' | 'right' | null;
  onDragStart?: (event: DragEvent<HTMLElement>) => void;
  onDragOver?: (event: DragEvent<HTMLElement>) => void;
  onDragLeave?: (event: DragEvent<HTMLElement>) => void;
  onDrop?: (event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  canResize?: boolean;
  isResizing?: boolean;
  onStartResize?: (startClientX: number, startWidth: number) => void;
  onResetWidth?: () => void;
}

/**
 * 공용 인터랙티브 테이블 헤더 셀 —
 * 정렬 버튼(`th.textContent === header` 보장), 드래그 순서 변경, 우측 경계선 너비 조절을
 * `AdminDataTable` 외 경량 테이블(지표·순위·광고성과·조별순위)에서도 동일하게 제공한다.
 */
export function AdminInteractiveTh({
  colKey,
  header,
  align = 'left',
  className = '',
  defaultWidth,
  customWidth,
  canSort = true,
  isSorted = false,
  sortDirection = 'asc',
  onSortClick,
  canReorder = true,
  isDragging = false,
  dropSide = null,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  canResize = true,
  isResizing = false,
  onStartResize,
  onResetWidth,
}: AdminInteractiveThProps) {
  const ariaSort = canSort
    ? isSorted
      ? sortDirection === 'asc'
        ? 'ascending'
        : 'descending'
      : 'none'
    : undefined;

  const widthStyle =
    typeof customWidth === 'number'
      ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` }
      : typeof defaultWidth === 'number'
        ? { width: defaultWidth }
        : undefined;

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      draggable={canReorder ? true : undefined}
      onDragStart={canReorder ? onDragStart : undefined}
      onDragOver={canReorder ? onDragOver : undefined}
      onDragLeave={canReorder ? onDragLeave : undefined}
      onDrop={canReorder ? onDrop : undefined}
      onDragEnd={canReorder ? onDragEnd : undefined}
      style={widthStyle}
      className={[
        'relative group/th whitespace-nowrap select-none',
        align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left',
        typeof customWidth === 'number' ? 'overflow-hidden' : '',
        isDragging ? 'opacity-50' : '',
        dropSide === 'left' ? 'shadow-[inset_2px_0_0_var(--blue500)]' : '',
        dropSide === 'right' ? 'shadow-[inset_-2px_0_0_var(--blue500)]' : '',
        className,
      ].filter(Boolean).join(' ')}
    >
      <div
        className={[
          'inline-flex max-w-full items-center gap-0.5',
          align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start',
        ].join(' ')}
      >
        {canReorder ? (
          <GripVertical
            size={11}
            aria-hidden="true"
            className="shrink-0 cursor-grab text-[var(--text-muted)] opacity-0 transition-opacity group-hover/th:opacity-65"
          />
        ) : null}
        {canSort && onSortClick ? (
          <button
            type="button"
            onClick={onSortClick}
            className={[
              'inline-flex min-w-0 items-center gap-1 font-semibold transition-colors hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 rounded',
              isSorted ? 'text-[var(--blue700)]' : '',
              align === 'right' ? 'flex-row-reverse' : '',
            ].filter(Boolean).join(' ')}
          >
            <span className="truncate">{header}</span>
            {isSorted ? (
              sortDirection === 'asc' ? (
                <ArrowUp size={12} className="shrink-0 text-[var(--blue600)]" aria-hidden="true" />
              ) : (
                <ArrowDown size={12} className="shrink-0 text-[var(--blue600)]" aria-hidden="true" />
              )
            ) : (
              <ArrowUpDown
                size={11}
                className="shrink-0 opacity-35 transition-opacity group-hover/th:opacity-80"
                aria-hidden="true"
              />
            )}
          </button>
        ) : (
          <span className="truncate">{header}</span>
        )}
      </div>

      {canResize && onStartResize ? (
        <div
          aria-hidden="true"
          draggable={false}
          data-col-resize={colKey}
          title="드래그하여 컬럼 너비 조절 (더블클릭 초기화)"
          onClick={(event) => event.stopPropagation()}
          onDragStart={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
            event.preventDefault();
            const thEl = event.currentTarget.closest('th');
            const measured = thEl ? Math.round(thEl.getBoundingClientRect().width) : 0;
            const startWidth = customWidth ?? (measured > 0 ? measured : (defaultWidth ?? 120));
            onStartResize(event.clientX, startWidth);
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            onResetWidth?.();
          }}
          className="group/resizer absolute right-0 top-0 bottom-0 z-10 flex w-2 cursor-col-resize items-center justify-center select-none"
        >
          <span
            className={[
              'h-3.5 w-[2px] rounded-full transition-colors',
              isResizing
                ? 'bg-[var(--blue500)]'
                : 'bg-transparent group-hover/th:bg-[var(--border-strong)] group-hover/resizer:bg-[var(--blue500)]',
            ].join(' ')}
          />
        </div>
      ) : null}
    </th>
  );
}
