'use client';

import { AdminDisciplinePanel } from '@/components/admin/discipline/admin-discipline-panel';
import { tournamentInfoHref } from '../info-sections';
import { useTournamentAdmin } from '../tournament-admin-context';

export default function AdminTournamentDisciplinePage() {
  const { tournamentId, basePath } = useTournamentAdmin();
  return <AdminDisciplinePanel competitionId={tournamentId} rulesHref={tournamentInfoHref(tournamentId, 'rules', basePath)} />;
}
