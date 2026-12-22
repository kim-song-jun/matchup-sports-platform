'use client';

import { useEffect, useRef, useState } from 'react';
import { hashKey, useInfiniteQuery } from '@tanstack/react-query';
import { v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { V1ChatRoomList } from '@/types/api';
import type { V1ChatRoomsFilters } from './use-v1-api';
import { useV1WindowFocusRefetch } from './use-v1-window-focus-refetch';

/** The most rooms the server puts on one page. */
export const CHAT_ROOMS_PAGE_SIZE = 50;

/**
 * The rooms of one list on the chat screen, a page at a time. The pages are one cached list, so a refetch walks the
 * cursors again from a fresh first page: a room that moved never leaves a hole at a page boundary. The list caches' live
 * updates (a new message, pin, mute, leaving) reach every page.
 */
export function useV1ChatRoomPages(
  { enabled, staleTime }: { enabled: boolean; staleTime?: number },
  filters: Omit<V1ChatRoomsFilters, 'cursor' | 'limit'>,
) {
  const params = { ...filters, limit: CHAT_ROOMS_PAGE_SIZE };
  // `paged` keeps this shape apart from a one-page read (`useV1ChatRooms`) with the same filters.
  const queryKey = [...v1Keys.chatRooms(), 'list', { ...params, paged: true }] as const;
  const list = hashKey(queryKey);
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => v1Get<V1ChatRoomList>('/chat/rooms', { ...params, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => (last.pageInfo?.hasNext ? last.pageInfo.nextCursor : undefined),
    enabled,
    refetchOnWindowFocus: 'always',
    ...(staleTime === undefined ? {} : { staleTime }),
  });
  useV1WindowFocusRefetch(query, enabled, 'always');

  // The query stays in error while a later refetch runs, and only the error itself still tells that a next page failed.
  const nextPageError = useRef<Error | null>(null);
  if (query.isFetchNextPageError) nextPageError.current = query.error;
  const nextPageFailed = query.isError && query.error === nextPageError.current;

  // A live update cancels a page on its way and a refetch must not be cut short, so the request waits here for its turn.
  // It ends when its page is in, when there is none left, or on an error newer than the request.
  const [wanted, setWanted] = useState<{ list: string; pages: number; error: Error | null } | null>(null);
  const { error, fetchNextPage, isFetching } = query;
  const loaded = query.data?.pages.length ?? 0;
  const asked = wanted?.list === list ? wanted : null;
  const settled = asked !== null && (loaded >= asked.pages || !query.hasNextPage || (error !== null && error !== asked.error));
  if (settled) setWanted(null);
  const waiting = enabled && asked !== null && !settled;
  useEffect(() => {
    if (waiting && !isFetching) void fetchNextPage({ cancelRefetch: false });
  }, [waiting, isFetching, fetchNextPage]);

  return {
    // A cursor room that has moved up since continues from where it now sits, so a page can repeat a room.
    rooms: query.data && [...new Map(query.data.pages.flatMap((page) => page.items).map((room) => [room.roomId, room] as const)).values()],
    endedCount: query.data?.pages[0]?.endedCount,
    isPending: query.isPending,
    /** The list itself could not be read; a failed next page is `loadMoreFailed`. */
    isError: query.isError && !nextPageFailed,
    error,
    refetch: () => { void query.refetch(); },
    hasMore: query.hasNextPage,
    isLoadingMore: waiting || query.isFetchingNextPage,
    loadMoreFailed: nextPageFailed && !waiting,
    loadMore: () => setWanted({ list, pages: loaded + 1, error }),
  };
}
