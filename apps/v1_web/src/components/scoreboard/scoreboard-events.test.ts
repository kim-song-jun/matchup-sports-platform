import { describe, expect, it } from 'vitest';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { makeCard, makeEntry, makeLeagueEntry, makeScorer } from '@/test/msw/scoreboard-fixtures';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import {
  EMPTY_QUEUE,
  advanceQueue,
  bannerDurationMs,
  cardKey,
  diffSnapshots,
  enqueueEvents,
  eventsForField,
  exitCancelledGoalBanner,
  nextBannerBoundaryMs,
  scorerKey,
  type BoardSnapshot,
  type ScoreboardEvent,
  type ScoreboardEventKind,
} from './scoreboard-events';

const snap = (at: number, ...entries: PublicScheduleEntry[]): BoardSnapshot => ({
  receivedAtMs: at,
  entries: new Map(entries.map((x) => [x.fixtureId, x])),
});
const score = (home: number, away: number, penalties: { home: number; away: number } | null = null) => ({ home, away, penalties });
const diff = (prev: PublicScheduleEntry, next: PublicScheduleEntry, ledger: ReadonlySet<string> = new Set()) =>
  diffSnapshots(snap(0, prev), snap(10_000, next), ledger);

/** 점수 비공개(`PUBLIC_LIVE` 꺼짐) 응답 — 점수·시계는 없고 득점자·카드는 들어 있을 수 있다. */
const hidden = (overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({ visibilityMode: 'official_only', scoreStatus: 'unavailable', score: null, clock: null, periodBreak: null, ...overrides });

describe('키 모양', () => {
  it('득점자 키와 카드 키는 팀·구간·분·등번호·이름, 없는 값은 x', () => {
    expect(scorerKey(makeScorer({ period: 2, clockMs: 12 * 60_000 + 59_000 }))).toBe('home|0|2|12|10|김민수');
    expect(scorerKey(makeScorer({ side: 'away', ownGoal: true, period: null, clockMs: null, jerseyNumber: null, participantName: null }))).toBe('away|1|x|x|x|x');
    expect(cardKey(makeCard())).toBe('home|YELLOW|1|9|7|박지훈');
    expect(cardKey(makeCard({ cardColor: null, participantName: null, jerseyNumber: null, period: null, clockMs: null }))).toBe('home|x|x|x|x|x');
  });
});

describe('이벤트 감지: 골', () => {
  it('첫 응답은 기준만 — 이벤트 없음', () => {
    expect(diffSnapshots(null, snap(0, makeEntry()), new Set()).events).toEqual([]);
  });

  it('골: 점수 +1 과 새 득점자', () => {
    const after = makeEntry({ score: score(1, 0), scorers: [makeScorer({ side: 'home', participantName: '김민수', jerseyNumber: 10, period: 2, clockMs: 720_000 })] });
    const result = diff(makeEntry(), after);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      kind: 'goal',
      fixtureId: 'fx-1',
      fieldId: 'field-a',
      side: 'home',
      scoreAfter: { home: 1, away: 0 },
      penalties: null,
      banner: true,
      person: { name: '김민수', jerseyNumber: 10, ownGoal: false },
      at: { period: 2, clockMs: 720_000 },
      detectedAtMs: 10_000,
    });
  });

  it('자책골은 득점 쪽 점수가 오르고 자책 표시를 단다', () => {
    const after = makeEntry({ score: score(0, 1), scorers: [makeScorer({ side: 'away', ownGoal: true })] });
    const [event] = diff(makeEntry(), after).events;
    expect(event).toMatchObject({ kind: 'goal', side: 'away', scoreAfter: { home: 0, away: 1 }, person: { ownGoal: true } });
  });

  it('한 번에 두 골 — 득점자 하나만 보이면 둘째는 이름 없이', () => {
    const after = makeEntry({ score: score(2, 0), scorers: [makeScorer({ participantName: '김민수', period: 2, clockMs: 720_000 })] });
    const { events } = diff(makeEntry(), after);
    expect(events.map((e) => e.kind)).toEqual(['goal', 'goal']);
    expect(events.map((e) => e.banner)).toEqual([true, true]);
    expect(events.map((e) => e.scoreAfter)).toEqual([{ home: 1, away: 0 }, { home: 2, away: 0 }]);
    expect(events[0].person).toMatchObject({ name: '김민수' });
    expect(events[1].person).toBeNull();
    expect(events[0].key).not.toBe(events[1].key);
  });

  it('한 번에 두 골 — 득점자가 둘 다 가려지면(같은 키 2개) 둘 다 이름 없는 득점자로 붙는다', () => {
    const veiled = makeScorer({ participantName: null, jerseyNumber: null, period: 1, clockMs: 300_000 });
    const { events } = diff(makeEntry(), makeEntry({ score: score(2, 0), scorers: [veiled, { ...veiled }] }));
    expect(events.map((e) => e.person)).toEqual([
      { name: null, jerseyNumber: null, ownGoal: false },
      { name: null, jerseyNumber: null, ownGoal: false },
    ]);
  });

  it('새 득점자가 여럿이면 시각이 이른 것부터 붙고, 이전에 있던 득점자는 빠진다', () => {
    const old = makeScorer({ participantName: '기존', jerseyNumber: 1, period: 1, clockMs: 60_000 });
    const early = makeScorer({ participantName: '먼저', jerseyNumber: 2, period: 1, clockMs: 120_000 });
    const late = makeScorer({ participantName: '나중', jerseyNumber: 3, period: 2, clockMs: 60_000 });
    const before = makeEntry({ score: score(1, 0), scorers: [old] });
    const after = makeEntry({ score: score(3, 0), scorers: [old, late, early] });
    expect(diff(before, after).events.map((e) => e.person?.name)).toEqual(['먼저', '나중']);
  });

  it('양쪽이 같은 응답에서 득점하면 쪽마다 따로, 점수는 누적으로', () => {
    const after = makeEntry({
      score: score(1, 1),
      scorers: [makeScorer({ side: 'home', participantName: '홈골' }), makeScorer({ side: 'away', participantName: '원정골', jerseyNumber: 9 })],
    });
    const { events } = diff(makeEntry(), after);
    expect(events.map((e) => [e.side, e.person?.name])).toEqual([['home', '홈골'], ['away', '원정골']]);
    expect(events[events.length - 1].scoreAfter).toEqual({ home: 1, away: 1 });
  });

  it('시각 정정만 있으면 아무 일 없음', () => {
    const before = makeEntry({ score: score(1, 0), scorers: [makeScorer({ clockMs: 720_000 })] });
    const after = makeEntry({ score: score(1, 0), scorers: [makeScorer({ clockMs: 660_000 })] });
    expect(diff(before, after).events).toEqual([]);
  });

  it('끝나는 순간의 골은 띠 없이, 종료는 띠', () => {
    const before = makeEntry({ score: score(1, 0), scorers: [makeScorer()] });
    const after = makeEntry({
      status: 'ended',
      scoreStatus: 'pending',
      clock: null,
      score: score(2, 0),
      scorers: [makeScorer(), makeScorer({ participantName: '이영호', jerseyNumber: 9, clockMs: 800_000 })],
    });
    const { events } = diff(before, after);
    expect(events.map((e) => [e.kind, e.banner])).toEqual([['goal', false], ['ended', true]]);
    expect(events[1].scoreAfter).toEqual({ home: 2, away: 0 });
  });

  it('이번 응답이 끝난 경기면 점수 상태가 live 로 남아 있어도 골 띠는 없다', () => {
    const after = makeEntry({ status: 'ended', score: score(1, 0), scorers: [makeScorer()] });
    expect(diff(makeEntry(), after).events.find((e) => e.kind === 'goal')).toMatchObject({ banner: false });
  });

  it('이전 응답이 live 가 아니면(확정 뒤 정정 등) 점수가 올라도 골이 아니다', () => {
    const confirmed = makeEntry({ status: 'ended', scoreStatus: 'official', resultState: 'official', clock: null, score: score(1, 0) });
    const reopened = makeEntry({ score: score(2, 0), scorers: [makeScorer()] });
    expect(diff(confirmed, reopened).events).toEqual([]);
  });

  it('곧바로 확정(official)으로 넘어간 응답의 점수 증가는 골로 만들지 않고 종료만 알린다', () => {
    const confirmed = makeEntry({ status: 'ended', scoreStatus: 'official', resultState: 'official', clock: null, score: score(2, 0), scorers: [makeScorer()] });
    expect(diff(makeEntry({ score: score(1, 0) }), confirmed).events.map((e) => e.kind)).toEqual(['ended', 'official']);
  });

  it('이미 확정된 점수가 바뀌어도 골로 보지 않는다', () => {
    const before = makeEntry({ status: 'ended', scoreStatus: 'official', resultState: 'official', clock: null, score: score(1, 0) });
    const after = makeEntry({ status: 'ended', scoreStatus: 'official', resultState: 'corrected', clock: null, score: score(2, 0), scorers: [makeScorer()] });
    expect(diff(before, after).events).toEqual([]);
  });
});

