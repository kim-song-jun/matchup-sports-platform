import { getCapacity } from '@/components/matches/matches.card-model';
import type { MatchCardModel } from '@/components/matches/matches.types';
import type { V1Match, V1TeamMatch } from '@/types/api';

export type HomeFeedRow = {
  kind: 'team' | 'personal';
  href: string;
  startsAt: string;
  title: string;
  detail: string;
  cost: string | null;
  sport: string | null;
  image: string | null;
  count: string | null;
};

/** 두 목록을 시작 시각순으로 섞는다. `fromHour` 는 KST 시(時) 기준. */
export function buildHomeFeed(matches: V1Match[], teamMatches: V1TeamMatch[], fromHour: number | null): HomeFeedRow[] {
  const rows: HomeFeedRow[] = [
    ...matches.map((match): HomeFeedRow => {
      // 정원을 못 읽는 응답에는 목업 값을 쓰지 않는다 — 0 이면 인원 문구를 뺀다.
      const { current, capacity } = getCapacity(match, {} as MatchCardModel);
      return {
        kind: 'personal',
        href: `/matches/${match.matchId ?? match.id}`,
        startsAt: match.startsAt,
        title: match.title,
        detail: join(match.place?.name ?? match.placeName, match.levelLabel, match.genderRule),
        cost: match.costNote ?? null,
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
      detail: join(match.hostTeam?.name ?? match.hostTeamName, match.place?.name ?? match.placeName, match.levelLabel, match.genderRule),
      cost: match.costNote ?? null,
      sport: match.sport?.name ?? match.sportName ?? null,
      image: match.imageUrl ?? null,
      count: null,
    }] : []),
  ];
  return rows
    .filter((row) => fromHour === null || kstHour(row.startsAt) >= fromHour)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

function join(...parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join(' · ');
}

function kstHour(iso: string) {
  return new Date(Date.parse(iso) + 9 * 3_600_000).getUTCHours();
}
