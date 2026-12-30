import { useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetNavigationHistoryForTests, installNavigationHistory } from '@/lib/navigation-history';
import { clearStoredV1Session } from '@/lib/session-storage';
import { enterFrom, openColdTab } from '@/test/back-origin';
import type { V1LeagueOverallStandingsResponse, V1TournamentDetail } from '@/types/api';
import { TournamentDetailPageClient } from './[id]/tournament-detail-client';
import { TournamentsListPageClient } from './tournaments-list-client';

// jsdom에는 Next 라우터가 없으므로 이동 경계만 대체한다(이동은 실제 history 에도 반영해 앱의 화면 이동 추적이 지켜본다). 목록·카드·상세·뒤로가기와 API 훅은 실제 구현이다.
const navigation = vi.hoisted(() => ({
  path: '/tournaments',
  history: new Array<string>(),
  index: 0,
  navigate: (_path: string, _replace = false) => {},
  back: () => {},
}));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.path.split('?')[0],
  useSearchParams: () => new URLSearchParams(navigation.path.split('?')[1]),
  useRouter: () => ({
    push: (path: string) => navigation.navigate(path),
    replace: (path: string) => navigation.navigate(path, true),
    back: navigation.back,
    prefetch: vi.fn(),
  }),
}));
vi.mock('next/link', () => ({
  default: ({ href, onClick, prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => (
    <a
      {...props}
      href={href}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (!event.defaultPrevented && href) {
          event.preventDefault();
          navigation.navigate(href);
        }
      }}
    />
  ),
}));

const TOURNAMENT_ID = 'ad120000-0000-4000-8000-000000000001';
const FILTERED_LIST = '/tournaments?kind=tournament&status=in_progress';
const tournament: V1TournamentDetail = {
  id: TOURNAMENT_ID,
  sportId: 'sport-futsal',
  sport: { code: 'futsal', name: '풋살' },
  title: '(테스트) 12팀·팀당 5명 대진 직접 입력',
  status: 'in_progress',
  format: 'knockout',
  kind: 'regular_tournament',
  registrationDeadlineAt: null,
  rosterDeadlineAt: null,
  bracketPublishedAt: null,
  bracketPublishScheduledAt: null,
  scheduledAt: null,
  scheduledEndAt: null,
  venue: null,
  latitude: null,
  longitude: null,
  coverImageUrl: null,
  teamCount: 12,
  minPlayers: 5,
  maxPlayers: 5,
  genderCategory: null,
  genderMinMale: null,
  genderMaxMale: null,
  genderMinFemale: null,
  genderMaxFemale: null,
  entryFee: 0,
  entryFeeConfigured: true,
  prizePool: null,
  prizeSummary: null,
  prizeBreakdown: null,
  promoHomeEnabled: false,
  promoHomeTitle: null,
  promoHomeSubtitle: null,
  promoHomeImageUrl: null,
  promoHomeBadgeText: null,
  promoHomeDateText: null,
  promoHomeTeamsText: null,
  promoHomeLocationText: null,
  promoHomePrizeText: null,
  promoHomePriority: 0,
  promoListEnabled: false,
  promoListTitle: null,
  promoListSubtitle: null,
  promoListImageUrl: null,
  promoListBadgeText: null,
  promoListDateText: null,
  promoListTeamsText: null,
  promoListLocationText: null,
  promoListPrizeText: null,
  promoListPriority: 0,
  campaignSlug: null,
  rulesText: null,
  yellowAccumulationLimit: null,
  redCardSuspensionMatches: null,
  refundPolicyText: null,
  confirmedCount: 0,
  participantTeams: [],
  pendingPaymentCount: 0,
  groups: [],
  fixtures: [],
  leagueFixtures: [],
  announcements: [],
  sponsors: [],
  reviews: [],
  reviewsTotalCount: 0,
  awards: [],
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};
const items: V1TournamentDetail[] = [
  tournament,
  ...Array.from({ length: 5 }, (_, index) => ({ ...tournament, id: `ongoing-${index}`, title: `진행 대회 ${index + 2}` })),
  { ...tournament, id: 'open', title: '모집 대회', status: 'open' },
  { ...tournament, id: 'league', title: '정규 리그', kind: 'regular_league' },
];
const NO_MATCHES = { date: null, isToday: false, matches: [] };
/** 상태 묶음이 몇 개든 목록 전체. */
const list = () => within(screen.getByRole('region', { name: '대회 목록' }));
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: tournament.createdAt });
const server = setupServer(
  http.get('*/api/v1/master/sports', () => ok([{ id: tournament.sportId, ...tournament.sport }])),
  http.get('*/api/v1/tournaments', ({ request }) => {
    const params = new URL(request.url).searchParams;
    const kind = params.get('kind');
    const status = params.get('status') ?? (params.get('stage') === 'ongoing' ? 'in_progress' : params.get('stage') === 'completed' ? 'completed' : null);
    const filtered = items.filter((item) => (
      (!status || item.status === status)
      && (kind === 'tournament' ? item.kind === 'regular_tournament' : kind === 'league' ? item.kind === 'regular_league' : true)
    ));
    return ok({ items: filtered, pageInfo: { hasNext: false, nextCursor: null, total: filtered.length, page: 1, totalPages: 1 } });
  }),
  http.get('*/api/v1/tournaments/match-day', () => ok(NO_MATCHES)),
  http.get('*/api/v1/tournaments/:id', () => ok(tournament)),
  http.get('*/api/v1/auth/me', () => HttpResponse.json({ status: 'error', statusCode: 401, code: 'UNAUTHENTICATED', message: '로그인이 필요해요.' }, { status: 401 })),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);
