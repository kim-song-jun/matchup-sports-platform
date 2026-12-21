import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const RULES = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1].trim(), body: match[2], at: match.index ?? 0 }));
const rule = (selector: string) => RULES.find((candidate) => candidate.selector === selector);
const DESKTOP_CSS = readFileSync(resolve(process.cwd(), 'src/app/desktop/chat.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const DESKTOP_RULES = [...DESKTOP_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1].trim(), body: match[2] }));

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

  // jsdom does not apply stylesheets, so the stacking that keeps the answer buttons tappable is pinned in the source.
  it('응답 버튼 묶음은 카드를 덮는 링크 ::after 위에 쌓이고, 버튼은 44px 이며 포커스 링은 말풍선 안쪽에 그린다', () => {
    const stack = rule('.tm-chat-share-card-rsvp');
    expect(stack?.body).toMatch(/position:\s*relative/);
    expect(stack?.body).toMatch(/z-index:\s*1\b/);

    const choice = rule('.tm-chat-share-card-rsvp-choice');
    expect(choice?.body).toMatch(/min-height:\s*44px/);
    expect(choice?.body).not.toMatch(/transition:\s*all/);
    expect(rule(".tm-chat-share-card-rsvp-choice[aria-pressed='true']")?.body).toMatch(/border-color:\s*var\(--blue500\)/);
    expect(rule('.tm-chat-share-card-rsvp-choice:focus-visible')?.body).toMatch(/outline-offset:\s*-2px/);
    expect(CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.tm-chat-share-card-rsvp-choice\s*\{\s*transition:\s*none/);
  });

  it('말풍선이 넘치는 부분을 자르므로, 말풍선을 채우는 행·한 줄의 포커스 링은 안쪽에 그린다', () => {
    expect(rule('.tm-chat-bubble.tm-chat-bubble-card')?.body).toMatch(/overflow:\s*hidden/);

    const inner = rule('.tm-chat-share-compact:focus-visible,\n.tm-chat-share-line:focus-visible');
    expect(inner?.body).toMatch(/outline-offset:\s*-2px/);
  });
});

describe('채팅 말풍선 폭 계약', () => {
  const bodiesOf = (selector: string) => [...RULES, ...DESKTOP_RULES].filter((candidate) => candidate.selector === selector).map((candidate) => candidate.body);
  const capOf = (body: string) => /--tm-chat-bubble-cap:\s*([^;]+);/.exec(body)?.[1].trim();

  // jsdom does not lay out, so the bound that keeps a card inside its column is pinned in the source. A text + card
  // stack is a column flex box: it shrinks to the room left of the time but never shrinks a child's own width. A
  // percentage cap on the bubbles themselves would hide their px cap from the stack's intrinsic size (the stack
  // would grow past the bubbles), so the px cap sits on the stack and its bubbles stay inside it.
  it('쌓음 칸이 말풍선과 같은 폭 상한을 갖고, 그 안의 말풍선은 칸을 넘지 않는다', () => {
    expect(rule('.tm-chat-bubble')?.body).toMatch(/max-width:\s*var\(--tm-chat-bubble-cap\)/);
    expect(rule('.tm-chat-bubble-stack')?.body).toMatch(/max-width:\s*var\(--tm-chat-bubble-cap\)/);
    expect(rule('.tm-chat-bubble-stack > .tm-chat-bubble')?.body).toMatch(/max-width:\s*100%/);
  });

  it('상한은 보낸 쪽 행마다 정해지고(기본·좁은 폭·데스크톱), 말풍선 규칙은 자기 px 상한을 두지 않는다', () => {
    for (const selector of ['.tm-chat-message-row-other', '.tm-chat-message-row-me']) {
      const caps = bodiesOf(selector).map(capOf).filter(Boolean);
      // base, <=360px, desktop: a missing definition would turn the var() above into max-width:none.
      expect(caps.length, selector).toBeGreaterThanOrEqual(3);
    }
    expect(bodiesOf('.tm-chat-bubble-me').every((body) => !/max-width/.test(body))).toBe(true);
  });

  it('카드 말풍선은 고정 폭만 정하고, 칸의 상한을 덮어쓰는 자기 폭 상한은 두지 않는다', () => {
    const card = rule('.tm-chat-bubble.tm-chat-bubble-card');
    expect(card?.body).toMatch(/(?<![-\w])width:\s*\d+px/);
    expect(card?.body).not.toMatch(/max-width|min-width/);
  });
});
