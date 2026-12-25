import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namedFinalGroups } from '@/test/named-final-groups';
import { ResultsPageContent } from './results-page-client';
import type {
  V1LeagueOverallStandingsResponse,
  V1TournamentDetail,
  V1TournamentFixture,
  V1TournamentGroup,
  V1TournamentStanding,
} from '@/types/api';

const { v1GetMock } = vi.hoisted(() => ({ v1GetMock: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ v1Get: v1GetMock }));

// 주소에 옛 from 이 남은 경우를 검증하는 테스트만 override 한다.
const { getMockSearchParams, setMockSearchParams } = vi.hoisted(() => {
  let params = new URLSearchParams();
  return {
    getMockSearchParams: () => params,
    setMockSearchParams: (next: URLSearchParams) => {
      params = next;
    },
  };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/tournaments/tour-1/results',
  useSearchParams: () => getMockSearchParams(),
}));

/**
 * 우승팀을 못 뽑는 완료 대회(리그전, 또는 결승 무승부)에서 등록된 경기 영상에
 * 접근할 방법이 아예 없었던 결함(감사 index 77)의 회귀 방지 테스트. 탭 네비가
 * `isCompleted && championName` 블록 안에 갇혀 있어 championName===null이면
 * `videosTotal>0`이어도 탭 자체가 렌더되지 않았다.
 */
