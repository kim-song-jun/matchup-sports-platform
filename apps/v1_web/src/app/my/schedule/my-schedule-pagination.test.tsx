import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import type { V1MyScheduleItem } from '@/types/api';
import MySchedulePage from './page';

// Only the Next navigation boundary is replaced; the page, the infinite-query hook and the HTTP cursor are real.
const navigation = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/my/schedule',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

function item(id: string, title: string): V1MyScheduleItem {
  return {
    id, title, type: 'MATCH', startAt: '2026-10-10T12:00:00.000Z', endAt: '2026-10-10T14:00:00.000Z',
    timezone: 'Asia/Seoul', capacity: null, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 0,
    teamMatchId: `tm-${id}`, linkedMatch: null, matchConfirmed: true, goingCount: 0, waitlistedCount: 0,
    teamId: 'team-1', teamName: '성수 풋살 크루', myRole: 'member', myAttendanceStatus: null,
  };
}

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-12-21T00:00:00.000Z' });
const requests: URLSearchParams[] = [];
let secondPageFailures = 0;
const server = setupServer(
  http.get('*/api/v1/me/schedule', ({ request }) => {
    const params = new URL(request.url).searchParams;
    requests.push(params);
    if (!params.get('cursor')) return ok({ items: [item('a', '첫째 경기'), item('b', '둘째 경기')], nextCursor: 'SCHEDULED_PAST:b' });
    if (params.get('cursor') !== 'SCHEDULED_PAST:b') return HttpResponse.json({ message: 'bad cursor' }, { status: 400 });
    if (secondPageFailures > 0) {
      secondPageFailures -= 1;
      return HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: 'boom' }, { status: 500 });
    }
    // 경계에서 둘째 경기가 한 번 더 내려와도(묶음 이동) 화면에는 한 번만 보여야 한다.
    return ok({ items: [item('b', '둘째 경기'), item('c', '셋째 경기')], nextCursor: null });
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

let client: QueryClient;
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  requests.length = 0;
  secondPageFailures = 0;
  navigation.search = '?status=past';
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

function mount() {
  render(<QueryClientProvider client={client}>{MySchedulePage()}</QueryClientProvider>);
}

describe('내 일정 「지난」 — 더 보기로 오래된 일정까지 이어 받기', () => {
  it('첫 쪽 뒤 서버가 준 커서로 다음 쪽을 받아 이어 붙이고, 겹친 일정은 한 번만 보이며, 끝나면 버튼이 사라진다', async () => {
    mount();
    expect(await screen.findByRole('link', { name: /첫째 경기/ })).toBeInTheDocument();
    expect(requests[0].get('status')).toBe('past');
    expect(requests[0].get('cursor')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: '더 보기' }));

    expect(await screen.findByRole('link', { name: /셋째 경기/ })).toBeInTheDocument();
    expect(requests[1].get('status')).toBe('past');
    expect(requests[1].get('cursor')).toBe('SCHEDULED_PAST:b');
    expect(screen.getAllByRole('link', { name: /둘째 경기/ })).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: /첫째 경기/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('다음 쪽을 못 받아도 받아 둔 목록은 남고, 「다시 불러오기」로 이어 받을 수 있다', async () => {
    secondPageFailures = 1;
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '더 보기' }));

    expect(await screen.findByRole('button', { name: '다시 불러오기' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('다음 목록을 불러오지 못했어요');
    expect(screen.getByRole('link', { name: /첫째 경기/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /둘째 경기/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));

    expect(await screen.findByRole('link', { name: /셋째 경기/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});
