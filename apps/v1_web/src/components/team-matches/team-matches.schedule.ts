/**
 * Date grouping for the /team-matches schedule list. Pure so the grouping rules can be tested without
 * rendering; every date is the KST calendar day (see lib/kst-calendar.ts).
 */
import { formatCardDate } from '@/lib/date-utils';
import { DAY_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import type { V1TeamMatchListGroup } from '@/types/api';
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
  | { kind: 'group'; key: string; label: string }
  | { kind: 'day'; key: string; label: string }
  | { kind: 'match'; match: TeamMatchModel; position: number };

const GROUP_LABEL: Record<V1TeamMatchListGroup, string> = {
  live: '진행 중',
  open: '신청 가능',
  scheduled: '경기 예정',
  closed: '신청 마감',
  ended: '끝난 경기',
  unscheduled: TEAM_MATCH_SCHEDULE_TBD,
};

/** "내 지역" rows lead their group; the rows after them say so, otherwise the plain label would claim the whole group. */
function describeGroup(group: V1TeamMatchListGroup, preferred: boolean, followsPreferred: boolean): string {
  if (preferred) return `${GROUP_LABEL[group]} · 내 지역`;
  return followsPreferred ? `${GROUP_LABEL[group]} · 다른 지역` : GROUP_LABEL[group];
}

/**
 * Rows in the order the server sent them, never re-sorted. Every change of the server's state group (or its
 * "내 지역" sub-group) opens a labelled run, and with `dateHeaders` the day headers restart inside it, so a day
 * can repeat across runs. Rows without a `listGroup` form one unlabelled run. A run in the 일정 미정 group
 * gets no day header because its label already says so. `position` is the 1-based row index (headers
 * excluded) used for click analytics.
 */
export function buildTeamMatchSchedule(
  matches: readonly TeamMatchModel[],
  { dateHeaders, now }: { dateHeaders: boolean; now: Date },
): TeamMatchScheduleItem[] {
  const items: TeamMatchScheduleItem[] = [];
  let previousGroup: V1TeamMatchListGroup | null | undefined;
  let previousPreferred = false;
  let previousDay: string | null | undefined;
  matches.forEach((match, index) => {
    const group = match.listGroup ?? null;
    const preferred = match.listPreferredRegion === true;
    if (index === 0 || group !== previousGroup || preferred !== previousPreferred) {
      if (group !== null) {
        const followsPreferred = group === previousGroup && previousPreferred;
        items.push({ kind: 'group', key: `group-${group}-${index}`, label: describeGroup(group, preferred, followsPreferred) });
      }
      previousDay = undefined;
    }
    previousGroup = group;
    previousPreferred = preferred;
    if (dateHeaders && group !== 'unscheduled') {
      const day = kstDateKey(match.startsAt);
      if (previousDay === undefined || day !== previousDay) {
        items.push({ kind: 'day', key: `${day ?? 'tbd'}-${index}`, label: describeScheduleDay(match.startsAt, now) });
      }
      previousDay = day;
    }
    items.push({ kind: 'match', match, position: index + 1 });
  });
  return items;
}
