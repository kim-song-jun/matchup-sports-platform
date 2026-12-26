import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackEvent } from '@/lib/analytics';
import { v1Get } from '@/lib/api-client';
import { useShellOverrideForRoute } from '@/components/v1-ui/shell-override';
import type { V1TournamentDetail } from '@/types/api';
import { TournamentDetailPageClient } from './tournament-detail-client';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import { queryImageBySrc } from '@/test/next-image';

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const tournamentApiMocks = vi.hoisted(() => ({
  useV1Tournament: vi.fn(),
  useV1MyRegistrations: vi.fn(),
  useV1Reviews: vi.fn(),
  useV1MyTeams: vi.fn(() => ({ data: undefined, isPending: true })),
}));

const emptySearchParams = vi.hoisted(() => new URLSearchParams());

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...tournamentApiMocks,
}));

vi.mock('@/lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  v1Get: vi.fn((path: string) => Promise.resolve(
    path.endsWith('/standings/overall')
      ? {
          standings: [],
          progress: { total: 0, played: 0, remaining: 0, percent: 0 },
          magicNumber: null,
          recalculatedAt: null,
          champions: [],
          tieBreakGroups: [],
        }
      : { items: [] },
  )),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/tournaments/tournament-1',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => emptySearchParams,
}));

