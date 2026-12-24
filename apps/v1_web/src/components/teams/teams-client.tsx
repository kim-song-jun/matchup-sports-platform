'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  useV1ApproveTeamJoinApplication,
  useV1ChangeMembershipJersey,
  useV1ChangeTeamMembershipRole,
  useV1CreateTeamJoinApplication,
  useV1LeagueMatches,
  useV1LeaveTeam,
  useV1MasterSports,
  useV1MyTeams,
  useV1RecruitingTeams,
  useV1RecentSearches,
  useV1RecordSearch,
  useV1RejectTeamJoinApplication,
  useV1RemoveTeamMembership,
  useV1ResolveChatRoom,
  useV1TeamCompetitionEntries,
  useV1TeamContactSummary,
  useV1TeamDetail,
  useV1TeamJoinEligibility,
  useV1TeamJoinApplications,
  useV1TeamMatches,
  useV1TeamMembers,
  useV1TeamPages,
  useV1Tournaments,
  useV1UpdateTeam,
  useV1UploadImages,
  useV1WithdrawTeamJoinApplication,
} from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { usePendingIds } from '@/hooks/use-pending-ids';
import { extractErrorMessage, extractErrorMessageUnlessGated, isGloballyHandledError } from '@/lib/error-message';
import { trackEvent } from '@/lib/analytics';
import { isUnauthenticatedError, retryTransientFailure, V1ApiError } from '@/lib/api-client';
import { chatRoomHref } from '@/lib/chat-route';
import { formatTournamentDateMedium, formatTournamentDateShort } from '@/lib/date-utils';
import { competitionDetailHref } from '@/lib/fixture-detail-route';
import { getTournamentStatusConfig } from '@/lib/v1-tournament-status';
import { teamErrorMessage } from '@/lib/team-error-messages';
import { isTeamOperatorRole, normalizeMyTeamsResponse, TEAM_MANAGER_LIMIT } from '@/lib/team-role';
import { getLoginPathForRedirect } from '@/lib/session-storage';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useCurrentHref } from '@/components/v1-ui/use-current-href';
import { teamSharePath } from '@/lib/team-share-route';
import { V1_LEVELS, levelRangeMatches, toLevelCodes, toggleLevelCode } from '@/lib/v1-levels';
import { leagueStateLabel, teamGenderRuleLabel, teamRecruitmentLabel, teamRoleLabel } from '@/lib/v1-status-labels';
import type { CursorPage, V1Team, V1TeamDetail, V1TeamJoinApplication, V1TeamMember, V1RecruitingSort } from '@/types/api';
import { firstSearchParam, TEAM_LIST_PAGE_SIZE, teamListContinuationPath, teamListQueryFilters, teamListSeedPath, toTeamSort, type CursorListSeed } from '@/lib/public-list-seed';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { TOAST_DURATION_MS, useToast } from '@/components/v1-ui/toast';
import { JerseyNumberDialog } from './jersey-number-dialog';
import { DissolvedTeamView } from './dissolved-team-view';
import { toCompetitionEntryRows } from './team-competition-entries-section';
import { MemberUnavailabilitySheet } from '@/components/game-roster/member-unavailability-sheet';
import { TeamAbsenceSection } from '@/components/game-roster/team-absence-section';
import { useV1TeamUpcomingUnavailability } from '@/hooks/use-v1-game-roster';
import { shortKstDate } from '@/lib/kst-calendar';
import { MyUnavailabilityNotice } from '@/components/game-roster/my-unavailability-notice';
import { buildTeamRecruitStrip, RECRUITING_LIST_PAGE_SIZE, RECRUITING_STRIP_LIMIT, recruitingPreferences, recruitingPreferencesLoading, toRecruitingCard, type RecruitingCardModel } from './team-recruiting';
import type { MyTeamRegion } from '@/lib/list-region-preference';
import { LOCATION_SETTINGS_HREF, useListRegionPreference } from '@/hooks/use-list-region-preference';
import { useListRegionHold } from '@/hooks/use-list-region-hold';
import { listViewKey } from '@/lib/list-view-key';
import { writeTeamsMyTeamsMemory } from '@/lib/teams-my-teams-hint';
import { writeRecruitStripMemory } from '@/lib/teams-recruit-strip-hint';
import { buildCoverOnlyUpdatePayload } from './teams-form-client';
import { TeamDetailPageSkeleton, TeamDetailPageView, TeamListPageView, TeamMembersPageView, TeamStatePageView } from './teams-page';
import type { TeamDetailViewModel, TeamListViewModel, TeamMemberAction, TeamMemberRowModel, TeamMembersViewModel, TeamModel, TeamShareResult } from './teams.types';
import { getTeamDetailViewModel, getTeamListViewModel, getTeamMembersViewModel, getTeamStateViewModel } from './teams.view-model';
import {
  buildTeamHref as buildBaseTeamHref,
  buildTeamSportChips,
  deriveTeamScope,
  formatTeamRegion,
  isNewTeam,
  splitTeamRegion,
  toTeam,
} from './teams.card-model';

type TeamListSeed = CursorListSeed<V1Team> & {
  readonly metadata?: CursorPage<V1Team>;
};

/** 공개 리그 상태 → 배지 색. 글자는 `leagueStateLabel` 이 정하고, 색은 대회 배지(`getTournamentStatusConfig`)와 같은 뜻으로 맞춘다. */
const LEAGUE_STATE_BADGE: Record<'draft' | 'active' | 'completed' | 'on_hold', string> = {
  draft: 'tm-badge-grey',
  active: 'tm-badge-green',
  completed: 'tm-badge-grey',
  on_hold: 'tm-badge-orange',
};

