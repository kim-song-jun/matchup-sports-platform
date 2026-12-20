/**
 * A list page's server seed is the same response the browser would fetch right after hydration.
 * These tests pin when the browser may keep it (no request) and when it still has to ask.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1Keys } from '@/lib/query-keys';
import type { CursorPage, V1Match, V1Team } from '@/types/api';

const { v1GetMock } = vi.hoisted(() => ({ v1GetMock: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  v1Get: v1GetMock,
}));

import { useV1Matches, useV1TeamPages } from './use-v1-api';

const page = <T,>(id: string, extra: object = {}): CursorPage<T> => ({
  items: [{ id, ...extra } as unknown as T],
  nextCursor: 'next',
  pageInfo: { nextCursor: 'next', hasNext: true },
});
const seed = page<V1Match>('seed-match', { viewer: { state: 'guest' } });
const live = page<V1Match>('live-match', { viewer: { state: 'joined' } });

// Same staleTime as the app's client: with the library default (0) every seed is stale at once.
function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
}
function wrapperFor(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

beforeEach(() => {
  v1GetMock.mockReset().mockResolvedValue(live);
  window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('a fresh server seed for exactly this query', () => {
  it('is kept as the list data for a visitor without a session — no request', async () => {
    const { result } = renderHook(
      () => useV1Matches(undefined, { seed, seedFetchedAt: Date.now() - 5_000 }),
      { wrapper: wrapperFor(createClient()) },
    );
    await settle();

    expect(v1GetMock).not.toHaveBeenCalled();
    expect(result.current.data).toBe(seed);
    expect(result.current.isPlaceholderData).toBe(false);
  });

  it('still refetches at once for a signed-in viewer, whose rows carry viewer-specific fields', async () => {
    window.localStorage.setItem('teameet.v1.userId', 'user-1');
    const { result } = renderHook(
      () => useV1Matches(undefined, { seed, seedFetchedAt: Date.now() - 5_000 }),
      { wrapper: wrapperFor(createClient()) },
    );

    expect(result.current.data).toBe(seed);
    expect(result.current.isPlaceholderData).toBe(true);
    await waitFor(() => expect(result.current.data).toBe(live));
    expect(v1GetMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the first team page of the infinite list without a request', async () => {
    const teamSeed = page<V1Team>('seed-team');
    const { result } = renderHook(
      () => useV1TeamPages({ limit: 24 }, { seed: teamSeed, seedFetchedAt: Date.now() - 5_000 }),
      { wrapper: wrapperFor(createClient()) },
    );
    await settle();

    expect(v1GetMock).not.toHaveBeenCalled();
    expect(result.current.data?.pages).toEqual([teamSeed]);
    expect(result.current.hasNextPage).toBe(true);
  });
});

describe('a signed-in viewer whose browser has no stored session hint', () => {
  // The session cookie is httpOnly: a resolved /auth/me is the only sign of it the client can read.
  const me = { user: { id: 'user-1' } };
  const kept = { seed, seedFetchedAt: Date.now() - 5_000 };

  it('does not keep the anonymous seed while /auth/me is in the cache', async () => {
    const client = createClient();
    client.setQueryData(v1Keys.authMe(), me);
    const { result } = renderHook(() => useV1Matches(undefined, kept), { wrapper: wrapperFor(client) });

    expect(result.current.isPlaceholderData).toBe(true);
    await waitFor(() => expect(result.current.data).toBe(live));
    expect(v1GetMock).toHaveBeenCalledTimes(1);
  });

  it('does not fetch again when the list it already fetched is opened a second time', async () => {
    const client = createClient();
    client.setQueryData(v1Keys.authMe(), me);
    const first = renderHook(() => useV1Matches(undefined, kept), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(first.result.current.data).toBe(live));
    first.unmount();

    renderHook(() => useV1Matches(undefined, kept), { wrapper: wrapperFor(client) });
    await settle();

    expect(v1GetMock).toHaveBeenCalledTimes(1);
  });

  it('refetches a seed it kept before /auth/me resolved, once', async () => {
    const client = createClient();
    const { result } = renderHook(() => useV1Matches(undefined, kept), { wrapper: wrapperFor(client) });
    await settle();
    expect(v1GetMock).not.toHaveBeenCalled();
    expect(result.current.isPlaceholderData).toBe(false);

    act(() => { client.setQueryData(v1Keys.authMe(), me); });

    // Structural sharing rebuilds the page from both responses, so compare by value.
    await waitFor(() => expect(result.current.data).toEqual(live));
    await settle();
    expect(v1GetMock).toHaveBeenCalledTimes(1);
  });

  it('refetches the kept first page of the infinite team list too', async () => {
    const client = createClient();
    const teamSeed = page<V1Team>('seed-team');
    const teamLive = page<V1Team>('live-team');
    v1GetMock.mockResolvedValue(teamLive);
    const { result } = renderHook(
      () => useV1TeamPages({ limit: 24 }, { seed: teamSeed, seedFetchedAt: Date.now() - 5_000 }),
      { wrapper: wrapperFor(client) },
    );
    await settle();
    expect(v1GetMock).not.toHaveBeenCalled();

    act(() => { client.setQueryData(v1Keys.authMe(), me); });

    await waitFor(() => expect(result.current.data?.pages).toEqual([teamLive]));
  });

  it('keeps the seed for a visitor whose /auth/me was refused', async () => {
    const client = createClient();
    await client.prefetchQuery({ queryKey: v1Keys.authMe(), queryFn: () => Promise.reject(new Error('401')) });
    const { result } = renderHook(() => useV1Matches(undefined, kept), { wrapper: wrapperFor(client) });
    await settle();

    expect(v1GetMock).not.toHaveBeenCalled();
    expect(result.current.data).toBe(seed);
  });
});

describe('a seed that cannot stand in for a fresh response', () => {
  it.each([
    ['older than the stale time', () => Date.now() - 61_000],
    ['without a known fetch time', () => undefined],
  ])('%s is only shown until the refetch lands', async (_label, fetchedAt) => {
    const { result } = renderHook(
      () => useV1Matches(undefined, { seed, seedFetchedAt: fetchedAt() }),
      { wrapper: wrapperFor(createClient()) },
    );

    expect(result.current.data).toBe(seed);
    await waitFor(() => expect(result.current.data).toBe(live));
    expect(v1GetMock).toHaveBeenCalledTimes(1);
  });

  it('a server time ahead of the device clock does not stretch freshness', async () => {
    const before = Date.now();
    const { result } = renderHook(
      () => useV1Matches(undefined, { seed, seedFetchedAt: Date.now() + 10 * 60_000 }),
      { wrapper: wrapperFor(createClient()) },
    );
    await settle();

    expect(result.current.data).toBe(seed);
    expect(result.current.dataUpdatedAt).toBeGreaterThanOrEqual(before);
    expect(result.current.dataUpdatedAt).toBeLessThanOrEqual(Date.now());
  });
});

describe('hydration', () => {
  function List() {
    const query = useV1Matches(undefined, { seed, seedFetchedAt: Date.now() - 5_000 });
    return <p data-placeholder={String(query.isPlaceholderData)}>{query.data?.items[0]?.id}</p>;
  }
  function hydrate() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = renderToString(<QueryClientProvider client={createClient()}><List /></QueryClientProvider>);
    const serverMarkup = container.innerHTML;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<List />, { container, hydrate: true, wrapper: wrapperFor(createClient()) });
    return { container, serverMarkup, errors };
  }

  it('renders the seed on the server as before and adopts it only after hydrating, without a mismatch', async () => {
    const { container, serverMarkup, errors } = hydrate();
    await settle();

    expect(serverMarkup).toBe('<p data-placeholder="true">seed-match</p>');
    expect(errors).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('<p data-placeholder="false">seed-match</p>');
    expect(v1GetMock).not.toHaveBeenCalled();
  });

  it('hydrates a signed-in viewer onto the same markup and then fetches', async () => {
    window.localStorage.setItem('teameet.v1.userId', 'user-1');
    const { container, errors } = hydrate();

    await waitFor(() => expect(container.innerHTML).toBe('<p data-placeholder="false">live-match</p>'));
    expect(errors).not.toHaveBeenCalled();
    expect(v1GetMock).toHaveBeenCalledTimes(1);
  });
});
