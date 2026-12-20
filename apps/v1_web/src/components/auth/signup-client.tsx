'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { AlertBanner, Card, DatePickerTextInput } from '@/components/v1-ui/primitives';
import { onRadioGroupKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';
import { PHONE_CONFLICT_CODE } from '@/lib/auth-error-codes';
import { OtpCodeInput, OtpErrorBanner, OtpRemainingRow, otpInputId } from '@/components/auth/otp/otp-parts';
import { OTP_CODE_LENGTH, useOtpVerification } from '@/components/auth/otp/use-otp-verification';
import { usePhoneVerificationRequests } from '@/components/auth/phone-verification/use-phone-verification-requests';
import { useProofExpiry } from '@/components/auth/phone-verification/use-proof-expiry';
import {
  useV1CheckEmail,
  useV1CheckNickname,
  useV1Register,
  useV1UpdateProfile,
  useV1UploadImages,
} from '@/hooks/use-v1-api';
import { optimizedCssUrl } from '@/lib/assets';
import { V1ApiError } from '@/lib/api-client';
import { trackEvent } from '@/lib/analytics';
import { reportClientError } from '@/lib/client-error-reporter';
import { markSignupPhotoNotice } from '@/lib/signup-photo-notice';
import { clearV1IdentityCache } from '@/lib/query-keys';
import { clearPendingEmailLink } from '@/lib/pending-email-link';
import { clearPendingSocialLink } from '@/lib/pending-social-link';
import { getSavedRedirectPath, sanitizeRedirectPath, saveRedirectPath, saveStoredV1Session } from '@/lib/session-storage';
import { displayInitials } from '@/lib/display-initials';
import {
  clearSignupTermsDocumentIds,
  readSignupTermsDocumentIds,
} from '@/lib/signup-terms-storage';
import { AUTH_WELCOME_STAGE, AuthFrame } from './auth-page';
import { AuthPasswordField } from './auth-password-field';
import { usePasswordFeedback } from './use-password-feedback';
import { signupHrefFor } from './auth.view-model';
import { AuthStepCta, type AuthStepAction } from './auth-step-cta';
import { AuthStepHeader } from './auth-step-header';
import { AuthVerifiedInset } from './auth-verified-inset';
import { RequiredFieldsNote, RequiredMark } from '@/components/v1-ui/required-mark';
import { SignupPhoneRegisteredCard } from './signup-phone-registered-card';
import { useDuplicateCheck, type DuplicateCheckStatus } from './use-duplicate-check';
import {
  formatBirthDate,
  formatPhone,
  getSignupProfileIssue,
  isCompleteSignupProfile,
  isPlausibleEmail,
  isSignupAgeEligible,
  normalizeSeparatedDigits,
  normalizeSignupDisplayName,
  SIGNUP_PROFILE_ERROR_MESSAGES,
} from './signup-profile-validation';
import { extractErrorMessage } from '@/lib/error-message';

type WizardStep = 'verify' | 'account' | 'profile';

// 번호를 맨 앞에 둔다: 이미 가입된 번호인지를 아무것도 적기 전에 알려 입력이 헛수고가 되지 않게 한다.
const STEP_ORDER: WizardStep[] = ['verify', 'account', 'profile'];

const STEP_COPY: Record<WizardStep, { title: string; sub?: string }> = {
  verify: {
    title: '휴대폰 번호를 인증해 주세요',
    sub: '인증이 끝나면 자동으로 다음 단계로 넘어가요. 이미 가입한 번호인지도 함께 확인해요.',
  },
  account: {
    title: '가입 정보를\n확인해 주세요',
    sub: '닉네임과 이메일은 입력하면 중복을 바로 확인해요. 비밀번호까지 입력하면 다음 단계로 넘어가요.',
  },
  // 부제가 없다: 생년월일 칸까지 첫 화면 안에 들어오게 하려고 제목만 둔다.
  profile: {
    title: '프로필을 완성해 주세요',
  },
};

/** 인증 성공 표시를 볼 시간을 준 뒤 다음 단계로 넘긴다 — 즉시 전환하면 무엇이 처리됐는지 알 수 없다. */
const VERIFY_ADVANCE_DELAY_MS = 900;

/** `.tm-auth-profile-preview` 의 72×72 — globals.css 와 같아야 한다. */
const PROFILE_PREVIEW_SIZE = 72;

const onboardingDraftKey = 'teameet.v1.onboardingDraft';

export function SignupClient() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const register = useV1Register();
  const updateProfile = useV1UpdateProfile();
  const uploadImages = useV1UploadImages();
  const checkEmail = useV1CheckEmail();
  const checkNickname = useV1CheckNickname();

  const [step, setStep] = useState<WizardStep>('verify');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const passwordRule = usePasswordFeedback(password);
  const [profileImageUrl, setProfileImageUrl] = useState('');
  const [profileImageFile, setProfileImageFile] = useState<File | null>(null);
  const [uploadingProfileImage, setUploadingProfileImage] = useState(false);
  const [realName, setRealName] = useState('');
  const [phoneDigits, setPhoneDigits] = useState('');
  // 증명은 서버가 알려 준 수명(받은 시각 기준)만큼만 쓸 수 있다. 만료 시각을 모르면 null — 서버의 거절(PHONE_NOT_VERIFIED)로만 알게 된다.
  const [phoneProof, setPhoneProof] = useState<{ token: string; expiresAt: number | null } | null>(null);
  const proofExpired = useProofExpiry(phoneProof?.expiresAt ?? null);
  const phoneProofToken = phoneProof !== null && !proofExpired ? phoneProof.token : null;
  // 받았던 증명이 만료됐거나 서버가 거절했다. 입력은 그대로 두고 그 자리에서 다시 인증받는다.
  const proofLapsed = phoneProof !== null && phoneProofToken === null;
  const [reverifying, setReverifying] = useState(false);
  const [birthDateDigits, setBirthDateDigits] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | ''>('');
  const [acceptedTermsDocumentIds, setAcceptedTermsDocumentIds] = useState<string[]>([]);
  const [termsReady, setTermsReady] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 인증한(또는 가입 제출한) 번호가 이미 계정에 쓰이고 있다. 이 동안은 다음 단계로 넘어갈 수 없다.
  // 그 계정이 탈퇴 유예 중이면 유예가 끝나는 시각을 함께 쥔다(인증으로 번호를 증명한 뒤에만 서버가 알려 준다).
  const [registeredPhone, setRegisteredPhone] = useState<{ withdrawalPendingUntil: string | null } | null>(null);
  const nicknameHelperId = useId();
  const emailHelperId = useId();
  const normalizedNickname = nickname.trim();
  const normalizedEmail = email.trim().toLowerCase();
  const nicknameCheck = useDuplicateCheck({
    value: normalizedNickname,
    isCheckable: (value) => value.length >= 2,
    check: checkNickname.mutateAsync,
  });
  const emailCheck = useDuplicateCheck({
    value: normalizedEmail,
    isCheckable: isPlausibleEmail,
    check: checkEmail.mutateAsync,
  });
  /** 인증 완료 → 다음 단계 자동 이동 타이머. 언마운트 시 정리해 사라진 화면에 setState 하지 않는다. */
  const advanceTimerRef = useRef<number | null>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
    },
    [],
  );

  /**
   * 인증이 끝나면 사용자가 버튼을 한 번 더 누르지 않아도 다음 단계로 넘어간다.
   * 다만 즉시 전환하면 "인증 완료" 표시를 볼 새가 없어 무엇이 처리됐는지 알 수 없으므로,
   * 완료 상태를 잠깐 보여준 뒤 이동한다.
   */
  const handlePhoneVerified = (
    token?: string,
    registered?: boolean,
    withdrawalPendingUntil?: string | null,
    proofExpiresInSeconds?: number,
  ) => {
    setProfileError(null);
    setReverifying(false);
    // 가입된 번호의 증명은 가입에 쓸 수 없다 — 쥐고 있지 않고 인증 단계에서 안내한다.
    if (registered) {
      setPhoneProof(null);
      setRegisteredPhone({ withdrawalPendingUntil: withdrawalPendingUntil ?? null });
      setStep('verify');
      return;
    }
    if (!token) {
      setPhoneProof(null);
      return;
    }
    setPhoneProof({ token, expiresAt: proofExpiresInSeconds === undefined ? null : Date.now() + proofExpiresInSeconds * 1000 });
    if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
    // 만료 뒤 다른 단계에서 다시 인증한 경우에는 그 자리에 머문다.
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      setStep((current) => (current === 'verify' ? 'account' : current));
    }, VERIFY_ADVANCE_DELAY_MS);
  };

  const otpIdPrefix = useId();
  const phoneRequests = usePhoneVerificationRequests({ mode: 'public', phone: phoneDigits, onVerified: handlePhoneVerified });
  const otp = useOtpVerification(phoneRequests);

  // 증명이 만료되면 지난 인증의 "완료" 상태를 비워 같은 번호로 처음부터 다시 받을 수 있게 한다.
  const resetOtp = otp.reset;
  useEffect(() => {
    if (proofExpired) resetOtp();
  }, [proofExpired, resetOtp]);

  // 다시 인증받는 중에는 인증번호 칸이 화면 위쪽에 열리므로, 코드를 보낸 직후 그 칸으로 시선을 옮긴다.
  useEffect(() => {
    if (reverifying && otp.phase === 'sent') document.getElementById(otpInputId(otpIdPrefix))?.focus();
  }, [reverifying, otp.phase, otpIdPrefix]);

  // window 를 읽으므로 첫 렌더는 서버와 같은 값으로 두고 마운트 뒤에 목적지를 얹는다.
  const [termsHref, setTermsHref] = useState(() => signupHrefFor(null));
  useEffect(() => {
    setTermsHref(signupHrefFor(requestedRedirect()));
  }, []);

  useEffect(() => {
    const documentIds = readSignupTermsDocumentIds();
    if (documentIds.length === 0) {
      router.replace(signupHrefFor(requestedRedirect()));
      return;
    }
    setAcceptedTermsDocumentIds(documentIds);
    setTermsReady(true);
  }, [router]);

  if (!termsReady) return null;

  const stepIndex = STEP_ORDER.indexOf(step);
  const copy = STEP_COPY[step];
  const nicknameError = duplicateFieldError(nicknameCheck.status, {
    taken: '이미 사용 중인 닉네임이에요.',
    invalid: '닉네임은 2자 이상 입력해 주세요.',
  });
  const emailError = duplicateFieldError(emailCheck.status, {
    taken: '이미 가입된 이메일이에요.',
    invalid: '이메일 형식을 확인해 주세요.',
  });
  const passwordMismatch = passwordConfirm.length > 0 && password !== passwordConfirm;
  const passwordMatch = passwordConfirm.length > 0 && password === passwordConfirm;
  const accountReady = nicknameCheck.verified && emailCheck.verified && passwordRule.usable && passwordMatch;
  // normalizeSeparatedDigits 는 하이픈·공백만 걷어내므로 'ROLLING10ab' 같은 값도 길이 11이 된다.
  // 길이만 보고 인증을 열면 문자가 섞인 값으로 유료 SMS 발송을 시도하게 되므로 숫자 11자리만 허용한다.
  const isSendablePhone = /^\d{11}$/.test(phoneDigits);
  const profileDraft = { displayName: realName, phone: phoneDigits, birthDate: birthDateDigits, gender };
  const profileIssue = getSignupProfileIssue(profileDraft);
  const phoneTaken = registeredPhone !== null || otp.errorCode === PHONE_CONFLICT_CODE;
  const profileBlocked = register.isPending || updateProfile.isPending || uploadImages.isPending || uploadingProfileImage || profileIssue !== null;

  const selectProfileImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setProfileError(null);
    setError(null);
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setProfileError('이미지 파일만 선택할 수 있어요.');
      event.target.value = '';
      return;
    }

    // 용량으로 거부하지 않는다 -- 제출 시 업로드 훅이 2MB 초과 사진을 자동으로 줄여
    // WebP 로 변환한다(프로필 수정 화면과 같은 정책, 2026-08-25 사용자 확정).
    const reader = new FileReader();
    setUploadingProfileImage(true);
    reader.onload = () => {
      setProfileImageUrl(typeof reader.result === 'string' ? reader.result : '');
      setProfileImageFile(file);
      setUploadingProfileImage(false);
    };
    reader.onerror = () => {
      setProfileError('이미지를 읽지 못했어요. 다시 선택해 주세요.');
      event.target.value = '';
      setUploadingProfileImage(false);
    };
    reader.readAsDataURL(file);
  };

  const goBack = () => {
    setError(null);
    setProfileError(null);
    setReverifying(false);
    // 인증 직후 900ms 안에 뒤로가기를 누르면, 예약된 자동 이동이 나중에 발동해 사용자가
    // 되돌아온 단계를 덮어쓴다. 단계를 바꾸기 전에 예약을 취소한다.
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    // 인증 단계로 되돌아와도 이미 받은 증명은 유지한다 — 되돌아왔다는 이유로 재인증을 시키면
    // 유료 SMS 를 한 번 더 쓰게 되고 쿨다운에도 걸린다.
    setStep(STEP_ORDER[Math.max(0, stepIndex - 1)]);
  };

  /** 가입된 번호 안내에서 다른 번호로 돌아간다 — 번호 칸을 비우면 발급·입력 상태도 함께 초기화된다. */
  const changePhone = () => {
    setRegisteredPhone(null);
    setPhoneProof(null);
    setPhoneDigits('');
    setProfileError(null);
    phoneInputRef.current?.focus();
  };

  const goAccount = () => {
    if (!phoneProofToken) return;
    setError(null);
    setProfileError(null);
    setStep('account');
  };

  const goProfile = () => {
    if (!accountReady) return;
    setError(null);
    setProfileError(null);
    setStep('profile');
  };

  /** 만료된 증명으로 다시 인증받는다. 번호는 그대로이고 다른 입력은 건드리지 않는다. */
  const startReverify = () => {
    setError(null);
    setProfileError(null);
    setReverifying(true);
    void otp.requestCode();
  };

  /** 서버가 증명을 거절했다 — 클라이언트 시계가 아직 유효하다고 해도 쓸 수 없는 증명이다. */
  const expireProof = () => {
    setPhoneProof((current) => (current ? { ...current, expiresAt: Date.now() } : current));
  };

  const submitAccount = async () => {
    // 로딩 중 재클릭 시 중복 제출 방지 — isPending 은 disabled 속성과 동일하게 리렌더
    // 이후에나 반영되는 값이라 동시 클릭까지 막지는 못하지만, 스피너가 보이는 동안의
    // 재클릭은 막는다(동시 클릭 방지가 필요하면 ref 락을 따로 둔다).
    if (profileBlocked) return;
    setError(null);
    setProfileError(null);
    if (!isCompleteSignupProfile(profileDraft)) {
      const nextProfileIssue = getSignupProfileIssue(profileDraft);
      if (nextProfileIssue) setProfileError(SIGNUP_PROFILE_ERROR_MESSAGES[nextProfileIssue]);
      return;
    }

    if (!phoneProofToken) {
      startReverify();
      return;
    }

    try {
      const normalizedRealName = normalizeSignupDisplayName(profileDraft.displayName);
      const result = await register.mutateAsync({
        nickname: normalizedNickname,
        realName: normalizedRealName,
        displayName: normalizedRealName,
        email: normalizedEmail,
        password,
        gender: profileDraft.gender,
        phone: profileDraft.phone,
        birthDate: profileDraft.birthDate,
        requiredTermsAccepted: true,
        acceptedTermsDocumentIds,
        phoneProofToken: phoneProofToken ?? undefined,
      });

      saveStoredV1Session(result.session);
      // 새 계정은 앞서 안내받은 계정이 아니다 — 남은 대기 연결 토큰이 이 계정의 도착 화면을 가로채지 않게 지운다.
      clearPendingSocialLink();
      clearPendingEmailLink();
      clearV1IdentityCache(queryClient);
      trackEvent('sign_up_complete', { method: 'email' });

      if (profileImageFile) {
        // 계정은 이미 만들어졌다 — 사진만 실패했다고 오류로 멈추면 다시 제출할 때 이메일 중복이 난다.
        try {
          const uploadResult = await uploadImages.mutateAsync([profileImageFile]);
          const uploadedUrl = uploadResult.urls[0];
          if (!uploadedUrl) {
            throw new Error('프로필 사진 업로드 응답에 이미지 URL이 없어요.');
          }

          await updateProfile.mutateAsync({
            realName: normalizedRealName,
            nickname: normalizedNickname,
            profileImageUrl: uploadedUrl,
            phone: profileDraft.phone,
            birthDate: profileDraft.birthDate,
            gender: profileDraft.gender,
          });
        } catch (photoError) {
          reportClientError({
            message: 'Signup profile photo was not saved',
            stack: photoError instanceof Error ? photoError.stack : undefined,
            level: 'warn',
            context: { reason: photoError instanceof V1ApiError ? photoError.code : 'unknown' },
          });
          markSignupPhotoNotice();
        }
      }

      window.sessionStorage.removeItem(onboardingDraftKey);
      clearSignupTermsDocumentIds();
      // 계정이 만들어진 뒤에만 저장한다 — 가입을 그만두면 다음 로그인에 남지 않는다.
      const destination = requestedRedirect();
      if (destination) saveRedirectPath(destination);
      router.replace('/signup/complete');
    } catch (nextError) {
      if (nextError instanceof V1ApiError && nextError.statusCode === 409) {
        if (nextError.code === 'NICKNAME_CONFLICT') {
          nicknameCheck.markTaken(normalizedNickname);
          setStep('account');
          return;
        }
        if (nextError.code === PHONE_CONFLICT_CODE) {
          setPhoneProof(null);
          setRegisteredPhone({ withdrawalPendingUntil: null });
          setStep('verify');
          return;
        }
        emailCheck.markTaken(normalizedEmail);
        setStep('account');
        return;
      }
      if (passwordRule.rejectIfTooCommon(nextError)) {
        setStep('account');
        return;
      }
      if (nextError instanceof V1ApiError && nextError.code === 'PHONE_NOT_VERIFIED') {
        expireProof();
        return;
      }
      if (nextError instanceof V1ApiError && nextError.code === 'TERMS_NOT_READY') {
        setError('필수 약관 문서가 아직 준비되지 않았어요.');
        return;
      }
      if (nextError instanceof V1ApiError && (nextError.code === 'TERMS_REQUIRED' || nextError.code === 'TERMS_DOCUMENT_STALE')) {
        router.replace(signupHrefFor(requestedRedirect()));
        return;
      }
      setError(extractErrorMessage(nextError, '회원가입에 실패했어요.'));
    }
  };
  /** 인증번호 받기 → 인증번호 확인 하나의 버튼. 인증 단계와 만료 뒤 다시 인증받는 자리가 같이 쓴다. */
  const otpAction: AuthStepAction =
    otp.phase === 'idle' || otp.expired
      ? {
          label: otp.expired ? '인증번호 다시 받기' : '인증번호 받기',
          disabled: !isSendablePhone || phoneRequests.issuing,
          loading: phoneRequests.issuing,
          onClick: () => { void otp.requestCode(); },
        }
      : {
          label: '인증번호 확인',
          disabled: otp.code.length !== OTP_CODE_LENGTH || phoneRequests.verifying,
          loading: phoneRequests.verifying,
          onClick: () => { void otp.submitCode(); },
        };
  const otpHint = !isSendablePhone
    ? '휴대폰 번호를 숫자 11자리로 입력해 주세요.'
    : otp.phase === 'sent' && !otp.expired && otp.code.length !== OTP_CODE_LENGTH
      ? '인증번호 6자리를 입력해 주세요.'
      : null;

  // 인증 단계가 아닌데 쓸 수 있는 증명이 없으면 만료된 것이다 — 계정·프로필 입력은 두고 증명만 다시 받는다.
  const reverifyHere = step !== 'verify' && phoneProofToken === null;

  const primary: AuthStepAction =
    step === 'verify'
      ? phoneTaken
        ? {
            label: '다른 번호로 인증하기',
            disabled: false,
            loading: false,
            neutral: true,
            onClick: changePhone,
          }
        : phoneProofToken
        ? {
            // 인증 성공 시 자동으로 넘어가므로 이 버튼은 되돌아온 사용자를 위한 경로다.
            label: '다음',
            disabled: false,
            loading: false,
            onClick: goAccount,
          }
        : otpAction
      : reverifyHere
      ? reverifying
        ? otpAction
        : { label: '다시 인증하기', disabled: false, loading: false, onClick: startReverify }
      : step === 'account'
      ? {
          label: '다음',
          disabled: !accountReady,
          loading: false,
          onClick: goProfile,
        }
      : {
          label: register.isPending ? '가입하는 중...' : '가입하고 계속',
          disabled: profileBlocked,
          loading: false,
          onClick: () => { void submitAccount(); },
        };

  const disabledHint: string | null = primary.disabled
    ? step === 'verify' || reverifyHere
      ? otpHint
      : step === 'account'
        ? !nicknameCheck.verified
          ? duplicateHint('닉네임', nicknameCheck.waiting)
          : !emailCheck.verified
            ? duplicateHint('이메일', emailCheck.waiting)
            : !passwordRule.usable
              ? passwordRule.blockedHint
              : '비밀번호 확인이 일치해야 해요.'
        : profileIssue
          ? SIGNUP_PROFILE_ERROR_MESSAGES[profileIssue]
          : uploadingProfileImage
          ? '프로필 사진을 업로드하는 중이에요.'
          : null
    : null;

  /** 인증번호 칸·오류·남은 시간. 인증 단계와 만료 뒤 다시 인증받는 자리가 같은 조각을 쓴다. */
  const otpParts = (
    <>
      {otp.phase === 'sent' ? (
        <OtpCodeInput idPrefix={otpIdPrefix} otp={otp} verifying={phoneRequests.verifying} />
      ) : null}
      <OtpErrorBanner idPrefix={otpIdPrefix} otp={otp} />
      {otp.phase === 'sent' ? (
        <div style={{ marginTop: -4 }}>
          <OtpRemainingRow idPrefix={otpIdPrefix} otp={otp} issuing={phoneRequests.issuing} />
        </div>
      ) : null}
    </>
  );
  const genderStops = rovingTabIndexes([{ selected: gender === 'male' }, { selected: gender === 'female' }]);

  return (
    <AuthFrame
      stage={AUTH_WELCOME_STAGE}
      // 뒤로가기는 상단 하나뿐이고 목적지는 늘 바로 앞 단계다: 첫 단계는 약관(거기서 다시 /login
      // 으로 나갈 수 있다), 이후 단계는 이전 입력 단계.
      topTitle="회원가입"
      backHref={step === 'verify' ? termsHref : undefined}
      onBack={step === 'verify' ? undefined : goBack}
      fixedAction={<AuthStepCta action={primary} hint={disabledHint} />}
    >
      <div className="tm-auth-body">
        <AuthStepHeader name="회원가입" steps={STEP_ORDER} index={stepIndex} title={copy.title} sub={copy.sub} />

        <RequiredFieldsNote />

        <form className="tm-auth-form tm-auth-signup-form" onSubmit={(event: FormEvent) => event.preventDefault()}>
          {reverifyHere ? (
            <>
              <AlertBanner
                tone="warning"
                assertive
                message="휴대폰 인증이 만료됐어요. 입력한 내용은 그대로 있어요. 다시 인증하면 이어서 가입할 수 있어요."
              />
              {reverifying ? (
                <>
                  <p className="tm-text-caption" style={{ margin: 0, color: 'var(--text-muted)' }}>
                    {formatPhone(phoneDigits)} 번호로 다시 인증해요.
                  </p>
                  {otpParts}
                </>
              ) : null}
            </>
          ) : null}

          {step === 'verify' ? (
            <>
              {proofLapsed ? <AlertBanner tone="warning" assertive message="휴대폰 인증이 만료됐어요. 인증번호를 다시 받아 인증해 주세요." /> : null}
              <label className="tm-auth-field">
                <span className="tm-text-label">휴대폰 번호<RequiredMark /></span>
                <input
                  ref={phoneInputRef}
                  className="tm-input tm-auth-input"
                  type="tel"
                  autoComplete="tel-national"
                  inputMode="numeric"
                  autoFocus={phoneDigits.length === 0}
                  onChange={(event) => {
                    setPhoneDigits(normalizeSeparatedDigits(event.target.value));
                    // 번호가 바뀌면 직전 번호로 받은 증명은 무효다.
                    setPhoneProof(null);
                    setProfileError(null);
                    setRegisteredPhone(null);
                  }}
                  placeholder="010-0000-0000"
                  required
                  value={formatPhone(phoneDigits)}
                />
              </label>

              {phoneTaken ? (
                <SignupPhoneRegisteredCard
                  withdrawalPendingUntil={registeredPhone?.withdrawalPendingUntil ?? null}
                  loginHref={withRedirect('/login/email')}
                  socialLoginHref={withRedirect('/login')}
                  findAccountHref={withRedirect('/auth/find-account')}
                  // 이메일은 이미 적은 경우에만 넘긴다(인증 단계로 되돌아온 사용자). 비밀번호는 가입 화면 밖으로 내보내지 않는다.
                  typedEmail={isPlausibleEmail(normalizedEmail) ? normalizedEmail : null}
                  returnTo={currentRedirect()}
                />
              ) : isSendablePhone && !phoneProofToken ? (
                otpParts
              ) : null}

              {phoneProofToken ? <AuthVerifiedInset message="휴대폰 본인인증이 완료됐어요" /> : null}
            </>
          ) : null}

          {step === 'account' ? (
            <>
              {phoneProofToken ? <AuthVerifiedInset message={`${formatPhone(phoneDigits)} 휴대폰 본인인증이 완료됐어요`} /> : null}
              <label className="tm-auth-field">
                <span className="tm-text-label">닉네임<RequiredMark /></span>
                <input
                  className={`tm-input tm-auth-input ${nicknameError ? 'tm-auth-input-error' : nicknameCheck.verified ? 'tm-auth-input-success' : ''}`}
                  minLength={2}
                  maxLength={40}
                  autoComplete="nickname"
                  autoFocus
                  onChange={(event) => setNickname(event.target.value)}
                  onBlur={nicknameCheck.onBlur}
                  placeholder="활동 닉네임"
                  type="text"
                  value={nickname}
                  aria-invalid={nicknameError ? true : undefined}
                  aria-describedby={nicknameError || nicknameCheck.status === 'checking' || nicknameCheck.verified ? nicknameHelperId : undefined}
                />
                <DuplicateHelper id={nicknameHelperId} status={nicknameCheck.status} error={nicknameError} availableMessage="사용 가능한 닉네임이에요." />
              </label>

              <label className="tm-auth-field">
                <span className="tm-text-label">이메일<RequiredMark /></span>
                <input
                  autoComplete="email"
                  className={`tm-input tm-auth-input ${emailError ? 'tm-auth-input-error' : emailCheck.verified ? 'tm-auth-input-success' : ''}`}
                  onChange={(event) => setEmail(event.target.value)}
                  onBlur={emailCheck.onBlur}
                  placeholder="예: name@email.com"
                  type="email"
                  value={email}
                  aria-invalid={emailError ? true : undefined}
                  aria-describedby={emailError || emailCheck.status === 'checking' || emailCheck.verified ? emailHelperId : undefined}
                />
                <DuplicateHelper id={emailHelperId} status={emailCheck.status} error={emailError} availableMessage="사용 가능한 이메일이에요." />
              </label>

              <AuthPasswordField
                label={<>비밀번호<RequiredMark /></>}
                value={password}
                onChange={setPassword}
                placeholder="8자 이상"
                feedback={passwordRule.feedback}
              />

              <AuthPasswordField
                label={<>비밀번호 확인<RequiredMark /></>}
                value={passwordConfirm}
                onChange={setPasswordConfirm}
                placeholder="비밀번호 다시 입력"
                feedback={passwordMismatch
                  ? { kind: 'error', message: '비밀번호가 일치하지 않아요.' }
                  : passwordMatch
                    ? { kind: 'success', message: '비밀번호가 일치해요.' }
                    : null}
              />
            </>
          ) : null}

          {step === 'profile' ? (
            <>
              <div className="tm-auth-profile-upload">
                {/* 행 전체가 파일 선택 라벨이다 — 아바타·문구·버튼이 각자 같은 일을 하지 않는다. */}
                <label className="tm-auth-profile-upload-main tm-pressable">
                  <span className="tm-auth-profile-preview-trigger">
                    <span className="tm-auth-profile-preview" style={profileImageUrl ? { backgroundImage: optimizedCssUrl(profileImageUrl, PROFILE_PREVIEW_SIZE) } : undefined}>
                      {profileImageUrl ? null : <span className="tm-text-caption">{displayInitials(realName || normalizedNickname, { fallback: 'T' })}</span>}
                    </span>
                    {profileImageUrl ? null : (
                      <span className="tm-auth-profile-preview-badge" aria-hidden="true">
                        <Camera size={13} strokeWidth={2.4} />
                      </span>
                    )}
                    <input className="sr-only" type="file" accept="image/*" onChange={selectProfileImage} disabled={uploadingProfileImage} />
                  </span>
                  <span>
                    <span className="tm-text-label">프로필 사진 <em className="tm-auth-optional">선택 입력</em></span>
                    <span className="tm-text-caption tm-auth-profile-upload-hint">
                      {uploadingProfileImage
                        ? '사진을 읽고 있어요.'
                        : profileImageUrl
                          ? '눌러서 다른 사진으로 바꿀 수 있어요.'
                          : '눌러서 사진을 올려요. 큰 사진은 자동으로 줄여요.'}
                    </span>
                  </span>
                </label>
                {profileImageUrl ? (
                  <button className="tm-btn tm-btn-md tm-btn-ghost" type="button" disabled={uploadingProfileImage} onClick={() => { setProfileImageUrl(''); setProfileImageFile(null); }}>
                    제거
                  </button>
                ) : null}
              </div>

              <div className="tm-auth-field">
                {/* radiogroup 은 label 로 감싸지지 않으므로 aria-labelledby 로 라벨을 직접 물린다 —
                    aria-label="성별" 만 두면 라벨 안의 "(필수)" 가 접근성 이름에서 빠진다. */}
                <span className="tm-text-label" id="signup-gender-label">성별<RequiredMark /></span>
                <div
                  className="tm-auth-segmented"
                  role="radiogroup"
                  aria-labelledby="signup-gender-label"
                  aria-required="true"
                  onKeyDown={onRadioGroupKeyDown}
                >
                  <button
                    className={`tm-auth-segment ${gender === 'male' ? 'tm-auth-segment-active' : ''}`}
                    type="button"
                    role="radio"
                    aria-checked={gender === 'male'}
                    tabIndex={genderStops[0]}
                    onClick={() => { setGender('male'); setProfileError(null); }}
                  >
                    남
                  </button>
                  <button
                    className={`tm-auth-segment ${gender === 'female' ? 'tm-auth-segment-active' : ''}`}
                    type="button"
                    role="radio"
                    aria-checked={gender === 'female'}
                    tabIndex={genderStops[1]}
                    onClick={() => { setGender('female'); setProfileError(null); }}
                  >
                    여
                  </button>
                </div>
              </div>
              <label className="tm-auth-field">
                <span className="tm-text-label">이름<RequiredMark /></span>
                <input
                  className="tm-input tm-auth-input"
                  autoComplete="name"
                  maxLength={40}
                  onChange={(event) => { setRealName(event.target.value); setProfileError(null); }}
                  placeholder="실명 또는 확인 가능한 이름"
                  required
                  type="text"
                  value={realName}
                />
              </label>

              <label className="tm-auth-field">
                <span className="tm-text-label">생년월일<RequiredMark /></span>
                <DatePickerTextInput
                  dateValue={formatBirthDate(birthDateDigits)}
                  inputClassName="tm-auth-input"
                  onDateChange={(value) => { setBirthDateDigits(normalizeSeparatedDigits(value)); setProfileError(null); }}
                  onTextChange={(value) => { setBirthDateDigits(normalizeSeparatedDigits(value)); setProfileError(null); }}
                  placeholder="예: 1995-01-15"
                  required
                  value={formatBirthDate(birthDateDigits)}
                />
                <span
                  className="tm-text-caption"
                  role="status"
                  style={{ color: birthDateDigits.length === 8 && !isSignupAgeEligible(birthDateDigits) ? 'var(--red700)' : 'var(--text-caption)' }}
                >
                  만 14세 이상만 가입할 수 있어요.
                </span>
              </label>
            </>
          ) : null}
        </form>

        {profileError ? (
          <Card pad={16} className="tm-auth-soft-card tm-auth-soft-card-error">
            <div className="tm-text-body-lg">프로필 정보를 확인해 주세요</div>
            <div className="tm-text-caption">{profileError}</div>
          </Card>
        ) : null}

        {error ? (
          <Card pad={16} className="tm-auth-soft-card tm-auth-soft-card-error">
            <div className="tm-text-body-lg">다시 시도해 주세요</div>
            <div className="tm-text-caption">{error}</div>
          </Card>
        ) : null}
      </div>
    </AuthFrame>
  );
}

