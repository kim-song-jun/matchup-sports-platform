import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const root = postcss.parse(readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8'));

/** The classes of the element a selector paints; a pseudo-element is a box of its own. */
function targetClasses(selector: string): string[] {
  const target = selector.trim().split(/[\s>+~]+/).at(-1) ?? '';
  return target.includes('::') ? [] : target.match(/\.[\w-]+/g) ?? [];
}

const declares = (rule: postcss.Rule, prop: string) => rule.some((node) => node.type === 'decl' && node.prop === prop);

// The picture itself is an inline `background-image`, so only its size and position live in the stylesheet.
// jsdom resolves neither the cascade nor the shorthand, so the source is read instead.
describe('다크 모드가 배경 그림의 크기·위치를 지우지 않는다', () => {
  const pictureClasses = new Set<string>();
  root.walkRules((rule) => {
    if (declares(rule, 'background-size')) rule.selectors.flatMap(targetClasses).forEach((name) => pictureClasses.add(name));
  });

  it('배경 그림이 놓이는 요소의 다크 규칙은 `background` 줄임 표기 대신 `background-color`로 색만 바꾼다', () => {
    const resets: string[] = [];
    root.walkRules((rule) => {
      if (!declares(rule, 'background') || declares(rule, 'background-size')) return;
      resets.push(...rule.selectors.filter((selector) => /\.dark\b/.test(selector) && targetClasses(selector).some((name) => pictureClasses.has(name))));
    });

    expect(pictureClasses).toContain('.tm-chat-avatar');
    expect(resets).toEqual([]);
  });
});
