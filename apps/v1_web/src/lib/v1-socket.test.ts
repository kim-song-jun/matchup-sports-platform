import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoredV1Session } from './session-storage';

// on() 리스너를 실제로 저장해 두어, 테스트에서 handshake 실패/연결 끊김을 재현할 수 있게 한다
// (jsdom 환경에는 실제 소켓 서버가 없으므로 socket.io-client 자체를 목킹한다).
const listeners = new Map<string, (...args: unknown[]) => void>();
const mockSocket = {
  connected: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
    listeners.set(event, handler);
  }),
  off: vi.fn(),
  emit: vi.fn(),
};
type AuthCallback = (data: Record<string, string | number>) => void;
const ioMock = vi.fn((_uri: string, _options: { auth: (cb: AuthCallback) => void }) => mockSocket);

const reportClientError = vi.hoisted(() => vi.fn());
const getStoredV1Session = vi.hoisted(() =>
  vi.fn<() => StoredV1Session>(() => ({ userId: 'user-1', userEmail: null })),
);

vi.mock('socket.io-client', () => ({ io: ioMock }));
vi.mock('./session-storage', () => ({ getStoredV1Session }));
vi.mock('./client-error-reporter', () => ({ reportClientError }));

afterEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  listeners.clear();
});

// socket.io-client is imported lazily; the real socket exists once that import settles.
async function socketCreated(times = 1) {
  await vi.waitFor(() => expect(ioMock).toHaveBeenCalledTimes(times));
}

// Counts evaluations of a fresh socket.io-client mock registered after the module registry reset.
function countClientLoads() {
  const loads = { count: 0 };
  vi.doMock('socket.io-client', () => {
    loads.count += 1;
    return { io: ioMock };
  });
  return loads;
}

describe('socket.io-client 지연 로드', () => {
  it('소켓을 처음 요청하기 전에는 socket.io-client 를 불러오지 않는다', async () => {
    const loads = countClientLoads();
    const { getV1Socket } = await import('./v1-socket');
    expect(loads.count).toBe(0);

    getV1Socket();

    await socketCreated();
    expect(loads.count).toBe(1);
  });

  it('불러오는 동안 붙인 리스너는 연결 전에 실제 소켓에 붙고, 그 사이 뗀 리스너는 붙지 않는다', async () => {
    const { getV1Socket } = await import('./v1-socket');
    const kept = vi.fn();
    const removed = vi.fn();
    const socket = getV1Socket();
    socket.on('chat:message', kept);
    socket.on('notification:new', removed);
    socket.off('notification:new', removed);

    await socketCreated();
    expect(listeners.get('chat:message')).toBe(kept);
    expect(listeners.has('notification:new')).toBe(false);

    socket.off('chat:message', kept);
    expect(mockSocket.off).toHaveBeenCalledWith('chat:message', kept);
  });

  it('불러오기 전에 연결을 끊으면(로그아웃) 소켓을 만들지 않는다', async () => {
    const loads = countClientLoads();
    const { getV1Socket, disconnectV1Socket } = await import('./v1-socket');
    getV1Socket();
    disconnectV1Socket();

    await vi.waitFor(() => expect(loads.count).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ioMock).not.toHaveBeenCalled();
  });
});

describe('socket.io-client 불러오기 실패', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('실패하면 같은 핸들이 다시 시도하고, 기다리던 리스너를 그대로 붙이며 오류는 한 번만 알린다', async () => {
    const listener = vi.fn();
    ioMock
      .mockImplementationOnce(() => { throw new Error('chunk failed'); })
      .mockImplementationOnce(() => { throw new Error('chunk failed again'); });
    const { getV1Socket, disconnectV1Socket } = await import('./v1-socket');
    const socket = getV1Socket();
    socket.on('notification:new', listener);
    await socketCreated(1);
    expect(listeners.has('notification:new')).toBe(false);

    // The first retry is timed; after the second failure, returning to the tab retries at once.
    await vi.waitFor(() => expect(ioMock).toHaveBeenCalledTimes(2), { timeout: 2500 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await socketCreated(3);

    expect(listeners.get('notification:new')).toBe(listener);
    expect(getV1Socket()).toBe(socket);
    expect(reportClientError).toHaveBeenCalledTimes(1);
    expect(reportClientError).toHaveBeenCalledWith(expect.objectContaining({
      context: expect.objectContaining({ flow: 'v1-socket', event: 'load_error' }),
    }));
    disconnectV1Socket();
  });

  it('끊은 뒤에는 다시 시도하지 않는다', async () => {
    ioMock.mockImplementationOnce(() => { throw new Error('chunk failed'); });
    const { getV1Socket, disconnectV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    disconnectV1Socket();

    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(ioMock).toHaveBeenCalledTimes(1);
  });
});

describe('getV1Socket', () => {
  it('creates exactly one socket across repeated calls', async () => {
    const { getV1Socket } = await import('./v1-socket');

    const a = getV1Socket();
    const b = getV1Socket();

    expect(a).toBe(b);
    await socketCreated();
    await Promise.resolve();
    expect(ioMock).toHaveBeenCalledTimes(1);
  });

  it('passes dev auth headers as the handshake auth payload', async () => {
    const { getV1Socket } = await import('./v1-socket');

    getV1Socket();
    await socketCreated();

    const [, options] = ioMock.mock.calls[0];
    expect(typeof options.auth).toBe('function');

    const cb = vi.fn();
    options.auth(cb);
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ 'x-v1-user-id': 'user-1' }));
  });

  it('re-reads the stored session on every (re)connection attempt instead of caching the first value', async () => {
    const { getV1Socket } = await import('./v1-socket');

    getV1Socket();
    await socketCreated();

    const [, options] = ioMock.mock.calls[0];

    // 최초 연결 시점 세션은 user-1
    const firstCb = vi.fn();
    options.auth(firstCb);
    expect(firstCb).toHaveBeenCalledWith(expect.objectContaining({ 'x-v1-user-id': 'user-1' }));

    // 세션이 갱신된 뒤(예: 로그인 전환) socket.io-client가 재연결을 시도하며 auth를 다시 호출한다.
    getStoredV1Session.mockReturnValue({ userId: 'user-2', userEmail: 'user2@teameet.v1' });
    const secondCb = vi.fn();
    options.auth(secondCb);

    expect(secondCb).toHaveBeenCalledWith(
      expect.objectContaining({
        'x-v1-user-id': 'user-2',
        'x-v1-user-email': 'user2@teameet.v1',
      }),
    );
  });
});

