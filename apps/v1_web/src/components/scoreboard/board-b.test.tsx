import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it } from 'vitest';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { SB_TODAY_KST, makeEntry, makeLeagueEntry, makeScorer } from '@/test/msw/scoreboard-fixtures';
import { SB_NOW_MS } from '@/test/scoreboard-fake-clock';
import { BRecentStrip, BoardB } from './board-b';
import type { ClockAnchor } from './scoreboard-clock';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { boardFields } from './scoreboard-model';

const NOW = SB_NOW_MS; // 14:08:21 KST
const NEXT_WEEK = '2026-12-12';
const LAST_WEEK = '2026-11-29';

function kst(hour: number, minute = 0, date = SB_TODAY_KST): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + ((hour - 9) * 60 + minute) * 60_000).toISOString();
}

const side = (key: string, teamName: string) => ({ registrationId: `reg-${key}`, teamId: `team-${key}`, teamName });
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

/** `letter` 구장의 진행 중 경기. 구장 id 는 `field-a` 꼴. */
function liveAt(letter: string, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return makeEntry({
    fixtureId: `fx-${letter}`,
    fieldId: `field-${letter.toLowerCase()}`,
    fieldName: `${letter}구장`,
    status: 'live',
    score: { home: 2, away: 1, penalties: null },
    home: side(`${letter}h`, `${letter}홈`),
    away: side(`${letter}a`, `${letter}원정`),
    ...overrides,
  });
}

function scheduledAt(letter: string, hour: number, minute: number, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return liveAt(letter, {
    fixtureId: `fx-${letter}-${hour}${minute}`,
    status: 'scheduled',
    scoreStatus: 'unavailable',
    score: null,
    clock: null,
    scheduledAt: kst(hour, minute),
    home: side(`${letter}${hour}${minute}h`, `${letter}${hour}${minute}홈`),
    away: side(`${letter}${hour}${minute}a`, `${letter}${hour}${minute}원정`),
    ...overrides,
  });
}

function endedAt(letter: string, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return liveAt(letter, {
    fixtureId: `fx-${letter}-end`,
    status: 'ended',
    resultState: 'official',
    scoreStatus: 'official',
    score: { home: 3, away: 2, penalties: null },
    clock: null,
    scheduledAt: kst(13, 0),
    ...overrides,
  });
}

type Props = ComponentProps<typeof BoardB>;

function boardProps(entries: PublicScheduleEntry[], over: Partial<Props> = {}): Props {
  return {
    entries,
    kind: 'tournament',
    fields: boardFields(entries, SB_TODAY_KST),
    clocks: new Map(),
    nowMs: NOW,
    frozenAtMs: null,
    endedSeenAtMs: new Map(),
    startedAtMs: NOW,
    ...over,
  };
}

function renderB(entries: PublicScheduleEntry[], over: Partial<Props> = {}) {
  const props = boardProps(entries, over);
  const view = render(<BoardB {...props} />);
  return { ...view, at: (nowMs: number) => view.rerender(<BoardB {...props} nowMs={nowMs} />) };
}

const grid = () => document.querySelector('[data-sb-grid]') as HTMLElement;
const cells = () => [...document.querySelectorAll<HTMLElement>('[data-sb-cell]')];
const cellOf = (letter: string) => document.querySelector(`[data-field-id="field-${letter.toLowerCase()}"]`) as HTMLElement;
const liveFields = (count: number) => LETTERS.slice(0, count).map((letter) => liveAt(letter));

