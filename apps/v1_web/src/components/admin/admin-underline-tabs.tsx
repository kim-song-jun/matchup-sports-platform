'use client';

import type { KeyboardEvent } from 'react';

export interface AdminUnderlineTabItem<T extends string = string> {
  key: T;
  label: string;
  disabled?: boolean;
  badge?: number | string;
}

export interface AdminUnderlineTabsProps<T extends string = string> {
  ariaLabel: string;
  idPrefix: string;
  items: readonly AdminUnderlineTabItem<T>[];
  activeKey: T;
  onChange: (key: T) => void;
  className?: string;
}

/**
 * Option A 공통 밑줄 탭 바 — 콘텐츠·설정·푸시 발송·모니터링 허브가 각자 다른 탭
 * 마크업(회색 알약·SegmentedTabs·직접 구현)을 쓰지 않도록 하나의 프리미티브로 통일한다.
 */
export function AdminUnderlineTabs<T extends string = string>({
  ariaLabel,
  idPrefix,
  items,
  activeKey,
  onChange,
  className = '',
}: AdminUnderlineTabsProps<T>) {
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'),
    );
    const index = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || tabs.length === 0) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    tabs[next].click();
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={[
        'tm-content-enter flex items-center gap-4 sm:gap-6 overflow-x-auto no-scrollbar border-b border-[var(--border)]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {items.map((item) => {
        const isActive = activeKey === item.key;
        return (
          <button
            key={item.key}
            id={`${idPrefix}-tab-${item.key}`}
            role="tab"
            aria-selected={isActive}
            aria-controls={isActive ? `${idPrefix}-panel-${item.key}` : undefined}
            disabled={item.disabled}
            type="button"
            onClick={() => onChange(item.key)}
            className={[
              'min-h-[40px] shrink-0 whitespace-nowrap border-b-2 -mb-px px-1 sm:px-1.5 text-[length:var(--font-size-caption)] sm:text-[length:var(--font-size-body-sm)] font-semibold transition-colors',
              'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
              item.disabled
                ? 'border-transparent text-[var(--text-muted)] opacity-40 cursor-not-allowed'
                : isActive
                  ? 'border-[var(--blue500)] text-[var(--blue700)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-strong)]',
            ].join(' ')}
          >
            {item.label}
            {item.badge !== undefined && (
              <span className="ml-1.5 tabular-nums text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
