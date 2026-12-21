'use client';

import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { V1ChatRoom, V1ChatRoomList } from '@/types/api';
import type { V1ChatRoomsFilters } from './use-v1-api';

export const CHAT_ENDED_PAGE_SIZE = 50;

/**
 * The "ended matches" group's rooms, read only while `enabled` (the group is expanded). Each page is its own cached
 * list read, so the list caches' live updates (a new message takes a room out of the group, pin and mute show at
 * once) reach every page; `loadMore` adds the next page by the cursor the last one returned.
 */
export function useV1ChatEndedRooms(roomType: V1ChatRoom['roomType'] | undefined, enabled: boolean) {
  // Cursors belong to one room type: another type, and coming back to this one, starts again from the first page.
  const [paging, setPaging] = useState<{ roomType: typeof roomType; cursors: string[] }>({ roomType, cursors: [] });
  if (paging.roomType !== roomType) setPaging({ roomType, cursors: [] });
  // The pass that notices the change is rendered again at once; it must not read pages with the old type's cursors.
  const cursors = paging.roomType === roomType ? paging.cursors : [];
  const filtersFor = (cursor?: string): V1ChatRoomsFilters => ({
    ...(roomType ? { roomType } : {}),
    section: 'ended',
    limit: CHAT_ENDED_PAGE_SIZE,
    ...(cursor ? { cursor } : {}),
  });
  const pages = useQueries({
    queries: [undefined, ...cursors].map((cursor) => ({
      queryKey: [...v1Keys.chatRooms(), 'list', filtersFor(cursor)] as const,
      queryFn: () => v1Get<V1ChatRoomList>('/chat/rooms', filtersFor(cursor)),
      enabled,
      refetchOnWindowFocus: 'always' as const,
      staleTime: 0,
    })),
  });
  const first = pages[0];
  const last = pages[pages.length - 1];
  const nextCursor = last.data?.pageInfo?.hasNext ? last.data.pageInfo.nextCursor : null;
  const rooms = pages.flatMap((page) => page.data?.items ?? []);
  return {
    rooms,
    isPending: first.isPending,
    isError: first.isError,
    error: first.error,
    hasMore: Boolean(nextCursor),
    isLoadingMore: pages.length > 1 && last.isFetching,
    loadMoreFailed: pages.length > 1 && last.isError,
    loadMore: () => {
      if (nextCursor) setPaging({ roomType, cursors: [...cursors, nextCursor] });
    },
    refetch: () => { pages.forEach((page) => { if (page.isError) void page.refetch(); }); },
  };
}