function makeTournament(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
  return {
    id: 'tournament-1',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 대회',
    status: 'open',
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
    teamCount: 8,
    minPlayers: 5,
    maxPlayers: 10,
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
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('TournamentDetailPageClient GA events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [] });
    tournamentApiMocks.useV1Reviews.mockReturnValue({
      data: undefined,
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    });
  });

  // 인라인 대진표는 상세에서 빠졌다(#2655) — 6강 대진 그리기는 /bracket 화면과 six-team-bracket.test 가 맡는다.
  it('6강 상세는 인라인 대진표를 그리지 않고 대진표 화면으로 안내한다', async () => {
    const rounds: [string, string, string, string, string] = ['six-a', 'six-b', 'six-c', 'semi', 'final'];
    const fixtures: V1TournamentDetail['fixtures'] = rounds.map((id, index) => ({
      id, groupId: null, round: index < 3 ? '6강' : index === 3 ? '준결승' : '결승',
      fixtureNumber: index + 1, legNumber: 1, scheduledAt: null, venue: null,
      status: 'scheduled', liveStatus: 'scheduled',
      homeRegistrationId: null, awayRegistrationId: null,
      homeTeamId: null, awayTeamId: null, homeTeamName: 'TBD', awayTeamName: 'TBD',
      homeTeamLogoUrl: null, awayTeamLogoUrl: null, homeSlotLabel: null, awaySlotLabel: null, result: null, videos: [],
    }));
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ format: 'knockout', status: 'in_progress', bracketPublishedAt: '2026-10-28T00:00:00Z',
        teamCount: 6, sixTeamMode: true, sixTeamBracket: { rounds, bye: null, winners: {}, manual: false, needsReview: false }, fixtures }),
      isPending: false, isError: false, error: null, refetch: vi.fn(),
    });
    const { container } = render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.queryByRole('region', { name: '6강부터 결승까지 대진' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /결승 직행/ })).not.toBeInTheDocument();
    expect(container.querySelector('[data-connected-bracket-wide="true"]')).toBeNull();
    expect(container.querySelector('a[href="/tournaments/tournament-1/bracket"]')).not.toBeNull();
  });

  it.each(['in_progress', 'completed'] as const)('리그 %s 상세에서 저장된 대표 이미지를 본문에 표시한다', async (status) => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status, coverImageUrl: '/uploads/leagues/cover.webp' }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    const { container } = render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    const image = queryImageBySrc(container, '/uploads/leagues/cover.webp');
    expect(image).not.toBeNull();
    expect(image).toHaveAttribute('alt', '테스트 대회 대표 이미지');
    expect(image).toHaveClass('object-contain');
  });

  it('MD-QA #197: 리그 상세가 신청·일정·문의·진행 안내에 리그 문구를 전달한다', async () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', status: 'open', entryFee: 10000,
        entryFeeConfigured: true, registrationDeadlineAt: '2099-01-01T00:00:00Z',
        scheduledAt: '2099-02-01T00:00:00Z', scheduledEndAt: '2099-03-01T00:00:00Z',
        rosterDeadlineAt: null }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    expect(await screen.findByText('이 리그는 팀 단위로 신청해요')).toBeInTheDocument();
    expect(screen.queryByText('2시간 내 입금 확인')).not.toBeInTheDocument();
    expect(screen.getAllByText('일정·방식은 현장 사정으로 바뀔 수 있어요.').length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: '리그 문의' })).toBeInTheDocument();
    const flow = screen.getByRole('region', { name: '리그 진행 방식' });
    expect(flow).toHaveTextContent('시즌 종료');
    expect(flow).not.toHaveTextContent('상금');
  });

  it('tracks tournament_view once the tournament detail loads', async () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });

    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith('tournament_view', { tournamentId: 'tournament-1' });
    });
    expect(trackEvent).toHaveBeenCalledTimes(1);
  });

  it('does not track tournament_view while the tournament is still loading', () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('keeps the shared application contract in a regular-league rail without tournament capacity facts', async () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      // 2026-10-27: 리그도 접수 중(open)일 때만 신청 레일이 있다.
      data: makeTournament({
        status: 'open',
        kind: 'regular_league',
        entryFeeConfigured: false,
        registrationDeadlineAt: '2099-08-10T14:59:00.000Z',
        confirmedCount: 8,
        teamCount: 8,
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    const rail = screen.getByRole('complementary', { name: '리그 참가 신청' });
    expect(within(rail).getByRole('link', { name: '참가 신청하기' })).toHaveAttribute(
      'href', '/tournaments/tournament-1/my',
    );
    expect(within(rail).queryByText('정원')).not.toBeInTheDocument();
    expect(within(rail).queryByText('참가비')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: '참가 신청' })).not.toBeInTheDocument();
  });

  describe('참가비 표시 — 설정된 리그만 그린다', () => {
    function renderTournament(overrides: Partial<V1TournamentDetail>) {
      tournamentApiMocks.useV1Tournament.mockReturnValue({
        data: makeTournament(overrides),
        isLoading: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    }

    it.each([
      ['신청 접수 중', 'open'],
      ['진행 중', 'in_progress'],
    ] as const)('미설정 리그(%s)는 화면 어디에도 참가비와 "무료"를 그리지 않는다', async (_label, status) => {
      renderTournament({ kind: 'regular_league', status, entryFee: 0, entryFeeConfigured: false });

      await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
      expect(screen.queryByText('참가비')).not.toBeInTheDocument();
      expect(screen.queryByText('무료')).not.toBeInTheDocument();
    });

    it('설정된 리그는 0원이면 "무료", 금액이 있으면 금액을 그린다', async () => {
      renderTournament({ kind: 'regular_league', status: 'open', entryFee: 0, entryFeeConfigured: true });
      await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
      expect(screen.getAllByText('참가비').length).toBeGreaterThan(0);
      expect(screen.getAllByText('무료').length).toBeGreaterThan(0);
    });

    it('설정된 유료 리그는 금액을 그린다', async () => {
      renderTournament({ kind: 'regular_league', status: 'open', entryFee: 50000, entryFeeConfigured: true });
      await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
      expect(screen.getAllByText('50,000원').length).toBeGreaterThan(0);
      expect(screen.queryByText('무료')).not.toBeInTheDocument();
    });

    it('대조군: 대회는 참가비를 그대로 그린다 (무료·유료)', async () => {
      renderTournament({ kind: 'regular_tournament', status: 'open', entryFee: 20000, entryFeeConfigured: true });
      await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
      expect(screen.getAllByText('20,000원').length).toBeGreaterThan(0);
    });
  });
});

