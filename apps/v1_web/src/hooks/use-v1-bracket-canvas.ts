'use client';

import { useV1DataSource } from '@/components/providers/v1-data-source';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { resultReviewKeys } from '@/hooks/use-tournament-result-review';
import { V1ApiError, v1Get, v1Patch, v1Post, v1Put } from '@/lib/api-client';
import { clearFixtureRequestKey, getFixtureRequestKey } from '@/lib/fixture-request-key-store';
import { leagueViewKeys, v1Keys } from '@/lib/query-keys';
import { randomUuid } from '@/lib/uuid';
import type {
  V1AddBracketFixtureInput,
  V1AdminBracketFixture,
  V1AdminBracketSlot,
  V1AdminTournamentBracket,
  V1AdminTournamentRegistration,
  V1ApplyBracketTemplatePayload,
  V1ApplyBracketTemplateResult,
  V1CreateFixtureResponse,
  V1AssignSlotResult,
  V1QuickResultResult,
  V1QuickResultScore,
  V1RandomFillResult,
} from '@/types/api';
import type { StagePlanView } from '@/types/stage-plan';
import type {
  V1ApplyLeagueTemplatePayload,
  V1ApplyLeagueTemplateResult,
  V1LeagueTemplatePreview,
  V1PreviewLeagueTemplatePayload,
} from '@/types/league-match';
import type {
  V1FillSlotsFromStandingsInput,
  V1FillSlotsFromStandingsResult,
  V1SlotStandingsPreview,
} from '@/types/bracket-standings-fill';

export type BracketCompetitionScope = 'tournament' | 'league';

export function useV1SetByeSide(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slotId, ...body }: { slotId: string; side: 'HOME' | 'AWAY'; expectedSide: 'HOME' | 'AWAY'; sourceFixtureId?: string; targetFixtureId?: string; expectedOrigin?: string }) =>
      v1Put<{ side: 'HOME' | 'AWAY'; sortOrder: number; affectedTeamMatchIds: string[] }>(
        `/admin/tournament-slots/${encodeURIComponent(slotId)}/${body.targetFixtureId ? 'bye-position' : 'bye-side'}`, body),
    onSuccess: () => invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
  });
}

/** 대진이 바뀌면 어드민 화면과 공개 화면 캐시를 같이 털어야 한다. */
function invalidateCompetitionViews(queryClient: QueryClient, competitionId: string, scope: BracketCompetitionScope) {
  const keys =
    scope === 'league'
      ? leagueViewKeys(competitionId)
      : [v1Keys.adminTournamentBracket(competitionId), v1Keys.tournament(competitionId)];
  return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

/** `POST /admin/tournaments/:id/bracket/template` — 평탄한 kind 별 필드 + `replaceExisting`. */
export function useV1ApplyBracketTemplate(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1ApplyBracketTemplatePayload) =>
      v1Post<V1ApplyBracketTemplateResult>(`/admin/tournaments/${tournamentId}/bracket/template`, payload),
    onSuccess: async () => {
      await Promise.all([
        invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
        queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) }),
      ]);
    },
  });
}

function resolveOptimisticTeamName(
  queryClient: QueryClient,
  competitionId: string,
  bracket: V1AdminTournamentBracket,
  registrationId: string | null,
): string | null {
  if (registrationId === null) return null;
  const fromSlot = bracket.slots.find((slot) => slot.registrationId === registrationId && slot.teamName !== null);
  if (fromSlot?.teamName) return fromSlot.teamName;
  for (const group of bracket.groups) {
    const fromGroupTeam = group.groupTeams.find((row) => row.registrationId === registrationId && row.teamName !== null);
    if (fromGroupTeam?.teamName) return fromGroupTeam.teamName;
  }
  for (const fixture of bracket.fixtures) {
    if (fixture.homeRegistrationId === registrationId && fixture.homeTeamName) return fixture.homeTeamName;
    if (fixture.awayRegistrationId === registrationId && fixture.awayTeamName) return fixture.awayTeamName;
  }
  const registrationQueries = queryClient.getQueriesData<{ items?: Array<Pick<V1AdminTournamentRegistration, 'id' | 'teamName'>> }>({
    queryKey: [...v1Keys.all, 'admin', 'tournaments', competitionId, 'registrations'],
  });
  for (const [, data] of registrationQueries) {
    const matched = data?.items?.find((item) => item.id === registrationId);
    if (matched?.teamName) return matched.teamName;
  }
  return null;
}

