import { formatKstMonthDayTime, formatKstTime } from '../../common/kst-datetime';
import { kstParts } from '../../common/quiet-hours';

export type ScheduleTimeChange = { previousStartAt: Date; previousEndAt: Date; startAt: Date; endAt: Date };

/** "10/6 (화) 19:00 → 21:00". 날짜가 달라졌을 때만 새 날짜를 다시 적는다. */
function instantChange(previous: Date, next: Date): string {
  const sameDay = kstParts(previous).dateKey === kstParts(next).dateKey;
  return `${formatKstMonthDayTime(previous)} → ${sameDay ? formatKstTime(next) : formatKstMonthDayTime(next)}`;
}

/** 알림 본문의 `{when}` — 시작이 바뀌었으면 시작을, 종료만 바뀌었으면 종료를 옛 값 → 새 값으로 말한다. */
export function scheduleTimeChangeText(change: ScheduleTimeChange): string {
  if (change.previousStartAt.getTime() !== change.startAt.getTime()) {
    return instantChange(change.previousStartAt, change.startAt);
  }
  return `종료 ${instantChange(change.previousEndAt, change.endAt)}`;
}
