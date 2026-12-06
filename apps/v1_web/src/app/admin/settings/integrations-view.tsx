'use client';

import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { AdminButton, AdminInlineError, AdminToasts, useAdminToast } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1AdminIntegrationSettings, useV1UpdateIntegrationSettings } from '@/hooks/use-v1-api';
import { extractErrorMessage } from '@/lib/error-message';
import type { V1IntegrationKeySource } from '@/types/api';

// undefined = 미변경(전송 안 함), ''(빈 문자열) = 삭제 의도(전송 시 서버가 env 폴백/미설정으로 되돌림),
// 그 외 문자열 = 새 값으로 설정. useState('')를 쓰면 "안 건드림"과 "삭제"를 구분할 수 없어
// truthy 체크(`value ? {...} : {}`)로 빈 문자열 제출이 통째로 드롭되는 버그가 생긴다.
type KeyFieldValue = string | undefined;

function sourceLabel(source: V1IntegrationKeySource): string {
  if (source === 'admin') return '이 화면에서 설정한 값 사용 중';
  if (source === 'env') return '서버 환경변수 값 사용 중';
  return '설정된 값 없음 — 관련 기능 비활성화';
}

/**
 * 연동 설정 폼 본문. /admin/settings/integrations 전용 페이지였다가 설정 허브
 * (/admin/settings)의 탭 본문으로 이식됐다(A안, 2026-08-25) — 페이지 헤더는 허브 소유.
 */
export function IntegrationsView() {
  const [kakaoRestApiKey, setKakaoRestApiKey] = useState<KeyFieldValue>(undefined);
  const [kakaoMapsJsKey, setKakaoMapsJsKey] = useState<KeyFieldValue>(undefined);

  const { toasts, showToast } = useAdminToast();
  const canWrite = useAdminCanWrite();

  const { data: settings, isPending, isError, error, refetch } = useV1AdminIntegrationSettings();
  const updateSettings = useV1UpdateIntegrationSettings();

  // 입력칸은 항상 비워둔다 — 마스킹된 값을 입력칸에 채우면 사용자가 그 마스킹 문자열을
  // 그대로 다시 저장해버릴 위험이 있다. 대신 현재 상태는 마스킹된 값 + 출처로만 안내한다.
  useEffect(() => {
    if (settings) {
      setKakaoRestApiKey(undefined);
      setKakaoMapsJsKey(undefined);
    }
  }, [settings]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (kakaoRestApiKey === undefined && kakaoMapsJsKey === undefined) {
      showToast('변경할 키를 하나 이상 입력하거나 삭제해 주세요.', 'error');
      return;
    }

    updateSettings.mutate(
      {
        ...(kakaoRestApiKey !== undefined ? { kakaoRestApiKey } : {}),
        ...(kakaoMapsJsKey !== undefined ? { kakaoMapsJsKey } : {}),
      },
      {
        onSuccess: () => {
          setKakaoRestApiKey(undefined);
          setKakaoMapsJsKey(undefined);
          showToast('연동 설정을 저장했어요.', 'success');
        },
        onError: (err) => {
          showToast(extractErrorMessage(err, '연동 설정 저장에 실패했어요.'), 'error');
        },
      },
    );
  }

  const errorMessage = isError ? extractErrorMessage(error, '연동 설정을 불러오지 못했어요.') : undefined;

  return (
    <>
      <div className="max-w-[840px]">
        <section className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)]" aria-label="카카오맵 연동 설정">
          <div className="border-b border-[var(--list-row-border)] px-5 py-4">
            <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">카카오맵 연동</h2>
          </div>
          {isError && errorMessage ? (
            <div className="px-5 pt-4">
              <AdminInlineError message={errorMessage} onRetry={() => void refetch()} />
            </div>
          ) : null}

          <form onSubmit={handleSubmit}>
            <div className="divide-y divide-[var(--list-row-border)] px-5">
              <label className="grid grid-cols-1 gap-2 py-4 md:grid-cols-[220px_minmax(0,1fr)] md:items-start md:gap-6">
                <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)] md:pt-2.5">카카오 REST API 키</span>
                <div className="flex min-w-0 flex-col gap-2">
                  <input
                    value={kakaoRestApiKey ?? ''}
                    onChange={(event) => setKakaoRestApiKey(event.target.value)}
                    maxLength={200}
                    disabled={!canWrite || isPending || updateSettings.isPending}
                    placeholder={isPending ? '불러오는 중...' : settings?.kakaoRestApiKey ? `현재: ${settings.kakaoRestApiKey}` : '새 키 입력'}
                    className="h-[44px] w-full rounded-xl bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50"
                  />
                  <KeyFieldFooter
                    canWrite={canWrite}
                    disabled={isPending || updateSettings.isPending}
                    sourceText={settings ? sourceLabel(settings.kakaoRestApiKeySource) : ' '}
                    canDelete={settings?.kakaoRestApiKeySource === 'admin'}
                    pendingDelete={kakaoRestApiKey === ''}
                    onDelete={() => setKakaoRestApiKey('')}
                    onCancelDelete={() => setKakaoRestApiKey(undefined)}
                  />
                </div>
              </label>

              <label className="grid grid-cols-1 gap-2 py-4 md:grid-cols-[220px_minmax(0,1fr)] md:items-start md:gap-6">
                <span className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)] md:pt-2.5">카카오맵 JS 키</span>
                <div className="flex min-w-0 flex-col gap-2">
                  <input
                    value={kakaoMapsJsKey ?? ''}
                    onChange={(event) => setKakaoMapsJsKey(event.target.value)}
                    maxLength={200}
                    disabled={!canWrite || isPending || updateSettings.isPending}
                    placeholder={isPending ? '불러오는 중...' : settings?.kakaoMapsJsKey ? `현재: ${settings.kakaoMapsJsKey}` : '새 키 입력'}
                    className="h-[44px] w-full rounded-xl bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] focus:bg-[var(--card-surface)] focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50"
                  />
                  <KeyFieldFooter
                    canWrite={canWrite}
                    disabled={isPending || updateSettings.isPending}
                    sourceText={settings ? sourceLabel(settings.kakaoMapsJsKeySource) : ' '}
                    canDelete={settings?.kakaoMapsJsKeySource === 'admin'}
                    pendingDelete={kakaoMapsJsKey === ''}
                    onDelete={() => setKakaoMapsJsKey('')}
                    onCancelDelete={() => setKakaoMapsJsKey(undefined)}
                  />
                  <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)] [text-wrap:pretty] [word-break:keep-all] [overflow-wrap:anywhere]">
                    JS 키는 브라우저에 보여서,{' '}
                    <a href="https://developers.kakao.com/console/app" target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--blue700)] underline">
                      카카오 콘솔
                    </a>
                    에 사용 도메인을 꼭 등록해 주세요.
                  </span>
                </div>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--list-row-border)] px-5 py-4">
              {!canWrite ? (
                <p className="tm-on-tint rounded-xl bg-[var(--surface-soft)] px-3 py-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  지원 역할은 연동 설정을 조회할 수 있지만 저장할 수 없어요.
                </p>
              ) : (
                <span />
              )}

              <AdminButton
                type="submit"
                variant="primary"
                disabled={!canWrite || isPending || updateSettings.isPending}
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

