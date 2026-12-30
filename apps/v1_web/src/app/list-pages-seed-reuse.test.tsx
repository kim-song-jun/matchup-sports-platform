/**
 * The four public list pages fetch their first page on the server. A visitor without a session must not fetch
 * that same page again in the browser; a signed-in viewer still must, because the server read it without a session.
 * Only the API boundary (fetch) is replaced: page → client → hooks → React Query run for real.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({ pathname: '/matches' }));
vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

import MatchesPage from './matches/page';
import TeamMatchesPage from './team-matches/page';
import TeamsPage from './teams/page';
import TournamentsPage from './tournaments/page';

type Request = { path: string; search: URLSearchParams };
const requests: Request[] = [];

function stubApi() {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | globalThis.Request) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, 'http://localhost');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    requests.push({ path, search: url.searchParams });
    const body = (data: unknown, status = 200) => new Response(
      JSON.stringify(status === 200
        ? { status: 'success', data, timestamp: new Date().toISOString() }
        : { status: 'error', statusCode: status, code: 'AUTH_REQUIRED', message: '로그인이 필요해요.' }),
      { status },
    );
    if (path === '/auth/me' || path.startsWith('/me') || path.startsWith('/search')) return body(null, 401);
    if (path.startsWith('/master/')) return body([]);
    if (path === '/tournaments/match-day') return body({ date: null, isToday: false, matches: [] });
    return body({
      items: [],
      nextCursor: null,
      pageInfo: { nextCursor: null, hasNext: false, totalCount: 0, total: 0 },
      facets: { sports: [], today: 0, recruiting: 0 },
    });
  }));
}

const pages = [
  { name: '/matches', load: MatchesPage, isListRead: (request: Request) => request.path === '/matches' },
  { name: '/team-matches', load: TeamMatchesPage, isListRead: (request: Request) => request.path === '/team-matches' },
  { name: '/teams', load: TeamsPage, isListRead: (request: Request) => request.path === '/teams' },
  // The promo strip reads `/tournaments?status=open`; the list itself is the request that asks for the total.
  { name: '/tournaments', load: TournamentsPage, isListRead: (request: Request) => request.path === '/tournaments' && request.search.get('withTotal') === 'true' },
];

/** Renders the page like a browser that just received the server response; returns the list reads the browser made. */
async function browserListReads(page: (typeof pages)[number]) {
  route.pathname = page.name;
  const element = await page.load({ searchParams: Promise.resolve({}) });
  expect(requests.filter(page.isListRead).length).toBeGreaterThan(0);
  requests.length = 0;
  // Same staleTime as the app's client.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
  return requests.filter(page.isListRead);
}

beforeEach(() => {
  requests.length = 0;
  window.localStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  stubApi();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('/tournaments promo strip', () => {
  const isPromoRead = (request: Request) => request.search.get('promo') === 'list';

  it('is not fetched again by a visitor without a session', async () => {
    expect(await browserListReads({ ...pages[3], isListRead: isPromoRead })).toEqual([]);
  });
});

describe.each(pages)('$name first page', (page) => {
  it('is not fetched again by a visitor without a session', async () => {
    expect(await browserListReads(page)).toEqual([]);
  });

  it('is fetched again for a signed-in viewer', async () => {
    window.localStorage.setItem('teameet.v1.userId', 'user-1');
    expect((await browserListReads(page)).length).toBeGreaterThan(0);
  });
});
