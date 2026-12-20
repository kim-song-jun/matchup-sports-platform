import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { chatOutboxFor } from './chat-outbox-store';
import { clearV1IdentityCache, v1Keys } from './query-keys';
import { PERSIST_STORAGE_KEY } from './query-persist';

describe('clearV1IdentityCache', () => {
  it('removes the persisted RQ snapshot from localStorage so a previous account cannot be restored on next launch', () => {
    const queryClient = new QueryClient();
    window.localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({ clientState: {} }));

    clearV1IdentityCache(queryClient);

    expect(window.localStorage.getItem(PERSIST_STORAGE_KEY)).toBeNull();
  });

  it('removes all v1-scoped cached queries so a new identity never sees a previous identity data', () => {
    const queryClient = new QueryClient();

    queryClient.setQueryData(v1Keys.chatRoom('room-a'), { id: 'room-a', title: '이전 사용자의 채팅방' });
    queryClient.setQueryData(v1Keys.chatRooms(), [{ id: 'room-a' }]);
    queryClient.setQueryData(v1Keys.authMe(), { id: 'user-1' });

    expect(queryClient.getQueryData(v1Keys.chatRoom('room-a'))).toEqual({
      id: 'room-a',
      title: '이전 사용자의 채팅방',
    });

    clearV1IdentityCache(queryClient);

    expect(queryClient.getQueryData(v1Keys.chatRoom('room-a'))).toBeUndefined();
    expect(queryClient.getQueryData(v1Keys.chatRooms())).toBeUndefined();
    expect(queryClient.getQueryData(v1Keys.authMe())).toBeUndefined();
  });

  it('drops unsent chat bubbles so the next account never sees or resends the previous one\'s failed message', () => {
    const queryClient = new QueryClient();
    const other = new QueryClient();
    const entry = { clientId: 'c1', roomId: 'room-a', senderUserId: 'user-1', content: '안녕', status: 'failed' as const, messageId: null, sentAt: '2026-12-20T10:00:00.000Z', error: null };
    chatOutboxFor(queryClient).add(entry);
    chatOutboxFor(other).add(entry);

    clearV1IdentityCache(queryClient);

    expect(chatOutboxFor(queryClient).getSnapshot()).toEqual([]);
    // Another client's outbox is a different identity scope and stays.
    expect(chatOutboxFor(other).getSnapshot()).toHaveLength(1);
  });
});
