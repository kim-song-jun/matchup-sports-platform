'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { ACTION_MENU_DESKTOP_QUERY } from '@/components/v1-ui/action-menu';
import { SideSheet } from '@/components/v1-ui/side-sheet';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useAdminPageActionItems } from './admin-page-actions';

export interface AdminToolDisclosureProps {
  /** 폰 「설정」 패널 항목의 키 — 한 화면 안에서 유일해야 한다. */
  readonly itemKey: string;
  readonly title: string;
  /** 폰 패널 항목 아래 한 줄 설명. */
  readonly description: string;
  readonly groupLabel: string;
  /** 패널 안에서 작은 쪽이 먼저 놓인다. */
  readonly order: number;
  /** 폰 시트에서 바꾼 내용이 있으면 true — 닫기 전에 버릴지 묻는다. */
  readonly dirty?: boolean;
  /** 폰 시트에서 저장 중이면 true — 닫기를 막는다. */
  readonly pending?: boolean;
  /** 768px 이상 접이식 상자에 덧붙이는 클래스(바깥 여백). */
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * 엑셀처럼 넓은 도구 한 덩어리. 768px 이상은 화면에 접이식 상자로 펼쳐 두고,
 * 폰은 「설정」 패널 항목이 같은 내용을 옆 시트로 연다 — 두 폭이 같은 본문(`children`)을 쓴다.
 */
export function AdminToolDisclosure({ itemKey, title, description, groupLabel, order, dirty, pending, className, children }: AdminToolDisclosureProps) {
  const wide = useMediaQuery(ACTION_MENU_DESKTOP_QUERY);
  const [open, setOpen] = useState(false);
  // 폭이 넓어지면 열려 있던 시트는 사라진다 — 좁아져도 저절로 다시 열리지 않게 렌더 중에 닫아 둔다.
  if (wide && open) setOpen(false);
  useAdminPageActionItems(
    itemKey,
    wide ? [] : [{ key: itemKey, label: title, description, groupLabel, onSelect: () => setOpen(true) }],
    order,
  );

  if (wide) {
    return (
      <details className={['group rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-1', className].filter(Boolean).join(' ')}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden">
          <span>{title}</span>
          <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <div className="mt-2">{children}</div>
      </details>
    );
  }
  return (
    <SideSheet open={open} title={title} onClose={() => setOpen(false)} dirty={dirty} pending={pending}>
      {children}
    </SideSheet>
  );
}
