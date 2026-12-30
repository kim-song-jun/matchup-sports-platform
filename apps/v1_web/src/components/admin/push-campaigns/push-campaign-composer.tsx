'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Send, X } from 'lucide-react';
import {
  useAdminPushCampaignCreate,
  useAdminPushCampaignPreview,
  useAdminPushCampaignSendUrgent,
  useAdminPushCampaignSubmit,
  useAdminPushCampaignTestSend,
  useAdminPushCampaignUpdate,
} from '@/hooks/use-admin-push-campaigns';
import { extractErrorDetails, extractOperatorErrorMessage } from '@/lib/error-message';
import {
  EMPTY_CAMPAIGN_FORM,
  buildAudiencePayload,
  buildWritePayload,
  framePushContent,
  hasFormErrors,
  isAudienceReady,
  isBulkTarget,
  rejectedFieldMessage,
  singleSendConfirmText,
  singleSendTitle,
  validateCampaignForm,
  type CampaignForm,
  type CampaignFormPurpose,
} from '@/lib/push-campaign';
import type { PushCampaignAudiencePayload, PushCampaignDetail, PushCampaignTestSendResult } from '@/types/admin-push-campaign';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { AdminButton } from '../admin-button';
import { BracketInspectorDrawer } from '../bracket-canvas/bracket-inspector-drawer';
import { PushNotificationPreview } from '../push-notification-preview';
import { PushCampaignAudienceFields } from './push-campaign-audience-fields';
import { PushCampaignDeliveryNote } from './push-campaign-delivery-note';
import { PushCampaignMessageFields } from './push-campaign-message-fields';

export interface ComposerEditing {
  id: string;
  version: number;
  /** The status it had when opened; anything but a draft goes back to draft when saved. */
  status: PushCampaignDetail['status'];
  form: CampaignForm;
}

export type ComposerOutcome =
  | { kind: 'draft'; detail: PushCampaignDetail }
  | { kind: 'submitted' | 'urgent'; detail: PushCampaignDetail; replayed: boolean };

export interface PushCampaignComposerProps {
  open: boolean;
  editing: ComposerEditing | null;
  isOwner: boolean;
  adTemplateApproved: boolean;
  now: Date;
  onClose: () => void;
  onFinished: (outcome: ComposerOutcome) => void;
}

type PendingConfirm = 'single' | 'urgent' | 'discard' | null;

