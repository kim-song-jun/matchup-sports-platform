'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { BrandMark } from '@/components/v1-ui/brand-logo';
import './session-wait.css';

const SessionWaitContext = createContext(false);

/** True while the app gate waits for the first `/auth/me` answer. Surfaces that open on their own must stay closed. */
export function useSessionWaiting(): boolean {
  return useContext(SessionWaitContext);
}

/** Wrap only the surfaces that wait, never the page: a context change above a page that has not hydrated yet makes React drop its server HTML. */
export function SessionWaitProvider({ waiting, children }: { waiting: boolean; children: ReactNode }) {
  return <SessionWaitContext.Provider value={waiting}>{children}</SessionWaitContext.Provider>;
}

/**
 * Wraps the app shell in the same element in every gate branch, so the shell is never remounted while the session
 * is checked. `display: contents` keeps the wrapper out of layout. `covered` makes the shell `inert`, which also
 * removes it from the accessibility tree and tab order; on public pages the shell waits without being covered.
 */
export function SessionWaitShell({ covered, children }: { covered: boolean; children: ReactNode }) {
  return <div className="tm-session-wait-shell" inert={covered}>{children}</div>;
}

export function SessionWaitBrand() {
  return (
    <div>
      <div className="tm-auth-logo" style={{ background: 'var(--surface)', boxShadow: 'inset 0 0 0 1px var(--grey200)' }}>
        <BrandMark size={42} alt="Teameet" />
      </div>
      <h1 className="tm-text-heading tm-auth-title">Teameet</h1>
      <p className="tm-text-body tm-auth-sub">로그인 정보를 확인하고 있어요.</p>
    </div>
  );
}

/** Fixed, input-blocking cover over the inert shell. Stays transparent for the first moments (see the css). */
export function SessionWaitOverlay() {
  const ref = useRef<HTMLDivElement>(null);
  const heldFocus = useRef<HTMLElement | null>(null);

  // Focus inside the shell would otherwise fall to <body> when the shell turns inert.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active !== ref.current) {
      heldFocus.current = active;
      ref.current?.focus({ preventScroll: true });
    }
  }, []);

  // Passive on purpose: the shell lifts `inert` in the same commit that removes the cover, and an inert element
  // cannot take focus until that commit is done.
  useEffect(() => () => {
    const held = heldFocus.current;
    const focusIsFree = !document.activeElement || document.activeElement === document.body;
    if (held?.isConnected && !held.closest('[inert]') && focusIsFree) held.focus({ preventScroll: true });
  }, []);

  return (
    <div ref={ref} className="tm-session-wait-overlay" role="status" tabIndex={-1}>
      <div className="tm-session-wait-body">
        <div className="tm-auth-login">
          <SessionWaitBrand />
        </div>
      </div>
    </div>
  );
}

/** Page-area placeholder for a protected page that renders inside the shell. It must not use `.tm-auth-frame`: the desktop shell css moves html and body for that class. */
export function SessionWaitInline() {
  return (
    <div className="tm-session-wait-inline">
      <div className="tm-auth-login">
        <SessionWaitBrand />
      </div>
    </div>
  );
}
