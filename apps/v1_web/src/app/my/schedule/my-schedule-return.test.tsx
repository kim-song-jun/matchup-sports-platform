import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1MyScheduleItem, V1TeamDetail, V1TeamScheduleDetail } from '@/types/api';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import TeamScheduleDetailPage from '../../teams/[id]/schedules/[scheduleId]/page';
import MySchedulePage from './page';

const navigation = vi.hoisted(() => ({
  url: '/my/schedule',
  replace: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
}));
const api = vi.hoisted(() => ({
  useV1MyScheduleInfinite: vi.fn(),
  useV1TeamDetail: vi.fn(),
  useV1TeamSchedule: vi.fn(),
  useV1AuthMe: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => new URL(navigation.url, 'https://teameet.test').pathname,
  useSearchParams: () => new URL(navigation.url, 'https://teameet.test').searchParams,
  useRouter: () => navigation,
}));
vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...api,
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  ...api,
}));

const schedule: V1MyScheduleItem = {
  id: 'sched-1', title: '정기 훈련', type: 'TRAINING',
  startAt: '2026-10-10T12:00:00.000Z', endAt: '2026-10-10T14:00:00.000Z',
  timezone: 'Asia/Seoul', capacity: 20, rsvpDeadlineAt: null, visibility: 'TEAM',
  state: 'SCHEDULED', version: 0, teamMatchId: null, linkedMatch: null,
  matchConfirmed: null, goingCount: 5, waitlistedCount: 0,
  teamId: 'team-1', teamName: '성수 풋살 크루', myRole: 'member', myAttendanceStatus: 'GOING',
};
const detail: V1TeamScheduleDetail = {
  ...schedule, cancelReason: null, cancelledAt: null, guestRecruitment: null,
  myAttendance: null, attendees: null,
};
const team: V1TeamDetail = {
  teamId: 'team-1', name: '성수 풋살 크루', status: 'active', visibility: 'public',
  sport: { sportId: 'sport-futsal', name: '풋살' },
  region: { regionId: 'region-seoul', name: '서울', parentName: null },
  joinPolicy: 'approval_required', membersVisibilityEnabled: true, canViewMembers: true,
  profile: {
    logoUrl: null, coverImageUrl: null, introduction: '', activityAreaText: null,
    activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [],
    activityMemo: null, activitySummary: null, skillLevelText: null, genderRule: '성별 무관',
    joinPolicy: 'approval_required', memberGoalCount: 20,
  },
  owner: { userId: 'user-owner', displayName: '팀장', profileImageUrl: null },
  membersPreview: [], memberCount: 7, managerCount: 1,
  trust: { trustState: 'sample', score: null },
  viewer: {
    role: 'member', membershipId: 'membership-1', joinState: 'active',
    canRequestJoin: false, disabledReason: null, manageRoute: null,
  },
};

function mount(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrap = (page: ReactElement) => <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>;
  const page = render(wrap(ui));
  return { ...page, rerenderPage: (nextPage: ReactElement) => page.rerender(wrap(nextPage)) };
}

function infiniteResult(items: V1MyScheduleItem[]) {
  return {
    data: { pages: [{ items, nextCursor: null }] }, isLoading: false, isError: false, isFetchNextPageError: false,
    hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(), refetch: vi.fn(),
  };
}

function navigate(href: string) {
  navigation.url = href;
  window.history.replaceState(null, '', href);
}

beforeEach(() => {
  vi.clearAllMocks();
  navigation.replace.mockReset();
  openColdTab('/my/schedule');
  navigate('/my/schedule');
  api.useV1MyScheduleInfinite.mockReturnValue(infiniteResult([schedule]));
  api.useV1TeamDetail.mockReturnValue({ data: team, isError: false });
  api.useV1TeamSchedule.mockReturnValue({ data: detail, isLoading: false, isError: false, refetch: vi.fn() });
  api.useV1AuthMe.mockReturnValue({ data: undefined });
});

afterEach(() => {
  __resetNavigationHistoryForTests();
});

const DETAIL_HREF = '/teams/team-1/schedules/sched-1';

