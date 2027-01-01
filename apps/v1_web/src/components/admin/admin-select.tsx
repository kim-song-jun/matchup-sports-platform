'use client';

import { useId } from 'react';
import { ChevronDown } from 'lucide-react';

export interface AdminSelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

interface AdminSelectProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  hideLabel?: boolean;
  disabled?: boolean;
  required?: boolean;
  fullWidth?: boolean;
  /** 필터 컨트롤에서 기본값('전체')이 아닌 값이 걸렸을 때 시각적 강조를 켠다. */
  active?: boolean;
  value: string;
  onChange: (value: string) => void;
  options: readonly AdminSelectOption[];
  className?: string;
  wrapperClassName?: string;
}

/**
 * 어드민 필터·폼 공용 셀렉트 — 검색 입력과 같은 높이·테두리·포커스 링을 쓴다.
 */
export function AdminSelect({
  id,
  label,
  ariaLabel,
  ariaDescribedBy,
  hideLabel = false,
  disabled = false,
  required = false,
  fullWidth = false,
  active = false,
  value,
  onChange,
  options,
  className = '',
  wrapperClassName = '',
}: AdminSelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  return (
    <div className={['flex items-center gap-2', fullWidth ? 'w-full' : '', wrapperClassName].filter(Boolean).join(' ')}>
      {label && !hideLabel ? (
        <label
          htmlFor={selectId}
          className="whitespace-nowrap text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]"
        >
          {label}
        </label>
      ) : null}
      <div className={['relative', fullWidth ? 'min-w-0 flex-1' : ''].filter(Boolean).join(' ')}>
        <select
          id={selectId}
          aria-label={hideLabel || !label ? (ariaLabel ?? label) : undefined}
          aria-describedby={ariaDescribedBy}
          disabled={disabled}
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={[
            'appearance-none h-[var(--admin-field-h,40px)] rounded-lg border transition-colors',
            'pl-3 pr-8 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] font-semibold',
            active && !disabled
              ? 'border-[var(--blue500)]/60 bg-[var(--blue50)]/45 text-[var(--blue700)] hover:border-[var(--blue500)]'
              : 'border-[var(--border-strong)]/80 bg-[var(--card-surface)] text-[var(--text-strong)] hover:border-[var(--text-muted)]/60',
            'disabled:cursor-not-allowed disabled:opacity-50',
            'focus:outline-none focus:bg-[var(--card-surface)] focus:border-[var(--blue500)] focus:ring-2 focus:ring-blue-500/15',
            fullWidth ? 'w-full' : '',
            className,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
        />
      </div>
    </div>
  );
}
