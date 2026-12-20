import type { Metadata } from 'next';
import { MyActivityPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '내 활동' };

export default function MyActivityPage() {
  return <MyActivityPageClient />;
}
