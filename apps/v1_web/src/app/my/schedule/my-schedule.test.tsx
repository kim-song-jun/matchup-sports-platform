// Task 13 QA gate — /my/schedule 라우트(page.tsx)를 렌더링해 view-model 배선, API 실패
// 상태, 상태 필터 상호작용을 검증한다. 팀 라우트의 권한 게이팅/409 충돌은
// `../../teams/[id]/schedules/team-schedules.test.tsx`가 담당한다 — 이 화면은 팀 역할과
// 무관한 "내 개인 일정" 조회 전용이라 권한 분기가 없다.
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1MyScheduleItem } from '@/types/api';
import MySchedulePage from './page';

const myScheduleApiMocks = vi.hoisted(() => ({
  useV1MyScheduleInfinite: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...myScheduleApiMocks,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/my/schedule',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function myScheduleItem(overrides: Partial<V1MyScheduleItem> = {}): V1MyScheduleItem {
  return {
    id: 'sched-1',
    title: '정기 훈련',
    type: 'TRAINING',
    startAt: '2026-08-10T12:00:00.000Z',
    endAt: '2026-08-10T14:00:00.000Z',
    timezone: 'Asia/Seoul',
    capacity: 20,
    rsvpDeadlineAt: null,
    visibility: 'TEAM',
    state: 'SCHEDULED',
    version: 0,
    teamMatchId: null,
    linkedMatch: null,
    matchConfirmed: null,
    goingCount: 5,
    waitlistedCount: 0,
    teamId: 'team-1',
    teamName: '성수 풋살 크루',
    myRole: 'member',
    myAttendanceStatus: 'GOING',
    ...overrides,
  };
}

/** useInfiniteQuery 결과 — 화면이 읽는 필드만, 기본은 다음 쪽 없는 정상 상태. */
function queryResult(items: V1MyScheduleItem[], overrides: Record<string, unknown> = {}) {
  return {
    data: { pages: [{ items, nextCursor: null }] },
    isLoading: false,
    isError: false,
    isFetchNextPageError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('MySchedulePage — 빈 상태 / 데이터 렌더링', () => {
  it('일정이 하나도 없으면 빈 상태 안내를 보여준다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([]));

    render(MySchedulePage());

    expect(screen.getByText('예정된 일정이 없어요')).toBeInTheDocument();
  });

  it('일정 항목을 팀명·종류·일시·내 참석 상태와 함께 목록으로 보여주고, 각 항목은 팀 상세 일정으로 링크된다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([myScheduleItem()]));

    render(MySchedulePage());

    const link = screen.getByRole('link', { name: /정기 훈련/ });
    expect(link).toHaveAttribute('href', '/teams/team-1/schedules/sched-1');
    expect(link).toHaveTextContent('성수 풋살 크루');
    expect(link).toHaveTextContent('훈련');
    expect(link).toHaveTextContent('참석');
  });

  it('끝났는데 예정으로 남은 일정은 경기면 「결과 대기」, 팀 직접 일정이면 「종료」, 앞으로 올 일정은 「예정」 배지로 보여준다', () => {
    const DAY = 24 * 60 * 60 * 1_000;
    const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([
      myScheduleItem({ id: 'upcoming', title: '다음 훈련', startAt: at(2), endAt: at(2.1) }),
      myScheduleItem({ id: 'linked', title: '결과 기다리는 경기', type: 'MATCH', teamMatchId: 'tm-1', matchConfirmed: true, startAt: at(-9), endAt: at(-8.9) }),
      myScheduleItem({ id: 'training', title: '끝난 훈련', startAt: at(-1), endAt: at(-0.9) }),
      myScheduleItem({ id: 'no-opponent', title: '상대 없이 끝난 경기', type: 'MATCH', teamMatchId: 'tm-2', matchConfirmed: false, startAt: at(-9), endAt: at(-8.9) }),
    ]));

    const { container } = render(MySchedulePage());

    expect(screen.getByRole('link', { name: /다음 훈련/ })).toHaveTextContent('예정');
    expect(screen.getByRole('link', { name: /결과 기다리는 경기/ })).toHaveTextContent('결과 대기');
    expect(screen.getByRole('link', { name: /결과 기다리는 경기/ })).not.toHaveTextContent('예정');
    expect(screen.getByRole('link', { name: /끝난 훈련/ })).toHaveTextContent('종료');
    expect(screen.getByRole('link', { name: /끝난 훈련/ })).not.toHaveTextContent('기록 대기');
    // 상대팀이 확정되지 않은 채 끝난 경기는 「결과 대기」가 아니라 「상대팀 모집 중」이고, 끝난 일정이라 카드가 흐려지지 않는다.
    expect(screen.getByRole('link', { name: /상대 없이 끝난 경기/ })).toHaveTextContent('상대팀 모집 중');
    expect(screen.getByRole('link', { name: /상대 없이 끝난 경기/ })).not.toHaveTextContent('결과 대기');
    expect(container.querySelector('.tm-my-list-stack [style*="opacity"]')).toBeNull();
  });

  it('앞으로 올 경기 중 상대팀을 아직 못 구한 줄도 「상대팀 모집 중」 글자만 달고 흐리게 하지 않는다', () => {
    const DAY = 24 * 60 * 60 * 1_000;
    const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([
      myScheduleItem({ id: 'open', title: '상대 구하는 경기', type: 'MATCH', teamMatchId: 'tm-3', matchConfirmed: false, startAt: at(3), endAt: at(3.1) }),
    ]));

    const { container } = render(MySchedulePage());

    expect(screen.getByRole('link', { name: /상대 구하는 경기/ })).toHaveTextContent('상대팀 모집 중');
    expect(container.querySelector('.tm-my-list-stack [style*="opacity"]')).toBeNull();
  });

  it('내 참석 상태가 미정/불참이면 (본인 응답이므로) 그 라벨을 그대로 보여준다', () => {
    // 주의: 이건 팀 전체 미정/불참 "합계"를 지어내는 것과는 다르다 — 여기서는 서버가
    // 실제로 반환하는 이 사용자 본인의 myAttendanceStatus 필드를 그대로 라벨링할 뿐이다.
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([myScheduleItem({ id: 'sched-2', myAttendanceStatus: 'MAYBE' })]));

    render(MySchedulePage());

    expect(screen.getByRole('link', { name: /정기 훈련/ })).toHaveTextContent('미정');
  });

  it('내 참석 상태가 아직 없으면(myAttendanceStatus=null) 참석 라벨을 표시하지 않는다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([myScheduleItem({ myAttendanceStatus: null })]));

    render(MySchedulePage());

    const link = screen.getByRole('link', { name: /정기 훈련/ });
    expect(link).not.toHaveTextContent('참석');
    expect(link).not.toHaveTextContent('미정');
    expect(link).not.toHaveTextContent('불참');
  });
});

