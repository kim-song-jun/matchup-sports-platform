import type { Metadata } from 'next';
import { LegalPageView } from '@/components/my/legal-page-view';
import { settingsModel } from '@/components/my/my.view-model';

export const metadata: Metadata = { title: '약관 및 정책' };

export default function MyLegalSettingsPage() {
  return <LegalPageView model={settingsModel} />;
}
