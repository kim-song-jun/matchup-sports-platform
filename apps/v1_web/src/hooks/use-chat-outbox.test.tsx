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

function setup(entries: ChatOutboxEntry[], serverIds: string[], viewerId = 'user-a', serverClientIds: string[] = []) {
  const client = new QueryClient();
  client.setQueryData(v1Keys.authMe(), { user: { id: viewerId } });
  for (const entry of entries) chatOutboxFor(client).add(entry);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const ids = { messageIds: new Set(serverIds), clientMessageIds: new Set(serverClientIds) };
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

  it('서버 id 를 받지 못한 항목(보내는 중·실패)도 목록이 같은 전송 id 를 가지면 그려지지 않고 지워진다', async () => {
    const pending = (clientId: string, status: 'sending' | 'failed'): ChatOutboxEntry => ({ ...sent(clientId, ''), status, messageId: null, error: status === 'failed' ? new Error('lost') : null });
    const { rendered, client } = setup(
      [pending('lost-failed', 'failed'), pending('lost-sending', 'sending'), pending('still-failed', 'failed')],
      ['msg-9'], 'user-a', ['lost-failed', 'lost-sending'],
    );

    await waitFor(() => expect(chatOutboxFor(client).getSnapshot().map((entry) => entry.clientId)).toEqual(['still-failed']));

    expect(rendered.every((ids) => !ids.includes('lost-failed') && !ids.includes('lost-sending'))).toBe(true);
    expect(rendered.at(-1)).toEqual(['still-failed']);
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

  it('로그인한 사람을 모르는 동안에는 보내기를 거절하고 항목을 만들지 않는다', () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useChatOutbox('room-1', { messageIds: new Set(), clientMessageIds: new Set() }), { wrapper });

    expect(result.current.ready).toBe(false);
    let accepted = true;
    act(() => { accepted = result.current.send('안녕'); });

    expect(accepted).toBe(false);
    expect(chatOutboxFor(client).getSnapshot()).toHaveLength(0);
  });

  it('로그인한 사람이 바뀌면 그 순간부터 이전 사람의 항목이 가려진다', async () => {
    const { rendered, client } = setup([sent('mine', 'msg-1')], []);
    expect(rendered.at(-1)).toEqual(['mine']);

    act(() => { client.setQueryData(v1Keys.authMe(), { user: { id: 'user-b' } }); });

    await waitFor(() => expect(rendered.at(-1)).toEqual([]));
  });
});
