import { render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1TournamentListItem } from '@/types/api';
import { TournamentsListPageClient as TournamentsPage } from './tournaments-list-client';

// 목록은 상세 복귀 복원에 QueryClient 를 쓴다(useCursorPagination) — API 훅을 mock 해도 provider 는 필요하다.
function render(ui: ReactElement) {
  const client = new QueryClient();
  return rtlRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

// 목록은 30초마다 배경에서 다시 받는다. 그때는 보이는 카드가 맞는 카드라 흐리게 하거나 번호를 잠그면 안 되고,
// 페이지 번호를 눌러 직전 페이지가 대신 서 있을 때만 그래야 한다.
function buildItem(overrides: Partial<V1TournamentListItem> = {}): V1TournamentListItem {
  return {
    id: 'tournament-1',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '2026 서울 풋살 오픈',
    status: 'open',
    format: 'knockout',
    registrationDeadlineAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    coverImageUrl: null,
    teamCount: 16,
    genderCategory: 'mixed',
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
    confirmedCount: 0,
    pendingPaymentCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as V1TournamentListItem;
}

const state = { search: '', desktop: true, isFetching: false, isPlaceholderData: false, shownPage: 1 as number | undefined };

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => '/tournaments',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1AllTournaments: () => ({ data: [], isPending: false, isError: false, refetch: vi.fn() }),
  useV1MasterSports: () => ({ data: [] }),
  useV1MasterRegions: () => ({ data: [], isPending: false }),
  useV1Profile: () => ({ data: undefined, isPending: false, isError: false }),
}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: () => ({ data: undefined, isPending: false }),
}));
vi.mock('@/hooks/use-competition-discovery', () => ({
  useCompetitionDiscovery: () => ({
    data: {
      items: [buildItem()],
      pageInfo: { hasNext: true, totalPages: 3, total: 60, page: state.shownPage, nextCursor: 'next' },
    },
    isPending: false,
    isError: false,
    error: null,
    isFetching: state.isFetching,
    isPlaceholderData: state.isPlaceholderData,
    refetch: vi.fn(),
  }),
}));
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: () => state.desktop, DESKTOP_LIST_MEDIA_QUERY: '' }));
vi.mock('@/hooks/use-infinite-scroll', () => ({ useInfiniteScroll: () => ({ current: null }) }));

const grid = () => screen.getByRole('list', { name: '신청 접수 중 대회 목록' }).closest('section')!.parentElement;
const nextPage = () => screen.getByRole('button', { name: '다음 페이지' });

describe('/tournaments 목록 — 흐리게 하고 번호를 잠그는 때', () => {
  beforeEach(() => {
    Object.assign(state, { search: '', desktop: true, isFetching: false, isPlaceholderData: false, shownPage: 1 });
  });

  it('배경에서 다시 받는 동안에는 카드와 페이지 번호가 그대로다', () => {
    state.isFetching = true;
    render(<TournamentsPage />);

    expect(grid()).not.toHaveAttribute('aria-busy');
    expect(nextPage()).not.toHaveAttribute('aria-disabled');
  });

  it('고른 페이지를 받는 동안에는 직전 카드를 흐리게 하고 번호를 잠근다', () => {
    Object.assign(state, { search: 'page=2', isFetching: true, isPlaceholderData: true });
    render(<TournamentsPage />);

    expect(grid()).toHaveAttribute('aria-busy', 'true');
    expect(nextPage()).toHaveAttribute('aria-disabled', 'true');
  });

  it('서버가 준 첫 페이지를 확인하는 동안에는 흐리게 하지 않는다', () => {
    Object.assign(state, { isFetching: true, isPlaceholderData: true, shownPage: undefined });
    render(<TournamentsPage />);

    expect(grid()).not.toHaveAttribute('aria-busy');
  });

  it('폰에서 다음 카드를 이어 받는 동안에는 이미 보이는 카드를 흐리게 하지 않는다', () => {
    // 폰은 주소의 페이지 번호를 쓰지 않고, 커서 응답에는 페이지 번호가 없다.
    Object.assign(state, { desktop: false, search: 'page=3', isFetching: true, isPlaceholderData: true, shownPage: undefined });
    render(<TournamentsPage />);

    expect(grid()).not.toHaveAttribute('aria-busy');
  });
});
