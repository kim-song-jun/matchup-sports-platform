import type { Metadata } from 'next';
import { MyJoinApplicationsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '보낸 가입 신청' };

export default function MyJoinApplicationsPage() {
  return <MyJoinApplicationsPageClient />;
}
