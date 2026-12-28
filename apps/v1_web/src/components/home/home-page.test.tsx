import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomePageView } from './home-page';
import { getIdleWeather } from './home-client-model';
import { getHomeViewModel } from './home.view-model';
import type { V1TeamMatch, V1TournamentListItem } from '@/types/api';
import type { HomeMatchCard, HomeViewModel } from './home.types';

// 날짜별 목록은 자기 테스트(home-match-feed)에서 본다 — 여기서는 홈의 나머지 블록만 확인한다.
vi.mock('@/components/home/home-match-feed', () => ({ HomeMatchFeed: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// HomeAdBanner asks the ads API through React Query; its own test covers the creative. Here only the slot matters.
vi.mock('@/components/ads/home-ad-banner', () => ({ HomeAdBanner: () => <div data-testid="home-ad-banner" /> }));

const useV1AllTournamentsMock = vi.hoisted(() =>
  vi.fn(() => ({ data: [] as V1TournamentListItem[], isPending: false, isError: false, isLoading: false, refetch: vi.fn() })),
);

const useV1TournamentsMock = vi.hoisted(() =>
  vi.fn(() => ({ data: { items: [] as V1TournamentListItem[] }, isPending: false, isError: false })),
);
// 옆 "진행 중인 대회" 위젯은 진행 중(in_progress) 대회 앞 4개를 따로 받는다(리그 추천의 kind=league 조회와 다른 요청).
const sidebarTournamentsMock = vi.hoisted(() =>
  vi.fn((_params?: { status?: string; limit?: number }) => ({ data: { items: [] as V1TournamentListItem[] }, isPending: false, isError: false, isLoading: false })),
);
const leaguesMock = vi.hoisted(() => {
  const items = [
    {
      leagueId: 'league-1',
      title: '테스트 리그',
      state: 'active',
      startsOn: '2026-09-01',
      endsOn: '2026-11-01',
      sport: { sportId: 's1', code: 'futsal', name: '풋살' },
      region: { regionId: 'r1', name: '서울' },
      seriesId: null,
      tier: null,
      tierLabel: null,
      seasonNo: null,
      seriesTitle: null,
      teamCount: 2,
    },
  ];
  return vi.fn(() => ({ data: { items }, isPending: false, isLoading: false, isError: false, refetch: vi.fn() }));
});
const useV1TeamMatchesMock = vi.hoisted(() =>
  vi.fn(() => ({ data: { items: [] as V1TeamMatch[] }, isPending: false, isError: false })),
);

const reviewMocks = vi.hoisted(() => ({
  hasSession: vi.fn(() => false),
  tournamentPending: vi.fn(() => ({ data: [] as Array<{ tournamentId: string; tournamentTitle: string }> })),
  eventPending: vi.fn(() => ({ data: { items: [] as Array<{ remainingCount: number }> } })),
}));

vi.mock('@/lib/session-storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/session-storage')>()),
  hasStoredV1Session: reviewMocks.hasSession,
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1PendingTournamentReviews: reviewMocks.tournamentPending,
    useV1Reviews: reviewMocks.eventPending,
    useV1AllTournaments: useV1AllTournamentsMock,
    useV1Tournaments: (params?: { kind?: string; status?: string; limit?: number }) =>
      (params?.kind === 'league' ? useV1TournamentsMock() : sidebarTournamentsMock(params)),
    useV1TeamMatches: useV1TeamMatchesMock,
    useV1LeagueMatches: () => leaguesMock(),
    useV1LineupTodos: () => ({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() }),
  };
});

function matchCard(id: string): HomeMatchCard {
  return {
    id,
    sport: 'futsal',
    sportLabel: '풋살',
    title: `매치 ${id}`,
    venue: '서울 풋살장',
    date: '9/24',
    time: '19:00',
    currentParticipants: 6,
    maxParticipants: 10,
    actionLabel: '신청하기',
    imageUrl: null,
  };
}

function buildModel(overrides: Partial<HomeViewModel> = {}): HomeViewModel {
  return {
    viewerName: '테스터',
    signedOut: false,
    network: false,
    hasNewNotification: false,
    chatUnreadCount: 0,
    chatHref: '/chat',
    chatStatus: 'ready',
    chatRooms: [],
    stats: {
      monthlyActivity: 3,
      monthlyActivitySub: '3경기',
      mannerScore: '90',
      mannerScoreSub: '상위 10%',
      joined: 3,
      trustState: 'ok',
      pending: '',
    },
    featuredMatch: matchCard('featured-1'),
    recommendedMatches: [matchCard('rec-1')],
    quickActions: [],
    weather: { city: '서울', temp: 20, cond: '맑음', wind: 2 },
    popup: null,
    notices: [],
    bannerDecision: { showPhoneVerify: false, nudge: 'recordConsent', deferred: [] },
    recordConsentNudge: { pendingCount: 2, mentionsRanking: false, saving: false, granting: false, onGrant: vi.fn(), onDecline: vi.fn(), onDismiss: vi.fn() },
    ...overrides,
  };
}

