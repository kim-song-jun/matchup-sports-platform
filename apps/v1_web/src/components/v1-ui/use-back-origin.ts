'use client';

import { useSyncExternalStore } from 'react';
import { currentOriginUrl, subscribeLocation } from '@/lib/navigation-history';

const serverOrigin = (): string | null => null;

/**
 * The in-app screen this one was entered from in this tab (a same-site path), or null when there is none —
 * a new tab, a shared link, a search result. Null on the server and in the first client render, so markup
 * built from it starts at the screen's own default and moves to the origin right after hydration.
 */
export function useBackOrigin(): string | null {
  return useSyncExternalStore(subscribeLocation, currentOriginUrl, serverOrigin);
}
