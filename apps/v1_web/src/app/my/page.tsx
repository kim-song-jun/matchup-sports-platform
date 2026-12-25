import type { Metadata } from 'next';
import { MyHomePageClient } from '@/components/my/my-home-client';

export const metadata: Metadata = { title: '마이' };

export default function MyPage() {
  return <MyHomePageClient />;
}
