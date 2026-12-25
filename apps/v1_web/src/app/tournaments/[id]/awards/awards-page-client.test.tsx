import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializePrizeRows } from '@/lib/prize-breakdown';
import { trackEvent } from '@/lib/analytics';
import type { V1LeagueOverallStandingsResponse, V1TournamentDetail, V1TournamentFixture } from '@/types/api';
import type { V1LeaguePlayerRecordRow } from '@/types/league-match';
import type { PublicTournamentPlayerRecordRow } from '@/components/public-game-records/types';
import { useShellOverrideForRoute } from '@/components/v1-ui/shell-override';
import { namedFinalGroups, type NamedFinalSpec } from '@/test/named-final-groups';
import { AwardsPageClient, ReviewFormModal } from './awards-page-client';

const { v1GetMock } = vi.hoisted(() => ({ v1GetMock: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  v1Get: v1GetMock,
}));
// 다조·거울 리그가 아닌 기존 테스트들은 이 API를 호출하는지 신경 쓰지 않으므로,
// 항상 빈 응답을 기본값으로 둔다(호출돼도 top3:[]·championCount:1로 기존 동작과 동일).
const emptyOverallStandings: V1LeagueOverallStandingsResponse = {
  standings: [],
  progress: { total: 0, played: 0, remaining: 0, percent: 0 },
  magicNumber: null,
  recalculatedAt: null,
  champions: [],
  tieBreakGroups: [],
};
v1GetMock.mockResolvedValue(emptyOverallStandings);

function overallStandingsWithChampion(teamId: string, teamName: string): V1LeagueOverallStandingsResponse {
  return {
    standings: [
      { teamId, teamName, position: 1, points: 3, wins: 1, draws: 0, losses: 0, goalsFor: 3, goalsAgainst: 0 },
    ],
    progress: { total: 1, played: 1, remaining: 0, percent: 100 },
    magicNumber: null,
    recalculatedAt: null,
    champions: [{ teamId, teamName, teamLogoUrl: null }],
    tieBreakGroups: [],
  };
}

const awardsApiMocks = vi.hoisted(() => ({
  useV1Tournament: vi.fn(),
  useV1LeagueMatchPlayerRecords: vi.fn((_leagueId: string) => ({
    data: {
      leagueId: 'tournament-1',
      goals: [] as V1LeaguePlayerRecordRow[],
      assists: [] as V1LeaguePlayerRecordRow[],
    },
    isLoading: false,
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  })),
  usePublicTournamentPlayerRecords: vi.fn((_tournamentId: string, _options?: { enabled?: boolean }) => ({
    data: { goals: [] as PublicTournamentPlayerRecordRow[], assists: [] as PublicTournamentPlayerRecordRow[] },
    isLoading: false,
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  })),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...awardsApiMocks,
}));

vi.mock('@/components/public-game-records/use-public-game-records', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/public-game-records/use-public-game-records')>()),
  usePublicTournamentPlayerRecords: (tournamentId: string, options?: { enabled?: boolean }) =>
    awardsApiMocks.usePublicTournamentPlayerRecords(tournamentId, options),
}));

vi.mock('@/lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/tournaments/tournament-1/awards',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function makeCompletedTournament(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
  return {
    id: 'tournament-1',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 대회',
    status: 'completed',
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

describe('AwardsPageClient — 존재하는 결선 시상대', () => {
  function finishedFixture(round: string, home: string, away: string): V1TournamentFixture {
    return {
      id: round, groupId: null, round, fixtureNumber: 1, legNumber: 1,
      scheduledAt: null, venue: null, status: 'completed', liveStatus: 'ended',
      homeRegistrationId: 'home', homeTeamId: 'home', homeTeamName: home, homeTeamLogoUrl: null,
      awayRegistrationId: 'away', awayTeamId: 'away', awayTeamName: away, awayTeamLogoUrl: null,
      homeSlotLabel: null, awaySlotLabel: null, videos: [],
      result: { homeScore: 2, awayScore: 1, hasPenalty: false, homePenaltyScore: null,
        awayPenaltyScore: null, note: null, recordedAt: '2026-10-28T00:00:00Z', goals: [] },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    v1GetMock.mockResolvedValue(emptyOverallStandings);
  });

  it('끝난 대회에 개인 어워드가 없으면 「집계 중」이 아니라 아직 발표되지 않았다고 알린다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ fixtures: [finishedFixture('final', '우승팀', '준우승팀')] }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    render(<AwardsPageClient tournamentId="tournament-1" />);
    expect(screen.getByText(/개인 어워드는\s*아직 발표되지 않았어요/)).toBeInTheDocument();
    expect(screen.queryByText(/집계 중이에요/)).not.toBeInTheDocument();
  });

  it('3·4위전이 없으면 우승·준우승만 표시하고 빈 3위 단상을 만들지 않는다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ fixtures: [finishedFixture('final', '우승팀', '준우승팀')] }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    const podium = screen.getByLabelText('최종 시상대');
    expect(within(podium).getByText('우승팀')).toBeInTheDocument();
    expect(within(podium).getByText('준우승팀')).toBeInTheDocument();
    expect(within(podium).queryByText('—')).not.toBeInTheDocument();
    expect(podium.querySelector('.tm-awards-podium-3')).not.toBeInTheDocument();
  });

  it('3·4위전 결과가 있으면 실제 3위 팀을 표시한다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ fixtures: [
        finishedFixture('final', '우승팀', '준우승팀'),
        finishedFixture('third_place', '3위팀', '4위팀'),
      ] }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    const podium = screen.getByLabelText('최종 시상대');
    expect(within(podium).getByText('3위팀')).toBeInTheDocument();
    expect(within(podium).queryByText('4위팀')).not.toBeInTheDocument();
  });

});

