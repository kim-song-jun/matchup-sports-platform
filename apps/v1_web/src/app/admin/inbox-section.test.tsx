import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
// 구 /admin/hub 페이지 테스트 — B안 통합(2026-08-25)으로 할 일 섹션이 대시보드(/admin)에
// 이식되면서 이 테스트도 대시보드를 렌더한다. 인박스 계약(카운트·행·딥링크·빈/에러 상태)은 불변.
import AdminHubPage from './page';

const inboxMock = vi.fn();

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminHubInbox: () => inboxMock(),
  // 대시보드가 함께 렌더하는 개요·운영 지표 — 이 테스트의 관심사가 아니라 로딩 상태로 고정.
  useV1AdminOverview: () => ({ data: undefined, isPending: true, isError: false, refetch: vi.fn() }),
  useV1AdminOpsSummary: () => ({ data: undefined, isPending: true, isError: false, refetch: vi.fn() }),
}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1AdminLeagueMatchList: () => ({ data: { items: [] }, isPending: false, isError: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournaments: () => ({ data: { items: [], pageInfo: null, summary: { total: 0, byStatus: {} } }, isPending: false, isError: false }),
}));

describe('AdminHubPage — 할 일 인박스', () => {
  it('renders KPI counts and per-tournament rows with deep links', () => {
    inboxMock.mockReturnValue({
      data: {
        pendingRegistrations: {
          total: 10,
          tournaments: [{ tournamentId: 'tour-2', title: '주말 리그', count: 7 }],
        },
        resultReviewPending: {
          total: 2,
          tournaments: [{ tournamentId: 'tour-1', title: '가을 풋살컵', count: 2 }],
        },
        pendingInquiries: 4,
        tournamentsInProgress: 1,
      },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AdminHubPage />);

    expect(screen.getByLabelText('미승인 대회 신청: 10건')).toBeInTheDocument();
    expect(screen.getByLabelText('결과 확정 대기: 2건')).toBeInTheDocument();
    expect(screen.getByLabelText('미답변 문의: 4건')).toBeInTheDocument();
    expect(screen.getByLabelText('진행중 대회: 1개')).toBeInTheDocument();
    expect(screen.getByText('미승인 대회 신청 10건 검토')).toBeInTheDocument();
    expect(screen.getByText('미답변 사용자 문의 4건 확인')).toBeInTheDocument();

    // 대회별 딥링크 — 신청 관리 탭 / 결과 화면
    expect(screen.getByRole('link', { name: /신청 관리/ })).toHaveAttribute(
      'href',
      '/admin/tournaments/tour-2/registrations',
    );
    expect(screen.getByRole('link', { name: '가을 풋살컵 결과 확정' })).toHaveAttribute(
      'href',
      '/admin/live/tour-1/results',
    );
    // 처리할 일이 남아 있으면 초록 안내는 없다
    expect(screen.queryByText('지금은 처리할 일이 없어요.')).not.toBeInTheDocument();
  });

  it('shows the all-clear notice when nothing is pending', () => {
    inboxMock.mockReturnValue({
      data: {
        pendingRegistrations: { total: 0, tournaments: [] },
        resultReviewPending: { total: 0, tournaments: [] },
        pendingInquiries: 0,
        tournamentsInProgress: 3,
      },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AdminHubPage />);

    // 진행중 대회는 '할 일'이 아니므로 all-clear 판정에 포함되지 않는다
    expect(screen.getByText('지금은 처리할 일이 없어요.')).toBeInTheDocument();
    expect(screen.queryByText('대회별 미승인 신청')).not.toBeInTheDocument();
  });

  it('shows an error state with retry when the inbox query fails', () => {
    const refetch = vi.fn();
    inboxMock.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error('boom'),
      refetch,
    });

    render(<AdminHubPage />);

    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(refetch).toHaveBeenCalled();
  });
});