type AssignSlotVariables = {
  slotId: string;
  registrationId: string | null;
  swapSlotId?: string;
  expectedRegistrationId?: string | null;
};

type AssignSlotContext = {
  bracketKey: ReturnType<typeof v1Keys.adminTournamentBracket>;
  previousBracket: V1AdminTournamentBracket | undefined;
};

/** `PUT /admin/tournament-slots/:slotId/assignment` — registrationId null 이면 자리를 비운다. */
export function useV1AssignTournamentSlot(competitionId: string, scope: BracketCompetitionScope) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation<V1AssignSlotResult, unknown, AssignSlotVariables, AssignSlotContext | undefined>({
    mutationFn: ({ slotId, ...body }) =>
      v1Put<V1AssignSlotResult>(`/admin/tournament-slots/${encodeURIComponent(slotId)}/assignment`, body),
    onMutate: async ({ slotId, registrationId, swapSlotId }) => {
      if (scope !== 'tournament') return undefined;
      const bracketKey = v1Keys.adminTournamentBracket(competitionId);
      await queryClient.cancelQueries({ queryKey: bracketKey });
      const previousBracket = queryClient.getQueryData<V1AdminTournamentBracket>(bracketKey);
      if (previousBracket === undefined) return { bracketKey, previousBracket: undefined };

      const targetSlot = previousBracket.slots.find((slot) => slot.id === slotId);
      if (targetSlot === undefined) return { bracketKey, previousBracket };

      const targetPreviousRegId = targetSlot.registrationId;
      const targetPreviousTeamName = targetSlot.teamName;
      const nextTargetTeamName = resolveOptimisticTeamName(queryClient, competitionId, previousBracket, registrationId);

      const updatedSlotsById = new Map<string, V1AdminBracketSlot>();
      const nextSlots = previousBracket.slots.map((slot) => {
        if (slot.id === slotId) {
          const updated: V1AdminBracketSlot = { ...slot, registrationId, teamName: nextTargetTeamName };
          updatedSlotsById.set(slot.id, updated);
          return updated;
        }
        if (swapSlotId !== undefined && slot.id === swapSlotId) {
          const updated: V1AdminBracketSlot = {
            ...slot,
            registrationId: targetPreviousRegId,
            teamName: targetPreviousTeamName,
          };
          updatedSlotsById.set(slot.id, updated);
          return updated;
        }
        return slot;
      });

      const nextFixtures = previousBracket.fixtures.map((fixture) => {
        const homeChanged = fixture.homeSlotId !== null ? updatedSlotsById.get(fixture.homeSlotId) : undefined;
        const awayChanged = fixture.awaySlotId !== null ? updatedSlotsById.get(fixture.awaySlotId) : undefined;
        const applyHome = homeChanged !== undefined && homeChanged.kind !== 'GROUP_RANK';
        const applyAway = awayChanged !== undefined && awayChanged.kind !== 'GROUP_RANK';
        if (!applyHome && !applyAway) return fixture;
        return {
          ...fixture,
          ...(applyHome
            ? {
                homeRegistrationId: homeChanged.registrationId,
                homeTeamName:
                  homeChanged.registrationId === null
                    ? '홈 팀 미정'
                    : (homeChanged.teamName ?? homeChanged.label),
              }
            : {}),
          ...(applyAway
            ? {
                awayRegistrationId: awayChanged.registrationId,
                awayTeamName:
                  awayChanged.registrationId === null
                    ? '어웨이 팀 미정'
                    : (awayChanged.teamName ?? awayChanged.label),
              }
            : {}),
        };
      });

      queryClient.setQueryData<V1AdminTournamentBracket>(bracketKey, {
        ...previousBracket,
        slots: nextSlots,
        fixtures: nextFixtures,
      });
      return { bracketKey, previousBracket };
    },
    onError: (_error, _variables, context) => {
      if (context?.previousBracket !== undefined) {
        queryClient.setQueryData(context.bracketKey, context.previousBracket);
      }
    },
    onSuccess: () => invalidateCompetitionViews(queryClient, competitionId, scope),
  });
}

