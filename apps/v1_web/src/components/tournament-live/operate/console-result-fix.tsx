'use client';

import { useEffect, useRef } from 'react';
import { GameResultCorrectionPanel } from '@/components/tournament-result-review/game-result-correction-panel';
import { Button } from '@/components/v1-ui/button';
import { participantLinkOf, useOperationsTournamentDetail } from '../result-public-view';

/**
 * 확정한 결과를 콘솔을 떠나지 않고 고치는 자리. 결과 화면의 정정 패널을 그대로 쓰므로 고치기 창(`ResultEditModal`)이 이
 * 화면 위에 바로 열리고, 저장한 뒤의 「결과 확정」·무효화·처리 이력도 같은 패널에서 이어진다. 고친 내용은 확정해야 공식
 * 결과가 바뀌므로, 창만 닫고 확정을 빠뜨리지 않게 저장 뒤 확정 단계를 이 영역에 남겨 둔다.
 */
export function ConsoleResultFix({
  gameId,
  tournamentId,
  onClose,
}: {
  readonly gameId: string;
  readonly tournamentId: string;
  readonly onClose: () => void;
}) {
  const participant = participantLinkOf(useOperationsTournamentDetail(tournamentId));
  const isRegularLeague = participant.state === 'open' && participant.isLeague;
  const sectionRef = useRef<HTMLElement>(null);
  // 열릴 때마다 이 영역으로 시선을 옮긴다 — 화면 아래에 있어도 닿고, 창을 닫으면 포커스가 이 영역으로 돌아온다.
  useEffect(() => {
    sectionRef.current?.focus();
  }, []);

  return (
    <section ref={sectionRef} tabIndex={-1} aria-label="결과 고치기" className="mt-4 flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">결과 고치기</h3>
        <Button variant="ghost" size="sm" onClick={onClose}>
          접기
        </Button>
      </div>
      <GameResultCorrectionPanel gameId={gameId} tournamentId={tournamentId} isRegularLeague={isRegularLeague} autoOpen />
    </section>
  );
}
