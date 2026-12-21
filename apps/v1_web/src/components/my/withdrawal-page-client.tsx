'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { AlertTriangleIcon, ChevronLeftIcon, ChevronRightIcon, InfoCircleIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useCreateCtaSpace } from '@/components/v1-ui/use-create-cta-space';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';
import { extractErrorMessage } from '@/lib/error-message';
import { reportClientError } from '@/lib/client-error-reporter';
import { clearAuthHandoffStorage } from '@/lib/auth-handoff-storage';
import { clearStoredV1Session } from '@/lib/session-storage';
import { clearV1IdentityCache } from '@/lib/query-keys';
import { disconnectV1Socket } from '@/lib/v1-socket';
import { useV1WithdrawalRequest } from '@/hooks/use-v1-api';
import { isV1NetworkError, v1Api, V1ApiError } from '@/lib/api-client';
import { WithdrawalErrorCard } from './withdrawal-error-card';
import { WITHDRAWAL_GRACE_NOTICE } from './withdrawal-guidance';

const WITHDRAWAL_PUSH_CLEANUP_TIMEOUT_MS = 1_500;

const WITHDRAWAL_RECONCILIATION_TIMEOUT_MS = 1_500;

function requestWithAbortTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMessage: string,
): Promise<T> {
  const controller = new AbortController();

  return new Promise<T>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      controller.abort();
      reject(new Error(timeoutMessage));
    }, WITHDRAWAL_RECONCILIATION_TIMEOUT_MS);

    void Promise.resolve()
      .then(() => request(controller.signal))
      .then(
        (result) => {
          window.clearTimeout(timeoutId);
          resolve(result);
        },
        (error: unknown) => {
          window.clearTimeout(timeoutId);
          reject(error);
        },
      );
  });
}

function isConfirmedInactiveSession(error: unknown): boolean {
  return error instanceof V1ApiError
    && ((error.statusCode === 401 && error.code === 'UNAUTHENTICATED')
      || (error.statusCode === 403 && error.code === 'PERMISSION_DENIED'));
}

