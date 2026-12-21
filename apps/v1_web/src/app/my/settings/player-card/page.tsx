import type { Metadata } from 'next';
import { PlayerCardHiddenSettingsPageClient } from '@/components/my/player-card-hidden-settings-page-client';

export const metadata: Metadata = { title: '선수 카드 설정' };

export default function MyPlayerCardSettingsPage() {
  return <PlayerCardHiddenSettingsPageClient />;
}
