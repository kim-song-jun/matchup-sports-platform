import { describe, expect, it } from 'vitest';
import { buildPageTokens, type PageToken } from './pagination-pages';

const TARGET = 44;
const GAP = 4;
const ELLIPSIS = 24;
/** 가장 좁게 지원하는 폰(360px)에서 좌우 여백 16px 을 뺀 폭. */
const NARROWEST_ROW = 360 - 32;

function compactView(tokens: PageToken[]) {
  return tokens.filter((token) => !(token.kind === 'page' && token.compactHidden));
}

function wideView(tokens: PageToken[]) {
  return tokens.filter((token) => !(token.kind === 'gap' && token.compactOnly));
}

function labels(view: PageToken[]) {
  return view.map((token) => (token.kind === 'page' ? String(token.page) : '…')).join(' ');
}

/** 이전·다음 버튼과 쪽 번호·생략 표시를 한 줄로 늘어놓았을 때의 폭. */
function rowWidth(view: PageToken[]) {
  const pages = view.filter((token) => token.kind === 'page').length;
  const gaps = view.length - pages;
  const items = 2 + pages + gaps;
  return (2 + pages) * TARGET + gaps * ELLIPSIS + (items - 1) * GAP;
}

describe('buildPageTokens', () => {
  it('넓은 화면은 예전과 같은 쪽 번호를 그린다', () => {
    expect(labels(wideView(buildPageTokens(1, 6)))).toBe('1 2 3 4 5 6');
    expect(labels(wideView(buildPageTokens(5, 20)))).toBe('1 … 4 5 6 … 20');
    expect(labels(wideView(buildPageTokens(1, 20)))).toBe('1 2 … 20');
    expect(labels(wideView(buildPageTokens(20, 20)))).toBe('1 … 19 20');
  });

  it('좁은 화면은 첫 쪽·지금 쪽·끝 쪽만 남기고 가려진 구간마다 …로 이어 준다', () => {
    expect(labels(compactView(buildPageTokens(1, 6)))).toBe('1 … 6');
    expect(labels(compactView(buildPageTokens(3, 6)))).toBe('1 … 3 … 6');
    expect(labels(compactView(buildPageTokens(2, 6)))).toBe('1 2 … 6');
    expect(labels(compactView(buildPageTokens(5, 20)))).toBe('1 … 5 … 20');
    expect(labels(compactView(buildPageTokens(20, 20)))).toBe('1 … 20');
  });

  it('쪽이 4개 이하이면 좁은 화면에서도 모두 보인다', () => {
    expect(labels(compactView(buildPageTokens(2, 4)))).toBe('1 2 3 4');
    expect(labels(compactView(buildPageTokens(1, 1)))).toBe('1');
  });

  it('지금 쪽은 어느 화면에서도 가려지지 않고, 가려진 쪽 사이에는 항상 …가 있다', () => {
    for (let total = 1; total <= 40; total += 1) {
      for (let page = 1; page <= total; page += 1) {
        const tokens = buildPageTokens(page, total);
        const compact = compactView(tokens);
        expect(compact.some((token) => token.kind === 'page' && token.page === page)).toBe(true);
        const shown = compact.flatMap((token, index) => (token.kind === 'page' ? [{ page: token.page, index }] : []));
        for (let i = 1; i < shown.length; i += 1) {
          const skipped = shown[i].page - shown[i - 1].page > 1;
          const hasGap = shown[i].index - shown[i - 1].index > 1;
          expect(hasGap).toBe(skipped);
        }
      }
    }
  });

  it('좁은 화면의 한 줄은 가장 좁은 폰(360px)에서도 넘치지 않는다 — 44px 누름 자리 그대로', () => {
    let widest = 0;
    for (let total = 1; total <= 200; total += 1) {
      for (let page = 1; page <= total; page += 1) {
        widest = Math.max(widest, rowWidth(compactView(buildPageTokens(page, total))));
      }
    }
    expect(widest).toBeLessThanOrEqual(NARROWEST_ROW);
  });

  it('대조군: 가려지지 않은 예전 줄은 알파의 6쪽에서 이미 넘쳤다', () => {
    expect(rowWidth(wideView(buildPageTokens(1, 6)))).toBeGreaterThan(NARROWEST_ROW);
  });
});
