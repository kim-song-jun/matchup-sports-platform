'use client';

import { tournamentListTitle } from './tournament-list-copy';

import { useEffect, useState, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CompetitionKindSegment,
  parseCompetitionKind,
  type CompetitionKind,
} from '@/components/v1-ui/competition-kind-segment';
import { CompetitionDiscoveryControls, CompetitionSearchForm, useCompetitionSearch, type CompetitionSearch } from '@/components/v1-ui/competition-discovery-controls';
import { CompetitionDatePicker } from '@/components/v1-ui/competition-date-picker';
import { resolveSportIdParam } from '@/components/v1-ui/competition-filter-model';
import { completedPreviewParam, readCompetitionDiscovery, competitionDiscoveryHref, competitionDiscoverySeedPath, competitionSports, type CompetitionDiscoveryFilters } from '@/lib/competition-discovery';
import { useCompetitionDiscovery } from '@/hooks/use-competition-discovery';
import { useCompetitionMatchDay } from '@/hooks/use-competition-match-day';
import { useListRegionPreference } from '@/hooks/use-list-region-preference';
import { useListRegionHold } from '@/hooks/use-list-region-hold';
import { ListRegionHold } from '@/components/v1-ui/list-region-hold';
import { ListRegionNotice } from '@/components/v1-ui/list-region-notice';
import { useAppBackClick } from '@/components/v1-ui/app-back-link';
import { ChevronRightIcon, TrophyIcon } from '@/components/v1-ui/icons';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { getScrollElement, getScrollTop, restoreWhenTallEnough, setScrollTop } from '@/components/v1-ui/scroll-restoration';
import { TournamentPromoCarousel } from '@/components/tournaments/tournament-promo-carousel';
import { useV1AllTournaments, useV1MasterSports } from '@/hooks/use-v1-api';
import { useMediaQuery, DESKTOP_LIST_MEDIA_QUERY } from '@/hooks/use-media-query';
import { useInfiniteScroll } from '@/hooks/use-infinite-scroll';
import { useCursorPagination, useCursorPaginationSnapshot } from '@/hooks/use-cursor-pagination';
import { PaginationBar } from '@/components/v1-ui/pagination-bar';
import { gaClick, trackControl } from '@/lib/click-analytics';
import { extractErrorMessage } from '@/lib/error-message';
import { TOURNAMENT_LIST_PAGE_SIZE, tournamentPromoSeedPath, type CompetitionMatchDaySeed, type TournamentListSeed, type TournamentPromoSeed } from '@/lib/public-list-seed';
import { v1Keys } from '@/lib/query-keys';
import { readScrollPosition, saveScrollPosition } from '@/lib/scroll-positions';
import { getCurrentRedirectPath } from '@/lib/session-storage';
import { COMPETITION_STAGE_LABEL, type CompetitionStage } from '@/lib/v1-status-labels';
import type { V1TournamentListItem } from '@/types/api';
import { CompetitionMatchDayAll, CompetitionMatchDayBox } from './competition-match-day';
import { competitionStageOf, TournamentCard } from './tournament-card';
import styles from './tournament-list.module.css';

const TOURNAMENT_LIST_ERROR_FALLBACK = '대회 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';

function getTournamentListErrorMessage(err: unknown): string {
  const message = extractErrorMessage(err, TOURNAMENT_LIST_ERROR_FALLBACK);
  const maybeApiError = err as { code?: unknown; statusCode?: unknown } | null;

  if (maybeApiError?.code === 'UNAUTHENTICATED' || maybeApiError?.statusCode === 401) {
    return '세션 정보를 확인하는 중 문제가 생겼어요. 로그인 상태를 새로고침한 뒤 목록을 다시 불러와 주세요.';
  }

  return message;
}

/* ── Main content (client component for data fetching) ── */

function tournamentPagePath(params: URLSearchParams, page: number): string {
  const next = new URLSearchParams(params);
  if (page > 1) next.set('page', String(page));
  else next.delete('page');
  const query = next.toString();
  return `/tournaments${query ? `?${query}` : ''}`;
}

