import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatOutboxFor } from '@/lib/chat-outbox-store';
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
/** The `X-Client-Message-Id` of each POST, in request order. */
const ids: string[] = [];
/** The JSON body of each POST — the id travels in the header, never here (the API's ValidationPipe rejects unknown body fields). */
const bodies: unknown[] = [];
const failure = (statusCode = 500, code = 'INTERNAL_ERROR', message = '서버에서 문제가 생겼어요.') => HttpResponse.json(
  { status: 'error', statusCode, code, message, details: null, timestamp }, { status: statusCode });
/** Records a POST like the real server sees it; returns the text. */
async function record(request: Request): Promise<string> {
  const body = await request.json() as { content: string };
  const { content } = body;
  bodies.push(body);
  posts.push(content);
  ids.push(request.headers.get('x-client-message-id') ?? '');
  return content;
}

/** Like the real server: the message is committed (and listed) before the response is sent. */
function acceptPosts(hold?: ReturnType<typeof deferred>) {
  server.use(http.post(POST, async ({ request }) => {
    const content = await record(request);
    state.messages.push(message('msg-new', content));
    await hold?.promise;
    return sendResult('msg-new', content);
  }));
}

/**
 * Like the server since client message ids are stored: one row per id, and a resend answers with that row.
 * The first response is lost on the way back (500) after the row was committed.
 */
