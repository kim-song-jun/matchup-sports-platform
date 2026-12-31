'use client';

import { useState } from 'react';
import { Check, Send, X } from 'lucide-react';
import {
  useAdminPushCampaignApprove,
  useAdminPushCampaignAudience,
  useAdminPushCampaignCancel,
  useAdminPushCampaignDetail,
  useAdminPushCampaignReject,
  useAdminPushCampaignSendUrgent,
  useAdminPushCampaignSubmit,
  useAdminPushCampaignTestSend,
} from '@/hooks/use-admin-push-campaigns';
import { adminActionLabel } from '@/lib/admin-labels';
import { extractErrorCode, extractErrorDetails, extractOperatorErrorMessage } from '@/lib/error-message';
import {
  describeAudience,
  formatCampaignTime,
  sendPlanText,
  sendTimingLabel,
  singleSendConfirmText,
  approvalWaitText,
  singleSendTitle,
  type AudienceNames,
} from '@/lib/push-campaign';
import type { PushCampaignDetail, PushCampaignTestSendResult } from '@/types/admin-push-campaign';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { AdminButton } from '../admin-button';
import { AdminDetailRow } from '../admin-detail-row';
import { AdminInlineError } from '../admin-inline-error';
import { PushNotificationPreview } from '../push-notification-preview';
import { PushCampaignDeliveryNote } from './push-campaign-delivery-note';
import { PushCampaignLateSendDialog, type LateSendChoice } from './push-campaign-late-send-dialog';
import { PushCampaignPanelHeader } from './push-campaign-panel-header';
import { PushCampaignStatusPill } from './push-campaign-status-pill';

type PendingAction = 'approve' | 'reject' | 'cancel' | 'urgent' | 'submit' | null;

const REPLAYED_MESSAGE = '10분 안에 같은 내용을 이미 보냈어요. 새로 보내지 않았어요.';

export interface PushCampaignDetailPanelProps {
  id: string;
  now: Date;
  names: AudienceNames;
  onClose: () => void;
  onEdit: (detail: PushCampaignDetail) => void;
  onToast: (message: string, variant: 'success' | 'error') => void;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="tm-on-tint flex flex-col items-center justify-center gap-0.5 rounded-xl bg-[var(--surface-soft)] px-3 py-4">
      <span className="text-[length:var(--font-size-subhead)] font-bold tabular-nums text-[var(--text-strong)]">{value}</span>
      <span className="text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)]">{label}</span>
    </div>
  );
}

