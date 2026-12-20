/** Within this distance of the end the thread counts as "at the bottom" and follows new messages. */
export const CHAT_NEAR_BOTTOM_PX = 80;
/** The floating date hides this long after scrolling stops. */
export const CHAT_DATE_CHIP_HIDE_MS = 1500;
/** New-message announcements are batched over this window so a burst is read once. */
export const CHAT_NEW_MESSAGE_ANNOUNCE_MS = 2000;

export type ScrollMetrics = { scrollTop: number; scrollHeight: number; clientHeight: number };

export function distanceFromBottom({ scrollTop, scrollHeight, clientHeight }: ScrollMetrics): number {
  return Math.max(0, scrollHeight - clientHeight - scrollTop);
}

export function isNearBottom(metrics: ScrollMetrics): boolean {
  return distanceFromBottom(metrics) <= CHAT_NEAR_BOTTOM_PX;
}

/** An item's edges measured from the top of the visible thread (negative when scrolled past). */
export type ItemEdges = { top: number; bottom: number };

/**
 * Index of the first item still visible at the top of the thread, by binary search over items in document order,
 * or -1 when every item is above it. `edges` is read lazily so a long thread measures only a few items.
 */
export function firstVisibleIndex(count: number, edges: (index: number) => ItemEdges): number {
  let low = 0;
  let high = count - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (edges(middle).bottom > 0) {
      found = middle;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return found;
}

/** The message whose position stays put while content above it changes, and where it sat. */
export type ScrollAnchor = { id: string; top: number };

/**
 * The scroll position that puts the anchor back where it was. Content added or removed above the anchor (older
 * pages, a loading row) moves it by the difference; browsers without scroll anchoring (Safari) need this.
 */
export function anchoredScrollTop(scrollTop: number, anchorTopBefore: number, anchorTopAfter: number): number {
  return Math.max(0, scrollTop + (anchorTopAfter - anchorTopBefore));
}

/** How many items now precede the item that was first before the update — the older messages just loaded. */
export function countPrepended(previousFirstId: string | null, ids: readonly string[]): number {
  if (previousFirstId === null) return 0;
  const at = ids.indexOf(previousFirstId);
  return at > 0 ? at : 0;
}

/**
 * Items that were not there before the update and are not older history loaded above the previous first item —
 * the messages that just arrived (they can land before a pending bubble of mine, so not only at the very end).
 */
export function arrivedSince<T extends { id: string }>(previousIds: ReadonlySet<string>, previousFirstId: string | null, items: readonly T[]): T[] {
  if (previousFirstId === null) return [];
  const first = items.findIndex((item) => item.id === previousFirstId);
  if (first < 0) return [];
  return items.slice(first + 1).filter((item) => !previousIds.has(item.id));
}
