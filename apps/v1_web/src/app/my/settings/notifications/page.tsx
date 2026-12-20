import type { Metadata } from 'next';
import { NotificationSettingsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '알림 설정' };

export default function MyNotificationSettingsPage() {
  return <NotificationSettingsPageClient />;
}
