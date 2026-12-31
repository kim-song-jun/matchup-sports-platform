import { adStateOf, bookingNo, canReviewBooking, canTransition, carve, deadlinesFor, findOpenSlot, isAdActive, overlaps, planPriceRange, quotePrice, slotsOn, tallyReviewTags, walkMinutes, weeklyStarts, type DiscountRule, type OpenTimeRule } from './rental-rules';

const kst = (iso: string) => new Date(`${iso}+09:00`);
const rule: DiscountRule = { enabled: true, discount24hPercent: 10, discount6hPercent: 20, minPriceWon: 90_000, excludedHours: [20] };

describe('quotePrice', () => {
  const now = kst('2026-12-17T12:00:00');
  it('시작까지 24시간을 넘으면 정가다', () => {
    expect(quotePrice(120_000, kst('2026-12-18T14:00:00'), now, rule)).toEqual({ baseAmountWon: 120_000, discountPercent: 0, amountWon: 120_000 });
  });
  it('24시간 이내면 10%, 6시간 이내면 20%를 깎는다', () => {
    expect(quotePrice(120_000, kst('2026-12-18T10:00:00'), now, rule).amountWon).toBe(108_000);
    expect(quotePrice(120_000, kst('2026-12-17T17:00:00'), now, rule)).toEqual({ baseAmountWon: 120_000, discountPercent: 20, amountWon: 96_000 });
  });
  it('최저 가격보다 싸지지 않고, 그때 discountPercent 는 실제 비율이다', () => {
    const q = quotePrice(100_000, kst('2026-12-17T17:00:00'), now, rule);
    expect(q.amountWon).toBe(90_000);
    expect(q.discountPercent).toBe(10);
  });
  it('정가가 최저 가격보다 싸면 정가 아래로 내려가지 않는다', () => {
    expect(quotePrice(80_000, kst('2026-12-17T17:00:00'), now, rule).amountWon).toBe(80_000);
  });
  it('할인하지 않을 시간과 코트 스위치를 끈 경우는 정가다', () => {
    expect(quotePrice(120_000, kst('2026-12-17T20:00:00'), now, rule).amountWon).toBe(120_000);
    expect(quotePrice(120_000, kst('2026-12-17T17:00:00'), now, { ...rule, enabled: false }).amountWon).toBe(120_000);
  });
});

describe('열려 있는 시간 칸', () => {
  const weekly = (weekday: number, startMinute: number, endMinute: number, extra: Partial<OpenTimeRule> = {}): OpenTimeRule => ({
    kind: 'weekly', weekday, date: null, startMinute, endMinute, validFrom: null, validUntil: null, priceWon: null, ...extra,
  });
  const wed = new Date(Date.UTC(2026, 11, 16)); // 2026-12-16 수요일
  it('18:00~24:00 을 120분으로 끊으면 세 칸이다', () => {
    expect(slotsOn([weekly(3, 1080, 1440)], 120, wed).map((s) => s.startMinute)).toEqual([1080, 1200, 1320]);
  });
  it('요일이 다르거나 적용 기간 밖이면 열리지 않는다', () => {
    expect(slotsOn([weekly(4, 1080, 1440)], 120, wed)).toEqual([]);
    expect(slotsOn([weekly(3, 1080, 1440, { validFrom: new Date(Date.UTC(2027, 0, 1)) })], 120, wed)).toEqual([]);
  });
  it('특정 날짜 규칙은 그날만 열고, 같은 칸은 한 번만 센다', () => {
    const day: OpenTimeRule = { kind: 'date', weekday: null, date: wed, startMinute: 1080, endMinute: 1200, validFrom: null, validUntil: null, priceWon: null };
    expect(slotsOn([day, weekly(3, 1080, 1320)], 120, wed).map((x) => x.startMinute)).toEqual([1080, 1200]);
  });
  it('시간대마다 가격이 다르고, 겹치면 특정 날짜 가격이 먼저다. 가격을 비우면 null(코트 기본 대관료)이다', () => {
    const day: OpenTimeRule = { kind: 'date', weekday: null, date: wed, startMinute: 1200, endMinute: 1320, validFrom: null, validUntil: null, priceWon: 150_000 };
    const rules = [day, weekly(3, 600, 1080, { priceWon: 80_000 }), weekly(3, 1080, 1440)];
    expect(slotsOn(rules, 120, wed).map((s) => [s.startMinute / 60, s.priceWon])).toEqual([[10, 80_000], [12, 80_000], [14, 80_000], [16, 80_000], [18, null], [20, 150_000], [22, null]]);
    // 날짜 규칙에 가격이 없으면 그 요일 가격을 그대로 쓴다.
    expect(slotsOn([{ ...day, priceWon: null }, weekly(3, 1080, 1440, { priceWon: 120_000 })], 120, wed)[1].priceWon).toBe(120_000);
  });
  it('매주 반복은 같은 요일 같은 시각으로, 해를 넘겨도 이어진다', () => {
    expect(weeklyStarts(kst('2026-12-24T20:00:00'), 3)).toEqual([kst('2026-12-24T20:00:00'), kst('2026-12-31T20:00:00'), kst('2027-01-07T20:00:00')]);
  });
  it('예약은 칸과 정확히 맞아야 한다', () => {
    const rules = [weekly(3, 1080, 1440)];
    expect(!!findOpenSlot(rules, 120, kst('2026-12-16T20:00:00'), kst('2026-12-16T22:00:00'))).toBe(true);
    expect(!!findOpenSlot(rules, 120, kst('2026-12-16T22:00:00'), kst('2026-12-17T00:00:00'))).toBe(true);
    expect(!!findOpenSlot(rules, 120, kst('2026-12-16T19:00:00'), kst('2026-12-16T21:00:00'))).toBe(false);
    expect(!!findOpenSlot(rules, 120, kst('2026-12-16T16:00:00'), kst('2026-12-16T18:00:00'))).toBe(false);
  });
});

