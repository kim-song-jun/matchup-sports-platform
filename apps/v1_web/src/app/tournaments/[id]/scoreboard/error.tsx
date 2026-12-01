'use client';

import { useEffect } from 'react';
import { ScoreboardAutoRetry } from '@/components/scoreboard/scoreboard-auto-retry';
import { ScoreboardStageMessage } from '@/components/scoreboard/scoreboard-stage-message';
import { reportClientError } from '@/lib/client-error-reporter';

// 서버가 대회 상세를 못 받으면(404 가 아닌 오류) 앱 전체 오류 화면 대신 TV 가 계속 다시 받는다.
export default function ScoreboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportClientError({
      message: error.message,
      stack: error.stack,
      level: 'error',
      context: { type: 'react-render', digest: error.digest },
    });
  }, [error]);

  return (
    <>
      <ScoreboardAutoRetry reset={reset} />
      <ScoreboardStageMessage kind="loading" />
    </>
  );
}
