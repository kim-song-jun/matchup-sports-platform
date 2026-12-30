'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { BottomSheet } from './bottom-sheet';
import { CompetitionPeriodPicker, periodLabel } from './competition-period-picker';
import { gaClick, trackControl } from '@/lib/click-analytics';
import { FilterIcon } from './icons';
import {
  competitionDiscoveryHref,
  competitionStageRows,
  discoveryRangeError,
  SIDO_NAMES,
  type CompetitionDiscoveryFilters,
} from '@/lib/competition-discovery';
import { COMPETITION_STAGE_LABEL } from '@/lib/v1-status-labels';
import styles from './competition-discovery-controls.module.css';

type Sport = { id: string; label: string };
type Props = {
  filters: CompetitionDiscoveryFilters;
  sports: Sport[];
  sheetOpen: boolean;
  total?: number;
  page?: number;
  pending: boolean;
  search: CompetitionSearch;
};
/** 시트가 다루는 조건만 지운다. 검색어와 종목 탭은 시트 밖에서 고른 값이라 남긴다. */
const withoutSheetFilters = ({ kind, query, sportId }: CompetitionDiscoveryFilters): CompetitionDiscoveryFilters => ({ kind, query, sportId });
const GENDER_LABELS = { male: '남성부', female: '여성부', mixed: '혼성' };
const FORMAT_LABELS = { league: '리그 방식', knockout: '토너먼트', group_knockout: '조별+결선', league_knockouts: '정규리그+복수 결선' };

function FilterChoices({ kind, title, value, options, onChange }: {
  /** Filter kind sent with the click (`filter_chip` option). */
  kind: string;
  title: string;
  value: string | undefined;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string | undefined) => void;
}) {
  return <fieldset className={styles.group}>
    <legend className="tm-text-label">{title}</legend>
    <div className="tm-filter-chip-wrap">
      {[{ value: '', label: '전체' }, ...options].map((option) => <button
        key={option.value} type="button" className={`tm-chip ${value === (option.value || undefined) ? 'tm-chip-active' : ''}`}
        aria-pressed={value === (option.value || undefined)} onClick={() => onChange(option.value || undefined)}
        {...gaClick('filter_chip', { option: kind })}
      >{option.label}</button>)}
    </div>
  </fieldset>;
}

/** 틀린 칸 바로 밑에 띄우고, 시트 아래 버튼에 가려지지 않게 보이는 자리로 스크롤한다. */
function RangeError({ message }: { message: string }) {
  return <p role="alert" className="tm-create-field-error" ref={(node) => { node?.scrollIntoView?.({ block: 'nearest' }); }}>{message}</p>;
}

