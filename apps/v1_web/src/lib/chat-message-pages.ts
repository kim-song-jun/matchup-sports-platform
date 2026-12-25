import type { InfiniteData } from '@tanstack/react-query';
import type { CursorPage, V1ChatMessage, V1ChatMessageReceipt, V1ChatShareRsvp } from '@/types/api';

/**
 * One `GET /chat/rooms/:roomId/messages` page: newest first, `pageInfo.nextCursor` is its oldest message. Every read
 * carries the viewer's `safetyVersion`; the newest page keeps the one it was read with.
 */
export type ChatMessagePage = CursorPage<V1ChatMessage> & { safetyVersion?: string };

/**
 * Follows `safetyVersion` across the responses merged into one cache, from the cached newest page's: `changed(page)`
 * is true once a response differs from the one before it, i.e. a block or unblock touching the viewer happened between
 * the reads. A response without a version (older pages, an older API) changes nothing.
 */
export function chatSafetyVersions(start: string | undefined) {
  let current = start;
  return {
    changed(page: { safetyVersion?: string }): boolean {
      if (current !== undefined && page.safetyVersion !== undefined && current !== page.safetyVersion) return true;
      current = page.safetyVersion ?? current;
      return false;
    },
    get current() {
      return current;
    },
  };
}
/** Loaded pages of one room, newest page first. The page param is the cursor (null for the newest page). */
export type ChatMessagePages = InfiniteData<ChatMessagePage, string | null>;

export function isChatMessagePages(data: unknown): data is ChatMessagePages {
  return typeof data === 'object' && data !== null && 'pages' in data && Array.isArray(data.pages)
    && data.pages.every((page: unknown) => typeof page === 'object' && page !== null && 'items' in page && Array.isArray(page.items));
}

/** The server's order (sent_at, id): negative when `a` was sent before `b`. */
export function compareChatMessages(a: Pick<V1ChatMessage, 'sentAt' | 'messageId'>, b: Pick<V1ChatMessage, 'sentAt' | 'messageId'>): number {
  const at = Date.parse(a.sentAt);
  const bt = Date.parse(b.sentAt);
  if (at !== bt) return at - bt;
  return a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0;
}

/** The cursor for the page before this one, or undefined at the beginning of the room. */
export function olderChatPageCursor(page: ChatMessagePage): string | undefined {
  return page.pageInfo?.hasNext ? page.pageInfo.nextCursor ?? undefined : undefined;
}

/** All loaded messages, oldest first. A message present in two pages is kept once. */
export function flattenChatPages(data: ChatMessagePages | undefined): V1ChatMessage[] {
  if (!data) return [];
  const seen = new Set<string>();
  const newestFirst: V1ChatMessage[] = [];
  for (const page of data.pages) {
    for (const item of page.items) {
      if (seen.has(item.messageId)) continue;
      seen.add(item.messageId);
      newestFirst.push(item);
    }
  }
  return newestFirst.reverse();
}

/**
 * The page before `cursor`, cut from pages already loaded, or null when they hold nothing older than it.
 *
 * A refetch of an infinite query walks every loaded page again. The newest page comes from the server; each
 * older page asks for the messages before the previous page's oldest one. When that cursor is a loaded message,
 * everything older than it up to the next old page boundary is already here, contiguous, so the page is served
 * from the cache and a refetch costs one request instead of one per page. Taking the rest of the cursor's page
 * together with the whole next page keeps the page count, so no loaded message drops off the top.
 */
export function olderChatPageFromCache(data: ChatMessagePages | undefined, cursor: string): ChatMessagePage | null {
  if (!data) return null;
  for (let index = 0; index < data.pages.length; index += 1) {
    const page = data.pages[index];
    const at = page.items.findIndex((item) => item.messageId === cursor);
    if (at < 0) continue;
    const next = data.pages[index + 1];
    const items = next ? [...page.items.slice(at + 1), ...next.items] : page.items.slice(at + 1);
    const oldest = items.at(-1);
    if (!oldest) return null;
    const hasNext = (next ?? page).pageInfo?.hasNext ?? false;
    const nextCursor = hasNext ? oldest.messageId : null;
    return { items, nextCursor, pageInfo: { hasNext, nextCursor }, ...(page.safetyVersion === undefined ? {} : { safetyVersion: page.safetyVersion }) };
  }
  return null;
}