// 벤치마크 감사(P0 ①): "참가 전 꼭 확인해 주세요" 체크리스트의 고정 문구("환불 불가" 등)와
// 운영자가 대회별로 쓰는 refundPolicyText가 같은 화면에서 서로 다른 말을 했다 — 운영자
// 정책이 있으면 그 항목들을 빼고, 없으면 고정문구가 fallback으로 남는다(2026-09-15 사용자 결정).
describe('TournamentDetailPageClient — 참가 전 유의사항과 환불 정책의 모순 해소', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [] });
    tournamentApiMocks.useV1Reviews.mockReturnValue({
      data: undefined,
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    });
  });

  it('운영자가 환불 정책을 직접 썼으면 고정 환불 문구(환불 불가·주최 취소·대회 연기)는 빠지고 운영자 문구만 보인다', async () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ refundPolicyText: '경기 시작 48시간 전까지 100% 환불, 24시간 전까지 50% 환불됩니다.' }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getByText(/경기 시작 48시간 전까지 100% 환불/)).toBeInTheDocument();
    expect(screen.queryByText('환불 불가')).not.toBeInTheDocument();
    expect(screen.queryByText('주최 취소')).not.toBeInTheDocument();
    expect(screen.queryByText('대회 연기')).not.toBeInTheDocument();
    // 환불이 아니라 자격 문제인 항목은 운영자 정책과 무관하게 그대로 남는다(모바일+데스크톱 두 사본).
    expect(screen.getAllByText('노쇼 실격').length).toBeGreaterThan(0);
  });

  it('운영자가 환불 정책을 안 썼으면 기존 고정 문구가 그대로 fallback으로 남는다', async () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      // 환불 문구는 돈을 받는 대회 얘기다 — 무료 대회는 아래 MD-QA #170 테스트가 본다.
      data: makeTournament({ refundPolicyText: null, entryFee: 20000 }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    // 모바일 하단 카드가 데스크톱 클래스 은닉과 무관하게 jsdom에는 항상 그려지므로,
    // 존재 자체(개수 ≥1)만 본다 — 이 테스트의 관심사는 fallback이 여전히 나오는가다.
    expect(screen.getAllByText('환불 불가').length).toBeGreaterThan(0);
    expect(screen.getAllByText('주최 취소').length).toBeGreaterThan(0);
    expect(screen.getAllByText('대회 연기').length).toBeGreaterThan(0);
  });

  // MD-QA #170: 무료 대회에도 "참가비 입금 완료 후 확정"·"환불 불가" 안내가 그대로 보였다.
  it('무료 대회는 입금·환불 문구 없이 확인·노쇼 안내만 남긴다', async () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ refundPolicyText: null, entryFee: 0 }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.queryByText('환불 불가')).not.toBeInTheDocument();
    expect(screen.queryByText(/참가비 입금/)).not.toBeInTheDocument();
    expect(screen.getAllByText('운영진 확인 후 참가가 확정돼요.').length).toBeGreaterThan(0);
    expect(screen.getAllByText('노쇼 시 실격 처리돼요.').length).toBeGreaterThan(0);
  });
});

// alpha 실측(2026-09-24): 데스크톱 "대회 목록으로" 헤더 링크가 항상 href="/tournaments"로
// 고정돼 있었다 — 홈/활동기록 등 어디서 들어왔든 뒤로가기가 전체 대회 목록으로만
// 나갔다(MD-QA #15 후속).
describe('TournamentDetailPageClient — 뒤로가기 목적지', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [] });
    tournamentApiMocks.useV1Reviews.mockReturnValue({
      data: undefined,
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => __resetNavigationHistoryForTests());

  it('다른 화면에서 들어오면 그 화면으로 돌아간다', async () => {
    enterFrom('/home', '/tournaments/tournament-1');

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/home');
  });

  it('공유 링크로 바로 열면 전체 대회 목록으로 돌아간다', async () => {
    openColdTab('/tournaments/tournament-1');

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/tournaments');
  });

  it('다른 화면에서 들어와도 대진·결과·내 신청 링크에는 출처 꼬리가 붙지 않는다', async () => {
    enterFrom('/home', '/tournaments/tournament-1');

    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    const childLinks = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => /^\/tournaments\/tournament-1\/(bracket|results|my)/.test(href));
    expect(childLinks.length).toBeGreaterThan(0);
    childLinks.forEach((href) => expect(href).not.toContain('from='));
  });
});

