/** /teams '팀원 모집 중' 가로 줄과 목록 카드 '모집 중' 배지(2026-12-07 시안 C안). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const searchParamsMock = vi.hoisted(() => ({ value: new URLSearchParams('') }));

const hookMocks = vi.hoisted(() => ({
  useV1TeamPages: vi.fn(),
  useV1MasterSports: vi.fn(),
  useV1MasterRegions: vi.fn(),
  useV1AuthMe: vi.fn(),
  useV1Profile: vi.fn(),
  useV1MyTeams: vi.fn(() => ({ data: [] })),
  useV1RecruitingTeams: vi.fn(),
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
  usePathname: () => '/teams',
  useSearchParams: () => searchParamsMock.value,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import { TeamListPageClient } from './teams-client';

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const FUTSAL = { id: 'sport-futsal', name: '풋살', levels: [], positionOptions: [{ code: 'ala', label: '아라', goalkeeper: false }, { code: 'pivo', label: '피보', goalkeeper: false }] };
const SEOUL = { id: 'region-seoul', name: '서울', parentId: null };
const GANGSEO = { id: 'region-gangseo', name: '강서구', parentId: 'region-seoul' };
const recruitment = { positions: ['ala', 'pivo'], ageGroups: [], message: '평일 저녁에 같이 뛸 아라 구해요', startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z' };
const listTeam = (id: string, name: string, withRecruitment: boolean) => ({
  id, teamId: id, name, sportName: '풋살', sport: { sportId: FUTSAL.id, name: '풋살' }, regionName: '서울 강서구',
  memberCount: 8, memberGoalCount: 20, trustState: 'none', joinPolicy: 'approval_required', recruitment: withRecruitment ? recruitment : null,
});

describe('TeamListPageClient — 팀원 모집 중', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsMock.value = new URLSearchParams('');
    hookMocks.useV1TeamPages.mockReturnValue({
      data: { pages: [{ items: [listTeam('t1', '종점FS', true), listTeam('t2', '잡초fs', false)], nextCursor: null, pageInfo: { nextCursor: null, hasNext: false, totalCount: 2 } }] },
      isPending: false, isError: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(),
    });
    hookMocks.useV1MasterSports.mockReturnValue({ data: [FUTSAL] });
    hookMocks.useV1MasterRegions.mockReturnValue({ data: [SEOUL, GANGSEO], isPending: false });
    hookMocks.useV1AuthMe.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    hookMocks.useV1Profile.mockReturnValue({
      data: { regions: [{ regionId: GANGSEO.id, primary: true }], sports: [{ sportId: FUTSAL.id, sportName: '풋살', levelId: null, levelName: null, primary: true, preferredPosition: 'ala' }] },
      isPending: false, isError: false,
    });
    hookMocks.useV1RecruitingTeams.mockReturnValue({
      data: { pages: [{ items: [{ ...listTeam('t1', '종점FS', true), recruitment: { ...recruitment, myPositionMatch: true } }], pageInfo: { nextCursor: null, hasNext: false, totalCount: 12 } }] },
    });
  });

  it('추천·내 지역을 기준으로 읽어 가로 줄을 그리고, 전체 보기는 같은 화면의 모집 중 보기다', () => {
    render(<TeamListPageClient />);
    expect(hookMocks.useV1RecruitingTeams).toHaveBeenLastCalledWith(
      { sportId: undefined, sort: 'my_position', preferPositions: 'ala', preferSportIds: 'sport-futsal', preferAgeGroup: undefined, preferRegionId: SEOUL.id, limit: 10 },
      { enabled: true },
    );
    const strip = screen.getByRole('region', { name: '팀원 모집 중 12' });
    expect(within(strip).getByText('추천 팀부터 보여 줘요')).toBeInTheDocument();
    expect(within(strip).getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', '/teams?recruiting=1');
    expect(within(strip).getByRole('link', { name: /종점FS/ })).toHaveTextContent('아라·피보');
  });

  it('종목 칩을 고르면 전체 보기도 그 종목을 싣는다', () => {
    searchParamsMock.value = new URLSearchParams(`sportId=${FUTSAL.id}`);
    render(<TeamListPageClient />);
    expect(hookMocks.useV1RecruitingTeams.mock.lastCall?.[0]).toMatchObject({ sportId: FUTSAL.id });
    expect(screen.getByRole('link', { name: '전체 보기' })).toHaveAttribute('href', `/teams?sportId=${FUTSAL.id}&recruiting=1`);
  });

  it('필터·검색 중이면 가로 줄을 걷고 읽지도 않는다', () => {
    searchParamsMock.value = new URLSearchParams(`regionId=${SEOUL.id}`);
    render(<TeamListPageClient />);
    expect(hookMocks.useV1RecruitingTeams.mock.lastCall?.[1]).toEqual({ enabled: false });
    expect(screen.queryByRole('region', { name: /팀원 모집 중/ })).not.toBeInTheDocument();
  });

  it('모집 중인 팀이 없으면 가로 줄을 그리지 않는다', () => {
    hookMocks.useV1RecruitingTeams.mockReturnValue({ data: { pages: [{ items: [], pageInfo: { nextCursor: null, hasNext: false, totalCount: 0 } }] } });
    render(<TeamListPageClient />);
    expect(screen.queryByRole('region', { name: /팀원 모집 중/ })).not.toBeInTheDocument();
  });

  // 모집 줄은 인증·내 지역을 기다렸다 도착하는데, 서버가 그려 둔 목록 위로 끼어들면 목록 전체가 밀려 내려간다(alpha /teams CLS 0.16).
  describe('답이 오기 전의 자리', () => {
    const stripSlot = (container: HTMLElement) => container.querySelector('.tm-recruit-strip');
    const listOf = (container: HTMLElement) => container.querySelector('.tm-team-card-stack');

    it('모집 줄 자리에 스켈레톤을 두고, 목록은 그 아래에 그린다', () => {
      hookMocks.useV1RecruitingTeams.mockReturnValue({ data: undefined, isPending: true });
      const { container } = render(<TeamListPageClient />);

      expect(screen.queryByRole('region', { name: /팀원 모집 중/ })).not.toBeInTheDocument();
      const slot = stripSlot(container)!;
      expect(slot).toHaveAttribute('aria-hidden', 'true');
      expect(slot.querySelector('.tm-recruit-strip-head')).not.toBeNull();
      expect(slot.querySelectorAll('.tm-recruit-strip-row > .tm-recruit-tile-skeleton')).toHaveLength(2);
      expect(slot.compareDocumentPosition(listOf(container)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('답이 오면 스켈레톤이 같은 자리의 실제 줄로 바뀐다', () => {
      hookMocks.useV1RecruitingTeams.mockReturnValue({ data: undefined, isPending: true });
      const queryClient = new QueryClient();
      const tree = () => <QueryClientProvider client={queryClient}><TeamListPageClient /></QueryClientProvider>;
      const { container, rerender } = rtlRender(tree());
      const before = stripSlot(container)!.previousElementSibling;

      hookMocks.useV1RecruitingTeams.mockReturnValue({
        data: { pages: [{ items: [{ ...listTeam('t1', '종점FS', true), recruitment }], pageInfo: { nextCursor: null, hasNext: false, totalCount: 1 } }] },
        isPending: false,
      });
      rerender(tree());

      expect(container.querySelector('.tm-recruit-tile-skeleton')).toBeNull();
      expect(screen.getByRole('region', { name: '팀원 모집 중 1' })).toBe(stripSlot(container));
      expect(stripSlot(container)!.previousElementSibling).toBe(before);
    });

    it('모집 중인 팀이 없다는 답이 오면 자리를 걷는다', () => {
      hookMocks.useV1RecruitingTeams.mockReturnValue({
        data: { pages: [{ items: [], pageInfo: { nextCursor: null, hasNext: false, totalCount: 0 } }] },
        isPending: false,
      });
      const { container } = render(<TeamListPageClient />);

      expect(stripSlot(container)).toBeNull();
    });

    // 「추천 팀부터」 줄이 있는지는 모집 답이 와야 알 수 있다. 프로필이 온 때 자리를 늘렸다가 답이 오며 줄이면 아래 목록이 두 번 흔들린다.
    it('추천 안내 줄 자리는 잡지 않는다 — 프로필이 오기 전후와 손님 모두 같은 칸이다', () => {
      hookMocks.useV1RecruitingTeams.mockReturnValue({ data: undefined, isPending: true });
      const queryClient = new QueryClient();
      const tree = () => <QueryClientProvider client={queryClient}><TeamListPageClient /></QueryClientProvider>;

      hookMocks.useV1Profile.mockReturnValue({ data: undefined, isPending: true, isError: false });
      const { container, rerender } = rtlRender(tree());
      const whileProfilePending = stripSlot(container)!.outerHTML;

      hookMocks.useV1Profile.mockReturnValue({
        data: { regions: [{ regionId: GANGSEO.id, primary: true }], sports: [{ sportId: FUTSAL.id, sportName: '풋살', levelId: null, levelName: null, primary: true, preferredPosition: 'ala' }] },
        isPending: false, isError: false,
      });
      rerender(tree());

      expect(stripSlot(container)!.querySelector('.tm-recruit-strip-sub')).toBeNull();
      expect(stripSlot(container)!.outerHTML).toBe(whileProfilePending);

      hookMocks.useV1AuthMe.mockReturnValue({ data: { user: null }, isPending: false });
      rerender(tree());
      expect(stripSlot(container)!.outerHTML).toBe(whileProfilePending);
    });

    it('줄을 싣지 않는 목록(필터 중)에는 자리도 잡지 않는다', () => {
      searchParamsMock.value = new URLSearchParams(`regionId=${SEOUL.id}`);
      hookMocks.useV1RecruitingTeams.mockReturnValue({ data: undefined, isPending: true });
      const { container } = render(<TeamListPageClient />);

      expect(stripSlot(container)).toBeNull();
    });
  });

  // 비어 있던 종목은 다음 방문에 자리를 잡지 않는다 — 줄이 없는데 자리를 잡으면 답이 올 때마다 목록이 한 번 올라온다.
  describe('줄이 비어 있었는지 기억', () => {
    const attribute = () => document.documentElement.getAttribute('data-teams-recruit-strip');
    const memory = () => JSON.parse(window.localStorage.getItem('teameet.teams.recruit-strip') ?? 'null');
    const answered = (items: unknown[]) => ({
      data: { pages: [{ items, pageInfo: { nextCursor: null, hasNext: false, totalCount: items.length } }] },
      isPending: false, isSuccess: true, isPlaceholderData: false,
    });

    beforeEach(() => {
      window.localStorage.clear();
      document.documentElement.removeAttribute('data-teams-recruit-strip');
    });

    it('줄이 있다는 답이 오면 그 종목을 있음으로, 없다는 답이 오면 없음으로 남긴다', () => {
      hookMocks.useV1RecruitingTeams.mockReturnValue(answered([{ ...listTeam('t1', '종점FS', true), recruitment }]));
      const first = render(<TeamListPageClient />);
      expect(memory()).toEqual({ all: true });
      expect(attribute()).toBe('1');
      first.unmount();

      hookMocks.useV1RecruitingTeams.mockReturnValue(answered([]));
      render(<TeamListPageClient />);
      expect(memory()).toEqual({ all: false });
      expect(attribute()).toBe('0');
    });

    it('이전 종목의 답을 들고 있는 동안(placeholder)과 답이 없는 동안에는 남기지 않는다', () => {
      hookMocks.useV1RecruitingTeams.mockReturnValue({ ...answered([]), isPlaceholderData: true });
      const placeholder = render(<TeamListPageClient />);
      expect(memory()).toBeNull();
      placeholder.unmount();

      hookMocks.useV1RecruitingTeams.mockReturnValue({ data: undefined, isPending: true, isSuccess: false });
      render(<TeamListPageClient />);
      expect(memory()).toBeNull();
    });

    it('종목 칩을 고르면 그 종목의 기억에 맞춰 속성을 다시 정한다', () => {
      window.localStorage.setItem('teameet.teams.recruit-strip', JSON.stringify({ [FUTSAL.id]: false, all: true }));
      hookMocks.useV1RecruitingTeams.mockReturnValue({ data: undefined, isPending: true });

      searchParamsMock.value = new URLSearchParams(`sportId=${FUTSAL.id}`);
      const { unmount } = render(<TeamListPageClient />);
      expect(attribute()).toBe('0');
      unmount();

      searchParamsMock.value = new URLSearchParams('');
      render(<TeamListPageClient />);
      expect(attribute()).toBe('1');
    });
  });

  it('목록 카드는 모집 중인 팀에만 모집 중 배지를 단다', () => {
    hookMocks.useV1RecruitingTeams.mockReturnValue({ data: undefined });
    render(<TeamListPageClient />);
    // 상태 칩은 이름 옆이 아니라 카드 오른쪽 위 모서리 칩이다.
    expect(within(screen.getByRole('link', { name: /종점FS/ })).getByText('모집 중')).toHaveClass('tm-team-card-corner-badge', 'tm-team-card-corner-badge-recruiting');
    expect(within(screen.getByRole('link', { name: /잡초fs/ })).queryByText('모집 중')).not.toBeInTheDocument();
  });

  describe("'모집 중' 보기", () => {
    it('팀 목록 자리에 전체 폭 타일과 접기를 두고, 팀 목록 필터를 함께 보낸다', () => {
      searchParamsMock.value = new URLSearchParams(`recruiting=1&regionId=${SEOUL.id}&genderRule=남&sort=ending_soon&q=종점`);
      render(<TeamListPageClient />);

      expect(hookMocks.useV1RecruitingTeams.mock.lastCall?.[0]).toMatchObject({
        regionId: SEOUL.id, genderRule: '남', query: '종점', sort: 'ending_soon', limit: 20,
      });
      expect(hookMocks.useV1RecruitingTeams.mock.lastCall?.[1]).toEqual({ enabled: true });
      const list = screen.getByRole('region', { name: '모집 중인 팀 12' });
      expect(within(list).getByRole('link', { name: '접기' })).toHaveAttribute('href', `/teams?regionId=${SEOUL.id}&genderRule=%EB%82%A8&q=%EC%A2%85%EC%A0%90`);
      expect(within(list).getByRole('link', { name: /종점FS/ })).toHaveClass('tm-recruit-tile');
      expect(screen.queryByRole('region', { name: /팀원 모집 중/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /잡초fs/ })).not.toBeInTheDocument();
    });

    it('필터 시트의 모집 중은 전체 보기와 같은 상태이고, 종목을 고르면 포지션·마감도 고른다', () => {
      searchParamsMock.value = new URLSearchParams(`recruiting=1&sportId=${FUTSAL.id}&positions=ala&filter=1`);
      render(<TeamListPageClient />);

      const sheet = screen.getByRole('dialog', { name: '팀 필터' });
      expect(within(sheet).getByRole('link', { name: '모집 중' })).toHaveAttribute('aria-current', 'page');
      expect(within(sheet).getByRole('link', { name: '아라' })).toHaveAttribute('aria-current', 'page');
      expect(within(sheet).getByRole('link', { name: '7일 안에 마감' })).toBeInTheDocument();
      expect(within(sheet).getByRole('link', { name: '추천 먼저' })).toBeInTheDocument();
      expect(within(sheet).queryByRole('link', { name: '활동 많은순' })).not.toBeInTheDocument();
    });

    it('꺼져 있으면 시트에 모집 전용 조건이 없다', () => {
      searchParamsMock.value = new URLSearchParams('filter=1');
      render(<TeamListPageClient />);

      const sheet = screen.getByRole('dialog', { name: '팀 필터' });
      expect(within(sheet).getByRole('link', { name: '모집 중' })).toHaveAttribute('href', '/teams?filter=1&recruiting=1');
      expect(within(sheet).queryByText('구하는 포지션')).not.toBeInTheDocument();
      expect(within(sheet).getByRole('link', { name: '활동 많은순' })).toBeInTheDocument();
    });
  });
});
