'use client';

import { useMemo, useState } from 'react';
import { CalendarClock, Search } from 'lucide-react';
import { BoardCardStateBadge } from '@/components/tournament-ops/badges';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import type { BoardCard } from './ops-board-model';

export interface CalendarSlotTarget {
  fieldKey: string;
  fieldName: string;
  timeLabel: string;
}

interface OpsCalendarSlotSheetProps {
  slot: CalendarSlotTarget | null;
  dayLabel: string;
  cards: readonly BoardCard[];
  busy?: boolean;
  onAssignFixture: (fixtureId: string) => void;
  onClose: () => void;
}

/** 캘린더의 빈 시간×구장 칸을 눌렀을 때 미배정·다른 시간 경기를 즉시 끌어다 배정하는 시트. */
export function OpsCalendarSlotSheet({
  slot,
  dayLabel,
  cards,
  busy = false,
  onAssignFixture,
  onClose,
}: OpsCalendarSlotSheetProps) {
  const [query, setQuery] = useState('');

  const { unscheduled, scheduledOthers } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchQuery = (card: BoardCard) =>
      q === '' ||
      card.title.toLowerCase().includes(q) ||
      card.subtitle.toLowerCase().includes(q) ||
      (card.fieldName ?? '').toLowerCase().includes(q);

    const editable = cards.filter(
      (card) => card.state !== 'cancelled' && card.state !== 'result-done' && card.state !== 'result-void' && matchQuery(card),
    );
    const unscheduledCards = editable.filter((card) => card.dayKey === null);
    const otherScheduledCards = editable.filter(
      (card) =>
        card.dayKey !== null &&
        !(slot !== null && card.timeLabel === slot.timeLabel && card.fieldKey === slot.fieldKey),
    );
    return { unscheduled: unscheduledCards, scheduledOthers: otherScheduledCards };
  }, [cards, query, slot]);

  const title = slot ? `${dayLabel ? `${dayLabel} · ` : ''}${slot.timeLabel} · ${slot.fieldName}` : '시간·구장 배정';

  return (
    <BottomSheet open={slot !== null} onClose={onClose} title={title}>
      <div className="flex flex-col gap-4 px-4 pt-2 pb-6">
        <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--text-body)]">
          <CalendarClock size={15} aria-hidden="true" className="shrink-0 text-[var(--blue600)]" />
          <span>선택한 시간과 구장에 넣을 경기를 골라 바로 배정하거나 옮길 수 있어요.</span>
        </div>

        <label className="flex h-10 items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--card-surface)] px-3 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20">
          <span className="sr-only">경기 검색</span>
          <Search size={15} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="팀명 · 조 · 라운드 검색"
            className="min-w-0 flex-1 bg-transparent text-[length:var(--font-size-body-sm)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </label>

        {unscheduled.length > 0 ? (
          <section aria-label="시간 미정 경기" className="flex flex-col gap-2">
            <h3 className="text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)]">
              시간 미정 경기 ({unscheduled.length})
            </h3>
            <ul className="flex flex-col gap-1.5" role="list">
              {unscheduled.map((card) => (
                <li
                  key={card.fixtureId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                      {card.title}
                    </p>
                    <p className="truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                      {[card.subtitle, card.fieldName ?? '구장 미정'].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onAssignFixture(card.fixtureId)}
                    className="tm-tap-44 inline-flex h-8 shrink-0 items-center rounded-lg bg-[var(--button-fill-primary)] px-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--button-text-primary)] hover:bg-[var(--button-fill-primary-hover)] disabled:opacity-50"
                  >
                    이 시간에 배정
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-label="일정 변경 가능한 경기" className="flex flex-col gap-2">
          <h3 className="text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)]">
            다른 시간·구장 경기 옮기기 ({scheduledOthers.length})
          </h3>
          {scheduledOthers.length === 0 ? (
            <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-3 py-4 text-center text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              {unscheduled.length === 0 ? '배정하거나 옮길 수 있는 경기가 없어요.' : '다른 시간대에 배정된 경기가 없어요.'}
            </p>
          ) : (
            <ul className="flex max-h-[280px] flex-col gap-1.5 overflow-y-auto pr-0.5" role="list">
              {scheduledOthers.map((card) => (
                <li
                  key={card.fixtureId}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <BoardCardStateBadge state={card.state} />
                      <span className="truncate text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                        {[card.dayKey, card.timeLabel, card.fieldName ?? '구장 미정'].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                      {card.title}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onAssignFixture(card.fixtureId)}
                    className="tm-tap-44 inline-flex h-8 shrink-0 items-center rounded-lg border border-[var(--border)] bg-[var(--surface-soft)] px-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)] hover:bg-[var(--card-surface-muted)] disabled:opacity-50"
                  >
                    여기로 이동
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </BottomSheet>
  );
}
