/**
 * 검색·AI 로봇이 받는 HTML 에서 본문이 제자리에 있는지 본다. matcher 와 proxy 가 고른 라우트 폴더를 Next 처럼 조립해
 * (loading.tsx 가 있는 폴더는 그 아래를 Suspense 로 감싼다) 실제 React 스트림으로 렌더한다. API 경계(fetch)만 바꾼다.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextRequest } from 'next/server';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { Suspense, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publicSeoApi } from '@/test/public-seo-fixtures';
import { config, proxy } from '../proxy';
import sitemap from './sitemap';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));

const APP_DIR = resolve(process.cwd(), 'src/app');
const CRAWLER_DIR = join(APP_DIR, 'crawler-html');
const NAVER_BOT = 'Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const SKELETON = 'tm-skeleton-page';

const FUTSAL = { id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] };
const TEAM = {
  id: 'team-1', teamId: 'team-1', name: '강남 유나이티드', sportId: FUTSAL.id, sportName: FUTSAL.name,
  regionName: '서울 강남구', memberCount: 12, trustState: 'none', joinPolicy: 'approval_required',
};
const TOURNAMENT = {
  id: ID, title: '가을 송파 풋살컵', status: 'open', kind: 'regular_tournament', format: 'knockout',
  sport: FUTSAL, scheduledAt: '2026-10-10T01:00:00.000Z', scheduledEndAt: null,
  registrationDeadlineAt: '2026-10-05T14:59:00.000Z', venue: '송파 풋살파크', entryFee: 0,
  teamCount: 8, confirmedCount: 2, pendingPaymentCount: 0, minPlayers: 5, maxPlayers: 10, genderCategory: 'mixed',
  prizeBreakdown: null, rulesText: null, refundPolicyText: null, prizePool: null, prizeSummary: null,
  coverImageUrl: null, latitude: null, longitude: null, campaignSlug: null, bracketPublishedAt: null,
  participantTeams: [], groups: [], fixtures: [], announcements: [], sponsors: [], reviews: [],
  reviewsTotalCount: 0, awards: [], leagueFixtures: [], createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
};

const apiPath = (input: string | URL) => String(input).replace(/^.*\/api\/v1/, '');
const envelope = (data: unknown) => new Response(JSON.stringify({ status: 'success', data }), { status: 200 });

function screenApi(path: string): Response {
  if (path === '/master/sports') return envelope([FUTSAL]);
  if (path.startsWith('/teams?')) {
    return envelope({ items: [TEAM], pageInfo: { nextCursor: null, hasNext: false, totalCount: 1 } });
  }
  if (path === `/tournaments/${ID}`) return envelope(TOURNAMENT);
  return new Response('unexpected', { status: 500 });
}

interface Route {
  /** `src/app` 바로 아래부터 page.tsx 가 있는 폴더까지. */
  dirs: string[];
  params: Record<string, string>;
}

/** 주소에 맞는 라우트 폴더. 같은 자리면 이름이 같은 폴더가 `[param]` 보다 먼저다. */
function matchRoute(pathname: string): Route {
  const route: Route = { dirs: [], params: {} };
  let dir = APP_DIR;
  for (const segment of pathname.split('/').filter(Boolean)) {
    const folders = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    const folder = folders.includes(segment) ? segment : folders.find((name) => /^\[\w+\]$/.test(name));
    if (!folder) throw new Error(`${pathname} 에 맞는 라우트 폴더가 src/app 에 없다`);
    if (folder !== segment) route.params[folder.slice(1, -1)] = segment;
    dir = join(dir, folder);
    route.dirs.push(dir);
  }
  if (!existsSync(join(dir, 'page.tsx'))) throw new Error(`${pathname} 에 맞는 page.tsx 가 없다`);
  return route;
}

/** 이 방문자에게 실제로 렌더되는 라우트 — matcher 에 걸리면 proxy 가 넘긴 주소, 아니면 주소 그대로. */
async function servedRoute(pathname: string, userAgent: string): Promise<Route> {
  if (!config.matcher.some((source) => getPathMatch(source)(pathname))) return matchRoute(pathname);
  const response = await proxy(new NextRequest(`http://localhost${pathname}`, { headers: { 'user-agent': userAgent } }));
  expect(response.status).toBe(200);
  const rewritten = response.headers.get('x-middleware-rewrite');
  return matchRoute(rewritten ? new URL(rewritten).pathname : pathname);
}

const loadingFiles = ({ dirs }: Route) => dirs.map((dir) => join(dir, 'loading.tsx')).filter((file) => existsSync(file));

async function loadDefault<P>(file: string): Promise<ComponentType<P>> {
  return (await import(/* @vite-ignore */ file)).default;
}

/** 한 요청의 HTML 스트림. `beforeData` 는 API 가 답하기 전에 이미 나간 부분이다. */
async function streamHtml(pathname: string, userAgent: string): Promise<{ beforeData: string; full: string }> {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => screenApi(apiPath(input))));
  const route = await servedRoute(pathname, userAgent);
  const Page = await loadDefault(join(route.dirs.at(-1)!, 'page.tsx')) as (props: object) => Promise<ReactElement>;
  const boundaries = await Promise.all(loadingFiles(route).map((file) => loadDefault<object>(file)));

  let answer = () => {};
  const answered = new Promise<void>((open) => { answer = open; });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    await answered;
    return screenApi(apiPath(input));
  }));

  const page = Page({ params: Promise.resolve(route.params), searchParams: Promise.resolve({}) });
  const tree = boundaries.reduceRight<ReactNode>((child, Loading) => <Suspense fallback={<Loading />}>{child}</Suspense>, page);
  const out = new PassThrough({ encoding: 'utf8' });
  let html = '';
  out.on('data', (chunk: string) => { html += chunk; });
  const finished = new Promise<void>((done, fail) => {
    out.on('end', done);
    const stream = renderToPipeableStream(
      <QueryClientProvider client={new QueryClient()}><IsRestoringProvider value>{tree}</IsRestoringProvider></QueryClientProvider>,
      { onShellReady: () => { stream.pipe(out); }, onShellError: fail, onError: fail },
    );
  });
  await new Promise((next) => { setImmediate(next); });
  const beforeData = html;
  answer();
  await finished;
  return { beforeData, full: html };
}

