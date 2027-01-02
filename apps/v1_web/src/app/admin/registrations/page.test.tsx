import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminRegistrationsInboxPage from './page';
import type { V1AdminGlobalRegistrationItem, V1AdminGlobalRegistrationListResponse } from '@/types/api';

const searchParamsState = vi.hoisted(() => ({ q: '', status: '', kind: '' }));
const canWriteState = vi.hoisted(() => ({ value: true }));
const listHookSpy = vi.hoisted(() => vi.fn());
const confirmPaymentSpy = vi.hoisted(() => vi.fn());
const confirmPaymentAsyncSpy = vi.hoisted(() => vi.fn());
const bulkConfirmPaymentsAsyncSpy = vi.hoisted(() => vi.fn());
const confirmRegSpy = vi.hoisted(() => vi.fn());
const cancelRegSpy = vi.hoisted(() => vi.fn());
const rejectCancelSpy = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useSearchParams: () => {
    const params = new URLSearchParams();
    if (searchParamsState.q) params.set('q', searchParamsState.q);
    if (searchParamsState.status) params.set('status', searchParamsState.status);
    if (searchParamsState.kind) params.set('kind', searchParamsState.kind);
    return params;
  },
}));

vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => canWriteState.value,
}));

vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminGlobalRegistrations: (filters: unknown) => listHookSpy(filters),
  useV1ConfirmPayment: () => ({
    mutate: confirmPaymentSpy,
    mutateAsync: confirmPaymentAsyncSpy,
    isPending: false,
  }),
  useV1BulkConfirmPayments: () => ({
    mutateAsync: bulkConfirmPaymentsAsyncSpy,
    isPending: false,
  }),
  useV1ConfirmRegistration: () => ({
    mutate: confirmRegSpy,
    isPending: false,
  }),
  useV1CancelRegistrationAdmin: () => ({
    mutate: cancelRegSpy,
    isPending: false,
  }),
  useV1RejectCancelRequest: () => ({
    mutate: rejectCancelSpy,
    isPending: false,
  }),
}));

function makeItem(overrides: Partial<V1AdminGlobalRegistrationItem> = {}): V1AdminGlobalRegistrationItem {
  return {
    id: 'reg-1',
    tournamentId: 'tour-1',
    teamId: 'team-1',
    appliedByUserId: 'user-1',
    status: 'awaiting_payment',
    depositorName: '홍길동',
    agreedRules: true,
    agreedPrivacy: true,
    agreedRefund: true,
    agreedMediaConsent: false,
    confirmedByAdminUserId: null,
    confirmedAt: null,
    rosterLockedAt: null,
    rosterDeadlineOverrideAt: null,
    cancelRequestedAt: null,
    cancelReason: null,
    adminCancelReason: null,
    cancelOutcome: null,
    playerCount: 5,
    payment: {
      method: 'bank_transfer',
      status: 'ready',
      amount: 120000,
      paidAt: null,
      confirmedByAdminUserId: null,
    },
    createdAt: '2026-12-31T08:00:00.000Z',
    updatedAt: '2026-12-31T08:00:00.000Z',
    teamName: '성수FC',
    tournamentTitle: '겨울 풋살컵',
    tournamentStatus: 'open',
    competitionKind: 'tournament',
    tournamentEntryFee: 120000,
    tournamentTeamCount: 8,
    tournamentConfirmedCount: 6,
    tournamentReservedCount: 6,
    tournamentMinPlayers: 6,
    tournamentRosterDeadlineAt: null,
    ...overrides,
  };
}

function mockResponse(items: V1AdminGlobalRegistrationItem[], overrides: Partial<V1AdminGlobalRegistrationListResponse['summary']> = {}) {
  listHookSpy.mockReturnValue({
    data: {
      items,
      summary: {
        total: items.length,
        actionableTotal: items.length,
        awaitingPayment: items.filter((i) => i.status === 'awaiting_payment').length,
        paymentChecking: items.filter((i) => i.status === 'payment_checking').length,
        paid: items.filter((i) => i.status === 'paid').length,
        cancelRequested: items.filter((i) => i.status === 'cancel_requested').length,
        confirmed: items.filter((i) => i.status === 'confirmed').length,
        waitlisted: items.filter((i) => i.status === 'waitlisted').length,
        ...overrides,
      },
      pageInfo: { nextCursor: null, hasNext: false },
    },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  });
}

