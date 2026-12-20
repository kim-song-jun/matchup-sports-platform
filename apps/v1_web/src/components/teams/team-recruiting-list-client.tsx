'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, type ReactNode } from 'react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { FilterIcon } from '@/components/v1-ui/icons';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useV1MasterRegions, useV1MasterSports, useV1Profile, useV1RecruitingTeams } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { retryTransientFailure } from '@/lib/api-client';
import { gaClick, trackControl } from '@/lib/click-analytics';
import { resolveMyTeamRegion, type MyTeamRegion } from '@/lib/list-region-preference';
import type { V1RecruitingSort, V1Sport } from '@/types/api';
import { RECRUITING_LIST_HREF, RecruitingTeamCard, recruitingPreferences, recruitingPreferencesLoading, toRecruitingCard, type RecruitingCardModel } from './team-recruiting';

const LOCATION_SETTINGS_HREF = '/my/settings/location';
/** /teams 가로 줄의 '전체 보기'가 종목을 싣고 왔다는 표시. 사용자가 고른 조건이 아니라 필터 수에 세지 않는다. */
export const RECRUITING_VIA_TEAMS = 'teams';

const SORT_OPTIONS: ReadonlyArray<{ value: V1RecruitingSort; label: string }> = [
  { value: 'my_position', label: '내 포지션 먼저' },
  { value: 'ending_soon', label: '마감 임박' },
  { value: 'recent', label: '최근 시작' },
];

/** Click-label option names for the sort select (the registry calls the deadline sort `deadline`). */
const SORT_CLICK_OPTION: Record<V1RecruitingSort, string> = { my_position: 'my_position', ending_soon: 'deadline', recent: 'recent' };

type MasterRegion = { id: string; name: string; parentId: string | null };

export type RecruitingListState = {
  sportId?: string;
  via?: string;
  regionId?: string;
  positions: string[];
  deadline?: 'within_7_days';
  sort: V1RecruitingSort;
  filterOpen: boolean;
};

export function readRecruitingListState(params: URLSearchParams): RecruitingListState {
  const sort = params.get('sort');
  return {
    sportId: params.get('sportId') || undefined,
    via: params.get('via') || undefined,
    regionId: params.get('regionId') || undefined,
    positions: (params.get('positions') ?? '').split(',').map((code) => code.trim()).filter(Boolean),
    deadline: params.get('deadline') === 'within_7_days' ? 'within_7_days' : undefined,
    sort: sort === 'ending_soon' || sort === 'recent' ? sort : 'my_position',
    filterOpen: params.get('filter') === '1',
  };
}

/** 필터 버튼의 숫자 — 사용자가 고른 조건만 센다. 팀 목록에서 싣고 온 종목·정렬은 세지 않는다. */
export function countRecruitingFilters(state: RecruitingListState) {
  return [
    state.sportId && state.via !== RECRUITING_VIA_TEAMS,
    state.regionId,
    state.positions.length > 0,
    state.deadline,
  ].filter(Boolean).length;
}

export function buildRecruitingHref(params: URLSearchParams, overrides: Record<string, string | null>) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null || value === '') next.delete(key);
    else next.set(key, value);
  }
  const query = next.toString();
  return query ? `${RECRUITING_LIST_HREF}?${query}` : RECRUITING_LIST_HREF;
}

/** 필터 버튼 옆 한 줄 — '풋살 · 서울 전체 · 모든 포지션'. */
export function recruitingConditionSummary(state: RecruitingListState, sports: ReadonlyArray<V1Sport>, regions: ReadonlyArray<MasterRegion>) {
  const sport = sports.find((item) => item.id === state.sportId);
  const region = regions.find((item) => item.id === state.regionId);
  const options = sport?.positionOptions ?? [];
  const positions = state.positions.length
    ? state.positions.map((code) => options.find((option) => option.code === code)?.label ?? code).join('·')
    : '모든 포지션';
  return [
    sport?.name ?? '모든 종목',
    region ? (region.parentId === null ? `${region.name} 전체` : region.name) : '전 지역',
    positions,
    state.deadline ? '7일 안에 마감' : null,
  ].filter(Boolean).join(' · ');
}