describe('AwardsPageClient GA events', () => {
  const originalShare = navigator.share;
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.clearAllMocks();
    awardsApiMocks.usePublicTournamentPlayerRecords.mockReturnValue({
      data: { goals: [], assists: [] },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    awardsApiMocks.useV1LeagueMatchPlayerRecords.mockReturnValue({
      data: {
        leagueId: 'tournament-1',
        goals: [] as V1LeaguePlayerRecordRow[],
        assists: [] as V1LeaguePlayerRecordRow[],
      },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'share', { value: originalShare, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true });
  });

  it('tracks tournament_share with channel=native_share when the Web Share API is available', () => {
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    fireEvent.click(screen.getByRole('button', { name: '결과 공유' }));

    expect(trackEvent).toHaveBeenCalledWith('tournament_share', { channel: 'native_share' });
    expect(shareMock).toHaveBeenCalled();
  });

  it('tracks tournament_share with channel=clipboard when the Web Share API is unavailable', () => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: writeTextMock }, configurable: true });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    fireEvent.click(screen.getByRole('button', { name: '결과 공유' }));

    expect(trackEvent).toHaveBeenCalledWith('tournament_share', { channel: 'clipboard' });
    expect(writeTextMock).toHaveBeenCalled();
  });

  it('keeps the two actions, review section, and flow link without the retention promotion card', () => {
    const { container } = render(<AwardsPageClient tournamentId="tournament-1" />);

    expect(container.querySelector('.tm-retention-card')).toBeNull();
    expect(screen.queryByText('다음 대회도 함께해요 🎉')).not.toBeInTheDocument();
    expect(screen.queryByText(/팀밋 대회에서 새로운 팀을 만나고/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '다른 대회 보기' })).toHaveAttribute('href', '/tournaments');
    expect(screen.getByRole('button', { name: '결과 공유' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '참가팀 후기' })).toBeInTheDocument();
    expect(screen.getByText('아직 등록된 후기가 없어요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '최종결과로 이동' })).toHaveAttribute(
      'href',
      '/tournaments/tournament-1/results',
    );
  });
});

describe('AwardsPageClient — regular league player records endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    awardsApiMocks.usePublicTournamentPlayerRecords.mockReturnValue({
      data: { goals: [], assists: [] },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ kind: 'regular_league' }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    awardsApiMocks.useV1LeagueMatchPlayerRecords.mockReturnValue({
      data: {
        leagueId: 'tournament-1',
        goals: [{ userId: 'user-1', nickname: '리그 득점자', goals: 3, assists: 0 }],
        assists: [{ userId: 'user-2', nickname: '리그 도움자', goals: 0, assists: 2 }],
      },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('uses the league player-records query and does not enable the tournament query', async () => {
    v1GetMock.mockResolvedValueOnce(overallStandingsWithChampion('league-team', '리그 챔피언'));
    render(<AwardsPageClient tournamentId="tournament-1" />);

    expect(awardsApiMocks.useV1LeagueMatchPlayerRecords).toHaveBeenCalledWith('tournament-1');
    expect(awardsApiMocks.usePublicTournamentPlayerRecords).toHaveBeenCalledWith('tournament-1', { enabled: false });
    expect(screen.getByText('리그 득점자')).toBeInTheDocument();
    expect(screen.queryByText('리그 도움자')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '도움 순위' })).not.toBeInTheDocument();
    expect(await screen.findByText('리그 챔피언', { selector: '.tm-awards-podium-name' })).toBeInTheDocument();
  });
});