type TournamentListFilters = CompetitionDiscoveryFilters & { limit: number; withTotal: 'true'; completedPreview?: 'true'; preferRegionId?: string };

/**
 * 대회 목록의 페이지 이동은 화면 폭에 따라 **다른 방식**을 쓴다.
 *
 * - 데스크톱: 페이지 번호. 예전에는 여기서도 "더 보기"만 눌러야 했는데, 한 묶음씩 계속
 *   눌러 내려가는 것 말고는 목록 뒤쪽으로 갈 방법이 없었다(오너 지적: "더보기눌러서
 *   다음다음 넘어가는게 그게 좀 어려운것같고"). 마우스가 있고 하단 바가 항상 보이는
 *   화면에서는 번호가 위치 감각까지 준다(한 페이지 TOURNAMENT_LIST_PAGE_SIZE=24개라 2페이지는
 *   "전체 N건 중 25–48").
 * - 모바일: 무한 스크롤. 좁은 화면에서 44px 버튼 열 개를 나열하면 카드보다 페이지 바가
 *   더 눈에 띄고, 엄지로 정확히 누르기도 어렵다. 대신 목록 끝이 보이면 알아서 다음
 *   페이지를 붙인다.
 *
 * 서버는 한 엔드포인트로 둘 다 받는다(`page` ↔ `cursor`, `paginationArgs`).
 *
 * Suspense 경계가 없다 — page.tsx 가 요청 시점 렌더라 useSearchParams 가 suspend 하지 않는다.
 * 정적 프리렌더로 되돌리면 빌드가 missing-suspense 로 실패한다.
 */
type TournamentListSeeds = { readonly seed?: TournamentListSeed; readonly promoSeed?: TournamentPromoSeed; readonly matchDaySeed?: CompetitionMatchDaySeed };

/** 서버 순서(`tournament-list-query.ts`)와 같은 묶음 순서. null 은 다섯 상태가 아닌 줄. */
const STAGE_ORDER: ReadonlyArray<CompetitionStage | null> = ['recruiting', 'ongoing', 'recruit_closed', 'preparing', 'completed', null];

/** 목록을 펼친 화면. 상세에 다녀와도 돌아갈 자리를 알도록 모듈에 둔다. */
let listBeforeExpand: string | null = null;

/**
 * 「모두 보기」로 펼치면 펼친 곳이 보이게, 목록으로 돌아오면 보던 자리로 맞춘다. 같은 경로 안의 이동이라
 * `ScrollRestoration` 이 다루지 않는다. 목록이 필터마다 다시 마운트되므로 그 위에서 부른다.
 */
function useExpandScroll(expanded: 'matches' | 'completed' | null) {
  const previous = useRef(expanded);
  const opening = useRef(false);
  useEffect(() => {
    if (previous.current === expanded) return;
    const collapsed = expanded === null;
    previous.current = expanded;
    const el = getScrollElement();
    if (!el) return;
    if (opening.current) {
      opening.current = false;
      if (expanded === 'matches') setScrollTop(el, 0);
      else document.getElementById('tournament-list')?.scrollIntoView?.({ block: 'start' });
      return;
    }
    if (!collapsed || listBeforeExpand !== getCurrentRedirectPath()) return;
    listBeforeExpand = null;
    const saved = readScrollPosition(getCurrentRedirectPath());
    if (saved !== null) return restoreWhenTallEnough(el, saved);
  }, [expanded]);
  return () => {
    const el = getScrollElement();
    listBeforeExpand = getCurrentRedirectPath();
    if (el) saveScrollPosition(listBeforeExpand, getScrollTop(el));
    opening.current = true;
  };
}

