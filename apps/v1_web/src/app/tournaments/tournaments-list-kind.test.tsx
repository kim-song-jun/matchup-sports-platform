import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { TournamentsListPageClient as TournamentsPage } from './tournaments-list-client';
import { tournamentListSeedPath } from '@/lib/public-list-seed';
import { readCompetitionDiscovery, competitionDiscoveryHref } from '@/lib/competition-discovery';
const stageFor = (status: string | null) => status === 'open' ? 'recruiting' : status === 'in_progress' ? 'ongoing' : status === 'completed' ? 'completed' : undefined;

// 목록은 상세 복귀 복원에 QueryClient 를 쓴다(useCursorPagination) — API 훅을 mock 해도 provider 는 필요하다.
function render(ui: ReactElement) {
  const client = new QueryClient();
  return rtlRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

/**
 * 통합 목록의 유형 축(`?kind=`)이 **주소에서 서버까지 실제로 이어지는가**를 잠근다.
 *
 * 이게 끊기면 화면은 멀쩡해 보인다 — 세그먼트는 그려지고 클릭도 되며 주소도 바뀌는데,
 * 목록 내용만 그대로다. 눈으로는 "리그가 아직 없나 보다"로 읽혀서 결함으로 안 보인다.
 * 그래서 단언 대상은 세그먼트의 모양이 아니라 **서버에 나간 파라미터**다.
 */
const tournamentsMock = vi.fn();
const replace = vi.hoisted(() => vi.fn());
let search = '';
const SWIMMING_ID = '10fe8a75-9824-4a09-824a-385b37266fff';
const BASKETBALL_ID = '4c3388da-1194-462f-8171-1915f82d6052';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ replace }),
}));

vi.mock('@/hooks/use-competition-discovery', () => ({
  useCompetitionDiscovery: (...args: unknown[]) => tournamentsMock(...args),
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1AllTournaments: () => ({ data: [], isPending: false, isError: false, refetch: vi.fn() }),
  useV1MasterSports: (options?: { seed?: Array<{ id: string; name: string }> }) => ({
    data: options?.seed ?? [{ id: SWIMMING_ID, name: '수영' }, { id: BASKETBALL_ID, name: '농구' }],
  }),
  useV1MasterRegions: () => ({ data: [], isPending: false }),
  useV1Profile: () => ({ data: undefined, isPending: false, isError: false }),
}));
vi.mock('@/hooks/use-competition-match-day', () => ({ useCompetitionMatchDay: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: () => ({ data: undefined, isPending: false }),
}));

beforeEach(() => {
  search = '';
  tournamentsMock.mockReset();
  tournamentsMock.mockReturnValue({
    data: { items: [], pageInfo: { hasNext: false, nextCursor: null, totalCount: 0 } },
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  });
});

describe('대회 목록 — 팀밋이 여는 대회 진입 카드 제거', () => {
  it('상단 배너를 렌더하지 않아 바로 검색·목록으로 진입한다', () => {
    render(<TournamentsPage />);

    expect(screen.queryByRole('link', { name: '팀밋이 여는 대회 바로가기' })).not.toBeInTheDocument();
    expect(screen.queryByText('팀밋이 여는 대회')).not.toBeInTheDocument();
  });
});

