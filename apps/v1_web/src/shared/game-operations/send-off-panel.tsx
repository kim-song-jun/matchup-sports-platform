'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/v1-ui/button';
import { PickedCardRow } from './team-foul-choice';

/**
 * 팀 파울을 묻지 않는 퇴장 확인 — 풋살이 아닌 경기의 두 번째 옐로, 그리고 퇴장이 빠진 채 옐로가 이미 2장 이상인 선수.
 * 처음 포커스는 "다른 선수"에 둔다 — 습관적으로 Enter 를 눌러도 퇴장이 기록되지 않게.
 */
export function SendOffPanel({
  summary,
  message,
  onBack,
  onConfirm,
}: {
  /** "옐로카드 · 7 박민재". */
  readonly summary: string;
  readonly message: string;
  readonly onBack: () => void;
  readonly onConfirm: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rootRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, []);
  return (
    <div ref={rootRef} className="flex flex-col gap-3.5">
      <PickedCardRow summary={summary} onBack={onBack} />
      <p className="break-keep text-[length:var(--font-size-body-sm)] text-[var(--text-body)]">{message}</p>
      <Button size="lg" variant="danger" block onClick={onConfirm}>
        퇴장 기록
      </Button>
    </div>
  );
}