describe('이벤트 감지: 골 취소와 장부', () => {
  it('골 취소는 띠 없는 goal_cancelled', () => {
    const before = makeEntry({ score: score(1, 0), scorers: [makeScorer()] });
    const { events } = diff(before, makeEntry());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'goal_cancelled', side: 'home', banner: false, scoreAfter: { home: 0, away: 0 } });
  });

  it('같은 쪽 골을 연달아 두 번 취소해도 취소마다 이벤트가 나온다', () => {
    const [s1, s2] = [makeScorer({ jerseyNumber: 1, participantName: '가' }), makeScorer({ jerseyNumber: 2, participantName: '나', clockMs: 800_000 })];
    const two = makeEntry({ score: score(2, 0), scorers: [s1, s2] });
    const one = makeEntry({ score: score(1, 0), scorers: [s1] });
    const first = diff(two, one);
    const second = diff(one, makeEntry(), first.ledger);
    expect(first.events.map((e) => e.scoreAfter?.home)).toEqual([1]);
    expect(second.events.map((e) => [e.kind, e.scoreAfter?.home])).toEqual([['goal_cancelled', 0]]);
    expect(diff(two, makeEntry()).events.map((e) => e.scoreAfter?.home)).toEqual([1, 0]);
  });

  it('취소 뒤 다시 기록 — 같은 선수·같은 분은 한 번, 다른 선수는 새 골', () => {
    const goal = makeEntry({ score: score(1, 0), scorers: [makeScorer({ clockMs: 12 * 60_000 })] });
    const first = diff(makeEntry(), goal);
    expect(first.events.map((e) => e.kind)).toEqual(['goal']);
    const cancelled = diff(goal, makeEntry(), first.ledger);
    expect(cancelled.events.map((e) => e.kind)).toEqual(['goal_cancelled']);

    const sameMinute = makeEntry({ score: score(1, 0), scorers: [makeScorer({ clockMs: 12 * 60_000 + 20_000 })] });
    expect(diff(makeEntry(), sameMinute, cancelled.ledger).events).toEqual([]);

    const otherPlayer = makeEntry({ score: score(1, 0), scorers: [makeScorer({ participantName: '이영호', jerseyNumber: 9, clockMs: 12 * 60_000 })] });
    const again = diff(makeEntry(), otherPlayer, cancelled.ledger);
    expect(again.events.map((e) => [e.kind, e.person?.name])).toEqual([['goal', '이영호']]);
  });

  it('같은 점수로 돌아가는 취소가 두 번째여도 득점 취소 이벤트가 나온다 — 취소는 장부에 넣지 않는다', () => {
    const one = makeEntry({ score: score(1, 0), scorers: [makeScorer()] });
    const zero = makeEntry();
    const firstCancel = diff(one, zero);
    expect(firstCancel.events.map((e) => e.kind)).toEqual(['goal_cancelled']);

    const rerecorded = diff(zero, one, firstCancel.ledger);
    const secondCancel = diff(one, zero, rerecorded.ledger);

    expect(secondCancel.events.map((e) => [e.kind, e.scoreAfter?.home])).toEqual([['goal_cancelled', 0]]);
    expect([...firstCancel.ledger].some((key) => key.includes('goal_cancelled'))).toBe(false);
  });

  it('장부는 새 집합으로 돌려주고 받은 집합은 건드리지 않는다', () => {
    const ledger = new Set<string>();
    const result = diff(makeEntry(), makeEntry({ score: score(1, 0), scorers: [makeScorer()] }), ledger);
    expect(ledger.size).toBe(0);
    expect(result.ledger.size).toBe(1);
    expect(result.ledger.has(result.events[0].key)).toBe(true);
    expect(diff(makeEntry(), makeEntry(), ledger).ledger).toBe(ledger);
  });
});

