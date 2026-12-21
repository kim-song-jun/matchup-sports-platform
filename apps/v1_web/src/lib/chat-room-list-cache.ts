import type { InfiniteData } from '@tanstack/react-query';
import type { V1ChatRoom, V1ChatRoomList } from '@/types/api';

/** A cached room list: one page, or the pages of the "ended matches" group, which are read on demand. */
export type ChatRoomListData = V1ChatRoomList | InfiniteData<V1ChatRoomList, string | null>;

export function isRoomListPages(data: unknown): data is InfiniteData<V1ChatRoomList, string | null> {
  return typeof data === 'object' && data !== null && 'pages' in data && Array.isArray(data.pages);
}

function isRoomListPage(data: unknown): data is V1ChatRoomList {
  return typeof data === 'object' && data !== null && 'items' in data && Array.isArray(data.items);
}

/** Every room row a cached list holds, whatever its shape; anything else is no list. */
export function listedRooms(data: unknown): V1ChatRoom[] {
  if (isRoomListPages(data)) return data.pages.flatMap((page) => page.items);
  return isRoomListPage(data) ? data.items : [];
}

/** The same list with each page's rows replaced by `update(rows)`. */
export function mapListedRooms(data: ChatRoomListData, update: (rows: V1ChatRoom[]) => V1ChatRoom[]): ChatRoomListData {
  if (isRoomListPages(data)) return { ...data, pages: data.pages.map((page) => ({ ...page, items: update(page.items) })) };
  return { ...data, items: update(data.items) };
}
