'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { V1ChatRoom, V1ChatRoomList } from '@/types/api';
import type { V1ChatRoomsFilters } from './use-v1-api';
import { useV1WindowFocusRefetch } from './use-v1-window-focus-refetch';

export const CHAT_ENDED_PAGE_SIZE = 50;

/**
 * The "ended matches" group's rooms, read only while `enabled` (the group is expanded), one page per `fetchNextPage`.
 * The pages are one cached list, so a refetch walks the cursors again from a fresh first page: a room that left the
 * group or crossed into it never leaves a page boundary behind. The list caches' live updates (a new message takes a
 * room out of the group, pin and mute show at once) reach every page.
 */
export function useV1ChatEndedRooms(roomType: V1ChatRoom['roomType'] | undefined, enabled: boolean) {
  const filters: V1ChatRoomsFilters = { ...(roomType ? { roomType } : {}), section: 'ended', limit: CHAT_ENDED_PAGE_SIZE };
  const query = useInfiniteQuery({
    queryKey: [...v1Keys.chatRooms(), 'list', filters] as const,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => v1Get<V1ChatRoomList>('/chat/rooms', { ...filters, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => (last.pageInfo?.hasNext ? last.pageInfo.nextCursor : undefined),
    enabled,
    refetchOnWindowFocus: 'always',
    staleTime: 0,
  });
  useV1WindowFocusRefetch(query, enabled, 'always');
  // A cursor room that has since changed section continues from where it now sits, so a page can repeat a room.
  const rooms = [...new Map((query.data?.pages ?? []).flatMap((page) => page.items).map((room) => [room.roomId, room] as const)).values()];
  return {
    rooms,
    isPending: query.isPending,
    // A failed background refresh keeps the rooms already shown; only a read that never succeeded is an error.
    isError: query.isError && !query.data,
    error: query.error,
    hasMore: query.hasNextPage,
    isLoadingMore: query.isFetchingNextPage,
    loadMoreFailed: query.isFetchNextPageError,
    loadMore: () => { void query.fetchNextPage(); },
    retry: () => { void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch()); },
  };
}
