'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { chatOutboxFor, type ChatOutboxEntry } from '@/lib/chat-outbox-store';
import { randomUuid } from '@/lib/uuid';
import { useV1SendChatMessage } from './use-v1-api';
import { useV1AuthMe } from './use-v1-app-shell';

/**
 * Text messages of one room that the viewer sent but the message list does not show yet: sending, failed, or
 * confirmed and waiting for the list. `serverMessageIds` is what the list already contains — an entry whose
 * server id is there is dropped, so the bubble is never drawn twice. Entries of another sender are never shown.
 */
export function useChatOutbox(roomId: string, serverMessageIds: ReadonlySet<string>) {
  const queryClient = useQueryClient();
  const outbox = chatOutboxFor(queryClient);
  const snapshot = useSyncExternalStore(outbox.subscribe, outbox.getSnapshot, outbox.getSnapshot);
  const { mutateAsync } = useV1SendChatMessage(roomId);
  // Read only: the app shell owns the fetch; this subscribes so an account switch re-filters the entries.
  const viewerId = useV1AuthMe({ enabled: false }).data?.user?.id ?? null;
  // Bumped each time the server accepts one of this screen's messages.
  const [confirmedCount, setConfirmedCount] = useState(0);

  const entries = useMemo(
    () => snapshot.filter((entry) => entry.roomId === roomId && entry.senderUserId === viewerId
      && !(entry.messageId && serverMessageIds.has(entry.messageId))),
    [snapshot, roomId, viewerId, serverMessageIds],
  );

  useEffect(() => {
    outbox.remove(snapshot
      .filter((entry) => entry.roomId === roomId && entry.messageId && serverMessageIds.has(entry.messageId))
      .map((entry) => entry.clientId));
  }, [outbox, snapshot, roomId, serverMessageIds]);

  const post = useCallback((entry: ChatOutboxEntry) => {
    mutateAsync({ content: entry.content, clientMessageId: entry.clientId }).then(
      (result) => {
        outbox.confirm(entry.clientId, result.messageId, result.sentAt);
        setConfirmedCount((count) => count + 1);
      },
      (error: unknown) => outbox.fail(entry.clientId, error),
    );
  }, [mutateAsync, outbox]);

  const send = useCallback((content: string) => {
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
  }, [outbox, post, roomId, viewerId]);

  const retry = useCallback((clientId: string) => {
    const entry = outbox.beginRetry(clientId, new Date().toISOString());
    if (entry) post(entry);
  }, [outbox, post]);

  const discard = useCallback((clientId: string) => outbox.remove([clientId]), [outbox]);
  const clearErrors = useCallback((predicate: (error: unknown) => boolean) => outbox.clearErrors(predicate), [outbox]);

  return { entries, send, retry, discard, confirmedCount, clearErrors };
}
