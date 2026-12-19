'use client';

import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { GameResultReviewPanel } from '@/components/tournament-result-review/game-result-review-panel';
import { v1Keys } from '@/lib/query-keys';
import { ConsoleNextSteps } from './console-next-steps';
import { ConsoleResultFix } from './console-result-fix';

/**
 * 경기 콘솔 안의 결과 확정 영역. 이 화면에서 결과를 확정한 순간에만 같은 구장의 다음 경기로 자동 이동을 켜고(이미 확정된
 * 경기를 열었을 때는 켜지 않는다), 확정한 결과의 「결과 고치기」는 결과 화면으로 보내지 않고 이 아래에 연다.
 * 확정하면 운영 보드 캐시를 무효화해, 다음 경기를 확정 이후에 새로 받은 일정으로 정하게 한다.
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
  const queryClient = useQueryClient();
  const [justConfirmed, setJustConfirmed] = useState(false);
  // 0 은 닫힘. 누를 때마다 올라가 `key` 가 바뀌므로, 창을 닫은 뒤 다시 눌러도 고치기 영역이 새로 열린다.
  const [fixSession, setFixSession] = useState(0);
  const fixButtonRef = useRef<HTMLButtonElement>(null);
  const clearJustConfirmed = useCallback(() => setJustConfirmed(false), []);
  const openFix = useCallback(() => setFixSession((session) => session + 1), []);
  const closeFix = useCallback(() => {
    setFixSession(0);
    fixButtonRef.current?.focus();
  }, []);
  const handleOfficialized = useCallback(() => {
    setJustConfirmed(true);
    void queryClient.invalidateQueries({ queryKey: v1Keys.tournamentOperationsBoardAll(tournamentId) });
  }, [queryClient, tournamentId]);

  return (
    <>
      <GameResultReviewPanel
        variant="console"
        gameId={gameId}
        tournamentId={tournamentId}
        onOfficialized={handleOfficialized}
        confirmedFooter={
          <ConsoleNextSteps
            tournamentId={tournamentId}
            fixtureId={fixtureId}
            autoAdvance={justConfirmed}
            onAutoAdvanceConsumed={clearJustConfirmed}
            onOpenFix={openFix}
            fixButtonRef={fixButtonRef}
          />
        }
      />
      {fixSession > 0 ? <ConsoleResultFix key={fixSession} gameId={gameId} tournamentId={tournamentId} onClose={closeFix} /> : null}
    </>
  );
}
