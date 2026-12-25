/**
 * 팀 목록 화면이 API 응답(`V1Team`)을 카드 모델로 옮기는 순수 변환 로직.
 *
 * `matches.card-model.ts` 와 같은 이유로 `'use client'` 를 붙이지 않는다 — 팀 목록도
 * 크롤러가 받는 HTML 이 비어 있었고, 서버 컴포넌트가 같은 변환을 돌려 첫 화면을 미리
 * 그려야 한다.
 */
import type { TeamListViewModel, TeamModel } from './teams.types';
import type { ListFacets, V1Team } from '@/types/api';
import { formatProvinceWide } from '@/lib/v1-regions';
import { teamGenderRuleLabel, teamRecruitmentLabel } from '@/lib/v1-status-labels';

/** 서버가 수준을 정하지 않았을 때 목록·상세가 쓰는 자리표시자 — 카드는 이 값이면 수준 칸을 뺀다. */
export const TEAM_LEVEL_UNSET_LABEL = '레벨 미설정';

export function toTeam(team: V1Team): TeamModel {
  const id = team.teamId ?? team.id;
  const sportName = team.sport?.name ?? team.sportName;
  const regionName = formatTeamRegion(team.region, team.regionName);
  const levelTag = formatTeamLevelTag(team);
  const genderRule = teamGenderRuleLabel(team.genderRule);
  const recruitment = teamRecruitmentLabel(team);

  return {
    id,
    name: team.name,
    logoUrl: team.logoUrl ?? null,
    coverImageUrl: team.coverImageUrl ?? null,
    sport: sportName,
    sports: [sportName],
    region: regionName,
    members: team.memberCount,
    capacity: team.memberGoalCount ?? 0,
    status: recruitment === '가입 가능' ? 'open' : 'closed',
    statusLabel: recruitment,
    tags: [levelTag, genderRule].filter(Boolean),
    level: levelTag === TEAM_LEVEL_UNSET_LABEL ? '' : levelTag,
    recentMatchCount: team.recentMatchCount,
    recruiting: Boolean(team.recruitment),
    genderRule,
    // 소개가 없으면 **빈 값으로 둔다.** 예전엔 `{지역}에서 활동하는 {종목} 팀이에요.` 를
    // 만들어 넣었는데, 바로 윗줄(`풋살 · 서울 전체 · 4/24명`)과 같은 말이라 정보가 되지
    // 않으면서 카드에서 ~35px 를 먹었다 — alpha 실측(2026-09-07) 50팀 중 **25팀**이 그
    // 문장을 보여주고 있었다. 카드는 `hasIntro` 로 이미 빈 값을 감춘다.
    intro: team.introductionPreview ?? '',
    next: team.activitySummary ?? team.activityAreaText ?? '',
  };
}

export function formatTeamLevelTag(team: V1Team) {
  const explicitLabel = team.levelLabel?.trim() || team.skillLevelText?.trim();
  if (explicitLabel) return explicitLabel;
  const minName = team.minLevel?.name?.trim();
  const maxName = team.maxLevel?.name?.trim();
  if (minName && maxName) return minName === maxName ? minName : `${minName}-${maxName}`;
  return minName ?? maxName ?? TEAM_LEVEL_UNSET_LABEL;
}

/** 카드 둘째 줄의 성별 — 목록 칩의 '남'·'여'를 문장 속에서 읽히게 풀어 쓴다. 그 밖의 값('성별 무관' 등)은 그대로, 비었으면 빈 문자열. */
export function teamCardGenderLabel(genderRule: string | null | undefined): string {
  const rule = genderRule?.trim() ?? '';
  if (rule === '남') return '남성';
  if (rule === '여') return '여성';
  return rule;
}

/** 카드 정보 줄의 인원 — 목표 인원이 있으면 `현재/목표명`, 없으면 `현재명`. */
export function formatTeamCardMembers(team: { members: number; capacity: number }): string {
  return team.capacity > 0 ? `${team.members}/${team.capacity}명` : `${team.members}명`;
}

export function formatTeamRegion(region?: { name: string; parentName?: string | null } | null, fallback?: string | null) {
  if (region?.parentName) return `${region.parentName} ${region.name}`;
  return region?.name ? formatProvinceWide(region.name) : fallback ?? '지역 미정';
}

export function splitTeamRegion(region?: { name: string; parentName?: string | null } | null) {
  if (region?.parentName) return { city: region.parentName, county: region.name };
  const trimmed = region?.name?.trim();
  if (!trimmed) return { city: '', county: '지역 미정' };
  const [city, ...countyParts] = trimmed.split(/\s+/);
  if (countyParts.length === 0) return { city, county: '전체' };
  return { city, county: countyParts.join(' ') };
}

