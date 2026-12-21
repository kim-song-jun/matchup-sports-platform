import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_FULL_READ_MAX_AGE_MS } from '@/lib/chat-catch-up';
import { flattenChatPages, type ChatMessagePages } from '@/lib/chat-message-pages';
import { createV1QueryClient } from '@/lib/query-client';
import { v1Keys } from '@/lib/query-keys';
import { chatMessagesPage } from '@/test/msw/handlers';
import { chatShareCardFixture, chatShareRoomSnapshot } from '@/test/msw/chat-share-cards';
import type { V1ChatMessage } from '@/types/api';
import { CHAT_MESSAGES_PAGE_SIZE, useV1ChatMessages, useV1ChatRooms } from './use-v1-api';
import { useV1ChatRoomSocket } from './use-v1-realtime-socket';

const socket = vi.hoisted(() => ({ listeners: new Map<string, Set<(payload: unknown) => void>>() }));
vi.mock('@/lib/v1-socket', () => ({
  getV1Socket: () => ({
    on: (event: string, listener: (payload: unknown) => void) => {
      const listeners = socket.listeners.get(event) ?? new Set();
      listeners.add(listener);
      socket.listeners.set(event, listeners);
    },
    off: (event: string, listener: (payload: unknown) => void) => socket.listeners.get(event)?.delete(listener),
  }),
}));

/** The room on the "server" (newest first), and each request it answered with its response size. */
const room: {
  messages: V1ChatMessage[];
  requests: Array<{ params: Record<string, string>; bytes: number }>;
  listRequests: number;
  failAfter: boolean;
  failOlder: boolean;
  /** The viewer's block version, sent on every page like ChatService.messages. */
  safetyVersion: string;
  /** Changes `safetyVersion` when the `request`-th request in `direction` arrives (1-based). */
  versionChange: { direction: 'after' | 'before'; request: number; version: string } | null;
  /** Holds `direction=before` responses (already read) until it resolves. */
  holdOlder: Promise<void> | null;
  /** Answers this many next requests with 503 CHAT_SAFETY_CHANGING (blocks kept changing during the read). */
  safetyChanging: number;
} = { messages: [], requests: [], listRequests: 0, failAfter: false, failOlder: false, safetyVersion: '0.0', versionChange: null, holdOlder: null, safetyChanging: 0 };