describe('#1543 대회 목록 — 상태와 모순되지 않는 영역 이름', () => {
  it('current effective filter differs from the seed query, so the stale page is not passed to the query hook', () => {
    search = `sportId=${BASKETBALL_ID}`;
    const sports = [
      { id: SWIMMING_ID, name: '수영', levels: [] },
      { id: BASKETBALL_ID, name: '농구', levels: [] },
    ];
    const seed = {
      kind: 'all' as const,
      query: tournamentListSeedPath('all', { sportId: SWIMMING_ID }, sports)!,
      sports,
      page: { items: [], pageInfo: { hasNext: false, nextCursor: null } },
    };

    render(<TournamentsPage seed={seed} />);

    expect(tournamentsMock.mock.calls.at(-1)?.[1]).toBeUndefined();
  });

  describe.each([false, true])('결과 카드 있음: %s', (hasItems) => {
    it.each([
      [null, '전체'], ['open', '신청 접수 중'], ['in_progress', '진행 중'], ['completed', '종료'],
    ] as const)('%s 상태에서 영역·필터·결과 의미를 유지한다', (status, label) => {
      const params = new URLSearchParams({ kind: 'tournament', sportId: SWIMMING_ID, genderCategory: 'male' });
      if (status) params.set('status', status);
      search = params.toString();
      tournamentsMock.mockReturnValue({
        data: {
          items: hasItems ? [{
            id: 'swimming-control', title: '수영 대조 대회', status: status ?? 'open',
            sport: { code: 'swimming', name: '수영' }, scheduledAt: null,
            registrationDeadlineAt: null, venue: null, coverImageUrl: null,
            teamCount: 8, confirmedCount: 0, entryFee: 0,
          }] : [],
          pageInfo: { hasNext: false, nextCursor: null, totalCount: hasItems ? 1 : 0 },
        },
        isPending: false, isError: false, isFetching: false, refetch: vi.fn(),
      });
      render(<TournamentsPage />);

      const region = screen.getByRole('region', { name: '대회 목록' });
      expect(tournamentsMock.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: 'tournament', stage: stageFor(status), sportId: SWIMMING_ID, genderCategory: 'male',
      });
      const summary = `${status ? `${label} · ` : ''}남성부`;
      expect(within(region).getByRole('link', { name: `필터 열기 — 현재 ${summary}` }))
        .toHaveAttribute('href', competitionDiscoveryHref(readCompetitionDiscovery(params, params.get('kind') === 'tournament' ? 'tournament' : 'all'), { filter: true }));
      if (hasItems) {
        const list = within(region).getByRole('list', { name: `${status ? label : '신청 접수 중'} 대회 목록` });
        const detailHref = within(list).getByRole('link', { name: /수영 대조 대회/ }).getAttribute('href');
        expect(detailHref).toBeTruthy();
        const detailUrl = new URL(detailHref!, 'https://teameet.test');
        expect(detailUrl.origin).toBe('https://teameet.test');
        expect(detailUrl.pathname).toBe('/tournaments/swimming-control');
        expect(detailUrl.hash).toBe('');
        expect([...detailUrl.searchParams.entries()]).toEqual([]);
        expect(within(region).queryByText('조건에 맞는 대회가 없어요')).not.toBeInTheDocument();
      } else {
        expect(within(region).getByText('조건에 맞는 대회가 없어요')).toBeInTheDocument();
        // 빈 결과의 초기화는 현재 대회 유형을 유지한다.
        expect(within(region).getByRole('link', { name: '조건 모두 지우기' }))
          .toHaveAttribute('href', '/tournaments?kind=tournament');
      }
    });
  });

  it('리그 유형에서도 중립 이름과 실제 kind 요청을 유지한다', () => {
    search = 'kind=league&status=completed';
    render(<TournamentsPage />);
    const region = screen.getByRole('region', { name: '대회 목록' });
    expect(region).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '리그' })).toHaveAttribute('aria-current', 'page');
    expect(tournamentsMock.mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'league', stage: 'completed' });
  });
});

