import type { Metadata } from 'next';
import { MyInvitationsPageClient } from '@/components/my/my-invitations-page-client';

export const metadata: Metadata = { title: '받은 초대' };

export default function MyInvitationsPage() {
  return <MyInvitationsPageClient />;
}