function DiscoveryFilterSheet({ filters, page }: { filters: CompetitionDiscoveryFilters; page?: number }) {
  const [draft, setDraft] = useState(filters);
  // 달력에서 시작하는 날만 누른 상태. 이대로 결과를 보면 그날 하루다.
  const [awaitingEnd, setAwaitingEnd] = useState(false);
  const [error, setError] = useState<ReturnType<typeof discoveryRangeError>>(null);
  const router = useRouter();
  const id = useId();
  function set<K extends keyof CompetitionDiscoveryFilters>(key: K, value: CompetitionDiscoveryFilters[K]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setError(null);
  }
  const tournament = filters.kind === 'tournament';
  return <BottomSheet open ariaLabel="대회·리그 필터" closeHref={competitionDiscoveryHref(filters, { page })}>
    <div className="tm-filter-sheet-handle" />
    <form id={`${id}-form`} onSubmit={(event) => {
      event.preventDefault();
      const next = awaitingEnd ? { ...draft, dateTo: draft.dateFrom } : draft;
      const rangeError = discoveryRangeError(next);
      if (rangeError) { setError(rangeError); return; }
      trackControl('filter_apply');
      router.replace(competitionDiscoveryHref(next), { scroll: false });
    }}>
      <div className="tm-filter-sheet-head">
        <div><div className="tm-text-subhead">필터</div><p className="tm-text-caption">조건을 고른 뒤 결과 보기를 눌러 주세요.</p></div>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={() => {
          setDraft(withoutSheetFilters(filters)); setAwaitingEnd(false); setError(null);
        }} {...gaClick('filter_reset')}>초기화</button>
      </div>
      <div className={styles.sections}>
        <fieldset className={styles.group}>
          <legend className="tm-text-label">기간</legend>
          <CompetitionPeriodPicker kind={filters.kind} past={draft.stage === 'completed'} from={draft.dateFrom} to={draft.dateTo} awaitingEnd={awaitingEnd}
            onChange={(period) => {
              setDraft((previous) => ({ ...previous, dateFrom: period.from, dateTo: period.to }));
              setAwaitingEnd(period.awaitingEnd);
              setError(null);
            }} />
          {error?.field === 'date' && <RangeError message={error.message} />}
        </fieldset>
        <FilterChoices kind="region" title="지역" value={draft.sido} options={SIDO_NAMES.map((name) => ({ value: name, label: name }))} onChange={(value) => set('sido', value as typeof draft.sido)} />
        {competitionStageRows(filters.kind).map((row) => {
          // 두 줄은 하나의 선택이다 — 이 줄의 값이면 그 값을, 다른 줄의 값이면 이 줄은 '전체'로 보인다.
          const own = row.options.some((option) => option.value === draft.stage);
          return <FilterChoices key={row.title} kind="status" title={row.title} value={own ? draft.stage : undefined} options={row.options}
            onChange={(value) => {
              if (value === undefined && !own) return;
              // 종료는 지난 날짜, 나머지는 오늘부터 고른다. 그 경계를 넘으면 고른 기간이 맞지 않는다.
              if ((value === 'completed') !== (draft.stage === 'completed')) {
                setDraft((previous) => ({ ...previous, dateFrom: undefined, dateTo: undefined }));
                setAwaitingEnd(false);
              }
              set('stage', value as typeof draft.stage);
            }} />;
        })}
        <FilterChoices kind="gender" title="성별 부문" value={draft.genderCategory} options={Object.entries(GENDER_LABELS).map(([value, label]) => ({ value, label }))} onChange={(value) => set('genderCategory', value as typeof draft.genderCategory)} />
        {tournament && <>
          <FilterChoices kind="format" title="경기 방식" value={draft.format} options={Object.entries(FORMAT_LABELS).map(([value, label]) => ({ value, label }))} onChange={(value) => set('format', value as typeof draft.format)} />
          <fieldset className={styles.group}>
            <legend className="tm-text-label">참가비</legend>
            <div className="tm-filter-chip-wrap">
              <button type="button" className={`tm-chip ${draft.feeMin === undefined && draft.feeMax === undefined ? 'tm-chip-active' : ''}`} aria-pressed={draft.feeMin === undefined && draft.feeMax === undefined} onClick={() => setDraft((previous) => ({ ...previous, feeMin: undefined, feeMax: undefined }))} {...gaClick('filter_chip', { option: 'fee' })}>전체</button>
              <button type="button" className={`tm-chip ${draft.feeMax === 0 ? 'tm-chip-active' : ''}`} aria-pressed={draft.feeMax === 0} onClick={() => setDraft((previous) => ({ ...previous, feeMin: 0, feeMax: 0 }))} {...gaClick('filter_chip', { option: 'fee' })}>무료</button>
            </div>
            <div className={styles.range}>
              <label htmlFor={`${id}-min`}>최소 금액(원)<input id={`${id}-min`} type="number" min="0" max="2147483647" step="1" inputMode="numeric" value={draft.feeMin ?? ''} onChange={(event) => set('feeMin', event.target.value === '' ? undefined : Number(event.target.value))} /></label>
              <label htmlFor={`${id}-max`}>최대 금액(원)<input id={`${id}-max`} type="number" min="0" max="2147483647" step="1" inputMode="numeric" value={draft.feeMax ?? ''} onChange={(event) => set('feeMax', event.target.value === '' ? undefined : Number(event.target.value))} /></label>
            </div>
            {error?.field === 'fee' && <RangeError message={error.message} />}
          </fieldset>
        </>}
      </div>
    </form>
    {/* 시트 바닥 고정은 `.tm-filter-sheet > .tm-filter-actions` 직계 자식에만 걸린다 — 폼 안에 두면 스크롤 끝에서 시트 패딩만큼 뜬다. 제출은 form 속성으로 잇는다. */}
    <div className={`tm-filter-actions ${styles.actions}`}>
      <Link className="tm-btn tm-btn-lg tm-btn-neutral" href={competitionDiscoveryHref(filters, { page })}>닫기</Link>
      <button className="tm-btn tm-btn-lg tm-btn-primary" type="submit" form={`${id}-form`}>결과 보기</button>
    </div>
  </BottomSheet>;
}

