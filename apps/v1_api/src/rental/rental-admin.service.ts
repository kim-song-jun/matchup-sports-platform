import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { V1AuthUser } from '../auth/v1-auth-user';
import { AdminContextService, type V1ActiveAdmin } from '../common/admin-context.service';
import { kstCalendarDate, kstDayStart } from '../common/kst-datetime';
import { PrismaService } from '../prisma/prisma.service';
import { resolvePlaceSnapshot } from '../places/place-snapshot';
import {
  type BookingListQueryDto,
  type CourtInputDto,
  type CreateBookingDto,
  type CreatePhoneBookingDto,
  type CreateVenueDto,
  type OpenTimeInputDto,
  type SlotsQueryDto,
  type UpdateBookingDto,
  type UpdateCourtDto,
  type UpdateOpenTimeDto,
  type UpdateVenueDto,
  type VenueFieldsDto,
  type VenueListQueryDto,
} from './dto/rental.dto';
import {
  ALIVE_STATUSES,
  OPEN_STATUSES,
  PAY_WITHIN_MS,
  RESPOND_WITHIN_MS,
  bookingNo,
  canTransition,
  findOpenSlot,
  quotePrice,
  slotsOn,
  weeklyStarts,
  type BookingStatus,
  type DiscountRule,
} from './rental-rules';

type Tx = Prisma.TransactionClient;

/** 목록·상세가 같이 쓰는 포함 관계. 지운 코트와 여는 시간은 빼고 가져온다. */
const COURTS_INCLUDE = {
  where: { deletedAt: null },
  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  include: { openTimes: { where: { deletedAt: null }, orderBy: [{ kind: 'asc' }, { weekday: 'asc' }, { startMinute: 'asc' }] } },
} satisfies Prisma.V1Venue$courtsArgs;

const VENUE_INCLUDE = {
  courts: COURTS_INCLUDE,
  owner: { select: { id: true, email: true, profile: { select: { nickname: true, displayName: true } } } },
} satisfies Prisma.V1VenueInclude;

const BOOKING_INCLUDE = {
  court: { select: { id: true, name: true, slotMinutes: true, venue: { select: { id: true, name: true } } } },
  booker: { select: { id: true, profile: { select: { nickname: true, displayName: true } } } },
  team: { select: { id: true, name: true } },
} satisfies Prisma.V1VenueBookingInclude;

type VenueRow = Prisma.V1VenueGetPayload<{ include: typeof VENUE_INCLUDE }>;
type BookingRow = Prisma.V1VenueBookingGetPayload<{ include: typeof BOOKING_INCLUDE }>;

const toDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
const dateOnly = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);
const nameOf = (u: { profile: { nickname: string | null; displayName: string | null } | null }) => u.profile?.displayName ?? u.profile?.nickname ?? null;

