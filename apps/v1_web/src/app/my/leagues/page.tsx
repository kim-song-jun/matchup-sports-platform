import type { Metadata } from 'next';
import { MyLeaguesPageClient } from '@/components/my/my-leagues-client';

export const metadata: Metadata = { title: '내 리그' };

export default function MyLeaguesPage() {
  return <MyLeaguesPageClient />;
}
