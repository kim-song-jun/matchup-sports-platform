import type { RentalPriceRule } from '@/types/rental';
import { minuteLabel, WEEKDAYS } from '../rental-format';

export const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** 같은 시간·같은 가격인 요일 규칙을 한 줄로 묶는다. 요일은 월요일부터 적는다. */
export function groupPriceRules(rules: RentalPriceRule[]) {
  const groups = new Map<string, RentalPriceRule[]>();
  for (const rule of rules) {
    const key = `${rule.startMinute}-${rule.endMinute}-${rule.priceWon}`;
    groups.set(key, [...(groups.get(key) ?? []), rule]);
  }
  return [...groups.entries()]
    .sort(([, a], [, b]) => a[0].startMinute - b[0].startMinute || a[0].priceWon - b[0].priceWon)
    .map(([key, list]) => {
      const days = [...new Set(list.map((r) => r.weekday))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      const name = days.length === 7 ? '매일' : days.map((d) => WEEKDAYS[d]).join('·');
      return { key, rules: list, priceWon: list[0].priceWon, label: `${name} ${minuteLabel(list[0].startMinute)}~${minuteLabel(list[0].endMinute)}` };
    });
}
