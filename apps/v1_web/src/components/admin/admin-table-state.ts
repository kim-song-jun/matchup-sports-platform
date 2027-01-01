'use client';

import {
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';

export const ADMIN_TABLE_MIN_COL_WIDTH = 64;
export const ADMIN_TABLE_MAX_COL_WIDTH = 640;
export const ADMIN_TABLE_STORAGE_PREFIX = 'tm-admin-table-v1:';

export type AdminTableSortDirection = 'asc' | 'desc';

export interface AdminTableSortState {
  key: string;
  direction: AdminTableSortDirection;
}

export interface AdminTableBaseColumn {
  key: string;
  header: string;
  sortable?: boolean;
  resizable?: boolean;
  reorderable?: boolean;
}

interface PersistedTableState {
  order?: string[];
  widths?: Record<string, number>;
  hidden?: string[];
  sort?: AdminTableSortState | null;
}

const koCollator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

const EMPTY_PLACEHOLDERS = new Set(['', '—', '-', '–', '없음', '미정']);

// ── Pure helpers ──────────────────────────────────────────────────────────

/**
 * ReactNode에서 사람이 보는 텍스트를 안전하게 뽑아낸다.
 * 명시적 sortValue가 없는 컬럼에서도 모든 테이블에서 자동 정렬이 동작하도록 한다.
 */
export function extractReactText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    return node
      .map((child) => extractReactText(child))
      .filter((part) => part.length > 0)
      .join(' ')
      .trim();
  }
  if (isValidElement<{ children?: ReactNode; text?: unknown; label?: unknown }>(node)) {
    const childText = extractReactText(node.props?.children);
    if (childText.length > 0) return childText;
    if (typeof node.props?.text === 'string' || typeof node.props?.text === 'number') {
      return String(node.props.text).trim();
    }
    if (typeof node.props?.label === 'string' || typeof node.props?.label === 'number') {
      return String(node.props.label).trim();
    }
    return '';
  }
  return '';
}

export interface ParsedSortableScalar {
  empty: boolean;
  kind: 'number' | 'date' | 'string';
  num?: number;
  str: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const KO_FOUR_DIGIT_DATE_RE = /^((?:19|20)\d{2})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})\.?(?:\s+(\d{1,2}):(\d{2}))?/;
const KO_TWO_DIGIT_DATE_RE = /^(\d{2})[.\-/](\d{2})[.\-/](\d{2})\.?(?:\s+(\d{1,2}):(\d{2}))?$/;
const KO_SHORT_DATETIME_RE = /^(\d{1,2})\.(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/;
const NUMERIC_UNIT_RE = /^([+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[+-]?\d+(?:\.\d+)?)\s*(?:원|팀|명|건|회|개|점|경기|장|%|일|분|초|시간)?$/;

export function parseSortableScalar(raw: unknown): ParsedSortableScalar {
  if (raw === null || raw === undefined) {
    return { empty: true, kind: 'string', str: '' };
  }
  if (typeof raw === 'number') {
    if (Number.isNaN(raw)) return { empty: true, kind: 'string', str: '' };
    return { empty: false, kind: 'number', num: raw, str: String(raw) };
  }
  if (typeof raw === 'boolean') {
    return { empty: false, kind: 'number', num: raw ? 1 : 0, str: raw ? '1' : '0' };
  }
  if (raw instanceof Date) {
    const ms = raw.getTime();
    if (Number.isNaN(ms)) return { empty: true, kind: 'string', str: '' };
    return { empty: false, kind: 'date', num: ms, str: raw.toISOString() };
  }

  const trimmed = String(raw).replace(/\s+/g, ' ').trim();
  if (EMPTY_PLACEHOLDERS.has(trimmed)) {
    return { empty: true, kind: 'string', str: '' };
  }

  if (trimmed === '무료') {
    return { empty: false, kind: 'number', num: 0, str: trimmed };
  }

  if (ISO_DATE_RE.test(trimmed)) {
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return { empty: false, kind: 'date', num: ms, str: trimmed };
    }
  }

  const fullDate = KO_FOUR_DIGIT_DATE_RE.exec(trimmed) ?? KO_TWO_DIGIT_DATE_RE.exec(trimmed);
  if (fullDate) {
    const rawYear = Number(fullDate[1]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const month = Number(fullDate[2]);
    const day = Number(fullDate[3]);
    const hour = fullDate[4] ? Number(fullDate[4]) : 0;
    const minute = fullDate[5] ? Number(fullDate[5]) : 0;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const ms = Date.UTC(year, month - 1, day, hour, minute);
      return { empty: false, kind: 'date', num: ms, str: trimmed };
    }
  }

  const shortDate = KO_SHORT_DATETIME_RE.exec(trimmed);
  if (shortDate) {
    const month = Number(shortDate[1]);
    const day = Number(shortDate[2]);
    const hour = shortDate[3] ? Number(shortDate[3]) : 0;
    const minute = shortDate[4] ? Number(shortDate[4]) : 0;
    // '1.10 10:00' 같은 KST 월.일 시:분 표기 — 정수/소수와 혼동되지 않게 시:분이 있거나 '~' 범위 표기가 붙은 경우만 날짜로 취급한다.
    const rest = trimmed.slice(shortDate[0].length).trim();
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && (shortDate[3] !== undefined || rest.startsWith('~'))) {
      const key = month * 1000000 + day * 10000 + hour * 100 + minute;
      return { empty: false, kind: 'date', num: key, str: trimmed };
    }
  }

  const numUnit = NUMERIC_UNIT_RE.exec(trimmed);
  if (numUnit) {
    const num = Number(numUnit[1].replaceAll(',', ''));
    if (Number.isFinite(num)) {
      return { empty: false, kind: 'number', num, str: trimmed };
    }
  }

  return { empty: false, kind: 'string', str: trimmed };
}

