/**
 * 로그인한 기기의 네 목록 — 지역 순서가 정해지기 전에는 카드를 가리고, 정해진 순서를 한 번만 보여 준다.
 * API 경계(fetch)만 바꾸고 서버 HTML → 하이드레이션을 실제 훅·React Query 로 돌린다.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchListPageClient } from '@/components/matches/matches-client';
import { TeamMatchListPageClient } from '@/components/team-matches/team-matches-client';
import { TeamListPageClient } from '@/components/teams/teams-client';
import { competitionDiscoverySeedPath, readCompetitionDiscovery } from '@/lib/competition-discovery';
import { LIST_REGION_ATTRIBUTE, writeListRegionMemory } from '@/lib/list-region-memory';
import { TEAM_LIST_SEED_PATH } from '@/lib/public-list-seed';
import { createV1QueryClient } from '@/lib/query-client';
import { TournamentsListPageClient } from './tournaments/tournaments-list-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const DEFAULT = '기본 순서 첫 카드';
const REGION = '내 지역 첫 카드';
const sport = { id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] };
const item = (title: string) => ({
  id: title, matchId: title, teamMatchId: title, teamId: title, title, name: title, sport, sportName: '풋살',
  kind: 'tournament', status: 'open', confirmedCount: 1, teamCount: 8, entryFee: 0, genderCategory: 'male',
  place: { id: 'p1', name: '풋살파크' }, region: { id: 'r-mapo', name: '마포구' }, regionName: '마포구',
  hostTeam: { id: 'team-1', name: title }, startsAt: '2030-01-02T10:00:00.000Z', memberCount: 5,
  participantCount: 3, capacity: 10,
});
const pageOf = (title: string) => ({
  items: [item(title)],
  pageInfo: { nextCursor: null, hasNext: false, totalCount: 1, total: 1, totalPages: 1, page: 1 },
});
const regions = [
  { id: 'r-seoul', name: '서울', parentId: null, children: [{ id: 'r-mapo', name: '마포구' }] },
  { id: 'r-gg', name: '경기', parentId: null, children: [] },
];

const seed = <T,>(query: string) => ({ query, page: pageOf(DEFAULT), sports: [sport], fetchedAt: Date.now() }) as T;
const tournamentFilters = readCompetitionDiscovery(new URLSearchParams(), 'all');

const LISTS: Array<[string, () => ReactElement]> = [
  ['/tournaments', () => <TournamentsListPageClient seed={{ ...seed<object>(competitionDiscoverySeedPath(tournamentFilters, [sport] as never)!), kind: 'all' } as never} />],
  ['/teams', () => <TeamListPageClient seed={seed(TEAM_LIST_SEED_PATH)} />],
  ['/matches', () => <MatchListPageClient seed={seed('/matches')} />],
  ['/team-matches', () => <TeamMatchListPageClient seed={seed('/team-matches')} />],
];
const TEAMS = LISTS[1][1];

const reply = (data: unknown) => new Response(JSON.stringify({ status: 'success', data }), { status: 200 });
const fail = (statusCode: number, code: string) =>
  new Response(JSON.stringify({ status: 'error', statusCode, code, message: code }), { status: statusCode });
function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

let requested: string[] = [];
let regionList = deferred();
let authMe: () => Promise<Response>;
let profile: () => Promise<Response>;
/** 화면이 바뀔 때마다 '보이던 첫 카드' — 가리는 중이면 남기지 않는다. */
let seen: string[] = [];
let observer: MutationObserver;
let root: Root | undefined;
let container: HTMLDivElement;
let client: QueryClient;

const holdState = () => container.querySelector('.tm-list-hold')?.getAttribute('data-list-hold');
const content = () => container.querySelector('.tm-list-hold-content')?.textContent ?? '';
const tick = (ms = 50) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const listRequests = () => requested.filter((path) => path.includes('preferRegionId=') && !path.startsWith('/teams/recruiting'));

function watch() {
  observer = new MutationObserver(() => {
    if (holdState() !== 'off') return;
    const title = content().includes(REGION) ? REGION : content().includes(DEFAULT) ? DEFAULT : '';
    if (title && seen.at(-1) !== title) seen.push(title);
  });
  observer.observe(container, { subtree: true, childList: true, attributes: true, characterData: true });
}

const wrap = (ui: () => ReactElement) => <QueryClientProvider client={client}>{ui()}</QueryClientProvider>;

/** 새로 연 문서 — 서버 HTML 을 붙인 뒤 하이드레이션한다. */
async function open(ui: () => ReactElement) {
  const html = renderToString(wrap(ui));
  container.innerHTML = html;
  const recoverable: unknown[] = [];
  watch();
  await act(async () => {
    root = hydrateRoot(container, wrap(ui), { onRecoverableError: (error) => recoverable.push(error) });
  });
  await settle();
  return { html, recoverable };
}

