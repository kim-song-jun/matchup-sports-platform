import { renderHook, waitFor } from '@testing-library/react';
import { InfiniteQueryObserver, QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { v1Keys } from '@/lib/query-keys';
import { chatOutboxFor } from '@/lib/chat-outbox-store';
import { V1ApiError } from '@/lib/api-client';
import { olderChatPageCursor, type ChatMessagePage, type ChatMessagePages } from '@/lib/chat-message-pages';
import { chatMessagesPage } from '@/test/msw/handlers';
import { chatShareCardFixture, chatShareRoomSnapshot, legacyChatShareCardFixture } from '@/test/msw/chat-share-cards';
import type { CursorPage, V1ChatMessage, V1ChatRoom, V1ChatRoomList } from '@/types/api';

const listeners: Record<string, (payload: unknown) => void> = {};
const mockSocket = {
  on: vi.fn((event: string, cb: (payload: unknown) => void) => {
    listeners[event] = cb;
  }),
  off: vi.fn(),
  emit: vi.fn(),
};

vi.mock('@/lib/v1-socket', () => ({ getV1Socket: () => mockSocket }));

function createWrapper(queryClient: QueryClient) {
  return function wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

afterEach(() => {
  window.localStorage.removeItem('teameet.member-access');
  vi.clearAllMocks();
  for (const key of Object.keys(listeners)) delete listeners[key];
});

describe('useV1NotificationSocket', () => {
  it('invalidates notification queries when notification:new fires, and unsubscribes on unmount', async () => {
    const { useV1NotificationSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderHook(() => useV1NotificationSocket(), {
      wrapper: createWrapper(queryClient),
    });

    expect(mockSocket.on).toHaveBeenCalledWith('notification:new', expect.any(Function));

    // Actually invoke the captured listener, as the server would.
    listeners['notification:new']({ id: 'n1' });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.notificationsRoot() });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.notificationUnreadSummary() });

    unmount();

    expect(mockSocket.off).toHaveBeenCalledWith('notification:new', expect.any(Function));
  });
});

describe('useV1NotificationSocket: 방 읽음과 합쳐진 알림', () => {
  const summaryPage = (unreadCount: number) => ({ items: [], pageInfo: { hasNext: false, nextCursor: null }, unreadCount });
  async function mount() {
    const { useV1NotificationSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(v1Keys.notificationUnreadSummary(), summaryPage(3));
    queryClient.setQueryData(v1Keys.notificationsInfinite(), { pages: [], pageParams: [] });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const view = renderHook(() => useV1NotificationSocket(), { wrapper: createWrapper(queryClient) });
    const summary = () => queryClient.getQueryData<{ unreadCount: number }>(v1Keys.notificationUnreadSummary())?.unreadCount;
    const summaryInvalidated = () => queryClient.getQueryState(v1Keys.notificationUnreadSummary())?.isInvalidated;
    const listInvalidated = () => queryClient.getQueryState(v1Keys.notificationsInfinite())?.isInvalidated;
    return { queryClient, invalidateSpy, summary, summaryInvalidated, listInvalidated, ...view };
  }

  it('notification:read 는 읽힌 행 수만큼 종 배지를 캐시에서 내리고(0 아래로는 안 감) 요약을 다시 받지 않는다', async () => {
    const { summary, summaryInvalidated, listInvalidated, unmount } = await mount();

    listeners['notification:read']({ targetType: 'chat', targetId: 'room-1', count: 2 });
    await waitFor(() => expect(summary()).toBe(1));
    expect(summaryInvalidated()).toBe(false);
    expect(listInvalidated()).toBe(true);

    listeners['notification:read']({ targetType: 'chat', targetId: 'room-1', count: 5 });
    await waitFor(() => expect(summary()).toBe(0));

    unmount();
    expect(mockSocket.off).toHaveBeenCalledWith('notification:read', expect.any(Function));
    expect(mockSocket.off).toHaveBeenCalledWith('notification:updated', expect.any(Function));
  });

  it('notification:read 에 읽힌 수가 없으면 요약을 다시 받는다', async () => {
    const { summary, invalidateSpy } = await mount();

    listeners['notification:read']({ targetType: 'chat', targetId: 'room-1' });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.notificationUnreadSummary() });
    expect(summary()).toBe(3);
  });

  it('notification:updated 는 목록만 낡음으로 표시하고 종 배지는 건드리지 않는다', async () => {
    const { summary, summaryInvalidated, listInvalidated } = await mount();

    listeners['notification:updated']({ targetType: 'chat', targetId: 'room-1' });

    expect(listInvalidated()).toBe(true);
    expect(summaryInvalidated()).toBe(false);
    expect(summary()).toBe(3);
  });
});

describe('useV1ChatRoomSocket', () => {
  it('one message event refreshes the current detail and nested message query once', async () => {
    // Given active detail and message observers sharing the actual room key prefix.
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let detailReads = 0;
    let messageReads = 0;
    const detail = new QueryObserver(queryClient, {
      queryKey: v1Keys.chatRoom('room-1'),
      queryFn: async () => ({ revision: ++detailReads }),
    });
    const messages = new QueryObserver(queryClient, {
      queryKey: [...v1Keys.chatMessages('room-1'), { limit: 50 }],
      queryFn: async () => ({ revision: ++messageReads }),
    });
    const stopDetail = detail.subscribe(() => {});
    const stopMessages = messages.subscribe(() => {});
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(messages.getCurrentResult().data).toEqual({ revision: 1 }));

    // When one actual socket callback invalidates the open room.
    listeners['chat:message']({ roomId: 'room-1', messageId: 'msg-1', senderUserId: 'user-a' });

    // Then the nested message request is not cancelled and restarted by a redundant second invalidation.
    await waitFor(() => expect(messages.getCurrentResult().data).toEqual({ revision: 2 }));
    expect(detail.getCurrentResult().data).toEqual({ revision: 2 });
    expect({ detailReads, messageReads }).toEqual({ detailReads: 2, messageReads: 2 });
    unmount();
    stopDetail();
    stopMessages();
    queryClient.clear();
  });
  it('clears cached messages when a remote participant changes a block, without the global bridge', async () => {
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(v1Keys.chatMessages('room-1'), { items: [{ content: 'previously visible' }] });
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), { wrapper: createWrapper(queryClient) });
    listeners['chat:safety-changed']({});
    await waitFor(() => expect(queryClient.getQueryData(v1Keys.chatMessages('room-1'))).toBeUndefined());
    unmount();
  });
  it('invalidates chat room queries for the given room when chat:message fires', async () => {
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), {
      wrapper: createWrapper(queryClient),
    });

    expect(mockSocket.on).toHaveBeenCalledWith('chat:message', expect.any(Function));
    // No client-side room join event should be emitted — the server
    // broadcasts on the per-user room joined in handleConnection.
    expect(mockSocket.emit).not.toHaveBeenCalled();

    listeners['chat:message']({ roomId: 'room-1', messageId: 'msg-1', text: 'hi' });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.chatRooms(), predicate: expect.any(Function) });

    unmount();

    expect(mockSocket.off).toHaveBeenCalledWith('chat:message', expect.any(Function));
  });
});

