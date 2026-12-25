'use client';

import { ProfilePhotoCropper } from './profile-photo-cropper';
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { useBackOrigin } from '@/components/v1-ui/use-back-origin';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card, DatePickerTextInput } from '@/components/v1-ui/primitives';
import { onRadioGroupKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useCreateCtaSpace } from '@/components/v1-ui/use-create-cta-space';
import {
  formatBirthDate,
  isValidBirthDateDigits,
  normalizeSeparatedDigits,
  normalizeSignupDisplayName,
} from '@/components/auth/signup-profile-validation';
import { PhoneVerificationCard } from '@/components/auth/phone-verification/phone-verification-card';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { extractErrorMessage } from '@/lib/error-message';
import { sanitizeRedirectPath } from '@/lib/session-storage';
import { emailChangePath, PROFILE_EDIT_PATH } from '@/lib/email-change-path';
import { useV1CheckNickname, useV1Profile, useV1UploadImages, useV1UpdateProfile } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { V1ApiError } from '@/lib/api-client';
import { ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';

type ProfileEditErrors = Partial<Record<'realName' | 'nickname' | 'phone' | 'birthDate' | 'gender' | 'profileImage' | 'form', string>>;

type DuplicateCheckState = {
  status: 'idle' | 'available' | 'taken' | 'error';
  value: string;
};

const SPORTS_SETTINGS_PATH = '/my/settings/sports';

export function ProfileEditPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const origin = useBackOrigin();
  const returnTo = origin ?? sanitizeRedirectPath(searchParams.get('returnTo')) ?? '/my';
  const profile = useV1Profile();
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef, !profile.isPending && !profile.isError && Boolean(profile.data));
  const profileAuthMe = useV1AuthMe();
  const update = useV1UpdateProfile();
  const uploadImages = useV1UploadImages();
  const checkNickname = useV1CheckNickname();
  const { confirm, ConfirmModal } = useConfirm();
  const [realName, setRealName] = useState('');
  const [nickname, setNickname] = useState('');
  const [bio, setBio] = useState('');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [birthDateDigits, setBirthDateDigits] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | ''>('');
  const [profileImageUrl, setProfileImageUrl] = useState('');
  /** 방금 고른 원본 -- 크롭 모달이 열려 있는 동안만 값이 있다. 업로드는 크롭 확인 뒤에 한다. */
  const [cropSource, setCropSource] = useState<File | null>(null);
  const [profileImageName, setProfileImageName] = useState('');
  const [uploadingProfileImage, setUploadingProfileImage] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ProfileEditErrors>({});
  const [nicknameCheck, setNicknameCheck] = useState<DuplicateCheckState>({ status: 'idle', value: '' });
  /** 번호를 바꿨을 때만 채워지는 본인인증 증명. 번호를 다시 고치면 무효가 되므로 함께 비운다. */
  const [phoneProofToken, setPhoneProofToken] = useState<string | null>(null);
  /**
   * 미인증 계정이 이 화면에서 authed 모드로 인증을 끝낸 번호.
   * public 흐름은 proofToken 만 발급하고 계정 상태는 건드리지 않아 가입 도중에만 쓸 수 있다.
   * 이미 로그인한 계정은 authed 흐름이 서버에서 phone·phoneVerifiedAt 을 직접 갱신하므로,
   * 저장 시 증명 토큰을 다시 실어 보낼 필요가 없다.
   */
  const [inlineVerifiedPhone, setInlineVerifiedPhone] = useState<string | null>(null);

  useEffect(() => {
    if (!profile.data) return;
    setRealName(profile.data.profile.realName ?? '');
    setNickname(profile.data.profile.nickname ?? '');
    setBio(profile.data.profile.bio ?? '');
    setPhoneDigits(profile.data.phone ?? '');
    setBirthDateDigits(normalizeSeparatedDigits(profile.data.profile.birthDate ?? ''));
    setGender(profile.data.profile.gender ?? '');
    setProfileImageUrl(profile.data.profile.profileImageUrl ?? '');
    setProfileImageName('');
    setNicknameCheck({ status: 'idle', value: '' });
    setPhoneProofToken(null);
    // 서버에서 다시 읽어온 번호로 폼을 맞추므로, 직전 인라인 인증 표시도 함께 정리한다
    // (authed 인증이 끝났으면 authMe 의 phoneVerified 가 이미 true 라 카드가 다시 뜨지 않는다).
    setInlineVerifiedPhone(null);
  }, [profile.data]);

  // loading/error 상태에선 테이블 기본값(desktopHead:true)을 쓰고, success 분기만 자기
  // `.tm-desktop-page-head`를 직접 그려 제너릭 데스크톱 헤더를 꺼야 한다(§1.9 표 R3 참조). Hooks 규칙 때문에 이 호출 자체는 조건부 return보다 위,
  // 매 렌더 항상 실행한다 — 값만 success 여부로 갈린다(undefined면 테이블 기본값이 그대로
  // 살아남는다, team-schedules-page.tsx의 동일 패턴 참조).
  useShellOverride({ backHref: returnTo, desktopHead: profile.isPending || profile.isError || !profile.data ? undefined : false });

  if (profile.isPending) {
    return <PageSkeleton variant="detail" />;
  }

  if (profile.isError || !profile.data) {
    return (
      <div className="tm-my-shell">
        <ErrorState
          message="프로필 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
          onRetry={() => void profile.refetch()}
        />
      </div>
    );
  }

  const originalNickname = profile.data.profile.nickname ?? '';
  const accountEmail = profile.data.email ?? '';
  const originalPhone = profile.data.phone ?? '';
  const phoneChanged = phoneDigits !== originalPhone;
  /**
   * 계정이 미인증인 게 확인된 경우에만 다르게 취급한다 — authMe 가 아직 안 왔거나 실패했을 때
   * 미인증으로 단정하면 멀쩡한 사용자의 저장까지 막힌다(서버가 최종 게이트이므로 여기선 안내만).
   */
  const accountPhoneUnverified = profileAuthMe.data?.verification?.phoneVerified === false;
  /** authed 흐름으로 방금 인증한 번호 — 서버가 phone·phoneVerifiedAt 을 이미 갱신했다. */
  const phoneVerifiedInline = inlineVerifiedPhone !== null && inlineVerifiedPhone === phoneDigits;
  const phoneNeedsProof = phoneChanged && Boolean(phoneDigits) && !phoneVerifiedInline;
  const showPhoneVerification =
    phoneDigits.length === 11 && !phoneVerifiedInline && (phoneChanged || accountPhoneUnverified);
  const normalizedNickname = nickname.trim();
  const normalizedRealName = normalizeSignupDisplayName(realName);
  const nicknameChanged = normalizedNickname !== originalNickname;
  const nicknameVerified = !nicknameChanged || (nicknameCheck.status === 'available' && nicknameCheck.value === normalizedNickname);
  const isBlocked = update.isPending || uploadingProfileImage || checkNickname.isPending || !nicknameVerified || !gender || !normalizedRealName;
  // 이메일 변경·운동 정보 화면으로 가면 이 폼에서 고친 값은 저장되지 않고 사라진다 — 저장된 값과 다른 칸이 있을 때만 먼저 묻는다.
  const storedProfile = profile.data.profile;
  const formDirty = normalizedRealName !== normalizeSignupDisplayName(storedProfile.realName ?? '')
    || bio.trim() !== (storedProfile.bio ?? '')
    || nicknameChanged
    || phoneChanged
    || birthDateDigits !== normalizeSeparatedDigits(storedProfile.birthDate ?? '')
    || gender !== (storedProfile.gender ?? '')
    || profileImageUrl !== (storedProfile.profileImageUrl ?? '');

  const runNicknameCheck = () => {
    setFieldErrors((current) => ({ ...current, nickname: undefined, form: undefined }));
    if (!nicknameChanged) {
      setNicknameCheck({ status: 'available', value: normalizedNickname });
      return;
    }
    if (normalizedNickname.length < 2) {
      setFieldErrors((current) => ({ ...current, nickname: '닉네임은 2자 이상 입력해 주세요.' }));
      setNicknameCheck({ status: 'idle', value: '' });
      return;
    }

    checkNickname.mutate(normalizedNickname, {
      onSuccess: (result) => {
        setNicknameCheck({ status: result.available ? 'available' : 'taken', value: normalizedNickname });
        setFieldErrors((current) => ({ ...current, nickname: result.available ? undefined : '이미 사용 중인 닉네임이에요.' }));
      },
      onError: () => {
        setNicknameCheck({ status: 'error', value: normalizedNickname });
        setFieldErrors((current) => ({ ...current, nickname: '확인하지 못했어요. 다시 시도해 주세요.' }));
      },
    });
  };

  const confirmLeaveDirtyForm = async (message: string) => {
    if (!formDirty) return true;
    return confirm({ title: '저장하지 않은 변경이 있어요', message, confirmLabel: '계속하기' });
  };

  const startSportsSettings = async () => {
    if (!(await confirmLeaveDirtyForm('운동 정보를 바꾸러 가면 지금 고친 내용은 저장되지 않고 사라져요. 계속할까요?'))) return;
    router.push(SPORTS_SETTINGS_PATH);
  };

  const startEmailChange = async () => {
    if (!(await confirmLeaveDirtyForm('이메일을 바꾸러 가면 지금 고친 내용은 저장되지 않고 사라져요. 계속할까요?'))) return;
    // 돌아올 때 이 화면의 `?returnTo=` 같은 쿼리까지 되살리도록 지금 주소를 그대로 싣는다.
    const query = searchParams.toString();
    router.push(emailChangePath(query ? `${PROFILE_EDIT_PATH}?${query}` : PROFILE_EDIT_PATH));
  };

  const selectProfileImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setFieldErrors((current) => ({ ...current, profileImage: undefined, form: undefined }));
    // 같은 파일을 다시 고를 수 있게 비운다 -- 크롭을 취소했다가 같은 사진을 다시 고르면
    // change 이벤트가 안 나는 문제가 있다.
    event.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setFieldErrors((current) => ({ ...current, profileImage: '이미지 파일만 선택할 수 있어요.' }));
      return;
    }

    // 용량으로 거부하지 않는다(2026-08-25 사용자 확정). 바로 올리지 않고 **크롭 모달**을
    // 먼저 띄운다(사용자 선택 A안, 2026-09-02) -- 선수 카드가 사진의 얼굴 위치를 모르는
    // 문제는 입력을 얼굴 중심 정사각으로 정규화하는 것이 유일한 근본 해결이다.
    // 크롭 결과(768² WebP/JPEG)는 2MB 를 훨씬 밑돌아 업로드 훅의 재압축을 타지 않는다.
    setCropSource(file);
  };

  const uploadCroppedProfileImage = async (file: File) => {
    setUploadingProfileImage(true);
    try {
      const result = await uploadImages.mutateAsync([file]);
      const nextUrl = result.urls[0];
      if (!nextUrl) {
        throw new Error('업로드 응답에 이미지 URL이 없어요.');
      }
      setProfileImageUrl(nextUrl);
      setProfileImageName(cropSource?.name ?? file.name);
      setCropSource(null);
    } catch (err) {
      setCropSource(null);
      setFieldErrors((current) => ({
        ...current,
        profileImage: extractErrorMessage(err, '이미지를 업로드하지 못했어요. 다시 선택해 주세요.'),
      }));
    } finally {
      setUploadingProfileImage(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldErrors({});

    // 가입(온보딩)에서 필수로 받는 값이라 프로필 수정에서도 비울 수 없다.
    if (!normalizedRealName) {
      setFieldErrors({ realName: '이름을 입력해 주세요.' });
      return;
    }

    if (normalizedNickname.length < 2) {
      setFieldErrors({ nickname: '닉네임은 2자 이상 입력해 주세요.' });
      return;
    }

    if (!nicknameVerified) {
      setFieldErrors({ nickname: '닉네임 중복 확인이 필요해요.' });
      return;
    }

    if (phoneDigits && phoneDigits.length !== 11) {
      setFieldErrors({ phone: '휴대폰 번호는 숫자 11자리로 입력해 주세요.' });
      return;
    }

    // 번호를 바꿨다면 서버가 본인인증 증명을 요구한다(가입과 동일). 저장 버튼을 눌러서야
    // 알게 되면 입력을 다 마친 뒤 되돌아가야 하므로, 아래 필드에 인증 카드를 함께 띄운다.
    if (phoneNeedsProof && !phoneProofToken) {
      setFieldErrors({ phone: '변경한 번호로 본인인증을 완료해 주세요.' });
      return;
    }

    // 미인증이라는 이유만으로 저장을 막지 않는다. 인증 도입 이전에 가입한 레거시 계정도
    // 자기 프로필은 고칠 수 있어야 한다 — 서버의 쓰기 게이트도 /me 를 열어 두고 있다.
    // 번호를 바꾸는 경우만 위에서 증명을 요구하며, 그건 서버가 최종적으로 다시 강제한다.

    if (birthDateDigits && (birthDateDigits.length !== 8 || !isValidBirthDateDigits(birthDateDigits))) {
      setFieldErrors({ birthDate: '올바른 생년월일을 입력해 주세요. (예: 1995-01-15)' });
      return;
    }

    if (!gender) {
      setFieldErrors({ gender: '성별을 선택해 주세요.' });
      return;
    }

    try {
      await update.mutateAsync({
        realName: normalizedRealName,
        nickname: normalizedNickname,
        bio: bio.trim() || null,
        // 이메일은 보내지 않는다 — 서버가 지금 이메일을 그대로 두고, 바꾸려면 새 주소 인증이 필요한 별도 화면을 거친다.
        profileImageUrl: profileImageUrl || null,
        phone: phoneDigits || null,
        // authed 인증으로 서버 번호가 이미 바뀐 경우엔 서버 기준 phoneChanged 가 false 라 증명이 필요 없다.
        phoneProofToken: phoneNeedsProof ? phoneProofToken : null,
        birthDate: birthDateDigits || null,
        gender,
      });
      router.replace(returnTo);
    } catch (nextError) {
      if (nextError instanceof V1ApiError && nextError.statusCode === 409 && (nextError.code === 'NICKNAME_CONFLICT' || nextError.code === 'PHONE_CONFLICT')) {
        setFieldErrors({
          [nextError.code === 'NICKNAME_CONFLICT' ? 'nickname' : 'phone']: nextError.code === 'NICKNAME_CONFLICT'
            ? '이미 사용 중인 닉네임이에요.'
            : '이미 가입된 휴대폰 번호예요.',
          form: '이미 가입된 정보가 있어요. 다른 정보를 사용해 주세요.',
        });
        return;
      }
      setFieldErrors({ form: extractErrorMessage(nextError, '저장하지 못했어요. 다시 시도해 주세요.') });
    }
  };
  const genderStops = rovingTabIndexes([{ selected: gender === 'male' }, { selected: gender === 'female' }]);

  return (
    <>
      {ConfirmModal}
      <form className="tm-create-shell tm-profile-edit-shell tm-my-profile-edit-desktop tm-content-enter" id="v1-profile-edit-form" onSubmit={submit}>
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={returnTo}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">프로필 수정</h1>
        </div>
        <section className="tm-my-profile-head">
          <UserAvatar imageUrl={profileImageUrl} size={72} className="tm-auth-profile-preview" />
          <div>
            <div className="tm-text-body-lg">프로필 사진</div>
            <div className="tm-text-caption" style={{ marginTop: 4 }}>매치 목록과 신청서에 함께 보여요.</div>
            <div className="tm-auth-profile-upload-body" style={{ marginTop: 12 }}>
              <label className="tm-btn tm-btn-md tm-btn-neutral">
                {uploadingProfileImage ? '올리는 중' : profileImageUrl ? '사진 변경' : '사진 선택'}
                <input className="sr-only" type="file" accept="image/*" onChange={selectProfileImage} disabled={uploadingProfileImage} />
              </label>
              {profileImageUrl ? (
                <button className="tm-btn tm-btn-md tm-btn-ghost" type="button" disabled={uploadingProfileImage} onClick={() => { setProfileImageUrl(''); setProfileImageName(''); }}>
                  제거
                </button>
              ) : null}
              <span className="tm-text-caption">{profileImageName || '이미지 1장 — 얼굴 위치를 맞춘 뒤 올려요'}</span>
            </div>
            {fieldErrors.profileImage ? <div className="tm-text-caption tm-auth-field-helper-error" style={{ marginTop: 8 }}>{fieldErrors.profileImage}</div> : null}
          </div>
        </section>
        {cropSource ? (
          <ProfilePhotoCropper
            source={cropSource}
            pending={uploadingProfileImage}
            onCancel={() => setCropSource(null)}
            onCropped={uploadCroppedProfileImage}
          />
        ) : null}
        <label className="tm-create-field">
          <span className="tm-text-label">이름</span>
          <input
            autoComplete="name"
            className={`tm-input ${fieldErrors.realName ? 'tm-auth-input-error' : ''}`}
            value={realName}
            onChange={(event) => {
              setRealName(event.target.value);
              setFieldErrors((current) => ({ ...current, realName: undefined }));
            }}
            maxLength={40}
            required
            aria-required="true"
            aria-invalid={fieldErrors.realName ? true : undefined}
            aria-describedby={fieldErrors.realName ? 'profile-realName-error' : undefined}
          />
          {fieldErrors.realName ? <span id="profile-realName-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.realName}</span> : null}
        </label>
        {/* 한 줄 소개 (Task 154 P1) -- 컬럼은 오래전부터 있었지만 저장 경로가 없어
            프로덕션 245개 프로필 중 값이 들어간 게 1건뿐이었다. 300자 상한은 공개
            프로필에서 카드 한 장에 접힘 없이 들어가는 분량 기준. */}
        <div className="tm-create-field">
          <label className="tm-text-label" htmlFor="v1-profile-bio">한 줄 소개</label>
          <textarea
            id="v1-profile-bio"
            className="tm-input"
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            maxLength={300}
            rows={3}
            placeholder="어떤 선수인지 소개해 주세요"
            style={{ resize: 'vertical', minHeight: 76 }}
            aria-describedby="v1-profile-bio-counter"
          />
          <span id="v1-profile-bio-counter" className="tm-text-caption">
            공개 프로필에 표시돼요 · {bio.length}/300
          </span>
        </div>
        <div className="tm-create-field">
          <label className="tm-text-label" htmlFor="v1-profile-nickname">닉네임</label>
          <span className="tm-auth-field-with-action">
            <input
              id="v1-profile-nickname"
              className={`tm-input ${fieldErrors.nickname ? 'tm-auth-input-error' : nicknameVerified && nicknameChanged ? 'tm-auth-input-success' : ''}`}
              value={nickname}
              onChange={(event) => {
                setNickname(event.target.value);
                setNicknameCheck({ status: 'idle', value: '' });
                setFieldErrors((current) => ({ ...current, nickname: undefined }));
              }}
              autoComplete="nickname"
              maxLength={40}
              required
              aria-invalid={fieldErrors.nickname ? true : undefined}
              aria-describedby={fieldErrors.nickname || (nicknameVerified && nicknameChanged) ? 'v1-profile-nickname-helper' : undefined}
            />
            <button className="tm-btn tm-btn-md tm-btn-neutral" disabled={checkNickname.isPending || !nicknameChanged || normalizedNickname.length < 2} onClick={runNicknameCheck} type="button" aria-label="닉네임 중복 확인">
              {checkNickname.isPending ? '확인 중' : nicknameChanged ? '중복 확인' : '변경 없음'}
            </button>
          </span>
          {fieldErrors.nickname || (nicknameVerified && nicknameChanged) ? (
            <span
              id="v1-profile-nickname-helper"
              role={fieldErrors.nickname ? 'alert' : undefined}
              className={`tm-text-caption ${fieldErrors.nickname ? 'tm-auth-field-helper-error' : 'tm-auth-field-helper-success'}`}
            >
              {fieldErrors.nickname ?? '사용 가능한 닉네임이에요.'}
            </span>
          ) : null}
        </div>
        <div className="tm-create-field">
          <label className="tm-text-label" htmlFor="v1-profile-email">이메일</label>
          <span className="tm-auth-field-with-action">
            {/* 이메일은 이 폼에서 직접 고치지 않는다 — 새 주소로 인증번호를 받아야 바뀌는 별도 화면으로 간다. */}
            <input
              id="v1-profile-email"
              className="tm-input"
              value={accountEmail}
              placeholder="등록된 이메일이 없어요"
              type="email"
              readOnly
              aria-describedby="v1-profile-email-helper"
            />
            <button className="tm-btn tm-btn-md tm-btn-neutral" onClick={() => void startEmailChange()} type="button" aria-label={accountEmail ? '이메일 변경' : '이메일 등록'}>
              {accountEmail ? '변경' : '등록'}
            </button>
          </span>
          <span id="v1-profile-email-helper" className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
            이메일을 바꾸려면 새 주소로 인증이 필요해요.
          </span>
        </div>
        <label className="tm-create-field">
          <span className="tm-text-label">휴대폰 번호</span>
          <input
            autoComplete="tel-national"
            className={`tm-input ${fieldErrors.phone ? 'tm-auth-input-error' : ''}`}
            inputMode="numeric"
            maxLength={13}
            placeholder="010-0000-0000"
            type="tel"
            value={formatPhone(phoneDigits)}
            onChange={(event) => {
              setPhoneDigits(toDigits(event.target.value, 11));
              // 번호가 바뀌면 직전 번호로 받은 증명은 더 이상 유효하지 않다.
              setPhoneProofToken(null);
              setInlineVerifiedPhone(null);
              setFieldErrors((current) => ({ ...current, phone: undefined }));
            }}
            aria-invalid={fieldErrors.phone ? true : undefined}
            aria-describedby={fieldErrors.phone ? 'profile-phone-error' : undefined}
          />
          {fieldErrors.phone ? <span id="profile-phone-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.phone}</span> : null}
          {phoneVerifiedInline ? (
            <span className="tm-text-caption tm-auth-field-helper-success">
              본인인증이 완료됐어요. 저장을 눌러 프로필을 마저 저장해 주세요.
            </span>
          ) : phoneChanged && !phoneProofToken ? (
            <span className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              번호를 바꾸면 본인인증을 다시 해야 해요.
            </span>
          ) : accountPhoneUnverified ? (
            <span className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              아직 본인인증 전이에요. 프로필 저장은 그대로 되지만, 팀·대회·채팅을 이용하려면 인증이 필요해요.
            </span>
          ) : null}
        </label>

        {/*
          번호를 바꿨거나 계정이 아직 미인증이면 이 자리에서 인증을 끝낼 수 있게 카드를 띄운다.
          미인증 계정에는 authed 흐름을 쓴다 — public(proofToken) 흐름은 가입 중에만 쓸 수 있고,
          이미 로그인한 계정의 phone·phoneVerifiedAt 을 서버가 직접 갱신해 주는 쪽이 authed 다.
          저장을 막는 장치가 아니라 인증을 여기서 끝낼 수 있게 해 주는 안내다.
        */}
        {showPhoneVerification ? (
          <PhoneVerificationCard
            mode={accountPhoneUnverified ? 'authed' : 'public'}
            phone={phoneDigits}
            onVerified={(token) => {
              if (accountPhoneUnverified) setInlineVerifiedPhone(phoneDigits);
              else setPhoneProofToken(token ?? null);
              setFieldErrors((current) => ({ ...current, phone: undefined }));
            }}
          />
        ) : null}
        <label className="tm-create-field">
          <span className="tm-text-label">생년월일</span>
          <DatePickerTextInput
            dateValue={formatBirthDate(birthDateDigits)}
            inputClassName={fieldErrors.birthDate ? 'tm-auth-input-error' : ''}
            value={formatBirthDate(birthDateDigits)}
            onTextChange={(value) => {
              setBirthDateDigits(toDigits(value, 8));
              setFieldErrors((current) => ({ ...current, birthDate: undefined }));
            }}
            onDateChange={(value) => {
              setBirthDateDigits(toDigits(value, 8));
              setFieldErrors((current) => ({ ...current, birthDate: undefined }));
            }}
            placeholder="예: 1995-01-15"
            aria-invalid={fieldErrors.birthDate ? true : undefined}
            aria-describedby={fieldErrors.birthDate ? 'profile-birthDate-error' : undefined}
          />
          {fieldErrors.birthDate ? <span id="profile-birthDate-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.birthDate}</span> : null}
        </label>
        <div className="tm-create-field">
          <span className="tm-text-label">성별</span>
          <div
            className="tm-auth-segmented"
            role="radiogroup"
            aria-label="성별"
            aria-invalid={fieldErrors.gender ? true : undefined}
            aria-describedby={fieldErrors.gender ? 'profile-gender-error' : undefined}
            onKeyDown={onRadioGroupKeyDown}
          >
            <button className={`tm-auth-segment ${gender === 'male' ? 'tm-auth-segment-active' : ''}`} type="button" role="radio" aria-checked={gender === 'male'} tabIndex={genderStops[0]} onClick={() => {
              setGender('male');
              setFieldErrors((current) => ({ ...current, gender: undefined }));
            }}>
              남
            </button>
            <button className={`tm-auth-segment ${gender === 'female' ? 'tm-auth-segment-active' : ''}`} type="button" role="radio" aria-checked={gender === 'female'} tabIndex={genderStops[1]} onClick={() => {
              setGender('female');
              setFieldErrors((current) => ({ ...current, gender: undefined }));
            }}>
              여
            </button>
          </div>
          {fieldErrors.gender ? (
            <span id="profile-gender-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.gender}</span>
          ) : null}
        </div>

        {/* 지면에 색을 까므로 그 위 보조 텍스트를 함께 올린다(globals.css .tm-on-tint).
            blue50 에서 4.11:1, red50 에서 4.02:1 로 둘 다 기준 아래였다. */}
        <Card pad={16} className="tm-on-tint" style={{ marginTop: 16, background: fieldErrors.form ? 'var(--red50)' : 'var(--blue50)' }}>
          <div className="tm-text-label">{fieldErrors.form ?? '프로필 정보만 저장돼요.'}</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>
            <Link
              className="tm-auth-inline-link"
              href={SPORTS_SETTINGS_PATH}
              style={{ display: 'inline-block', padding: '13px 0', margin: '-13px 0' }}
              onClick={(event) => {
                if (!formDirty) return;
                event.preventDefault();
                void startSportsSettings();
              }}
            >
              종목·지역은 '운동 정보'에서 바꿔요<span aria-hidden="true"> ›</span>
            </Link>
          </div>
        </Card>
      </form>
      {/*
        (1) 모바일: tm-fixed-cta가 생년월일 필드를 가리지 않도록 form shell에
            padding-bottom을 safe-area 포함 계산값으로 덮어씁니다. (globals.css 참조)
        (2) 데스크톱: position:static 으로 전환해 폼 흐름 맨 끝에 위치시킵니다.
            tm-my-profile-edit-cta 데스크톱 override는 desktop/my.css에서 처리합니다.
      */}
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-my-profile-edit-cta">
        <button className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" type="submit" form="v1-profile-edit-form" disabled={isBlocked}>
          {update.isPending ? '저장 중' : '프로필 저장'}
        </button>
        {!normalizedRealName ? (
          <div className="tm-text-micro tm-auth-fixed-reason">이름을 입력해 주세요.</div>
        ) : !gender ? (
          <div className="tm-text-micro tm-auth-fixed-reason">성별을 선택해 주세요.</div>
        ) : !nicknameVerified ? (
          <div className="tm-text-micro tm-auth-fixed-reason">변경한 닉네임은 중복 확인 후 저장할 수 있어요.</div>
        ) : null}
      </div>
    </>
  );
}

function toDigits(value: string, maxLength: number) {
  return value.replace(/\D/g, '').slice(0, maxLength);
}

function formatPhone(value: string) {
  if (value.length <= 3) return value;
  if (value.length <= 7) return `${value.slice(0, 3)}-${value.slice(3)}`;
  return `${value.slice(0, 3)}-${value.slice(3, 7)}-${value.slice(7)}`;
}
