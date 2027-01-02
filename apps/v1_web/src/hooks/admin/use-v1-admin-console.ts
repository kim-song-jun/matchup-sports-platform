'use client';

import { useV1DataSource } from '@/components/providers/v1-data-source';
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { v1Delete, v1Get, v1Patch, v1Post, v1Put } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type {
  AdminListFilters,
  AdminCursorPage,
  CursorPage,
  V1AdminGrantResult,
  V1AdminLog,
  V1AdminContentAsset,
  V1AdminPopupCreatePayload,
  V1AdminPopupCreateResult,
  V1AdminPopupDeleteResult,
  V1AdminPopupDetailResult,
  V1AdminPopupRow,
  V1AdminPopupUpdatePayload,
  V1AdminPopupUpdateResult,
  V1AdminNoticeCreatePayload,
  V1AdminNoticeCreateResult,
  V1AdminNoticeDeleteResult,
  V1AdminNoticeDetailResult,
  V1AdminNoticeRow,
  V1AdminNoticeUpdatePayload,
  V1AdminNoticeUpdateResult,
  V1AdminTermsListResult,
  V1AdminTermsPolicy,
  V1AdminTermsPolicyCreatePayload,
  V1AdminTermsPolicyUpdatePayload,
  V1AdminTermsStatusPayload,
  V1AdminTermsVersionPayload,
  V1AdminRow,
  V1PushFailureSummary,
  V1SmsFailureSummary,
  V1AdminMonitoringSummary,
  V1AdminOpsSummary,
  V1AdminOpsLauncherResponse,
  V1AdminErrorLogsPage,
  V1AdminErrorLogDetail,
  V1AdminErrorLogFilters,
  V1AdminMe,
  V1AdminShellBadges,
  V1AdminAckAllResult,
  V1AdminOverview,
  V1AdminGlobalSearchResult,
  V1AdminHubInbox,
  V1IntegrationSettings,
  V1UpdateIntegrationSettingsPayload,
  V1ReviewPolicySettings,
  V1UpdateReviewPolicySettingsPayload,
  V1AdminSiteInfo,
  V1UpdateSiteInfoPayload,
} from '@/types/api';
import type { ListFilters } from '../v1-hook-options';

