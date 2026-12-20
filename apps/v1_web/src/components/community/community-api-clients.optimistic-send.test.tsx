import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1Keys } from '@/lib/query-keys';
import { clients, deferred, message, releaseMessageSyncRequests, restoreViewport, sendResult, server, state, timestamp } from './community-api-clients.message-sync.fixture';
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

const POST = '*/api/v1/chat/rooms/room-1/messages';
const posts: string[] = [];
const failure = () => HttpResponse.json(
  { status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp }, { status: 500 });

/** Like the real server: the message is committed (and listed) before the response is sent. */
function acceptPosts(hold?: ReturnType<typeof deferred>) {
  server.use(http.post(POST, async ({ request }) => {
    const { content } = await request.json() as { content: string };
    posts.push(content);
    state.messages.push(message('msg-new', content));
    await hold?.promise;
    return sendResult('msg-new', content);
  }));
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  state.messages = [message('msg-old', '이전 메시지')];
  state.listRequests = 0;
  state.reads.detail = 0;
  state.reads.messages = 0;
  state.refreshGate = undefined;
  posts.length = 0;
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
});

const thread = () => document.querySelector('.tm-chat-thread') as HTMLElement;
const bubbles = (text: string) => within(thread()).queryAllByText(text);

async function openRoom() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(v1Keys.authMe(), { user: { id: 'user-a' } });
  clients.push(client);
  render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
  await waitFor(() => expect(bubbles('이전 메시지')).toHaveLength(1));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  return client;
}

function type(text: string) {
  const input = screen.getByLabelText('메시지 입력');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
  return input;
}

/** The sender's own `chat:message` as ChatService.sendMessage emits it. */
function echo(content: string, messageId = 'msg-new') {
  act(() => {
    for (const listener of socket.listeners.get('chat:message') ?? []) {
      listener({
        roomId: 'room-1', messageId, messageType: 'text', content, imageUrl: null, shareCard: null, file: null,
        status: 'sent', sentAt: timestamp, senderUserId: 'user-a', sender: { userId: 'user-a', displayName: '나', profileImageUrl: null },
      });
    }
  });
}

describe('텍스트 낙관적 전송', () => {
  it('보내는 순간 말풍선이 「보내는 중」으로 뜨고 입력칸이 비워지며, 서버가 받으면 확정된다', async () => {
    const hold = deferred();
    acceptPosts(hold);
    const client = await openRoom();

    const input = type('안녕하세요');

    // 응답을 아직 못 받았는데도 말풍선이 있다.
    expect(bubbles('안녕하세요')).toHaveLength(1);
    expect(within(thread()).getByText('보내는 중')).toBeInTheDocument();
    expect(input).toHaveValue('');
    await waitFor(() => expect(posts).toEqual(['안녕하세요']));

    await act(async () => { hold.resolve(); });
    await waitFor(() => expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: '전송 완료' })).toBeInTheDocument();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('안녕하세요')).toHaveLength(1);
    expect(state.reads.messages).toBe(2);
  });

  it('응답이 이벤트보다 먼저 와도 말풍선은 한 번만 보인다', async () => {
    acceptPosts();
    const client = await openRoom();
    // 확정된 뒤 메시지 목록이 돌아오기 전까지의 사이를 눈으로 볼 수 있게 목록 응답을 붙들어 둔다.
    state.refreshGate = deferred();

    type('안녕하세요');
    await waitFor(() => expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument());
    expect(bubbles('안녕하세요')).toHaveLength(1);

    echo('안녕하세요');
    expect(bubbles('안녕하세요')).toHaveLength(1);

    await act(async () => { state.refreshGate?.resolve(); });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('안녕하세요')).toHaveLength(1);
    // 같은 메시지의 응답·이벤트는 목록을 한 번만 다시 받는다.
    expect(state.reads.messages).toBe(2);
  });

  it('이벤트가 응답보다 먼저 와도 말풍선은 한 번만 보이고, 응답이 와도 늘지 않는다', async () => {
    const hold = deferred();
    acceptPosts(hold);
    const client = await openRoom();

    type('안녕하세요');
    await waitFor(() => expect(posts).toHaveLength(1));
    echo('안녕하세요');

    // 이벤트로 메시지 목록이 서버 값으로 바뀌었는데 응답은 아직이다.
    await waitFor(() => expect(state.reads.messages).toBe(2));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('안녕하세요')).toHaveLength(1);
    expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument();

    await act(async () => { hold.resolve(); });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('안녕하세요')).toHaveLength(1);
  });

  it('다른 사람이 같은 글을 보낸 이벤트로는 내 말풍선이 확정되지 않는다', async () => {
    acceptPosts(deferred());
    await openRoom();

    type('ㅇㅇ');
    await waitFor(() => expect(posts).toHaveLength(1));
    act(() => {
      for (const listener of socket.listeners.get('chat:message') ?? []) {
        listener({
          roomId: 'room-1', messageId: 'msg-peer', messageType: 'text', content: 'ㅇㅇ', imageUrl: null, shareCard: null, file: null,
          status: 'sent', sentAt: timestamp, senderUserId: 'user-b', sender: { userId: 'user-b', displayName: '상대', profileImageUrl: null },
        });
      }
    });

    expect(within(thread()).getByText('보내는 중')).toBeInTheDocument();
  });

  it('보내지 못하면 말풍선이 실패로 남고, 다시 보내기는 요청을 한 번 더 보낸다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      posts.push(((await request.json()) as { content: string }).content);
      return failure();
    }));
    const client = await openRoom();

    type('안녕하세요');

    const failed = await screen.findByRole('group', { name: '전송하지 못한 메시지' });
    expect(within(failed).getByText('전송 실패')).toBeInTheDocument();
    expect(bubbles('안녕하세요')).toHaveLength(1);
    expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument();
    // 서버 사유가 입력창 위 안내 줄에 뜬다.
    expect(screen.getByRole('status')).toHaveTextContent('서버에서 문제가 생겼어요.');
    expect(posts).toEqual(['안녕하세요']);

    acceptPosts();
    fireEvent.click(within(failed).getByRole('button', { name: '다시 보내기' }));

    await waitFor(() => expect(screen.queryByRole('group', { name: '전송하지 못한 메시지' })).not.toBeInTheDocument());
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(posts).toEqual(['안녕하세요', '안녕하세요']);
    expect(bubbles('안녕하세요')).toHaveLength(1);
  });

  it('실패한 말풍선은 삭제하면 사라지고 다시 보내지지 않는다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      posts.push(((await request.json()) as { content: string }).content);
      return failure();
    }));
    await openRoom();
    type('지울 글');
    const failed = await screen.findByRole('group', { name: '전송하지 못한 메시지' });

    fireEvent.click(within(failed).getByRole('button', { name: '삭제' }));

    expect(bubbles('지울 글')).toHaveLength(0);
    expect(screen.queryByRole('group', { name: '전송하지 못한 메시지' })).not.toBeInTheDocument();
    expect(posts).toEqual(['지울 글']);
  });
});
