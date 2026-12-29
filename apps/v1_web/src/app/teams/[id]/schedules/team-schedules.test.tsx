// Task 13 QA gate — 실제 라우트(page.tsx)를 렌더링해 owner/manager/member 권한 게이팅,
// API 실패 상태, 409 버전 충돌 처리를 검증한다. 순수 함수 단위 테스트는
// `../../../components/team-schedules/team-schedules.view-model.test.ts`가 이미 담당하므로
// 여기서는 그 view-model이 실제 라우트/컴포넌트에 올바르게 배선됐는지만 확인한다.
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import type { V1TeamDetail, V1TeamScheduleDetail, V1TeamScheduleSummary } from '@/types/api';
import TeamSchedulesPage from './page';
import TeamScheduleDetailPage from './[scheduleId]/page';
import TeamScheduleCreatePage from './new/page';
import TeamScheduleEditPage from './[scheduleId]/edit/page';

const scheduleApiMocks = vi.hoisted(() => ({
  useV1TeamDetail: vi.fn(),
  useV1TeamScheduleList: vi.fn(),
  useV1TeamSchedule: vi.fn(),
  useV1TeamMatch: vi.fn(),
  useV1TeamMatchLineup: vi.fn(),
  useV1AuthMe: vi.fn(),
  useV1SetMyScheduleAttendance: vi.fn(),
  useV1CancelTeamSchedule: vi.fn(),
  useV1CompleteTeamSchedule: vi.fn(),
  useV1CreateTeamSchedule: vi.fn(),
  useV1UpdateTeamSchedule: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...scheduleApiMocks,
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  ...scheduleApiMocks,
}));

const publicRecordMocks = vi.hoisted(() => ({ usePublicMatch: vi.fn() }));

vi.mock('@/components/public-game-records/use-public-game-records', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/public-game-records/use-public-game-records')>()),
  ...publicRecordMocks,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/schedules',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function idleMutation() {
  return { mutate: vi.fn(), isPending: false };
}

function makeTeamDetail(role: string): V1TeamDetail {
  return {
    teamId: 'team-1',
    name: '성수 풋살 크루',
    status: 'active',
    visibility: 'public',
    sport: { sportId: 'sport-futsal', name: '풋살' },
    region: { regionId: 'region-seoul', name: '서울', parentName: null },
    joinPolicy: 'approval_required',
    membersVisibilityEnabled: true,
    canViewMembers: true,
    profile: {
      logoUrl: null,
      coverImageUrl: null,
      introduction: '',
      activityAreaText: null,
      activityDays: [],
      activityFrequency: null,
      activityTimeSlots: [],
      activityTypes: [],
      activityMemo: null,
      activitySummary: null,
      skillLevelText: null,
      genderRule: '성별 무관',
      joinPolicy: 'approval_required',
      memberGoalCount: 20,
    },
    owner: { userId: 'user-owner', displayName: '김도윤', profileImageUrl: null },
    membersPreview: [],
    memberCount: 7,
    managerCount: 1,
    // V1TeamDetail.trust.trustState is strictly TrustState ('verified' | 'estimated' | 'sample').
    // Only the separate optional top-level V1TeamDetail.trustState widens to include 'none'.
    trust: { trustState: 'sample', score: null },
    viewer: {
      role,
      membershipId: role === 'none' ? null : 'membership-1',
      joinState: role === 'none' ? 'none' : 'active',
      canRequestJoin: role === 'none',
      disabledReason: null,
      manageRoute: null,
    },
  };
}

function scheduleSummary(overrides: Partial<V1TeamScheduleSummary> = {}): V1TeamScheduleSummary {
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
    waitlistedCount: 2,
    ...overrides,
  };
}