describe('#1516 대회 목록 — 조건에 맞는 정상 빈 결과', () => {
  describe.each([false, true])('종목 선택: %s', (withSport) => {
    it.each([
      ['in_progress', '진행 중'],
      ['open', '신청 접수 중'],
      ['completed', '종료'],
      [null, '전체'],
    ] as const)('%s 상태의 요청·요약·빈 안내가 모순되지 않는다', (status, label) => {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (withSport) {
        params.set('sportId', SWIMMING_ID);
        params.set('kind', 'tournament');
        params.set('genderCategory', 'male');
      }
      search = params.toString();
      render(<TournamentsPage />);

      expect(tournamentsMock.mock.calls.at(-1)?.[0]).toMatchObject({
        stage: stageFor(status),
        sportId: withSport ? SWIMMING_ID : undefined,
        ...(withSport ? { genderCategory: 'male' } : {}),
      });
      const summary = withSport
        ? `${status ? `${label} · ` : ''}남성부`
        : label;
      expect(screen.getByRole('link', { name: `필터 열기 — 현재 ${summary}` })).toHaveAttribute(
        'href', competitionDiscoveryHref(readCompetitionDiscovery(params, params.get('kind') === 'tournament' ? 'tournament' : 'all'), { filter: true }),
      );
      expect(screen.getByText(withSport ? '조건에 맞는 대회가 없어요' : '조건에 맞는 대회·리그가 없어요')).toBeInTheDocument();
      expect(screen.getByText('날짜나 필터를 바꾸거나 모두 지우고 다시 찾아보세요.')).toBeInTheDocument();
      expect(screen.queryByText(/모집 중인 대회가 없어요|대회 알림/)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: '조건 모두 지우기' })).toHaveAttribute(
        'href', withSport ? '/tournaments?kind=tournament' : '/tournaments',
      );
    });
  });

  it('API 실패는 빈 결과로 안내하지 않고 실제 오류와 재시도를 보여준다', async () => {
    const refetch = vi.fn();
    tournamentsMock.mockReturnValue({
      data: undefined, isPending: false, isError: true, isFetching: false,
      error: new Error('대회 목록 연결에 실패했어요.'), refetch,
    });
    render(<TournamentsPage />);
    expect(screen.getByRole('region', { name: '대회 목록' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('대회 목록 연결에 실패했어요.');
    expect(screen.queryByText('조건에 맞는 대회가 없어요')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '목록 다시 불러오기' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('응답을 기다리는 동안에는 빈 안내 대신 로딩 상태를 보여준다', () => {
    tournamentsMock.mockReturnValue({
      data: undefined, isPending: true, isError: false, isFetching: true, refetch: vi.fn(),
    });
    render(<TournamentsPage />);
    expect(screen.getByRole('region', { name: '대회 목록' })).toBeInTheDocument();
    expect(screen.getByLabelText('대회 목록 불러오는 중')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('조건에 맞는 대회가 없어요')).not.toBeInTheDocument();
  });
});

function kindSentToServer(): unknown {
  const lastCall = tournamentsMock.mock.calls.at(-1);
  return (lastCall?.[0] as { kind?: unknown } | undefined)?.kind;
}

describe('대회 목록 — 유형(kind) 축', () => {
  it('?kind=league 면 서버에 league 를 묻는다', () => {
    search = 'kind=league';
    render(<TournamentsPage />);
    expect(kindSentToServer()).toBe('league');
  });

  it('?kind=all 이면 서버에 all 을 묻는다 — 대회와 리그가 한 목록에 섞이는 표면', () => {
    search = 'kind=all';
    render(<TournamentsPage />);
    expect(kindSentToServer()).toBe('all');
  });

  it('쿼리가 없으면 전체를 묻는다 — 통합 목록이 기본 화면이다', () => {
    search = '';
    render(<TournamentsPage />);
    expect(kindSentToServer()).toBe('all');
  });

  it('모르는 값이 와도 목록이 비지 않는다 — 기본 표면으로 떨어진다', () => {
    search = 'kind=regular_league';
    render(<TournamentsPage />);
    expect(kindSentToServer()).toBe('all');
  });

  it('현재 유형이 세그먼트에 반영된다', () => {
    search = 'kind=league';
    render(<TournamentsPage />);
    const nav = screen.getByRole('navigation', { name: '대회 유형' });
    expect(within(nav).getByRole('link', { name: '리그' })).toHaveAttribute('aria-current', 'page');
  });

  it('종류 탭 → 종목 탭 → 필터 순서이고 종류 탭은 목록 섹션 밖 맨 위에 있다', () => {
    render(<TournamentsPage />);
    const kinds = screen.getByRole('navigation', { name: '대회 유형' });
    const list = screen.getByRole('region', { name: '대회 목록' });
    const sports = within(list).getByRole('navigation', { name: '종목 필터' });
    const filter = within(list).getByRole('link', { name: /^필터 열기/ });
    expect(list).not.toContainElement(kinds);
    expect(kinds.compareDocumentPosition(sports)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(sports.compareDocumentPosition(filter)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe('대회 목록 — 날짜 줄', () => {
  const strip = () => screen.queryByRole('group', { name: '날짜' });
  const calendar = () => screen.queryByRole('group', { name: '날짜 고르기' });
  const DAY = '2027-01-06';

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T03:00:00Z'));
    replace.mockReset();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('하루를 고르면 다른 조건은 두고 주소와 서버 요청이 그날로 바뀌며, 전체로 푼다', () => {
    search = 'kind=league&genderCategory=male';
    const view = render(<TournamentsPage />);
    const follow = () => {
      search = new URL(replace.mock.calls.at(-1)![0], 'https://teameet.test').search;
      view.rerender(<TournamentsPage />);
    };

    fireEvent.click(within(strip()!).getByRole('button', { name: /^수\s*6/ }));
    follow();
    expect(tournamentsMock.mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'league', genderCategory: 'male', dateFrom: DAY, dateTo: DAY });
    expect(within(strip()!).getByRole('button', { pressed: true })).toHaveTextContent('6');

    fireEvent.click(within(strip()!).getByRole('button', { name: '전체' }));
    follow();
    expect(new URLSearchParams(search).get('genderCategory')).toBe('male');
    expect(tournamentsMock.mock.calls.at(-1)?.[0].dateFrom).toBeUndefined();
  });

  it('달력에서 날을 골라 목록이 다시 마운트돼도 달력은 열려 있다', () => {
    const view = render(<TournamentsPage />);
    fireEvent.click(screen.getByRole('button', { name: '달력에서 날짜 고르기' }));
    fireEvent.click(within(calendar()!).getByRole('button', { name: /1월 6일/ }));
    search = new URL(replace.mock.calls.at(-1)![0], 'https://teameet.test').search;
    view.rerender(<TournamentsPage />);
    expect(within(calendar()!).getByRole('button', { name: /1월 6일/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    ['종료만 볼 때는 숨긴다', { stage: 'completed' as const }, false],
    ['고른 날의 종료를 펼쳤을 때는 남긴다', { stage: 'completed' as const, dateFrom: DAY, dateTo: DAY }, true],
  ])('%s', (_, patch, shown) => {
    search = new URL(competitionDiscoveryHref({ kind: 'all', ...patch }), 'https://teameet.test').search;
    render(<TournamentsPage />);
    expect(strip() !== null).toBe(shown);
  });

  it('오늘 경기 모두 보기에서는 숨긴다', () => {
    search = 'view=matches';
    render(<TournamentsPage />);
    expect(strip()).toBeNull();
  });
});

describe('대회 화면 구성', () => {
  const sports = [
    { id: BASKETBALL_ID, code: 'futsal', name: '풋살', levels: [] },
    { id: SWIMMING_ID, code: 'swimming', name: '수영', levels: [] },
    { id: 'run', code: 'running', name: '러닝', levels: [] },
  ];
  const seed = { kind: 'all' as const, page: { items: [], pageInfo: { hasNext: false, nextCursor: null } }, query: '', sports, fetchedAt: 0 };

  it('종목 탭에서 러닝·수영을 빼고, 그 종목의 옛 링크는 전체로 연다', () => {
    search = `sportId=${SWIMMING_ID}`;
    render(<TournamentsPage seed={seed} />);
    const tabs = within(screen.getByRole('navigation', { name: '종목 필터' }));
    expect(tabs.getAllByRole('button').map((tab) => tab.textContent)).toEqual(['전체', '풋살']);
    expect(tabs.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    expect(tournamentsMock.mock.calls.at(-1)?.[0].sportId).toBeUndefined();
  });

  it('검색 칸은 배너·오늘 경기 칸 바로 아래에 둔다', () => {
    render(<TournamentsPage />);
    const form = screen.getByRole('searchbox', { name: '대회 검색' }).closest('form');
    expect(form?.previousElementSibling?.className).toContain('duo');
  });
});
