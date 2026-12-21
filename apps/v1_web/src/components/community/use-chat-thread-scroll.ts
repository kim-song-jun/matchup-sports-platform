'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  CHAT_DATE_CHIP_HIDE_MS,
  CHAT_NEW_MESSAGE_ANNOUNCE_MS,
  anchoredScrollTop,
  arrivedSince,
  countPrepended,
  firstVisibleIndex,
  isNearBottom,
  type ScrollAnchor,
} from './chat-thread-scroll';

/** `delivery` marks my pending bubble: it is not on the server yet, so it never counts as loaded or arrived. */
type ThreadMessage = { id: string; who: 'me' | 'other' | 'system'; delivery?: 'sending' | 'failed' };

/** Where the thread's messages are, in order: edges are relative to the top of the thread's box. */
export type ChatThreadLayout = {
  count: number;
  edges: (index: number) => { top: number; bottom: number };
  id: (index: number) => string;
  date: (index: number) => string | null;
  indexOf: (id: string) => number;
};

/** Fully rendered thread: messages are its direct children carrying `data-chat-item` (id) and `data-chat-date` (day). */
export function domLayout(thread: HTMLElement): ChatThreadLayout {
  const items = Array.from(thread.querySelectorAll<HTMLElement>(':scope > [data-chat-item]'));
  const threadTop = thread.getBoundingClientRect().top;
  return {
    count: items.length,
    edges: (index) => {
      const rect = items[index].getBoundingClientRect();
      return { top: rect.top - threadTop, bottom: rect.bottom - threadTop };
    },
    id: (index) => items[index].dataset.chatItem ?? '',
    date: (index) => items[index].dataset.chatDate ?? null,
    indexOf: (id) => items.findIndex((item) => item.dataset.chatItem === id),
  };
}

