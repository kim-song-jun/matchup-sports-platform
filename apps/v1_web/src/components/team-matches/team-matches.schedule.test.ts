import { describe, expect, it } from 'vitest';
import {
  TEAM_MATCH_SCHEDULE_TBD,
  buildTeamMatchSchedule,
  describeScheduleDay,
  isChronologicalSort,
  kstDateKey,
} from './team-matches.schedule';
import { getTeamMatchListViewModel } from './team-matches.view-model';
import type { V1TeamMatchListGroup } from '@/types/api';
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
  const inGroup = (id: string, startsAt: string | null, listGroup: V1TeamMatchListGroup, listPreferredRegion = false): TeamMatchModel => ({
    ...row(id, startsAt), listGroup, listPreferredRegion,
  });
  const outline = (items: ReturnType<typeof buildTeamMatchSchedule>) =>
    items.map((item) => (item.kind === 'match' ? item.match.id : `${item.kind === 'group' ? 'G' : 'D'}:${item.label}`));

  it('opens a day header at the first row and again whenever the KST day changes', () => {
    const items = buildTeamMatchSchedule(rows, { dateHeaders: true, now: NOW });

    expect(outline(items)).toEqual([expect.stringMatching(/^D:오늘 · /), 'a', 'b', 'D:12월 22일 (화)', 'c']);
  });

  it('groups rows without a start time under their own header', () => {
    const items = buildTeamMatchSchedule([row('a', null), row('b', null), row('c', '2026-12-22T05:00:00Z')], { dateHeaders: true, now: NOW });

    expect(outline(items)).toEqual([`D:${TEAM_MATCH_SCHEDULE_TBD}`, 'a', 'b', 'D:12월 22일 (화)', 'c']);
  });

  it('draws no header at all for orders that are not by start time and carry no group', () => {
    const items = buildTeamMatchSchedule(rows, { dateHeaders: false, now: NOW });

    expect(items.every((item) => item.kind === 'match')).toBe(true);
    expect(items).toHaveLength(rows.length);
  });

  it('numbers rows from 1 without counting headers', () => {
    const items = buildTeamMatchSchedule(
      [inGroup('a', '2026-12-20T05:00:00Z', 'open'), inGroup('b', '2026-12-22T05:00:00Z', 'open'), inGroup('c', '2026-12-21T05:00:00Z', 'closed')],
      { dateHeaders: true, now: NOW },
    );

    expect(items.flatMap((item) => (item.kind === 'match' ? [item.position] : []))).toEqual([1, 2, 3]);
  });

  describe('state groups', () => {
    // The server orders by state group first, so the day sequence restarts (and an ended group runs backwards).
    const serverOrder = [
      inGroup('live', '2026-12-20T05:00:00Z', 'live'),
      inGroup('open-a', '2026-12-21T05:00:00Z', 'open'),
      inGroup('open-b', '2026-12-27T05:00:00Z', 'open'),
      inGroup('closed', '2026-12-20T09:00:00Z', 'closed'),
      inGroup('ended-a', '2026-12-19T05:00:00Z', 'ended'),
      inGroup('ended-b', '2026-12-15T05:00:00Z', 'ended'),
      inGroup('tbd', null, 'unscheduled'),
    ];

    it('opens a labelled run at every group change and restarts the day headers inside it', () => {
      const items = buildTeamMatchSchedule(serverOrder, { dateHeaders: true, now: NOW });

      expect(outline(items)).toEqual([
        'G:진행 중', expect.stringMatching(/^D:오늘 · /), 'live',
        'G:신청 가능', expect.stringMatching(/^D:내일 · /), 'open-a', 'D:12월 27일 (일)', 'open-b',
        'G:신청 마감', expect.stringMatching(/^D:오늘 · /), 'closed',
        'G:끝난 경기', expect.stringMatching(/^D:어제 · /), 'ended-a', 'D:12월 15일 (화)', 'ended-b',
        'G:일정 미정', 'tbd',
      ]);
    });

    it('keeps the server order and never merges rows of different groups under one day header', () => {
      const items = buildTeamMatchSchedule(
        [inGroup('a', '2026-12-22T01:00:00Z', 'open'), inGroup('b', '2026-12-22T05:00:00Z', 'closed')],
        { dateHeaders: true, now: NOW },
      );

      expect(outline(items)).toEqual(['G:신청 가능', 'D:12월 22일 (화)', 'a', 'G:신청 마감', 'D:12월 22일 (화)', 'b']);
    });

    it('labels the groups without day headers for orders that are not by start time', () => {
      const items = buildTeamMatchSchedule(serverOrder, { dateHeaders: false, now: NOW });

      expect(outline(items).filter((entry) => entry.startsWith('D:'))).toEqual([]);
      expect(outline(items).filter((entry) => entry.startsWith('G:'))).toEqual(['G:진행 중', 'G:신청 가능', 'G:신청 마감', 'G:끝난 경기', 'G:일정 미정']);
    });

    it('splits a group at the 내 지역 boundary and names the rest so the plain label does not claim them', () => {
      const items = buildTeamMatchSchedule(
        [
          inGroup('open-mine', '2026-12-21T05:00:00Z', 'open', true),
          inGroup('open-other', '2026-12-21T07:00:00Z', 'open'),
          inGroup('closed-other', '2026-12-21T09:00:00Z', 'closed'),
        ],
        { dateHeaders: true, now: NOW },
      );

      expect(outline(items)).toEqual([
        'G:신청 가능 · 내 지역', expect.stringMatching(/^D:내일 · /), 'open-mine',
        'G:신청 가능 · 다른 지역', expect.stringMatching(/^D:내일 · /), 'open-other',
        'G:신청 마감', expect.stringMatching(/^D:내일 · /), 'closed-other',
      ]);
    });

    it('leaves a group that has no 내 지역 rows with its plain label', () => {
      const items = buildTeamMatchSchedule(
        [inGroup('live-mine', '2026-12-20T05:00:00Z', 'live', true), inGroup('closed-other', '2026-12-21T09:00:00Z', 'closed')],
        { dateHeaders: false, now: NOW },
      );

      expect(outline(items)).toEqual(['G:진행 중 · 내 지역', 'live-mine', 'G:신청 마감', 'closed-other']);
    });

    it('gives every header a distinct key even for the same day or label', () => {
      const items = buildTeamMatchSchedule(
        [inGroup('a', '2026-12-22T01:00:00Z', 'open', true), inGroup('b', '2026-12-22T05:00:00Z', 'open'), inGroup('c', '2026-12-22T09:00:00Z', 'closed')],
        { dateHeaders: true, now: NOW },
      );
      const keys = items.flatMap((item) => (item.kind === 'match' ? [] : [item.key]));

      expect(keys).toHaveLength(6);
      expect(new Set(keys).size).toBe(keys.length);
    });
  });
});
