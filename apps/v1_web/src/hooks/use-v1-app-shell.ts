'use client';

// Mounted by the root providers, so this module ships on every page. Keep it small:
// it must not import use-v1-api or hooks/admin (hooks/root-import-graph.test.ts enforces it).

import { useV1DataSource } from '@/components/providers/v1-data-source';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { v1Get, v1Patch, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type {
  V1ActivePopupResponse,
  V1AuthMe,
  V1LinkPendingPayload,
  V1LinkSocialResult,
  V1PrivacyNoticeAcknowledgement,
  V1PrivacyNoticeStatus,
  V1NotificationsPage,
  V1PopupTargetScreen,
  V1Settings,
} from '@/types/api';
import type { QueryOptions } from './v1-hook-options';

export function useV1AuthMe(options?: {
  enabled?: boolean;
  // 함수형 retry를 허용한다 — 세션 확인은 4xx면 즉시 포기하고 5xx는 재시도해야 해서
  // boolean 하나로는 두 정책을 같이 표현할 수 없다(retryTransientFailure 참고).
  retry?: boolean | number | ((failureCount: number, error: Error) => boolean);
  // 이미 실패한(비로그인 401 등) 결과를 읽기만 하는 곳이 마운트될 때 /auth/me 를 한 번 더 부르지 않게 한다.
  retryOnMount?: boolean;
}) {
  return useQuery({
    queryKey: v1Keys.authMe(),
    queryFn: () => v1Get<V1AuthMe>('/auth/me'),
    enabled: options?.enabled,
    retry: options?.retry,
    retryOnMount: options?.retryOnMount,
  });
}

// 연결로 바뀌는 건 로그인 수단 목록이다 — 그 목록을 담은 스냅샷(auth/me·설정·프로필)과, 서버가 남기는 연결 알림.
// 같은 계정이라 clearV1IdentityCache 는 하지 않는다.
export function invalidateLoginMethodQueries(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
    queryClient.invalidateQueries({ queryKey: v1Keys.settings() }),
    queryClient.invalidateQueries({ queryKey: v1Keys.profile() }),
    queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() }),
  ]);
}

/** 충돌 409 가 준 연결 토큰으로, 방금 로그인한 계정에 그 제공자를 제공자 재인증 없이 붙인다. */
export function useV1LinkPending() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1LinkPendingPayload) => v1Post<V1LinkSocialResult>('/auth/link/pending', body),
    onSuccess: () => invalidateLoginMethodQueries(queryClient),
  });
}

export function useV1ActivePopup(screen: V1PopupTargetScreen | null, path?: string | null) {
  return useQuery({
    queryKey: v1Keys.activePopup(screen, path),
    queryFn: () => v1Get<V1ActivePopupResponse>('/popups/active', {
      screen: screen ?? undefined,
      path: path ?? undefined,
    }),
    enabled: Boolean(screen),
  });
}

export function useV1NotificationUnreadSummary(options?: QueryOptions) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.notificationUnreadSummary(),
    queryFn: () => v1Get<V1NotificationsPage>('/notifications', { status: 'unread', limit: 1 }),
    select: (data) => ({
      unreadCount: Number.isFinite(data.unreadCount) ? data.unreadCount : 0,
    }),
    enabled: options?.enabled ?? true,
    retry: false,
    staleTime: 15_000,
  });
}

export function useV1Settings(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.settings(),
    queryFn: () => v1Get<V1Settings>('/me/settings'),
    enabled: options?.enabled,
  });
}

export function useV1UpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      theme?: V1Settings['theme'];
      notifications?: Partial<V1Settings['notifications']>;
    }) =>
      v1Patch<{ profile: V1Settings['profile']; theme: V1Settings['theme']; notifications: V1Settings['notifications']; updatedAt: string }>(
        '/me/settings',
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.settings() });
      queryClient.invalidateQueries({ queryKey: v1Keys.profile() });
    },
  });
}

/** 처리방침이 바뀐 뒤 아직 확인하지 않은 회원에게 띄울 안내. 서버가 재동의 대상·관리자 회원 조회에는 required:false 를 준다. */
export function useV1PrivacyNotice(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.privacyNotice(),
    queryFn: () => v1Get<V1PrivacyNoticeStatus>('/terms/privacy-notice'),
    enabled: options?.enabled,
    retry: false,
  });
}

export function useV1AcknowledgePrivacyNotice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      v1Post<V1PrivacyNoticeAcknowledgement>('/terms/privacy-notice/acknowledge', { documentId }),
    onSuccess: () => {
      queryClient.setQueryData<V1PrivacyNoticeStatus>(v1Keys.privacyNotice(), { required: false, notice: null });
    },
  });
}
