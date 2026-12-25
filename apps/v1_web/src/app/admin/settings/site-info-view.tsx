'use client';

import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { AdminButton, AdminInlineError, AdminToasts, useAdminToast } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1AdminSiteInfo, useV1UpdateSiteInfo } from '@/hooks/admin/use-v1-admin-console';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { josa } from '@/lib/korean';
import {
  formatGuestInquiryRetention,
  GUEST_INQUIRY_RETENTION_DAYS_RANGE,
  SITE_INFO_DEFAULTS,
} from '@/lib/public-site/site-info';
import { validationFieldMessages } from '@/lib/validation-details';
import type { V1AdminSiteInfo, V1SiteInfoField, V1UpdateSiteInfoPayload } from '@/types/api';

type FormField = V1SiteInfoField | 'guestInquiryRetentionDays';
type Draft = Record<FormField, string>;
type FieldErrors = Partial<Record<FormField, string>>;

type FieldSpec = {
  key: FormField;
  label: string;
  /** 텍스트 칸만 — 숫자 칸은 min/max 로 제한한다. */
  maxLength?: number;
  type?: 'text' | 'email' | 'number';
  placeholder?: string;
  hint?: string;
};

/** 서버 DTO(apps/v1_api/src/site-info/dto/site-info.dto.ts)와 같은 상한·형식. */
const FIELDS: readonly FieldSpec[] = [
  { key: 'companyName', label: '상호', maxLength: 100, hint: `비워 두면 공개 페이지에는 기본값(${SITE_INFO_DEFAULTS.companyName})을 보여 줘요.` },
  { key: 'representativeName', label: '대표자', maxLength: 50 },
  { key: 'businessRegistrationNumber', label: '사업자등록번호', maxLength: 12, placeholder: '000-00-00000' },
  { key: 'address', label: '사업장 주소', maxLength: 200 },
  { key: 'mailOrderSalesNumber', label: '통신판매업 신고번호', maxLength: 50 },
  {
    key: 'contactEmail',
    label: '문의 이메일',
    maxLength: 254,
    type: 'email',
    hint: `문의 페이지·푸터에 보이는 주소예요. 비워 두면 기본값(${SITE_INFO_DEFAULTS.contactEmail})을 보여 줘요.`,
  },
  { key: 'guestInquiryRetentionDays', label: '비회원 문의 보관 기간(일)', type: 'number' },
];

const { min: RETENTION_MIN, max: RETENTION_MAX } = GUEST_INQUIRY_RETENTION_DAYS_RANGE;

function parseRetentionDays(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const days = Number(trimmed);
  return days >= RETENTION_MIN && days <= RETENTION_MAX ? days : null;
}

function retentionHint(value: string): string {
  const days = parseRetentionDays(value);
  const notice = days === null ? '' : `동의 안내에 ${josa(`「${formatGuestInquiryRetention(days)}」`, ['으로', '로'])} 보여요. `;
  return `${notice}늘려도 이미 받은 문의는 안내한 기간이 지나면 파기해요. 자동으로 안 지워져서 문의 관리에서 직접 파기해요.`;
}

const BUSINESS_NUMBER_PATTERN = /^\d{3}-\d{2}-\d{5}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toDraft(settings: V1AdminSiteInfo | undefined): Draft {
  return {
    companyName: settings?.companyName ?? '',
    representativeName: settings?.representativeName ?? '',
    businessRegistrationNumber: settings?.businessRegistrationNumber ?? '',
    address: settings?.address ?? '',
    mailOrderSalesNumber: settings?.mailOrderSalesNumber ?? '',
    contactEmail: settings?.contactEmail ?? '',
    guestInquiryRetentionDays: settings ? String(settings.guestInquiryRetentionDays) : '',
  };
}

function validate(draft: Draft): FieldErrors {
  const errors: FieldErrors = {};
  const businessNumber = draft.businessRegistrationNumber.trim();
  if (businessNumber && !BUSINESS_NUMBER_PATTERN.test(businessNumber)) {
    errors.businessRegistrationNumber = '사업자등록번호는 000-00-00000 형식으로 입력해 주세요.';
  }
  const email = draft.contactEmail.trim();
  if (email && !EMAIL_PATTERN.test(email)) errors.contactEmail = '이메일 형식이 올바르지 않아요.';
  if (parseRetentionDays(draft.guestInquiryRetentionDays) === null) {
    errors.guestInquiryRetentionDays = `보관 기간은 ${RETENTION_MIN}~${RETENTION_MAX}일 사이의 정수로 입력해 주세요.`;
  }
  return errors;
}

const fieldId = (key: FormField) => `site-info-${key}`;

/**
 * 사업자 정보 설정. 연동 설정 탭과 같은 카드·저장 흐름이고, 공개 정보라 입력칸에 현재 값을 채워 둔다.
 * 저장은 바뀐 칸만 보낸다(빈 문자열 = 지우기).
 */
