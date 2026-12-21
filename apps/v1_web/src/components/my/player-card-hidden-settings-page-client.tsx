'use client';

import { ProfilePhotoCropper } from './profile-photo-cropper';
import { useState } from 'react';
import Link from 'next/link';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { Lock } from 'lucide-react';
import { formatMissingProfileFields, getMissingRequiredProfileFields, hasBlockingMissingField } from '@/lib/profile-required-fields';
import { normalizeSeparatedDigits } from '@/components/auth/signup-profile-validation';
import { extractErrorMessage } from '@/lib/error-message';
import {
  useV1Profile,
  useV1PlayerCardHidden,
  useV1UploadImages,
  useV1UpdateProfile,
  useV1UpdatePlayerCardHidden,
  useV1PlayerCardShape,
  useV1UpdatePlayerCardShape,
} from '@/hooks/use-v1-api';
import { ErrorState } from '@/components/v1-ui/primitives';
import { ToggleStateLabel } from './toggle-state-label';

/**
 * 선수 카드 숨김 설정 (Task 155).
 *
 * 카드는 게임화된 물건이라 거부감을 느끼는 사용자가 있다. 컬럼(`playerCardHidden`)은
 * 그 탈출구로 만들었는데 **쓰는 경로가 없어 켤 수가 없었다** -- 이 화면이 그것을 연다.
 *
 * 켜면 마이페이지·공개 프로필·공유 화면에서 카드가 모두 사라진다(서버가 `playerCard: null`).
 * 활동 기록과 프로필 자체는 그대로 남는다 -- 카드만 끄는 것이지 프로필을 숨기는 게 아니다.
 */
