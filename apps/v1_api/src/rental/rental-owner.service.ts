import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { V1AuthUser } from '../auth/v1-auth-user';
import { kstCalendarDate, kstDayStart } from '../common/kst-datetime';
import { PrismaService } from '../prisma/prisma.service';
import type { CreatePhoneBookingDto, OpenRangeDto, OwnerCourtDto, OwnerDiscountDto, RulePriceDto, ToggleSlotDto } from './dto/rental.dto';
import { RentalBookingService, isOverdue } from './rental-booking.service';
import { ALIVE_STATUSES, OPEN_STATUSES, adStateOf, bookingNo, carve, deadlinesFor, planPriceRange, rulesOn, slotsOn } from './rental-rules';
import {
  BOOKING_INCLUDE,
  bad,
  conflict,
  dateOnly,
  insertPhoneBookings,
  lockCourt, lockCourts,
  notFound,
  promoteWaiting,
  toDate,
  type BookingRow,
  type Tx,
} from './rental-shared';

const DAY_MS = 86_400_000;
/** 시간표에 항상 보여 주는 첫 줄(06:00). 더 이른 시간에 열어 둔 칸은 따로 붙는다. */
const GRID_FROM_MINUTE = 360;

const ownedCourtsInclude = {
  where: { deletedAt: null },
  orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  include: { openTimes: { where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] } },
};

type OwnedVenue = Prisma.V1VenueGetPayload<{ include: { courts: { include: { openTimes: true } } } }>;
type OpenTimeRow = Prisma.V1VenueOpenTimeGetPayload<object>;

