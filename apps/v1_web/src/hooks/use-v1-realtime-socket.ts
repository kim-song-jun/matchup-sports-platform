import { hasMemberAccessHint } from '@/hooks/use-member-access';
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient, Query } from '@tanstack/react-query';
import { getV1Socket, type V1Socket } from '@/lib/v1-socket';
import { v1Keys } from '@/lib/query-keys';
import { isTransientFailure, v1Get } from '@/lib/api-client';
import { chatOutboxFor } from '@/lib/chat-outbox-store';
import { isNextPageCursor, listedRooms, mapFirstListPage, mapListedRooms, putRoomFirst, type ChatRoomListData } from '@/lib/chat-room-list-cache';
import { insertIntoNewestChatPage, isChatMessagePages, rereadChatPages, type ChatMessagePage, type ChatMessagePages } from '@/lib/chat-message-pages';
import { canChatCatchUp, recordChatFullRead, requestChatCatchUp } from '@/lib/chat-catch-up';
import type { V1AuthMe, V1ChatFile, V1ChatMessage, V1ChatRoom, V1ChatShareCard, V1NotificationsPage } from '@/types/api';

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

/** A `chat:message` payload (ChatService.sendMessage) complete enough to render without a refetch. */
type ChatMessageEvent = ChatMessageIdentity & {
  senderUserId: string;
  sender: V1ChatMessage['sender'];
  /** Names the sender's own request (`X-Client-Message-Id`); null for a request that sent none. */
  clientMessageId: string | null;
  messageType: 'text' | 'image' | 'share' | 'file';
  content: string;
  imageUrl: string | null;
  shareCard: V1ChatShareCard | null;
  file: V1ChatFile | null;
  status: string;
  sentAt: string;
};

const RENDERABLE_MESSAGE_TYPES: ReadonlySet<string> = new Set(['text', 'image', 'share', 'file']);

function isObjectOrNull(value: unknown): value is object | null {
  return value === null || typeof value === 'object';
}

function isChatSender(value: unknown): value is V1ChatMessage['sender'] {
  return typeof value === 'object' && value !== null
    && 'userId' in value && typeof value.userId === 'string'
    && 'displayName' in value && typeof value.displayName === 'string'
    && 'profileImageUrl' in value && (value.profileImageUrl === null || typeof value.profileImageUrl === 'string');
}

/**
 * The room-level snapshot of a share card has `live`/`viewer` null — the overlaid card is per viewer, so it must be read.
 * A `text` message carries one too when its pasted address became a card.
 */
function lacksLiveOverlay(event: ChatMessageEvent): boolean {
  const card = event.shareCard;
  return card !== null && !('live' in card && typeof card.live === 'object' && card.live !== null);
}

// System lines and partial payloads return null: they change participants/contact state or lack rendered fields.
function chatMessageEvent(payload: unknown): ChatMessageEvent | null {
  const identity = chatMessageIdentity(payload);
  if (!identity || typeof payload !== 'object' || payload === null) return null;
  const field = (key: string): unknown => (key in payload ? Reflect.get(payload, key) : undefined);
  const senderUserId = field('senderUserId');
  const sender = field('sender');
  const clientMessageId = field('clientMessageId');
  const messageType = field('messageType');
  const content = field('content');
  const imageUrl = field('imageUrl');
  const shareCard = field('shareCard');
  const file = field('file');
  const status = field('status');
  const sentAt = field('sentAt');
  if (typeof senderUserId !== 'string' || !isChatSender(sender) || sender.userId !== senderUserId
    || typeof messageType !== 'string' || !RENDERABLE_MESSAGE_TYPES.has(messageType)
    || typeof content !== 'string' || typeof status !== 'string'
    || typeof sentAt !== 'string' || Number.isNaN(Date.parse(sentAt))
    || !(imageUrl === null || typeof imageUrl === 'string') || !isObjectOrNull(shareCard) || !isObjectOrNull(file)) return null;
  if ((messageType === 'image' && !imageUrl) || (messageType === 'share' && !shareCard) || (messageType === 'file' && !file)) return null;
  return {
    ...identity,
    senderUserId,
    sender,
    clientMessageId: typeof clientMessageId === 'string' ? clientMessageId : null,
    messageType: messageType as ChatMessageEvent['messageType'],
    content,
    imageUrl,
    shareCard: shareCard as V1ChatShareCard | null,
    file: file as V1ChatFile | null,
    status,
    sentAt,
  };
}