describe('BoardB 격자', () => {
  it.each([
    [1, '1', '1'],
    [2, '2', '1'],
    [4, '2', '2'],
    [5, '3', '2'],
    [6, '3', '2'],
  ])('구장 %i개는 %s열 %s행', (count, cols, rows) => {
    renderB(liveFields(count));

    expect(grid()).toHaveAttribute('data-cols', cols);
    expect(grid()).toHaveAttribute('data-rows', rows);
    expect(cells()).toHaveLength(count);
  });

  it('구장 7개면 3×2 로 한 쪽에 여섯 칸, 본문 위 오른쪽에 「1 / 2」 → 15초 뒤 「2 / 2」 와 남은 한 칸', () => {
    const view = renderB(liveFields(7));

    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(grid()).toHaveAttribute('data-cols', '3');
    expect(cells().map((cell) => cell.getAttribute('data-field-id'))).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((letter) => `field-${letter}`),
    );

    view.at(NOW + SCOREBOARD_TIMING.bPageMs);

    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(cells().map((cell) => cell.getAttribute('data-field-id'))).toEqual(['field-g']);
  });

  it('forcedPage 가 있으면 시간과 상관없이 그 쪽을 보인다', () => {
    renderB(liveFields(7), { forcedPage: 1 });

    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(cells()).toHaveLength(1);
  });

  it('쪽이 하나뿐이면 쪽 표시를 그리지 않는다', () => {
    renderB(liveFields(6));

    expect(document.querySelector('[data-sb-pager]')).toBeNull();
  });

  it('오늘 경기가 없는 구장은 칸이 없다 — 지난주에만 쓴 경기장', () => {
    const entries = [
      makeLeagueEntry({ fixtureId: 'lg-today', status: 'live' }),
      makeLeagueEntry({
        fixtureId: 'lg-last-week',
        status: 'ended',
        fieldId: 'field-seongsu',
        fieldName: '성수 풋살장',
        scheduledAt: kst(10, 0, LAST_WEEK),
      }),
    ];
    renderB(entries);

    expect(grid()).toHaveAttribute('data-cols', '1');
    expect(cells()).toHaveLength(1);
    expect(document.body).not.toHaveTextContent('성수 풋살장');
  });

  it('오늘 구장이 하나도 없으면(확정을 기다리는 지난 경기만 남음) 빈 격자 대신 「모든 경기가 끝났어요」', () => {
    renderB([endedAt('A', { resultState: 'pending', scoreStatus: 'pending', scheduledAt: kst(10, 0, LAST_WEEK) })]);

    expect(screen.getByRole('heading', { name: '모든 경기가 끝났어요' })).toBeInTheDocument();
    expect(document.querySelector('[data-sb-empty]')).toHaveAttribute('data-placement', 'stage');
    expect(grid()).toBeNull();
  });

  it('구장이 정해지지 않은 오늘 경기는 「구장 미정」 칸으로 보인다', () => {
    renderB([liveAt('A'), liveAt('B', { fixtureId: 'fx-none', fieldId: null, fieldName: null })]);

    expect(cells().map((cell) => cell.getAttribute('data-field-id'))).toEqual(['field-a', null]);
    expect(screen.getByRole('article', { name: '구장 미정' })).toBeInTheDocument();
  });
});

