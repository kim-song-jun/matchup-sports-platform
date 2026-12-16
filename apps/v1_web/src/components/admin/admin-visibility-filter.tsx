'use client';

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
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return <AdminSelect label="공개 여부" value={value} onChange={onChange} options={ADMIN_VISIBILITY_OPTIONS} />;
}
