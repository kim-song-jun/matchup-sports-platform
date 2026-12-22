import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_RECEIPT_DEBOUNCE_MS } from '@/hooks/use-chat-read-receipt';
import { V1ApiError, V1_OFFLINE_WRITE_MESSAGE } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import * as clientErrorReporter from '@/lib/client-error-reporter';
import { hasStoredV1Session, saveStoredV1Session } from '@/lib/session-storage';
import { chatShareCardFixture, chatShareRsvpFixture, legacyChatShareCardFixture } from '@/test/msw/chat-share-cards';
import type { NotificationsViewModel } from './community.types';
import { ChatListPageClient, ChatRoomPageClient, NotificationsPageClient } from './community-api-clients';

const router = vi.hoisted(() => ({
  push: vi.fn(),
}));

// `/chat?category=team_contact` 프리셀렉트 테스트가 값을 바꿀 수 있도록 hoisted 변수로 둔다.
const navigation = vi.hoisted(() => ({
  search: '',
}));

const hooks = vi.hoisted(() => ({
  notifications: vi.fn(),
  readNotification: vi.fn(),
  readAllNotifications: vi.fn(),
  chatRooms: vi.fn(),
  updateChatRoomMe: vi.fn(),
  chatRoom: vi.fn(),
  chatMessages: vi.fn(),
  sendChatMessage: vi.fn(),
  uploadImages: vi.fn(),
  uploadChatFile: vi.fn(),
  // 공유 시트는 열 때만 부른다 — 기본은 "아직 안 부름".
  mySchedule: vi.fn(() => ({ data: undefined, isPending: true, isError: false, refetch: vi.fn() })),
  myMatches: vi.fn(() => ({ data: undefined, isPending: true, isError: false, refetch: vi.fn() })),
  myTeamMatches: vi.fn(() => ({ data: undefined, isPending: true, isError: false, refetch: vi.fn() })),
  myTeams: vi.fn(() => ({ data: undefined, isPending: true, isError: false, refetch: vi.fn() })),
  updateMyChatRoom: vi.fn(),
}));

/**
 * Tests here describe the room's one loaded page (`{ items, pageInfo }`); the hook hands it out as the first page of
 * its infinite query, with nothing older being fetched.
 */
function asInfiniteMessages(result: { data?: { items?: unknown[]; pageInfo?: { hasNext?: boolean } } } & Record<string, unknown>) {
  const page = result.data;
  return {
    hasNextPage: page?.pageInfo?.hasNext === true,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    ...result,
    data: page ? { pages: [{ ...page, items: page.items ?? [] }], pageParams: [null] } : undefined,
  };
}

const analytics = vi.hoisted(() => ({
  trackEvent: vi.fn(),
}));

// 실시간 수신 검증용. 훅 자체의 동작은 use-v1-realtime-socket.test.tsx 가 덮으므로,
// 여기서는 "채팅방 화면이 그 훅을 실제로 마운트하는가"만 본다 — 훅이 만들어져 있어도
// 소비처가 없으면 실시간이 통째로 안 도는데, 그건 훅 테스트로는 절대 드러나지 않는다.
const socket = vi.hoisted(() => ({
  listeners: {} as Record<string, (payload: unknown) => void>,
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
}));
socket.on.mockImplementation((event: string, cb: (payload: unknown) => void) => {
  socket.listeners[event] = cb;
});

const navigationHistory = vi.hoisted(() => ({ replaceDocument: vi.fn() }));
vi.mock('@/lib/navigation-history', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/navigation-history')>()),
  replaceDocument: navigationHistory.replaceDocument,
}));
vi.mock('@/lib/v1-socket', () => ({ getV1Socket: () => socket, disconnectV1Socket: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(navigation.search),
  // U34(community 이관) 이후 ChatRoomPageView/NotificationsPageView가 useShellOverride를
  // 직접 호출해(community-page.tsx) usePathname을 필요로 한다 — 이 테스트는 AppShellFrame을
  // 거치지 않고 뷰를 직접 렌더하므로(renderWithClient) 값 자체는 검증 대상이 아니다.
  usePathname: () => '/chat/room-1',
}));

vi.mock('@/lib/analytics', () => ({
  trackEvent: analytics.trackEvent,
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1NotificationsInfinite: hooks.notifications,
    useV1ReadNotification: hooks.readNotification,
    useV1ReadAllNotifications: hooks.readAllNotifications,
    useV1ChatRooms: hooks.chatRooms,
    useV1UpdateChatRoomMe: hooks.updateChatRoomMe,
    useV1ChatRoom: hooks.chatRoom,
    useV1ChatMessages: (...args: unknown[]) => asInfiniteMessages(hooks.chatMessages(...args)),
    useV1SendChatMessage: hooks.sendChatMessage,
    useV1UploadImages: hooks.uploadImages,
    useV1UploadChatFile: hooks.uploadChatFile,
    useV1MySchedule: hooks.mySchedule,
    useV1MyMatches: hooks.myMatches,
    useV1MyTeamMatchesInfinite: hooks.myTeamMatches,
    useV1MyTeams: hooks.myTeams,
    useV1UpdateMyChatRoom: hooks.updateMyChatRoom,
  };
});

// The list's pages are read through the same stub as a one-page list; the hook itself runs in community-api-clients.load-more.test.tsx.
vi.mock('@/hooks/use-v1-chat-room-pages', () => ({
  useV1ChatRoomPages: (...args: unknown[]) => {
    const { data, ...result } = hooks.chatRooms(...args);
    return { ...result, rooms: data?.items, endedCount: data?.endedCount, hasMore: false, isLoadingMore: false, loadMoreFailed: false, loadMore: vi.fn() };
  },
}));

// 알림 도메인의 chrome(AppChrome, 하단 nav 등)은 이 테스트의 관심사가 아니므로
// 모델을 그대로 노출하는 최소 stub view로 교체해 onOpen 트리거만 검증한다.
// ChatRoomPageView/ChatListPageView는 실제 구현을 그대로 써야
// "조회 실패 시 mock 채팅이 새는" 렌더 버그를 검증할 수 있다 — stub하지 않는다.
vi.mock('./community-page', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./community-page')>();
  return {
    ...actual,
    NotificationsPageView: ({ model }: { model: NotificationsViewModel }) => (
      <div>
        {model.notifications.map((notification) => (
          <button key={notification.id} type="button" onClick={() => model.onOpen?.(notification)}>
            {notification.title}
          </button>
        ))}
      </div>
    ),
  };
});

/** The signed-in viewer is known, as when the app shell fetched it; a chat room sends nothing until it is. */
const seedViewer = (queryClient: QueryClient) => queryClient.setQueryData(v1Keys.authMe(), { user: { id: 'user-1' } });

function renderWithClient(ui: ReactElement, seed?: (queryClient: QueryClient) => void) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  seed?.(queryClient);
  // wrapper 옵션이어야 rerender 도 같은 QueryClientProvider 안에서 다시 그려진다.
  return render(ui, {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
}

describe('NotificationsPageClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hooks.readAllNotifications.mockReturnValue({ mutate: vi.fn(), isPending: false });
  });

  it('tracks notification_click with the raw notification type when a notification is opened', () => {
    hooks.readNotification.mockReturnValue({ mutate: vi.fn() });
    hooks.notifications.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        pages: [
          {
            unreadCount: 1,
            items: [
              {
                notificationId: 'notif-1',
                type: 'team_application_accepted',
                title: '팀 가입 신청이 수락됐어요',
                body: null,
                target: { type: 'team', id: 'team-1', route: '/teams/team-1' },
                status: 'created',
                readAt: null,
                mergedCount: 1,
                createdAt: '2026-07-18T00:00:00.000Z',
              },
            ],
          },
        ],
      },
    });

    renderWithClient(<NotificationsPageClient />);

    fireEvent.click(screen.getByText('팀 가입 신청이 수락됐어요'));

    expect(analytics.trackEvent).toHaveBeenCalledWith('notification_click', {
      type: 'team_application_accepted',
    });
  });
});

