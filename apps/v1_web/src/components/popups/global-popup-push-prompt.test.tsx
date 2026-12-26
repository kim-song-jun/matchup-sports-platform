/**
 * The Android app's notification ask rides on GlobalPopup: app update → privacy notice → admin notice → this → ad.
 * The native shell is faked at its bridge: it answers each posted message with the result event.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';
import { waitForOverlayHistory } from '@/lib/overlay-history';
import { V1_USER_ID_KEY } from '@/lib/session-storage';
import { createV1PublicPopupAdFixture } from '@/test/msw/ads-fixtures';
import { privacyNoticeFixture, privacyNoticeResponse } from '@/test/msw/privacy-notice-handlers';
import { GlobalPopup } from './global-popup';

const { pathnameMock, updateGate, trackEvent } = vi.hoisted(() => ({
  pathnameMock: vi.fn<() => string>(),
  updateGate: { open: false, settled: true },
  trackEvent: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: pathnameMock,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/components/providers/native-app-update-gate', () => ({
  useNativeAppUpdateGateOpen: () => updateGate.open,
  useNativeAppUpdateGateSettled: () => updateGate.settled,
}));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));
vi.mock('@/lib/ad-events', () => ({ trackAdClick: vi.fn(), trackAdImpression: vi.fn() }));
vi.mock('@/lib/analytics', async (importOriginal) => ({ ...(await importOriginal<object>()), trackEvent }));

const ASK = '경기 소식을 놓치지 마세요';
const GUIDE = '휴대폰에서 팀밋 알림이 꺼져 있어요';
const MEMORY_KEY = 'teameet:v1:push-prompt';
const DAY = 24 * 60 * 60 * 1000;
const timestamp = '2026-12-20T03:00:00.000Z';
const ADMIN_NOTICE = {
  popupId: 'notice-1', title: '서비스 이용 안내', body: '이용 시간을 확인해 주세요.', content: null, contentVersion: 1,
  targetScreens: ['home'], targetPaths: [], linkUrl: null, linkLabel: null, publishedAt: '2026-11-01T00:00:00.000Z',
};
const ad = createV1PublicPopupAdFixture({ campaignId: 'campaign-a', headline: '이번 주말, 새 축구화 20% 할인' });

type Permission = 'default' | 'granted' | 'denied';
const phone = {
  permission: 'default' as Permission,
  subscribed: false,
  dialogAnswer: 'granted' as Permission,
  registrationFails: false,
  settingsOpens: true,
  /** Messages the shell never answers. */
  silent: [] as string[],
};
const posted: string[] = [];

function postMessage(raw: string | object) {
  const message = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { type: string; requestId: string };
  posted.push(message.type);
  if (phone.silent.includes(message.type)) return;
  if (message.type === 'request-notification-permission') {
    if (phone.permission !== 'granted') phone.permission = phone.dialogAnswer;
    phone.subscribed = phone.permission === 'granted' && !phone.registrationFails;
  }
  if (message.type === 'open-notification-settings' && phone.settingsOpens) {
    phone.permission = 'granted';
    phone.subscribed = !phone.registrationFails;
  }
  if (message.type === 'revoke-push-device') phone.subscribed = false;
  const detail = { requestId: message.requestId, permission: phone.permission, subscribed: phone.subscribed };
  queueMicrotask(() => window.dispatchEvent(new CustomEvent('teameet:native-push-result', { detail })));
}

const server = setupServer();

function serve({ adminNotice = false, withAd = false, privacy = false, memberAccess = false } = {}) {
  const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp });
  server.use(
    http.get('*/api/v1/auth/me', () => ok({
      user: { id: 'user-1', email: 'user-1@teameet.test', accountStatus: 'active', onboardingStatus: 'completed', authProvider: 'email' },
      profile: { displayName: '회원', nickname: '회원' },
      memberAccess,
      termsCompliance: { compliant: true, pendingRequiredDocumentIds: [], nextRoute: null },
    })),
    http.get('*/api/v1/terms/privacy-notice', () => ok(privacyNoticeResponse(privacy ? privacyNoticeFixture() : null))),
    http.get('*/api/v1/popups/active', () => ok({ popup: adminNotice ? ADMIN_NOTICE : null })),
    http.get('*/api/v1/ads/active', () => ok({ banner: null, popup: withAd ? ad : null })),
    http.get('*/api/v1/home', () => ok({})),
  );
}