describe('AwardsPageClient — 개인 기록 프로필 링크(MD-QA #15)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    awardsApiMocks.useV1LeagueMatchPlayerRecords.mockReturnValue({
      data: {
        leagueId: 'tournament-1',
        goals: [{ userId: 'league-scorer', nickname: '리그 득점자', goals: 3, assists: 0 }],
        assists: [{ userId: 'league-assister', nickname: '리그 도움자', goals: 0, assists: 2 }],
      },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    // 일반 대회 행은 서버가 profileHref를 bare `/users/:id` 로 내려준다.
    awardsApiMocks.usePublicTournamentPlayerRecords.mockReturnValue({
      data: {
        goals: [{ userId: 'cup-scorer', nickname: '대회 득점자', profileHref: '/users/cup-scorer', goals: 4, assists: 0 }] as PublicTournamentPlayerRecordRow[],
        assists: [{ userId: 'cup-assister', nickname: '대회 도움자', profileHref: '/users/cup-assister', goals: 0, assists: 1 }] as PublicTournamentPlayerRecordRow[],
      },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it.each([
    ['일반 대회', undefined, ['cup-scorer']],
    ['정규 리그', 'regular_league', ['league-scorer']],
  ] as const)('%s 득점 랭킹 링크는 출처 꼬리 없는 프로필 주소이고 도움 순위는 표시하지 않는다', async (_label, kind, userIds) => {
    if (kind === 'regular_league') {
      v1GetMock.mockResolvedValueOnce(overallStandingsWithChampion('league-champion', '리그 우승팀'));
    }
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament(kind ? { kind } : {}),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AwardsPageClient tournamentId="tournament-1" />);

    if (kind === 'regular_league') {
      await screen.findByText('리그 우승팀', { selector: '.tm-awards-podium-name' });
    }

    const hrefs = screen
      .getAllByRole('link', { name: /공개 프로필 보기/ })
      .map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual(userIds.map((id) => `/users/${id}`));
    expect(screen.queryByRole('heading', { name: '도움 순위' })).not.toBeInTheDocument();
  });
});

/**
 * 정규 리그 거울 행(kind==='regular_league') 시상 페이지 회귀 테스트.
 *
 * `getTopThree`는 거울 행에서 `tournament.groups`·`fixtures`가 항상 []라 팀 수와 무관하게
 * 항상 빈 배열을 낸다. 결과 페이지는 이미 `isLeagueMirror` 라우팅으로 통합 순위 API를
 * 타지만, 이 페이지는 그 체크가 없어 단일 시즌 리그가 완료돼도 시상대가 계속 비어
 * 있었다(실사용자 발견, 2026-09-16). 아래는 그 라우팅 수정과, 라우팅이 뚫린 뒤 드러나는
 * 공동 우승 데이터 손실(포디움 `.find`, 상금란 `teamByPos`)을 함께 검증한다.
 */
