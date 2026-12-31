import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import AdminReportedTeamsPage from './page';
import type { V1AdminReportedTeamRow } from '@/types/api';

const reportedTeamsMock = vi.fn();
const statusMutateMock = vi.fn();
const canWriteState = vi.hoisted(() => ({ value: true }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => canWriteState.value,
}));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminReportedTeams: (limit?: number) => reportedTeamsMock(limit),
  useV1ChangeTeamStatus: () => ({ mutate: statusMutateMock, isPending: false }),
}));

function rowA(): V1AdminReportedTeamRow {
  return {
    teamId: 'team-a',
    name: 'A팀',
    status: 'active',
    totalCount: 5,
    recentCount: 3,
    topReason: 'spam',
    lastReportedAt: '2026-08-10T00:00:00.000Z',
  };
}

function rowB(): V1AdminReportedTeamRow {
  return {
    teamId: 'team-b',
    name: 'B팀',
    status: 'active',
    totalCount: 2,
    recentCount: 1,
    topReason: 'harassment',
    lastReportedAt: '2026-07-01T00:00:00.000Z',
  };
}

function rowSuspended(): V1AdminReportedTeamRow {
  return {
    teamId: 'team-c',
    name: 'C팀',
    status: 'suspended',
    totalCount: 8,
    recentCount: 4,
    topReason: 'impersonation',
    lastReportedAt: '2026-08-15T00:00:00.000Z',
  };
}

function rowDeletedTeamNoReason(): V1AdminReportedTeamRow {
  // 팀 삭제·사유 없음 케이스 — name/status/topReason/lastReportedAt 전부 null.
  return {
    teamId: 'team-deleted-id',
    name: null,
    status: null,
    totalCount: 2,
    recentCount: 0,
    topReason: null,
    lastReportedAt: null,
  };
}

describe('AdminReportedTeamsPage', () => {
  beforeEach(() => {
    reportedTeamsMock.mockReset();
    statusMutateMock.mockReset();
    canWriteState.value = true;
  });

  it('신고 건수 내림차순으로 팀을 보여준다', () => {
    // 서버가 이미 건수 내림차순으로 정렬해 보내므로 화면은 받은 순서를 그대로 렌더한다.
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowA(), rowB()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);

    const rows = Array.from(screen.getAllByRole('table')[0].querySelectorAll('tbody tr'));
    // 첫 데이터 행(rows[0])이 items[0](rowA)이어야 한다.
    expect(rows[0]).toHaveTextContent('A팀');
  });

  it('안내 문구는 정렬 기준(누적 신고 많은 순)만 말하고 최근 기간 설명은 머리글에 맡긴다', () => {
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowA()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);

    expect(screen.getByText('누적 신고가 많은 순이에요.')).toBeInTheDocument();
    expect(screen.queryByText(/건수는 따로 표시해요/)).not.toBeInTheDocument();
  });

  it('행을 누르면 그 팀의 신고만 필터된 문의 목록으로 간다', () => {
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowA()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);

    // AdminDataTable은 데스크톱 표와 모바일 스택 뷰를 함께 렌더링해 같은 링크가 중복으로
    // 나온다(반응형 CSS로만 전환, 이웃 inquiries 목록 테스트와 같은 이유) — 존재 여부와
    // href 일치만 확인한다.
    const links = screen.getAllByRole('link', { name: /A팀/ });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute('href', '/admin/inquiries?category=report&reportedTeamId=team-a');
    }
  });

  it('정지된 팀은 상태를 함께 보여준다', () => {
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowSuspended()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);

    expect(screen.getAllByText('정지됨').length).toBeGreaterThan(0);
  });

  it('신고가 없으면 빈 상태를 보여준다', () => {
    reportedTeamsMock.mockReturnValue({
      data: { items: [], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);

    expect(screen.getByText('신고 누적된 팀이 없어요')).toBeInTheDocument();
  });

  it('팀이 삭제됐거나 사유가 없어도 깨지지 않고 대체 텍스트를 보여준다', () => {
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowDeletedTeamNoReason()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);

    expect(screen.getAllByText(/삭제된 팀/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('상태 알 수 없음').length).toBeGreaterThan(0);
    // topReason·lastReportedAt null 은 대시로 표시된다.
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  // flex-col 의 기본 align-items: stretch 가 상태 pill 을 열 폭 전체로 늘렸다
  // (alpha 캡처에서 파란 배지가 팀 칸을 가득 채웠다). items-start 로 고정한다.
  it('상태 배지가 열 폭 전체로 늘어나지 않는다', () => {
    reportedTeamsMock.mockReturnValue({ data: { items: [rowA()], windowDays: 30 }, isPending: false, isError: false, error: null, refetch: vi.fn() });

    const { container } = render(<AdminReportedTeamsPage />);

    const cell = container.querySelector('.flex.flex-col');
    expect(cell).not.toBeNull();
    expect(cell?.className).toContain('items-start');
  });

  it('회원·팀 그룹으로 승격된 eyebrow를 표시하고 쓰기 권한자는 목록에서 바로 팀 상태를 변경할 수 있다', () => {
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowA()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);

    expect(screen.getByText('회원·팀')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '상태 변경' })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('변경할 상태'), { target: { value: 'suspended' } });
    fireEvent.change(within(dialog).getByLabelText(/사유/), { target: { value: '반복 스팸 신고' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '확인' }));

    expect(statusMutateMock).toHaveBeenCalledWith(
      { id: 'team-a', status: 'suspended', reason: '반복 스팸 신고' },
      expect.any(Object),
    );
  });

  it('읽기 전용(support) 또는 삭제된 팀에는 상태 변경 버튼이 보이지 않는다', () => {
    canWriteState.value = false;
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowA()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    const { unmount } = render(<AdminReportedTeamsPage />);
    expect(screen.queryByRole('button', { name: '상태 변경' })).not.toBeInTheDocument();
    unmount();

    canWriteState.value = true;
    reportedTeamsMock.mockReturnValue({
      data: { items: [rowDeletedTeamNoReason()], windowDays: 30 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AdminReportedTeamsPage />);
    expect(screen.queryByRole('button', { name: '상태 변경' })).not.toBeInTheDocument();
  });
});