function visit(pathname = '/home') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  pathnameMock.mockReturnValue(pathname);
  const tree = () => (
    <QueryClientProvider client={client}>
      <GlobalPopup />
    </QueryClientProvider>
  );
  const view = render(tree());
  return {
    ...view,
    goTo(next: string) {
      pathnameMock.mockReturnValue(next);
      view.rerender(tree());
    },
  };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}

const memory = () => JSON.parse(window.localStorage.getItem(MEMORY_KEY) ?? '{}') as Record<string, unknown>;
const remember = (state: Record<string, unknown>) => window.localStorage.setItem(MEMORY_KEY, JSON.stringify(state));
const sheets = () => [screen.queryByRole('dialog', { name: ASK }), screen.queryByRole('dialog', { name: GUIDE })].filter(Boolean);
const events = () => trackEvent.mock.calls.map(([name]) => name as string);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
  Object.assign(updateGate, { open: false, settled: true });
  Object.assign(phone, { permission: 'default', subscribed: false, dialogAnswer: 'granted', registrationFails: false, settingsOpens: true, silent: [] });
  posted.length = 0;
  window.TeameetNative = { postMessage };
  serve();
});

afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await waitForOverlayHistory();
  server.resetHandlers();
  delete window.TeameetNative;
  delete (window as unknown as { webkit?: unknown }).webkit;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe('Android app notification ask', () => {
  it('asks a signed-in member on the home screen and counts the view', async () => {
    visit();
    const sheet = await screen.findByRole('dialog', { name: ASK });
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(3);
    expect(within(sheet).getByRole('button', { name: '알림 받기' })).toBeInTheDocument();
    expect(trackEvent).toHaveBeenCalledWith('push_prompt_view', { attempt: 1, permission: 'default' });
    expect(posted).not.toContain('request-notification-permission');
  });

  it.each([
    ['the iPhone app', () => {
      (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { TeameetNative: { postMessage } } };
    }, '/home'],
    ['a browser', () => { delete window.TeameetNative; }, '/home'],
    ['a signed-out visitor', () => { window.localStorage.removeItem(V1_USER_ID_KEY); }, '/home'],
    ['a phone with push on', () => { Object.assign(phone, { permission: 'granted', subscribed: true }); }, '/home'],
    ['another screen', () => {}, '/matches'],
    ['an operator viewing a member', () => { serve({ memberAccess: true }); }, '/home'],
    ['a member who postponed three times', () => { remember({ deferrals: 3, lastDeferredAt: 0 }); }, '/home'],
    ['less than a day after the first 나중에', () => { remember({ deferrals: 1, lastDeferredAt: Date.now() - DAY + 60_000 }); }, '/home'],
    ['less than three days after the second', () => { remember({ deferrals: 2, lastDeferredAt: Date.now() - 2 * DAY }); }, '/home'],
    ['less than a day after refusing elsewhere, long after the second 나중에', () => {
      phone.permission = 'denied';
      remember({ deferrals: 2, lastDeferredAt: Date.now() - 9 * DAY, refusedAt: Date.now() - DAY + 60_000 });
    }, '/home'],
    ['a refusal by a member who postponed three times', () => {
      phone.permission = 'denied';
      remember({ deferrals: 3, lastDeferredAt: 0, refusedAt: 0 });
    }, '/home'],
    ['a member who switched push off in settings', () => {
      phone.permission = 'granted';
      remember({ accepted: true, turnedOff: true });
    }, '/home'],
    ['a denied phone that already saw the guide', () => { phone.permission = 'denied'; remember({ guideShown: true }); }, '/home'],
    ['the update dialog being up', () => { updateGate.open = true; }, '/home'],
  ])('stays away for %s', async (_name, arrange, path) => {
    arrange();
    visit(path);
    await settle();
    expect(sheets()).toHaveLength(0);
    expect(posted).not.toContain('request-notification-permission');
    expect(events()).not.toContain('push_prompt_view');
  });

  it.each([
    ['a day after the first 나중에', { deferrals: 1, lastDeferredAt: Date.now() - DAY - 60_000 }],
    ['three days after the second', { deferrals: 2, lastDeferredAt: Date.now() - 3 * DAY - 60_000 }],
  ])('asks again %s', async (_name, state) => {
    remember(state);
    visit();
    expect(await screen.findByRole('dialog', { name: ASK })).toBeInTheDocument();
  });

  it.each([
    ['나중에', async () => { await userEvent.setup().click(screen.getByRole('button', { name: '나중에' })); }],
    ['ESC', async () => { fireEvent.keyDown(document, { key: 'Escape' }); }],
    ['back', async () => { window.history.back(); }],
  ])('counts %s as one postponement and does not reopen on returning home', async (_name, dismiss) => {
    const view = visit();
    const sheet = await screen.findByRole('dialog', { name: ASK });
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
    await dismiss();
    await waitFor(() => expect(sheets()).toHaveLength(0));
    expect(memory().deferrals).toBe(1);
    expect(events()).toContain('push_prompt_defer');

    view.goTo('/matches');
    view.goTo('/home');
    await settle();
    expect(sheets()).toHaveLength(0);
  });

  it('registers on 알림 받기', async () => {
    visit();
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: ASK })).getByRole('button', { name: '알림 받기' }));
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('push_prompt_result', { attempt: 1, permission: 'default', outcome: 'enabled' }));
    expect(events()).toEqual(expect.arrayContaining(['push_prompt_accept', 'push_subscribe_complete']));
    expect(memory().accepted).toBe(true);
  });

  it('says where to turn it on after 허용 안 함, and shows no guide on the next open', async () => {
    phone.dialogAnswer = 'denied';
    visit();
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: ASK })).getByRole('button', { name: '알림 받기' }));
    expect(await screen.findByText('마이 → 알림 설정에서 언제든 켤 수 있어요')).toBeInTheDocument();
    expect(trackEvent).toHaveBeenCalledWith('push_prompt_result', { attempt: 1, permission: 'default', outcome: 'denied' });
    cleanup();

    visit();
    await settle();
    expect(sheets()).toHaveLength(0);
  });

  it('shows the settings guide a day after a refusal elsewhere, even after two 나중에', async () => {
    phone.dialogAnswer = 'denied';
    remember({ deferrals: 2, lastDeferredAt: Date.now() - 9 * DAY });
    const { result } = renderHook(() => useV1PushRegistration());
    await act(async () => { await result.current.subscribe(); });
    cleanup();

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + DAY + 60_000);
    visit();
    expect(await screen.findByRole('dialog', { name: GUIDE })).toBeInTheDocument();
  });

  it('offers the settings screen once to a phone that already refused, and registers on return', async () => {
    phone.permission = 'denied';
    visit();
    const sheet = await screen.findByRole('dialog', { name: GUIDE });
    expect(memory().guideShown).toBe(true);
    await userEvent.setup().click(within(sheet).getByRole('button', { name: '설정 열기' }));
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('push_prompt_result', { attempt: 1, permission: 'denied', outcome: 'enabled' }));
    expect(posted).toContain('open-notification-settings');
    expect(events()).toContain('push_prompt_open_settings');
  });

  it.each([
    ['the settings screen did not open', () => { phone.settingsOpens = false; }, 'denied', '마이 → 알림 설정에서 언제든 켤 수 있어요'],
    ['registration failed after the permission was given', () => { phone.registrationFails = true; }, 'failed', '지금은 알림을 켜지 못했어요. 마이 → 알림 설정에서 켜 주세요'],
  ])('says where to turn it on when %s from 설정 열기, and never asks again', async (_name, arrange, outcome, hint) => {
    phone.permission = 'denied';
    arrange();
    visit();
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: GUIDE })).getByRole('button', { name: '설정 열기' }));
    expect(await screen.findByText(hint)).toBeInTheDocument();
    expect(trackEvent).toHaveBeenCalledWith('push_prompt_result', { attempt: 1, permission: 'denied', outcome });
    expect(events()).not.toContain('push_subscribe_complete');
    cleanup();

    visit();
    await settle();
    expect(sheets()).toHaveLength(0);
  });

  it('connects silently on a later visit when registration failed the first time', async () => {
    phone.registrationFails = true;
    visit();
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: ASK })).getByRole('button', { name: '알림 받기' }));
    expect(await screen.findByText('지금은 알림을 켜지 못했어요. 마이 → 알림 설정에서 켜 주세요')).toBeInTheDocument();
    expect(trackEvent).toHaveBeenCalledWith('push_prompt_result', { attempt: 1, permission: 'default', outcome: 'failed' });
    cleanup();

    phone.registrationFails = false;
    visit();
    await waitFor(() => expect(phone.subscribed).toBe(true));
    await settle();
    expect(sheets()).toHaveLength(0);
  });

  it.each([
    ['알림 받기', 'default', ASK, 'request-notification-permission', '지금은 알림을 켜지 못했어요. 마이 → 알림 설정에서 켜 주세요'],
    ['설정 열기', 'denied', GUIDE, 'open-notification-settings', '알림이 켜졌는지 마이 → 알림 설정에서 확인해 주세요'],
  ] as const)('says where to check when %s gets no answer in time', async (button, permission, title, message, hint) => {
    phone.permission = permission;
    phone.silent = [message];
    visit();
    const sheet = await screen.findByRole('dialog', { name: title });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(within(sheet).getByRole('button', { name: button }));
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(await screen.findByText(hint)).toBeInTheDocument();
    expect(trackEvent).toHaveBeenCalledWith('push_prompt_result', { attempt: 1, permission, outcome: 'failed' });
  });

  it('waits for the app update check, and stays under the update dialog it asks for', async () => {
    updateGate.settled = false;
    const view = visit();
    await settle();
    expect(sheets()).toHaveLength(0);
    expect(events()).not.toContain('push_prompt_view');

    Object.assign(updateGate, { open: true, settled: true });
    view.goTo('/home');
    await settle();
    expect(sheets()).toHaveLength(0);
  });

  it('asks once the update check has answered with nothing to update', async () => {
    updateGate.settled = false;
    const view = visit();
    await settle();
    updateGate.settled = true;
    view.goTo('/home');
    expect(await screen.findByRole('dialog', { name: ASK })).toBeInTheDocument();
  });

  it('registers a phone that had said yes again after a sign-out, on any screen, without asking', async () => {
    phone.permission = 'granted';
    remember({ accepted: true });
    visit('/matches');
    await waitFor(() => expect(phone.subscribed).toBe(true));
    await settle();
    expect(sheets()).toHaveLength(0);
    expect(events()).toEqual([]);
  });

  it('remembers a phone that is already on', async () => {
    Object.assign(phone, { permission: 'granted', subscribed: true });
    visit();
    await waitFor(() => expect(memory().accepted).toBe(true));
  });

  it.each([
    ['the privacy notice', { privacy: true }, async () => { await userEvent.setup().click(screen.getByRole('button', { name: '닫기' })); }],
    ['the admin notice', { adminNotice: true }, async () => { fireEvent.keyDown(document, { key: 'Escape' }); }],
  ])('rests for this visit when %s showed first', async (_name, options, dismiss) => {
    serve(options);
    visit();
    await screen.findByRole('dialog');
    await settle();
    expect(sheets()).toHaveLength(0);
    await dismiss();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await settle();
    expect(sheets()).toHaveLength(0);
  });

  it('keeps the home ad back for the visit it was shown in', async () => {
    serve({ withAd: true });
    visit();
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: ASK })).getByRole('button', { name: '나중에' }));
    await settle();
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });

  it('lets the home ad take its turn when there is nothing to ask', async () => {
    remember({ deferrals: 3 });
    serve({ withAd: true });
    visit();
    await waitFor(() => expect(document.querySelectorAll('img')).toHaveLength(1));
  });

  it('asks nothing on a phone that cannot keep the record', async () => {
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === MEMORY_KEY) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    visit();
    await settle();
    expect(sheets()).toHaveLength(0);
  });

  it('keeps a member\'s "off" when push is merely seen on, and lifts it when they switch it on', async () => {
    Object.assign(phone, { permission: 'granted', subscribed: true });
    remember({ accepted: true, turnedOff: true });
    visit();
    const { result } = renderHook(() => useV1PushRegistration());
    await waitFor(() => expect(result.current.isSubscribed).toBe(true));
    await settle();
    expect(memory().turnedOff).toBe(true);

    await act(async () => { await result.current.subscribe(); });
    expect(memory().turnedOff).toBe(false);
  });

  it('records only the settings switch, not a sign-out, as turned off', async () => {
    const { result } = renderHook(() => useV1PushRegistration());
    await act(async () => { await result.current.unsubscribe({ reason: 'sign-out' }); });
    expect(memory().turnedOff).toBeFalsy();
    await act(async () => { await result.current.unsubscribe(); });
    expect(memory().turnedOff).toBe(true);
  });
});
