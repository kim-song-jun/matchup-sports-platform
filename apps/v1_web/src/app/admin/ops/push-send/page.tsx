'use client';

import { AdminPageHeader } from '@/components/admin';
import { PushCampaignBoard } from '@/components/admin/push-campaigns/push-campaign-board';
import { useV1AdminMe } from '@/hooks/admin/use-v1-admin-console';

export default function AdminPushSendPage() {
  const { data: admin } = useV1AdminMe();
  const role = admin?.adminRole;

  return (
    <>
      <AdminPageHeader eyebrow="운영" title="푸시 발송" description="초안을 쓰고, 다른 운영자의 승인을 받아 보내요." />
      <PushCampaignBoard canWrite={role === 'owner' || role === 'ops'} isOwner={role === 'owner'} />
    </>
  );
}
