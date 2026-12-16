import { describe, expect, it } from 'vitest';
import { SCOREBOARD_LAYOUT } from './scoreboard-constants';
import { GLOBALS, styleOf } from './scoreboard-css-source';
import { standingsDensity, standingsLoad } from './scoreboard-model';

// jsdom 은 레이아웃을 계산하지 않는다. 판 안에 들어가는지는 스타일시트의 u 값으로 셈하고,
// 실제 글자 줄 높이와 맞는지는 실제 브라우저에서만 확인된다(1920×1080·1280×720).

/** `calc(N * var(--sb-u))` · `var(--sb-u)` · `var(--sb-이름)` 을 u 의 배수로 읽는다. */
function inU(value: string | undefined): number {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (text === 'var(--sb-u)') return 1;
  const calc = /^calc\( ?([\d.]+) ?\* ?var\(--sb-u\) ?\)$/.exec(text);
  if (calc) return Number(calc[1]);
  const token = /^var\((--sb-[a-z0-9-]+)\)$/.exec(text);
  const definition = token === null ? null : new RegExp(`${token[1]}:\\s*([^;]+);`).exec(GLOBALS);
  if (definition) return inU(definition[1]);
  throw new Error(`u 의 배수로 읽을 수 없는 값: "${value}"`);
}

/** Tailwind preflight 의 `html { line-height: 1.5 }` — 줄 높이를 따로 정하지 않은 글자가 물려받는다. */
const INHERITED_LINE_HEIGHT = 1.5;
/** 전광판이 지원하는 가장 작은 화면 폭(스펙 §13). 이때 1px 테두리가 u 로는 가장 크다. */
const SMALLEST_STAGE_PX = 1280;
const BORDER_U = 1 / (SMALLEST_STAGE_PX / 120);
/** 글자체마다 다른 줄 반올림을 받아 주는 여유 */
const SLACK_U = 0.5;

function lineHeightOf(selector: string): number {
  const value = styleOf(selector)['line-height'];
  return value === undefined ? INHERITED_LINE_HEIGHT : Number(value);
}

/** 한 칸 글자의 줄 높이(u) */
function lineU(selector: string, fontSizeSelector = selector): number {
  return inU(styleOf(fontSizeSelector)['font-size']) * lineHeightOf(selector);
}

/** 무대 본문 칸(머리 · 틈 · 본문 · 틈 · 띠 칸 · 바닥 중 본문)의 높이(u) */
function stageBodyU(): number {
  const rows = (styleOf('.stage')['grid-template-rows'] ?? '').replace(/\s+/g, ' ').replace(/minmax\([^)]*\)/, '');
  const fixed = [...rows.matchAll(/calc\([^()]*var\(--sb-u\) ?\)|var\(--sb-[a-z0-9-]+\)/g)].map((match) => inU(match[0]));
  return inU(styleOf('.stage')['block-size']) - fixed.reduce((sum, value) => sum + value, 0);
}

/** 순위 쪽(머리 다음 화면 배지·안내 줄이 있는 가장 빡빡한 경우)에서 순위표 행에 줄 수 있는 높이(u) */
function rowsBudgetU(): number {
  const panelPadding = 2 * inU(styleOf('.cPanel')['padding-block']);
  const head = lineU('.cPanelTitle');
  const headNext =
    inU(styleOf('.cHeadNext')['margin-block-start']) +
    2 * inU(styleOf('.cHeadNext')['padding-block']) +
    lineU('.cHeadNext');
  const tableTop = inU(styleOf('.cTable')['margin-block-start']);
  const thead = 2 * inU(styleOf('.cTable th')['padding-block']) + inU(styleOf('.cTable th')['font-size']) * lineHeightOf('.cTable') + BORDER_U;
  const note = inU(styleOf('.cNote')['padding-block-start']) + lineU('.cNote');
  return stageBodyU() - panelPadding - head - headNext - tableTop - thead - note;
}

function rowU(density: 'roomy' | 'normal' | 'dense'): number {
  const table = `.cTable[data-density="${density}"]`;
  const font = inU(styleOf(table)['font-size']);
  return font * lineHeightOf('.cTable') + 2 * inU(styleOf(`${table} td`)['padding-block']) + BORDER_U;
}

/** 경기 중 칩이 이름 아래 줄을 쓰는 행의 높이(u). 이름 줄은 단계의 글자 크기(이름 칸이 글자를 줄이는 경우의 윗한계)로 잡는다. */
function liveRowU(density: 'roomy' | 'normal' | 'dense'): number {
  const table = `.cTable[data-density="${density}"]`;
  const lineHeight = lineHeightOf('.cTable');
  const font = inU(styleOf(table)['font-size']);
  const stack =
    font * lineHeight +
    inU(styleOf('.cTeamCell').gap) +
    inU(styleOf('.cRowChip')['font-size']) * lineHeight +
    2 * inU(styleOf('.cTeamCell .cRowChip')['padding-block']);
  return Math.max(font * lineHeight, stack) + 2 * inU(styleOf(`${table} td`)['padding-block']) + BORDER_U;
}

