import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { v1AdminOperationAuditsFixture } from '@/test/msw/fixtures';
import { AuditLogView } from './audit-log-view';

const empty = { data: { items: [] }, isPending: false, isFetching: false, isError: false, refetch: () => {} };
const actionQuerySpy = vi.fn();

const revert = { ...v1AdminOperationAuditsFixture.items[0], actionType: 'GAME_REVERT_START', targetType: 'game', reason: null };

vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminActionLogs: (filters: unknown, gameStartReverts: boolean) => {
    if (!gameStartReverts) actionQuerySpy(filters);
    return gameStartReverts ? { ...empty, data: { items: [revert] } } : empty;
  },
  useV1AdminOperationAudits: () => ({ ...empty, data: v1AdminOperationAuditsFixture }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminStatusChangeLogs: () => empty,
}));

describe('AuditLogView operation audit tab', () => {
  beforeEach(() => {
    actionQuerySpy.mockReset();
  });
  it('shows the game name and the recorded reason in separate fields', async () => {
    const user = userEvent.setup();
    render(<AuditLogView />);
    await user.click(screen.getByRole('tab', { name: '운영 감사' }));

    expect(screen.getByRole('columnheader', { name: '경기명' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '사유' })).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: /로그 상세 보기/ })[0]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('경기명').nextElementSibling).toHaveTextContent('A팀 vs B팀');
    expect(within(dialog).getByText('사유').nextElementSibling).toHaveTextContent('점수를 잘못 입력했어요');
  });

  it('has no reason field for a start revert, which records none', async () => {
    const user = userEvent.setup();
    render(<AuditLogView />);
    await user.click(screen.getByRole('tab', { name: '경기 시작 취소' }));
    await user.click(screen.getAllByRole('button', { name: /로그 상세 보기/ })[0]);

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('경기명').nextElementSibling).toHaveTextContent('A팀 vs B팀');
    expect(dialog.queryByText('사유')).not.toBeInTheDocument();
  });

  it('offers only targets the operation audit records', async () => {
    const user = userEvent.setup();
    render(<AuditLogView />);
    await user.click(screen.getByRole('tab', { name: '운영 감사' }));

    const chips = within(screen.getByRole('group', { name: '대상 유형 필터' }));
    expect(chips.getByRole('button', { name: '경기' })).toBeInTheDocument();
    expect(chips.queryByRole('button', { name: '회원' })).not.toBeInTheDocument();
  });

  it('검색어와 KST 기간 필터를 서버 쿼리로 전달하고 데이터 유무에 따라 CSV 버튼을 제어한다', async () => {
    const user = userEvent.setup();
    render(<AuditLogView />);

    expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('시작일'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('종료일'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('감사 로그 검색'), { target: { value: 'team-9' } });

    await waitFor(() =>
      expect(actionQuerySpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: 'team-9',
          from: '2026-12-01T00:00:00+09:00',
          to: '2026-12-31T23:59:59.999+09:00',
        }),
      ),
    );

    await user.click(screen.getByRole('tab', { name: '운영 감사' }));
    expect(screen.getByRole('button', { name: 'CSV 내보내기' })).toBeEnabled();
  });
});
