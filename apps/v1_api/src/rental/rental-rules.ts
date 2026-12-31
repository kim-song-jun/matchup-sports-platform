import { KST_OFFSET_MS, kstCalendarDate, kstDayStart } from '../common/kst-datetime';

/**
 * 구장 대관의 판단 규칙. DB 를 모르는 순수 함수만 둔다 — 서비스는 이 함수가 답한 대로만 저장한다.
 * 시각은 모두 KST 기준이다(서버 타임존과 무관).
 */

export type BookingStatus = 'waiting' | 'requested' | 'awaiting_payment' | 'confirmed' | 'rejected' | 'expired' | 'cancelled';

/** 코트의 시간을 실제로 차지하는 상태. waiting 은 순서를 기다릴 뿐 시간을 차지하지 않는다. */
export const ALIVE_STATUSES: readonly BookingStatus[] = ['requested', 'awaiting_payment', 'confirmed'];
/** 지울 때 막아야 하는 상태. 기다리는 예약도 사람이 걸려 있으니 포함한다. */
export const OPEN_STATUSES: readonly BookingStatus[] = ['waiting', ...ALIVE_STATUSES];

/** 시범 운영값이다. PG 가 지원하는 최소 기한과 구장 응답 시간을 확인해 조정한다. */
export const RESPOND_WITHIN_MS = 15 * 60_000;
export const PAY_WITHIN_MS = 10 * 60_000;

const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  waiting: ['requested', 'awaiting_payment', 'expired', 'cancelled'],
  requested: ['awaiting_payment', 'rejected', 'expired', 'cancelled'],
  awaiting_payment: ['confirmed', 'expired', 'cancelled'],
  confirmed: ['cancelled'],
  rejected: [],
  expired: [],
  cancelled: [],
};

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function isAlive(status: BookingStatus): boolean {
  return ALIVE_STATUSES.includes(status);
}

/** 상태가 바뀔 때의 기한. 시작 시각보다 늦을 수는 없다. */
export function deadlinesFor(status: BookingStatus, now: Date, startsAt: Date, before?: { respondByAt: Date | null }) {
  const within = (ms: number) => new Date(Math.min(now.getTime() + ms, startsAt.getTime()));
  return {
    respondByAt: status === 'requested' ? within(RESPOND_WITHIN_MS) : (before?.respondByAt ?? null),
    payByAt: status === 'awaiting_payment' ? within(PAY_WITHIN_MS) : null,
  };
}

// ── 가격 ────────────────────────────────────────────────────────────────────

export type DiscountRule = {
  /** 코트의 '할인 적용' 스위치. */
  enabled: boolean;
  discount24hPercent: number;
  discount6hPercent: number;
  minPriceWon: number | null;
  /** 할인하지 않을 시작 시각(KST 시). */
  excludedHours: readonly number[];
};

export type PriceQuote = { baseAmountWon: number; discountPercent: number; amountWon: number };

/**
 * 신청하는 순간의 가격. 시작까지 24시간을 넘게 남았으면 정가, 24시간 이내면 24시간 할인율, 6시간 이내면 6시간 할인율.
 * 할인해도 최저 가격보다 싸지지 않고(정가가 더 싸면 정가), 중복 할인은 없다.
 * `discountPercent` 는 실제로 깎인 비율이다 — 최저 가격에 걸리면 설정한 비율보다 작다.
 */
export function quotePrice(baseAmountWon: number, startsAt: Date, now: Date, rule: DiscountRule): PriceQuote {
  const hoursLeft = (startsAt.getTime() - now.getTime()) / 3_600_000;
  const startHour = Math.floor(((startsAt.getTime() + KST_OFFSET_MS) % 86_400_000) / 3_600_000);
  const percent =
    !rule.enabled || rule.excludedHours.includes(startHour) || hoursLeft > 24
      ? 0
      : hoursLeft <= 6
        ? rule.discount6hPercent
        : rule.discount24hPercent;
  const floor = Math.min(rule.minPriceWon ?? 0, baseAmountWon);
  const amountWon = percent === 0 ? baseAmountWon : Math.max(floor, Math.floor((baseAmountWon * (100 - percent)) / 100));
  const discountPercent = baseAmountWon === 0 ? 0 : Math.round(((baseAmountWon - amountWon) * 100) / baseAmountWon);
  return { baseAmountWon, discountPercent, amountWon };
}

// ── 여는 시간 ────────────────────────────────────────────────────────────────