export function useV1AdminOverview() {
  return useQuery({
    queryKey: v1Keys.adminOverview(),
    queryFn: () => v1Get<V1AdminOverview>('/admin/overview'),
    // 열어 둔 채 방치하면 숫자가 멈춘다 — 전역 staleTime 은 탭 재포커스에서만 다시 받는다.
    // 같은 파일의 인박스·에러로그 훅이 쓰는 것과 같은 주기다.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

/** 어드민 전역 검색 (커맨드 팔레트 ⌘K) — 빈 질의어는 요청하지 않는다 */
export function useV1AdminGlobalSearch(q: string) {
  const trimmed = q.trim();
  return useQuery({
    queryKey: v1Keys.adminGlobalSearch(trimmed),
    queryFn: () => v1Get<V1AdminGlobalSearchResult>('/admin/search', { q: trimmed }),
    enabled: trimmed.length > 0,
    staleTime: 15_000,
  });
}

/** 할 일 인박스 (M3 허브) — 운영자 액션 대기 요약. 화면 체류 중 30초 주기로 갱신 */
export function useV1AdminHubInbox() {
  return useQuery({
    queryKey: v1Keys.adminHubInbox(),
    queryFn: () => v1Get<V1AdminHubInbox>('/admin/hub/inbox'),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useV1AdminActionLogs(filters?: ListFilters, gameStartReverts = false, enabled = true) {
  return useQuery({
    queryKey: [...v1Keys.adminActionLogs(), ...(gameStartReverts ? ['game-start-reverts'] : []), filters ?? {}] as const,
    queryFn: () => v1Get<CursorPage<V1AdminLog>>(gameStartReverts ? '/admin/game-start-reverts' : '/admin/action-logs', filters),
    enabled,
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1AdminOperationAudits(filters?: ListFilters, enabled = true) {
  return useQuery({
    queryKey: [...v1Keys.adminActionLogs(), 'operation-audits', filters ?? {}] as const,
    queryFn: () => v1Get<CursorPage<V1AdminLog>>('/admin/operation-audits', filters),
    enabled,
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Admin — Wave-1 hooks
// ---------------------------------------------------------------------------

export function useV1AdminMe(options?: { enabled?: boolean }) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminMe(),
    queryFn: () => v1Get<V1AdminMe>('/admin/me'),
    enabled: options?.enabled ?? true,
  });
}

/** 어드민 셸 배지·운영 알림 4대 큐 통합 집계(기존 4개 개별 요청 → 1회 왕복). */
export function useV1AdminShellBadges() {
  return useQuery({
    queryKey: v1Keys.adminShellBadges(),
    queryFn: () => v1Get<V1AdminShellBadges>('/admin/shell-badges'),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

export function useV1AdminPopups(filters?: AdminListFilters) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminPopups(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminPopupRow>>('/admin/popups', filters),
  });
}

export function useV1AdminPopupDetail(popupId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminPopup(popupId),
    queryFn: () => v1Get<V1AdminPopupDetailResult>(`/admin/popups/${popupId}`),
    enabled: !!popupId,
  });
}

export function useV1AdminNotices(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminNotices(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminNoticeRow>>('/admin/notices', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1AdminNoticeDetail(noticeId: string) {
  return useQuery({
    queryKey: v1Keys.adminNotice(noticeId),
    queryFn: () => v1Get<V1AdminNoticeDetailResult>(`/admin/notices/${noticeId}`),
    enabled: !!noticeId,
  });
}

export function useV1AdminTerms(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminTerms(filters),
    queryFn: () => v1Get<V1AdminTermsListResult>('/admin/terms', filters),
  });
}

export function useV1AdminTermsPolicy(policyId: string) {
  return useQuery({
    queryKey: v1Keys.adminTermsPolicy(policyId),
    queryFn: () => v1Get<V1AdminTermsPolicy>(`/admin/terms/${policyId}`),
    enabled: !!policyId,
  });
}

export function useV1CreateAdminPopup() {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminPopupCreatePayload) =>
      v1Post<V1AdminPopupCreateResult>('/admin/popups', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'popups'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1UpdateAdminPopup() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ popupId, body }: { popupId: string; body: V1AdminPopupUpdatePayload }) =>
      v1Patch<V1AdminPopupUpdateResult>(`/admin/popups/${popupId}`, body),
    onSuccess: (data, { popupId }) => {
      queryClient.setQueryData(v1Keys.adminPopup(popupId), data);
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'popups'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1DeleteAdminPopup() {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (popupId: string) => v1Delete<V1AdminPopupDeleteResult>(`/admin/popups/${popupId}`),
    onSuccess: (_data, popupId) => {
      queryClient.removeQueries({ queryKey: v1Keys.adminPopup(popupId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'popups'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1CreateAdminNotice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminNoticeCreatePayload) =>
      v1Post<V1AdminNoticeCreateResult>('/admin/notices', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminNotices() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notices() });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1UpdateAdminNotice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ noticeId, body }: { noticeId: string; body: V1AdminNoticeUpdatePayload }) =>
      v1Patch<V1AdminNoticeUpdateResult>(`/admin/notices/${noticeId}`, body),
    onSuccess: (_data, { noticeId }) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminNotices() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notices() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notice(noticeId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1DeleteAdminNotice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (noticeId: string) => v1Delete<V1AdminNoticeDeleteResult>(`/admin/notices/${noticeId}`),
    onSuccess: (_data, noticeId) => {
      queryClient.removeQueries({ queryKey: v1Keys.adminNotice(noticeId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminNotices() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notices() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notice(noticeId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

function invalidateAdminTerms(queryClient: QueryClient, policyId?: string) {
  queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'terms'] });
  if (policyId) queryClient.invalidateQueries({ queryKey: v1Keys.adminTermsPolicy(policyId) });
}

export function useV1CreateAdminTermsPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminTermsPolicyCreatePayload) =>
      v1Post<V1AdminTermsPolicy>('/admin/terms', body),
    onSuccess: () => invalidateAdminTerms(queryClient),
  });
}

export function useV1UpdateAdminTermsPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ policyId, body }: { policyId: string; body: V1AdminTermsPolicyUpdatePayload }) =>
      v1Patch<V1AdminTermsPolicy>(`/admin/terms/${policyId}`, body),
    onSuccess: (_data, { policyId }) => invalidateAdminTerms(queryClient, policyId),
  });
}

export function useV1CreateAdminTermsVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ policyId, body }: { policyId: string; body: V1AdminTermsVersionPayload }) =>
      v1Post<V1AdminTermsPolicy>(`/admin/terms/${policyId}/documents`, body),
    onSuccess: (_data, { policyId }) => invalidateAdminTerms(queryClient, policyId),
  });
}

export function useV1UpdateAdminTermsDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      policyId,
      documentId,
      body,
    }: {
      policyId: string;
      documentId: string;
      body: V1AdminTermsVersionPayload;
    }) => v1Patch<V1AdminTermsPolicy>(`/admin/terms/${policyId}/documents/${documentId}`, body),
    onSuccess: (_data, { policyId }) => invalidateAdminTerms(queryClient, policyId),
  });
}

