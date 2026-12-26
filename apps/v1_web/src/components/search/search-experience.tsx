'use client';

import { Search, X, ChevronLeft } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useV1LeagueMatches, useV1Matches, useV1RecentSearches, useV1RecordSearch, useV1TeamMatches, useV1Teams, useV1Tournaments } from '@/hooks/use-v1-api';
import type { V1Match, V1Team, V1TeamMatch, V1TournamentListItem } from '@/types/api';
import type { V1PublicLeagueListItem } from '@/types/league-match';
import { formatTournamentDateRangeShort, formatTournamentDateTimeShort as formatDateTime } from '@/lib/date-utils';
import { trackEvent } from '@/lib/analytics';
import { gaClick } from '@/lib/click-analytics';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { AUTH_NOTICE_STAGE } from '@/components/auth/auth-page';
import { josa } from '@/lib/korean';
import { teamRecruitmentLabel } from '@/lib/v1-status-labels';
import { getCompetitionCardStatus } from '@/lib/v1-tournament-status';
import { resolveTournamentRegistrationBlock } from '@/lib/tournament-registration-availability';

type SearchState = 'results' | 'new' | 'empty' | 'error' | 'stale';

type SearchSection = 'tournament' | 'match' | 'team_match' | 'team' | 'league';
type SearchSource = 'typed' | 'recent' | 'url';

type SearchResultItem = { section: SearchSection; title: string; meta: string; href: string; badge?: { label: string; badgeClass: string } };
// loading/error 는 그 종류의 요청만 아직 오는 중이거나 실패한 상태 — 다른 종류의 결과는 그대로 보여 준다.
type SearchGroupStatus = 'loading' | 'error' | 'ready';
type SearchGroup = { section: SearchSection; items: SearchResultItem[]; hasMore: boolean; status: SearchGroupStatus; fetching: boolean; retry: () => void };
type SearchGroupQuery<T> = {
  data?: { items?: T[]; pageInfo?: { hasNext?: boolean } | null };
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  /** The matches/team-matches hooks keep the previous query's data as placeholder while a new query loads. */
  isPlaceholderData?: boolean;
  refetch: () => unknown;
};

// 소제목 순서: 이름을 들고 찾아오는 대회를 맨 위에 두고, 그다음 지금 바로 참여할 수 있는 정도 —
// 시간이 정해진 경기(개인 매치 → 팀매치), 가입할 팀, 시즌 단위로 오래 가는 정규 리그 순이다.
// 결과 칸의 그룹 순서(`groups`)와 같아야 한다.
const GROUP_LABEL: Record<SearchSection, string> = { tournament: '대회', match: '매치', team_match: '팀매치', team: '팀', league: '정규 리그' };
const SECTION_ORDER: readonly SearchSection[] = ['tournament', 'match', 'team_match', 'team', 'league'];
// 처음 화면의 안내는 소제목과 같은 이름·순서에서 만든다 — 종류가 늘거나 이름이 바뀌어도 한 곳만 고친다.
const SEARCH_SCOPE_SUB = `${josa(SECTION_ORDER.map((section) => GROUP_LABEL[section]).join('·'), ['을', '를'])} 한 번에 찾아요.`;
const VISIBLE_PER_GROUP = 3;
type ExpandedGroups = { sections: SearchSection[]; focusHref: string | null };
const COLLAPSED: ExpandedGroups = { sections: [], focusHref: null };
// 종류마다 이만큼만 받는다 — 더 있으면 소제목 개수에 「이상」을 붙인다.
// 리그는 목록이 짧고 이름으로만 찾을 수 있어 예전 화면이 훑던 30개 이상을 받는다.
const FETCH_LIMIT_PER_GROUP = 5;
const LEAGUE_FETCH_LIMIT = 30;