/**
 * Whether a freshly read newest page meets the loaded messages, so a refetch can cut the older pages from the cache.
 * It does not when more messages arrived than one page holds: the newest page then needs `joinNewestChatPage`.
 */
export function newestChatPageMeetsCache(data: ChatMessagePages | undefined, fresh: ChatMessagePage): boolean {
  const loadedNewest = data?.pages[0]?.items[0];
  const freshOldest = fresh.items.at(-1);
  if (!loadedNewest || !freshOldest || !fresh.pageInfo?.hasNext) return true;
  return compareChatMessages(freshOldest, loadedNewest) <= 0;
}

/**
 * The newest page for a refetch that found more new messages than a page holds: the fresh page, the messages
 * between it and the loaded ones (`gap`, read with `direction=after`) and the previous newest page, newest first.
 * The page keeps the previous newest page's cursor, so every older page is served from the cache unchanged.
 */
export function joinNewestChatPage(data: ChatMessagePages, fresh: ChatMessagePage, gap: V1ChatMessage[]): ChatMessagePage {
  const previous = data.pages[0];
  const byId = new Map<string, V1ChatMessage>();
  // The fresh page wins: its read counts and statuses are the newest.
  for (const item of [...fresh.items, ...gap, ...previous.items]) {
    if (!byId.has(item.messageId)) byId.set(item.messageId, item);
  }
  const items = [...byId.values()].sort((a, b) => compareChatMessages(b, a));
  return { ...previous, items, safetyVersion: fresh.safetyVersion ?? previous.safetyVersion };
}

/**
 * Adds a live message to the newest page in server order. Returns the data unchanged when the message is already
 * loaded, and null when it sorts before the newest page while older pages exist — the cache cannot place it.
 * The newest page may grow past the page size; the next refetch cuts it back.
 */
export function insertIntoNewestChatPage(data: ChatMessagePages, message: V1ChatMessage): { data: ChatMessagePages; inserted: boolean } | null {
  const newest = data.pages[0];
  if (!newest) return null;
  if (data.pages.some((page) => page.items.some((item) => item.messageId === message.messageId))) return { data, inserted: false };
  const oldest = newest.items.at(-1);
  const startReached = data.pages.length === 1 && !newest.pageInfo?.hasNext;
  if (oldest && compareChatMessages(message, oldest) < 0 && !startReached) return null;
  const items = [...newest.items];
  const at = items.findIndex((item) => compareChatMessages(item, message) < 0);
  items.splice(at < 0 ? items.length : at, 0, message);
  return { data: { ...data, pages: [{ ...newest, items }, ...data.pages.slice(1)] }, inserted: true };
}

/** A `direction=after` page; `receipts` answers `receiptsFrom`. */
export type ChatCatchUpPage = ChatMessagePage & { receipts?: V1ChatMessageReceipt[] };
export type ChatCatchUpParams = { limit: number; cursor: string; direction: 'after'; receiptsFrom?: string };

/** `direction=after` pages one catch-up reads; a longer gap goes to a full refetch. */
export const CHAT_CATCH_UP_MAX_PAGES = 3;

/** Most read counts one `receiptsFrom` request returns: the API's cap, newest messages first. */
export const CHAT_RECEIPTS_LIMIT = 100;

/** Whether the message has a read count of its own: the viewer's, not a system line. */
const hasReadCount = (item: V1ChatMessage) => item.mine && item.messageType !== 'system';

/**
 * Where the read counts to refresh start: the oldest of the viewer's newest {@link CHAT_RECEIPTS_LIMIT} loaded messages
 * on any page, so a count on an older page is refreshed too; own messages further back keep theirs until the next full
 * re-read. Read ones count: someone who joins a room that shows its whole history makes them unread again.
 */