describe('이벤트 감지: 비공개·기준·리그', () => {
  it('PUBLIC_LIVE 꺼짐 — 득점자·카드가 늘어도 이벤트 없음', () => {
    const next = hidden({ scorers: [makeScorer()], cards: [makeCard(), makeCard({ cardColor: 'RED' })] });
    expect(diff(hidden(), next).events).toEqual([]);
  });

  it('점수 비공개가 중간에 풀려도 그 응답은 기준만(이전이 live 가 아님)', () => {
    const next = makeEntry({ score: score(2, 1), scorers: [makeScorer(), makeScorer({ jerseyNumber: 4 })], cards: [makeCard()] });
    expect(diff(hidden(), next).events).toEqual([]);
  });

  it('점수 비공개 경기도 시작과 종료는 상태만 본다 — 종료 띠에 점수는 없다', () => {
    const scheduled = hidden({ status: 'scheduled' });
    const started = diff(scheduled, hidden());
    expect(started.events.map((e) => [e.kind, e.banner])).toEqual([['kickoff', false]]);
    const ended = diff(hidden(), hidden({ status: 'ended' }), started.ledger);
    expect(ended.events).toHaveLength(1);
    expect(ended.events[0]).toMatchObject({ kind: 'ended', banner: true, scoreAfter: null });
  });

  it('기준 다시 잡기 — 25초 넘게 벌어지면 이벤트 없음', () => {
    const scored = makeEntry({ score: score(1, 0), scorers: [makeScorer()] });
    expect(diffSnapshots(snap(0, makeEntry()), snap(25_001, scored), new Set()).events).toEqual([]);
    expect(diffSnapshots(snap(0, makeEntry()), snap(SCOREBOARD_TIMING.rebaselineGapMs, scored), new Set()).events).toHaveLength(1);
  });

  it('이전에 없던 경기는 기준만', () => {
    const other = makeEntry({ fixtureId: 'fx-2', score: score(3, 0), scorers: [makeScorer()] });
    expect(diffSnapshots(snap(0, makeEntry()), snap(10_000, makeEntry(), other), new Set()).events).toEqual([]);
  });

  it('리그 경기도 같은 규칙 — groupId null·3주차 응답에서 골·경고를 잡는다', () => {
    const before = makeLeagueEntry({ score: score(0, 0) });
    const after = makeLeagueEntry({ score: score(1, 0), scorers: [makeScorer()], cards: [makeCard()] });
    const { events } = diff(before, after);
    expect(events.map((e) => [e.kind, e.banner])).toEqual([['goal', true], ['yellow', true]]);
    expect(events.every((e) => e.fixtureId === 'lg-fx-1' && e.fieldId === 'field-mangwon')).toBe(true);
  });
});