export function TeamListPageClient({ seed }: { readonly seed?: TeamListSeed } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedSportId = searchParams.get('sportId') ?? undefined;
  const selectedSort = toTeamSort(searchParams.get('sort'));
  const selectedGenderRule = toGenderRuleFilter(searchParams.get('genderRule'));
  const selectedLevels = toLevelCodes(searchParams.get('levelCodes') ?? searchParams.get('levels'));
  const selectedRegionId = searchParams.get('regionId') ?? undefined;
  // 이어 보기 주소가 싣고 온 "내 지역 먼저"의 기준 지역 — 첫 페이지를 읽을 때 쓴 기준을 그대로 이어야 커서가 같은 순서에서 이어진다.
  const urlNear = firstSearchParam(searchParams.get('near') ?? undefined) ?? undefined;
  const initialCursor = firstSearchParam(searchParams.get('cursor') ?? undefined) ?? undefined;
  // '모집 중' 보기(전체 보기·필터에서 켠다). 켜면 팀 목록 자리에 모집 목록이 온다 — 화면은 옮기지 않는다.
  const recruitingOnly = searchParams.get('recruiting') === '1';
  const recruitPositions = recruitingOnly ? (searchParams.get('positions') ?? '').split(',').filter(Boolean) : [];
  const recruitDeadline = recruitingOnly && searchParams.get('deadline') === 'within_7_days' ? 'within_7_days' as const : undefined;
  const recruitSort = recruitingOnly ? toRecruitingSort(searchParams.get('sort')) : 'my_position';
  const filterSearchParams = new URLSearchParams(searchParams.toString());
  filterSearchParams.delete('cursor');
  // 종목을 바꾸면 그 종목에 없는 포지션이 남지 않게 비운다.
  filterSearchParams.delete('positions');
  const filterOpen = searchParams.get('filter') === '1';
  const activeFilterCount = countTeamFilters(selectedSort, selectedGenderRule, selectedLevels, selectedRegionId)
    + (recruitingOnly ? 1 + (recruitPositions.length ? 1 : 0) + (recruitDeadline ? 1 : 0) + (recruitSort === 'my_position' ? 0 : 1) : 0);
  const initialQuery = searchParams.get('q') ?? '';
  const [searchValue, setSearchValue] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    setSearchValue(initialQuery);
    setSubmittedQuery(initialQuery);
  }, [initialQuery]);
  const sports = useV1MasterSports({ seed: seed?.sports });
  // 활동 많은순에서는 내 지역 팀을 앞 무리로 올린다(걸러 내지 않는다). 판정은 다른 목록과 같은 훅이다.
  const { preferRegionId, hold, notice: regionPriorityNotice, myRegion, authMe, signedIn, profile, regions } = useListRegionPreference({
    listId: 'teams',
    applicable: selectedSort === '' && !selectedRegionId,
    noun: '팀',
    linkRegionId: urlNear,
    isContinuation: Boolean(initialCursor),
    viewKey: listViewKey(searchParams),
  });
  // 목록 맨 위 줄(내 팀 · 팀원 모집 중) — 검색·필터·이어 보기 중에는 결과를 좁힌 화면이라 걷는다.
  const topRowsApplicable = activeFilterCount === 0 && !submittedQuery && !initialCursor;
  const myTeamsQuery = useV1MyTeams(undefined, { enabled: signedIn });
  const myTeamList = normalizeMyTeamsResponse(myTeamsQuery.data);
  // 속한 팀이 있었는지 기억해 다음 방문이 「내 팀」 줄 자리를 첫 페인트부터 잡게 한다(lib/teams-my-teams-hint.ts). 답이 온 뒤에만 쓴다.
  const myTeamsAnswered = signedIn && myTeamsQuery.isSuccess;
  const hasMyTeams = myTeamList.length > 0;
  useEffect(() => {
    if (myTeamsAnswered) writeTeamsMyTeamsMemory(hasMyTeams);
  }, [myTeamsAnswered, hasMyTeams]);
  // '팀원 모집 중' 가로 줄 — 종목 필터는 그 아래 목록만 거르므로 전체 종목을 읽는다. 추천 → 내 지역 → 나머지, 각 안에서 활동 많은 순이다.
  // 내 지역·포지션을 읽는 중이면 기다리고(한 번만 읽게), 못 읽었으면 그 기준 없이 읽는다.
  const recruitingPrefs = recruitingPreferences({
    profileSports: signedIn ? profile.data?.sports : undefined,
    birthDate: signedIn ? profile.data?.profile?.birthDate : undefined,
    gender: signedIn ? profile.data?.profile?.gender : undefined,
    provinceId: myRegion.status === 'ready' ? myRegion.provinceId : undefined,
  });
  // 같은 조회를 가로 줄(맨 위 몇 팀)과 '모집 중' 목록(팀 목록과 같은 검색어·필터)이 나눠 쓴다.
  const recruitingPrefsReady = !recruitingPreferencesLoading({
    authPending: authMe.isPending,
    signedIn,
    profilePending: profile.isPending,
    regionsPending: regions.isPending,
  });
  const recruitingQuery = useV1RecruitingTeams({
    ...(recruitingOnly ? {
      sportId: selectedSportId,
      regionId: selectedRegionId,
      genderRule: selectedGenderRule,
      levelCodes: selectedLevels.join(','),
      query: submittedQuery,
      positions: recruitPositions.join(','),
      deadline: recruitDeadline,
    } : {}),
    sort: recruitSort,
    preferPositions: recruitingPrefs.preferPositions,
    preferSportIds: recruitingPrefs.preferSportIds,
    preferAgeGroup: recruitingPrefs.preferAgeGroup,
    preferGender: recruitingPrefs.preferGender,
    preferRegionId: recruitingPrefs.preferRegionId,
    limit: recruitingOnly ? RECRUITING_LIST_PAGE_SIZE : RECRUITING_STRIP_LIMIT,
  }, { enabled: (recruitingOnly || topRowsApplicable) && recruitingPrefsReady });
  const recruitingStrip = topRowsApplicable
    ? buildRecruitingStrip(recruitingQuery.data?.pages[0], sports.data ?? [], searchParams)
    : undefined;
  // 비어 있었는지 기억해 다음 방문이 빈 자리를 잡지 않게 한다.
  const recruitingAnswered = topRowsApplicable && recruitingQuery.isSuccess && !recruitingQuery.isPlaceholderData;
  const recruitingPresent = Boolean(recruitingStrip);
  useEffect(() => {
    if (recruitingAnswered) writeRecruitStripMemory(recruitingPresent);
  }, [recruitingAnswered, recruitingPresent]);
  const teamFilters = useMemo(() => {
    const filters = teamListQueryFilters({
      sportId: selectedSportId,
      sort: selectedSort,
      genderRule: selectedGenderRule,
      levelCodes: selectedLevels.join(','),
      regionId: selectedRegionId,
      near: preferRegionId,
      q: submittedQuery,
    });
    return Object.keys(filters).length ? filters : undefined;
  }, [preferRegionId, selectedGenderRule, selectedLevels, selectedRegionId, selectedSort, selectedSportId, submittedQuery]);
  const listFilters = useMemo(() => ({ ...(teamFilters ?? {}), limit: TEAM_LIST_PAGE_SIZE }), [teamFilters]);
  // Seed query identity prevents a prior route's first-page response from appearing after filters change.
  // 내 지역 기준은 URL 의 near 만 싣는다 — 서버가 받아 둔 시드는 로그인 정보 없이 읽은 순서라, 개인 지역을 알아낸 뒤에도
  // 같은 시드로 인식해 새 순서가 올 때까지 시드를 보여 주고(빈 화면·깜빡임 없이) 도착하면 바꿔 끼운다.
  const seedQuery = teamListSeedPath({
    sportId: selectedSportId,
    sort: selectedSort,
    genderRule: selectedGenderRule,
    levelCodes: selectedLevels.join(','),
    regionId: selectedRegionId,
    near: urlNear,
    q: submittedQuery,
    cursor: initialCursor,
  });
  const urlSeedQuery = teamListSeedPath({
    sportId: selectedSportId,
    sort: selectedSort,
    genderRule: selectedGenderRule,
    levelCodes: selectedLevels.join(','),
    regionId: selectedRegionId,
    near: urlNear,
    q: initialQuery,
    cursor: initialCursor,
  });
  const cursorForCurrentFilters = seedQuery === urlSeedQuery ? initialCursor : undefined;
  const seedMatchesCurrentQuery = seed?.query === seedQuery && seedQuery === urlSeedQuery;
  // 카드를 보여 준 뒤의 화면에서 지역 순서를 받을 때는, 다른 순서로 읽은 seed 를 먼저 보여 주지 않는다.
  const defaultStandIn = hold.revealed && Boolean(preferRegionId) && preferRegionId !== (urlNear ?? undefined);
  const query = useV1TeamPages(listFilters, {
    seed: seedMatchesCurrentQuery && !defaultStandIn ? seed.page : undefined,
    // The seed was read with the URL's region order; once the saved region changes the request it is only a stand-in.
    seedFetchedAt: seedMatchesCurrentQuery && (preferRegionId ?? null) === (urlNear ?? null) ? seed.fetchedAt : undefined,
    initialCursor: cursorForCurrentFilters,
    metadataSeed: seedMatchesCurrentQuery ? seed.metadata : undefined,
  });
  const regionHold = useListRegionHold(hold, query.isPending || query.isPlaceholderData, Boolean(query.data));
  const recentSearches = useV1RecentSearches();
  const recordSearch = useV1RecordSearch();
  const selectedSportName = selectedSportId ? sports.data?.find((sport) => sport.id === selectedSportId)?.name : undefined;

  const base = getTeamListViewModel();
  const items = query.data?.pages.flatMap((page) => page.items);
  const visibleItems = filterTeamsByLevels(items, selectedLevels);
  // 예전에는 목록 항목에 활동 정보가 없으면 **팀마다** `/teams/:id` 를 불러 채우려 했다.
  // 그 폴백은 구조적으로 성립할 수 없어서 지웠다 — 목록과 상세가 **같은 표현식으로 같은 값**을
  // 만들기 때문이다(apps/v1_api/src/teams/teams.service.ts 의 목록 190행·상세 2141행이
  // 둘 다 `formatTeamActivitySummary(team.profile)`). 목록에서 비어 있다는 건 team.profile 에
  // 활동 데이터가 없다는 뜻이고, 그러면 상세를 불러도 비어 있다.
  //
  // 실측(alpha, 2026-09-01): 팀 탭 진입 시 `/teams/:id` 가 **44회** 나갔고 개별 응답이 980ms,
  // 응답시간 합 32.8초였다. 그 44회가 화면에 더해 준 값은 **없었다**(표본 5팀 전부 상세의
  // profile.activity* 가 null/[]).
  //
  // 다만 이 폴백은 **렌더를 막지는 않았다** — 카드는 목록 응답만으로 그려지므로 탭 전환은
  // MutationObserver 기준 346ms 로 이미 빨랐다. 지우는 이유는 체감 속도가 아니라 아무 값도
  // 얻지 못하는 요청 44회 자체다(서버 부하·모바일 데이터·배터리).
  const visibleTeams = visibleItems.map((item) => toTeam(item));

  // 이미 받은 페이지가 있으면(다음 페이지·배경 재검증 실패) 목록을 지우지 않는다 — 첫 페이지 실패만 전체 에러 화면이다.
  const hasPages = query.data !== undefined;
  // 배경 재검증 실패와 다음 페이지 실패를 가른다 — 버튼은 fetchNextPage 만 다시 부르기 때문이다.
  const loadMoreError = query.isFetchNextPageError;
  if (query.isError && !hasPages) return <TeamStatePageView model={getTeamStateViewModel('error')} />;
  const firstPage = query.data?.pages[0];
  const lastPage = query.data?.pages.at(-1);
  const hasNextPage = Boolean(query.hasNextPage || lastPage?.pageInfo?.hasNext);
  const metadataPage = query.listMetadata ?? (cursorForCurrentFilters ? undefined : firstPage);
  const total = metadataPage?.pageInfo?.totalCount ?? (cursorForCurrentFilters ? undefined : visibleItems.length);
  const continuationCursor = lastPage?.pageInfo?.nextCursor ?? undefined;
  // A matching route seed is still a placeholder until its refetch completes, but its cursor belongs
  // to this URL. Previous-query placeholder rows must not expose a stale navigable cursor.
  const loadMoreLocked = query.isPlaceholderData && !seedMatchesCurrentQuery;
  const loadMoreHref = hasNextPage && continuationCursor && !loadMoreLocked
    ? teamListContinuationPath({
      sportId: selectedSportId,
      sort: selectedSort,
      genderRule: selectedGenderRule,
      levelCodes: selectedLevels.join(','),
      regionId: selectedRegionId,
      // 시드를 보여 주는 동안의 커서는 기본 순서의 것이라 기준을 싣지 않는다. 새 순서가 도착한 뒤의 커서에는 그 기준을 싣는다.
      near: query.isPlaceholderData ? urlNear : preferRegionId,
      q: submittedQuery,
      cursor: continuationCursor,
    })
    : undefined;
  const allTeamPagesLoaded = Boolean(
    query.data?.pages.length
      && query.hasNextPage === false
      && query.data.pages[query.data.pages.length - 1]?.pageInfo?.hasNext === false,
  );
  // isLoading 은 서버·하이드레이션 첫 렌더(persist 복원 중)에 false 라 데이터 없음(isPending)으로 판정한다.
  const isListLoading = query.isPending;
  const searchModel: NonNullable<TeamListViewModel['search']> = {
    value: searchValue,
    placeholder: base.placeholder,
    recentItems: (recentSearches.data?.items ?? []).slice(0, 5).map((item) => ({ id: item.id, query: item.query })),
    isOpen: searchOpen,
    isLoading: recentSearches.isLoading,
    onFocus: () => setSearchOpen(true),
    onBlur: () => setSearchOpen(false),
    onChange: setSearchValue,
    onSubmit: () => submitSearch(searchValue),
    onClear: clearSearch,
    onSelectRecent: (value) => {
      setSearchValue(value);
      submitSearch(value, { source: 'recent' });
    },
  };
  const model: TeamListViewModel = {
    ...base,
    query: submittedQuery,
    filterCount: activeFilterCount,
    myTeams: topRowsApplicable
      ? myTeamList.map((team) => ({
        id: team.teamId,
        name: team.name,
        logoUrl: team.logoUrl,
        sport: team.sport.name,
        roleLabel: teamRoleLabel(team.role) ?? '멤버',
      }))
      : undefined,
    myTeamsPlaceholder: topRowsApplicable && (authMe.isPending || (signedIn && myTeamsQuery.isPending)),
    recruitingStrip,
    recruitingStripPlaceholder: topRowsApplicable && recruitingQuery.isPending,
    search: searchModel,
    filterHref: buildTeamHref(searchParams, { filter: '1' }),
    filterSheet: buildTeamFilterSheet(searchParams, selectedSort, selectedGenderRule, selectedLevels, selectedRegionId, regions.data ?? [], myRegion, filterOpen, {
      on: recruitingOnly,
      sort: recruitSort,
      positions: recruitPositions,
      deadline: recruitDeadline,
      positionOptions: recruitingOnly ? sports.data?.find((sport) => sport.id === selectedSportId)?.positionOptions ?? [] : [],
      sportSelected: Boolean(selectedSportId),
    }),
    regionPriorityNotice,
    regionHold,
    chips: buildTeamSportChips(
      visibleItems,
      base,
      filterSearchParams,
      selectedSportId,
      sports.data,
      cursorForCurrentFilters ? Boolean(metadataPage?.facets) : !selectedSportId && allTeamPagesLoaded,
      metadataPage?.facets,
    ),
    teams: visibleTeams,
    listLoading: isListLoading,
    hasNextPage,
    loadMoreHref,
    isFetchingNextPage: query.isFetchingNextPage,
    loadMoreLocked: loadMoreLocked || regionHold.state === 'on',
    loadMoreBusy: query.isFetching || query.isPlaceholderData,
    loadMoreError,
    onLoadMore: () => {
      // Infinite queries share one fetch: append must not cancel seed validation or a background refresh.
      if (regionHold.state === 'on' || query.isFetching || query.isPlaceholderData) return;
      void query.fetchNextPage();
    },
    summary: {
      ...base.summary,
      scope: deriveTeamScope(selectedSportName),
      total,
      totalState: cursorForCurrentFilters && !metadataPage
        ? query.isListMetadataError ? 'error' : 'loading'
        : undefined,
      totalRefreshError: cursorForCurrentFilters ? query.isListMetadataError : false,
      loaded: visibleTeams.length,
      recruiting: visibleTeams.filter((item) => item.status === 'open').length,
      nearby: undefined,
    },
  };

  if (recruitingOnly) {
    const now = new Date();
    const cards = (recruitingQuery.data?.pages ?? [])
      .flatMap((page) => page.items ?? [])
      .map((item) => toRecruitingCard(item, sports.data ?? [], now))
      .filter((card): card is RecruitingCardModel => card !== null);
    model.recruitingList = {
      total: recruitingQuery.data?.pages[0]?.pageInfo?.totalCount,
      cards,
      recommendedFirst: recruitSort === 'my_position' && cards.some((card) => card.myPosition),
      loading: recruitingQuery.isPending,
      error: recruitingQuery.isError && cards.length === 0,
      onRetry: () => void recruitingQuery.refetch(),
      hasNextPage: Boolean(recruitingQuery.hasNextPage),
      loadingMore: recruitingQuery.isFetchingNextPage,
      loadMoreError: recruitingQuery.isFetchNextPageError,
      onLoadMore: () => void recruitingQuery.fetchNextPage(),
      collapseHref: buildTeamHref(searchParams, { ...RECRUITING_OFF, filter: null }),
    };
    // 칩의 팀 수는 전체 팀 기준이라 모집 중 보기에서는 뺀다.
    model.chips = model.chips.map((chip) => ({ ...chip, count: undefined }));
  }

  return <TeamListPageView model={model} />;

  function submitSearch(value: string, options?: { source?: string }) {
    const nextQuery = value.trim();
    setSearchValue(nextQuery);
    setSubmittedQuery(nextQuery);
    setSearchOpen(false);
    updateTeamUrl(nextQuery);
    if (nextQuery) {
      recordSearch.mutate({ query: nextQuery, filters: { domain: 'teams', source: options?.source ?? 'teams' } });
    }
  }

  function clearSearch() {
    setSearchValue('');
    setSubmittedQuery('');
    setSearchOpen(false);
    updateTeamUrl('');
  }

  function updateTeamUrl(nextQuery: string) {
    router.replace(buildTeamHref(searchParams, { q: nextQuery || null, filter: null }), { scroll: false });
  }
}

