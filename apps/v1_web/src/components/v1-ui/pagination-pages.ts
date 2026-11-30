export type PageToken =
  | { kind: 'page'; page: number; /** 폰 폭에서는 그리지 않는 쪽 */ compactHidden: boolean }
  | { kind: 'gap'; /** 폰 폭에서만 그리는 생략 표시 */ compactOnly: boolean };

/** 폰 폭에서 번호를 모두 그려도 한 줄에 들어가는 최대 쪽 수 — 360px 폭에서 44px 누름 자리 6개가 들어간다. */
const COMPACT_ALL_PAGES_MAX = 4;

/**
 * 쪽 번호 줄을 이루는 칸을 순서대로 낸다. 넓은 화면은 지금 쪽 주변까지 보이고,
 * 폰 폭에서는 첫 쪽·지금 쪽·끝 쪽만 남아 44px 누름 자리를 지키면서 한 줄에 들어간다.
 */
export function buildPageTokens(page: number, totalPages: number): PageToken[] {
  const wide = wideSequence(page, totalPages);
  const compactShows = (value: number) =>
    totalPages <= COMPACT_ALL_PAGES_MAX || value === 1 || value === page || value === totalPages;

  const tokens: PageToken[] = [];
  // 같은 연속 구간에서 폰 폭에 이미 그려진 쪽이 있는지 — 있어야 뒤에 가려진 쪽을 …로 알린다.
  let runHasShownPage = false;
  let previousHidden = false;

  for (const item of wide) {
    if (item === null) {
      tokens.push({ kind: 'gap', compactOnly: false });
      runHasShownPage = false;
      previousHidden = false;
      continue;
    }
    const compactHidden = !compactShows(item);
    if (!compactHidden && previousHidden && runHasShownPage) {
      tokens.push({ kind: 'gap', compactOnly: true });
    }
    tokens.push({ kind: 'page', page: item, compactHidden });
    if (!compactHidden) runHasShownPage = true;
    previousHidden = compactHidden;
  }
  return tokens;
}

/** 현재 쪽 주변만 보여주고 나머지는 생략(null)으로 접는다. */
function wideSequence(page: number, totalPages: number): Array<number | null> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const pages: Array<number | null> = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(totalPages - 1, page + 1);

  if (start > 2) pages.push(null);
  for (let current = start; current <= end; current += 1) pages.push(current);
  if (end < totalPages - 1) pages.push(null);

  pages.push(totalPages);
  return pages;
}
