import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1Keys } from '@/lib/query-keys';
import type { CursorPage, V1ChatRoom, V1ChatRoomDetail, V1ChatRoomList } from '@/types/api';
import { CHAT_MUTE_INDEFINITE, isChatRoomMuted, useV1LeaveChatRoom, useV1SetChatRoomMuted } from './use-chat-room-menu';
import { useV1ResolveChatRoom, useV1UpdateChatRoomMe } from './use-v1-api';

const timestamp = '2026-12-21T00:00:00.000Z';
const requests: { method: string; path: string; body: unknown }[] = [];
// A held answer keeps the optimistic state on screen; a refused one rolls it back.
const patchAnswer: { gate: Promise<void> | null; refuse: boolean } = { gate: null, refuse: false };

const server = setupServer(
  http.patch('*/api/v1/chat/rooms/:roomId/me', async ({ request, params }) => {
    const body = await request.json() as { mutedUntil?: string | null; pinned?: boolean };
    requests.push({ method: 'PATCH', path: `/chat/rooms/${String(params.roomId)}/me`, body });
    await patchAnswer.gate;
    if (patchAnswer.refuse) {
      return HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '고정하지 못했어요.' }, { status: 500 });
    }
    return HttpResponse.json({
      status: 'success',
      data: { roomId: params.roomId, status: 'active', pinned: body.pinned ?? false, mutedUntil: body.mutedUntil ?? null, lastReadMessageId: null },
      timestamp,
    });
  }),
  http.post('*/api/v1/logs/client-error', () => HttpResponse.json({ status: 'success', data: null })),
  http.post('*/api/v1/chat/rooms/:roomId/leave', ({ params }) => {
    requests.push({ method: 'POST', path: `/chat/rooms/${String(params.roomId)}/leave`, body: null });
    return HttpResponse.json({ status: 'success', data: { roomId: params.roomId, status: 'left', leftAt: timestamp }, timestamp });
  }),
  http.post('*/api/v1/chat/rooms/resolve', async ({ request }) => {
    const body = await request.json();
    requests.push({ method: 'POST', path: '/chat/rooms/resolve', body });
    return HttpResponse.json({ status: 'success', data: { roomId: 'room-a', roomType: 'team_match', created: false, route: '/chat/room-a' }, timestamp });
  }),
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  requests.length = 0;
  Object.assign(patchAnswer, { gate: null, refuse: false });
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});

const room = (roomId: string, muted = false): V1ChatRoom => ({
  roomId, roomType: 'team_match', title: `방 ${roomId}`, status: 'active', teamContact: null,
  linkedTarget: { type: 'team_match', id: `target-${roomId}`, title: `방 ${roomId}`, route: `/team-matches/target-${roomId}` },
  linkedTargetCancelled: false, lastMessageAt: null, createdAt: '2026-12-01T00:00:00.000Z', unreadCount: 2, pinned: false, muted, canLeave: true,
  mutedUntil: muted ? CHAT_MUTE_INDEFINITE : null,
  lastMessage: null,
});
const page = (...items: V1ChatRoom[]): CursorPage<V1ChatRoom> => ({ items, nextCursor: null });
const detail = (roomId: string): V1ChatRoomDetail => ({
  roomId, roomType: 'team_match', title: `방 ${roomId}`, status: 'active', teamContact: null,
  linkedTarget: { type: 'team_match', id: `target-${roomId}`, title: `방 ${roomId}`, route: `/team-matches/target-${roomId}` },
  composer: { canSend: true, blockedReason: null },
  canLeave: true,
  leaveBlockedReason: null,
  me: { participantId: `p-${roomId}`, status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null },
});

const unfilteredKey = v1Keys.chatRooms();
const filteredKey = [...v1Keys.chatRooms(), 'list', { roomType: 'team_match', limit: 50 }] as const;

function mount<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(unfilteredKey, page(room('room-a'), room('room-b')));
  client.setQueryData(filteredKey, page(room('room-a'), room('room-b')));
  client.setQueryData(v1Keys.chatRoom('room-a'), detail('room-a'));
  client.setQueryData(v1Keys.chatRoom('room-b'), detail('room-b'));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(hook, { wrapper }) };
}
const listed = (client: QueryClient, key: readonly unknown[]) => client.getQueryData<CursorPage<V1ChatRoom>>(key)?.items;

