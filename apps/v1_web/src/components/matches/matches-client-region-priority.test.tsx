/**
 * /matches "내 지역 먼저" — 저장한 활동 지역을 목록 요청에 싣는지, 날짜 기본값과 함께 거르는지.
 * 지역 판정 자체는 lib/list-region-preference.test.ts, 순서는 API(matches.service.spec.ts)가 맡는다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toKstDateString } from '@/lib/kst-calendar';

const routerReplace = vi.hoisted(() => vi.fn());
const searchParamsMock = vi.hoisted(() => ({ value: new URLSearchParams('') }));

const hookMocks = vi.hoisted(() => ({
  useV1Matches: vi.fn(),
  useV1MasterSports: vi.fn(),
  useV1MasterRegions: vi.fn(),
  useV1AuthMe: vi.fn(),
  useV1Profile: vi.fn(),
  useV1RecentSearches: vi.fn(() => ({ data: { items: [] }, isLoading: false })),
  useV1RecordSearch: vi.fn(() => ({ mutate: vi.fn() })),
}));
vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...hookMocks,
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  ...hookMocks,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/matches',
  useSearchParams: () => searchParamsMock.value,
  useRouter: () => ({ push: vi.fn(), replace: routerReplace, back: vi.fn(), prefetch: vi.fn() }),
}));

import { MatchListPageClient } from './matches-client';

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const regions = [
  { id: 'r-seoul', name: '서울', parentId: null },
  { id: 'r-mapo', name: '마포구', parentId: 'r-seoul' },
  { id: 'r-gg', name: '경기', parentId: null },
];

/** 이 목록을 읽은 모든 조회의 필터(첫 인자). */
const listCalls = () => hookMocks.useV1Matches.mock.calls.map(([filters]) => filters as Record<string, unknown> | undefined);

