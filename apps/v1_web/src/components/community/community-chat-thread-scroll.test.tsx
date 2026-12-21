import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_MESSAGE_MAX_LENGTH } from './chat-message-limit';
import { ChatRoomPageView } from './community-page';
import type { ChatListViewModel, ChatRoomViewModel } from './community.types';
import { CHAT_VIRTUALIZE_AFTER } from './use-chat-thread-virtual';

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat/room-1',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

/*
 * jsdom does no layout. This stacks the thread's direct children — messages 100px, every other row 40px — in a
 * 400px-tall scroll box, so scrollTop, scrollHeight and getBoundingClientRect answer like a browser's. A virtual list
 * is as tall as its style says and places each row at its translateY, a message row 100px and a date row 40px.
 */
const VIEWPORT = 400;
const scrollTops = new WeakMap<Element, number>();
const isThread = (element: Element) => element.classList.contains('tm-chat-thread');
const isVirtualList = (element: Element) => element.classList.contains('tm-chat-virtual-list');
/** Messages that grew after they were drawn (a photo loaded), by id. */
const grown = new Map<string, number>();
const rowHeight = (row: Element) => {
  if (isVirtualList(row)) return parseFloat((row as HTMLElement).style.height) || 0;
  const message = row.hasAttribute('data-chat-item') ? row : row.querySelector(':scope > [data-chat-item]');
  return message ? grown.get(message.getAttribute('data-chat-item') ?? '') ?? 100 : 40;
};
const translateY = (row: Element) => Number(/translateY\((-?[\d.]+)px\)/.exec((row as HTMLElement).style.transform)?.[1] ?? 0);
function contentHeight(thread: Element) {
  return [...thread.children].reduce((sum, row) => sum + rowHeight(row), 0);
}
function scrollTopOf(thread: Element) {
  return Math.min(scrollTops.get(thread) ?? 0, Math.max(0, contentHeight(thread) - VIEWPORT));
}
const saved = {
  scrollTop: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'),
  scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight'),
  clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight'),
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'),
  rect: Element.prototype.getBoundingClientRect,
  scrollTo: Element.prototype.scrollTo,
};
function installLayout() {
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) { return isThread(this) ? scrollTopOf(this) : 0; },
    // Like a browser, a position past the end is clamped when it is set, not later when the content grows.
    set(this: Element, value: number) { if (isThread(this)) scrollTops.set(this, Math.min(Math.max(0, value), Math.max(0, contentHeight(this) - VIEWPORT))); },
  });
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) { return isThread(this) ? contentHeight(this) : 0; },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) { return isThread(this) ? VIEWPORT : 0; },
  });
  Element.prototype.getBoundingClientRect = function rect(this: Element) {
    const parent = this.parentElement;
    let top = 0;
    let height = 0;
    if (isThread(this)) {
      height = VIEWPORT;
    } else if (parent && isThread(parent)) {
      for (const row of parent.children) {
        if (row === this) break;
        top += rowHeight(row);
      }
      top -= scrollTopOf(parent);
      height = rowHeight(this);
    } else if (parent && isVirtualList(parent)) {
      top = parent.getBoundingClientRect().top + translateY(this);
      height = rowHeight(this);
    } else if (parent?.classList.contains('tm-chat-virtual-row')) {
      ({ top, height } = parent.getBoundingClientRect());
    }
    return { top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
  // The virtualizer measures rows by offsetHeight.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) { return this.getBoundingClientRect().height; },
  });
  // The virtualizer scrolls with scrollTo({ top }).
  Element.prototype.scrollTo = function scrollTo(this: Element, options?: ScrollToOptions | number) {
    if (typeof options === 'object' && typeof options.top === 'number') this.scrollTop = options.top;
  } as Element['scrollTo'];
}
function removeLayout() {
  for (const [key, descriptor] of [['scrollTop', saved.scrollTop], ['scrollHeight', saved.scrollHeight], ['clientHeight', saved.clientHeight]] as const) {
    if (descriptor) Object.defineProperty(Element.prototype, key, descriptor);
  }
  Element.prototype.getBoundingClientRect = saved.rect;
  Element.prototype.scrollTo = saved.scrollTo;
  if (saved.offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', saved.offsetHeight);
}

// jsdom has no ResizeObserver: this one reports a size change of an element when the test says it changed.
type ObserverEntry = { targets: Set<Element>; run: (target: Element) => void };
const observers = new Set<ObserverEntry>();
function installResizeObserver() {
  observers.clear();
  vi.stubGlobal('ResizeObserver', class {
    private readonly entry: ObserverEntry;
    constructor(callback: ResizeObserverCallback) {
      this.entry = {
        targets: new Set(),
        run: (target) => {
          const { height } = target.getBoundingClientRect();
          const size = [{ blockSize: height, inlineSize: 0 }];
          callback([{ target, borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size, contentRect: target.getBoundingClientRect() }], this as unknown as ResizeObserver);
        },
      };
      observers.add(this.entry);
    }
    observe(target: Element) { this.entry.targets.add(target); }
    unobserve(target: Element) { this.entry.targets.delete(target); }
    disconnect() { observers.delete(this.entry); }
  });
}
const resized = (element: Element | null | undefined) => act(() => {
  for (const observer of observers) if (element && observer.targets.has(element)) observer.run(element);
});

beforeEach(() => {
  installLayout();
  // Instant jumps, as with reduced motion; jsdom has no smooth scrolling either.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion'), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});
afterEach(() => {
  cleanup();
  grown.clear();
  removeLayout();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const list: ChatListViewModel = { categories: [{ label: '전체', active: true }], pinnedRooms: [], rooms: [], status: 'ready' };
type Message = ChatRoomViewModel['messages'][number];
function messages(from: number, to: number, who: Message['who'] = 'other'): Message[] {
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const n = from + index;
    return { id: `m${String(n).padStart(3, '0')}`, who, senderId: who === 'me' ? 'user-a' : 'user-b', label: '비', body: `대화 ${n}`, sentAt: new Date(Date.UTC(2026, 11, 20, 3, n)).toISOString() };
  });
}
function model(items: Message[], extra: Partial<ChatRoomViewModel> = {}): ChatRoomViewModel {
  return {
    title: '테스트 방',
    context: { title: '연습 경기', sub: '7월 26일', href: '/matches/m-1', typeLabel: '개인매치', linkLabel: null },
    messages: items,
    status: 'ready',
    olderHistory: { status: 'more', startNotice: '대화의 처음이에요', onLoadOlder: () => {} },
    ...extra,
  };
}

function renderRoom(initial: ChatRoomViewModel) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><ChatRoomPageView listModel={list} model={initial} roomId="room-1" /></QueryClientProvider>);
  const thread = document.querySelector('.tm-chat-thread') as HTMLElement;
  return {
    thread,
    update(next: ChatRoomViewModel) {
      view.rerender(<QueryClientProvider client={client}><ChatRoomPageView listModel={list} model={next} roomId="room-1" /></QueryClientProvider>);
    },
    /** The viewer scrolls to this position. */
    scrollTo(top: number) {
      act(() => {
        thread.scrollTop = top;
        fireEvent.scroll(thread);
      });
    },
    bottom: () => contentHeight(thread) - VIEWPORT,
    /** Where a message is drawn, relative to the top of the thread's box. */
    topOf: (id: string) => (thread.querySelector(`[data-chat-item="${id}"]`) as HTMLElement).getBoundingClientRect().top,
  };
}

describe('채팅 스레드 스크롤', () => {
  it('처음에는 맨 아래에서 시작하고, 맨 아래에 있으면 새 메시지를 따라간다', () => {
    const room = renderRoom(model(messages(1, 20)));
    expect(room.thread.scrollTop).toBe(room.bottom());

    room.update(model(messages(1, 21)));

    expect(room.thread.scrollTop).toBe(room.bottom());
    expect(screen.queryByRole('button', { name: /새 메시지/ })).not.toBeInTheDocument();
  });

  it('이전 대화가 위에 붙어도 보고 있던 말풍선은 같은 자리에 머문다', async () => {
    const room = renderRoom(model(messages(31, 60)));
    // Near the top: m033 is the first message in view, 30px below the top edge.
    room.scrollTo(240);
    const before = room.topOf('m034');

    room.update(model(messages(31, 60), { olderHistory: { status: 'loading', startNotice: '대화의 처음이에요', onLoadOlder: () => {} } }));
    room.update(model(messages(1, 60)));

    expect(room.topOf('m034')).toBe(before);
    expect(room.thread.scrollTop).toBe(240 + 30 * 100);
    expect(await screen.findByText('이전 메시지 30개를 불러왔어요')).toHaveAttribute('role', 'status');
  });

  it('같은 안내가 다시 나와도 상태 영역을 한 번 비웠다가 채워 화면 낭독기가 다시 읽는다', () => {
    vi.useFakeTimers();
    const loading = { status: 'loading' as const, startNotice: '대화의 처음이에요', onLoadOlder: () => {} };
    const room = renderRoom(model(messages(61, 90)));
    const status = () => document.querySelector('.sr-only[role="status"]');
    room.scrollTo(240);
    room.update(model(messages(61, 90), { olderHistory: loading }));
    room.update(model(messages(31, 90)));
    act(() => { vi.advanceTimersByTime(16); });
    expect(status()).toHaveTextContent('이전 메시지 30개를 불러왔어요');

    room.update(model(messages(31, 90), { olderHistory: loading }));
    room.update(model(messages(1, 90)));

    expect(status()).toHaveTextContent(/^$/);
    act(() => { vi.advanceTimersByTime(16); });
    expect(status()).toHaveTextContent('이전 메시지 30개를 불러왔어요');
  });

  it('서버 메시지가 없는 방에서 보내는 중인 내 말풍선 앞에 상대 메시지가 와도 「이전 메시지」로 세지 않는다', () => {
    vi.useFakeTimers();
    const pending: Message = { ...messages(2, 2, 'me')[0], id: 'client-1', delivery: 'sending' };
    const room = renderRoom(model([pending]));

    room.update(model([...messages(1, 1), pending]));
    act(() => { vi.advanceTimersByTime(2000); });

    expect(screen.queryByText(/이전 메시지/)).not.toBeInTheDocument();
  });

  it('맨 아래로 부드럽게 가는 중에 키보드·스크롤바로 움직이면 따라가기를 멈춘다', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    }));
    for (const input of ['keydown', 'pointerdown'] as const) {
      const room = renderRoom(model(messages(1, 20)));
      // A smooth scroll that the test, like a browser mid-animation, has not finished.
      const smooth = vi.fn();
      room.thread.scrollTo = smooth;
      room.scrollTo(300);
      fireEvent.click(screen.getByRole('button', { name: '맨 아래로' }));
      expect(smooth).toHaveBeenCalledWith({ top: room.thread.scrollHeight, behavior: 'smooth' });
      expect(screen.queryByRole('button', { name: '맨 아래로' })).not.toBeInTheDocument();

      if (input === 'keydown') fireEvent.keyDown(room.thread, { key: 'PageUp' });
      else fireEvent.pointerDown(room.thread);
      room.scrollTo(200);

      expect(screen.getByRole('button', { name: '맨 아래로' })).toBeInTheDocument();
      room.update(model(messages(1, 21)));
      expect(room.thread.scrollTop).toBe(200);
      cleanup();
    }
  });

  it('위에서 읽는 중이면 새 메시지가 와도 끌려 내려가지 않고 「새 메시지 N개」를 띄우며, 누르면 맨 아래로 간다', () => {
    vi.useFakeTimers();
    const room = renderRoom(model(messages(1, 20)));
    room.scrollTo(500);
    const jump = screen.getByRole('button', { name: '맨 아래로' });
    expect(jump).toBeInTheDocument();

    room.update(model(messages(1, 21)));
    room.update(model([...messages(1, 21), ...messages(22, 22, 'me'), ...messages(23, 23)]));

    expect(room.thread.scrollTop).toBe(500);
    // My own message from another device is not "new" to me.
    expect(screen.getByRole('button', { name: '새 메시지 2개' })).toBeInTheDocument();
    expect(screen.queryByText('새 메시지 2개', { selector: '[role="status"]' })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(2000); });
    // The live region fills a frame after it is emptied.
    act(() => { vi.advanceTimersByTime(16); });
    expect(screen.getByText('새 메시지 2개', { selector: '[role="status"]' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '새 메시지 2개' }));

    expect(room.thread.scrollTop).toBe(room.bottom());
    expect(screen.queryByRole('button', { name: /새 메시지|맨 아래로/ })).not.toBeInTheDocument();
  });

  it('위에서 읽다가 내가 보내면 맨 아래로 가고, 그 메시지도 따라간다', () => {
    const onSend = vi.fn();
    const room = renderRoom(model(messages(1, 20), { draft: '안녕하세요', onSend }));
    room.scrollTo(300);

    fireEvent.keyDown(screen.getByRole('textbox', { name: '메시지 입력' }), { key: 'Enter' });

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(room.thread.scrollTop).toBe(room.bottom());
    room.update(model([...messages(1, 20), ...messages(21, 21, 'me')], { draft: '', onSend }));
    expect(room.thread.scrollTop).toBe(room.bottom());
  });

  it('글자 수를 넘긴 글은 보내지 않으니, 위에서 읽던 자리도 그대로 둔다', () => {
    const onSend = vi.fn();
    const room = renderRoom(model(messages(1, 20), { draft: '가'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1), onSend }));
    room.scrollTo(300);

    fireEvent.keyDown(screen.getByRole('textbox', { name: '메시지 입력' }), { key: 'Enter' });

    expect(room.thread.scrollTop).toBe(300);
  });

  it('스크롤하는 동안만 읽는 날짜를 띄우고, 멈추면 1.5초 뒤 감춘다', () => {
    vi.useFakeTimers();
    const room = renderRoom(model(messages(1, 20)));
    const chip = () => document.querySelector('.tm-chat-date-chip');

    room.scrollTo(700);

    expect(chip()).toHaveClass('is-visible');
    expect(chip()).toHaveAttribute('aria-hidden', 'true');
    act(() => { vi.advanceTimersByTime(1500); });
    expect(chip()).not.toHaveClass('is-visible');
  });
});

