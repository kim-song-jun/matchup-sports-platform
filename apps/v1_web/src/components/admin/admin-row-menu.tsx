'use client';

import { Ellipsis } from 'lucide-react';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';

interface AdminRowMenuProps {
  /** 행·카드 대상 이름 (접근 이름 `${label} 더보기` 와 시트 제목에 쓰인다). */
  label: string;
  subtitle?: string;
  actions: readonly ActionSheetAction[];
}

/**
 * 어드민 목록·카드 행의 표준 「⋯」 더보기 메뉴.
 * 항목이 비어 있으면 아무것도 그리지 않는다 — 행마다 불필요한 빈 메뉴를 남기지 않기 위함.
 */
export function AdminRowMenu({ label, subtitle, actions }: AdminRowMenuProps) {
  if (actions.length === 0) return null;
  return (
    <ActionMenu
      label={`${label} 작업`}
      subtitle={subtitle}
      align="end"
      actions={actions}
      trigger={({ onToggle, 'aria-expanded': expanded, 'aria-haspopup': haspopup }) => (
        <button
          type="button"
          aria-label={`${label} 더보기`}
          aria-expanded={expanded}
          aria-haspopup={haspopup}
          onClick={onToggle}
          className="tm-tap-44 inline-flex h-10 w-10 md:h-8 md:w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <Ellipsis size={18} aria-hidden="true" />
        </button>
      )}
    />
  );
}
