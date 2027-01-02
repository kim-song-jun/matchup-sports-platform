import type { CompetitionKind } from '@/components/v1-ui/competition-kind-segment';
import { COMPETITION_STAGE_LABEL, COMPETITION_STAGES, type CompetitionStage } from '@/lib/v1-status-labels';
import type { V1TournamentListItem, V1TournamentListPage } from '@/types/api';

export const DISCOVERY_FILTER_KEYS = ['query', 'stage', 'sportId', 'sido', 'genderCategory', 'dateFrom', 'dateTo', 'format', 'feeMin', 'feeMax'] as const;
export const DISCOVERY_QUERY_KEYS = [...DISCOVERY_FILTER_KEYS, 'status'] as const;
/** 필터 시트의 지역. 서버 `sido` 가 받는 시·도 짧은 이름과 같다. */
export const SIDO_NAMES = ['서울', '경기', '인천', '강원', '충북', '충남', '대전', '세종', '전북', '전남', '광주', '경북', '경남', '대구', '울산', '부산', '제주'] as const;
export type CompetitionDiscoveryFilters = {
  kind: CompetitionKind;
  /** 대회·리그 이름 또는 장소 검색어(최대 50자). */
  query?: string;
  /** 카드 오른쪽 위 상태 배지와 1:1인 상태 필터. 목록 순서는 서버가 같은 상태 그룹으로 고정한다. */
  stage?: CompetitionStage;
  sportId?: string;
  /** 고른 시·도 짧은 이름. 여러 곳은 쉼표로 잇는다(「서울,경기」) — 주소·서버가 받는 모양 그대로다. */
  sido?: string;
  genderCategory?: 'mixed' | 'male' | 'female';
  /** 날짜 줄에서 고른 하루. 서버는 기간을 받으므로 `dateFrom`·`dateTo` 에 같은 날을 넣는다. */
  dateFrom?: string;
  dateTo?: string;
  format?: 'league' | 'knockout' | 'group_knockout' | 'league_knockouts';
  feeMin?: number;
  feeMax?: number;
};
export type CompetitionDiscoveryItem = V1TournamentListItem & { registrationOpen?: boolean };
export type CompetitionDiscoveryPage = Omit<V1TournamentListPage, 'items'> & { items: CompetitionDiscoveryItem[] };

function choice<T extends string>(raw: string | null, values: readonly T[]): T | undefined {
  return values.includes(raw as T) ? raw as T : undefined;
}
/** 모르는 값은 버리고 `SIDO_NAMES` 순서로 맞춘다 — 고른 순서가 달라도 주소와 캐시 키가 같다. */
function sidoParam(raw: string | null): string | undefined {
  const picked = raw?.split(',') ?? [];
  return SIDO_NAMES.filter((name) => picked.includes(name)).join(',') || undefined;
}
/** 대회 화면에서 당분간 빼는 종목(2027-01-02). 다른 화면은 그대로다. */
const HIDDEN_SPORT_CODES: readonly string[] = ['running', 'swimming'];
export function competitionSports<T extends { code?: string }>(sports: readonly T[]): T[] {
  return sports.filter((sport) => !HIDDEN_SPORT_CODES.includes(sport.code ?? ''));
}
function date(raw: string | null): string | undefined {
  if (!raw || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw ? raw : undefined;
}
function amount(raw: string | null): number | undefined {
  return raw !== null && /^\d+$/.test(raw) && Number(raw) <= 2147483647 ? Number(raw) : undefined;
}
function searchQuery(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\u0000/g, '').trim().slice(0, 50);
  return cleaned || undefined;
}

/** 기존 status 링크를 상태 필터로 옮기고 알려진 입력만 서버에 전달한다. 옛 phase·registration·sort 값은 읽지 않는다. */
export function readCompetitionDiscovery(params: URLSearchParams, kind: CompetitionKind): CompetitionDiscoveryFilters {
  // 성별은 대회·리그 모두에 걸린다(2026-11-06). 진행 방식·참가비만 대회 전용이다.
  const tournamentCondition = choice(params.get('format'), ['league', 'knockout', 'group_knockout', 'league_knockouts'] as const)
    || amount(params.get('feeMin')) !== undefined || amount(params.get('feeMax')) !== undefined;
  // 기존 전체 탭의 진행 방식·참가비 공유 링크는 대회 탭으로 명확히 좁혀 조건을 보존한다.
  const effectiveKind = kind === 'all' && tournamentCondition ? 'tournament' : kind;
  const legacy = params.get('status');
  const legacyStage = legacy === 'draft' ? 'preparing' : legacy === 'open' ? 'recruiting' : legacy === 'closed' ? 'recruit_closed'
    : legacy === 'in_progress' ? 'ongoing' : legacy === 'completed' ? 'completed' : undefined;
  const stage = choice(params.get('stage'), COMPETITION_STAGES) ?? legacyStage;
  // 날짜는 하루씩만 고른다. 예전 기간 링크는 화면에 표시할 곳이 없어 날짜를 뺀 목록으로 연다.
  const day = params.get('dateFrom') === params.get('dateTo') ? date(params.get('dateFrom')) : undefined;
  return {
    kind: effectiveKind,
    query: searchQuery(params.get('query')),
    // 대회 초안은 공개하지 않으므로 대회 탭에는 '준비 중' 상태가 없다.
    stage: effectiveKind === 'tournament' && stage === 'preparing' ? undefined : stage,
    sportId: params.get('sportId') || undefined,
    sido: sidoParam(params.get('sido')),
    dateFrom: day,
    dateTo: day,
    genderCategory: choice(params.get('genderCategory'), ['male', 'female', 'mixed'] as const),
    ...(effectiveKind === 'tournament' ? {
      format: choice(params.get('format'), ['league', 'knockout', 'group_knockout', 'league_knockouts'] as const),
      feeMin: amount(params.get('feeMin')),
      feeMax: amount(params.get('feeMax')),
    } : {}),
  };
}

