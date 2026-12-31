import { venueCards } from '@/components/rentals/rental-list-model';
import { lengthLabel, won } from '@/components/rentals/rental-format';
import type { RentalSlotItem } from '@/types/rental';
import type { HomeFeedRow } from './home-match-feed-model';

/** 구장 하나가 홈 목록을 다 차지하지 않게, 한 구장에서 가장 이른 시간 이만큼만 보여 준다. 나머지는 대관 목록에서 본다. */
export const RENTAL_ROWS_PER_VENUE = 3;

export interface HomeRentalFilter {
  region: string | null;
  fromHour: number | null;
  discountOnly: boolean;
  womenOnly: boolean;
}

/** 대관의 빈 시간을 홈 목록 한 줄씩으로 바꾼다. 대관에는 성별 조건이 없어 「여성 전용」을 켜면 나오지 않는다. */
export function rentalFeedRows(items: RentalSlotItem[], date: string, filter: HomeRentalFilter): HomeFeedRow[] {
  if (filter.womenOnly) return [];
  const cards = venueCards(items, { region: filter.region, fromHour: filter.fromHour, discountOnly: filter.discountOnly, query: '' });
  return cards.flatMap((card) =>
    card.slots.slice(0, RENTAL_ROWS_PER_VENUE).map((slot): HomeFeedRow => ({
      kind: 'rental',
      href: `/rentals/${card.venue.id}?${new URLSearchParams({ date, court: slot.court.id, start: slot.startsAt })}`,
      startsAt: slot.startsAt,
      title: `${card.venue.name} ${slot.court.name}`,
      detail: [lengthLabel((Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60_000), slot.court.format, slot.court.indoor ? '실내' : '실외'].join(' · '),
      cost: won(slot.amountWon),
      listPrice: slot.discountPercent ? won(slot.baseAmountWon) : null,
      discountPercent: slot.discountPercent || null,
      sport: '풋살',
      image: card.venue.photoUrl,
      count: null,
      genderOnly: null,
      venueFixed: true,
    })),
  );
}