let queryClient: QueryClient;
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  navigation.path = FILTERED_LIST;
  navigation.history = [];
  navigation.index = 0;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  cleanup();
  __resetNavigationHistoryForTests();
  queryClient.clear();
  server.close();
  server.resetHandlers();
  window.matchMedia = originalMatchMedia;
  vi.unstubAllEnvs();
});

function PublicRoute() {
  const [path, setPath] = useState(navigation.path);
  if (navigation.history.length === 0) navigation.history = [navigation.path];
  navigation.navigate = (next, replace = false) => {
    if (replace) {
      navigation.history[navigation.index] = next;
      window.history.replaceState({}, '', next);
    } else {
      window.history.pushState({}, '', next);
      navigation.history = [...navigation.history.slice(0, navigation.index + 1), next];
      navigation.index += 1;
    }
    navigation.path = next;
    setPath(next);
  };
  navigation.back = () => {
    const previous = navigation.history[navigation.index - 1];
    if (previous === undefined) return;
    navigation.index -= 1;
    navigation.path = previous;
    window.history.back();
    setPath(previous);
  };
  return path.split('?')[0] === '/tournaments'
    ? <TournamentsListPageClient />
    : <TournamentDetailPageClient tournamentId={TOURNAMENT_ID} />;
}
function renderRoute(origin?: string) {
  if (origin) enterFrom(origin, navigation.path);
  else {
    openColdTab(navigation.path);
    installNavigationHistory();
  }
  return render(<QueryClientProvider client={queryClient}><PublicRoute /></QueryClientProvider>);
}
async function expectFilteredList() {
  await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(6));
  expect(within(screen.getByRole('navigation', { name: '대회 유형' })).getByRole('link', { name: '대회' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: '필터 열기 — 현재 진행 중' })).toBeInTheDocument();
  expect(screen.queryByText('모집 대회')).not.toBeInTheDocument();
  expect(list().queryByRole('link', { name: /정규 리그/ })).not.toBeInTheDocument();
}