describe('AwardsPageClient — 정규 리그 거울 행(kind=regular_league)의 시상대·상금', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    awardsApiMocks.usePublicTournamentPlayerRecords.mockReturnValue({
      data: { goals: [], assists: [] },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    awardsApiMocks.useV1LeagueMatchPlayerRecords.mockReturnValue({
      data: { leagueId: 'tournament-1', goals: [], assists: [] },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('renders a multi-group tournament podium from the tournament standings response', async () => {
    v1GetMock.mockResolvedValueOnce({
      standings: [{ ...overallStandingsWithChampion('team', 'Combined champion').standings[0],
        teamId: undefined, registrationId: 'registration-1' }],
      progress: emptyOverallStandings.progress,
      magicNumber: null,
      recalculatedAt: null,
    });
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ kind: 'regular_tournament', format: 'league',
        groups: namedFinalGroups([]) }),
      isLoading: false, isError: false,
    });
    const { container } = render(<AwardsPageClient tournamentId="tournament-1" />);
    await waitFor(() => expect(container).toHaveTextContent('Combined champion'));
  });

  it.each([null, 4])('팀 시상 기준 또는 직접 지정으로 공동 4위를 모두 표시한다 (%s)', async (manual) => {
    const standings = Array.from({ length: 6 }, (_, i) => ({
      ...overallStandingsWithChampion('team', '팀').standings[0],
      teamId: String(i + 1), teamName: `순위팀${i + 1}`, position: i + 1,
    }));
    v1GetMock.mockResolvedValueOnce({
      ...emptyOverallStandings, standings, tieBreakGroups: [{ teamIds: ['4', '5'], teamNames: ['순위팀4', '순위팀5'] }],
    });
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ kind: 'regular_league', finalRankingLimit: manual,
        prizeBreakdown: serializePrizeRows([{ label: manual ? '1위' : '공동 4위', category: '팀 시상', amount: '트로피' }]) }),
      isLoading: false, isError: false,
    });
    render(<AwardsPageClient tournamentId="tournament-1" />);
    const extra = within(await screen.findByRole('list', { name: '4위 이하 최종 순위' }));
    expect(extra.getByText('순위팀4')).toBeInTheDocument();
    expect(extra.getByText('순위팀5')).toBeInTheDocument();
    expect(extra.queryByText('순위팀6')).not.toBeInTheDocument();
  });

  it('단일 시즌 거울 행은 groups가 비어 있어도 통합 순위 API로 시상대를 채운다(라우팅 수정)', async () => {
    const overall: V1LeagueOverallStandingsResponse = {
      standings: [
        { teamId: 'team-1', teamName: '풋살크루', position: 1, points: 3, wins: 1, draws: 0, losses: 0, goalsFor: 3, goalsAgainst: 0 },
        { teamId: 'team-2', teamName: 'Tttt', position: 2, points: 0, wins: 0, draws: 0, losses: 1, goalsFor: 0, goalsAgainst: 3 },
      ],
      progress: { total: 1, played: 1, remaining: 0, percent: 100 },
      magicNumber: null,
      recalculatedAt: null,
      champions: [{ teamId: 'team-1', teamName: '풋살크루', teamLogoUrl: null }],
      tieBreakGroups: [],
    };
    v1GetMock.mockResolvedValueOnce(overall);
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ kind: 'regular_league', groups: [], fixtures: [] }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    await waitFor(() => expect(screen.getByText('풋살크루', { selector: '.tm-awards-podium-name' })).toBeInTheDocument());
    // caption은 "<strong>팀명</strong>, 우승을 축하드려요! 🎉" — 쉼표가 붙은 텍스트 노드라 정규식으로 부분 매칭한다.
    expect(screen.getByText(/우승을 축하드려요/)).toBeInTheDocument();
    expect(v1GetMock).toHaveBeenCalledWith('/tournaments/tournament-1/standings/overall');
  });

  /**
   * 실사용자 발견 결함(2026-09-16)과 같은 마포 레인저스 vs 풋살크루 완전 동률 재현
   * (results-page-client.test.tsx와 동일 데이터) — 라우팅이 뚫린 뒤에도 포디움이
   * `top3.find(pos===1)`로 하나만 집으면 공동 우승 팀 하나가 조용히 사라진다.
   */
  it('공동 우승이면 포디움 금메달 자리에 두 팀 이름을 함께 보여준다', async () => {
    const overall: V1LeagueOverallStandingsResponse = {
      standings: [
        { teamId: 'team-mapo', teamName: '마포 레인저스', position: 1, points: 1, wins: 0, draws: 1, losses: 0, goalsFor: 1, goalsAgainst: 1 },
        { teamId: 'team-futsal', teamName: '풋살크루', position: 2, points: 1, wins: 0, draws: 1, losses: 0, goalsFor: 1, goalsAgainst: 1 },
      ],
      progress: { total: 1, played: 1, remaining: 0, percent: 100 },
      magicNumber: null,
      recalculatedAt: null,
      champions: [
        { teamId: 'team-mapo', teamName: '마포 레인저스', teamLogoUrl: null },
        { teamId: 'team-futsal', teamName: '풋살크루', teamLogoUrl: null },
      ],
      tieBreakGroups: [{ teamIds: ['team-mapo', 'team-futsal'], teamNames: ['마포 레인저스', '풋살크루'] }],
    };
    v1GetMock.mockResolvedValueOnce(overall);
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ kind: 'regular_league', groups: [], fixtures: [] }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    await waitFor(() => expect(screen.getByText(/공동 우승이에요/)).toBeInTheDocument());
    expect(screen.getByText('마포 레인저스 · 풋살크루', { selector: '.tm-awards-podium-name' })).toBeInTheDocument();
  });

  it.each(['1위', '1등', '우승'])('공동 우승이면 %s 상금란에도 두 팀 이름을 함께 보여준다', async (label) => {
    const overall: V1LeagueOverallStandingsResponse = {
      standings: [
        { teamId: 'team-mapo', teamName: '마포 레인저스', position: 1, points: 1, wins: 0, draws: 1, losses: 0, goalsFor: 1, goalsAgainst: 1 },
        { teamId: 'team-futsal', teamName: '풋살크루', position: 2, points: 1, wins: 0, draws: 1, losses: 0, goalsFor: 1, goalsAgainst: 1 },
      ],
      progress: { total: 1, played: 1, remaining: 0, percent: 100 },
      magicNumber: null,
      recalculatedAt: null,
      champions: [
        { teamId: 'team-mapo', teamName: '마포 레인저스', teamLogoUrl: null },
        { teamId: 'team-futsal', teamName: '풋살크루', teamLogoUrl: null },
      ],
      tieBreakGroups: [{ teamIds: ['team-mapo', 'team-futsal'], teamNames: ['마포 레인저스', '풋살크루'] }],
    };
    v1GetMock.mockResolvedValueOnce(overall);
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        kind: 'regular_league',
        groups: [],
        fixtures: [],
        prizePool: 1000000,
        prizeBreakdown: `${label} 1,000,000원`,
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    await waitFor(() => expect(screen.getByText('마포 레인저스 · 풋살크루', { selector: '.tm-awards-podium-name' })).toBeInTheDocument());
    // 상금란의 "1위" 행 — teamByPos가 Object.fromEntries였다면 마지막 팀(풋살크루)만
    // 남고 마포 레인저스는 조용히 사라졌을 것이다.
    expect(screen.getByText('마포 레인저스 · 풋살크루', { selector: 'div:not(.tm-awards-podium-name)' })).toBeInTheDocument();
  });

  it('우승·준우승·숫자 순위의 각 상품에 수상팀을 연결하고 그 외 항목은 연결하지 않는다', async () => {
    const overall = overallStandingsWithChampion('team-1', '우승팀');
    overall.standings.push(
      { ...overall.standings[0], teamId: 'team-2', teamName: '준우승팀', position: 2 },
      { ...overall.standings[0], teamId: 'team-3', teamName: '펌킨FS', position: 3 },
    );
    v1GetMock.mockResolvedValueOnce(overall);
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        kind: 'regular_league',
        prizePool: 8000000,
        prizeBreakdown: '우승 1,000,000원 / 우승 트로피 / 우승 칼치오 상품권 30만원 / 준우승 300,000원 / 준우승 트로피 / 준우승 칼치오 상품권 20만원 / 1위 상품 / 2위 상품 / 3위 칼치오 상품권 10만원 / 추첨 경품 / 개인어워드 상품권 / MVP 트레이닝복',
      }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);
    await screen.findByText('우승팀', { selector: '.tm-awards-podium-name' });

    for (const [label, teamName] of [['우승', '우승팀'], ['준우승', '준우승팀'], ['3위', '펌킨FS']]) {
      for (const item of screen.getAllByText(label, { exact: true })) {
        expect(item.parentElement).toHaveTextContent(teamName);
      }
    }
    expect(screen.getAllByText('우승', { exact: true })).toHaveLength(1);
    expect(screen.getByText('우승', { exact: true }).parentElement).toHaveTextContent('칼치오 상품권 30만원');
    expect(screen.getByText('우승', { exact: true }).parentElement).toHaveTextContent('상품');
    expect(screen.queryByText('1위', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('2위', { exact: true })).not.toBeInTheDocument();
    for (const label of ['추첨', '개인어워드', 'MVP']) {
      expect(screen.getByText(label, { exact: true }).parentElement).not.toHaveTextContent(/우승팀|준우승팀|펌킨FS/);
    }
  });
});