async function close() {
  await act(async () => { root?.unmount(); });
  root = undefined;
  observer?.disconnect();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  window.localStorage.clear();
  window.localStorage.setItem('teameet.v1.session', 'active');
  window.localStorage.setItem('teameet.v1.userId', 'u1');
  client = createV1QueryClient();
  container = document.body.appendChild(document.createElement('div'));
  requested = [];
  seen = [];
  regionList = deferred();
  authMe = async () => reply({ user: { id: 'u1' } });
  profile = async () => reply({ profile: {}, sports: [], regions: [{ regionId: 'r-mapo', primary: true }] });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const path = String(input).replace(/^.*\/api\/v1/, '');
    requested.push(path);
    if (path === '/auth/me') return authMe();
    if (path === '/me/profile') return profile();
    if (path === '/master/regions') return reply({ regions });
    if (path === '/master/sports') return reply({ sports: [sport] });
    if (path.startsWith('/me/') || path.includes('promo=') || path.startsWith('/teams/recruiting')) return reply({ items: [], pageInfo: { hasNext: false } });
    if (path.includes('preferRegionId=')) return (await regionList.promise).clone();
    return reply(pageOf(DEFAULT));
  }));
});

afterEach(async () => {
  await close();
  container.remove();
  for (const name of [LIST_REGION_ATTRIBUTE, 'data-list-hold-start', 'data-list-hold-released']) {
    document.documentElement.removeAttribute(name);
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(LISTS)('%s', (_path, ui) => {
  it.each([
    ['지역을 기억한 기기', true],
    ['첫 방문', false],
  ])('%s: 답이 오기 전에는 가리고, 보이는 순간부터 내 지역 순서다', async (_label, remembered) => {
    if (remembered) writeListRegionMemory({ userId: 'u1', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' });
    const { html, recoverable } = await open(ui);

    expect(html).toContain('data-list-hold="auto"');
    expect(html).toContain(DEFAULT);
    expect(html).not.toContain(REGION);
    expect(html).not.toContain('서울');
    expect(recoverable).toEqual([]);
    expect(holdState()).toBe('on');
    expect(listRequests().length).toBeGreaterThan(0);

    regionList.resolve(reply(pageOf(REGION)));
    await settle();

    expect(holdState()).toBe('off');
    expect(content()).toContain(REGION);
    expect(seen).toEqual([REGION]);
  });

  it('3초가 지나면 기본 순서를 보여 주고, 늦게 온 답으로 다시 섞지 않는다', async () => {
    writeListRegionMemory({ userId: 'u1', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' });
    await open(ui);
    expect(holdState()).toBe('on');

    await tick(3000);
    await settle();
    expect(holdState()).toBe('off');
    expect(content()).toContain(DEFAULT);

    regionList.resolve(reply(pageOf(REGION)));
    await settle();

    expect(seen).toEqual([DEFAULT]);
    // 높이는 남기되 지역이 먼저라고 말하지 않는다.
    const notice = container.querySelector<HTMLElement>('p.tm-list-region-notice:not(.tm-list-region-reserve)');
    expect(notice?.style.visibility).toBe('hidden');
    expect(notice?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('가리지 않는 경우와 바로 푸는 경우', () => {
  it.each([
    ['비로그인', () => { window.localStorage.clear(); authMe = async () => fail(401, 'UNAUTHENTICATED'); }],
    ['지역 없음을 기억한 회원', () => {
      writeListRegionMemory({ userId: 'u1', status: 'none' });
      profile = async () => reply({ profile: {}, sports: [], regions: [] });
    }],
  ])('%s은 한 번도 가리지 않는다', async (_label, arrange) => {
    arrange();
    const states: Array<string | null | undefined> = [];
    const record = new MutationObserver(() => states.push(holdState()));
    record.observe(container, { subtree: true, childList: true, attributes: true });
    await open(TEAMS);
    record.disconnect();

    expect(states).not.toContain('on');
    expect(holdState()).toBe('off');
    expect(content()).toContain(DEFAULT);
  });

  it.each([
    ['프로필 조회 실패', () => { profile = async () => fail(403, 'PERMISSION_DENIED'); }],
    ['세션 만료(401)', () => { authMe = async () => fail(401, 'UNAUTHENTICATED'); }],
  ])('%s면 3초를 기다리지 않고 푼다', async (_label, arrange) => {
    arrange();
    await open(TEAMS);

    expect(holdState()).toBe('off');
    expect(content()).toContain(DEFAULT);
  });

  it('React 가 뜨기 전에 3초가 지나 있었으면 다시 가리거나 섞지 않는다', async () => {
    writeListRegionMemory({ userId: 'u1', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' });
    document.documentElement.setAttribute('data-list-hold-released', '1');
    await open(TEAMS);
    regionList.resolve(reply(pageOf(REGION)));
    await settle();

    expect(seen).toEqual([DEFAULT]);
  });

  it('받아 둔 지역 순서가 있는 화면 안 이동은 가리지 않는다', async () => {
    writeListRegionMemory({ userId: 'u1', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' });
    regionList.resolve(reply(pageOf(REGION)));
    await open(TEAMS);
    await close();

    const states: Array<string | null | undefined> = [];
    const record = new MutationObserver(() => states.push(holdState()));
    record.observe(container, { subtree: true, childList: true, attributes: true });
    container.innerHTML = '';
    await act(async () => {
      root = createRoot(container);
      root.render(wrap(TEAMS));
    });
    await settle();
    record.disconnect();

    expect(states).not.toContain('on');
    expect(content()).toContain(REGION);
  });
});