describe('MatchListPageClient — 내 지역 먼저', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 앞 시험이 남긴 지역 기억이 '아직 모름' 상태를 대신 채우지 않게 한다.
    window.localStorage.clear();
    searchParamsMock.value = new URLSearchParams('');
    hookMocks.useV1Matches.mockReturnValue({
      data: { items: [], pageInfo: { hasNext: false, nextCursor: null, totalCount: 0 }, facets: { sports: [], today: 0, recruiting: 0 } },
      isPending: false, isError: false, isSuccess: true, isFetching: false, isPlaceholderData: false, dataUpdatedAt: 1,
    });
    hookMocks.useV1MasterSports.mockReturnValue({ data: [] });
    hookMocks.useV1MasterRegions.mockReturnValue({ data: regions, isPending: false });
    hookMocks.useV1AuthMe.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    hookMocks.useV1Profile.mockReturnValue({ data: { regions: [{ regionId: 'r-mapo', regionName: '서울 마포구', primary: true }] }, isPending: false, isError: false });
  });

  it('저장한 활동 지역(구/군)의 시/도를 목록 요청에 오늘 날짜와 함께 싣는다', () => {
    render(<MatchListPageClient />);

    expect(listCalls().some((filters) => filters?.regionId === 'r-seoul')).toBe(true);
    expect(listCalls().some((filters) => filters?.regionId === 'r-seoul' && filters?.date === toKstDateString(new Date()))).toBe(true);
    expect(screen.queryByText(/먼저 보여 줘요/)).toBeNull();
  });

  it('건수(facets) 조회도 목록과 같은 지역·날짜로 센다', () => {
    render(<MatchListPageClient />);

    const facetCalls = listCalls().filter((filters) => filters?.includeFacets === true);
    expect(facetCalls.length).toBeGreaterThan(0);
    expect(facetCalls.at(-1)).toMatchObject({ regionId: 'r-seoul', date: toKstDateString(new Date()) });
  });

  it('정렬을 바꿔도 내 지역을 싣는다 — 현재 정렬은 그대로 두고 묶음 안에서만 내 지역이 먼저다', () => {
    searchParamsMock.value = new URLSearchParams('sort=deadline');
    render(<MatchListPageClient />);

    expect(listCalls().some((filters) => filters?.sort === 'deadline' && filters?.regionId === 'r-seoul')).toBe(true);
  });

  it('지역을 직접 고른 목록은 고른 지역으로만 거른다', () => {
    searchParamsMock.value = new URLSearchParams('regionId=r-gg');
    render(<MatchListPageClient />);

    expect(listCalls().some((filters) => filters?.regionId === 'r-gg')).toBe(true);
    expect(listCalls().some((filters) => filters?.regionId === 'r-seoul')).toBe(false);
    expect(screen.queryByText(/먼저 보여 줘요/)).toBeNull();
  });

  it('저장한 활동 지역이 없는 로그인 사용자는 지역으로 거르지 않고 설정 안내도 없다', () => {
    hookMocks.useV1Profile.mockReturnValue({ data: { regions: [] }, isPending: false, isError: false });
    render(<MatchListPageClient />);

    expect(listCalls().some((filters) => filters?.regionId !== undefined)).toBe(false);
    expect(screen.queryByRole('link', { name: '내 지역 설정하기' })).toBeNull();
  });

  it('비로그인은 지금과 같고 안내도 없다', () => {
    hookMocks.useV1AuthMe.mockReturnValue({ data: undefined, isPending: false });
    render(<MatchListPageClient />);

    expect(listCalls().some((filters) => filters?.regionId !== undefined)).toBe(false);
    expect(screen.queryByText(/먼저 보여 줘요/)).toBeNull();
  });

  it('프로필을 아직 못 받았으면 요청에도 싣지 않고 설정도 권하지 않는다', () => {
    hookMocks.useV1Profile.mockReturnValue({ data: undefined, isPending: true, isError: false });
    render(<MatchListPageClient />);

    expect(listCalls().some((filters) => filters?.regionId !== undefined)).toBe(false);
    expect(screen.queryByText(/먼저 보여 줘요/)).toBeNull();
  });

  it('계정 확인 전에도 기억한 지역으로 첫 조회를 하고, 다른 목록 조회는 만들지 않는다', () => {
    window.localStorage.setItem('teameet.list.region', JSON.stringify({ userId: 'u1', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' }));
    hookMocks.useV1AuthMe.mockReturnValue({ data: undefined, isPending: true });
    render(<MatchListPageClient />);

    // 켜져 있는 조회 중 건수(facets)를 뺀 것이 목록 요청이다 — 서로 다른 필터가 곧 요청 수다.
    const reads = hookMocks.useV1Matches.mock.calls
      .filter(([filters, options]) => options?.enabled !== false && filters?.includeFacets !== true)
      .map(([filters]) => JSON.stringify(filters));
    expect([...new Set(reads)]).toEqual([JSON.stringify({ date: toKstDateString(new Date()), regionId: 'r-seoul' })]);
  });

  it('regionId=all&date=all 은 지역·날짜 어느 것도 거르지 않는다', () => {
    searchParamsMock.value = new URLSearchParams('regionId=all&date=all');
    render(<MatchListPageClient />);

    expect(listCalls().some((filters) => filters?.regionId !== undefined || filters?.date !== undefined)).toBe(false);
  });

  it('필터가 걸린 화면은 오늘치 서버 seed 를 날짜 없는 전체 목록 키에 넣지 않는다', () => {
    searchParamsMock.value = new URLSearchParams('sportId=s1');
    const page = { items: [], pageInfo: { hasNext: false, nextCursor: null } };
    render(<MatchListPageClient seed={{ query: '', page, sports: [], fetchedAt: Date.now() } as never} />);

    const unfiltered = hookMocks.useV1Matches.mock.calls.filter(([filters]) => filters === undefined);
    expect(unfiltered.length).toBeGreaterThan(0);
    expect(unfiltered.some(([, options]) => options?.seed !== undefined)).toBe(false);
  });

  it("'마감 가리기'를 누르면 recruitingOnly=1 주소로 바꾼다", () => {
    render(<MatchListPageClient />);

    fireEvent.click(screen.getByRole('button', { name: '마감 가리기' }));

    expect(routerReplace).toHaveBeenCalledWith(expect.stringMatching(/^\/matches\?recruitingOnly=1&date=\d{4}-\d{2}-\d{2}$/), { scroll: false });
  });
});