// 감사 evidence: 미완료 분기가 `tournament.prizeSummary` 존재만 봐서, prizePool·
// prizeBreakdown만 채우고 prizeSummary는 비운(스키마상 유효한 흔한 조합) 대회는
// 모집·진행 중에 상금 정보가 전혀 안 보이다가 완료 시점에야 나타나는 모순이 있었다.
// 완료 분기와 동일한 hasPrizeData() 판정을 쓰는지 직접 검증한다.
describe('AwardsPageClient — 완료 전 상금 정보 노출 (hasPrizeData 판정 일치)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('진행 중이라도 prizePool+prizeBreakdown만 있으면(prizeSummary 없이도) 상금 섹션을 보여준다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        status: 'in_progress',
        prizePool: 3000000,
        prizeSummary: null,
        prizeBreakdown: '1위,1500000\n2위,800000',
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    expect(screen.getByText('상금·상품 총규모')).toBeInTheDocument();
  });

  it('총상금·요약·상품 없이 자유 개인 시상 이름만 저장해도 공개 개인 구역에 표시한다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        status: 'in_progress', prizePool: null, prizeSummary: null,
        prizeBreakdown: serializePrizeRows([{ category: '개인 시상', label: '오늘의 허슬 플레이어', amount: '' }]),
      }), isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    render(<AwardsPageClient tournamentId="tournament-1" />);
    expect(screen.getByRole('region', { name: '개인 시상' })).toHaveTextContent('오늘의 허슬 플레이어');
  });

  it('진행 중이고 prizePool·prizeSummary·prizeBreakdown 전부 없으면 상금 섹션을 그리지 않는다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        status: 'in_progress',
        prizePool: null,
        prizeSummary: null,
        prizeBreakdown: null,
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    expect(screen.queryByText('상금·상품 총규모')).not.toBeInTheDocument();
  });

  it('분리 시상을 모두 비우면 공개 페이지가 기존 대회 전체 시상으로 돌아간다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        prizePool: 400000,
        prizeSummary: '대회 전체 시상 안내',
        prizeBreakdown: null,
        awardSets: [],
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    expect(screen.getByRole('heading', { name: '상금 · 시상' })).toBeInTheDocument();
    expect(screen.getAllByText('상금·상품 총규모')).toHaveLength(1);
    expect(screen.getByText('대회 전체 시상 안내', { selector: 'p' })).toBeInTheDocument();
  });

  it('완료된 분리 결선은 저장된 범위별 팀 시상과 개인 어워드를 각각 묶어 보여준다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        prizePool: 500000,
        prizeSummary: '대회 전체 시상 안내',
        groups: [
          { id: 'lower-final', phase: 'final', sortOrder: 0, bracketTrack: 'lower', standings: [] },
          { id: 'upper-final', phase: 'final', sortOrder: 0, bracketTrack: 'upper', standings: [] },
        ] as never,
        fixtures: [
          {
            id: 'upper-final-match', groupId: 'upper-final', round: 'final', fixtureNumber: 1,
            homeTeamName: '상위 우승팀', awayTeamName: '상위 준우승팀',
            result: { homeScore: 2, awayScore: 0, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: '', goals: [] },
          },
          {
            id: 'lower-final-match', groupId: 'lower-final', round: 'final', fixtureNumber: 2,
            homeTeamName: '하위 우승팀', awayTeamName: '하위 준우승팀',
            result: { homeScore: 1, awayScore: 0, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: '', goals: [] },
          },
        ] as never,
        awardSets: [
          { bracketTrack: 'lower', prizePool: 100000, prizeSummary: '하위 우승 시상', prizeBreakdown: '1위,100000' },
          { bracketTrack: 'upper', prizePool: 300000, prizeSummary: '상위 우승 시상', prizeBreakdown: '1위,300000' },
        ],
        awards: [
          { id: 'award-lower', awardType: 'mvp', awardLabel: '하위 MVP', recipientName: '하위 선수', recipientUserId: null, recipientProfileImageUrl: null, teamName: '하위팀', note: null, bracketTrack: 'lower' },
          { id: 'award-upper', awardType: 'mvp', awardLabel: '상위 MVP', recipientName: '상위 선수', recipientUserId: null, recipientProfileImageUrl: null, teamName: '상위팀', note: null, bracketTrack: 'upper' },
        ],
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    expect(screen.getByRole('heading', { name: '상위 결선 시상' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '하위 결선 시상' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '대회 전체 시상 안내' })).toBeInTheDocument();
    // 서버는 같은 단계·sortOrder 에서 하위 결선(lower)을 먼저 내려주지만 화면은 상위 결선이 먼저다.
    expect(screen.getAllByRole('heading').map(heading => heading.textContent).filter(text => /^(상위|하위) 결선( 시상| 시상 결과)?$/.test(text ?? ''))).toEqual([
      '상위 결선 시상 결과', '하위 결선 시상 결과', '상위 결선 시상', '하위 결선 시상', '상위 결선', '하위 결선',
    ]);
    expect(screen.getByText('상위 우승 시상')).toBeInTheDocument();
    expect(screen.getByText('하위 우승 시상')).toBeInTheDocument();
    expect(screen.getByText('대회 전체 시상 안내', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '상위 결선 개인 어워드' })).toHaveTextContent('상위 MVP');
    expect(screen.getByRole('region', { name: '하위 결선 개인 어워드' })).toHaveTextContent('하위 MVP');
    expect(screen.getByRole('region', { name: '상위 결선 시상 결과' })).toHaveTextContent('상위 우승팀');
    expect(screen.getByRole('region', { name: '하위 결선 시상 결과' })).toHaveTextContent('하위 우승팀');
    expect(screen.queryByText('상위 우승팀', { selector: '.tm-awards-podium-name' })).toBeInTheDocument();
    expect(screen.queryByText('하위 우승팀', { selector: '.tm-awards-podium-name' })).toBeInTheDocument();
  });
});