describe('isChatRoomMuted', () => {
  it('is muted only while the stored time is still ahead', () => {
    const now = Date.parse(timestamp);
    expect(isChatRoomMuted(null, now)).toBe(false);
    expect(isChatRoomMuted(undefined, now)).toBe(false);
    expect(isChatRoomMuted('2026-12-20T23:59:59.000Z', now)).toBe(false);
    expect(isChatRoomMuted('2026-12-21T00:00:01.000Z', now)).toBe(true);
    expect(isChatRoomMuted(CHAT_MUTE_INDEFINITE, now)).toBe(true);
  });
});

describe('useV1SetChatRoomMuted', () => {
  it('writes the answer into that room only: the open room, and its row in every cached list', async () => {
    const { client, result } = mount(() => useV1SetChatRoomMuted());

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', muted: true }); });

    expect(requests).toEqual([{ method: 'PATCH', path: '/chat/rooms/room-a/me', body: { mutedUntil: CHAT_MUTE_INDEFINITE } }]);
    expect(client.getQueryData<V1ChatRoomDetail>(v1Keys.chatRoom('room-a'))?.me.mutedUntil).toBe(CHAT_MUTE_INDEFINITE);
    expect(client.getQueryData<V1ChatRoomDetail>(v1Keys.chatRoom('room-b'))?.me.mutedUntil).toBeNull();
    for (const key of [unfilteredKey, filteredKey]) {
      const [a, b] = listed(client, key) ?? [];
      expect(a).toMatchObject({ roomId: 'room-a', muted: true, mutedUntil: CHAT_MUTE_INDEFINITE, unreadCount: 2 });
      expect(b).toMatchObject({ roomId: 'room-b', muted: false, mutedUntil: null });
    }
  });

  it('turning it back on clears the time on the room and its list rows', async () => {
    const { client, result } = mount(() => useV1SetChatRoomMuted());
    client.setQueryData(unfilteredKey, page(room('room-a', true), room('room-b')));

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', muted: false }); });

    expect(requests[0]?.body).toEqual({ mutedUntil: null });
    expect(listed(client, unfilteredKey)?.[0]).toMatchObject({ roomId: 'room-a', muted: false, mutedUntil: null });
  });
});

describe('useV1LeaveChatRoom', () => {
  it('takes only that room off every cached list and leaves the other room and the room\'s own detail alone', async () => {
    const { client, result } = mount(() => useV1LeaveChatRoom());
    client.setQueryData(v1Keys.notificationUnreadSummary(), { unreadCount: 3 });

    await act(async () => { await result.current.mutateAsync('room-a'); });

    expect(requests).toEqual([{ method: 'POST', path: '/chat/rooms/room-a/leave', body: null }]);
    for (const key of [unfilteredKey, filteredKey]) {
      expect(listed(client, key)?.map((item) => item.roomId)).toEqual(['room-b']);
    }
    // The server answers 403 for a left room's detail, so it is neither refetched nor dropped here.
    expect(client.getQueryState(v1Keys.chatRoom('room-a'))?.isInvalidated).toBe(false);
    expect(client.getQueryData(v1Keys.chatRoom('room-a'))).toBeDefined();
    // Leaving reads the room's chat notifications.
    await waitFor(() => expect(client.getQueryState(v1Keys.notificationUnreadSummary())?.isInvalidated).toBe(true));
  });
});

