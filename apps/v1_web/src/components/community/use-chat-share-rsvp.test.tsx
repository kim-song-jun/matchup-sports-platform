import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse, type JsonBodyType } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { toChatShareCardModel, type ChatShareRsvpModel } from '@/lib/chat-share-card';
import type { ChatMessagePages } from '@/lib/chat-message-pages';
import { v1Keys } from '@/lib/query-keys';
import { chatShareCardFixture, chatShareRsvpFixture } from '@/test/msw/chat-share-cards';
import type { V1ChatMessage, V1ChatShareRsvp } from '@/types/api';
import { useChatShareRsvp } from './use-chat-share-rsvp';

const NOW = new Date('2026-12-21T03:00:00.000Z');
const timestamp = '2026-12-21T00:00:00.000Z';
const PAGES_KEY = v1Keys.chatMessagePages('room-1', 30);

/** What the "server" does with the next PUT and the schedule read after a refused one. */
const server$ = {
  put: { status: 200 as number, body: {} as JsonBodyType, hold: null as Promise<void> | null, queue: [] as Array<{ status: number; body: JsonBodyType }> },
  puts: [] as Array<{ body: { status: string; expectedVersion: number }; idempotencyKey: string | null }>,
  detail: { status: 200 as number, body: {} as JsonBodyType },
  detailReads: 0,
};
const ok = (data: unknown) => ({ status: 200, body: { status: 'success', data, timestamp } });
const failure = (statusCode: number, code: string) => ({ status: statusCode, body: { status: 'error', statusCode, code, message: code, timestamp } });
const queuePut = (...responses: Array<{ status: number; body: JsonBodyType }>) => { server$.put.queue.push(...responses); };
const answerOk = (status: string, version: number, waitlistPosition: number | null = null) => ok({ status, version, waitlistPosition, counts: {}, replayed: false });
const setPut = (response: { status: number; body: JsonBodyType }) => { server$.put.status = response.status; server$.put.body = response.body; };
const setDetail = (response: { status: number; body: JsonBodyType }) => { server$.detail.status = response.status; server$.detail.body = response.body; };

