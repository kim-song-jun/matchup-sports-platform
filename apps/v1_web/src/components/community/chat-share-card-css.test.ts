import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const RULES = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1].trim(), body: match[2], at: match.index ?? 0 }));
const rule = (selector: string) => RULES.find((candidate) => candidate.selector === selector);

describe('채팅 공유 카드 CSS 계약', () => {
  // jsdom does not apply stylesheets, so the cascade that the stretched link depends on is pinned in the source.
  it('버튼이 눌리는 동안에도 링크가 변형되지 않아 카드 전체를 덮는 ::after 가 줄지 않는다', () => {
    const pressed = rule('.tm-chat-share-card-link:active:not(:disabled)');
    const buttonPress = rule('.tm-btn:active:not(:disabled)');

    expect(buttonPress?.body).toMatch(/transform:\s*scale/);
    expect(pressed?.body).toMatch(/transform:\s*none/);
    // Same specificity as the button rule, so it must come later to win.
    expect(pressed?.at).toBeGreaterThan(buttonPress?.at ?? Infinity);
    expect(rule('.tm-chat-share-card-link::after')?.body).toMatch(/position:\s*absolute/);
  });

  it('말풍선이 넘치는 부분을 자르므로, 말풍선을 채우는 행·한 줄의 포커스 링은 안쪽에 그린다', () => {
    expect(rule('.tm-chat-bubble.tm-chat-bubble-card')?.body).toMatch(/overflow:\s*hidden/);

    const inner = rule('.tm-chat-share-compact:focus-visible,\n.tm-chat-share-line:focus-visible');
    expect(inner?.body).toMatch(/outline-offset:\s*-2px/);
  });
});