/**
 * Refetches the selected chat queries for one message. The same message identity is refetched at most once per
 * query (the POST response and the socket echo coalesce); a failed read stays retryable.
 */
function refreshChatQueriesForMessage(
  queryClient: QueryClient,
  message: ChatMessageIdentity,
  select: (query: Query) => boolean,
): void {
  const refreshedQueries = refreshedChatMessages.get(queryClient) ?? new WeakMap<object, Set<string>>();
  refreshedChatMessages.set(queryClient, refreshedQueries);
  const root = v1Keys.chatRooms();
  const refresh = new Set<object>();
  for (const query of queryClient.getQueryCache().findAll({ queryKey: root })) {
    if (!select(query)) continue;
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
    // TanStack otherwise joins a cold request whose snapshot can predate this committed message. A query that is off
    // screen is only marked stale below, and a read still on its way would clear that mark when it lands.
    if (query.state.fetchStatus === 'fetching' && (query.state.data === undefined || !query.isActive())) {
      void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
    }
    refresh.add(query);
  }
  // TanStack evaluates the predicate for invalidation and again for refetching; keep it pure.
  void queryClient.invalidateQueries({ queryKey: root, predicate: (query) => refresh.has(query) });
}

/** A room list query: the unfiltered list or `list` + filters (room details and message pages are excluded). */
export function isChatListKey(queryKey: readonly unknown[]): boolean {
  const root = v1Keys.chatRooms();
  return queryKey.length === root.length
    || (queryKey.length === root.length + 2 && queryKey[root.length] === 'list' && typeof queryKey[root.length + 1] === 'object');
}

/** The section a room-list read asked for; a message starts a new quiet period, so it can only take a room out of `ended`. */
export function listSection(queryKey: readonly unknown[]): unknown {
  const filters = queryKey[v1Keys.chatRooms().length + 1];
  return typeof filters === 'object' && filters !== null && 'section' in filters ? filters.section : undefined;
}

export function listRoomType(queryKey: readonly unknown[]): unknown {
  const filters = queryKey[v1Keys.chatRooms().length + 1];
  return typeof filters === 'object' && filters !== null && 'roomType' in filters ? filters.roomType : undefined;
}

/** Refetches the room's message pages for one message, plus the room lists and the room detail when asked for. */
export function invalidateV1ChatMessageQueries(
  queryClient: QueryClient,
  message: ChatMessageIdentity,
  include: { lists: boolean; detail: boolean },
): void {
  const root = v1Keys.chatRooms();
  refreshChatQueriesForMessage(queryClient, message, (query) => {
    if (isChatListKey(query.queryKey)) return include.lists;
    return query.queryKey[root.length] === message.roomId && (include.detail || isChatMessagesQuery(query));
  });
}

/**
 * A settled, non-refetching cache entry: a write now cannot be overwritten by an older in-flight response. One marked for
 * a re-read (off screen, so it has not run yet) is not settled: a write clears the mark, and what it stood for is lost.
 */
function hasSettledData(query: Query): boolean {
  return query.state.status === 'success' && query.state.fetchStatus === 'idle' && query.state.data !== undefined && !query.state.isInvalidated;
}

/**
 * Puts a message from another participant into the open room's newest page instead of refetching it.
 * Returns false when the cache cannot represent it exactly — the caller then refetches the room as before.
 */