describe('TournamentDetailPageClient — 우리 팀 참가 카드(Task 180 R-1 A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.setItem('teameet.v1.userId', 'captain');
    tournamentApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament(), isPending: false, isError: false, error: null, refetch: vi.fn() });
    tournamentApiMocks.useV1Reviews.mockReturnValue({ data: undefined, isError: false, isPending: false, isFetching: false, refetch: vi.fn() });
    tournamentApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [{ teamId: 'team-a', role: 'owner', name: '마포 FC', logoUrl: null, sport: { sportId: 'sport-futsal', code: 'futsal', name: '풋살' } }] }, isPending: false } as never);
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('신청이 있으면 제목 아래에서 참가 명단 화면으로 바로 보낸다', async () => {
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({
      data: [{ id: 'reg-1', teamId: 'team-a', teamName: '마포 FC', status: 'confirmed', rosterLockedAt: null, rosterDeadlineOverrideAt: null, playerCount: 7 }],
    });
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    const title = await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    const heading = await screen.findByRole('heading', { level: 2, name: '우리 팀 참가' });
    expect(title.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('link', { name: '마포 FC 참가 선수 관리' })).toHaveAttribute(
      'href',
      '/tournaments/tournament-1/registrations/reg-1/roster',
    );
  });

  it('기존 참가 카드와 다른 팀 신청 입구를 함께 표시한다', async () => {
    tournamentApiMocks.useV1MyTeams.mockReturnValue({ data: { items: [
      { teamId: 'team-a', role: 'owner', name: '마포 FC', logoUrl: null, sport: { sportId: 'sport-futsal' } },
      { teamId: 'team-b', role: 'owner', name: '마포 2군', logoUrl: null, sport: { sportId: 'sport-futsal' } },
    ] }, isPending: false } as never);
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [
      { id: 'reg-1', teamId: 'team-a', teamName: '마포 FC', status: 'confirmed', rosterLockedAt: null, rosterDeadlineOverrideAt: null, playerCount: 7 },
    ] });
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    expect(await screen.findByRole('link', { name: '다른 팀으로 신청하기' })).toHaveAttribute(
      'href', '/tournaments/tournament-1/my',
    );
    expect(screen.getByRole('link', { name: '마포 FC 참가 선수 관리' })).toBeInTheDocument();
  });

  it('신청이 없으면 카드가 없다', async () => {
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [] });
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.queryByRole('heading', { name: '우리 팀 참가' })).not.toBeInTheDocument();
  });

  it('전체 신청 목록을 셸 CTA로 전달해 운영 중인 확정 팀의 다음 시즌 신청으로 연결한다', async () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind: 'regular_league', format: 'league', status: 'completed' }),
      isPending: false, isError: false, error: null, refetch: vi.fn(),
    });
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [
      { id: 'reg-b', teamId: 'team-b', status: 'confirmed' },
      { id: 'reg-a', teamId: 'team-a', status: 'confirmed' },
    ] });
    const get = vi.mocked(v1Get);
    const originalGet = get.getMockImplementation()!;
    get.mockImplementation((path, ...args) => path === '/league-matches/tournament-1'
      ? Promise.resolve({ nextRound: { leagueId: 'next-league', registrationOpen: true } })
      : originalGet(path, ...args));
    function FloatingCTA() {
      const shell = useShellOverrideForRoute('/tournaments/tournament-1');
      return <>{shell.floatingSlot}</>;
    }
    try {
      render(<><TournamentDetailPageClient tournamentId="tournament-1" /><FloatingCTA /></>);
      // 모바일 셸 CTA와 데스크톱 우측 레일(끝난 리그도, 2026-11-04) 둘 다 같은 신청으로 잇는다.
      const links = await screen.findAllByRole('link', { name: '다음 시즌 재참가 신청' });
      expect(links).toHaveLength(2);
      for (const link of links) expect(link).toHaveAttribute('href', '/tournaments/next-league/apply?team=team-a');
    } finally {
      get.mockImplementation(originalGet);
    }
  });

  // MD-QA #209: 공지는 정규 대회에만 있다 — 리그 상세가 참가자 공지를 부르면 404 가 콘솔에 찍혔다.
  it.each([['regular_league', 0], ['regular_tournament', 1]] as const)('%s 참가자 공지 조회 %s번', async (kind, calls) => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind }), isPending: false, isError: false, error: null, refetch: vi.fn(),
    });
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [{ id: 'reg-a', teamId: 'team-a', status: 'confirmed' }] });
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    await waitFor(() => expect(vi.mocked(v1Get).mock.calls.filter(([path]) => path.endsWith('/announcements/me'))).toHaveLength(calls));
  });
});