describe('ChatRoomPageClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    // 데스크톱 목록 pane(useChatListPageModel)이 내부적으로 쓰는 훅들 — 이 스위트의 관심사가 아니므로 안정된 빈 상태로 고정.
    hooks.chatRooms.mockReturnValue({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() });
    hooks.updateChatRoomMe.mockReturnValue({ isPending: false, variables: undefined, mutate: vi.fn() });
    hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn() });
    hooks.updateMyChatRoom.mockReturnValue({ isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) });
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('채팅방을 열면 실시간 수신을 구독하고, 나가면 해제한다', () => {
    // 훅은 만들어져 있었지만 어디에도 마운트되지 않아, 열어 둔 채팅방에 새 메시지가
    // 실시간으로 들어오지 않았다(30초 stale 이 지난 뒤 창 포커스 전환에만 의존).
    // 훅 자체를 아무리 테스트해도 "아무도 안 쓴다"는 드러나지 않는다.
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: true, isError: false, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: true, isError: false, refetch: vi.fn() });

    const { unmount } = renderWithClient(<ChatRoomPageClient roomId="room-live" />, seedViewer);

    expect(socket.on).toHaveBeenCalledWith('chat:message', expect.any(Function));

    unmount();
    expect(socket.off).toHaveBeenCalledWith('chat:message', expect.any(Function));
  });

  // 읽음 처리는 방을 열면 화면이 알아서 보낸다. 휴대폰·활동 정보 게이트에 막혀도 안내 창을 띄우지 않으려면
  // 사용자가 누른 요청과 구분되는 표시가 필요하다.
  it('마지막 메시지를 읽음으로 보낼 때 자동 요청 표시를 단다', () => {
    vi.useFakeTimers();
    const mutateAsync = vi.fn().mockResolvedValue(undefined);
    hooks.updateMyChatRoom.mockReturnValue({ isPending: false, mutateAsync });
    hooks.chatRoom.mockReturnValue({
      data: {
        roomId: 'room-read',
        roomType: 'team',
        status: 'active',
        title: 'Read test',
        linkedTarget: { type: 'team', id: 'team-1', title: 'Test team', route: '/teams/team-1' },
        composer: { canSend: true, blockedReason: null },
        canLeave: false,
        leaveBlockedReason: 'TEAM_CHAT_LEAVE_NOT_ALLOWED',
        me: { participantId: 'participant-me', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null },
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });
    hooks.chatMessages.mockReturnValue({
      data: {
        items: [{
          messageId: 'message-last',
          sender: { userId: 'user-other', displayName: 'Other', profileImageUrl: null },
          messageType: 'text',
          content: 'Hello',
          status: 'sent',
          sentAt: '2026-08-31T09:01:00.000Z',
          mine: false,
        }],
        pageInfo: { nextCursor: null, hasNext: false },
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });

    try {
      renderWithClient(<ChatRoomPageClient roomId="room-read" />, seedViewer);
      act(() => { vi.advanceTimersByTime(READ_RECEIPT_DEBOUNCE_MS); });

      expect(mutateAsync).toHaveBeenCalledWith({ roomId: 'room-read', lastReadMessageId: 'message-last', automatic: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a real error state — never the hardcoded mock room/messages — when the room fetch fails', () => {
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-real-from-notification" />, seedViewer);

    expect(screen.getAllByText('채팅방을 불러오지 못했어요').length).toBeGreaterThan(0);

    // 하드코딩된 placeholder가 에러 상태에서도 새면, 조회가 실패한 채팅방이
    // 마치 실제 다른 채팅방("주말 풋살 매치")처럼 보이는 버그가 재현된다 — 알파에서 실제로 발생했다.
    expect(screen.queryByText('주말 풋살 매치')).not.toBeInTheDocument();
    expect(screen.queryByText('오늘 14:00 경기 인원 확인해 주세요')).not.toBeInTheDocument();
    expect(screen.queryByText('수아님이 참가 승인됐어요')).not.toBeInTheDocument();
  });

  it('내보내진 사람의 옛 팀 채팅 주소는 네트워크 탓으로 말하지 않고 재시도 없이 채팅 목록으로 안내한다', () => {
    const forbidden = new V1ApiError({
      status: 'error',
      statusCode: 403,
      code: 'PERMISSION_DENIED',
      message: '팀 멤버만 팀 채팅을 쓸 수 있어요.',
      timestamp: '2026-09-30T00:00:00.000Z',
    });
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error: forbidden, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error: forbidden, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-team-left" />, seedViewer);

    expect(screen.getByText('참여 중인 멤버만 볼 수 있어요')).toBeInTheDocument();
    expect(screen.queryByText(/네트워크/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '채팅 목록으로' })).toHaveAttribute('href', '/chat');
  });

  const apiError = (statusCode: number, code: string) =>
    new V1ApiError({ status: 'error', statusCode, code, message: code, timestamp: '2026-10-12T00:00:00.000Z' });

  it('상세는 5xx 이고 메시지는 403 이면 일시 오류가 아니라 접근 불가 안내를 보인다', () => {
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error: apiError(503, 'UNAVAILABLE'), refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error: apiError(403, 'PERMISSION_DENIED'), refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-mixed" />, seedViewer);

    expect(screen.getByText('참여 중인 멤버만 볼 수 있어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).not.toBeInTheDocument();
  });

  it('세션이 만료돼 401 이 오면 로그인으로 보낸다', () => {
    navigationHistory.replaceDocument.mockClear();
    const expired = apiError(401, 'UNAUTHENTICATED');
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error: expired, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error: expired, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-401" />, seedViewer);

    expect(navigationHistory.replaceDocument).toHaveBeenCalledTimes(1);
    expect(navigationHistory.replaceDocument.mock.calls[0][0]).toContain('/login');
  });

  describe('session_expired 계측', () => {
    const sessionExpiredEvents = () => analytics.trackEvent.mock.calls.filter(([name]) => name === 'session_expired');
    const failRoomLoad = (error: V1ApiError) => {
      hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error, refetch: vi.fn() });
      hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error, refetch: vi.fn() });
    };

    it('로그인 표시가 켜진 채 401 이 오면 표시를 지우며 한 번 보낸다', () => {
      saveStoredV1Session({ userId: 'user-1' });
      failRoomLoad(apiError(401, 'UNAUTHENTICATED'));

      const { rerender } = renderWithClient(<ChatRoomPageClient roomId="room-401" />, seedViewer);
      rerender(<ChatRoomPageClient roomId="room-401" />);

      expect(sessionExpiredEvents()).toEqual([['session_expired', { gate: 'chat_room', app_shell: 'web' }]]);
      expect(hasStoredV1Session()).toBe(false);
    });

    it('로그인 표시가 꺼져 있던 방문자의 401 은 보내지 않는다', () => {
      failRoomLoad(apiError(401, 'UNAUTHENTICATED'));

      renderWithClient(<ChatRoomPageClient roomId="room-401" />, seedViewer);

      expect(sessionExpiredEvents()).toEqual([]);
    });

    it('401 이 아닌 실패(403·5xx)는 보내지 않고 표시도 지우지 않는다', () => {
      saveStoredV1Session({ userId: 'user-1' });
      failRoomLoad(apiError(403, 'PERMISSION_DENIED'));
      const { unmount } = renderWithClient(<ChatRoomPageClient roomId="room-403" />, seedViewer);
      unmount();
      failRoomLoad(apiError(503, 'UNAVAILABLE'));
      renderWithClient(<ChatRoomPageClient roomId="room-503" />, seedViewer);

      expect(sessionExpiredEvents()).toEqual([]);
      expect(hasStoredV1Session()).toBe(true);
    });
  });

  it('대조군 — 403 은 로그인으로 보내지 않는다', () => {
    navigationHistory.replaceDocument.mockClear();
    const denied = apiError(403, 'PERMISSION_DENIED');
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error: denied, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error: denied, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-403" />, seedViewer);

    expect(navigationHistory.replaceDocument).not.toHaveBeenCalled();
  });

  it('방을 불러오지 못한 뒤에는 데스크톱 제목 자리의 스켈레톤을 멈추고 고정 제목을 보인다', () => {
    const denied = apiError(403, 'PERMISSION_DENIED');
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error: denied, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error: denied, refetch: vi.fn() });

    const { container } = renderWithClient(<ChatRoomPageClient roomId="room-403" />, seedViewer);

    expect(container.querySelector('.tm-chat-room-desktop-head .tm-skeleton')).toBeNull();
    expect(container.querySelector('.tm-chat-room-desktop-head h2')?.textContent).toBe('채팅방');
  });

  it('서버 오류(5xx)는 여전히 다시 불러오기를 준다', () => {
    const serverError = new V1ApiError({
      status: 'error',
      statusCode: 503,
      code: 'UNAVAILABLE',
      message: 'down',
      timestamp: '2026-09-30T00:00:00.000Z',
    });
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error: serverError, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error: serverError, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-503" />, seedViewer);

    expect(screen.getAllByText('채팅방을 불러오지 못했어요').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: '다시 불러오기' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: '채팅 목록으로' })).not.toBeInTheDocument();
  });

  it.each([
    ['NOT_FOUND', 404, '채팅방을 찾을 수 없어요.', '찾을 수 없는 채팅방이에요', '사라졌거나 볼 수 없는 채팅방이에요. 목록에서 다른 채팅방을 골라 주세요.'],
    ['CONFLICT', 422, 'Unprocessable', '채팅방을 열 수 없어요', '다시 불러와도 같은 결과예요. 목록으로 돌아가 주세요.'],
  ])('%s(%i) 오류는 코드별 안내를 보이고, 네트워크 탓이라 하지 않으며 다시 불러오기 대신 목록으로 안내한다', (code, statusCode, message, title, body) => {
    const error = new V1ApiError({ status: 'error', statusCode, code, message, timestamp: '2026-10-12T00:00:00.000Z' });
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-4xx" />, seedViewer);

    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(body)).toBeInTheDocument();
    expect(screen.queryByText(/네트워크/)).not.toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '채팅 목록으로' })).toHaveAttribute('href', '/chat');
  });

  it('방을 불러오지 못하면 목록 패널의 "채팅" 제목을 되풀이하지 않고, 비어 있는 연결 카드 칸도 만들지 않는다', () => {
    const error = new V1ApiError({ status: 'error', statusCode: 404, code: 'NOT_FOUND', message: 'x', timestamp: '2026-10-12T00:00:00.000Z' });
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: false, isError: true, error, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: false, isError: true, error, refetch: vi.fn() });

    const { container } = renderWithClient(<ChatRoomPageClient roomId="room-4xx" />, seedViewer);

    expect(screen.getAllByRole('heading', { level: 1, name: '채팅' })).toHaveLength(1);
    expect(container.querySelector('.tm-chat-context')).toBeNull();
  });

  it('F62·F63: 경기 채팅방 카드는 "경기 채팅 · 경기 상세 보기"이고, 차단 관리는 방 맨 위가 아니라 ⋯ 채팅방 메뉴 안에 있다', () => {
    hooks.chatRoom.mockReturnValue({
      data: {
        roomId: 'room-league',
        roomType: 'team_match',
        status: 'active',
        title: '(QA0929) 마포 주말 리그 1주차',
        linkedTarget: { type: 'team_match', id: 'tm-1', title: '(QA0929) 마포 주말 리그 1주차', route: '/team-matches/tm-1' },
        composer: { canSend: true, blockedReason: null },
        canLeave: true,
        leaveBlockedReason: null,
        me: { participantId: 'participant-me', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null },
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });
    hooks.chatMessages.mockReturnValue({ data: { items: [], pageInfo: { nextCursor: null } }, isPending: false, isError: false, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-league" />, seedViewer);

    expect(screen.getByText('경기 채팅 · 경기 상세 보기')).toBeInTheDocument();
    expect(screen.queryByText(/팀매치 채팅/)).toBeNull();
    expect(screen.queryByRole('button', { name: '채팅 차단 관리' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '채팅방 메뉴' }));
    fireEvent.click(screen.getByRole('button', { name: /채팅 차단 관리/ }));

    expect(screen.queryByRole('dialog', { name: '채팅방 메뉴' })).toBeNull();
    expect(screen.getByRole('dialog', { name: '채팅 차단 관리' })).toBeInTheDocument();
  });

  describe('데스크톱 방 헤더에 방 정보를 흡수한다 (D4=B)', () => {
    function mockRoom(overrides: Record<string, unknown>) {
      hooks.chatRoom.mockReturnValue({
        data: {
          roomId: 'room-h',
          status: 'active',
          composer: { canSend: true, blockedReason: null },
          canLeave: true,
          leaveBlockedReason: null,
          me: { participantId: 'participant-me', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null },
          ...overrides,
        },
        isPending: false,
        isError: false,
        refetch: vi.fn(),
      });
      hooks.chatMessages.mockReturnValue({ data: { items: [], pageInfo: { nextCursor: null } }, isPending: false, isError: false, refetch: vi.fn() });
    }

    it('경기 방 헤더는 방 이름(h2)·종류 칩·상세 링크를 한 곳에 보여 주고, 별도 연결 카드는 데스크톱에서 숨긴다', () => {
      mockRoom({
        roomType: 'match',
        title: '주말 풋살',
        linkedTarget: { type: 'match', id: 'm-1', title: '주말 풋살', route: '/matches/m-1' },
      });

      const { container } = renderWithClient(<ChatRoomPageClient roomId="room-h" />, seedViewer);
      const head = container.querySelector('.tm-chat-room-desktop-head') as HTMLElement;

      expect(within(head).getByRole('heading', { level: 2, name: '주말 풋살' })).toBeInTheDocument();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(within(head).getByText('개인매치')).toBeInTheDocument();
      expect(within(head).getByRole('link', { name: '매치 상세 보기' })).toHaveAttribute('href', '/matches/m-1');
      expect(container.querySelector('.tm-chat-context')?.className).toContain('tm-hide-desktop');
    });

    it('팀 방 헤더는 "팀" 칩과 팀 상세 링크를 보여 주고, 일정 줄은 만들지 않는다', () => {
      mockRoom({
        roomType: 'team',
        title: '우리 팀',
        linkedTarget: { type: 'team', id: 't-1', title: '우리 팀', route: '/teams/t-1' },
      });

      const { container } = renderWithClient(<ChatRoomPageClient roomId="room-h" />, seedViewer);
      const head = container.querySelector('.tm-chat-room-desktop-head') as HTMLElement;

      expect(within(head).getByText('팀')).toBeInTheDocument();
      expect(within(head).getByRole('link', { name: '팀 상세 보기' })).toHaveAttribute('href', '/teams/t-1');
    });

    it('팀 컨택 방은 상태 카드를 그대로 두고 헤더엔 종류 칩만 둔다(링크 없음)', () => {
      mockRoom({
        ...contactRoomDetail('requested', 'to'),
        roomId: 'room-h',
        title: '컨택',
        linkedTarget: { type: 'team_contact', id: 'c-1', title: '컨택', route: null },
      });

      const { container } = renderWithClient(<ChatRoomPageClient roomId="room-h" />, seedViewer);
      const head = container.querySelector('.tm-chat-room-desktop-head') as HTMLElement;

      const card = screen.getByRole('region', { name: '컨택 상태' });
      expect(within(card).getByText('요청 대기')).toBeInTheDocument();
      expect(within(card).getByRole('button', { name: '수락' })).toBeInTheDocument();

      expect(within(head).getByText('팀컨택')).toBeInTheDocument();
      expect(within(head).queryByRole('link', { name: /상세 보기/ })).toBeNull();
    });

    it('보내기가 막힌 읽기 전용 방도 헤더 정보와 안내 문구를 함께 보여 준다', () => {
      mockRoom({
        roomType: 'match',
        title: '취소된 매치',
        linkedTarget: { type: 'match', id: 'm-2', title: '취소된 매치', route: '/matches/m-2' },
        composer: { canSend: false, blockedReason: 'MATCH_CANCELLED' },
        canLeave: true,
        leaveBlockedReason: null,
      });

      const { container } = renderWithClient(<ChatRoomPageClient roomId="room-h" />, seedViewer);
      const head = container.querySelector('.tm-chat-room-desktop-head') as HTMLElement;

      expect(within(head).getByRole('link', { name: '매치 상세 보기' })).toBeInTheDocument();
      expect(screen.getAllByText('취소된 매치라 대화를 보낼 수 없어요').length).toBeGreaterThan(0);
    });
  });

  it('shows one timestamp at the bottom of each same-sender, same-minute run', () => {
    hooks.chatRoom.mockReturnValue({
      data: {
        roomId: 'room-times',
        roomType: 'team',
        status: 'active',
        title: 'Timestamp test',
        linkedTarget: { type: 'team', id: 'team-1', title: 'Test team', route: '/teams/team-1' },
        composer: { canSend: true, blockedReason: null },
        canLeave: false,
        leaveBlockedReason: 'TEAM_CHAT_LEAVE_NOT_ALLOWED',
        me: {
          participantId: 'participant-me',
          status: 'active',
          pinned: false,
          mutedUntil: null,
          lastReadMessageId: null,
        },
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });
    hooks.chatMessages.mockReturnValue({
      data: {
        items: [
          {
            messageId: 'other-1',
            sender: { userId: 'user-other', displayName: 'Other', profileImageUrl: null },
            messageType: 'text',
            content: 'Other first',
            status: 'sent',
            sentAt: '2026-08-31T09:01:00.000Z',
            mine: false,
          },
          {
            messageId: 'other-2',
            sender: { userId: 'user-other', displayName: 'Other', profileImageUrl: null },
            messageType: 'text',
            content: 'Other second',
            status: 'sent',
            sentAt: '2026-08-31T09:01:45.000Z',
            mine: false,
          },
          {
            messageId: 'other-3',
            sender: { userId: 'user-other', displayName: 'Other', profileImageUrl: null },
            messageType: 'text',
            content: 'Other third',
            status: 'sent',
            sentAt: '2026-08-31T09:02:00.000Z',
            mine: false,
          },
          {
            messageId: 'mine-1',
            sender: { userId: 'user-me', displayName: 'Me', profileImageUrl: null },
            messageType: 'text',
            content: 'Mine first',
            status: 'sent',
            sentAt: '2026-08-31T09:03:00.000Z',
            mine: true,
          },
          {
            messageId: 'mine-2',
            sender: { userId: 'user-me', displayName: 'Me', profileImageUrl: null },
            messageType: 'text',
            content: 'Mine second',
            status: 'sent',
            sentAt: '2026-08-31T09:03:45.000Z',
            mine: true,
          },
          {
            messageId: 'mine-3',
            sender: { userId: 'user-me', displayName: 'Me', profileImageUrl: null },
            messageType: 'text',
            content: 'Mine third',
            status: 'sent',
            sentAt: '2026-08-31T09:04:00.000Z',
            mine: true,
          },
        ],
        nextCursor: null,
      },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });

    renderWithClient(<ChatRoomPageClient roomId={'room-times'} />, seedViewer);

    expect(screen.getAllByText('18:01')).toHaveLength(1);
    expect(screen.getAllByText('18:02')).toHaveLength(1);
    expect(screen.getAllByText('18:03')).toHaveLength(1);
    expect(screen.getAllByText('18:04')).toHaveLength(1);
    expect(screen.getAllByRole('link').some((link) => link.getAttribute('href') === '/teams/team-1')).toBe(true);
  });

  it('불러오는 동안엔 예시 대화·제목·연결 카드 없이 스켈레톤만 보이고, 말풍선은 실제 메시지를 받은 뒤에만 그린다', () => {
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: true, isError: false, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: true, isError: false, refetch: vi.fn() });

    const { container } = renderWithClient(<ChatRoomPageClient roomId="room-real-from-notification" />, seedViewer);

    expect(screen.queryByText('주말 풋살 매치')).not.toBeInTheDocument();
    expect(screen.queryByText('오늘 14:00 경기 인원 확인해 주세요')).not.toBeInTheDocument();
    expect(screen.queryByText('개인매치 상세')).not.toBeInTheDocument();
    // Only a placeholder holds the context card's place; the thread shows message-shaped skeleton rows.
    expect(container.querySelector('.tm-chat-context:not([aria-hidden="true"])')).toBeNull();
    expect(container.querySelector('.tm-chat-context[aria-hidden="true"] .tm-chat-context-card .tm-skeleton')).not.toBeNull();
    expect(container.querySelector('.tm-chat-thread .tm-chat-message-row .tm-skeleton')).not.toBeNull();
    expect(container.querySelector('.tm-chat-bubble, .tm-chat-system-message')).toBeNull();
  });

  it.each([
    ['답을 기다리는 컨택', 'requested', 1],
    ['수락된 컨택', 'accepted', 0],
  ] as const)('목록에서 연 %s 방은 불러오는 동안 컨택 상태 카드 크기의 자리를 데스크톱에서도 잡는다', (_name, status, actionRows) => {
    hooks.chatRoom.mockReturnValue({ data: undefined, isPending: true, isError: false, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: undefined, isPending: true, isError: false, refetch: vi.fn() });
    const contact = {
      contactId: 'contact-1', status, expiresAt: '2026-12-21T00:00:00.000Z', declineReason: null, mySide: 'to',
      fromTeam: { id: 'team-a', name: '보낸 팀' }, toTeam: { id: 'team-b', name: '우리 팀' },
    };

    const { container } = renderWithClient(<ChatRoomPageClient roomId="room-contact" />, (queryClient) => {
      queryClient.setQueryData([...v1Keys.chatRooms(), 'list', { limit: 50 }], {
        items: [{ roomId: 'room-contact', roomType: 'team_contact', teamContact: contact, lastMessage: null }],
        nextCursor: null,
      });
    });

    const placeholder = container.querySelector('.tm-chat-context[aria-hidden="true"]');
    expect(placeholder?.classList.contains('tm-hide-desktop')).toBe(false);
    expect(placeholder?.querySelector('.tm-chat-contact-card')).not.toBeNull();
    expect(placeholder?.querySelector('.tm-chat-context-card')).toBeNull();
    const fullRows = [...(placeholder?.querySelectorAll<HTMLElement>('.tm-skeleton') ?? [])].filter((row) => row.style.height === '44px' && !row.style.width);
    expect(fullRows).toHaveLength(actionRows);
  });
});

