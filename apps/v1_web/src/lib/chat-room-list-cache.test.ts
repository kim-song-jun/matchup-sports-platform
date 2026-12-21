import { describe, expect, it } from 'vitest';
import type { V1ChatRoom } from '@/types/api';
import { recencyIndex } from './chat-room-list-cache';

const room = (roomId: string, sentAt: string | null): V1ChatRoom => ({
  roomId, roomType: 'match', title: roomId, status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: `m-${roomId}`, title: roomId, route: null },
  linkedTargetCancelled: false, unreadCount: 0, pinned: false, muted: false, canLeave: true,
  lastMessage: sentAt ? { messageId: `msg-${roomId}`, contentPreview: '', sentAt } : null,
});

describe('recencyIndex', () => {
  const rows = [room('new', '2026-12-21T00:00:00.000Z'), room('mid', '2026-12-15T00:00:00.000Z'), room('old', '2026-12-01T00:00:00.000Z'), room('none', null)];

  it('puts a room among rooms with a message by time, newest first', () => {
    expect(recencyIndex(rows, room('a', '2026-12-22T00:00:00.000Z'))).toBe(0);
    expect(recencyIndex(rows, room('a', '2026-12-10T00:00:00.000Z'))).toBe(2);
    expect(recencyIndex(rows, room('a', '2026-11-01T00:00:00.000Z'))).toBe(3);
  });

  it('puts a room after the rooms that share its time', () => {
    expect(recencyIndex(rows, room('a', '2026-12-15T00:00:00.000Z'))).toBe(2);
  });

  it('puts a room without a message after every room with one, and after the rooms without one it meets', () => {
    expect(recencyIndex(rows, room('a', null))).toBe(rows.length);
    expect(recencyIndex(rows.slice(0, 3), room('a', null))).toBe(3);
  });

  it('puts a room first on an empty page', () => {
    expect(recencyIndex([], room('a', '2026-12-10T00:00:00.000Z'))).toBe(0);
  });
});
