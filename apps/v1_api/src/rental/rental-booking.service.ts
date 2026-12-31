import { Injectable, Logger } from '@nestjs/common';
import { V1AuthUser } from '../auth/v1-auth-user';
import { kstDayStart } from '../common/kst-datetime';
import { NotificationsService, type NotificationEventType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { UserCreateBookingDto } from './dto/rental.dto';
import { ALIVE_STATUSES, OPEN_STATUSES, bookingNo, canReviewBooking, canTransition, deadlinesFor, findOpenSlot, isAdActive, isAlive, quotePrice, tallyReviewTags, type BookingStatus } from './rental-rules';
import {
  BOOKING_INCLUDE,
  bad,
  conflict,
  discountRuleOf,
  findClash,
  loadCourtWithVenue,
  lockCourt,
  notFound,
  promoteWaiting,
  slotViews,
  toDate,
  type BookingRow,
  type Tx,
} from './rental-shared';

/** 한 사람이 동시에 잡아 둘 수 있는 확정 전 신청 수. 결제 없이 빈 시간을 전부 막는 일을 줄인다. */
export const MAX_PENDING_BOOKINGS = 3;
const PENDING_STATUSES: BookingStatus[] = ['waiting', 'requested', 'awaiting_payment'];
const EXPIRY_BATCH_SIZE = 50;

/** 공개 목록·상세에서 쓰는 코트와 여는 시간. 지운 것은 뺀다. */
const PUBLIC_COURTS = {
  where: { deletedAt: null },
  orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  include: { openTimes: { where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] } },
};

const whenText = (at: Date) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(at);

/** 상태가 기한을 넘겼는가. 기다리던 예약은 시작 시각이 지나면 끝난다. */
export function isOverdue(row: { status: string; respondByAt: Date | null; payByAt: Date | null; startsAt: Date }, now: Date): boolean {
  if (row.status === 'requested') return !!row.respondByAt && row.respondByAt <= now;
  if (row.status === 'awaiting_payment') return !!row.payByAt && row.payByAt <= now;
  return row.status === 'waiting' && row.startsAt <= now;
}

/** 이용자의 대관. 알림과 기한 만료까지 여기에 모아 구장주·어드민·워커가 같이 쓴다. */
@Injectable()
export class RentalBookingService {
  private readonly logger = new Logger(RentalBookingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── 구장 ───────────────────────────────────────────────────────────────

  /** 그날 빈 시간을 모든 공개 구장에서 모아 시작 시각 순으로 준다. */
  async freeSlots(dateText: string) {
    const date = toDate(dateText);
    const venues = await this.prisma.v1Venue.findMany({ where: { deletedAt: null, status: 'published' }, include: { courts: PUBLIC_COURTS } });
    const busy = await this.busyOn(date, venues.flatMap((v) => v.courts.map((c) => c.id)));
    const now = new Date();
    const items = venues.flatMap((venue) =>
      venue.courts.flatMap((court) =>
        slotViews(court, venue, date, busy.filter((b) => b.courtId === court.id), now)
          .filter((slot) => slot.state === 'free')
          .map((slot) => ({
            venue: { id: venue.id, name: venue.name, address: venue.address, latitude: venue.latitude, longitude: venue.longitude, photoUrl: venue.photoUrls[0] ?? null, amenities: venue.amenities, isAd: isAdActive(venue, now) },
            court: { id: court.id, name: court.name, format: court.format, slotMinutes: court.slotMinutes, indoor: court.indoor },
            ...slot,
          })),
      ),
    );
    items.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.venue.name.localeCompare(b.venue.name) || a.court.name.localeCompare(b.court.name));
    return { date: dateText, items };
  }

  /** 공개 상세. 구장주 정보는 내보내지 않는다. */
  async venue(id: string) {
    const row = await this.publishedVenue(id);
    const reviews = await this.prisma.v1VenueReview.findMany({ where: { venueId: id }, select: { tags: true }, orderBy: { createdAt: 'desc' }, take: 1000 });
    return {
      venue: {
        id: row.id,
        name: row.name,
        phone: row.phone,
        address: row.address,
        latitude: row.latitude,
        longitude: row.longitude,
        photoUrls: row.photoUrls,
        parkingSpaces: row.parkingSpaces,
        parkingFee: row.parkingFee,
        parkingNote: row.parkingNote,
        nearbyStation: row.nearbyStation,
        nearbyParking: row.nearbyParking,
        isAd: isAdActive(row, new Date()),
        reviews: { count: reviews.length, tags: tallyReviewTags(reviews).slice(0, 6) },
        amenities: row.amenities,
        usageRules: row.usageRules,
        infoCheckedOn: row.infoCheckedOn?.toISOString().slice(0, 10) ?? null,
        courts: row.courts.map((c) => ({ id: c.id, name: c.name, sizeLabel: c.sizeLabel, format: c.format, indoor: c.indoor, floor: c.floor, slotMinutes: c.slotMinutes, priceWon: c.priceWon, bookingMode: c.bookingMode })),
      },
    };
  }