describe('HomePageView — 오늘의 추천에 리그·팀매치', () => {
  it('신청 가능한 리그(마감 가장 가까운 것)와 팀매치를 한 장씩 싣는다', () => {
    const league = (id: string, registrationDeadlineAt: string) => ({
      id,
      title: `리그 ${id}`,
      kind: 'regular_league',
      status: 'open',
      registrationDeadlineAt,
      scheduledAt: null,
      venue: '서울',
      coverImageUrl: null,
      campaignSlug: null,
      sport: { code: 'futsal', name: '풋살' },
    }) as unknown as V1TournamentListItem;
    useV1TournamentsMock.mockReturnValue({
      data: {
        items: [
          league('league-closed', '2000-01-01T00:00:00.000Z'),
          league('league-later', '2099-12-01T00:00:00.000Z'),
          league('league-soon', '2099-11-01T00:00:00.000Z'),
        ],
      },
      isPending: false,
      isError: false,
    });
    useV1TeamMatchesMock.mockReturnValue({
      data: {
        items: [{
          // 목록 API 의 실제 모양 — id·sportName·placeName 없이 teamMatchId·sport·place 로 온다.
          teamMatchId: 'tm-1',
          title: '토요일 친선전',
          sport: { sportId: 's1', name: '풋살' },
          place: { name: '마포 풋살장' },
          hostTeam: { teamId: 't1', name: 'FC 번개' },
          startsAt: '2099-11-02T10:00:00.000Z',
          imageUrl: null,
        } as unknown as V1TeamMatch],
      },
      isPending: false,
      isError: false,
    });

    render(<HomePageView model={buildModel()} />);

    expect(screen.getByRole('link', { name: /리그 league-soon/ })).toHaveAttribute('href', '/tournaments/league-soon');
    expect(screen.queryByRole('link', { name: /리그 league-later/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /리그 league-closed/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /토요일 친선전/ })).toHaveAttribute('href', '/team-matches/tm-1');
    expect(screen.getByText('마포 풋살장 · FC 번개')).toBeInTheDocument();
    // 홈 방문자마다 팀매치 목록을 15초마다 다시 받지 않는다 — 폴링을 켜는 옵션 없이 부른다(훅 기본값이 꺼짐).
    expect(useV1TeamMatchesMock).toHaveBeenCalledWith({ status: 'recruiting', kind: 'friendly', sort: 'recommended', limit: 1 });
  });
});