function applyChatMessageToRoomCache(queryClient: QueryClient, event: ChatMessageEvent): boolean {
  // Own messages need the server's read count, and without a known viewer nothing tells own from other.
  const viewerId = queryClient.getQueryData<V1AuthMe>(v1Keys.authMe())?.user?.id;
  if (!viewerId || event.senderUserId === viewerId) return false;
  // The room's messages carry the card as this viewer sees it; the list preview needs only id, text and time.
  if (lacksLiveOverlay(event)) return false;
  const queries = queryClient.getQueryCache().findAll({ queryKey: v1Keys.chatMessages(event.roomId) });
  if (queries.length === 0) return false;

  const message: V1ChatMessage = {
    messageId: event.messageId,
    sender: event.sender,
    messageType: event.messageType,
    systemEventType: null,
    content: event.content,
    imageUrl: event.messageType === 'image' ? event.imageUrl : null,
    shareCard: event.shareCard,
    file: event.messageType === 'file' ? event.file : null,
    status: event.status,
    sentAt: event.sentAt,
    mine: false,
    unreadCount: 0,
  };
  // Every query must take it, or none: an unsettled read is refetched instead of being overwritten later.
  const updates: Array<{ query: Query; data: ChatMessagePages; inserted: boolean }> = [];
  for (const query of queries) {
    const data = query.state.data;
    if (!hasSettledData(query) || !isChatMessagePages(data)) return false;
    const update = insertIntoNewestChatPage(data, message);
    if (!update) return false;
    updates.push({ query, ...update });
  }
  for (const update of updates) {
    if (update.inserted) queryClient.setQueryData<ChatMessagePages>(update.query.queryKey, update.data);
  }
  // A reply moves other readers' read pointers; read counts on my messages only come from the server.
  const outstandingReceipts = updates.some((update) => update.inserted
    && update.data.pages.some((page) => page.items.some((item) => item.mine && (item.unreadCount ?? 0) > 0)));
  if (outstandingReceipts) {
    refreshChatQueriesForMessage(queryClient, event, (query) => queries.includes(query));
  }
  return true;
}

// The paths whose token the server masks in a room-list preview (`maskUrlSecrets`: invite page and link API, calendar feed).
// The socket body carries them in full, so such a message takes the server's preview from a list read instead.
const URL_SECRET_PATH = /(?:\/|%2F|%252F)invite(?:\/|%2F|%252F)|\/team-invite-links\/|\/calendar\/feed\//i;
function hasUrlSecret(content: string): boolean {
  return URL_SECRET_PATH.test(content);
}

function listStatus(queryKey: readonly unknown[]): unknown {
  const filters = queryKey[v1Keys.chatRooms().length + 1];
  return typeof filters === 'object' && filters !== null && 'status' in filters ? filters.status : undefined;
}

/**
 * Updates each cached room list's preview, unread count and order for a new message. Lists that cannot be
 * updated exactly (room not on the page, unsettled read, unknown viewer, partial payload) are refetched.
 */
