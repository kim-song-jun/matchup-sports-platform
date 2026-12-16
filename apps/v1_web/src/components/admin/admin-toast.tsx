'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, X, XCircle } from 'lucide-react';

// ── Types ─────────────────────────────────────────────────────────────────────

export type AdminToastVariant = 'success' | 'error';

export interface AdminToastItem {
  id: number;
  message: string;
  variant: AdminToastVariant;
  /** 퇴장 애니메이션이 재생되는 동안 true. 이 시간이 지나야 실제로 제거된다. */
  exiting?: boolean;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

const AUTO_DISMISS_MS = 3500;
// CSS 의 퇴장 애니메이션 길이와 같아야 한다. 짧으면 잘리고, 길면 빈 자리가 남는다.
const EXIT_MS = 150;

/**
 * useAdminToast — shared toast state for all admin pages.
 *
 * Returns `{ toasts, showToast, dismiss }`. Toasts auto-dismiss after 3500ms.
 */
export function useAdminToast() {
  const [toasts, setToasts] = useState<AdminToastItem[]>([]);
  const counterRef = useRef(0);
  const timerRefs = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    return () => {
      timerRefs.current.forEach(clearTimeout);
    };
  }, []);

  const dismiss = useCallback((id: number) => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      return;
    }
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    const removeTimer = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      timerRefs.current = timerRefs.current.filter((t) => t !== removeTimer);
    }, EXIT_MS);
    timerRefs.current.push(removeTimer);
  }, []);

  function showToast(message: string, variant: AdminToastVariant = 'success') {
    const id = ++counterRef.current;
    setToasts((prev) => [...prev, { id, message, variant }]);
    const timer = setTimeout(() => {
      timerRefs.current = timerRefs.current.filter((t) => t !== timer);
      dismiss(id);
    }, AUTO_DISMISS_MS);
    timerRefs.current.push(timer);
  }

  return { toasts, showToast, dismiss };
}

// ── Renderer ──────────────────────────────────────────────────────────────────

/**
 * AdminToasts — desktop bottom-right / mobile bottom-center toast stack.
 * Pass `toasts` (and optional `onDismiss`) from `useAdminToast()`.
 */
export function AdminToasts({ toasts, onDismiss }: { toasts: AdminToastItem[]; onDismiss?: (id: number) => void }) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="tm-native-toast-stack pointer-events-none fixed inset-x-4 bottom-6 z-[var(--z-layer)] flex flex-col items-center gap-2 md:inset-x-auto md:right-6 md:items-end"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={[
            'tm-native-toast-card pointer-events-auto flex items-center gap-2 rounded-2xl px-4 py-3 text-[length:var(--font-size-body-sm)] font-semibold shadow-lg',
            'min-w-[200px] max-w-[90vw] sm:max-w-[420px]',
            t.exiting
              ? 'motion-safe:animate-[fade-in_0.15s_ease-in_reverse_both]'
              : 'motion-safe:animate-[fade-in_0.15s_ease-out]',
            t.variant === 'error' ? 'bg-red-500 text-white' : 'bg-gray-900 text-white',
          ].join(' ')}
        >
          {t.variant === 'success' ? (
            <CheckCircle2 size={16} aria-hidden="true" className="shrink-0" />
          ) : (
            <XCircle size={16} aria-hidden="true" className="shrink-0" />
          )}
          <span className="flex-1">{t.message}</span>
          {onDismiss ? (
            <button
              type="button"
              aria-label="알림 닫기"
              onClick={() => onDismiss(t.id)}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-white/80 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
