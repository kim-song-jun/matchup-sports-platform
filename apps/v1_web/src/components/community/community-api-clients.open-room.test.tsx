import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { http, HttpResponse } from 'msw';
import { v1Keys } from '@/lib/query-keys';
import type { V1ChatRoomDetail } from '@/types/api';
import { clients, message, pageInfo, restoreViewport, server, setDesktopViewport, state, timestamp } from './community-api-clients.message-sync.fixture';
import { ChatRoomPageClient } from './community-api-clients';

const socketListeners = new Map<string, () => void>();
vi.mock('@/lib/v1-socket', () => ({
  getV1Socket: () => ({
    on: (event: string, cb: () => void) => { socketListeners.set(event, cb); },
    off: (event: string) => { socketListeners.delete(event); },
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
  requests.length = 0;
  socketListeners.clear();
});
afterEach(() => {
  restoreViewport();
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  server.resetHandlers();
  vi.unstubAllEnvs();
});

describe('채팅방 열기 — 요청 중복', () => {
  it('폰에서 방을 한 번 열면 상세·메시지는 한 번이고 방 목록은 받지 않는다', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
    await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
    // 읽음 처리(PATCH)는 디바운스 뒤에 가고, 그 응답 뒤의 갱신까지 끝나길 기다린다.
    await waitFor(() => expect(count('PATCH /chat/rooms/room-1/me')).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(count('GET /chat/rooms/room-1')).toBe(1);
    expect(count('GET /chat/rooms/room-1/messages')).toBe(1);
    expect(count('GET /chat/rooms')).toBe(0);
  });

  it('데스크톱 분할 화면은 목록·상세·메시지를 한 번씩만 받고, 읽음 처리 뒤에는 다시 받지 않고 안읽음 수만 0 으로 맞춘다', async () => {
    setDesktopViewport(true);
    server.use(http.get('*/api/v1/chat/rooms', () => HttpResponse.json({ status: 'success', timestamp, data: {
      pageInfo,
      items: [{
        roomId: 'room-1', roomType: 'team', title: '동기화 테스트 팀', status: 'active', teamContact: null,
        linkedTarget: { type: 'team', id: 'team-1', title: '동기화 테스트 팀', route: '/teams/team-1' },
        linkedTargetCancelled: false, lastMessageAt: timestamp, createdAt: '2026-12-01T00:00:00.000Z', unreadCount: 3, pinned: false, muted: false, canLeave: false,
        lastMessage: { messageId: 'msg-old', contentPreview: '이전 메시지', sentAt: timestamp },
      }],
    } })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
    expect(await screen.findAllByLabelText('읽지 않은 메시지 3개')).not.toHaveLength(0);

    await waitFor(() => expect(count('PATCH /chat/rooms/room-1/me')).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(screen.queryAllByLabelText('읽지 않은 메시지 3개')).toHaveLength(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(count('GET /chat/rooms')).toBe(1);
    expect(count('GET /chat/rooms/room-1')).toBe(1);
    expect(count('GET /chat/rooms/room-1/messages')).toBe(1);
  });

  it('하드 로드로 REST 읽기 뒤에 소켓이 붙으면 상세·메시지를 한 번씩만 더 받고 폰은 방 목록을 받지 않는다', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
    await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
    socketListeners.get('connect')?.();
    await waitFor(() => expect(count('PATCH /chat/rooms/room-1/me')).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(count('GET /chat/rooms/room-1/messages')).toBe(2);
    expect(count('GET /chat/rooms/room-1')).toBe(2);
    expect(count('GET /chat/rooms')).toBe(0);
  });

  it('없는 방(404)은 소켓이 붙어도 메시지를 한 번만 요청한다', async () => {
    server.use(
      http.get('*/api/v1/chat/rooms/room-404', () => HttpResponse.json(
        { status: 'error', statusCode: 404, code: 'CHAT_ROOM_NOT_FOUND', message: 'not found' }, { status: 404 })),
      http.get('*/api/v1/chat/rooms/room-404/messages', () => HttpResponse.json(
        { status: 'error', statusCode: 404, code: 'CHAT_ROOM_NOT_FOUND', message: 'not found' }, { status: 404 })),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-404" /></QueryClientProvider>);
    await waitFor(() => expect(count('GET /chat/rooms/room-404/messages')).toBe(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    socketListeners.get('connect')?.();
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(count('GET /chat/rooms/room-404/messages')).toBe(1);
  });
});

describe('채팅방 다시 들어가기·고정 — 필요한 요청만', () => {
  it('나간 지 60초 안에 다시 들어가면 그 사이 온 메시지가 대화에 보인다', async () => {
    // 운영과 같은 신선 시간. 0 이면 마운트마다 다시 받아 결함이 가려진다.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 }, mutations: { retry: false } } });
    clients.push(client);
    const room = () => <QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>;
    const first = render(room());
    await waitFor(() => expect(screen.getAllByText('이전 메시지').length).toBeGreaterThan(0));
    await waitFor(() => expect(count('PATCH /chat/rooms/room-1/me')).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    first.unmount();
    state.messages.push({ ...message('msg-missed', '놓친 메시지'), sentAt: '2026-10-08T10:01:00.000Z' });

    render(room());

    await waitFor(() => expect(screen.getAllByText('놓친 메시지').length).toBeGreaterThan(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(count('GET /chat/rooms/room-1/messages')).toBe(2);
    expect(count('GET /chat/rooms/room-1')).toBe(2);
  });

  it('데스크톱에서 열린 방을 고정해도 상세·메시지는 다시 받지 않고 상세의 고정 값만 맞춘다', async () => {
    setDesktopViewport(true);
    let pinned = false;
    server.use(
      http.get('*/api/v1/chat/rooms', () => HttpResponse.json({ status: 'success', timestamp, data: {
        pageInfo,
        items: [{
          roomId: 'room-1', roomType: 'team', title: '동기화 테스트 팀', status: 'active', teamContact: null,
          linkedTarget: { type: 'team', id: 'team-1', title: '동기화 테스트 팀', route: '/teams/team-1' },
          linkedTargetCancelled: false, lastMessageAt: timestamp, createdAt: '2026-12-01T00:00:00.000Z', unreadCount: 0, pinned, muted: false, canLeave: false,
          lastMessage: { messageId: 'msg-old', contentPreview: '이전 메시지', sentAt: timestamp },
        }],
      } })),
      http.patch('*/api/v1/chat/rooms/room-1/me', async ({ request }) => {
        const body = await request.json() as { pinned?: boolean; lastReadMessageId?: string };
        pinned = body.pinned ?? pinned;
        return HttpResponse.json({ status: 'success', timestamp, data: {
          roomId: 'room-1', status: 'active', pinned, mutedUntil: null, lastReadMessageId: body.lastReadMessageId ?? 'msg-old',
        } });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
    await waitFor(() => expect(count('PATCH /chat/rooms/room-1/me')).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    requests.length = 0;

    const list = screen.getByRole('complementary', { name: '채팅방 목록' });
    fireEvent.click(within(list).getByRole('button', { name: '동기화 테스트 팀 고정' }));

    await waitFor(() => expect(count('GET /chat/rooms')).toBe(1));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(count('GET /chat/rooms/room-1')).toBe(0);
    expect(count('GET /chat/rooms/room-1/messages')).toBe(0);
    expect(client.getQueryData<V1ChatRoomDetail>(v1Keys.chatRoom('room-1'))?.me.pinned).toBe(true);
  });
});
