'use client';

import { useState } from 'react';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { formatCampaignTime, isKstQuietHour } from '@/lib/push-campaign';
import { AdminButton } from '../admin-button';
import { AdminDialog } from '../admin-dialog';
import { SegmentedChoice } from './push-campaign-segmented';

export type LateSendChoice = { lateSend: 'now' } | { lateSend: 'reschedule'; rescheduleAt: string };

interface Props {
  open: boolean;
  /** The time the author planned to send, which has already passed. */
  scheduledAt: string | null;
  now: Date;
  busy: boolean;
  error: string | null;
  onChoose: (choice: LateSendChoice) => void;
  onClose: () => void;
}

/** Shown when an approval arrives after the planned send time: send right away, or pick a new time. */
export function PushCampaignLateSendDialog({ open, scheduledAt, now, busy, error, onChoose, onClose }: Props) {
  const [mode, setMode] = useState<'now' | 'reschedule'>('now');
  const [local, setLocal] = useState('');
  const rescheduleAt = kstDatetimeLocalToIso(local);
  const rescheduleDate = rescheduleAt ? new Date(rescheduleAt) : null;
  let rescheduleError: string | null = null;
  if (mode === 'reschedule') {
    if (!rescheduleDate) rescheduleError = '새 시각을 골라 주세요.';
    else if (rescheduleDate.getTime() <= now.getTime()) rescheduleError = '이미 지난 시각이에요.';
    else if (isKstQuietHour(rescheduleDate)) rescheduleError = '9시~21시(한국 시간) 사이만 고를 수 있어요.';
  }

  return (
    <AdminDialog
      open={open}
      title="보내기로 한 시각이 지났어요"
      subtitle={scheduledAt ? `${formatCampaignTime(scheduledAt)}에 보내기로 했어요.` : undefined}
      size="sm"
      pending={busy}
      onClose={onClose}
      footer={
        <>
          <AdminButton variant="secondary" disabled={busy} onClick={onClose}>취소</AdminButton>
          <AdminButton
            variant="primary"
            disabled={busy || rescheduleError !== null}
            onClick={() => onChoose(mode === 'now' || !rescheduleAt ? { lateSend: 'now' } : { lateSend: 'reschedule', rescheduleAt })}
          >
            {busy ? '처리하는 중…' : mode === 'now' ? '지금 보내기' : '다시 예약하기'}
          </AdminButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SegmentedChoice
          label="어떻게 할까요?"
          value={mode}
          options={[{ value: 'now', label: '지금 보내기' }, { value: 'reschedule', label: '다시 예약' }]}
          onChange={(next) => {
            setMode(next);
            if (next === 'reschedule' && !local) setLocal(isoToKstDatetimeLocal(now.toISOString()));
          }}
          disabled={busy}
        />
        {mode === 'reschedule' && (
          <div className="flex flex-col gap-2">
            <label htmlFor="push-campaign-reschedule" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">새로 보낼 시각 (한국 시간 9시~21시)</label>
            <input
              id="push-campaign-reschedule"
              type="datetime-local"
              value={local}
              min={isoToKstDatetimeLocal(now.toISOString())}
              step={900}
              disabled={busy}
              onChange={(e) => setLocal(e.target.value)}
              aria-invalid={rescheduleError ? true : undefined}
              aria-describedby={rescheduleError ? 'push-campaign-reschedule-error' : undefined}
              className="min-h-[44px] rounded-xl bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            {rescheduleError && <p id="push-campaign-reschedule-error" role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">{rescheduleError}</p>}
          </div>
        )}
        {error && <p role="alert" className="rounded-xl bg-[var(--red50)] px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--red700)]">{error}</p>}
      </div>
    </AdminDialog>
  );
}
