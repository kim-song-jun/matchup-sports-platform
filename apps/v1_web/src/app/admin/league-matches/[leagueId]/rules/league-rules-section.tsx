'use client';

import { isSoccerSportCode } from '@/lib/sport-code';
import { AdminToasts } from '@/components/admin';
import { TournamentPeriodSettingsEditor } from '@/components/admin/tournament-period-settings-editor';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1AdminLeagueMatch } from '@/hooks/admin/use-v1-admin-leagues';
import { useLeagueToast } from '../league-admin-context';
import { LeagueLineupSettings } from '../league-lineup-settings';
import { LeagueDisciplineSettings } from '../league-discipline-settings';
import { LeagueTeamFoulThresholdSettings } from '../league-team-foul-threshold-settings';

/** 경기 규칙 — 피리어드(전·후반 길이)·출전정지(경고 누적·퇴장)·팀 파울 기준. 앞의 둘은 리그를 연 뒤 한 번 정해 두고, 팀 파울 기준은 진행 중에도 바꿀 수 있다. */
export default function LeagueRulesSection({ leagueId }: { leagueId: string }) {
  const { data: series } = useV1AdminLeagueMatch(leagueId);
  const canWrite = useAdminCanWrite();
  const { hasShellToast, toasts, showToast } = useLeagueToast();
  // 로딩·오류는 셸이 이미 처리한다 — 여기서는 데이터가 올 때까지 비워 둔다.
  if (!series) return null;

  return (
    <div className="tm-content-enter flex flex-col gap-6">
      <div className="[&>section]:mb-0">
        <TournamentPeriodSettingsEditor tournamentId={leagueId} canWrite={canWrite} showToast={showToast} />
      </div>
      <LeagueLineupSettings league={series} canWrite={canWrite} showToast={showToast} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 items-start [&>section]:mb-0">
        <LeagueDisciplineSettings league={series} canWrite={canWrite} showToast={showToast} />
        {isSoccerSportCode(series.sportCode) ? null : <LeagueTeamFoulThresholdSettings league={series} canWrite={canWrite} showToast={showToast} />}
      </div>
      {!hasShellToast && <AdminToasts toasts={toasts} />}
    </div>
  );
}
