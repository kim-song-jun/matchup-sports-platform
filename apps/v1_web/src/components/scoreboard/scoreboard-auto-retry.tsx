'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';
import { SCOREBOARD_TIMING } from './scoreboard-constants';

/**
 * 첫 열기부터 404·서버 오류인 화면에는 받기 훅이 없다 — 느린 받기 주기마다 서버 화면을 다시 받아,
 * 공개되거나 서버가 살아나면 같은 주소에서 판이 뜬다. TV 는 탭이 숨겨져도 켜져 있으므로 보임 여부로 멈추지 않는다.
 * 오류 경계 안에서는 `reset` 도 함께 불러야 경계가 자식을 다시 그린다.
 */
export function ScoreboardAutoRetry({ reset }: { reset?: () => void }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      startTransition(() => {
        router.refresh();
        reset?.();
      });
    }, SCOREBOARD_TIMING.slowPollMs);
    return () => clearInterval(timer);
  }, [router, reset]);
  return null;
}
