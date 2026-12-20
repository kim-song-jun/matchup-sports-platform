import { hasMemberAccessHint } from '@/hooks/use-member-access';
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient, Query } from '@tanstack/react-query';
import type { Socket } from 'socket.io-client';
import { getV1Socket } from '@/lib/v1-socket';
import { isChatRoomListKey, v1Keys } from '@/lib/query-keys';
import type { V1NotificationsPage } from '@/types/api';
import { isTransientFailure } from '@/lib/api-client';

type ChatMessageIdentity = { readonly roomId: string; readonly messageId: string };
const MAX_RECENT_CHAT_MESSAGES = 100;
// Query removal (including logout) releases identities; each cache entry keeps a bounded recent set.
const refreshedChatMessages = new WeakMap<QueryClient, WeakMap<object, Set<string>>>();

function chatMessageIdentity(payload: unknown): ChatMessageIdentity | null {
  if (typeof payload !== 'object' || payload === null
    || !('roomId' in payload) || typeof payload.roomId !== 'string'
    || !('messageId' in payload) || typeof payload.messageId !== 'string') return null;
  return { roomId: payload.roomId, messageId: payload.messageId };
}

export function invalidateV1ChatMessageQueries(
  queryClient: QueryClient,
  message: ChatMessageIdentity,
  scope: 'list' | 'room' | 'all' = 'all',
): void {
  const refreshedQueries = refreshedChatMessages.get(queryClient) ?? new WeakMap<object, Set<string>>();
  refreshedChatMessages.set(queryClient, refreshedQueries);
  const root = v1Keys.chatRooms();
  const refresh = new Set<object>();
  for (const query of queryClient.getQueryCache().findAll({ queryKey: root })) {
    const isList = query.queryKey.length === root.length
      || (query.queryKey.length === root.length + 2 && query.queryKey[root.length] === 'list'
        && typeof query.queryKey[root.length + 1] === 'object');
    const isRoom = query.queryKey[root.length] === message.roomId;
    if (!((scope !== 'room' && isList) || (scope !== 'list' && isRoom))) continue;
    const recent = refreshedQueries.get(query) ?? new Set<string>();
    // A failed read remains visible and retryable; an in-flight/successful read coalesces the POST/event.
    if (recent.has(message.messageId)
      && !(query.state.status === 'error' && query.state.fetchStatus === 'idle')) continue;
    recent.add(message.messageId);
    if (recent.size > MAX_RECENT_CHAT_MESSAGES) {
      const oldest = recent.values().next().value;
      if (oldest !== undefined) recent.delete(oldest);
    }
    refreshedQueries.set(query, recent);
    // TanStack otherwise joins a cold request whose snapshot can predate this committed message.
    if (query.state.data === undefined && query.state.fetchStatus === 'fetching') {
      void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
    }
    refresh.add(query);
  }
  // TanStack evaluates the predicate for invalidation and again for refetching; keep it pure.
  void queryClient.invalidateQueries({ queryKey: root, predicate: (query) => refresh.has(query) });
}

const RESYNC_DEBOUNCE_MS = 1000;

function isChatListQuery(query: Query): boolean {
  return isChatRoomListKey(query.queryKey);
}

function isChatMessagesQuery(query: Query): boolean {
  const root = v1Keys.chatRooms();
  return query.queryKey.length > root.length + 1 && query.queryKey[root.length + 1] === 'messages';
}

function isChatRoomQuery(query: Query): boolean {
  return query.queryKey.length === v1Keys.chatRooms().length + 1;
}

// Block changes must not leave the other side's messages readable, even while the refetch is slow or fails:
// message caches are reset (an open room falls back to its skeleton), the rest is dropped when unmounted
// and refetched in place otherwise.
function refreshChatAfterSafetyChange(queryClient: QueryClient): void {
  const root = v1Keys.chatRooms();
  void queryClient.cancelQueries({ queryKey: root }).then(() => {
    queryClient.removeQueries({ queryKey: root, type: 'inactive' });
    void queryClient.resetQueries({ queryKey: root, predicate: isChatMessagesQuery });
    void queryClient.invalidateQueries({ queryKey: root, predicate: (query) => !isChatMessagesQuery(query) });
  });
  void queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'chat', 'blocked-users'] });
}

type RetainedChatSync = { count: number; release: () => void };
const retainedChatSync = new WeakMap<QueryClient, WeakMap<Socket, RetainedChatSync>>();

/**
 * Registers the socket-level chat listeners (block changes, resync after reconnect / tab return) once per
 * socket and query client, however many hooks ask for them. The returned function releases one hold.
 */
