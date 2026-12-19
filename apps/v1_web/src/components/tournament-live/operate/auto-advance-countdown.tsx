'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { josa } from '@/lib/korean';

export const AUTO_ADVANCE_SECONDS = 5;

const RING_RADIUS = 15;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export interface AutoAdvanceTarget {
  readonly href: string;
  readonly label: string;
  /** 구장이 배정되지 않은 경기끼리 이어질 때는 `null`. */
  readonly fieldName: string | null;
}

interface AutoAdvanceCountdownProps {
  /** 세기 시작할 때의 값을 그대로 쓴다 — 세는 도중 보드가 새로 와도 목적지가 바뀌지 않는다. */
  readonly target: AutoAdvanceTarget;
  /** 카운트가 0이 되면 한 번 부른다. 부른 쪽이 이 카드를 내려야 한다 — 그래야 이동 중에 다시 세거나 멈춤으로 바뀌지 않는다. */
  readonly onAdvance: (href: string) => void;
  /** 「여기 있기」를 누르면 부른다. 이 뒤로는 자동으로 넘어가지 않는다. */
  readonly onStop: () => void;
  /** 「지금 가기」를 누르면 부른다. 이동은 링크가 하므로, 세던 카운트가 같은 곳으로 한 번 더 보내지 않게 이 카드를 내리는 신호다. */
  readonly onLeave: () => void;
}

/**
 * 결과를 확정한 운영자를 다음 경기 콘솔로 5초 뒤 데려간다. 되돌아올 틈을 두려고 세는 동안 「여기 있기」로 멈출 수 있다.
 * 카드 밖을 건드렸을 때 멈추는 일은 부모가 맡는다(세기 전 "확인 중" 구간도 같은 규칙이라).
 *
 * 읽어 주는 영역(`role="status"`)은 부모가 항상 두고 이 카드는 그 안에 들어간다. 초마다 바뀌는 숫자는 `aria-hidden` 이라
 * 화면 읽기 프로그램이 매초 읽지 않는다. 링 줄어듦은 움직임이라 `motion-reduce` 에서는 전환 없이 숫자만 바뀐다.
 */
export function AutoAdvanceCountdown({ target: initialTarget, onAdvance, onStop, onLeave }: AutoAdvanceCountdownProps) {
  const [target] = useState(initialTarget);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_ADVANCE_SECONDS);
  const onAdvanceRef = useRef(onAdvance);
  onAdvanceRef.current = onAdvance;
  const { href } = target;

  useEffect(() => {
    if (secondsLeft === 0) {
      onAdvanceRef.current(href);
      return;
    }
    const timer = window.setTimeout(() => setSecondsLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft, href]);

  const where = target.fieldName === null ? '다음 경기' : `같은 ${target.fieldName}의`;
  const destination = josa(target.label, ['으로', '로']);
  const particle = destination.slice(target.label.length);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3 rounded-2xl border border-[var(--tint-blue-border)] bg-[var(--tint-blue)] px-4 py-3">
        <span
          aria-hidden="true"
          className="relative flex h-9 w-9 shrink-0 items-center justify-center text-[length:var(--font-size-body-sm)] font-extrabold text-[var(--blue700)] tab-num"
        >
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 36 36" fill="none">
            <circle cx="18" cy="18" r={RING_RADIUS} stroke="var(--border)" strokeWidth="3" />
            <circle
              cx="18"
              cy="18"
              r={RING_RADIUS}
              stroke="var(--blue500)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={RING_CIRCUMFERENCE * (1 - secondsLeft / AUTO_ADVANCE_SECONDS)}
              className="transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none"
            />
          </svg>
          {secondsLeft}
        </span>
        <p className="tm-text-label min-w-0 font-semibold leading-normal text-[var(--text-strong)]">
          {AUTO_ADVANCE_SECONDS}초 뒤 {where} <b className="font-extrabold">{target.label}</b>
          {particle} 넘어가요
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="tm-btn tm-btn-md tm-btn-outline" onClick={onStop}>
          여기 있기
        </button>
        <Link href={href} onClick={onLeave} className="tm-btn tm-btn-md tm-btn-primary">
          지금 가기
        </Link>
      </div>
    </div>
  );
}
