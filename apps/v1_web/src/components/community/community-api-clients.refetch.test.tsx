import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1NotificationUnreadSummary } from '@/hooks/use-v1-app-shell';
import { useV1NotificationSocket } from '@/hooks/use-v1-realtime-socket';
import { listedRooms } from '@/lib/chat-room-list-cache';
import { v1Keys } from '@/lib/query-keys';
import type { CursorPage, V1ChatRoom } from '@/types/api';
import { clients, deferred, message, pageInfo, restoreViewport, server, setDesktopViewport, state, timestamp } from './community-api-clients.message-sync.fixture';
import { ChatListPageClient, ChatRoomPageClient } from './community-api-clients';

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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/chat/room-1',
  useSearchParams: () => new URLSearchParams(),
}));

// 읽음 처리 디바운스(600ms)와 실제 HTTP 응답을 기다리는 시험이라 느린 호스트에서 기본 5초가 빠듯하다.
vi.setConfig({ testTimeout: 15_000 });

const requests: string[] = [];
const record = ({ request }: { request: Request }) => {
  const { pathname } = new URL(request.url);
  requests.push(`${request.method} ${pathname.replace('/api/v1', '')}`);
};
const count = (entry: string) => requests.filter((item) => item === entry).length;
const PATCH_ME = 'PATCH /chat/rooms/room-1/me';
const GET_ROOMS = 'GET /chat/rooms';
const GET_MESSAGES = 'GET /chat/rooms/room-1/messages';
const GET_NOTIFICATIONS = 'GET /notifications';

let unreadNotifications = 0;

function emit(event: string, payload: unknown) {
  act(() => {
    for (const listener of socket.listeners.get(event) ?? []) listener(payload);
  });
}
// 열려 있는 방의 채팅 알림은 진행 중인 요약 조회를 취소한 뒤에 배지를 쓴다 — 그 이어달리기까지 act 안에서 끝낸다.
async function emitAndFlush(event: string, payload: unknown) {
  await act(async () => {
    for (const listener of socket.listeners.get(event) ?? []) listener(payload);
  });
}
function arrive(messageId: string, roomId = 'room-1') {
  if (roomId === 'room-1') state.messages.push(message(messageId, `새 메시지 ${messageId}`));
  emit('chat:message', { roomId, messageId, senderUserId: 'user-b' });
}

