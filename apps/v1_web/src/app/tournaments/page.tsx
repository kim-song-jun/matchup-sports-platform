import { DISCOVERY_QUERY_KEYS, readCompetitionDiscovery, competitionDiscoverySeedPath, competitionSports } from '@/lib/competition-discovery';
import type { Metadata } from 'next';
import { JsonLd } from '@/components/seo/json-ld';
import { parseCompetitionKind } from '@/components/v1-ui/competition-kind-segment';
import { firstSearchParam, hasListFilter, tournamentPromoSeedPath, type CompetitionMatchDaySeed, type TournamentListSeed, type TournamentPromoSeed } from '@/lib/public-list-seed';
import { fetchSeoMasterSports, fetchSeoSeedWithTime } from '@/lib/seo-list';
import { buildItemListLd } from '@/lib/structured-data';
import type { V1CompetitionMatchDay, V1TournamentListPage } from '@/types/api';
import { buildTournamentListMetadata, tournamentListCanonical, tournamentListTitle } from './tournament-list-metadata';
import { TournamentsListPageClient } from './tournaments-list-client';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const ITEM_LIST_FILTER_PARAMS = DISCOVERY_QUERY_KEYS;

// matches/page.tsx 와 같은 이유 — 빌드 타임 프리렌더를 끈다(빈 seed 가 구워진다).
export const revalidate = 0;

function discoveryFilters(params: Awaited<SearchParams>) {
  const query = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => {
    const first = firstSearchParam(value);
    return first === null ? [] : [[key, first]];
  }));
  return readCompetitionDiscovery(query, parseCompetitionKind(firstSearchParam(params.kind), 'all'));
}

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  return buildTournamentListMetadata(discoveryFilters(await searchParams).kind);
}

export default async function TournamentsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = discoveryFilters(params);
  const kind = filters.kind;
  // 클라이언트와 같은 양의 안전한 정수 규칙. 두 번째 페이지부터는 첫 페이지 seed가
  // 실제 화면과 다르므로 불필요한 조회와 잘못된 ItemList를 모두 생략한다.
  const rawPage = firstSearchParam(params.page);
  const parsedPage = rawPage !== null && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const nonFirstPage = Number.isSafeInteger(parsedPage) && parsedPage > 1;
  const sports = nonFirstPage ? [] : await fetchSeoMasterSports();
  const query = nonFirstPage ? null : competitionDiscoverySeedPath(filters, competitionSports(sports));
  // 배너와 「오늘 경기」는 모든 페이지에 있고 종류 탭만 따른다.
  const promoQuery = tournamentPromoSeedPath(kind);
  const read = (path: string | null, label: string) => path
    ? fetchSeoSeedWithTime<V1TournamentListPage>(path, label, { cache: 'no-store' })
    : null;
  const [seeded, promo, day] = await Promise.all([
    read(query, 'tournaments'),
    read(promoQuery, 'tournaments-promo'),
    fetchSeoSeedWithTime<V1CompetitionMatchDay>(`/tournaments/match-day?kind=${kind}`, 'tournaments-match-day', { cache: 'no-store' }),
  ]);
  // A partial promo list would be re-sorted wrongly, so only a complete one is a seed.
  const promoSeed: TournamentPromoSeed = promo && !promo.data.pageInfo.hasNext
    ? { query: promoQuery, items: promo.data.items, fetchedAt: promo.fetchedAt }
    : { query: promoQuery };
  const matchDaySeed: CompetitionMatchDaySeed | undefined = day ? { kind, data: day.data, fetchedAt: day.fetchedAt } : undefined;
  const seed: TournamentListSeed | undefined = seeded && query
    ? { kind, page: seeded.data, query, sports, fetchedAt: seeded.fetchedAt }
    : undefined;
  const hasFilters = hasListFilter(params, ITEM_LIST_FILTER_PARAMS);
  const itemListAllowed = !hasFilters && seed !== undefined && seed.query === competitionDiscoverySeedPath({ kind }, sports);

  return (
    <>
      {seed && itemListAllowed && seed.page.items.length > 0 ? (
        <JsonLd
          data={buildItemListLd(
            tournamentListTitle(kind),
            tournamentListCanonical(kind),
            seed.page.items.map((item) => ({ name: item.title, path: `/tournaments/${item.id}` })),
          )}
        />
      ) : null}
      <TournamentsListPageClient seed={seed} promoSeed={promoSeed} matchDaySeed={matchDaySeed} />
    </>
  );
}
