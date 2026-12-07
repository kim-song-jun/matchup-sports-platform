'use client';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { v1Keys } from '@/lib/query-keys';
import type { StagePlan, StagePlanView } from '@/types/stage-plan';
const stagesPath = (id: string) => `/admin/tournaments/${encodeURIComponent(id)}/stages`;
/** The API's answers for a competition that has no stage plan (not staged, or a league). */
const NOT_STAGED_CODES = ['STAGE_PLAN_INVALID', 'TOURNAMENT_NOT_FOUND'] as const;

/**
 * 단계·대진 변경으로 영향받는 대진/대회 요약/운영 보드/내 경기 캐시만 무효화한다.
 * `adminTournament`/`tournament`는 `exact: true`로 걸어 참가 신청·후원사·공지 등
 * 하위 리소스가 불필요하게 다시 읽히지 않게 막는다.
 */
export async function invalidateStagePlanRelatedQueries(
  client: QueryClient,
  tournamentId: string,
): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) }),
    client.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId), exact: true }),
    client.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId), exact: true }),
    client.invalidateQueries({ queryKey: v1Keys.tournamentOperationsBoardAll(tournamentId) }),
    client.invalidateQueries({ queryKey: v1Keys.myTournamentFixtures(tournamentId) }),
  ]);
}
/**
 * The stage plan view alone (shared cache with the management dialog), for screens that only read it.
 * `whenStaged`: the screen does not know whether the competition is staged, so "not staged" answers are expected
 * (not logged) and end polling.
 */
export function useStagePlanView(id: string, options: { enabled?: boolean; refetchInterval?: number; whenStaged?: boolean } = {}) {
  const { v1Get } = useV1DataSource();
  const { refetchInterval, whenStaged = false } = options;
  return useQuery({
    queryKey: ['stages', id],
    queryFn: () => v1Get<StagePlanView>(stagesPath(id), undefined, whenStaged ? { expectedErrorCodes: NOT_STAGED_CODES } : undefined),
    enabled: options.enabled ?? true,
    refetchInterval: refetchInterval === undefined ? undefined : query => (query.state.status === 'error' ? false : refetchInterval),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
/** `onResult` sees this caller's own mutation result before the shared cache shows it. */
export function useStagePlan(id: string, options: { onResult?: (data: StagePlanView) => void } = {}) {
  const { v1Post, v1Put } = useV1DataSource();
  const client = useQueryClient(), path = stagesPath(id);
  const refresh = async (data: StagePlanView) => {
    options.onResult?.(data);
    client.setQueryData(['stages', id], data);
    await invalidateStagePlanRelatedQueries(client, id);
  };
  const view = useStagePlanView(id);
  const generate = useMutation({ mutationFn: (input: { expectedRevision: number }) => v1Post<StagePlanView>(`${path}/generate`, input), onSuccess: refresh });
  const assign = useMutation({ mutationFn: (input: { expectedRevision: number; poolKey: string; registrationIds: Array<string | null>; sourceVersion: string; reason?: string; acknowledgeStartedCorrection?: boolean; draft?: boolean; overrideCandidates?: boolean }) => v1Put<StagePlanView>(`${path}/assignment`, input), onSuccess: refresh });
  const confirmRanks = useMutation({ mutationFn: (input: { expectedRevision: number; poolKey: string; rankVersion: string; registrationIds: string[]; reason: string }) => v1Put<StagePlanView>(`${path}/ranks`, input), onSuccess: refresh });
  const rename = useMutation({ mutationFn: (input: { expectedRevision: number; poolKey: string; name: string; stageName?: string; overallRankStart?: number | null }) => v1Put<StagePlanView>(`${path}/names`, input), onSuccess: refresh });
  const structure = useMutation({ mutationFn: (input: { expectedRevision: number; plan: StagePlan; teamCount?: number; reason?: string }) => v1Put<StagePlanView>(`${path}/structure`, input), onSuccess: refresh });
  const repair = useMutation({ mutationFn: (input: { expectedRevision: number; fixtureId: string; action: 'remove' | 'restore' | 'replay'; reason: string }) => v1Post<StagePlanView>(`${path}/fixtures/repair`, input), onSuccess: refresh });
  const sixTeam = useMutation({ mutationFn: (input: { expectedRevision: number; poolKey: string; sourceVersion: string; byeRegistrationId: string | null; reason: string }) => v1Put<StagePlanView>(`${path}/six-team`, input), onSuccess: refresh });
  const randomize = useMutation({ mutationFn: (input: { expectedRevision: number }) => v1Post<StagePlanView>(`${path}/randomize`, input), onSuccess: refresh });
  const automation = useMutation({ mutationFn: (input: { expectedRevision: number; enabled: boolean }) => v1Put<StagePlanView>(`${path}/automation`, input), onSuccess: refresh });
  return { view, generate, assign, confirmRanks, rename, randomize, automation, structure, repair, sixTeam };
}

export type AddStagePoolFixtureInput = {
  expectedRevision: number;
  poolKey: string;
  round: string;
  homeRegistrationId?: string | null;
  awayRegistrationId?: string | null;
  excludeFromStandings?: boolean;
  reason?: string;
};

export function useAddStagePoolFixture(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const client = useQueryClient();
  const path = stagesPath(tournamentId);
  return useMutation({
    mutationFn: ({ poolKey, ...body }: AddStagePoolFixtureInput) =>
      v1Post<StagePlanView>(`${path}/pools/${encodeURIComponent(poolKey)}/fixtures`, body),
    onSuccess: async (data) => {
      client.setQueryData(['stages', tournamentId], data);
      await invalidateStagePlanRelatedQueries(client, tournamentId);
    },
  });
}
