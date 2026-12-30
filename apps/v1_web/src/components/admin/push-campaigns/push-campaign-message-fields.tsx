'use client';

import { Moon } from 'lucide-react';
import {
  AD_OPT_OUT_NOTICE,
  AD_TITLE_PREFIX,
  BODY_MAX,
  TITLE_MAX,
  formatCampaignTime,
  isKstQuietHour,
  nextKstNineAm,
  toAppPath,
  type CampaignForm,
  type CampaignFormErrors,
} from '@/lib/push-campaign';
import { isoToKstDatetimeLocal } from '@/lib/kst-calendar';
import { SegmentedChoice } from './push-campaign-segmented';

const FIELD_LABEL = 'text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]';
const TEXT_INPUT =
  'min-h-[44px] rounded-xl bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50 transition-colors';

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={id} role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">{message}</p>;
}

function Check({ id, checked, disabled, onChange, label, hint }: { id: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="flex min-h-[44px] items-start gap-3">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-5 shrink-0 accent-[var(--blue500)]" aria-describedby={hint ? `${id}-hint` : undefined} />
      <label htmlFor={id} className="flex flex-col gap-0.5 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
        {label}
        {hint && <span id={`${id}-hint`} className="text-[length:var(--font-size-caption)] font-normal text-[var(--text-muted)]">{hint}</span>}
      </label>
    </div>
  );
}

export interface PushCampaignMessageFieldsProps {
  form: CampaignForm;
  errors: CampaignFormErrors;
  onChange: (patch: Partial<CampaignForm>) => void;
  disabled: boolean;
  now: Date;
  isOwner: boolean;
  adTemplateApproved: boolean;
}

