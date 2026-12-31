'use client';

import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useModalA11y } from '../v1-ui/use-modal-a11y';
import { useScrollEdges } from '../v1-ui/use-scroll-edges';
import { useOverlayScopeClass, withOverlayScope } from '../v1-ui/overlay-scope';

export type AdminSlideDrawerSize = 'sm' | 'md' | 'lg';

export interface AdminSlideDrawerProps {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  /** 우측 드로어 폭: sm(420px) · md(480px, 기본) · lg(560px) */
  size?: AdminSlideDrawerSize;
  /** 제출 중일 때 닫기·바깥 클릭·ESC 잠금. */
  pending?: boolean;
  /** false 면 바깥 클릭·ESC 로 닫히지 않는다(변경 내용이 있을 때 사용). 헤더 X 버튼은 계속 동작한다. */
  dismissible?: boolean;
  /** 전체화면 모달 위에 떠야 하는 2차 오버레이용. */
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

const SIZE_CLASSES: Record<AdminSlideDrawerSize, string> = {
  sm: 'sm:max-w-[420px]',
  md: 'sm:max-w-[480px]',
  lg: 'sm:max-w-[560px]',
};

/**
 * 어드민 공용 우측 슬라이드 드로어 — 목록 컨텍스트를 유지한 채 상세 확인·단건 처리를 수행한다.
 * Portal · `.tm-admin-scope` 상속 · focus trap · ESC · 스크롤 경계 헤더를 `AdminDialog`와 통일한다.
 */
export function AdminSlideDrawer({
  open,
  title,
  subtitle,
  size = 'md',
  pending = false,
  dismissible = true,
  topmost = false,
  closeLabel = '드로어 닫기',
  headerActions,
  footer,
  onRequestClose,
  onClose,
  className,
  bodyClassName,
  children,
}: AdminSlideDrawerProps) {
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
      className={`${withOverlayScope('tm-modal-scrim fixed inset-0 flex justify-end bg-[var(--scrim-dark-32)] backdrop-blur-[2px]', scopeClass)}${closing ? ' is-closing' : ''}`}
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
          'flex h-full w-full flex-col overflow-hidden border-l border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-drawer)]',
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
          style={{ borderBottomColor: scrolled ? 'var(--border)' : 'var(--list-row-border)' }}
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
                className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]"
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
              className="relative tm-admin-hit flex h-[var(--admin-control-h,44px)] w-[var(--admin-control-h,44px)] items-center justify-center rounded-xl text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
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
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--card-surface)] px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
