import type { CompetitionKind } from '@/components/v1-ui/competition-kind-segment';
import { parseCompetitionKind } from '@/components/v1-ui/competition-kind-segment';
import { resolveSportIdParam, statusFiltersFor } from '@/components/v1-ui/competition-filter-model';
import { TOURNAMENT_LIST_PAGE_SIZE } from '@/lib/competition-discovery';
import { toLevelCodes } from '@/lib/v1-levels';
import type { CursorPage, V1CompetitionMatchDay, V1Sport, V1TournamentListItem, V1TournamentListPage } from '@/types/api';
import type { V1TournamentCampaignList } from '@/types/tournament-campaign';

/*
 * 공개 목록의 서버 seed 와 클라이언트 첫 요청이 공유하는 쿼리 값.
 * 'use client' 파일에 두면 서버 컴포넌트가 받는 것은 값이 아니라 클라이언트 참조라 여기 둔다.
 */

/*
 * 카드 그리드 목록의 페이지 크기는 데스크톱 열 수(2열·3열)로 모두 나누어떨어지는 값이어야 한다.
 * 20 처럼 3으로 안 나뉘면 3열(≥1440)에서 페이지마다 마지막 줄에 빈칸이 생기고, "더 보기"로
 * 누적하는 팀 목록은 빈칸이 0·1·2칸으로 바뀌어 보인다. 24·30 은 2·3열 모두 꽉 찬다.
 * 대회 값은 서버 seed 경로(competitionDiscoverySeedPath)와 한 곳에서 맞추려고 competition-discovery 에 둔다.
 */
export { TOURNAMENT_LIST_PAGE_SIZE };
export const EVENT_CAMPAIGN_PAGE_SIZE = 30;

/** 서버가 받아 둔 대회 목록 첫 페이지와, 그것을 받은 유형. 다른 유형 화면에 쓰면 안 된다. */
export type TournamentListSeed = {
  readonly kind: CompetitionKind;
  readonly page: V1TournamentListPage;
  readonly query: string;
  readonly sports: V1Sport[];
  /** When the API produced `page` (epoch ms). Without it the seed is only ever a placeholder. */
  readonly fetchedAt?: number;
};

/** Page size of the client's walk over promoted tournaments (`fetchAllV1Tournaments`). */
export const TOURNAMENT_PROMO_PAGE_SIZE = 50;

/** The first request `useV1AllTournaments({ status: 'open', promo: 'list', kind })` sends. */
export function tournamentPromoSeedPath(kind: CompetitionKind): string {
  const query = new URLSearchParams({ status: 'open', promo: 'list', kind });
  query.set('limit', String(TOURNAMENT_PROMO_PAGE_SIZE));
  return `/tournaments?${query.toString()}`;
}

export type TournamentPromoSeed = {
  readonly query: string;
  /** Absent when the server could not read the whole promo list. */
  readonly items?: V1TournamentListItem[];
  readonly fetchedAt?: number;
};

/** 목록 위 「오늘 경기」 칸의 첫 응답. 다른 탭의 값으로 쓰면 안 된다. */
export type CompetitionMatchDaySeed = {
  readonly kind: CompetitionKind;
  readonly data: V1CompetitionMatchDay;
  readonly fetchedAt?: number;
};

export type EventCampaignSeed = V1TournamentCampaignList;

/** 팀은 현재 URL 필터를 정규화한 첫 페이지, 매치·팀매치는 무필터 첫 페이지를 seed 한다. query는 기존 호출과의 호환을 위해 선택사항이다. */
export type CursorListSeed<T> = {
  readonly page: CursorPage<T>;
  readonly sports: V1Sport[];
  /** Effective first-page request whose response is in `page`. */
  readonly query?: string;
  /** When the API produced `page` (epoch ms). Without it the seed is only ever a placeholder. */
  readonly fetchedAt?: number;
};

/** 2·3열 그리드 모두 꽉 차도록 24(위 페이지 크기 주석 참고). */
export const TEAM_LIST_PAGE_SIZE = 24;

/** 팀 목록 기본 정렬 — URL 에 sort 가 없을 때 API 로 보내는 값. */
export const DEFAULT_TEAM_SORT = 'activity';

/*
 * 클라이언트 무필터 첫 요청과 같은 쿼리다. 매치·팀매치 목록은 파라미터 없이 부르고(서버 기본 20건),
 * 팀 목록은 limit 과 includeFacets 를 붙인다 — 목록 머리의 전체 건수를 첫 렌더부터 채우려면
 * useV1TeamPages 의 첫 페이지 요청과 같은 includeFacets 가 필요하다.
 */