/**
 * 한국어·금액·단위 숫자·날짜를 자연스럽게 비교한다.
 * 빈 값(null/undefined/'—')은 정렬 방향과 무관하게 항상 목록 아래로 보낸다.
 */
export function compareAdminValues(a: unknown, b: unknown, direction: AdminTableSortDirection): number {
  const pa = parseSortableScalar(a);
  const pb = parseSortableScalar(b);

  if (pa.empty && pb.empty) return 0;
  if (pa.empty) return 1;
  if (pb.empty) return -1;

  let diff = 0;
  if (pa.kind === pb.kind && (pa.kind === 'number' || pa.kind === 'date')) {
    diff = (pa.num ?? 0) - (pb.num ?? 0);
  } else {
    diff = koCollator.compare(pa.str, pb.str);
  }

  return direction === 'asc' ? diff : -diff;
}

export function clampColumnWidth(width: number): number {
  if (!Number.isFinite(width)) return ADMIN_TABLE_MIN_COL_WIDTH;
  return Math.max(ADMIN_TABLE_MIN_COL_WIDTH, Math.min(ADMIN_TABLE_MAX_COL_WIDTH, Math.round(width)));
}

export function reconcileColumnOrder(saved: readonly string[] | undefined, currentKeys: readonly string[]): string[] {
  if (!saved || saved.length === 0) return [...currentKeys];
  const currentSet = new Set(currentKeys);
  const seen = new Set<string>();
  const next: string[] = [];
  for (const key of saved) {
    if (currentSet.has(key) && !seen.has(key)) {
      seen.add(key);
      next.push(key);
    }
  }
  for (const key of currentKeys) {
    if (!seen.has(key)) {
      seen.add(key);
      next.push(key);
    }
  }
  return next;
}

export function reorderKeys(
  keys: readonly string[],
  fromKey: string,
  toKey: string,
  side?: 'left' | 'right',
): string[] {
  if (fromKey === toKey) return [...keys];
  const fromIdx = keys.indexOf(fromKey);
  const toIdx = keys.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0) return [...keys];

  const next = keys.filter((k) => k !== fromKey);
  const targetIdxAfterRemove = next.indexOf(toKey);
  if (targetIdxAfterRemove < 0) return [...keys];

  let insertIdx: number;
  if (side === 'left') {
    insertIdx = targetIdxAfterRemove;
  } else if (side === 'right') {
    insertIdx = targetIdxAfterRemove + 1;
  } else {
    insertIdx = fromIdx < toIdx ? targetIdxAfterRemove + 1 : targetIdxAfterRemove;
  }
  next.splice(insertIdx, 0, fromKey);
  return next;
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// ── React hook ────────────────────────────────────────────────────────────

