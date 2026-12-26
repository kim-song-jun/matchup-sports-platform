/**
 * TS·TSX 소스가 `var(--x)` 로 참조하지만 어디에도 정의가 없고 fallback 도 없는 토큰을 찾는다.
 * 브라우저는 이런 선언을 조용히 버린다 — 배경이면 투명, 글자색이면 상속색이 되어 오류 없이 화면만 깨진다.
 */

const SOURCE_TOKEN_DEFINITIONS = [
  /['"`](--[a-zA-Z][\w-]*)['"`](?:\s+as\s+\w+)?\s*\]?\s*:/g, // style={{ '--x': ... }}
  /setProperty\(\s*['"`](--[a-zA-Z][\w-]*)/g,
  /\bvariable:\s*['"`](--[a-zA-Z][\w-]*)/g, // next/font
  /\[(--[a-zA-Z][\w-]*):/g, // Tailwind 임의 속성
];

/** 소스가 직접 정의한 토큰. 이름만 적힌 문자열은 정의로 치지 않는다. */
export function collectSourceTokens(source) {
  return SOURCE_TOKEN_DEFINITIONS.flatMap((re) => [...source.matchAll(re)].map((m) => m[1]));
}

/** @returns {{ token: string, line: number }[]} */
export function findUndefinedTokenRefs(source, defined) {
  const found = [];
  for (const m of source.matchAll(/var\(\s*(--[a-zA-Z][\w-]*)\s*\)/g)) {
    if (!defined.has(m[1])) found.push({ token: m[1], line: source.slice(0, m.index).split('\n').length });
  }
  return found;
}
