'use client';

import { useQuery } from '@tanstack/react-query';
import type { CompetitionKind } from '@/components/v1-ui/competition-kind-segment';
import { v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { V1CompetitionMatchDay } from '@/types/api';
import { useServerSeed } from './use-server-seed';

/** 오늘 경기, 없으면 가장 가까운 날의 경기. 탭(종류)만 따르고 목록 필터에는 반응하지 않는다. */
export function useCompetitionMatchDay(kind: CompetitionKind, seed?: V1CompetitionMatchDay, seedFetchedAt?: number) {
  const queryKey = v1Keys.competitionMatchDay(kind);
  return useQuery({
    queryKey,
    queryFn: () => v1Get<V1CompetitionMatchDay>('/tournaments/match-day', { kind }),
    ...useServerSeed(queryKey, seed, seedFetchedAt),
    placeholderData: seed,
    // 진행 중 표시와 점수를 목록과 같은 주기로 새로 받는다.
    refetchInterval: 30_000,
  });
}

/** 필터 달력에서 점을 찍을 날(그 달에 경기가 있는 날). */
export function useCompetitionMatchDates(kind: CompetitionKind, month: string) {
  return useQuery({
    queryKey: v1Keys.competitionMatchDates(kind, month),
    queryFn: () => v1Get<{ dates: string[] }>('/tournaments/match-dates', { kind, month }),
  });
}
