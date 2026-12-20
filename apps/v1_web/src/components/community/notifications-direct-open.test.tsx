import { Activity } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationsPageClient } from './community-api-clients';

// Real NotificationsPageClient + NotificationsPageView + useV1ReadNotification: only the network, the router
// and analytics are replaced, so this exercises the real tap -> read -> navigate ordering.
const mock = vi.hoisted(() => ({
  query: vi.fn(),
  patch: vi.fn(),
  push: vi.fn(),
  trackEvent: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return { ...actual, useV1NotificationsInfinite: mock.query };
});
vi.mock('@/lib/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-client')>();
  return { ...actual, v1Patch: mock.patch };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/notifications',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: mock.push, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: mock.trackEvent }));

function item(overrides: Record<string, unknown> = {}) {
  return {
    notificationId: 'n1',
    type: 'inquiry',
    title: '문의에 답변이 등록됐어요',
    body: null,
    target: { type: 'inquiry', id: 't1', route: '/my/inquiries/t1' },
    status: 'created',
    readAt: null,
    createdAt: '2026-09-25T00:00:00.000Z',
    ...overrides,
  };
}

function showNotifications(...items: ReturnType<typeof item>[]) {
  mock.query.mockReturnValue({
    isPending: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    data: { pages: [{ unreadCount: items.length, items }] },
  });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <NotificationsPageClient />
    </QueryClientProvider>,
  );
}

const card = () => screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ });
const goEvents = () =>
  mock.trackEvent.mock.calls.filter(([name, params]) => name === 'ui_click' && (params as { control?: string }).control === 'notification_go');

