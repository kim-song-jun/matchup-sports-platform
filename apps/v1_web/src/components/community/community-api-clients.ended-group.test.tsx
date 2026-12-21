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

// A mutable server that owns the ended/active split, like the real one: the page never decides what is ended.
const server$ = {
  active: [] as V1ChatRoom[],
  ended: [] as V1ChatRoom[],
  endedPageSize: 50,
  endedFailure: false,
  endedGate: null as Promise<void> | null,
  activeGate: null as Promise<void> | null,
  pinGate: null as Promise<void> | null,
  pinFailure: false,
  // Rooms that sit in the ended group only because they are quiet: unpinned, they go back to it.
  quiet: new Set<string>(),
  reads: [] as string[],
};

const page = (items: V1ChatRoom[], hasNext = false, extra: Record<string, unknown> = {}) => HttpResponse.json({
  status: 'success',
  data: { items, nextCursor: null, pageInfo: { hasNext, nextCursor: hasNext ? items.at(-1)?.roomId ?? null : null }, ...extra },
});

const server = setupServer(
  // A refused read reports itself to the client-error log; the page does not depend on that call.
  http.post('*/api/v1/logs/client-error', () => HttpResponse.json({ status: 'success', data: null })),
  http.patch('*/api/v1/chat/rooms/:roomId/me', async ({ request, params }) => {
    const { pinned } = await request.json() as { pinned: boolean };
    const roomId = String(params.roomId);
    await server$.pinGate;
    if (server$.pinFailure) {
      return HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '고정을 바꾸지 못했어요.' }, { status: 500 });
    }
    // Like the server: a pinned room is never in the ended group, and a quiet one goes back to it when unpinned.
    const from = pinned ? server$.ended : server$.active;
    const moving = from.find((item) => item.roomId === roomId);
    if (pinned && moving) {
      server$.quiet.add(roomId);
      server$.ended = server$.ended.filter((item) => item.roomId !== roomId);
      server$.active = [...server$.active, { ...moving, pinned }];
    } else if (!pinned && moving && server$.quiet.has(roomId)) {
      server$.active = server$.active.filter((item) => item.roomId !== roomId);
      server$.ended = [...server$.ended, { ...moving, pinned }];
    } else {
      server$.active = server$.active.map((item) => (item.roomId === roomId ? { ...item, pinned } : item));
    }
    return HttpResponse.json({ status: 'success', data: { roomId, status: 'active', pinned, mutedUntil: null, lastReadMessageId: null } });
  }),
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
      // A cursor room that is no longer in the group has moved to the front of the list (it got a new message): the
      // page it opens starts from the top, like the real list.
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
  Object.assign(server$, { endedPageSize: 50, endedFailure: false, endedGate: null, activeGate: null, pinGate: null, pinFailure: false, quiet: new Set<string>(), reads: [] });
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
const shownIn = (group: ReturnType<typeof within>) => group.getAllByRole('link').map((link: HTMLElement) => /방 (\w+)/.exec(link.textContent ?? '')?.[1]);
const refocus = () => act(() => { window.dispatchEvent(new Event('focus')); });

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

  it('shows only room-row placeholders inside the group while its rooms load, and no page-level skeleton', async () => {
    let release = () => {};
    server$.endedGate = new Promise<void>((resolve) => { release = resolve; });
    const { pane, group, inGroup } = await mountList();
    await pane.findByRole('heading', { name: '끝난 매치 3' });
    expect(group()).not.toHaveAttribute('aria-busy');

    fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));

    await waitFor(() => expect(group()).toHaveAttribute('aria-busy', 'true'));
    const region = group()!;
    // The page skeleton is a search bar, chips and cards; none of that belongs inside the group or anywhere on the list.
    expect(region.querySelector('.tm-skeleton-page')).toBeNull();
    expect(region.closest('.tm-chat-mobile-pane')?.querySelector('.tm-skeleton-page')).toBeNull();
    const placeholders = [...region.querySelectorAll('.tm-chat-row')];
    expect(placeholders).toHaveLength(3);
    for (const placeholder of placeholders) {
      expect(placeholder.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(placeholder.querySelectorAll('.tm-skeleton').length).toBeGreaterThan(0);
    }
    expect(inGroup().getByRole('heading', { name: '끝난 매치 3' })).toBeVisible();
    expect(inGroup().getByRole('button', { name: '접기' })).toHaveAttribute('aria-expanded', 'true');

    release();
    await waitFor(() => expect(inGroup().getAllByRole('link')).toHaveLength(3));
    expect(group()).not.toHaveAttribute('aria-busy');
    expect(group()!.querySelector('.tm-skeleton')).toBeNull();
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

  it('starts a type from its first page, and walks the pages it already had again from a fresh first page on return', async () => {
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

    // Back on the first type its pages are shown at once and read again, the second by the cursor of the fresh first.
    await waitFor(() => expect(endedReads()).toEqual([
      '?roomType=match&section=ended&limit=50', '?section=ended&limit=50', '?section=ended&limit=50&cursor=tm1',
    ]));
    expect(shownIn(inGroup())).toEqual(['old1', 'tm1', 'old2', 'old3']);
  });

  describe('when the group changes while its pages are open', () => {
    async function openTwoPages() {
      server$.endedPageSize = 2;
      server$.ended = [room('o1'), room('o2'), room('o3'), room('o4')];
      const view = await mountList();
      await view.pane.findByRole('heading', { name: '끝난 매치 4' });
      fireEvent.click(view.inGroup().getByRole('button', { name: '펼치기' }));
      await waitFor(() => expect(shownIn(view.inGroup())).toEqual(['o1', 'o2']));
      fireEvent.click(view.inGroup().getByRole('button', { name: '더 보기' }));
      await waitFor(() => expect(shownIn(view.inGroup())).toEqual(['o1', 'o2', 'o3', 'o4']));
      return view;
    }

    it('shows no room twice when a room of the first page leaves and the next ones move up', async () => {
      const { inGroup } = await openTwoPages();
      server$.ended = server$.ended.filter((item) => item.roomId !== 'o1');

      await refocus();

      await waitFor(() => expect(shownIn(inGroup())).toEqual(['o2', 'o3', 'o4']));
    });

    it('hides no room when a room enters the group at the top and pushes the page boundary down', async () => {
      const { inGroup } = await openTwoPages();
      server$.ended = [room('n0'), ...server$.ended];

      await refocus();

      // Still two pages of two, now from the new first page: nothing between them is skipped.
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['n0', 'o1', 'o2', 'o3']));
      fireEvent.click(inGroup().getByRole('button', { name: '더 보기' }));
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['n0', 'o1', 'o2', 'o3', 'o4']));
    });

    it('keeps the next pages when the room a cursor points at has left the group', async () => {
      server$.endedPageSize = 2;
      server$.ended = [room('o1'), room('o2'), room('o3'), room('o4')];
      const { pane, inGroup } = await mountList();
      await pane.findByRole('heading', { name: '끝난 매치 4' });
      fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['o1', 'o2']));
      // o2, the cursor of the next page, gets a message and leaves the group.
      server$.ended = server$.ended.filter((item) => item.roomId !== 'o2');
      socketHandlers['chat:message']({
        messageId: 'new-1', roomId: 'o2', messageType: 'text', content: '후기', imageUrl: null, shareCard: null, file: null,
        status: 'sent', sentAt: '2026-12-22T01:00:00.000Z', senderUserId: 'someone', sender: { userId: 'someone', displayName: '상대', profileImageUrl: null },
      });
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['o1']));

      fireEvent.click(inGroup().getByRole('button', { name: '더 보기' }));

      // The page o2 opens starts at the top again: o1 comes back once, and nothing after o2 is lost.
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['o1', 'o3']));
      fireEvent.click(inGroup().getByRole('button', { name: '더 보기' }));
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['o1', 'o3', 'o4']));
    });

    it('keeps the rooms read so far when the next page fails, and reads that page again on request', async () => {
      server$.endedPageSize = 2;
      server$.ended = [room('o1'), room('o2'), room('o3')];
      const { pane, inGroup } = await mountList();
      await pane.findByRole('heading', { name: '끝난 매치 3' });
      fireEvent.click(inGroup().getByRole('button', { name: '펼치기' }));
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['o1', 'o2']));
      server$.endedFailure = true;
      fireEvent.click(inGroup().getByRole('button', { name: '더 보기' }));
      const retry = await inGroup().findByRole('button', { name: '더 불러오지 못했어요. 다시 불러오기' });
      expect(shownIn(inGroup())).toEqual(['o1', 'o2']);

      server$.endedFailure = false;
      fireEvent.click(retry);

      await waitFor(() => expect(shownIn(inGroup())).toEqual(['o1', 'o2', 'o3']));
    });

    it('keeps the rooms on screen when a refresh in the background fails', async () => {
      const { pane, inGroup } = await openTwoPages();
      server$.endedFailure = true;

      const before = endedReads().length;

      await refocus();

      await waitFor(() => expect(endedReads()).toHaveLength(before + 1));
      // The failing answer lands after the request was seen.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
      expect(shownIn(inGroup())).toEqual(['o1', 'o2', 'o3', 'o4']);
      expect(pane.queryByText('끝난 매치를 불러오지 못했어요')).not.toBeInTheDocument();
    });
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
    const moved = { ...room('old2'), lastMessageAt: '2026-12-22T01:00:00.000Z', lastMessage: { messageId: 'new-1', contentPreview: '후기 올렸어요', sentAt: '2026-12-22T01:00:00.000Z' }, unreadCount: 1 };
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

  describe('pinning a room from the group', () => {
    // Both reads are stuck, so only the cached lists can show where the room is until the pin is answered.
    function holdReads() {
      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      server$.endedGate = held;
      server$.activeGate = held;
      return release;
    }
    function holdPin() {
      let release = () => {};
      server$.pinGate = new Promise<void>((resolve) => { release = resolve; });
      return release;
    }
    async function openGroup() {
      const view = await mountList();
      await view.pane.findByRole('heading', { name: '끝난 매치 3' });
      fireEvent.click(view.inGroup().getByRole('button', { name: '펼치기' }));
      await waitFor(() => expect(shownIn(view.inGroup())).toEqual(['old1', 'old2', 'old3']));
      return view;
    }

    it('moves the room to the pinned rooms of the live list and counts the group down at once, and back again when the server refuses', async () => {
      const { pane, group, inGroup } = await openGroup();
      const releaseReads = holdReads();
      const releasePin = holdPin();
      server$.pinFailure = true;

      fireEvent.click(inGroup().getByRole('button', { name: '방 old2 고정' }));

      await waitFor(() => expect(pane.getByRole('heading', { name: '끝난 매치 2' })).toBeVisible());
      expect(shownIn(inGroup())).toEqual(['old1', 'old3']);
      expect(pane.getByText('고정 1')).toBeVisible();
      const pinned = pane.getAllByRole('link', { name: /방 old2/ });
      expect(pinned).toHaveLength(1);
      expect(group()?.contains(pinned[0] ?? null)).toBe(false);

      releasePin();

      await waitFor(() => expect(pane.getByRole('heading', { name: '끝난 매치 3' })).toBeVisible());
      expect(shownIn(inGroup())).toEqual(['old1', 'old2', 'old3']);
      expect(pane.queryByText('고정 1')).not.toBeInTheDocument();
      expect(pane.getAllByRole('link', { name: /방 old2/ })).toHaveLength(1);
      releaseReads();
    });

    it('keeps the room out of the group once the server accepts the pin, and takes it back into the group when it is unpinned', async () => {
      const { pane, inGroup } = await openGroup();
      const releaseReads = holdReads();

      fireEvent.click(inGroup().getByRole('button', { name: '방 old2 고정' }));

      await waitFor(() => expect(pane.getByRole('heading', { name: '끝난 매치 2' })).toBeVisible());
      await waitFor(() => expect(server$.active.map((item) => item.roomId)).toContain('old2'));
      releaseReads();
      await waitFor(() => expect(shownIn(inGroup())).toEqual(['old1', 'old3']));
      expect(pane.getByRole('heading', { name: '끝난 매치 2' })).toBeVisible();
      expect(pane.getByText('고정 1')).toBeVisible();

      fireEvent.click(pane.getByRole('button', { name: '방 old2 고정 해제' }));

      await waitFor(() => expect(pane.getByRole('heading', { name: '끝난 매치 3' })).toBeVisible());
      await waitFor(() => expect([...shownIn(inGroup())].sort()).toEqual(['old1', 'old2', 'old3']));
      expect(pane.queryByText('고정 1')).not.toBeInTheDocument();
      expect(pane.getAllByRole('link', { name: /방 old2/ })).toHaveLength(1);
    });
  });
});