export function competitionDiscoveryHref(filters: CompetitionDiscoveryFilters, extras?: { filter?: boolean; cleared?: boolean; page?: number; matches?: boolean }): string {
  const params = new URLSearchParams();
  if (filters.kind !== 'all') params.set('kind', filters.kind);
  for (const key of DISCOVERY_FILTER_KEYS) {
    const value = filters[key];
    if (value !== undefined) params.set(key, String(value));
  }
  if (extras?.page && extras.page > 1) params.set('page', String(extras.page));
  if (extras?.filter) params.set('filter', '1');
  if (extras?.matches) params.set('view', 'matches');
  if (extras?.cleared) params.set('notice', 'type-filters-cleared');
  return `/tournaments${params.size ? `?${params}` : ''}`;
}

export function switchCompetitionKind(filters: CompetitionDiscoveryFilters, kind: CompetitionKind): CompetitionDiscoveryFilters {
  if (kind === 'tournament') return { ...filters, kind, stage: filters.stage === 'preparing' ? undefined : filters.stage };
  const { format: _format, feeMin: _min, feeMax: _max, ...common } = filters;
  return { ...common, kind };
}

/** 유형을 바꾸면 대회 전용 필터가 풀리는가 — 실제로 빠지는 값을 본다. '준비 중' 상태는 대회 전용이 아니라 세지 않는다. */
export function clearsTypeFilters(filters: CompetitionDiscoveryFilters, kind: CompetitionKind): boolean {
  const next = switchCompetitionKind(filters, kind);
  return DISCOVERY_FILTER_KEYS.some((key) => key !== 'stage' && filters[key] !== undefined && next[key] === undefined);
}

export function discoveryRangeError(filters: CompetitionDiscoveryFilters): string | null {
  if (filters.feeMin !== undefined && filters.feeMax !== undefined && filters.feeMin > filters.feeMax) return '최대 참가비는 최소 참가비 이상으로 입력해 주세요.';
  return null;
}


/**
 * 공개 대회 목록 한 페이지 크기 — 서버 seed 와 클라이언트(데스크톱 page·모바일 cursor)가 같은 값을 쓴다.
 * 카드 그리드가 2열·3열이라 둘 다로 나누어떨어지는 24다(20이면 3열에서 마지막 줄이 빈다).
 */
export const TOURNAMENT_LIST_PAGE_SIZE = 24;

/**
 * 상태를 고르지 않은 목록은 종료를 최근 2개만 받는다(「종료 모두 보기」가 나머지를 연다).
 * 서버 seed 와 클라이언트 요청이 같은 값을 써야 한다.
 */
export const completedPreviewParam = (filters: CompetitionDiscoveryFilters): { completedPreview?: 'true' } =>
  filters.stage ? {} : { completedPreview: 'true' };

/** 서버 seed와 클라이언트가 같은 정규화된 필터로 첫 페이지를 요청한다(정렬은 서버가 상태 그룹으로 고정한다). */
export function competitionDiscoverySeedPath(filters: CompetitionDiscoveryFilters, sports: ReadonlyArray<{ id: string }>): string | null {
  if (filters.sportId && sports.length === 0) return null;
  const params = new URLSearchParams();
  params.set('kind', filters.kind);
  params.set('limit', String(TOURNAMENT_LIST_PAGE_SIZE));
  for (const key of DISCOVERY_FILTER_KEYS) {
    const value = filters[key];
    if (key === 'sportId' && !sports.some((sport) => sport.id === value)) continue;
    if (value !== undefined) params.set(key, String(value));
  }
  if (completedPreviewParam(filters).completedPreview) params.set('completedPreview', 'true');
  params.set('withTotal', 'true');
  return `/tournaments?${params}`;
}

/**
 * 필터 시트의 상태 두 줄 — 5개 상태를 모집 상태(신청 접수 중·접수 마감)와 진행 상태(준비 중·진행 중·종료)로 나눈다.
 * 두 줄은 따로 걸리는 필터가 아니라 하나의 선택이다(`stage` 하나). 한 줄에서 고르면 다른 줄은 '전체'로 돌아가므로
 * 안 나오는 조합이 없다. 대회 탭에는 '준비 중'이 없다(대회 초안은 비공개).
 */
export function competitionStageRows(kind: CompetitionKind): Array<{ title: string; options: Array<{ value: CompetitionStage; label: string }> }> {
  const option = (stage: CompetitionStage) => ({ value: stage, label: COMPETITION_STAGE_LABEL[stage] });
  return [
    { title: '모집 상태', options: (['recruiting', 'recruit_closed'] as const).map(option) },
    { title: '진행 상태', options: (['preparing', 'ongoing', 'completed'] as const).filter((stage) => !(kind === 'tournament' && stage === 'preparing')).map(option) },
  ];
}
