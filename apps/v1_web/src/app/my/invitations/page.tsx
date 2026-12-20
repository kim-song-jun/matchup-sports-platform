import type { Metadata } from 'next';
import { MyInvitationsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '받은 초대' };

export default function MyInvitationsPage() {
  return <MyInvitationsPageClient />;
}
