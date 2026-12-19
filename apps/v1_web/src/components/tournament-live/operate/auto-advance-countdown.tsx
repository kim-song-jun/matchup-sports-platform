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
  /** 카운트가 0이 되면 한 번 부른다. */
  readonly onAdvance: (href: string) => void;
  /** 「여기 있기」를 누르거나 카드 밖을 건드리면 부른다. 이 뒤로는 자동으로 넘어가지 않는다. */
  readonly onStop: () => void;
}

/**
 * 결과를 확정한 운영자를 다음 경기 콘솔로 5초 뒤 데려간다. 되돌아올 틈을 두려고 세는 동안 「여기 있기」로 멈출 수 있고,
 * 카드 밖에서 누르거나 키를 치면(다른 일을 하려는 것) 저절로 멈춘다 — 화면이 갑자기 바뀌는 일을 막는다.
 *
 * 읽어 주는 영역(`role="status"`)은 문장 하나만 담고 초마다 바뀌는 숫자는 `aria-hidden` 으로 뺀다. 안 그러면 화면 읽기
 * 프로그램이 매초 숫자를 읽는다. 링 줄어듦은 움직임이라 `motion-reduce` 에서는 전환 없이 숫자만 바뀐다.
 */
export function AutoAdvanceCountdown({ target: initialTarget, onAdvance, onStop }: AutoAdvanceCountdownProps) {
  const [target] = useState(initialTarget);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_ADVANCE_SECONDS);
  const cardRef = useRef<HTMLDivElement>(null);
  const onAdvanceRef = useRef(onAdvance);
  const onStopRef = useRef(onStop);
  onAdvanceRef.current = onAdvance;
  onStopRef.current = onStop;
  const { href } = target;

  useEffect(() => {
    if (secondsLeft === 0) {
      onAdvanceRef.current(href);
      return;
    }
    const timer = window.setTimeout(() => setSecondsLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft, href]);

  useEffect(() => {
    const stopOnOutsideInput = (event: Event) => {
      if (event.target instanceof Node && cardRef.current?.contains(event.target)) return;
      onStopRef.current();
    };
    document.addEventListener('pointerdown', stopOnOutsideInput, true);
    document.addEventListener('keydown', stopOnOutsideInput, true);
    return () => {
      document.removeEventListener('pointerdown', stopOnOutsideInput, true);
      document.removeEventListener('keydown', stopOnOutsideInput, true);
    };
  }, []);

  const where = target.fieldName === null ? '다음 경기' : `같은 ${target.fieldName}의`;
  const destination = josa(target.label, ['으로', '로']);
  const particle = destination.slice(target.label.length);

  return (
    <div ref={cardRef} className="flex flex-col gap-3">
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
        <p role="status" className="tm-text-label min-w-0 font-semibold leading-normal text-[var(--text-strong)]">
          {AUTO_ADVANCE_SECONDS}초 뒤 {where} <b className="font-extrabold">{target.label}</b>
          {particle} 넘어가요
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="tm-btn tm-btn-md tm-btn-outline" onClick={() => onStopRef.current()}>
          여기 있기
        </button>
        <Link href={href} className="tm-btn tm-btn-md tm-btn-primary">
          지금 가기
        </Link>
      </div>
    </div>
  );
}