// The shell keeps the notification socket and the bell's unread summary mounted on every screen.
function Shell() {
  useV1NotificationSocket();
  const summary = useV1NotificationUnreadSummary();
  return <output aria-label="bell">{summary.data?.unreadCount}</output>;
}
function renderRoom() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  // The fixture's messages are written by user-a; the shell has already loaded who is signed in.
  client.setQueryData(v1Keys.authMe(), { user: { id: 'user-a' } });
  clients.push(client);
  const view = render(<QueryClientProvider client={client}><Shell /><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
  return { client, ...view };
}
async function settle(client: QueryClient) {
  await waitFor(() => expect(client.isFetching()).toBe(0));
  await new Promise((resolve) => setTimeout(resolve, 50));
}
// 시계를 세운 채 기다린다: setTimeout 은 가짜로 두고 0ms 만 흘려 보내 React Query 의 알림 큐만 비운다.
// 디바운스(600ms)는 시계가 움직이지 않으니 끝내 불리지 않는다 — 그 사이에 나간 PATCH 는 즉시 전송 경로가 보낸 것이다.
const realSetTimeout = globalThis.setTimeout;
function freezeClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}
async function untilWithClockFrozen(done: () => boolean, what: string) {
  for (let waited = 0; waited < 5000; waited += 10) {
    await act(async () => {
      vi.advanceTimersByTime(0);
      await new Promise((resolve) => realSetTimeout(resolve, 10));
    });
    if (done()) return;
  }
  throw new Error(`시계를 세운 채 기다렸지만 끝나지 않았어요: ${what}`);
}
const room = (roomId: string, unreadCount: number, preview = '이전 메시지'): V1ChatRoom => ({
  roomId, roomType: 'team', title: roomId, status: 'active', teamContact: null,
  linkedTarget: { type: 'team', id: 'team-1', title: roomId, route: '/teams/team-1' },
  linkedTargetCancelled: false, lastMessageAt: timestamp, createdAt: '2026-12-01T00:00:00.000Z', unreadCount, pinned: false, muted: false, canLeave: false,
  lastMessage: { messageId: 'msg-old', contentPreview: preview, sentAt: timestamp },
});
const roomsResponse = (items: V1ChatRoom[]) => HttpResponse.json({ status: 'success', timestamp, data: { items, pageInfo } });
// 운영과 같은 신선 시간(60초). 시험용 기본값(0)이면 마운트마다 다시 받아 "오래됨" 표시가 지켜지는지 가려지지 않는다.
const LIST_KEY = [...v1Keys.chatRooms(), 'list', { section: 'active', limit: 50, paged: true }] as const;
function newClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 }, mutations: { retry: false } } });
  clients.push(client);
  return client;
}
async function openRoomAndReadReceipt() {
  const view = renderRoom();
  await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
  await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
  await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('0'));
  await settle(view.client);
  requests.length = 0;
  return view;
}

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  server.events.on('request:start', record);
});
afterAll(() => {
  server.events.removeListener('request:start', record);
  server.close();
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  state.messages = [message('msg-old', '이전 메시지')];
  state.listRequests = 0;
  server.use(http.get('*/api/v1/notifications', () => HttpResponse.json({
    status: 'success', timestamp, data: { items: [], pageInfo, unreadCount: unreadNotifications },
  })));
  unreadNotifications = 0;
  requests.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  restoreViewport();
  vi.restoreAllMocks();
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  socket.listeners.clear();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

describe('열어 둔 채팅방에 메시지가 들어올 때의 요청 수', () => {
  it('폰: 메시지 1건에 메시지 조회 1번과 읽음 처리 1번뿐이고 방 목록·알림은 받지 않는다', async () => {
    const { client } = await openRoomAndReadReceipt();

    state.messages.push(message('msg-1', '새 메시지'));
    emit('chat:message', { roomId: 'room-1', messageId: 'msg-1', senderUserId: 'user-b' });
    // 서버는 같은 메시지에 대해 알림도 내보낸다 — 방을 보는 중이라 알림 요청으로 이어지면 안 된다.
    emit('notification:new', { targetType: 'chat', targetId: 'room-1' });
    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await settle(client);

    expect(count(GET_MESSAGES)).toBe(1);
    expect(count(GET_ROOMS)).toBe(0);
    expect(count(GET_NOTIFICATIONS)).toBe(0);
    expect(screen.getByLabelText('bell')).toHaveTextContent('1');
  });

  it('폰: 메시지가 연달아 들어와도 읽음 처리는 한 번이고 가장 새 메시지까지 읽었다고 보낸다', async () => {
    const { client } = await openRoomAndReadReceipt();
    const bodies: unknown[] = [];
    server.use(http.patch('*/api/v1/chat/rooms/room-1/me', async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ status: 'success', timestamp, data: {
        roomId: 'room-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: 'msg-3',
      } });
    }));

    for (const id of ['msg-1', 'msg-2', 'msg-3']) {
      arrive(id);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    }
    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await settle(client);

    expect(bodies).toEqual([{ lastReadMessageId: 'msg-3' }]);
    expect(count(GET_ROOMS)).toBe(0);
    expect(count(GET_MESSAGES)).toBeLessThanOrEqual(3);
  });

  it('폰: 상대 메시지의 전체 이벤트가 3건 연달아 와도 방 목록·메시지를 다시 받지 않고 읽음 처리는 한 번이다', async () => {
    const peer = { userId: 'user-b', displayName: '상대', profileImageUrl: null };
    state.messages = [{ ...message('msg-old', '이전 메시지'), sender: peer, mine: false }];
    const { client } = await openRoomAndReadReceipt();
    const bodies: unknown[] = [];
    server.use(http.patch('*/api/v1/chat/rooms/room-1/me', async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({ status: 'success', timestamp, data: {
        roomId: 'room-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: 'msg-3',
      } });
    }));

    for (const [index, id] of ['msg-1', 'msg-2', 'msg-3'].entries()) {
      emit('chat:message', {
        roomId: 'room-1', messageId: id, messageType: 'text', content: `새 메시지 ${id}`, imageUrl: null, shareCard: null,
        file: null, status: 'sent', sentAt: `2026-10-08T10:0${index + 1}:00.000Z`, senderUserId: 'user-b', sender: peer,
      });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    }
    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await settle(client);

    expect(screen.getAllByText('새 메시지 msg-3').length).toBeGreaterThan(0);
    expect(bodies).toEqual([{ lastReadMessageId: 'msg-3' }]);
    expect(count(GET_ROOMS)).toBe(0);
    expect(count(GET_MESSAGES)).toBe(0);
  });

  it('폰: 목록 화면에서 받아 둔 캐시는 읽음 처리 응답으로 그 방만 0 으로 맞추고 목록을 다시 받지 않는다', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    const cached: CursorPage<V1ChatRoom> = { items: [room('room-1', 3), room('room-2', 5)], nextCursor: null, pageInfo };
    // 홈의 목록(필터 없는 키), 채팅 목록 화면의 기본 목록, 팀 필터 목록.
    const listKeys = [v1Keys.chatRooms(), [...v1Keys.chatRooms(), 'list', { limit: 50 }], [...v1Keys.chatRooms(), 'list', { roomType: 'team', limit: 50 }]];
    for (const key of listKeys) client.setQueryData(key, cached);
    render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);

    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    await settle(client);

    for (const key of listKeys) {
      expect(client.getQueryData<CursorPage<V1ChatRoom>>(key)?.items.map((item) => [item.roomId, item.unreadCount])).toEqual([['room-1', 0], ['room-2', 5]]);
    }
    expect(count(GET_ROOMS)).toBe(0);
  });

  it('데스크톱: 분할 목록은 메시지 1건에 한 번만 다시 받고 같은 메시지가 또 와도 더 받지 않는다', async () => {
    setDesktopViewport(true);
    const { client } = await openRoomAndReadReceipt();
    expect(state.listRequests).toBe(1);

    arrive('msg-1');
    emit('chat:message', { roomId: 'room-1', messageId: 'msg-1', senderUserId: 'user-b' });
    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await settle(client);

    expect(count(GET_ROOMS)).toBe(1);
    expect(count(GET_MESSAGES)).toBe(1);
  });

  it('탭이 가려지면 기다리던 읽음 처리를 바로 보낸다', async () => {
    await openRoomAndReadReceipt();
    freezeClock();

    arrive('msg-1');
    await untilWithClockFrozen(() => count(GET_MESSAGES) === 1 && screen.queryAllByText('새 메시지 msg-1').length > 0, '새 메시지가 화면에 나타나기');
    expect(count(PATCH_ME)).toBe(0);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });

    await untilWithClockFrozen(() => count(PATCH_ME) === 1, '읽음 처리 PATCH');
  });

  it('방을 닫으면 기다리던 읽음 처리를 바로 보낸다', async () => {
    const { unmount } = await openRoomAndReadReceipt();
    freezeClock();

    arrive('msg-1');
    await untilWithClockFrozen(() => count(GET_MESSAGES) === 1 && screen.queryAllByText('새 메시지 msg-1').length > 0, '새 메시지가 화면에 나타나기');
    expect(count(PATCH_ME)).toBe(0);
    unmount();

    await untilWithClockFrozen(() => count(PATCH_ME) === 1, '읽음 처리 PATCH');
  });
});

