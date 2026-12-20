'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { chatOutboxFor, type ChatOutboxEntry } from '@/lib/chat-outbox-store';
import { randomUuid } from '@/lib/uuid';
import { useV1SendChatMessage } from './use-v1-api';
import { useV1AuthMe } from './use-v1-app-shell';

/**
 * What the fetched message list covers: its message ids, the client message ids of the viewer's own messages, and —
 * when older history exists beyond it — its oldest message. A message ordered before that one lives in history.
 */
export type ChatOutboxServerIds = {
  messageIds: ReadonlySet<string>;
  clientMessageIds: ReadonlySet<string>;
  /** The oldest loaded message when the server has older ones (`pageInfo.hasNext`); null when the list reaches the start. */
  historyBoundary: { sentAt: string; messageId: string } | null;
};

/** True when a server message sorts before the boundary in the server's (sentAt, id) order. */
function isBefore(message: { sentAt: string; messageId: string }, boundary: { sentAt: string; messageId: string }): boolean {
  const a = Date.parse(message.sentAt);
  const b = Date.parse(boundary.sentAt);
  return a !== b ? a < b : message.messageId < boundary.messageId;
}

/**
 * Text messages of one room that the viewer sent but the message list does not show yet: sending, failed, or
 * confirmed and waiting for the list. An entry the list already contains — by server id, or by its client id when
 * the response and the echo were both lost — is dropped, so the bubble is never drawn twice. Entries of another
 * sender are never shown.
 */
export function useChatOutbox(roomId: string, server: ChatOutboxServerIds) {
  const queryClient = useQueryClient();
  const outbox = chatOutboxFor(queryClient);
  const snapshot = useSyncExternalStore(outbox.subscribe, outbox.getSnapshot, outbox.getSnapshot);
  const { mutateAsync } = useV1SendChatMessage(roomId);
  // Read only: the app shell owns the fetch; this subscribes so an account switch re-filters the entries.
  const viewerId = useV1AuthMe({ enabled: false }).data?.user?.id ?? null;
  // Bumped each time the server accepts one of this screen's messages.
  const [confirmedCount, setConfirmedCount] = useState(0);

  // A confirmed entry older than the loaded page (a resend answered with an old message) belongs to history:
  // the list is the authority there, and it shows the message once older pages load.
  const listed = useCallback(
    (entry: ChatOutboxEntry) => (entry.messageId !== null && server.messageIds.has(entry.messageId))
      || (entry.senderUserId === viewerId && server.clientMessageIds.has(entry.clientId))
      || (entry.messageId !== null && server.historyBoundary !== null
        && isBefore({ sentAt: entry.sentAt, messageId: entry.messageId }, server.historyBoundary)),
    [server, viewerId],
  );

  const entries = useMemo(
    () => snapshot.filter((entry) => entry.roomId === roomId && entry.senderUserId === viewerId && !listed(entry)),
    [snapshot, roomId, viewerId, listed],
  );

  useEffect(() => {
    outbox.remove(snapshot.filter((entry) => entry.roomId === roomId && listed(entry)).map((entry) => entry.clientId));
  }, [outbox, snapshot, roomId, listed]);

  const post = useCallback((entry: ChatOutboxEntry) => {
    mutateAsync({ content: entry.content, clientMessageId: entry.clientId }).then(
      (result) => {
        // A resend can be answered with the stored message, hidden or deleted since: nothing is left to confirm,
        // and the list shows its placeholder, so the bubble goes without a "sent" signal.
        if (result.status !== 'sent') {
          outbox.remove([entry.clientId]);
          return;
        }
        outbox.confirm(entry.clientId, result.messageId, result.sentAt);
        setConfirmedCount((count) => count + 1);
      },
      (error: unknown) => outbox.fail(entry.clientId, error),
    );
  }, [mutateAsync, outbox]);

  /** False until the viewer is known; `send` then refuses, since an entry without a sender would vanish once the viewer loads. */
  const ready = viewerId !== null;

  /** Returns false, adding nothing, while the viewer is unknown. */
  const send = useCallback((content: string): boolean => {
    if (viewerId === null) return false;
    const entry: ChatOutboxEntry = {
      clientId: randomUuid(),
      roomId,
      senderUserId: viewerId,
      content,
      status: 'sending',
      messageId: null,
      sentAt: new Date().toISOString(),
      error: null,
    };
    outbox.add(entry);
    post(entry);
    return true;
  }, [outbox, post, roomId, viewerId]);

  const retry = useCallback((clientId: string) => {
    const entry = outbox.beginRetry(clientId, new Date().toISOString());
    if (entry) post(entry);
  }, [outbox, post]);

  const discard = useCallback((clientId: string) => outbox.remove([clientId]), [outbox]);
  const clearErrors = useCallback((predicate: (error: unknown) => boolean) => outbox.clearErrors(predicate), [outbox]);

  return { entries, ready, send, retry, discard, confirmedCount, clearErrors };
}
