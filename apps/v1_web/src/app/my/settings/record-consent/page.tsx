import type { Metadata } from 'next';
import { RecordConsentSettingsPageClient } from '@/components/my/record-consent-settings-page-client';

export const metadata: Metadata = { title: '경기 기록 공개' };

export default function MyRecordConsentSettingsPage() {
  return <RecordConsentSettingsPageClient />;
}
