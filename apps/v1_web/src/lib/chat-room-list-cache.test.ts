import { describe, expect, it } from 'vitest';
import type { V1ChatRoom } from '@/types/api';
import { recencyIndex } from './chat-room-list-cache';

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`;

const room = (roomId: string, sentAt: string | null, createdAt = day(1)): V1ChatRoom => ({
  roomId, roomType: 'match', title: roomId, status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: `m-${roomId}`, title: roomId, route: null },
  linkedTargetCancelled: false, createdAt, unreadCount: 0, pinned: false, muted: false, canLeave: true,
  lastMessage: sentAt ? { messageId: `msg-${roomId}`, contentPreview: '', sentAt } : null,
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