function buildTeamHref(params: URLSearchParams, overrides: Record<string, string | null>) {
  const next = new URLSearchParams(params);
  if (Object.keys(overrides).some((key) => key !== 'filter')) next.delete('cursor');
  return buildBaseTeamHref(next, overrides);
}

/**
 * `seed` 는 서버 컴포넌트(app/teams/[id]/page.tsx)가 구조화 데이터·메타데이터를 위해 이미
 * 받아 둔 팀 상세 응답이다. 추가 요청 없이 첫 화면을 채운다.
 *
 * 단, 그 응답은 **비인증**이라 `viewer` 가 `{ role: 'none', canRequestJoin: false,
 * disabledReason: 'LOGIN_REQUIRED' }` 로 채워져 온다(alpha 실측). 매치와 달리 `viewer` 는
 * required 필드라 지울 수도 없다 — 그대로 쓰면 로그인한 owner 에게 잠깐 "가입 신청"이나
 * "로그인이 필요해요"가 뜬다. 그래서 seed 로 그리는 동안(`isPlaceholderData`) 뷰어에
 * 의존하는 것(가입 CTA·컨택 CTA)만 잠그고, 팀 이름·로고·소개·지역·멤버는 바로 보여준다.
 */
export function TeamDetailPageClient({ teamId, seed }: { teamId: string; seed?: V1TeamDetail | null }) {
  const query = useV1TeamDetail(teamId, { seed, refetchOnWindowFocus: 'always' });
  // 실패된 캐시는 현재 접근 권한이 아니다 — 활동 팀 하위 컴포넌트와 운영 요청도 함께 멈춘다.
  if (query.isError && isTeamReadAccessError(query.error)) {
    return <TeamDetailLoadError error={query.error} isFetching={query.isFetching} onRetry={() => void query.refetch({ cancelRefetch: false })} />;
  }
  // 해체된 팀은 읽기 전용 — 가입 자격·채팅 자동 연결 같은 활동 팀 조회를 아예 부르지 않는다.
  if (query.data?.dissolution) {
    return (
      <DissolvedTeamView
        team={query.data}
        refreshError={query.isError ? <TeamDetailLoadError error={query.error} isFetching={query.isFetching} cached onRetry={() => void query.refetch({ cancelRefetch: false })} /> : undefined}
      />
    );
  }
  return <ActiveTeamDetailPageClient teamId={teamId} seed={seed} />;
}

function isTeamReadAccessError(error: unknown): boolean {
  return isUnauthenticatedError(error) || (error instanceof V1ApiError && (error.statusCode === 403 || error.statusCode === 404));
}

function TeamDetailLoadError({ error, isFetching, onRetry, cached = false }: {
  readonly error: unknown;
  readonly isFetching: boolean;
  readonly onRetry: () => void;
  readonly cached?: boolean;
}) {
  const accessDenied = isTeamReadAccessError(error);
  return (
    <div aria-busy={isFetching}>
      <ErrorState
        title={cached ? '최신 팀 정보를 불러오지 못했어요' : '팀 정보를 불러오지 못했어요'}
        message={extractErrorMessage(error, '팀 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.')}
        onRetry={!accessDenied ? onRetry : undefined}
        retryLabel="다시 불러오기"
        retryPending={isFetching}
        compact={cached}
        back={accessDenied ? { href: '/teams', label: '팀 목록으로 돌아가기' } : undefined}
      />
    </div>
  );
}

