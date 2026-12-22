import { QueryClient, useIsRestoring } from '@tanstack/react-query';
import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createV1Persister, PERSIST_STORAGE_KEY } from '@/lib/query-persist';
import { saveStoredV1Session } from '@/lib/session-storage';
import { PersistedQueryProvider } from './persisted-query-provider';

const nav = vi.hoisted(() => ({ pathname: '/teams' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

function Restoring() {
  return <output>{useIsRestoring() ? 'restoring' : 'ready'}</output>;
}

/** A store whose read finishes only when the test says so. */
function slowPersister() {
  let finishRead!: (stored: PersistedClient | undefined) => void;
  const persister = {
    restoreClient: vi.fn(() => new Promise<PersistedClient | undefined>((resolve) => { finishRead = resolve; })),
    persistClient: vi.fn(),
    removeClient: vi.fn(),
  } satisfies Persister;
  return { persister, finishRead: () => act(async () => { finishRead(undefined); }) };
}

/** One page that waits to hydrate before restoring, and one the app gate covers, which restores at once. */
const PAGES = [['/teams', false], ['/my', true]] as const;

function openPage(pathname: string, signedIn: boolean) {
  nav.pathname = pathname;
  if (signedIn) saveStoredV1Session({ userId: 'user-1' });
}

const provider = (client: QueryClient, persister: Persister, children: ReactNode = <Restoring />) => (
  <PersistedQueryProvider client={client} persistOptions={{ persister }}>{children}</PersistedQueryProvider>
);

describe('PersistedQueryProvider', () => {
  beforeEach(() => {
    nav.pathname = '/teams';
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it.each(PAGES)('ends restoring on %s (signed in: %s) when the stored cache cannot be read, reports it and drops the stored value', async (pathname, signedIn) => {
    openPage(pathname, signedIn);
    // The library logs a failed restore outside production.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.localStorage.setItem(PERSIST_STORAGE_KEY, '{broken');
    const onSuccess = vi.fn();
    const onError = vi.fn();

    render(
      <PersistedQueryProvider client={new QueryClient()} persistOptions={{ persister: createV1Persister() }} onSuccess={onSuccess} onError={onError}>
        <Restoring />
      </PersistedQueryProvider>,
    );

    await waitFor(() => expect(screen.getByText('ready')).toBeInTheDocument());
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(PERSIST_STORAGE_KEY)).toBeNull();
  });

  it('saves cache changes only after the restore has finished, and stops after unmount', async () => {
    const client = new QueryClient();
    const { persister, finishRead } = slowPersister();
    const view = render(provider(client, persister));

    act(() => { client.setQueryData(['before'], 1); });
    expect(screen.getByText('restoring')).toBeInTheDocument();
    expect(persister.persistClient).not.toHaveBeenCalled();

    await finishRead();
    expect(screen.getByText('ready')).toBeInTheDocument();
    act(() => { client.setQueryData(['after'], 1); });
    expect(persister.persistClient).toHaveBeenCalled();

    view.unmount();
    persister.persistClient.mockClear();
    client.setQueryData(['unmounted'], 1);
    expect(persister.persistClient).not.toHaveBeenCalled();
  });

  it('never starts saving when it unmounts before the restore finishes', async () => {
    const client = new QueryClient();
    const { persister, finishRead } = slowPersister();
    const view = render(provider(client, persister));

    view.unmount();
    await finishRead();
    client.setQueryData(['late'], 1);

    expect(persister.persistClient).not.toHaveBeenCalled();
  });

  it('follows a new client without reading the store again', async () => {
    const first = new QueryClient();
    const second = new QueryClient();
    const { persister, finishRead } = slowPersister();
    const view = render(provider(first, persister));
    await finishRead();

    view.rerender(provider(second, persister));
    persister.persistClient.mockClear();

    first.setQueryData(['old client'], 1);
    expect(persister.persistClient).not.toHaveBeenCalled();
    act(() => { second.setQueryData(['new client'], 1); });
    expect(persister.persistClient).toHaveBeenCalled();
    expect(persister.restoreClient).toHaveBeenCalledTimes(1);
  });

  it.each(PAGES)('reads the store once and still becomes ready on %s (signed in: %s) under strict mode double effects', async (pathname, signedIn) => {
    openPage(pathname, signedIn);
    const { persister, finishRead } = slowPersister();
    render(<StrictMode>{provider(new QueryClient(), persister)}</StrictMode>);
    await finishRead();

    expect(screen.getByText('ready')).toBeInTheDocument();
    expect(persister.restoreClient).toHaveBeenCalledTimes(1);
  });
});
