'use client';

import { Check, Lock } from 'lucide-react';

export interface WizardStep {
  readonly title: string;
  readonly description: string;
}

/**
 * 어드민 리그 만들기 마법사의 단계 표시 — done/current/locked 3상태 + 진행률.
 * 부모 컨테이너 가로 폭을 100% 채우며, 모바일에서도 각 단계 제목을 읽을 수 있도록 구성한다.
 */
export function WizardStepper({
  steps,
  currentStep,
  onSelect,
  ariaLabel,
  isLocked = () => false,
}: {
  steps: readonly WizardStep[];
  currentStep: number;
  onSelect: (step: number) => void;
  ariaLabel: string;
  isLocked?: (step: number) => boolean;
}) {
  const doneCount = steps.filter((_, index) => index < currentStep).length;
  const progressPct = Math.round(((currentStep + 1) / Math.max(1, steps.length)) * 100);

  return (
    <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-3 sm:p-4 shadow-[var(--shadow-card)]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)]">
            개설 진행 단계
          </span>
          <span className="rounded-full bg-[var(--surface-soft)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-semibold tabular-nums text-[var(--text-muted)]">
            {steps.length}단계 중 {doneCount}단계 완료
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div
            aria-hidden="true"
            className="hidden h-1.5 w-32 overflow-hidden rounded-full bg-[var(--grey100)] sm:block"
          >
            <div
              className="h-full rounded-full bg-[var(--blue500)] transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="text-[length:var(--font-size-micro)] font-bold tabular-nums text-[var(--blue700)]">
            {currentStep + 1} / {steps.length}
          </span>
        </div>
      </div>

      <nav aria-label={ariaLabel}>
        <ol
          className="grid gap-1.5 sm:gap-2.5"
          style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
        >
          {steps.map((step, index) => {
            const active = index === currentStep;
            const done = index < currentStep;
            const locked = !active && isLocked(index);
            const statusLabel = done ? '완료' : active ? '진행 중' : locked ? '잠김' : '';
            return (
              <li key={step.title} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onSelect(index)}
                  disabled={locked}
                  aria-current={active ? 'step' : undefined}
                  aria-label={`${index + 1}단계 ${step.title}${statusLabel ? ` — ${statusLabel}` : ''}`}
                  title={step.description}
                  className={[
                    'flex h-full min-h-[56px] w-full flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center transition-colors sm:min-h-[60px] sm:flex-row sm:items-center sm:justify-start sm:gap-2.5 sm:px-3 sm:py-2.5 sm:text-left',
                    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                    'disabled:cursor-not-allowed disabled:opacity-60',
                    active
                      ? 'border-[var(--blue500)] bg-[var(--card-surface)] text-[var(--text-strong)] ring-1 ring-[var(--blue500)]/20'
                      : done
                        ? 'border-[var(--border)] bg-[var(--surface-soft)] text-[var(--text-strong)] hover:bg-[var(--card-surface-muted)]'
                        : 'border-transparent bg-[var(--surface-soft)]/70 text-[var(--text-muted)] hover:border-[var(--border)] hover:bg-[var(--surface-soft)] disabled:hover:border-transparent disabled:hover:bg-[var(--surface-soft)]/70',
                  ].join(' ')}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      'grid h-7 w-7 shrink-0 place-items-center rounded-full text-[length:var(--font-size-caption)] font-bold tabular-nums',
                      active
                        ? 'bg-[var(--blue500)] text-white'
                        : done
                          ? 'bg-[var(--tint-emerald)] text-[var(--emerald700)]'
                          : 'tm-on-tint bg-[var(--grey200)] text-[var(--text-muted)]',
                    ].join(' ')}
                  >
                    {done ? <Check size={14} strokeWidth={2.5} /> : locked ? <Lock size={12} /> : index + 1}
                  </span>
                  <span className="min-w-0 w-full sm:w-auto" aria-hidden="true">
                    <span
                      className={`block truncate text-[length:var(--font-size-micro)] sm:text-[length:var(--font-size-caption)] font-bold ${
                        active ? 'text-[var(--blue700)]' : done ? 'text-[var(--text-strong)]' : 'text-[var(--text-body)]'
                      }`}
                    >
                      {step.title}
                    </span>
                    <span className="mt-0.5 hidden truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)] sm:block">
                      {step.description}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}
