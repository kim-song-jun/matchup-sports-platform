/**
 * /tournaments 서버 렌더 계약 — 비-JS 크롤러가 받는 HTML 에 대회 목록이 있어야 하고,
 * API 가 실패하면 빈 목록을 사실처럼 그리지 말고 클라이언트 로딩 경로로 넘겨야 한다.
 * API 경계(fetch)만 바꾸고 페이지 → 클라이언트 → React Query 는 실제 코드로 렌더한다.
 */
import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1TournamentListItem } from '@/types/api';
import { parseJsonLd, stripScriptTags } from '@/test/html-sanitize';

const searchParamsState = vi.hoisted(() => ({ value: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => searchParamsState.value,
  usePathname: () => '/tournaments',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

import TournamentsPage, { generateMetadata } from './page';
import { TournamentsListPageClient } from './tournaments-list-client';

function item(id: string, title: string): V1TournamentListItem {
  return {
    id, sportId: '8c0ae163-e4d0-4037-8cf2-4e18216fe0f8', sport: { code: 'futsal', name: '풋살' }, title, status: 'open',
    format: 'knockout', kind: 'tournament', registrationDeadlineAt: null, scheduledAt: null,
    scheduledEndAt: null, venue: null, coverImageUrl: null, teamCount: 8, genderCategory: 'mixed',
    entryFee: 0, prizePool: null, prizeSummary: null, prizeBreakdown: null,
    confirmedCount: 0, pendingPaymentCount: 0, createdAt: '2026-01-01T00:00:00.000Z',
  } as unknown as V1TournamentListItem;
}

const requested: string[] = [];
const NO_MATCHES = { date: null as string | null, isToday: false, matches: [] as unknown[] };
let matchDay = NO_MATCHES;
const FUTSAL_ID = '8c0ae163-e4d0-4037-8cf2-4e18216fe0f8';

const isPromoRequest = (url: string) => new URL(url).searchParams.get('promo') === 'list';
/** 목록 조회만 — 추천 캐러셀 조회는 뺀다. */
const listRequests = () => requested.filter((url) => url.includes('/tournaments?') && !isPromoRequest(url));

function promoted(id: string, title: string): V1TournamentListItem {
  return { ...item(id, title), promoListEnabled: true, promoListPriority: 0 };
}

/** 목록과 추천 조회에 서로 다른 응답을 준다. */
function stubLists(promo: () => Response) {
  stubApi((url) => url.includes('promo=list')
    ? promo()
    : envelope({ items: [item('t-list', '목록 대회')], pageInfo: { nextCursor: null, hasNext: false } }));
}

function clientHtml(node: ReactNode): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={client}><IsRestoringProvider value>{node}</IsRestoringProvider></QueryClientProvider>,
  );
}

function requestedPath(path: string): boolean {
  return requested.some((url) => new URL(url).pathname + new URL(url).search === `/api/v1${path}`);
}

function stubApi(respond: (url: string) => Response) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.includes('/tournaments/match-day')) return envelope(matchDay);
    if (url.includes('/master/sports')) {
      const response = respond(url);
      return response.ok ? envelope([{ id: '8c0ae163-e4d0-4037-8cf2-4e18216fe0f8', name: '풋살', code: 'futsal' }]) : response;
    }
    return respond(url);
  }));
}

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ status: 'success', data }), { status: 200 });
}

