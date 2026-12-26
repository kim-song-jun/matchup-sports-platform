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
const apiMocks = vi.hoisted(() => ({
  tournaments: { items: [] } as Page,
  tournamentFilters: [] as unknown[],
  matches: { items: [] } as Page,
  teamMatches: { items: [] } as Page,
  teams: { items: [] } as Page,
  leagues: { items: [] } as Page,
  leagueFilters: [] as unknown[],
  recent: [] as unknown[],
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1RecentSearches: () => ({ data: { items: apiMocks.recent }, isLoading: false }),
  useV1RecordSearch: () => ({ mutate: vi.fn() }),
  useV1Tournaments: (filters: unknown) => {
    apiMocks.tournamentFilters.push(filters);
    return { data: apiMocks.tournaments, isLoading: false, isError: false, refetch: vi.fn() };
  },
  useV1Matches: () => ({ data: apiMocks.matches, isLoading: false, isError: false, refetch: vi.fn() }),
  useV1TeamMatches: () => ({ data: apiMocks.teamMatches, isLoading: false, isError: false, refetch: vi.fn() }),
  useV1Teams: () => ({ data: apiMocks.teams, isLoading: false, isError: false, refetch: vi.fn() }),
  useV1LeagueMatches: (filters: unknown) => {
    apiMocks.leagueFilters.push(filters);
    return { data: apiMocks.leagues, isLoading: false, isError: false, refetch: vi.fn() };
  },
}));

const teams = (count: number): Page['items'] =>
  Array.from({ length: count }, (_, i) => ({ id: `team-${i + 1}`, name: `수용 테스트팀${i + 1}`, sportName: '풋살', memberCount: 13 }));
const league = (id: string, title: string) => ({
  leagueId: id, title, state: 'active', startsOn: '2026-12-01T00:00:00.000Z', endsOn: '2026-12-31T00:00:00.000Z',
  sport: { sportId: 's1', code: 'futsal', name: '풋살' }, region: { regionId: 'r1', name: '송파구' },
  seriesId: null, tier: null, tierLabel: null, seasonNo: null, seriesTitle: null, teamCount: 6,
});
const tournament = (overrides: Record<string, unknown> = {}) => ({
  id: 'kuff-1', title: 'KUFF 대학왕중왕전', status: 'in_progress', sport: { code: 'futsal', name: '풋살' },
  scheduledAt: '2026-12-08T03:00:00.000Z', scheduledEndAt: null, venue: 'KUFF 중앙 풋살 스타디움',
  teamCount: 16, confirmedCount: 16, pendingPaymentCount: 0, registrationDeadlineAt: null, registrationOpen: false,
  ...overrides,
});
const teamMatch = { id: 'tm-1', teamMatchId: 'tm-1', title: '매치 QA', sportName: '풋살', hostTeamName: '수용 테스트팀1', placeName: '장소 미정', startsAt: '2026-12-05T08:00:00.000Z' };

const headings = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
const cardsIn = (group: string) => within(screen.getByRole('region', { name: group })).queryAllByRole('button', { name: /^(?!.*더 보기)/ });

beforeEach(() => {
  vi.clearAllMocks();
  window.history.pushState({}, '', '/search?q=%EC%88%98%EC%9A%A9');
  apiMocks.tournaments = { items: [] };
  apiMocks.tournamentFilters = [];
  apiMocks.matches = { items: [] };
  apiMocks.teamMatches = { items: [teamMatch] };
  apiMocks.teams = { items: teams(5) };
  apiMocks.leagues = { items: [league('l1', '수용 리그 1'), league('l2', '수용 리그 2'), league('l3', '수용 리그 3')] };
  apiMocks.leagueFilters = [];
  apiMocks.recent = [];
});