export interface UseAdminTableStateOptions<Col extends AdminTableBaseColumn> {
  tableId?: string;
  columns: readonly Col[];
  /** 외부에서 정렬을 제어하는 경우 true (내부 정렬 상태를 저장·적용하지 않는다). */
  controlledSort?: boolean;
  /** localStorage 영속화 여부 (기본값 true). */
  persist?: boolean;
}

export function useAdminTableState<Col extends AdminTableBaseColumn>({
  tableId,
  columns,
  controlledSort = false,
  persist = true,
}: UseAdminTableStateOptions<Col>) {
  const defaultKeys = useMemo(() => columns.map((c) => c.key), [columns]);
  const colSignature = defaultKeys.join('|');

  const [storageKey, setStorageKey] = useState<string | null>(null);
  const [columnOrder, setColumnOrder] = useState<string[]>(defaultKeys);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [hiddenKeys, setHiddenKeys] = useState<string[]>([]);
  const [internalSort, setInternalSort] = useState<AdminTableSortState | null>(null);

  // Drag-reorder UI state
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [dragOverSide, setDragOverSide] = useState<'left' | 'right' | null>(null);
  const [resizingKey, setResizingKey] = useState<string | null>(null);
  const resizingRef = useRef(false);
  const dirtyRef = useRef(false);

  // Hydrate persisted preferences after mount so SSR and initial client HTML match exactly.
  useEffect(() => {
    dirtyRef.current = false;
    if (!persist || typeof window === 'undefined') {
      setStorageKey(null);
      return;
    }
    const resolvedKey = `${ADMIN_TABLE_STORAGE_PREFIX}${tableId ?? `${window.location.pathname}::${colSignature}`}`;
    setStorageKey(resolvedKey);
    try {
      const raw = window.localStorage.getItem(resolvedKey);
      if (!raw) {
        setColumnOrder(defaultKeys);
        setColumnWidths({});
        setHiddenKeys([]);
        setInternalSort(null);
        return;
      }
      const parsed = JSON.parse(raw) as PersistedTableState;
      const validSet = new Set(defaultKeys);
      const nextOrder = reconcileColumnOrder(parsed.order, defaultKeys);
      const nextWidths: Record<string, number> = {};
      if (parsed.widths && typeof parsed.widths === 'object') {
        for (const [k, v] of Object.entries(parsed.widths)) {
          if (validSet.has(k) && typeof v === 'number' && Number.isFinite(v)) {
            nextWidths[k] = clampColumnWidth(v);
          }
        }
      }
      const nextHidden = Array.isArray(parsed.hidden)
        ? parsed.hidden.filter((k) => typeof k === 'string' && validSet.has(k))
        : [];
      // 최소 1개 컬럼은 항상 보이도록 보호한다.
      const safeHidden = nextHidden.length >= defaultKeys.length ? [] : nextHidden;
      const nextSort =
        !controlledSort &&
        parsed.sort &&
        typeof parsed.sort.key === 'string' &&
        validSet.has(parsed.sort.key) &&
        (parsed.sort.direction === 'asc' || parsed.sort.direction === 'desc')
          ? parsed.sort
          : null;

      setColumnOrder(nextOrder);
      setColumnWidths(nextWidths);
      setHiddenKeys(safeHidden);
      setInternalSort(nextSort);
    } catch {
      setColumnOrder(defaultKeys);
      setColumnWidths({});
      setHiddenKeys([]);
      setInternalSort(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId, colSignature, persist, controlledSort]);

  // Keep order reconciled whenever columns prop changes dynamically (e.g., conditional columns).
  const reconciledOrder = useMemo(
    () => reconcileColumnOrder(columnOrder, defaultKeys),
    [columnOrder, defaultKeys],
  );

  const persistSnapshot = useCallback(
    (next: PersistedTableState) => {
      if (!persist || !storageKey || typeof window === 'undefined') return;
      const hasOrderChange = next.order && !sameStringArray(next.order, defaultKeys);
      const hasWidths = next.widths && Object.keys(next.widths).length > 0;
      const hasHidden = next.hidden && next.hidden.length > 0;
      const hasSort = !controlledSort && Boolean(next.sort);
      try {
        if (!hasOrderChange && !hasWidths && !hasHidden && !hasSort) {
          window.localStorage.removeItem(storageKey);
        } else {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        }
      } catch {
        // Ignore quota / private-mode storage errors
      }
    },
    [persist, storageKey, defaultKeys, controlledSort],
  );

  // Persist user-driven changes outside state updaters (StrictMode-safe) and once after resize ends.
  useEffect(() => {
    if (!dirtyRef.current || resizingKey !== null) return;
    dirtyRef.current = false;
    persistSnapshot({
      order: reconciledOrder,
      widths: columnWidths,
      hidden: hiddenKeys,
      sort: controlledSort ? null : internalSort,
    });
  }, [persistSnapshot, reconciledOrder, columnWidths, hiddenKeys, internalSort, controlledSort, resizingKey]);

  const hiddenSet = useMemo(() => new Set(hiddenKeys), [hiddenKeys]);

  const orderedColumns = useMemo(() => {
    const byKey = new Map(columns.map((c) => [c.key, c]));
    return reconciledOrder
      .map((key) => byKey.get(key))
      .filter((col): col is Col => col !== undefined);
  }, [columns, reconciledOrder]);

  const visibleColumns = useMemo(() => {
    const filtered = orderedColumns.filter((c) => !hiddenSet.has(c.key));
    return filtered.length > 0 ? filtered : orderedColumns;
  }, [orderedColumns, hiddenSet]);

  const setColumnWidth = useCallback((key: string, widthPx: number) => {
    const clamped = clampColumnWidth(widthPx);
    dirtyRef.current = true;
    setColumnWidths((prev) => {
      if (prev[key] === clamped) return prev;
      return { ...prev, [key]: clamped };
    });
  }, []);

  const resetColumnWidth = useCallback((key: string) => {
    dirtyRef.current = true;
    setColumnWidths((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const moveColumn = useCallback(
    (fromKey: string, toKey: string, side?: 'left' | 'right') => {
      const next = reorderKeys(reconciledOrder, fromKey, toKey, side);
      if (sameStringArray(next, reconciledOrder)) return;
      dirtyRef.current = true;
      setColumnOrder(next);
    },
    [reconciledOrder],
  );

  const moveColumnByStep = useCallback(
    (key: string, delta: -1 | 1) => {
      const idx = reconciledOrder.indexOf(key);
      const targetIdx = idx + delta;
      if (idx < 0 || targetIdx < 0 || targetIdx >= reconciledOrder.length) return;
      const next = [...reconciledOrder];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      dirtyRef.current = true;
      setColumnOrder(next);
    },
    [reconciledOrder],
  );

  const toggleColumnVisibility = useCallback(
    (key: string) => {
      dirtyRef.current = true;
      setHiddenKeys((prev) => {
        const exists = prev.includes(key);
        if (exists) {
          return prev.filter((k) => k !== key);
        }
        // 마지막 1개 컬럼은 숨길 수 없다.
        const currentVisible = reconciledOrder.filter((k) => !prev.includes(k)).length;
        if (currentVisible <= 1) return prev;
        return [...prev, key];
      });
    },
    [reconciledOrder],
  );

  const toggleInternalSort = useCallback(
    (key: string) => {
      if (controlledSort) return;
      dirtyRef.current = true;
      setInternalSort((prev) => {
        if (!prev || prev.key !== key) {
          return { key, direction: 'asc' };
        }
        if (prev.direction === 'asc') {
          return { key, direction: 'desc' };
        }
        return null;
      });
    },
    [controlledSort],
  );

  const clearInternalSort = useCallback(() => {
    dirtyRef.current = true;
    setInternalSort(null);
  }, []);

  const resetAll = useCallback(() => {
    dirtyRef.current = false;
    setColumnOrder(defaultKeys);
    setColumnWidths({});
    setHiddenKeys([]);
    setInternalSort(null);
    if (persist && storageKey && typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors
      }
    }
  }, [defaultKeys, persist, storageKey]);

  // ── Pointer resize lifecycle ───────────────────────────────────────────
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const startResize = useCallback(
    (key: string, startClientX: number, startWidth: number) => {
      resizeCleanupRef.current?.();
      resizingRef.current = true;
      setResizingKey(key);
      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';

      const onMove = (event: PointerEvent) => {
        if (!Number.isFinite(event.clientX) || !Number.isFinite(startClientX)) return;
        const nextWidth = clampColumnWidth(startWidth + (event.clientX - startClientX));
        setColumnWidth(key, nextWidth);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        resizingRef.current = false;
        setResizingKey(null);
        resizeCleanupRef.current = null;
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      resizeCleanupRef.current = finish;
    },
    [setColumnWidth],
  );

  // ── HTML5 drag-and-drop column reorder handlers ────────────────────────
  const onHeaderDragStart = useCallback(
    (key: string, event: DragEvent<HTMLElement>) => {
      if (resizingRef.current || resizingKey) {
        event.preventDefault();
        return;
      }
      setDraggingKey(key);
      try {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', key);
      } catch {
        // jsdom DragEvent may lack full dataTransfer
      }
    },
    [resizingKey],
  );

  const onHeaderDragOver = useCallback(
    (key: string, event: DragEvent<HTMLElement>) => {
      if (!draggingKey) return;
      if (draggingKey === key) {
        setDragOverKey(null);
        setDragOverSide(null);
        return;
      }
      event.preventDefault();
      try {
        event.dataTransfer.dropEffect = 'move';
      } catch {
        // Ignore in jsdom
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const side: 'left' | 'right' =
        rect.width > 0 && event.clientX - rect.left < rect.width / 2 ? 'left' : 'right';
      setDragOverKey(key);
      setDragOverSide(side);
    },
    [draggingKey],
  );

  const onHeaderDragLeave = useCallback((key: string, event: DragEvent<HTMLElement>) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) return;
    setDragOverKey((prev) => (prev === key ? null : prev));
    setDragOverSide((prev) => (prev ? null : prev));
  }, []);

  const onHeaderDrop = useCallback(
    (targetKey: string, event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      let sourceKey = draggingKey;
      if (!sourceKey) {
        try {
          sourceKey = event.dataTransfer.getData('text/plain') || null;
        } catch {
          sourceKey = null;
        }
      }
      if (sourceKey && sourceKey !== targetKey) {
        moveColumn(sourceKey, targetKey, dragOverSide ?? undefined);
      }
      setDraggingKey(null);
      setDragOverKey(null);
      setDragOverSide(null);
    },
    [draggingKey, dragOverSide, moveColumn],
  );

  const onHeaderDragEnd = useCallback(() => {
    setDraggingKey(null);
    setDragOverKey(null);
    setDragOverSide(null);
  }, []);

  const isOrderCustomized = !sameStringArray(reconciledOrder, defaultKeys);
  const hasCustomWidths = Object.keys(columnWidths).length > 0;
  const hasHiddenColumns = hiddenKeys.length > 0;
  const isCustomized = isOrderCustomized || hasCustomWidths || hasHiddenColumns || (!controlledSort && internalSort !== null);

  return {
    orderedColumns,
    visibleColumns,
    columnOrder: reconciledOrder,
    columnWidths,
    hiddenSet,
    internalSort,
    isCustomized,
    isOrderCustomized,
    hasCustomWidths,
    hasHiddenColumns,
    draggingKey,
    dragOverKey,
    dragOverSide,
    resizingKey,
    setColumnWidth,
    resetColumnWidth,
    moveColumn,
    moveColumnByStep,
    toggleColumnVisibility,
    toggleInternalSort,
    clearInternalSort,
    resetAll,
    startResize,
    onHeaderDragStart,
    onHeaderDragOver,
    onHeaderDragLeave,
    onHeaderDrop,
    onHeaderDragEnd,
  };
}
