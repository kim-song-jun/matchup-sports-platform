import { useState } from 'react';
import { Button } from '@/components/v1-ui/button';
import type { GameLineup, GameSide } from '@/types/game-operations';
import { rosterForSide } from './lineup-grid';
import { participantIdentityName } from './participant-identity';
import { startersUndecided } from './starters-decision';
import { formatPlayerLabel } from './player-label';
import { TwoColumnPicker } from './two-column-picker';

export interface SubstitutionPair {
  readonly sideId: string;
  readonly outParticipantId: string;
  readonly inParticipantId: string;
}

export interface SubstitutionSheetProps {
  readonly sides: readonly GameSide[];
  readonly lineups: readonly GameLineup[];
  readonly onPitchParticipantIds?: ReadonlySet<string>;
  readonly substitutedParticipantIds?: ReadonlySet<string>;
  readonly sentOffParticipantIds?: ReadonlySet<string>;
  /** 이 팀에 남은 교체 횟수. `null` 이면 제한이 없다. */
  readonly remainingOf: (sideId: string) => number | null;
  readonly remainingLabelOf: (sideId: string) => string | null;
  readonly onSubmit: (pairs: readonly SubstitutionPair[]) => void;
  /** 선발·후보를 나누는 경기의 선발 상한. 나누지 않으면 `null`. */
  readonly starterLimit?: number | null;
  readonly onChooseStarters?: (sideId: string) => void;
  /** 교체 기회. `null` 이면 제한이 없다. */
  readonly windowOf?: (sideId: string) => { readonly left: number; readonly free: boolean; readonly blocked: boolean } | null;
}

/** 나감·들어옴을 한 화면에서 여러 명 고른다. 누른 순서대로 짝이 된다. */
export function SubstitutionSheet({
  sides, lineups, onPitchParticipantIds, substitutedParticipantIds, sentOffParticipantIds, remainingOf, remainingLabelOf, onSubmit,
  starterLimit = null, onChooseStarters, windowOf,
}: SubstitutionSheetProps) {
  const [sideId, setSideId] = useState(sides[0]?.id ?? '');
  const [outIds, setOutIds] = useState<readonly string[]>([]);
  const [inIds, setInIds] = useState<readonly string[]>([]);

  const roster = rosterForSide(lineups, sideId);
  // 선발·후보를 나누지 않은 팀은 전원이 뛰는 중으로 보이므로, 들어올 선수를 "안 뛰는 선수"로 좁히지 않는다.
  const hasBench = roster.some((participant) => !participant.started);
  // 선발을 나누는 경기에 후보가 없으면 들어올 사람이 없다 — 고를 칸 대신 이유를 말한다.
  const blocked = starterLimit === null || hasBench || roster.length === 0
    ? null
    : startersUndecided(roster, starterLimit) ? 'starters' : 'no-bench';
  // 퇴장한 선수의 자리는 채울 수 없어서 나갈 선수에서도 뺀다.
  const outPlayers = roster.filter(
    (participant) =>
      onPitchParticipantIds?.has(participant.id) !== false &&
      !sentOffParticipantIds?.has(participant.id) &&
      !inIds.includes(participant.id),
  );
  const inPlayers = roster.filter(
    (participant) =>
      !substitutedParticipantIds?.has(participant.id) &&
      !sentOffParticipantIds?.has(participant.id) &&
      !outIds.includes(participant.id) &&
      !(hasBench && onPitchParticipantIds?.has(participant.id)),
  );
  const remaining = remainingOf(sideId);
  const over = remaining !== null && Math.max(outIds.length, inIds.length) > remaining;
  const chance = windowOf?.(sideId) ?? null;
  const ready = outIds.length > 0 && outIds.length === inIds.length && !over && !chance?.blocked;
  const nameOf = (id: string) => {
    const participant = roster.find((row) => row.id === id);
    return participant === undefined ? '' : formatPlayerLabel(participant.jerseyNumber, participantIdentityName(participant));
  };
  const toggle = (id: string, column: 'left' | 'right') => {
    const [ids, set] = column === 'left' ? [outIds, setOutIds] : [inIds, setInIds];
    set(ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]);
  };
  const chooseSide = (id: string) => {
    setSideId(id);
    setOutIds([]);
    setInIds([]);
  };
  const remainingLabel = remainingLabelOf(sideId);

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="교체할 팀" className="grid grid-cols-2 gap-2">
        {sides.map((side) => (
          <Button key={side.id} size="md" variant={side.id === sideId ? 'primary' : 'outline'} aria-pressed={side.id === sideId} onClick={() => chooseSide(side.id)}>
            {side.displayNameSnapshot}
          </Button>
        ))}
      </div>
      {blocked !== null ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--list-row-border)] p-4 text-center">
          <p className="break-keep text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
            {blocked === 'starters' ? '선발을 먼저 정해야 교체할 수 있어요' : '들어올 수 있는 후보가 없어요'}
          </p>
          <p className="break-keep text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {blocked === 'starters' ? `${roster.length}명 중 선발 ${starterLimit}명을 골라 주세요.` : `이 팀은 ${roster.length}명 모두 선발이에요.`}
          </p>
          {blocked === 'starters' && onChooseStarters !== undefined ? (
            <Button size="md" onClick={() => onChooseStarters(sideId)}>선발 정하기</Button>
          ) : null}
        </div>
      ) : (
        <>
          {chance !== null ? (
        <p className={`text-[length:var(--font-size-caption)] font-semibold ${chance.blocked ? 'text-[var(--orange700)]' : 'text-[var(--text-muted)]'}`} role={chance.blocked ? 'alert' : undefined}>
          {chance.free ? `남은 교체 기회 ${chance.left}번 · 지금 교체는 기회를 쓰지 않아요` : chance.blocked ? '교체 기회를 모두 썼어요' : `남은 교체 기회 ${chance.left}번`}
        </p>
      ) : null}
      {remainingLabel !== null ? (
            <p className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">{remainingLabel}</p>
          ) : null}
          <TwoColumnPicker
            left={{ title: '나감', players: outPlayers, selected: outIds }}
            right={{ title: '들어옴', players: inPlayers, selected: inIds }}
            onSelect={toggle}
          />
          <div className="sticky bottom-0 flex flex-col gap-2 bg-[var(--card-surface)] pt-2">
            {outIds.length + inIds.length > 0 ? (
              <ul aria-label="교체할 짝" className="flex flex-col gap-1 text-[length:var(--font-size-caption)] font-medium text-[var(--text-body)]">
                {Array.from({ length: Math.max(outIds.length, inIds.length) }, (_, index) => (
                  <li key={index} className="break-words">
                    {nameOf(outIds[index] ?? '') || '나갈 선수를 골라 주세요'} → {nameOf(inIds[index] ?? '') || '들어올 선수를 골라 주세요'}
                  </li>
                ))}
              </ul>
            ) : null}
            {over ? (
              <p role="alert" className="text-[length:var(--font-size-caption)] font-semibold text-[var(--orange700)]">
                남은 교체 선수는 {remaining}명이에요.
              </p>
            ) : null}
            <Button
              size="md"
              disabled={!ready}
              onClick={() => onSubmit(outIds.map((outParticipantId, index) => ({ sideId, outParticipantId, inParticipantId: inIds[index]! })))}
            >
              {ready ? `${outIds.length}명 교체 저장` : '나갈 선수와 들어올 선수를 같은 수로 골라 주세요'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
