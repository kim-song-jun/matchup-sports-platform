import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { http, HttpResponse } from 'msw';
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
