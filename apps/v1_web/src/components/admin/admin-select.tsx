'use client';

import { useId } from 'react';
import { ChevronDown } from 'lucide-react';

export interface AdminSelectOption {
  readonly value: string;
  readonly label: string;
}

interface AdminSelectProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  hideLabel?: boolean;
  value: string;
  onChange: (value: string) => void;
  options: readonly AdminSelectOption[];
  className?: string;
  wrapperClassName?: string;
}

/**
 * 어드민 필터·폼 공용 셀렉트 — 검색 입력과 같은 높이(40px/36px)·테두리·포커스 링을 쓴다.
 */
export function AdminSelect({
  id,
  label,
  ariaLabel,
  hideLabel = false,
  value,
  onChange,
  options,
  className = '',
  wrapperClassName = '',
}: AdminSelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  return (
    <div className={['flex items-center gap-2', wrapperClassName].filter(Boolean).join(' ')}>
      {label && !hideLabel ? (
        <label
          htmlFor={selectId}
          className="whitespace-nowrap text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]"
        >
          {label}
        </label>
      ) : null}
      <div className="relative">
        <select
          id={selectId}
          aria-label={hideLabel || !label ? (ariaLabel ?? label) : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={[
            'appearance-none h-[40px] md:h-[36px] rounded-xl border border-[var(--border-strong)]/80 bg-[var(--card-surface)]',
            'pl-3 pr-8 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)] shadow-[var(--shadow-card)]',
            'transition-colors hover:border-[var(--grey400)]',
            'focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15',
            className,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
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
