import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RentalBookingsAdminPage from './page';
import type { RentalBooking } from '@/types/rental';

const searchParamsState = vi.hoisted(() => ({ q: '' }));
const mutateSpy = vi.hoisted(() => vi.fn());
const bookingsState = vi.hoisted(() => ({
  items: [] as RentalBooking[],
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(searchParamsState.q ? `q=${encodeURIComponent(searchParamsState.q)}` : ''),
}));

vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => true,
}));

vi.mock('@/hooks/use-v1-rental', () => ({
  useRentalBookings: () => ({
    data: { items: bookingsState.items },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateBooking: () => ({
    mutate: mutateSpy,
    isPending: false,
  }),
}));

const sampleBookings: RentalBooking[] = [
  {
    id: 'bk-1',
    bookingNo: 'TM-1012',
    status: 'requested',
    court: { id: 'ct-1', name: 'A코트' },
    venue: { id: 'vn-1', name: '강남 풋살파크' },
    source: 'app',
    booker: { id: 'u-1', name: '김민수' },
    guest: null,
    seriesId: null,
    team: { id: 't-1', name: '서울 유나이티드' },
    startsAt: '2026-12-31T10:00:00.000Z',
    endsAt: '2026-12-31T12:00:00.000Z',
    baseAmountWon: 120000,
    discountPercent: 10,
    amountWon: 108000,
    paymentMethod: 'card',
    respondByAt: null,
    payByAt: null,
    overlapNotifiedAt: null,
    createdAt: '2026-12-30T08:00:00.000Z',
  },
  {
    id: 'bk-2',
    bookingNo: 'TM-1015',
    status: 'confirmed',
    court: { id: 'ct-2', name: 'B코트' },
    venue: { id: 'vn-2', name: '서초 풋살장' },
    source: 'phone',
    booker: null,
    guest: { name: '박지훈', phone: '010-1234-5678', memo: '야간 조명 요청' },
    seriesId: null,
    team: null,
    startsAt: '2026-12-31T13:00:00.000Z',
    endsAt: '2026-12-31T15:00:00.000Z',
    baseAmountWon: 100000,
    discountPercent: 0,
    amountWon: 100000,
    paymentMethod: null,
    respondByAt: null,
    payByAt: null,
    overlapNotifiedAt: null,
    createdAt: '2026-12-30T09:00:00.000Z',
  },
];

describe('RentalBookingsAdminPage', () => {
  afterEach(() => {
    cleanup();
    searchParamsState.q = '';
    bookingsState.items = [];
    mutateSpy.mockReset();
  });

  it('초기 ?q= 쿼리로 예약 번호를 바로 걸러 보여 주고, 행 클릭 시 우측 슬라이드 드로어에서 대신 승인할 수 있다', () => {
    searchParamsState.q = 'TM-1012';
    bookingsState.items = sampleBookings;

    render(<RentalBookingsAdminPage />);

    const table = screen.getByRole('table');
    expect(within(table).getByText('TM-1012')).toBeInTheDocument();
    expect(within(table).queryByText('TM-1015')).not.toBeInTheDocument();
    expect(within(table).getByText('구장 확인 중')).toHaveClass('text-[var(--orange700)]');

    fireEvent.click(within(table).getByRole('button', { name: 'TM-1012 예약 상세 열기' }));

    const drawer = screen.getByRole('dialog', { name: '대관 예약 TM-1012' });
    expect(drawer).toBeInTheDocument();
    expect(within(drawer).getByText('108,000원 (정가 120,000원 · 10% 할인)')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: '구장 정보 보기' })).toHaveAttribute('href', '/admin/venues/vn-1');

    fireEvent.click(within(drawer).getByRole('button', { name: '대신 승인' }));
    expect(mutateSpy).toHaveBeenCalledWith(
      { id: 'bk-1', body: { status: 'awaiting_payment' } },
      expect.any(Object),
    );
  });

  it('이미 마운트된 상태에서 ?q= 쿼리가 바뀌면 검색어가 동기화되고, 드로어 안 변경 실패 시 인라인 오류를 보여 준다', () => {
    searchParamsState.q = 'TM-1012';
    bookingsState.items = sampleBookings;
    mutateSpy.mockImplementation((_vars, opts: { onError?: (err: Error) => void }) => {
      opts.onError?.(new Error('이미 취소된 예약이에요.'));
    });

    const { rerender } = render(<RentalBookingsAdminPage />);
    expect(within(screen.getByRole('table')).getByText('TM-1012')).toBeInTheDocument();

    // ⌘K로 다른 예약(?q=TM-1015)을 선택했을 때 리마운트 없이 필터가 바뀐다
    searchParamsState.q = 'TM-1015';
    rerender(<RentalBookingsAdminPage />);
    const table = screen.getByRole('table');
    expect(within(table).getByText('TM-1015')).toBeInTheDocument();
    expect(within(table).queryByText('TM-1012')).not.toBeInTheDocument();

    // TM-1012로 돌아와 드로어에서 승인 실패 시 드로어 내부 role="alert" 노출
    searchParamsState.q = 'TM-1012';
    rerender(<RentalBookingsAdminPage />);
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: 'TM-1012 예약 상세 열기' }));
    const drawer = screen.getByRole('dialog', { name: '대관 예약 TM-1012' });
    fireEvent.click(within(drawer).getByRole('button', { name: '대신 승인' }));

    expect(within(drawer).getByRole('alert')).toHaveTextContent('이미 취소된 예약이에요.');
  });
});
