'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/** 마운트 전(서버 렌더 포함)에는 0 이다 — 시각을 그리는 쪽은 0 이면 비워 서버·클라이언트 HTML 이 같게 한다. */
export function useNow(ms: number): number {
  const [nowMs, setNowMs] = useState(0);
  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return nowMs;
}

export type KeepAwakeState = 'active' | 'unsupported' | 'denied';

function releaseWakeLock(sentinel: WakeLockSentinel | null): void {
  if (sentinel === null || sentinel.released) return;
  sentinel.release().catch((error: unknown) => console.warn('[scoreboard] 화면 켜 두기를 놓지 못했어요', error));
}

/** 화면 꺼짐을 막는다. 열 때와 화면이 다시 보일 때마다 요청한다(숨겨지면 브라우저가 놓는다). */
export function useKeepAwake(): KeepAwakeState {
  const [state, setState] = useState<KeepAwakeState>('active');
  useEffect(() => {
    if (!('wakeLock' in navigator)) {
      console.warn('[scoreboard] 이 브라우저는 화면 켜 두기(Screen Wake Lock)를 지원하지 않아요');
      setState('unsupported');
      return;
    }
    let held: WakeLockSentinel | null = null;
    let disposed = false;
    const acquire = async () => {
      try {
        const next = await navigator.wakeLock.request('screen');
        if (disposed) {
          releaseWakeLock(next);
          return;
        }
        releaseWakeLock(held);
        held = next;
        setState('active');
      } catch (error) {
        console.warn('[scoreboard] 화면 켜 두기 요청이 거절됐어요', error);
        if (!disposed) setState('denied');
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      releaseWakeLock(held);
    };
  }, []);
  return state;
}

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart'] as const;

/** `ms` 동안 마우스·키보드·터치가 없으면 `true`. */
export function useIdleCursor(ms: number): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = setTimeout(() => setIdle(true), ms);
    const onActivity = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), ms);
    };
    for (const type of ACTIVITY_EVENTS) window.addEventListener(type, onActivity, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, onActivity);
    };
  }, [ms]);
  return idle;
}

function subscribeFullscreen(onChange: () => void): () => void {
  document.addEventListener('fullscreenchange', onChange);
  return () => document.removeEventListener('fullscreenchange', onChange);
}

const noopSubscribe = () => () => {};

export function useFullscreen(): { supported: boolean; active: boolean; toggle(): void } {
  const supported = useSyncExternalStore(
    noopSubscribe,
    () => document.fullscreenEnabled === true,
    () => false,
  );
  const active = useSyncExternalStore(
    subscribeFullscreen,
    () => document.fullscreenElement !== null,
    () => false,
  );
  const toggle = useCallback(() => {
    const request = document.fullscreenElement !== null ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    request.catch((error: unknown) => console.warn('[scoreboard] 전체 화면을 바꾸지 못했어요', error));
  }, []);
  return { supported, active, toggle };
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void): () => void {
  const media = window.matchMedia(REDUCED_MOTION_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );
}