export function PushCampaignMessageFields({ form, errors, onChange, disabled, now, isOwner, adTemplateApproved }: PushCampaignMessageFieldsProps) {
  const bulk = form.target !== 'user';
  const nightDefers = !form.isAdvertisement && !form.urgent && form.timing === 'asap' && isKstQuietHour(now);

  function toggleAdvertisement(isAdvertisement: boolean) {
    // Ads are bulk-only and never urgent; a competition target stays as picked.
    onChange(isAdvertisement ? { isAdvertisement, ...(form.target === 'user' ? { target: 'broadcast', user: null } : {}), urgent: false, urgentReason: '' } : { isAdvertisement });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor="push-campaign-title" className={FIELD_LABEL}>
          제목 <span className="text-[var(--red700)]" aria-hidden="true">*</span>
          <span className="sr-only">(필수)</span>
        </label>
        <input
          id="push-campaign-title"
          type="text"
          value={form.title}
          onChange={(e) => onChange({ title: e.target.value })}
          maxLength={TITLE_MAX}
          disabled={disabled}
          placeholder="알림 제목을 입력해 주세요."
          aria-required="true"
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={errors.title ? 'push-campaign-title-error' : undefined}
          className={TEXT_INPUT}
        />
        <FieldError id="push-campaign-title-error" message={errors.title} />
        <p className="text-right text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">{form.title.length} / {TITLE_MAX}</p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="push-campaign-body" className={FIELD_LABEL}>내용</label>
        <textarea
          id="push-campaign-body"
          value={form.body}
          onChange={(e) => onChange({ body: e.target.value })}
          maxLength={BODY_MAX}
          rows={3}
          disabled={disabled}
          placeholder="알림 내용을 입력해 주세요. (선택)"
          className={`${TEXT_INPUT} resize-none py-3`}
        />
        <p className="text-right text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">{form.body.length} / {BODY_MAX}</p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="push-campaign-link" className={FIELD_LABEL}>
          이동 링크 <span className="font-normal text-[var(--text-muted)]">(선택)</span>
        </label>
        <input
          id="push-campaign-link"
          type="text"
          value={form.deepLink}
          onChange={(e) => onChange({ deepLink: e.target.value })}
          onBlur={() => {
            const path = toAppPath(form.deepLink);
            if (path !== form.deepLink) onChange({ deepLink: path });
          }}
          disabled={disabled}
          placeholder={form.isAdvertisement ? '/events' : '/notices/123'}
          aria-invalid={errors.deepLink ? true : undefined}
          aria-describedby={errors.deepLink ? 'push-campaign-link-error push-campaign-link-hint' : 'push-campaign-link-hint'}
          className={TEXT_INPUT}
        />
        <FieldError id="push-campaign-link-error" message={errors.deepLink} />
        <p id="push-campaign-link-hint" className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">팀밋 주소를 그대로 붙여넣어도 돼요.</p>
      </div>

      <div className="flex flex-col gap-1 rounded-xl border border-[var(--list-row-border)] p-3">
        <Check
          id="push-campaign-ad"
          checked={form.isAdvertisement}
          disabled={disabled || !isOwner}
          onChange={toggleAdvertisement}
          label="광고 푸시"
          hint="owner 만 보낼 수 있어요. 광고 수신에 동의한 회원에게만 가요."
        />
        {form.isAdvertisement && (
          <div className="flex flex-col gap-1.5 pl-8 text-[length:var(--font-size-caption)] text-[var(--text-muted)]" role="note">
            <p>제목은 「{AD_TITLE_PREFIX}…」, 마지막 줄은 「{AD_OPT_OUT_NOTICE}」로 정해진 틀에 들어가요.</p>
            <p>링크는 앱 안 이벤트 페이지만 연결할 수 있고, 21시~다음 날 9시(한국 시간)에는 보낼 수 없어요.</p>
            {!adTemplateApproved && (
              <p className="font-semibold text-[var(--orange700)]">광고 문구 틀이 아직 확인되지 않아 내 기기로 시험 발송만 할 수 있어요.</p>
            )}
          </div>
        )}
      </div>

      {!form.isAdvertisement && (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--list-row-border)] p-3">
          <Check
            id="push-campaign-urgent"
            checked={form.urgent}
            disabled={disabled}
            onChange={(urgent) => onChange({ urgent, ...(urgent ? { timing: 'asap' as const } : { urgentReason: '' }) })}
            label="긴급 공지"
            hint={bulk ? '두 번째 승인 없이 바로 보낼 수 있어요. 사유가 기록으로 남고, 다른 owner·ops 에게도 알려요.' : '야간(21시~9시)에도 바로 보내요. 사유가 기록으로 남고, 다른 owner·ops 에게도 알려요.'}
          />
          {form.urgent && (
            <div className="flex flex-col gap-2 pl-8">
              <label htmlFor="push-campaign-urgent-reason" className={FIELD_LABEL}>긴급 사유</label>
              <textarea
                id="push-campaign-urgent-reason"
                value={form.urgentReason}
                onChange={(e) => onChange({ urgentReason: e.target.value })}
                maxLength={500}
                rows={2}
                disabled={disabled}
                placeholder="예: 경기장 변경으로 오늘 경기 장소가 바뀌었어요"
                aria-invalid={errors.urgentReason ? true : undefined}
                aria-describedby={errors.urgentReason ? 'push-campaign-urgent-reason-error' : undefined}
                className={`${TEXT_INPUT} resize-none py-3`}
              />
              <FieldError id="push-campaign-urgent-reason-error" message={errors.urgentReason} />
            </div>
          )}
        </div>
      )}

      {!form.urgent && (
        <div className="flex flex-col gap-2">
          <SegmentedChoice
            label="보낼 때"
            value={form.timing}
            options={[{ value: 'asap', label: '승인되면 바로' }, { value: 'scheduled', label: '예약' }]}
            onChange={(timing) => onChange({ timing })}
            disabled={disabled}
          />
          {form.timing === 'scheduled' && (
            <div className="flex flex-col gap-2">
              <label htmlFor="push-campaign-schedule" className="sr-only">예약 시각 (한국 시간 9시~21시)</label>
              <ScheduleInput
                id="push-campaign-schedule"
                value={form.scheduledAtLocal}
                min={isoToKstDatetimeLocal(now.toISOString())}
                disabled={disabled}
                invalid={Boolean(errors.schedule)}
                onChange={(scheduledAtLocal) => onChange({ scheduledAtLocal })}
              />
              <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">한국 시간 9시~21시 사이만 고를 수 있어요.</p>
            </div>
          )}
          <FieldError id="push-campaign-schedule-error" message={errors.schedule} />
          {nightDefers && (
            <p role="note" className="flex items-start gap-2 rounded-xl bg-[var(--blue50)] px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--blue700)]">
              <Moon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              지금은 야간(21시~9시)이라, 승인돼도 {formatCampaignTime(nextKstNineAm(now).toISOString())}에 보내요.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ScheduleInput({ id, value, min, disabled, invalid, onChange }: { id: string; value: string; min: string; disabled: boolean; invalid: boolean; onChange: (value: string) => void }) {
  return (
    <input
      id={id}
      type="datetime-local"
      value={value}
      min={min}
      step={900}
      disabled={disabled}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={invalid ? 'push-campaign-schedule-error' : undefined}
      onChange={(e) => onChange(e.target.value)}
      className={TEXT_INPUT}
    />
  );
}
