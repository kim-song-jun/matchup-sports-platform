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

/**
 * URL 에 값이 없으면 `defaultDate`(오늘)를 쓰고, `date=all` 은 사용자가 날짜를 푼 상태다.
 * `appliedDefault` 는 기본값이 실제로 걸렸을 때만 있다 — 사용자가 고른 필터와 따로 요청에 싣는다.
 */
export function readListBrowse(params: URLSearchParams, defaultDate: string | null = null) {
  const raw = params.get('date');
  const explicitDate = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
  const appliedDefault = raw === null && defaultDate ? defaultDate : undefined;
  const date = explicitDate ?? appliedDefault ?? null;
  const hour = Number(params.get('fromHour'));
  return {
    date,
    explicitDate,
    appliedDefault,
    // 시간 조건은 날짜가 있을 때만 서버가 쓴다.
    fromHour: date && hour > 0 && hour < 24 ? hour : null,
    fixedOnly: params.get('fixed') === '1',
  };
}

export function listBrowsePatch(patch: Partial<BrowseFilterValue>, today: string, date: string | null): Record<string, string | null> {
  const next: Record<string, string | null> = {};
  if (patch.regionId !== undefined) next.regionId = patch.regionId || 'all';
  if (patch.womenOnly !== undefined) next.genderRule = patch.womenOnly ? '여' : null;
  if (patch.fixedOnly !== undefined) next.fixed = patch.fixedOnly ? '1' : null;
  if (patch.fromHour !== undefined) {
    next.fromHour = patch.fromHour ? String(patch.fromHour) : null;
    if (patch.fromHour && !date) next.date = today;
  }
  return next;
}
