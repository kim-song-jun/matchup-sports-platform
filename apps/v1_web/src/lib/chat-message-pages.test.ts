import { describe, expect, it } from 'vitest';
import { chatShareCardFixture, chatShareRsvpFixture } from '@/test/msw/chat-share-cards';
import type { V1ChatMessage, V1ChatShareRsvp } from '@/types/api';
import {
  applyOlderChatReceipts,
  catchUpNewestChatPage,
  CHAT_RECEIPTS_LIMIT,
  type ChatCaughtUp,
  rereadChatPages,
  compareChatMessages,
  flattenChatPages,
  insertIntoNewestChatPage,
  joinNewestChatPage,
  newestChatPageMeetsCache,
  olderChatPageCursor,
  olderChatPageFromCache,
  patchChatScheduleRsvp,
  type ChatMessagePage,
  type ChatMessagePages,
} from './chat-message-pages';

function msg(messageId: string, minute: number): V1ChatMessage {
  return {
    messageId,
    sender: { userId: 'user-b', displayName: '비', profileImageUrl: null },
    content: messageId,
    status: 'sent',
    sentAt: `2026-12-20T10:${String(minute).padStart(2, '0')}:00.000Z`,
    mine: false,
  };
}

/** A server page: newest first, `hasNext` when older messages remain, cursor = its oldest message. */
function page(items: V1ChatMessage[], hasNext: boolean): ChatMessagePage {
  const nextCursor = hasNext ? items.at(-1)?.messageId ?? null : null;
  return { items, nextCursor, pageInfo: { hasNext, nextCursor } };
}

function pages(...loaded: ChatMessagePage[]): ChatMessagePages {
  return { pages: loaded, pageParams: loaded.map((_, index) => (index === 0 ? null : loaded[index - 1].pageInfo?.nextCursor ?? null)) };
}

const ids = (items: V1ChatMessage[] | undefined) => items?.map((item) => item.messageId);

describe('flattenChatPages', () => {
  it('lists every loaded page oldest first, each message once', () => {
    const data = pages(page([msg('m5', 5), msg('m4', 4)], true), page([msg('m4', 4), msg('m3', 3), msg('m2', 2)], false));

    expect(ids(flattenChatPages(data))).toEqual(['m2', 'm3', 'm4', 'm5']);
  });
});

describe('olderChatPageCursor', () => {
  it('continues from the oldest message while the server has more, and stops at the beginning', () => {
    expect(olderChatPageCursor(page([msg('m2', 2), msg('m1', 1)], true))).toBe('m1');
    expect(olderChatPageCursor(page([msg('m2', 2), msg('m1', 1)], false))).toBeUndefined();
  });
});

describe('olderChatPageFromCache', () => {
  // Loaded: newest page m9..m7, then m6..m4, then m3..m1 (the beginning).
  const loaded = pages(
    page([msg('m9', 9), msg('m8', 8), msg('m7', 7)], true),
    page([msg('m6', 6), msg('m5', 5), msg('m4', 4)], true),
    page([msg('m3', 3), msg('m2', 2), msg('m1', 1)], false),
  );

  it('cuts the rest of the cursor page together with the next page, so a refetch keeps every loaded message', () => {
    // Two new messages pushed the newest page to m11..m9: the cursor m9 sits inside the old newest page.
    const second = olderChatPageFromCache(loaded, 'm9');
    expect(ids(second?.items)).toEqual(['m8', 'm7', 'm6', 'm5', 'm4']);
    expect(second?.pageInfo).toEqual({ hasNext: true, nextCursor: 'm4' });

    const third = olderChatPageFromCache(loaded, 'm4');
    expect(ids(third?.items)).toEqual(['m3', 'm2', 'm1']);
    expect(third?.pageInfo).toEqual({ hasNext: false, nextCursor: null });
  });

  it('serves the rest of the last page with its own end of history', () => {
    expect(ids(olderChatPageFromCache(loaded, 'm2')?.items)).toEqual(['m1']);
    expect(olderChatPageFromCache(loaded, 'm2')?.pageInfo?.hasNext).toBe(false);
  });

  it('has nothing to serve for the oldest loaded message or an unknown cursor — those go to the server', () => {
    expect(olderChatPageFromCache(pages(page([msg('m2', 2), msg('m1', 1)], true)), 'm1')).toBeNull();
    expect(olderChatPageFromCache(loaded, 'gone')).toBeNull();
    expect(olderChatPageFromCache(undefined, 'm9')).toBeNull();
  });
});

