'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { v1Delete, v1Get, v1Patch, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type {
  AdminListFilters,
  AdminCursorPage,
  CursorPage,
  V1AdminInquiryDetail,
  V1AdminInquiryPendingCount,
  V1AdminTeamMatchPendingApplicationCount,
  V1AdminInquiryReplyPayload,
  V1AdminInquiryRow,
  V1AdminInquiryStatusPayload,
  V1AdminReportedTeamRow,
  V1AdminMatchDetail,
  V1AdminTeamMatchDetail,
  V1AdminMatchRow,
  V1AdminMatchVisibilityPayload,
  V1AdminMatchVisibilityResult,
  V1AdminStatusChangeLog,
  V1AdminStatusChangeResult,
  V1AdminTeamRenameResult,
  V1AdminTeamDetail,
  V1AdminTeamMatchApprovalPayload,
  V1AdminTeamMatchApprovalResult,
  V1AdminTeamMatchRejectionPayload,
  V1AdminTeamMatchRejectionResult,
  V1AdminTeamMatchRecruitmentPayload,
  V1AdminTeamMatchRecruitmentResult,
  V1AdminTeamMatchRecruitmentUpdatePayload,
  V1AdminTeamMatchRecruitmentUpdateResult,
  V1AdminTeamMatchRow,
  V1AdminTeamRow,
  V1AdminDeleteUserPayload,
  V1AdminReleaseUserPhonePayload,
  V1AdminReleaseUserPhoneResult,
  V1AdminUserDetail,
  V1AdminUserRow,
  V1GuestInquiryPurgeCandidates,
  V1PurgeGuestInquiriesPayload,
  V1PurgeGuestInquiriesResult,
} from '@/types/api';

export function useV1AdminUsers(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminUsers(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminUserRow>>('/admin/users', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1AdminUser(userId: string) {
  return useQuery({
    queryKey: v1Keys.adminUser(userId),
    queryFn: () => v1Get<V1AdminUserDetail>(`/admin/users/${userId}`),
    enabled: !!userId,
  });
}

export function useV1AdminMatches(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminMatches(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminMatchRow>>('/admin/matches', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1AdminTeamMatch(teamMatchId: string) {
  return useQuery({
    queryKey: v1Keys.adminTeamMatch(teamMatchId),
    queryFn: () => v1Get<V1AdminTeamMatchDetail>(`/admin/team-matches/${teamMatchId}`),
    enabled: !!teamMatchId,
  });
}

export function useV1AdminMatch(matchId: string) {
  return useQuery({
    queryKey: v1Keys.adminMatch(matchId),
    queryFn: () => v1Get<V1AdminMatchDetail>(`/admin/matches/${matchId}`),
    enabled: !!matchId,
  });
}

export function useV1AdminTeams(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminTeams(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminTeamRow>>('/admin/teams', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1AdminTeam(teamId: string) {
  return useQuery({
    queryKey: v1Keys.adminTeam(teamId),
    queryFn: () => v1Get<V1AdminTeamDetail>(`/admin/teams/${teamId}`),
    enabled: !!teamId,
  });
}

export function useV1AdminInquiries(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminInquiries(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminInquiryRow>>('/admin/inquiries', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1AdminInquiry(inquiryId: string) {
  return useQuery({
    queryKey: v1Keys.adminInquiry(inquiryId),
    queryFn: () => v1Get<V1AdminInquiryDetail>(`/admin/inquiries/${inquiryId}`),
    enabled: !!inquiryId,
  });
}

/** 어드민 사이드바 "문의" 배지용 — received/reviewing(미답변) 건수만 가볍게 조회 */
export function useV1AdminInquiriesPendingCount() {
  return useQuery({
    queryKey: v1Keys.adminInquiriesPendingCount(),
    queryFn: () => v1Get<V1AdminInquiryPendingCount>('/admin/inquiries/pending-count'),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: false, // refetchInterval과 겹쳐 일시 실패 시 중복 요청 방지 (Copilot 리뷰 지적, PR #63)
  });
}

/** 어드민 사이드바 "팀매치" 배지용 — 운영자가 처리할 수 있는 대기 신청 수 */
export function useV1AdminTeamMatchPendingApplicationCount() {
  return useQuery({
    queryKey: v1Keys.adminTeamMatchPendingApplicationCount(),
    queryFn: () =>
      v1Get<V1AdminTeamMatchPendingApplicationCount>('/admin/team-matches/pending-application-count'),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

/** 신고 누적 팀 랭킹 (`GET /admin/reports/teams`) — 반복 신고되는 팀을 운영자가 한눈에 보는 목록. */
export function useV1AdminReportedTeams(limit?: number) {
  return useQuery({
    queryKey: v1Keys.adminReportedTeams(limit),
    queryFn: () =>
      v1Get<{ items: V1AdminReportedTeamRow[]; windowDays: number }>(
        '/admin/reports/teams',
        limit ? { limit } : undefined,
      ),
  });
}

/** 신고를 근거로 신고자 팀 명의로 대상 팀을 대리 차단한다. 이미 차단돼 있으면 200 + `alreadyBlocked: true`(에러 아님). */
export function useV1BlockReportedTeam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (inquiryId: string) =>
      v1Post<{ blocked: boolean; alreadyBlocked: boolean; teamId: string; blockedTeamId: string }>(
        `/admin/inquiries/${inquiryId}/block-reported-team`,
      ),
    onSuccess: (_data, inquiryId) => {
      // 차단은 문의 상세의 조치 이력과 신고 누적 목록 양쪽에 영향을 준다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminInquiry(inquiryId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'reported-teams'] });
    },
  });
}

export function useV1ReplyAdminInquiry(inquiryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminInquiryReplyPayload) =>
      v1Post<V1AdminInquiryDetail>(`/admin/inquiries/${inquiryId}/replies`, body),
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.adminInquiry(inquiryId), data);
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'inquiries'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.inquiry(inquiryId) });
    },
  });
}

export function useV1UpdateAdminInquiryReply(inquiryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ replyId, body }: { replyId: string } & V1AdminInquiryReplyPayload) =>
      v1Patch<V1AdminInquiryDetail>(`/admin/inquiries/${inquiryId}/replies/${replyId}`, { body }),
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.adminInquiry(inquiryId), data);
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'inquiries'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.inquiry(inquiryId) });
    },
  });
}