function receiptsStart(data: ChatMessagePages): string | undefined {
  const own = flattenChatPages(data).filter(hasReadCount);
  return own[Math.max(own.length - CHAT_RECEIPTS_LIMIT, 0)]?.messageId;
}

/** A catch-up: the newest page, and the receipts to apply to the pages after it (`applyOlderChatReceipts`). */
export type ChatCaughtUp = { newest: ChatMessagePage; receipts: V1ChatMessageReceipt[] };

/**
 * The newest page brought up to date by reading only what follows its newest message (`direction=after`), with the
 * read counts of the viewer's newest loaded messages, on every loaded page, refreshed in the same request
 * (`receiptsFrom`). The page keeps its cursor, so every older page is served from the cache unchanged — but for the
 * counts in `receipts`. Null when a full refetch is needed instead: an empty room, more than
 * {@link CHAT_CATCH_UP_MAX_PAGES} pages of new messages, or receipts missing from the answer or not naming every
 * loaded own message in the window. `'safety-changed'` when the viewer's blocks changed since the newest page was
 * read: appending cannot take back messages that are hidden now, so the caller resets the room.
 */
export async function catchUpNewestChatPage(
  data: ChatMessagePages,
  read: (params: ChatCatchUpParams) => Promise<ChatCatchUpPage>,
  limit: number,
): Promise<ChatCaughtUp | 'safety-changed' | null> {
  const newest = data.pages[0];
  const newestId = newest?.items[0]?.messageId;
  if (!newestId) return null;
  const receiptsFrom = receiptsStart(data);
  const arrived: V1ChatMessage[] = [];
  let receipts: V1ChatMessageReceipt[] = [];
  const versions = chatSafetyVersions(newest.safetyVersion);
  let cursor = newestId;
  for (let pageNo = 0; pageNo < CHAT_CATCH_UP_MAX_PAGES; pageNo += 1) {
    const page = await read({ limit, cursor, direction: 'after', ...(pageNo === 0 && receiptsFrom ? { receiptsFrom } : {}) });
    if (versions.changed(page)) return 'safety-changed';
    if (pageNo === 0 && receiptsFrom) {
      if (!page.receipts || !coversOwnMessages(data, receiptsFrom, page.receipts)) return null;
      receipts = page.receipts;
    }
    arrived.push(...page.items);
    const next = page.pageInfo?.hasNext ? page.pageInfo.nextCursor : null;
    if (!next) return { newest: { ...withArrivals(newest, arrived, receipts), safetyVersion: versions.current }, receipts };
    cursor = next;
  }
  return null;
}

/** Whether `receipts` names every loaded own message from `receiptsFrom` up (the server returns at most 100). */
function coversOwnMessages(data: ChatMessagePages, receiptsFrom: string, receipts: V1ChatMessageReceipt[]): boolean {
  const named = new Set(receipts.map((receipt) => receipt.messageId));
  const loaded = flattenChatPages(data);
  return loaded.slice(loaded.findIndex((item) => item.messageId === receiptsFrom)).every((item) => !hasReadCount(item) || named.has(item.messageId));
}

/** `items` with the counts of the messages `receipts` names; the array itself when none differs. */
function withReadCounts(items: V1ChatMessage[], receipts: V1ChatMessageReceipt[]): V1ChatMessage[] {
  const counts = new Map(receipts.map((receipt) => [receipt.messageId, receipt.unreadCount] as const));
  let changed = false;
  const updated = items.map((item) => {
    const unreadCount = counts.get(item.messageId);
    if (unreadCount === undefined || unreadCount === item.unreadCount) return item;
    changed = true;
    return { ...item, unreadCount };
  });
  return changed ? updated : items;
}

/** The pages after the newest one with the counts of `receipts`; `data` itself when none differs. */
export function applyOlderChatReceipts(data: ChatMessagePages, receipts: V1ChatMessageReceipt[]): ChatMessagePages {
  let changed = false;
  const pages = data.pages.map((page, index) => {
    const items = index === 0 ? page.items : withReadCounts(page.items, receipts);
    if (items === page.items) return page;
    changed = true;
    return { ...page, items };
  });
  return changed ? { ...data, pages } : data;
}

