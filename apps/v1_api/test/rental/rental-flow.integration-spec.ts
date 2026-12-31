import { randomUUID } from 'node:crypto';
import type { V1AuthUser } from '../../src/auth/v1-auth-user';
import { kstCalendarDate, kstDayStart } from '../../src/common/kst-datetime';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { MAX_PENDING_BOOKINGS, RentalBookingService } from '../../src/rental/rental-booking.service';
import { RentalExtrasService } from '../../src/rental/rental-extras.service';
import { RentalOwnerService } from '../../src/rental/rental-owner.service';
import { lockCourt } from '../../src/rental/rental-shared';

// The integration runner clones the approved disposable database for this file.
describe('rental booking flows against PostgreSQL', () => {
  const prisma = new PrismaService();
  const realtime = { emitToUser: jest.fn() };
  const webPush = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  const logger = { warn: jest.fn(), info: jest.fn(), error: jest.fn() };
  const notifications = new NotificationsService(prisma, realtime as never, webPush as never, logger as never);
  const booking = new RentalBookingService(prisma, notifications);
  const owner = new RentalOwnerService(prisma, booking);
  const extras = new RentalExtrasService(prisma, { forDate: jest.fn().mockResolvedValue(null) } as never);

  const asActor = (id: string): V1AuthUser => ({ id, email: null, accountStatus: 'active', onboardingStatus: 'completed' });
  let boss: V1AuthUser;
  let kim: V1AuthUser;
  let lee: V1AuthUser;
  let venueId: string;
  let instantCourt: string;
  let approvalCourt: string;

  const day = (offset: number) => kstCalendarDate(new Date(Date.now() + offset * 86_400_000));
  const dateText = (offset: number) => day(offset).toISOString().slice(0, 10);
  const at = (offset: number, hour: number) => new Date(kstDayStart(day(offset)).getTime() + hour * 3_600_000).toISOString();

  async function user(name: string) {
    const row = await prisma.v1User.create({ data: { onboardingStatus: 'completed', profile: { create: { nickname: `${name}-${randomUUID().slice(0, 6)}` } } } });
    return asActor(row.id);
  }

  /** 알림은 예약 저장 뒤에 비동기로 쓰인다. */
  async function noticeFor(userId: string, title: string) {
    for (let i = 0; i < 100; i += 1) {
      const row = await prisma.v1Notification.findFirst({ where: { recipientUserId: userId, title }, orderBy: { createdAt: 'desc' } });
      if (row) return row;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }

  beforeAll(async () => {
    [boss, kim, lee] = [await user('boss'), await user('kim'), await user('lee')];
    const court = (name: string, bookingMode: 'instant' | 'approval') => ({
      name,
      sizeLabel: '40×20m',
      format: '5vs5',
      indoor: false,
      floor: 'artificial_turf' as const,
      slotMinutes: 120,
      priceWon: 100_000,
      bookingMode,
      discountEnabled: false,
      openTimes: { create: Array.from({ length: 7 }, (_, weekday) => ({ kind: 'weekly' as const, weekday, startMinute: 1080, endMinute: 1440 })) },
    });
    const venue = await prisma.v1Venue.create({
      data: { name: '통합 구장', address: '경기 수원시', status: 'published', ownerUserId: boss.id, courts: { create: [court('A', 'instant'), court('B', 'approval')] } },
      include: { courts: { orderBy: { name: 'asc' } } },
    });
    venueId = venue.id;
    [instantCourt, approvalCourt] = venue.courts.map((c) => c.id);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('바로 예약 코트: 신청하면 결제 대기, 두 번 눌러도 한 건, 결제하기로 확정되고 구장주가 알림을 받는다', async () => {
    const dto = { courtId: instantCourt, startsAt: at(3, 18) };
    const first = await booking.create(kim, dto);
    expect(first.booking.status).toBe('awaiting_payment');
    expect((await booking.create(kim, dto)).booking.id).toBe(first.booking.id);
    expect((await booking.pay(kim, first.booking.id)).booking.status).toBe('confirmed');
    expect((await booking.pay(kim, first.booking.id)).booking.status).toBe('confirmed');
    expect((await noticeFor(boss.id, '대관 예약이 확정됐어요'))?.deepLink).toBe('/rentals/owner');
    await expect(booking.create(lee, dto)).rejects.toMatchObject({ response: { code: 'BOOKING_TIME_TAKEN' } });
    const slots = (await booking.venueSlots(venueId, dateText(3))).courts.find((c) => c.courtId === instantCourt)!.slots;
    expect(slots.map((s) => s.state)).toEqual(['booked', 'free', 'free']);
  });

  it('구장주에게는 동의하고 신청한 예약자의 실명과 전화번호가 간다', async () => {
    const phone = `010${String(Date.now()).slice(-8)}`;
    await prisma.v1User.update({ where: { id: kim.id }, data: { phone } });
    await prisma.v1UserProfile.update({ where: { userId: kim.id }, data: { realName: '김실명' } });
    const mine = (await booking.create(kim, { courtId: instantCourt, startsAt: at(5, 20) })).booking;
    const seen = (await owner.bookings(boss, venueId)).items.find((item) => item.id === mine.id);
    expect(seen).toMatchObject({ bookerName: '김실명', bookerPhone: phone });
    await booking.cancel(kim, mine.id);
  });

  it('남의 예약과 남의 구장은 없는 것처럼 막는다', async () => {
    const mine = (await booking.create(kim, { courtId: instantCourt, startsAt: at(3, 20) })).booking;
    for (const attempt of [booking.get(lee, mine.id), booking.pay(lee, mine.id), booking.cancel(lee, mine.id)]) {
      await expect(attempt).rejects.toMatchObject({ response: { code: 'BOOKING_NOT_FOUND' } });
    }
    await expect(owner.bookings(lee, venueId)).rejects.toMatchObject({ response: { code: 'VENUE_NOT_FOUND' } });
    await expect(owner.approve(lee, mine.id)).rejects.toMatchObject({ response: { code: 'BOOKING_NOT_FOUND' } });
    await expect(owner.week(lee, instantCourt, dateText(0))).rejects.toMatchObject({ response: { code: 'COURT_NOT_FOUND' } });
    await expect(booking.create(lee, { courtId: instantCourt, startsAt: at(4, 18), teamId: randomUUID() })).rejects.toMatchObject({ response: { code: 'TEAM_BOOKING_NOT_ALLOWED' } });
    await booking.cancel(kim, mine.id);
  });

  it('남의 구장은 시간표·가격·할인·전화 예약 어느 것도 바꿀 수 없고, 공개 전 구장은 이용자에게 없다', async () => {
    const rule = await prisma.v1VenueOpenTime.findFirstOrThrow({ where: { courtId: instantCourt, deletedAt: null } });
    const courtAttempts = [
      () => owner.updateCourt(lee, instantCourt, { priceWon: 1 }),
      () => owner.toggleSlot(lee, instantCourt, { date: dateText(5), startMinute: 1080, repeat: 'weekly' }),
      () => owner.openRange(lee, instantCourt, { weekdays: [1], startMinute: 600, endMinute: 720, priceWon: 1, allCourts: true }),
      () => owner.copyPrices(lee, instantCourt),
      () => owner.createPhoneBooking(lee, { courtId: instantCourt, startsAt: at(5, 18), guestName: '남' }),
    ];
    for (const attempt of courtAttempts) await expect(attempt()).rejects.toMatchObject({ response: { code: 'COURT_NOT_FOUND' } });
    await expect(owner.updateRulePrice(lee, { openTimeIds: [rule.id], priceWon: 1 })).rejects.toMatchObject({ response: { code: 'OPEN_TIME_NOT_FOUND' } });
    await expect(owner.updateDiscount(lee, venueId, { discount24hPercent: 90 })).rejects.toMatchObject({ response: { code: 'VENUE_NOT_FOUND' } });
    expect((await prisma.v1VenueOpenTime.findUniqueOrThrow({ where: { id: rule.id } })).priceWon).toBeNull();

    const draft = await prisma.v1Venue.create({
      data: { name: '준비 중', address: '경기', status: 'draft', ownerUserId: boss.id, courts: { create: [{ name: 'C', sizeLabel: '40×20m', format: '5vs5', indoor: false, floor: 'artificial_turf', slotMinutes: 120, priceWon: 1, openTimes: { create: [{ kind: 'weekly', weekday: day(5).getUTCDay(), startMinute: 1080, endMinute: 1200 }] } }] } },
      include: { courts: true },
    });
    await expect(booking.venue(draft.id)).rejects.toMatchObject({ response: { code: 'VENUE_NOT_FOUND' } });
    await expect(booking.create(kim, { courtId: draft.courts[0].id, startsAt: at(5, 18) })).rejects.toMatchObject({ response: { code: 'COURT_NOT_FOUND' } });
    expect((await booking.freeSlots(dateText(5))).items.some((item) => item.venue.id === draft.id)).toBe(false);
  });

  it('확인 코트: 구장주가 승인해야 결제할 수 있고, 거절하면 기다리던 신청이 올라온다', async () => {
    const first = (await booking.create(kim, { courtId: approvalCourt, startsAt: at(3, 18) })).booking;
    expect(first.status).toBe('requested');
    expect(await noticeFor(boss.id, '대관 요청이 도착했어요')).not.toBeNull();
    await expect(booking.pay(kim, first.id)).rejects.toMatchObject({ response: { code: 'BOOKING_NOT_PAYABLE' } });
    const second = (await booking.create(lee, { courtId: approvalCourt, startsAt: at(3, 18) })).booking;
    expect(second.status).toBe('waiting');
    expect((await booking.get(lee, second.id)).booking.waitingAhead).toBe(1);

    await owner.reject(boss, first.id);
    expect((await noticeFor(kim.id, '대관 요청이 거절됐어요'))?.deepLink).toBe(`/rentals/bookings/${first.id}`);
    expect((await booking.get(lee, second.id)).booking.status).toBe('requested');

    await owner.approve(boss, second.id);
    expect((await noticeFor(lee.id, '구장이 확인했어요'))).not.toBeNull();
    expect((await booking.pay(lee, second.id)).booking.status).toBe('confirmed');

    await owner.notifyOverlap(boss, second.id);
    expect((await noticeFor(lee.id, '예약한 시간이 겹쳤어요'))).not.toBeNull();
    expect((await booking.cancel(lee, second.id)).booking.status).toBe('cancelled');
  });

  it('기한이 지나면 끝내고 기다리던 신청에 차례를 넘긴다', async () => {
    const first = (await booking.create(kim, { courtId: approvalCourt, startsAt: at(5, 18) })).booking;
    const second = (await booking.create(lee, { courtId: approvalCourt, startsAt: at(5, 18) })).booking;
    await prisma.v1VenueBooking.update({ where: { id: first.id }, data: { respondByAt: new Date(Date.now() - 1000) } });
    await expect(owner.approve(boss, first.id)).rejects.toMatchObject({ response: { code: 'BOOKING_EXPIRED' } });
    expect(await booking.expireDue(new Date())).toBe(1);
    expect((await booking.get(kim, first.id)).booking.status).toBe('expired');
    expect((await booking.get(lee, second.id)).booking.status).toBe('requested');
    expect(await noticeFor(lee.id, '대관 차례가 왔어요')).not.toBeNull();
    expect(await booking.expireDue(new Date())).toBe(0);
    await booking.cancel(lee, second.id);
  });

  it(`확정 전 신청은 한 사람당 ${MAX_PENDING_BOOKINGS}건까지다`, async () => {
    const made: string[] = [];
    for (let i = 0; i < MAX_PENDING_BOOKINGS; i += 1) made.push((await booking.create(lee, { courtId: instantCourt, startsAt: at(10 + i, 18) })).booking.id);
    await expect(booking.create(lee, { courtId: instantCourt, startsAt: at(20, 18) })).rejects.toMatchObject({ response: { code: 'BOOKING_LIMIT' } });
    for (const id of made) await booking.cancel(lee, id);
  });

  it('구장주: 전화 예약은 시간을 막고, 취소할 수 있고, 시간표를 열고 닫고 가격을 넣는다', async () => {
    const phone = (await owner.createPhoneBooking(boss, { courtId: instantCourt, startsAt: at(7, 18), guestName: '전화손님', repeatWeeks: 2 })).bookings;
    expect(phone).toHaveLength(2);
    const cellsOf = async () => (await owner.week(boss, instantCourt, dateText(7))).days[0].cells;
    expect((await cellsOf()).find((c) => c.startMinute === 1080)).toMatchObject({ state: 'phone', guestName: '전화손님' });
    expect((await owner.cancelPhoneBooking(boss, phone[0].id, true)).cancelled).toBe(2);
    expect((await cellsOf()).find((c) => c.startMinute === 1080)?.state).toBe('open');

    await owner.toggleSlot(boss, instantCourt, { date: dateText(7), startMinute: 1200, repeat: 'weekly' });
    expect((await cellsOf()).find((c) => c.startMinute === 1200)?.state).toBe('closed');
    expect((await cellsOf()).find((c) => c.startMinute === 1320)?.state).toBe('open');
    await owner.toggleSlot(boss, instantCourt, { date: dateText(7), startMinute: 1200, repeat: 'weekly' });
    expect((await cellsOf()).find((c) => c.startMinute === 1200)?.state).toBe('open');

    await owner.openRange(boss, instantCourt, { weekdays: [day(7).getUTCDay()], startMinute: 1080, endMinute: 1440, priceWon: 130_000, allCourts: true });
    expect((await cellsOf()).find((c) => c.startMinute === 1080)?.priceWon).toBe(130_000);
    const venue = (await owner.venues(boss)).items[0];
    const rules = venue.courts.find((c) => c.id === approvalCourt)!.priceRules;
    expect(rules.map((r) => r.priceWon)).toEqual([130_000]);
    await owner.updateRulePrice(boss, { openTimeIds: rules.map((r) => r.id), priceWon: null });
    expect((await owner.venues(boss)).items[0].courts.find((c) => c.id === approvalCourt)!.priceRules).toEqual([]);

    await owner.updateDiscount(boss, venueId, { discount24hPercent: 10, discount6hPercent: 30 });
    expect((await owner.venues(boss)).items[0]).toMatchObject({ discount24hPercent: 10, discount6hPercent: 30 });
    expect((await owner.copyPrices(boss, instantCourt)).copied).toBe(1);
    expect((await owner.bookings(boss, venueId)).weekdayRates).toHaveLength(7);
  });

  it('구장주: 시간 열기를 동시에 두 번 눌러도 같은 규칙이 겹쳐 생기지 않는다', async () => {
    const dto = { weekdays: [2], startMinute: 600, endMinute: 720, priceWon: 1000, allCourts: true };
    // 잠금을 잠깐 쥐어, 두 요청이 모두 기다리는 상태를 만든 뒤 한꺼번에 놓는다.
    let calls!: Promise<unknown>;
    await prisma.$transaction(async (tx) => {
      await lockCourt(tx, instantCourt);
      await lockCourt(tx, approvalCourt);
      calls = Promise.all([owner.openRange(boss, instantCourt, dto), owner.openRange(boss, instantCourt, dto)]);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    await calls;
    const [mine] = (await owner.venues(boss)).items.filter((v) => v.id === venueId);
    expect(mine.openHours).toEqual(expect.arrayContaining([10, 18, 20, 22]));
    expect(mine.openHours).not.toContain(11);
    for (const courtId of [instantCourt, approvalCourt]) {
      expect(await prisma.v1VenueOpenTime.count({ where: { courtId, kind: 'weekly', weekday: 2, startMinute: 600, deletedAt: null } })).toBe(1);
    }
  });

  it('후기: 이용을 마친 내 확정 예약에만, 한 번, 말머리 최대 3개까지 남길 수 있고 구장 상세에 합쳐 보인다', async () => {
    const mine = (await booking.create(kim, { courtId: instantCourt, startsAt: at(6, 18) })).booking;
    await booking.pay(kim, mine.id);
    const tags = ['잔디 상태가 좋아요', '조명이 밝아요'];
    await expect(extras.review(kim, mine.id, tags)).rejects.toMatchObject({ response: { code: 'REVIEW_NOT_ALLOWED' } });
    // 이용이 끝난 것으로 만든다.
    const ended = new Date(Date.now() - 86_400_000);
    await prisma.v1VenueBooking.update({ where: { id: mine.id }, data: { startsAt: new Date(ended.getTime() - 7_200_000), endsAt: ended } });
    await expect(extras.review(lee, mine.id, tags)).rejects.toMatchObject({ response: { code: 'BOOKING_NOT_FOUND' } });
    await expect(extras.review(kim, mine.id, [])).rejects.toMatchObject({ response: { code: 'REVIEW_TAGS_REQUIRED' } });
    expect((await booking.get(kim, mine.id)).booking).toMatchObject({ canReview: true, review: null });
    await extras.review(kim, mine.id, tags);
    await expect(extras.review(kim, mine.id, tags)).rejects.toMatchObject({ response: { code: 'REVIEW_EXISTS' } });
    expect((await booking.get(kim, mine.id)).booking).toMatchObject({ canReview: false, review: { tags } });
    const { venue } = await booking.venue(venueId);
    expect(venue.reviews).toEqual({ count: 1, tags: [{ tag: '잔디 상태가 좋아요', count: 1 }, { tag: '조명이 밝아요', count: 1 }] });
  });

  it('홈구장: 팀장·매니저만 정하고, 공개한 구장만 되고, 비우면 내 팀 목록에서 빠진다', async () => {
    const tag = randomUUID().slice(0, 8);
    const [sport, region] = [await prisma.v1Sport.create({ data: { code: `rental-home-${tag}`, name: '홈구장 테스트 종목' } }), await prisma.v1Region.create({ data: { code: `RENTAL_HOME_${tag}`, name: '홈구장 테스트 지역', level: 2 } })];
    const team = await prisma.v1Team.create({
      data: {
        name: `홈구장-${randomUUID().slice(0, 6)}`, sportId: sport.id, regionId: region.id, ownerUserId: kim.id, memberCount: 2,
        memberships: { create: [{ userId: kim.id, role: 'owner' }, { userId: lee.id, role: 'member' }] },
      },
    });
    await expect(extras.setHomeVenue(lee, team.id, venueId)).rejects.toMatchObject({ response: { code: 'TEAM_HOME_NOT_ALLOWED' } });
    await extras.setHomeVenue(kim, team.id, venueId);
    expect((await extras.myHomeVenues(lee)).items).toEqual([{ teamId: team.id, homeVenueId: venueId }]);
    await extras.setHomeVenue(kim, team.id, null);
    expect((await extras.myHomeVenues(kim)).items).toEqual([{ teamId: team.id, homeVenueId: null }]);
    await prisma.v1TeamMembership.deleteMany({ where: { teamId: team.id } });
    await prisma.v1Team.delete({ where: { id: team.id } });
    await prisma.v1Sport.delete({ where: { id: sport.id } });
    await prisma.v1Region.delete({ where: { id: region.id } });
  });

  it('광고 신청: 구장주만, 공개한 구장만, 한 번에 하나씩, 신청이나 광고를 거둘 수 있다', async () => {
    await expect(owner.requestAd(kim, venueId, 7)).rejects.toMatchObject({ response: { code: 'VENUE_NOT_FOUND' } });
    const asked = await owner.requestAd(boss, venueId, 30);
    expect(asked.venue.ad).toMatchObject({ state: 'requested', requestedDays: 30 });
    await expect(owner.requestAd(boss, venueId, 7)).rejects.toMatchObject({ response: { code: 'AD_ALREADY' } });
    expect((await owner.stopAd(boss, venueId)).venue.ad.state).toBe('none');
  });

  it('구장주: 가격 한 번에 넣기는 고른 시간 안에서 시작하는 칸에만 가격을 넣고 열린 칸을 없애지 않는다', async () => {
    const target = dateText(10);
    const weekday = new Date(`${target}T12:00:00+09:00`).getUTCDay();
    const evening = async () => (await booking.venueSlots(venueId, target)).courts.find((c) => c.courtId === instantCourt)!.slots.filter((slot) => Date.parse(slot.startsAt) >= Date.parse(at(10, 18)));
    const before = await evening();
    expect(before.map((slot) => slot.amountWon)).toEqual([100_000, 100_000, 100_000]);
    await owner.openRange(boss, instantCourt, { weekdays: [weekday], startMinute: 1140, endMinute: 1320, priceWon: 50_000, allCourts: false });
    const after = await evening();
    expect(after.map((slot) => slot.startsAt)).toEqual(before.map((slot) => slot.startsAt));
    expect(after.map((slot) => slot.amountWon)).toEqual([100_000, 50_000, 100_000]);
  });
});