describe('insertIntoNewestChatPage', () => {
  it('places a live message in server order, ties broken by id, and never twice', () => {
    const data = pages(page([msg('m3', 3), msg('m1', 1)], false));

    const once = insertIntoNewestChatPage(data, msg('m2', 2));
    expect(ids(once?.data.pages[0].items)).toEqual(['m3', 'm2', 'm1']);
    expect(once?.inserted).toBe(true);

    const tie = insertIntoNewestChatPage(once!.data, msg('m2b', 2));
    expect(ids(tie?.data.pages[0].items)).toEqual(['m3', 'm2b', 'm2', 'm1']);

    const again = insertIntoNewestChatPage(tie!.data, msg('m2', 2));
    expect(again).toEqual({ data: tie!.data, inserted: false });
  });

  it('grows the newest page instead of trimming it, leaving older pages as they are', () => {
    const older = page([msg('m2', 2), msg('m1', 1)], false);
    const data = pages(page([msg('m4', 4), msg('m3', 3)], true), older);

    const result = insertIntoNewestChatPage(data, msg('m5', 5));
    expect(ids(result?.data.pages[0].items)).toEqual(['m5', 'm4', 'm3']);
    expect(result?.data.pages[0].pageInfo).toEqual({ hasNext: true, nextCursor: 'm3' });
    expect(result?.data.pages[1]).toBe(older);
  });

  it('refuses a message older than the newest page while history continues — its page is unknown', () => {
    const data = pages(page([msg('m4', 4), msg('m3', 3)], true), page([msg('m2', 2), msg('m1', 1)], false));
    expect(insertIntoNewestChatPage(data, msg('late', 2))).toBeNull();
    expect(insertIntoNewestChatPage(pages(page([msg('m4', 4), msg('m3', 3)], true)), msg('late', 2))).toBeNull();
  });

  it('puts an older message at the end when the newest page is the whole room', () => {
    const data = pages(page([msg('m4', 4), msg('m3', 3)], false));
    expect(ids(insertIntoNewestChatPage(data, msg('late', 2))?.data.pages[0].items)).toEqual(['m4', 'm3', 'late']);
  });
});

describe('newestChatPageMeetsCache / joinNewestChatPage', () => {
  const loaded = pages(page([msg('m5', 5), msg('m4', 4)], true), page([msg('m3', 3), msg('m2', 2)], true));

  it('meets the cache when the fresh page reaches the loaded newest message or is the whole room', () => {
    expect(newestChatPageMeetsCache(loaded, page([msg('m6', 6), msg('m5', 5)], true))).toBe(true);
    expect(newestChatPageMeetsCache(loaded, page([msg('m7', 7)], false))).toBe(true);
    expect(newestChatPageMeetsCache(undefined, page([msg('m9', 9)], true))).toBe(true);
    expect(newestChatPageMeetsCache(loaded, page([msg('m8', 8), msg('m7', 7)], true))).toBe(false);
  });

  it('joins fresh, gap and the previous newest page in server order, the fresh copy winning, the cursor unchanged', () => {
    const freshM8 = { ...msg('m8', 8), unreadCount: 0 };
    const staleM8 = { ...msg('m8', 8), unreadCount: 2 };
    const joined = joinNewestChatPage(loaded, page([msg('m9', 9), freshM8], true), [msg('m6', 6), msg('m7', 7), staleM8, msg('m9', 9)]);

    expect(ids(joined.items)).toEqual(['m9', 'm8', 'm7', 'm6', 'm5', 'm4']);
    expect(joined.items[1]).toBe(freshM8);
    expect(joined.pageInfo).toEqual(loaded.pages[0].pageInfo);
    expect(olderChatPageCursor(joined)).toBe('m4');
  });

  it('takes the fresh page\'s block version, keeping the previous one only when the fresh read had none', () => {
    const versioned = pages({ ...loaded.pages[0], safetyVersion: '0.0' }, ...loaded.pages.slice(1));
    expect(joinNewestChatPage(versioned, { ...page([msg('m9', 9)], true), safetyVersion: '0.0' }, []).safetyVersion).toBe('0.0');
    expect(joinNewestChatPage(versioned, page([msg('m9', 9)], true), []).safetyVersion).toBe('0.0');
    expect(joinNewestChatPage(loaded, { ...page([msg('m9', 9)], true), safetyVersion: '2.5' }, []).safetyVersion).toBe('2.5');
  });
});