/** `POST /admin/tournaments/:id/slots/random-fill` — 리그도 같은 경로(id = 리그 id). */
export function useV1RandomFillSlots(competitionId: string, scope: BracketCompetitionScope) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<V1RandomFillResult>(`/admin/tournaments/${competitionId}/slots/random-fill`),
    onSuccess: () => invalidateCompetitionViews(queryClient, competitionId, scope),
  });
}

/** `POST /admin/tournaments/:id/fixtures/assign-labels` — 임시 이름만 적힌 빈 칸에 팀을 한 번에 넣는다. */
export function useV1AssignTeamsByName(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assignments: Array<{ label: string; registrationId: string }>) =>
      v1Post<{ fixtureCount: number; sideCount: number }>(`/admin/tournaments/${tournamentId}/fixtures/assign-labels`, { assignments }),
    onSuccess: () => invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
  });
}

/**
 * `POST /admin/games/:gameId/quick-result` — 점수만 넣어 바로 확정한다.
 * 서버가 `Idempotency-Key` 와 본문 `clientCommandId` 의 일치를 검사하므로 한 번 호출에 한 id 를 둘 다에 쓴다.
 */
export function useV1QuickResult(competitionId: string, scope: BracketCompetitionScope) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ gameId, expectedVersion, score }: { gameId: string; expectedVersion: number; score: V1QuickResultScore }) => {
      const clientCommandId = randomUuid();
      return v1Post<V1QuickResultResult>(
        `/admin/games/${encodeURIComponent(gameId)}/quick-result`,
        { clientCommandId, expectedVersion, score },
        { headers: { 'Idempotency-Key': clientCommandId } },
      );
    },
    onSuccess: async (_result, { gameId }) => {
      await Promise.all([
        invalidateCompetitionViews(queryClient, competitionId, scope),
        queryClient.invalidateQueries({ queryKey: resultReviewKeys.game(gameId) }),
        queryClient.invalidateQueries({ queryKey: resultReviewKeys.revisions(gameId) }),
      ]);
    },
  });
}

/** `PATCH /admin/fixtures/:id/bracket-sources` — 둘 다 null 이면 연결을 모두 해제한다. */
export function useV1SetBracketSources(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      fixtureId,
      homeSourceFixtureId,
      awaySourceFixtureId,
      homeSourceOutcome,
      awaySourceOutcome,
    }: {
      fixtureId: string;
      homeSourceFixtureId: string | null;
      awaySourceFixtureId: string | null;
      homeSourceOutcome?: 'WINNER' | 'LOSER';
      awaySourceOutcome?: 'WINNER' | 'LOSER';
    }) =>
      v1Patch(`/admin/fixtures/${encodeURIComponent(fixtureId)}/bracket-sources`, {
        homeSourceFixtureId,
        awaySourceFixtureId,
        ...(homeSourceOutcome !== undefined ? { homeSourceOutcome } : {}),
        ...(awaySourceOutcome !== undefined ? { awaySourceOutcome } : {}),
      }),
    onSuccess: () => invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
  });
}

export const useV1UpdateBracketSources = useV1SetBracketSources;

/** `POST /admin/fixtures/:fixtureId/swap-sides` — 시작 전 경기의 홈·원정 자리를 서로 바꾼다. */
export function useV1SwapTournamentFixtureSides(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fixtureId: string) =>
      v1Post<V1AdminBracketFixture>(`/admin/fixtures/${encodeURIComponent(fixtureId)}/swap-sides`),
    onSuccess: async () => {
      await Promise.all([
        invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
        queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) }),
      ]);
    },
  });
}

export type AssignStageTeamsInput = {
  expectedRevision: number;
  poolKey: string;
  registrationIds: Array<string | null>;
  sourceVersion: string;
  reason?: string;
  acknowledgeStartedCorrection?: boolean;
  draft?: boolean;
  overrideCandidates?: boolean;
};