describe('많이 불러온 대화의 가상화', () => {
  const rendered = () => document.querySelectorAll('.tm-chat-thread [data-chat-item]').length;
  beforeEach(installResizeObserver);

  it(`${CHAT_VIRTUALIZE_AFTER}개까지는 전부 그리고, 넘으면 보이는 근처만 그린다`, () => {
    const room = renderRoom(model(messages(1, CHAT_VIRTUALIZE_AFTER)));
    expect(rendered()).toBe(CHAT_VIRTUALIZE_AFTER);
    expect(document.querySelector('.tm-chat-virtual-list')).toBeNull();

    room.update(model(messages(1, CHAT_VIRTUALIZE_AFTER + 1)));

    expect(document.querySelector('.tm-chat-virtual-list')).not.toBeNull();
    expect(rendered()).toBeGreaterThan(0);
    expect(rendered()).toBeLessThan(40);
    // Still at the bottom once the newest rows are measured, with the newest message drawn.
    act(() => { fireEvent.scroll(room.thread); });
    expect(room.thread.scrollTop).toBe(room.bottom());
    expect(room.topOf(`m${CHAT_VIRTUALIZE_AFTER + 1}`)).toBe(VIEWPORT - 100);

    // The newest message grows (its photo loads): the virtualizer re-measures it and the list grows; the thread's box
    // keeps its size, and the view stays at the bottom.
    const newest = `m${CHAT_VIRTUALIZE_AFTER + 1}`;
    grown.set(newest, 160);
    resized(document.querySelector(`[data-chat-item="${newest}"]`)?.parentElement);
    expect(room.thread.scrollTop).toBe(room.bottom());
    expect(room.topOf(newest)).toBe(VIEWPORT - 160);
    // The list grows inside the virtualizer's own ResizeObserver callback: observing it as well is a ResizeObserver loop.
    const list = document.querySelector('.tm-chat-virtual-list');
    expect([...observers].some((observer) => list && observer.targets.has(list))).toBe(false);
  }, 60_000);

  it('이전 대화가 붙어 가상화로 바뀌어도 보던 말풍선은 같은 자리에 머문다', () => {
    const room = renderRoom(model(messages(51, 350)));
    room.scrollTo(250);
    const before = room.topOf('m052');

    room.update(model(messages(1, 350)));
    // The browser reports the position this set with a scroll event.
    act(() => { fireEvent.scroll(room.thread); });

    expect(document.querySelector('.tm-chat-virtual-list')).not.toBeNull();
    expect(room.topOf('m052')).toBe(before);
    expect(rendered()).toBeLessThan(40);
  }, 60_000);

  it('가상화된 뒤에도 이전 대화가 더 붙으면 보던 말풍선을 지킨다', () => {
    const room = renderRoom(model(messages(101, 450)));
    room.scrollTo(3000);
    act(() => { fireEvent.scroll(room.thread); });
    const anchor = [...document.querySelectorAll<HTMLElement>('.tm-chat-thread [data-chat-item]')]
      .find((item) => item.getBoundingClientRect().bottom > 0)?.dataset.chatItem ?? '';
    const before = room.topOf(anchor);

    room.update(model(messages(51, 450)));
    act(() => { fireEvent.scroll(room.thread); });

    expect(room.topOf(anchor)).toBe(before);
  }, 60_000);

  // Messages here are 100px against a 64px estimate, so every row measured after the restore moves what is below it.
  const measureRows = () => {
    for (const row of document.querySelectorAll('.tm-chat-virtual-row')) resized(row);
  };
  const firstVisible = () => [...document.querySelectorAll<HTMLElement>('.tm-chat-thread [data-chat-item]')]
    .find((item) => item.getBoundingClientRect().bottom > 0)?.dataset.chatItem ?? '';
  /** The browser reports the position with a scroll event and the rows it then draws are measured, until nothing moves. */
  const settle = (room: ReturnType<typeof renderRoom>) => {
    for (let round = 0; round < 4; round += 1) {
      act(() => { fireEvent.scroll(room.thread); });
      measureRows();
    }
  };
  // The virtualizer treats the list as scrolling for 150ms after a scroll event; a page that arrives later is drawn
  // with its new rows measured on mount, before the thread restores its place.
  const scrollingEnds = () => act(() => new Promise((done) => { setTimeout(done, 200); }));

  it('가상화된 뒤 이전 대화가 연달아 붙고 새 줄이 그 뒤에 재져도, 보던 말풍선은 1px 안에서 머문다', async () => {
    const room = renderRoom(model(messages(151, 450)));
    room.scrollTo(30);
    settle(room);
    await scrollingEnds();
    const anchor = firstVisible();
    const before = room.topOf(anchor);

    room.update(model(messages(101, 450)));
    room.update(model(messages(51, 450)));
    settle(room);

    expect(Math.abs(room.topOf(anchor) - before)).toBeLessThanOrEqual(1);
  }, 60_000);

  it('다시 불러오기에 실패해 오류를 보여도, 남아 있는 많은 메시지는 가상화된 채로 그린다', () => {
    renderRoom(model(messages(1, 350), { status: 'error', emptyTitle: '메시지를 불러오지 못했어요' }));

    expect(screen.getByText('메시지를 불러오지 못했어요')).toBeInTheDocument();
    expect(document.querySelector('.tm-chat-virtual-list')).not.toBeNull();
    expect(rendered()).toBeLessThan(40);
  }, 60_000);

  it('가상 목록은 첫 줄의 종류(날짜·시스템)를 클래스로 달아, 위 줄과 여백이 겹치는 규칙을 고른다', () => {
    const room = renderRoom(model(messages(1, 350)));
    expect(document.querySelector('.tm-chat-virtual-list')).toHaveClass('starts-with-date');

    // A first message without a usable date has no date row: the system line is the list's first row.
    const [first, ...rest] = messages(1, 350);
    room.update(model([{ ...first, who: 'system', sentAt: '' }, ...rest]));
    expect(document.querySelector('.tm-chat-virtual-list')).toHaveClass('starts-with-system');
    expect(document.querySelector('.tm-chat-virtual-list')).not.toHaveClass('starts-with-date');
  }, 60_000);

  it('키보드 초점이 있는 말풍선은 스크롤로 멀어져도 그려 둬 초점을 잃지 않고, 초점이 떠나면 놓는다', () => {
    const room = renderRoom(model(messages(1, 350), { onMessageSafety: () => {} }));
    act(() => { fireEvent.scroll(room.thread); });
    const button = () => document.querySelector<HTMLElement>('[data-chat-item="m350"] button[aria-label="비 메시지 신고·차단"]');
    act(() => { button()?.focus(); });
    expect(document.activeElement).toBe(button());

    room.scrollTo(0);

    expect(document.querySelector('[data-chat-item="m001"]')).not.toBeNull();
    expect(button()).not.toBeNull();
    expect(document.activeElement).toBe(button());
    expect(rendered()).toBeLessThan(41);

    act(() => { room.thread.focus(); });
    room.scrollTo(300);
    room.scrollTo(0);

    expect(document.querySelector('[data-chat-item="m350"]')).toBeNull();
  }, 60_000);
});

