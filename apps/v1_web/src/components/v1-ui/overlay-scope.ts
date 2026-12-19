'use client';

import { createContext, useContext } from 'react';

/**
 * A host surface (e.g. the admin shell) provides a class name here so overlays that portal to
 * `document.body` — outside the host's DOM subtree — can carry the host's CSS scope. Overlays on
 * surfaces without a provider get an empty string and keep the global styling.
 */
export const OverlayScopeContext = createContext<string | undefined>(undefined);

export function useOverlayScopeClass(): string {
  return useContext(OverlayScopeContext) ?? '';
}

/** Appends the host's scope class only when there is one, so the class list never ends in whitespace. */
export function withOverlayScope(base: string, scopeClass: string): string {
  return scopeClass ? `${base} ${scopeClass}` : base;
}
