import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatLayout from '@/app/chat/layout';
import { v1Keys } from '@/lib/query-keys';
import { chatMessagesPage } from '@/test/msw/handlers';
import type { V1ChatRoom, V1ChatRoomDetail } from '@/types/api';
import { ChatListPageClient, ChatRoomPageClient } from './community-api-clients';

const address = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/chat',
  useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock('@/lib/v1-socket', () => ({ getV1Socket: () => ({ on: vi.fn(), off: vi.fn(), emit: vi.fn() }) }));
// The layout's sign-in and member-access gates are not under test.
vi.mock('@/components/auth/require-auth', () => ({ RequireAuth: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/components/admin/member-access-chat-gate', () => ({ MemberAccessChatGate: ({ children }: { children: ReactNode }) => children }));
// The split screen with the room list beside the room (a desktop width).
vi.mock('@/hooks/use-media-query', async (importOriginal) => ({ ...(await importOriginal<object>()), useMediaQuery: () => true }));
vi.setConfig({ testTimeout: 15_000 });

const timestamp = '2026-12-22T00:00:00.000Z';
const listRoom = (roomId: string): V1ChatRoom => ({
  roomId, roomType: 'match', title: `방 ${roomId}`, status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: `m-${roomId}`, title: `방 ${roomId}`, route: `/matches/m-${roomId}` },
  linkedTargetCancelled: false, lastMessageAt: null, createdAt: '2026-12-01T00:00:00.000Z', lastMessage: null, unreadCount: 0, pinned: false, muted: false, mutedUntil: null, canLeave: true,
});
const detail: V1ChatRoomDetail = {
  roomId: 'open', roomType: 'match', title: '방 open', status: 'active', teamContact: null,
  linkedTarget: { type: 'match', id: 'm-open', title: '방 open', route: '/matches/m-open' },
  composer: { canSend: true, blockedReason: null }, canLeave: true, leaveBlockedReason: null,
  me: { participantId: 'p-1', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null }, participants: [],
};
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp });

const server = setupServer(
  http.get('*/api/v1/chat/rooms/open', () => ok(detail)),
  http.get('*/api/v1/chat/rooms/open/messages', ({ request }) => ok(chatMessagesPage([], new URL(request.url).searchParams))),
  http.get('*/api/v1/chat/rooms', ({ request }) => {
    const section = new URL(request.url).searchParams.get('section');
    return ok({ items: [listRoom('open')], pageInfo: { hasNext: false, nextCursor: null }, ...(section === 'active' ? { endedCount: 1 } : {}) });
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  address.query = '';
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

/** The chat layout around one of its two pages; `show` navigates the way the App Router does (the layout stays). */
function mountChat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(v1Keys.authMe(), { user: { id: 'viewer' } });
  const tree = (page: 'list' | 'room') => (
    <QueryClientProvider client={client}>
      <ChatLayout>{page === 'list' ? <ChatListPageClient /> : <ChatRoomPageClient roomId="open" />}</ChatLayout>
    </QueryClientProvider>
  );
  const view = render(tree('list'));
  let current: 'list' | 'room' = 'list';
  const list = () => {
    const pane = view.container.querySelector(current === 'list' ? '.tm-chat-mobile-pane' : '.tm-chat-desktop-list-pane');
    if (!(pane instanceof HTMLElement)) throw new TypeError('The chat list is missing');
    return within(pane);
  };
  return {
    list,
    unmount: view.unmount,
    show: (page: 'list' | 'room', query = '') => {
      address.query = query;
      current = page;
      view.rerender(tree(page));
    },
    pick: (name: RegExp) => fireEvent.click(list().getByRole('button', { name })),
    pressed: (name: RegExp) => list().getByRole('button', { name }).getAttribute('aria-pressed'),
  };
}

const ALL = /^전체/;
const PERSONAL = /^개인매치/;
const TEAM = /^팀( \d+)?$/;
const CONTACT = /^팀컨택/;

describe('chat list state across the two chat pages', () => {
  it('keeps the chip and the opened ended-match group beside the room, and back on the list', async () => {
    const chat = mountChat();
    chat.pick(PERSONAL);
    fireEvent.click(await chat.list().findByRole('button', { name: '펼치기' }));

    chat.show('room');
    expect(chat.pressed(PERSONAL)).toBe('true');
    expect(await chat.list().findByRole('button', { name: '접기' })).toHaveAttribute('aria-expanded', 'true');

    chat.show('list');
    expect(chat.pressed(PERSONAL)).toBe('true');
    expect(await chat.list().findByRole('button', { name: '접기' })).toBeInTheDocument();
  });

  it('keeps the opened ended contacts beside the room', async () => {
    const chat = mountChat();
    chat.pick(CONTACT);
    chat.pick(/^종료된 컨택 보기$/);

    chat.show('room');

    expect(chat.pressed(CONTACT)).toBe('true');
    expect(chat.pressed(/^종료된 컨택 숨기기$/)).toBe('true');
  });

  it('selects from the query when it changes on the list, and on arrival with one', async () => {
    const chat = mountChat();
    chat.pick(TEAM);

    chat.show('list', 'category=team_contact');
    await waitFor(() => expect(chat.pressed(CONTACT)).toBe('true'));
    chat.show('list');
    await waitFor(() => expect(chat.pressed(ALL)).toBe('true'));

    chat.pick(TEAM);
    chat.show('room');
    chat.show('list', 'category=team_contact');
    expect(chat.pressed(CONTACT)).toBe('true');
  });

  it('keeps a later pick when history returns to the address that opened the list', () => {
    address.query = 'category=team_contact';
    const chat = mountChat();
    expect(chat.pressed(CONTACT)).toBe('true');
    chat.pick(TEAM);

    chat.show('room');
    expect(chat.pressed(TEAM)).toBe('true');
    chat.show('list', 'category=team_contact');

    expect(chat.pressed(TEAM)).toBe('true');
  });

  it('starts over after the chat is left', () => {
    const first = mountChat();
    first.pick(TEAM);
    first.unmount();

    expect(mountChat().pressed(ALL)).toBe('true');
  });
});