describe('이벤트 감지: 카드', () => {
  it('경고·퇴장은 늘어난 만큼, 시각만 바뀐 카드는 아무 일 없음', () => {
    const yellow = makeCard({ cardColor: 'YELLOW', participantName: '박지훈', jerseyNumber: 7 });
    const red = makeCard({ cardColor: 'RED', participantName: '최민호', jerseyNumber: 5, clockMs: 11 * 60_000 });
    const [y] = diff(makeEntry(), makeEntry({ cards: [yellow] })).events;
    expect(y).toMatchObject({ kind: 'yellow', side: 'home', banner: true, scoreAfter: null, person: { name: '박지훈', jerseyNumber: 7, ownGoal: false }, at: { period: 1, clockMs: 9 * 60_000 } });
    const [r] = diff(makeEntry({ cards: [yellow] }), makeEntry({ cards: [yellow, red] })).events;
    expect(r).toMatchObject({ kind: 'red', person: { name: '최민호' } });
    expect(diff(makeEntry({ cards: [yellow] }), makeEntry({ cards: [{ ...yellow, clockMs: 8 * 60_000 }] })).events).toEqual([]);
  });

  it('경고 누적 퇴장 — 같은 선수의 두 번째 경고와 같은 시각 퇴장은 하나로', () => {
    const first = makeCard({ cardColor: 'YELLOW', clockMs: 9 * 60_000 });
    const second = makeCard({ cardColor: 'YELLOW', clockMs: 30 * 60_000 });
    const red = makeCard({ cardColor: 'RED', clockMs: 30 * 60_000 });
    const { events } = diff(makeEntry({ cards: [first] }), makeEntry({ cards: [first, second, red] }));
    expect(events.map((e) => e.kind)).toEqual(['second_yellow_red']);
    expect(events[0]).toMatchObject({ banner: true, person: { name: '박지훈' } });
  });

  it('두 번째 경고가 먼저 알려졌고 퇴장이 뒤따라 오면 퇴장 쪽만 경고 누적 퇴장', () => {
    const first = makeCard({ cardColor: 'YELLOW', clockMs: 9 * 60_000 });
    const second = makeCard({ cardColor: 'YELLOW', clockMs: 30 * 60_000 });
    const red = makeCard({ cardColor: 'RED', clockMs: 30 * 60_000 });
    const { events } = diff(makeEntry({ cards: [first, second] }), makeEntry({ cards: [first, second, red] }));
    expect(events.map((e) => e.kind)).toEqual(['second_yellow_red']);
  });

  it('첫 경고와 같은 시각 퇴장은 누적이 아니라 퇴장', () => {
    const yellow = makeCard({ cardColor: 'YELLOW', clockMs: 9 * 60_000 });
    const red = makeCard({ cardColor: 'RED', clockMs: 9 * 60_000 });
    expect(diff(makeEntry(), makeEntry({ cards: [yellow, red] })).events.map((e) => e.kind)).toEqual(['yellow', 'red']);
  });

  it('카드는 이전·이번 응답이 모두 live 일 때만 — 끝난 경기에서 늘어난 카드는 무시', () => {
    const ended = makeEntry({ status: 'ended', scoreStatus: 'pending', clock: null, cards: [makeCard()] });
    expect(diff(makeEntry(), ended).events.map((e) => e.kind)).toEqual(['ended']);
  });
});