describe('검색 결과를 종류별 소제목으로 묶는다', () => {
  it('결과가 있는 종류만 매치 → 팀매치 → 팀 → 정규 리그 순서로, 개수와 함께 그린다', () => {
    apiMocks.matches = { items: [{ id: 'm1', title: '수용 풋살 매치' }] };
    render(<SearchExperience state="results" />);

    expect(headings()).toEqual(['매치', '팀매치', '팀', '정규 리그']);
    expect(within(screen.getByRole('region', { name: '매치' })).getByText('1개')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '팀' })).getByText('5개')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '정규 리그' })).getByText('3개')).toBeInTheDocument();
  });

  it('결과가 없는 종류는 소제목도 만들지 않는다', () => {
    render(<SearchExperience state="results" />);

    expect(headings()).toEqual(['팀매치', '팀', '정규 리그']);
    expect(screen.queryByRole('region', { name: '매치' })).not.toBeInTheDocument();
  });

  it('소제목이 종류를 말하므로 카드마다 종류 배지를 달지 않는다', () => {
    const { container } = render(<SearchExperience state="results" />);

    expect(container.querySelectorAll('.tm-search-result-card .tm-badge')).toHaveLength(0);
    expect(within(screen.getByRole('button', { name: /^수용 테스트팀1 / })).queryByText('팀')).not.toBeInTheDocument();
  });

  it('종류마다 3개만 보이고 나머지 개수를 「더 보기」로 알린다', () => {
    render(<SearchExperience state="results" />);

    expect(cardsIn('팀')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '팀 2개 더 보기' })).toBeInTheDocument();
    // 3개 이하인 종류는 접을 것이 없다.
    expect(cardsIn('정규 리그')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /정규 리그 .*더 보기/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /더 보기/ })).toHaveLength(1);
  });

  it('「더 보기」는 그 종류만 제자리에서 펼치고 새로 나온 첫 결과로 포커스를 옮긴다', () => {
    render(<SearchExperience state="results" />);

    fireEvent.click(screen.getByRole('button', { name: '팀 2개 더 보기' }));

    expect(cardsIn('팀')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /더 보기/ })).not.toBeInTheDocument();
    expect(cardsIn('팀매치')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /수용 테스트팀4/ })).toHaveFocus();
  });

  it('펼친 종류가 있어도 클릭 위치 번호는 화면에 보이는 순서대로 이어진다', () => {
    render(<SearchExperience state="results" />);
    const positionOf = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('data-ga-position');

    // 팀매치 1 · 팀 3(접힘) · 리그 3
    expect(positionOf(/수용 리그 1/)).toBe('5');
    fireEvent.click(screen.getByRole('button', { name: '팀 2개 더 보기' }));
    expect(positionOf(/수용 리그 1/)).toBe('7');
    expect(screen.getByRole('button', { name: /수용 리그 1/ })).toHaveAttribute('data-ga-section', 'league');
  });

  it('다음 페이지가 더 있는 종류는 개수에 「이상」을 붙여 5개가 전부로 읽히지 않게 한다', () => {
    apiMocks.teams = { items: teams(5), pageInfo: { hasNext: true, nextCursor: 'next' } };
    render(<SearchExperience state="results" />);

    expect(within(screen.getByRole('region', { name: '팀' })).getByText('5개 이상')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '팀매치' })).getByText('1개')).toBeInTheDocument();
  });

  it('새 검색어로 검색하면 펼침이 풀려 다시 3개씩 보인다', () => {
    render(<SearchExperience state="results" />);
    fireEvent.click(screen.getByRole('button', { name: '팀 2개 더 보기' }));
    expect(cardsIn('팀')).toHaveLength(5);

    fireEvent.change(screen.getByLabelText('검색어'), { target: { value: '풋살' } });
    fireEvent.submit(screen.getByLabelText('검색어').closest('form')!);

    expect(cardsIn('팀')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '팀 2개 더 보기' })).toBeInTheDocument();
  });

  it('펼친 뒤 다른 검색어로 갔다가 처음 검색어로 돌아와도 접힌 채이고 포커스를 뺏지 않는다', () => {
    render(<SearchExperience state="results" />);
    const input = screen.getByLabelText('검색어');
    const search = (value: string) => {
      fireEvent.change(input, { target: { value } });
      fireEvent.submit(input.closest('form')!);
    };

    fireEvent.click(screen.getByRole('button', { name: '팀 2개 더 보기' }));
    search('풋살');
    search('수용');

    expect(cardsIn('팀')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '팀 2개 더 보기' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /수용 테스트팀4/ })).not.toBeInTheDocument();
    expect(document.activeElement?.closest('.tm-search-result-card')).toBeNull();
  });

  it('최근 검색어 칩으로 다시 검색해도 펼침이 풀린다', () => {
    apiMocks.recent = [{ id: 'r1', query: '풋살' }];
    render(<SearchExperience state="results" />);
    fireEvent.click(screen.getByRole('button', { name: '팀 2개 더 보기' }));
    expect(cardsIn('팀')).toHaveLength(5);

    fireEvent.click(screen.getByRole('button', { name: '풋살' }));

    expect(cardsIn('팀')).toHaveLength(3);
  });

  it('GA 검색 이벤트의 resultCount 는 묶음 전체의 합이다(접힌 것 포함)', async () => {
    render(<SearchExperience state="results" />);

    await vi.waitFor(() =>
      expect(analytics.trackEvent).toHaveBeenCalledWith('search', expect.objectContaining({ resultCount: 9, domain: 'team_match,team,league' })),
    );
  });
});