describe('BoardB 칸', () => {
  it('진행 중 칸 — 구장 · 경기 이름 · 칩 · 두 팀 · 점수 · 시계 · 다음 경기', () => {
    const clocks = new Map<string, ClockAnchor>([['fx-A', { periodNumber: 2, elapsedMs: 12 * 60_000 + 34_000, isPaused: false, anchoredAtMs: NOW }]]);
    renderB([liveAt('A'), scheduledAt('A', 14, 30), scheduledAt('A', 14, 55)], { clocks });

    const cell = cellOf('A');
    expect(within(cell).getByRole('heading', { name: 'A구장' })).toBeInTheDocument();
    expect(cell).toHaveTextContent('A조');
    expect(cell).toHaveAttribute('data-fixture-id', 'fx-A');
    expect(within(cell).getByText('경기 중')).toBeInTheDocument();
    expect(within(cell).getByText('A홈')).toBeInTheDocument();
    expect(within(cell).getByText('A원정')).toBeInTheDocument();
    expect(within(cell).getByRole('img', { name: '2 대 1' })).toBeInTheDocument();
    expect(cell).toHaveTextContent('후반 12:34');
    expect(cell).toHaveTextContent('다음 14:30 A1430홈 vs A1430원정');
    expect(cell).not.toHaveTextContent('A1455홈');
  });

  it('곧 시작 칸 — 시작 시각을 크게, 다음 줄은 그다음 경기', () => {
    renderB([scheduledAt('C', 14, 20), scheduledAt('C', 14, 45)]);

    const cell = cellOf('C');
    expect(cell).toHaveTextContent('곧 시작 14:20');
    expect(within(cell).getByText('vs')).toBeInTheDocument();
    expect(cell).toHaveAttribute('data-fixture-id', 'fx-C-1420');
    expect(cell).toHaveTextContent('다음 14:45 C1445홈 vs C1445원정');
    expect(cell).not.toHaveTextContent('다음 14:20');
  });

  it('방금 끝난 경기는 결과와 칩, 60초가 지나면 다음 경기로 넘어간다', () => {
    const entries = [endedAt('D'), scheduledAt('D', 14, 40)];
    const view = renderB(entries, { endedSeenAtMs: new Map([['fx-D-end', NOW - 10_000]]) });

    expect(within(cellOf('D')).getByRole('img', { name: '3 대 2' })).toBeInTheDocument();
    expect(within(cellOf('D')).getByText('경기 끝')).toBeInTheDocument();

    view.at(NOW + SCOREBOARD_TIMING.resultHoldMs);

    expect(within(cellOf('D')).queryByRole('img')).not.toBeInTheDocument();
    expect(cellOf('D')).toHaveTextContent('곧 시작 14:40');
  });

  it('오늘 경기가 모두 끝난 구장은 마지막 경기 결과를 남긴다', () => {
    renderB([endedAt('D'), liveAt('E')]);

    expect(within(cellOf('D')).getByRole('img', { name: '3 대 2' })).toBeInTheDocument();
    expect(cellOf('D')).not.toHaveTextContent('다음');
  });

  it('결과 확인 중 칩과 몰수 사유', () => {
    renderB([endedAt('D', { resultState: 'pending', scoreStatus: 'pending', outcome: { reason: 'FORFEIT', note: '기권' } })], {
      endedSeenAtMs: new Map([['fx-D-end', NOW - 1_000]]),
    });

    expect(within(cellOf('D')).getByText('결과 확인 중')).toBeInTheDocument();
    expect(cellOf('D')).toHaveTextContent('몰수');
  });

  it('진행 중 점수가 비공개면 점수 자리에 「경기 중」 만 둔다', () => {
    renderB([liveAt('A', { scoreStatus: 'unavailable', score: null, clock: null })]);

    expect(within(cellOf('A')).queryByRole('img')).not.toBeInTheDocument();
    expect(cellOf('A').querySelector('[data-sb-score-note]')).toHaveTextContent('경기 중');
  });

  it('다음 줄은 오늘 경기만 — 다음 주 경기는 올리지 않는다', () => {
    renderB([liveAt('A'), scheduledAt('A', 10, 0, { fixtureId: 'fx-A-next-week', scheduledAt: kst(10, 0, NEXT_WEEK) })]);

    expect(cellOf('A')).not.toHaveTextContent('다음');
  });

  it('구장이 하나뿐인 1×1 화면은 단일 경기 밀도(density=a)로 팀 파울 체크바와 득점자를 함께 보여 준다', () => {
    renderB([
      liveAt('A', {
        teamFouls: { periodNumber: 1, home: 2, away: 1, threshold: 5 },
        scorers: [
          makeScorer({ side: 'home', participantName: '김민수', jerseyNumber: 10, period: 1, clockMs: 7 * 60_000 }),
          makeScorer({ side: 'away', participantName: '박지훈', jerseyNumber: 7, period: 1, clockMs: 9 * 60_000 }),
        ],
      }),
    ]);

    const cell = cellOf('A');
    expect(cell).toHaveAttribute('data-single', 'true');
    const metaZone = cell.querySelector('[data-density="a"]');
    expect(metaZone).not.toBeNull();
    expect(within(cell).getByRole('img', { name: 'A홈 팀 파울 2개, 기준 5개' })).toBeInTheDocument();
    expect(cell.querySelectorAll('[data-filled]')).toHaveLength(10);
    expect(cell).toHaveTextContent('10번 김민수 7′');
    expect(cell).toHaveTextContent('7번 박지훈 9′');
  });

  it('2열 구장 격자에서도 density=b 팀 파울 체크바를 렌더링하고, 5구장(3열)은 data-cols="3" 으로 메타 구역을 CSS 로 숨긴다', () => {
    const { container, unmount } = renderB([
      liveAt('A', { teamFouls: { periodNumber: 1, home: 3, away: 1, threshold: 5 } }),
      liveAt('B', { teamFouls: { periodNumber: 1, home: 2, away: 4, threshold: 5 } }),
    ]);

    const grid2 = container.querySelector('[data-cols]');
    expect(grid2).toHaveAttribute('data-cols', '2');
    const cellA = cellOf('A');
    expect(cellA.querySelector('[data-density="b"]')).not.toBeNull();
    expect(cellA.querySelectorAll('[data-filled]')).toHaveLength(10);
    unmount();

    const { container: container3 } = renderB([
      liveAt('A', { teamFouls: { periodNumber: 1, home: 1, away: 0, threshold: 5 } }),
      liveAt('B'),
      liveAt('C'),
      liveAt('D'),
      liveAt('E'),
    ]);
    expect(container3.querySelector('[data-cols]')).toHaveAttribute('data-cols', '3');
  });
});