/** `/signup?redirect=` 로 이어받은 값만 — 저장값은 읽지 않는다. */
function requestedRedirect() {
  return sanitizeRedirectPath(new URLSearchParams(window.location.search).get('redirect'));
}

/** 가입 화면이 이어받은 원래 가려던 곳(소셜 가입의 충돌 출구와 같은 출처). */
function currentRedirect() {
  return requestedRedirect() ?? getSavedRedirectPath();
}

/** 가입을 떠나 로그인·계정 찾기로 갈 때 원래 가려던 곳을 이어 준다. */
function withRedirect(path: string) {
  const redirect = currentRedirect();
  return redirect ? `${path}?redirect=${encodeURIComponent(redirect)}` : path;
}

const DUPLICATE_CHECK_FAILED_MESSAGE = '중복 확인에 실패했어요. 다시 시도해 주세요.';

function duplicateFieldError(
  status: DuplicateCheckStatus,
  messages: { taken: string; invalid: string },
): string | null {
  if (status === 'taken') return messages.taken;
  if (status === 'invalid') return messages.invalid;
  if (status === 'error') return DUPLICATE_CHECK_FAILED_MESSAGE;
  return null;
}

/** 자동 확인이라 "결과를 기다리는 중"과 "다른 값을 넣어야 함"이 갈린다. */
function duplicateHint(label: string, waiting: boolean) {
  return waiting ? `${label}을 확인하고 있어요.` : `사용할 수 있는 ${label}을 입력해 주세요.`;
}

function DuplicateHelper({ id, status, error, availableMessage }: {
  id: string;
  status: DuplicateCheckStatus;
  error: string | null;
  availableMessage: string;
}) {
  if (error) {
    return <span id={id} role="alert" className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-error">{error}</span>;
  }
  if (status === 'checking') {
    return <span id={id} role="status" className="tm-text-caption tm-auth-field-helper">확인하고 있어요.</span>;
  }
  if (status === 'available') {
    return <span id={id} className="tm-text-caption tm-auth-field-helper tm-auth-field-helper-success">{availableMessage}</span>;
  }
  return null;
}