  async venueSlots(id: string, dateText: string) {
    const venue = await this.publishedVenue(id);
    const date = toDate(dateText);
    const busy = await this.busyOn(date, venue.courts.map((c) => c.id));
    const now = new Date();
    return { date: dateText, courts: venue.courts.map((court) => ({ courtId: court.id, slots: slotViews(court, venue, date, busy.filter((b) => b.courtId === court.id), now) })) };
  }

  // ── 내 예약 ────────────────────────────────────────────────────────────

  async list(user: V1AuthUser) {
    const rows = await this.prisma.v1VenueBooking.findMany({ where: { bookerUserId: user.id, source: 'app', deletedAt: null }, include: BOOKING_INCLUDE, orderBy: [{ startsAt: 'desc' }, { seq: 'desc' }], take: 100 });
    return { items: rows.map((row) => userBookingView(row)) };
  }

  async get(user: V1AuthUser, id: string) {
    const row = await this.mine(this.prisma, user, id);
    const waitingAhead =
      row.status === 'waiting'
        ? await this.prisma.v1VenueBooking.count({
            where: { courtId: row.courtId, deletedAt: null, id: { not: row.id }, startsAt: { lt: row.endsAt }, endsAt: { gt: row.startsAt }, OR: [{ status: { in: [...ALIVE_STATUSES] } }, { status: 'waiting', seq: { lt: row.seq } }] },
          })
        : null;
    return { booking: userBookingView(row, waitingAhead) };
  }

  /**
   * 예약 신청. 바로 예약 코트는 결제 대기, 확인 코트는 구장 확인 중, 다른 신청이 시간을 잡고 있으면 순서 대기가 된다.
   * 같은 사람이 같은 칸을 다시 신청하면 이미 있는 신청을 돌려준다(두 번 눌러도 한 건).
   */
  async create(user: V1AuthUser, dto: Omit<UserCreateBookingDto, 'shareContactConsent'>) {
    const startsAt = new Date(dto.startsAt);
    const now = new Date();
    const { row, created } = await this.prisma.$transaction(async (tx) => {
      await lockCourt(tx, dto.courtId);
      const court = await loadCourtWithVenue(tx, dto.courtId);
      if (court.venue.status !== 'published') throw notFound('COURT_NOT_FOUND', '코트를 찾을 수 없어요.');
      if (dto.teamId) await this.assertCanBookFor(tx, dto.teamId, user.id);
      const existing = await tx.v1VenueBooking.findFirst({ where: { bookerUserId: user.id, courtId: court.id, startsAt, deletedAt: null, status: { in: [...OPEN_STATUSES] } }, include: BOOKING_INCLUDE });
      if (existing) return { row: existing, created: false };
      if (startsAt <= now) throw bad('BOOKING_IN_THE_PAST', '이미 지난 시간은 예약할 수 없어요.');
      const endsAt = new Date(startsAt.getTime() + court.slotMinutes * 60_000);
      const slot = findOpenSlot(court.openTimes, court.slotMinutes, startsAt, endsAt);
      if (!slot) throw bad('SLOT_NOT_OPEN', '열려 있지 않은 시간이에요.');
      const clash = await findClash(tx, court.id, startsAt, endsAt);
      if (clash) {
        const taken = await tx.v1VenueBooking.findUnique({ where: { id: clash.id }, select: { status: true } });
        if (taken?.status === 'confirmed') throw conflict('BOOKING_TIME_TAKEN', '방금 다른 예약이 확정됐어요. 다른 시간을 골라 주세요.');
      }
      const pending = await tx.v1VenueBooking.count({ where: { bookerUserId: user.id, deletedAt: null, status: { in: PENDING_STATUSES } } });
      if (pending >= MAX_PENDING_BOOKINGS) throw conflict('BOOKING_LIMIT', `확정 전인 신청은 ${MAX_PENDING_BOOKINGS}건까지예요. 먼저 결제하거나 취소해 주세요.`);
      const status: BookingStatus = clash ? 'waiting' : court.bookingMode === 'instant' ? 'awaiting_payment' : 'requested';
      const saved = await tx.v1VenueBooking.create({
        data: {
          courtId: court.id,
          bookerUserId: user.id,
          teamId: dto.teamId ?? null,
          startsAt,
          endsAt,
          status,
          ...quotePrice(slot.priceWon ?? court.priceWon, startsAt, now, discountRuleOf(court.venue, court)),
          ...deadlinesFor(status, now, startsAt),
        },
        include: BOOKING_INCLUDE,
      });
      return { row: saved, created: true };
    });
    if (created && row.status === 'requested') await this.notify(row.court.venue.ownerUserId, 'rental_request_received', row);
    return { booking: userBookingView(row) };
  }

