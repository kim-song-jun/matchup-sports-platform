'use client';

import type { ReactNode } from 'react';
import { AdminSearchInput } from './admin-search-input';

// ── Types ─────────────────────────────────────────────────────────────────
export interface StatusOption {
  value: string;
  label: string;
  count?: number;
}

export interface AdminFilterBarProps {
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
  // 옵션 전체에 count 가 하나도 없으면(화면이 애초에 카운트를 제공하지 않으면) 카운트
  // span 자체를 렌더하지 않는다 — 일부만 없는 경우(로딩 중)는 '—' 플레이스홀더 유지.
  const hasAnyChipCount = statusOptions?.some((o) => typeof o.count === 'number') ?? false;
  const hasChips = Boolean(statusOptions && statusOptions.length > 0 && (onStatusChange || onStatusesChange));

  const hasControlsRow = !hideSearch || Boolean(rightSlot);
  const isCard = variant === 'card';

  const wrapperClass = isCard
    ? [
        'rounded-xl border border-[var(--border)] bg-[var(--card-surface)] flex flex-col',
        hasControlsRow ? 'px-4 py-3 gap-3' : 'px-4 py-0',
      ].join(' ')
    : 'flex flex-col gap-2.5';

  return (
    <div className={wrapperClass}>
      {/* Status underline tabs row */}
      {hasChips && (
        <div
          className={[
            'flex min-w-0 flex-nowrap overflow-x-auto no-scrollbar md:flex-wrap md:overflow-visible items-center gap-5',
            isCard
              ? hasControlsRow
                ? '-mx-4 px-4 -mt-1 border-b border-[var(--list-row-border)]'
                : 'border-b border-transparent'
              : '-mx-1 px-1 md:mx-0 md:px-0 border-b border-[var(--list-row-border)]',
          ].join(' ')}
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
                  'tm-admin-hit relative inline-flex shrink-0 items-center gap-1.5 min-h-[40px] py-2 border-b-2 -mb-[1px] text-[length:var(--font-size-body-sm)] transition-colors whitespace-nowrap',
                  'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
                  active
                    ? 'border-[var(--text-strong)] font-bold text-[var(--text-strong)]'
                    : 'border-transparent font-medium text-[var(--text-muted)] hover:text-[var(--text-strong)]',
                ].join(' ')}
              >
                <span>{opt.label}</span>
                {hasAnyChipCount && (
                  <span
                    className={[
                      'text-[length:var(--font-size-caption)] font-semibold tabular-nums',
                      active
                        ? 'rounded-full bg-[var(--blue50)] px-1.5 py-0.5 text-[var(--blue700)]'
                        : 'text-[var(--text-muted)]',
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

      {hasControlsRow && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {!hideSearch && (
            <AdminSearchInput
              label={searchLabel}
              placeholder={searchPlaceholder}
              value={searchValue}
              onChange={onSearchChange}
              className="w-full sm:w-[300px] lg:w-[360px]"
            />
          )}

          {rightSlot && (
            <div className="ml-auto flex max-w-full flex-wrap items-center gap-2">
              {rightSlot}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
