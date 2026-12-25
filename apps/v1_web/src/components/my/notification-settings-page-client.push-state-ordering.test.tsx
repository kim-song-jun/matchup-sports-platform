import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationSettingsPageClient } from './notification-settings-page-client';

// The real useV1PushRegistration runs here (only the browser APIs are stubbed): `permission` is set by a mount
// effect while the subscription lookup is still pending, which is the ordering that used to flash the
// "push is off on this device" note for subscribed readers.
const hooks = vi.hoisted(() => ({
  settings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/my/settings/notifications',
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-app-shell')>();
  return { ...actual, useV1Settings: hooks.settings, useV1UpdateSettings: hooks.updateSettings };
});
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

const AD_NOTE = '이 기기는 푸시가 꺼져 있어 광고 알림도 오지 않아요.';

type Registration = { pushManager: { getSubscription: () => Promise<{ endpoint: string } | null> } } | undefined;

function stubBrowserPush(getRegistration: () => Promise<Registration>) {
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'default' });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration } });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <NotificationSettingsPageClient />
    </QueryClientProvider>,
  );
}

const subscribedRegistration: Registration = { pushManager: { getSubscription: () => Promise.resolve({ endpoint: 'https://push.example/e' }) } };

beforeEach(() => {
  delete window.TeameetNative;
  hooks.updateSettings.mockReturnValue({ mutate: vi.fn(), isPending: false });
  hooks.settings.mockReturnValue({
    data: {
      notifications: {
        activityEnabled: true,
        matchEnabled: true,
        teamEnabled: true,
        teamMatchEnabled: true,
        chatEnabled: true,
        noticeEnabled: true,
        marketingEnabled: true,
      },
      marketingConsent: { marketingEnabled: true, consentedAt: '2026-11-01T00:00:00.000Z', source: 'settings', nextReconfirmDueAt: null },
      alimtalk: { available: false, maskedPhone: null, hasPushDevice: false },
    },
    isError: false,
    refetch: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.restoreAllMocks();
});

describe('광고 알림 안내 — 이 기기의 구독 상태가 확인되기 전에는 말하지 않는다', () => {
  it('이미 푸시를 켠 사람에게는 구독 확인이 끝나기 전에도, 끝난 뒤에도 안내가 뜨지 않는다', async () => {
    const lookup = deferred<Registration>();
    stubBrowserPush(() => lookup.promise);
    renderPage();
    await act(async () => {});

    // The browser was read (the push switch exists) but the subscription lookup is still pending.
    expect(screen.getByRole('switch', { name: '푸시 알림 받기' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();

    await act(async () => { lookup.resolve(subscribedRegistration); });

    expect(screen.getByRole('switch', { name: '푸시 알림 받기' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();
  });

  it('구독이 없다고 확인되면 그때 안내가 나타난다', async () => {
    const lookup = deferred<Registration>();
    stubBrowserPush(() => lookup.promise);
    renderPage();
    await act(async () => {});
    expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();

    await act(async () => { lookup.resolve(undefined); });

    expect(screen.getByText(AD_NOTE)).toBeInTheDocument();
  });

  it('구독 확인이 실패하면 아무것도 모르는 채이므로 단정하지 않는다', async () => {
    const lookup = deferred<Registration>();
    stubBrowserPush(() => lookup.promise);
    renderPage();
    await act(async () => {});

    await act(async () => { lookup.reject(new Error('service worker unavailable')); });

    expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();
  });
});
