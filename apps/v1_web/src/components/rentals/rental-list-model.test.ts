import { describe, expect, it } from 'vitest';
import type { RentalSlotItem } from '@/types/rental';
import { inRegion, venueCards, type RentalListFilter } from './rental-list-model';

const item = (venue: string, court: string, hour: string, amountWon: number, discountPercent = 0, address = '경기 수원시 영통구 1'): RentalSlotItem => ({
  venue: { id: venue, name: `${venue} 구장`, address, latitude: null, longitude: null, photoUrl: null, amenities: ['샤워실'], isAd: false },
  court: { id: court, name: court, format: '5vs5', slotMinutes: 120, indoor: false },
  startsAt: `2026-12-31T${hour}:00:00+09:00`, endsAt: '2026-12-31T23:00:00+09:00', state: 'free', baseAmountWon: amountWon, discountPercent, amountWon,
});
const ALL: RentalListFilter = { region: null, fromHour: null, discountOnly: false, query: '' };

describe('대관 목록', () => {
  it('구장별로 묶고 같은 시각은 싼 코트 하나만 남긴다', () => {
    const cards = venueCards([item('가', 'A', '18', 120000), item('가', 'B', '18', 96000), item('가', 'A', '20', 120000), item('나', 'C', '18', 90000)], ALL);
    expect(cards.map((card) => [card.venue.id, card.slots.map((slot) => slot.court.id), card.minAmountWon])).toEqual([['가', ['B', 'A'], 96000], ['나', ['C'], 90000]]);
  });

  it('시간·할인·검색어로 거르고, 남는 시간이 없는 구장은 뺀다', () => {
    const items = [item('가', 'A', '18', 100000), item('나', 'C', '21', 90000, 25)];
    expect(venueCards(items, { ...ALL, fromHour: 20 }).map((card) => card.venue.id)).toEqual(['나']);
    expect(venueCards(items, { ...ALL, discountOnly: true }).map((card) => card.venue.id)).toEqual(['나']);
    expect(venueCards(items, { ...ALL, query: '가 샤워실' }).map((card) => card.venue.id)).toEqual(['가']);
  });

  it('긴 도 이름으로 적힌 주소도 그 지역으로 본다', () => {
    expect(inRegion('충청남도 천안시 1', '충남')).toBe(true);
    expect(inRegion('충청북도 청주시 1', '충남')).toBe(false);
    expect(inRegion('경기도 수원시 1', '경기')).toBe(true);
  });
});

describe('목록 순서: 광고 → 우리 팀 홈구장 → 나머지', () => {
  const withAd = (venueId: string, isAd: boolean): RentalSlotItem => {
    const base = item(venueId, 'A', '18', 100000);
    return { ...base, venue: { ...base.venue, isAd } };
  };
  it('광고가 맨 위, 홈구장이 그다음, 나머지는 서버 순서를 지킨다', () => {
    const items = [withAd('가', false), withAd('나', false), withAd('다', true), withAd('라', false)];
    expect(venueCards(items, ALL, new Set(['라'])).map((card) => card.venue.id)).toEqual(['다', '라', '가', '나']);
  });
  it('광고이면서 홈구장이면 두 표시가 다 켜진다', () => {
    const [card] = venueCards([withAd('가', true)], ALL, new Set(['가']));
    expect([card.isAd, card.isHome]).toEqual([true, true]);
  });
});