describe('가상화 전 스레드의 말풍선 높이 변화', () => {
  beforeEach(installResizeObserver);
  const bubble = (id: string) => document.querySelector(`.tm-chat-thread > [data-chat-item="${id}"]`);
  // The thread picks up messages that arrive later through a MutationObserver, which reports after the current task.
  const arrived = () => act(async () => { await Promise.resolve(); });

  it('맨 아래에 있으면, 위쪽 말풍선의 사진이 뒤늦게 커져도 맨 아래에 머문다', () => {
    const room = renderRoom(model(messages(1, 20)));
    const before = room.bottom();
    expect(room.thread.scrollTop).toBe(before);

    grown.set('m010', 300);
    resized(bubble('m010'));

    expect(room.bottom()).toBe(before + 200);
    expect(room.thread.scrollTop).toBe(room.bottom());
  });

  it('나중에 도착한 말풍선의 사진이 커져도 맨 아래에 머문다', async () => {
    const room = renderRoom(model(messages(1, 20)));
    room.update(model(messages(1, 21)));
    await arrived();
    expect(room.thread.scrollTop).toBe(room.bottom());

    grown.set('m021', 260);
    resized(bubble('m021'));

    expect(room.thread.scrollTop).toBe(room.bottom());
  });

  it('위에서 읽는 중이면 아래쪽이 커져도 끌려 내려가지 않고, 읽던 말풍선 위가 커지면 그 말풍선을 같은 자리에 둔다', () => {
    const room = renderRoom(model(messages(1, 20)));
    room.scrollTo(500);
    const before = room.topOf('m007');

    grown.set('m018', 300);
    resized(bubble('m018'));
    expect(room.thread.scrollTop).toBe(500);
    expect(room.topOf('m007')).toBe(before);

    grown.set('m002', 260);
    resized(bubble('m002'));
    expect(room.thread.scrollTop).toBe(500 + 160);
    expect(room.topOf('m007')).toBe(before);
    expect(screen.getByRole('button', { name: '맨 아래로' })).toBeInTheDocument();
  });

  it('보내는 중이던 말풍선이 서버 메시지로 바뀌면, 사라진 말풍선은 더 관찰하지 않는다', async () => {
    const pending: Message = { ...messages(6, 6, 'me')[0], id: 'client-1', delivery: 'sending' };
    const room = renderRoom(model([...messages(1, 5), pending]));
    room.update(model([...messages(1, 5), messages(6, 6, 'me')[0]]));
    await arrived();

    const watched = [...observers].flatMap((observer) => [...observer.targets]);
    expect(watched.length).toBeGreaterThan(0);
    expect(watched.every((element) => element.isConnected)).toBe(true);
  });

  it('스레드가 닫히면 말풍선 관찰을 모두 거둔다', () => {
    renderRoom(model(messages(1, 20)));
    expect(observers.size).toBeGreaterThan(0);

    cleanup();

    expect(observers.size).toBe(0);
  });
});