  /** 「결제하기」. 돈은 받지 않고 기한 안이면 바로 확정한다. */
  async pay(user: V1AuthUser, id: string) {
    const { row, confirmed } = await this.prisma.$transaction(async (tx) => {
      const found = await this.mine(tx, user, id);
      await lockCourt(tx, found.courtId);
      const current = await this.mine(tx, user, id);
      if (current.status === 'confirmed') return { row: current, confirmed: false };
      if (current.status !== 'awaiting_payment') throw conflict('BOOKING_NOT_PAYABLE', '지금은 결제할 수 없는 예약이에요.');
      if (isOverdue(current, new Date())) throw conflict('BOOKING_EXPIRED', '시간이 지나 신청이 끝났어요. 다시 신청해 주세요.');
      return { row: await tx.v1VenueBooking.update({ where: { id }, data: { status: 'confirmed' }, include: BOOKING_INCLUDE }), confirmed: true };
    });
    if (confirmed) await this.notify(row.court.venue.ownerUserId, 'rental_booking_confirmed', row);
    return { booking: userBookingView(row) };
  }

  /** 대관한 본인의 취소. 이미 시작한 예약은 못 지운다. */
  async cancel(user: V1AuthUser, id: string) {
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const found = await this.mine(tx, user, id);
      await lockCourt(tx, found.courtId);
      const current = await this.mine(tx, user, id);
      const from = current.status as BookingStatus;
      if (from === 'cancelled') return { row: current, from, promoted: [] };
      if (!canTransition(from, 'cancelled')) throw conflict('BOOKING_NOT_CANCELLABLE', '취소할 수 없는 예약이에요.');
      if (current.startsAt <= now) throw conflict('BOOKING_STARTED', '이미 시작한 예약은 취소할 수 없어요.');
      const row = await tx.v1VenueBooking.update({ where: { id }, data: { status: 'cancelled', overlapNotifiedAt: null }, include: BOOKING_INCLUDE });
      return { row, from, promoted: isAlive(from) ? await promoteWaiting(tx, row, now) : [] };
    });
    // 구장주에게는 알고 있던 예약(확인 요청·확정)이 사라진 것만 알린다.
    if (result.from === 'requested' || result.from === 'confirmed') await this.notify(result.row.court.venue.ownerUserId, 'rental_booking_withdrawn', result.row);
    await this.notifyPromoted(result.promoted);
    return { booking: userBookingView(result.row) };
  }

  // ── 기한 만료 ──────────────────────────────────────────────────────────

  /** 답·결제 기한을 넘긴 신청을 끝내고 기다리던 신청에 차례를 넘긴다. 워커가 1분마다 부른다. */
  async expireDue(now: Date): Promise<number> {
    const due = await this.prisma.v1VenueBooking.findMany({
      where: { deletedAt: null, OR: [{ status: 'requested', respondByAt: { lte: now } }, { status: 'awaiting_payment', payByAt: { lte: now } }, { status: 'waiting', startsAt: { lte: now } }] },
      select: { id: true, courtId: true },
      orderBy: { seq: 'asc' },
      take: EXPIRY_BATCH_SIZE,
    });
    let expired = 0;
    for (const { id, courtId } of due) {
      const result = await this.prisma.$transaction(async (tx) => {
        await lockCourt(tx, courtId);
        const row = await tx.v1VenueBooking.findFirst({ where: { id, deletedAt: null }, include: BOOKING_INCLUDE });
        if (!row || !isOverdue(row, now)) return null;
        const saved = await tx.v1VenueBooking.update({ where: { id }, data: { status: 'expired' }, include: BOOKING_INCLUDE });
        return { saved, promoted: isAlive(row.status as BookingStatus) ? await promoteWaiting(tx, saved, now) : [] };
      });
      if (!result) continue;
      expired += 1;
      await this.notify(result.saved.bookerUserId, 'rental_expired', result.saved);
      await this.notifyPromoted(result.promoted);
    }
    return expired;
  }

  // ── 알림 ───────────────────────────────────────────────────────────────

  async notifyPromoted(rows: BookingRow[]) {
    for (const row of rows) {
      await this.notify(row.bookerUserId, 'rental_turn', row);
      if (row.status === 'requested') await this.notify(row.court.venue.ownerUserId, 'rental_request_received', row);
    }
  }

  /** 알림은 예약 저장이 끝난 뒤에 보낸다. 실패해도 예약은 그대로다. */
  async notify(userId: string | null, type: NotificationEventType, row: BookingRow) {
    if (!userId) return;
    try {
      await this.notifications.emitNotification(userId, type, row.id, `${row.court.venue.name} ${row.court.name} · ${whenText(row.startsAt)}`, { businessKey: `${type}:${row.id}` });
    } catch (err) {
      this.logger.warn({ type, bookingId: row.id, err }, '대관 알림을 보내지 못했어요');
    }
  }

  // ── 안쪽 도우미 ────────────────────────────────────────────────────────

  private async publishedVenue(id: string) {
    const row = await this.prisma.v1Venue.findFirst({ where: { id, deletedAt: null, status: 'published' }, include: { courts: PUBLIC_COURTS } });
    if (!row) throw notFound('VENUE_NOT_FOUND', '구장을 찾을 수 없어요.');
    return row;
  }

  private busyOn(date: Date, courtIds: string[]) {
    const dayStart = kstDayStart(date).getTime();
    return this.prisma.v1VenueBooking.findMany({
      where: { courtId: { in: courtIds }, deletedAt: null, status: { in: [...ALIVE_STATUSES] }, startsAt: { lt: new Date(dayStart + 86_400_000) }, endsAt: { gt: new Date(dayStart) } },
      select: { courtId: true, startsAt: true, endsAt: true },
    });
  }

  /** 남의 예약은 있는지도 알려 주지 않는다. */
  private async mine(tx: Tx | PrismaService, user: V1AuthUser, id: string) {
    const row = await tx.v1VenueBooking.findFirst({ where: { id, bookerUserId: user.id, source: 'app', deletedAt: null }, include: BOOKING_INCLUDE });
    if (!row) throw notFound('BOOKING_NOT_FOUND', '예약을 찾을 수 없어요.');
    return row;
  }

  /** 팀 이름으로 대관하려면 그 팀의 팀장이나 매니저여야 한다. */
  private async assertCanBookFor(tx: Tx, teamId: string, userId: string) {
    const member = await tx.v1TeamMembership.findFirst({ where: { teamId, userId, status: 'active', role: { in: ['owner', 'manager'] }, team: { deletedAt: null } }, select: { id: true } });
    if (!member) throw bad('TEAM_BOOKING_NOT_ALLOWED', '팀장이나 매니저만 팀으로 대관할 수 있어요.');
  }
}

export function userBookingView(row: BookingRow, waitingAhead: number | null = null) {
  const { ownerUserId: _ownerUserId, photoUrls, ...venue } = row.court.venue;
  return {
    id: row.id,
    bookingNo: bookingNo(row.seq),
    status: row.status,
    venue: { ...venue, photoUrl: photoUrls[0] ?? null },
    court: { id: row.court.id, name: row.court.name, bookingMode: row.court.bookingMode },
    team: row.team,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    baseAmountWon: row.baseAmountWon,
    discountPercent: row.discountPercent,
    amountWon: row.amountWon,
    respondByAt: row.respondByAt?.toISOString() ?? null,
    payByAt: row.payByAt?.toISOString() ?? null,
    overlapNotifiedAt: row.overlapNotifiedAt?.toISOString() ?? null,
    review: row.review ? { tags: row.review.tags } : null,
    canReview: !row.review && canReviewBooking(row, new Date()),
    waitingAhead,
  };
}