function applyChatMessageToListCaches(queryClient: QueryClient, identity: ChatMessageIdentity, event: ChatMessageEvent | null): void {
  const viewerId = queryClient.getQueryData<V1AuthMe>(v1Keys.authMe())?.user?.id;
  const fallback = new Set<Query>();
  const lists = queryClient.getQueryCache().findAll({ queryKey: v1Keys.chatRooms() }).filter((query) => isChatListKey(query.queryKey));
  const roomIn = (query: Query) => listedRooms(query.state.data).find((item) => item.roomId === identity.roomId);
  // The row as the expanded "ended" group holds it: it moves to the matching active lists below without waiting for a read.
  const leaving = lists.filter((query) => listSection(query.queryKey) === 'ended').map(roomIn).find((found) => found !== undefined);
  // What the other cached lists tell about this room, for lists that do not hold it.
  const knownType = lists.map(roomIn).find((found) => found !== undefined)?.roomType;
  const knownOpen = lists.some((query) => listStatus(query.queryKey) !== 'archived' && roomIn(query) !== undefined);
  for (const query of lists) {
    const room = roomIn(query);
    if (listSection(query.queryKey) === 'ended') {
      if (!room) continue;
      if (hasSettledData(query)) {
        if (isNextPageCursor(query.state.data, identity.roomId)) fallback.add(query);
        queryClient.setQueryData<ChatRoomListData>(
          query.queryKey,
          (data) => data && mapListedRooms(data, (rows) => rows.filter((item) => item.roomId !== identity.roomId)),
          { updatedAt: query.state.dataUpdatedAt },
        );
      } else {
        fallback.add(query);
      }
      continue;
    }
    const listType = listRoomType(query.queryKey);
    // A list filtered to another room type never holds this room. Nor does the archived list after a user message,
    // which only an open room accepts; a system line (no event) can be what closed the room.
    if (!room && ((listType !== undefined && knownType !== undefined && listType !== knownType)
      || (event !== null && knownOpen && listStatus(query.queryKey) === 'archived'))) continue;
    if (leaving && !room && event && viewerId && hasSettledData(query)
      && (listType === undefined || listType === leaving.roomType)
      && !(event.messageType === 'text' && hasUrlSecret(event.content))) {
      const arriving: V1ChatRoom = {
        ...leaving,
        lastMessageAt: event.sentAt,
        lastMessage: { messageId: event.messageId, contentPreview: event.content.slice(0, 80), sentAt: event.sentAt },
        unreadCount: leaving.unreadCount + (event.senderUserId === viewerId ? 0 : 1),
      };
      queryClient.setQueryData<ChatRoomListData>(query.queryKey, (data) => data && mapFirstListPage(data, (page) => ({
        ...page,
        items: [arriving, ...page.items],
        ...(page.endedCount === undefined ? {} : { endedCount: Math.max(0, page.endedCount - 1) }),
      })), { updatedAt: query.state.dataUpdatedAt });
    }
    const previous = room?.lastMessage;
    if (!event || !viewerId || !hasSettledData(query) || !room || (event.messageType === 'text' && hasUrlSecret(event.content))
      || (previous && previous.messageId !== event.messageId && Date.parse(previous.sentAt) > Date.parse(event.sentAt))) {
      fallback.add(query);
      continue;
    }
    if (previous?.messageId === event.messageId) continue;
    // The next page would start again from the top once its cursor room is there; a re-read gives a new cursor.
    if (isNextPageCursor(query.state.data, identity.roomId)) fallback.add(query);
    const updated: V1ChatRoom = {
      ...room,
      // Same preview as ChatService.toRoomListItem.
      lastMessageAt: event.sentAt,
      lastMessage: { messageId: event.messageId, contentPreview: event.content.slice(0, 80), sentAt: event.sentAt },
      unreadCount: room.unreadCount + (event.senderUserId === viewerId ? 0 : 1),
    };
    // The list is ordered by last message time, so the room that just received one comes first.
    queryClient.setQueryData<ChatRoomListData>(query.queryKey, (data) => data && putRoomFirst(data, updated));
  }
  if (fallback.size > 0) refreshChatQueriesForMessage(queryClient, identity, (query) => fallback.has(query));
}

const RESYNC_DEBOUNCE_MS = 1000;

function isChatMessagesQuery(query: Query): boolean {
  const root = v1Keys.chatRooms();
  return query.queryKey.length > root.length + 1 && query.queryKey[root.length + 1] === 'messages';
}

// Block changes must not leave the other side's messages readable, even while the refetch is slow or fails:
// message caches are reset (an open room falls back to its skeleton), the rest is dropped when unmounted
// and refetched in place otherwise.
export function refreshChatAfterSafetyChange(queryClient: QueryClient): void {
  const root = v1Keys.chatRooms();
  void queryClient.cancelQueries({ queryKey: root }).then(() => {
    queryClient.removeQueries({ queryKey: root, type: 'inactive' });
    void queryClient.resetQueries({ queryKey: root, predicate: isChatMessagesQuery });
    void queryClient.invalidateQueries({ queryKey: root, predicate: (query) => !isChatMessagesQuery(query) });
  });
  void queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'chat', 'blocked-users'] });
}

/**
 * Starts replacing an open room's pages with a server-only re-read (`rereadChatPages`); false when the key does not name
 * a room and page size. The pages are replaced at once, and only when the re-read succeeded and nothing changed them
 * meanwhile (a live message, older history); otherwise (also when too many new messages stand in the way) the room is
 * refetched as usual and the window stays closed.
 */
const rereading = new WeakMap<Query, { triggeredAgain: boolean }>();

