import { adminPushCampaignStatusLabel } from '@/lib/admin-labels';
import type { PushCampaignStatus } from '@/types/admin-push-campaign';
import { AdminStatusPill } from '../admin-status-pill';

/** Campaign states borrow the dot color of the closest shared status; the label always names the state. */
const PILL_KEY: Record<PushCampaignStatus, string> = {
  draft: 'draft',
  pending_approval: 'closed',
  scheduled: 'open',
  sending: 'in_progress',
  sent: 'completed',
  expired: 'archived',
  cancelled: 'cancelled',
  rejected: 'blocked',
};

export function PushCampaignStatusPill({ status }: { status: PushCampaignStatus }) {
  return <AdminStatusPill status={PILL_KEY[status]} label={adminPushCampaignStatusLabel(status)} />;
}