export type OpenTimeRule = {
  kind: 'weekly' | 'date';
  weekday: number | null;
  date: Date | null;
  startMinute: number;
  endMinute: number;
  validFrom: Date | null;
  validUntil: Date | null;
  /** 이 시간대의 대관료. null 이면 코트의 기본 대관료. */
  priceWon: number | null;
};

export type Slot = { startMinute: number; endMinute: number; priceWon: number | null };

/** `date`(KST 달력 날짜를 UTC 자정으로 만든 값)에 적용되는 여는 시간 규칙. */
export function rulesOn<T extends OpenTimeRule>(rules: readonly T[], date: Date): T[] {
  const weekday = date.getUTCDay();
  const day = date.getTime();
  return rules.filter((rule) =>
    rule.kind === 'date'
      ? rule.date?.getTime() === day
      : rule.weekday === weekday &&
        (!rule.validFrom || day >= rule.validFrom.getTime()) &&
        (!rule.validUntil || day <= rule.validUntil.getTime()),
  );
}

/**
 * 그날 예약할 수 있는 시간 칸. 여는 시간의 시작부터 `slotMinutes` 간격으로 끊고, 끝을 넘는 칸은 뺀다.
 * 예: 18:00~24:00 을 120분 단위로 열면 18~20, 20~22, 22~24.
 * 같은 칸에 규칙이 겹치면 가격은 특정 날짜 > 매주 순이고, 같은 종류끼리는 더 늦게 시작하는(더 좁은) 규칙을, 시작·끝까지 같으면 나중에 만든 규칙을 쓴다(읽는 순서는 서비스가 만든 순서로 고정).
 */
export function slotsOn(rules: readonly OpenTimeRule[], slotMinutes: number, date: Date): Slot[] {
  const found = new Map<number, Slot>();
  const ordered = rulesOn(rules, date).sort((a, b) => Number(a.kind === 'date') - Number(b.kind === 'date') || a.startMinute - b.startMinute || b.endMinute - a.endMinute);
  for (const rule of ordered) {
    for (let start = rule.startMinute; start + slotMinutes <= rule.endMinute; start += slotMinutes) {
      found.set(start, { startMinute: start, endMinute: start + slotMinutes, priceWon: rule.priceWon ?? found.get(start)?.priceWon ?? null });
    }
  }
  return [...found.values()].sort((a, b) => a.startMinute - b.startMinute);
}

/**
 * 여는 시간 [startMinute, endMinute) 에서 [from, to) 에 걸리는 칸을 덜어낸 나머지. 안 걸리면 null.
 * 칸은 시작부터 `slotMinutes` 간격이라 이렇게 잘라도 남은 칸의 시각은 그대로다.
 */
export function carve(rule: { startMinute: number; endMinute: number }, from: number, to: number, slotMinutes: number) {
  if (from >= rule.endMinute || to <= rule.startMinute) return null;
  const leftEnd = rule.startMinute + Math.max(0, Math.floor((from - rule.startMinute) / slotMinutes)) * slotMinutes;
  const rightStart = rule.startMinute + Math.ceil((to - rule.startMinute) / slotMinutes) * slotMinutes;
  return [
    { startMinute: rule.startMinute, endMinute: leftEnd },
    { startMinute: rightStart, endMinute: rule.endMinute },
  ].filter((piece) => piece.endMinute - piece.startMinute >= slotMinutes);
}

/**
 * 한 요일에 [from, to) 의 가격을 넣을 계획. 이미 열린 칸은 지우지 않는다 —
 * 시작 시각이 [from, to) 안에 있는 칸만 가격을 바꾸고(그 칸은 규칙을 앞·가운데·뒤로 나눈다), 아직 닫힌 부분만 새로 연다.
 * 칸 시각은 규칙의 시작부터 `slotMinutes` 간격이라, 이렇게 나눠도 다른 칸의 시각은 그대로다.
 */