const cleanQuery = (raw: string) => raw.replace(/\u0000/g, '').trim().slice(0, 50) || undefined;

/** 검색 칸과 종목 탭이 함께 쓰는 검색어. 칸은 맨 위에, 탭은 목록 위에 따로 있다. */
export function useCompetitionSearch(filters: CompetitionDiscoveryFilters) {
  const router = useRouter();
  const [draft, setDraft] = useState(filters.query ?? '');
  // 이 칸이 마지막으로 보낸 검색어. 주소에 그 값이 도착했을 때 그사이 더 친 글자를 되돌리지 않는다.
  const sentRef = useRef(filters.query);
  const timerRef = useRef<number | null>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const cancel = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => {
    if (filters.query === sentRef.current) return;
    sentRef.current = filters.query;
    cancel();
    setDraft(filters.query ?? '');
  }, [filters.query, cancel]);
  const commit = (raw: string) => {
    cancel();
    const query = cleanQuery(raw);
    // 보낸 검색어가 아직 주소에 없을 때 지우면 주소와는 같아도 다시 보내야 한다.
    if (query === filtersRef.current.query && query === sentRef.current) return;
    sentRef.current = query;
    router.replace(competitionDiscoveryHref({ ...filtersRef.current, query }), { scroll: false });
  };
  return {
    draft,
    /** 아직 주소에 없는 글자까지 다듬은 검색어. */
    query: cleanQuery(draft),
    cancel,
    commit,
    change: (next: string) => {
      setDraft(next);
      cancel();
      timerRef.current = window.setTimeout(() => commit(next), 250);
    },
    clear: () => {
      setDraft('');
      commit('');
    },
    /** 아직 주소에 없는 검색어까지 넣어 종목을 바꾼다. */
    selectSport: (sportId: string | undefined) => {
      cancel();
      const query = cleanQuery(draft);
      sentRef.current = query;
      router.replace(competitionDiscoveryHref({ ...filtersRef.current, query, sportId }), { scroll: false });
    },
  };
}
export type CompetitionSearch = ReturnType<typeof useCompetitionSearch>;

export function CompetitionSearchForm({ search, className = '', onSubmitted }: {
  search: CompetitionSearch;
  className?: string;
  /** 폰: 결과가 배너 아래에 있어, 검색을 누르면 키보드를 닫고 이 함수가 결과로 옮긴다. */
  onSubmitted?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { cancel } = search;
  // 칸이 사라지면 기다리던 검색도 보내지 않는다.
  useEffect(() => cancel, [cancel]);
  return (
    <form
      className={`${styles.searchForm} ${className}`}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        search.commit(search.draft);
        if (!onSubmitted) return;
        inputRef.current?.blur();
        onSubmitted();
      }}
    >
      <input
        ref={inputRef}
        type="search"
        className={styles.searchInput}
        aria-label="대회 검색"
        placeholder="대회명, 구장, 지역 검색"
        maxLength={50}
        value={search.draft}
        onChange={(event) => search.change(event.target.value)}
      />
      <div className={styles.searchActions}>
        {search.draft ? (
          <button
            type="button"
            className={styles.searchIconBtn}
            aria-label="검색어 지우기"
            onClick={search.clear}
          >
            <X size={16} aria-hidden="true" />
          </button>
        ) : null}
        <button type="submit" className={styles.searchIconBtn} aria-label="검색 실행">
          <Search size={18} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}

