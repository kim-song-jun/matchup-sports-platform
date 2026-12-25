import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, onTestFinished, vi, beforeEach } from 'vitest';
import { installMatchMedia } from '@/test/match-media';
import AdminLeagueHubPage from './page';

const leagueListMock = vi.fn();
const seriesListMock = vi.fn();
const visibilityMutateAsync = vi.fn();
let canWrite = true;
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: canWrite ? ['status:write'] : [] } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1AdminLeagueMatchList: (...args: unknown[]) => leagueListMock(...args),
  useV1UpdateLeagueVisibility: (leagueId: string) => ({
    mutateAsync: (body: { isPublic: boolean }) => visibilityMutateAsync(leagueId, body),
    isPending: false,
  }),
  useV1AdminLeagueSeriesList: () => seriesListMock(),
}));

let searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/league-matches',
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => searchParams,
}));

const LEAGUES = [
  {
    leagueId: 'lg-1',
    isPublic: true,
    title: '서울 풋살 정규 리그 1부',
    state: 'active' as const,
    teamCount: 8,
    fixtureCount: 56,
    startsOn: '2026-08-01',
    endsOn: '2026-11-30',
    seriesId: 'sr-1',
    seriesTitle: '서울 풋살 리그',
    tierLabel: '1부',
    seasonNo: 1,
  },
  {
    leagueId: 'lg-2',
    isPublic: false,
    title: '성남 야간 풋살 리그',
    state: 'draft' as const,
    teamCount: 6,
    fixtureCount: 0,
    startsOn: '2026-09-01',
    endsOn: '2026-12-01',
    seriesId: null,
    seriesTitle: null,
    tierLabel: null,
    seasonNo: null,
  },
];

const SUMMARY = {
  total: 6,
  byStatus: { draft: 1, open: 2, closed: 0, in_progress: 2, completed: 1, on_hold: 0 },
};

const SERIES = [
  { id: 'sr-1', title: '서울 풋살 리그', state: 'active', tierLabels: ['1부', '2부'], sport: null, region: null, leagueCount: 2 },
];

// 검색 테스트용: 종목·지역·티어가 서로 다른 체계 셋.
const SEARCHABLE_SERIES = [
  { id: 'sr-1', title: '서울 풋살 리그', state: 'active', tierLabels: ['1부', '2부'], sport: { id: 's1', name: '풋살' }, region: { id: 'r1', name: '송파구' }, leagueCount: 2 },
  { id: 'sr-2', title: 'Tennis Open', state: 'active', tierLabels: ['1부'], sport: { id: 's2', name: '테니스' }, region: { id: 'r2', name: '강남구' }, leagueCount: 1 },
  { id: 'sr-3', title: '성남 야간 리그', state: 'draft', tierLabels: ['1부', '2부', '3부'], sport: { id: 's1', name: '풋살' }, region: { id: 'r3', name: '분당구' }, leagueCount: 0 },
];

