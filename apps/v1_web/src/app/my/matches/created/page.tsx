import type { Metadata } from 'next';
import { MyMatchesPageClient } from '@/components/my/my-matches-client';

export const metadata: Metadata = { title: '내가 만든 매치' };

export default function MyCreatedMatchesPage() {
  return <MyMatchesPageClient mode="created" />;
}