// 실제 앱은 PersistedQueryProvider 라 서버·첫 렌더에서 isRestoring=true 다(fetchStatus 'idle',
// isLoading=false). 그 상태를 재현하지 않으면 로딩/빈 상태 단언이 실서버와 다르게 통과한다.
async function serverHtml(query = ''): Promise<string> {
  searchParamsState.value = new URLSearchParams(query);
  const page = await TournamentsPage({ searchParams: Promise.resolve(Object.fromEntries(searchParamsState.value)) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={client}><IsRestoringProvider value>{node}</IsRestoringProvider></QueryClientProvider>
  );
  return renderToString(wrap(page));
}

/** JSON-LD 는 따로 본다 — 목록 본문 검사가 스크립트 안의 이름으로 통과하면 안 된다. */
const markup = stripScriptTags;

function itemListNames(html: string): string[] {
  const data = parseJsonLd<{ itemListElement: Array<{ name: string }> }>(html);
  return data?.itemListElement.map((entry) => entry.name) ?? [];
}

function expectFirstCardLink(html: string, detailPath: string) {
  const document = new DOMParser().parseFromString(markup(html), 'text/html');
  const href = document.querySelector('#tournament-list [role="listitem"] a')?.getAttribute('href');
  expect(href).toBeTruthy();
  const detailUrl = new URL(href!, 'https://teameet.test');
  expect(detailUrl.origin).toBe('https://teameet.test');
  expect(detailUrl.pathname).toBe(detailPath);
  expect(detailUrl.hash).toBe('');
  expect([...detailUrl.searchParams.entries()]).toEqual([]);
}

describe('/tournaments 서버 렌더', () => {
  beforeEach(() => {
    requested.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('첫 페이지 seed 의 대회 제목이 서버 HTML 과 ItemList 에 같은 순서로 들어간다', async () => {
    stubApi(() => envelope({ items: [item('t-1', '서울 풋살 오픈'), item('t-2', '부산 농구 챌린지')], pageInfo: { nextCursor: null, hasNext: false } }));

    const html = await serverHtml();

    expect(markup(html)).toContain('서울 풋살 오픈');
    expect(markup(html)).toContain('부산 농구 챌린지');
    expectFirstCardLink(html, '/tournaments/t-1');
    // 같은 대회 상세가 꼬리만 다른 주소로 갈라지지 않는다 — 어떤 링크에도 돌아올 곳(`from`)이 붙지 않는다.
    expect([...new DOMParser().parseFromString(markup(html), 'text/html').querySelectorAll('a[href]')].filter((a) => /[?&]from=/.test(a.getAttribute('href') ?? ''))).toEqual([]);
    expect(itemListNames(html)).toEqual(['서울 풋살 오픈', '부산 농구 챌린지']);
    expect(html).not.toContain('대회 목록 불러오는 중');
    // 홍보를 켠 대회가 없으면 캐러셀 자리를 처음부터 만들지 않는다 — 스켈레톤이 접히면 목록이 밀려 올라간다.
    expect(html).not.toContain('tm-tournament-promo-carousel');
  });

  it('kind=league 는 리그 목록을 seed 한다 — 전체 목록을 리그 화면에 그리지 않는다', async () => {
    stubApi(() => envelope({ items: [item('l-1', '서울 나이트 리그')], pageInfo: { nextCursor: null, hasNext: false } }));

    const html = await serverHtml('kind=league');

    expect(requested.some((url) => url.includes('/tournaments?') && url.includes('kind=league'))).toBe(true);
    expect(markup(html)).toContain('서울 나이트 리그');
    expectFirstCardLink(html, '/tournaments/l-1');
    const metadata = await generateMetadata({ searchParams: Promise.resolve({ kind: 'league' }) });
    const body = new DOMParser().parseFromString(markup(html), 'text/html');
    const ld = parseJsonLd<{ name: string; url: string }>(html);
    expect(body.querySelector('h1')?.textContent).toBe(metadata.title);
    expect(ld?.name).toBe(metadata.title);
    expect(ld?.url).toBe(`https://teameet.co.kr${metadata.alternates?.canonical}`);
  });

  it('필터가 열린 주소에서도 실제 목록과 필터 적용 폼을 함께 렌더한다', async () => {
    stubApi(() => envelope({ items: [item('t-filter-open', '필터 시트 연결 대회')], pageInfo: { nextCursor: null, hasNext: false } }));
    const html = await serverHtml('kind=tournament&filter=1');
    expect(markup(html)).toContain('필터 시트 연결 대회');
    expect(markup(html)).toContain('대회·리그 필터');
    expect(markup(html)).toContain('>적용</button>');
  });

  it('API 가 실패하면 빈 상태 대신 로딩 스켈레톤으로 넘기고 ItemList 를 내지 않는다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubApi(() => new Response('upstream down', { status: 503 }));

    const html = await serverHtml();

    expect(html).toContain('대회 목록 불러오는 중');
    expect(html).not.toContain('모집 중인 대회가 없어요');
    expect(html).not.toContain('application/ld+json');
  });

  it('유효한 현재 필터와 같은 첫 페이지 seed를 서버 HTML에 렌더하고 filtered ItemList는 생략한다', async () => {
    stubApi((url) => {
      if (url.includes('/master/sports')) return envelope([{ id: '8c0ae163-e4d0-4037-8cf2-4e18216fe0f8', name: '풋살', code: 'futsal' }]);
      return envelope({ items: [item('t-filtered', '풋살 필터 대회')], pageInfo: { nextCursor: null, hasNext: false } });
    });

    const html = await serverHtml('kind=tournament&status=in_progress&sportId=8c0ae163-e4d0-4037-8cf2-4e18216fe0f8&genderCategory=mixed');

    expect(requestedPath('/tournaments?kind=tournament&limit=24&stage=ongoing&sportId=8c0ae163-e4d0-4037-8cf2-4e18216fe0f8&genderCategory=mixed&withTotal=true')).toBe(true);
    expect(markup(html)).toContain('풋살 필터 대회');
    expect(itemListNames(html)).toEqual([]);
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toContain('대회 목록 불러오는 중');
  });

  it('무시되는 비어 있지 않은 필터도 base 목록을 seed 하되 ItemList는 생략한다', async () => {
    stubApi((url) => {
      if (url.includes('/master/sports')) return envelope([{ id: '8c0ae163-e4d0-4037-8cf2-4e18216fe0f8', name: '풋살', code: 'futsal' }]);
      return envelope({ items: [item('t-normalized', '정규화된 전체 목록 대회')], pageInfo: { nextCursor: null, hasNext: false } });
    });

    const html = await serverHtml('kind=unknown&status=open&genderCategory=unknown&sportId=unknown-sport');

    expect(requestedPath('/tournaments?kind=all&limit=24&stage=recruiting&withTotal=true')).toBe(true);
    expect(listRequests().some((url) => url.includes('status=open') || url.includes('genderCategory=unknown'))).toBe(false);
    expect(requested.some((url) => url.includes('sportId=unknown-sport'))).toBe(false);
    expect(markup(html)).toContain('정규화된 전체 목록 대회');
    expect(itemListNames(html)).toEqual([]);
    expect(html).not.toContain('application/ld+json');
  });

  it('마스터 종목이 도착하지 않으면 종목 필터가 유효하지 않다고 간주해 무필터 seed를 내지 않는다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubApi((url) => {
      if (url.includes('/master/sports')) return new Response('unavailable', { status: 503 });
      return envelope({ items: [item('t-unfiltered', '필터와 무관한 전체 대회')], pageInfo: { nextCursor: null, hasNext: false } });
    });

    const html = await serverHtml('sportId=8c0ae163-e4d0-4037-8cf2-4e18216fe0f8');

    expect(listRequests()).toEqual([]);
    expect(markup(html)).not.toContain('필터와 무관한 전체 대회');
    expect(itemListNames(html)).toEqual([]);
  });

  it('kind별로 유효하지 않은 상태 값은 API에 보내지 않는다', async () => {
    stubApi(() => envelope({ items: [item('t-kind-invalid', '정규 대회 전체')], pageInfo: { nextCursor: null, hasNext: false } }));

    await serverHtml('kind=tournament&status=draft');

    expect(requestedPath('/tournaments?kind=tournament&limit=24&completedPreview=true&withTotal=true')).toBe(true);
    expect(requested.some((url) => url.includes('status=draft'))).toBe(false);
  });

  it.each(['page=2', 'kind=league&page=3'])('첫 페이지가 아닌 %s의 서버 HTML은 첫 페이지 ItemList를 내지 않는다', async (query) => {
    // Given: API가 첫 페이지 대회를 반환할 수 있는 페이지 2 이상의 URL.
    stubApi(() => envelope({ items: [item('first-page', '첫 페이지에만 있는 대회')], pageInfo: { page: 1, totalPages: 3, hasNext: true, nextCursor: null } }));

    // When: 실제 서버 페이지와 목록 consumer를 HTML로 렌더한다.
    const html = await serverHtml(query);

    // Then: 다른 페이지 데이터를 사실처럼 구조화하지 않고 실제 페이지 조회를 기다린다.
    expect(listRequests()).toEqual([]);
    expect(itemListNames(html)).toEqual([]);
    expect(markup(html)).not.toContain('첫 페이지에만 있는 대회');
    expect(html).toContain('대회 목록 불러오는 중');
  });

  it.each(['1', '0', '-2', '2.5', 'text', 'Infinity', '1e2', '9007199254740992'])('page=%s는 클라이언트와 같은 안전한 첫 페이지 seed를 유지한다', async (page) => {
    // Given: 첫 페이지 또는 클라이언트가 첫 페이지로 해석하는 잘못된 page.
    stubApi(() => envelope({ items: [item('first-page', '정상 첫 페이지 대회')], pageInfo: { page: 1, totalPages: 3, hasNext: true, nextCursor: null } }));

    // When: 같은 URL의 실제 서버 페이지를 렌더한다.
    const html = await serverHtml(`kind=league&page=${page}`);

    // Then: 첫 페이지 본문과 ItemList가 일치하고 복귀 주소에 잘못된 page가 없다.
    expect(markup(html)).toContain('정상 첫 페이지 대회');
    expect(itemListNames(html)).toEqual(['정상 첫 페이지 대회']);
    expectFirstCardLink(html, '/tournaments/first-page');
  });
});

