'use client';

import { FixtureAssignmentContext } from '@/components/admin/bracket-canvas/fixture-assignment-context';
import { FixtureMetadataEditor } from '@/components/admin/bracket-canvas/fixture-metadata-editor';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useV1AdminBracket } from '@/hooks/admin/use-v1-admin-tournaments';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { BoardCard } from './ops-board-model';

interface OpsFixtureTimeSheetProps {
  card: BoardCard | null;
  tournamentId: string;
  onClose: () => void;
}

function SheetBody({ card, tournamentId }: { card: BoardCard; tournamentId: string }) {
  const bracket = useV1AdminBracket(tournamentId);
  const data = bracket.data;

  if (data === undefined) {
    return bracket.isError ? (
      <div className="px-4 pb-6">
        <ErrorState compact message={extractOperatorErrorMessage(bracket.error, '경기 정보를 불러오지 못했어요.')} onRetry={() => void bracket.refetch()} />
      </div>
    ) : (
      <p role="status" className="px-4 pb-6 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
        경기 정보를 불러오는 중이에요.
      </p>
    );
  }
  const fixture = data.fixtures.find((candidate) => candidate.id === card.fixtureId);
  if (fixture === undefined) {
    return (
      <p className="px-4 pb-6 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
        경기 정보를 찾지 못했어요. 보드를 새로고침한 뒤 다시 열어 주세요.
      </p>
    );
  }
  return (
    <div className="px-4 pb-6">
      <FixtureAssignmentContext.Provider value>
        <FixtureMetadataEditor
          scope="time-venue"
          tournamentId={tournamentId}
          fixture={fixture}
          groups={data.groups}
          fixtures={data.fixtures}
          slots={data.slots}
          canWrite
        />
      </FixtureAssignmentContext.Provider>
    </div>
  );
}

/** 보드 카드의 「시간·구장 바꾸기」 — 대진 화면의 경기 시트와 같은 편집 부품·저장 경로를 시간·구장 범위로만 쓴다. */
export function OpsFixtureTimeSheet({ card, tournamentId, onClose }: OpsFixtureTimeSheetProps) {
  return (
    <BottomSheet open={card !== null} onClose={onClose} title={card === null ? '시간·구장 바꾸기' : `${card.title} 시간·구장 바꾸기`}>
      {card === null ? null : <SheetBody key={card.fixtureId} card={card} tournamentId={tournamentId} />}
    </BottomSheet>
  );
}
