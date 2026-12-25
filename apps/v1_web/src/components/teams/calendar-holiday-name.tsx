import { krHolidayName } from '@/lib/kr-holidays';

/**
 * 달력에서 고른 날 제목 뒤에 붙는 공휴일 이름(" · 성탄절") — 공휴일이 아니면 아무것도 그리지 않는다.
 * 날짜 칸은 빨간 숫자로만 공휴일을 알리므로(2026-12-22 사용자 확정 A안), 이름은 여기서 글자로 읽힌다.
 */
export function CalendarHolidayName({ dateKey }: { dateKey: string }) {
  const name = krHolidayName(dateKey);
  if (!name) return null;
  return <span className="tm-cal-holiday-name"> · {name}</span>;
}
