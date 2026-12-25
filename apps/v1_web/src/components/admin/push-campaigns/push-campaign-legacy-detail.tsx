'use client';

import { useAdminPushCampaignLegacyDetail } from '@/hooks/use-admin-push-campaigns';
import { adminPushGenderLabel, adminPushTargetLabel } from '@/lib/admin-labels';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { formatCampaignTime } from '@/lib/push-campaign';
import { AdminButton } from '../admin-button';
import { AdminDetailRow } from '../admin-detail-row';
import { AdminInlineError } from '../admin-inline-error';
import { PushNotificationPreview } from '../push-notification-preview';
import { PushCampaignDeliveryNote } from './push-campaign-delivery-note';
import { PushCampaignPanelHeader } from './push-campaign-panel-header';

/** Sends made before campaigns existed: read-only, with what the old audit record kept. */
export function PushCampaignLegacyDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useAdminPushCampaignLegacyDetail(id);
  const item = query.data;
  return (
    <>
      <PushCampaignPanelHeader title="이전 방식으로 보낸 발송" onClose={onClose} />
      {query.isPending && <p role="status" className="py-6 text-center text-[length:var(--font-size-label)] text-[var(--text-muted)]">불러오고 있어요…</p>}
      {query.isError && <AdminInlineError message={extractOperatorErrorMessage(query.error, '발송 기록을 불러오지 못했어요.')} onRetry={() => void query.refetch()} />}
      {item && (
        <div className="flex flex-col gap-4">
          {item.content.source === 'unavailable' || item.content.source === 'ambiguous' ? (
            <p role="note" className="rounded-xl bg-[var(--surface-soft)] px-3 py-2.5 text-[length:var(--font-size-label)] text-[var(--text-muted)]">
              보낸 내용이 남아 있지 않아 제목과 대상만 보여 드려요.
            </p>
          ) : (
            <PushNotificationPreview title={item.title ?? '제목 미보관'} body={item.content.body} url={item.content.url} layout="stack" />
          )}
          <dl className="grid gap-2">
            <AdminDetailRow label="보낸 때" value={formatCampaignTime(item.createdAt)} />
            <AdminDetailRow label="보낸 사람" value={item.sender.name} />
            <AdminDetailRow label="받는 사람" value={item.target ? adminPushTargetLabel(item.target) : null} />
            {item.target && item.target !== 'user' && <AdminDetailRow label="성별" value={adminPushGenderLabel(item.gender ?? undefined)} />}
            {item.competition && <AdminDetailRow label="대회·리그" value={item.competition.title} />}
            <AdminDetailRow label="받은 인원" value={item.sent === null ? null : `${item.sent.toLocaleString()}명`} />
            <AdminDetailRow label="건너뜀" value={item.skipped === null ? null : `${item.skipped.toLocaleString()}명`} />
          </dl>
          <PushCampaignDeliveryNote
            web={item.delivery.web && { targets: item.delivery.web.total, delivered: item.delivery.web.delivered, failed: item.delivery.web.failed, disabled: item.delivery.web.disabled }}
            native={item.delivery.native && { targets: item.delivery.native.total, delivered: item.delivery.native.delivered, failed: item.delivery.native.failed, disabled: item.delivery.native.disabled }}
          />
          <AdminButton variant="secondary" onClick={onClose} className="w-full">닫기</AdminButton>
        </div>
      )}
    </>
  );
}
