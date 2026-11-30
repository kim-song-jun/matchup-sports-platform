import type { PublicGameClock } from '@/components/public-game-records/types';
import { formatElapsedClock, periodPrefix } from '@/components/public-game-records/format';
import { SCOREBOARD_TIMING } from './scoreboard-constants';

/** 응답의 시계를 받은 시각에 고정한 값. 보이는 시간은 여기서 `shownElapsedMs` 로 계산한다. */
export interface ClockAnchor {
  periodNumber: number;
  elapsedMs: number;
  isPaused: boolean;
  anchoredAtMs: number;
}

/** 끊김(`frozenAtMs`) 이후로는 흐르지 않고, 받은 시각보다 앞선 `frozenAtMs` 로 되감지 않는다. */
export function shownElapsedMs(anchor: ClockAnchor, nowMs: number, frozenAtMs: number | null): number {
  if (anchor.isPaused) return anchor.elapsedMs;
  const endMs = frozenAtMs === null ? nowMs : Math.min(nowMs, frozenAtMs);
  return anchor.elapsedMs + Math.max(0, endMs - anchor.anchoredAtMs);
}

/**
 * 같은 구간에서 새 응답이 보여 주던 값보다 허용 오차 이하로 작으면 거꾸로 돌리지 않고 보이던 값에서 이어 간다.
 * 오차를 넘게 작으면 서버가 정정한 것이라 응답 값으로 바로 맞춘다.
 */
export function anchorClock(prev: ClockAnchor | null, clock: PublicGameClock | null, receivedAtMs: number): ClockAnchor | null {
  if (clock === null) return null;
  let elapsedMs = clock.elapsedMs;
  if (prev !== null && prev.periodNumber === clock.periodNumber) {
    const shown = shownElapsedMs(prev, receivedAtMs, null);
    if (shown > elapsedMs && shown - elapsedMs <= SCOREBOARD_TIMING.clockBackwardToleranceMs) elapsedMs = shown;
  }
  return { periodNumber: clock.periodNumber, elapsedMs, isPaused: clock.isPaused, anchoredAtMs: receivedAtMs };
}

/** 「후반 12:34」, 단판(`periodCount` 1)의 정규 구간은 「12:34」. */
export function formatBoardClock(anchor: ClockAnchor, nowMs: number, frozenAtMs: number | null, periodCount?: number | null): string {
  return `${periodPrefix(anchor.periodNumber, periodCount)}${formatElapsedClock(shownElapsedMs(anchor, nowMs, frozenAtMs))}`;
}
