import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1Keys } from '@/lib/query-keys';
import type { V1ChatRoom } from '@/types/api';
import { ChatListPageClient } from './community-api-clients';

const socketHandlers: Record<string, (payload: unknown) => void> = {};
vi.mock('next/navigation', () => ({
  usePathname: () => '/chat',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
// Only the socket is replaced: the queries, the HTTP calls and the list view are the real ones.
vi.mock('@/lib/v1-socket', () => ({
  getV1Socket: () => ({ on: (event: string, handler: (payload: unknown) => void) => { socketHandlers[event] = handler; }, off: vi.fn() }),
}));

const room = (roomId: string, over: Partial<V1ChatRoom> = {}): V1ChatRoom => ({
  roomId, roomType: 'match', title: `방 ${roomId}`, status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: `m-${roomId}`, title: `방 ${roomId}`, route: `/matches/m-${roomId}` },
  linkedTargetCancelled: false, lastMessageAt: null, createdAt: '2026-12-01T00:00:00.000Z', lastMessage: null, unreadCount: 0, pinned: false, muted: false, mutedUntil: null, canLeave: true,
  ...over,
});

// The rooms in the server's order, handed out two at a time. `gate` holds every answer that starts while it is set.
const server$ = { rooms: [] as V1ChatRoom[], failure: false, gate: null as Promise<void> | null, reads: [] as string[] };
const PAGE = 2;

const server = setupServer(
  // A refused read reports itself to the client-error log; the page does not depend on that call.
  http.post('*/api/v1/logs/client-error', () => HttpResponse.json({ status: 'success', data: null })),
  http.get('*/api/v1/chat/rooms', async ({ request }) => {
    const url = new URL(request.url);
    const [section, roomType, cursor] = ['section', 'roomType', 'cursor'].map((name) => url.searchParams.get(name));
    server$.reads.push(url.search);
    await server$.gate;
    if (server$.failure) {
      return HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '방 목록을 읽지 못했어요.' }, { status: 500 });
    }
    const listed = server$.rooms.filter((item) => !roomType || item.roomType === roomType);
    const start = cursor ? listed.findIndex((item) => item.roomId === cursor) + 1 : 0;
    const items = listed.slice(start, start + PAGE);
    const hasNext = start + PAGE < listed.length;
    return HttpResponse.json({ status: 'success', data: {
      items, nextCursor: null, pageInfo: { hasNext, nextCursor: hasNext ? items.at(-1)?.roomId ?? null : null }, ...(section === 'active' ? { endedCount: 0 } : {}),
    } });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Object.assign(server$, { rooms: ['a', 'b', 'c', 'd', 'e'].map((id) => room(id)), failure: false, gate: null, reads: [] });
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
  for (const key of Object.keys(socketHandlers)) delete socketHandlers[key];
});

async function mountList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(v1Keys.authMe(), { user: { id: 'viewer' } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { container } = render(<ChatListPageClient />, { wrapper });
  const element = container.querySelector('.tm-chat-mobile-pane');
  if (!(element instanceof HTMLElement)) throw new TypeError('The mobile chat pane is missing');
  const pane = within(element);
  await waitFor(() => expect(pane.getByRole('link', { name: /방 a/ })).toBeVisible());
  const shown = () => pane.queryAllByRole('link').map((link) => /방 (t\d|[a-z]+)/.exec(link.textContent ?? '')?.[1]);
  const press = (name = '더 보기') => fireEvent.click(pane.getByRole('button', { name }));
  return { client, pane, shown, press };
}
function hold() {
  let release = () => {};
  server$.gate = new Promise<void>((resolve) => { release = resolve; });
  return () => { server$.gate = null; release(); };
}
const refocus = () => act(() => { window.dispatchEvent(new Event('focus')); });
const arrive = (roomId: string, messageId: string) => act(() => socketHandlers['chat:message']({
  messageId, roomId, messageType: 'text', content: `새 글 ${messageId}`, imageUrl: null, shareCard: null, file: null,
  status: 'sent', sentAt: '2026-12-22T01:00:00.000Z', senderUserId: 'someone', sender: { userId: 'someone', displayName: '상대', profileImageUrl: null },
}));

describe('chat list: rooms past the first page', () => {
  it('counts with a "+" while there are more, reads the next rooms on tap, and ends with the exact count', async () => {
    const { pane, shown, press } = await mountList();

    expect(shown()).toEqual(['a', 'b']);
    expect(pane.getByRole('button', { name: '전체 2+' })).toBeVisible();
    expect(pane.getByRole('region', { name: '채팅방 2+' })).toBeVisible();

    press();
    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd']));
    expect(pane.getByRole('button', { name: '전체 4+' })).toBeVisible();

    press();
    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd', 'e']));
    expect(pane.getByRole('button', { name: '전체 5' })).toBeVisible();
    expect(pane.getByRole('region', { name: '채팅방 5' })).toBeVisible();
    expect(pane.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
    expect(server$.reads).toEqual(['?section=active&limit=50', '?section=active&limit=50&cursor=b', '?section=active&limit=50&cursor=d']);
  });

  it('has no button and a plain count when one page holds every room', async () => {
    server$.rooms = [room('a'), room('b')];
    const { pane } = await mountList();

    expect(pane.getByRole('button', { name: '전체 2' })).toBeVisible();
    expect(pane.getByRole('region', { name: '채팅방 2' })).toBeVisible();
    expect(pane.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('pages a chosen type on its own, and leaves the whole list where it was', async () => {
    server$.rooms = [room('a'), room('t1', { roomType: 'team' }), room('t2', { roomType: 'team' }), room('b'), room('t3', { roomType: 'team' })];
    const { pane, shown, press } = await mountList();
    const release = hold();
    fireEvent.click(pane.getByRole('button', { name: '팀' }));
    // Rows of the whole list stand in until the type is read; how many there are, and whether there are more, is not known yet.
    await waitFor(() => expect(shown()).toEqual(['t1']));
    expect(pane.getByRole('button', { name: '팀' })).toHaveAttribute('aria-pressed', 'true');
    expect(pane.getByRole('region', { name: '채팅방 1' })).toBeVisible();
    release();
    await waitFor(() => expect(shown()).toEqual(['t1', 't2']));
    expect(pane.getByRole('button', { name: '팀 2+' })).toBeVisible();

    press();

    await waitFor(() => expect(shown()).toEqual(['t1', 't2', 't3']));
    expect(pane.getByRole('button', { name: '팀 3' })).toBeVisible();
    expect(pane.getByRole('button', { name: '전체 2+' })).toBeVisible();
    expect(server$.reads.at(-1)).toBe('?roomType=team&limit=50&cursor=t2');
  });

  it('keeps the rooms and says so when the next page fails, and reads it again on request', async () => {
    const { pane, shown, press } = await mountList();
    server$.failure = true;
    press();

    expect(await pane.findByRole('alert')).toHaveTextContent('다음 목록을 불러오지 못했어요. 다시 시도해 주세요.');
    expect(shown()).toEqual(['a', 'b']);
    expect(pane.queryByText('채팅방을 불러오지 못했어요')).not.toBeInTheDocument();

    server$.failure = false;
    press('다시 불러오기');

    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd']));
    expect(pane.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not turn a failed next page into a failed list while the list is read again, and asks for the page again only on a tap', async () => {
    const { pane, shown, press } = await mountList();
    server$.failure = true;
    press();
    await pane.findByRole('alert');
    server$.failure = false;
    const release = hold();
    const before = server$.reads.length;

    await refocus();
    await waitFor(() => expect(server$.reads).toHaveLength(before + 1));

    expect(pane.queryByText('채팅방을 불러오지 못했어요')).not.toBeInTheDocument();
    expect(shown()).toEqual(['a', 'b']);
    release();
    expect(await pane.findByRole('button', { name: '더 보기' })).toBeEnabled();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(server$.reads).toHaveLength(before + 1);
    expect(shown()).toEqual(['a', 'b']);
  });

  it('does not bring a page back by itself when the list has shrunk below it and grown again', async () => {
    const { pane, shown, press } = await mountList();
    press();
    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd']));
    const all = server$.rooms;
    server$.rooms = all.slice(0, 2);
    await refocus();
    await waitFor(() => expect(shown()).toEqual(['a', 'b']));

    server$.rooms = all;
    await refocus();

    expect(await pane.findByRole('button', { name: '더 보기' })).toBeEnabled();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(shown()).toEqual(['a', 'b']);
  });

  it('answers a tap made while the list is being read again, once that read is in', async () => {
    const { pane, shown, press } = await mountList();
    const release = hold();
    await refocus();
    await waitFor(() => expect(server$.reads).toHaveLength(2));

    press();

    expect(await pane.findByRole('button', { name: '불러오는 중…' })).toBeDisabled();
    expect(server$.reads).toHaveLength(2);
    release();
    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd']));
    expect(server$.reads.slice(1)).toEqual(['?section=active&limit=50', '?section=active&limit=50&cursor=b']);
  });

  it('still brings the next rooms when their read is cancelled, as a pin or a read receipt does to every list read', async () => {
    const { client, shown, press } = await mountList();
    const release = hold();
    press();
    await waitFor(() => expect(server$.reads).toHaveLength(2));

    await act(async () => { await client.cancelQueries({ queryKey: v1Keys.chatRooms() }); });
    release();

    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd']));
  });

  it('hides no room when a new one at the top pushes the page boundary down', async () => {
    const { shown, press } = await mountList();
    press();
    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd']));
    server$.rooms = [room('new'), ...server$.rooms];

    await refocus();

    // Two pages again, the second from the fresh first one: nothing between them is skipped.
    await waitFor(() => expect(shown()).toEqual(['new', 'a', 'b', 'c']));
    press();
    await waitFor(() => expect(shown()).toEqual(['new', 'a', 'b', 'c', 'd', 'e']));
  });

  it('moves a room of a later page to the top on a new message, without reading the list again', async () => {
    const { pane, shown, press } = await mountList();
    press();
    await waitFor(() => expect(shown()).toEqual(['a', 'b', 'c', 'd']));
    const before = server$.reads.length;

    await arrive('c', 'm-1');

    await waitFor(() => expect(shown()).toEqual(['c', 'a', 'b', 'd']));
    expect(pane.getByRole('link', { name: /방 c/ })).toHaveTextContent('새 글 m-1');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(server$.reads).toHaveLength(before);
  });

  it('continues after the last room shown when the room the next page starts from has moved to the top', async () => {
    const { shown, press } = await mountList();
    // b is the cursor of the next page; on the server its message puts it first.
    server$.rooms = ['b', 'a', 'c', 'd', 'e'].map((id) => room(id));
    await arrive('b', 'm-1');
    await waitFor(() => expect(server$.reads).toHaveLength(2));
    await waitFor(() => expect(shown()).toEqual(['b', 'a']));

    press();

    await waitFor(() => expect(shown()).toEqual(['b', 'a', 'c', 'd']));
    expect(server$.reads.at(-1)).toBe('?section=active&limit=50&cursor=a');
  });
});