describe('이벤트 감지: 구간·종료·확정', () => {
  it('시작·하프타임·후반 시작·정규 시간 종료는 띠 없이, 같은 일은 장부로 한 번만', () => {
    const scheduled = makeEntry({ status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null });
    const first = makeEntry({ clock: { periodNumber: 1, elapsedMs: 5_000, isPaused: false } });
    const halftime = makeEntry({ clock: null, periodBreak: 'halftime' });
    const second = makeEntry({ clock: { periodNumber: 2, elapsedMs: 3_000, isPaused: false } });
    const regulationEnded = makeEntry({ clock: null, periodBreak: 'regulation_ended' });

    const a = diff(scheduled, first);
    const b = diff(first, halftime, a.ledger);
    const c = diff(halftime, second, b.ledger);
    const d = diff(second, regulationEnded, c.ledger);
    expect([a, b, c, d].map((r) => r.events.map((e) => [e.kind, e.banner, e.scoreAfter]))).toEqual([
      [['kickoff', false, null]],
      [['halftime', false, null]],
      [['period_start', false, null]],
      [['regulation_ended', false, null]],
    ]);
    expect(diff(first, halftime, b.ledger).events).toEqual([]);
  });

  it('연장 시작도 다음 구간 시작으로 본다', () => {
    const before = makeEntry({ clock: null, periodBreak: 'regulation_ended' });
    const after = makeEntry({ clock: { periodNumber: 3, elapsedMs: 1_000, isPaused: false } });
    expect(diff(before, after).events.map((e) => e.kind)).toEqual(['period_start']);
  });

  it('승부차기는 값이 처음 올 때 띠, 결과 확정은 띠 없이', () => {
    const pending = makeEntry({ status: 'ended', scoreStatus: 'pending', resultState: 'pending', clock: null, score: score(2, 2) });
    const withShootout = makeEntry({ ...pending, score: score(2, 2, { home: 4, away: 3 }) });
    const shootout = diff(pending, withShootout);
    expect(shootout.events).toHaveLength(1);
    expect(shootout.events[0]).toMatchObject({ kind: 'shootout', banner: true, side: null, scoreAfter: { home: 2, away: 2 }, penalties: { home: 4, away: 3 } });
    expect(diff(withShootout, withShootout).events).toEqual([]);

    const official = makeEntry({ ...withShootout, scoreStatus: 'official', resultState: 'official' });
    expect(diff(withShootout, official).events.map((e) => [e.kind, e.banner])).toEqual([['official', false]]);
    expect(diff(withShootout, makeEntry({ ...withShootout, resultState: 'corrected', scoreStatus: 'official' })).events.map((e) => e.kind)).toEqual(['official']);
  });
});

const BANNER_KINDS: readonly ScoreboardEventKind[] = ['goal', 'yellow', 'red', 'second_yellow_red', 'ended', 'shootout'];
let seq = 0;
const ev = (kind: ScoreboardEventKind, overrides: Partial<ScoreboardEvent> = {}): ScoreboardEvent => ({
  key: `${kind}-${seq++}`,
  kind,
  fixtureId: 'fx-1',
  fieldId: 'field-a',
  side: 'home',
  scoreAfter: null,
  penalties: null,
  person: null,
  at: null,
  banner: BANNER_KINDS.includes(kind),
  detectedAtMs: 0,
  ...overrides,
});

