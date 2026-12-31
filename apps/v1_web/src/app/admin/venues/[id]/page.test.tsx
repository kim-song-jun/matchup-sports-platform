import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RentalSlot, RentalVenue } from '@/types/rental';
import VenueDetailPage from './page';

const state = vi.hoisted(() => ({
  tab: '' as string,
  canWrite: true,
  venue: null as RentalVenue | null,
  isError: false,
  slots: [] as RentalSlot[],
  replaceSpy: vi.fn(),
  createCourt: vi.fn(),
  updateCourt: vi.fn(),
  deleteCourt: vi.fn(),
  createOpenTime: vi.fn(),
  updateOpenTime: vi.fn(),
  deleteOpenTime: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replaceSpy }),
  usePathname: () => '/admin/venues/vn-1',
  useSearchParams: () => new URLSearchParams(state.tab ? `tab=${state.tab}` : ''),
}));

vi.mock('@/hooks/use-admin-can-write', () => ({
  useAdminCanWrite: () => state.canWrite,
}));

vi.mock('../venue-form', () => ({
  VenueForm: ({ venue }: { venue?: RentalVenue }) => <div data-testid="venue-form-stub">{venue?.name}</div>,
}));

vi.mock('@/hooks/use-v1-rental', () => ({
  useRentalVenue: () => ({
    data: state.venue ? { venue: state.venue } : undefined,
    isLoading: false,
    isError: state.isError,
    refetch: vi.fn(),
  }),
  useCreateCourt: () => ({ mutateAsync: state.createCourt, isPending: false }),
  useUpdateCourt: () => ({ mutateAsync: state.updateCourt, isPending: false }),
  useDeleteCourt: () => ({ mutateAsync: state.deleteCourt, isPending: false }),
  useCreateOpenTime: () => ({ mutateAsync: state.createOpenTime, isPending: false }),
  useUpdateOpenTime: () => ({ mutateAsync: state.updateOpenTime, isPending: false }),
  useDeleteOpenTime: () => ({ mutateAsync: state.deleteOpenTime, isPending: false }),
  useRentalSlots: () => ({
    data: { slots: state.slots, slotMinutes: 120 },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

const sampleVenue: RentalVenue = {
  id: 'vn-1',
  name: '강남 풋살파크',
  phone: '02-1234-5678',
  address: '서울 강남구 테헤란로 1',
  latitude: null,
  longitude: null,
  placeProvider: null,
  placeProviderId: null,
  photoUrls: [],
  parkingSpaces: 20,
  parkingFee: '2시간 무료',
  parkingNote: null,
  amenities: ['화장실', '조명'],
  usageRules: [],
  infoCheckedOn: null,
  discount24hPercent: 10,
  discount6hPercent: 20,
  minPriceWon: 80_000,
  discountExcludedHours: [],
  status: 'published',
  owner: { id: 'owner-1', email: 'owner@test.kr', name: '김구장' },
  createdAt: '2026-12-01T00:00:00.000Z',
  courts: [
    {
      id: 'ct-1',
      venueId: 'vn-1',
      name: 'A코트',
      sizeLabel: '40×20m',
      format: '5vs5',
      indoor: false,
      floor: 'artificial_turf',
      slotMinutes: 120,
      priceWon: 100_000,
      bookingMode: 'approval',
      discountEnabled: true,
      openTimes: [
        {
          id: 'ot-1',
          courtId: 'ct-1',
          kind: 'weekly',
          weekday: 1,
          date: null,
          startMinute: 1080,
          endMinute: 1320,
          validFrom: null,
          validUntil: null,
          priceWon: null,
        },
        {
          id: 'ot-2',
          courtId: 'ct-1',
          kind: 'weekly',
          weekday: 3,
          date: null,
          startMinute: 1080,
          endMinute: 1320,
          validFrom: null,
          validUntil: null,
          priceWon: null,
        },
      ],
    },
  ],
};

const sampleSlots: RentalSlot[] = [
  {
    startsAt: '2026-12-31T09:00:00.000Z',
    endsAt: '2026-12-31T11:00:00.000Z',
    state: 'free',
    baseAmountWon: 100_000,
    discountPercent: 10,
    amountWon: 90_000,
  },
];

describe('VenueDetailPage', () => {
  afterEach(() => {
    cleanup();
    state.tab = '';
    state.canWrite = true;
    state.venue = null;
    state.isError = false;
    state.slots = [];
    state.replaceSpy.mockReset();
    state.createCourt.mockReset();
    state.updateCourt.mockReset();
    state.deleteCourt.mockReset();
    state.createOpenTime.mockReset();
    state.updateOpenTime.mockReset();
    state.deleteOpenTime.mockReset();
  });

  it('기본 진입은 구장 정보 탭이며 탭 전환 시 ?tab= 쿼리를 동기화한다', async () => {
    state.venue = sampleVenue;

    render(<VenueDetailPage params={Promise.resolve({ id: 'vn-1' })} />);

    expect(await screen.findByTestId('venue-form-stub')).toHaveTextContent('강남 풋살파크');
    expect(screen.getByRole('link', { name: '이 구장 예약 보기' })).toHaveAttribute(
      'href',
      '/admin/venues/bookings?q=%EA%B0%95%EB%82%A8%20%ED%92%8B%EC%82%B4%ED%8C%8C%ED%81%AC',
    );

    fireEvent.click(screen.getByRole('tab', { name: /코트 관리/ }));
    expect(state.replaceSpy).toHaveBeenCalledWith('/admin/venues/vn-1?tab=courts', { scroll: false });

    fireEvent.click(screen.getByRole('tab', { name: /영업시간·가격/ }));
    expect(state.replaceSpy).toHaveBeenCalledWith('/admin/venues/vn-1?tab=times', { scroll: false });
  });

  it('?tab=courts 딥링크에서 코트 추가·수정·삭제를 DTO 계약대로 수행한다', async () => {
    state.tab = 'courts';
    state.venue = sampleVenue;
    state.createCourt.mockResolvedValue({ court: { id: 'ct-2' } });
    state.updateCourt.mockResolvedValue({ court: { id: 'ct-1' } });
    state.deleteCourt.mockResolvedValue({ deleted: true });

    render(<VenueDetailPage params={Promise.resolve({ id: 'vn-1' })} />);

    expect(await screen.findByText('A코트')).toBeInTheDocument();

    // 코트 추가
    fireEvent.click(screen.getByRole('button', { name: '코트 추가' }));
    const createRegion = screen.getByLabelText('새 코트 추가');
    fireEvent.change(within(createRegion).getByLabelText('크기'), { target: { value: '38×18m' } });
    fireEvent.click(within(createRegion).getByRole('button', { name: '코트 등록' }));

    await waitFor(() => {
      expect(state.createCourt).toHaveBeenCalledWith({
        venueId: 'vn-1',
        body: {
          name: 'B코트',
          sizeLabel: '38×18m',
          format: '5vs5',
          indoor: false,
          floor: 'artificial_turf',
          slotMinutes: 120,
          priceWon: 100_000,
          bookingMode: 'approval',
          discountEnabled: true,
        },
      });
    });

    // 코트 수정
    fireEvent.click(screen.getByRole('button', { name: '수정' }));
    const editRegion = screen.getByLabelText('A코트 수정');
    fireEvent.change(within(editRegion).getByLabelText('기본 1회 대관료(원)'), { target: { value: '120000' } });
    fireEvent.click(within(editRegion).getByRole('button', { name: '코트 저장' }));

    await waitFor(() => {
      expect(state.updateCourt).toHaveBeenCalledWith({
        id: 'ct-1',
        body: expect.objectContaining({ name: 'A코트', priceWon: 120_000 }),
      });
    });

    // 코트 삭제 (ConfirmModal 확인)
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    const dialog = await screen.findByRole('dialog', { name: '코트를 지울까요?' });
    fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));

    await waitFor(() => {
      expect(state.deleteCourt).toHaveBeenCalledWith('ct-1');
    });
  });

  it('?tab=times 딥링크에서 요일 요약·가격 수정·특정 날짜 추가·슬롯 미리보기를 동작시킨다', async () => {
    state.tab = 'times';
    state.venue = sampleVenue;
    state.slots = sampleSlots;
    state.createOpenTime.mockResolvedValue({ openTime: { id: 'ot-3' } });
    state.updateOpenTime.mockResolvedValue({ openTime: { id: 'ot-1' } });
    state.deleteOpenTime.mockResolvedValue({ deleted: true });

    render(<VenueDetailPage params={Promise.resolve({ id: 'vn-1' })} />);

    // groupPriceRules 요약: 월·수 18:00~22:00 · 100,000원
    expect(await screen.findByText('월·수 18:00~22:00')).toBeInTheDocument();
    // 우측 슬롯 미리보기 (할인 적용)
    expect(screen.getByText('90,000원')).toBeInTheDocument();
    expect(screen.getByText('정가 100,000원 · 10% 할인')).toBeInTheDocument();

    // 인라인 가격 수정
    const editButtons = screen.getAllByRole('button', { name: '수정' });
    fireEvent.click(editButtons[0]);
    const editBox = screen.getByLabelText('매주 월요일 규칙 수정');
    fireEvent.change(within(editBox).getByLabelText('이 시간대 가격(원)'), { target: { value: '130000' } });
    fireEvent.click(within(editBox).getByRole('button', { name: '규칙 저장' }));

    await waitFor(() => {
      expect(state.updateOpenTime).toHaveBeenCalledWith({
        id: 'ot-1',
        body: {
          startMinute: 1080,
          endMinute: 1320,
          priceWon: 130_000,
          validFrom: null,
          validUntil: null,
        },
      });
    });

    // 특정 날짜 추가: weekday·validFrom·validUntil 미포함 검증
    const addBox = screen.getByLabelText('영업시간 추가');
    fireEvent.click(within(addBox).getByRole('button', { name: '특정 날짜' }));
    fireEvent.change(within(addBox).getByLabelText('날짜'), { target: { value: '2027-01-10' } });
    fireEvent.change(within(addBox).getByLabelText('이 시간대 가격(원)'), { target: { value: '150000' } });
    fireEvent.click(within(addBox).getByRole('button', { name: '특정 날짜 추가' }));

    await waitFor(() => {
      expect(state.createOpenTime).toHaveBeenCalledWith({
        courtId: 'ct-1',
        body: {
          kind: 'date',
          date: '2027-01-10',
          startMinute: 1080,
          endMinute: 1320,
          priceWon: 150_000,
        },
      });
    });

    // 삭제 확인
    const deleteButtons = screen.getAllByRole('button', { name: '삭제' });
    fireEvent.click(deleteButtons[0]);
    const dialog = await screen.findByRole('dialog', { name: '여는 시간을 지울까요?' });
    fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));

    await waitFor(() => {
      expect(state.deleteOpenTime).toHaveBeenCalledWith('ot-1');
    });
  });

  it('읽기 전용 권한(!canWrite)에서는 코트·영업시간 쓰기 컨트롤을 숨긴다', async () => {
    state.canWrite = false;
    state.tab = 'courts';
    state.venue = sampleVenue;

    const { unmount } = render(<VenueDetailPage params={Promise.resolve({ id: 'vn-1' })} />);
    expect(await screen.findByText('A코트')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '코트 추가' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '삭제' })).not.toBeInTheDocument();
    unmount();

    state.tab = 'times';
    state.slots = sampleSlots;
    render(<VenueDetailPage params={Promise.resolve({ id: 'vn-1' })} />);
    expect(await screen.findByText('월·수 18:00~22:00')).toBeInTheDocument();
    expect(screen.queryByLabelText('영업시간 추가')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '삭제' })).not.toBeInTheDocument();
  });
});
