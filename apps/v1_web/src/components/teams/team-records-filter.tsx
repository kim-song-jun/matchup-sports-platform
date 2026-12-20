'use client';

import { useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { onRadioGroupKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import type { TeamRecordSeasonCount, TeamRecordTypeFilter } from '@/components/public-game-records/types';
import { RECORD_TYPE_TABS } from '@/components/public-game-records/record-category-tabs';
import { toKstDateString } from '@/lib/kst-calendar';

/** 시트를 처음 열 때 보이는 시즌 수(전체 시즌 줄은 따로). 나머지는 [이전 시즌 N개 더 보기]로 펼친다(2026-12-19 사용자 확정). */
export const VISIBLE_SEASON_COUNT = 3;

export interface TeamRecordFilterValue {
  readonly type: TeamRecordTypeFilter;
  /** `undefined` = 전체 시즌(통산). */
  readonly season: string | undefined;
}

export function teamRecordTypeLabel(type: TeamRecordTypeFilter): string {
  // 구분 이름은 전적 화면의 탭과 같은 목록에서 읽는다.
  return RECORD_TYPE_TABS.find((option) => option.key === type)?.label ?? '전체';
}

function seasonLabel(season: string | undefined): string {
  return season ? `${season} 시즌` : '전체 시즌';
}

/** 명예의 전당·전체 순위에 붙는 범위 이름 — "통산", "리그 · 2026 시즌". */
export function teamRecordScopeLabel({ type, season }: TeamRecordFilterValue): string {
  const parts: string[] = [];
  if (type !== 'all') parts.push(teamRecordTypeLabel(type));
  parts.push(season ? seasonLabel(season) : '통산');
  return parts.join(' · ');
}

/**
 * 시즌 줄에 붙는 경기 수. 고르는 중인 구분의 수를 보여 준다(서버가 종류별 수를 함께 준다 — 다시 조회하지 않는다).
 * 옛 응답처럼 수가 없으면 `null` — 숫자를 지어내지 않고 비워 둔다.
 */
function seasonGameCount(
  counts: readonly TeamRecordSeasonCount[] | undefined,
  season: string | undefined,
  type: TeamRecordTypeFilter,
): number | null {
  if (!counts) return null;
  const pick = (row: TeamRecordSeasonCount) => (type === 'all' ? row.played : (row.byType[type] ?? 0));
  if (season === undefined) return counts.reduce((sum, row) => sum + pick(row), 0);
  const row = counts.find((item) => item.season === season);
  return row ? pick(row) : null;
}

/**
 * 기록 탭의 필터 한 줄(2026-12-19 사용자 확정 A안) — 버튼 하나에 고른 구분·시즌을 적고, 누르면 시트에서 고른다.
 * 기본값(전체 · 전체 시즌)이 아니면 테두리를 파랗게 하고 옆에 [초기화]를 둔다.
 */
export function TeamRecordsFilterBar({
  value,
  onChange,
  seasons,
  seasonCounts,
}: {
  value: TeamRecordFilterValue;
  onChange: (next: TeamRecordFilterValue) => void;
  /** 팀에 공식 경기가 있었던 시즌(최신 먼저). 필터와 무관한 팀 전체 기준이다. */
  seasons: readonly string[];
  seasonCounts?: readonly TeamRecordSeasonCount[];
}) {
  const [open, setOpen] = useState(false);
  const applied = value.type !== 'all' || value.season !== undefined;
  return (
    <div className="tm-team-records-filter">
      <button
        type="button"
        className={`tm-team-records-filter-button${applied ? ' is-applied' : ''}`}
        aria-haspopup="dialog"
        aria-label={`기록 필터: ${teamRecordTypeLabel(value.type)}, ${seasonLabel(value.season)}. 바꾸기`}
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={18} aria-hidden="true" className="tm-team-records-filter-icon" />
        <span className="tm-team-records-filter-text">{`${teamRecordTypeLabel(value.type)} · ${seasonLabel(value.season)}`}</span>
        <ChevronDown size={18} aria-hidden="true" className="tm-team-records-filter-chevron" />
      </button>
      {applied ? (
        <button type="button" className="tm-team-records-filter-reset" onClick={() => onChange({ type: 'all', season: undefined })}>
          초기화
        </button>
      ) : null}
      {open ? (
        <TeamRecordsFilterSheet
          initial={value}
          seasons={seasons}
          seasonCounts={seasonCounts}
          onClose={() => setOpen(false)}
          onApply={(next) => {
            setOpen(false);
            onChange(next);
          }}
        />
      ) : null}
    </div>
  );
}

/** 구분 + 시즌을 고르는 시트. 고른 값은 [적용하기]를 눌러야 바뀐다. 열 때마다 새로 그려 지금 값에서 시작한다. */
function TeamRecordsFilterSheet({
  initial,
  seasons,
  seasonCounts,
  onClose,
  onApply,
}: {
  initial: TeamRecordFilterValue;
  seasons: readonly string[];
  seasonCounts?: readonly TeamRecordSeasonCount[];
  onClose: () => void;
  onApply: (next: TeamRecordFilterValue) => void;
}) {
  const [draft, setDraft] = useState<TeamRecordFilterValue>(initial);
  const older = seasons.slice(VISIBLE_SEASON_COUNT);
  // 접힌 쪽 시즌을 고른 채 다시 열면 펼친 채로 시작한다 — 고른 줄이 숨지 않게. 다른 시즌을 눌러도 갑자기 접히지 않도록 상태로 둔다.
  const [showOlder, setShowOlder] = useState(() => initial.season !== undefined && older.includes(initial.season));
  const options: readonly (string | undefined)[] = [undefined, ...(showOlder ? seasons : seasons.slice(0, VISIBLE_SEASON_COUNT))];
  const selectedIsOlder = draft.season !== undefined && older.includes(draft.season);
  const seasonTabStops = rovingTabIndexes(options.map((season) => ({ selected: draft.season === season })));
  // 올해(KST) 시즌에만 '진행 중'을 붙인다 — 가장 최근 시즌이 작년이면 끝난 시즌이다.
  const currentSeason = toKstDateString(new Date()).slice(0, 4);

  return (
    <BottomSheet open onClose={onClose} title="기록 필터">
      <div className="tm-team-records-sheet-section">
        <p className="tm-team-records-sheet-label">구분</p>
        <SegmentedTabs
          items={RECORD_TYPE_TABS.map((option) => ({ id: option.key, label: option.label }))}
          activeId={draft.type}
          onSelect={(id) => setDraft((prev) => ({ ...prev, type: id as TeamRecordTypeFilter }))}
          ariaLabel="구분"
          role="radiogroup"
        />
      </div>
      <div className="tm-team-records-sheet-section">
        <p className="tm-team-records-sheet-label">시즌</p>
        <div className="tm-team-records-season-list" role="radiogroup" aria-label="시즌" onKeyDown={onRadioGroupKeyDown}>
          {options.map((season, index) => {
            const checked = draft.season === season;
            const count = seasonGameCount(seasonCounts, season, draft.type);
            return (
              <button
                key={season ?? 'all'}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={seasonTabStops[index]}
                className={`tm-team-records-season-row${checked ? ' is-checked' : ''}`}
                onClick={() => setDraft((prev) => ({ ...prev, season }))}
              >
                <span className="tm-team-records-season-name">
                  {seasonLabel(season)}
                  {season === undefined ? <span className="tm-team-records-season-tag">통산</span> : null}
                  {season === currentSeason ? <span className="tm-team-records-season-tag">진행 중</span> : null}
                </span>
                {count !== null ? <span className="tm-team-records-season-count tab-num">{`${count}경기`}</span> : null}
                <span className="tm-team-records-season-check" aria-hidden="true">{checked ? '✓' : ''}</span>
              </button>
            );
          })}
          {/* 접힌 쪽 시즌을 고른 동안에는 접기 버튼을 두지 않는다 — 접으면 고른 줄이 사라진다. */}
          {older.length > 0 && !selectedIsOlder ? (
            <button
              type="button"
              className="tm-team-records-season-more"
              aria-expanded={showOlder}
              onClick={() => setShowOlder((value) => !value)}
            >
              {showOlder ? '이전 시즌 접기' : `이전 시즌 ${older.length}개 더 보기`}
              <ChevronDown size={16} aria-hidden="true" style={showOlder ? { transform: 'rotate(180deg)' } : undefined} />
            </button>
          ) : null}
        </div>
      </div>
      <div className="tm-team-records-sheet-actions">
        <button type="button" className="tm-btn tm-btn-md tm-btn-neutral" onClick={() => setDraft({ type: 'all', season: undefined })}>
          초기화
        </button>
        <button type="button" className="tm-btn tm-btn-md tm-btn-primary" onClick={() => onApply(draft)}>
          적용하기
        </button>
      </div>
    </BottomSheet>
  );
}