function retainChatSync(queryClient: QueryClient, socket: Socket): () => void {
  const sockets = retainedChatSync.get(queryClient) ?? new WeakMap<Socket, RetainedChatSync>();
  retainedChatSync.set(queryClient, sockets);
  let entry = sockets.get(socket);
  if (!entry) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A reconnect storm or quick tab switching collapses into one refetch.
    let includeLists = false;
    const scheduleResync = (lists: boolean) => {
      includeLists ||= lists;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const withLists = includeLists;
        includeLists = false;
        void queryClient.invalidateQueries({
          queryKey: v1Keys.chatRooms(),
          predicate: (query) => {
            if (!(isChatMessagesQuery(query) || (withLists && (isChatListQuery(query) || isChatRoomQuery(query))))) return false;
            // Permanent 4xx reads (e.g. a 404 room) stay as they are; transient failures are retried on recovery.
            return !(query.state.status === 'error' && !isTransientFailure(query.state.error));
          },
        });
      }, RESYNC_DEBOUNCE_MS);
    };
    // Events emitted before the socket joined are never replayed, and elapsed time cannot prove a message did
    // not commit between a REST snapshot and the join, so every connect resyncs. In-app navigation finds the
    // socket already connected (one request per query); only a hard load into a room costs one extra resync.
    const onConnect = () => scheduleResync(true);
    // Lists and room details refetch on window focus; only messages need this visibility listener.
    const onVisibility = () => {
      if (document.visibilityState === 'visible') scheduleResync(false);
    };
    const onSafety = () => refreshChatAfterSafetyChange(queryClient);
    socket.on('connect', onConnect);
    socket.on('chat:safety-changed', onSafety);
    document.addEventListener('visibilitychange', onVisibility);
    entry = {
      count: 0,
      release: () => {
        clearTimeout(timer);
        socket.off('connect', onConnect);
        socket.off('chat:safety-changed', onSafety);
        document.removeEventListener('visibilitychange', onVisibility);
        sockets.delete(socket);
      },
    };
    sockets.set(socket, entry);
  }
  entry.count += 1;
  const held = entry;
  return () => {
    held.count -= 1;
    if (held.count === 0) held.release();
  };
}

// Rooms currently mounted on screen, per query client; the notification listener reads it.
const openChatRooms = new WeakMap<QueryClient, Map<string, number>>();

function registerOpenChatRoom(queryClient: QueryClient, roomId: string): () => void {
  const rooms = openChatRooms.get(queryClient) ?? new Map<string, number>();
  openChatRooms.set(queryClient, rooms);
  rooms.set(roomId, (rooms.get(roomId) ?? 0) + 1);
  return () => {
    const left = (rooms.get(roomId) ?? 1) - 1;
    if (left > 0) rooms.set(roomId, left);
    else rooms.delete(roomId);
  };
}

/** `notification:new` that the server emits for a chat message (`targetType: 'chat'`, `targetId`: the room). */
function chatNotificationRoomId(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null
    || !('targetType' in payload) || payload.targetType !== 'chat'
    || !('targetId' in payload) || typeof payload.targetId !== 'string') return null;
  return payload.targetId;
}

function isNotificationSummaryQuery(query: Query): boolean {
  const key = v1Keys.notificationUnreadSummary();
  return key.every((part, index) => query.queryKey[index] === part);
}

// A chat notification for the room being read adds exactly one unread row: the bell badge is bumped from cache
// and every other notification query is only marked stale, so the next screen that shows them refetches.
function absorbOpenRoomChatNotification(queryClient: QueryClient): void {
  queryClient.setQueryData<V1NotificationsPage>(v1Keys.notificationUnreadSummary(), (page) => page && {
    ...page,
    unreadCount: page.unreadCount + 1,
  });
  void queryClient.invalidateQueries({
    queryKey: v1Keys.notificationsRoot(),
    predicate: (query) => !isNotificationSummaryQuery(query),
    refetchType: 'none',
  });
}

export function useV1NotificationSocket(): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (hasMemberAccessHint()) return;
    const socket = getV1Socket();
    const handler = (payload: unknown) => {
      const roomId = chatNotificationRoomId(payload);
      if (roomId !== null && openChatRooms.get(queryClient)?.has(roomId) && document.visibilityState === 'visible') {
        absorbOpenRoomChatNotification(queryClient);
        return;
      }
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationUnreadSummary() });
    };
    socket.on('notification:new', handler);
    const releaseChatSync = retainChatSync(queryClient, socket);
    return () => {
      socket.off('notification:new', handler);
      releaseChatSync();
    };
  }, [queryClient]);
}

export function useV1ChatRoomSocket(roomId: string): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (hasMemberAccessHint()) return;
    const socket = getV1Socket();
    const handler = (payload: unknown) => {
      const message = chatMessageIdentity(payload);
      if (message?.roomId === roomId) invalidateV1ChatMessageQueries(queryClient, message, 'room');
    };
    socket.on('chat:message', handler);
    // The global bridge is absent when the session began after page load; the room must still react itself.
    const releaseChatSync = retainChatSync(queryClient, socket);
    const unregisterOpenRoom = registerOpenChatRoom(queryClient, roomId);
    return () => {
      socket.off('chat:message', handler);
      releaseChatSync();
      unregisterOpenRoom();
    };
  }, [queryClient, roomId]);
}

export function useV1ChatListSocket(enabled = true): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || hasMemberAccessHint()) return;
    const socket = getV1Socket();
    const handler = (payload: unknown) => {
      const message = chatMessageIdentity(payload);
      if (message) invalidateV1ChatMessageQueries(queryClient, message, 'list');
    };
    socket.on('chat:message', handler);
    const releaseChatSync = retainChatSync(queryClient, socket);
    return () => {
      socket.off('chat:message', handler);
      releaseChatSync();
    };
  }, [queryClient, enabled]);
}