export function TournamentsListPageClient({ seed, promoSeed, matchDaySeed }: TournamentListSeeds) {
  const params = useSearchParams();
  const filters = readCompetitionDiscovery(new URLSearchParams(params.toString()), parseCompetitionKind(params.get('kind'), 'all'));
  // 필터마다 다시 마운트돼도 카드 가림은 목록을 열 때 한 번이다.
  const cardsShown = useRef(false);
  // 날짜를 고를 때마다 달력이 닫히거나 초점이 풀리지 않게 함께 둔다.
  const [calendarOpen, setCalendarOpen] = useState(false);
  const datePicked = useRef(false);
  const onExpand = useExpandScroll(params.get('view') === 'matches' ? 'matches' : filters.stage === 'completed' ? 'completed' : null);
  const isDesktop = useMediaQuery(DESKTOP_LIST_MEDIA_QUERY);
  const search = useCompetitionSearch(filters);
  return (
    <div className="tm-tournament-list">
      <h1 className="sr-only">{tournamentListTitle(filters.kind)}</h1>
      <CompetitionKindSegment active={filters.kind} filters={{ ...filters, query: search.query }} />
      <TournamentsListTop filters={filters} matchesOpen={params.get('view') === 'matches'} onExpand={onExpand} promoSeed={promoSeed} matchDaySeed={matchDaySeed} />
      {/* 아래 내용은 필터마다 다시 마운트된다. 검색 칸이 그 안에 있으면 치는 도중 초점이 풀린다. */}
      {params.get('view') === 'matches' ? null : <CompetitionSearchForm search={search} className={styles.search} onSubmitted={isDesktop ? undefined : scrollToList} />}
      <TournamentsListContent key={competitionDiscoveryHref(filters)} calendarOpen={calendarOpen} onCalendarOpen={setCalendarOpen} datePicked={datePicked} search={search} cardsShown={cardsShown} onExpand={onExpand} seed={seed} matchDaySeed={matchDaySeed} />
    </div>
  );
}

/** 배너와 「오늘 경기」. 필터에 반응하지 않아 다시 마운트되는 목록 밖에 둔다. */
function TournamentsListTop({ filters, matchesOpen, onExpand, promoSeed, matchDaySeed }: Pick<TournamentListSeeds, 'promoSeed' | 'matchDaySeed'> & { readonly filters: CompetitionDiscoveryFilters; readonly matchesOpen: boolean; readonly onExpand: () => void }) {
  const activeKind = filters.kind;
  // 배너와 「오늘 경기」는 종류 탭만 따르고 종목·필터에는 반응하지 않는다.
  const matchedPromoSeed = promoSeed?.query === tournamentPromoSeedPath(activeKind) ? promoSeed : undefined;
  const promoTournaments = useV1AllTournaments({ status: 'open', promo: 'list', kind: activeKind },
    { seed: matchedPromoSeed?.items, seedFetchedAt: matchedPromoSeed?.fetchedAt });
  const matchedDaySeed = matchDaySeed?.kind === activeKind ? matchDaySeed : undefined;
  const matchDay = useCompetitionMatchDay(activeKind, matchedDaySeed?.data, matchedDaySeed?.fetchedAt);
  // A failed refetch drops the placeholder; the strip the server already drew stays.
  const promoItems = promoTournaments.data ?? matchedPromoSeed?.items;
  // Usually nothing is promoted, and a skeleton that then vanishes moves the whole page. So after a failed
  // server read the first browser attempt holds nothing open. A retry does: the user asked for this strip,
  // and the query is `pending` with no error again, which would otherwise remove it.
  const holdNothing = matchedPromoSeed !== undefined && matchedPromoSeed.items === undefined
    && promoTournaments.errorUpdateCount === 0;
  const showDayBox = !matchesOpen && (matchDay.data?.matches.length ?? 0) > 0;

  return (
    <div className={`${styles.duo}${showDayBox ? ` ${styles.paired}` : ''}`}>
      {/* 관리자가 목록 홍보를 켠 모집 중 대회를 우선순위 순으로 보인다. */}
      <TournamentPromoCarousel
        items={promoItems ?? []}
        loading={promoItems === undefined && !holdNothing && promoTournaments.isPending}
        error={promoItems === undefined && promoTournaments.isError}
        onRetry={() => void promoTournaments.refetch()}
      />
      {showDayBox ? <CompetitionMatchDayBox day={matchDay.data} allHref={competitionDiscoveryHref(filters, { matches: true })} onOpenAll={whenFollowed(onExpand)} /> : null}
    </div>
  );
}