describe('lists read page by page', () => {
  const pagedKey = [...v1Keys.chatRooms(), 'list', { section: 'ended', limit: 50 }] as const;
  const seedPaged = (client: QueryClient) => client.setQueryData(pagedKey, {
    pages: [
      { items: [room('room-b')], pageInfo: { nextCursor: 'room-b', hasNext: true } },
      { items: [room('room-a')], pageInfo: { nextCursor: null, hasNext: false } },
    ],
    pageParams: [null, 'room-b'],
  });
  const pagedRooms = (client: QueryClient) => client.getQueryData<{ pages: Array<{ items: V1ChatRoom[] }> }>(pagedKey)?.pages.map((item) => item.items);

  it('mute switches the row on whichever page holds it', async () => {
    const { client, result } = mount(() => useV1SetChatRoomMuted());
    seedPaged(client);

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', muted: true }); });

    expect(pagedRooms(client)).toMatchObject([[{ roomId: 'room-b', muted: false }], [{ roomId: 'room-a', muted: true, mutedUntil: CHAT_MUTE_INDEFINITE }]]);
  });

  it('leaving takes the room off its page and keeps the pages', async () => {
    const { client, result } = mount(() => useV1LeaveChatRoom());
    seedPaged(client);

    await act(async () => { await result.current.mutateAsync('room-a'); });

    expect(pagedRooms(client)?.map((items) => items.map((item) => item.roomId))).toEqual([['room-b'], []]);
  });

  describe('the size of the ended group on the live lists', () => {
    const activeKey = (roomType?: string) => [...v1Keys.chatRooms(), 'list', { ...(roomType ? { roomType } : {}), section: 'active', limit: 50 }] as const;
    const withCount = (key: readonly unknown[], endedCount: number | undefined) => ({ key, page: { items: [room('room-b')], pageInfo: { nextCursor: null, hasNext: false }, endedCount } });
    const counts = (client: QueryClient) => [activeKey(), activeKey('team_match'), activeKey('match')].map((key) => client.getQueryData<{ endedCount?: number }>(key)?.endedCount);
    const seedCounts = (client: QueryClient) => {
      for (const { key, page } of [withCount(activeKey(), 3), withCount(activeKey('team_match'), 2), withCount(activeKey('match'), 5)]) client.setQueryData(key, page);
    };

    it('drops by one, on the lists of the left room\'s type only, when the room was in the ended group', async () => {
      const { client, result } = mount(() => useV1LeaveChatRoom());
      seedPaged(client);
      seedCounts(client);

      await act(async () => { await result.current.mutateAsync('room-a'); });

      expect(counts(client)).toEqual([2, 1, 5]);
    });

    it('stays as it is when the room was not in the ended group, and when a live list carries no size', async () => {
      const { client, result } = mount(() => useV1LeaveChatRoom());
      seedPaged(client);
      seedCounts(client);
      client.setQueryData(activeKey(), withCount(activeKey(), undefined).page);
      // room-b is read in the ended group; a live room (not in any cached ended page) leaves the lists without touching the sizes.
      client.setQueryData(pagedKey, { pages: [{ items: [room('room-b')], pageInfo: { nextCursor: null, hasNext: false } }], pageParams: [null] });

      await act(async () => { await result.current.mutateAsync('room-a'); });

      expect(counts(client)).toEqual([undefined, 2, 5]);
    });
  });
});

