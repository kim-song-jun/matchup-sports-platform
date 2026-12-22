import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_RECEIPT_DEBOUNCE_MS, READ_RECEIPT_MAX_WAIT_MS, useChatReadReceipt } from './use-chat-read-receipt';

// 디바운스·최대 대기·한 번에 하나만 보내기의 타이밍 계약만 본다. 실제 변이와 방 이탈 뒤 전송은 use-chat-read-receipt.flow.test.tsx.
const sent = vi.hoisted(() => ({ calls: [] as Array<{ roomId: string; body: unknown; settle: () => void }>, roomId: '' }));
vi.mock('./use-v1-api', () => ({
  useV1UpdateMyChatRoom: () => ({
    mutateAsync: ({ roomId, ...body }: { roomId: string }) => new Promise<void>((resolve) => { sent.calls.push({ roomId, body, settle: resolve }); }),
  }),
}));

const ids = () => sent.calls.map((call) => (call.body as { lastReadMessageId: string }).lastReadMessageId);
const settleLatest = () => act(async () => { sent.calls.at(-1)?.settle(); });
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  sent.calls = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useChatReadReceipt', () => {
  it('디바운스 시간이 지나면 자동 요청 표시를 달아 한 번 보낸다', () => {
    renderHook(() => useChatReadReceipt('room-1', 'm1'));
    advance(READ_RECEIPT_DEBOUNCE_MS - 1);
    expect(sent.calls).toHaveLength(0);

    advance(1);
    expect(sent.calls.map(({ roomId, body }) => ({ roomId, body }))).toEqual([{ roomId: 'room-1', body: { lastReadMessageId: 'm1', automatic: true } }]);
  });

  it('개발 모드의 마운트 재실행(StrictMode)이 같은 id 를 두 번 보내지 않는다', async () => {
    renderHook(() => useChatReadReceipt('room-1', 'm1'), { reactStrictMode: true });
    await settleLatest();
    advance(READ_RECEIPT_DEBOUNCE_MS * 3);
    await settleLatest();

    expect(ids()).toEqual(['m1']);
  });

  it('연달아 바뀌는 마지막 메시지는 조용해진 뒤 가장 새 id 로 한 번만 보낸다', () => {
    const { rerender } = renderHook(({ id }) => useChatReadReceipt('room-1', id), { initialProps: { id: 'm1' } });
    advance(READ_RECEIPT_DEBOUNCE_MS - 100);
    rerender({ id: 'm2' });
    advance(READ_RECEIPT_DEBOUNCE_MS - 100);
    rerender({ id: 'm3' });
    advance(READ_RECEIPT_DEBOUNCE_MS - 1);
    expect(sent.calls).toHaveLength(0);

    advance(1);
    expect(ids()).toEqual(['m3']);
  });

  it('쉬지 않고 메시지가 들어오는 방도 최대 대기 시간 안에는 보낸다', () => {
    const { rerender } = renderHook(({ id }) => useChatReadReceipt('room-1', id), { initialProps: { id: 'm0' } });
    const step = READ_RECEIPT_DEBOUNCE_MS - 100;
    for (let n = 1; n * step < READ_RECEIPT_MAX_WAIT_MS; n += 1) {
      advance(step);
      rerender({ id: `m${n}` });
    }
    expect(sent.calls).toHaveLength(0);

    advance(step);
    expect(sent.calls).toHaveLength(1);
    expect(ids()[0]).not.toBe('m0');
  });

  it('요청이 끝나기 전에는 더 새 id 를 보내지 않고, 끝난 뒤에 보낸다', async () => {
    const { rerender } = renderHook(({ id }) => useChatReadReceipt('room-1', id), { initialProps: { id: 'm1' } });
    advance(READ_RECEIPT_DEBOUNCE_MS);
    rerender({ id: 'm2' });
    advance(READ_RECEIPT_DEBOUNCE_MS * 2);
    expect(ids()).toEqual(['m1']);

    await settleLatest();
    expect(ids()).toEqual(['m1', 'm2']);
  });

  it('탭이 가려지면 기다리던 id 를 바로 보낸다', () => {
    renderHook(() => useChatReadReceipt('room-1', 'm1'));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(ids()).toEqual(['m1']);
  });

  it('탭이 보이는 상태로 돌아올 때는 보내지 않는다', () => {
    renderHook(() => useChatReadReceipt('room-1', 'm1'));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(sent.calls).toHaveLength(0);
  });

  it('방이 닫히면 기다리던 id 를 바로 보낸다', () => {
    const { unmount } = renderHook(() => useChatReadReceipt('room-1', 'm1'));
    expect(sent.calls).toHaveLength(0);
    unmount();
    expect(ids()).toEqual(['m1']);
  });

  it('숨은 탭에 온 메시지는 읽음으로 보내지 않고, 다시 보이면 마지막 id 를 한 번 보낸다', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { rerender } = renderHook(({ id }) => useChatReadReceipt('room-1', id), { initialProps: { id: 'm1' } });
    rerender({ id: 'm2' });
    advance(READ_RECEIPT_MAX_WAIT_MS);
    expect(sent.calls).toHaveLength(0);

    visibility.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    advance(READ_RECEIPT_DEBOUNCE_MS);
    expect(ids()).toEqual(['m2']);
  });

  it('숨은 채로 방이 닫히면 못 본 메시지는 읽음으로 보내지 않는다', async () => {
    const { rerender, unmount } = renderHook(({ id }) => useChatReadReceipt('room-1', id), { initialProps: { id: 'm1' } });
    advance(READ_RECEIPT_DEBOUNCE_MS);
    await settleLatest();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    rerender({ id: 'm2' });
    advance(READ_RECEIPT_MAX_WAIT_MS);
    unmount();

    expect(ids()).toEqual(['m1']);
  });

  it('보낼 메시지가 없으면(빈 방) 아무것도 보내지 않는다', () => {
    const { unmount } = renderHook(() => useChatReadReceipt('room-1', null));
    advance(READ_RECEIPT_MAX_WAIT_MS);
    unmount();
    expect(sent.calls).toHaveLength(0);
  });
});