describe('ChatRoomPageClient — 입장 전 대화 안내 (H2)', () => {
  const NOTICE = '들어오기 전 대화는 보이지 않아요';

  function roomOf(roomType: 'team' | 'team_contact' | 'match') {
    return {
      roomId: 'room-1', roomType, status: 'active', title: '성수 풋살 크루', teamContact: null,
      linkedTarget: { type: 'team', id: 'team-1', title: '성수 풋살 크루', route: '/teams/team-1' },
      composer: { canSend: true, blockedReason: null },
      // Mirrors the server: team rooms and live contact rooms cannot be left.
      canLeave: roomType === 'match',
      leaveBlockedReason: roomType === 'match' ? null : roomType === 'team' ? 'TEAM_CHAT_LEAVE_NOT_ALLOWED' : 'TEAM_CONTACT_ACTIVE',
      me: { participantId: 'p-me', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null },
    };
  }

  function renderRoom(roomType: 'team' | 'team_contact' | 'match', hasNext = false) {
    hooks.chatRoom.mockReturnValue({ data: roomOf(roomType), isPending: false, isError: false, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({
      data: { items: [], nextCursor: null, pageInfo: { nextCursor: hasNext ? 'older' : null, hasNext } },
      isPending: false, isError: false, refetch: vi.fn(),
    });
    renderWithClient(<ChatRoomPageClient roomId="room-1" />, seedViewer);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    hooks.chatRooms.mockReturnValue({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() });
    hooks.updateChatRoomMe.mockReturnValue({ isPending: false, variables: undefined, mutate: vi.fn() });
    hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn() });
    hooks.updateMyChatRoom.mockReturnValue({ isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) });
  });

  it('팀 채팅은 대화 맨 위에 입장 전 대화가 안 보인다고 알린다 — 비어 보여도 이유를 안다', () => {
    renderRoom('team');
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });

  it('처음부터 다 보이는 방(팀컨택·매치)에는 붙이지 않는다', () => {
    renderRoom('team_contact');
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('더 오래된 메시지가 남아 있으면 여기가 맨 위가 아니라 붙이지 않는다', () => {
    renderRoom('team', true);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});

function contactRoomDetail(status: 'requested' | 'accepted' | 'declined', mySide: 'from' | 'to') {
  return {
    roomId: 'room-contact',
    roomType: 'team_contact' as const,
    status: 'active',
    title: '가팀 ↔ 나팀',
    teamContact: {
      contactId: 'contact-1',
      status,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      declineReason: status === 'declined' ? '이번 주는 어려워요' : null,
      mySide,
      fromTeam: { id: 'team-a', name: '가팀' },
      toTeam: { id: 'team-b', name: '나팀' },
    },
    linkedTarget: { type: 'team_contact' as const, id: 'contact-1', title: '가팀', route: '/teams/team-a' },
    composer: { canSend: true, blockedReason: null },
    canLeave: status === 'declined',
    leaveBlockedReason: status === 'declined' ? null : 'TEAM_CONTACT_ACTIVE',
    me: { participantId: 'p-me', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null },
  };
}

describe('ChatRoomPageClient — 팀컨택 방', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    navigation.search = '';
    hooks.chatRooms.mockReturnValue({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() });
    hooks.updateChatRoomMe.mockReturnValue({ isPending: false, variables: undefined, mutate: vi.fn() });
    hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn() });
    hooks.updateMyChatRoom.mockReturnValue({ isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) });
    hooks.chatMessages.mockReturnValue({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() });
  });

  it('요청 중인 컨택 방은 상태 카드를 그리고 입력창을 잠근다', () => {
    hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('requested', 'to'), isPending: false, isError: false, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);

    expect(screen.getByRole('region', { name: '컨택 상태' })).toBeInTheDocument();
    expect(screen.getByText('요청 대기')).toBeInTheDocument();
    const input = screen.getByLabelText('메시지 입력');
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('placeholder', '수락하면 대화할 수 있어요');
    expect(screen.getByRole('button', { name: '전송' })).toBeDisabled();
    // 받는 팀 운영진에게는 수락·거절이 보이고 철회는 없다
    expect(screen.getByRole('button', { name: '수락' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '거절' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '컨택 철회' })).not.toBeInTheDocument();
  });

  it('거절된 컨택 방은 "종료된 컨택이에요" 로 잠기고 거절 사유가 보인다', () => {
    hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('declined', 'from'), isPending: false, isError: false, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);

    expect(screen.getByLabelText('메시지 입력')).toHaveAttribute('placeholder', '종료된 컨택이에요');
    expect(screen.getByText('거절 사유: 이번 주는 어려워요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '수락' })).not.toBeInTheDocument();
  });

  it('수락된 컨택 방은 입력창이 열려 있고 액션 버튼이 없다', () => {
    hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });

    renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);

    expect(screen.getByLabelText('메시지 입력')).not.toBeDisabled();
    expect(screen.getByText('수락됨')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '수락' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '컨택 철회' })).not.toBeInTheDocument();
  });

  // Enter 경로는 버튼의 disabled 가 없어 onSend 가드(공백)만이 빈 전송을 막는다 — 여기서 고정한다.
  it('Enter 는 앞뒤 공백을 뺀 내용을 보내고, 공백뿐이면 보내지 않는다', () => {
    const mutateAsync = vi.fn().mockResolvedValue({ messageId: 'msg-1', sentAt: '2026-12-20T10:00:00.000Z' });
    hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn(), mutateAsync });
    hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
    renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
    const input = screen.getByLabelText('메시지 입력');

    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mutateAsync).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: ' 안녕\n반가워요 ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    // 전송 id 는 서버 헤더 검증(1~64자의 영문·숫자·하이픈)을 통과하는 모양이어야 한다.
    expect(mutateAsync).toHaveBeenCalledWith({ content: '안녕\n반가워요', clientMessageId: expect.stringMatching(/^[A-Za-z0-9-]{1,64}$/) });
  });

  it('Enter 는 2000자까지만 보내고 그보다 길면 서버 호출 없이 멈춘다', () => {
    // Text goes out through the outbox, which posts with mutateAsync as soon as the bubble is added.
    const mutate = vi.fn().mockResolvedValue({ messageId: 'msg-1', sentAt: '2026-12-20T10:00:00.000Z', status: 'sent' });
    hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn(), mutateAsync: mutate });
    hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
    renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
    const input = screen.getByLabelText('메시지 입력');

    fireEvent.change(input, { target: { value: '가'.repeat(2001) } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mutate).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '가'.repeat(2000) } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mutate).toHaveBeenCalledTimes(1);

    // ❤️ is 2 UTF-16 units but 1 character for the API validator, so 1001 of them are accepted.
    fireEvent.change(input, { target: { value: '❤️'.repeat(1001) } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mutate).toHaveBeenCalledTimes(2);
  });

  describe('사진 보내기 (Task 181)', () => {
    const photos = (count: number) => Array.from({ length: count }, (_, i) => new File([`p${i}`], `p${i}.jpg`, { type: 'image/jpeg' }));
    function arrange(uploadMutateAsync: ReturnType<typeof vi.fn>) {
      const sendMutateAsync = vi.fn().mockResolvedValue({});
      hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn(), mutateAsync: sendMutateAsync });
      hooks.uploadImages.mockReturnValue({ mutateAsync: uploadMutateAsync });
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
      fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      return { sendMutateAsync };
    }

    // 업로드 mock — 받은 파일 이름으로 경로를 돌려준다(사진마다 한 장씩 올린다).
    const uploadEach = () => vi.fn(async ([file]: File[]) => ({ urls: [`/uploads/${file.name}`] }));

    it('사진마다 올리고 바로 보낸다 — 채팅 사진은 메타데이터(EXIF)를 지우는 업로드를 쓴다', async () => {
      const upload = uploadEach();
      const { sendMutateAsync } = arrange(upload);
      const files = photos(2);

      fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files } });

      await waitFor(() => expect(sendMutateAsync).toHaveBeenCalledTimes(2));
      expect(hooks.uploadImages).toHaveBeenCalledWith({ stripMetadata: true });
      expect(upload.mock.calls.map(([batch]) => batch.map((file: File) => file.name))).toEqual([['p0.jpg'], ['p1.jpg']]);
      expect(sendMutateAsync).toHaveBeenNthCalledWith(1, { imageUrl: '/uploads/p0.jpg' });
      expect(sendMutateAsync).toHaveBeenNthCalledWith(2, { imageUrl: '/uploads/p1.jpg' });
    });

    it('6장 이상 고르면 앞 5장만 보내고 알려 준다', async () => {
      const upload = uploadEach();
      arrange(upload);
      const files = photos(6);

      fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files } });

      expect(await screen.findByText('사진은 한 번에 5장까지 보낼 수 있어요. 앞의 5장만 보냈어요.')).toBeInTheDocument();
      // jsdom File 은 모양만 비교되므로 이름으로 본다 — 6번째(p5)는 올리지 않는다.
      expect(upload.mock.calls.map(([batch]) => batch[0].name)).toEqual(['p0.jpg', 'p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg']);
    });

    it('중간에 실패하면 몇 장이 갔는지 알리고 거기서 멈춘다 — 다시 고를 때 앞 사진이 중복되지 않게', async () => {
      const upload = uploadEach();
      const { sendMutateAsync } = arrange(upload);
      sendMutateAsync.mockResolvedValueOnce({}).mockRejectedValueOnce({});

      fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files: photos(3) } });

      expect(await screen.findByText('사진 3장 중 1장만 보냈어요. 사진을 보내지 못했어요. 다시 시도해 주세요.')).toBeInTheDocument();
      // 실패한 2번째 뒤로는 올리지 않는다 — 안 보내질 사진이 저장소에 쌓이지 않는다.
      expect(upload).toHaveBeenCalledTimes(2);
      expect(sendMutateAsync).toHaveBeenCalledTimes(2);
    });

    it('업로드가 실패하면 보내지 않고 서버가 준 이유(용량 초과 등)를 보여 준다', async () => {
      const upload = vi.fn().mockRejectedValue(new V1ApiError({
        status: 'error',
        statusCode: 400,
        code: 'UPLOAD_FILE_TOO_LARGE',
        message: '파일 크기가 5MB를 초과했어요. (p0.jpg)',
        details: null,
        requestId: 'req-1',
        timestamp: '2026-10-01T00:00:00.000Z',
      } as ConstructorParameters<typeof V1ApiError>[0]));
      const { sendMutateAsync } = arrange(upload);

      fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files: photos(1) } });

      expect(await screen.findByText('파일 크기가 5MB를 초과했어요. (p0.jpg)')).toBeInTheDocument();
      expect(sendMutateAsync).not.toHaveBeenCalled();
    });

    it('이유를 모르는 실패는 기본 안내 문구', async () => {
      const upload = vi.fn().mockRejectedValue({});
      arrange(upload);

      fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files: photos(1) } });

      expect(await screen.findByText('사진을 보내지 못했어요. 다시 시도해 주세요.')).toBeInTheDocument();
    });
  });

  describe('파일 보내기 (Task 181 ③)', () => {
    function arrangeFile(upload: ReturnType<typeof vi.fn>) {
      const sendMutateAsync = vi.fn().mockResolvedValue({});
      hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn(), mutateAsync: sendMutateAsync });
      hooks.uploadImages.mockReturnValue({ mutateAsync: vi.fn() });
      hooks.uploadChatFile.mockReturnValue({ mutateAsync: upload });
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
      fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      return { sendMutateAsync };
    }

    it('올린 뒤 fileId 로 보낸다', async () => {
      const upload = vi.fn().mockResolvedValue({ fileId: 'file-1', name: 'a.pdf', size: 10, mimeType: 'application/pdf' });
      const { sendMutateAsync } = arrangeFile(upload);
      const doc = new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' });

      fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [doc] } });

      await waitFor(() => expect(sendMutateAsync).toHaveBeenCalledWith({ fileId: 'file-1' }));
      expect(upload).toHaveBeenCalledWith(doc);
    });

    it('10MB 를 넘으면 올리지 않고 알려 준다', async () => {
      const upload = vi.fn();
      arrangeFile(upload);
      const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' });

      fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [big] } });

      expect(await screen.findByText('파일은 10MB까지 보낼 수 있어요.')).toBeInTheDocument();
      expect(upload).not.toHaveBeenCalled();
    });

    it('서버가 형식을 거절하면 그 이유를 보여 주고 보내지 않는다', async () => {
      const upload = vi.fn().mockRejectedValue(new V1ApiError({
        status: 'error', statusCode: 400, code: 'UPLOAD_FILE_TYPE_INVALID',
        message: '보낼 수 없는 파일 형식이에요. PDF·워드·엑셀·파워포인트·한글·텍스트·CSV·ZIP 파일만 보낼 수 있어요.',
        timestamp: '2026-10-01T00:00:00.000Z',
      } as ConstructorParameters<typeof V1ApiError>[0]));
      const { sendMutateAsync } = arrangeFile(upload);

      fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [new File(['x'], 'a.pdf')] } });

      expect(await screen.findByText(/보낼 수 없는 파일 형식이에요/)).toBeInTheDocument();
      expect(sendMutateAsync).not.toHaveBeenCalled();
    });

    it('받은 파일 메시지는 참여자 인증 받기 경로로 내려받는다', () => {
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      hooks.chatMessages.mockReturnValue({
        data: { items: [{
          messageId: 'file-msg-1', messageType: 'file', content: '[파일] 경기 일정표.pdf', status: 'sent', sentAt: '2026-10-01T01:00:00.000Z', mine: false,
          sender: { userId: 'u-2', displayName: '서연', profileImageUrl: null },
          file: { name: '경기 일정표.pdf', size: 1258291, mimeType: 'application/pdf' },
        }] },
        isPending: false, isError: false, refetch: vi.fn(),
      });
      renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);

      const link = screen.getByRole('link', { name: '경기 일정표.pdf 파일 받기, 1.2MB' });
      expect(link.getAttribute('href')).toMatch(/\/chat\/rooms\/room-contact\/messages\/file-msg-1\/file$/);
    });
  });

  describe('공유 (Task 181 ②, 20261220)', () => {
    it('받은 공유 카드는 서버가 준 경로 그대로 그 화면으로 가고, 돌아올 곳 꼬리를 붙이지 않는다', () => {
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      hooks.chatMessages.mockReturnValue({
        data: { items: [{
          messageId: 'share-1', messageType: 'share', content: '[매치] 수요일 저녁 풋살', status: 'sent', sentAt: '2026-10-01T01:00:00.000Z', mine: false,
          sender: { userId: 'u-2', displayName: '서연', profileImageUrl: null },
          shareCard: chatShareCardFixture('match', 'open', { targetId: 'm-1', title: '수요일 저녁 풋살', route: '/matches/m-1' }),
        }] },
        isPending: false, isError: false, refetch: vi.fn(),
      });
      renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);

      expect(screen.getByRole('link', { name: '신청하러 가기, 수요일 저녁 풋살' })).toHaveAttribute('href', '/matches/m-1');
    });

    it('옛 카드(일곱 칸)와 접힌 카드도 서버 메시지에서 그대로 그려진다', () => {
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      // Different senders, so neither card is drawn as the small row of a stack.
      hooks.chatMessages.mockReturnValue({
        data: { items: [
          { messageId: 'share-old', messageType: 'share', content: '[매치]', status: 'sent', sentAt: '2026-10-01T01:00:00.000Z', mine: false, sender: { userId: 'u-2', displayName: '서연', profileImageUrl: null }, shareCard: legacyChatShareCardFixture('match') },
          { messageId: 'share-gone', messageType: 'share', content: '[팀]', status: 'sent', sentAt: '2026-10-01T01:01:00.000Z', mine: false, sender: { userId: 'u-3', displayName: '민수', profileImageUrl: null }, shareCard: chatShareCardFixture('team', 'unavailable', { live: { collapsed: true } }) },
        ] },
        isPending: false, isError: false, refetch: vi.fn(),
      });
      renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);

      expect(screen.getByRole('link', { name: '자세히 보기, 일요 아침 풋살 한 판' })).toHaveAttribute('href', '/matches/match-1');
      expect(screen.getByText('볼 수 없는 팀이에요')).toBeInTheDocument();
    });

    describe('팀 방의 일정 카드 참석 응답', () => {
      afterEach(() => vi.unstubAllGlobals());
      const scheduleCard = (rsvp: ReturnType<typeof chatShareRsvpFixture> | null) => ({
        messageId: 'sch-1', messageType: 'share', content: '[일정] 토요 정기 훈련', status: 'sent', sentAt: '2026-10-01T01:00:00.000Z', mine: false,
        sender: { userId: 'u-2', displayName: '서연', profileImageUrl: null },
        shareCard: chatShareCardFixture('team_schedule', 'scheduled', { rsvp }),
      });
      const showSchedule = (rsvp: ReturnType<typeof chatShareRsvpFixture> | null) => {
        hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
        hooks.chatMessages.mockReturnValue({ data: { items: [scheduleCard(rsvp)] }, isPending: false, isError: false, refetch: vi.fn() });
        renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
      };

      it('참석 버튼은 그 팀의 일정에 내 응답을 보낸다 — 첫 응답은 버전 0', async () => {
        // The browser's network is the one boundary this page owns; the request it sends is what the API contract is.
        const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 'success', data: { status: 'GOING', version: 1, waitlistPosition: null, counts: {}, replayed: false }, timestamp: '2026-10-01T01:00:00.000Z' }), { status: 200, headers: { 'content-type': 'application/json' } }));
        vi.stubGlobal('fetch', fetchMock);
        showSchedule(chatShareRsvpFixture());

        fireEvent.click(screen.getByRole('button', { name: '참석' }));

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/\/teams\/team-1\/schedules\/schedule-1\/attendance\/me$/);
        expect(init.method).toBe('PUT');
        expect(JSON.parse(String(init.body))).toEqual({ status: 'GOING', expectedVersion: 0 });
      });

      it('응답 칸이 없는 카드(팀 방이 아닌 곳)에는 버튼이 없고 일정 보기만 있다', () => {
        showSchedule(null);

        expect(screen.queryByRole('button', { name: '참석' })).toBeNull();
        expect(screen.getByRole('link', { name: '일정 보기, 토요 정기 훈련' })).toBeInTheDocument();
      });
    });

    describe('주소가 카드가 된 글', () => {
      const textWithCard = (messageId: string, content: string, shareCard: ReturnType<typeof chatShareCardFixture>, sentAt = '2026-10-01T01:00:00.000Z') => ({
        messageId, messageType: 'text', content, status: 'sent', sentAt, mine: false,
        sender: { userId: 'u-2', displayName: '서연', profileImageUrl: null }, shareCard,
      });
      const showMessages = (items: unknown[]) => {
        hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
        hooks.chatMessages.mockReturnValue({ data: { items }, isPending: false, isError: false, refetch: vi.fn() });
        renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
      };

      it('글과 주소가 함께 있으면 글 말풍선 아래에 카드가 붙는다', () => {
        showMessages([textWithCard('link-1', '이번 대회 같이 나가요 https://teameet.co.kr/tournaments/tournament-1', chatShareCardFixture('tournament', 'open'))]);

        // The page origin here is jsdom's, so the typed teameet address is another origin and opens outside.
        const address = screen.getByRole('link', { name: 'https://teameet.co.kr/tournaments/tournament-1' });
        expect(address.closest('.tm-chat-bubble')).toHaveTextContent('이번 대회 같이 나가요 https://teameet.co.kr/tournaments/tournament-1');
        expect(address).toHaveAttribute('target', '_blank');
        expect(screen.getByRole('link', { name: '참가 신청하러 가기, 제3회 팀밋컵 풋살 대회' })).toHaveAttribute('href', '/tournaments/tournament-1');
      });

      it('글이 주소뿐이면 주소 글자는 숨기고 카드만 보인다', () => {
        showMessages([textWithCard('link-2', 'https://teameet.co.kr/tournaments/tournament-1', chatShareCardFixture('tournament', 'open'))]);

        expect(screen.queryByText('https://teameet.co.kr/tournaments/tournament-1')).not.toBeInTheDocument();
        expect(screen.getByRole('article', { name: '제3회 팀밋컵 풋살 대회' })).toBeInTheDocument();
      });

      it('만료된 초대 주소는 글 말풍선 없이 링크 없는 한 줄만 보인다', () => {
        showMessages([textWithCard('link-3', '/invite/test-token-not-a-real-invite', chatShareCardFixture('team_invite', 'expired', { route: '/teams' }))]);

        expect(screen.getByText('만료된 팀 초대예요')).toBeInTheDocument();
        expect(screen.queryByText('/invite/test-token-not-a-real-invite')).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /강남 FC/ })).not.toBeInTheDocument();
      });

      it('카드가 없는 글은 그대로 글 말풍선이다 — 주소처럼 생겼어도 서버가 카드로 만들지 않았으면', () => {
        showMessages([{ messageId: 'plain-1', messageType: 'text', content: 'https://example.com/a', status: 'sent', sentAt: '2026-10-01T01:00:00.000Z', mine: false, sender: { userId: 'u-2', displayName: '서연', profileImageUrl: null }, shareCard: null }]);

        expect(screen.getByText('https://example.com/a')).toBeInTheDocument();
        expect(screen.queryByRole('article')).not.toBeInTheDocument();
      });

      // A newer server may add a kind this bundle has no wording or head for; the room must still open.
      const futureCard = () => ({ ...chatShareCardFixture('match', 'open'), kind: 'season_pass' }) as unknown as ReturnType<typeof chatShareCardFixture>;

      it('이 번들이 모르는 종류의 카드가 붙은 글은 카드 없이 글 말풍선만 그린다', () => {
        showMessages([textWithCard('future-1', '새 종류 주소 /season-pass/1', futureCard())]);

        expect(screen.getByText('새 종류 주소 /season-pass/1')).toBeInTheDocument();
        expect(screen.queryByRole('article')).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /자세히 보기|신청하러 가기/ })).not.toBeInTheDocument();
      });

      it('이 번들이 모르는 종류의 공유 메시지는 카드 대신 본문 문구를 보여 준다', () => {
        showMessages([{ ...textWithCard('future-2', '[공유] 새 종류', futureCard()), messageType: 'share' }]);

        expect(screen.getByText('[공유] 새 종류')).toBeInTheDocument();
        expect(screen.queryByRole('article')).not.toBeInTheDocument();
      });

      it('같은 사람이 5분 안에 이어 보낸 둘째 주소 카드는 작은 행이 된다', () => {
        showMessages([
          textWithCard('link-a', '/tournaments/tournament-1', chatShareCardFixture('tournament', 'open', { title: '첫째 대회' })),
          textWithCard('link-b', '/users/user-1/card', chatShareCardFixture('player_card', 'open', { title: '둘째 선수' }), '2026-10-01T01:02:00.000Z'),
        ]);

        expect(screen.getAllByRole('article')).toHaveLength(1);
        expect(screen.getByRole('link', { name: /둘째 선수/ })).toHaveAttribute('href', '/users/user-1/card');
      });
    });

    const readySheet = (rows: { schedules?: unknown[]; matches?: unknown[]; joined?: unknown[]; teamMatches?: unknown[]; teams?: unknown[] }) => {
      hooks.mySchedule.mockImplementation(((_filters: unknown, options?: { enabled?: boolean }) => ({
        data: options?.enabled ? { items: rows.schedules ?? [], nextCursor: null } : undefined,
        isPending: !options?.enabled, isError: false, refetch: vi.fn(),
      })) as never);
      hooks.myMatches.mockImplementation(((filters: { mode: string }, options?: { enabled?: boolean }) => ({
        data: options?.enabled ? { items: filters.mode === 'joined' ? rows.joined ?? [] : rows.matches ?? [] } : undefined,
        isPending: !options?.enabled, isError: false, refetch: vi.fn(),
      })) as never);
      // Like the server: the scope, `kind`, `status` and `from` of the request decide which rows come back.
      hooks.myTeamMatches.mockImplementation(((scope: string, options?: { enabled?: boolean; from?: string; kind?: string; status?: string }) => ({
        data: options?.enabled ? {
          pages: [{
            items: (rows.teamMatches ?? []).map((item) => item as { startsAt: string; relation: string; league: unknown }).filter((item) => (
              (scope === 'hosted' ? item.relation === 'host_team' : item.relation !== 'host_team')
              && (!options.status || item.relation === options.status)
              && (options.kind !== 'friendly' || !item.league)
              && (!options.from || Date.parse(item.startsAt) >= Date.parse(options.from))
            )),
          }],
        } : undefined,
        isPending: !options?.enabled, isError: false, refetch: vi.fn(),
      })) as never);
      hooks.myTeams.mockImplementation(((_filters: unknown, options?: { enabled?: boolean }) => ({
        data: options?.enabled ? { items: rows.teams ?? [] } : undefined,
        isPending: !options?.enabled, isError: false, refetch: vi.fn(),
      })) as never);
    };

    it('시트를 열 때만 불러오고, 지난·취소 매치는 빼고 중복 없이 빠른 순 · 고르면 공유로 보낸다', async () => {
      const mutate = vi.fn();
      hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate, mutateAsync: vi.fn() });
      hooks.uploadImages.mockReturnValue({ mutateAsync: vi.fn() });
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      const match = (id: string, startsAt: string, status = 'open') => ({ id, title: `매치 ${id}`, startsAt, placeName: '성수', status });
      readySheet({
        schedules: [{ id: 'sch-1', teamId: 'team-z', title: '토요일 친선', startAt: '2099-10-04T10:00:00.000Z', teamName: '번개 FC', visibility: 'PUBLIC' }],
        joined: [match('late', '2099-10-09T10:00:00.000Z'), match('past', '2000-01-01T00:00:00.000Z'), match('gone', '2099-10-05T10:00:00.000Z', 'cancelled')],
        matches: [match('early', '2099-10-02T10:00:00.000Z'), match('late', '2099-10-09T10:00:00.000Z')],
      });

      renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
      // 닫혀 있는 동안은 아무것도 부르지 않는다.
      expect(hooks.mySchedule).toHaveBeenLastCalledWith(expect.anything(), { enabled: false });
      expect(hooks.myTeams).toHaveBeenLastCalledWith(undefined, { enabled: false });
      expect(hooks.myTeamMatches).toHaveBeenLastCalledWith('applied', { enabled: false, from: expect.any(String), kind: 'friendly', status: 'approved' });

      fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      fireEvent.click(screen.getByRole('button', { name: '공유' }));
      const sheet = await screen.findByRole('dialog', { name: '공유하기' });
      expect(hooks.mySchedule).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'scheduled' }), { enabled: true });
      expect(hooks.myTeamMatches).toHaveBeenCalledWith('hosted', { enabled: true, from: expect.any(String), kind: 'friendly' });
      expect(hooks.myTeamMatches).toHaveBeenCalledWith('applied', { enabled: true, from: expect.any(String), kind: 'friendly', status: 'approved' });

      fireEvent.click(screen.getByRole('tab', { name: '매치' }));
      const titles = Array.from(sheet.querySelectorAll('.tm-chat-share-row-title')).map((node) => node.textContent);
      expect(titles).toEqual(['매치 early', '매치 late']);

      fireEvent.click(screen.getByRole('button', { name: /매치 early/ }));
      expect(mutate).toHaveBeenCalledWith({ share: { kind: 'match', targetId: 'early' } }, expect.anything());
      expect(screen.queryByRole('dialog', { name: '공유하기' })).not.toBeInTheDocument();
    });

    it('팀 매치 탭은 우리 팀의 다가오는 친선 경기만(마감된 것도 포함, 리그·지난·신청 중·거절 제외), 팀 탭은 활동 중인 팀만 · 고르면 그 종류로 보낸다', async () => {
      const mutate = vi.fn();
      hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate, mutateAsync: vi.fn() });
      hooks.uploadImages.mockReturnValue({ mutateAsync: vi.fn() });
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      const teamMatch = (teamMatchId: string, overrides: Record<string, unknown> = {}) => ({
        teamMatchId, title: `팀 매치 ${teamMatchId}`, startsAt: '2099-10-10T10:00:00.000Z', status: 'recruiting', relation: 'host_team', teamId: 'team-a', teamName: '가팀', league: null, ...overrides,
      });
      readySheet({
        teamMatches: [
          teamMatch('hosted'),
          teamMatch('closed', { status: 'closed', startsAt: '2099-10-11T10:00:00.000Z' }),
          teamMatch('matched', { status: 'matched', startsAt: '2099-10-08T10:00:00.000Z' }),
          teamMatch('approved', { relation: 'approved', startsAt: '2099-10-09T10:00:00.000Z' }),
          teamMatch('requested', { relation: 'requested' }),
          teamMatch('rejected', { relation: 'rejected' }),
          teamMatch('league', { league: { leagueId: 'l-1' } }),
          teamMatch('past', { startsAt: '2000-01-01T00:00:00.000Z' }),
        ],
        teams: [
          { teamId: 'team-a', name: '가팀', status: 'active', sport: { sportId: 's', name: '풋살' }, region: { name: '서울 강남구' } },
          { teamId: 'team-old', name: '해체된 팀', status: 'dissolved', sport: { sportId: 's', name: '풋살' }, region: { name: '서울 강남구' } },
        ],
      });
      renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
      fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      fireEvent.click(screen.getByRole('button', { name: '공유' }));
      const sheet = await screen.findByRole('dialog', { name: '공유하기' });

      fireEvent.click(screen.getByRole('tab', { name: '팀 매치' }));
      expect(Array.from(sheet.querySelectorAll('.tm-chat-share-row-title')).map((node) => node.textContent)).toEqual(['팀 매치 matched', '팀 매치 approved', '팀 매치 hosted', '팀 매치 closed']);
      fireEvent.click(screen.getByRole('button', { name: /팀 매치 hosted/ }));
      expect(mutate).toHaveBeenLastCalledWith({ share: { kind: 'team_match', targetId: 'hosted' } }, expect.anything());

      fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      fireEvent.click(screen.getByRole('button', { name: '공유' }));
      const reopened = await screen.findByRole('dialog', { name: '공유하기' });
      fireEvent.click(within(reopened).getByRole('tab', { name: '팀' }));
      expect(within(reopened).getByText('풋살 · 서울 강남구')).toBeInTheDocument();
      expect(within(reopened).queryByText('해체된 팀')).not.toBeInTheDocument();
      fireEvent.click(within(reopened).getByRole('button', { name: /가팀/ }));
      expect(mutate).toHaveBeenLastCalledWith({ share: { kind: 'team', targetId: 'team-a' } }, expect.anything());
    });

    it('팀 전용·비공개 일정은 그 팀의 채팅방에서만·비공개는 어디서도 눌리지 않는다', async () => {
      const schedules = [
        { id: 'pub', teamId: 'team-a', title: '공개 일정', startAt: '2099-10-04T10:00:00.000Z', teamName: '가팀', visibility: 'PUBLIC' },
        { id: 'team-only', teamId: 'team-a', title: '팀 내 일정', startAt: '2099-10-05T10:00:00.000Z', teamName: '가팀', visibility: 'TEAM' },
        { id: 'members', teamId: 'team-a', title: '멤버 일정', startAt: '2099-10-06T10:00:00.000Z', teamName: '가팀', visibility: 'MEMBERS' },
        { id: 'secret', teamId: 'team-a', title: '운영진 일정', startAt: '2099-10-07T10:00:00.000Z', teamName: '가팀', visibility: 'PRIVATE' },
      ];
      const stateOf = async (room: unknown) => {
        hooks.chatRoom.mockReturnValue({ data: room, isPending: false, isError: false, refetch: vi.fn() });
        readySheet({ schedules });
        const { unmount } = renderWithClient(<ChatRoomPageClient roomId="room-x" />, seedViewer);
        fireEvent.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
        fireEvent.click(screen.getByRole('button', { name: '공유' }));
        const sheet = await screen.findByRole('dialog', { name: '공유하기' });
        const disabled = Object.fromEntries(['공개 일정', '팀 내 일정', '멤버 일정', '운영진 일정'].map((title) => [title, within(sheet).getByRole('button', { name: new RegExp(`^${title}`) }).hasAttribute('disabled')]));
        unmount();
        return disabled;
      };

      const teamRoom = { ...contactRoomDetail('accepted', 'from'), roomType: 'team' as const, canLeave: false, leaveBlockedReason: 'TEAM_CHAT_LEAVE_NOT_ALLOWED', linkedTarget: { type: 'team' as const, id: 'team-a', title: '가팀', route: '/teams/team-a' } };
      const otherTeamRoom = { ...teamRoom, linkedTarget: { ...teamRoom.linkedTarget, id: 'team-b' } };

      expect(await stateOf(teamRoom)).toEqual({ '공개 일정': false, '팀 내 일정': false, '멤버 일정': false, '운영진 일정': true });
      expect(await stateOf(otherTeamRoom)).toEqual({ '공개 일정': false, '팀 내 일정': true, '멤버 일정': true, '운영진 일정': true });
      expect(await stateOf(contactRoomDetail('accepted', 'from'))).toEqual({ '공개 일정': false, '팀 내 일정': true, '멤버 일정': true, '운영진 일정': true });
    });
  });

  it('Enter 를 연달아 눌러도 같은 글은 한 번만 간다 — 보내는 순간 입력칸이 비워진다', () => {
    const mutateAsync = vi.fn(() => new Promise(() => {}));
    hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn(), mutateAsync });
    hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
    renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
    const input = screen.getByLabelText('메시지 입력');

    fireEvent.change(input, { target: { value: '안녕' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(input).toHaveValue('');
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  // W6-V1: 쓰기 실패는 화면마다 같은 이유를 보여야 한다 — 채팅만 고정 문구로 이유를 버리고 있었다.
  describe('보내기 실패 문구', () => {
    const FALLBACK = '메시지를 전송하지 못했어요. 다시 시도해 주세요.';
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    async function sendAndFail(fetchResult: () => Promise<unknown>) {
      const actual = await vi.importActual<typeof import('@/hooks/use-v1-api')>('@/hooks/use-v1-api');
      hooks.sendChatMessage.mockImplementation(actual.useV1SendChatMessage);
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), isPending: false, isError: false, refetch: vi.fn() });
      vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
      vi.stubGlobal('fetch', vi.fn(fetchResult));
      const view = renderWithClient(<ChatRoomPageClient roomId="room-contact" />, seedViewer);
      const input = screen.getByLabelText('메시지 입력');
      fireEvent.change(input, { target: { value: '안녕' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      return { input, view };
    }

    it('오프라인이면 연결 문구를 보여 주고, 쓴 글은 실패한 말풍선으로 남긴다', async () => {
      vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
      await sendAndFail(() => Promise.reject(new TypeError('Failed to fetch')));

      expect(await screen.findByText(V1_OFFLINE_WRITE_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText(FALLBACK)).not.toBeInTheDocument();
      const failed = await screen.findByRole('group', { name: /^전송하지 못한 메시지/ });
      expect(within(failed).getByRole('button', { name: '다시 보내기' })).toBeInTheDocument();
      expect(screen.getAllByText('안녕').length).toBeGreaterThan(0);
    });

    it('대조군 — 이유를 모르는 실패(본문 없는 502)는 종전 문구다', async () => {
      await sendAndFail(() => Promise.resolve({ ok: false, status: 502, statusText: 'Bad Gateway', json: async () => { throw new SyntaxError('Unexpected token <'); } }));

      expect(await screen.findByText(FALLBACK)).toBeInTheDocument();
    });

    it('방 상세가 갱신돼도 해결되지 않은 502 전송 오류와 실패한 말풍선을 유지한다', async () => {
      const { view } = await sendAndFail(() => Promise.resolve({ ok: false, status: 502, statusText: 'Bad Gateway', json: async () => { throw new SyntaxError('Unexpected token <'); } }));
      expect(await screen.findByText(FALLBACK)).toBeInTheDocument();
      hooks.chatRoom.mockReturnValue({ data: contactRoomDetail('accepted', 'from'), dataUpdatedAt: 2, isPending: false, isError: false, refetch: vi.fn() });

      view.rerender(<ChatRoomPageClient roomId="room-contact" />);
      await act(async () => {
        // Flush TanStack's scheduled mutation notification after the room effect.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(screen.queryByText(FALLBACK)).toBeInTheDocument();
      expect(screen.getByRole('group', { name: /^전송하지 못한 메시지/ })).toBeInTheDocument();
    });
  });
});

describe('ChatListPageClient — 취소된 개인매치 배지', () => {
  const matchRoom = (id: string, title: string, linkedTargetCancelled: boolean) => ({
    roomId: id,
    roomType: 'match' as const,
    title,
    status: 'active',
    teamContact: null,
    linkedTarget: { type: 'match' as const, id: `m-${id}`, title, route: `/matches/m-${id}` },
    linkedTargetCancelled,
    lastMessageAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    lastMessage: null, unreadCount: 0, pinned: false, muted: false, mutedUntil: null, canLeave: true,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    navigation.search = '';
    hooks.updateChatRoomMe.mockReturnValue({ isPending: false, variables: undefined, mutate: vi.fn() });
  });

  it('취소된 개인매치 방에만 "취소됨" 배지가 붙고 진행 중인 방에는 없다', () => {
    hooks.chatRooms.mockReturnValue({
      data: { items: [matchRoom('r1', '취소된 매치', true), matchRoom('r2', '진행 중 매치', false)] },
      isPending: false, isError: false, refetch: vi.fn(),
    });

    renderWithClient(<ChatListPageClient />);

    // 모바일·데스크톱 두 pane 이 렌더되므로 행 단위로 좁혀 본다.
    const cancelledRow = screen.getAllByText('취소된 매치')[0].closest('.tm-chat-row-main') as HTMLElement;
    const activeRow = screen.getAllByText('진행 중 매치')[0].closest('.tm-chat-row-main') as HTMLElement;
    expect(within(cancelledRow).getByText('취소됨')).toBeInTheDocument();
    expect(within(activeRow).queryByText('취소됨')).toBeNull();
    // desktop/chat.css 가 1024px 이상에서 tm-chat-pinned-badge 를 숨긴다 — '고정' 전용이라 다른 배지가 쓰면 데스크톱에서 사라진다.
    expect(within(cancelledRow).getByText('취소됨')).not.toHaveClass('tm-chat-pinned-badge');
  });
});

describe('ChatListPageClient — 팀컨택 필터·배지', () => {
  const contactRoom = (status: 'requested' | 'accepted', mySide: 'from' | 'to') => ({
    roomId: `room-${status}-${mySide}`,
    roomType: 'team_contact' as const,
    title: '가팀 ↔ 나팀',
    status: 'active',
    teamContact: {
      contactId: 'c1', status, expiresAt: new Date(Date.now() + 86400000).toISOString(), declineReason: null, mySide,
      fromTeam: { id: 'team-a', name: '가팀' }, toTeam: { id: 'team-b', name: '나팀' },
    },
    linkedTarget: { type: 'team_contact' as const, id: 'c1', title: '가팀', route: '/teams/team-a' },
    lastMessageAt: null, createdAt: '2026-12-01T00:00:00.000Z', lastMessage: null, unreadCount: 1, pinned: false, muted: false, mutedUntil: null,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    navigation.search = '';
    hooks.updateChatRoomMe.mockReturnValue({ isPending: false, variables: undefined, mutate: vi.fn() });
  });

  it('받는 팀의 미응답 요청은 "답장 필요", 보낸 팀의 요청은 "대기 중" 배지로 보인다', () => {
    hooks.chatRooms.mockReturnValue({
      data: { items: [contactRoom('requested', 'to'), contactRoom('requested', 'from'), contactRoom('accepted', 'to')] },
      isPending: false, isError: false, refetch: vi.fn(),
    });

    renderWithClient(<ChatListPageClient />);

    // 모바일 pane + 데스크톱 pane 두 번 렌더된다 — 개수가 아니라 존재만 본다.
    expect(screen.getAllByText('답장 필요').length).toBeGreaterThan(0);
    expect(screen.getAllByText('대기 중').length).toBeGreaterThan(0);
    expect(screen.getAllByText('수락됨').length).toBeGreaterThan(0);
    for (const label of ['답장 필요', '대기 중', '수락됨']) {
      screen.getAllByText(label).forEach((badge) => expect(badge).not.toHaveClass('tm-chat-pinned-badge'));
    }
  });

  it('팀컨택 필터에서 "종료된 컨택 보기"를 켜면 archived 방을 서버에서 받아 별도 섹션에 보여준다', () => {
    navigation.search = 'category=team_contact';
    const ended = { ...contactRoom('accepted', 'to'), roomId: 'room-ended', status: 'archived', teamContact: { ...contactRoom('accepted', 'to').teamContact, status: 'declined' as const } };
    hooks.chatRooms.mockImplementation((_opts: unknown, filters?: { status?: string }) =>
      filters?.status === 'archived'
        ? { data: { items: [ended] }, isPending: false, isError: false, refetch: vi.fn() }
        : { data: { items: [contactRoom('accepted', 'to')] }, isPending: false, isError: false, refetch: vi.fn() },
    );

    renderWithClient(<ChatListPageClient />);

    expect(screen.queryByText(/종료된 컨택 1/)).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '종료된 컨택 보기' })[0]);

    expect(hooks.chatRooms).toHaveBeenCalledWith({ enabled: true, refetchOnWindowFocus: 'always', staleTime: 0 }, { roomType: 'team_contact', status: 'archived', limit: 50 });
    expect(screen.getAllByText(/종료된 컨택 1/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('거절됨').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: '종료된 컨택 숨기기' }).length).toBeGreaterThan(0);
  });

  it('활성 컨택 방이 없어도 "종료된 컨택 보기"를 켜면 빈 상태 대신 보관 목록(로딩 중 포함)을 보여준다', () => {
    navigation.search = 'category=team_contact';
    hooks.chatRooms.mockImplementation((_opts: unknown, filters?: { status?: string }) =>
      filters?.status === 'archived'
        ? { data: undefined, isPending: true, isError: false, refetch: vi.fn() }
        : { data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() },
    );

    renderWithClient(<ChatListPageClient />);
    expect(screen.getAllByText('팀컨택 채팅방이 없어요').length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole('button', { name: '종료된 컨택 보기' })[0]);

    expect(screen.queryByText('팀컨택 채팅방이 없어요')).not.toBeInTheDocument();
    expect(screen.queryByText(/^채팅방 0$/)).not.toBeInTheDocument();
    // While archived rooms load, only room-row placeholders appear under the section — not the page skeleton.
    const loading = screen.getAllByRole('region', { name: '종료된 컨택' })[0];
    expect(loading).toHaveAttribute('aria-busy', 'true');
    expect(document.querySelector('.tm-skeleton-page')).toBeNull();
    expect(loading.querySelectorAll('[aria-hidden="true"] .tm-chat-row')).toHaveLength(3);
  });

  it('/chat 에 있는 채로 ?category=team_contact 로 바뀌면 필터가 따라온다', () => {
    hooks.chatRooms.mockReturnValue({ data: { items: [contactRoom('accepted', 'to')] }, isPending: false, isError: false, refetch: vi.fn() });
    const { rerender } = renderWithClient(<ChatListPageClient />);
    expect(screen.getAllByRole('button', { name: /^전체 / })[0]).toHaveAttribute('aria-pressed', 'true');

    navigation.search = 'category=team_contact';
    rerender(<ChatListPageClient />);

    expect(screen.getAllByRole('button', { name: /^팀컨택 / })[0]).toHaveAttribute('aria-pressed', 'true');
  });

  it('?category=team_contact 로 열면 팀컨택 필터가 선택돼 있고, 목록은 서버 roomType 필터로 받는다', () => {
    navigation.search = 'category=team_contact';
    hooks.chatRooms.mockReturnValue({ data: { items: [contactRoom('accepted', 'to')] }, isPending: false, isError: false, refetch: vi.fn() });

    renderWithClient(<ChatListPageClient />);

    const chips = screen.getAllByRole('button', { name: /^팀컨택 / });
    expect(chips[0]).toHaveAttribute('aria-pressed', 'true');
    const allChips = screen.getAllByRole('button', { name: /^전체 / });
    expect(allChips[0]).toHaveAttribute('aria-pressed', 'false');
    // 받아 둔 방을 클라이언트에서 거르지 않는다 — 서버에 roomType 필터를 요청해야 한다.
    expect(hooks.chatRooms).toHaveBeenCalledWith({ enabled: true, staleTime: 0 }, { roomType: 'team_contact' });
    expect(hooks.chatRooms).toHaveBeenCalledWith({ enabled: true }, { section: 'active' });
  });
});