function storeAttemptsLosingFirstResponse() {
  server.use(http.post(POST, async ({ request }) => {
    const content = await record(request);
    const clientMessageId = ids.at(-1) ?? '';
    let stored = state.messages.find((item) => item.clientMessageId === clientMessageId);
    if (!stored) {
      stored = { ...message(`msg-${posts.length}`, content), clientMessageId };
      state.messages.push(stored);
    }
    return posts.length === 1 ? failure() : sendResult(stored.messageId, content);
  }));
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  // Earlier than every send in these tests, as on the server: the outbox treats a confirmed message older than the
  // oldest loaded one as outside the list.
  state.messages = [{ ...message('msg-old', '이전 메시지'), sentAt: '2026-10-08T09:00:00.000Z' }];
  state.listRequests = 0;
  state.reads.detail = 0;
  state.reads.messages = 0;
  state.refreshGate = undefined;
  posts.length = 0;
  ids.length = 0;
  bodies.length = 0;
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

/** The sender's own `chat:message` as ChatService.sendMessage emits it, naming the request it answers. */
function echo(content: string, messageId: string, clientMessageId: string | null) {
  act(() => {
    for (const listener of socket.listeners.get('chat:message') ?? []) {
      listener({
        roomId: 'room-1', messageId, messageType: 'text', content, imageUrl: null, shareCard: null, file: null,
        status: 'sent', sentAt: timestamp, senderUserId: 'user-a', sender: { userId: 'user-a', displayName: '나', profileImageUrl: null },
        clientMessageId,
      });
    }
  });
}

const failedGroups = () => screen.queryAllByRole('group', { name: /^전송하지 못한 메시지/ });
const failedGroup = (text?: string) => screen.findByRole('group', { name: text ? `전송하지 못한 메시지: ${text}` : /^전송하지 못한 메시지/ });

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
    expect(ids[0]).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(bodies).toEqual([{ content: '안녕하세요' }]);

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

    echo('안녕하세요', 'msg-new', ids[0]);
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
    echo('안녕하세요', 'msg-new', ids[0]);

    // 이벤트로 메시지 목록이 서버 값으로 바뀌었는데 응답은 아직이다.
    await waitFor(() => expect(state.reads.messages).toBe(2));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('안녕하세요')).toHaveLength(1);
    expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument();

    await act(async () => { hold.resolve(); });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('안녕하세요')).toHaveLength(1);
  });

  it('다른 사람이 내 전송 id 를 단 이벤트로는 내 말풍선이 확정되지 않는다', async () => {
    acceptPosts(deferred());
    await openRoom();

    type('ㅇㅇ');
    await waitFor(() => expect(posts).toHaveLength(1));
    act(() => {
      for (const listener of socket.listeners.get('chat:message') ?? []) {
        listener({
          roomId: 'room-1', messageId: 'msg-peer', messageType: 'text', content: 'ㅇㅇ', imageUrl: null, shareCard: null, file: null,
          status: 'sent', sentAt: timestamp, senderUserId: 'user-b', sender: { userId: 'user-b', displayName: '상대', profileImageUrl: null },
          clientMessageId: ids[0],
        });
      }
    });

    expect(within(thread()).getByText('보내는 중')).toBeInTheDocument();
  });

  it('보내지 못하면 말풍선이 실패로 남고, 다시 보내기는 요청을 한 번 더 보낸다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      return failure();
    }));
    const client = await openRoom();

    type('안녕하세요');

    const failed = await failedGroup('안녕하세요');
    expect(within(failed).getByText('전송 실패')).toBeInTheDocument();
    expect(bubbles('안녕하세요')).toHaveLength(1);
    expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument();
    // 서버 사유가 입력창 위 안내 줄에 뜬다.
    expect(screen.getByText(/서버에서 문제가 생겼어요\./)).toHaveAttribute('role', 'status');
    expect(posts).toEqual(['안녕하세요']);

    // 서버·네트워크 탓의 실패는 같은 글을 그대로 다시 보낸다 — 글을 고칠 길은 따로 주지 않는다.
    expect(within(failed).queryByRole('button', { name: '고쳐서 다시 보내기' })).not.toBeInTheDocument();
    acceptPosts();
    const input = screen.getByLabelText('메시지 입력');
    fireEvent.click(within(failed).getByRole('button', { name: '다시 보내기' }));
    // 누른 버튼은 사라진다 — 포커스는 키보드를 띄우는 입력창이 아니라 대화 내용으로 간다.
    await waitFor(() => expect(screen.getByRole('region', { name: '대화 내용' })).toHaveFocus());
    expect(input).not.toHaveFocus();

    await waitFor(() => expect(failedGroups()).toHaveLength(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(posts).toEqual(['안녕하세요', '안녕하세요']);
    // 다시 보내기는 같은 전송 id 로 간다 — 서버가 받았는데 응답만 잃은 경우의 이벤트가 같은 항목에 붙는다.
    expect(ids[1]).toBe(ids[0]);
    expect(bubbles('안녕하세요')).toHaveLength(1);
  });

  it.each(['hidden', 'deleted'])('다시 보냈더니 서버의 원래 메시지가 %s 상태면 말풍선을 지우고 원래 글을 다시 그리지 않는다', async (status) => {
    let attempt = 0;
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      attempt += 1;
      if (attempt === 1) return failure();
      // The stored message was hidden or deleted after it was sent, and is not on the current page.
      return HttpResponse.json({ status: 'success', data: {
        messageId: 'msg-gone', roomId: 'room-1', messageType: 'text', content: null, status, sentAt: timestamp,
        senderUserId: 'user-a', sender: { userId: 'user-a', displayName: '나', profileImageUrl: null }, clientMessageId: ids.at(-1),
      }, timestamp });
    }));
    const client = await openRoom();
    type('사라진 글');
    const failed = await failedGroup('사라진 글');

    fireEvent.click(within(failed).getByRole('button', { name: '다시 보내기' }));

    await waitFor(() => expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('사라진 글')).toHaveLength(0);
    expect(failedGroups()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '전송 완료' })).not.toBeInTheDocument();
    expect(ids[1]).toBe(ids[0]);
  });

  it.each([
    ['더 오래된 기록이 남은 방', true],
    // A rejoin moves the viewer's visibility boundary past the old message: the list starts later and never shows it.
    ['다시 들어와 볼 수 있는 시작 시각이 뒤로 밀린 방', false],
  ])('%s: 다시 보냈더니 불러온 페이지보다 오래된 원래 메시지가 돌아와도 말풍선을 맨 아래에 남기지 않는다', async (_label, hasNext) => {
    server.use(http.get('*/api/v1/chat/rooms/room-1/messages', () => HttpResponse.json({ status: 'success', data: {
      items: [...state.messages].reverse(), pageInfo: { nextCursor: hasNext ? 'older' : null, hasNext },
    }, timestamp })));
    let attempt = 0;
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      attempt += 1;
      if (attempt === 1) return failure();
      // The first attempt was stored long ago; it sits in history, before the loaded page.
      return HttpResponse.json({ status: 'success', data: {
        messageId: 'msg-ancient', roomId: 'room-1', messageType: 'text', content: '오래된 글', status: 'sent', sentAt: '2026-10-01T10:00:00.000Z',
        senderUserId: 'user-a', sender: { userId: 'user-a', displayName: '나', profileImageUrl: null }, clientMessageId: ids.at(-1),
      }, timestamp });
    }));
    const client = await openRoom();
    type('오래된 글');
    const failed = await failedGroup('오래된 글');

    fireEvent.click(within(failed).getByRole('button', { name: '다시 보내기' }));

    await waitFor(() => expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('오래된 글')).toHaveLength(0);
    expect(failedGroups()).toHaveLength(0);
  });

  it('실패한 말풍선은 삭제하면 사라지고 다시 보내지지 않는다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      return failure();
    }));
    await openRoom();
    type('지울 글');
    const failed = await failedGroup('지울 글');

    fireEvent.click(within(failed).getByRole('button', { name: '삭제' }));

    expect(bubbles('지울 글')).toHaveLength(0);
    expect(failedGroups()).toHaveLength(0);
    expect(posts).toEqual(['지울 글']);
    await waitFor(() => expect(screen.getByRole('region', { name: '대화 내용' })).toHaveFocus());
    expect(screen.getByLabelText('메시지 입력')).not.toHaveFocus();
  });

  it('같은 글을 연달아 보내면 둘째의 이벤트가 첫째를 확정하지 않고, 첫째가 실패하면 실패 말풍선이 그대로 남는다', async () => {
    const gates = [deferred(), deferred()];
    let call = 0;
    server.use(http.post(POST, async ({ request }) => {
      const content = await record(request);
      if (call++ === 0) {
        await gates[0].promise;
        return failure();
      }
      state.messages.push(message('msg-2', content));
      await gates[1].promise;
      return sendResult('msg-2', content);
    }));
    const client = await openRoom();

    type('ㅇㅇ');
    type('ㅇㅇ');
    await waitFor(() => expect(ids).toHaveLength(2));
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).not.toBe(ids[0]);

    echo('ㅇㅇ', 'msg-2', ids[1]);
    await waitFor(() => expect(state.reads.messages).toBe(2));
    // 이벤트는 둘째 것이다 — 첫째는 여전히 서버 답을 기다리는 중이다.
    expect(within(thread()).getAllByText('보내는 중')).toHaveLength(1);

    await act(async () => { gates[0].resolve(); });
    const failed = await failedGroup('ㅇㅇ');
    expect(within(failed).getByText('전송 실패')).toBeInTheDocument();
    expect(within(thread()).queryByText('보내는 중')).not.toBeInTheDocument();
    // 서버가 받은 둘째 말풍선과 실패한 첫째 말풍선, 둘 다 보인다.
    expect(bubbles('ㅇㅇ')).toHaveLength(2);

    await act(async () => { gates[1].resolve(); });
    await waitFor(() => expect(chatOutboxFor(client).getSnapshot()).toHaveLength(1));
    expect(failedGroups()).toHaveLength(1);
    expect(bubbles('ㅇㅇ')).toHaveLength(2);
  });

  it('이미 확정돼 목록에 있는 메시지의 늦은 이벤트는 같은 글을 새로 보내는 말풍선을 건드리지 않는다', async () => {
    const hold = deferred();
    let call = 0;
    server.use(http.post(POST, async ({ request }) => {
      const content = await record(request);
      if (call++ === 0) {
        state.messages.push(message('msg-1', content));
        return sendResult('msg-1', content);
      }
      await hold.promise;
      state.messages.push(message('msg-2', content));
      return sendResult('msg-2', content);
    }));
    const client = await openRoom();

    type('안녕');
    await waitFor(() => expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    type('안녕');
    await waitFor(() => expect(ids).toHaveLength(2));
    expect(bubbles('안녕')).toHaveLength(2);
    const reads = state.reads.messages;

    echo('안녕', 'msg-1', ids[0]);
    await waitFor(() => expect(client.isFetching()).toBe(0));

    // 늦은 이벤트로 둘째가 확정(그리고 목록의 msg-1 과 겹쳐 사라짐)되면 안 된다.
    expect(within(thread()).getByText('보내는 중')).toBeInTheDocument();
    expect(bubbles('안녕')).toHaveLength(2);
    expect(state.reads.messages).toBe(reads);
  });

  it('서버는 받았는데 응답이 실패한 전송은 뒤따른 이벤트로 서버 말풍선 하나만 남고, 다시 보내지도 않는다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      const content = await record(request);
      state.messages.push(message('msg-1', content));
      return failure();
    }));
    const client = await openRoom();
    type('안녕');
    await failedGroup('안녕');
    expect(bubbles('안녕')).toHaveLength(1);

    echo('안녕', 'msg-1', ids[0]);

    // 이벤트가 말풍선을 서버 메시지로 바꾼다 — 실패 표시가 남지 않고, 목록이 오기 전에도 말풍선은 하나다.
    expect(failedGroups()).toHaveLength(0);
    expect(bubbles('안녕')).toHaveLength(1);
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(bubbles('안녕')).toHaveLength(1);
    expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0);
    expect(posts).toEqual(['안녕']);
  });

  it('응답도 이벤트도 잃은 전송은 목록을 다시 받으면 같은 전송 id 의 서버 메시지 하나로 남는다', async () => {
    storeAttemptsLosingFirstResponse();
    const client = await openRoom();
    type('안녕');
    await failedGroup('안녕');

    // 연결이 돌아와 목록만 다시 받는다 — 이벤트는 끊긴 동안 지나갔다.
    await act(() => client.invalidateQueries({ queryKey: v1Keys.chatMessages('room-1') }));
    await waitFor(() => expect(client.isFetching()).toBe(0));

    expect(failedGroups()).toHaveLength(0);
    expect(bubbles('안녕')).toHaveLength(1);
    expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0);
    expect(posts).toEqual(['안녕']);
  });

  it('응답을 잃은 전송을 다시 보내면 같은 전송 id 로 가서 서버가 원래 메시지를 돌려주고, 말풍선은 하나다', async () => {
    storeAttemptsLosingFirstResponse();
    const client = await openRoom();
    type('안녕');
    const failed = await failedGroup('안녕');

    fireEvent.click(within(failed).getByRole('button', { name: '다시 보내기' }));

    await waitFor(() => expect(failedGroups()).toHaveLength(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(posts).toEqual(['안녕', '안녕']);
    expect(ids[1]).toBe(ids[0]);
    expect(state.messages.filter((item) => item.content === '안녕')).toHaveLength(1);
    expect(bubbles('안녕')).toHaveLength(1);
    expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0);
  });

  it('로그인한 사람을 아직 모르면 보내지 않고 글을 입력창에 둔다 — 알게 되면 그대로 보낸다', async () => {
    acceptPosts();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    render(<QueryClientProvider client={client}><ChatRoomPageClient roomId="room-1" /></QueryClientProvider>);
    await waitFor(() => expect(bubbles('이전 메시지')).toHaveLength(1));

    const input = type('먼저 쓴 글');

    // 보낸 사람 없이 만든 말풍선은 계정이 확인되는 순간 사라진다 — 그래서 아예 만들지 않는다.
    expect(bubbles('먼저 쓴 글')).toHaveLength(0);
    expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0);
    expect(input).toHaveValue('먼저 쓴 글');
    expect(screen.getByRole('button', { name: '전송' })).toBeDisabled();
    expect(posts).toEqual([]);

    act(() => { client.setQueryData(v1Keys.authMe(), { user: { id: 'user-a' } }); });
    await waitFor(() => expect(screen.getByRole('button', { name: '전송' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '전송' }));

    await waitFor(() => expect(posts).toEqual(['먼저 쓴 글']));
    expect(input).toHaveValue('');
  });

  it('로그인한 사람이 바뀌면 이전 계정의 실패 말풍선이 보이지도 다시 보내지지도 않는다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      return failure();
    }));
    const client = await openRoom();
    type('내 글');
    await failedGroup('내 글');

    act(() => { client.setQueryData(v1Keys.authMe(), { user: { id: 'user-b' } }); });

    await waitFor(() => expect(failedGroups()).toHaveLength(0));
    expect(bubbles('내 글')).toHaveLength(0);
    expect(posts).toEqual(['내 글']);
  });

  it('서버 한도(2000자)를 넘긴 글은 입력창에 그대로 두고 보내지 않는다 — 말풍선도 만들지 않는다', async () => {
    acceptPosts();
    const client = await openRoom();

    const input = type('가'.repeat(2001));

    expect(input).toHaveValue('가'.repeat(2001));
    expect(screen.getByRole('button', { name: '전송' })).toBeDisabled();
    expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0);
    expect(posts).toEqual([]);
  });

  it('실패한 말풍선이 여럿이어도 이름으로 어느 글인지 가려 지울 수 있다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      return failure();
    }));
    await openRoom();
    type('첫 번째 글');
    type('두 번째 글');
    await waitFor(() => expect(failedGroups()).toHaveLength(2));

    expect(failedGroups().map((group) => group.getAttribute('aria-label'))).toEqual([
      '전송하지 못한 메시지: 첫 번째 글',
      '전송하지 못한 메시지: 두 번째 글',
    ]);
    fireEvent.click(within(await failedGroup('첫 번째 글')).getByRole('button', { name: '삭제' }));

    expect(bubbles('첫 번째 글')).toHaveLength(0);
    expect(bubbles('두 번째 글')).toHaveLength(1);
    expect(failedGroups()).toHaveLength(1);
  });

  it('긴 글은 이름에 앞 20자만 싣는다', async () => {
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      return failure();
    }));
    await openRoom();
    type('가나다라마바사아자차카타파하 거너더러머버서어저처커터퍼허 끝');

    const group = await failedGroup();

    expect(group).toHaveAccessibleName('전송하지 못한 메시지: 가나다라마바사아자차카타파하 거너더러머…');
  });
});

