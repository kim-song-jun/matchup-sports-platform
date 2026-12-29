import type { PublicGameClock } from '@/components/public-game-records/types';
import { formatElapsedClock, periodPrefix } from '@/components/public-game-records/format';
import { SCOREBOARD_TIMING } from './scoreboard-constants';

/** 응답의 시계를 받은 시각에 고정한 값. 보이는 시간은 여기서 `shownElapsedMs` 로 계산한다. */
export interface ClockAnchor {
  periodNumber: number;
  elapsedMs: number;
  isPaused: boolean;
  anchoredAtMs: number;
  serverNowMs?: number;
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
 * HTTP 304 로 브라우저 캐시가 직전 본문을 그대로 돌려준 경우(`serverNowMs` · 시계 상태 동일) 기존 닻을 유지해 되감기를 막는다.
 */
export function anchorClock(
  prev: ClockAnchor | null,
  clock: PublicGameClock | null,
  receivedAtMs: number,
  serverNowMs?: number,
): ClockAnchor | null {
  if (clock === null) return null;
  if (
    prev !== null
    && serverNowMs !== undefined
    && prev.serverNowMs !== undefined
    && prev.serverNowMs === serverNowMs
    && prev.periodNumber === clock.periodNumber
    && prev.isPaused === clock.isPaused
    && prev.elapsedMs === clock.elapsedMs
  ) {
    return prev;
  }
  let elapsedMs = clock.elapsedMs;
  if (prev !== null && prev.periodNumber === clock.periodNumber) {
    const shown = shownElapsedMs(prev, receivedAtMs, null);
    if (shown > elapsedMs && shown - elapsedMs <= SCOREBOARD_TIMING.clockBackwardToleranceMs) elapsedMs = shown;
  }
  return {
    periodNumber: clock.periodNumber,
    elapsedMs,
    isPaused: clock.isPaused,
    anchoredAtMs: receivedAtMs,
    ...(serverNowMs !== undefined ? { serverNowMs } : {}),
  };
}

/** 「후반 12:34」, 단판(`periodCount` 1)의 정규 구간은 「12:34」. */
export function formatBoardClock(anchor: ClockAnchor, nowMs: number, frozenAtMs: number | null, periodCount?: number | null, singleExtra?: boolean): string {
  return `${periodPrefix(anchor.periodNumber, periodCount, singleExtra)}${formatElapsedClock(shownElapsedMs(anchor, nowMs, frozenAtMs))}`;
}
