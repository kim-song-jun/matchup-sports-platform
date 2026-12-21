import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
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
  linkedTargetCancelled: false, lastMessage: null, unreadCount: 0, pinned: false, muted: false, mutedUntil: null, canLeave: true,
  ...over,
});

// A mutable server that owns the ended/active split, like the real one: the page never decides what is ended.
const server$ = {
  active: [] as V1ChatRoom[],
  ended: [] as V1ChatRoom[],
  endedPageSize: 50,
  endedFailure: false,
  endedGate: null as Promise<void> | null,
  activeGate: null as Promise<void> | null,
  reads: [] as string[],
};

const page = (items: V1ChatRoom[], hasNext = false, extra: Record<string, unknown> = {}) => HttpResponse.json({
  status: 'success',
  data: { items, nextCursor: null, pageInfo: { hasNext, nextCursor: hasNext ? items.at(-1)?.roomId ?? null : null }, ...extra },
});

const server = setupServer(
  // A refused read reports itself to the client-error log; the page does not depend on that call.
  http.post('*/api/v1/logs/client-error', () => HttpResponse.json({ status: 'success', data: null })),
  http.get('*/api/v1/chat/rooms', async ({ request }) => {
    const url = new URL(request.url);
    const [section, roomType, cursor] = ['section', 'roomType', 'cursor'].map((name) => url.searchParams.get(name));
    server$.reads.push(url.search);
    const ofType = (rooms: V1ChatRoom[]) => rooms.filter((item) => !roomType || item.roomType === roomType);
    if (section === 'ended') {
      await server$.endedGate;
      if (server$.endedFailure) {
        return HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '끝난 매치를 읽지 못했어요.' }, { status: 500 });
      }
      const all = ofType(server$.ended);
      const start = cursor ? all.findIndex((item) => item.roomId === cursor) + 1 : 0;
      return page(all.slice(start, start + server$.endedPageSize), start + server$.endedPageSize < all.length);
    }
    await server$.activeGate;
    return page(ofType(server$.active), false, section === 'active' ? { endedCount: ofType(server$.ended).length } : {});
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Object.assign(server$, { endedPageSize: 50, endedFailure: false, endedGate: null, activeGate: null, reads: [] });
  server$.active = [room('live1'), room('live2')];
  server$.ended = [room('old1'), room('old2'), room('old3')];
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
  await waitFor(() => expect(pane.getByRole('link', { name: /방 live1/ })).toBeVisible());
  const group = () => pane.queryByRole('region', { name: /끝난 매치/ });
  const inGroup = () => {
    const region = group();
    if (!region) throw new TypeError('The ended group is missing');
    return within(region);
  };
  return { pane, group, inGroup };
}

const endedReads = () => server$.reads.filter((search) => search.includes('section=ended'));

