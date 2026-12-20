'use client';

import { useMultiFinals } from '@/hooks/use-multi-finals';
import { AwardsTab } from '../awards-tab';
import { useTournamentAdmin } from '../tournament-admin-context';
import { useV1AdminTournament } from '@/hooks/admin/use-v1-admin-tournaments';
import { AdminButton, AdminEmpty, AdminTableSkeleton } from '@/components/admin';
import { extractOperatorErrorMessage } from '@/lib/error-message';

export default function AdminTournamentAwardsPage() {
  const { tournamentId, canWrite, showToast } = useTournamentAdmin();
  const { data: tournament, isPending, isError, error, refetch } = useV1AdminTournament(tournamentId);
  if (isPending) {
    return <div role="status" aria-busy="true" aria-label="대회 정보를 불러오는 중이에요" className="p-4"><AdminTableSkeleton rows={4} cols={3} /></div>;
  }
  if (isError || !tournament || tournament.kind === undefined) {
    return (
      <div className="p-4">
        <AdminEmpty
          role="alert"
          title={extractOperatorErrorMessage(error, '대회 정보를 불러오지 못했어요.')}
          action={
            <AdminButton variant="secondary" size="md" onClick={() => void refetch()}>
              다시 시도
            </AdminButton>
          }
        />
      </div>
    );
  }
  if (tournament.stagePlan) return <AwardsTab tournamentId={tournamentId} canWrite={canWrite} showToast={showToast} allowSplitAwards stagePlan={tournament.stagePlan} finalTracks={tournament.stagePlan.stages.flatMap(s => s.pools.map(p => `stage:${p.key}`))} />;
  if (tournament.format === 'league_knockouts') return <NamedFinalAwards tournamentId={tournamentId} canWrite={canWrite} showToast={showToast} />;
  return <AwardsTab tournamentId={tournamentId} canWrite={canWrite} allowSplitAwards={tournament?.kind === 'regular_tournament'} showToast={showToast} />;
}

function NamedFinalAwards(props: { tournamentId: string; canWrite: boolean; showToast: (message: string, variant?: 'success' | 'error') => void }) {
  const { view } = useMultiFinals(props.tournamentId, true);
  if (view.isPending) {
    return (
      <div role="status" aria-busy="true" aria-label="토너먼트 설정을 불러오고 있어요" className="p-4">
        <AdminTableSkeleton rows={4} cols={3} />
      </div>
    );
  }
  if (view.isError) {
    return (
      <div className="p-4">
        <AdminEmpty
          role="alert"
          title="토너먼트 설정을 불러오지 못했어요."
          action={
            <AdminButton variant="secondary" size="md" onClick={() => void view.refetch()}>
              다시 시도
            </AdminButton>
          }
        />
      </div>
    );
  }
  return <AwardsTab {...props} allowSplitAwards finalTracks={view.data.finals.map(final => final.name)} />;
}