describe('TournamentDetailPageClient — 리그 방식 일정', () => {
  function renderLeagueFormat(overrides: Partial<V1TournamentDetail>) {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ status: 'in_progress', format: 'league', ...overrides }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);
  }

  const tournamentFixture = {
    id: 'fx-1',
    groupId: 'group-1',
    round: '리그 1라운드',
    fixtureNumber: 1,
    legNumber: 1,
    status: 'scheduled',
    scheduledAt: '2099-10-09T01:00:00.000Z',
    venue: null,
    liveStatus: 'scheduled',
    homeRegistrationId: 'reg-1',
    homeTeamId: 'team-1',
    homeTeamName: '성수 FC',
    homeTeamLogoUrl: null,
    awayRegistrationId: 'reg-2',
    awayTeamId: 'team-2',
    awayTeamName: '마포 FC',
    awayTeamLogoUrl: null,
    result: null,
    videos: [],
  } as unknown as V1TournamentDetail['fixtures'][number];

  it('리그 방식 일반 대회는 대회 축 경기를 일정으로 그린다 (leagueFixtures 는 비어 있다)', async () => {
    renderLeagueFormat({
      kind: 'regular_tournament',
      groups: [{ id: 'group-1', name: 'BUFF 리그', phase: 'group', sortOrder: 0, advanceCount: null, groupTeams: [], standings: [], qualification: null }],
      fixtures: [tournamentFixture],
      leagueFixtures: [],
    });

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getByText('성수 FC')).toBeInTheDocument();
    expect(screen.getByText('마포 FC')).toBeInTheDocument();
    expect(screen.queryByText('아직 등록된 경기가 없어요')).not.toBeInTheDocument();
  });

  it('단계형 대회는 진행 방식이 league 여도 통합 순위·경기 구역을 그리지 않는다', async () => {
    renderLeagueFormat({
      kind: 'regular_tournament',
      groups: [{ id: 'group-1', name: 'A조', phase: 'group', sortOrder: 0, advanceCount: null, groupTeams: [], standings: [], qualification: null }],
      fixtures: [{ ...tournamentFixture, status: 'completed', liveStatus: 'ended' }],
      leagueFixtures: [],
      stagePlan: { version: 1, stages: [{ key: 'preliminary', name: '예선', pools: [{ key: 'a', name: 'A조', format: 'league', capacity: 4, legs: 1, sources: [] }] }] },
    });

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.queryByText('일정 · 대진')).not.toBeInTheDocument();
    expect(screen.queryByText('성수 FC')).not.toBeInTheDocument();
    expect(screen.queryByText('아직 순위가 없어요')).not.toBeInTheDocument();
  });

  it('대조군: 경기가 없는 리그 방식 대회는 빈 상태 안내를 그린다', async () => {
    renderLeagueFormat({ kind: 'regular_tournament', fixtures: [], leagueFixtures: [] });

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getByText('아직 등록된 경기가 없어요')).toBeInTheDocument();
  });

  it('대조군: 정규 리그는 리그 축 경기(leagueFixtures)로 일정을 그린다', async () => {
    renderLeagueFormat({
      kind: 'regular_league',
      fixtures: [],
      leagueFixtures: [
        {
          teamMatchId: 'tm-1',
          title: '리그 1라운드',
          homeTeamId: 'team-1',
          awayTeamId: 'team-2',
          startAt: '2099-10-09T01:00:00.000Z',
          placeName: '서울 풋살장',
          status: 'matched',
        },
      ],
    });

    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getByText('서울 풋살장')).toBeInTheDocument();
    expect(screen.queryByText('아직 등록된 경기가 없어요')).not.toBeInTheDocument();
  });
});

