import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HOME_FEATURED_HOLD_MAX_MS, writeHomeBlockHeight, type HomeHeightBlock } from '@/lib/home-layout-hint';
import { hasStoredV1Session } from '@/lib/session-storage';

/** `pending` 은 답을 기다리는 중, `settled` 는 기억할 만한 완성 모양. 손님이나 실패한 조회처럼 둘 다 아니면 undefined. */
export type HomeBlockPhase = 'pending' | 'settled' | undefined;

/**
 * 답을 기다리는 동안 블록이 지난 방문의 높이를 지키게 하고(`home.css` 의 `[data-home-reserve]`), 다 정해지면 높이를 재어 둔다.
 * 돌려준 값을 블록의 바깥 요소에 펼친다. 글꼴이 늦게 와도 줄 수가 바뀌므로 한 번만 재지 않고 지켜본다.
 */
export function useHomeBlockHeight(block: HomeHeightBlock, phase: HomeBlockPhase) {
  const ref = useRef<HTMLDivElement>(null);
  // 떼어 낸 요소도 높이 0 으로 알려 오므로, 화면이 바뀌는 그 커밋에서 끊는다(useEffect 정리는 그 뒤에 돌 수 있다).
  useLayoutEffect(() => {
    const element = ref.current;
    if (phase !== 'settled' || !element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (hasStoredV1Session()) writeHomeBlockHeight(block, element.getBoundingClientRect().height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [block, phase]);
  return { ref, 'data-home-reserve': phase === 'pending' ? block : undefined };
}

/** 아직 모르는 동안만 시간을 재고, 상한(3초)을 넘기면 true 로 남는다 — 늦는 답 때문에 온 내용까지 계속 가려 두지 않게. */
export function useHomeHoldExpired(unknown: boolean) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!unknown) return;
    const timer = window.setTimeout(() => setExpired(true), HOME_FEATURED_HOLD_MAX_MS);
    return () => window.clearTimeout(timer);
  }, [unknown]);
  return expired;
}
