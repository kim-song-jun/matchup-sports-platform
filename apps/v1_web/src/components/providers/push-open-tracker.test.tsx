import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { StrictMode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveStoredV1Session } from '@/lib/session-storage';
import { PushOpenTracker } from './push-open-tracker';

const analytics = vi.hoisted(() => ({ trackEvent: vi.fn() }));
const navigation = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));
vi.mock('@/lib/analytics', () => ({ trackEvent: analytics.trackEvent, getGaMeasurementId: () => undefined }));

const opened: string[] = [];
const recorded = (id: string): Response =>
  HttpResponse.json({
    status: 'success',
    data: { notificationId: id, type: 'team', pushOpenedAt: '2026-12-19T03:00:00.000Z', readAt: '2026-12-19T03:00:00.000Z' },
    timestamp: '2026-12-19T03:00:00.000Z',
  });
let respond = recorded;
const server = setupServer(
  http.post('*/api/v1/notifications/:notificationId/opened', ({ params }) => {
    opened.push(String(params.notificationId));
    return respond(String(params.notificationId));
  }),
  // api-client 는 4xx 를 오류 로그로도 보낸다 — 이 테스트의 관심사가 아니라 받아만 둔다.
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

const client = () => new QueryClient({ defaultOptions: { mutations: { retry: false } } });
function tree(queryClient: QueryClient) {
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <PushOpenTracker />
      </QueryClientProvider>
    </StrictMode>
  );
}
/** 주소창과 라우터 경로를 함께 옮긴다(Next 는 history 를 바꾼 뒤 pathname 을 내려준다). */
function goTo(path: string) {
  window.history.replaceState(null, '', path);
  navigation.pathname = new URL(path, window.location.origin).pathname;
}
function mount() {
  return render(tree(client()));
}

describe('PushOpenTracker', () => {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
  afterAll(() => server.close());
  beforeEach(() => {
    opened.length = 0;
    respond = recorded;
    analytics.trackEvent.mockClear();
    window.localStorage.clear();
  });
  afterEach(() => {
    server.resetHandlers();
    vi.restoreAllMocks();
    goTo('/');
  });

  it('로그인 상태로 푸시 링크에 들어오면 한 번만 기록하고 주소에서 nid 만 지운 뒤 GA 에 type 만 보낸다', async () => {
    saveStoredV1Session({ userId: 'user-1', userEmail: 'user@example.com' });
    goTo('/teams/t-1?tab=info&nid=n-1#roster');

    mount();

    await waitFor(() => expect(analytics.trackEvent).toHaveBeenCalledWith('notification_open', { type: 'team' }));
    expect(opened).toEqual(['n-1']);
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/teams/t-1?tab=info#roster');
  });

  it('로그인 전이면 기록하지 않고 nid 를 남겨 둔다', async () => {
    goTo('/teams/t-1?nid=n-1');

    mount();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toEqual([]);
    expect(window.location.search).toBe('?nid=n-1');
  });

  it('로그인 전에 푸시로 들어와 로그인 뒤 클라이언트 이동으로 돌아오면 그때 한 번 기록한다', async () => {
    goTo('/teams/t-1?nid=n-1');
    const queryClient = client();
    const view = render(tree(queryClient));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toEqual([]);

    goTo('/login?redirect=%2Fteams%2Ft-1%3Fnid%3Dn-1');
    view.rerender(tree(queryClient));
    saveStoredV1Session({ userId: 'user-1', userEmail: 'user@example.com' });
    goTo('/teams/t-1?nid=n-1');
    view.rerender(tree(queryClient));

    await waitFor(() => expect(opened).toEqual(['n-1']));
    expect(window.location.search).toBe('');
  });

  it('nid 가 없는 주소에서는 아무것도 부르지 않는다', async () => {
    saveStoredV1Session({ userId: 'user-1', userEmail: 'user@example.com' });
    goTo('/teams/t-1?tab=info');

    mount();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toEqual([]);
    expect(window.location.search).toBe('?tab=info');
  });

  it('기록이 실패해도 화면을 막지 않고 콘솔 경고만 남기며 GA 에는 보내지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respond = () => HttpResponse.json({ status: 'error', statusCode: 404, code: 'NOT_FOUND', message: 'Notification was not found' }, { status: 404 });
    saveStoredV1Session({ userId: 'user-1', userEmail: 'user@example.com' });
    goTo('/matches/m-1?nid=someone-else');

    mount();

    await waitFor(() => expect(warn).toHaveBeenCalledWith('푸시 열람을 기록하지 못했어요.', expect.anything()));
    expect(opened).toEqual(['someone-else']);
    expect(window.location.search).toBe('');
    expect(analytics.trackEvent).not.toHaveBeenCalled();
  });
});