describe('띠 줄', () => {
  const order = ['field-a', 'field-b', 'field-c'];

  it('등급 순서 골 > 퇴장 > 종료 > 경고, 같은 등급은 구장 순서, 사이 0.6초', () => {
    const yellowB = ev('yellow', { fieldId: 'field-b', fixtureId: 'fx-b' });
    const goalC = ev('goal', { fieldId: 'field-c', fixtureId: 'fx-c' });
    const redA = ev('red', { fieldId: 'field-a', fixtureId: 'fx-a' });
    const goalA = ev('goal', { fieldId: 'field-a', fixtureId: 'fx-a' });
    let q = enqueueEvents(EMPTY_QUEUE, [yellowB, goalC, redA, goalA], order);
    q = advanceQueue(q, 0);
    expect(q.current?.event.key).toBe(goalA.key);
    q = advanceQueue(q, 8_599);
    expect(q.current).toBeNull();
    q = advanceQueue(q, 8_600);
    expect(q.current?.event.key).toBe(goalC.key);
    q = advanceQueue(q, 8_600 + 8_000 + 600);
    expect(q.current?.event.key).toBe(redA.key);
  });

  it('퇴장 > 종료·승부차기 > 경고 — 같은 등급이면 들어온 순서', () => {
    const base = 50_000;
    const items = [
      ev('yellow', { fixtureId: 'fx-4', detectedAtMs: base }),
      ev('shootout', { fixtureId: 'fx-2', detectedAtMs: base }),
      ev('ended', { detectedAtMs: base }),
      ev('second_yellow_red', { fixtureId: 'fx-3', detectedAtMs: base }),
    ];
    let q = enqueueEvents(EMPTY_QUEUE, items, order);
    const seen: string[] = [];
    for (let t = base; seen.length < items.length && t < base + 60_000; t += 100) {
      q = advanceQueue(q, t);
      if (q.current && seen[seen.length - 1] !== q.current.event.key) seen.push(q.current.event.key);
    }
    expect(seen).toEqual([items[3].key, items[1].key, items[2].key, items[0].key]);
  });

  it('같은 등급은 먼저 감지한 것부터 — 나중에 들어온 골은 기다리던 경고를 앞지른다', () => {
    const goal1 = ev('goal', { detectedAtMs: 1_000, fieldId: 'field-c' });
    const yellow = ev('yellow', { detectedAtMs: 500 });
    const goal2 = ev('goal', { detectedAtMs: 2_000, fieldId: 'field-a' });
    let q = enqueueEvents(EMPTY_QUEUE, [goal1, yellow], order);
    q = enqueueEvents(q, [goal2], order);
    q = advanceQueue(q, 3_000);
    expect(q.current?.event.key).toBe(goal1.key);
    q = advanceQueue(q, 3_000 + 8_000 + 600);
    expect(q.current?.event.key).toBe(goal2.key);
    q = advanceQueue(q, 11_600 + 8_000 + 600);
    expect(q.current?.event.key).toBe(yellow.key);
  });

  it('한 응답의 같은 쪽 골 둘은 띠 둘 — 둘째 띠는 첫 띠가 끝나고 0.6초 뒤', () => {
    const after = makeEntry({ score: score(2, 0), scorers: [makeScorer({ participantName: '김민수' })] });
    const { events } = diff(makeEntry(), after);
    let q = enqueueEvents(EMPTY_QUEUE, events, order);
    q = advanceQueue(q, 10_000);
    expect(q.current?.event.person?.name).toBe('김민수');
    expect(q.waiting).toHaveLength(1);
    q = advanceQueue(q, 18_599);
    expect(q.current).toBeNull();
    q = advanceQueue(q, 18_600);
    expect(q.current?.event).toMatchObject({ kind: 'goal', person: null, scoreAfter: { home: 2, away: 0 } });
  });

  it('기다린 시간 한도: 골 40초, 그 밖 20초', () => {
    const q = (event: ScoreboardEvent) => enqueueEvents(EMPTY_QUEUE, [event], order);
    expect(advanceQueue(q(ev('yellow')), 20_000).current).not.toBeNull();
    expect(advanceQueue(q(ev('yellow')), 20_001).current).toBeNull();
    expect(advanceQueue(q(ev('ended')), 20_001).current).toBeNull();
    expect(advanceQueue(q(ev('goal')), 40_000).current).not.toBeNull();
    const late = advanceQueue(q(ev('goal')), 40_001);
    expect(late.current).toBeNull();
    expect(late.waiting).toEqual([]);
  });

  it('골 취소는 기다리던 그 골을 뺀다', () => {
    const blocker = ev('goal', { fixtureId: 'fx-9', fieldId: 'field-b', scoreAfter: { home: 1, away: 0 } });
    const goal1 = ev('goal', { scoreAfter: { home: 1, away: 0 }, detectedAtMs: 1 });
    const goal2 = ev('goal', { scoreAfter: { home: 2, away: 0 }, detectedAtMs: 2 });
    const awayGoal = ev('goal', { side: 'away', scoreAfter: { home: 2, away: 1 }, detectedAtMs: 3 });
    const otherMatch = ev('goal', { fixtureId: 'fx-2', fieldId: 'field-b', scoreAfter: { home: 2, away: 0 }, detectedAtMs: 4 });
    let q = advanceQueue(enqueueEvents(EMPTY_QUEUE, [blocker, goal1, goal2, awayGoal, otherMatch], order), 0);
    expect(q.current?.event.key).toBe(blocker.key);

    q = enqueueEvents(q, [ev('goal_cancelled', { scoreAfter: { home: 1, away: 0 } })], order);
    expect(q.waiting.map((e) => e.key)).toEqual([goal1.key, awayGoal.key, otherMatch.key]);
    expect(q.current?.event.key).toBe(blocker.key);

    q = enqueueEvents(q, [ev('goal_cancelled', { side: 'away', scoreAfter: { home: 2, away: 0 } })], order);
    expect(q.waiting.map((e) => e.key)).toEqual([goal1.key, otherMatch.key]);
  });

  it('종료는 그 경기 경고를 뺀다 — 골·퇴장·다른 경기 경고는 남는다', () => {
    const yellow = ev('yellow');
    const red = ev('red');
    const goal = ev('goal');
    const otherYellow = ev('yellow', { fixtureId: 'fx-2', fieldId: 'field-b' });
    let q = enqueueEvents(EMPTY_QUEUE, [yellow, red, goal, otherYellow], order);
    q = enqueueEvents(q, [ev('ended')], order);
    expect(q.waiting.map((e) => e.kind).sort()).toEqual(['ended', 'goal', 'red', 'yellow']);
    expect(q.waiting.find((e) => e.kind === 'yellow')?.fixtureId).toBe('fx-2');
  });

  it('같은 응답 안에서는 종료와 경고의 순서와 상관없이 그 경기 경고를 뺀다', () => {
    const q = enqueueEvents(EMPTY_QUEUE, [ev('ended'), ev('yellow')], order);
    expect(q.waiting.map((e) => e.kind)).toEqual(['ended']);
  });

  it('banner:false 는 줄에 안 들어간다', () => {
    const events = [ev('goal', { banner: false }), ev('goal_cancelled'), ev('kickoff'), ev('halftime'), ev('period_start'), ev('regulation_ended'), ev('official')];
    expect(enqueueEvents(EMPTY_QUEUE, events, order)).toEqual(EMPTY_QUEUE);
  });

  it('띠 길이는 종류별 상수', () => {
    const ms = SCOREBOARD_TIMING.bannerMs;
    expect(bannerDurationMs('goal')).toBe(ms.goal);
    expect(bannerDurationMs('red')).toBe(ms.red);
    expect(bannerDurationMs('second_yellow_red')).toBe(ms.red);
    expect(bannerDurationMs('ended')).toBe(ms.ended);
    expect(bannerDurationMs('shootout')).toBe(ms.shootout);
    expect(bannerDurationMs('yellow')).toBe(ms.yellow);
  });

  it('늦게 불려도 띠는 부른 시각부터 떠 있고, 끝나는 시각은 그때부터 센다', () => {
    let q = enqueueEvents(EMPTY_QUEUE, [ev('goal', { detectedAtMs: 1_000 }), ev('goal', { detectedAtMs: 1_000, fieldId: 'field-b' })], order);
    q = advanceQueue(q, 5_000);
    expect(q.current?.startedAtMs).toBe(5_000);
    expect(advanceQueue(q, 12_999).current).not.toBeNull();
    expect(advanceQueue(q, 13_000).current).toBeNull();
    expect(advanceQueue(q, 13_000).nextFreeAtMs).toBe(13_600);
  });

  it('다음 깨어날 시각: 떠 있으면 그 띠가 끝나는 때, 쉬는 중이면 다음 띠가 나갈 수 있는 때, 비었으면 없음', () => {
    expect(nextBannerBoundaryMs(EMPTY_QUEUE)).toBeNull();
    let q = enqueueEvents(EMPTY_QUEUE, [ev('goal'), ev('yellow')], order);
    q = advanceQueue(q, 1_000);
    expect(nextBannerBoundaryMs(q)).toBe(9_000);
    q = advanceQueue(q, 9_000);
    expect(nextBannerBoundaryMs(q)).toBe(9_600);
    q = advanceQueue(q, 9_600);
    expect(nextBannerBoundaryMs(q)).toBe(13_600);
    q = advanceQueue(q, 13_600);
    expect(nextBannerBoundaryMs(q)).toBeNull();
  });

  it('구장별로 거른다 — 구장 미정은 null 로', () => {
    const a = ev('goal', { fieldId: 'field-a' });
    const b = ev('goal', { fieldId: 'field-b' });
    const none = ev('yellow', { fieldId: null });
    expect(eventsForField([a, b, none], 'field-a')).toEqual([a]);
    expect(eventsForField([a, b, none], null)).toEqual([none]);
  });
});

