import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateMetadata } from './page';

vi.mock('@/components/teams/team-invite-landing-client', () => ({ TeamInviteLandingClient: () => null }));

const params = Promise.resolve({ token: 'tok-abc' });

const preview = {
  team: { id: 'team-1', name: '한강 FC', sportName: '풋살', regionName: '서울 송파구', logoUrl: '/uploads/logo.png' },
  expiresAt: '2026-12-27T00:00:00.000Z',
  viewer: null,
};

const secret = 'sec ret/tok';
const encodedSecret = encodeURIComponent(secret);

type Route = { status: number; data?: unknown };

/** console 로 나간 인자를 이름·메시지·스택·cause 까지 펼친 문자열로 만든다 — 토큰이 어디에 실려 나가는지 놓치지 않으려는 것이다. */
function describeLogged(value: unknown): string {
  if (typeof value === 'string') return value;
  // jsdom 의 DOMException 은 이 실행 환경의 Error 를 상속하지 않아 duck typing 으로 읽는다.
  if (value && typeof value === 'object' && 'message' in value) {
    const { name, message, stack, cause } = value as { name?: string; message?: string; stack?: string; cause?: unknown };
    return [name, message, stack, cause === undefined ? '' : describeLogged(cause)].join('\n');
  }
  return JSON.stringify(value) ?? String(value);
}

/** 경로별 응답. 요청은 fetch 인자로 그대로 기록한다. */
function serve(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    const route = Object.entries(routes).find(([path]) => String(url).endsWith(path))?.[1] ?? { status: 404 };
    return new Response(JSON.stringify({ data: route.data ?? null }), { status: route.status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('초대 링크 페이지 메타데이터', () => {
  it('유효한 링크는 팀 이름·종목·지역·멤버 수가 든 미리보기를 낸다', async () => {
    serve({
      '/team-invite-links/tok-abc': { status: 200, data: preview },
      '/teams/team-1': { status: 200, data: { memberCount: 12 } },
    });

    const meta = await generateMetadata({ params });

    expect(meta.title).toBe('한강 FC 팀 초대');
    expect(meta.description).toContain('풋살 · 서울 송파구 · 멤버 12명');
    expect(meta.openGraph?.title).toBe('한강 FC 팀 초대 | 팀밋');
    expect(meta.robots).toMatchObject({ index: false });
  });

  // 토큰은 특수문자가 들어 있어도(원문·주소 인코딩) 메타데이터 어느 필드에도 실리면 안 된다 —
  // 미리보기 스크랩 캐시와 검색엔진이 회수 뒤에도 쥘 수 있는 곳이 메타데이터 전체다.
  it.each([
    ['유효한 링크', 200],
    ['만료·회수(410)', 410],
    ['요청 한도(429)', 429],
  ])('%s 의 메타데이터 어디에도 토큰이 없고 og:url·canonical 도 없다', async (_label, status) => {
    serve({
      [`/team-invite-links/${encodedSecret}`]: status === 200 ? { status, data: preview } : { status },
      '/teams/team-1': { status: 200, data: { memberCount: 12 } },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const meta = await generateMetadata({ params: Promise.resolve({ token: secret }) });

    const serialized = JSON.stringify(meta);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain(encodedSecret);
    expect(serialized).not.toContain('/invite/');
    expect(meta.openGraph).not.toHaveProperty('url');
    expect(meta.alternates?.canonical).toBeUndefined();
    expect(meta.robots).toMatchObject({ index: false, follow: false });
  });

  it('로그인 정보 없이, 캐시 없이 읽는다 — 만료·회수가 바로 반영되고 세션이 서버 요청에 실리지 않는다', async () => {
    const fetchMock = serve({
      '/team-invite-links/tok-abc': { status: 200, data: preview },
      '/teams/team-1': { status: 200, data: { memberCount: 12 } },
    });

    await generateMetadata({ params });

    const inviteCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/team-invite-links/tok-abc'));
    const init = inviteCall?.[1];
    expect(init?.cache).toBe('no-store');
    expect(Object.keys((init?.headers ?? {}) as Record<string, string>)).toEqual(['accept']);
  });

  it.each([
    ['만료·회수(410)', 410],
    ['없는 링크(404)', 404],
  ])('%s 링크는 팀 정보 없는 일반 미리보기이고 팀 정보를 더 읽지도 않는다', async (_label, status) => {
    const fetchMock = serve({ '/team-invite-links/tok-abc': { status } });

    const meta = await generateMetadata({ params });

    expect(meta.title).toBe('팀 초대');
    expect(JSON.stringify(meta)).not.toContain('한강');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // 토큰이 곧 접근 수단이라 서버 로그 어디에도 남으면 안 된다 — 원문과 주소용 인코딩 둘 다 본다.
  describe.each([
    ['요청 한도(429)', '(429)', () => serve({ [`/team-invite-links/${encodedSecret}`]: { status: 429 } })],
    ['서버 장애(503)', '(503)', () => serve({ [`/team-invite-links/${encodedSecret}`]: { status: 503 } })],
    [
      '응답 시간 초과',
      'TimeoutError',
      () => {
        vi.stubGlobal('fetch', vi.fn(async () => {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        }));
      },
    ],
  ])('%s', (_label, cause, arrange) => {
    it('페이지를 깨지 않고 일반 미리보기로 낮추며, 원인은 토큰 없이 로그로 남긴다', async () => {
      arrange();
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      const meta = await generateMetadata({ params: Promise.resolve({ token: secret }) });

      expect(meta.title).toBe('팀 초대');
      const output = [...logged.mock.calls, ...warned.mock.calls].flat().map(describeLogged).join('\n');
      expect(output).toContain('[invite-metadata]');
      expect(output).toContain(cause);
      expect(output).not.toContain(secret);
      expect(output).not.toContain(encodedSecret);
    });
  });

  it('실패 로그는 토큰 대신 고정 라우트 라벨로 어느 읽기였는지 알려 준다', async () => {
    serve({ [`/team-invite-links/${encodedSecret}`]: { status: 429 } });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await generateMetadata({ params: Promise.resolve({ token: secret }) });

    expect(logged.mock.calls.flat().map(describeLogged).join('\n')).toContain('/team-invite-links/:token (429)');
  });

  it('멤버 수만 못 읽으면 나머지 미리보기는 그대로 내고 그 조각만 뺀다', async () => {
    serve({
      '/team-invite-links/tok-abc': { status: 200, data: preview },
      '/teams/team-1': { status: 503 },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const meta = await generateMetadata({ params });

    expect(meta.title).toBe('한강 FC 팀 초대');
    expect(meta.description).toContain('풋살 · 서울 송파구.');
    expect(meta.description).not.toContain('멤버');
  });

  it('토큰은 주소에 쓸 수 있게 인코딩해 요청한다', async () => {
    const fetchMock = serve({});
    await generateMetadata({ params: Promise.resolve({ token: 'a/b c' }) });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/team-invite-links\/a%2Fb%20c$/);
  });
});
