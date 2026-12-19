'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useOverlayHistory } from '@/components/v1-ui/use-overlay-history';
import { useOverlayScopeClass, withOverlayScope } from '@/components/v1-ui/overlay-scope';
import { useTopmostEscape } from '@/components/v1-ui/use-topmost-escape';
import { lockBodyScroll } from '@/lib/body-scroll-lock';

export type ReasonModalTone = 'default' | 'danger';

export type ReasonModalProps = {
  open: boolean;
  title: string;
  message: string;
  reasonLabel?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ReasonModalTone;
  submitting?: boolean;
  errorMessage?: string | null;
  confirmationText?: string;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
};

/**
 * ReasonModal -- reject/request_supplement/void all require an explicit
 * confirmation step that captures a non-empty reason (officialize's own
 * confirm is a lightweight yes/no via the shared `useConfirm()` from
 * `components/v1-ui/confirm-modal.tsx`, since officialize never takes a
 * `reason` field). Mirrors `ConfirmModal`'s a11y pattern
 * (`components/v1-ui/confirm-modal.tsx`: role="dialog", ESC-to-cancel, focus
 * trap, body scroll lock, focus restore) but with a free-text reason field
 * instead of a fixed confirmation phrase -- every affected backend mutation
 * (`ReviewDecisionGameResultRevisionDto`, `VoidGameResultRevisionDto`)
 * requires `reason` as a non-empty string.
 */
export function ReasonModal({
  open,
  title,
  message,
  reasonLabel = '사유',
  confirmLabel = '확인',
  cancelLabel = '취소',
  tone = 'default',
  submitting = false,
  errorMessage,
  confirmationText,
  onConfirm,
  onCancel,
}: ReasonModalProps) {
  const idPrefix = useId();
  const scopeClass = useOverlayScopeClass();
  const titleId = `${idPrefix}-reason-title`;
  const messageId = `${idPrefix}-reason-message`;
  const reasonId = `${idPrefix}-reason-input`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const reasonInputRef = useRef<HTMLTextAreaElement>(null);
  const previousFocusRef = useRef<Element | null>(null);
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const discardConfirmOpenRef = useRef(false);
  const { confirm, ConfirmModal: DiscardConfirmModal } = useConfirm();
  const trimmedReason = reason.trim();
  const isDirty = trimmedReason.length > 0 || confirmation.trim().length > 0;
  const canSubmit = trimmedReason.length > 0 && !submitting && (!confirmationText || confirmation === confirmationText);

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement;
      setReason('');
      setConfirmation('');
      reasonInputRef.current?.focus();
      return;
    }
    const el = previousFocusRef.current;
    if (el && typeof (el as HTMLElement).focus === 'function') (el as HTMLElement).focus();
    previousFocusRef.current = null;
  }, [open]);

  const cancelDirect = useCallback(() => {
    if (!submitting) onCancel();
  }, [onCancel, submitting]);

  const requestDismiss = useCallback(async () => {
    if (submitting) return;
    if (!isDirty) {
      onCancel();
      return;
    }
    if (discardConfirmOpenRef.current) return;
    discardConfirmOpenRef.current = true;
    setDiscardConfirmOpen(true);
    try {
      const ok = await confirm({
        title: '입력을 그만둘까요?',
        message: '작성 중인 내용이 저장되지 않고 사라져요.',
        confirmLabel: '그만두기',
        cancelLabel: '계속 작성',
        tone: 'danger',
      });
      if (ok) onCancel();
    } finally {
      discardConfirmOpenRef.current = false;
      setDiscardConfirmOpen(false);
    }
  }, [confirm, isDirty, onCancel, submitting]);

  useOverlayHistory({ open, onClose: () => void requestDismiss(), locked: submitting });
  useTopmostEscape({ open, onEscape: () => void requestDismiss(), disabled: submitting });

  useEffect(() => {
    if (!open || discardConfirmOpen) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const FOCUSABLE =
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (document.activeElement === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => document.removeEventListener('keydown', trap);
  }, [open, discardConfirmOpen]);

  useEffect(() => {
    if (!open) return;
    return lockBodyScroll();
  }, [open]);

  if (!open) return null;

  const isDanger = tone === 'danger';

  return (
    <>
      {createPortal(
        <div
          className={withOverlayScope('tm-modal-scrim fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim-dark-32)] p-4 sm:items-center', scopeClass)}
          style={{ paddingBottom: 'calc(16px + var(--v1-shell-safe-bottom, 0px))' }}
          onClick={(event) => {
            if (event.target === event.currentTarget) void requestDismiss();
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={messageId}
            className="tm-modal-panel max-h-[calc(100dvh-2rem)] w-full max-w-[420px] overflow-y-auto rounded-2xl bg-[var(--card-surface)] shadow-[var(--shadow-modal)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="px-6 pb-5 pt-7">
              <p id={titleId} className="tm-text-body-lg mb-3 font-bold text-[var(--text-strong)]">
                {title}
              </p>
              <p id={messageId} className="tm-text-label leading-relaxed text-[var(--text-muted)]">
                {message}
              </p>
              <div className="mt-5">
                <label htmlFor={reasonId} className="tm-text-label mb-2 block font-semibold text-[var(--text-strong)]">
                  {reasonLabel}
                </label>
                <textarea
                  ref={reasonInputRef}
                  id={reasonId}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  className="tm-input min-h-[72px] w-full resize-y"
                  placeholder="사유를 입력해 주세요"
                />
              </div>
              {errorMessage ? (
                <p role="alert" className="tm-text-caption mt-3 text-[var(--red700)]">
                  {errorMessage}
                </p>
              ) : null}
              {confirmationText ? (
                <div className="mt-4 flex flex-col gap-2">
                  <label htmlFor={`${idPrefix}-confirmation`} className="tm-text-label">확인 문구: {confirmationText}</label>
                  <input id={`${idPrefix}-confirmation`} className="tm-input" value={confirmation} autoComplete="off" disabled={submitting}
                    onChange={event => setConfirmation(event.target.value)} placeholder={confirmationText} />
                </div>
              ) : null}
            </div>
            <div className="flex gap-2 px-6 pb-6">
              <button
                type="button"
                className="tm-btn tm-btn-md tm-btn-neutral min-h-[44px] flex-1"
                onClick={cancelDirect}
                disabled={submitting}
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                className={`tm-btn tm-btn-md min-h-[44px] flex-1 ${isDanger ? 'tm-btn-danger' : 'tm-btn-primary'}`}
                disabled={!canSubmit}
                aria-busy={submitting ? 'true' : undefined}
                onClick={() => {
                  if (canSubmit) onConfirm(trimmedReason);
                }}
              >
                {submitting ? '처리 중…' : confirmLabel}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {DiscardConfirmModal}
    </>
  );
}
