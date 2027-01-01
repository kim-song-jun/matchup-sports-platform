'use client';

import { AlertCircle, Minus, Plus } from 'lucide-react';
import { ADMIN_FIELD_LABEL_CLASS, ADMIN_INPUT_CLASS } from '@/components/admin/admin-form-styles';
import { onlyDigits } from '@/lib/number-format';
import {
  TEAM_COUNT_MIN,
  describeFormatOutcome,
  maxTeamsForFormat,
  type CreateFormatChoice,
} from './create-form-model';

const INPUT_ID = 'create-team-count';
const ERROR_ID = `${INPUT_ID}-error`;
const OUTCOME_ID = `${INPUT_ID}-outcome`;

export function CreateTeamCountField({
  value,
  format,
  error,
  disabled,
  onStep,
  onChange,
}: {
  value: string;
  format: CreateFormatChoice;
  error?: string;
  disabled?: boolean;
  onStep: (delta: 1 | -1) => void;
  onChange: (value: string) => void;
}) {
  // 입력은 숫자만 받으므로 빈 칸이 아니면 항상 정수다.
  const count = value === '' ? null : Number(value);
  const maxTeams = maxTeamsForFormat(format);
  const outcome = count === null ? '' : describeFormatOutcome(format, count);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={INPUT_ID} className={`${ADMIN_FIELD_LABEL_CLASS} mb-0`}>
        팀 수
        <span aria-hidden="true" className="ml-0.5 text-[var(--red700)]">*</span>
        <span className="sr-only"> (필수)</span>
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="한 팀 줄이기"
          disabled={disabled || (count !== null && count <= TEAM_COUNT_MIN)}
          onClick={() => onStep(-1)}
          className="inline-flex h-[var(--admin-field-h,36px)] w-[var(--admin-field-h,36px)] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <Minus size={15} aria-hidden="true" />
        </button>
        <input
          id={INPUT_ID}
          inputMode="numeric"
          autoComplete="off"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(onlyDigits(event.target.value))}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? ERROR_ID : OUTCOME_ID}
          className={`${ADMIN_INPUT_CLASS} max-w-[80px] text-center tabular-nums`}
        />
        <span aria-hidden="true" className="text-[length:var(--font-size-label)] text-[var(--text-body)]">팀</span>
        <button
          type="button"
          aria-label="한 팀 늘리기"
          disabled={disabled || (count !== null && count >= maxTeams)}
          onClick={() => onStep(1)}
          className="inline-flex h-[var(--admin-field-h,36px)] w-[var(--admin-field-h,36px)] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <Plus size={15} aria-hidden="true" />
        </button>
      </div>
      <div id={OUTCOME_ID} aria-live="polite">
        {outcome ? (
          <p className="text-[length:var(--font-size-caption)] text-[var(--text-body)]">{outcome}</p>
        ) : null}
      </div>
      {error ? (
        <p
          id={ERROR_ID}
          role="alert"
          data-error-focus={INPUT_ID}
          className="flex items-center gap-1 text-[length:var(--font-size-caption)] text-[var(--red700)]"
        >
          <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  );
}
