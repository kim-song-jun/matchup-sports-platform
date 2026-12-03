'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { StagePublicView } from './stage-public-view';
import { useBracketSchedule } from './use-bracket-schedule';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useMemberBracketIdentity } from '@/components/tournaments/member-bracket-identity';
import { useV1MyTeams, useV1MyTournamentFixtures } from '@/hooks/use-v1-api';
import { normalizeMyTeamsResponse } from '@/lib/team-role';
import { extractErrorMessage } from '@/lib/error-message';
import { hasStoredV1Session } from '@/lib/session-storage';
import type { V1TournamentDetail } from '@/types/api';
import type { PublicTournamentScheduleSeed } from '@/components/public-game-records/types';

export function ConnectedStageView({ tournament, mode, scheduleSeed }: { tournament: V1TournamentDetail; mode: 'results' | 'bracket'; scheduleSeed?: PublicTournamentScheduleSeed }) {
  const search = useSearchParams();
  const schedule = useBracketSchedule(tournament.id, scheduleSeed);
  const pages = schedule.data?.pages ?? [];
  const firstPage = pages[0];
  const entries = new Map([...pages.flatMap(page => page.items), ...(firstPage?.unscheduled ?? [])]
    .map(entry => [entry.fixtureId, entry]));
  let scheduleNotice;
  if (schedule.isError) {
    scheduleNotice = <ErrorState message={extractErrorMessage(schedule.error, '경기 일정을 불러오지 못했어요.')} onRetry={() => void schedule.refetch()} />;
  } else if (!firstPage) {
    scheduleNotice = <p role="status">경기 일정을 불러오는 중이에요.</p>;
  } else if (!firstPage.bracketPublished) {
    scheduleNotice = <EmptyState title="대진표가 아직 공개되지 않았어요" sub="대회 운영진이 대진을 확정하면 일정이 공개돼요." />;
  }
  const hiddenTeams = firstPage?.standings.some(row => row.teamName === null) ||
    [...entries.values()].some(entry => entry.home?.teamName === null || entry.away?.teamName === null);
  const preview = useMemberBracketIdentity();
  const [session, setSession] = useState(false);
  useEffect(() => setSession(hasStoredV1Session()), []);
  const enabled = session && !preview;
  const teams = useV1MyTeams(undefined, { enabled });
  const fixtures = useV1MyTournamentFixtures(tournament.id, { enabled });
  const teamIds = preview?.teamIds ?? (session ? normalizeMyTeamsResponse(teams.data).map(team => team.teamId) : []);
  const ownFixtures = preview?.myFixtures ?? (session ? fixtures.data : undefined);
  return <StagePublicView tournament={tournament} mode={mode} initialSearch={search} loadingMore={schedule.hasNextPage} scheduleEntries={entries} scheduleNotice={scheduleNotice} hiddenTeams={hiddenTeams} myTeamIds={new Set(teamIds)}
    myFixtureIds={new Set(ownFixtures?.teams.flatMap(team => team.fixtures.map(f => f.fixtureId)))} />;
}