function baseTournament(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
  return {
    id: 'tour-1',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 리그',
    status: 'completed',
    format: 'league',
    // format 은 'league' 인데 kind 는 대회다 — 둘이 독립임을 픽스처에서도 유지한다
    kind: 'regular_tournament',
    registrationDeadlineAt: null,
    rosterDeadlineAt: null,
    bracketPublishedAt: '2026-01-01T00:00:00.000Z',
    bracketPublishScheduledAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    latitude: null,
    longitude: null,
    coverImageUrl: null,
    teamCount: 4,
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
    yellowAccumulationLimit: null,
    redCardSuspensionMatches: null,
    rulesText: null,
    refundPolicyText: null,
    confirmedCount: 4,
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

function leagueFixtureWithVideo(): V1TournamentFixture {
  return {
    id: 'fx-1',
    groupId: null,
    // 리그 대진은 항상 'league_r{N}' 라운드로 생성되고 'final'/'결승' 라운드가
    // 존재하지 않는다. 이 픽스처는 groups: []로 렌더되므로 최종 순위 정본
    // (groups[].standings)이 없어 championName은 계속 null이다.
    round: 'league_r1',
    fixtureNumber: 1,
    legNumber: 1,
    scheduledAt: null,
    venue: null,
    status: 'completed',
    liveStatus: 'ended',
    homeRegistrationId: null,
    homeTeamId: 'team-1',
    homeTeamName: '성수 FC',
    homeTeamLogoUrl: null,
    awayRegistrationId: null,
    awayTeamId: 'team-2',
    awayTeamName: '한강 유나이티드',
    awayTeamLogoUrl: null,
    homeSlotLabel: null,
    awaySlotLabel: null,
    result: {
      homeScore: 3,
      awayScore: 1,
      hasPenalty: false,
      homePenaltyScore: null,
      awayPenaltyScore: null,
      note: null,
      recordedAt: '2026-01-02T00:00:00.000Z',
      goals: [],
    },
    videos: [{ id: 'v-1', title: '하이라이트', url: 'https://example.com/v1' }],
  };
}

it('단계형 결과도 기존 우승 요약·영상 탭을 유지하고 정정 검토 중인 우승은 확정 표시하지 않는다', () => {
  const pool = { key: 'main', name: '본선 리그', format: 'league' as const, capacity: 2, legs: 1 as const, sources: [] };
  const group = leagueGroup({ id: 'main-group', name: '본선 리그', stageKey: 'main', poolKey: 'main', standings: [standing({ registrationId: 'r1', teamName: '성수 FC', position: 1 })] });
  const tournament = baseTournament({ format: 'league_knockouts', stagePlan: { version: 1, stages: [{ key: 'main', name: '본선', pools: [pool] }] }, groups: [group], fixtures: [{ ...leagueFixtureWithVideo(), groupId: group.id }], stageProgress: [{ poolKey: 'main', complete: true, assigned: true, stale: false }] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { rerender } = render(<ResultsPageContent tournament={tournament} />, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  expect(within(screen.getByRole('region', { name: '본선 리그 결과' })).getAllByText('성수 FC').length).toBeGreaterThan(0);
  expect(screen.getByRole('table', { name: '본선 본선 리그 순위표' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '경기 영상 1' }));
  expect(screen.getByText('하이라이트')).toBeVisible();
  rerender(<ResultsPageContent tournament={{ ...tournament, stageProgress: [{ poolKey: 'main', complete: false, assigned: true, stale: true }] }} />);
  expect(within(screen.getByRole('region', { name: '본선 리그 결과' })).queryByText('성수 FC')).not.toBeInTheDocument();
});

describe('ResultsPageContent — 우승팀 없는 완료 대회의 경기 영상 탭', () => {
  it('리그전(championName===null)이어도 영상이 있으면 "경기 영상" 탭이 보이고 진입할 수 있다', () => {
    const tournament = baseTournament({ fixtures: [leagueFixtureWithVideo()] });
    render(<ResultsPageContent tournament={tournament} />);

    const videosTab = screen.getByRole('button', { name: '경기 영상 1' });
    expect(videosTab).toBeInTheDocument();

    fireEvent.click(videosTab);
    // VideoGallerySection이 렌더되어야 한다 — 등록된 영상 제목이 화면에 보인다.
    expect(screen.getByText('하이라이트')).toBeInTheDocument();
  });

  // 어드민에서 고친 경기 제목은 경기 영상 모아보기에도 같은 이름으로 보여야 한다.
  it('경기 영상 모아보기는 운영자가 정한 경기 제목을 쓴다', () => {
    const tournament = baseTournament({ fixtures: [{ ...leagueFixtureWithVideo(), displayTitle: '풀리그 1라운드' }] });
    render(<ResultsPageContent tournament={tournament} />);

    fireEvent.click(screen.getByRole('button', { name: '경기 영상 1' }));

    expect(screen.getByText('풀리그 1라운드')).toBeInTheDocument();
  });

  it('영상이 없으면(videosTotal===0) 탭 자체를 렌더하지 않는다', () => {
    const tournament = baseTournament({ fixtures: [{ ...leagueFixtureWithVideo(), videos: [] }] });
    render(<ResultsPageContent tournament={tournament} />);

    expect(screen.queryByRole('button', { name: /경기 영상/ })).not.toBeInTheDocument();
  });
});

it('분리 결선이 끝나면 상위·하위 결승 우승자를 각각 공개한다', () => {
  const trackedGroup = (id: string, bracketTrack: 'upper' | 'lower') => ({
    id, name: `${bracketTrack} 결선`, phase: 'final', sortOrder: 0, advanceCount: null, groupTeams: [], standings: [], qualification: null, bracketTrack,
  }) as unknown as V1TournamentGroup;
  const trackedFinal = (id: string, groupId: string, home: string, away: string, homeScore: number, awayScore: number) => ({
    ...leagueFixtureWithVideo(),
    id,
    groupId,
    round: 'final',
    homeTeamName: home,
    awayTeamName: away,
    result: { ...leagueFixtureWithVideo().result!, homeScore, awayScore, goals: [] },
    videos: [],
  });
  const tournament = baseTournament({
    format: 'group_knockout',
    groups: [trackedGroup('upper-final', 'upper'), trackedGroup('lower-final', 'lower')],
    fixtures: [
      trackedFinal('upper-final-fixture', 'upper-final', '상위 우승팀', '상위 준우승팀', 2, 0),
      trackedFinal('lower-final-fixture', 'lower-final', '하위 우승팀', '하위 준우승팀', 1, 0),
    ],
  });

  render(<ResultsPageContent tournament={tournament} />);

  expect(screen.getByRole('region', { name: '상위 결선 결과' })).toHaveTextContent('상위 우승팀');
  expect(screen.getByRole('region', { name: '하위 결선 결과' })).toHaveTextContent('하위 우승팀');
  const upper = within(screen.getByRole('region', { name: '상위 결선 결과' }));
  expect(upper.getAllByText('득실차')).toHaveLength(2);
  const upperRanking = within(screen.getByRole('region', { name: '상위 결선 순위' }));
  expect(upperRanking.getByText('상위 준우승팀')).toBeInTheDocument();
  expect(upperRanking.queryByText('하위 우승팀')).not.toBeInTheDocument();
  expect(upperRanking.getByText('GF')).toBeInTheDocument();
  const lowerMatches = within(screen.getByRole('region', { name: '하위 결선 경기' }));
  expect(lowerMatches.getByRole('link')).toHaveAttribute('href', expect.stringContaining('/matches/lower-final-fixture'));
  expect(lowerMatches.queryByText('상위 우승팀')).not.toBeInTheDocument();
});

/**
 * 완료된 리그 방식(format='league') 대회의 최종결과 회귀 테스트. 이 화면은 원래
 * knockout 전용 'final'/'결승' 라운드 픽스처만 보고 우승팀·최종 순위를 계산해
 * 리그 대회에서는 항상 챔피언 히어로가 사라지고 "최종 순위가 아직 등록되지
 * 않았어요" 라는 거짓 안내가 떴다(순위 데이터는 groups[].standings에 이미 있었다).
 */
function standing(overrides: Partial<V1TournamentStanding> & Pick<V1TournamentStanding, 'registrationId' | 'teamName' | 'position'>): V1TournamentStanding {
  return {
    teamId: null,
    teamLogoUrl: null,
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    recalculatedAt: null,
    sharedRank: null,
    ...overrides,
  };
}

function leagueGroup(overrides: Partial<V1TournamentGroup> & Pick<V1TournamentGroup, 'id' | 'name' | 'standings'>): V1TournamentGroup {
  return {
    phase: 'group',
    sortOrder: 0,
    advanceCount: null,
    groupTeams: [],
    qualification: null,
    ...overrides,
  };
}

describe('ResultsPageContent — 완료된 리그 방식 대회의 최종 순위', () => {
  it('단일 조 리그는 groups[].standings 1위를 우승팀 히어로로, 전체 순위를 최종 순위표로 그린다', () => {
    const tournament = baseTournament({
      groups: [
        leagueGroup({
          id: 'group-1',
          name: '통합조',
          standings: [
            standing({ registrationId: 'r-1', teamName: '성수 FC', position: 1, points: 10, wins: 3, draws: 1, losses: 0, goalsFor: 8, goalsAgainst: 2 }),
            standing({ registrationId: 'r-2', teamName: '한강 유나이티드', position: 2, points: 7 }),
            standing({ registrationId: 'r-3', teamName: '동작 레인저스', position: 3, points: 4 }),
          ],
        }),
      ],
    });

    render(<ResultsPageContent tournament={tournament} />);

    // 챔피언 히어로 — 데스크탑/모바일 둘 다 championName 게이트 안에 있다.
    expect(screen.getAllByText('성수 FC').length).toBeGreaterThan(0);
    expect(screen.queryByText('최종 순위가 아직 등록되지 않았어요.')).not.toBeInTheDocument();
    // 최종 순위표 — 2·3위도 함께 그려진다(우승팀만이 아니라 전체 순위).
    expect(screen.getByText('한강 유나이티드')).toBeInTheDocument();
    expect(screen.getByText('동작 레인저스')).toBeInTheDocument();
  });

  it('4위 밑 순위(예: 5위)를 "4위"로 잘못 라벨링하지 않고 실제 순위로 표기한다', () => {
    const tournament = baseTournament({
      groups: [
        leagueGroup({
          id: 'group-1',
          name: '통합조',
          standings: [1, 2, 3, 4, 5].map((pos) => standing({ registrationId: `r-${pos}`, teamName: `${pos}위팀`, position: pos })),
        }),
      ],
    });

    render(<ResultsPageContent tournament={tournament} />);

    expect(screen.getByText('5위')).toBeInTheDocument();
    // POS_CFG fallback이 항상 "4위"를 재사용했다면 5위팀 행에도 "4위"라는 라벨이
    // 하나 더 나타나 총 2개가 잡혔을 것이다.
    expect(screen.getAllByText('4위')).toHaveLength(1);
  });

  it('다조(2개 이상) 리그는 조별 standings를 병합하지 않고 통합 순위 API(GET /standings/overall) 결과를 최종 순위로 쓴다', async () => {
    const overall: V1LeagueOverallStandingsResponse = {
      standings: [
        { registrationId: 'r-b1', teamName: 'B조 1위팀', position: 1, points: 12, wins: 4, draws: 0, losses: 0, goalsFor: 10, goalsAgainst: 1, fairPlayPoints: 0 },
        { registrationId: 'r-a1', teamName: 'A조 1위팀', position: 2, points: 10, wins: 3, draws: 1, losses: 0, goalsFor: 9, goalsAgainst: 3, fairPlayPoints: 0 },
      ],
      progress: { total: 10, played: 10, remaining: 0, percent: 100 },
      magicNumber: null,
      recalculatedAt: null,
      champions: [],
      tieBreakGroups: [],
    };
    v1GetMock.mockResolvedValueOnce(overall);

    const tournament = baseTournament({
      groups: [
        // 조 단위 position은 1부터 다시 매겨진다 — A조 1위(position=1)를 그대로 믿으면
        // 실제로는 2위인 팀을 우승으로 잘못 표시하게 된다.
        leagueGroup({ id: 'group-a', name: 'A조', standings: [standing({ registrationId: 'r-a1', teamName: 'A조 1위팀', position: 1 })] }),
        leagueGroup({ id: 'group-b', name: 'B조', standings: [standing({ registrationId: 'r-b1', teamName: 'B조 1위팀', position: 1 })] }),
      ],
    });

    render(<ResultsPageContent tournament={tournament} />);

    await waitFor(() => expect(screen.getAllByText('B조 1위팀').length).toBeGreaterThan(0));
    expect(v1GetMock).toHaveBeenCalledWith(`/tournaments/${tournament.id}/standings/overall`);
  });
});

/**
 * 정규 리그 거울 행(kind==='regular_league') 회귀 테스트.
 *
 * 거울 행은 groups가 항상 []다 — 순위가 V1League 축에서 계산되고 대회 행에는 미러링되지
 * 않기 때문이다(단일 시즌·다조 무관). 그래서 groups.length로 다조 여부를 판정하는 기존
 * 가드로는 이 행이 절대 통합 순위 API(GET /standings/overall)로 가지 않고, 뒤이은
 * groups[0].standings 읽기(buildSingleGroupLeagueRanking)도 groups가 비어 있어 항상 []가
 * 나온다 — 시즌이 전부 끝나 GET .../standings/overall이 진짜 순위를 갖고 있어도
 * "최종 순위가 아직 등록되지 않았어요"만 뜬다.
 *
 * alpha 실측(2026-09-13): 2팀·경기 1개짜리 완결 리그("(테스트) 9.11.2")에서 그대로
 * 재현 — GET .../standings/overall은 200으로 정상 순위를 주는데 화면은 미등록 안내만
 * 그렸다.
 */
describe('ResultsPageContent — 정규 리그 거울 행(kind=regular_league)의 최종 순위', () => {
  // v1GetMock은 파일 전체가 공유하는 hoisted mock이라 이전 describe의 호출 기록이 남는다
  // (이 파일에 다른 곳도 전역 clear가 없다) — 두 번째 테스트의 "호출 안 됨" 단언이 앞
  // 테스트들의 누적 호출과 섞이지 않도록 이 블록에서만 매 테스트 전에 비운다.
  beforeEach(() => {
    v1GetMock.mockClear();
  });

  it('groups가 비어 있어도(단일 시즌) 통합 순위 API로 최종 순위를 그린다', async () => {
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

    const tournament = baseTournament({
      format: 'group_knockout',
      kind: 'regular_league',
      groups: [],
      fixtures: [],
    });

    render(<ResultsPageContent tournament={tournament} />);

    await waitFor(() => expect(screen.getAllByText('풋살크루').length).toBeGreaterThan(0));
    expect(screen.getByText('Tttt')).toBeInTheDocument();
    expect(screen.queryByText('최종 순위가 아직 등록되지 않았어요.')).not.toBeInTheDocument();
    expect(v1GetMock).toHaveBeenCalledWith(`/tournaments/${tournament.id}/standings/overall`);

    // 감사 evidence: 순위는 뜨지만 W/GF/+/- 칸이 전부 0으로 나오던 결함(별도 수정) —
    // computeTeamRecord가 tournament.fixtures(거울 행은 항상 [])를 스캔해서 생기는
    // 문제라, 이 API가 이미 가진 승/득점/실점을 행에 실어야 한다. 우승팀(풋살크루)의
    // 득실차 +3·챔피언 히어로의 "1경기 중"이 뜨는지로 검증한다 — 둘 다 0/기본값으로는
    // 절대 안 나오는 값이다.
    expect(screen.getAllByText('+3').length).toBeGreaterThan(0);
    expect(screen.getByText('-3')).toBeInTheDocument();
    expect(screen.getAllByText('1경기 중').length).toBeGreaterThan(0);
  });

  /**
   * 실사용자 발견 결함(2026-09-16) — 마포 레인저스 vs 풋살크루, 1:1 무승부. 두 팀이 이
   * 경기 하나뿐이면 승점·골득실·다득점·상대전적·최소실점 전부 완전히 대칭이라 절대
   * 안 갈린다. 고치기 전에는 이 잔여 동률이 팀ID 사전순으로 조용히 "1위/2위"가 되어
   * 트로피 히어로에 한쪽 팀만 확정 우승팀으로 떴다 — API가 `champions`(2개)로 그
   * 동률을 알려주면 화면은 단독 우승 히어로 대신 담백한 공동 우승 배너를 보여줘야
   * 한다(2026-09-17 3안 중 B 선택).
   */
  it('완전 동률(공동 우승)이면 단독 챔피언 히어로 대신 공동 우승 배너를 보여준다', async () => {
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

    const tournament = baseTournament({
      format: 'group_knockout',
      kind: 'regular_league',
      groups: [],
      fixtures: [],
    });

    render(<ResultsPageContent tournament={tournament} />);

    await waitFor(() => expect(screen.getByText('공동 우승')).toBeInTheDocument());
    expect(screen.getByText('마포 레인저스 · 풋살크루')).toBeInTheDocument();
    // 단독 우승 히어로는 아예 렌더되지 않는다 — "득실차"는 그 히어로에만 있는 라벨이다.
    expect(screen.queryByText('득실차')).not.toBeInTheDocument();
    // 최종 순위 표: 두 팀 다 "우승"을 공유하고, 아무도 "준우승"이 아니다.
    expect(screen.getAllByText('우승').length).toBe(2);
    expect(screen.queryByText('준우승')).not.toBeInTheDocument();
  });

  it('다조(2개 이상) format=league 대회의 기존 동작은 그대로 유지한다(회귀 방지)', () => {
    // kind가 대회(regular_tournament)이고 groups가 실제로 채워진 경우 — 거울 행 가드
    // (isLeagueMirror)가 이 경로를 건드리지 않고, groups.length>1 판정이 그대로
    // 통합 순위 API를 태워야 한다(228행 테스트와 동일 전제, 여기서는 회귀만 못박는다).
    const tournament = baseTournament({
      kind: 'regular_tournament',
      groups: [
        leagueGroup({ id: 'group-a', name: 'A조', standings: [standing({ registrationId: 'r-a1', teamName: 'A조 1위팀', position: 1 })] }),
      ],
    });

    render(<ResultsPageContent tournament={tournament} />);

    // 단일 조(groups.length===1)이므로 통합 순위 API를 타지 않고 groups[0].standings를
    // 그대로 쓴다 — 184행 테스트와 같은 경로.
    expect(v1GetMock).not.toHaveBeenCalled();
    expect(screen.getAllByText('A조 1위팀').length).toBeGreaterThan(0);
  });
});

describe('ResultsPageContent — 대회 상세·경기 상세 링크는 출처 꼬리가 없다', () => {
  afterEach(() => {
    setMockSearchParams(new URLSearchParams());
  });

  function singleChampionTournament(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
    return baseTournament({
      groups: [
        leagueGroup({
          id: 'group-1',
          name: '통합조',
          standings: [standing({ registrationId: 'r-1', teamName: '성수 FC', position: 1 })],
        }),
      ],
      ...overrides,
    });
  }

  it('대회 상세 보기 링크는 주소에 옛 from 이 남아 있어도 상세 경로만 쓴다', () => {
    setMockSearchParams(new URLSearchParams({ from: `/tournaments/tour-1?from=${encodeURIComponent('/home')}` }));

    render(<ResultsPageContent tournament={singleChampionTournament()} />);

    const links = screen.getAllByRole('link', { name: '대회 상세 보기' });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute('href', '/tournaments/tour-1');
    }
  });

  it('결선 경기 스코어 링크는 경기 상세 경로만 쓴다', () => {
    const tournament = baseTournament({
      format: 'knockout',
      fixtures: [{ ...leagueFixtureWithVideo(), id: 'fx-final', round: 'final', videos: [] }],
    });

    render(<ResultsPageContent tournament={tournament} />);

    expect(screen.getByRole('link', { name: /성수 FC 3 대 1 한강 유나이티드/ })).toHaveAttribute('href', '/tournaments/tour-1/matches/fx-final');
  });
});

describe('ResultsPageContent — 16강 결선 결과', () => {
  it('라운드 이름이 16강인 완료 경기는 결선 결과에 남는다 (알려진 단계가 아니면 조용히 빠지던 자리)', () => {
    const tournament = baseTournament({
      format: 'knockout',
      fixtures: [{ ...leagueFixtureWithVideo(), id: 'fx-r16', round: '16강', videos: [] }],
    });
    render(<ResultsPageContent tournament={tournament} />);
    expect(screen.getByRole('link', { name: /성수 FC 3 대 1 한강 유나이티드/ })).toBeInTheDocument();
    expect(screen.getAllByText('16강').length).toBeGreaterThan(0);
  });

  it('phase=round16 조에 속한 경기는 round 문자열과 무관하게 16강으로 보인다', () => {
    const tournament = baseTournament({
      format: 'group_knockout',
      groups: [{ ...leagueGroup({ id: 'g-r16', name: '16강', standings: [] }), phase: 'round16' }],
      fixtures: [{ ...leagueFixtureWithVideo(), id: 'fx-r16-g', groupId: 'g-r16', round: 'A매치', videos: [] }],
    });
    render(<ResultsPageContent tournament={tournament} />);
    expect(screen.getByRole('link', { name: /성수 FC 3 대 1 한강 유나이티드/ })).toBeInTheDocument();
    expect(screen.getAllByText('16강').length).toBeGreaterThan(0);
  });

  // 2026-11-06: N개 토너먼트의 12팀 첫 라운드는 단계 코드가 round16 이어도 경기 이름(12강)을 그대로 보인다.
  it('phase=round16 조의 경기라도 라운드 이름이 12강이면 12강으로 보인다', () => {
    const tournament = baseTournament({
      format: 'league_knockouts',
      groups: [{ ...leagueGroup({ id: 'g-r12', name: '프리미어 · 12강', standings: [] }), phase: 'round16', bracketTrack: '프리미어' }],
      fixtures: [{ ...leagueFixtureWithVideo(), id: 'fx-r12', groupId: 'g-r12', round: '12강', videos: [] }],
    });
    render(<ResultsPageContent tournament={tournament} />);
    expect(screen.getAllByText('12강').length).toBeGreaterThan(0);
    expect(screen.queryByText('16강')).not.toBeInTheDocument();
  });
});


it('토너먼트별 경기 카드에 수정한 단계 이름을 중복 접두어 없이 표시한다', () => {
  const group = { ...leagueGroup({ id: 'edited-stage', name: '프리미어 · 준결승 특별전', standings: [] }), phase: 'semi', bracketTrack: '프리미어' } as V1TournamentGroup;
  const fixture = { ...leagueFixtureWithVideo(), id: 'edited-match', groupId: group.id, round: 'semi', videos: [] };
  render(<ResultsPageContent tournament={baseTournament({ format: 'league_knockouts', groups: [group], fixtures: [fixture] })} />);
  const matches = within(screen.getByRole('region', { name: '프리미어 경기' }));
  expect(matches.getByText('준결승 특별전')).toBeInTheDocument();
  expect(matches.queryByText('프리미어 · 준결승 특별전')).not.toBeInTheDocument();
  expect(matches.getByRole('link')).toHaveAttribute('href', expect.stringContaining('/matches/edited-match'));
});

it.each(['upper', '챔피언 토너먼트'])('공식 3·4위와 승부차기 승패를 %s 최종 순위에 반영한다', track => {
  const groups = ['final', 'third_place'].map((phase, i) => ({
    id: `tracked-${phase}`, name: phase, phase, sortOrder: i, advanceCount: null, groupTeams: [], standings: [], qualification: null, bracketTrack: track,
  } as V1TournamentGroup));
  const fixtures = groups.map((group, i) => ({
    ...leagueFixtureWithVideo(), id: `tracked-fixture-${i}`, groupId: group.id, round: group.phase,
    homeTeamName: i === 0 ? '우승팀' : '4위팀', awayTeamName: i === 0 ? '준우승팀' : '3위팀',
    result: { ...leagueFixtureWithVideo().result!, homeScore: i === 0 ? 3 : 1, awayScore: 1, hasPenalty: i === 1, homePenaltyScore: i === 1 ? 2 : null, awayPenaltyScore: i === 1 ? 4 : null }, videos: [],
  }));
  render(<ResultsPageContent tournament={baseTournament({ format: track === 'upper' ? 'group_knockout' : 'league_knockouts', groups, fixtures })} />);
  const ranking = within(screen.getByRole('region', { name: `${track === 'upper' ? '상위 결선' : track} 순위` }));
  expect(ranking.getByText('3위팀')).toBeInTheDocument();
  expect(ranking.getByText('3위')).toBeInTheDocument();
  expect(ranking.getByText('4위팀')).toBeInTheDocument();
  expect(ranking.getByText('4위')).toBeInTheDocument();
});

it.each(['overall', '챔피언 토너먼트'])('5·6위전 승패를 %s 최종 순위의 5위·6위로 올린다', track => {
  const names = { final: ['우승팀', '준우승팀'], third_place: ['3위팀', '4위팀'], fifth_place: ['5위팀', '6위팀'] };
  const groups = Object.keys(names).map((phase, i) => ({
    id: `fifth-${phase}`, name: phase, phase, sortOrder: i, advanceCount: null, groupTeams: [], standings: [], qualification: null, bracketTrack: track,
  } as V1TournamentGroup));
  const fixtures = Object.entries(names).map(([phase, [won, lost]]) => ({
    ...leagueFixtureWithVideo(), id: `fifth-match-${phase}`, groupId: `fifth-${phase}`, round: phase, homeTeamName: lost, awayTeamName: won,
    result: { ...leagueFixtureWithVideo().result!, homeScore: 0, awayScore: 1, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null }, videos: [],
  }));
  render(<ResultsPageContent tournament={baseTournament({ format: track === 'overall' ? 'group_knockout' : 'league_knockouts', groups, fixtures })} />);
  const ranking = within(track === 'overall'
    ? screen.getByRole('heading', { name: '최종 순위' }).parentElement!
    : screen.getByRole('region', { name: `${track} 순위` }));
  for (const [rank, name] of [['3위', '3위팀'], ['4위', '4위팀'], ['5위', '5위팀'], ['6위', '6위팀']]) {
    expect(ranking.getByText(rank)).toBeInTheDocument();
    expect(ranking.getByText(name)).toBeInTheDocument();
  }
});

it('3팀 토너먼트는 3·4위전이 없어도 준결승에서 진 팀을 3위로 최종 순위에 올린다', () => {
  const groups = ['semi', 'final'].map((phase, i) => ({
    id: `three-${phase}`, name: `토너먼트 · ${phase}`, phase, sortOrder: i, advanceCount: null, groupTeams: [], standings: [], qualification: null, bracketTrack: '토너먼트',
  } as V1TournamentGroup));
  const result = (homeScore: number, awayScore: number) => ({ ...leagueFixtureWithVideo().result!, homeScore, awayScore, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null });
  const fixtures = [
    { ...leagueFixtureWithVideo(), id: 'three-semi-match', groupId: 'three-semi', round: '준결승', homeTeamName: '준결승패배팀', awayTeamName: '준우승팀', result: result(1, 2), videos: [] },
    { ...leagueFixtureWithVideo(), id: 'three-final-match', groupId: 'three-final', round: 'final', homeTeamName: '우승팀', awayTeamName: '준우승팀', result: result(2, 0), videos: [] },
  ];
  render(<ResultsPageContent tournament={baseTournament({ format: 'league_knockouts', groups, fixtures })} />);
  const ranking = within(screen.getByRole('region', { name: '토너먼트 순위' }));
  expect(ranking.getByText('우승팀')).toBeInTheDocument();
  expect(ranking.getByText('준우승팀')).toBeInTheDocument();
  expect(ranking.getByText('준결승패배팀')).toBeInTheDocument();
  expect(ranking.getByText('3위')).toBeInTheDocument();
});

it('N개 토너먼트의 결과·순위·경기 구역이 팀 수와 무관하게 만든 순서(프리미어 → 챌린지)로 나온다', () => {
  // 프리미어 8팀을 먼저, 챌린지 12팀을 나중에 만들었다. 서버 응답은 12팀의 첫 단계가 맨 앞이다.
  const groups = namedFinalGroups([{ name: '프리미어', teams: 8 }, { name: '챌린지', teams: 12 }]);
  const fixtures = groups.filter(group => group.phase === 'final').map((group, i) => ({
    ...leagueFixtureWithVideo(), id: `final-${i}`, groupId: group.id, round: 'final', videos: [],
  }));
  render(<ResultsPageContent tournament={baseTournament({ status: 'completed', format: 'league_knockouts', groups, fixtures })} />);

  for (const suffix of ['결과', '순위', '경기']) {
    const labels = screen.getAllByRole('region').map(region => region.getAttribute('aria-label')).filter(label => label?.endsWith(` ${suffix}`));
    expect(labels).toEqual([`프리미어 ${suffix}`, `챌린지 ${suffix}`]);
  }
});
