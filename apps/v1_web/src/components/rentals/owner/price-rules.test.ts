import { describe, expect, it } from 'vitest';
import { groupPriceRules, shiftDate } from './price-rules';

const rule = (id: string, weekday: number, startMinute = 1080, priceWon = 120000) => ({ id, weekday, startMinute, endMinute: 1440, priceWon });

describe('시간대별 가격 묶기', () => {
  it('시간과 가격이 같은 요일만 한 줄로 묶고 월요일부터 적는다', () => {
    expect(groupPriceRules([rule('a', 0), rule('b', 1), rule('c', 6, 1080, 150000)]).map((g) => [g.label, g.rules.map((r) => r.id)])).toEqual([
      ['월·일 18:00~24:00', ['a', 'b']],
      ['토 18:00~24:00', ['c']],
    ]);
    expect(groupPriceRules([0, 1, 2, 3, 4, 5, 6].map((d) => rule(String(d), d)))[0].label).toBe('매일 18:00~24:00');
  });

  it('달을 넘겨 날짜를 옮긴다', () => {
    expect(shiftDate('2026-12-29', 7)).toBe('2027-01-05');
    expect(shiftDate('2027-01-05', -7)).toBe('2026-12-29');
  });
});
