'use client';

import { AlertCircle } from 'lucide-react';

type TournamentDatetimeFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  hint?: string;
  /** `warning` 이면 hint 를 주황 글자로 그리고 `role="status"` 로 읽힌다 — 막지는 않지만 확인할 값에 쓴다. */
  hintTone?: 'default' | 'warning';
  error?: string | null;
  min?: string;
};

export function TournamentDatetimeField({
  id,
  label,
  value,
  onChange,
  required = false,
  disabled = false,
  hint,
  hintTone = 'default',
  error,
  min,
}: TournamentDatetimeFieldProps) {
  const descriptionId = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={id}
        className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]"
      >
        {label}
        {required ? (
          <>
            <span aria-hidden="true" className="ml-0.5 text-[var(--red700)]">*</span>
            <span className="sr-only"> (필수)</span>
          </>
        ) : null}
      </label>
      <input
        id={id}
        type="datetime-local"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        disabled={disabled}
        min={min}
        aria-invalid={Boolean(error)}
        aria-describedby={descriptionId}
        className={[
          'h-[44px] min-h-[44px] w-full rounded-xl border bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)]',
          'focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50',
          error
            ? 'border-[var(--red700)] focus:border-[var(--red700)]'
            : 'border-[var(--border)] focus:border-blue-500',
        ].join(' ')}
      />
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          data-error-focus={id}
          className="flex items-center gap-1 text-[length:var(--font-size-caption)] text-[var(--red700)]"
        >
          <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
          {error}
        </p>
      ) : hint ? (
        <p
          id={`${id}-hint`}
          role={hintTone === 'warning' ? 'status' : undefined}
          className={[
            'text-[length:var(--font-size-caption)]',
            hintTone === 'warning' ? 'text-[var(--orange700)]' : 'text-[var(--text-caption)]',
          ].join(' ')}
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}