function rereadChatRoom(queryClient: QueryClient, query: Query): boolean {
  const running = rereading.get(query);
  if (running) {
    // Its newest read may predate this trigger: catch up once it settles.
    running.triggeredAgain = true;
    return true;
  }
  const roomId = query.queryKey[v1Keys.chatRooms().length];
  const settings = query.queryKey.at(-1);
  const before = query.state.data;
  if (typeof roomId !== 'string' || typeof settings !== 'object' || settings === null || !('limit' in settings)
    || typeof settings.limit !== 'number' || !isChatMessagePages(before)) return false;
  const limit = settings.limit;
  const startedAt = Date.now();
  const path = `/chat/rooms/${roomId}/messages`;
  const state = { triggeredAgain: false };
  rereading.set(query, state);
  void rereadChatPages(before, (params) => v1Get<ChatMessagePage>(path, params), limit).then(
    (pages) => {
      if (queryClient.getQueryCache().get(query.queryHash) !== query) return;
      if (pages === 'safety-changed') {
        refreshChatAfterSafetyChange(queryClient);
      } else if (pages && query.state.data === before && query.state.fetchStatus === 'idle') {
        queryClient.setQueryData<ChatMessagePages>(query.queryKey, pages);
        recordChatFullRead(query, startedAt);
        if (state.triggeredAgain) {
          requestChatCatchUp(query);
          void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
        }
      } else {
        void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
      }
    },
    // The usual refetch, also the follow-up of a trigger that arrived meanwhile, reports a failure that persists.
    () => { void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true }); },
  ).finally(() => rereading.delete(query));
  return true;
}

type RetainedChatSync = { count: number; release: () => void };
const retainedChatSync = new WeakMap<QueryClient, WeakMap<V1Socket, RetainedChatSync>>();

/**
 * Registers the socket-level chat listeners (block changes, resync after reconnect / tab return) once per
 * socket and query client, however many hooks ask for them. The returned function releases one hold.
 */
function retainChatSync(queryClient: QueryClient, socket: V1Socket): () => void {
  const sockets = retainedChatSync.get(queryClient) ?? new WeakMap<V1Socket, RetainedChatSync>();
  retainedChatSync.set(queryClient, sockets);
  let entry = sockets.get(socket);
  if (!entry) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A reconnect storm or quick tab switching collapses into one refetch. Each reason keeps its own targets.
    const connected = new Set<Query>();
    let visible = false;
    const runResync = () => {
      const resync = new Set<Query>();
      for (const query of queryClient.getQueryCache().findAll({ queryKey: v1Keys.chatRooms() })) {
        if (!(connected.has(query) || (visible && isChatMessagesQuery(query)))) continue;
        // Permanent 4xx reads (e.g. a 404 room) stay as they are; transient failures are retried on recovery.
        if (query.state.status === 'error' && !isTransientFailure(query.state.error)) continue;
        // TanStack joins a first read that is still in flight instead of sending another, and its snapshot can predate
        // the join: read again once it lands. A failure is the query's own to retry and show.
        if (query.state.data === undefined && query.state.fetchStatus === 'fetching') {
          void query.promise?.then(() => queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true }), () => undefined);
          continue;
        }
        // Loaded message pages only need what came after them, or, once too old, a full re-read; the room list is one
        // cheap request and is read again.
        if (isChatMessagesQuery(query) && query.isActive() && isChatMessagePages(query.state.data)) {
          if (!canChatCatchUp(query) && rereadChatRoom(queryClient, query)) continue;
          requestChatCatchUp(query);
        }
        resync.add(query);
      }
      connected.clear();
      visible = false;
      void queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms(), predicate: (query) => resync.has(query) });
    };
    const scheduleResync = () => {
      clearTimeout(timer);
      timer = setTimeout(runResync, RESYNC_DEBOUNCE_MS);
    };
    // Events emitted before the socket joined are never replayed, and elapsed time cannot prove a message did not
    // commit between a REST snapshot and the join, so a connect resyncs every read that had started by then. The
    // server joins the user room as it accepts the connection: a read started afterwards misses nothing.
    const onConnect = () => {
      for (const query of queryClient.getQueryCache().findAll({ queryKey: v1Keys.chatRooms() })) {
        const { data, fetchStatus, status } = query.state;
        if (data !== undefined || fetchStatus !== 'idle' || status === 'error') connected.add(query);
      }
      scheduleResync();
    };
    // Lists and room details refetch on window focus; only messages need this visibility listener.
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      visible = true;
      scheduleResync();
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