describe('MySchedulePage — API 실패 상태', () => {
  it('조회 실패 시 재시도 가능한 에러 상태를 보여주고, 재시도 버튼은 refetch를 호출한다', () => {
    const refetch = vi.fn();
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([], { data: undefined, isError: true, refetch }));

    render(MySchedulePage());

    const errorState = screen.getByRole('alert');
    expect(errorState).toHaveTextContent('일정을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(refetch).toHaveBeenCalledOnce();
  });
});

describe('MySchedulePage — 상태 필터 상호작용', () => {
  it('완료 필터를 누르면 useV1MyScheduleInfinite이 status=completed로 다시 호출된다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([myScheduleItem()]));

    render(MySchedulePage());

    // 최초 렌더는 필터 없음(all) — limit만 보낸다.
    expect(myScheduleApiMocks.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50 });

    fireEvent.click(screen.getByRole('button', { name: '완료' }));

    expect(myScheduleApiMocks.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'completed' });
  });

  it('상태 칩은 전체·예정·지난·취소됨·완료 순이고, 지난을 누르면 status=past 로 조회한다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([]));

    render(MySchedulePage());

    const chips = screen.getAllByRole('button').filter((button) => button.hasAttribute('aria-pressed'));
    expect(chips.map((chip) => chip.textContent)).toEqual(['전체', '예정', '지난', '취소됨', '완료']);

    fireEvent.click(screen.getByRole('button', { name: '지난' }));

    expect(myScheduleApiMocks.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'past' });
    expect(screen.getByRole('button', { name: '지난' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '예정' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('칩마다 빈 상태 문구가 그 칩의 말로 나온다(지난·완료·취소됨이 「예정된 일정이 없어요」라고 하지 않는다)', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([]));

    render(MySchedulePage());

    fireEvent.click(screen.getByRole('button', { name: '지난' }));
    expect(screen.getByText('끝났지만 아직 정리되지 않은 일정이 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '완료' }));
    expect(screen.getByText('완료된 일정이 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '취소됨' }));
    expect(screen.getByText('취소된 일정이 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '예정' }));
    expect(screen.getByText('예정된 일정이 없어요')).toBeInTheDocument();
  });

  it('전체로 되돌리면 status 파라미터가 다시 사라진다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([]));

    render(MySchedulePage());

    fireEvent.click(screen.getByRole('button', { name: '취소됨' }));
    expect(myScheduleApiMocks.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50, status: 'cancelled' });

    fireEvent.click(screen.getByRole('button', { name: '전체' }));
    expect(myScheduleApiMocks.useV1MyScheduleInfinite).toHaveBeenLastCalledWith({ limit: 50 });
  });
});

describe('MySchedulePage — 더 보기', () => {
  it('다음 쪽이 있으면 44px 급 「더 보기」 버튼을 보여 주고, 누르면 fetchNextPage 를 부른다', () => {
    const fetchNextPage = vi.fn();
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([myScheduleItem()], { hasNextPage: true, fetchNextPage }));

    render(MySchedulePage());

    const more = screen.getByRole('button', { name: '더 보기' });
    expect(more).toHaveClass('tm-btn-md');
    fireEvent.click(more);
    expect(fetchNextPage).toHaveBeenCalledOnce();
  });

  it('다음 쪽이 없으면 버튼이 없다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([myScheduleItem()]));

    render(MySchedulePage());

    expect(screen.queryByRole('button', { name: /더 보기|불러오는 중|다시 불러오기/ })).not.toBeInTheDocument();
  });

  it('받는 중에는 「불러오는 중…」으로 바뀌어 눌리지 않는다', () => {
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(queryResult([myScheduleItem()], { hasNextPage: true, isFetchingNextPage: true }));

    render(MySchedulePage());

    expect(screen.getByRole('button', { name: '불러오는 중…' })).toBeDisabled();
  });

  it('다음 쪽을 못 받으면 받아 둔 목록은 그대로 두고 버튼 위에 알린 뒤 「다시 불러오기」로 재시도한다', () => {
    const fetchNextPage = vi.fn();
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(
      queryResult([myScheduleItem()], { hasNextPage: true, isError: true, isFetchNextPageError: true, fetchNextPage }),
    );

    render(MySchedulePage());

    expect(screen.getByRole('link', { name: /정기 훈련/ })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('다음 목록을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(fetchNextPage).toHaveBeenCalledOnce();
  });

  it('쪽 사이에 겹쳐 내려온 같은 일정은 한 번만 보인다', () => {
    const item = myScheduleItem();
    myScheduleApiMocks.useV1MyScheduleInfinite.mockReturnValue(
      queryResult([], { data: { pages: [{ items: [item], nextCursor: 'c1' }, { items: [item, myScheduleItem({ id: 'sched-9', title: '다음 쪽 훈련' })], nextCursor: null }] } }),
    );

    render(MySchedulePage());

    expect(screen.getAllByRole('link', { name: /정기 훈련/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: /다음 쪽 훈련/ })).toBeInTheDocument();
  });
});
