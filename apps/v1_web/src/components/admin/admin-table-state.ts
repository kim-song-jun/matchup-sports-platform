'use client';

import {
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from 'react';

export const ADMIN_TABLE_MIN_COL_WIDTH = 64;
export const ADMIN_TABLE_MAX_COL_WIDTH = 640;
export const ADMIN_TABLE_STORAGE_PREFIX = 'tm-admin-table-v1:';

export function adminTableColWidthVar(key: string): string {
  return `--tm-col-w-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/**
 * 리사이즈 확정 컬럼의 <td> 폭을 단일 테이블 CSS 변수(--tm-col-w-*)로 바인딩한다.
 * 2차 드래그 시 tableEl.style.setProperty() 1회로 모든 행 <td>가 리렌더 없이 즉시 축소/확장된다.
 */
export function getAdminTableCellWidthStyle(
  key: string,
  customWidth: number | undefined,
): CSSProperties | undefined {
  if (typeof customWidth !== 'number') return undefined;
  const cssVar = `var(${adminTableColWidthVar(key)}, ${customWidth}px)`;
  return { width: cssVar, maxWidth: cssVar };
}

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
 * 미리 파싱된 스칼라 쌍을 비교한다(Schwartzian Transform용 — 정렬 중 정규식 재실행 제거).
 * 빈 값(null/undefined/'—')은 정렬 방향과 무관하게 항상 목록 아래로 보낸다.
 */
export function compareParsedScalars(
  pa: ParsedSortableScalar,
  pb: ParsedSortableScalar,
  direction: AdminTableSortDirection,
): number {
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

/**
 * 한국어·금액·단위 숫자·날짜를 자연스럽게 비교한다.
 * 빈 값(null/undefined/'—')은 정렬 방향과 무관하게 항상 목록 아래로 보낸다.
 */
export function compareAdminValues(a: unknown, b: unknown, direction: AdminTableSortDirection): number {
  return compareParsedScalars(parseSortableScalar(a), parseSortableScalar(b), direction);
}

/**
 * Schwartzian Transform 기반 O(N) 사전 파싱 정렬 —
 * 행당 1회만 스칼라 파싱을 수행하고 비교기에서는 숫자/콜레이터 비교만 실행한다.
 */
export function sortAdminRows<T>(
  rows: readonly T[],
  getRawValue: (row: T) => unknown,
  direction: AdminTableSortDirection,
): T[] {
  if (rows.length <= 1) return [...rows];
  const decorated = new Array<{ row: T; index: number; parsed: ParsedSortableScalar }>(rows.length);
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    decorated[i] = { row, index: i, parsed: parseSortableScalar(getRawValue(row)) };
  }
  decorated.sort((a, b) => {
    const cmp = compareParsedScalars(a.parsed, b.parsed, direction);
    return cmp !== 0 ? cmp : a.index - b.index;
  });
  return decorated.map((entry) => entry.row);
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
  // colSignature로 defaultKeys를 안정화해 인라인 columns={[...]} 호출부에서도 메모가 깨지지 않게 한다.
  const colSignature = columns.map((c) => c.key).join('|');
  const defaultKeys = useMemo(() => (colSignature ? colSignature.split('|') : []), [colSignature]);

  const storageKeyRef = useRef<string | null>(null);
  const [columnOrder, setColumnOrder] = useState<string[]>(defaultKeys);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [hiddenKeys, setHiddenKeys] = useState<string[]>([]);
  const [internalSort, setInternalSort] = useState<AdminTableSortState | null>(null);

  // Drag-reorder & resize live state lives in refs + DOM data-* attributes (0 React re-renders during drag/resize)
  const resizingRef = useRef(false);
  const dirtyRef = useRef(false);
  const draggingKeyRef = useRef<string | null>(null);
  const draggingElRef = useRef<HTMLElement | null>(null);
  const dragOverRef = useRef<{ key: string; side: 'left' | 'right'; el: HTMLElement } | null>(null);
  const dragSnapshotRef = useRef<Map<string, { midX: number; el: HTMLElement }>>(new Map());

  // Hydrate persisted preferences after mount so SSR and initial client HTML match exactly.
  // localStorage가 비어 있으면 상태가 이미 기본값일 때 setter를 건너뛰어 마운트 2중 렌더를 없앤다.
  useEffect(() => {
    dirtyRef.current = false;
    if (!persist || typeof window === 'undefined') {
      storageKeyRef.current = null;
      return;
    }
    const resolvedKey = `${ADMIN_TABLE_STORAGE_PREFIX}${tableId ?? `${window.location.pathname}::${colSignature}`}`;
    storageKeyRef.current = resolvedKey;
    const resetToDefaultsIfNeeded = () => {
      setColumnOrder((prev) => (sameStringArray(prev, defaultKeys) ? prev : defaultKeys));
      setColumnWidths((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      setHiddenKeys((prev) => (prev.length === 0 ? prev : []));
      setInternalSort((prev) => (prev === null ? prev : null));
    };
    try {
      const raw = window.localStorage.getItem(resolvedKey);
      if (!raw) {
        resetToDefaultsIfNeeded();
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

      setColumnOrder((prev) => (sameStringArray(prev, nextOrder) ? prev : nextOrder));
      setColumnWidths((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(nextWidths);
        if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === nextWidths[k])) {
          return prev;
        }
        return nextWidths;
      });
      setHiddenKeys((prev) => (sameStringArray(prev, safeHidden) ? prev : safeHidden));
      setInternalSort((prev) =>
        prev?.key === nextSort?.key && prev?.direction === nextSort?.direction ? prev : nextSort,
      );
    } catch {
      resetToDefaultsIfNeeded();
    }
  }, [tableId, colSignature, defaultKeys, persist, controlledSort]);

  // Keep order reconciled whenever columns prop changes dynamically (e.g., conditional columns).
  const reconciledOrder = useMemo(
    () => reconcileColumnOrder(columnOrder, defaultKeys),
    [columnOrder, defaultKeys],
  );

  const persistSnapshot = useCallback(
    (next: PersistedTableState) => {
      const storageKey = storageKeyRef.current;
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
    [persist, defaultKeys, controlledSort],
  );

  // Persist user-driven changes outside state updaters (StrictMode-safe).
  useEffect(() => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    persistSnapshot({
      order: reconciledOrder,
      widths: columnWidths,
      hidden: hiddenKeys,
      sort: controlledSort ? null : internalSort,
    });
  }, [persistSnapshot, reconciledOrder, columnWidths, hiddenKeys, internalSort, controlledSort]);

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
    const storageKey = storageKeyRef.current;
    if (persist && storageKey && typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors
      }
    }
  }, [defaultKeys, persist]);

  // ── Pointer resize lifecycle (zero-React-rerender rAF during drag; single commit on pointerup) ──
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const startResize = useCallback(
    (key: string, startClientX: number, startWidth: number, thElement?: HTMLElement | null) => {
      resizeCleanupRef.current?.();
      resizingRef.current = true;
      thElement?.setAttribute('data-resizing', 'true');
      const tableEl = thElement?.closest('table') ?? null;
      const colEl =
        tableEl && typeof tableEl.querySelectorAll === 'function'
          ? Array.from(tableEl.querySelectorAll<HTMLTableColElement>('colgroup > col[data-col-key]')).find(
              (el) => el.getAttribute('data-col-key') === key,
            ) ?? null
          : null;
      const widthVarName = adminTableColWidthVar(key);
      const prevTableVar = tableEl ? tableEl.style.getPropertyValue(widthVarName) : '';
      const prevColStyle = colEl ? colEl.getAttribute('style') : null;
      const prevThStyle = thElement ? thElement.getAttribute('style') : null;

      const prevUserSelect = document.body.style.userSelect;
      const prevCursor = document.body.style.cursor;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';

      let pendingWidth: number | null = null;
      let lastAppliedWidth: number | null = null;
      let rafId: number | null = null;

      const applyLiveWidth = () => {
        rafId = null;
        if (pendingWidth === null || pendingWidth === lastAppliedWidth) return;
        lastAppliedWidth = pendingWidth;
        if (tableEl) {
          tableEl.style.setProperty(widthVarName, `${pendingWidth}px`);
        }
        if (colEl) {
          colEl.setAttribute('style', `width:${pendingWidth}px`);
        }
        if (thElement) {
          thElement.setAttribute(
            'style',
            `width:${pendingWidth}px;min-width:${pendingWidth}px;max-width:${pendingWidth}px`,
          );
        }
      };

      const restorePreviousDomStyles = () => {
        if (tableEl) {
          if (prevTableVar) tableEl.style.setProperty(widthVarName, prevTableVar);
          else tableEl.style.removeProperty(widthVarName);
        }
        if (colEl) {
          if (prevColStyle !== null) colEl.setAttribute('style', prevColStyle);
          else colEl.removeAttribute('style');
        }
        if (thElement) {
          if (prevThStyle !== null) thElement.setAttribute('style', prevThStyle);
          else thElement.removeAttribute('style');
        }
      };

      const onMove = (event: PointerEvent) => {
        if (!Number.isFinite(event.clientX) || !Number.isFinite(startClientX)) return;
        pendingWidth = clampColumnWidth(startWidth + (event.clientX - startClientX));
        if (rafId === null) {
          if (typeof window.requestAnimationFrame === 'function') {
            rafId = window.requestAnimationFrame(applyLiveWidth);
          } else {
            applyLiveWidth();
          }
        }
      };

      let finished = false;
      const finish = (cancelled: boolean) => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
        thElement?.removeAttribute('data-resizing');
        resizingRef.current = false;
        resizeCleanupRef.current = null;
        if (cancelled) {
          restorePreviousDomStyles();
          return;
        }
        if (pendingWidth !== null) {
          // 마지막 move가 rAF 이전에 끝나고 원래 너비와 같아 React가 bail-out 하더라도 DOM이 어긋나지 않게 먼저 flush한다.
          applyLiveWidth();
          setColumnWidth(key, pendingWidth);
        }
      };

      const onPointerUp = () => finish(false);
      const onPointerCancel = () => finish(true);

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      resizeCleanupRef.current = () => finish(true);
    },
    [setColumnWidth],
  );

  // ── HTML5 drag-and-drop column reorder (cached rects + direct data-* DOM attrs, 0 re-renders) ──
  const clearDropIndicator = useCallback(() => {
    if (dragOverRef.current) {
      dragOverRef.current.el.removeAttribute('data-drop-side');
      dragOverRef.current = null;
    }
  }, []);

  const clearDragSession = useCallback(() => {
    clearDropIndicator();
    if (draggingElRef.current) {
      draggingElRef.current.removeAttribute('data-dragging');
      draggingElRef.current = null;
    }
    draggingKeyRef.current = null;
    dragSnapshotRef.current.clear();
  }, [clearDropIndicator]);

  const onHeaderDragStart = useCallback((key: string, event: DragEvent<HTMLElement>) => {
    if (resizingRef.current) {
      event.preventDefault();
      return;
    }
    const target = event.currentTarget;
    draggingKeyRef.current = key;
    draggingElRef.current = target;
    target.setAttribute('data-dragging', 'true');

    // Snapshot sibling <th> midpoints once on dragstart -> 0 forced layout reads during dragover
    const snapshot = new Map<string, { midX: number; el: HTMLElement }>();
    const thead = target.closest('thead');
    if (thead) {
      for (const th of thead.querySelectorAll<HTMLElement>('th[data-col-key]')) {
        const colKey = th.getAttribute('data-col-key');
        if (!colKey) continue;
        const rect = th.getBoundingClientRect();
        snapshot.set(colKey, { midX: rect.left + rect.width / 2, el: th });
      }
    }
    dragSnapshotRef.current = snapshot;

    try {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', key);
    } catch {
      // jsdom DragEvent may lack full dataTransfer
    }
  }, []);

  const onHeaderDragOver = useCallback(
    (key: string, event: DragEvent<HTMLElement>) => {
      const sourceKey = draggingKeyRef.current;
      if (!sourceKey) return;
      if (sourceKey === key) {
        clearDropIndicator();
        return;
      }
      event.preventDefault();
      try {
        event.dataTransfer.dropEffect = 'move';
      } catch {
        // Ignore in jsdom
      }
      const cached = dragSnapshotRef.current.get(key);
      let midX: number;
      if (cached && cached.midX > 0) {
        midX = cached.midX;
      } else {
        const rect = event.currentTarget.getBoundingClientRect();
        midX = rect.left + rect.width / 2;
      }
      const side: 'left' | 'right' = event.clientX < midX ? 'left' : 'right';
      const prev = dragOverRef.current;
      if (prev && prev.key === key && prev.side === side) return;
      if (prev && prev.el !== event.currentTarget) {
        prev.el.removeAttribute('data-drop-side');
      }
      event.currentTarget.setAttribute('data-drop-side', side);
      dragOverRef.current = { key, side, el: event.currentTarget };
    },
    [clearDropIndicator],
  );

  const onHeaderDragLeave = useCallback(
    (key: string, event: DragEvent<HTMLElement>) => {
      const related = event.relatedTarget as Node | null;
      if (related && event.currentTarget.contains(related)) return;
      if (dragOverRef.current?.key === key) {
        clearDropIndicator();
      }
    },
    [clearDropIndicator],
  );

  const onHeaderDrop = useCallback(
    (targetKey: string, event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      let sourceKey = draggingKeyRef.current;
      if (!sourceKey) {
        try {
          sourceKey = event.dataTransfer.getData('text/plain') || null;
        } catch {
          sourceKey = null;
        }
      }
      const side = dragOverRef.current?.key === targetKey ? dragOverRef.current.side : undefined;
      if (sourceKey && sourceKey !== targetKey) {
        moveColumn(sourceKey, targetKey, side);
      }
      clearDragSession();
    },
    [moveColumn, clearDragSession],
  );

  const onHeaderDragEnd = useCallback(() => {
    clearDragSession();
  }, [clearDragSession]);

  const tableStyle = useMemo<CSSProperties | undefined>(() => {
    const entries = Object.entries(columnWidths);
    if (entries.length === 0) return undefined;
    const vars: Record<string, string> = {};
    for (const [key, width] of entries) {
      vars[adminTableColWidthVar(key)] = `${width}px`;
    }
    return vars as CSSProperties;
  }, [columnWidths]);

  const isOrderCustomized = !sameStringArray(reconciledOrder, defaultKeys);
  const hasCustomWidths = Object.keys(columnWidths).length > 0;
  const hasHiddenColumns = hiddenKeys.length > 0;
  const isCustomized = isOrderCustomized || hasCustomWidths || hasHiddenColumns || (!controlledSort && internalSort !== null);

  return {
    colSignature,
    orderedColumns,
    visibleColumns,
    columnOrder: reconciledOrder,
    columnWidths,
    tableStyle,
    hiddenSet,
    internalSort,
    isCustomized,
    isOrderCustomized,
    hasCustomWidths,
    hasHiddenColumns,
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
