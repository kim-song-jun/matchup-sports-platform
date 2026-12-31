import { isVenueFixed } from '@/components/browse/browse-filters';
import { getCapacity } from '@/components/matches/matches.card-model';
import { parseCostNote } from '@/components/team-matches/team-match-cost-note';
import type { MatchCardModel } from '@/components/matches/matches.types';
import type { V1Match, V1TeamMatch } from '@/types/api';

export type HomeFeedRow = {
  kind: 'team' | 'personal' | 'rental';
  href: string;
  startsAt: string;
  title: string;
  detail: string;
  cost: string | null;
  sport: string | null;
  image: string | null;
  count: string | null;
  genderOnly: '남' | '여' | null;
  venueFixed: boolean;
  /** 대관 줄만: 할인 전 가격과 할인율. */
  listPrice?: string | null;
  discountPercent?: number | null;
};

/** 두 목록을 시작 시각순으로 섞는다. `fromHour` 는 KST 시(時) 기준. */
export function buildHomeFeed(matches: V1Match[], teamMatches: V1TeamMatch[], fixedOnly: boolean): HomeFeedRow[] {
  const rows: HomeFeedRow[] = [
    ...matches.map((match): HomeFeedRow => {
      // 정원을 못 읽는 응답에는 목업 값을 쓰지 않는다 — 0 이면 인원 문구를 뺀다.
      const { current, capacity } = getCapacity(match, {} as MatchCardModel);
      return {
        kind: 'personal',
        href: `/matches/${match.matchId ?? match.id}`,
        startsAt: match.startsAt,
        title: match.title,
        detail: join(match.place?.name ?? match.placeName, match.levelLabel),
        cost: match.costNote ? `참가비 ${match.costNote}` : null,
        genderOnly: match.genderRule === '남' || match.genderRule === '여' ? match.genderRule : null,
        venueFixed: isVenueFixed(match.place?.name ?? match.placeName),
        sport: match.sport?.name ?? match.sportName ?? null,
        image: match.imageUrl ?? null,
        count: capacity > 0 ? `모집 ${current}/${capacity}명` : null,
      };
    }),
    ...teamMatches.flatMap((match): HomeFeedRow[] => match.startsAt ? [{
      kind: 'team',
      href: `/team-matches/${match.teamMatchId ?? match.id}`,
      startsAt: match.startsAt,
      title: match.title,
      detail: join(match.place?.name ?? match.placeName, match.levelLabel, isVenueFixed(match.place?.name ?? match.placeName) ? '구장 확정' : null),
      cost: teamCost(match.costNote),
      genderOnly: match.genderRule === '남' || match.genderRule === '여' ? match.genderRule : null,
      venueFixed: isVenueFixed(match.place?.name ?? match.placeName),
      sport: match.sport?.name ?? match.sportName ?? null,
      image: match.imageUrl ?? null,
      count: null,
    }] : []),
  ];
  return rows
    .filter((row) => !fixedOnly || row.venueFixed)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

function teamCost(costNote: string | null | undefined): string | null {
  const { opponentCost } = parseCostNote(costNote);
  if (opponentCost === null) return costNote ?? null;
  return opponentCost === 0 ? '무료 초청' : `팀당 ${opponentCost.toLocaleString('ko-KR')}원`;
}

function join(...parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join(' · ');
}

