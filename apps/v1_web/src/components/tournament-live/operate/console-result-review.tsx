'use client';

import { useCallback, useState } from 'react';
import { GameResultReviewPanel } from '@/components/tournament-result-review/game-result-review-panel';
import { ConsoleNextSteps } from './console-next-steps';
import { ConsoleResultFix } from './console-result-fix';

/**
 * 경기 콘솔 안의 결과 확정 영역. 이 화면에서 결과를 확정한 순간에만 같은 구장의 다음 경기로 자동 이동을 켜고(이미 확정된
 * 경기를 열었을 때는 켜지 않는다), 확정한 결과의 「결과 고치기」는 결과 화면으로 보내지 않고 이 아래에 연다.
 * 경기마다 새로 마운트해야 한다 — 호출부가 `key` 에 경기 id 를 넣는다.
 */
export function ConsoleResultReview({
  gameId,
  tournamentId,
  fixtureId,
}: {
  readonly gameId: string;
  readonly tournamentId: string;
  readonly fixtureId: string;
}) {
  const [justConfirmed, setJustConfirmed] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);
  const clearJustConfirmed = useCallback(() => setJustConfirmed(false), []);
  const openFix = useCallback(() => setFixOpen(true), []);
  const closeFix = useCallback(() => setFixOpen(false), []);

  return (
    <>
      <GameResultReviewPanel
        variant="console"
        gameId={gameId}
        tournamentId={tournamentId}
        onOfficialized={() => setJustConfirmed(true)}
        confirmedFooter={
          <ConsoleNextSteps
            tournamentId={tournamentId}
            fixtureId={fixtureId}
            autoAdvance={justConfirmed}
            onAutoAdvanceConsumed={clearJustConfirmed}
            onOpenFix={openFix}
          />
        }
      />
      {fixOpen ? <ConsoleResultFix gameId={gameId} tournamentId={tournamentId} onClose={closeFix} /> : null}
    </>
  );
}