describe('TournamentDetailPageClient — 대회 종류별 진행 안내', () => {
  const tournamentLeagueSteps = [
    ['풀리그', '모든 팀이 서로 맞붙어요.'],
    ['순위 집계', '승점으로 순위를 가리고, 동점이면 대회가 정한 순서(맞대결·득실차 등)로 가려요.'],
    ['시상', '최종 순위에 따라 상금과 순위를 시상해요.'],
  ] as const;
  const seasonLeagueSteps = [
    ['풀리그', '모든 팀이 서로 맞붙어요.'],
    ['순위 집계', '승점순, 같으면 골득실 → 다득점 → 승자승 → 최소 실점이에요.'],
    ['시즌 종료', '확정 결과로 최종 순위를 정해요.'],
  ] as const;
  const groupSteps = [
    ['조별 리그', '같은 조 팀끼리 돌아가며 맞붙어 조 안에서 순위를 가려요.'],
    ['결선 진출', '각 조 상위 팀이 결선 토너먼트에 올라가요.'],
    ['결선 토너먼트', '단계를 거쳐 결승에서 우승팀을 가려요. 부전승 팀은 바로 다음 단계로 가요.'],
  ] as const;
  const knockoutSteps = [
    ['대진 편성', '참가 팀을 토너먼트 대진표에 배치해요.'],
    ['토너먼트', '단판 승부로 이긴 팀만 다음 라운드에 올라가요.'],
    ['결승 · 시상', '마지막까지 이긴 팀이 우승해요. 3·4위전도 함께 진행돼요.'],
  ] as const;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [] });
    tournamentApiMocks.useV1MyTeams.mockReturnValue({ data: undefined, isPending: true });
    tournamentApiMocks.useV1Reviews.mockReturnValue({
      data: undefined, isError: false, isPending: false, isFetching: false, refetch: vi.fn(),
    });
  });

  it.each([
    { condition: '리그 방식 단발 대회', kind: 'regular_tournament', format: 'league', steps: tournamentLeagueSteps, formatLabel: '리그 방식 (풀리그)' },
    { condition: '종류가 비어 있는 리그 방식 단발 대회', kind: null, format: 'league', steps: tournamentLeagueSteps, formatLabel: '리그 방식 (풀리그)' },
    { condition: '리그 형식 정규 시즌', kind: 'regular_league', format: 'league', steps: seasonLeagueSteps, formatLabel: '리그 방식 (풀리그)' },
    { condition: '조별 형식 거울 행인 정규 시즌', kind: 'regular_league', format: 'group_knockout', steps: seasonLeagueSteps, formatLabel: '리그 방식 (풀리그)' },
    { condition: '토너먼트 형식 거울 행인 정규 시즌', kind: 'regular_league', format: 'knockout', steps: seasonLeagueSteps, formatLabel: '리그 방식 (풀리그)' },
    { condition: '조별 리그 후 토너먼트 단발 대회', kind: 'regular_tournament', format: 'group_knockout', steps: groupSteps, formatLabel: '조별 리그 후 토너먼트' },
    { condition: '종류가 비어 있는 조별 리그 후 토너먼트', kind: null, format: 'group_knockout', steps: groupSteps, formatLabel: '조별 리그 후 토너먼트' },
    { condition: '토너먼트 단발 대회', kind: 'regular_tournament', format: 'knockout', steps: knockoutSteps, formatLabel: '토너먼트 (단판 승부)' },
    { condition: '종류가 비어 있는 토너먼트', kind: null, format: 'knockout', steps: knockoutSteps, formatLabel: '토너먼트 (단판 승부)' },
  ] as const)('$condition의 실제 상세 안내를 선택해요', async ({ kind, format, steps, formatLabel }) => {
    // Given: API가 구분하는 대회 종류와 진행 방식을 실제 상세에 전달해요.
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ kind, format }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });

    // When: 참가자가 읽는 상세 페이지를 렌더해요.
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);

    // Then: 리그와 대회를 구분하고 존재하지 않는 주차·상금을 약속하지 않아요.
    const flow = within(await screen.findByRole('region', { name: kind === 'regular_league' ? '리그 진행 방식' : '대회 진행 방식' }));
    expect(flow.getByText(formatLabel, { exact: true })).toBeInTheDocument();
    expect(flow.getAllByRole('listitem')).toHaveLength(3);
    steps.forEach(([title, body]) => {
      expect(flow.getByText(title, { exact: true })).toBeInTheDocument();
      expect(flow.getByText(body, { exact: true })).toBeInTheDocument();
    });
    expect(flow.queryByText(/시즌 주차 수/)).not.toBeInTheDocument();
  });
});