/**
 * 키 입력칸 하단 출처 안내 + 삭제 액션. 삭제 예정 상태(빈 문자열 전송 예약)는 별도 문구 +
 * "취소"로 명시적으로 보여준다 — 입력칸을 그냥 비우는 것만으로는 삭제 의도인지 단순
 * 미입력인지 사용자도, 코드도 구분할 수 없기 때문.
 */
function KeyFieldFooter({
  canWrite,
  disabled,
  sourceText,
  canDelete,
  pendingDelete,
  onDelete,
  onCancelDelete,
}: {
  canWrite: boolean;
  disabled: boolean;
  sourceText: string;
  canDelete: boolean;
  pendingDelete: boolean;
  onDelete: () => void;
  onCancelDelete: () => void;
}) {
  if (pendingDelete) {
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="text-[length:var(--font-size-micro)] font-semibold text-[var(--red700)]">
          삭제 예정 — 저장하면 이 키가 삭제되고 환경변수 값(또는 미설정)으로 되돌아가요.
        </span>
        <button
          type="button"
          onClick={onCancelDelete}
          disabled={disabled}
          className="shrink-0 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)] underline hover:text-[var(--text-body)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          취소
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">{sourceText}</span>
      {canWrite && canDelete ? (
        <button
          type="button"
          onClick={onDelete}
          disabled={disabled}
          className="inline-flex shrink-0 items-center gap-1 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)] hover:text-[var(--red700)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <X size={12} aria-hidden="true" />이 키 삭제
        </button>
      ) : null}
    </div>
  );
}