function scheduleDetail(overrides: Partial<V1TeamScheduleDetail> = {}): V1TeamScheduleDetail {
  return {
    ...scheduleSummary(),
    cancelReason: null,
    cancelledAt: null,
    guestRecruitment: null,
    myAttendance: null,
    attendees: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // 모든 라우트가 공통으로 호출하는 훅에 안전한 기본값을 깔아둔다 — 각 테스트는
  // 자신이 실제로 검증하려는 훅만 덮어쓴다.
  scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('owner'), isError: false });
  scheduleApiMocks.useV1TeamScheduleList.mockReturnValue({
    data: { pages: [{ items: [], nextCursor: null }] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  scheduleApiMocks.useV1TeamMatch.mockReturnValue({ data: undefined, isLoading: false, isError: false });
  scheduleApiMocks.useV1TeamMatchLineup.mockReturnValue({ data: undefined, isLoading: false, isError: false });
  publicRecordMocks.usePublicMatch.mockReturnValue({ data: undefined, isLoading: false, isError: false });
  scheduleApiMocks.useV1AuthMe.mockReturnValue({ data: undefined });
  scheduleApiMocks.useV1SetMyScheduleAttendance.mockReturnValue(idleMutation());
  scheduleApiMocks.useV1CancelTeamSchedule.mockReturnValue(idleMutation());
  scheduleApiMocks.useV1CompleteTeamSchedule.mockReturnValue(idleMutation());
  scheduleApiMocks.useV1CreateTeamSchedule.mockReturnValue(idleMutation());
  scheduleApiMocks.useV1UpdateTeamSchedule.mockReturnValue(idleMutation());
});

// ── /teams/:id/schedules (목록) ───────────────────────────────────────────────

describe('TeamSchedulesPage — 목록 라우트 권한 게이팅', () => {
  beforeEach(() => {
    scheduleApiMocks.useV1TeamScheduleList.mockReturnValue({
      data: { pages: [{ items: [scheduleSummary()], nextCursor: null }] },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
  });

  it('owner에게는 일정 만들기 CTA(모바일 FAB + 데스크톱 버튼)가 보인다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('owner'), isError: false });
    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);
    expect(screen.getAllByRole('link', { name: '일정 만들기' }).length).toBeGreaterThan(0);
  });

  it('manager에게도 일정 만들기 CTA가 보인다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('manager'), isError: false });
    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);
    expect(screen.getAllByRole('link', { name: '일정 만들기' }).length).toBeGreaterThan(0);
  });

  it('일반 member에게는 일정 만들기 CTA가 전혀 노출되지 않는다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);
    expect(screen.queryAllByRole('link', { name: '일정 만들기' })).toHaveLength(0);
  });

  // 상태값이 평문으로 렌더돼 다른 메타(종류·시각·참석)와 구분되지 않던 것을 배지로 바꿨다.
  // 이 저장소 규칙상 상태는 컬러만으로 전달하면 안 되므로, 배지 안에 텍스트 라벨이 남아야
  // 한다 — 색만 남기고 라벨을 지우면 여기서 깨진다.
  // 필터 칩도 .tm-badge 를 쓰므로 목록 컨테이너 안으로 범위를 좁힌다.
  const listStateBadge = (container: HTMLElement) =>
    container.querySelector('.tm-team-open-match-list .tm-badge');

  it('목록의 상태값은 텍스트 라벨을 유지한 배지로 렌더된다', async () => {
    // 아직 안 끝난 예정 — 기본 fixture 는 지난 날짜라 현재 시각에 기대지 않게 먼 미래로 둔다.
    scheduleApiMocks.useV1TeamScheduleList.mockReturnValue({
      data: { pages: [{ items: [scheduleSummary({ startAt: '2099-01-01T12:00:00.000Z', endAt: '2099-01-01T14:00:00.000Z' })], nextCursor: null }] },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    const { container } = render(page);

    const badge = listStateBadge(container);
    expect(badge).not.toBeNull();
    expect(badge).toHaveTextContent('예정');
  });

  it('끝났는데 예정으로 남은 팀 직접 일정은 목록에서 「종료」 텍스트 배지이고 카드는 흐려지지 않는다', async () => {
    // 기본 fixture 는 이미 지난 일정(2026-08-10 종료)이다.
    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    const { container } = render(page);

    const badge = listStateBadge(container);
    expect(badge).toHaveTextContent('종료');
    expect(badge).not.toHaveTextContent('예정');
    expect(container.querySelector('.tm-team-open-match-list [style*="opacity"]')).toBeNull();
  });

  it('상대팀을 아직 못 구한 팀 매치는 「상대팀 모집 중」 글자만 달고 카드를 흐리게 하지 않는다', async () => {
    scheduleApiMocks.useV1TeamScheduleList.mockReturnValue({
      data: { pages: [{
        items: [scheduleSummary({ type: 'MATCH', matchConfirmed: false, startAt: '2099-01-01T12:00:00.000Z', endAt: '2099-01-01T14:00:00.000Z' })],
        nextCursor: null,
      }] },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    const { container } = render(page);

    expect(listStateBadge(container)).toHaveTextContent('상대팀 모집 중');
    expect(container.querySelector('.tm-team-open-match-list [style*="opacity"]')).toBeNull();
  });

  it('취소된 일정도 컬러가 아닌 텍스트로 상태를 알린다', async () => {
    scheduleApiMocks.useV1TeamScheduleList.mockReturnValue({
      data: { pages: [{ items: [scheduleSummary({ state: 'CANCELLED' })], nextCursor: null }] },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    const { container } = render(page);

    const badge = listStateBadge(container);
    expect(badge).not.toBeNull();
    expect(badge).toHaveTextContent('취소됨');
  });

  it('숨긴 취소 일정은 목록에서 빼 두고 「숨긴 취소 일정 N개 보기」를 눌러야 보인다', async () => {
    scheduleApiMocks.useV1TeamScheduleList.mockReturnValue({
      data: { pages: [{ items: [scheduleSummary({ state: 'CANCELLED', hidden: true, title: '숨긴 훈련' })], nextCursor: null }] },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    render(await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) }));

    expect(screen.queryByText('숨긴 훈련')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '숨긴 취소 일정 1개 보기' }));
    expect(screen.getByText('숨긴 훈련')).toBeInTheDocument();
  });

  it('목록 조회 실패 시 재시도 가능한 에러 상태를 보여준다', async () => {
    const refetch = vi.fn();
    scheduleApiMocks.useV1TeamScheduleList.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    });
    const page = await TeamSchedulesPage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);

    const errorState = screen.getByRole('alert');
    expect(errorState).toHaveTextContent('일정을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(refetch).toHaveBeenCalledOnce();
  });
});

