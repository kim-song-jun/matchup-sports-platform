'use client';

import { krHolidayName } from '@/lib/kr-holidays';
import {
  TEAM_CALENDAR_KINDS,
  TEAM_CALENDAR_KIND_TONE,
  WEEKDAY_LABELS,
  countsOnCalendar,
  dayLabel,
  weekdayIndex,
  type TeamCalendarEntry,
  type TeamCalendarKind,
} from './team-schedule-calendar.model';

/** 달력의 날짜 한 칸 — 팀 달력(한 주·한 달)과 마이페이지의 한 주 줄·월 달력이 같이 쓴다. */
function dayKinds(entries: readonly TeamCalendarEntry[] | undefined): TeamCalendarKind[] {
  const kinds = new Set<TeamCalendarKind>();
  for (const entry of entries ?? []) if (countsOnCalendar(entry)) kinds.add(entry.kind);
  return TEAM_CALENDAR_KINDS.filter((kind) => kinds.has(kind));
}

export function CalendarDayButton({ day, selected, today, entries, outside, onSelect, compact }: {
  day: string;
  selected: boolean;
  today: boolean;
  entries: TeamCalendarEntry[] | undefined;
  outside?: boolean;
  onSelect: (day: string) => void;
  compact?: boolean;
}) {
  const kinds = dayKinds(entries);
  const count = (entries ?? []).filter(countsOnCalendar).length;
  // 공휴일은 일요일처럼 빨간 숫자로 칠하고(2026-12-22 사용자 확정 A안), 이름은 화면 읽기 라벨과 고른 날 제목에 글자로 둔다.
  const holiday = krHolidayName(day);
  const label = `${dayLabel(day)}${today ? ', 오늘' : ''}${holiday ? `, ${holiday}` : ''}${count > 0 ? `, 일정 ${count}개` : ', 일정 없음'}`;
  const className = [
    'tm-team-cal-day',
    selected ? 'is-selected' : '',
    today ? 'is-today' : '',
    outside ? 'is-outside' : '',
    weekdayIndex(day) === 6 ? 'is-sunday' : '',
    holiday ? 'is-holiday' : '',
  ].filter(Boolean).join(' ');
  return (
    <button type="button" className={className} aria-pressed={selected} aria-label={label} onClick={() => onSelect(day)}>
      {compact ? null : <span className="tm-team-cal-day-week" aria-hidden="true">{WEEKDAY_LABELS[weekdayIndex(day)]}</span>}
      <span className="tm-team-cal-day-num tab-num" aria-hidden="true">{Number(day.slice(8))}</span>
      <span className="tm-team-cal-dots" aria-hidden="true">
        {kinds.slice(0, 3).map((kind) => (
          <span key={kind} className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[kind]}`} />
        ))}
      </span>
    </button>
  );
}
