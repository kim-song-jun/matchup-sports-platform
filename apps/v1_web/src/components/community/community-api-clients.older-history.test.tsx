import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createV1QueryClient } from '@/lib/query-client';
import { v1Keys } from '@/lib/query-keys';
import type { V1ChatMessage } from '@/types/api';
import { clients, deferred, message, releaseMessageSyncRequests, restoreViewport, roomDetail, sendResult, server, state, timestamp } from './community-api-clients.message-sync.fixture';
import { chatMessagesPage } from '@/test/msw/handlers';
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

vi.setConfig({ testTimeout: 15_000 });

/**
 * jsdom has no IntersectionObserver: this one records what is watched, and the test says when it comes into view.
 * Once `view.top` is set the older-history row stays in view, and a new observer reports it at once, as browsers do.
 */
const watched = new Set<{ node: Element; fire: () => void }>();
const view = { top: false };
class TestIntersectionObserver {
  private readonly entries: { node: Element; fire: () => void }[] = [];
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(node: Element) {
    const entry = { node, fire: () => this.callback([{ isIntersecting: true, target: node } as IntersectionObserverEntry], this as unknown as IntersectionObserver) };
    this.entries.push(entry);
    watched.add(entry);
    if (view.top && node.classList.contains('tm-chat-older-sentinel')) {
      setTimeout(() => { if (watched.has(entry)) act(() => entry.fire()); });
    }
  }
  disconnect() {
    for (const entry of this.entries) watched.delete(entry);
  }
  unobserve() {}
  takeRecords() { return []; }
}

/** The viewer scrolls near the top of the thread: whatever watches the older-history row sees it. */
function reachTop() {
  const sentinels = [...watched].filter((entry) => entry.node.classList.contains('tm-chat-older-sentinel'));
  act(() => { for (const entry of sentinels) entry.fire(); });
  return sentinels.length;
}

/** 60 messages, one a minute, m001 the oldest. The first page (50) ends at m011. */
function history(count: number): V1ChatMessage[] {
  return Array.from({ length: count }, (_, index) => ({
    ...message(`m${String(index + 1).padStart(3, '0')}`, `대화 ${index + 1}`),
    sentAt: new Date(Date.UTC(2026, 9, 8, 0, index)).toISOString(),
  }));
}

