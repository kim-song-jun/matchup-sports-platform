import { useState, type ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatListPageView, ChatRoomPageView, NotificationsPageView } from './community-page';
import { resolveNextImageSrc } from '@/test/next-image';
import { formatFileSize } from './chat-plus-panel';
import type { ChatListViewModel, ChatRoomViewModel, NotificationsViewModel } from './community.types';
import { toChatShareCardModel } from '@/lib/chat-share-card';
import { chatShareCardFixture } from '@/test/msw/chat-share-cards';

const NOW = new Date('2026-12-21T03:00:00.000Z');

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const emptyChatList: ChatListViewModel = {
  categories: [{ label: '전체', active: true }],
  pinnedRooms: [],
  rooms: [],
  status: 'ready',
  emptyHref: '/matches',
};

describe('채팅 목록 빈 상태', () => {
  // 이 뷰는 모바일 pane 과 데스크톱 workspace 두 벌을 함께 그린다(CSS 로 한쪽만 보인다).
  // 그래서 단언은 pane 안으로 좁히고, 두 벌 다 같은 행동을 제공하는지 개수로 따로 확인한다.
  it('다음 행동을 링크로 준다 — window.location 전체 새로고침이 아니라 앱 안에서 이동한다', () => {
    const { container } = renderWithClient(<ChatListPageView model={emptyChatList} />);

    const pane = container.querySelector('.tm-chat-mobile-pane') as HTMLElement;
    expect(within(pane).getByRole('link', { name: '매치 찾아보기' })).toHaveAttribute('href', '/matches');
    expect(screen.getAllByRole('link', { name: '매치 찾아보기' })).toHaveLength(2);
  });

  it('그래픽을 함께 보여준다', () => {
    renderWithClient(<ChatListPageView model={emptyChatList} />);

    // 페이지 어딘가가 아니라 '이 빈 상태 블록 안'을 본다 — 옆 pane 의 그래픽을 잡으면 단언이 헛돈다.
    const block = screen.getAllByText('아직 채팅방이 없어요')[0].closest('.tm-empty-state');
    expect(block).not.toBeNull();
    expect(block!.querySelector('.tm-empty-illustration')).not.toBeNull();
  });

  it('실패는 빈 상태가 아니라 경고 + 다시 불러오기로 나온다', () => {
    const onRetry = vi.fn();
    const { container } = renderWithClient(<ChatListPageView model={{ ...emptyChatList, status: 'error', onRetry }} />);

    const pane = within(container.querySelector('.tm-chat-mobile-pane') as HTMLElement);
    expect(pane.getByRole('alert')).toHaveTextContent('채팅방을 불러오지 못했어요');
    fireEvent.click(pane.getByRole('button', { name: '다시 불러오기' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

const emptyRoom: ChatRoomViewModel = {
  title: '테스트 방',
  context: { title: '연습 경기', sub: '7월 26일', href: '/matches/m-1', typeLabel: '개인매치', linkLabel: '매치 상세 보기' },
  messages: [],
  status: 'ready',
};

describe('채팅방 빈 상태', () => {
  it('첫 메시지를 유도하는 그래픽을 보여준다', () => {
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={emptyRoom} roomId="room-1" />);

    // 이 뷰는 옆에 채팅 목록 pane 도 함께 그린다 — 그쪽 그래픽을 잡지 않도록 메시지 빈 상태 블록 안으로 좁힌다.
    const block = screen.getByText('아직 메시지가 없어요').closest('.tm-empty-state');
    expect(block).not.toBeNull();
    expect(block!.querySelector('.tm-empty-illustration')).not.toBeNull();
  });

  it('메시지 로드 실패는 경고 + 다시 불러오기로 나온다', () => {
    const onRetry = vi.fn();
    renderWithClient(
      <ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, status: 'error', onRetry }} roomId="room-1" />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('메시지를 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('채팅방 입력 — Enter 전송', () => {
  function renderRoom(onSend = vi.fn()) {
    renderWithClient(
      <ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, draft: '안녕하세요', onSend }} roomId="room-1" />,
    );
    return { onSend, input: screen.getByRole('textbox', { name: '메시지 입력' }) };
  }

  it('Enter 로 보낸다', () => {
    const { onSend, input } = renderRoom();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('한글 조합 중 Enter 는 글자 확정이라 보내지 않는다 (isComposing · Safari keyCode 229)', () => {
    const { onSend, input } = renderRoom();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('여러 줄 입력칸이고 Shift+Enter 는 줄바꿈으로 남긴다(기본 동작을 막지 않는다)', () => {
    const { onSend, input } = renderRoom();
    expect(input.tagName).toBe('TEXTAREA');
    // fireEvent 는 preventDefault 되면 false 를 돌려준다 — true 여야 브라우저가 줄바꿈을 넣는다.
    expect(fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('터치 기기에서는 Enter 가 줄바꿈이다 — 모바일 키보드엔 Shift 가 없어 Enter 가 유일한 줄바꿈', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query === '(pointer: coarse)' })) as typeof window.matchMedia;
    try {
      const { onSend, input } = renderRoom();
      expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
      expect(onSend).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('채팅방 + 패널 · 사진 (Task 181)', () => {
  const withMatchMedia = (coarse: boolean, run: () => void) => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: coarse && query === '(pointer: coarse)' })) as typeof window.matchMedia;
    try {
      run();
    } finally {
      window.matchMedia = original;
    }
  };

  it('+ 는 입력창 아래 패널을 여닫고(× 로 바뀜) ESC 로도 닫힌다', () => {
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn() }} roomId="room-1" />);
    const toggle = screen.getByRole('button', { name: '보내기 메뉴 열기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);
    const panel = screen.getByRole('group', { name: '보내기 메뉴' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', panel.id);
    expect(screen.getByRole('button', { name: '보내기 메뉴 닫기' })).toBe(toggle);
    expect(screen.getByRole('button', { name: '앨범' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: '보내기 메뉴' })).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });

  it('앨범에서 고른 사진을 넘기고 패널을 닫는다', () => {
    const onPickImages = vi.fn();
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages }} roomId="room-1" />);
    fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
    const files = [new File(['a'], 'a.jpg', { type: 'image/jpeg' }), new File(['b'], 'b.png', { type: 'image/png' })];

    fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files } });

    expect(onPickImages).toHaveBeenCalledWith(files);
    expect(screen.queryByRole('group', { name: '보내기 메뉴' })).not.toBeInTheDocument();
  });

  it('입력이 잠긴 방·사진 기능이 없는 방은 + 가 눌리지 않는다', () => {
    const { unmount } = renderWithClient(
      <ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn(), inputLockedMessage: '수락하면 대화할 수 있어요' }} roomId="room-1" />,
    );
    expect(screen.getByRole('button', { name: '보내기 메뉴 열기' })).toBeDisabled();
    unmount();
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={emptyRoom} roomId="room-1" />);
    expect(screen.getByRole('button', { name: '보내기 메뉴 열기' })).toBeDisabled();
  });

  it('카메라 칸은 터치 기기에서만, 안드로이드 앱에서는 숨긴다(네이티브 선택기가 촬영을 못 연다)', () => {
    const model = { ...emptyRoom, onPickImages: vi.fn() };
    const { unmount } = renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={model} roomId="room-1" />);
    fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
    expect(screen.queryByRole('button', { name: '카메라' })).not.toBeInTheDocument();
    unmount();

    withMatchMedia(true, () => {
      const first = renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={model} roomId="room-1" />);
      fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      expect(screen.getByRole('button', { name: '카메라' })).toBeInTheDocument();
      expect(screen.getByTestId('chat-camera-input')).toHaveAttribute('capture', 'environment');
      first.unmount();

      window.TeameetNative = { postMessage: vi.fn() } as unknown as typeof window.TeameetNative;
      try {
        renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={model} roomId="room-1" />);
        fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
        expect(screen.queryByRole('button', { name: '카메라' })).not.toBeInTheDocument();
      } finally {
        delete window.TeameetNative;
      }
    });
  });

  it('사진 말풍선을 누르면 전체 화면으로 보고, 닫기로 돌아온다 · 볼 수 없는 사진은 문구로', () => {
    const messages: ChatRoomViewModel['messages'] = [
      { id: 'm1', who: 'other', senderId: 'u2', label: '서연', body: '사진', sentAt: '2026-10-01T01:00:00Z', kind: 'image', imageUrl: '/uploads/2026/10/a.jpg' },
      { id: 'm2', who: 'other', senderId: 'u2', label: '서연', body: '사진을 볼 수 없어요', sentAt: '2026-10-01T01:01:00Z', kind: 'image', imageUrl: null },
    ];
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages }} roomId="room-1" />);
    expect(screen.getByText('사진을 볼 수 없어요')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '사진 크게 보기' }));
    const dialog = screen.getByRole('dialog', { name: '사진 크게 보기' });
    expect(resolveNextImageSrc(within(dialog).getByRole('img', { name: '보낸 사진' }))).toBe('/uploads/2026/10/a.jpg');

    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog', { name: '사진 크게 보기' })).not.toBeInTheDocument();
  });
});

