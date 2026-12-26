'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { BottomSheet } from './bottom-sheet';
import { gaClick, trackControl } from '@/lib/click-analytics';
import { FilterIcon } from './icons';
import {
  competitionDiscoveryHref,
  competitionStageRows,
  discoveryRangeError,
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
  searchDraft?: string;
  onSearchDraftChange?: (next: string) => void;
};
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

function DiscoveryFilterSheet({ filters, sports, page }: { filters: CompetitionDiscoveryFilters; sports: Sport[]; page?: number }) {
  const [draft, setDraft] = useState(filters);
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
      const rangeError = discoveryRangeError(draft);
      if (rangeError) { setError(rangeError); return; }
      trackControl('filter_apply');
      router.replace(competitionDiscoveryHref(draft), { scroll: false });
    }}>
      <div className="tm-filter-sheet-head">
        <div><div className="tm-text-subhead">필터</div><p className="tm-text-caption">조건을 고른 뒤 결과 보기를 눌러 주세요.</p></div>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={() => {
          setDraft({ kind: filters.kind }); setError(null);
        }} {...gaClick('filter_reset')}>초기화</button>
      </div>
      <div className={styles.sections}>
        {competitionStageRows(filters.kind).map((row) => {
          // 두 줄은 하나의 선택이다 — 이 줄의 값이면 그 값을, 다른 줄의 값이면 이 줄은 '전체'로 보인다.
          const own = row.options.some((option) => option.value === draft.stage);
          return <FilterChoices key={row.title} kind="status" title={row.title} value={own ? draft.stage : undefined} options={row.options}
            onChange={(value) => { if (value !== undefined || own) set('stage', value as typeof draft.stage); }} />;
        })}
        <FilterChoices kind="sport" title="종목" value={draft.sportId} options={sports.map((sport) => ({ value: sport.id, label: sport.label }))} onChange={(value) => set('sportId', value)} />
        <FilterChoices kind="gender" title="성별 부문" value={draft.genderCategory} options={Object.entries(GENDER_LABELS).map(([value, label]) => ({ value, label }))} onChange={(value) => set('genderCategory', value as typeof draft.genderCategory)} />
        <fieldset className={styles.group}>
          <legend className="tm-text-label">{filters.kind === 'league' ? '시즌 기간' : tournament ? '개최 기간' : '개최·시즌 기간'}</legend>
          <p className="tm-text-caption">선택한 기간과 겹치는 일정을 찾아요. 날짜 미정은 제외해요.</p>
          <div className={styles.range}>
            <label htmlFor={`${id}-from`}>시작 날짜<input id={`${id}-from`} type="date" value={draft.dateFrom ?? ''} onChange={(event) => set('dateFrom', event.target.value || undefined)} /></label>
            <label htmlFor={`${id}-to`}>종료 날짜<input id={`${id}-to`} type="date" value={draft.dateTo ?? ''} onChange={(event) => set('dateTo', event.target.value || undefined)} /></label>
          </div>
          {error?.field === 'date' && <RangeError message={error.message} />}
        </fieldset>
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

