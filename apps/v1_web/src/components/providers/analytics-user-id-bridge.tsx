'use client';

import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { isUnauthenticatedError } from '@/lib/api-client';
import { setAnalyticsUserId } from '@/lib/analytics';
import { v1Keys } from '@/lib/query-keys';
import type { V1AuthMe } from '@/types/api';

// Reads the snapshot without fetching: an anonymous visitor must not trigger /auth/me. A 401 keeps the
// last good data in the query, so it is checked explicitly — an expired session must not keep its member.
function readAnalyticsUserId(queryClient: QueryClient): string | null {
  const state = queryClient.getQueryState<V1AuthMe, Error>(v1Keys.authMe());
  if (!state?.data || isUnauthenticatedError(state.error)) return null;
  return state.data.analyticsUserId ?? null;
}

/**
 * Keeps GA4 `user_id` in step with the app's `/auth/me` snapshot, including sign-out, which empties that
 * cache. It subscribes to the cache rather than rendering with it, because a removed query does not
 * re-render its observers.
 */
export function AnalyticsUserIdBridge() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const sync = () => setAnalyticsUserId(readAnalyticsUserId(queryClient));
    sync();
    return queryClient.getQueryCache().subscribe(sync);
  }, [queryClient]);

  return null;
}
