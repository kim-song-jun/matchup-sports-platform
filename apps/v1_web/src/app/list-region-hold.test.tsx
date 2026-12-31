/**
 * 로그인한 기기의 네 목록 — 지역 순서가 정해지기 전에는 카드를 가리고, 정해진 순서를 한 번만 보여 준다.
 * API 경계(fetch)만 바꾸고 서버 HTML → 하이드레이션을 실제 훅·React Query 로 돌린다.
 */
import { v1Keys } from '@/lib/query-keys';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchListPageClient } from '@/components/matches/matches-client';
import { TeamMatchListPageClient } from '@/components/team-matches/team-matches-client';
import { TeamListPageClient } from '@/components/teams/teams-client';
import { toKstDateString } from '@/lib/kst-calendar';
import { competitionDiscoverySeedPath, readCompetitionDiscovery } from '@/lib/competition-discovery';
import { LIST_REGION_ATTRIBUTE, writeListRegionMemory } from '@/lib/list-region-memory';
import { TEAM_LIST_SEED_PATH } from '@/lib/public-list-seed';
import { createV1QueryClient } from '@/lib/query-client';
import { TournamentsListPageClient } from './tournaments/tournaments-list-client';

const url = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/teams',
  useSearchParams: () => new URLSearchParams(url.search),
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
const pageOf = (title: string, nextCursor: string | null = null) => ({
  items: [item(title)],
  pageInfo: { nextCursor, hasNext: nextCursor !== null, totalCount: 1, total: 1, totalPages: 1, page: 1 },
});
const regions = [
  { id: 'r-seoul', name: '서울', parentId: null, children: [{ id: 'r-mapo', name: '마포구' }] },
  { id: 'r-gg', name: '경기', parentId: null, children: [] },
];

const NEXT = '다음 페이지 카드';
/** 기본 순서 첫 페이지에 다음 페이지가 있는가. */
let nextCursor: string | null = null;
const seed = <T,>(query: string) => ({ query, page: pageOf(DEFAULT, nextCursor), sports: [sport], fetchedAt: Date.now() }) as T;
const tournamentFilters = readCompetitionDiscovery(new URLSearchParams(), 'all');

const LISTS: Array<[string, () => ReactElement]> = [
  ['/tournaments', () => <TournamentsListPageClient seed={{ ...seed<object>(competitionDiscoverySeedPath(tournamentFilters, [sport] as never)!), kind: 'all' } as never} />],
  ['/teams', () => <TeamListPageClient seed={seed(TEAM_LIST_SEED_PATH)} />],
  ['/matches', () => <MatchListPageClient seed={seed('/matches')} />],
  ['/team-matches', () => <TeamMatchListPageClient seed={seed('/team-matches')} />],
];
const TEAMS = LISTS[1][1];
const MATCHES = LISTS[2][1];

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
/** 기본 순서 첫 페이지의 응답. */
let defaultList: () => Promise<Response>;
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
/** 내 지역 기준의 요청인가 — 팀·대회는 `preferRegionId`(순서), 매치·팀 매치는 `regionId`(거르기). `r-gg` 를 직접 고른 목록은 아니다. */
const byMyRegion = (path: string) => path.includes('preferRegionId=') || path.includes('regionId=r-seoul');
const listRequests = () => requested.filter((path) => byMyRegion(path) && !/[?&]limit=1(&|$)/.test(path) && !path.startsWith('/teams/recruiting'));
/** 매치·팀 매치에는 안내 줄이 없다. */
const hasNotice = (path: string) => path === '/teams' || path === '/tournaments';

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

/** 같은 화면에서 주소(필터)만 바뀐다. */
async function navigate(search: string, ui: () => ReactElement) {
  url.search = search;
  await act(async () => { root!.render(wrap(ui)); });
  await settle();
}

/** 상세에 다녀온 것처럼 같은 캐시로 다시 그린다. */
async function reopen(ui: () => ReactElement) {
  await close();
  container.innerHTML = '';
  await act(async () => {
    root = createRoot(container);
    root.render(wrap(ui));
  });
  await settle();
}