export function planPriceRange(rules: readonly { id: string; startMinute: number; endMinute: number }[], from: number, to: number, slotMinutes: number) {
  const replace: { id: string; pieces: { startMinute: number; endMinute: number; priced: boolean }[] }[] = [];
  const taken: [number, number][] = [];
  for (const rule of rules) {
    const starts: number[] = [];
    for (let start = rule.startMinute; start + slotMinutes <= rule.endMinute; start += slotMinutes) {
      taken.push([start, start + slotMinutes]);
      if (start >= from && start < to) starts.push(start);
    }
    if (!starts.length) continue;
    const priced = { startMinute: starts[0], endMinute: starts[starts.length - 1] + slotMinutes, priced: true };
    const pieces = [
      { startMinute: rule.startMinute, endMinute: priced.startMinute, priced: false },
      priced,
      { startMinute: priced.endMinute, endMinute: rule.endMinute, priced: false },
    ].filter((piece) => piece.priced || piece.endMinute - piece.startMinute >= slotMinutes);
    replace.push({ id: rule.id, pieces });
  }
  const open: { startMinute: number; endMinute: number }[] = [];
  let cursor = from;
  for (const [start, end] of taken.sort((a, b) => a[0] - b[0])) {
    if (start >= to || cursor >= to) break;
    if (start > cursor) open.push({ startMinute: cursor, endMinute: Math.min(start, to) });
    cursor = Math.max(cursor, end);
  }
  if (cursor < to) open.push({ startMinute: cursor, endMinute: to });
  return { replace, open: open.filter((gap) => gap.endMinute - gap.startMinute >= slotMinutes) };
}

/** 한 예약과 정확히 맞는 열린 칸. 날짜를 넘기는 예약과 칸 사이에 걸친 예약은 맞는 칸이 없다. */
export function findOpenSlot(rules: readonly OpenTimeRule[], slotMinutes: number, startsAt: Date, endsAt: Date): Slot | undefined {
  const date = kstCalendarDate(startsAt);
  const dayStart = kstDayStart(startsAt).getTime();
  const startMinute = (startsAt.getTime() - dayStart) / 60_000;
  const endMinute = (endsAt.getTime() - dayStart) / 60_000;
  return slotsOn(rules, slotMinutes, date).find((slot) => slot.startMinute === startMinute && slot.endMinute === endMinute);
}

/** 두 구간 [aStart, aEnd) 과 [bStart, bEnd) 이 겹치는지. 끝과 시작이 맞닿는 것은 겹침이 아니다. */
export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** 매주 반복할 시작 시각들. 한국은 서머타임이 없어 7일씩 더하면 같은 시각이다. */
export function weeklyStarts(first: Date, weeks: number): Date[] {
  return Array.from({ length: weeks }, (_, i) => new Date(first.getTime() + i * 7 * 86_400_000));
}

export function bookingNo(seq: number): string {
  return `TM-${1000 + seq}`;
}

// ── 후기·광고·이동 시간 ───────────────────────────────────────────────────────

/** 후기로 고르는 「이런 점이 좋았어요」. 한 번에 최대 REVIEW_MAX_TAGS 개. */
export const REVIEW_TAGS = [
  '잔디 상태가 좋아요',
  '조명이 밝아요',
  '주차가 편해요',
  '샤워실이 깨끗해요',
  '비 와도 할 수 있어요',
  '구장이 조용해요',
  '시설이 깨끗해요',
  '예약이 쉬워요',
  '위치가 찾기 쉬워요',
  '관리가 잘 돼요',
] as const;
export const REVIEW_MAX_TAGS = 3;

/** 이용을 마친 앱 확정 예약만 후기를 남길 수 있다. */
export function canReviewBooking(row: { status: string; source: string; endsAt: Date }, now: Date): boolean {
  return row.status === 'confirmed' && row.source === 'app' && row.endsAt <= now;
}

/** 후기를 말머리별로 센다. 많은 순, 같으면 목록(REVIEW_TAGS)의 순서. */
export function tallyReviewTags(rows: readonly { tags: readonly string[] }[]) {
  const counts = new Map<string, number>();
  for (const row of rows) for (const tag of new Set(row.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const order = (tag: string) => REVIEW_TAGS.indexOf(tag as (typeof REVIEW_TAGS)[number]);
  return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || order(a.tag) - order(b.tag));
}

/** 대관 목록 맨 위 광고 기간 안인지. */
export function isAdActive(row: { adStartsAt: Date | null; adEndsAt: Date | null }, now: Date): boolean {
  return row.adStartsAt !== null && row.adEndsAt !== null && row.adStartsAt <= now && now < row.adEndsAt;
}

/** 광고 상태. 신청만 했으면 requested, 기간 안이면 active. */
export function adStateOf(row: { adRequestedDays: number | null; adStartsAt: Date | null; adEndsAt: Date | null }, now: Date): 'none' | 'requested' | 'active' {
  return isAdActive(row, now) ? 'active' : row.adRequestedDays !== null ? 'requested' : 'none';
}

export const AD_DAYS = [7, 30] as const;

/** 걷는 속도 분당 70m 로 본 도보 시간(분). 1분 아래로는 내려가지 않는다. */
export function walkMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / 70));
}
