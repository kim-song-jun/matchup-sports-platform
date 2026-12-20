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

function setup(
  entries: ChatOutboxEntry[], serverIds: string[], viewerId = 'user-a', serverClientIds: string[] = [],
  historyBoundary: { sentAt: string; messageId: string } | null = null,
) {
  const client = new QueryClient();
  client.setQueryData(v1Keys.authMe(), { user: { id: viewerId } });
  for (const entry of entries) chatOutboxFor(client).add(entry);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const ids = { messageIds: new Set(serverIds), clientMessageIds: new Set(serverClientIds), historyBoundary };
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

  describe('불러온 페이지보다 오래된 확정 항목(오래된 메시지를 돌려받은 재전송)', () => {
    const boundary = { sentAt: '2026-12-20T10:00:00.000Z', messageId: 'msg-m' };
    const confirmedAt = (clientId: string, messageId: string, sentAt: string): ChatOutboxEntry => ({ ...sent(clientId, messageId), sentAt });

    it('더 오래된 기록이 있으면 기록에 속하므로 그려지지 않고 지워진다 — 같은 시각이면 id 순서로 가른다', async () => {
      const { rendered, client } = setup([
        confirmedAt('older', 'msg-z', '2026-12-20T09:00:00.000Z'),
        confirmedAt('tie-before', 'msg-a', boundary.sentAt),
        confirmedAt('tie-after', 'msg-z', boundary.sentAt),
        confirmedAt('fresh', 'msg-new', '2026-12-20T11:00:00.000Z'),
      ], [], 'user-a', [], boundary);

      await waitFor(() => expect(chatOutboxFor(client).getSnapshot().map((entry) => entry.clientId)).toEqual(['tie-after', 'fresh']));

      expect(rendered.every((ids) => !ids.includes('older') && !ids.includes('tie-before'))).toBe(true);
      expect(rendered.at(-1)).toEqual(['tie-after', 'fresh']);
    });

    it('목록이 대화의 처음까지 닿았으면(더 오래된 기록 없음) 목록에 나올 때까지 남는다', async () => {
      const { rendered, client } = setup([confirmedAt('older', 'msg-z', '2026-12-20T09:00:00.000Z')], [], 'user-a', [], null);

      await waitFor(() => expect(rendered.length).toBeGreaterThan(0));

      expect(rendered.at(-1)).toEqual(['older']);
      expect(chatOutboxFor(client).getSnapshot()).toHaveLength(1);
    });

    it('서버가 아직 받지 않은 항목(보내는 중·실패)은 시각이 오래돼도 남는다', async () => {
      const failedOld: ChatOutboxEntry = { ...confirmedAt('failed-old', '', '2026-12-20T09:00:00.000Z'), status: 'failed', messageId: null, error: new Error('x') };
      const { rendered } = setup([failedOld], [], 'user-a', [], boundary);

      await waitFor(() => expect(rendered.length).toBeGreaterThan(0));

      expect(rendered.at(-1)).toEqual(['failed-old']);
    });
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
    const { result } = renderHook(() => useChatOutbox('room-1', { messageIds: new Set(), clientMessageIds: new Set(), historyBoundary: null }), { wrapper });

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