const server = setupServer(
  http.put('*/api/v1/teams/team-1/schedules/:scheduleId/attendance/me', async ({ request }) => {
    server$.puts.push({ body: await request.json() as { status: string; expectedVersion: number }, idempotencyKey: request.headers.get('Idempotency-Key') });
    // Only the first answer waits: the answers queued behind it are what the test is about.
    const hold = server$.put.hold;
    server$.put.hold = null;
    if (hold) await hold;
    const next = server$.put.queue.shift();
    return HttpResponse.json(next?.body ?? server$.put.body, { status: next?.status ?? server$.put.status });
  }),
  http.get('*/api/v1/teams/team-1/schedules/:scheduleId', () => {
    server$.detailReads += 1;
    return HttpResponse.json(server$.detail.body, { status: server$.detail.status });
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => {
  server.resetHandlers();
  Object.assign(server$, { puts: [], detailReads: 0 });
  server$.put.hold = null;
  server$.put.queue = [];
});

function message(id: string, scheduleId: string, rsvp: V1ChatShareRsvp | null): V1ChatMessage {
  return {
    messageId: id,
    sender: { userId: 'user-b', displayName: '김비', profileImageUrl: null },
    messageType: 'share',
    systemEventType: null,
    content: '[일정] 토요 정기 훈련',
    imageUrl: null,
    shareCard: chatShareCardFixture('team_schedule', 'scheduled', { targetId: scheduleId, rsvp }),
    file: null,
    status: 'sent',
    sentAt: timestamp,
    mine: false,
    clientMessageId: null,
    unreadCount: 0,
  };
}

const answered = (status: 'GOING' | 'NOT_GOING', version: number) => chatShareRsvpFixture({ response: { status, version, waitlistPosition: null } });

/** Two loaded pages: the schedule is shared on both of them, and another schedule's card sits between. */
function seededPages(rsvp: V1ChatShareRsvp): ChatMessagePages {
  return {
    pageParams: [null, 'm2'],
    pages: [
      { items: [message('m4', 'schedule-1', rsvp), message('m3', 'schedule-2', chatShareRsvpFixture())], nextCursor: 'm3', pageInfo: { hasNext: true, nextCursor: 'm3' } },
      { items: [message('m2', 'schedule-1', rsvp), message('m1', 'schedule-1', rsvp)], nextCursor: null, pageInfo: { hasNext: false, nextCursor: null } },
    ],
  };
}

function setup(rsvp: V1ChatShareRsvp = chatShareRsvpFixture()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(PAGES_KEY, seededPages(rsvp));
  client.setQueryData(v1Keys.teamSchedule('team-1', 'schedule-1'), { id: 'schedule-1' });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useChatShareRsvp('room-1'), { wrapper });
  /** The `schedule-1` cards (m4, m2, m1) and the other schedule's (m3), as the model builds them for the card. */
  const cards = () => {
    const pages = client.getQueryData<ChatMessagePages>(PAGES_KEY)?.pages ?? [];
    return Object.fromEntries(pages.flatMap((page) => page.items).map((item) => [item.messageId, item.shareCard?.rsvp ?? null]));
  };
  const target = (): ChatShareRsvpModel => {
    const card = client.getQueryData<ChatMessagePages>(PAGES_KEY)?.pages[0].items[0].shareCard;
    if (!card) throw new Error('no card');
    const model = toChatShareCardModel(card, NOW).rsvp;
    if (!model) throw new Error('no rsvp model');
    return model;
  };
  return { client, answer: result.current, cards, target };
}

describe('useChatShareRsvp', () => {
  it('보내는 동안 같은 일정의 모든 카드(오래된 쪽 포함)가 먼저 바뀌고, 응답이 오면 서버 값으로 맞춘다', async () => {
    const { client, answer, cards, target } = setup();
    let release: () => void = () => undefined;
    server$.put.hold = new Promise((resolve) => { release = resolve; });
    setPut(ok({ status: 'GOING', version: 1, waitlistPosition: null, counts: {}, replayed: false }));

    let done: Promise<string | null> = Promise.resolve(null);
    act(() => { done = answer(target(), 'GOING'); });

    await waitFor(() => expect(cards().m4?.response).toEqual({ status: 'GOING', version: 0, waitlistPosition: null }));
    expect(cards().m2?.response).toEqual({ status: 'GOING', version: 0, waitlistPosition: null });
    expect(cards().m1?.response).toEqual({ status: 'GOING', version: 0, waitlistPosition: null });
    // Another schedule's card in the same room is not touched.
    expect(cards().m3?.response).toBeNull();

    release();
    await expect(done).resolves.toBeNull();

    for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]?.response).toEqual({ status: 'GOING', version: 1, waitlistPosition: null });
    expect(cards().m3?.response).toBeNull();
    expect(server$.puts).toEqual([{ body: { status: 'GOING', expectedVersion: 0 }, idempotencyKey: expect.any(String) }]);
    // The schedule's own reads and the room are refetched from the server on their next use.
    expect(client.getQueryState(v1Keys.teamSchedule('team-1', 'schedule-1'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(PAGES_KEY)?.isInvalidated).toBe(true);
  });

  it('두 번째 응답은 첫 응답의 새 버전을 expectedVersion 으로 보낸다', async () => {
    const { answer, target } = setup();
    setPut(ok({ status: 'GOING', version: 1, waitlistPosition: null, counts: {}, replayed: false }));
    await act(async () => { await answer(target(), 'GOING'); });
    setPut(ok({ status: 'NOT_GOING', version: 2, waitlistPosition: null, counts: {}, replayed: false }));

    await act(async () => { await answer(target(), 'NOT_GOING'); });

    expect(server$.puts.map((put) => put.body)).toEqual([
      { status: 'GOING', expectedVersion: 0 },
      { status: 'NOT_GOING', expectedVersion: 1 },
    ]);
  });

  it('정원이 차서 서버가 대기로 돌려주면 카드도 대기 순번을 보여 준다', async () => {
    const { answer, cards, target } = setup();
    setPut(ok({ status: 'WAITLISTED', version: 1, waitlistPosition: 3, counts: {}, replayed: false }));

    await act(async () => { await answer(target(), 'GOING'); });

    expect(cards().m4?.response).toEqual({ status: 'WAITLISTED', version: 1, waitlistPosition: 3 });
    expect(cards().m1?.response).toEqual({ status: 'WAITLISTED', version: 1, waitlistPosition: 3 });
  });

  it('실패하면 모든 카드가 이전 응답으로 돌아가고 이유를 돌려준다 — 다른 일정은 그대로', async () => {
    const { answer, cards, target } = setup(answered('NOT_GOING', 2));
    setPut(failure(400, 'VALIDATION_FAILED'));

    const message = await act(async () => answer(target(), 'GOING'));

    expect(message).toEqual(expect.any(String));
    for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]?.response).toEqual({ status: 'NOT_GOING', version: 2, waitlistPosition: null });
    expect(cards().m3?.response).toBeNull();
    // Nothing was out of date, so the schedule is not re-read.
    expect(server$.detailReads).toBe(0);
  });

  it('보내는 사이 서버에서 읽어 온 더 새 응답은 실패한 되돌리기가 덮어쓰지 않는다', async () => {
    const { client, answer, cards, target } = setup(answered('NOT_GOING', 2));
    let release: () => void = () => undefined;
    server$.put.hold = new Promise((resolve) => { release = resolve; });
    setPut(failure(400, 'VALIDATION_FAILED'));

    let done: Promise<string | null> = Promise.resolve(null);
    act(() => { done = answer(target(), 'GOING'); });
    await waitFor(() => expect(server$.puts).toHaveLength(1));
    // A refetch landed meanwhile: the viewer answered NOT_GOING elsewhere.
    act(() => {
      client.setQueryData<ChatMessagePages>(PAGES_KEY, seededPages(answered('NOT_GOING', 5)));
    });
    release();
    await act(async () => { await done; });

    for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]?.response).toEqual({ status: 'NOT_GOING', version: 5, waitlistPosition: null });
  });

  it('마감이 지났다는 거절은 카드를 되돌린 뒤 일정을 다시 읽어 버튼을 닫고 서버의 내 응답을 보여 준다', async () => {
    const { answer, cards, target } = setup(answered('NOT_GOING', 2));
    setPut(failure(409, 'RSVP_DEADLINE_PASSED'));
    setDetail(ok({ id: 'schedule-1', state: 'SCHEDULED', rsvpDeadlineAt: '2026-12-20T00:00:00.000Z', myAttendance: { status: 'NOT_GOING', version: 2, waitlistPosition: null } }));

    const message = await act(async () => answer(target(), 'GOING'));

    expect(message).toBe('투표 마감 시간이 지났어요.');
    expect(server$.detailReads).toBe(1);
    for (const id of ['m4', 'm2', 'm1']) {
      expect(cards()[id]).toMatchObject({ open: false, response: { status: 'NOT_GOING', version: 2 } });
    }
    expect(cards().m3?.open).toBe(true);
  });

  it('이미 취소·종료된 일정이라는 거절도 일정을 다시 읽어 버튼을 닫는다', async () => {
    const { answer, cards, target } = setup();
    setPut(failure(409, 'SCHEDULE_NOT_ACTIVE'));
    setDetail(ok({ id: 'schedule-1', state: 'CANCELLED', rsvpDeadlineAt: null, myAttendance: null }));

    await act(async () => { await answer(target(), 'GOING'); });

    expect(cards().m4).toMatchObject({ open: false, response: null });
  });

  it('버전이 낡았다는 거절은 서버의 지금 응답과 버전으로 카드를 고쳐, 다음 응답이 같은 실패를 되풀이하지 않는다', async () => {
    const { answer, cards, target } = setup();
    setPut(failure(409, 'VERSION_CONFLICT'));
    setDetail(ok({ id: 'schedule-1', state: 'SCHEDULED', rsvpDeadlineAt: '2099-01-01T00:00:00.000Z', myAttendance: { status: 'NOT_GOING', version: 3, waitlistPosition: null } }));

    await act(async () => { await answer(target(), 'GOING'); });

    for (const id of ['m4', 'm2', 'm1']) {
      expect(cards()[id]).toMatchObject({ open: true, response: { status: 'NOT_GOING', version: 3 } });
    }

    setPut(ok({ status: 'GOING', version: 4, waitlistPosition: null, counts: {}, replayed: false }));
    await act(async () => { await answer(target(), 'GOING'); });
    expect(server$.puts.at(-1)?.body).toEqual({ status: 'GOING', expectedVersion: 3 });
  });

  it('일정을 다시 읽지 못하면 되돌린 상태로 두고 처음 이유를 돌려준다 — 방을 다시 읽는 쪽이 맞춘다', async () => {
    const { client, answer, cards, target } = setup(answered('NOT_GOING', 2));
    setPut(failure(409, 'VERSION_CONFLICT'));
    setDetail(failure(404, 'SCHEDULE_NOT_FOUND'));

    const message = await act(async () => answer(target(), 'GOING'));

    expect(message).toBe('다른 곳에서 먼저 정보를 바꿨어요. 최신 내용으로 새로고침했어요. 다시 시도해 주세요.');
    expect(cards().m4).toMatchObject({ open: true, response: { status: 'NOT_GOING', version: 2 } });
    expect(client.getQueryState(PAGES_KEY)?.isInvalidated).toBe(true);
  });

  describe('나가는 중에 이어서 누르면', () => {
    const hold = () => {
      let release: () => void = () => undefined;
      server$.put.hold = new Promise((resolve) => { release = resolve; });
      return () => release();
    };
    const SHOWN = (status: string, version: number) => ({ status, version, waitlistPosition: null });

    it('참석을 누른 뒤 곧바로 불참을 누르면 마지막 선택이 첫 응답의 새 버전으로 이어서 나간다 — 정확히 두 번', async () => {
      const { answer, cards, target } = setup();
      const release = hold();
      queuePut(answerOk('GOING', 1), answerOk('NOT_GOING', 2));

      let first: Promise<string | null> = Promise.resolve(null);
      let second: Promise<string | null> = Promise.resolve(null);
      act(() => { first = answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      act(() => { second = answer(target(), 'NOT_GOING'); });
      // The card already shows the last choice while the first answer is still on its way.
      for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]?.response).toEqual(SHOWN('NOT_GOING', 0));

      release();
      await act(async () => { await Promise.all([first, second]); });

      expect(server$.puts.map((put) => put.body)).toEqual([
        { status: 'GOING', expectedVersion: 0 },
        { status: 'NOT_GOING', expectedVersion: 1 },
      ]);
      for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]?.response).toEqual(SHOWN('NOT_GOING', 2));
      await expect(first).resolves.toBeNull();
      await expect(second).resolves.toBeNull();
    });

    it('여러 번 눌러도 마지막 하나만 나가고, 가운데 선택은 보내지 않는다', async () => {
      const { answer, cards, target } = setup();
      const release = hold();
      queuePut(answerOk('GOING', 1), answerOk('NOT_GOING', 2));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => {
        void answer(target(), 'GOING');
        last = answer(target(), 'NOT_GOING');
      });
      release();
      await act(async () => { await last; });

      expect(server$.puts.map((put) => put.body.status)).toEqual(['GOING', 'NOT_GOING']);
      expect(cards().m4?.response).toEqual(SHOWN('NOT_GOING', 2));
    });

    it('마지막 선택이 첫 응답의 결과와 같으면 더 보내지 않는다', async () => {
      const { answer, cards, target } = setup();
      const release = hold();
      queuePut(answerOk('GOING', 1));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => {
        void answer(target(), 'NOT_GOING');
        last = answer(target(), 'GOING');
      });
      release();
      await act(async () => { await last; });

      expect(server$.puts).toHaveLength(1);
      expect(cards().m4?.response).toEqual(SHOWN('GOING', 1));
    });

    it('첫 응답이 실패해도 마지막 선택은 보내 본다 — 같은 버전으로', async () => {
      const { answer, cards, target } = setup();
      const release = hold();
      queuePut(failure(400, 'VALIDATION_FAILED'), answerOk('NOT_GOING', 1));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => { last = answer(target(), 'NOT_GOING'); });
      release();
      const message = await act(async () => last);

      expect(message).toBeNull();
      expect(server$.puts.map((put) => put.body)).toEqual([
        { status: 'GOING', expectedVersion: 0 },
        { status: 'NOT_GOING', expectedVersion: 0 },
      ]);
      expect(cards().m4?.response).toEqual(SHOWN('NOT_GOING', 1));
    });

    it('마지막 선택이 실패하면 첫 응답이 확정한 값으로 돌아가고 이유를 돌려준다', async () => {
      const { answer, cards, target } = setup();
      const release = hold();
      queuePut(answerOk('GOING', 1), failure(400, 'VALIDATION_FAILED'));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => { last = answer(target(), 'NOT_GOING'); });
      release();
      const message = await act(async () => last);

      expect(message).toEqual(expect.any(String));
      for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]?.response).toEqual(SHOWN('GOING', 1));
    });

    it('첫 응답이 낡은 버전이라 거절되면 서버의 지금 버전으로 마지막 선택을 보낸다', async () => {
      const { answer, cards, target } = setup();
      const release = hold();
      queuePut(failure(409, 'VERSION_CONFLICT'), answerOk('NOT_GOING', 4));
      setDetail(ok({ id: 'schedule-1', state: 'SCHEDULED', rsvpDeadlineAt: '2099-01-01T00:00:00.000Z', myAttendance: { status: 'GOING', version: 3, waitlistPosition: null } }));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => { last = answer(target(), 'NOT_GOING'); });
      release();
      await act(async () => { await last; });

      expect(server$.puts.map((put) => put.body)).toEqual([
        { status: 'GOING', expectedVersion: 0 },
        { status: 'NOT_GOING', expectedVersion: 3 },
      ]);
      expect(cards().m4?.response).toEqual(SHOWN('NOT_GOING', 4));
    });

    it('안내 창이 따로 뜨는 거절이면 이어서 누른 선택도 보내지 않고 카드를 되돌린다', async () => {
      const { answer, cards, target } = setup(answered('NOT_GOING', 2));
      const release = hold();
      queuePut(failure(403, 'ACTIVITY_PROFILE_REQUIRED'));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => { last = answer(target(), 'NOT_GOING'); });
      release();
      const message = await act(async () => last);

      expect(message).toBeNull();
      expect(server$.puts).toHaveLength(1);
      for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]?.response).toEqual(SHOWN('NOT_GOING', 2));
    });

    it('거절된 사이 마감이 지난 것으로 확인되면 마지막 선택은 보내지 않는다', async () => {
      const { answer, cards, target } = setup();
      const release = hold();
      queuePut(failure(409, 'RSVP_DEADLINE_PASSED'));
      setDetail(ok({ id: 'schedule-1', state: 'SCHEDULED', rsvpDeadlineAt: '2026-12-20T00:00:00.000Z', myAttendance: null }));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => { last = answer(target(), 'NOT_GOING'); });
      release();
      await act(async () => { await last; });

      expect(server$.puts).toHaveLength(1);
      expect(cards().m4).toMatchObject({ open: false, response: null });
    });
  });

  describe('팀을 떠났거나 일정이 사라져 더는 답할 수 없을 때', () => {
    it.each([
      ['PERMISSION_DENIED', 403],
      ['NOT_FOUND_OR_ARCHIVED', 404],
    ] as const)('%s: 그 일정의 모든 카드(오래된 쪽 포함)에서 응답 칸이 사라지고, 방 메시지를 다시 읽게 한다', async (code, statusCode) => {
      const { client, answer, cards, target } = setup(answered('NOT_GOING', 2));
      setPut(failure(statusCode, code));

      const message = await act(async () => answer(target(), 'GOING'));

      expect(message).toEqual(expect.any(String));
      for (const id of ['m4', 'm2', 'm1']) expect(cards()[id]).toBeNull();
      // Another schedule's card in the same room keeps its buttons.
      expect(cards().m3).toMatchObject({ open: true });
      expect(client.getQueryState(PAGES_KEY)?.isInvalidated).toBe(true);
      // Nothing to re-read: the answer is not coming back.
      expect(server$.detailReads).toBe(0);
    });

    it('나가는 중에 이어서 누른 선택도 보내지 않는다', async () => {
      const { answer, cards, target } = setup();
      let release: () => void = () => undefined;
      server$.put.hold = new Promise((resolve) => { release = resolve; });
      setPut(failure(403, 'PERMISSION_DENIED'));

      act(() => { void answer(target(), 'GOING'); });
      await waitFor(() => expect(server$.puts).toHaveLength(1));
      let last: Promise<string | null> = Promise.resolve(null);
      act(() => { last = answer(target(), 'NOT_GOING'); });
      release();
      await act(async () => { await last; });

      expect(server$.puts).toHaveLength(1);
      expect(cards().m4).toBeNull();
    });
  });
});
