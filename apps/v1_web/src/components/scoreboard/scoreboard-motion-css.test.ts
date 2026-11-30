import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCOREBOARD_TIMING } from './scoreboard-constants';

// jsdom 은 CSS 를 그리지 않으므로 움직임 명세(스펙 §10.5·§10.6)는 스타일시트 원문으로 지킨다.
const CSS = readFileSync(path.resolve(__dirname, 'scoreboard.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const GLOBALS = readFileSync(path.resolve(__dirname, '../../app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

interface Block {
  header: string;
  body: string;
}

/** 중괄호 짝을 맞춰 최상위 블록을 나눈다. 안쪽 블록(@media 안의 규칙)은 `body` 에 그대로 남는다. */
function blocksOf(source: string): Block[] {
  const blocks: Block[] = [];
  let depth = 0;
  let headerStart = 0;
  let bodyStart = 0;
  let header = '';
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') {
      if (depth === 0) {
        header = source.slice(headerStart, index).trim();
        bodyStart = index + 1;
      }
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ header, body: source.slice(bodyStart, index) });
        headerStart = index + 1;
      }
    }
  }
  return blocks;
}

const TOP = blocksOf(CSS);
const KEYFRAMES = TOP.filter((block) => block.header.startsWith('@keyframes'));
const REDUCED = TOP.filter((block) => block.header.replace(/\s+/g, ' ') === '@media (prefers-reduced-motion: reduce)');

const declarations = (body: string): Array<[string, string]> =>
  body
    .split(';')
    .map((line) => line.trim())
    .filter((line) => line.includes(':'))
    .map((line) => {
      const at = line.indexOf(':');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    });

const SPEC = [
  { name: 'sb-digit-out', time: '280ms', ease: 'var(--ease-standard)' },
  { name: 'sb-digit-in', time: '420ms', ease: 'var(--ease-spring)' },
  { name: 'sb-digit-fix', time: '240ms', ease: 'var(--ease-standard)' },
  { name: 'sb-ring', time: '800ms', ease: 'var(--ease-standard)' },
  { name: 'sb-chip-swap', time: 'var(--duration-base)', ease: null },
  { name: 'sb-banner-in', time: 'var(--sb-banner-in-duration)', ease: 'var(--ease-out)' },
  { name: 'sb-banner-out', time: 'var(--sb-banner-out-duration)', ease: 'var(--ease-standard)' },
] as const;

/** 규칙(최상위, `@media` 밖)에서 `animation` 을 선언한 것들 */
const animatedRules = TOP.filter((block) => !block.header.startsWith('@')).flatMap((block) =>
  declarations(block.body)
    .filter(([property, value]) => (property === 'animation' || property === 'animation-name') && value !== 'none')
    .map(([, value]) => ({ selector: block.header, value })),
);

describe('전광판 움직임 — 키프레임 명세(§10.5)', () => {
  it('키프레임은 일곱 개이고 이름이 모두 sb- 로 시작한다', () => {
    const names = KEYFRAMES.map((block) => block.header.replace('@keyframes', '').trim());

    expect(names.sort()).toEqual(SPEC.map((item) => item.name).sort());
    for (const name of names) expect(name.startsWith('sb-')).toBe(true);
  });

  it('키프레임이 움직이는 속성은 transform 과 opacity 뿐이다', () => {
    for (const block of KEYFRAMES) {
      const properties = blocksOf(block.body).flatMap((frame) => declarations(frame.body).map(([property]) => property));
      expect(properties.length, block.header).toBeGreaterThan(0);
      for (const property of properties) expect(['transform', 'opacity'], `${block.header}: ${property}`).toContain(property);
    }
  });

  it('전환(transition)도 transform 과 opacity 만 움직인다 — 24시간 켜 두는 TV 에서 배치를 다시 계산하지 않는다', () => {
    const transitions = TOP.flatMap((block) =>
      [block, ...blocksOf(block.body)].flatMap((inner) =>
        declarations(inner.body)
          .filter(([property]) => property === 'transition' || property === 'transition-property')
          .map(([, value]) => ({ selector: inner.header, value })),
      ),
    ).filter((rule) => rule.value !== 'none');

    expect(transitions.length).toBeGreaterThan(0);
    for (const { selector, value } of transitions) {
      const properties = value
        .split(',')
        .map((part) => part.trim().split(/\s+/)[0])
        .filter((property) => property !== '' && property !== 'none');
      for (const property of properties) expect(['transform', 'opacity'], `${selector}: ${property}`).toContain(property);
    }
  });

  it.each(SPEC)('$name 은 명세의 길이와 곡선으로 쓰인다', ({ name, time, ease }) => {
    const uses = animatedRules.filter((rule) => rule.value.split(/\s+/).includes(name));

    expect(uses.length, `${name} 을 쓰는 규칙`).toBeGreaterThan(0);
    for (const use of uses) {
      expect(use.value, use.selector).toContain(` ${time}`);
      if (ease !== null) expect(use.value, use.selector).toContain(ease);
    }
  });

  it('테두리 깜빡임은 800ms 를 세 번 — 2.4초', () => {
    const ring = animatedRules.find((rule) => rule.value.includes('sb-ring'));

    expect(ring?.value.trim().split(/\s+/).pop()).toBe('3');
  });

  it('깜빡임은 초당 3번을 넘지 않는다 — 한 번이 0.8초(§14)', () => {
    const ring = KEYFRAMES.find((block) => block.header.includes('sb-ring'));
    const stops = blocksOf(ring?.body ?? '').map((frame) => frame.header);

    expect(stops).toEqual(['0%', '50%', '100%']);
  });
});

