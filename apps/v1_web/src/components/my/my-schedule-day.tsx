import { CalendarHolidayName } from '@/components/teams/calendar-holiday-name';
import { dayLabel, type TeamCalendarEntry } from '@/components/teams/team-schedule-calendar.model';
import type { V1MyScheduleItem } from '@/types/api';
import { MyScheduleEntryRow } from './my-schedule-entry-row';

/** 마이페이지에서 고른 날의 일정 — 접은 한 주 줄과 펼친 한 달 달력이 같이 쓴다. */
export function MyScheduleDay({ selected, today, entries, items }: {
  selected: string;
  today: string;
  entries: readonly TeamCalendarEntry[];
  items: readonly V1MyScheduleItem[] | undefined;
}) {
  return (
    <div className="tm-my-month-panel-day">
      <h3 className="tm-text-label tm-my-month-today">
        {selected === today ? `오늘 · ${dayLabel(selected)}` : dayLabel(selected)}
        <CalendarHolidayName dateKey={selected} />
      </h3>
      {entries.length > 0 ? (
        <ul className="tm-my-rows">
          {entries.map((entry) => <MyScheduleEntryRow key={entry.key} entry={entry} items={items} />)}
        </ul>
      ) : (
        <p className="tm-text-caption tm-my-month-panel-empty">이 날은 일정이 없어요</p>
      )}
    </div>
  );
}