describe('AdminRegistrationsInboxPage', () => {
  beforeEach(() => {
    canWriteState.value = true;
    searchParamsState.q = '';
    searchParamsState.status = '';
    searchParamsState.kind = '';
    listHookSpy.mockReset();
    confirmPaymentSpy.mockReset();
    confirmPaymentAsyncSpy.mockReset();
    bulkConfirmPaymentsAsyncSpy.mockReset();
    confirmRegSpy.mockReset();
    cancelRegSpy.mockReset();
    rejectCancelSpy.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('처리 대기 목록과 상태별 건수를 보여 주고 1클릭 입금 확인을 실행한다', () => {
    mockResponse([makeItem()]);

    render(<AdminRegistrationsInboxPage />);

    expect(screen.getByRole('button', { name: '처리 대기 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '입금 대기 1' })).toBeInTheDocument();

    const table = screen.getByRole('table');
    expect(within(table).getByText('겨울 풋살컵')).toBeInTheDocument();
    expect(within(table).getByText('성수FC')).toBeInTheDocument();
    expect(within(table).getByText('최소 6명')).toBeInTheDocument();

    fireEvent.click(within(table).getByRole('button', { name: '입금 확인' }));
    expect(confirmPaymentSpy).toHaveBeenCalledWith({ registrationId: 'reg-1' }, expect.any(Object));
  });

  it('정원 점유(CAPACITY_HOLD_STATUSES)가 찬 상태에서 대기 팀 확정 시 대기로 처리 모드로 전환한다', () => {
    mockResponse([
      makeItem({
        id: 'reg-full',
        status: 'waitlisted',
        tournamentTeamCount: 8,
        tournamentConfirmedCount: 5,
        tournamentReservedCount: 8,
      }),
    ]);

    render(<AdminRegistrationsInboxPage />);

    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: '확정' }));

    const modal = screen.getByRole('dialog', { name: '정원 초과 — 대기 처리' });
    fireEvent.click(within(modal).getByRole('button', { name: '대기로 처리' }));
    expect(confirmRegSpy).toHaveBeenCalledWith(
      { registrationId: 'reg-full', decision: 'waitlist' },
      expect.any(Object),
    );
  });

  it('종료된 대회의 신청에는 확정 버튼을 노출하지 않는다', () => {
    mockResponse([
      makeItem({
        id: 'reg-ended',
        status: 'payment_checking',
        tournamentStatus: 'completed',
      }),
    ]);

    render(<AdminRegistrationsInboxPage />);
    const table = screen.getByRole('table');
    expect(within(table).queryByRole('button', { name: '확정' })).not.toBeInTheDocument();
    expect(within(table).getByRole('button', { name: '상세' })).toBeInTheDocument();
  });

  it('행 클릭 시 우측 슬라이드 드로어를 열고, 리그 신청 거부 시 사유를 필수로 요구한다', () => {
    mockResponse([
      makeItem({
        id: 'reg-league',
        tournamentId: 'lg-1',
        tournamentTitle: 'TWL 1부',
        competitionKind: 'league',
        status: 'payment_checking',
        tournamentEntryFee: 0,
        tournamentTeamCount: null,
        tournamentMinPlayers: null,
      }),
    ]);

    render(<AdminRegistrationsInboxPage />);

    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: '성수FC 신청 상세 열기' }));

    const drawer = screen.getByRole('dialog', { name: '성수FC' });
    expect(within(drawer).getByRole('link', { name: '원본 신청 탭 열기' })).toHaveAttribute(
      'href',
      '/admin/league-matches/lg-1/registrations',
    );

    fireEvent.click(within(drawer).getByRole('button', { name: '거부 · 취소' }));
    const cancelModal = screen.getByRole('dialog', { name: '참가 신청을 거부할까요?' });
    const submitBtn = within(cancelModal).getByRole('button', { name: '신청 거부' });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(within(cancelModal).getByLabelText('거부 사유 (필수)'), {
      target: { value: '정원 조정으로 불가해요.' },
    });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);
    expect(cancelRegSpy).toHaveBeenCalledWith(
      { registrationId: 'reg-league', reason: '정원 조정으로 불가해요.' },
      expect.any(Object),
    );
  });

  it('드로어 내부 입금 확인 실패 시 role=alert 인라인 오류를 표시하고, 읽기 전용(support)에서는 쓰기 버튼을 숨긴다', () => {
    mockResponse([makeItem()]);
    confirmPaymentSpy.mockImplementation((_vars, opts: { onError?: (err: Error) => void }) => {
      opts.onError?.(new Error('이미 처리된 결제예요.'));
    });

    const { unmount } = render(<AdminRegistrationsInboxPage />);
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: '성수FC 신청 상세 열기' }));
    const drawer = screen.getByRole('dialog', { name: '성수FC' });
    fireEvent.click(within(drawer).getByRole('button', { name: '입금 확인' }));
    expect(within(drawer).getByRole('alert')).toHaveTextContent('이미 처리된 결제예요.');
    unmount();

    canWriteState.value = false;
    render(<AdminRegistrationsInboxPage />);
    const table = screen.getByRole('table');
    expect(within(table).queryByRole('button', { name: '입금 확인' })).not.toBeInTheDocument();
    expect(within(table).getByRole('button', { name: '상세' })).toBeInTheDocument();
  });

  it('대회·리그 구분 토글과 상태 탭 전환이 서버 조회 파라미터를 갱신한다', () => {
    mockResponse([makeItem()]);
    render(<AdminRegistrationsInboxPage />);

    const kindGroup = screen.getByRole('group', { name: '대회·리그 구분' });
    fireEvent.click(within(kindGroup).getByRole('button', { name: '정규 리그' }));
    expect(listHookSpy).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'league' }));

    fireEvent.click(within(kindGroup).getByRole('button', { name: '전체' }));
    expect(listHookSpy).toHaveBeenLastCalledWith(expect.objectContaining({ kind: '' }));
  });

  it('다건 입금 대기를 선택해 일괄 확인하면 단건 반복 대신 confirm-payments 벌크 엔드포인트를 1회 호출하고 부분 실패만 선택 유지한다', async () => {
    mockResponse([
      makeItem({ id: 'reg-1', teamName: '성수FC' }),
      makeItem({ id: 'reg-2', teamName: '잠실FC' }),
    ]);
    bulkConfirmPaymentsAsyncSpy.mockResolvedValue({
      confirmedIds: ['reg-1'],
      failed: [{ registrationId: 'reg-2', code: 'REGISTRATION_STATUS_INVALID', message: '이미 처리된 신청이에요.' }],
    });

    render(<AdminRegistrationsInboxPage />);

    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('checkbox', { name: '성수FC 신청 상세 열기 선택' }));
    fireEvent.click(within(table).getByRole('checkbox', { name: '잠실FC 신청 상세 열기 선택' }));

    fireEvent.click(screen.getByRole('button', { name: '선택 입금 확인 (2건)' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '2건 일괄 확인' }));

    await waitFor(() => {
      expect(bulkConfirmPaymentsAsyncSpy).toHaveBeenCalledTimes(1);
    });
    expect(bulkConfirmPaymentsAsyncSpy).toHaveBeenCalledWith({
      registrationIds: ['reg-1', 'reg-2'],
    });
    expect(confirmPaymentAsyncSpy).not.toHaveBeenCalled();
    expect(await screen.findByText(/1건 완료, 1건 실패했어요/)).toBeInTheDocument();
    expect(within(table).getByRole('checkbox', { name: '성수FC 신청 상세 열기 선택' })).not.toBeChecked();
    expect(within(table).getByRole('checkbox', { name: '잠실FC 신청 상세 열기 선택' })).toBeChecked();
  });
});
