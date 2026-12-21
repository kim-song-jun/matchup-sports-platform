'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { v1Patch, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import { isRoomListPages, listedRooms, mapListedRooms, recencyIndex, type ChatRoomListData } from '@/lib/chat-room-list-cache';
import type { V1ChatRoom, V1ChatRoomDetail, V1ChatRoomLeaveResult, V1ChatRoomList, V1ChatRoomMeUpdate } from '@/types/api';
import { isChatListKey, listRoomType, listSection } from './use-v1-realtime-socket';

/** The server stores a time, and a room is muted while that time is ahead: "off until further notice" is a time that never comes. */
export const CHAT_MUTE_INDEFINITE = '9999-12-31T23:59:59.999Z';

export function isChatRoomMuted(mutedUntil: string | null | undefined, now = Date.now()): boolean {
  if (!mutedUntil) return false;
  const until = Date.parse(mutedUntil);
  return Number.isFinite(until) && until > now;
}

function chatListQueries(queryClient: QueryClient) {
  return queryClient.getQueryCache().findAll({ queryKey: v1Keys.chatRooms(), predicate: (query) => isChatListKey(query.queryKey) });
}

/** A list read already on its way carries the switches as they were, so it must not land on an optimistic row. */
export function cancelChatListReads(queryClient: QueryClient): Promise<void> {
  return queryClient.cancelQueries({ queryKey: v1Keys.chatRooms(), predicate: (query) => isChatListKey(query.queryKey) });
}

/** Re-reads every list, including the ones a cancelled read left unrefreshed. */
export function invalidateChatLists(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms(), predicate: (query) => isChatListKey(query.queryKey) });
}

/** Keeps a list's `updatedAt`, so a list that was marked stale stays refetchable. */
function updateChatLists(queryClient: QueryClient, update: (items: V1ChatRoom[]) => V1ChatRoom[]): void {
  for (const query of chatListQueries(queryClient)) {
    queryClient.setQueryData<ChatRoomListData>(
      query.queryKey,
      (data) => data && mapListedRooms(data, update),
      { updatedAt: query.state.dataUpdatedAt },
    );
  }
}

/**
 * Takes a left room off every cached list. A room that leaves the "ended" group also lowers the group's size
 * (`endedCount`, carried by the active lists of its type), which a failed or slow re-read would leave stale.
 */
function removeRoomFromLists(queryClient: QueryClient, roomId: string): void {
  const inEnded = chatListQueries(queryClient)
    .filter((query) => listSection(query.queryKey) === 'ended')
    .map((query) => listedRooms(query.state.data).find((item) => item.roomId === roomId))
    .find((found) => found !== undefined);
  updateChatLists(queryClient, (items) => items.filter((room) => room.roomId !== roomId));
  if (!inEnded) return;
  for (const query of chatListQueries(queryClient)) {
    const type = listRoomType(query.queryKey);
    if (type !== undefined && type !== inEnded.roomType) continue;
    queryClient.setQueryData<V1ChatRoomList>(
      query.queryKey,
      (page) => page && (page.endedCount === undefined ? page : { ...page, endedCount: Math.max(0, page.endedCount - 1) }),
      { updatedAt: query.state.dataUpdatedAt },
    );
  }
}

type ChatRowSwitches = Pick<V1ChatRoom, 'pinned' | 'muted' | 'mutedUntil'>;

/**
 * Writes `patch` on one room's row in every cached list and returns the undo. The undo puts back only the fields it
 * wrote, as each list held them: a refresh or another switch that landed meanwhile keeps its own values.
 */
function patchChatRoomInLists(queryClient: QueryClient, roomId: string, patch: Partial<ChatRowSwitches>): () => void {
  const undo: Array<() => void> = [];
  for (const query of chatListQueries(queryClient)) {
    const row = listedRooms(queryClient.getQueryData(query.queryKey)).find((item) => item.roomId === roomId);
    if (!row) continue;
    const before = { pinned: row.pinned, muted: row.muted, mutedUntil: row.mutedUntil };
    const write = (fields: Partial<ChatRowSwitches>) => queryClient.setQueryData<ChatRoomListData>(
      query.queryKey,
      (data) => data && mapListedRooms(data, (rows) => rows.map((item) => (item.roomId === roomId ? { ...item, ...fields } : item))),
      { updatedAt: query.state.dataUpdatedAt },
    );
    write(patch);
    undo.push(() => write(Object.fromEntries(Object.keys(patch).map((key) => [key, before[key as keyof ChatRowSwitches]]))));
  }
  return () => undo.forEach((restore) => restore());
}

type ChatListQuery = ReturnType<typeof chatListQueries>[number];

/** Writes a list and returns its undo, which puts the old data back only while nothing else has written to the list since. */
function writeChatList(queryClient: QueryClient, query: ChatListQuery, next: ChatRoomListData): () => void {
  const before = query.state.data;
  queryClient.setQueryData(query.queryKey, next, { updatedAt: query.state.dataUpdatedAt });
  const written = queryClient.getQueryData(query.queryKey);
  return () => {
    if (queryClient.getQueryData(query.queryKey) === written) {
      queryClient.setQueryData(query.queryKey, before, { updatedAt: query.state.dataUpdatedAt });
    }
  };
}