function togglePosition(positions: string[], code: string) {
  const next = positions.includes(code) ? positions.filter((item) => item !== code) : [...positions, code];
  return next.length ? next.join(',') : null;
}

export function TeamRecruitingListPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = new URLSearchParams(searchParams.toString());
  const state = readRecruitingListState(params);
  const sortId = useId();

  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  const authMe = useV1AuthMe({ enabled: true, retry: retryTransientFailure });
  const signedIn = Boolean(authMe.data?.user?.id);
  const profile = useV1Profile({ enabled: signedIn });
  const myRegion = resolveMyTeamRegion({
    unresolved: authMe.isPending || (signedIn && (profile.isPending || profile.isError)) || regions.isPending,
    saved: signedIn ? profile.data?.regions : undefined,
    master: regions.data ?? [],
  });
  const prefs = recruitingPreferences({
    profileSports: signedIn ? profile.data?.sports : undefined,
    birthDate: signedIn ? profile.data?.profile?.birthDate : undefined,
    masterSports: sports.data ?? [],
    provinceId: myRegion.status === 'ready' ? myRegion.provinceId : undefined,
    sportId: state.sportId,
  });
  const prefsLoading = recruitingPreferencesLoading({
    authPending: authMe.isPending,
    signedIn,
    profilePending: profile.isPending,
    regionsPending: regions.isPending,
  });
  const query = useV1RecruitingTeams({
    sportId: state.sportId,
    regionId: state.regionId,
    positions: state.positions.length ? state.positions.join(',') : undefined,
    deadline: state.deadline,
    sort: state.sort,
    preferPositions: prefs.preferPositions,
    preferSportIds: prefs.preferSportIds,
    preferAgeGroup: prefs.preferAgeGroup,
    preferRegionId: prefs.preferRegionId,
  }, { enabled: !prefsLoading });

  const now = new Date();
  const cards = (query.data?.pages ?? [])
    .flatMap((page) => page.items ?? [])
    .map((item) => toRecruitingCard(item, sports.data ?? [], now))
    .filter((card): card is RecruitingCardModel => card !== null);
  const total = query.data?.pages[0]?.pageInfo?.totalCount;
  const filterCount = countRecruitingFilters(state);
  const summary = recruitingConditionSummary(state, sports.data ?? [], regions.data ?? []);
  const filterHref = buildRecruitingHref(params, { filter: '1' });
  const resetHref = buildRecruitingHref(params, { sportId: null, via: null, regionId: null, positions: null, deadline: null, filter: null });
  const loading = prefsLoading || query.isPending;
  const showMyPositionNote = state.sort === 'my_position' && prefs.myPositionLabel && cards.some((card) => card.myPosition);

  return (
    <>
      <div className="tm-recruit-toolbar">
        <Link className="tm-recruit-filter-btn" href={filterHref} {...gaClick('filter_open')}>
          <FilterIcon size={18} strokeWidth={2} aria-hidden="true" />
          필터
          {filterCount > 0 ? <span className="tm-list-filter-count tm-recruit-filter-count tab-num">{filterCount}</span> : null}
        </Link>
        <Link className="tm-recruit-condition tm-text-caption" href={filterHref} aria-label={`지금 조건: ${summary}. 눌러서 바꾸기`} {...gaClick('filter_open')}>
          {summary}
        </Link>
        <label className="sr-only" htmlFor={sortId}>정렬</label>
        <select
          id={sortId}
          className="tm-input tm-input-select tm-recruit-sort"
          value={state.sort}
          onChange={(event) => {
            const value = event.target.value as V1RecruitingSort;
            trackControl('recruit_sort', { option: SORT_CLICK_OPTION[value] });
            router.replace(buildRecruitingHref(params, { sort: value === 'my_position' ? null : value }), { scroll: false });
          }}
        >
          {SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      <div className={`tm-team-list${!loading && !query.isError && cards.length === 0 ? ' tm-list-empty' : ''}`}>
        {typeof total === 'number' ? (
          <p className="tm-text-caption tab-num tm-recruit-count" role="status">
            {total}팀{showMyPositionNote ? ` · 내 포지션(${prefs.myPositionLabel})을 구하는 팀부터` : ''}
          </p>
        ) : null}
        {loading ? (
          <div className="tm-team-card-stack" aria-busy="true" aria-label="모집 중인 팀 불러오는 중">
            {[0, 1, 2].map((i) => (
              <div key={i} className="tm-review-skeleton" style={{ height: 98, borderRadius: 'var(--radius-container)' }} aria-hidden="true" />
            ))}
          </div>
        ) : query.isError && cards.length === 0 ? (
          <ErrorState message="모집 중인 팀을 불러오지 못했어요." onRetry={() => void query.refetch()} retryPending={query.isFetching} />
        ) : cards.length ? (
          <>
            <div className="tm-team-card-stack">{cards.map((card, index) => <RecruitingTeamCard key={card.id} card={card} position={index + 1} />)}</div>
            {query.hasNextPage ? (
              <>
                {query.isFetchNextPageError ? (
                  <p role="alert" className="tm-text-caption tm-load-more-error">다음 목록을 불러오지 못했어요. 다시 시도해 주세요.</p>
                ) : null}
                <button
                  type="button"
                  className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block tm-load-more"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetchingNextPage ? '불러오는 중…' : query.isFetchNextPageError ? '다시 불러오기' : '더 보기'}
                </button>
              </>
            ) : null}
          </>
        ) : filterCount > 0 || state.sportId ? (
          <EmptyState
            fill
            illustration={{ name: 'auth-welcome' }}
            title="조건에 맞는 모집 팀이 없어요"
            sub="조건을 줄이거나, 팀 목록에서 가입 가능한 팀에 바로 신청해 보세요."
            cta="필터 풀기"
            ctaHref={resetHref}
          />
        ) : (
          <EmptyState
            fill
            illustration={{ name: 'auth-welcome' }}
            title="지금 팀원을 모집 중인 팀이 없어요"
            sub="팀 목록에서 가입 가능한 팀에 바로 신청해 보세요."
            cta="팀 둘러보기"
            ctaHref="/teams"
          />
        )}
      </div>
      {state.filterOpen ? (
        <RecruitingFilterSheet
          params={params}
          state={state}
          sports={sports.data ?? []}
          regions={regions.data ?? []}
          myRegion={myRegion}
          total={total}
          resetHref={buildRecruitingHref(params, { sportId: null, via: null, regionId: null, positions: null, deadline: null, filter: '1' })}
        />
      ) : null}
    </>
  );
}