const olderRequests: string[] = [];
function countOlderRequests() {
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname.endsWith('/messages') && url.searchParams.get('direction') === 'before') {
      olderRequests.push(url.searchParams.get('cursor') ?? '');
    }
  });
}

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  countOlderRequests();
});
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
  state.messages = history(60);
  state.listRequests = 0;
  state.reads.detail = 0;
  state.reads.messages = 0;
  state.refreshGate = undefined;
  olderRequests.length = 0;
  watched.clear();
  view.top = false;
});
afterEach(() => {
  restoreViewport();
  releaseMessageSyncRequests();
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  socket.listeners.clear();
  server.resetHandlers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const thread = () => document.querySelector('.tm-chat-thread') as HTMLElement;
const shown = (text: string) => within(thread()).queryAllByText(text);

async function openRoom(client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  client.setQueryData(v1Keys.authMe(), { user: { id: 'user-a' } });
  clients.push(client);
  render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
  await waitFor(() => expect(shown('대화 60')).toHaveLength(1));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  return client;
}

describe('이전 대화 불러오기', () => {
  it('위쪽에 닿으면 가장 오래된 메시지 다음부터 이어 받고, 처음에 닿으면 팀 방 끝 안내로 바뀐다', async () => {
    await openRoom();
    expect(shown('대화 11')).toHaveLength(1);
    expect(shown('대화 10')).toHaveLength(0);
    expect(olderRequests).toEqual([]);

    expect(reachTop()).toBe(1);

    await waitFor(() => expect(shown('대화 1')).toHaveLength(1));
    expect(olderRequests).toEqual(['m011']);
    // Each message once, oldest at the top.
    const items = [...thread().querySelectorAll('[data-chat-item]')].map((item) => item.getAttribute('data-chat-item'));
    expect(items).toHaveLength(60);
    expect(items[0]).toBe('m001');
    expect(items.at(-1)).toBe('m060');
    expect(within(thread()).getByText('들어오기 전 대화는 보이지 않아요')).toBeInTheDocument();
    expect(within(thread()).queryByText('대화의 처음이에요')).not.toBeInTheDocument();
    expect(await screen.findByText('이전 메시지 10개를 불러왔어요')).toHaveAttribute('role', 'status');
    // Nothing left to watch at the beginning.
    expect(reachTop()).toBe(0);
    // Nobody was on the load button, so focus is left where it was.
    expect(document.activeElement).toBe(document.body);
  });

  it('팀 방이 아니면 처음 안내는 「대화의 처음이에요」이고, 키보드용 버튼으로도 불러온다', async () => {
    server.use(http.get('*/api/v1/chat/rooms/room-1', () => HttpResponse.json({
      status: 'success', data: { ...roomDetail, roomType: 'match', linkedTarget: { type: 'match', id: 'match-1', title: '매치', route: '/matches/match-1' } }, timestamp,
    })));
    await openRoom();

    fireEvent.click(within(thread()).getByRole('button', { name: '이전 대화 불러오기' }));

    await waitFor(() => expect(within(thread()).getByText('대화의 처음이에요')).toBeInTheDocument());
    expect(olderRequests).toEqual(['m011']);
    expect(within(thread()).queryByText('들어오기 전 대화는 보이지 않아요')).not.toBeInTheDocument();
    expect(within(thread()).queryByRole('button', { name: '이전 대화 불러오기' })).not.toBeInTheDocument();
  });

  it('키보드 초점이 「이전 대화 불러오기」에 있는 채로 자동으로 처음까지 받으면, 초점은 대화 내용으로 옮긴다', async () => {
    await openRoom();
    const button = within(thread()).getByRole('button', { name: '이전 대화 불러오기' });
    act(() => { button.focus(); });

    reachTop();

    await waitFor(() => expect(within(thread()).getByText('들어오기 전 대화는 보이지 않아요')).toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: '대화 내용' })));
  });

  it('초점이 이미 버튼을 떠났으면, 처음까지 받아도 초점을 가져오지 않는다', async () => {
    await openRoom();
    act(() => { within(thread()).getByRole('button', { name: '이전 대화 불러오기' }).focus(); });
    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    act(() => { input.focus(); });

    reachTop();

    await waitFor(() => expect(within(thread()).getByText('들어오기 전 대화는 보이지 않아요')).toBeInTheDocument());
    await new Promise((done) => setTimeout(done, 50));
    expect(document.activeElement).toBe(input);
  });

  it('버튼을 누르고 받는 사이 다른 곳으로 초점을 옮겼으면, 처음까지 받아도 그대로 둔다', async () => {
    await openRoom();
    fireEvent.click(within(thread()).getByRole('button', { name: '이전 대화 불러오기' }));
    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    act(() => { input.focus(); });

    await waitFor(() => expect(within(thread()).getByText('들어오기 전 대화는 보이지 않아요')).toBeInTheDocument());
    await new Promise((done) => setTimeout(done, 50));
    expect(document.activeElement).toBe(input);
  });

  it('실패하면 실패 줄과 「다시 불러오기」를 보이고 저절로 다시 부르지 않으며, 누르면 이어 받는다', async () => {
    let fail = true;
    server.use(http.get('*/api/v1/chat/rooms/room-1/messages', ({ request }) => {
      if (fail && new URL(request.url).searchParams.has('cursor')) {
        return HttpResponse.json({ status: 'error', statusCode: 503, code: 'SERVICE_UNAVAILABLE', message: '잠시 후 다시 시도해 주세요.' }, { status: 503 });
      }
      return undefined;
    }));
    await openRoom();

    reachTop();

    const alert = await within(thread()).findByRole('alert');
    expect(alert).toHaveTextContent('이전 대화를 불러오지 못했어요');
    // The loaded conversation and the composer stay usable; only the older row failed.
    expect(shown('대화 60')).toHaveLength(1);
    expect(screen.queryByText('메시지를 불러오지 못했어요')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeEnabled();
    // No automatic retry, even when the row is in view again.
    expect(reachTop()).toBe(0);
    await new Promise((done) => setTimeout(done, 50));
    expect(olderRequests).toEqual(['m011']);

    fail = false;
    fireEvent.click(within(thread()).getByRole('button', { name: '다시 불러오기' }));

    await waitFor(() => expect(shown('대화 1')).toHaveLength(1));
    expect(olderRequests).toEqual(['m011', 'm011']);
    expect(within(thread()).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('앱의 기본 재시도 정책에서 일시적 실패는 1초 뒤 한 번만 다시 보내고, 실패 줄이 뜬 뒤에는 저절로 부르지 않는다', async () => {
    server.use(http.get('*/api/v1/chat/rooms/room-1/messages', ({ request }) => (new URL(request.url).searchParams.has('cursor')
      ? HttpResponse.json({ status: 'error', statusCode: 503, code: 'SERVICE_UNAVAILABLE', message: '잠시 후 다시 시도해 주세요.' }, { status: 503 })
      : undefined)));
    await openRoom(createV1QueryClient());

    reachTop();
    await waitFor(() => expect(olderRequests).toEqual(['m011']));
    // The retry waits inside the same load: the row still says it is loading, no failure yet.
    expect(within(thread()).getByText('이전 대화를 불러오는 중이에요')).toBeInTheDocument();
    expect(within(thread()).queryByRole('alert')).not.toBeInTheDocument();

    const alert = await within(thread()).findByRole('alert', {}, { timeout: 5000 });
    expect(alert).toHaveTextContent('이전 대화를 불러오지 못했어요');
    expect(olderRequests).toEqual(['m011', 'm011']);
    await new Promise((done) => setTimeout(done, 2500));
    expect(olderRequests).toEqual(['m011', 'm011']);
  }, 15_000);

  it('앱의 기본 재시도 정책에서 4xx 실패는 다시 보내지 않고 바로 실패 줄을 띄운다', async () => {
    server.use(http.get('*/api/v1/chat/rooms/room-1/messages', ({ request }) => (new URL(request.url).searchParams.has('cursor')
      ? HttpResponse.json({ status: 'error', statusCode: 400, code: 'VALIDATION_FAILED', message: '요청을 확인해 주세요.' }, { status: 400 })
      : undefined)));
    await openRoom(createV1QueryClient());

    reachTop();

    expect(await within(thread()).findByRole('alert')).toHaveTextContent('이전 대화를 불러오지 못했어요');
    await new Promise((done) => setTimeout(done, 1500));
    expect(olderRequests).toEqual(['m011']);
  }, 15_000);

  it('이전 대화를 불러온 뒤 보낸 메시지는 한 번만 보이고, 불러온 대화도 그대로 남는다', async () => {
    server.use(http.post('*/api/v1/chat/rooms/room-1/messages', async ({ request }) => {
      const { content } = await request.json() as { content: string };
      state.messages.push({ ...message('m061', content), sentAt: timestamp });
      return sendResult('m061', content);
    }));
    await openRoom();
    reachTop();
    await waitFor(() => expect(shown('대화 1')).toHaveLength(1));

    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '새로 보낸 말' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument());
    await waitFor(() => expect(shown('새로 보낸 말')).toHaveLength(1));
    expect(shown('대화 1')).toHaveLength(1);
    expect(thread().querySelectorAll('[data-chat-item]')).toHaveLength(61);
  });
  /**
   * The newest page is re-read while an older page loads, as when a live message could not be placed in the cache.
   * Each request is held until the test lets it answer.
   */
  function holdMessageRequests() {
    const gates = { older: deferred(), newest: undefined as ReturnType<typeof deferred> | undefined, failNewest: false };
    server.use(http.get('*/api/v1/chat/rooms/room-1/messages', async ({ request }) => {
      const params = new URL(request.url).searchParams;
      const page = chatMessagesPage([...state.messages].reverse(), params);
      await (params.has('cursor') ? gates.older.promise : gates.newest?.promise);
      if (gates.failNewest && !params.has('cursor')) {
        return HttpResponse.json({ status: 'error', statusCode: 503, code: 'SERVICE_UNAVAILABLE', message: '잠시 후 다시 시도해 주세요.' }, { status: 503 });
      }
      return HttpResponse.json({ status: 'success', data: page, timestamp });
    }));
    return gates;
  }
  function arriveFromPeer() {
    state.messages.push({ ...message('m061', '대화 61'), mine: false, sender: { userId: 'user-b', displayName: '상대', profileImageUrl: null }, sentAt: new Date(Date.UTC(2026, 9, 8, 1, 0)).toISOString() });
    act(() => {
      for (const listener of socket.listeners.get('chat:message') ?? []) listener({ roomId: 'room-1', messageId: 'm061', senderUserId: 'user-b' });
    });
  }
  const loadedItems = () => [...thread().querySelectorAll('[data-chat-item]')].map((item) => item.getAttribute('data-chat-item'));
  const allSixtyOne = Array.from({ length: 61 }, (_, index) => `m${String(index + 1).padStart(3, '0')}`);

  it('이전 대화를 받는 중에 새 메시지로 다시 읽으면, 다시 읽기를 끝까지 기다린 뒤 이전 대화를 이어 받아 빈틈이 없다', async () => {
    const gates = holdMessageRequests();
    const client = await openRoom();
    gates.newest = deferred();
    view.top = true;
    reachTop();
    await waitFor(() => expect(olderRequests).toEqual(['m011']));

    // The page is still loading, so the cache cannot take the message and the room is read again.
    arriveFromPeer();
    await waitFor(() => expect(client.isFetching()).toBeGreaterThan(0));
    // The row is still in view; the re-read must not be cancelled by another automatic load.
    await new Promise((done) => setTimeout(done, 50));
    gates.newest.resolve();
    gates.older.resolve();

    await waitFor(() => expect(shown('대화 61')).toHaveLength(1));
    await waitFor(() => expect(shown('대화 1')).toHaveLength(1));
    expect(loadedItems()).toEqual(allSixtyOne);
  });

  it('다시 읽는 중에 「이전 대화 불러오기」를 눌러도 다시 읽기를 끊지 않고, 끝난 뒤 이전 대화를 받는다', async () => {
    const gates = holdMessageRequests();
    const client = await openRoom();
    gates.newest = deferred();
    gates.older.resolve();

    arriveFromPeer();
    await waitFor(() => expect(client.isFetching()).toBeGreaterThan(0));
    fireEvent.click(within(thread()).getByRole('button', { name: '이전 대화 불러오기' }));
    await new Promise((done) => setTimeout(done, 50));
    expect(olderRequests).toEqual([]);
    gates.newest.resolve();

    await waitFor(() => expect(shown('대화 61')).toHaveLength(1));
    await waitFor(() => expect(shown('대화 1')).toHaveLength(1));
    expect(olderRequests).toEqual(['m012']);
    expect(loadedItems()).toEqual(allSixtyOne);
  });
  it('누른 뒤 기다리던 다시 읽기가 실패하면 이전 대화를 이어서 부르지 않는다', async () => {
    const gates = holdMessageRequests();
    const client = await openRoom();
    gates.newest = deferred();
    gates.failNewest = true;
    gates.older.resolve();

    arriveFromPeer();
    await waitFor(() => expect(client.isFetching()).toBeGreaterThan(0));
    fireEvent.click(within(thread()).getByRole('button', { name: '이전 대화 불러오기' }));
    gates.newest.resolve();

    await waitFor(() => expect(client.isFetching()).toBe(0));
    await new Promise((done) => setTimeout(done, 50));
    expect(olderRequests).toEqual([]);
  });
});
