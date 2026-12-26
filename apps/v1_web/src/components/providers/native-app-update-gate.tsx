'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BrandMark } from '@/components/v1-ui/brand-logo';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '@/lib/app-store-links';
import { reportClientError } from '@/lib/client-error-reporter';
import { canCheckNativeAppUpdate, NATIVE_UPDATE_READY_EVENT, requestNativeAppUpdate, type NativeAppUpdateResult } from '@/lib/native-app-update';

const RECHECK_INTERVAL_MS = 3 * 60_000;
const FOCUS_THROTTLE_MS = 1_000;

let updateGateOpen = false;
const updateGateListeners = new Set<() => void>();
function setUpdateGateOpen(open: boolean) {
  if (updateGateOpen === open) return;
  updateGateOpen = open;
  updateGateListeners.forEach((listener) => listener());
}

let firstCheckDone = false;
function setFirstCheckDone(done: boolean) {
  if (firstCheckDone === done) return;
  firstCheckDone = done;
  updateGateListeners.forEach((listener) => listener());
}

function subscribeToUpdateGate(listener: () => void) {
  updateGateListeners.add(listener);
  return () => { updateGateListeners.delete(listener); };
}

/** True while the mandatory update dialog is up. Other overlays wait for it instead of stacking under it. */
export function useNativeAppUpdateGateOpen() {
  return useSyncExternalStore(subscribeToUpdateGate, () => updateGateOpen, () => false);
}

/**
 * False while this shell's first update check is still unanswered. An overlay that must never end up under the
 * update dialog waits for it; a shell that cannot check has nothing to wait for.
 */
export function useNativeAppUpdateGateSettled() {
  return useSyncExternalStore(subscribeToUpdateGate, () => firstCheckDone || !canCheckNativeAppUpdate(), () => false);
}

/** Store-confirmed native binary updates; separate from the web asset release watcher. */
export function NativeAppUpdateGate() {
  const [required, setRequired] = useState<NativeAppUpdateResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [answered, setAnswered] = useState(false);
  const checkRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let disposed = false;
    let pending: AbortController | null = null;
    let lastCheck = -Infinity;
    const reportedReasons = new Set<string>();
    const check = async (force = false) => {
      if (disposed || pending || document.visibilityState === 'hidden' || !canCheckNativeAppUpdate()) return;
      if (!force && Date.now() - lastCheck < FOCUS_THROTTLE_MS) return;
      lastCheck = Date.now();
      const controller = new AbortController();
      pending = controller;
      setChecking(true);
      try {
        const result = await requestNativeAppUpdate(controller.signal);
        if (disposed) return;
        if (result.channel === 'alpha') {
          setAnswered(true);
          return;
        }
        if (result.status === 'unavailable') throw new Error(result.error || 'native-update-unavailable');
        setFailed(false);
        setRequired(result.status === 'update-required' ? result : null);
        setAnswered(true);
      } catch (error) {
        if (disposed || controller.signal.aborted) return;
        // A failed lookup cannot revoke a previously confirmed mandatory update.
        setFailed(true);
        setAnswered(true);
        const reason = error instanceof Error ? error.message : 'unknown';
        // Unsupported stores/sideloads can remain unavailable indefinitely. Keep retrying,
        // but report each reason once per page lifetime instead of logging every focus.
        if (!reportedReasons.has(reason)) {
          reportedReasons.add(reason);
          reportClientError({ message: '앱 업데이트 확인 실패', level: 'warn', context: {
            flow: 'native-app-update', reason,
          } });
        }
      } finally {
        if (pending === controller) {
          pending = null;
          if (!disposed) setChecking(false);
        }
      }
    };
    const onForeground = () => { void check(); };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        pending?.abort();
        pending = null;
      }
      else void check(true);
    };
    const onReady = () => { void check(true); };
    checkRef.current = () => { void check(true); };
    void check();
    const interval = window.setInterval(onForeground, RECHECK_INTERVAL_MS);
    window.addEventListener('focus', onForeground);
    window.addEventListener('pageshow', onForeground);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(NATIVE_UPDATE_READY_EVENT, onReady);
    return () => {
      disposed = true;
      pending?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', onForeground);
      window.removeEventListener('pageshow', onForeground);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(NATIVE_UPDATE_READY_EVENT, onReady);
    };
  }, []);

  useEffect(() => {
    // Open before done: a waiter must never see "checked" without the dialog that the check asked for.
    setUpdateGateOpen(required !== null);
    if (answered) setFirstCheckDone(true);
  }, [required, answered]);
  useEffect(() => () => {
    setUpdateGateOpen(false);
    setFirstCheckDone(false);
  }, []);

  if (!required) return null;
  return <RequiredUpdateDialog result={required} checking={checking} failed={failed} onCheck={() => checkRef.current()} />;
}

function RequiredUpdateDialog({ result, checking, failed, onCheck }: {
  result: NativeAppUpdateResult; checking: boolean; failed: boolean; onCheck: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const { dialogRef } = useModalA11y<HTMLAnchorElement, HTMLDialogElement>({
    open: true, onClose: onCheck, pending: true, closeOnBack: false, initialFocus: 'dialog',
  });
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const onCancel = (event: Event) => event.preventDefault();
    // `closedby` blocks non-cancelable CloseWatcher requests in supporting browsers;
    // the key guard preserves the same behavior in older Android/iOS WebViews.
    dialog?.setAttribute('closedby', 'none');
    dialog?.addEventListener('cancel', onCancel);
    // Native dialog top-layer keeps all other modals and background controls inert.
    dialog?.showModal();
    return () => {
      dialog?.removeEventListener('cancel', onCancel);
      dialog?.close();
    };
  }, [dialogRef]);
  const store = result.platform === 'android' ? 'Google Play' : 'App Store';
  return createPortal(
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      tabIndex={-1}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape') event.preventDefault();
      }}
      className="tm-native-update-dialog"
    >
      <div className="tm-native-update-content">
        <BrandMark size={56} />
        <h2 id={titleId} className="tm-text-heading">팀밋 업데이트가 필요해요</h2>
        <p id={descriptionId} className="tm-text-body" style={{ color: 'var(--text-muted)' }}>
          새 버전으로 업데이트한 후 계속 이용할 수 있어요.<br />{store}에서 업데이트해 주세요.
        </p>
        <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
          현재 버전 {result.version}{result.availableVersion ? ` · 새 버전 ${result.availableVersion}` : ''}
        </p>
        <a className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block"
          href={result.platform === 'android' ? ANDROID_PLAY_STORE_URL : IOS_APP_STORE_URL}>
          {store}에서 업데이트
        </a>
        <button type="button" className="tm-btn tm-btn-lg tm-btn-ghost tm-btn-block" onClick={onCheck} disabled={checking}>
          {checking ? '버전 확인 중…' : '업데이트 다시 확인'}
        </button>
        {failed && <p role="alert" className="tm-text-caption" style={{ color: 'var(--red700)' }}>
          버전을 확인하지 못했어요. 인터넷 연결 후 다시 확인해 주세요.
        </p>}
      </div>
    </dialog>, document.body,
  );
}