export function captureAnchor(layout: ChatThreadLayout): (ScrollAnchor & { date: string | null }) | null {
  const index = firstVisibleIndex(layout.count, layout.edges);
  if (index < 0) return null;
  return { id: layout.id(index), top: layout.edges(index).top, date: layout.date(index) };
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Scroll behaviour of the chat thread: it starts at the bottom and follows new messages only while the viewer is
 * near the bottom; elsewhere it keeps the message in view fixed while content above it changes (older pages
 * prepended — Safari has no native scroll anchoring, so `overflow-anchor` is off and this does it everywhere),
 * counts messages that arrived meanwhile, and shows the day being read while scrolling.
 *
 * A virtualized thread renders only some messages, so it passes `virtual`: its layout answers for every message, and
 * size changes of rows above the viewport are left to the virtualizer, which corrects for them itself.
 */
export function useChatThreadScroll({
  threadRef,
  messages,
  status,
  olderStatus,
  virtual,
}: {
  threadRef: RefObject<HTMLDivElement | null>;
  messages: readonly ThreadMessage[];
  status: 'loading' | 'error' | 'ready';
  olderStatus: 'more' | 'loading' | 'error' | 'start' | undefined;
  virtual?: {
    layout: () => ChatThreadLayout | null;
    /** The list's height, which grows as rows are measured. */
    totalSize: number;
    /** Tells the list the thread moved its scroll position by this much. */
    followScroll: (delta: number) => void;
  } | null;
}) {
  const virtualRef = useRef(virtual);
  virtualRef.current = virtual;
  const virtualActive = Boolean(virtual);
  const stickRef = useRef(true);
  const statusRef = useRef(status);
  statusRef.current = status;
  const anchorRef = useRef<ScrollAnchor | null>(null);
  // A smooth scroll to the bottom is underway: its intermediate positions must not stop the following.
  const jumpingRef = useRef(false);
  // The position this hook last set, so its own scroll event is not taken for the viewer's.
  const ownScrollTopRef = useRef<number | null>(null);
  const previousRef = useRef<{ ids: Set<string>; first: string | null } | null>(null);
  const newCountRef = useRef(0);
  const chipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const announceFrame = useRef<number | undefined>(undefined);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [newCount, setNewCount] = useState(0);
  // Kept after hiding so it can fade out; visible only while scrolling.
  const [dateChip, setDateChip] = useState<{ label: string; visible: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // Older pages load only after the first alignment to the bottom; before it the top of the thread is in view.
  const [armed, setArmed] = useState(false);

  const setScrollTop = useCallback((thread: HTMLElement, top: number) => {
    const from = thread.scrollTop;
    thread.scrollTop = top;
    ownScrollTopRef.current = thread.scrollTop;
    virtualRef.current?.followScroll(thread.scrollTop - from);
  }, []);

  const layoutOf = useCallback((thread: HTMLElement) => virtualRef.current?.layout() ?? domLayout(thread), []);

  /** Empties the live region, then fills it a frame later, so the same words are read again. */
  const announce = useCallback((text: string) => {
    setAnnouncement('');
    if (announceFrame.current !== undefined) cancelAnimationFrame(announceFrame.current);
    announceFrame.current = requestAnimationFrame(() => {
      announceFrame.current = undefined;
      setAnnouncement(text);
    });
  }, []);

  const settle = useCallback((thread: HTMLElement) => {
    anchorRef.current = captureAnchor(layoutOf(thread));
  }, [layoutOf]);

  const clearNew = useCallback(() => {
    newCountRef.current = 0;
    setNewCount(0);
    clearTimeout(announceTimer.current);
    announceTimer.current = undefined;
  }, []);

  /** Puts the anchor back where it was, unless the viewer sits at the very top and nothing was prepended. */
  const restoreAnchor = useCallback((thread: HTMLElement, prepended: number) => {
    const anchor = anchorRef.current;
    if (!anchor || (prepended === 0 && thread.scrollTop <= 1)) return;
    const layout = layoutOf(thread);
    const index = layout.indexOf(anchor.id);
    if (index < 0) return;
    const top = layout.edges(index).top;
    if (top !== anchor.top) setScrollTop(thread, anchoredScrollTop(thread.scrollTop, anchor.top, top));
  }, [layoutOf, setScrollTop]);

  const ids = messages.map((message) => message.id);
  const signature = `${status}|${olderStatus ?? ''}|${ids.length}|${ids[0] ?? ''}|${ids.at(-1) ?? ''}`;

  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (!thread || status === 'error') return;
    const previous = previousRef.current;
    const loaded = messages.filter((message) => !message.delivery);
    const loadedIds = loaded.map((message) => message.id);
    const prepended = previous ? countPrepended(previous.first, loadedIds) : 0;
    const arrived = previous ? arrivedSince(previous.ids, previous.first, loaded) : [];
    if (stickRef.current) {
      setScrollTop(thread, thread.scrollHeight);
    } else {
      restoreAnchor(thread, prepended);
      const others = arrived.filter((message) => message.who === 'other').length;
      if (others > 0) {
        newCountRef.current += others;
        setNewCount(newCountRef.current);
        announceTimer.current ??= setTimeout(() => {
          announceTimer.current = undefined;
          if (newCountRef.current > 0) announce(`새 메시지 ${newCountRef.current}개`);
        }, CHAT_NEW_MESSAGE_ANNOUNCE_MS);
      }
    }
    if (prepended > 0) announce(`이전 메시지 ${prepended}개를 불러왔어요`);
    if (status === 'ready' && ids.length > 0) setArmed(true);
    settle(thread);
    previousRef.current = { ids: new Set(loadedIds), first: loadedIds[0] ?? null };
    // The signature names every change that moves content: status, the top row, the first/last message and the count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  // A reload failure keeps cached messages but shows its error and retry at the top.
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (thread && status === 'error') setScrollTop(thread, 0);
  }, [status, threadRef, setScrollTop]);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return undefined;
    const onScroll = () => {
      const near = isNearBottom(thread);
      const own = ownScrollTopRef.current !== null && Math.abs(thread.scrollTop - ownScrollTopRef.current) < 1;
      ownScrollTopRef.current = null;
      const anchor = captureAnchor(layoutOf(thread));
      anchorRef.current = anchor;
      if (jumpingRef.current) {
        if (!near) return;
        jumpingRef.current = false;
      }
      stickRef.current = near;
      setAwayFromBottom(!near);
      if (near) {
        clearNew();
        return;
      }
      if (own || !anchor?.date) return;
      setDateChip({ label: anchor.date, visible: true });
      clearTimeout(chipTimer.current);
      chipTimer.current = setTimeout(() => setDateChip((chip) => chip && { ...chip, visible: false }), CHAT_DATE_CHIP_HIDE_MS);
    };
    // The viewer taking over (wheel, touch, keys, the scrollbar) ends a smooth jump; their position decides from then on.
    const onInput = () => {
      jumpingRef.current = false;
    };
    // The keyboard opening or the composer growing resizes the thread: stay at the bottom or on the anchor.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (statusRef.current === 'error') setScrollTop(thread, 0);
      else if (stickRef.current) setScrollTop(thread, thread.scrollHeight);
      else if (!virtualActive) restoreAnchor(thread, 0);
      settle(thread);
    });
    observer?.observe(thread);
    // A thread that is not virtual keeps its size when a photo or card in it finishes loading, so its messages are
    // observed too. Moving the scroll position resizes none of them, which is what makes this safe in the callback
    // (the virtual list is the exception: it resizes inside the virtualizer's own observer, see `totalSize` below).
    const watched = new Set<Element>();
    const watchMessages = (resizes: ResizeObserver) => {
      for (const child of watched) {
        if (child.parentElement === thread) continue;
        resizes.unobserve(child);
        watched.delete(child);
      }
      for (const child of thread.children) {
        if (watched.has(child)) continue;
        resizes.observe(child);
        watched.add(child);
      }
    };
    const childList = observer && !virtualActive ? new MutationObserver(() => watchMessages(observer)) : null;
    if (observer && childList) {
      watchMessages(observer);
      childList.observe(thread, { childList: true });
    }
    thread.addEventListener('scroll', onScroll, { passive: true });
    thread.addEventListener('wheel', onInput, { passive: true });
    thread.addEventListener('touchstart', onInput, { passive: true });
    thread.addEventListener('keydown', onInput);
    thread.addEventListener('pointerdown', onInput, { passive: true });
    return () => {
      childList?.disconnect();
      observer?.disconnect();
      thread.removeEventListener('scroll', onScroll);
      thread.removeEventListener('wheel', onInput);
      thread.removeEventListener('touchstart', onInput);
      thread.removeEventListener('keydown', onInput);
      thread.removeEventListener('pointerdown', onInput);
    };
  }, [threadRef, virtualActive, layoutOf, settle, clearNew, restoreAnchor, setScrollTop]);

  // A virtual list grows as its rows are measured, inside the virtualizer's ResizeObserver callback, which renders
  // synchronously: following it here rather than observing the list, whose resize in that callback the browser reports
  // as a ResizeObserver loop.
  const totalSize = virtual?.totalSize;
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (!thread || totalSize === undefined || statusRef.current === 'error') return;
    if (stickRef.current) setScrollTop(thread, thread.scrollHeight);
    settle(thread);
  }, [totalSize, threadRef, setScrollTop, settle]);

  useEffect(() => () => {
    clearTimeout(chipTimer.current);
    clearTimeout(announceTimer.current);
    if (announceFrame.current !== undefined) cancelAnimationFrame(announceFrame.current);
  }, []);

  /** 「맨 아래로」/「새 메시지 N개」: to the newest message, smoothly unless reduced motion is asked for. */
  const jumpToBottom = useCallback(() => {
    const thread = threadRef.current;
    if (!thread) return;
    stickRef.current = true;
    setAwayFromBottom(false);
    clearNew();
    if (prefersReducedMotion() || typeof thread.scrollTo !== 'function') {
      setScrollTop(thread, thread.scrollHeight);
      return;
    }
    jumpingRef.current = true;
    thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' });
  }, [threadRef, clearNew, setScrollTop]);

  /** My own send: straight to the bottom, and keep following until the viewer scrolls away again. */
  const followBottom = useCallback(() => {
    const thread = threadRef.current;
    stickRef.current = true;
    jumpingRef.current = false;
    setAwayFromBottom(false);
    clearNew();
    if (thread) setScrollTop(thread, thread.scrollHeight);
  }, [threadRef, clearNew, setScrollTop]);

  return { awayFromBottom, newCount, dateChip, announcement, armed, jumpToBottom, followBottom };
}
