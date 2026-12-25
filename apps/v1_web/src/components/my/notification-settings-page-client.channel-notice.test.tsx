import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationSettingsPageClient } from './notification-settings-page-client';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '@/lib/app-store-links';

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
vi.mock('@/hooks/use-v1-push-registration', () => ({ useV1PushRegistration: vi.fn() }));

const AD_NOTE = '이 기기는 푸시가 꺼져 있어 광고 알림도 오지 않아요.';
const UNSUPPORTED_TITLE = '이 브라우저는 푸시를 받을 수 없어요';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1';
const KAKAOTALK_IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.9.5';
const CHROME_IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const IPAD_DESKTOP_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';

function mockSettings(marketingOn: boolean, alimtalkAvailable = false) {
  hooks.settings.mockReturnValue({
    data: {
      notifications: {
        activityEnabled: true,
        matchEnabled: true,
        teamEnabled: true,
        teamMatchEnabled: true,
        chatEnabled: true,
        noticeEnabled: true,
        marketingEnabled: marketingOn,
      },
      marketingConsent: marketingOn
        ? { marketingEnabled: true, consentedAt: '2026-11-01T00:00:00.000Z', source: 'settings', nextReconfirmDueAt: null }
        : { marketingEnabled: false, consentedAt: null, source: null, nextReconfirmDueAt: null },
      alimtalk: alimtalkAvailable
        ? { available: true, maskedPhone: '010-****-1234', hasPushDevice: false }
        : { available: false, maskedPhone: null, hasPushDevice: false },
    },
    isError: false,
    refetch: vi.fn(),
  });
}

function mockPush(overrides: Partial<ReturnType<typeof useV1PushRegistration>> = {}) {
  const push = {
    subscribe: vi.fn().mockResolvedValue(true),
    unsubscribe: vi.fn(),
    permission: 'default' as NotificationPermission | 'unsupported',
    isSubscribed: false,
    isSubscriptionKnown: true,
    isPending: false,
    ...overrides,
  };
  vi.mocked(useV1PushRegistration).mockReturnValue(push);
  return push;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <NotificationSettingsPageClient />
    </QueryClientProvider>,
  );
}

function setUserAgent(userAgent: string, maxTouchPoints = 0) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: maxTouchPoints });
}