describe('폰: 방을 보는 동안 오래됨으로 표시된 방 목록', () => {
  it('읽음 처리가 끝나도 표시가 남아 목록 화면이 다시 열리면 새 마지막 메시지를 받아 온다', async () => {
    const client = newClient();
    // 목록 화면을 거쳐 방으로 들어온 상황: 목록이 캐시에 있고 폰의 방 화면에서는 꺼져 있다.
    const listView = render(<QueryClientProvider client={client}><ChatListPageClient /></QueryClientProvider>);
    await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
    listView.unmount();

    const roomView = render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
    await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await settle(client);
    requests.length = 0;

    arrive('msg-1');
    await waitFor(() => expect(count(GET_MESSAGES)).toBe(1));
    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    await settle(client);
    expect(count(GET_ROOMS)).toBe(0);
    roomView.unmount();

    render(<QueryClientProvider client={client}><ChatListPageClient /></QueryClientProvider>);
    await waitFor(() => expect(screen.getAllByText('새 메시지 msg-1').length).toBeGreaterThan(0));
    await settle(client);

    expect(count(GET_ROOMS)).toBe(1);
  });

  it('방을 나가며 보낸 읽음 처리 응답이 목록 조회보다 늦어도 옛 안읽음 수가 되살아나지 않는다', async () => {
    const client = newClient();
    // 서버는 읽음 처리를 받기 전 상태(안읽음 3)를 먼저 읽은 조회에 그대로 돌려준다.
    client.setQueryData(LIST_KEY, { pages: [{ items: [room('room-1', 3)], nextCursor: null, pageInfo }], pageParams: [null] }, { updatedAt: Date.now() - 120_000 });
    const listGate = deferred();
    const patchGate = deferred();
    let listCalls = 0;
    server.use(
      http.get('*/api/v1/chat/rooms', async () => {
        listCalls += 1;
        if (listCalls > 1) return roomsResponse([room('room-1', 0)]);
        await listGate.promise;
        return roomsResponse([room('room-1', 3)]);
      }),
      http.patch('*/api/v1/chat/rooms/room-1/me', async () => {
        await patchGate.promise;
        return HttpResponse.json({ status: 'success', timestamp, data: {
          roomId: 'room-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: 'msg-old',
        } });
      }),
    );
    const roomView = render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
    await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
    roomView.unmount();
    await waitFor(() => expect(count(PATCH_ME)).toBe(1));

    render(<QueryClientProvider client={client}><ChatListPageClient /></QueryClientProvider>);
    await waitFor(() => expect(listCalls).toBe(1));
    patchGate.resolve();
    await waitFor(() => expect(client.isMutating()).toBe(0));
    await waitFor(() => expect(screen.queryAllByLabelText('읽지 않은 메시지 3개')).toHaveLength(0));
    listGate.resolve();
    await settle(client);

    expect(listedRooms(client.getQueryData(LIST_KEY)).map((item) => item.unreadCount)).toEqual([0]);
    expect(screen.queryAllByLabelText('읽지 않은 메시지 3개')).toHaveLength(0);
  });
});

