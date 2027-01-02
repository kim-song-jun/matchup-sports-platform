import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PushFailureTable } from './push-failure-table';

const ackMutate = vi.fn();
const ackAllMutate = vi.fn();
const canWriteState = vi.hoisted(() => ({ value: true }));
const state = vi.hoisted(() => ({
  failures: [] as Array<Record<string, unknown>>,
  pushUnacked: undefined as number | undefined,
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
  useV1AdminMonitoringSummary: () => ({
    data: state.pushUnacked !== undefined ? { pushUnacked: state.pushUnacked } : undefined,
  }),
  useV1AckPushFailures: () => ({ mutate: ackMutate, isPending: false }),
  useV1AckAllPushFailures: () => ({ mutate: ackAllMutate, isPending: false }),
}));

describe('PushFailureTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canWriteState.value = true;
    state.failures = [oneFailure];
    state.pushUnacked = undefined;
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

  it('미확인 실패가 100건을 초과해도 ack-all 단일 호출로 전체 미확인 건수를 모두 확인 처리한다', async () => {
    state.failures = Array.from({ length: 100 }, (_, i) => ({
      ...oneFailure,
      id: `fail-${i + 1}`,
      userIdHash: `hash${String(i + 1).padStart(4, '0')}`,
      acknowledgedAt: null,
    }));
    state.pushUnacked = 250;
    ackAllMutate.mockImplementation((_arg, opts) => {
      opts?.onSuccess?.({ acknowledgedCount: 250 });
    });
    const user = userEvent.setup();
    render(<PushFailureTable />);

    const bulkAllBtn = screen.getByRole('button', { name: '미확인 모두 확인 (250건)' });
    await user.click(bulkAllBtn);

    expect(ackAllMutate).toHaveBeenCalledTimes(1);
    expect(ackMutate).not.toHaveBeenCalled();
    expect(await screen.findByText('250건을 모두 확인 처리했어요.')).toBeInTheDocument();
  });

  it('체크박스로 특정 미확인 행만 골라 선택 일괄 확인을 실행하고 이미 확인된 행은 선택 비활성화된다', async () => {
    state.failures = [
      oneFailure,
      { ...oneFailure, id: 'fail-2', userIdHash: 'efgh5678', acknowledgedAt: null },
      { ...oneFailure, id: 'fail-3', userIdHash: 'zzzz9999', acknowledgedAt: '2026-07-19T01:00:00Z' },
    ];
    const user = userEvent.setup();
    render(<PushFailureTable />);

    expect(screen.getAllByRole('checkbox', { name: 'fail-3 선택' })[0]).toBeDisabled();
    await user.click(screen.getAllByRole('checkbox', { name: 'fail-2 선택' })[0]);
    await user.click(screen.getByRole('button', { name: '선택 1건 확인' }));

    expect(ackMutate).toHaveBeenCalledWith(
      ['fail-2'],
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
  });

  it('읽기 전용(support)에서는 미확인 건이 여러 건이어도 일괄 확인 버튼을 숨긴다', () => {
    canWriteState.value = false;
    state.failures = [
      oneFailure,
      { ...oneFailure, id: 'fail-2', userIdHash: 'efgh5678' },
    ];
    render(<PushFailureTable />);

    expect(screen.queryByRole('button', { name: /미확인 모두 확인/ })).not.toBeInTheDocument();
  });
});