describe('useV1UpdateChatRoomMe: a pin from the ended group', () => {
  const sentAt = (day: number) => `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`;
  const withMessage = (roomId: string, day: number, over: Partial<V1ChatRoom> = {}): V1ChatRoom => ({
    ...room(roomId), lastMessageAt: sentAt(day), lastMessage: { messageId: `msg-${roomId}`, contentPreview: '안녕하세요', sentAt: sentAt(day) }, ...over,
  });
  const liveKey = (roomType?: string) => [...v1Keys.chatRooms(), 'list', { ...(roomType ? { roomType } : {}), section: 'active', limit: 50 }] as const;
  const endedKey = [...v1Keys.chatRooms(), 'list', { section: 'ended', limit: 50 }] as const;
  const livePage = (items: V1ChatRoom[], endedCount: number | undefined, hasNext = false): V1ChatRoomList => ({
    items, nextCursor: null, pageInfo: { nextCursor: hasNext ? items.at(-1)?.roomId ?? null : null, hasNext }, endedCount,
  });
  const endedPages = (...items: V1ChatRoom[]) => ({ pages: [{ items, nextCursor: null, pageInfo: { nextCursor: null, hasNext: false } }], pageParams: [null] });
  const allKeys = [unfilteredKey, filteredKey, liveKey(), liveKey('team_match'), liveKey('match'), endedKey];

  // room-a is a team match room that went quiet on the 10th; the live lists hold rooms newer and older than it.
  function seed(client: QueryClient, live = [withMessage('n', 21), withMessage('m', 15), withMessage('k', 1)]) {
    client.setQueryData(liveKey(), livePage(live, 3));
    client.setQueryData(liveKey('team_match'), livePage(live, 2));
    client.setQueryData(liveKey('match'), livePage([withMessage('mx', 20, { roomType: 'match' })], 5));
    client.setQueryData(endedKey, endedPages(withMessage('room-a', 10), withMessage('room-b', 9)));
  }
  const snapshot = (client: QueryClient) => allKeys.map((key) => JSON.parse(JSON.stringify(client.getQueryData(key))) as unknown);
  const ids = (client: QueryClient, key: readonly unknown[]) => listed(client, key)?.map((item) => item.roomId);
  const counts = (client: QueryClient) => [liveKey(), liveKey('team_match'), liveKey('match')].map((key) => client.getQueryData<V1ChatRoomList>(key)?.endedCount);
  const inEnded = (client: QueryClient) => client.getQueryData<{ pages: Array<{ items: V1ChatRoom[] }> }>(endedKey)?.pages.flatMap((item) => item.items.map((row) => row.roomId));
  function holdAnswer() {
    let release = () => {};
    patchAnswer.gate = new Promise<void>((resolve) => { release = resolve; });
    return release;
  }
  // The PATCH leaves after the optimistic write, so a seen request means only the cache can have moved the room.
  async function pinWhileHeld(result: { current: ReturnType<typeof useV1UpdateChatRoomMe> }, pinned = true) {
    act(() => { result.current.mutate({ roomId: 'room-a', pinned }); });
    await waitFor(() => expect(requests).toHaveLength(1));
  }

  it('takes the room into the live lists of its type by its last message, and the group one smaller, before the server answers', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client);
    const release = holdAnswer();

    await pinWhileHeld(result);

    expect(requests[0]?.body).toEqual({ pinned: true });
    for (const key of [liveKey(), liveKey('team_match')]) expect(ids(client, key)).toEqual(['n', 'm', 'room-a', 'k']);
    expect(listed(client, liveKey())?.[2]).toMatchObject({ roomId: 'room-a', pinned: true, roomType: 'team_match' });
    expect(ids(client, liveKey('match'))).toEqual(['mx']);
    expect(counts(client)).toEqual([2, 1, 5]);
    expect(inEnded(client)).toEqual(['room-b']);
    // A list that holds every room only flips the switch.
    expect(listed(client, unfilteredKey)?.map((item) => [item.roomId, item.pinned])).toEqual([['room-a', true], ['room-b', false]]);
    release();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // The answer is followed by a re-read of the lists, which settles whatever the cache could not know.
    expect(client.getQueryState(liveKey())?.isInvalidated).toBe(true);
    expect(client.getQueryState(endedKey)?.isInvalidated).toBe(true);
  });

  it('puts every list back when the server refuses the pin', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client);
    const before = snapshot(client);
    patchAnswer.refuse = true;
    const release = holdAnswer();
    await pinWhileHeld(result);
    expect(ids(client, liveKey())).toContain('room-a');

    release();
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(snapshot(client)).toEqual(before);
  });

  it('keeps what another write put into a list meanwhile when the pin is refused, and marks that list for a re-read', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client);
    patchAnswer.refuse = true;
    const release = holdAnswer();
    await pinWhileHeld(result);
    // A message lands while the pin is on its way.
    client.setQueryData<V1ChatRoomList>(liveKey(), (page) => page && { ...page, items: [withMessage('fresh', 22), ...page.items] });

    release();
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(ids(client, liveKey())?.[0]).toBe('fresh');
    expect(client.getQueryState(liveKey())?.isInvalidated).toBe(true);
    // The lists nothing else wrote to are put back.
    expect(ids(client, liveKey('team_match'))).toEqual(['n', 'm', 'k']);
    expect(inEnded(client)).toEqual(['room-a', 'room-b']);
  });

  it('takes the room in last when it is older than every row of a longer live list: the server carries pins on its first page', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client);
    client.setQueryData(liveKey(), livePage([withMessage('n', 21), withMessage('m', 15)], 3, true));

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: true }); });

    expect(ids(client, liveKey())).toEqual(['n', 'm', 'room-a']);
    expect(client.getQueryData<V1ChatRoomList>(liveKey())?.endedCount).toBe(2);
    // The next page still starts after the last unpinned row.
    expect(client.getQueryData<V1ChatRoomList>(liveKey())?.pageInfo).toEqual({ nextCursor: 'm', hasNext: true });
  });

  it('keeps the cursor of a longer live list on its last row when the room goes in ahead of it', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client);
    client.setQueryData(liveKey(), livePage([withMessage('n', 21), withMessage('m', 15), withMessage('k', 1)], 3, true));

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: true }); });

    // The rooms after `k` are still on the next page: its cursor is still the last row that is shown.
    expect(ids(client, liveKey())).toEqual(['n', 'm', 'room-a', 'k']);
    expect(client.getQueryData<V1ChatRoomList>(liveKey())?.pageInfo).toEqual({ nextCursor: 'k', hasNext: true });
  });

  describe('a live list read page by page', () => {
    const pagedLive = [...v1Keys.chatRooms(), 'list', { section: 'active', limit: 50, paged: true }] as const;
    const rows = (client: QueryClient) => client.getQueryData<{ pages: V1ChatRoomList[] }>(pagedLive)?.pages.map((item) => item.items.map((row) => row.roomId));
    const sizes = (client: QueryClient) => client.getQueryData<{ pages: V1ChatRoomList[] }>(pagedLive)?.pages.map((item) => item.endedCount);
    const seedPagedLive = (client: QueryClient, second: V1ChatRoom[]) => client.setQueryData(pagedLive, {
      pages: [livePage([withMessage('n', 21), withMessage('m', 15)], 3, true), livePage(second, 3)], pageParams: [null, 'm'],
    });

    it('takes the pinned room in on the first page, where the server carries pins, and sizes the group by one less there', async () => {
      const { client, result } = mount(() => useV1UpdateChatRoomMe());
      seed(client);
      seedPagedLive(client, [withMessage('k', 1)]);

      await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: true }); });

      expect(rows(client)).toEqual([['n', 'm', 'room-a'], ['k']]);
      expect(sizes(client)).toEqual([2, 3]);
    });

    it('does not add a room a later page already holds', async () => {
      const { client, result } = mount(() => useV1UpdateChatRoomMe());
      seed(client);
      seedPagedLive(client, [withMessage('room-a', 10), withMessage('k', 1)]);

      await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: true }); });

      expect(rows(client)).toEqual([['n', 'm'], ['room-a', 'k']]);
    });

    it('sizes the group by one less when a room of the group is left', async () => {
      const { client, result } = mount(() => useV1LeaveChatRoom());
      seed(client);
      seedPagedLive(client, [withMessage('k', 1)]);

      await act(async () => { await result.current.mutateAsync('room-a'); });

      expect(sizes(client)).toEqual([2, 3]);
    });
  });

  // The server breaks a tie on the last message time by creation time (newest first): the room goes ahead of the page's
  // last row only when it was created after it.
  it.each([
    ['after', 9, ['n', 'room-a', 't']],
    ['before', 2, ['n', 't', 'room-a']],
  ] as const)('places the room by its creation time against a last row that shares its message time: created %s it', async (_label, createdDay, expected) => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client);
    client.setQueryData(endedKey, endedPages(withMessage('room-a', 10, { createdAt: sentAt(createdDay) })));
    client.setQueryData(liveKey(), livePage([withMessage('n', 21), withMessage('t', 10, { createdAt: sentAt(5) })], 3, true));

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: true }); });

    expect(ids(client, liveKey())).toEqual(expected);
    expect(client.getQueryData<V1ChatRoomList>(liveKey())?.pageInfo).toEqual({ nextCursor: 't', hasNext: true });
    expect(client.getQueryData<V1ChatRoomList>(liveKey())?.endedCount).toBe(2);
  });

  it('adds nothing and counts nothing for a room the live list already holds', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client, [withMessage('n', 21), withMessage('room-a', 10), withMessage('k', 1)]);

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: true }); });

    expect(ids(client, liveKey())).toEqual(['n', 'room-a', 'k']);
    expect(counts(client)).toEqual([3, 2, 5]);
    expect(listed(client, liveKey())?.[1]?.pinned).toBe(true);
  });

  it('only flips the switch for a room that is not in a cached ended group', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client, [withMessage('n', 21), withMessage('room-a', 10), withMessage('k', 1)]);
    client.setQueryData(endedKey, endedPages(withMessage('room-b', 9)));

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: true }); });

    expect(ids(client, liveKey())).toEqual(['n', 'room-a', 'k']);
    expect(counts(client)).toEqual([3, 2, 5]);
    expect(inEnded(client)).toEqual(['room-b']);
  });

  it('leaves an unpin to the re-read: the row stays in the live list and nothing is counted', async () => {
    const { client, result } = mount(() => useV1UpdateChatRoomMe());
    seed(client, [withMessage('n', 21), withMessage('room-a', 10, { pinned: true }), withMessage('k', 1)]);
    client.setQueryData(endedKey, endedPages(withMessage('room-b', 9)));

    await act(async () => { await result.current.mutateAsync({ roomId: 'room-a', pinned: false }); });

    expect(ids(client, liveKey())).toEqual(['n', 'room-a', 'k']);
    expect(listed(client, liveKey())?.[1]?.pinned).toBe(false);
    expect(counts(client)).toEqual([3, 2, 5]);
    // The room may belong back in the group: both sections are read again.
    expect(client.getQueryState(liveKey())?.isInvalidated).toBe(true);
    expect(client.getQueryState(endedKey)?.isInvalidated).toBe(true);
  });
});

describe('useV1ResolveChatRoom', () => {
  it('an automatic resolve keeps a left room left; an explicit one does not say so', async () => {
    const { result } = mount(() => useV1ResolveChatRoom());

    await act(async () => {
      await result.current.mutateAsync({ targetType: 'team_match', targetId: 'tm-1', automatic: true });
      await result.current.mutateAsync({ targetType: 'team_match', targetId: 'tm-1' });
    });

    expect(requests.map((request) => request.body)).toEqual([
      { targetType: 'team_match', targetId: 'tm-1', keepLeft: true },
      { targetType: 'team_match', targetId: 'tm-1' },
    ]);
  });
});
