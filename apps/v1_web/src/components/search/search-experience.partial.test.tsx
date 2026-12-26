import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchExperience } from './search-experience';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const analytics = vi.hoisted(() => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: analytics.trackEvent }));

type Page = { items: unknown[]; pageInfo?: { hasNext: boolean; nextCursor: string | null } };
type QueryState = { data?: Page; isLoading: boolean; isError: boolean; isFetching: boolean; isPlaceholderData?: boolean; refetch: ReturnType<typeof vi.fn> };

const ready = (items: unknown[] = [], hasNext = false): QueryState => ({
  data: { items, pageInfo: { hasNext, nextCursor: null } },
  isLoading: false,
  isError: false,
  isFetching: false,
  refetch: vi.fn(),
});
const loading = (): QueryState => ({ data: undefined, isLoading: true, isError: false, isFetching: true, refetch: vi.fn() });
// react-query keeps the previous query's data as placeholder while the next query loads: isLoading is false.
const placeholder = (previousItems: unknown[]): QueryState => ({
  data: { items: previousItems, pageInfo: { hasNext: false, nextCursor: null } },
  isLoading: false,
  isError: false,
  isFetching: true,
  isPlaceholderData: true,
  refetch: vi.fn(),
});
const failed = (): QueryState => ({ data: undefined, isLoading: false, isError: true, isFetching: false, refetch: vi.fn() });

const queries = vi.hoisted(() => ({
  tournaments: null as unknown as QueryState,
  matches: null as unknown as QueryState,
  teamMatches: null as unknown as QueryState,
  teams: null as unknown as QueryState,
  leagues: null as unknown as QueryState,
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1RecentSearches: () => ({ data: { items: [] }, isLoading: false }),
  useV1RecordSearch: () => ({ mutate: vi.fn() }),
  useV1Tournaments: () => queries.tournaments,
  useV1Matches: () => queries.matches,
  useV1TeamMatches: () => queries.teamMatches,
  useV1Teams: () => queries.teams,
  useV1LeagueMatches: () => queries.leagues,
}));

const match = { id: 'm1', title: '수용 풋살 매치', sportName: '풋살' };
const tournament = { id: 't-cup', title: '수용 컵 대회', status: 'open', sport: { code: 'futsal', name: '풋살' }, scheduledAt: null, scheduledEndAt: null, venue: null, teamCount: 8, confirmedCount: 1, pendingPaymentCount: 0, registrationDeadlineAt: null, registrationOpen: true };
const team = { id: 't1', name: '수용 테스트팀', sportName: '풋살', memberCount: 13 };

const groupRegion = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  vi.clearAllMocks();
  window.history.pushState({}, '', '/search?q=%EC%88%98%EC%9A%A9');
  queries.tournaments = ready();
  queries.matches = ready([match]);
  queries.teamMatches = ready();
  queries.teams = ready([team]);
  queries.leagues = ready();
});