export function PlayerCardHiddenSettingsPageClient() {
  const state = useV1PlayerCardHidden();
  const update = useV1UpdatePlayerCardHidden();
  // 에러 분기는 셸 헤더가 유일한 헤더라 그대로 두고, 나머지는 자기 `.tm-desktop-page-head` 를 그리므로 셸 헤더를 끈다(알림 설정과 같은 R3 패턴).
  useShellOverride({ desktopHead: state.isError ? undefined : false });
  const [toggleError, setToggleError] = useState(false);

  if (state.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void state.refetch()} />
      </div>
    );
  }

  const hidden = Boolean(state.data?.hidden);
  const toggle = () => {
    setToggleError(false);
    update.mutate({ hidden: !hidden }, { onError: () => setToggleError(true) });
  };

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">선수 카드</h1>
          </div>
          <section>
            <div className="tm-my-section-label">공개</div>
            {toggleError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }}>
              <button
                className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                onClick={toggle}
                type="button"
                disabled={state.isLoading || update.isPending}
                role="switch"
                aria-checked={hidden}
                aria-label="선수 카드 숨기기"
                style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-body">선수 카드 숨기기</div>
                  <div className="tm-text-caption" style={{ marginTop: 3 }}>
                    {update.isPending
                      ? '저장하는 중이에요…'
                      : hidden
                        ? '지금은 카드가 보이지 않아요. 끄면 다시 보여요.'
                        : '켜면 어디에도 안 보여요.'}
                  </div>
                </div>
                <ToggleStateLabel on={hidden} />
                <span className={`tm-toggle ${hidden ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
              </button>
            </div>
            {/* "숨기면 안 보인다"는 위 토글 서브텍스트가 이미 상태로 말한다(alpha 감사,
                2026-09-26) -- 여기서는 그 범위(어디에 적용되는지)와 안심(뭐가 남는지)만 말한다. */}
            <div className="tm-text-caption tm-my-settings-footnote">
              마이·공개 프로필·공유 화면에서 함께 숨겨요. 기록은 그대로예요.
            </div>
          </section>

          <PlayerCardShapePicker />
          <PlayerCardPhotoAdjust />
        </div>
      </div>
  );
}

/**
 * 카드 사진 위치 맞추기 (사용자 선택 A안 후속, 2026-09-02).
 *
 * 크롭은 업로드 입구(프로필 수정)에서 하지만, **이미 올려 둔 사진**은 그 입구를 다시
 * 지나지 않는다 -- 그 사용자에게는 카드가 계속 엉뚱하게 잘린 채다. 여기서 같은 크롭
 * 모달을 기존 사진으로 열고, 잘라낸 파일을 올린 뒤 프로필의 사진 URL 만 바꾼다.
 * 프로필 수정 폼 전체를 다시 거치게 하지 않는 이유: 사진 하나 고치자고 닉네임 중복
 * 확인·성별 필수 같은 폼 게이트를 다시 통과시키면 "저장이 안 된다"로 읽힌다.
 */
function PlayerCardPhotoAdjust() {
  const profile = useV1Profile();
  const uploadImages = useV1UploadImages();
  const update = useV1UpdateProfile();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 이름·성별이 없는 기존 계정은 서버가 프로필 저장을 거절한다 -- 올리기 전에 막고, 비어 있는 필수 정보를 모두 알리며 프로필 수정으로 안내한다.
  const [missingFields, setMissingFields] = useState<ReturnType<typeof getMissingRequiredProfileFields>>([]);

  const current = profile.data?.profile.profileImageUrl ?? null;
  const pending = uploadImages.isPending || update.isPending;

  const save = async (file: File) => {
    const data = profile.data;
    if (!data) return;
    setError(null);
    const missing = getMissingRequiredProfileFields(data);
    setMissingFields(missing);
    // 서버 저장 API 는 이름·성별이 필수다. 아직 비어 있는(legacy) 계정에서 사진만 바꾸자고
    // 임의의 값을 채워 보내면 개인정보를 조용히 바꾸는 셈이다 -- 프로필 수정으로 안내하고 멈춘다.
    if (hasBlockingMissingField(missing) || (data.profile.gender !== 'male' && data.profile.gender !== 'female')) {
      setOpen(false);
      return;
    }
    setMissingFields([]);
    try {
      const uploaded = await uploadImages.mutateAsync([file]);
      const nextUrl = uploaded.urls[0];
      if (!nextUrl) throw new Error('업로드 응답에 이미지 URL이 없어요.');
      // PATCH /me/profile 은 보내지 않은 필드를 null 로 덮는다(서버 실측 2026-09-02) --
      // 사진만 바꾸더라도 나머지는 지금 값을 그대로 실어 보내야 한다. 이메일은 예외다: 서버가 지금 값을 유지하므로,
      // 캐시의 옛 주소를 실으면 다른 기기에서 바꾼 이메일을 "변경"으로 읽어 400 이 난다.
      await update.mutateAsync({
        realName: data.profile.realName ?? null,
        nickname: data.profile.nickname ?? '',
        bio: data.profile.bio ?? null,
        profileImageUrl: nextUrl,
        phone: data.phone ?? null,
        // 서버는 8자리 숫자만 받는다 -- 시드로 들어간 옛 계정은 '1995-01-01' 형태가 남아 있다.
        birthDate: data.profile.birthDate ? normalizeSeparatedDigits(data.profile.birthDate) || null : null,
        gender: data.profile.gender,
      });
      setOpen(false);
    } catch (err) {
      setError(extractErrorMessage(err, '사진을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'));
      setOpen(false);
    }
  };

  return (
    <section style={{ marginTop: 16 }}>
      <div className="tm-my-section-label">사진</div>
      {missingFields.length > 0 ? (
        <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
          <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>필수 정보를 먼저 입력해 주세요</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>비어 있는 정보: {formatMissingProfileFields(missingFields)}. 프로필에 필수 정보가 있어야 사진을 저장할 수 있어요.</div>
          <Link className="tm-btn tm-btn-md tm-btn-neutral" style={{ marginTop: 12 }} href="/my/profile/edit">
            프로필 수정으로 가기
          </Link>
        </Card>
      ) : null}
      {error ? (
        <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
          <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>{error}</div>
        </Card>
      ) : null}
      <div className="tm-card" style={{ padding: 0 }}>
        {current ? (
          <button
            className="tm-my-menu-row tm-pressable"
            type="button"
            disabled={profile.isLoading || pending}
            onClick={() => {
              setError(null);
              setMissingFields([]);
              setOpen(true);
            }}
            style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer' }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-body">사진 위치 맞추기</div>
              <div className="tm-text-caption" style={{ marginTop: 3 }}>
                {pending ? '저장하는 중이에요…' : '지금 사진에서 카드에 넣을 부분을 다시 골라요'}
              </div>
            </div>
            <ChevronRightIcon size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        ) : (
          <Link className="tm-my-menu-row tm-pressable" href="/my/profile/edit">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-body">사진 올리기</div>
              <div className="tm-text-caption" style={{ marginTop: 3 }}>프로필 수정에서 사진을 올리면 카드에 들어가요</div>
            </div>
            <ChevronRightIcon size={18} strokeWidth={2.2} aria-hidden="true" />
          </Link>
        )}
      </div>
      {open && current ? (
        <ProfilePhotoCropper
          source={current}
          title="카드 사진 위치 맞추기"
          pending={pending}
          onCancel={() => setOpen(false)}
          onCropped={save}
        />
      ) : null}
    </section>
  );
}

/**
 * 카드 모양 선택 (코스메틱 업적).
 *
 * 별도 화면을 만들지 않고 카드 설정 안에 둔다 -- 카드에 관한 설정이 두 곳으로 갈리면
 * 사용자가 "카드 숨기기"와 "카드 모양"을 다른 기능으로 오해한다.
 *
 * 잠긴 모양도 **목록에서 지우지 않고 자물쇠로 보여준다.** 안 보이면 존재를 모르고,
 * 존재를 몰라야 할 이유가 없다 -- 오히려 다음 목표가 되는 게 이 기능의 목적이다.
 */
function PlayerCardShapePicker() {
  const state = useV1PlayerCardShape();
  const update = useV1UpdatePlayerCardShape();
  const [saveError, setSaveError] = useState(false);

  const shape = state.data?.shape ?? 'rect';
  const unlocked = state.data?.unlocked ?? ['rect'];
  const reviewCount = state.data?.reviewCount ?? 0;
  const required = state.data?.requiredForShield ?? 10;

  const options: { key: 'rect' | 'shield'; label: string; sub: string }[] = [
    { key: 'rect', label: '네모', sub: '기본 카드예요' },
    {
      key: 'shield',
      label: '방패',
      sub: unlocked.includes('shield')
        ? '업적으로 열린 모양이에요'
        : `후기 ${required}개를 받으면 열려요 (지금 ${reviewCount}개)`,
    },
  ];

  return (
    <section style={{ marginTop: 16 }}>
      <div className="tm-my-section-label">모양</div>
      {saveError ? (
        <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
          <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
        </Card>
      ) : null}
      <div className="tm-card" style={{ padding: 0 }}>
        {options.map((opt) => {
          const locked = !unlocked.includes(opt.key);
          const selected = shape === opt.key;
          return (
            <button
              key={opt.key}
              className="tm-my-menu-row tm-pressable"
              type="button"
              disabled={locked || state.isLoading || update.isPending}
              aria-pressed={selected}
              aria-label={`카드 모양 ${opt.label}${locked ? ' (잠김)' : ''}`}
              onClick={() => {
                setSaveError(false);
                update.mutate({ shape: opt.key }, { onError: () => setSaveError(true) });
              }}
              style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: locked ? 'default' : 'pointer' }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="tm-text-body" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {/* 아이콘만으로 잠김을 전달하지 않는다 — 옆에 "잠김" 텍스트를 병행한다
                      (teams-page.tsx의 <Lock/>비공개 배지와 같은 관례). 버튼 aria-label에
                      이미 "(잠김)"이 있어 스크린리더에는 중복이지만 그쪽은 aria-hidden으로
                      가려 두 번 읽히지 않는다. */}
                  {locked ? <Lock size={13} aria-hidden="true" style={{ flexShrink: 0 }} /> : null}
                  {locked ? '잠김 · ' : ''}{opt.label}
                </div>
                <div className="tm-text-caption" style={{ marginTop: 3 }}>{opt.sub}</div>
              </div>
              <span
                className="tm-text-caption"
                style={{ minWidth: 24, textAlign: 'right', color: selected ? 'var(--blue700)' : 'var(--text-caption)' }}
                aria-hidden="true"
              >
                {selected ? '선택됨' : ''}
              </span>
            </button>
          );
        })}
      </div>
      <div className="tm-text-caption tm-my-settings-footnote">
        모양만 바뀌어요.
      </div>
    </section>
  );
}
