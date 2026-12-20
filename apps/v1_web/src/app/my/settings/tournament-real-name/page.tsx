import type { Metadata } from 'next';
import { TournamentRealNameVisibilitySettingsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '대회 기록 실명 표시' };

export default function MyTournamentRealNameVisibilitySettingsPage() {
  return <TournamentRealNameVisibilitySettingsPageClient />;
}
