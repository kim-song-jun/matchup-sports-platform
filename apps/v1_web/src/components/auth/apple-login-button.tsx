'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { isNativeAppleSignInAvailable, requestNativeAppleSignIn } from '@/lib/native-apple';
import { extractErrorMessage } from '@/lib/error-message';
import { isUnlinkedLoginError, unlinkedLoginMessage } from '@/lib/login-method';
import { trackEvent } from '@/lib/analytics';
import { V1ApiError, v1Post } from '@/lib/api-client';
import { clearV1IdentityCache } from '@/lib/query-keys';
import { clearSavedRedirectPath, getSavedRedirectPath, saveRedirectPath, saveStoredV1Session } from '@/lib/session-storage';
import { isSocialOnboardingRoute } from './auth.view-model';
import { routeSocialLoginRecovery } from './login-recovery-route';
import type { V1AuthSessionResponse } from '@/types/api';

/**
 * Apple 로그인 버튼 — iOS 앱에서만 나타난다.
 *
 * Apple 의 웹 리다이렉트 흐름은 임베디드 웹뷰 안에서 막히므로, 셸이 네이티브 시트를 띄우고
 * identity token 을 돌려주는 경로만 쓴다. 브라우저에는 이 버튼을 아예 그리지 않는다 —
 * 눌리지 않는 버튼을 "준비 중" 으로 두는 것보다 없는 편이 정직하다.
 *
 * 순서가 중요하다: nonce 를 **서버에서** 먼저 받아야 한다. 앱이 만든 nonce 는 앱이 다시
 * 고를 수 있어서, 가로챈 토큰을 그 nonce 로 재생하는 것을 막지 못한다.
 */
export function AppleLoginButton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 브리지 존재 여부는 브라우저에서만 알 수 있다. 서버 렌더 결과에는 버튼이 없고,
  // 앱에서 하이드레이션된 뒤에 나타난다.
  useEffect(() => setAvailable(isNativeAppleSignInAvailable()), []);

  if (!available) return null;

  const signIn = async () => {
    setBusy(true);
    setError(null);
    trackEvent('login_start', { method: 'apple' });
    try {
      saveRedirectPath(new URLSearchParams(window.location.search).get('redirect'));
      const { nonce } = await v1Post<{ nonce: string }>('/auth/apple/nonce');
      const result = await requestNativeAppleSignIn(nonce);
      if (!result.ok || !result.identityToken) {
        // 취소만 무음이다. 셸은 시트를 닫았을 때만 error 없이 ok:false 로 답하고,
        // 진짜 실패에는 이유를 실어 보낸다 — 그 둘을 같이 삼키면 App ID 에 capability 가
        // 없어 시트가 오류 1000 으로 죽는 상황이 "눌러도 아무 일도 없는 버튼" 이 된다.
        if (result.ok || result.error) {
          trackEvent('login_failed', { method: 'apple', reason: result.error || 'missing_token' });
          setError('Apple 로그인에 실패했어요. 잠시 후 다시 시도해 주세요.');
        } else {
          trackEvent('login_cancelled', { method: 'apple', reason: 'user_cancelled' });
        }
        return;
      }

      const session = await v1Post<V1AuthSessionResponse>('/auth/apple', {
        identityToken: result.identityToken,
        nonce,
        ...(result.authorizationCode ? { authorizationCode: result.authorizationCode } : {}),
        ...(result.fullName ? { fullName: result.fullName } : {}),
      });
      // 세션 힌트가 있어야 앱 전역 게이트가 인증 상태를 읽는다(카카오 로그인과 같은 순서).
      saveStoredV1Session(session.session);
      clearV1IdentityCache(queryClient);
      // 신규 가입이면 약관 단계로, 기존 회원이면 홈으로. 경로는 서버가 정한다.
      const route = session.next?.route ?? getSavedRedirectPath() ?? '/home';
      if (isSocialOnboardingRoute(route)) {
        trackEvent('sign_up_start', { method: 'apple' });
      } else {
        clearSavedRedirectPath();
        trackEvent('login', { method: 'apple' });
      }
      router.replace(route);
      router.refresh();
    } catch (err) {
      const reason = err instanceof V1ApiError ? err.code : 'unknown';
      if (isUnlinkedLoginError(err)) {
        trackEvent('login_failed', { method: 'apple', reason });
        setError(unlinkedLoginMessage('apple'));
        return;
      }
      if (err instanceof V1ApiError && err.code === 'PERMISSION_DENIED') {
        trackEvent('login_failed', { method: 'apple', reason });
        router.replace('/auth/blocked');
        return;
      }
      const recovery = routeSocialLoginRecovery(err, getSavedRedirectPath());
      if (recovery?.type === 'navigate') {
        trackEvent('login_recovery_redirect', { method: 'apple', reason });
        router.replace(recovery.path);
        return;
      }
      trackEvent('login_failed', { method: 'apple', reason });
      setError(recovery?.message ?? extractErrorMessage(err, 'Apple 로그인에 실패했어요. 잠시 후 다시 시도해 주세요.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={className}
        style={style}
        onClick={signIn}
        disabled={busy}
        aria-busy={busy || undefined}
        aria-label="Apple로 계속하기"
      >
        {/* HIG 는 로고와 글자를 함께 놓는 형태를 요구한다. 아트워크는 Apple 이 내려준
            것을 그대로 쓰고(출처는 public/apple/README.md), 읽어줄 내용이 없으므로
            스크린리더에서는 숨긴다 — 버튼 이름은 아래 글자가 이미 말해 준다. */}
        <span className="tm-auth-apple-mark" aria-hidden="true" />
        {busy ? '연결 중이에요…' : 'Apple로 계속하기'}
      </button>
      {error ? (
        <p className="tm-text-caption tm-auth-provider-note" role="alert">{error}</p>
      ) : null}
    </>
  );
}
