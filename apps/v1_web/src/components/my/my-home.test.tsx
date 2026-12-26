import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyActivityPageClient } from './my-activity-page-client';
import { MyPlayerCardPageClient } from './my-player-card-page-client';
import { MyHomePageClient } from './my-home-client';
import { MY_TODO_SETTLE_CAP_MS } from './my-todo-section';
import { SettingsPageView } from './settings-page-view';
import { settingsModel } from './my.view-model';
import type { V1Profile } from '@/types/api';

const apiMocks = vi.hoisted(() => ({
  useV1Profile: vi.fn(),
  useV1MyActivitySummary: vi.fn(),
  useV1MyTeams: vi.fn(),
  useV1Notifications: vi.fn(),
  useV1Reviews: vi.fn(),
  useV1PendingTournamentReviews: vi.fn(),
  useV1AuthMe: vi.fn(),
  useV1MyTournamentStaffAssignments: vi.fn(),
  useV1TeamContactSummary: vi.fn(),
  useV1ReceivedInvitations: vi.fn(),
  useV1MySchedule: vi.fn(),
  useV1PublicProfile: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...apiMocks,
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  ...apiMocks,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/my',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const profile: V1Profile = {
  userId: 'user-1',
  accountStatus: 'active',
  email: 'user@example.com',
  authProvider: 'email',
  regionName: '서울 마포',
  profile: { displayName: '김도윤', realName: null, nickname: '도윤', profileImageUrl: null, gender: null },
  reputation: { trustState: 'estimated', mannerScore: null, activityCount: 0, reviewCount: 0 },
};

const hrefs = (container: HTMLElement) => Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));

beforeEach(() => {
  apiMocks.useV1Profile.mockReturnValue({ data: profile, isError: false });
  apiMocks.useV1MyActivitySummary.mockReturnValue({ data: undefined });
  apiMocks.useV1MyTeams.mockReturnValue({ data: { items: [{ teamId: 't1', name: 'FC 한강', role: 'member' }] } });
  apiMocks.useV1Notifications.mockReturnValue({ data: undefined });
  apiMocks.useV1Reviews.mockReturnValue({ data: undefined });
  apiMocks.useV1PendingTournamentReviews.mockReturnValue({ data: [] });
  apiMocks.useV1AuthMe.mockReturnValue({ data: { verification: { phoneVerified: true } } });
  apiMocks.useV1MyTournamentStaffAssignments.mockReturnValue({ data: { items: [] } });
  apiMocks.useV1TeamContactSummary.mockReturnValue({ data: undefined });
  apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: { items: [] } });
  apiMocks.useV1MySchedule.mockReturnValue({ data: { items: [], nextCursor: null }, isLoading: false, isError: false });
  apiMocks.useV1PublicProfile.mockReturnValue({ data: { playerCard: null, teams: [] }, isPending: false });
});