export function CompetitionDiscoveryControls({
  filters,
  sports,
  sheetOpen,
  total,
  pending,
  page,
  search,
}: Props) {
  const reset = withoutSheetFilters(filters);
  // 검색어와 종목은 시트 밖에서 보이므로 필터 수에 넣지 않는다.
  const count = [filters.stage !== undefined, filters.sido !== undefined, filters.genderCategory !== undefined, filters.format !== undefined, Boolean(filters.dateFrom || filters.dateTo),
    filters.feeMin !== undefined || filters.feeMax !== undefined].filter(Boolean).length;
  const summary = [
    periodLabel(filters.dateFrom, filters.dateTo),
    filters.sido,
    filters.stage ? COMPETITION_STAGE_LABEL[filters.stage] : null,
    filters.genderCategory ? GENDER_LABELS[filters.genderCategory] : null,
    filters.format ? FORMAT_LABELS[filters.format] : null,
    filters.feeMin !== undefined || filters.feeMax !== undefined ? (filters.feeMax === 0 ? '무료' : filters.feeMax === undefined ? `${(filters.feeMin ?? 0).toLocaleString()}원 이상` : `${filters.feeMin?.toLocaleString() ?? '0'} ~ ${filters.feeMax.toLocaleString()}원`) : null,
  ].filter(Boolean).join(' · ');

  const sportOptions = [{ id: '', label: '전체' }, ...sports];

  // One markup for both widths: the server cannot know the viewport, so a JS branch here moves the list after hydration.
  return <>
    <div className={styles.wrapper}>
      {sports.length > 0 ? (
        <nav className={styles.sportTabs} aria-label="종목 필터">
          {sportOptions.map((sport) => {
            const active = (filters.sportId ?? '') === sport.id;
            return (
              <button
                key={sport.id || 'all'}
                type="button"
                className={`${styles.sportTab} ${active ? styles.sportTabActive : ''}`}
                aria-pressed={active}
                onClick={() => {
                  if (active) return;
                  search.selectSport(sport.id || undefined);
                }}
                {...gaClick('filter_chip', { option: 'sport' })}
              >
                {sport.label}
              </button>
            );
          })}
        </nav>
      ) : null}

      <div className={styles.resultbar} role="group" aria-label="대회 목록 필터">
        <span className={`tm-text-caption ${styles.count}`} aria-live="polite">{pending ? '불러오는 중…' : total === undefined ? '' : `총 ${total.toLocaleString()}개`}</span>
        {summary && <div className={styles.summary}><span>{summary}</span><Link href={competitionDiscoveryHref(reset)} scroll={false} {...gaClick('filter_reset')}>초기화</Link></div>}
        <Link className={`tm-btn tm-btn-sm tm-btn-neutral ${styles.filter}`}
          aria-label={`필터 열기 — 현재 ${summary || '전체'}`} href={competitionDiscoveryHref(filters, { filter: true, page })} scroll={false} {...gaClick('filter_open')}>
          <FilterIcon size={18} aria-hidden="true" />필터{count > 0 && <> <span className={styles.filterCount}>{count}</span></>}
        </Link>
      </div>
    </div>
    {sheetOpen && <DiscoveryFilterSheet key={competitionDiscoveryHref(filters)} filters={filters} page={page} />}
  </>;
}
