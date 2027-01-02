'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { v1Get, v1Patch, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type {
  PushCampaignApprovePayload,
  PushCampaignAudienceCount,
  PushCampaignAudiencePayload,
  PushCampaignDetail,
  PushCampaignLegacyDetail,
  PushCampaignListPage,
  PushCampaignStatus,
  PushCampaignSummary,
  PushCampaignTestSendResult,
  PushCampaignWritePayload,
} from '@/types/admin-push-campaign';

export type PushCampaignScope = 'created' | 'approval';

const BASE = '/admin/push-campaigns';
/** The board is a shared worklist (someone else may approve or cancel), so it re-reads on a timer like the sidebar counts. */
const POLL_MS = 30_000;

export function useAdminPushCampaignList(status: PushCampaignStatus, scope: PushCampaignScope | undefined) {
  return useInfiniteQuery({
    queryKey: v1Keys.adminPushCampaignList(status, scope ?? null),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => v1Get<PushCampaignListPage>(BASE, { status, scope, cursor: pageParam, limit: 20 }),
    getNextPageParam: (last) => (last.pageInfo.hasNextPage ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** Lane counts and the sidebar badge (`awaitingMyApproval`). */
export function useAdminPushCampaignSummary(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  return useQuery({
    queryKey: v1Keys.adminPushCampaignSummary(),
    queryFn: () => v1Get<PushCampaignSummary>(`${BASE}/summary`),
    enabled,
    staleTime: 15_000,
    refetchInterval: enabled ? POLL_MS : false,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

export function useAdminPushCampaignDetail(id: string | null) {
  return useQuery({
    queryKey: v1Keys.adminPushCampaignDetail(id),
    queryFn: () => v1Get<PushCampaignDetail>(`${BASE}/${id}`),
    enabled: id !== null,
  });
}

export function useAdminPushCampaignLegacyDetail(id: string | null) {
  return useQuery({
    queryKey: v1Keys.adminPushCampaignLegacyDetail(id),
    queryFn: () => v1Get<PushCampaignLegacyDetail>(`${BASE}/legacy/${id}`),
    enabled: id !== null,
  });
}

/**
 * The approver's "just recounted" number. A cached count would be the wrong kind of stale for a send that cannot be undone,
 * so it is read fresh on every open.
 */
export function useAdminPushCampaignAudience(id: string | null) {
  return useQuery({
    queryKey: v1Keys.adminPushCampaignAudience(id),
    queryFn: () => v1Get<PushCampaignAudienceCount>(`${BASE}/${id}/audience`),
    enabled: id !== null,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** Expected recipients while composing; `null` (audience not specific enough yet) does not call the server. */
export function useAdminPushCampaignPreview(audience: PushCampaignAudiencePayload | null) {
  return useQuery({
    queryKey: v1Keys.adminPushCampaignPreview(audience ?? {}),
    queryFn: () => v1Post<PushCampaignAudienceCount>(`${BASE}/preview`, audience),
    enabled: audience !== null,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/**
 * Every write refreshes the whole campaign family (lanes, counts, open detail) and the push failure log a send may feed.
 * A failed write refreshes too: a version conflict means the screen is behind and must re-read before the next try.
 */
function useCampaignMutation<TVariables, TResult>(mutationFn: (variables: TVariables) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.adminPushCampaignsAll() });
      void queryClient.invalidateQueries({ queryKey: v1Keys.adminPushFailures() });
      void queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
    },
  });
}

export function useAdminPushCampaignCreate() {
  return useCampaignMutation((payload: PushCampaignWritePayload) => v1Post<PushCampaignDetail>(BASE, payload));
}

export function useAdminPushCampaignUpdate() {
  return useCampaignMutation(({ id, ...payload }: PushCampaignWritePayload & { id: string; expectedVersion: number }) =>
    v1Patch<PushCampaignDetail>(`${BASE}/${id}`, payload));
}

export function useAdminPushCampaignSubmit() {
  return useCampaignMutation(({ id, expectedVersion }: { id: string; expectedVersion: number }) =>
    v1Post<PushCampaignDetail>(`${BASE}/${id}/submit`, { expectedVersion }));
}

/** `CAMPAIGN_SEND_TIME_PASSED` is a question for the approver (send now or reschedule), not a failure worth logging. */
export function useAdminPushCampaignApprove() {
  return useCampaignMutation(({ id, ...payload }: PushCampaignApprovePayload & { id: string }) =>
    v1Post<PushCampaignDetail>(`${BASE}/${id}/approve`, payload, { expectedErrorCodes: ['CAMPAIGN_SEND_TIME_PASSED'] }));
}

export function useAdminPushCampaignReject() {
  return useCampaignMutation(({ id, expectedVersion, reason }: { id: string; expectedVersion: number; reason: string }) =>
    v1Post<PushCampaignDetail>(`${BASE}/${id}/reject`, { expectedVersion, reason }));
}

export function useAdminPushCampaignCancel() {
  return useCampaignMutation(({ id, expectedVersion }: { id: string; expectedVersion: number }) =>
    v1Post<PushCampaignDetail>(`${BASE}/${id}/cancel`, { expectedVersion }));
}

export function useAdminPushCampaignSendUrgent() {
  return useCampaignMutation(({ id, expectedVersion }: { id: string; expectedVersion: number }) =>
    v1Post<PushCampaignDetail>(`${BASE}/${id}/send-urgent`, { expectedVersion }));
}

export function useAdminPushCampaignTestSend() {
  return useCampaignMutation((id: string) => v1Post<PushCampaignTestSendResult>(`${BASE}/${id}/test-send`));
}