describe('MD-QA #22 — 공개 대회 상세 복귀', () => {
  it.each([
    ['새 탭에서 연', undefined],
    ['홈에서 들어온', '/home'],
  ])('%s 정규 대회·진행 중 목록에서 상세 뒤로가기를 누르면 같은 선택과 6개 결과로 돌아온다', async (_label, listOrigin) => {
    // Given: 유형·상태가 반영된 목록과 실제 API 필터 결과.
    navigation.path = FILTERED_LIST;
    const user = userEvent.setup();
    renderRoute(listOrigin);
    await expectFilteredList();
    await user.click(screen.getByRole('link', { name: (name) => name.includes(tournament.title) }));
    await screen.findByRole('heading', { level: 1, name: tournament.title });
    expect(navigation.path).toBe(`/tournaments/${TOURNAMENT_ID}`);

    // When: 상세 화면의 공통 뒤로가기 액션.
    await user.click(screen.getByRole('link', { name: '뒤로가기' }));

    // Then: URL뿐 아니라 선택 제어와 다른 종류·상태가 섞이지 않은 결과도 복원된다.
    expect(navigation.path).toBe(FILTERED_LIST);
    await expectFilteredList();
  });

  it('공유 링크로 바로 연 상세의 뒤로가기는 기본 전체 목록으로 돌아간다', async () => {
    // Given: 목록을 거치지 않고 열린 상세 URL.
    navigation.path = `/tournaments/${TOURNAMENT_ID}`;
    renderRoute();
    await screen.findByRole('heading', { level: 1, name: tournament.title });

    // When: 앱 뒤로가기.
    await userEvent.click(screen.getByRole('link', { name: '뒤로가기' }));

    // Then: 기본 전체 목록의 결과를 보여준다.
    expect(navigation.path).toBe('/tournaments');
    await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(8));
  });
});

