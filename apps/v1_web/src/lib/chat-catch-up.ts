/**
 * Which room message queries a resync (reconnect, tab return) asked to catch up instead of reading the newest page
 * again, and when each last read it in full. Keyed by the TanStack `Query` object, so a removed query forgets both.
 */

/**
 * How long after a full read a resync may still catch up. `direction=after` sees new messages and the read counts of
 * the viewer's messages, not a sender's new name or photo or a "joined" line placed in the past, so those wait for the
 * next full read.
 */
export const CHAT_FULL_READ_MAX_AGE_MS = 5 * 60_000;

type CatchUpState = { requested: boolean; fullReadAt: number | null };
const states = new WeakMap<object, CatchUpState>();

function stateOf(query: object): CatchUpState {
  const state = states.get(query) ?? { requested: false, fullReadAt: null };
  states.set(query, state);
  return state;
}

export function requestChatCatchUp(query: object): void {
  stateOf(query).requested = true;
}

/** Consumes a pending request: true when this read of the newest page may catch up. */
export function takeChatCatchUp(query: object, now: number = Date.now()): boolean {
  const state = states.get(query);
  if (!state?.requested) return false;
  state.requested = false;
  return state.fullReadAt !== null && now - state.fullReadAt < CHAT_FULL_READ_MAX_AGE_MS;
}

export function recordChatFullRead(query: object, at: number = Date.now()): void {
  stateOf(query).fullReadAt = at;
}
