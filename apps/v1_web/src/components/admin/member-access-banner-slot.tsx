'use client';

import dynamic from 'next/dynamic';
import { useEffect } from 'react';
import { hashKey, useQueryClient } from '@tanstack/react-query';
import {
  MEMBER_ACCESS_HINT,
  MEMBER_ACCESS_STATUS_KEY,
  markMemberAccessDetected,
  useMemberAccessExpected,
  type MemberAccessStatus,
} from '@/hooks/use-member-access';
import { V1ApiError } from '@/lib/api-client';
import { clearV1IdentityCache, v1Keys } from '@/lib/query-keys';
import { disconnectV1Socket } from '@/lib/v1-socket';
import type { V1AuthMe } from '@/types/api';

const MemberAccessBanner = dynamic(() => import('./member-access').then((module) => module.MemberAccessBanner), { ssr: false });

const STATUS_QUERY_HASH = hashKey(MEMBER_ACCESS_STATUS_KEY);
const AUTH_ME_QUERY_HASH = hashKey(v1Keys.authMe());

function isMemberAccessRefusal(error: unknown) {
  return error instanceof V1ApiError && typeof error.code === 'string' && error.code.startsWith('MEMBER_ACCESS_');
}

/**
 * Root mount point of the member-access banner. The banner chunk and its status polling load only
 * when a session is expected; the server keeps enforcing the signed cookie either way.
 */
export function MemberAccessBannerSlot() {
  const client = useQueryClient();
  const expected = useMemberAccessExpected();

  useEffect(() => {
    // The stored hint can be lost while the httpOnly cookie lives on; /auth/me says so on the pages that read it.
    if (client.getQueryData<V1AuthMe>(v1Keys.authMe())?.memberAccess) markMemberAccessDetected();
    const offQueries = client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated') return;
      if (event.action.type === 'error' && isMemberAccessRefusal(event.action.error)) markMemberAccessDetected();
      if (event.action.type !== 'success') return;
      const { queryHash } = event.query;
      if (queryHash === STATUS_QUERY_HASH && (event.action.data as MemberAccessStatus | undefined)?.active) markMemberAccessDetected();
      if (queryHash === AUTH_ME_QUERY_HASH && (event.action.data as V1AuthMe | undefined)?.memberAccess) markMemberAccessDetected();
    });
    const offMutations = client.getMutationCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error' && isMemberAccessRefusal(event.action.error)) markMemberAccessDetected();
    });
    return () => { offQueries(); offMutations(); };
  }, [client]);

  useEffect(() => {
    if (expected) return; // The mounted banner reacts to hint changes itself.
    // Another tab started a session on the shared cookie, so this tab's cached identity is no longer valid.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== MEMBER_ACCESS_HINT) return;
      disconnectV1Socket(); clearV1IdentityCache(client); window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client, expected]);

  return expected ? <MemberAccessBanner /> : null;
}
