import type { QueryClient } from '@tanstack/react-query';

/**
 * A text message the viewer has submitted but the message list does not contain yet.
 * `sending` and `failed` have no server id; `sent` has one and waits for the list to catch up.
 */
export type ChatOutboxEntry = {
  clientId: string;
  roomId: string;
  /** The viewer's id when submitted; a socket echo only settles entries of its own sender. */
  senderUserId: string | null;
  content: string;
  status: 'sending' | 'sent' | 'failed';
  messageId: string | null;
  sentAt: string;
  error: unknown;
};

/** The part of a `chat:message` text event that identifies an entry's echo. */
export type ChatOutboxEcho = { roomId: string; senderUserId: string; content: string; messageId: string; sentAt: string };

type Listener = () => void;

/** Entries live per QueryClient, so they outlive a room screen (a failed bubble is still there when the room reopens). */
export class ChatOutbox {
  private entries: readonly ChatOutboxEntry[] = [];
  private readonly listeners = new Set<Listener>();

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getSnapshot = (): readonly ChatOutboxEntry[] => this.entries;

  private commit(next: readonly ChatOutboxEntry[]): void {
    this.entries = next;
    for (const listener of this.listeners) listener();
  }

  private patch(clientId: string, change: Partial<ChatOutboxEntry>): void {
    this.commit(this.entries.map((entry) => (entry.clientId === clientId ? { ...entry, ...change } : entry)));
  }

  add(entry: ChatOutboxEntry): void {
    this.commit([...this.entries, entry]);
  }

  remove(clientIds: readonly string[]): void {
    if (clientIds.length === 0) return;
    this.commit(this.entries.filter((entry) => !clientIds.includes(entry.clientId)));
  }

  /** The POST response is the authority for its own entry, even when an echo already bound another id. */
  confirm(clientId: string, messageId: string, sentAt: string): void {
    this.patch(clientId, { status: 'sent', messageId, sentAt, error: null });
  }

  /** A send whose echo already arrived is committed on the server whatever the response said. */
  fail(clientId: string, error: unknown): void {
    const entry = this.entries.find((candidate) => candidate.clientId === clientId);
    if (entry?.status === 'sending') this.patch(clientId, { status: 'failed', error });
  }

  /** Moves a failed entry back to `sending` and returns it; null when it is no longer failed (a second click). */
  beginRetry(clientId: string, sentAt: string): ChatOutboxEntry | null {
    const entry = this.entries.find((candidate) => candidate.clientId === clientId);
    if (entry?.status !== 'failed') return null;
    const retrying = { ...entry, status: 'sending' as const, error: null, sentAt };
    this.commit(this.entries.map((candidate) => (candidate === entry ? retrying : candidate)));
    return retrying;
  }

  /** Forgets failure reasons that said nothing but "the room is blocked"; the room detail is the authority again. */
  clearErrors(predicate: (error: unknown) => boolean): void {
    if (!this.entries.some((entry) => entry.status === 'failed' && predicate(entry.error))) return;
    this.commit(this.entries.map((entry) => (entry.status === 'failed' && predicate(entry.error) ? { ...entry, error: null } : entry)));
  }

  /**
   * Binds a text echo to the oldest still-unanswered send with the same text from the same sender, so the
   * list never shows the bubble twice when the echo beats the POST response. False when no send matches.
   */
  claimEcho(echo: ChatOutboxEcho): boolean {
    const entry = this.entries.find((candidate) => candidate.status === 'sending'
      && candidate.roomId === echo.roomId
      && candidate.senderUserId === echo.senderUserId
      && candidate.content === echo.content);
    if (!entry) return false;
    this.patch(entry.clientId, { status: 'sent', messageId: echo.messageId, sentAt: echo.sentAt });
    return true;
  }
}

const outboxes = new WeakMap<QueryClient, ChatOutbox>();

export function chatOutboxFor(queryClient: QueryClient): ChatOutbox {
  let outbox = outboxes.get(queryClient);
  if (!outbox) {
    outbox = new ChatOutbox();
    outboxes.set(queryClient, outbox);
  }
  return outbox;
}
