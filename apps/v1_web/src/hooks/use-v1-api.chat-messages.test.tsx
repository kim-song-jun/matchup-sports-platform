import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { flattenChatPages, olderChatPageCursor, type ChatMessagePages } from '@/lib/chat-message-pages';
import { v1Keys } from '@/lib/query-keys';
import { chatMessagesPage } from '@/test/msw/handlers';
import type { V1ChatMessage, V1ChatRoomDetail } from '@/types/api';
import { useV1ChatMessages, useV1UpdateMyChatRoom } from './use-v1-api';

/** The room on the "server", newest first, and every messages request it answered. */
const room: { messages: V1ChatMessage[]; requests: URLSearchParams[] } = { messages: [], requests: [] };

const server = setupServer(
  http.get('*/api/v1/chat/rooms/room-1/messages', ({ request }) => {
    const params = new URL(request.url).searchParams;
    room.requests.push(params);
    return HttpResponse.json({ status: 'success', data: chatMessagesPage(room.messages, params), timestamp: '2026-12-21T00:00:00.000Z' });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function messages(from: number, to: number): V1ChatMessage[] {
  const list: V1ChatMessage[] = [];
  for (let n = to; n >= from; n -= 1) {
    list.push({
      messageId: `m${String(n).padStart(3, '0')}`,
      sender: { userId: 'user-b', displayName: '비', profileImageUrl: null },
      content: `메시지 ${n}`,
      status: 'sent',
      sentAt: new Date(Date.UTC(2026, 11, 20, 0, n)).toISOString(),
      mine: false,
    });
  }
  return list;
}

function mount(limit = 3) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(() => useV1ChatMessages('room-1', limit), { wrapper });
  // The cache is settled when a fetch resolves; the hook's rendered result follows a tick later.
  const cached = () => client.getQueryData<ChatMessagePages>(v1Keys.chatMessagePages('room-1', limit));
  const hasOlder = () => {
    const last = cached()?.pages.at(-1);
    return last ? olderChatPageCursor(last) !== undefined : false;
  };
  return { client, hook, cached, hasOlder };
}

const loadedIds = (data: Parameters<typeof flattenChatPages>[0]) => flattenChatPages(data).map((item) => item.messageId);
const describeRequest = (params: URLSearchParams) => Object.fromEntries(params.entries());

beforeEach(() => {
  room.messages = messages(1, 8);
  room.requests = [];
});

describe('useV1ChatMessages', () => {
  it('opens on the newest page and loads each older page with cursor + direction=before until the beginning', async () => {
    const { client, hook, cached, hasOlder } = mount();
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    expect(loadedIds(cached())).toEqual(['m006', 'm007', 'm008']);
    expect(hasOlder()).toBe(true);

    await act(async () => { await hook.result.current.fetchNextPage(); });
    await act(async () => { await hook.result.current.fetchNextPage(); });

    expect(loadedIds(cached())).toEqual(['m001', 'm002', 'm003', 'm004', 'm005', 'm006', 'm007', 'm008']);
    expect(hasOlder()).toBe(false);
    expect(room.requests.map(describeRequest)).toEqual([
      { limit: '3' },
      { limit: '3', cursor: 'm006', direction: 'before' },
      { limit: '3', cursor: 'm003', direction: 'before' },
    ]);
    client.clear();
  });

  it('refetches with one request when the new newest page reaches the loaded ones, keeping every loaded message', async () => {
    const { client, hook, cached, hasOlder } = mount();
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    await act(async () => { await hook.result.current.fetchNextPage(); });
    await act(async () => { await hook.result.current.fetchNextPage(); });
    expect(cached()?.pages).toHaveLength(3);
    room.requests = [];

    // Two messages arrive while the room is refetched (a send, a resync).
    room.messages = messages(1, 10);
    await act(async () => { await hook.result.current.refetch(); });

    expect(loadedIds(cached())).toEqual(messages(1, 10).map((item) => item.messageId).reverse());
    expect(room.requests.map(describeRequest)).toEqual([{ limit: '3' }]);
    expect(cached()?.pages).toHaveLength(3);
    expect(hasOlder()).toBe(false);
    client.clear();
  });

  it('keeps the rest of the old newest page when the fresh one overlaps it: the next page starts at the fresh oldest', async () => {
    const { client, hook, cached, hasOlder } = mount();
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    await act(async () => { await hook.result.current.fetchNextPage(); });
    // [m008, m007, m006], [m005, m004, m003] — m001 and m002 are still on the server.
    expect(cached()?.pages.map((page) => page.items.map((item) => item.messageId))).toEqual([['m008', 'm007', 'm006'], ['m005', 'm004', 'm003']]);
    room.requests = [];

    room.messages = messages(1, 10);
    await act(async () => { await hook.result.current.refetch(); });

    // The fresh page [m010, m009, m008] is followed by m007..m003 cut from the cache, cursor m008 — not the old m006.
    expect(cached()?.pages.map((page) => page.items.map((item) => item.messageId))).toEqual([['m010', 'm009', 'm008'], ['m007', 'm006', 'm005', 'm004', 'm003']]);
    expect(cached()?.pageParams).toEqual([null, 'm008']);
    expect(room.requests.map(describeRequest)).toEqual([{ limit: '3' }]);
    expect(hasOlder()).toBe(true);
    client.clear();
  });

  it('reads the messages between with direction=after when more arrived than a page holds, keeping every loaded page', async () => {
    const { client, hook, cached, hasOlder } = mount();
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    await act(async () => { await hook.result.current.fetchNextPage(); });
    expect(loadedIds(cached())).toEqual(['m003', 'm004', 'm005', 'm006', 'm007', 'm008']);
    const olderPage = cached()?.pages[1];
    room.requests = [];

    // Seven new messages: the new newest page (m015..m013) does not reach the loaded m008.
    room.messages = messages(1, 15);
    await act(async () => { await hook.result.current.refetch(); });

    expect(loadedIds(cached())).toEqual(messages(3, 15).map((item) => item.messageId).reverse());
    expect(room.requests.map(describeRequest)).toEqual([
      { limit: '3' },
      { limit: '3', cursor: 'm008', direction: 'after' },
      { limit: '3', cursor: 'm011', direction: 'after' },
    ]);
    // The older page is the same page: nothing scrolled up to is dropped or re-cut.
    expect(cached()?.pages).toHaveLength(2);
    expect(cached()?.pages[1]).toEqual(olderPage);
    expect(hasOlder()).toBe(true);

    await act(async () => { await hook.result.current.fetchNextPage(); });
    expect(loadedIds(cached())?.[0]).toBe('m001');
    expect(room.requests.map(describeRequest).at(-1)).toEqual({ limit: '3', cursor: 'm003', direction: 'before' });
    client.clear();
  });
});

describe('useV1UpdateMyChatRoom', () => {
  const detail = { roomId: 'room-1', roomType: 'team', me: { lastReadMessageId: null, pinned: false, mutedUntil: null } } as unknown as V1ChatRoomDetail;

  async function markRead(client: QueryClient) {
    server.use(http.patch('*/api/v1/chat/rooms/room-1/me', () => HttpResponse.json({
      status: 'success', data: { roomId: 'room-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: 'm008' }, timestamp: '2026-12-21T00:00:00.000Z',
    })));
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const hook = renderHook(() => useV1UpdateMyChatRoom(), { wrapper });
    await act(async () => { await hook.result.current.mutateAsync({ roomId: 'room-1', lastReadMessageId: 'm008', automatic: true }); });
  }

  it('updates the read position of a loaded room detail', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(v1Keys.chatRoom('room-1'), detail);

    await markRead(client);

    expect(client.getQueryData<V1ChatRoomDetail>(v1Keys.chatRoom('room-1'))?.me.lastReadMessageId).toBe('m008');
    client.clear();
  });

  it('zeroes that room\'s unread count on every cached list, whether it is one page or the pages of a group', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const row = (roomId: string) => ({ roomId, unreadCount: 3 });
    const single = [...v1Keys.chatRooms(), 'list', { section: 'active', limit: 50 }] as const;
    const paged = [...v1Keys.chatRooms(), 'list', { section: 'ended', limit: 50 }] as const;
    client.setQueryData(single, { items: [row('room-1'), row('room-2')], pageInfo: { nextCursor: null, hasNext: false } });
    client.setQueryData(paged, {
      pages: [{ items: [row('room-2')], pageInfo: { nextCursor: 'room-2', hasNext: true } }, { items: [row('room-1')], pageInfo: { nextCursor: null, hasNext: false } }],
      pageParams: [null, 'room-2'],
    });

    await markRead(client);

    expect(client.getQueryData<{ items: Array<ReturnType<typeof row>> }>(single)?.items).toEqual([{ roomId: 'room-1', unreadCount: 0 }, row('room-2')]);
    expect(client.getQueryData<{ pages: Array<{ items: Array<ReturnType<typeof row>> }> }>(paged)?.pages.map((item) => item.items)).toEqual([[row('room-2')], [{ roomId: 'room-1', unreadCount: 0 }]]);
    client.clear();
  });

  it('leaves a room detail whose last read failed (lost access) failed, instead of reopening it with old data', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(v1Keys.chatRoom('room-1'), detail);
    await client.prefetchQuery({ queryKey: v1Keys.chatRoom('room-1'), queryFn: () => Promise.reject(new Error('팀 멤버만 볼 수 있어요.')) });
    expect(client.getQueryState(v1Keys.chatRoom('room-1'))?.status).toBe('error');

    await markRead(client);

    expect(client.getQueryState(v1Keys.chatRoom('room-1'))?.status).toBe('error');
    client.clear();
  });
});
