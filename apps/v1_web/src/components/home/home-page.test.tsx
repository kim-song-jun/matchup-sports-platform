import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomePageView } from './home-page';
import { getHomeViewModel } from './home.view-model';
import type { V1TournamentListItem } from '@/types/api';
import type { HomeViewModel } from './home.types';

// 날짜별 목록은 자기 테스트(home-match-feed)에서 본다 — 여기서는 홈의 나머지 블록만 확인한다.
vi.mock('@/components/home/home-match-feed', () => ({ HomeMatchFeed: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// HomeAdBanner asks the ads API through React Query; its own test covers the creative. Here only the slot matters.
vi.mock('@/components/ads/home-ad-banner', () => ({
  HomeAdBanner: ({ leading }: { leading?: ReactNode }) => <div data-testid="home-ad-banner">{leading}</div>,
}));

const useV1AllTournamentsMock = vi.hoisted(() =>
  vi.fn(() => ({ data: [] as V1TournamentListItem[], isPending: false, isError: false, isLoading: false, refetch: vi.fn() })),
);

// 옆 "진행 중인 대회" 위젯은 진행 중(in_progress) 대회 앞 4개를 따로 받는다.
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
    useV1Tournaments: sidebarTournamentsMock,
    useV1LeagueMatches: () => leaguesMock(),
    useV1LineupTodos: () => ({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() }),
  };
});

function buildModel(overrides: Partial<HomeViewModel> = {}): HomeViewModel {
  return {
    signedOut: false,
    network: false,
    hasNewNotification: false,
    chatUnreadCount: 0,
    chatHref: '/chat',
    popup: null,
    notices: [],
    bannerDecision: { showPhoneVerify: false, nudge: 'recordConsent', deferred: [] },
    recordConsentNudge: { pendingCount: 2, mentionsRanking: false, saving: false, granting: false, onGrant: vi.fn(), onDecline: vi.fn(), onDismiss: vi.fn() },
    ...overrides,
  };
}

describe('HomePageView 상세 링크는 돌아올 곳 꼬리 없이 주소 하나다', () => {
  it('keeps the in-progress league link clean', () => {
    render(<HomePageView model={buildModel()} />);
    const link = screen.getByRole('link', { name: /테스트 리그/ });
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

  it('keeps the in-progress tournament link clean', () => {
    sidebarTournamentsMock.mockReturnValueOnce({
      data: { items: [{ id: 'tour-1', title: '테스트 대회' } as V1TournamentListItem] },
      isPending: false,
      isError: false,
      isLoading: false,
    });

    render(<HomePageView model={buildModel()} />);

    expect(screen.getByRole('link', { name: /테스트 대회/ })).toHaveAttribute('href', '/tournaments/tour-1');
  });

  it('"진행 중인 대회" 칸은 접수 중이 아니라 진행 중 상태의 대회만 요청한다', () => {
    sidebarTournamentsMock.mockClear();
    render(<HomePageView model={buildModel()} />);

    expect(screen.getByRole('heading', { name: '진행 중인 대회' })).toBeInTheDocument();
    expect(sidebarTournamentsMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'in_progress' }));
    expect(sidebarTournamentsMock).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'open' }));
  });

  it.each([
    ['아직 받지 못했으면', { isPending: true, isError: false }],
    ['받지 못하고 실패했으면', { isPending: false, isError: true }],
    ['받았는데 0건이면', { isPending: false, isError: false }],
  ])('진행 중인 대회·리그를 %s 칸째 그리지 않는다(「없어요」라고 말하지 않는다)', (_when, state) => {
    leaguesMock.mockReturnValueOnce({ data: { items: [] }, isLoading: false, refetch: vi.fn(), ...state });
    render(<HomePageView model={buildModel()} />);

    expect(screen.queryByRole('region', { name: '진행 중인 대회' })).not.toBeInTheDocument();
  });

  it('공지는 첫 건 한 줄을 상세로 잇고, 홈 응답이 실패해 받은 공지가 없으면 줄째 없다', () => {
    const notices = [{ id: 'n-1', title: '점검 안내', summary: '', trailing: '오늘' }];
    const { container, rerender } = render(<HomePageView model={buildModel({ notices })} />);
    expect(screen.getByRole('link', { name: '점검 안내' })).toHaveAttribute('href', '/notices/n-1');

    rerender(<HomePageView model={buildModel({ network: true })} />);
    expect(container.querySelector('.tm-home-notice-line')).toBeNull();
    expect(screen.queryByText(/공지사항이 없어요/)).not.toBeInTheDocument();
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

describe('HomePageView — 상단 배너의 모집 중 대회', () => {
  const show = (items: V1TournamentListItem[]) => {
    useV1AllTournamentsMock.mockReturnValue({ data: items, isPending: false, isError: false, isLoading: false, refetch: vi.fn() });
    return render(<HomePageView model={buildModel()} />);
  };
  afterEach(() => useV1AllTournamentsMock.mockReturnValue({ data: [], isPending: false, isError: false, isLoading: false, refetch: vi.fn() }));
  const slides = () => within(screen.getByTestId('home-ad-banner')).getAllByRole('link');

  it('홈 홍보를 켠 대회만 우선순위 0부터 싣고, 캠페인이 있으면 캠페인으로 잇는다', () => {
    show([
      promo('third', 2),
      { ...promo('first', 0), campaignSlug: 'summer-futsal-cup' },
      promo('hidden', 100, false),
      promo('second', 1),
    ]);

    expect(slides().map((link) => link.getAttribute('href'))).toEqual([
      '/tournaments/campaigns/summer-futsal-cup',
      '/tournaments/second',
      '/tournaments/third',
    ]);
  });

  it('홍보 이미지가 없으면 대회 커버를, 원본이 아니라 최적화 주소로 배경에 쓴다', () => {
    show([{ ...promo('cover', 0), coverImageUrl: '/uploads/2026/11/cover.png' }]);

    const style = slides()[0].querySelector('.tm-home-promo-image')?.getAttribute('style') ?? '';
    expect(style).toContain('/_next/image?url=%2Fuploads%2F2026%2F11%2Fcover.png');
  });
});

describe('HomePageView — 광고 배너 자리', () => {
  const follows = (earlier: Element | null, later: Element | null) =>
    Boolean(earlier && later && earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('위쪽 탭 뒤, 진행 중인 대회 앞의 상단 배너 칸에 놓인다', () => {
    const { container } = render(<HomePageView model={buildModel()} />);
    const banner = screen.getByTestId('home-ad-banner');
    expect(banner.parentElement).toBe(container.querySelector('.tm-home-hero-banner'));
    expect(follows(screen.getByRole('navigation', { name: '매치 유형' }), banner)).toBe(true);
    expect(follows(banner, screen.getByRole('region', { name: '진행 중인 대회' }))).toBe(true);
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

describe('HomePageView — 제목·이름이 이미 말하는 보조 문구를 되풀이하지 않는다', () => {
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
