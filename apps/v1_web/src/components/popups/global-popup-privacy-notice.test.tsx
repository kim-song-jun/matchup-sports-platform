/**
 * The privacy policy change notice rides on GlobalPopup so it can go first: privacy notice → admin notice → ad.
 * Closing it without "확인했어요" records nothing and hides it for this visit only; the next visit asks again.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForOverlayHistory } from '@/lib/overlay-history';
import { V1_USER_ID_KEY } from '@/lib/session-storage';
import { createV1PublicPopupAdFixture } from '@/test/msw/ads-fixtures';
import { privacyNoticeFixture, privacyNoticeResponse } from '@/test/msw/privacy-notice-handlers';
import { GlobalPopup } from './global-popup';

const { pathnameMock, updateGate } = vi.hoisted(() => ({ pathnameMock: vi.fn<() => string>(), updateGate: { open: false } }));

vi.mock('next/navigation', () => ({
  usePathname: pathnameMock,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/components/providers/native-app-update-gate', () => ({
  useNativeAppUpdateGateOpen: () => updateGate.open,
  useNativeAppUpdateGateSettled: () => true,
}));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));
vi.mock('@/lib/ad-events', () => ({ trackAdClick: vi.fn(), trackAdImpression: vi.fn() }));

const timestamp = '2026-12-20T03:00:00.000Z';
const SHEET = '개인정보처리방침이 바뀌었어요';
const notice = privacyNoticeFixture();
const ad = createV1PublicPopupAdFixture({ campaignId: 'campaign-a', headline: '이번 주말, 새 축구화 20% 할인' });
const ADMIN_NOTICE = {
  popupId: 'notice-1', title: '서비스 이용 안내', body: '이번 주 경기장 이용 시간을 확인해 주세요.', content: null, contentVersion: 1,
  targetScreens: ['home'], targetPaths: [], linkUrl: null, linkLabel: null, publishedAt: '2026-11-01T00:00:00.000Z',
};

const calls = { notice: 0, acknowledge: [] as unknown[] };
const server = setupServer();

function serve({
  required = true,
  compliant = true,
  adminNotice = null as typeof ADMIN_NOTICE | null,
  withAd = false,
  userId = 'user-1',
} = {}) {
  calls.notice = 0;
  calls.acknowledge = [];
  const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp });
  server.use(
    http.get('*/api/v1/auth/me', () => ok({
      user: { id: userId, email: `${userId}@teameet.test`, accountStatus: 'active', onboardingStatus: 'completed', authProvider: 'email' },
      profile: { displayName: '회원', nickname: '회원' },
      termsCompliance: { compliant, pendingRequiredDocumentIds: compliant ? [] : ['doc-new'], nextRoute: compliant ? null : '/terms?mode=renewal' },
    })),
    http.get('*/api/v1/terms/privacy-notice', () => {
      calls.notice += 1;
      return ok(privacyNoticeResponse(required ? notice : null));
    }),
    http.post('*/api/v1/terms/privacy-notice/acknowledge', async ({ request }) => {
      calls.acknowledge.push(await request.json());
      return ok({ documentId: notice.documentId, acknowledgedAt: timestamp });
    }),
    http.get('*/api/v1/popups/active', () => ok({ popup: adminNotice })),
    http.get('*/api/v1/ads/active', () => ok({ banner: null, popup: withAd ? ad : null })),
    http.get('*/api/v1/home', () => ok({})),
  );
}

function tree(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <GlobalPopup />
    </QueryClientProvider>
  );
}

/** One visit = one query cache; sessionStorage carries over until the test clears it (a new visit). */
function visit(pathname: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  pathnameMock.mockReturnValue(pathname);
  const view = render(tree(client));
  return {
    ...view,
    client,
    goTo(next: string) {
      pathnameMock.mockReturnValue(next);
      view.rerender(tree(client));
    },
  };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

/**
 * The sheet registers its ESC listener in passive effects, which can run a task after the DOM insertion `findByRole`
 * resolves on; a key pressed in between is lost. Initial focus lands after that flush.
 */
async function findSheetReadyForKeyboard() {
  const sheet = await screen.findByRole('dialog', { name: SHEET });
  await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
  return sheet;
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
  updateGate.open = false;
  serve();
});

