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
import { clearV1IdentityCache } from '@/lib/query-keys';
import { disconnectV1Socket } from '@/lib/v1-socket';

const MemberAccessBanner = dynamic(() => import('./member-access').then((module) => module.MemberAccessBanner), { ssr: false });

const STATUS_QUERY_HASH = hashKey(MEMBER_ACCESS_STATUS_KEY);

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
    const offQueries = client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated') return;
      if (event.action.type === 'error' && isMemberAccessRefusal(event.action.error)) markMemberAccessDetected();
      if (
        event.action.type === 'success'
        && event.query.queryHash === STATUS_QUERY_HASH
        && (event.action.data as MemberAccessStatus | undefined)?.active
      ) markMemberAccessDetected();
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
