import type { Metadata } from 'next';
import { RecordConsentSettingsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '경기 기록 공개' };

export default function MyRecordConsentSettingsPage() {
  return <RecordConsentSettingsPageClient />;
}