// M-A 감사: 수상자 이름이 전부 일반 텍스트였고 /users/:id 로 가는 링크가 0건이었다
// (바로 위 개인 기록 섹션은 이미 같은 화면에서 그 링크를 공개하는데 어워드만 빠져
// 있었다). recipientUserId가 있을 때만 링크+아바타, 없으면 기존 아이콘 그대로.
describe('AwardsPageClient — 개인 어워드 수상자 프로필 링크(M-A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    awardsApiMocks.usePublicTournamentPlayerRecords.mockReturnValue({
      data: { goals: [], assists: [] },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    awardsApiMocks.useV1LeagueMatchPlayerRecords.mockReturnValue({
      data: { leagueId: 'tournament-1', goals: [], assists: [] },
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('recipientUserId가 있으면 /users/:id 링크로 감싸고 아바타를 보여준다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        awards: [
          {
            id: 'award-1',
            awardType: 'mvp',
            awardLabel: 'MVP',
            iconKey: 'trophy',
            recipientName: 'tester',
            recipientUserId: 'user-59050e8a',
            recipientProfileImageUrl: null,
            teamName: 'A팀',
            note: null,
          },
        ],
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    const link = screen.getByRole('link', { name: 'MVP 수상자 tester 프로필 보기' });
    // 프로필의 뒤로가기는 들어온 화면(이 어워드 화면)으로 가므로 주소에 출처를 싣지 않는다(MD-QA #15).
    expect(link).toHaveAttribute('href', '/users/user-59050e8a');
    expect(link).toHaveTextContent('tester');
  });

  it('recipientUserId가 없으면(레거시/탈퇴 계정) 링크 없이 일반 텍스트로 남는다', () => {
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        awards: [
          {
            id: 'award-2',
            awardType: 'top_scorer',
            awardLabel: '득점왕',
            iconKey: 'crown',
            recipientName: '이팀장',
            recipientUserId: null,
            recipientProfileImageUrl: null,
            teamName: 'B팀',
            note: null,
          },
        ],
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AwardsPageClient tournamentId="tournament-1" />);

    expect(screen.getByText('이팀장')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /이팀장 프로필 보기/ })).not.toBeInTheDocument();
  });
});

