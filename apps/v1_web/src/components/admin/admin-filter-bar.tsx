'use client';

import { useId } from 'react';
import { Search } from 'lucide-react';
import type { ReactNode } from 'react';

// ── Types ─────────────────────────────────────────────────────────────────
export interface StatusOption {
  value: string;
  label: string;
  count?: number;
}

interface AdminFilterBarProps {
  /** Visually-hidden label text for the search input (for a11y) */
  searchLabel?: string;
  searchPlaceholder?: string;
  searchValue: string;
  onSearchChange: (value: string) => void;
  /** 검색 입력란을 숨긴다. 백엔드가 q 파라미터를 지원하지 않는 페이지에서 사용 */
  hideSearch?: boolean;
  statusOptions?: StatusOption[];
  /**
   * 칩 그룹의 스크린리더 라벨. 칩이 상태가 아닌 다른 축(체계·대상 유형 등)을 거를 때
   * 기본값 "상태 필터"가 잘못된 의미로 읽히므로 화면이 실제 의미를 지정한다.
   */
  statusGroupLabel?: string;
  activeStatus?: string;
  onStatusChange?: (value: string) => void;
  /** 복수 선택은 같은 그룹 안 OR. '전체'는 빈 배열로 전달한다. */
  selectedStatuses?: readonly string[];
  onStatusesChange?: (values: string[]) => void;
  /** Optional content injected to the right of the chips row */
  rightSlot?: ReactNode;
  /** 'card'(기본): 2단 ERP 필터 바 카드, 'plain': 바깥 카드에 이미 감싸졌을 때 중첩 테두리 생략 */
  variant?: 'card' | 'plain';
}

// ── Component ─────────────────────────────────────────────────────────────
export function AdminFilterBar({
  searchLabel = '검색',
  searchPlaceholder = '검색어 입력',
  searchValue,
  onSearchChange,
  hideSearch = false,
  statusOptions,
  statusGroupLabel = '상태 필터',
  activeStatus,
  onStatusChange,
  selectedStatuses,
  onStatusesChange,
  rightSlot,
  variant = 'card',
}: AdminFilterBarProps) {
  const inputId = useId();
  // 옵션 전체에 count 가 하나도 없으면(화면이 애초에 카운트를 제공하지 않으면) 카운트
  // span 자체를 렌더하지 않는다 — 일부만 없는 경우(로딩 중)는 '—' 플레이스홀더 유지.
  const hasAnyChipCount = statusOptions?.some((o) => typeof o.count === 'number') ?? false;
  const hasChips = Boolean(statusOptions && statusOptions.length > 0 && (onStatusChange || onStatusesChange));

  const wrapperClass =
    variant === 'card'
      ? 'rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-3 shadow-[var(--shadow-card)] flex flex-col gap-2.5'
      : 'flex flex-col gap-2.5';

  return (
    <div className={wrapperClass}>
      {(!hideSearch || rightSlot) && (
        <div className="flex flex-wrap items-center gap-2">
          {/* Search row — hideSearch=true인 경우 렌더 생략. */}
          {!hideSearch && (
            <div className="relative flex-1 min-w-[240px]">
              {/* Visually-hidden label (linked via htmlFor) */}
              <label htmlFor={inputId} className="sr-only">
                {searchLabel}
              </label>
              <span
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                aria-hidden="true"
              >
                <Search size={15} />
              </span>
              <input
                id={inputId}
                type="search"
                value={searchValue}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                className={[
                  'w-full h-[40px] md:h-[36px] pl-9 pr-3.5 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)] bg-[var(--surface-soft)] border border-[var(--grey300)] rounded-xl',
                  'placeholder:text-[var(--text-muted)] text-[var(--text-strong)]',
                  'transition-colors focus:outline-none focus:bg-[var(--card-surface)] focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20',
                ].join(' ')}
              />
            </div>
          )}

          {rightSlot && (
            <div className="ml-auto flex max-w-full flex-wrap items-center gap-2">
              {rightSlot}
            </div>
          )}
        </div>
      )}

      {/* Status chip row */}
      {hasChips && (
        <div
          className={[
            'flex w-full flex-nowrap overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5 md:mx-0 md:px-0 md:pb-0 md:flex-wrap md:overflow-visible items-center gap-1.5',
            (!hideSearch || rightSlot) ? 'pt-2.5 border-t border-[var(--border)]/70' : '',
          ].filter(Boolean).join(' ')}
          role="group"
          aria-label={statusGroupLabel}
        >
          {statusOptions!.map((opt) => {
            const active = selectedStatuses
              ? opt.value === '' ? selectedStatuses.length === 0 : selectedStatuses.includes(opt.value)
              : activeStatus === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  if (onStatusesChange) {
                    onStatusesChange(!opt.value ? [] : active
                      ? (selectedStatuses ?? []).filter((value) => value !== opt.value)
                      : [...(selectedStatuses ?? []), opt.value]);
                  } else onStatusChange?.(opt.value);
                }}
                aria-pressed={active}
                aria-label={typeof opt.count === 'number' ? `${opt.label} ${opt.count}` : opt.label}
                className={[
                  'inline-flex shrink-0 items-center px-2.5 min-h-[36px] md:min-h-[32px] rounded-full text-[length:var(--font-size-caption)] font-medium transition-colors whitespace-nowrap',
                  'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                  active
                    ? 'bg-blue-500 text-white'
                    : 'bg-[var(--card-surface)] border border-[var(--border)] text-[var(--text-muted)] hover:border-blue-300 hover:text-[var(--blue700)]',
                ].join(' ')}
              >
                <span>{opt.label}</span>
                {hasAnyChipCount && (
                  <span
                    className={[
                      'ml-1.5 min-w-[1rem] text-center font-semibold tabular-nums',
                      // 활성 칩의 흰 글씨는 a11y-decisions.md 1번(solid-fill 버튼, 3.71:1)이
                      // 현행 유지하기로 한 자리다. 여기에 /90 을 더 걸면 3.32:1 로 **그
                      // 결정보다 나빠진다** — 결정은 3.71 기준으로 내려졌다. 옆 라벨과 같은
                      // 흰색으로 두고, 위계는 이미 font-semibold(라벨은 medium)가 만든다.
                      active ? 'text-white' : 'text-[var(--text-muted)]',
                    ].join(' ')}
                    aria-hidden="true"
                  >
                    {typeof opt.count === 'number' ? opt.count.toLocaleString('ko-KR') : '—'}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