/**
 * 목록 상단 scope 문구("OO · 팀 둘러보기"). 예전엔 `teams.view-model.ts`의 목업
 * `summary.scope`("서울 전체 · 팀 둘러보기")를 SSR/클라이언트 둘 다 스프레드로 그대로
 * 흘려보내 실제 목록에도 그 문자열이 그려졌다 — 지역 필터는 이 목록에 없으므로(선택된
 * 종목만 필터 가능) 실제로 걸린 종목 필터 하나만 반영한다.
 */
export function deriveTeamScope(sportName?: string | null): string {
  return sportName ? `${sportName} · 팀 둘러보기` : '전체 · 팀 둘러보기';
}

export function buildTeamSportChips(
  items: V1Team[],
  fallback: TeamListViewModel,
  params: URLSearchParams,
  selectedSportId?: string,
  masterSports?: Array<{ id: string; name: string; code?: string }>,
  showCounts = true,
  facets?: Pick<ListFacets, 'sports'>,
) {
  // 마스터 종목 목록이 있으면 그것이 정답이다 — 링크에 실을 **종목 ID** 가 거기에만 있다.
  //
  // 없을 때(서버 프리렌더에서 마스터 조회까지 실패한 경우) 예전에는 `fallback.chips` 를 썼는데,
  // 그 값은 종목이 아니라 '가입 가능 / 내 주변 / 초보-중수 / 주 1회' 다 — 종목 필터 자리에
  // 종목이 아닌 라벨이 들어가 크롤러가 틀린 내용을 읽는다. 실제 팀 목록에서 종목명을 세어
  // 상위 4개를 쓰고, ID 를 모르므로 **링크는 아예 붙이지 않는다**(걸리지 않는 URL 을 만들지 않는다).
  const fixedSports: Array<{ id?: string; name: string; code?: string }> = masterSports?.length
    ? masterSports.slice(0, 4).map((sport) => ({ id: sport.id, name: sport.name, code: sport.code }))
    : topSportNames(items).map((name) => ({ name }));
  const facetCounts = facets ? new Map(facets.sports.map(({ sportId, count }) => [sportId, count] as const)) : null;
  const totalFacetCount = facetCounts ? [...facetCounts.values()].reduce((sum, count) => sum + count, 0) : undefined;
  const countForSport = (sport: { id?: string; name: string }): number | undefined => {
    if (facetCounts) return sport.id === undefined ? undefined : facetCounts.get(sport.id) ?? 0;
    if (!showCounts) return undefined;
    return items.filter((team) => {
      const teamSport = team.sport;
      return (sport.id !== undefined && teamSport?.sportId === sport.id) || teamSport?.name === sport.name || team.sportName === sport.name;
    }).length;
  };
  const totalCount = facetCounts ? totalFacetCount : showCounts ? items.length : undefined;

  return [
    { label: fallback.chips[0]?.label.replace(/\s+\d+$/, '') ?? '전체', ...(totalCount === undefined ? {} : { count: totalCount }), active: !selectedSportId, href: buildTeamHref(params, { sportId: null }), sportKey: 'all' },
    ...fixedSports.map((sport) => {
      const count = countForSport(sport);
      return {
        label: sport.name,
        ...(count === undefined ? {} : { count }),
        active: sport.id !== undefined && selectedSportId === sport.id,
        ...(sport.id === undefined ? {} : { href: buildTeamHref(params, { sportId: sport.id }) }),
        ...(sport.code === undefined ? {} : { sportKey: sport.code }),
      };
    }),
  ];
}

/** 팀 목록에 실제로 있는 종목을 많은 순으로 최대 4개. 마스터 조회가 실패했을 때만 쓴다. */
function topSportNames(items: V1Team[]): string[] {
  const counts = new Map<string, number>();
  for (const team of items) {
    const name = team.sport?.name ?? team.sportName;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name]) => name);
}

export function buildTeamHref(params: URLSearchParams, overrides: Record<string, string | null>) {
  const next = new URLSearchParams(params.toString());
  Object.entries(overrides).forEach(([key, value]) => {
    if (value === null || value === '') next.delete(key);
    else next.set(key, value);
  });
  const queryString = next.toString();
  return queryString ? `/teams?${queryString}` : '/teams';
}

/**
 * 만든 지 3개월(달력 기준)이 안 된 팀인가 — 팀 상세 '신생팀' 배지. 기준은 서버의 '최근 3개월'(`recentThreeMonthsSince`)과
 * 같은 달력 3개월이다. 날짜가 없거나 읽을 수 없으면 배지를 달지 않는다.
 */
export function isNewTeam(createdAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!createdAt) return false;
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return false;
  const since = new Date(now.getTime());
  since.setUTCMonth(since.getUTCMonth() - 3);
  return created.getTime() >= since.getTime();
}
