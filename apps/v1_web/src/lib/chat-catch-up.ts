/**
 * Which room message queries a resync (reconnect, tab return) asked to catch up instead of reading the newest page
 * again, and when every loaded page was last read from the server. Keyed by the TanStack `Query` object, so a removed
 * query forgets both.
 */

/**
 * How long after every loaded page was read a resync may still catch up. `direction=after` sees new messages and the
 * read counts of the viewer's messages, not a message hidden by moderation, a sender's new name or photo or a "joined"
 * line placed in the past, and older pages are otherwise served from the cache. Past this age a resync reads every
 * loaded page from the server again (`rereadChatPages`).
 */
export const CHAT_FULL_READ_MAX_AGE_MS = 5 * 60_000;

type CatchUpState = { requested: boolean; fullReadAt: number | null };
const states = new WeakMap<object, CatchUpState>();

function stateOf(query: object): CatchUpState {
  const state = states.get(query) ?? { requested: false, fullReadAt: null };
  states.set(query, state);
  return state;
}

/** Whether every loaded page was read from the server recently enough for a resync to catch up. */
export function canChatCatchUp(query: object, now: number = Date.now()): boolean {
  const fullReadAt = states.get(query)?.fullReadAt ?? null;
  return fullReadAt !== null && now - fullReadAt < CHAT_FULL_READ_MAX_AGE_MS;
}

export function requestChatCatchUp(query: object): void {
  stateOf(query).requested = true;
}

/** Consumes a pending request: true when this read of the newest page should catch up. */
export function takeChatCatchUp(query: object): boolean {
  const state = states.get(query);
  if (!state?.requested) return false;
  state.requested = false;
  return true;
}

/** Every loaded page was read from the server in a read that started at `at`. */
export function recordChatFullRead(query: object, at: number): void {
  stateOf(query).fullReadAt = at;
}
