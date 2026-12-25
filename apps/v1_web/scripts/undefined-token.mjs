/**
 * TS·TSX 소스가 `var(--x)` 로 참조하지만 어디에도 정의가 없고 fallback 도 없는 토큰을 찾는다.
 * 브라우저는 이런 선언을 조용히 버린다 — 배경이면 투명, 글자색이면 상속색이 되어 오류 없이 화면만 깨진다.
 */

/** 인라인 style 키·setProperty·next/font 의 `'--x'` 와 Tailwind 임의 속성 `[--x:...]` 로 소스가 직접 정의한 토큰. */
export function collectSourceTokens(source) {
  return [...source.matchAll(/['"`](--[a-zA-Z][\w-]*)['"`]|\[(--[a-zA-Z][\w-]*):/g)].map((m) => m[1] ?? m[2]);
}

/** @returns {{ token: string, line: number }[]} */
export function findUndefinedTokenRefs(source, defined) {
  const found = [];
  for (const m of source.matchAll(/var\(\s*(--[a-zA-Z][\w-]*)\s*\)/g)) {
    if (!defined.has(m[1])) found.push({ token: m[1], line: source.slice(0, m.index).split('\n').length });
  }
  return found;
}