/** 구장주의 관리. 모든 요청은 `venue.ownerUserId` 가 본인인 것만 본다 — 남의 것은 없는 것처럼 404 다. */
@Injectable()
export class RentalOwnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly booking: RentalBookingService,
  ) {}

  async venues(user: V1AuthUser) {
    const rows = await this.prisma.v1Venue.findMany({ where: { ownerUserId: user.id, deletedAt: null }, include: { courts: ownedCourtsInclude }, orderBy: [{ createdAt: 'asc' }] });
    return { items: rows.map(ownerVenueView) };
  }

  /** 오늘부터의 예약과 지난 7일의 요일별 예약률. */
  async bookings(user: V1AuthUser, venueId: string) {
    const venue = await this.ownedVenue(this.prisma, user, venueId);
    const today = kstDayStart(new Date());
    const rows = await this.prisma.v1VenueBooking.findMany({
      where: { court: { venueId }, deletedAt: null, status: { in: [...OPEN_STATUSES] }, startsAt: { gte: today } },
      include: BOOKING_INCLUDE,
      orderBy: [{ startsAt: 'asc' }, { seq: 'asc' }],
      // ponytail: 앞으로의 예약 300건까지만. 넘치면 날짜 범위를 받는다.
      take: 300,
    });
    const past = await this.prisma.v1VenueBooking.findMany({
      where: { court: { venueId }, deletedAt: null, status: 'confirmed', startsAt: { gte: new Date(today.getTime() - 7 * DAY_MS), lt: today } },
      select: { startsAt: true },
    });
    // ponytail: 열어 둔 칸은 지금의 시간표로 센다. 지난주에 시간표를 바꿨다면 비율이 어긋난다.
    const weekdayRates = Array.from({ length: 7 }, (_, i) => {
      const dayStart = today.getTime() - (7 - i) * DAY_MS;
      const date = kstCalendarDate(new Date(dayStart));
      const open = venue.courts.reduce((sum, court) => sum + slotsOn(court.openTimes, court.slotMinutes, date).length, 0);
      const booked = past.filter((b) => b.startsAt.getTime() >= dayStart && b.startsAt.getTime() < dayStart + DAY_MS).length;
      return { date: dateOnly(date)!, weekday: date.getUTCDay(), percent: open ? Math.min(100, Math.round((booked * 100) / open)) : 0 };
    });
    const items = rows.map((row) => ({
      ...ownerBookingView(row),
      waitingCount: rows.filter((o) => o.status === 'waiting' && o.id !== row.id && o.courtId === row.courtId && o.startsAt < row.endsAt && o.endsAt > row.startsAt).length,
    }));
    return { items, weekdayRates };
  }

  approve(user: V1AuthUser, id: string) {
    return this.respond(user, id, 'awaiting_payment');
  }

  reject(user: V1AuthUser, id: string) {
    return this.respond(user, id, 'rejected');
  }

  /** 겹쳤다고 알린다. 구장은 앱 예약을 취소할 수 없다 — 대관한 본인이 취소한다. */
  async notifyOverlap(user: V1AuthUser, id: string) {
    const { row, first } = await this.prisma.$transaction(async (tx) => {
      const current = await this.ownedBooking(tx, user, id);
      if (current.source !== 'app' || current.status !== 'confirmed' || current.startsAt <= new Date()) throw conflict('BOOKING_NOT_CONFIRMED', '앞으로 있을 확정된 앱 예약에만 알릴 수 있어요.');
      if (current.overlapNotifiedAt) return { row: current, first: false };
      return { row: await tx.v1VenueBooking.update({ where: { id }, data: { overlapNotifiedAt: new Date() }, include: BOOKING_INCLUDE }), first: true };
    });
    if (first) await this.booking.notify(row.bookerUserId, 'rental_overlap', row);
    return { booking: ownerBookingView(row) };
  }

  async createPhoneBooking(user: V1AuthUser, dto: CreatePhoneBookingDto) {
    const rows = await this.prisma.$transaction(async (tx) => {
      await lockCourt(tx, dto.courtId);
      const court = await this.ownedCourt(tx, user, dto.courtId);
      return insertPhoneBookings(tx, dto, court, new Date());
    });
    return { bookings: rows.map(ownerBookingView) };
  }

  /** 구장이 넣은 전화 예약만 취소한다. `series` 면 이 날짜와 그 뒤의 반복까지. */
  async cancelPhoneBooking(user: V1AuthUser, id: string, series: boolean) {
    const now = new Date();
    const { count, promoted } = await this.prisma.$transaction(async (tx) => {
      const found = await this.ownedBooking(tx, user, id);
      await lockCourt(tx, found.courtId);
      if (found.source !== 'phone') throw conflict('BOOKING_NOT_PHONE', '전화 예약만 취소할 수 있어요. 앱 예약은 대관한 본인이 취소해요.');
      const where: Prisma.V1VenueBookingWhereInput =
        series && found.seriesId ? { seriesId: found.seriesId, startsAt: { gte: found.startsAt }, status: 'confirmed', deletedAt: null } : { id, status: 'confirmed' };
      const rows = await tx.v1VenueBooking.findMany({ where, include: BOOKING_INCLUDE });
      const promoted: BookingRow[] = [];
      for (const row of rows) {
        await tx.v1VenueBooking.update({ where: { id: row.id }, data: { status: 'cancelled' } });
        promoted.push(...(await promoteWaiting(tx, row, now)));
      }
      return { count: rows.length, promoted };
    });
    await this.booking.notifyPromoted(promoted);
    return { cancelled: count };
  }

  // ── 가격·할인·시간표 ───────────────────────────────────────────────────

  async updateDiscount(user: V1AuthUser, venueId: string, dto: OwnerDiscountDto) {
    await this.ownedVenue(this.prisma, user, venueId);
    await this.prisma.v1Venue.update({
      where: { id: venueId },
      data: { discount24hPercent: dto.discount24hPercent, discount6hPercent: dto.discount6hPercent, minPriceWon: dto.minPriceWon, discountExcludedHours: dto.discountExcludedHours },
    });
    return { venue: ownerVenueView(await this.ownedVenue(this.prisma, user, venueId)) };
  }

  /** 대관 목록 맨 위 광고를 신청한다(7일·30일). 어드민이 승인하면 그때부터 기간이 시작된다. */
  async requestAd(user: V1AuthUser, venueId: string, days: number) {
    const venue = await this.ownedVenue(this.prisma, user, venueId);
    if (venue.status !== 'published') throw conflict('VENUE_NOT_PUBLISHED', '공개한 구장만 광고할 수 있어요.');
    const state = adStateOf(venue, new Date());
    if (state !== 'none') throw conflict('AD_ALREADY', state === 'active' ? '이미 광고 중이에요.' : '이미 신청했어요. 팀밋이 확인하고 있어요.');
    await this.prisma.v1Venue.update({ where: { id: venueId }, data: { adRequestedDays: days, adRequestedAt: new Date() } });
    return { venue: ownerVenueView(await this.ownedVenue(this.prisma, user, venueId)) };
  }

  /** 신청을 거두거나 광고 중이면 지금 멈춘다. */
  async stopAd(user: V1AuthUser, venueId: string) {
    const venue = await this.ownedVenue(this.prisma, user, venueId);
    const now = new Date();
    await this.prisma.v1Venue.update({ where: { id: venueId }, data: { adRequestedDays: null, adRequestedAt: null, ...(adStateOf(venue, now) === 'active' ? { adEndsAt: now } : {}) } });
    return { venue: ownerVenueView(await this.ownedVenue(this.prisma, user, venueId)) };
  }

  async updateCourt(user: V1AuthUser, courtId: string, dto: OwnerCourtDto) {
    await this.ownedCourt(this.prisma, user, courtId);
    await this.prisma.v1VenueCourt.update({ where: { id: courtId }, data: { bookingMode: dto.bookingMode, priceWon: dto.priceWon, discountEnabled: dto.discountEnabled } });
    return { updated: true };
  }

  /** `from` 부터 7일의 시간표. 칸의 상태는 열림·닫힘·앱 예약·전화 예약이다. */
  async week(user: V1AuthUser, courtId: string, from: string) {
    const court = await this.ownedCourt(this.prisma, user, courtId);
    const length = court.slotMinutes;
    const dates = Array.from({ length: 7 }, (_, i) => new Date(toDate(from).getTime() + i * DAY_MS));
    const openByDate = dates.map((date) => slotsOn(court.openTimes, length, date));
    const openStarts = openByDate.flatMap((slots) => slots.map((s) => s.startMinute));
    const offset = openStarts.length ? Math.min(...openStarts) % length : 0;
    const grid: number[] = [];
    for (let start = Math.ceil((GRID_FROM_MINUTE - offset) / length) * length + offset; start + length <= 1440; start += length) grid.push(start);
    const rows = [...new Set([...grid, ...openStarts])].sort((a, b) => a - b);
    const bookings = await this.prisma.v1VenueBooking.findMany({
      where: { courtId, deletedAt: null, status: { in: [...ALIVE_STATUSES] }, startsAt: { lt: new Date(kstDayStart(dates[6]).getTime() + DAY_MS) }, endsAt: { gt: kstDayStart(dates[0]) } },
      include: BOOKING_INCLUDE,
    });
    const days = dates.map((date, i) => ({
      date: dateOnly(date)!,
      weekday: date.getUTCDay(),
      cells: rows.map((startMinute) => {
        const startsAt = new Date(kstDayStart(date).getTime() + startMinute * 60_000);
        const endsAt = new Date(startsAt.getTime() + length * 60_000);
        const taken = bookings.find((b) => b.startsAt < endsAt && b.endsAt > startsAt);
        const open = openByDate[i].find((s) => s.startMinute === startMinute);
        return {
          startMinute,
          state: taken ? (taken.source === 'phone' ? 'phone' : 'booked') : open ? 'open' : 'closed',
          priceWon: open ? (open.priceWon ?? court.priceWon) : null,
          // 이 날짜에만 더 연 칸인지 — 화면이 「매주」와 「이 날만」을 구분해 닫는다.
          fromDate: court.openTimes.some((t) => t.kind === 'date' && dateOnly(t.date) === dateOnly(date) && t.startMinute <= startMinute && t.endMinute >= startMinute + length),
          bookingId: taken?.id ?? null,
          guestName: taken?.source === 'phone' ? taken.guestName : null,
        };
      }),
    }));
    return { courtId, slotMinutes: length, rows, days };
  }

  /** 시간표의 칸 하나를 열거나 닫는다. 이미 잡힌 예약은 그대로다. */
  async toggleSlot(user: V1AuthUser, courtId: string, dto: ToggleSlotDto) {
    await this.prisma.$transaction(async (tx) => {
      await lockCourt(tx, courtId);
      const court = await this.ownedCourt(tx, user, courtId);
      const end = dto.startMinute + court.slotMinutes;
      if (end > 1440) throw bad('OPEN_TIME_RANGE', '자정을 넘기는 시간은 열 수 없어요.');
      const date = toDate(dto.date);
      const covering = rulesOn(court.openTimes.filter((t) => t.kind === dto.repeat), date).filter(
        (r) => r.startMinute <= dto.startMinute && r.endMinute >= end && (dto.startMinute - r.startMinute) % court.slotMinutes === 0,
      );
      for (const rule of covering) await this.carveRule(tx, rule, dto.startMinute, end, court.slotMinutes);
      if (covering.length) return;
      await tx.v1VenueOpenTime.create({
        data: { courtId, kind: dto.repeat, weekday: dto.repeat === 'weekly' ? date.getUTCDay() : null, date: dto.repeat === 'date' ? date : null, startMinute: dto.startMinute, endMinute: end },
      });
    });
    return { updated: true };
  }

  /** 고른 요일들의 [시작, 끝) 을 이 가격으로 연다. 겹치던 매주 규칙은 그 부분을 덜어낸다. */
  async openRange(user: V1AuthUser, courtId: string, dto: OpenRangeDto) {
    if (dto.endMinute <= dto.startMinute) throw bad('OPEN_TIME_RANGE', '끝나는 시각은 시작 시각보다 늦어야 해요.');
    await this.prisma.$transaction(async (tx) => {
      const court = await this.ownedCourt(tx, user, courtId);
      const ids = dto.allCourts ? (await this.ownedVenue(tx, user, court.venueId)).courts.map((c) => c.id) : [courtId];
      await lockCourts(tx, ids);
      // 잠근 뒤에 대상 코트·규칙을 한 번에 읽고, 변경분을 모아 updateMany + createMany 2회로 커밋한다.
      const targets = await tx.v1VenueCourt.findMany({
        where: { id: { in: ids }, deletedAt: null, venue: { ownerUserId: user.id, deletedAt: null } },
        include: { openTimes: ownedCourtsInclude.include.openTimes },
      });
      if (targets.length !== ids.length) throw notFound('COURT_NOT_FOUND', '코트를 찾을 수 없어요.');

      for (const target of targets) {
        if (dto.endMinute - dto.startMinute < target.slotMinutes) {
          throw bad('OPEN_TIME_RANGE', `${target.name}은(는) 한 번에 ${target.slotMinutes}분이라 그보다 길게 골라 주세요.`);
        }
      }

      const uniqueWeekdays = Array.from(new Set(dto.weekdays));
      const toDeleteIds: string[] = [];
      const toCreateRows: Prisma.V1VenueOpenTimeCreateManyInput[] = [];

      for (const target of targets) {
        for (const weekday of uniqueWeekdays) {
          const weekly = target.openTimes.filter((t) => t.kind === 'weekly' && t.weekday === weekday);
          const plan = planPriceRange(weekly, dto.startMinute, dto.endMinute, target.slotMinutes);
          for (const { id: ruleId, pieces } of plan.replace) {
            const rule = weekly.find((t) => t.id === ruleId)!;
            toDeleteIds.push(rule.id);
            for (const { startMinute, endMinute, priced } of pieces) {
              toCreateRows.push({
                courtId: target.id,
                kind: 'weekly',
                weekday,
                validFrom: rule.validFrom,
                validUntil: rule.validUntil,
                startMinute,
                endMinute,
                priceWon: priced ? dto.priceWon : rule.priceWon,
              });
            }
          }
          for (const { startMinute, endMinute } of plan.open) {
            toCreateRows.push({
              courtId: target.id,
              kind: 'weekly',
              weekday,
              startMinute,
              endMinute,
              priceWon: dto.priceWon,
            });
          }
        }
      }

      if (toDeleteIds.length > 0) {
        await tx.v1VenueOpenTime.updateMany({
          where: { id: { in: toDeleteIds } },
          data: { deletedAt: new Date() },
        });
      }
      if (toCreateRows.length > 0) {
        await tx.v1VenueOpenTime.createMany({ data: toCreateRows });
      }
    });
    return { updated: true };
  }

  /** 시간대별 가격을 고치거나(`priceWon`) 지워서 기본 대관료로 돌린다(null). */
  async updateRulePrice(user: V1AuthUser, dto: RulePriceDto) {
    const result = await this.prisma.v1VenueOpenTime.updateMany({
      where: { id: { in: dto.openTimeIds }, deletedAt: null, court: { deletedAt: null, venue: { ownerUserId: user.id, deletedAt: null } } },
      data: { priceWon: dto.priceWon },
    });
    if (result.count === 0) throw notFound('OPEN_TIME_NOT_FOUND', '여는 시간을 찾을 수 없어요.');
    return { updated: true };
  }

  /** 이 코트의 매주 여는 시간과 가격을 같은 구장의 다른 코트에 그대로 옮긴다. */
  async copyPrices(user: V1AuthUser, courtId: string) {
    const copied = await this.prisma.$transaction(async (tx) => {
      const { venueId } = await this.ownedCourt(tx, user, courtId);
      const courts = (await this.ownedVenue(tx, user, venueId)).courts;
      await lockCourts(tx, courts.map((c) => c.id));
      const source = await this.ownedCourt(tx, user, courtId);
      const others = courts.filter((c) => c.id !== courtId);
      const weekly = source.openTimes.filter((t) => t.kind === 'weekly');
      for (const court of others) {
        await tx.v1VenueOpenTime.updateMany({ where: { courtId: court.id, kind: 'weekly', deletedAt: null }, data: { deletedAt: new Date() } });
        await tx.v1VenueOpenTime.createMany({
          data: weekly.map((t) => ({ courtId: court.id, kind: t.kind, weekday: t.weekday, startMinute: t.startMinute, endMinute: t.endMinute, validFrom: t.validFrom, validUntil: t.validUntil, priceWon: t.priceWon })),
        });
        await tx.v1VenueCourt.update({ where: { id: court.id }, data: { priceWon: source.priceWon } });
      }
      return others.length;
    });
    return { copied };
  }

  // ── 안쪽 도우미 ────────────────────────────────────────────────────────

  private async respond(user: V1AuthUser, id: string, to: 'awaiting_payment' | 'rejected') {
    const now = new Date();
    const { row, promoted } = await this.prisma.$transaction(async (tx) => {
      const found = await this.ownedBooking(tx, user, id);
      await lockCourt(tx, found.courtId);
      const current = await this.ownedBooking(tx, user, id);
      if (current.status !== 'requested') throw conflict('BOOKING_NOT_REQUESTED', '이미 처리됐거나 끝난 요청이에요.');
      if (isOverdue(current, now)) throw conflict('BOOKING_EXPIRED', '답할 수 있는 시간이 지났어요.');
      const row = await tx.v1VenueBooking.update({ where: { id }, data: { status: to, ...deadlinesFor(to, now, current.startsAt, current) }, include: BOOKING_INCLUDE });
      return { row, promoted: to === 'rejected' ? await promoteWaiting(tx, row, now) : [] };
    });
    await this.booking.notify(row.bookerUserId, to === 'rejected' ? 'rental_rejected' : 'rental_approved', row);
    await this.booking.notifyPromoted(promoted);
    return { booking: ownerBookingView(row) };
  }

  private async carveRule(tx: Tx, rule: OpenTimeRow, from: number, to: number, slotMinutes: number) {
    const pieces = carve(rule, from, to, slotMinutes);
    if (!pieces) return;
    await tx.v1VenueOpenTime.update({ where: { id: rule.id }, data: { deletedAt: new Date() } });
    const { courtId, kind, weekday, date, validFrom, validUntil, priceWon } = rule;
    for (const piece of pieces) await tx.v1VenueOpenTime.create({ data: { courtId, kind, weekday, date, validFrom, validUntil, priceWon, ...piece } });
  }

  private async ownedVenue(tx: Tx | PrismaService, user: V1AuthUser, id: string) {
    const row = await tx.v1Venue.findFirst({ where: { id, ownerUserId: user.id, deletedAt: null }, include: { courts: ownedCourtsInclude } });
    if (!row) throw notFound('VENUE_NOT_FOUND', '구장을 찾을 수 없어요.');
    return row;
  }

  private async ownedCourt(tx: Tx | PrismaService, user: V1AuthUser, id: string) {
    const row = await tx.v1VenueCourt.findFirst({
      where: { id, deletedAt: null, venue: { ownerUserId: user.id, deletedAt: null } },
      include: { openTimes: ownedCourtsInclude.include.openTimes },
    });
    if (!row) throw notFound('COURT_NOT_FOUND', '코트를 찾을 수 없어요.');
    return row;
  }

  private async ownedBooking(tx: Tx | PrismaService, user: V1AuthUser, id: string) {
    const row = await tx.v1VenueBooking.findFirst({ where: { id, deletedAt: null, court: { venue: { ownerUserId: user.id } } }, include: BOOKING_INCLUDE });
    if (!row) throw notFound('BOOKING_NOT_FOUND', '예약을 찾을 수 없어요.');
    return row;
  }
}

