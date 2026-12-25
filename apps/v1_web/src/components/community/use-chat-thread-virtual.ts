'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { shouldShowChatDate } from './chat-message-time';
import { isNearBottom, type ScrollAnchor } from './chat-thread-scroll';
import { captureAnchor, domLayout, type ChatThreadLayout } from './use-chat-thread-scroll';

/** Above this many loaded messages the thread renders only the rows near the viewport (P4-V = V1). */
export const CHAT_VIRTUALIZE_AFTER = 300;

/** A virtual row is a date line or a message, so a message row's top is the message's own top. */
export type ChatVirtualRow = { kind: 'date' | 'message'; key: string; message: number };

export function chatVirtualRows(messages: readonly { id: string; sentAt: string }[]): ChatVirtualRow[] {
  const rows: ChatVirtualRow[] = [];
  messages.forEach((message, index) => {
    if (shouldShowChatDate(message.sentAt, messages[index - 1]?.sentAt)) rows.push({ kind: 'date', key: `date:${message.id}`, message: index });
    rows.push({ kind: 'message', key: message.id, message: index });
  });
  return rows;
}

const ESTIMATED_DATE_ROW = 56;
const ESTIMATED_MESSAGE_ROW = 64;
/** The bottom margin every block ends with; a virtual row's top margin is only what exceeds it (see globals.css). */
const CHAT_BLOCK_GAP = 16;

/**
 * Sizes the rows will have once virtual, read from the fully rendered thread just before it switches: rows the viewer
 * is reading then start with their real size, so the switch cannot move them by an estimate's error.
 */
function measureRenderedRows(thread: HTMLElement): Map<string, number> {
  const rows: { key: string; start: number; end: number }[] = [];
  const children = Array.from(thread.children) as HTMLElement[];
  children.forEach((element, index) => {
    const id = element.dataset.chatItem;
    const next = children[index + 1]?.dataset.chatItem;
    const key = id ?? (element.classList.contains('tm-chat-date-divider') && next ? `date:${next}` : null);
    if (!key) return;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    // The first row's top margin moves to the list (globals.css); the others keep what exceeds the block gap.
    const ownTop = rows.length === 0 ? 0 : Math.max(0, (parseFloat(style.marginTop) || 0) - CHAT_BLOCK_GAP);
    rows.push({ key, start: rect.top - ownTop, end: rect.bottom + (parseFloat(style.marginBottom) || 0) });
  });
  const sizes = new Map<string, number>();
  rows.forEach((row, index) => sizes.set(row.key, (rows[index + 1]?.start ?? row.end) - row.start));
  return sizes;
}

/**
 * Where the list will start in the thread's content: below whatever precedes the first message row (the history row),
 * by the larger of that row's bottom margin and the first row's top margin, which the list takes over and collapses.
 */
function listTopIn(thread: HTMLElement): number {
  const threadRect = thread.getBoundingClientRect();
  const children = Array.from(thread.children) as HTMLElement[];
  const first = children.findIndex((element) => element.dataset.chatItem || element.classList.contains('tm-chat-date-divider'));
  const firstTop = first >= 0 ? parseFloat(getComputedStyle(children[first]).marginTop) || 0 : 0;
  const before = first > 0 ? children[first - 1] : null;
  if (!before) return (parseFloat(getComputedStyle(thread).paddingTop) || 0) + firstTop;
  const gap = Math.max(parseFloat(getComputedStyle(before).marginBottom) || 0, firstTop);
  return before.getBoundingClientRect().bottom - threadRect.top + thread.scrollTop + gap;
}

/** What the switch must keep: the bottom, or the message being read and where it sits. */
type SwitchPlace = { listTop: number; place: 'bottom' | ScrollAnchor | null };