/** `PUT /admin/tournaments/:id/stages/assignment` — 캔버스에서 첫 단계·직접 배정 자리를 바로 저장한다. */
export function useV1AssignStageTeams(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AssignStageTeamsInput) =>
      v1Put<StagePlanView>(`/admin/tournaments/${encodeURIComponent(tournamentId)}/stages/assignment`, input),
    onSuccess: async (data) => {
      queryClient.setQueryData(['stages', tournamentId], data);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['stages', tournamentId] }),
        invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
        queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) }),
      ]);
    },
  });
}

/**
 * `POST /admin/tournaments/:id/fixtures` — 번호는 서버가 대회 안의 최대 번호 다음으로 정한다.
 * 요청 키(`clientCommandId`)는 내용(조·라운드)별로 같은 내용의 재시도에 유지한다: 성공하거나 서버가 4xx 로 거절하면 버리고,
 * 처리 여부를 모르는 실패(연결 끊김·5xx)면 남긴다. 화면이 도중에 사라져도 판정이 끝나도록 mutationFn 안에서 한다.
 */
export function useV1AddBracketFixture(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: V1AddBracketFixtureInput) => {
      const content = `${input.groupId}|${input.round}`;
      const clientCommandId = getFixtureRequestKey(tournamentId, content);
      try {
        const created = await v1Post<V1CreateFixtureResponse>(`/admin/tournaments/${tournamentId}/fixtures`, { ...input, clientCommandId });
        clearFixtureRequestKey(tournamentId, content, clientCommandId);
        return created;
      } catch (error) {
        if (error instanceof V1ApiError && error.statusCode >= 400 && error.statusCode < 500) clearFixtureRequestKey(tournamentId, content, clientCommandId);
        throw error;
      }
    },
    onSuccess: () => invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
  });
}

/** 정규 리그 템플릿으로 빈 경기·자리를 한 번에 만든다. */
export function useV1ApplyLeagueTemplate(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1ApplyLeagueTemplatePayload) =>
      v1Post<V1ApplyLeagueTemplateResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/fixtures/template`, body),
    onSuccess: () => invalidateCompetitionViews(queryClient, leagueId, 'league'),
  });
}

const TEMPLATE_PREVIEW_DEBOUNCE_MS = 350;

/**
 * Timetable the server would create for these inputs (`POST .../fixtures/template/preview`). `request = null`
 * (inputs not valid yet) disables it; typing settles for a moment before the request goes out.
 */
export function useV1LeagueTemplatePreview(leagueId: string, request: V1PreviewLeagueTemplatePayload | null) {
  const requestKey = request === null ? null : JSON.stringify(request);
  const [settledKey, setSettledKey] = useState(requestKey);
  useEffect(() => {
    const timer = setTimeout(() => setSettledKey(requestKey), TEMPLATE_PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [requestKey]);
  const settled = settledKey === null ? null : (JSON.parse(settledKey) as V1PreviewLeagueTemplatePayload);
  const query = useQuery({
    queryKey: v1Keys.adminLeagueTemplatePreview(leagueId, settled),
    queryFn: () =>
      v1Post<V1LeagueTemplatePreview>(`/admin/league-matches/${encodeURIComponent(leagueId)}/fixtures/template/preview`, settled),
    enabled: settled !== null,
    staleTime: 0,
  });
  // While the inputs are still settling the data belongs to the previous inputs.
  return { ...query, isSettling: settledKey !== requestKey };
}

/** `GET /admin/tournaments/:id/slots/standings-preview` — read fresh each time the dialog opens. */
export function useV1SlotStandingsPreview(tournamentId: string, enabled: boolean) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentSlotStandings(tournamentId),
    queryFn: () => v1Get<V1SlotStandingsPreview>(`/admin/tournaments/${tournamentId}/slots/standings-preview`),
    enabled,
    staleTime: 0,
  });
}

/** `POST /admin/tournaments/:id/slots/fill-from-standings` — tied slots send the chosen team via overrides. */
export function useV1FillSlotsFromStandings(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: V1FillSlotsFromStandingsInput) =>
      v1Post<V1FillSlotsFromStandingsResult>(`/admin/tournaments/${tournamentId}/slots/fill-from-standings`, input),
    // The preview key is a child of the bracket key, so this refetches both.
    onSuccess: () => invalidateCompetitionViews(queryClient, tournamentId, 'tournament'),
  });
}
