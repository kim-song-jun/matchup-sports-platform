'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/v1-ui/primitives';
import { Button } from '@/components/v1-ui/button';
import { useBackOrigin } from '@/components/v1-ui/use-back-origin';
import { EmailVerificationCard } from '@/components/auth/email-verification/email-verification-card';
import { PhoneVerificationCard } from '@/components/auth/phone-verification/phone-verification-card';
import {
  useV1AuthMe,
  useV1FindAccountByPhone,
  useV1FindAccountByEmail,
  useV1ResetPasswordByEmail,
} from '@/hooks/use-v1-api';
import { ACCOUNT_WITHDRAWAL_PENDING_CODE } from '@/lib/auth-error-codes';
import { extractErrorCode, extractErrorMessage } from '@/lib/error-message';
import { sanitizeRedirectPath } from '@/lib/session-storage';
import { usableWithdrawalDate } from '@/lib/withdrawal-grace';
import type { V1FoundAccount } from '@/types/api';
import { AUTH_NOTICE_STAGE, AuthFrame } from './auth-page';
import { AuthStepHeader } from './auth-step-header';
import { AuthPasswordField } from './auth-password-field';
import { AuthStepCta } from './auth-step-cta';
import { describeFoundAccount } from './found-account-login';
import { FoundAccountWithdrawalGuide } from './found-account-withdrawal-guide';
import { KakaoButtonFace } from './kakao-symbol';
import { LoginMethodChips } from './login-method-chips';
import { RecycledNumberHelp } from './recycled-number-help';
import { formatPhone, normalizeSeparatedDigits } from './signup-profile-validation';
import { usePasswordFeedback } from './use-password-feedback';
import styles from './account-recovery.module.css';

const SETTINGS_PATH = '/my/settings';

type Mode = 'find-id' | 'reset-password';

type FindMethod = 'phone' | 'email';
type RecoveryStep = 'purpose' | 'method' | 'identity' | 'verify' | 'result' | 'mailbox' | 'mailbox-verify' | 'password' | 'complete';

const EMAIL_CODE_NOTE = '가입된 이메일이면 인증번호를 보내드려요. 메일이 오지 않으면 주소를 다시 확인하거나 스팸함을 확인해 주세요.';

/**
 * 인증 카드를 띄울지 정하는 가벼운 형식 확인. 최종 판정은 서버(class-validator)가 하고,
 * 여기서는 "아직 다 입력하지 않은 주소"에 카드가 먼저 튀어나오지 않게만 막는다.
 */
function looksLikeEmail(value: string): boolean {
  return /^\S+@\S+\.\S+$/.test(value.trim());
}