describe('채팅방 공유 시트 (Task 181 ②, 20261220)', () => {
  const shareModel = (overrides: Partial<NonNullable<ChatRoomViewModel['share']>> = {}): NonNullable<ChatRoomViewModel['share']> => ({
    open: false,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    status: 'ready',
    schedules: [
      { kind: 'team_schedule', targetId: 'sch-1', title: '토요일 친선', when: '10/4 (토) 19:00', sub: '번개 FC' },
      { kind: 'team_schedule', targetId: 'sch-2', title: '팀 전용 훈련', when: '10/5 (일) 10:00', sub: '번개 FC', blockedReason: '팀 채팅방에서만 보낼 수 있어요' },
    ],
    matches: [{ kind: 'match', targetId: 'm-1', title: '수요일 저녁 풋살', when: '10/8 (수) 20:00', sub: '성수 풋살파크' }],
    teamMatches: [{ kind: 'team_match', targetId: 'tm-1', title: '번개 FC 친선 경기', when: '10/11 (토) 15:00', sub: '번개 FC' }],
    teams: [{ kind: 'team', targetId: 't-1', title: '번개 FC', when: null, sub: '풋살 · 서울 강남구' }],
    onPick: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  });

  it('+ 패널의 "공유" 칸은 공유 시트를 열고 패널을 닫는다', () => {
    const share = shareModel();
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn(), share }} roomId="room-1" />);
    fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));

    fireEvent.click(screen.getByRole('button', { name: '공유' }));

    expect(share.onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: '보내기 메뉴' })).not.toBeInTheDocument();
  });

  it('시트의 네 탭에서 각 종류를 골라 그 항목을 넘긴다', () => {
    const share = shareModel({ open: true });
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn(), share }} roomId="room-1" />);
    const sheet = screen.getByRole('dialog', { name: '공유하기' });
    expect(within(sheet).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['팀 일정', '매치', '팀 매치', '팀']);

    fireEvent.click(within(sheet).getByRole('button', { name: /토요일 친선/ }));
    expect(share.onPick).toHaveBeenCalledWith(share.schedules[0]);

    fireEvent.click(within(sheet).getByRole('tab', { name: '매치' }));
    expect(within(sheet).getByText('10/8 (수) 20:00 · 성수 풋살파크')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: /수요일 저녁 풋살/ }));
    expect(share.onPick).toHaveBeenLastCalledWith(share.matches[0]);

    fireEvent.click(within(sheet).getByRole('tab', { name: '팀 매치' }));
    fireEvent.click(within(sheet).getByRole('button', { name: /번개 FC 친선 경기/ }));
    expect(share.onPick).toHaveBeenLastCalledWith(share.teamMatches[0]);

    fireEvent.click(within(sheet).getByRole('tab', { name: '팀' }));
    fireEvent.click(within(sheet).getByRole('button', { name: /번개 FC/ }));
    expect(share.onPick).toHaveBeenLastCalledWith(share.teams[0]);
  });

  it('이 방에 보낼 수 없는 일정은 눌리지 않고 이유가 보인다', () => {
    const share = shareModel({ open: true });
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn(), share }} roomId="room-1" />);
    const sheet = screen.getByRole('dialog', { name: '공유하기' });

    const blocked = within(sheet).getByRole('button', { name: /팀 전용 훈련/ });
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveTextContent('팀 채팅방에서만 보낼 수 있어요');
    fireEvent.click(blocked);
    expect(share.onPick).not.toHaveBeenCalled();
  });

  it('탭마다 비었으면 그 종류에 맞는 안내를, 불러오는 중이거나 실패하면 그 상태를 알리고 실패는 다시 불러온다', () => {
    const { unmount } = renderWithClient(
      <ChatRoomPageView
        listModel={emptyChatList}
        model={{ ...emptyRoom, onPickImages: vi.fn(), share: shareModel({ open: true, schedules: [], matches: [], teamMatches: [], teams: [] }) }}
        roomId="room-1"
      />,
    );
    const sheet = screen.getByRole('dialog', { name: '공유하기' });
    expect(within(sheet).getByText('다가오는 팀 일정이 없어요.')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('tab', { name: '매치' }));
    expect(within(sheet).getByText('다가오는 매치가 없어요.')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('tab', { name: '팀 매치' }));
    expect(within(sheet).getByText('다가오는 팀 매치가 없어요.')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('tab', { name: '팀' }));
    expect(within(sheet).getByText('공유할 수 있는 팀이 없어요.')).toBeInTheDocument();
    unmount();

    const failing = shareModel({ open: true, status: 'error' });
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn(), share: failing }} roomId="room-1" />);
    expect(screen.getByRole('alert')).toHaveTextContent('목록을 불러오지 못했어요.');
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(failing.onRetry).toHaveBeenCalledTimes(1);
  });

  it('공유 카드는 종류·제목·일시·장소를 보여 주고 누르면 그 화면으로 간다', () => {
    const messages: ChatRoomViewModel['messages'] = [{
      id: 's1', who: 'me', senderId: 'u1', label: '나', body: '[매치] 수요일 저녁 풋살', sentAt: '2026-10-01T01:00:00Z', kind: 'share',
      share: toChatShareCardModel(chatShareCardFixture('match', 'open', { title: '수요일 저녁 풋살', place: '성수 풋살파크' }), NOW),
    }];
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages }} roomId="room-1" />);

    const card = screen.getByRole('link', { name: '신청하러 가기, 수요일 저녁 풋살' });
    expect(card).toHaveAttribute('href', '/matches/match-1');
    const article = screen.getByRole('article', { name: '수요일 저녁 풋살' });
    expect(within(article).getByText('성수 풋살파크')).toBeInTheDocument();
  });
});

