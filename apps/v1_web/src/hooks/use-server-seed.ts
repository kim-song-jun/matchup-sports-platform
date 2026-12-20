'use client';

import { useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { hasStoredV1Session } from '@/lib/session-storage';

type ServerSeedOptions<T> = {
  enabled: boolean | undefined;
  initialData: T | undefined;
  initialDataUpdatedAt: number | undefined;
};

const subscribeNever = () => () => {};

/**
 * Query options that keep a server-fetched seed as cache data, so the browser does not fetch the page the
 * server just fetched. Pass `fetchedAt` only when `data` is the response to exactly this query.
 *
 * - Seeds are fetched without a session. A signed-in viewer gets no `initialData`: the caller's placeholder
 *   path still refetches at once for viewer-specific fields.
 * - A seed older than the client's `staleTime` is not kept either, so it is never shown as verified data.
 * - The first client render has to equal the server render, so nothing is kept or fetched before hydration ends.
 */
export function useServerSeed<T>(data: T | undefined, fetchedAt: number | undefined, enabled?: boolean): ServerSeedOptions<T> {
  const client = useQueryClient();
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false);
  const placeholderOnly = { enabled, initialData: undefined, initialDataUpdatedAt: undefined };
  if (data === undefined || fetchedAt === undefined) return placeholderOnly;
  if (!hydrated) return { ...placeholderOnly, enabled: false };
  if (hasStoredV1Session()) return placeholderOnly;
  const staleTime = client.getDefaultOptions().queries?.staleTime;
  // A device clock behind the server must not make the seed look newer than now.
  const updatedAt = Math.min(fetchedAt, Date.now());
  if (typeof staleTime !== 'number' || Date.now() - updatedAt >= staleTime) return placeholderOnly;
  return { enabled, initialData: data, initialDataUpdatedAt: updatedAt };
}
