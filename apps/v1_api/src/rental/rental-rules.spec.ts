import { bookingNo, canTransition, fitsOpenSlot, overlaps, quotePrice, slotsOn, type DiscountRule, type OpenTimeRule } from './rental-rules';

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
    kind: 'weekly', weekday, date: null, startMinute, endMinute, validFrom: null, validUntil: null, ...extra,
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
    const day: OpenTimeRule = { kind: 'date', weekday: null, date: wed, startMinute: 1080, endMinute: 1200, validFrom: null, validUntil: null };
    expect(slotsOn([day, weekly(3, 1080, 1320)], 120, wed).map((x) => x.startMinute)).toEqual([1080, 1200]);
  });
  it('예약은 칸과 정확히 맞아야 한다', () => {
    const rules = [weekly(3, 1080, 1440)];
    expect(fitsOpenSlot(rules, 120, kst('2026-12-16T20:00:00'), kst('2026-12-16T22:00:00'))).toBe(true);
    expect(fitsOpenSlot(rules, 120, kst('2026-12-16T22:00:00'), kst('2026-12-17T00:00:00'))).toBe(true);
    expect(fitsOpenSlot(rules, 120, kst('2026-12-16T19:00:00'), kst('2026-12-16T21:00:00'))).toBe(false);
    expect(fitsOpenSlot(rules, 120, kst('2026-12-16T16:00:00'), kst('2026-12-16T18:00:00'))).toBe(false);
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
