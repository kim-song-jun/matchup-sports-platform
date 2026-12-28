import type { BrowseFilterValue } from './browse-filters';

/** 목록 화면의 날짜·조건은 URL 에 둔다 — 뒤로가기·공유 링크가 같은 목록을 연다. */
export type ListBrowse = {
  date: string | null;
  filter: BrowseFilterValue;
  recruitingOnly: boolean;
  onDate: (date: string | null) => void;
  onFilter: (patch: Partial<BrowseFilterValue>) => void;
  onRecruitingOnly: () => void;
};

export function readListBrowse(params: URLSearchParams) {
  const raw = params.get('date');
  const date = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
  const hour = Number(params.get('fromHour'));
  return {
    date,
    // 시간 조건은 날짜를 골랐을 때만 서버가 쓴다.
    fromHour: date && hour > 0 && hour < 24 ? hour : null,
    fixedOnly: params.get('fixed') === '1',
  };
}

export function listBrowsePatch(patch: Partial<BrowseFilterValue>, today: string, date: string | null): Record<string, string | null> {
  const next: Record<string, string | null> = {};
  if (patch.regionId !== undefined) next.regionId = patch.regionId || null;
  if (patch.womenOnly !== undefined) next.genderRule = patch.womenOnly ? '여' : null;
  if (patch.fixedOnly !== undefined) next.fixed = patch.fixedOnly ? '1' : null;
  if (patch.fromHour !== undefined) {
    next.fromHour = patch.fromHour ? String(patch.fromHour) : null;
    if (patch.fromHour && !date) next.date = today;
  }
  return next;
}
