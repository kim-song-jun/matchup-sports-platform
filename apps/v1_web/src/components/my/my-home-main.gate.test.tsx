import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyHomeMain } from './my-home-main';
import { MY_TODO_SETTLE_CAP_MS } from './my-todo-section';

// 훅은 진짜를 쓰고 네트워크 경계(v1Get)만 막는다 — 꺼진 조회의 isPending 이 실제 TanStack 상태로 게이트에 닿는지 본다.
const network = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  v1Get: network.get,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/my',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const answer = (path: string) => {
  if (path.startsWith('/me/schedule')) return { items: [], nextCursor: null };
  if (path.startsWith('/me/invitations')) return { items: [] };
  if (path.startsWith('/reviews')) return { items: [] };
  if (path.startsWith('/tournaments/me/pending-reviews')) return [];
  throw new Error(`예상 밖의 요청: ${path}`);
};
const requested = () => network.get.mock.calls.map(([path]) => path as string);

function renderMain() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><MyHomeMain phoneVerified /></QueryClientProvider>);
}

// 상한(MY_TODO_SETTLE_CAP_MS)보다 한참 짧게 기다린다 — 영역이 상한 덕에 열렸다면 이 대기 안에 열리지 못한다.
const BEFORE_CAP = { timeout: MY_TODO_SETTLE_CAP_MS - 1_000 };

beforeEach(() => {
  network.get.mockReset();
  network.get.mockImplementation(async (path: string) => answer(path));
});

afterEach(() => {
  window.localStorage.removeItem('teameet.v1.userId');
});

describe('마이 첫 화면 게이트 — 실제 조회 상태', () => {
  it('세션이 있으면 네 조회가 답하는 대로 상한보다 먼저 영역을 연다', async () => {
    window.localStorage.setItem('teameet.v1.userId', 'user-1');

    renderMain();

    expect(await screen.findByRole('heading', { name: '이번 주 일정' }, BEFORE_CAP)).toBeInTheDocument();
    expect(requested().some((path) => path.startsWith('/reviews'))).toBe(true);
    expect(requested().some((path) => path.startsWith('/tournaments/me/pending-reviews'))).toBe(true);
  });

  it('세션 힌트가 없어 후기 조회가 꺼져 있어도 그것을 기다리지 않고 상한보다 먼저 영역을 연다', async () => {
    renderMain();

    expect(await screen.findByRole('heading', { name: '이번 주 일정' }, BEFORE_CAP)).toBeInTheDocument();
    expect(requested().some((path) => path.startsWith('/reviews') || path.startsWith('/tournaments/me/pending-reviews'))).toBe(false);
  });

  it('일정 조회가 실제로 늦으면 그 조회가 끝날 때까지 스켈레톤을 지키고, 끝나면 바로 연다', async () => {
    window.localStorage.setItem('teameet.v1.userId', 'user-1');
    let release: () => void = () => {};
    const slow = new Promise<void>((resolve) => { release = resolve; });
    network.get.mockImplementation(async (path: string, query?: { status?: string }) => {
      if (path === '/me/schedule' && query?.status === 'scheduled') await slow;
      return answer(path);
    });

    renderMain();

    expect(await screen.findByText('내 일정을 불러오는 중이에요.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '이번 주 일정' })).not.toBeInTheDocument();

    release();

    expect(await screen.findByRole('heading', { name: '이번 주 일정' }, BEFORE_CAP)).toBeInTheDocument();
  });
});
