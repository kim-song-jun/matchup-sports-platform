'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/v1-ui/button';
import { v1Api } from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-message';
import { v1Keys } from '@/lib/query-keys';
import type { GameLineup, GameLineupParticipant, GameSide } from '@/types/game-operations';
import { rosterForSide } from './lineup-grid';
import { TwoColumnPicker } from './two-column-picker';

export interface StartersPanelProps {
  readonly gameId: string;
  readonly sides: readonly GameSide[];
  readonly lineups: readonly GameLineup[];
  /** 한 팀 선발의 최대 인원(8 또는 11). */
  readonly starterLimit: number;
  readonly onError: (message: string) => void;
}

/** 축구의 선발·후보 — 팀별로 선수를 눌러 옮기고 저장한다. 후보로 끝난 선수는 출전으로 세지 않는다. */
export function StartersPanel({ gameId, sides, lineups, starterLimit, onError }: StartersPanelProps) {
  return (
    <section className="flex flex-col gap-3" aria-label="선발·후보">
      {sides.map((side) => {
        const roster = rosterForSide(lineups, side.id);
        return roster.length === 0 ? null : (
          <SideStarters key={side.id} gameId={gameId} side={side} roster={roster} starterLimit={starterLimit} onError={onError} />
        );
      })}
    </section>
  );
}

function SideStarters({ gameId, side, roster, starterLimit, onError }: {
  readonly gameId: string;
  readonly side: GameSide;
  readonly roster: readonly GameLineupParticipant[];
  readonly starterLimit: number;
  readonly onError: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draftBench, setDraftBench] = useState<ReadonlySet<string> | null>(null);
  const savedBench = new Set(roster.filter((participant) => !participant.started).map((participant) => participant.id));
  const bench = draftBench ?? savedBench;
  const starters = roster.filter((participant) => !bench.has(participant.id));
  const over = starters.length > starterLimit;
  const undecided = savedBench.size === 0 && roster.length > starterLimit;

  const move = (id: string) => {
    const next = new Set(bench);
    if (!next.delete(id)) next.add(id);
    setDraftBench(next);
  };

  const save = async () => {
    setSaving(true);
    try {
      await v1Api(`/games/${gameId}/sides/${side.id}/starters`, {
        method: 'PUT',
        body: JSON.stringify({ benchParticipantIds: [...bench] }),
      });
      await queryClient.invalidateQueries({ queryKey: v1Keys.gameLineups(gameId) });
      setDraftBench(null);
      setOpen(false);
    } catch (err) {
      onError(extractErrorMessage(err, '선발을 저장하지 못했어요. 다시 시도해 주세요.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-keep text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
            {side.displayNameSnapshot} 선발
          </h3>
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {undecided
              ? `선발 ${starterLimit}명을 골라 주세요`
              : `선발 ${roster.length - savedBench.size}명 · 후보 ${savedBench.size}명`}
          </p>
        </div>
        <Button size="md" variant={undecided ? 'primary' : 'outline'} aria-expanded={open} onClick={() => { setOpen(!open); setDraftBench(null); }}>
          {open ? '닫기' : '선발 정하기'}
        </Button>
      </div>
      {open ? (
        <>
          <TwoColumnPicker
            left={{ title: `선발 ${starters.length}/${starterLimit}`, players: starters, warn: over }}
            right={{ title: `후보 ${bench.size}`, players: roster.filter((participant) => bench.has(participant.id)) }}
            onSelect={move}
          />
          {over ? (
            <p role="alert" className="text-[length:var(--font-size-caption)] font-semibold text-[var(--orange700)]">
              선발은 {starterLimit}명까지예요. {starters.length - starterLimit}명을 눌러 후보로 옮겨 주세요.
            </p>
          ) : null}
          <Button size="md" disabled={saving || over || starters.length === 0} onClick={() => void save()}>
            {saving ? '저장 중이에요…' : '선발 저장'}
          </Button>
        </>
      ) : null}
    </div>
  );
}
