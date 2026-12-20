import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatRoomPageView } from './community-page';
import { CHAT_MESSAGE_COUNTER_FROM, CHAT_MESSAGE_MAX_LENGTH } from './chat-message-limit';
import type { ChatListViewModel, ChatRoomViewModel } from './community.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const emptyChatList: ChatListViewModel = { categories: [{ label: '전체', active: true }], pinnedRooms: [], rooms: [], status: 'ready' };
const room: ChatRoomViewModel = {
  title: '테스트 방',
  context: { title: '연습 경기', sub: '7월 26일', href: '/matches/m-1', typeLabel: '개인매치', linkLabel: '매치 상세 보기' },
  messages: [],
  status: 'ready',
  onSend: vi.fn(),
};

const renderDraft = (draft: string, overrides: Partial<ChatRoomViewModel> = {}) =>
  renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...room, draft, ...overrides }} roomId="room-1" />);
const sendButton = () => screen.getByRole('button', { name: '전송' });

describe('채팅 입력 글자 수 제한', () => {
  it('한도에서 멀면 카운터를 보이지 않고 전송할 수 있다', () => {
    renderDraft('가'.repeat(CHAT_MESSAGE_COUNTER_FROM - 1));
    expect(screen.queryByText(/남은 \d+자/)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).not.toHaveAttribute('aria-describedby');
    expect(sendButton()).toBeEnabled();
  });

  it('1800자부터 남은 글자 수를 입력칸 설명으로 알린다', () => {
    renderDraft('가'.repeat(CHAT_MESSAGE_COUNTER_FROM));
    const counter = screen.getByText(`남은 ${CHAT_MESSAGE_MAX_LENGTH - CHAT_MESSAGE_COUNTER_FROM}자`);
    expect(counter).toHaveAttribute('role', 'status');
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toHaveAttribute('aria-describedby', counter.id);
    expect(sendButton()).toBeEnabled();
  });

  it('정확히 2000자까지는 보낼 수 있다', () => {
    renderDraft('가'.repeat(CHAT_MESSAGE_MAX_LENGTH));
    expect(screen.getByText('남은 0자')).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it('2000자를 넘으면 몇 자 넘었는지 알리고 전송 버튼을 막는다', () => {
    renderDraft('가'.repeat(CHAT_MESSAGE_MAX_LENGTH + 3));
    expect(screen.getByText('3자 넘었어요. 글을 줄이면 보낼 수 있어요.')).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it('앞뒤 공백과 이모지는 서버가 세는 방식대로 센다', () => {
    renderDraft(`  ${'😀'.repeat(CHAT_MESSAGE_MAX_LENGTH)}  `);
    expect(screen.getByText('남은 0자')).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it('❤️ 1001개(UTF-16 2002칸)는 서버가 받아 주므로 전송 버튼을 막지 않는다', () => {
    renderDraft('❤️'.repeat(1001));
    expect(sendButton()).toBeEnabled();
  });

  it('❤️ 1900개(UTF-16 3800칸)의 남은 글자 수도 서버와 같게 센다', () => {
    renderDraft('❤️'.repeat(1900));
    expect(screen.getByText('남은 100자')).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it('읽기 전용 방에는 입력창이 없으므로 카운터도 없다', () => {
    renderDraft('가'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1), { readOnlyNotice: '종료된 대화예요' });
    expect(screen.queryByText(/넘었어요/)).not.toBeInTheDocument();
  });
});
