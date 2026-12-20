'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { chatOutboxFor, type ChatOutboxEntry } from '@/lib/chat-outbox-store';
import { v1Keys } from '@/lib/query-keys';
import { randomUuid } from '@/lib/uuid';
import type { V1AuthMe } from '@/types/api';
import { useV1SendChatMessage } from './use-v1-api';

/**
 * Text messages of one room that the viewer sent but the message list does not show yet: sending, failed, or
 * confirmed and waiting for the list. `serverMessageIds` is what the list already contains — an entry whose
 * server id is there is dropped, so the bubble is never drawn twice.
 */
export function useChatOutbox(roomId: string, serverMessageIds: ReadonlySet<string>) {
  const queryClient = useQueryClient();
  const outbox = chatOutboxFor(queryClient);
  const snapshot = useSyncExternalStore(outbox.subscribe, outbox.getSnapshot, outbox.getSnapshot);
  const { mutateAsync } = useV1SendChatMessage(roomId);
  // Bumped each time the server accepts one of this screen's messages.
  const [confirmedCount, setConfirmedCount] = useState(0);

  const entries = useMemo(
    () => snapshot.filter((entry) => entry.roomId === roomId && !(entry.messageId && serverMessageIds.has(entry.messageId))),
    [snapshot, roomId, serverMessageIds],
  );

  useEffect(() => {
    outbox.remove(snapshot
      .filter((entry) => entry.roomId === roomId && entry.messageId && serverMessageIds.has(entry.messageId))
      .map((entry) => entry.clientId));
  }, [outbox, snapshot, roomId, serverMessageIds]);

  const post = useCallback((entry: ChatOutboxEntry) => {
    mutateAsync({ content: entry.content }).then(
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
      senderUserId: queryClient.getQueryData<V1AuthMe>(v1Keys.authMe())?.user?.id ?? null,
      content,
      status: 'sending',
      messageId: null,
      sentAt: new Date().toISOString(),
      error: null,
    };
    outbox.add(entry);
    post(entry);
  }, [outbox, post, queryClient, roomId]);

  const retry = useCallback((clientId: string) => {
    const entry = outbox.beginRetry(clientId, new Date().toISOString());
    if (entry) post(entry);
  }, [outbox, post]);

  const discard = useCallback((clientId: string) => outbox.remove([clientId]), [outbox]);
  const clearErrors = useCallback((predicate: (error: unknown) => boolean) => outbox.clearErrors(predicate), [outbox]);

  return { entries, send, retry, discard, confirmedCount, clearErrors };
}
