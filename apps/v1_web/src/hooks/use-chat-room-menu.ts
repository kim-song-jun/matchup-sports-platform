'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { v1Patch, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { CursorPage, V1ChatRoom, V1ChatRoomDetail, V1ChatRoomLeaveResult, V1ChatRoomMeUpdate } from '@/types/api';
import { isChatListKey } from './use-v1-realtime-socket';

/** The server stores a time, and a room is muted while that time is ahead: "off until further notice" is a time that never comes. */
export const CHAT_MUTE_INDEFINITE = '9999-12-31T23:59:59.999Z';

export function isChatRoomMuted(mutedUntil: string | null | undefined, now = Date.now()): boolean {
  if (!mutedUntil) return false;
  const until = Date.parse(mutedUntil);
  return Number.isFinite(until) && until > now;
}

/** Keeps a list's `updatedAt`, so a list that was marked stale stays refetchable. */
function updateChatLists(queryClient: QueryClient, update: (items: V1ChatRoom[]) => V1ChatRoom[]): void {
  const lists = queryClient.getQueryCache().findAll({ queryKey: v1Keys.chatRooms(), predicate: (query) => isChatListKey(query.queryKey) });
  for (const query of lists) {
    queryClient.setQueryData<CursorPage<V1ChatRoom>>(
      query.queryKey,
      (page) => page && { ...page, items: update(page.items) },
      { updatedAt: query.state.dataUpdatedAt },
    );
  }
}

/** A detail whose last read failed (access lost) is left alone: writing to it would make a blocked room look open. */
function setDetailMutedUntil(queryClient: QueryClient, roomId: string, mutedUntil: string | null): void {
  if (queryClient.getQueryState(v1Keys.chatRoom(roomId))?.status !== 'success') return;
  queryClient.setQueryData<V1ChatRoomDetail>(v1Keys.chatRoom(roomId), (detail) => detail && { ...detail, me: { ...detail.me, mutedUntil } });
}

/**
 * Per-room notification switch. The detail flips at once and goes back if the server refuses; the lists take the server's
 * answer. A muted room still counts unread messages, so nothing else about the room changes.
 */
export function useV1SetChatRoomMuted() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, muted }: { roomId: string; muted: boolean }) =>
      v1Patch<V1ChatRoomMeUpdate>(`/chat/rooms/${roomId}/me`, { mutedUntil: muted ? CHAT_MUTE_INDEFINITE : null }),
    onMutate: async ({ roomId, muted }) => {
      // An older read of the room must not land on top of the switch.
      await queryClient.cancelQueries({ queryKey: v1Keys.chatRoom(roomId), exact: true });
      const previous = queryClient.getQueryData<V1ChatRoomDetail>(v1Keys.chatRoom(roomId))?.me.mutedUntil;
      setDetailMutedUntil(queryClient, roomId, muted ? CHAT_MUTE_INDEFINITE : null);
      return { previous };
    },
    onError: (_error, { roomId }, context) => {
      if (context?.previous !== undefined) setDetailMutedUntil(queryClient, roomId, context.previous);
    },
    onSuccess: (updated, { roomId }) => {
      setDetailMutedUntil(queryClient, roomId, updated.mutedUntil);
      updateChatLists(queryClient, (items) => items.map((room) => (
        room.roomId === roomId ? { ...room, mutedUntil: updated.mutedUntil, muted: isChatRoomMuted(updated.mutedUntil) } : room
      )));
    },
  });
}

/**
 * Leaves a room. The room goes off every cached list at once, so going back never shows it again. The room's own
 * detail and messages are not refetched: the server answers 403 for them from here on.
 */
export function useV1LeaveChatRoom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (roomId: string) => v1Post<V1ChatRoomLeaveResult>(`/chat/rooms/${roomId}/leave`, {}),
    onSuccess: (_result, roomId) => {
      updateChatLists(queryClient, (items) => items.filter((room) => room.roomId !== roomId));
      void queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms(), predicate: (query) => isChatListKey(query.queryKey) });
      // Leaving reads the room's chat notifications.
      void queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
    },
  });
}