describe('TournamentDetailPageClient — 신청 마감은 시각까지 보여요', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [] });
    tournamentApiMocks.useV1Reviews.mockReturnValue({
      data: undefined, isError: false, isPending: false, isFetching: false, refetch: vi.fn(),
    });
  });

  function renderWithDeadline(overrides: Partial<V1TournamentDetail>) {
    tournamentApiMocks.useV1Tournament.mockReturnValue({
      data: makeTournament({ registrationDeadlineAt: '2099-08-10T14:59:00.000Z', ...overrides }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    render(<TournamentDetailPageClient tournamentId="tournament-1" />);
  }

  it('대회 상세의 신청 마감 행이 KST 시각까지 적혀요', async () => {
    renderWithDeadline({ kind: 'regular_tournament', status: 'open' });
    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getAllByText('2099년 8월 10일 (월) 오후 11:59').length).toBeGreaterThan(0);
  });

  // 리그 기간은 날짜만 저장한다(UTC 자정) — 시각을 붙이면 '09:00'이 보였다(MD-QA #196).
  it.each(['open', 'completed'] as const)('리그(%s) 일정은 날짜만 적고 시각을 붙이지 않아요', async (status) => {
    renderWithDeadline({ kind: 'regular_league', status, scheduledAt: '2099-11-14T00:00:00.000Z', scheduledEndAt: '2099-12-12T00:00:00.000Z' });
    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getAllByText('11/14 (토)~12/12 (토)').length).toBeGreaterThan(0);
    expect(screen.queryByText(/09:00/)).not.toBeInTheDocument();
  });

  it('대조군: 대회 일정은 개최 시각까지 적어요', async () => {
    renderWithDeadline({ kind: 'regular_tournament', status: 'open', scheduledAt: '2099-11-14T01:00:00.000Z', scheduledEndAt: '2099-11-14T09:00:00.000Z' });
    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    expect(screen.getAllByText('11/14 (토) 10:00~18:00').length).toBeGreaterThan(0);
  });

  it('리그 데스크톱 레일의 신청 마감도 시각까지 적혀요', async () => {
    renderWithDeadline({ kind: 'regular_league', status: 'open' });
    await screen.findByRole('heading', { level: 1, name: '테스트 대회' });
    const rail = screen.getByRole('complementary', { name: '리그 참가 신청' });
    expect(within(rail).getByText('신청 마감 2099년 8월 10일 (월) 오후 11:59')).toBeInTheDocument();
  });
});