function ActiveTeamDetailPageClient({ teamId, seed }: { teamId: string; seed?: V1TeamDetail | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // 팀 만들기가 성공 뒤 붙여 보낸다 — 만든 직후 첫 화면에만 성공·다음 할 일을 보인다. 처음 값을 붙잡고 URL 에선
  // 지운다(히스토리 교체) — 남겨 두면 새로고침·뒤로가기·공유 링크마다 안내가 다시 뜬다.
  const [justCreatedParam] = useState(() => searchParams.get('created') === '1');
  useEffect(() => {
    if (searchParams.get('created') !== '1') return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete('created');
    const rest = next.toString();
    router.replace(rest ? `/teams/${teamId}?${rest}` : `/teams/${teamId}`, { scroll: false });
  }, [router, searchParams, teamId]);
  // The current /auth/me result is the only authority for protected actions. A
  // local hint can be stale, while a cold HttpOnly cookie has no local hint.
  const authMe = useV1AuthMe({ enabled: true, retry: retryTransientFailure });
  const authUnauthorized = isUnauthenticatedError(authMe.error);
  const authRetryable = authMe.isError && retryTransientFailure(0, authMe.error);
  const authPending = Boolean(authMe.isPending || (authMe.isFetching && !authMe.data?.user?.id));
  const authVerified = Boolean(authMe.data?.user?.id) && !authPending && !authMe.isError && !authUnauthorized;
  const authError = Boolean(authMe.isError && !authUnauthorized);
  const query = useV1TeamDetail(teamId, { seed });
  const [firstLoadRetryFailure, setFirstLoadRetryFailure] = useState<{ teamId: string; error: unknown } | null>(null);
  useEffect(() => {
    setFirstLoadRetryFailure((previous) => query.data || previous?.teamId !== teamId ? null : previous);
  }, [query.data, teamId]);
  // 캐시 없는 재시도는 query.error를 지우므로 명시적 재시도의 실제 오류만 유지한다.
  const retainedFirstLoadFailure = firstLoadRetryFailure?.teamId === teamId ? firstLoadRetryFailure : null;
  // override store는 한 칸이고 부모 effect가 자식(TeamStatePageView)보다 늦게 돈다 —
  // 에러 뷰의 제목까지 여기서 함께 게시하지 않으면 부모 값이 그 제목을 덮어쓴다.
  // 일시적 재조회 실패는 캐시와 실제 오류를 함께 표시한다. 접근 차단은 부모 경계가 처리한다.
  const loadFailed = !query.data && (query.isError || retainedFirstLoadFailure !== null);
  const stateTitle = loadFailed ? '팀 정보를 불러오지 못했어요' : undefined;
  // 뒤로가기 목적지는 AppBackLink 가 정하므로 여기서 backHref 로 따로 넘기지 않는다.
  useShellOverride(stateTitle ? { title: stateTitle } : {});
  const eligibility = useV1TeamJoinEligibility(teamId, { enabled: Boolean(query.data) && authVerified });
  const join = useV1CreateTeamJoinApplication(teamId);
  // 팀장·매니저가 팀 상세에서 상단 이미지만 바로 바꾼다 — 수정 API 가 프로필 전체를 받으므로 지금 값을 싣고 이미지만 바꾼다.
  const updateTeam = useV1UpdateTeam(teamId);
  const uploadCoverImages = useV1UploadImages();
  const [coverError, setCoverError] = useState<string | null>(null);
  const saveCover = async (coverImageUrl: string | null) => {
    const payload = query.data ? buildCoverOnlyUpdatePayload(query.data, coverImageUrl) : null;
    if (!payload) {
      setCoverError('팀 정보를 다시 불러온 뒤 시도해 주세요. 활동 지역이 비어 있다면 팀 정보 수정에서 먼저 골라 주세요.');
      return false;
    }
    setCoverError(null);
    try {
      await updateTeam.mutateAsync(payload);
      return true;
    } catch (err) {
      if (!isGloballyHandledError(err)) setCoverError(teamErrorMessage(err, '상단 이미지를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'));
      return false;
    }
  };
  const uploadCover = async (file: File) => {
    setCoverError(null);
    try {
      const result = await uploadCoverImages.mutateAsync([file]);
      const url = result.urls[0];
      if (!url) throw new Error('이미지를 올리지 못했어요. 다시 시도해 주세요.');
      return saveCover(url);
    } catch (err) {
      if (!isGloballyHandledError(err)) setCoverError(extractErrorMessage(err, '이미지를 올리지 못했어요. 다시 시도해 주세요.'));
      return false;
    }
  };
  const withdraw = useV1WithdrawTeamJoinApplication(teamId, eligibility.data?.applicationId);
  const resolveChat = useV1ResolveChatRoom();
  const autoResolvedChatRef = useRef<string | null>(null);
  const openMatchesQuery = useV1TeamMatches(
    { teamId, limit: 10 },
    // Rows are grouped by upcoming/live/ended, so they are re-read while the page is open.
    { enabled: Boolean(query.data), refetchInterval: 60_000, refetchOnWindowFocus: true },
  );
  // 취소된 매치는 뺀다. 시작 전(모집 중·확정)이 위, 진행 중·끝난 매치는 아래로 — 서버가 준 순서는 묶음 안에서 그대로 둔다.
  const matchRows = (openMatchesQuery.data?.items ?? [])
    .filter((match) => match.status !== 'cancelled')
    .map((match) => ({
      id: match.teamMatchId ?? match.id,
      title: match.title,
      dateLabel: formatTournamentDateShort(match.startsAt) ?? '',
      venue: match.place?.name ?? match.placeName ?? '',
      phase: match.status === 'completed' || match.status === 'expired' ? ('ended' as const) : match.isLive ? ('live' as const) : undefined,
    }));
  const openMatches = [...matchRows.filter((row) => !row.phase), ...matchRows.filter((row) => row.phase === 'live'), ...matchRows.filter((row) => row.phase === 'ended')];
  // 공개 팀 정보와 달리 내 팀·컨택은 현재 세션 확인이 끝난 뒤에만 조회한다.
  const myTeamsQuery = useV1MyTeams(undefined, { enabled: authVerified });
  // 방문자 모집 카드 — 포지션 이름은 마스터 종목에서, '내 포지션'은 내 프로필의 그 종목 주 포지션에서 읽는다.
  const recruitSports = useV1MasterSports();
  const operatorTeamCount = authVerified
    ? normalizeMyTeamsResponse(myTeamsQuery.data).filter((team) => isTeamOperatorRole(team.role)).length
    : 0;
  // 운영 메뉴 "받은 컨택 N" 배지 — 이 팀의 운영진일 때만 조회한다(다른 사용자에겐 메뉴 자체가 없다).
  const contactSummary = useV1TeamContactSummary({ enabled: authVerified && isTeamOperatorRole(query.data?.viewer.role) });
  const pendingInboundContacts =
    contactSummary.data?.byTeam.find((row) => row.teamId === teamId)?.pendingInbound ?? 0;
  // ⋯ 팀 관리 배지에 쓸 기다리는 가입 신청 수 — 멤버 관리 화면과 같은 조회라 캐시를 같이 쓴다.
  const joinApplicationsQuery = useV1TeamJoinApplications(
    teamId,
    { status: 'requested', limit: 50 },
    { enabled: authVerified && isTeamOperatorRole(query.data?.viewer.role) },
  );
  const pendingJoinApplications = joinApplicationsQuery.data?.items.length ?? 0;
  /* R4: "내 리그" — 리그 목록 API 의 teamId 필터로 직접 가져온다.
   * 원래는 이 팀의 팀매치 목록에서 league 필드를 distinct 로 역산했는데, 그러면
   * **대진이 생기기 전에는 아무것도 안 뜬다** — 운영자가 팀을 리그에 넣은 시점부터
   * 대진을 만들 때까지 팀은 자기 참가 사실을 알 수 없었다(2026-08-21 재감사, alpha 의
   * draft 티어 리그 참가팀이 team-matches 0건인 것으로 확인). D-2 가 "참가 인지는
   * 노출로 푼다"고 한 이상 이 경로는 참가 테이블을 봐야 한다. */
  // 팀원은 신청 상태·명단 입구까지 담은 "참가 중인 대회·리그"(R-1 B)를 보고, 비회원은 공개 리그 목록을 본다.
  const memberView = authVerified && isTeamMemberRole(query.data?.viewer.role);
  const entriesQuery = useV1TeamCompetitionEntries(teamId, { enabled: memberView });
  const myLeaguesQuery = useV1LeagueMatches(
    { teamId, limit: 50 },
    { enabled: !memberView },
  );
  const myLeagues = (myLeaguesQuery.data?.items ?? []).map((item) => ({
    leagueId: item.leagueId,
    title: item.title,
    href: `/tournaments/${item.leagueId}`,
    // 리그는 시즌 내내 경기장이 바뀌어 지역을 장소 자리에 쓴다.
    sub: [[formatTournamentDateMedium(item.startsOn), formatTournamentDateMedium(item.endsOn)].filter(Boolean).join(' ~ '), item.region?.name].filter(Boolean).join(' · '),
    status: { label: leagueStateLabel(item.state), badgeClass: LEAGUE_STATE_BADGE[item.state] },
    past: item.state === 'completed',
  }));
  // 비회원의 "참가 중인 경기 > 대회" — 팀원은 신청 줄(competitionEntries)로 같은 대회를 이미 본다.
  const publicTournamentsQuery = useV1Tournaments(
    { kind: 'tournament', teamId, limit: 10 },
    { enabled: Boolean(query.data) && !memberView },
  );
  const publicTournaments = (publicTournamentsQuery.data?.items ?? []).map((item) => {
    const status = getTournamentStatusConfig(item.status);
    return {
      id: item.id,
      title: item.title,
      href: competitionDetailHref({ isRegularLeague: false, competitionId: item.id }),
      sub: [formatTournamentDateMedium(item.scheduledAt), item.venue].filter(Boolean).join(' · '),
      status: { label: status.label, badgeClass: status.badgeClass },
      past: item.status === 'completed' || item.status === 'cancelled',
    };
  });
  const fallback = getTeamDetailViewModel();

  useEffect(() => {
    if (!authVerified || !query.data || !isTeamMemberRole(query.data.viewer.role) || autoResolvedChatRef.current === teamId) return;
    autoResolvedChatRef.current = teamId;
    resolveChat.mutate({ targetType: 'team', targetId: teamId, automatic: true });
  }, [authVerified, query.data, resolveChat, teamId]);

  if (loadFailed) {
    return (
      <TeamDetailLoadError
        error={query.isError ? query.error : retainedFirstLoadFailure?.error}
        isFetching={query.isFetching}
        onRetry={() => {
          if (query.isError) setFirstLoadRetryFailure({ teamId, error: query.error });
          void query.refetch({ cancelRefetch: false });
        }}
      />
    );
  }

  const regionParts = splitTeamRegion(query.data?.region);
  // 데이터가 오기 전에는 하드코딩 목업(`fallback`)을 화면 전체로 렌더하지 않는다 —
  // 목업 제목·주소·참가자가 실제 값처럼 보여 사용자가 잘못 읽던 결함이었다.
  // `fallback` 은 아래에서 필드 단위 기본값으로만 쓴다.
  if (!query.data) {
    return <TeamDetailPageSkeleton />;
  }

  // 서버 seed 로 그리는 중. 비인증 응답이라 viewer 판정이 "비로그인"으로 고정돼 있으므로
  // 뷰어에 의존하는 것만 잠근다(matches-client.tsx 와 같은 패턴).
  const seeding = query.isPlaceholderData;
  const detailMode = authVerified
    ? toDetailMode(query.data, eligibility.data)
    : query.data.profile.joinPolicy === 'closed' ? 'closed' : 'default';
  // 팀원 모집 띠(2026-12-21 사용자 결정) — 가입하지 않은 사람은 나이대·한 줄 소개 전문까지,
  // 팀장·매니저는 예전처럼 포지션·지원 수 한 줄이고 누르면 가입 신청 관리로 간다. 일반 팀원에게는 띠가 없다.
  // 로그인 확인·seed 를 기다리는 동안은 그리지 않는다 — 팀원에게 띠가 잠깐 떴다 사라지지 않게.
  const recruitStripBase = authPending || seeding ? undefined : buildTeamRecruitStrip(query.data, recruitSports.data ?? []);
  const recruitStrip = !recruitStripBase
    ? undefined
    : authVerified && isTeamOperatorRole(query.data.viewer.role)
      ? { ...recruitStripBase, ageLabel: null, genderLabel: null, message: '', href: `/teams/${teamId}/members?tab=requests` }
      : detailMode === 'mine' ? undefined : recruitStripBase;
  const canViewMembers = query.data.canViewMembers && (query.data.membersVisibilityEnabled || authVerified);

  // 컨택 진입점 자체가 보이는 조건 — 여기서 서버의 canSendContact 로 보낼 수 있는지가 갈린다.
  const contactEntry = authVerified && !seeding && detailMode !== 'mine' && operatorTeamCount > 0;
  const ctaLabel = seeding
    ? '불러오는 중'
    : teamDetailCtaLabel(query.data, eligibility.data, {
      authPending,
      authUnauthorized,
      authError,
      authRetryable,
      eligibilityError: eligibility.isError,
      eligibilityUnauthorized: isUnauthenticatedError(eligibility.error),
    });
  const model: TeamDetailViewModel = {
    ...fallback,
    team: {
      // `...fallback.team` 스프레드를 걷어냈다 — 아래에서 모든 칸을 실제 값으로 채우므로
      // 목업이 남을 자리가 없다(남아 있으면 새 필드를 추가할 때 조용히 다시 샌다).
      ...toTeamDetail(query.data),
      description: query.data.profile.introduction ?? '',
      activity: query.data.profile.activitySummary ?? query.data.profile.activityAreaText ?? '',
      condition: formatTeamDetailLevel(query.data),
      schedule: '',
      membershipFee: query.data.profile.membershipFee ?? null,
      isNew: isNewTeam(query.data.createdAt),
      sportCode: query.data.sport.code ?? '',
      activityProfile: {
        days: query.data.profile.activityDays ?? [],
        timeSlots: query.data.profile.activityTimeSlots ?? [],
        frequency: query.data.profile.activityFrequency ?? null,
        types: query.data.profile.activityTypes ?? [],
        area: query.data.profile.activityAreaText?.trim() || null,
        homePlace: query.data.profile.homePlace ?? null,
      },
      city: regionParts.city,
      county: regionParts.county,
      level: formatTeamDetailLevel(query.data) || '레벨 미설정',
      membersList: (canViewMembers ? query.data.membersPreview : []).map((member) => ({
        membershipId: member.membershipId,
        userId: member.userId,
        name: member.displayName,
        role: teamRoleLabel(member.role) ?? '멤버',
        profileHref: `/users/${member.userId}`,
      })),
      // 팀이 기록 공개를 껐으면(false) 활동 멤버만 본다. 값이 없는 옛 응답은 공개로 본다.
      recordsAccess: {
        enabled: query.data.recordsVisibilityEnabled !== false,
        canView: query.data.recordsVisibilityEnabled !== false || isTeamMemberRole(query.data.viewer.role),
      },
      memberAccess: {
        canView: canViewMembers,
        enabled: query.data.membersVisibilityEnabled,
        message: '',
        // memberCount는 활성 멤버만 세는 캐시 필드지만 비동기 드리프트 가능성을 배제할 수
        // 없으므로(예: standings-wrong-check-fixture-status-first 류 캐시 불일치) 음수로
        // 내려가지 않게 0으로 floor한다 — "+ -2명 더보기" 같은 값을 절대 렌더하지 않기 위함.
        moreCount: canViewMembers
          ? Math.max(0, query.data.memberCount - query.data.membersPreview.length)
          : 0,
      },
    },
    mode: detailMode,
    // 데스크톱 뒤로가기 헤더(AppBackLink)의 fallback — 들어온 화면이 없을 때의 목적지.
    backHref: '/teams',
    ctaLabel,
    joinStart: teamJoinStart(ctaLabel),
    ctaPending: join.isPending || withdraw.isPending || resolveChat.isPending,
    // ctaPending 에 seeding·authPending 을 넣지 않는다 — 렌더 쪽이 그걸 '처리 중'(= 내
    // 신청 처리 중)으로 읽어 ctaLabel 을 덮는다. 둘 다 onCta 를 비워 이미 disabled 다.
    onCta: seeding ? undefined : teamDetailCtaAction({
      team: query.data,
      eligibility: eligibility.data,
      chat: async () => {
        const result = await resolveChat.mutateAsync({ targetType: 'team', targetId: teamId });
        router.push(chatRoomHref(result.roomId, result.route));
      },
      join: () => join.mutateAsync({ message: null }).then((result) => {
        trackEvent('team_apply_complete', { teamId });
        return result;
      }),
      login: () => router.push(getLoginPathForRedirect(`/teams/${teamId}`)),
      retryAuth: async () => {
        const result = await authMe.refetch();
        if (result.error && !isUnauthenticatedError(result.error)) throw result.error;
      },
      retryEligibility: async () => {
        const result = await eligibility.refetch();
        if (result.error) {
          if (isUnauthenticatedError(result.error)) {
            router.push(getLoginPathForRedirect(`/teams/${teamId}`));
            return;
          }
          throw result.error;
        }
      },
      withdraw: () => withdraw.mutateAsync({ reason: 'team_join_withdrawn_from_v1_web' }),
      state: {
        authPending,
        authUnauthorized,
        authError,
        authRetryable,
        eligibilityError: eligibility.isError,
        eligibilityUnauthorized: isUnauthenticatedError(eligibility.error),
      },
    }),
    // CTA는 상태에 따라 채팅·신청·취소 세 갈래라 안내 문구도 갈래마다 달라야 한다.
    // 특히 신청 성공은 "승인이 남았다"는 사실을 반드시 알려야 사용자가 기다릴 대상을 안다.
    ctaSuccessMessage: teamDetailCtaSuccessMessage(query.data, eligibility.data, {
      authPending,
      authUnauthorized,
      authError,
      authRetryable,
      eligibilityError: eligibility.isError,
      eligibilityUnauthorized: isUnauthenticatedError(eligibility.error),
    }),
    ctaFailureMessage: teamDetailCtaFailureMessage(query.data, eligibility.data, {
      authPending,
      authUnauthorized,
      authError,
      authRetryable,
      eligibilityError: eligibility.isError,
      eligibilityUnauthorized: isUnauthenticatedError(eligibility.error),
    }),
    joinRequest:
      detailMode === 'pending'
        ? { requestedAtLabel: formatJoinRequestedAt(eligibility.data?.requestedAt) }
        : undefined,
    canManageGameRosters: authVerified && isTeamOperatorRole(query.data.viewer.role),
    canManageInternalMatches: authVerified && isTeamOperatorRole(query.data.viewer.role),
    manageMenu: authVerified ? buildTeamManageMenu(query.data, pendingJoinApplications, pendingInboundContacts) : undefined,
    recruitStrip,
    justCreated: authVerified && justCreatedParam && query.data.viewer.role === 'owner',
    reportable: !seeding && !isTeamOperatorRole(query.data.viewer.role),
    coverEditor:
      authVerified && isTeamOperatorRole(query.data.viewer.role)
        ? {
            coverImageUrl: query.data.profile.coverImageUrl ?? null,
            pending: updateTeam.isPending || uploadCoverImages.isPending,
            error: coverError,
            onUpload: uploadCover,
            onRemove: () => saveCover(null),
          }
        : undefined,
    onShare: () => shareTeam(query.data),
    openMatches,
    openMatchesLoading: openMatchesQuery.isLoading,
    contactHref: contactEntry && query.data.canSendContact !== false ? `/teams/${teamId}/contact/new` : undefined,
    contactUnavailableReason:
      contactEntry && query.data.canSendContact === false ? '이 팀은 지금 컨택을 받지 않고 있어요.' : undefined,
    myLeagues,
    myLeaguesLoading: myLeaguesQuery.isLoading,
    // 통신 오류를 "리그 0개"로 위장시키지 않기 위한 3번째 상태 — TeamMyLeaguesSection이
    // 이 플래그로 EmptyState(재시도)를 렌더한다. refetch를 그대로 넘겨 재시도 버튼이
    // 같은 쿼리를 다시 부르게 한다.
    myLeaguesError: myLeaguesQuery.isError,
    onRetryMyLeagues: () => void myLeaguesQuery.refetch(),
    publicTournaments: memberView
      ? undefined
      : {
          items: publicTournaments,
          loading: publicTournamentsQuery.isLoading,
          error: publicTournamentsQuery.isError,
          onRetry: () => void publicTournamentsQuery.refetch(),
        },
    competitionEntries: memberView
      ? {
          rows: entriesQuery.data ? toCompetitionEntryRows(entriesQuery.data) : [],
          viewerCanManageRoster: entriesQuery.data?.viewerCanManageRoster ?? false,
          loading: entriesQuery.isLoading,
          error: entriesQuery.isError,
          onRetry: () => void entriesQuery.refetch(),
        }
      : undefined,
  };

  return (
    <TeamDetailPageView
      model={model}
      refreshError={query.isError ? <TeamDetailLoadError error={query.error} isFetching={query.isFetching} cached onRetry={() => void query.refetch({ cancelRefetch: false })} /> : undefined}
    />
  );
}

/** 알림이 가입 신청 탭을 직접 가리킨다(?tab=requests). 관리 권한이 없으면 화면은 멤버 목록만 그린다. */
function membersTabFromQuery(value: string | null): TeamMembersViewModel['activeTab'] {
  return value === 'requests' || value === 'absent' ? value : 'members';
}

export function TeamMembersPageClient({ teamId }: { teamId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const membersPath = `/teams/${teamId}/members`;
  const currentHref = useCurrentHref();
  // 첫 렌더는 서버가 아는 query만 사용한다. hash와 실제 history 항목은 마운트 뒤에 읽는다.
  const [searchDraft, setSearchDraft] = useState(() => ({ teamId, query: searchParams.get('q') ?? '' }));
  const draftTeamId = useRef(teamId);
  const memberSearch = searchDraft.teamId === teamId
    ? searchDraft
    : { teamId, query: searchParams.get('q') ?? '' };
  useEffect(() => {
    const location = window.location.pathname === membersPath ? window.location : null;
    // 같은 팀의 빠른 입력을 늦은 Next snapshot으로 덮지 않는다. 다른 팀은 새 URL로 초기화한다.
    if (location && draftTeamId.current === teamId && new URLSearchParams(location.search).toString() !== queryString) return;
    const params = new URLSearchParams(location?.search ?? queryString);
    const restored = { teamId, query: params.get('q') ?? '' };
    draftTeamId.current = teamId;
    setSearchDraft((current) => current.teamId === restored.teamId && current.query === restored.query ? current : restored);
  }, [currentHref, teamId, membersPath, queryString]);

  function changeMemberLocation(change: { query?: string; tab?: TeamMembersViewModel['activeTab'] }) {
    const location = window.location.pathname === membersPath ? window.location : null;
    const params = new URLSearchParams(location?.search ?? queryString);
    if (change.query !== undefined) {
      if (change.query) params.set('q', change.query); else params.delete('q');
    }
    if (change.tab) {
      params.set('tab', change.tab);
      setActiveTab(change.tab);
    }
    const nextQuery = params.toString();
    const href = `${membersPath}${nextQuery ? `?${nextQuery}` : ''}${location?.hash ?? ''}`;
    draftTeamId.current = teamId;
    setSearchDraft({ teamId, query: params.get('q') ?? '' });
    window.history.replaceState(null, '', href);
  }
  const [activeTab, setActiveTab] = useState<TeamMembersViewModel['activeTab']>(() => membersTabFromQuery(searchParams.get('tab')));
  // 초대 탭은 멤버 모으기 화면으로 옮겼다 — 예전 알림·북마크의 ?tab=invitations 는 그쪽으로 보낸다.
  const legacyInvitationsTab = searchParams.get('tab') === 'invitations';
  useEffect(() => {
    if (legacyInvitationsTab) router.replace(`/teams/${teamId}/invite`);
  }, [legacyInvitationsTab, router, teamId]);
  const team = useV1TeamDetail(teamId);
  const canViewMembers = Boolean(team.data?.canViewMembers);
  const members = useV1TeamMembers(teamId, { limit: 50 }, { enabled: canViewMembers });
  // 상태 뷰(TeamStatePageView)의 제목도 여기서 함께 게시한다 — 부모 override가 자식 것을 덮는다.
  const pageState = team.isError || members.isError ? 'error' : team.data && !team.data.canViewMembers ? 'restricted' : null;
  const stateTitle = pageState ? getTeamStateViewModel(pageState).title : undefined;
  // 뒤로가기 목적지는 AppBackLink 가 정하므로 여기서 backHref 로 따로 넘기지 않는다.
  useShellOverride(stateTitle ? { title: stateTitle } : {});
  const viewerRole = team.data?.viewer.role;
  const viewerMembershipId = team.data?.viewer.membershipId ?? null;
  /** 등번호를 고칠 대상. null이면 다이얼로그가 닫혀 있다. */
  const [jerseyTarget, setJerseyTarget] = useState<{ membershipId: string; name: string; current: number | null } | null>(null);
  const [jerseyError, setJerseyError] = useState<string | null>(null);
  /** 결장을 등록할 멤버. 빈 문자열이면 시트 안에서 고른다. */
  const [unavailabilityUserId, setUnavailabilityUserId] = useState('');
  const [unavailabilityOpen, setUnavailabilityOpen] = useState(false);
  const changeJersey = useV1ChangeMembershipJersey(teamId);
  const canManageMembers = isTeamOperatorRole(viewerRole);
  const canDelegateOwner = viewerRole === 'owner';
  const canManageInvitations = canManageMembers;
  const canReviewApplications = canManageMembers;
  const applications = useV1TeamJoinApplications(teamId, { status: 'requested', limit: 50 }, { enabled: canReviewApplications });
  const absences = useV1TeamUpcomingUnavailability(teamId, { enabled: canManageMembers });
  const changeRole = useV1ChangeTeamMembershipRole(teamId);
  const removeMember = useV1RemoveTeamMembership(teamId);
  const approveApplication = useV1ApproveTeamJoinApplication(teamId);
  const rejectApplication = useV1RejectTeamJoinApplication(teamId);
  const leaveTeam = useV1LeaveTeam(teamId);
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  // 확인 창 뒤 방금 바뀐 행 — 토스트와 같은 시간만 강조한다(H2 A-3).
  const [highlightedMembershipId, setHighlightedMembershipId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallback = getTeamMembersViewModel();

  const [actionError, setActionError] = useState<string | null>(null);
  const approvingApplications = usePendingIds();
  const [approvingAll, setApprovingAll] = useState(false);
  // 이 화면에서 방금 승인한 신청 — 목록 조회에서 빠져도 "승인 완료"로 제자리에 남겨 결과를 보여 준다.
  const [approvedApplications, setApprovedApplications] = useState<V1TeamJoinApplication[]>([]);

  const memberItems = members.data?.items ?? [];
  const requestItems = applications.data?.items ?? [];
  const viewerUserId = memberItems.find((member) => member.membershipId === viewerMembershipId)?.userId ?? null;
  const actionPending = changeRole.isPending || removeMember.isPending || rejectApplication.isPending || leaveTeam.isPending;
  const requestRows = mergeApprovedApplications(requestItems, approvedApplications);

  function handleLeaveTeam() {
    setActionError(null);
    leaveTeam.mutate(
      { reason: 'left_from_v1_web_member_page' },
      {
        onSuccess: () => router.push('/teams'),
        onError: (err) => {
          const responseCode = err instanceof V1ApiError ? err.code : undefined;
          if (responseCode === 'CONCURRENT_UPDATE') {
            setActionError('처리 중 팀 상태가 바뀌었어요. 다시 시도해 주세요.');
          } else {
            setActionError(extractErrorMessageUnlessGated(err, '팀을 나가지 못했어요. 다시 시도해 주세요.'));
          }
        },
      },
    );
  }

  useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
  }, []);

  function highlightRow(membershipId: string) {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setHighlightedMembershipId(membershipId);
    highlightTimerRef.current = setTimeout(() => setHighlightedMembershipId(null), TOAST_DURATION_MS);
  }

  // 승격·강등·위임·내보내기는 확인 창 뒤에 조용히 실패하기 쉬워 — 서버가 거절하면 이유를 화면에 올린다.
  function changeRoleTo(membershipId: string, role: 'owner' | 'manager' | 'member', doneMessage: string) {
    setActionError(null);
    changeRole.mutate(
      { membershipId, role },
      {
        onSuccess: () => {
          showToast(doneMessage);
          highlightRow(membershipId);
        },
        onError: (err) => setActionError(teamActionError(err, '역할을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')),
      },
    );
  }

  function removeMembership(membershipId: string, displayName: string) {
    setActionError(null);
    removeMember.mutate(
      { membershipId, reason: 'removed_from_v1_web_member_page' },
      {
        onSuccess: () => showToast(`${displayName}님을 팀에서 내보냈어요`),
        onError: (err) => setActionError(teamActionError(err, '멤버를 내보내지 못했어요. 잠시 후 다시 시도해 주세요.')),
      },
    );
  }

  // 승인은 잘못돼도 내보내기로 되돌릴 수 있는 가벼운 동작이라 확인 창 없이 바로 반영한다(G12 F37).
  function approveNow(application: V1TeamJoinApplication) {
    setActionError(null);
    approvingApplications.start(application.applicationId);
    approveApplication.mutate(
      { applicationId: application.applicationId, note: null },
      {
        onSuccess: () => {
          trackEvent('team_application_accept', { teamId });
          setApprovedApplications((current) => [...current, application]);
        },
        onError: (err) => setActionError(teamActionError(err, '가입 신청을 승인하지 못했어요. 잠시 후 다시 시도해 주세요.')),
        onSettled: () => approvingApplications.finish(application.applicationId),
      },
    );
  }

  async function approveAll(applications: V1TeamJoinApplication[]) {
    const count = applications.length;
    const ok = await confirm({
      title: `${count}명을 모두 승인할까요?`,
      message: '승인하면 바로 팀 멤버가 되고, 신청한 분들에게 알림이 가요.',
      confirmLabel: `${count}명 승인`,
    });
    if (!ok) return;
    setActionError(null);
    setApprovingAll(true);
    const approved: V1TeamJoinApplication[] = [];
    const failures: unknown[] = [];
    // 순서대로 보낸다 — 정원이 차면 그 뒤부터 서버가 거절하므로 앞선 신청이 먼저 들어가야 한다.
    for (const application of applications) {
      try {
        await approveApplication.mutateAsync({ applicationId: application.applicationId, note: null });
        trackEvent('team_application_accept', { teamId });
        approved.push(application);
      } catch (err) {
        failures.push(err);
      }
    }
    setApprovedApplications((current) => [...current, ...approved]);
    setApprovingAll(false);
    if (approved.length > 0) showToast(`${approved.length}명을 승인했어요`);
    // 게이트에 막힌 실패는 안내 창이 알려 주니, 그 밖의 이유가 있을 때만 줄을 올린다.
    const reportable = failures.find((failure) => !isGloballyHandledError(failure));
    if (reportable !== undefined) {
      setActionError(`${failures.length}명은 승인하지 못했어요. ${teamErrorMessage(reportable, '잠시 후 다시 시도해 주세요.')}`);
    }
  }

  const tabs: TeamMembersViewModel['tabs'] = [
    { key: 'members', label: '멤버', count: members.data?.summary.memberCount ?? memberItems.length, onSelect: () => changeMemberLocation({ tab: 'members' }) },
    ...(canManageMembers
      ? [{ key: 'absent' as const, label: '결장', count: new Set(absences.data?.items.map((item) => item.userId)).size, onSelect: () => changeMemberLocation({ tab: 'absent' }) }]
      : []),
    ...(canReviewApplications
      ? [{ key: 'requests' as const, label: '가입 신청', count: requestItems.length, onSelect: () => changeMemberLocation({ tab: 'requests' }) }]
      : []),
  ];

  const model: TeamMembersViewModel = {
    ...fallback,
    activeTab,
    tabs,
    viewerRole: viewerRole ?? null,
    // 팀 정보가 아직 안 왔을 때 목업 팀('성수 러너스 FC')·목업 인원(운영진 2명)을 보여주지
    // 않는다 — 다른 팀의 이름과 숫자를 이 팀의 것처럼 읽게 만든다.
    teamName: team.data?.name ?? '',
    summary: {
      total: members.data?.summary.memberCount ?? memberItems.length,
      managers: members.data ? members.data.summary.ownerCount + members.data.summary.managerCount : 0,
      pending: requestItems.length,
    },
    actionError,
    soloOwner:
      viewerRole === 'owner' && members.data && members.data.summary.memberCount <= 1
        ? { inviteHref: `/teams/${teamId}/invite`, dissolveHref: `/teams/${teamId}/dissolve` }
        : undefined,
    selfNotice:
      !canManageMembers && viewerUserId !== null ? <MyUnavailabilityNotice teamId={teamId} userId={viewerUserId} /> : undefined,
    absence: (
      <TeamAbsenceSection
        teamId={teamId}
        viewerUserId={viewerUserId}
        nameOf={(userId) => memberItems.find((member) => member.userId === userId)?.displayName ?? '팀원'}
        onRegister={() => {
          setUnavailabilityUserId('');
          setUnavailabilityOpen(true);
        }}
        onRevoked={(name) => showToast(`${name}님의 결장을 취소했어요. 자동 불참은 원래 응답으로 돌아가요.`)}
      />
    ),
    members: memberItems.map((member) =>
      toMemberModel(member, {
        absence: absences.data?.items.find((item) => item.userId === member.userId),
        actionPending,
        canManageMembers,
        canDelegateOwner,
        isSelf: member.membershipId === viewerMembershipId,
        highlighted: member.membershipId === highlightedMembershipId,
        promote: () => confirmAction(confirm, {
          title: '매니저로 지정',
          message: `${member.displayName}님이 매니저가 돼요. 가입 신청·초대·일정을 함께 관리할 수 있어요.`,
          confirmLabel: '매니저로 지정',
        }, () => changeRoleTo(member.membershipId, 'manager', `${member.displayName}님을 매니저로 지정했어요`)),
        promoteDisabledReason: (team.data?.managerCount ?? 0) >= TEAM_MANAGER_LIMIT ? `매니저는 최대 ${TEAM_MANAGER_LIMIT}명이에요.` : undefined,
        delegateOwner: () => confirmAction(confirm, {
          title: '팀장 넘기기',
          message: `${member.displayName}님이 새 팀장이 되고, 나는 매니저가 돼요. 다시 팀장이 되려면 ${member.displayName}님이 넘겨줘야 해요.`,
          confirmLabel: '팀장 넘기기',
          tone: 'danger',
          // 나 혼자서는 되돌릴 수 없어 단순 확인보다 한 단계 무겁게(H2 확인 강도).
          acknowledgement: '이해했어요',
        }, () => changeRoleTo(member.membershipId, 'owner', `${member.displayName}님에게 팀장을 넘겼어요`)),
        demote: () => confirmAction(confirm, {
          title: '멤버로 내리기',
          message: `${member.displayName}님의 매니저 권한이 없어지고 멤버가 돼요.`,
          confirmLabel: '멤버로 내리기',
        }, () => changeRoleTo(member.membershipId, 'member', `${member.displayName}님을 멤버로 내렸어요`)),
        openUnavailability:
          canManageMembers && member.status === 'active' && member.membershipId !== viewerMembershipId
            ? () => {
                setUnavailabilityUserId(member.userId);
                setUnavailabilityOpen(true);
              }
            : undefined,
        editJersey: () => setJerseyTarget({
          membershipId: member.membershipId,
          name: member.displayName,
          current: member.jerseyNumber ?? null,
        }),
        remove: () => confirmAction(confirm, {
          title: '팀에서 내보내기',
          message: `${member.displayName}님이 팀에서 빠져요. 팀에 남긴 활동 기록은 그대로이고, 다시 초대할 수 있어요.`,
          confirmLabel: '내보내기',
          tone: 'danger',
        }, () => removeMembership(member.membershipId, member.displayName)),
        leave: {
          activeOwnerCount: members.data?.summary.ownerCount,
          activeMemberCount: members.data?.summary.memberCount,
          managerCount: members.data?.summary.managerCount,
          onSelect: () =>
            confirmAction(
              confirm,
              { title: '팀 나가기', message: '정말 이 팀을 나가시겠어요? 다시 가입하려면 새로 신청해야 해요.', confirmLabel: '나가기', tone: 'danger' },
              handleLeaveTeam,
            ),
        },
      }),
    ),
    membersLoading: !team.data || (canViewMembers && members.isPending === true),
    requests: requestRows.map((application) =>
      toRequestModel(application, {
        approved: approvedApplications.some((item) => item.applicationId === application.applicationId),
        pending: approvingAll || actionPending || approvingApplications.has(application.applicationId),
        approve: () => approveNow(application),
        reject: () => confirmAction(confirm, {
          title: '가입 신청 거절',
          message: `${application.applicant.displayName}님의 가입 신청을 거절할까요? 신청이 사라지고 ${application.applicant.displayName}님에게 알림이 가요.`,
          confirmLabel: '거절',
          tone: 'danger',
        }, () => rejectApplication.mutate(
          { applicationId: application.applicationId, reason: 'rejected_from_v1_web_member_page' },
          {
            onSuccess: () => {
              trackEvent('team_application_reject', { teamId });
              showToast(`${application.applicant.displayName}님의 가입 신청을 거절했어요`);
            },
            onError: (err) => setActionError(teamActionError(err, '가입 신청을 거절하지 못했어요. 잠시 후 다시 시도해 주세요.')),
          },
        )),
      }),
    ),
    requestsLoading: applications.isPending,
    approveAll:
      requestItems.length >= 2
        ? { count: requestItems.length, pending: approvingAll, onSelect: () => void approveAll(requestItems) }
        : undefined,
    inviteHref: canManageInvitations ? `/teams/${teamId}/invite` : undefined,
  };

  if (team.isError || members.isError) return <TeamStatePageView model={getTeamStateViewModel('error')} />;
  // 멤버 목록 비공개는 일시적 오류가 아니므로 '다시 시도' 대신 전용 안내 상태로 분기한다.
  if (team.data && !team.data.canViewMembers) return <TeamStatePageView model={getTeamStateViewModel('restricted')} />;

  return (
    <>
      {/* 확인 모달 — window.confirm 대체 */}
      {ConfirmModal}
      <TeamMembersPageView model={model} backHref={`/teams/${teamId}`} searchQuery={memberSearch.query} onSearchQueryChange={(query) => changeMemberLocation({ query })} />
      {toast}
      {canManageMembers ? (
        <MemberUnavailabilitySheet
          open={unavailabilityOpen}
          teamId={teamId}
          userId={unavailabilityUserId}
          displayName={memberItems.find((member) => member.userId === unavailabilityUserId)?.displayName ?? ''}
          picker={{
            options: memberItems.filter((member) => member.status === 'active' && member.membershipId !== viewerMembershipId),
            onPick: setUnavailabilityUserId,
            onRegistered: (name) => {
              setUnavailabilityOpen(false);
              changeMemberLocation({ tab: 'absent' });
              showToast(`${name}님의 결장 기간을 등록했어요.`);
            },
          }}
          onClose={() => setUnavailabilityOpen(false)}
        />
      ) : null}
      <JerseyNumberDialog
        open={jerseyTarget !== null}
        memberName={jerseyTarget?.name ?? ''}
        current={jerseyTarget?.current ?? null}
        saving={changeJersey.isPending}
        error={jerseyError}
        onClose={() => {
          setJerseyTarget(null);
          setJerseyError(null);
        }}
        onEdit={() => setJerseyError(null)}
        onSave={(jerseyNumber) => {
          if (jerseyTarget === null) return;
          setJerseyError(null);
          changeJersey.mutate(
            { membershipId: jerseyTarget.membershipId, jerseyNumber },
            {
              onSuccess: () => setJerseyTarget(null),
              // 같은 번호를 쓰는 팀원이 있으면 서버가 409로 막는다 — 다이얼로그를 열어 둔
              // 채로 이유를 보여줘야 다른 번호를 바로 넣을 수 있다.
              onError: (error) => setJerseyError(extractErrorMessageUnlessGated(error, '등번호를 저장하지 못했어요.')),
            },
          );
        }}
      />
    </>
  );
}

/** 활동 정보·휴대폰 인증 게이트는 안내 창이 따로 알려 주니 화면 안 오류 줄에는 올리지 않는다(null). */
function teamActionError(err: unknown, fallback: string): string | null {
  return isGloballyHandledError(err) ? null : teamErrorMessage(err, fallback);
}

function buildTeamFilterSheet(
  params: URLSearchParams,
  sort: NonNullable<TeamListViewModel['filterSheet']>['sort'],
  genderRule: NonNullable<TeamListViewModel['filterSheet']>['genderRule'],
  levels: NonNullable<TeamListViewModel['filterSheet']>['levels'],
  regionId: string | undefined,
  regions: ReadonlyArray<{ id: string; name: string; parentId: string | null }>,
  myRegion: MyTeamRegion,
  open: boolean,
  recruit: {
    on: boolean;
    sort: V1RecruitingSort;
    positions: string[];
    deadline: 'within_7_days' | undefined;
    positionOptions: ReadonlyArray<{ code: string; label: string }>;
    sportSelected: boolean;
  },
): NonNullable<TeamListViewModel['filterSheet']> {
  // 기본(활동 많은순)은 sort 파라미터가 없는 상태다 — 서버에서 순서가 실제로 다른 정렬만 메뉴에 둔다.
  const sortOptions: NonNullable<TeamListViewModel['filterSheet']>['sortOptions'] = [
    { label: '활동 많은순', value: '', href: buildTeamHref(params, { sort: null, filter: '1' }), active: sort === '' },
    { label: '최근 등록순', value: 'latest', href: buildTeamHref(params, { sort: sort === 'latest' ? null : 'latest', filter: '1' }), active: sort === 'latest' },
    { label: '멤버 많은순', value: 'member_count', href: buildTeamHref(params, { sort: sort === 'member_count' ? null : 'member_count', filter: '1' }), active: sort === 'member_count' },
  ];
  const genderOptions: NonNullable<TeamListViewModel['filterSheet']>['genderOptions'] = [
    { label: '성별 무관', value: '성별 무관', href: buildTeamHref(params, { genderRule: genderRule === '성별 무관' ? null : '성별 무관', filter: '1' }), active: genderRule === '성별 무관' },
    { label: '남', value: '남', href: buildTeamHref(params, { genderRule: genderRule === '남' ? null : '남', filter: '1' }), active: genderRule === '남' },
    { label: '여', value: '여', href: buildTeamHref(params, { genderRule: genderRule === '여' ? null : '여', filter: '1' }), active: genderRule === '여' },
  ];
  const levelOptions: NonNullable<TeamListViewModel['filterSheet']>['levelOptions'] = V1_LEVELS.map(({ code, label }) => ({
    label,
    value: code,
    href: buildTeamHref(params, { levelCodes: toggleLevelCode(levels, code), levels: null, filter: '1' }),
    active: levels.includes(code),
  }));
  const chip = (label: string, value: string, overrides: Record<string, string | null>, active: boolean) =>
    ({ label, value, href: buildTeamHref(params, { ...overrides, filter: '1' }), active });
  const recruitingOptions = [
    chip('전체', 'all', recruit.on ? RECRUITING_OFF : {}, !recruit.on),
    chip('모집 중', 'recruiting', recruit.on ? {} : { recruiting: '1', sort: null }, recruit.on),
  ];
  // 모집 중 보기에서만 쓰는 조건 — 예전 모집 화면의 정렬·포지션·마감을 여기로 옮겼다.
  const recruitSortOptions = RECRUITING_SORT_OPTIONS.map((option) =>
    chip(option.label, option.value, { sort: option.value === 'my_position' ? null : option.value }, recruit.sort === option.value));
  const positionOptions = !recruit.on || recruit.positionOptions.length === 0 ? [] : [
    chip('전체', 'all', { positions: null }, recruit.positions.length === 0),
    ...recruit.positionOptions.map((option) => {
      const active = recruit.positions.includes(option.code);
      const next = active ? recruit.positions.filter((code) => code !== option.code) : [...recruit.positions, option.code];
      return chip(option.label, option.code, { positions: next.join(',') || null }, active);
    }),
  ];
  const deadlineOptions = !recruit.on ? [] : [
    chip('전체', 'all', { deadline: null }, !recruit.deadline),
    chip('7일 안에 마감', 'within_7_days', { deadline: recruit.deadline ? null : 'within_7_days' }, Boolean(recruit.deadline)),
  ];
  // matches-client.tsx buildMatchFilterSheet()와 동일 이유로 시/도(레벨1)만 칩으로 노출한다.
  // 내 지역 칩은 저장한 활동 지역의 시/도 한 곳이고, 같은 시/도의 일반 칩은 중복이라 뺀다.
  const mineProvinceId = myRegion.status === 'ready' ? myRegion.provinceId : undefined;
  const regionOptions: NonNullable<TeamListViewModel['filterSheet']>['regionOptions'] = [
    { label: '전체', value: 'all', href: buildTeamHref(params, { regionId: null, filter: '1' }), active: !regionId },
    ...(myRegion.status === 'ready'
      ? [{
        label: `내 지역 · ${myRegion.provinceName}`,
        value: 'mine',
        href: buildTeamHref(params, { regionId: regionId === myRegion.provinceId ? null : myRegion.provinceId, filter: '1' }),
        active: regionId === myRegion.provinceId,
      }]
      : []),
    ...regions
      .filter((region) => region.parentId === null && region.id !== mineProvinceId)
      .map((region) => ({
        label: region.name,
        value: region.id,
        href: buildTeamHref(params, { regionId: regionId === region.id ? null : region.id, filter: '1' }),
        active: regionId === region.id,
      })),
  ];
  const regionNotice: NonNullable<TeamListViewModel['filterSheet']>['regionNotice'] =
    myRegion.status === 'ready'
      ? { text: `설정한 활동 지역(${myRegion.savedName})을 시/도 단위로 보여 줘요`, link: { label: '바꾸기', href: LOCATION_SETTINGS_HREF } }
      : undefined; // 미설정 안내는 목록 머리의 「내 지역 설정하기」가 맡는다(2026-12).

  return {
    open,
    closeHref: buildTeamHref(params, { filter: null }),
    resetHref: buildTeamHref(params, { ...RECRUITING_OFF, sort: null, genderRule: null, levelCodes: null, levels: null, regionId: null, filter: '1' }),
    applyHref: buildTeamHref(params, { filter: null }),
    sort,
    genderRule,
    levels,
    regionId: regionId ?? '',
    recruitingOptions,
    sortOptions: recruit.on ? recruitSortOptions : sortOptions,
    positionOptions,
    positionHint: recruit.on && !recruit.sportSelected ? '종목을 고르면 포지션으로 거를 수 있어요' : undefined,
    deadlineOptions,
    genderOptions,
    levelOptions,
    regionOptions,
    regionNotice,
  };
}

/** '모집 중'을 끌 때 함께 지우는 조건 — 팀 목록에는 없는 값들이다. */
const RECRUITING_OFF = { recruiting: null, positions: null, deadline: null, sort: null };

const RECRUITING_SORT_OPTIONS: ReadonlyArray<{ value: V1RecruitingSort; label: string }> = [
  { value: 'my_position', label: '추천 먼저' },
  { value: 'ending_soon', label: '마감 임박' },
  { value: 'recent', label: '최근 시작' },
];

function toRecruitingSort(value: string | null): V1RecruitingSort {
  return value === 'ending_soon' || value === 'recent' ? value : 'my_position';
}

function toGenderRuleFilter(value: string | null): '' | '성별 무관' | '남' | '여' {
  if (value === '성별 무관' || value === '남' || value === '여') return value;
  return '';
}

function filterTeamsByLevels(teams: V1Team[] | undefined, levels: NonNullable<TeamListViewModel['filterSheet']>['levels']) {
  if (!teams || levels.length === 0) return teams ?? [];
  return teams.filter((team) => levelRangeMatches(levels, team.minLevel?.code, team.maxLevel?.code, team.levelLabel ?? team.skillLevelText));
}

function countTeamFilters(
  sort: NonNullable<TeamListViewModel['filterSheet']>['sort'],
  genderRule: NonNullable<TeamListViewModel['filterSheet']>['genderRule'],
  levels: NonNullable<TeamListViewModel['filterSheet']>['levels'],
  regionId: string | undefined,
) {
  return (sort ? 1 : 0) + (genderRule ? 1 : 0) + levels.length + (regionId ? 1 : 0);
}

// 목업 없이 API 값만으로 모델을 만든다 — fallback 인자를 받지 않는 것이 그 계약이다.
// 직접 유닛 커버리지를 붙이려고 export 한다(card-model 의 toTeamMatch 와 같은 관행).
export function toTeamDetail(team: V1TeamDetail): TeamModel {
  const levelLabel = formatTeamDetailLevel(team);
  const recruitmentLabel = teamRecruitmentLabel({ joinPolicy: team.profile.joinPolicy, memberCount: team.memberCount, memberGoalCount: team.profile.memberGoalCount });
  const regionName = formatTeamRegion(team.region);
  const genderRule = teamGenderRuleLabel(team.profile.genderRule);
  // 목업(teams.view-model.ts)을 fallback 으로 받지 않는다. `...fallback` 스프레드는 여기서
  // 덮어쓰지 않은 칸(next 등)에 **다른(가짜) 팀의 값**을 그대로 남겼고,
  // 그 결과 어느 팀 상세를 열어도 "오늘 21:00 정기전"·"주 1회 정기적으로 풋살을 즐기는
  // 동네 팀이에요"가 보였다. 목록 매퍼(toTeam)는 이미 목업 없이 API 값만으로 같은 모델을
  // 만들고 있어, 상세도 그 규칙을 그대로 따른다 — 화면은 빈 값을 이미 처리한다
  // (teams-page.tsx: 활동 줄은 감추고, 소개는 '팀 소개를 입력하면 여기에 보여요.').
  return {
    id: team.teamId,
    name: team.name,
    logoUrl: team.profile.logoUrl ?? null,
    coverImageUrl: team.profile.coverImageUrl ?? null,
    sport: team.sport.name,
    sports: [team.sport.name],
    region: regionName,
    members: team.memberCount,
    capacity: team.profile.memberGoalCount ?? 0,
    status: recruitmentLabel !== '가입 가능' ? 'closed' : team.viewer.joinState === 'requested' ? 'reviewing' : team.viewer.role !== 'none' ? 'mine' : 'open',
    statusLabel: recruitmentLabel,
    genderRule,
    intro: team.profile.introduction ?? `${regionName}에서 활동하는 ${team.sport.name} 팀이에요.`,
    tags: [levelLabel, genderRule].filter(Boolean),
    next: team.profile.activitySummary ?? team.profile.activityAreaText ?? '',
    // 팀 상세 상단 '최근 3개월 N경기'. 값이 없는 옛 응답이면 undefined 그대로 — 화면이 '—'로 둔다.
    recentMatchCount: team.recentMatchCount,
  };
}


function formatTeamDetailLevel(team: V1TeamDetail) {
  const explicitLabel = team.profile.levelLabel?.trim() || team.profile.skillLevelText?.trim();
  if (explicitLabel) return explicitLabel;
  const minName = team.profile.minLevel?.name?.trim();
  const maxName = team.profile.maxLevel?.name?.trim();
  if (minName && maxName) return minName === maxName ? minName : `${minName}-${maxName}`;
  return minName ?? maxName ?? '';
}


/**
 * 화면 전체가 참조하는 가입 상태 단일 소스.
 *
 * 팀 상세(`viewer.joinState`)와 join-eligibility는 별개 쿼리라 갱신 시점이 어긋난다.
 * 예전에는 배지가 상세를, CTA 라벨이 eligibility를 각각 보고 있어서 신청 직후
 * 둘이 다른 상태를 표시했다. 가입 가능 여부의 기준은 eligibility이므로 그 값을
 * 우선하고, 아직 도착 전일 때만 상세로 폴백한다.
 */
function resolveJoinState(
  team: V1TeamDetail,
  eligibility?: { joinState: string },
): string {
  return eligibility?.joinState ?? team.viewer.joinState;
}

function toDetailMode(
  team: V1TeamDetail,
  eligibility?: { joinState: string },
): TeamDetailViewModel['mode'] {
  if (isTeamMemberRole(team.viewer.role)) return 'mine';
  if (resolveJoinState(team, eligibility) === 'requested') return 'pending';
  if (team.profile.joinPolicy === 'closed') return 'closed';
  return 'default';
}

type TeamJoinAuthState = {
  authPending: boolean;
  authUnauthorized: boolean;
  authError: boolean;
  authRetryable: boolean;
  eligibilityError: boolean;
  eligibilityUnauthorized: boolean;
};

// 취소 요청은 eligibility 의 applicationId 로만 보낼 수 있다. 팀 상세 viewer 에는 신청 id 가
// 없어서, 상세 joinState 폴백만으로 취소를 열면 `/team-join-applications/undefined/withdraw` 가 된다.
function canWithdrawJoin(team: V1TeamDetail, eligibility?: { joinState: string; applicationId?: string | null }) {
  return resolveJoinState(team, eligibility) === 'requested' && Boolean(eligibility?.applicationId);
}

/**
 * 정원이 다 찬 팀(가입은 열려 있음)에 아직 회원도 신청자도 아닌 사람 — 버튼은 짧게 '정원 마감'으로 막는다
 * (2026-11-27 사용자 확정 A안). 로그아웃 상태도 같다 — 예전엔 '로그인 후 가입 신청'이 눌려 로그인하고
 * 돌아와서야 정원이 찼다는 걸 알았다. 모집 마감이 정원보다 앞선다(teamRecruitmentLabel 순서).
 */
const TEAM_FULL_CTA = '정원 마감';
const TEAM_JOIN_CTA = '가입 신청';
const TEAM_LOGIN_JOIN_CTA = '로그인 후 가입 신청';
function teamJoinStart(ctaLabel: string): TeamDetailViewModel['joinStart'] {
  if (ctaLabel === TEAM_JOIN_CTA) return 'signed_in';
  if (ctaLabel === TEAM_LOGIN_JOIN_CTA) return 'signed_out';
  return undefined;
}
function isTeamFullForViewer(team: V1TeamDetail, eligibility?: { joinState: string }) {
  if (isTeamMemberRole(team.viewer.role) || resolveJoinState(team, eligibility) === 'requested') return false;
  return teamRecruitmentLabel({ joinPolicy: team.profile.joinPolicy, memberCount: team.memberCount, memberGoalCount: team.profile.memberGoalCount }) === '정원 마감';
}

function teamDetailCtaLabel(team: V1TeamDetail, eligibility: { message: string; joinState: string; eligible: boolean; applicationId?: string | null } | undefined, state: TeamJoinAuthState) {
  if (state.authPending) return '로그인 상태 확인 중';
  if (state.authError && state.authRetryable) return '로그인 상태 다시 확인';
  if (state.authError) return '로그인 상태를 확인할 수 없어요';
  if (state.authUnauthorized) return isTeamFullForViewer(team) ? TEAM_FULL_CTA : TEAM_LOGIN_JOIN_CTA;
  if (isTeamMemberRole(team.viewer.role)) return '팀 채팅';
  if (canWithdrawJoin(team, eligibility)) return '신청 취소';
  if (isTeamFullForViewer(team, eligibility)) return TEAM_FULL_CTA;
  if (state.eligibilityError && !state.eligibilityUnauthorized) return '다시 시도';
  if (team.viewer.disabledReason === 'LOGIN_REQUIRED' || state.eligibilityUnauthorized) return TEAM_LOGIN_JOIN_CTA;
  if (resolveJoinState(team, eligibility) === 'requested') return '신청 상태 확인 중';
  if (eligibility?.eligible) return TEAM_JOIN_CTA;
  return eligibility?.message ?? '가입 불가';
}

/**
 * CTA 성공 안내. 신청 성공 문구가 승인 대기를 명시하지 않으면 사용자는
 * "신청이 곧 가입"이라 오해하고, 왜 팀에 못 들어가는지 알 수 없게 된다.
 */
function teamDetailCtaSuccessMessage(
  team: V1TeamDetail,
  eligibility: { joinState: string; eligible: boolean; applicationId?: string | null } | undefined,
  state: TeamJoinAuthState,
): string | undefined {
  if (state.authPending || state.authError || state.authUnauthorized) return '';
  if (isTeamMemberRole(team.viewer.role)) return '팀 채팅으로 이동해요.';
  if (canWithdrawJoin(team, eligibility)) return '가입 신청을 취소했어요.';
  if (state.eligibilityError || state.eligibilityUnauthorized || team.viewer.disabledReason === 'LOGIN_REQUIRED') return '';
  if (eligibility?.eligible) return '가입 신청을 보냈어요. 팀장·매니저가 승인하면 알림으로 알려드려요.';
  return undefined;
}

function teamDetailCtaFailureMessage(
  team: V1TeamDetail,
  eligibility: { joinState: string; eligible: boolean; applicationId?: string | null } | undefined,
  state: TeamJoinAuthState,
): string | undefined {
  if (state.authError) return '로그인 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
  if (state.authPending || state.authUnauthorized) return '';
  if (isTeamMemberRole(team.viewer.role)) return '팀 채팅을 열지 못했어요. 잠시 후 다시 시도해 주세요.';
  if (canWithdrawJoin(team, eligibility)) return '가입 신청을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.';
  if (state.eligibilityError) return '가입 가능 여부를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
  if (state.eligibilityUnauthorized || team.viewer.disabledReason === 'LOGIN_REQUIRED') return '';
  if (eligibility?.eligible) return '가입 신청을 보내지 못했어요. 잠시 후 다시 시도해 주세요.';
  return undefined;
}

function formatJoinRequestedAt(requestedAt?: string | null): string | undefined {
  if (!requestedAt) return undefined;
  // formatDate는 파싱 실패 시 '날짜 미정'을 돌려주므로 그대로 쓰면 "날짜 미정 신청"이 된다.
  // 신청일은 부가 정보라 알 수 없으면 줄 자체를 감춘다.
  if (Number.isNaN(new Date(requestedAt).getTime())) return undefined;
  return `${formatDate(requestedAt)} 신청`;
}

function teamDetailCtaAction({
  team,
  eligibility,
  chat,
  join,
  login,
  retryAuth,
  retryEligibility,
  withdraw,
  state,
}: {
  team: V1TeamDetail;
  eligibility?: { eligible: boolean; joinState: string; applicationId?: string | null };
  chat: () => Promise<unknown>;
  join: () => Promise<unknown>;
  login: () => void;
  retryAuth: () => Promise<void>;
  retryEligibility: () => Promise<unknown>;
  withdraw: () => Promise<unknown>;
  state: TeamJoinAuthState;
}): (() => void | Promise<unknown>) | undefined {
  if (state.authPending) return undefined;
  if (state.authError && state.authRetryable) return retryAuth;
  if (state.authError) return undefined;
  // 정원 마감은 라벨(teamDetailCtaLabel)과 같은 자리에서 막는다 — 로그인으로 보내지 않는다.
  if (state.authUnauthorized) return isTeamFullForViewer(team) ? undefined : login;
  if (isTeamMemberRole(team.viewer.role)) return chat;
  if (canWithdrawJoin(team, eligibility)) return withdraw;
  if (isTeamFullForViewer(team, eligibility)) return undefined;
  if (state.eligibilityError && !state.eligibilityUnauthorized) return retryEligibility;
  if (team.viewer.disabledReason === 'LOGIN_REQUIRED' || state.eligibilityUnauthorized) return login;
  if (resolveJoinState(team, eligibility) === 'requested') return undefined;
  if (eligibility?.eligible) return join;
  return undefined;
}

/**
 * ⋯ 팀 관리 시트의 모양 — 운영 기능의 입구를 한 시트에 모은다(2026-12-21 사용자 확정). 운영진이 아니면 없다.
 * 팀매치 만들기는 팀 일정 달력의 [만들기] 시트로 옮겼다(거기는 새로 만들기, 여기는 관리).
 */
function buildTeamManageMenu(
  team: V1TeamDetail,
  pendingApplications = 0,
  pendingContacts = 0,
): TeamDetailViewModel['manageMenu'] {
  if (!isTeamOperatorRole(team.viewer.role)) return undefined;
  return {
    teamId: team.teamId,
    memberCount: team.memberCount,
    memberGoalCount: team.profile.memberGoalCount,
    membersHref: `/teams/${team.teamId}/members`,
    editHref: `/teams/${team.teamId}/edit`,
    inviteHref: `/teams/${team.teamId}/invite`,
    competitionEntriesHref: `/teams/${team.teamId}/competition-entries`,
    matchManagementHref: `/teams/${team.teamId}/match-management`,
    // 컨택은 채팅방으로 흡수됐다 — 팀컨택 필터가 걸린 채팅 목록으로 보낸다.
    contactInboxHref: '/chat?category=team_contact',
    contactSettingsHref: `/teams/${team.teamId}/contact/settings`,
    pendingApplications,
    pendingContacts,
  };
}

function isTeamMemberRole(role?: string | null) {
  return isTeamOperatorRole(role) || role === 'member';
}

function toMemberModel(
  member: V1TeamMember,
  actions: {
    actionPending: boolean;
    canManageMembers: boolean;
    canDelegateOwner: boolean;
    isSelf: boolean;
    highlighted: boolean;
    promote: () => void;
    /** 매니저가 한도까지 찼을 때 "매니저로 지정"을 막는 이유. 서버가 최종 판정한다. */
    promoteDisabledReason?: string;
    delegateOwner: () => void;
    demote: () => void;
    remove: () => void;
    editJersey: () => void;
    /** 결장 기간 시트 — 팀장·매니저가 다른 멤버 행에서만(본인 등록 없음, D6). */
    openUnavailability?: () => void;
    /** 결장 중이거나 예정된 기간 중 가장 이른 것. 팀장·매니저에게만 온다. */
    absence?: { startsAt: string; endsAt: string };
    leave: { activeOwnerCount?: number; activeMemberCount?: number; managerCount?: number; onSelect: () => void };
  },
): TeamMemberRowModel {
  const role = teamRoleLabel(member.role) ?? '멤버';
  const hasJersey = member.jerseyNumber !== null && member.jerseyNumber !== undefined;
  const absence = actions.absence;
  const absentNow = absence !== undefined && Date.parse(absence.startsAt) <= Date.now();
  const itemActions: TeamMemberAction[] = [];
  // 등번호는 권한 계층과 무관한 팀 살림이라 owner 행에도 붙는다 — 주장이 7번을 달 수
  // 없으면 이상하다. 서버가 canEditJersey를 그 기준으로 계산해 준다.
  if (member.canEditJersey === true) {
    itemActions.push({
      key: 'jersey',
      label: hasJersey ? '등번호 변경' : '등번호 지정',
      description: hasJersey ? `지금 ${member.jerseyNumber}번` : undefined,
      onSelect: actions.editJersey,
    });
  }
  if (actions.openUnavailability) itemActions.push({ key: 'unavailability', label: '결장 기간 등록', description: '이 기간 모든 경기와 팀 활동에 불참', onSelect: actions.openUnavailability });
  if (actions.canManageMembers && member.canChangeRole && member.role === 'member') {
    itemActions.push({ key: 'promote', label: '매니저로 지정', description: '매니저 권한이 생겨요', disabledReason: actions.promoteDisabledReason, onSelect: actions.promote });
  }
  if (actions.canDelegateOwner && member.canChangeRole && member.role === 'manager') {
    itemActions.push({ key: 'demote', label: '멤버로 내리기', description: '매니저 권한이 없어져요', onSelect: actions.demote });
    itemActions.push({ key: 'delegate', label: '팀장 넘기기', description: '내가 팀장에서 내려오고, 이 분이 새 팀장이 돼요', risky: true, onSelect: actions.delegateOwner });
  }
  if (actions.canManageMembers && member.canRemove && member.role !== 'owner') {
    itemActions.push({ key: 'remove', label: '팀에서 내보내기', risky: true, destructive: true, onSelect: actions.remove });
  }
  // 팀장 혼자 남은 팀은 나가기 대신 멤버 관리 화면의 '혼자 남은 팀장' 카드(H3)가 이유와 길을 한 번만 말한다.
  const aloneInTeam = (actions.leave.activeMemberCount ?? 0) <= 1;
  if (actions.isSelf && !(member.role === 'owner' && aloneInTeam)) {
    const ownerCanLeave = member.role !== 'owner' || (actions.leave.activeOwnerCount ?? 0) > 1;
    const handOverFirst = (actions.leave.managerCount ?? 0) > 0
      ? '팀을 나가려면 먼저 매니저에게 팀장을 넘겨야 해요.'
      : '팀을 나가려면 먼저 매니저에게 팀장을 넘겨야 해요. 멤버 한 명을 매니저로 지정한 뒤 넘겨 주세요.';
    itemActions.push({
      key: 'leave',
      label: '팀 나가기',
      risky: true,
      destructive: true,
      disabledReason: ownerCanLeave ? undefined : handOverFirst,
      onSelect: actions.leave.onSelect,
    });
  }

  return {
    id: member.membershipId,
    name: member.displayName,
    role,
    roleTone: member.role === 'owner' ? 'owner' : role === '매니저' ? 'manager' : undefined,
    // 등번호가 있으면 가입일과 함께 보여준다 — 라인업을 짤 때 누가 몇 번인지 여기서
    // 바로 확인할 수 있어야 팀원 화면과 라인업 화면이 따로 놀지 않는다.
    meta: `${hasJersey ? `${member.jerseyNumber}번 · ` : ''}${absence ? (absentNow ? `${shortKstDate(Date.parse(absence.endsAt) - 1)}까지 결장` : `${shortKstDate(Date.parse(absence.startsAt))}부터 결장 예정`) : `가입 ${formatDate(member.joinedAt)}`}`,
    absentNow,
    jerseyNumber: member.jerseyNumber ?? null,
    profileHref: `/users/${member.userId}`,
    actions: itemActions,
    actionPending: actions.actionPending,
    highlighted: actions.highlighted,
  };
}

async function shareTeam(team: V1TeamDetail): Promise<TeamShareResult> {
  const title = team.name;
  const path = teamSharePath(team.teamId);
  const url = typeof window === 'undefined' ? path : new URL(path, window.location.origin).toString();

  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ title, text: `${title} 팀에 가입 신청해 보세요`, url });
    } catch (err) {
      // AbortError: user dismissed the native share sheet — not an error
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
      throw err;
    }
    return 'shared';
  }

  await navigator.clipboard?.writeText(url);
  return 'copied';
}