// ── /teams/:id/schedules/:scheduleId (상세) ───────────────────────────────────

describe('TeamScheduleDetailPage — 상세 라우트 권한 게이팅', () => {
  it('owner에게는 운영 관리 섹션(수정/취소)이 보인다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('owner'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.getByText('운영 관리')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '일정 수정' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '일정 취소' })).toBeInTheDocument();
  });

  it('취소하면서 「일정 목록에서도 숨기기」를 켜면 요청에 hide 가 실린다', async () => {
    const mutate = vi.fn();
    scheduleApiMocks.useV1CancelTeamSchedule.mockReturnValue({ mutate, isPending: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({ data: scheduleDetail(), isLoading: false, isError: false, refetch: vi.fn() });
    render(await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) }));

    fireEvent.click(screen.getByRole('button', { name: '일정 취소' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: '취소 사유' }), { target: { value: '우천' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '일정 목록에서도 숨기기' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '일정 취소' }));

    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ cancelReason: '우천', hide: true }), expect.anything());
  });

  it('운영 관리 카드는 수동 알림 버튼 대신 자동 알림이 언제 나가는지 안내한다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('owner'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({
        startAt: '2099-01-02T12:00:00.000Z',
        endAt: '2099-01-02T14:00:00.000Z',
        rsvpDeadlineAt: '2099-01-01T12:00:00.000Z',
      }),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.getByText('응답하지 않은 팀원에게는 투표 마감 3시간 전쯤 자동으로 알림이 가요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /알림 보내기/ })).not.toBeInTheDocument();
  });

  it('투표 마감도 용병 모집도 없는 일정의 운영 관리 카드에는 자동 알림 안내가 없다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('owner'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({ startAt: '2099-01-02T12:00:00.000Z', endAt: '2099-01-02T14:00:00.000Z' }),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.getByText('운영 관리')).toBeInTheDocument();
    expect(screen.queryByText(/자동으로 알림이 가요|자동 알림은 없어요|자동으로 알려 드려요/)).not.toBeInTheDocument();
  });

  it('member에게는 운영 관리 섹션이 숨겨지고 대신 RSVP 컨트롤이 보인다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.queryByText('운영 관리')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '일정 수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '일정 취소' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '참석' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '미정' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '불참' })).toBeInTheDocument();
  });

  it('팀 소속이 아닌(role=none) 뷰어에게는 운영 관리와 RSVP 둘 다 숨겨진다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('none'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.queryByText('운영 관리')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '참석' })).not.toBeInTheDocument();
  });

  it('참석 요약은 서버가 실제로 보내는 참석/대기 합계만 보여주고, 불참 합계를 지어내지 않는다', async () => {
    // 회귀 테스트: 스케줄 읽기 경로(toSummary/detail)는 goingCount/waitlistedCount만
    // 반환한다. notGoing 합계는 PUT attendance/me 뮤테이션 응답에만 존재하는
    // 필드라, 상세 화면이 그 숫자를 지어내 보여주면(과거 결함) 서버가 절대 보내지 않은
    // 값을 사용자에게 보여주는 셈이다.
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({ goingCount: 5, waitlistedCount: 2 }),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.getByText(/참석 5명.*대기 2명/)).toBeInTheDocument();
    expect(screen.queryByText(/불참 ?\d+명/)).not.toBeInTheDocument();
  });

  // M-M 감사: 상태 배지가 "상대팀 확정"이라 말하면서도 화면 어디에도 상대팀 이름·
  // 장소·매치 상세 링크가 없었다. matchConfirmed일 때만 매치 상세를 불러 요약을 보여준다.
  it('matchConfirmed면 상대팀명·장소·매치 상세 링크를 보여준다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({
        type: 'MATCH',
        teamMatchId: 'tm-1',
        linkedMatch: { teamMatchId: 'tm-1', tournamentId: null, leagueId: null },
        matchConfirmed: true,
      }),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    scheduleApiMocks.useV1TeamMatch.mockReturnValue({
      data: {
        hostTeamId: 'team-1',
        approvedOpponentTeam: { teamId: 'team-2', name: 'E2E 알파 B팀' },
        place: { name: '(테스트) 알파 구장' },
      },
      isLoading: false,
      isError: false,
    });

    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.getByText('E2E 알파 B팀')).toBeInTheDocument();
    expect(screen.getByText('(테스트) 알파 구장')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /경기 상세 보기/ })).toHaveAttribute('href', '/team-matches/tm-1');
  });

  describe('대회·리그 경기의 상대팀 요약', () => {
    function confirmedCompetitionSchedule(linkedMatch: { tournamentId: string | null; leagueId: string | null }) {
      scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
      scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
        data: scheduleDetail({ type: 'MATCH', teamMatchId: 'tm-1', linkedMatch: { teamMatchId: 'tm-1', ...linkedMatch }, matchConfirmed: true }),
        isLoading: false,
        isError: false,
        refetch: vi.fn(),
      });
    }
    async function renderDetail() {
      const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
      render(page);
    }

    it('리그 경기는 팀 매치 상세로 상대팀을 보여주고 리그 경기 상세로 연결한다', async () => {
      // 리그 대진은 tournamentId 도 리그 id 다.
      confirmedCompetitionSchedule({ tournamentId: 'league-1', leagueId: 'league-1' });
      scheduleApiMocks.useV1TeamMatch.mockReturnValue({
        data: { hostTeamId: 'team-2', hostTeam: { teamId: 'team-2', name: '망원 FC' }, approvedOpponentTeam: { teamId: 'team-1', name: '성수 풋살 크루' }, place: { name: '망원 구장' } },
        isLoading: false,
        isError: false,
      });

      await renderDetail();

      expect(scheduleApiMocks.useV1TeamMatch).toHaveBeenCalledWith('tm-1');
      expect(screen.getByText('망원 FC')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /경기 상세 보기/ })).toHaveAttribute('href', '/league-matches/league-1/fixtures/tm-1');
    });

    it('대회 경기는 팀 매치 조회(404) 대신 공개 경기 상세로 상대팀을 보여주고 대회 경기 상세로 연결한다', async () => {
      confirmedCompetitionSchedule({ tournamentId: 'cup-1', leagueId: null });
      publicRecordMocks.usePublicMatch.mockReturnValue({
        data: { home: { registrationId: 'r-2', teamId: 'team-2', teamName: '천둥 FC' }, away: { registrationId: 'r-1', teamId: 'team-1', teamName: '성수 풋살 크루' }, venue: '알파 구장' },
        isLoading: false,
        isError: false,
      });

      await renderDetail();

      expect(scheduleApiMocks.useV1TeamMatch).toHaveBeenCalledWith('');
      expect(publicRecordMocks.usePublicMatch).toHaveBeenCalledWith('cup-1', 'tm-1');
      expect(screen.getByText('천둥 FC')).toBeInTheDocument();
      expect(screen.getByText('알파 구장')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /경기 상세 보기/ })).toHaveAttribute('href', '/tournaments/cup-1/matches/tm-1');
    });

    it('대진표 공개 전(공개 상세 404)인 대회 경기는 요약을 숨기고 오류도 띄우지 않는다', async () => {
      confirmedCompetitionSchedule({ tournamentId: 'cup-1', leagueId: null });
      publicRecordMocks.usePublicMatch.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
        error: new V1ApiError({ status: 'error', statusCode: 404, code: 'NOT_FOUND', message: 'Not found', timestamp: new Date().toISOString() }),
      });

      await renderDetail();

      expect(screen.getAllByText(scheduleDetail().title).length).toBeGreaterThan(0);
      expect(screen.queryByRole('link', { name: /경기 상세 보기/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  // H5 결정 6 — 친선 경기 일정만 응답 이름을 나눈다. 리그·대회 경기로 이어진 일정은 그대로다.
  it.each([
    ['친선 경기 일정', { teamMatchId: 'tm-1', tournamentId: null, leagueId: null }, '올 수 있어요'],
    ['리그 경기 일정', { teamMatchId: 'tm-1', tournamentId: null, leagueId: 'league-1' }, '참석'],
    ['대회 경기 일정', { teamMatchId: 'tm-1', tournamentId: 'tournament-1', leagueId: null }, '참석'],
    ['경기와 이어지지 않은 일정', null, '참석'],
  ])('%s의 응답 버튼 이름', async (_label, linkedMatch, goingLabel) => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({ type: 'MATCH', linkedMatch, matchConfirmed: false }),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.getByRole('button', { name: goingLabel })).toBeInTheDocument();
    expect(screen.queryByText('(팀장 참고용)') !== null).toBe(goingLabel === '올 수 있어요');
  });

  describe('참석명단 요약 (H9 D-1)', () => {
    function confirmedMatchSchedule(linkedMatch: { tournamentId: string | null; leagueId: string | null }) {
      scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
        data: scheduleDetail({
          type: 'MATCH',
          teamMatchId: 'tm-1',
          linkedMatch: { teamMatchId: 'tm-1', ...linkedMatch },
          matchConfirmed: true,
        }),
        isLoading: false,
        isError: false,
        refetch: vi.fn(),
      });
    }

    it('팀장은 친선 경기 명단을 읽어 인원·내 포함 여부와 관리 링크를 본다', async () => {
      confirmedMatchSchedule({ tournamentId: null, leagueId: null });
      scheduleApiMocks.useV1AuthMe.mockReturnValue({ data: { user: { id: 'user-me' } } });
      const starter = (id: string, userId: string | null) => ({
        id, userId, displayName: id, jerseyNumber: null, position: null, goalkeeper: false, positionX: null, positionY: null,
      });
      scheduleApiMocks.useV1TeamMatchLineup.mockReturnValue({
        data: { revision: 3, formation: null, starters: [starter('p1', 'user-me'), starter('p2', 'user-2')], bench: [] },
        isLoading: false,
        isError: false,
      });

      const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
      render(page);

      expect(scheduleApiMocks.useV1TeamMatchLineup).toHaveBeenCalledWith('tm-1', { enabled: true });
      const link = screen.getByRole('link', { name: /2명 · 팀장·매니저가 정해요/ });
      expect(link).toHaveTextContent('명단에 있어요');
      expect(link).toHaveAttribute('href', '/team-matches/tm-1/lineup');
    });

    it('멤버는 명단을 조회하지 않고 설명만 본다', async () => {
      scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
      confirmedMatchSchedule({ tournamentId: null, leagueId: null });

      const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
      render(page);

      expect(scheduleApiMocks.useV1TeamMatchLineup).toHaveBeenCalledWith('tm-1', { enabled: false });
      expect(screen.getByText('참석명단')).toBeInTheDocument();
      expect(screen.getByText('팀장·매니저가 정해요')).toBeInTheDocument();
    });

    it('리그 경기 일정에는 친선 참석명단 줄을 두지 않는다', async () => {
      confirmedMatchSchedule({ tournamentId: 'tour-1', leagueId: 'league-1' });

      const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
      render(page);

      expect(scheduleApiMocks.useV1TeamMatchLineup).toHaveBeenCalledWith('', { enabled: true });
      expect(screen.queryByText('참석명단')).not.toBeInTheDocument();
    });
  });

  it('상대팀 모집 중(matchConfirmed=false)이면 상대팀 요약을 보여주지 않는다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({
        type: 'MATCH',
        teamMatchId: 'tm-1',
        linkedMatch: { teamMatchId: 'tm-1', tournamentId: null, leagueId: null },
        matchConfirmed: false,
      }),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });

    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    expect(screen.queryByRole('link', { name: /경기 상세 보기/ })).not.toBeInTheDocument();
    // 확정 전이라 team-match를 조회조차 하지 않는다 — 상대가 없는데 불러오는 건 헛수고.
    expect(scheduleApiMocks.useV1TeamMatch).toHaveBeenCalledWith('');
  });

  it('상세 조회 실패 시 재시도 가능한 에러 상태를 보여준다', async () => {
    const refetch = vi.fn();
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('owner'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    const errorState = screen.getByRole('alert');
    expect(errorState).toHaveTextContent('일정을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('RSVP 중 409 VERSION_CONFLICT를 받으면 새로고침 안내 배너를 띄우고 상세를 다시 불러온다', async () => {
    const detailRefetch = vi.fn();
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({ myAttendance: { status: 'GOING', version: 3, waitlistPosition: null } }),
      isLoading: false,
      isError: false,
      refetch: detailRefetch,
    });
    const conflictError = new V1ApiError({
      status: 'error',
      statusCode: 409,
      code: 'VERSION_CONFLICT',
      message: 'stale version',
      timestamp: new Date().toISOString(),
    });
    scheduleApiMocks.useV1SetMyScheduleAttendance.mockReturnValue({
      mutate: vi.fn((_body: unknown, callbacks: { onError: (err: unknown) => void }) => {
        callbacks.onError(conflictError);
      }),
      isPending: false,
    });

    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    fireEvent.click(screen.getByRole('button', { name: '불참' }));

    // 동일한 충돌 메시지가 상단 배너(conflictBanner)와 참석 카드의 필드 에러
    // (attendance.error) 두 곳에 동시에 렌더링되므로 getAllByText로 검증한다.
    const conflictMessages = await screen.findAllByText(/다른 곳에서 먼저 정보를 바꿨어요.*새로고침/);
    expect(conflictMessages.length).toBeGreaterThan(0);
    expect(detailRefetch).toHaveBeenCalledOnce();
  });

  it('일정 취소 중 409 IDEMPOTENCY_PAYLOAD_CONFLICT를 받아도 같은 새로고침 경로를 탄다', async () => {
    const detailRefetch = vi.fn();
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('owner'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail(),
      isLoading: false,
      isError: false,
      refetch: detailRefetch,
    });
    const conflictError = new V1ApiError({
      status: 'error',
      statusCode: 409,
      code: 'IDEMPOTENCY_PAYLOAD_CONFLICT',
      message: 'payload conflict',
      timestamp: new Date().toISOString(),
    });
    scheduleApiMocks.useV1CancelTeamSchedule.mockReturnValue({
      mutate: vi.fn((_body: unknown, callbacks: { onError: (err: unknown) => void }) => {
        callbacks.onError(conflictError);
      }),
      isPending: false,
    });

    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);

    fireEvent.click(screen.getByRole('button', { name: '일정 취소' }));
    const dialog = screen.getByRole('dialog', { name: '일정을 취소할까요?' });
    fireEvent.change(within(dialog).getByLabelText('취소 사유'), { target: { value: '우천으로 취소' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '일정 취소' }));

    // 상단 배너와 취소 확인 창(연 채로 남는다) 두 곳에 같은 메시지가 렌더링된다.
    expect(await within(dialog).findByText(/새로고침/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('취소 사유')).toHaveValue('우천으로 취소');
    expect(detailRefetch).toHaveBeenCalledOnce();
  });
});

