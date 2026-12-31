'use client';

import { ImagePlus, RotateCcw } from 'lucide-react';
import { useId, useRef } from 'react';
import { AdminButton } from '@/components/admin';
import {
  PromoHomePreview,
  PromoListPreview,
  type PromoPreviewFallback,
} from '@/components/admin/promo-card-preview';

export type TournamentPromoCardValue = {
  enabled: boolean;
  title: string;
  subtitle: string;
  imageUrl: string;
  badgeText: string;
  dateText: string;
  teamsText: string;
  locationText: string;
  prizeText: string;
  priority: string;
};

type PromoCardFieldsProps = {
  variant: 'home' | 'list';
  value: TournamentPromoCardValue;
  onChange: (value: TournamentPromoCardValue) => void;
  fallback: PromoPreviewFallback;
  onSelectImage?: (file: File) => void;
  uploading?: boolean;
  disabled?: boolean;
  priorityError?: string;
  /**
   * 날짜/장소/상금 문구를 대회 정보에서 다시 만들어 채운다. 넘기지 않으면 버튼이
   * 나오지 않는다 — 이미 저장된 대회를 고치는 화면에서는 관리자가 정한 문구를
   * 임의로 되돌리지 않기 위해 생략한다.
   */
  onResetFacts?: () => void;
  /**
   * 되돌릴 것이 있는가 — 관리자가 사실 문구를 하나라도 직접 고쳤는지. false 면 버튼을
   * 눌러도 바뀔 게 없어 무반응처럼 보이므로 비활성으로 두고, 그 이유를 버튼 아래 문구로
   * 함께 띄운다.
   */
  canResetFacts?: boolean;
  /**
   * 이 자리를 비워뒀을 때 실제로 노출될 기본 이미지 — 보통 대회 커버지만, 커버가 없으면
   * 다른 홍보 자리의 이미지일 수도 있다(resolveTournamentImage 의 폴백 순서). 호출자가 자기
   * 자리를 뺀 폴백 결과를 계산해 넘겨야 미리보기가 공개 화면과 어긋나지 않는다.
   */
  defaultImageUrl?: string | null;
  /**
   * 켠 것만 펼친다 — 꺼진 카드는 입력·미리보기를 렌더하지 않고 한 줄 요약만 둔다. 입력값은
   * 상태에 그대로 남아 다시 켜면 돌아온다. 이미 저장된 대회를 고치는 화면은 항상 펼친다.
   */
  collapsible?: boolean;
};

const inputBaseClass =
  'h-[44px] w-full rounded-xl border bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50';
const inputClass = `${inputBaseClass} border-[var(--border)] focus:border-blue-500`;
const inputErrorClass = `${inputBaseClass} border-[var(--red700)] focus:border-[var(--red700)]`;

