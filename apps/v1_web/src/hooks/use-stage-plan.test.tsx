import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { V1DataSourceProvider, liveV1DataSource } from '@/components/providers/v1-data-source';
import { v1Keys } from '@/lib/query-keys';
import type { StagePlanView } from '@/types/stage-plan';
import { useAddStagePoolFixture, useStagePlan } from './use-stage-plan';

function makeStageView(revision = 2): StagePlanView {
  return {
    revision,
    config: { version: 1, stages: [] },
    registrations: [],
    pools: [],
  };
}

function seedRelatedAndUnrelatedQueries(client: QueryClient, tournamentId: string) {
  const invalidatedTargets = [
    v1Keys.adminTournamentBracket(tournamentId),
    v1Keys.adminTournamentSlotStandings(tournamentId),
    v1Keys.adminTournament(tournamentId),
    v1Keys.tournament(tournamentId),
    [...v1Keys.tournamentOperationsBoardAll(tournamentId), 'all'] as const,
    v1Keys.myTournamentFixtures(tournamentId),
  ];
  const unrelatedTargets = [
    v1Keys.adminTournamentRegistrations(tournamentId),
    v1Keys.adminTournamentSponsors(tournamentId),
    v1Keys.adminTournamentAnnouncements(tournamentId),
    v1Keys.adminTournamentBracket('other-tournament'),
  ];

  for (const queryKey of [...invalidatedTargets, ...unrelatedTargets]) {
    client.setQueryData(queryKey, { seeded: true });
  }

  return { invalidatedTargets, unrelatedTargets };
}

function createHarness(tournamentId: string, nextView: StagePlanView) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const seeded = seedRelatedAndUnrelatedQueries(client, tournamentId);
  const v1Post = vi.fn().mockResolvedValue(nextView);
  const v1Put = vi.fn().mockResolvedValue(nextView);
  const v1Get = vi.fn().mockResolvedValue(nextView);
  const source = { ...liveV1DataSource, v1Get, v1Post, v1Put };

  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client },
      createElement(V1DataSourceProvider, { source, children }),
    );

  return { client, wrapper, ...seeded };
}

describe('useStagePlan & useAddStagePoolFixture cache invalidation', () => {
  it('useStagePlan mutations invalidate only bracket/tournament/ops/my-fixtures and keep unrelated keys fresh', async () => {
    const nextView = makeStageView(5);
    const { client, wrapper, invalidatedTargets, unrelatedTargets } = createHarness('t-1', nextView);

    const { result } = renderHook(() => useStagePlan('t-1'), { wrapper });
    await result.current.generate.mutateAsync({ expectedRevision: 1 });

    await waitFor(() => {
      expect(client.getQueryData(['stages', 't-1'])).toEqual(nextView);
    });

    for (const key of invalidatedTargets) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
    for (const key of unrelatedTargets) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });

  it('useAddStagePoolFixture invalidates only bracket/tournament/ops/my-fixtures and keeps unrelated keys fresh', async () => {
    const nextView = makeStageView(6);
    const { client, wrapper, invalidatedTargets, unrelatedTargets } = createHarness('t-1', nextView);

    const { result } = renderHook(() => useAddStagePoolFixture('t-1'), { wrapper });
    await result.current.mutateAsync({
      expectedRevision: 5,
      poolKey: 'group-a',
      round: '동점 결정전',
    });

    await waitFor(() => {
      expect(client.getQueryData(['stages', 't-1'])).toEqual(nextView);
    });

    for (const key of invalidatedTargets) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
    for (const key of unrelatedTargets) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });
});
