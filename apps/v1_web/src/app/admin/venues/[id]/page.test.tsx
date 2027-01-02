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
  createOpenTimesBatch: vi.fn(),
  updateOpenTime: vi.fn(),
  deleteOpenTime: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'vn-1' }),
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
  useCreateOpenTimesBatch: () => ({ mutateAsync: state.createOpenTimesBatch, isPending: false }),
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
  nearbyStation: null,
  nearbyParking: null,
  ad: { state: 'none', requestedDays: null, startsAt: null, endsAt: null },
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
    {
      id: 'ct-2',
      venueId: 'vn-1',
      name: 'B코트',
      sizeLabel: '38×18m',
      format: '6vs6',
      indoor: true,
      floor: 'urethane',
      slotMinutes: 120,
      priceWon: 120_000,
      bookingMode: 'instant',
      discountEnabled: false,
      openTimes: [],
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
    state.createOpenTimesBatch.mockReset();
    state.updateOpenTime.mockReset();
    state.deleteOpenTime.mockReset();
  });

  it('기본 진입은 구장 정보 탭이며 탭 전환 시 ?tab= 쿼리를 동기화한다', async () => {
    state.venue = sampleVenue;

    render(<VenueDetailPage />);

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

  it('?tab=courts 딥링크에서 코트 추가·수정·삭제·영업시간 이동과 검증 오류를 처리한다', async () => {
    state.tab = 'courts';
    state.venue = sampleVenue;
    state.createCourt.mockResolvedValue({ court: { id: 'ct-3' } });
    state.updateCourt.mockResolvedValue({ court: { id: 'ct-1' } });
    state.deleteCourt.mockResolvedValue({ deleted: true });

    render(<VenueDetailPage />);

    expect(await screen.findByText('A코트')).toBeInTheDocument();

    // 코트 행에서 영업시간 버튼 클릭 시 ?tab=times 로 이동
    const timesButtons = screen.getAllByRole('button', { name: '영업시간' });
    fireEvent.click(timesButtons[1]);
    expect(state.replaceSpy).toHaveBeenCalledWith('/admin/venues/vn-1?tab=times', { scroll: false });

    // 코트 추가 검증(크기 누락) → 정상 등록
    fireEvent.click(screen.getByRole('button', { name: '코트 추가' }));
    const createRegion = screen.getByRole('region', { name: '새 코트 추가' });
    fireEvent.click(within(createRegion).getByRole('button', { name: '코트 등록' }));
    expect(within(createRegion).getByRole('alert')).toHaveTextContent('코트 크기를 입력해 주세요.');
    expect(state.createCourt).not.toHaveBeenCalled();

    fireEvent.change(within(createRegion).getByLabelText('크기'), { target: { value: '36×18m' } });
    fireEvent.click(within(createRegion).getByRole('button', { name: '코트 등록' }));

    await waitFor(() => {
      expect(state.createCourt).toHaveBeenCalledWith({
        venueId: 'vn-1',
        body: {
          name: 'C코트',
          sizeLabel: '36×18m',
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
    fireEvent.click(screen.getAllByRole('button', { name: '수정' })[0]);
    const editRegion = screen.getByRole('region', { name: 'A코트 수정' });
    fireEvent.change(within(editRegion).getByLabelText('기본 1회 대관료(원)'), { target: { value: '120000' } });
    fireEvent.click(within(editRegion).getByRole('button', { name: '코트 저장' }));

    await waitFor(() => {
      expect(state.updateCourt).toHaveBeenCalledWith({
        id: 'ct-1',
        body: expect.objectContaining({ name: 'A코트', priceWon: 120_000 }),
      });
    });

    // 코트 삭제 (ConfirmModal 확인)
    fireEvent.click(screen.getAllByRole('button', { name: '삭제' })[0]);
    const dialog = await screen.findByRole('dialog', { name: '코트를 지울까요?' });
    fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));

    await waitFor(() => {
      expect(state.deleteCourt).toHaveBeenCalledWith('ct-1');
    });
  });

  it('?tab=times 딥링크에서 요일 요약·가격 수정·특정 날짜 추가·다중 요일 원자적 배치 추가·슬롯 미리보기를 동작시킨다', async () => {
    state.tab = 'times';
    state.venue = sampleVenue;
    state.slots = sampleSlots;
    state.createOpenTime.mockResolvedValue({ openTime: { id: 'ot-3' } });
    state.createOpenTimesBatch.mockResolvedValue({ openTimes: [{ id: 'ot-sat' }, { id: 'ot-sun' }] });
    state.updateOpenTime.mockResolvedValue({ openTime: { id: 'ot-1' } });
    state.deleteOpenTime.mockResolvedValue({ deleted: true });

    render(<VenueDetailPage />);

    // groupPriceRules 요약 & 우측 슬롯 미리보기
    expect(await screen.findByText('월·수 18:00~22:00')).toBeInTheDocument();
    expect(screen.getByText('90,000원')).toBeInTheDocument();
    expect(screen.getByText('정가 100,000원 · 10% 할인')).toBeInTheDocument();

    // 인라인 가격 수정
    fireEvent.click(screen.getAllByRole('button', { name: '수정' })[0]);
    const editBox = screen.getByRole('region', { name: '매주 월요일 규칙 수정' });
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

    // 다중 요일(주말: 토·일) 추가: 단건 순차 호출 대신 원자적 배치 엔드포인트 1회 호출
    const addBox = screen.getByRole('region', { name: '영업시간 추가' });
    // 기본 평일 해제 후 주말 선택
    fireEvent.click(within(addBox).getByRole('button', { name: '평일' }));
    fireEvent.click(within(addBox).getByRole('button', { name: '주말' }));
    state.createOpenTimesBatch.mockRejectedValueOnce(new Error('일요일 충돌'));
    fireEvent.click(within(addBox).getByRole('button', { name: '매주 영업시간 추가' }));

    await waitFor(() => {
      expect(within(addBox).getByRole('alert')).toHaveTextContent('일요일 충돌');
    });
    expect(state.createOpenTimesBatch).toHaveBeenCalledTimes(1);
    expect(state.createOpenTimesBatch).toHaveBeenCalledWith({
      courtId: 'ct-1',
      items: [
        {
          kind: 'weekly',
          weekday: 6,
          startMinute: 1080,
          endMinute: 1320,
          priceWon: null,
          validFrom: null,
          validUntil: null,
        },
        {
          kind: 'weekly',
          weekday: 0,
          startMinute: 1080,
          endMinute: 1320,
          priceWon: null,
          validFrom: null,
          validUntil: null,
        },
      ],
    });
    expect(state.createOpenTime).not.toHaveBeenCalled();
    // 원자적 롤백이므로 재시도 시 토·일 선택이 모두 유지된다
    expect(within(addBox).getByRole('button', { name: '토' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(addBox).getByRole('button', { name: '일' })).toHaveAttribute('aria-pressed', 'true');

    // 재시도 성공
    fireEvent.click(within(addBox).getByRole('button', { name: '매주 영업시간 추가' }));
    await waitFor(() => {
      expect(state.createOpenTimesBatch).toHaveBeenCalledTimes(2);
    });

    // 특정 날짜 추가: weekday·validFrom·validUntil 미포함 검증
    state.createOpenTime.mockReset();
    state.createOpenTime.mockResolvedValue({ openTime: { id: 'ot-date' } });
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

    // 코트 전환
    const courtSelector = screen.getByRole('group', { name: '코트 선택' });
    fireEvent.click(within(courtSelector).getByRole('button', { name: /B코트/ }));
    expect(screen.getByText('B코트 영업시간·가격')).toBeInTheDocument();
    expect(screen.getByText('등록된 영업시간이 없어요')).toBeInTheDocument();
  });

  it('읽기 전용 권한(!canWrite)에서는 코트·영업시간 쓰기 컨트롤을 숨긴다', async () => {
    state.canWrite = false;
    state.tab = 'courts';
    state.venue = sampleVenue;

    const { unmount } = render(<VenueDetailPage />);
    expect(await screen.findByText('A코트')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '코트 추가' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '삭제' })).not.toBeInTheDocument();
    unmount();

    state.tab = 'times';
    state.slots = sampleSlots;
    render(<VenueDetailPage />);
    expect(await screen.findByText('월·수 18:00~22:00')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '영업시간 추가' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '삭제' })).not.toBeInTheDocument();
  });
});
