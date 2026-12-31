import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PushFailureTable } from './push-failure-table';

const ackMutate = vi.fn();
const canWriteState = vi.hoisted(() => ({ value: true }));
const state = vi.hoisted(() => ({
  failures: [] as Array<Record<string, unknown>>,
}));
const oneFailure = {
  id: 'fail-1',
  userIdHash: 'abcd1234',
  endpointSuffix: 'ghijkl',
  statusCode: 500,
  occurredAt: '2026-07-19T00:00:00Z',
  acknowledgedAt: null,
};

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => canWriteState.value,
}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1RecentPushFailures: () => ({
    data: state.failures,
    isLoading: false,
  }),
  useV1AckPushFailures: () => ({ mutate: ackMutate, isPending: false }),
}));

describe('PushFailureTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canWriteState.value = true;
    state.failures = [oneFailure];
  });

  // AdminDataTable dual-renders a desktop <table> and a mobile card <ul>
  // (CSS-only responsive, both present in jsdom) — assertions use
  // getAllBy* and take the first match rather than a single getBy*.
  it('renders the masked failure row and ack buttons for both desktop and mobile', () => {
    render(<PushFailureTable />);

    expect(screen.getAllByText(/abcd1234/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ghijkl/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /확인/ })).toHaveLength(2);
  });

  it('calls ack with toast callbacks when the button is clicked and surfaces errors', async () => {
    ackMutate.mockImplementation((_ids, opts) => {
      opts?.onError?.(new Error('권한이 없어요.'));
    });
    const user = userEvent.setup();
    render(<PushFailureTable />);

    await user.click(screen.getAllByRole('button', { name: /확인/ })[0]);
    expect(ackMutate).toHaveBeenCalledWith(
      ['fail-1'],
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
    expect(await screen.findByText('권한이 없어요.')).toBeInTheDocument();
  });

  it('hides ack buttons for read-only support admins', () => {
    canWriteState.value = false;
    render(<PushFailureTable />);

    expect(screen.queryByRole('button', { name: /확인/ })).not.toBeInTheDocument();
    expect(screen.getAllByText('미확인').length).toBeGreaterThan(0);
  });

  it('shows only the empty title when there are no failures, without a line saying failures will appear here', () => {
    state.failures = [];
    render(<PushFailureTable />);

    expect(screen.getByText('최근 실패 기록이 없어요')).toBeInTheDocument();
    expect(screen.queryByText(/여기에 표시돼요/)).not.toBeInTheDocument();
  });
});