export function useV1ChangeAdminTermsStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      policyId,
      documentId,
      body,
    }: {
      policyId: string;
      documentId: string;
      body: V1AdminTermsStatusPayload;
    }) =>
      v1Post<V1AdminTermsPolicy>(
        `/admin/terms/${policyId}/documents/${documentId}/status`,
        body,
      ),
    onSuccess: (_data, { policyId }) => invalidateAdminTerms(queryClient, policyId),
  });
}

// ---------------------------------------------------------------------------
// Admin — admin-management (owner-only)
// ---------------------------------------------------------------------------

export function useV1AdminAdmins(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminAdmins(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminRow>>('/admin/admins', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1GrantAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { userId: string; adminRole: 'ops' | 'support'; reason: string }) =>
      v1Post<V1AdminGrantResult>('/admin/admins', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminAdmins() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
    },
  });
}

export function useV1RemoveAdminFromRoster() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => v1Post<{ userId: string }>(`/admin/admins/${userId}/remove`, { confirmation: '영구 삭제' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminAdmins() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminActionLogs() });
    },
  });
}

export function useV1UpdateAdminRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, ...body }: { userId: string; adminRole?: 'ops' | 'support' | 'owner'; status?: 'active' | 'revoked'; reason: string }) =>
      v1Patch<V1AdminGrantResult>(`/admin/admins/${userId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminAdmins() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
    },
  });
}

// ---------------------------------------------------------------------------
// Admin — ops (web push failure log)
// ---------------------------------------------------------------------------

export function useV1RecentPushFailures(limit = 20) {
  return useQuery({
    queryKey: v1Keys.adminPushFailures({ limit }),
    queryFn: () => v1Get<V1PushFailureSummary[]>('/admin/ops/recent-push-failures', { limit }),
  });
}

export function useV1AckPushFailures() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => v1Post('/admin/ops/push-failures/ack', { ids }),
    onSuccess: () => {
      // 빈 filters는 partial match로 모든 limit 변형을 함께 무효화한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminPushFailures() });
      // 모니터링 신호 스트립의 "미확인 누적"은 ack 로 즉시 줄어야 한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMonitoringSummary() });
    },
  });
}

export function useV1AckAllPushFailures() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<V1AdminAckAllResult>('/admin/ops/push-failures/ack-all', {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminPushFailures() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMonitoringSummary() });
    },
  });
}

// ---------------------------------------------------------------------------
// Admin — ops (SMS / 인증 실패 로그 + 운영 KPI 요약)
// ---------------------------------------------------------------------------

export function useV1RecentSmsFailures(limit = 20) {
  return useQuery({
    queryKey: v1Keys.adminSmsFailures({ limit }),
    queryFn: () => v1Get<V1SmsFailureSummary[]>('/admin/ops/recent-sms-failures', { limit }),
  });
}

export function useV1AckSmsFailures() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => v1Post('/admin/ops/sms-failures/ack', { ids }),
    onSuccess: () => {
      // 빈 filters는 partial match로 모든 limit 변형을 함께 무효화한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminSmsFailures() });
      // 모니터링 신호 스트립의 "미확인 누적"은 ack 로 즉시 줄어야 한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMonitoringSummary() });
    },
  });
}

export function useV1AckAllSmsFailures() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<V1AdminAckAllResult>('/admin/ops/sms-failures/ack-all', {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminSmsFailures() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMonitoringSummary() });
    },
  });
}

/**
 * 운영 대시보드 KPI(최근 5분 웹 푸시 / SMS·인증 실패 건수).
 * ack 는 "최근 5분 발생 건수"를 바꾸지 않으므로(집계 기준이 createdAt) 무효화 대상이 아니다.
 */
export function useV1AdminOpsSummary() {
  return useQuery({
    queryKey: v1Keys.adminOpsSummary(),
    queryFn: () => v1Get<V1AdminOpsSummary>('/admin/ops/summary'),
    // 열어 둔 채 방치하면 숫자가 멈춘다 — 전역 staleTime 은 탭 재포커스에서만 다시 받는다.
    // 같은 파일의 인박스·에러로그 훅이 쓰는 것과 같은 주기다.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

/** 대회·리그 현장 운영 런처(`/admin/ops/tournaments`) 단일 조회 — 오늘 경기 판정 포함. */
export function useV1AdminOpsLauncher() {
  const { v1Get: sourceGet } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminOpsLauncher(),
    queryFn: () => sourceGet<V1AdminOpsLauncherResponse>('/admin/ops/launcher'),
    staleTime: 30_000,
    retry: false,
  });
}

/** 모니터링 허브 신호 스트립(에러 24h·푸시/SMS 미확인·감사 오늘). 30초 주기는 ops summary 와 동일. */
export function useV1AdminMonitoringSummary() {
  return useQuery({
    queryKey: v1Keys.adminMonitoringSummary(),
    queryFn: () => v1Get<V1AdminMonitoringSummary>('/admin/monitoring/summary'),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

// ---------------------------------------------------------------------------
// Admin — 에러 로그 뷰어
// ---------------------------------------------------------------------------

/** 에러 로그 목록 (cursor 페이지네이션, source/statusCode/level/기간/검색어 필터) */
export function useAdminErrorLogs(filters?: V1AdminErrorLogFilters) {
  return useQuery({
    queryKey: [...v1Keys.all, 'admin', 'error-logs', filters ?? {}] as const,
    queryFn: () => v1Get<V1AdminErrorLogsPage>('/admin/ops/errors', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

/** 에러 로그 상세 — traceback/request/response/context 포함 */
export function useAdminErrorLog(id: string) {
  return useQuery({
    queryKey: [...v1Keys.all, 'admin', 'error-log', id] as const,
    queryFn: () => v1Get<V1AdminErrorLogDetail>(`/admin/ops/errors/${id}`),
    enabled: !!id,
  });
}

// ─── 어드민: 외부 연동 키 설정(카카오맵 REST/JS 키) ────────────────────────────

/** GET /admin/settings/integrations — 마스킹된 현재 값 + 출처(admin/env/none) 조회 */
export function useV1AdminIntegrationSettings() {
  return useQuery({
    queryKey: v1Keys.adminIntegrationSettings(),
    queryFn: () => v1Get<V1IntegrationSettings>('/admin/settings/integrations'),
  });
}

/** PATCH /admin/settings/integrations — 값 저장(빈 문자열 전달 시 해당 키 삭제 → env 폴백 복귀) */
export function useV1UpdateIntegrationSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1UpdateIntegrationSettingsPayload) =>
      v1Patch<V1IntegrationSettings>('/admin/settings/integrations', payload),
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.adminIntegrationSettings(), data);
    },
  });
}

/** GET /admin/settings/reviews — 리뷰 작성 가능 기간 조회 */
export function useV1AdminReviewPolicySettings() {
  return useQuery({
    queryKey: v1Keys.adminReviewPolicySettings(),
    queryFn: () => v1Get<V1ReviewPolicySettings>('/admin/settings/reviews'),
  });
}

/**
 * PATCH /admin/settings/reviews — 작성 가능 기간 저장.
 * 마감은 저장돼 있지 않고 매 요청 시점에 계산되므로, 기간을 늘리면 직전 정책으로 마감됐던
 * 경기도 다시 열리고 줄이면 즉시 닫힌다. 후기 목록 캐시도 함께 무효화한다.
 */
export function useV1UpdateReviewPolicySettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1UpdateReviewPolicySettingsPayload) =>
      v1Patch<V1ReviewPolicySettings>('/admin/settings/reviews', payload),
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.adminReviewPolicySettings(), data);
      void queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'reviews'] });
    },
  });
}

/** GET /admin/site-info — 공개 페이지 사업자 정보·비회원 문의 보관 기간 */
export function useV1AdminSiteInfo() {
  return useQuery({
    queryKey: v1Keys.adminSiteInfo(),
    queryFn: () => v1Get<V1AdminSiteInfo>('/admin/site-info'),
  });
}

/** PUT /admin/site-info — 바꾼 필드만 보낸다(부분 갱신). 공개 페이지에는 ISR 주기(300초) 뒤 반영된다. */
export function useV1UpdateSiteInfo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1UpdateSiteInfoPayload) => v1Put<V1AdminSiteInfo>('/admin/site-info', payload),
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.adminSiteInfo(), data);
    },
  });
}

// ─── 어드민: 콘텐츠(공지/팝업) 본문 이미지 업로드 ────────────────────────────

export function useV1UploadAdminContentAsset() {
  const { v1MultipartPost } = useV1DataSource();
  return useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append('files', file);
      return v1MultipartPost<V1AdminContentAsset>('/admin/content-assets', formData);
    },
  });
}

export function useV1DeleteAdminContentAsset() {
  const { v1Delete } = useV1DataSource();
  return useMutation({
    mutationFn: (assetId: string) =>
      v1Delete<{ assetId: string; deleted: true }>(`/admin/content-assets/${assetId}`),
  });
}