function RecruitingFilterSheet({ params, state, sports, regions, myRegion, total, resetHref }: {
  params: URLSearchParams;
  state: RecruitingListState;
  sports: ReadonlyArray<V1Sport>;
  regions: ReadonlyArray<MasterRegion>;
  myRegion: MyTeamRegion;
  total: number | undefined;
  resetHref: string;
}) {
  const href = (overrides: Record<string, string | null>) => buildRecruitingHref(params, { ...overrides, filter: '1' });
  const sport = sports.find((item) => item.id === state.sportId);
  const positionOptions = sport?.positionOptions ?? [];
  // 팀 목록 필터 시트와 같은 지역 고르기 — 시/도만, 내 지역 칩을 맨 앞에 두고 같은 시/도 칩은 뺀다.
  const mineProvinceId = myRegion.status === 'ready' ? myRegion.provinceId : undefined;
  const regionOptions = [
    { label: '전체', value: 'all', href: href({ regionId: null }), active: !state.regionId },
    ...(myRegion.status === 'ready'
      ? [{ label: `내 지역 · ${myRegion.provinceName}`, value: 'mine', href: href({ regionId: state.regionId === myRegion.provinceId ? null : myRegion.provinceId }), active: state.regionId === myRegion.provinceId }]
      : []),
    ...regions
      .filter((region) => region.parentId === null && region.id !== mineProvinceId)
      .map((region) => ({ label: region.name, value: region.id, href: href({ regionId: state.regionId === region.id ? null : region.id }), active: state.regionId === region.id })),
  ];
  const regionNotice = myRegion.status === 'ready'
    ? { text: `설정한 활동 지역(${myRegion.savedName})을 시/도 단위로 보여 줘요`, link: { label: '바꾸기', href: LOCATION_SETTINGS_HREF } }
    : undefined; // 미설정 안내는 두지 않는다(2026-12). 이 화면엔 목록 머리 안내 줄도 없어 설정 링크는 팀 목록·설정 화면에서만 닿는다.
  // 종목을 바꾸면 그 종목에 없는 포지션이 남지 않게 포지션을 비운다. 사용자가 고른 종목이라 via 표시도 뗀다.
  const sportOptions = [
    { label: '전체', value: 'all', href: href({ sportId: null, via: null, positions: null }), active: !state.sportId },
    ...sports.map((item) => ({ label: item.name, value: item.id, href: href({ sportId: item.id, via: null, positions: null }), active: state.sportId === item.id })),
  ];

  return (
    <BottomSheet open ariaLabel="모집 필터" closeHref={buildRecruitingHref(params, { filter: null })}>
      <div className="tm-filter-sheet-handle" />
      <div className="tm-filter-sheet-head">
        <div className="tm-text-subhead">필터</div>
        <Link className="tm-btn tm-btn-sm tm-btn-ghost" href={resetHref} style={{ color: 'var(--text-caption)' }}>초기화</Link>
      </div>
      <FilterChips title="종목" options={sportOptions} />
      <FilterChips title="지역" options={regionOptions}>
        {regionNotice ? (
          <p className="tm-text-caption tm-filter-region-notice">
            {regionNotice.text} · <Link className="tm-filter-region-notice-link" href={regionNotice.link.href} data-sheet-exit="true">{regionNotice.link.label}</Link>
          </p>
        ) : null}
      </FilterChips>
      {!state.sportId ? (
        <div className="tm-filter-section">
          <div className="tm-text-label">구하는 포지션</div>
          <p className="tm-text-caption tm-recruit-filter-hint">종목을 고르면 포지션으로 거를 수 있어요</p>
        </div>
      ) : positionOptions.length ? (
        <FilterChips
          title="구하는 포지션"
          options={[
            { label: '전체', value: 'all', href: href({ positions: null }), active: state.positions.length === 0 },
            ...positionOptions.map((option) => ({
              label: option.label,
              value: option.code,
              href: href({ positions: togglePosition(state.positions, option.code) }),
              active: state.positions.includes(option.code),
            })),
          ]}
        />
      ) : null}
      <FilterChips
        title="마감"
        options={[
          { label: '전체', value: 'all', href: href({ deadline: null }), active: !state.deadline },
          { label: '7일 안에 마감', value: 'within_7_days', href: href({ deadline: state.deadline ? null : 'within_7_days' }), active: Boolean(state.deadline) },
        ]}
      />
      <div className="tm-filter-actions tm-recruit-filter-actions">
        <Link className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block tab-num" href={buildRecruitingHref(params, { filter: null })}>
          {typeof total === 'number' ? `${total}팀 보기` : '결과 보기'}
        </Link>
      </div>
    </BottomSheet>
  );
}

function FilterChips({ title, options, children }: {
  title: string;
  options: ReadonlyArray<{ label: string; value: string; href: string; active: boolean }>;
  children?: ReactNode;
}) {
  return (
    <div className="tm-filter-section">
      <div className="tm-text-label">{title}</div>
      <div className="tm-filter-chip-wrap">
        {options.map((option) => (
          <Link key={option.value} className={`tm-chip ${option.active ? 'tm-chip-active' : ''}`} href={option.href} aria-current={option.active ? 'page' : undefined}>{option.label}</Link>
        ))}
      </div>
      {children}
    </div>
  );
}
