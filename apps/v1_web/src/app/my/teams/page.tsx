import type { Metadata } from 'next';
import { MyTeamsPageClient } from '@/components/my/my-teams-page-client';

export const metadata: Metadata = { title: '내 팀' };

export default function MyTeamsPage() {
  return <MyTeamsPageClient />;
}
