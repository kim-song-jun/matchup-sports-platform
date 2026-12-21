import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1ChatRoom } from '@/types/api';
import { CHAT_MUTE_INDEFINITE } from '@/hooks/use-chat-room-menu';
import { v1Keys } from '@/lib/query-keys';
import { ChatListPageClient } from './community-api-clients';

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
// Only the socket is replaced: the query, the HTTP calls, the mutations and the list view are the real ones.
vi.mock('@/lib/v1-socket', () => ({ getV1Socket: () => ({ on: vi.fn(), off: vi.fn() }) }));

const baseRoom = (roomId: string, over: Partial<V1ChatRoom> = {}): V1ChatRoom => ({
  roomId, roomType: 'match', title: `방 ${roomId}`, status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: `m-${roomId}`, title: `방 ${roomId}`, route: `/matches/m-${roomId}` },
  linkedTargetCancelled: false, lastMessageAt: null, createdAt: '2026-12-01T00:00:00.000Z', lastMessage: null, unreadCount: 0, pinned: false, muted: false, mutedUntil: null, canLeave: true,
  ...over,
});

type Gate = { release: () => void; wait: Promise<void> };
const gate = (): Gate => {
  let release = () => {};
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
};

// Mutable server state: the real PATCH and POST handlers change it, never a seeded cache.
const server$ = {
  rooms: [] as V1ChatRoom[],
  meFailure: null as string | null,
  leaveFailure: null as string | null,
  held: null as Gate | null,
  /** Holds the next room-list read open; it answers with the rooms as they were when it started. */
  listHold: null as Gate | null,
  calls: [] as string[],
};

