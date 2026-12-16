import { useEffect } from 'react';
import { usePublicTournamentSchedule } from '@/components/public-game-records/use-public-game-records';
import type { PublicTournamentScheduleSeed } from '@/components/public-game-records/types';

export function useBracketSchedule(tournamentId: string, seed?: PublicTournamentScheduleSeed) {
  const query = usePublicTournamentSchedule(tournamentId, {}, { seed });
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  // A live game can be on any cursor page; load them sequentially before claiming all live games are shown.
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage();
  }, [hasNextPage, isFetching, isError, fetchNextPage]);

  return query;
}
