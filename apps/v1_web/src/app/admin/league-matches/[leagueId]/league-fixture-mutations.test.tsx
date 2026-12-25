import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publicGameRecordsKeys } from '@/components/public-game-records/public-game-records-keys';
import { useSwapLeaguePair, useV1ResetLeagueFixtures, useV1SwapLeagueFixtureSides } from '@/hooks/use-league-fixture-mutations';
import { v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';

vi.mock('@/lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return { ...actual, v1Post: vi.fn() };
});
const v1PostMock = vi.mocked(v1Post);

function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('use-league-fixture-mutations', () => {
  beforeEach(() => {
    v1PostMock.mockReset();
  });

  it('팀 조합 교환 뒤 두 경기의 캐시를 모두 갱신한다', async () => {
    v1PostMock.mockResolvedValueOnce({ teamMatchIds: ['a', 'b'] });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useSwapLeaguePair('league'), { wrapper: createWrapper(client) });
    await act(async () => { await result.current.mutateAsync(['a', 'b']); });
    expect(v1PostMock).toHaveBeenCalledWith('/admin/league-matches/league/fixtures/a/swap-pair/b');
    for (const id of ['a', 'b']) expect(invalidate).toHaveBeenCalledWith({ queryKey: v1Keys.teamMatch(id) });
  });

  it('useV1SwapLeagueFixtureSides 는 swap-sides 엔드포인트를 호출하고 리그·브래킷 쿼리를 무효화한다', async () => {
    v1PostMock.mockResolvedValueOnce({
      teamMatchId: 'fx/1',
      homeTeamId: 't2',
      awayTeamId: 't1',
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useV1SwapLeagueFixtureSides('league/1'), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync({ teamMatchId: 'fx/1' });
    });

    expect(v1PostMock).toHaveBeenCalledWith(
      '/admin/league-matches/league%2F1/fixtures/fx%2F1/swap-sides',
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.adminLeagueMatch('league/1') });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.adminTournamentBracket('league/1') });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.teamMatch('fx/1') });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: publicGameRecordsKeys.leagueFixtureRecords('league/1'),
    });
  });

  it('useV1ResetLeagueFixtures 는 reset 엔드포인트를 호출하고 리그·브래킷 쿼리를 무효화한다', async () => {
    v1PostMock.mockResolvedValueOnce({ leagueId: 'league-1', deletedFixtures: 6, deletedSlots: 4 });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useV1ResetLeagueFixtures('league-1'), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(v1PostMock).toHaveBeenCalledWith('/admin/league-matches/league-1/fixtures/reset');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.adminLeagueMatch('league-1') });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.adminLeagueMatchList() });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: v1Keys.adminTournamentBracket('league-1') });
  });
});
