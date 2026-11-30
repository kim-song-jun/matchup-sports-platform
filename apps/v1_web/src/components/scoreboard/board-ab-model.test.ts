import { describe, expect, it } from 'vitest';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { SB_TODAY_KST, makeEntry, makeScorer } from '@/test/msw/scoreboard-fixtures';
import { SB_NOW_MS } from '@/test/scoreboard-fake-clock';
import { fieldView, recentEnded, scorerLines } from './board-ab-model';
import { SCOREBOARD_TIMING } from './scoreboard-constants';

const FIELD = { id: 'field-a', name: 'A구장' };
const NOW = SB_NOW_MS; // 14:08:21 KST

/** 한국 시각 2026-12-06 시·분(또는 다른 날짜)을 UTC ISO 로. */
function kst(hour: number, minute = 0, date = SB_TODAY_KST): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + ((hour - 9) * 60 + minute) * 60_000).toISOString();
}

const live = (id: string, hour: number, minute = 0) =>
  makeEntry({ fixtureId: id, status: 'live', scheduledAt: kst(hour, minute) });
const scheduled = (id: string, hour: number, minute: number, date = SB_TODAY_KST) =>
  makeEntry({ fixtureId: id, status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null, scheduledAt: kst(hour, minute, date) });
const ended = (id: string, hour: number, minute = 0, date = SB_TODAY_KST) =>
  makeEntry({
    fixtureId: id,
    status: 'ended',
    resultState: 'official',
    scoreStatus: 'official',
    score: { home: 2, away: 1, penalties: null },
    clock: null,
    scheduledAt: kst(hour, minute, date),
  });

const ctx = (endedSeenAtMs: Map<string, number> = new Map()) => ({ nowMs: NOW, endedSeenAtMs, todayKst: SB_TODAY_KST });

describe('fieldView', () => {
  it('진행 중 → 방금 끝남 → 다음 경기 → 마지막 경기 순으로 우선한다', () => {
    const entries = [ended('done', 12), scheduled('next-1', 14, 30), scheduled('next-2', 14, 55)];
    const seenNow = new Map([['done', NOW - 10_000]]);

    expect(fieldView([...entries, live('now', 14)], FIELD, ctx(seenNow))?.mode).toBe('live');
    expect(fieldView(entries, FIELD, ctx(seenNow))?.mode).toBe('recent');
    expect(fieldView(entries, FIELD, ctx())?.mode).toBe('next');
    expect(fieldView([ended('done', 12)], FIELD, ctx())?.mode).toBe('last');
  });

  it('끝난 지 60초가 지나면 방금 끝난 경기가 아니다', () => {
    const entries = [ended('done', 12), scheduled('next-1', 14, 30)];
    const justInside = new Map([['done', NOW - SCOREBOARD_TIMING.resultHoldMs]]);
    const justOutside = new Map([['done', NOW - SCOREBOARD_TIMING.resultHoldMs - 1]]);

    expect(fieldView(entries, FIELD, ctx(justInside))?.mode).toBe('recent');
    expect(fieldView(entries, FIELD, ctx(justOutside))?.mode).toBe('next');
  });

  it('같은 구장에 진행 중이 둘이면 예정 시각이 이른 경기를 크게 보이고, 다음 경기 목록에는 예정 경기만 담는다', () => {
    const view = fieldView([live('late', 14, 20), live('early', 14, 0), scheduled('next-1', 14, 30)], FIELD, ctx());

    expect(view?.entry.fixtureId).toBe('early');
    expect(view?.upcoming.map((entry) => entry.fixtureId)).toEqual(['next-1']);
  });

  it('다음 경기를 크게 보일 때는 그 경기를 다음 경기 목록에서 뺀다', () => {
    const view = fieldView([scheduled('next-2', 14, 55), scheduled('next-1', 14, 30), scheduled('next-3', 15, 20)], FIELD, ctx());

    expect(view?.entry.fixtureId).toBe('next-1');
    expect(view?.upcoming.map((entry) => entry.fixtureId)).toEqual(['next-2', 'next-3']);
  });

  it('시작 시각이 지났어도 오늘 시작하지 않은 경기는 다음 경기다(지연)', () => {
    const view = fieldView([scheduled('delayed', 13, 30)], FIELD, ctx());

    expect(view?.mode).toBe('next');
    expect(view?.entry.fixtureId).toBe('delayed');
  });

  it('마지막 경기는 오늘 끝난 것만이고, 지난 날 경기만 있으면 보일 것이 없다', () => {
    const lastWeek = ended('old', 12, 0, '2026-11-29');

    expect(fieldView([lastWeek], FIELD, ctx())).toBeNull();
    expect(fieldView([lastWeek, ended('today-early', 10), ended('today-late', 12)], FIELD, ctx())?.entry.fixtureId).toBe('today-late');
  });

  it('다른 구장 경기는 보지 않는다', () => {
    const elsewhere = makeEntry({ fixtureId: 'other', fieldId: 'field-b', fieldName: 'B구장', status: 'live' });

    expect(fieldView([elsewhere], FIELD, ctx())).toBeNull();
  });
});

