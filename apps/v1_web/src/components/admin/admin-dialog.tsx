'use client';

import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useModalA11y } from '../v1-ui/use-modal-a11y';
import { useScrollEdges } from '../v1-ui/use-scroll-edges';
import { useOverlayScopeClass, withOverlayScope } from '../v1-ui/overlay-scope';

export type AdminDialogSize = 'sm' | 'md' | 'lg' | 'xl';

export interface AdminDialogProps {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  size?: AdminDialogSize;
  /** 제출 중일 때 닫기·바깥 클릭·ESC 잠금. */
  pending?: boolean;
  /** false 면 바깥 클릭·ESC 로 닫히지 않는다(변경 내용이 있을 때 사용). 헤더 X 버튼은 계속 동작한다. */
  dismissible?: boolean;
  /** 전체화면 모달 위에 떠야 하는 2차 모달용. */
  topmost?: boolean;
  closeLabel?: string;
  headerActions?: ReactNode;
  footer?: ReactNode;
  /** 바깥 클릭·ESC·헤더 닫기 시 호출 — dirty 확인 게이트에 사용한다. 미지정 시 onClose 호출. */
  onRequestClose?: () => void;
  onClose: () => void;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

const SIZE_CLASSES: Record<AdminDialogSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

/** 어드민 공용 모달 셸 — Portal · focus trap · ESC · 순백 표면 · 44px 닫기 버튼을 통일한다. */
export function AdminDialog({
  open,
  title,
  subtitle,
  size = 'md',
  pending = false,
  dismissible = true,
  topmost = false,
  closeLabel = '창 닫기',
  headerActions,
  footer,
  onRequestClose,
  onClose,
  className,
  bodyClassName,
  children,
}: AdminDialogProps) {
  const titleId = useId();
  const subtitleId = useId();
  const { ref: bodyRef, scrolled } = useScrollEdges<HTMLDivElement>();
  const scopeClass = useOverlayScopeClass();

  const requestClose = () => {
    if (pending) return;
    (onRequestClose ?? onClose)();
  };

  const handleOverlayDismiss = () => {
    if (pending || !dismissible) return;
    (onRequestClose ?? onClose)();
  };

  const { dialogRef, mounted, closing } = useModalA11y({
    open,
    onClose: handleOverlayDismiss,
    pending,
  });

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`${withOverlayScope('tm-modal-scrim fixed inset-0 flex items-center justify-center p-4 bg-[var(--scrim-dark-32)] backdrop-blur-[2px]', scopeClass)}${closing ? ' is-closing' : ''}`}
      style={{ zIndex: topmost ? 'var(--z-top)' : 'var(--z-modal)' }}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleOverlayDismiss();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        className={[
          'tm-modal-panel flex w-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-modal)] max-h-[calc(var(--teameet-visual-viewport-height,100dvh)-2rem)]',
          SIZE_CLASSES[size],
          closing ? 'is-closing' : '',
          className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-start justify-between gap-3 border-b px-5 py-4"
          style={{ borderBottomColor: scrolled ? 'var(--border)' : 'transparent' }}
        >
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]"
            >
              {title}
            </h2>
            {subtitle ? (
              <div
                id={subtitleId}
                className="mt-1 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]"
              >
                {subtitle}
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerActions}
            <button
              type="button"
              onClick={requestClose}
              disabled={pending}
              aria-label={closeLabel}
              className="flex h-[44px] w-[44px] items-center justify-center rounded-xl text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          ref={bodyRef}
          className={[
            'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4',
            bodyClassName ?? '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {children}
        </div>

        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--card-surface)] px-5 py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