/** 번호로 찾은 계정이 실제로 쓰는 로그인 수단만 안내하고, 수단마다 맞는 화면으로 보낸다. */
function FoundAccountCard({ account, emailLoginHref, loginHref, onResetPassword, showRecycledNumberHelp }: {
  account: V1FoundAccount;
  emailLoginHref: string;
  loginHref: string;
  onResetPassword: () => void;
  showRecycledNumberHelp: boolean;
}) {
  const { label, maskedEmail, methods, socialNames, appleUnavailable, links } = describeFoundAccount(account, { emailLoginHref, loginHref });
  let guidance: string | null = null;
  if (!account.hasPassword) {
    guidance = socialNames
      ? `이 계정은 ${socialNames} 로그인으로 가입했어요. 가입한 방법으로 로그인해 주세요.`
      : '이 계정으로 로그인할 수 있는 방법을 확인하지 못했어요. 문의 창구로 알려 주세요.';
  } else if (socialNames) {
    guidance = `${socialNames} 로그인도 쓸 수 있어요.`;
  }

  return (
    <Card pad={16} className="tm-auth-soft-card">
      <div className="tm-text-body-lg">{label}</div>
      {maskedEmail
        ? <div className="tm-text-heading" style={{ marginTop: 4 }}>{maskedEmail}</div>
        : methods.length > 0 ? <LoginMethodChips methods={methods} /> : null}
      {guidance ? <div className="tm-text-caption" style={{ marginTop: 8 }}>{guidance}</div> : null}
      {appleUnavailable ? <div className="tm-text-caption" style={{ marginTop: 4 }}>Apple 로그인은 iOS 앱에서 쓸 수 있어요.</div> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
        {links.map((link, index) => (
          <Link
            key={link.label}
            className={`tm-btn tm-btn-lg tm-btn-block ${link.kakao ? 'tm-auth-kakao' : index === 0 ? 'tm-btn-primary' : 'tm-btn-neutral'}`}
            href={link.href}
          >
            {link.kakao ? <KakaoButtonFace label={link.label} /> : link.label}
          </Link>
        ))}
        {/* 이 환경에서 쓸 수 있는 로그인 버튼이 없으면 막다른 길이 되지 않게 문의 창구를 준다. */}
        {links.length === 0 ? (
          <Link className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" href="/contact">문의 창구 보기</Link>
        ) : null}
        {account.hasPassword ? (
          <Button block onClick={onResetPassword} size="sm" type="button" variant="ghost">비밀번호 재설정하기</Button>
        ) : null}
      </div>
      {showRecycledNumberHelp ? <RecycledNumberHelp variant="not-mine" spaced /> : null}
    </Card>
  );
}

export function AccountRecoveryClient({ initialMode, redirectPath }: {
  initialMode?: Mode;
  redirectPath?: string | null;
}) {
  const fieldId = useId();
  const mailboxOfferNoteId = useId();
  const redirect = sanitizeRedirectPath(redirectPath);
  const loginHref = redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : '/login';
  const emailLoginHref = redirect ? `/login/email?redirect=${encodeURIComponent(redirect)}` : '/login/email';
  // 계정 설정에서 들어왔으면 로그인한 계정의 비밀번호 변경이고, 그 밖에서는 로그아웃 상태의 계정 찾기다.
  const origin = useBackOrigin();
  const returnToSettings = origin === SETTINGS_PATH;
  const currentAccount = useV1AuthMe({ enabled: returnToSettings });
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>(initialMode ?? 'find-id');
  const [step, setStep] = useState<RecoveryStep>(initialMode ? 'identity' : 'purpose');
  const [findMethod, setFindMethod] = useState<FindMethod>('phone');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [proofToken, setProofToken] = useState<string | null>(null);
  const [found, setFound] = useState<V1FoundAccount | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [emailProofToken, setEmailProofToken] = useState<string | null>(null);
  /**
   * 소셜 전용 계정이라는 사실은 사서함 주인임을 증명한 **뒤**에야 드러난다 — 요청 단계에서
   * 알려 주면 이메일 하나로 계정 종류를 훑을 수 있기 때문이다. 그래서 서버가 재설정을 막을 때
   * (PASSWORD_LOGIN_UNAVAILABLE) 비로소 세운다. 응답은 어느 제공자인지 알려 주지 않는다.
   */
  const [resetBlockedSocialOnly, setResetBlockedSocialOnly] = useState(false);
  // 번호 인증 결과에서 "이메일로 한 번 더 확인하기"를 눌러 이메일 단계에 들어와 있는지, 입력한 이메일이 찾은 계정의 것이 아니었는지.
  const [detailRequested, setDetailRequested] = useState(false);
  const [mailboxMismatch, setMailboxMismatch] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const passwordRule = usePasswordFeedback(newPassword);
  const [resetDone, setResetDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const phoneRequestGeneration = useRef(0);
  // 같은 번호를 다시 입력해도 새 카드를 렌더해 이전 OTP의 늦은 완료 상태를 분리한다.
  const [phoneFlowGeneration, setPhoneFlowGeneration] = useState(0);
  const emailRequestGeneration = useRef(0);
  // 정규화 주소가 같아도 실제 입력을 고치면 이전 인증 카드와 저장 응답을 분리한다.
  const [emailFlowGeneration, setEmailFlowGeneration] = useState(0);

  useEffect(() => {
    mounted.current = true;
    setReady(true);
    return () => { mounted.current = false; };
  }, []);

  const findAccount = useV1FindAccountByPhone();
  const findAccountByEmail = useV1FindAccountByEmail();
  const resetPasswordByEmail = useV1ResetPasswordByEmail();

  const normalizedEmail = emailInput.trim().toLowerCase();
  const accountPhone = currentAccount.data?.user.phone ?? '';
  const accountEmail = currentAccount.data?.user.email ?? '';
  useEffect(() => {
    if (!returnToSettings) return;
    phoneRequestGeneration.current += 1;
    setPhoneFlowGeneration(phoneRequestGeneration.current);
    emailRequestGeneration.current += 1;
    setEmailFlowGeneration(emailRequestGeneration.current);
    setPhoneDigits(normalizeSeparatedDigits(accountPhone));
    setEmailInput(accountEmail);
    setProofToken(null);
    setFound(null);
    setEmailProofToken(null);
    setResetDone(false);
  }, [returnToSettings, accountPhone, accountEmail]);

  // 앞 단계에서 받은 증명·결과를 버린다 — 남겨 두면 "다른 방법으로 인증했는데 이 화면이
  // 이미 인증된 것처럼 보이는" 상태가 된다.
  const resetProgress = () => {
    phoneRequestGeneration.current += 1;
    setPhoneFlowGeneration(phoneRequestGeneration.current);
    emailRequestGeneration.current += 1;
    setEmailFlowGeneration(emailRequestGeneration.current);
    setProofToken(null);
    setFound(null);
    setEmailProofToken(null);
    setResetBlockedSocialOnly(false);
    setDetailRequested(false);
    setMailboxMismatch(false);
    setNewPassword('');
    setPasswordConfirm('');
    setResetDone(false);
    setError(null);
  };

  // 이메일 증명만 새로 시작한다. 번호 증명과 번호로 찾은 결과는 그대로 둬서 앞 단계로 돌아가도 문자 인증을 다시 하지 않는다.
  const restartMailboxProof = () => {
    emailRequestGeneration.current += 1;
    setEmailFlowGeneration(emailRequestGeneration.current);
    setEmailProofToken(null);
  };

  const startMailboxCheck = () => {
    restartMailboxProof();
    setError(null);
    setMailboxMismatch(false);
    setDetailRequested(true);
    setStep('mailbox');
  };

  const changeMailboxEmail = (value: string) => {
    restartMailboxProof();
    setError(null);
    setMailboxMismatch(false);
    setEmailInput(value);
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    resetProgress();
    setStep(next === 'find-id' ? 'method' : 'identity');
  };

  const switchFindMethod = (next: FindMethod) => {
    if (next === findMethod) return;
    setFindMethod(next);
    resetProgress();
  };

  const onPhoneVerified = async (token?: string) => {
    // 인증 중 번호/방법이 바뀌거나 화면을 떠나면 이전 카드의 증명으로 조회를 시작하지 않는다.
    if (!token || !mounted.current || mode !== 'find-id' || findMethod !== 'phone' || phoneFlowGeneration !== phoneRequestGeneration.current) return;
    const lookupGeneration = ++phoneRequestGeneration.current;
    setPhoneFlowGeneration(lookupGeneration);
    setProofToken(token);
    setError(null);
    try {
      const account = await findAccount.mutateAsync({ phone: phoneDigits, proofToken: token });
      if (!mounted.current || lookupGeneration !== phoneRequestGeneration.current) return;
      setFound(account);
      setStep('result');
    } catch (err) {
      if (!mounted.current || lookupGeneration !== phoneRequestGeneration.current) return;
      setFound(null);
      setError(extractErrorMessage(err, '계정을 찾지 못했어요.'));
    }
  };

  const onEmailVerified = async (token?: string) => {
    if (!token || !mounted.current || emailFlowGeneration !== emailRequestGeneration.current) return;
    setEmailProofToken(token);
    setError(null);
    if (mode === 'reset-password' && returnToSettings) {
      // 로그인한 사람의 계정은 탈퇴 신청 중일 수 없어 조회 없이 바로 비밀번호 단계로 간다.
      if (currentAccount.data && normalizedEmail === accountEmail.trim().toLowerCase()) setStep('password');
      return;
    }
    if (mode === 'find-id' && findMethod !== 'email') return;
    const lookupGeneration = emailRequestGeneration.current;
    try {
      const account = await findAccountByEmail.mutateAsync({ email: normalizedEmail, proofToken: token });
      if (!mounted.current || lookupGeneration !== emailRequestGeneration.current) return;
      // 탈퇴 신청 중인 계정은 비밀번호를 바꿀 수 없으므로 비밀번호 단계로 보내지 않고 탈퇴 안내를 보여 준다.
      if (mode === 'reset-password' && !account.withdrawalPending) {
        setStep('password');
        return;
      }
      setFound(account);
      setStep('result');
    } catch (err) {
      if (!mounted.current || lookupGeneration !== emailRequestGeneration.current) return;
      setFound(null);
      if (extractErrorCode(err) === 'EMAIL_NOT_VERIFIED') {
        emailRequestGeneration.current += 1;
        setEmailFlowGeneration(emailRequestGeneration.current);
        setEmailProofToken(null);
      }
      setError(extractErrorMessage(err, '계정을 찾지 못했어요.'));
    }
  };

  // 번호로 찾은 결과에 같은 계정의 이메일 증명을 더해 다시 조회한다.
  const onMailboxVerified = async (token?: string) => {
    if (!token || !mounted.current || !proofToken || emailFlowGeneration !== emailRequestGeneration.current) return;
    setEmailProofToken(token);
    setError(null);
    const lookupGeneration = emailRequestGeneration.current;
    try {
      const account = await findAccount.mutateAsync({ phone: phoneDigits, proofToken, email: normalizedEmail, emailProofToken: token });
      if (!mounted.current || lookupGeneration !== emailRequestGeneration.current) return;
      if (account.maskedEmail === null) {
        // 다른 계정의 이메일이면 서버는 이메일 증명이 없는 것과 같은 답을 준다. 어느 쪽이 틀렸는지는 알 수 없고, 알리지도 않는다.
        restartMailboxProof();
        setMailboxMismatch(true);
        setStep('mailbox');
        return;
      }
      setFound(account);
      setStep('result');
    } catch (err) {
      if (!mounted.current || lookupGeneration !== emailRequestGeneration.current) return;
      const code = extractErrorCode(err);
      if (code === 'EMAIL_NOT_VERIFIED') restartMailboxProof();
      if (code === 'PHONE_NOT_VERIFIED') {
        // 문자 인증이 만료됐다 — 이메일 쪽을 다시 해도 소용없으니 처음부터 다시 인증하게 한다.
        const message = extractErrorMessage(err, '휴대폰 본인인증을 다시 진행해 주세요.');
        resetProgress();
        setStep('identity');
        setError(message);
        return;
      }
      setError(extractErrorMessage(err, '계정을 찾지 못했어요.'));
    }
  };

  const resetting = resetPasswordByEmail.isPending;
  // 날짜를 모르거나 이미 지났으면 일반 결과 카드다 — 그 계정으로 로그인해도 403 이 탈퇴 취소 화면으로 이어 준다.
  const withdrawalGraceEnd = found ? usableWithdrawalDate(found.withdrawalPendingUntil) : null;

  // 본인 확인을 마쳤고 아직 비밀번호를 못 바꾼 상태에서만 새 비밀번호 입력을 띄운다.
  const verifiedForReset = Boolean(emailProofToken);
  const matchesCurrentAccount = !returnToSettings || Boolean(currentAccount.data
    && normalizedEmail && normalizedEmail === accountEmail.trim().toLowerCase());
  const passwordFormVisible = mode === 'reset-password' && verifiedForReset && matchesCurrentAccount && !resetBlockedSocialOnly && !resetDone;
  const passwordMismatch = passwordConfirm.length > 0 && newPassword !== passwordConfirm;
  const passwordMatch = passwordConfirm.length > 0 && newPassword === passwordConfirm;
  const passwordReady = passwordRule.usable && passwordMatch;

  const submitReset = async () => {
    if (!mounted.current || mode !== 'reset-password' || emailFlowGeneration !== emailRequestGeneration.current
      || !passwordReady || resetting || !matchesCurrentAccount || !emailProofToken || resetBlockedSocialOnly) return;
    const resetGeneration = emailFlowGeneration;
    setError(null);
    try {
      await resetPasswordByEmail.mutateAsync({ email: normalizedEmail, proofToken: emailProofToken, newPassword });
      if (!mounted.current || resetGeneration !== emailRequestGeneration.current) return;
      setResetDone(true);
      setStep('complete');
    } catch (err) {
      if (!mounted.current || resetGeneration !== emailRequestGeneration.current) return;
      if (extractErrorCode(err) === 'PASSWORD_LOGIN_UNAVAILABLE') {
        setResetBlockedSocialOnly(true);
        setStep('result');
        return;
      }
      // 인증한 뒤에 탈퇴를 신청한 계정 — 조회를 다시 해서 같은 탈퇴 안내로 간다(그 사이 활성으로 돌아왔다면 비밀번호 단계에 남는다).
      if (extractErrorCode(err) === ACCOUNT_WITHDRAWAL_PENDING_CODE) {
        await onEmailVerified(emailProofToken);
        return;
      }
      if (passwordRule.rejectIfTooCommon(err)) return;
      setError(extractErrorMessage(err, '비밀번호를 바꾸지 못했어요.'));
    }
  };

  const flow: RecoveryStep[] = mode === 'find-id'
    ? ['purpose', 'method', 'identity', 'verify', 'result']
    : ['purpose', 'identity', 'verify', 'password', 'complete'];
  const mailboxFlow: RecoveryStep[] = ['mailbox', 'mailbox-verify', 'result'];
  const visibleFlow = detailRequested ? mailboxFlow : initialMode ? flow.filter((item) => item !== 'purpose') : flow;
  const progressStep = mode === 'reset-password' && step === 'result' ? 'password' : step;
  const progressIndex = Math.max(0, visibleFlow.indexOf(progressStep));
  const phoneFlow = mode === 'find-id' && findMethod === 'phone';
  const titles: Record<RecoveryStep, { title: string; sub?: string }> = {
    purpose: { title: '어떤 도움이 필요하세요?', sub: '찾을 항목을 선택해 주세요.' },
    method: { title: '어떤 방법으로 확인할까요?', sub: '가입할 때 등록한 방법을 선택해 주세요.' },
    identity: phoneFlow
      ? { title: '휴대폰 번호를 입력해 주세요', sub: '인증번호를 보내 본인인지 확인할게요.' }
      : { title: '가입한 이메일을 입력해 주세요', sub: '이메일로 인증번호를 보내드려요.' },
    verify: { title: '인증번호를 확인해 주세요', sub: phoneFlow ? '입력한 휴대폰으로 인증번호를 받아 주세요.' : '입력한 이메일로 인증번호를 받아 주세요.' },
    result: mode === 'find-id'
      ? { title: '가입한 방법을 찾았어요', sub: '확인한 로그인 방법으로 계속해 주세요.' }
      : { title: '로그인 방법을 확인해 주세요' },
    mailbox: { title: '가입한 이메일을 입력해 주세요', sub: '이메일로 인증번호를 보내 드려요. 이 번호로 찾은 계정의 이메일이어야 해요.' },
    'mailbox-verify': { title: '인증번호를 입력해 주세요', sub: '입력한 이메일로 인증번호를 받아 주세요.' },
    password: { title: '새 비밀번호를 정해 주세요', sub: '8자 이상으로 입력해 주세요.' },
    complete: { title: '비밀번호를 바꿨어요', sub: returnToSettings ? '현재 계정의 비밀번호를 바꿨어요.' : '새 비밀번호로 로그인해 주세요.' },
  };
  const firstStep = step === 'purpose' || Boolean(initialMode === mode && step === 'identity');
  const previousStep = () => {
    // 이메일 확인 단계에서는 번호 인증과 번호로 찾은 결과를 지키고 이메일 증명만 걷는다.
    if (step === 'mailbox-verify' || step === 'mailbox') {
      restartMailboxProof();
      setError(null);
      if (step === 'mailbox') {
        setMailboxMismatch(false);
        setDetailRequested(false);
      }
      setStep(step === 'mailbox' ? 'result' : 'mailbox');
      return;
    }
    resetProgress();
    if (step === 'method') setStep('purpose');
    else if (step === 'identity') setStep(mode === 'find-id' ? 'method' : 'purpose');
    else setStep('identity');
  };
  const nextDisabled = !ready
    || (step === 'identity' && (phoneFlow ? phoneDigits.length !== 11 : !looksLikeEmail(emailInput)))
    || (step === 'mailbox' && !looksLikeEmail(emailInput));
  const next = () => {
    if (step === 'purpose') switchMode(mode);
    else if (step === 'method') setStep('identity');
    else if (step === 'identity' && !nextDisabled) setStep('verify');
    else if (step === 'mailbox' && !nextDisabled) setStep('mailbox-verify');
  };
  const fixedAction = ['purpose', 'method', 'identity', 'mailbox'].includes(step)
    ? <AuthStepCta action={{ label: '다음', disabled: nextDisabled, loading: !ready, onClick: next }} hint={ready ? null : '화면을 준비하고 있어요.'} />
    : undefined;

  return (
    <AuthFrame
      topTitle={returnToSettings ? '비밀번호 변경' : '계정 찾기'}
      backHref={firstStep ? origin ?? emailLoginHref : undefined}
      onBack={firstStep ? undefined : previousStep}
      backLabel={firstStep ? undefined : '이전 단계'}
      appBack={Boolean(origin)}
      fixedAction={fixedAction}
      stage={AUTH_NOTICE_STAGE}
    >
      <div className="tm-auth-body">
        <AuthStepHeader name="계정 찾기" steps={visibleFlow} index={progressIndex} title={titles[step].title} sub={titles[step].sub} focusOnChange />

        {step === 'purpose' ? (
          <div className={styles.choiceGroup} role="group" aria-label="찾을 항목">
            <button className={styles.choice} type="button" disabled={!ready} aria-pressed={mode === 'find-id'} onClick={() => setMode('find-id')}>아이디·로그인 방법 찾기</button>
            <button className={styles.choice} type="button" disabled={!ready} aria-pressed={mode === 'reset-password'} onClick={() => setMode('reset-password')}>비밀번호 재설정</button>
          </div>
        ) : null}

        {step === 'method' ? (
          <div className={styles.choiceGroup} role="group" aria-label="본인 확인 방법">
            <button className={styles.choice} type="button" disabled={!ready} aria-pressed={findMethod === 'phone'} onClick={() => switchFindMethod('phone')}>휴대폰으로 찾기</button>
            <button className={styles.choice} type="button" disabled={!ready} aria-pressed={findMethod === 'email'} onClick={() => switchFindMethod('email')}>이메일로 찾기</button>
          </div>
        ) : null}

        {returnToSettings && currentAccount.isError ? (
          <Card pad={16} className="tm-auth-soft-card-error"><div role="alert">{extractErrorMessage(currentAccount.error, '계정 정보를 확인하지 못했어요. 설정에서 다시 시도해 주세요.')}</div></Card>
        ) : verifiedForReset && !matchesCurrentAccount ? (
          <Card pad={16} className="tm-auth-soft-card-error"><div role="alert">로그인한 계정의 이메일로 본인인증해 주세요.</div></Card>
        ) : null}

        <div className="tm-auth-form">
          {step === 'identity' && phoneFlow ? (
            <label className="tm-auth-field" htmlFor={`${fieldId}-phone`}>
              <span className="tm-text-label">휴대폰 번호</span>
              <input id={`${fieldId}-phone`} className="tm-input tm-auth-input" disabled={!ready} inputMode="numeric" placeholder="010-0000-0000" value={formatPhone(phoneDigits)} onChange={(event) => {
                resetProgress();
                setPhoneDigits(normalizeSeparatedDigits(event.target.value));
              }} />
            </label>
          ) : null}

          {step === 'identity' && !phoneFlow ? (
            <label className="tm-auth-field" htmlFor={`${fieldId}-email`}>
              <span className="tm-text-label">이메일</span>
              <input id={`${fieldId}-email`} autoComplete="email" className="tm-input tm-auth-input" disabled={!ready} inputMode="email" placeholder="you@example.com" type="email" value={emailInput} onChange={(event) => {
                resetProgress();
                setEmailInput(event.target.value);
              }} />
            </label>
          ) : null}

          {step === 'verify' && phoneFlow && !proofToken ? (
            <PhoneVerificationCard key={phoneFlowGeneration} mode="public" purpose="password_reset" surface="plain" phone={phoneDigits} onVerified={(token) => void onPhoneVerified(token)} />
          ) : null}
          {step === 'verify' && !phoneFlow && !emailProofToken ? (
            <>
              <EmailVerificationCard key={emailFlowGeneration} email={normalizedEmail} surface="plain" onVerified={(token) => void onEmailVerified(token)} />
              <p className="tm-text-caption" style={{ margin: 0 }}>{EMAIL_CODE_NOTE}</p>
            </>
          ) : null}

          {step === 'mailbox' ? (
            <>
              <label className="tm-auth-field" htmlFor={`${fieldId}-mailbox`}>
                <span className="tm-text-label">이메일</span>
                <input id={`${fieldId}-mailbox`} autoComplete="email" className="tm-input tm-auth-input" inputMode="email" placeholder="you@example.com" type="email" value={emailInput} onChange={(event) => changeMailboxEmail(event.target.value)} />
              </label>
              {mailboxMismatch ? (
                <Card pad={16} className="tm-auth-soft-card tm-auth-soft-card-error">
                  <div className="tm-text-body-lg">찾은 계정의 이메일이 아니에요</div>
                  <div className="tm-text-caption" role="alert">다른 이메일로 다시 입력해 주세요. 이메일이 기억나지 않으면 고객센터에 알려 주세요.</div>
                  <Link className="tm-btn tm-btn-sm tm-btn-ghost tm-btn-block" href="/contact">고객센터에 알려 주세요</Link>
                </Card>
              ) : null}
            </>
          ) : null}
          {step === 'mailbox-verify' && !emailProofToken ? (
            <>
              <EmailVerificationCard key={emailFlowGeneration} email={normalizedEmail} surface="plain" submitLabel="인증하고 보기" onVerified={(token) => void onMailboxVerified(token)} />
              <p className="tm-text-caption" style={{ margin: 0 }}>{EMAIL_CODE_NOTE}</p>
            </>
          ) : null}

          {(step === 'verify' || step === 'mailbox-verify') && (findAccount.isPending || findAccountByEmail.isPending) ? (
            <p className="tm-text-body" role="status">가입한 로그인 방법을 확인하고 있어요.</p>
          ) : null}

          {step === 'result' && found && (mode === 'find-id' || found.withdrawalPending) ? (
            found.withdrawalPending ? (
              <FoundAccountWithdrawalGuide account={found} until={withdrawalGraceEnd} emailLoginHref={emailLoginHref} loginHref={loginHref} via={phoneFlow ? 'phone' : 'email'} />
            ) : (
              <FoundAccountCard account={found} emailLoginHref={emailLoginHref} loginHref={loginHref} onResetPassword={() => switchMode('reset-password')} showRecycledNumberHelp={phoneFlow} />
            )
          ) : null}

          {/* 번호 인증만으로는 마스킹 이메일과 삭제 예정일을 알리지 않는다 — 메일함까지 확인한 사람에게만 상세 결과를 보여 준다. 이메일이 없는 계정은 확인할 메일함이 없어 권하지 않는다. */}
          {step === 'result' && found && phoneFlow && found.maskedEmail === null && found.emailProofAvailable ? (
            <div className={styles.mailboxOffer}>
              <Button aria-describedby={mailboxOfferNoteId} block onClick={startMailboxCheck} size="lg" type="button" variant="neutral">이메일로 한 번 더 확인하기</Button>
              <p id={mailboxOfferNoteId} className="tm-text-caption">
                {found.withdrawalPending ? '확인하면 가입한 이메일과 삭제 예정일을 볼 수 있어요.' : '확인하면 가입한 이메일을 볼 수 있어요.'}
              </p>
            </div>
          ) : null}

          {step === 'result' && mode === 'reset-password' && resetBlockedSocialOnly ? (
            <Card pad={16} className="tm-auth-soft-card">
              <div className="tm-text-body-lg" role="alert">비밀번호가 없는 계정이에요</div>
              <div className="tm-text-caption" style={{ marginTop: 4 }}>카카오나 Apple 같은 소셜 로그인으로 가입해서 바꿀 비밀번호가 없어요. 가입한 방법으로 로그인해 주세요.</div>
              <Link className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" href={loginHref} style={{ marginTop: 16 }}>로그인 화면으로</Link>
            </Card>
          ) : null}

          {step === 'password' && passwordFormVisible ? (
            <>
              <AuthPasswordField
                label="새 비밀번호"
                value={newPassword}
                onChange={setNewPassword}
                placeholder="8자 이상"
                feedback={passwordRule.feedback}
              />
              <AuthPasswordField
                label="새 비밀번호 확인"
                value={passwordConfirm}
                onChange={setPasswordConfirm}
                placeholder="비밀번호 다시 입력"
                feedback={passwordMismatch
                  ? { kind: 'error', message: '비밀번호가 일치하지 않아요.' }
                  : passwordMatch
                    ? { kind: 'success', message: '비밀번호가 일치해요.' }
                    : null}
              />
              <Button block disabled={!passwordReady} loading={resetting} onClick={() => void submitReset()} size="lg" type="button" variant={passwordReady ? 'primary' : 'neutral'}>비밀번호 바꾸기</Button>
            </>
          ) : null}

          {step === 'complete' && resetDone ? (
            <Link className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" href={returnToSettings ? SETTINGS_PATH : emailLoginHref}>
              {returnToSettings ? '계정 설정으로 돌아가기' : '로그인하러 가기'}
            </Link>
          ) : null}

          {error ? (
            <Card pad={16} className="tm-auth-soft-card tm-auth-soft-card-error">
              <div className="tm-text-body-lg">계정을 확인하지 못했어요</div>
              <div className="tm-text-caption" role="alert">{error}</div>
              {step === 'mailbox-verify' && emailProofToken ? (
                <Button type="button" variant="neutral" size="sm" loading={findAccount.isPending} onClick={() => void onMailboxVerified(emailProofToken)}>다시 확인하기</Button>
              ) : null}
              {step === 'verify' && !phoneFlow && !returnToSettings && emailProofToken ? (
                <Button type="button" variant="neutral" size="sm" loading={findAccountByEmail.isPending} onClick={() => void onEmailVerified(emailProofToken)}>다시 확인하기</Button>
              ) : null}
              {step === 'verify' && phoneFlow && proofToken ? (
                <Button type="button" variant="neutral" size="sm" loading={findAccount.isPending} onClick={() => void onPhoneVerified(proofToken)}>다시 확인하기</Button>
              ) : null}
            </Card>
          ) : null}
        </div>

        {(!returnToSettings && step === 'identity') || (step === 'result' && mode === 'find-id' && found?.withdrawalPending && found.hasPassword) ? (
          <div className={styles.alternative}>
            <span>{mode === 'find-id' ? '비밀번호를 잊으셨나요?' : '가입한 로그인 방법이 궁금하신가요?'}</span>
            <button type="button" disabled={!ready} onClick={() => switchMode(mode === 'find-id' ? 'reset-password' : 'find-id')}>
              {mode === 'find-id' ? '비밀번호 재설정' : '로그인 방법 찾기'}
            </button>
          </div>
        ) : null}
      </div>
    </AuthFrame>
  );
}