@Injectable()
export class RentalAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
  ) {}

  // ── 구장 ───────────────────────────────────────────────────────────────

  async listVenues(user: V1AuthUser, query: VenueListQueryDto) {
    await this.adminContext.getActiveAdmin(user.id);
    const rows = await this.prisma.v1Venue.findMany({
      where: { deletedAt: null, ...(query.status ? { status: query.status } : {}) },
      include: VENUE_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { items: rows.map(venueView) };
  }

  async getVenue(user: V1AuthUser, id: string) {
    await this.adminContext.getActiveAdmin(user.id);
    return { venue: venueView(await this.loadVenue(this.prisma, id)) };
  }

  async createVenue(user: V1AuthUser, dto: CreateVenueDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const place = this.placeColumns(dto);
    await this.assertUser(this.prisma, dto.ownerUserId);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.v1Venue.create({
        data: {
          ...venueData(dto),
          ...place,
          courts: { create: (dto.courts ?? []).map((court, index) => ({ ...courtData(court), sortOrder: index })) },
        },
        include: VENUE_INCLUDE,
      });
      await this.log(admin, 'venue.create', 'venue', created.id, tx, undefined, venueView(created));
      return created;
    });
    return { venue: venueView(row) };
  }

  async updateVenue(user: V1AuthUser, id: string, dto: UpdateVenueDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    await this.assertUser(this.prisma, dto.ownerUserId);
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await this.loadVenue(tx, id);
      const merged = { ...venueFieldsOf(before), ...stripUndefined(dto) };
      // 위치 네 칸은 함께 바뀌어야 한다. 하나라도 보냈으면 합친 값으로 다시 검사한다.
      const touchesPlace = ['address', 'latitude', 'longitude', 'placeProvider', 'placeProviderId', 'name'].some((k) => k in dto);
      const place = touchesPlace ? this.placeColumns(merged) : {};
      if (dto.status === 'published') this.assertPublishable(merged, before.courts);
      const saved = await tx.v1Venue.update({
        where: { id },
        data: { ...venueData(dto), ...place, ...(dto.status ? { status: dto.status } : {}) },
        include: VENUE_INCLUDE,
      });
      await this.log(admin, 'venue.update', 'venue', id, tx, venueView(before), venueView(saved), dto.status && dto.status !== before.status ? { from: before.status, to: dto.status } : undefined);
      return saved;
    });
    return { venue: venueView(row) };
  }

  /** 살아 있는 예약(기다리는 예약 포함)이 있으면 지울 수 없다. 지워도 기록은 남고 목록에서만 빠진다. */
  async deleteVenue(user: V1AuthUser, id: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    await this.prisma.$transaction(async (tx) => {
      // 예약 생성과 겹치지 않게 코트마다 잠근 뒤 센다. 잠금 순서를 id 로 고정해 서로 기다리는 일이 없게 한다.
      const courts = await tx.v1VenueCourt.findMany({ where: { venueId: id, deletedAt: null }, select: { id: true }, orderBy: { id: 'asc' } });
      for (const court of courts) await this.lockCourt(tx, court.id);
      const venue = await this.loadVenue(tx, id);
      const open = await tx.v1VenueBooking.count({ where: { deletedAt: null, status: { in: [...OPEN_STATUSES] }, court: { venueId: id } } });
      if (open > 0) throw conflict('VENUE_HAS_OPEN_BOOKINGS', `진행 중인 예약이 ${open}건 있어서 지울 수 없어요. 예약을 먼저 끝내 주세요.`);
      const now = new Date();
      await tx.v1VenueOpenTime.updateMany({ where: { deletedAt: null, court: { venueId: id } }, data: { deletedAt: now } });
      await tx.v1VenueCourt.updateMany({ where: { deletedAt: null, venueId: id }, data: { deletedAt: now } });
      await tx.v1Venue.update({ where: { id }, data: { deletedAt: now } });
      await this.log(admin, 'venue.delete', 'venue', id, tx, venueView(venue));
    });
    return { deleted: true };
  }

  // ── 코트 ───────────────────────────────────────────────────────────────

  async createCourt(user: V1AuthUser, venueId: string, dto: CourtInputDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const court = await this.prisma.$transaction(async (tx) => {
      await this.loadVenue(tx, venueId);
      const last = await tx.v1VenueCourt.aggregate({ where: { venueId, deletedAt: null }, _max: { sortOrder: true } });
      const created = await tx.v1VenueCourt.create({ data: { ...courtData(dto), venueId, sortOrder: (last._max.sortOrder ?? -1) + 1 }, include: { openTimes: true } });
      await this.log(admin, 'court.create', 'court', created.id, tx, undefined, courtView(created));
      return created;
    });
    return { court: courtView(court) };
  }

  async updateCourt(user: V1AuthUser, id: string, dto: UpdateCourtDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const court = await this.prisma.$transaction(async (tx) => {
      await this.lockCourt(tx, id);
      const before = await this.loadCourt(tx, id);
      // 이용 시간을 바꾸면 이미 잡힌 예약의 칸과 어긋난다.
      if (dto.slotMinutes !== undefined && dto.slotMinutes !== before.slotMinutes) {
        const open = await tx.v1VenueBooking.count({ where: { courtId: id, deletedAt: null, status: { in: [...OPEN_STATUSES] } } });
        if (open > 0) throw conflict('COURT_HAS_OPEN_BOOKINGS', '진행 중인 예약이 있어서 이용 시간을 바꿀 수 없어요.');
      }
      const saved = await tx.v1VenueCourt.update({ where: { id }, data: courtData(dto), include: { openTimes: { where: { deletedAt: null } } } });
      await this.log(admin, 'court.update', 'court', id, tx, courtView(before), courtView(saved));
      return saved;
    });
    return { court: courtView(court) };
  }

  async deleteCourt(user: V1AuthUser, id: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    await this.prisma.$transaction(async (tx) => {
      await this.lockCourt(tx, id);
      const court = await this.loadCourt(tx, id);
      const open = await tx.v1VenueBooking.count({ where: { courtId: id, deletedAt: null, status: { in: [...OPEN_STATUSES] } } });
      if (open > 0) throw conflict('COURT_HAS_OPEN_BOOKINGS', `진행 중인 예약이 ${open}건 있어서 지울 수 없어요. 예약을 먼저 끝내 주세요.`);
      const now = new Date();
      await tx.v1VenueOpenTime.updateMany({ where: { courtId: id, deletedAt: null }, data: { deletedAt: now } });
      await tx.v1VenueCourt.update({ where: { id }, data: { deletedAt: now } });
      await this.log(admin, 'court.delete', 'court', id, tx, courtView(court));
    });
    return { deleted: true };
  }

  // ── 여는 시간 ──────────────────────────────────────────────────────────

  async createOpenTime(user: V1AuthUser, courtId: string, dto: OpenTimeInputDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const data = openTimeData(dto);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.loadCourt(tx, courtId);
      const created = await tx.v1VenueOpenTime.create({ data: { ...data, courtId } });
      await this.log(admin, 'open_time.create', 'open_time', created.id, tx, undefined, openTimeView(created));
      return created;
    });
    return { openTime: openTimeView(row) };
  }

  async updateOpenTime(user: V1AuthUser, id: string, dto: UpdateOpenTimeDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await this.loadOpenTime(tx, id);
      const merged = openTimeData({ ...openTimeInputOf(before), ...stripUndefined(dto) });
      const saved = await tx.v1VenueOpenTime.update({ where: { id }, data: merged });
      await this.log(admin, 'open_time.update', 'open_time', id, tx, openTimeView(before), openTimeView(saved));
      return saved;
    });
    return { openTime: openTimeView(row) };
  }

  /** 이미 잡힌 예약은 여는 시간을 지워도 그대로다. 앞으로 받을 예약만 막힌다. */
  async deleteOpenTime(user: V1AuthUser, id: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.loadOpenTime(tx, id);
      await tx.v1VenueOpenTime.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.log(admin, 'open_time.delete', 'open_time', id, tx, openTimeView(before));
    });
    return { deleted: true };
  }

  // ── 빈 시간과 가격 ─────────────────────────────────────────────────────

  async listSlots(user: V1AuthUser, query: SlotsQueryDto) {
    await this.adminContext.getActiveAdmin(user.id);
    const court = await this.loadCourt(this.prisma, query.courtId, true);
    const date = toDate(query.date);
    const dayStart = kstDayStart(date).getTime();
    const dayEnd = dayStart + 86_400_000;
    const alive = await this.prisma.v1VenueBooking.findMany({
      where: { courtId: court.id, deletedAt: null, status: { in: [...ALIVE_STATUSES] }, startsAt: { lt: new Date(dayEnd) }, endsAt: { gt: new Date(dayStart) } },
      select: { startsAt: true, endsAt: true },
    });
    const now = new Date();
    const rule = discountRuleOf(court.venue, court);
    const slots = slotsOn(court.openTimes, court.slotMinutes, date).map((slot) => {
      const startsAt = new Date(dayStart + slot.startMinute * 60_000);
      const endsAt = new Date(dayStart + slot.endMinute * 60_000);
      const taken = alive.some((b) => b.startsAt < endsAt && b.endsAt > startsAt);
      const past = startsAt <= now;
      return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), state: taken ? 'booked' : past ? 'past' : 'free', ...quotePrice(slot.priceWon ?? court.priceWon, startsAt, now, rule) };
    });
    return { courtId: court.id, date: query.date, slotMinutes: court.slotMinutes, slots };
  }

  // ── 예약 ───────────────────────────────────────────────────────────────

  async listBookings(user: V1AuthUser, query: BookingListQueryDto) {
    await this.adminContext.getActiveAdmin(user.id);
    const where: Prisma.V1VenueBookingWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.courtId ? { courtId: query.courtId } : {}),
      ...(query.venueId ? { court: { venueId: query.venueId } } : {}),
      ...((query.from || query.to) && {
        startsAt: { ...(query.from ? { gte: kstDayStart(toDate(query.from)) } : {}), ...(query.to ? { lt: new Date(kstDayStart(toDate(query.to)).getTime() + 86_400_000) } : {}) },
      }),
    };
    // ponytail: 테스트용 목록이라 최근 200건까지만 본다. 쌓이면 페이지 번호를 붙인다.
    const rows = await this.prisma.v1VenueBooking.findMany({ where, include: BOOKING_INCLUDE, orderBy: [{ startsAt: 'desc' }, { seq: 'desc' }], take: 200 });
    return { items: rows.map(bookingView) };
  }

  async getBooking(user: V1AuthUser, id: string) {
    await this.adminContext.getActiveAdmin(user.id);
    return { booking: bookingView(await this.loadBooking(this.prisma, id)) };
  }

  /**
   * 예약을 넣는다. 같은 코트에서 시간이 겹치는 살아 있는 예약이 있으면 오류 대신 `waiting` 으로 저장한다.
   * 코트마다 한 번에 하나씩만 겹침을 판단하도록 코트 잠금을 잡는다 — 동시에 두 요청이 와도 하나만 시간을 차지한다.
   */
  async createBooking(user: V1AuthUser, dto: CreateBookingDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const startsAt = new Date(dto.startsAt);
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      // 잠금을 먼저 잡고 코트를 읽는다 — 그 사이 지워진 코트에 예약이 붙지 않는다.
      await this.lockCourt(tx, dto.courtId);
      const court = await this.loadCourt(tx, dto.courtId, true);
      await this.assertUser(tx, dto.bookerUserId, true);
      if (dto.teamId) await this.assertTeam(tx, dto.teamId);
      if (court.venue.status !== 'published') throw conflict('VENUE_NOT_PUBLISHED', '공개한 구장에만 예약을 받을 수 있어요.');
      const endsAt = new Date(startsAt.getTime() + court.slotMinutes * 60_000);
      if (startsAt <= now) throw bad('BOOKING_IN_THE_PAST', '이미 지난 시간은 예약할 수 없어요.');
      const slot = findOpenSlot(court.openTimes, court.slotMinutes, startsAt, endsAt);
      if (!slot) {
        throw bad('SLOT_NOT_OPEN', '열려 있지 않은 시간이에요. 여는 시간에 맞는 시작 시각으로 신청해 주세요.');
      }
      const clash = await this.findClash(tx, court.id, startsAt, endsAt);
      const status: BookingStatus = clash ? 'waiting' : court.bookingMode === 'instant' ? 'awaiting_payment' : 'requested';
      const quote = quotePrice(slot.priceWon ?? court.priceWon, startsAt, now, discountRuleOf(court.venue, court));
      const created = await tx.v1VenueBooking.create({
        data: {
          courtId: court.id,
          bookerUserId: dto.bookerUserId,
          teamId: dto.teamId ?? null,
          startsAt,
          endsAt,
          status,
          ...quote,
          paymentMethod: dto.paymentMethod ?? null,
          ...deadlinesFor(status, now),
        },
        include: BOOKING_INCLUDE,
      });
      await this.log(admin, 'booking.create', 'booking', created.id, tx, undefined, bookingLog(created), { to: status });
      return created;
    });
    return { booking: bookingView(row) };
  }

  /**
   * 전화로 받은 예약을 바로 확정으로 넣는다. 돈은 구장이 직접 받으므로 금액은 0원이고 결제·정산 대상이 아니다.
   * 앱 예약이나 기다리는 신청이 하루라도 있으면 전부 넣지 않는다 — 구장이 앱 예약을 밀어낼 수 없다.
   */
  async createPhoneBooking(user: V1AuthUser, dto: CreatePhoneBookingDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const now = new Date();
    const weeks = dto.repeatWeeks ?? 1;
    const starts = weeklyStarts(new Date(dto.startsAt), weeks);
    if (starts[0] <= now) throw bad('BOOKING_IN_THE_PAST', '이미 지난 시간은 예약할 수 없어요.');
    const rows = await this.prisma.$transaction(async (tx) => {
      await this.lockCourt(tx, dto.courtId);
      const court = await this.loadCourt(tx, dto.courtId);
      const length = court.slotMinutes * 60_000;
      const lastMoment = new Date(starts[0].getTime() + length - 1);
      if (kstCalendarDate(starts[0]).getTime() !== kstCalendarDate(lastMoment).getTime()) throw bad('BOOKING_CROSSES_MIDNIGHT', '자정을 넘기는 예약은 넣을 수 없어요.');
      const clash = await tx.v1VenueBooking.findFirst({
        where: { courtId: court.id, deletedAt: null, status: { in: [...OPEN_STATUSES] }, OR: starts.map((s) => ({ startsAt: { lt: new Date(s.getTime() + length) }, endsAt: { gt: s } })) },
        orderBy: { startsAt: 'asc' },
        select: { startsAt: true },
      });
      if (clash) throw conflict('BOOKING_TIME_TAKEN', `${dateOnly(kstCalendarDate(clash.startsAt))}에 이미 예약이나 신청이 있어요. 먼저 확인해 주세요.`);
      const seriesId = weeks > 1 ? randomUUID() : null;
      const created: BookingRow[] = [];
      for (const startsAt of starts) {
        const row = await tx.v1VenueBooking.create({
          data: { courtId: court.id, source: 'phone', guestName: dto.guestName, guestPhone: blank(dto.guestPhone), memo: blank(dto.memo), seriesId, startsAt, endsAt: new Date(startsAt.getTime() + length), status: 'confirmed', baseAmountWon: 0, amountWon: 0 },
          include: BOOKING_INCLUDE,
        });
        await this.log(admin, 'booking.create_phone', 'booking', row.id, tx, undefined, bookingLog(row), { to: 'confirmed' });
        created.push(row);
      }
      return created;
    });
    return { bookings: rows.map(bookingView) };
  }

  /** 매주 반복으로 넣은 전화 예약에서 이 날짜와 그 뒤를 한 번에 취소한다. 지난 이용 기록은 그대로 둔다. */
  async cancelSeries(user: V1AuthUser, id: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const found = await this.loadBooking(tx, id);
      if (!found.seriesId) throw bad('BOOKING_NOT_SERIES', '매주 반복으로 넣은 예약이 아니에요.');
      await this.lockCourt(tx, found.courtId);
      const rows = await tx.v1VenueBooking.findMany({ where: { seriesId: found.seriesId, deletedAt: null, status: 'confirmed', startsAt: { gte: found.startsAt } }, include: BOOKING_INCLUDE });
      for (const before of rows) {
        const saved = await tx.v1VenueBooking.update({ where: { id: before.id }, data: { status: 'cancelled' }, include: BOOKING_INCLUDE });
        await this.log(admin, 'booking.update', 'booking', before.id, tx, bookingLog(before), bookingLog(saved), { from: 'confirmed', to: 'cancelled' });
      }
      return rows.length;
    });
    return { cancelled };
  }

  /**
   * 상태를 바꾸거나 부가 정보를 고친다. 시간을 차지하는 상태로 올릴 때는 코트 잠금을 잡고 다시 겹침을 본다.
   * 시각은 못 바꾼다 — 취소하고 새로 넣는다.
   */
  async updateBooking(user: V1AuthUser, id: string, dto: UpdateBookingDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      const found = await this.loadBooking(tx, id);
      await this.lockCourt(tx, found.courtId);
      const before = await this.loadBooking(tx, id);
      const from = before.status as BookingStatus;
      if (before.source === 'phone' && (dto.teamId !== undefined || dto.paymentMethod !== undefined || dto.overlapNotified !== undefined)) {
        throw bad('PHONE_BOOKING_FIELD', '전화 예약은 취소만 할 수 있어요. 구장이 직접 연락하고 돈을 받아요.');
      }
      const data: Prisma.V1VenueBookingUpdateInput = {};
      if (dto.teamId !== undefined) {
        if (dto.teamId) await this.assertTeam(tx, dto.teamId);
        data.team = dto.teamId ? { connect: { id: dto.teamId } } : { disconnect: true };
      }
      if (dto.paymentMethod !== undefined) data.paymentMethod = dto.paymentMethod;
      if (dto.overlapNotified !== undefined) {
        if (from !== 'confirmed') throw conflict('BOOKING_NOT_CONFIRMED', '겹침 알림은 확정된 예약에만 쓸 수 있어요.');
        data.overlapNotifiedAt = dto.overlapNotified ? now : null;
      }
      if (dto.status !== undefined && dto.status !== from) {
        const to = dto.status as BookingStatus;
        if (!canTransition(from, to)) throw conflict('BOOKING_INVALID_TRANSITION', `'${STATUS_LABEL[from]}' 예약은 '${STATUS_LABEL[to]}'(으)로 바꿀 수 없어요.`);
        if (ALIVE_STATUSES.includes(to) && !ALIVE_STATUSES.includes(from)) {
          // 기다리던 예약이 시간을 차지하려면 그 사이 시간이 비었어야 한다.
          const clash = await this.findClash(tx, before.courtId, before.startsAt, before.endsAt, id);
          if (clash) throw conflict('BOOKING_TIME_TAKEN', '같은 시간에 다른 예약이 있어요. 그 예약이 끝난 뒤에 바꿀 수 있어요.');
        }
        Object.assign(data, { status: to, ...deadlinesFor(to, now, before) });
        if (to !== 'confirmed') data.overlapNotifiedAt = null;
      }
      const saved = await tx.v1VenueBooking.update({ where: { id }, data, include: BOOKING_INCLUDE });
      await this.log(admin, 'booking.update', 'booking', id, tx, bookingLog(before), bookingLog(saved), dto.status && dto.status !== from ? { from, to: dto.status } : undefined);
      return saved;
    });
    return { booking: bookingView(row) };
  }

  /** 끝난 예약(기다림·거절·기한 지남·취소)만 지운다. 살아 있는 예약은 먼저 취소해야 한다. */
  async deleteBooking(user: V1AuthUser, id: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.loadBooking(tx, id);
      if (ALIVE_STATUSES.includes(booking.status as BookingStatus)) throw conflict('BOOKING_IS_ALIVE', '진행 중인 예약이에요. 먼저 취소해 주세요.');
      await tx.v1VenueBooking.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.log(admin, 'booking.delete', 'booking', id, tx, bookingLog(booking));
    });
    return { deleted: true };
  }

  // ── 안쪽 도우미 ────────────────────────────────────────────────────────

  private async lockCourt(tx: Tx, courtId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`venue-court:${courtId}`}, 0))`;
  }

  private findClash(tx: Tx, courtId: string, startsAt: Date, endsAt: Date, exceptId?: string) {
    return tx.v1VenueBooking.findFirst({
      where: { courtId, deletedAt: null, status: { in: [...ALIVE_STATUSES] }, startsAt: { lt: endsAt }, endsAt: { gt: startsAt }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
  }

  private placeColumns(input: Pick<VenueFieldsDto, 'name' | 'address' | 'latitude' | 'longitude' | 'placeProvider' | 'placeProviderId'>) {
    const place = resolvePlaceSnapshot({ name: input.name, address: input.address, latitude: input.latitude, longitude: input.longitude, provider: input.placeProvider, providerPlaceId: input.placeProviderId });
    return { latitude: place?.latitude ?? null, longitude: place?.longitude ?? null, placeProvider: place?.provider ?? null, placeProviderId: place?.providerPlaceId ?? null };
  }

  private assertPublishable(venue: { name: string; address: string; ownerUserId: string | null }, courts: { name: string; sizeLabel: string }[]) {
    const missing = [
      !venue.name.trim() || !venue.address.trim() ? '기본 정보' : null,
      courts.length === 0 || courts.some((c) => !c.name.trim() || !c.sizeLabel.trim()) ? '코트 이름과 크기' : null,
      !venue.ownerUserId ? '구장주 연결' : null,
    ].filter(Boolean);
    if (missing.length) throw bad('VENUE_NOT_READY', `공개하기 전에 채워야 해요: ${missing.join(', ')}`);
  }

  private async assertUser(tx: Tx | PrismaService, userId: string | null | undefined, required = false) {
    if (!userId) {
      if (required) throw bad('USER_NOT_FOUND', '대관한 사람을 찾을 수 없어요.');
      return;
    }
    const found = await tx.v1User.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true } });
    if (!found) throw bad('USER_NOT_FOUND', '팀밋 회원을 찾을 수 없어요.');
  }

  private async assertTeam(tx: Tx, teamId: string) {
    if (!(await tx.v1Team.findUnique({ where: { id: teamId }, select: { id: true } }))) throw bad('TEAM_NOT_FOUND', '팀을 찾을 수 없어요.');
  }

  private async loadVenue(tx: Tx | PrismaService, id: string) {
    const row = await tx.v1Venue.findFirst({ where: { id, deletedAt: null }, include: VENUE_INCLUDE });
    if (!row) throw notFound('VENUE_NOT_FOUND', '구장을 찾을 수 없어요.');
    return row;
  }

  private async loadCourt(tx: Tx | PrismaService, id: string, withRules?: false): Promise<Prisma.V1VenueCourtGetPayload<{ include: { openTimes: true } }>>;
  private async loadCourt(tx: Tx | PrismaService, id: string, withRules: true): Promise<Prisma.V1VenueCourtGetPayload<{ include: { openTimes: true; venue: true } }>>;
  private async loadCourt(tx: Tx | PrismaService, id: string, withRules = false) {
    const row = await tx.v1VenueCourt.findFirst({
      where: { id, deletedAt: null, venue: { deletedAt: null } },
      // 같은 칸에 가격이 다른 규칙이 겹치면 나중에 만든 규칙이 이기므로, 읽는 순서를 만든 순서로 고정한다.
      include: { openTimes: { where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }, venue: withRules },
    });
    if (!row) throw notFound('COURT_NOT_FOUND', '코트를 찾을 수 없어요.');
    return row;
  }

  private async loadOpenTime(tx: Tx, id: string) {
    const row = await tx.v1VenueOpenTime.findFirst({ where: { id, deletedAt: null } });
    if (!row) throw notFound('OPEN_TIME_NOT_FOUND', '여는 시간을 찾을 수 없어요.');
    return row;
  }

  private async loadBooking(tx: Tx | PrismaService, id: string) {
    const row = await tx.v1VenueBooking.findFirst({ where: { id, deletedAt: null }, include: BOOKING_INCLUDE });
    if (!row) throw notFound('BOOKING_NOT_FOUND', '예약을 찾을 수 없어요.');
    return row;
  }

  /** 감사 로그(누가 무엇을 어떻게 바꿨는지)와, 상태가 바뀌면 상태 변경 기록을 같은 트랜잭션에 남긴다. */
  private log(admin: V1ActiveAdmin, action: string, targetType: string, targetId: string, tx: Tx, before?: unknown, after?: unknown, status?: { from?: string; to: string }) {
    return this.adminContext.logAdminAction(
      admin,
      {
        action: `rental.${action}`,
        targetType: `rental_${targetType}`,
        targetId,
        ...(before === undefined ? {} : { beforeJson: before as Prisma.InputJsonValue }),
        ...(after === undefined ? {} : { afterJson: after as Prisma.InputJsonValue }),
        ...(status ? { fromStatus: status.from ?? null, toStatus: status.to } : {}),
      },
      tx,
    );
  }
}

// ── 순수 변환 ──────────────────────────────────────────────────────────────

const STATUS_LABEL: Record<BookingStatus, string> = {
  waiting: '기다림',
  requested: '구장 확인 중',
  awaiting_payment: '결제 대기',
  confirmed: '확정',
  rejected: '거절',
  expired: '기한 지남',
  cancelled: '취소',
};

function deadlinesFor(status: BookingStatus, now: Date, before?: { respondByAt: Date | null }) {
  return {
    respondByAt: status === 'requested' ? new Date(now.getTime() + RESPOND_WITHIN_MS) : (before?.respondByAt ?? null),
    payByAt: status === 'awaiting_payment' ? new Date(now.getTime() + PAY_WITHIN_MS) : null,
  };
}

function discountRuleOf(venue: { discount24hPercent: number; discount6hPercent: number; minPriceWon: number | null; discountExcludedHours: number[] }, court: { discountEnabled: boolean }): DiscountRule {
  return { enabled: court.discountEnabled, discount24hPercent: venue.discount24hPercent, discount6hPercent: venue.discount6hPercent, minPriceWon: venue.minPriceWon, excludedHours: venue.discountExcludedHours };
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Prisma 는 undefined 칸을 건드리지 않는다 — 그래서 PATCH 의 빠진 칸은 그대로 undefined 로 넘긴다. */
function venueData<T extends Partial<VenueFieldsDto>>(dto: T) {
  const text = (v: string | null | undefined) => (v === undefined ? undefined : blank(v));
  return {
    name: dto.name as T['name'],
    phone: text(dto.phone),
    address: dto.address as T['address'],
    photoUrls: dto.photoUrls,
    parkingSpaces: dto.parkingSpaces,
    parkingFee: text(dto.parkingFee),
    parkingNote: text(dto.parkingNote),
    amenities: dto.amenities,
    usageRules: dto.usageRules?.map((r) => r.trim()).filter(Boolean),
    infoCheckedOn: dto.infoCheckedOn === undefined ? undefined : dto.infoCheckedOn ? toDate(dto.infoCheckedOn) : null,
    discount24hPercent: dto.discount24hPercent,
    discount6hPercent: dto.discount6hPercent,
    minPriceWon: dto.minPriceWon,
    discountExcludedHours: dto.discountExcludedHours,
    ownerUserId: dto.ownerUserId,
  };
}

/** 저장된 행을 DTO 모양으로 되돌린다. PATCH 로 일부만 바꿀 때 나머지와 합쳐 다시 검사하는 데 쓴다. */
function venueFieldsOf(row: VenueRow) {
  return { name: row.name, address: row.address, latitude: row.latitude, longitude: row.longitude, placeProvider: row.placeProvider, placeProviderId: row.placeProviderId, ownerUserId: row.ownerUserId };
}

function courtData<T extends Partial<CourtInputDto>>(dto: T) {
  return {
    name: dto.name as T['name'],
    sizeLabel: dto.sizeLabel as T['sizeLabel'],
    format: dto.format as T['format'],
    indoor: dto.indoor as T['indoor'],
    floor: dto.floor as T['floor'],
    slotMinutes: dto.slotMinutes as T['slotMinutes'],
    priceWon: dto.priceWon as T['priceWon'],
    bookingMode: dto.bookingMode as T['bookingMode'],
    discountEnabled: dto.discountEnabled as T['discountEnabled'],
  };
}

function openTimeInputOf(row: { kind: string; weekday: number | null; date: Date | null; startMinute: number; endMinute: number; validFrom: Date | null; validUntil: Date | null; priceWon: number | null }): OpenTimeInputDto {
  return { kind: row.kind as OpenTimeInputDto['kind'], weekday: row.weekday, date: dateOnly(row.date), startMinute: row.startMinute, endMinute: row.endMinute, validFrom: dateOnly(row.validFrom), validUntil: dateOnly(row.validUntil), priceWon: row.priceWon };
}

/** 여는 시간 한 건의 모양을 검사하고 저장 모양으로 바꾼다. 요일 규칙은 요일, 날짜 규칙은 날짜가 꼭 있어야 한다. */
function openTimeData(dto: OpenTimeInputDto) {
  if (dto.startMinute >= dto.endMinute) throw bad('OPEN_TIME_RANGE', '끝나는 시각은 시작 시각보다 늦어야 해요.');
  if (dto.kind === 'weekly') {
    if (dto.weekday == null) throw bad('OPEN_TIME_WEEKDAY_REQUIRED', '매주 여는 시간에는 요일이 필요해요.');
    if (dto.date) throw bad('OPEN_TIME_DATE_NOT_ALLOWED', '매주 여는 시간에는 날짜를 넣지 않아요.');
    if (dto.validFrom && dto.validUntil && dto.validFrom > dto.validUntil) throw bad('OPEN_TIME_VALID_RANGE', '적용 기간의 끝이 시작보다 빠를 수 없어요.');
  } else {
    if (!dto.date) throw bad('OPEN_TIME_DATE_REQUIRED', '특정 날짜에 여는 시간에는 날짜가 필요해요.');
    if (dto.weekday != null || dto.validFrom || dto.validUntil) throw bad('OPEN_TIME_WEEKDAY_NOT_ALLOWED', '특정 날짜에 여는 시간에는 요일과 적용 기간을 넣지 않아요.');
  }
  return {
    kind: dto.kind,
    weekday: dto.kind === 'weekly' ? dto.weekday! : null,
    date: dto.kind === 'date' ? toDate(dto.date!) : null,
    startMinute: dto.startMinute,
    endMinute: dto.endMinute,
    validFrom: dto.validFrom ? toDate(dto.validFrom) : null,
    validUntil: dto.validUntil ? toDate(dto.validUntil) : null,
    priceWon: dto.priceWon ?? null,
  };
}

function openTimeView(row: Prisma.V1VenueOpenTimeGetPayload<object>) {
  return { id: row.id, courtId: row.courtId, ...openTimeInputOf(row) };
}

function courtView(row: Prisma.V1VenueCourtGetPayload<{ include: { openTimes: true } }>) {
  return {
    id: row.id,
    venueId: row.venueId,
    name: row.name,
    sizeLabel: row.sizeLabel,
    format: row.format,
    indoor: row.indoor,
    floor: row.floor,
    slotMinutes: row.slotMinutes,
    priceWon: row.priceWon,
    bookingMode: row.bookingMode,
    discountEnabled: row.discountEnabled,
    openTimes: row.openTimes.filter((t) => !t.deletedAt).map(openTimeView),
  };
}

function venueView(row: VenueRow) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    latitude: row.latitude,
    longitude: row.longitude,
    placeProvider: row.placeProvider,
    placeProviderId: row.placeProviderId,
    photoUrls: row.photoUrls,
    parkingSpaces: row.parkingSpaces,
    parkingFee: row.parkingFee,
    parkingNote: row.parkingNote,
    amenities: row.amenities,
    usageRules: row.usageRules,
    infoCheckedOn: dateOnly(row.infoCheckedOn),
    discount24hPercent: row.discount24hPercent,
    discount6hPercent: row.discount6hPercent,
    minPriceWon: row.minPriceWon,
    discountExcludedHours: row.discountExcludedHours,
    status: row.status,
    owner: row.owner ? { id: row.owner.id, email: row.owner.email, name: nameOf(row.owner) } : null,
    courts: row.courts.map(courtView),
    createdAt: row.createdAt.toISOString(),
  };
}

/** 감사 로그에는 전화 예약자의 연락처와 메모를 남기지 않는다. */
function bookingLog(row: BookingRow) {
  const view = bookingView(row);
  return view.guest ? { ...view, guest: { name: view.guest.name } } : view;
}

function bookingView(row: BookingRow) {
  return {
    id: row.id,
    bookingNo: bookingNo(row.seq),
    status: row.status,
    court: { id: row.court.id, name: row.court.name },
    venue: row.court.venue,
    source: row.source,
    booker: row.booker ? { id: row.booker.id, name: nameOf(row.booker) } : null,
    guest: row.source === 'phone' ? { name: row.guestName, phone: row.guestPhone, memo: row.memo } : null,
    seriesId: row.seriesId,
    team: row.team,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    baseAmountWon: row.baseAmountWon,
    discountPercent: row.discountPercent,
    amountWon: row.amountWon,
    paymentMethod: row.paymentMethod,
    respondByAt: row.respondByAt?.toISOString() ?? null,
    payByAt: row.payByAt?.toISOString() ?? null,
    overlapNotifiedAt: row.overlapNotifiedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

const bad = (code: string, message: string) => new BadRequestException({ code, message });
const conflict = (code: string, message: string) => new ConflictException({ code, message });
const notFound = (code: string, message: string) => new NotFoundException({ code, message });
