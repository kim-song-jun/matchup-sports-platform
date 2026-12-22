import type { InfiniteData } from '@tanstack/react-query';
import type { V1ChatRoom, V1ChatRoomList } from '@/types/api';

/** A cached room list: one page (home), or the pages of a list on the chat screen. */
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

/** Whether the server's list order puts `a` before `b`: newest last message first (rooms without one last), then newest created, then the higher room id. */
function listsBefore(a: V1ChatRoom, b: V1ChatRoom): boolean {
  const lastAt = (row: V1ChatRoom) => (row.lastMessageAt ? Date.parse(row.lastMessageAt) : null);
  const [aLast, bLast] = [lastAt(a), lastAt(b)];
  if (aLast !== bLast) return aLast !== null && (bLast === null || aLast > bLast);
  const [aCreated, bCreated] = [Date.parse(a.createdAt), Date.parse(b.createdAt)];
  if (aCreated !== bCreated) return aCreated > bCreated;
  return a.roomId > b.roomId;
}

/** Where the server's list order puts `room` among a page's rows. */
export function recencyIndex(rows: readonly V1ChatRoom[], room: V1ChatRoom): number {
  const index = rows.findIndex((row) => listsBefore(room, row));
  return index === -1 ? rows.length : index;
}

/** The same list with each page's rows replaced by `update(rows)`. */
export function mapListedRooms(data: ChatRoomListData, update: (rows: V1ChatRoom[]) => V1ChatRoom[]): ChatRoomListData {
  if (isRoomListPages(data)) return { ...data, pages: data.pages.map((page) => ({ ...page, items: update(page.items) })) };
  return { ...data, items: update(data.items) };
}

/** The same list with `update` applied to its first page: the newest rooms, every pin and `endedCount` are there. */
export function mapFirstListPage(data: ChatRoomListData, update: (page: V1ChatRoomList) => V1ChatRoomList): ChatRoomListData {
  if (isRoomListPages(data)) return { ...data, pages: data.pages.map((page, index) => (index === 0 ? update(page) : page)) };
  return update(data);
}

/** The list with `room` as its first row and nowhere else. */
export function putRoomFirst(data: ChatRoomListData, room: V1ChatRoom): ChatRoomListData {
  const without = mapListedRooms(data, (rows) => rows.filter((row) => row.roomId !== room.roomId));
  return mapFirstListPage(without, (page) => ({ ...page, items: [room, ...page.items] }));
}

/** Whether the next page would be read from this room: once it moves, that read starts from its new place. */
export function isNextPageCursor(data: unknown, roomId: string): boolean {
  return isRoomListPages(data) && data.pages.at(-1)?.pageInfo?.nextCursor === roomId;
}