describe('검색 5종 중 일부만 실패하거나 늦을 때', () => {
  it('한 종류가 실패해도 도착한 결과는 그대로 보이고, 실패한 종류 자리에만 안내와 다시 불러오기가 뜬다', () => {
    queries.teams = failed();
    render(<SearchExperience state="results" />);

    expect(within(groupRegion('매치')).getByText('수용 풋살 매치')).toBeInTheDocument();
    const teamGroup = groupRegion('팀');
    expect(within(teamGroup).getByRole('alert')).toHaveTextContent('불러오지 못했어요');
    expect(screen.queryByText('검색 결과를 불러오지 못했어요')).not.toBeInTheDocument();
    expect(screen.queryByText('검색 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.')).not.toBeInTheDocument();

    fireEvent.click(within(teamGroup).getByRole('button', { name: '다시 불러오기' }));
    expect(queries.teams.refetch).toHaveBeenCalledTimes(1);
    expect(queries.matches.refetch).not.toHaveBeenCalled();
    expect(queries.teamMatches.refetch).not.toHaveBeenCalled();
    expect(queries.leagues.refetch).not.toHaveBeenCalled();
    expect(queries.tournaments.refetch).not.toHaveBeenCalled();
  });

  it('대회만 실패하면 대회 자리에만 안내가 뜨고, 그 자리의 다시 불러오기는 대회 요청만 다시 보낸다', () => {
    queries.tournaments = failed();
    render(<SearchExperience state="results" />);

    const tournamentGroup = groupRegion('대회');
    expect(within(tournamentGroup).getByRole('alert')).toHaveTextContent('불러오지 못했어요');
    expect(within(groupRegion('매치')).getByText('수용 풋살 매치')).toBeInTheDocument();
    expect(screen.queryByText('검색 결과를 불러오지 못했어요')).not.toBeInTheDocument();

    // 한 종류라도 실패한 검색은 결과 수가 확정되지 않았으므로 검색 기록을 남기지 않는다.
    expect(analytics.trackEvent).not.toHaveBeenCalled();

    fireEvent.click(within(tournamentGroup).getByRole('button', { name: '다시 불러오기' }));
    expect(queries.tournaments.refetch).toHaveBeenCalledTimes(1);
    expect(queries.matches.refetch).not.toHaveBeenCalled();
  });

  it('성공한 종류가 모두 비어 있어도 실패한 종류가 남아 있으면 「결과가 없어요」라고 단정하지 않는다', () => {
    queries.matches = ready();
    queries.teams = failed();
    render(<SearchExperience state="results" />);

    expect(screen.queryByText('조건에 맞는 결과가 없어요')).not.toBeInTheDocument();
    expect(within(groupRegion('팀')).getByRole('alert')).toHaveTextContent('불러오지 못했어요');
  });

  it('늦는 종류가 있어도 도착한 결과는 바로 보이고, 늦는 종류 자리만 불러오는 중으로 표시한다', () => {
    queries.leagues = loading();
    render(<SearchExperience state="results" />);

    expect(within(groupRegion('매치')).getByText('수용 풋살 매치')).toBeInTheDocument();
    expect(screen.queryByText('최신 결과를 불러오는 중이에요')).not.toBeInTheDocument();
    const leagueGroup = groupRegion('정규 리그');
    expect(leagueGroup).toHaveAttribute('aria-busy', 'true');
    expect(within(leagueGroup).getByRole('status')).toHaveTextContent('불러오는 중이에요');
  });

  it('대회가 늦으면 다른 결과는 바로 보이고 대회 자리만 불러오는 중으로 표시한다', () => {
    queries.tournaments = loading();
    render(<SearchExperience state="results" />);

    expect(within(groupRegion('매치')).getByText('수용 풋살 매치')).toBeInTheDocument();
    const tournamentGroup = groupRegion('대회');
    expect(tournamentGroup).toHaveAttribute('aria-busy', 'true');
    expect(within(tournamentGroup).getByRole('status')).toHaveTextContent('불러오는 중이에요');
  });

  it('다섯 종류가 모두 오는 중이면 예전처럼 한 줄 안내만 보인다', () => {
    queries.tournaments = loading();
    queries.matches = loading();
    queries.teamMatches = loading();
    queries.teams = loading();
    queries.leagues = loading();
    render(<SearchExperience state="results" />);

    expect(screen.getByText('최신 결과를 불러오는 중이에요')).toBeInTheDocument();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  it('모든 종류가 실패했을 때만 화면 전체 오류가 뜨고, 다시 불러오기는 모든 요청을 다시 보낸다', () => {
    queries.tournaments = failed();
    queries.matches = failed();
    queries.teamMatches = failed();
    queries.teams = failed();
    queries.leagues = failed();
    render(<SearchExperience state="results" />);

    expect(screen.getByRole('alert')).toHaveTextContent('검색 결과를 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    for (const query of Object.values(queries)) expect(query.refetch).toHaveBeenCalledTimes(1);
  });
});

describe('새 검색어로 바꾼 직후 이전 검색어의 결과가 남아 있을 때', () => {
  const previousMatch = { id: 'old-m', title: '이전 검색어의 풋살 매치', sportName: '풋살' };
  const previousTeamMatch = { id: 'old-tm', teamMatchId: 'old-tm', title: '이전 검색어의 팀매치', sportName: '풋살' };

  it('이전 검색어의 매치·팀매치 카드를 새 검색어 아래에 보이지 않고 불러오는 중으로 표시한다', () => {
    queries.matches = placeholder([previousMatch]);
    queries.teamMatches = placeholder([previousTeamMatch]);
    render(<SearchExperience state="results" />);

    expect(screen.queryByText('이전 검색어의 풋살 매치')).not.toBeInTheDocument();
    expect(screen.queryByText('이전 검색어의 팀매치')).not.toBeInTheDocument();
    expect(groupRegion('매치')).toHaveAttribute('aria-busy', 'true');
    expect(groupRegion('팀매치')).toHaveAttribute('aria-busy', 'true');
    expect(within(groupRegion('팀')).getByText('수용 테스트팀')).toBeInTheDocument();
  });

  it('다섯 종류가 모두 이전 결과를 들고 있어도 한 줄 불러오는 중 안내만 보인다', () => {
    queries.tournaments = placeholder([{ ...tournament, id: 'old-t', title: '이전 검색어의 대회' }]);
    queries.matches = placeholder([previousMatch]);
    queries.teamMatches = placeholder([previousTeamMatch]);
    queries.teams = placeholder([team]);
    queries.leagues = placeholder([]);
    render(<SearchExperience state="results" />);

    expect(screen.getByText('최신 결과를 불러오는 중이에요')).toBeInTheDocument();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
    expect(screen.queryByText('조건에 맞는 결과가 없어요')).not.toBeInTheDocument();
  });

  it('이전 검색어의 대회 카드를 새 검색어 아래에 보이지 않고 불러오는 중으로 표시한다', () => {
    queries.tournaments = placeholder([{ ...tournament, id: 'old-t', title: '이전 검색어의 대회' }]);
    render(<SearchExperience state="results" />);

    expect(screen.queryByText('이전 검색어의 대회')).not.toBeInTheDocument();
    expect(groupRegion('대회')).toHaveAttribute('aria-busy', 'true');
    expect(within(groupRegion('매치')).getByText('수용 풋살 매치')).toBeInTheDocument();
  });

  it('이전 결과가 남아 있는 동안에는 검색 기록을 남기지 않고, 새 결과가 오면 새 결과 수로 한 번 남긴다', () => {
    queries.tournaments = placeholder([{ ...tournament, id: 'old-t', title: '이전 검색어의 대회' }]);
    queries.matches = placeholder([previousMatch]);
    queries.teamMatches = placeholder([previousTeamMatch]);
    const { rerender } = render(<SearchExperience state="results" />);
    expect(analytics.trackEvent).not.toHaveBeenCalled();

    queries.tournaments = ready([tournament]);
    queries.matches = ready();
    queries.teamMatches = ready();
    rerender(<SearchExperience state="results" />);
    expect(analytics.trackEvent).toHaveBeenCalledTimes(1);
    expect(analytics.trackEvent).toHaveBeenCalledWith('search', expect.objectContaining({ resultCount: 2, domain: 'tournament,team' }));
  });
});

describe('검색 머리줄', () => {
  it('검색어와 결과 수만 보여 주고 「통합 조회」 같은 안내는 두지 않는다', () => {
    render(<SearchExperience state="results" />);
    expect(screen.getByText('수용 · 결과 2개')).toBeInTheDocument();
    expect(screen.queryByText(/통합 조회/)).not.toBeInTheDocument();
  });

  it('더 받을 결과가 있으면 소제목처럼 「이상」을 붙이고, 아직 오는 중이면 개수를 단정하지 않는다', () => {
    queries.teams = ready([team], true);
    const { unmount } = render(<SearchExperience state="results" />);
    expect(screen.getByText('수용 · 결과 2개 이상')).toBeInTheDocument();
    unmount();

    queries.leagues = loading();
    render(<SearchExperience state="results" />);
    expect(screen.getByText('수용')).toBeInTheDocument();
    expect(screen.queryByText(/결과 \d+개/)).not.toBeInTheDocument();
  });
});
