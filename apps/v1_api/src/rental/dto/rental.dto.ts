import { PartialType, PickType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  Equals,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsSafeImageUrl } from '../../common/safe-image-url';
import { IsTimestampWithOffset } from '../../common/timestamp-with-offset';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = '$property must be a date like 2026-12-17';

export const COURT_FORMATS = ['5vs5', '6vs6'] as const;
export const COURT_FLOORS = ['artificial_turf', 'urethane'] as const;
export const BOOKING_MODES = ['instant', 'approval'] as const;
export const VENUE_STATUSES = ['draft', 'published'] as const;
export const OPEN_TIME_KINDS = ['weekly', 'date'] as const;
export const BOOKING_STATUSES = ['waiting', 'requested', 'awaiting_payment', 'confirmed', 'rejected', 'expired', 'cancelled'] as const;
export const PAYMENT_METHODS = ['virtual_account', 'card'] as const;
/** 시설 칩. 화면의 칩과 같은 목록이다. */
export const AMENITIES = ['화장실', '샤워실', '탈의실', '조명', '조끼 대여', '공 대여', '풋살화 대여', '음료'] as const;

const FINITE = { allowNaN: false, allowInfinity: false };

export class CourtInputDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(30)
  name!: string;

  /** 화면에 그대로 보이는 크기. 예: 40×20m */
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(30)
  sizeLabel!: string;

  @IsIn(COURT_FORMATS)
  format!: (typeof COURT_FORMATS)[number];

  @IsBoolean()
  indoor!: boolean;

  @IsIn(COURT_FLOORS)
  floor!: (typeof COURT_FLOORS)[number];

  /** 한 번 이용하는 시간(분). 예약은 정확히 이 길이다. */
  @IsInt() @Min(30) @Max(480)
  slotMinutes!: number;

  /** 한 번 이용(slotMinutes)의 대관료. */
  @IsInt() @Min(0) @Max(10_000_000)
  priceWon!: number;

  @IsIn(BOOKING_MODES)
  bookingMode!: (typeof BOOKING_MODES)[number];

  @IsBoolean()
  discountEnabled!: boolean;
}

export class UpdateCourtDto extends PartialType(CourtInputDto) {}

export class VenueFieldsDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(60)
  name!: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(30)
  phone?: string | null;

  @Transform(trim) @IsString() @MinLength(1) @MaxLength(200)
  address!: string;

  /** 장소 검색에서 고른 위치. 네 칸(위도, 경도, 출처, 장소 id)은 함께 오거나 함께 비어야 한다. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsNumber(FINITE) @Min(-90) @Max(90)
  latitude?: number | null;

  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsNumber(FINITE) @Min(-180) @Max(180)
  longitude?: number | null;

  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsIn(['kakao'])
  placeProvider?: string | null;

  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(64)
  placeProviderId?: string | null;

  /** `POST /admin/content-assets` 가 돌려준 /uploads/ 경로. */
  @IsOptional() @IsArray() @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  @IsSafeImageUrl({ localUploadsOnly: true }, { each: true, message: 'photoUrls must be /uploads/ paths' })
  photoUrls?: string[];

  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(10_000)
  parkingSpaces?: number | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  parkingFee?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(300)
  parkingNote?: string | null;

  /** 가까운 지하철역·주차장 한 줄. 예: 시흥시청역 · 걸어서 8분 */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  nearbyStation?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  nearbyParking?: string | null;

  @IsOptional() @IsArray() @IsIn(AMENITIES, { each: true })
  amenities?: (typeof AMENITIES)[number][];

  @IsOptional() @IsArray() @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  usageRules?: string[];

  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  infoCheckedOn?: string | null;

  @IsOptional() @IsInt() @Min(0) @Max(100)
  discount24hPercent?: number;

  @IsOptional() @IsInt() @Min(0) @Max(100)
  discount6hPercent?: number;

  /** 할인해도 이 금액보다 싸지지 않는다. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(10_000_000)
  minPriceWon?: number | null;

  /** 할인하지 않을 시작 시각(KST 시, 0~23). */
  @IsOptional() @IsArray() @IsInt({ each: true }) @Min(0, { each: true }) @Max(23, { each: true })
  discountExcludedHours?: number[];

  /** 구장주로 연결할 팀밋 회원. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID()
  ownerUserId?: string | null;
}

/** 구장 등록. 코트를 같이 보내면 한 번에 저장한다. */
export class CreateVenueDto extends VenueFieldsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => CourtInputDto)
  courts?: CourtInputDto[];
}

export class UpdateVenueDto extends PartialType(VenueFieldsDto) {
  /** published 로 바꾸려면 이름·주소·구장주·코트(이름과 크기)가 있어야 한다. */
  @IsOptional() @IsIn(VENUE_STATUSES)
  status?: (typeof VENUE_STATUSES)[number];
}

export class OpenTimeInputDto {
  @IsIn(OPEN_TIME_KINDS)
  kind!: (typeof OPEN_TIME_KINDS)[number];

  /** kind=weekly 일 때 0(일)~6(토). */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(6)
  weekday?: number | null;

  /** kind=date 일 때의 날짜. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  date?: string | null;

  /** 자정부터 몇 분째인지. 18:00 = 1080, 24:00 = 1440. */
  @IsInt() @Min(0) @Max(1439)
  startMinute!: number;

  @IsInt() @Min(1) @Max(1440)
  endMinute!: number;

