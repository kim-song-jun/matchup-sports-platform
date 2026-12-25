import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearV1IdentityCache, v1Keys } from '@/lib/query-keys';
import type { V1AuthMe } from '@/types/api';

const me = (id: string, analyticsUserId: string | null | undefined): V1AuthMe => ({
  user: { id, email: null, onboardingStatus: 'completed' },
  profile: { displayName: '선수' },
  ...(analyticsUserId === undefined ? {} : { analyticsUserId }),
});

function queued(): unknown[][] {
  return (window.dataLayer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>));
}
const userIdSets = () =>
  queued().filter((c) => c[0] === 'set' && typeof c[1] === 'object' && c[1] !== null && 'user_id' in c[1]);
function heldUserId(): unknown {
  const sets = userIdSets();
  return sets.length === 0 ? undefined : (sets[sets.length - 1][1] as { user_id?: unknown }).user_id;
}

const ERROR_TIME = '2026-12-19T00:00:00.000Z';
let queryClient: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

async function mountBridge() {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', 'G-TEST123');
  const { AnalyticsUserIdBridge } = await import('./analytics-user-id-bridge');
  // Same module instance as the bridge's, or its instanceof check would not recognise the error.
  const { V1ApiError } = await import('@/lib/api-client');
  return { ...render(<AnalyticsUserIdBridge />, { wrapper }), V1ApiError };
}

beforeEach(() => {
  delete window.gtag;
  delete window.dataLayer;
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  vi.unstubAllEnvs();
  queryClient.clear();
});

describe('AnalyticsUserIdBridge', () => {
  it('sets user_id once the signed-in snapshot carries a value', async () => {
    await mountBridge();
    expect(userIdSets()).toHaveLength(0);

    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-1', 'hashed-1')); });

    expect(heldUserId()).toBe('hashed-1');
    expect(JSON.stringify(queued())).not.toContain('member-1');
  });

  it('picks up a snapshot that was already cached when it mounted', async () => {
    queryClient.setQueryData(v1Keys.authMe(), me('member-1', 'hashed-1'));
    await mountBridge();
    expect(heldUserId()).toBe('hashed-1');
  });

  it.each([
    ['the server switch is off', null],
    ['an older cached response has no such key', undefined],
  ])('sends no user_id when %s', async (_label, value) => {
    await mountBridge();
    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-1', value)); });
    expect(userIdSets()).toHaveLength(0);
  });

  it('clears user_id when sign-out empties the identity cache', async () => {
    await mountBridge();
    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-1', 'hashed-1')); });
    expect(heldUserId()).toBe('hashed-1');

    act(() => { clearV1IdentityCache(queryClient); });

    expect(heldUserId()).toBeUndefined();
    expect(userIdSets()).toHaveLength(2);
  });

  it('clears user_id when the session expires and the snapshot keeps its stale data', async () => {
    const { V1ApiError } = await mountBridge();
    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-1', 'hashed-1')); });

    await act(async () => {
      await queryClient
        .fetchQuery({
          queryKey: v1Keys.authMe(),
          queryFn: () => { throw new V1ApiError({ status: 'error', statusCode: 401, code: 'UNAUTHENTICATED', message: 'expired', timestamp: ERROR_TIME }); },
          staleTime: 0,
        })
        .catch(() => undefined);
    });

    expect(queryClient.getQueryData(v1Keys.authMe())).toBeDefined();
    expect(heldUserId()).toBeUndefined();
  });

  it('keeps user_id through a transient server error', async () => {
    const { V1ApiError } = await mountBridge();
    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-1', 'hashed-1')); });

    await act(async () => {
      await queryClient
        .fetchQuery({
          queryKey: v1Keys.authMe(),
          queryFn: () => { throw new V1ApiError({ status: 'error', statusCode: 503, code: 'UNAVAILABLE', message: 'later', timestamp: ERROR_TIME }); },
          staleTime: 0,
        })
        .catch(() => undefined);
    });

    expect(heldUserId()).toBe('hashed-1');
  });

  it('moves to the new member when another account signs in', async () => {
    await mountBridge();
    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-1', 'hashed-1')); });
    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-2', 'hashed-2')); });
    expect(heldUserId()).toBe('hashed-2');
  });

  it('stops listening once unmounted', async () => {
    const { unmount } = await mountBridge();
    unmount();
    act(() => { queryClient.setQueryData(v1Keys.authMe(), me('member-1', 'hashed-1')); });
    expect(userIdSets()).toHaveLength(0);
  });
});
