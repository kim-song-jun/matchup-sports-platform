'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, GripVertical, X } from 'lucide-react';
import { AdminButton } from './admin-button';
import { AdminEmpty } from './admin-empty';
import { PaginationBar, type PaginationBarProps } from '../v1-ui/pagination-bar';
import { AdminListSkeleton } from './admin-skeleton';
import { AdminTableColumnPopover } from './admin-table-column-popover';
import {
  extractReactText,
  sortAdminRows,
  useAdminTableState,
  type AdminTableSortDirection,
} from './admin-table-state';

export type { AdminTableSortDirection };

type TableViewportMode = 'both' | 'desktop' | 'mobile';

/**
 * 실제 브라우저에서는 활성 브레이크포인트(md 이상/미만) 트리 1개만 마운트해
 * 숨겨진 모바일 <li> + 중복 renderActions 훅 비용을 0으로 줄인다.
 * SSR 첫 페인트 및 jsdom(matchMedia 스텁이 양쪽 모두 false 반환)에서는 'both'를 유지한다.
 */
function useAdminTableViewportMode(): TableViewportMode {
  const [mode, setMode] = useState<TableViewportMode>('both');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mdUp = window.matchMedia('(min-width: 768px)');
    const ltMd = window.matchMedia('(max-width: 767px)');
    const sync = () => {
      if (mdUp.matches) setMode('desktop');
      else if (ltMd.matches) setMode('mobile');
      else setMode('both');
    };
    sync();
    mdUp.addEventListener('change', sync);
    ltMd.addEventListener('change', sync);
    return () => {
      mdUp.removeEventListener('change', sync);
      ltMd.removeEventListener('change', sync);
    };
  }, []);

  return mode;
}

// ── Column definition ─────────────────────────────────────────────────────
export interface AdminTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Text alignment for header + cells. Defaults to 'left'. */
  align?: 'left' | 'center' | 'right';
  /** Additional Tailwind classes applied to both th and td */
  className?: string;
  /**
   * Fixed-width Tailwind class applied to both th and td (e.g. 'w-[64px]').
   * Use this to prevent short numeric columns from spreading across wide
   * viewports when the table is w-full.
   */
  width?: string;
  /**
   * 정렬 허용 여부.
   * - `onSortChange`가 주어지면 `true`인 컬럼만 서버/외부 정렬한다.
   * - `onSortChange`가 없으면 기본값으로 모든 컬럼에서 내장 정렬이 동작하며, `false`로 끌 수 있다.
   */
  sortable?: boolean;
  /** 내장 정렬에 쓸 원본 값(날짜·숫자·금액 등 정밀 정렬용). 생략 시 렌더 텍스트/row[key]를 자동 추출한다. */
  sortValue?: (row: T) => string | number | Date | boolean | null | undefined;
  /** 컬럼 너비 드래그 조절 허용 여부(기본값 true). */
  resizable?: boolean;
  /** 컬럼 순서 드래그/이동 허용 여부(기본값 true). */
  reorderable?: boolean;
}

