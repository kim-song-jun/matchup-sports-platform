import { describe, expect, it } from 'vitest';
import type { RentalSlotItem } from '@/types/rental';
import { RENTAL_ROWS_PER_VENUE, rentalFeedRows, type HomeRentalFilter } from './home-rental-feed';

const slot = (venue: string, hour: number, amountWon = 96000, discountPercent = 0, address = '경기 시흥시 1'): RentalSlotItem => ({
  venue: { id: venue, name: `${venue} 풋살장`, address, latitude: null, longitude: null, photoUrl: null, amenities: [], isAd: false },
  court: { id: `${venue}-B`, name: 'B코트', format: '5vs5', slotMinutes: 120, indoor: false },
  startsAt: `2026-12-31T${String(hour).padStart(2, '0')}:00:00+09:00`, endsAt: `2026-12-31T${String(hour + 2).padStart(2, '0')}:00:00+09:00`,
  state: 'free', baseAmountWon: discountPercent ? 120000 : amountWon, discountPercent, amountWon,
});
const ALL: HomeRentalFilter = { region: null, fromHour: null, discountOnly: false, womenOnly: false };

describe('홈 목록의 대관 줄', () => {
  it('빈 시간 한 칸이 한 줄이 되고 할인은 정가와 함께 온다', () => {
    const [row] = rentalFeedRows([slot('가', 18, 96000, 20)], '2026-12-31', ALL);
    expect(row).toMatchObject({ kind: 'rental', title: '가 풋살장 B코트', detail: '2시간 · 5vs5 · 실외', cost: '96,000원', listPrice: '120,000원', discountPercent: 20 });
    expect(row.href).toBe('/rentals/가?date=2026-12-31&court=%EA%B0%80-B&start=2026-12-31T18%3A00%3A00%2B09%3A00');
  });
  it('구장 하나는 가장 이른 시간부터 3줄까지만 보여 준다', () => {
    const rows = rentalFeedRows([6, 8, 10, 12, 14].map((hour) => slot('가', hour)), '2026-12-31', ALL);
    expect(rows).toHaveLength(RENTAL_ROWS_PER_VENUE);
    expect(rows.map((row) => row.startsAt.slice(11, 13))).toEqual(['06', '08', '10']);
  });
  it('할인 중만 보기는 할인 없는 칸을 빼고, 여성 전용은 대관을 전부 뺀다', () => {
    const items = [slot('가', 18), slot('나', 18, 96000, 20)];
    expect(rentalFeedRows(items, '2026-12-31', { ...ALL, discountOnly: true }).map((row) => row.title)).toEqual(['나 풋살장 B코트']);
    expect(rentalFeedRows(items, '2026-12-31', { ...ALL, womenOnly: true })).toEqual([]);
  });
  it('시간·지역 조건을 대관 목록과 똑같이 따른다', () => {
    const items = [slot('가', 18), slot('가', 20), slot('나', 20, 96000, 0, '서울 마포구 1')];
    expect(rentalFeedRows(items, '2026-12-31', { ...ALL, fromHour: 20, region: '경기' }).map((row) => row.title)).toEqual(['가 풋살장 B코트']);
  });
});