  /** 이 시간대의 한 번 이용 대관료. 비우면 코트의 기본 대관료. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(10_000_000)
  priceWon?: number | null;

  /** kind=weekly 일 때 적용 기간. 비우면 계속. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  validFrom?: string | null;

  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  validUntil?: string | null;
}

export class UpdateOpenTimeDto extends PartialType(OpenTimeInputDto) {}

/** 여러 요일·시간대 여는 시간을 1회 트랜잭션으로 일괄 생성한다. */
export class BatchOpenTimesInputDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(14)
  @ValidateNested({ each: true })
  @Type(() => OpenTimeInputDto)
  items!: OpenTimeInputDto[];
}

export class CreateBookingDto {
  @IsUUID()
  courtId!: string;

  /** 대관한 사람(팀밋 회원). */
  @IsUUID()
  bookerUserId!: string;

  /** 개인 대관이면 비운다. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID()
  teamId?: string | null;

  /** 끝나는 시각은 코트의 이용 시간(slotMinutes)으로 서버가 정한다. */
  @IsTimestampWithOffset()
  startsAt!: string;

  @IsOptional() @IsIn(PAYMENT_METHODS)
  paymentMethod?: (typeof PAYMENT_METHODS)[number];
}

/** 구장이 전화로 받은 예약. 열지 않은 시간에도 넣을 수 있지만, 이미 앱 예약이 있는 시간에는 못 넣는다. */
export class CreatePhoneBookingDto {
  @IsUUID()
  courtId!: string;

  /** 끝나는 시각은 코트의 이용 시간(slotMinutes)으로 서버가 정한다. */
  @IsTimestampWithOffset()
  startsAt!: string;

  /** 이유 없이 시간을 막는 것과 구분하려고 이름은 꼭 받는다. */
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(30)
  guestName!: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(30)
  guestPhone?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(200)
  memo?: string | null;

  /** 같은 요일·시각으로 몇 주 잡을지(월 대관). 비우면 이번만. */
  @IsOptional() @IsInt() @Min(1) @Max(52)
  repeatWeeks?: number;
}

export class UpdateBookingDto {
  @IsOptional() @IsIn(BOOKING_STATUSES)
  status?: (typeof BOOKING_STATUSES)[number];

  @IsOptional() @IsIn(PAYMENT_METHODS)
  paymentMethod?: (typeof PAYMENT_METHODS)[number];

  /** 구장이 겹쳤다고 대관한 본인에게 취소를 부탁했을 때 true. 확정된 예약에만 쓴다. */
  @IsOptional() @IsBoolean()
  overlapNotified?: boolean;

  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID()
  teamId?: string | null;
}

export class VenueListQueryDto {
  @IsOptional() @IsIn(VENUE_STATUSES)
  status?: (typeof VENUE_STATUSES)[number];
}

export class SlotsQueryDto {
  @IsUUID()
  courtId!: string;

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  date!: string;
}

export class BookingListQueryDto {
  @IsOptional() @IsUUID()
  venueId?: string;

  @IsOptional() @IsUUID()
  courtId?: string;

  @IsOptional() @IsIn(BOOKING_STATUSES)
  status?: (typeof BOOKING_STATUSES)[number];

  /** 이 날짜(포함)부터 이용하는 예약. */
  @IsOptional() @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  from?: string;

  @IsOptional() @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  to?: string;

  /** 예약 번호(TM-XXXX)·구장·코트·예약자 검색어. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  q?: string;

  @IsOptional() @IsUUID()
  cursor?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit?: number;
}

// ── 이용자·구장주 ─────────────────────────────────────────────────────────

/** 대관한 사람은 로그인한 본인이다 — 본문으로 받지 않는다. */
export class UserCreateBookingDto extends PickType(CreateBookingDto, ['courtId', 'teamId', 'startsAt']) {
  /** 구장 운영자에게 실명·휴대전화 번호를 전달하는 데 동의해야 신청할 수 있다. */
  @Equals(true, { message: '구장에 이름과 휴대전화 번호를 전달하는 데 동의해 주세요.' })
  shareContactConsent!: boolean;
}

export class DateQueryDto {
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  date!: string;
}

export class WeekQueryDto {
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  from!: string;
}

export class OwnerDiscountDto extends PartialType(PickType(VenueFieldsDto, ['discount24hPercent', 'discount6hPercent', 'minPriceWon', 'discountExcludedHours'])) {}

export class OwnerCourtDto extends PartialType(PickType(CourtInputDto, ['bookingMode', 'priceWon', 'discountEnabled'])) {}

export class ToggleSlotDto {
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  date!: string;

  @IsInt() @Min(0) @Max(1439)
  startMinute!: number;

  /** weekly 는 매주 이 요일, date 는 이 날만. */
  @IsIn(OPEN_TIME_KINDS)
  repeat!: (typeof OPEN_TIME_KINDS)[number];
}

export class OpenRangeDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  weekdays!: number[];

  @IsInt() @Min(0) @Max(1439)
  startMinute!: number;

  @IsInt() @Min(1) @Max(1440)
  endMinute!: number;

  @IsInt() @Min(0) @Max(10_000_000)
  priceWon!: number;

  @IsOptional() @IsBoolean()
  allCourts?: boolean;
}

export class RulePriceDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID(undefined, { each: true })
  openTimeIds!: string[];

  @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(10_000_000)
  priceWon!: number | null;
}