// ── Props ─────────────────────────────────────────────────────────────────
interface AdminDataTableProps<T> {
  columns: AdminTableColumn<T>[];
  rows: T[];
  keyExtractor: (row: T) => string;
  /** Trailing column with per-row action buttons */
  actionsHeader?: string;
  renderActions?: (row: T) => ReactNode;
  loading?: boolean;
  /** Custom empty node; defaults to AdminEmpty */
  empty?: ReactNode;
  error?: string;
  onRetry?: () => void;
  /** Number of skeleton rows shown while loading (default: 5) */
  skeletonRows?: number;
  /**
   * When true, renders an actual compact <table> on mobile (<lg) instead of
   * the stacked card list, wrapped in a horizontally scrollable container so
   * stat-heavy tables (e.g. leaderboards) don't reflow into tall vertical
   * stacks on narrow screens.
   * Default false — existing card-stack behaviour unchanged.
   */
  scrollOnMobile?: boolean;
  /**
   * Tailwind max-width class for the desktop table wrapper so stat-heavy
   * tables don't stretch across wide (1920+) viewports.
   * 기본값(미전달): 'max-w-none'
   */
  tableMaxWidth?: string;
  /**
   * 데스크톱 표를 콘텐츠 폭이 아니라 카드 폭에 맞춘다(`w-full`). 기본은 `w-max` 라 열이
   * 콘텐츠만큼 벌어져 카드보다 넓어지면 가로 스크롤이 생긴다. 켜면 열이 각자의
   * `min-w-*` 까지 줄어들고, 그래도 넘칠 때만 스크롤이 생긴다 — 줄어들 열(입력 칸·
   * 긴 텍스트)에는 `min-w-*` 를 함께 지정해야 뭉개지지 않는다.
   */
  fitContainer?: boolean;
  /**
   * 폭이 넓어 가로 스크롤이 생기는 표에서 관리(actions) 열을 오른쪽에 고정한다.
   * 핵심 액션 버튼이 스크롤해야만 보이는 것을 막는다(2026-08-25 사용자 확정 — 리그 대진 표).
   * 고정 셀은 스크롤 콘텐츠가 비쳐 보이지 않도록 카드 배경을 불투명하게 깐다 —
   * rowTone 틴트·hover 배경은 고정 셀 아래에서는 보이지 않는 것이 의도된 트레이드오프다.
   */
  stickyActions?: boolean;
  /**
   * 위험/경고/진행 중 상태 행의 배경 틴트 — danger(빨강), warning(주황), active(파랑).
   * 상태 자체는 틴트가 아니라 열의 글자가 말해야 한다(색만으로 전달하지 않는다).
   */
  rowTone?: (row: T) => 'active' | 'danger' | 'warning' | undefined;
  /**
   * 행 전체를 눌렀을 때의 동작. 넘기지 않으면 행에 hover·커서 강조가 붙지 않는다 —
   * 눌러도 아무 일이 없는 행이 클릭 가능해 보이는 것을 막기 위함이다.
   */
  onRowClick?: (row: T) => void;
  /** 행 클릭 시 스크린리더가 읽을 라벨. onRowClick 과 함께 쓴다. */
  rowClickLabel?: (row: T) => string;
  /** 목록 하단 페이지네이션. 넘기지 않으면 렌더하지 않는다. */
  pagination?: AdminTablePagination;
  /** 모바일(<md) 3-line 컴팩트 카드 렌더러. 지정하지 않으면 기본 <dl> 스택으로 렌더한다. */
  renderMobileCard?: (row: T) => ReactNode;
  /** 현재 정렬 중인 컬럼 키(`onSortChange`와 함께 사용). */
  sortKey?: string;
  /** 현재 정렬 방향. */
  sortDirection?: AdminTableSortDirection;
  /** 컬럼 헤더 정렬 버튼 클릭 콜백(전달 시 외부/서버 정렬 모드로 동작). */
  onSortChange?: (key: string, direction: AdminTableSortDirection) => void;
  /** 행 일괄 선택 활성화. `selectedKeys`·`onSelectionChange`와 함께 쓴다. */
  selectable?: boolean;
  /** 선택된 행 키 목록. */
  selectedKeys?: ReadonlyArray<string>;
  /** 선택 변경 콜백. */
  onSelectionChange?: (keys: string[]) => void;
  /** 행별 선택 가능 여부. 생략하면 모든 행을 선택할 수 있다. */
  isRowSelectable?: (row: T) => boolean;
  /** 1건 이상 선택되었을 때 표 상단에 표시할 일괄 작업 버튼 슬롯. */
  bulkActions?: ReactNode;
  /** 컬럼 너비·순서·표시 설정을 구분 저장할 고유 테이블 ID(생략 시 경로+컬럼 조합 자동 생성). */
  tableId?: string;
  /** 상단 컬럼 설정 툴바 숨김 여부(기본값 false — 모든 표에 활성화). */
  disableColumnControls?: boolean;
}

/** 표 하단 페이지네이션 props — 공용 `PaginationBar` 와 같은 계약을 쓴다. */
export type AdminTablePagination = PaginationBarProps;

