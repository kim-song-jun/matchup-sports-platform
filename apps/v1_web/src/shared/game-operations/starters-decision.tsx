'use client';

import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { Button } from '@/components/v1-ui/button';
import type { GameLineupParticipant } from '@/types/game-operations';

/** 선발 상한보다 많은 팀이 아직 아무도 후보로 두지 않았다. */
export function startersUndecided(roster: readonly GameLineupParticipant[], starterLimit: number): boolean {
  return roster.length > starterLimit && roster.every((participant) => participant.started);
}

export interface UndecidedTeam {
  readonly sideId: string;
  readonly name: string;
  readonly playerCount: number;
}

export function StartersWarningSheet({ teams, disabled, onChoose, onStart, onClose }: {
  readonly teams: readonly UndecidedTeam[];
  readonly disabled: boolean;
  readonly onChoose: () => void;
  readonly onStart: () => void;
  readonly onClose: () => void;
}) {
  return (
    <BottomSheet open title="선발을 아직 안 골랐어요" onClose={onClose}>
      <div className="flex flex-col gap-2 pb-2">
        <p className="break-keep text-[length:var(--font-size-body)] text-[var(--text-body)]">
          {teams.map((team) => `${team.name} ${team.playerCount}명`).join(', ')} — 그대로 시작하면 모두 뛴 것으로 남아요.
        </p>
        <Button size="md" onClick={onChoose}>선발 정하기</Button>
        <Button size="md" variant="outline" disabled={disabled} onClick={onStart}>그대로 시작</Button>
        <Button size="md" variant="ghost" onClick={onClose}>취소</Button>
      </div>
    </BottomSheet>
  );
}