describe('채팅방 주소가 카드가 된 글', () => {
  const link = (body: string, extra: Partial<ChatRoomViewModel['messages'][number]> = {}): ChatRoomViewModel['messages'] => [{
    id: 'l1', who: 'other', senderId: 'u2', label: '서연', body, sentAt: '2026-10-01T01:00:00Z',
    share: toChatShareCardModel(chatShareCardFixture('team_invite', 'open', { title: '강남 FC' }), NOW), ...extra,
  }];

  it('글과 카드는 한 묶음이고 글 말풍선이 카드 위에 온다 — 시각·신고 단추는 묶음 옆에 한 번만', () => {
    const { container } = renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages: link('우리 팀이에요 /invite/x'), onMessageSafety: vi.fn() }} roomId="room-1" />);

    const stack = container.querySelector('.tm-chat-bubble-stack') as HTMLElement;
    const bubbles = [...stack.children];
    expect(bubbles).toHaveLength(2);
    expect(bubbles[0]).toHaveTextContent('우리 팀이에요 /invite/x');
    expect(bubbles[0]).not.toHaveClass('tm-chat-bubble-card');
    expect(bubbles[1]).toHaveClass('tm-chat-bubble-card');
    expect(within(bubbles[1] as HTMLElement).getByRole('article', { name: '강남 FC' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /메시지 신고·차단/ })).toHaveLength(1);
  });

  it('글이 주소뿐이면 카드 말풍선 하나만 있고 주소 글자는 어디에도 없다', () => {
    const { container } = renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages: link('/invite/x', { textIsAddress: true }) }} roomId="room-1" />);

    const stack = container.querySelector('.tm-chat-bubble-stack') as HTMLElement;
    expect(stack.children).toHaveLength(1);
    expect(stack.children[0]).toHaveClass('tm-chat-bubble-card');
    expect(container.textContent).not.toContain('/invite/x');
  });

  // The width cap (--tm-chat-bubble-cap) is set on the sender's row and the stack shares that row with the time, so the
  // stack — not the card — is what shrinks when the row runs short. See chat-share-card-css.test.ts for the CSS side.
  it.each([
    ['other', false],
    ['other', true],
    ['me', false],
    ['me', true],
  ] as const)('%s 쪽 묶음(주소만=%s)은 그 사람의 행 안에서 시각과 한 줄을 나눠 쓴다', (who, textIsAddress) => {
    const { container } = renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages: link('우리 팀이에요 /invite/x', { who, textIsAddress }) }} roomId="room-1" />);

    const stack = container.querySelector('.tm-chat-bubble-stack') as HTMLElement;
    const row = stack.closest(`.tm-chat-message-row-${who}`) as HTMLElement;
    expect(row).toBe(stack.parentElement);
    const time = row.querySelector('time') as HTMLElement;
    expect(time).toBeInTheDocument();
    expect(time.parentElement === row || time.parentElement?.parentElement === row).toBe(true);
    expect(stack.contains(time)).toBe(false);
  });
});

