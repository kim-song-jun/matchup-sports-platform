import type { Metadata } from 'next';
import { MatchApplicationsPageClient } from './client';

export const metadata: Metadata = { title: '신청자 관리' };

export default async function MatchApplicationsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MatchApplicationsPageClient matchId={id} />;
}