describe('전광판 띠 — 시간표 상수와 스타일시트가 어긋나지 않는다', () => {
  const tokenMs = (name: string): number => {
    const match = new RegExp(`${name}:\\s*(\\d+)ms;`).exec(GLOBALS);
    expect(match, `${name} 이 globals.css 에 정의돼 있어야 해요`).not.toBeNull();
    return Number(match?.[1]);
  };

  it('들어오는 길이 토큰은 SCOREBOARD_TIMING.bannerInMs 와 같고, 나가는 길이 토큰은 bannerOutMs 와 같다', () => {
    expect(tokenMs('--sb-banner-in-duration')).toBe(SCOREBOARD_TIMING.bannerInMs);
    expect(tokenMs('--sb-banner-out-duration')).toBe(SCOREBOARD_TIMING.bannerOutMs);
  });

  it('띠 키프레임은 공용 --duration-* 가 아니라 띠 전용 토큰을 쓴다 — 공용 값이 바뀌어도 어긋나지 않는다', () => {
    const banner = animatedRules.filter((rule) => rule.value.includes('sb-banner'));

    expect(banner.length).toBe(2);
    for (const rule of banner) expect(rule.value).not.toContain('--duration-');
  });
});

describe('전광판 움직임 — 움직임 줄이기(§10.6)', () => {
  it('움직임 줄이기 블록이 있다', () => {
    expect(REDUCED.length).toBe(1);
  });

  it('애니메이션을 쓰는 모든 규칙이 줄이기 블록에서 animation: none 으로 꺼진다', () => {
    const killed = new Map(
      blocksOf(REDUCED[0].body).flatMap((rule) =>
        declarations(rule.body)
          .filter(([property, value]) => property === 'animation' && value === 'none')
          .flatMap(() => rule.header.split(',').map((selector) => [selector.trim().replace(/\s+/g, ' '), true] as const)),
      ),
    );

    expect(animatedRules.length).toBeGreaterThan(0);
    for (const rule of animatedRules) {
      for (const selector of rule.selector.split(',').map((item) => item.trim().replace(/\s+/g, ' '))) {
        expect(killed.has(selector), `${selector} 이 줄이기 블록에서 꺼져야 해요`).toBe(true);
      }
    }
  });

  it('테두리는 줄이기에서 깜빡이지 않고 켜 둔다(불투명 1)', () => {
    const ringRule = blocksOf(REDUCED[0].body).find((rule) => rule.header === '.ring');

    expect(ringRule).toBeDefined();
    expect(declarations(ringRule?.body ?? '')).toContainEqual(['opacity', '1']);
  });
});

describe('전광판 띠 — 칸 안에서만 움직인다(§5·R13)', () => {
  const rule = (selector: string) => TOP.find((block) => block.header === selector);

  it('「결과 확인 중」 칩은 판의 끝남(회색) 칩과 같은 글자색을 쓴다 — 파랑은 판에서 「…시작」 의 뜻이다', () => {
    const chip = declarations(rule('.bannerChip')?.body ?? '');
    const done = declarations(rule('.chip[data-tone="done"]')?.body ?? '');

    expect(chip.find(([property]) => property === 'color')?.[1]).toBe(done.find(([property]) => property === 'color')?.[1]);
    expect(chip.map(([, value]) => value).join(' ')).not.toMatch(/blue|tint-blue/);
  });

  it('띠는 띠 칸을 꽉 채우고(inset: 0) 화면 고정이나 본문 위 띄우기를 쓰지 않는다', () => {
    const banner = declarations(rule('.banner')?.body ?? '');

    expect(banner).toContainEqual(['inset', '0']);
    expect(banner.find(([property]) => property === 'position')?.[1]).toBe('absolute');
    expect(CSS).not.toMatch(/position:\s*fixed/);
  });

  it('띠 자리는 넘침을 숨겨 들어오는 시작점이 본문 쪽으로 보이지 않는다', () => {
    expect(declarations(rule('.bannerSlot')?.body ?? '')).toContainEqual(['overflow', 'hidden']);
    expect(declarations(rule('.zone')?.body ?? '')).toContainEqual(['overflow', 'hidden']);
  });
});

describe('전광판 스타일 클래스', () => {
  it('컴포넌트가 쓰는 styles.<이름> 은 모두 스타일시트에 정의돼 있다 — 오타는 시험에서 조용히 undefined 가 되므로 여기서 잡는다', () => {
    const defined = new Set([...CSS.matchAll(/\.([A-Za-z][A-Za-z0-9]*)(?=[\s[,:>{.])/g)].map((match) => match[1]));
    const used: Array<[string, string]> = [];
    for (const file of readdirSync(__dirname).filter((name) => name.endsWith('.tsx') && !name.includes('.test.'))) {
      const source = readFileSync(path.join(__dirname, file), 'utf8');
      if (!source.includes("./scoreboard.module.css")) continue;
      for (const match of source.matchAll(/styles\.([A-Za-z][A-Za-z0-9]*)/g)) used.push([file, match[1]]);
    }

    expect(used.length).toBeGreaterThan(50);
    expect(used.filter(([, name]) => !defined.has(name))).toEqual([]);
  });
});
