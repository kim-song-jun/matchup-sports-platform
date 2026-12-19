'use client';

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { ACTION_MENU_DESKTOP_QUERY, ActionMenu } from '@/components/v1-ui/action-menu';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { useMediaQuery } from '@/hooks/use-media-query';

export interface AdminStatusChipMenuProps {
  /** 메뉴 제목 겸 접근 이름 — 데스크톱 팝오버의 `aria-label`. */
  readonly label: string;
  /** 칩 얼굴의 상태 알약. */
  readonly pill: ReactNode;
  /** 칩이 읽어 주는 상태 글자 — 알약의 글자와 같아야 한다. */
  readonly statusLabel: string;
  /** 공개 여부 글자. 말할 공개 여부가 없으면(취소·보류) `null`. */
  readonly visibilityLabel: string | null;
  /** 칩 메뉴 항목 — 화면의 「설정」 패널 항목 배열에서 가져온 것이다. 비어 있으면 누를 수 없는 글자로 남는다. */
  readonly items: readonly ActionSheetAction[];
  /** 메뉴 제목 아래, 항목 위의 읽기 전용 영역. */
  readonly header?: ReactNode;
}

/**
 * 상세 머리의 상태 칩. 768px 이상이고 열 항목이 있으면 누르면 메뉴가 열리는 칩이고,
 * 폰이거나 항목이 없으면 같은 얼굴을 누를 수 없는 글자로 보인다(폰은 「설정」 패널이 같은 일을 한다).
 */
export function AdminStatusChipMenu({ label, pill, statusLabel, visibilityLabel, items, header }: AdminStatusChipMenuProps) {
  const wide = useMediaQuery(ACTION_MENU_DESKTOP_QUERY);
  const face = (
    <>
      {pill}
      {visibilityLabel ? (
        <>
          <span aria-hidden="true" className="h-3 w-px bg-[var(--border-strong)]" />
          <span className="text-[var(--text-body)]">{visibilityLabel}</span>
        </>
      ) : null}
    </>
  );

  if (!wide || items.length === 0) {
    return (
      <span className="inline-flex h-[var(--admin-control-h,40px)] items-center gap-2 px-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]">
        {face}
      </span>
    );
  }

  return (
    <ActionMenu
      label={label}
      align="start"
      header={header}
      actions={items}
      trigger={({ onToggle, 'aria-expanded': expanded, 'aria-haspopup': haspopup }) => (
        <button
          type="button"
          aria-expanded={expanded}
          aria-haspopup={haspopup}
          aria-label={visibilityLabel ? `${statusLabel} · ${visibilityLabel}` : statusLabel}
          onClick={onToggle}
          className="tm-admin-hit relative inline-flex h-[var(--admin-control-h,40px)] shrink-0 items-center gap-2 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold whitespace-nowrap text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          {face}
          <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
        </button>
      )}
    />
  );
}
