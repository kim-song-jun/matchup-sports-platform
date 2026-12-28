'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isVenueFixed, type BrowseFilterValue } from '@/components/browse/browse-filters';
import { listBrowsePatch, readListBrowse } from '@/components/browse/browse-params';
import { toKstDateString } from '@/lib/kst-calendar';
import {
  useV1ApplyMatch,
  useV1Match,
  useV1MatchApplicationEligibility,
  useV1Matches,
  useV1MasterRegions,
  useV1MasterSports,
  useV1RecentSearches,
  useV1RecordSearch,
  useV1ResolveChatRoom,
  useV1WithdrawMatchApplication,
} from '@/hooks/use-v1-api';
import { useCursorPagination, useCursorPaginationSnapshot } from '@/hooks/use-cursor-pagination';
import { useListRegionPreference } from '@/hooks/use-list-region-preference';
import { useListRegionHold } from '@/hooks/use-list-region-hold';
import { listViewKey } from '@/lib/list-view-key';
import { trackEvent } from '@/lib/analytics';
import { v1Keys } from '@/lib/query-keys';
import { chatRoomHref } from '@/lib/chat-route';
import { extractErrorMessage, isGloballyHandledError } from '@/lib/error-message';
import { V1_LEVELS, levelRangeMatches, toLevelCodes, toggleLevelCode } from '@/lib/v1-levels';
import type { V1Match, V1MatchApiStatus, V1Sport, V1ViewerState } from '@/types/api';
import { MatchLifecyclePanel } from './match-lifecycle-panel';
import type { CursorListSeed } from '@/lib/public-list-seed';
import { toDetailMode, toEndedNotice, toRejectedNotice } from './matches.mode';
import { MatchDetailPageSkeleton, MatchDetailPageView, MatchListPageView, MatchStatePageView } from './matches-page';
import type { MatchCardModel, MatchDetailViewModel, MatchListViewModel } from './matches.types';
import { applyLabel, getMatchDetailErrorViewModel, getMatchDetailViewModel, getMatchListViewModel, getMatchStateViewModel } from './matches.view-model';
import {
  actionLabel,
  buildMatchHref,
  buildSportSummary,
  countToday,
  formatDeadline,
  formatDeadlineDetail,
  getCapacity,
  getStatus,
  getViewerState,
  statusToCardStatus,
  toMatchCard,
} from './matches.card-model';
import { useBackOrigin } from '@/components/v1-ui/use-back-origin';
import { useOverlayHistory } from '@/components/v1-ui/use-overlay-history';
import { useTopmostEscape } from '@/components/v1-ui/use-topmost-escape';


/** 이 개수 이하로 결과가 남으면 "희소" 로 보고 인접 매치 레일을 붙인다(디자인 검수 W-3).
 *  3 이상은 DESIGN.md §15 의 "한 화면에 3-5개 카드" 를 이미 만족하므로 채울 이유가 없다. */
const SPARSE_RESULT_MAX = 2;
/** 인접 레일에 넣는 최대 카드 수. 가로 스크롤이라 더 넣어도 되지만, 검색 결과보다
 *  추천이 커 보이면 주객이 바뀐다. */
const NEARBY_RAIL_MAX = 4;

