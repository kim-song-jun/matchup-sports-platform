/**
 * The member-access cookie is httpOnly and the stored hint can be gone (storage cleared, write refused):
 * /auth/me is then the first answer that shows the session is a member view.
 * Order matters: the detection flag stays set for the module's lifetime, so the ordinary member comes first.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMemberAccessExpected } from '@/hooks/use-member-access';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { MemberAccessBannerSlot } from './member-access-banner-slot';

vi.mock('@/lib/v1-socket', () => ({ disconnectV1Socket: vi.fn() }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

function Page() {
  const me = useV1AuthMe();
  const expected = useMemberAccessExpected();
  return <output>{me.isSuccess ? `member view expected: ${expected}` : 'loading'}</output>;
}

function mountWithAuthMe(me: { memberAccess: boolean }) {
  const timestamp = new Date().toISOString();
  const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify({
    status: 'success',
    data: url.includes('/admin/member-access') ? { active: true, label: '대상 회원', userId: 'target-member' } : { user: { id: 'target-member' }, ...me },
    timestamp,
  }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemberAccessBannerSlot /><Page /></QueryClientProvider>);
  return fetchMock;
}
const requested = (fetchMock: ReturnType<typeof mountWithAuthMe>, path: string) => fetchMock.mock.calls.some(([url]) => url.includes(path));

it('asks no member-access status for an ordinary member whose /auth/me is not a member view', async () => {
  const fetchMock = mountWithAuthMe({ memberAccess: false });

  expect(await screen.findByText('member view expected: false')).toBeInTheDocument();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(screen.getByText('member view expected: false')).toBeInTheDocument();
  expect(requested(fetchMock, '/admin/member-access')).toBe(false);
});

it('shows the return banner without the stored hint when /auth/me says the session is a member view', async () => {
  expect(window.localStorage.getItem('teameet.member-access')).toBeNull();
  mountWithAuthMe({ memberAccess: true });

  expect(await screen.findByText('대상 회원 회원 화면 조회 중 · 조회 전용', {}, { timeout: 5000 })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '관리자 복귀' })).toBeEnabled();
});