beforeEach(() => {
  window.history.pushState({}, '', '/notifications');
  mock.query.mockReset();
  mock.patch.mockReset().mockResolvedValue({ notificationId: 'n1', status: 'read', readAt: '2026-09-25T00:00:01.000Z' });
  mock.push.mockReset();
  mock.trackEvent.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('알림 카드 바로 이동 (시트 없이)', () => {
  it('안 읽은 알림은 읽음 처리가 끝난 뒤 대상 화면으로 이동하고, 시트 버튼과 같은 notification_go 를 한 번 남긴다', async () => {
    showNotifications(item());
    let finishRead: (value: unknown) => void = () => undefined;
    mock.patch.mockReturnValue(new Promise((resolve) => { finishRead = resolve; }));
    renderPage();

    fireEvent.click(card());

    await waitFor(() => expect(mock.patch).toHaveBeenCalledWith('/notifications/n1/read'));
    expect(mock.push).not.toHaveBeenCalled();
    await act(async () => { finishRead({ notificationId: 'n1', status: 'read', readAt: '2026-09-25T00:00:01.000Z' }); });
    await waitFor(() => expect(mock.push).toHaveBeenCalledWith('/my/inquiries/t1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(goEvents()).toHaveLength(1);
    expect(goEvents()[0][1]).toMatchObject({ screen: expect.any(String), control: 'notification_go' });
    expect(mock.trackEvent).toHaveBeenCalledWith('notification_click', { type: 'inquiry' });
  });

  it('이미 읽은 알림은 읽음 요청 없이 바로 이동한다', async () => {
    showNotifications(item({ status: 'read', readAt: '2026-09-25T00:00:00.000Z' }));
    renderPage();

    fireEvent.click(card());

    await waitFor(() => expect(mock.push).toHaveBeenCalledWith('/my/inquiries/t1'));
    expect(mock.patch).not.toHaveBeenCalled();
  });

  it('읽음 처리가 실패하면 이동하지 않고 이 화면에서 실패를 알리며, 다시 누르면 다시 시도한다', async () => {
    showNotifications(item());
    mock.patch.mockRejectedValueOnce(new Error('network'));
    renderPage();

    fireEvent.click(card());

    expect(await screen.findByRole('alert')).toHaveTextContent('읽음 처리하지 못했어요');
    expect(mock.push).not.toHaveBeenCalled();

    fireEvent.click(card());
    await waitFor(() => expect(mock.push).toHaveBeenCalledWith('/my/inquiries/t1'));
    expect(mock.patch).toHaveBeenCalledTimes(2);
  });

  it('읽음 응답이 늦으면 짧게만 기다리고 이동한다 (이동을 붙잡지 않는다)', async () => {
    showNotifications(item());
    mock.patch.mockReturnValue(new Promise(() => undefined));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPage();

    fireEvent.click(card());
    expect(mock.push).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });

    expect(mock.push).toHaveBeenCalledWith('/my/inquiries/t1');
  });

  it('이동이 끝나기 전에 연달아 눌러도 읽음·이동·분석은 한 번만 일어난다', async () => {
    showNotifications(item());
    renderPage();

    fireEvent.click(card());
    fireEvent.click(card());
    fireEvent.click(card());

    await waitFor(() => expect(mock.push).toHaveBeenCalledTimes(1));
    expect(mock.patch).toHaveBeenCalledTimes(1);
    expect(goEvents()).toHaveLength(1);
    expect(mock.trackEvent.mock.calls.filter(([name]) => name === 'notification_click')).toHaveLength(1);
  });

  it('다른 카드를 이어서 눌러도 첫 이동이 끝나기 전에는 무시한다', async () => {
    showNotifications(item(), item({ notificationId: 'n2', title: '다른 알림이 왔어요', target: { type: 'team', id: 't2', route: '/teams/t2' } }));
    renderPage();

    fireEvent.click(card());
    fireEvent.click(screen.getByRole('button', { name: /다른 알림이 왔어요/ }));

    await waitFor(() => expect(mock.push).toHaveBeenCalledTimes(1));
    expect(mock.push).toHaveBeenCalledWith('/my/inquiries/t1');
    expect(mock.patch).toHaveBeenCalledTimes(1);
  });

  describe('이동 전에 이 화면을 떠난 경우', () => {
    it('읽음 응답이 끝나지 않은 채 화면이 사라지면 대기 시간이 지나도 이동하지 않는다', async () => {
      showNotifications(item());
      mock.patch.mockReturnValue(new Promise(() => undefined));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { unmount } = renderPage();

      fireEvent.click(card());
      unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });

      expect(mock.push).not.toHaveBeenCalled();
    });

    it('읽음이 빨리 성공해도 그 사이 화면이 사라졌으면 이동하지 않는다', async () => {
      showNotifications(item());
      let finishRead: (value: unknown) => void = () => undefined;
      mock.patch.mockReturnValue(new Promise((resolve) => { finishRead = resolve; }));
      const { unmount } = renderPage();

      fireEvent.click(card());
      await waitFor(() => expect(mock.patch).toHaveBeenCalledTimes(1));
      unmount();
      await act(async () => { finishRead({ notificationId: 'n1', status: 'read', readAt: '2026-09-25T00:00:01.000Z' }); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });

      expect(mock.push).not.toHaveBeenCalled();
    });

    it('숨겼다가(Activity) 다시 보이는 화면은 이전 탭의 이동 잠금 없이 다시 누를 수 있다', async () => {
      showNotifications(item({ status: 'read', readAt: '2026-09-25T00:00:00.000Z' }));
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      const view = (mode: 'visible' | 'hidden') => (
        <QueryClientProvider client={queryClient}>
          <Activity mode={mode}><NotificationsPageClient /></Activity>
        </QueryClientProvider>
      );
      const { rerender } = render(view('visible'));

      fireEvent.click(card());
      await waitFor(() => expect(mock.push).toHaveBeenCalledTimes(1));

      rerender(view('hidden'));
      rerender(view('visible'));
      fireEvent.click(card());

      await waitFor(() => expect(mock.push).toHaveBeenCalledTimes(2));
    });

    it('뒤로가기 캐시에서 복원된 화면(pageshow persisted)은 다시 누를 수 있다', async () => {
      showNotifications(item({ status: 'read', readAt: '2026-09-25T00:00:00.000Z' }));
      renderPage();

      fireEvent.click(card());
      await waitFor(() => expect(mock.push).toHaveBeenCalledTimes(1));
      fireEvent.click(card());
      expect(mock.push).toHaveBeenCalledTimes(1);

      act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })); });
      fireEvent.click(card());
      expect(mock.push).toHaveBeenCalledTimes(1);

      act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
      fireEvent.click(card());
      await waitFor(() => expect(mock.push).toHaveBeenCalledTimes(2));
    });
  });
});
