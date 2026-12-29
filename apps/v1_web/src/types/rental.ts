export type RentalVenueStatus = 'draft' | 'published';
export type RentalBookingMode = 'instant' | 'approval';
export type RentalBookingStatus = 'waiting' | 'requested' | 'awaiting_payment' | 'confirmed' | 'rejected' | 'expired' | 'cancelled';

export interface RentalOpenTime {
  id: string;
  courtId: string;
  kind: 'weekly' | 'date';
  weekday: number | null;
  date: string | null;
  startMinute: number;
  endMinute: number;
  validFrom: string | null;
  validUntil: string | null;
  /** 이 시간대의 대관료. null 이면 코트의 기본 대관료. */
  priceWon: number | null;
}

export interface RentalCourtInput {
  name: string;
  sizeLabel: string;
  format: '5vs5' | '6vs6';
  indoor: boolean;
  floor: 'artificial_turf' | 'urethane';
  slotMinutes: number;
  priceWon: number;
  bookingMode: RentalBookingMode;
  discountEnabled: boolean;
}

export interface RentalCourt extends RentalCourtInput {
  id: string;
  venueId: string;
  openTimes: RentalOpenTime[];
}

export interface RentalVenue {
  id: string;
  name: string;
  phone: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  placeProvider: string | null;
  placeProviderId: string | null;
  photoUrls: string[];
  parkingSpaces: number | null;
  parkingFee: string | null;
  parkingNote: string | null;
  amenities: string[];
  usageRules: string[];
  infoCheckedOn: string | null;
  discount24hPercent: number;
  discount6hPercent: number;
  minPriceWon: number | null;
  discountExcludedHours: number[];
  status: RentalVenueStatus;
  owner: { id: string; email: string | null; name: string | null } | null;
  courts: RentalCourt[];
  createdAt: string;
}

/** 저장할 때 보내는 값. PATCH 는 바뀐 칸만, POST 는 courts 를 함께 보낼 수 있다. */
export interface RentalVenueInput {
  name?: string;
  phone?: string | null;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  placeProvider?: 'kakao' | null;
  placeProviderId?: string | null;
  photoUrls?: string[];
  parkingSpaces?: number | null;
  parkingFee?: string | null;
  parkingNote?: string | null;
  amenities?: string[];
  usageRules?: string[];
  discount24hPercent?: number;
  discount6hPercent?: number;
  minPriceWon?: number | null;
  discountExcludedHours?: number[];
  ownerUserId?: string | null;
  status?: RentalVenueStatus;
  courts?: RentalCourtInput[];
}

export interface RentalSlot {
  startsAt: string;
  endsAt: string;
  state: 'free' | 'booked' | 'past';
  baseAmountWon: number;
  discountPercent: number;
  amountWon: number;
}

export interface RentalBooking {
  id: string;
  bookingNo: string;
  status: RentalBookingStatus;
  court: { id: string; name: string };
  venue: { id: string; name: string };
  source: 'app' | 'phone';
  booker: { id: string; name: string | null } | null;
  /** 전화 예약일 때만 있다. */
  guest: { name: string; phone: string | null; memo: string | null } | null;
  seriesId: string | null;
  team: { id: string; name: string } | null;
  startsAt: string;
  endsAt: string;
  baseAmountWon: number;
  discountPercent: number;
  amountWon: number;
  paymentMethod: 'virtual_account' | 'card' | null;
  respondByAt: string | null;
  payByAt: string | null;
  overlapNotifiedAt: string | null;
  createdAt: string;
}

export const AMENITY_OPTIONS = ['화장실', '샤워실', '탈의실', '조명', '조끼 대여', '공 대여', '풋살화 대여', '음료'] as const;

export const BOOKING_STATUS_LABEL: Record<RentalBookingStatus, string> = {
  waiting: '기다림',
  requested: '구장 확인 중',
  awaiting_payment: '결제 대기',
  confirmed: '확정',
  rejected: '거절',
  expired: '기한 지남',
  cancelled: '취소',
};

