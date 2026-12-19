import { describe, expect, it } from 'vitest';
import { GLOBALS, TOP, blocksOf, declarations, styleOf } from './scoreboard-css-source';

// 화면색의 값은 스타일시트에만 있다. 시험은 스타일시트의 토큰 사슬을 따라 실제 색을 풀고 WCAG 대비를 계산한다.

const STADIUM_HEADER = ':global(:root.dark) .root';

/** 같은 선택자(공백 정리)인 최상위 규칙들의 선언을 합친다 — 뒤 선언이 앞을 덮는다. */
function tokensOf(blocks: ReturnType<typeof blocksOf>, header: string): Record<string, string> {
  return Object.fromEntries(
    blocks.filter((block) => block.header.replace(/\s+/g, ' ') === header).flatMap((block) => declarations(block.body)),
  );
}

const GLOBAL_BLOCKS = blocksOf(GLOBALS);
const LIGHT_TOKENS = tokensOf(GLOBAL_BLOCKS, ':root');
const DARK_TOKENS = tokensOf(GLOBAL_BLOCKS, ':root.dark');
const STADIUM = tokensOf(TOP, STADIUM_HEADER);
const ROOT = styleOf('.root');

/** 이름 → 16진 색. `scope` 순서대로 찾고 `var(--x)` 는 같은 순서로 다시 푼다. */
function resolver(...scopes: Array<Record<string, string>>): (name: string) => string {
  const resolve = (name: string, seen: readonly string[]): string => {
    if (seen.includes(name)) throw new Error(`토큰이 돌고 돈다: ${[...seen, name].join(' → ')}`);
    const value = scopes.map((scope) => scope[name]).find((found) => found !== undefined);
    if (value === undefined) throw new Error(`정의를 찾을 수 없는 토큰: ${name}`);
    const reference = /^var\((--[a-z0-9-]+)\)$/.exec(value.trim());
    if (reference) return resolve(reference[1], [...seen, name]);
    if (!/^#[0-9a-f]{6}$/i.test(value.trim())) throw new Error(`16진 색이 아닌 값: ${name}: ${value}`);
    return value.trim().toLowerCase();
  };
  return (name) => resolve(name, []);
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const [red, green, blue] = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** `color: var(--x)` 한 줄에서 토큰 이름을 읽는다. */
function colorToken(selector: string, property = 'color'): string {
  const match = /^var\((--[a-z0-9-]+)\)$/.exec(styleOf(selector)[property] ?? '');
  if (match === null) throw new Error(`${selector} 의 ${property} 가 토큰이 아니에요`);
  return match[1];
}

describe('경기장 화면색(다크) — 점수·팀 이름 7:1, 보조 글자 4.5:1', () => {
  const color = resolver(STADIUM, DARK_TOKENS, LIGHT_TOKENS);
  const grounds = ['--bg', '--surface-soft'].map((name) => ({ name, hex: color(name) }));

  it('팀 이름·본문 글자와 점수는 바탕 · 회색 판 어디에서나 7:1 이상이다', () => {
    for (const { name, hex } of grounds) {
      expect(contrast(color('--text-strong'), hex), `--text-strong on ${name}`).toBeGreaterThanOrEqual(7);
      expect(contrast(color('--sb-score'), hex), `--sb-score on ${name}`).toBeGreaterThanOrEqual(7);
    }
  });

  it('보조 글자(본문·흐린 글자·회색 판 위 글자)는 바탕 · 회색 판 어디에서나 4.5:1 이상이다', () => {
    for (const token of ['--text-body', '--text-muted', '--sb-muted-on-soft']) {
      for (const { name, hex } of grounds) {
        expect(contrast(color(token), hex), `${token} on ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('바탕은 완전한 검정, 점수는 노랑이고 흰 글씨와 구분된다', () => {
    expect(color('--bg')).toBe('#000000');
    expect(color('--sb-score')).toBe(color('--yellow500'));
    expect(color('--sb-score')).not.toBe(color('--text-strong'));
  });

  it('판의 점수 세 곳이 이 토큰을 읽고, 토큰이 없으면 본문 글자색을 쓴다 — 토큰만 바꾸고 화면은 그대로인 일을 막는다', () => {
    for (const selector of ['.aScoreDigits', '.bScore', '.cScore']) {
      expect(styleOf(selector).color, selector).toBe('var(--sb-score, var(--text-strong))');
    }
  });
});

describe('경기장 화면색은 다크일 때만, 전광판 루트 안에서만 쓴다', () => {
  it('바탕·점수 토큰을 덮는 규칙은 html.dark 아래 .root 하나뿐이다', () => {
    expect(Object.keys(STADIUM).length).toBeGreaterThan(0);
    const overriding = TOP.filter((block) => declarations(block.body).some(([name]) => name === '--bg' || name === '--sb-score')).map(
      (block) => block.header.replace(/\s+/g, ' '),
    );
    expect(overriding).toEqual([STADIUM_HEADER]);
  });

  it('라이트 화면색의 점수는 본문 글자색 그대로라 노랑이 흰 바탕으로 새지 않는다(7:1 이상)', () => {
    expect(ROOT['--sb-score']).toBeUndefined();
    const color = resolver(ROOT, LIGHT_TOKENS);
    expect(contrast(color('--text-strong'), color('--bg'))).toBeGreaterThanOrEqual(7);
    expect(contrast(color('--text-strong'), color('--surface-soft'))).toBeGreaterThanOrEqual(7);
  });
});

describe('처음 열 때의 전체 화면 안내는 무대 안 어떤 겹침보다 위에 그려진다', () => {
  it('표시 설정 메뉴(z-index)는 무대 안에 갇히고, 안내는 무대 밖 형제로 그 위에 놓인다', () => {
    expect(styleOf('.stage').isolation).toBe('isolate');
    expect(Number(styleOf('.optMenu')['z-index'])).toBeGreaterThan(Number(styleOf('.fsGate')['z-index']));
    expect(styleOf('.fsGate').position).toBe('absolute');
  });
});

describe('처음 열 때의 TV 준비 화면 — 화면색(라이트·다크)과 상관없이 검정 위에서 같은 대비', () => {
  const color = resolver(LIGHT_TOKENS);
  const lastToken = (value: string | undefined) => /var\((--[a-z0-9-]+)\)\s*$/.exec(value ?? '')?.[1] ?? '';
  const black = color(colorToken('.fsGate', 'background'));
  const onBlack = (selector: string, property = 'color') => contrast(color(colorToken(selector, property)), black);

  it('바탕은 완전한 검정이다', () => {
    expect(black).toBe('#000000');
  });

  it('제목·단계·버튼 글자는 검정 위 7:1 이상, 보조 글자·경고·남은 시간 글자는 4.5:1 이상이다', () => {
    for (const selector of ['.fsGate', '.fsGateSteps > li', '.fsGateSkip']) {
      expect(onBlack(selector), selector).toBeGreaterThanOrEqual(7);
    }
    for (const selector of ['.fsGateEyebrow', '.fsGateStepNo', '.fsGateAlert', '.fsGateCountdown']) {
      expect(onBlack(selector), selector).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('큰 버튼 글자는 파란 바탕 위 4.5:1 이상이고, 파란 바탕·다른 버튼의 테두리·남은 시간 막대는 검정 위 3:1 이상이다', () => {
    expect(contrast(color(colorToken('.fsGateAction')), color(colorToken('.fsGateAction', 'background')))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(colorToken('.fsGateAction', 'background')), black)).toBeGreaterThanOrEqual(3);
    expect(contrast(color(lastToken(styleOf('.fsGateSkip').border)), black)).toBeGreaterThanOrEqual(3);
    expect(contrast(color(colorToken('.fsGateFill', 'background')), black)).toBeGreaterThanOrEqual(3);
    expect(contrast(color(colorToken('.fsGateFill', 'background')), color(colorToken('.fsGateTrack', 'background')))).toBeGreaterThanOrEqual(3);
  });

  it('고정 토큰만 쓴다 — 다크에서 뒤집히는 토큰이면 라이트 화면색에서 검정 위 글자가 사라진다', () => {
    const used = [
      ...['.fsGate', '.fsGateEyebrow', '.fsGateStepNo', '.fsGateAlert', '.fsGateCountdown', '.fsGateSkip', '.fsGateAction'].map((selector) => colorToken(selector)),
      ...['.fsGate', '.fsGateAction', '.fsGateFill', '.fsGateTrack'].map((selector) => colorToken(selector, 'background')),
      lastToken(styleOf('.fsGateSkip').border),
      lastToken(styleOf('.fsGateIcon').border),
      lastToken(styleOf('.fsGateSteps > li').border),
    ];
    expect(used).not.toContain('');
    for (const token of used) expect(DARK_TOKENS[token], token).toBeUndefined();
  });
});
