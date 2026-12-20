import { describe, expect, it } from 'vitest';
import { ChatOutbox, type ChatOutboxEcho, type ChatOutboxEntry } from './chat-outbox-store';

const entry = (clientId: string, change: Partial<ChatOutboxEntry> = {}): ChatOutboxEntry => ({
  clientId, roomId: 'room-1', senderUserId: 'user-a', content: '안녕', status: 'sending', messageId: null,
  sentAt: '2026-12-20T10:00:00.000Z', error: null, ...change,
});
const echo = (change: Partial<ChatOutboxEcho> = {}): ChatOutboxEcho => ({
  roomId: 'room-1', senderUserId: 'user-a', clientMessageId: 'mine', messageId: 'msg-1', sentAt: '2026-12-20T10:00:01.000Z', ...change,
});
const status = (outbox: ChatOutbox, clientId: string) => outbox.getSnapshot().find((candidate) => candidate.clientId === clientId)?.status;

describe('ChatOutbox.claimEcho', () => {
  it('같은 글이 여러 개여도 echo 가 이름 붙인 항목에만 붙는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('first'));
    outbox.add(entry('second'));

    expect(outbox.claimEcho(echo({ clientMessageId: 'second' }))).toBe(true);

    expect(outbox.getSnapshot()).toMatchObject([
      { clientId: 'first', status: 'sending', messageId: null },
      { clientId: 'second', status: 'sent', messageId: 'msg-1', sentAt: '2026-12-20T10:00:01.000Z' },
    ]);
  });

  it('응답이 실패로 알린 항목에도 붙는다 — 서버는 이미 받았다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine', { status: 'failed', error: new Error('network') }));

    expect(outbox.claimEcho(echo())).toBe(true);

    expect(outbox.getSnapshot()[0]).toMatchObject({ status: 'sent', messageId: 'msg-1', error: null });
  });

  it.each([
    ['다른 방', echo({ roomId: 'room-2' })],
    ['다른 사람', echo({ senderUserId: 'user-b' })],
    ['모르는 전송 id', echo({ clientMessageId: 'someone-else' })],
  ])('%s의 이벤트는 붙지 않는다', (_label, other) => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine'));

    expect(outbox.claimEcho(other)).toBe(false);
    expect(status(outbox, 'mine')).toBe('sending');
  });

  it('응답이 이미 확정한 항목은 늦게 온 이벤트로 id 가 바뀌지 않는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine', { status: 'sent', messageId: 'msg-0' }));

    expect(outbox.claimEcho(echo({ messageId: 'msg-1' }))).toBe(false);

    expect(outbox.getSnapshot()[0]).toMatchObject({ status: 'sent', messageId: 'msg-0' });
  });

  it('다른 항목이 이미 가진 메시지 id 는 다시 붙이지 않는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('first', { status: 'sent', messageId: 'msg-1' }));
    outbox.add(entry('second'));

    expect(outbox.claimEcho(echo({ clientMessageId: 'second', messageId: 'msg-1' }))).toBe(false);

    expect(status(outbox, 'second')).toBe('sending');
  });
});

describe('ChatOutbox.fail', () => {
  it('이벤트가 먼저 확정한 항목은 응답이 실패여도 실패로 바뀌지 않는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine'));
    outbox.claimEcho(echo());

    outbox.fail('mine', new Error('network'));

    expect(status(outbox, 'mine')).toBe('sent');
  });

  it('전송 중인 항목은 실패와 사유를 남긴다', () => {
    const outbox = new ChatOutbox();
    const error = new Error('network');
    outbox.add(entry('mine'));

    outbox.fail('mine', error);

    expect(outbox.getSnapshot()[0]).toMatchObject({ status: 'failed', error });
  });
});

describe('ChatOutbox.beginRetry', () => {
  it('실패한 항목만 다시 보내기로 넘기고, 같은 항목의 두 번째 호출은 null 이다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine', { status: 'failed', error: new Error('x') }));

    expect(outbox.beginRetry('mine', '2026-12-20T10:05:00.000Z')).toMatchObject({ clientId: 'mine', status: 'sending', error: null });
    expect(outbox.beginRetry('mine', '2026-12-20T10:05:01.000Z')).toBeNull();
    expect(outbox.getSnapshot()[0]).toMatchObject({ status: 'sending', sentAt: '2026-12-20T10:05:00.000Z' });
  });

  it('전송 중이거나 확정된 항목, 없는 항목은 다시 보내지 않는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('sending'));
    outbox.add(entry('sent', { status: 'sent', messageId: 'msg-1' }));

    expect(outbox.beginRetry('sending', 'now')).toBeNull();
    expect(outbox.beginRetry('sent', 'now')).toBeNull();
    expect(outbox.beginRetry('missing', 'now')).toBeNull();
  });
});

describe('ChatOutbox.confirm · clearErrors', () => {
  it('응답은 이벤트가 이미 붙인 id 와 상관없이 항목의 최종 id 가 된다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine'));
    outbox.claimEcho(echo({ messageId: 'from-echo' }));

    outbox.confirm('mine', 'from-response', '2026-12-20T10:00:02.000Z');

    expect(outbox.getSnapshot()[0]).toMatchObject({ status: 'sent', messageId: 'from-response' });
  });

  it('조건에 맞는 실패 사유만 지우고 항목은 실패로 남긴다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('gated', { status: 'failed', error: 'gate' }));
    outbox.add(entry('server', { status: 'failed', error: 'server' }));

    outbox.clearErrors((error) => error === 'gate');

    expect(outbox.getSnapshot()).toMatchObject([
      { clientId: 'gated', status: 'failed', error: null },
      { clientId: 'server', status: 'failed', error: 'server' },
    ]);
  });
});

describe('ChatOutbox.clear', () => {
  it('모든 항목을 지우고 구독자에게 알리며, 비어 있으면 알리지 않는다', () => {
    const outbox = new ChatOutbox();
    let calls = 0;
    outbox.subscribe(() => { calls += 1; });
    outbox.add(entry('mine'));
    outbox.add(entry('failed', { status: 'failed', error: new Error('x') }));
    calls = 0;

    outbox.clear();
    outbox.clear();

    expect(outbox.getSnapshot()).toEqual([]);
    expect(calls).toBe(1);
  });

  it('지워진 항목에 늦게 온 응답은 아무것도 바꾸거나 알리지 않는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine'));
    outbox.clear();
    let calls = 0;
    outbox.subscribe(() => { calls += 1; });

    outbox.confirm('mine', 'msg-1', '2026-12-20T10:00:02.000Z');
    outbox.fail('mine', new Error('x'));

    expect(outbox.getSnapshot()).toEqual([]);
    expect(calls).toBe(0);
  });
});

describe('ChatOutbox 구독', () => {
  it('바뀔 때마다 구독자에게 알리고 같은 스냅샷을 돌려주며, 바뀌지 않으면 알리지 않는다', () => {
    const outbox = new ChatOutbox();
    let calls = 0;
    const unsubscribe = outbox.subscribe(() => { calls += 1; });
    const before = outbox.getSnapshot();

    outbox.remove([]);
    outbox.clearErrors(() => true);
    expect(calls).toBe(0);
    expect(outbox.getSnapshot()).toBe(before);

    outbox.add(entry('mine'));
    expect(calls).toBe(1);
    unsubscribe();
    outbox.remove(['mine']);
    expect(calls).toBe(1);
  });
});