export function MatchListPageClient({ seed }: { readonly seed?: CursorListSeed<V1Match> } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedSportId = searchParams.get('sportId') ?? undefined;
  const selectedSort = toMatchSort(searchParams.get('sort'));
  const selectedView = toMatchView(searchParams.get('view'));
  const selectedGenderRule = toGenderRuleFilter(searchParams.get('genderRule'));
  const selectedLevels = toLevelCodes(searchParams.get('levelCodes') ?? searchParams.get('levels'));
  // `regionId=all` 은 「전체 지역」을 직접 고른 상태, 파라미터가 없으면 내 활동 지역이다.
  const regionParam = searchParams.get('regionId');
  const selectedRegionId = regionParam && regionParam !== 'all' ? regionParam : undefined;
  const [today] = useState(() => toKstDateString(new Date()));
  // 활동 지역 우선 — 각 상태 묶음 안에서 내 지역 매치가 먼저다(걸러 내지 않고 묶음 순서·정렬은 그대로). 지역을 직접 고른 목록에는 걸지 않는다.
  const regionPreference = useListRegionPreference({ listId: 'matches', applicable: !regionParam && !searchParams.get('q'), noun: '매치', viewKey: listViewKey(searchParams) });
  const preferRegionId = regionPreference.preferRegionId;
  // 요약 줄의 '모집 중 N'을 누르면 지금 신청할 수 있는 매치만 본다(서버 recruitingOnly).
  const recruitingOnly = searchParams.get('recruitingOnly') === '1';
  // 검색·모집 중 링크는 날짜로 좁히지 않는다.
  const narrowsToToday = !searchParams.get('q') && !recruitingOnly;
  const { date: selectedDate, explicitDate, appliedDefault, fromHour, fixedOnly } = readListBrowse(searchParams, narrowsToToday ? today : null);
  const prefer = useMemo(
    () => (appliedDefault || preferRegionId
      ? { ...(appliedDefault ? { date: appliedDefault } : {}), ...(preferRegionId ? { regionId: preferRegionId } : {}) }
      : undefined),
    [appliedDefault, preferRegionId],
  );
  const filterOpen = searchParams.get('filter') === '1';
  const initialQuery = searchParams.get('q') ?? '';
  const [searchValue, setSearchValue] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    setSearchValue(initialQuery);
    setSubmittedQuery(initialQuery);
  }, [initialQuery]);
  const activeFilterCount = countMatchFilters(selectedSort, selectedGenderRule, selectedLevels, selectedRegionId) + Number(Boolean(selectedSportId));
  const matchFilters = useMemo(() => {
    const filters: { sportId?: string; query?: string; sort?: 'recommended' | 'latest' | 'deadline'; view?: 'card' | 'compact'; genderRule?: string; levelCodes?: string; regionId?: string; recruitingOnly?: boolean; date?: string; fromHour?: number } = {};
    if (selectedSportId) filters.sportId = selectedSportId;
    if (recruitingOnly) filters.recruitingOnly = true;
    if (selectedGenderRule) filters.genderRule = selectedGenderRule;
    if (selectedLevels.length) filters.levelCodes = selectedLevels.join(',');
    if (selectedRegionId) filters.regionId = selectedRegionId;
    if (explicitDate) filters.date = explicitDate;
    if (fromHour !== null) filters.fromHour = fromHour;
    if (submittedQuery.trim()) filters.query = submittedQuery.trim();
    if (selectedSort) filters.sort = selectedSort;
    if (selectedView !== 'card') filters.view = selectedView;
    return Object.keys(filters).length ? filters : undefined;
  }, [recruitingOnly, selectedGenderRule, selectedLevels, selectedRegionId, selectedSportId, selectedSort, selectedView, submittedQuery, explicitDate, fromHour]);
  // 서버는 20건씩 커서 페이지네이션으로 자르는데(matches.service.ts list()) 예전엔 이 화면이
  // 단발 useQuery로 첫 페이지만 받아 21번째 매치부터는 볼 방법이 아예 없었다(감사 결함).
  // 대회 목록(tournaments/tournaments-list-client.tsx)과 같은 "더 보기" 누적 방식 — 다만 그 화면 수준의
  // 데스크톱 페이지 번호 분기까지는 아직 이 화면 규모에 근거가 없다.
  // 필터가 바뀌면 새 조건의 1페이지부터 다시 쌓고(렌더 중 되감기), 상세에 다녀와도 누적분을
  // 되살린다 — 팀매치·대회 목록과 같은 훅이다(useCursorPagination).
  // 내 지역 기준이 바뀌면(로그인·프로필이 도착하면) 새 기준의 1페이지부터 다시 쌓는다 — 커서는 그 순서의 토큰이다.
  const matchFiltersKey = matchFilters || prefer ? JSON.stringify({ ...matchFilters, ...prefer }) : '';
  const { cursor, accumulated, setPagination, snapshotKey } = useCursorPagination<V1Match>(
    v1Keys.matchesAll(),
    matchFiltersKey,
    (savedCursor) => v1Keys.matches(matchPageFilters(matchFilters, prefer, savedCursor)),
  );
  // 지역 기준은 "보이는 목록"을 읽는 조회에만 싣는다. 건수(facets)와 인접 매치 레일의 무필터 조회는 순서와 무관하다.
  const allMatchesFilters = useMemo(() => (matchFilters ? undefined : matchPageFilters(undefined, prefer, cursor)), [matchFilters, prefer, cursor]);
  const filteredMatchesFilters = useMemo(() => (matchFilters ? matchPageFilters(matchFilters, prefer, cursor) : undefined), [matchFilters, prefer, cursor]);
  // seed 는 무필터 첫 페이지라 allMatches 의 cursor 없는 키에만 맞는다(필터가 걸려도 이 키는 무필터다).
  // 내 지역 순서를 읽는 동안에도 seed 를 placeholder 로 보여 주다가 새 순서가 도착하면 바꿔 끼운다(빈 화면 없음).
  const allMatches = useV1Matches(allMatchesFilters, {
    // seed 는 오늘 날짜의 첫 페이지다. 사용자 필터가 걸리면 이 키는 날짜 없는 전체 목록이라 넣지 않는다.
    seed: !matchFilters && appliedDefault && !cursor ? seed?.page : undefined,
    // Only the plain first page is the seed's own request (facets aside); a region or a cursor is another one.
    seedFetchedAt: !matchFilters && appliedDefault && !cursor && !preferRegionId ? seed?.fetchedAt : undefined,
    regionShown: regionPreference.hold.revealed,
    defaultOrder: regionPreference.hold.defaultOrder,
  });
  // 상단 숫자(전체·오늘·모집 중)와 종목 칩은 서버가 센 전체 건수다 — 불러온 20개만 세면 "전체 20"처럼 작게 보였다.
  // 정렬·보기 방식은 건수와 무관해 빼고, 한 건만 받는다(목록은 위 조회가 맡는다).
  const facetFilters = useMemo(() => {
    const countable = { ...matchFilters };
    delete countable.sort;
    delete countable.view;
    return { ...countable, ...prefer, includeFacets: true, limit: 1 };
  }, [matchFilters, prefer]);
  const filteredMatches = useV1Matches(filteredMatchesFilters, { enabled: Boolean(matchFilters), defaultOrder: regionPreference.hold.defaultOrder });
  // 무필터 첫 화면은 서버 seed(includeFacets)가 같은 숫자를 이미 갖고 있다.
  // Only the counts are read here, and the seed carries the same unfiltered counts.
  const facetPage = useV1Matches(facetFilters, { seed: matchFilters || !appliedDefault || preferRegionId ? undefined : seed?.page, seedFetchedAt: matchFilters || !appliedDefault || preferRegionId ? undefined : seed?.fetchedAt }).data;
  const facets = facetPage?.facets;
  const totalCount = facetPage?.pageInfo?.totalCount;
  const recentSearches = useV1RecentSearches();
  const recordSearch = useV1RecordSearch();
  const sports = useV1MasterSports({ seed: seed?.sports });
  const regions = useV1MasterRegions();
  const query = matchFilters ? filteredMatches : allMatches;
  useCursorPaginationSnapshot(snapshotKey, { cursor, accumulated }, query);
  const regionHold = useListRegionHold(regionPreference.hold, query.isPending || query.isPlaceholderData, Boolean(query.data));

  // 다음 페이지 실패는 이미 쌓은 목록을 지우지 않는다 — 첫 페이지 실패만 전체 에러 화면이다.
  // 커서 페이지에 성공한 데이터가 없는 상태 — 실패했거나 재시도 중이다. 데이터가 남은 채 난 배경 재검증
  // 실패(폴링 등)는 다음 페이지 실패가 아니다.
  const cursorPageUnavailable = Boolean(cursor) && query.data === undefined;
  const loadMoreError = query.isError && cursorPageUnavailable;
  if (query.isError && !loadMoreError && !(cursor && query.data !== undefined)) return <MatchStatePageView model={{ ...getMatchStateViewModel('error'), retry: () => void query.refetch() }} />;

  const base = getMatchListViewModel();
  const pageItems = query.data?.items;
  // 누적: cursor가 있으면(2페이지 이상) 직전까지 쌓아둔 목록 뒤에 새 페이지를 이어 붙인다 —
  // id 기준 중복 제거는 in-flight 재요청(포커스 재검증 등)이 겹쳐 와도 카드가 두 번 그려지지
  // 않게 하기 위함.
  // 순서는 서버가 정한다 — 진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기 묶음을 페이지에 걸쳐 이어 준다
  // (matches.service.ts list). 예전처럼 페이지 안에서 다시 정렬하면 다음 페이지의 신청 가능 카드가 앞 페이지 마감 카드
  // 뒤에 나온다.
  const items: V1Match[] | undefined = cursorPageUnavailable
    ? [...accumulated]
    : pageItems === undefined
      ? undefined
      : cursor
        ? [...accumulated, ...pageItems.filter((item) => !accumulated.some((prev) => (prev.matchId ?? prev.id) === (item.matchId ?? item.id)))]
        : pageItems;
  // ponytail: 구장 확정은 받아 온 쪽에서만 거른다 — 서버 조건이 필요해지면 where 로 옮긴다.
  const visibleItems = filterMatchesByLevels(items, selectedLevels)?.filter((item) => !fixedOnly || isVenueFixed(item.place?.name ?? item.placeName));
  const hasNext = cursorPageUnavailable || (query.data?.pageInfo?.hasNext ?? false);
  // 희소 결과(1~2건) 아래를 채우는 인접 매치 — 디자인 검수 W-3, B안.
  // 새 요청을 만들지 않는다: allMatches 는 필터가 걸려 있든 아니든 이미 돌고 있고
  // 그 무필터 목록에서 지금 보여준 것만 빼면 된다.
  // 필터가 없을 때는 allMatches 가 곧 결과라 차집합이 비고, 레일은 그리지 않는다 —
  // "다른 매치가 정말 없다" 는 뜻이므로 그게 맞는 동작이다.
  const shownIds = new Set((visibleItems ?? []).map((item) => item.matchId ?? item.id));
  const nearbyItems =
    visibleItems && visibleItems.length > 0 && visibleItems.length <= SPARSE_RESULT_MAX
      ? (allMatches.data?.items ?? [])
          .filter((item) => !shownIds.has(item.matchId ?? item.id) && statusToCardStatus(getStatus(item)) === 'open')
          .slice(0, NEARBY_RAIL_MAX)
      : [];
  // 다음 페이지 요청만 "불러오는 중"이다 — 배경 재검증(isFetching)은 버튼과 무관하다.
  const loadMorePending = Boolean(cursor) && (query.isPlaceholderData || (cursorPageUnavailable && query.isFetching));
  // seed(placeholder)가 떠 있는 동안에는 첫 페이지 검증 전이라 seed 의 낡은 커서를 따라가지 않게 잠근다.
  const loadMoreLocked = query.isPlaceholderData || regionHold.state === 'on';
  const handleLoadMore = () => {
    if (loadMorePending || loadMoreLocked) return;
    if (loadMoreError) {
      void query.refetch();
      return;
    }
    if (!query.data?.pageInfo?.nextCursor) return;
    setPagination({ accumulated: items ?? [], cursor: query.data.pageInfo.nextCursor });
  };
  const replaceFilters = (patch: Record<string, string | null>) => router.replace(buildMatchHref(searchParams, { ...patch, filter: null }), { scroll: false });
  const browse = {
    date: selectedDate,
    filter: { regionId: selectedRegionId ?? preferRegionId ?? '', fromHour, fixedOnly, womenOnly: selectedGenderRule === '여' },
    recruitingOnly,
    onDate: (date: string | null) => replaceFilters(date ? { date } : { date: 'all', fromHour: null }),
    onFilter: (patch: Partial<BrowseFilterValue>) => replaceFilters(listBrowsePatch(patch, today, selectedDate)),
    // 칩을 눌러도 보고 있던 날짜는 그대로다.
    onRecruitingOnly: () => replaceFilters(recruitingOnly ? { recruitingOnly: null } : { recruitingOnly: '1', date: selectedDate }),
  };
  const searchModel: NonNullable<MatchListViewModel['search']> = {
    value: searchValue,
    placeholder: '지역, 팀 이름, 매치명 검색',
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
  const model: MatchListViewModel = items
    ? {
        ...base,
        query: submittedQuery,
        filterCount: activeFilterCount,
        search: searchModel,
        browse,
        filterHref: buildMatchHref(searchParams, { filter: '1' }),
        filterSheet: buildMatchFilterSheet(searchParams, selectedSort, selectedView, selectedGenderRule, selectedLevels, selectedRegionId ?? preferRegionId, regions.data ?? [], filterOpen),
        matches: visibleItems.map((item, index) => toMatchCard(item, base.matches[index] ?? base.matches[0])),
        nearbyMatches: nearbyItems.map((item, index) => toMatchCard(item, base.matches[index] ?? base.matches[0])),
        sports: buildSportSummary(searchParams, visibleItems, base, selectedSportId, sports.data, facets),
        summary: {
          ...base.summary,
          count: totalCount ?? visibleItems.length,
          today: facets?.today ?? countToday(visibleItems),
          urgent: facets?.recruiting ?? visibleItems.filter((item) => statusToCardStatus(getStatus(item)) === 'open').length,
          recruitingFilter: { active: recruitingOnly, href: buildMatchHref(searchParams, { recruitingOnly: recruitingOnly ? null : '1', filter: null }) },
        },
        regionHold,
        hasNext,
        onLoadMore: handleLoadMore,
        loadMorePending,
        loadMoreLocked,
        loadMoreError,
      }
    : {
        ...base,
        query: submittedQuery,
        filterCount: activeFilterCount,
        search: searchModel,
        browse,
        filterHref: buildMatchHref(searchParams, { filter: '1' }),
        filterSheet: buildMatchFilterSheet(searchParams, selectedSort, selectedView, selectedGenderRule, selectedLevels, selectedRegionId ?? preferRegionId, regions.data ?? [], filterOpen),
        matches: [],
        sports: buildSportSummary(searchParams, [], base, selectedSportId, sports.data, facets),
        summary: {
          ...base.summary,
          count: totalCount ?? 0,
          today: facets?.today ?? 0,
          urgent: facets?.recruiting ?? 0,
          recruitingFilter: { active: recruitingOnly, href: buildMatchHref(searchParams, { recruitingOnly: recruitingOnly ? null : '1', filter: null }) },
        },
        // team-matches-client.tsx #5와 동일 — 로딩 중임을 명시해 EmptyState 대신 스켈레톤을
        // 그리게 한다(로딩 중을 "조건에 맞는 매치 0개"로 오인시키지 않는다). isLoading 이 아니라 isPending —
        // 서버·하이드레이션 첫 렌더는 persist 복원 중이라 fetchStatus 'idle' 이고 isLoading 이 false 다.
        isLoading: query.isPending,
      };

  return <MatchListPageView model={model} />;

  function submitSearch(value: string, options?: { source?: string }) {
    const nextQuery = value.trim();
    setSearchValue(nextQuery);
    setSubmittedQuery(nextQuery);
    setSearchOpen(false);
    updateMatchUrl(nextQuery);
    if (nextQuery) {
      recordSearch.mutate({ query: nextQuery, filters: { domain: 'matches', source: options?.source ?? 'matches' } });
    }
  }

  function clearSearch() {
    setSearchValue('');
    setSubmittedQuery('');
    setSearchOpen(false);
    updateMatchUrl('');
  }

  function updateMatchUrl(nextQuery: string) {
    router.replace(buildMatchHref(searchParams, { q: nextQuery || null, filter: null }), { scroll: false });
  }
}

