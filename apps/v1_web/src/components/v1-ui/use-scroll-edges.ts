'use client';

import { useCallback, useState } from 'react';

export interface ScrollEdges {
  /** 맨 위에서 내려와 내용이 머리 밑으로 들어갔다. */
  readonly scrolled: boolean;
  /** 아래로 더 볼 내용이 바닥 밑에 남아 있다. */
  readonly more: boolean;
}

/**
 * 시트의 스크롤 상자에 붙여 머리·바닥 구분선을 그때만 그리게 한다 — 쉬는 동안 선이 없고, 내용이 고정 영역 밑으로
 * 들어간 쪽에만 선이 생겨 잘린 칸이 「밑으로 지나가는 중」으로 읽힌다. 내용이 늦게 늘어나는 폼도 따라가도록 크기 변화도 본다.
 */
export function useScrollEdges<T extends HTMLElement>(): ScrollEdges & { ref: (node: T | null) => (() => void) | undefined } {
  const [edges, setEdges] = useState<ScrollEdges>({ scrolled: false, more: false });
  const ref = useCallback((node: T | null) => {
    if (!node) return undefined;
    const sync = () => {
      const scrolled = node.scrollTop > 0;
      const more = node.scrollTop + node.clientHeight < node.scrollHeight - 1;
      setEdges((prev) => (prev.scrolled === scrolled && prev.more === more ? prev : { scrolled, more }));
    };
    sync();
    node.addEventListener('scroll', sync, { passive: true });
    // Direct children only: their size is what moves scrollHeight. Children swapped in by later renders
    // (skeleton → list) are picked up by the MutationObserver, which also re-syncs right away.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    if (observer) {
      observer.observe(node);
      for (const child of Array.from(node.children)) observer.observe(child);
    }
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver((records) => {
      for (const record of records) {
        record.removedNodes.forEach((n) => { if (n instanceof Element) observer?.unobserve(n); });
        record.addedNodes.forEach((n) => { if (n instanceof Element) observer?.observe(n); });
      }
      sync();
    });
    mutations?.observe(node, { childList: true });
    return () => {
      node.removeEventListener('scroll', sync);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, []);
  return { ref, ...edges };
}