describe('채팅방 연달아 보낸 공유 카드', () => {
  const card = (
    id: string,
    title: string,
    sender: { who: 'me' | 'other'; senderId: string } = { who: 'me', senderId: 'u1' },
    sentAt = '2026-10-01T01:00:00Z',
  ): ChatRoomViewModel['messages'][number] => ({
    id, ...sender, label: '나', body: '[매치]', sentAt, kind: 'share',
    share: toChatShareCardModel(chatShareCardFixture('match', 'open', { targetId: id, title, route: `/matches/${id}` }), NOW),
  });

  it('같은 사람의 연속 카드는 첫 카드만 크게 그리고 둘째부터 작은 행으로 줄인다', () => {
    const messages = [card('a', '첫째 매치'), card('b', '둘째 매치'), card('c', '셋째 매치')];
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages }} roomId="room-1" />);

    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article', { name: '첫째 매치' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /둘째 매치/ })).toHaveAttribute('href', '/matches/b');
    expect(screen.getByRole('link', { name: /셋째 매치/ })).toHaveAttribute('href', '/matches/c');
  });

  it('날짜가 바뀌면(KST 자정을 4분 사이에 넘겨도) 같은 사람의 카드여도 다시 큰 카드로 시작한다', () => {
    const messages = [card('a', '첫째 매치', undefined, '2026-10-01T14:58:00Z'), card('b', '둘째 매치', undefined, '2026-10-01T15:02:00Z')];
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages }} roomId="room-1" />);

    expect(screen.getAllByRole('separator')).toHaveLength(2);
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('5분 안에 이어 보낸 카드만 작은 행이 되고, 그보다 뜸하면 다시 큰 카드다', () => {
    const messages = [
      card('a', '첫째 매치', undefined, '2026-10-01T01:00:00Z'),
      card('b', '둘째 매치', undefined, '2026-10-01T01:05:00Z'),
      card('c', '셋째 매치', undefined, '2026-10-01T01:10:01Z'),
    ];
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages }} roomId="room-1" />);

    expect(screen.getAllByRole('article').map((article) => article.textContent?.includes('첫째 매치') ? '첫째' : article.textContent?.includes('셋째 매치') ? '셋째' : '?')).toEqual(['첫째', '셋째']);
    expect(screen.getByRole('link', { name: /둘째 매치/ })).toHaveAttribute('href', '/matches/b');
  });

  it('다른 사람의 말이 끼면 다시 큰 카드로 시작한다', () => {
    const messages = [
      card('a', '첫째 매치'),
      card('b', '둘째 매치', { who: 'other', senderId: 'u2' }),
      card('c', '셋째 매치'),
    ];
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages }} roomId="room-1" />);

    expect(screen.getAllByRole('article')).toHaveLength(3);
  });
});

