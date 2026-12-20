import type { Metadata } from 'next';
import { StaffClient } from '@/components/tournament-live/staff-client';

export const metadata: Metadata = { title: '스태프·구장' };

interface Props {
  params: Promise<{ id: string }>;
}

export default async function TournamentOperationsStaffPage({ params }: Props) {
  const { id } = await params;
  return <StaffClient tournamentId={id} />;
}
