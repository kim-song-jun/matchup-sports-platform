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