describe('겹침과 상태', () => {
  it('끝과 시작이 맞닿으면 겹치지 않고, 하나라도 걸치면 겹친다', () => {
    expect(overlaps(kst('2026-12-17T20:00:00'), kst('2026-12-17T22:00:00'), kst('2026-12-17T22:00:00'), kst('2026-12-18T00:00:00'))).toBe(false);
    expect(overlaps(kst('2026-12-17T20:00:00'), kst('2026-12-17T22:00:00'), kst('2026-12-17T21:00:00'), kst('2026-12-17T23:00:00'))).toBe(true);
  });
  it('끝난 예약은 되살릴 수 없고, 기다리는 예약은 승격하거나 취소할 수 있다', () => {
    expect(canTransition('rejected', 'requested')).toBe(false);
    expect(canTransition('waiting', 'confirmed')).toBe(false);
    expect(canTransition('waiting', 'requested')).toBe(true);
    expect(canTransition('awaiting_payment', 'confirmed')).toBe(true);
  });
  it('예약번호는 TM- 로 시작한다', () => {
    expect(bookingNo(208)).toBe('TM-1208');
  });
});

describe('기한', () => {
  const now = kst('2026-12-17T12:00:00');
  it('답 기한은 15분, 결제 기한은 10분이고 시작 시각을 넘지 않는다', () => {
    const later = kst('2026-12-18T12:00:00');
    expect(deadlinesFor('requested', now, later).respondByAt).toEqual(kst('2026-12-17T12:15:00'));
    expect(deadlinesFor('awaiting_payment', now, later).payByAt).toEqual(kst('2026-12-17T12:10:00'));
    expect(deadlinesFor('awaiting_payment', now, kst('2026-12-17T12:04:00')).payByAt).toEqual(kst('2026-12-17T12:04:00'));
  });
  it('답이나 결제가 늦은 신청은 끝낼 수 있고, 확정 예약은 만료되지 않는다', () => {
    expect(canTransition('requested', 'expired')).toBe(true);
    expect(canTransition('waiting', 'expired')).toBe(true);
    expect(canTransition('confirmed', 'expired')).toBe(false);
  });
});

describe('여는 시간에서 칸 덜어내기', () => {
  const evening = { startMinute: 1080, endMinute: 1440 }; // 18~24시, 2시간 칸
  it('가운데 칸을 닫으면 앞뒤가 남는다', () => {
    expect(carve(evening, 1200, 1320, 120)).toEqual([{ startMinute: 1080, endMinute: 1200 }, { startMinute: 1320, endMinute: 1440 }]);
  });
  it('첫 칸을 닫으면 뒤만 남는다', () => {
    expect(carve(evening, 1080, 1200, 120)).toEqual([{ startMinute: 1200, endMinute: 1440 }]);
  });
  it('칸 중간에 걸친 구간은 걸린 칸을 통째로 덜어낸다', () => {
    expect(carve(evening, 1140, 1380, 120)).toEqual([]);
  });
  it('겹치지 않으면 손대지 않는다', () => {
    expect(carve(evening, 600, 720, 120)).toBeNull();
    expect(carve(evening, 960, 1080, 120)).toBeNull();
  });
});