export function useV1ChangeAdminInquiryStatus(inquiryId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminInquiryStatusPayload) =>
      v1Post<V1AdminStatusChangeResult>(`/admin/inquiries/${inquiryId}/status`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminInquiry(inquiryId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'inquiries'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.inquiry(inquiryId) });
    },
  });
}

/** 보관 기간이 지난 비회원 문의 — 개수·id·분류·완료일·만료일만 온다(개인정보 없음). */
export function useV1AdminGuestInquiryPurgeCandidates() {
  return useQuery({
    queryKey: v1Keys.adminGuestInquiryPurgeCandidates(),
    queryFn: () => v1Get<V1GuestInquiryPurgeCandidates>('/admin/guest-inquiries/purge-candidates'),
  });
}

/** 비회원 문의 개인정보 파기 (ops·owner). 서버가 대상 조건을 다시 검사해 조건 밖 id 는 건너뛴다. */
export function useV1PurgeGuestInquiries() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1PurgeGuestInquiriesPayload) =>
      v1Post<V1PurgeGuestInquiriesResult>('/admin/guest-inquiries/purge', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGuestInquiryPurgeCandidates() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'inquiries'] });
    },
  });
}

export function useV1AdminTeamMatches(
  filters?: AdminListFilters & {
    kind?: 'friendly' | 'league' | 'tournament';
    sort?: 'created_desc' | 'start_asc' | 'start_desc';
    regionId?: string;
  },
) {
  return useQuery({
    queryKey: v1Keys.adminTeamMatches(filters as Record<string, unknown>),
    queryFn: () => v1Get<AdminCursorPage<V1AdminTeamMatchRow>>('/admin/team-matches', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

export function useV1CreateAdminTeamMatchRecruitment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminTeamMatchRecruitmentPayload) =>
      v1Post<V1AdminTeamMatchRecruitmentResult>('/admin/team-matches', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'team-matches'] });
    },
  });
}

export function useV1ApproveAdminTeamMatchApplication(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, body }: { applicationId: string; body: V1AdminTeamMatchApprovalPayload }) =>
      v1Post<V1AdminTeamMatchApprovalResult>(
        `/admin/team-matches/${teamMatchId}/applications/${applicationId}/approve`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTeamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'team-matches'] });
    },
  });
}

