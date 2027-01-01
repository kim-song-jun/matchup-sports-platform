'use client';

import { useId, useRef } from 'react';
import { Search, X } from 'lucide-react';

interface AdminSearchInputProps {
  id?: string;
  label?: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

/**
 * 어드민 공용 검색 입력 — 흰 지면 카드형 입력창 + 포커스 아이콘 강조 + 한 번에 지우기(×) 버튼.
 */
export function AdminSearchInput({
  id,
  label = '검색',
  placeholder = '검색어 입력',
  value,
  onChange,
  className = 'w-full md:w-[260px] lg:w-[300px]',
}: AdminSearchInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const inputRef = useRef<HTMLInputElement>(null);

  const hasValue = value.trim().length > 0;

  return (
    <div
      className={[
        'group relative flex items-center h-[var(--admin-field-h,40px)] rounded-lg',
        'border bg-[var(--card-surface)] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors',
        hasValue
          ? 'border-[var(--blue500)]/60'
          : 'border-[var(--border-strong)]/80 hover:border-[var(--text-muted)]/60',
        'focus-within:border-[var(--blue500)] focus-within:ring-2 focus-within:ring-blue-500/15',
        className,
      ].join(' ')}
    >
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <span
        aria-hidden="true"
        className={[
          'pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 transition-colors',
          hasValue
            ? 'text-[var(--blue600)]'
            : 'text-[var(--text-muted)] group-focus-within:text-[var(--blue600)]',
        ].join(' ')}
      >
        <Search size={15} />
      </span>
      <input
        ref={inputRef}
        id={inputId}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-full w-full bg-transparent pl-9 pr-8 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          aria-label="검색어 지우기"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-[28px] w-[28px] items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
