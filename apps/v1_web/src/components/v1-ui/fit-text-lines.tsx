'use client';

/**
 * 정해진 줄 수·높이 안에 맞추는 글자 — 칸에 안 들어가면 글자 크기를 줄여 들어가게 한다.
 *
 * - 기본 글자 크기는 CSS 클래스가 정한다(여기서 덮지 않는다). 들어가면 그대로 두고, 넘칠 때만 줄인다.
 * - `maxLines` 줄을 넘지 않게 하고, `maxBlockHeightPx` 가 있으면 같은 부모 안의 다른 줄(종목·지역, 해시태그 등)까지
 *   합친 묶음 높이가 그 값을 넘지 않게 한다(팀 헤더에서는 로고 높이).
 * - `minFontSizePx` 아래로는 줄이지 않는다. 그래도 안 들어가는 아주 긴 글자만 말줄임(…)으로 자른다 — 11px 아래 글자는 읽을 수 없다.
 * - 칸 폭이나 부모 높이가 바뀌면(회전·창 크기·다른 줄이 생김) 다시 맞춘다. 웹폰트가 늦게 뜨는 경우도 한 번 더 맞춘다.
 */

import type { ElementType, ReactNode } from 'react';
import { useLayoutEffect, useRef } from 'react';

/** 타입 스케일의 최소 토큰(--font-size-micro)과 같은 값 — 이보다 작게 줄이지 않는다. */
const DEFAULT_MIN_FONT_SIZE_PX = 11;

export type FitTextLinesOptions = {
  minFontSizePx: number;
  maxLines: number;
  /** 부모 안 모든 줄을 합친 높이의 상한. 없으면 줄 수만 지킨다. */
  maxBlockHeightPx?: number;
};

/** 같은 부모 안에서 `el` 을 뺀 나머지 줄이 차지하는 높이(여백 포함). */
function siblingsHeight(el: HTMLElement): number {
  const parent = el.parentElement;
  if (!parent) return 0;
  let total = 0;
  for (const child of Array.from(parent.children)) {
    if (child === el || !(child instanceof HTMLElement)) continue;
    const style = getComputedStyle(child);
    total += child.offsetHeight + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
  }
  return total;
}

/** 글자 크기를 줄여 `el` 안의 글자가 조건에 들어오게 맞춘다. 들어가면 CSS 기본값으로 되돌린다. */
export function fitTextToLines(el: HTMLElement, { minFontSizePx, maxLines, maxBlockHeightPx }: FitTextLinesOptions): void {
  // 재는 동안은 줄 수 제한을 풀어 글자 전체 높이(scrollHeight)를 본다. 끝나면 maxLines 로 되돌려 넘치는 줄을 …로 자른다.
  const finish = (lines = maxLines) => el.style.setProperty('-webkit-line-clamp', String(lines));
  el.style.fontSize = '';
  el.style.setProperty('-webkit-line-clamp', 'none');
  if (el.clientWidth === 0) return finish();

  const style = getComputedStyle(el);
  const basePx = parseFloat(style.fontSize);
  if (!Number.isFinite(basePx)) return finish();
  // 줄 높이는 글자 크기에 비례한다(line-height 가 배수) — 비율로 줄 수를 센다. 'normal' 이면 1.25 로 본다.
  const lineHeightPx = parseFloat(style.lineHeight);
  const lineRatio = Number.isFinite(lineHeightPx) && lineHeightPx > 0 ? lineHeightPx / basePx : 1.25;
  const availablePx = maxBlockHeightPx === undefined ? Number.POSITIVE_INFINITY : Math.max(0, maxBlockHeightPx - siblingsHeight(el));

  const fits = (fontPx: number): boolean => {
    el.style.fontSize = `${fontPx}px`;
    const height = el.scrollHeight;
    // 한 줄로 끝나는 글자는 다른 줄이 높아도 줄이지 않는다 — 줄바꿈이 생길 때만 묶음 높이 상한을 지킨다.
    if (height <= fontPx * lineRatio + 0.5) return true;
    return height <= availablePx + 0.5 && height <= maxLines * fontPx * lineRatio + 0.5;
  };

  if (fits(basePx)) {
    el.style.fontSize = '';
    return finish();
  }
  if (basePx <= minFontSizePx) {
    el.style.fontSize = '';
    return finish();
  }

  // 이분 탐색(0.5px 단위) — 들어가는 가장 큰 크기를 찾는다. 글자가 커질수록 줄 수·높이는 늘기만 한다.
  let low = minFontSizePx;
  let high = basePx;
  let best: number | null = fits(low) ? low : null;
  while (best !== null && high - low > 0.5) {
    const mid = Math.round(((low + high) / 2) * 2) / 2;
    if (mid <= low || mid >= high) break;
    if (fits(mid)) {
      best = mid;
      low = mid;
    } else {
      high = mid;
    }
  }
  if (best !== null) {
    el.style.fontSize = `${best}px`;
    return finish();
  }
  // 최소 크기로도 안 들어간다 — 최소 크기에서 높이 안에 드는 줄 수(1~maxLines)만큼 보이고 끝을 …로 자른다.
  el.style.fontSize = `${minFontSizePx}px`;
  const linesThatFit = Math.floor((availablePx + 0.5) / (minFontSizePx * lineRatio));
  finish(Math.max(1, Math.min(maxLines, linesThatFit)));
}

export function FitTextLines({
  as = 'div',
  className,
  minFontSizePx = DEFAULT_MIN_FONT_SIZE_PX,
  maxLines = 2,
  maxBlockHeightPx,
  children,
  ...rest
}: {
  as?: 'div' | 'h1' | 'h2' | 'h3' | 'span';
  className?: string;
  minFontSizePx?: number;
  maxLines?: number;
  maxBlockHeightPx?: number;
  /** 글자만 받는다 — 길이를 재서 크기를 정하므로 안에 다른 요소를 넣지 않는다. */
  children: string;
  'aria-hidden'?: true;
}): ReactNode {
  // 태그가 div·h2·span 중 하나라 ref 타입을 하나로 못 박기 어렵다 — 쓰는 쪽은 HTMLElement 의 공통 속성뿐이다.
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => fitTextToLines(el, { minFontSizePx, maxLines, maxBlockHeightPx });
    fit();
    // 칸 폭·부모 높이가 바뀔 때만 다시 맞춘다(옆 줄이 생기거나 사라지는 경우 포함). 맞춘 결과가 같으면 다시 변하지 않아 되먹임이 없다.
    const observed = el.parentElement ?? el;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(observed);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) fit();
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [children, minFontSizePx, maxLines, maxBlockHeightPx]);

  const Tag: ElementType = as;
  return (
    <Tag {...rest} ref={ref} className={['tm-fit-lines', className].filter(Boolean).join(' ')}>
      {children}
    </Tag>
  );
}