describe('compareChatMessages', () => {
  it('orders by sent time, then by id', () => {
    expect(compareChatMessages(msg('a', 1), msg('b', 2))).toBeLessThan(0);
    expect(compareChatMessages(msg('b', 1), msg('a', 1))).toBeGreaterThan(0);
    expect(compareChatMessages(msg('a', 1), msg('a', 1))).toBe(0);
  });
});

describe('catchUpNewestChatPage', () => {
  /** The caught-up page; fails the test on null or a safety reset. */
  const caughtUpPage = (result: ChatCaughtUp | 'safety-changed' | null): ChatMessagePage => {
    if (result === null || result === 'safety-changed') throw new Error(`expected a page, got ${result}`);
    return result.newest;
  };
  const mine = (messageId: string, minute: number, unreadCount: number): V1ChatMessage => ({ ...msg(messageId, minute), mine: true, unreadCount });

  it('gives way to a full read when the room is empty or an asked-for receipts answer is missing', async () => {
    const read = async () => page([msg('m3', 3)], false);
    expect(await catchUpNewestChatPage(pages(page([], false)), read, 3)).toBeNull();
    expect(await catchUpNewestChatPage(pages(page([mine('m2', 2, 1), msg('m1', 1)], false)), read, 3)).toBeNull();
  });

  it('gives way to a full read when receipts leave out a loaded own message (the server caps them), not a system line', async () => {
    const loaded = pages(page([msg('m4', 4), mine('m3', 3, 1), { ...mine('m2', 2, 0), messageType: 'system' }, mine('m1', 1, 1)], false));
    const answer = (receipts: Array<{ messageId: string; unreadCount: number }>) => async () => ({ ...page([], false), receipts });
    expect(await catchUpNewestChatPage(loaded, answer([{ messageId: 'm3', unreadCount: 0 }]), 3)).toBeNull();
    const caughtUp = caughtUpPage(await catchUpNewestChatPage(loaded, answer([{ messageId: 'm3', unreadCount: 0 }, { messageId: 'm1', unreadCount: 0 }]), 3));
    expect(caughtUp.items.map((item) => [item.messageId, item.unreadCount])).toEqual([['m4', undefined], ['m3', 0], ['m2', 0], ['m1', 0]]);
  });

  it('asks receipts from the oldest own message, read ones included, and sets counts on messages it already holds', async () => {
    const loaded = pages(page([msg('m4', 4), mine('m3', 3, 1), mine('m2', 2, 2), mine('m1', 1, 0)], false));
    const asked: unknown[] = [];
    const caughtUp = caughtUpPage(await catchUpNewestChatPage(loaded, async (params) => {
      asked.push(params);
      // m1 was read by everyone, until someone joined a room that shows its whole history.
      return { ...page([msg('m5', 5)], false), receipts: [{ messageId: 'm3', unreadCount: 0 }, { messageId: 'm2', unreadCount: 1 }, { messageId: 'm1', unreadCount: 1 }] };
    }, 3));
    expect(asked).toEqual([{ limit: 3, cursor: 'm4', direction: 'after', receiptsFrom: 'm1' }]);
    expect(caughtUp.items.map((item) => [item.messageId, item.unreadCount])).toEqual([
      ['m5', undefined], ['m4', undefined], ['m3', 0], ['m2', 1], ['m1', 1],
    ]);
    expect(caughtUp.pageInfo).toEqual(loaded.pages[0].pageInfo);
  });

  it('asks receipts from the oldest own message on any loaded page and hands the older pages\' counts back', async () => {
    const loaded = pages(
      page([msg('m6', 6), mine('m5', 5, 1)], true),
      page([msg('m4', 4), mine('m3', 3, 2)], true),
      page([mine('m2', 2, 2), msg('m1', 1)], false),
    );
    const asked: unknown[] = [];
    const result = await catchUpNewestChatPage(loaded, async (params) => {
      asked.push(params);
      return { ...page([], false), receipts: [{ messageId: 'm5', unreadCount: 0 }, { messageId: 'm3', unreadCount: 0 }, { messageId: 'm2', unreadCount: 1 }] };
    }, 3);
    expect(asked).toEqual([{ limit: 3, cursor: 'm6', direction: 'after', receiptsFrom: 'm2' }]);
    if (result === null || result === 'safety-changed') throw new Error(`expected a catch-up, got ${result}`);
    expect(result.receipts).toEqual([{ messageId: 'm5', unreadCount: 0 }, { messageId: 'm3', unreadCount: 0 }, { messageId: 'm2', unreadCount: 1 }]);
    expect(result.newest.items.map((item) => [item.messageId, item.unreadCount])).toEqual([['m6', undefined], ['m5', 0]]);
  });

  it('gives way to a full read when receipts leave out an own message on an older page', async () => {
    const loaded = pages(page([msg('m4', 4), mine('m3', 3, 1)], true), page([mine('m2', 2, 1), msg('m1', 1)], false));
    const answer = (messageIds: string[]) => async () => ({ ...page([], false), receipts: messageIds.map((messageId) => ({ messageId, unreadCount: 0 })) });
    expect(await catchUpNewestChatPage(loaded, answer(['m3']), 3)).toBeNull();
    expect(await catchUpNewestChatPage(loaded, answer(['m3', 'm2']), 3)).not.toBeNull();
  });

  it('asks only for the newest own messages the API can return at once, wherever they are loaded', async () => {
    const own = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => mine(`m${String(to - index).padStart(3, '0')}`, 0, 1));
    const loaded = pages(page(own(151, 250), true), page(own(1, 150), false));
    const asked: Array<{ receiptsFrom?: string }> = [];
    await catchUpNewestChatPage(loaded, async (params) => {
      asked.push(params);
      return { ...page([], false), receipts: [] };
    }, 3);
    expect(CHAT_RECEIPTS_LIMIT).toBe(100);
    expect(asked[0].receiptsFrom).toBe('m151');
  });

  it('reports a changed safety version instead of appending, and carries an unchanged one', async () => {
    const loaded = pages({ ...page([msg('m2', 2), msg('m1', 1)], false), safetyVersion: '0.0' });
    const answer = (safetyVersion: string | undefined) => async () => ({ ...page([msg('m3', 3)], false), safetyVersion });
    expect(await catchUpNewestChatPage(loaded, answer('1.1700000000000'), 3)).toBe('safety-changed');
    expect(caughtUpPage(await catchUpNewestChatPage(loaded, answer('0.0'), 3)).safetyVersion).toBe('0.0');
    // An answer without one (an older API) is no evidence of a change.
    expect(caughtUpPage(await catchUpNewestChatPage(loaded, answer(undefined), 3)).safetyVersion).toBe('0.0');
  });
});

