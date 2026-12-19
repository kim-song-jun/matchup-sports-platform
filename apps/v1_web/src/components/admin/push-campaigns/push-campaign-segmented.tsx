'use client';

import { useId, type ReactNode } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

/** Single-choice buttons (radio semantics). Wraps instead of squeezing so labels stay readable in the 440px side panel. */
export function SegmentedChoice<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const labelId = useId();
  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">{label}</span>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled || option.disabled}
              onClick={() => onChange(option.value)}
              className={[
                'inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-[length:var(--font-size-body-sm)] font-semibold transition-colors',
                'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                active ? 'bg-[var(--blue500)] text-white' : 'tm-on-tint bg-[var(--surface-soft)] text-[var(--text-muted)] hover:bg-[var(--grey300)]',
              ].join(' ')}
            >
              {option.icon}
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
