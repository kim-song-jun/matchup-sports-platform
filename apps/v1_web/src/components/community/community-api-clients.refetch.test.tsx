import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1NotificationUnreadSummary } from '@/hooks/use-v1-api';
import { useV1NotificationSocket } from '@/hooks/use-v1-realtime-socket';
import { v1Keys } from '@/lib/query-keys';
import type { CursorPage, V1ChatRoom } from '@/types/api';
import { clients, message, pageInfo, restoreViewport, server, setDesktopViewport, state, timestamp } from './community-api-clients.message-sync.fixture';
import { ChatRoomPageClient } from './community-api-clients';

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
  clients.push(client);
  const view = render(<QueryClientProvider client={client}><Shell /><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
  return { client, ...view };
}
async function settle(client: QueryClient) {
  await waitFor(() => expect(client.isFetching()).toBe(0));
  await new Promise((resolve) => setTimeout(resolve, 50));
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

  it('폰: 목록 화면에서 받아 둔 캐시는 읽음 처리 응답으로 그 방만 0 으로 맞추고 목록을 다시 받지 않는다', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    const room = (roomId: string, unreadCount: number): V1ChatRoom => ({
      roomId, roomType: 'team', title: roomId, status: 'active', teamContact: null,
      linkedTarget: { type: 'team', id: 'team-1', title: roomId, route: '/teams/team-1' },
      linkedTargetCancelled: false, unreadCount, pinned: false, muted: false,
      lastMessage: { messageId: 'msg-old', contentPreview: '이전 메시지', sentAt: timestamp },
    });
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
    const { client } = await openRoomAndReadReceipt();

    arrive('msg-1');
    await waitFor(() => expect(count(GET_MESSAGES)).toBe(1));
    await settle(client);
    expect(count(PATCH_ME)).toBe(0);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });

    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 400 });
  });

  it('방을 닫으면 기다리던 읽음 처리를 바로 보낸다', async () => {
    const { client, unmount } = await openRoomAndReadReceipt();

    arrive('msg-1');
    await waitFor(() => expect(count(GET_MESSAGES)).toBe(1));
    await settle(client);
    expect(count(PATCH_ME)).toBe(0);
    unmount();

    await waitFor(() => expect(count(PATCH_ME)).toBe(1), { timeout: 400 });
  });
});

describe('열어 둔 채팅방의 알림 이벤트', () => {
  it('보고 있는 방의 채팅 알림은 알림 요청 없이 종 배지만 올린다', async () => {
    const { client } = await openRoomAndReadReceipt();

    for (let n = 0; n < 3; n += 1) emit('notification:new', { targetType: 'chat', targetId: 'room-1' });
    await settle(client);

    expect(count(GET_NOTIFICATIONS)).toBe(0);
    expect(screen.getByLabelText('bell')).toHaveTextContent('3');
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