// 감사 evidence: 이 바텀시트는 role=dialog·aria-modal만 선언하고 ESC·backdrop 닫기가
// onClose로 연결돼 있지 않았다(백드롭 클릭은 인라인 핸들러로 이미 동작했지만 ESC는
// 전혀 없었다) — 공용 `useModalA11y` 훅으로 옮긴 뒤 계약이 실제로 지켜지는지 검증한다.
describe('ReviewFormModal — 모달 a11y(useModalA11y) 배선', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ESC 키를 누르면 onClose가 호출된다', () => {
    const onClose = vi.fn();
    render(<ReviewFormModal tournamentId="tournament-1" onClose={onClose} />);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('배경(backdrop)을 클릭하면 onClose가 호출되고, 패널 내부 클릭은 닫지 않는다', () => {
    const onClose = vi.fn();
    render(<ReviewFormModal tournamentId="tournament-1" onClose={onClose} />);

    fireEvent.click(screen.getByRole('dialog', { name: '리뷰 작성' }));
    expect(onClose).not.toHaveBeenCalled();

    // 백드롭은 dialog 패널의 부모 요소다.
    const backdrop = screen.getByRole('dialog', { name: '리뷰 작성' }).parentElement as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

function ShellBackProbe() {
  const { backHref } = useShellOverrideForRoute('/tournaments/tournament-1/awards');
  return <output data-testid="shell-back">{backHref ?? ''}</output>;
}

const manyReviews = Array.from({ length: 4 }, (_, i) => ({
  id: `review-${i}`,
  authorId: `author-${i}`,
  authorNickname: `작성자${i}`,
  authorProfileImageUrl: null,
  teamName: null,
  rating: 5,
  comment: '좋았어요',
  photoUrls: [],
  createdAt: '2026-01-01T00:00:00.000Z',
}));

describe('AwardsPageClient — 상단 뒤로가기(MD-QA #33·#34)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({ reviews: manyReviews, reviewsTotalCount: 4 }),
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  function renderAwards() {
    return render(
      <>
        <AwardsPageClient tournamentId="tournament-1" />
        <ShellBackProbe />
      </>,
    );
  }

  it('셸 뒤로가기를 덮어쓰지 않는다(들어온 화면과 표의 기본값이 그대로 쓰인다)', () => {
    renderAwards();
    expect(screen.getByTestId('shell-back')).toBeEmptyDOMElement();
  });

  it('후기 전체보기 링크는 출처 꼬리 없는 후기 화면 주소다', () => {
    renderAwards();
    expect(screen.getByRole('link', { name: /후기 전체보기/ })).toHaveAttribute('href', '/tournaments/tournament-1/reviews');
  });
});

describe('AwardsPageClient — N개 토너먼트의 구역별 순서', () => {
  function finalFixture(track: string, winner: string, runnerUp: string): V1TournamentFixture {
    return {
      id: `${track}-final-match`, groupId: `${track}-final`, round: 'final', fixtureNumber: 1, legNumber: 1,
      scheduledAt: null, venue: null, status: 'completed', liveStatus: 'ended',
      homeRegistrationId: `${track}-home`, homeTeamId: `${track}-home`, homeTeamName: winner, homeTeamLogoUrl: null,
      awayRegistrationId: `${track}-away`, awayTeamId: `${track}-away`, awayTeamName: runnerUp, awayTeamLogoUrl: null,
      homeSlotLabel: null, awaySlotLabel: null, videos: [],
      result: { homeScore: 2, awayScore: 0, hasPenalty: false, homePenaltyScore: null,
        awayPenaltyScore: null, note: null, recordedAt: '2026-11-06T00:00:00Z', goals: [] },
    };
  }

  /** 서버는 시상 묶음·개인 어워드를 트랙 이름 가나다순(챌린지 → 프리미어)으로 내려준다. */
  function showAwardsOf(finals: NamedFinalSpec[], status: V1TournamentDetail['status'] = 'completed') {
    const alphabetical = [...finals].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        status,
        groups: namedFinalGroups(finals),
        fixtures: finals.map(final => finalFixture(final.name, `${final.name} 우승팀`, `${final.name} 준우승팀`)),
        awardSets: alphabetical.map(final => ({ bracketTrack: final.name, prizePool: 100000, prizeSummary: `${final.name} 상금 안내`, prizeBreakdown: null })),
        awards: [
          { id: 'mvp', awardType: 'mvp', awardLabel: '대회 MVP', recipientName: '전체 MVP', teamName: null, note: null, bracketTrack: 'overall' },
          ...alphabetical.map(final => ({ id: `award-${final.name}`, awardType: 'champion', awardLabel: `${final.name} 우승`, recipientName: `${final.name} 선수`, teamName: null, note: null, bracketTrack: final.name })),
        ],
      }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    render(<AwardsPageClient tournamentId="tournament-1" />);
    return screen.getAllByRole('heading').map(heading => heading.textContent).filter(text => /프리미어|챌린지/.test(text ?? ''));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    v1GetMock.mockResolvedValue(emptyOverallStandings);
  });

  it('3팀 토너먼트는 3·4위전이 없어도 준결승에서 진 팀이 시상대 3위에 오른다', () => {
    const groups = ['semi', 'final'].map((phase, index) => ({
      id: `three-${phase}`, name: `토너먼트 · ${phase}`, phase, sortOrder: index, advanceCount: null, groupTeams: [], standings: [], qualification: null, bracketTrack: '토너먼트',
    }));
    const match = (id: string, groupId: string, round: string, home: string, away: string, score: [number, number]) => ({
      ...finalFixture('토너먼트', home, away), id, groupId, round,
      result: { homeScore: score[0], awayScore: score[1], hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: '2026-11-13T00:00:00Z', goals: [] },
    });
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        groups,
        fixtures: [
          match('three-semi-match', 'three-semi', '준결승', '준결승패배팀', '준우승팀', [1, 2]),
          match('three-final-match', 'three-final', 'final', '우승팀', '준우승팀', [2, 0]),
        ],
        awardSets: [{ bracketTrack: '토너먼트', prizePool: 100000, prizeSummary: '상금 안내', prizeBreakdown: null }],
      }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    render(<AwardsPageClient tournamentId="tournament-1" />);
    const podium = within(screen.getByRole('region', { name: '토너먼트 시상 결과' }));
    for (const name of ['우승팀', '준우승팀', '준결승패배팀']) expect(podium.getAllByText(name).length).toBeGreaterThan(0);
  });

  it.each([
    { track: 'overall', region: null, limit: 6, shown: ['4위팀', '5위팀', '6위팀'] },
    { track: '토너먼트', region: '토너먼트 시상 결과', limit: 6, shown: ['4위팀', '5위팀', '6위팀'] },
    { track: '토너먼트', region: '토너먼트 시상 결과', limit: 5, shown: ['4위팀', '5위팀'] },
  ])('$track 시상대는 5·6위전 결과를 표시 순위 $limit위까지 보여준다', ({ track, region, limit, shown }) => {
    const names = { final: ['우승팀', '준우승팀'], third_place: ['3위팀', '4위팀'], fifth_place: ['5위팀', '6위팀'] };
    awardsApiMocks.useV1Tournament.mockReturnValue({
      data: makeCompletedTournament({
        format: 'group_knockout',
        finalRankingLimit: limit,
        groups: Object.keys(names).map((phase, index) => ({
          id: `fifth-${phase}`, name: phase, phase, sortOrder: index, advanceCount: null, groupTeams: [], standings: [], qualification: null, bracketTrack: track,
        })),
        fixtures: Object.entries(names).map(([phase, [won, lost]]) => ({
          ...finalFixture(track, lost, won), id: `fifth-match-${phase}`, groupId: `fifth-${phase}`, round: phase,
          result: { homeScore: 0, awayScore: 1, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: '2026-11-13T00:00:00Z', goals: [] },
        })),
      }),
      isLoading: false, isError: false, error: null, refetch: vi.fn(),
    });
    render(<AwardsPageClient tournamentId="tournament-1" />);
    const scope = region ? within(screen.getByRole('region', { name: region })) : screen;
    const lowerRanks = within(scope.getByRole('list', { name: '4위 이하 최종 순위' }));
    expect(lowerRanks.getAllByRole('listitem').map((item) => item.textContent?.trim())).toEqual(shown.map((name) => `${name.slice(0, 2)} ${name}`));
  });

  it('시상 결과·상금 안내·개인 어워드가 모두 같은 순서(프리미어 → 챌린지)로 나온다', () => {
    expect(showAwardsOf([{ name: '프리미어', teams: 12 }, { name: '챌린지', teams: 12 }])).toEqual([
      '프리미어 시상 결과', '챌린지 시상 결과',
      '프리미어 시상', '챌린지 시상',
      '프리미어', '챌린지',
    ]);
  });

  it('작은 토너먼트(8팀)를 먼저 만들고 큰 토너먼트(12팀)를 나중에 만들어도 만든 순서대로 나온다', () => {
    expect(showAwardsOf([{ name: '프리미어', teams: 8 }, { name: '챌린지', teams: 12 }])).toEqual([
      '프리미어 시상 결과', '챌린지 시상 결과',
      '프리미어 시상', '챌린지 시상',
      '프리미어', '챌린지',
    ]);
  });

  it('만든 순서를 뒤집으면 모든 구역이 함께 뒤집힌다', () => {
    expect(showAwardsOf([{ name: '챌린지', teams: 12 }, { name: '프리미어', teams: 12 }])).toEqual([
      '챌린지 시상 결과', '프리미어 시상 결과',
      '챌린지 시상', '프리미어 시상',
      '챌린지', '프리미어',
    ]);
  });

  it('진행 중인 대회의 상금 안내도 팀 수가 다른 토너먼트를 만든 순서(프리미어 8팀 → 챌린지 12팀)로 보여준다', () => {
    expect(showAwardsOf([{ name: '프리미어', teams: 8 }, { name: '챌린지', teams: 12 }], 'in_progress')).toEqual([
      '프리미어 시상', '챌린지 시상',
    ]);
  });
});