const server = setupServer(
  // A refused write reports itself to the client-error log; the page does not depend on that call.
  http.post('*/api/v1/logs/client-error', () => HttpResponse.json({ status: 'success', data: null })),
  http.get('*/api/v1/chat/rooms', async () => {
    const items = structuredClone(server$.rooms);
    const hold = server$.listHold;
    server$.listHold = null;
    if (hold) await hold.wait;
    return HttpResponse.json({ status: 'success', data: { items, nextCursor: null, pageInfo: { hasNext: false, nextCursor: null } } });
  }),
  http.patch('*/api/v1/chat/rooms/:roomId/me', async ({ request, params }) => {
    const body = await request.json() as { pinned?: boolean; mutedUntil?: string | null };
    server$.calls.push(`PATCH ${String(params.roomId)} ${JSON.stringify(body)}`);
    if (server$.held) await server$.held.wait;
    if (server$.meFailure) {
      return HttpResponse.json({ status: 'error', statusCode: 403, code: 'PERMISSION_DENIED', message: server$.meFailure }, { status: 403 });
    }
    const room = server$.rooms.find((item) => item.roomId === params.roomId);
    if (room && body.pinned !== undefined) room.pinned = body.pinned;
    if (room && body.mutedUntil !== undefined) {
      room.mutedUntil = body.mutedUntil;
      room.muted = body.mutedUntil !== null;
    }
    return HttpResponse.json({ status: 'success', data: {
      roomId: params.roomId, status: 'active', pinned: room?.pinned ?? false, mutedUntil: room?.mutedUntil ?? null, lastReadMessageId: null,
    } });
  }),
  http.post('*/api/v1/chat/rooms/:roomId/leave', ({ params }) => {
    server$.calls.push(`POST ${String(params.roomId)} leave`);
    if (server$.leaveFailure) {
      return HttpResponse.json({ status: 'error', statusCode: 409, code: 'TEAM_CONTACT_ACTIVE', message: server$.leaveFailure }, { status: 409 });
    }
    server$.rooms = server$.rooms.filter((room) => room.roomId !== params.roomId);
    return HttpResponse.json({ status: 'success', data: { roomId: params.roomId, status: 'left', leftAt: '2026-12-22T00:00:00.000Z' } });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Object.assign(server$, { meFailure: null, leaveFailure: null, held: null, listHold: null, calls: [] });
  server$.rooms = [
    baseRoom('loud', { unreadCount: 3, lastMessageAt: '2026-12-22T01:00:00.000Z', lastMessage: { messageId: 'm1', contentPreview: '구장 예약 확인했어요', sentAt: '2026-12-22T01:00:00.000Z' } }),
    baseRoom('quiet', {
      unreadCount: 12, muted: true, mutedUntil: CHAT_MUTE_INDEFINITE, lastMessageAt: '2026-12-22T00:30:00.000Z',
      lastMessage: { messageId: 'm2', contentPreview: '내일 몇 시에 모여요', sentAt: '2026-12-22T00:30:00.000Z' },
    }),
    baseRoom('team', { roomType: 'team', canLeave: false, linkedTarget: { type: 'team', id: 't1', title: '방 team', route: '/teams/t1' } }),
  ];
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

async function mountList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { container } = render(<ChatListPageClient />, { wrapper });
  const element = container.querySelector('.tm-chat-mobile-pane');
  if (!(element instanceof HTMLElement)) throw new TypeError('The mobile chat pane is missing');
  const pane = within(element);
  await waitFor(() => expect(pane.getByRole('link', { name: /방 loud/ })).toBeVisible());
  const rowOf = (roomId: string) => {
    const row = pane.getByRole('link', { name: new RegExp(`방 ${roomId}`) }).closest('.tm-chat-row');
    if (!(row instanceof HTMLElement)) throw new TypeError(`Row ${roomId} is missing`);
    return row;
  };
  return { client, pane, rowOf };
}

describe('chat list: muted rooms', () => {
  it('shows a muted room with a bell-off mark, a grey count and no blue emphasis, and an unmuted room unchanged', async () => {
    const { rowOf } = await mountList();
    const quiet = rowOf('quiet');
    const loud = rowOf('loud');

    expect(within(quiet).getByText('알림 꺼짐')).toBeInTheDocument();
    const quietCount = within(quiet).getAllByLabelText('읽지 않은 메시지 12개');
    expect(quietCount.every((badge) => badge.classList.contains('tm-chat-inline-unread-muted'))).toBe(true);
    expect(quiet).not.toHaveClass('tm-chat-row-unread');
    expect(quiet.querySelector('.tm-chat-last-message')).not.toHaveClass('tm-chat-last-message-unread');

    expect(within(loud).queryByText('알림 꺼짐')).not.toBeInTheDocument();
    const loudCount = within(loud).getAllByLabelText('읽지 않은 메시지 3개');
    expect(loudCount.some((badge) => badge.classList.contains('tm-chat-inline-unread-muted'))).toBe(false);
    expect(loud).toHaveClass('tm-chat-row-unread');
    expect(loud.querySelector('.tm-chat-last-message')).toHaveClass('tm-chat-last-message-unread');
  });
});

describe('chat list: swipe actions', () => {
  it('offers leave only on rows the server says can be left, and a clear label on every button', async () => {
    const { rowOf } = await mountList();

    expect(within(rowOf('loud')).getByRole('button', { name: '방 loud 알림 끄기' })).toBeInTheDocument();
    expect(within(rowOf('loud')).getByRole('button', { name: '방 loud 나가기' })).toBeInTheDocument();
    expect(within(rowOf('quiet')).getByRole('button', { name: '방 quiet 알림 켜기' })).toBeInTheDocument();
    expect(within(rowOf('team')).getByRole('button', { name: '방 team 알림 끄기' })).toBeInTheDocument();
    expect(within(rowOf('team')).queryByRole('button', { name: /나가기/ })).not.toBeInTheDocument();
    // The row slides open by one button's width per button: 3 for a leavable room, 2 for a team room.
    const width = (roomId: string) => (rowOf(roomId).querySelector('.tm-chat-row-swipe') as HTMLElement).style.getPropertyValue('--tm-chat-actions-width');
    expect([width('loud'), width('team')]).toEqual(['216px', '144px']);
  });

  it('turns a room\'s notifications off at once, before the server answers, and keeps it off', async () => {
    const { pane, rowOf } = await mountList();
    server$.held = gate();

    fireEvent.click(pane.getByRole('button', { name: '방 loud 알림 끄기' }));

    await waitFor(() => expect(within(rowOf('loud')).getByText('알림 꺼짐')).toBeInTheDocument());
    expect(rowOf('loud')).not.toHaveClass('tm-chat-row-unread');
    expect(server$.calls).toEqual([`PATCH loud ${JSON.stringify({ mutedUntil: CHAT_MUTE_INDEFINITE })}`]);
    server$.held.release();
    await waitFor(() => expect(pane.getByRole('button', { name: '방 loud 알림 켜기' })).toBeInTheDocument());
    expect(within(rowOf('loud')).getByText('알림 꺼짐')).toBeInTheDocument();
  });

  it('puts the mute back and says why when the server refuses', async () => {
    const { pane, rowOf } = await mountList();
    server$.meFailure = '이 방의 알림 설정을 바꿀 권한이 없어요.';

    fireEvent.click(pane.getByRole('button', { name: '방 loud 알림 끄기' }));

    expect(await screen.findByText('이 방의 알림 설정을 바꿀 권한이 없어요.')).toBeInTheDocument();
    expect(within(rowOf('loud')).queryByText('알림 꺼짐')).not.toBeInTheDocument();
    expect(rowOf('loud')).toHaveClass('tm-chat-row-unread');
    expect(pane.getByRole('button', { name: '방 loud 알림 끄기' })).toBeInTheDocument();
  });

  it('moves a room into the pinned section at once and back when the pin is refused', async () => {
    const { pane } = await mountList();
    server$.meFailure = '고정할 수 없어요.';

    fireEvent.click(pane.getByRole('button', { name: '방 loud 고정' }));

    expect(await screen.findByText('고정할 수 없어요.')).toBeInTheDocument();
    expect(pane.queryByText('고정 1')).not.toBeInTheDocument();
    expect(pane.getByText('채팅방 3')).toBeInTheDocument();
  });

  it.each([
    ['mute', '방 loud 알림 끄기', (pane: ReturnType<typeof within>, rowOf: (id: string) => HTMLElement) => expect(within(rowOf('loud')).getByText('알림 꺼짐')).toBeInTheDocument()],
    ['pin', '방 loud 고정', (pane: ReturnType<typeof within>) => expect(pane.getByText('고정 1')).toBeInTheDocument()],
  ])('keeps the %s on screen when a list read that started before the tap answers while the request is still out', async (_name, buttonName, shown) => {
    const { client, pane, rowOf } = await mountList();
    server$.held = gate();
    server$.listHold = gate();
    const staleRead = server$.listHold;
    // A read that began before the tap, so it carries the row as it was.
    void client.refetchQueries({ queryKey: v1Keys.chatRooms() });
    await waitFor(() => expect(server$.listHold).toBeNull());

    fireEvent.click(pane.getByRole('button', { name: buttonName }));
    await waitFor(() => expect(server$.calls).toHaveLength(1));
    shown(pane, rowOf);
    staleRead.release();
    await new Promise((resolve) => { setTimeout(resolve, 50); });

    shown(pane, rowOf);
    server$.held.release();
    await waitFor(() => shown(pane, rowOf));
  });

  it('pins optimistically while the server is still answering', async () => {
    const { pane } = await mountList();
    server$.held = gate();

    fireEvent.click(pane.getByRole('button', { name: '방 loud 고정' }));

    await waitFor(() => expect(pane.getByText('고정 1')).toBeInTheDocument());
    expect(pane.getByText('채팅방 2')).toBeInTheDocument();
    server$.held.release();
    await waitFor(() => expect(pane.getByRole('button', { name: '방 loud 고정 해제' })).toBeInTheDocument());
  });
});

describe('chat list: leaving from a row', () => {
  it('asks first, sends nothing on cancel, and takes the room off the list on confirm', async () => {
    const { pane } = await mountList();

    fireEvent.click(pane.getByRole('button', { name: '방 loud 나가기' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('채팅방에서 나갈까요?')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(server$.calls).toEqual([]);
    expect(pane.getByRole('link', { name: /방 loud/ })).toBeInTheDocument();

    fireEvent.click(pane.getByRole('button', { name: '방 loud 나가기' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '나가기' }));

    await waitFor(() => expect(pane.queryByRole('link', { name: /방 loud/ })).not.toBeInTheDocument());
    expect(server$.calls).toEqual(['POST loud leave']);
    expect(pane.getByRole('link', { name: /방 quiet/ })).toBeInTheDocument();
  });

  it('keeps the room and reports the server\'s reason when leaving is refused', async () => {
    const { pane } = await mountList();
    server$.leaveFailure = '진행 중인 팀 컨택 대화는 나갈 수 없어요.';

    fireEvent.click(pane.getByRole('button', { name: '방 loud 나가기' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '나가기' }));

    expect(await screen.findByText('진행 중인 팀 컨택 대화는 나갈 수 없어요.')).toBeInTheDocument();
    expect(pane.getByRole('link', { name: /방 loud/ })).toBeInTheDocument();
  });
});