describe('TeamScheduleDetailPage — 취소된 일정의 변경 이력', () => {
  async function renderCancelled(cancelReason: string | null) {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({
      data: scheduleDetail({ state: 'CANCELLED', cancelReason, cancelledAt: '2026-11-06T09:58:00.000Z' }),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const page = await TeamScheduleDetailPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(page);
    return screen.getByRole('region', { name: '변경 이력' });
  }

  it('서버가 남긴 취소 사유 코드는 해요체 문장으로 보이고 코드 글자는 화면에 없다', async () => {
    const history = await renderCancelled('BRACKET_SCHEDULE_REMOVED');

    expect(history).toHaveTextContent('취소 사유 · 경기 시간이 미정으로 바뀌었어요.');
    expect(screen.queryByText(/BRACKET_SCHEDULE_REMOVED/)).not.toBeInTheDocument();
  });

  it('팀장·매니저가 직접 적은 취소 사유는 문장 그대로 보인다', async () => {
    const history = await renderCancelled('우천으로 취소');

    expect(history).toHaveTextContent('취소 사유 · 우천으로 취소');
  });

  it('모르는 코드는 원문 대신 일반 문구가 보인다', async () => {
    const history = await renderCancelled('FUTURE_SERVER_REASON');

    expect(history).toHaveTextContent('취소 사유 · 일정이 조정됐어요.');
    expect(screen.queryByText(/FUTURE_SERVER_REASON/)).not.toBeInTheDocument();
  });

  it('사유가 없으면 취소 시각만 있고 사유 줄은 그리지 않는다', async () => {
    const history = await renderCancelled(null);

    expect(history).toHaveTextContent('취소됨');
    expect(history).not.toHaveTextContent('취소 사유');
  });
});

// ── /teams/:id/schedules/new (생성 폼) ────────────────────────────────────────

describe('TeamScheduleCreatePage — 생성 폼 권한 게이팅', () => {
  it('manager가 아니면 폼 대신 권한 없음 안내를 보여준다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('member'), isError: false });
    const page = await TeamScheduleCreatePage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);

    expect(screen.getByText('일정을 관리할 권한이 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '일정 만들기' })).not.toBeInTheDocument();
  });

  it('manager에게는 실제 생성 폼이 보인다', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('manager'), isError: false });
    const page = await TeamScheduleCreatePage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);

    expect(screen.queryByText('일정을 관리할 권한이 없어요')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '일정 만들기' })).toBeInTheDocument();
  });

  it('만들 때는 시간 변경 알림 안내가 없고, 고칠 때만 시작·종료 시각 아래에 보인다', async () => {
    const notice = '시작·종료 시각이나 장소를 바꾸고 저장하면 불참이라고 답하지 않은 팀원에게 알림이 가요.';
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: makeTeamDetail('manager'), isError: false });
    const create = await TeamScheduleCreatePage({ params: Promise.resolve({ id: 'team-1' }) });
    const created = render(create);
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    created.unmount();

    scheduleApiMocks.useV1TeamSchedule.mockReturnValue({ data: scheduleDetail(), isLoading: false, isError: false, refetch: vi.fn() });
    const edit = await TeamScheduleEditPage({ params: Promise.resolve({ id: 'team-1', scheduleId: 'sched-1' }) });
    render(edit);
    expect(await screen.findByText(notice)).toBeInTheDocument();
  });

  // 이 라우트에 직접 진입하면(캐시된 team 쿼리가 없는 최초 로드) team.data 는 잠시 undefined 다.
  // 그 사이에도 폼이 렌더되면 안 된다 — 뷰어의 역할을 아직 모르는 상태에서 제출 가능한 폼을 내주는
  // fail-open 이기 때문이다. 이전 구현의 `Boolean(team.data) && !canManage` 는 이 구간에서
  // forbidden 을 false 로 만들어 폼을 그대로 노출했다. 그 표현식으로 되돌리면 이 테스트는 실패한다.
  it('팀 조회가 아직 끝나지 않았으면 폼을 내주지 않는다 (역할 미확정 구간 fail-closed)', async () => {
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: undefined, isError: false });
    const page = await TeamScheduleCreatePage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);

    expect(screen.queryByRole('button', { name: '일정 만들기' })).not.toBeInTheDocument();
  });

  it('팀 조회가 실패하면 폼 대신 재시도 가능한 에러 상태를 보여준다', async () => {
    const teamRefetch = vi.fn();
    scheduleApiMocks.useV1TeamDetail.mockReturnValue({ data: undefined, isError: true, refetch: teamRefetch });
    const page = await TeamScheduleCreatePage({ params: Promise.resolve({ id: 'team-1' }) });
    render(page);

    expect(screen.queryByRole('button', { name: '일정 만들기' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(teamRefetch).toHaveBeenCalledOnce();
  });
});
