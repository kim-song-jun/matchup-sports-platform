import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useV1LeagueMatch, useV1LeagueMatchStandings, useV1ResolveChatRoom, useV1TeamMatch } from '@/hooks/use-v1-api';
import { usePublicLeagueFixtureRecord } from '@/components/public-game-records/use-public-game-records';
import { V1ApiError } from '@/lib/api-client';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { useMyMatchRosterTeam, type MyMatchRosterTeam } from '@/components/game-roster/use-my-match-roster-team';
import LeagueFixtureDetailClient from './league-fixture-detail-client';

const navigation = vi.hoisted(() => ({ searchParams: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/league-matches/lg-1/fixtures/fx-1',
  useSearchParams: () => navigation.searchParams,
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1LeagueMatch: vi.fn(),
  useV1LeagueMatchStandings: vi.fn(),
  useV1TeamMatch: vi.fn(),
  useV1ResolveChatRoom: vi.fn(),
  useV1PublicKakaoMapsKey: () => ({ data: { kakaoMapsJsKey: null }, isLoading: false }),
}));

// 우리 팀 판별·카드 내부는 match-team-roster-card.test.tsx 가 실제 훅으로 검증한다 — 여기서는
// 이 화면이 어떤 인자로 판별을 부르고, 그 결과로 카드·경기 명단 링크를 어디에 두는지만 본다.
// 카드는 명단이 풀렸을 때만 footer(내 기록 연결 한 줄)를 명단 상태·내 행으로 부른다(실제 카드와 같다).
const rosterView = vi.hoisted(() => ({
  gameState: 'ENDED' as string,
  viewerRow: undefined as { accountLinked: boolean } | undefined,
}));
vi.mock('@/components/game-roster/use-my-match-roster-team', () => ({ useMyMatchRosterTeam: vi.fn() }));
vi.mock('@/components/game-roster/match-team-roster-card', () => ({
  MatchTeamRosterCard: ({
    team,
    footer,
  }: {
    team: MyMatchRosterTeam;
    footer?: (context: { view: { gameState: string }; viewerRow: { accountLinked: boolean } | undefined }) => ReactNode;
  }) => (
    <div data-testid="roster-card">
      {team.status}
      {team.status === 'resolved' ? footer?.({ view: { gameState: rosterView.gameState }, viewerRow: rosterView.viewerRow }) : null}
    </div>
  ),
}));

vi.mock('@/components/public-game-records/use-public-game-records', () => ({
  usePublicLeagueFixtureRecord: vi.fn(),
}));

// claim 배너 내부(훅·모달)는 claim-my-record.test.tsx 가 검증한다 — 여기서는
// "기록 본문이 뜰 때만 리그 인자로 배치되는지"만 본다.
vi.mock('@/components/public-game-records/claim-my-record', () => ({
  LeagueClaimMyRecordSection: ({ leagueId, teamMatchId, variant }: { leagueId: string; teamMatchId: string; variant?: string }) => (
    <div data-testid="league-claim-section">{`${leagueId}/${teamMatchId}/${variant ?? 'card'}`}</div>
  ),
}));

// 승인함 내부는 attest-requests.test.tsx 가 검증한다 — 여기서는 기록의 gameId 로
// 배치되는지만 본다.
vi.mock('@/components/public-game-records/attest-requests', () => ({
  AttestRequestsSection: ({ gameId }: { gameId: string | null }) => (
    <div data-testid="attest-section">{gameId}</div>
  ),
}));

const useV1LeagueMatchMock = vi.mocked(useV1LeagueMatch, { partial: true });
const useV1LeagueMatchStandingsMock = vi.mocked(useV1LeagueMatchStandings, { partial: true });
const useV1TeamMatchMock = vi.mocked(useV1TeamMatch, { partial: true });
const useV1ResolveChatRoomMock = vi.mocked(useV1ResolveChatRoom, { partial: true });
const usePublicLeagueFixtureRecordMock = vi.mocked(usePublicLeagueFixtureRecord, { partial: true });
const useMyMatchRosterTeamMock = vi.mocked(useMyMatchRosterTeam);
useMyMatchRosterTeamMock.mockReturnValue({ status: 'none' });
const RESOLVED_TEAM: MyMatchRosterTeam = { status: 'resolved', teamId: 't2', gameId: 'game-1', viewerUserId: 'me' };

/** 게임 프로젝션(대회와 동일한 본문) 픽스처 — MatchDetailContent 가 소비하는 필드 전부. */
function makeRecord(overrides: Record<string, unknown> = {}) {
  return {
    tournamentId: 'lg-1',
    tournamentTitle: '가을 리그',
    fixtureId: 'fx-1',
    gameId: 'game-1',
    // round 는 PublicMatchDetail 계약대로 string — 서버가 'N주차' 라벨을 내린다.
    round: '2주차',
    fixtureNumber: 1,
    legNumber: 1,
    groupId: null,
    groupName: null,
    scheduledAt: '2026-09-12T10:00:00.000Z',
    venue: '검증장',
    fieldName: null,
    home: { registrationId: 't1', teamId: 't1', teamName: '성수 FC' },
    away: { registrationId: 't2', teamId: 't2', teamName: '왕십리 유나이티드' },
    visibilityMode: 'live',
    status: 'ended',
    resultState: 'official',
    scoreStatus: 'official',
    score: { home: 2, away: 1, penalties: null },
    clock: null,
    periodBreak: null,
    lineup: null,
    events: [],
    mvp: null,
    outcome: null,
    pendingProjection: false,
    history: [],
    videos: [],
    nextMatch: null,
    ...overrides,
  };
}

