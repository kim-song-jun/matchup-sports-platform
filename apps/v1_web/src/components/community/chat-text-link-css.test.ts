import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const RULES = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1].trim(), body: match[2] }));
const body = (selector: string) => RULES.find((candidate) => candidate.selector === selector)?.body ?? '';
const token = (block: string, name: string) => new RegExp(`(?:^|[\\s;])${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(block)?.[1] ?? '';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// jsdom applies no stylesheet, so the colour contract of a link inside a bubble is pinned in the source.
describe('채팅 글 속 링크 색 계약', () => {
  it('받은 말풍선(--bg 바탕)에서는 파란 글씨가 라이트·다크 모두 AA(4.5:1)를 넘고, 밑줄도 있다', () => {
    expect(body('.tm-chat-bubble')).toMatch(/background:\s*var\(--bg\)/);
    expect(body('.tm-chat-link')).toMatch(/color:\s*var\(--blue700\)/);
    expect(body('.tm-chat-link')).toMatch(/text-decoration:\s*underline/);

    // The first rule of the file carries the `@import` lines in its selector text, so match the light tokens by content.
    const light = RULES.find((rule) => rule.selector.endsWith(':root') && rule.body.includes('--blue700:'))?.body ?? '';
    const dark = body(':root.dark');
    expect(contrast(token(light, '--blue700'), token(light, '--bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token(dark, '--blue700'), token(dark, '--bg'))).toBeGreaterThanOrEqual(4.5);
  });

  it('내 말풍선은 파란 바탕이라 링크가 파란 글씨를 쓰지 않고 둘레 글자색을 따른다 — 포커스 링도 같은 색이다', () => {
    expect(body('.tm-chat-bubble-me')).toMatch(/background:\s*var\(--blue500\)/);
    expect(body('.tm-chat-bubble-me .tm-chat-link')).toMatch(/color:\s*inherit/);
    expect(body('.tm-chat-bubble-me .tm-chat-link:focus-visible')).toMatch(/outline-color:\s*currentColor/);
  });
});
