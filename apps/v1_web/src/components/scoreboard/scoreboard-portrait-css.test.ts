import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GLOBALS, TOP, blocksOf, declarations, styleOf } from './scoreboard-css-source';
import { PORTRAIT_NARROW_QUERY } from './scoreboard-constants';

// 폰 세로 무대는 스타일시트의 @media 한 덩어리다. jsdom 은 CSS 를 그리지 않으므로 범위·토큰·크기 규칙을 원문으로 지킨다.

const SCOPE = '.page[data-sb-mode="c"]';
const PORTRAIT_BLOCKS = TOP.filter((block) => block.header.startsWith('@media') && block.body.includes(SCOPE));
const PORTRAIT = PORTRAIT_BLOCKS[0] ?? { header: '', body: '' };
/** 덩어리 안의 규칙. 키가 작은 폰용 안쪽 @media 는 한 겹 펴서 같은 목록에 둔다. */
const NESTED = blocksOf(PORTRAIT.body).filter((rule) => rule.header.startsWith('@media'));
const RULES = [...blocksOf(PORTRAIT.body).filter((rule) => !rule.header.startsWith('@media')), ...NESTED.flatMap((rule) => blocksOf(rule.body))];

const normalize = (header: string) => header.replace(/\s+/g, ' ').trim();
/** `selector` 를 선택자 목록에 하나로 든 규칙들의 선언 — `a, b { … }` 같은 묶음 규칙도 잡는다. */
const ruleOf = (selector: string): Record<string, string> =>
  Object.fromEntries(
    RULES.filter((rule) => rule.header.split(',').some((part) => normalize(part) === `${SCOPE} ${selector}`)).flatMap((rule) => declarations(rule.body)),
  );

const TOUCH_MIN = /--size-touch-min:\s*(\d+px)/.exec(readFileSync(path.resolve(__dirname, '../../app/tokens.css'), 'utf8'))?.[1];

const GLOBAL_ROOT = Object.fromEntries(blocksOf(GLOBALS).filter((block) => normalize(block.header) === ':root').flatMap((block) => declarations(block.body)));

/** `px` 숫자 값. `var(--font-size-x)` 는 :root 에서 풀어 준다. */
function px(value: string): number {
  const reference = /^var\((--[a-z0-9-]+)\)$/.exec(value.trim());
  if (reference) return px(GLOBAL_ROOT[reference[1]]);
  const match = /^([\d.]+)px$/.exec(value.trim());
  if (match === null) throw new Error(`px 값이 아니에요: ${value}`);
  return Number(match[1]);
}

/** 폰 세로의 `--sb-u` 를 화면 폭(px)에서 계산한다 — `clamp(최소, N vw, 최대)`. */
function unitAt(width: number): number {
  const match = /^clamp\(([\d.]+)px,\s*([\d.]+)vw,\s*([\d.]+)px\)$/.exec(ruleOf('.root')['--sb-u']);
  if (match === null) throw new Error('--sb-u 가 clamp(px, vw, px) 꼴이 아니에요');
  const [min, vw, max] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return Math.min(max, Math.max(min, (width * vw) / 100));
}

/** `calc(N * var(--sb-u))` · `N dvh` · `var(--font-size-x)` 와 그 `min(…, …)` 을 화면 크기(px)에서 계산한다. */
function sizeAt(value: string, width: number, height = 844): number {
  const text = value.trim();
  const min = /^min\((.+)\)$/.exec(text);
  if (min !== null) return Math.min(...splitTop(min[1]).map((part) => sizeAt(part, width, height)));
  const times = /^calc\(([\d.]+) \* var\(--sb-u\)\)$/.exec(text);
  if (times !== null) return Number(times[1]) * unitAt(width);
  const dvh = /^([\d.]+)dvh$/.exec(text);
  return dvh === null ? px(text) : (Number(dvh[1]) * height) / 100;
}

/** 괄호 밖의 쉼표로만 나눈다. */
function splitTop(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < value.length; at += 1) {
    if (value[at] === '(') depth += 1;
    else if (value[at] === ')') depth -= 1;
    else if (value[at] === ',' && depth === 0) {
      parts.push(value.slice(start, at));
      start = at + 1;
    }
  }
  return [...parts, value.slice(start)];
}