/** 서버의 전환 표(rental-rules.ts)와 같다. 버튼에 지금 가능한 것만 보이려고 둔다 — 최종 판단은 서버가 한다. */
export const BOOKING_NEXT: Record<RentalBookingStatus, RentalBookingStatus[]> = {
  waiting: ['requested', 'awaiting_payment', 'cancelled'],
  requested: ['awaiting_payment', 'rejected', 'cancelled'],
  awaiting_payment: ['confirmed', 'expired', 'cancelled'],
  confirmed: ['cancelled'],
  rejected: [],
  expired: [],
  cancelled: [],
};

// ── 이용자·구장주 ─────────────────────────────────────────────────────────

export interface RentalSlotItem extends RentalSlot {
  venue: { id: string; name: string; address: string; latitude: number | null; longitude: number | null; photoUrl: string | null; amenities: string[] };
  court: { id: string; name: string; format: RentalCourtInput['format']; slotMinutes: number; indoor: boolean };
}

export type RentalPublicCourt = Omit<RentalCourtInput, 'discountEnabled'> & { id: string };

export interface RentalPublicVenue {
  id: string;
  name: string;
  phone: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  photoUrls: string[];
  parkingSpaces: number | null;
  parkingFee: string | null;
  parkingNote: string | null;
  amenities: string[];
  usageRules: string[];
  infoCheckedOn: string | null;
  courts: RentalPublicCourt[];
}

export interface RentalUserBooking {
  id: string;
  bookingNo: string;
  status: RentalBookingStatus;
  venue: { id: string; name: string; address: string; phone: string | null; latitude: number | null; longitude: number | null; photoUrl: string | null };
  court: { id: string; name: string; bookingMode: RentalBookingMode };
  team: { id: string; name: string } | null;
  startsAt: string;
  endsAt: string;
  baseAmountWon: number;
  discountPercent: number;
  amountWon: number;
  respondByAt: string | null;
  payByAt: string | null;
  overlapNotifiedAt: string | null;
  /** 기다리는 예약 앞에 있는 신청 수. 상세에서만 온다. */
  waitingAhead: number | null;
}

export interface RentalPriceRule {
  id: string;
  weekday: number;
  startMinute: number;
  endMinute: number;
  priceWon: number;
}

export interface RentalOwnerCourt {
  id: string;
  name: string;
  slotMinutes: number;
  priceWon: number;
  bookingMode: RentalBookingMode;
  discountEnabled: boolean;
  priceRules: RentalPriceRule[];
}

export interface RentalOwnerVenue {
  id: string;
  name: string;
  address: string;
  status: RentalVenueStatus;
  discount24hPercent: number;
  discount6hPercent: number;
  minPriceWon: number | null;
  discountExcludedHours: number[];
  openHours: number[];
  courts: RentalOwnerCourt[];
}

export interface RentalOwnerBooking {
  id: string;
  bookingNo: string;
  status: RentalBookingStatus;
  source: 'app' | 'phone';
  court: { id: string; name: string };
  bookerName: string | null;
  /** 앱 이용자가 신청할 때 동의하고 넘긴 번호. 전화 예약은 guest.phone 을 쓴다. */
  bookerPhone: string | null;
  teamName: string | null;
  guest: { name: string | null; phone: string | null; memo: string | null } | null;
  seriesId: string | null;
  startsAt: string;
  endsAt: string;
  amountWon: number;
  respondByAt: string | null;
  payByAt: string | null;
  overlapNotifiedAt: string | null;
  waitingCount: number;
}

export interface RentalWeekCell {
  startMinute: number;
  state: 'open' | 'closed' | 'booked' | 'phone';
  priceWon: number | null;
  fromDate: boolean;
  bookingId: string | null;
  guestName: string | null;
}

export interface RentalWeek {
  courtId: string;
  slotMinutes: number;
  rows: number[];
  days: { date: string; weekday: number; cells: RentalWeekCell[] }[];
}
