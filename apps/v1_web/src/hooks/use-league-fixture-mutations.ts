'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { v1Post } from '@/lib/api-client';
import { leagueViewKeys, v1Keys } from '@/lib/query-keys';
import { useV1ApplyLeagueTemplate, useV1LeagueTemplatePreview } from '@/hooks/use-v1-bracket-canvas';
import { useV1CreateManualLeagueFixtures, useV1UpdateLeagueFixture } from '@/hooks/admin/use-v1-admin-leagues';
import type {
  V1ApplyLeagueTemplatePayload,
  V1ApplyLeagueTemplateResult,
  V1CreateManualLeagueFixturePayload,
  V1CreateManualLeagueFixturesResult,
  V1LeagueFixtureScheduleTemplate,
  V1PreviewLeagueTemplatePayload,
  V1UpdateLeagueFixturePayload,
  V1UpdateLeagueFixtureResult,
} from '@/types/league-match';

export type LeagueTemplateLegs = number;

export interface V1ApplyLeagueTemplateExtendedPayload
  extends Omit<V1ApplyLeagueTemplatePayload, 'legs' | 'schedule'> {
  legs: LeagueTemplateLegs;
  schedule?: V1LeagueFixtureScheduleTemplate;
  fixtureCount?: number;
  registrationIds?: Array<string | null>;
}

export interface V1PreviewLeagueTemplateExtendedPayload
  extends Omit<V1PreviewLeagueTemplatePayload, 'legs'> {
  legs: LeagueTemplateLegs;
  fixtureCount?: number;
}

export interface V1CreateManualLeagueFixtureExtendedPayload
  extends Omit<V1CreateManualLeagueFixturePayload, 'homeTeamId' | 'awayTeamId' | 'startsAt'> {
  homeTeamId: string | null;
  awayTeamId: string | null;
  startsAt?: string | null;
}

export interface V1UpdateLeagueFixtureExtendedPayload
  extends Omit<V1UpdateLeagueFixturePayload, 'homeTeamId' | 'awayTeamId' | 'startsAt'> {
  homeTeamId?: string | null;
  awayTeamId?: string | null;
  startsAt?: string | null;
}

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

/**
 * `useV1ApplyLeagueTemplate` 의 확장 래퍼 — 날짜 미정(`schedule` 생략), 1~300회전, `fixtureCount`,
 * 부분 팀 사전 배정(`registrationIds`) 계약을 지원한다.
 */
export function useV1ApplyLeagueTemplateExtended(leagueId: string) {
  const base = useV1ApplyLeagueTemplate(leagueId);
  return {
    ...base,
    mutate: (
      variables: V1ApplyLeagueTemplateExtendedPayload,
      options?: Parameters<typeof base.mutate>[1],
    ) =>
      options === undefined
        ? base.mutate(variables as unknown as V1ApplyLeagueTemplatePayload)
        : base.mutate(variables as unknown as V1ApplyLeagueTemplatePayload, options),
    mutateAsync: (
      variables: V1ApplyLeagueTemplateExtendedPayload,
      options?: Parameters<typeof base.mutateAsync>[1],
    ): Promise<V1ApplyLeagueTemplateResult> =>
      options === undefined
        ? base.mutateAsync(variables as unknown as V1ApplyLeagueTemplatePayload)
        : base.mutateAsync(variables as unknown as V1ApplyLeagueTemplatePayload, options),
  };
}

/** `useV1LeagueTemplatePreview` 의 확장 래퍼 — 1~300회전 및 `fixtureCount` 를 지원한다. */
export function useV1LeagueTemplatePreviewExtended(
  leagueId: string,
  request: V1PreviewLeagueTemplateExtendedPayload | null,
) {
  return useV1LeagueTemplatePreview(
    leagueId,
    request as unknown as V1PreviewLeagueTemplatePayload | null,
  );
}

/**
 * `useV1CreateManualLeagueFixtures` 의 확장 래퍼 — 팀 미정(`null`) 및 시간 미정(`startsAt` 생략)을 지원한다.
 */
export function useV1CreateManualLeagueFixturesExtended(leagueId: string) {
  const base = useV1CreateManualLeagueFixtures(leagueId);
  return {
    createFromWorkbook: (fixtures: V1CreateManualLeagueFixtureExtendedPayload[], expectedFixtureCount: number) =>
      base.mutateAsync({ fixtures: fixtures as V1CreateManualLeagueFixturePayload[], expectedFixtureCount }),
    ...base,
    mutate: (
      variables: V1CreateManualLeagueFixtureExtendedPayload[],
      options?: Parameters<typeof base.mutate>[1],
    ) =>
      options === undefined
        ? base.mutate(variables as unknown as V1CreateManualLeagueFixturePayload[])
        : base.mutate(variables as unknown as V1CreateManualLeagueFixturePayload[], options),
    mutateAsync: (
      variables: V1CreateManualLeagueFixtureExtendedPayload[],
      options?: Parameters<typeof base.mutateAsync>[1],
    ): Promise<V1CreateManualLeagueFixturesResult> =>
      options === undefined
        ? base.mutateAsync(variables as unknown as V1CreateManualLeagueFixturePayload[])
        : base.mutateAsync(variables as unknown as V1CreateManualLeagueFixturePayload[], options),
  };
}

/**
 * `useV1UpdateLeagueFixture` 의 확장 래퍼 — 수동 경기의 홈·원정 팀을 `null`(팀 미정)로 비울 수 있다.
 */
export function useV1UpdateLeagueFixtureExtended(leagueId: string) {
  const base = useV1UpdateLeagueFixture(leagueId);
  return {
    ...base,
    mutate: (
      variables: { teamMatchId: string; body: V1UpdateLeagueFixtureExtendedPayload },
      options?: Parameters<typeof base.mutate>[1],
    ) =>
      options === undefined
        ? base.mutate(variables as unknown as { teamMatchId: string; body: V1UpdateLeagueFixturePayload })
        : base.mutate(variables as unknown as { teamMatchId: string; body: V1UpdateLeagueFixturePayload }, options),
    mutateAsync: (
      variables: { teamMatchId: string; body: V1UpdateLeagueFixtureExtendedPayload },
      options?: Parameters<typeof base.mutateAsync>[1],
    ): Promise<V1UpdateLeagueFixtureResult> =>
      options === undefined
        ? base.mutateAsync(variables as unknown as { teamMatchId: string; body: V1UpdateLeagueFixturePayload })
        : base.mutateAsync(variables as unknown as { teamMatchId: string; body: V1UpdateLeagueFixturePayload }, options),
  };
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