// The bell badge is moved from cache by `delta`. A read already in flight may predate the change and would overwrite
// it: cancel it, and write only after the cancel has settled (TanStack's optimistic-update order).
async function shiftUnreadSummary(queryClient: QueryClient, delta: number): Promise<void> {
  const summaryKey = v1Keys.notificationUnreadSummary();
  await queryClient.cancelQueries({ queryKey: summaryKey, exact: true });
  if (queryClient.getQueryData<V1NotificationsPage>(summaryKey) === undefined) {
    // No count to move yet (first read still pending): read it again instead of dropping the event.
    void queryClient.invalidateQueries({ queryKey: summaryKey, exact: true });
    return;
  }
  queryClient.setQueryData<V1NotificationsPage>(summaryKey, (page) => page && {
    ...page,
    unreadCount: Math.max(0, page.unreadCount + delta),
  });
}

// Notification lists other than the bell summary: refetched if on screen ('active'), otherwise only marked stale.
function refreshNotificationLists(queryClient: QueryClient, refetchType: 'active' | 'none'): void {
  void queryClient.invalidateQueries({
    queryKey: v1Keys.notificationsRoot(),
    predicate: (query) => !isNotificationSummaryQuery(query),
    refetchType,
  });
}

/** `notification:read` count — rows the server read because the user read the room. */
function readNotificationCount(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null || !('count' in payload)) return null;
  const { count } = payload;
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : null;
}

export function useV1NotificationSocket(): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (hasMemberAccessHint()) return;
    const socket = getV1Socket();
    const onNew = (payload: unknown) => {
      const roomId = chatNotificationRoomId(payload);
      if (roomId !== null && openChatRooms.get(queryClient)?.has(roomId) && document.visibilityState === 'visible') {
        // A chat notification for the room being read adds exactly one unread row; the read receipt that follows
        // takes it back off through `notification:read`. No list is on screen inside a room, so none is refetched.
        refreshNotificationLists(queryClient, 'none');
        void shiftUnreadSummary(queryClient, 1);
        return;
      }
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationUnreadSummary() });
    };
    // Reading a room reads its chat notification row: the bell drops by the rows read, and a list showing them
    // picks up their read state.
    const onRead = (payload: unknown) => {
      const count = readNotificationCount(payload);
      refreshNotificationLists(queryClient, 'active');
      if (count === null) {
        queryClient.invalidateQueries({ queryKey: v1Keys.notificationUnreadSummary() });
        return;
      }
      void shiftUnreadSummary(queryClient, -count);
    };
    // A message merged into an unread chat row changes its text and count but not the bell.
    const onUpdated = () => refreshNotificationLists(queryClient, 'active');
    socket.on('notification:new', onNew);
    socket.on('notification:read', onRead);
    socket.on('notification:updated', onUpdated);
    const releaseChatSync = retainChatSync(queryClient, socket);
    return () => {
      socket.off('notification:new', onNew);
      socket.off('notification:read', onRead);
      socket.off('notification:updated', onUpdated);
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
      if (message?.roomId !== roomId) return;
      const event = chatMessageEvent(payload);
      // The echo of this viewer's own send settles its outbox entry (it can beat the POST response).
      if (event?.clientMessageId) {
        chatOutboxFor(queryClient).claimEcho({ ...event, clientMessageId: event.clientMessageId });
      }
      if (event && applyChatMessageToRoomCache(queryClient, event)) return;
      // The viewer's own message changes nothing the room detail holds; a partial or system event may.
      const own = event !== null && event.senderUserId === queryClient.getQueryData<V1AuthMe>(v1Keys.authMe())?.user?.id;
      invalidateV1ChatMessageQueries(queryClient, message, { lists: false, detail: !own });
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
      if (message) applyChatMessageToListCaches(queryClient, message, chatMessageEvent(payload));
    };
    socket.on('chat:message', handler);
    const releaseChatSync = retainChatSync(queryClient, socket);
    return () => {
      socket.off('chat:message', handler);
      releaseChatSync();
    };
  }, [queryClient, enabled]);
}
