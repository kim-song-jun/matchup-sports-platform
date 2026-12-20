import type { Metadata } from 'next';
import { MyMatchesPageClient } from '@/components/my/my-matches-client';

export const metadata: Metadata = { title: '참여한 매치' };

export default function MyJoinedMatchesPage() {
  return <MyMatchesPageClient mode="joined" />;
}
