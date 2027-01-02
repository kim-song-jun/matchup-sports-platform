import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SmsFailureTable } from './sms-failure-table';

const ackMutate = vi.fn();
const ackAllMutate = vi.fn();
const canWriteState = vi.hoisted(() => ({ value: true }));
const rowsState = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  smsUnacked: undefined as number | undefined,
}));

const defaultRows = [
  {
    id: 'sms-1',
    eventType: 'SMS_SEND_FAILED',
    resultCode: '400',
    phoneMasked: '5678',
    provider: 'solapi',
    detail: 'Bad Request',
    createdAt: '2026-07-25T00:00:00Z',
    acknowledgedAt: null,
  },
  {
    id: 'sms-2',
    eventType: 'SOMETHING_NEW_FROM_SERVER',
    resultCode: null,
    phoneMasked: '****',
    provider: null,
    detail: null,
    createdAt: '2026-07-25T00:01:00Z',
    acknowledgedAt: '2026-07-25T00:02:00Z',
  },
];

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => canWriteState.value,
}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1RecentSmsFailures: () => ({
    data: rowsState.rows,
    isLoading: false,
  }),
  useV1AdminMonitoringSummary: () => ({
    data: rowsState.smsUnacked !== undefined ? { smsUnacked: rowsState.smsUnacked } : undefined,
  }),
  useV1AckSmsFailures: () => ({ mutate: ackMutate, isPending: false }),
  useV1AckAllSmsFailures: () => ({ mutate: ackAllMutate, isPending: false }),
}));

describe('SmsFailureTable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canWriteState.value = true;
    rowsState.rows = defaultRows;
    rowsState.smsUnacked = undefined;
  });

  // AdminDataTable dual-renders a desktop <table> and a mobile card <ul>
  // (CSS-only responsive, both present in jsdom) — assertions use
  // getAllBy* and take the first match rather than a single getBy*.
  it('renders the Korean event label and the masked phone tail', () => {
    render(<SmsFailureTable />);

    expect(screen.getAllByText(/SMS 발송 실패/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/5678/).length).toBeGreaterThan(0);
  });

  it('falls back to the raw eventType for values the UI does not know yet', () => {
    render(<SmsFailureTable />);

    expect(screen.getAllByText(/SOMETHING_NEW_FROM_SERVER/).length).toBeGreaterThan(0);
  });

  it('shows ack buttons for desktop and mobile on unacknowledged rows and acks the clicked row', async () => {
    const user = userEvent.setup();
    render(<SmsFailureTable />);

    // sms-2 is already acknowledged → rendered as a label, not a button.
    expect(screen.getAllByText(/확인됨/).length).toBeGreaterThan(0);

    // 라벨에 대상까지 들어가야 같은 유형의 행이 여러 개여도 스크린리더에서 구분된다.
    const buttons = screen.getAllByRole('button', { name: 'SMS 발송 실패 (대상 5678) 확인 처리' });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[0]);
    expect(ackMutate).toHaveBeenCalledWith(
      ['sms-1'],
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
  });

  it('hides ack buttons for read-only support admins', () => {
    canWriteState.value = false;
    render(<SmsFailureTable />);

    expect(screen.queryByRole('button', { name: /확인 처리/ })).not.toBeInTheDocument();
    expect(screen.getAllByText('미확인').length).toBeGreaterThan(0);
  });

  it('미확인 SMS 실패가 2건 이상이면 ack-all 단일 호출로 전체 미확인 건수를 한 번에 확인 처리한다', async () => {
    rowsState.rows = [
      defaultRows[0],
      { ...defaultRows[0], id: 'sms-3', phoneMasked: '9999' },
      defaultRows[1],
    ];
    rowsState.smsUnacked = 180;
    ackAllMutate.mockImplementation((_arg, opts) => {
      opts?.onSuccess?.({ acknowledgedCount: 180 });
    });
    const user = userEvent.setup();
    render(<SmsFailureTable />);

    await user.click(screen.getByRole('button', { name: '미확인 모두 확인 (180건)' }));
    expect(ackAllMutate).toHaveBeenCalledTimes(1);
    expect(ackMutate).not.toHaveBeenCalled();
    expect(await screen.findByText('180건을 모두 확인 처리했어요.')).toBeInTheDocument();
  });
});
