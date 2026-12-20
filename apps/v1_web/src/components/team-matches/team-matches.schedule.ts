/**
 * Date grouping for the /team-matches schedule list. Pure so the grouping rules can be tested without
 * rendering; every date is the KST calendar day (see lib/kst-calendar.ts).
 */
import { formatCardDate } from '@/lib/date-utils';
import { DAY_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import type { TeamMatchListViewModel, TeamMatchModel } from './team-matches.types';

type ListSort = NonNullable<TeamMatchListViewModel['filterSheet']>['sort'];

export const TEAM_MATCH_SCHEDULE_TBD = '일정 미정';

/**
 * The server orders rows by start time inside each state group, except under 마감임박 (deadline) and
 * 최신순 (registration time). Date headers only make sense when the day sequence follows the order.
 */
export function isChronologicalSort(sort: ListSort | undefined): boolean {
  return sort === undefined || sort === '' || sort === 'recommended';
}

/** KST calendar day of an instant, or null when there is no usable start time. */
export function kstDateKey(startsAt: string | null | undefined): string | null {
  if (!startsAt) return null;
  const at = new Date(startsAt);
  return Number.isNaN(at.getTime()) ? null : toKstDateString(at);
}

/** "오늘 · 12월 20일 (일)" for yesterday/today/tomorrow, "12월 22일 (화)" for other days. */
export function describeScheduleDay(startsAt: string | null | undefined, now: Date): string {
  const key = kstDateKey(startsAt);
  if (key === null || !startsAt) return TEAM_MATCH_SCHEDULE_TBD;
  const offset = Math.round((kstMidnightMs(key) - kstMidnightMs(toKstDateString(now))) / DAY_MS);
  const relative = offset === 0 ? '오늘' : offset === 1 ? '내일' : offset === -1 ? '어제' : null;
  const day = formatCardDate(startsAt);
  return relative ? `${relative} · ${day}` : day;
}

export type TeamMatchScheduleItem =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'match'; match: TeamMatchModel; position: number };

/**
 * Rows in the order the server sent them. With `dateHeaders`, a header is inserted whenever the KST day
 * changes from the previous row — never re-sorting, so a day can repeat when the server moves on to the
 * next state group. `position` is the 1-based row index (headers excluded) used for click analytics.
 */
export function buildTeamMatchSchedule(
  matches: readonly TeamMatchModel[],
  { dateHeaders, now }: { dateHeaders: boolean; now: Date },
): TeamMatchScheduleItem[] {
  const items: TeamMatchScheduleItem[] = [];
  let previousDay: string | null | undefined;
  matches.forEach((match, index) => {
    if (dateHeaders) {
      const day = kstDateKey(match.startsAt);
      if (previousDay === undefined || day !== previousDay) {
        items.push({ kind: 'header', key: `${day ?? 'tbd'}-${index}`, label: describeScheduleDay(match.startsAt, now) });
      }
      previousDay = day;
    }
    items.push({ kind: 'match', match, position: index + 1 });
  });
  return items;
}