describe('MD-QA #26 — 내 일정 상세 복귀', () => {
  it('예정을 선택한 내 일정에서 기존 팀 일정 상세의 뒤로가기를 누르면 예정 선택을 유지한다', async () => {
    const list = mount(MySchedulePage());
    fireEvent.click(screen.getByRole('button', { name: '예정' }));
    expect(screen.getByRole('button', { name: '예정' })).toHaveAttribute('aria-pressed', 'true');

    const detailHref = screen.getByRole('link', { name: /정기 훈련/ }).getAttribute('href');
    expect(detailHref).toBe(DETAIL_HREF);
    if (!detailHref) throw new Error('팀 일정 상세 링크가 없어요');
    const selectedListUrl = `${window.location.pathname}${window.location.search}`;
    expect(selectedListUrl).toBe('/my/schedule?status=scheduled');
    list.unmount();
    enterFrom(selectedListUrl, detailHref);
    navigation.url = detailHref;

    const schedulePage = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    const scheduleDetail = mount(schedulePage);
    expect(screen.getByRole('heading', { name: '정기 훈련' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '일정 수정' })).not.toBeInTheDocument();
    const back = screen.getByRole('link', { name: '뒤로가기' });
    expect(back).toHaveAttribute('href', '/my/schedule?status=scheduled');
    fireEvent.click(back);
    expect(navigation.back).toHaveBeenCalledTimes(1);
    expect(navigation.replace).not.toHaveBeenCalled();
    scheduleDetail.unmount();

    navigate('/my/schedule?status=scheduled');
    mount(MySchedulePage());
    expect(screen.getByRole('button', { name: '예정' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('link', { name: /정기 훈련/ })).toHaveTextContent('참석');
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'scheduled' });
  });

  it.each([
    { status: 'scheduled', label: '예정', state: 'SCHEDULED' },
    { status: 'past', label: '지난', state: 'SCHEDULED' },
    { status: 'cancelled', label: '취소됨', state: 'CANCELLED' },
    { status: 'completed', label: '완료', state: 'COMPLETED' },
  ] as const)('status=$status로 직접 돌아오면 해당 선택과 조회 조건을 복원하고 상세 링크는 꼬리가 없다', ({ status, label, state }) => {
    navigate(`/my/schedule?status=${status}`);
    api.useV1MyScheduleInfinite.mockReturnValue(infiniteResult([{ ...schedule, state }]));
    mount(MySchedulePage());

    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status });
    expect(screen.getByRole('link', { name: /정기 훈련/ })).toHaveAttribute('href', DETAIL_HREF);
  });

  it.each(['unknown', 'SCHEDULED', 'https://outside.test', ''])('알 수 없는 status=%s는 전체로 처리한다', (status) => {
    navigate(`/my/schedule?status=${encodeURIComponent(status)}&view=calendar`);
    mount(MySchedulePage());

    expect(screen.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50 });
  });

  it('주소에 남은 옛 from 꼬리는 뒤로가기 목적지로 쓰지 않는다(들어온 화면이 없으면 내 정보로)', () => {
    navigate('/my/schedule?status=scheduled&from=https%3A%2F%2Foutside.test');
    mount(MySchedulePage());

    expect(screen.getByRole('button', { name: '예정' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: /정기 훈련/ })).toHaveAttribute('href', DETAIL_HREF);
    const back = screen.getByRole('link', { name: '뒤로가기' });
    expect(back).toHaveAttribute('href', '/my');
    fireEvent.click(back);
    expect(navigation.replace).toHaveBeenLastCalledWith('/my');
  });

  it('URL 반영 전에 상태를 연속으로 선택해도 최신 상태가 주소에 남고 기존 쿼리는 유지된다', () => {
    navigate('/my/schedule?view=calendar');
    const historyLength = window.history.length;
    mount(MySchedulePage());

    // Router mock은 아직 URL을 반영하지 않아 실제 탐색이 대기 중인 순간을 재현한다.
    fireEvent.click(screen.getByRole('button', { name: '예정' }));
    fireEvent.click(screen.getByRole('button', { name: '완료' }));
    expect(screen.getByRole('button', { name: '완료' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'completed' });
    expect(`${window.location.pathname}${window.location.search}`).toBe('/my/schedule?view=calendar&status=completed');
    expect(window.history.length).toBe(historyLength);
    expect(screen.getByRole('link', { name: /정기 훈련/ })).toHaveAttribute('href', DETAIL_HREF);

    fireEvent.click(screen.getByRole('button', { name: '전체' }));
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50 });
    expect(`${window.location.pathname}${window.location.search}`).toBe('/my/schedule?view=calendar');
    expect(window.history.length).toBe(historyLength);
  });

  it('빠른 상태 선택 뒤 늦게 도착한 중간 query snapshot은 마지막 선택과 주소를 덮어쓰지 않는다', () => {
    navigate('/my/schedule?view=calendar');
    // 주소는 최신 탐색을 반영했지만 Next의 검색 snapshot은 늦게 전달되는 경계를 재현한다.
    navigation.replace.mockImplementation((href: string) => window.history.replaceState(null, '', href));
    const page = mount(MySchedulePage());
    fireEvent.click(screen.getByRole('button', { name: '예정' }));
    fireEvent.click(screen.getByRole('button', { name: '완료' }));
    expect(new URLSearchParams(window.location.search).get('status')).toBe('completed');

    api.useV1MyScheduleInfinite.mockClear();
    navigation.url = '/my/schedule?view=calendar&status=scheduled';
    page.rerenderPage(MySchedulePage());

    expect(screen.getByRole('button', { name: '완료' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '예정' })).toHaveAttribute('aria-pressed', 'false');
    expect(api.useV1MyScheduleInfinite).not.toHaveBeenCalledWith({ limit: 50, status: 'scheduled' });
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'completed' });
    expect(`${window.location.pathname}${window.location.search}`).toBe('/my/schedule?view=calendar&status=completed');

    navigation.url = `${window.location.pathname}${window.location.search}`;
    page.rerenderPage(MySchedulePage());
    expect(screen.getByRole('button', { name: '완료' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'completed' });
  });

  it('native Back과 Forward의 현재 query snapshot은 선택을 복원한다', async () => {
    navigate('/my/schedule?status=scheduled#schedule');
    const page = mount(MySchedulePage());
    window.history.pushState(null, '', '/my/schedule?status=cancelled#schedule');
    navigation.url = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    page.rerenderPage(MySchedulePage());
    expect(screen.getByRole('button', { name: '취소됨' })).toHaveAttribute('aria-pressed', 'true');

    const traverse = async (direction: 'back' | 'forward') => {
      await new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
        window.history[direction]();
      });
      navigation.url = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      page.rerenderPage(MySchedulePage());
    };
    await traverse('back');
    expect(screen.getByRole('button', { name: '예정' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'scheduled' });
    expect(window.location.search).toBe('?status=scheduled');
    await traverse('forward');
    expect(screen.getByRole('button', { name: '취소됨' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'cancelled' });
    expect(window.location.hash).toBe('#schedule');
  });
});
