import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { v1AdminOperationAuditsFixture } from '@/test/msw/fixtures';
import { AuditLogView } from './audit-log-view';

const empty = { data: { items: [] }, isPending: false, isFetching: false, isError: false, refetch: () => {} };

vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminActionLogs: () => empty,
  useV1AdminOperationAudits: () => ({ ...empty, data: v1AdminOperationAuditsFixture }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminStatusChangeLogs: () => empty,
}));

describe('AuditLogView operation audit tab', () => {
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

  it('offers only targets the operation audit records', async () => {
    const user = userEvent.setup();
    render(<AuditLogView />);
    await user.click(screen.getByRole('tab', { name: '운영 감사' }));

    const chips = within(screen.getByRole('group', { name: '대상 유형 필터' }));
    expect(chips.getByRole('button', { name: '경기' })).toBeInTheDocument();
    expect(chips.queryByRole('button', { name: '회원' })).not.toBeInTheDocument();
  });
});