describe('열어 둔 채팅방의 알림 이벤트', () => {
  it('보고 있는 방의 채팅 알림은 알림 요청 없이 종 배지만 올린다', async () => {
    const { client } = await openRoomAndReadReceipt();

    for (let n = 0; n < 3; n += 1) await emitAndFlush('notification:new', { targetType: 'chat', targetId: 'room-1' });
    await settle(client);

    expect(count(GET_NOTIFICATIONS)).toBe(0);
    expect(screen.getByLabelText('bell')).toHaveTextContent('3');
  });

  it('보고 있는 방의 새 알림은 읽음 처리 뒤 서버가 보낸 notification:read 로 종에서 다시 빠지고, 알림을 다시 받지 않는다', async () => {
    const { client } = await openRoomAndReadReceipt();
    // 서버처럼: 읽음 표시가 그 방의 안 읽은 채팅 알림 행을 읽으면, 응답 전에 같은 사용자에게 읽은 행 수를 알린다.
    let unreadRows = 0;
    server.use(http.patch('*/api/v1/chat/rooms/room-1/me', async ({ request }) => {
      const body = await request.json() as { lastReadMessageId?: string };
      const read = unreadRows;
      unreadRows = 0;
      if (read > 0) emit('notification:read', { targetType: 'chat', targetId: 'room-1', count: read });
      return HttpResponse.json({ status: 'success', timestamp, data: {
        roomId: 'room-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: body.lastReadMessageId ?? null,
      } });
    }));

    state.messages.push(message('msg-1', '새 메시지'));
    emit('chat:message', { roomId: 'room-1', messageId: 'msg-1', senderUserId: 'user-b' });
    unreadRows = 1;
    await emitAndFlush('notification:new', { targetType: 'chat', targetId: 'room-1' });
    await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('1'));
    expect(count(PATCH_ME)).toBe(0);
    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('0'));
    await settle(client);

    expect(count(GET_NOTIFICATIONS)).toBe(0);
  });

  it('보고 있는 방에서 합쳐진 알림의 갱신(notification:updated)은 알림을 다시 받지 않고 배지도 그대로다', async () => {
    const { client } = await openRoomAndReadReceipt();

    await emitAndFlush('notification:updated', { targetType: 'chat', targetId: 'room-1' });
    await settle(client);

    expect(count(GET_NOTIFICATIONS)).toBe(0);
    expect(screen.getByLabelText('bell')).toHaveTextContent('0');
  });

  it('알림 요약을 받는 중에 채팅 알림이 와도 늦게 도착한 옛 응답이 올려 둔 배지를 되돌리지 않는다', async () => {
    const { client } = await openRoomAndReadReceipt();
    const olderResponse = deferred();
    server.use(http.get('*/api/v1/notifications', async () => {
      await olderResponse.promise;
      return HttpResponse.json({ status: 'success', timestamp, data: { items: [], pageInfo, unreadCount: 0 } });
    }));
    void client.invalidateQueries({ queryKey: v1Keys.notificationUnreadSummary(), exact: true });
    await waitFor(() => expect(count(GET_NOTIFICATIONS)).toBe(1));

    emit('notification:new', { targetType: 'chat', targetId: 'room-1' });
    await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('1'));
    olderResponse.resolve();
    await settle(client);

    expect(screen.getByLabelText('bell')).toHaveTextContent('1');
    expect(count(GET_NOTIFICATIONS)).toBe(1);
  });

  it('알림 요약의 첫 응답을 기다리는 중에 채팅 알림이 오면 버리지 않고 요약만 한 번 다시 받는다', async () => {
    const firstResponse = deferred();
    let summaryCalls = 0;
    server.use(http.get('*/api/v1/notifications', async () => {
      summaryCalls += 1;
      const first = summaryCalls === 1;
      if (first) await firstResponse.promise;
      return HttpResponse.json({ status: 'success', timestamp, data: { items: [], pageInfo, unreadCount: first ? 0 : 5 } });
    }));
    const { client } = renderRoom();
    await waitFor(() => expect(count(GET_NOTIFICATIONS)).toBe(1));
    await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
    expect(client.getQueryData(v1Keys.notificationUnreadSummary())).toBeUndefined();

    emit('notification:new', { targetType: 'chat', targetId: 'room-1' });
    await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('5'));
    firstResponse.resolve();
    await settle(client);

    expect(count(GET_NOTIFICATIONS)).toBe(2);
    expect(screen.getByLabelText('bell')).toHaveTextContent('5');
  });

  it('다른 방·다른 종류의 알림은 평소처럼 다시 받는다', async () => {
    const { client } = await openRoomAndReadReceipt();
    unreadNotifications = 7;

    emit('notification:new', { targetType: 'chat', targetId: 'room-other' });
    await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('7'));
    await settle(client);
    expect(count(GET_NOTIFICATIONS)).toBeGreaterThan(0);

    requests.length = 0;
    unreadNotifications = 8;
    emit('notification:new', { targetType: 'team_match', targetId: 'room-1' });
    await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('8'));
    await settle(client);
    expect(count(GET_NOTIFICATIONS)).toBeGreaterThan(0);
  });

  it('탭이 가려져 있으면 보고 있는 방의 알림도 평소처럼 다시 받는다', async () => {
    const { client } = await openRoomAndReadReceipt();
    unreadNotifications = 4;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');

    emit('notification:new', { targetType: 'chat', targetId: 'room-1' });
    await waitFor(() => expect(screen.getByLabelText('bell')).toHaveTextContent('4'));
    await settle(client);

    expect(count(GET_NOTIFICATIONS)).toBeGreaterThan(0);
  });
});