describe('/tournaments 추천 캐러셀 seed', () => {
  beforeEach(() => {
    requested.length = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['', 'all'], ['kind=league', 'league'], ['page=2', 'all'],
    // 배너는 종류 탭만 따르고 종목 필터에는 반응하지 않는다.
    [`sportId=${FUTSAL_ID}`, 'all'],
  ])('홍보 대회가 있으면 "%s" 의 첫 HTML 에 캐러셀이 바로 들어간다', async (query, kind) => {
    stubLists(() => envelope({ items: [promoted('p-1', '홍보 대회')], pageInfo: { nextCursor: null, hasNext: false } }));

    const html = await serverHtml(query);

    expect(requestedPath(`/tournaments?status=open&promo=list&kind=${kind}&limit=50`)).toBe(true);
    expect(markup(html)).toContain('홍보 대회 자세히 보기');
    expect(html).not.toContain('추천 대회 불러오는 중');
  });

  it('오늘 경기도 첫 HTML 에 들어가고, 경기가 없으면 칸이 없다', async () => {
    stubLists(() => envelope({ items: [], pageInfo: { nextCursor: null, hasNext: false } }));
    expect(markup(await serverHtml('kind=league'))).not.toContain('모두 보기');
    matchDay = { date: '2026-12-29', isToday: true, matches: [{
      id: 'm-1', competition: { id: 'l-1', title: '화요 리그', kind: 'league' }, startAt: '2026-12-29T11:00:00.000Z', state: 'scheduled',
      home: { name: '한강 FC', logoUrl: null }, away: { name: '마포 FC', logoUrl: null }, score: null, placeName: null,
    }] };
    try {
      const html = markup(await serverHtml('kind=league'));
      expect(requestedPath('/tournaments/match-day?kind=league')).toBe(true);
      expect(html).toContain('한강 FC');
      expect(html).toContain('오늘 경기');
    } finally {
      matchDay = NO_MATCHES;
    }
  });

  it.each([
    ['조회 실패', () => new Response('upstream down', { status: 503 })],
    ['첫 페이지로 끝나지 않음', () => envelope({ items: [promoted('p-part', '일부 홍보 대회')], pageInfo: { nextCursor: 'next', hasNext: true } })],
  ])('추천 %s 이면 목록은 그대로 그리고 접힐 자리를 잡지 않는다', async (_name, promo) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubLists(promo);

    const html = await serverHtml();

    expect(markup(html)).toContain('목록 대회');
    expect(html).not.toContain('tm-tournament-promo-carousel');
  });

  it('seed 의 종류가 지금 탭과 다르면 그 항목을 쓰지 않고 기존 로딩 경로를 탄다', () => {
    searchParamsState.value = new URLSearchParams();

    const html = clientHtml(
      <TournamentsListPageClient promoSeed={{
        query: '/tournaments?status=open&promo=list&kind=league&limit=50',
        items: [promoted('p-other', '다른 종류 홍보 대회')],
      }} />,
    );

    expect(html).not.toContain('다른 종류 홍보 대회');
    expect(html).toContain('추천 대회 불러오는 중');
  });
});

