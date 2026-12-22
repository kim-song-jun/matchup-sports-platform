import { dehydrate, QueryClient } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { lazy, startTransition, Suspense, useLayoutEffect, type ComponentType } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1MasterRegions } from '@/hooks/use-v1-api';
import { v1Keys } from '@/lib/query-keys';
import { PERSIST_BUSTER, PERSIST_STORAGE_KEY } from '@/lib/query-persist';
import { saveStoredV1Session } from '@/lib/session-storage';
import { Providers } from './providers';

const nav = vi.hoisted(() => ({
  pathname: '/teams',
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/providers/notification-socket-bridge', () => ({ NotificationSocketBridge: () => null }));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

let container: HTMLElement;
let root: Root;
let recoverable: unknown[];
let requested: string[];
let answerMe: (response: Response) => void;
let skeletonsShown: number;
let colorSchemeListeners: Set<(event: { matches: boolean }) => void>;

const asked = (path: string) => requested.some((url) => url.startsWith(path));
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const cover = () => container.querySelector('.tm-session-wait-overlay');
const shell = () => container.querySelector('.tm-session-wait-shell');

function ListPage() {
  const regions = useV1MasterRegions();
  return <p data-page="list">서버가 그린 목록 {regions.data?.map((region) => region.name).join()}</p>;
}

function OtherPage() {
  return <p data-page="other">다른 화면</p>;
}

/** React also renders a fallback it never commits; a layout effect runs only when it reaches the screen. */
function LoadingSkeleton() {
  useLayoutEffect(() => { skeletonsShown += 1; }, []);
  return <p>뼈대</p>;
}

/** The app router's shape: `loading.tsx` is a Suspense boundary, keyed by route, below every provider. */
function tree(path: string, Page: ComponentType) {
  return <Providers><Suspense key={path} fallback={<LoadingSkeleton />}><Page /></Suspense></Providers>;
}

/** Hydrates server HTML while the page's own chunk is still loading, and lets every mount-time update run. */
async function openPage(path: string, { signedIn = false } = {}) {
  nav.pathname = path;
  container.innerHTML = renderToString(tree(path, ListPage));
  const serverPage = container.querySelector('[data-page="list"]');
  expect(serverPage).not.toBeNull();
  // The server never knows about the session, so the hint appears only after its render.
  if (signedIn) saveStoredV1Session({ userId: 'user-1' });

  let chunkArrived!: (module: { default: ComponentType }) => void;
  const chunk = new Promise<{ default: ComponentType }>((resolve) => { chunkArrived = resolve; });
  const LatePage = lazy(() => chunk);
  await act(async () => {
    root = hydrateRoot(container, tree(path, LatePage), { onRecoverableError: (error) => recoverable.push(error) });
  });
  await settle();

  return {
    async chunkArrives() {
      await act(async () => { chunkArrived({ default: ListPage }); });
      await settle();
    },
    expectServerPageKept() {
      expect(skeletonsShown).toBe(0);
      expect(container.querySelector('[data-page="list"]')).toBe(serverPage);
      expect(recoverable).toEqual([]);
    },
  };
}

function signedInAnswer() {
  return new Response(JSON.stringify({
    status: 'success',
    data: {
      user: { id: 'user-1', onboardingStatus: 'completed' },
      termsCompliance: { compliant: true, pendingRequiredDocumentIds: [], nextRoute: null },
    },
    timestamp: 't',
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('app providers over server HTML whose page chunk is still loading', () => {
  beforeEach(() => {
    window.localStorage.clear();
    container = document.body.appendChild(document.createElement('div'));
    recoverable = [];
    requested = [];
    skeletonsShown = 0;
    colorSchemeListeners = new Set();
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
        if (query === '(prefers-color-scheme: dark)') colorSchemeListeners.add(listener);
      },
      removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => {
        colorSchemeListeners.delete(listener);
      },
    }));
    vi.stubGlobal('fetch', vi.fn((input: unknown) => {
      const path = String(input).replace(/^.*\/api\/v1/, '');
      requested.push(path);
      if (path === '/auth/me') return new Promise<Response>((resolve) => { answerMe = resolve; });
      return Promise.resolve(new Response('{}', { status: 404 }));
    }));
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  // Fails when the restore runs right after mount: a visitor without a session has no other early context change.
  // `/login` is not a public path, but the gate covers nobody without a stored session.
  it.each(['/teams', '/login'])('keeps the server page for a signed-out visitor on %s, and starts queries once the chunk arrives', async (path) => {
    const page = await openPage(path);
    page.expectServerPageKept();
    expect(asked('/master/regions')).toBe(false);

    await page.chunkArrives();

    page.expectServerPageKept();
    expect(asked('/master/regions')).toBe(true);
  });

  // Fails when the restore fills the cache before the page hydrates, even if `isRestoring` itself changes later.
  it('hydrates without a mismatch for a returning visitor and then shows the saved data', async () => {
    const earlierVisit = new QueryClient();
    earlierVisit.setQueryData(v1Keys.masterRegions(), [{ id: 'r1', name: '저장된 지역', parentId: null }]);
    window.localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify({
      buster: PERSIST_BUSTER, timestamp: Date.now(), clientState: dehydrate(earlierVisit),
    }));

    const page = await openPage('/teams');
    page.expectServerPageKept();
    expect(container).not.toHaveTextContent('저장된 지역');

    await page.chunkArrives();

    page.expectServerPageKept();
    expect(container).toHaveTextContent('저장된 지역');
    expect(asked('/master/regions')).toBe(false);
  });

  // Fails when the session wait is provided above the page: the wait starts right after mount for a signed-in viewer.
  it('keeps the server page when the session wait starts, and still holds popups until the session is known', async () => {
    const page = await openPage('/teams', { signedIn: true });
    page.expectServerPageKept();
    expect(cover()).toBeNull();
    expect(shell()).not.toHaveAttribute('inert');

    await page.chunkArrives();

    page.expectServerPageKept();
    expect(asked('/auth/me')).toBe(true);
    expect(asked('/popups/active')).toBe(false);

    await act(async () => { answerMe(signedInAnswer()); });
    await settle();

    page.expectServerPageKept();
    expect(asked('/popups/active')).toBe(true);
  });

  // Fails when the theme context value is rebuilt on every render: the theme shown stays light, only the provider renders again.
  it('keeps the server page when the theme provider renders again without a theme change', async () => {
    const page = await openPage('/teams');
    expect(colorSchemeListeners.size).toBeGreaterThan(0);

    await act(async () => { colorSchemeListeners.forEach((listener) => listener({ matches: true })); });
    await settle();
    page.expectServerPageKept();

    await page.chunkArrives();
    page.expectServerPageKept();
  });

  // Fails when a covered page waits for its chunk too: a chunk that never arrives would keep the whole app blocked.
  it('checks the session and lifts the cover on a protected page even if its chunk never arrives', async () => {
    await openPage('/my', { signedIn: true });

    expect(asked('/auth/me')).toBe(true);
    expect(cover()).not.toBeNull();
    expect(shell()).toHaveAttribute('inert');

    await act(async () => { answerMe(signedInAnswer()); });
    await settle();

    expect(cover()).toBeNull();
    expect(shell()).not.toHaveAttribute('inert');
  });

  it('starts queries when the viewer leaves a public page whose chunk never arrives', async () => {
    await openPage('/teams', { signedIn: true });
    expect(asked('/auth/me')).toBe(false);

    nav.pathname = '/matches';
    await act(async () => { startTransition(() => root.render(tree('/matches', OtherPage))); });
    await settle();

    expect(container.querySelector('[data-page="other"]')).not.toBeNull();
    expect(asked('/auth/me')).toBe(true);
  });
});
