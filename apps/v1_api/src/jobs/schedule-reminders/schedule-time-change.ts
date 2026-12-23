import { formatKstMonthDayTime, formatKstTime } from '../../common/kst-datetime';
import { kstParts } from '../../common/quiet-hours';

/** 응답 마감이 바뀐 일정이면 옛 값 → 새 값(null 은 마감 없음). 안 바뀌었으면 없다. */
export type ScheduleRsvpDeadlineChange = { previous: Date | null; next: Date | null };

export type ScheduleTimeChange = {
  previousStartAt: Date;
  previousEndAt: Date;
  startAt: Date;
  endAt: Date;
  rsvpDeadline?: ScheduleRsvpDeadlineChange;
  /** 장소를 바꾼 수정이면 참. */
  placeChanged?: boolean;
};

/** "10/6 (화) 19:00 → 21:00". 날짜가 달라졌을 때만 새 날짜를 다시 적는다. */
function instantChange(previous: Date, next: Date): string {
  const sameDay = kstParts(previous).dateKey === kstParts(next).dateKey;
  return `${formatKstMonthDayTime(previous)} → ${sameDay ? formatKstTime(next) : formatKstMonthDayTime(next)}`;
}

function rsvpDeadlineChangeText({ previous, next }: ScheduleRsvpDeadlineChange): string {
  if (next === null) return '응답 마감이 없어졌어요';
  if (previous === null) return `응답 마감 ${formatKstMonthDayTime(next)}`;
  return `응답 마감 ${instantChange(previous, next)}`;
}

/**
 * 알림 본문의 `{when}` — 시작이 바뀌었으면 시작을, 종료만 바뀌었으면 종료를 옛 값 → 새 값으로 말한다.
 * 응답 마감이 바뀌었으면 그 문장을 덧붙이고, 마감만 바뀌었으면 마감 문장만 말한다.
 */
export function scheduleTimeChangeText(change: ScheduleTimeChange, placeName: string | null = null): string {
  const startChanged = change.previousStartAt.getTime() !== change.startAt.getTime();
  const endChanged = change.previousEndAt.getTime() !== change.endAt.getTime();
  const parts: string[] = [];
  if (startChanged) parts.push(instantChange(change.previousStartAt, change.startAt));
  else if (endChanged || (change.rsvpDeadline === undefined && !change.placeChanged)) parts.push(`종료 ${instantChange(change.previousEndAt, change.endAt)}`);
  if (change.rsvpDeadline !== undefined) parts.push(rsvpDeadlineChangeText(change.rsvpDeadline));
  if (change.placeChanged) parts.push(`장소 ${placeName ?? '미정'}`);
  return parts.join(' · ');
}
