import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { v1Keys } from '@/lib/query-keys';
import type {
  RentalBooking,
  RentalBookingMode,
  RentalBookingStatus,
  RentalCourtInput,
  RentalOpenTime,
  RentalOwnerBooking,
  RentalOwnerVenue,
  RentalPublicVenue,
  RentalSlot,
  RentalSlotItem,
  RentalUserBooking,
  RentalVenue,
  RentalVenueInput,
  RentalVenueTeamMatch,
  RentalWeather,
  RentalWeek,
} from '@/types/rental';

const BASE = '/admin/rental';

export function useRentalVenues(options?: { enabled?: boolean }) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.adminRentalAll(), 'venues'],
    queryFn: () => v1Get<{ items: RentalVenue[] }>(`${BASE}/venues`),
    enabled: options?.enabled ?? true,
  });
}

export function useRentalVenue(id: string | null) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.adminRentalAll(), 'venue', id], queryFn: () => v1Get<{ venue: RentalVenue }>(`${BASE}/venues/${id}`), enabled: Boolean(id) });
}

export function useRentalSlots(courtId: string | null, date: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.adminRentalAll(), 'slots', courtId, date],
    queryFn: () => v1Get<{ slots: RentalSlot[]; slotMinutes: number }>(`${BASE}/slots`, { courtId, date }),
    enabled: Boolean(courtId),
  });
}

export function useRentalBookings(filter: { venueId?: string | null; status?: string }) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.adminRentalAll(), 'bookings', filter],
    queryFn: () => v1Get<{ items: RentalBooking[] }>(`${BASE}/bookings`, { venueId: filter.venueId ?? undefined, status: filter.status || undefined }),
  });
}

/** 쓰기는 성공하든 실패하든 대관 화면 전체를 다시 불러온다 — 겹침·상태 오류는 화면이 서버보다 낡았다는 뜻이다. */
function useWrite<V, R>(run: (api: ReturnType<typeof useV1DataSource>, vars: V) => Promise<R>) {
  const source = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: V) => run(source, vars),
    onSettled: () => queryClient.invalidateQueries({ queryKey: v1Keys.adminRentalAll() }),
  });
}

/** 장소를 고른 좌표 가까이의 지하철역·주차장 한 줄. 못 찾으면 둘 다 null. */
export function useAdminNearby() {
  const { v1Get } = useV1DataSource();
  return (latitude: number, longitude: number) => v1Get<{ station: string | null; parking: string | null }>(`${BASE}/nearby`, { lat: latitude, lng: longitude });
}
export const useVenueAdAction = () => useWrite((s, v: { id: string; action: 'approve' | 'reject' | 'stop'; days?: number }) => s.v1Post<{ venue: RentalVenue }>(`${BASE}/venues/${v.id}/ad`, { action: v.action, ...(v.days ? { days: v.days } : {}) }));
export const useCreateVenue = () => useWrite((s, body: RentalVenueInput) => s.v1Post<{ venue: RentalVenue }>(`${BASE}/venues`, body));
export const useUpdateVenue = () => useWrite((s, v: { id: string; body: RentalVenueInput }) => s.v1Patch<{ venue: RentalVenue }>(`${BASE}/venues/${v.id}`, v.body));
export const useDeleteVenue = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/venues/${id}`));
export const useCreateCourt = () => useWrite((s, v: { venueId: string; body: RentalCourtInput }) => s.v1Post(`${BASE}/venues/${v.venueId}/courts`, v.body));
export const useUpdateCourt = () => useWrite((s, v: { id: string; body: Partial<RentalCourtInput> }) => s.v1Patch(`${BASE}/courts/${v.id}`, v.body));
export const useDeleteCourt = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/courts/${id}`));
export type RentalOpenTimeInput = Pick<
  RentalOpenTime,
  'kind' | 'weekday' | 'date' | 'startMinute' | 'endMinute' | 'priceWon' | 'validFrom' | 'validUntil'
>;
export type RentalOpenTimeCreateInput = Pick<RentalOpenTimeInput, 'kind' | 'startMinute' | 'endMinute'> &
  Partial<Omit<RentalOpenTimeInput, 'kind' | 'startMinute' | 'endMinute'>>;

export const useCreateOpenTime = () =>
  useWrite((s, v: { courtId: string; body: RentalOpenTimeCreateInput }) =>
    s.v1Post<{ openTime: RentalOpenTime }>(`${BASE}/courts/${v.courtId}/open-times`, v.body),
  );