describe('가상 목록 첫 줄의 위 간격', () => {
  // jsdom does not collapse margins: these pin the rule that makes the virtual list collapse like the normal thread.
  const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens = readFileSync(resolve(process.cwd(), 'src/app/tokens.css'), 'utf8');
  const declaration = (selector: string, property: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const block = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    return block.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`))?.[1].trim();
  };
  const px = (value: string | undefined) => {
    const token = value?.match(/^var\((--[\w-]+)\)$/)?.[1];
    const resolved = token ? tokens.match(new RegExp(`${token}:\\s*([^;]+);`))?.[1].trim() : value;
    return resolved?.endsWith('px') ? Number.parseFloat(resolved) : Number.NaN;
  };
  const marginTop = (selector: string) => {
    const margin = declaration(selector, 'margin')?.split(/\s+/)[0];
    return px(declaration(selector, 'margin-top') ?? margin);
  };

  it('목록이 첫 줄(날짜·시스템)의 위 여백을 그대로 갖고, 첫 줄 자신은 위 여백이 없다', () => {
    expect(marginTop('.tm-chat-virtual-list.starts-with-date')).toBe(marginTop('.tm-chat-date-divider'));
    expect(marginTop('.tm-chat-virtual-list.starts-with-system')).toBe(marginTop('.tm-chat-system-message'));
    expect(marginTop('.tm-chat-date-divider')).toBe(20);
    expect(marginTop('.tm-chat-system-message')).toBe(12);
    expect(declaration('.tm-chat-virtual-row.is-first > .tm-chat-date-divider,\n.tm-chat-virtual-row.is-first > .tm-chat-system-message', 'margin-top')).toBe('0');
  });
});