describe('HomePageView 상세 링크는 돌아올 곳 꼬리 없이 주소 하나다', () => {
  it('keeps the featured match card link clean', () => {
    render(<HomePageView model={buildModel()} />);
    const link = screen.getByRole('link', { name: /매치 featured-1/ });
    expect(link).toHaveAttribute('href', '/matches/featured-1');
  });

  it('keeps the recommended match rail link clean', () => {
    render(<HomePageView model={buildModel()} />);
    const link = screen.getByRole('link', { name: /매치 rec-1/ });
    expect(link).toHaveAttribute('href', '/matches/rec-1');
  });

  it('keeps the sidebar league card link clean', () => {
    render(<HomePageView model={buildModel()} />);
    const link = screen.getByRole('link', { name: /정규 리그 상세 보기 — 테스트 리그/ });
    expect(link).toHaveAttribute('href', '/tournaments/league-1');
  });

  it('keeps the record-consent nudge "어떤 기록인지 보기" link clean', () => {
    render(<HomePageView model={buildModel()} />);
    const link = screen.getByRole('link', { name: '어떤 기록인지 보기' });
    expect(link).toHaveAttribute('href', '/my/settings/record-consent');
  });

  it('shows the latest pending record in the record-consent nudge, and only promises what the user will actually get', () => {
    const latestRecord = {
      caption: '9/30 (수) · 마포 주말 리그',
      result: 'WON' as const,
      matchup: '마포 FC vs 합정 유나이티드',
      stats: '내 기록 · 1골 · 1도움',
    };
    const nudge = { pendingCount: 2, saving: false, granting: false, onGrant: vi.fn(), onDecline: vi.fn(), onDismiss: vi.fn() };
    const { rerender } = render(
      <HomePageView model={buildModel({ recordConsentNudge: { ...nudge, latestRecord, mentionsRanking: true } })} />,
    );

    expect(screen.getByText('2경기가 공개를 기다려요')).toBeInTheDocument();
    expect(screen.getByText('9/30 (수) · 마포 주말 리그')).toBeInTheDocument();
    expect(screen.getByText('승')).toBeInTheDocument();
    expect(screen.getByText('마포 FC vs 합정 유나이티드')).toBeInTheDocument();
    expect(screen.getByText('내 기록 · 1골 · 1도움')).toBeInTheDocument();
    expect(screen.getByText('공개하면 프로필과 득점·도움 순위에 내 이름이 나와요.')).toBeInTheDocument();

    // 순위에 오르지 않는 사람에게는 순위를 약속하지 않고, 기록 조회가 실패해도 배너는 한 줄 없이 뜬다.
    rerender(<HomePageView model={buildModel({ recordConsentNudge: { ...nudge, mentionsRanking: false } })} />);
    expect(screen.getByText('공개하면 프로필에 내 기록이 나와요.')).toBeInTheDocument();
    expect(screen.queryByText(/득점·도움 순위/)).not.toBeInTheDocument();
    expect(screen.queryByText('내 기록 · 1골 · 1도움')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '공개하기' })).toBeInTheDocument();
  });

  it('공개 저장이 실패하면 배너 안에 오류를 알리고, 다시 누를 수 있게 둔다', () => {
    const nudge = { pendingCount: 2, mentionsRanking: false, saving: false, granting: false, onGrant: vi.fn(), onDecline: vi.fn(), onDismiss: vi.fn() };
    const { rerender } = render(<HomePageView model={buildModel({ recordConsentNudge: nudge })} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(
      <HomePageView
        model={buildModel({ recordConsentNudge: { ...nudge, errorMessage: '공개하지 못했어요. 잠시 후 다시 시도해 주세요.' } })}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('공개하지 못했어요. 잠시 후 다시 시도해 주세요.');
    expect(screen.getByRole('button', { name: '공개하기' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '공개하지 않을래요' })).toBeEnabled();
  });

  it('「공개하지 않을래요」는 X(이번만 넘기기)와 다른 동작을 부르고, 저장 중에는 두 버튼이 눌리지 않으며, 실패하면 배너 안에 알린다', () => {
    const onDecline = vi.fn();
    const onDismiss = vi.fn();
    const onGrant = vi.fn();
    const nudge = { pendingCount: 2, mentionsRanking: false, saving: false, granting: false, onGrant, onDecline, onDismiss };
    const { rerender } = render(<HomePageView model={buildModel({ recordConsentNudge: nudge })} />);

    fireEvent.click(screen.getByRole('button', { name: '공개하지 않을래요' }));
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onGrant).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '경기 기록 공개 안내 닫기' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDecline).toHaveBeenCalledTimes(1);

    // 거절을 저장하는 동안에도 공개하기 글자는 그대로다 — 공개하기를 누른 적이 없다.
    rerender(<HomePageView model={buildModel({ recordConsentNudge: { ...nudge, saving: true } })} />);
    expect(screen.getByRole('button', { name: '공개하지 않을래요' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '공개하기' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '적용 중' })).not.toBeInTheDocument();

    // 공개하기를 저장하는 동안에만 「적용 중」이다.
    rerender(<HomePageView model={buildModel({ recordConsentNudge: { ...nudge, saving: true, granting: true } })} />);
    expect(screen.getByRole('button', { name: '적용 중' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '공개하지 않을래요' })).toBeDisabled();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    rerender(
      <HomePageView
        model={buildModel({ recordConsentNudge: { ...nudge, errorMessage: '공개 안 함을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.' } })}
      />,
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('공개 안 함을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
    expect(screen.getByRole('button', { name: '공개하지 않을래요' })).toBeEnabled();
  });

  it('keeps the sidebar tournament widget link clean', () => {
    sidebarTournamentsMock.mockReturnValueOnce({
      data: { items: [
        {
          id: 'tour-1',
          title: '테스트 대회',
          scheduledAt: null,
          scheduledEndAt: null,
          sport: { code: 'futsal', name: '풋살' },
          confirmedCount: 4,
          teamCount: 8,
        } as V1TournamentListItem,
      ] },
      isPending: false,
      isError: false,
      isLoading: false,
    });

    render(<HomePageView model={buildModel()} />);

    // 모바일 대회 줄에도 같은 제목의 링크가 있어 사이드바 위젯으로 좁힌다.
    const link = screen.getByRole('link', { name: '대회 상세 보기 — 테스트 대회' });
    expect(link).toHaveAttribute('href', '/tournaments/tour-1');
  });

  it('"진행 중인 대회" 위젯은 접수 중이 아니라 진행 중 상태의 대회만 요청한다', () => {
    sidebarTournamentsMock.mockClear();
    render(<HomePageView model={buildModel()} />);

    expect(screen.getByText('진행 중인 대회')).toBeInTheDocument();
    expect(sidebarTournamentsMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'in_progress' }));
    expect(sidebarTournamentsMock).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'open' }));
    // 비어 있을 때 문구도 제목과 같은 말이다 — 접수 중 대회가 없다는 안내가 아니다.
    expect(screen.getByText('지금 진행 중인 대회가 없어요.')).toBeInTheDocument();
    expect(screen.queryByText('현재 모집 중인 대회가 없어요.')).not.toBeInTheDocument();
  });

  // isLoading: false 는 서버 렌더에서 쿼리가 아직 돌지 않은 모양이다.
  it.each([
    ['아직 받지 못했으면', { isPending: true, isError: false }, '대회 목록을 가져오고 있어요…'],
    ['받지 못하고 실패했으면', { isPending: false, isError: true }, '대회 목록을 불러오지 못했어요.'],
  ])('대회 목록을 %s 「없어요」라고 말하지 않는다', (_when, state, text) => {
    sidebarTournamentsMock.mockReturnValueOnce({ data: { items: [] }, isLoading: false, ...state });
    render(<HomePageView model={buildModel()} />);

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText('지금 진행 중인 대회가 없어요.')).not.toBeInTheDocument();
  });

  it.each([
    ['아직 받지 못했으면', { isPending: true, isError: false }, '정규 리그 목록을 가져오고 있어요…'],
    ['받지 못하고 실패했으면', { isPending: false, isError: true }, '정규 리그 목록을 불러오지 못했어요.'],
    ['받았는데 0건이면', { isPending: false, isError: false }, '현재 진행 중인 정규 리그가 없어요.'],
  ])('정규 리그 목록을 %s 그 상태 그대로 말한다', (_when, state, text) => {
    leaguesMock.mockReturnValueOnce({ data: { items: [] }, isLoading: false, refetch: vi.fn(), ...state });
    render(<HomePageView model={buildModel()} />);

    const widget = screen.getByText('진행 중인 정규 리그').closest('.tm-home-sidebar-notices');
    expect(widget?.querySelector(':scope > .tm-text-caption')?.textContent).toBe(text);
  });

  it('홈 응답이 실패하면 공지가 없다고 말하지 않는다', () => {
    render(<HomePageView model={buildModel({ network: true, retry: vi.fn() })} />);

    expect(screen.getByText('공지사항을 불러오지 못했어요.')).toBeInTheDocument();
    expect(screen.queryByText('새 공지사항이 없어요.')).not.toBeInTheDocument();
  });
});

