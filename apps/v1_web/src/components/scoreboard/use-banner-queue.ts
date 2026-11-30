'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import {
  EMPTY_QUEUE,
  advanceQueue,
  bannerEndMs,
  enqueueEvents,
  exitCancelledGoalBanner,
  nextBannerBoundaryMs,
  type BannerQueue,
  type ScoreboardEvent,
} from './scoreboard-events';

/** `in` 들어오는 중 · `hold` 머무는 중 · `out` 끝나기 240ms 전부터 */
export type BannerPhase = 'in' | 'hold' | 'out';

export interface BannerQueueOptions {
  /** 꺼지면 띠와 줄을 비우고 새 이벤트도 받지 않는다 */
  enabled?: boolean;
  /** 같은 등급·같은 감지 시각일 때 구장 순서 */
  fieldOrder: readonly (string | null)[];
  /** 띠가 시작될 때 한 번씩 */
  onStart?(event: ScoreboardEvent): void;
  /** 골 취소로 줄에서 빠져 한 번도 띠가 되지 못한 골 */
  onDiscard?(events: readonly ScoreboardEvent[]): void;
}

export interface BannerView {
  banner: ScoreboardEvent | null;
  phase: BannerPhase;
}

const IDLE: BannerView = { banner: null, phase: 'hold' };

function phaseAt(current: NonNullable<BannerQueue['current']>, nowMs: number): BannerPhase {
  if (nowMs >= bannerEndMs(current) - SCOREBOARD_TIMING.bannerOutMs) return 'out';
  return nowMs - current.startedAtMs < SCOREBOARD_TIMING.bannerInMs ? 'in' : 'hold';
}

/** 줄·국면이 다음에 바뀔 수 있는 시각 중 `nowMs` 이후 가장 이른 것. 할 일이 없으면 `null`. */
function nextWakeMs(queue: BannerQueue, nowMs: number): number | null {
  const candidates: number[] = [];
  const boundary = nextBannerBoundaryMs(queue);
  if (boundary !== null) candidates.push(boundary);
  if (queue.current !== null) {
    candidates.push(queue.current.startedAtMs + SCOREBOARD_TIMING.bannerInMs, bannerEndMs(queue.current) - SCOREBOARD_TIMING.bannerOutMs);
  }
  const upcoming = candidates.filter((at) => at > nowMs);
  return upcoming.length === 0 ? null : Math.min(...upcoming);
}

/**
 * 응답마다 온 이벤트를 띠 줄에 세우고, 지금 떠 있는 띠와 그 국면을 돌려준다.
 * 시계는 다음 경계(띠가 들어오기를 마치는 때·나가기 시작하는 때·끝나는 때·쉬는 시간이 끝나는 때)마다 `setTimeout` 하나로 깨운다 —
 * 정해진 주기로 돌지 않고, 줄이 비면 타이머도 없다.
 */
export function useBannerQueue(batch: { id: number; events: ScoreboardEvent[] }, options: BannerQueueOptions): BannerView {
  const enabled = options.enabled ?? true;
  const [view, setView] = useState<BannerView>(IDLE);
  const queueRef = useRef<BannerQueue>(EMPTY_QUEUE);
  // 이미 시작을 알린 띠 — 효과가 다시 돌아도(StrictMode) 같은 띠로 `onStart` 를 또 부르지 않는다. 일찍 나가게 해도 같은 띠다
  const startedRef = useRef<ScoreboardEvent | null>(null);
  const processedBatchRef = useRef(batch.id);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const latest = useRef({ batch, options });
  useEffect(() => {
    latest.current = { batch, options };
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current === null) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const sync = useCallback(() => {
    clearTimer();
    const nowMs = Date.now();
    const queue = advanceQueue(queueRef.current, nowMs);
    queueRef.current = queue;

    const showing = queue.current?.event ?? null;
    if (showing !== startedRef.current) {
      startedRef.current = showing;
      if (showing !== null) latest.current.options.onStart?.(showing);
    }

    const next: BannerView = queue.current === null ? IDLE : { banner: queue.current.event, phase: phaseAt(queue.current, nowMs) };
    setView((previous) => (previous.banner === next.banner && previous.phase === next.phase ? previous : next));

    const wakeMs = nextWakeMs(queue, nowMs);
    if (wakeMs !== null) timerRef.current = setTimeout(sync, wakeMs - nowMs);
  }, [clearTimer]);

  useEffect(() => {
    if (!enabled) {
      queueRef.current = EMPTY_QUEUE;
      startedRef.current = null;
      processedBatchRef.current = batch.id;
      setView(IDLE);
      return undefined;
    }

    if (batch.id !== processedBatchRef.current) {
      processedBatchRef.current = batch.id;
      const { events } = latest.current.batch;
      const before = queueRef.current;
      const after = exitCancelledGoalBanner(enqueueEvents(before, events, latest.current.options.fieldOrder), events, Date.now());
      queueRef.current = after;

      const kept = new Set(after.waiting);
      const discarded = [...before.waiting, ...events].filter((event) => event.kind === 'goal' && event.banner && !kept.has(event));
      if (discarded.length > 0) latest.current.options.onDiscard?.(discarded);
    }
    sync();
    return clearTimer;
  }, [batch.id, enabled, sync, clearTimer]);

  return view;
}