function mockRecord(state: 'absent' | 'present' | 'server-error', overrides: Record<string, unknown> = {}) {
  if (state === 'present') {
    usePublicLeagueFixtureRecordMock.mockReturnValue({ data: makeRecord(overrides), isPending: false, isError: false } as never);
    return;
  }
  // 'absent' = 404(게임 미공개·숨김) — 정상 폴백 경로. 그 외 에러는 ErrorState 로 노출된다.
  const error =
    state === 'absent'
      ? new V1ApiError({ status: 'error', timestamp: '', statusCode: 404, code: 'LEAGUE_FIXTURE_NOT_FOUND', message: '경기 정보를 찾을 수 없어요.', details: null })
      : new V1ApiError({ status: 'error', timestamp: '', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버 오류', details: null });
  usePublicLeagueFixtureRecordMock.mockReturnValue({
    data: undefined,
    isPending: false,
    isError: true,
    error,
    refetch: vi.fn(),
  } as never);
}

// 1주차(완료 2:1) → 2주차(이 화면의 대상, 예정) 두 대진을 가진 리그.
// t1 vs t3 대진은 맞대결 필터가 "같은 두 팀"만 세는지 검증하기 위한 미끼다.
const FIXTURES = [
  { teamMatchId: 'fx-0', title: '1주차', homeTeamId: 't2', awayTeamId: 't1', startAt: '2026-09-01T10:00:00.000Z', placeName: '검증장', status: 'completed', homeScore: 2, awayScore: 1 },
  { teamMatchId: 'fx-x', title: '1주차', homeTeamId: 't1', awayTeamId: 't3', startAt: '2026-09-01T12:00:00.000Z', placeName: '검증장', status: 'completed', homeScore: 1, awayScore: 0 },
  { teamMatchId: 'fx-1', title: '2주차', homeTeamId: 't1', awayTeamId: 't2', startAt: '2026-09-08T10:00:00.000Z', placeName: '검증장', status: 'matched', homeScore: null, awayScore: null },
];

function mockLeague(overrides?: { fixtures?: unknown[]; defaultPlace?: unknown }) {
  useV1LeagueMatchMock.mockReturnValue({
    data: {
      leagueId: 'lg-1',
      title: '가을 리그',
      state: 'active',
      startsOn: '2026-09-01T00:00:00.000Z',
      endsOn: '2026-10-20T00:00:00.000Z',
      teamIds: ['t1', 't2', 't3'],
      seriesSiblings: [],
      fixtures: overrides?.fixtures ?? FIXTURES,
      defaultPlace: overrides?.defaultPlace ?? null,
    },
    isError: false,
  } as never);
  useV1LeagueMatchStandingsMock.mockReturnValue({
    data: {
      leagueId: 'lg-1',
      tieBreakOrder: ['points'],
      standings: [
        { teamId: 't1', teamName: '성수 FC', teamLogoUrl: null, position: 1, played: 2, wins: 1, draws: 1, losses: 0, goalsFor: 2, goalsAgainst: 1, points: 4 },
        { teamId: 't2', teamName: '왕십리 유나이티드', teamLogoUrl: null, position: 2, played: 1, wins: 1, draws: 0, losses: 0, goalsFor: 2, goalsAgainst: 1, points: 3 },
        { teamId: 't3', teamName: '옥수 FS', teamLogoUrl: null, position: 3, played: 1, wins: 0, draws: 0, losses: 1, goalsFor: 0, goalsAgainst: 1, points: 0 },
      ],
      pendingFixtures: [],
    },
  } as never);
}

function mockViewer(state: 'none' | 'approved' | 'host_team', extra: Record<string, boolean> = {}) {
  useV1TeamMatchMock.mockReturnValue({ data: { id: 'fx-1', viewer: { state, ...extra } } } as never);
  useV1ResolveChatRoomMock.mockReturnValue({ mutate: vi.fn(), isPending: false } as never);
  // 기본은 기록 없음(404 폴백) — 기록 임베드 케이스는 각 테스트가 mockRecord('present')로 덮는다.
  mockRecord('absent');
}

describe('LeagueFixtureDetailClient', () => {
  afterEach(() => {
    useMyMatchRosterTeamMock.mockReturnValue({ status: 'none' });
    rosterView.gameState = 'ENDED';
    rosterView.viewerRow = undefined;
  });

  // 픽스처가 **고정 날짜**다 — fx-1 은 2026-09-08T10:00Z 이고 "예정"으로 보여야 한다.
  // 시계를 얼리지 않으면 그 시각이 지나는 순간 두 테스트가 깨지고, 실제로 2026-09-08 에
  // 그렇게 됐다(CI red → alpha 배포 차단). 실패 시점이 픽스처를 쓴 날과 멀어서 원인이
  // 안 보였다 — 09:46 UTC 배포는 통과하고 10:05 배포만 실패했다.
  //
  // Date 만 얼린다 — setTimeout 까지 얼리면 Testing Library 의 waitFor 가 진행하지 못한다.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-05T00:00:00.000Z')); // 1주차(9/1) 뒤 · 2주차(9/8) 앞
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  describe('장소 카드', () => {
    const place = (name: string, id: string | null) => ({
      name,
      address: `${name} 주소`,
      latitude: id ? 37.5 : null,
      longitude: id ? 127 : null,
      provider: id ? 'kakao' : null,
      providerPlaceId: id,
    });
    const withPlace = (p: unknown) => [{ ...FIXTURES[2], place: p }];

    it('경기 장소가 리그 기본 장소와 다르면 장소 카드에 "이 경기만 장소가 달라요" 를 붙인다', () => {
      mockLeague({ fixtures: withPlace(place('다른 구장', 'kakao-2')), defaultPlace: place('기본 구장', 'kakao-1') });
      mockViewer('none');
      render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

      expect(screen.getByRole('heading', { name: '장소' })).toBeInTheDocument();
      expect(screen.getByText('이 경기만 장소가 달라요')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '길찾기' })).toBeInTheDocument();
    });

    it('기본 장소와 같은 곳이면 같은 카드만 보이고 배지는 없다', () => {
      mockLeague({ fixtures: withPlace(place('기본 구장', 'kakao-1')), defaultPlace: place('기본 구장', 'kakao-1') });
      mockViewer('none');
      render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

      expect(screen.getByRole('heading', { name: '장소' })).toBeInTheDocument();
      expect(screen.queryByText('이 경기만 장소가 달라요')).toBeNull();
    });

    it('리그 기본 장소가 없으면 비교할 기준이 없으므로 배지를 붙이지 않는다', () => {
      mockLeague({ fixtures: withPlace(place('다른 구장', null)) });
      mockViewer('none');
      render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

      expect(screen.queryByText('이 경기만 장소가 달라요')).toBeNull();
      expect(screen.getByRole('button', { name: '지도 앱에서 찾기' })).toBeInTheDocument();
    });
  });

  it('홈 팀이 비어 있는 경기도 깨지지 않고 "홈팀 미정" 으로 읽히며 팀 링크는 없다', () => {
    mockLeague({
      fixtures: [
        { teamMatchId: 'fx-n', title: '3주차', homeTeamId: null, awayTeamId: null, startAt: '2026-09-15T10:00:00.000Z', placeName: '검증장', status: 'matched', homeScore: null, awayScore: null },
        // 같은 쌍 필터가 null 을 만나도 터지지 않는지 — 팀이 다 찬 경기는 맞대결 후보에 남는다.
        ...FIXTURES,
      ],
    });
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-n" />);

    expect(screen.getByText('홈팀 미정')).toBeInTheDocument();
    expect(screen.getByText('상대팀 미정')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /팀 상세로 이동/ })).toBeNull();
  });

  it('배정됐지만 참가팀을 감추는 리그의 경기는 "미정"이 아니라 "비공개 팀"으로 읽힌다', () => {
    mockLeague({
      fixtures: [
        { teamMatchId: 'fx-h', title: '3주차', homeTeamId: null, awayTeamId: null, homeAssigned: true, awayAssigned: true, startAt: '2026-09-15T10:00:00.000Z', placeName: '검증장', status: 'matched', homeScore: null, awayScore: null },
      ],
    });
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-h" />);

    expect(screen.getAllByText('비공개 팀')).toHaveLength(2);
    expect(screen.queryByText('홈팀 미정')).toBeNull();
    expect(screen.queryByRole('link', { name: /팀 상세로 이동/ })).toBeNull();
  });

  it('예정 경기: 양팀 실명·순위·전적과 경기 칩 "예정"을 보여주고, 리그명은 리그 상세로 링크한다', () => {
    mockLeague();
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByRole('link', { name: /성수 FC 팀 상세로 이동/ })).toHaveAttribute('href', '/teams/t1?from=%2Fleague-matches%2Flg-1%2Ffixtures%2Ffx-1');
    expect(screen.getByRole('link', { name: /왕십리 유나이티드 팀 상세로 이동/ })).toHaveAttribute('href', '/teams/t2?from=%2Fleague-matches%2Flg-1%2Ffixtures%2Ffx-1');
    expect(screen.getByText('1위 · 1승 1무 0패')).toBeInTheDocument();
    // F59 — 리그 상태와 경기 상태를 대상이 적힌 칩 둘로 가른다. 대상 없는 "진행 중"은 남지 않는다.
    expect(screen.getByText('리그 · 시즌 진행 중')).toBeInTheDocument();
    expect(screen.getByText('경기 · 예정')).toBeInTheDocument();
    expect(screen.queryByText('진행 중')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '가을 리그' })).toHaveAttribute('href', '/tournaments/lg-1');
    // 대진 날짜가 9/1(1주차)·9/8(2주차) 두 날이고 이 경기는 9/8 — 2주차.
    expect(screen.getByText('2주차')).toBeInTheDocument();
    // 관전자에게는 참가팀 통로가 뜨지 않는다.
    expect(screen.queryByText('상대팀과 채팅')).not.toBeInTheDocument();
  });

  // D1: 이 화면은 더 이상 useShellOverride로 backHref를 게시하지 않는다 — 셸 뒤로가기의
  // 단일 경로인 AppBackLink가 ?from=을 직접 읽는다(app-back-link.tsx). 그래서 여기서는
  // 이 화면이 받는 것과 같은 ?from=을 AppBackLink에 직접 먹여 실제 뒤로가기 href를 본다.
  it.each([
    ['활동 기록에서 들어오면 그 화면으로', 'from=%2Fusers%2Fu1%2Frecords%3Ffrom%3D%252Fmy', '/users/u1/records?from=%2Fmy'],
    ['출처가 없으면 셸 기본값(리그 화면)을 그대로', '', '/tournaments/lg-1'],
    ['외부 주소는 무시하고 기본값을', 'from=%2F..%2F%2Fevil.example', '/tournaments/lg-1'],
  ])('뒤로가기: %s 쓴다', async (_label, query, expectedHref) => {
    navigation.searchParams = new URLSearchParams(query);
    render(<AppBackLink fallbackHref="/tournaments/lg-1">뒤로가기</AppBackLink>);
    expect(await screen.findByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', expectedHref);
    navigation.searchParams = new URLSearchParams();
  });

  it('완료 경기: 스코어를 보여주고 몰수 결과에는 몰수 뱃지를 함께 싣는다', () => {
    mockLeague({
      fixtures: [
        { ...FIXTURES[0], teamMatchId: 'fx-forfeit', homeScore: 3, awayScore: 0, isForfeit: true },
      ],
    });
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-forfeit" />);

    expect(screen.getByText('3 : 0')).toBeInTheDocument();
    expect(screen.getByText('몰수')).toBeInTheDocument();
  });

  it('같은 두 팀의 다른 대진만 맞대결 기록으로 싣는다(다른 상대 경기는 제외)', () => {
    mockLeague();
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText('이 리그 맞대결')).toBeInTheDocument();
    const h2h = screen.getByRole('link', { name: /2 : 1/ });
    expect(h2h).toHaveAttribute('href', '/league-matches/lg-1/fixtures/fx-0');
    // t1 vs t3 경기(fx-x)는 이 페어의 맞대결이 아니다.
    expect(screen.queryByRole('link', { name: /1 : 0/ })).not.toBeInTheDocument();
  });

  it('점수 비공개 경기에서는 맞대결 목록에도 숫자가 남지 않는다', () => {
    // 이 화면이 스크린샷의 자기모순이 드러난 자리다 — 본문은 "점수와 선수 기록은
    // 공개되지 않아요" 를 띄우면서 바로 아래 맞대결 줄에 다른 경기의 확정 스코어를 찍었다.
    //
    // 숫자를 **일부러 함께 넣는다**: 화면이 `scoreHidden` 이 아니라 "숫자가 없음" 에
    // 기대고 있으면 서버가 한 번이라도 숫자를 실어 보내는 날 그대로 샌다.
    mockLeague({
      fixtures: FIXTURES.map((fixture) =>
        fixture.teamMatchId === 'fx-0' ? { ...fixture, scoreHidden: true } : fixture,
      ),
    });
    mockViewer('none');
    mockRecord('present', { visibilityMode: 'status_only', scoreStatus: 'official', score: null });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText(/점수와 선수 기록은 공개되지 않아요/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /점수 비공개/ })).toHaveAttribute('href', '/league-matches/lg-1/fixtures/fx-0');
    // 스코어 표기는 `N : M`(콜론 양옆 공백) 하나뿐이다 — 시각 표기(`19:00`)와 섞이지 않는다.
    expect(screen.queryByText(/\d+ : \d+/)).not.toBeInTheDocument();
  });

  it('참가팀(approved)에게는 채팅·경기 명단 통로가 뜬다', () => {
    mockLeague();
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    // 실제 API 응답에서 state='approved'(신청서를 낸 사람)는 항상 신청팀 owner/manager이므로
    // manageableOpponentTeam=true 와 함께 온다(둘 다 team-matches.service.ts getViewer()의
    // 같은 호출에서 나온다) — canChat 이 이제 이 플래그를 직접 보므로 목도 실제 응답 모양을 따른다.
    mockViewer('approved', { manageableOpponentTeam: true });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByRole('button', { name: '상대팀과 채팅' })).toBeInTheDocument();
    // 리그 경기는 친선 참석명단이 아니라 우리 팀 경기 명단으로 간다(Task 179). 뒤로가면 이 화면으로 돌아온다.
    expect(screen.getByRole('link', { name: '경기 명단' })).toHaveAttribute(
      'href',
      '/teams/t2/games/game-1/roster?from=%2Fleague-matches%2Flg-1%2Ffixtures%2Ffx-1',
    );
    expect(screen.queryByRole('link', { name: '라인업 관리' })).not.toBeInTheDocument();
    // 아직 스코어 없는 예정 경기라 결과 링크는 뜨지 않는다.
    expect(screen.queryByText('경기 결과 보기')).not.toBeInTheDocument();
  });

  it('활동 기록에서 들어온 경우 경기 명단·결과 CTA 는 받은 출처까지 이어 붙인다', () => {
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    navigation.searchParams = new URLSearchParams('from=%2Fusers%2Fu1%2Frecords');
    mockLeague({
      fixtures: [
        ...FIXTURES.filter((f) => f.teamMatchId !== 'fx-1'),
        { teamMatchId: 'fx-1', title: '2주차', homeTeamId: 't1', awayTeamId: 't2', startAt: '2026-09-08T10:00:00.000Z', placeName: '검증장', status: 'completed', homeScore: 3, awayScore: 2 },
      ],
    });
    mockViewer('approved', { manageableOpponentTeam: true });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    const selfHref = '/league-matches/lg-1/fixtures/fx-1?from=%2Fusers%2Fu1%2Frecords';
    expect(screen.getByRole('link', { name: '경기 명단' })).toHaveAttribute('href', `/teams/t2/games/game-1/roster?from=${encodeURIComponent(selfHref)}`);
    expect(screen.getByRole('link', { name: '경기 결과 보기' })).toHaveAttribute('href', `/team-matches/fx-1/result?from=${encodeURIComponent(selfHref)}`);
    navigation.searchParams = new URLSearchParams();
  });

  // 정본 §4 가 이의 경로를 없앴고 Task 166 이 화면·알림까지 지웠다(api.ts:1100). 예전 라벨
  // "결과 상세·이의 제기"는 서버에 없는 행동을 약속한다 — 그 어휘가 다시 새는지까지 본다.
  it('결과가 있는 경기의 링크는 "경기 결과 보기"이고 이의 어휘가 남아 있지 않다', () => {
    mockLeague({
      fixtures: [
        ...FIXTURES.filter((f) => f.teamMatchId !== 'fx-1'),
        { teamMatchId: 'fx-1', title: '2주차', homeTeamId: 't1', awayTeamId: 't2', startAt: '2026-09-08T10:00:00.000Z', placeName: '검증장', status: 'completed', homeScore: 3, awayScore: 2 },
      ],
    });
    mockViewer('approved', { manageableOpponentTeam: true });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByRole('link', { name: '경기 결과 보기' })).toHaveAttribute(
      'href',
      '/team-matches/fx-1/result?from=%2Fleague-matches%2Flg-1%2Ffixtures%2Ffx-1',
    );
    expect(document.body.textContent).not.toContain('이의');
  });

  // alpha 실측(2026-08-25) — 리그 대진 신청서는 운영자가 만들어서 away 팀 팀장의
  // viewerState 는 'approved' 가 아니라 'none' 이다. 결과 승인 게이트 필드로 판정해야
  // 카드가 뜬다.
  //
  // 2026-08-27 정정: 예전엔 여기서 "채팅 버튼은 숨는다"까지 단언했는데, 그게 바로 감사가
  // 잡은 결함이었다 — canChat 이 서버(chat.service.ts assertCanUseTeamMatchChat, 양 팀
  // owner/manager 허용)보다 좁은 host_team/approved 게이트를 써서, 신청서를 대신 낸
  // 운영자 때문에 away 팀장은 채팅에 영원히 못 들어갔다(alpha 실측). canChat 을
  // manageableHostTeam/manageableOpponentTeam 기준으로 바꿔 서버 권한과 맞춘 뒤에는
  // away 팀장도 채팅 버튼을 봐야 한다 — 이 테스트는 그 새 계약을 고정한다.
  it('away 팀 팀장(manageableOpponentTeam)에게도 채팅·경기 명단 통로가 뜬다', () => {
    mockLeague();
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    mockViewer('none', { manageableOpponentTeam: true });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText('우리 팀 경기')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '경기 명단' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '상대팀과 채팅' })).toBeInTheDocument();
  });

  it('참여도 관리 권한도 없는 뷰어(일반 팀원 등)에게는 채팅 버튼이 뜨지 않는다', () => {
    mockLeague();
    mockViewer('none', { participantMember: true });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText('우리 팀 경기')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '상대팀과 채팅' })).not.toBeInTheDocument();
  });

  // 2026-08-25 사용자 지시 — 대회 경기 상세의 UI/UX(득점 기록·영상·라인업 등)가 리그
  // 경기에도 모두 있어야 한다. 기록 API 가 응답하면 대회와 같은 본문을 임베드한다.
  it('기록이 있으면 대회 경기 상세와 같은 본문(주차 헤더·득점·카드 섹션)과 리그 순위·전적 카드가 뜬다', () => {
    mockLeague();
    mockViewer('none', { participantMember: true });
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    // MatchDetailContent 헤더의 주차(칩의 주차 표기는 이때 숨는다 — 중복 방지).
    expect(screen.getAllByText('2주차')).toHaveLength(1);
    // [P2] 섹션 제목이 페이지 제목("경기 기록")과 겹치던 것을 실제 내용 이름으로 바꿨다.
    expect(screen.getByText('득점·카드')).toBeInTheDocument();
    expect(screen.getByText('기록된 이벤트가 없어요')).toBeInTheDocument();
    // 리그 고유 문맥 — 순위·전적 카드는 기록 본문과 함께 유지된다.
    expect(screen.getByText('리그 순위·전적')).toBeInTheDocument();
    // 폴백 요약 카드는 렌더되지 않는다(같은 정보 중복 방지) — 폴백에만 있는 팀 링크로 판정.
    expect(screen.queryByRole('link', { name: '성수 FC 팀 상세로 이동' })).not.toBeInTheDocument();
    // 경기 상태는 위 칩이 말한다 — 기록 헤더 일시 줄에 " · 종료"를 겹쳐 싣지 않는다.
    expect(screen.queryByText(/ · 종료/)).not.toBeInTheDocument();
    // "내 기록 연결"은 우리 팀 출전 카드 아래 한 줄(link)로 리그 인자 그대로 실린다(F61).
    expect(screen.getByTestId('league-claim-section')).toHaveTextContent('lg-1/fx-1/link');
    // 기록 연결 승인함도 기록의 gameId 로 함께 실린다.
    expect(screen.getByTestId('attest-section')).toHaveTextContent('game-1');
  });

  it('기록이 있어도 비참가자에게는 API가 거부할 내 기록 연결 진입점을 보여주지 않는다', () => {
    mockLeague();
    mockViewer('none');
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText('득점·카드')).toBeInTheDocument();
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();
  });

  it.each(['approved', 'host_team'] as const)('legacy viewer state(%s)만 있고 현재 참가 권한 플래그가 없으면 claim을 보여주지 않는다', (state) => {
    mockLeague();
    mockViewer(state);
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    // 공개 기록은 유지하지만, 서버가 403으로 거부할 claim affordance는 숨긴다.
    expect(screen.getByText('득점·카드')).toBeInTheDocument();
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();
  });

  it('양 팀 manager 권한 플래그가 있으면 legacy state와 무관하게 claim을 보여준다', () => {
    mockLeague();
    mockViewer('none', { manageableOpponentTeam: true });
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByTestId('league-claim-section')).toBeInTheDocument();
  });

  it('참가자 권한을 다시 잃으면 재렌더링에서 내 기록 연결 진입점을 제거한다', () => {
    mockLeague();
    mockRecord('present');
    let viewer = { participantMember: true };
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    useV1TeamMatchMock.mockImplementation(() => ({ data: { id: 'fx-1', viewer } }) as never);
    useV1ResolveChatRoomMock.mockReturnValue({ mutate: vi.fn(), isPending: false } as never);

    const view = render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.getByTestId('league-claim-section')).toBeInTheDocument();

    viewer = { participantMember: false };
    view.rerender(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();
  });

  it('참가자 범위를 확인할 수 없을 때는 내 기록 연결 진입점을 보류한다', () => {
    mockLeague();
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    useV1TeamMatchMock.mockReturnValue({ data: undefined, isPending: true, isError: false } as never);
    useV1ResolveChatRoomMock.mockReturnValue({ mutate: vi.fn(), isPending: false } as never);
    const view = render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();

    useV1TeamMatchMock.mockReturnValue({ data: undefined, isPending: false, isError: true } as never);
    view.rerender(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();
  });

  it('F61: 경기 시작 전에는 참가자에게도 내 기록 연결 입구가 없다', () => {
    mockLeague();
    mockViewer('none', { participantMember: true });
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    rosterView.gameState = 'SCHEDULED';
    const view = render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();

    rosterView.gameState = 'LIVE';
    view.rerender(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.getByTestId('league-claim-section')).toBeInTheDocument();
  });

  it('F61: 명단에 계정이 연결된 선수에겐 없고, 계정 없이 기록되는 선수에게만 뜬다', () => {
    mockLeague();
    mockViewer('none', { participantMember: true });
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    rosterView.viewerRow = { accountLinked: true };
    const view = render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();

    rosterView.viewerRow = { accountLinked: false };
    view.rerender(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.getByTestId('league-claim-section')).toBeInTheDocument();
  });

  it('기록에 경기 영상이 있으면 대회와 동일한 경기 영상 섹션이 뜬다', () => {
    mockLeague();
    mockViewer('none');
    mockRecord('present', { videos: [{ id: 'v1', title: '전반 하이라이트', url: 'https://www.youtube.com/watch?v=x' }] });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText('경기 영상')).toBeInTheDocument();
    expect(screen.getByText('전반 하이라이트')).toBeInTheDocument();
  });

  it('킥오프 지난 미제출 대진: 진행 중이면 "결과 대기"가 어디에도 없고, 기록이 없으면 칩만 "결과 대기"를 말한다', () => {
    // 2주차 대진을 킥오프(9/4) 뒤 · 결과 미제출로 둔다 — 공개 대진만 보면 '결과 대기' 단계다.
    const kickedOff = FIXTURES.map((fixture) =>
      fixture.teamMatchId === 'fx-1' ? { ...fixture, startAt: '2026-09-04T10:00:00.000Z' } : fixture,
    );
    mockLeague({ fixtures: kickedOff });
    mockViewer('none');
    mockRecord('present', { status: 'live', resultState: null, scoreStatus: null, score: { home: 1, away: 0, penalties: null } });
    const live = render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.getByText('경기 · 진행 중')).toBeInTheDocument();
    expect(live.container.textContent).not.toContain('결과 대기');
    live.unmount();

    // 대조군: 기록 404 폴백 — 단계는 칩 하나가 말하고 가운데 칸은 'vs'.
    mockRecord('absent');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    expect(screen.getAllByText(/결과 대기/)).toHaveLength(1);
    expect(screen.getByText('경기 · 결과 대기')).toBeInTheDocument();
    expect(screen.getByText('vs')).toBeInTheDocument();
  });

  // W4-V13 — 대진 목록은 폴링하지 않아 경기가 끝나도 LIVE 로 남는다. 10초마다 새로 읽는 기록이 끝났다고 하면 그쪽을 따른다.
  it('대진 목록이 아직 LIVE 여도 기록이 끝났다고 하면 칩은 "진행 중"이 아니다', () => {
    const staleLive = FIXTURES.map((fixture) => (fixture.teamMatchId === 'fx-1' ? { ...fixture, gameState: 'LIVE' } : fixture));
    mockLeague({ fixtures: staleLive });
    mockViewer('none');
    mockRecord('present', { status: 'ended', resultState: null, scoreStatus: null, score: null });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText('경기 · 결과 대기')).toBeInTheDocument();
    expect(screen.queryByText('경기 · 진행 중')).not.toBeInTheDocument();
  });

  it('기록 API 가 404 면 자체 요약 카드로 폴백한다(게임 미공개 대진)', () => {
    mockLeague();
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    // 폴백 카드는 팀·일시·장소를 싣고, 단계는 위 경기 칩 하나가 말한다 — "매칭됨" 같은 기본 상태 배지는 없다(F47).
    expect(screen.getByRole('link', { name: '성수 FC 팀 상세로 이동' })).toBeInTheDocument();
    expect(screen.getByText('경기 · 예정')).toBeInTheDocument();
    expect(screen.getByText('vs')).toBeInTheDocument();
    expect(screen.queryByText('매칭됨')).not.toBeInTheDocument();
    // 게임 미공개 대진에는 연결할 기록이 화면에 없다 — claim 배너도 싣지 않는다.
    expect(screen.queryByTestId('league-claim-section')).not.toBeInTheDocument();
  });

  it('기록 API 의 404 외 오류(5xx 등)는 폴백으로 숨기지 않고 오류 상태를 보여준다', () => {
    mockLeague();
    mockViewer('none');
    mockRecord('server-error');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    // extractErrorMessage 는 서버가 준 메시지를 그대로 노출한다.
    expect(screen.getByText('서버 오류')).toBeInTheDocument();
    // 폴백 요약 카드는 함께 뜨지 않는다 — 장애를 정상 화면처럼 보이게 하지 않는다.
    expect(screen.queryByRole('link', { name: '성수 FC 팀 상세로 이동' })).not.toBeInTheDocument();
  });

  it('리그에 없는 경기 id 는 오류 안내와 리그로 돌아가는 링크를 보여준다', () => {
    mockLeague();
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="no-such" />);

    expect(screen.getByText(/해당 경기를 찾을 수 없어요/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '리그 순위표·일정으로 이동' })).toHaveAttribute('href', '/tournaments/lg-1/bracket?tab=standings');
    // Wave 5 — 대진이 방금 재생성돼 목록이 갱신됐을 수 있으니 재시도 버튼도 함께 준다.
    expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeInTheDocument();
  });

  it('리그 상세에서 왔어도 순위 탭으로 이동하고 복귀 체인을 보존한다', () => {
    navigation.searchParams = new URLSearchParams('from=%2Fleague-matches%2Flg-1%3Ffrom%3D%252Fhome');
    mockLeague();
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    const parentWithChain = '/tournaments/lg-1/bracket?tab=standings&from=%2Ftournaments%2Flg-1%3Ffrom%3D%252Fhome';
    expect(screen.getByRole('link', { name: '전체 순위표·일정 보기' })).toHaveAttribute('href', parentWithChain);
    navigation.searchParams = new URLSearchParams();
  });

  it('홈에서 들어온 경기의 전체 순위표 버튼은 진행 화면의 리그 순위 탭을 연다', () => {
    navigation.searchParams = new URLSearchParams('from=%2Fhome');
    mockLeague();
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByRole('link', { name: '전체 순위표·일정 보기' })).toHaveAttribute(
      'href', '/tournaments/lg-1/bracket?tab=standings&from=%2Fhome',
    );
    navigation.searchParams = new URLSearchParams();
  });
  it('다른 화면에서 왔어도 순위 탭으로 이동하고 그 출처를 잇는다', () => {
    navigation.searchParams = new URLSearchParams('from=%2Fusers%2Fu1%2Frecords');
    mockLeague();
    mockViewer('none');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByRole('link', { name: '전체 순위표·일정 보기' })).toHaveAttribute('href', '/tournaments/lg-1/bracket?tab=standings&from=%2Fusers%2Fu1%2Frecords');
    navigation.searchParams = new URLSearchParams();
  });

  describe('리그 상세 복귀 링크 — 받은 출처(from)에 따라 달라진다', () => {
    const upstream = '/tournaments?kind=league&page=2#league-list';
    const parentLink = () => screen.getByRole('link', { name: '가을 리그' });
    const renderFrom = (from: string | null) => {
      navigation.searchParams = from === null ? new URLSearchParams() : new URLSearchParams({ from });
      mockLeague();
      mockViewer('none');
      render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);
    };
    afterEach(() => {
      navigation.searchParams = new URLSearchParams();
    });

    it('같은 리그에서 온 출처는 일정 필터·hash·상위 출처를 그대로 가진 채 리그 상세로 돌아간다', () => {
      const source = `/tournaments/lg-1?schedule=upcoming&from=${encodeURIComponent(upstream)}&extra=keep#league-schedule`;
      renderFrom(source);

      expect(parentLink()).toHaveAttribute('href', source);
    });

    it('옛 /league-matches 주소로 받은 같은 리그 출처도 /tournaments 주소로 바꿔 그대로 돌려준다', () => {
      renderFrom(`/league-matches/lg-1?schedule=upcoming&from=${encodeURIComponent(upstream)}#league-schedule`);

      expect(parentLink()).toHaveAttribute('href', `/tournaments/lg-1?schedule=upcoming&from=${encodeURIComponent(upstream)}#league-schedule`);
    });

    it.each([
      ['출처가 없으면', null],
      ['외부 주소면', 'https://unsafe.example/league'],
      ['프로토콜 상대 주소면', '//unsafe.example/league'],
      ['경로 우회 주소면', '/..//unsafe.example/league'],
    ])('%s 리그 상세 기본 주소로만 돌아간다', (_label, from) => {
      renderFrom(from);

      expect(parentLink()).toHaveAttribute('href', '/tournaments/lg-1');
    });

    it('다른 리그에서 온 출처는 현재 리그 링크를 바꾸지 않고 상위 체인으로만 잇는다', () => {
      const other = '/tournaments/other-league?schedule=upcoming#league-schedule';
      renderFrom(other);

      expect(parentLink()).toHaveAttribute('href', `/tournaments/lg-1?from=${encodeURIComponent(other)}`);
    });
  });
});