describe('AdminLeagueHubPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams();
    canWrite = true;
    visibilityMutateAsync.mockResolvedValue({});
    window.history.replaceState(null, '', '/admin/league-matches');
    leagueListMock.mockReturnValue({ data: { items: LEAGUES, summary: SUMMARY }, isPending: false, isError: false, refetch: vi.fn() });
    seriesListMock.mockReturnValue({ data: { items: SERIES }, isPending: false, isError: false, refetch: vi.fn() });
  });

  it('renders the league list with a 소속·티어 cell — series league gets "체계 · N부", 단발 리그 gets 독립 리그', () => {
    render(<AdminLeagueHubPage />);

    // AdminDataTable 은 데스크톱 표 + 모바일 카드가 함께 DOM 에 있으므로 표 안으로 한정한다.
    const table = screen.getByRole('table');
    expect(within(table).getByText('서울 풋살 리그 · 1부')).toBeInTheDocument();
    expect(within(table).getByText('독립 리그')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '정규 리그' })).toHaveAttribute('aria-selected', 'true');
  });

  // alpha 1440 실측: AdminDataTable 의 기본 캡(max-w-[900px])이 카드를 899px 로 묶어(표는 1041px)
  // 대진 수가 잘리고 작업 열(숨기기·다시 보이기)이 가로 스크롤 안으로 밀렸다. 대회 목록처럼 캡을 푼다.
  it('리그 표 카드는 기본 폭 캡에 묶이지 않고 표가 카드 폭에 맞는다(대회 목록과 같은 설정)', () => {
    render(<AdminLeagueHubPage />);

    const table = screen.getByRole('table');
    // 표 → 가로 스크롤 상자 → 카드. 카드에 캡이 살아 있으면 1440 에서도 작업 열이 밀린다.
    const card = table.parentElement?.parentElement;
    expect(card).toHaveClass('max-w-none');
    expect(card).not.toHaveClass('max-w-[900px]');
    // fitContainer: 표가 내용 폭(w-max)이 아니라 카드 폭(w-full)을 따른다.
    expect(table).toHaveClass('w-full');
    expect(table).not.toHaveClass('w-max');
  });

  it('상태 칩(초안·접수 중·마감·진행 중·종료·보류)과 숫자를 보여 주고, 체계 칩은 두지 않는다', () => {
    render(<AdminLeagueHubPage />);

    const group = screen.getByRole('group', { name: '상태 필터' });
    expect(within(group).getByRole('button', { name: '전체 6' })).toHaveAttribute('aria-pressed', 'true');
    for (const [label, count] of [['초안', 1], ['접수 중', 2], ['마감', 0], ['시즌 진행 중', 2], ['종료', 1], ['보류', 0]] as const) {
      expect(within(group).getByRole('button', { name: `${label} ${count}` })).toBeInTheDocument();
    }
    expect(screen.queryByRole('group', { name: '체계 필터' })).not.toBeInTheDocument();
    expect(within(group).queryByRole('button', { name: /독립 리그/ })).not.toBeInTheDocument();
  });

  it('상태 칩 선택을 목록 훅의 status 로 넘기고 주소에 남긴다(전체 = 조건 없음)', async () => {
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);

    expect(leagueListMock).toHaveBeenLastCalledWith({});

    await user.click(screen.getByRole('button', { name: /^접수 중/ }));
    expect(leagueListMock).toHaveBeenLastCalledWith({ status: 'open' });
    expect(window.location.search).toBe('?status=open');
    expect(screen.getByRole('button', { name: /^접수 중/ })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: /^전체/ }));
    expect(leagueListMock).toHaveBeenLastCalledWith({});
    expect(window.location.search).toBe('');
  });

  it('목록에 없는 ?status= 값은 서버로 보내지 않고 전체로 떨어뜨린다', () => {
    searchParams = new URLSearchParams('status=banned');
    window.history.replaceState(null, '', '/admin/league-matches?status=banned');
    render(<AdminLeagueHubPage />);

    expect(leagueListMock).toHaveBeenLastCalledWith({});
  });

  it('검색창 입력은 바로 주소에 남기고 0.3초 뒤에 목록 훅의 q 로 넘긴다(앞뒤 공백 제외)', async () => {
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);

    const input = screen.getByRole('searchbox', { name: '리그·체계 이름 검색' });
    expect(input).toHaveAttribute('placeholder', '리그·체계 이름 검색');
    await user.type(input, ' 서울 ');

    expect(new URLSearchParams(window.location.search).get('q')).toBe(' 서울 ');
    await waitFor(() => expect(leagueListMock).toHaveBeenLastCalledWith({ q: '서울' }));
  });

  it('검색 결과가 비면 조건을 안내한다', () => {
    leagueListMock.mockReturnValue({ data: { items: [], summary: { ...SUMMARY, total: 0 } }, isPending: false, isError: false, refetch: vi.fn() });
    searchParams = new URLSearchParams('q=없는리그');
    window.history.replaceState(null, '', '/admin/league-matches?q=없는리그');
    render(<AdminLeagueHubPage />);

    expect(screen.getAllByText('이 조건의 리그가 없어요').length).toBeGreaterThan(0);
  });

  it('passes the inline 공개 여부 filter (768px and up) to the list hook and keeps it in the URL', async () => {
    const media = installMatchMedia(1280);
    onTestFinished(() => media.restore());
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);

    await user.selectOptions(screen.getByLabelText('공개 여부'), 'hidden');
    expect(leagueListMock).toHaveBeenLastCalledWith({ visibility: 'hidden' });
    expect(window.location.search).toBe('?visibility=hidden');

    await user.selectOptions(screen.getByLabelText('공개 여부'), '');
    expect(leagueListMock).toHaveBeenLastCalledWith({});
  });

  it('shows each league 공개/숨김 as text and hides a public league only after the confirm modal', async () => {
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);

    const table = screen.getByRole('table');
    // 열 머리글 '공개' + 공개 배지 1개
    expect(within(table).getAllByText('공개')).toHaveLength(2);
    expect(within(table).getByText('숨김')).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: '서울 풋살 정규 리그 1부 더보기' }));
    await user.click(screen.getByRole('button', { name: '숨기기' }));
    expect(visibilityMutateAsync).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '숨기기' }));
    expect(visibilityMutateAsync).toHaveBeenCalledWith('lg-1', { isPublic: false });

    await user.click(within(table).getByRole('button', { name: '성남 야간 풋살 리그 더보기' }));
    await user.click(screen.getByRole('button', { name: '다시 보이기' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '다시 보이기' }));
    expect(visibilityMutateAsync).toHaveBeenLastCalledWith('lg-2', { isPublic: true });
  });

  it('surfaces the server error (e.g. on-hold league 409) as a toast and does not claim success', async () => {
    const user = userEvent.setup();
    visibilityMutateAsync.mockRejectedValue(
      Object.assign(new Error('x'), { response: { data: { message: '보류 중인 리그는 공개할 수 없어요.' } } }),
    );
    render(<AdminLeagueHubPage />);

    await user.click(within(screen.getByRole('table')).getByRole('button', { name: '성남 야간 풋살 리그 더보기' }));
    await user.click(screen.getByRole('button', { name: '다시 보이기' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '다시 보이기' }));

    expect(await screen.findByText('보류 중인 리그는 공개할 수 없어요.')).toBeInTheDocument();
    expect(screen.queryByText('리그를 다시 공개했어요.')).not.toBeInTheDocument();
  });

  it('disables the row action for read-only admins', async () => {
    const user = userEvent.setup();
    canWrite = false;
    render(<AdminLeagueHubPage />);

    await user.click(within(screen.getByRole('table')).getByRole('button', { name: '서울 풋살 정규 리그 1부 더보기' }));
    const button = screen.getByRole('button', { name: /숨기기/ });
    expect(button).toBeDisabled();
  });

  it('switches to the series tab, mirrors ?tab=series into the URL, and swaps the create action', async () => {
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);

    expect(screen.getByRole('link', { name: /리그 만들기/ })).toHaveAttribute(
      'href',
      '/admin/league-matches/new',
    );

    await user.click(screen.getByRole('tab', { name: '리그 체계' }));

    expect(`${window.location.pathname}${window.location.search}`).toBe('/admin/league-matches?tab=series');
    expect(screen.getByRole('tab', { name: '리그 체계' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('link', { name: /리그 체계 만들기/ })).toHaveAttribute(
      'href',
      '/admin/league-series/new',
    );
    // 체계 목록 본문(기존 화면 이식)이 렌더된다 — 표+카드 이중 렌더라 개수만 본다.
    expect(screen.getAllByText('서울 풋살 리그').length).toBeGreaterThan(0);
  });

  it('제목 아래에 탭 이름을 되풀이하는 소개 문장을 두지 않는다(정규 리그·리그 체계 둘 다)', async () => {
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);

    expect(screen.queryByText(/공식 리그를 개설하고/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '리그 체계' }));
    expect(screen.queryByText(/시즌마다 승격·강등을 확정해요/)).not.toBeInTheDocument();
  });

  it('lands on the series tab when ?tab=series (구 URL 리다이렉트 착지)', () => {
    searchParams = new URLSearchParams('tab=series');
    window.history.replaceState(null, '', '/admin/league-matches?tab=series');
    render(<AdminLeagueHubPage />);

    expect(screen.getByRole('tab', { name: '리그 체계' })).toHaveAttribute('aria-selected', 'true');
  });

  describe('리그 체계 탭 검색', () => {
    beforeEach(() => {
      seriesListMock.mockReturnValue({ data: { items: SEARCHABLE_SERIES }, isPending: false, isError: false, refetch: vi.fn() });
      searchParams = new URLSearchParams('tab=series');
      window.history.replaceState(null, '', '/admin/league-matches?tab=series');
    });

    const titlesInTable = () =>
      SEARCHABLE_SERIES.map((s) => s.title).filter((title) => within(screen.getByRole('table')).queryByText(title));

    it('검색창이 보이고, 입력하면 체계 이름·종목·지역·티어로 걸러지며 주소(?q=)에 남는다', async () => {
      const user = userEvent.setup();
      render(<AdminLeagueHubPage />);

      const input = screen.getByRole('searchbox', { name: '리그 체계 검색' });
      expect(input).toHaveAttribute('placeholder', '체계 이름·종목·지역·티어 검색');
      expect(titlesInTable()).toEqual(['서울 풋살 리그', 'Tennis Open', '성남 야간 리그']);

      await user.type(input, '풋살'); // 종목
      expect(titlesInTable()).toEqual(['서울 풋살 리그', '성남 야간 리그']);
      expect(window.location.search).toBe('?tab=series&q=%ED%92%8B%EC%82%B4');

      await user.clear(input);
      await user.type(input, '송파'); // 지역
      expect(titlesInTable()).toEqual(['서울 풋살 리그']);

      await user.clear(input);
      await user.type(input, '3부'); // 티어
      expect(titlesInTable()).toEqual(['성남 야간 리그']);

      await user.clear(input);
      await user.type(input, 'TENNIS open'); // 이름, 대소문자 무시
      expect(titlesInTable()).toEqual(['Tennis Open']);

      await user.clear(input);
      await user.type(input, '풋살 송파'); // 띄어쓴 낱말은 모두 맞아야 한다
      expect(titlesInTable()).toEqual(['서울 풋살 리그']);

      await user.clear(input);
      expect(titlesInTable()).toHaveLength(3);
      expect(window.location.search).toBe('?tab=series');
    });

    it('맞는 체계가 없으면 조건을 안내하고, 목록이 원래 비어 있을 때와 문구가 다르다', async () => {
      const user = userEvent.setup();
      render(<AdminLeagueHubPage />);

      await user.type(screen.getByRole('searchbox', { name: '리그 체계 검색' }), '없는이름');
      expect(screen.getAllByText('이 조건의 리그 체계가 없어요').length).toBeGreaterThan(0);
      expect(screen.queryByText('아직 리그 체계가 없어요')).not.toBeInTheDocument();
    });

    it('목록이 원래 비어 있으면 검색어 없이도 만들기 안내를 보여 준다', () => {
      seriesListMock.mockReturnValue({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() });
      render(<AdminLeagueHubPage />);

      expect(screen.getAllByText('아직 리그 체계가 없어요').length).toBeGreaterThan(0);
    });

    it('주소의 ?q= 로 열면 검색창이 채워지고 걸러진 채로 보인다', () => {
      searchParams = new URLSearchParams('tab=series&q=tennis');
      window.history.replaceState(null, '', '/admin/league-matches?tab=series&q=tennis');
      render(<AdminLeagueHubPage />);

      expect(screen.getByRole('searchbox', { name: '리그 체계 검색' })).toHaveValue('tennis');
      expect(titlesInTable()).toEqual(['Tennis Open']);
    });

    it('정규 리그 탭에서 쓴 검색어가 탭을 옮겨도 남는다', async () => {
      const user = userEvent.setup();
      searchParams = new URLSearchParams();
      window.history.replaceState(null, '', '/admin/league-matches');
      render(<AdminLeagueHubPage />);

      await user.type(screen.getByRole('searchbox', { name: '리그·체계 이름 검색' }), '풋살');
      await user.click(screen.getByRole('tab', { name: '리그 체계' }));

      expect(screen.getByRole('searchbox', { name: '리그 체계 검색' })).toHaveValue('풋살');
      expect(titlesInTable()).toEqual(['서울 풋살 리그', '성남 야간 리그']);
    });

    // 기본 캡(max-w-[900px])이 남으면 탭을 오갈 때 카드 폭이 정규 리그 탭과 달라진다(alpha 1440 실측).
    it('체계 표 카드는 기본 폭 캡에 묶이지 않고 표가 카드 폭에 맞는다', () => {
      render(<AdminLeagueHubPage />);

      const table = screen.getByRole('table');
      const card = table.parentElement?.parentElement;
      expect(card).toHaveClass('max-w-none');
      expect(card).not.toHaveClass('max-w-[900px]');
      expect(table).toHaveClass('w-full');
    });
  });
});
