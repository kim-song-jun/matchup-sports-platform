import type { MetadataRoute } from 'next';
import { absoluteSiteUrl, fetchPublicV1 } from '@/lib/seo';
import { PUBLIC_SITE_ROUTES } from '@/lib/public-site/routes';
import { fixtureDetailHref } from '@/lib/fixture-detail-route';
import {
  collectPublicMatchInventory,
  collectPublicTournamentDetails,
  fetchPublicPages,
  publicLeagueFixtures,
  publicTournamentFixtures,
  type PublicDiscoveryResult,
} from '@/lib/public-competition-discovery';
import type {
  V1Match,
  V1Notice,
  V1NoticesResponse,
  V1Team,
  V1TeamMatch,
  V1TournamentFixture,
  V1TournamentListItem,
} from '@/types/api';
import type { V1PublicLeagueListItem, V1PublicLeagueListResponse } from '@/types/league-match';

// 0 = 빌드 타임 프리렌더를 끈다. API에 못 닿는 CI 빌드에서 구운 사이트맵(정적 라우트만
// 8개)이 배포 직후 서빙되던 사고 재발 방지(메모: isr-serves-build-time-empty-cache).
// 일반 sitemap 조회는 fetchPublicV1의 300초 캐시를 쓰고, 공개 여부가 바뀌는 리그 조회는 no-store로 최신 상태를 확인한다.
export const revalidate = 0;