describe('대회 묶음', () => {
  it('대회가 걸리면 다른 모든 종류보다 위에 소제목과 개수로 그린다', () => {
    apiMocks.tournaments = { items: [tournament()] };
    apiMocks.matches = { items: [{ id: 'm1', title: '수용 풋살 매치' }] };
    render(<SearchExperience state="results" />);

    expect(headings()).toEqual(['대회', '매치', '팀매치', '팀', '정규 리그']);
    expect(within(screen.getByRole('region', { name: '대회' })).getByText('1개')).toBeInTheDocument();
  });

  it('카드는 이름과 상태 배지, 종목·종류·날짜·장소를 한 줄로 보이고 누르면 대회 상세로 간다', () => {
    apiMocks.tournaments = { items: [tournament()] };
    render(<SearchExperience state="results" />);

    const card = within(screen.getByRole('region', { name: '대회' })).getByRole('button', { name: /KUFF 대학왕중왕전/ });
    expect(within(card).getByText('KUFF 대학왕중왕전')).toBeInTheDocument();
    expect(within(card).getByText('대회 진행 중')).toHaveClass('tm-badge');
    expect(within(card).getByText('풋살 · 정규 대회 · 12/8 (화) · KUFF 중앙 풋살 스타디움')).toBeInTheDocument();
    expect(card).toHaveAttribute('data-ga-section', 'tournament');

    fireEvent.click(card);
    expect(router.push).toHaveBeenCalledWith('/tournaments/kuff-1');
  });

  it('날짜가 없으면 「일정 미정」으로 알리고 장소가 없으면 그 칸을 만들지 않는다', () => {
    apiMocks.tournaments = { items: [tournament({ scheduledAt: null, venue: null })] };
    render(<SearchExperience state="results" />);

    expect(screen.getByText('풋살 · 정규 대회 · 일정 미정')).toBeInTheDocument();
  });

  // 배지 문구는 대회 목록 카드(getCompetitionCardStatus)와 같은 말이어야 한다 — 마감·정원은 서버 판정과 화면 재계산을 모두 거친다.
  it.each([
    ['접수 중', { status: 'open', registrationOpen: true, confirmedCount: 3 }, '신청 접수 중'],
    ['서버는 열렸다고 했지만 마감 시각이 지난 것', { status: 'open', registrationOpen: true, registrationDeadlineAt: '2020-01-01T00:00:00.000Z' }, '접수 마감'],
    ['정원이 찬 것', { status: 'open', registrationOpen: true, confirmedCount: 16 }, '접수 마감'],
    ['접수를 닫은 것', { status: 'closed', registrationOpen: false }, '접수 마감'],
    ['끝난 것', { status: 'completed', registrationOpen: false }, '종료'],
  ])('상태 배지: %s', (_label, overrides, badge) => {
    apiMocks.tournaments = { items: [tournament(overrides)] };
    render(<SearchExperience state="results" />);

    expect(within(screen.getByRole('region', { name: '대회' })).getByText(badge)).toHaveClass('tm-badge');
  });

  it('종류는 소제목이 말하므로 카드에 종류 배지는 없고 상태 배지만 있다', () => {
    apiMocks.tournaments = { items: [tournament()] };
    const { container } = render(<SearchExperience state="results" />);

    const badges = [...container.querySelectorAll('.tm-search-result-card .tm-badge')].map((badge) => badge.textContent);
    expect(badges).toEqual(['대회 진행 중']);
  });

  it('정규 대회만 요청하고 검색어와 개수 제한을 싣는다 — 리그는 리그 목록이 맡는다', () => {
    render(<SearchExperience state="results" />);

    expect(apiMocks.tournamentFilters.at(-1)).toEqual({ query: '수용', kind: 'tournament', limit: 5 });
  });

  it('클릭 위치 번호는 대회부터 화면 순서대로 이어진다', () => {
    apiMocks.tournaments = { items: [tournament()] };
    render(<SearchExperience state="results" />);
    const positionOf = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('data-ga-position');

    expect(positionOf(/KUFF 대학왕중왕전/)).toBe('1');
    expect(positionOf(/매치 QA/)).toBe('2');
    expect(positionOf(/수용 리그 1/)).toBe('6');
  });

  it('GA 검색 이벤트는 대회 결과를 합계와 domain 에 넣는다', async () => {
    apiMocks.tournaments = { items: [tournament()] };
    render(<SearchExperience state="results" />);

    await vi.waitFor(() =>
      expect(analytics.trackEvent).toHaveBeenCalledWith('search', expect.objectContaining({ resultCount: 10, domain: 'tournament,team_match,team,league' })),
    );
  });

  it('대회만 걸린 검색도 「결과가 없어요」로 빠지지 않는다', () => {
    apiMocks.teamMatches = { items: [] };
    apiMocks.teams = { items: [] };
    apiMocks.leagues = { items: [] };
    apiMocks.tournaments = { items: [tournament()] };
    render(<SearchExperience state="results" />);

    expect(screen.queryByText('조건에 맞는 결과가 없어요')).not.toBeInTheDocument();
    expect(headings()).toEqual(['대회']);
  });
});