describe('applyOlderChatReceipts', () => {
  const mine = (messageId: string, minute: number, unreadCount: number): V1ChatMessage => ({ ...msg(messageId, minute), mine: true, unreadCount });
  const loaded = () => pages(page([mine('m4', 4, 1), msg('m3', 3)], true), page([mine('m2', 2, 2), mine('m1', 1, 0)], false));

  it('sets the counts the receipts name on the pages after the newest, leaving the newest page and other messages as they are', () => {
    const before = loaded();

    const after = applyOlderChatReceipts(before, [{ messageId: 'm2', unreadCount: 0 }, { messageId: 'm1', unreadCount: 1 }, { messageId: 'm4', unreadCount: 0 }]);

    expect(after.pages[1].items.map((item) => item.unreadCount)).toEqual([0, 1]);
    expect(after.pages[0]).toBe(before.pages[0]);
    expect(after.pages[1].pageInfo).toBe(before.pages[1].pageInfo);
    expect(after.pageParams).toBe(before.pageParams);
  });

  it('returns the same data when no count differs, so a subscriber is not woken for nothing', () => {
    const before = loaded();

    expect(applyOlderChatReceipts(before, [{ messageId: 'm2', unreadCount: 2 }, { messageId: 'm9', unreadCount: 0 }])).toBe(before);
    expect(applyOlderChatReceipts(before, [])).toBe(before);
  });
});

