'use client';

import { useId } from 'react';
import type { EditableCardEvent } from '@/lib/result-card-events';
import { randomUuid } from '@/lib/uuid';
import { needsPeriodChoice, periodLabel } from '@/shared/game-operations';
import { SendOffRow } from './send-off-row';

type Props = {
  events: readonly EditableCardEvent[];
  participants: readonly { participantId: string; sideId: string; label: string }[];
  periods: readonly { number: number }[];
  periodCount?: number | null;
  singleExtra?: boolean;
  /** 저장할 수 없는 카드 id → 이유. */
  problems: ReadonlyMap<string, string>;
  onChange: (events: EditableCardEvent[]) => void;
};

const CARD_FIELD_CONTROL =
  'w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)] outline-none transition-colors focus:border-[var(--blue500)] focus:ring-2 focus:ring-[var(--blue50)]';
const CARD_SELECT_CONTROL = `${CARD_FIELD_CONTROL} tm-input-select`;

export function CardTimelineEditor({ events, participants, periods, periodCount, singleExtra, problems, onChange }: Props) {
  const prefix = useId();
  const showPeriod = needsPeriodChoice(periodCount, periods.length);
  function update(id: string, patch: Partial<EditableCardEvent>) {
    onChange(events.map((event) => event.id === id ? { ...event, ...patch } : event));
  }
  // 자동으로 붙은 퇴장은 칸이 아니라 안내 한 줄이라 번호를 세지 않는다.
  const numbered = events.filter((event) => !event.accumulated);
  return (
    <section aria-label="카드 기록과 시간" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="tm-text-label font-semibold text-[var(--text-strong)]">카드 기록과 시간</p>
        <button
          type="button"
          className="tm-tap-44 inline-flex min-h-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          disabled={participants.length === 0}
          onClick={() => {
            // 첫 선수를 미리 골라 두면 두 번 눌렀을 때 엉뚱한 선수가 퇴장한다.
            onChange([...events, { id: randomUuid(), card: 'YELLOW', participantId: '', sideId: '',
              ...(periods[0] ? { period: periods[0].number } : {}) }]);
          }}
        >
          카드 추가
        </button>
      </div>
      <p className="tm-text-caption text-[var(--text-muted)]">
        카드 기록을 바꾸면 참가자별 경고·퇴장 합계도 함께 바뀌어요. 모르는 시간은 비워 두세요.
      </p>
      <div className="flex flex-col gap-3">
        {events.map((event) => {
          if (event.accumulated) {
            const label = participants.find((candidate) => candidate.participantId === event.participantId)?.label ?? '';
            return <SendOffRow key={event.id} playerName={label} />;
          }
          const index = numbered.indexOf(event);
          const problem = problems.get(event.id);
          return (
          <fieldset key={event.id} className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface-soft)]/40 p-4 space-y-3">
            <legend className="sr-only">{index + 1}번째 카드</legend>
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-2">
              <span className="tm-text-caption font-semibold text-[var(--text-body)]">
                {index + 1}번째 카드
              </span>
              <button
                type="button"
                className="tm-tap-44 inline-flex h-8 items-center rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--red700)] transition-colors hover:bg-[var(--tint-red)]"
                aria-label={`${index + 1}번째 카드 삭제`}
                onClick={() => onChange(events.filter((candidate) => candidate.id !== event.id))}
              >
                삭제
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="flex min-w-0 flex-col gap-1 sm:col-span-12">
                <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${prefix}-${index}-player`}>카드 선수</label>
                <select
                  id={`${prefix}-${index}-player`}
                  aria-label={`${index + 1}번째 카드 선수`}
                  aria-invalid={problem !== undefined || undefined}
                  aria-describedby={problem !== undefined ? `${prefix}-${index}-problem` : undefined}
                  className={CARD_SELECT_CONTROL}
                  value={event.participantId}
                  onChange={(e) => {
                    const participant = participants.find((candidate) => candidate.participantId === e.target.value);
                    if (participant) update(event.id, { participantId: participant.participantId, sideId: participant.sideId });
                  }}
                >
                  {event.participantId === '' ? <option value="">선수를 골라 주세요</option> : null}
                  {participants.map((participant) => <option key={participant.participantId} value={participant.participantId}>{participant.label}</option>)}
                </select>
              </div>
              <div className={`flex min-w-0 flex-col gap-1 ${showPeriod ? 'sm:col-span-4' : 'sm:col-span-6'}`}>
                <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${prefix}-${index}-card`}>카드 종류</label>
                <select
                  id={`${prefix}-${index}-card`}
                  aria-label={`${index + 1}번째 카드 종류`}
                  className={CARD_SELECT_CONTROL}
                  value={event.card}
                  onChange={(e) => update(event.id, { card: e.target.value === 'RED' ? 'RED' : 'YELLOW' })}
                >
                  <option value="YELLOW">옐로카드</option><option value="RED">레드카드</option>
                </select>
              </div>
              <div className={`flex min-w-0 flex-col gap-1 ${showPeriod ? 'sm:col-span-4' : 'sm:col-span-6'}`}>
                <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${prefix}-${index}-minute`}>카드 시간(분)</label>
                <input
                  id={`${prefix}-${index}-minute`}
                  aria-label={`${index + 1}번째 카드 시간(분)`}
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  className={`${CARD_FIELD_CONTROL} tabular-nums`}
                  value={event.minute ?? ''}
                  placeholder="시간 미입력"
                  onChange={(e) => update(event.id, { minute: e.target.value === '' ? undefined : Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
                />
                {event.minute === undefined ? <p className="tm-text-caption text-[var(--text-muted)]">시간 미입력</p> : null}
              </div>
              {!showPeriod ? null : (
                <div className="flex min-w-0 flex-col gap-1 sm:col-span-4">
                  <label className="tm-text-caption text-[var(--text-muted)]" htmlFor={`${prefix}-${index}-period`}>전·후반</label>
                  <select
                    id={`${prefix}-${index}-period`}
                    aria-label={`${index + 1}번째 카드 전·후반`}
                    className={CARD_SELECT_CONTROL}
                    value={event.period ?? ''}
                    onChange={(e) => update(event.id, { period: e.target.value ? Number(e.target.value) : undefined })}
                  >
                    <option value="">선택 안 함</option>
                    {periods.map((period) => <option key={period.number} value={period.number}>{periodLabel(period.number, periodCount, singleExtra)}</option>)}
                  </select>
                </div>
              )}
            </div>
            {problem !== undefined ? (
              <p id={`${prefix}-${index}-problem`} role="alert" className="break-keep text-[length:var(--font-size-caption)] font-medium text-[var(--red700)]">
                {problem}
              </p>
            ) : null}
          </fieldset>
          );
        })}
        {events.length === 0 ? <p className="tm-text-caption text-[var(--text-muted)]">등록된 카드가 없어요.</p> : null}
      </div>
    </section>
  );
}