function withArrivals(newest: ChatMessagePage, arrived: V1ChatMessage[], receipts: V1ChatMessageReceipt[]): ChatMessagePage {
  const byId = new Map<string, V1ChatMessage>();
  for (const item of arrived) byId.set(item.messageId, item);
  for (const item of withReadCounts(newest.items, receipts)) {
    if (!byId.has(item.messageId)) byId.set(item.messageId, item);
  }
  return { ...newest, items: [...byId.values()].sort((a, b) => compareChatMessages(b, a)) };
}

/**
 * Every loaded message read again from the server, as fresh pages (`limit` each, newest first) from the newest page
 * down to the oldest loaded message, where the last page is cut so the loaded history neither shrinks nor grows. Nothing
 * comes from the cache, so moderation, names and photos are current in every page. `'safety-changed'` when the viewer's
 * blocks changed since the cache was read; null when more than {@link CHAT_CATCH_UP_MAX_PAGES} pages of new messages
 * stand in the way (the caller's usual refetch, which keeps older pages, is cheaper then).
 */
export async function rereadChatPages(
  data: ChatMessagePages,
  read: (params: { limit: number; cursor?: string; direction?: 'before' }) => Promise<ChatMessagePage>,
  limit: number,
): Promise<ChatMessagePages | 'safety-changed' | null> {
  const loaded = data.pages.reduce((count, page) => count + page.items.length, 0);
  const oldestId = data.pages.at(-1)?.items.at(-1)?.messageId;
  const versions = chatSafetyVersions(data.pages[0]?.safetyVersion);
  const pages: ChatMessagePage[] = [];
  const pageParams: Array<string | null> = [];
  let cursor: string | undefined;
  let held = 0;
  for (;;) {
    const page = await read(cursor ? { limit, cursor, direction: 'before' } : { limit });
    if (versions.changed(page)) return 'safety-changed';
    pageParams.push(cursor ?? null);
    held += page.items.length;
    const at = page.items.findIndex((item) => item.messageId === oldestId);
    if (at >= 0) {
      const hasNext = at < page.items.length - 1 || Boolean(olderChatPageCursor(page));
      const nextCursor = hasNext ? oldestId ?? null : null;
      pages.push({ ...page, items: page.items.slice(0, at + 1), nextCursor, pageInfo: { hasNext, nextCursor } });
      return { pages, pageParams };
    }
    pages.push(page);
    cursor = olderChatPageCursor(page);
    // The room's start: the oldest loaded message is no longer visible, so everything visible is held.
    if (!cursor) return { pages, pageParams };
    if (held >= loaded + limit * CHAT_CATCH_UP_MAX_PAGES) return null;
  }
}

/**
 * Rewrites the answer part of every loaded card of one team schedule: the same schedule can be shared in several messages
 * of a room, and an older page is not re-read by a refetch (it is served from the cache), so each card is patched in place.
 * Returns `data` itself when no card changed, so a subscriber is not woken for nothing.
 */
export function patchChatScheduleRsvp(
  data: ChatMessagePages,
  scheduleId: string,
  update: (rsvp: V1ChatShareRsvp) => V1ChatShareRsvp | null,
): ChatMessagePages {
  let changed = false;
  const pages = data.pages.map((page) => {
    let pageChanged = false;
    const items = page.items.map((message) => {
      const card = message.shareCard;
      if (!card || card.kind !== 'team_schedule' || card.targetId !== scheduleId || card.rsvp === null) return message;
      const rsvp = update(card.rsvp);
      if (rsvp === card.rsvp) return message;
      pageChanged = true;
      return { ...message, shareCard: { ...card, rsvp } };
    });
    if (!pageChanged) return page;
    changed = true;
    return { ...page, items };
  });
  return changed ? { ...data, pages } : data;
}
