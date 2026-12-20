import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatReadReceipt } from './use-chat-read-receipt';

// 실제 QueryClient 와 HTTP(MSW)로, 방을 나간 뒤에도 대기 중인 읽음 처리가 이어서 나가는지 본다.
const timestamp = '2026-10-08T10:00:00.000Z';
const sentIds: string[] = [];
const clientErrors: string[] = [];
const otherRoomIds: string[] = [];
function gate(fail = false) {
  let release = () => {};
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { release, fail, promise };
}
let firstPatch = gate();

const server = setupServer(
  http.patch('*/api/v1/chat/rooms/room-1/me', async ({ request }) => {
    const { lastReadMessageId } = await request.json() as { lastReadMessageId: string };
    sentIds.push(lastReadMessageId);
    if (sentIds.length === 1) {
      await firstPatch.promise;
      if (firstPatch.fail) return HttpResponse.error();
    }
    return HttpResponse.json({ status: 'success', timestamp, data: {
      roomId: 'room-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId,
    } });
  }),
  http.patch('*/api/v1/chat/rooms/room-2/me', async ({ request }) => {
    const { lastReadMessageId } = await request.json() as { lastReadMessageId: string };
    otherRoomIds.push(lastReadMessageId);
    return HttpResponse.json({ status: 'success', timestamp, data: {
      roomId: 'room-2', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId,
    } });
  }),
  http.post('*/api/v1/logs/client-error', async ({ request }) => {
    clientErrors.push(((await request.json()) as { message: string }).message);
    return new HttpResponse(null, { status: 204 });
  }),
);

function renderReceipt(initialId: string) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const view = renderHook(({ id }) => useChatReadReceipt('room-1', id), { initialProps: { id: initialId }, wrapper });
  return { client, ...view };
}
// 탭이 가려지면 디바운스를 기다리지 않고 바로 보낸다 — 시험이 600ms 를 기다리지 않게 쓴다.
function sendNow() {
  const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  hidden.mockRestore();
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  sentIds.length = 0;
  clientErrors.length = 0;
  otherRoomIds.length = 0;
  firstPatch = gate();
});
afterEach(() => {
  firstPatch.release();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

describe('useChatReadReceipt — 실제 변이와 방 이탈', () => {
  it('앞 읽음 처리가 진행 중일 때 방을 나가도 더 새 id 는 앞 요청이 끝난 뒤 보낸다', async () => {
    const { rerender, unmount } = renderReceipt('m1');
    sendNow();
    await waitFor(() => expect(sentIds).toEqual(['m1']));

    rerender({ id: 'm2' });
    unmount();
    expect(sentIds).toEqual(['m1']);

    firstPatch.release();
    await waitFor(() => expect(sentIds).toEqual(['m1', 'm2']));
  });

  it('앞 읽음 처리가 실패해도 대기 중인 id 는 이어서 보내고 실패를 로그로 남긴다', async () => {
    firstPatch = gate(true);
    const { rerender, unmount } = renderReceipt('m1');
    sendNow();
    await waitFor(() => expect(sentIds).toEqual(['m1']));

    rerender({ id: 'm2' });
    unmount();
    firstPatch.release();

    await waitFor(() => expect(sentIds).toEqual(['m1', 'm2']));
    await waitFor(() => expect(clientErrors).toEqual(['읽음 처리를 보내지 못했어요.']));
  });

  it('같은 자리에서 다른 방으로 바뀌어도 앞 방의 대기 id 는 앞 방으로 보낸다', async () => {
    firstPatch.release();
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { rerender } = renderHook(({ room, id }) => useChatReadReceipt(room, id), {
      initialProps: { room: 'room-1', id: 'm1' }, wrapper,
    });

    rerender({ room: 'room-2', id: 'n1' });
    sendNow();

    await waitFor(() => expect({ room1: sentIds, room2: otherRoomIds }).toEqual({ room1: ['m1'], room2: ['n1'] }));
  });
});
