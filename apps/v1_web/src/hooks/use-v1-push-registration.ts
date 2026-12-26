import { useCallback, useEffect, useState } from 'react';
import { v1Delete, v1Get, v1Post } from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-message';
import { reportClientError } from '@/lib/client-error-reporter';
import { trackEvent } from '@/lib/analytics';
import { isNativePushAvailable, requestNativePush, type NativePushRevokeReason } from '@/lib/native-push';
import { rememberPushAccepted, rememberPushOn, rememberPushRefused, rememberPushTurnedOff } from '@/lib/push-prompt-memory';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

export interface UnsubscribeOptions {
  /** `'sign-out'` from the logout button — the app shell keeps the reader's opt-in. */
  reason?: NativePushRevokeReason;
  /** The caller cannot use authenticated server cleanup and only needs local device revocation. */
  skipServerUnsubscribe?: boolean;
}

export interface V1PushRegistration {
  subscribe: () => Promise<boolean>;
  unsubscribe: (options?: UnsubscribeOptions) => Promise<boolean>;
  permission: NotificationPermission | 'unsupported';
  isSubscribed: boolean;
  /**
   * `isSubscribed` starts out false and only becomes true when the device's real state arrives, so a screen
   * that says "push is off on this device" must wait for this. It stays false where push is unsupported, and
   * when the lookup failed (nothing is known then).
   */
  isSubscriptionKnown: boolean;
  /**
   * 구독/해지가 진행 중인지. 권한 팝업 → 서비스워커 활성화 → 푸시 서비스 등록 →
   * 서버 저장까지 수 초가 걸리는데, 그동안 토글이 꿈쩍도 하지 않으면 사용자는
   * 눌리지 않은 줄 알고 다시 누르거나 떠난다. 화면이 "처리 중"을 표시할 수 있게
   * 노출한다.
   */
  isPending: boolean;
}

export interface UseV1PushRegistrationOptions {
  /**
   * false 면 이 훅은 푸시를 쓸 수 없는 환경처럼 동작한다: 앱 셸 상태 조회·focus 리스너·구독 확인을
   * 걸지 않고 subscribe/unsubscribe 는 아무것도 하지 않는다. 푸시 등록이 있을 수 없는 계정의 화면용.
   */
  enabled?: boolean;
}