describe('MD-QA #42 — 대회 목록 페이지 복귀', () => {
  const leagueList = '/tournaments?kind=league';
  const secondPage = `${leagueList}&page=2`;
  const leagues = Array.from({ length: 26 }, (_, index) => ({
    ...tournament,
    id: index === 24 ? TOURNAMENT_ID : `league-${index + 1}`,
    title: `정규 리그 ${index + 1}`,
    kind: 'regular_league',
  }));

  beforeEach(() => {
    window.matchMedia = (query: string) => ({
      matches: query.includes('1024px'), media: query, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    });
    server.use(
      http.get('*/api/v1/tournaments/match-day', () => ok(NO_MATCHES)),
      http.get('*/api/v1/tournaments', ({ request }) => {
        const params = new URL(request.url).searchParams;
        const page = Number(params.get('page') ?? 1);
        const limit = Number(params.get('limit') ?? 24);
        const status = params.get('status') ?? (params.get('stage') === 'ongoing' ? 'in_progress' : params.get('stage') === 'completed' ? 'completed' : null);
        const filtered = leagues.filter((item) => !status || item.status === status);
        return ok({
          items: filtered.slice((page - 1) * limit, page * limit),
          pageInfo: { page, total: filtered.length, totalPages: Math.ceil(filtered.length / limit), hasNext: page * limit < filtered.length, nextCursor: null },
        });
      }),
      http.get('*/api/v1/tournaments/:id', () => ok(leagues[24])),
      http.get('*/api/v1/tournaments/:id/standings/overall', () => ok({
        standings: [], progress: { total: 0, played: 0, remaining: 0, percent: 0 },
        magicNumber: null, recalculatedAt: null, champions: [], tieBreakGroups: [],
      } satisfies V1LeagueOverallStandingsResponse)),
    );
  });

  async function expectSecondPage() {
    await screen.findByText(/전체 26건 중 25–26/);
    expect(list().getAllByRole('listitem')).toHaveLength(2);
    expect(list().getByRole('link', { name: /정규 리그 25/ })).toBeInTheDocument();
    expect(list().queryByText('정규 리그 1', { exact: true })).not.toBeInTheDocument();
  }

  it.each(['상단 뒤로가기', '브라우저 Back'])('2페이지에서 상세를 보고 %s 하면 URL과 25–26/26 결과를 복원한다', async (backAction) => {
    // Given: 실제 page API 응답으로 26개 리그의 두 번째 페이지를 선택한다.
    navigation.path = leagueList;
    const user = userEvent.setup();
    renderRoute();
    await screen.findByText(/전체 26건 중 1–24/);
    await user.click(screen.getByRole('button', { name: '2페이지' }));
    await expectSecondPage();
    expect(navigation.path).toBe(secondPage);
    await user.click(screen.getByRole('link', { name: /정규 리그 25/ }));
    await screen.findByRole('heading', { level: 1, name: '정규 리그 25' });
    expect(navigation.path).toBe(`/tournaments/${TOURNAMENT_ID}`);

    // When: 상세의 앱 링크 또는 브라우저의 직전 history entry로 돌아간다.
    if (backAction === '상단 뒤로가기') await user.click(screen.getByRole('link', { name: '뒤로가기' }));
    else act(() => navigation.back());

    // Then: 같은 페이지의 URL과 실제 두 개 결과가 복원된다.
    expect(navigation.path).toBe(secondPage);
    await expectSecondPage();
  });

  it('page=2 URL로 직접 진입하면 두 번째 페이지를 조회한다', async () => {
    // Given: 새 목록 인스턴스에 전달된 두 번째 페이지 URL.
    navigation.path = secondPage;

    // When: 실제 API 훅을 사용하는 목록을 마운트한다.
    renderRoute();

    // Then: 첫 페이지가 아닌 25–26/26 결과를 보여준다.
    await expectSecondPage();
  });

  it.each([26, 1, 0])('범위를 벗어난 저장 URL은 실제 %i개 결과의 마지막 유효 페이지로 한 번 보정한다', async (count) => {
    // Given: 삭제 후 결과 범위를 벗어난 양수 페이지와 실제 서버의 더 작은 totalPages.
    navigation.path = `${leagueList}&page=9`;
    const requestedPages: number[] = [];
    const remaining = leagues.slice(0, count);
    const lastPage = Math.max(1, Math.ceil(count / 24));
    server.use(http.get('*/api/v1/tournaments', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const page = Number(params.get('page') ?? 1);
      if (params.has('page')) requestedPages.push(page);
      return ok({
        items: remaining.slice((page - 1) * 24, page * 24),
        pageInfo: { page, total: count, totalPages: Math.ceil(count / 24), hasNext: page * 24 < count, nextCursor: null },
      });
    }));

    // When: 실제 목록 consumer가 저장 URL의 응답을 받는다.
    renderRoute();

    // Then: 유효한 주소를 다시 조회하며, 결과가 있는데 빈 목록으로 남지 않는다.
    await waitFor(() => expect(navigation.path).toBe(lastPage === 1 ? leagueList : `${leagueList}&page=${lastPage}`));
    if (count > 0) {
      await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(count === 26 ? 2 : 1));
      expect(screen.queryByText('조건에 맞는 리그가 없어요')).not.toBeInTheDocument();
    } else {
      await screen.findByText('조건에 맞는 리그가 없어요');
    }
    expect(requestedPages).toEqual([9, lastPage]);
  });

  it('느린 페이지 이동 중 보이는 이전 카드를 열고 돌아오면 요청해 둔 첫 페이지로 돌아온다 — 카드 주소에는 아무 꼬리도 없다', async () => {
    // Given: 두 번째 페이지 카드가 남아 있는 상태로 첫 페이지 응답을 기다린다.
    navigation.path = secondPage;
    const user = userEvent.setup();
    renderRoute();
    await expectSecondPage();
    let releaseFirstPage = () => {};
    const firstPageReady = new Promise<void>((resolve) => { releaseFirstPage = resolve; });
    let waiting = false;
    server.use(http.get('*/api/v1/tournaments', async ({ request }) => {
      const params = new URL(request.url).searchParams;
      const page = Number(params.get('page') ?? 1);
      if (params.has('page') && page === 1) {
        waiting = true;
        await firstPageReady;
      }
      return ok({
        items: leagues.slice((page - 1) * 24, page * 24),
        pageInfo: { page, total: 26, totalPages: 2, hasNext: page < 2, nextCursor: null },
      });
    }));
    try {
      await user.click(screen.getByRole('button', { name: '1페이지' }));
      await waitFor(() => expect(waiting).toBe(true));
      const requestedFirstPage = navigation.path;
      expect(requestedFirstPage).not.toBe(secondPage);
      const oldCard = screen.getByRole('link', { name: /정규 리그 25/ });
      expect(oldCard).toHaveAttribute('href', `/tournaments/${TOURNAMENT_ID}`);

      // When: 로딩 동안 실제로 남아 있는 카드를 열고 상세의 뒤로가기를 누른다.
      await user.click(oldCard);
      await screen.findByRole('heading', { level: 1, name: '정규 리그 25' });
      releaseFirstPage();
      await user.click(screen.getByRole('link', { name: '뒤로가기' }));

      // Then: 카드를 누른 순간의 주소(요청한 첫 페이지)로 돌아온다.
      expect(navigation.path).toBe(requestedFirstPage);
      await screen.findByText(/전체 26건 중 1–24/);
    } finally {
      releaseFirstPage();
    }
  });

  it('범위를 보정한 페이지의 응답을 기다릴 때 이전의 빈 응답을 실제 빈 결과처럼 표시하지 않는다', async () => {
    // Given: page=9에는 결과가 없지만 실제 한 페이지에는 대회가 있다.
    navigation.path = `${leagueList}&page=9`;
    let release = () => {};
    const responseReady = new Promise<void>((resolve) => { release = resolve; });
    let waiting = false;
    server.use(http.get('*/api/v1/tournaments', async ({ request }) => {
      const params = new URL(request.url).searchParams;
      const page = Number(params.get('page') ?? 1);
      if (params.has('page') && page === 1) {
        waiting = true;
        await responseReady;
      }
      return ok({
        items: page === 1 ? leagues.slice(0, 1) : [],
        pageInfo: { page, total: 1, totalPages: 1, hasNext: false, nextCursor: null },
      });
    }));
    try {
      // When: 잘못된 범위를 보정하고 실제 첫 페이지 응답을 기다린다.
      renderRoute();
      await waitFor(() => expect(waiting).toBe(true));

      // Then: 실제 조회 완료 전에는 빈 결과 대신 기존 로딩 표면을 유지한다.
      expect(navigation.path).toBe(leagueList);
      expect(screen.queryByText('조건에 맞는 리그가 없어요')).not.toBeInTheDocument();
      expect(screen.getByLabelText('대회 목록 불러오는 중')).toBeInTheDocument();
      release();
      await screen.findByRole('link', { name: /정규 리그 1/ });
    } finally {
      release();
    }
  });

  it('이전 페이지의 placeholder totalPages로 아직 응답하지 않은 새 페이지를 보정하지 않는다', async () => {
    // Given: 기존 두 페이지의 결과를 표시한 채 확장된 목록의 9페이지로 이동한다.
    navigation.path = secondPage;
    renderRoute();
    await expectSecondPage();
    let release = () => {};
    const responseReady = new Promise<void>((resolve) => { release = resolve; });
    let waiting = false;
    server.use(http.get('*/api/v1/tournaments', async ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get('page') ?? 1);
      if (page === 9) {
        waiting = true;
        await responseReady;
      }
      return ok({
        items: [{ ...tournament, id: 'expanded-page-9', title: '확장된 목록의 9페이지 리그', kind: 'regular_league' }],
        pageInfo: { page, total: 161, totalPages: 9, hasNext: false, nextCursor: null },
      });
    }));
    try {
      // When: URL 전환의 실제 HTTP 응답은 아직 오지 않았고 직전 카드가 남아 있다.
      act(() => navigation.navigate(`${leagueList}&page=9`));
      await waitFor(() => expect(waiting).toBe(true));
      expect(screen.getByRole('link', { name: /정규 리그 25/ })).toBeInTheDocument();
      expect(navigation.path).toBe(`${leagueList}&page=9`);
      release();

      // Then: 새 응답의 유효한 9페이지를 유지한다.
      await screen.findByRole('link', { name: /확장된 목록의 9페이지 리그/ });
      expect(navigation.path).toBe(`${leagueList}&page=9`);
    } finally {
      release();
    }
  });

  it('2페이지의 필터를 여닫을 때는 페이지를 유지하고 상태를 바꾸면 첫 페이지로 돌아간다', async () => {
    // Given: 두 번째 페이지에서 연 필터 시트.
    navigation.path = secondPage;
    const user = userEvent.setup();
    renderRoute();
    await expectSecondPage();
    await user.click(screen.getByRole('link', { name: '필터 열기 — 현재 전체' }));
    await expectSecondPage();
    await user.click(screen.getByRole('link', { name: '닫기' }));
    await expectSecondPage();
    await user.click(screen.getByRole('link', { name: '필터 열기 — 현재 전체' }));

    // When: 상태 필터를 바꾼다.
    await user.click(screen.getByRole('button', { name: '진행 중' }));
    expect(new URL(navigation.path, 'https://teameet.example').searchParams.get('page')).toBe('2');
    await user.click(screen.getByRole('button', { name: '결과 보기' }));

    // Then: URL의 페이지도 지우고 바뀐 필터의 1–24 결과를 조회한다.
    const params = new URL(navigation.path, 'https://teameet.example').searchParams;
    expect(params.get('stage')).toBe('ongoing');
    expect(params.has('page')).toBe(false);
    await screen.findByText(/전체 26건 중 1–24/);
  });
});

