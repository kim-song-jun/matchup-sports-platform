import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import AdminOverviewPage from './page';

const overview = {
  users: { active: 10, suspended: 0, blocked: 0, withdrawalPending: 0 },
  matches: { active: 3, cancelled: 0 },
  teams: { active: 5 },
  teamMatches: { recruiting: 2 },
  recentActions: [],
};

const overviewHook = {
  data: overview,
  isPending: false,
  isFetching: false,
  isError: false,
  refetch: vi.fn(),
};

const opsSummaryMock = vi.fn();
const tournamentsRefetchMock = vi.fn();
const leaguesRefetchMock = vi.fn();
const tournamentsFetchingState = { value: false };

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminOverview: () => overviewHook,
  useV1AdminOpsSummary: () => opsSummaryMock(),
  // B안 통합으로 대시보드가 할 일 인박스도 렌더한다 — 이 파일의 관심사(무신호 금지)가
  // 아니므로 로딩 상태로 고정한다(인박스 계약은 inbox-section.test.tsx 가 커버).
  useV1AdminHubInbox: () => ({ data: undefined, isPending: true, isFetching: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1AdminLeagueMatchList: () => ({
    data: { items: [] },
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: leaguesRefetchMock,
  }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournaments: () => ({
    data: { items: [], pageInfo: null, summary: { total: 0, byStatus: {} } },
    isPending: false,
    isFetching: tournamentsFetchingState.value,
    isError: false,
    refetch: tournamentsRefetchMock,
  }),
}));

describe('AdminOverviewPage — ops summary 실패 무신호 금지', () => {
  it('shows an explicit alert with retry when the ops summary query fails, instead of silently hiding the cards', async () => {
    const user = userEvent.setup();
    const opsRefetch = vi.fn();
    opsSummaryMock.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      refetch: opsRefetch,
    });

    render(<AdminOverviewPage />);

    // 실패가 초록 '조치 필요 없음' 뒤에 숨지 않고 명시적 alert로 드러나야 한다
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('운영 실패 지표(웹 푸시 · SMS)를 불러오지 못했어요');
    // 다른 경고가 0이면 초록 상태 자체는 유지하되, alert가 그 위를 한정한다
    expect(screen.getByText('지금은 조치가 필요한 항목이 없어요.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(opsRefetch).toHaveBeenCalled();
  });

  it('renders non-zero ops warnings right away and expands zero-count indicators on demand', async () => {
    const user = userEvent.setup();
    opsSummaryMock.mockReturnValue({
      data: { pushFailures5m: 4, smsFailures5m: 0 },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });

    render(<AdminOverviewPage />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('웹 푸시 실패')).toBeInTheDocument();
    expect(screen.queryByText('SMS · 인증 실패')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '정상 항목 5건 보기' }));
    expect(screen.getByText('SMS · 인증 실패')).toBeInTheDocument();
  });
});

describe('AdminOverviewPage 머리', () => {
  it('제목 아래에 「한 화면에서 확인해요」 같은 기능 소개 줄을 두지 않는다', () => {
    opsSummaryMock.mockReturnValue({
      data: { pushFailures5m: 0, smsFailures5m: 0 },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });

    render(<AdminOverviewPage />);

    expect(screen.getByRole('heading', { name: '대시보드' })).toBeInTheDocument();
    expect(screen.queryByText(/한 화면에서 확인해요/)).not.toBeInTheDocument();
  });

  it('switches between 오늘의 운영 and 플랫폼 전체 현황 tabs and triggers refresh', async () => {
    const user = userEvent.setup();
    const overviewRefetch = vi.fn();
    const opsRefetch = vi.fn();
    overviewHook.refetch = overviewRefetch;
    opsSummaryMock.mockReturnValue({
      data: { pushFailures5m: 0, smsFailures5m: 0 },
      isPending: false,
      isError: false,
      refetch: opsRefetch,
    });

    tournamentsRefetchMock.mockClear();
    leaguesRefetchMock.mockClear();
    tournamentsFetchingState.value = false;
    render(<AdminOverviewPage />);

    expect(screen.getByRole('tabpanel', { name: '오늘의 운영' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '빠른 작업' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '대시보드 새로고침' }));
    expect(overviewRefetch).toHaveBeenCalled();
    expect(opsRefetch).toHaveBeenCalled();
    expect(tournamentsRefetchMock).toHaveBeenCalled();
    expect(leaguesRefetchMock).toHaveBeenCalled();

    await user.click(screen.getByRole('tab', { name: '플랫폼 전체 현황' }));
    expect(screen.getByRole('tabpanel', { name: '플랫폼 전체 현황' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '전체 상태 점검표' })).toBeInTheDocument();
    expect(screen.getByText('시스템 · 이상 지표 전체')).toBeInTheDocument();
  });

  it('disables the refresh button while dashboard queries are fetching', () => {
    tournamentsFetchingState.value = true;
    opsSummaryMock.mockReturnValue({
      data: { pushFailures5m: 0, smsFailures5m: 0 },
      isPending: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    });

    render(<AdminOverviewPage />);

    expect(screen.getByRole('button', { name: '대시보드 새로고침' })).toBeDisabled();
    tournamentsFetchingState.value = false;
  });
});
