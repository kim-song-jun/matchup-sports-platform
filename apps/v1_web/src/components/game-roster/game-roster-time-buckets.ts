import { DAY_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';

/**
 * 시작 전 경기를 날짜로 나누는 묶음. 서버는 시작 기록이 없는 대회 경기를 날짜가 지나도 시작 전으로
 * 싣는다(경기가 미뤄질 수 있다) — 그래서 "다가오는" 목록에 지난 날짜와 날짜 미정 경기가 섞여 온다.
 */
export type GameTimeBucket = 'upcoming' | 'later' | 'overdue' | 'undated';

/** 오늘부터 이 일수 뒤(그날 포함)까지의 경기가 `upcoming` 이다. */
export const UPCOMING_WINDOW_DAYS = 14;

/** 날짜는 한국 달력 기준이다 — 브라우저 시간대로 나누면 해외 접속자와 묶음이 달라진다. */
export function gameTimeBucket(scheduledAt: string | null, now: Date): GameTimeBucket {
  if (scheduledAt === null) return 'undated';
  const at = new Date(scheduledAt);
  if (Number.isNaN(at.getTime())) return 'undated';
  const daysAhead = Math.round((kstMidnightMs(toKstDateString(at)) - kstMidnightMs(toKstDateString(now))) / DAY_MS);
  if (daysAhead < 0) return 'overdue';
  return daysAhead <= UPCOMING_WINDOW_DAYS ? 'upcoming' : 'later';
}

/** 경기 목록의 인덱스를 묶음별로 나눈다. 묶음 안 순서는 서버가 준 순서 그대로다. */
export function bucketGameIndexes(
  games: readonly { scheduledAt: string | null }[],
  now: Date,
): Record<GameTimeBucket, number[]> {
  const buckets: Record<GameTimeBucket, number[]> = { upcoming: [], later: [], overdue: [], undated: [] };
  games.forEach((game, index) => buckets[gameTimeBucket(game.scheduledAt, now)].push(index));
  return buckets;
}