/** 「모두 보기」를 펼쳤을 때만 조회한다 — 값을 읽지 않는 조회를 목록에 두면 조회 상태가 바뀔 때마다 목록 전체가 다시 그려진다. */
function TournamentsMatchDayAll({ kind, seed, listHref, onBackToList }: { readonly kind: CompetitionKind; readonly seed?: CompetitionMatchDaySeed; readonly listHref: string; readonly onBackToList: (event: ReactMouseEvent<HTMLAnchorElement>) => void }) {
  const matched = seed?.kind === kind ? seed : undefined;
  const matchDay = useCompetitionMatchDay(kind, matched?.data, matched?.fetchedAt);
  return <CompetitionMatchDayAll day={matchDay.data} pending={matchDay.isPending} failed={matchDay.isError} checkedAt={matchDay.dataUpdatedAt}
    onRetry={() => void matchDay.refetch()} listHref={listHref} onBackToList={onBackToList} />;
}

function TournamentsListContent({ calendarOpen, onCalendarOpen, datePicked, search, cardsShown, onExpand, seed, matchDaySeed }: Omit<TournamentListSeeds, 'promoSeed'> & { readonly calendarOpen: boolean; readonly onCalendarOpen: (open: boolean) => void; readonly datePicked: { current: boolean }; readonly search: CompetitionSearch; readonly cardsShown: { current: boolean }; readonly onExpand: () => void }) {
  const isDesktop = useMediaQuery(DESKTOP_LIST_MEDIA_QUERY);

  /* 유형 필터(전체/정규 대회/정규 리그)는 **URL 이 소유한다** — 링크로 공유되고 뒤로가기가
     통해야 하기 때문이다.

     **상태·종목도 URL 로 옮겼다**(2026-09-01 B안). 예전엔 종목만 컴포넌트 state 였는데,
     ① 필터 시트가 이 저장소의 다른 목록과 같은 규약(열림·닫힘도 URL)을 따르고
     ② `/league-matches` 리다이렉트가 **고른 상태를 함께 넘겨야** 해서(사용자 확정) —
     넘길 수 있는 건 URL 뿐이다. state 로 두면 넘겨받을 자리가 없다.
     **기본은 `all`** — 쿼리 없는 `/tournaments` 가 곧 "전체" 다. 그래야 세그먼트의 첫 칸이
     성립하고(사용자가 고른 화면이다), 통합 목록이 기본 화면이 된다.
     `/league-matches` 가 아직 살아 있어 리그를 두 곳에서 볼 수 있는데, 그건 중복일 뿐
     깨지지 않는다 — **리다이렉트 PR 이 정리할 몫**이다. */
  const searchParams = useSearchParams();
  const router = useRouter();
  const listQuery = searchParams.toString();
  const rawPage = searchParams.get('page');
  const parsedPage = rawPage !== null && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const urlPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  // URL 응답 전 연속 페이지 선택은 마지막 선택을 사용한다. 새 URL/Back이 도착하면
  // 그 URL이 다시 권위가 되어 이전 목록의 draft가 복원된 페이지를 덮지 않는다.
  const [pageDraft, setPageDraft] = useState<{ readonly query: string; readonly page: number } | null>(null);
  const page = pageDraft?.query === listQuery ? pageDraft.page : urlPage;
  useEffect(() => { setPageDraft(null); }, [listQuery]);
  const filters = readCompetitionDiscovery(new URLSearchParams(listQuery), parseCompetitionKind(searchParams.get('kind'), 'all'));
  const activeKind: CompetitionKind = filters.kind;
  const rawSportId = filters.sportId ?? null;
  const filterSheetOpen = searchParams.get('filter') === '1';
  const matchesOpen = searchParams.get('view') === 'matches';

  /* D3: 데이터드리븐 종목 필터 — DB seed 기준 유효한 종목만 노출 (하드코딩 제거) */
  const { data: sportsData } = useV1MasterSports({ seed: seed?.sports });
  const filterSports: Array<{ id: string; label: string }> = competitionSports(sportsData ?? [])
    .filter((s) => s.id)
    .map((s) => ({ id: s.id, label: s.name }));

  /* URL 의 종목이 **마스터 목록에 있는 값일 때만** 서버로 넘긴다 — `?sportId=abc` 하나로
     목록이 통째로 400 이 된다(실측). 목록이 아직 안 왔으면 **판단을 보류**한다:
     로딩 중에 걸러 버리면 공유받은 정상 링크마다 필터가 깜빡인다(`resolveSportIdParam`). */
  const querySportId = resolveSportIdParam({
    raw: rawSportId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawSportId) ? rawSportId : null,
    sports: filterSports,
    sportsLoaded: sportsData !== undefined,
  });

  // 활동 지역 우선 — 각 상태 묶음 안에서 내 지역 대회·리그가 먼저다(걸러 내지 않고 묶음 순서·묶음 안 순서는 그대로).
  // 필터의 지역(시·도)과는 별개로, 고른 지역 안에서도 내 지역이 먼저다. 기준이 바뀌면(로그인·프로필이 도착하면) 새 기준의 1페이지부터 다시 쌓는다 — 커서는 그 순서의 토큰이다.
  const regionPreference = useListRegionPreference({
    listId: 'tournaments',
    viewKey: competitionDiscoveryHref(filters),
    shownBefore: cardsShown,
    applicable: true,
    noun: activeKind === 'league' ? '리그' : activeKind === 'tournament' ? '대회' : '대회·리그',
  });
  // 모바일은 커서 페이지를 누적한다 — 필터 되감기·상세 복귀 복원은 useCursorPagination(매치·팀매치와 같은 훅).
  const mobileFilters: TournamentListFilters = {
    ...filters, limit: TOURNAMENT_LIST_PAGE_SIZE, sportId: querySportId, withTotal: 'true', ...completedPreviewParam(filters),
    ...(regionPreference.preferRegionId ? { preferRegionId: regionPreference.preferRegionId } : {}),
  };
  const { cursor, accumulated: allItems, setPagination, snapshotKey } = useCursorPagination<V1TournamentListItem>(
    v1Keys.tournaments(),
    JSON.stringify(mobileFilters),
    (savedCursor) => v1Keys.tournaments((savedCursor ? { ...mobileFilters, cursor: savedCursor } : mobileFilters) as Record<string, unknown>),
  );

  const seedQuery = competitionDiscoverySeedPath({ ...filters, sportId: querySportId }, competitionSports(sportsData ?? seed?.sports ?? []));
  // Accept a server seed only while the effective query and pagination still match its request.
  const seedMatches = seed !== undefined
    && seed.query === seedQuery
    && page === 1
    && cursor === undefined;
  // 로딩 판정은 isPending(데이터 없음)이다 — isLoading 은 서버·하이드레이션 첫 렌더(persist 복원 중,
  // fetchStatus 'idle')에 false 라 아직 안 받은 목록을 "대회가 없어요"로 그린다.
  const { data, isPending, isError, error, isFetching, isPlaceholderData, isSuccess, dataUpdatedAt, refetch } = useCompetitionDiscovery(
    {
      ...mobileFilters,
      ...(isDesktop ? { page } : { cursor }),
    },
    // 카드를 보여 준 뒤의 화면에서 지역 순서를 받을 때는 기본 순서 seed 를 먼저 보여 주지 않는다.
    seedMatches && !(regionPreference.hold.revealed && regionPreference.preferRegionId) ? seed.page : undefined,
    // The seed is the cursor request; a numbered page answers with page counts the seed does not have.
    seedMatches && !isDesktop && !regionPreference.preferRegionId ? seed.fetchedAt : undefined,
    regionPreference.hold.defaultOrder,
  );
  const regionHold = useListRegionHold(regionPreference.hold, isPending || isPlaceholderData, Boolean(data));
  const pageItems = data?.items ?? [];
  // 데스크톱은 페이지를 **교체**하고, 모바일은 **누적**한다.
  const displayItems: V1TournamentListItem[] =
    isDesktop || !cursor
      ? pageItems
      : [...allItems, ...pageItems.filter((item) => !allItems.some((prev) => prev.id === item.id))];

  // 데스크톱은 페이지 번호가 URL 에 있어 복원할 누적분이 없다.
  useCursorPaginationSnapshot(
    snapshotKey,
    { cursor, accumulated: allItems },
    { isSuccess, isPlaceholderData, isFetching, dataUpdatedAt },
    !isDesktop,
  );

  const hasNext = data?.pageInfo?.hasNext ?? false;
  const totalPages = data?.pageInfo?.totalPages ?? 0;
  const total = data?.pageInfo?.total ?? 0;
  const { stageCounts } = data ?? {};
  // 목록에 다 싣지 않은 종료까지 센다.
  const allCount = stageCounts ? Object.values(stageCounts).reduce((sum, count) => sum + count, 0) : data?.pageInfo?.total;
  const lastPage = Math.max(1, totalPages);
  // 직전 응답의 범위로 새 요청을 보정하지 않는다. 성공한 현재 응답이 범위를 알려 준 뒤에만
  // 저장 URL을 보정한다. 결과가 0개인 경우에도 조회 가능한 첫 페이지를 사용한다.
  const needsPageNormalization = isDesktop && !isPending && !isError && !isPlaceholderData
    && data?.pageInfo?.totalPages !== undefined && Number.isSafeInteger(totalPages) && totalPages >= 0
    && page > lastPage;
  useEffect(() => {
    if (!needsPageNormalization) return;
    setPageDraft({ query: listQuery, page: lastPage });
    router.replace(tournamentPagePath(new URLSearchParams(listQuery), lastPage), { scroll: false });
  }, [needsPageNormalization, lastPage, listQuery, router]);
  // 범위 밖의 빈 응답을 placeholder로 받는 보정 요청은 기존 스켈레톤을 유지한다.
  const emptyPreviousPage = isDesktop && isPlaceholderData && displayItems.length === 0
    && data?.pageInfo?.page !== page;

  // 직전 페이지를 세워 둔 채 고른 페이지를 받는 동안만 흐리게 하고 번호를 잠근다 — 목록은 30초마다 다시 받으므로
  // isFetching 에 걸면 가만히 있어도 화면이 깜빡이고 누르던 번호의 초점이 풀린다.
  const replacingPage = isDesktop && isPlaceholderData && page !== (data?.pageInfo?.page ?? 1);

  // 다음 페이지 요청만 "불러오는 중"이다 — 배경 재검증(isFetching)은 버튼·자동 로딩과 무관하다.
  // 서버 seed 도 placeholder 라 첫 페이지 검증이 끝날 때까지 잠근다(seed 의 낡은 커서를 따라가지 않게).
  const cardsHeld = regionHold.state === 'on';
  const loadMorePending = !isDesktop && (isPlaceholderData || cardsHeld);
  // 사용자가 요청하기 전(seed 검증 중)에는 잠그기만 하고 문구는 그대로 둔다.
  const loadMoreRequested = loadMorePending && Boolean(cursor);
  const handleLoadMore = () => {
    if (!data?.pageInfo?.nextCursor || loadMorePending) return;
    setPagination({ accumulated: displayItems, cursor: data.pageInfo.nextCursor });
  };

  // 목록 끝 감시자 — 화면에 들어오면 다음 페이지를 이어 붙인다(모바일 전용).
  const sentinelRef = useInfiniteScroll({
    enabled: !isDesktop && hasNext && !loadMorePending,
    onReachEnd: handleLoadMore,
  });

  const handlePageChange = (next: number) => {
    if (cardsHeld || next < 1 || (totalPages > 0 && next > totalPages)) return;
    if (next !== page) trackControl('page', { position: next });
    setPageDraft({ query: listQuery, page: next });
    router.replace(tournamentPagePath(new URLSearchParams(listQuery), next), { scroll: false });
    // 페이지를 갈아끼우면 목록 머리로 올려준다 — 안 그러면 새 페이지의 중간부터 보인다.
    scrollToList();
  };

  const currentFilters = { ...filters, sportId: querySportId };
  const listHref = competitionDiscoveryHref(currentFilters);
  // 상태 탭이 아니라 「종료 모두 보기」로 온 화면도 같은 주소다 — 상태를 뺀 목록으로 돌아간다.
  const allStagesHref = competitionDiscoveryHref({ ...currentFilters, stage: undefined });
  const backToList = useAppBackClick(listHref);
  const backToAllStages = useAppBackClick(allStagesHref);
  const groups = STAGE_ORDER.flatMap((stage) => {
    const items = displayItems.filter((item) => competitionStageOf(item) === stage);
    return items.length > 0 ? [{ stage, items }] : [];
  });

  return (
    <>
      {searchParams.get('notice') === 'type-filters-cleared' && <p role="status" className={`tm-text-caption ${styles.notice}`}>유형을 바꿔 대회 전용 필터를 해제했어요. 공통 조건은 유지해요.</p>}

      {/* 날짜 줄은 오늘부터라 종료만 볼 때는 두지 않는다. 고른 날의 종료를 펼쳤을 때는 날짜를 풀 수 있게 남긴다. */}
      {matchesOpen || (filters.stage === 'completed' && !filters.dateFrom) ? null : (
        <CompetitionDatePicker filters={currentFilters} calendarOpen={calendarOpen} onCalendarOpen={onCalendarOpen} picked={datePicked}
          onPick={(day) => search.apply({ dateFrom: day, dateTo: day })} />
      )}

      {matchesOpen ? (
        <TournamentsMatchDayAll kind={activeKind} seed={matchDaySeed} listHref={listHref} onBackToList={backToList} />
      ) : (
      <section id="tournament-list" aria-label="대회 목록" className={styles.body}>
        <CompetitionDiscoveryControls filters={currentFilters} sports={filterSports}
          sheetOpen={filterSheetOpen} page={page}
          search={search}
          total={isError ? undefined : allCount} pending={isPending} />
        <ListRegionNotice notice={regionPreference.notice} />

        {isPending || needsPageNormalization || emptyPreviousPage ? (
          <TournamentSkeletonList />
        ) : isError ? (
          <ErrorState
            title="대회 목록을 불러오지 못했어요"
            message={getTournamentListErrorMessage(error)}
            onRetry={() => void refetch()}
            retryLabel="목록 다시 불러오기"
          />
        ) : displayItems.length === 0 ? (
          <EmptyState
            illustration={{ name: 'journey-done' }}
            title={`조건에 맞는 ${activeKind === 'league' ? '리그가' : activeKind === 'tournament' ? '대회가' : '대회·리그가'} 없어요`}
            sub="날짜나 필터를 바꾸거나 모두 지우고 다시 찾아보세요."
            cta="조건 모두 지우기"
            ctaHref={competitionDiscoveryHref({ kind: activeKind })}
            ctaTracking={gaClick('filter_reset')}
          />
        ) : (
          <>
            <ListRegionHold hold={regionHold} skeleton={<TournamentSkeletonGrid count={displayItems.length} />}>
              <div className={styles.groups} aria-busy={replacingPage || undefined}>
                {groups.map(({ stage, items }) => {
                  const label = stage ? COMPETITION_STAGE_LABEL[stage] : null;
                  const count = (stage && stageCounts?.[stage]) ?? items.length;
                  const fold = filters.stage === 'completed';
                  return (
                    <section key={stage ?? 'other'} className={items.length === 1 ? styles.single : undefined} aria-label={label ?? '그 밖의 대회'}>
                      {label ? (
                        <div className={`${styles.groupHead}${fold ? ` ${styles.fold}` : ''}`}>
                          <h2>{label} <span className="tab-num">{count}</span></h2>
                          {fold ? (
                            <Link className={styles.more} href={allStagesHref} replace scroll={false} onClick={backToAllStages}>전체 목록 보기</Link>
                          ) : stage === 'completed' && !filters.stage && count > items.length ? (
                            <Link className={styles.more} href={competitionDiscoveryHref({ ...currentFilters, stage: 'completed' })} scroll={false}
                              onClick={whenFollowed(onExpand)} {...gaClick('list_expand', { option: 'completed' })}>종료 모두 보기</Link>
                          ) : null}
                        </div>
                      ) : null}
                      <div role="list" aria-label={`${label ?? '그 밖의'} 대회 목록`} className={styles.rows}>
                        {items.map((item) => <TournamentCard key={item.id} item={item} position={displayItems.indexOf(item) + 1} />)}
                      </div>
                    </section>
                  );
                })}
              </div>
            </ListRegionHold>

            {isDesktop ? (
              totalPages > 1 ? (
                <div style={{ marginTop: 16 }}>
                  <PaginationBar
                    page={data?.pageInfo?.page ?? page}
                    totalPages={totalPages}
                    total={total}
                    limit={TOURNAMENT_LIST_PAGE_SIZE}
                    onPageChange={handlePageChange}
                    loading={replacingPage || cardsHeld}
                    label="대회 목록 페이지"
                  />
                </div>
              ) : null
            ) : (
              <>
                {/* 감시자는 목록 끝에 두고 높이를 주지 않는다 — 카드 사이 간격이 벌어지면
                    안 된다. rootMargin 이 화면 밖 400px 까지 앞당겨 잡는다. */}
                <div ref={sentinelRef} aria-hidden="true" />
                {hasNext ? (
                  // 자동 로딩이 기본이지만 버튼도 남긴다 — IntersectionObserver 가 없는
                  // 환경, 그리고 스크롤 대신 직접 누르고 싶은 사용자를 위한 길이다.
                  // 로딩 중에는 같은 자리에서 상태만 바꿔 목록이 밀리지 않게 한다.
                  <button
                    className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block tm-load-more"
                    type="button"
                    disabled={loadMorePending}
                    onClick={handleLoadMore}
                    {...gaClick('load_more')}
                  >
                    {loadMoreRequested ? '불러오는 중…' : '더 보기'}
                  </button>
                ) : null}
                <p aria-live="polite" className="sr-only">
                  {loadMoreRequested
                    ? '대회를 더 불러오는 중이에요.'
                    : `대회 ${displayItems.length}개를 보고 있어요.${hasNext ? '' : ' 마지막 목록이에요.'}`}
                </p>
              </>
            )}
          </>
        )}
      </section>
      )}

      <Link className={`${styles.ask} tm-pressable`} href="/contact#hosting">
        <TrophyIcon size={24} aria-hidden="true" />
        <span><strong>대회 협찬 문의</strong><small>상품이나 상금으로 팀밋 대회를 지원해 보세요</small></span>
        <ChevronRightIcon size={18} aria-hidden="true" />
      </Link>
    </>
  );
}