// ── Alignment utility ─────────────────────────────────────────────────────
function alignClass(align: AdminTableColumn<unknown>['align']): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return 'text-left';
}

function SelectAllCheckbox({
  allSelected,
  someSelected,
  onToggle,
}: {
  allSelected: boolean;
  someSelected: boolean;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = someSelected && !allSelected;
  }, [allSelected, someSelected]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={allSelected}
      onChange={onToggle}
      aria-label="현재 목록 전체 선택"
      className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--blue500)] cursor-pointer"
    />
  );
}

// ── Component ─────────────────────────────────────────────────────────────
const ROW_TONE_TR: Record<'active' | 'danger' | 'warning', string> = {
  active: 'bg-[var(--blue50)]/45',
  danger: 'bg-[var(--red50)]/30',
  warning: 'bg-[var(--tint-orange)]/45',
};

export function AdminDataTable<T>({
  columns,
  rows,
  keyExtractor,
  actionsHeader,
  renderActions,
  loading = false,
  empty,
  error,
  onRetry,
  skeletonRows = 5,
  scrollOnMobile = false,
  tableMaxWidth,
  fitContainer = false,
  stickyActions = false,
  rowTone,
  onRowClick,
  rowClickLabel,
  pagination,
  renderMobileCard,
  sortKey,
  sortDirection = 'asc',
  onSortChange,
  selectable = false,
  selectedKeys,
  onSelectionChange,
  isRowSelectable,
  bulkActions,
  tableId,
  disableColumnControls = false,
}: AdminDataTableProps<T>) {
  const isControlledSort = Boolean(onSortChange);
  const viewportMode = useAdminTableViewportMode();
  const tableState = useAdminTableState<AdminTableColumn<T>>({
    tableId,
    columns,
    controlledSort: isControlledSort,
    persist: !disableColumnControls,
  });

  const columnsRef = useRef(columns);
  columnsRef.current = columns;

  const activeSortKey = isControlledSort ? sortKey : tableState.internalSort?.key;
  const activeSortDirection: AdminTableSortDirection = isControlledSort
    ? sortDirection
    : (tableState.internalSort?.direction ?? 'asc');

  // 인라인 columns={[...]} 호출부에서도 정렬 키·행 데이터가 같으면 O(N log N) 재정렬을 건너뛴다.
  const displayRows = useMemo(() => {
    if (isControlledSort || !tableState.internalSort) return rows;
    const targetCol = columnsRef.current.find((c) => c.key === tableState.internalSort?.key);
    if (!targetCol || targetCol.sortable === false) return rows;
    const sortKeyName = targetCol.key;
    const sortValueFn = targetCol.sortValue;
    const renderFn = targetCol.render;
    return sortAdminRows(
      rows,
      (row) =>
        sortValueFn
          ? sortValueFn(row)
          : extractReactText(renderFn(row)) || (row as Record<string, unknown>)[sortKeyName],
      tableState.internalSort.direction,
    );
  }, [isControlledSort, tableState.internalSort, tableState.colSignature, rows]);

  // Error state
  if (error) {
    return (
      <div className="bg-[var(--card-surface)] rounded-xl border-y border-x border-[var(--border)] py-10 px-4 flex flex-col items-center gap-3 text-center">
        <p className="text-[length:var(--font-size-body-sm)] text-[var(--red700)] font-medium">{error}</p>
        {onRetry && (
          <AdminButton size="sm" variant="secondary" onClick={onRetry}>
            다시 시도하기
          </AdminButton>
        )}
      </div>
    );
  }

  // Loading state
  if (loading) {
    return (
      <div className="bg-[var(--card-surface)] rounded-xl border border-[var(--border)] overflow-hidden">
        <AdminListSkeleton rows={skeletonRows} />
      </div>
    );
  }

  // Empty state
  if (rows.length === 0) {
    return (
      <div className="bg-[var(--card-surface)] rounded-xl border border-[var(--border)] overflow-hidden">
        {empty ?? <AdminEmpty title="항목이 없어요" description="다른 조건으로 검색해 보세요." />}
      </div>
    );
  }

  const visibleColumns = disableColumnControls ? columns : tableState.visibleColumns;
  const hasActions = !!renderActions;
  const selectionEnabled = Boolean(selectable && selectedKeys && onSelectionChange);
  const selectedSet = new Set(selectedKeys ?? []);
  const selectableRowKeys = displayRows
    .filter((row) => (isRowSelectable ? isRowSelectable(row) : true))
    .map(keyExtractor);
  const selectableKeySet = new Set(selectableRowKeys);
  const selectedInPageCount = selectableRowKeys.filter((k) => selectedSet.has(k)).length;
  const allSelected = selectableRowKeys.length > 0 && selectedInPageCount === selectableRowKeys.length;
  const someSelected = selectedInPageCount > 0 && !allSelected;

  const toggleAll = () => {
    if (!onSelectionChange) return;
    if (allSelected) {
      onSelectionChange((selectedKeys ?? []).filter((k) => !selectableKeySet.has(k)));
    } else {
      const merged = new Set(selectedKeys ?? []);
      for (const key of selectableRowKeys) merged.add(key);
      onSelectionChange(Array.from(merged));
    }
  };

  const toggleRow = (key: string) => {
    if (!onSelectionChange || !selectableKeySet.has(key)) return;
    if (selectedSet.has(key)) {
      onSelectionChange((selectedKeys ?? []).filter((k) => k !== key));
    } else {
      onSelectionChange([...(selectedKeys ?? []), key]);
    }
  };

  const handleSortClick = (key: string) => {
    if (onSortChange) {
      const nextDirection: AdminTableSortDirection = sortKey === key && sortDirection === 'asc' ? 'desc' : 'asc';
      onSortChange(key, nextDirection);
      return;
    }
    tableState.toggleInternalSort(key);
  };

  const activeSortedCol = activeSortKey ? columns.find((c) => c.key === activeSortKey) : undefined;

  // ── Shared table renderer (desktop + compact mobile scroll variant) ─────
  // compact=true is used for the <lg scrollOnMobile table: no forced
  // tableMaxWidth (the table sizes to its content inside a horizontally
  // scrollable wrapper instead).
  function renderTable(compact: boolean) {
    // Admin scope sets the compact values; outside it (organizer pages reuse this table) the fallbacks keep the old padding.
    const headerPad = compact ? 'px-3 py-2.5' : 'px-[var(--admin-cell-px,0.875rem)] py-[var(--admin-head-py,0.75rem)]';
    const cellPad = compact ? 'px-3 py-2.5' : 'px-[var(--admin-cell-px,0.875rem)] py-[var(--admin-cell-py,0.875rem)]';
    // tableMaxWidth는 데스크톱 래퍼(아래 hidden md:block div)에만 적용한다 —
    // 여기 <table> 자체에 같이 걸면 w-max로 콘텐츠 폭까지 자라야 할 테이블이
    // 그 cap에 눌려 overflow-x-auto 스크롤 대신 다시 컬럼 압축이 재발한다.
    const tableClassName = compact
      ? 'w-max min-w-full text-[length:var(--font-size-label)] text-[var(--text-body)]'
      : [fitContainer ? 'w-full' : 'w-max min-w-full', 'text-[length:var(--font-size-label)] text-[var(--text-body)]'].join(' ');

    return (
      <table className={tableClassName}>
        {!compact && !disableColumnControls ? (
          <colgroup>
            {selectionEnabled ? <col className="w-[44px]" /> : null}
            {visibleColumns.map((col) => {
              const customWidth = tableState.columnWidths[col.key];
              return (
                <col
                  key={col.key}
                  data-col-key={col.key}
                  style={typeof customWidth === 'number' ? { width: `${customWidth}px` } : undefined}
                />
              );
            })}
            {hasActions ? <col /> : null}
          </colgroup>
        ) : null}
        <thead className="sticky top-0 bg-[var(--card-surface)] border-b border-[var(--list-row-border)] z-10">
          <tr>
            {selectionEnabled && (
              <th scope="col" className={`${headerPad} w-[44px] text-center align-middle`}>
                <SelectAllCheckbox allSelected={allSelected} someSelected={someSelected} onToggle={toggleAll} />
              </th>
            )}
            {visibleColumns.map((col) => {
              const canSort = isControlledSort ? Boolean(col.sortable) : col.sortable !== false;
              const isSorted = canSort && activeSortKey === col.key;
              const ariaSort = canSort
                ? isSorted
                  ? activeSortDirection === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'
                : undefined;
              const canResize = !compact && !disableColumnControls && col.resizable !== false;
              const canReorder = !compact && !disableColumnControls && col.reorderable !== false && visibleColumns.length > 1;
              const customWidth = !compact && !disableColumnControls ? tableState.columnWidths[col.key] : undefined;

              return (
                <th
                  key={col.key}
                  scope="col"
                  data-col-key={col.key}
                  aria-sort={ariaSort}
                  draggable={canReorder ? true : undefined}
                  onDragStart={canReorder ? (event) => tableState.onHeaderDragStart(col.key, event) : undefined}
                  onDragOver={canReorder ? (event) => tableState.onHeaderDragOver(col.key, event) : undefined}
                  onDragLeave={canReorder ? (event) => tableState.onHeaderDragLeave(col.key, event) : undefined}
                  onDrop={canReorder ? (event) => tableState.onHeaderDrop(col.key, event) : undefined}
                  onDragEnd={canReorder ? tableState.onHeaderDragEnd : undefined}
                  style={
                    typeof customWidth === 'number'
                      ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` }
                      : undefined
                  }
                  className={[
                    headerPad,
                    'relative group/th font-semibold text-[var(--text-muted)] text-[length:var(--font-size-caption)] tracking-normal whitespace-nowrap select-none',
                    'data-[dragging=true]:opacity-50',
                    'data-[drop-side=left]:shadow-[inset_2px_0_0_var(--blue500)]',
                    'data-[drop-side=right]:shadow-[inset_-2px_0_0_var(--blue500)]',
                    alignClass(col.align),
                    typeof customWidth === 'number' ? 'overflow-hidden' : (col.width ?? ''),
                    col.className ?? '',
                  ].filter(Boolean).join(' ')}
                >
                  <div
                    className={[
                      'inline-flex max-w-full items-center gap-1',
                      col.align === 'right' ? 'justify-end' : col.align === 'center' ? 'justify-center' : 'justify-start',
                    ].join(' ')}
                  >
                    {canReorder ? (
                      <GripVertical
                        size={12}
                        aria-hidden="true"
                        className="shrink-0 cursor-grab text-[var(--text-muted)] opacity-0 transition-opacity group-hover/th:opacity-65"
                      />
                    ) : null}
                    {canSort ? (
                      <button
                        type="button"
                        onClick={() => handleSortClick(col.key)}
                        className={[
                          'inline-flex min-w-0 items-center gap-1 font-semibold transition-colors hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 rounded',
                          isSorted ? 'text-[var(--blue700)]' : 'text-[var(--text-muted)]',
                          col.align === 'right' ? 'flex-row-reverse' : '',
                        ].filter(Boolean).join(' ')}
                      >
                        <span className="truncate">{col.header}</span>
                        {isSorted ? (
                          activeSortDirection === 'asc' ? (
                            <ArrowUp size={13} className="shrink-0 text-[var(--blue600)]" aria-hidden="true" />
                          ) : (
                            <ArrowDown size={13} className="shrink-0 text-[var(--blue600)]" aria-hidden="true" />
                          )
                        ) : (
                          <ArrowUpDown
                            size={12}
                            className="shrink-0 opacity-35 transition-opacity group-hover/th:opacity-80"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    ) : (
                      <span className="truncate">{col.header}</span>
                    )}
                  </div>

                  {canResize ? (
                    <div
                      aria-hidden="true"
                      draggable={false}
                      data-col-resize={col.key}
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
                        const startWidth = customWidth ?? (measured > 0 ? measured : 140);
                        tableState.startResize(col.key, event.clientX, startWidth, thEl);
                      }}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        tableState.resetColumnWidth(col.key);
                      }}
                      className="group/resizer absolute right-0 top-0 bottom-0 z-10 flex w-2 cursor-col-resize items-center justify-center select-none"
                    >
                      <span
                        className="h-4 w-[2px] rounded-full bg-transparent transition-colors group-hover/th:bg-[var(--border-strong)] group-hover/resizer:bg-[var(--blue500)] group-data-[resizing=true]/th:bg-[var(--blue500)]"
                      />
                    </div>
                  ) : null}
                </th>
              );
            })}
            {hasActions && (
              <th
                scope="col"
                className={[
                  headerPad,
                  'font-semibold text-[var(--text-muted)] text-[length:var(--font-size-caption)] tracking-normal text-right whitespace-nowrap',
                  stickyActions ? 'sticky right-0 z-20 bg-[var(--card-surface)] border-l border-[var(--list-row-border)]' : '',
                ].filter(Boolean).join(' ')}
              >
                {actionsHeader ?? '작업'}
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--list-row-border)]">
          {displayRows.map((row) => {
            const rowKey = keyExtractor(row);
            const rowSelectable = selectableKeySet.has(rowKey);
            const isSelected = selectionEnabled && rowSelectable && selectedSet.has(rowKey);
            const tone = rowTone?.(row);
            return (
              <tr
                key={rowKey}
                // hover 강조는 클릭 핸들러가 있을 때만 붙인다. 눌러도 아무 일이 없는 행에
                // 배경 반응만 주면 "여기 눌러도 된다"는 잘못된 신호가 된다.
                {...(onRowClick
                  ? {
                      onClick: () => onRowClick(row),
                      onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        // 셀 안의 버튼·링크·체크박스에서 올라온 키 입력까지 행 클릭으로 삼키지 않는다.
                        if (event.target !== event.currentTarget) return;
                        event.preventDefault();
                        onRowClick(row);
                      },
                      tabIndex: 0,
                      role: 'button' as const,
                      'aria-label': rowClickLabel?.(row),
                    }
                  : {})}
                className={[
                  'group transition-colors',
                  onRowClick ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:-outline-offset-2' : '',
                  isSelected ? 'bg-[var(--blue50)]/40' : '',
                  tone ? 'tm-on-tint ' + ROW_TONE_TR[tone] : '',
                  tone === 'active'
                    ? 'hover:bg-[var(--blue50)]/60'
                    : 'hover:bg-[var(--card-surface-muted)]',
                ].filter(Boolean).join(' ')}
              >
                {selectionEnabled && (
                  <td
                    className={`${cellPad} w-[44px] text-center align-middle`}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={!rowSelectable}
                      onChange={() => toggleRow(rowKey)}
                      aria-label={`${rowClickLabel?.(row) ?? rowKey} 선택`}
                      className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--blue500)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                    />
                  </td>
                )}
                {visibleColumns.map((col) => {
                  const customWidth = !compact && !disableColumnControls ? tableState.columnWidths[col.key] : undefined;
                  return (
                    <td
                      key={col.key}
                      style={
                        typeof customWidth === 'number'
                          ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` }
                          : undefined
                      }
                      className={[
                        cellPad,
                        'tabular-nums align-middle',
                        alignClass(col.align),
                        typeof customWidth === 'number' ? 'overflow-hidden' : (col.width ?? ''),
                        col.className ?? '',
                      ].filter(Boolean).join(' ')}
                    >
                      {col.render(row)}
                    </td>
                  );
                })}
                {hasActions && (
                  <td
                    className={[
                      cellPad,
                      'text-right align-middle',
                      stickyActions
                        ? 'sticky right-0 z-[5] bg-[var(--card-surface)] border-l border-[var(--list-row-border)] group-hover:bg-[var(--card-surface-muted)]'
                        : '',
                    ].filter(Boolean).join(' ')}
                  >
                    {/* 액션 클릭이 행 클릭(onRowClick)으로 전파되면 버튼을 눌렀는데 상세로
                        이동한다 — 소비자마다 stopPropagation 을 복제하는 대신 여기서 끊는다. */}
                    <div
                      className="flex items-center justify-end gap-1.5"
                      onClick={onRowClick ? (event) => event.stopPropagation() : undefined}
                    >
                      {renderActions!(row)}
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  }

  return (
    <>
      {selectionEnabled && (selectedKeys?.length ?? 0) > 0 && (
        <div
          role="region"
          aria-label="선택된 항목 작업"
          className="tm-on-tint mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--tint-blue-border)] bg-[var(--blue50)]/70 px-3.5 py-2"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--blue700)] tabular-nums">
              {selectedKeys!.length}건 선택됨
            </span>
            <button
              type="button"
              onClick={() => onSelectionChange!([])}
              className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] hover:text-[var(--text-strong)] underline underline-offset-2"
            >
              선택 해제
            </button>
          </div>
          {bulkActions ? <div className="flex flex-wrap items-center gap-1.5">{bulkActions}</div> : null}
        </div>
      )}

      {/* ── Tablet / Desktop table (md+) — Quiet Grid white container on Level 2 canvas ── */}
      {viewportMode !== 'mobile' ? (
      <div className={['hidden md:block bg-[var(--card-surface)] rounded-xl border border-[var(--border)]', tableMaxWidth ?? 'max-w-none'].join(' ')}>
        {!disableColumnControls && (
          <div className="flex items-center justify-between gap-2 rounded-t-xl border-b border-[var(--list-row-border)] bg-[var(--card-surface)] px-3.5 py-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)] tabular-nums">
                표시 {displayRows.length.toLocaleString('ko-KR')}건
              </span>
              {activeSortedCol ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--blue50)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--blue700)]">
                  <span>
                    정렬: {activeSortedCol.header} {activeSortDirection === 'asc' ? '오름차순' : '내림차순'}
                  </span>
                  {!isControlledSort ? (
                    <button
                      type="button"
                      onClick={tableState.clearInternalSort}
                      aria-label="정렬 해제"
                      className="inline-flex h-4 w-4 items-center justify-center rounded hover:bg-[var(--blue100)] focus-visible:outline-2 focus-visible:outline-blue-500"
                    >
                      <X size={10} aria-hidden="true" />
                    </button>
                  ) : null}
                </span>
              ) : (
                <span className="hidden lg:inline text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                  헤더 클릭 정렬 · 드래그 순서 변경 · 경계선 너비 조절
                </span>
              )}
            </div>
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
        )}
        <div
          className={[
            'relative overflow-x-auto',
            disableColumnControls ? 'rounded-xl' : 'rounded-b-xl',
            displayRows.length > 8 ? 'max-h-[min(72dvh,720px)] overflow-y-auto' : '',
          ].filter(Boolean).join(' ')}
        >
          {renderTable(false)}
        </div>
      </div>
      ) : null}

      {/* ── Mobile (<md) ─────────────────────────────────────────────────── */}
      {viewportMode !== 'desktop' ? (scrollOnMobile ? (
        <div className="md:hidden overflow-x-auto -mx-[var(--admin-gutter,1rem)] px-[var(--admin-gutter,1rem)]">
          {/* w-max min-w-full: 카드가 테이블 콘텐츠 폭만큼 자라야 바깥 래퍼가 스크롤된다 —
              카드 폭이 뷰포트에 갇히면 overflow-hidden이 넘친 컬럼을 잘라낸다 */}
          <div className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] overflow-hidden w-max min-w-full">
            {renderTable(true)}
          </div>
        </div>
      ) : (
        <>
          {selectionEnabled && (
            <div className="md:hidden mb-2 flex items-center justify-between px-1">
              <label className="inline-flex min-h-[44px] items-center gap-2 cursor-pointer text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">
                <SelectAllCheckbox allSelected={allSelected} someSelected={someSelected} onToggle={toggleAll} />
                <span>현재 목록 전체 선택</span>
              </label>
            </div>
          )}
          <ul className="md:hidden flex flex-col gap-2" role="list">
          {displayRows.map((row) => {
            const rowKey = keyExtractor(row);
            const rowSelectable = selectableKeySet.has(rowKey);
            const isSelected = selectionEnabled && rowSelectable && selectedSet.has(rowKey);
            const tone = rowTone?.(row);
            return (
            <li
              key={rowKey}
              // 데스크톱 <tr>과 같은 행 진입 계약 — 모바일이 본무대인데 카드 스택에만
              // 클릭 배선이 없어 목록→상세 진입이 데스크톱 전용이었다.
              {...(onRowClick
                ? {
                    onClick: () => onRowClick(row),
                    onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      // 카드 안의 버튼·링크에서 올라온 키 입력까지 행 클릭으로 삼키지 않는다.
                      if (event.target !== event.currentTarget) return;
                      event.preventDefault();
                      onRowClick(row);
                    },
                    tabIndex: 0,
                    role: 'button' as const,
                    'aria-label': rowClickLabel?.(row),
                  }
                : {})}
              className={[
                'rounded-xl border border-[var(--border)] px-3.5 py-2.5',
                onRowClick
                  ? 'cursor-pointer transition-colors hover:bg-[var(--surface-soft)]/60 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:-outline-offset-2'
                  : '',
                isSelected ? 'border-[var(--tint-blue-border)] bg-[var(--blue50)]/30' : '',
                tone ? 'tm-on-tint ' + ROW_TONE_TR[tone] : !isSelected ? 'bg-[var(--card-surface)]' : '',
              ].filter(Boolean).join(' ')}
            >
              {selectionEnabled && rowSelectable && (
                <div
                  className="mb-2 border-b border-[var(--list-row-border)]"
                  onClick={(event) => event.stopPropagation()}
                >
                  <label className="inline-flex min-h-[44px] items-center gap-2 cursor-pointer text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleRow(rowKey)}
                      aria-label={`${rowClickLabel?.(row) ?? rowKey} 선택`}
                      className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--blue500)] cursor-pointer"
                    />
                    <span>선택</span>
                  </label>
                </div>
              )}
              {renderMobileCard ? (
                renderMobileCard(row)
              ) : (
                <dl className="flex flex-col gap-1.5">
                  {visibleColumns.map((col) => (
                    <div key={col.key} className="flex items-start gap-2 text-[length:var(--font-size-caption)]">
                      <dt className="shrink-0 text-[var(--text-muted)] w-[78px] font-medium">{col.header}</dt>
                      {/* min-w-0: flex item 의 기본 min-width 는 auto 라, 셀 내용이 길면 dd 가
                          줄어들지 못하고 뷰포트를 밀어낸다(390px 화면에서 dd 가 410px 로 버텨
                          문서에 가로 스크롤 +151px 발생 — /admin/notices 실측). 안쪽 truncate 도
                          이 min-width 가 풀려야 동작한다. */}
                      <dd className="min-w-0 text-[var(--text-body)] flex-1 tabular-nums">{col.render(row)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {hasActions && (
                <div
                  className="mt-2 flex items-center gap-1.5 justify-end border-t border-[var(--border)]/70 pt-2"
                  onClick={onRowClick ? (event) => event.stopPropagation() : undefined}
                >
                  {renderActions!(row)}
                </div>
              )}
            </li>
            );
          })}
          </ul>
        </>
      )) : null}

      {pagination && pagination.totalPages > 1 && (
        <PaginationBar {...pagination} />
      )}
    </>
  );
}

/**
 * 표 하단 페이지네이션. "전체 N건 중 M–K"를 함께 보여준다 — 운영자가 목록 어디쯤을 보고
 * 있는지 알아야 하고, 커서 기반 "더 보기"만으로는 그 감각이 생기지 않는다.
 *
 * 구현은 `components/v1-ui/pagination-bar.tsx` 로 옮겼다(소비자 대회 목록도 같은 바를
 * 쓴다). 이 이름은 어드민 19곳의 호출부를 그대로 두려고 남긴 재수출이다.
 */
export { PaginationBar as AdminTablePaginationBar };
