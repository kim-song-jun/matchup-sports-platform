import { KST_OFFSET_MS } from '../common/kst-datetime';

/** KST 기준 "YYYY-MM" — 회비를 걷는 달. 월말 밤(UTC 15시 이후)도 KST 달로 센다. */
export function kstPeriod(at: Date): string {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

function parsePeriod(period: string): { year: number; month: number } {
  const [year, month] = period.split('-').map(Number);
  return { year, month };
}

/** "YYYY-MM" 에 달 수를 더한다(음수면 뺀다). */
export function shiftPeriod(period: string, months: number): string {
  const { year, month } = parsePeriod(period);
  const index = year * 12 + (month - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** from 부터 to 까지(둘 다 포함) 오름차순. from 이 더 늦으면 빈 배열. */
export function periodsBetween(from: string, to: string): string[] {
  const periods: string[] = [];
  for (let period = from; period <= to; period = shiftPeriod(period, 1)) periods.push(period);
  return periods;
}

/**
 * 그 달의 납부 기한(KST 날짜, `@db.Date` 로 저장하는 UTC 자정 값). 납부일이 그 달에 없으면(2월 30일 같은)
 * 그 달 마지막 날이다.
 */
export function dueDateFor(period: string, dueDay: number): Date {
  const { year, month } = parsePeriod(period);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(dueDay, lastDay)));
}

/** `@db.Date` 값 → "YYYY-MM-DD". */
export function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}