/**
 * 개인 매치·팀매치 목록 seed 는 includeFacets 를 붙인다 — 상단 숫자·종목 칩이 첫 HTML 부터 서버가 센 전체 건수여야
 * 불러온 20건 숫자가 잠깐 보였다가 바뀌지 않는다(팀 목록 seed 와 같은 이유).
 */
export const MATCH_LIST_SEED_PATH = '/matches?includeFacets=true';
export const TEAM_MATCH_LIST_SEED_PATH = '/team-matches?includeFacets=true';
export const TEAM_LIST_SEED_PATH = teamListSeedPath();

/*
 * 목록 클라이언트가 필터로 읽는 파라미터. 하나라도 값이 있으면 화면이 무필터 첫 페이지와 달라지므로
 * ItemList 를 내지 않는다 — 클라이언트에 필터 파라미터를 더하면 여기에도 더한다.
 */
const COMMON_LIST_FILTER_PARAMS = ['sportId', 'sort', 'genderRule', 'levelCodes', 'levels', 'q', 'recruitingOnly'] as const;
// 팀매치·용병 목록의 날짜 줄과 조건.
const BROWSE_FILTER_PARAMS = ['date', 'fromHour', 'fixed', 'regionId'] as const;
export const MATCH_LIST_FILTER_PARAMS = [...COMMON_LIST_FILTER_PARAMS, ...BROWSE_FILTER_PARAMS, 'view'] as const;
export const TEAM_MATCH_LIST_FILTER_PARAMS = [...COMMON_LIST_FILTER_PARAMS, ...BROWSE_FILTER_PARAMS, 'view', 'kind'] as const;
// `near` 는 "내 지역 팀 먼저"의 기준 지역이다. 사람이 고르는 필터가 아니라 이어 보기 주소가 순서를 이어 가려고 싣는 값이라 UI 에는 칩이 없다.
export const TEAM_LIST_FILTER_PARAMS = [...COMMON_LIST_FILTER_PARAMS, 'regionId', 'near'] as const;
/** 기본(활동 많은순)이 아닌 팀 정렬. URL 과 API 가 같은 값을 쓴다. 그 밖의 값은 기본 순서로 연다. */
export type TeamSort = 'latest' | 'member_count' | typeof DEFAULT_TEAM_SORT;

/** URL 의 정렬. 기본(활동 많은순)은 파라미터가 없는 상태라 `''` 로 접는다. */
export function toTeamSort(value: string | null | undefined): Exclude<TeamSort, typeof DEFAULT_TEAM_SORT> | '' {
  return value === 'member_count' || value === 'latest' ? value : '';
}

/** The team filters that the list client actually sends after parsing its URL state. */
export function teamListQueryFilters(params: Record<string, string | string[] | undefined>): {
  sportId?: string;
  query?: string;
  sort?: TeamSort;
  genderRule?: string;
  levelCodes?: string;
  regionId?: string;
  /** 활동 많은순에서 이 지역(시/도) 팀을 먼저 보여 준다. URL 의 `near` 에 대응한다. */
  preferRegionId?: string;
} {
  const filters: ReturnType<typeof teamListQueryFilters> = {};
  const sportId = firstSearchParam(params.sportId);
  if (sportId) filters.sportId = sportId;

  const query = firstSearchParam(params.q)?.trim();
  if (query) filters.query = query;

  // 기본 정렬도 API 로는 명시해서 보낸다 — 서버 기본(최근 등록순)을 다른 목록 호출과 나눠 쓰기 위해서다.
  filters.sort = toTeamSort(firstSearchParam(params.sort)) || DEFAULT_TEAM_SORT;

  const genderRule = firstSearchParam(params.genderRule);
  if (genderRule === '성별 무관' || genderRule === '남' || genderRule === '여') filters.genderRule = genderRule;

  // Match `get('levelCodes') ?? get('levels')`: an explicitly blank primary value still wins.
  const levelInput = rawFirstSearchParam(params.levelCodes) ?? rawFirstSearchParam(params.levels);
  const levelCodes = toLevelCodes(levelInput ?? null);
  if (levelCodes.length > 0) filters.levelCodes = levelCodes.join(',');

  const regionId = firstSearchParam(params.regionId);
  if (regionId) filters.regionId = regionId;

  // 지역 우선은 기본 정렬(활동 많은순)에서만 의미가 있고, 지역을 직접 고른 목록은 이미 그 지역뿐이라 싣지 않는다.
  const near = firstSearchParam(params.near);
  if (near && !regionId && filters.sort === DEFAULT_TEAM_SORT) filters.preferRegionId = near;
  return filters;
}