describe('채팅방 파일 보내기 (Task 181 ③)', () => {
  it('+ 패널의 "파일" 칸에서 고른 문서를 넘기고 패널을 닫는다', () => {
    const onPickFile = vi.fn();
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn(), onPickFile }} roomId="room-1" />);
    fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
    expect(screen.getByRole('button', { name: '파일' })).toBeInTheDocument();
    expect(screen.getByTestId('chat-file-input')).toHaveAttribute('accept', expect.stringContaining('.hwp'));
    const doc = new File(['%PDF-'], '경기 일정표.pdf', { type: 'application/pdf' });

    fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [doc] } });

    expect(onPickFile).toHaveBeenCalledWith(doc);
    expect(screen.queryByRole('group', { name: '보내기 메뉴' })).not.toBeInTheDocument();
  });

  it('파일 말풍선은 이름·크기를 보여 주고 참여자 인증 경로로 내려받는다', () => {
    const messages: ChatRoomViewModel['messages'] = [{
      id: 'f1', who: 'other', senderId: 'u2', label: '서연', body: '[파일] 경기 일정표.pdf', sentAt: '2026-10-01T01:00:00Z', kind: 'file',
      file: { name: '경기 일정표.pdf', sizeLabel: '1.2MB', href: '/api/v1/chat/rooms/room-1/messages/f1/file' },
    }];
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, messages }} roomId="room-1" />);

    const link = screen.getByRole('link', { name: '경기 일정표.pdf 파일 받기, 1.2MB' });
    expect(link).toHaveAttribute('href', '/api/v1/chat/rooms/room-1/messages/f1/file');
    expect(link).toHaveAttribute('download', '경기 일정표.pdf');
  });

  it('보내는 중이면 알리고 + 패널 칸을 잠근다', () => {
    renderWithClient(<ChatRoomPageView listModel={emptyChatList} model={{ ...emptyRoom, onPickImages: vi.fn(), onPickFile: vi.fn(), sendingFile: true }} roomId="room-1" />);
    expect(screen.getByText(/파일을 보내는 중이에요…/)).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
    expect(screen.getByRole('button', { name: '파일' })).toBeDisabled();
  });
});

