import { describe, expect, it } from 'vitest';
import type { V1ChatRoom, V1ChatRoomList } from '@/types/api';
import { isNextPageCursor, listedRooms, mapFirstListPage, putRoomFirst, recencyIndex } from './chat-room-list-cache';

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`;

/** `sentAt` is both the room's `lastMessageAt` and, unless `preview` says otherwise, its last visible message's time. */
const room = (roomId: string, sentAt: string | null, createdAt = day(1), preview: string | null | undefined = sentAt): V1ChatRoom => ({
  roomId, roomType: 'match', title: roomId, status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: `m-${roomId}`, title: roomId, route: null },
  linkedTargetCancelled: false, lastMessageAt: sentAt, createdAt, unreadCount: 0, pinned: false, muted: false, canLeave: true,
  lastMessage: preview ? { messageId: `msg-${roomId}`, contentPreview: '', sentAt: preview } : null,
});

describe('recencyIndex', () => {
  const rows = [room('new', day(21)), room('mid', day(15)), room('old', day(1)), room('none', null)];

  it('puts a room among rooms with a message by time, newest first', () => {
    expect(recencyIndex(rows, room('a', day(22)))).toBe(0);
    expect(recencyIndex(rows, room('a', day(10)))).toBe(2);
    expect(recencyIndex(rows, room('a', '2026-11-01T00:00:00.000Z'))).toBe(3);
  });

  it('puts a room without a message after every room with one', () => {
    expect(recencyIndex(rows.slice(0, 3), room('a', null))).toBe(3);
    expect(recencyIndex(rows, room('a', null, day(30)))).toBe(3);
  });

  it('puts a room first on an empty page', () => {
    expect(recencyIndex([], room('a', day(10)))).toBe(0);
  });

  describe('the room\'s own last message time, which the viewer\'s preview can lag or lack', () => {
    const page = [room('new', day(21)), room('mid', day(15)), room('old', day(1))];

    it('orders by lastMessageAt, not by the preview\'s time', () => {
      // The newest message is hidden from the viewer: the preview shows the 2nd, the room still sorts by the 22nd.
      expect(recencyIndex(page, room('a', day(22), day(1), day(2)))).toBe(0);
      // And a room whose preview is newer than its lastMessageAt does not jump ahead of it.
      expect(recencyIndex(page, room('a', day(2), day(1), day(22)))).toBe(2);
    });

    it('treats a room with no visible preview as a talked room when lastMessageAt is set', () => {
      expect(recencyIndex(page, room('a', day(16), day(1), null))).toBe(1);
    });

    it('breaks a tie on lastMessageAt although the previews differ', () => {
      const tied = [room('x', day(15), day(4), day(3)), room('y', day(15), day(2), day(14))];
      expect(recencyIndex(tied, room('a', day(15), day(3), null))).toBe(1);
    });
  });

  describe('rooms whose last message shares its time, as the server breaks the tie: newest created first', () => {
    const tied = [room('x', day(15), day(4)), room('y', day(15), day(2))];

    it('puts the room before, between or after them by its creation time', () => {
      expect(recencyIndex(tied, room('a', day(15), day(5)))).toBe(0);
      expect(recencyIndex(tied, room('a', day(15), day(3)))).toBe(1);
      expect(recencyIndex(tied, room('a', day(15), day(1)))).toBe(2);
    });

    it('still ranks a later message above a tie and an earlier one below it', () => {
      expect(recencyIndex(tied, room('a', day(16), day(1)))).toBe(0);
      expect(recencyIndex(tied, room('a', day(14), day(9)))).toBe(2);
    });
  });

  describe('rooms without a message, as the server orders them: newest created first', () => {
    const quiet = [room('talked', day(15)), room('q-new', null, day(5)), room('q-old', null, day(2))];

    it('puts the room before, between or after them by its creation time', () => {
      expect(recencyIndex(quiet, room('a', null, day(6)))).toBe(1);
      expect(recencyIndex(quiet, room('a', null, day(3)))).toBe(2);
      expect(recencyIndex(quiet, room('a', null, day(1)))).toBe(3);
    });
  });

  describe('rooms that also share their creation time, as the server orders them: higher id first', () => {
    const sameInstant = [room('z', day(15)), room('m', day(15)), room('c', day(15))];

    it('puts the room before, between or after them by its id', () => {
      expect(recencyIndex(sameInstant, room('zz', day(15)))).toBe(0);
      expect(recencyIndex(sameInstant, room('p', day(15)))).toBe(1);
      expect(recencyIndex(sameInstant, room('d', day(15)))).toBe(2);
      expect(recencyIndex(sameInstant, room('a', day(15)))).toBe(3);
    });

    it('orders rooms without a message the same way', () => {
      const quiet = [room('z', null), room('c', null)];
      expect(recencyIndex(quiet, room('m', null))).toBe(1);
    });
  });
});

describe('a list read page by page', () => {
  const page = (ids: string[], nextCursor: string | null, endedCount?: number): V1ChatRoomList => ({
    items: ids.map((id) => room(id, day(10))), nextCursor: null, pageInfo: { nextCursor, hasNext: nextCursor !== null }, endedCount,
  });
  const pages = { pages: [page(['a', 'b'], 'b', 4), page(['c', 'd'], 'd', 4)], pageParams: [null, 'b'] };
  const ids = (data: unknown) => (data as typeof pages).pages.map((item) => item.items.map((row) => row.roomId));

  it('puts a room of a later page first and leaves it nowhere else', () => {
    const next = putRoomFirst(pages, room('d', day(22)));

    expect(ids(next)).toEqual([['d', 'a', 'b'], ['c']]);
    expect(listedRooms(next)[0].lastMessageAt).toBe(day(22));
    expect(ids(pages)).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('puts a room first on a list that is one page', () => {
    expect(listedRooms(putRoomFirst(page(['a', 'b'], null), room('b', day(22)))).map((row) => row.roomId)).toEqual(['b', 'a']);
  });

  it('changes the first page only', () => {
    const next = mapFirstListPage(pages, (first) => ({ ...first, endedCount: 3 })) as typeof pages;

    expect(next.pages.map((item) => item.endedCount)).toEqual([3, 4]);
    expect(next.pageParams).toEqual([null, 'b']);
  });

  it('knows the room the next page is read from: the last page\'s cursor, not an earlier one', () => {
    expect(['b', 'd'].map((id) => isNextPageCursor(pages, id))).toEqual([false, true]);
    expect(isNextPageCursor({ pages: [page(['a'], null)], pageParams: [null] }, 'a')).toBe(false);
    expect(isNextPageCursor(page(['a', 'b'], 'b'), 'b')).toBe(false);
  });
});
