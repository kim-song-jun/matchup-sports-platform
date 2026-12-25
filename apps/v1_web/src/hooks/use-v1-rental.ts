import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { v1Keys } from '@/lib/query-keys';
import type { RentalBooking, RentalBookingStatus, RentalCourtInput, RentalOpenTime, RentalSlot, RentalVenue, RentalVenueInput } from '@/types/rental';

const BASE = '/admin/rental';

export function useRentalVenues() {
  const { v1Get } = useV1DataSource();
  return useQuery({ queryKey: [...v1Keys.adminRentalAll(), 'venues'], queryFn: () => v1Get<{ items: RentalVenue[] }>(`${BASE}/venues`) });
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

export const useCreateVenue = () => useWrite((s, body: RentalVenueInput) => s.v1Post<{ venue: RentalVenue }>(`${BASE}/venues`, body));
export const useUpdateVenue = () => useWrite((s, v: { id: string; body: RentalVenueInput }) => s.v1Patch<{ venue: RentalVenue }>(`${BASE}/venues/${v.id}`, v.body));
export const useDeleteVenue = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/venues/${id}`));
export const useCreateCourt = () => useWrite((s, v: { venueId: string; body: RentalCourtInput }) => s.v1Post(`${BASE}/venues/${v.venueId}/courts`, v.body));
export const useUpdateCourt = () => useWrite((s, v: { id: string; body: Partial<RentalCourtInput> }) => s.v1Patch(`${BASE}/courts/${v.id}`, v.body));
export const useDeleteCourt = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/courts/${id}`));
export const useCreateOpenTime = () => useWrite((s, v: { courtId: string; body: Partial<RentalOpenTime> }) => s.v1Post(`${BASE}/courts/${v.courtId}/open-times`, v.body));
export const useDeleteOpenTime = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/open-times/${id}`));
export const useCreateBooking = () => useWrite((s, body: { courtId: string; bookerUserId: string; startsAt: string; teamId?: string; paymentMethod?: string }) => s.v1Post<{ booking: RentalBooking }>(`${BASE}/bookings`, body));
export const useUpdateBooking = () => useWrite((s, v: { id: string; body: { status?: RentalBookingStatus; paymentMethod?: string; overlapNotified?: boolean } }) => s.v1Patch<{ booking: RentalBooking }>(`${BASE}/bookings/${v.id}`, v.body));
export const useDeleteBooking = () => useWrite((s, id: string) => s.v1Delete(`${BASE}/bookings/${id}`));
export const useCreatePhoneBooking = () => useWrite((s, body: { courtId: string; startsAt: string; guestName: string; guestPhone?: string; memo?: string; repeatWeeks?: number }) => s.v1Post<{ bookings: RentalBooking[] }>(`${BASE}/phone-bookings`, body));
export const useCancelSeries = () => useWrite((s, id: string) => s.v1Post<{ cancelled: number }>(`${BASE}/bookings/${id}/cancel-series`, {}));