// 리그(/league-matches)는 대회(/tournaments)와 같은 "대회 유형" 축인데도 sitemap엔
// 아예 없었다 — 그룹 C 리그 발견성 감사(Task 153 Wave 3)에서 대회와 동급
// priority/changeFrequency로 실었다.
//
// 그 뒤 목록이 통합 목록으로 넘어가면서(2026-09-01) **싣는 대상이 바뀌었다**: 아래
// STATIC_ROUTES 에서 목록 주소는 빠졌고, 대신 리그 **개별 페이지**를 sitemap() 본문에서
// 싣는다. 발견성은 그대로고, 크롤러가 리다이렉트를 한 번 더 도는 것만 없앴다.
const STATIC_ROUTES: Array<{ path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'] }> = [
  { path: '/landing', priority: 1, changeFrequency: 'weekly' },
  { path: '/matches', priority: 0.9, changeFrequency: 'hourly' },
  { path: '/teams', priority: 0.8, changeFrequency: 'daily' },
  { path: '/team-matches', priority: 0.8, changeFrequency: 'hourly' },
  // 목록 필터 주소(?kind=)는 싣지 않는다 — 크롤러는 /tournaments 하나에서 목록으로 들어온다.
  { path: '/tournaments', priority: 0.9, changeFrequency: 'daily' },
  // League list/detail aliases redirect; only canonical destinations are indexed.
  { path: '/events', priority: 0.8, changeFrequency: 'daily' },
  { path: '/notices', priority: 0.5, changeFrequency: 'daily' },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: absoluteSiteUrl(route.path),
    priority: route.priority,
    changeFrequency: route.changeFrequency,
  }));
  // 도움말·이용 대상·문의 페이지는 콘텐츠 모듈이 경로와 갱신일을 가진다(가이드는 편마다).
  const publicSiteEntries = PUBLIC_SITE_ROUTES.map((route) =>
    sitemapEntry(route.path, route.sitemapPriority, 'monthly', route.lastModified),
  );

  // 목록 하나라도 실패하면 거부한다 — 일부만 담은 사이트맵은 빠진 주소를 "사라진 주소"로 읽게 한다(공지 RSS 와 같은 규칙).
  const reads = [
    requireInventory(collectPublicMatchInventory<V1Match>('/matches'), '/matches'),
    fetchPublicPages<V1Team>('/teams'),
    requireInventory(collectPublicMatchInventory<V1TeamMatch>('/team-matches'), '/team-matches'),
    fetchPublicPages<V1TournamentListItem>('/tournaments', { cache: 'no-store', query: { kind: 'all' } }),
    fetchNoticeItems(),
    fetchLeagueItems(),
  ] as const;
  const [matches, teams, teamMatches, tournaments, notices, leagues] = await Promise.all(reads).catch(async (error) => {
    await Promise.allSettled(reads); // 응답을 정한 뒤에 남는 조회를 두지 않는다.
    throw error;
  });
  const tournamentDetails = await collectTournamentDetailsOrFail(tournaments);
  const tournamentFixtures = publicTournamentFixtures(tournamentDetails);
  const reviewedTournamentIds = new Set(tournamentDetails
    .filter(({ detail }) => detail.reviewsTotalCount > 0).map(({ item }) => item.id));

  const entries: MetadataRoute.Sitemap = [
    ...staticEntries,
    ...publicSiteEntries,
    ...matches.flatMap((item) => {
      const id = item.matchId ?? item.id;
      return id ? [sitemapEntry(`/matches/${id}`, 0.7, 'daily', matchLastModified(item))] : [];
    }),
    ...teams.map((item) => sitemapEntry(`/teams/${item.id}`, 0.6, 'weekly', item.updatedAt)),
    // 리그 경기는 리그의 공개 상세가 있을 때만 열린다 — 없는 리그의 경기는 어느 주소로도 싣지 않는다.
    ...teamMatches.filter((item) => !item.league).flatMap((item) => {
      const id = teamMatchId(item);
      return id ? [sitemapEntry(`/team-matches/${encodeURIComponent(id)}`, 0.7, 'daily', matchLastModified(item))] : [];
    }),
    ...publicLeagueFixtures(teamMatches, leagues).flatMap((item) => {
      const id = teamMatchId(item);
      return id ? [sitemapEntry(fixtureDetailHref({
        isRegularLeague: true, competitionId: item.league.leagueId, fixtureId: id,
      }), 0.7, 'daily', matchLastModified(item))] : [];
    }),
    ...tournaments.flatMap((item) => {
      const root = sitemapEntry(`/tournaments/${item.id}`, 0.8, 'daily', item.updatedAt);
      const reviews = reviewedTournamentIds.has(item.id)
        ? [sitemapEntry(`/tournaments/${item.id}/reviews`, 0.5, 'weekly', item.updatedAt)] : [];
      // 리그의 대진·결과는 통합 상세/전용 경기 주소에 있다. 대회용 하위 경로를 만들지 않는다.
      if (item.kind === 'regular_league') return [root, ...reviews];
      return [
        root,
        sitemapEntry(`/tournaments/${item.id}/bracket`, 0.6, 'daily', item.updatedAt),
        // 결과·시상 화면은 끝난 대회에서만 내용이 채워진다(llms-full 도 같은 조건으로 결과 주소를 싣는다).
        ...(item.status === 'completed' ? [
          sitemapEntry(`/tournaments/${item.id}/results`, 0.6, 'daily', item.updatedAt),
          sitemapEntry(`/tournaments/${item.id}/awards`, 0.5, 'weekly', item.updatedAt),
        ] : []),
        ...reviews,
        ...(item.campaignSlug
          ? [sitemapEntry(`/tournaments/campaigns/${item.campaignSlug}`, 0.9, 'daily', item.updatedAt)]
          : []),
      ];
    }),
    ...notices.flatMap((item) => {
      const id = item.id ?? item.noticeId;
      return id ? [sitemapEntry(`/notices/${id}`, 0.4, 'monthly', item.publishedAt)] : [];
    }),
    // draft(준비 중) 리그도 포함한다 — 대회의 draft와 달리 다르다: 공개 목록 화면
    // (지금은 통합 목록 tournaments/tournaments-list-client.tsx)이 '준비 중'을 정식 상태 필터 옵션으로 노출해서
    // 이미 로그인 없이 브라우징 가능하다(admin이 아직 공개 안 한 대회 draft와 다른 개념 —
    // 리그의 draft는 "팀은 모였지만 대진이 아직 안 생성된" 상태다). 로그인 없이 보이는
    // 화면을 sitemap에서만 숨기면 "브라우징은 되는데 검색은 안 되는" 불일치가 생긴다.
    ...leagues.map((item) => sitemapEntry(`/tournaments/${item.leagueId}`, 0.7, 'daily')),
    ...tournamentFixtures.map((item) => sitemapEntry(fixtureDetailHref({
      isRegularLeague: false, competitionId: item.tournamentId, fixtureId: item.fixture.id,
    }), 0.6, 'daily', fixtureLastModified(item.fixture))),
  ];
  // 통합 대회 목록과 리그 목록이 같은 공개 리그를 반환할 수 있다. 최종 주소는 한 번만 싣는다.
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.url)) return false;
    seen.add(entry.url);
    return true;
  });
}

