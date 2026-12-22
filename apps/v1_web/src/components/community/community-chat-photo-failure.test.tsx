import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatRoomPageView } from './community-page';
import type { ChatListViewModel, ChatRoomViewModel } from './community.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat/room-1',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

afterEach(cleanup);

const list: ChatListViewModel = { categories: [{ label: '전체', active: true }], pinnedRooms: [], rooms: [], status: 'ready' };
const photo = (id: string, imageUrl: string): ChatRoomViewModel['messages'][number] =>
  ({ id, who: 'other', senderId: 'u2', label: '서연', body: '사진', sentAt: '2026-10-01T01:00:00Z', kind: 'image', imageUrl });
const roomWith = (...messages: ChatRoomViewModel['messages']): ChatRoomViewModel => ({
  title: '테스트 방',
  context: { title: '연습 경기', sub: '7월 26일', href: '/matches/m-1', typeLabel: '개인매치', linkLabel: '매치 상세 보기' },
  messages,
  status: 'ready',
});

function renderRoom(model: ChatRoomViewModel) {
  const client = new QueryClient();
  const tree = (next: ChatRoomViewModel) => (
    <QueryClientProvider client={client}><ChatRoomPageView listModel={list} model={next} roomId="room-1" /></QueryClientProvider>
  );
  const view = render(tree(model));
  const message = (id: string) => {
    const element = view.container.querySelector(`[data-chat-item="${id}"]`);
    if (!(element instanceof HTMLElement)) throw new TypeError(`Message ${id} is missing`);
    return element;
  };
  return { message, update: (next: ChatRoomViewModel) => view.rerender(tree(next)) };
}

describe('a chat photo that cannot be loaded', () => {
  it('shows the unavailable text in that message only, and tries again for a new address', () => {
    const room = renderRoom(roomWith(photo('m1', '/uploads/a.jpg'), photo('m2', '/uploads/b.jpg')));

    fireEvent.error(room.message('m1').querySelector('img.tm-chat-image')!);

    expect(within(room.message('m1')).getByText('사진을 볼 수 없어요')).toBeInTheDocument();
    expect(within(room.message('m1')).queryByRole('button', { name: '사진 크게 보기' })).not.toBeInTheDocument();
    expect(room.message('m1').querySelector('.tm-chat-bubble-image')).toBeNull();
    expect(within(room.message('m2')).getByRole('button', { name: '사진 크게 보기' })).toBeInTheDocument();
    expect(within(room.message('m2')).queryByText('사진을 볼 수 없어요')).not.toBeInTheDocument();

    room.update(roomWith(photo('m1', '/uploads/a2.jpg'), photo('m2', '/uploads/b.jpg')));
    expect(within(room.message('m1')).getByRole('button', { name: '사진 크게 보기' })).toBeInTheDocument();
  });

  it('says so in the full-screen view too, which still closes', () => {
    renderRoom(roomWith(photo('m1', '/uploads/a.jpg')));
    fireEvent.click(screen.getByRole('button', { name: '사진 크게 보기' }));
    const dialog = screen.getByRole('dialog', { name: '사진 크게 보기' });

    fireEvent.error(within(dialog).getByRole('img', { name: '보낸 사진' }));

    expect(within(dialog).getByText('사진을 볼 수 없어요')).toBeInTheDocument();
    expect(within(dialog).queryByRole('img', { name: '보낸 사진' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog', { name: '사진 크게 보기' })).not.toBeInTheDocument();
  });
});