const timestamp = '2026-12-21T00:00:00.000Z';
const server = setupServer(
  http.get('*/api/v1/chat/rooms/room-1/messages', async ({ request }) => {
    const params = new URL(request.url).searchParams;
    if (room.safetyChanging > 0) {
      room.safetyChanging -= 1;
      room.requests.push({ params: Object.fromEntries(params.entries()), bytes: 0 });
      return HttpResponse.json({ status: 'error', statusCode: 503, code: 'CHAT_SAFETY_CHANGING', message: 'changing', timestamp }, { status: 503 });
    }
    if (room.failOlder && params.get('direction') === 'before') {
      room.requests.push({ params: Object.fromEntries(params.entries()), bytes: 0 });
      return HttpResponse.json({ status: 'error', statusCode: 503, code: 'UNAVAILABLE', message: 'down', timestamp }, { status: 503 });
    }
    if (room.failAfter && params.get('direction') === 'after') {
      room.requests.push({ params: Object.fromEntries(params.entries()), bytes: 0 });
      // An API that predates `receiptsFrom` rejects it (forbidNonWhitelisted): a 4xx, which the app never retries.
      return HttpResponse.json({ status: 'error', statusCode: 400, code: 'VALIDATION_FAILED', message: 'property receiptsFrom should not exist', timestamp }, { status: 400 });
    }
    const change = room.versionChange;
    if (change && params.get('direction') === change.direction
      && room.requests.filter((request) => request.params.direction === change.direction).length + 1 === change.request) {
      room.safetyVersion = change.version;
    }
    const page = chatMessagesPage(room.messages, params);
    const versioned = { ...page, safetyVersion: room.safetyVersion };
    const body = JSON.stringify({ status: 'success', data: versioned, timestamp });
    room.requests.push({ params: Object.fromEntries(params.entries()), bytes: new TextEncoder().encode(body).length });
    if (params.get('direction') === 'before' && room.holdOlder) await room.holdOlder;
    return new HttpResponse(body, { headers: { 'content-type': 'application/json' } });
  }),
  http.get('*/api/v1/chat/rooms/room-1', () => HttpResponse.json({ status: 'success', data: { roomId: 'room-1' }, timestamp })),
  http.get('*/api/v1/chat/rooms', () => {
    room.listRequests += 1;
    return HttpResponse.json({ status: 'success', data: { items: [], pageInfo: { hasNext: false, nextCursor: null } }, timestamp });
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

const id = (n: number) => `m${String(n).padStart(4, '0')}`;
/** Messages `from`..`to` newest first, every third one the viewer's; a realistic one-line body. */
function messages(from: number, to: number, unreadCount = 0): V1ChatMessage[] {
  const list: V1ChatMessage[] = [];
  for (let n = to; n >= from; n -= 1) {
    const mine = n % 3 === 0;
    list.push({
      messageId: id(n),
      sender: mine
        ? { userId: 'user-a', displayName: '나', profileImageUrl: null }
        : { userId: 'user-b', displayName: '김비', profileImageUrl: '/uploads/profiles/user-b.webp' },
      messageType: 'text',
      systemEventType: null,
      content: `토요일 7시 구장 예약했어요. 늦지 않게 와 주세요 (${n})`,
      imageUrl: null,
      shareCard: null,
      file: null,
      status: 'sent',
      sentAt: new Date(Date.UTC(2026, 11, 20, 0, 0, n)).toISOString(),
      mine,
      clientMessageId: mine ? `client-${n}` : null,
      unreadCount: mine ? unreadCount : 0,
    });
  }
  return list;
}

const clients: QueryClient[] = [];
const setVisibility = (state: DocumentVisibilityState) => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
function emit(event: string, payload: unknown = undefined) {
  act(() => { for (const listener of socket.listeners.get(event) ?? []) listener(payload); });
}
function returnToTab() {
  setVisibility('visible');
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

/** An open room with `pages` pages loaded, as the chat screen holds it. */
async function openRoom(pages: number) {
  // The app's defaults: no TanStack focus refetch, so tab return reaches the server only through the resync.
  const client = createV1QueryClient();
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(() => {
    useV1ChatRoomSocket('room-1');
    useV1ChatRooms();
    return useV1ChatMessages('room-1');
  }, { wrapper });
  await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
  for (let page = 1; page < pages; page += 1) {
    await act(async () => { await hook.result.current.fetchNextPage(); });
  }
  const cached = () => client.getQueryData<ChatMessagePages>(v1Keys.chatMessagePages('room-1', CHAT_MESSAGES_PAGE_SIZE));
  expect(cached()?.pages).toHaveLength(pages);
  await waitFor(() => expect(room.listRequests).toBe(1));
  room.requests = [];
  room.listRequests = 0;
  return { client, hook, cached };
}

const loadedIds = (data: ChatMessagePages | undefined) => flattenChatPages(data).map((item) => item.messageId);
const idle = (client: QueryClient) => waitFor(() => expect(client.isFetching()).toBe(0), { timeout: 3000 });
/** Waits out the resync debounce (1s) and the requests it starts. */
async function settleResync(client: QueryClient, requests: number) {
  await waitFor(() => expect(room.requests.length).toBeGreaterThanOrEqual(requests), { timeout: 3000 });
  await idle(client);
  // A re-read runs outside TanStack's fetch and writes the pages once its last response is handled.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  await idle(client);
}

beforeEach(() => {
  room.messages = messages(1, 200);
  room.requests = [];
  room.listRequests = 0;
  room.failAfter = false;
  room.failOlder = false;
  room.safetyVersion = '0.0';
  room.versionChange = null;
  room.holdOlder = null;
  room.safetyChanging = 0;
});
afterEach(() => {
  for (const client of clients) client.clear();
  clients.length = 0;
  socket.listeners.clear();
  vi.restoreAllMocks();
});

describe('채팅 증분 동기화 — 탭 복귀·재연결', () => {
  it('세 쪽을 불러온 방에 새 메시지가 하나 오고 탭으로 돌아오면, 그 뒤만 한 번 받아 붙이고 불러온 쪽은 그대로 둔다', async () => {
    const { client, cached } = await openRoom(3);
    const olderPages = cached()?.pages.slice(1);
    room.messages = messages(1, 201);

    returnToTab();
    await settleResync(client, 1);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(51) }]);
    expect(loadedIds(cached())).toEqual(messages(51, 201).map((item) => item.messageId).reverse());
    expect(cached()?.pages).toHaveLength(3);
    expect(cached()?.pages.slice(1)).toEqual(olderPages);
    // Tab return leaves the room list to its own focus refresh.
    expect(room.listRequests).toBe(0);
  });

  it('같은 탭 복귀를 증분 없이 전부 다시 읽을 때보다 받는 양이 크게 준다(요청 1건 대 1건)', async () => {
    const { client, hook } = await openRoom(3);
    room.messages = messages(1, 201);
    await act(async () => { await hook.result.current.refetch(); });
    const full = room.requests.map((request) => request.bytes);
    room.requests = [];

    room.messages = messages(1, 202);
    returnToTab();
    await settleResync(client, 1);
    const caughtUp = room.requests.map((request) => request.bytes);

    expect(full).toHaveLength(1);
    expect(caughtUp).toHaveLength(1);
    // The answer also carries a read count per own message of the three loaded pages (at most 100 of them).
    expect(caughtUp[0] * 5).toBeLessThan(full[0]);
  });

  it('안 읽힌 내 메시지가 있으면 같은 요청으로 읽음 수를 받아 고친다', async () => {
    room.messages = messages(1, 200, 2);
    const { client, cached } = await openRoom(1);
    const oldestUnreadMine = cached()?.pages[0].items.filter((item) => item.mine).at(-1)?.messageId;
    // Everyone read up to m0200 except one reader, who read up to m0180.
    room.messages = messages(1, 201).map((item) => (item.mine && item.messageId > id(180) ? { ...item, unreadCount: 1 } : item));

    returnToTab();
    await settleResync(client, 1);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50', cursor: id(200), direction: 'after', receiptsFrom: oldestUnreadMine },
    ]);
    const counts = Object.fromEntries(flattenChatPages(cached()).filter((item) => item.mine).map((item) => [item.messageId, item.unreadCount]));
    expect(counts[id(180)]).toBe(0);
    expect(counts[id(198)]).toBe(1);
    expect(counts[id(153)]).toBe(0);
    expect(loadedIds(cached()).at(-1)).toBe(id(201));
  });

  it('위로 올려 불러온 이전 쪽의 내 메시지도 같은 요청으로 읽음 수를 받아 고친다', async () => {
    room.messages = messages(1, 200, 2);
    const { client, cached } = await openRoom(3);
    const pagesBefore = cached()?.pages.map((page) => page.pageInfo);
    // Everyone read up to m0120; the messages after it still wait on one reader.
    room.messages = messages(1, 201).map((item) => (item.mine ? { ...item, unreadCount: item.messageId > id(120) ? 1 : 0 } : item));

    returnToTab();
    await settleResync(client, 1);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(51) }]);
    const counts = Object.fromEntries(flattenChatPages(cached()).filter((item) => item.mine).map((item) => [item.messageId, item.unreadCount]));
    // Oldest page, middle page and newest page.
    expect([counts[id(60)], counts[id(99)], counts[id(120)], counts[id(123)], counts[id(150)], counts[id(153)]]).toEqual([0, 0, 0, 1, 1, 1]);
    expect(cached()?.pages.map((page) => page.pageInfo)).toEqual(pagesBefore);
  });

  it('불러온 내 메시지가 100개를 넘으면 가장 새 100개의 읽음 수만 묻고, 증분은 그래도 요청 한 번으로 끝난다', async () => {
    const allMine = (list: V1ChatMessage[], unreadCount: number) => list.map((item) => ({ ...item, mine: true, unreadCount }));
    room.messages = allMine(messages(1, 400), 2);
    const { client, cached } = await openRoom(4);
    room.messages = allMine(messages(1, 401), 0);

    returnToTab();
    await settleResync(client, 1);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50', cursor: id(400), direction: 'after', receiptsFrom: id(301) }]);
    const counts = Object.fromEntries(flattenChatPages(cached()).map((item) => [item.messageId, item.unreadCount]));
    expect(counts[id(301)]).toBe(0);
    expect(counts[id(400)]).toBe(0);
    // Past the newest 100 own messages the counts wait for the next full re-read.
    expect(counts[id(300)]).toBe(2);
  });

  it('재연결하면 메시지는 증분으로, 방 목록은 한 번 다시 받는다', async () => {
    const { client, cached } = await openRoom(2);
    room.messages = messages(1, 203);

    emit('connect');
    await settleResync(client, 1);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(102) }]);
    expect(loadedIds(cached()).slice(-3)).toEqual([id(201), id(202), id(203)]);
    expect(room.listRequests).toBe(1);
  });

  it('밀린 메시지가 세 쪽을 넘으면 증분을 멈추고 가장 새 쪽부터 다시 읽어 빈틈 없이 잇는다', async () => {
    const { client, cached } = await openRoom(2);
    const olderPage = cached()?.pages[1];
    room.messages = messages(1, 400);

    returnToTab();
    await settleResync(client, 4);

    const params = room.requests.map((request) => request.params);
    expect(params.slice(0, 4)).toEqual([
      { limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(102) },
      { limit: '50', cursor: id(250), direction: 'after' },
      { limit: '50', cursor: id(300), direction: 'after' },
      { limit: '50' },
    ]);
    expect(loadedIds(cached())).toEqual(messages(101, 400).map((item) => item.messageId).reverse());
    expect(cached()?.pages[1]).toEqual(olderPage);
  });

  it('증분 요청이 실패하면(receiptsFrom 을 모르는 옛 서버의 400) 가장 새 쪽을 다시 읽는다', async () => {
    const { client, cached } = await openRoom(2);
    room.messages = messages(1, 201);
    room.failAfter = true;

    returnToTab();
    await settleResync(client, 2);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(102) },
      { limit: '50' },
    ]);
    expect(loadedIds(cached()).at(-1)).toBe(id(201));
  });

  it('마지막으로 전부 읽은 지 오래됐으면 증분 대신 불러온 메시지를 서버에서 처음부터 다시 읽는다', async () => {
    const { client } = await openRoom(1);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + CHAT_FULL_READ_MAX_AGE_MS);
    room.messages = messages(1, 201);

    returnToTab();
    await settleResync(client, 2);

    // Down to the oldest loaded message (m0151).
    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(152), direction: 'before' },
    ]);
  });

  it('5분이 지나면 불러온 쪽을 캐시 없이 서버 쪽으로 통째로 바꿔, 이전 쪽의 숨김 처리도 반영하고 그 뒤로는 다시 증분이다', async () => {
    const { client, cached } = await openRoom(3);
    const openedAt = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(openedAt + CHAT_FULL_READ_MAX_AGE_MS);
    // Moderation hid a message in the oldest loaded page.
    room.messages = messages(1, 201).map((item) => (item.messageId === id(60) ? { ...item, status: 'hidden', content: null } : item));

    returnToTab();
    await settleResync(client, 4);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(152), direction: 'before' },
      { limit: '50', cursor: id(102), direction: 'before' },
      { limit: '50', cursor: id(52), direction: 'before' },
    ]);
    // The loaded history ends where it did (m0051): the last page is cut there, not 49 messages older.
    expect(loadedIds(cached())).toEqual(messages(51, 201).map((item) => item.messageId).reverse());
    expect(cached()?.pages.at(-1)?.pageInfo).toEqual({ hasNext: true, nextCursor: id(51) });
    expect(flattenChatPages(cached()).find((item) => item.messageId === id(60))).toMatchObject({ status: 'hidden', content: null });
    room.requests = [];

    clock.mockReturnValue(openedAt + CHAT_FULL_READ_MAX_AGE_MS + 60_000);
    room.messages = messages(1, 202);
    returnToTab();
    await settleResync(client, 1);
    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50', cursor: id(201), direction: 'after', receiptsFrom: id(51) }]);
  });

  it('증분으로 100개 넘게 커진 가장 새 쪽의 오래된 부분에 숨김이 생겨도, 다시 읽으면 사라지고 불러온 이전 대화는 남는다', async () => {
    const { client, cached } = await openRoom(2);
    const openedAt = Date.now();
    room.messages = messages(1, 310);
    returnToTab();
    await settleResync(client, 3);
    expect(cached()?.pages[0].items.length).toBeGreaterThan(100);
    room.requests = [];

    vi.spyOn(Date, 'now').mockReturnValue(openedAt + CHAT_FULL_READ_MAX_AGE_MS);
    room.messages = messages(1, 310).map((item) => (item.messageId === id(160) ? { ...item, status: 'hidden', content: null } : item));
    returnToTab();
    await settleResync(client, 5);

    expect(room.requests.map((request) => request.params.cursor ?? null)).toEqual([null, id(261), id(211), id(161), id(111)]);
    expect(flattenChatPages(cached()).find((item) => item.messageId === id(160))).toMatchObject({ status: 'hidden', content: null });
    expect(loadedIds(cached())).toContain(id(101));
    expect(loadedIds(cached()).at(-1)).toBe(id(310));
  });

  it('다시 읽는 중에 탭 복귀가 또 오면 버리지 않고, 끝난 뒤 증분을 한 번 더 받아 그 사이 온 메시지를 붙인다', async () => {
    const { client, cached } = await openRoom(1);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + CHAT_FULL_READ_MAX_AGE_MS);
    room.messages = messages(1, 201);
    let release = () => {};
    room.holdOlder = new Promise((resolve) => { release = resolve; });

    returnToTab();
    await waitFor(() => expect(room.requests).toHaveLength(2), { timeout: 3000 });
    // Committed after the re-read's newest page was read; the socket that would have carried it was down.
    room.messages = messages(1, 202);
    returnToTab();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); });
    expect(room.requests).toHaveLength(2);
    room.holdOlder = null;
    release();
    await settleResync(client, 3);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); });

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(152), direction: 'before' },
      { limit: '50', cursor: id(201), direction: 'after', receiptsFrom: id(153) },
    ]);
    expect(loadedIds(cached()).at(-1)).toBe(id(202));
  });

  it('다시 읽을 길에 새 메시지가 세 쪽보다 많으면 다시 읽기를 접고 평소처럼 받아, 불러온 이전 대화를 버리지 않는다', async () => {
    const { client, cached } = await openRoom(1);
    const openedAt = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(openedAt + CHAT_FULL_READ_MAX_AGE_MS);
    room.messages = messages(1, 420);

    returnToTab();
    await settleResync(client, 9);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(371), direction: 'before' },
      { limit: '50', cursor: id(321), direction: 'before' },
      { limit: '50', cursor: id(271), direction: 'before' },
      { limit: '50' },
      { limit: '50', cursor: id(200), direction: 'after' },
      { limit: '50', cursor: id(250), direction: 'after' },
      { limit: '50', cursor: id(300), direction: 'after' },
      { limit: '50', cursor: id(350), direction: 'after' },
    ]);
    expect(loadedIds(cached())[0]).toBe(id(151));
    expect(loadedIds(cached()).at(-1)).toBe(id(420));
  });

  it('누가 늦게 들어와 이미 읽힌 내 메시지가 다시 안 읽음이 되면, 증분이 그 수도 고친다', async () => {
    const { client, cached } = await openRoom(1);
    room.messages = messages(1, 201, 1);

    returnToTab();
    await settleResync(client, 1);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(153) }]);
    expect(flattenChatPages(cached()).find((item) => item.messageId === id(153))?.unreadCount).toBe(1);
  });

  it('5분 다시 읽기 중 이전 쪽을 읽는 사이 차단이 바뀌면 다시 읽은 쪽을 저장하지 않고 방을 처음부터 다시 읽는다', async () => {
    const { client, cached } = await openRoom(2);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + CHAT_FULL_READ_MAX_AGE_MS);
    room.messages = messages(1, 201);
    room.versionChange = { direction: 'before', request: 1, version: '1.1766275200000' };

    returnToTab();
    await settleResync(client, 3);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(152), direction: 'before' },
      { limit: '50' },
    ]);
    expect(cached()?.pages).toHaveLength(1);
    expect(cached()?.pages[0].safetyVersion).toBe('1.1766275200000');
  });

  it('위로 올려 이전 쪽을 받을 때 차단이 바뀌었으면 그 쪽을 붙이지 않고 방을 처음부터 다시 읽는다', async () => {
    const { client, hook, cached } = await openRoom(1);
    room.safetyVersion = '1.1766275200000';

    await act(async () => { await hook.result.current.fetchNextPage(); });
    await settleResync(client, 2);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50', cursor: id(151), direction: 'before' },
      { limit: '50' },
    ]);
    expect(cached()?.pages).toHaveLength(1);
    expect(cached()?.pages[0].safetyVersion).toBe('1.1766275200000');
  });

  it('상태가 덧입혀지지 않은 공유 카드가 소켓으로 오면 가장 새 쪽만 다시 읽어 이 사람 기준 상태를 받고, 이전 쪽은 그대로 둔다', async () => {
    const { client, cached } = await openRoom(3);
    client.setQueryData(v1Keys.authMe(), { user: { id: 'user-a' } });
    const card = chatShareCardFixture('match', 'closing_soon');
    // From the other member (every third message is the viewer's).
    const [latest] = messages(202, 202);
    const shared: V1ChatMessage = { ...latest, messageType: 'share', content: '[공유]', shareCard: card };
    room.messages = [shared, ...messages(1, 200)];

    emit('chat:message', { ...shared, roomId: 'room-1', senderUserId: shared.sender.userId, shareCard: chatShareRoomSnapshot(card) });
    await waitFor(() => expect(room.requests).toHaveLength(1));
    await idle(client);

    // An ordinary refetch: the newest page from the server (its safetyVersion compared), older pages from the cache.
    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50' }]);
    expect(cached()?.pages[0].items[0]).toMatchObject({ messageId: id(202), shareCard: { live: card.live, viewer: card.viewer } });
    expect(cached()?.pages).toHaveLength(3);
    expect(loadedIds(cached())).toEqual([...messages(51, 200).map((item) => item.messageId).reverse(), id(202)]);
  });

  it('주소가 카드가 된 글도 소켓으로 오면 가장 새 쪽만 다시 읽고(전체를 비우지 않고), 이전 쪽은 그대로 둔다', async () => {
    const { client, cached } = await openRoom(3);
    client.setQueryData(v1Keys.authMe(), { user: { id: 'user-a' } });
    const card = chatShareCardFixture('tournament', 'closing_soon');
    const [latest] = messages(202, 202);
    // A pasted address stays a `text` message; only its card says what the address is.
    const pasted: V1ChatMessage = { ...latest, messageType: 'text', content: '/tournaments/tournament-1', shareCard: card };
    room.messages = [pasted, ...messages(1, 200)];

    emit('chat:message', { ...pasted, roomId: 'room-1', senderUserId: pasted.sender.userId, shareCard: chatShareRoomSnapshot(card) });
    await waitFor(() => expect(room.requests).toHaveLength(1));
    await idle(client);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50' }]);
    expect(cached()?.pages[0].items[0]).toMatchObject({ messageId: id(202), messageType: 'text', shareCard: { live: card.live, viewer: card.viewer } });
    expect(cached()?.pages).toHaveLength(3);
    expect(loadedIds(cached())).toEqual([...messages(51, 200).map((item) => item.messageId).reverse(), id(202)]);
  });

  it('차단이 계속 바뀌는 중이라 서버가 쪽을 주지 않으면(503) 캐시에 아무것도 쓰지 않고 1초 뒤 다시 읽는다', async () => {
    const { client, hook, cached } = await openRoom(1);
    room.messages = messages(1, 201);
    room.safetyChanging = 1;

    await act(async () => { await hook.result.current.refetch(); });
    await idle(client);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50' }, { limit: '50' }]);
    expect(loadedIds(cached()).at(-1)).toBe(id(201));
  });

  it('계속 503 이면 다시 읽기를 멈추고 실패를 보이며, 불러온 쪽은 그대로 둔다', async () => {
    const { client, hook, cached } = await openRoom(1);
    const before = cached();
    room.messages = messages(1, 201);
    room.safetyChanging = 10;

    await act(async () => { await hook.result.current.refetch(); });
    await idle(client);

    expect(hook.result.current.isError).toBe(true);
    expect(room.requests.length).toBeGreaterThan(1);
    expect(room.requests.length).toBeLessThan(10);
    expect(cached()).toBe(before);
  });

  it('다시 읽기가 실패하면 캐시를 그대로 두고 평소처럼 다시 받으며, 5분 창을 새로 열지 않아 다음 탭 복귀도 처음부터 다시 읽는다', async () => {
    const { client, cached } = await openRoom(2);
    const openedAt = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(openedAt + CHAT_FULL_READ_MAX_AGE_MS);
    room.messages = messages(1, 201);
    room.failOlder = true;

    returnToTab();
    await settleResync(client, 3);
    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(152), direction: 'before' },
      { limit: '50' },
    ]);
    expect(loadedIds(cached())).toEqual(messages(101, 201).map((item) => item.messageId).reverse());
    room.failOlder = false;
    room.requests = [];

    clock.mockReturnValue(openedAt + CHAT_FULL_READ_MAX_AGE_MS + 1000);
    returnToTab();
    await settleResync(client, 2);
    expect(room.requests.map((request) => request.params).slice(0, 2)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(152), direction: 'before' },
    ]);
  });

  it('증분 둘째 쪽에서 차단 버전이 바뀌어도 이어 붙이지 않고 방을 처음부터 다시 읽는다', async () => {
    const { client, cached } = await openRoom(1);
    room.messages = messages(1, 280);
    room.versionChange = { direction: 'after', request: 2, version: '1.1766275200000' };

    returnToTab();
    await settleResync(client, 3);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(153) },
      { limit: '50', cursor: id(250), direction: 'after' },
      { limit: '50' },
    ]);
    expect(cached()?.pages).toHaveLength(1);
    expect(cached()?.pages[0].safetyVersion).toBe('1.1766275200000');
  });

  it('끊긴 사이 차단이 바뀌었으면(놓친 안전 이벤트) 증분 응답의 차단 버전이 달라 방을 처음부터 다시 읽는다', async () => {
    const { client, cached } = await openRoom(2);
    expect(cached()?.pages[0].safetyVersion).toBe('0.0');
    // The viewer blocked user-b while offline: the server no longer returns user-b's messages.
    room.safetyVersion = '1.1766275200000';
    room.messages = messages(1, 201).filter((item) => item.mine);

    emit('connect');
    await settleResync(client, 2);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50', cursor: id(200), direction: 'after', receiptsFrom: id(102) },
      { limit: '50' },
    ]);
    expect(cached()?.pages).toHaveLength(1);
    expect(flattenChatPages(cached()).every((item) => item.mine)).toBe(true);
    expect(cached()?.pages[0].safetyVersion).toBe('1.1766275200000');
  });

  it('증분이 아닌 다시 읽기(보내기 뒤 등)도 차단 버전이 달라졌으면 이전 쪽까지 버리고 처음부터 다시 읽는다', async () => {
    const { client, hook, cached } = await openRoom(2);
    room.safetyVersion = '1.1766275200000';
    room.messages = messages(1, 200).filter((item) => item.mine);

    await act(async () => { await hook.result.current.refetch(); });
    await settleResync(client, 2);

    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50' }, { limit: '50' }]);
    expect(cached()?.pages).toHaveLength(1);
    expect(flattenChatPages(cached()).every((item) => item.mine)).toBe(true);
  });

  it('다시 읽기가 빈틈을 채우는 둘째 쪽에서 차단 버전이 바뀌면 이어 붙이지 않고 방을 처음부터 다시 읽는다', async () => {
    const { client, hook, cached } = await openRoom(1);
    room.messages = messages(1, 330);
    room.versionChange = { direction: 'after', request: 2, version: '1.1766275200000' };

    await act(async () => { await hook.result.current.refetch(); });
    await settleResync(client, 4);

    expect(room.requests.map((request) => request.params)).toEqual([
      { limit: '50' },
      { limit: '50', cursor: id(200), direction: 'after' },
      { limit: '50', cursor: id(250), direction: 'after' },
      { limit: '50' },
    ]);
    expect(cached()?.pages).toHaveLength(1);
    expect(loadedIds(cached())).toEqual(messages(281, 330).map((item) => item.messageId).reverse());
    expect(cached()?.pages[0].safetyVersion).toBe('1.1766275200000');
  });

  it('차단이 바뀌면 증분이 아니라 처음부터 다시 읽고, 그 뒤 탭 복귀는 다시 증분이다', async () => {
    const { client, cached } = await openRoom(2);
    room.messages = messages(1, 201);

    emit('chat:safety-changed', {});
    await settleResync(client, 1);
    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50' }]);
    expect(cached()?.pages).toHaveLength(1);
    room.requests = [];

    room.messages = messages(1, 202);
    returnToTab();
    await settleResync(client, 1);
    expect(room.requests.map((request) => request.params)).toEqual([{ limit: '50', cursor: id(201), direction: 'after', receiptsFrom: id(153) }]);
  });
});
