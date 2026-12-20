import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateMetadata } from './page';

vi.mock('@/components/teams/team-invite-landing-client', () => ({ TeamInviteLandingClient: () => null }));

const params = Promise.resolve({ token: 'tok-abc' });

const preview = {
  team: { id: 'team-1', name: '한강 FC', sportName: '풋살', regionName: '서울 송파구', logoUrl: '/uploads/logo.png' },
  expiresAt: '2026-12-27T00:00:00.000Z',
  viewer: null,
};

type Route = { status: number; data?: unknown };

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

  it('요청 한도(429)·장애여도 페이지를 깨지 않고 일반 미리보기로 낮추며 원인은 로그로 남긴다', async () => {
    serve({ '/team-invite-links/tok-abc': { status: 429 } });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const meta = await generateMetadata({ params });

    expect(meta.title).toBe('팀 초대');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('invite-metadata'), expect.any(Error));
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