describe('chat list: ended match group', () => {
  it('sizes a collapsed group by the server count, under the live rooms, without reading its rooms', async () => {
    const { pane, inGroup } = await mountList();

    expect(await pane.findByRole('heading', { name: '끝난 매치 3' })).toBeVisible();
    const toggle = inGroup().getByRole('button', { name: '펼치기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(inGroup().getByText('경기가 끝나거나 취소된 방이에요. 새 메시지가 오면 위로 올라가요.')).toBeVisible();
    expect(pane.getByRole('link', { name: /방 live2/ })).toBeVisible();
    expect(pane.queryByRole('link', { name: /방 old1/ })).not.toBeInTheDocument();
    // The live list is the whole "전체" count: ended rooms are not in it.
    expect(pane.getByRole('button', { name: '전체 2' })).toBeVisible();
    expect(server$.reads.every((search) => search.includes('section=active'))).toBe(true);
    expect(endedReads()).toEqual([]);
  });

  it('opens on tap with its rooms, closes again, and keeps the state on the button for assistive tech', async () => {
    const { pane, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 3' });

    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));

    await waitFor(() => expect(inGroup().getByRole('link', { name: /방 old3/ })).toBeVisible());
    expect(inGroup().getAllByRole('link')).toHaveLength(3);
    const toggle = inGroup().getByRole('button', { name: '접기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(toggle.getAttribute('aria-controls') ?? '')).toContainElement(inGroup().getByRole('link', { name: /방 old1/ }));
    expect(endedReads()).toHaveLength(1);

    fireEvent.click(toggle);

    expect(pane.queryByRole('link', { name: /방 old1/ })).not.toBeInTheDocument();
    expect(inGroup().getByRole('button', { name: '펼치기' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the swipe actions on an ended row', async () => {
    const { pane, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 3' });

    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));

    await waitFor(() => expect(inGroup().getByRole('button', { name: '방 old1 알림 끄기' })).toBeInTheDocument());
    expect(inGroup().getByRole('button', { name: '방 old1 나가기' })).toBeInTheDocument();
  });

  it('reads a long group page by page with its own cursor and keeps every room once', async () => {
    server$.endedPageSize = 2;
    const { pane, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 3' });

    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));

    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(2));
    // The header count is the server's, not the number of rooms loaded so far.
    expect(pane.getByRole('heading', { name: '끝난 매치 3' })).toBeVisible();
    fireEvent.click(inGroup().getByRole('button', { name: '더 보기' }));
    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(3));
    expect(inGroup().getByRole('link', { name: /방 old3/ })).toBeVisible();
    expect(inGroup().queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
    expect(endedReads()).toEqual(['?section=ended&limit=50', '?section=ended&limit=50&cursor=old2']);
  });

  it('starts a type from its first page, instead of the cursors of the type before or of its own earlier visit', async () => {
    server$.endedPageSize = 2;
    server$.ended = [room('old1'), room('tm1', { roomType: 'team_match' }), room('old2'), room('old3')];
    const { pane, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 4' });
    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));
    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(2));
    fireEvent.click(inGroup().getByRole('button', { name: '더 보기' }));
    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(4));
    server$.reads = [];

    fireEvent.click(pane.getByRole('button', { name: /^개인매치/ }));

    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(2));
    expect(inGroup().getByRole('link', { name: /방 old2/ })).toBeVisible();
    expect(endedReads()).toEqual(['?roomType=match&section=ended&limit=50']);
    expect(inGroup().getByRole('button', { name: '더 보기' })).toBeVisible();

    fireEvent.click(pane.getByRole('button', { name: /^전체/ }));

    // Back on the first type the group is one page again, not the chain of pages it had before.
    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(2));
    expect(inGroup().getByRole('link', { name: /방 tm1/ })).toBeVisible();
    expect(inGroup().queryByRole('link', { name: /방 old3/ })).not.toBeInTheDocument();
    expect(inGroup().getByRole('button', { name: '더 보기' })).toBeVisible();
  });

  it('shows no group when nothing ended, and none on a chip that has no match rooms', async () => {
    server$.ended = [];
    server$.active = [room('live1'), room('t1', { roomType: 'team' })];
    const { pane, group } = await mountList();

    expect(group()).toBeNull();

    server$.ended = [room('old1')];
    fireEvent.click(pane.getByRole('button', { name: '팀' }));
    await waitFor(() => expect(pane.getByRole('link', { name: /방 t1/ })).toBeVisible());
    expect(group()).toBeNull();
    // A team list is read without a section: it has no ended group to size.
    expect(server$.reads.at(-1)).toBe('?roomType=team&limit=50');
  });

  it('asks only for the chosen type on a match chip, for both the live list and the group', async () => {
    server$.active = [room('live1'), room('tm1', { roomType: 'team_match' })];
    server$.ended = [room('old1'), room('oldtm', { roomType: 'team_match' })];
    const { pane, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 2' });

    fireEvent.click(pane.getByRole('button', { name: /^팀매치/ }));
    await pane.findByRole('heading', { name: '끝난 매치 1' });
    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));

    await waitFor(() => expect(inGroup().getByRole('link', { name: /방 oldtm/ })).toBeVisible());
    expect(inGroup().queryByRole('link', { name: /방 old1/ })).not.toBeInTheDocument();
    expect(endedReads().at(-1)).toBe('?roomType=team_match&section=ended&limit=50');
  });

  it('says there are no live rooms, instead of a generic empty page, when every room has ended', async () => {
    server$.active = [];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<QueryClientProvider client={client}><ChatListPageClient /></QueryClientProvider>);
    const pane = within(container.querySelector('.tm-chat-mobile-pane') as HTMLElement);

    expect(await pane.findByRole('heading', { name: '끝난 매치 3' })).toBeVisible();
    expect(pane.getByText('진행 중인 채팅방이 없어요.')).toBeVisible();
    expect(pane.queryByText('아직 채팅방이 없어요')).not.toBeInTheDocument();
  });

  it('reports a group that cannot be read, and reads it again on request', async () => {
    server$.endedFailure = true;
    const { pane, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 3' });

    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));
    expect(await pane.findByText('끝난 매치를 불러오지 못했어요')).toBeVisible();

    server$.endedFailure = false;
    fireEvent.click(pane.getByRole('button', { name: '다시 불러오기' }));

    await waitFor(() => expect(inGroup().getByRole('link', { name: /방 old1/ })).toBeVisible());
  });

  it('brings an ended room up to the live list at once when it gets a new message, and counts the group down', async () => {
    const { pane, group, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 3' });
    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));
    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(3));
    // Both reads are stuck, so only the cached pages can move the room at once.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    server$.endedGate = held;
    server$.activeGate = held;
    // The server moves the room: a new message ends its quiet period.
    const moved = { ...room('old2'), lastMessage: { messageId: 'new-1', contentPreview: '후기 올렸어요', sentAt: '2026-12-22T01:00:00.000Z' }, unreadCount: 1 };
    server$.ended = server$.ended.filter((item) => item.roomId !== 'old2');
    server$.active = [moved, ...server$.active];

    socketHandlers['chat:message']({
      messageId: 'new-1', roomId: 'old2', messageType: 'text', content: '후기 올렸어요', imageUrl: null, shareCard: null, file: null,
      status: 'sent', sentAt: '2026-12-22T01:00:00.000Z', senderUserId: 'someone', sender: { userId: 'someone', displayName: '상대', profileImageUrl: null },
    });

    await waitFor(() => expect(pane.getByRole('heading', { name: '끝난 매치 2' })).toBeVisible());
    expect(inGroup().queryByRole('link', { name: /방 old2/ })).not.toBeInTheDocument();
    expect(inGroup().getAllByRole('link')).toHaveLength(2);
    const liveLink = pane.getByRole('link', { name: /방 old2/ });
    expect(group()?.contains(liveLink)).toBe(false);
    expect(pane.getAllByRole('link', { name: /방 old2/ })).toHaveLength(1);
    // It heads the live list with the new message and counts as unread, and a room of another type is not touched.
    expect(pane.getAllByRole('link')[0]).toBe(liveLink);
    expect(liveLink).toHaveTextContent('후기 올렸어요');
    release();
  });
});
