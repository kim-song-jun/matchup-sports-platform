'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { hashKey, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { v1Keys } from '@/lib/query-keys';
import { hasStoredV1Session } from '@/lib/session-storage';

type ServerSeedOptions<T> = {
  enabled: boolean | undefined;
  initialData: T | undefined;
  initialDataUpdatedAt: number | undefined;
};

const subscribeNever = () => () => {};
const AUTH_ME_QUERY_HASH = hashKey(v1Keys.authMe());

/**
 * Query options that keep a server-fetched seed as cache data, so the browser does not fetch the page the
 * server just fetched. Pass `fetchedAt` only when `data` is the response to exactly the query at `queryKey`.
 *
 * - Seeds are fetched without a session. A signed-in viewer gets no `initialData`: the caller's placeholder
 *   path still refetches at once for viewer-specific fields.
 * - The session cookie is httpOnly, so a signed-in viewer can lack the stored hint. A resolved /auth/me counts
 *   as signed in too, and a seed kept before it resolved is refetched.
 * - A seed older than the client's `staleTime` is not kept either, so it is never shown as verified data.
 * - The first client render has to equal the server render, so nothing is kept or fetched before hydration ends.
 */
export function useServerSeed<T>(
  queryKey: QueryKey,
  data: T | undefined,
  fetchedAt: number | undefined,
  enabled?: boolean,
): ServerSeedOptions<T> {
  const client = useQueryClient();
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false);
  const subscribeToAuthMe = useCallback((notify: () => void) => client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash === AUTH_ME_QUERY_HASH) notify();
  }), [client]);
  const authMeResolved = useSyncExternalStore(
    subscribeToAuthMe,
    () => client.getQueryData(v1Keys.authMe()) != null,
    () => false,
  );
  const queryHash = hashKey(queryKey);
  useEffect(() => {
    if (!authMeResolved) return;
    const query = client.getQueryCache().get(queryHash);
    // Data this browser never fetched is the anonymous seed.
    if (!query || query.state.data === undefined || query.state.dataUpdateCount > 0 || query.state.isInvalidated) return;
    void client.invalidateQueries({ queryKey: query.queryKey, exact: true });
  }, [authMeResolved, client, queryHash]);

  const placeholderOnly = { enabled, initialData: undefined, initialDataUpdatedAt: undefined };
  if (data === undefined || fetchedAt === undefined) return placeholderOnly;
  if (!hydrated) return { ...placeholderOnly, enabled: false };
  if (authMeResolved || hasStoredV1Session()) return placeholderOnly;
  const staleTime = client.getDefaultOptions().queries?.staleTime;
  // A device clock behind the server must not make the seed look newer than now.
  const updatedAt = Math.min(fetchedAt, Date.now());
  if (typeof staleTime !== 'number' || Date.now() - updatedAt >= staleTime) return placeholderOnly;
  return { enabled, initialData: data, initialDataUpdatedAt: updatedAt };
}