/** The live page with `room` where its last message puts it (not at all when that is a later page), and the ended group one smaller. */
function takeRoomIn(page: V1ChatRoomList, room: V1ChatRoom): V1ChatRoomList {
  if (page.items.some((item) => item.roomId === room.roomId)) return page;
  const at = recencyIndex(page.items, room);
  const onLaterPage = at === page.items.length && page.pageInfo?.hasNext === true;
  return {
    ...page,
    items: onLaterPage ? page.items : [...page.items.slice(0, at), room, ...page.items.slice(at)],
    ...(page.endedCount === undefined ? {} : { endedCount: Math.max(0, page.endedCount - 1) }),
  };
}

/**
 * The server keeps a pinned room out of the "ended" group, so a room pinned from the group leaves it at once: the live
 * lists of its type take it in and their `endedCount` drops by one. Returns the undo.
 */
function moveEndedRoomToLiveLists(queryClient: QueryClient, roomId: string): () => void {
  const lists = chatListQueries(queryClient);
  const inEnded = lists
    .filter((query) => listSection(query.queryKey) === 'ended')
    .map((query) => listedRooms(query.state.data).find((item) => item.roomId === roomId))
    .find((found) => found !== undefined);
  if (!inEnded) return () => {};
  const room = { ...inEnded, pinned: true };
  const undo: Array<() => void> = [];
  for (const query of lists) {
    const data = queryClient.getQueryData<ChatRoomListData>(query.queryKey);
    if (!data) continue;
    const section = listSection(query.queryKey);
    const type = listRoomType(query.queryKey);
    if (section === 'ended') {
      if (listedRooms(data).some((item) => item.roomId === roomId)) {
        undo.push(writeChatList(queryClient, query, mapListedRooms(data, (rows) => rows.filter((item) => item.roomId !== roomId))));
      }
    } else if (section === 'active' && (type === undefined || type === room.roomType) && !isRoomListPages(data)) {
      undo.push(writeChatList(queryClient, query, takeRoomIn(data, room)));
    }
  }
  return () => undo.forEach((restore) => restore());
}

/**
 * A pin writes the switch on the room's row in every cached list and returns the undo; a room pinned from the "ended"
 * group also leaves it. An unpin has no mirror: whether the room goes back to the group depends on its match and quiet
 * time, which a row does not carry, so the re-read after the server's answer settles it.
 */
export function setChatRoomPinnedInLists(queryClient: QueryClient, roomId: string, pinned: boolean): () => void {
  const undoSwitch = patchChatRoomInLists(queryClient, roomId, { pinned });
  const undoMove = pinned ? moveEndedRoomToLiveLists(queryClient, roomId) : () => {};
  return () => {
    undoMove();
    undoSwitch();
  };
}

/** A detail whose last read failed (access lost) is left alone: writing to it would make a blocked room look open. */
function setDetailMutedUntil(queryClient: QueryClient, roomId: string, mutedUntil: string | null): void {
  if (queryClient.getQueryState(v1Keys.chatRoom(roomId))?.status !== 'success') return;
  queryClient.setQueryData<V1ChatRoomDetail>(v1Keys.chatRoom(roomId), (detail) => detail && { ...detail, me: { ...detail.me, mutedUntil } });
}

/**
 * Per-room notification switch. The detail and every list row flip at once and go back if the server refuses; the
 * lists then take the server's answer. A muted room still counts unread messages, so nothing else about the room changes.
 */
export function useV1SetChatRoomMuted() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, muted }: { roomId: string; muted: boolean }) =>
      v1Patch<V1ChatRoomMeUpdate>(`/chat/rooms/${roomId}/me`, { mutedUntil: muted ? CHAT_MUTE_INDEFINITE : null }),
    onMutate: async ({ roomId, muted }) => {
      // An older read of the room must not land on top of the switch.
      await Promise.all([cancelChatListReads(queryClient), queryClient.cancelQueries({ queryKey: v1Keys.chatRoom(roomId), exact: true })]);
      const previous = queryClient.getQueryData<V1ChatRoomDetail>(v1Keys.chatRoom(roomId))?.me.mutedUntil;
      const mutedUntil = muted ? CHAT_MUTE_INDEFINITE : null;
      setDetailMutedUntil(queryClient, roomId, mutedUntil);
      return { previous, undoLists: patchChatRoomInLists(queryClient, roomId, { muted, mutedUntil }) };
    },
    onError: (_error, { roomId }, context) => {
      if (context?.previous !== undefined) setDetailMutedUntil(queryClient, roomId, context.previous);
      context?.undoLists();
      void invalidateChatLists(queryClient);
    },
    onSuccess: (updated, { roomId }) => {
      setDetailMutedUntil(queryClient, roomId, updated.mutedUntil);
      updateChatLists(queryClient, (items) => items.map((room) => (
        room.roomId === roomId ? { ...room, mutedUntil: updated.mutedUntil, muted: isChatRoomMuted(updated.mutedUntil) } : room
      )));
      void invalidateChatLists(queryClient);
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
      removeRoomFromLists(queryClient, roomId);
      void invalidateChatLists(queryClient);
      // Leaving reads the room's chat notifications.
      void queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
    },
  });
}
