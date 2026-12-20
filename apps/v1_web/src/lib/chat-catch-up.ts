/**
 * Which room message queries a resync (reconnect, tab return) asked to catch up instead of reading the newest page
 * again, and when every loaded page was last read from the server. Keyed by the TanStack `Query` object, so a removed
 * query forgets both.
 */

/**
 * How long after every loaded page was read a resync may still catch up. `direction=after` sees new messages and the
 * read counts of the viewer's messages, not a message hidden by moderation, a sender's new name or photo or a "joined"
 * line placed in the past; older pages are otherwise served from the cache. Past this age a resync reads every loaded
 * page from the server again (`reread`).
 */
export const CHAT_FULL_READ_MAX_AGE_MS = 5 * 60_000;

/** What a read of the newest page does: catch up, re-read every loaded page, or (not a resync) read the newest page. */
export type ChatNewestReadPlan = 'catch-up' | 'reread' | 'newest';

type Reread = { startedAt: number; remaining: number; counts: boolean };
type CatchUpState = { requested: boolean; fullReadAt: number | null; reread: Reread | null };
const states = new WeakMap<object, CatchUpState>();

function stateOf(query: object): CatchUpState {
  const state = states.get(query) ?? { requested: false, fullReadAt: null, reread: null };
  states.set(query, state);
  return state;
}

export function requestChatCatchUp(query: object): void {
  stateOf(query).requested = true;
}

/** Consumes a pending resync request and ends any re-read a previous refetch left unfinished. */
export function planChatNewestRead(query: object, now: number = Date.now()): ChatNewestReadPlan {
  const state = stateOf(query);
  state.reread = null;
  if (!state.requested) return 'newest';
  state.requested = false;
  return state.fullReadAt !== null && now - state.fullReadAt < CHAT_FULL_READ_MAX_AGE_MS ? 'catch-up' : 'reread';
}

/**
 * Records a successful read of the newest page that started at `at`, with `olderPages` loaded pages still to read from
 * the server. The read counts as complete once they all succeed; `counts: false` re-reads them without counting.
 */
export function beginChatReread(query: object, at: number, olderPages: number, counts: boolean = true): void {
  const state = stateOf(query);
  if (olderPages <= 0) {
    if (counts) state.fullReadAt = at;
    return;
  }
  state.reread = { startedAt: at, remaining: olderPages, counts };
}

export function isChatRereading(query: object): boolean {
  return states.get(query)?.reread != null;
}

/** One older page re-read; `reachedStart` when the server has nothing older (the refetch stops there). */
export function finishChatRereadPage(query: object, reachedStart: boolean): void {
  const state = states.get(query);
  const reread = state?.reread;
  if (!state || !reread) return;
  reread.remaining -= 1;
  if (reread.remaining > 0 && !reachedStart) return;
  if (reread.counts) state.fullReadAt = reread.startedAt;
  state.reread = null;
}
