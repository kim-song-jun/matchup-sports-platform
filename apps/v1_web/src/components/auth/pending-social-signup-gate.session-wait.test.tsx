import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createV1QueryClient } from '@/lib/query-client';
import { hasStoredV1Session, saveStoredV1Session } from '@/lib/session-storage';
import { PendingSocialSignupGate } from './pending-social-signup-gate';
import { RequireAuth } from './require-auth';
import { useSessionWaiting } from './session-wait';

const mocks = vi.hoisted(() => ({
  pathname: '/my',
  replace: vi.fn(),
  disconnectV1Socket: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/v1-socket', () => ({ disconnectV1Socket: mocks.disconnectV1Socket }));
vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

const SHELL_LABEL = '셸 버튼';
const lifecycle = { mounts: 0, unmounts: 0 };

function ShellProbe() {
  useEffect(() => {
    lifecycle.mounts += 1;
    return () => { lifecycle.unmounts += 1; };
  }, []);
  return <button type="button">{SHELL_LABEL}</button>;
}

function Waiting() {
  return <output data-testid="waiting">{String(useSessionWaiting())}</output>;
}

let meRequests: number;
let answerMe: (response: Response) => void;

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function meAnswer(onboardingStatus: string, compliant: boolean) {
  return jsonResponse(200, {
    status: 'success',
    data: {
      user: { id: 'u1', onboardingStatus },
      termsCompliance: { compliant, pendingRequiredDocumentIds: [], nextRoute: null },
    },
    timestamp: 't',
  });
}

function unauthenticated() {
  return jsonResponse(401, {
    status: 'error', statusCode: 401, code: 'UNAUTHENTICATED', message: 'UNAUTHENTICATED', details: null, requestId: 'r', timestamp: 't',
  });
}

function renderGate(children: ReactNode = <ShellProbe />) {
  const queryClient = createV1QueryClient();
  const wrap = (node: ReactNode) => <QueryClientProvider client={queryClient}><PendingSocialSignupGate selfOpening={<Waiting />}>{node}</PendingSocialSignupGate></QueryClientProvider>;
  const view = render(wrap(children));
  return { ...view, rerenderGate: () => view.rerender(wrap(children)) };
}

const shellWrapper = () => screen.getByText(SHELL_LABEL).closest('.tm-session-wait-shell');
const overlay = () => document.querySelector<HTMLElement>('.tm-session-wait-overlay');

describe('app gate while the first /auth/me answer is on its way', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    saveStoredV1Session({ userId: 'user-1' });
    mocks.pathname = '/my';
    mocks.replace.mockReset();
    mocks.disconnectV1Socket.mockReset();
    lifecycle.mounts = 0;
    lifecycle.unmounts = 0;
    meRequests = 0;
    vi.stubGlobal('fetch', vi.fn((input: unknown) => {
      if (!String(input).includes('/auth/me')) return Promise.resolve(new Response('{}', { status: 404 }));
      meRequests += 1;
      return new Promise<Response>((resolve) => { answerMe = resolve; });
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('keeps the very same shell mounted, blocked behind a cover, and gives it back once the answer is fine', async () => {
    renderGate();
    await waitFor(() => expect(meRequests).toBe(1));

    const shellButton = screen.getByText(SHELL_LABEL);
    expect(shellWrapper()).toHaveAttribute('inert');
    expect(overlay()).not.toBeNull();
    expect(overlay()).toHaveTextContent('로그인 정보를 확인하고 있어요.');

    await act(async () => { answerMe(meAnswer('completed', true)); });

    await waitFor(() => expect(overlay()).toBeNull());
    expect(shellWrapper()).not.toHaveAttribute('inert');
    expect(screen.getByText(SHELL_LABEL)).toBe(shellButton);
    expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['a social signup that is not finished', meAnswer('social_profile_required', true), '/signup/social'],
    ['terms that need renewing', meAnswer('completed', false), '/terms?mode=renewal&redirect=%2Fmy'],
  ])('still sends %s to its screen and takes the shell away', async (_label, answer, route) => {
    renderGate();
    await waitFor(() => expect(meRequests).toBe(1));
    expect(mocks.replace).not.toHaveBeenCalled();

    await act(async () => { answerMe(answer); });

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(route));
    expect(screen.queryByText(SHELL_LABEL)).not.toBeInTheDocument();
    expect(overlay()).toBeNull();
    expect(lifecycle).toEqual({ mounts: 1, unmounts: 1 });
  });

  it('on a 401 drops the sign-in hint and hands the same shell back without a cover', async () => {
    renderGate();
    await waitFor(() => expect(meRequests).toBe(1));
    const shellButton = screen.getByText(SHELL_LABEL);

    await act(async () => { answerMe(unauthenticated()); });

    await waitFor(() => expect(overlay()).toBeNull());
    expect(hasStoredV1Session()).toBe(false);
    expect(shellWrapper()).not.toHaveAttribute('inert');
    expect(screen.getByText(SHELL_LABEL)).toBe(shellButton);
    expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
  });

  it('never covers or asks for a visitor without the sign-in hint', async () => {
    window.localStorage.clear();
    renderGate();

    await waitFor(() => expect(screen.getByText(SHELL_LABEL)).toBeInTheDocument());
    expect(overlay()).toBeNull();
    expect(shellWrapper()).not.toHaveAttribute('inert');
    expect(meRequests).toBe(0);
  });

  it('moves keyboard focus into the cover when the shell holding it turns inert', async () => {
    window.localStorage.clear();
    const view = renderGate();
    screen.getByText(SHELL_LABEL).focus();
    expect(document.activeElement).toBe(screen.getByText(SHELL_LABEL));

    saveStoredV1Session({ userId: 'user-1' });
    mocks.pathname = '/my/next';
    view.rerenderGate();

    await waitFor(() => expect(overlay()).not.toBeNull());
    expect(document.activeElement).toBe(overlay());
  });

  it('leaves focus alone when nothing in the page held it', async () => {
    renderGate();
    await waitFor(() => expect(overlay()).not.toBeNull());
    expect(document.activeElement).toBe(document.body);
  });

  describe('focus held by the shell when the wait starts (a field with autoFocus on a hard load)', () => {
    const field = () => screen.getByLabelText('이름');
    const withField = <input aria-label="이름" autoFocus />;

    it('is handed back to that field once the answer is fine', async () => {
      renderGate(withField);
      await waitFor(() => expect(meRequests).toBe(1));
      expect(document.activeElement).toBe(overlay());

      await act(async () => { answerMe(meAnswer('completed', true)); });

      await waitFor(() => expect(overlay()).toBeNull());
      expect(document.activeElement).toBe(field());
    });

    it('is not taken back from an element that got focus elsewhere in the meantime', async () => {
      renderGate(withField);
      await waitFor(() => expect(meRequests).toBe(1));
      const outside = document.body.appendChild(document.createElement('button'));
      outside.focus();

      await act(async () => { answerMe(meAnswer('completed', true)); });

      await waitFor(() => expect(overlay()).toBeNull());
      expect(document.activeElement).toBe(outside);
      outside.remove();
    });

    it('is left alone when the field left with the shell for a required screen', async () => {
      renderGate(withField);
      await waitFor(() => expect(meRequests).toBe(1));

      await act(async () => { answerMe(meAnswer('completed', false)); });

      await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
      expect(screen.queryByLabelText('이름')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(document.body);
    });
  });

  it('shows a protected page its own placeholder without the full-page auth frame while it waits', async () => {
    renderGate(<RequireAuth><div>마이페이지</div></RequireAuth>);
    await waitFor(() => expect(meRequests).toBe(1));

    expect(screen.queryByText('마이페이지')).not.toBeInTheDocument();
    // Desktop shell css moves <html> and <body> down for `.tm-auth-frame`, which shifts the whole page.
    expect(document.querySelector('.tm-auth-frame')).toBeNull();
  });

  describe('on a page anyone can view', () => {
    const PUBLIC_PATH = '/teams/team-1';
    let pressed: number;
    const page = (
      <>
        <ShellProbe />
        <button type="button" onClick={() => { pressed += 1; }}>목록 링크</button>
        <input aria-label="검색어" />
      </>
    );

    beforeEach(() => {
      pressed = 0;
      mocks.pathname = PUBLIC_PATH;
    });

    async function renderPending() {
      const view = renderGate(page);
      await waitFor(() => expect(meRequests).toBe(1));
      return view;
    }

    it('neither covers nor blocks while the answer is pending, but still reports the wait', async () => {
      await renderPending();

      expect(overlay()).toBeNull();
      expect(shellWrapper()).not.toHaveAttribute('inert');
      fireEvent.click(screen.getByText('목록 링크'));
      expect(pressed).toBe(1);
      expect(screen.getByTestId('waiting')).toHaveTextContent('true');
    });

    it('keeps the same shell and ends the wait for a normal account', async () => {
      await renderPending();
      const shellButton = screen.getByText(SHELL_LABEL);

      await act(async () => { answerMe(meAnswer('completed', true)); });

      await waitFor(() => expect(screen.getByTestId('waiting')).toHaveTextContent('false'));
      expect(screen.getByText(SHELL_LABEL)).toBe(shellButton);
      expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it.each([
      ['terms that need renewing', 'completed', false, `/terms?mode=renewal&redirect=${encodeURIComponent(PUBLIC_PATH)}`],
      ['social terms not agreed yet', 'social_terms_required', true, '/terms?mode=social'],
      ['a social profile not filled in yet', 'social_profile_required', true, '/signup/social'],
    ])('still sends %s to its screen and takes the shell away', async (_label, status, compliant, route) => {
      await renderPending();

      await act(async () => { answerMe(meAnswer(status, compliant)); });

      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(route));
      expect(screen.queryByText(SHELL_LABEL)).not.toBeInTheDocument();
    });

    it.each([
      ['401', () => unauthenticated(), false],
      ['a server error', () => jsonResponse(500, { status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: 'x', timestamp: 't' }), true],
    ])('on %s stays on the page with the same shell and ends the wait', async (_label, answer, keepsHint) => {
      await renderPending();
      const shellButton = screen.getByText(SHELL_LABEL);

      await act(async () => { answerMe(answer()); });

      await waitFor(() => expect(screen.getByTestId('waiting')).toHaveTextContent('false'));
      expect(hasStoredV1Session()).toBe(keepsHint);
      expect(screen.getByText(SHELL_LABEL)).toBe(shellButton);
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('covers a protected page reached while pending and uncovers on the way back, without a remount', async () => {
      const view = await renderPending();
      const field = screen.getByLabelText('검색어');
      fireEvent.change(field, { target: { value: '풋살' } });
      field.focus();

      mocks.pathname = '/teams/team-1/edit';
      view.rerenderGate();

      expect(overlay()).not.toBeNull();
      expect(shellWrapper()).toHaveAttribute('inert');
      expect(document.activeElement).toBe(overlay());

      mocks.pathname = PUBLIC_PATH;
      view.rerenderGate();

      expect(overlay()).toBeNull();
      expect(shellWrapper()).not.toHaveAttribute('inert');
      expect(screen.getByLabelText('검색어')).toBe(field);
      expect(field).toHaveValue('풋살');
      expect(document.activeElement).toBe(field);
      expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
      expect(meRequests).toBe(1);
    });
  });
});