// How the user started the search that is about to be reported. Submitting from /search/new replaces the
// route with /search?q=…, which remounts this component, so the value cannot live in a ref. Only user
// actions set it; a search that starts from the URL (deep link, reload, back) finds nothing pending.
// It expires so a search the user left before it reported cannot label a later deep link to the same query.
const PENDING_SEARCH_TTL_MS = 30_000;
let pendingSearch: { query: string; source: Exclude<SearchSource, 'url'>; at: number } | null = null;

type SearchExperienceProps = {
  state?: SearchState;
};

export function SearchExperience({ state = 'results' }: SearchExperienceProps) {
  // 주소를 읽지 않는 화면은 useSearchParams 를 부르지 않아야 서버가 그린 HTML 에 본문이 남는다.
  if (state === 'new') return <SearchScreen state={state} initialQuery="" />;
  return <UrlSearchScreen state={state} />;
}

function UrlSearchScreen({ state }: { state: SearchState }) {
  const searchParams = useSearchParams();
  return <SearchScreen state={state} initialQuery={searchParams.get('q') ?? ''} />;
}

function SearchScreen({ state, initialQuery }: { state: SearchState; initialQuery: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [expanded, setExpanded] = useState<ExpandedGroups>(COLLAPSED);
  // 화면 안 제출은 상태가 먼저 바뀌어 뒤따르는 주소와 같다. 다르면 바깥에서 바뀐 것이라 주소를 따른다.
  // 연달아 제출해도 대체된 이동은 라우터가 버려서 앞 검색어 주소가 뒤늦게 오지 않는다.
  const [urlQuery, setUrlQuery] = useState(initialQuery);
  if (urlQuery !== initialQuery) {
    setUrlQuery(initialQuery);
    if (initialQuery !== submittedQuery) {
      setQuery(initialQuery);
      setSubmittedQuery(initialQuery);
      setExpanded(COLLAPSED);
    }
  }
  const shouldSearch = state === 'results' && submittedQuery.trim().length > 0;
  const filters = useMemo(() => ({ query: submittedQuery.trim(), limit: FETCH_LIMIT_PER_GROUP, sort: 'recommended' }), [submittedQuery]);
  // 팀·리그 목록 API 는 recommended 정렬을 모른다(팀은 최근 등록순, 리그는 진행 중 → 시작 전 → 종료 순).
  const teamFilters = useMemo(() => ({ query: submittedQuery.trim(), limit: FETCH_LIMIT_PER_GROUP }), [submittedQuery]);
  const leagueFilters = useMemo(() => ({ query: submittedQuery.trim(), limit: LEAGUE_FETCH_LIMIT }), [submittedQuery]);
  // 대회 목록 API 는 리그를 `kind` 로 가르므로 정규 대회만 받는다 — 리그는 위의 리그 목록이 따로 맡는다.
  const tournamentFilters = useMemo(() => ({ query: submittedQuery.trim(), kind: 'tournament' as const, limit: FETCH_LIMIT_PER_GROUP }), [submittedQuery]);
  const recentSearches = useV1RecentSearches();
  const recordSearch = useV1RecordSearch();
  const tournamentsQuery = useV1Tournaments(tournamentFilters, { enabled: shouldSearch });
  const matchesQuery = useV1Matches(filters, { enabled: shouldSearch });
  const teamMatchesQuery = useV1TeamMatches(filters, { enabled: shouldSearch });
  const teamsQuery = useV1Teams(teamFilters, { enabled: shouldSearch });
  const leagueMatchesQuery = useV1LeagueMatches(leagueFilters, { enabled: shouldSearch });
  const groups: SearchGroup[] = shouldSearch
    ? [
        toGroup('tournament', tournamentsQuery, toTournamentResult),
        toGroup('match', matchesQuery, toMatchResult),
        toGroup('team_match', teamMatchesQuery, toTeamMatchResult),
        toGroup('team', teamsQuery, toTeamResult),
        toGroup('league', leagueMatchesQuery, toLeagueResult),
      ]
    : [];
  const totalResultCount = groups.reduce((sum, group) => sum + group.items.length, 0);
  // 결과 칸에 그릴 종류: 결과가 온 것 + 아직 오는 중이거나 실패한 것(결과 없이 끝난 종류는 그리지 않는다).
  const shownGroups = groups.filter((group) => group.status !== 'ready' || group.items.length > 0);
  // 새 검색을 시작하는 모든 길(제출·최근 검색어·지우기)이 펼침을 접는다 — 나중에 같은 검색어로 돌아와도 3개씩 접힌 채여야 한다.
  // 「더 보기」 버튼은 눌리면 사라지므로 포커스는 새로 나타난 첫 결과로 옮긴다.
  const { sections: expandedSections, focusHref } = expanded;
  const headingIdPrefix = useId();
  let nextPosition = 1;
  const groupViews = shownGroups.map((group) => {
    const visibleItems = expandedSections.includes(group.section) ? group.items : group.items.slice(0, VISIBLE_PER_GROUP);
    const view = { group, visibleItems, hiddenCount: group.items.length - visibleItems.length, firstPosition: nextPosition };
    nextPosition += visibleItems.length;
    return view;
  });
  // 화면 전체를 오류·로딩으로 바꾸는 것은 모든 종류가 실패했거나 모두 오는 중일 때뿐이다.
  const allFailed = shouldSearch && groups.every((group) => group.status === 'error');
  const allLoading = shouldSearch && groups.every((group) => group.status === 'loading');
  const allSettled = shouldSearch && groups.every((group) => group.status === 'ready');
  // 검색 기록(analytics)은 모든 종류가 끝나 결과 수가 확정된 뒤에만 남긴다.
  const loading = groups.some((group) => group.status === 'loading');
  const errored = shouldSearch && (tournamentsQuery.isError || matchesQuery.isError || teamMatchesQuery.isError || teamsQuery.isError || leagueMatchesQuery.isError);

  const viewState = useMemo<SearchState>(() => {
    if (state !== 'results') {
      return state;
    }
    if (allFailed) return 'error';
    if (allLoading) return 'stale';
    return submittedQuery.trim() ? 'results' : 'new';
  }, [allFailed, allLoading, state, submittedQuery]);

  // 통합 검색이 실제로 완료된 시점에만 1회 기록한다 — 같은 검색어로
  // 로딩 상태가 재렌더링되는 동안 중복 발화되지 않도록 마지막으로 기록한 검색어를 ref로 추적.
  const trackedSearchRef = useRef<string | null>(null);
  // 결과가 있었던 종류만 결과 칸의 순서대로 콤마로 잇는다(전부 0건이면 빈 문자열 — "빈 검색" 세그먼트).
  // 값 목록은 docs/superpowers/specs/2026-07-18-logging-ga-analytics-design.md 의 domain 과 같아야 한다.
  const respondingDomains = groups.filter((group) => group.items.length > 0).map((group) => group.section).join(',');
  useEffect(() => {
    const trimmedQuery = submittedQuery.trim();
    // 검색어를 비운 뒤 같은 말로 돌아오면 새 검색으로 센다.
    if (!trimmedQuery) trackedSearchRef.current = null;
    if (!shouldSearch || loading || errored || trackedSearchRef.current === trimmedQuery) return;
    trackedSearchRef.current = trimmedQuery;
    const source: SearchSource = pendingSearch?.query === trimmedQuery && Date.now() - pendingSearch.at < PENDING_SEARCH_TTL_MS
      ? pendingSearch.source
      : 'url';
    pendingSearch = null;
    // 이 이벤트에는 검색어 원문 대신 길이만 싣는다. 원문은 GA 향상된 측정의 사이트 검색이
    // /search?q= 에서 view_search_results 의 search_term 으로 따로 받는다(2026-12-20 결정: 인기 검색어는 그 보고서로 본다).
    trackEvent('search', {
      queryLength: trimmedQuery.length,
      resultCount: totalResultCount,
      domain: respondingDomains,
      search_source: source,
    });
  }, [errored, loading, respondingDomains, shouldSearch, submittedQuery, totalResultCount]);

  function goBack() {
    if (window.history.length > 1) {
      router.back();
      return;
    }
    router.push('/home');
  }

  // Re-running the query already reported fires no new search event, so nothing may stay pending for it.
  function markPendingSearch(nextQuery: string, source: Exclude<SearchSource, 'url'>) {
    pendingSearch = trackedSearchRef.current === nextQuery ? null : { query: nextQuery, source, at: Date.now() };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExpanded(COLLAPSED);
    const nextQuery = query.trim();
    setSubmittedQuery(nextQuery);
    if (!nextQuery) {
      router.replace('/search/new');
      return;
    }
    markPendingSearch(nextQuery, 'typed');
    router.replace(`/search?q=${encodeURIComponent(nextQuery)}`);
    recordSearch.mutate({ query: nextQuery });
  }

  function clear() {
    setExpanded(COLLAPSED);
    setQuery('');
    setSubmittedQuery('');
    router.replace('/search/new');
  }

  function useChip(value: string) {
    setExpanded(COLLAPSED);
    setQuery(value);
    setSubmittedQuery(value);
    markPendingSearch(value.trim(), 'recent');
    router.replace(`/search?q=${encodeURIComponent(value)}`);
    recordSearch.mutate({ query: value, filters: { source: 'recent' } });
  }

  function expand(group: SearchGroup) {
    setExpanded({ sections: [...expandedSections, group.section], focusHref: group.items[VISIBLE_PER_GROUP]?.href ?? null });
  }

  function retry() {
    for (const group of groups) group.retry();
  }

  // 결과는 API 에서 온 것만 그린다. 예전엔 /search/new 가 코드에 박힌 카드 3장(죽은 /…/sample
  // 링크)을 그렸다(2026-09-04 감사 결함) — 가짜 데이터는 어떤 상태에서도 렌더하지 않는다.
  const hasEmptyApiResults = allSettled && totalResultCount === 0;
  const effectiveViewState = viewState === 'results' && hasEmptyApiResults ? 'empty' : viewState;

  return (
    <div className="tm-search-frame tm-content-enter" style={{ width: 'min(100%, var(--v1-app-chrome-frame-width))', height: '100%', minHeight: 0, margin: '0 auto', background: 'var(--bg)', fontFamily: 'var(--font)', display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
      {/* 이 화면엔 헤딩이 하나도 없어 스크린리더의 헤딩 이동으로 잡히지 않았다(2026-09-07 실측).
          검색은 입력창이 곧 주인공이라 보이는 제목을 넣으면 입력이 아래로 밀린다 —
          /tournaments 와 같이 sr-only 로 준다(세로 비용 0). */}
      <h1 className="sr-only">검색</h1>
      <form className="tm-search-form-bar" onSubmit={submit} style={{ minHeight: 'var(--v1-shell-topbar-height)', padding: '8px 12px 8px 8px', borderBottom: '1px solid var(--grey100)', display: 'flex', alignItems: 'center', gap: 1, background: 'var(--bg)', flexShrink: 0 }}>
        <button type="button" aria-label="뒤로가기" onClick={goBack} className="tm-search-back-btn tm-hide-desktop tm-tap-44" style={{ width: 30, minWidth: 30, height: 40, border: 0, background: 'transparent', borderRadius: 'var(--radius-control)', display: 'grid', placeItems: 'center', color: 'var(--text-strong)', padding: 0 }}>
          <ChevronLeft size={20} />
        </button>
        <div className="tm-search-input-wrap" style={{ flex: 1, minHeight: 44, borderRadius: 'var(--radius-field)', background: 'var(--grey100)', border: viewState === 'error' ? '1px solid var(--red500)' : query ? '1px solid var(--blue500)' : '1px solid transparent', display: 'flex', alignItems: 'center', gap: 4, padding: '0 8px 0 16px', minWidth: 0 }}>
          <input
            aria-label="검색어"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="검색어를 입력해 주세요"
            style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', color: 'var(--text-strong)' }}
            className="tm-text-body tm-field-text"
            autoFocus
          />
          {query ? (
            <button type="button" aria-label="검색어 지우기" onClick={clear} className="tm-tap-44" style={{ width: 30, minWidth: 30, height: 30, border: 0, background: 'transparent', display: 'grid', placeItems: 'center', padding: 0 }}>
              <span style={{ width: 20, height: 20, borderRadius: 'var(--radius-pill)', background: 'var(--grey400)', color: 'var(--static-white)', display: 'grid', placeItems: 'center' }}>
                <X size={13} />
              </span>
            </button>
          ) : null}
          <button type="submit" aria-label="검색" className="tm-tap-44" style={{ width: 34, minWidth: 34, height: 34, border: 0, background: 'transparent', borderRadius: 11, display: 'grid', placeItems: 'center', color: viewState === 'error' ? 'var(--red500)' : 'var(--blue500)', padding: 0 }}>
            <Search size={19} />
          </button>
        </div>
      </form>

      <div className="tm-search-body" style={{ flex: 1, overflow: 'auto', padding: '20px var(--v1-shell-page-x) calc(24px + var(--v1-shell-safe-bottom))' }}>
        <div className="tm-search-panel">
          <div className="tm-search-panel-col">
            <div className="tm-text-label">최근 검색</div>
            <div className="tm-search-recent-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              {/* 최근 검색어 칩엔 "선택된" 상태가 없다 — 눌러서 그 검색어로 재검색할 뿐,
                  다른 칩과 구분되는 활성 상태를 유지하지 않는다. index===0 이라는 이유만으로
                  tm-chip-active(앱 전역에서 "선택된 필터"를 뜻하는 클래스)를 주면 실제로는
                  아무것도 선택되지 않았는데 첫 칩만 선택된 것처럼 보인다. */}
              {(recentSearches.data?.items ?? []).map((item) => (
                <button key={item.id} type="button" onClick={() => useChip(item.query)} className="tm-chip">
                  {item.query}
                </button>
              ))}
              {!recentSearches.isLoading && !recentSearches.data?.items.length ? (
                <span className="tm-text-caption" style={{ color: 'var(--text-caption)' }}>최근 검색어가 없어요.</span>
              ) : null}
              {recentSearches.isLoading ? (
                <span className="tm-text-caption" style={{ color: 'var(--text-caption)' }}>최근 검색어를 불러오는 중이에요</span>
              ) : null}
            </div>

          </div>

          <div className="tm-search-results-col">
            <div style={{ height: 1, background: 'var(--grey100)', margin: '20px 0 20px' }} className="tm-hide-desktop" />
            <div className="tm-search-results-header">
              <div className="tm-text-label">검색 결과</div>
              {submittedQuery ? (
                <div className="tm-text-caption" style={{ marginTop: 2 }}>
                  {submittedQuery}
                  {allSettled && totalResultCount > 0 ? ` · 결과 ${totalResultCount}개${groups.some((group) => group.hasMore) ? ' 이상' : ''}` : ''}
                </div>
              ) : null}
            </div>

            {effectiveViewState === 'results' ? (
              <div className="tm-search-groups" style={{ display: 'flex', flexDirection: 'column', gap: 20, marginTop: 12 }}>
                {groupViews.map(({ group, visibleItems, hiddenCount, firstPosition }) => {
                  const headingId = `${headingIdPrefix}-${group.section}`;
                  return (
                    <section key={group.section} aria-labelledby={headingId} aria-busy={group.status === 'loading' || undefined}>
                      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                        <h2 id={headingId} className="tm-text-label" style={{ margin: 0, color: 'var(--text-strong)' }}>{GROUP_LABEL[group.section]}</h2>
                        {group.status === 'ready' ? <span className="tm-text-caption">{group.items.length}개{group.hasMore ? ' 이상' : ''}</span> : null}
                      </div>
                      {group.status === 'loading' ? (
                        <>
                          <div className="tm-skeleton" aria-hidden="true" style={{ height: 56, marginTop: 8, borderRadius: 'var(--radius-control)' }} />
                          <span className="sr-only" role="status">불러오는 중이에요</span>
                        </>
                      ) : null}
                      {group.status === 'error' ? (
                        <div style={{ marginTop: 8 }}>
                          <ErrorState compact title="불러오지 못했어요" message="이 목록만 다시 불러올 수 있어요." onRetry={group.retry} retryLabel="다시 불러오기" retryPending={group.fetching} />
                        </div>
                      ) : null}
                      {visibleItems.length > 0 ? (
                        <div className="tm-search-results-list" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                          {visibleItems.map((item, index) => (
                            <button
                              key={item.href}
                              ref={item.href === focusHref ? focusOnMount : undefined}
                              type="button"
                              onClick={() => router.push(item.href)}
                              className="tm-card tm-card-interactive tm-search-result-card"
                              style={{ width: '100%', minHeight: 56, textAlign: 'left', border: 0, background: 'var(--bg)', padding: '12px 16px' }}
                              {...gaClick('search_result', { position: firstPosition + index, section: item.section })}
                            >
                              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                                <div className="tm-text-card-title" style={{ minWidth: 0 }}>{item.title}</div>
                                {item.badge ? <span className={`tm-badge ${item.badge.badgeClass}`} style={{ flexShrink: 0 }}>{item.badge.label}</span> : null}
                              </div>
                              <div className="tm-text-caption" style={{ marginTop: 4 }}>{item.meta}</div>
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {hiddenCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => expand(group)}
                          className="tm-btn tm-btn-sm tm-btn-ghost tm-btn-block"
                          style={{ justifyContent: 'flex-start', padding: '0 4px', color: 'var(--blue700)' }}
                        >
                          {GROUP_LABEL[group.section]} {hiddenCount}개 더 보기
                        </button>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            ) : null}

            {/* 상태 화면은 전부 공용 EmptyState/ErrorState — 예전의 회색 사각 아이콘 + 한 줄 문구(다음 행동 없음)를
                그래픽 → 타이틀 → 다음 행동 순서로 통일한다. 나침반은 인증 안내와 같은 자산("다른 길이 있다"). */}
            {effectiveViewState === 'new' ? (
              <EmptyState
                illustration={{ name: AUTH_NOTICE_STAGE.illustration }}
                title="무엇을 찾고 있나요?"
                sub={SEARCH_SCOPE_SUB}
              />
            ) : null}

            {effectiveViewState === 'empty' ? (
              <EmptyState
                illustration={{ name: AUTH_NOTICE_STAGE.illustration }}
                title="조건에 맞는 결과가 없어요"
                sub="검색어를 바꾸거나 전체 매치를 둘러보면 다른 경기가 보여요."
                cta="전체 매치 둘러보기"
                onCta={() => router.push('/matches')}
                ctaTracking={gaClick('empty_cta')}
              />
            ) : null}

            {effectiveViewState === 'error' ? (
              <ErrorState title="검색 결과를 불러오지 못했어요" message="검색어와 조건은 그대로 남아 있어요. 다시 불러올 수 있어요." onRetry={retry} retryLabel="다시 불러오기" />
            ) : null}

            {effectiveViewState === 'stale' ? (
              <div className="tm-text-caption tm-search-state-loading" role="status" style={{ marginTop: 24, textAlign: 'center', color: 'var(--text-caption)' }}>
                최신 결과를 불러오는 중이에요
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {effectiveViewState === 'error' ? (
        <div className="tm-native-toast-card tm-search-error-toast" style={{ position: 'absolute', left: 'var(--v1-shell-page-x)', right: 'var(--v1-shell-page-x)', bottom: 'calc(22px + var(--v1-shell-safe-bottom))', minHeight: 48, borderRadius: 'var(--radius-field)', background: 'var(--scrim-dark-94)', color: 'var(--static-white)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 16px', fontSize: 13, fontWeight: 700 }}>
          검색 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.
        </div>
      ) : null}
    </div>
  );
}

function toGroup<T>(section: SearchSection, query: SearchGroupQuery<T>, toResult: (item: T) => SearchResultItem): SearchGroup {
  // Placeholder data belongs to the previous query: showing it would put the old search's cards under the new one.
  const stale = query.isPlaceholderData === true;
  const items = stale ? [] : (query.data?.items ?? []).map(toResult);
  // 결과가 이미 있으면 새로 고침이 실패해도 그 결과를 계속 보여 준다.
  const status: SearchGroupStatus = stale ? 'loading' : items.length > 0 ? 'ready' : query.isLoading ? 'loading' : query.isError ? 'error' : 'ready';
  return {
    section,
    items,
    hasMore: !stale && query.data?.pageInfo?.hasNext === true,
    status,
    fetching: query.isFetching === true,
    retry: () => void query.refetch(),
  };
}

function focusOnMount(element: HTMLButtonElement | null) {
  element?.focus();
}

function toTournamentResult(item: V1TournamentListItem & { registrationOpen?: boolean }): SearchResultItem {
  // 목록 카드와 같은 신청 게이트(서버 판정 + 마감·정원 재계산)로 접수 중/마감을 가른다.
  const registrationOpen = item.registrationOpen !== false && item.teamCount !== undefined
    && resolveTournamentRegistrationBlock({ ...item, teamCount: item.teamCount }, new Date()) === null;
  const status = getCompetitionCardStatus(item.status, registrationOpen, false);
  return {
    section: 'tournament',
    title: item.title,
    meta: [item.sport.name, '정규 대회', formatTournamentDateRangeShort(item.scheduledAt, item.scheduledEndAt) ?? '일정 미정', item.venue]
      .filter(Boolean)
      .join(' · '),
    href: `/tournaments/${item.id}`,
    badge: { label: status.label, badgeClass: status.badgeClass },
  };
}

function toMatchResult(item: V1Match): SearchResultItem {
  return {
    section: 'match',
    title: item.title,
    meta: [item.sport?.name ?? item.sportName, item.place?.name ?? item.placeName, formatDateTime(item.startsAt), item.capacityText].filter(Boolean).join(' · '),
    href: `/matches/${item.matchId ?? item.id}`,
  };
}

function toTeamMatchResult(item: V1TeamMatch): SearchResultItem {
  return {
    section: 'team_match',
    title: item.title,
    meta: [item.sport?.name ?? item.sportName, item.hostTeam?.name ?? item.hostTeamName, item.place?.name ?? item.placeName, formatDateTime(item.startsAt)].filter(Boolean).join(' · '),
    href: `/team-matches/${item.teamMatchId ?? item.id}`,
  };
}

function toLeagueResult(item: V1PublicLeagueListItem): SearchResultItem {
  const dateLabel = formatTournamentDateRangeShort(item.startsOn, item.endsOn);
  return {
    section: 'league',
    title: item.title,
    meta: [item.sport.name, item.region.name, item.tierLabel, dateLabel ?? '일정 미정', `${item.teamCount}팀 참가`]
      .filter(Boolean)
      .join(' · '),
    href: `/tournaments/${item.leagueId}`,
  };
}

function toTeamResult(item: V1Team): SearchResultItem {
  return {
    section: 'team',
    title: item.name,
    meta: [item.sport?.name ?? item.sportName, item.region?.name ?? item.regionName, `${item.memberCount}명`, teamRecruitmentLabel(item)].filter(Boolean).join(' · '),
    href: `/teams/${item.teamId ?? item.id}`,
  };
}
