'use client';

import type { FormEvent, ReactNode } from 'react';
import { Plus, Save, X } from 'lucide-react';
import { ADMIN_INPUT_CLASS, ADMIN_TEXTAREA_CLASS, AdminButton } from '@/components/admin';
import { CoverImageUploader } from '@/components/admin/tournaments/cover-image-uploader';
import type { SponsorForm } from './tournament-sponsors-admin-model';

const textareaCls = `${ADMIN_TEXTAREA_CLASS} min-h-[80px]`;

export function TournamentSponsorForm({
  form,
  mode,
  pending,
  uploadingLogo,
  logoUploadError,
  onSelectLogo,
  onCancel,
  onSubmit,
  setField,
}: {
  readonly form: SponsorForm;
  readonly mode: 'create' | 'update';
  readonly pending: boolean;
  readonly uploadingLogo: boolean;
  readonly logoUploadError?: string;
  readonly onSelectLogo: (file: File) => void;
  readonly onCancel?: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly setField: (field: keyof SponsorForm, value: string | boolean) => void;
}) {
  return (
    <div className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5">
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
          {mode === 'update' ? '협찬 정보 수정' : '협찬 정보 추가'}
        </h3>
        {mode === 'update' && onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="relative tm-admin-hit inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-body)] focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2"
            aria-label="수정 취소"
          >
            <X size={16} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3.5">
        <Field label="협찬사명" required>
          <input
            type="text"
            value={form.name}
            onChange={(event) => setField('name', event.target.value)}
            disabled={pending}
            placeholder="예: 서울 스포츠랩"
            maxLength={120}
            required
            className={ADMIN_INPUT_CLASS}
          />
        </Field>

        <Field label="소개">
          <input
            type="text"
            value={form.description}
            onChange={(event) => setField('description', event.target.value)}
            disabled={pending}
            placeholder="예: 풋살 장비 파트너"
            maxLength={500}
            className={ADMIN_INPUT_CLASS}
          />
        </Field>

        {/* 커버 업로더와 거의 동일한 로고 업로더를 재구현하고 있던 것을 공용
            CoverImageUploader 재사용으로 교체 — 에러 표기만 호출부에 남긴다. */}
        <div className="flex flex-col gap-2">
          <CoverImageUploader
            value={form.logoUrl || null}
            onSelectFile={onSelectLogo}
            onClear={() => setField('logoUrl', '')}
            uploading={uploadingLogo}
            disabled={pending}
            label="협찬사 로고"
            helperText="JPG·PNG·WebP, 10MB까지 · 정사각형·가로 로고"
            previewAlt="선택한 협찬사 로고 미리보기"
            // 로고는 잘리면 안 된다 — 실제 노출(협찬 섹션 object-contain)과 동일하게 맞춘다.
            previewFit="contain"
          />
          {logoUploadError ? (
            <p role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">{logoUploadError}</p>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="홈페이지">
            <input
              type="url"
              value={form.websiteUrl}
              onChange={(event) => setField('websiteUrl', event.target.value)}
              disabled={pending}
              placeholder="https://"
              className={ADMIN_INPUT_CLASS}
            />
          </Field>
          <Field label="인스타그램">
            <input
              type="url"
              value={form.instagramUrl}
              onChange={(event) => setField('instagramUrl', event.target.value)}
              disabled={pending}
              placeholder="https://"
              className={ADMIN_INPUT_CLASS}
            />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="제공 혜택">
            <textarea
              value={form.benefitText}
              onChange={(event) => setField('benefitText', event.target.value)}
              disabled={pending}
              placeholder="협찬품, 쿠폰, 참가자 혜택"
              className={textareaCls}
            />
          </Field>
          <Field label="현장 부스">
            <textarea
              value={form.boothText}
              onChange={(event) => setField('boothText', event.target.value)}
              disabled={pending}
              placeholder="부스 운영 여부와 위치"
              className={textareaCls}
            />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
          <Field label="이벤트명">
            <input
              type="text"
              value={form.eventTitle}
              onChange={(event) => setField('eventTitle', event.target.value)}
              disabled={pending}
              placeholder="예: 매너 리뷰 이벤트"
              maxLength={200}
              className={ADMIN_INPUT_CLASS}
            />
          </Field>
          <Field label="정렬">
            <input
              type="number"
              inputMode="numeric"
              min="0"
              max="9999"
              value={form.sortOrder}
              onChange={(event) => setField('sortOrder', event.target.value)}
              disabled={pending}
              className={ADMIN_INPUT_CLASS}
            />
          </Field>
        </div>

        <Field label="이벤트 참여 방식">
          <textarea
            value={form.eventDescription}
            onChange={(event) => setField('eventDescription', event.target.value)}
            disabled={pending}
            placeholder="리뷰 참여, 현장 인증, 하이라이트 공유 등"
            className={textareaCls}
          />
        </Field>

        <Field label="이벤트 결과">
          <textarea
            value={form.eventResultText}
            onChange={(event) => setField('eventResultText', event.target.value)}
            disabled={pending}
            placeholder="당첨자·지급 결과가 확정되면 입력"
            className={textareaCls}
          />
        </Field>

        <label className="inline-flex items-center gap-2 text-[length:var(--font-size-label)] font-medium text-[var(--text-body)]">
          <input
            type="checkbox"
            checked={form.isActive}
            onChange={(event) => setField('isActive', event.target.checked)}
            disabled={pending}
            className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--blue500)] focus:ring-[var(--blue500)]"
          />
          대회 상세에 공개
        </label>

        <div className="flex flex-col gap-2 sm:flex-row">
          <AdminButton
            type="submit"
            variant="primary"
            size="md"
            disabled={!form.name.trim() || pending || uploadingLogo}
            icon={mode === 'update' ? <Save size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
          >
            {pending ? '저장 중…' : mode === 'update' ? '수정 저장' : '협찬 추가'}
          </AdminButton>
          {mode === 'update' && onCancel ? (
            <AdminButton type="button" variant="secondary" size="md" onClick={onCancel} disabled={pending}>
              취소
            </AdminButton>
          ) : null}
        </div>
      </form>
    </div>
  );
}

function Field({
  label,
  required = false,
  children,
}: {
  readonly label: string;
  readonly required?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]">
        {label}
        {required ? (
          <>
            {' '}
            <span className="text-[var(--red700)]" aria-hidden="true">*</span>
            <span className="sr-only">(필수)</span>
          </>
        ) : null}
      </span>
      {children}
    </label>
  );
}