export function useV1RejectAdminTeamMatchApplication(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, body }: { applicationId: string; body: V1AdminTeamMatchRejectionPayload }) =>
      v1Post<V1AdminTeamMatchRejectionResult>(
        `/admin/team-matches/${teamMatchId}/applications/${applicationId}/reject`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTeamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'team-matches'] });
    },
  });
}

export function useV1UpdateAdminTeamMatchRecruitment(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminTeamMatchRecruitmentUpdatePayload) =>
      v1Patch<V1AdminTeamMatchRecruitmentUpdateResult>(`/admin/team-matches/${teamMatchId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTeamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'teams'] });
    },
  });
}

export function useV1AdminStatusChangeLogs(filters?: AdminListFilters) {
  return useQuery({
    queryKey: v1Keys.adminStatusChangeLogs(filters as Record<string, unknown>),
    queryFn: () => v1Get<CursorPage<V1AdminStatusChangeLog>>('/admin/status-change-logs', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Admin — status-change mutations
// ---------------------------------------------------------------------------

type StatusChangeMutationVars = { id: string; status: string; reason: string };

export function useV1ChangeUserStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, reason }: StatusChangeMutationVars) =>
      v1Post<V1AdminStatusChangeResult>(`/admin/users/${id}/status`, { status, reason }),
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminUsers() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminUser(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
    },
  });
}

export function useV1DeleteAdminUser(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminDeleteUserPayload) =>
      // v1Delete 의 2번째 인자는 fetch 의 init 이 아니라 **body 그 자체**다. 여기서
      // { body: JSON.stringify(body) } 를 넘기면 한 번 더 감싸져
      // {"body":"{\"reason\":...}"} 가 전송되고, reason 이 없으니 서버가 400 을 낸다 —
      // 프로덕션에서 어드민 사용자 삭제가 두 번 다 400 으로 실패한 원인이다(2026-08-03).
      v1Delete<V1AdminStatusChangeResult>(`/admin/users/${userId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminUser(userId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
    },
  });
}

export function useV1ReleaseAdminUserPhone(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminReleaseUserPhonePayload) =>
      v1Post<V1AdminReleaseUserPhoneResult>(`/admin/users/${userId}/phone/release`, body),
    onSuccess: () => {
      // 상세와 목록이 같은 접두사를 쓴다 — 번호·인증 표시가 두 화면에서 함께 바뀐다.
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'users'] });
    },
  });
}

export function useV1ChangeMatchStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, reason }: StatusChangeMutationVars) =>
      v1Post<V1AdminStatusChangeResult>(`/admin/matches/${id}/status`, { status, reason }),
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMatches() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMatch(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
    },
  });
}

/** 숨김·복원은 응답 모양이 같고 같은 화면을 갱신한다 — 부르는 경로만 다르다. */
function useAdminMatchVisibilityMutation(matchId: string, action: 'hide' | 'unhide') {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AdminMatchVisibilityPayload) =>
      v1Post<V1AdminMatchVisibilityResult>(`/admin/matches/${encodeURIComponent(matchId)}/${action}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMatches() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminMatch(matchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
      // 같은 브라우저의 공개 화면 캐시도 숨김 여부를 다시 확인한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.matches() });
      queryClient.invalidateQueries({ queryKey: v1Keys.match(matchId) });
    },
  });
}

export function useV1HideAdminMatch(matchId: string) {
  return useAdminMatchVisibilityMutation(matchId, 'hide');
}

export function useV1UnhideAdminMatch(matchId: string) {
  return useAdminMatchVisibilityMutation(matchId, 'unhide');
}

export function useV1ChangeTeamStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, reason }: StatusChangeMutationVars) =>
      v1Post<V1AdminStatusChangeResult>(`/admin/teams/${id}/status`, { status, reason }),
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTeams() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTeam(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
    },
  });
}

/** 보관 팀 이름 변경(운영팀) — 같은 이름의 팀 때문에 보관을 못 풀 때의 출구. */
export function useV1RenameArchivedTeam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name, reason }: { id: string; name: string; reason: string }) =>
      v1Post<V1AdminTeamRenameResult>(`/admin/teams/${id}/name`, { name, reason }),
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTeams() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTeam(id) });
    },
  });
}

export function useV1ChangeTeamMatchStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, reason }: StatusChangeMutationVars) =>
      v1Post<V1AdminStatusChangeResult>(`/admin/team-matches/${id}/status`, { status, reason }),
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminOverview() });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatchesAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(id) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'team-matches'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'teams'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'home'] });
    },
  });
}
