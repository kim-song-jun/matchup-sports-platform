import type { Metadata } from 'next';
import { SportsSettingsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '운동 정보' };

export default function MySportsSettingsPage() {
  return <SportsSettingsPageClient />;
}
