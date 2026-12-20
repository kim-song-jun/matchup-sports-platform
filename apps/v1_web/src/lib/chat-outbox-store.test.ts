import { describe, expect, it } from 'vitest';
import { ChatOutbox, type ChatOutboxEcho, type ChatOutboxEntry } from './chat-outbox-store';

const entry = (clientId: string, change: Partial<ChatOutboxEntry> = {}): ChatOutboxEntry => ({
  clientId, roomId: 'room-1', senderUserId: 'user-a', content: '안녕', status: 'sending', messageId: null,
  sentAt: '2026-12-20T10:00:00.000Z', error: null, ...change,
});
const echo = (change: Partial<ChatOutboxEcho> = {}): ChatOutboxEcho => ({
  roomId: 'room-1', senderUserId: 'user-a', content: '안녕', messageId: 'msg-1', sentAt: '2026-12-20T10:00:01.000Z', ...change,
});
const status = (outbox: ChatOutbox, clientId: string) => outbox.getSnapshot().find((candidate) => candidate.clientId === clientId)?.status;

describe('ChatOutbox.claimEcho', () => {
  it('같은 방·같은 사람·같은 글의 가장 오래된 전송 중 항목에 붙는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('first'));
    outbox.add(entry('second'));

    expect(outbox.claimEcho(echo())).toBe(true);

    expect(outbox.getSnapshot()).toMatchObject([
      { clientId: 'first', status: 'sent', messageId: 'msg-1', sentAt: '2026-12-20T10:00:01.000Z' },
      { clientId: 'second', status: 'sending', messageId: null },
    ]);
  });

  it.each([
    ['다른 방', echo({ roomId: 'room-2' })],
    ['다른 사람', echo({ senderUserId: 'user-b' })],
    ['다른 글', echo({ content: '반가워요' })],
  ])('%s의 이벤트는 붙지 않는다', (_label, other) => {
    const outbox = new ChatOutbox();
    outbox.add(entry('mine'));

    expect(outbox.claimEcho(other)).toBe(false);
    expect(status(outbox, 'mine')).toBe('sending');
  });

  it('이미 확정됐거나 실패한 항목에는 붙지 않는다', () => {
    const outbox = new ChatOutbox();
    outbox.add(entry('sent', { status: 'sent', messageId: 'msg-0' }));
    outbox.add(entry('failed', { status: 'failed', error: new Error('x') }));

    expect(outbox.claimEcho(echo())).toBe(false);
    expect(outbox.getSnapshot().map((candidate) => candidate.status)).toEqual(['sent', 'failed']);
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
