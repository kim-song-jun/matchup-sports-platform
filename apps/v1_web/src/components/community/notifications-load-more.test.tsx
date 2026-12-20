import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationsPageClient } from './community-api-clients';

// useV1MyMatchesInfinite/my-matches-client.test.tsx와 동일한 "더 보기" 무한 목록 테스트 패턴.
const mock = vi.hoisted(() => ({
  query: vi.fn(),
  fetchNextPage: vi.fn(),
  readMutate: vi.fn(),
  readMutateAsync: vi.fn(),
  readAllMutate: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1NotificationsInfinite: mock.query,
    useV1ReadNotification: () => ({ mutate: mock.readMutate, mutateAsync: mock.readMutateAsync }),
    useV1ReadAllNotifications: () => ({ mutate: mock.readAllMutate, isPending: false }),
  };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/notifications',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

function notif(overrides: Record<string, unknown> = {}) {
  return {
    notificationId: 'n1',
    type: 'inquiry',
    title: '제목',
    body: null,
    target: { type: 'inquiry', id: 't1', route: '/my/inquiries/t1' },
    status: 'created',
    readAt: null,
    mergedCount: 1,
    createdAt: '2026-09-25T00:00:00.000Z',
    ...overrides,
  };
}

function baseQuery(overrides: Record<string, unknown> = {}) {
  return {
    isPending: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    hasNextPage: false,
    fetchNextPage: mock.fetchNextPage,
    refetch: vi.fn(),
    ...overrides,
  };
}

describe('알림 목록 "더 보기"', () => {
  it('다음 페이지가 있으면 버튼이 보이고, 누르면 다음 페이지를 요청한다', () => {
    mock.query.mockReturnValue(baseQuery({
      data: { pages: [{ unreadCount: 1, items: [notif()] }] },
      hasNextPage: true,
    }));
    render(<NotificationsPageClient />);
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    expect(mock.fetchNextPage).toHaveBeenCalledOnce();
  });

  // 더 보기 실패로 isError 가 켜져도 이미 받은 알림은 그대로 두고, 다시 불러오기만 안내한다.
  it('다음 페이지를 불러오다 실패해도 기존 목록을 지우지 않는다', () => {
    mock.query.mockReturnValue(baseQuery({
      data: { pages: [{ unreadCount: 1, items: [notif({ title: '남아 있어야 할 알림' })] }] },
      hasNextPage: true,
      isError: true,
      isFetchNextPageError: true,
    }));
    render(<NotificationsPageClient />);
    expect(screen.getByText('남아 있어야 할 알림')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('이전 알림을 불러오지 못했어요');
    expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeTruthy();
  });

  // 목록 밖에 두면 페이지 여백(좌우)과 하단 내비 여백 계산에서 빠져, 폭 전체·높이 24px 버튼이 된다(alpha 실측).
  it('더 보기는 목록 안에서 크기 클래스를 갖고 렌더된다', () => {
    mock.query.mockReturnValue(baseQuery({
      data: { pages: [{ unreadCount: 1, items: [notif()] }] },
      hasNextPage: true,
    }));
    render(<NotificationsPageClient />);
    const button = screen.getByRole('button', { name: '더 보기' });
    expect(button.closest('.tm-notification-list')).not.toBeNull();
    expect(button).toHaveClass('tm-btn-md');
  });

  it('배경 새로고침 중에도 더 보기 탭은 무시되지 않는다', () => {
    mock.fetchNextPage.mockClear();
    mock.query.mockReturnValue(baseQuery({
      data: { pages: [{ unreadCount: 1, items: [notif()] }] },
      hasNextPage: true,
      isFetching: true,
    }));
    render(<NotificationsPageClient />);
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    expect(mock.fetchNextPage).toHaveBeenCalledOnce();
  });

  it('페이지 경계에서 겹친 알림은 한 번만 보인다', () => {
    mock.query.mockReturnValue(baseQuery({
      data: {
        pages: [
          { unreadCount: 0, items: [notif({ notificationId: 'dup', title: '겹친 알림' })] },
          { unreadCount: 0, items: [notif({ notificationId: 'dup', title: '겹친 알림' }), notif({ notificationId: 'n2', title: '다른 알림' })] },
        ],
      },
    }));
    render(<NotificationsPageClient />);
    expect(screen.getAllByText('겹친 알림')).toHaveLength(1);
    expect(screen.getByText('다른 알림')).toBeInTheDocument();
  });

  it('다음 페이지가 없으면 버튼을 숨긴다', () => {
    mock.query.mockReturnValue(baseQuery({
      data: { pages: [{ unreadCount: 0, items: [notif()] }] },
      hasNextPage: false,
    }));
    render(<NotificationsPageClient />);
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('안읽은 카드는 탭하면 읽음 처리하고, 이미 읽은 카드는 처리하지 않는다', async () => {
    mock.readMutateAsync.mockResolvedValue({});
    mock.query.mockReturnValue(baseQuery({
      data: {
        pages: [{
          unreadCount: 1,
          items: [
            notif({ notificationId: 'unread-1', title: '새 소식 도착' }),
            notif({ notificationId: 'read-1', title: '지난 알림 확인함', status: 'read', readAt: '2026-09-24T00:00:00.000Z' }),
          ],
        }],
      },
    }));
    render(<NotificationsPageClient />);
    fireEvent.click(screen.getByRole('button', { name: /새 소식 도착/ }));
    await waitFor(() => expect(mock.readMutateAsync).toHaveBeenCalledWith('unread-1'));
    mock.readMutateAsync.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /지난 알림 확인함/ }));
    expect(mock.readMutateAsync).not.toHaveBeenCalled();
  });

  it('한 줄에 합쳐진 채팅 메시지가 둘 이상이면 시각 옆에 개수를 붙이고, 하나면 붙이지 않는다', () => {
    mock.query.mockReturnValue(baseQuery({
      data: {
        pages: [{
          unreadCount: 2,
          items: [
            notif({ notificationId: 'merged', type: 'chat', title: '풋살 모임', body: '세 번째 메시지', mergedCount: 3 }),
            notif({ notificationId: 'single', type: 'chat', title: '수영 모임', body: '첫 메시지', mergedCount: 1 }),
          ],
        }],
      },
    }));
    render(<NotificationsPageClient />);
    const metaOf = (title: string) => screen.getByRole('button', { name: new RegExp(title) }).querySelector('.tm-notification-meta');
    expect(metaOf('풋살 모임')?.textContent).toMatch(/ · 새 메시지 3개$/);
    expect(metaOf('수영 모임')?.textContent).not.toContain('새 메시지');
  });

  it('여러 페이지를 이어 붙여도 날짜 그룹이 유지된다', () => {
    mock.query.mockReturnValue(baseQuery({
      data: {
        pages: [
          { unreadCount: 1, items: [notif({ notificationId: 'today-1', title: '오늘 알림', createdAt: new Date().toISOString() })] },
          { unreadCount: 1, items: [notif({ notificationId: 'old-1', title: '예전 알림', createdAt: '2020-01-01T00:00:00.000Z' })] },
        ],
      },
      hasNextPage: true,
    }));
    render(<NotificationsPageClient />);
    expect(screen.getByText('오늘')).toBeInTheDocument();
    expect(screen.getByText('오늘 알림')).toBeInTheDocument();
    expect(screen.getByText('예전 알림')).toBeInTheDocument();
  });

  describe('읽음 처리 실패 안내', () => {
    const FAILED = '읽음 처리하지 못했어요. 다시 눌러 주세요';

    afterEach(() => {
      vi.restoreAllMocks();
      mock.readMutate.mockReset();
      mock.readMutateAsync.mockReset();
      mock.readAllMutate.mockReset();
    });

    function showUnread() {
      mock.query.mockReturnValue(baseQuery({
        data: { pages: [{ unreadCount: 1, items: [notif({ notificationId: 'unread-1', title: '새 소식 도착' })] }] },
      }));
    }

    it('모두 읽기가 실패하면 조용히 넘어가지 않고 오류를 알리며, 성공 안내는 띄우지 않는다', () => {
      showUnread();
      mock.readAllMutate.mockImplementation((_vars, options) => options.onError(new Error('server down')));
      render(<NotificationsPageClient />);

      fireEvent.click(screen.getAllByRole('button', { name: '모두 읽기' })[0]);

      expect(screen.getByRole('alert')).toHaveTextContent(FAILED);
      expect(screen.queryByText('모든 알림을 읽었어요')).not.toBeInTheDocument();
    });

    it('모두 읽기가 성공하면 성공 안내만 뜨고 오류는 뜨지 않는다', () => {
      showUnread();
      mock.readAllMutate.mockImplementation((_vars, options) => options.onSuccess());
      render(<NotificationsPageClient />);

      fireEvent.click(screen.getAllByRole('button', { name: '모두 읽기' })[0]);

      expect(screen.getByText('모든 알림을 읽었어요')).toBeInTheDocument();
      expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    });

    it('카드를 눌러 바로 이동하려는데 읽음 처리가 실패해도 같은 오류를 알린다', async () => {
      showUnread();
      mock.readMutateAsync.mockRejectedValue(new Error('server down'));
      render(<NotificationsPageClient />);

      fireEvent.click(screen.getByRole('button', { name: /새 소식 도착/ }));

      expect(await screen.findByRole('alert')).toHaveTextContent(FAILED);
    });

    it('잘린 글을 시트로 열 때 읽음 처리가 실패해도 같은 오류를 알린다', () => {
      // jsdom has no layout; make the card body look cut off so the tap opens the sheet.
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
        return this.hasAttribute('data-notification-body') ? 48 : 0;
      });
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
        return this.hasAttribute('data-notification-body') ? 32 : 0;
      });
      mock.query.mockReturnValue(baseQuery({
        data: { pages: [{ unreadCount: 1, items: [notif({ notificationId: 'unread-1', title: '새 소식 도착', body: '문의 답변이 등록됐어요. 자세한 내용은 문의 화면에서 확인해 주세요.' })] }] },
      }));
      mock.readMutate.mockImplementation((_id, options) => options.onError(new Error('server down')));
      render(<NotificationsPageClient />);

      fireEvent.click(screen.getByRole('button', { name: /새 소식 도착/ }));

      expect(screen.getByRole('alert')).toHaveTextContent(FAILED);
    });
  });
});
