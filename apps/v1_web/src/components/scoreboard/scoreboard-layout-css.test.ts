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

describe('전광판 A·B 본문 세로 예산 — 2줄 팀명·하단 정보·득점자가 본문 높이(45.25u) 안에 든다', () => {
  function metaZoneAWithScorersU(): number {
    const zoneTop =
      inU(styleOf('.matchMetaZone[data-density="a"]')['margin-block-start']) +
      inU(styleOf('.matchMetaZone[data-density="a"]')['padding-block-start']) +
      BORDER_U;
    const teamMeta =
      lineU('.teamMetaStanding') +
      inU(styleOf('.teamMeta').gap) +
      lineU('.foulText');
    const scorers =
      inU(styleOf('.metaZoneCol').gap) +
      inU(styleOf('.aScorers')['margin-block-start']) +
      inU(styleOf('.aScorers')['max-block-size']);
    return zoneTop + teamMeta + scorers;
  }

  it('한 구장 크게(A)는 2줄 팀명·시계·순위·파울·득점자 3줄을 모두 표시해도 45.25u 본문을 넘지 않는다', () => {
    const head =
      2 * inU(styleOf('.chip')['padding-block']) +
      inU(styleOf('.aHead [data-sb-chip]')['font-size']) * INHERITED_LINE_HEIGHT +
      inU(styleOf('.aHead').gap) +
      lineU('.aStage');
    const twoLineTeam =
      2 * inU('var(--sb-team-a)') * lineHeightOf('.aTeam') +
      2 * inU(styleOf('.aSide')['padding-block']);
    const score = inU(styleOf('.aScoreDigits')['font-size']) * lineHeightOf('.aScoreDigits');
    const vs = inU(styleOf('.aVs')['margin-block-start']) + Math.max(score, twoLineTeam);
    const clock =
      inU(styleOf('.aClock')['margin-block-start']) +
      inU(styleOf('.aClockText, .aWhen')['font-size']) * lineHeightOf('.aClockText, .aWhen');

    expect(styleOf('.aTeam')['font-size']).toContain('var(--sb-team-a)');
    expect(styleOf('.aScorers').overflow).toBe('hidden');
    expect(head + vs + clock + metaZoneAWithScorersU() + SLACK_U).toBeLessThanOrEqual(stageBodyU());
  });

  it('단일 구장 1×1 B 칸은 확대 점수·승부차기·2줄 팀명·시계·A 밀도 하단 정보·득점자·다음 경기 줄이 모두 45.25u 안에 든다', () => {
    const padding = 2 * inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bCell')['padding-block']);
    const head = lineU('.bField', '.bGrid[data-cols="1"][data-rows="1"] .bField');
    const penalties =
      inU(styleOf('.cScoreCol, .bScoreCol').gap) +
      inU(styleOf('.bScoreCol .penalties')['font-size']) * lineHeightOf('.penalties');
    const score =
      inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bScore')['font-size']) * lineHeightOf('.bScore') + penalties;
    const twoLineTeam =
      2 *
      inU('var(--sb-team-b-single)') *
      lineHeightOf('.bGrid[data-cols="1"][data-rows="1"] .bTeam');
    const state = Math.max(
      inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bState')['min-block-size']),
      inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bState')['font-size']) * lineHeightOf('.bState'),
    );
    const next =
      inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bNext')['margin-block-start']) +
      inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bNext')['padding-block-start']) +
      BORDER_U +
      Math.max(
        inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bNext')['min-block-size']),
        inU(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bNext')['font-size']) * lineHeightOf('.bNext'),
      );

    expect(styleOf('.bGrid[data-cols="1"][data-rows="1"] .bTeam')['font-size']).toContain('var(--sb-team-b-single)');
    expect(padding + head + Math.max(score, twoLineTeam) + state + metaZoneAWithScorersU() + next + SLACK_U).toBeLessThanOrEqual(
      stageBodyU(),
    );
  });

  it('2×2 구장 격자 칸도 승부차기 줄·2줄 팀명·파울 체크바·다음 경기 줄이 한 행 높이(21.875u) 안에 들고, 3열 격자는 메타 구역을 숨긴다', () => {
    const cellBudget = (stageBodyU() - inU(styleOf('.bGrid').gap)) / 2;
    const padding = 2 * inU(styleOf('.bGrid[data-rows="2"] .bCell')['padding-block']);
    const head = lineU('.bField');
    const penalties =
      inU(styleOf('.cScoreCol, .bScoreCol').gap) +
      inU(styleOf('.bScoreCol .penalties')['font-size']) * lineHeightOf('.penalties');
    const score = inU(styleOf('.bGrid[data-rows="2"] .bScore')['font-size']) * lineHeightOf('.bScore') + penalties;
    const twoLineTeam = 2 * inU('var(--sb-team-b-2row)') * lineHeightOf('.bTeam');
    const state = Math.max(
      inU(styleOf('.bState')['min-block-size']),
      inU(styleOf('.bGrid[data-rows="2"] .bState')['font-size']) * lineHeightOf('.bState'),
    );
    const metaB =
      inU(styleOf('.matchMetaZone[data-density="b"]')['margin-block-start']) +
      inU(styleOf('.matchMetaZone[data-density="b"]')['padding-block-start']) +
      BORDER_U +
      Math.max(
        inU(styleOf('.teamMeta[data-density="b"] .teamMetaStanding')['font-size']) * lineHeightOf('.teamMetaStanding'),
        inU(styleOf('.teamMeta[data-density="b"] .foulText')['font-size']) * lineHeightOf('.foulText'),
      );
    const next =
      inU(styleOf('.bNext')['margin-block-start']) +
      inU(styleOf('.bNext')['padding-block-start']) +
      BORDER_U +
      Math.max(inU(styleOf('.bNext')['min-block-size']), lineU('.bNext'));

    expect(styleOf('.bGrid[data-rows="2"] .bTeam')['font-size']).toContain('var(--sb-team-b-2row)');
    expect(padding + head + Math.max(score, twoLineTeam) + state + metaB + next + SLACK_U).toBeLessThanOrEqual(cellBudget);
    expect(styleOf('.bGrid[data-cols="3"] .matchMetaZone').display).toBe('none');
  });

  it('진행판(C) 왼쪽 판은 1구장(확대 크기)과 다구장(다른 구장 3줄 + 외 N곳) 모두 2줄 팀명·승부차기·시계·메타·득점자가 45.25u 안에 든다', () => {
    const panelPadding = 2 * inU(styleOf('.cPanel')['padding-block']);
    const panelHead = lineU('.cPanelTitle');
    const penalties =
      inU(styleOf('.cScoreCol, .bScoreCol').gap) +
      inU(styleOf('.penalties')['font-size']) * lineHeightOf('.penalties');
    const metaC =
      inU(styleOf('.matchMetaZone[data-density="c"]')['margin-block-start']) +
      inU(styleOf('.matchMetaZone[data-density="c"]')['padding-block-start']) +
      BORDER_U +
      inU(styleOf('.teamMeta[data-density="c"] .teamMetaStanding')['font-size']) * lineHeightOf('.teamMetaStanding') +
      inU(styleOf('.teamMeta').gap) +
      inU(styleOf('.teamMeta[data-density="c"] .foulText')['font-size']) * lineHeightOf('.foulText') +
      inU(styleOf('.metaZoneCol').gap) +
      lineU('.metaZoneScorers');

    // 1구장 진행판 (cOthers 없음)
    const singleScore = inU(styleOf('.cScore')['font-size']) * lineHeightOf('.cScore') + penalties;
    const singleTeam = 2 * inU('var(--sb-team-c)') * lineHeightOf('.cTeam');
    const singleClock = inU(styleOf('.cClock')['margin-block-start']) + lineU('.cClock');
    expect(panelPadding + panelHead + Math.max(singleScore, singleTeam) + singleClock + metaC + SLACK_U).toBeLessThanOrEqual(
      stageBodyU(),
    );

    // 다구장 진행판 (data-has-others="true": 다른 구장 3줄 + 외 N곳)
    const multiScore =
      inU(styleOf('.cPanel[data-has-others="true"] .cScore')['font-size']) * lineHeightOf('.cScore') + penalties;
    const multiTeam =
      2 * inU('var(--sb-team-c-multi)') * lineHeightOf('.cPanel[data-has-others="true"] .cTeam');
    const multiClock =
      inU(styleOf('.cPanel[data-has-others="true"] .cClock')['margin-block-start']) +
      inU(styleOf('.cPanel[data-has-others="true"] .cClock')['font-size']) * lineHeightOf('.cClock');
    const otherRow = 2 * inU(styleOf('.cOther')['padding-block']) + lineU('.cOther');
    const othersMore = 2 * inU(styleOf('.cOthersMore')['padding-block']) + lineU('.cOthersMore');
    const others =
      inU(styleOf('.cOthers')['padding-block-start']) +
      BORDER_U +
      SCOREBOARD_LAYOUT.otherFieldsMax * otherRow +
      othersMore;

    expect(styleOf('.cPanel[data-has-others="true"] .cTeam')['font-size']).toContain('var(--sb-team-c-multi)');
    expect(panelPadding + panelHead + Math.max(multiScore, multiTeam) + multiClock + metaC + others + SLACK_U).toBeLessThanOrEqual(
      stageBodyU(),
    );
  });
});