describe('HomePageView — 대기 중인 신청 부제', () => {
  const pendingStats = {
    monthlyActivity: 0,
    monthlyActivitySub: '대기 중인 신청 2건',
    mannerScore: '90',
    mannerScoreSub: '상위 10%',
    joined: 0,
    trustState: 'ok',
    pending: '대기 중인 신청 2건',
  };

  it('링크가 있으면 부제를 눌러 신청·참여 매치(개인 매치)로 간다', () => {
    render(<HomePageView model={buildModel({ stats: pendingStats, pendingApplicationsHref: '/my/matches/joined?type=personal' })} />);

    expect(screen.getByRole('link', { name: '대기 중인 신청 2건' })).toHaveAttribute('href', '/my/matches/joined?type=personal');
  });

  it('대기 중인 신청이 없을 때의 부제는 링크가 아니라 글자만이다', () => {
    render(<HomePageView model={buildModel({ stats: { ...pendingStats, monthlyActivitySub: '매치·팀 경기·대회 합산' } })} />);

    expect(screen.getByText('매치·팀 경기·대회 합산')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '매치·팀 경기·대회 합산' })).not.toBeInTheDocument();
  });
});

describe('HomePageView — 맨 위 "다음 경기" 자리 (Task 180 G7)', () => {
  const nextGame = {
    gameId: 'game-1',
    teamMatchId: 'tm-1',
    competitionKind: 'LEAGUE' as const,
    competitionId: 'league-1',
    title: '마포 주말 리그 1주차',
    opponentName: '합정 유나이티드',
    scheduledAt: '2099-01-01T10:00:00.000Z',
    placeName: null,
    teamId: 'team-a',
    teamName: '마포 FC',
    viewerCanManage: false,
    viewerParticipating: true,
    participantCount: 10,
  };

  const noRequests = { pendingInvitations: null, pendingJoinRequests: null };

  it('다음 경기가 있으면 그 카드를 그리고 빈 상태는 없다', () => {
    render(<HomePageView model={buildModel({ teamActivity: { hasTeam: true, nextGame, ...noRequests } })} />);
    expect(screen.getByRole('heading', { name: 'vs 합정 유나이티드' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '먼저 해 볼 일' })).not.toBeInTheDocument();
  });

  it('팀이 없는 새 가입자에게는 같은 자리가 "먼저 해 볼 일" — 팀 만들기·팀 찾기·매치 둘러보기', () => {
    render(<HomePageView model={buildModel({ teamActivity: { hasTeam: false, nextGame: null, ...noRequests } })} />);
    const starter = screen.getByRole('region', { name: '먼저 해 볼 일' });
    expect(starter).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 만들기' })).toHaveAttribute('href', '/teams/new');
    expect(screen.getByRole('link', { name: '팀 찾기' })).toHaveAttribute('href', '/teams');
    expect(screen.getByRole('link', { name: '매치 둘러보기' })).toHaveAttribute('href', '/matches');
  });

  it('팀은 있고 잡힌 경기가 없으면 아무것도 그리지 않는다(빈 상태는 새 가입자 전용)', () => {
    render(<HomePageView model={buildModel({ teamActivity: { hasTeam: true, nextGame: null, ...noRequests } })} />);
    expect(screen.queryByRole('region', { name: '먼저 해 볼 일' })).not.toBeInTheDocument();
    expect(screen.queryByText('다음 경기')).not.toBeInTheDocument();
  });

  it('서버가 팀 정보를 계산하지 못했거나(null) 로그아웃 상태면 "팀 없음"으로 읽지 않는다', () => {
    const { rerender } = render(<HomePageView model={buildModel({ teamActivity: null })} />);
    expect(screen.queryByRole('region', { name: '먼저 해 볼 일' })).not.toBeInTheDocument();

    rerender(<HomePageView model={buildModel({ signedOut: true, teamActivity: { hasTeam: false, nextGame: null, ...noRequests } })} />);
    expect(screen.queryByRole('region', { name: '먼저 해 볼 일' })).not.toBeInTheDocument();
  });
});