/** The client and the server use this exact first-page query, including team facets. */
export function teamListSeedPath(params: Record<string, string | string[] | undefined> = {}): string {
  const query = new URLSearchParams();
  const filters = teamListQueryFilters(params);
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) query.set(key, value);
  }
  const cursor = firstSearchParam(params.cursor);
  if (cursor) query.set('cursor', cursor);
  query.set('limit', String(TEAM_LIST_PAGE_SIZE));
  if (!cursor) query.set('includeFacets', 'true');
  return `/teams?${query.toString()}`;
}

/** Server/client aggregate request for a direct cursor page; it deliberately omits the cursor. */
export function teamListMetadataPath(params: Record<string, string | string[] | undefined> = {}): string {
  const query = new URLSearchParams(teamListSeedPath(params).split('?')[1] ?? '');
  query.delete('cursor');
  query.set('limit', '1');
  query.set('includeFacets', 'true');
  return `/teams?${query.toString()}`;
}

/** Browser route for the existing continuation. Keep the UI query dialect; the page translates it for the API. */
export function teamListContinuationPath(params: Record<string, string | string[] | undefined>): string | undefined {
  const cursor = firstSearchParam(params.cursor);
  if (!cursor) return undefined;

  const filters = teamListQueryFilters(params);
  const query = new URLSearchParams();
  if (filters.sportId) query.set('sportId', filters.sportId);
  if (filters.regionId) query.set('regionId', filters.regionId);
  if (filters.genderRule) query.set('genderRule', filters.genderRule);
  if (filters.levelCodes) query.set('levelCodes', filters.levelCodes);

  const search = firstSearchParam(params.q)?.trim();
  if (search) query.set('q', search);
  // 브라우저 주소에는 기본 정렬을 싣지 않는다 — 기본은 파라미터가 없는 상태다.
  if (filters.sort && filters.sort !== DEFAULT_TEAM_SORT) query.set('sort', filters.sort);
  // 지역 우선으로 읽던 목록의 이어 보기는 같은 기준을 실어야 커서가 같은 순서에서 이어진다(없으면 기본 순서로 읽혀 겹치거나 빠진다).
  if (filters.preferRegionId) query.set('near', filters.preferRegionId);

  query.set('cursor', cursor);
  return `/teams?${query.toString()}`;
}

/** Client-equivalent filters for the first tournament page; null means sport validity is unknown. */
export function tournamentListSeedPath(
  rawKind: string | null,
  params: Record<string, string | string[] | undefined> = {},
  sports: ReadonlyArray<Pick<V1Sport, 'id'>> = [],
): string | null {
  const kind = parseCompetitionKind(firstSearchParam(params.kind) ?? rawKind, rawKind === null ? 'all' : parseCompetitionKind(rawKind, 'all'));
  const sportInput = firstSearchParam(params.sportId);
  if (sportInput !== null && sports.length === 0) return null;
  const sportId = resolveSportIdParam({ raw: sportInput, sports, sportsLoaded: true });
  const statusInput = firstSearchParam(params.status);
  const status = statusInput !== null && statusFiltersFor(kind).some((option) => option.value === statusInput)
    ? statusInput
    : undefined;
  const genderInput = firstSearchParam(params.genderCategory);
  const genderCategory = genderInput === 'mixed' || genderInput === 'male' || genderInput === 'female'
    ? genderInput
    : undefined;

  const query = new URLSearchParams({ limit: String(TOURNAMENT_LIST_PAGE_SIZE), kind });
  if (status) query.set('status', status);
  if (sportId) query.set('sportId', sportId);
  if (genderCategory) query.set('genderCategory', genderCategory);
  return `/tournaments?${query.toString()}`;
}

export function eventCampaignSeedPath(): string {
  return `/tournaments/campaigns?limit=${EVENT_CAMPAIGN_PAGE_SIZE}`;
}

/** `?status=` 처럼 값이 빈 파라미터는 없는 것과 같다(클라이언트 목록과 같은 규칙). */
export function firstSearchParam(value: string | string[] | undefined): string | null {
  const raw = rawFirstSearchParam(value);
  return raw === undefined || raw === '' ? null : raw;
}

function rawFirstSearchParam(value: string | string[] | undefined): string | null | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function hasListFilter(
  params: Record<string, string | string[] | undefined>,
  keys: readonly string[],
): boolean {
  return keys.some((key) => firstSearchParam(params[key]) !== null);
}
