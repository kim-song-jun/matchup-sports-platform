import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatBlockedUsersPageClient } from './chat-blocked-users-page-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/my/settings/chat-blocks',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

const timestamp = '2026-12-21T00:00:00.000Z';
const people = { 'user-1': '김민준', 'user-2': '이서연' } as Record<string, string>;
const server = {
  blocked: [] as string[],
  listStatus: 200,
  deleteStatus: 200,
  deleted: [] as string[],
};

const failure = (statusCode: number) => HttpResponse.json(
  { status: 'error', statusCode, code: 'INTERNAL_ERROR', message: 'Internal server error', timestamp },
  { status: statusCode },
);

const msw = setupServer(
  http.get('*/api/v1/chat/blocked-users', () => (server.listStatus === 200
    ? HttpResponse.json({ status: 'success', data: { items: server.blocked.map((userId) => ({ userId, displayName: people[userId] })) }, timestamp })
    : failure(server.listStatus))),
  http.delete('*/api/v1/chat/blocked-users/:userId', ({ params }) => {
    server.deleted.push(String(params.userId));
    if (server.deleteStatus !== 200) return failure(server.deleteStatus);
    server.blocked = server.blocked.filter((userId) => userId !== params.userId);
    return HttpResponse.json({ status: 'success', data: { blocked: false }, timestamp });
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

const clients: QueryClient[] = [];
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Object.assign(server, { blocked: ['user-1', 'user-2'], listStatus: 200, deleteStatus: 200, deleted: [] });
});
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.length = 0;
  msw.resetHandlers();
  vi.unstubAllEnvs();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><ChatBlockedUsersPageClient /></QueryClientProvider>);
}

describe('채팅 차단 관리 화면', () => {
  it('차단한 사람을 모두 보여 주고, 한 사람을 풀면 그 사람만 목록에서 빠진다', async () => {
    renderPage();
    expect(await screen.findByText('김민준')).toBeInTheDocument();
    expect(screen.getByText('이서연')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '이서연 차단 풀기' }));

    await waitFor(() => expect(screen.queryByText('이서연')).toBeNull());
    expect(server.deleted).toEqual(['user-2']);
    expect(screen.getByText('김민준')).toBeInTheDocument();
    expect(screen.getByText('이서연님의 차단을 풀었어요.')).toBeInTheDocument();
  });

  it('마지막 사람을 풀면 빈 안내로 바뀐다', async () => {
    server.blocked = ['user-2'];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '이서연 차단 풀기' }));

    expect(await screen.findByText('차단한 사람이 없어요')).toBeInTheDocument();
  });

  it('차단한 사람이 없으면 빈 안내를 보인다', async () => {
    server.blocked = [];
    renderPage();
    expect(await screen.findByText('차단한 사람이 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /차단 풀기/ })).toBeNull();
  });

  it('풀지 못하면 이유를 보이고 그 사람은 목록에 남는다', async () => {
    server.deleteStatus = 500;
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '김민준 차단 풀기' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('차단을 풀지 못했어요. 잠시 후 다시 시도해 주세요.');
    expect(screen.getByText('김민준')).toBeInTheDocument();
    expect(screen.queryByText('김민준님의 차단을 풀었어요.')).toBeNull();
  });

  it('목록을 불러오지 못하면 빈 목록처럼 보이지 않고 다시 시도할 수 있다', async () => {
    server.listStatus = 500;
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('차단 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeInTheDocument();
    expect(screen.queryByText('차단한 사람이 없어요')).toBeNull();

    server.listStatus = 200;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));

    expect(await screen.findByText('김민준')).toBeInTheDocument();
  });
});