describe('HomePageView — 팀 초대·가입 신청 유도 배너 (Task 180 G7)', () => {
  const teamActivity = {
    hasTeam: true,
    nextGame: null,
    pendingInvitations: { count: 2, latestTeamName: '한강 FC' },
    pendingJoinRequests: { count: 4, teamId: 'team-m2', teamName: '망원 FS', otherTeamCount: 1 },
  };

  it('선택된 유도 배너가 팀 초대면 초대함으로, 가입 신청이면 그 팀의 멤버 관리로 보낸다', () => {
    const { rerender } = render(
      <HomePageView model={buildModel({ teamActivity, bannerDecision: { showPhoneVerify: false, nudge: 'teamInvitation', deferred: [] } })} />,
    );
    expect(screen.getByText('팀 초대 2건이 와 있어요')).toBeInTheDocument();
    expect(screen.getByText('한강 FC 외 1팀에서 초대했어요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 초대 2건이 와 있어요 — 확인하기' })).toHaveAttribute('href', '/my/invitations');

    rerender(
      <HomePageView model={buildModel({ teamActivity, bannerDecision: { showPhoneVerify: false, nudge: 'joinRequests', deferred: [] } })} />,
    );
    expect(screen.getByText('망원 FS 외 1팀 · 응답을 기다려요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '가입 신청 4건이 기다려요 — 확인하기' })).toHaveAttribute(
      'href',
      '/teams/team-m2/members',
    );
    expect(screen.queryByText('팀 초대 2건이 와 있어요')).not.toBeInTheDocument();
  });

  it('팀이 없는데 초대가 와 있으면 초대 배너가 "먼저 해 볼 일"보다 위다 (W3-V7)', () => {
    render(
      <HomePageView
        model={buildModel({
          teamActivity: { ...teamActivity, hasTeam: false, pendingJoinRequests: null },
          bannerDecision: { showPhoneVerify: false, nudge: 'teamInvitation', deferred: [] },
        })}
      />,
    );
    const invitation = screen.getByRole('link', { name: '팀 초대 2건이 와 있어요 — 확인하기' });
    const starter = screen.getByRole('region', { name: '먼저 해 볼 일' });
    expect(invitation.compareDocumentPosition(starter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('팀이 있으면 다음 경기 카드가 초대 배너보다 위 그대로다 (대조군)', () => {
    const nextGame = {
      gameId: 'g-1', teamMatchId: 'tm-1', competitionKind: 'FRIENDLY' as const, competitionId: null,
      title: '토요일 친선', opponentName: '합정 유나이티드', scheduledAt: '2026-10-03T10:00:00.000Z',
      placeName: null, teamId: 't-1', teamName: '성수 FC', viewerCanManage: false,
      viewerParticipating: true, participantCount: null,
    };
    render(
      <HomePageView
        model={buildModel({
          teamActivity: { ...teamActivity, nextGame },
          bannerDecision: { showPhoneVerify: false, nudge: 'teamInvitation', deferred: [] },
        })}
      />,
    );
    const nextGameHeading = screen.getByRole('heading', { name: 'vs 합정 유나이티드' });
    const invitation = screen.getByRole('link', { name: '팀 초대 2건이 와 있어요 — 확인하기' });
    expect(nextGameHeading.compareDocumentPosition(invitation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('region', { name: '먼저 해 볼 일' })).not.toBeInTheDocument();
  });

  it('초대·신청이 있어도 이번 방문에 선택된 배너가 다른 것이면 그리지 않는다(상한 1)', () => {
    render(<HomePageView model={buildModel({ teamActivity })} />);
    // buildModel 의 기본 선택은 공개 동의 배너다.
    expect(screen.getByText('2경기가 공개를 기다려요')).toBeInTheDocument();
    expect(screen.queryByText(/팀 초대 \d+건/)).not.toBeInTheDocument();
    expect(screen.queryByText(/가입 신청 \d+건/)).not.toBeInTheDocument();
  });
});
function promo(id: string, priority: number, enabled = true): V1TournamentListItem {
  return {
    id,
    sportId: 'sport-futsal',
    title: id,
    status: 'open',
    kind: 'regular_tournament',
    entryFeeConfigured: true,
    format: 'knockout',
    registrationDeadlineAt: null,
    // 홈 추천은 시작 전 대회만 싣는다 — 실제 시계로 도는 테스트도 깨지지 않게 먼 미래.
    scheduledAt: '2099-10-07T09:00:00.000Z',
    scheduledEndAt: null,
    sport: { code: 'futsal', name: '풋살' },
    venue: '서울',
    coverImageUrl: null,
    teamCount: 4,
    confirmedCount: 0,
    pendingPaymentCount: 0,
    genderCategory: 'mixed',
    entryFee: 0,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: enabled,
    promoHomePriority: priority,
    promoHomeTitle: `홈 ${id}`,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoListEnabled: false,
    promoListPriority: 0,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    campaignSlug: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  };
}

describe('independent #1679 cached recommendation expiry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-08T12:00:00.000Z'));
    useV1AllTournamentsMock.mockReturnValue({ data: [], isPending: false, isError: false, isLoading: false, refetch: vi.fn() });
    useV1TournamentsMock.mockReturnValue({ data: { items: [] }, isPending: false, isError: false });
    useV1TeamMatchesMock.mockReturnValue({ data: { items: [] }, isPending: false, isError: false });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it.each(['registrationDeadlineAt', 'scheduledAt'] as const)('removes a cached league after %s passes without parent rerender', (gate) => {
    // Given: an eligible league from the cached API response, expiring in 30 seconds.
    const item: V1TournamentListItem = {
      ...promo('expiring-league', 0), kind: 'regular_league',
      registrationDeadlineAt: '2026-10-08T13:00:00.000Z',
      scheduledAt: '2026-10-08T14:00:00.000Z',
      [gate]: '2026-10-08T12:00:30.000Z',
    };
    delete item.teamCount;
    useV1TournamentsMock.mockReturnValue({ data: { items: [item] }, isPending: false, isError: false });
    render(<HomePageView model={buildModel()} />);
    expect(screen.getByRole('link', { name: /expiring-league/ })).toBeInTheDocument();
    // When: time advances without an API response or explicit rerender.
    act(() => { vi.advanceTimersByTime(60_000); });
    // Then: the expired offer is removed from the real home surface.
    expect(screen.queryByRole('link', { name: /expiring-league/ })).not.toBeInTheDocument();
  });

  it.each(['deadlineAt', 'startsAt'] as const)('removes a cached team match after %s passes without parent rerender', (gate) => {
    // Given: the team-match list response initially allows application.
    const item: V1TeamMatch = {
      id: 'expiring-team', teamMatchId: 'expiring-team', title: 'expiring-team',
      status: 'recruiting', sportName: '풋살', placeName: '서울', capacityText: '',
      startsAt: '2026-10-08T14:00:00.000Z', deadlineAt: '2026-10-08T13:00:00.000Z',
      [gate]: '2026-10-08T12:00:30.000Z',
    };
    useV1TeamMatchesMock.mockReturnValue({ data: { items: [item] }, isPending: false, isError: false });
    render(<HomePageView model={buildModel()} />);
    expect(screen.getByRole('link', { name: /expiring-team/ })).toBeInTheDocument();
    // When: the application gate expires during this visit.
    act(() => { vi.advanceTimersByTime(60_000); });
    // Then: users no longer see an ineligible application link.
    expect(screen.queryByRole('link', { name: /expiring-team/ })).not.toBeInTheDocument();
  });
});

describe('HomePageView — 사진은 그려지는 폭에 맞춘 최적화 주소로 받는다', () => {
  const UPLOAD = '/uploads/2026/11/home-photo.png';

  beforeEach(() => {
    useV1AllTournamentsMock.mockReturnValue({ data: [], isPending: false, isError: false, isLoading: false, refetch: vi.fn() });
    useV1TournamentsMock.mockReturnValue({ data: { items: [] }, isPending: false, isError: false });
    useV1TeamMatchesMock.mockReturnValue({ data: { items: [] }, isPending: false, isError: false });
  });

  // jsdom 은 `background: url(...) center/cover` 단축 속성을 버려서 DOM 으로는 읽을 수 없다.
  // 서버 렌더 문자열의 style 속성은 값을 그대로 담는다.
  function backgroundRequest(model: HomeViewModel, selector: string) {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<HomePageView model={model} />);
    const style = host.querySelector(selector)?.getAttribute('style') ?? '';
    const quoted = /url\("([^"]+)"\) center\/cover/.exec(style);
    expect(quoted, `${selector}: ${style}`).not.toBeNull();
    const url = new URL(quoted![1], 'http://localhost');
    return { pathname: url.pathname, url: url.searchParams.get('url'), w: url.searchParams.get('w') };
  }

  it('추천 히어로(최대 560px)는 1200 폭으로 받는다', () => {
    const model = buildModel({ featuredMatch: { ...matchCard('featured-photo'), imageUrl: UPLOAD } });

    expect(backgroundRequest(model, '.tm-featured-media'))
      .toEqual({ pathname: '/_next/image', url: UPLOAD, w: '1200' });
  });

  it('추천 매치 레일 카드(최대 336px)는 750 폭으로 받는다', () => {
    const model = buildModel({ recommendedMatches: [{ ...matchCard('rec-photo'), imageUrl: UPLOAD }] });

    expect(backgroundRequest(model, '.tm-match-card-media'))
      .toEqual({ pathname: '/_next/image', url: UPLOAD, w: '750' });
  });
});

