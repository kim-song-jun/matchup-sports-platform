/**
 * Order matters: the module registry and the detection flag live for the whole file, so the tests that
 * expect "nothing loaded yet" come first and the one that ends with a live session comes last.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemberAccessBannerSlot } from './member-access-banner-slot';

const { bannerModuleEvaluated } = vi.hoisted(() => ({ bannerModuleEvaluated: vi.fn() }));
vi.mock('./member-access', async (importOriginal) => {
  bannerModuleEvaluated();
  return importOriginal();
});
vi.mock('@/lib/v1-socket', () => ({ disconnectV1Socket: vi.fn() }));

const ok = (data: unknown) => new Response(JSON.stringify({ status: 'success', data, timestamp: new Date().toISOString() }), { status: 200 });

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemberAccessBannerSlot /></QueryClientProvider>);
  return client;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

it('asks nothing and loads no banner code for a visitor without the member-access hint, even on window focus', async () => {
  const fetchMock = vi.fn(async () => ok({ active: false }));
  vi.stubGlobal('fetch', fetchMock);
  mount();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

  expect(fetchMock).not.toHaveBeenCalled();
  expect(bannerModuleEvaluated).not.toHaveBeenCalled();
});

it('drops this tab identity and reloads when another tab starts a member view', async () => {
  const realWindow = window;
  const reload = vi.fn();
  vi.stubGlobal('window', new Proxy(realWindow, { get(target, key) {
    if (key === 'location') return { reload, assign: vi.fn(), pathname: '/home', href: 'http://localhost/home', origin: 'http://localhost' };
    return Reflect.get(target, key, target);
  } }));
  vi.stubGlobal('fetch', vi.fn(async () => ok({ active: false })));
  const client = mount();
  client.setQueryData(['v1', 'me', 'private-fixture'], { userId: 'operator' });

  act(() => { realWindow.dispatchEvent(new StorageEvent('storage', { key: 'teameet.member-access', newValue: 'active' })); });

  expect(reload).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(['v1', 'me', 'private-fixture'])).toBeUndefined();
});

it('loads the banner and asks the server once the hint says a member view is active', async () => {
  window.localStorage.setItem('teameet.member-access', 'active');
  const fetchMock = vi.fn(async (_url: string) => ok({ active: true, label: '대상 회원', userId: 'target-member', expiresAt: '2026-11-19T15:00:00Z' }));
  vi.stubGlobal('fetch', fetchMock);
  mount();

  // The banner chunk is imported on demand; under load that takes longer than the default 1s.
  expect(await screen.findByText('대상 회원 회원 화면 조회 중 · 조회 전용', {}, { timeout: 5000 })).toBeInTheDocument();
  expect(bannerModuleEvaluated).toHaveBeenCalled();
  expect(fetchMock.mock.calls.some(([url]) => url.includes('/admin/member-access'))).toBe(true);
});
