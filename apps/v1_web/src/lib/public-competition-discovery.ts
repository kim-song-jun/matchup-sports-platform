import { fetchPublicV1 } from '@/lib/seo';
import type { V1TournamentDetail, V1TournamentFixture, V1TournamentListItem } from '@/types/api';

export type PublicTournamentFixture = {
  tournamentId: string;
  tournamentTitle: string;
  sportName: string;
  fixture: V1TournamentFixture;
};

export type PublicDiscoveryResult<T> = { items: T[] | null; failedSources: string[] };
type Paged<T> = { items: T[]; nextCursor?: string | null; pageInfo?: { hasNext: boolean; nextCursor: string | null } };

export async function fetchPublicPages<T>(path: string, options: { cache?: 'no-store'; status?: string; query?: Readonly<Record<string, string>> } = {}): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const query = new URLSearchParams({ ...options.query, limit: '50' });
    if (options.status) query.set('status', options.status);
    if (cursor) query.set('cursor', cursor);
    const result = await fetchPublicV1<Paged<T>>(`${path}?${query}`, options.cache ? { cache: options.cache } : {});
    if (!result) throw new Error(`목록 엔드포인트 404: ${path}`);
    items.push(...result.items);
    cursor = result.pageInfo ? (result.pageInfo.hasNext ? result.pageInfo.nextCursor : null) : (result.nextCursor ?? null);
    if (result.pageInfo?.hasNext && !cursor) throw new Error(`다음 공개 목록 커서 누락: ${path}`);
    if (cursor) {
      if (seen.has(cursor)) throw new Error(`공개 목록 커서 반복: ${path}`);
      seen.add(cursor);
    }
  } while (cursor);
  return items;
}

/** 기본 탐색의 7일 제한 밖 기록도 공개 API의 동일 권한·삭제 필터를 통해서만 조회한다. */
export async function collectPublicMatchInventory<T extends { id?: string; matchId?: string; teamMatchId?: string }>(path: '/matches' | '/team-matches'): Promise<PublicDiscoveryResult<T>> {
  const rows = new Map<string, T>();
  const failedSources: string[] = [];
  let successes = 0;
  // expired는 과거 시작 경기 전체, completed/cancelled는 미래 일정인 확정·취소 행까지 보완한다.
  for (const status of [undefined, 'completed', 'cancelled', 'expired']) {
    const source = status ? `${path}?status=${status}` : path;
    try {
      const items = await fetchPublicPages<T>(path, { cache: 'no-store', status });
      successes += 1;
      for (const item of items) {
        const id = item.teamMatchId ?? item.matchId ?? item.id;
        if (id) rows.set(id, item);
      }
    } catch (error) {
      console.error(`[seo] 공개 경기 목록 조회 실패: ${source}`, error);
      failedSources.push(source);
    }
  }
  return { items: successes ? [...rows.values()] : null, failedSources };
}

type PublicTournamentDetail = { item: V1TournamentListItem; detail: V1TournamentDetail };

/** 공개 목록을 통과한 상세를 한 번씩 읽어 대진·후기 등의 발행 판단에 함께 쓴다. */
export async function collectPublicTournamentDetails(
  tournaments: V1TournamentListItem[],
): Promise<PublicDiscoveryResult<PublicTournamentDetail>> {
  const eligible = tournaments.filter((item) => item.kind === 'regular_league' || item.status !== 'draft');
  const rows: Array<PublicTournamentDetail | undefined> = new Array(eligible.length);
  const failures: Array<string | undefined> = new Array(eligible.length);
  let successes = 0;
  let next = 0;
  // 공개 여부는 최신 목록으로 판정하고 상세는 기존 300초 캐시를 재사용한다.
  // 차가운 캐시도 두 건씩 읽어 API 부하를 제한하며 반환 순서는 입력과 같게 유지한다.
  async function worker() {
    while (next < eligible.length) {
      const index = next++;
      const item = eligible[index]!;
      const source = `/tournaments/${encodeURIComponent(item.id)}`;
      try {
        const detail = await fetchPublicV1<V1TournamentDetail>(source);
        successes += 1;
        if (detail) rows[index] = { item, detail };
      } catch (error) {
        console.error(`[seo] 공개 대회 상세 조회 실패: ${source}`, error);
        failures[index] = source;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, eligible.length) }, worker));
  const failedSources = failures.filter((source): source is string => source !== undefined);
  return {
    items: successes || failedSources.length === 0 ? rows.filter((row): row is PublicTournamentDetail => row !== undefined) : null,
    failedSources,
  };
}

/** 경기 상세의 대표 주소가 대회 경기 주소(`/tournaments/:id/matches/:fixtureId`)인 대회인가. 정규 리그의 경기는 리그 경기 주소가 대표다. */
export function hasTournamentFixturePages(kind: V1TournamentDetail['kind']): boolean {
  return kind !== 'regular_league';
}

export function publicTournamentFixtures(details: PublicTournamentDetail[]): PublicTournamentFixture[] {
  return details.flatMap(({ item, detail }) => !hasTournamentFixturePages(item.kind) ? [] : detail.fixtures.map((fixture) => ({
    tournamentId: item.id, tournamentTitle: item.title, sportName: item.sport.name, fixture,
  })));
}

/** 리그 경기 모양은 대회 경기와 다르다. 기존 AI 안내의 대회 경기 수집 계약을 유지한다. */
export async function collectPublicTournamentFixtures(tournaments: V1TournamentListItem[]): Promise<PublicDiscoveryResult<PublicTournamentFixture>> {
  const details = await collectPublicTournamentDetails(tournaments.filter((item) => item.kind !== 'regular_league'));
  return { items: details.items ? publicTournamentFixtures(details.items) : null, failedSources: details.failedSources };
}

/**
 * 공개 리그 목록에 있는 리그의 경기만 남긴다. 팀 매치 목록은 리그가 공개이기만 하면 경기를 내주지만,
 * 경기 화면은 리그의 공개 상세가 있어야 열리므로(없으면 404) 발견 목록은 같은 기준을 따라야 한다.
 */
export function publicLeagueFixtures<T extends { league?: { leagueId: string } | null }>(
  teamMatches: readonly T[],
  publicLeagues: ReadonlyArray<{ leagueId: string }>,
): Array<T & { league: { leagueId: string } }> {
  const publicIds = new Set(publicLeagues.map(({ leagueId }) => leagueId));
  return teamMatches.filter((item): item is T & { league: { leagueId: string } } =>
    item.league != null && publicIds.has(item.league.leagueId));
}
