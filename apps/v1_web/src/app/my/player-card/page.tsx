import type { Metadata } from 'next';
import { MyPlayerCardPageClient } from '@/components/my/my-player-card-page-client';

export const metadata: Metadata = { title: '내 선수 카드' };

export default function MyPlayerCardPage() {
  return <MyPlayerCardPageClient />;
}
