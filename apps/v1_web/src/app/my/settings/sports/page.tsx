import type { Metadata } from 'next';
import { SportsSettingsPageClient } from '@/components/my/sports-settings-page-client';

export const metadata: Metadata = { title: '운동 정보' };

export default function MySportsSettingsPage() {
  return <SportsSettingsPageClient />;
}
