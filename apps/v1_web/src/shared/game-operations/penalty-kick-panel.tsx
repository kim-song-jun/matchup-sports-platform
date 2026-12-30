import { useState } from 'react';
import { Button } from '@/components/v1-ui/button';
import type { GameLineup, GameSide } from '@/types/game-operations';
import { LineupGrid, rosterForSide } from './lineup-grid';

export interface PenaltyKickPanelProps {
  /** 차는 팀(파울한 팀의 상대). */
  readonly kickingSideId: string | undefined;
  readonly sides: readonly GameSide[];
  readonly lineups: readonly GameLineup[];
  readonly onPitchParticipantIds?: ReadonlySet<string>;
  readonly sentOffParticipantIds?: ReadonlySet<string>;
  readonly onBack: () => void;
  readonly onFreeKick: () => void;
  readonly onPenalty: (kickerParticipantId: string, scored: boolean) => void;
}

/** 파울 뒤에 프리킥·페널티킥을 고른다. 페널티킥은 성공·실패를 고른 다음 키커를 누르면 저장한다. */
export function PenaltyKickPanel({
  kickingSideId, sides, lineups, onPitchParticipantIds, sentOffParticipantIds, onBack, onFreeKick, onPenalty,
}: PenaltyKickPanelProps) {
  const [penalty, setPenalty] = useState(false);
  const [scored, setScored] = useState<boolean | null>(null);
  const kickers = new Set(
    kickingSideId === undefined
      ? []
      : rosterForSide(lineups, kickingSideId)
          .map((participant) => participant.id)
          .filter((id) => onPitchParticipantIds?.has(id) !== false && !sentOffParticipantIds?.has(id)),
  );

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="파울 뒤 재개" className="grid grid-cols-2 gap-2">
        <Button size="md" variant="outline" onClick={onFreeKick}>
          프리킥
        </Button>
        <Button size="md" variant={penalty ? 'primary' : 'outline'} aria-pressed={penalty} disabled={kickingSideId === undefined} onClick={() => setPenalty(true)}>
          페널티킥
        </Button>
      </div>
      {penalty && kickingSideId !== undefined ? (
        <>
          <div role="group" aria-label="페널티킥 결과" className="grid grid-cols-2 gap-2">
            {([[true, '성공'], [false, '실패']] as const).map(([value, label]) => (
              <Button key={label} size="md" variant={scored === value ? 'primary' : 'outline'} aria-pressed={scored === value} onClick={() => setScored(value)}>
                {label}
              </Button>
            ))}
          </div>
          {scored === null ? (
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">성공·실패를 먼저 골라 주세요.</p>
          ) : (
            <>
              <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
                찬 선수를 누르면 바로 저장돼요.
              </p>
              <LineupGrid
                sides={sides}
                lineups={lineups}
                restrictSideId={kickingSideId}
                filterParticipantIds={kickers}
                onSelectPlayer={({ participant }) => onPenalty(participant.id, scored)}
              />
            </>
          )}
        </>
      ) : null}
      <Button size="md" variant="outline" onClick={onBack}>
        뒤로
      </Button>
    </div>
  );
}
