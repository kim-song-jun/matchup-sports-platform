'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { reportClientError } from '@/lib/client-error-reporter';
import { extractErrorMessage } from '@/lib/error-message';
import { useV1UpdateMyChatRoom } from './use-v1-api';

export const READ_RECEIPT_DEBOUNCE_MS = 600;
/** 대화가 끊기지 않는 방도 이 시간 안에는 보고한다 — 보낸 사람이 읽음 표시를 볼 수 있게. */
export const READ_RECEIPT_MAX_WAIT_MS = 3000;

function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}
const isDocumentShown = () => document.visibilityState !== 'hidden';
// There is no document on the server.
const isShownOnServer = () => true;

/**
 * 보고 있는 채팅방의 "여기까지 읽음"을 서버에 알린다. 메시지가 연달아 들어오면 PATCH 한 번으로 합치고,
 * 탭이 가려지거나 방이 닫히면 가장 새 id 를 바로 보낸다.
 */
export function useChatReadReceipt(roomId: string, lastMessageId: string | null): void {
  const { mutateAsync } = useV1UpdateMyChatRoom();
  const mutateRef = useRef(mutateAsync);
  mutateRef.current = mutateAsync;
  // Queued per room: when the same slot switches rooms, the previous room's id still goes to that room.
  const pending = useRef(new Map<string, { messageId: string; since: number }>());
  const sent = useRef<string | null>(null);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flushRef = useRef<() => void>(() => {});
  const shown = useSyncExternalStore(subscribeVisibility, isDocumentShown, isShownOnServer);

  flushRef.current = () => {
    clearTimeout(timer.current);
    // PATCH 는 한 번에 하나만 — 더 새 id 는 진행 중인 요청이 끝난 뒤 보내 응답 순서가 뒤집히지 않게 한다.
    if (inFlight.current) return;
    const first = pending.current.entries().next();
    if (first.done) return;
    const [queuedRoomId, next] = first.value;
    pending.current.delete(queuedRoomId);
    sent.current = next.messageId;
    inFlight.current = true;
    // 방을 나간 뒤에는 mutate 의 호출별 콜백이 불리지 않는다 — Promise 로 이어 대기 중인 id 를 마저 보낸다.
    mutateRef.current({ roomId: queuedRoomId, lastReadMessageId: next.messageId, automatic: true })
      .catch((error: unknown) => reportClientError({
        message: extractErrorMessage(error, '읽음 처리를 보내지 못했어요.'),
        level: 'warn',
        context: { flow: 'chat-read-receipt' },
      }))
      .finally(() => {
        inFlight.current = false;
        flushRef.current();
      });
  };

  useEffect(() => {
    // A message that arrives while hidden has not been seen: it is queued when the document shows again.
    // The document is read too, because hydration renders with the server snapshot.
    if (!shown || !isDocumentShown() || !lastMessageId || lastMessageId === sent.current) return;
    const since = pending.current.get(roomId)?.since ?? Date.now();
    pending.current.set(roomId, { messageId: lastMessageId, since });
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => flushRef.current(),
      Math.min(READ_RECEIPT_DEBOUNCE_MS, Math.max(0, since + READ_RECEIPT_MAX_WAIT_MS - Date.now())),
    );
  }, [roomId, lastMessageId, shown]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushRef.current();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      flushRef.current();
    };
  }, [roomId]);
}
