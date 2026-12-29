'use client';

import { useId, useState, type ReactNode } from 'react';
import { Check, Search } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';

/** 팀 만들기(teams-create-wizard.tsx)와 팀 정보 수정(teams-page.tsx)이 같이 쓰는 칸. */

export const LEVEL_LABELS = ['입문', '초보', '중수', '고수'] as const;
const ALL_LEVELS_LABEL = '전체 레벨';

/** 저장된 레벨 글자("초보-중수", "전체 레벨")를 칩 위치 범위로 바꾼다. 비었거나 모르는 값이면 null. */
export function levelRangeFromLabel(label: string): [number, number] | null {
  const trimmed = label.trim();
  if (!trimmed) return null;
  if (trimmed === ALL_LEVELS_LABEL) return [0, LEVEL_LABELS.length - 1];
  const parts = trimmed.split(/[-~]/).map((part) => part.trim()).filter(Boolean);
  const indexes = parts.map((part) => LEVEL_LABELS.indexOf(part as (typeof LEVEL_LABELS)[number]));
  if (indexes.length === 0 || indexes.some((index) => index < 0)) return null;
  return [Math.min(...indexes), Math.max(...indexes)];
}

/** 칩 위치 범위를 저장하는 글자로 바꾼다. 네 단계를 모두 고르면 "전체 레벨"이다. */
export function levelLabelFromRange(range: readonly [number, number] | null): string {
  if (!range) return '';
  const [low, high] = range;
  if (low === 0 && high === LEVEL_LABELS.length - 1) return ALL_LEVELS_LABEL;
  if (low === high) return LEVEL_LABELS[low];
  return `${LEVEL_LABELS[low]}-${LEVEL_LABELS[high]}`;
}

/**
 * 레벨 칩을 누를 때의 규칙 — 고른 칩은 늘 이어진 한 덩어리다.
 * 바깥 칩을 누르면 사이를 채워 넓히고, 끝 칩을 누르면 줄이며, 안쪽 칩을 누르면 그 칩 하나만 남긴다.
 */
export function toggleLevelRange(range: readonly [number, number] | null, index: number): [number, number] | null {
  if (!range) return [index, index];
  const [low, high] = range;
  if (index >= low && index <= high) {
    if (low === high) return null;
    if (index === low) return [low + 1, high];
    if (index === high) return [low, high - 1];
    return [index, index];
  }
  return [Math.min(low, index), Math.max(high, index)];
}

export type RegionOption = { id: string; name: string; shortName?: string; parentName?: string };

function normalizeRegions(regions: RegionOption[]): Array<RegionOption & { parentName: string; shortName: string }> {
  return regions.map((region) => {
    if (region.parentName && region.shortName) return region as RegionOption & { parentName: string; shortName: string };
    const [parentName = '', ...shortNameParts] = region.name.split(' ');
    return {
      ...region,
      parentName: region.parentName ?? parentName,
      shortName: region.shortName ?? (shortNameParts.join(' ') || region.name),
    };
  });
}

/** 라벨 줄 — 필수는 별표, 나머지는 "(선택)", 글자 수 한도가 있으면 오른쪽에 센다(넘으면 강조색). */
export function FieldLabel({ children, required, optional, counter, counterOver }: { children: ReactNode; required?: boolean; optional?: boolean; counter?: string; counterOver?: boolean }) {
  return (
    <div className="tm-text-label" style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
      <span>{children}</span>
      {required ? <span aria-hidden="true" style={{ color: 'var(--red500)' }}>*</span> : null}
      {optional ? <span className="tm-text-caption" style={{ fontWeight: 400 }}>(선택)</span> : null}
      {counter ? <span className="tm-text-caption" style={{ fontWeight: 400, marginLeft: 'auto', color: counterOver ? 'var(--orange700)' : undefined }}>{counter}</span> : null}
    </div>
  );
}

/**
 * 활동 지역 고르는 시트 — 왼쪽에서 시도, 오른쪽에서 그 시도의 시군구를 고른다.
 * 시도만 바꾸면 시군구는 비워 두고 직접 고르게 한다. "선택 완료"를 눌러야 반영된다.
 */
export function RegionSheet({
  regions,
  value,
  onSelect,
  onClose,
}: {
  regions: RegionOption[];
  value: string;
  onSelect: (regionId: string) => void;
  onClose: () => void;
}) {
  const normalized = normalizeRegions(regions);
  const parentNames = Array.from(new Set(normalized.map((region) => region.parentName).filter(Boolean)));
  const current = normalized.find((region) => region.id === value);
  const [parent, setParent] = useState(current?.parentName ?? parentNames[0] ?? '');
  const [pendingId, setPendingId] = useState(current?.id ?? '');
  const [query, setQuery] = useState('');
  const searchId = useId();

  const compact = (text: string) => text.replace(/\s+/g, '');
  const keyword = compact(query.trim());
  const searching = keyword.length > 0;
  const districts = searching
    ? normalized.filter((region) => compact(region.name).includes(keyword)).slice(0, 50)
    : normalized.filter((region) => region.parentName === parent);

  function chooseParent(name: string) {
    if (name === parent) return;
    setParent(name);
    setPendingId('');
  }

  return (
    <BottomSheet open title="활동 지역" onClose={onClose}>
      <div className="tm-region-sheet">
        <div className="tm-region-sheet-search">
          <Search size={16} aria-hidden="true" />
          <input
            id={searchId}
            type="search"
            aria-label="지역 검색"
            placeholder="지역 검색 (예: 성동)"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="tm-region-sheet-body" data-searching={searching ? 'true' : undefined}>
          {searching ? null : (
            <div className="tm-region-sheet-sido" role="group" aria-label="시도 선택">
              {parentNames.map((name) => (
                <button key={name} type="button" aria-pressed={name === parent} onClick={() => chooseParent(name)}>
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="tm-region-sheet-district" role="group" aria-label="시군구 선택">
            {districts.length === 0 ? (
              <div className="tm-text-caption" style={{ padding: 16 }}>{searching ? '찾는 지역이 없어요.' : '지역을 불러오지 못했어요.'}</div>
            ) : districts.map((region) => (
              <button key={region.id} type="button" aria-pressed={region.id === pendingId} onClick={() => setPendingId(region.id)}>
                <span>{searching ? region.name : region.shortName}</span>
                {region.id === pendingId ? <Check size={16} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </div>
        <div className="tm-region-sheet-cta">
          <button
            type="button"
            className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block"
            disabled={!pendingId}
            onClick={() => {
              onSelect(pendingId);
              onClose();
            }}
          >
            선택 완료
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
