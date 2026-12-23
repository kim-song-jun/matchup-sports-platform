'use client';

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

/** 필터 줄이 고정되기 시작하는 화면 y 좌표. sticky top 은 스크롤 영역의 위쪽 여백 안쪽부터 잰다. */
function stickyLine(scrollArea: Element, bar: Element) {
  return scrollArea.getBoundingClientRect().top
    + parseFloat(getComputedStyle(scrollArea).paddingTop || '0')
    + parseFloat(getComputedStyle(bar).top || '0');
}

/**
 * 팀 목록 종목 필터 줄. 검색창 아래에 붙은 동안만 밑줄을 긋고, 붙은 채로 종목을 바꾸면
 * 필터가 붙기 시작한 위치로 올려 새 목록을 처음부터 보여 준다.
 */
export function TeamSportFilterBar({ children }: { readonly children: ReactNode }) {
  const originRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const bar = barRef.current;
    const scrollArea = bar?.closest('.tm-scroll-area');
    if (!bar || !scrollArea) return;
    const update = () => {
      // PC 는 sticky 가 아니라 늘 false 다.
      setStuck(getComputedStyle(bar).position === 'sticky' && scrollArea.scrollTop > 0 && bar.getBoundingClientRect().top <= stickyLine(scrollArea, bar) + 0.5);
    };
    update();
    scrollArea.addEventListener('scroll', update, { passive: true });
    return () => scrollArea.removeEventListener('scroll', update);
  }, []);

  const rewind = (event: MouseEvent) => {
    const bar = barRef.current;
    const origin = originRef.current;
    const scrollArea = bar?.closest('.tm-scroll-area');
    if (!stuck || !bar || !origin || !scrollArea || !(event.target as Element).closest('a')) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    scrollArea.scrollTop += origin.getBoundingClientRect().top + parseFloat(getComputedStyle(bar).marginTop || '0') - stickyLine(scrollArea, bar) + 2; // 2px 더 올려 반올림 오차 없이 붙은 상태로 둔다.
  };

  return (
    <>
      {/* 고정되기 전의 원래 자리 — 붙은 줄의 좌표로는 알 수 없다. */}
      <div ref={originRef} aria-hidden="true" />
      <div ref={barRef} className="tm-team-filter-bar" data-stuck={stuck} onClickCapture={rewind}>{children}</div>
    </>
  );
}