describe('리그 검색은 서버가 거른다', () => {
  it('검색어와 개수 제한을 리그 목록 요청에 싣고 정렬값은 싣지 않는다', () => {
    render(<SearchExperience state="results" />);

    expect(apiMocks.leagueFilters.at(-1)).toEqual({ query: '수용', limit: 30 });
  });

  // The old screen filtered the 30 newest leagues itself; the search must reach at least as many.
  it('리그가 8개 걸리면 8개 모두 닿는다 — 3개만 먼저 보이고 나머지는 「더 보기」로 펼친다', () => {
    apiMocks.leagues = { items: Array.from({ length: 8 }, (_, i) => league(`l${i + 1}`, `수용 리그 ${i + 1}`)) };
    render(<SearchExperience state="results" />);

    expect(within(screen.getByRole('region', { name: '정규 리그' })).getByText('8개')).toBeInTheDocument();
    expect(cardsIn('정규 리그')).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: '정규 리그 5개 더 보기' }));

    expect(cardsIn('정규 리그')).toHaveLength(8);
    expect(screen.getByRole('button', { name: /수용 리그 8/ })).toBeInTheDocument();
  });

  it('서버가 돌려준 리그는 제목에 검색어가 없어도(소속 체계 이름으로 걸린 경우) 그대로 보여 준다', () => {
    apiMocks.leagues = { items: [{ ...league('l9', '2026 가을 3부'), seriesTitle: '수용 시리즈' }] };
    render(<SearchExperience state="results" />);

    expect(screen.getByRole('button', { name: /2026 가을 3부/ })).toBeInTheDocument();
  });
});
