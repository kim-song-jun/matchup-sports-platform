import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1Keys } from '@/lib/query-keys';
import type { CursorPage, V1ChatRoom, V1ChatRoomDetail } from '@/types/api';
import { CHAT_MUTE_INDEFINITE, isChatRoomMuted, useV1LeaveChatRoom, useV1SetChatRoomMuted } from './use-chat-room-menu';
import { useV1ResolveChatRoom } from './use-v1-api';

const timestamp = '2026-12-21T00:00:00.000Z';
const requests: { method: string; path: string; body: unknown }[] = [];

const server = setupServer(
  http.patch('*/api/v1/chat/rooms/:roomId/me', async ({ request, params }) => {
    const body = await request.json() as { mutedUntil: string | null };
    requests.push({ method: 'PATCH', path: `/chat/rooms/${String(params.roomId)}/me`, body });
    return HttpResponse.json({
      status: 'success',
      data: { roomId: params.roomId, status: 'active', pinned: false, mutedUntil: body.mutedUntil, lastReadMessageId: null },
      timestamp,
    });
  }),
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
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});

const room = (roomId: string, muted = false): V1ChatRoom => ({
  roomId, roomType: 'team_match', title: `방 ${roomId}`, status: 'active', teamContact: null,
  linkedTarget: { type: 'team_match', id: `target-${roomId}`, title: `방 ${roomId}`, route: `/team-matches/target-${roomId}` },
  linkedTargetCancelled: false, unreadCount: 2, pinned: false, muted, canLeave: true,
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
  participants: [],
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