export function PromoCardFields({
  variant,
  value,
  onChange,
  fallback,
  onSelectImage,
  uploading = false,
  disabled = false,
  priorityError,
  defaultImageUrl,
  onResetFacts,
  canResetFacts = true,
  collapsible = false,
}: PromoCardFieldsProps) {
  const generatedId = useId().replaceAll(':', '');
  const fileRef = useRef<HTMLInputElement>(null);
  const prefix = `promo-${variant}-${generatedId}`;
  const update = <K extends keyof TournamentPromoCardValue>(
    key: K,
    fieldValue: TournamentPromoCardValue[K],
  ) => onChange({ ...value, [key]: fieldValue });
  // 비활성 사유는 눈에 보이는 문구로 낸다 — disabled 버튼은 포인터 이벤트가 안 가서
  // title 툴팁이 뜨지 않고(터치 기기엔 hover 자체가 없다), 탭 순서에서도 빠져 키보드·
  // 스크린리더 사용자에게 이유가 닿지 않는다.
  const resetHintId = `${prefix}-reset-hint`;
  const showResetHint = Boolean(onResetFacts) && !canResetFacts;
  const trimmedDefaultImageUrl = defaultImageUrl?.trim() ?? '';
  const usingDefaultImage = !value.imageUrl.trim() && Boolean(trimmedDefaultImageUrl);
  const isHome = variant === 'home';
  const cardTitle = isHome ? '홈 오늘의 추천' : '대회 목록 상단';
  const defaultBadge = isHome ? '참가팀 모집 중' : '추천 대회';
  const introOnlyHint = '홈 배너에는 나오지 않고 서비스 소개 화면에만 쓰여요.';
  const bodyId = `${prefix}-body`;
  // 사실 문구(날짜·장소·상금)는 대회 정보로 자동 채워지므로 "입력한 항목"에서 뺀다.
  const keptCount = [value.title, value.subtitle, value.badgeText, value.teamsText, value.imageUrl].filter(
    (text) => text.trim(),
  ).length;
  const previewFields = {
    title: value.title,
    subtitle: value.subtitle,
    badgeText: value.badgeText,
    imageUrl: value.imageUrl.trim() || trimmedDefaultImageUrl,
    dateText: value.dateText,
    teamsText: value.teamsText,
    locationText: value.locationText,
    prizeText: value.prizeText,
  };

  // 우선순위 오류가 있으면 접어 둔 채로 두지 않는다 — 오류 입력이 보여야 고칠 수 있다.
  const folded = collapsible && !value.enabled && !priorityError;

  // 접힘·펼침이 같은 헤더(같은 스위치 노드)를 공유한다 — 분기별로 버튼이 따로 있으면 누를 때
  // 언마운트돼 포커스가 body 로 떨어진다.
  return (
    <section
      className={`rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] ${
        folded ? 'px-4 py-2' : 'p-4'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{cardTitle}</h3>
          <p className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-caption)]">
            {folded
              ? `꺼짐${keptCount > 0 ? ` · 입력한 항목 ${keptCount}개 보관 중` : ''}`
              : '저장 전에 실제 카드 형태를 확인할 수 있어요.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onResetFacts && !folded ? (
            <AdminButton
              type="button"
              variant="secondary"
              size="md"
              onClick={onResetFacts}
              disabled={disabled || !canResetFacts}
              title={canResetFacts ? '날짜·장소·상금 문구를 대회 정보로 다시 채워요.' : undefined}
              aria-label="날짜·장소·상금 문구를 대회 정보로 다시 채우기"
              aria-describedby={showResetHint ? resetHintId : undefined}
              icon={<RotateCcw size={14} aria-hidden="true" />}
              className="min-h-[44px] shrink-0 px-3 text-[length:var(--font-size-caption)]"
            >
              {/* 좁은 화면에서 라벨 전체를 쓰면 두 줄로 접혀 카드 헤더가 무너진다. */}
              <span className="hidden sm:inline">날짜·장소·상금 다시 채우기</span>
              <span className="sm:hidden">다시 채우기</span>
            </AdminButton>
          ) : null}
          {collapsible ? (
            <button
              type="button"
              role="switch"
              aria-checked={value.enabled}
              aria-controls={folded ? undefined : bodyId}
              aria-label={`${cardTitle} 노출`}
              onClick={() => update('enabled', !value.enabled)}
              disabled={disabled}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className={`tm-toggle ${value.enabled ? 'tm-toggle-on' : ''}`}
              />
            </button>
          ) : (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-[var(--card-surface)] px-3 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-body)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-500">
              <input
                type="checkbox"
                checked={value.enabled}
                onChange={(event) => update('enabled', event.target.checked)}
                disabled={disabled}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={`tm-toggle ${value.enabled ? 'tm-toggle-on' : ''}`}
              />
              노출
            </label>
          )}
        </div>
      </div>

      {showResetHint && !folded ? (
        <p id={resetHintId} className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-caption)] sm:text-right">
          직접 고친 문구가 없어서 되돌릴 것이 없어요.
        </p>
      ) : null}

      {folded ? null : (
        <div id={bodyId}>
          <div className="mt-4">
            {isHome ? (
              <PromoHomePreview fields={previewFields} fallback={fallback} />
            ) : (
              <PromoListPreview fields={previewFields} fallback={fallback} />
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field id={`${prefix}-title`} label="카드 제목" hint="비우면 대회 이름이 그대로 나와요.">
              <input
                id={`${prefix}-title`}
                value={value.title}
                onChange={(event) => update('title', event.target.value)}
                disabled={disabled}
                maxLength={120}
                aria-describedby={`${prefix}-title-hint`}
                placeholder={fallback.title || '대회 이름'}
                className={inputClass}
              />
            </Field>
            <Field id={`${prefix}-badge`} label="배지" hint={`비우면 「${defaultBadge}」 라벨이 나와요.`}>
              <input
                id={`${prefix}-badge`}
                value={value.badgeText}
                onChange={(event) => update('badgeText', event.target.value)}
                disabled={disabled}
                maxLength={60}
                aria-describedby={`${prefix}-badge-hint`}
                placeholder={defaultBadge}
                className={inputClass}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field
                id={`${prefix}-subtitle`}
                label="소개 문구"
                hint={isHome ? '홈 배너에는 나오지 않아요.' : '날짜·강조·장소·상금 문구 중 하나라도 적으면 나오지 않아요.'}
              >
                <input
                  id={`${prefix}-subtitle`}
                  value={value.subtitle}
                  onChange={(event) => update('subtitle', event.target.value)}
                  disabled={disabled}
                  maxLength={300}
                  aria-describedby={`${prefix}-subtitle-hint`}
                  className={inputClass}
                />
              </Field>
            </div>
            <Field id={`${prefix}-date`} label="날짜 문구" hint={isHome ? '제목 아래 한 줄이에요. 비우면 대회 장소가 대신 나와요.' : '「다시 채우기」를 누르면 대회 일정으로 채워요.'}>
              <input
                id={`${prefix}-date`}
                value={value.dateText}
                onChange={(event) => update('dateText', event.target.value)}
                disabled={disabled}
                maxLength={120}
                aria-describedby={`${prefix}-date-hint`}
                className={inputClass}
              />
            </Field>
            <Field
              id={`${prefix}-teams`}
              label="강조 문구"
              hint={isHome ? introOnlyHint : '날짜와 장소 사이에 들어가는 자유 문구예요. 비워도 돼요.'}
            >
              <input
                id={`${prefix}-teams`}
                value={value.teamsText}
                onChange={(event) => update('teamsText', event.target.value)}
                disabled={disabled}
                maxLength={120}
                aria-describedby={`${prefix}-teams-hint`}
                placeholder="예: 마감임박 · 16팀 참가"
                className={inputClass}
              />
            </Field>
            <Field id={`${prefix}-location`} label="장소 문구" hint={isHome ? introOnlyHint : '「다시 채우기」를 누르면 대회 장소로 채워요.'}>
              <input
                id={`${prefix}-location`}
                value={value.locationText}
                onChange={(event) => update('locationText', event.target.value)}
                disabled={disabled}
                maxLength={120}
                aria-describedby={`${prefix}-location-hint`}
                className={inputClass}
              />
            </Field>
            <Field
              id={`${prefix}-prize`}
              label="상금 문구"
              hint={isHome ? introOnlyHint : '「다시 채우기」를 누르면 상금과 시상 요약으로 채워요.'}
            >
              <input
                id={`${prefix}-prize`}
                value={value.prizeText}
                onChange={(event) => update('prizeText', event.target.value)}
                disabled={disabled}
                maxLength={160}
                aria-describedby={`${prefix}-prize-hint`}
                className={inputClass}
              />
            </Field>
            <Field
              id={`${prefix}-priority`}
              label="노출 우선순위"
              hint="숫자가 작을수록 먼저 나와요."
              error={priorityError}
            >
              <input
                id={`${prefix}-priority`}
                type="number"
                inputMode="numeric"
                min={0}
                max={9999}
                value={value.priority}
                onChange={(event) => update('priority', event.target.value)}
                disabled={disabled}
                aria-describedby={
                  priorityError
                    ? `${prefix}-priority-hint ${prefix}-priority-error`
                    : `${prefix}-priority-hint`
                }
                aria-invalid={Boolean(priorityError)}
                className={priorityError ? inputErrorClass : inputClass}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field id={`${prefix}-image`} label="홍보 이미지">
                <div className="flex flex-wrap gap-2">
                  <input
                    id={`${prefix}-image`}
                    value={value.imageUrl}
                    onChange={(event) => update('imageUrl', event.target.value)}
                    disabled={disabled}
                    maxLength={1000}
                    placeholder={trimmedDefaultImageUrl ? '비우면 기본 이미지 사용' : '/uploads/...'}
                    className={`${inputClass} min-w-[220px] flex-1`}
                  />
                  {onSelectImage ? (
                    <>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        disabled={disabled || uploading}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) onSelectImage(file);
                          event.target.value = '';
                        }}
                      />
                      <AdminButton
                        type="button"
                        variant="accent"
                        size="md"
                        onClick={() => fileRef.current?.click()}
                        disabled={disabled || uploading}
                        icon={<ImagePlus size={16} aria-hidden="true" />}
                        className="min-h-[44px]"
                      >
                        {uploading ? '업로드 중…' : '이미지 업로드'}
                      </AdminButton>
                    </>
                  ) : null}
                  {trimmedDefaultImageUrl && !usingDefaultImage ? (
                    <AdminButton
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => update('imageUrl', '')}
                      disabled={disabled}
                      className="min-h-[44px]"
                    >
                      기본 이미지로
                    </AdminButton>
                  ) : null}
                </div>
                <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-caption)]">
                  {trimmedDefaultImageUrl
                    ? usingDefaultImage
                      ? '기본 이미지를 쓰고 있어요. 이 카드만 다르게 하려면 업로드해 주세요.'
                      : '이 카드 전용 이미지를 쓰고 있어요. 비우면 기본 이미지로 돌아가요.'
                    : value.imageUrl.trim()
                      ? '다른 자리에 이미지가 없어서, 이 이미지가 대표 이미지 자리에도 함께 쓰여요.'
                      : '대표 이미지를 올리면 비워둔 이 자리에도 함께 쓰여요.'}
                </p>
              </Field>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  /** 이 칸을 비웠을 때 무엇이 나오는지 / 어디에 쓰이는지 — 입력과 aria-describedby로 잇는다. */
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-[length:var(--font-size-caption)] text-[var(--text-caption)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" data-error-focus={id} className="text-[length:var(--font-size-caption)] font-medium text-[var(--red700)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
