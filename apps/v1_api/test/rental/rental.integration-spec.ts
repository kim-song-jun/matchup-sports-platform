import { randomUUID } from 'node:crypto';
import { AdminContextService } from '../../src/common/admin-context.service';
import type { V1AuthUser } from '../../src/auth/v1-auth-user';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RentalAdminService } from '../../src/rental/rental-admin.service';
import { RentalBookingService } from '../../src/rental/rental-booking.service';
import type { RentalNearbyService } from '../../src/rental/rental-nearby';

// 시간은 2026-12-15(화) 12:00 KST 로 고정한다. 12-17(목) 저녁 예약은 24시간을 넘게 남아 정가다.
const NOW = new Date('2026-12-15T03:00:00.000Z');
const kst = (iso: string) => `${iso}+09:00`;

describe('구장 대관 (PostgreSQL)', () => {
  const prisma = new PrismaService();
  const logger = { warn: jest.fn(), info: jest.fn(), error: jest.fn() };
  const notifications = new NotificationsService(prisma, { emitToUser: jest.fn() } as never, { sendToUser: jest.fn().mockResolvedValue(undefined) } as never, logger as never);
  const service = new RentalAdminService(prisma, new AdminContextService(prisma), new RentalBookingService(prisma, notifications), { around: jest.fn().mockResolvedValue({ station: null, parking: null }) } as unknown as RentalNearbyService);
  const actor = (id: string): V1AuthUser => ({ id, email: null, accountStatus: 'active', onboardingStatus: 'completed' });
  const prefix = `rental-${randomUUID().slice(0, 8)}`;
  const userIds: string[] = [];
  let ops: V1AuthUser;
  let support: V1AuthUser;
  let owner: { id: string };
  let bookerA: { id: string };
  let bookerB: { id: string };
  let venueId: string;
  let courtId: string;

  const book = (booker: { id: string }, startsAt: string, extra: object = {}) =>
    service.createBooking(ops, { courtId, bookerUserId: booker.id, startsAt: kst(startsAt), ...extra } as never);
  const move = (id: string, status: string) => service.updateBooking(ops, id, { status } as never);

  beforeAll(async () => {
    const make = async (role?: 'ops' | 'support') =>
      prisma.v1User.create({ data: role ? { adminUser: { create: { adminRole: role } } } : {} });
    const [opsRow, supportRow, ownerRow, a, b] = [await make('ops'), await make('support'), await make(), await make(), await make()];
    userIds.push(opsRow.id, supportRow.id, ownerRow.id, a.id, b.id);
    ops = actor(opsRow.id);
    support = actor(supportRow.id);
    owner = ownerRow;
    bookerA = a;
    bookerB = b;
  });

  beforeEach(async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'] });
    const { venue } = await service.createVenue(ops, {
      name: `${prefix} 그린필드 풋살장`,
      address: '경기 수원시 영통구 예시로 12',
      ownerUserId: owner.id,
      discount24hPercent: 10,
      discount6hPercent: 20,
      minPriceWon: 90_000,
      courts: [{ name: 'B코트', sizeLabel: '36×18m', format: '5vs5', indoor: false, floor: 'artificial_turf', slotMinutes: 120, priceWon: 120_000, bookingMode: 'approval', discountEnabled: true }],
    } as never);
    venueId = venue.id;
    courtId = venue.courts[0].id;
    // 수요일~일요일 18:00~24:00 매주 열기
    for (const weekday of [3, 4, 5, 6, 0]) {
      await service.createOpenTime(ops, courtId, { kind: 'weekly', weekday, startMinute: 1080, endMinute: 1440 } as never);
    }
    await service.updateVenue(ops, venueId, { status: 'published' } as never);
  });

  afterEach(async () => {
    jest.useRealTimers();
    const courts = { courtId: { in: (await prisma.v1VenueCourt.findMany({ where: { venue: { name: { startsWith: prefix } } }, select: { id: true } })).map((c) => c.id) } };
    await prisma.v1VenueBooking.deleteMany({ where: courts });
    await prisma.v1VenueOpenTime.deleteMany({ where: courts });
    await prisma.v1VenueCourt.deleteMany({ where: { venue: { name: { startsWith: prefix } } } });
    await prisma.v1Venue.deleteMany({ where: { name: { startsWith: prefix } } });
  });

  afterAll(async () => {
    await prisma.v1StatusChangeLog.deleteMany({ where: { adminUser: { userId: { in: userIds } } } });
    await prisma.v1AdminActionLog.deleteMany({ where: { adminUser: { userId: { in: userIds } } } });
    await prisma.v1AdminUser.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.v1User.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it('조회 전용(support) 관리자는 저장하지 못한다', async () => {
    await expect(service.createVenue(support, { name: `${prefix} x`, address: 'y' } as never)).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    await expect(service.listVenues(support, {})).resolves.toMatchObject({ items: expect.any(Array) });
  });

  it('준비 중인 구장은 이름·주소·구장주·코트가 갖춰져야 공개된다', async () => {
    const { venue } = await service.createVenue(ops, { name: `${prefix} 빈 구장`, address: '수원' } as never);
    await expect(service.updateVenue(ops, venue.id, { status: 'published' } as never)).rejects.toMatchObject({
      response: { code: 'VENUE_NOT_READY', message: expect.stringContaining('코트 이름과 크기, 구장주 연결') },
    });
  });

  it('여는 시간에 맞는 칸을 보여 주고, 예약된 칸은 booked 로 표시한다', async () => {
    const first = await book(bookerA, '2026-12-17T20:00:00');
    const { slots } = await service.listSlots(ops, { courtId, date: '2026-12-17' } as never);
    expect(slots.map((s) => [s.startsAt.slice(11, 16), s.state])).toEqual([['09:00', 'free'], ['11:00', 'booked'], ['13:00', 'free']]);
    expect(slots[1]).toMatchObject({ baseAmountWon: 120_000, discountPercent: 0, amountWon: 120_000 });
    expect(first.booking.status).toBe('requested');
  });

  it('겹치는 두 번째 신청은 오류가 아니라 기다림으로 저장되고 시간을 차지하지 않는다', async () => {
    const winners = await book(bookerA, '2026-12-17T20:00:00');
    const bloom = await book(bookerB, '2026-12-17T20:00:00');
    expect([winners.booking.status, bloom.booking.status]).toEqual(['requested', 'waiting']);
    // 맞닿는 칸(22~24시)은 겹침이 아니다.
    expect((await book(bookerB, '2026-12-17T22:00:00')).booking.status).toBe('requested');
    // 기다리는 예약은 앞 예약이 살아 있는 동안 올라갈 수 없다.
    await expect(move(bloom.booking.id, 'requested')).rejects.toMatchObject({ response: { code: 'BOOKING_TIME_TAKEN' } });
    await expect(move(bloom.booking.id, 'confirmed')).rejects.toMatchObject({ response: { code: 'BOOKING_INVALID_TRANSITION' } });
    // 앞 예약을 거절하면 올라갈 수 있다.
    await move(winners.booking.id, 'rejected');
    expect((await move(bloom.booking.id, 'requested')).booking.status).toBe('requested');
  });

  it('같은 칸에 동시에 두 요청이 와도 하나만 시간을 차지한다', async () => {
    const results = await Promise.all([book(bookerA, '2026-12-18T20:00:00'), book(bookerB, '2026-12-18T20:00:00'), book(bookerA, '2026-12-18T20:00:00')]);
    expect(results.map((r) => r.booking.status).sort()).toEqual(['requested', 'waiting', 'waiting']);
  });

  it('열려 있지 않은 시간, 지난 시간, 칸에 안 맞는 시작 시각은 받지 않는다', async () => {
    await expect(book(bookerA, '2026-12-17T16:00:00')).rejects.toMatchObject({ response: { code: 'SLOT_NOT_OPEN' } });
    await expect(book(bookerA, '2026-12-17T19:00:00')).rejects.toMatchObject({ response: { code: 'SLOT_NOT_OPEN' } });
    await expect(book(bookerA, '2026-12-15T10:00:00')).rejects.toMatchObject({ response: { code: 'BOOKING_IN_THE_PAST' } });
    await expect(book(bookerA, '2026-12-14T20:00:00')).rejects.toMatchObject({ response: { code: 'BOOKING_IN_THE_PAST' } });
  });

  it('금액은 서버가 계산하고, 확정된 예약의 금액은 대관료를 바꿔도 그대로다', async () => {
    // 12-15 20:00 은 시작까지 8시간(24시간 이내) → 10% 할인 = 108,000원. 12-15 은 화요일이라 요일 규칙이 없어 날짜 규칙을 더한다.
    await service.createOpenTime(ops, courtId, { kind: 'date', date: '2026-12-15', startMinute: 1080, endMinute: 1440 } as never);
    const { booking } = await book(bookerA, '2026-12-15T20:00:00');
    expect(booking).toMatchObject({ baseAmountWon: 120_000, discountPercent: 10, amountWon: 108_000, status: 'requested' });
    await move(booking.id, 'awaiting_payment');
    await move(booking.id, 'confirmed');
    await service.updateCourt(ops, courtId, { priceWon: 200_000 } as never);
    expect((await service.getBooking(ops, booking.id)).booking).toMatchObject({ amountWon: 108_000, baseAmountWon: 120_000 });
  });

  it('확정된 예약에서만 겹침을 알린 시각을 남기고, 취소하면 지워진다', async () => {
    const { booking } = await book(bookerA, '2026-12-17T20:00:00');
    await expect(service.updateBooking(ops, booking.id, { overlapNotified: true } as never)).rejects.toMatchObject({ response: { code: 'BOOKING_NOT_CONFIRMED' } });
    await move(booking.id, 'awaiting_payment');
    await move(booking.id, 'confirmed');
    expect((await service.updateBooking(ops, booking.id, { overlapNotified: true } as never)).booking.overlapNotifiedAt).not.toBeNull();
    expect((await move(booking.id, 'cancelled')).booking.overlapNotifiedAt).toBeNull();
  });

  it('살아 있는 예약이 있으면 코트와 구장을 지울 수 없고, 끝난 뒤에는 지워진다', async () => {
    const { booking } = await book(bookerA, '2026-12-17T20:00:00');
    await expect(service.deleteCourt(ops, courtId)).rejects.toMatchObject({ response: { code: 'COURT_HAS_OPEN_BOOKINGS' } });
    await expect(service.deleteVenue(ops, venueId)).rejects.toMatchObject({ response: { code: 'VENUE_HAS_OPEN_BOOKINGS' } });
    await expect(service.deleteBooking(ops, booking.id)).rejects.toMatchObject({ response: { code: 'BOOKING_IS_ALIVE' } });
    await move(booking.id, 'cancelled');
    await service.deleteBooking(ops, booking.id);
    await service.deleteVenue(ops, venueId);
    expect((await service.listVenues(ops, {})).items.some((v) => v.id === venueId)).toBe(false);
    // 기록은 남는다.
    expect(await prisma.v1Venue.count({ where: { id: venueId, deletedAt: { not: null } } })).toBe(1);
    expect(await prisma.v1VenueBooking.count({ where: { id: booking.id, deletedAt: { not: null } } })).toBe(1);
  });

  it('시간대 가격이 있으면 그 가격으로, 없으면 코트 기본 대관료로 받는다', async () => {
    const day = await service.createOpenTime(ops, courtId, { kind: 'weekly', weekday: 4, startMinute: 600, endMinute: 1080, priceWon: 80_000 } as never);
    expect((await service.listSlots(ops, { courtId, date: '2026-12-17' } as never)).slots.map((s) => s.baseAmountWon)).toEqual([80_000, 80_000, 80_000, 80_000, 120_000, 120_000, 120_000]);
    expect((await book(bookerA, '2026-12-17T14:00:00')).booking.amountWon).toBe(80_000);
    // 다른 칸만 고쳐도 가격은 남고, null 을 보내면 기본 대관료로 돌아간다.
    expect((await service.updateOpenTime(ops, day.openTime.id, { endMinute: 960 } as never)).openTime.priceWon).toBe(80_000);
    expect((await service.updateOpenTime(ops, day.openTime.id, { priceWon: null } as never)).openTime.priceWon).toBeNull();
  });

  it('같은 칸에 가격이 다른 규칙이 겹치면 나중에 만든 규칙이 이기고, 앞 규칙을 고쳐도 바뀌지 않는다', async () => {
    const first = await service.createOpenTime(ops, courtId, { kind: 'weekly', weekday: 4, startMinute: 1080, endMinute: 1440, priceWon: 90_000 } as never);
    await service.createOpenTime(ops, courtId, { kind: 'weekly', weekday: 4, startMinute: 1080, endMinute: 1440, priceWon: 100_000 } as never);
    const prices = async () => (await service.listSlots(ops, { courtId, date: '2026-12-17' } as never)).slots.map((s) => s.baseAmountWon);
    expect(await prices()).toEqual([100_000, 100_000, 100_000]);
    await service.updateOpenTime(ops, first.openTime.id, { priceWon: 70_000 } as never);
    expect(await prices()).toEqual([100_000, 100_000, 100_000]);
  });

  const phone = (startsAt: string, extra: object = {}) => service.createPhoneBooking(ops, { courtId, startsAt: kst(startsAt), guestName: '김예시', guestPhone: '010-0000-0000', ...extra } as never);

  it('전화 예약은 열지 않은 시간에도 0원으로 바로 확정되고, 그 뒤 앱 신청은 시간을 차지하지 못한다', async () => {
    const { bookings } = await phone('2026-12-17T10:00:00');
    expect(bookings[0]).toMatchObject({ source: 'phone', status: 'confirmed', amountWon: 0, booker: null, guest: { name: '김예시' } });
    await phone('2026-12-17T20:00:00');
    expect((await service.listSlots(ops, { courtId, date: '2026-12-17' } as never)).slots.map((s) => s.state)).toEqual(['free', 'booked', 'free']);
    expect((await book(bookerA, '2026-12-17T20:00:00')).booking.status).toBe('waiting');
    await expect(service.updateBooking(ops, bookings[0].id, { overlapNotified: true } as never)).rejects.toMatchObject({ response: { code: 'PHONE_BOOKING_FIELD' } });
    // 감사 로그에는 연락처가 남지 않는다.
    expect(JSON.stringify(await prisma.v1AdminActionLog.findMany({ where: { targetId: bookings[0].id } }))).not.toContain('010-0000-0000');
  });

  it('매주 반복 중 하루라도 앱 예약이 있으면 전부 넣지 않는다', async () => {
    await book(bookerA, '2026-12-24T20:00:00');
    await expect(phone('2026-12-17T20:00:00', { repeatWeeks: 4 })).rejects.toMatchObject({ response: { code: 'BOOKING_TIME_TAKEN', message: expect.stringContaining('2026-12-24') } });
    expect(await prisma.v1VenueBooking.count({ where: { courtId, source: 'phone' } })).toBe(0);
  });

  it('매주 반복은 고른 날짜부터 뒤만 한 번에 취소한다', async () => {
    const { bookings } = await phone('2026-12-17T20:00:00', { repeatWeeks: 4 });
    expect(bookings.map((b) => b.startsAt.slice(0, 10))).toEqual(['2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07']);
    expect(await service.cancelSeries(ops, bookings[1].id)).toEqual({ cancelled: 3 });
    expect((await service.getBooking(ops, bookings[0].id)).booking.status).toBe('confirmed');
    expect((await book(bookerA, '2026-12-24T20:00:00')).booking.status).toBe('requested');
  });

  it('앱 신청과 전화 예약이 동시에 와도 시간을 차지하는 예약은 하나다', async () => {
    await Promise.allSettled([book(bookerA, '2026-12-18T20:00:00'), phone('2026-12-18T20:00:00'), phone('2026-12-18T20:00:00')]);
    expect(await prisma.v1VenueBooking.count({ where: { courtId, status: { in: ['requested', 'awaiting_payment', 'confirmed'] } } })).toBe(1);
  });

  it('지난 시간과 자정을 넘기는 전화 예약은 받지 않는다', async () => {
    await expect(phone('2026-12-15T10:00:00')).rejects.toMatchObject({ response: { code: 'BOOKING_IN_THE_PAST' } });
    await expect(phone('2026-12-17T23:00:00')).rejects.toMatchObject({ response: { code: 'BOOKING_CROSSES_MIDNIGHT' } });
  });

  it('코트를 지우는 동안 들어온 예약은 지워진 코트에 붙지 않고 거절된다', async () => {
    // 삭제 쪽이 코트 잠금을 쥔 채 지우는 사이 예약 요청이 들어오는 순서를 그대로 만든다.
    let pending!: Promise<{ ok: boolean }>;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`venue-court:${courtId}`}, 0))`;
      pending = book(bookerA, '2026-12-17T20:00:00').then(() => ({ ok: true }), () => ({ ok: false }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.v1VenueCourt.update({ where: { id: courtId }, data: { deletedAt: new Date() } });
    });
    expect((await pending).ok).toBe(false);
    expect(await prisma.v1VenueBooking.count({ where: { courtId } })).toBe(0);
  });

  it('누가 무엇을 바꿨는지 감사 로그와 상태 변경 기록이 남는다', async () => {
    const { booking } = await book(bookerA, '2026-12-17T20:00:00');
    await move(booking.id, 'awaiting_payment');
    const actions = await prisma.v1AdminActionLog.findMany({ where: { targetId: booking.id }, orderBy: { createdAt: 'asc' }, select: { action: true } });
    expect(actions.map((a) => a.action)).toEqual(['rental.booking.create', 'rental.booking.update']);
    const statuses = await prisma.v1StatusChangeLog.findMany({ where: { targetId: booking.id }, orderBy: { createdAt: 'asc' }, select: { fromStatus: true, toStatus: true } });
    expect(statuses).toEqual([{ fromStatus: null, toStatus: 'requested' }, { fromStatus: 'requested', toStatus: 'awaiting_payment' }]);
  });

  it('광고: 어드민이 승인하면 기간 동안만 켜지고, 반려·멈추기는 신청을 닫고, 준비 중 구장은 승인할 수 없다', async () => {
    const state = async () => (await service.getVenue(ops, venueId)).venue.ad;
    expect((await state()).state).toBe('none');
    // 구장주 신청을 대신해 직접 신청 상태로 둔다.
    await prisma.v1Venue.update({ where: { id: venueId }, data: { adRequestedDays: 7, adRequestedAt: new Date() } });
    expect((await state()).state).toBe('requested');
    await service.adAction(ops, venueId, { action: 'reject' } as never);
    expect(await state()).toMatchObject({ state: 'none', requestedDays: null });

    await prisma.v1Venue.update({ where: { id: venueId }, data: { adRequestedDays: 7, adRequestedAt: new Date() } });
    const { venue } = await service.adAction(ops, venueId, { action: 'approve' } as never);
    expect(venue.ad.state).toBe('active');
    expect(Date.parse(venue.ad.endsAt!) - Date.parse(venue.ad.startsAt!)).toBe(7 * 86_400_000);

    await service.adAction(ops, venueId, { action: 'stop' } as never);
    expect((await state()).state).toBe('none');

    await service.updateVenue(ops, venueId, { status: 'draft' } as never);
    await expect(service.adAction(ops, venueId, { action: 'approve', days: 7 } as never)).rejects.toMatchObject({ response: { code: 'VENUE_NOT_PUBLISHED' } });
  });
});
