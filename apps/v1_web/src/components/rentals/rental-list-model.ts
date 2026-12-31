import type { RentalSlotItem } from '@/types/rental';
import { clock } from './rental-format';

/** 구장에는 지역 코드가 없어 주소 앞머리로 거른다. 긴 이름으로 적힌 주소도 같은 지역이다. */
const FULL_PROVINCE: Record<string, string> = { 충북: '충청북', 충남: '충청남', 전북: '전라북', 전남: '전라남', 경북: '경상북', 경남: '경상남' };

export const inRegion = (address: string, region: string) => address.startsWith(region) || (FULL_PROVINCE[region] !== undefined && address.startsWith(FULL_PROVINCE[region]));

export const EVENING_HOUR = 20;

export interface RentalListFilter {
  region: string | null;
  fromHour: number | null;
  discountOnly: boolean;
  query: string;
}

export interface RentalVenueCard {
  venue: RentalSlotItem['venue'];
  formats: string[];
  /** 「실외」·「샤워실」처럼 카드 둘째 줄에 덧붙이는 말. */
  traits: string[];
  /** 시작 시각마다 가장 싼 코트 하나. 코트는 상세에서 바꾼다. */
  slots: RentalSlotItem[];
  minAmountWon: number;
  /** 구장주가 신청하고 어드민이 승인한 광고. 목록 맨 위에 「광고」 표시와 함께 나온다. */
  isAd: boolean;
  /** 내가 팀장·매니저인 팀의 홈구장. 광고 다음에 나온다. */
  isHome: boolean;
}

export function venueCards(items: RentalSlotItem[], filter: RentalListFilter, homeVenueIds: ReadonlySet<string> = new Set()): RentalVenueCard[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  const byVenue = new Map<string, RentalSlotItem[]>();
  for (const item of items) {
    const text = [item.venue.name, item.venue.address, ...item.venue.amenities, item.court.name, item.court.format, item.court.indoor ? '실내' : '실외'].join(' ').toLowerCase();
    if (filter.region && !inRegion(item.venue.address, filter.region)) continue;
    if (filter.fromHour !== null && Number(clock(item.startsAt).slice(0, 2)) < filter.fromHour) continue;
    if (filter.discountOnly && !item.discountPercent) continue;
    if (!words.every((word) => text.includes(word))) continue;
    byVenue.set(item.venue.id, [...(byVenue.get(item.venue.id) ?? []), item]);
  }
  const rank = (card: RentalVenueCard) => (card.isAd ? 0 : card.isHome ? 1 : 2);
  const cards = [...byVenue.values()].map((list) => {
    const byStart = new Map<string, RentalSlotItem>();
    for (const item of list) {
      const best = byStart.get(item.startsAt);
      if (!best || item.amountWon < best.amountWon) byStart.set(item.startsAt, item);
    }
    const slots = [...byStart.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const traits = [...new Set(list.map((item) => (item.court.indoor ? '실내' : '실외'))), ...(list[0].venue.amenities.includes('샤워실') ? ['샤워실'] : [])];
    const { venue } = list[0];
    return { venue, formats: [...new Set(list.map((item) => item.court.format))].sort(), traits, slots, minAmountWon: Math.min(...slots.map((slot) => slot.amountWon)), isAd: venue.isAd, isHome: homeVenueIds.has(venue.id) };
  });
  // 광고 → 우리 팀 홈구장 → 나머지. Array.sort 는 안정 정렬이라 같은 묶음은 서버가 준 순서를 지킨다.
  return cards.sort((a, b) => rank(a) - rank(b));
}