describe('가격 한 번에 넣기 계획', () => {
  // 09~23시, 2시간 칸: 시작은 9·11·13·15·17·19·21시.
  const day = [{ id: 'a', startMinute: 540, endMinute: 1380 }];
  const apply = (rules: { id: string; startMinute: number; endMinute: number }[], from: number, to: number) => {
    const plan = planPriceRange(rules, from, to, 120);
    const pieces = [...plan.replace.flatMap((r) => r.pieces), ...plan.open.map((p) => ({ ...p, priced: true }))];
    const kept = rules.filter((r) => !plan.replace.some((x) => x.id === r.id)).map((r) => ({ ...r, priced: false }));
    // 칸마다 가격이 붙었는지(true) 아닌지(false).
    return [...kept, ...pieces].flatMap((p) => Array.from({ length: Math.floor((p.endMinute - p.startMinute) / 120) }, (_, i) => [(p.startMinute + i * 120) / 60, p.priced] as const)).sort((a, b) => a[0] - b[0]);
  };

  it('열린 칸 위에 18~22시를 넣어도 칸은 그대로고, 시작이 18~22시 안인 19·21시 칸만 가격이 붙는다', () => {
    expect(apply(day, 1080, 1320)).toEqual([[9, false], [11, false], [13, false], [15, false], [17, false], [19, true], [21, true]]);
  });
  it('9~19시만 열려 있으면 17시 칸은 그대로 두고, 닫혀 있던 19시부터만 새로 연다', () => {
    expect(apply([{ id: 'a', startMinute: 540, endMinute: 1140 }], 1080, 1320)).toEqual([[9, false], [11, false], [13, false], [15, false], [17, false], [19, true]]);
  });
  it('열린 칸과 같은 칸에 맞춘 구간이면 그 칸만 정확히 바뀐다', () => {
    expect(apply(day, 1140, 1380)).toEqual([[9, false], [11, false], [13, false], [15, false], [17, false], [19, true], [21, true]]);
  });
  it('닫힌 날에는 고른 구간을 그대로 연다', () => {
    const plan = planPriceRange([], 1080, 1320, 120);
    expect(plan.replace).toEqual([]);
    expect(plan.open).toEqual([{ startMinute: 1080, endMinute: 1320 }]);
  });
  it('열린 칸에 이어 닫힌 구간까지 고르면 닫힌 부분만 새로 연다', () => {
    const plan = planPriceRange([{ id: 'a', startMinute: 540, endMinute: 1140 }], 1020, 1380, 120);
    expect(plan.replace[0].pieces).toEqual([{ startMinute: 540, endMinute: 1020, priced: false }, { startMinute: 1020, endMinute: 1140, priced: true }]);
    expect(plan.open).toEqual([{ startMinute: 1140, endMinute: 1380 }]);
  });
  it('칸 하나도 안 되는 빈 구간은 열지 않는다', () => {
    expect(planPriceRange([{ id: 'a', startMinute: 540, endMinute: 1140 }], 1140, 1200, 120).open).toEqual([]);
  });
});

describe('후기·광고·도보', () => {
  it('후기는 이용이 끝난 앱 확정 예약만 남길 수 있다', () => {
    const now = kst('2026-12-20T12:00:00');
    expect(canReviewBooking({ status: 'confirmed', source: 'app', endsAt: kst('2026-12-20T11:00:00') }, now)).toBe(true);
    expect(canReviewBooking({ status: 'confirmed', source: 'app', endsAt: kst('2026-12-20T13:00:00') }, now)).toBe(false);
    expect(canReviewBooking({ status: 'cancelled', source: 'app', endsAt: kst('2026-12-20T11:00:00') }, now)).toBe(false);
    expect(canReviewBooking({ status: 'confirmed', source: 'phone', endsAt: kst('2026-12-20T11:00:00') }, now)).toBe(false);
  });
  it('말머리를 많은 순으로 세고, 같으면 목록 순서를 따르며 한 후기의 같은 말머리는 한 번만 센다', () => {
    expect(tallyReviewTags([{ tags: ['조명이 밝아요', '주차가 편해요'] }, { tags: ['주차가 편해요', '주차가 편해요'] }, { tags: ['잔디 상태가 좋아요'] }])).toEqual([
      { tag: '주차가 편해요', count: 2 },
      { tag: '잔디 상태가 좋아요', count: 1 },
      { tag: '조명이 밝아요', count: 1 },
    ]);
    expect(tallyReviewTags([])).toEqual([]);
  });
  it('광고는 기간 안에서만 켜지고, 신청만 했으면 requested 다', () => {
    const now = kst('2026-12-20T12:00:00');
    const base = { adRequestedDays: null, adStartsAt: null, adEndsAt: null };
    expect(adStateOf(base, now)).toBe('none');
    expect(adStateOf({ ...base, adRequestedDays: 7 }, now)).toBe('requested');
    expect(adStateOf({ adRequestedDays: null, adStartsAt: kst('2026-12-20T00:00:00'), adEndsAt: kst('2026-12-27T00:00:00') }, now)).toBe('active');
    expect(adStateOf({ adRequestedDays: null, adStartsAt: kst('2026-12-01T00:00:00'), adEndsAt: kst('2026-12-08T00:00:00') }, now)).toBe('none');
    expect(isAdActive({ adStartsAt: kst('2026-12-20T12:00:00'), adEndsAt: kst('2026-12-21T12:00:00') }, now)).toBe(true);
    expect(isAdActive({ adStartsAt: kst('2026-12-19T12:00:00'), adEndsAt: now }, now)).toBe(false);
  });
  it('도보 시간은 분당 70m 로 세고 1분 아래로는 내려가지 않는다', () => {
    expect(walkMinutes(560)).toBe(8);
    expect(walkMinutes(10)).toBe(1);
  });
});
