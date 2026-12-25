import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1MarketingConsentState } from '@/types/api';
import { v1SettingsFixture } from '@/test/msw/fixtures';
import { server } from '@/test/msw/server';
import { NotificationSettingsPageClient } from './notification-settings-page-client';

let searchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => searchParams,
  usePathname: () => '/my/settings/notifications',
}));

vi.mock('@/hooks/use-v1-push-registration', () => ({
  useV1PushRegistration: () => ({
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    permission: 'unsupported',
    isSubscribed: false,
    isSubscriptionKnown: true,
    isPending: false,
  }),
}));

const PROCESSED_AT = '2026-12-19T05:35:00.000Z'; // 2026.12.19 14:35 KST

/** A stateful stand-in for the server: GET reads what the last PUT wrote, as the real API does. */
let current: V1MarketingConsentState;

function serveSettings(marketingConsent: V1MarketingConsentState) {
  current = marketingConsent;
  server.use(
    http.get('*/api/v1/me/settings', () => HttpResponse.json({
      status: 'success',
      data: {
        ...v1SettingsFixture,
        notifications: { ...v1SettingsFixture.notifications, marketingEnabled: current.marketingEnabled },
        marketingConsent: current,
      },
      timestamp: PROCESSED_AT,
    })),
  );
}

/** Records the body the toggle sends and answers like the server does. */
function servePut(status = 200) {
  const bodies: Array<{ enabled: boolean }> = [];
  server.use(
    http.put('*/api/v1/me/marketing-consent', async ({ request }) => {
      const body = (await request.json()) as { enabled: boolean };
      bodies.push(body);
      if (status !== 200) {
        return HttpResponse.json(
          { status: 'error', statusCode: status, code: 'PERMISSION_DENIED', message: '활성 계정만 바꿀 수 있어요.' },
          { status },
        );
      }
      current = {
        marketingEnabled: body.enabled,
        consentedAt: body.enabled ? PROCESSED_AT : null,
        source: body.enabled ? 'settings' : null,
        nextReconfirmDueAt: body.enabled ? '2028-12-18T15:00:00.000Z' : null,
      };
      return HttpResponse.json({ status: 'success', data: { ...current, processedAt: PROCESSED_AT }, timestamp: PROCESSED_AT });
    }),
  );
  return bodies;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <NotificationSettingsPageClient />
    </QueryClientProvider>,
  );
}

const off: V1MarketingConsentState = { marketingEnabled: false, consentedAt: null, source: null, nextReconfirmDueAt: null };
const signupConsent: V1MarketingConsentState = {
  marketingEnabled: true,
  consentedAt: '2024-12-19T05:32:00.000Z',
  source: 'signup',
  nextReconfirmDueAt: '2026-12-18T15:00:00.000Z',
};

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('NotificationSettingsPageClient 광고성 정보', () => {
  beforeEach(() => {
    searchParams = new URLSearchParams();
  });

  it('켜면 동의를 보내고, 처리 시각을 알린 뒤 동의 날짜를 보여 준다', async () => {
    serveSettings(off);
    const bodies = servePut();
    const user = userEvent.setup();
    renderPage();

    const toggle = await screen.findByRole('switch', { name: '광고성 정보 받기' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('대회 접수·이벤트·제휴 혜택 광고를 앱 푸시로 보내요')).toBeInTheDocument();

    await user.click(toggle);

    expect(await screen.findByText('광고 알림을 켰어요 · 팀밋 · 2026.12.19 14:35 처리')).toBeInTheDocument();
    expect(bodies).toEqual([{ enabled: true }]);
    await waitFor(() => expect(screen.getByRole('switch', { name: '광고성 정보 받기' })).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByText('대회 접수·이벤트·제휴 혜택 광고 · 2026년 12월 19일 알림 설정에서 동의했어요')).toBeInTheDocument();
  });

  it('가입 때 동의한 상태에서 끄면 철회를 보내고 꺼진 상태로 돌아간다', async () => {
    serveSettings(signupConsent);
    const bodies = servePut();
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('대회 접수·이벤트·제휴 혜택 광고 · 2024년 12월 19일 가입할 때 동의했어요')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: '광고성 정보 받기' }));

    expect(await screen.findByText('광고 알림을 껐어요 · 팀밋 · 2026.12.19 14:35 처리')).toBeInTheDocument();
    expect(bodies).toEqual([{ enabled: false }]);
    await waitFor(() => expect(screen.getByRole('switch', { name: '광고성 정보 받기' })).toHaveAttribute('aria-checked', 'false'));
  });

  it('동의 기록 없이 켜져만 있던 값은 꺼짐으로 보이고, 누르면 새로 동의한다', async () => {
    serveSettings({ marketingEnabled: true, consentedAt: null, source: null, nextReconfirmDueAt: null });
    const bodies = servePut();
    const user = userEvent.setup();
    renderPage();

    const toggle = await screen.findByRole('switch', { name: '광고성 정보 받기' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await user.click(toggle);

    await waitFor(() => expect(bodies).toEqual([{ enabled: true }]));
  });

  it('저장에 실패하면 이유를 보여 주고 스위치는 그대로 둔다', async () => {
    serveSettings(off);
    servePut(403);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('switch', { name: '광고성 정보 받기' }));

    expect(await screen.findByText('저장하지 못했어요')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '광고성 정보 받기' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText(/광고 알림을 켰어요/)).not.toBeInTheDocument();
  });

  it('2년 확인 안내로 열면 동의 날짜와 다음 확인 달을 맨 위에서 알린다', async () => {
    searchParams = new URLSearchParams('notice=marketing-reconfirm');
    serveSettings(signupConsent);
    renderPage();

    expect(await screen.findByRole('heading', { name: '광고성 정보 수신 동의를 확인해 주세요' })).toBeInTheDocument();
    expect(screen.getByText(/2024년 12월 19일 가입할 때 앱 푸시 광고 수신에 동의했어요/)).toBeInTheDocument();
    expect(screen.getByText('2024년 12월 19일 동의 · 다음 확인 2026년 12월')).toBeInTheDocument();
  });

  it('이미 끈 회원이 확인 안내로 들어오면 확인할 동의가 없어 안내를 띄우지 않는다', async () => {
    searchParams = new URLSearchParams('notice=marketing-reconfirm');
    serveSettings(off);
    renderPage();

    await screen.findByRole('switch', { name: '광고성 정보 받기' });
    expect(screen.queryByRole('heading', { name: '광고성 정보 수신 동의를 확인해 주세요' })).not.toBeInTheDocument();
  });
});
