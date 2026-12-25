'use client';

import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { AdminButton, AdminInlineError, AdminToasts, useAdminToast } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import {
  useV1AdminReviewPolicySettings,
  useV1UpdateReviewPolicySettings,
} from '@/hooks/admin/use-v1-admin-console';
import { extractOperatorErrorMessage } from '@/lib/error-message';

/** 자주 쓰는 기간을 한 번에 고르는 프리셋. 그 외 값은 직접 입력한다. */
const PRESETS = [
  { hours: 48, label: '2일' },
  { hours: 72, label: '3일' },
  { hours: 168, label: '7일' },
  { hours: 336, label: '14일' },
] as const;

function describe(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '';
  if (hours % 24 === 0) return `${hours / 24}일`;
  if (hours < 24) return `${hours}시간`;
  return `${Math.floor(hours / 24)}일 ${hours % 24}시간`;
}

/**
 * 후기 정책 폼 본문. /admin/settings/reviews 전용 페이지였다가 설정 허브
 * (/admin/settings)의 탭 본문으로 이식됐다(A안, 2026-08-25) — 페이지 헤더는 허브 소유.
 */
export function ReviewPolicyView() {
  const [hoursInput, setHoursInput] = useState('');

  const { toasts, showToast } = useAdminToast();
  const canWrite = useAdminCanWrite();

  const { data: settings, isPending, isError, error, refetch } = useV1AdminReviewPolicySettings();
  const updateSettings = useV1UpdateReviewPolicySettings();

  // 저장된 현재 값을 입력칸의 출발점으로 채운다(연동 설정과 달리 민감값이 아니라 그대로 보여준다).
  useEffect(() => {
    if (settings) setHoursInput(String(settings.reviewWindowHours));
  }, [settings]);

  const parsed = Number(hoursInput);
  const isValid =
    Number.isInteger(parsed) &&
    parsed >= (settings?.minHours ?? 1) &&
    parsed <= (settings?.maxHours ?? 8760);
  const isDirty = settings != null && parsed !== settings.reviewWindowHours;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isValid) {
      showToast(`작성 가능 기간은 ${settings?.minHours ?? 1}~${settings?.maxHours ?? 8760}시간 사이의 정수로 입력해 주세요.`, 'error');
      return;
    }
    if (!isDirty) {
      showToast('현재 설정과 같은 값이에요.', 'error');
      return;
    }

    updateSettings.mutate(
      { reviewWindowHours: parsed },
      {
        onSuccess: (data) => {
          showToast(`후기 작성 가능 기간을 ${data.reviewWindowLabel}로 저장했어요.`, 'success');
        },
        onError: (err) => {
          showToast(extractOperatorErrorMessage(err, '후기 정책 저장에 실패했어요.'), 'error');
        },
      },
    );
  }

  const errorMessage = isError ? extractOperatorErrorMessage(error, '후기 정책을 불러오지 못했어요.') : undefined;
  const busy = isPending || updateSettings.isPending;

  return (
    <>
      <div className="max-w-[840px]">
        <section
          className="rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)]"
          aria-label="후기 작성 가능 기간 설정"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--list-row-border)] px-5 py-4">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">
              후기 작성 가능 기간
            </h2>
            {settings ? (
              <p
                className="rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 py-1.5 text-[length:var(--font-size-caption)] text-[var(--text-body)]"
                aria-live="polite"
              >
                현재 설정: <strong className="font-bold">{settings.reviewWindowLabel}</strong>
                <span className="text-[var(--text-muted)]"> ({settings.reviewWindowHours}시간)</span>
                {settings.isDefault ? <span className="text-[var(--text-muted)]"> · 기본값</span> : null}
              </p>
            ) : null}
          </div>
          {isError && errorMessage ? (
            <div className="px-5 pt-4">
              <AdminInlineError message={errorMessage} onRetry={() => void refetch()} />
            </div>
          ) : null}

          <form onSubmit={handleSubmit}>
            <div className="divide-y divide-[var(--list-row-border)] px-5">
              <div className="grid grid-cols-1 gap-2 py-4 md:grid-cols-[220px_minmax(0,1fr)] md:items-center md:gap-6">
                <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)]">
                  빠른 선택
                </span>
                <div className="flex flex-wrap gap-2" role="group" aria-label="자주 쓰는 기간">
                  {PRESETS.map((preset) => {
                    const active = parsed === preset.hours;
                    return (
                      <AdminButton
                        key={preset.hours}
                        type="button"
                        variant={active ? 'primary' : 'secondary'}
                        size="sm"
                        disabled={!canWrite || busy}
                        onClick={() => setHoursInput(String(preset.hours))}
                        aria-pressed={active}
                      >
                        {preset.label}
                      </AdminButton>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 py-4 md:grid-cols-[220px_minmax(0,1fr)] md:items-start md:gap-6">
                <label
                  htmlFor="review-window-hours"
                  className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)] md:pt-2.5"
                >
                  직접 입력 (시간)
                </label>
                <div className="flex min-w-0 flex-col gap-2">
                  <input
                    id="review-window-hours"
                    type="number"
                    inputMode="numeric"
                    min={settings?.minHours ?? 1}
                    max={settings?.maxHours ?? 8760}
                    step={1}
                    value={hoursInput}
                    onChange={(event) => setHoursInput(event.target.value)}
                    disabled={!canWrite || busy}
                    placeholder={isPending ? '불러오는 중...' : '168'}
                    aria-describedby="review-window-help"
                    className="h-[44px] w-full max-w-[240px] rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:border-[var(--blue500)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50"
                  />
                  <span id="review-window-help" className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                    {hoursInput && !isValid
                      ? `${settings?.minHours ?? 1}~${settings?.maxHours ?? 8760}시간 사이의 정수로 입력해 주세요.`
                      : hoursInput && isValid
                        ? `${describe(parsed)} 동안 후기를 쓸 수 있어요.`
                        : ' '}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--list-row-border)] px-5 py-4">
              <div className="flex flex-col gap-1">
                <p className="text-[length:var(--font-size-caption)] text-[var(--text-body)] leading-relaxed">
                  <strong>늘리면</strong> 이미 닫힌 경기도 다시 열리고, <strong>줄이면</strong> 바로 닫혀요.
                </p>
                {!canWrite ? (
                  <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                    이 설정을 바꾸려면 쓰기 권한이 필요해요.
                  </p>
                ) : null}
              </div>

              <AdminButton
                type="submit"
                variant="primary"
                disabled={!canWrite || busy || !isValid || !isDirty}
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
