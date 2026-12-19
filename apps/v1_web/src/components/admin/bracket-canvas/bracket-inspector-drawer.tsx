'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { useOverlayScopeClass, withOverlayScope } from '@/components/v1-ui/overlay-scope';

export interface BracketInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  pending?: boolean;
  children: ReactNode;
}

/**
 * 대진·일정 편집 보조 패널용 반응형 드로어 — 태블릿·노트북(768px 이상)에서는 화면 오른쪽에
 * 도킹해 대진 그림을 가리지 않고, 모바일(768px 미만)에서는 아래에서 올라오는 시트로 연다.
 * 소비처가 자체 제목·닫기 버튼을 그리므로 중복 헤더를 만들지 않는다.
 */
export function BracketInspectorDrawer({
  open,
  onClose,
  ariaLabel,
  pending = false,
  children,
}: BracketInspectorDrawerProps) {
  const scopeClass = useOverlayScopeClass();
  const { dialogRef, onBackdropClick } = useModalA11y<HTMLElement, HTMLDivElement>({
    open,
    onClose,
    pending,
    exitMs: 0,
  });

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={withOverlayScope('tm-modal-scrim fixed inset-0 z-[var(--z-modal)] flex items-end justify-center bg-[var(--scrim-dark-32)] md:items-stretch md:justify-end', scopeClass)}
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        className="flex max-h-[90dvh] w-full flex-col overflow-y-auto overscroll-contain rounded-t-2xl bg-[var(--card-surface)] px-4 pt-4 pb-[calc(1rem+var(--v1-shell-safe-bottom,0px))] shadow-xl md:h-full md:max-h-dvh md:w-[440px] md:max-w-[92vw] md:rounded-none md:rounded-l-2xl md:p-5"
      >
        <div className="tm-filter-sheet-handle mb-2 md:hidden" aria-hidden="true" />
        {children}
      </div>
    </div>,
    document.body,
  );
}
