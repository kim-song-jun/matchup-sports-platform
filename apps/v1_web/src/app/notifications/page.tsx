import type { Metadata } from 'next';
import { NotificationsPageClient } from '@/components/community/community-api-clients';

export const metadata: Metadata = { title: '알림' };

export default function NotificationsPage() {
  return <NotificationsPageClient />;
}
