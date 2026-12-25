'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export interface EventToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export type EventToastTone = 'default' | 'success' | 'info' | 'warning' | 'danger';

export interface EventToastItem {
  readonly id: number;
  readonly message: string;
  readonly description: string | null;
  readonly action: EventToastAction | null;
  readonly tone?: EventToastTone;
  /** 퇴장 애니메이션이 재생되는 동안 true. 이 시간이 지나야 실제로 제거된다. */
  readonly exiting?: boolean;
}

const AUTO_DISMISS_MS = 5000; // admin-toast.tsx보다 길게 — 액션 버튼을 누를 시간을 준다
// CSS 의 퇴장 애니메이션 길이와 같아야 한다. 짧으면 잘리고, 길면 빈 자리가 남는다.
const EXIT_MS = 150;

const TONE_CLASS: Record<EventToastTone, string> = {
  default: 'bg-[var(--static-ink)] text-[var(--static-white)]',
  success: 'bg-[var(--static-green)] text-[var(--static-white)]',
  info: 'bg-[var(--static-blue)] text-[var(--static-white)]',
  warning: 'bg-[var(--static-ink)] text-[var(--static-white)] ring-1 ring-[var(--orange500)]',
  danger: 'bg-[var(--static-red)] text-[var(--static-white)]',
};

/**
 * `components/admin/admin-toast.tsx`와 형제 컴포넌트지만, admin 전용이 아니고
 * 액션 버튼 슬롯이 있다(D-9: "골 기록했어요! 어시스트 추가" 토스트).
 */
export function useEventToast() {
  const [toasts, setToasts] = useState<EventToastItem[]>([]);
  const counterRef = useRef(0);
  const timerRefs = useRef<ReturnType<typeof setTimeout>[]>([]);
  const activeTimingRef = useRef<{
    id: number;
    timer: ReturnType<typeof setTimeout> | null;
    startedAt: number;
    remainingMs: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      timerRefs.current.forEach(clearTimeout);
      if (activeTimingRef.current?.timer) clearTimeout(activeTimingRef.current.timer);
    };
  }, []);

  // 2단계로 지운다: exiting 을 세워 퇴장 애니메이션을 재생하고, 끝난 뒤 배열에서
  // 뺀다. 바로 filter 하면 진입만 있고 사라질 땐 뚝 끊기는 비대칭이 된다.
  // 자동 닫힘·수동 닫힘 모두 이 한 곳을 지나므로 여기만 고치면 된다.
  const dismiss = useCallback((id: number) => {
    if (activeTimingRef.current?.id === id) {
      if (activeTimingRef.current.timer) clearTimeout(activeTimingRef.current.timer);
      activeTimingRef.current = null;
    }
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      // CSS 의 animation:none 만으로는 아래 setTimeout 이 사라지지 않아 빈 자리만 남는다.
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

  const scheduleDismiss = useCallback(
    (id: number, delayMs: number) => {
      const startedAt = Date.now();
      const timer = setTimeout(() => {
        if (activeTimingRef.current?.id === id) {
          activeTimingRef.current = null;
        }
        dismiss(id);
      }, delayMs);
      activeTimingRef.current = { id, timer, startedAt, remainingMs: delayMs };
    },
    [dismiss],
  );

  const pause = useCallback((id: number) => {
    const active = activeTimingRef.current;
    if (!active || active.id !== id || active.timer === null) return;
    clearTimeout(active.timer);
    const elapsed = Date.now() - active.startedAt;
    activeTimingRef.current = {
      id,
      timer: null,
      startedAt: active.startedAt,
      remainingMs: Math.max(300, active.remainingMs - elapsed),
    };
  }, []);

  const resume = useCallback(
    (id: number) => {
      const active = activeTimingRef.current;
      if (!active || active.id !== id || active.timer !== null) return;
      scheduleDismiss(id, active.remainingMs);
    },
    [scheduleDismiss],
  );

  const showToast = useCallback(
    (message: string, opts?: { action?: EventToastAction; description?: string; tone?: EventToastTone }) => {
      const id = ++counterRef.current;
      // 한 번에 하나만 띄운다 — 쌓으면 아래로 늘어나 그 아래 버튼을 덮고, 그 자리에서 되돌리기가 눌린다.
      // 앞 토스트의 타이머도 함께 거둬 새 토스트를 일찍 닫지 못하게 한다.
      timerRefs.current.forEach(clearTimeout);
      timerRefs.current = [];
      if (activeTimingRef.current?.timer) clearTimeout(activeTimingRef.current.timer);
      activeTimingRef.current = null;
      setToasts([{ id, message, description: opts?.description ?? null, action: opts?.action ?? null, tone: opts?.tone }]);
      scheduleDismiss(id, AUTO_DISMISS_MS);
    },
    [scheduleDismiss],
  );

  return { toasts, showToast, dismiss, pause, resume };
}

export type EventToastPlacement = 'fixed' | 'overlay';

/**
 * 데스크톱·태블릿(sm 이상)은 아래 중앙 고정 스택에 띄우고, 모바일(<sm)에서는 점수 카드
 * `overlay` 슬롯(`placement="overlay"`)으로 올려 하단 기록 격자(`파울`/`교체`)와 진행 바를
 * 절대 덮지 않는다.
 */
export function EventToasts({
  toasts,
  onDismiss,
  onPause,
  onResume,
  placement = 'fixed',
}: {
  toasts: readonly EventToastItem[];
  onDismiss?: (id: number) => void;
  onPause?: (id: number) => void;
  onResume?: (id: number) => void;
  placement?: EventToastPlacement;
}) {
  if (toasts.length === 0) return null;
  const containerClass =
    placement === 'overlay'
      ? 'pointer-events-none absolute inset-x-0 top-full z-[var(--z-layer)] mt-2 flex flex-col items-center gap-2'
      : 'pointer-events-none fixed inset-x-3 bottom-[calc(5.25rem+var(--v1-shell-safe-bottom,0px))] z-[var(--z-layer)] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:-translate-x-1/2 sm:items-center';
  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className={containerClass}
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          onMouseEnter={() => onPause?.(toast.id)}
          onMouseLeave={() => onResume?.(toast.id)}
          onFocus={() => onPause?.(toast.id)}
          onBlur={() => onResume?.(toast.id)}
          className={`tm-native-toast-card pointer-events-auto flex min-w-[200px] max-w-full items-center gap-3 rounded-[var(--radius-container)] px-4 py-3 text-[length:var(--font-size-body-sm)] font-semibold shadow-[var(--shadow-modal)] sm:max-w-[420px] ${
            TONE_CLASS[toast.tone ?? 'default']
          } ${
            toast.exiting
              ? 'motion-safe:animate-[fade-in_0.15s_ease-in_reverse_both]'
              : 'motion-safe:animate-[fade-in_0.15s_ease-out]'
          }`}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span>{toast.message}</span>
            {toast.description !== null ? (
              <span className="text-[length:var(--font-size-caption)] font-medium text-white/80">{toast.description}</span>
            ) : null}
          </span>
          {toast.action ? (
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                onDismiss?.(toast.id);
              }}
              className="min-h-[44px] min-w-[44px] shrink-0 rounded-lg bg-white/15 px-3 text-[var(--static-white)] transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <span className="text-[length:var(--font-size-body-sm)] font-bold">{toast.action.label}</span>
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              aria-label="알림 닫기"
              onClick={() => onDismiss(toast.id)}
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