describe('실패한 말풍선의 동작은 다시 보내 볼 만한 실패인지에 따라 갈린다', () => {
  async function failWith(respond: () => Response) {
    server.use(http.post(POST, async ({ request }) => {
      await record(request);
      return respond();
    }));
    await openRoom();
    type('고칠 글');
    return failedGroup('고칠 글');
  }

  it.each([
    ['서버 오류 500', () => failure(500)],
    ['요청 시간 초과 408', () => failure(408, 'REQUEST_TIMEOUT', '시간이 지났어요.')],
    ['요청량 초과 429', () => failure(429, 'TOO_MANY_REQUESTS', '잠시 뒤에 다시 해 주세요.')],
    ['네트워크 끊김', () => HttpResponse.error()],
  ])('%s 는 같은 글을 다시 보내는 버튼만 준다', async (_label, respond) => {
    const failed = await failWith(respond);

    expect(within(failed).getByRole('button', { name: '다시 보내기' })).toBeInTheDocument();
    expect(within(failed).queryByRole('button', { name: '고쳐서 다시 보내기' })).not.toBeInTheDocument();
  });

  it.each([
    ['잘못된 요청 400', () => failure(400, 'VALIDATION_FAILED', '글이 너무 길어요.')],
    ['권한 없음 403', () => failure(403, 'PERMISSION_DENIED', '권한이 없어요.')],
    ['찾을 수 없음 404', () => failure(404, 'NOT_FOUND', '방을 찾을 수 없어요.')],
  ])('%s 는 글을 입력창으로 되돌려 고치게 한다 — 같은 글을 그대로 보내지 않는다', async (_label, respond) => {
    const failed = await failWith(respond);
    const input = screen.getByLabelText('메시지 입력');
    expect(within(failed).queryByRole('button', { name: '다시 보내기' })).not.toBeInTheDocument();
    expect(input).toHaveValue('');

    fireEvent.click(within(failed).getByRole('button', { name: '고쳐서 다시 보내기' }));

    expect(input).toHaveValue('고칠 글');
    await waitFor(() => expect(input).toHaveFocus());
    expect(failedGroups()).toHaveLength(0);
    expect(bubbles('고칠 글')).toHaveLength(0);
    expect(posts).toEqual(['고칠 글']);
  });

  it('입력창에 쓰던 글이 있으면 그 뒤에 되돌린 글을 붙여 둘 다 남긴다', async () => {
    const failed = await failWith(() => failure(400, 'VALIDATION_FAILED', '글이 너무 길어요.'));
    const input = screen.getByLabelText('메시지 입력');
    fireEvent.change(input, { target: { value: '쓰던 글' } });

    fireEvent.click(within(failed).getByRole('button', { name: '고쳐서 다시 보내기' }));

    expect(input).toHaveValue('쓰던 글\n고칠 글');
    expect(failedGroups()).toHaveLength(0);
  });

  it('쓰던 글과 합치면 한도를 넘을 때는 되돌리지 않고 이유를 알린다', async () => {
    const failed = await failWith(() => failure(400, 'VALIDATION_FAILED', '글이 너무 길어요.'));
    const input = screen.getByLabelText('메시지 입력');
    fireEvent.change(input, { target: { value: '가'.repeat(1999) } });

    fireEvent.click(within(failed).getByRole('button', { name: '고쳐서 다시 보내기' }));

    // The length counter is a status line too; the notice is its own one.
    expect(screen.getByText(/^쓰던 글과 합치면 너무 길어요\./)).toHaveAttribute('role', 'status');
    // 아무것도 잃지 않는다: 말풍선도, 쓰던 글도 그대로다.
    expect(failedGroups()).toHaveLength(1);
    expect(input).toHaveValue('가'.repeat(1999));
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.queryByText(/쓰던 글과 합치면/)).not.toBeInTheDocument();
  });

  it('합친 길이는 서버처럼 센다 — 이모지는 한 글자라 UTF-16 으로 2000을 넘어도 되돌린다', async () => {
    const failed = await failWith(() => failure(400, 'VALIDATION_FAILED', '글이 너무 길어요.'));
    const input = screen.getByLabelText('메시지 입력');
    // 1000 emoji: 2000 UTF-16 units, 1000 characters for the API.
    const emoji = '😀'.repeat(1000);
    fireEvent.change(input, { target: { value: emoji } });

    fireEvent.click(within(failed).getByRole('button', { name: '고쳐서 다시 보내기' }));

    expect(input).toHaveValue(`${emoji}\n고칠 글`);
    expect(failedGroups()).toHaveLength(0);
    expect(screen.queryByText(/쓰던 글과 합치면/)).not.toBeInTheDocument();
  });
});

