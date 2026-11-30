import { QueryClient, defaultScheduler, notifyManager } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { vi } from 'vitest';

/** 한국 시각 2026-12-06 14:08:21 — 전광판 시험이 같이 쓰는 「지금」. */
export const SB_NOW_MS = Date.parse('2026-12-06T05:08:21.000Z');

/** 타이머와 `Date` 만 가짜로 돌린다. 응답을 주는 MSW 는 실제 이벤트 루프로 돈다. */
export function useFakeClock(nowMs: number = SB_NOW_MS): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(nowMs);
}

// React Query 의 알림 지연(setTimeout 0)은 가짜 시계가 멈춰 있으면 오지 않는다 — 마이크로태스크로 바꿔 시간을 흘리지 않고도 끝나게 한다.
export function notifyWithMicrotasks(): void {
  notifyManager.setScheduler((callback) => queueMicrotask(callback));
}

export function restoreNotifyScheduler(): void {
  notifyManager.setScheduler(defaultScheduler);
}

// 가짜 시계는 setImmediate 를 건드리지 않는다 — 시간을 흘린 뒤 마지막에 시작한 요청의 응답이 끝나도록 실제 이벤트 루프를 몇 바퀴 돌린다.
const nextLoopTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let turn = 0; turn < 5; turn += 1) await nextLoopTurn();
  });
}

export function newQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}