describe('폰 세로 무대의 범위 — 가로 TV 화면은 건드리지 않는다', () => {
  it('질의는 코드가 쓰는 PORTRAIT_NARROW_QUERY 와 글자까지 같다 — 스타일과 화면 고르기가 어긋나지 않는다', () => {
    expect(PORTRAIT_BLOCKS).toHaveLength(1);
    expect(normalize(PORTRAIT.header)).toBe(`@media ${PORTRAIT_NARROW_QUERY}`);
  });

  it('덩어리 안의 모든 규칙은 모드 c(.page[data-sb-mode="c"]) 아래에서만 걸린다', () => {
    expect(RULES.length).toBeGreaterThan(20);
    for (const rule of RULES) {
      for (const selector of rule.header.split(',')) {
        expect(normalize(selector), selector).toMatch(/^\.page\[data-sb-mode="c"\] \./);
      }
    }
  });

  it('세로 규칙은 최상위에 새지 않는다 — 모드 속성을 읽는 규칙은 이 질의 덩어리 안에만 있다', () => {
    const leaked = TOP.filter((block) => block.header.includes('data-sb-mode') && block !== PORTRAIT);
    expect(leaked.map((block) => block.header)).toEqual([]);
  });

  it('무대 칸은 화면 폭에 갇힌다 — 자동 크기 칸이면 긴 글줄이 칸을 화면 밖으로 밀어 오른쪽이 잘린다', () => {
    expect(ruleOf('.root')['grid-template-columns']).toBe('minmax(0, 1fr)');
    expect(ruleOf('.stage')['inline-size']).toBe('100%');
  });

  it('--sb-u 는 :root 의 TV 값 그대로이고 세로에서만 덮는다', () => {
    expect(GLOBAL_ROOT['--sb-u']).toBe('min(0.8333vw, 1.4815vh)');
    expect(ruleOf('.root')['--sb-u']).toMatch(/^clamp\(/);
    expect(styleOf('.root')['--sb-u']).toBeUndefined();
  });
});

describe('폰 세로 글자 토큰 — :root 에서 u 로 풀려 있어 u 만 덮으면 따라오지 않는다', () => {
  const root = ruleOf('.root');
  const textTokens = Object.keys(GLOBAL_ROOT).filter((name) => /^--sb-text-/.test(name));

  it('--sb-text-* 는 하나도 빠짐없이 세로에서 다시 선언된다', () => {
    expect(textTokens.length).toBeGreaterThanOrEqual(5);
    for (const name of textTokens) expect(root[name], name).toBeDefined();
  });

  it('판 안 글자는 폭 320~600 어디서나 12px 이상이다', () => {
    for (const name of textTokens) {
      for (const width of [320, 390, 600]) {
        expect(sizeAt(root[name], width), `${name} @${width}`).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it('큰 점수는 390×844 에서 112px 이고, 키가 작은 664 에서도 84px 이상이며 시계·팀 이름보다 늘 크다', () => {
    expect(sizeAt(root['--sb-score-c'], 390, 844)).toBeCloseTo(112, 0);
    expect(sizeAt(root['--sb-score-c'], 390, 664)).toBeGreaterThanOrEqual(84);
    for (const [width, height] of [[320, 568], [390, 664], [390, 844], [600, 900]]) {
      const score = sizeAt(root['--sb-score-c'], width, height);
      expect(score, `@${width}x${height}`).toBeGreaterThan(sizeAt(root['--sb-clock-c'], width, height) * 2);
      expect(score, `@${width}x${height}`).toBeGreaterThan(sizeAt(root['--sb-team-c'], width, height) * 3);
    }
  });

  it('팀 이름은 키가 작아도 17px 바닥 위, 시계는 24px 이상이다', () => {
    for (const [width, height] of [[320, 568], [390, 664], [390, 844]]) {
      expect(sizeAt(root['--sb-team-c'], width, height), `team @${width}x${height}`).toBeGreaterThanOrEqual(17);
      expect(sizeAt(root['--sb-clock-c'], width, height), `clock @${width}x${height}`).toBeGreaterThanOrEqual(24);
    }
  });

  it('점수는 칸 폭에 맞춰 줄어든다 — 글자 폭 어림(--sb-score-em)으로 칸 폭(100cqw)을 나눈 값과 토큰 중 작은 쪽', () => {
    expect(ruleOf('.cScore')['font-size']).toBe('min(var(--sb-score-c), calc(100cqw / var(--sb-score-em, 3)))');
    expect(ruleOf('.cScoreCol')['container-type']).toBe('inline-size');
  });
});

describe('폰 세로 위 칸 — 팀 이름은 자기 점수 바로 위에 있다', () => {
  it('이름 둘은 첫 줄 양쪽에, 점수는 둘째 줄 전체 폭에 놓인다', () => {
    expect(ruleOf('.teamBox')['grid-row']).toBe('1');
    expect(ruleOf('.teamBox[data-team-box="home"]')['grid-column']).toBe('1');
    expect(ruleOf('.teamBox[data-team-box="away"]')['grid-column']).toBe('3');
    expect(ruleOf('.cScoreCol')['grid-row']).toBe('2');
    expect(ruleOf('.cScoreCol')['grid-column']).toBe('1 / -1');
  });

  it('점수의 두 숫자는 이름 칸과 같은 좌우 반칸 가운데에 온다', () => {
    const columns = 'minmax(0, 1fr) auto minmax(0, 1fr)';
    expect(ruleOf('.cVs')['grid-template-columns']).toBe(columns);
    expect(ruleOf('.cScore > .digits')['grid-template-columns']).toBe(columns);
    expect(ruleOf('.cScore > .digits > .digit')['text-align']).toBe('center');
  });

  it('두 이름은 같은 크기이고, 길면 자르기 전에 두 줄까지 쓴다', () => {
    for (const selector of ['.cTeam', '.cTeam[data-side="home"]']) {
      expect(ruleOf(selector)['font-size'], selector).toContain('--sb-fit-pair-em');
      expect(ruleOf(selector)['-webkit-line-clamp'], selector).toBe('2');
      expect(ruleOf(selector)['white-space'], selector).toBe('normal');
    }
    expect(sizeAt(ruleOf('.root')['--sb-team-c-min'], 320)).toBeGreaterThanOrEqual(15);
  });

  it('「골」 칩은 이름 바로 위에 얹히고, 키가 작은 폰에서는 그 자리를 미리 비워 둔다', () => {
    expect(ruleOf('.teamBox > .teamChip')['inset-block']).toBe('auto 100%');
    const short = Object.fromEntries(
      blocksOf(NESTED[0].body).map((rule) => [normalize(rule.header), Object.fromEntries(declarations(rule.body))]),
    );
    expect(short[`${SCOPE} .cVs`]['padding-block-start']).toBe('calc(0.75 * var(--sb-u))');
    expect(short[`${SCOPE} .teamBox > .teamChip`]['padding-block']).toBe('0');
  });

  it('점수가 없는 경기의 「vs」는 두 이름 사이에 온다', () => {
    expect(ruleOf('.cScoreNote')['grid-row']).toBe('1');
    expect(ruleOf('.cScoreNote')['grid-column']).toBe('2');
  });
});

describe('폰 세로 터치·표시', () => {
  it('머리의 두 버튼은 가로 TV 와 같은 44px 바닥을 그대로 쓰고, 세로 규칙이 이를 줄이지 않는다', () => {
    for (const selector of ['.fsButton', '.optButton']) {
      expect(styleOf(selector)['min-inline-size'], selector).toBe('var(--size-touch-min)');
      expect(styleOf(selector)['min-block-size'], selector).toBe('var(--size-touch-min)');
      const portrait = ruleOf(selector);
      expect(portrait['min-inline-size'], selector).toBeUndefined();
      expect(portrait['min-block-size'], selector).toBeUndefined();
      expect(portrait['inline-size'], selector).toBeUndefined();
      expect(portrait['block-size'], selector).toBeUndefined();
    }
    expect(TOUCH_MIN).toBe('44px');
  });

  it('표시 설정 메뉴 항목은 손가락 크기(44px)이고 메뉴는 머리 줄 안쪽에 갇힌다', () => {
    expect(ruleOf('.optItem')['min-block-size']).toBe('var(--size-touch-min)');
    expect(ruleOf('.optMenu')['inline-size']).toMatch(/^min\(calc\(22 \* var\(--sb-u\)\), 100%\)$/);
    expect(ruleOf('.head').position).toBe('relative');
    expect(ruleOf('.optWrap').position).toBe('static');
  });

  it('버튼 글자는 화면에서만 가리고 스크린 리더에는 남긴다 — display:none·visibility:hidden 이 아니다', () => {
    const label = ruleOf('.btnLabel');
    expect(label.display).toBeUndefined();
    expect(label.visibility).toBeUndefined();
    expect(label.position).toBe('absolute');
    expect(label['clip-path']).toBe('inset(50%)');
  });

  it('다른 구장 줄과 띠 칸의 「다음 일정」 줄만 늘 숨기고, 팀 기록 줄은 키가 작은 폰(760px 이하)에서만 숨긴다 — 득점자는 숨기지 않고 한 줄로 둔다', () => {
    const hiddenIn = (rules: ReturnType<typeof blocksOf>) =>
      rules
        .filter((rule) => declarations(rule.body).some(([name, value]) => name === 'display' && value === 'none'))
        .flatMap((rule) => rule.header.split(',').map(normalize))
        .sort();
    expect(hiddenIn(blocksOf(PORTRAIT.body))).toEqual([`${SCOPE} .cOthers`, `${SCOPE} .zoneRow`]);

    expect(NESTED.map((rule) => normalize(rule.header))).toEqual(['@media (max-height: 760px)']);
    expect(hiddenIn(blocksOf(NESTED[0].body))).toEqual([`${SCOPE} .matchMetaZone .teamMeta`]);
    // 위 칸은 overflow:hidden 이라 득점자가 줄바꿈하면 작은 폰에서 아래 줄이 잘린다 — 기본 한 줄 말줄임을 덮지 않는다
    expect(ruleOf('.metaZoneScorers')).toEqual({});
  });

  it('골·카드 띠는 줄어든 띠 칸 대신 아래 칸 바닥에 덮여 나오고, 눌림은 아래로 통과한다', () => {
    const slot = ruleOf('.bannerSlot');
    expect(slot['pointer-events']).toBe('none');
    expect(slot['block-size']).toBe('var(--sb-zone-h)');
    expect(ruleOf('.zone').overflow).toBe('visible');
  });
});
