'use client';

import Link from 'next/link';
import { FormEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { Card } from '@/components/v1-ui/primitives';
import { Button } from '@/components/v1-ui/button';
import { BrandMark } from '@/components/v1-ui/brand-logo';
import { EyeIcon, EyeOffIcon } from '@/components/v1-ui/icons';
import { useV1EmailLogin } from '@/hooks/use-v1-api';
import { V1ApiError } from '@/lib/api-client';
import { trackEvent } from '@/lib/analytics';
import { isLoginStepUpResponse, LOGIN_STEP_UP_VERIFY_PATH, saveLoginStepUp } from '@/lib/login-step-up';
import { getSavedRedirectPath, sanitizeRedirectPath } from '@/lib/session-storage';
import { AUTH_WELCOME_STAGE, AuthFrame } from './auth-page';
import { getEmailLoginViewModel } from './auth.view-model';
import { completeEmailLogin } from './email-login-completion';
import {
  STEP_UP_SEND_LIMIT,
  STEP_UP_SEND_LIMIT_MESSAGE,
  STEP_UP_UNAVAILABLE,
  STEP_UP_UNAVAILABLE_MESSAGE,
} from './login-step-up-errors';
import { routeToWithdrawalCancel } from './login-recovery-route';
import { PendingEmailLinkNotice } from './pending-email-link-notice';
import { PendingLinkNotice } from './pending-link-notice';
import { PasswordResetLink } from './password-reset-link';
import { describeSocialLoginGuide } from './social-login-guide';

const RATE_LIMITED_MESSAGE = '로그인 시도가 많아요. 잠시 후 다시 시도해 주세요.';
const STEP_UP_STORAGE_FAILED_MESSAGE = '본인 확인 화면으로 이동하지 못했어요. 브라우저의 저장 공간 설정을 확인한 뒤 다시 시도해 주세요.';

type LoginError = { message: string; recovery?: boolean };

function mapEmailLoginError(err: unknown): LoginError {
  if (err instanceof V1ApiError) {
    // 계정 존재·가입 경로를 드러내지 않도록 항상 같은 안내를 쓴다.
    if (err.code === 'UNAUTHENTICATED') {
      return { message: `이메일 또는 비밀번호가 맞지 않아요. ${describeSocialLoginGuide()}` };
    }
    if (err.code === 'PERMISSION_DENIED') return { message: '로그인이 제한된 계정이에요. 고객센터에서 상태를 확인해 주세요.' };
    // 인증번호 발송 상한 — 기다려서 풀리는 게 아니라 비밀번호 재설정이 출구다.
    if (err.code === STEP_UP_SEND_LIMIT) return { message: STEP_UP_SEND_LIMIT_MESSAGE, recovery: true };
    if (err.code === STEP_UP_UNAVAILABLE) return { message: STEP_UP_UNAVAILABLE_MESSAGE };
    // IP 레이트리밋. 서버 장애 문구와 섞이면 "잠시 후" 재시도가 왜 필요한지 알 수 없다.
    if (err.statusCode === 429) return { message: RATE_LIMITED_MESSAGE };
  }
  return { message: '지금은 로그인할 수 없어요. 잠시 후 다시 시도해 주세요.' };
}

export function EmailLoginClient({ redirectPath }: { redirectPath?: string | null }) {
  const model = getEmailLoginViewModel(redirectPath);
  const recoveryRedirect = sanitizeRedirectPath(redirectPath);
  const recoveryHref = recoveryRedirect ? `/auth/find-account?redirect=${encodeURIComponent(recoveryRedirect)}` : '/auth/find-account';
  const router = useRouter();
  const queryClient = useQueryClient();
  const login = useV1EmailLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);
  // isPending 은 리렌더 이후에나 반영되므로, 같은 이벤트 루프 틱에서 두 번 눌리는
  // 극단적인 케이스(연타/마우스 더블클릭 버그 등)까지 막으려면 ref 기반 동기 락이 필요하다.
  const submitBusyRef = useRef(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitBusyRef.current) return;
    submitBusyRef.current = true;
    setError(null);

    login.mutate(
      { email, password },
      {
        onSuccess: (result) => {
          const requestedRedirect = new URLSearchParams(window.location.search).get('redirect');
          if (isLoginStepUpResponse(result)) {
            // 비밀번호가 맞았는지는 이 응답으로 알 수 없다. 어느 쪽이든 같은 본인 확인 화면으로 보낸다.
            if (!saveLoginStepUp(result.stepUp, requestedRedirect)) {
              setError({ message: STEP_UP_STORAGE_FAILED_MESSAGE });
              return;
            }
            trackEvent('login_step_up_required', { method: 'email' });
            router.push(LOGIN_STEP_UP_VERIFY_PATH);
            return;
          }
          completeEmailLogin({ result, queryClient, replace: (path) => router.replace(path), requestedRedirect });
        },
        onError: (nextError) => {
          const reason = nextError instanceof V1ApiError ? nextError.code : 'unknown';
          const requestedRedirect = new URLSearchParams(window.location.search).get('redirect');
          const withdrawal = routeToWithdrawalCancel(nextError, sanitizeRedirectPath(requestedRedirect) ?? getSavedRedirectPath());
          if (withdrawal?.type === 'navigate') {
            trackEvent('login_recovery_redirect', { method: 'email', reason });
            router.push(withdrawal.path);
            return;
          }
          trackEvent('login_failed', { method: 'email', reason });
          setError(withdrawal ? { message: withdrawal.message } : mapEmailLoginError(nextError));
        },
        onSettled: () => {
          submitBusyRef.current = false;
        },
      },
    );
  };

  return (
    <AuthFrame topTitle="이메일 로그인" backHref={model.backHref} appBack className="tm-auth-email-frame" stage={AUTH_WELCOME_STAGE}>
      <form className="tm-auth-body" id="v1-email-login-form" onSubmit={submit}>
        <div className="tm-auth-logo" style={{ background: 'var(--surface)', boxShadow: 'inset 0 0 0 1px var(--grey200)' }}>
          <BrandMark size={42} alt="Teameet" />
        </div>
        <h1 className="tm-text-heading tm-auth-heading">{model.title}</h1>
        {model.sub ? <p className="tm-text-body tm-auth-sub">{model.sub}</p> : null}
        <PendingLinkNotice />
        <PendingEmailLinkNotice />
        <div className="tm-auth-form">
          <label className="tm-auth-field">
            <span className="tm-text-label">이메일</span>
            <input
              autoComplete="username"
              className={`tm-input tm-auth-input${error ? ' tm-auth-input-error' : ''}`}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="예: me@email.com"
              required
              type="email"
              value={email}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'email-login-error' : undefined}
            />
          </label>
          <label className="tm-auth-field">
            <span className="tm-text-label">비밀번호</span>
            <span className="tm-auth-password-field">
              <input
                autoComplete="current-password"
                className={`tm-input tm-auth-input${error ? ' tm-auth-input-error' : ''}`}
                enterKeyHint="go"
                minLength={8}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="비밀번호"
                required
                type={showPassword ? 'text' : 'password'}
                value={password}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'email-login-error' : undefined}
              />
              <button
                className="tm-auth-password-toggle"
                type="button"
                aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? <EyeOffIcon size={20} strokeWidth={1.8} /> : <EyeIcon size={20} strokeWidth={1.8} />}
              </button>
            </span>
          </label>
          {error ? (
            <div className="tm-auth-inline-error" id="email-login-error" role="alert">
              <AlertCircle aria-hidden="true" size={17} strokeWidth={2.2} />
              <span className="tm-text-caption">{error.message}</span>
            </div>
          ) : null}
          {error?.recovery ? <PasswordResetLink redirect={recoveryRedirect} /> : null}
        </div>
        <Button className="tm-auth-email-submit" block loading={login.isPending} size="lg" type="submit" variant="primary">
          {model.primary.label}
        </Button>
        <div className="tm-auth-link-row">
          {/* 아이디 찾기·비밀번호 재설정은 계정 찾기 한 화면에서 한다. */}
          <Link className="tm-btn tm-btn-sm tm-btn-ghost" href={recoveryHref}>아이디·비밀번호 찾기</Link>
          <Link className="tm-btn tm-btn-sm tm-btn-ghost" href={model.signupHref}>회원가입</Link>
        </div>
        {!error && model.notice ? (
          <Card pad={16} className="tm-auth-soft-card">
            <div className="tm-text-body-lg">{model.notice.title}</div>
            <div className="tm-text-caption">{model.notice.body}</div>
          </Card>
        ) : null}
      </form>
    </AuthFrame>
  );
}
