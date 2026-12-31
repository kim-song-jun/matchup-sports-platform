import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { kstCalendarDate, kstDayStart } from '../common/kst-datetime';
import type { CreatePhoneBookingDto } from './dto/rental.dto';
import { ALIVE_STATUSES, OPEN_STATUSES, deadlinesFor, quotePrice, slotsOn, weeklyStarts, type DiscountRule, type OpenTimeRule } from './rental-rules';

/** 이용자·구장주·어드민·기한 만료 작업이 함께 쓰는 DB 도우미. 권한 확인은 부르는 쪽이 한다. */

export type Tx = Prisma.TransactionClient;

export const bad = (code: string, message: string) => new BadRequestException({ code, message });
export const conflict = (code: string, message: string) => new ConflictException({ code, message });
export const notFound = (code: string, message: string) => new NotFoundException({ code, message });

export const rentalEnabled = () => process.env.V1_RENTAL_ENABLED === 'true';

export const toDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
export const dateOnly = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
export const blank = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);
export const nameOf = (u: { profile: { nickname: string | null; displayName: string | null } | null }) => u.profile?.displayName ?? u.profile?.nickname ?? null;

export const BOOKING_INCLUDE = {
  court: {
    select: {
      id: true,
      name: true,
      slotMinutes: true,
      bookingMode: true,
      venue: { select: { id: true, name: true, address: true, phone: true, latitude: true, longitude: true, photoUrls: true, ownerUserId: true } },
    },
  },
  booker: { select: { id: true, phone: true, profile: { select: { nickname: true, displayName: true, realName: true, deletedAt: true } } } },
  team: { select: { id: true, name: true } },
  review: { select: { tags: true } },
} satisfies Prisma.V1VenueBookingInclude;

export type BookingRow = Prisma.V1VenueBookingGetPayload<{ include: typeof BOOKING_INCLUDE }>;

/** 같은 코트의 겹침 판단은 한 번에 하나씩만 한다. */
export async function lockCourt(tx: Tx, courtId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`venue-court:${courtId}`}, 0))`;
}

/** 여러 코트를 함께 잠글 때는 id 순서를 고정해 서로 기다리는 일이 없게 한다. */
export async function lockCourts(tx: Tx, courtIds: string[]) {
  for (const id of [...courtIds].sort((a, b) => a.localeCompare(b))) await lockCourt(tx, id);
}

export function findClash(tx: Tx, courtId: string, startsAt: Date, endsAt: Date, exceptId?: string) {
  return tx.v1VenueBooking.findFirst({
    where: { courtId, deletedAt: null, status: { in: [...ALIVE_STATUSES] }, startsAt: { lt: endsAt }, endsAt: { gt: startsAt }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
}

export async function loadCourtWithVenue(tx: Tx, id: string) {
  const row = await tx.v1VenueCourt.findFirst({
    where: { id, deletedAt: null, venue: { deletedAt: null } },
    // 같은 칸에 가격이 다른 규칙이 겹치면 나중에 만든 규칙이 이기므로, 읽는 순서를 만든 순서로 고정한다.
    include: { openTimes: { where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }, venue: true },
  });
  if (!row) throw notFound('COURT_NOT_FOUND', '코트를 찾을 수 없어요.');
  return row;
}

export function discountRuleOf(
  venue: { discount24hPercent: number; discount6hPercent: number; minPriceWon: number | null; discountExcludedHours: number[] },
  court: { discountEnabled: boolean },
): DiscountRule {
  return { enabled: court.discountEnabled, discount24hPercent: venue.discount24hPercent, discount6hPercent: venue.discount6hPercent, minPriceWon: venue.minPriceWon, excludedHours: venue.discountExcludedHours };
}

/** 그날의 칸마다 상태(빈 시간·예약됨·지남)와 지금 신청할 때의 가격. */
export function slotViews(
  court: { openTimes: readonly OpenTimeRule[]; slotMinutes: number; priceWon: number; discountEnabled: boolean },
  venue: Parameters<typeof discountRuleOf>[0],
  date: Date,
  busy: readonly { startsAt: Date; endsAt: Date }[],
  now: Date,
) {
  const dayStart = kstDayStart(date).getTime();
  const rule = discountRuleOf(venue, court);
  return slotsOn(court.openTimes, court.slotMinutes, date).map((slot) => {
    const startsAt = new Date(dayStart + slot.startMinute * 60_000);
    const endsAt = new Date(dayStart + slot.endMinute * 60_000);
    const taken = busy.some((b) => b.startsAt < endsAt && b.endsAt > startsAt);
    const state: 'booked' | 'past' | 'free' = taken ? 'booked' : startsAt <= now ? 'past' : 'free';
    return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), state, ...quotePrice(slot.priceWon ?? court.priceWon, startsAt, now, rule) };
  });
}

/**
 * 시간이 비었을 때 기다리던 예약에 차례를 넘긴다. 코트 잠금을 잡은 트랜잭션 안에서 부른다.
 * 먼저 신청한 순서대로, 다른 예약과 겹치지 않고 아직 시작하지 않은 것만 올린다.
 */
export async function promoteWaiting(tx: Tx, freed: { courtId: string; startsAt: Date; endsAt: Date }, now: Date): Promise<BookingRow[]> {
  const waiting = await tx.v1VenueBooking.findMany({
    where: { courtId: freed.courtId, deletedAt: null, status: 'waiting', startsAt: { lt: freed.endsAt, gt: now }, endsAt: { gt: freed.startsAt } },
    include: BOOKING_INCLUDE,
    orderBy: { seq: 'asc' },
  });
  const promoted: BookingRow[] = [];
  for (const row of waiting) {
    if (await findClash(tx, row.courtId, row.startsAt, row.endsAt)) continue;
    const status = row.court.bookingMode === 'instant' ? 'awaiting_payment' : 'requested';
    promoted.push(await tx.v1VenueBooking.update({ where: { id: row.id }, data: { status, ...deadlinesFor(status, now, row.startsAt) }, include: BOOKING_INCLUDE }));
  }
  return promoted;
}

/**
 * 전화로 받은 예약을 바로 확정으로 넣는다. 돈은 구장이 직접 받으므로 금액은 0원이다.
 * 앱 예약이나 기다리는 신청이 하루라도 있으면 전부 넣지 않는다 — 구장이 앱 예약을 밀어낼 수 없다.
 */
export async function insertPhoneBookings(tx: Tx, dto: CreatePhoneBookingDto, court: { id: string; slotMinutes: number }, now: Date): Promise<BookingRow[]> {
  const weeks = dto.repeatWeeks ?? 1;
  const starts = weeklyStarts(new Date(dto.startsAt), weeks);
  if (starts[0] <= now) throw bad('BOOKING_IN_THE_PAST', '이미 지난 시간은 예약할 수 없어요.');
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
    created.push(
      await tx.v1VenueBooking.create({
        data: { courtId: court.id, source: 'phone', guestName: dto.guestName, guestPhone: blank(dto.guestPhone), memo: blank(dto.memo), seriesId, startsAt, endsAt: new Date(startsAt.getTime() + length), status: 'confirmed', baseAmountWon: 0, amountWon: 0 },
        include: BOOKING_INCLUDE,
      }),
    );
  }
  return created;
}