afterEach(async () => {
  cleanup();
  await waitForOverlayHistory();
  server.resetHandlers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe('GlobalPopup privacy policy change notice', () => {
  it('shows the sheet with the effective date and every changed item to a member who has not confirmed', async () => {
    visit('/matches');

    const sheet = await screen.findByRole('dialog', { name: SHEET });
    expect(within(sheet).getByText('2026년 12월 20일부터 적용돼요 · 바뀐 내용 5가지')).toBeInTheDocument();
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(5);
    expect(within(sheet).getByText('카카오 알림톡 발송')).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: '전문 보기' })).toHaveAttribute('href', '/terms?document=privacy');
  });

  it('stays away when the server needs no notice, for a signed-out visitor, a member owing a renewal and on the terms screen', async () => {
    serve({ required: false });
    visit('/matches');
    await waitFor(() => expect(calls.notice).toBe(1));
    await settle();
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
    cleanup();

    serve();
    window.localStorage.clear();
    visit('/matches');
    await settle();
    expect(calls.notice).toBe(0);
    cleanup();

    serve({ compliant: false });
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    visit('/matches');
    await settle();
    expect(calls.notice).toBe(0);
    cleanup();

    serve();
    visit('/terms');
    await settle();
    expect(calls.notice).toBe(0);
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
  });

  it('records the confirmation with the shown version and closes', async () => {
    visit('/matches');
    const sheet = await screen.findByRole('dialog', { name: SHEET });

    await userEvent.setup().click(within(sheet).getByRole('button', { name: '확인했어요' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument());
    expect(calls.acknowledge).toEqual([{ documentId: notice.documentId }]);
  });

  it('closes on ✕ without a record, stays closed for the visit and comes back on the next visit', async () => {
    const first = visit('/matches');
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: SHEET })).getByRole('button', { name: '닫기' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument());

    first.goTo('/teams');
    await settle();
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
    cleanup();

    // Same tab, fresh page load: sessionStorage still remembers this visit.
    visit('/home');
    await settle();
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
    cleanup();

    window.sessionStorage.clear();
    visit('/home');
    expect(await screen.findByRole('dialog', { name: SHEET })).toBeInTheDocument();
    expect(calls.acknowledge).toEqual([]);
  });

  it('asks another member who signs in on the same tab after the first one closed it', async () => {
    const view = visit('/matches');
    await userEvent.setup().click(within(await screen.findByRole('dialog', { name: SHEET })).getByRole('button', { name: '닫기' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument());

    // Without a reload: the hook's own state must not carry the first member's dismissal over.
    serve({ userId: 'user-2' });
    await act(async () => {
      await view.client.invalidateQueries();
    });
    expect(await screen.findByRole('dialog', { name: SHEET })).toBeInTheDocument();
    cleanup();

    // A fresh page load in the same tab: the stored dismissal belongs to user-1 only.
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-2');
    visit('/home');
    expect(await screen.findByRole('dialog', { name: SHEET })).toBeInTheDocument();
    cleanup();

    serve({ userId: 'user-1' });
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    visit('/home');
    await settle();
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
    expect(calls.acknowledge).toEqual([]);
  });

  it('closes without a record when the screen changes or ESC is pressed', async () => {
    const view = visit('/matches');
    await screen.findByRole('dialog', { name: SHEET });
    view.goTo('/teams');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument());
    view.goTo('/matches');
    await settle();
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
    cleanup();

    // A move to a screen that never carries the notice (terms) counts as leaving too.
    window.sessionStorage.clear();
    const viaTerms = visit('/matches');
    await screen.findByRole('dialog', { name: SHEET });
    viaTerms.goTo('/terms');
    await settle();
    viaTerms.goTo('/matches');
    await settle();
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
    cleanup();

    window.sessionStorage.clear();
    visit('/matches');
    await findSheetReadyForKeyboard();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument());
    expect(calls.acknowledge).toEqual([]);
  });

  it('holds the admin notice popup until the privacy notice is closed', async () => {
    serve({ adminNotice: ADMIN_NOTICE });
    visit('/home');
    await screen.findByRole('dialog', { name: SHEET });
    await settle();
    expect(screen.queryByRole('dialog', { name: ADMIN_NOTICE.title })).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: '확인했어요' }));

    expect(await screen.findByRole('dialog', { name: ADMIN_NOTICE.title })).toBeInTheDocument();
  });

  it('holds the home ad while the privacy notice is up and lets it follow after confirmation', async () => {
    serve({ withAd: true });
    visit('/home');
    await screen.findByRole('dialog', { name: SHEET });
    await settle();
    expect(document.querySelectorAll('img')).toHaveLength(0);

    await userEvent.setup().click(screen.getByRole('button', { name: '확인했어요' }));

    const preloader = await waitFor(() => {
      const images = document.querySelectorAll('img');
      expect(images).toHaveLength(1);
      return images[0];
    });
    fireEvent.load(preloader);
    expect(await screen.findByRole('dialog', { name: ad.headline ?? '' })).toBeInTheDocument();
  });

  it('waits behind the mandatory app update dialog, holding the admin notice too', async () => {
    updateGate.open = true;
    serve({ adminNotice: ADMIN_NOTICE });
    const view = visit('/home');
    await waitFor(() => expect(calls.notice).toBe(1));
    await settle();
    expect(screen.queryByRole('dialog', { name: SHEET })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: ADMIN_NOTICE.title })).not.toBeInTheDocument();

    updateGate.open = false;
    view.goTo('/home');
    expect(await screen.findByRole('dialog', { name: SHEET })).toBeInTheDocument();
  });
});
