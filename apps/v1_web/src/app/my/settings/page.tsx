import type { Metadata } from 'next';
import { SettingsPageClient } from '@/components/my/settings-page-client';

export const metadata: Metadata = { title: '설정' };

export default function MySettingsPage() {
  return <SettingsPageClient />;
}
