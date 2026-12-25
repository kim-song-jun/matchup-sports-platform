import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
const globalsCss = read('src/app/globals.css');
const tournamentsCss = read('src/app/desktop/tournaments.css');

/** 중괄호가 맞는 구간을 잘라낸다. */
function blockAt(css: string, start: number): string {
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error('닫히지 않은 중괄호');
}
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  return at < 0 ? null : blockAt(css, at);
};
const prop = (body: string | null, name: string) => new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+);`).exec(body ?? '')?.[1].trim() ?? null;

/** 1024px 이상 미디어 쿼리 중 두 칸 규칙을 가진 것. */
const desktopBlock = (() => {
  for (const match of tournamentsCss.matchAll(/@media \(min-width: 1024px\)/g)) {
    const body = blockAt(tournamentsCss, match.index);
    if (body.includes('.tm-waiting-rail[data-groups="two"]')) return body;
  }
  throw new Error('두 칸 규칙을 가진 1024px 미디어 쿼리를 찾지 못했다');
})();

describe('전술보드 대기 줄 — 데스크톱 두 칸 (실제 배치는 alpha 갤러리로 본다)', () => {
  const column = Number(/^(\d+)px$/.exec(prop(rule(globalsCss, '.tm-waiting-rail'), 'flex')?.replace('0 0 ', '') ?? '')?.[1]);
  const twoColWidth = Number(/^(\d+)px$/.exec(prop(rule(desktopBlock, '  .tm-waiting-rail[data-groups="two"]') ?? desktopBlock, 'flex-basis') ?? '')?.[1]);
  const scrollRule = rule(desktopBlock, '  .tm-waiting-rail[data-groups="two"] .tm-waiting-rail-scroll');

  it('폰·태블릿 기본은 한 칸이다 — 두 칸 규칙은 1024px 이상 미디어 쿼리 안에만 있다', () => {
    expect(column).toBe(108);
    expect(globalsCss).not.toContain('data-groups="two"');
    // 미디어 쿼리 밖 tournaments.css 에도 없다.
    expect(tournamentsCss.replace(desktopBlock, '')).not.toContain('.tm-waiting-rail[data-groups="two"]');
  });

  it('두 칸 폭은 칸 폭 두 개와 칸 사이 간격의 합이다', () => {
    const gap = Number(/^(\d+)px$/.exec(prop(scrollRule, 'gap') ?? '')?.[1]);
    expect(twoColWidth).toBe(column * 2 + gap);
  });

  it('칸마다 목록만 따로 스크롤하고 바깥 줄은 스크롤하지 않는다 — 제목이 칸 위에 남는다', () => {
    expect(prop(scrollRule, 'display')).toBe('flex');
    expect(prop(scrollRule, 'overflow')).toBe('visible');
    expect(prop(rule(desktopBlock, '  .tm-waiting-rail[data-groups="two"] .tm-waiting-list'), 'overflow-y')).toBe('auto');
    expect(prop(rule(desktopBlock, '  .tm-waiting-rail[data-groups="two"] .tm-waiting-group'), 'margin-top')).toBe('0');
  });

  it('칩 간격이 좁아져 한 칸에 8명과 제목이 코트 높이 안에 든다', () => {
    const chipGap = Number(/^(\d+)px$/.exec(prop(rule(desktopBlock, '  .tm-waiting-rail[data-groups="two"]'), '--tm-waiting-chip-gap') ?? '')?.[1]);
    const pitchHeight = /--tm-pitch-max-h:\s*clamp\(\s*\d+px,\s*calc\(100dvh((?: - (?:\d+px|var\(--[\w-]+\)))+)\)/.exec(tournamentsCss)?.[1];
    expect(pitchHeight, '--tm-pitch-max-h 의 calc(100dvh - …) 를 찾지 못했다').toBeDefined();
    // 데스크톱 머리줄 높이 같은 var() 항은 globals.css 의 토큰 값으로 풀어서 더한다.
    const chrome = [...pitchHeight!.matchAll(/(\d+)px|var\((--[\w-]+)\)/g)].reduce((sum, [, px, token]) => {
      if (px) return sum + Number(px);
      const resolved = new RegExp(`${token}:\\s*(\\d+)px;`).exec(globalsCss)?.[1];
      expect(resolved, `${token} 값을 globals.css 에서 찾지 못했다`).toBeDefined();
      return sum + Number(resolved);
    }, 0);
    const courtAt900 = 900 - chrome;
    const heading = 16 + 8; // tm-text-caption 줄 높이 + 제목 아래 여백
    expect(8 * 44 + 7 * chipGap + heading).toBeLessThanOrEqual(courtAt900);
  });
});
