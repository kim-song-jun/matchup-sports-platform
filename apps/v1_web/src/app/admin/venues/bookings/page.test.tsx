import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RentalBookingsAdminPage from './page';
import type { RentalBooking } from '@/types/rental';

const searchParamsState = vi.hoisted(() => ({ q: '' }));
const listBookingsSpy = vi.hoisted(() => vi.fn());
const mutateSpy = vi.hoisted(() => vi.fn());
const cancelSeriesSpy = vi.hoisted(() => vi.fn());
const deleteBookingSpy = vi.hoisted(() => vi.fn());
const createPhoneSpy = vi.hoisted(() => vi.fn());
const bookingsState = vi.hoisted(() => ({
  items: [] as RentalBooking[],
  pageInfo: { nextCursor: null as string | null, hasNext: false },
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(searchParamsState.q ? `q=${encodeURIComponent(searchParamsState.q)}` : ''),
}));

vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => true,
}));

vi.mock('@/hooks/use-v1-rental', () => ({
  useRentalBookings: (filter: unknown) => {
    listBookingsSpy(filter);
    return {
      data: { items: bookingsState.items, pageInfo: bookingsState.pageInfo },
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    };
  },
  useRentalVenues: () => ({
    data: {
      items: [{ id: 'vn-1', name: '강남 풋살파크', status: 'published' }],
    },
  }),
  useRentalVenue: () => ({
    data: {
      venue: {
        id: 'vn-1',
        name: '강남 풋살파크',
        courts: [{ id: 'ct-1', name: 'A코트', slotMinutes: 120 }],
      },
    },
  }),
  useUpdateBooking: () => ({
    mutate: mutateSpy,
    isPending: false,
  }),
  useCancelSeries: () => ({
    mutate: cancelSeriesSpy,
    isPending: false,
  }),
  useDeleteBooking: () => ({
    mutate: deleteBookingSpy,
    isPending: false,
  }),
  useCreatePhoneBooking: () => ({
    mutate: createPhoneSpy,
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
    bookingsState.pageInfo = { nextCursor: null, hasNext: false };
    listBookingsSpy.mockReset();
    mutateSpy.mockReset();
    cancelSeriesSpy.mockReset();
    deleteBookingSpy.mockReset();
    createPhoneSpy.mockReset();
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

  it('전화 예약 넣기 모달에서 매주 반복 예약을 등록하고, 반복 취소 및 종료 예약 삭제를 실행할 수 있다', () => {
    createPhoneSpy.mockImplementation((_vars, opts: { onSuccess?: () => void }) => {
      opts.onSuccess?.();
    });
    cancelSeriesSpy.mockImplementation((_id, opts: { onSuccess?: () => void }) => {
      opts.onSuccess?.();
    });
    deleteBookingSpy.mockImplementation((_id, opts: { onSuccess?: () => void }) => {
      opts.onSuccess?.();
    });
    bookingsState.items = [
      { ...sampleBookings[1], seriesId: 'ser-1' },
      { ...sampleBookings[0], id: 'bk-3', bookingNo: 'TM-1099', status: 'cancelled' },
    ];

    render(<RentalBookingsAdminPage />);

    // 1. 전화 예약 넣기 모달
    fireEvent.click(screen.getByRole('button', { name: '전화 예약 넣기' }));
    const dialog = screen.getByRole('dialog', { name: '전화 예약 넣기' });
    fireEvent.change(within(dialog).getByLabelText('예약자 이름 *'), { target: { value: '이철수' } });
    fireEvent.change(within(dialog).getByLabelText('반복'), { target: { value: '4' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '전화 예약 등록' }));
    expect(createPhoneSpy).toHaveBeenCalledWith(
      expect.objectContaining({ courtId: 'ct-1', guestName: '이철수', repeatWeeks: 4 }),
      expect.any(Object),
    );

    // 2. 반복 예약 취소
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: 'TM-1015 예약 상세 열기' }));
    const seriesDrawer = screen.getByRole('dialog', { name: '대관 예약 TM-1015' });
    fireEvent.click(within(seriesDrawer).getByRole('button', { name: '이 날부터 모두 취소' }));
    fireEvent.click(screen.getByRole('button', { name: '모두 취소' }));
    expect(cancelSeriesSpy).toHaveBeenCalledWith('bk-2', expect.any(Object));

    // 3. 취소된 예약 지우기
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: 'TM-1099 예약 상세 열기' }));
    const deleteDrawer = screen.getByRole('dialog', { name: '대관 예약 TM-1099' });
    fireEvent.click(within(deleteDrawer).getByRole('button', { name: '예약 지우기' }));
    fireEvent.click(screen.getByRole('button', { name: '지우기' }));
    expect(deleteBookingSpy).toHaveBeenCalledWith('bk-3', expect.any(Object));
  });

  it('서버 cursor 페이지네이션으로 다음/이전 페이지를 이동하고 상태 변경 시 커서를 초기화한다', () => {
    bookingsState.items = sampleBookings;
    bookingsState.pageInfo = { nextCursor: 'cursor-page-2', hasNext: true };

    render(<RentalBookingsAdminPage />);

    expect(listBookingsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: '', cursor: undefined, limit: 50 }),
    );

    const prevBtn = screen.getByRole('button', { name: '이전 페이지' });
    const nextBtn = screen.getByRole('button', { name: '다음 페이지' });
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).not.toBeDisabled();

    fireEvent.click(nextBtn);
    expect(listBookingsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'cursor-page-2', limit: 50 }),
    );
    expect(prevBtn).not.toBeDisabled();

    // 상태 필터를 바꾸면 첫 페이지로 돌아간다
    const statusGroup = screen.getByRole('group', { name: '대관 예약 상태 필터' });
    fireEvent.click(within(statusGroup).getByRole('button', { name: '확정' }));
    expect(listBookingsSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'confirmed', cursor: undefined, limit: 50 }),
    );
  });
});
