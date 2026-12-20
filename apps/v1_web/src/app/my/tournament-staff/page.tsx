import type { Metadata } from 'next';
import { MyTournamentStaffPageClient } from '@/components/my/my-tournament-staff-client';
import { TOURNAMENT_STAFF_ENTRY_LABEL } from '@/lib/tournament-staff-entry-label';

export const metadata: Metadata = { title: TOURNAMENT_STAFF_ENTRY_LABEL };

export default function MyTournamentStaffPage() {
  return <MyTournamentStaffPageClient />;
}