/**
 * `seed` 는 서버 컴포넌트(app/matches/[id]/page.tsx)가 존재 확인·메타데이터를 위해
 * 이미 받아 둔 공개 매치 응답이다. 그동안 이 값을 버리고 클라이언트가 같은 매치를
 * 처음부터 다시 받았기 때문에, 딥링크·푸시·새로고침으로 들어오면 첫 화면이 비어 있었다.
 * 추가 요청 없이 그 결과를 그대로 첫 표시값으로 쓴다(비인증 응답이라 뷰어 상태는 없고,
 * `revalidate: 300` 캐시라 최대 5분 오래된 값일 수 있어 행동은 잠근 채 표시만 한다).
 */
export function MatchDetailPageClient({ matchId, seed }: { matchId: string; seed?: V1Match | null }) {
  const router = useRouter();
  // topBar:false라 셸 뒤로가기가 없다 — 페이지가 직접 그리는 모바일 링크(matches-page.tsx)가
  // 이 탭에서 들어온 화면(origin)으로 돌아가는 데 쓴다.
  const fromPath = useBackOrigin();
  const query = useV1Match(matchId, { seed });
  const eligibility = useV1MatchApplicationEligibility(matchId, { enabled: Boolean(query.data) && !query.isPlaceholderData && query.data?.viewer?.state !== 'guest' });
  const viewerState = query.data ? getViewerState(query.data, eligibility.data?.viewerState) : 'none';
  const applyMatch = useV1ApplyMatch(matchId);
  const [applyDialogOpen, setApplyDialogOpen] = useState(false);
  const [applyMessage, setApplyMessage] = useState('');
  const [applyError, setApplyError] = useState<string | null>(null);
  const withdrawMatch = useV1WithdrawMatchApplication(matchId, eligibility.data?.applicationId ?? query.data?.viewer?.applicationId);
  const resolveChatRoom = useV1ResolveChatRoom();
  const [chatError, setChatError] = useState<string | null>(null);
  const matchViewTrackedRef = useRef<string | null>(null);
  const fallback = getMatchDetailViewModel();
  const matchSportType = query.data ? query.data.sport?.name ?? query.data.sportName : undefined;

  useEffect(() => {
    if (!query.data || matchViewTrackedRef.current === matchId) return;
    matchViewTrackedRef.current = matchId;
    trackEvent('match_view', { matchId, sportType: matchSportType ?? '' });
  }, [matchId, query.data, matchSportType]);

  // 마감 안내('마감 N분 전')는 렌더 시점의 Date.now() 로 계산되므로, 열어 둔 채로도 줄어들도록 1분마다 다시 그린다.
  const [, refreshClock] = useState(0);
  const deadlineMs = query.data?.deadlineAt ? new Date(query.data.deadlineAt).getTime() : null;
  const hasUpcomingDeadline = deadlineMs !== null && Number.isFinite(deadlineMs) && deadlineMs > Date.now();
  useEffect(() => {
    if (!hasUpcomingDeadline) return;
    const timer = window.setInterval(() => refreshClock((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [hasUpcomingDeadline, deadlineMs]);

  if (query.isError) {
    return <MatchStatePageView model={{ ...getMatchDetailErrorViewModel(query.error, () => void query.refetch()), backHref: fromPath ?? undefined }} />;
  }

  // 데이터가 오기 전에는 하드코딩 목업(`fallback`)을 화면 전체로 렌더하지 않는다 —
  // 목업 제목·주소·참가자가 실제 값처럼 보여 사용자가 잘못 읽던 결함이었다.
  // `fallback` 은 아래에서 필드 단위 기본값으로만 쓴다.
  if (!query.data) {
    return <MatchDetailPageSkeleton />;
  }

  // 목록 캐시에서 승계한 표시용 데이터로 그리는 중. 제목·장소·날짜는 진짜지만 뷰어
  // 상태·참가자는 아직 없다 — 이 동안 상태 라벨과 행동 버튼을 잠가, 이미 신청한 매치에
  // "참가 신청"이 뜨는 식의 잘못된 안내를 막는다.
  const seeding = query.isPlaceholderData;
  const hostHasChatPeer = viewerState !== 'host'
    || (query.data.participantCount ?? 0) > (query.data.hostParticipates === false ? 0 : 1);

  const applyInput = {
    viewerState,
    eligible: eligibility.data?.eligible,
    applicationId: eligibility.data?.applicationId ?? query.data.viewer?.applicationId,
  };

  const model: MatchDetailViewModel = {
    ...fallback,
    match: {
      // `...fallback.match` 스프레드를 걷어냈다 — 확장 필드까지 전부 아래에서 채우므로
      // 목업이 남을 자리가 없다(남아 있으면 새 필드를 추가할 때 조용히 다시 샌다).
      ...toMatchCard(query.data, fallback.match),
      // fallback.match.description/address는 로딩 스켈레톤(fallback 전체를 그대로 보여주는
      // 케이스)에서만 써야 하는 하드코딩 목업이다 — 실제 매치가 로드된 뒤 API가 값을 안 주면
      // ''로 둔다(team-matches-client.tsx의 동일 패턴과 통일). 렌더 쪽(matches-page.tsx)이
      // falsy면 이미 섹션·sub를 숨긴다(설명은 InfoRow 미사용, 주소는 InfoRow의 sub
      // optional 처리, 규칙은 `.length` 가드) — 상세 주소를 비워 만든 매치에 목업 주소
      // '서울 양천구 안양천로 939'가 실제 주소처럼 뜨던 결함(2026-08-27 감사
      // M-A-personal-match-state)을 막는다.
      description: query.data.description ?? query.data.descriptionPreview ?? '',
      isOnline: query.data.isOnline === true,
      place: query.data.place ?? (query.data.placeName ? { name: query.data.placeName, address: null, latitude: null, longitude: null, provider: null, providerPlaceId: null } : null),
      // API가 규칙을 안 주면 빈 배열 — 목업 규칙('풋살화 착용' 등)을 남의 매치에
      // 붙이지 않는다. 렌더 쪽(matches-page.tsx)이 `.length` 로 섹션을 숨긴다.
      rules: query.data.rulesText ? [query.data.rulesText] : [],
      editHref: viewerState === 'host' && query.data.lifecycle?.canEdit !== false ? `/matches/${matchId}/edit` : undefined,
      applicationsHref: viewerState === 'host'
        ? `/matches/${matchId}/applications${query.data.canComplete ? '?tab=approved' : ''}`
        : undefined,
      lifecycleStatus: getStatus(query.data),
      participants: toParticipants(
        query.data,
        viewerState === 'host' ? `/matches/${matchId}/applications` : undefined,
      ),
    },
    mode: toDetailMode(viewerState, getStatus(query.data)),
    endedNotice: seeding ? null : toEndedNotice(viewerState, getStatus(query.data), {
      reason: query.data.viewer?.endedReason,
      canReapply: eligibility.data?.eligible === true,
    }),
    rejectedNotice: seeding ? null : toRejectedNotice(viewerState, getStatus(query.data), {
      rejectedAt: query.data.viewer?.rejectedAt,
      canReapply: eligibility.data?.eligible,
    }),
    backHref: fromPath ?? '/matches',
    completed: getStatus(query.data) === 'completed',
    noShow: getStatus(query.data) === 'completed' && query.data.viewer?.participantStatus === 'no_show',
    canComplete: !seeding && query.data.canComplete === true,
    reportable: !seeding && viewerState !== 'host',
    withdrawApplicationId: !seeding && query.data.canWithdraw ? query.data.viewer?.applicationId : null,
    reviewAction: buildMatchReviewAction(matchId, viewerState, getStatus(query.data), query.data.viewer?.participantStatus),
    applyLabel: seeding ? '불러오는 중' : applyLabel(viewerState, getStatus(query.data), eligibility.data?.eligible, eligibility.data?.message),
    // seeding 을 여기 넣지 않는다 — 렌더 쪽이 applyPending 을 '처리 중'(= 내 신청을
    // 처리하는 중)으로 읽어 applyLabel 을 덮어쓴다. 잠금은 onApply 를 비우는 것으로
    // 충분하고(canRunAction=false → disabled), 라벨은 '불러오는 중'이 남는다.
    applyPending: applyMatch.isPending || withdrawMatch.isPending,
    statusLabel: seeding ? undefined : statusLabel(viewerState, getStatus(query.data), query.data.viewer?.participantStatus, query.data.hostParticipates),
    chatLabel: chatLabel(viewerState),
    chatPending: resolveChatRoom.isPending,
    chatError,
    onChat: !seeding && canOpenMatchChat(viewerState)
      ? () => {
          setChatError(null);
          if (!hostHasChatPeer) {
            setChatError('아직 참여자가 없어 채팅을 시작할 수 없어요. 신청자를 승인한 뒤 이용해 주세요.');
            return;
          }
          resolveChatRoom.mutate(
            { targetType: 'match', targetId: matchId },
            {
              onSuccess: (room) => router.push(chatRoomHref(room.roomId, room.route)),
              onError: (error) => {
                if (isGloballyHandledError(error)) return;
                setChatError(extractErrorMessage(error, '채팅을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.'));
              },
            },
          );
        }
      : undefined,
    onShare: () => shareMatch(query.data),
    startsApply: !seeding && resolveApplyKind(applyInput) === 'apply',
    onApply: seeding ? undefined : getApplyAction({
      ...applyInput,
      apply: async () => {
        setApplyError(null);
        setApplyDialogOpen(true);
        return null;
      },
      withdraw: () =>
        withdrawMatch.mutateAsync({ reason: 'applicant_withdrawn_from_v1_web' }).then((result) => {
          trackEvent('match_leave', { matchId });
          return result;
        }),
    }),
  };

  return (
    <>
      <MatchDetailPageView model={model} lifecyclePanel={!seeding && query.data.lifecycle ? <MatchLifecyclePanel id={matchId} domain="matches" status={getStatus(query.data)} lifecycle={query.data.lifecycle} canManage={viewerState === 'host'} current={query.data.participantCount} capacity={query.data.capacity} /> : undefined} />
      <MatchApplyDialog
        open={applyDialogOpen}
        message={applyMessage}
        error={applyError}
        pending={applyMatch.isPending}
        onMessageChange={setApplyMessage}
        onClose={() => {
          if (!applyMatch.isPending) setApplyDialogOpen(false);
        }}
        onSubmit={() => {
          setApplyError(null);
          applyMatch.mutate(
            { message: applyMessage.trim() || null },
            {
              onSuccess: () => {
                trackEvent('match_join_complete', { matchId, sportType: matchSportType ?? '' });
                setApplyDialogOpen(false);
                setApplyMessage('');
              },
              onError: (err) => {
                if (isGloballyHandledError(err)) return;
                setApplyError('신청을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
              },
            },
          );
        }}
      />
    </>
  );
}

function MatchApplyDialog({ open, message, error, pending, onMessageChange, onClose, onSubmit }: {
  open: boolean;
  message: string;
  error: string | null;
  pending: boolean;
  onMessageChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  useOverlayHistory({ open, onClose, locked: pending });
  useTopmostEscape({ open, onEscape: onClose, disabled: pending });

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center" style={{ background: 'rgba(25,31,40,0.45)', paddingBottom: 'calc(16px + var(--v1-shell-safe-bottom, 0px))' }} onClick={(event) => { if (event.target === event.currentTarget && !pending) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="match-apply-title" className="w-full max-w-[420px] rounded-2xl" style={{ background: 'var(--surface, #fff)', padding: 24 }}>
        <h2 id="match-apply-title" className="tm-text-subhead" style={{ margin: 0 }}>참가 신청</h2>
        <p className="tm-text-body" style={{ marginTop: 8, color: 'var(--text-muted)' }}>호스트가 신청자와 메시지를 확인한 뒤 참가를 승인해요.</p>
        <label className="tm-create-field" style={{ marginTop: 18 }}>
          <span className="tm-text-label">호스트에게 남길 메시지 <span className="tm-text-caption">(선택)</span></span>
          <textarea className="tm-input tm-create-input-multiline" value={message} maxLength={500} placeholder="경험이나 전달할 내용을 적어 주세요." onChange={(event) => onMessageChange(event.target.value)} autoFocus />
          <span className="tm-text-caption" style={{ textAlign: 'right' }}>{message.length}/500</span>
        </label>
        {error ? <p className="tm-text-caption" role="alert" style={{ color: 'var(--red700)', marginTop: 8 }}>{error}</p> : null}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 20 }}>
          <button className="tm-btn tm-btn-lg tm-btn-neutral" type="button" disabled={pending} onClick={onClose}>닫기</button>
          <button className="tm-btn tm-btn-lg tm-btn-primary" type="button" disabled={pending} onClick={onSubmit}>{pending ? '신청 중…' : '신청 보내기'}</button>
        </div>
      </div>
    </div>
  );
}


function toParticipants(match: V1Match, manageHref?: string) {
  if (!match.participantsPreview?.length) {
    return [{
      // 목업 참가자('김정민' 등)를 호스트 이름 자리에 쓰지 않는다 — 실제 매치의
      // 호스트가 다른 사람 이름으로 보이던 결함이었다.
      name: match.host?.displayName ?? '호스트',
      meta: '호스트',
      // 참가하지 않는 호스트는 참가 확정·참여 완료 대상이 아니다.
      status: match.hostParticipates === false ? '운영만 해요' : getStatus(match) === 'completed' ? '참여 완료' : '승인 완료',
      href: manageHref,
    }];
  }

  return match.participantsPreview.filter((participant) => participant.role === 'host').map((participant) => ({
    name: participant.displayName,
    meta: '매치 만든 사람',
    status: participant.status === 'completed' ? '참여 완료' : participant.status === 'confirmed' ? '승인 완료' : participant.status,
    href: manageHref,
  }));
}


function buildMatchFilterSheet(
  params: URLSearchParams,
  sort: NonNullable<MatchListViewModel['filterSheet']>['sort'],
  view: NonNullable<MatchListViewModel['filterSheet']>['view'],
  genderRule: NonNullable<MatchListViewModel['filterSheet']>['genderRule'],
  levels: NonNullable<MatchListViewModel['filterSheet']>['levels'],
  regionId: string | undefined,
  regions: ReadonlyArray<{ id: string; name: string; parentId: string | null }>,
  open: boolean,
): NonNullable<MatchListViewModel['filterSheet']> {
  const sortOptions: NonNullable<MatchListViewModel['filterSheet']>['sortOptions'] = [
    { label: '추천순', value: 'recommended', href: buildMatchHref(params, { sort: sort === 'recommended' ? null : 'recommended', filter: '1' }), active: sort === 'recommended' },
    { label: '마감임박', value: 'deadline', href: buildMatchHref(params, { sort: sort === 'deadline' ? null : 'deadline', filter: '1' }), active: sort === 'deadline' },
    { label: '최신순', value: 'latest', href: buildMatchHref(params, { sort: sort === 'latest' ? null : 'latest', filter: '1' }), active: sort === 'latest' },
  ];
  const genderOptions: NonNullable<MatchListViewModel['filterSheet']>['genderOptions'] = [
    { label: '혼성', value: '성별 무관', href: buildMatchHref(params, { genderRule: genderRule === '성별 무관' ? null : '성별 무관', filter: '1' }), active: genderRule === '성별 무관' },
    { label: '남', value: '남', href: buildMatchHref(params, { genderRule: genderRule === '남' ? null : '남', filter: '1' }), active: genderRule === '남' },
    { label: '여', value: '여', href: buildMatchHref(params, { genderRule: genderRule === '여' ? null : '여', filter: '1' }), active: genderRule === '여' },
  ];
  const levelOptions: NonNullable<MatchListViewModel['filterSheet']>['levelOptions'] = V1_LEVELS.map(({ code, label }) => ({
    label,
    value: code,
    href: buildMatchHref(params, { levelCodes: toggleLevelCode(levels, code), levels: null, filter: '1' }),
    active: levels.includes(code),
  }));
  // 시/도(레벨1)만 칩으로 보여준다 — 구/군까지 펼치면 100개 넘게 쏟아진다. 선택한 시/도의
  // 하위 구/군은 서버가 관계 필터로 함께 담는다(matches.service.ts list()).
  const regionOptions: NonNullable<MatchListViewModel['filterSheet']>['regionOptions'] = [
    { label: '전체', value: 'all', href: buildMatchHref(params, { regionId: 'all', filter: '1' }), active: !regionId },
    ...regions
      .filter((region) => region.parentId === null)
      .map((region) => ({
        label: region.name,
        value: region.id,
        href: buildMatchHref(params, { regionId: regionId === region.id ? 'all' : region.id, filter: '1' }),
        active: regionId === region.id,
      })),
  ];

  return {
    open,
    closeHref: buildMatchHref(params, { filter: null }),
    resetHref: buildMatchHref(params, { sportId: null, sort: null, view: null, genderRule: null, levelCodes: null, levels: null, regionId: null, filter: '1' }),
    applyHref: buildMatchHref(params, { filter: null }),
    sort,
    view,
    genderRule,
    levels,
    regionId: regionId ?? '',
    sortOptions,
    genderOptions,
    levelOptions,
    regionOptions,
  };
}


/** 보이는 목록을 읽는 조회의 필터 — 필터·내 지역 기준·커서를 한 객체로 모은다. 아무것도 없으면 undefined(무필터 첫 페이지). */
function matchPageFilters<T extends object>(base: T | undefined, prefer: { date?: string; regionId?: string } | undefined, cursor: string | undefined) {
  if (!base && !prefer && !cursor) return undefined;
  return { ...base, ...prefer, ...(cursor ? { cursor } : {}) };
}

function toMatchSort(value: string | null): '' | 'recommended' | 'deadline' | 'latest' {
  if (value === 'recommended' || value === 'deadline' || value === 'latest') return value;
  return '';
}

function toMatchView(value: string | null): 'card' | 'compact' {
  return value === 'compact' ? 'compact' : 'card';
}

function toGenderRuleFilter(value: string | null): '' | '성별 무관' | '남' | '여' {
  if (value === '성별 무관' || value === '남' || value === '여') return value;
  return '';
}

function filterMatchesByLevels(matches: V1Match[] | undefined, levels: NonNullable<MatchListViewModel['filterSheet']>['levels']) {
  if (!matches || levels.length === 0) return matches ?? [];
  return matches.filter((match) => levelRangeMatches(levels, match.minLevel?.code, match.maxLevel?.code, match.levelLabel));
}

function countMatchFilters(
  sort: '' | 'recommended' | 'deadline' | 'latest',
  genderRule: '' | '성별 무관' | '남' | '여',
  levels: NonNullable<MatchListViewModel['filterSheet']>['levels'],
  regionId: string | undefined,
) {
  return Number(Boolean(sort)) + Number(Boolean(genderRule)) + levels.length + Number(Boolean(regionId));
}


/**
 * 매치가 끝난 뒤 후기 작성 화면으로 가는 진입점. 실제로 평가할 대상이 있는지(같이 뛴 다른
 * 참가자)는 작성 화면이 /reviews/sources/match/:id 로 직접 받는다 — 여기서 미리 판정하면
 * 서버 규칙과 갈릴 때 조용히 어긋난다. 여기서는 "완료 + 참가자" 까지만 본다.
 */
function buildMatchReviewAction(
  matchId: string,
  viewerState: V1ViewerState,
  status: V1MatchApiStatus,
  participantStatus?: 'active' | 'completed' | 'no_show' | 'cancelled' | 'removed' | null,
): MatchDetailViewModel['reviewAction'] {
  if (status !== 'completed') return null;
  if (participantStatus === 'no_show') return null;
  if (viewerState !== 'host' && viewerState !== 'approved' && viewerState !== 'participant') return null;
  return { label: '후기 남기기', href: `/my/reviews/match/${matchId}` };
}


function statusLabel(
  viewerState: V1ViewerState,
  status: V1MatchApiStatus,
  participantStatus?: 'active' | 'completed' | 'no_show' | 'cancelled' | 'removed' | null,
  hostParticipates?: boolean,
) {
  if (status === 'on_hold') return '보류';
  if (status === 'scheduled') return '진행 확정';
  if (status === 'in_progress') return '진행중';
  if (status === 'completion_pending') return viewerState === 'host' ? '종료 확인 필요' : '종료 확인 중';
  if (status === 'completed' && participantStatus === 'no_show') return '불참 기록';
  if (status === 'completed' && viewerState === 'host' && hostParticipates === false) return '경기 완료';
  if (status === 'completed' && (viewerState === 'host' || viewerState === 'approved' || viewerState === 'participant')) return '참여 완료';
  if (viewerState === 'host') return '내가 만든 매치';
  if (viewerState === 'requested') return '승인 대기';
  if (viewerState === 'approved' || viewerState === 'participant') return '승인 완료';
  if (viewerState === 'cancelled_by_host' && status !== 'cancelled') return '승인 취소';
  if (status === 'closed' || status === 'cancelled' || status === 'completed' || status === 'expired' || status === 'full') return '신청 마감';
  return '신청 가능';
}

function chatLabel(viewerState: V1ViewerState) {
  return viewerState === 'host' || viewerState === 'approved' || viewerState === 'participant' ? '채팅' : '승인 후 채팅';
}

function canOpenMatchChat(viewerState: V1ViewerState) {
  return viewerState === 'host' || viewerState === 'approved' || viewerState === 'participant';
}


async function shareMatch(match: V1Match): Promise<string | null> {
  const title = match.title;
  const path = `/matches/${match.matchId ?? match.id}`;
  const url = typeof window === 'undefined' ? path : new URL(path, window.location.origin).toString();

  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return null;
    } catch (err) {
      // AbortError: 사용자가 공유 시트를 닫은 것 — 오류가 아님
      if (err instanceof Error && err.name === 'AbortError') return null;
      // share 실패 시 clipboard로 폴백
    }
  }

  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(url);
      return '링크를 복사했어요';
    } catch {
      // clipboard 실패 — prompt 폴백
    }
  }

  // 최후 폴백: prompt로 URL 보여주기
  window.prompt('링크를 복사해 주세요', url);
  return null;
}

type ApplyInput = {
  viewerState: V1ViewerState;
  eligible?: boolean;
  applicationId?: string | null;
};

function resolveApplyKind({ viewerState, eligible, applicationId }: ApplyInput): 'withdraw' | 'apply' | null {
  if (viewerState === 'requested' && applicationId) return 'withdraw';
  if (eligible) return 'apply';
  return null;
}

function getApplyAction({
  apply,
  withdraw,
  ...input
}: ApplyInput & {
  apply: () => Promise<unknown>;
  withdraw: () => Promise<unknown>;
}): (() => Promise<unknown>) | undefined {
  const kind = resolveApplyKind(input);
  return kind === 'withdraw' ? withdraw : kind === 'apply' ? apply : undefined;
}