describe('formatFileSize', () => {
  it('B · KB · MB 로 줄여 쓴다', () => {
    expect(formatFileSize(820)).toBe('820B');
    expect(formatFileSize(12 * 1024 + 300)).toBe('12KB');
    expect(formatFileSize(3.4 * 1024 * 1024)).toBe('3.4MB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2MB');
  });
});

const emptyNotifications: NotificationsViewModel = { status: 'ready', unreadCount: 0, notifications: [] };

describe('알림 빈 상태', () => {
  it('막다른 길로 두지 않고 매치로 가는 링크를 준다', () => {
    renderWithClient(<NotificationsPageView model={emptyNotifications} />);

    expect(screen.getByRole('link', { name: '매치 둘러보기' })).toHaveAttribute('href', '/matches');
    const block = screen.getByText('아직 알림이 없어요').closest('.tm-empty-state');
    expect(block).not.toBeNull();
    expect(block!.querySelector('.tm-empty-illustration')).not.toBeNull();
  });

  it('알림 로드 실패는 경고 + 다시 불러오기로 나온다', () => {
    const onRetry = vi.fn();
    renderWithClient(<NotificationsPageView model={{ ...emptyNotifications, status: 'error', onRetry }} />);

    expect(screen.getByRole('alert')).toHaveTextContent('알림을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('실패한 말풍선의 버튼을 누른 뒤 포커스', () => {
  type Message = ChatRoomViewModel['messages'][number];
  const failed = (id: string, body: string, retryable = true): Message => ({
    id, who: 'me', senderId: 'user-a', label: '나', body, sentAt: '2026-12-20T10:00:00.000Z', delivery: 'failed', retryable,
  });

  /** Behaves like the room client: retry turns the bubble into "sending", delete and restore remove it. */
  function FailedThread({ initial, locked }: { initial: Message[]; locked?: boolean }) {
    const [messages, setMessages] = useState(initial);
    const drop = (id: string) => setMessages((current) => current.filter((message) => message.id !== id));
    return (
      <ChatRoomPageView
        listModel={emptyChatList}
        roomId="room-1"
        model={{
          ...emptyRoom,
          messages,
          inputLockedMessage: locked ? '수락하면 대화할 수 있어요' : undefined,
          onRetryMessage: (id) => setMessages((current) => current.map((message) => (message.id === id ? { ...message, delivery: 'sending' } : message))),
          onDiscardMessage: drop,
          onRestoreMessage: drop,
        }}
      />
    );
  }
  const group = (body: string) => screen.getByRole('group', { name: `전송하지 못한 메시지: ${body}` });
  const composer = () => screen.getByLabelText('메시지 입력');

  it('다시 보내기는 입력창이 아니라 다음 실패 말풍선의 버튼으로 간다 — 폰에서 키보드가 뜨지 않게', async () => {
    renderWithClient(<FailedThread initial={[failed('f1', '첫 글'), failed('f2', '둘째 글')]} />);

    fireEvent.click(within(group('첫 글')).getByRole('button', { name: '다시 보내기' }));

    await waitFor(() => expect(within(group('둘째 글')).getByRole('button', { name: '다시 보내기' })).toHaveFocus());
    expect(composer()).not.toHaveFocus();
  });

  it('마지막 실패 말풍선을 지우면 대화 내용으로 간다', async () => {
    renderWithClient(<FailedThread initial={[failed('f1', '지울 글')]} />);

    fireEvent.click(within(group('지울 글')).getByRole('button', { name: '삭제' }));

    await waitFor(() => expect(screen.getByRole('region', { name: '대화 내용' })).toHaveFocus());
    expect(composer()).not.toHaveFocus();
  });

  it('고쳐서 다시 보내기는 글을 받은 입력창으로 간다', async () => {
    renderWithClient(<FailedThread initial={[failed('f1', '고칠 글', false)]} />);

    fireEvent.click(within(group('고칠 글')).getByRole('button', { name: '고쳐서 다시 보내기' }));

    await waitFor(() => expect(composer()).toHaveFocus());
  });

  it('입력이 잠긴 방에서는 고쳐서 다시 보내기도 꺼진 입력창이 아니라 대화 내용으로 간다', async () => {
    renderWithClient(<FailedThread initial={[failed('f1', '고칠 글', false)]} locked />);
    expect(composer()).toBeDisabled();

    fireEvent.click(within(group('고칠 글')).getByRole('button', { name: '고쳐서 다시 보내기' }));

    await waitFor(() => expect(screen.getByRole('region', { name: '대화 내용' })).toHaveFocus());
  });
});