export const useUpdateOpenTime = () =>
  useWrite((s, v: { id: string; body: Partial<RentalOpenTimeInput> }) =>
    s.v1Patch<{ openTime: RentalOpenTime }>(`${BASE}/open-times/${v.id}`, v.body),
  );
export const useDeleteOpenTime = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/open-times/${id}`));
export const useUpdateBooking = () => useWrite((s, v: { id: string; body: { status?: RentalBookingStatus; paymentMethod?: string; overlapNotified?: boolean } }) => s.v1Patch<{ booking: RentalBooking }>(`${BASE}/bookings/${v.id}`, v.body));
export const useDeleteBooking = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/bookings/${id}`));
export const useCreatePhoneBooking = () => useWrite((s, body: { courtId: string; startsAt: string; guestName: string; guestPhone?: string; memo?: string; repeatWeeks?: number }) => s.v1Post<{ bookings: RentalBooking[] }>(`${BASE}/phone-bookings`, body));
export const useCancelSeries = () => useWrite((s, id: string) => s.v1Post<{ cancelled: number }>(`${BASE}/bookings/${id}/cancel-series`, {}));

// ── 이용자 ─────────────────────────────────────────────────────────────────

const PUBLIC = '/rental';
const OWNER = '/rental/owner';
/** 구장 확인·결제 기한이 걸린 화면은 이 간격으로 다시 읽는다. */
const LIVE_REFETCH_MS = 10_000;

/** 대관을 연 환경인지. 열지 않은 환경(운영)이나 옛 서버는 false 다. */
export function useRentalStatus() {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'status'], queryFn: () => v1Get<{ enabled: boolean }>(`${PUBLIC}/status`), retry: false, staleTime: 5 * 60_000 });
}

export function useRentalFreeSlots(date: string, enabled = true) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'free', date], queryFn: () => v1Get<{ items: RentalSlotItem[] }>(`${PUBLIC}/slots`, { date }), enabled });
}

export function useRentalPublicVenue(id: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'venue', id], queryFn: () => v1Get<{ venue: RentalPublicVenue }>(`${PUBLIC}/venues/${id}`) });
}

export function useRentalVenueSlots(id: string, date: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.rentalAll(), 'venue-slots', id, date],
    queryFn: () => v1Get<{ courts: { courtId: string; slots: RentalSlot[] }[] }>(`${PUBLIC}/venues/${id}/slots`, { date }),
  });
}

/** 그날의 구장 날씨. `indoor` 면 실내 구장이고, 위치·예보가 없으면 weather 가 null 이다. 못 읽어도 화면은 이 줄만 뺀다. */
export function useRentalVenueWeather(id: string, date: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.rentalAll(), 'weather', id, date],
    queryFn: () => v1Get<{ indoor: boolean; weather: RentalWeather | null }>(`${PUBLIC}/venues/${id}/weather`, { date }),
    retry: false,
    staleTime: 10 * 60_000,
  });
}

export function useRentalVenueTeamMatches(id: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'team-matches', id], queryFn: () => v1Get<{ items: RentalVenueTeamMatch[] }>(`${PUBLIC}/venues/${id}/team-matches`), retry: false });
}

/** 내가 속한 팀마다 홈구장. */
export function useMyHomeVenues(enabled = true) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'home-venues'], queryFn: () => v1Get<{ items: { teamId: string; homeVenueId: string | null }[] }>(`${PUBLIC}/my-home-venues`), enabled, retry: false });
}

export function useMyRentalBookings(enabled = true) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'mine'], queryFn: () => v1Get<{ items: RentalUserBooking[] }>(`${PUBLIC}/bookings`), enabled });
}

export function useMyRentalBooking(id: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.rentalAll(), 'mine', id],
    queryFn: () => v1Get<{ booking: RentalUserBooking }>(`${PUBLIC}/bookings/${id}`),
    refetchInterval: (query) => (['waiting', 'requested', 'awaiting_payment'].includes(query.state.data?.booking.status ?? '') ? LIVE_REFETCH_MS : false),
  });
}

/** 쓰기는 성공하든 실패하든 대관 화면을 다시 읽는다 — 실패는 화면이 서버보다 낡았다는 뜻이다. */
function useRentalWrite<V, R>(run: (api: ReturnType<typeof useV1DataSource>, vars: V) => Promise<R>) {
  const source = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: V) => run(source, vars),
    onSettled: () => queryClient.invalidateQueries({ queryKey: v1Keys.rentalAll() }),
  });
}