describe('마이 첫 화면', () => {
  it('프로필 줄과 바로가기 4개를 보이고, 메뉴 목록과 로그아웃은 두지 않는다', () => {
    const { container } = render(<MyHomePageClient />);

    expect(screen.getByRole('link', { name: /도윤/ })).toHaveAttribute('href', '/users/user-1');
    expect(screen.getByText('FC 한강 · 서울 마포')).toBeInTheDocument();
    for (const href of ['/chat', '/my/teams', '/my/activity', '/my/player-card']) {
      expect(hrefs(container)).toContain(href);
    }
    expect(container.querySelector('a.tm-my-menu-row')).toBeNull();
    expect(screen.queryByRole('button', { name: '로그아웃' })).not.toBeInTheDocument();
  });

  it('처리할 것이 없으면 「할 일」을 그리지 않는다', () => {
    render(<MyHomePageClient />);

    expect(screen.queryByRole('heading', { name: /할 일/ })).not.toBeInTheDocument();
  });

  it('넓은 화면에서는 처리할 것이 없어도 그 자리에 없다고 알린다', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {},
    }));
    try {
      render(<MyHomePageClient />);

      expect(screen.getByText('할 일이 없어요')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('「할 일」은 급한 순으로 3개만 보이고, 더보기로 나머지를 펼친다', () => {
    apiMocks.useV1AuthMe.mockReturnValue({ data: { verification: { phoneVerified: false } } });
    apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: { items: [{ invitationId: 'i1', team: { name: '서초 유나이티드' } }] } });
    // 6일 전에 끝난 경기의 후기는 내일 마감이라, 3일 뒤 일정 응답보다 급하다.
    apiMocks.useV1Reviews.mockReturnValue({ data: { items: [{ remainingCount: 2, completedAt: new Date(Date.now() - 6 * 86_400_000).toISOString() }] } });
    const start = Date.now() + 3 * 86_400_000;
    apiMocks.useV1MySchedule.mockReturnValue({
      data: {
        items: [{
          id: 's1', teamId: 't1', teamName: 'FC 한강', myRole: 'member', myAttendanceStatus: null,
          title: '팀 훈련', type: 'TRAINING', startAt: new Date(start).toISOString(), endAt: new Date(start + 3_600_000).toISOString(),
          timezone: 'Asia/Seoul', capacity: null, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 1,
          teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 0, waitlistedCount: 0,
        }],
        nextCursor: null,
      },
      isLoading: false,
      isError: false,
    });
    window.localStorage.setItem('teameet.v1.userId', 'user-1');

    render(<MyHomePageClient />);

    // 참석 응답은 2주 안의 일정만 묻는다.
    const todoFilters = apiMocks.useV1MySchedule.mock.calls.map(([filters]) => filters).find((filters) => filters?.status === 'scheduled');
    expect(Date.parse(todoFilters.to) - Date.now()).toBeLessThanOrEqual(14 * 86_400_000);
    expect(Date.parse(todoFilters.to) - Date.now()).toBeGreaterThan(13 * 86_400_000);

    const heading = screen.getByRole('heading', { name: /할 일/ });
    expect(heading).toHaveTextContent('4');
    const rows = () => Array.from(heading.closest('section')!.querySelectorAll('li')).map((li) => li.textContent);
    expect(rows()).toEqual([
      expect.stringContaining('휴대폰 본인인증'),
      expect.stringContaining('경기 후기'),
      expect.stringContaining('팀 훈련'),
    ]);
    // 마감이 없는 초대는 맨 뒤라 접혀 있다.
    expect(screen.queryByText('서초 유나이티드')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1개 더보기' }));
    expect(rows()).toHaveLength(4);
    expect(screen.getByRole('button', { name: '접기' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '팀 훈련 참석' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '팀 훈련 불참' })).toBeInTheDocument();
    expect(screen.getByText('서초 유나이티드')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 초대가 왔어요 확인' })).toHaveAttribute('href', '/my/invitations');
    expect(screen.getByRole('link', { name: '경기 후기가 남아 있어요 작성' })).toHaveAttribute('href', '/my/reviews');
    expect(screen.getByRole('link', { name: '휴대폰 본인인증이 필요해요 인증하기' })).toBeInTheDocument();
    expect(screen.getByLabelText('받은 초대 1건')).toHaveTextContent('1');
    window.localStorage.removeItem('teameet.v1.userId');
  });

  it('프로필을 아직 못 불러왔으면 /users/null 링크를 만들지 않는다', () => {
    apiMocks.useV1Profile.mockReturnValue({ data: undefined, isError: false });

    const { container } = render(<MyHomePageClient />);

    expect(hrefs(container).some((href) => href?.startsWith('/users/'))).toBe(false);
  });
});

