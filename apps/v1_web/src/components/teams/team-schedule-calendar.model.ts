import type { InternalMatchListItem } from '@/hooks/use-team-internal-matches';
import type { V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import { DAY_MS, KST_OFFSET_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import type { V1AttendanceStatus, V1ScheduleState, V1TeamScheduleListItem } from '@/types/api';
import { scheduleLinkedMatchKind } from '@/components/team-schedules/team-schedules.view-model';

/**
 * 팀 상세 [일정] 탭(E안 — 기본은 한 주, 펼치면 한 달)의 계산. 화면 없이 시험할 수 있게 순수 함수만 둔다.
 *
 * 세 출처를 한 줄 목록으로 합친다.
 * - 팀 일정(`/teams/:id/schedules`) — 훈련·이벤트, 그리고 매치와 이어진 MATCH 일정. 기간(from·to)으로 읽는다.
 * - 다가오는 경기(`/teams/:id/upcoming-games`) — 대회·리그·친선. 앞으로의 경기만 오고 명단·전술 입구가 있다.
 * - 팀 내 경기(`/teams/:id/internal-matches`) — 팀원끼리 나눠 뛴 경기 기록. 최근 것부터 온다.
 *
 * 날짜는 전부 KST 달력 날짜 `'YYYY-MM-DD'`(`lib/kst-calendar.ts` 규칙)로 다룬다 — 브라우저 타임존을 쓰면 해외에서 본
 * 팀원이 다른 날에 일정을 보게 된다.
 */

export type TeamCalendarKind = 'LEAGUE' | 'TOURNAMENT' | 'FRIENDLY' | 'INTERNAL' | 'TRAINING' | 'EVENT';

/** 색 설명·칩 순서. 경기(공식→친선→팀 안) 다음 모임. */
export const TEAM_CALENDAR_KINDS: readonly TeamCalendarKind[] = ['LEAGUE', 'TOURNAMENT', 'FRIENDLY', 'INTERNAL', 'TRAINING', 'EVENT'];

/** 종류 칩 글자. 대회·리그·친선은 팀 경기 종류 배지(`team-game-kind-badge.tsx`)·기록 탭과 같은 말이다. */
export const TEAM_CALENDAR_KIND_LABEL: Record<TeamCalendarKind, string> = {
  LEAGUE: '리그',
  TOURNAMENT: '대회',
  FRIENDLY: '친선',
  INTERNAL: '자체전',
  TRAINING: '훈련',
  EVENT: '이벤트',
};

/** 달력 점 색 안내([?] 말풍선)에 쓰는 한 줄 설명. */
export const TEAM_CALENDAR_KIND_HINT: Record<TeamCalendarKind, string> = {
  LEAGUE: '리그 경기',
  TOURNAMENT: '대회 경기',
  FRIENDLY: '친선 매치',
  INTERNAL: '팀 내 경기(자체전)',
  TRAINING: '훈련 일정',
  EVENT: '모임·행사 등',
};

/**
 * 종류 색(줄 막대·달력 점이 같이 쓴다). 대회 파랑·리그 초록은 팀 경기 종류 배지와 같다. 친선은 회색이면 비활성처럼 읽힌다는
 * 제보로 보라다(2026-12-07 사용자 확정 시안).
 */
export const TEAM_CALENDAR_KIND_TONE: Record<TeamCalendarKind, 'blue' | 'green' | 'purple' | 'orange' | 'teal' | 'yellow'> = {
  TOURNAMENT: 'blue',
  LEAGUE: 'green',
  FRIENDLY: 'purple',
  INTERNAL: 'orange',
  TRAINING: 'teal',
  EVENT: 'yellow',
};

type EntryBase = {
  /** 목록 key — 출처마다 id 공간이 달라 접두어를 붙인다. */
  key: string;
  kind: TeamCalendarKind;
  /** KST 날짜. 시각이 아직 정해지지 않은 대회 경기만 null. */
  dateKey: string | null;
  startAt: string | null;
  title: string;
};

export type TeamCalendarScheduleEntry = EntryBase & {
  source: 'schedule';
  schedule: V1TeamScheduleListItem;
  state: V1ScheduleState;
  /** 끝난 시각이 지났는지 — 완료 처리 전이어도 응답 버튼을 두지 않는다. */
  ended: boolean;
};

export type TeamCalendarGameEntry = EntryBase & {
  source: 'game';
  game: V1TeamUpcomingGame;
  /** 같은 매치에 이어진 팀 일정(MATCH). 친선도 이 일정으로 참석·불참 응답을 받는다. */
  schedule: V1TeamScheduleListItem | null;
};

export type TeamCalendarInternalEntry = EntryBase & {
  source: 'internal';
  match: InternalMatchListItem;
};

export type TeamCalendarEntry = TeamCalendarScheduleEntry | TeamCalendarGameEntry | TeamCalendarInternalEntry;

/** 팀 일정 한 줄의 종류. MATCH 일정은 이어진 경기로 리그·대회·친선을 가른다. */
export function scheduleCalendarKind(schedule: Pick<V1TeamScheduleListItem, 'type' | 'linkedMatch' | 'isInternalMatch'>): TeamCalendarKind {
  if (schedule.isInternalMatch) return 'INTERNAL';
  if (schedule.type === 'TRAINING') return 'TRAINING';
  if (schedule.type === 'EVENT') return 'EVENT';
  return schedule.linkedMatch ? scheduleLinkedMatchKind(schedule.linkedMatch) : 'FRIENDLY';
}

const dateKeyOf = (iso: string | null): string | null => {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : toKstDateString(new Date(ms));
};

/**
 * 세 출처를 시각순 한 목록으로. 같은 매치가 "다가오는 경기"와 MATCH 팀 일정 양쪽에 있으면 경기 줄 하나로 합친다
 * (경기 줄에 명단·전술 입구가 있고, 일정은 응답을 받는 데만 붙인다). 지난 매치는 다가오는 경기에 없으니 일정 줄로 남는다.
 */
export function mergeTeamCalendarEntries({
  schedules,
  games,
  internalMatches,
  now,
}: {
  schedules: readonly V1TeamScheduleListItem[];
  games: readonly V1TeamUpcomingGame[];
  internalMatches: readonly InternalMatchListItem[];
  now: Date;
}): TeamCalendarEntry[] {
  // 참석 투표로 연 팀 내 경기는 팀 일정(이벤트)을 함께 만든다 — 줄은 자체전 쪽 하나만 보인다(투표 중에는 그 줄에서 참석/불참을 받는다).
  const linkedScheduleIds = new Set(internalMatches.flatMap((match) => (match.scheduleId ? [match.scheduleId] : [])));
  const scheduleByMatch = new Map<string, V1TeamScheduleListItem>();
  for (const schedule of schedules) if (schedule.teamMatchId) scheduleByMatch.set(schedule.teamMatchId, schedule);
  const matchedIds = new Set<string>();

  const gameEntries: TeamCalendarGameEntry[] = games.map((game) => {
    const schedule = game.teamMatchId ? scheduleByMatch.get(game.teamMatchId) ?? null : null;
    if (schedule) matchedIds.add(schedule.id);
    return {
      source: 'game',
      key: `game-${game.gameId}`,
      kind: game.competitionKind,
      dateKey: dateKeyOf(game.scheduledAt),
      startAt: game.scheduledAt,
      title: game.opponentName !== null ? `vs ${game.opponentName}` : game.title,
      game,
      schedule,
    };
  });

  const scheduleEntries: TeamCalendarScheduleEntry[] = schedules
    .filter((schedule) => !matchedIds.has(schedule.id) && !linkedScheduleIds.has(schedule.id))
    .map((schedule) => ({
      source: 'schedule',
      key: `schedule-${schedule.id}`,
      kind: scheduleCalendarKind(schedule),
      dateKey: dateKeyOf(schedule.startAt),
      startAt: schedule.startAt,
      title: schedule.title,
      schedule,
      state: schedule.state,
      ended: Date.parse(schedule.endAt) <= now.getTime(),
    }));

  const internalEntries: TeamCalendarInternalEntry[] = internalMatches.map((match) => ({
    source: 'internal',
    key: `internal-${match.id}`,
    kind: 'INTERNAL',
    dateKey: dateKeyOf(match.playedAt),
    startAt: match.playedAt,
    title: '팀 내 경기',
    match,
  }));

  return [...gameEntries, ...scheduleEntries, ...internalEntries].sort((a, b) => {
    // 시각 없는 경기는 맨 뒤(홈 "다음 경기"·옛 다가오는 경기와 같은 규칙).
    if (a.startAt === null || b.startAt === null) return a.startAt === null ? (b.startAt === null ? 0 : 1) : -1;
    return Date.parse(a.startAt) - Date.parse(b.startAt) || a.key.localeCompare(b.key);
  });
}

/** 취소된 일정은 줄로는 남기되 달력 점은 찍지 않는다(2026-12-03 결정 1). */
export function countsOnCalendar(entry: TeamCalendarEntry): boolean {
  return !(entry.source === 'schedule' && entry.state === 'CANCELLED');
}

/** 날짜별로 묶는다. 날짜 없는 경기는 빠진다(따로 "날짜 미정"으로 보인다). */
export function groupByDate(entries: readonly TeamCalendarEntry[]): Map<string, TeamCalendarEntry[]> {
  const map = new Map<string, TeamCalendarEntry[]>();
  for (const entry of entries) {
    if (entry.dateKey === null) continue;
    const list = map.get(entry.dateKey) ?? [];
    list.push(entry);
    map.set(entry.dateKey, list);
  }
  return map;
}

/** 아직 응답하지 않은 앞으로의 예정 일정. 옛 서버(필드 없음)에서는 응답 여부를 모르니 null. */
function unansweredUpcomingSchedule(entry: TeamCalendarEntry, now: Date): V1TeamScheduleListItem | null {
  const schedule = entry.source === 'schedule' || entry.source === 'game' ? entry.schedule : null;
  if (!schedule || schedule.state !== 'SCHEDULED') return null;
  if (Date.parse(schedule.endAt) <= now.getTime()) return null;
  if (schedule.myAttendanceStatus === undefined || schedule.myAttendanceStatus !== null) return null;
  return schedule;
}

/** 참석 신청 마감이 지났는지 — 서버는 `rsvpDeadlineAt < 지금`이면 409 RSVP_DEADLINE_PASSED 로 응답을 거절한다. */
function rsvpDeadlinePassed(schedule: Pick<V1TeamScheduleListItem, 'rsvpDeadlineAt'>, now: Date): boolean {
  if (!schedule.rsvpDeadlineAt) return false;
  const deadline = Date.parse(schedule.rsvpDeadlineAt);
  return !Number.isNaN(deadline) && deadline < now.getTime();
}

/**
 * 줄에서 바로 응답을 받을 일정이면 그 일정. 응답하지 않았고(`myAttendanceStatus` null) 아직 끝나지 않았으며 참석 신청
 * 마감도 지나지 않은 예정 일정만 — 응답이 없으면 출석 행도 없어 `expectedVersion: 0` 으로 바로 보낼 수 있다.
 * 이미 응답했으면 바꾸기는 상세에서 한다.
 */
export function answerableSchedule(entry: TeamCalendarEntry, now: Date): V1TeamScheduleListItem | null {
  const schedule = unansweredUpcomingSchedule(entry, now);
  return schedule && !rsvpDeadlinePassed(schedule, now) ? schedule : null;
}

/**
 * 응답하지 않았는데 참석 신청 마감이 지난 일정 — 버튼 대신 "응답 마감"만 보인다(#2666 리뷰: 눌러도 서버가 늘 거절했다).
 * "응답 안 한 일정" 개수에도 넣지 않는다.
 */
export function rsvpClosedWithoutAnswer(entry: TeamCalendarEntry, now: Date): boolean {
  const schedule = unansweredUpcomingSchedule(entry, now);
  return schedule !== null && rsvpDeadlinePassed(schedule, now);
}

/** 이미 한 내 응답. 없거나 모르면 null. */
export function myAnswer(entry: TeamCalendarEntry): V1AttendanceStatus | null {
  const schedule = entry.source === 'schedule' || entry.source === 'game' ? entry.schedule : null;
  return schedule?.myAttendanceStatus ?? null;
}

// ── KST 날짜 계산 ────────────────────────────────────────────────────────────

export function todayKey(now: Date): string {
  return toKstDateString(now);
}

export function addDays(dateKey: string, days: number): string {
  return toKstDateString(new Date(kstMidnightMs(dateKey) + days * DAY_MS));
}

/** 월요일 0 ~ 일요일 6. */
export function weekdayIndex(dateKey: string): number {
  const sunday0 = new Date(kstMidnightMs(dateKey) + KST_OFFSET_MS).getUTCDay();
  return (sunday0 + 6) % 7;
}

export const WEEKDAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'] as const;

/** 그 날이 든 주(월~일) 일곱 날. */
export function weekDays(dateKey: string): string[] {
  const start = addDays(dateKey, -weekdayIndex(dateKey));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function monthKeyOf(dateKey: string): string {
  return dateKey.slice(0, 7);
}

/** 그 달 달력 칸 — 첫 주 월요일부터 마지막 주 일요일까지(5주 또는 6주). */
export function monthGrid(dateKey: string): string[] {
  const first = `${monthKeyOf(dateKey)}-01`;
  const nextFirst = addMonths(first, 1);
  const last = addDays(nextFirst, -1);
  const start = addDays(first, -weekdayIndex(first));
  const end = addDays(last, 6 - weekdayIndex(last));
  const days: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);
  return days;
}

/** 같은 날짜의 다음·이전 달. 그 달에 없는 날(31일 등)은 그 달 마지막 날로. */
export function addMonths(dateKey: string, months: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

/** 그 날이 든 달 달력 전체를 덮는 조회 기간(팀 일정 from·to). 주 보기도 이 기간으로 읽는다 — 주는 늘 그 달 달력 안에 든다. */
export function monthGridRange(dateKey: string): { from: string; to: string } {
  const grid = monthGrid(dateKey);
  return {
    from: new Date(kstMidnightMs(grid[0])).toISOString(),
    to: new Date(kstMidnightMs(addDays(grid[grid.length - 1], 1)) - 1).toISOString(),
  };
}

/** "12월 3일 (목)" */
export function dayLabel(dateKey: string): string {
  const [, m, d] = dateKey.split('-').map(Number);
  return `${m}월 ${d}일 (${WEEKDAY_LABELS[weekdayIndex(dateKey)]})`;
}

/** "2026년 12월" */
export function monthLabel(dateKey: string): string {
  const [y, m] = dateKey.split('-').map(Number);
  return `${y}년 ${m}월`;
}

/**
 * 주 이름 "12월 1주"와 짧은 기간 "11.30 – 12.6".
 * 달을 걸친 주는 목요일이 든 달의 주로 센다(ISO 주와 같은 기준) — 11.30(월)–12.6(일)은 목요일 12.3이라 "12월 1주".
 */
export function weekTitle(dateKey: string): { title: string; range: string } {
  const days = weekDays(dateKey);
  const [, thursdayMonth, thursdayDay] = days[3].split('-').map(Number);
  const short = (key: string) => {
    const [, m, d] = key.split('-').map(Number);
    return `${m}.${d}`;
  };
  return {
    title: `${thursdayMonth}월 ${Math.ceil(thursdayDay / 7)}주`,
    range: `${short(days[0])} – ${short(days[6])}`,
  };
}