describe('scorerLines', () => {
  it('그 쪽 득점자만 경기 시각순(구간 → 분)으로, 번호·이름·올림 분으로 적는다 — 후반 골은 구간 이름이 붙는다', () => {
    const entry = makeEntry({
      scorers: [
        makeScorer({ participantName: '이서준', jerseyNumber: 9, period: 2, clockMs: 3 * 60_000 }),
        makeScorer({ participantName: '김민수', jerseyNumber: 10, period: 1, clockMs: 11 * 60_000 + 30_000 }),
        makeScorer({ side: 'away', participantName: '박도윤', jerseyNumber: 7, period: 1, clockMs: 2 * 60_000 }),
      ],
    });

    expect(scorerLines(entry, 'home').map((line) => [line.who, line.minute])).toEqual([
      ['10번 김민수', '12′'],
      ['9번 이서준', '후반 3′'],
    ]);
    expect(scorerLines(entry, 'away').map((line) => line.who)).toEqual(['7번 박도윤']);
  });

  it('공개 동의가 없어 이름·번호가 비면 이름 줄을 빼고 시각만 남긴다', () => {
    const entry = makeEntry({
      scorers: [
        makeScorer({ participantName: null, jerseyNumber: null, clockMs: 5 * 60_000 }),
        makeScorer({ participantName: '김민수', jerseyNumber: null, period: 2, clockMs: 1 * 60_000 }),
      ],
    });

    expect(scorerLines(entry, 'home').map((line) => [line.who, line.minute])).toEqual([
      [null, '5′'],
      ['김민수', '후반 1′'],
    ]);
  });

  it('구간 이름은 둘째 구간부터 — 단판의 정규 구간은 분만, 단판 뒤 연장은 연장 이름', () => {
    const scorer = (period: number | null, clockMs: number | null) => makeScorer({ period, clockMs });
    const minutes = (entry: PublicScheduleEntry) => scorerLines(entry, 'home').map((line) => line.minute);

    expect(minutes(makeEntry({ periodCount: 2, scorers: [scorer(1, 12 * 60_000), scorer(2, 3 * 60_000)] }))).toEqual(['12′', '후반 3′']);
    expect(minutes(makeEntry({ periodCount: 1, scorers: [scorer(1, 9 * 60_000), scorer(2, 2 * 60_000), scorer(3, 1 * 60_000)] }))).toEqual([
      '9′',
      '연장 전반 2′',
      '연장 후반 1′',
    ]);
    expect(minutes(makeEntry({ periodCount: null, scorers: [scorer(2, 3 * 60_000)] }))).toEqual(['후반 3′']);
  });

  it('기록 시각이 없으면 구간 이름도 붙이지 않는다', () => {
    const entry = makeEntry({ scorers: [makeScorer({ period: 2, clockMs: null })] });

    expect(scorerLines(entry, 'home')[0].minute).toBe('');
  });

  it('자책골 표시를 싣는다', () => {
    const entry = makeEntry({ scorers: [makeScorer({ ownGoal: true })] });

    expect(scorerLines(entry, 'home')[0].ownGoal).toBe(true);
  });

  it('점수 공개 정책이 아니면 득점자를 내지 않는다 — 득점자 줄로 점수를 거꾸로 알려 주지 않는다', () => {
    const entry = makeEntry({ scoreStatus: 'unavailable', score: null, scorers: [makeScorer()] });

    expect(scorerLines(entry, 'home')).toEqual([]);
  });
});

describe('recentEnded', () => {
  it('끝나는 것을 본 경기만, 본 시각이 늦은 순으로 limit 개', () => {
    const entries: PublicScheduleEntry[] = [ended('e1', 10), ended('e2', 11), ended('e3', 12), ended('e4', 13), ended('unseen', 9), live('now', 14)];
    const seen = new Map([
      ['e1', NOW - 400_000],
      ['e2', NOW - 300_000],
      ['e3', NOW - 100_000],
      ['e4', NOW - 200_000],
    ]);

    expect(recentEnded(entries, seen, 3).map((entry) => entry.fixtureId)).toEqual(['e3', 'e4', 'e2']);
  });
});