describe('MD-QA #55 — 모바일 대회 목록 더 보기 복귀', () => {
  const mobileItems = Array.from({ length: 53 }, (_, index) => ({
    ...tournament,
    id: index === 0 ? TOURNAMENT_ID : `mobile-${index + 1}`,
    title: `모바일 대회 ${index + 1}`,
  }));

  beforeEach(() => {
    window.matchMedia = (query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    });
    navigation.path = '/tournaments?kind=tournament';
    server.use(
      http.get('*/api/v1/tournaments/match-day', () => ok(NO_MATCHES)),
      http.get('*/api/v1/tournaments', ({ request }) => {
        const params = new URL(request.url).searchParams;
        const cursor = params.get('cursor');
        const offset = cursor ? Number(cursor.split('-')[1]) : 0;
        const limit = Number(params.get('limit') ?? 24);
        const end = Math.min(offset + limit, mobileItems.length);
        return ok({
          items: mobileItems.slice(offset, end),
          pageInfo: {
            hasNext: end < mobileItems.length,
            nextCursor: end < mobileItems.length ? `offset-${end}` : null,
          },
        });
      }),
      http.get('*/api/v1/tournaments/:id', () => ok(mobileItems[0])),
    );
  });

  async function expectMobileCards(count: number) {
    await waitFor(() => {
      expect(list().getAllByRole('listitem')).toHaveLength(count);
    });
  }

  it.each(['상단 뒤로가기', '브라우저 Back'])('48개까지 더 본 뒤 상세에서 %s 하면 같은 48개 목록을 복원한다', async (backAction) => {
    // Given: 모바일 목록에서 두 번째 커서 페이지까지 실제 API 응답을 이어 붙였다.
    const user = userEvent.setup();
    renderRoute();
    await expectMobileCards(24);
    await user.click(screen.getByRole('button', { name: '더 보기' }));
    await expectMobileCards(48);
    await user.click(screen.getByRole('link', { name: /^모바일 대회 1(?!\d)/ }));
    await screen.findByRole('heading', { level: 1, name: '모바일 대회 1' });

    // When: 상세 상단 액션 또는 브라우저 history로 목록에 돌아간다.
    if (backAction === '상단 뒤로가기') await user.click(screen.getByRole('link', { name: '뒤로가기' }));
    else act(() => navigation.back());

    // Then: 첫 24개로 초기화되지 않고 다음 커서와 누적 48개를 그대로 이어서 쓸 수 있다.
    expect(navigation.path).toBe('/tournaments?kind=tournament');
    await expectMobileCards(48);
    await user.click(await screen.findByRole('button', { name: '더 보기' }));
    await expectMobileCards(53);
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });
});

