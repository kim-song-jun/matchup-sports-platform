'use client';

import { useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { toKstDateString } from '@/lib/kst-calendar';
import { RECORD_TYPE_TABS } from './record-category-tabs';
import { RecordFilterDropdown, type RecordFilterDropdownOption } from './record-filter-dropdown';
import type { PublicUserRecordsResponse, PublicUserTeamRecord, TeamRecordCategory, TeamRecordSeasonCount } from './types';
import type { UserRecordTabFilter } from './user-records-content';

/**
 * 활동 기록 필터 한 줄(2026-12-21 사용자 확정) — 팀 상세 기록 탭의 필터와 같은 모양이다. 버튼 하나에 고른 팀·구분·시즌을 적고,
 * 누르면 시트에서 구분 → 팀 → 시즌 순으로 고른다. 기본값은 「전체 팀 · 전체 시즌」이다.
 */
export interface UserRecordFilterValue {
  readonly type: UserRecordTabFilter;
  /** `undefined` = 전체 팀. */
  readonly teamId: string | undefined;
  /** `undefined` = 전체 시즌(통산). */
  readonly season: string | undefined;
}

export const DEFAULT_USER_RECORD_FILTER: UserRecordFilterValue = { type: 'all', teamId: undefined, season: undefined };

const UNKNOWN_TEAM_LABEL = '선택한 팀';
const ALL_TEAMS_LABEL = '전체 팀';
const ALL_SEASONS_LABEL = '전체 시즌';

type OpenField = 'team' | 'season' | null;

function seasonLabel(season: string | undefined): string {
  return season ? `${season} 시즌` : ALL_SEASONS_LABEL;
}

/** 구분이 「전체」·「개인」이면 전체 경기 수, 리그·대회·친선이면 그 구분의 경기 수. */
function countByType(type: UserRecordTabFilter, all: number, byType: Readonly<Record<TeamRecordCategory, number>> | undefined): number {
  if (type === 'all' || type === 'personal') return all;
  return byType?.[type] ?? 0;
}

function teamCount(team: PublicUserTeamRecord, type: UserRecordTabFilter): number {
  return countByType(type, team.appearances, team.appearancesByType);
}

function seasonCount(row: TeamRecordSeasonCount, type: UserRecordTabFilter): number {
  return countByType(type, row.played, row.byType);
}

/** 고른 팀의 이름. 팀 목록에 없으면(그 시즌에 뛴 기록이 없는 팀 등) 이름을 지어내지 않고 일반 문구로 둔다. */
export function userRecordTeamName(teamId: string | undefined, ...sources: ReadonlyArray<PublicUserRecordsResponse | undefined>): string | null {
  if (teamId === undefined) return null;
  for (const source of sources) {
    const found = source?.summary.byTeam?.find((team) => team.teamId === teamId);
    if (found) return found.teamName ?? UNKNOWN_TEAM_LABEL;
  }
  return UNKNOWN_TEAM_LABEL;
}

export function userRecordFilterLabel(value: UserRecordFilterValue, teamName: string | null): string {
  if (value.type === 'personal') return ['개인 매치', ...(value.season ? [seasonLabel(value.season)] : [])].join(' · ');
  const typeLabel = value.type === 'all' ? null : (RECORD_TYPE_TABS.find((tab) => tab.key === value.type)?.label ?? null);
  return [teamName ?? ALL_TEAMS_LABEL, ...(typeLabel ? [typeLabel] : []), seasonLabel(value.season)].join(' · ');
}

export function isUserRecordFilterApplied(value: UserRecordFilterValue): boolean {
  return value.type !== 'all' || value.teamId !== undefined || value.season !== undefined;
}

export function UserRecordsFilterBar({
  value,
  onChange,
  isOwner,
  current,
  queried,
  overview,
}: {
  value: UserRecordFilterValue;
  onChange: (next: UserRecordFilterValue) => void;
  /** 본인 페이지에서만 「개인」 구분이 보인다. */
  isOwner: boolean;
  /** 지금 화면의 응답. */
  current: PublicUserRecordsResponse;
  /** `current` 를 받을 때 서버에 실제로 보낸 팀·시즌 — 시트가 숫자를 어느 응답에서 읽을지 가린다. */
  queried: { readonly teamId: string | undefined; readonly season: string | undefined };
  /** 팀·시즌 필터가 없는 응답(선택지의 전체 목록). 아직 못 받았으면 `undefined`. */
  overview: PublicUserRecordsResponse | undefined;
}) {
  const [open, setOpen] = useState(false);
  const applied = isUserRecordFilterApplied(value);
  const teamName = userRecordTeamName(value.teamId, overview, current);
  const label = userRecordFilterLabel(value, teamName);
  return (
    <div className="tm-team-records-filter">
      <button
        type="button"
        className={`tm-team-records-filter-button${applied ? ' is-applied' : ''}`}
        aria-haspopup="dialog"
        aria-label={`기록 필터: ${label}. 바꾸기`}
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={18} aria-hidden="true" className="tm-team-records-filter-icon" />
        <span className="tm-team-records-filter-text">{label}</span>
        <ChevronDown size={18} aria-hidden="true" className="tm-team-records-filter-chevron" />
      </button>
      {applied ? (
        <button type="button" className="tm-team-records-filter-reset" onClick={() => onChange(DEFAULT_USER_RECORD_FILTER)}>
          초기화
        </button>
      ) : null}
      {open ? (
        <UserRecordsFilterSheet
          initial={value}
          isOwner={isOwner}
          current={current}
          queried={queried}
          overview={overview}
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

/** 구분 + 팀 + 시즌을 고르는 시트. 고른 값은 [적용하기]를 눌러야 바뀐다. 열 때마다 새로 그려 지금 값에서 시작한다. */
function UserRecordsFilterSheet({
  initial,
  isOwner,
  current,
  queried,
  overview,
  onClose,
  onApply,
}: {
  initial: UserRecordFilterValue;
  isOwner: boolean;
  current: PublicUserRecordsResponse;
  queried: { readonly teamId: string | undefined; readonly season: string | undefined };
  overview: PublicUserRecordsResponse | undefined;
  onClose: () => void;
  onApply: (next: UserRecordFilterValue) => void;
}) {
  const [draft, setDraft] = useState<UserRecordFilterValue>(initial);
  const [openField, setOpenField] = useState<OpenField>(null);
  const personal = draft.type === 'personal';
  // 올해(KST) 시즌에만 '진행 중'을 붙인다 — 가장 최근 시즌이 작년이면 끝난 시즌이다.
  const currentSeason = toKstDateString(new Date()).slice(0, 4);

  // 선택지 목록은 필터와 무관한 응답(overview)에서, 숫자는 지금 고른 다른 조건과 맞는 응답에서만 읽는다.
  const allTeams = overview?.summary.byTeam ?? current.summary.byTeam;
  const teamCountSource: readonly PublicUserTeamRecord[] | undefined =
    draft.season === undefined ? overview?.summary.byTeam
      : draft.season === queried.season ? current.summary.byTeam
        : undefined;
  const allSeasons = overview?.seasonCounts ?? current.seasonCounts;
  const seasonCountSource: readonly TeamRecordSeasonCount[] | undefined =
    draft.teamId === undefined ? overview?.seasonCounts
      : draft.teamId === queried.teamId ? current.seasonCounts
        : undefined;

  const teamOptions: RecordFilterDropdownOption[] = [];
  if (allTeams) {
    const teamTotal = teamCountSource?.reduce((sum, team) => sum + teamCount(team, draft.type), 0) ?? null;
    teamOptions.push({ id: '', label: ALL_TEAMS_LABEL, count: teamTotal });
    const listed = new Set<string>();
    for (const team of allTeams) {
      listed.add(team.teamId);
      const source = teamCountSource?.find((row) => row.teamId === team.teamId);
      teamOptions.push({
        id: team.teamId,
        label: team.teamName ?? UNKNOWN_TEAM_LABEL,
        count: teamCountSource === undefined ? null : (source ? teamCount(source, draft.type) : 0),
        ...(team.currentMember ? {} : { tag: '이전 팀' }),
      });
    }
    // 고른 팀이 목록에 없으면(예: 옛 주소) 고른 줄이 사라지지 않게 남겨 둔다.
    if (draft.teamId !== undefined && !listed.has(draft.teamId)) {
      teamOptions.push({ id: draft.teamId, label: UNKNOWN_TEAM_LABEL, count: null });
    }
  }

  const seasonOptions: RecordFilterDropdownOption[] = [];
  if (allSeasons) {
    const seasonTotal = personal ? null : (seasonCountSource?.reduce((sum, row) => sum + seasonCount(row, draft.type), 0) ?? null);
    seasonOptions.push({ id: '', label: ALL_SEASONS_LABEL, count: seasonTotal, tag: '통산' });
    for (const row of allSeasons) {
      const source = seasonCountSource?.find((item) => item.season === row.season);
      seasonOptions.push({
        id: row.season,
        label: seasonLabel(row.season),
        count: personal || seasonCountSource === undefined ? null : (source ? seasonCount(source, draft.type) : 0),
        ...(row.season === currentSeason ? { tag: '진행 중' } : {}),
      });
    }
    if (draft.season !== undefined && !allSeasons.some((row) => row.season === draft.season)) {
      seasonOptions.push({ id: draft.season, label: seasonLabel(draft.season), count: null });
    }
  }

  const draftTeamName = userRecordTeamName(draft.teamId, overview, current);
  const teamValueLabel = personal || draft.teamId === undefined ? ALL_TEAMS_LABEL : (draftTeamName ?? UNKNOWN_TEAM_LABEL);
  const teamValueCount = teamOptions.find((option) => option.id === (draft.teamId ?? ''))?.count ?? null;
  const seasonValueCount = seasonOptions.find((option) => option.id === (draft.season ?? ''))?.count ?? null;
  const tabs = isOwner ? [...RECORD_TYPE_TABS, { key: 'personal' as const, label: '개인' }] : RECORD_TYPE_TABS;

  return (
    <BottomSheet open onClose={onClose} title="기록 필터">
      <div className="tm-team-records-sheet-section">
        <p className="tm-team-records-sheet-label">구분</p>
        <SegmentedTabs
          items={tabs.map((tab) => ({ id: tab.key, label: tab.label }))}
          activeId={draft.type}
          onSelect={(id) => {
            setOpenField(null);
            // 개인 매치는 팀 없이 뛰는 경기라 팀 조건과 같이 쓸 수 없다 — 고르는 순간 전체 팀으로 돌린다.
            setDraft((prev) => ({ ...prev, type: id as UserRecordTabFilter, ...(id === 'personal' ? { teamId: undefined } : {}) }));
          }}
          ariaLabel="구분"
          role="radiogroup"
        />
      </div>
      {teamOptions.length > 0 ? (
        <div className="tm-team-records-sheet-section">
          <p className="tm-team-records-sheet-label">팀</p>
          <RecordFilterDropdown
            label="팀"
            valueLabel={teamValueLabel}
            valueCount={personal ? null : teamValueCount}
            options={teamOptions}
            selectedId={personal ? '' : (draft.teamId ?? '')}
            open={openField === 'team'}
            disabled={personal}
            onOpenChange={(next) => setOpenField(next ? 'team' : null)}
            onSelect={(id) => {
              setOpenField(null);
              setDraft((prev) => ({ ...prev, teamId: id === '' ? undefined : id }));
            }}
          />
          {personal ? <p className="tm-text-caption" style={{ margin: 0 }}>개인 매치는 팀 없이 뛰는 경기라 팀을 고를 수 없어요.</p> : null}
        </div>
      ) : null}
      {seasonOptions.length > 0 ? (
        <div className="tm-team-records-sheet-section">
          <p className="tm-team-records-sheet-label">시즌</p>
          <RecordFilterDropdown
            label="시즌"
            valueLabel={seasonLabel(draft.season)}
            valueCount={seasonValueCount}
            options={seasonOptions}
            selectedId={draft.season ?? ''}
            open={openField === 'season'}
            onOpenChange={(next) => setOpenField(next ? 'season' : null)}
            onSelect={(id) => {
              setOpenField(null);
              setDraft((prev) => ({ ...prev, season: id === '' ? undefined : id }));
            }}
          />
        </div>
      ) : null}
      <div className="tm-team-records-sheet-actions">
        <button
          type="button"
          className="tm-btn tm-btn-md tm-btn-neutral"
          onClick={() => {
            setOpenField(null);
            setDraft(DEFAULT_USER_RECORD_FILTER);
          }}
        >
          초기화
        </button>
        <button type="button" className="tm-btn tm-btn-md tm-btn-primary" onClick={() => onApply(draft)}>
          적용하기
        </button>
      </div>
    </BottomSheet>
  );
}