/** Holds a value back until it has stopped changing; only primitives, so a fresh-but-equal object never restarts the wait. */
function useDebounced<T extends string | null>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function PushCampaignComposer({ open, editing, isOwner, adTemplateApproved, now, onClose, onFinished }: PushCampaignComposerProps) {
  const initial = editing?.form ?? EMPTY_CAMPAIGN_FORM;
  const [form, setForm] = useState<CampaignForm>(initial);
  // Only saves after the first save response update that draft; if the create response is lost, a stray draft the author can cancel may remain.
  const [saved, setSaved] = useState<{ id: string; version: number } | null>(editing ? { id: editing.id, version: editing.version } : null);
  const [confirm, setConfirm] = useState<PendingConfirm>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<PushCampaignTestSendResult['push'] | null>(null);
  const [attempted, setAttempted] = useState<CampaignFormPurpose | null>(null);

  const create = useAdminPushCampaignCreate();
  const update = useAdminPushCampaignUpdate();
  const submit = useAdminPushCampaignSubmit();
  const sendUrgent = useAdminPushCampaignSendUrgent();
  const testSend = useAdminPushCampaignTestSend();
  const busy = create.isPending || update.isPending || submit.isPending || sendUrgent.isPending || testSend.isPending;

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const bulk = isBulkTarget(form.target);
  const saveErrors = useMemo(() => validateCampaignForm(form, now, 'save'), [form, now]);
  const sendErrors = useMemo(() => validateCampaignForm(form, now, 'send'), [form, now]);
  const visibleErrors = attempted === 'send' ? sendErrors : attempted === 'save' ? saveErrors : {};

  const audience = isAudienceReady(form) && bulk ? buildAudiencePayload(form) : null;
  const audienceKey = useDebounced(audience ? JSON.stringify(audience) : null, 300);
  const preview = useAdminPushCampaignPreview(useMemo(() => (audienceKey ? (JSON.parse(audienceKey) as PushCampaignAudiencePayload) : null), [audienceKey]));

  const framed = framePushContent({ title: form.title, body: form.body, isAdvertisement: form.isAdvertisement });
  const adBlocked = form.isAdvertisement && !adTemplateApproved;

  function patch(next: Partial<CampaignForm>) {
    setForm((current) => ({ ...current, ...next }));
    setError(null);
  }

  async function persist(): Promise<PushCampaignDetail> {
    const payload = buildWritePayload(form);
    const detail = saved
      ? await update.mutateAsync({ id: saved.id, expectedVersion: saved.version, ...payload })
      : await create.mutateAsync(payload);
    setSaved({ id: detail.id, version: detail.version });
    return detail;
  }

  /** Runs an action that needs a saved draft; stops (without touching the server) while the form is still invalid for that purpose. */
  async function run(purpose: CampaignFormPurpose, action: (draft: PushCampaignDetail) => Promise<void>) {
    setAttempted(purpose);
    if (hasFormErrors(purpose === 'send' ? sendErrors : saveErrors)) return;
    setError(null);
    try {
      await action(await persist());
    } catch (err) {
      setError(rejectedFieldMessage(extractErrorDetails(err)) ?? extractOperatorErrorMessage(err, '처리하지 못했어요. 잠시 후 다시 시도해 주세요.'));
    } finally {
      setConfirm(null);
    }
  }

  const saveDraft = () => run('save', async (draft) => onFinished({ kind: 'draft', detail: draft }));

  const requestApproval = () =>
    run('send', async (draft) => {
      const result = await submit.mutateAsync({ id: draft.id, expectedVersion: draft.version });
      onFinished({ kind: 'submitted', detail: result, replayed: result.replayed === true });
    });

  const sendNowUrgent = () =>
    run('send', async (draft) => {
      const result = await sendUrgent.mutateAsync({ id: draft.id, expectedVersion: draft.version });
      onFinished({ kind: 'urgent', detail: result, replayed: result.replayed === true });
    });

  // The server refuses `submit` for a one-person urgent send (409 CAMPAIGN_URGENT_SEND_REQUIRED); it only goes out through send-urgent.
  const sendSingle = () => (form.urgent ? sendNowUrgent() : requestApproval());

  const runTestSend = () =>
    run('save', async (draft) => {
      const result = await testSend.mutateAsync(draft.id);
      setTestResult(result.push);
    });

  function requestClose() {
    if (busy) return;
    if (dirty) setConfirm('discard');
    else onClose();
  }

  function openConfirm(kind: Exclude<PendingConfirm, 'discard' | null>) {
    setAttempted('send');
    if (!hasFormErrors(sendErrors)) setConfirm(kind);
  }

  const estimate = preview.data
    ? `예상 ${preview.data.recipients.toLocaleString()}명${preview.data.noticeOff > 0 ? ` (공지 알림을 끈 ${preview.data.noticeOff.toLocaleString()}명 제외)` : ''}`
    : preview.isError
      ? '예상 인원을 불러오지 못했어요.'
      : audience
        ? '예상 인원을 세는 중이에요…'
        : '대상을 고르면 예상 인원을 보여 드려요.';

  const statusNote = editing && editing.status !== 'draft' ? '고치면 승인이 풀리고 초안으로 돌아가요. 다시 승인 요청을 해야 보내져요.' : null;

  return (
    <>
      <BracketInspectorDrawer open={open} onClose={requestClose} ariaLabel={editing ? '발송 고치기' : '새 발송 작성'} pending={busy}>
        <div className="flex items-center justify-between gap-2 pb-3">
          <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">{editing ? '발송 고치기' : '새 발송'}</h2>
          <button
            type="button"
            onClick={requestClose}
            aria-label="닫기"
            className="inline-flex size-11 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col gap-5">
          {statusNote && <p role="note" className="rounded-xl bg-[var(--tint-orange)] px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--orange700)]">{statusNote}</p>}

          <PushCampaignAudienceFields form={form} onChange={patch} disabled={busy} advertisement={form.isAdvertisement} />
          <PushCampaignMessageFields form={form} errors={visibleErrors} onChange={patch} disabled={busy} now={now} isOwner={isOwner} adTemplateApproved={adTemplateApproved} />
          {visibleErrors.recipient && <p role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">{visibleErrors.recipient}</p>}

          <div className="flex flex-col gap-3 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4">
            <PushNotificationPreview title={framed.title || '알림 제목을 입력해 주세요.'} body={framed.body} url={form.deepLink.trim() || null} layout="stack" isPlaceholder={!form.title.trim()} />
            <p data-testid="push-campaign-audience-estimate" className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] tabular-nums">
              {bulk ? estimate : '받는 사람 1명'}
            </p>
          </div>

          {testResult && (
            <div role="status" className="flex flex-col gap-2">
              <p className="text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">내 기기로 시험 발송했어요.</p>
              <PushCampaignDeliveryNote
                web={{ targets: testResult.subscriptions, delivered: testResult.delivered, failed: testResult.failed, disabled: testResult.disabled }}
                native={testResult.native ? { targets: testResult.native.devices, delivered: testResult.native.delivered, failed: testResult.native.failed, disabled: testResult.native.disabled } : null}
              />
            </div>
          )}

          {error && <p role="alert" className="rounded-xl bg-[var(--red50)] px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--red700)]">{error}</p>}

          <div className="flex flex-col gap-2 pb-2">
            {bulk ? (
              <AdminButton variant="primary" disabled={busy || adBlocked} onClick={() => void requestApproval()} icon={<Send size={16} aria-hidden="true" />} className="w-full">
                {submit.isPending ? '요청하는 중…' : '승인 요청'}
              </AdminButton>
            ) : (
              <AdminButton variant="primary" disabled={busy} onClick={() => openConfirm('single')} icon={<Send size={16} aria-hidden="true" />} className="w-full">
                보내기
              </AdminButton>
            )}
            {bulk && form.urgent && (
              <AdminButton variant="danger" disabled={busy} onClick={() => openConfirm('urgent')} icon={<AlertTriangle size={16} aria-hidden="true" />} className="w-full">
                승인 없이 지금 보내기
              </AdminButton>
            )}
            <div className="grid grid-cols-2 gap-2">
              <AdminButton variant="secondary" disabled={busy} onClick={() => void saveDraft()}>
                {create.isPending || update.isPending ? '저장하는 중…' : '초안 저장'}
              </AdminButton>
              <AdminButton variant="secondary" disabled={busy} onClick={() => void runTestSend()}>
                내 기기로 시험 발송
              </AdminButton>
            </div>
            {adBlocked && <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">광고는 문구 틀이 확인되기 전까지 승인 요청을 할 수 없어요.</p>}
          </div>
        </div>
      </BracketInspectorDrawer>

      <ConfirmModal
        open={confirm === 'single'}
        title={singleSendTitle(form.user?.label ?? null)}
        message={singleSendConfirmText({ urgent: form.urgent, requestedSendAt: buildWritePayload(form).requestedSendAt ?? null }, now)}
        confirmLabel="보내기"
        busy={busy}
        onConfirm={() => void sendSingle()}
        onCancel={() => !busy && setConfirm(null)}
      />
      <ConfirmModal
        open={confirm === 'urgent'}
        title="승인 없이 지금 보낼까요?"
        message="긴급 공지는 두 번째 승인 없이 바로 나가요. 사유와 함께 기록이 남고, 다른 owner·ops 에게도 알려요."
        details={preview.data ? <p className="tm-text-label">{`예상 ${preview.data.recipients.toLocaleString()}명에게 가요.`}</p> : undefined}
        confirmLabel="지금 보내기"
        tone="danger"
        busy={busy}
        onConfirm={() => void sendNowUrgent()}
        onCancel={() => !busy && setConfirm(null)}
      />
      <ConfirmModal
        open={confirm === 'discard'}
        title="작성하던 내용을 닫을까요?"
        message={saved ? '저장하지 않은 수정은 사라져요. 지금까지 저장한 초안은 남아 있어요.' : '저장하지 않은 내용은 사라져요.'}
        confirmLabel="닫기"
        cancelLabel="계속 쓰기"
        tone="danger"
        onConfirm={() => {
          setConfirm(null);
          onClose();
        }}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