export function useV1PushRegistration({ enabled = true }: UseV1PushRegistrationOptions = {}): V1PushRegistration {
  // null until the device has been asked once (browser subscription lookup or the app shell's push state).
  const [subscription, setSubscription] = useState<boolean | null>(null);
  const isSubscribed = subscription === true;
  const [isPending, setIsPending] = useState(false);
  const nativeSupported = enabled && isNativePushAvailable();
  const browserSupported = enabled && typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
  // 권한은 state로 들고 requestPermission 결과로 갱신한다. 렌더 중 Notification.permission을
  // 직접 읽으면 사용자가 권한 팝업에서 '차단'을 눌러도 리렌더가 없어 UI가 계속 '허용 가능'으로
  // 남는다(구독 실패 → 상태 변화 없음 → 리렌더 없음).
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported');

  const refreshNativeState = useCallback(() => {
    if (!nativeSupported) return;
    void requestNativePush('get-push-state')
      .then((result) => {
        setPermission(result.permission);
        setSubscription(result.subscribed);
        if (result.subscribed) rememberPushAccepted();
      })
      .catch((err) => {
        reportClientError({
          message: extractErrorMessage(err, '앱 알림 상태를 확인하지 못했어요.'),
          level: 'warn',
          context: { flow: 'native-push-state-check' },
        });
      });
  }, [nativeSupported]);

  useEffect(() => {
    if (nativeSupported) {
      refreshNativeState();
      return;
    }
    setPermission(browserSupported ? Notification.permission : 'unsupported');
  }, [browserSupported, nativeSupported, refreshNativeState]);

  useEffect(() => {
    if (!nativeSupported) return;
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshNativeState();
    };
    window.addEventListener('focus', refreshNativeState);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshNativeState);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [nativeSupported, refreshNativeState]);

  useEffect(() => {
    if (!browserSupported || nativeSupported) return;
    // `ready` 가 아니라 `getRegistration()` 이어야 한다 — 아래 unsubscribe 의 주석 참고.
    // 이 자리에서는 매달린 프로미스라 화면이 멈추진 않지만, 등록이 없는 브라우저에서
    // 상태 확인이 조용히 영원히 보류되는 것은 같다.
    navigator.serviceWorker
      .getRegistration()
      .then((registration) => registration?.pushManager.getSubscription() ?? null)
      .then((existing) => setSubscription(existing !== null))
      .catch((err) => {
        reportClientError({
          message: extractErrorMessage(err, '푸시 구독 상태를 확인하지 못했어요.'),
          level: 'warn',
          context: { flow: 'push-subscription-check' },
        });
      });
  }, [browserSupported, nativeSupported]);

  const subscribe = useCallback(async (): Promise<boolean> => {
    if (nativeSupported) {
      setIsPending(true);
      try {
        const result = await requestNativePush('request-notification-permission');
        setPermission(result.permission);
        setSubscription(result.subscribed);
        if (result.subscribed) {
          rememberPushOn();
          trackEvent('push_subscribe_complete', { channel: 'native_fcm' });
        } else if (result.permission === 'denied') {
          rememberPushRefused();
        }
        return result.subscribed;
      } catch (err) {
        reportClientError({
          message: extractErrorMessage(err, '앱 알림 등록에 실패했어요.'),
          level: 'warn',
          context: { flow: 'native-push-subscribe' },
        });
        return false;
      } finally {
        setIsPending(false);
      }
    }
    if (!browserSupported || Notification.permission === 'denied') return false;

    setIsPending(true);
    try {
      const permissionResult = await Notification.requestPermission();
      setPermission(permissionResult);
      if (permissionResult !== 'granted') return false;

      const { publicKey } = await v1Get<{ publicKey: string | null }>('/notifications/vapid-public-key');
      if (!publicKey) return false;

      // register() only resolves once the registration exists — on a brand-new
      // registration the worker is still installing, and pushManager.subscribe()
      // throws "no active Service Worker" if called before it activates. Wait for
      // navigator.serviceWorker.ready (resolves once *this page* has an active
      // controller). 여기서는 바로 위에서 register() 를 부른 뒤라 등록이 반드시
      // 존재하므로 ready 가 안전하다 — 등록이 없을 수 있는 unsubscribe() 쪽은
      // getRegistration() 을 쓴다(그 주석 참고).
      await navigator.serviceWorker.register('/sw-push.js');
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const json = subscription.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };

      await v1Post('/notifications/push-subscribe', { endpoint: json.endpoint, keys: json.keys });
      trackEvent('push_subscribe_complete', {});
      setSubscription(true);
      return true;
    } catch (err) {
      reportClientError({
        message: extractErrorMessage(err, '푸시 알림 구독에 실패했어요.'),
        level: 'warn',
        context: { flow: 'push-subscribe' },
      });
      return false;
    } finally {
      setIsPending(false);
    }
  }, [browserSupported, nativeSupported]);

  const unsubscribe = useCallback(async (options: UnsubscribeOptions = {}): Promise<boolean> => {
    if (nativeSupported) {
      if (options.reason !== 'sign-out') rememberPushTurnedOff();
      setIsPending(true);
      try {
        const result = await requestNativePush('revoke-push-device', { reason: options.reason });
        setPermission(result.permission);
        setSubscription(result.subscribed);
        if (result.subscribed || result.errorCode === 'revocation-failed') {
          throw new Error('Native push device revocation was not confirmed by the server.');
        }
        return true;
      } catch (err) {
        reportClientError({
          message: extractErrorMessage(err, '앱 알림 해제에 실패했어요.'),
          level: 'warn',
          context: { flow: 'native-push-unsubscribe' },
        });
        return false;
      } finally {
        setIsPending(false);
      }
    }
    if (!browserSupported) return false;

    setIsPending(true);
    try {
      // `navigator.serviceWorker.ready` 를 쓰면 안 된다: 이 앱은 서비스워커를
      // subscribe() 안에서만 등록하므로(이 파일의 register 호출이 유일하다), 푸시를
      // 켠 적 없는 브라우저에는 등록 자체가 없다. 그때 `ready` 는 reject 하는 게
      // 아니라 **영원히 미결**로 남는다 — 호출부의 .catch 로도 못 잡는다. 로그아웃이
      // 이 프로미스를 기다린 뒤 리다이렉트하므로(use-sign-out-and-leave.ts), 푸시를 안 쓴
      // 대다수 사용자의 로그아웃이 그대로 멈춰 선다.
      // `getRegistration()` 은 등록이 없으면 undefined 로 **항상 결정**된다.
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = registration ? await registration.pushManager.getSubscription() : null;
      if (!subscription) {
        setSubscription(false);
        return true;
      }

      if (!options.skipServerUnsubscribe) {
        try {
          await v1Delete('/notifications/push-unsubscribe', { endpoint: subscription.endpoint });
        } catch (err) {
          // 서버 요청은 best-effort — 실패해도 브라우저 쪽 구독 해지는 항상 진행한다.
          reportClientError({
            message: extractErrorMessage(err, '푸시 구독 해지 요청이 서버에 전달되지 않았어요.'),
            level: 'warn',
            context: { flow: 'push-unsubscribe-server' },
          });
        }
      }

      await subscription.unsubscribe();
      setSubscription(false);
      return true;
    } catch (err) {
      reportClientError({
        message: extractErrorMessage(err, '푸시 알림 구독 해지에 실패했어요.'),
        level: 'warn',
        context: { flow: 'push-unsubscribe' },
      });
      return false;
    } finally {
      setIsPending(false);
    }
  }, [browserSupported, nativeSupported]);

  return { subscribe, unsubscribe, permission, isSubscribed, isSubscriptionKnown: subscription !== null, isPending };
}
