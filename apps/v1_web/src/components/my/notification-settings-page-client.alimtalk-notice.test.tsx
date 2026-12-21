import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1AlimtalkSettings } from '@/types/api';
import { NotificationSettingsPageClient } from './notification-settings-page-client';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';

const hooks = vi.hoisted(() => ({
  settings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/my/settings/notifications',
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return { ...actual, };
});
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-app-shell')>();
  return { ...actual, useV1Settings: hooks.settings, useV1UpdateSettings: hooks.updateSettings };
});

vi.mock('@/hooks/use-v1-push-registration', () => ({ useV1PushRegistration: vi.fn() }));

const NOTICE = /푸시를 받을 기기가 없을 때는 경기 전날 안내와 일정 변경을 인증한 번호\(010-\*\*\*\*-5678\)의 카카오톡 알림톡으로 대신 보내 드려요\./;
const FOOT = '「경기·대회」를 끄면 카카오톡 알림톡도 오지 않아요.';

const SHOWN: V1AlimtalkSettings = { available: true, maskedPhone: '010-****-5678', hasPushDevice: false };

function mockSettings(alimtalk: V1AlimtalkSettings) {
  hooks.settings.mockReturnValue({
    data: {
      notifications: {
        activityEnabled: true,
        matchEnabled: true,
        teamEnabled: true,
        teamMatchEnabled: true,
        chatEnabled: true,
        noticeEnabled: true,
        marketingEnabled: false,
      },
      marketingConsent: { marketingEnabled: false, consentedAt: null, source: null, nextReconfirmDueAt: null },
      alimtalk,
    },
    isError: false,
    refetch: vi.fn(),
  });
}

function mockPush(overrides: Partial<ReturnType<typeof useV1PushRegistration>> = {}) {
  vi.mocked(useV1PushRegistration).mockReturnValue({
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    permission: 'default',
    isSubscribed: false,
    isSubscriptionKnown: true,
    isPending: false,
    ...overrides,
  });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <NotificationSettingsPageClient />
    </QueryClientProvider>,
  );
}

describe('알림 설정 — 카카오 알림톡 안내 한 줄', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hooks.updateSettings.mockReturnValue({ mutate: vi.fn(), isPending: false });
    mockPush();
  });

  it('알림톡이 켜져 있고 번호가 인증됐고 푸시 수단이 없으면 가린 번호와 함께 안내를 보인다', () => {
    mockSettings(SHOWN);
    renderPage();

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByText(FOOT)).toBeInTheDocument();
  });

  it('안내는 푸시 스위치 바로 아래, 「받을 알림」 위에 놓인다', () => {
    mockSettings(SHOWN);
    renderPage();

    const pushSwitch = screen.getByRole('switch', { name: '푸시 알림 받기' });
    const notice = screen.getByText(NOTICE);
    const sectionLabel = screen.getByText('받을 알림');
    expect(pushSwitch.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.compareDocumentPosition(sectionLabel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sectionLabel.compareDocumentPosition(screen.getByText(FOOT)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each<[string, V1AlimtalkSettings]>([
    ['서버에서 알림톡이 꺼져 있으면', { ...SHOWN, available: false }],
    ['번호 인증이 없으면', { ...SHOWN, maskedPhone: null }],
    ['웹 구독이나 앱 기기가 있으면', { ...SHOWN, hasPushDevice: true }],
  ])('%s 안내도 각주도 보이지 않는다', (_label, alimtalk) => {
    mockSettings(alimtalk);
    renderPage();

    expect(screen.queryByText(/카카오톡 알림톡으로 대신 보내 드려요/)).not.toBeInTheDocument();
    expect(screen.queryByText(FOOT)).not.toBeInTheDocument();
  });

  it('서버는 푸시 수단이 없다고 알려도, 이 기기에서 방금 푸시를 켰으면 안내를 숨긴다', () => {
    mockSettings(SHOWN);
    mockPush({ permission: 'granted', isSubscribed: true });
    renderPage();

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('브라우저가 푸시를 지원하지 않아 스위치가 없는 회원에게도 안내를 보인다', () => {
    mockSettings(SHOWN);
    mockPush({ permission: 'unsupported' });
    renderPage();

    expect(screen.queryByRole('switch', { name: '푸시 알림 받기' })).not.toBeInTheDocument();
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });
});
