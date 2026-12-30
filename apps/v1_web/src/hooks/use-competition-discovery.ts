'use client';

import { useQuery } from '@tanstack/react-query';
import { v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import { listStandIn } from './use-list-region-hold';
import { useServerSeed } from './use-server-seed';
import type { CompetitionDiscoveryFilters, CompetitionDiscoveryPage } from '@/lib/competition-discovery';
import type { TournamentListSeed } from '@/lib/public-list-seed';

/** 상위 필터 key가 바뀌면 재마운트하므로 이전 조건은 버리고 같은 조건의 페이지 이동만 유지한다. */
export function useCompetitionDiscovery(
  params: CompetitionDiscoveryFilters & { page?: number; cursor?: string; limit: number; preferRegionId?: string; completedPreview?: 'true' },
  seed?: TournamentListSeed['page'],
  /** API response time of `seed`. Set it only when `seed` answers exactly this request — see `useServerSeed`. */
  seedFetchedAt?: number,
  defaultOrder?: boolean,
) {
  const queryKey = v1Keys.tournaments({ ...params, withTotal: 'true' });
  const serverSeed = useServerSeed<CompetitionDiscoveryPage>(queryKey, seed, seedFetchedAt);
  return useQuery({
    queryKey,
    queryFn: () => v1Get<CompetitionDiscoveryPage>('/tournaments', { ...params, withTotal: 'true' }),
    ...serverSeed,
    placeholderData: (previous, previousQuery) => listStandIn(previous, previousQuery?.queryKey, params, seed, { defaultOrder }),
    // 시각 기반 마감·정원 정보를 다시 확인한다. 창 복귀 재요청은 전역에서 꺼 두어 이 주기만 새로 받는다.
    refetchInterval: 30_000,
  });
}