export const useRequestRental = () => useRentalWrite((s, body: { courtId: string; startsAt: string; teamId?: string; shareContactConsent: true }) => s.v1Post<{ booking: RentalUserBooking }>(`${PUBLIC}/bookings`, body));
export const usePayRental = () => useRentalWrite((s, id: string) => s.v1Post<{ booking: RentalUserBooking }>(`${PUBLIC}/bookings/${id}/pay`, {}));
export const useSetHomeVenue = () => useRentalWrite((s, v: { teamId: string; venueId: string | null }) => s.v1Put<{ teamId: string; homeVenueId: string | null }>(`${PUBLIC}/teams/${v.teamId}/home-venue`, { venueId: v.venueId }));
export const useReviewRental = () => useRentalWrite((s, v: { id: string; tags: string[] }) => s.v1Post<{ review: { tags: string[] } }>(`${PUBLIC}/bookings/${v.id}/review`, { tags: v.tags }));
export const useCancelRental = () => useRentalWrite((s, id: string) => s.v1Post<{ booking: RentalUserBooking }>(`${PUBLIC}/bookings/${id}/cancel`, {}));

// ── 구장주 ─────────────────────────────────────────────────────────────────

export function useOwnerVenues(enabled = true) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'owner', 'venues'], queryFn: () => v1Get<{ items: RentalOwnerVenue[] }>(`${OWNER}/venues`), enabled });
}

export function useOwnerBookings(venueId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.rentalAll(), 'owner', 'bookings', venueId],
    queryFn: () => v1Get<{ items: RentalOwnerBooking[]; weekdayRates: { date: string; weekday: number; percent: number }[] }>(`${OWNER}/venues/${venueId}/bookings`),
    refetchInterval: LIVE_REFETCH_MS * 3,
  });
}

export function useOwnerWeek(courtId: string, from: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.rentalAll(), 'owner', 'week', courtId, from], queryFn: () => v1Get<RentalWeek>(`${OWNER}/courts/${courtId}/week`, { from }) });
}

export const useOwnerAction = () => useRentalWrite((s, v: { id: string; action: 'approve' | 'reject' | 'overlap' | 'cancel' | 'cancel-series' }) => s.v1Post(`${OWNER}/bookings/${v.id}/${v.action}`, {}));
export const useOwnerPhoneBooking = () => useRentalWrite((s, body: { courtId: string; startsAt: string; guestName: string; guestPhone?: string; memo?: string; repeatWeeks?: number }) => s.v1Post(`${OWNER}/phone-bookings`, body));
export const useOwnerCourt = () => useRentalWrite((s, v: { id: string; body: { bookingMode?: RentalBookingMode; priceWon?: number; discountEnabled?: boolean } }) => s.v1Patch(`${OWNER}/courts/${v.id}`, v.body));
export const useOwnerDiscount = () => useRentalWrite((s, v: { venueId: string; body: { discount24hPercent: number; discount6hPercent: number; minPriceWon: number | null; discountExcludedHours: number[] } }) => s.v1Patch(`${OWNER}/venues/${v.venueId}/discount`, v.body));
export const useToggleSlot = () => useRentalWrite((s, v: { courtId: string; date: string; startMinute: number; repeat: 'weekly' | 'date' }) => s.v1Post(`${OWNER}/courts/${v.courtId}/toggle-slot`, { date: v.date, startMinute: v.startMinute, repeat: v.repeat }));
export const useOpenRange = () => useRentalWrite((s, v: { courtId: string; weekdays: number[]; startMinute: number; endMinute: number; priceWon: number; allCourts: boolean }) => {
  const { courtId, ...body } = v;
  return s.v1Post(`${OWNER}/courts/${courtId}/open-range`, body);
});
export const useRequestVenueAd = () => useRentalWrite((s, v: { venueId: string; days: number }) => s.v1Post<{ venue: RentalOwnerVenue }>(`${OWNER}/venues/${v.venueId}/ad`, { days: v.days }));
export const useStopVenueAd = () => useRentalWrite((s, venueId: string) => s.v1Delete<{ venue: RentalOwnerVenue }>(`${OWNER}/venues/${venueId}/ad`));
export const useRulePrice = () => useRentalWrite((s, body: { openTimeIds: string[]; priceWon: number | null }) => s.v1Patch(`${OWNER}/price-rules`, body));
export const useCopyPrices = () => useRentalWrite((s, courtId: string) => s.v1Post<{ copied: number }>(`${OWNER}/courts/${courtId}/copy-prices`, {}));