export function CompetitionDiscoveryControls({
  filters,
  sports,
  sheetOpen,
  total,
  pending,
  page,
  searchDraft: controlledSearchDraft,
  onSearchDraftChange,
}: Props) {
  const router = useRouter();
  const [internalSearchDraft, setInternalSearchDraft] = useState(filters.query ?? '');
  const isSearchControlled = controlledSearchDraft !== undefined && onSearchDraftChange !== undefined;
  const searchDraft = isSearchControlled ? controlledSearchDraft : internalSearchDraft;
  const setSearchDraft = (next: string) => {
    if (isSearchControlled) onSearchDraftChange(next);
    else setInternalSearchDraft(next);
  };
  const debounceRef = useRef<number | null>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  useEffect(() => {
    if (!isSearchControlled) setInternalSearchDraft(filters.query ?? '');
  }, [filters.query, isSearchControlled]);

  useEffect(() => () => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
  }, []);

  const commitQuery = (raw: string) => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const cleaned = raw.replace(/\u0000/g, '').trim().slice(0, 50) || undefined;
    if (cleaned === (filtersRef.current.query ?? undefined)) return;
    router.replace(competitionDiscoveryHref({ ...filtersRef.current, query: cleaned }), { scroll: false });
  };

  const handleSearchChange = (next: string) => {
    setSearchDraft(next);
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => commitQuery(next), 250);
  };

  const reset = { kind: filters.kind };
  const count = [Boolean(filters.query), filters.stage !== undefined, filters.sportId !== undefined,
    filters.genderCategory !== undefined, filters.format !== undefined, Boolean(filters.dateFrom || filters.dateTo),
    filters.feeMin !== undefined || filters.feeMax !== undefined].filter(Boolean).length;
  const summary = [
    filters.query ? `"${filters.query}"` : null,
    filters.stage ? COMPETITION_STAGE_LABEL[filters.stage] : null,
    sports.find((sport) => sport.id === filters.sportId)?.label,
    filters.genderCategory ? GENDER_LABELS[filters.genderCategory] : null,
    filters.dateFrom || filters.dateTo ? `${filters.dateFrom ?? '전체'} ~ ${filters.dateTo ?? '전체'}` : null,
    filters.format ? FORMAT_LABELS[filters.format] : null,
    filters.feeMin !== undefined || filters.feeMax !== undefined ? (filters.feeMax === 0 ? '무료' : filters.feeMax === undefined ? `${(filters.feeMin ?? 0).toLocaleString()}원 이상` : `${filters.feeMin?.toLocaleString() ?? '0'} ~ ${filters.feeMax.toLocaleString()}원`) : null,
  ].filter(Boolean).join(' · ');

  const sportOptions = [{ id: '', label: '전체' }, ...sports];

  // One markup for both widths: the server cannot know the viewport, so a JS branch here moves the list after hydration.
  return <>
    <div className={styles.wrapper}>
      <div className={styles.searchRow}>
        <form
          className={styles.searchForm}
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            commitQuery(searchDraft);
          }}
        >
          <input
            type="search"
            className={styles.searchInput}
            aria-label="대회 검색"
            placeholder="대회명, 구장, 지역 검색"
            maxLength={50}
            value={searchDraft}
            onChange={(event) => handleSearchChange(event.target.value)}
          />
          <div className={styles.searchActions}>
            {searchDraft ? (
              <button
                type="button"
                className={styles.searchIconBtn}
                aria-label="검색어 지우기"
                onClick={() => {
                  setSearchDraft('');
                  commitQuery('');
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            ) : null}
            <button type="submit" className={styles.searchIconBtn} aria-label="검색 실행">
              <Search size={18} aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>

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
                  if (debounceRef.current !== null) {
                    window.clearTimeout(debounceRef.current);
                    debounceRef.current = null;
                  }
                  const pendingQuery = searchDraft.replace(/\u0000/g, '').trim().slice(0, 50) || undefined;
                  router.replace(
                    competitionDiscoveryHref({
                      ...filtersRef.current,
                      query: pendingQuery,
                      sportId: sport.id || undefined,
                    }),
                    { scroll: false },
                  );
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
        <Link className={`tm-btn tm-btn-sm tm-btn-neutral ${styles.filter}`}
          aria-label={`필터 열기 — 현재 ${summary || '전체'}`} href={competitionDiscoveryHref(filters, { filter: true, page })} scroll={false} {...gaClick('filter_open')}>
          <FilterIcon size={18} aria-hidden="true" />필터{count > 0 && <> <span className={styles.filterCount}>{count}</span></>}
        </Link>
        {summary && <div className={styles.summary}><span>{summary}</span><Link href={competitionDiscoveryHref(reset)} scroll={false} {...gaClick('filter_reset')}>초기화</Link></div>}
        <span className={`tm-text-caption ${styles.count}`} aria-live="polite">{pending ? '불러오는 중…' : total === undefined ? '' : `총 ${total.toLocaleString()}개`}</span>
      </div>
    </div>
    {sheetOpen && <DiscoveryFilterSheet key={competitionDiscoveryHref(filters)} filters={filters} sports={sports} page={page} />}
  </>;
}