describe('알림 설정 — 이 기기에서 닿지 않는 알림을 사실대로 밝힌다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete window.TeameetNative;
    hooks.updateSettings.mockReturnValue({ mutate: vi.fn(), isPending: false });
    mockSettings(false);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window.navigator, 'maxTouchPoints');
  });

  describe('광고 알림 — 동의는 켜져 있는데 이 기기 푸시가 꺼진 경우', () => {
    it('스위치 바로 아래에 오지 않는다고 밝히고, 광고 동의 스위치는 그대로 켜져 있다', () => {
      mockSettings(true);
      mockPush();
      renderPage();

      const ad = screen.getByRole('switch', { name: '광고성 정보 받기' });
      expect(screen.getByText(AD_NOTE)).toBeInTheDocument();
      expect(ad).toHaveAccessibleDescription(AD_NOTE);
      expect(ad).toHaveAttribute('aria-checked', 'true');
      expect(ad).toBeEnabled();
    });

    it('「푸시 켜기」를 누르면 이 기기 푸시를 켜는 일을 한다', async () => {
      mockSettings(true);
      const push = mockPush();
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '푸시 켜기' }));

      expect(push.subscribe).toHaveBeenCalledTimes(1);
    });

    it('켜는 중에는 버튼이 눌리지 않고 켜는 중이라고 한다', () => {
      mockSettings(true);
      mockPush({ isPending: true });
      renderPage();

      expect(screen.getByRole('button', { name: '켜는 중' })).toBeDisabled();
    });

    it('이 기기 푸시가 켜져 있으면 밝힐 것이 없다 (대조군)', () => {
      mockSettings(true);
      mockPush({ isSubscribed: true });
      renderPage();

      expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();
      expect(screen.getByRole('switch', { name: '광고성 정보 받기' })).not.toHaveAccessibleDescription(AD_NOTE);
    });

    it('이 기기의 구독 상태를 아직 모르면 오지 않는다고 말하지 않는다', () => {
      mockSettings(true);
      mockPush({ isSubscriptionKnown: false });
      renderPage();

      expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();
      expect(screen.getByRole('switch', { name: '광고성 정보 받기' })).not.toHaveAccessibleDescription(AD_NOTE);
    });

    it('광고 동의가 꺼져 있으면 오지 않는다는 말을 하지 않는다 (대조군)', () => {
      mockSettings(false);
      mockPush();
      renderPage();

      expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();
    });

    it('브라우저가 알림을 막아 둔 경우에는 사실만 밝히고 여기서 켤 버튼은 두지 않는다 (해제 방법은 위 안내가 말한다)', () => {
      mockSettings(true);
      mockPush({ permission: 'denied' });
      renderPage();

      expect(screen.getByText(AD_NOTE)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '푸시 켜기' })).not.toBeInTheDocument();
      expect(screen.getByText(/브라우저의 사이트 설정/)).toBeInTheDocument();
    });

    it('앱에서 휴대폰 알림이 막힌 경우에는 휴대폰 설정 열기로 이어진다', async () => {
      const messages: Array<{ type: string }> = [];
      window.TeameetNative = {
        postMessage: vi.fn((raw) => {
          const request = JSON.parse(raw) as { type: string; requestId: string };
          messages.push(request);
          window.dispatchEvent(new CustomEvent('teameet:native-push-result', {
            detail: { requestId: request.requestId, permission: 'denied', subscribed: false },
          }));
        }),
      };
      mockSettings(true);
      mockPush({ permission: 'denied' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '설정 열기' }));

      expect(messages).toEqual([expect.objectContaining({ type: 'open-notification-settings' })]);
    });
  });

  describe('푸시를 받을 수 없는 브라우저', () => {
    it('칸이 사라지는 대신 이유와 앱 설치 안내 버튼을 보여 준다', () => {
      mockPush({ permission: 'unsupported' });
      renderPage();

      expect(screen.getByRole('heading', { name: UNSUPPORTED_TITLE })).toBeInTheDocument();
      expect(screen.getByText(/지금은 알림함에서만 볼 수 있어요/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '앱 설치 안내 보기' })).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: '푸시 알림 받기' })).not.toBeInTheDocument();
      // The type switches below still render.
      expect(screen.getByRole('switch', { name: '채팅' })).toBeInTheDocument();
    });

    it('알림톡이 켜져 있는 회원에게는 「알림함에서만」이라고 말하지 않는다 (알림톡 안내와 어긋나지 않게)', () => {
      mockSettings(false, true);
      mockPush({ permission: 'unsupported' });
      renderPage();

      expect(screen.getByRole('heading', { name: UNSUPPORTED_TITLE })).toBeInTheDocument();
      expect(screen.queryByText(/알림함에서만/)).not.toBeInTheDocument();
      expect(screen.getByText(/이 브라우저로는 알림이 오지 않아요/)).toBeInTheDocument();
    });

    it('푸시를 받을 수 있는 브라우저에는 이 안내를 띄우지 않는다 (대조군)', () => {
      mockPush({ permission: 'default' });
      renderPage();

      expect(screen.queryByText(UNSUPPORTED_TITLE)).not.toBeInTheDocument();
      expect(screen.getByRole('switch', { name: '푸시 알림 받기' })).toBeInTheDocument();
    });

    it('브라우저를 아직 읽기 전(첫 화면)에는 「못 받는다」고 단정하지 않는다', () => {
      // The hook reports 'unsupported' until its mount effect reads the browser; server render never runs effects.
      mockPush({ permission: 'unsupported' });
      const queryClient = new QueryClient();
      const html = renderToString(
        <QueryClientProvider client={queryClient}>
          <NotificationSettingsPageClient />
        </QueryClientProvider>,
      );

      expect(html).toContain('받을 알림');
      expect(html).not.toContain(UNSUPPORTED_TITLE);
    });

    it('앱 안에서는 기기 상태를 아직 못 받았어도 「브라우저가 못 받는다」고 말하지 않는다', () => {
      window.TeameetNative = { postMessage: vi.fn() };
      mockPush({ permission: 'unsupported' });
      renderPage();

      expect(screen.queryByText(UNSUPPORTED_TITLE)).not.toBeInTheDocument();
    });

    it('광고 동의가 켜져 있어도 켤 수 없는 기기에 「푸시 켜기」를 내밀지 않는다', () => {
      mockSettings(true);
      mockPush({ permission: 'unsupported' });
      renderPage();

      expect(screen.getByText(UNSUPPORTED_TITLE)).toBeInTheDocument();
      expect(screen.queryByText(AD_NOTE)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '푸시 켜기' })).not.toBeInTheDocument();
    });

    it('앱 설치 안내를 열면 두 스토어 링크가 있고, 이 기기의 스토어가 먼저 눈에 띈다 (아이폰: 홈 화면 추가 안내 포함)', async () => {
      setUserAgent(IPHONE_UA);
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));

      const dialog = within(screen.getByRole('dialog', { name: '팀밋 앱 설치 안내' }));
      expect(dialog.getByRole('link', { name: /App Store/ })).toHaveAttribute('href', IOS_APP_STORE_URL);
      expect(dialog.getByRole('link', { name: /Google Play/ })).toHaveAttribute('href', ANDROID_PLAY_STORE_URL);
      expect(dialog.getByRole('link', { name: /App Store/ })).toHaveClass('tm-btn-primary');
      expect(dialog.getByRole('link', { name: /Google Play/ })).toHaveClass('tm-btn-neutral');
      expect(dialog.getByText(/공유 버튼에서 「홈 화면에 추가」/)).toBeInTheDocument();
      expect(dialog.queryByText(/Safari로 열어/)).not.toBeInTheDocument();
    });

    it.each([
      ['카카오톡 인앱 브라우저', KAKAOTALK_IOS_UA],
      ['iOS 크롬', CHROME_IOS_UA],
    ])('아이폰의 %s 에서는 홈 화면 추가가 안 되니 Safari 로 열라고 안내한다', async (_label, userAgent) => {
      setUserAgent(userAgent);
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));

      const dialog = within(screen.getByRole('dialog', { name: '팀밋 앱 설치 안내' }));
      expect(dialog.getByText(/Safari로 열어/)).toBeInTheDocument();
      expect(dialog.queryByText(/공유 버튼에서 「홈 화면에 추가」를 한 뒤 그 아이콘으로 열어 푸시 알림을 켜면/)).not.toBeInTheDocument();
      // The store links stay: they work from any browser.
      expect(dialog.getByRole('link', { name: /App Store/ })).toHaveClass('tm-btn-primary');
    });

    it('데스크톱 UA 를 보내는 아이패드 Safari 에도 홈 화면 추가 안내를 보인다', async () => {
      setUserAgent(IPAD_DESKTOP_SAFARI_UA, 5);
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));

      const dialog = within(screen.getByRole('dialog', { name: '팀밋 앱 설치 안내' }));
      expect(dialog.getByText(/공유 버튼에서 「홈 화면에 추가」/)).toBeInTheDocument();
      expect(dialog.queryByText(/Safari로 열어/)).not.toBeInTheDocument();
    });

    it('데스크톱 UA 를 보내는 아이패드 크롬에는 Safari 로 열라고 안내한다', async () => {
      setUserAgent(IPAD_DESKTOP_CHROME_UA, 5);
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));

      expect(within(screen.getByRole('dialog', { name: '팀밋 앱 설치 안내' })).getByText(/Safari로 열어/)).toBeInTheDocument();
    });

    it('터치가 없는 Mac Safari 에는 홈 화면 안내를 보이지 않는다', async () => {
      setUserAgent(IPAD_DESKTOP_SAFARI_UA, 0);
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));

      const dialog = within(screen.getByRole('dialog', { name: '팀밋 앱 설치 안내' }));
      expect(dialog.queryByText(/홈 화면에 추가/)).not.toBeInTheDocument();
    });

    it('안드로이드에서는 Google Play 가 먼저 눈에 띄고 홈 화면 추가 안내는 없다', async () => {
      setUserAgent(ANDROID_UA);
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));

      const dialog = within(screen.getByRole('dialog', { name: '팀밋 앱 설치 안내' }));
      expect(dialog.getByRole('link', { name: /Google Play/ })).toHaveClass('tm-btn-primary');
      expect(dialog.getByRole('link', { name: /App Store/ })).toHaveClass('tm-btn-neutral');
      expect(dialog.queryByText(/홈 화면에 추가/)).not.toBeInTheDocument();
    });

    it('데스크톱에서는 두 스토어를 같은 무게로 보여 준다', async () => {
      setUserAgent(DESKTOP_UA);
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));

      const dialog = within(screen.getByRole('dialog', { name: '팀밋 앱 설치 안내' }));
      expect(dialog.getByRole('link', { name: /App Store/ })).toHaveClass('tm-btn-neutral');
      expect(dialog.getByRole('link', { name: /Google Play/ })).toHaveClass('tm-btn-neutral');
    });

    it('안내를 닫으면 시트가 사라진다', async () => {
      mockPush({ permission: 'unsupported' });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole('button', { name: '앱 설치 안내 보기' }));
      await user.click(screen.getByRole('button', { name: '닫기' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