const notice = () => container.querySelector<HTMLElement>('p.tm-list-region-notice:not(.tm-list-region-reserve)');
const rememberSeoul = (userId = 'u1') =>
  writeListRegionMemory({ userId, status: 'ready', provinceId: 'r-seoul', provinceName: '서울' });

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
  nextCursor = null;
  url.search = '';
  regionList = deferred();
  authMe = async () => reply({ user: { id: 'u1' } });
  profile = async () => reply({ profile: {}, sports: [], regions: [{ regionId: 'r-mapo', primary: true }] });
  defaultList = async () => reply(pageOf(DEFAULT, nextCursor));
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const path = String(input).replace(/^.*\/api\/v1/, '');
    requested.push(path);
    if (path === '/auth/me') return authMe();
    if (path === '/me/profile') return profile();
    if (path === '/master/regions') return reply({ regions });
    if (path === '/master/sports') return reply({ sports: [sport] });
    if (path.startsWith('/me/') || path.includes('promo=') || path.startsWith('/teams/recruiting')) return reply({ items: [], pageInfo: { hasNext: false } });
    if (path.startsWith('/tournaments/match-day')) return reply({ date: null, isToday: false, matches: [] });
    if (byMyRegion(path)) return (await regionList.promise).clone();
    if (path.includes('cursor=')) return reply(pageOf(NEXT));
    return defaultList();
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
    if (!hasNotice(_path)) return expect(notice).toBeNull();
    expect(notice?.style.visibility).toBe('hidden');
    expect(notice?.getAttribute('aria-hidden')).toBe('true');
  });

  it('지역 답이 먼저 와 있어도 3초가 지나면 기본 순서 응답을 기다리지 않고 seed 카드를 보여 준다', async () => {
    rememberSeoul();
    const account = deferred();
    const lateDefault = deferred();
    authMe = async () => account.promise;
    defaultList = async () => lateDefault.promise;
    regionList.resolve(reply(pageOf(REGION)));
    await open(ui);
    expect(holdState()).toBe('on');

    await tick(3000);
    await settle();

    expect(holdState()).toBe('off');
    expect(content()).toContain(DEFAULT);
    expect(seen).toEqual([DEFAULT]);

    account.resolve(reply({ user: { id: 'u1' } }));
    await settle();
    lateDefault.resolve(reply(pageOf(DEFAULT)));
    await settle();

    expect(seen).toEqual([DEFAULT]);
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

describe.each(LISTS)('%s 의 더 보기', (_path, ui) => {
  it('가리는 동안에는 누를 수 없다', async () => {
    nextCursor = 'c1';
    rememberSeoul();
    await open(ui);

    expect(holdState()).toBe('on');
    expect(container.querySelector<HTMLButtonElement>('button.tm-load-more')?.disabled).toBe(true);
  });
});

describe('한 번 보여 준 뒤와 다음 화면', () => {
  it('지역 필터로 연 문서에서 3초 뒤에 필터를 풀면 가리지 않고 내 지역 순서를 한 번 받는다', async () => {
    url.search = 'regionId=r-gg';
    rememberSeoul();
    await open(MATCHES);
    document.documentElement.setAttribute('data-list-hold-released', '1');
    await tick(3000);
    requested = [];

    await navigate('', MATCHES);
    expect(holdState()).not.toBe('on');
    regionList.resolve(reply(pageOf(REGION)));
    await settle();

    expect(content()).toContain(REGION);
    expect(listRequests()).toHaveLength(1);
    expect(notice()).toBeNull();
  });

  it('필터를 바꾼 뒤 데이터가 늦어도 이전 카드를 그대로 두고 다시 가리지 않는다', async () => {
    // 무필터와 필터 목록은 다른 조회라, 이전 카드가 남는 것은 필터에서 필터로 바꿀 때다.
    url.search = 'sportId=sport-futsal';
    rememberSeoul();
    regionList.resolve(reply(pageOf(REGION)));
    await open(MATCHES);
    expect(content()).toContain(REGION);
    regionList = deferred();
    const states: Array<string | null | undefined> = [];
    const record = new MutationObserver(() => states.push(holdState()));
    record.observe(container, { subtree: true, childList: true, attributes: true });

    await navigate('sportId=sport-futsal&recruitingOnly=1', MATCHES);
    await tick(3500);

    expect(content()).toContain(REGION);
    expect(states).not.toContain('on');
    expect(holdState()).toBe('off');
    record.disconnect();
  });

  it('순서를 모를 때 바꾼 화면은 기본 순서이고, 늦은 답은 다음 화면부터 쓴다', async () => {
    url.search = 'regionId=r-gg';
    rememberSeoul();
    const late = deferred();
    authMe = async () => late.promise;
    regionList.resolve(reply(pageOf(REGION)));
    await open(MATCHES);
    await navigate('', MATCHES);
    requested = [];

    late.resolve(reply({ user: { id: 'u1' } }));
    await settle();
    expect(listRequests()).toEqual([]);
    expect(content()).toContain(DEFAULT);

    await navigate('sportId=sport-futsal', MATCHES);
    expect(listRequests().some((path) => path.includes('regionId=r-seoul'))).toBe(true);
    expect(content()).toContain(REGION);
  });

  it('화면 안 이동에서 3초가 지나면, 받아 둔 지역 카드를 거치지 않고 기본 순서를 보여 준다', async () => {
    const unseeded = () => <MatchListPageClient />;
    rememberSeoul();
    regionList.resolve(reply(pageOf(REGION)));
    await reopen(unseeded);
    await close();
    client.removeQueries({ queryKey: v1Keys.authMe() });
    client.removeQueries({ queryKey: v1Keys.listRegionViews() });
    authMe = async () => deferred().promise;
    const lateDefault = deferred();
    defaultList = async () => lateDefault.promise;
    container.innerHTML = '';
    watch();
    await act(async () => {
      root = createRoot(container);
      root.render(wrap(unseeded));
    });
    await settle();
    await tick(3000);
    await settle();

    // seed 가 없는 화면은 가림이 아니라 평소의 로딩 화면이다.
    expect(holdState()).not.toBe('on');
    expect(container.textContent).not.toContain(REGION);
    expect(seen).toEqual([]);
    lateDefault.resolve(reply(pageOf(DEFAULT)));
    await settle();
    expect(seen).toEqual([DEFAULT]);
  });

  it('고정한 순서를 새로 저장할 때 캐시 항목을 다시 만들어 GC 시계를 다시 돌린다', async () => {
    rememberSeoul();
    regionList.resolve(reply(pageOf(REGION)));
    await open(MATCHES);
    const find = () => client.getQueryCache().find({ queryKey: v1Keys.listRegionView('matches') });
    const before = find();

    await navigate('sportId=sport-futsal', MATCHES);

    expect(before).toBeDefined();
    expect(find()).toBeDefined();
    expect(find()).not.toBe(before);
  });

  it('시간 초과로 기본 순서가 된 것은 필터를 바꾸면 버린다', async () => {
    rememberSeoul();
    await open(MATCHES);
    await tick(3000);
    await settle();
    requested = [];

    await navigate('sportId=sport-futsal', MATCHES);

    expect(listRequests().some((path) => path.includes('sportId=sport-futsal'))).toBe(true);
  });

  it('계정과 목록이 확인되면 프로필을 기다리지 않고, 늦게 온 다른 지역으로 섞지 않는다', async () => {
    rememberSeoul();
    const late = deferred();
    profile = async () => late.promise;
    regionList.resolve(reply(pageOf(REGION)));
    await open(TEAMS);

    expect(holdState()).toBe('off');
    expect(seen).toEqual([REGION]);

    requested = [];
    late.resolve(reply({ profile: {}, sports: [], regions: [{ regionId: 'r-gg', primary: true }] }));
    await settle();

    expect(listRequests().filter((path) => path.includes('preferRegionId=r-gg'))).toEqual([]);
    expect(notice()?.textContent).toContain('서울');
    expect(window.localStorage.getItem('teameet.list.region')).toContain('r-gg');
  });

  it('다른 계정의 기억으로 받은 목록은 실제 답이 올 때까지 보여 주지 않는다', async () => {
    rememberSeoul('u0');
    const late = deferred();
    profile = async () => late.promise;
    regionList.resolve(reply(pageOf(REGION)));
    await open(TEAMS);

    expect(holdState()).toBe('on');
    expect(seen).toEqual([]);

    late.resolve(reply({ profile: {}, sports: [], regions: [{ regionId: 'r-gg', primary: true }] }));
    await settle();

    expect(holdState()).toBe('off');
    expect(notice()?.textContent).toContain('경기');
  });

  it('지역 목록이 먼저 와도 계정 확인 전에 3초가 지나면 기본 순서다', async () => {
    rememberSeoul();
    const late = deferred();
    authMe = async () => late.promise;
    regionList.resolve(reply(pageOf(REGION)));
    await open(TEAMS);
    expect(holdState()).toBe('on');

    await tick(3000);
    await settle();
    late.resolve(reply({ user: { id: 'u1' } }));
    await settle();

    expect(holdState()).toBe('off');
    expect(content()).toContain(DEFAULT);
    expect(content()).not.toContain(REGION);
    expect(seen).toEqual([DEFAULT]);
  });

  it('/tournaments 는 필터마다 다시 마운트돼도 다시 가리거나 기다리지 않고 내 지역 순서를 지킨다', async () => {
    const tournaments = LISTS[0][1];
    rememberSeoul();
    regionList.resolve(reply(pageOf(REGION)));
    await open(tournaments);
    regionList = deferred();
    requested = [];
    const states: Array<string | null | undefined> = [];
    const record = new MutationObserver(() => states.push(holdState()));
    record.observe(container, { subtree: true, childList: true, attributes: true });

    await navigate('stage=recruiting', tournaments);
    await tick(3500);
    regionList.resolve(reply(pageOf(REGION)));
    await settle();
    record.disconnect();

    // 배너(promo)와 날짜 줄의 점(dateFrom)은 카드 목록이 아니라 순서가 상관없다.
    const filtered = requested.filter((path) => path.includes('stage=recruiting') && !/[?&](promo|dateFrom)=/.test(path));
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every((path) => path.includes('preferRegionId=r-seoul'))).toBe(true);
    expect(states).not.toContain('on');
    expect(content()).toContain(REGION);
  });

  it('/tournaments 는 필터와 함께 새 seed 가 와도 그 기본 순서 카드를 거치지 않는다', async () => {
    const NEW_DEFAULT = '새 필터의 기본 순서 카드';
    const filters = readCompetitionDiscovery(new URLSearchParams('stage=recruiting'), 'all');
    const next = () => (
      <TournamentsListPageClient seed={{ ...seed<object>(competitionDiscoverySeedPath(filters, [sport] as never)!), page: pageOf(NEW_DEFAULT), kind: 'all' } as never} />
    );
    rememberSeoul();
    regionList.resolve(reply(pageOf(REGION)));
    await open(LISTS[0][1]);
    regionList = deferred();
    const texts: string[] = [];
    const record = new MutationObserver(() => texts.push(container.textContent ?? ''));
    record.observe(container, { subtree: true, childList: true, characterData: true });

    await navigate('stage=recruiting', next);
    regionList.resolve(reply(pageOf(REGION)));
    await settle();
    record.disconnect();

    expect(texts.some((text) => text.includes(NEW_DEFAULT))).toBe(false);
    expect(content()).toContain(REGION);
  });

  it.each([['/matches', 2], ['/team-matches', 3]] as const)('%s 는 필터를 풀 때 무필터 기본 순서 응답을 거치지 않는다', async (_path, index) => {
    const ui = LISTS[index][1];
    url.search = 'sportId=sport-futsal';
    rememberSeoul();
    regionList.resolve(reply(pageOf(REGION)));
    await open(ui);
    regionList = deferred();

    await navigate('', ui);
    expect(container.textContent).not.toContain(DEFAULT);

    regionList.resolve(reply(pageOf(REGION)));
    await settle();
    expect(content()).toContain(REGION);
  });

  it('시간 초과 뒤 임시 카드가 보이던 중에 필터를 바꿔도 다시 가리지 않는다', async () => {
    const stale = () => <MatchListPageClient seed={{ ...seed<object>('/matches'), fetchedAt: undefined } as never} />;
    rememberSeoul();
    authMe = async () => deferred().promise;
    defaultList = async () => deferred().promise;
    await open(stale);
    await tick(3000);
    await settle();
    expect(holdState()).toBe('off');
    expect(content()).toContain(DEFAULT);
    client.setQueryData(v1Keys.matches({ sportId: 'sport-futsal', date: toKstDateString(new Date()), regionId: 'r-seoul' }), pageOf(REGION));
    const states: Array<string | null | undefined> = [];
    const record = new MutationObserver(() => states.push(holdState()));
    record.observe(container, { subtree: true, childList: true, attributes: true });

    await navigate('sportId=sport-futsal', MATCHES);
    record.disconnect();

    expect(states).not.toContain('on');
  });

  it('상세에 다녀와도 기본 순서와 더 본 목록이 그대로다', async () => {
    nextCursor = 'c1';
    rememberSeoul();
    await open(MATCHES);
    await tick(3000);
    await settle();
    await act(async () => { container.querySelector<HTMLButtonElement>('button.tm-load-more')!.click(); });
    await settle();
    expect(content()).toContain(NEXT);

    requested = [];
    await reopen(MATCHES);

    expect(holdState()).toBe('off');
    expect(content()).toContain(DEFAULT);
    expect(content()).toContain(NEXT);
    expect(listRequests()).toEqual([]);
  });
});