export function PushCampaignDetailPanel({ id, now, names, onClose, onEdit, onToast }: PushCampaignDetailPanelProps) {
  const query = useAdminPushCampaignDetail(id);
  const detail = query.data;
  const approvable = Boolean(detail?.viewer.canApprove && detail.status === 'pending_approval');
  const single = detail?.target === 'user';
  // The server refuses `submit` for a one-person urgent send; it only goes out through send-urgent.
  const urgentOnly = detail?.target === 'user' && detail.urgent;
  // An approver confirms against a fresh count; a draft's saved estimate can be stale or missing, so its author sees one too.
  const countsLive = approvable || (detail?.status === 'draft' && !single);
  const audience = useAdminPushCampaignAudience(countsLive ? id : null);

  const approve = useAdminPushCampaignApprove();
  const reject = useAdminPushCampaignReject();
  const cancel = useAdminPushCampaignCancel();
  const submit = useAdminPushCampaignSubmit();
  const sendUrgent = useAdminPushCampaignSendUrgent();
  const testSend = useAdminPushCampaignTestSend();
  const busy = [approve, reject, cancel, submit, sendUrgent, testSend].some((mutation) => mutation.isPending);

  const [pending, setPending] = useState<PendingAction>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [late, setLate] = useState<{ scheduledAt: string | null } | null>(null);
  const [testResult, setTestResult] = useState<PushCampaignTestSendResult['push'] | null>(null);
  const [recounting, setRecounting] = useState(false);

  function close() {
    setPending(null);
    setLate(null);
    setReason('');
    setError(null);
  }

  /** The approver confirms against a count taken now, so the dialog opens only once a fresh count is in. */
  async function openApprove() {
    setError(null);
    setRecounting(true);
    const recount = await audience.refetch();
    setRecounting(false);
    // A failed refetch keeps the previous count in `data`, so the status is what says the count is fresh.
    if (!recount.isError && recount.data) setPending('approve');
    else setError(extractOperatorErrorMessage(recount.error, '받는 사람 수를 다시 세지 못했어요. 잠시 후 다시 시도해 주세요.'));
  }

  /** Runs one write; a failure keeps the dialog open with the server's words so the operator can retry or back out. */
  async function attempt(action: () => Promise<string>, fallback: string) {
    setError(null);
    try {
      const message = await action();
      close();
      onToast(message, 'success');
    } catch (err) {
      setError(extractOperatorErrorMessage(err, fallback));
    }
  }

  async function doApprove(choice?: LateSendChoice) {
    if (!detail) return;
    setError(null);
    try {
      await approve.mutateAsync({ id, expectedVersion: detail.version, ...choice });
      close();
      onToast('승인했어요.', 'success');
    } catch (err) {
      if (extractErrorCode(err) === 'CAMPAIGN_SEND_TIME_PASSED') {
        const scheduledAt = (extractErrorDetails(err) as { scheduledAt?: string } | undefined)?.scheduledAt ?? null;
        setPending(null);
        setLate({ scheduledAt });
        return;
      }
      setError(extractOperatorErrorMessage(err, '승인하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
  }

  if (query.isPending) return <p role="status" className="py-8 text-center text-[length:var(--font-size-label)] text-[var(--text-muted)]">불러오고 있어요…</p>;
  if (!detail) {
    return (
      <>
        <PushCampaignPanelHeader title="발송" onClose={onClose} />
        <AdminInlineError message={extractOperatorErrorMessage(query.error, '발송을 불러오지 못했어요.')} onRetry={() => void query.refetch()} />
      </>
    );
  }

  const { viewer } = detail;
  const people = [detail.createdBy && `작성 ${detail.createdBy.name ?? '운영자'}`, detail.approvedBy && `승인 ${detail.approvedBy.name ?? '운영자'}`].filter(Boolean);
  const estimate = audience.data?.recipients ?? detail.estimatedRecipients;
  const expected = single ? '1명' : estimate === null ? null : `${estimate.toLocaleString()}명`;

  return (
    <>
      <PushCampaignPanelHeader title={detail.title} status={<PushCampaignStatusPill status={detail.status} />} onClose={onClose} />

      <div className="flex flex-col gap-4">
        {(detail.isAdvertisement || detail.urgent) && (
          <p className="flex flex-wrap gap-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
            {detail.isAdvertisement && <span>광고 푸시</span>}
            {detail.urgent && <span className="text-[var(--red700)]">긴급 공지</span>}
          </p>
        )}

        <PushNotificationPreview title={detail.delivered.title} body={detail.delivered.body} url={detail.deepLink} layout="stack" />

        <dl className="grid gap-2">
          <AdminDetailRow label="받는 사람" value={describeAudience({ ...detail, competitionTitle: detail.competition?.title }, names)} />
          <AdminDetailRow label="예상 인원" value={expected} />
          <AdminDetailRow label="보낼 때" value={sendTimingLabel(detail, now)} />
          <AdminDetailRow label="작성·승인" value={people.join(' · ')} />
          {detail.urgentReason && <AdminDetailRow label="긴급 사유" value={detail.urgentReason} />}
          {detail.status === 'pending_approval' && <AdminDetailRow label="승인 기한" value={formatCampaignTime(detail.expiresAt)} />}
          {detail.status === 'rejected' && <AdminDetailRow label="반려 사유" value={`${detail.rejectedBy?.name ?? '운영자'} · ${detail.rejectionReason ?? ''}`} />}
          {detail.status === 'cancelled' && <AdminDetailRow label="취소" value={`${detail.cancelledBy?.name ?? '운영자'} · ${formatCampaignTime(detail.cancelledAt)}`} />}
          {detail.status === 'expired' && <AdminDetailRow label="만료" value="승인이 기한 안에 없어서 보내지 않았어요." />}
        </dl>

        {detail.results && (
          <section aria-label="발송 결과" className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <Stat label="발송" value={detail.results.recipients.toLocaleString()} />
              <Stat label="건너뜀" value={detail.results.skipped.toLocaleString()} />
              <Stat label="열람" value={detail.results.opened.toLocaleString()} />
              <Stat label="읽음" value={detail.results.read.toLocaleString()} />
            </div>
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">열람은 푸시를 눌러 연 사람, 읽음은 알림함에서 읽은 사람이에요. 읽음에는 열람이 들어 있어요.</p>
            <PushCampaignDeliveryNote
              web={{ targets: detail.results.push.web.subscriptions, delivered: detail.results.push.web.delivered, failed: detail.results.push.web.failed }}
              native={{ targets: detail.results.push.native.devices, delivered: detail.results.push.native.delivered, failed: detail.results.push.native.failed }}
            />
          </section>
        )}

        {testResult && (
          <div role="status" className="flex flex-col gap-2">
            <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">내 기기로 시험 발송했어요.</p>
            <PushCampaignDeliveryNote
              web={{ targets: testResult.subscriptions, delivered: testResult.delivered, failed: testResult.failed, disabled: testResult.disabled }}
              native={testResult.native ? { targets: testResult.native.devices, delivered: testResult.native.delivered, failed: testResult.native.failed, disabled: testResult.native.disabled } : null}
            />
          </div>
        )}

        {detail.history.length > 0 && (
          <section aria-label="기록" className="flex flex-col gap-2">
            <h3 className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-muted)]">기록</h3>
            <ol className="flex flex-col gap-1.5 text-[length:var(--font-size-label)] text-[var(--text-body)]">
              {detail.history.map((entry, index) => (
                <li key={`${entry.action}-${entry.at}-${index}`} className="tabular-nums">
                  {formatCampaignTime(entry.at)} · {entry.by?.name ?? '시스템'} · {adminActionLabel(entry.action)}
                  {entry.reason ? ` — ${entry.reason}` : ''}
                </li>
              ))}
            </ol>
          </section>
        )}

        {error && !pending && !late && <p role="alert" className="rounded-xl bg-[var(--red50)] px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--red700)]">{error}</p>}

        <div className="flex flex-col gap-2 pb-2">
          {approvable && (
            <AdminButton variant="primary" disabled={busy || recounting} onClick={() => void openApprove()} icon={<Check size={16} aria-hidden="true" />} className="w-full">
              {recounting ? '받는 사람 수를 세는 중…' : '승인하고 보내기'}
            </AdminButton>
          )}
          {viewer.canSubmit && !urgentOnly && (
            <AdminButton variant="primary" disabled={busy} onClick={() => setPending('submit')} icon={<Send size={16} aria-hidden="true" />} className="w-full">
              {single ? '보내기' : '승인 요청'}
            </AdminButton>
          )}
          {viewer.canSendUrgent && (
            <AdminButton variant="danger" disabled={busy} onClick={() => setPending('urgent')} className="w-full">
              승인 없이 지금 보내기
            </AdminButton>
          )}
          <div className="grid grid-cols-2 gap-2">
            {viewer.canEdit && <AdminButton variant="secondary" disabled={busy} onClick={() => onEdit(detail)}>고치기</AdminButton>}
            {viewer.canReject && <AdminButton variant="secondary" disabled={busy} onClick={() => setPending('reject')} icon={<X size={16} aria-hidden="true" />}>반려</AdminButton>}
            {viewer.canTestSend && (
              <AdminButton
                variant="secondary"
                disabled={busy}
                onClick={() => void attempt(async () => { setTestResult((await testSend.mutateAsync(id)).push); return '내 기기로 시험 발송했어요.'; }, '시험 발송하지 못했어요.')}
              >
                내 기기로 시험 발송
              </AdminButton>
            )}
            {viewer.canCancel && <AdminButton variant="secondary" disabled={busy} onClick={() => setPending('cancel')}>발송 취소</AdminButton>}
          </div>
        </div>
      </div>

      <ConfirmModal
        open={pending === 'approve'}
        title="승인하고 보낼까요?"
        message={sendPlanText(detail, now)}
        details={<p className="tm-text-label">{audience.data ? `예상 ${audience.data.recipients.toLocaleString()}명 (방금 다시 셌어요)` : '예상 인원을 세는 중이에요…'}</p>}
        confirmLabel="승인하고 보내기"
        busy={approve.isPending}
        error={error}
        onConfirm={() => void doApprove()}
        onCancel={close}
      />
      <ConfirmModal
        open={pending === 'reject'}
        title="반려할까요?"
        message="작성한 사람이 사유를 보고 고쳐서 다시 요청할 수 있어요."
        confirmLabel="반려하기"
        tone="danger"
        reasonField={{ label: '반려 사유', value: reason, onChange: setReason, required: true, maxLength: 500 }}
        busy={reject.isPending}
        error={error}
        onConfirm={() => void attempt(async () => { await reject.mutateAsync({ id, expectedVersion: detail.version, reason: reason.trim() }); return '반려했어요.'; }, '반려하지 못했어요.')}
        onCancel={close}
      />
      <ConfirmModal
        open={pending === 'cancel'}
        title="이 발송을 취소할까요?"
        message="아직 나가지 않은 알림은 보내지 않아요. 이미 나간 알림은 되돌릴 수 없어요."
        confirmLabel="발송 취소"
        cancelLabel="그대로 두기"
        tone="danger"
        busy={cancel.isPending}
        error={error}
        onConfirm={() => void attempt(async () => { await cancel.mutateAsync({ id, expectedVersion: detail.version }); return '발송을 취소했어요.'; }, '취소하지 못했어요.')}
        onCancel={close}
      />
      <ConfirmModal
        open={pending === 'submit'}
        title={single ? singleSendTitle(detail.targetUserName) : '승인을 요청할까요?'}
        message={single ? singleSendConfirmText(detail, now) : approvalWaitText(detail)}
        confirmLabel={single ? '보내기' : '승인 요청'}
        busy={submit.isPending}
        error={error}
        onConfirm={() => void attempt(async () => {
          const result = await submit.mutateAsync({ id, expectedVersion: detail.version });
          if (!single) return '승인을 요청했어요.';
          return result.replayed ? REPLAYED_MESSAGE : '보냈어요.';
        }, single ? '보내지 못했어요.' : '승인을 요청하지 못했어요.')}
        onCancel={close}
      />
      <ConfirmModal
        open={pending === 'urgent'}
        title="승인 없이 지금 보낼까요?"
        message="긴급 공지는 두 번째 승인 없이 바로 나가요. 사유와 함께 기록이 남고, 다른 owner·ops 에게도 알려요."
        confirmLabel="지금 보내기"
        tone="danger"
        busy={sendUrgent.isPending}
        error={error}
        onConfirm={() => void attempt(async () => { const result = await sendUrgent.mutateAsync({ id, expectedVersion: detail.version }); return result.replayed ? REPLAYED_MESSAGE : '긴급 공지를 보냈어요.'; }, '보내지 못했어요.')}
        onCancel={close}
      />
      <PushCampaignLateSendDialog
        open={late !== null}
        scheduledAt={late?.scheduledAt ?? null}
        now={now}
        busy={approve.isPending}
        error={error}
        onChoose={(choice) => void doApprove(choice)}
        onClose={close}
      />
    </>
  );
}
