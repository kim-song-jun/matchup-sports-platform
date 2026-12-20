import { describe, expect, it } from 'vitest';
import {
  TEAM_MATCH_SCHEDULE_TBD,
  buildTeamMatchSchedule,
  describeScheduleDay,
  isChronologicalSort,
  kstDateKey,
} from './team-matches.schedule';
import { getTeamMatchListViewModel } from './team-matches.view-model';
import type { TeamMatchModel } from './team-matches.types';

const base = getTeamMatchListViewModel().matches[0];
// 2026-12-20 12:00 KST, a Sunday.
const NOW = new Date('2026-12-20T03:00:00Z');

function row(id: string, startsAt: string | null): TeamMatchModel {
  return { ...base, id, startsAt };
}

describe('kstDateKey', () => {
  it('uses the KST calendar day, not the UTC one', () => {
    // 23:30 UTC on the 19th is 08:30 KST on the 20th.
    expect(kstDateKey('2026-12-19T23:30:00Z')).toBe('2026-12-20');
    expect(kstDateKey('2026-12-20T14:59:00Z')).toBe('2026-12-20');
    expect(kstDateKey('2026-12-20T15:00:00Z')).toBe('2026-12-21');
  });

  it.each([null, undefined, '', 'not-a-date'])('has no day for %j', (value) => {
    expect(kstDateKey(value)).toBeNull();
  });
});

describe('describeScheduleDay', () => {
  it.each([
    ['2026-12-19T03:00:00Z', '어제'],
    ['2026-12-21T03:00:00Z', '내일'],
    ['2026-12-20T00:10:00Z', '오늘'],
    ['2026-12-20T14:30:00Z', '오늘'],
  ])('prefixes %s with a relative word', (startsAt, word) => {
    expect(describeScheduleDay(startsAt, NOW)).toMatch(new RegExp(`^${word} · `));
  });

  it('judges today by the KST day even when UTC is still the previous date', () => {
    // 00:30 KST on the 21st is 15:30 UTC on the 20th — tomorrow for a viewer in Korea.
    expect(describeScheduleDay('2026-12-20T15:30:00Z', NOW)).toMatch(/^내일 · /);
  });

  it('writes only the date for days further away', () => {
    expect(describeScheduleDay('2026-12-22T03:00:00Z', NOW)).toBe('12월 22일 (화)');
  });

  it('says the schedule is not decided instead of showing an epoch date', () => {
    expect(describeScheduleDay(null, NOW)).toBe(TEAM_MATCH_SCHEDULE_TBD);
  });
});

describe('isChronologicalSort', () => {
  it.each([undefined, '', 'recommended'] as const)('treats %j as time-ordered', (sort) => {
    expect(isChronologicalSort(sort)).toBe(true);
  });

  it.each(['deadline', 'latest'] as const)('does not treat %s as time-ordered', (sort) => {
    expect(isChronologicalSort(sort)).toBe(false);
  });
});

describe('buildTeamMatchSchedule', () => {
  const rows = [
    row('a', '2026-12-20T01:00:00Z'),
    row('b', '2026-12-20T05:00:00Z'),
    row('c', '2026-12-22T05:00:00Z'),
  ];

  it('opens a group at the first row and again whenever the KST day changes', () => {
    const items = buildTeamMatchSchedule(rows, { dateHeaders: true, now: NOW });

    expect(items.map((item) => (item.kind === 'header' ? `H:${item.label}` : item.match.id))).toEqual([
      expect.stringMatching(/^H:오늘 · /), 'a', 'b', 'H:12월 22일 (화)', 'c',
    ]);
  });

  it('keeps the server order and repeats a day header when the server comes back to it', () => {
    // The API orders by state group first, so a later group can start on an earlier day again.
    const items = buildTeamMatchSchedule(
      [row('a', '2026-12-22T01:00:00Z'), row('b', '2026-12-20T05:00:00Z'), row('c', '2026-12-22T09:00:00Z')],
      { dateHeaders: true, now: NOW },
    );

    expect(items.filter((item) => item.kind === 'header')).toHaveLength(3);
    expect(items.flatMap((item) => (item.kind === 'match' ? [item.match.id] : []))).toEqual(['a', 'b', 'c']);
  });

  it('groups rows without a start time under their own header', () => {
    const items = buildTeamMatchSchedule([row('a', null), row('b', null), row('c', '2026-12-22T05:00:00Z')], { dateHeaders: true, now: NOW });

    expect(items.map((item) => (item.kind === 'header' ? item.label : item.match.id))).toEqual([
      TEAM_MATCH_SCHEDULE_TBD, 'a', 'b', '12월 22일 (화)', 'c',
    ]);
  });

  it('draws no header at all for orders that are not by start time', () => {
    const items = buildTeamMatchSchedule(rows, { dateHeaders: false, now: NOW });

    expect(items.every((item) => item.kind === 'match')).toBe(true);
    expect(items).toHaveLength(rows.length);
  });

  it('numbers rows from 1 without counting headers', () => {
    const items = buildTeamMatchSchedule(rows, { dateHeaders: true, now: NOW });

    expect(items.flatMap((item) => (item.kind === 'match' ? [item.position] : []))).toEqual([1, 2, 3]);
  });

  it('gives every header a distinct key even for the same day', () => {
    const items = buildTeamMatchSchedule(
      [row('a', '2026-12-22T01:00:00Z'), row('b', '2026-12-20T05:00:00Z'), row('c', '2026-12-22T09:00:00Z')],
      { dateHeaders: true, now: NOW },
    );
    const keys = items.flatMap((item) => (item.kind === 'header' ? [item.key] : []));

    expect(new Set(keys).size).toBe(keys.length);
  });
});
