'use client';

import {
  useV1AckAllSmsFailures,
  useV1AckSmsFailures,
  useV1AdminMonitoringSummary,
  useV1RecentSmsFailures,
} from '@/hooks/admin/use-v1-admin-console';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { formatAdminDateTime } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { AdminToasts, useAdminToast } from '@/components/admin';
import { FailureLogTable } from './failure-log-table';
import type { AdminTableColumn } from '@/components/admin';
import type { V1SmsFailureSummary } from '@/types/api';

/**
 * 서버가 내려주는 eventType 은 자유 문자열이라, 아는 값만 한국어로 바꾸고 모르는 값은
 * 원문을 그대로 보여준다 — 백엔드에 새 이벤트가 추가돼도 빈칸이 되지 않는다.
 * 이메일 인증 실패도 같은 이벤트 유형으로 기록된다. 어느 흐름인지는 detail 맨 앞 머리로 가른다 —
 * 「가입 전 · 」「이메일 찾기 · 」, 로그인 뒤 인증은 「휴대폰 · 」「이메일 · 」. 문자 하루 상한은 센 기준을
 * 「휴대폰 · 」「IP · 」로 적는다.
 */
const EVENT_TYPE_LABEL: Record<string, string> = {
  SMS_SEND_FAILED: 'SMS 발송 실패',
  SMS_NOT_CONFIGURED: 'SMS 설정 없음',
  VERIFICATION_CODE_MISMATCH: '인증번호 불일치',
  VERIFICATION_TOO_MANY_ATTEMPTS: '시도 횟수 초과',
  VERIFICATION_RESEND_COOLDOWN: '재발송 대기',
  SMS_DAILY_LIMIT_EXCEEDED: '문자 하루 상한',
};

function eventTypeLabel(eventType: string): string {
  return EVENT_TYPE_LABEL[eventType] ?? eventType;
}

// 도메인 컬럼만 정의한다 — ack 열·로딩·에러·빈 상태는 FailureLogTable 골격 소관.
const COLUMNS: AdminTableColumn<V1SmsFailureSummary>[] = [
  {
    key: 'eventType',
    header: '유형',
    render: (failure) => (
      <span className="text-[length:var(--font-size-label)] font-medium text-[var(--text-body)] whitespace-nowrap">
        {eventTypeLabel(failure.eventType)}
      </span>
    ),
  },
  {
    key: 'phoneMasked',
    header: '대상',
    render: (failure) => (
      <span className="font-mono text-[length:var(--font-size-label)] text-[var(--text-muted)]">
        …{failure.phoneMasked}
      </span>
    ),
  },
  {
    key: 'resultCode',
    header: '결과 코드',
    align: 'center',
    width: 'w-[96px]',
    render: (failure) => (
      <span className="font-mono tabular-nums text-[var(--text-body)]">{failure.resultCode ?? '—'}</span>
    ),
  },
  {
    key: 'detail',
    header: '상세',
    render: (failure) => (
      // detail 은 provider 응답 본문까지 들어올 수 있어 길다 — 한 줄로 자르고
      // 전체 내용은 title 로 확인하게 한다.
      // truncate(=white-space:nowrap)는 lg 이상에서만 건다. 모바일 카드의 값 셀(dd)은
      // flex-1 이지만 min-w-0 가 없어, nowrap 텍스트가 곧 min-content 폭이 되어 셀이
      // 줄어들지 못하고 카드 밖으로 넘친다. 모바일에선 줄바꿈시켜 전문을 그대로 읽히고,
      // 폭이 넉넉한 데스크톱 테이블에서만 한 줄로 잘라 title 로 전문을 보게 한다.
      <span className="block break-words text-[var(--text-muted)] lg:max-w-[280px] lg:truncate" title={failure.detail ?? undefined}>
        {failure.detail ?? '—'}
      </span>
    ),
  },
  {
    key: 'createdAt',
    header: '발생 시각',
    render: (failure) => (
      <span className="text-[var(--text-muted)] whitespace-nowrap">{formatAdminDateTime(failure.createdAt)}</span>
    ),
  },
];

// ── Component ─────────────────────────────────────────────────────────────
export function SmsFailureTable() {
  const canWrite = useAdminCanWrite();
  const { toasts, showToast } = useAdminToast();
  const { data: failures, isLoading, isError, error, refetch } = useV1RecentSmsFailures(100);
  const { data: monitoringSummary } = useV1AdminMonitoringSummary();
  const ackMutation = useV1AckSmsFailures();
  const ackAllMutation = useV1AckAllSmsFailures();

  return (
    <>
      <FailureLogTable<V1SmsFailureSummary>
        columns={COLUMNS}
        rows={failures ?? []}
        isLoading={isLoading}
        isError={isError}
        error={error}
        onRetry={() => void refetch()}
        onAck={(ids) =>
          ackMutation.mutate(ids, {
            onSuccess: () =>
              showToast(ids.length > 1 ? `${ids.length}건을 일괄 확인 처리했어요.` : '확인 처리했어요.', 'success'),
            onError: (err) => showToast(extractOperatorErrorMessage(err, '확인 처리에 실패했어요.'), 'error'),
          })
        }
        onAckAll={() =>
          ackAllMutation.mutate(undefined, {
            onSuccess: (res) =>
              showToast(`${res.acknowledgedCount.toLocaleString('ko-KR')}건을 모두 확인 처리했어요.`, 'success'),
            onError: (err) => showToast(extractOperatorErrorMessage(err, '일괄 확인 처리에 실패했어요.'), 'error'),
          })
        }
        totalUnackedCount={monitoringSummary?.smsUnacked}
        ackPending={ackMutation.isPending || ackAllMutation.isPending}
        // 유형 라벨에 이미 '실패'가 들어가는 경우가 많아 '… 실패 확인'은 중복이 된다.
        // 대상까지 붙여 같은 유형의 행끼리도 스크린리더에서 구분되게 한다.
        ackAriaLabel={(failure) => `${eventTypeLabel(failure.eventType)} (대상 ${failure.phoneMasked}) 확인 처리`}
        canWrite={canWrite}
        emptyTitle="최근 실패 기록이 없어요"
        emptyDescription="SMS 발송이나 휴대폰·이메일 인증이 실패하면 여기에 표시돼요."
        renderMobileCard={(failure) => (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                {eventTypeLabel(failure.eventType)}
              </span>
              <span className="shrink-0 text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-muted)]">
                {formatAdminDateTime(failure.createdAt)}
              </span>
            </div>
            <p className="font-mono text-[length:var(--font-size-micro)] text-[var(--text-muted)] tabular-nums">
              …{failure.phoneMasked} · 결과 {failure.resultCode ?? '—'}
            </p>
            {failure.detail ? (
              <p className="break-words text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                {failure.detail}
              </p>
            ) : null}
          </div>
        )}
      />
      <AdminToasts toasts={toasts} />
    </>
  );
}