describe('LeagueFixtureDetailClient — 우리 팀 출전(Task 179)', () => {
  afterEach(() => {
    useMyMatchRosterTeamMock.mockReturnValue({ status: 'none' });
  });

  it('두 팀 id·기록의 gameId 로 우리 팀을 찾고, 카드를 기록 헤더 아래에 둔다', () => {
    mockLeague();
    mockViewer('none', { participantMember: true });
    mockRecord('present');
    useMyMatchRosterTeamMock.mockReturnValue(RESOLVED_TEAM);
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(useMyMatchRosterTeamMock).toHaveBeenLastCalledWith({ teamIds: ['t1', 't2'], gameId: 'game-1' });
    expect(screen.getAllByTestId('roster-card')).toHaveLength(1);
  });

  it('기록이 비공개(404)면 팀매치 상세의 gameId 로 찾고 카드는 요약 카드 아래 한 번만 뜬다', () => {
    mockLeague();
    mockViewer('none', { participantMember: true });
    useV1TeamMatchMock.mockReturnValue({
      data: { id: 'fx-1', gameId: 'game-9', viewer: { state: 'none', participantMember: true } },
    } as never);
    mockRecord('absent');
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(useMyMatchRosterTeamMock).toHaveBeenLastCalledWith({ teamIds: ['t1', 't2'], gameId: 'game-9' });
    expect(screen.getAllByTestId('roster-card')).toHaveLength(1);
  });

  it('우리 팀 사이드를 못 찾으면 경기 명단 링크도, 옛 라인업 링크도 없다', () => {
    mockLeague();
    mockViewer('approved', { manageableOpponentTeam: true });
    render(<LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />);

    expect(screen.getByText('우리 팀 경기')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '경기 명단' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '라인업 관리' })).not.toBeInTheDocument();
  });
});
