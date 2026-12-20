import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1PushRegistration } from './use-v1-push-registration';

const native = vi.hoisted(() => ({
  available: true,
  request: vi.fn(),
}));

vi.mock('@/lib/native-push', () => ({
  isNativePushAvailable: () => native.available,
  requestNativePush: native.request,
}));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

const getRegistration = vi.fn();

beforeEach(() => {
  native.available = true;
  native.request.mockReset().mockResolvedValue({ permission: 'granted', subscribed: true });
  getRegistration.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('useV1PushRegistration — 앱 셸', () => {
  it('켜져 있으면 마운트할 때 상태를 조회하고 focus 리스너를 건다', async () => {
    const addWindowListener = vi.spyOn(window, 'addEventListener');

    const { result } = renderHook(() => useV1PushRegistration());

    await waitFor(() => expect(result.current.isSubscribed).toBe(true));
    expect(native.request).toHaveBeenCalledWith('get-push-state');
    expect(addWindowListener).toHaveBeenCalledWith('focus', expect.any(Function));
  });

  it('앱이 답하기 전에는 구독 여부를 모르는 상태이고, 답하면 그 값이 알려진다', async () => {
    let answer: (value: { permission: string; subscribed: boolean }) => void = () => undefined;
    native.request.mockReturnValue(new Promise((resolve) => { answer = resolve; }));

    const { result } = renderHook(() => useV1PushRegistration());
    expect(result.current.isSubscriptionKnown).toBe(false);
    expect(result.current.isSubscribed).toBe(false);

    await act(async () => { answer({ permission: 'granted', subscribed: false }); });

    expect(result.current.isSubscriptionKnown).toBe(true);
    expect(result.current.isSubscribed).toBe(false);
  });

  it('enabled=false 면 상태 조회도 리스너도 걸지 않고 해지는 아무것도 하지 않는다', async () => {
    const addWindowListener = vi.spyOn(window, 'addEventListener');
    const addDocumentListener = vi.spyOn(document, 'addEventListener');

    const { result } = renderHook(() => useV1PushRegistration({ enabled: false }));
    let revoked: boolean | undefined;
    await act(async () => { revoked = await result.current.unsubscribe({ reason: 'sign-out' }); });

    expect(native.request).not.toHaveBeenCalled();
    expect(addWindowListener).not.toHaveBeenCalledWith('focus', expect.any(Function));
    expect(addDocumentListener).not.toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(revoked).toBe(false);
    expect(result.current.permission).toBe('unsupported');
  });
});

describe('useV1PushRegistration — 브라우저', () => {
  beforeEach(() => {
    native.available = false;
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { permission: 'default' });
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('켜져 있으면 마운트할 때 구독 여부를 확인한다', async () => {
    renderHook(() => useV1PushRegistration());

    await waitFor(() => expect(getRegistration).toHaveBeenCalled());
  });

  it('구독 확인이 끝나기 전에는 모르는 상태이고, 구독이 있으면 알려진 구독 상태가 된다', async () => {
    let lookup: (registration: unknown) => void = () => undefined;
    getRegistration.mockReturnValue(new Promise((resolve) => { lookup = resolve; }));

    const { result } = renderHook(() => useV1PushRegistration());
    await waitFor(() => expect(result.current.permission).toBe('default'));
    expect(result.current.isSubscriptionKnown).toBe(false);
    expect(result.current.isSubscribed).toBe(false);

    await act(async () => { lookup({ pushManager: { getSubscription: () => Promise.resolve({ endpoint: 'e' }) } }); });

    expect(result.current.isSubscriptionKnown).toBe(true);
    expect(result.current.isSubscribed).toBe(true);
  });

  it('등록된 서비스워커가 없으면 구독 없음으로 알려진다', async () => {
    const { result } = renderHook(() => useV1PushRegistration());

    await waitFor(() => expect(result.current.isSubscriptionKnown).toBe(true));
    expect(result.current.isSubscribed).toBe(false);
  });

  it('구독 확인이 실패하면 계속 모르는 상태로 남는다', async () => {
    getRegistration.mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useV1PushRegistration());
    await waitFor(() => expect(getRegistration).toHaveBeenCalled());
    await act(async () => {});

    expect(result.current.isSubscriptionKnown).toBe(false);
  });

  it('해지하면 구독 없음으로 알려진다', async () => {
    getRegistration.mockResolvedValue({ pushManager: { getSubscription: () => Promise.resolve({ endpoint: 'e', unsubscribe: () => Promise.resolve(true) }) } });
    const { result } = renderHook(() => useV1PushRegistration());
    await waitFor(() => expect(result.current.isSubscribed).toBe(true));

    await act(async () => { await result.current.unsubscribe({ skipServerUnsubscribe: true }); });

    expect(result.current.isSubscriptionKnown).toBe(true);
    expect(result.current.isSubscribed).toBe(false);
  });

  it('enabled=false 면 구독 여부를 확인하지 않는다', async () => {
    const { result } = renderHook(() => useV1PushRegistration({ enabled: false }));
    await act(async () => { await result.current.unsubscribe({ reason: 'sign-out' }); });

    expect(getRegistration).not.toHaveBeenCalled();
  });
});