describe('전광판 순위표 — 한 쪽 최대 행이 안내 줄과 함께 판 안에 들어간다', () => {
  const TIERS = [
    ['roomy', SCOREBOARD_LAYOUT.standingsRoomyRows],
    ['normal', SCOREBOARD_LAYOUT.standingsNormalRows],
    ['dense', SCOREBOARD_LAYOUT.standingsDenseRows],
  ] as const;

  it('단계마다 그 단계의 최대 행 수가 쓸 수 있는 높이 안에 든다(진출선 행의 2px 테두리·여유 포함)', () => {
    const budget = rowsBudgetU();

    expect(budget).toBeGreaterThan(0);
    for (const [density, maxRows] of TIERS) {
      expect(maxRows * rowU(density) + BORDER_U + SLACK_U, `${density} ${maxRows}행`).toBeLessThanOrEqual(budget);
    }
  });

  it('무게(행 수 + 경기 중 행 × 가중치)가 10 이하인 어떤 행 수·경기 중 행 수 조합도 그 조합이 고르는 단계의 높이로 판 안에 든다 — 쪽 나눔이 만드는 모든 쪽', () => {
    const budget = rowsBudgetU();
    const maxLoad = SCOREBOARD_LAYOUT.standingsDenseRows;

    for (let rows = 1; rows <= maxLoad; rows += 1) {
      for (let live = 0; live <= rows; live += 1) {
        if (standingsLoad(rows, live) > maxLoad) continue;
        const tier = standingsDensity(rows, live);
        const height = (rows - live) * rowU(tier) + live * liveRowU(tier);
        expect(height + BORDER_U + SLACK_U, `${rows}행 중 ${live}행 경기 중(${tier})`).toBeLessThanOrEqual(budget);
      }
    }
  });

  it('행이 많은 단계일수록 행이 낮다 — 단계를 넘을 때 표가 커지지 않는다', () => {
    expect(rowU('roomy')).toBeGreaterThan(rowU('normal'));
    expect(rowU('normal')).toBeGreaterThan(rowU('dense'));
  });

  it('표를 가두는 칸이 남는 높이를 받고 안내 줄은 제 높이만 가져, 표가 넘쳐도 안내 줄이 밀려나지 않는다', () => {
    expect(styleOf('.cTableWrap')).toMatchObject({ flex: '1 1 0', 'min-block-size': '0', overflow: 'hidden' });
    expect(styleOf('.cNote').flex).toBe('0 0 auto');
  });
});

describe('전광판 머리 줄 — 전체 화면 버튼은 시계와 겹치지 않는 자리에 있다', () => {
  it('버튼은 흐름 안에 놓인다 — 절대·고정 배치로 시계 위에 떠 있지 않고, 44px 터치 크기를 지킨다', () => {
    const button = styleOf('.fsButton');

    expect(button.position).toBeUndefined();
    expect(button['min-inline-size']).toBe('var(--size-touch-min)');
    expect(button['min-block-size']).toBe('var(--size-touch-min)');
  });

  it('시계와 버튼은 오른쪽 묶음 하나로 머리 줄 끝에 붙고, 왼쪽 이름·장소가 줄어들어 자리를 낸다', () => {
    expect(styleOf('.headAside')).toMatchObject({ display: 'flex', flex: '0 0 auto', 'margin-inline-start': 'auto' });
    expect(styleOf('.now')['margin-inline-start']).toBeUndefined();
    expect(styleOf('.title')).toMatchObject({ flex: '0 1 auto', 'min-inline-size': '0' });
    expect(styleOf('.place')).toMatchObject({ flex: '0 1 auto', 'min-inline-size': '0' });
  });
});

describe('전광판 결선 대진 카드와 오른쪽 머리 배지 — 넘침·겹침 방지', () => {
  it('결선 카드는 안쪽 줄이 넘치지 않고 진행 중 점 자리가 점수 오른쪽 여백을 비워 둔다', () => {
    expect(styleOf('.cCard')).toMatchObject({ position: 'relative', 'min-inline-size': '0', overflow: 'hidden' });
    expect(styleOf('.cCardSide')['min-inline-size']).toBe('0');
    expect(styleOf('.cCard[data-state="live"]')['padding-inline-end']).toBe('calc(1.75 * var(--sb-u))');
    expect(styleOf('.cCardLiveDot')).toMatchObject({ position: 'absolute', 'border-radius': 'var(--radius-circle)' });
  });

  it('오른쪽 머리 다음 화면 배지는 한 줄 말줄임으로 길어도 판 밖으로 넘치지 않는다', () => {
    expect(styleOf('.cHeadNext')).toMatchObject({
      'min-inline-size': '0',
      overflow: 'hidden',
      'text-overflow': 'ellipsis',
      'white-space': 'nowrap',
    });
    expect(styleOf('.cRot')).toEqual({});
    expect(styleOf('.cTimer')).toEqual({});
  });

  it('결선 대진 연결선 SVG 층은 .cBracket 상대 좌표 안에서 카드(.cBracketCol) 아래에 깔리고 포인터를 막지 않는다', () => {
    expect(styleOf('.cBracket').position).toBe('relative');
    expect(styleOf('.cBracketCol')).toMatchObject({ position: 'relative', 'z-index': '1' });
    expect(styleOf('.cBracketLines')).toMatchObject({
      position: 'absolute',
      inset: '0',
      'z-index': '0',
      'pointer-events': 'none',
    });
  });
});
