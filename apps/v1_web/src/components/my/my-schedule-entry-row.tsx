import Link from 'next/link';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import {
  TEAM_CALENDAR_KIND_LABEL,
  TEAM_CALENDAR_KIND_TONE,
  dayLabel,
  myAnswer,
  type TeamCalendarEntry,
} from '@/components/teams/team-schedule-calendar.model';
import { attendanceStatusLabel } from '@/components/team-schedules/team-schedules.view-model';
import { formatKstTime } from '@/lib/date-utils';
import type { V1MyScheduleItem } from '@/types/api';

/**
 * 월 달력 아래 일정 한 줄 — 넓은 화면의 월 달력 카드와 폰에서 펼친 달력이 같이 쓴다.
 * 점(일정 종류) · 제목 · (날짜) 시각 · 팀 · 종류 · 내 응답을 보이고 일정 상세로 간다.
 */
export function MyScheduleEntryRow({ entry, items, withDate = false }: {
  entry: TeamCalendarEntry;
  /** `/me/schedule` 응답 — 줄의 팀·상태를 찾는다. */
  items: readonly V1MyScheduleItem[] | undefined;
  /** 다가오는 일정처럼 여러 날이 섞이면 날짜를 앞에 붙인다. */
  withDate?: boolean;
}) {
  const item = items?.find((candidate) => `schedule-${candidate.id}` === entry.key);
  if (!item || !entry.dateKey || !entry.startAt) return null;
  const answer = myAnswer(entry);
  return (
    <li>
      <Link className="tm-my-row tm-pressable" href={`/teams/${item.teamId}/schedules/${item.id}`}>
        <span className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[entry.kind]}`} aria-hidden="true" />
        <span className="tm-my-row-body">
          <span className="tm-text-label">{entry.title}</span>
          <span className="tm-text-caption">
            {[
              `${withDate ? `${dayLabel(entry.dateKey)} ` : ''}${formatKstTime(entry.startAt)}`,
              item.teamName,
              TEAM_CALENDAR_KIND_LABEL[entry.kind],
              item.state === 'CANCELLED' ? '취소됨' : answer ? attendanceStatusLabel(answer) : null,
            ].filter(Boolean).join(' · ')}
          </span>
        </span>
        <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
      </Link>
    </li>
  );
}