export function SiteInfoView() {
  const { toasts, showToast } = useAdminToast();
  const canWrite = useAdminCanWrite();
  const { data: settings, isPending, isError, error, refetch } = useV1AdminSiteInfo();
  const updateSettings = useV1UpdateSiteInfo();
  const [draft, setDraft] = useState<Draft>(() => toDraft(undefined));
  const [errors, setErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (settings) setDraft(toDraft(settings));
  }, [settings]);

  // 저장 중에는 입력칸이 잠겨 있어 초점을 줄 수 없다 — 잠금이 풀린 뒤 옮긴다.
  const [focusTarget, setFocusTarget] = useState<FormField | null>(null);
  useEffect(() => {
    if (!focusTarget || updateSettings.isPending) return;
    document.getElementById(fieldId(focusTarget))?.focus();
    setFocusTarget(null);
  }, [focusTarget, updateSettings.isPending]);

  function focusFirst(next: FieldErrors) {
    setFocusTarget(FIELDS.find((field) => next[field.key])?.key ?? null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validate(draft);
    if (Object.keys(invalid).length) {
      setErrors(invalid);
      focusFirst(invalid);
      return;
    }
    const baseline = toDraft(settings);
    const payload: V1UpdateSiteInfoPayload = {};
    for (const { key } of FIELDS) {
      if (draft[key].trim() === baseline[key].trim()) continue;
      if (key === 'guestInquiryRetentionDays') payload.guestInquiryRetentionDays = Number(draft[key].trim());
      else payload[key] = draft[key].trim();
    }
    if (!Object.keys(payload).length) {
      showToast('바뀐 항목이 없어요.', 'error');
      return;
    }
    setErrors({});
    updateSettings.mutate(payload, {
      onSuccess: () => showToast('사업자 정보를 저장했어요.', 'success'),
      onError: (err) => {
        const serverErrors: FieldErrors = {};
        for (const [field, messages] of Object.entries(validationFieldMessages(err))) {
          if (FIELDS.some((spec) => spec.key === field)) {
            serverErrors[field as FormField] = messages[0] ?? '입력값을 확인해 주세요.';
          }
        }
        setErrors(serverErrors);
        focusFirst(serverErrors);
        showToast(extractOperatorErrorMessage(err, '사업자 정보 저장에 실패했어요.'), 'error');
      },
    });
  }

  const locked = isPending || updateSettings.isPending;
  const disabled = !canWrite || locked;
  const errorMessage = isError ? extractOperatorErrorMessage(error, '사업자 정보를 불러오지 못했어요.') : undefined;

  return (
    <>
      <div className="max-w-[840px]">
        <section className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)]" aria-label="사업자 정보 설정">
          <div className="border-b border-[var(--list-row-border)] px-5 py-4">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">사업자 정보</h2>
            <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)] leading-relaxed">
              비운 항목은 화면에서 빠지고, 저장하면 5분 안에 반영돼요.
            </p>
          </div>

          {isError && errorMessage ? (
            <div className="px-5 pt-4">
              <AdminInlineError message={errorMessage} onRetry={() => void refetch()} />
            </div>
          ) : null}

          <form onSubmit={handleSubmit} noValidate>
            <div className="divide-y divide-[var(--list-row-border)] px-5">
              {FIELDS.map((field) => {
                const id = fieldId(field.key);
                const fieldError = errors[field.key];
                const hint = field.key === 'guestInquiryRetentionDays' ? retentionHint(draft[field.key]) : field.hint;
                const describedBy = [hint ? `${id}-hint` : '', fieldError ? `${id}-error` : ''].filter(Boolean).join(' ');
                const isNumber = field.type === 'number';
                return (
                  <div key={field.key} className="grid grid-cols-1 gap-2 py-4 md:grid-cols-[220px_minmax(0,1fr)] md:items-start md:gap-6">
                    <label htmlFor={id} className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)] md:pt-2.5">
                      {field.label}
                    </label>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <input
                        id={id}
                        type={field.type ?? 'text'}
                        value={draft[field.key]}
                        onChange={(event) => {
                          const value = event.target.value;
                          setDraft((prev) => ({ ...prev, [field.key]: value }));
                          if (errors[field.key]) setErrors((prev) => ({ ...prev, [field.key]: undefined }));
                        }}
                        maxLength={field.maxLength}
                        min={isNumber ? RETENTION_MIN : undefined}
                        max={isNumber ? RETENTION_MAX : undefined}
                        step={isNumber ? 1 : undefined}
                        inputMode={isNumber ? 'numeric' : undefined}
                        // 지원 역할은 이 칸으로만 값을 읽는다 — disabled 의 저대비 대신 읽기 전용으로 둔다.
                        readOnly={!canWrite}
                        disabled={locked}
                        placeholder={isPending ? '불러오는 중...' : field.placeholder}
                        aria-invalid={fieldError ? true : undefined}
                        aria-describedby={describedBy || undefined}
                        className="h-[44px] w-full rounded-xl bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-[var(--red500)] read-only:bg-[var(--surface-soft)] disabled:opacity-50"
                      />
                      {hint ? (
                        <span id={`${id}-hint`} className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{hint}</span>
                      ) : null}
                      {fieldError ? (
                        <span id={`${id}-error`} className="text-[length:var(--font-size-micro)] font-semibold text-[var(--red700)]">
                          {fieldError}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--list-row-border)] px-5 py-4">
              {!canWrite ? (
                <p className="tm-on-tint rounded-xl bg-[var(--surface-soft)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  지원 역할은 사업자 정보를 조회할 수 있지만 저장할 수 없어요.
                </p>
              ) : (
                <span />
              )}

              <AdminButton
                type="submit"
                variant="primary"
                disabled={disabled}
              >
                {updateSettings.isPending ? '저장 중...' : '저장'}
              </AdminButton>
            </div>
          </form>
        </section>
      </div>

      <AdminToasts toasts={toasts} />
    </>
  );
}