function toRequestModel(
  application: V1TeamJoinApplication,
  actions: {
    approved: boolean;
    pending: boolean;
    approve: () => void;
    reject: () => void;
  },
): TeamMembersViewModel['requests'][number] {
  return {
    id: application.applicationId,
    name: application.applicant.displayName,
    meta: application.message ?? `신청 ${formatDate(application.createdAt)}`,
    profileHref: `/users/${application.applicant.userId}`,
    approved: actions.approved,
    pending: actions.pending,
    onApprove: actions.approve,
    onReject: actions.reject,
  };
}

/** 방금 승인한 신청을 조회 결과(대기 중만)에 되돌려 넣어 신청 순서(최신 먼저) 그대로 보인다. */
function mergeApprovedApplications(pending: V1TeamJoinApplication[], approved: V1TeamJoinApplication[]) {
  const pendingIds = new Set(pending.map((application) => application.applicationId));
  const gone = approved.filter((application) => !pendingIds.has(application.applicationId));
  if (gone.length === 0) return pending;
  return [...pending, ...gone].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * confirmAction — useConfirm()의 confirm 함수를 받아 모달 확인 후 action을 실행한다.
 * window.confirm 대체 헬퍼.
 */
function confirmAction(
  confirm: (opts: import('@/components/v1-ui/confirm-modal').ConfirmOptions) => Promise<boolean>,
  opts: import('@/components/v1-ui/confirm-modal').ConfirmOptions,
  action: () => void,
): void {
  confirm(opts).then((ok) => {
    if (ok) action();
  });
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '날짜 미정';
  return new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function buildRecruitingStrip(
  page: { items?: Parameters<typeof toRecruitingCard>[0][]; pageInfo?: { totalCount: number } } | undefined,
  masterSports: Parameters<typeof toRecruitingCard>[1],
  params: URLSearchParams,
): TeamListViewModel['recruitingStrip'] {
  if (!page) return undefined;
  const now = new Date();
  const cards = (page.items ?? []).map((item) => toRecruitingCard(item, masterSports, now)).filter((card): card is RecruitingCardModel => card !== null);
  if (cards.length === 0) return undefined;
  return {
    total: page.pageInfo?.totalCount ?? cards.length,
    cards,
    // 줄이 전체 종목이라 '전체 보기'(같은 화면의 모집 중 보기)도 종목을 싣지 않는다.
    moreHref: buildTeamHref(params, { recruiting: '1', sportId: null, filter: null }),
    // 추천 팀이 하나라도 앞에 있을 때만 안내한다.
    recommendedFirst: cards.some((card) => card.myPosition),
  };
}