describe('getV1Socket — 네임스페이스와 핸드셰이크 메타데이터', () => {
  it('게이트웨이가 있는 네임스페이스에 붙는다', async () => {
    // 루트('/')에는 게이트웨이가 없다. 거기 붙으면 연결은 되지만 user 룸에 못 들어가고
    // notification:new / chat:message 가 한 건도 도달하지 않는다(에러도 없이 조용히).
    const { getV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated();
    expect(ioMock.mock.calls[0][0]).toBe('/game-operations');
  });

  it('게이트웨이가 요구하는 연결 메타데이터를 함께 보낸다', async () => {
    // parseConnectionMetadata() 가 이 둘을 요구한다 — 없으면 SOCKET_METADATA_INVALID 로 거부된다.
    const { getV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated();
    const cb = vi.fn();
    ioMock.mock.calls[0][1].auth(cb);
    expect(cb).toHaveBeenCalledWith(
      expect.objectContaining({
        clientInstanceId: expect.any(String),
        authorizationSubjectVersion: 0,
      }),
    );
  });

  it('경기 콘솔 소켓과 다른 clientInstanceId 를 쓴다', async () => {
    // takeover 토큰이 (gameId, authorizationSubject, clientInstanceId) 에 묶인다 —
    // 두 소켓이 같은 id 를 제시하면 콘솔의 재접속 판정이 흔들린다.
    const { getV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated();
    const cb = vi.fn();
    ioMock.mock.calls[0][1].auth(cb);
    const notificationId = cb.mock.calls[0][0].clientInstanceId;
    expect(window.sessionStorage.getItem('teameet.v1.notifications.clientInstanceId')).toBe(notificationId);
    // 값이 없든(현재) 다른 테스트가 남겼든, 알림 소켓의 id 와 같아서는 안 된다.
    expect(window.sessionStorage.getItem('teameet.v1.gameOps.clientInstanceId')).not.toBe(notificationId);
  });
});

describe('disconnectV1Socket', () => {
  it('disconnects and clears the singleton so the next call reconnects', async () => {
    const { getV1Socket, disconnectV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated();

    disconnectV1Socket();
    getV1Socket();

    expect(mockSocket.disconnect).toHaveBeenCalledTimes(1);
    await socketCreated(2);
  });
});

describe('connection failure reporting', () => {
  it('reports a warn-level client error when the handshake fails with connect_error', async () => {
    const { getV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated();

    const handler = listeners.get('connect_error');
    expect(handler).toBeDefined();
    handler?.(new Error('handshake rejected'));

    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'handshake rejected',
        level: 'warn',
        context: expect.objectContaining({ flow: 'v1-socket', event: 'connect_error' }),
      }),
    );
  });

  it('reports a warn-level client error when the transport disconnects', async () => {
    const { getV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated();

    const handler = listeners.get('disconnect');
    expect(handler).toBeDefined();
    handler?.('transport close');

    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'warn',
        context: expect.objectContaining({ flow: 'v1-socket', event: 'disconnect', reason: 'transport close' }),
      }),
    );
  });

  it('does not report an intentional client-initiated disconnect (e.g. logout) as an error', async () => {
    const { getV1Socket } = await import('./v1-socket');
    getV1Socket();
    await socketCreated();

    const handler = listeners.get('disconnect');
    handler?.('io client disconnect');

    expect(reportClientError).not.toHaveBeenCalled();
  });
});