describe('BRecentStrip', () => {
  const entries = [
    endedAt('A', { fixtureId: 'e1', scheduledAt: kst(10) }),
    endedAt('B', { fixtureId: 'e2', scheduledAt: kst(11) }),
    endedAt('C', { fixtureId: 'e3', scheduledAt: kst(12), resultState: 'pending', scoreStatus: 'pending' }),
    endedAt('D', { fixtureId: 'e4', scheduledAt: kst(13) }),
    liveAt('E'),
  ];
  const seen = new Map([
    ['e1', NOW - 400_000],
    ['e2', NOW - 300_000],
    ['e3', NOW - 100_000],
    ['e4', NOW - 200_000],
  ]);

  it('방금 끝난 경기 최근 세 개를 띠 칸에 — 구장 · 두 팀 · 점수 · 칩', () => {
    const { container } = render(<BRecentStrip entries={entries} endedSeenAtMs={seen} />);

    const items = [...container.querySelectorAll('[data-sb-recent-item]')];
    expect(items.map((item) => item.getAttribute('data-fixture-id'))).toEqual(['e3', 'e4', 'e2']);
    expect(container).toHaveTextContent('방금 끝난 경기');
    expect(items[0]).toHaveTextContent('C구장');
    expect(items[0]).toHaveTextContent('C홈');
    expect(items[0]).toHaveTextContent('C원정');
    expect(within(items[0] as HTMLElement).getByRole('img', { name: '3 대 2' })).toBeInTheDocument();
    expect(items[0]).toHaveTextContent('결과 확인 중');
    expect(items[1]).toHaveTextContent('경기 끝');
  });

  it('판 본문에는 방금 끝난 경기 줄이 없다', () => {
    renderB(entries, { endedSeenAtMs: seen });

    expect(document.body).not.toHaveTextContent('방금 끝난 경기');
  });

  it('끝나는 것을 본 경기가 없으면 아무것도 그리지 않는다', () => {
    const { container } = render(<BRecentStrip entries={entries} endedSeenAtMs={new Map()} />);

    expect(container).toBeEmptyDOMElement();
  });
});