describe('useV1ChatListSocket', () => {
  it('keeps dedupe bounded and forgets identities when the cached query is removed', async () => {
    // Given a real active query and the actual message listener.
    const { useV1ChatListSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let reads = 0;
    const options = { queryKey: v1Keys.chatRooms(), queryFn: async () => ++reads };
    const first = new QueryObserver(queryClient, options);
    const stopFirst = first.subscribe(() => {});
    const { unmount } = renderHook(() => useV1ChatListSocket(), { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(first.getCurrentResult().data).toBe(1));
    // When more than the recent identity budget arrives, the newest duplicate still coalesces.
    for (let index = 0; index <= 100; index += 1) {
      listeners['chat:message']({ roomId: 'room-1', messageId: `msg-${index}` });
    }
    await waitFor(() => expect(first.getCurrentResult().data).toBe(102));
    listeners['chat:message']({ roomId: 'room-1', messageId: 'msg-100' });
    expect(reads).toBe(102);
    // Then the oldest identity has been evicted instead of accumulating forever.
    listeners['chat:message']({ roomId: 'room-1', messageId: 'msg-0' });
    await waitFor(() => expect(first.getCurrentResult().data).toBe(103));
    stopFirst();
    queryClient.removeQueries({ queryKey: v1Keys.chatRooms() });
    const second = new QueryObserver(queryClient, options);
    const stopSecond = second.subscribe(() => {});
    await waitFor(() => expect(second.getCurrentResult().data).toBe(104));
    listeners['chat:message']({ roomId: 'room-1', messageId: 'msg-100' });
    await waitFor(() => expect(second.getCurrentResult().data).toBe(105));
    unmount();
    stopSecond();
    queryClient.clear();
  });

  it('refreshes bare and filtered list keys without refetching an open room subtree', async () => {
    const { useV1ChatListSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reads = { base: 0, filtered: 0, room: 0, messages: 0 };
    const keys = {
      base: v1Keys.chatRooms(),
      filtered: [...v1Keys.chatRooms(), 'list', { roomType: 'team', limit: 50 }],
      room: v1Keys.chatRoom('room-1'),
      messages: [...v1Keys.chatMessages('room-1'), { limit: 50 }],
    };
    const names = ['base', 'filtered', 'room', 'messages'] as const;
    const observers = names.map((name) => new QueryObserver(queryClient, {
      queryKey: keys[name], queryFn: async () => ++reads[name],
    }));
    const stops = observers.map((observer) => observer.subscribe(() => {}));
    const { unmount } = renderHook(() => useV1ChatListSocket(), { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(reads).toEqual({ base: 1, filtered: 1, room: 1, messages: 1 }));

    listeners['chat:message']({ roomId: 'room-1', messageId: 'msg-1', senderUserId: 'user-a' });

    await waitFor(() => expect(reads).toEqual({ base: 2, filtered: 2, room: 1, messages: 1 }));
    unmount();
    for (const stop of stops) stop();
    queryClient.clear();
    expect(mockSocket.off).toHaveBeenCalledWith('chat:message', expect.any(Function));
  });
});

describe('채팅 재동기화와 안전 이벤트', () => {
  function observe(queryClient: QueryClient, queryKey: readonly unknown[], reads: Record<string, number>, name: string) {
    const observer = new QueryObserver(queryClient, {
      queryKey,
      queryFn: async () => ({ revision: (reads[name] = (reads[name] ?? 0) + 1) }),
      staleTime: Infinity,
    });
    return observer.subscribe(() => {});
  }
  const setVisibility = (state: DocumentVisibilityState) =>
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function setupRoom() {
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reads: Record<string, number> = {};
    const stops = [
      observe(queryClient, [...v1Keys.chatRooms(), 'list', { limit: 50 }], reads, 'list'),
      observe(queryClient, v1Keys.chatRoom('room-1'), reads, 'detail'),
      observe(queryClient, [...v1Keys.chatMessages('room-1'), { limit: 50 }], reads, 'messages'),
    ];
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(reads).toEqual({ list: 1, detail: 1, messages: 1 }));
    vi.useFakeTimers();
    return { reads, cleanup: () => { unmount(); stops.forEach((stop) => stop()); } };
  }

  it('소켓이 이미 붙어 있을 때 방을 열면(앱 안 이동) 방 목록·메시지를 한 번씩만 요청한다', async () => {
    const { reads, cleanup } = await setupRoom();

    await vi.advanceTimersByTimeAsync(5000);
    expect(reads).toEqual({ list: 1, detail: 1, messages: 1 });

    cleanup();
  });

  it('REST 읽기 뒤 첫 연결은 방 목록·상세·메시지를 한 번만 다시 받는다', async () => {
    const { reads, cleanup } = await setupRoom();

    listeners.connect(undefined);
    listeners.connect(undefined);
    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toEqual({ list: 2, detail: 2, messages: 2 });

    cleanup();
  });

  async function mountSync() {
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reads: Record<string, number> = {};
    const stops: Array<() => void> = [];
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), { wrapper: createWrapper(queryClient) });
    vi.useFakeTimers();
    const openList = () => stops.push(observe(queryClient, [...v1Keys.chatRooms(), 'list', { limit: 50 }], reads, 'list'));
    const openRoom = () => stops.push(
      observe(queryClient, v1Keys.chatRoom('room-1'), reads, 'detail'),
      observe(queryClient, [...v1Keys.chatMessages('room-1'), { limit: 50 }], reads, 'messages'),
    );
    return { queryClient, reads, openList, openRoom, cleanup: () => { unmount(); stops.forEach((stop) => stop()); } };
  }

  it('연결 뒤에 시작한 조회는 한 번만 받고, 다음 재연결에서는 다시 받는다', async () => {
    const { reads, openList, openRoom, cleanup } = await mountSync();

    listeners.connect(undefined);
    openList();
    openRoom();
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toEqual({ list: 1, detail: 1, messages: 1 });

    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toEqual({ list: 2, detail: 2, messages: 2 });
    cleanup();
  });

  it('디바운스 안의 연결 여러 번은 대상을 합치고, 마지막 연결 뒤의 조회는 뺀다', async () => {
    const { queryClient, reads, openList, openRoom, cleanup } = await mountSync();

    openList();
    listeners.connect(undefined);
    openRoom();
    listeners.connect(undefined);
    const stopLater = observe(queryClient, v1Keys.chatRoom('room-2'), reads, 'later');
    await vi.advanceTimersByTimeAsync(2000);

    expect(reads).toEqual({ list: 2, detail: 2, messages: 2, later: 1 });
    stopLater();
    cleanup();
  });

  it('연결 때 아직 받는 중이던 조회는 끝난 뒤 다시 받는다', async () => {
    const { queryClient, cleanup } = await mountSync();
    let reads = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const observer = new QueryObserver(queryClient, {
      queryKey: v1Keys.chatRoom('room-1'),
      queryFn: async () => { reads += 1; if (reads === 1) await gate; return reads; },
    });
    const stop = observer.subscribe(() => {});

    listeners.connect(undefined);
    release();
    await vi.advanceTimersByTimeAsync(2000);

    expect(reads).toBe(2);
    stop();
    cleanup();
  });

  it('연결 전에 떠난 첫 조회가 재동기화 시점까지 안 끝나도, 끝난 뒤 다시 받는다', async () => {
    const { queryClient, cleanup } = await mountSync();
    let reads = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const observer = new QueryObserver(queryClient, {
      queryKey: v1Keys.chatRoom('room-1'),
      queryFn: async () => { reads += 1; if (reads === 1) await gate; return reads; },
    });
    const stop = observer.subscribe(() => {});

    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(100);

    expect(reads).toBe(2);
    expect(observer.getCurrentResult().data).toBe(2);
    stop();
    cleanup();
  });

  it('연결과 탭 복귀가 한 타이머에 섞여도 연결 뒤에 연 방은 메시지만 다시 받는다', async () => {
    const { reads, openList, openRoom, cleanup } = await mountSync();

    openList();
    listeners.connect(undefined);
    openRoom();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(2000);

    expect(reads).toEqual({ list: 2, detail: 1, messages: 2 });
    cleanup();
  });

  async function setupErroredQuery(statusCode: number, kind: 'messages' | 'detail' | 'list' = 'messages') {
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const counter = { reads: 0 };
    const observer = new QueryObserver(queryClient, {
      queryKey: kind === 'detail' ? v1Keys.chatRoom('room-1')
        : kind === 'list' ? v1Keys.chatRooms()
          : [...v1Keys.chatMessages('room-1'), { limit: 50 }],
      queryFn: async () => {
        counter.reads += 1;
        throw new V1ApiError({ status: 'error', statusCode, code: 'X', message: 'fail', timestamp: '2026-10-12T00:00:00Z' });
      },
    });
    const stop = observer.subscribe(() => {});
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(observer.getCurrentResult().isError).toBe(true));
    vi.useFakeTimers();
    return { counter, cleanup: () => { unmount(); stop(); } };
  }

  it.each(['messages', 'detail', 'list'] as const)('4xx 로 끝난 %s 조회는 연결·재연결·탭 복귀에도 다시 받지 않는다', async (kind) => {
    const { counter, cleanup } = await setupErroredQuery(404, kind);
    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(counter.reads).toBe(1);
    cleanup();
  });

  it.each(['messages', 'detail', 'list'] as const)('5xx 로 끝난 %s 조회는 재연결 때 다시 받는다', async (kind) => {
    const { counter, cleanup } = await setupErroredQuery(503, kind);
    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(counter.reads).toBe(2);
    cleanup();
  });

  it('방금 다시 받은 직후 재연결해도 목록과 메시지를 또 다시 받는다', async () => {
    const { reads, cleanup } = await setupRoom();

    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toEqual({ list: 2, detail: 2, messages: 2 });

    listeners.connect(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toEqual({ list: 3, detail: 3, messages: 3 });

    cleanup();
  });

  it('탭이 다시 보이면 열린 방 메시지만 다시 받고(목록은 포커스 갱신 몫), 숨겨질 때는 받지 않는다', async () => {
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reads: Record<string, number> = {};
    const stops = [
      observe(queryClient, [...v1Keys.chatRooms(), 'list', { limit: 50 }], reads, 'list'),
      observe(queryClient, [...v1Keys.chatMessages('room-1'), { limit: 50 }], reads, 'messages'),
    ];
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(reads).toEqual({ list: 1, messages: 1 }));
    vi.useFakeTimers();

    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toEqual({ list: 1, messages: 1 });

    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toEqual({ list: 1, messages: 2 });

    unmount();
    stops.forEach((stop) => stop());
  });

  it('전역 브리지·방·목록 훅이 함께 떠 있어도 안전 이벤트 핸들러는 한 번만 등록한다', async () => {
    const { useV1ChatListSocket, useV1ChatRoomSocket, useV1NotificationSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = renderHook(() => {
      useV1NotificationSocket();
      useV1ChatRoomSocket('room-1');
      useV1ChatListSocket();
    }, { wrapper: createWrapper(queryClient) });

    const registered = (event: string) => mockSocket.on.mock.calls.filter(([name]) => name === event).length;
    expect(registered('chat:safety-changed')).toBe(1);
    expect(registered('connect')).toBe(1);

    unmount();
    expect(mockSocket.off.mock.calls.filter(([name]) => name === 'chat:safety-changed')).toHaveLength(1);
  });

  it('차단이 바뀌면 열려 있는 방의 메시지는 다시 받는 동안에도 보이지 않는다(느리거나 실패해도 남지 않는다)', async () => {
    const { useV1ChatRoomSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let reads = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const key = [...v1Keys.chatMessages('room-1'), { limit: 50 }];
    const observer = new QueryObserver(queryClient, {
      queryKey: key,
      queryFn: async () => {
        reads += 1;
        if (reads > 1) await gate;
        return { revision: reads };
      },
    });
    const stop = observer.subscribe(() => {});
    const { unmount } = renderHook(() => useV1ChatRoomSocket('room-1'), { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(observer.getCurrentResult().data).toEqual({ revision: 1 }));

    listeners['chat:safety-changed']({});
    await waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(true));

    expect(observer.getCurrentResult().data).toBeUndefined();
    release();
    await waitFor(() => expect(observer.getCurrentResult().data).toEqual({ revision: 2 }));
    unmount();
    stop();
  });
});


it('회원 조회 중에는 알림·채팅 소켓 구독을 만들지 않는다', async () => {
  window.localStorage.setItem('teameet.member-access', 'active');
  const { useV1NotificationSocket, useV1ChatRoomSocket, useV1ChatListSocket } = await import('./use-v1-realtime-socket');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = renderHook(() => { useV1NotificationSocket(); useV1ChatRoomSocket('room-1'); useV1ChatListSocket(); }, { wrapper: createWrapper(client) });
  expect(mockSocket.on).not.toHaveBeenCalled();
  unmount(); client.clear();
});

describe('chat:message 를 캐시에 바로 반영', () => {
  const me: V1ChatMessage['sender'] = { userId: 'user-me', displayName: '나', profileImageUrl: null };
  const other: V1ChatMessage['sender'] = { userId: 'user-b', displayName: '비', profileImageUrl: '/uploads/b.png' };
  function chatMessage(messageId: string, sentAt: string, sender = other, unreadCount = 0): V1ChatMessage {
    return {
      messageId, sender, messageType: 'text', systemEventType: null, content: messageId, imageUrl: null,
      shareCard: null, file: null, status: 'sent', sentAt, mine: sender === me, unreadCount,
    };
  }
  function event(messageId: string, sentAt: string, extra: Record<string, unknown> = {}) {
    const senderUserId = typeof extra.senderUserId === 'string' ? extra.senderUserId : other.userId;
    const sender = [me, other].find((candidate) => candidate.userId === senderUserId)
      ?? { userId: senderUserId, displayName: '새 사람', profileImageUrl: null };
    return {
      messageId, roomId: 'room-1', messageType: 'text', content: messageId, imageUrl: null, shareCard: null, file: null,
      status: 'sent', sentAt, senderUserId, sender, ...extra,
    };
  }
  const messagesKey = v1Keys.chatMessagePages('room-1', 3);
  type Server = { messages: V1ChatMessage[]; rooms: V1ChatRoom[]; reads: Record<string, number>; gate?: Promise<void> };

  // Real observers backed by a mutable "server": a request is visible as a read count.
  async function mountRoom(server: Server, options: { list?: boolean; viewer?: boolean } = {}) {
    const { useV1ChatRoomSocket, useV1ChatListSocket } = await import('./use-v1-realtime-socket');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    if (options.viewer !== false) queryClient.setQueryData(v1Keys.authMe(), { user: { id: me.userId } });
    // The snapshot is taken when the request starts, like a server response that is still on its way.
    const read = <T,>(name: string, value: () => T) => async () => {
      server.reads[name] = (server.reads[name] ?? 0) + 1;
      const snapshot = value();
      await server.gate;
      return snapshot;
    };
    // Pages of three, newest first, like the room hook (the server's order and cursor rules).
    const messages = new InfiniteQueryObserver<ChatMessagePage, Error, ChatMessagePages, readonly unknown[], string | null>(queryClient, {
      queryKey: messagesKey,
      initialPageParam: null,
      getNextPageParam: olderChatPageCursor,
      queryFn: ({ pageParam }) => read('messages', () => chatMessagesPage(server.messages, new URLSearchParams(
        pageParam === null ? { limit: '3' } : { limit: '3', cursor: pageParam, direction: 'before' },
      )))(),
    });
    const observers = [
      new QueryObserver(queryClient, { queryKey: v1Keys.chatRoom('room-1'), queryFn: read('detail', () => ({ roomId: 'room-1' })) }),
      messages,
      ...(options.list ? [new QueryObserver(queryClient, {
        queryKey: [...v1Keys.chatRooms(), 'list', { limit: 50 }],
        queryFn: read('list', (): CursorPage<V1ChatRoom> => ({ items: [...server.rooms], nextCursor: null })),
      })] : []),
    ];
    const stops = observers.map((observer) => observer.subscribe(() => {}));
    const { unmount } = renderHook(() => {
      useV1ChatRoomSocket('room-1');
      useV1ChatListSocket(Boolean(options.list));
    }, { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(server.reads.messages).toBe(1));
    if (options.list) await waitFor(() => expect(server.reads.list).toBe(1));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    // The newest page, the one live messages go into.
    const page = () => queryClient.getQueryData<ChatMessagePages>(messagesKey)?.pages[0];
    const pages = () => queryClient.getQueryData<ChatMessagePages>(messagesKey)?.pages.map((loaded) => loaded.items.map((item) => item.messageId));
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    };
    return { queryClient, page, pages, messages, settle, cleanup: () => { unmount(); stops.forEach((stop) => stop()); queryClient.clear(); } };
  }

  it('다른 사람의 메시지는 시간 순서 자리에 한 번만 넣고, 메시지·방 정보를 다시 받지 않는다', async () => {
    const server: Server = { messages: [chatMessage('m3', '2026-12-20T10:03:00.000Z'), chatMessage('m1', '2026-12-20T10:01:00.000Z')], rooms: [], reads: {} };
    const { page, settle, cleanup } = await mountRoom(server);

    listeners['chat:message'](event('m2', '2026-12-20T10:02:00.000Z'));
    listeners['chat:message'](event('m2', '2026-12-20T10:02:00.000Z'));
    await settle();

    expect(page()?.items.map((item) => item.messageId)).toEqual(['m3', 'm2', 'm1']);
    expect(page()?.items[1]).toMatchObject({ sender: other, mine: false, content: 'm2' });
    expect(page()?.pageInfo).toEqual({ nextCursor: null, hasNext: false });
    expect(server.reads).toEqual({ detail: 1, messages: 1 });

    // The newest page grows past the page size instead of dropping its oldest message: older pages hang off it by cursor.
    listeners['chat:message'](event('m4', '2026-12-20T10:04:00.000Z'));
    await settle();
    expect(page()?.items.map((item) => item.messageId)).toEqual(['m4', 'm3', 'm2', 'm1']);
    expect(page()?.pageInfo).toEqual({ nextCursor: null, hasNext: false });
    expect(server.reads).toEqual({ detail: 1, messages: 1 });
    cleanup();
  });

  it('내 메시지가 아직 안 읽혔으면 읽음 수를 맞추려고 메시지만 다시 받는다', async () => {
    const server: Server = { messages: [chatMessage('mine-1', '2026-12-20T10:01:00.000Z', me, 1), chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { settle, cleanup } = await mountRoom(server);

    listeners['chat:message'](event('b-1', '2026-12-20T10:02:00.000Z'));
    await settle();

    expect(server.reads).toEqual({ detail: 1, messages: 2 });
    cleanup();
  });

  it('내가 보낸 메시지의 되돌아온 이벤트는 서버 읽음 수를 받으려고 메시지만 다시 받고, 중복으로 넣지 않는다', async () => {
    const server: Server = { messages: [chatMessage('mine-0', '2026-12-20T10:00:00.000Z', me)], rooms: [], reads: {} };
    const { page, settle, cleanup } = await mountRoom(server);
    server.messages = [chatMessage('mine-1', '2026-12-20T10:01:00.000Z', me, 1), ...server.messages];

    listeners['chat:message'](event('mine-1', '2026-12-20T10:01:00.000Z', { senderUserId: me.userId }));
    await settle();
    listeners['chat:message'](event('mine-1', '2026-12-20T10:01:00.000Z', { senderUserId: me.userId }));
    await settle();

    expect(page()?.items.map((item) => item.messageId)).toEqual(['mine-1', 'mine-0']);
    expect(page()?.items[0].unreadCount).toBe(1);
    expect(server.reads).toEqual({ detail: 1, messages: 2 });
    cleanup();
  });

  it('이 방에서 처음 말한 사람의 메시지도 이벤트의 발신자 정보로 붙이고 다시 받지 않는다', async () => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { page, settle, cleanup } = await mountRoom(server);
    const newcomer = { userId: 'user-c', displayName: '새내기', profileImageUrl: '/uploads/c.png' };

    listeners['chat:message'](event('c-1', '2026-12-20T10:01:00.000Z', { senderUserId: newcomer.userId, sender: newcomer }));
    await settle();

    expect(page()?.items[0]).toMatchObject({ messageId: 'c-1', sender: newcomer, mine: false });
    expect(server.reads).toEqual({ detail: 1, messages: 1 });
    cleanup();
  });

  it('내 전송 id 를 단 이벤트는 그 보관함 항목만 확정하고, 같은 글이어도 id 가 없거나 다르면 건드리지 않는다', async () => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { queryClient, settle, cleanup } = await mountRoom(server);
    const outbox = chatOutboxFor(queryClient);
    const pending = (clientId: string) => ({
      clientId, roomId: 'room-1', senderUserId: me.userId, content: 'same', status: 'sending' as const,
      messageId: null, sentAt: '2026-12-20T10:00:00.000Z', error: null,
    });
    outbox.add(pending('first'));
    outbox.add(pending('second'));
    const statuses = () => outbox.getSnapshot().map((entry) => [entry.clientId, entry.status, entry.messageId]);

    listeners['chat:message'](event('m-a', '2026-12-20T10:01:00.000Z', { senderUserId: me.userId, sender: me, content: 'same' }));
    listeners['chat:message'](event('m-b', '2026-12-20T10:01:00.000Z', { senderUserId: me.userId, sender: me, content: 'same', clientMessageId: 'unknown' }));
    await settle();
    expect(statuses()).toEqual([['first', 'sending', null], ['second', 'sending', null]]);

    listeners['chat:message'](event('m-c', '2026-12-20T10:01:00.000Z', { senderUserId: me.userId, sender: me, content: 'same', clientMessageId: 'second' }));
    await settle();
    expect(statuses()).toEqual([['first', 'sending', null], ['second', 'sent', 'm-c']]);
    cleanup();
  });

  it('로그인한 사람을 아직 모르면 발신자가 누구든 붙이지 않고 다시 받는다', async () => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { page, settle, cleanup } = await mountRoom(server, { viewer: false });

    listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z'));
    await settle();

    expect(server.reads).toEqual({ detail: 2, messages: 2 });
    expect(page()?.items.map((item) => item.messageId)).toEqual(['b-0']);
    cleanup();
  });

  it.each([
    ['발신자 정보가 없는 이벤트', { ...event('c-1', '2026-12-20T10:01:00.000Z'), sender: undefined }],
    ['발신자 정보가 보낸 사람과 다른 이벤트', event('c-2', '2026-12-20T10:01:00.000Z', { sender: me })],
    ['입장·퇴장 줄', event('s-1', '2026-12-20T10:01:00.000Z', { messageType: 'system', systemEventType: 'joined' })],
    ['본문 없는 이벤트', { roomId: 'room-1', messageId: 'x-1', senderUserId: other.userId }],
    ['주소 없는 사진', event('i-1', '2026-12-20T10:01:00.000Z', { messageType: 'image' })],
    // The room-level snapshot has no per-viewer `live`/`viewer`; only a read can overlay the card for this viewer.
    ['상태가 덧입혀지기 전의 공유 카드', event('sh-1', '2026-12-20T10:01:00.000Z', { messageType: 'share', content: '[공유]', shareCard: chatShareRoomSnapshot(chatShareCardFixture('match')) })],
    ['옛 서버의 일곱 칸짜리 공유 카드', event('sh-2', '2026-12-20T10:01:00.000Z', { messageType: 'share', content: '[공유]', shareCard: legacyChatShareCardFixture('match') })],
    // A pasted address is a `text` message; its card is only the room snapshot too.
    ['상태가 덧입혀지기 전의 주소 카드가 붙은 글', event('lk-1', '2026-12-20T10:01:00.000Z', { content: '/tournaments/tournament-1', shareCard: chatShareRoomSnapshot(chatShareCardFixture('tournament')) })],
  ])('%s 은 그 메시지만 예전처럼 방을 다시 받는다', async (_name, payload) => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { page, settle, cleanup } = await mountRoom(server);

    listeners['chat:message'](payload);
    await settle();

    expect(server.reads).toEqual({ detail: 2, messages: 2 });
    expect(page()?.items.map((item) => item.messageId)).toEqual(['b-0']);
    cleanup();
  });

  it('상태가 덧입혀진 공유 카드는 다른 메시지처럼 바로 넣고 다시 받지 않는다', async () => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { page, settle, cleanup } = await mountRoom(server);
    const card = chatShareCardFixture('match', 'closing_soon');

    listeners['chat:message'](event('sh-3', '2026-12-20T10:01:00.000Z', { messageType: 'share', content: '[공유]', shareCard: card }));
    await settle();

    expect(page()?.items[0]).toMatchObject({ messageId: 'sh-3', messageType: 'share', shareCard: card });
    expect(server.reads).toEqual({ detail: 1, messages: 1 });
    cleanup();
  });

  it('상태가 덧입혀진 카드가 붙은 글도 바로 넣고 다시 받지 않는다', async () => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { page, settle, cleanup } = await mountRoom(server);
    const card = chatShareCardFixture('fixture', 'live');

    listeners['chat:message'](event('lk-2', '2026-12-20T10:01:00.000Z', { content: '지금 경기 해요 /tournaments/tournament-1/matches/fixture-1', shareCard: card }));
    await settle();

    expect(page()?.items[0]).toMatchObject({ messageId: 'lk-2', messageType: 'text', shareCard: card });
    expect(server.reads).toEqual({ detail: 1, messages: 1 });
    cleanup();
  });

  // The server masks a pasted secret path in the preview; the socket body carries it in full, so the list is read again.
  it.each([
    ['초대 주소가 붙은 카드 글', '/invite/test-token-not-a-real-invite', '/invite/[redacted]', chatShareRoomSnapshot(chatShareCardFixture('team_invite'))],
    ['카드가 되지 않은 글 속 초대 주소', '이거 봐 https://teameet.co.kr/invite/test-token-not-a-real-invite', '이거 봐 https://teameet.co.kr/invite/[redacted]', null],
    ['퍼센트 인코딩된 초대 주소', '/login?redirect=%2Finvite%2Ftest-token-not-a-real-invite', '/login?redirect=%2Finvite%2F[redacted]', null],
    ['캘린더 구독 주소', 'https://teameet.co.kr/calendar/feed/test-token-not-a-real-feed.ics', 'https://teameet.co.kr/calendar/feed/[redacted].ics', null],
  ])('%s 의 방 목록 미리보기는 서버에서 다시 받는다', async (_name, content, masked, shareCard) => {
    const server: Server = {
      messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')],
      rooms: [roomItem('room-1', 0, 'b-0', '2026-12-20T10:00:00.000Z')],
      reads: {},
    };
    const { queryClient, settle, cleanup } = await mountRoom(server, { list: true });
    const list = () => queryClient.getQueryData<CursorPage<V1ChatRoom>>([...v1Keys.chatRooms(), 'list', { limit: 50 }]);
    const deliver = (payload: unknown) => mockSocket.on.mock.calls.filter(([name]) => name === 'chat:message').forEach(([, handler]) => handler(payload));
    server.rooms = [{ ...roomItem('room-1', 1, 'lk-3', '2026-12-20T10:01:00.000Z'), lastMessage: { messageId: 'lk-3', contentPreview: masked, sentAt: '2026-12-20T10:01:00.000Z' } }];

    deliver(event('lk-3', '2026-12-20T10:01:00.000Z', { content, shareCard }));
    await settle();

    expect(server.reads.list).toBe(2);
    expect(list()?.items[0].lastMessage?.contentPreview).toBe(masked);
    expect(JSON.stringify(list())).not.toContain('test-token');
    cleanup();
  });

  it('비밀 주소가 없는 글은 카드가 붙어 있어도 방 목록을 다시 받지 않고 캐시에서 바꾼다', async () => {
    const server: Server = {
      messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')],
      rooms: [roomItem('room-1', 0, 'b-0', '2026-12-20T10:00:00.000Z')],
      reads: {},
    };
    const { queryClient, settle, cleanup } = await mountRoom(server, { list: true });
    const list = () => queryClient.getQueryData<CursorPage<V1ChatRoom>>([...v1Keys.chatRooms(), 'list', { limit: 50 }]);
    const deliver = (payload: unknown) => mockSocket.on.mock.calls.filter(([name]) => name === 'chat:message').forEach(([, handler]) => handler(payload));

    deliver(event('lk-4', '2026-12-20T10:01:00.000Z', { content: '/tournaments/tournament-1', shareCard: chatShareRoomSnapshot(chatShareCardFixture('tournament')) }));
    await settle();

    expect(server.reads.list).toBe(1);
    expect(list()?.items[0]).toMatchObject({ unreadCount: 1, lastMessage: { messageId: 'lk-4', contentPreview: '/tournaments/tournament-1' } });
    cleanup();
  });

  it('상태 없는 공유 카드도 방 목록 미리보기는 캐시에서 바꾸고, 방의 메시지만 다시 받는다', async () => {
    const server: Server = {
      messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')],
      rooms: [roomItem('room-1', 0, 'b-0', '2026-12-20T10:00:00.000Z')],
      reads: {},
    };
    const { queryClient, settle, cleanup } = await mountRoom(server, { list: true });
    const list = () => queryClient.getQueryData<CursorPage<V1ChatRoom>>([...v1Keys.chatRooms(), 'list', { limit: 50 }]);

    // `listeners` keeps only the last handler; the room hook and the list hook both receive the socket event.
    const deliver = (payload: unknown) => mockSocket.on.mock.calls.filter(([name]) => name === 'chat:message').forEach(([, handler]) => handler(payload));
    deliver(event('sh-4', '2026-12-20T10:01:00.000Z', { messageType: 'share', content: '[매치] 일요 풋살', shareCard: chatShareRoomSnapshot(chatShareCardFixture('match')) }));
    await settle();

    expect(list()?.items[0]).toMatchObject({ unreadCount: 1, lastMessage: { messageId: 'sh-4', contentPreview: '[매치] 일요 풋살' } });
    expect(server.reads).toEqual({ detail: 2, messages: 2, list: 1 });
    cleanup();
  });

  it('메시지를 다시 받는 중에 온 메시지는 캐시에 넣지 않고 다시 받아, 늦게 온 옛 응답에 덮이지 않는다', async () => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms: [], reads: {} };
    const { queryClient, page, settle, cleanup } = await mountRoom(server);
    let release = () => {};
    server.gate = new Promise((resolve) => { release = resolve; });
    void queryClient.refetchQueries({ queryKey: messagesKey });
    await waitFor(() => expect(server.reads.messages).toBe(2));

    server.messages = [chatMessage('b-1', '2026-12-20T10:01:00.000Z'), ...server.messages];
    listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z'));
    release();
    await settle();

    expect(page()?.items.map((item) => item.messageId)).toEqual(['b-1', 'b-0']);
    expect(server.reads.messages).toBe(3);
    cleanup();
  });

  it('이전 대화를 불러온 방은 새 메시지를 가장 새 쪽에 넣고, 그 쪽보다 오래된 메시지면 넣지 않고 다시 받는다', async () => {
    const server: Server = {
      messages: ['b-4', 'b-3', 'b-2', 'b-1', 'b-0'].map((id, index) => chatMessage(id, `2026-12-20T10:0${4 - index}:00.000Z`)),
      rooms: [], reads: {},
    };
    const { pages, messages, settle, cleanup } = await mountRoom(server);
    await messages.fetchNextPage();
    expect(pages()).toEqual([['b-4', 'b-3', 'b-2'], ['b-1', 'b-0']]);

    listeners['chat:message'](event('b-5', '2026-12-20T10:05:00.000Z'));
    await settle();
    expect(pages()).toEqual([['b-5', 'b-4', 'b-3', 'b-2'], ['b-1', 'b-0']]);
    expect(server.reads).toEqual({ detail: 1, messages: 2 });

    // Older than the newest page: its place is in an older page, which the cache cannot tell.
    server.messages = [...server.messages.slice(0, 3), chatMessage('late', '2026-12-20T10:01:30.000Z'), ...server.messages.slice(3)];
    listeners['chat:message'](event('late', '2026-12-20T10:01:30.000Z'));
    await settle();
    expect(server.reads.detail).toBe(2);
    cleanup();
  });

  function roomItem(roomId: string, unreadCount: number, lastId: string, sentAt: string): V1ChatRoom {
    return {
      roomId, roomType: 'team', title: roomId, status: 'active', teamContact: null,
      linkedTarget: { type: 'team', id: 'team-1', title: roomId, route: null }, linkedTargetCancelled: false,
      lastMessageAt: sentAt, createdAt: '2026-12-01T00:00:00.000Z',
      lastMessage: { messageId: lastId, contentPreview: lastId, sentAt }, unreadCount, pinned: false, muted: false, canLeave: false,
    };
  }

  it('방 목록은 미리보기·안 읽은 수·순서를 캐시에서 바꾸고 다시 받지 않는다', async () => {
    const server: Server = {
      messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')],
      rooms: [roomItem('room-2', 0, 'z', '2026-12-20T10:00:30.000Z'), roomItem('room-1', 2, 'b-0', '2026-12-20T10:00:00.000Z')],
      reads: {},
    };
    const { queryClient, settle, cleanup } = await mountRoom(server, { list: true });
    const list = () => queryClient.getQueryData<CursorPage<V1ChatRoom>>([...v1Keys.chatRooms(), 'list', { limit: 50 }]);

    listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z', { content: '가'.repeat(90) }));
    await settle();

    expect(list()?.items.map((item) => item.roomId)).toEqual(['room-1', 'room-2']);
    expect(list()?.items[0]).toMatchObject({
      unreadCount: 3,
      lastMessage: { messageId: 'b-1', contentPreview: '가'.repeat(80), sentAt: '2026-12-20T10:01:00.000Z' },
    });
    expect(server.reads).toEqual({ detail: 1, messages: 1, list: 1 });

    // The same event again (room and list hooks, or a redelivery) does not count twice.
    listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z', { content: '가'.repeat(90) }));
    await settle();
    expect(list()?.items[0].unreadCount).toBe(3);

    // My own message from another tab moves the room but adds no unread count.
    listeners['chat:message'](event('mine-2', '2026-12-20T10:02:00.000Z', { senderUserId: me.userId }));
    await settle();
    expect(list()?.items[0]).toMatchObject({ unreadCount: 3, lastMessageAt: '2026-12-20T10:02:00.000Z', lastMessage: { messageId: 'mine-2' } });
    expect(server.reads.list).toBe(1);
    cleanup();
  });

  it.each([
    ['목록 첫 쪽에 없는 방', { rooms: [roomItem('room-2', 0, 'z', '2026-12-20T10:00:30.000Z')], viewer: true }],
    ['내 계정을 모르는 캐시', { rooms: [roomItem('room-1', 0, 'b-0', '2026-12-20T10:00:00.000Z')], viewer: false }],
    ['더 늦은 마지막 메시지가 이미 있는 방(순서가 뒤바뀐 이벤트)', { rooms: [roomItem('room-1', 0, 'b-9', '2026-12-20T10:09:00.000Z')], viewer: true }],
  ])('%s 은 목록을 다시 받는다', async (_name, { rooms, viewer }) => {
    const server: Server = { messages: [chatMessage('b-0', '2026-12-20T10:00:00.000Z')], rooms, reads: {} };
    const { settle, cleanup } = await mountRoom(server, { list: true, viewer });

    listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z'));
    await settle();

    expect(server.reads.list).toBe(2);
    cleanup();
  });

  describe('그 방이 들어올 수 없는 목록', () => {
    const active = { limit: 50 };
    const matchOnly = { roomType: 'match', limit: 50 };
    const archivedContacts = { roomType: 'team_contact', status: 'archived', limit: 50 };
    const teamRoom = () => roomItem('room-1', 0, 'b-0', '2026-12-20T10:00:00.000Z');
    const contactRoom = (): V1ChatRoom => ({ ...teamRoom(), roomType: 'team_contact' });

    /** Mounts the given lists and returns how often each one was read again for the event. */
    async function rereadsAfter(lists: Array<[object, V1ChatRoom[]]>, payload: unknown) {
      const { useV1ChatListSocket } = await import('./use-v1-realtime-socket');
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      queryClient.setQueryData(v1Keys.authMe(), { user: { id: me.userId } });
      const reads = lists.map(() => 0);
      const stops = lists.map(([filters, items], index) => new QueryObserver(queryClient, {
        queryKey: [...v1Keys.chatRooms(), 'list', filters],
        queryFn: async (): Promise<CursorPage<V1ChatRoom>> => { reads[index] += 1; return { items: [...items], nextCursor: null }; },
      }).subscribe(() => {}));
      const { unmount } = renderHook(() => useV1ChatListSocket(), { wrapper: createWrapper(queryClient) });
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));

      listeners['chat:message'](payload);
      await new Promise((resolve) => setTimeout(resolve, 20));
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));

      unmount();
      stops.forEach((stop) => stop());
      queryClient.clear();
      return reads.map((count) => count - 1);
    }
    const sent = () => event('b-1', '2026-12-20T10:01:00.000Z');

    it('다른 종류만 담는 필터 목록은 다시 받지 않는다', async () => {
      expect(await rereadsAfter([[active, [teamRoom()]], [matchOnly, []], [archivedContacts, []]], sent())).toEqual([0, 0, 0]);
    });

    it('진행 중 목록에 있는 컨택 방의 메시지는 종료된 컨택 목록을 다시 받지 않는다', async () => {
      expect(await rereadsAfter([[active, [contactRoom()]], [archivedContacts, []]], sent())).toEqual([0, 0]);
    });

    it('컨택 방의 시스템 줄은 방이 닫혔을 수 있어 종료된 컨택 목록을 다시 받는다', async () => {
      const line = event('s-1', '2026-12-20T10:01:00.000Z', { messageType: 'system' });
      expect((await rereadsAfter([[active, [contactRoom()]], [archivedContacts, []]], line))[1]).toBe(1);
    });

    it('어느 목록에도 없어 종류를 모르면 필터 목록을 한 번 다시 받는다', async () => {
      expect(await rereadsAfter([[matchOnly, []]], sent())).toEqual([1]);
    });
  });

  describe('끝난 매치 묶음 목록', () => {
    const endedKey = [...v1Keys.chatRooms(), 'list', { section: 'ended', limit: 50 }];
    async function mountEnded(rooms: V1ChatRoom[]) {
      const { useV1ChatListSocket } = await import('./use-v1-realtime-socket');
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      queryClient.setQueryData(v1Keys.authMe(), { user: { id: me.userId } });
      let reads = 0;
      const observer = new QueryObserver(queryClient, {
        queryKey: endedKey,
        queryFn: async (): Promise<CursorPage<V1ChatRoom>> => { reads += 1; return { items: [...rooms], nextCursor: null }; },
      });
      const stop = observer.subscribe(() => {});
      const { unmount } = renderHook(() => useV1ChatListSocket(), { wrapper: createWrapper(queryClient) });
      await waitFor(() => expect(reads).toBe(1));
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      const ids = () => queryClient.getQueryData<CursorPage<V1ChatRoom>>(endedKey)?.items.map((item) => item.roomId);
      return { ids, reads: () => reads, cleanup: () => { unmount(); stop(); queryClient.clear(); } };
    }

    it('새 메시지가 온 방은 묶음 캐시에서 빠지고(위 목록으로 올라가므로) 묶음을 다시 받지 않는다', async () => {
      const { ids, reads, cleanup } = await mountEnded([roomItem('room-1', 0, 'b-0', '2026-12-10T10:00:00.000Z'), roomItem('room-2', 0, 'c-0', '2026-12-09T10:00:00.000Z')]);

      listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z'));
      await waitFor(() => expect(ids()).toEqual(['room-2']));

      expect(reads()).toBe(1);
      cleanup();
    });

    it('묶음에 없는 방의 메시지는 묶음을 건드리지도 다시 받지도 않는다', async () => {
      const { ids, reads, cleanup } = await mountEnded([roomItem('room-2', 0, 'c-0', '2026-12-09T10:00:00.000Z')]);

      listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z'));
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(ids()).toEqual(['room-2']);
      expect(reads()).toBe(1);
      cleanup();
    });

    it('새 메시지가 온 방은 맞는 종류의 진행 중 목록 맨 위로 옮기고 묶음 개수를 줄인다(다른 종류 목록은 그대로)', async () => {
      const { useV1ChatListSocket } = await import('./use-v1-realtime-socket');
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      queryClient.setQueryData(v1Keys.authMe(), { user: { id: me.userId } });
      const page = (items: V1ChatRoom[], endedCount: number) => ({ items, nextCursor: null, endedCount });
      const keyOf = (filters: object) => [...v1Keys.chatRooms(), 'list', filters];
      const matchRoom: V1ChatRoom = { ...roomItem('room-1', 0, 'b-0', '2026-12-10T10:00:00.000Z'), roomType: 'match' };
      const live = roomItem('room-9', 0, 'z-0', '2026-12-20T09:00:00.000Z');
      queryClient.setQueryData(endedKey, page([matchRoom], 1));
      queryClient.setQueryData(keyOf({ section: 'active', limit: 50 }), page([live], 3));
      queryClient.setQueryData(keyOf({ roomType: 'match', section: 'active', limit: 50 }), page([], 1));
      queryClient.setQueryData(keyOf({ roomType: 'team', section: 'active', limit: 50 }), page([live], 5));
      queryClient.setQueryData(keyOf({ limit: 50 }), { items: [live], nextCursor: null });
      const { unmount } = renderHook(() => useV1ChatListSocket(), { wrapper: createWrapper(queryClient) });
      const read = (filters: object) => queryClient.getQueryData<V1ChatRoomList>(keyOf(filters));

      listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z', { content: '후기 올렸어요' }));

      const moved = { unreadCount: 1, lastMessageAt: '2026-12-20T10:01:00.000Z', lastMessage: { messageId: 'b-1', contentPreview: '후기 올렸어요', sentAt: '2026-12-20T10:01:00.000Z' } };
      expect(read({ section: 'active', limit: 50 })).toMatchObject({ endedCount: 2 });
      expect(read({ section: 'active', limit: 50 })?.items.map((item) => item.roomId)).toEqual(['room-1', 'room-9']);
      expect(read({ section: 'active', limit: 50 })?.items[0]).toMatchObject(moved);
      expect(read({ roomType: 'match', section: 'active', limit: 50 })).toMatchObject({ endedCount: 0, items: [moved] });
      expect(read({ limit: 50 })?.items.map((item) => item.roomId)).toEqual(['room-1', 'room-9']);
      expect(read({ roomType: 'team', section: 'active', limit: 50 })).toMatchObject({ endedCount: 5 });
      expect(read({ roomType: 'team', section: 'active', limit: 50 })?.items.map((item) => item.roomId)).toEqual(['room-9']);
      unmount();
      queryClient.clear();
    });

    describe('여러 쪽을 받아 둔 진행 중 목록', () => {
      const pagedKey = [...v1Keys.chatRooms(), 'list', { section: 'active', limit: 50, paged: true }];
      async function mountPaged() {
        const { useV1ChatListSocket } = await import('./use-v1-realtime-socket');
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
        queryClient.setQueryData(v1Keys.authMe(), { user: { id: me.userId } });
        const quiet = (roomId: string) => roomItem(roomId, 0, `${roomId}-0`, '2026-12-20T09:00:00.000Z');
        const page = (ids: string[], cursor: string) => ({ items: ids.map(quiet), nextCursor: null, pageInfo: { nextCursor: cursor, hasNext: true }, endedCount: 3 });
        queryClient.setQueryData(pagedKey, { pages: [page(['room-8', 'room-9'], 'room-9'), page(['room-1', 'room-2'], 'room-2')], pageParams: [null, 'room-9'] });
        const { unmount } = renderHook(() => useV1ChatListSocket(), { wrapper: createWrapper(queryClient) });
        const pages = () => queryClient.getQueryData<{ pages: V1ChatRoomList[] }>(pagedKey)?.pages;
        return {
          queryClient, pages,
          ids: () => pages()?.map((item) => item.items.map((row) => row.roomId)),
          marked: () => queryClient.getQueryState(pagedKey)?.isInvalidated,
          cleanup: () => { unmount(); queryClient.clear(); },
        };
      }

      it('뒤쪽 방에 온 메시지는 그 방을 첫 쪽 맨 위로 옮기고 목록을 다시 받지 않는다', async () => {
        const { ids, pages, marked, cleanup } = await mountPaged();

        listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z', { content: '안녕하세요' }));

        expect(ids()).toEqual([['room-1', 'room-8', 'room-9'], ['room-2']]);
        expect(pages()?.[0].items[0]).toMatchObject({ unreadCount: 1, lastMessage: { messageId: 'b-1', contentPreview: '안녕하세요' } });
        expect(marked()).toBe(false);
        cleanup();
      });

      it('다음 쪽이 이어질 자리의 방이 맨 위로 가면 목록을 다시 받게 표시한다', async () => {
        const { ids, marked, cleanup } = await mountPaged();

        listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z', { roomId: 'room-2' }));

        expect(ids()).toEqual([['room-2', 'room-8', 'room-9'], ['room-1']]);
        expect(marked()).toBe(true);
        cleanup();
      });

      it('화면에 없는 목록이 다음 쪽을 받는 중에 메시지가 오면, 그 응답이 늦게 와도 다시 받을 표시가 남는다', async () => {
        const { queryClient, ids, marked, cleanup } = await mountPaged();
        let answer = (_page: unknown) => {};
        const landed = queryClient.fetchQuery({ queryKey: pagedKey, staleTime: 0, queryFn: () => new Promise((resolve) => { answer = resolve; }) });
        await waitFor(() => expect(queryClient.isFetching()).toBe(1));

        listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z'));
        answer({ pages: [], pageParams: [] });
        await landed;

        expect(marked()).toBe(true);
        expect(ids()).toEqual([['room-8', 'room-9'], ['room-1', 'room-2']]);
        cleanup();
      });

      it('화면에 없는 목록에 남은 다시 받을 표시는 목록에 있는 방의 메시지가 뒤이어 와도 지워지지 않는다', async () => {
        const { marked, cleanup } = await mountPaged();
        listeners['chat:message'](event('n-1', '2026-12-20T10:01:00.000Z', { roomId: 'room-new' }));
        expect(marked()).toBe(true);

        listeners['chat:message'](event('b-1', '2026-12-20T10:02:00.000Z'));

        expect(marked()).toBe(true);
        cleanup();
      });

      it('끝난 매치 묶음에서 올라오는 방은 첫 쪽 맨 위에 넣고 첫 쪽의 묶음 개수를 줄인다', async () => {
        const { queryClient, ids, pages, cleanup } = await mountPaged();
        queryClient.setQueryData(endedKey, { items: [roomItem('room-5', 0, 'e-0', '2026-12-10T10:00:00.000Z')], nextCursor: null });

        listeners['chat:message'](event('b-1', '2026-12-20T10:01:00.000Z', { roomId: 'room-5' }));

        expect(ids()).toEqual([['room-5', 'room-8', 'room-9'], ['room-1', 'room-2']]);
        expect(pages()?.map((item) => item.endedCount)).toEqual([2, 3]);
        cleanup();
      });
    });
  });
});