/** JS 를 안 돌리는 방문자가 읽는 자리의 글과, 문서 끝 숨은 조각에 담겨 온 글. */
function placement(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const segments = [...template.content.querySelectorAll('div[hidden][id^="S:"]')];
  segments.forEach((segment) => segment.remove());
  const jsonLd = template.content.querySelectorAll('script[type="application/ld+json"]').length;
  const textOf = (node: ParentNode & Node) => {
    node.querySelectorAll('script').forEach((script) => script.remove());
    return (node.textContent ?? '').trim();
  };
  return { inPlace: textOf(template.content), hidden: segments.map(textOf).join(''), jsonLd };
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each([
  ['목록', '/teams', TEAM.name],
  ['상세', `/tournaments/${ID}`, TOURNAMENT.title],
])('공개 %s의 첫 HTML', (_label, pathname, content) => {
  it('로봇은 본문과 JSON-LD 를 숨은 조각 없이 제자리에서 받는다', async () => {
    const { beforeData, full } = await streamHtml(pathname, NAVER_BOT);
    const { inPlace, hidden, jsonLd } = placement(full);

    expect(beforeData).toBe('');
    expect(inPlace).toContain(content);
    expect(hidden).toBe('');
    expect(jsonLd).toBeGreaterThan(0);
    expect(full).not.toContain(SKELETON);
  });

  it('사람은 데이터를 기다리지 않고 뼈대를 먼저 받는다', async () => {
    const { beforeData, full } = await streamHtml(pathname, PHONE);

    expect(beforeData).toContain(SKELETON);
    expect(beforeData).not.toContain(content);
    expect(placement(full).hidden).toContain(content);
  });

  it('로봇과 사람이 받는 본문의 글은 같다', async () => {
    const crawler = placement((await streamHtml(pathname, NAVER_BOT)).full);
    const human = placement((await streamHtml(pathname, PHONE)).full);

    expect(crawler.inPlace).toBe(human.hidden);
  });
});

describe('로봇에게 내는 라우트의 범위', () => {
  const routeName = (route: Route) => relative(APP_DIR, route.dirs.at(-1)!);
  const samplePath = (route: string) => `/${route.replace('[slug]', 'autumn-cup').replace(/\[\w+\]/g, ID)}`;

  async function indexedRoutes(): Promise<string[]> {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const data = publicSeoApi(apiPath(input));
      return data === null ? new Response(null, { status: 404 }) : envelope(data);
    }));
    const paths = (await sitemap()).map(({ url }) => new URL(url).pathname);
    return [...new Set(paths.map((pathname) => routeName(matchRoute(pathname))))].sort();
  }

  it('사이트맵에 싣는 화면은 모두 loading.tsx 경계 없이 나간다', async () => {
    const routes = await indexedRoutes();
    expect(routes).toEqual(expect.arrayContaining([
      'matches', 'team-matches', 'teams', 'teams/[id]', 'tournaments', 'tournaments/[id]',
      'tournaments/[id]/matches/[fixtureId]', 'league-matches/[leagueId]/fixtures/[fixtureId]',
    ]));
    vi.stubGlobal('fetch', vi.fn(async () => envelope({ league: { leagueId: ID } })));

    const served = await Promise.all(routes.map(async (route) => ({ route, loading: loadingFiles(await servedRoute(samplePath(route), NAVER_BOT)) })));

    expect(
      served.filter(({ loading }) => loading.length > 0).map(({ route }) => route),
      '본문이 숨은 조각으로 나가는 화면이다. src/app/crawler-html 아래 같은 경로에 page.tsx 를 두고 proxy.ts matcher 에 주소를 더한다',
    ).toEqual([]);
  });

  const metadataExport = (file: string) =>
    /export\s+(?:const|(?:async\s+)?function)\s+(metadata|generateMetadata)\b/.exec(readFileSync(file, 'utf8'))?.[1];
  const reExportOf = (route: string, kind: 'page' | 'layout') =>
    `export { ${['default', metadataExport(join(APP_DIR, route, `${kind}.tsx`))].filter(Boolean).join(', ')} } from '@/app/${route}/${kind}';`;
  const crawlerRoutes = readdirSync(CRAWLER_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('/page.tsx')).map((file) => dirname(file)).sort();

  it.each(crawlerRoutes)('%s 는 원래 화면의 page·메타데이터·레이아웃을 그대로 다시 내보낸다', (route) => {
    expect(readFileSync(join(CRAWLER_DIR, route, 'page.tsx'), 'utf8').trim()).toBe(reExportOf(route, 'page'));
    for (let dir = route; dir !== '.'; dir = dirname(dir)) {
      if (!existsSync(join(APP_DIR, dir, 'layout.tsx'))) continue;
      expect(readFileSync(join(CRAWLER_DIR, dir, 'layout.tsx'), 'utf8').trim()).toBe(reExportOf(dir, 'layout'));
    }
  });

  it('proxy 가 받는 주소와 다시 내보내는 라우트가 하나씩 짝이 맞는다', () => {
    const matched = config.matcher.filter((source) => source !== '/').map((source) => source.slice(1).replace(/:(\w+)/g, '[$1]')).sort();

    expect(crawlerRoutes).toEqual(matched);
  });
});