describe('떠 있는 골의 취소(R30)', () => {
  const order = ['field-a', 'field-b', 'field-c'];
  const cancel = (overrides: Partial<ScoreboardEvent> = {}) =>
    ev('goal_cancelled', { side: 'home', banner: false, scoreAfter: { home: 0, away: 0 }, ...overrides });
  const showingGoal = (overrides: Partial<ScoreboardEvent> = {}) => {
    const goal = ev('goal', { side: 'home', scoreAfter: { home: 1, away: 0 }, ...overrides });
    return { goal, queue: advanceQueue(enqueueEvents(EMPTY_QUEUE, [goal], order), 1_000) };
  };

  it('그 골의 취소가 오면 지금 시각부터 나가는 시간(240ms)만 남기고 끝낸다', () => {
    const { goal, queue } = showingGoal();

    const next = exitCancelledGoalBanner(queue, [cancel()], 5_000);

    expect(next.current?.event).toBe(goal);
    expect(nextBannerBoundaryMs(next)).toBe(5_000 + SCOREBOARD_TIMING.bannerOutMs);
    expect(advanceQueue(next, 5_240).current).toBeNull();
    expect(advanceQueue(next, 5_239).current?.event).toBe(goal);
  });

  it('끝난 뒤 쉬는 시간은 줄어든 끝 시각부터 센다', () => {
    const { queue } = showingGoal();
    const waiting = ev('goal', { fixtureId: 'fx-2', fieldId: 'field-c', detectedAtMs: 1_000 });
    const queued = enqueueEvents(queue, [waiting], order);

    const ended = advanceQueue(exitCancelledGoalBanner(queued, [cancel()], 5_000), 5_240);

    expect(ended.nextFreeAtMs).toBe(5_240 + SCOREBOARD_TIMING.bannerGapMs);
    expect(advanceQueue(ended, 5_839).current).toBeNull();
    expect(advanceQueue(ended, 5_840).current?.event).toBe(waiting);
  });

  it('이미 240ms 안에 끝날 띠는 늘리지 않는다', () => {
    const { queue } = showingGoal();

    expect(exitCancelledGoalBanner(queue, [cancel()], 8_900)).toBe(queue);
  });

  it('다른 경기·다른 쪽·점수가 그 골 아래로 내려가지 않는 취소, 골이 아닌 띠는 건드리지 않는다', () => {
    const { queue } = showingGoal();

    expect(exitCancelledGoalBanner(queue, [cancel({ fixtureId: 'fx-other' })], 5_000)).toBe(queue);
    expect(exitCancelledGoalBanner(queue, [cancel({ side: 'away' })], 5_000)).toBe(queue);
    expect(exitCancelledGoalBanner(queue, [cancel({ scoreAfter: { home: 1, away: 0 } })], 5_000)).toBe(queue);
    expect(exitCancelledGoalBanner(queue, [], 5_000)).toBe(queue);

    const yellow = advanceQueue(enqueueEvents(EMPTY_QUEUE, [ev('yellow')], order), 1_000);
    expect(exitCancelledGoalBanner(yellow, [cancel()], 5_000)).toBe(yellow);
    expect(exitCancelledGoalBanner(EMPTY_QUEUE, [cancel()], 5_000)).toBe(EMPTY_QUEUE);
  });

  it('둘째 골(2 : 0)이 떠 있을 때 점수가 1 : 0 으로 내려가는 취소도 그 골을 취소한 것이다', () => {
    const { goal, queue } = showingGoal({ scoreAfter: { home: 2, away: 0 } });

    expect(exitCancelledGoalBanner(queue, [cancel({ scoreAfter: { home: 1, away: 0 } })], 5_000).current?.event).toBe(goal);
    expect(nextBannerBoundaryMs(exitCancelledGoalBanner(queue, [cancel({ scoreAfter: { home: 1, away: 0 } })], 5_000))).toBe(5_240);
  });
});

