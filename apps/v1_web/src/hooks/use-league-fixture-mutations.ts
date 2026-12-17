'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { v1Post } from '@/lib/api-client';
import { leagueViewKeys, v1Keys } from '@/lib/query-keys';

export interface V1SwapLeagueFixtureSidesResult {
  teamMatchId: string;
  leagueId?: string;
  homeTeamId: string | null;
  awayTeamId: string | null;
  homeSlotId?: string | null;
  awaySlotId?: string | null;
}

export interface V1ResetLeagueFixturesResult {
  leagueId?: string;
  deletedCount?: number;
  deletedFixtures?: number;
  deletedSlots?: number;
}

async function invalidateLeagueFixtureQueries(
  queryClient: QueryClient,
  leagueId: string,
  teamMatchId?: string,
) {
  const keys = [
    ...leagueViewKeys(leagueId),
    v1Keys.adminTournamentBracket(leagueId),
    ...(teamMatchId ? [v1Keys.teamMatch(teamMatchId)] : []),
  ];
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

/** `POST /admin/league-matches/:leagueId/fixtures/:teamMatchId/swap-sides` — 홈·원정(및 연결 슬롯)을 맞바꾼다. */
export function useV1SwapLeagueFixtureSides(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId }: { teamMatchId: string }) =>
      v1Post<V1SwapLeagueFixtureSidesResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/fixtures/${encodeURIComponent(teamMatchId)}/swap-sides`,
      ),
    onSuccess: (_result, { teamMatchId }) =>
      invalidateLeagueFixtureQueries(queryClient, leagueId, teamMatchId),
  });
}

/** `POST /admin/league-matches/:leagueId/fixtures/reset` — 시작 전 리그의 일정·슬롯을 모두 초기화한다. */
export function useV1ResetLeagueFixtures(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      v1Post<V1ResetLeagueFixturesResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/fixtures/reset`,
      ),
    onSuccess: () => invalidateLeagueFixtureQueries(queryClient, leagueId),
  });
}


export function useSwapLeaguePair(leagueId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ([first, second]: [string, string]) =>
      v1Post<{ teamMatchIds: string[] }>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/fixtures/${encodeURIComponent(first)}/swap-pair/${encodeURIComponent(second)}`,
      ),
    onSuccess: ({ teamMatchIds }) => Promise.all([
      invalidateLeagueFixtureQueries(client, leagueId),
      ...teamMatchIds.map(id => client.invalidateQueries({ queryKey: v1Keys.teamMatch(id) })),
    ]),
  });
}