describe('대회 상세 이미지 표시', () => {
  beforeEach(() => {
    tournamentApiMocks.useV1MyRegistrations.mockReturnValue({ data: [] });
    tournamentApiMocks.useV1Reviews.mockReturnValue({ data: { items: [], summary: { totalCount: 0, averageRating: null } }, isPending: false });
  });
  it.each(['open', 'completed'] as const)('%s 상세는 사진을 표시하고 숨기면 영역까지 제거한다', (status) => {
    const data = makeTournament({ status, coverImageUrl: '/uploads/detail.webp', listImageUrl: '/uploads/list.webp', showDetailImage: true });
    tournamentApiMocks.useV1Tournament.mockReturnValue({ data, isPending: false, isError: false });
    const view = render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    expect(queryImageBySrc(view.container, '/uploads/detail.webp')).toBeInTheDocument();
    data.showDetailImage = false;
    view.rerender(<QueryClientProvider client={new QueryClient()}><TournamentDetailPageClient tournamentId="tournament-1" /></QueryClientProvider>);
    expect(queryImageBySrc(view.container, '/uploads/detail.webp')).not.toBeInTheDocument();
    expect(view.container.querySelector('.aspect-video')).not.toBeInTheDocument();
  });
  it.each(['open', 'completed'] as const)('%s 상세는 업로드가 없으면 종목 공통 그림 칸을 만들지 않고 제목 블록이 첫 줄이에요', (status) => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ status, showDetailImage: true }), isPending: false, isError: false });
    const view = render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    expect(view.container.querySelector('.tm-campaign-media-fallback')).not.toBeInTheDocument();
    expect(view.container.querySelector('.aspect-video')).not.toBeInTheDocument();
    expect(view.container.querySelector('img[alt$="대표 이미지"]')).not.toBeInTheDocument();
    const section = screen.getByRole('region', { name: '대회 기본 정보' });
    expect(within(section.firstElementChild as HTMLElement).getByRole('heading', { level: 1, name: '테스트 대회' })).toBeInTheDocument();
  });
  it('저장된 사진이 깨져 못 불러오면 종목 그림으로 바꾸지 않고 사진 칸째 사라진다', () => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ coverImageUrl: '/uploads/broken.webp', showDetailImage: true }), isPending: false, isError: false });
    const view = render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    const photo = queryImageBySrc(view.container, '/uploads/broken.webp');
    expect(photo).toBeInTheDocument();
    fireEvent.error(photo as HTMLImageElement);
    expect(queryImageBySrc(view.container, '/uploads/broken.webp')).not.toBeInTheDocument();
    expect(view.container.querySelector('.tm-campaign-media-fallback')).not.toBeInTheDocument();
    expect(view.container.querySelector('.aspect-video')).not.toBeInTheDocument();
  });
  it.each([
    { status: 'in_progress', expected: '0px' },
    { status: 'open', expected: 'var(--spacing-3)' },
  ] as const)('$status · 사진이 깨지면 제목 위 여백도 사진이 없을 때($expected)와 같아져요', ({ status, expected }) => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ status, coverImageUrl: '/uploads/broken.webp', showDetailImage: true }), isPending: false, isError: false });
    const view = render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    const section = screen.getByRole('region', { name: '대회 기본 정보' });
    expect(section.style.marginTop).toBe('20px');
    fireEvent.error(queryImageBySrc(view.container, '/uploads/broken.webp') as HTMLImageElement);
    expect(section.style.marginTop).toBe(expected);
  });
  // 제목 블록은 위 요소에서 20px 아래에서 시작한다. 진입 줄은 아래 여백(12px)+본문 상단 여백(8px)이 이미 그만큼이라 더하지 않는다.
  it.each([
    { status: 'in_progress', cover: null, expected: '0px', entryRow: true },
    { status: 'open', cover: null, expected: 'var(--spacing-3)', entryRow: false },
    { status: 'in_progress', cover: '/uploads/detail.webp', expected: '20px', entryRow: true },
    { status: 'open', cover: '/uploads/detail.webp', expected: '20px', entryRow: false },
  ] as const)('$status · 사진 $cover 일 때 제목 블록 위 여백은 $expected', ({ status, cover, expected, entryRow }) => {
    tournamentApiMocks.useV1Tournament.mockReturnValue({ data: makeTournament({ status, coverImageUrl: cover, showDetailImage: true }), isPending: false, isError: false });
    const view = render(<TournamentDetailPageClient tournamentId="tournament-1" />);
    expect(Boolean(view.container.querySelector('.tm-tournament-detail-entry'))).toBe(entryRow);
    expect(screen.getByRole('region', { name: '대회 기본 정보' }).style.marginTop).toBe(expected);
  });
});