describe('종료 모두 보기 — 펼쳤다 돌아오기', () => {
  it('「종료 모두 보기」는 종료만 펼치고 「전체 목록 보기」는 고른 조건을 지킨 채 돌아온다', async () => {
    window.matchMedia = originalMatchMedia;
    navigation.path = '/tournaments?kind=tournament&genderCategory=male';
    const finished = Array.from({ length: 5 }, (_, index) => ({ ...tournament, id: `done-${index}`, title: `끝난 대회 ${index + 1}`, status: 'completed' as const }));
    server.use(http.get('*/api/v1/tournaments', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const shown = params.get('stage') === 'completed' ? finished : [tournament, ...finished.slice(0, 2)];
      return ok({
        items: shown, pageInfo: { hasNext: false, nextCursor: null, total: shown.length, page: 1, totalPages: 1 },
        stageCounts: { recruiting: 0, ongoing: 1, recruit_closed: 0, preparing: 0, completed: 5 },
      });
    }));
    const user = userEvent.setup();
    renderRoute();
    await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(3));
    expect(screen.getByRole('heading', { level: 2, name: '종료 5' })).toBeInTheDocument();
    expect(screen.getByText('총 6개')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: '종료 모두 보기' }));
    await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(5));
    expect(screen.queryByRole('heading', { level: 2, name: /^진행 중/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: '전체 목록 보기' }));
    await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(3));
    expect(navigation.path).toBe('/tournaments?kind=tournament&genderCategory=male');
  });
});