const teamMatchId = (item: V1TeamMatch) => item.teamMatchId ?? item.matchId ?? item.id;

// 경기 주소의 lastmod 는 결과 확정(완료) 시각이고, 없으면 행의 갱신 시각이다. 둘 다 없으면 지어내지 않고 싣지 않는다.
const matchLastModified = (item: Pick<V1Match, 'completedAt' | 'updatedAt'>) => item.completedAt ?? item.updatedAt;
const fixtureLastModified = (fixture: Pick<V1TournamentFixture, 'result' | 'updatedAt'>) =>
  fixture.result?.recordedAt ?? fixture.updatedAt;

async function requireInventory<T>(pending: Promise<PublicDiscoveryResult<T>>, path: string): Promise<T[]> {
  const { items, failedSources } = await pending;
  if (!items || failedSources.length > 0) {
    throw new Error(`SEO sitemap source failed: ${path} (${failedSources.join(', ') || 'no successful read'})`);
  }
  return items;
}

// 대회 상세는 건수가 많아 한 건의 일시 실패로 사이트맵 전체를 거부하지 않는다 — 실패한 것만 한 번 더 읽고, 그래도 실패하면 거부한다.
// 상세가 404 인 대회는 실패로 보지 않는다 — 대회 주소는 목록 기준으로 싣고 상세에서 얻는 후기·경기 주소만 빠진다.
async function collectTournamentDetailsOrFail(tournaments: V1TournamentListItem[]) {
  const first = await collectPublicTournamentDetails(tournaments);
  if (first.failedSources.length === 0) return first.items ?? [];

  const failed = new Set(first.failedSources);
  const retried = await collectPublicTournamentDetails(
    tournaments.filter((item) => failed.has(`/tournaments/${encodeURIComponent(item.id)}`)),
  );
  if (retried.failedSources.length > 0) {
    throw new Error(`SEO sitemap source failed: ${retried.failedSources.join(', ')}`);
  }
  const byId = new Map([...(first.items ?? []), ...(retried.items ?? [])].map((row) => [row.item.id, row]));
  return tournaments.flatMap((item) => byId.get(item.id) ?? []);
}

// fetchPublicV1 은 404 를 null 로 돌려준다 — 목록 엔드포인트의 404 는 "공지 0건"이 아니라 경로 오류다.
async function fetchNoticeItems(): Promise<V1Notice[]> {
  const page = await fetchPublicV1<V1NoticesResponse>('/notices');
  if (!page) throw new Error('SEO metadata request failed: /notices (404)');
  return page.notices;
}

// 리그 공개 여부는 매번 확인한다. V1PublicLeagueListResponse의 pageInfo 커서를 따른다.
async function fetchLeagueItems(): Promise<V1PublicLeagueListItem[]> {
  const items: V1PublicLeagueListItem[] = [];
  let cursor: string | null = null;

  do {
    const query = new URLSearchParams({ limit: '50' });
    if (cursor) query.set('cursor', cursor);
    const page = await fetchPublicV1<V1PublicLeagueListResponse>(`/league-matches?${query.toString()}`, { cache: 'no-store' });
    if (!page) throw new Error('SEO metadata request failed: /league-matches (404)');
    items.push(...page.items);
    cursor = page.pageInfo.hasNext ? page.pageInfo.nextCursor : null;
  } while (cursor);

  return items;
}

function sitemapEntry(
  path: string,
  priority: number,
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'],
  lastModified?: string | null,
): MetadataRoute.Sitemap[number] {
  return {
    url: absoluteSiteUrl(path),
    priority,
    changeFrequency,
    ...(lastModified ? { lastModified: new Date(lastModified) } : {}),
  };
}