export function useChatThreadVirtual({
  threadRef,
  messages,
  days,
}: {
  threadRef: RefObject<HTMLDivElement | null>;
  messages: readonly { id: string; sentAt: string }[];
  /** The day label of each message, for the floating date. */
  days: readonly string[];
}) {
  // By count alone: a reload error keeps the cached messages on screen, and they stay just as many.
  const virtual = messages.length > CHAT_VIRTUALIZE_AFTER;
  const rows = useMemo(() => (virtual ? chatVirtualRows(messages) : []), [virtual, messages]);
  const messageRows = useMemo(() => {
    const byMessage: number[] = [];
    rows.forEach((row, index) => {
      if (row.kind === 'message') byMessage[row.message] = index;
    });
    return byMessage;
  }, [rows]);
  const listRef = useRef<HTMLDivElement>(null);
  const knownSizes = useRef<Map<string, number>>(new Map());
  const switchPlace = useRef<SwitchPlace | null>(null);
  const wasVirtual = useRef(false);
  // The render that switches still has the full thread in the document: it gives the rows' real sizes and the place to
  // keep, so the first virtual rows are drawn — and measured — around that place rather than at the old offset.
  if (virtual && !wasVirtual.current && threadRef.current) {
    const thread = threadRef.current;
    knownSizes.current = measureRenderedRows(thread);
    switchPlace.current = { listTop: listTopIn(thread), place: isNearBottom(thread) ? 'bottom' : captureAnchor(domLayout(thread)) };
  }
  useLayoutEffect(() => {
    wasVirtual.current = virtual;
  }, [virtual]);
  // Where the list starts inside the thread's content (its padding and the older-history row sit above it).
  const [scrollMargin, setScrollMargin] = useState(0);
  // The row holding keyboard focus stays rendered when scrolled out of range, or focus would fall to the page.
  const focusedKey = useRef<string | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const rangeExtractor = useCallback((range: Range) => {
    const indexes = defaultRangeExtractor(range);
    const key = focusedKey.current;
    const focused = key === null ? -1 : rowsRef.current.findIndex((row) => row.key === key);
    return focused < 0 || indexes.includes(focused) ? indexes : [...indexes, focused].sort((a, b) => a - b);
  }, []);
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => threadRef.current,
    // Turning on scrolls to this offset.
    initialOffset: (instance) => {
      const thread = threadRef.current;
      const switching = switchPlace.current;
      switchPlace.current = null;
      if (!thread) return 0;
      if (!switching?.place) return thread.scrollTop;
      const toContent = switching.listTop - instance.options.scrollMargin;
      if (switching.place === 'bottom') {
        const last = instance.measurementsCache.at(-1);
        const paddingBottom = parseFloat(getComputedStyle(thread).paddingBottom) || 0;
        return last ? Math.max(0, toContent + last.end + paddingBottom - thread.clientHeight) : thread.scrollTop;
      }
      const { id, top } = switching.place;
      const item = instance.measurementsCache.find((measured) => measured.key === id);
      return item ? Math.max(0, toContent + item.start - top) : thread.scrollTop;
    },
    estimateSize: (index) => {
      const row = rows[index];
      return knownSizes.current.get(row?.key ?? '') ?? (row?.kind === 'date' ? ESTIMATED_DATE_ROW : ESTIMATED_MESSAGE_ROW);
    },
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 10,
    rangeExtractor,
    scrollMargin,
  });

  useEffect(() => {
    const list = listRef.current;
    if (!virtual || !list) return undefined;
    const rowOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('.tm-chat-virtual-row') : null);
    const onFocusIn = (event: FocusEvent) => {
      const index = Number(rowOf(event.target)?.dataset.index);
      focusedKey.current = Number.isInteger(index) ? rowsRef.current[index]?.key ?? null : null;
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!rowOf(event.relatedTarget)) focusedKey.current = null;
    };
    list.addEventListener('focusin', onFocusIn);
    list.addEventListener('focusout', onFocusOut);
    return () => {
      focusedKey.current = null;
      list.removeEventListener('focusin', onFocusIn);
      list.removeEventListener('focusout', onFocusOut);
    };
  }, [virtual]);
  // Read during render so the measurements match this render's rows when the layout effects run.
  const items = virtual ? virtualizer.getVirtualItems() : [];
  const totalSize = virtual ? virtualizer.getTotalSize() : 0;

  useLayoutEffect(() => {
    const thread = threadRef.current;
    const list = listRef.current;
    if (!virtual || !thread || !list) return;
    const margin = Math.round(list.getBoundingClientRect().top - thread.getBoundingClientRect().top + thread.scrollTop);
    if (margin !== scrollMargin) setScrollMargin(margin);
  });

  const latest = useRef({ virtualizer, messages, days, messageRows });
  latest.current = { virtualizer, messages, days, messageRows };

  /** Every message's place, rendered or not: measured sizes where known, estimates elsewhere. */
  const layout = (): ChatThreadLayout | null => {
    const thread = threadRef.current;
    const list = listRef.current;
    if (!thread || !list) return null;
    const { virtualizer: instance, messages: current, days: currentDays, messageRows: rowOf } = latest.current;
    // `measurementsCache` is only rebuilt when the items are read: rows measured since the last render (on mount, by
    // the ResizeObserver) are missing from it until then. Read the items first, then the cache they rebuilt.
    const first = instance.getVirtualItems()[0];
    const measurements = instance.measurementsCache;
    // While the virtualizer holds a correction (the viewer is scrolling), rendered rows are shifted from the layout.
    const shift = first && measurements[first.index] ? first.start - measurements[first.index].start : 0;
    const listTop = list.getBoundingClientRect().top - thread.getBoundingClientRect().top - instance.options.scrollMargin + shift;
    return {
      count: current.length,
      edges: (index) => {
        const row = measurements[rowOf[index]];
        return row ? { top: listTop + row.start, bottom: listTop + row.end } : { top: 0, bottom: 0 };
      },
      id: (index) => current[index].id,
      date: (index) => currentDays[index] || null,
      indexOf: (id) => current.findIndex((message) => message.id === id),
    };
  };

  const [, redraw] = useReducer((count: number) => count + 1, 0);
  /**
   * The thread moved its own scroll position by `delta`. The virtualizer hears of it only at the scroll event, and until
   * then judges rows measured meanwhile against the old position: rows above the viewport would go uncorrected. Its own
   * corrections move its position along at once; so does this.
   */
  const followScroll = (delta: number) => {
    if (delta === 0 || virtualizer.scrollOffset === null) return;
    virtualizer.scrollOffset += delta;
    // That scroll event reports no change then: draw the rows at the new position now.
    redraw();
  };

  return {
    virtual, rows, items, totalSize, virtualizer, listRef,
    scrollVirtual: virtual ? { layout, totalSize, followScroll } : null,
  };
}