describe('HomePageView — 광고 배너 자리', () => {
  const follows = (earlier: Element | null, later: Element | null) =>
    Boolean(earlier && later && earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('위쪽 탭 뒤, 인사말·오늘의 추천 앞의 같은 주 컬럼에 놓인다', () => {
    const { container } = render(<HomePageView model={buildModel()} />);
    const banner = screen.getByTestId('home-ad-banner');
    const featured = container.querySelector('.tm-home-featured-block');

    expect(featured).not.toBeNull();
    expect(banner.parentElement).toBe(container.querySelector('.tm-home-main'));
    expect(follows(screen.getByRole('navigation', { name: '매치 유형' }), banner)).toBe(true);
    expect(follows(banner, container.querySelector('.tm-home-greeting-block'))).toBe(true);
    expect(follows(banner, featured)).toBe(true);
  });

  it('오늘의 추천이 통째로 없는 날에도 배너 자리는 그대로 있다', () => {
    const { container } = render(<HomePageView model={buildModel({ featuredMatch: null })} />);

    expect(container.querySelector('.tm-home-featured-block')).toBeNull();
    expect(screen.getByTestId('home-ad-banner')).toBeInTheDocument();
  });
});

describe('HomePageView — 남은 후기는 다음 경기와 같은 주 버튼을 쓰지 않는다', () => {
  const nextGame = {
    gameId: 'game-1',
    teamMatchId: 'tm-1',
    competitionKind: 'LEAGUE' as const,
    competitionId: 'league-1',
    title: '마포 주말 리그 1주차',
    opponentName: '합정 유나이티드',
    scheduledAt: '2099-01-01T10:00:00.000Z',
    placeName: null,
    teamId: 'team-a',
    teamName: '마포 FC',
    viewerCanManage: true,
    viewerParticipating: true,
    participantCount: 10,
  };
  const model = buildModel({
    teamActivity: { hasTeam: true, nextGame, pendingInvitations: null, pendingJoinRequests: null },
    bannerDecision: { showPhoneVerify: false, nudge: 'pendingReviews', deferred: [] },
  });
  const primaryLabels = (root: Element) => [...root.querySelectorAll('.tm-btn-primary')].map((el) => el.textContent);

  beforeEach(() => reviewMocks.hasSession.mockReturnValue(true));
  afterEach(() => {
    reviewMocks.hasSession.mockReturnValue(false);
    reviewMocks.tournamentPending.mockReturnValue({ data: [] });
    reviewMocks.eventPending.mockReturnValue({ data: { items: [] } });
  });

  it('남은 후기가 함께 떠도 주 버튼은 다음 경기의 것 하나이고, 후기 링크는 그대로 간다', () => {
    reviewMocks.tournamentPending.mockReturnValue({ data: [{ tournamentId: 'tour-1', tournamentTitle: '여름 컵' }] });
    const { container } = render(<HomePageView model={model} />);
    const slot = container.querySelector<HTMLElement>('.tm-home-banner-slot');
    if (!slot) throw new Error('배너 자리를 찾지 못했어요.');

    expect(within(slot).getByRole('link', { name: '대회 후기 쓰기' })).toHaveAttribute('href', '/tournaments/tour-1/awards');
    expect(primaryLabels(slot)).toEqual(['이번 경기 출전 관리']);
  });

  it('후기가 두 종류라 버튼이 둘이어도 주 버튼을 더하지 않는다', () => {
    reviewMocks.tournamentPending.mockReturnValue({ data: [{ tournamentId: 'tour-2', tournamentTitle: '가을 리그' }] });
    reviewMocks.eventPending.mockReturnValue({ data: { items: [{ remainingCount: 3 }] } });
    const { container } = render(<HomePageView model={model} />);
    const slot = container.querySelector<HTMLElement>('.tm-home-banner-slot');
    if (!slot) throw new Error('배너 자리를 찾지 못했어요.');

    expect(within(slot).getByRole('link', { name: '경기 후기 쓰기' })).toHaveAttribute('href', '/my/reviews');
    expect(within(slot).getByRole('link', { name: '대회 후기 쓰기' })).toBeInTheDocument();
    expect(primaryLabels(slot)).toEqual(['이번 경기 출전 관리']);
  });
});

describe('HomePageView — 날씨 띠는 상태만 말하고 좌표 고지는 ⓘ 안에 둔다', () => {
  const promptNotice = '버튼을 누르면 권한을 요청하고 Teameet와 날씨·지역 확인 제공처에 좌표를 1회 전송해요.';
  const grantedNotice = '버튼을 누를 때만 Teameet와 날씨·지역 확인 제공처에 좌표를 1회 전송해요.';
  const renderWeather = (overrides: Partial<HomeViewModel>) => {
    const { container } = render(<HomePageView model={buildModel({ refreshWeather: vi.fn(), ...overrides })} />);
    const wrap = container.querySelector<HTMLElement>('.tm-home-sidebar-weather-wrap');
    if (!wrap) throw new Error('날씨 영역을 찾지 못했어요.');
    return wrap;
  };

  it('위치를 묻기 전: 제목 아래 설명이 없고 띠 한 줄만 있다. ⓘ 를 눌러야 고지가 보인다', () => {
    const wrap = renderWeather({ weather: getIdleWeather('prompt'), weatherPermission: 'prompt' });

    expect(wrap.querySelector('.tm-home-weather-head .tm-text-caption')).toBeNull();
    expect(wrap.querySelector('.tm-weather-strip')).toHaveTextContent(/^↻ 누르면 날씨가 떠요 · 좌표 1회 전송$/);
    expect(within(wrap).queryByText(promptNotice)).toBeNull();

    fireEvent.click(within(wrap).getByRole('button', { name: '자세히 보기' }));
    expect(within(wrap).getByText(promptNotice)).toBeInTheDocument();
  });

  it('위치를 허용한 뒤: "권한은 허용되어 있어요" 없이 같은 고지가 ⓘ 안에 남는다', () => {
    const wrap = renderWeather({ weather: getIdleWeather('granted'), weatherPermission: 'granted' });

    expect(wrap.querySelector('.tm-home-weather-head .tm-text-caption')).toBeNull();
    expect(wrap).not.toHaveTextContent('권한은 허용되어 있어요');

    fireEvent.click(within(wrap).getByRole('button', { name: '자세히 보기' }));
    expect(within(wrap).getByText(grantedNotice)).toBeInTheDocument();
  });

  it('위치 꺼짐: 풀이는 제목 아래에 남고 띠는 상태만 짧게 말한다. 좌표를 보내지 않으니 ⓘ 는 없다', () => {
    const wrap = renderWeather({ weather: getIdleWeather('denied'), weatherPermission: 'denied' });

    expect(wrap.querySelector('.tm-home-weather-head .tm-text-caption')).toHaveTextContent('브라우저 설정에서 위치를 허용한 뒤 다시 확인해 주세요.');
    expect(wrap.querySelector('.tm-weather-strip')).toHaveTextContent(/^위치가 꺼져 있어요$/);
    expect(within(wrap).queryByRole('button', { name: '자세히 보기' })).toBeNull();
  });

  it('값이 없는 상태에서는 "-°"·"정보 없음"을 어느 줄에도 그리지 않는다', () => {
    const states = ['prompt', 'granted', 'denied', 'unsupported'] as const;
    for (const permission of states) {
      const wrap = renderWeather({ weather: getIdleWeather(permission), weatherPermission: permission });
      expect(wrap).not.toHaveTextContent('-°');
      expect(wrap).not.toHaveTextContent('정보 없음');
      expect(wrap.querySelector('.tm-weather-strip .tm-text-micro')).toBeNull();
      cleanup();
    }
  });

  it('날씨를 받은 뒤에는 값 줄이 있고 위치 허용 상태 고지는 그대로 ⓘ 에 있다', () => {
    const wrap = renderWeather({ weatherPermission: 'granted' });

    expect(wrap.querySelector('.tm-weather-strip')).toHaveTextContent('서울 20° · 맑음');
    expect(wrap.querySelector('.tm-weather-strip .tm-text-micro')).toHaveTextContent('체감 20° · 바람 2m/s');
    expect(within(wrap).getByRole('button', { name: '자세히 보기' })).toBeInTheDocument();
  });
});

describe('HomePageView — 제목·이름이 이미 말하는 보조 문구를 되풀이하지 않는다', () => {
  it('바로가기 4개는 이름만 있고, 쓸 수 없을 때만 이유를 아래에 적는다', () => {
    const quickActions = [
      ...getHomeViewModel().quickActions.slice(0, 3),
      { key: 'my_team' as const, label: '나의 팀', sub: '팀에 가입한 뒤 이용할 수 있어요', disabled: true, color: 'var(--grey500)' },
    ];
    const { container } = render(<HomePageView model={buildModel({ quickActions })} />);
    const tiles = [...container.querySelectorAll('.tm-quick-action')].map((tile) => tile.textContent);

    expect(tiles).toEqual(['팀매치', '매치', '팀', '나의 팀팀에 가입한 뒤 이용할 수 있어요']);
  });

  it('오늘의 추천 제목 아래에 부제가 없다', () => {
    const { container } = render(<HomePageView model={buildModel()} />);
    const block = container.querySelector<HTMLElement>('.tm-home-featured-block .tm-section-title');
    if (!block) throw new Error('오늘의 추천 제목을 찾지 못했어요.');

    expect(block).toHaveTextContent(/^오늘의 추천$/);
  });

  it('활동 정보 안내는 필요한 것만 말하고, 팀이 없는 새 가입자 카드는 개인 매치 한 줄만 보탠다', () => {
    const { container } = render(
      <HomePageView
        model={buildModel({
          activityProfileNudge: { onEnter: vi.fn() },
          teamActivity: { hasTeam: false, nextGame: null, pendingInvitations: null, pendingJoinRequests: null },
        })}
      />,
    );

    expect(screen.getByText('이름·생년월일·휴대폰 인증이 필요해요.')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('팀 만들기·참가 신청 전에');
    const starter = screen.getByRole('region', { name: '먼저 해 볼 일' });
    expect(within(starter).getByText('팀 없이도 개인 매치는 바로 할 수 있어요.')).toBeInTheDocument();
    expect(starter).not.toHaveTextContent('팀을 만들거나 내 지역 팀을 찾아보세요');
  });
});
