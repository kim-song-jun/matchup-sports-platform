import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { Writable } from 'stream';
import pinoHttp from 'pino-http';
import { buildPinoHttpOptions } from './pino-http.config';

/**
 * app.module.ts 의 실제 pinoHttp 설정을 진짜 pino-http 인스턴스에 물려 로그 라인을 캡처한다.
 */
function captureLogLines(): { stream: Writable; lines: () => Record<string, unknown>[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(chunk.toString());
      cb();
    },
  });
  return {
    stream,
    lines: () =>
      chunks
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

describe('buildPinoHttpOptions', () => {
  // pino-pretty transport (dev-only console 출력) 은 worker-thread destination 을 만들어
  // 이 테스트가 검증하려는 redact/serializer 계약과 무관하게 캡처 stream 을 우회한다.
  // 실제 redaction 계약만 검증하기 위해 transport 는 제거하고 캡처용 stream 으로 직접 보낸다.
  function optionsForTest() {
    const { transport: _transport, ...rest } = buildPinoHttpOptions();
    return rest;
  }

  it('drops sensitive req headers, keeps allow-listed ones and strips the query string', () => {
    const { stream, lines } = captureLogLines();
    const { logger } = pinoHttp(optionsForTest(), stream);

    const req = {
      id: 'req-1',
      method: 'GET',
      url: '/api/v1/auth/check-email?email=secret@example.com',
      headers: {
        authorization: 'Bearer topsecret',
        cookie: 'session=abc',
        'x-v1-user-email': 'me@example.com',
        'x-v1-user-id': 'user-123',
        'user-agent': 'jest-test-agent',
        'x-forwarded-for': '203.0.113.7',
        'accept-language': 'ko-KR',
      },
    };

    logger.info({ req }, 'test log');

    const [entry] = lines();
    const loggedReq = entry.req as Record<string, unknown>;
    expect(loggedReq.url).toBe('/api/v1/auth/check-email');
    expect(loggedReq.headers).toEqual({ 'user-agent': 'jest-test-agent', 'x-forwarded-for': '203.0.113.7' });
    expect(loggedReq.headers).not.toHaveProperty('authorization');
    expect(loggedReq.headers).not.toHaveProperty('cookie');
    expect(loggedReq.headers).not.toHaveProperty('x-v1-user-email');
    expect(loggedReq.headers).not.toHaveProperty('x-v1-user-id');
    expect((loggedReq.headers as Record<string, unknown>)['user-agent']).toBe('jest-test-agent');
  });

  it('masks the calendar feed token in the request path', () => {
    const { stream, lines } = captureLogLines();
    const { logger } = pinoHttp(optionsForTest(), stream);

    logger.info({ req: { id: 'req-2', method: 'GET', url: '/api/v1/calendar/feed/0f1e2d3c-aaaa-4bbb-8ccc-123456789abc.SIGNATURE_abc-123.ics', headers: {} } }, 'test log');

    const [entry] = lines();
    expect((entry.req as Record<string, unknown>).url).toBe('/api/v1/calendar/feed/[redacted].ics');
  });

  it('masks the team invite token in the request path and keeps ids and the rest of the path', () => {
    const { stream, lines } = captureLogLines();
    const { logger } = pinoHttp(optionsForTest(), stream);

    logger.info({ req: { id: 'r-1', method: 'GET', url: '/api/v1/team-invite-links/FAKEINVITETOKEN-abc_123', headers: {} } }, 'preview');
    logger.info({ req: { id: 'r-2', method: 'POST', url: '/api/v1/team-invite-links/FAKEINVITETOKEN-abc_123/join-applications', headers: {} } }, 'join');
    logger.info({ req: { id: 'r-3', method: 'GET', url: '/api/v1/teams/11111111-2222-3333-4444-555555555555/invite-link', headers: {} } }, 'control');

    const urls = lines().map((entry) => (entry.req as Record<string, unknown>).url);
    expect(urls).toEqual([
      '/api/v1/team-invite-links/[redacted]',
      '/api/v1/team-invite-links/[redacted]/join-applications',
      '/api/v1/teams/11111111-2222-3333-4444-555555555555/invite-link',
    ]);
  });

  it('drops req.headers.referer so OAuth code/state carried by same-origin Referer headers is not logged', () => {
    const { stream, lines } = captureLogLines();
    const { logger } = pinoHttp(optionsForTest(), stream);

    const req = {
      id: 'req-2',
      method: 'GET',
      url: '/api/v1/auth/kakao',
      headers: {
        // strict-origin-when-cross-origin 하에서 same-origin fetch 는 쿼리스트링을 포함한
        // 전체 URL을 Referer 로 보낸다 — 카카오 콜백 페이지의 code/state 가 여기 실린다.
        referer:
          'https://teameet.example.com/callback/kakao?code=abcd1234&state=csrf-secret-state',
        'user-agent': 'jest-test-agent',
      },
    };

    logger.info({ req }, 'test log');

    const [entry] = lines();
    const loggedReq = entry.req as Record<string, unknown>;
    expect(loggedReq.headers).not.toHaveProperty('referer');
    expect((loggedReq.headers as Record<string, unknown>)['user-agent']).toBe('jest-test-agent');
  });

  it('drops res.headers["set-cookie"] while keeping allow-listed response headers', () => {
    const { stream, lines } = captureLogLines();
    const { logger } = pinoHttp(optionsForTest(), stream);

    const res = {
      headersSent: true,
      statusCode: 200,
      getHeaders: () => ({ 'content-type': 'application/json', 'set-cookie': 'sid=xyz' }),
    };

    logger.info({ res }, 'test log');

    const [entry] = lines();
    const loggedRes = entry.res as Record<string, unknown>;
    expect(loggedRes.statusCode).toBe(200);
    expect(loggedRes.headers).not.toHaveProperty('set-cookie');
    expect((loggedRes.headers as Record<string, unknown>)['content-type']).toBe('application/json');
  });

  describe('automatic access log', () => {
    let server: Server;
    let baseUrl: string;
    let capture: ReturnType<typeof captureLogLines>;

    beforeAll(async () => {
      capture = captureLogLines();
      const middleware = pinoHttp(optionsForTest(), capture.stream);
      server = createServer((req, res) => {
        middleware(req, res);
        const status = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('status') ?? '200');
        res.statusCode = status;
        res.end('{}');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    async function loggedStatusesFor(method: string, path: string): Promise<number[]> {
      const before = capture.lines().length;
      await (await fetch(`${baseUrl}${path}`, { method })).arrayBuffer();
      await new Promise((resolve) => setImmediate(resolve));
      return capture
        .lines()
        .slice(before)
        .map((entry) => (entry.res as Record<string, unknown>).statusCode as number);
    }

    it.each([
      '/api/v1/health',
      '/api/v1/game-operations-worker/health',
      '/api/v1/tournaments/t-1/schedule',
      '/api/v1/tournaments/t-1/matches/f-1',
      '/api/v1/team-matches/tm-1/record?since=3',
      '/api/v1/tournaments/t-1/matches/f-1?status=304',
    ])('skips a successful polled read %s', async (path) => {
      expect(await loggedStatusesFor('GET', path)).toEqual([]);
    });

    it.each([
      ['GET', '/api/v1/tournaments/t-1/matches/f-1?status=500', 500],
      ['GET', '/api/v1/team-matches/tm-1/record?status=401', 401],
      ['GET', '/api/v1/health?status=503', 503],
      ['POST', '/api/v1/team-matches/tm-1/record', 200],
      ['GET', '/api/v1/tournaments/t-1', 200],
      ['GET', '/api/v1/tournaments/t-1/matches/f-1/events', 200],
      ['GET', '/api/v1/notifications', 200],
    ])('still logs %s %s', async (method, path, status) => {
      expect(await loggedStatusesFor(method, path)).toEqual([status]);
    });
  });
});
