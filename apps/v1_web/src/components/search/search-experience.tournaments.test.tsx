import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import { SearchExperience } from './search-experience';

// 이 파일은 API 훅을 대체하지 않는다 — 「대회」 묶음이 실제 요청을 보내고, 늦거나 실패한 응답을 실제 쿼리 캐시로 받는 길을 본다.
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-12-21T00:00:00.000Z' });
const page = (items: unknown[]) => ({ items, pageInfo: { hasNext: false, nextCursor: null } });
const cup = (id: string, title: string) => ({
  id, title, status: 'in_progress', sport: { code: 'futsal', name: '풋살' }, scheduledAt: '2026-12-08T03:00:00.000Z',
  scheduledEndAt: null, venue: '중앙 풋살 스타디움', teamCount: 16, confirmedCount: 16, pendingPaymentCount: 0,
  registrationDeadlineAt: null, registrationOpen: false,
});

const tournamentRequests: URL[] = [];
const otherRequests: URL[] = [];
let tournamentResponse: (url: URL) => Response | Promise<Response> = () => ok(page([]));
const clients: QueryClient[] = [];

const server = setupServer(
  http.get('*/api/v1/tournaments', ({ request }) => {
    const url = new URL(request.url);
    tournamentRequests.push(url);
    return tournamentResponse(url);
  }),
  ...['matches', 'team-matches', 'teams', 'league-matches'].map((path) =>
    http.get(`*/api/v1/${path}`, ({ request }) => {
      otherRequests.push(new URL(request.url));
      return ok(page([]));
    }),
  ),
  http.get('*/api/v1/search/recent', () => ok({ items: [] })),
  http.post('*/api/v1/logs/client-error', () => ok({})),
  http.post('*/api/v1/search/recent', () => ok({ id: 'r1', query: '', createdAt: '2026-12-21T00:00:00.000Z' })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  tournamentRequests.length = 0;
  otherRequests.length = 0;
  tournamentResponse = () => ok(page([]));
  window.history.replaceState({}, '', `/search?q=${encodeURIComponent('KUFF')}`);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  server.resetHandlers();
  clearStoredV1Session();
  vi.unstubAllEnvs();
});

function renderSearch() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><SearchExperience /></QueryClientProvider>);
}

const search = (value: string) => {
  const input = screen.getByLabelText('검색어');
  fireEvent.change(input, { target: { value } });
  fireEvent.submit(input.closest('form')!);
};

describe('통합 검색의 「대회」 묶음 (실제 요청)', () => {
  it('정규 대회만, 검색어와 개수 제한을 실어 요청하고 카드를 누르면 대회 상세로 간다', async () => {
    tournamentResponse = () => ok(page([cup('kuff-1', 'KUFF 대학왕중왕전')]));
    renderSearch();

    const card = await screen.findByRole('button', { name: /KUFF 대학왕중왕전/ });
    expect(within(screen.getByRole('region', { name: '대회' })).getByText('대회 진행 중')).toBeInTheDocument();
    expect(tournamentRequests).toHaveLength(1);
    expect(Object.fromEntries(tournamentRequests[0].searchParams)).toEqual({ query: 'KUFF', kind: 'tournament', limit: '5' });

    fireEvent.click(card);
    expect(router.push).toHaveBeenCalledWith('/tournaments/kuff-1');
  });

  it('대회 요청만 실패하면 다른 종류는 그대로 보이고, 다시 불러오기는 대회만 다시 요청해 결과를 채운다', async () => {
    tournamentResponse = () => HttpResponse.json({ status: 'error', code: 'INTERNAL_ERROR', message: '서버에 문제가 생겼어요.' }, { status: 500 });
    renderSearch();

    const group = await screen.findByRole('region', { name: '대회' });
    await within(group).findByRole('alert');
    expect(screen.queryByText('검색 결과를 불러오지 못했어요')).not.toBeInTheDocument();
    await waitFor(() => expect(otherRequests).toHaveLength(4));

    tournamentResponse = () => ok(page([cup('kuff-1', 'KUFF 대학왕중왕전')]));
    fireEvent.click(within(group).getByRole('button', { name: '다시 불러오기' }));

    expect(await screen.findByRole('button', { name: /KUFF 대학왕중왕전/ })).toBeInTheDocument();
    expect(tournamentRequests).toHaveLength(2);
    expect(otherRequests).toHaveLength(4);
  });

  it('새 검색어를 보낸 직후에는 이전 검색어의 대회 카드가 남지 않고, 새 응답이 오면 바뀐다', async () => {
    tournamentResponse = (url) => url.searchParams.get('query') === 'KUFF'
      ? ok(page([cup('kuff-1', 'KUFF 대학왕중왕전')]))
      : delay(150).then(() => ok(page([cup('queens-1', '퀸즈컵 전국 대회')])));
    renderSearch();
    await screen.findByRole('button', { name: /KUFF 대학왕중왕전/ });

    await act(async () => search('퀸즈'));

    // 다른 종류가 먼저 끝나면(결과 없음) 늦는 대회 자리만 남아 불러오는 중으로 보인다. 그동안 이전 카드는 없다.
    await waitFor(() => expect(otherRequests).toHaveLength(8));
    await waitFor(() => expect(screen.getByRole('region', { name: '대회' })).toHaveAttribute('aria-busy', 'true'));
    expect(screen.queryByRole('button', { name: /KUFF 대학왕중왕전/ })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /퀸즈컵 전국 대회/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '대회' })).not.toHaveAttribute('aria-busy');
    expect(tournamentRequests.map((url) => url.searchParams.get('query'))).toEqual(['KUFF', '퀸즈']);
  });
});