// 이 덩어리들은 도착하는 대로 그리면 바로가기·일정 카드를 도착마다 밀어 내린다(alpha /my CLS 0.16).
describe('마이 첫 화면 — 자리 지키기', () => {
  const clientRender = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => <QueryClientProvider client={queryClient}><MyHomePageClient /></QueryClientProvider>;
    const view = rtlRender(tree());
    return { ...view, update: () => view.rerender(tree()) };
  };

  it('프로필 줄이 오기 전에도 같은 자리를 잡고, 도착하면 그 자리에서 실제 줄로 바뀐다', () => {
    apiMocks.useV1Profile.mockReturnValue({ data: undefined, isError: false });
    const { container, update } = clientRender();
    const shortcuts = () => container.querySelector('nav.tm-my-shortcuts');

    expect(shortcuts()?.previousElementSibling).toHaveClass('tm-my-profile-row');
    expect(shortcuts()?.previousElementSibling).toHaveAttribute('aria-hidden', 'true');

    apiMocks.useV1Profile.mockReturnValue({ data: profile, isError: false });
    update();

    expect(shortcuts()?.previousElementSibling).toHaveClass('tm-my-profile-row');
    expect(shortcuts()?.previousElementSibling).toHaveAttribute('href', '/users/user-1');
  });

  it('일정·초대·후기 조회가 다 끝나기 전에는 처리할 것과 일정 카드를 그리지 않고, 끝나면 둘을 함께 그린다', () => {
    window.localStorage.setItem('teameet.v1.userId', 'user-1');
    const start = Date.now() + 3 * 86_400_000;
    const answerable = {
      id: 's1', teamId: 't1', teamName: 'FC 한강', myRole: 'member', myAttendanceStatus: null,
      title: '팀 훈련', type: 'TRAINING', startAt: new Date(start).toISOString(), endAt: new Date(start + 3_600_000).toISOString(),
      timezone: 'Asia/Seoul', capacity: null, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 1,
      teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 0, waitlistedCount: 0,
    };
    // 일정 응답이 먼저 오고 초대·후기는 아직이다.
    apiMocks.useV1MySchedule.mockReturnValue({ data: { items: [answerable], nextCursor: null }, isPending: false, isLoading: false, isError: false });
    apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: undefined, isPending: true });
    apiMocks.useV1Reviews.mockReturnValue({ data: undefined, isPending: true });
    apiMocks.useV1MySchedule.mockClear();
    const { update } = clientRender();
    const sectionHeadings = /이번 주 일정|할 일/;

    expect(screen.queryByRole('heading', { name: sectionHeadings })).not.toBeInTheDocument();
    expect(screen.getByText('내 일정을 불러오는 중이에요.')).toBeInTheDocument();
    // 그리기만 미룬다 — 일정 조회는 기다리는 동안에도 나가 있다.
    expect(apiMocks.useV1MySchedule.mock.calls.some(([filters]) => filters?.status === undefined)).toBe(true);

    apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: { items: [] }, isPending: false });
    update();
    expect(screen.queryByRole('heading', { name: sectionHeadings })).not.toBeInTheDocument();

    apiMocks.useV1Reviews.mockReturnValue({ data: { items: [{ remainingCount: 1, completedAt: new Date().toISOString() }] }, isPending: false });
    update();

    const todo = screen.getByRole('heading', { name: /할 일/ }).closest('section')!;
    const week = screen.getByRole('heading', { name: '이번 주 일정' }).closest('section')!;
    expect(todo.compareDocumentPosition(week) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('내 일정을 불러오는 중이에요.')).not.toBeInTheDocument();
    window.localStorage.removeItem('teameet.v1.userId');
  });

  it('조회가 실패해도 기다림이 끝난 것으로 보고 일정 카드를 그린다', () => {
    apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: undefined, isPending: false, isError: true });

    render(<MyHomePageClient />);

    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
  });

  // 조회 하나만 늦어도 영역은 스켈레톤으로 남는다 — 하나라도 게이트에서 빠지면 그 조회가 도착할 때 줄이 늘어 일정 카드를 민다.
  describe.each([
    ['받은 초대', () => apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: undefined, isPending: true })],
    ['참석 응답 일정', () => apiMocks.useV1MySchedule.mockImplementation((filters?: { status?: string }) => (
      filters?.status === 'scheduled'
        ? { data: undefined, isPending: true, isLoading: true, isError: false }
        : { data: { items: [], nextCursor: null }, isPending: false, isLoading: false, isError: false }
    ))],
    ['경기 후기', () => apiMocks.useV1Reviews.mockReturnValue({ data: undefined, isPending: true })],
    ['대회 후기', () => apiMocks.useV1PendingTournamentReviews.mockReturnValue({ data: undefined, isPending: true })],
  ])('%s 조회만 늦을 때', (_name, holdBack) => {
    it('스켈레톤을 유지하고 일정 카드도 그리지 않는다', () => {
      window.localStorage.setItem('teameet.v1.userId', 'user-1');
      holdBack();

      render(<MyHomePageClient />);

      expect(screen.getByText('내 일정을 불러오는 중이에요.')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '이번 주 일정' })).not.toBeInTheDocument();
      window.localStorage.removeItem('teameet.v1.userId');
    });
  });

  it('한 번 그린 뒤 실패한 조회가 다시 불러오며 pending 으로 돌아와도 스켈레톤이 다시 서지 않는다', () => {
    apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: undefined, isPending: false, isError: true });
    const { update } = clientRender();
    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();

    apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: undefined, isPending: true, isError: false });
    update();

    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
    expect(screen.queryByText('내 일정을 불러오는 중이에요.')).not.toBeInTheDocument();
  });

  it('조회 하나가 끝내 답이 없어도 상한이 지나면 도착한 것만으로 그린다', () => {
    vi.useFakeTimers();
    try {
      apiMocks.useV1ReceivedInvitations.mockReturnValue({ data: undefined, isPending: true });
      render(<MyHomePageClient />);
      expect(screen.queryByRole('heading', { name: '이번 주 일정' })).not.toBeInTheDocument();

      act(() => { vi.advanceTimersByTime(MY_TODO_SETTLE_CAP_MS - 1); });
      expect(screen.queryByRole('heading', { name: '이번 주 일정' })).not.toBeInTheDocument();

      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
      expect(screen.queryByText('내 일정을 불러오는 중이에요.')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('내 활동', () => {
  it('받은 소식이 맨 위이고, 옛 마이 메뉴의 활동 목적지가 모두 있다', () => {
    const { container } = render(<MyActivityPageClient />);

    const headings = Array.from(container.querySelectorAll('.tm-my-section-label')).map((el) => el.textContent);
    expect(headings).toEqual(['받은 소식', '경기', '기록']);
    for (const href of [
      '/my/invitations', '/my/join-applications', '/my/matches/joined', '/my/matches/created',
      '/my/leagues', '/users/user-1/records', '/my/reviews',
    ]) {
      expect(hrefs(container), `${href} 로 가는 길이 사라졌다`).toContain(href);
    }
  });

  it('스태프에게만 「대회 운영」이 받은 소식 다음에 선다', () => {
    apiMocks.useV1MyTournamentStaffAssignments.mockReturnValue({ data: { items: [{ tournamentId: 't-1' }] } });

    const { container } = render(<MyActivityPageClient />);

    const headings = Array.from(container.querySelectorAll('.tm-my-section-label')).map((el) => el.textContent);
    expect(headings.slice(0, 2)).toEqual(['받은 소식', '대회 운영']);
    expect(screen.getByRole('link', { name: /담당 대회 운영/ })).toHaveAttribute('href', '/my/tournament-staff');
  });

  it('숫자가 아직 없으면 0 이 아니라 — 를 보인다', () => {
    render(<MyActivityPageClient />);

    expect(screen.getByText('전체 활동').parentElement).toHaveTextContent('—');
    expect(screen.queryByText('/5')).not.toBeInTheDocument();
  });
});

describe('설정 — 마이 첫 화면에서 옮겨 온 목적지', () => {
  it('프로필 수정·운동 정보·문의하기가 설정에 있다', () => {
    const { container } = render(<SettingsPageView model={settingsModel} />);

    for (const href of ['/my/profile/edit', '/my/settings/sports', '/my/inquiries', '/my/settings/player-card']) {
      expect(hrefs(container)).toContain(href);
    }
  });
});

describe('선수 카드 화면', () => {
  it('조회에 실패하면 숨김 안내가 아니라 다시 시도를 보인다', () => {
    const refetch = vi.fn();
    apiMocks.useV1PublicProfile.mockReturnValue({ data: undefined, isError: true, isPending: false, refetch });

    render(<MyPlayerCardPageClient />);

    expect(screen.queryByRole('link', { name: '선수 카드 설정' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /다시/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it('카드를 숨겼으면 설정으로 가는 길을 보인다', () => {
    render(<MyPlayerCardPageClient />);

    expect(screen.getByRole('link', { name: '선수 카드 설정' })).toHaveAttribute('href', '/my/settings/player-card');
  });
});
