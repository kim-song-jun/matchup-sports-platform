import type { Metadata } from 'next';
import { MyStaffFixturesPageClient } from '@/components/my/my-staff-fixtures-client';

export const metadata: Metadata = { title: '담당 경기' };

export default async function MyStaffFixturesPage({
  params,
}: {
  params: Promise<{ tournamentId: string }>;
}) {
  const { tournamentId } = await params;
  return <MyStaffFixturesPageClient tournamentId={tournamentId} />;
}
