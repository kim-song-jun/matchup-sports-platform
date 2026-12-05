'use client';

import type { ReactNode } from 'react';
import { AdminSearchInput } from './admin-search-input';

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
  // 옵션 전체에 count 가 하나도 없으면(화면이 애초에 카운트를 제공하지 않으면) 카운트
  // span 자체를 렌더하지 않는다 — 일부만 없는 경우(로딩 중)는 '—' 플레이스홀더 유지.
  const hasAnyChipCount = statusOptions?.some((o) => typeof o.count === 'number') ?? false;
  const hasChips = Boolean(statusOptions && statusOptions.length > 0 && (onStatusChange || onStatusesChange));

  const wrapperClass =
    variant === 'card'
      ? 'rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] px-3 py-2.5 shadow-[var(--shadow-card)] flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between'
      : 'flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between';

  return (
    <div className={wrapperClass}>
      {/* Status chip row — left side on wide viewports */}
      {hasChips && (
        <div
          className="flex min-w-0 flex-1 flex-nowrap overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5 md:mx-0 md:px-0 md:pb-0 md:flex-wrap md:overflow-visible items-center gap-1.5"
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
                  'inline-flex shrink-0 items-center px-3 min-h-[36px] md:min-h-[32px] rounded-full text-[length:var(--font-size-caption)] font-medium transition-colors whitespace-nowrap',
                  'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                  active
                    ? 'bg-blue-500 text-white shadow-[var(--shadow-card)]'
                    : 'bg-[var(--surface-soft)]/70 border border-transparent text-[var(--text-body)] hover:bg-[var(--surface-soft)] hover:border-[var(--border)] hover:text-[var(--blue700)]',
                ].join(' ')}
              >
                <span>{opt.label}</span>
                {hasAnyChipCount && (
                  <span
                    className={[
                      'ml-1.5 min-w-[1rem] text-center text-[length:var(--font-size-micro)] font-semibold tabular-nums',
                      // 활성 칩의 흰 글씨는 a11y-decisions.md 1번(solid-fill 버튼, 3.71:1)이
                      // 현행 유지하기로 한 자리다. 옆 라벨과 같은 흰색으로 둔다.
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

      {(!hideSearch || rightSlot) && (
        <div
          className={[
            'flex flex-wrap items-center gap-2',
            hasChips ? 'xl:shrink-0 xl:justify-end' : 'w-full justify-between',
          ].join(' ')}
        >
          {!hideSearch && (
            <AdminSearchInput
              label={searchLabel}
              placeholder={searchPlaceholder}
              value={searchValue}
              onChange={onSearchChange}
              className={hasChips ? 'w-full sm:w-[240px] lg:w-[260px]' : 'w-full md:w-[320px]'}
            />
          )}

          {rightSlot && (
            <div className="ml-auto xl:ml-0 flex max-w-full flex-wrap items-center gap-2">
              {rightSlot}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