function ownerVenueView(row: OwnedVenue) {
  const today = dateOnly(kstCalendarDate(new Date()))!;
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    status: row.status,
    discount24hPercent: row.discount24hPercent,
    discount6hPercent: row.discount6hPercent,
    minPriceWon: row.minPriceWon,
    discountExcludedHours: row.discountExcludedHours,
    ad: { state: adStateOf(row, new Date()), requestedDays: row.adRequestedDays, startsAt: row.adStartsAt?.toISOString() ?? null, endsAt: row.adEndsAt?.toISOString() ?? null },
    // 칸이 시작하는 시(時). 할인할 시간을 고를 때 여는 시간만 보여 준다.
    openHours: [...new Set(row.courts.flatMap((c) => c.openTimes
      .filter((t) => (t.kind === 'date' ? dateOnly(t.date)! >= today : !t.validUntil || dateOnly(t.validUntil)! >= today))
      .flatMap((t) => Array.from({ length: Math.floor((t.endMinute - t.startMinute) / c.slotMinutes) }, (_, i) => Math.floor((t.startMinute + i * c.slotMinutes) / 60)))))].sort((a, b) => a - b),
    courts: row.courts.map((c) => ({
      id: c.id,
      name: c.name,
      slotMinutes: c.slotMinutes,
      priceWon: c.priceWon,
      bookingMode: c.bookingMode,
      discountEnabled: c.discountEnabled,
      priceRules: c.openTimes
        .filter((t) => t.kind === 'weekly' && t.priceWon !== null && (!t.validUntil || dateOnly(t.validUntil)! >= today))
        .map((t) => ({ id: t.id, weekday: t.weekday!, startMinute: t.startMinute, endMinute: t.endMinute, priceWon: t.priceWon! })),
    })),
  };
}

/** 구장주에게 보이는 예약. 앱 이용자는 신청할 때 동의한 실명·휴대전화 번호가 함께 간다. */
export function ownerBookingView(row: BookingRow) {
  const profile = row.booker?.profile;
  return {
    id: row.id,
    bookingNo: bookingNo(row.seq),
    status: row.status,
    source: row.source,
    court: { id: row.court.id, name: row.court.name },
    // 탈퇴 회원은 displayName('탈퇴 회원')만 남긴다. 탈퇴 처리가 nickname 을 내부 식별자로 덮는다.
    bookerName: (profile?.deletedAt ? profile.displayName : (profile?.realName ?? profile?.displayName ?? profile?.nickname)) ?? null,
    bookerPhone: profile?.deletedAt ? null : (row.booker?.phone ?? null),
    teamName: row.team?.name ?? null,
    guest: row.source === 'phone' ? { name: row.guestName, phone: row.guestPhone, memo: row.memo } : null,
    seriesId: row.seriesId,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    amountWon: row.amountWon,
    respondByAt: row.respondByAt?.toISOString() ?? null,
    payByAt: row.payByAt?.toISOString() ?? null,
    overlapNotifiedAt: row.overlapNotifiedAt?.toISOString() ?? null,
  };
}
