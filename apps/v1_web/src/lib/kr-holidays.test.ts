import { describe, expect, it } from 'vitest';
import { KR_HOLIDAYS, krHolidayName } from './kr-holidays';

describe('한국 공휴일 목록', () => {
  it('모든 키가 실제 있는 날짜(YYYY-MM-DD)이고 이름이 비어 있지 않다', () => {
    for (const [key, name] of Object.entries(KR_HOLIDAYS)) {
      expect(key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${key}T00:00:00Z`).toISOString().slice(0, 10)).toBe(key);
      expect(name.trim()).not.toBe('');
    }
  });

  it('월력요항 기준 날짜를 돌려준다 — 대체공휴일·2026년 새 공휴일 포함', () => {
    expect(krHolidayName('2026-12-25')).toBe('성탄절');
    expect(krHolidayName('2026-10-05')).toBe('대체공휴일'); // 개천절(토) 대체
    expect(krHolidayName('2026-05-01')).toBe('노동절');
    expect(krHolidayName('2026-07-17')).toBe('제헌절');
    expect(krHolidayName('2027-02-09')).toBe('대체공휴일'); // 설날(일) 대체
  });

  it('공휴일이 아닌 날은 undefined — 추석이 토요일과만 겹친 2026-09-28 도 평일이다', () => {
    expect(krHolidayName('2026-09-28')).toBeUndefined();
    expect(krHolidayName('2026-12-24')).toBeUndefined();
    expect(krHolidayName('toString')).toBeUndefined();
  });
});
