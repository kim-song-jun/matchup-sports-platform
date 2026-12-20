import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { chatOutboxFor, type ChatOutboxEntry } from '@/lib/chat-outbox-store';
import { v1Keys } from '@/lib/query-keys';
import { useChatOutbox } from './use-chat-outbox';

const sent = (clientId: string, messageId: string, roomId = 'room-1'): ChatOutboxEntry => ({
  clientId, roomId, senderUserId: 'user-a', content: clientId, status: 'sent', messageId,
  sentAt: '2026-12-20T10:00:00.000Z', error: null,
});

function setup(entries: ChatOutboxEntry[], serverIds: string[], viewerId = 'user-a') {
  const client = new QueryClient();
  client.setQueryData(v1Keys.authMe(), { user: { id: viewerId } });
  for (const entry of entries) chatOutboxFor(client).add(entry);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const ids = new Set(serverIds);
  const rendered: string[][] = [];
  const view = renderHook(() => {
    const result = useChatOutbox('room-1', ids);
    rendered.push(result.entries.map((entry) => entry.clientId));
    return result;
  }, { wrapper });
  return { client, view, rendered };
}

describe('useChatOutbox', () => {
  it('목록이 이미 가진 서버 메시지의 항목은 어느 렌더에서도 그려지지 않는다', async () => {
    const { rendered, client } = setup([sent('listed', 'msg-1'), sent('waiting', 'msg-2')], ['msg-1']);

    await waitFor(() => expect(chatOutboxFor(client).getSnapshot().map((entry) => entry.clientId)).toEqual(['waiting']));

    // 정리하는 효과가 돌기 전의 첫 렌더에서도 겹쳐 그려지면 한 프레임 동안 말풍선이 둘로 보인다.
    expect(rendered.every((ids) => !ids.includes('listed'))).toBe(true);
    expect(rendered.at(-1)).toEqual(['waiting']);
  });

  it('다른 방의 항목은 보여 주지도 지우지도 않는다', async () => {
    const { rendered, client } = setup([sent('other-room', 'msg-1', 'room-2')], ['msg-1']);

    await waitFor(() => expect(rendered.length).toBeGreaterThan(0));

    expect(rendered.at(-1)).toEqual([]);
    expect(chatOutboxFor(client).getSnapshot()).toHaveLength(1);
  });

  it('다른 계정이 보낸 항목은 실패한 것이어도 보여 주지 않는다', async () => {
    const failed: ChatOutboxEntry = { ...sent('theirs', 'msg-1'), status: 'failed', messageId: null, error: new Error('x') };
    const { rendered } = setup([failed, sent('mine', 'msg-2')], [], 'user-b');

    await waitFor(() => expect(rendered.length).toBeGreaterThan(0));

    expect(rendered.every((ids) => ids.length === 0)).toBe(true);
  });

  it('로그인한 사람이 바뀌면 그 순간부터 이전 사람의 항목이 가려진다', async () => {
    const { rendered, client } = setup([sent('mine', 'msg-1')], []);
    expect(rendered.at(-1)).toEqual(['mine']);

    act(() => { client.setQueryData(v1Keys.authMe(), { user: { id: 'user-b' } }); });

    await waitFor(() => expect(rendered.at(-1)).toEqual([]));
  });
});