describe('/tournaments 추천 캐러셀 — 브라우저 조회 실패', () => {
  const promoQuery = '/tournaments?status=open&promo=list&kind=all&limit=50';
  let promoResponse: () => Promise<Response>;

  beforeEach(() => {
    searchParamsState.value = new URLSearchParams();
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    promoResponse = async () => new Response(
      JSON.stringify({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '잠시 후 다시 시도해 주세요.' }),
      { status: 500 },
    );
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input).includes('promo=list')
      ? promoResponse()
      : envelope(String(input).includes('/match-day') ? NO_MATCHES : String(input).includes('/master/sports') ? [] : { items: [], pageInfo: { nextCursor: null, hasNext: false } })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function renderClient(items?: V1TournamentListItem[]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TournamentsListPageClient promoSeed={{ query: promoQuery, items }} />
      </QueryClientProvider>,
    );
    return client;
  }

  const skeleton = () => screen.queryByLabelText('추천 대회 불러오는 중');

  it('서버·브라우저가 모두 실패한 뒤 「다시 불러오기」를 누르면 스켈레톤을 보여 준다', async () => {
    renderClient();
    expect(skeleton()).not.toBeInTheDocument();
    const retry = await screen.findByRole('button', { name: '다시 불러오기' });
    promoResponse = () => new Promise<Response>(() => {});

    fireEvent.click(retry);

    await waitFor(() => expect(skeleton()).toBeInTheDocument());
  });

  it('재조회가 실패해도 서버가 그린 캐러셀은 남는다', async () => {
    const client = renderClient([promoted('p-kept', '남는 홍보 대회')]);

    await waitFor(() => expect(client.getQueryCache().getAll().some(
      (query) => query.queryKey.includes('all') && query.state.status === 'error',
    )).toBe(true));

    expect(screen.getByRole('link', { name: '남는 홍보 대회 자세히 보기' })).toBeInTheDocument();
    expect(screen.queryByText('추천 대회를 불러오지 못했어요.')).not.toBeInTheDocument();
  });
});

describe('/tournaments 메타데이터', () => {
  it('kind=league는 실제 리그 목록과 일치하는 제목·설명·대표 주소를 쓴다', async () => {
    const league = await generateMetadata({ searchParams: Promise.resolve({ kind: 'league' }) });
    const all = await generateMetadata({ searchParams: Promise.resolve({}) });

    expect(league.title).toContain('풋살');
    expect(league.title).toContain('정규 리그');
    expect(all.title).toContain('대회·리그');
    expect(league.description).not.toBe(all.description);
    expect(league.alternates?.canonical).toBe('/tournaments?kind=league');
    expect(all.alternates?.canonical).toBe('/tournaments');
  });
});
