import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatMessagesPage } from '@/test/msw/handlers';
import type { V1ChatRoom, V1ChatRoomDetail } from '@/types/api';
import { ChatRoomPageClient } from './community-api-clients';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/chat/open',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/v1-socket', () => ({ getV1Socket: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn() }) }));
// The split screen with the room list beside the room (a desktop width).
vi.mock('@/hooks/use-media-query', async (importOriginal) => ({ ...(await importOriginal<object>()), useMediaQuery: () => true }));
vi.setConfig({ testTimeout: 15_000 });

const timestamp = '2026-12-22T00:00:00.000Z';
const listRoom = (roomId: string): V1ChatRoom => ({
  roomId, roomType: 'match', title: `방 ${roomId}`, status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: `m-${roomId}`, title: `방 ${roomId}`, route: `/matches/m-${roomId}` },
  linkedTargetCancelled: false, lastMessageAt: null, createdAt: '2026-12-01T00:00:00.000Z', lastMessage: null, unreadCount: 0, pinned: false, muted: false, mutedUntil: null, canLeave: true,
});
const detail: V1ChatRoomDetail = {
  roomId: 'open', roomType: 'match', title: '방 open', status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: 'm-open', title: '방 open', route: '/matches/m-open' },
  composer: { canSend: true, blockedReason: null }, canLeave: true, leaveBlockedReason: null,
  me: { participantId: 'p-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null }, participants: [],
};

const server$ = { leaves: [] as string[], refusal: null as string | null };
const server = setupServer(
  http.get('*/api/v1/chat/rooms/open', () => HttpResponse.json({ status: 'success', data: detail, timestamp })),
  http.get('*/api/v1/chat/rooms/open/messages', ({ request }) => HttpResponse.json({ status: 'success', data: chatMessagesPage([], new URL(request.url).searchParams), timestamp })),
  http.get('*/api/v1/chat/rooms', () => HttpResponse.json({
    status: 'success',
    data: { items: [listRoom('open'), listRoom('other')], nextCursor: null, pageInfo: { hasNext: false, nextCursor: null } },
    timestamp,
  })),
  http.post('*/api/v1/chat/rooms/:roomId/leave', ({ params }) => {
    server$.leaves.push(String(params.roomId));
    if (server$.refusal) {
      return HttpResponse.json({ status: 'error', statusCode: 409, code: 'TEAM_CONTACT_ACTIVE', message: server$.refusal, timestamp }, { status: 409 });
    }
    return HttpResponse.json({ status: 'success', data: { roomId: params.roomId, status: 'left', leftAt: timestamp }, timestamp });
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Object.assign(server$, { leaves: [], refusal: null });
  router.replace.mockClear();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

async function leaveFromList(roomId: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const { container } = render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="open" /></QueryClientProvider>);
  const list = container.querySelector('.tm-chat-desktop-list-pane');
  if (!(list instanceof HTMLElement)) throw new TypeError('The room list beside the room is missing');
  fireEvent.click(await within(list).findByRole('button', { name: `방 ${roomId} 나가기` }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '나가기' }));
  await waitFor(() => expect(server$.leaves).toEqual([roomId]));
}

describe('room list beside the room: leaving a room', () => {
  it('moves the page away from the room that was left when it is the open one', async () => {
    await leaveFromList('open');

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chat'));
  });

  it('leaves the open room alone when another room of the list was left', async () => {
    await leaveFromList('other');

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('stays on the open room and says why when the server refuses to let it go', async () => {
    server$.refusal = '진행 중인 컨택 방은 나갈 수 없어요.';

    await leaveFromList('open');

    expect(await screen.findByText('진행 중인 컨택 방은 나갈 수 없어요.')).toBeVisible();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