describe('rereadChatPages', () => {
  it('reports a changed safety version from the newest page instead of rebuilding the pages', async () => {
    const loaded = pages({ ...page([msg('m2', 2), msg('m1', 1)], false), safetyVersion: '0.0' });
    const read = async () => ({ ...page([msg('m2', 2), msg('m1', 1)], false), safetyVersion: '1.5' });
    expect(await rereadChatPages(loaded, read, 2)).toBe('safety-changed');
  });
});

describe('patchChatScheduleRsvp', () => {
  const withCard = (messageId: string, scheduleId: string, rsvp: V1ChatShareRsvp | null): V1ChatMessage => ({
    ...msg(messageId, 1),
    messageType: 'share',
    shareCard: chatShareCardFixture('team_schedule', 'scheduled', { targetId: scheduleId, rsvp }),
  });
  const open = chatShareRsvpFixture();
  const data = (): ChatMessagePages => ({
    pageParams: [null, 'a'],
    pages: [page([withCard('c', 'schedule-1', open), withCard('b', 'schedule-2', open)], true), page([withCard('a', 'schedule-1', open), msg('z', 0)], false)],
  });
  const answered = { ...open, response: { status: 'GOING' as const, version: 1, waitlistPosition: null } };

  it('그 일정의 카드만 모든 쪽에서 고치고, 다른 일정·글 메시지·옛 쪽은 그대로 둔다', () => {
    const before = data();

    const after = patchChatScheduleRsvp(before, 'schedule-1', () => answered);

    expect(after.pages.flatMap((p) => p.items).map((item) => [item.messageId, item.shareCard?.rsvp?.response?.status ?? null])).toEqual([['c', 'GOING'], ['b', null], ['a', 'GOING'], ['z', null]]);
    expect(after.pages[0].items[1]).toBe(before.pages[0].items[1]);
    expect(after.pages[1].items[1]).toBe(before.pages[1].items[1]);
    expect(after.pageParams).toBe(before.pageParams);
  });

  it('null 을 돌려주면 그 일정의 카드에서 응답 칸이 모든 쪽에서 사라진다', () => {
    const after = patchChatScheduleRsvp(data(), 'schedule-1', () => null);

    expect(after.pages.flatMap((p) => p.items).map((item) => [item.messageId, Boolean(item.shareCard?.rsvp)])).toEqual([
      ['c', false], ['b', true], ['a', false], ['z', false],
    ]);
  });

  it('응답 칸이 없는 카드(팀 방이 아닌 곳)는 건드리지 않는다', () => {
    const before: ChatMessagePages = { pageParams: [null], pages: [page([withCard('c', 'schedule-1', null)], false)] };

    expect(patchChatScheduleRsvp(before, 'schedule-1', () => answered)).toBe(before);
  });

  it('바뀐 것이 없으면 같은 데이터를 돌려줘 구독자를 깨우지 않는다', () => {
    const before = data();

    expect(patchChatScheduleRsvp(before, 'schedule-1', (rsvp) => rsvp)).toBe(before);
    expect(patchChatScheduleRsvp(before, 'schedule-9', () => answered)).toBe(before);
  });
});