function scrollToList() {
  // `window.scrollTo` 가 아니라 `scrollIntoView` 인 이유: 이 앱의 스크롤 컨테이너는
  // window 가 아니라 `.tm-scroll-area` 라 window 스크롤은 아무 일도 하지 않는다.
  // 함수 존재를 확인하는 건 구현이 없는 렌더러(jsdom 등)에서 예외로 터지지 않게 하려는
  // 것이다 — 스크롤 위치는 목록을 못 넘기게 만들 만큼 중요한 일이 아니다.
  const anchor = document.getElementById('tournament-list');
  if (anchor !== null && typeof anchor.scrollIntoView === 'function') {
    anchor.scrollIntoView({ block: 'start' });
  }
}

/** 새 탭으로 여는 클릭은 이 화면을 펼치지 않는다. */
const whenFollowed = (follow: () => void) => (event: ReactMouseEvent) => {
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) follow();
};

/* ── Skeleton list ── */

function TournamentSkeletonList() {
  return (
    <div aria-busy="true" aria-label="대회 목록 불러오는 중" style={{ marginTop: 4 }}>
      <TournamentSkeletonGrid count={6} />
    </div>
  );
}

/** 실제 목록과 같은 열. 가림막으로 쓸 때는 카드 자리가 높이를 잘라 준다. */
function TournamentSkeletonGrid({ count }: { count: number }) {
  return (
    <div className={styles.rows}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={styles.row} aria-hidden="true">
          <span className={`tm-skeleton ${styles.photo}`} />
          <span className={styles.skeletonLines}>
            {[0, 1, 2, 3].map((line) => <span key={line} className="tm-skeleton" />)}
          </span>
        </div>
      ))}
    </div>
  );
}
