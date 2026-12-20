import type { Metadata } from 'next';
import { SettingsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '설정' };

export default function MySettingsPage() {
  return <SettingsPageClient />;
}
