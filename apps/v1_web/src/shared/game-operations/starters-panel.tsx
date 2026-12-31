'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/v1-ui/button';
import { v1Api } from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-message';
import type { GameLineup, GameLineupParticipant, GameSide } from '@/types/game-operations';
import { rosterForSide } from './lineup-grid';
import { startersUndecided } from './starters-decision';
import { TwoColumnPicker } from './two-column-picker';

export interface StartersPanelProps {
  readonly gameId: string;
  readonly sides: readonly GameSide[];
  readonly lineups: readonly GameLineup[];
  /** 한 팀 선발의 최대 인원(8 또는 11). */
  readonly starterLimit: number;
  readonly onError: (message: string) => void;
  /** 저장 뒤 콘솔이 쓰는 명단을 다시 받는다 — 대회·친선 콘솔이 서로 다른 조회를 쓴다. */
  readonly onSaved: () => Promise<unknown>;
  /** 교체를 적은 팀은 선발을 바꿀 수 없다. */
  readonly lockedSideIds?: ReadonlySet<string>;
  /** 다른 곳에서 「선발 정하기」를 눌렀다 — 그 팀의 칸을 펼치고 그 자리로 옮긴다. `seq` 는 다시 누른 것을 구분한다. */
  readonly openRequest?: { readonly sideId: string; readonly seq: number } | null;
}

/** 축구의 선발·후보 — 팀별로 선수를 눌러 옮기고 저장한다. 후보로 끝난 선수는 출전으로 세지 않는다. */
export function StartersPanel({ gameId, sides, lineups, starterLimit, onError, onSaved, lockedSideIds, openRequest }: StartersPanelProps) {
  const openSides = sides.filter((side) => !lockedSideIds?.has(side.id));
  return openSides.length === 0 ? null : (
    <section className="flex flex-col gap-3" aria-label="선발·후보">
      {openSides.map((side) => {
        const roster = rosterForSide(lineups, side.id);
        return roster.length === 0 ? null : (
          <SideStarters key={side.id} gameId={gameId} side={side} roster={roster} starterLimit={starterLimit} onError={onError} onSaved={onSaved}
            openSeq={openRequest?.sideId === side.id ? openRequest.seq : null} />
        );
      })}
    </section>
  );
}

function SideStarters({ gameId, side, roster, starterLimit, onError, onSaved, openSeq }: {
  readonly gameId: string;
  readonly side: GameSide;
  readonly roster: readonly GameLineupParticipant[];
  readonly starterLimit: number;
  readonly onError: (message: string) => void;
  readonly onSaved: () => Promise<unknown>;
  readonly openSeq: number | null;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draftBench, setDraftBench] = useState<ReadonlySet<string> | null>(null);
  const savedBench = new Set(roster.filter((participant) => !participant.started).map((participant) => participant.id));
  const bench = draftBench ?? savedBench;
  const starters = roster.filter((participant) => !bench.has(participant.id));
  const over = starters.length > starterLimit;
  const undecided = startersUndecided(roster, starterLimit);

  useEffect(() => {
    if (openSeq === null) return;
    setOpen(true);
    card.current?.scrollIntoView?.({ block: 'center' });
  }, [openSeq]);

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
      await onSaved();
      setDraftBench(null);
      setOpen(false);
    } catch (err) {
      onError(extractErrorMessage(err, '선발을 저장하지 못했어요. 다시 시도해 주세요.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={card} className="flex flex-col gap-3 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4">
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
