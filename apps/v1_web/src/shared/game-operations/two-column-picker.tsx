import { participantIdentityName } from './participant-identity';
import { formatPlayerLabel } from './player-label';
import type { GameLineupParticipant } from '@/types/game-operations';

interface Column {
  readonly title: string;
  readonly players: readonly GameLineupParticipant[];
  readonly selected?: readonly string[];
  readonly warn?: boolean;
}

/** 선수 목록 두 칸(선발|후보, 나감|들어옴). `selected` 를 주면 누른 순서를 번호로 보여 준다. */
export function TwoColumnPicker({ left, right, onSelect }: {
  readonly left: Column;
  readonly right: Column;
  readonly onSelect: (participantId: string, column: 'left' | 'right') => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {([['left', left], ['right', right]] as const).map(([key, column]) => (
        <div key={key} role="group" aria-label={column.title} className="flex min-w-0 flex-col gap-1.5">
          <p className={`text-[length:var(--font-size-caption)] font-bold ${column.warn ? 'text-[var(--orange700)]' : 'text-[var(--text-muted)]'}`}>
            {column.title}
          </p>
          {column.players.map((participant) => {
            const order = column.selected?.indexOf(participant.id) ?? -1;
            return (
              <button
                key={participant.id}
                type="button"
                aria-pressed={column.selected === undefined ? undefined : order >= 0}
                onClick={() => onSelect(participant.id, key)}
                className={`flex min-h-12 items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${
                  order >= 0 ? 'border-blue-500 bg-[var(--surface-soft)]' : 'border-[var(--border)] hover:bg-[var(--surface-soft)]'
                }`}
              >
                {order >= 0 ? (
                  <span aria-hidden="true" className="shrink-0 font-bold tabular-nums text-[var(--blue700)]">
                    {order + 1}
                  </span>
                ) : null}
                <span className="min-w-0 break-words">
                  {formatPlayerLabel(participant.jerseyNumber, participantIdentityName(participant))}
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