describe('ChatRoomPageClient — 읽기 전용 매치 방', () => {
  const matchRoomDetail = (composer: { canSend: boolean; blockedReason: string | null }) => ({
    roomId: 'room-match',
    roomType: 'match' as const,
    status: 'active',
    title: '수요일 풋살',
    teamContact: null,
    linkedTarget: { type: 'match' as const, id: 'm-1', title: '수요일 풋살', route: '/matches/m-1' },
    composer,
    canLeave: true,
    leaveBlockedReason: null,
    me: { participantId: 'p-me', status: 'active', pinned: false, mutedUntil: null, lastReadMessageId: null },
  });
  const arrange = (composer: { canSend: boolean; blockedReason: string | null }, sendError?: unknown) => {
    vi.clearAllMocks();
    navigation.search = '';
    hooks.chatRooms.mockReturnValue({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() });
    hooks.updateChatRoomMe.mockReturnValue({ isPending: false, variables: undefined, mutate: vi.fn() });
    hooks.updateMyChatRoom.mockReturnValue({ isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) });
    hooks.sendChatMessage.mockReturnValue({ isPending: false, isError: Boolean(sendError), error: sendError, mutate: vi.fn(), reset: vi.fn() });
    hooks.chatRoom.mockReturnValue({ data: matchRoomDetail(composer), dataUpdatedAt: 1, isPending: false, isError: false, refetch: vi.fn() });
    hooks.chatMessages.mockReturnValue({ data: { items: [], pageInfo: { nextCursor: null } }, isPending: false, isError: false, refetch: vi.fn() });
    return renderWithClient(<ChatRoomPageClient roomId="room-match" />, seedViewer);
  };

  it.each([
    ['MATCH_CANCELLED', '취소된 매치라 대화를 보낼 수 없어요'],
    ['PARTICIPANTS_NOT_CONFIRMED', '참가가 확정되면 대화할 수 있어요'],
  ])('%s 이면 방은 열고 입력창과 보내기 메뉴 대신 안내를 보인다', (blockedReason, copy) => {
    arrange({ canSend: false, blockedReason });

    expect(screen.getByRole('note')).toHaveTextContent(copy);
    expect(screen.queryByRole('textbox', { name: '메시지 입력' })).toBeNull();
    expect(screen.queryByRole('button', { name: '보내기 메뉴 열기' })).toBeNull();
    expect(screen.queryByRole('button', { name: '전송' })).toBeNull();
  });

  it('대조군 — 보낼 수 있는 방은 입력창이 있고 안내는 없다', () => {
    arrange({ canSend: true, blockedReason: null });

    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeEnabled();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('보내는 순간 409 MATCH_CHAT_CLOSED 로 막히면 상세를 다시 받기 전에도 같은 안내로 바뀐다', () => {
    const error = new V1ApiError({ status: 'error', statusCode: 409, code: 'MATCH_CHAT_CLOSED', message: '서버 문구', timestamp: '2026-10-12T00:00:00.000Z' });
    arrange({ canSend: true, blockedReason: null }, error);

    expect(screen.getByRole('note')).toHaveTextContent('취소된 매치라 대화를 보낼 수 없어요');
    expect(screen.queryByText('서버 문구')).toBeNull();
  });

  it('409 뒤 상세가 다시 와서 보낼 수 있다고 하면 안내가 걷히고 입력창이 돌아온다', () => {
    const error = new V1ApiError({ status: 'error', statusCode: 409, code: 'MATCH_CHAT_CLOSED', message: '서버 문구', timestamp: '2026-10-12T00:00:00.000Z' });
    // 실제 mutation 처럼 reset 이 불리면 에러 상태가 사라지는 가짜.
    const sendState: { error: unknown } = { error };
    const reset = vi.fn(() => { sendState.error = undefined; });
    const sendMock = () => ({ isPending: false, isError: Boolean(sendState.error), error: sendState.error, mutate: vi.fn(), reset });
    const view = arrange({ canSend: true, blockedReason: null }, error);
    hooks.sendChatMessage.mockImplementation(sendMock);
    view.rerender(<ChatRoomPageClient roomId="room-match" />);
    expect(screen.getByRole('note')).toHaveTextContent('취소된 매치라 대화를 보낼 수 없어요');

    // 상세가 다시 받아져(dataUpdatedAt 증가) 여전히 canSend=true.
    hooks.chatRoom.mockReturnValue({ data: matchRoomDetail({ canSend: true, blockedReason: null }), dataUpdatedAt: 2, isPending: false, isError: false, refetch: vi.fn() });
    view.rerender(<ChatRoomPageClient roomId="room-match" />);
    view.rerender(<ChatRoomPageClient roomId="room-match" />);

    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeEnabled();
  });
});
