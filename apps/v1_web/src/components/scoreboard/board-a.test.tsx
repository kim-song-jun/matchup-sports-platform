import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it } from 'vitest';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import {
  SB_TODAY_KST,
  makeEntry,
  makeLeagueEntry,
  makeScorer,
} from '@/test/msw/scoreboard-fixtures';
import { SB_NOW_MS } from '@/test/scoreboard-fake-clock';
import { ANextStrip, BoardA } from './board-a';
import type { ClockAnchor } from './scoreboard-clock';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { buildFieldList, resolveField } from './scoreboard-model';

const NOW = SB_NOW_MS; // 14:08:21 KST
const NEXT_WEEK = '2026-12-12';
const LAST_WEEK = '2026-11-29';
const FIELD_A = { id: 'field-a', name: 'A구장' };

function kst(hour: number, minute = 0, date = SB_TODAY_KST): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + ((hour - 9) * 60 + minute) * 60_000).toISOString();
}

const side = (key: string, teamName: string) => ({ registrationId: `reg-${key}`, teamId: `team-${key}`, teamName });

const live = (overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({
    fixtureId: 'fx-live',
    status: 'live',
    score: { home: 2, away: 1, penalties: null },
    home: side('h', '합정 FS'),
    away: side('a', '연남 SC'),
    ...overrides,
  });

const scheduled = (id: string, hour: number, minute: number, overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({
    fixtureId: id,
    status: 'scheduled',
    scoreStatus: 'unavailable',
    score: null,
    clock: null,
    scheduledAt: kst(hour, minute),
    home: side(`${id}-h`, `${id}홈`),
    away: side(`${id}-a`, `${id}원정`),
    ...overrides,
  });

const ended = (overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({
    fixtureId: 'fx-end',
    status: 'ended',
    resultState: 'official',
    scoreStatus: 'official',
    score: { home: 3, away: 2, penalties: null },
    clock: null,
    scheduledAt: kst(13, 0),
    ...overrides,
  });

type Props = ComponentProps<typeof BoardA>;

function props(over: Partial<Props> = {}): Props {
  return {
    entries: [],
    field: FIELD_A,
    kind: 'tournament',
    clocks: new Map(),
    nowMs: NOW,
    frozenAtMs: null,
    endedSeenAtMs: new Map(),
    todayKst: SB_TODAY_KST,
    ...over,
  };
}

function renderA(over: Partial<Props> = {}) {
  const base = props(over);
  const view = render(<BoardA {...base} />);
  return { ...view, at: (nowMs: number) => view.rerender(<BoardA {...base} nowMs={nowMs} />) };
}

const board = () => document.querySelector('[data-sb-board="a"]') as HTMLElement;

describe('BoardA', () => {
  describe('진행 중인 경기', () => {
    const entries = [
      live({
        scorers: [
          makeScorer({ participantName: '김민수', jerseyNumber: 10, period: 1, clockMs: 12 * 60_000 }),
          makeScorer({ participantName: '박도윤', jerseyNumber: 9, period: 2, clockMs: 4 * 60_000, ownGoal: true }),
          makeScorer({ side: 'away', participantName: '이서준', jerseyNumber: 7, period: 1, clockMs: 8 * 60_000 }),
        ],
      }),
      live({
        fixtureId: 'fx-other-field',
        fieldId: 'field-b',
        fieldName: 'B구장',
        home: side('oh', '다른홈'),
        away: side('oa', '다른원정'),
      }),
      scheduled('next-1', 14, 30),
      scheduled('next-2', 14, 55),
      scheduled('next-3', 15, 20),
    ];

    it('그 구장 경기만 크게 — 득점자 줄에 번호·이름·분, 자책은 따로 적는다', () => {
      renderA({ entries });

      const home = board().querySelector('div[data-side="home"]') as HTMLElement;
      const away = board().querySelector('div[data-side="away"]') as HTMLElement;
      const homeMeta = board().querySelector('[data-meta-side="home"]') as HTMLElement;
      const awayMeta = board().querySelector('[data-meta-side="away"]') as HTMLElement;
      expect(within(home).getByRole('heading', { name: '합정 FS' })).toBeInTheDocument();
      expect(within(away).getByRole('heading', { name: '연남 SC' })).toBeInTheDocument();
      const homeLines = within(homeMeta).getAllByRole('listitem');
      expect(homeLines.map((line) => line.textContent)).toEqual(['10번 김민수 12′', '9번 박도윤 후반 4′ (자책)']);
      expect(within(awayMeta).getAllByRole('listitem')[0]).toHaveTextContent('7번 이서준 8′');
      expect(board()).not.toHaveTextContent('다른홈');
      expect(board()).not.toHaveTextContent('다른원정');
      expect(screen.getByRole('img', { name: '2 대 1' })).toBeInTheDocument();
      expect(board()).toHaveAttribute('data-field-id', 'field-a');
      expect(board()).toHaveAttribute('data-fixture-id', 'fx-live');
    });

    it('다음 두 경기는 본문이 아니라 띠 칸 한 줄에 — 세 번째 경기는 없다', () => {
      renderA({ entries });
      expect(board()).not.toHaveTextContent('다음 경기');

      const strip = render(<ANextStrip entries={entries} field={FIELD_A} nowMs={NOW} endedSeenAtMs={new Map()} />);
      const items = strip.container.querySelectorAll('[data-sb-next-item]');
      expect(items).toHaveLength(2);
      expect(items[0]).toHaveTextContent('14:30');
      expect(items[0]).toHaveTextContent('next-1홈 vs next-1원정');
      expect(items[1]).toHaveTextContent('14:55');
      expect(strip.container).toHaveTextContent('다음 경기');
      expect(strip.container).not.toHaveTextContent('15:20');
      expect(strip.container).not.toHaveTextContent('다른홈');
    });

    it('경기 이름·시계(진행 막대 없음) — 리그 경기 이름은 주차', () => {
      const clocks = new Map<string, ClockAnchor>([
        ['lg-live', { periodNumber: 2, elapsedMs: 12 * 60_000 + 34_000, isPaused: false, anchoredAtMs: NOW }],
      ]);
      renderA({
        kind: 'league',
        field: { id: 'field-mangwon', name: '망원 풋살장' },
        entries: [makeLeagueEntry({ fixtureId: 'lg-live', status: 'live', score: { home: 1, away: 0, penalties: null } })],
        clocks,
      });

      expect(board()).toHaveTextContent('3주차');
      expect(board()).toHaveTextContent('후반 12:34');
      expect(board().querySelector('[data-sb-progress]')).toBeNull();
    });

    it('하프타임에는 시계 대신 칩만 — 시계 글자가 없다', () => {
      renderA({
        entries: [live({ clock: null, periodBreak: 'halftime' })],
      });

      expect(screen.getByText('하프타임')).toBeInTheDocument();
      expect(board().querySelector('[data-sb-clock]')).toBeNull();
    });

    it('진행 중 점수가 비공개면 점수·득점자를 그리지 않고 「경기 중」 만 보인다', () => {
      renderA({
        entries: [
          live({
            scoreStatus: 'unavailable',
            score: null,
            clock: null,
            scorers: [makeScorer({ participantName: '김민수', clockMs: 12 * 60_000 })],
          }),
        ],
      });

      expect(screen.queryByRole('img')).not.toBeInTheDocument();
      expect(board()).not.toHaveTextContent('김민수');
      expect(board().querySelector('[data-sb-score-note]')).toHaveTextContent('경기 중');
    });

    it('득점자 이름·번호가 가려진 골은 시각만 적는다', () => {
      renderA({
        entries: [live({ scorers: [makeScorer({ participantName: null, jerseyNumber: null, clockMs: 5 * 60_000 })] })],
      });

      const homeMeta = board().querySelector('[data-meta-side="home"]') as HTMLElement;
      expect(within(homeMeta).getByRole('listitem')).toHaveTextContent(/^5′$/);
      expect(board()).not.toHaveTextContent('비공개');
    });
  });

  describe('진행 중이 없을 때', () => {
    it('끝난 지 60초 안이면 결과, 61초가 지나면 곧 시작', () => {
      const entries = [ended(), scheduled('next-1', 14, 30)];
      const view = renderA({ entries, endedSeenAtMs: new Map([['fx-end', NOW - 30_000]]) });

      expect(screen.getByRole('img', { name: '3 대 2' })).toBeInTheDocument();
      expect(screen.getByText('경기 끝')).toBeInTheDocument();
      expect(board()).not.toHaveTextContent('곧 시작');

      view.at(NOW + SCOREBOARD_TIMING.resultHoldMs - 30_000 + 1);

      expect(screen.queryByRole('img', { name: '3 대 2' })).not.toBeInTheDocument();
      expect(board()).toHaveTextContent('곧 시작 14:30');
      expect(board()).toHaveTextContent('next-1홈');
      expect(board()).toHaveTextContent('next-1원정');
    });

    it('결과 확정을 기다리는 경기는 「결과 확인 중」 칩', () => {
      renderA({
        entries: [ended({ resultState: 'pending', scoreStatus: 'pending' })],
        endedSeenAtMs: new Map([['fx-end', NOW - 5_000]]),
      });

      expect(screen.getByText('결과 확인 중')).toBeInTheDocument();
    });

    it('시작 시각이 지났어도 시작하지 않은 오늘 경기는 곧 시작 경기로 보인다', () => {
      renderA({ entries: [scheduled('delayed', 13, 30)] });

      expect(board()).toHaveTextContent('곧 시작 13:30');
    });

    it('다음 경기가 오늘이 아니면 날짜까지', () => {
      renderA({
        entries: [scheduled('next-week', 10, 0, { scheduledAt: kst(10, 0, NEXT_WEEK) })],
      });

      expect(board()).toHaveTextContent('다음 경기 12월 12일 (토) 10:00');
      expect(board()).not.toHaveTextContent('곧 시작');
    });

    it('리그는 다음 경기 앞에 주차', () => {
      renderA({
        kind: 'league',
        field: { id: 'field-mangwon', name: '망원 풋살장' },
        entries: [
          makeLeagueEntry({
            fixtureId: 'lg-next',
            round: '4주차',
            status: 'scheduled',
            scoreStatus: 'unavailable',
            score: null,
            clock: null,
            scheduledAt: kst(10, 0, NEXT_WEEK),
          }),
        ],
      });

      expect(board()).toHaveTextContent('다음 경기 4주차 · 12월 12일 (토) 10:00');
    });

    it('구장의 마지막 경기가 오늘 끝났으면 그 결과를 계속 보인다', () => {
      renderA({ entries: [ended()] });

      expect(screen.getByRole('img', { name: '3 대 2' })).toBeInTheDocument();
      expect(screen.getByText('경기 끝')).toBeInTheDocument();
    });

    it('이 구장은 오늘 경기가 없고 다음도 없으면 오늘은 경기가 없다고 알린다', () => {
      renderA({ entries: [ended({ scheduledAt: kst(10, 0, LAST_WEEK) })] });

      expect(screen.getByRole('heading', { name: '오늘은 경기가 없어요' })).toBeInTheDocument();
    });
  });

  describe('구장 찾기와 리그 경기장', () => {
    const leagueEntries = [
      makeLeagueEntry({ fixtureId: 'lg-today', status: 'live', score: { home: 0, away: 0, penalties: null } }),
      makeLeagueEntry({
        fixtureId: 'lg-last-week',
        status: 'ended',
        resultState: 'official',
        scoreStatus: 'official',
        score: { home: 1, away: 0, penalties: null },
        clock: null,
        fieldId: 'field-seongsu',
        fieldName: '성수 풋살장',
        venue: '성수 풋살장',
        scheduledAt: kst(10, 0, LAST_WEEK),
      }),
      makeLeagueEntry({
        fixtureId: 'lg-next-week',
        round: '4주차',
        status: 'scheduled',
        scoreStatus: 'unavailable',
        score: null,
        clock: null,
        fieldId: 'field-seongsu',
        fieldName: '성수 풋살장',
        venue: '성수 풋살장',
        scheduledAt: kst(10, 0, NEXT_WEEK),
      }),
    ];

    it('주소의 경기장 이름으로 찾고, 오늘 경기가 없는 경기장은 다음 경기를 알린다', () => {
      const resolved = resolveField(buildFieldList(leagueEntries), '성수 풋살장');

      expect(resolved.notice).toBeNull();
      expect(resolved.field?.id).toBe('field-seongsu');
      renderA({ kind: 'league', field: resolved.field ?? FIELD_A, entries: leagueEntries });

      expect(board()).toHaveTextContent('다음 경기 4주차 · 12월 12일 (토) 10:00');
    });

    it('지난주에만 쓴 경기장도 주소로 찾는다', () => {
      const resolved = resolveField(buildFieldList(leagueEntries.slice(0, 2)), 'field-seongsu');

      expect(resolved.notice).toBeNull();
      expect(resolved.field?.name).toBe('성수 풋살장');
    });
  });
});

describe('ANextStrip', () => {
  it('크게 나온 경기는 빼고 그다음 두 경기를 보인다', () => {
    const entries = [scheduled('n1', 14, 30), scheduled('n2', 14, 55), scheduled('n3', 15, 20), scheduled('n4', 15, 45)];
    const { container } = render(<ANextStrip entries={entries} field={FIELD_A} nowMs={NOW} endedSeenAtMs={new Map()} />);

    const items = container.querySelectorAll('[data-sb-next-item]');
    expect([...items].map((item) => item.getAttribute('data-fixture-id'))).toEqual(['n2', 'n3']);
  });

  it('오늘이 아닌 날의 경기는 날짜를 앞에 붙인다', () => {
    const entries = [live(), scheduled('n1', 14, 30), scheduled('n2', 10, 0, { scheduledAt: kst(10, 0, NEXT_WEEK) })];
    const { container } = render(<ANextStrip entries={entries} field={FIELD_A} nowMs={NOW} endedSeenAtMs={new Map()} />);

    const items = container.querySelectorAll('[data-sb-next-item]');
    expect(items[0]).not.toHaveTextContent('월');
    expect(items[1]).toHaveTextContent('12월 12일 (토)');
    expect(items[1]).toHaveTextContent('10:00');
  });

  it('다음 경기가 없으면 아무것도 그리지 않는다', () => {
    const { container } = render(<ANextStrip entries={[live()]} field={FIELD_A} nowMs={NOW} endedSeenAtMs={new Map()} />);

    expect(container).toBeEmptyDOMElement();
  });
});
