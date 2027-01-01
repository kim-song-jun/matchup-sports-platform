'use client';

import type { AdminDetailFilterTag } from './admin-list-filter-bar';
import { AdminSelect } from './admin-select';

export const ADMIN_VISIBILITY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: '전체' },
  { value: 'public', label: '공개' },
  { value: 'hidden', label: '숨김' },
];

/** 대회·리그 어드민 목록 공용 공개 여부 필터. 값은 서버 `visibility` 파라미터 그대로다. */
export function AdminVisibilityFilter({
  value,
  onChange,
  hideLabel = false,
  fullWidth = false,
}: {
  value: string;
  onChange: (value: string) => void;
  /** 화면이 라벨을 따로 그릴 때 — 이름은 그대로 `공개 여부` 로 남는다. */
  hideLabel?: boolean;
  fullWidth?: boolean;
}) {
  return (
    <AdminSelect
      label="공개 여부"
      hideLabel={hideLabel}
      fullWidth={fullWidth}
      active={Boolean(value)}
      value={value}
      onChange={onChange}
      options={ADMIN_VISIBILITY_OPTIONS}
    />
  );
}

/** 「상세 필터」 태그 — 공개 여부가 걸렸을 때만 하나를 낸다. */
export function adminVisibilityTags(visibility: string, onRemove: () => void): AdminDetailFilterTag[] {
  if (!visibility) return [];
  const label = ADMIN_VISIBILITY_OPTIONS.find((option) => option.value === visibility)?.label ?? visibility;
  return [{ key: 'visibility', label: `공개 여부: ${label}`, onRemove }];
}
