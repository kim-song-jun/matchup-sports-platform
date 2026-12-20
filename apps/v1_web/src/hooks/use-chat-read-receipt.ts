'use client';

import { useEffect, useRef } from 'react';
import { useV1UpdateMyChatRoom } from './use-v1-api';

export const READ_RECEIPT_DEBOUNCE_MS = 600;
/** 대화가 끊기지 않는 방도 이 시간 안에는 보고한다 — 보낸 사람이 읽음 표시를 볼 수 있게. */
export const READ_RECEIPT_MAX_WAIT_MS = 3000;

/**
 * 보고 있는 채팅방의 "여기까지 읽음"을 서버에 알린다. 메시지가 연달아 들어오면 PATCH 한 번으로 합치고,
 * 탭이 가려지거나 방이 닫히면 가장 새 id 를 바로 보낸다.
 */
export function useChatReadReceipt(roomId: string, lastMessageId: string | null): void {
  const { mutate } = useV1UpdateMyChatRoom(roomId);
  const mutateRef = useRef(mutate);
  mutateRef.current = mutate;
  const pending = useRef<{ messageId: string; since: number } | null>(null);
  const sent = useRef<string | null>(null);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flushRef = useRef<() => void>(() => {});

  flushRef.current = () => {
    clearTimeout(timer.current);
    const next = pending.current;
    // PATCH 는 한 번에 하나만 — 더 새 id 는 진행 중인 요청이 끝난 뒤 보내 응답 순서가 뒤집히지 않게 한다.
    if (!next || inFlight.current) return;
    pending.current = null;
    sent.current = next.messageId;
    inFlight.current = true;
    mutateRef.current(
      { lastReadMessageId: next.messageId, automatic: true },
      {
        onSettled: () => {
          inFlight.current = false;
          flushRef.current();
        },
      },
    );
  };

  useEffect(() => {
    if (!lastMessageId || lastMessageId === sent.current) return;
    const since = pending.current?.since ?? Date.now();
    pending.current = { messageId: lastMessageId, since };
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => flushRef.current(),
      Math.min(READ_RECEIPT_DEBOUNCE_MS, Math.max(0, since + READ_RECEIPT_MAX_WAIT_MS - Date.now())),
    );
  }, [lastMessageId]);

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
