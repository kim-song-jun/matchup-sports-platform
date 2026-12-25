'use client';

import { useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { v1Get, v1Post } from '@/lib/api-client';
import { clearV1IdentityCache } from '@/lib/query-keys';
import { suppressAnalytics } from '@/lib/analytics';
import { disconnectV1Socket } from '@/lib/v1-socket';

export type MemberAccessStatus = { active: false } | {
  active: true; unavailable?: boolean; message?: string; userId?: string; label?: string; expiresAt?: string;
};
export const MEMBER_ACCESS_HINT = 'teameet.member-access';
export function hasMemberAccessHint() {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(MEMBER_ACCESS_HINT) === 'active'; }
  catch { console.warn('회원 조회 표시를 저장소에서 읽지 못했어요.'); return false; } // The server always enforces the signed cookie even without a UI hint.
}

export const MEMBER_ACCESS_STATUS_KEY = ['v1', 'admin', 'member-access'] as const;

// Set when the API itself shows a live session (/auth/me, a MEMBER_ACCESS_* refusal or an active status answer):
// the stored hint can be missing while the signed cookie is still there.
let detectedFromServer = false;
const detectionListeners = new Set<() => void>();
export function markMemberAccessDetected() {
  if (detectedFromServer) return;
  detectedFromServer = true;
  suppressAnalytics(); // An admin browsing as a member must not show up as a normal visitor in GA.
  detectionListeners.forEach((notify) => notify());
}
function subscribeToDetection(notify: () => void) {
  detectionListeners.add(notify);
  return () => { detectionListeners.delete(notify); };
}
function memberAccessExpected() {
  if (detectedFromServer) return true;
  try { return window.localStorage.getItem(MEMBER_ACCESS_HINT) === 'active'; }
  catch { return true; } // Unreadable storage cannot rule a session out, so the server is still asked.
}

/** Whether a member-access session may be live for this browser. Only decides if the status is worth asking. */
export function useMemberAccessExpected() {
  return useSyncExternalStore(subscribeToDetection, memberAccessExpected, () => false);
}

export function useMemberAccessStatus(options?: { enabled?: boolean }) {
  return useQuery({ queryKey: MEMBER_ACCESS_STATUS_KEY,
    queryFn: () => v1Get<MemberAccessStatus>('/admin/member-access'), retry: false, staleTime: 0,
    refetchInterval: (query) => query.state.data?.active ? 15_000 : false,
    refetchOnWindowFocus: true, enabled: options?.enabled });
}

export function useMemberAccessTransition(userId?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { reason: string } | { stop: true }) => {
      if ('stop' in input) return v1Post<{ returnPath: string }>('/admin/member-access/stop', {});
      if (!userId) throw new Error('회원을 선택해 주세요.');
      await v1Post(`/admin/users/${encodeURIComponent(userId)}/member-access`, input);
      return { returnPath: '/home' };
    },
    onSuccess: async (result, input) => {
      await client.cancelQueries();
      disconnectV1Socket();
      clearV1IdentityCache(client);
      try {
        if ('stop' in input) window.localStorage.removeItem(MEMBER_ACCESS_HINT);
        else window.localStorage.setItem(MEMBER_ACCESS_HINT, 'active');
      } catch { console.warn('회원 조회 표시를 저장하지 못했어요. 서버 세션으로 확인해요.'); }
      window.location.assign(result.returnPath);
    },
  });
}