export function WithdrawalPageClient() {
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef);
  const queryClient = useQueryClient();
  const pushRegistration = useV1PushRegistration();
  const [reason, setReason] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [isRequestLocked, setIsRequestLocked] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const requestLockRef = useRef(false);
  const finalizingRef = useRef(false);
  // #4: 비가역 작업이므로 confirm 모달로 이중 확인한다.
  const { confirm, ConfirmModal } = useConfirm();
  const completeWithdrawal = () => {
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    setIsFinalizing(true);

    let settled = false;
    let timeoutId: number | undefined;
    const finishWithdrawalNavigation = () => {
      if (settled) return;
      settled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      // A document navigation creates a fresh QueryClient and guest session probe.
      window.location.replace('/login');
    };

    // Arm the hard navigation deadline before storage or device APIs can fail or stall.
    timeoutId = window.setTimeout(() => {
      if (settled) return;
      try {
        reportClientError({
          message: '탈퇴 후 기기 알림 구독 해제가 제한 시간 안에 끝나지 않았어요.',
          level: 'warn',
          context: { flow: 'withdrawal-push-unsubscribe-timeout' },
        });
      } finally {
        finishWithdrawalNavigation();
      }
    }, WITHDRAWAL_PUSH_CLEANUP_TIMEOUT_MS);

    try {
      clearStoredV1Session();
    } catch (error) {
      reportClientError({
        message: extractErrorMessage(error, '탈퇴 후 저장된 로그인 정보를 정리하지 못했어요.'),
        level: 'warn',
        context: { flow: 'withdrawal-session-cleanup' },
      });
    }
    // 이 탭에서 이어 로그인하는 다른 계정이 연결·철회 토큰을 쓰지 않게 비운다.
    clearAuthHandoffStorage();
    try {
      disconnectV1Socket();
    } catch (error) {
      reportClientError({
        message: extractErrorMessage(error, '탈퇴 후 실시간 연결을 종료하지 못했어요.'),
        level: 'warn',
        context: { flow: 'withdrawal-socket-cleanup' },
      });
    }
    try {
      clearV1IdentityCache(queryClient);
    } catch (error) {
      reportClientError({
        message: extractErrorMessage(error, '탈퇴 후 계정 정보를 정리하지 못했어요.'),
        level: 'warn',
        context: { flow: 'withdrawal-cache-cleanup' },
      });
    }

    // Authenticated server cleanup cannot remove the registration after session termination;
    // revoke this device locally and let the server-side account/push lifecycle own its row.
    void pushRegistration.unsubscribe({ reason: 'sign-out', skipServerUnsubscribe: true }).then(
      () => finishWithdrawalNavigation(),
      (error) => {
        if (settled) return;
        try {
          reportClientError({
            message: extractErrorMessage(error, '탈퇴 후 기기 알림 구독을 해제하지 못했어요.'),
            level: 'warn',
            context: { flow: 'withdrawal-push-unsubscribe' },
          });
        } finally {
          finishWithdrawalNavigation();
        }
      },
    );
  };
  const releaseWithdrawalLock = () => {
    requestLockRef.current = false;
    setIsRequestLocked(false);
  };
  const reconcileAmbiguousWithdrawal = async (error: Error) => {
    const needsReconciliation = isV1NetworkError(error)
      || (error instanceof V1ApiError && (
        error.statusCode === 0
        || error.statusCode >= 500
        || (error.statusCode === 403 && error.code === 'PERMISSION_DENIED')
      ));
    if (!needsReconciliation) {
      releaseWithdrawalLock();
      return;
    }

    try {
      await requestWithAbortTimeout(
        (signal) => v1Api('/auth/me', { method: 'GET', signal }),
        'Withdrawal auth reconciliation timed out.',
      );
      // The cookie still authenticates. Keep the server outcome unknown and let the user retry.
      releaseWithdrawalLock();
    } catch (authError) {
      if (!isConfirmedInactiveSession(authError)) {
        reportClientError({
          message: extractErrorMessage(authError, '탈퇴 요청 결과와 로그인 상태를 확인하지 못했어요.'),
          level: 'warn',
          context: { flow: 'withdrawal-outcome-reconciliation' },
        });
        releaseWithdrawalLock();
        return;
      }

      try {
        await requestWithAbortTimeout(
          (signal) => v1Api<{ ok: boolean }>('/auth/logout', {
            method: 'POST',
            body: JSON.stringify({}),
            signal,
          }),
          'Withdrawal logout cleanup timed out.',
        );
      } catch (logoutError) {
        reportClientError({
          message: extractErrorMessage(logoutError, '확인되지 않은 탈퇴 요청 뒤 서버 로그인 쿠키를 정리하지 못했어요.'),
          level: 'warn',
          context: { flow: 'withdrawal-outcome-logout' },
        });
      }

      // Auth rejection confirms that this browser must become a guest, not that withdrawal
      // committed. Keep the request error visible while clearing this browser's identity.
      completeWithdrawal();
    }
  };
  const withdrawal = useV1WithdrawalRequest({
    onSuccess: completeWithdrawal,
    onError: reconcileAmbiguousWithdrawal,
  });
  const handleWithdraw = () => {
    if (requestLockRef.current || finalizingRef.current || withdrawal.isPending) return;
    requestLockRef.current = true;
    setIsRequestLocked(true);
    void confirm({
      title: '탈퇴 요청',
      message: '정말 탈퇴 요청할까요? 30일 안에는 다시 로그인해 취소할 수 있지만, 빠진 팀과 경기 명단은 돌아오지 않아요.',
      confirmLabel: '탈퇴 요청',
      tone: 'danger',
    }).then((ok) => {
      if (!ok) {
        releaseWithdrawalLock();
        return;
      }
      // The mutation-level success callback survives observer unmounting. The error callback
      // reconciles only ambiguous network/server failures; definitive errors stay in the card.
      withdrawal.mutate({ reason: reason || null });
    });
  };

  return (
    <>
      {ConfirmModal}
      <div className="tm-my-shell tm-my-fixed-cta-shell tm-content-enter">
        <div className="tm-my-withdrawal-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">회원 탈퇴</h1>
          </div>
          <section className="tm-danger-panel">
            <div className="tm-danger-panel-head">
              <span className="tm-danger-panel-icon" aria-hidden="true">
                <AlertTriangleIcon size={20} strokeWidth={2} />
              </span>
              <div className="tm-text-heading">탈퇴 전 확인해 주세요</div>
            </div>
            <p className="tm-text-body" style={{ margin: '12px 0 0', lineHeight: 1.6 }}>진행 중인 매치가 있거나 팀 운영 권한(팀장·매니저)을 갖고 있으면 탈퇴가 제한돼요.</p>
            <p className="tm-text-body" style={{ margin: '8px 0 0', lineHeight: 1.6 }}>{WITHDRAWAL_GRACE_NOTICE}</p>
          </section>
          <Card pad={16}>
            <button
              type="button"
              className="tm-withdrawal-info-toggle tm-pressable"
              aria-expanded={infoOpen}
              aria-controls="withdrawal-info-detail"
              onClick={() => setInfoOpen((current) => !current)}
            >
              <span className="tm-withdrawal-info-icon" aria-hidden="true">
                <InfoCircleIcon size={18} strokeWidth={2} />
              </span>
              <span className="tm-text-body" style={{ flex: 1, textAlign: 'left' }}>탈퇴 처리 안내</span>
              <span className="tm-withdrawal-info-arrow" aria-hidden="true">
                <ChevronRightIcon size={16} strokeWidth={2} />
              </span>
            </button>
            {infoOpen ? (
              <div className="tm-withdrawal-info-detail" id="withdrawal-info-detail">
                <div>
                  <div className="tm-text-label" style={{ color: 'var(--text-strong)' }}>요청 상태</div>
                  <div className="tm-text-caption">탈퇴 신청 후 계정 확인 절차가 진행돼요</div>
                </div>
                <div>
                  <div className="tm-text-label" style={{ color: 'var(--text-strong)' }}>알림 중지</div>
                  <div className="tm-text-caption">요청 접수와 동시에 이 계정의 푸시 등록을 해제해요</div>
                </div>
                <div>
                  <div className="tm-text-label" style={{ color: 'var(--text-strong)' }}>보관 데이터</div>
                  <div className="tm-text-caption">완료 경기·결제·분쟁 기록은 정해진 목적과 기간에 한해 보관돼요</div>
                </div>
              </div>
            ) : null}
          </Card>
          <label className="tm-create-field">
            <span className="tm-text-label">탈퇴 사유</span>
            <textarea className="tm-input tm-create-input-multiline" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="선택 입력" />
          </label>
          {withdrawal.isError ? <WithdrawalErrorCard error={withdrawal.error} /> : null}
        </div>
      </div>
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-my-withdrawal-cta">
        <button
          className="tm-btn tm-btn-lg tm-btn-danger tm-btn-block"
          type="button"
          disabled={withdrawal.isPending || isRequestLocked || isFinalizing}
          onClick={handleWithdraw}
        >
          {withdrawal.isPending ? '요청 중' : '탈퇴 요청'}
        </button>
      </div>
    </>
  );
}
