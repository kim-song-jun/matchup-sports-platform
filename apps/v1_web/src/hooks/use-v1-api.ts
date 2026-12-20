'use client';

import { useV1DataSource } from '@/components/providers/v1-data-source';

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type Query, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { getV1ApiBaseUrl, v1Api, v1Delete, v1Get, v1MultipartPost, v1Patch, v1Post, v1Put, V1ApiError } from '@/lib/api-client';
import { trackEvent } from '@/lib/analytics';
import { compressImagesForUpload, type CompressOptions } from '@/lib/image-compress';
import { earliestPublicLivePollDelay, leagueFixturesPollDelay } from '@/lib/public-live-polling';
import { OPERATIONS_BOARD_POLL_INTERVAL_MS } from '@/lib/operations-board-polling';
import { isChatRoomListKey, v1Keys } from '@/lib/query-keys';
import { invalidateV1ChatMessageQueries } from './use-v1-realtime-socket';
import { useV1WindowFocusRefetch } from './use-v1-window-focus-refetch';
import { findInListCache } from '@/lib/list-cache-seed';
import { randomUuid } from '@/lib/uuid';
import type { GameLineup } from '@/types/game-operations';
import type { CompetitionKind } from '@/components/v1-ui/competition-kind-segment';
import type { TournamentSwitchMode } from '@/lib/tournament-format-labels';
import type {
  V1ChatRoomTeamContact,
  V1AdminTournamentPlayerRecordsResponse,
  V1AdminRosterEligibleMembersResponse,
  AdminListFilters,
  AdminCursorPage,
  CursorPage,
  V1AdminGrantResult,
  V1AdminInquiryDetail,
  V1AdminInquiryPendingCount,
  V1AdminTeamMatchPendingApplicationCount,
  V1AdminInquiryReplyPayload,
  V1AdminInquiryRow,
  V1AdminInquiryStatusPayload,
  V1AdminReportedTeamRow,
  V1AdminLog,
  V1AdminContentAsset,
  V1AdminPopupCreatePayload,
  V1AdminPopupCreateResult,
  V1AdminPopupDeleteResult,
  V1AdminPopupDetailResult,
  V1AdminPopupRow,
  V1AdminPopupUpdatePayload,
  V1AdminPopupUpdateResult,
  V1ActivePopupResponse,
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
  V1FoundAccount,
  V1SmsFailureSummary,
  V1AdminMonitoringSummary,
  V1AdminOpsSummary,
  V1AdminErrorLogsPage,
  V1AdminErrorLogDetail,
  V1AdminErrorLogFilters,
  V1GameOperationFlag,
  V1GameOperationFlagKey,
  V1SimplifiedOperationFlagGateStatus,
  V1SimplifiedOperationFlagTogglePayload,
  V1SetSimplifiedOperationFlagGatePayload,
  V1AdminMatchDetail,
  V1AdminTeamMatchDetail,
  V1AdminMatchRow,
  V1AdminMatchVisibilityPayload,
  V1AdminMatchVisibilityResult,
  V1AdminMe,
  V1AdminOverview,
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
  V1AuthMe,
  V1AuthSessionResponse,
  V1CancelWithdrawalPayload,
  V1EmailChangeRequestPayload,
  V1EmailChangeRequestResult,
  V1EmailChangeVerifyPayload,
  V1EmailChangeVerifyResult,
  V1LinkApplePayload,
  V1LinkKakaoPayload,
  V1LinkEmailCompletePayload,
  V1LinkEmailCompleteResult,
  V1LinkEmailRequestPayload,
  V1LinkEmailRequestResult,
  V1LinkEmailVerifyPayload,
  V1LinkEmailVerifyResult,
  V1LinkPendingPayload,
  V1LinkSocialResult,
  V1RevokeOtherSessionsResult,
  V1UnlinkLoginMethodPayload,
  V1UnlinkLoginMethodResult,
  V1PhoneVerifyResult,
  V1EmailLoginResult,
  V1LoginStepUpResendResult,
  V1CurrentSignupTerms,
  V1CurrentTerms,
  V1PrivacyNoticeAcknowledgement,
  V1PrivacyNoticeStatus,
  V1ChatMessage,
  V1ChatMessageSendResult,
  V1ChatShareKind,
  V1ChatFileUploadResult,
  V1ChatRoom,
  V1ChatRoomDetail,
  V1ChatRoomMeUpdate,
  V1ChatRoomResolveResult,
  V1CreateInquiryPayload,
  V1Home,
  V1InquiriesPage,
  V1Inquiry,
  V1MasterRegionsResponse,
  V1MasterSportsResponse,
  V1Match,
  V1MatchCompletionPayload,
  V1MatchCompletionResult,
  V1MatchApplicationEligibility,
  V1MatchApplicationsPage,
  V1MatchApplicationResult,
  V1MatchEdit,
  V1MatchMutationPayload,
  V1MatchMutationResult,
  V1MatchUpdatePayload,
  V1MyActivitySummary,
  V1MyJoinApplicationsPage,
  V1RecentVenue,
  V1MyRegionUpdateResult,
  V1MyTeamsResponse,
  V1Notification,
  V1NotificationPreferences,
  V1NotificationsPage,
  V1Notice,
  V1NoticeResponse,
  V1NoticesResponse,
  V1OnboardingDetail,
  V1OnboardingMutationResult,
  V1OnboardingPreferencePayload,
  V1Profile,
  V1ProfileUpdateResult,
  V1PopupTargetScreen,
  V1PublicProfile,
  V1Region,
  V1ResolveLocationResponse,
  V1RecentSearch,
  V1RecentSearchesResponse,
  V1ReviewListResponse,
  V1ReviewReceivedResponse,
  V1ReviewReceivedSummaryResponse,
  V1ReviewSourceResponse,
  V1ReviewSourceType,
  V1ReviewSubmitPayload,
  V1ReviewSubmitResponse,
  V1Settings,
  V1MarketingConsentUpdate,
  V1Sport,
  V1Team,
  V1TeamCompetitionEntries,
  V1TeamDetail,
  V1TeamDissolutionPreview,
  V1DissolveTeamResult,
  V1RestoreTeamResult,
  V1MyDissolvedTeams,
  V1TeamJoinApplicationResult,
  V1TeamJoinApplicationsPage,
  V1TeamJoinEligibility,
  V1TeamNameAvailability,
  V1TeamMembersPage,
  V1TeamMembershipMutationResult,
  V1TeamMatch,
  V1MyTeamMatch,
  V1TeamMatchApplicationResult,
  V1TeamMatchApplicationsPage,
  V1TeamMatchEdit,
  V1TeamMatchRuleOptions,
  V1TeamMatchEligibility,
  V1TeamMatchLineup,
  V1TeamMatchLineupChangeRequestResult,
  V1TeamMatchLineupSavePayload,
  V1TeamMatchLineupSaveResult,
  V1TeamMatchLineupSubmitResult,
  V1TeamMatchLateAdditionPayload,
  V1TeamMatchLateAdditionResult,
  V1TeamMatchOpponentLineup,
  V1TeamMatchMutationPayload,
  V1TeamMatchMutationResult,
  V1TeamMatchUpdatePayload,
  V1AdminGlobalSearchResult,
  V1AdminHubInbox,
  V1Game,
  V1GameResultRevision,
  V1CreateGameResultRevisionPayload,
  V1SubmitGameResultRevisionPayload,
  V1DecideGameResultRevisionPayload,
  V1GameRevisionMutationResult,
  V1TeamMutationPayload,
  V1TeamMutationResult,
  V1TeamUpdatePayload,
  V1TeamSchedulesPage,
  V1TeamScheduleDetail,
  V1TeamScheduleMutationResult,
  V1CreateScheduleDto,
  V1UpdateScheduleDto,
  V1CancelScheduleDto,
  V1CancelScheduleResult,
  V1CompleteScheduleResult,
  V1TriggerScheduleReminderDto,
  V1TriggerScheduleReminderResult,
  V1SetScheduleAttendanceDto,
  V1SetScheduleAttendanceResult,
  V1CreateGuestRecruitmentDto,
  V1UpdateGuestRecruitmentDto,
  V1GuestRecruitmentMutationResult,
  V1CreateGuestApplicationDto,
  V1GuestApplicationResult,
  V1MySchedulePage,
  V1UploadImagesResult,
  V1TournamentListPage,
  V1TournamentDetail,
  V1PendingTournamentReview,
  V1TournamentReview,
  V1TournamentReviewsPage,
  V1AdminTournamentReviewsPage,
  V1TournamentAward,
  V1AdminTournamentAwardSet,
  V1TournamentAwardSetInput,
  V1TournamentRegistration,
  V1TournamentRosterResponse,
  V1AdminTournamentRosterResponse,
  V1TournamentPlayer,
  V1AdminTournamentListPage,
  V1AdminRegistrationListPage,
  V1AdminTournamentRegistration,
  V1AdminTournamentRegistrationWithIdempotent,
  V1AdminTournamentBracket,
  V1AdminBracketGroup,
  V1AdminBracketGroupTeam,
  V1AdminBracketFixture,
  V1AdminTournamentAnnouncement,
  V1AdminTournamentAnnouncementWithIdempotent,
  V1AdminTournamentSponsor,
  V1AdminTournamentSponsorListResult,
  V1AdminTournamentStatusChangeResult,
  V1PublishBracketResult,
  V1UnpublishBracketResult,
  V1StandingsRecalculateResult,
  V1ExportRosterCsvResult,
  V1Tournament,
  V1StageTieBreakView,
  V1TournamentTieBreakOrder,
  V1CreateTournamentPayload,
  V1UpdateTournamentPayload,
  V1LineupSizeOptions,
  V1ChangeTournamentStatusPayload,
  V1CreateRegistrationPayload,
  V1SubmitRegistrationPayload,
  V1CancelRegistrationRequestPayload,
  V1AddPlayerPayload,
  V1UpdatePlayerEligibilityPayload,
  V1UpdateTeamPlayerEligibilityPayload,
  V1SelfDeclareEligibilityPayload,
  V1SelfDeclareEligibilityResult,
  V1AdminConfirmPaymentPayload,
  V1AdminConfirmRegistrationPayload,
  V1AdminCancelRegistrationPayload,
  V1AdminRosterLockPayload,
  V1CreateGroupPayload,
  V1CreateGroupTeamPayload,
  V1CreateFixturePayload,
  V1CreateFixtureResponse,
  V1UpdateFixturePayload,
  V1UpdateFixtureResult,
  V1CreateAnnouncementPayload,
  V1CreateTournamentSponsorPayload,
  V1UpdateTournamentSponsorPayload,
  V1DeleteAnnouncementResult,
  V1AdminAnnouncementListResult,
  V1UpdateAnnouncementPayload,
  V1TeamInvitationSummary,
  V1TeamInvitationsPage,
  V1ReceivedInvitation,
  V1ReceivedInvitationsPage,
  V1SendInvitationResult,
  V1InvitationActionResult,
  V1TeamInvitationBatchResult,
  V1TeamInviteLink,
  V1TeamInviteLinkIssueResult,
  V1TeamRecruitmentManager,
  V1RecruitingTeamsPage,
  V1RecruitingTeamsQuery,
  V1SaveTeamRecruitmentPayload,
  V1TeamInviteLinkPreview,
  V1IntegrationSettings,
  V1UpdateIntegrationSettingsPayload,
  V1ReviewPolicySettings,
  V1UpdateReviewPolicySettingsPayload,
  V1AdminSiteInfo,
  V1UpdateSiteInfoPayload,
  V1GuestInquiryPurgeCandidates,
  V1PurgeGuestInquiriesPayload,
  V1PurgeGuestInquiriesResult,
  V1PublicKakaoMapsKeyResponse,
  V1PlaceSearchResponse,
  V1TournamentStaffListResponse,
  V1TournamentStaffCandidateSearchResponse,
  V1TournamentStaffAssignment,
  V1GrantTournamentStaffPayload,
  V1RevokeTournamentStaffPayload,
  V1MyTournamentStaffResponse,
  V1TournamentField,
  V1TournamentFieldListResponse,
  V1TournamentFixtureFieldResult,
  V1CreateTournamentFieldPayload,
} from '@/types/api';

type ListFilters = Record<string, string | number | boolean | null | undefined>;
type QueryOptions = { enabled?: boolean };

export function useV1AuthMe(options?: {
  enabled?: boolean;
  // 함수형 retry를 허용한다 — 세션 확인은 4xx면 즉시 포기하고 5xx는 재시도해야 해서
  // boolean 하나로는 두 정책을 같이 표현할 수 없다(retryTransientFailure 참고).
  retry?: boolean | number | ((failureCount: number, error: Error) => boolean);
}) {
  return useQuery({
    queryKey: v1Keys.authMe(),
    queryFn: () => v1Get<V1AuthMe>('/auth/me'),
    enabled: options?.enabled,
    retry: options?.retry,
  });
}

export function useV1Logout() {
  return useMutation({
    mutationFn: () => v1Post<{ ok: boolean }>('/auth/logout'),
  });
}

export function useV1EmailLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; password: string }) => v1Post<V1EmailLoginResult>('/auth/login', body),
    // Mutation callbacks run before the component callback that stores the
    // local session hint. Refetching here can send /auth/me without headers
    // and cache a 401 that immediately ejects the newly-created session.
    // A step-up challenge has no session: caching it as the auth snapshot would make
    // the app read `{ stepUp }` as a signed-in user.
    onSuccess: (result) => {
      if ('stepUp' in result) return;
      queryClient.setQueryData<V1AuthMe>(v1Keys.authMe(), result);
    },
  });
}

export function useV1LoginStepUpVerify() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { challengeToken: string; code: string }) =>
      v1Post<V1AuthSessionResponse>('/auth/login/step-up/verify', body),
    // Same snapshot rule as useV1EmailLogin: the verified response is the authoritative session.
    onSuccess: (result) => queryClient.setQueryData<V1AuthMe>(v1Keys.authMe(), result),
  });
}

export function useV1LoginStepUpResend() {
  return useMutation({
    mutationFn: (body: { challengeToken: string }) =>
      v1Post<V1LoginStepUpResendResult>('/auth/login/step-up/resend', body),
  });
}

// 연결로 바뀌는 건 로그인 수단 목록이다 — 그 목록을 담은 스냅샷(auth/me·설정·프로필)과, 서버가 남기는 연결 알림.
// 같은 계정이라 clearV1IdentityCache 는 하지 않는다.
function invalidateLoginMethodQueries(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
    queryClient.invalidateQueries({ queryKey: v1Keys.settings() }),
    queryClient.invalidateQueries({ queryKey: v1Keys.profile() }),
    queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() }),
  ]);
}

/** 로그인한 계정에 카카오를 붙인다. 웹은 인가 코드 + 인가 때 쓴 redirectUri, 네이티브 셸은 SDK 액세스 토큰. */
export function useV1LinkKakao() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1LinkKakaoPayload) => v1Post<V1LinkSocialResult>('/auth/link/kakao', body),
    onSuccess: () => invalidateLoginMethodQueries(queryClient),
  });
}

export function useV1LinkApple() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1LinkApplePayload) => v1Post<V1LinkSocialResult>('/auth/link/apple', body),
    onSuccess: () => invalidateLoginMethodQueries(queryClient),
  });
}

/** 충돌 409 가 준 연결 토큰으로, 방금 로그인한 계정에 그 제공자를 제공자 재인증 없이 붙인다. */
export function useV1LinkPending() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1LinkPendingPayload) => v1Post<V1LinkSocialResult>('/auth/link/pending', body),
    onSuccess: () => invalidateLoginMethodQueries(queryClient),
  });
}

/** 소셜 계정에 이메일 로그인을 더하는 1단계: 입력한 주소로 인증번호를 보낸다. 계정에는 아무것도 쓰지 않는다. */
export function useV1LinkEmailRequest() {
  return useMutation({
    mutationFn: (body: V1LinkEmailRequestPayload) => v1Post<V1LinkEmailRequestResult>('/auth/link/email/request', body),
  });
}

/** 2단계: 인증번호를 맞추고 `emailLinkToken` 을 받는다. */
export function useV1LinkEmailVerify() {
  return useMutation({
    mutationFn: (body: V1LinkEmailVerifyPayload) => v1Post<V1LinkEmailVerifyResult>('/auth/link/email/verify', body),
  });
}

/** 3단계: 비밀번호를 정해 이메일 로그인을 붙인다. 로그인 수단 목록과 계정 이메일이 바뀌므로 연결 훅과 같은 곳을 새로 읽는다. */
export function useV1LinkEmailComplete() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1LinkEmailCompletePayload) => v1Post<V1LinkEmailCompleteResult>('/auth/link/email/complete', body),
    onSuccess: () => invalidateLoginMethodQueries(queryClient),
  });
}

/** 계정 이메일 변경 1단계: 새 주소로 인증번호를 보낸다. 계정에는 아무것도 쓰지 않는다. */
export function useV1EmailChangeRequest() {
  return useMutation({
    mutationFn: (body: V1EmailChangeRequestPayload) => v1Post<V1EmailChangeRequestResult>('/me/email-change/request', body),
  });
}

/** 2단계: 인증번호를 맞추고 `emailChangeToken` 을 받는다. 이 토큰을 `useV1UpdateProfile` 의 `emailChangeToken` 으로 넘겨야 이메일이 바뀐다. */
export function useV1EmailChangeVerify() {
  return useMutation({
    mutationFn: (body: V1EmailChangeVerifyPayload) => v1Post<V1EmailChangeVerifyResult>('/me/email-change/verify', body),
  });
}

/**
 * 로그인 수단을 뗀다. 서버가 다른 기기를 모두 로그아웃시키고 이 기기의 쿠키만 새로 발급하므로 같은 계정으로 계속 쓴다 —
 * 연결 훅과 같은 곳(로그인 수단 목록을 담은 스냅샷, 서버가 남기는 알림)만 새로 읽는다.
 */
export function useV1UnlinkLoginMethod() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UnlinkLoginMethodPayload) => v1Post<V1UnlinkLoginMethodResult>('/auth/identities/unlink', body),
    onSuccess: () => invalidateLoginMethodQueries(queryClient),
  });
}

/** 이 기기를 뺀 모든 기기에서 로그아웃한다. 읽어 둔 데이터는 그대로라 새로 읽을 것이 없다. */
export function useV1RevokeOtherSessions() {
  return useMutation({
    mutationFn: () => v1Post<V1RevokeOtherSessionsResult>('/auth/sessions/revoke-others'),
  });
}

/**
 * 탈퇴 신청을 철회하고 세션을 받는다(로그인 응답과 같은 모양).
 * 로그인 훅과 같은 규칙으로 응답을 인증 스냅샷에 넣는다 — 세션 힌트 저장과 `clearV1IdentityCache` 는 호출한 화면이 한다.
 */
export function useV1CancelWithdrawal() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CancelWithdrawalPayload) => v1Post<V1AuthSessionResponse>('/auth/withdrawal/cancel', body),
    onSuccess: (result) => queryClient.setQueryData<V1AuthMe>(v1Keys.authMe(), result),
  });
}

export function useV1Register() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      nickname: string;
      email: string;
      password: string;
      gender: 'male' | 'female';
      realName?: string;
      displayName?: string;
      phone: string;
      birthDate: string;
      profileImageUrl?: string;
      requiredTermsAccepted: boolean;
      acceptedTermsDocumentIds: string[];
      phoneProofToken?: string;
      recordConsent?: { granted: boolean; policyHash: string };
    }) =>
      v1Post<V1AuthSessionResponse>('/auth/register', body),
    onSuccess: (result) => queryClient.setQueryData<V1AuthMe>(v1Keys.authMe(), result),
  });
}

export function useV1CompleteSocialProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      gender: 'male' | 'female';
      realName?: string;
      displayName?: string;
      phone: string;
      birthDate: string;
      profileImageUrl?: string;
      recordConsent?: { granted: boolean; policyHash: string };
    }) =>
      v1Post<V1AuthSessionResponse>('/auth/social-profile', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
  });
}

export function useV1DeferSocialProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      v1Post<V1AuthSessionResponse>('/auth/social-profile/defer'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
  });
}

export function useV1CompleteSocialTerms() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { requiredTermsAccepted: boolean; acceptedTermsDocumentIds: string[]; ageConfirmed: boolean }) =>
      v1Post<V1AuthSessionResponse & { next: { route: string } }>('/auth/social-terms', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
  });
}

export function useV1PhoneIssue() {
  return useMutation({
    mutationFn: (body: { phone: string }) =>
      v1Post<{ expiresAt: string; devCode?: string }>('/auth/phone/issue', body),
  });
}

export function useV1PhoneVerify() {
  return useMutation({
    // purpose 를 생략하면 가입용 토큰이 발급된다. 계정 찾기·비밀번호 재설정은
    // 'password_reset' 을 넘겨 가입용 증명과 섞이지 않게 한다.
    mutationFn: (body: { phone: string; code: string; purpose?: 'signup' | 'password_reset' }) =>
      v1Post<V1PhoneVerifyResult>('/auth/phone/verify', body),
  });
}

/**
 * 번호로 계정을 찾는다. `email`+`emailProofToken`(이메일 인증 `proofToken`)을 함께 보내면, 그 메일함이 찾은 계정
 * 자신의 이메일일 때에 한해 응답이 마스킹된 이메일과 탈퇴 종료일까지 채운다. 둘 중 하나만 보내면 400이다.
 */
export function useV1FindAccountByPhone() {
  return useMutation({
    mutationFn: (body: { phone: string; proofToken: string; email?: string; emailProofToken?: string }) =>
      v1Post<V1FoundAccount>('/auth/recovery/find-account', body),
  });
}

/** 인증된 이메일의 계정에서 사용 가능한 로그인 수단을 조회한다. */
export function useV1FindAccountByEmail() {
  return useMutation({
    mutationFn: (body: { email: string; proofToken: string }) =>
      v1Post<V1FoundAccount>('/auth/recovery/email/find-account', body),
  });
}

/**
 * 비로그인 이메일 OTP — 계정 찾기와 비밀번호 재설정에 사용. 로그인 후 이메일 인증(/verification/email/*)은
 * 인증 가드 뒤라 여기 쓸 수 없어 공개 엔드포인트가 따로 있다.
 *
 * 응답은 가입 여부를 드러내지 않는다(계정 열거 방어) — 화면도 "가입된 주소면 보냈다"는 식으로만
 * 안내하고, 없는 계정을 드러내는 문구를 쓰지 않는다. devCode 는 실발송 수단이 하나도 없는
 * 개발/CI 환경(dev-echo)에서만, 그것도 메일을 실제로 보낸 경우에만 붙는다.
 */
export function useV1RecoveryEmailIssue() {
  return useMutation({
    mutationFn: (body: { email: string }) =>
      v1Post<{ sent: true; expiresAt: string; devCode?: string }>('/auth/recovery/email/request', body),
  });
}

export function useV1RecoveryEmailVerify() {
  return useMutation({
    // 용도(purpose)는 서버가 복구용으로 고정한다.
    mutationFn: (body: { email: string; code: string }) =>
      v1Post<{ verified: boolean; proofToken?: string }>('/auth/recovery/email/confirm', body),
  });
}

export function useV1ResetPasswordByEmail() {
  return useMutation({
    mutationFn: (body: { email: string; proofToken: string; newPassword: string }) =>
      v1Post<{ ok: true }>('/auth/recovery/email/reset-password', body),
  });
}

export function useV1AuthedPhoneRequest() {
  return useMutation({
    mutationFn: (body: { phone: string }) =>
      v1Post<{ sent: boolean; channel: 'phone'; target?: string; alreadyVerified?: boolean; expiresAt?: string; devCode?: string }>(
        '/verification/phone/request',
        body,
      ),
  });
}

export function useV1AuthedPhoneConfirm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { code: string }) =>
      v1Post<{ verified: boolean; verification: { emailVerified: boolean; phoneVerified: boolean } }>(
        '/verification/phone/confirm',
        body,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
  });
}

export function useV1AuthedEmailRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      v1Post<{ sent: boolean; channel: 'email'; target?: string; alreadyVerified?: boolean; expiresAt?: string; devCode?: string }>(
        '/verification/email/request',
      ),
    // 이미 인증된 계정이면 캐시된 /auth/me 가 낡은 것이다 — 다시 읽어 권유 배너를 걷어낸다.
    onSuccess: (result) => (result.alreadyVerified ? queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }) : undefined),
  });
}

export function useV1AuthedEmailConfirm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { code: string }) =>
      v1Post<{ verified: boolean; verification: { emailVerified: boolean; phoneVerified: boolean } }>(
        '/verification/email/confirm',
        body,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
  });
}

export function useV1CheckEmail() {
  return useMutation({
    mutationFn: (email: string) => v1Get<{ available: boolean }>('/auth/check-email', { email }),
  });
}

export function useV1CheckNickname() {
  return useMutation({
    mutationFn: (nickname: string) => v1Get<{ available: boolean }>('/auth/check-nickname', { nickname }),
  });
}

export function useV1Onboarding() {
  return useQuery({
    queryKey: v1Keys.onboarding(),
    queryFn: () => v1Get<V1OnboardingDetail>('/onboarding'),
  });
}

export function useV1SaveOnboardingPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1OnboardingPreferencePayload) => v1Patch<V1OnboardingMutationResult>('/onboarding/preferences', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.onboarding() });
      queryClient.invalidateQueries({ queryKey: v1Keys.profile() });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1CompleteOnboarding() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<V1OnboardingMutationResult>('/onboarding/complete'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.authMe() }),
  });
}

export function useV1DeferOnboarding() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason: 'skip_now' | 'later' | 'unknown' }) => v1Post<V1OnboardingMutationResult>('/onboarding/defer', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.authMe() });
      queryClient.invalidateQueries({ queryKey: v1Keys.onboarding() });
    },
  });
}

export function useV1MasterSports(options?: { seed?: V1Sport[] }) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.masterSports(),
    queryFn: async () => {
      const response = await v1Get<V1Sport[] | V1MasterSportsResponse>('/master/sports');
      return Array.isArray(response) ? response : response.sports;
    },
    placeholderData: options?.seed,
  });
}

export function useV1MasterRegions() {
  return useQuery({
    queryKey: v1Keys.masterRegions(),
    queryFn: async () => {
      const response = await v1Get<V1Region[] | V1MasterRegionsResponse>('/master/regions');
      const regions = Array.isArray(response) ? response : response.regions;
      return regions.flatMap((region) => [
        { ...region, parentId: region.parentId ?? null },
        ...(region.children ?? []).map((child) => ({ ...child, parentId: child.parentId ?? region.id })),
      ]);
    },
  });
}

export function useV1ResolveLocation() {
  return useMutation({
    mutationFn: (body: {
      latitude: number;
      longitude: number;
      locationConsentAccepted: true;
    }) =>
      v1Post<V1ResolveLocationResponse>('/master/regions/resolve-location', body),
  });
}

export function useV1UpdateMyRegion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { regionId: string }) => v1Patch<V1MyRegionUpdateResult>('/me/regions', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.profile() });
      queryClient.invalidateQueries({ queryKey: v1Keys.settings() });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1UpdateMyPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      sports: Array<{
        sportId: string;
        levelId?: string | null;
        // [D14] 선호 포지션(주/부). 타입에 없으면 값이 실려도 **조용히 빠질** 수 있다 --
        // 저장은 되는데 안 반영되는 종류라 화면만 보면 원인을 못 찾는다.
        preferredPosition?: string | null;
        secondaryPreferredPosition?: string | null;
      }>;
      regions: Array<{ regionId: string; primary: boolean }>;
    }) =>
      v1Patch<{
        sports: NonNullable<V1Profile['sports']>;
        regions: Array<{ regionId: string; name: string; primary: boolean }>;
        updatedAt: string;
      }>('/me/preferences', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.profile() });
      queryClient.invalidateQueries({ queryKey: v1Keys.onboarding() });
      queryClient.invalidateQueries({ queryKey: v1Keys.settings() });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1RecentSearches() {
  return useQuery({
    queryKey: v1Keys.recentSearches(),
    queryFn: () => v1Get<V1RecentSearchesResponse>('/search/recent', { limit: 8 }),
  });
}

export function useV1RecordSearch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { query: string; filters?: Record<string, unknown> }) => v1Post<V1RecentSearch>('/search/recent', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.recentSearches() }),
  });
}

export function useV1Home(filters?: ListFilters) {
  return useQuery({
    queryKey: v1Keys.home(filters),
    queryFn: () => v1Get<V1Home>('/home', filters),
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

export function useV1Notices(filters?: ListFilters, options?: { seed?: V1NoticesResponse }) {
  return useQuery({
    queryKey: v1Keys.notices(filters),
    queryFn: () => v1Get<V1NoticesResponse>('/notices', filters),
    placeholderData: options?.seed,
  });
}

export function useV1Notice(noticeId: string, options?: { seed?: V1NoticeResponse | null }) {
  const seed = options?.seed;
  return useQuery({
    queryKey: v1Keys.notice(noticeId),
    queryFn: () => v1Get<V1NoticeResponse>(`/notices/${noticeId}`),
    enabled: Boolean(noticeId),
    // 공지는 뷰어에 따라 달라지는 값도, 행동 버튼도 없다 — seed 를 그대로 첫 화면에 쓴다.
    placeholderData: seed ?? undefined,
  });
}

export function useV1Inquiries(filters?: ListFilters) {
  return useQuery({
    queryKey: v1Keys.inquiries(filters),
    queryFn: () => v1Get<V1InquiriesPage>('/inquiries', filters),
  });
}

export function useV1Inquiry(inquiryId: string) {
  return useQuery({
    queryKey: v1Keys.inquiry(inquiryId),
    queryFn: () => v1Get<V1Inquiry>(`/inquiries/${inquiryId}`),
    enabled: Boolean(inquiryId),
    retry: false,
  });
}

export function useV1CreateInquiry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateInquiryPayload) => v1Post<V1Inquiry>('/inquiries', body),
    onSuccess: (inquiry) => {
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'inquiries'] });
      queryClient.setQueryData(v1Keys.inquiry(inquiry.inquiryId), inquiry);
    },
  });
}

export function useV1Matches(filters?: ListFilters, options?: QueryOptions & { seed?: CursorPage<V1Match> }) {
  const seed = options?.seed;
  return useQuery({
    queryKey: v1Keys.matches(filters),
    queryFn: () => v1Get<CursorPage<V1Match>>('/matches', filters),
    enabled: options?.enabled,
    // "더 보기"로 cursor가 바뀌면 filters가 달라져 쿼리키가 바뀐다 — 이게 없으면 다음
    // 페이지를 받는 동안 query.data가 undefined로 잠깐 비어, 이미 쌓아둔 카드까지 통째로
    // 로딩 스켈레톤으로 되돌아간다(감사 결함 — 20건 컷오프 페이지네이션 추가분).
    // 직전 페이지가 없는 첫 진입에만 서버 seed 를 쓴다(useV1Tournaments 와 같다).
    placeholderData: (previous) => previous ?? seed,
  });
}

export function useV1MyMatches(filters?: ListFilters, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.all, 'me', 'matches', filters ?? {}] as const,
    queryFn: () => v1Get<CursorPage<V1Match>>('/me/matches', filters),
    enabled: options?.enabled,
  });
}

export function useV1MyMatchesInfinite(mode: 'joined' | 'created', options?: { enabled?: boolean }) {
  return useInfiniteQuery({
    queryKey: [...v1Keys.all, 'me', 'matches', 'infinite', mode] as const,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => v1Get<CursorPage<V1Match>>('/me/matches', { mode, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => last.pageInfo?.hasNext ? last.pageInfo.nextCursor ?? undefined : undefined,
    enabled: options?.enabled ?? true,
  });
}

export function useV1MyTeamMatchesInfinite(
  scope: 'applied' | 'created',
  options?: { enabled?: boolean },
) {
  return useInfiniteQuery({
    queryKey: [...v1Keys.all, 'me', 'team-matches', 'infinite', scope] as const,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      v1Get<CursorPage<V1MyTeamMatch>>('/me/team-matches', {
        scope,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    getNextPageParam: (last) =>
      last.pageInfo?.hasNext ? last.pageInfo.nextCursor ?? undefined : undefined,
    enabled: options?.enabled ?? true,
  });
}

export function useV1Match(matchId: string, options?: { seed?: V1Match | null }) {
  const queryClient = useQueryClient();
  const seed = options?.seed;
  return useQuery({
    queryKey: v1Keys.match(matchId),
    queryFn: () => v1Get<V1Match>(`/matches/${matchId}`),
    enabled: Boolean(matchId),
    // 목록에서 눌러 들어온 경우 그 카드가 이미 캐시에 있다 — 제목·장소·날짜를 진입
    // 즉시 보여주고, 상세 전용 필드는 실제 응답이 오면 채운다.
    //
    // 뷰어 상태(viewerState/viewer)와 참가자는 **일부러 지운다.** 목록 응답이 이 필드를
    // 주는지는 엔드포인트마다 다르고, 목록의 축약된 값으로 CTA를 그리면 이미 신청한
    // 매치에 "참가 신청"이 뜨는 식으로 사용자를 잘못 이끈다. 화면 쪽은 이 데이터가
    // placeholder 인 동안(`isPlaceholderData`) CTA를 잠근다.
    //
    // 서버가 넘긴 seed 가 있으면 그것을 먼저 쓴다(딥링크·푸시·새로고침 진입). 목록을
    // 거치지 않은 진입에는 캐시가 없으므로 seed 만이 첫 화면을 채울 수 있다.
    placeholderData: () => {
      const source =
        seed ??
        findInListCache<V1Match>(
          queryClient,
          v1Keys.matchesAll(),
          (item) => (item.matchId ?? item.id) === matchId,
        );
      if (!source) return undefined;
      return { ...source, viewerState: undefined, viewer: undefined, participantsPreview: undefined };
    },
  });
}

export function useV1MatchEdit(matchId: string) {
  return useQuery({
    queryKey: [...v1Keys.match(matchId), 'edit'] as const,
    queryFn: () => v1Get<V1MatchEdit>(`/matches/${matchId}/edit`),
    enabled: Boolean(matchId),
  });
}

/**
 * #3 1단계: 개인 매치 위저드의 장소 입력창 포커스 시 보여줄 최근 사용 장소 칩.
 * 로그인 사용자만 호출 가능(서버가 hostUserId=현재 사용자로 조회) — 위저드는 항상
 * 로그인 상태에서만 진입하므로 별도 enabled 게이트가 필요 없다.
 */
export function useV1MyRecentVenues() {
  return useQuery({
    queryKey: v1Keys.myRecentVenues(),
    queryFn: () => v1Get<{ items: V1RecentVenue[] }>('/matches/me/recent-venues'),
    staleTime: 60_000,
  });
}

export function useV1MatchApplicationEligibility(matchId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.match(matchId), 'application-eligibility'] as const,
    queryFn: () => v1Get<V1MatchApplicationEligibility>(`/matches/${matchId}/application-eligibility`),
    enabled: Boolean(matchId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1CreateMatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1MatchMutationPayload) => v1Post<V1MatchMutationResult>('/matches', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1ApplyMatch(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { message?: string | null }) => v1Post<V1MatchApplicationResult>(`/matches/${matchId}/applications`, body ?? {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1UpdateMatch(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1MatchUpdatePayload) => v1Patch<V1MatchMutationResult>(`/matches/${matchId}`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1CancelMatch(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) => v1Post<{ matchId: string; status: string; detailRoute: string }>(`/matches/${matchId}/cancel`, body ?? {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

/**
 * 개인 매치 모집 마감 — 팀매치 useV1CloseTeamMatch 와 같은 계약(POST :id/close).
 * 취소와 달리 되돌릴 수 있다(useV1ReopenMatch). 대기 중이던 신청서는 서버에서
 * expired 로 정리되므로 신청 목록 캐시도 함께 비운다.
 */
export function useV1CloseMatch(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<{ matchId: string; status: string; expiredApplications: number; detailRoute: string }>(`/matches/${matchId}/close`, body ?? {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1CompleteMatch(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1MatchCompletionPayload) =>
      v1Post<V1MatchCompletionResult>(`/matches/${matchId}/complete`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.match(matchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.matches() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.match(matchId), 'applications'] });
    },
  });
}

/** 개인 매치 모집 재개 — 호스트가 닫은 것과 마감 시각이 지난 것 둘 다 되돌린다. */
export function useV1ReopenMatch(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null; deadlineAt?: string | null }) =>
      v1Post<{ matchId: string; status: string; deadlineAt: string | null; detailRoute: string }>(`/matches/${matchId}/reopen`, body ?? {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1MatchApplications(matchId: string, filters?: ListFilters, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.match(matchId), 'applications', filters ?? {}] as const,
    queryFn: () => v1Get<V1MatchApplicationsPage>(`/matches/${matchId}/applications`, filters),
    enabled: Boolean(matchId) && (options?.enabled ?? true),
    retry: false,
  });
}

/**
 * queryFn 응답 shape을 검증한다. 서버가 malformed/undefined 페이지를 반환하면(네트워크 파싱
 * 실패 등) "신청자 0명"으로 조용히 뭉개지 않고 에러를 던져 react-query의 isError 경로로
 * 넘긴다 — 목록 화면(client.tsx)이 이미 `applicationsQuery.isError`에서 "신청 목록을
 * 불러오지 못했어요" 에러 상태를 렌더링하므로, 실패를 빈 상태로 위장하지 않고 그대로 노출한다.
 */
function assertValidMatchApplicationsPage(
  page: V1MatchApplicationsPage | undefined | null,
): V1MatchApplicationsPage {
  if (!page || !Array.isArray(page.items) || !page.pageInfo) {
    throw new Error('Malformed match applications page response');
  }
  return page;
}

// Cursor-paginated applicant list for the host management screen. A match can hold
// up to 100 participants while the server caps each page at 50, so a single page can
// hide applicants the host must act on. useInfiniteQuery accumulates pages and, on
// approve/reject invalidation, refetches every loaded page so acted-on applicants drop
// out while the host keeps their place (manual cursor accumulation would double-append).
export function useV1MatchApplicationsInfinite(
  matchId: string,
  filters?: ListFilters,
  options?: { enabled?: boolean },
) {
  return useInfiniteQuery({
    queryKey: [...v1Keys.match(matchId), 'applications', 'infinite', filters ?? {}] as const,
    queryFn: ({ pageParam }) =>
      v1Get<V1MatchApplicationsPage>(`/matches/${matchId}/applications`, {
        ...filters,
        ...(pageParam ? { cursor: pageParam } : {}),
      }).then(assertValidMatchApplicationsPage),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage?.pageInfo?.hasNext ? lastPage.pageInfo.nextCursor : undefined,
    enabled: Boolean(matchId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1WithdrawMatchApplication(matchId: string, applicationId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<V1MatchApplicationResult>(`/match-applications/${applicationId}/withdraw`, body ?? {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1ApproveMatchApplication(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, note }: { applicationId: string; note?: string | null }) =>
      v1Post<V1MatchApplicationResult>(`/match-applications/${applicationId}/approve`, { note: note ?? null }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1ChangeMatchParticipant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ participantId, action, reason }: {
      participantId: string;
      action: 'cancel-approval' | 'mark-cancelled';
      reason: string;
    }) => v1Post<{ participantId: string; status: 'removed' | 'no_show' }>(
      `/match-participants/${participantId}/${action}`, { reason },
    ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1RejectMatchApplication(matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, reason }: { applicationId: string; reason?: string | null }) =>
      v1Post<V1MatchApplicationResult>(`/match-applications/${applicationId}/reject`, { reason: reason ?? null }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.all }),
  });
}

export function useV1Teams(filters?: ListFilters, options?: QueryOptions & { seed?: CursorPage<V1Team> }) {
  return useQuery({
    queryKey: v1Keys.teams(filters),
    queryFn: () => v1Get<CursorPage<V1Team>>('/teams', filters),
    enabled: options?.enabled,
    // teams/page.tsx가 크롤러용으로 이미 받아 둔 무필터 목록을 첫 표시값으로 쓴다 —
    // useV1TeamDetail의 seed와 같은 패턴(899행). 추가 요청 없이 첫 화면을 채운다.
    placeholderData: options?.seed,
  });
}

export function useV1TeamPages(
  filters?: ListFilters,
  options?: QueryOptions & {
    seed?: CursorPage<V1Team>;
    initialCursor?: string;
    metadataSeed?: CursorPage<V1Team>;
  },
) {
  const pagesQuery = useInfiniteQuery({
    queryKey: [...v1Keys.teams(filters), options?.initialCursor ?? null, 'infinite'] as const,
    initialPageParam: options?.initialCursor as string | undefined,
    queryFn: ({ pageParam }) =>
      v1Get<CursorPage<V1Team>>('/teams', {
        ...(filters ?? {}),
        // 목록 머리의 전체 건수는 첫 페이지 응답에서만 읽는다. 다음 페이지 요청에는 붙이지 않는다.
        ...(pageParam ? { cursor: pageParam } : { includeFacets: true }),
      }),
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo?.hasNext ? lastPage.pageInfo.nextCursor ?? undefined : undefined,
    enabled: options?.enabled,
    // initialData가 아니라 placeholderData를 쓴다. initialData는 dataUpdatedAt을 "지금"으로
    // 찍어 seed를 진짜 성공 데이터로 취급하므로, staleTime(providers.tsx: 60_000ms) 동안은
    // 배경 refetch조차 안 돈다 — seed가 빈 목록이면(revalidate=300 시절 빌드 타임에 그렇게
    // 구워졌다) 그 빈 상태가 최대 1분간 그대로 보인다. placeholderData는 항상 실제 fetch를
    // 트리거하면서 그 결과가 올 때까지만 seed를 보여준다(useV1TeamDetail·useV1Match와 동일 패턴).
    placeholderData: options?.seed
      ? { pages: [options.seed], pageParams: [options.initialCursor] }
      : undefined,
  });
  const metadataQuery = useQuery({
    queryKey: [...v1Keys.teams(filters), 'list-metadata'] as const,
    queryFn: () => v1Get<CursorPage<V1Team>>('/teams', {
      ...(filters ?? {}),
      limit: 1,
      includeFacets: true,
    }),
    enabled: Boolean(options?.initialCursor) && options?.enabled !== false,
    initialData: options?.initialCursor ? options.metadataSeed : undefined,
    staleTime: 0,
  });

  return {
    ...pagesQuery,
    listMetadata: options?.initialCursor ? metadataQuery.data : undefined,
    isListMetadataPending: Boolean(options?.initialCursor) && metadataQuery.isPending,
    isListMetadataError: Boolean(options?.initialCursor) && metadataQuery.isError,
  };
}

/**
 * #3 1단계: 팀매치 위저드의 장소 입력창 포커스 시 보여줄, 이 팀이 호스트로 과거에
 * 실제로 입력했던 장소 칩. team 스텝에서 팀을 고르기 전에는 teamId가 비어 있어
 * enabled=false로 대기한다.
 */
export function useV1TeamRecentVenues(teamId: string) {
  return useQuery({
    queryKey: v1Keys.teamRecentVenues(teamId),
    queryFn: () => v1Get<{ items: V1RecentVenue[] }>(`/teams/${teamId}/recent-venues`),
    enabled: Boolean(teamId),
    staleTime: 60_000,
  });
}

export function useV1Team(teamId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.team(teamId),
    queryFn: () => v1Get<V1Team>(`/teams/${teamId}`),
    enabled: Boolean(teamId),
  });
}

// 읽기 화면만 `refetchOnWindowFocus` 로 다른 탭의 팀 정보 저장을 받는다. 편집폼은 기본값(끔)을 유지한다.
export function useV1TeamDetail(
  teamId: string,
  options?: { seed?: V1TeamDetail | null; refetchOnWindowFocus?: boolean | 'always' },
) {
  const seed = options?.seed;
  const focusPolicy = options?.refetchOnWindowFocus ?? false;
  const query = useQuery({
    queryKey: [...v1Keys.team(teamId), 'detail'] as const,
    queryFn: () => v1Get<V1TeamDetail>(`/teams/${teamId}`),
    enabled: Boolean(teamId),
    refetchOnWindowFocus: focusPolicy,
    // 서버 컴포넌트가 구조화 데이터·메타데이터를 위해 이미 받아 둔 응답을 첫 표시값으로 쓴다
    // (추가 요청이 아니다). 팀 이름·로고·소개·지역·멤버 수는 그대로 맞다.
    //
    // 다만 `viewer` 는 **지울 수 없다**(required 필드). 그리고 이 응답은 비인증이라 서버가
    // `{ role: 'none', joinState: 'none', canRequestJoin: false, disabledReason:
    // 'LOGIN_REQUIRED' }` 를 채워 보낸다(alpha 실측) — 로그인한 owner 가 이 값을 그대로
    // 보면 잠깐 "가입 신청"이나 "로그인이 필요해요"가 뜬다. 그래서 화면 쪽이
    // `isPlaceholderData` 동안 뷰어 의존 UI(CTA·컨택)를 잠근다.
    placeholderData: seed ?? undefined,
  });
  useV1WindowFocusRefetch(query, Boolean(teamId), focusPolicy);
  return query;
}

export function useV1CreateTeam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1TeamMutationPayload) => v1Post<V1TeamMutationResult>('/teams', body),
    // 새 팀이 바로 보여야 하는 곳 — 팀 목록, 내 팀 목록(팀매치 만들기), 팀매치 신청 가능 팀 목록
    // (팀매치에서 "팀 만들고 신청하기"로 왔다가 돌아가면 새 팀을 곧바로 고를 수 있어야 한다).
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: v1Keys.teams() }),
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'teams'] }),
      queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[1] === 'team-matches' && query.queryKey[3] === 'application-eligibility',
      }),
    ]),
  });
}

export function useV1UpdateTeam(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1TeamUpdatePayload) => v1Patch<V1TeamMutationResult>(`/teams/${teamId}`, body),
    onSuccess: (result, variables) => {
      queryClient.setQueryData<V1TeamDetail | undefined>(
        [...v1Keys.team(teamId), 'detail'],
        (current) =>
          current
            ? {
                ...current,
                version: result.version ?? current.version,
                membersVisibilityEnabled: result.membersVisibilityEnabled ?? variables.membersVisibilityEnabled ?? current.membersVisibilityEnabled,
                recordsVisibilityEnabled: result.recordsVisibilityEnabled ?? variables.recordsVisibilityEnabled ?? current.recordsVisibilityEnabled,
                profile: {
                  ...current.profile,
                  logoUrl: variables.logoUrl ?? null,
                  coverImageUrl: variables.coverImageUrl ?? null,
                  introduction: variables.introduction ?? null,
                  activityAreaText: variables.activityMemo ?? variables.activityAreaText ?? null,
                  activityDays: variables.activityDays ?? [],
                  activityFrequency: variables.activityFrequency ?? null,
                  activityTimeSlots: variables.activityTimeSlots ?? [],
                  activityTypes: variables.activityTypes ?? [],
                  activityMemo: variables.activityMemo ?? variables.activityAreaText ?? null,
                  activitySummary: formatTeamActivitySummaryFromPayload(variables),
                  skillLevelText: variables.skillLevelText ?? null,
                  genderRule: variables.genderRule ?? null,
                  joinPolicy: variables.joinPolicy,
                  memberGoalCount: variables.memberGoalCount ?? null,
                  membershipFee: variables.membershipFee ?? null,
                },
              }
            : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teams() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'teams'] });
    },
  });
}

function formatTeamActivitySummaryFromPayload(payload: V1TeamUpdatePayload) {
  const parts = [
    formatActivityDays(payload.activityDays ?? []),
    formatActivityLabels(payload.activityTimeSlots ?? [], {
      morning: '오전',
      lunch: '점심',
      afternoon: '오후',
      evening: '저녁',
      late_night: '심야',
    }).join('/'),
    payload.activityFrequency
      ? ({
          weekly_1: '주 1회',
          weekly_2: '주 2회',
          weekly_3: '주 3회',
          weekly_4_plus: '주 4회 이상',
          biweekly_1: '격주 1회',
          irregular: '비정기',
        } as Record<string, string>)[payload.activityFrequency]
      : null,
    formatActivityLabels(payload.activityTypes ?? [], {
      regular_meetup: '정기 모임',
      friendly_match: '친선 경기',
      team_match: '팀매치',
      tournament_prep: '대회 준비',
      training: '훈련/레슨',
      free_participation: '자유 참여',
      beginner_friendly: '초보 환영',
      competitive: '실력 중심',
    }).join('/'),
    payload.activityMemo?.trim(),
  ].filter(Boolean);
  return parts.join(' · ') || payload.activityAreaText?.trim() || null;
}

function formatActivityDays(days: string[]) {
  const ordered = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].filter((day) => days.includes(day));
  if (ordered.length === 7) return '매일';
  if (ordered.join(',') === 'mon,tue,wed,thu,fri') return '평일';
  if (ordered.join(',') === 'sat,sun') return '주말';
  return formatActivityLabels(ordered, { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' }).join('·');
}

function formatActivityLabels(values: string[], labels: Record<string, string>) {
  return values.map((value) => labels[value]).filter(Boolean);
}

export function useV1MyTeams(filters?: ListFilters, options?: QueryOptions) {
  return useQuery({
    queryKey: [...v1Keys.all, 'me', 'teams', filters ?? {}] as const,
    queryFn: () => v1Get<V1MyTeamsResponse>('/me/teams', filters),
    enabled: options?.enabled ?? true,
  });
}

export function useV1TeamMembers(teamId: string | null, filters?: ListFilters, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.team(teamId ?? ''), 'members', filters ?? {}] as const,
    queryFn: () => v1Get<V1TeamMembersPage>(`/teams/${teamId}/members`, filters),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
  });
}

export function useV1TeamJoinEligibility(teamId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.team(teamId), 'join-eligibility'] as const,
    queryFn: () => v1Get<V1TeamJoinEligibility>(`/teams/${teamId}/join-eligibility`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
    retry: false,
  });
}

/** 팀 만들기·수정 입력 중 이름 확인. null 이면 묻지 않는다. */
export function useV1TeamNameAvailability(params: { name: string; sportId: string; regionId: string; excludeTeamId?: string } | null) {
  return useQuery({
    queryKey: [...v1Keys.all, 'team-name-availability', params] as const,
    queryFn: () => v1Get<V1TeamNameAvailability>('/teams/name-availability', params ?? undefined),
    enabled: params !== null,
    retry: false,
  });
}

/**
 * 가입 신청/철회 후 다시 읽어야 하는 쿼리들.
 *
 * `invalidateQueries`의 프라미스를 **await**하는 것이 핵심이다. React Query는
 * onSuccess가 resolve될 때까지 `isPending`을 유지하므로, 버튼이 "처리 중"에서
 * 풀리는 시점엔 이미 새 상태가 캐시에 들어와 있다. await하지 않으면 버튼만 먼저
 * 활성화되고 라벨·배지는 한 박자 뒤에 바뀌어 "상태가 안 바뀐다"로 보인다.
 */
async function refetchTeamJoinState(queryClient: QueryClient, teamId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) }),
    queryClient.invalidateQueries({ queryKey: v1Keys.teams() }),
    queryClient.invalidateQueries({ queryKey: v1Keys.myJoinApplications() }),
  ]);
}

export function useV1CreateTeamJoinApplication(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { message?: string | null }) =>
      v1Post<V1TeamJoinApplicationResult>(`/teams/${teamId}/join-applications`, body ?? {}),
    onSuccess: () => refetchTeamJoinState(queryClient, teamId),
  });
}

/** GET /me/join-applications — 내가 보낸 가입 신청 목록(승인 대기 + 최근 처리 결과) */
export function useV1MyJoinApplications() {
  return useQuery({
    queryKey: v1Keys.myJoinApplications(),
    queryFn: () => v1Get<V1MyJoinApplicationsPage>('/me/join-applications'),
  });
}

/**
 * 신청 현황 목록에서의 신청 취소.
 *
 * 팀 상세용 `useV1WithdrawTeamJoinApplication`은 teamId·applicationId를 훅 인자로 받아
 * 한 팀에 고정된다. 목록은 여러 팀의 신청을 한 화면에서 다루므로 대상 식별자를
 * mutate 인자로 받는 훅이 따로 필요하다.
 */
export function useV1WithdrawMyJoinApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, reason }: { applicationId: string; teamId: string; reason?: string | null }) =>
      v1Post<V1TeamJoinApplicationResult>(`/team-join-applications/${applicationId}/withdraw`, {
        reason: reason ?? null,
      }),
    onSuccess: (_result, variables) => refetchTeamJoinState(queryClient, variables.teamId),
  });
}

export function useV1TeamJoinApplications(teamId: string, filters?: ListFilters, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.team(teamId), 'join-applications', filters ?? {}] as const,
    queryFn: () => v1Get<V1TeamJoinApplicationsPage>(`/teams/${teamId}/join-applications`, filters),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1WithdrawTeamJoinApplication(teamId: string, applicationId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<V1TeamJoinApplicationResult>(`/team-join-applications/${applicationId}/withdraw`, body ?? {}),
    onSuccess: () => refetchTeamJoinState(queryClient, teamId),
  });
}

export function useV1ApproveTeamJoinApplication(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, note }: { applicationId: string; note?: string | null }) =>
      v1Post<V1TeamJoinApplicationResult>(`/team-join-applications/${applicationId}/approve`, { note: note ?? null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'members'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'join-applications'] });
      // 홈 응답이 대기 가입 신청 수(배너)를 싣는다.
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1RejectTeamJoinApplication(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, reason }: { applicationId: string; reason?: string | null }) =>
      v1Post<V1TeamJoinApplicationResult>(`/team-join-applications/${applicationId}/reject`, { reason: reason ?? null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'join-applications'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1ChangeTeamMembershipRole(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ membershipId, role }: { membershipId: string; role: 'owner' | 'manager' | 'member' }) =>
      v1Patch<V1TeamMembershipMutationResult>(`/team-memberships/${membershipId}/role`, { role }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'members'] });
    },
  });
}

export function useV1RemoveTeamMembership(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ membershipId, reason }: { membershipId: string; reason?: string | null }) =>
      v1Post<V1TeamMembershipMutationResult>(`/team-memberships/${membershipId}/remove`, { reason: reason ?? null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'members'] });
    },
  });
}

// 본인이 스스로 팀을 나가는 self-service 경로. removeMembership(관리자가 타인을 강제 추방)과
// 별도 엔드포인트 — /teams/:teamId/leave (V1AuthGuard만, membershipId 불필요).
export function useV1LeaveTeam(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<V1TeamMembershipMutationResult>(`/teams/${teamId}/leave`, body ?? {}),
    onSuccess: async () => {
      // Leaving changes viewer-scoped team-match and league permissions. Reset
      // these caches before the mutation settles so SPA back navigation cannot
      // restore a stale participant viewer from the previous membership.
      await Promise.all([
        queryClient.resetQueries({ queryKey: v1Keys.teamMatchesAll() }),
        queryClient.resetQueries({ queryKey: v1Keys.myLeagues() }),
      ]);
      queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'members'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.teams() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'teams'] });
    },
  });
}

// ── Team dissolution (Task 180 H3) — 팀장 전용 해체(보관)·30일 복구 ─────────────
export function useV1TeamDissolutionPreview(teamId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.teamDissolutionPreview(teamId),
    queryFn: () => v1Get<V1TeamDissolutionPreview>(`/teams/${teamId}/dissolution-preview`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
  });
}

/** 해체·복구 뒤 팀이 목록·내 팀·해체한 팀·팀매치(자동 취소)·채팅방(보관/재개)에서 바뀐다. */
function invalidateTeamLifecycleCaches(queryClient: QueryClient) {
  // teamsAll 이 이 팀의 상세·멤버·해체 점검까지 덮는다.
  queryClient.invalidateQueries({ queryKey: v1Keys.teamsAll() });
  queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'teams'] });
  queryClient.invalidateQueries({ queryKey: v1Keys.myDissolvedTeams() });
  queryClient.invalidateQueries({ queryKey: v1Keys.teamMatchesAll() });
  queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms() });
}

export function useV1DissolveTeam(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { confirmTeamName: string }) => v1Post<V1DissolveTeamResult>(`/teams/${teamId}/dissolve`, body),
    onSuccess: () => invalidateTeamLifecycleCaches(queryClient),
  });
}

export function useV1RestoreTeam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId }: { teamId: string }) => v1Post<V1RestoreTeamResult>(`/teams/${teamId}/restore`, {}),
    onSuccess: () => invalidateTeamLifecycleCaches(queryClient),
  });
}

export function useV1MyDissolvedTeams(options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.myDissolvedTeams(),
    queryFn: () => v1Get<V1MyDissolvedTeams>('/me/dissolved-teams'),
    enabled: options?.enabled ?? true,
  });
}

// ── Team contacts (Task 9) ────────────────────────────────────────────────
// 팀 간 컨택 메시지. `toTeamId` 는 받는 팀(경로 파라미터), `fromTeamId` 는 보내는 팀(body).
/** 컨택 상태 — 채팅방의 teamContact 블록과 같은 값 집합(단일 출처는 types/api.ts). */
export type V1TeamContactStatus = V1ChatRoomTeamContact['status'];

export type V1TeamContact = {
  id: string;
  fromTeamId: string;
  toTeamId: string;
  message: string;
  status: V1TeamContactStatus;
  declineReason: string | null;
  expiresAt: string;
  createdAt: string;
};

/** 컨택 발신 응답 — 컨택 행 + 요청 시점에 함께 열린 채팅방("팀 컨택의 채팅 흡수" §4). */
export type V1TeamContactCreated = V1TeamContact & { chatRoomId: string; route: string };

export type V1TeamContactSummary = {
  pendingInbound: number;
  byTeam: Array<{ teamId: string; pendingInbound: number }>;
};

/** 내가 운영하는 모든 팀의 대기 중 받은 컨택 수. 마이 메뉴·팀 관리 메뉴 배지에 쓴다. */
export function useV1TeamContactSummary(options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.teamContactSummary(),
    queryFn: () => v1Get<V1TeamContactSummary>('/me/team-contacts/summary'),
    enabled: options?.enabled ?? true,
  });
}

export function useV1CreateTeamContact(toTeamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { fromTeamId: string; message: string }) =>
      v1Post<V1TeamContactCreated>(`/teams/${toTeamId}/contacts`, body),
    onSuccess: () => {
      // 발신 = 새 채팅방. 목록에 바로 보여야 한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms() });
    },
  });
}

/**
 * 컨택 상태가 바뀌면 그 방(상태 카드·입력 잠금)·방 목록(배지)·대기 건수 배지를 함께 무효화한다.
 * 전역 staleTime 이 30초라(providers.tsx) 안 건드리면 옛 상태가 그대로 서빙된다.
 */
function invalidateTeamContactCaches(queryClient: QueryClient) {
  // `chatRooms()` 는 `chatRoom(id)`·`chatMessages(id)` 의 접두사라 prefix 매칭으로 지금 보고 있는
  // 방과 메시지까지 함께 무효화된다 — 서버 응답의 chatRoomId 유무와 무관하게 항상 갱신된다
  // (후속 리뷰 Important 2; 훅 테스트 use-v1-api.team-contact-invalidation 이 재조회를 못박는다).
  queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms() });
  queryClient.invalidateQueries({ queryKey: v1Keys.teamContactSummary() });
}

type V1TeamContactRespondResult = { contact: V1TeamContact; alreadyProcessed: boolean; chatRoomId: string | null };

export function useV1AcceptTeamContact(contactId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Patch<V1TeamContactRespondResult>(`/team-contacts/${contactId}/accept`),
    onSuccess: () => invalidateTeamContactCaches(queryClient),
  });
}

export function useV1DeclineTeamContact(contactId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { reason?: string }) =>
      v1Patch<V1TeamContactRespondResult>(`/team-contacts/${contactId}/decline`, body),
    onSuccess: () => invalidateTeamContactCaches(queryClient),
  });
}

export function useV1WithdrawTeamContact(contactId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<V1TeamContactRespondResult>(`/team-contacts/${contactId}/withdraw`),
    onSuccess: () => invalidateTeamContactCaches(queryClient),
  });
}

// ── Team contact blocks & policy (Task 4, Phase 2/3) ──────────────────────
// 백엔드 권한 검증(assertCanManageTeam, owner/manager)만 신뢰한다 — 여기서 role 분기하지 않는다.

export type V1TeamContactBlock = {
  id: string;
  teamId: string;
  blockedTeamId: string;
  createdByUserId: string;
  reason: string | null;
  createdAt: string;
  blockedTeam: { id: string; name: string };
};

export type V1TeamContactBlockList = {
  items: V1TeamContactBlock[];
};

/**
 * createBlock 의 `block` 은 nullable 이다. 백엔드가 동시 차단 시도(P2002)를 잡고 재조회하는
 * 좁은 경합 창 사이에 같은 팀의 다른 운영진이 그 차단을 해제하면 재조회가 빈 값을 반환한다
 * (team-contacts.service.ts `createBlock` 참고, 의도된 동작). 그래서 `block` 필드를 non-null 로
 * 좁히지 말 것 — 소비자는 block.id 에 의존하지 말고, 아래 훅이 성공 시 무효화하는 차단 목록
 * 재조회를 진실의 근거로 삼는다.
 */
export type V1TeamContactBlockCreateResult = {
  block: { id: string } | null;
  alreadyBlocked: boolean;
};

export type V1ContactPolicy = 'open' | 'recruiting_only' | 'closed';

export function useV1TeamContactBlocks(teamId: string) {
  return useQuery({
    queryKey: v1Keys.teamContactBlocks(teamId),
    queryFn: () => v1Get<V1TeamContactBlockList>(`/teams/${teamId}/contact-blocks`),
    enabled: Boolean(teamId),
  });
}

/**
 * 차단 추가/해제, 수신정책 변경은 차단 목록만이 아니라 **팀 상세도** 함께 무효화한다 —
 * 컨택 CTA 노출 조건(차단 여부·정책)이 팀 상세 응답에 실려 있어서다. Phase 1 리뷰에서
 * 단건만 무효화하는 이 유형이 Critical 로 잡힌 전례가 있다.
 */
function invalidateTeamContactBlockCaches(queryClient: QueryClient, teamId: string) {
  queryClient.invalidateQueries({ queryKey: v1Keys.teamContactBlocks(teamId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
}

export function useV1CreateTeamContactBlock(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { blockedTeamId: string; reason?: string }) =>
      v1Post<V1TeamContactBlockCreateResult>(`/teams/${teamId}/contact-blocks`, body),
    onSuccess: () => invalidateTeamContactBlockCaches(queryClient, teamId),
  });
}

export function useV1RemoveTeamContactBlock(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (blockedTeamId: string) =>
      v1Delete<{ removed: boolean }>(`/teams/${teamId}/contact-blocks/${blockedTeamId}`),
    onSuccess: () => invalidateTeamContactBlockCaches(queryClient, teamId),
  });
}

export function useV1UpdateContactPolicy(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { contactPolicy: V1ContactPolicy }) =>
      v1Patch<{ id: string; contactPolicy: V1ContactPolicy }>(`/teams/${teamId}/contact-policy`, body),
    onSuccess: () => {
      // 정책 변경도 컨택 CTA 노출 조건을 바꾼다 — 팀 상세 무효화.
      queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId) });
    },
  });
}

// ── Team schedules (Task 12 backend / Task 13 frontend) ──────────────────────
// 프론트엔드에서 Idempotency-Key 를 보내는 첫 도메인 — 모든 스케줄 mutation은 얼어붙은
// REST 계약(글로벌 계약 문서)에 따라 매 호출마다 새 키가 필요하다. 자동 재시도(react-query
// mutation retry)를 켜지 않는 한 "한 번의 mutate() 호출 = 한 번의 사용자 의도 = 새 키"가
// 안전한 기본값이다.
function idempotencyInit(): RequestInit {
  return { headers: { 'Idempotency-Key': randomUuid() } };
}

// 읽기 화면만 다른 탭의 저장을 focus 재조회로 받는다. 편집폼의 초안·기준 버전은 자동 갱신하지 않는다.
export function useV1TeamSchedules(teamId: string, filters?: ListFilters, options?: QueryOptions & { refetchOnWindowFocus?: boolean | 'always' }) {
  const query = useQuery({
    queryKey: v1Keys.teamSchedules(teamId, filters),
    queryFn: () => v1Get<V1TeamSchedulesPage>(`/teams/${teamId}/schedules`, filters),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? false,
    enabled: Boolean(teamId) && (options?.enabled ?? true),
    // 빠른 필터 전환(종류/상태 칩)에서 화면이 매번 깜빡이지 않도록 이전 페이지 데이터를
    // 유지한 채 새 쿼리를 백그라운드에서 가져온다.
    placeholderData: keepPreviousData,
  });
  useV1WindowFocusRefetch(query, Boolean(teamId) && (options?.enabled ?? true), options?.refetchOnWindowFocus ?? false);
  return query;
}

export function useV1TeamSchedule(teamId: string, scheduleId: string, options?: QueryOptions & { refetchOnWindowFocus?: boolean | 'always' }) {
  const query = useQuery({
    queryKey: v1Keys.teamSchedule(teamId, scheduleId),
    queryFn: () => v1Get<V1TeamScheduleDetail>(`/teams/${teamId}/schedules/${scheduleId}`),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? false,
    enabled: Boolean(teamId) && Boolean(scheduleId) && (options?.enabled ?? true),
  });
  useV1WindowFocusRefetch(query, Boolean(teamId) && Boolean(scheduleId) && (options?.enabled ?? true), options?.refetchOnWindowFocus ?? false);
  return query;
}

export function useV1CreateTeamSchedule(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateScheduleDto) =>
      v1Post<V1TeamScheduleMutationResult>(`/teams/${teamId}/schedules`, body, idempotencyInit()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
    },
  });
}

export function useV1UpdateTeamSchedule(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateScheduleDto) =>
      v1Patch<V1TeamScheduleMutationResult>(`/teams/${teamId}/schedules/${scheduleId}`, body, idempotencyInit()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
    },
  });
}

export function useV1CancelTeamSchedule(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CancelScheduleDto) =>
      v1Post<V1CancelScheduleResult>(`/teams/${teamId}/schedules/${scheduleId}/cancel`, body, idempotencyInit()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
    },
  });
}

export function useV1CompleteTeamSchedule(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { expectedVersion: number }) =>
      v1Post<V1CompleteScheduleResult>(`/teams/${teamId}/schedules/${scheduleId}/complete`, body, idempotencyInit()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
    },
  });
}

export function useV1TriggerScheduleReminder(teamId: string, scheduleId: string) {
  return useMutation({
    mutationFn: (body: V1TriggerScheduleReminderDto) =>
      v1Post<V1TriggerScheduleReminderResult>(
        `/teams/${teamId}/schedules/${scheduleId}/reminders`,
        body,
        idempotencyInit(),
      ),
  });
}

export function useV1SetMyScheduleAttendance(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SetScheduleAttendanceDto) =>
      v1Put<V1SetScheduleAttendanceResult>(
        `/teams/${teamId}/schedules/${scheduleId}/attendance/me`,
        body,
        idempotencyInit(),
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
    },
  });
}

/**
 * 팀장·매니저가 팀원의 참석을 대신 표시한다.
 *
 * 출석은 원래 본인만 설정할 수 있는데, 리그 대진은 운영자가 일방 배정하는 의무 경기라
 * 선수 한 명이 앱을 안 열면 팀장이 라인업을 못 짠다(라인업 저장의 출석 게이트).
 * 정원 규칙은 본인 응답과 동일하다 — 정원이 찼으면 대리로 눌러도 대기자가 된다.
 *
 * invalidate 대상은 본인 응답(`useV1SetMyScheduleAttendance`)과 같게 맞춘다. 참석자 목록은
 * active 멤버 **전원**이라 팀장 자신의 줄도 거기 있고, 팀장이 자기 줄을 눌러 이 경로로
 * 응답할 수 있다 — 그때 "내 일정"을 갱신하지 않으면 내 화면만 옛 값을 보여준다.
 * 남의 출석을 바꾼 경우 그 사람의 "내 일정"은 그 사람 브라우저의 캐시라 여기서 손댈 수
 * 없다 — 서버가 진실이고 다음 조회에 반영된다.
 */
export function useV1SetScheduleAttendanceOnBehalf(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, ...body }: V1SetScheduleAttendanceDto & { userId: string }) =>
      v1Put<V1SetScheduleAttendanceResult>(
        `/teams/${teamId}/schedules/${scheduleId}/attendance/${userId}`,
        body,
        idempotencyInit(),
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
    },
  });
}

export function useV1CreateGuestRecruitment(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateGuestRecruitmentDto) =>
      v1Post<V1GuestRecruitmentMutationResult>(
        `/teams/${teamId}/schedules/${scheduleId}/guest-recruitment`,
        body,
        idempotencyInit(),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) }),
  });
}

export function useV1UpdateGuestRecruitment(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateGuestRecruitmentDto) =>
      v1Patch<V1GuestRecruitmentMutationResult>(
        `/teams/${teamId}/schedules/${scheduleId}/guest-recruitment`,
        body,
        idempotencyInit(),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) }),
  });
}

export function useV1ApplyGuestRecruitment(teamId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateGuestApplicationDto) =>
      v1Post<V1GuestApplicationResult>(
        `/teams/${teamId}/schedules/${scheduleId}/guest-recruitment/applications`,
        body,
        idempotencyInit(),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.teamSchedule(teamId, scheduleId) }),
  });
}

export function useV1MySchedule(filters?: ListFilters, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.mySchedule(filters),
    queryFn: () => v1Get<V1MySchedulePage>('/me/schedule', filters),
    enabled: options?.enabled,
  });
}

export function useV1TeamMatches(
  filters?: ListFilters,
  options?: QueryOptions & { seed?: CursorPage<V1TeamMatch>; refetchInterval?: number | false; refetchOnWindowFocus?: boolean | 'always' },
) {
  const seed = options?.seed;
  return useQuery({
    queryKey: v1Keys.teamMatches(filters),
    queryFn: () => v1Get<CursorPage<V1TeamMatch>>('/team-matches', filters),
    // 홈 추천처럼 한 장만 보여 주는 곳은 끈다 — 모든 방문자가 15초마다 목록을 다시 받을 이유가 없다.
    refetchInterval: options?.refetchInterval ?? 15000,
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? false,
    enabled: options?.enabled,
    // useV1Matches와 동일한 이유 — cursor로 쿼리키가 바뀌는 "더 보기" 중 목록이 비지 않게 하고,
    // 첫 진입에만 서버 seed 를 쓴다.
    placeholderData: (previous) => previous ?? seed,
  });
}

export function useV1TeamMatch(
  teamMatchId: string,
  options?: { seed?: V1TeamMatch | null; refetchInterval?: number | false; refetchOnWindowFocus?: boolean | 'always' },
) {
  const queryClient = useQueryClient();
  const seed = options?.seed;
  return useQuery({
    queryKey: v1Keys.teamMatch(teamMatchId),
    queryFn: () => v1Get<V1TeamMatch>(`/team-matches/${teamMatchId}`),
    enabled: Boolean(teamMatchId),
    refetchInterval: options?.refetchInterval ?? false,
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? false,
    // useV1Match 와 같은 이유·같은 안전장치(뷰어 상태·신청 목록 제거) — 자세한 근거는 그쪽 주석.
    placeholderData: () => {
      const source =
        seed ??
        findInListCache<V1TeamMatch>(
          queryClient,
          v1Keys.teamMatchesAll(),
          (item) => (item.teamMatchId ?? item.id) === teamMatchId,
        );
      if (!source) return undefined;
      return { ...source, viewerState: undefined, viewer: undefined, applicantTeams: undefined };
    },
  });
}

export function useV1TeamMatchEdit(teamMatchId: string) {
  return useQuery({
    queryKey: [...v1Keys.teamMatch(teamMatchId), 'edit'] as const,
    queryFn: () => v1Get<V1TeamMatchEdit>(`/team-matches/${teamMatchId}/edit`),
    enabled: Boolean(teamMatchId),
  });
}

export function useV1TeamMatchRuleOptions(hostTeamId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.team(hostTeamId), 'team-match-rule-options'] as const,
    queryFn: () => v1Get<V1TeamMatchRuleOptions>(`/teams/${hostTeamId}/team-match-rule-options`),
    enabled: Boolean(hostTeamId) && (options?.enabled ?? true),
    // 새 생성 여정에서는 현재 팀 권한과 활성 기본 설정을 다시 확인해야 한다.
    staleTime: 0,
  });
}

export function useV1TeamMatchEligibility(teamMatchId: string, filters?: ListFilters, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.teamMatch(teamMatchId), 'application-eligibility', filters ?? {}] as const,
    queryFn: () => v1Get<V1TeamMatchEligibility>(`/team-matches/${teamMatchId}/application-eligibility`, filters),
    enabled: Boolean(teamMatchId) && (options?.enabled ?? true),
    retry: false,
  });
}


export function useV1CreateTeamMatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1TeamMatchMutationPayload) => v1Post<V1TeamMatchMutationResult>('/team-matches', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: v1Keys.teamMatchesAll() }),
  });
}

export function useV1UpdateTeamMatch(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1TeamMatchUpdatePayload) => v1Patch<V1TeamMatchMutationResult>(`/team-matches/${teamMatchId}`, body),
    onSuccess: (result, body) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatchesAll() });
      // 규칙 repin은 별도 Game/운영 콘솔 캐시에도 영향을 준다. 응답의 실제 경기만 갱신한다.
      if (body.periods !== undefined && result.gameId) {
        queryClient.invalidateQueries({ queryKey: v1Keys.game(result.gameId) });
      }
    },
  });
}

export function useV1CancelTeamMatch(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<{ teamMatchId: string; status: string; detailRoute: string }>(`/team-matches/${teamMatchId}/cancel`, body ?? {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
    },
  });
}

/** 지원 이력이 없는 팀매치 삭제. 화면 이동(onDeleted) 뒤에 상세 캐시를 지운다 — 먼저 지우면 아직 열린 상세가 404 를 다시 조회한다. */
export function useV1DeleteTeamMatch(teamMatchId: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Delete<{ deleted: boolean }>(`/team-matches/${teamMatchId}`),
    onSuccess: async () => {
      onDeleted();
      await queryClient.invalidateQueries({
        queryKey: v1Keys.all,
        predicate: (query) => !(query.queryKey[1] === 'team-matches' && query.queryKey[2] === teamMatchId),
      });
      queryClient.removeQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
    },
  });
}

export function useV1CloseTeamMatch(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<{ teamMatchId: string; status: string; expiredApplications: number; detailRoute: string }>(`/team-matches/${teamMatchId}/close`, body ?? {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'applications'] });
    },
  });
}

export function useV1ReopenTeamMatch(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<{ teamMatchId: string; status: string; detailRoute: string }>(`/team-matches/${teamMatchId}/reopen`, body ?? {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'applications'] });
    },
  });
}

export function useV1ApplyTeamMatch(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { applicantTeamId: string; message?: string | null }) =>
      v1Post<V1TeamMatchApplicationResult>(`/team-matches/${teamMatchId}/applications`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'application-eligibility'] });
    },
  });
}

export function useV1TeamMatchApplications(teamMatchId: string, filters?: ListFilters, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.teamMatch(teamMatchId), 'applications', filters ?? {}] as const,
    queryFn: () => v1Get<V1TeamMatchApplicationsPage>(`/team-matches/${teamMatchId}/applications`, filters),
    enabled: Boolean(teamMatchId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1WithdrawTeamMatchApplication(teamMatchId: string, applicationId?: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<V1TeamMatchApplicationResult>(`/team-match-applications/${applicationId}/withdraw`, body ?? {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'application-eligibility'] });
    },
  });
}

export function useV1ApproveTeamMatchApplication(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, note }: { applicationId: string; note?: string | null }) =>
      v1Post<V1TeamMatchApplicationResult>(`/team-match-applications/${applicationId}/approve`, { note: note ?? null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'applications'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
    },
  });
}

export function useV1RejectTeamMatchApplication(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, reason }: { applicationId: string; reason?: string | null }) =>
      v1Post<V1TeamMatchApplicationResult>(`/team-match-applications/${applicationId}/reject`, { reason: reason ?? null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'applications'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
    },
  });
}

// ─── Task 17: Game/result-revision + team-match lineup (result entry/approval) ───

// 새 Idempotency-Key(v4 UUID)를 만들고, games.md의 고정 계약대로 헤더와 바디의
// clientCommandId를 항상 같은 값으로 묶는다 — 둘 중 하나만 다르면 서버가
// 422 COMMAND_IDEMPOTENCY_KEY_MISMATCH로 거부한다.
function withGameCommandId<T extends object>(body: T) {
  const clientCommandId = randomUuid();
  return { clientCommandId, body: { ...body, clientCommandId }, headers: { 'idempotency-key': clientCommandId } };
}

export function useV1Game(gameId: string | null | undefined, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.game(gameId ?? ''),
    queryFn: () => v1Get<V1Game>(`/games/${gameId}`),
    enabled: Boolean(gameId) && (options?.enabled ?? true),
  });
}

export function useV1GameResultRevisions(gameId: string | null | undefined, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.gameResultRevisions(gameId ?? ''),
    queryFn: () => v1Get<V1GameResultRevision[]>(`/games/${gameId}/result-revisions`),
    enabled: Boolean(gameId) && (options?.enabled ?? true),
  });
}

// ── 팀 매치 라인업 (Task 15) ──
// GET은 호출자 소속 팀(내 팀) 쪽 사이드만 돌려준다 — 403/404는 재시도해도 같은 답이므로
// retry: false (V1CheckEmail 등 다른 read 계열과 동일 컨벤션). 호출자 본인 팀(호스트 또는
// 승인된 상대팀) 라인업만 반환된다 — Task 14 계약상 own-side 전용 라우트다.
export function useV1TeamMatchLineup(teamMatchId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.teamMatch(teamMatchId), 'lineup'] as const,
    queryFn: () => v1Get<V1TeamMatchLineup>(`/team-matches/${teamMatchId}/lineup`),
    enabled: Boolean(teamMatchId) && (options?.enabled ?? true),
    retry: false,
  });
}

/** 상대 참석명단(공개 뒤 번호·이름만). 공개 전 403·미제출 404 는 재시도해도 같은 답이다. */
export function useV1TeamMatchOpponentLineup(teamMatchId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...v1Keys.teamMatch(teamMatchId), 'lineup', 'opponent'] as const,
    queryFn: () => v1Get<V1TeamMatchOpponentLineup>(`/team-matches/${teamMatchId}/lineup/opponent`),
    enabled: Boolean(teamMatchId) && (options?.enabled ?? true),
    retry: false,
  });
}

/** 첫 기록 뒤 늦게 온 선수 추가 — 성공하면 참석명단과 공동 기록(변경 이력)을 다시 읽는다. */
export function useV1AddLateTeamMatchLineupParticipant(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { idempotencyKey: string; payload: V1TeamMatchLateAdditionPayload }) =>
      v1Post<V1TeamMatchLateAdditionResult>(`/team-matches/${teamMatchId}/lineup/late-additions`, vars.payload, {
        headers: { 'Idempotency-Key': vars.idempotencyKey },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'lineup'] });
      void queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'shared-record'] });
    },
  });
}

export function useV1CreateGameResultRevision(gameId: string, teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: V1CreateGameResultRevisionPayload) => {
      const { body, headers } = withGameCommandId(input);
      return v1Post<V1GameRevisionMutationResult>(`/games/${gameId}/result-revisions`, body, { headers });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.gameResultRevisions(gameId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.game(gameId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
    },
  });
}

export function useV1SaveTeamMatchLineup(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { idempotencyKey: string; payload: V1TeamMatchLineupSavePayload }) =>
      v1Put<V1TeamMatchLineupSaveResult>(`/team-matches/${teamMatchId}/lineup`, vars.payload, {
        headers: { 'Idempotency-Key': vars.idempotencyKey },
      }),
    onSuccess: (lineup) => {
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'lineup'] });
      if (lineup?.gameId) queryClient.invalidateQueries({ queryKey: v1Keys.gameLineups(lineup.gameId) });
    },
  });
}


/**
 * "이 기록은 제 것입니다" 화면용 미연결 참가자 목록 (Task 154 P0-5).
 * `version` 은 신청 시 `expectedVersion` 으로 그대로 되돌려 보낸다 -- 공개 경기 응답엔
 * 그 값이 없어 클라이언트가 알 길이 없었다.
 */
export type V1ClaimableParticipants = {
  gameId: string;
  version: number;
  /** 명단(사이드별 제출본, 없으면 최신 초안) 인원 — 후보가 0명일 때 "명단 없음"과 "모두 연결됨"을 가른다. */
  rosterCount: number;
  /** 한 팀이라도 명단을 제출했는가. 초안만 있으면 false — 인원·후보에는 들어도 사용자 눈엔 "제출 전"이다. */
  rosterSubmitted: boolean;
  participants: {
    participantId: string;
    sideId: string;
    sideKey: 'HOME' | 'AWAY';
    sideLabel: string;
    displayName: string;
    jerseyNumber: number | null;
  }[];
};

export function useV1ClaimableParticipants(
  tournamentId: string,
  fixtureId: string,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ['v1', 'claimable-participants', tournamentId, fixtureId] as const,
    queryFn: () =>
      v1Get<V1ClaimableParticipants>(
        `/tournaments/${tournamentId}/fixtures/${fixtureId}/claimable-participants`,
      ),
    enabled: Boolean(tournamentId) && Boolean(fixtureId) && (options?.enabled ?? true),
    // 비참가자는 403 이 정상 응답이다 -- 재시도해도 달라지지 않는다.
    retry: false,
  });
}

/**
 * 신청 본문은 대회·리그가 완전히 같다 — 신청 API 가 game 경로(`/games/:gameId/...`)라
 * 소스(TOURNAMENT_FIXTURE/TEAM_MATCH)를 가리지 않는다. gameId 는 목록 응답이 이미
 * 주므로 호출부가 넘긴다 -- 여기서 또 조회하면 목록과 다른 시점의 값을 쓰게 될 수 있다.
 */
function postIdentityLinkRequest(body: {
  gameId: string;
  participantId: string;
  expectedVersion: number;
}) {
  // 서버가 헤더 Idempotency-Key 와 body.clientCommandId 의 **일치**를 요구한다
  // (다르면 422 COMMAND_IDEMPOTENCY_KEY_MISMATCH). 한 번의 신청에 하나의 id 를
  // 만들어 양쪽에 같은 값을 쓴다.
  const clientCommandId = `claim-${body.participantId}-${Date.now()}`;
  return v1Post(
    `/games/${body.gameId}/participants/${body.participantId}/identity-link-requests`,
    { expectedVersion: body.expectedVersion, clientCommandId },
    { headers: { 'idempotency-key': clientCommandId } },
  );
}

export function useV1RequestIdentityLink(tournamentId: string, fixtureId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postIdentityLinkRequest,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['v1', 'claimable-participants', tournamentId, fixtureId],
      });
    },
  });
}

/** 리그 판 목록 (2026-08-25 대회 패리티 후속) — 응답 계약은 대회와 동일하다. */
export function useV1LeagueClaimableParticipants(
  leagueId: string,
  teamMatchId: string,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ['v1', 'league-claimable-participants', leagueId, teamMatchId] as const,
    queryFn: () =>
      v1Get<V1ClaimableParticipants>(
        `/league-matches/${leagueId}/fixtures/${teamMatchId}/claimable-participants`,
      ),
    enabled: Boolean(leagueId) && Boolean(teamMatchId) && (options?.enabled ?? true),
    // 비참가자는 403 이 정상 응답이다 -- 재시도해도 달라지지 않는다.
    retry: false,
  });
}

/**
 * 승인함 목록 (attest UI C안) — 이 경기에서 내가 승인할 수 있는 대기 중 신원 연결 요청.
 * game 경로라 대회·리그(팀매치) 어느 소스든 같은 훅을 쓴다.
 */
export type V1PendingIdentityLinkRequests = {
  gameId: string;
  version: number;
  requests: {
    requestId: string;
    participantId: string;
    participantDisplayName: string;
    jerseyNumber: number | null;
    sideId: string | null;
    requesterNickname: string | null;
    requestedAt: string;
    expiresAt: string;
  }[];
};

export function useV1PendingIdentityLinkRequests(
  gameId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ['v1', 'pending-identity-link-requests', gameId ?? ''] as const,
    queryFn: () =>
      v1Get<V1PendingIdentityLinkRequests>(`/games/${gameId}/identity-link-requests/pending`),
    enabled: Boolean(gameId) && (options?.enabled ?? true),
    // 비참가자는 403 이 정상 응답이다 -- 재시도해도 달라지지 않는다.
    retry: false,
  });
}

/** 승인·거절 — attest 커맨드. expectedVersion 은 승인함 목록과 같은 시점의 값을 쓴다. */
export function useV1AttestIdentityLink(gameId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      participantId: string;
      requestId: string;
      decision: 'approve' | 'reject';
      expectedVersion: number;
    }) => {
      // gameId 는 승인함 목록 응답에서 오지만 훅 시그니처상 비어 있을 수 있다 —
      // 비어 있는 채로 URL 을 만들면 `/games/undefined/...` 로 조용히 나간다.
      // 여기서 즉시 실패시켜 잘못된 요청 자체를 만들지 않는다 (Copilot 리뷰).
      if (!gameId) {
        return Promise.reject(new Error('경기 정보를 찾지 못해 요청을 보낼 수 없어요.'));
      }
      // 서버가 헤더 Idempotency-Key 와 body.clientCommandId 의 일치를 요구한다
      // (requestIdentityLink 와 같은 계약).
      const clientCommandId = `attest-${body.requestId}-${Date.now()}`;
      return v1Post(
        `/games/${gameId}/participants/${body.participantId}/identity-link-requests/${body.requestId}/attest`,
        { expectedVersion: body.expectedVersion, clientCommandId, decision: body.decision },
        { headers: { 'idempotency-key': clientCommandId } },
      );
    },
    // onSuccess 가 아니라 onSettled 다 — stale expectedVersion 으로 409 가 나는 경우가
    // 정확히 "목록이 낡았다"는 뜻이라 그때야말로 다시 불러와야 한다 (Copilot 리뷰).
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: ['v1', 'pending-identity-link-requests', gameId ?? ''],
      });
    },
  });
}

/** 리그 판 신청 — 본문은 대회와 같고, 무효화하는 목록 쿼리 키만 리그 것으로 바뀐다. */
export function useV1LeagueRequestIdentityLink(leagueId: string, teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postIdentityLinkRequest,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['v1', 'league-claimable-participants', leagueId, teamMatchId],
      });
    },
  });
}

/** 팀매치 상세의 "내 기록 연결" 목록 — 대회·리그와 같은 게임 경로를 쓰되
 * 참가팀 멤버십은 팀매치 API가 판정한다. */
export function useV1TeamMatchClaimableParticipants(
  teamMatchId: string,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ['v1', 'team-match-claimable-participants', teamMatchId] as const,
    queryFn: () =>
      v1Get<V1ClaimableParticipants>(`/team-matches/${teamMatchId}/claimable-participants`),
    enabled: Boolean(teamMatchId) && (options?.enabled ?? true),
    retry: false,
  });
}

/** 팀매치 기록 연결 신청 — 성공하면 같은 상세의 후보 목록을 다시 읽는다. */
export function useV1TeamMatchRequestIdentityLink(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postIdentityLinkRequest,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['v1', 'team-match-claimable-participants', teamMatchId],
      });
    },
  });
}

/** 라인업 편집기가 쓰는 참가 등록 명단 — 대회 경기 라인업 선수의 유일한 출처. */
/** 불러오기 시트가 쓰는 한 명분 엔트리 — 히스토리와 프리셋이 같은 모양을 쓴다. */
export type V1LineupSourceEntry = {
  userId: string | null;
  displayName: string;
  jerseyNumber: number | null;
  position: string | null;
  positionX: number | null;
  positionY: number | null;
  started: boolean;
  goalkeeper: boolean;
};

/** 우리 팀이 과거에 낸 라인업 한 건(대회·팀 매치 교차). */
export type V1TeamLineupHistoryItem = {
  lineupId: string;
  gameId: string;
  source: 'TOURNAMENT_FIXTURE' | 'TEAM_MATCH';
  sourceLabel: string;
  opponentName: string | null;
  playedAt: string | null;
  sportName: string | null;
  formation: string | null;
  starterCount: number;
  benchCount: number;
  participants: V1LineupSourceEntry[];
};

export function useV1TeamLineupHistory(teamId: string | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.teamLineupHistory(teamId ?? ''),
    queryFn: () => v1Get<{ items: V1TeamLineupHistoryItem[] }>(`/teams/${teamId}/lineup-history`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
    retry: false,
  });
}

export type V1TeamLineupPreset = {
  presetId: string;
  name: string;
  formation: string | null;
  sportName: string | null;
  updatedAt: string;
  starterCount: number;
  benchCount: number;
  entries: V1LineupSourceEntry[];
};

export type V1SaveLineupPresetPayload = {
  name: string;
  formation?: string;
  sportName?: string;
  entries: Array<{
    userId?: string;
    displayName: string;
    jerseyNumber?: number;
    position?: string;
    positionX?: number;
    positionY?: number;
    started: boolean;
    goalkeeper?: boolean;
  }>;
};

export function useV1TeamLineupPresets(teamId: string | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.teamLineupPresets(teamId ?? ''),
    queryFn: () => v1Get<{ items: V1TeamLineupPreset[] }>(`/teams/${teamId}/lineup-presets`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1CreateLineupPreset(teamId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SaveLineupPresetPayload) =>
      v1Post<V1TeamLineupPreset>(`/teams/${teamId}/lineup-presets`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.teamLineupPresets(teamId ?? '') });
    },
  });
}

export function useV1UpdateLineupPreset(teamId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ presetId, body }: { presetId: string; body: Partial<V1SaveLineupPresetPayload> }) =>
      v1Patch<V1TeamLineupPreset>(`/teams/${teamId}/lineup-presets/${presetId}`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.teamLineupPresets(teamId ?? '') });
    },
  });
}

export function useV1DeleteLineupPreset(teamId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (presetId: string) =>
      v1Delete<{ deleted: boolean }>(`/teams/${teamId}/lineup-presets/${presetId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.teamLineupPresets(teamId ?? '') });
    },
  });
}

/** 참석명단을 아직 내지 않은 다가오는 친선 경기 — 홈 "할 일" 카드. 대회·리그는 오지 않는다(Task 179 R1). */
export type V1LineupTodo = {
  source: 'TEAM_MATCH';
  teamId: string;
  teamName: string;
  gameId: string;
  title: string;
  opponentName: string | null;
  scheduledAt: string | null;
  state: 'MISSING' | 'DRAFT';
  deepLink: string;
};

export function useV1LineupTodos(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.lineupTodos(),
    queryFn: () => v1Get<{ items: V1LineupTodo[] }>('/me/lineup-todos'),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

/**
 * 그 팀의 다가오는 경기 — 전술보드로 들어가는 입구.
 *
 * 라인업 할 일(`useV1LineupTodos`)과 **같은 수집 경로**지만 완료된 라인업도 온다.
 * 할 일 규칙을 그대로 쓰면 라인업을 제출하는 순간 그 경기의 전술보드에 다시 못 들어간다.
 * 알려진 한계: 서버가 지금 시각 기준 앞으로의 경기만 모은다 — 끝난 경기는 오지 않는다.
 * 시각이 아직 정해지지 않은 대회 경기는 `scheduledAt` 이 null 이고 시각 있는 경기 뒤에 대회 진행 순서로 온다.
 */
export type V1TeamUpcomingGame = {
  gameId: string;
  source: 'TOURNAMENT_FIXTURE' | 'TEAM_MATCH';
  competitionKind: 'TOURNAMENT' | 'LEAGUE' | 'FRIENDLY';
  teamMatchId: string | null;
  /** 이 팀의 경기 사이드. 경기 명단 화면은 이 값 없이 팀·경기로 찾는다(`useV1TeamGameRoster`). */
  sideId: string | null;
  title: string;
  opponentName: string | null;
  scheduledAt: string | null;
  tournamentId: string | null;
  tournamentTitle: string | null;
  lineupState: 'MISSING' | 'DRAFT' | 'DONE';
  /** 대회·리그 경기의 계산된 명단 요약. 친선과 확정 명단이 없는 팀은 null. */
  rosterSummary: V1GameRosterSummary | null;
  /** 보는 사람이 이 경기에 출전하는지(서버 판정). "내 출전" 칩만 이 값을 읽는다. */
  viewerParticipating: boolean;
};

export type V1GameRosterSummary = {
  participating: number;
  excluded: number;
  unavailable: number;
  suspended: number;
};

export function useV1TeamUpcomingGames(teamId: string | null, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.teamUpcomingGames(teamId ?? ''),
    // id 가 비면 `/teams//upcoming-games` 로 나간다 — enabled 가 `!== null` 이면 빈 문자열이
    // 그 가드를 통과하므로 이 파일의 다른 훅들과 같이 Boolean 으로 막는다. queryFn 에도
    // 한 겹 더 둔다: enabled 는 호출자가 옵션으로 덮을 수 있어서 여기 하나로는 부족하다.
    queryFn: () => {
      if (!teamId) throw new Error('teamId 없이 팀 경기 목록을 조회할 수 없어요.');
      return v1Get<{ items: V1TeamUpcomingGame[] }>(`/teams/${teamId}/upcoming-games`);
    },
    enabled: (options?.enabled ?? true) && Boolean(teamId),
    retry: false,
  });
}

/** 팀 상세 "참가 중인 대회·리그"(Task 180 R-1 B). 활성 팀원만 받는다(비회원 403) — 호출부가 enabled 로 막는다. */
export function useV1TeamCompetitionEntries(teamId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.teamCompetitionEntries(teamId),
    queryFn: () => v1Get<V1TeamCompetitionEntries>(`/teams/${teamId}/competition-entries`),
    enabled: (options?.enabled ?? true) && Boolean(teamId),
    retry: false,
  });
}

/** 전술보드 한 판. 아직 저장한 적 없으면 `version: 0` 인 빈 판이 온다(404 가 아니다). */
export type V1TacticsBoardEntry = {
  userId: string | null;
  displayName: string;
  jerseyNumber: number | null;
  position: string | null;
  positionX: number | null;
  positionY: number | null;
  started: boolean;
  goalkeeper: boolean;
};

export type V1TacticsBoard = {
  gameSideId: string;
  sideKey: 'HOME' | 'AWAY';
  teamNameSnapshot: string;
  formation: string | null;
  version: number;
  updatedAt: string | null;
  updatedByUserId: string | null;
  starterCount: number;
  benchCount: number;
  /** Task 180 H7 — 코트 모양·대형 목록의 근거. optional 은 API/Web 순차 배포 창의 구버전 응답용. */
  sportCode?: string | null;
  /** GK 포함 한 팀 경기 인원. 친선은 경기방식("5:5"), 대회·리그는 출전 인원. */
  playersPerSide?: number;
  lineupConfig?: import('@/types/api').V1LineupConfig;
  entries: V1TacticsBoardEntry[];
};

export function useV1TacticsBoard(teamId: string | null, gameId: string | null) {
  return useQuery({
    queryKey: v1Keys.tacticsBoard(teamId ?? '', gameId ?? ''),
    queryFn: () => {
      // 위 훅과 같은 이유 — 빈 문자열이 `!== null` 을 통과해 `/teams//games//…` 로 나간다.
      if (!teamId || !gameId) throw new Error('팀·경기 id 없이 전술보드를 조회할 수 없어요.');
      return v1Get<V1TacticsBoard>(`/teams/${teamId}/games/${gameId}/tactics-board`);
    },
    enabled: Boolean(teamId) && Boolean(gameId),
    retry: false,
  });
}

export type V1SaveTacticsBoardInput = {
  formation: string | null;
  /** 화면이 마지막으로 읽은 버전. 안 보내도 서버가 조건부 갱신으로 덮어쓰기를 막는다. */
  expectedVersion?: number;
  entries: Array<Omit<V1TacticsBoardEntry, 'position'> & { position?: string | null }>;
};

export function useV1SaveTacticsBoard(teamId: string | null, gameId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    // mutation 에는 enabled 가드가 없다 — id 가 비어 있으면 `/teams/null/games/null/…` 로
    // 나가 404 를 "경기를 못 찾았다"로 오해하게 만든다. 호출 자체를 막는다.
    mutationFn: (input: V1SaveTacticsBoardInput) => {
      if (!teamId || !gameId) throw new Error('팀·경기 id 없이 전술을 저장할 수 없어요.');
      return v1Put<V1TacticsBoard>(`/teams/${teamId}/games/${gameId}/tactics-board`, input);
    },
    onSuccess: (board) => {
      // 저장 응답이 곧 최신 판이다 — 다시 받아오지 않고 캐시에 그대로 심는다.
      queryClient.setQueryData(v1Keys.tacticsBoard(teamId ?? '', gameId ?? ''), board);
    },
  });
}

export function useV1ChangeMembershipJersey(teamId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ membershipId, jerseyNumber }: { membershipId: string; jerseyNumber: number | null }) =>
      v1Patch<{ membershipId: string; teamId: string; jerseyNumber: number | null }>(
        `/team-memberships/${membershipId}/jersey`,
        { jerseyNumber },
      ),
    onSuccess: () => {
      // useV1TeamMembers는 filters까지 키에 포함하므로 정확히 같은 배열을 만들 수 없다 —
      // 팀 하위 전체를 무효화해 어떤 필터 조합으로 캐시된 목록이든 새 등번호를 받게 한다.
      void queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId ?? '') });
    },
  });
}

/** 대회 일정 화면이 "내 팀 경기"를 짚어주기 위한 인증 전용 조회. */
export type V1MyTournamentFixture = {
  fixtureId: string;
  gameId: string | null;
  sideId: string | null;
  round: string;
  legNumber: number;
  groupName: string | null;
  scheduledAt: string | null;
  status: string;
  isHome: boolean;
  opponentTeamName: string | null;
};

export type V1MyTournamentFixtures = {
  teams: Array<{
    registrationId: string;
    teamId: string;
    teamName: string;
    fixtures: V1MyTournamentFixture[];
  }>;
};

export function useV1MyTournamentFixtures(tournamentId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.myTournamentFixtures(tournamentId),
    queryFn: () => v1Get<V1MyTournamentFixtures>(`/tournaments/${tournamentId}/my-fixtures`),
    enabled: Boolean(tournamentId) && (options?.enabled ?? true),
    // 비로그인 방문자에게는 401이 정상이다 — 재시도하지 않고 조용히 없는 것으로 둔다.
    retry: false,
  });
}

export function useV1GameLineups(gameId: string | null, options?: { enabled?: boolean }) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.gameLineups(gameId ?? ''),
    queryFn: () => v1Get<GameLineup[]>(`/games/${gameId}/lineups`),
    enabled: Boolean(gameId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1SubmitGameResultRevision(gameId: string, teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ revisionId, ...input }: V1SubmitGameResultRevisionPayload & { revisionId: string }) => {
      const { body, headers } = withGameCommandId(input);
      return v1Post<V1GameRevisionMutationResult>(
        `/games/${gameId}/result-revisions/${revisionId}/submit`,
        body,
        { headers },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.gameResultRevisions(gameId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.game(gameId) });
      // 제출은 같은 트랜잭션에서 TeamMatch를 completed로 전이시키므로 상세도 함께 갱신한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatches() });
    },
  });
}

export function useV1SubmitTeamMatchLineup(teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { idempotencyKey: string; expectedVersion: number }) =>
      v1Post<V1TeamMatchLineupSubmitResult>(
        `/team-matches/${teamMatchId}/lineup/submit`,
        { expectedVersion: vars.expectedVersion },
        { headers: { 'Idempotency-Key': vars.idempotencyKey } },
      ),
    onSuccess: (lineup) => {
      queryClient.invalidateQueries({ queryKey: [...v1Keys.teamMatch(teamMatchId), 'lineup'] });
      if (lineup?.gameId) queryClient.invalidateQueries({ queryKey: v1Keys.gameLineups(lineup.gameId) });
    },
  });
}

export function useV1DecideGameResultRevision(gameId: string, teamMatchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ revisionId, ...input }: V1DecideGameResultRevisionPayload & { revisionId: string }) => {
      const { body, headers } = withGameCommandId(input);
      return v1Post<V1GameRevisionMutationResult>(
        `/games/${gameId}/result-revisions/${revisionId}/decision`,
        body,
        { headers },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.gameResultRevisions(gameId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.game(gameId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(teamMatchId) });
    },
  });
}

// 상대팀 라인업을 재작성(초안화)하라고 요청한다 — 대상은 항상 "내가 아닌 쪽" 사이드이며,
// 그 사이드를 조회하는 API가 없어 내용은 볼 수 없고 사유만 남길 수 있는 blind 액션이다
// (lineup-client.tsx의 안내 문구 참고). 성공해도 내 사이드 쿼리는 바뀌지 않으므로 invalidate하지 않는다.
export function useV1RequestTeamMatchLineupChange(teamMatchId: string) {
  return useMutation({
    mutationFn: (vars: { idempotencyKey: string; expectedVersion: number; reason: string }) =>
      v1Post<V1TeamMatchLineupChangeRequestResult>(
        `/team-matches/${teamMatchId}/lineup/change-request`,
        { expectedVersion: vars.expectedVersion, reason: vars.reason },
        { headers: { 'Idempotency-Key': vars.idempotencyKey } },
      ),
  });
}

export function useV1Reviews(filters?: ListFilters, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.reviews(filters),
    queryFn: () => v1Get<V1ReviewListResponse>('/reviews', filters),
    enabled: options?.enabled,
  });
}

export function useV1ReceivedReviews(filters?: ListFilters, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.reviewsReceived(filters),
    queryFn: () => v1Get<V1ReviewReceivedResponse>('/reviews/received', filters),
    enabled: options?.enabled,
  });
}

export function useV1ReceivedReviewSummary(targetType: 'user' | 'team', period?: string, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.reviewsReceivedSummary(targetType, period),
    queryFn: () => v1Get<V1ReviewReceivedSummaryResponse>('/reviews/received/summary', { targetType, period }),
    enabled: options?.enabled,
  });
}

/**
 * 팀 상세가 쓰는 **공개** 팀 후기 요약 — 남의 팀에서도 그 팀이 받은 평가를 읽는다.
 * `useV1ReceivedReviewSummary` 는 "로그인한 나"가 받은 것이라 남의 팀 상세에 쓰면 내
 * 후기를 그 팀 평가인 양 보여준다(그래서 이 훅이 따로 있다).
 */
export function useV1PublicTeamReviewSummary(teamId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.publicTeamReviews(teamId),
    queryFn: () => v1Get<V1ReviewReceivedSummaryResponse>(`/teams/${teamId}/reviews`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
  });
}

export function useV1ReviewSource(sourceType: V1ReviewSourceType, sourceId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.reviewSource(sourceType, sourceId),
    queryFn: () => v1Get<V1ReviewSourceResponse>(`/reviews/sources/${sourceType}/${sourceId}`),
    enabled: Boolean(sourceType && sourceId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1SubmitReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1ReviewSubmitPayload) => v1Post<V1ReviewSubmitResponse>('/reviews', body),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.reviews() });
      queryClient.invalidateQueries({ queryKey: v1Keys.reviewsReceived() });
      queryClient.invalidateQueries({ queryKey: v1Keys.reviewSource(variables.sourceType, variables.sourceId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.profile() });
      queryClient.invalidateQueries({ queryKey: v1Keys.teams() });
      if (variables.targetTeamId) queryClient.invalidateQueries({ queryKey: v1Keys.team(variables.targetTeamId) });
      // 멱등 재제출(alreadySubmitted)은 실제 신규 제출이 아니므로 이벤트에서 제외
      if (!data.alreadySubmitted) {
        trackEvent('review_submit', { targetType: variables.targetType });
      }
    },
  });
}

export type V1ChatRoomsFilters = { roomType?: V1ChatRoom['roomType']; status?: 'active' | 'archived'; limit?: number };

/**
 * 방 목록. `filters` 가 있으면 서버 필터(`roomType`)·페이지 크기를 그대로 넘긴다 — 목록 화면의
 * 카테고리 칩은 클라이언트 필터가 아니라 이 서버 필터를 써야 첫 페이지 바깥의 방을 놓치지 않는다.
 * 키는 `chatRooms()` 접두사를 공유하므로 기존 무효화가 필터 버전까지 함께 갱신한다.
 * 채팅 화면은 다른 탭의 개인 고정 변경을 받기 위해 focus 재조회를 명시한다. 홈 등 다른 소비처의 기본 정책은 유지한다.
 */
export function useV1ChatRooms(
  options?: QueryOptions & { refetchOnWindowFocus?: boolean | 'always'; staleTime?: number },
  filters?: V1ChatRoomsFilters,
) {
  const query = useQuery({
    queryKey: filters ? ([...v1Keys.chatRooms(), 'list', filters] as const) : v1Keys.chatRooms(),
    queryFn: () => v1Get<CursorPage<V1ChatRoom>>('/chat/rooms', filters),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? false,
    ...(options?.staleTime === undefined ? {} : { staleTime: options.staleTime }),
    enabled: options?.enabled ?? true,
  });
  useV1WindowFocusRefetch(query, options?.enabled ?? true, options?.refetchOnWindowFocus ?? false);
  return query;
}

export function useV1ChatMessages(roomId: string, filters?: ListFilters) {
  return useQuery({
    queryKey: [...v1Keys.chatMessages(roomId), filters ?? {}] as const,
    queryFn: () => v1Get<CursorPage<V1ChatMessage>>(`/chat/rooms/${roomId}/messages`, filters),
    enabled: Boolean(roomId),
  });
}

export function useV1ChatRoom(roomId: string) {
  const query = useQuery({
    queryKey: v1Keys.chatRoom(roomId),
    queryFn: () => v1Get<V1ChatRoomDetail>(`/chat/rooms/${roomId}`),
    refetchOnWindowFocus: 'always',
    enabled: Boolean(roomId),
  });
  useV1WindowFocusRefetch(query, Boolean(roomId), 'always');
  return query;
}

export function useV1ResolveChatRoom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ automatic, ...body }: { targetType: 'match' | 'team' | 'team_match' | 'team_contact'; targetId: string; automatic?: boolean }) =>
      v1Post<V1ChatRoomResolveResult>('/chat/rooms/resolve', body, { automatic }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms() });
      // 신규 채팅방이 실제로 시작될 때만 기록 (기존 방을 다시 여는 경우는 "시작"이 아님)
      if (data.created) {
        trackEvent('chat_room_start', { type: data.roomType });
      }
    },
  });
}

export function useV1SendChatMessage(roomId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // 텍스트 또는 사진(내가 올린 업로드 경로) 중 하나 — 서버가 둘 다·둘 다 없음을 400 으로 막는다.
    mutationFn: (body: { content: string } | { imageUrl: string } | { share: { kind: V1ChatShareKind; targetId: string } } | { fileId: string }) =>
      v1Post<V1ChatMessageSendResult>(`/chat/rooms/${roomId}/messages`, body),
    onSuccess: (message) => {
      invalidateV1ChatMessageQueries(queryClient, message);
      invalidateV1NotificationQueries(queryClient);
    },
    // 보내는 순간 막힌 방(취소·참가 미확정)은 상세의 composer 도 옛 값이라 다시 받는다.
    onError: (error) => {
      if (error instanceof V1ApiError && error.statusCode === 409) {
        void queryClient.invalidateQueries({ queryKey: v1Keys.chatRoom(roomId) });
      }
    },
  });
}

/**
 * 읽음 처리 응답으로 캐시된 방 목록의 그 방 안읽음 수만 0 으로 맞춘다 — 목록을 다시 받지 않는다.
 * setQueryData 는 "오래됨" 표시를 지우므로 메시지 이벤트가 표시해 둔 목록(폰에서는 꺼져 있어 받지 않음)을 다시 표시하고,
 * 이 응답보다 먼저 시작한 조회는 옛 안읽음 수로 덮어쓰지 않게 취소한 뒤 다시 받는다.
 */
async function markChatRoomReadInLists(queryClient: QueryClient, roomId: string): Promise<void> {
  const lists = queryClient.getQueryCache().findAll({
    queryKey: v1Keys.chatRooms(),
    predicate: (query) => isChatRoomListKey(query.queryKey),
  });
  const fetching = new Set<Query>(lists.filter((query) => query.state.fetchStatus === 'fetching'));
  const stale = new Set<Query>(lists.filter((query) => query.state.isInvalidated && !fetching.has(query)));
  await Promise.all([...fetching].map((query) => queryClient.cancelQueries({ queryKey: query.queryKey, exact: true })));
  for (const query of lists) {
    queryClient.setQueryData<CursorPage<V1ChatRoom>>(
      query.queryKey,
      (page) => page && {
        ...page,
        items: page.items.map((room) => (room.roomId === roomId && room.unreadCount !== 0 ? { ...room, unreadCount: 0 } : room)),
      },
      { updatedAt: query.state.dataUpdatedAt },
    );
  }
  // predicate 는 무효화와 재조회에서 두 번 평가되므로 순수하게 둔다.
  void queryClient.invalidateQueries({
    queryKey: v1Keys.chatRooms(),
    predicate: (query) => stale.has(query),
    refetchType: 'none',
  });
  void queryClient.refetchQueries({ queryKey: v1Keys.chatRooms(), predicate: (query) => fetching.has(query) });
}

/** Read receipts carry the room in the variables: one mutation can serve a slot whose room changes. */
export function useV1UpdateMyChatRoom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, automatic, ...body }: { roomId: string; lastReadMessageId: string; automatic?: boolean }) =>
      v1Patch<V1ChatRoomMeUpdate>(`/chat/rooms/${roomId}/me`, body, { automatic }),
    onSuccess: async (updated, { roomId }) => {
      // 열린 방의 상세·메시지는 이 변경과 무관해 다시 받지 않는다. 상세의 me 는 응답으로 맞춘다.
      queryClient.setQueryData<V1ChatRoomDetail>(v1Keys.chatRoom(roomId), (detail) => detail && {
        ...detail,
        me: { ...detail.me, pinned: updated.pinned, mutedUntil: updated.mutedUntil, lastReadMessageId: updated.lastReadMessageId },
      });
      // 읽음 처리는 이 방의 안읽음 수만 바꾸므로 캐시된 목록의 그 항목만 0 으로 맞춘다 — 목록을 다시 받지 않는다.
      await markChatRoomReadInLists(queryClient, roomId);
    },
  });
}

export function useV1UpdateChatRoomMe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ roomId, ...body }: { roomId: string; pinned?: boolean; lastReadMessageId?: string | null; mutedUntil?: string | null }) =>
      v1Patch<V1ChatRoomMeUpdate>(`/chat/rooms/${roomId}/me`, body),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.chatRooms() });
      queryClient.invalidateQueries({ queryKey: v1Keys.chatRoom(variables.roomId) });
    },
  });
}

export function useV1Notifications(filters?: ListFilters) {
  return useQuery({
    queryKey: v1Keys.notifications(filters),
    queryFn: () => v1Get<V1NotificationsPage>('/notifications', filters),
  });
}

/** "더 보기" 무한 목록 — useV1MyMatchesInfinite 와 같은 cursor 패턴(pageInfo.hasNext/nextCursor). */
export function useV1NotificationsInfinite() {
  return useInfiniteQuery({
    queryKey: v1Keys.notificationsInfinite(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      v1Get<V1NotificationsPage>('/notifications', { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (last) => (last.pageInfo?.hasNext ? last.pageInfo.nextCursor ?? undefined : undefined),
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

export function useV1ReadNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => v1Patch<{ notificationId: string; status: 'read'; readAt: string }>(`/notifications/${notificationId}/read`),
    onSuccess: () => invalidateV1NotificationQueries(queryClient),
  });
}

export function useV1ReadAllNotifications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body?: { type?: string | null }) =>
      v1Post<{ updatedCount: number; readAt: string; unreadCount: number }>('/notifications/read-all', body ?? {}),
    onSuccess: () => invalidateV1NotificationQueries(queryClient),
  });
}

function invalidateV1NotificationQueries(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
}

export function useV1NotificationPreferences() {
  return useQuery({
    queryKey: v1Keys.notificationPreferences(),
    queryFn: () => v1Get<V1NotificationPreferences>('/notification-preferences'),
  });
}

/**
 * 사용자 단위 공개 기록 동의(F2) — 라인업에서 팀원 연결로 신원이 이어진 경기가
 * `/users/:id/records` 공개 프로필에 보일지 여부를 사용자 본인이 한 번에 켜고 끈다.
 * 동의하면 과거 경기까지 전부 소급 공개된다(시점 비교 없음, 사용자 명시 결정) — 그래서
 * 토글 문구가 이 소급 효과를 먼저 알려야 한다.
 */
export type V1RecordConsent = {
  granted: boolean;
  effectiveAt: string | null;
  /**
   * GRANTED/REVOKED 와 무관하게 설정 행이 있는지(정책 기본값 초기화 포함). `granted:false` 만으로는
   * "거부"와 "아직 안 물어봄"이 구분되지 않는데, 유도 배너는 둘을 다르게 다뤄야 한다
   * (명시적 거부는 다시 조르지 않는다). 옛 서버 응답에는 없으므로 optional.
   */
  hasResponded?: boolean;
  /** 지금 동의를 켜면 즉시 공개될 경기 수. 이미 GRANTED 면 서버가 0 으로 내려준다. */
  pendingRecordCount?: number;
};

export function useV1RecordConsent() {
  return useQuery({
    queryKey: v1Keys.recordConsent(),
    queryFn: () => v1Get<V1RecordConsent>('/me/record-consent'),
  });
}

export function useV1UpdateRecordConsent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { granted: boolean; policyHash: string }) =>
      v1Put<V1RecordConsent>('/me/record-consent', body),
    onSuccess: (result) => {
      queryClient.setQueryData<V1RecordConsent>(v1Keys.recordConsent(), result);
    },
  });
}

/**
 * 대회 경기 기록 실명 표시 토글 (2026-08-18 사용자 결정) -- 대회 라인업/이벤트 득점자/
 * MVP에 닉네임 대신 실명을 보여줄지. `V1RecordConsent`(위)와 달리 "동의"가 아니라
 * 표시 선호도라 `policyHash`가 없고, 대회 신청 때마다 다시 묻지 않는다 -- 한 번 켜면
 * 그 뒤로 계속 적용되고 여기서 언제든 끌 수 있다. 기본값 false(닉네임).
 */
export type V1TournamentRealNameVisibility = { visible: boolean };

/**
 * 선수 카드 숨김 (Task 155). 컬럼과 같은 방향(`hidden`)으로 둔다 -- 화면·API·DB 사이에서
 * 의미가 뒤집히면 반전이 빠지거나 두 번 되는 실수가 난다.
 */
export type V1PlayerCardHidden = { hidden: boolean };

/** 선수 카드 모양 설정. 잠금 판정은 서버가 하고 화면은 결과만 그린다 -- 규칙을 두 곳에 두면 어긋난다. */
export type V1PlayerCardShapeSettings = {
  shape: 'rect' | 'shield';
  unlocked: ('rect' | 'shield')[];
  reviewCount: number;
  requiredForShield: number;
};

export function useV1PlayerCardHidden() {
  return useQuery({
    queryKey: v1Keys.playerCardHidden(),
    queryFn: () => v1Get<V1PlayerCardHidden>('/me/player-card-hidden'),
  });
}

export function useV1PlayerCardShape() {
  return useQuery({
    queryKey: v1Keys.playerCardShape(),
    queryFn: () => v1Get<V1PlayerCardShapeSettings>('/me/player-card-shape'),
  });
}

export function useV1UpdatePlayerCardShape() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { shape: 'rect' | 'shield' }) =>
      v1Patch<V1PlayerCardShapeSettings>('/me/player-card-shape', body),
    onSuccess: (result) => {
      queryClient.setQueryData<V1PlayerCardShapeSettings>(v1Keys.playerCardShape(), result);
      // 모양이 바뀌면 마이페이지·공개 프로필에 그려진 카드도 같이 바뀌어야 한다.
      void queryClient.invalidateQueries({ queryKey: v1Keys.all });
    },
  });
}

export function useV1UpdatePlayerCardHidden() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { hidden: boolean }) => v1Patch<V1PlayerCardHidden>('/me/player-card-hidden', body),
    onSuccess: (result) => {
      queryClient.setQueryData<V1PlayerCardHidden>(v1Keys.playerCardHidden(), result);
      // 카드 자체가 숨김에 따라 나타나고 사라지므로 공개 프로필 캐시를 비운다 --
      // 안 비우면 껐는데 마이페이지에 카드가 남아 있는다.
      void queryClient.invalidateQueries({ queryKey: v1Keys.all });
    },
  });
}

export function useV1TournamentRealNameVisibility() {
  return useQuery({
    queryKey: v1Keys.tournamentRealNameVisibility(),
    queryFn: () => v1Get<V1TournamentRealNameVisibility>('/me/tournament-real-name-visibility'),
  });
}

export function useV1UpdateTournamentRealNameVisibility() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { visible: boolean }) =>
      v1Patch<V1TournamentRealNameVisibility>('/me/tournament-real-name-visibility', body),
    onSuccess: (result) => {
      queryClient.setQueryData<V1TournamentRealNameVisibility>(v1Keys.tournamentRealNameVisibility(), result);
    },
  });
}

export function useV1Profile(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.profile(),
    queryFn: () => v1Get<V1Profile>('/me/profile'),
    enabled: options?.enabled,
  });
}

export function useV1PublicProfile(userId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.publicProfile(userId),
    queryFn: () => v1Get<V1PublicProfile>(`/users/${userId}/public-profile`),
    enabled: Boolean(userId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useV1MyActivitySummary() {
  return useQuery({
    queryKey: [...v1Keys.all, 'me', 'activity-summary'] as const,
    queryFn: () => v1Get<V1MyActivitySummary>('/me/activity-summary'),
  });
}

export function useV1UpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      realName?: string | null;
      nickname: string;
      email?: string | null;
      /** 지금과 다른 주소로 바꿀 때만 필요 — `useV1EmailChangeVerify` 가 준 토큰. 없으면 서버가 400 `EMAIL_CHANGE_PROOF_REQUIRED`. */
      emailChangeToken?: string | null;
      profileImageUrl?: string | null;
      phone?: string | null;
      /** 번호를 바꿀 때만 필요 — 서버가 register 와 동일하게 본인인증 증명을 요구한다. */
      phoneProofToken?: string | null;
      birthDate?: string | null;
      gender: 'male' | 'female';
      /** 한 줄 소개 (Task 154 P1). undefined 로 보내면 기존 값을 건드리지 않는다. */
      bio?: string | null;
    }) =>
      v1Patch<V1ProfileUpdateResult>('/me/profile', body),
    // 응답에 이미 최신 profile이 있는데도 invalidate만 하면, 리페치가 끝나기 전에
    // 호출부가 다음 화면으로 이동해 버려 마이페이지 등에서 방금 저장한 값 대신
    // 이전 캐시 값이 잠깐(또는 리페치 실패 시 계속) 보였다. setQueryData로 즉시 반영.
    // 계정 이메일·번호도 같은 응답으로 맞춘다 — 이메일을 안 보낸 저장이 캐시의 옛 주소를 서버에 되돌려 보내지 않게.
    onSuccess: (result) => {
      queryClient.setQueryData<V1Profile>(v1Keys.profile(), (current) =>
        current ? { ...current, profile: result.profile, email: result.email, phone: result.phone } : current,
      );
      queryClient.setQueryData<V1AuthMe>(v1Keys.authMe(), (current) =>
        current ? { ...current, user: { ...current.user, email: result.email, phone: result.phone } } : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.authMe() });
      queryClient.invalidateQueries({ queryKey: v1Keys.settings() });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
      queryClient.invalidateQueries({ queryKey: v1Keys.teams() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'teams'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'teams'] });
      // 공개 프로필·선수 카드(`publicProfile`)는 별도 캐시라 사진·닉네임을 바꾼 직후 옛 값이 보였다.
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'users'] });
    },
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

/** 광고성 정보 수신 동의·철회. 서버가 동의 기록과 처리 결과 알림을 함께 남긴다. */
export function useV1UpdateMarketingConsent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => v1Put<V1MarketingConsentUpdate>('/me/marketing-consent', { enabled }),
    onSuccess: (result) => {
      const { marketingEnabled, consentedAt, source, nextReconfirmDueAt } = result;
      queryClient.setQueryData<V1Settings>(v1Keys.settings(), (current) => current && {
        ...current,
        notifications: { ...current.notifications, marketingEnabled },
        marketingConsent: { marketingEnabled, consentedAt, source, nextReconfirmDueAt },
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.settings() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
    },
  });
}

export function useV1WithdrawalRequest(options?: {
  onSuccess?: (result: { userId: string; accountStatus: string; requestedAt: string }) => void;
  onError?: (error: Error) => void;
}) {
  return useMutation({
    mutationFn: (body?: { reason?: string | null }) =>
      v1Post<{ userId: string; accountStatus: string; requestedAt: string }>('/me/withdrawal-request', body ?? {}),
    onSuccess: options?.onSuccess,
    onError: options?.onError,
  });
}

// ---------------------------------------------------------------------------
// Upload (multipart/form-data — no application/json header)
// ---------------------------------------------------------------------------

/**
 * 이미지 업로드 mutation.
 *
 * BE 계약: POST /api/v1/uploads (= getV1ApiBaseUrl + '/uploads')  multipart/form-data, field 이름 = 'files'
 * 응답: { urls: string[] }
 *
 * 호출 예시:
 *   const { mutateAsync } = useV1UploadImages();
 *   const { urls } = await mutateAsync(fileList);
 *
 * 업로드 파일은 v1_api가 /uploads 정적 경로로 서빙하며, 응답 url은 루트-상대(/uploads/...).
 * web은 next.config rewrite로 /uploads/* → v1_api 프록시.
 *
 * 전송 전에 compressImagesForUpload 로 한 장씩 축소·재인코딩한다 — 대회 포스터처럼 큰 원본을
 * 그대로 보내면 서버 한도(5MB, 그 위 multer 하드캡 10MB)에 걸려 413 으로 실패하기 때문이다.
 */
/**
 * 채팅 파일 업로드(Task 181 ③) — 문서 한 개, multipart field `file`. 응답은 `{ fileId, name, size, mimeType }` 이고
 * 공개 URL 은 없다(파일은 방 참여자만 `chatMessageFileUrl` 로 받는다).
 */
export function useV1UploadChatFile() {
  return useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return v1MultipartPost<V1ChatFileUploadResult>('/uploads/files', formData);
    },
  });
}

/** 파일 메시지 받기 경로 — 쿠키 인증으로 브라우저·앱 셸이 바로 내려받는다(참여자만, 응답은 attachment). */
export function chatMessageFileUrl(roomId: string, messageId: string) {
  return `${getV1ApiBaseUrl()}/chat/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/file`;
}

export function useV1UploadImages(options?: CompressOptions) {
  const { v1MultipartPost } = useV1DataSource();
  return useMutation({
    mutationFn: async (files: File | File[] | FileList) => {
      const formData = new FormData();
      const fileArray = files instanceof FileList
        ? Array.from(files)
        : Array.isArray(files)
          ? files
          : [files];
      const prepared = await compressImagesForUpload(fileArray, undefined, options);
      prepared.forEach((file) => formData.append('files', file));
      return v1MultipartPost<V1UploadImagesResult>('/uploads', formData);
    },
  });
}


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

export function useV1AdminActionLogs(filters?: ListFilters, gameStartReverts = false) {
  return useQuery({
    queryKey: [...v1Keys.adminActionLogs(), ...(gameStartReverts ? ['game-start-reverts'] : []), filters ?? {}] as const,
    queryFn: () => v1Get<CursorPage<V1AdminLog>>(gameStartReverts ? '/admin/game-start-reverts' : '/admin/action-logs', filters),
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

// ---------------------------------------------------------------------------
// Admin — Wave-1 hooks
// ---------------------------------------------------------------------------

export function useV1AdminMe() {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminMe(),
    queryFn: () => v1Get<V1AdminMe>('/admin/me'),
  });
}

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

export function useV1CurrentSignupTerms(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.currentSignupTerms(),
    queryFn: () => v1Get<V1CurrentSignupTerms>('/terms/current', { context: 'signup' }),
    enabled: options?.enabled,
  });
}

export function useV1CurrentTerms(
  context: 'signup' | 'tournament_application' | 'footer',
  options?: {
    enabled?: boolean;
    /** 서버가 받아 둔 응답. initialDataUpdatedAt 을 서버가 받은 때로 줘야 staleTime 이 지난 값을 다시 받는다. */
    initialData?: V1CurrentTerms;
    initialDataUpdatedAt?: number;
  },
) {
  return useQuery({
    queryKey: v1Keys.currentTerms(context),
    queryFn: () => v1Get<V1CurrentTerms>('/terms/current', { context }),
    enabled: options?.enabled,
    initialData: options?.initialData,
    initialDataUpdatedAt: options?.initialDataUpdatedAt,
  });
}

export function useV1AcceptSignupTerms() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { documentIds: string[] }) =>
      v1Post<V1CurrentSignupTerms>('/terms/consents', body),
    onSuccess: (result) => {
      queryClient.setQueryData(v1Keys.currentSignupTerms(), result);
      // PendingSocialSignupGate 는 authMe 캐시의 termsCompliance 로 모든 라우트 진입을
      // 막는다. invalidateQueries 는 refetch 를 비동기로만 예약하므로, 호출 직후 이어지는
      // router.replace('/home') 이 refetch 완료보다 먼저 렌더되면 게이트가 갱신 전
      // compliant:false 스냅샷을 읽고 사용자를 다시 /terms 로 되돌려보낸다 — 재동의
      // 첫 클릭이 반응 없어 보이는 원인. 방금 응답으로 받은 compliance(서버가 재동의 반영
      // 직후 다시 계산한 것과 동일한 값)를 authMe 캐시에 동기적으로 반영해 이 레이스를
      // 없앤다. invalidateQueries 는 다른 authMe 필드까지 최신화하기 위해 그대로 유지한다.
      if (result.compliance) {
        const compliance = result.compliance;
        queryClient.setQueryData<V1AuthMe>(v1Keys.authMe(), (current) =>
          current ? { ...current, termsCompliance: compliance } : current,
        );
      }
      queryClient.invalidateQueries({ queryKey: v1Keys.authMe() });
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

// ---------------------------------------------------------------------------
// Admin — game operation flags (PUBLIC_LIVE / DIRECTOR_OFFICIALIZE 운영 토글 2종)
// ---------------------------------------------------------------------------

/** 게이트 번들 없이 켜고 끄는 간소 경로가 지금 열려 있는지 — DB 설정값
 * (`v1_game_operation_gate_settings`, apps/v1_api 의 GameOperationFlagsService.readGateSetting
 * 참고)이라 프로덕션 포함 모든 환경에서 동일하게 조회/변경된다. */
export function useV1SimplifiedOperationFlagGateStatus() {
  return useQuery({
    queryKey: v1Keys.adminOperationFlagsSimplifiedGateStatus(),
    queryFn: () =>
      v1Get<V1SimplifiedOperationFlagGateStatus>('/tournament-ops/operation-flags/simplified-gate/status'),
  });
}

/** 간소 전환 모드 스위치 자체를 켜고 끈다 — 이 스위치가 꺼져 있으면 아래 두 플래그의
 * simplified-toggle 경로는 전부 SIMPLIFIED_GATE_DISABLED로 막힌다. 성공 시 status 쿼리를
 * 낙관적으로 갱신해 두 토글 카드가 최신 상태로 다시 그려지게 한다. */
export function useV1SetSimplifiedOperationFlagGate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1SetSimplifiedOperationFlagGatePayload) =>
      v1Patch<V1SimplifiedOperationFlagGateStatus>(
        '/tournament-ops/operation-flags/simplified-gate',
        payload,
        { headers: { 'idempotency-key': randomUuid() } },
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.adminOperationFlagsSimplifiedGateStatus(), data);
    },
  });
}

export function useV1OperationFlag(key: V1GameOperationFlagKey) {
  return useQuery({
    queryKey: v1Keys.adminOperationFlag(key),
    queryFn: () => v1Get<V1GameOperationFlag>(`/tournament-ops/operation-flags/${key}`),
  });
}

/** PUBLIC_LIVE/DIRECTOR_OFFICIALIZE 둘 다 허용 — 서버가 게이트 번들 증적만 생략할 뿐, CAS·권한·
 * 감사 로그 같은 나머지 안전장치는 그대로 검증한다. */
export function useV1SimplifiedToggleOperationFlag(key: V1GameOperationFlagKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1SimplifiedOperationFlagTogglePayload) =>
      v1Patch<V1GameOperationFlag>(
        `/tournament-ops/operation-flags/${key}/simplified-toggle`,
        payload,
        { headers: { 'idempotency-key': randomUuid() } },
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.adminOperationFlag(key), data);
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

// ---------------------------------------------------------------------------
// Tournament — consumer/team hooks
// ---------------------------------------------------------------------------

type TournamentListFilters = {
  /**
   * 목록 필터의 상태. `draft` 는 **정규 리그의 "예정"** 이다(2026-09-01 확정).
   *
   * ⚠️ 서버가 `draft` 를 `kind: regular_league` 와 **묶어서** 걸므로, 대회 표면에서는
   * 조건이 모순이라 결과가 나오지 않는다 — 이 타입에 `draft` 가 있다고 대회의 준비 중이
   * 열린 것은 아니다(`tournament-read.dto.ts` 의 두 상수 주석 참조).
   */
  status?: 'open' | 'closed' | 'in_progress' | 'completed' | 'draft';
  sportId?: string;
  /** 이 팀이 참가 확정된 대회·리그만(팀 상세 "참가 중인 경기 > 대회" 탭). */
  teamId?: string;
  cursor?: string;
  /** 데스크톱 페이지 번호. cursor 와 함께 오면 서버가 page 를 택한다. */
  page?: number;
  limit?: number;
  /** 목록 표면(전체/정규 대회/정규 리그). 서버 `COMPETITION_LIST_SURFACE` 의 키와 같다. */
  kind?: CompetitionKind;
  genderCategory?: 'mixed' | 'male' | 'female';
};

export function useV1Tournaments(params?: TournamentListFilters, options?: { seed?: V1TournamentListPage; enabled?: boolean }) {
  const seed = options?.seed;
  return useQuery({
    queryKey: v1Keys.tournaments(params as Record<string, unknown>),
    queryFn: () => v1Get<V1TournamentListPage>('/tournaments', params),
    // 팀 상세처럼 보는 사람에 따라 이 목록이 필요 없는 화면이 끈다(기본은 켜짐).
    enabled: options?.enabled,
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 목록이 빈 화면으로 깜빡이면
    // 스크롤 위치와 읽던 자리를 잃는다(어드민 목록과 같은 처리). 직전 페이지가 없는 첫
    // 진입에만 서버 seed 를 쓴다 — initialData 가 아니라 placeholder 라 실제 요청은 그대로 돈다.
    placeholderData: (previous) => previous ?? seed,
  });
}

type AllTournamentListFilters = Pick<TournamentListFilters, 'status' | 'sportId'>;

/** 홈/목록 프로모 캐러셀은 전체 대회를 훑어 promoHome/promoListEnabled 필터링이 필요 —
 * cursor 페이지를 전부 순회해 누적한다. 무한 루프 방지로 cursor 재등장을 감지한다. */
export async function fetchAllV1Tournaments(
  params?: AllTournamentListFilters,
): Promise<V1TournamentListPage['items']> {
  const items: V1TournamentListPage['items'] = [];
  const seenItemIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  while (true) {
    const page = await v1Get<V1TournamentListPage>('/tournaments', {
      ...params,
      cursor,
      limit: 50,
    });
    for (const item of page.items) {
      if (seenItemIds.has(item.id)) continue;
      seenItemIds.add(item.id);
      items.push(item);
    }
    if (!page.pageInfo.hasNext) return items;
    const nextCursor = page.pageInfo.nextCursor;
    if (!nextCursor || seenCursors.has(nextCursor)) {
      throw new Error('대회 목록 cursor가 유효하게 진행되지 않아 전체 대회를 불러오지 못했어요.');
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
}

export function useV1AllTournaments(params?: AllTournamentListFilters) {
  return useQuery({
    queryKey: [...v1Keys.tournaments(params as Record<string, unknown>), 'all'],
    queryFn: () => fetchAllV1Tournaments(params),
  });
}

/*
 * 대진표 폴링 주기와 근거(뷰어당 10초 하한, idle 페이지는 폴링 0, 관전자 수에 비례하는 부하 모델)는
 * `@/lib/public-live-polling`이 단일 소스로 보유한다 — 진행 중 경기와 킥오프가 가까운 시작 전 경기가
 * 있을 때만 폴링한다(earliestPublicLivePollDelay). `/tournaments/:id/bracket`이 이 훅과 공개 일정 훅을
 * 같은 화면에서 동시에 쓰므로 주기는 반드시 같은 상수에서 나와야 한다.
 */

/**
 * `options.livePolling`은 opt-in — 기본값(false)에서는 기존 동작(폴링 없음)을 그대로
 * 유지한다. 이 훅은 apply/roster/awards/results/admin ops 등 폴링이 불필요한 여러
 * 화면이 함께 쓰므로, 전역으로 폴링을 켜면 그 화면들까지 불필요한 재조회가 생긴다.
 * `/tournaments/:id/bracket`(진행 중 대회의 순위·대진표 실시간 갱신이 실제로 필요한
 * 유일한 소비처)만 명시적으로 켠다.
 */
export function useV1Tournament(
  id: string,
  options?: { livePolling?: boolean; seed?: V1TournamentDetail | null; expectedErrorCodes?: readonly string[]; enabled?: boolean },
) {
  const { v1Get } = useV1DataSource();
  const livePolling = options?.livePolling ?? false;
  const expectedErrorCodes = options?.expectedErrorCodes;
  return useQuery({
    queryKey: v1Keys.tournament(id),
    queryFn: () => v1Get<V1TournamentDetail>(`/tournaments/${id}`, undefined, expectedErrorCodes ? { expectedErrorCodes } : undefined),
    enabled: !!id && (options?.enabled ?? true),
    // 서버 page 가 이미 받은 공개 응답을 첫 화면(서버 HTML 포함)에 쓴다. 뷰어별 필드가 없는
    // 응답이라 그대로 써도 되고, 클라이언트는 곧바로 다시 받아 교체한다.
    placeholderData: options?.seed ?? undefined,
    refetchInterval: livePolling
      ? (query: { state: { data?: V1TournamentDetail } }) => {
          // `f.status`(원본 컬럼)가 아니라 `f.liveStatus`(V1Game.state 파생)를 본다.
          // 이 게이트는 원래 `f.status === 'in_progress'`였는데, 서버에는 그 컬럼을
          // `in_progress`로 전이시키는 코드가 한 줄도 없다 — 결과 확정 시 곧바로
          // `completed`로 갈 뿐이다. 그래서 조건이 항상 false였고, 이 훅을 유일하게
          // livePolling으로 켜는 `/tournaments/:id/bracket`의 대진표·순위표는 경기가
          // 진행 중이어도 한 번도 자동 갱신되지 않았다(같은 화면의 공개 일정 훅은
          // `'live'` 어휘를 쓰는 다른 API라 정상 동작해서, 일정만 갱신되고 대진표는
          // 멈춰 있는 형태로 드러났다).
          // 진행 중 경기가 있거나 시작 전 경기의 킥오프가 가까우면 폴링한다 — 경기 시작 전에 열어 둔
          // 대진표도 첫 경기 시작을 스스로 발견한다(publicLivePollDelay).
          return earliestPublicLivePollDelay(
            (query.state.data?.fixtures ?? []).map((f) => ({ status: f.liveStatus, scheduledAt: f.scheduledAt })),
          );
        }
      : undefined,
  });
}

/** 대회 리뷰 목록 (tournaments/:id에 이미 포함되지만 독립 조회용) */
export function useV1TournamentReviews(
  tournamentId: string,
  params?: { page?: number; pageSize?: number; search?: string },
  options?: { seed?: V1TournamentReviewsPage },
) {
  const page = params?.page ?? 1;
  const pageSize = params?.pageSize ?? 10;
  const search = params?.search?.trim() || undefined;
  return useQuery({
    queryKey: ['tournament-reviews', tournamentId, page, pageSize, search ?? ''],
    queryFn: () =>
      v1Get<V1TournamentReviewsPage>(`/tournaments/${tournamentId}/reviews`, {
        page,
        pageSize,
        ...(search ? { search } : {}),
      }),
    enabled: !!tournamentId,
    initialData: !search && page === options?.seed?.page && pageSize === options.seed.pageSize ? options.seed : undefined,
    placeholderData: keepPreviousData,
  });
}

/** 내 리뷰 조회 (이미 작성했는지 확인) */
export function useV1MyTournamentReview(tournamentId: string, enabled = true, confirmedUserId?: string) {
  return useQuery({
    // SPA 로그인 전환 때 남은 이전 사용자의 fresh 캐시를 확정 사용자와 분리해요.
    queryKey: confirmedUserId
      ? ['tournament-reviews-me', tournamentId, confirmedUserId]
      : ['tournament-reviews-me', tournamentId],
    queryFn: () => v1Get<V1TournamentReview | null>(`/tournaments/${tournamentId}/reviews/me`),
    enabled: !!tournamentId && enabled,
  });
}

/** 참가 확정했지만 아직 리뷰를 작성하지 않은 종료 대회 목록 (최근 종료순) */
export function useV1PendingTournamentReviews(enabled = true) {
  return useQuery({
    queryKey: ['tournament-reviews-pending'],
    queryFn: () => v1Get<V1PendingTournamentReview[]>('/tournaments/me/pending-reviews'),
    enabled,
  });
}

/** 참가팀 여부 확인 */
export function useV1TournamentParticipantCheck(tournamentId: string, enabled = true, confirmedUserId?: string) {
  return useQuery({
    // SPA 로그인 전환 때 남은 이전 사용자의 자격을 새 사용자에게 재사용하지 않아요.
    queryKey: confirmedUserId
      ? ['tournament-participant-check', tournamentId, confirmedUserId]
      : ['tournament-participant-check', tournamentId],
    queryFn: () => v1Get<{ isParticipant: boolean }>(`/tournaments/${tournamentId}/participant-check`),
    enabled: !!tournamentId && enabled,
  });
}

/** 리뷰 제출 */
export function useV1SubmitTournamentReview(tournamentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // teamId는 여러 팀의 팀장·운영진을 겸하고 그 팀들이 모두 이 대회에 참가 확정된
    // 사용자에게만 필요하다(단일 자격 팀이면 서버가 자동 선택). 서버가 400
    // TEAM_SELECTION_REQUIRED + details.teams 로 후보 목록을 돌려주면 호출자가 사용자에게
    // 팀을 고르게 한 뒤 이 필드를 채워 재요청한다.
    mutationFn: (body: { rating: number; comment?: string; photoUrls?: string[]; teamId?: string }) =>
      v1Post<V1TournamentReview>(`/tournaments/${tournamentId}/reviews`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      void queryClient.invalidateQueries({ queryKey: ['tournament-reviews', tournamentId] });
      void queryClient.invalidateQueries({ queryKey: ['tournament-reviews-me', tournamentId] });
    },
  });
}

/** 어드민: 어워드 조회 — 어드민 대회 상세 응답에는 awards가 포함되지 않아 별도 조회가 필요하다 */
export function useV1AdminTournamentAwards(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: ['admin-tournament-awards', tournamentId],
    queryFn: () => v1Get<V1TournamentAward[]>(`/admin/tournaments/${tournamentId}/awards`),
    enabled: !!tournamentId,
  });
}

/** 어드민: 어워드 설정 */
export function useV1SetTournamentAwards(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (awards: {
      awardType: string; awardLabel: string; recipientName: string; recipientUserId: string; bracketTrack?: string;
      iconKey?: string; teamName?: string; note?: string; sortOrder?: number;
    }[]) => v1Put<V1TournamentAward[]>(`/admin/tournaments/${tournamentId}/awards`, { awards }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-awards', tournamentId] });
    },
  });
}

/** 어드민: 상·하위 결선의 팀 시상 안내 조회 */
export function useV1AdminTournamentAwardSets(tournamentId: string, enabled = true) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: ['admin-tournament-award-sets', tournamentId],
    queryFn: () => v1Get<V1AdminTournamentAwardSet[]>(`/admin/tournaments/${tournamentId}/award-sets`),
    enabled: !!tournamentId && enabled,
  });
}

/** 어드민: 상·하위 결선 팀 시상 안내 저장 */
export function useV1SetTournamentAwardSets(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (awardSets: V1TournamentAwardSetInput[]) =>
      v1Put<V1AdminTournamentAwardSet[]>(`/admin/tournaments/${tournamentId}/award-sets`, { awardSets }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-award-sets', tournamentId] });
    },
  });
}

/** 어드민: 리뷰 모더레이션 목록 조회 */
export function useV1AdminTournamentReviews(
  tournamentId: string,
  params?: { page?: number; pageSize?: number; search?: string },
) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: ['admin-tournament-reviews', tournamentId, params ?? {}],
    queryFn: () =>
      v1Get<V1AdminTournamentReviewsPage>(`/admin/tournaments/${tournamentId}/reviews`, params),
    enabled: !!tournamentId,
  });
}

/** 어드민: 리뷰 숨기기 */
export function useV1HideReview(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reviewId, reason }: { reviewId: string; reason?: string }) =>
      v1Patch<{ alreadyHidden: boolean }>(
        `/admin/tournaments/${tournamentId}/reviews/${reviewId}/hide`,
        { reason },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-reviews', tournamentId] });
    },
  });
}

/** 어드민: 리뷰 다시 공개하기 */
export function useV1UnhideReview(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reviewId }: { reviewId: string }) =>
      v1Patch<{ alreadyVisible: boolean }>(
        `/admin/tournaments/${tournamentId}/reviews/${reviewId}/unhide`,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-reviews', tournamentId] });
    },
  });
}

export function useV1CreateRegistration(tournamentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateRegistrationPayload) =>
      v1Post<V1TournamentRegistration>(`/tournaments/${tournamentId}/registrations`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.myTournamentRegistration(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.myTournamentRegistrations(tournamentId) });
    },
  });
}

export function useV1Registration(tournamentId: string, registrationId: string) {
  return useQuery({
    queryKey: v1Keys.tournamentRegistration(tournamentId, registrationId),
    queryFn: () =>
      v1Get<V1TournamentRegistration>(
        `/tournaments/${tournamentId}/registrations/${registrationId}`,
      ),
    enabled: !!tournamentId && !!registrationId,
  });
}

/** 로그인 유저 본인의 신청을 registrationId 없이 조회한다. 없으면 404 (data=undefined). */
export function useV1MyRegistration(tournamentId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.myTournamentRegistration(tournamentId),
    queryFn: () =>
      v1Get<V1TournamentRegistration>(
        `/tournaments/${tournamentId}/registrations/my-registration`,
      ),
    enabled: (options?.enabled ?? true) && !!tournamentId,
    retry: (failureCount, error) => {
      // 404 (no registration yet) is expected — do not retry
      if (error instanceof V1ApiError && error.statusCode === 404) return false;
      return failureCount < 2;
    },
  });
}

/** 로그인 유저가 운영 권한을 가진 팀들의 대회 신청 목록을 조회한다. */
export function useV1MyRegistrations(tournamentId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: [...v1Keys.myTournamentRegistrations(tournamentId), 'team-member-visible'] as const,
    queryFn: async () => {
      try {
        const registrations = await v1Get<V1TournamentRegistration[] | V1TournamentRegistration>(
          `/tournaments/${tournamentId}/registrations/my-registrations`,
        );
        return Array.isArray(registrations) ? registrations : [registrations];
      } catch (error) {
        if (error instanceof V1ApiError && error.statusCode === 404) return [];
        throw error;
      }
    },
    enabled: !!tournamentId && options?.enabled !== false,
    retry: (failureCount, error) => {
      if (error instanceof V1ApiError && error.statusCode === 404) return false;
      return failureCount < 2;
    },
  });
}

export function useV1SubmitRegistration(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SubmitRegistrationPayload & { registrationIdOverride?: string }) => {
      const { registrationIdOverride, ...payload } = body;
      const targetRegistrationId = registrationIdOverride ?? registrationId;
      return v1Post<V1TournamentRegistration>(
        `/tournaments/${tournamentId}/registrations/${targetRegistrationId}/submit`,
        payload,
      );
    },
    onSuccess: (_data, variables) => {
      const targetRegistrationId = variables.registrationIdOverride ?? registrationId;
      queryClient.invalidateQueries({
        queryKey: v1Keys.tournamentRegistration(tournamentId, targetRegistrationId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      // /my 페이지가 myTournamentRegistration 캐시를 사용하므로 함께 무효화
      queryClient.invalidateQueries({
        queryKey: v1Keys.myTournamentRegistration(tournamentId),
      });
      queryClient.invalidateQueries({
        queryKey: v1Keys.myTournamentRegistrations(tournamentId),
      });
    },
  });
}

export function useV1CancelRegistrationRequest(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CancelRegistrationRequestPayload) =>
      v1Post<V1TournamentRegistration>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/cancel-request`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.tournamentRegistration(tournamentId, registrationId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      // /my 페이지가 myTournamentRegistration 캐시를 사용하므로 함께 무효화
      queryClient.invalidateQueries({
        queryKey: v1Keys.myTournamentRegistration(tournamentId),
      });
      queryClient.invalidateQueries({
        queryKey: v1Keys.myTournamentRegistrations(tournamentId),
      });
    },
  });
}

export function useV1WithdrawCancelRegistrationRequest(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      v1Post<V1TournamentRegistration>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/cancel-request/withdraw`,
        {},
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.tournamentRegistration(tournamentId, registrationId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({
        queryKey: v1Keys.myTournamentRegistration(tournamentId),
      });
      queryClient.invalidateQueries({
        queryKey: v1Keys.myTournamentRegistrations(tournamentId),
      });
    },
  });
}

export function useV1TournamentPlayers(tournamentId: string, registrationId: string) {
  return useQuery({
    queryKey: v1Keys.tournamentPlayers(tournamentId, registrationId),
    queryFn: () =>
      v1Get<V1TournamentRosterResponse>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/players`,
      ),
    enabled: !!tournamentId && !!registrationId,
  });
}

/**
 * 회고 STATS-3 — 수상 탭 추천 근거용 어드민 랭킹(비게이팅).
 * 공개 랭킹과 달리 동의 게이팅이 없어 진짜 순위를 보장한다.
 */
export function useV1AdminTournamentPlayerRecords(tournamentId: string, scope: { stageKey?: string; poolKey?: string } = {}) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.adminTournamentPlayerRecords(tournamentId), scope.stageKey ?? '', scope.poolKey ?? ''],
    queryFn: () =>
      v1Get<V1AdminTournamentPlayerRecordsResponse>(`/admin/tournaments/${tournamentId}/player-records${scope.stageKey || scope.poolKey ? `?${new URLSearchParams({ ...(scope.stageKey ? { stageKey: scope.stageKey } : {}), ...(scope.poolKey ? { poolKey: scope.poolKey } : {}) })}` : ''}`),
    enabled: !!tournamentId,
  });
}

/** 어드민 전용 로스터 조회 — 팀 비멤버 어드민도 403 없이 조회 가능 (Task 110) */
export function useV1AdminTournamentPlayers(registrationId: string) {
  const { v1Api } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentRoster(registrationId),
    // 부모 화면 오류로 모달이 제거돼도 이전 열림의 개인정보 응답을 새 열림에 재사용하지 않는다.
    queryFn: ({ signal }) =>
      v1Api<V1AdminTournamentRosterResponse>(`/admin/registrations/${registrationId}/players`, { method: 'GET', signal }),
    enabled: !!registrationId,
    retry: false,
  });
}

/**
 * 어드민이 팀 대신 명단에 선수를 추가·제거한다.
 *
 * 이 두 훅이 없던 동안 어드민 콘솔은 명단을 **볼 수만** 있었다. 팀장이 자리를 비웠거나
 * 마감이 지난 뒤 운영 조정이 필요해도 손댈 방법이 없었고, 화면에서 시도해도 서버로
 * 요청이 가지 않아 로그에 실패조차 남지 않았다(2026-08-03 실사고).
 */
/** 명단에 올릴 수 있는 팀원 목록. 어드민이 UUID 를 직접 입력하지 않아도 되게 한다. */
export function useV1AdminRosterEligibleMembers(registrationId: string, enabled: boolean) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminRosterEligibleMembers(registrationId),
    queryFn: () =>
      v1Get<V1AdminRosterEligibleMembersResponse>(
        `/admin/registrations/${registrationId}/eligible-players`,
      ),
    enabled: enabled && !!registrationId,
    retry: false,
  });
}

export function useV1AdminAddPlayer(registrationId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { userId: string; realName: string }) =>
      v1Post(`/admin/registrations/${registrationId}/players`, body),
    // onSuccess 가 반환하는 프라미스는 React Query 가 내부에서 await 한다(mutation.ts
    // `await this.options.onSuccess?.(...)`) — 그래서 버튼이 "추가 중" 에서 풀리는 시점엔
    // 이미 아래 무효화가 끝나 있다. 안 그러면 버튼만 먼저 살아나 방금 넣은 선수를 한 번 더
    // 넣으려는 클릭이 가능하다.
    // 자격 판정(alreadyOnRoster/eligible)이 명단에서 파생되므로 선택 목록도 함께 턴다.
    // roster 키('…/players')는 eligible 키('…/eligible-players')의 접두사가 아니라서
    // 자동으로 딸려오지 않는다 — 빠뜨리면 방금 추가한 팀원이 계속 선택 가능해 보인다.
    onSuccess: () => invalidateRosterViews(queryClient, null, registrationId),
  });
}

export function useV1AdminRemovePlayer(registrationId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (playerId: string) => v1Delete(`/admin/players/${playerId}`),
    // 제외한 팀원은 다시 고를 수 있어야 한다 — 접두사가 달라 roster 무효화로는 안 따라온다.
    onSuccess: () => invalidateRosterViews(queryClient, null, registrationId),
  });
}

/**
 * 같은 명단을 보는 모든 캐시를 한 번에 턴다.
 *
 * 소비자와 어드민이 같은 로스터를 **다른 키**로 캐싱한다(`v1/tournaments/…/players` vs
 * `v1/admin/registrations/…/players`). 한쪽만 무효화하면 어드민이면서 팀 매니저인 사용자나
 * 두 화면을 오가는 세션에서 방금 바꾼 명단이 옛 값으로 보인다.
 *
 * 어드민 훅은 tournamentId 를 모르는 자리라 소비자 키를 predicate 로 찾는다.
 */
export function invalidateRosterViews(
  queryClient: QueryClient,
  tournamentId: string | null,
  registrationId: string,
) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRoster(registrationId) }),
    // 팀 상세 "참가 중인 대회·리그"의 선수 수도 이 명단이다 — 팀 id 를 모르는 자리라 키 모양으로 찾는다.
    queryClient.invalidateQueries({
      predicate: (query) => query.queryKey[1] === 'teams' && query.queryKey[3] === 'competition-entries',
    }),
    // 시작 전 경기 명단은 참가 명단에서 계산된다 — 경기 명단·다가오는 경기 요약·선수×경기 표가 같이 낡는다(같은
    // 이유로 키 모양으로 찾는다). 안 하면 경기 명단으로 돌아왔을 때 빠진 선수가 "새로 추가"로 남는다(W7-V2).
    queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[1] === 'teams' &&
        (query.queryKey[3] === 'games' || query.queryKey[3] === 'game-rosters' || query.queryKey[3] === 'upcoming-games'),
    }),
    queryClient.invalidateQueries({ queryKey: v1Keys.adminGameRostersAll() }),
    queryClient.invalidateQueries({
      queryKey: v1Keys.adminRosterEligibleMembers(registrationId),
    }),
    queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments().slice(0, 3) }),
    tournamentId
      ? queryClient.invalidateQueries({
          queryKey: v1Keys.tournamentPlayers(tournamentId, registrationId),
        })
      : queryClient.invalidateQueries({
          // ['v1','tournaments',<tid>,'registrations',<rid>,'players']
          predicate: (query) => {
            const key = query.queryKey;
            return (
              key[0] === 'v1' &&
              key[1] === 'tournaments' &&
              key[3] === 'registrations' &&
              key[4] === registrationId &&
              key[5] === 'players'
            );
          },
        }),
    ...(tournamentId
      ? [
          queryClient.invalidateQueries({
            queryKey: v1Keys.tournamentRegistration(tournamentId, registrationId),
          }),
          queryClient.invalidateQueries({
            queryKey: v1Keys.myTournamentRegistration(tournamentId),
          }),
          queryClient.invalidateQueries({
            queryKey: v1Keys.myTournamentRegistrations(tournamentId),
          }),
        ]
      : [
          queryClient.invalidateQueries({
            predicate: (query) => {
              const key = query.queryKey;
              return key[0] === 'v1' && key[1] === 'tournaments' && key[3] === 'my-registrations';
            },
          }),
        ]),
  ]);
}

export function useV1AddPlayer(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AddPlayerPayload) =>
      v1Post<V1TournamentPlayer>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/players`,
        body,
      ),
    onSuccess: () => invalidateRosterViews(queryClient, tournamentId, registrationId),
  });
}

/** 등번호 저장 요청 — 경기 명단 화면이 쓴다(참가 명단 화면은 `roster-settings` 경로로 저장한다). */
export function patchPlayerJersey(input: {
  tournamentId: string;
  registrationId: string;
  playerId: string;
  jerseyNumber: number | null;
}) {
  return v1Patch<V1TournamentPlayer>(
    `/tournaments/${input.tournamentId}/registrations/${input.registrationId}/players/${input.playerId}/jersey-number`,
    { jerseyNumber: input.jerseyNumber },
  );
}

export function useV1UpdatePlayer(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, body }: { playerId: string; body: V1UpdateTeamPlayerEligibilityPayload }) =>
      v1Patch<V1TournamentPlayer>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/players/${playerId}`,
        body,
      ),
    onSuccess: () => invalidateRosterViews(queryClient, tournamentId, registrationId),
  });
}

/**
 * 선수 본인 선출 여부 신고(MD-QA #192 ③). 서버가 "명단 행의 계정 주인" 인지 다시 본다.
 * 판정을 바꾸지 않는 참고 기록이라 명단 캐시만 턴다.
 */
export function useV1SelfDeclareEligibility(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, body }: { playerId: string; body: V1SelfDeclareEligibilityPayload }) =>
      v1Patch<V1SelfDeclareEligibilityResult>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/players/${playerId}/self-declaration`,
        body,
      ),
    onSuccess: () => invalidateRosterViews(queryClient, tournamentId, registrationId),
  });
}

export function useV1UpdatePlayerRosterSettings(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, ...body }: { playerId: string; jerseyNumber?: number | null; goalkeeper?: boolean }) =>
      v1Patch<V1TournamentPlayer & { goalkeeper: boolean }>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/players/${playerId}/roster-settings`, body,
      ),
    onSuccess: () => invalidateRosterViews(queryClient, tournamentId, registrationId),
  });
}

export function useV1RemovePlayer(tournamentId: string, registrationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (playerId: string) =>
      v1Api<V1TournamentPlayer>(
        `/tournaments/${tournamentId}/registrations/${registrationId}/players/${playerId}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => invalidateRosterViews(queryClient, tournamentId, registrationId),
  });
}

// ---------------------------------------------------------------------------
// Tournament — admin hooks
// ---------------------------------------------------------------------------

type AdminTournamentListFilters = {
  /** 서버 DTO가 검증한다 — useAdminListQuery.filters(string)를 그대로 받기 위한 완화 */
  status?: string;
  sportId?: string;
  /** 공개 여부 필터 — 서버 DTO 가 public|hidden 만 받는다 */
  visibility?: string;
  /** 제목 검색 (백엔드 title contains, insensitive — tournaments-admin.service.ts list) */
  q?: string;
  cursor?: string;
  /** 페이지 모드 — 보내면 응답 pageInfo에 total/totalPages가 채워진다(어드민 목록 표) */
  page?: number;
  limit?: number;
};

export function useV1AdminTournaments(params?: AdminTournamentListFilters, options?: { enabled?: boolean }) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournaments(params as Record<string, unknown>),
    queryFn: () => v1Get<V1AdminTournamentListPage>('/admin/tournaments', params),
    enabled: options?.enabled ?? true,
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

/**
 * 목업 대회 생성 — alpha 전용. 서버가 V1_ENABLE_MOCK_SEED 로 잠그고, 꺼져 있으면 이 조회가
 * enabled:false 를 돌려주므로 화면이 버튼째 숨긴다.
 */
export function useV1MockSeedAvailability() {
  return useQuery({
    queryKey: ['admin-mock-seed-availability'],
    // 쓸 수 있는 팀 수가 곧 만들 수 있는 대회 규모의 상한이다. 눌러 보고 400 으로 알게 되면
    // 사용자가 조건을 스스로 좁힐 수 없어서, 화면이 미리 알 수 있게 함께 받아 온다.
    queryFn: () =>
      v1Get<{ enabled: boolean; usableTeamCount: number; maxTeamCount: number; minPlayersPerTeam: number; rankedLeagueUsableTeamCount?: number; rankedLeagueMaxTeamCount?: number }>(
        '/admin/mock-seed/availability',
      ),
    staleTime: 60_000,
  });
}

export type CreateMockTournamentInput = {
  format?: 'league' | 'knockout' | 'group_knockout' | 'league_knockouts' | 'ranked_leagues' | 'staged';
  teamCount?: number;
  status?: 'open' | 'in_progress' | 'completed';
  withResults?: boolean;
  reviewReady?: boolean;
  withLineups?: boolean;
  titleSuffix?: string;
};

export type CreateMockTournamentResult = {
  tournamentId: string;
  title: string;
  format: string;
  teamCount: number;
  fixtureCount: number;
  status: string;
  reviewReady: boolean;
  route: string;
  /** 백필이 만든 V1Game 수 — 0이면 운영 콘솔이 "경기 미생성"으로 뜬다. */
  gamesCreated: number;
  /** 제출 상태로 올린 라인업 수. withLineups 를 끄면 0. */
  lineupsSubmitted: number;
  /** 이 대회에 참가한 테스트 계정 — 어떤 계정으로 로그인해야 검증할 수 있는지 알려준다. */
  teams: Array<{
    teamId: string;
    teamName: string;
    accounts: Array<{ email: string; nickname: string; role: string }>;
  }>;
};

export function useV1CreateMockTournament() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMockTournamentInput) =>
      v1Post<CreateMockTournamentResult>('/admin/mock-seed/tournaments', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-tournaments'] });
    },
  });
}

export function useV1AdminTournament(id: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournament(id),
    queryFn: () => v1Get<V1Tournament>(`/admin/tournaments/${id}`),
    enabled: !!id,
  });
}

/**
 * "출전 인원"(라인업 상한) 선택지 — 대회 생성/수정 화면이 선택된 sportId로 조회한다.
 * D-17과 같은 원칙(카탈로그 단일 출처는 서버): FUTSAL_FORMATIONS/축구 포메이션이 실제로
 * 지원하는 인원수는 서버(competition-config.presets.ts)만 알고 있으므로 프론트는 절대
 * 후보 목록을 하드코딩하지 않는다.
 */
export function useV1LineupSizeOptions(sportId: string | null) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminLineupSizeOptions(sportId ?? ''),
    queryFn: () => v1Get<V1LineupSizeOptions>('/admin/competition-configs/lineup-size-options', { sportId }),
    enabled: !!sportId,
  });
}

export function useV1CreateTournament() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateTournamentPayload) =>
      v1Post<V1Tournament>('/admin/tournaments', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
    },
  });
}

export function useV1UpdateTournament(id: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateTournamentPayload) =>
      v1Patch<V1Tournament>(`/admin/tournaments/${id}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

export function useSwitchV1AdminTournamentFormat(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { mode: TournamentSwitchMode; teamCount?: number; clearExistingBracket?: boolean }) =>
      v1Post<V1Tournament>(`/admin/tournaments/${encodeURIComponent(id)}/format-switch`, body),
    onSuccess: (updated) => {
      queryClient.setQueryData<V1Tournament>(v1Keys.adminTournament(id), updated);
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
      queryClient.invalidateQueries({ queryKey: ['stages', id] });
      queryClient.invalidateQueries({ predicate: (q) => q.queryKey.some((part) => part === id) });
    },
  });
}

/** 단계 하나의 동점 순서를 저장한다. order=null 은 대회 설정 따름. expectedRevision 은 단계 구성의 stagePlanRevision 이다. */
export function useV1SetStageTieBreakOrder(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { stageKey: string; expectedRevision: number; order: V1TournamentTieBreakOrder | null }) =>
      v1Put<{ revision: number; stageTieBreak: V1StageTieBreakView }>(
        `/admin/tournaments/${encodeURIComponent(tournamentId)}/stages/${encodeURIComponent(input.stageKey)}/tie-break-order`,
        { expectedRevision: input.expectedRevision, order: input.order },
      ),
    onSuccess: (saved) => {
      // 응답이 준 revision 과 순서를 바로 반영한다 — 다시 읽기를 기다리는 동안 이어 고른 저장이 옛 revision 으로 가지 않게.
      queryClient.setQueryData<V1Tournament>(v1Keys.adminTournament(tournamentId), (current) =>
        current ? { ...current, stagePlanRevision: saved.revision, stageTieBreak: saved.stageTieBreak } : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: ['stages', tournamentId] });
    },
  });
}

export function useV1ChangeTournamentStatus(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1ChangeTournamentStatusPayload) =>
      v1Post<V1AdminTournamentStatusChangeResult>(`/admin/tournaments/${id}/status`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

/**
 * Task 109 Track 6 — 대진표(조/픽스처) 일괄 공개. 성공 시 어드민 상세 + 공개 상세를 모두 invalidate.
 * `scheduledAt`(ISO)을 넘기면 즉시 공개하지 않고 그 시각에 공개되도록 예약한다.
 * 과거 시각은 서버가 400 `TOURNAMENT_BRACKET_PUBLISH_SCHEDULE_PAST` 로 거부한다.
 */
export function useV1PublishTournamentBracket(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars?: { scheduledAt?: string }) =>
      v1Post<V1PublishBracketResult>(
        `/admin/tournaments/${id}/publish-bracket`,
        vars?.scheduledAt ? { scheduledAt: vars.scheduledAt } : {},
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

/** 대진표 공개 취소 — 즉시 공개분과 예약분을 모두 되돌린다(비공개 전환). */
export function useV1UnpublishTournamentBracket(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<V1UnpublishBracketResult>(`/admin/tournaments/${id}/unpublish-bracket`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

export type V1AdminRegistrationsAll = {
  items: V1AdminTournamentRegistration[];
  /** 안전 상한(1,000건)에 걸려 일부만 모았을 때 true — 소비 UI는 반드시 알린다(조용한 잘림 금지). */
  truncated: boolean;
};

/**
 * 신청 목록 — 커서를 서버 상한(limit=200)씩 자동 순회해 전량을 모은다.
 * 소비처 3곳(신청 관리 탭·어워드 탭·대진 스테이징)이 전부 클라이언트에서 집계·필터하므로
 * 부분 페이지는 곧 과소 집계다 — 커서 미처리 + 기본 limit 20으로 21번째 이후 신청이
 * 화면에서 통째로 누락되고 상태 칩 카운트·대기 배너도 실제보다 적게 잡혔었다.
 */
export function useV1AdminTournamentRegistrations(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentRegistrations(tournamentId),
    queryFn: async (): Promise<V1AdminRegistrationsAll> => {
      const items: V1AdminTournamentRegistration[] = [];
      let cursor: string | undefined;
      const MAX_PAGES = 5; // 5 × 200 = 1,000건 — 대회 신청 규모(정원 기반)를 크게 웃도는 안전 상한
      // 커서 전용 API(nextCursor가 앞 페이지 응답에만 있음)라 커서 안전성을 위해 순차 조회를 유지한다.
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const res = await v1Get<V1AdminRegistrationListPage>(
          `/admin/tournaments/${tournamentId}/registrations`,
          cursor ? { limit: 200, cursor } : { limit: 200 },
        );
        items.push(...res.items);
        if (!res.pageInfo.hasNext || !res.pageInfo.nextCursor) {
          return { items, truncated: false };
        }
        cursor = res.pageInfo.nextCursor;
      }
      return { items, truncated: true };
    },
    enabled: !!tournamentId,
  });
}

export function useV1ConfirmPayment() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminConfirmPaymentPayload) =>
      v1Patch<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/confirm-payment`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

export function useV1ConfirmRegistration() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminConfirmRegistrationPayload) =>
      v1Patch<V1AdminTournamentRegistrationWithIdempotent>(
        `/admin/registrations/${registrationId}/confirm`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

export function useV1CancelRegistrationAdmin() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminCancelRegistrationPayload) =>
      v1Patch<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/cancel`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/** 취소 요청 거부(잔류) — cancel_requested 상태만 허용, cancelPreviousStatus(없으면 confirmed)로 복원 */
export function useV1RejectCancelRequest() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ registrationId }: { registrationId: string }) =>
      v1Patch<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/reject-cancel`,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

export function useV1RosterLock() {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminRosterLockPayload) =>
      v1Post<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-lock`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

export function useV1RosterUnlock() {
  const { v1Api } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (registrationId: string) =>
      v1Api<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-lock`,
        { method: 'DELETE' },
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

/** 명단 제출 마감 예외 부여 — 마감이 지나도 해당 신청 팀은 명단을 계속 수정할 수 있게 한다 */
export function useV1RosterDeadlineOverrideGrant() {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (registrationId: string) =>
      v1Post<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-deadline-override`,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

/** 명단 제출 마감 예외 해제 */
export function useV1RosterDeadlineOverrideRevoke() {
  const { v1Api } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (registrationId: string) =>
      v1Api<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-deadline-override`,
        { method: 'DELETE' },
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

/**
 * Lazy CSV export — returns a callable function rather than auto-fetching.
 * The server returns { filename, csv } (wrapped in ApiEnvelope). Callers
 * convert `csv` to a Blob and trigger a file download.
 */
export function useV1ExportRosterCsv(registrationId: string) {
  const { v1Get } = useV1DataSource();
  return useMutation({
    mutationFn: () =>
      v1Get<V1ExportRosterCsvResult>(
        `/admin/registrations/${registrationId}/players/export`,
      ),
  });
}

/** 대회(리그) 전체 명단 CSV — 팀별 export 와 같은 lazy 방식·같은 응답 형태. */
export function useV1ExportTournamentRosterCsv(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useMutation({
    mutationFn: () =>
      v1Get<V1ExportRosterCsvResult>(`/admin/tournaments/${tournamentId}/players/export`),
  });
}

/** 어드민 명단의 번호·GK 설정을 함께 저장한다. */
export function useV1AdminUpdatePlayerSettings(registrationId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, ...body }: { playerId: string; jerseyNumber: number | null; goalkeeper?: boolean }) =>
      v1Patch(`/admin/registrations/${registrationId}/players/${playerId}/settings`, body),
    onSuccess: () => invalidateRosterViews(queryClient, null, registrationId),
  });
}

/**
 * 이전 대회·리그 판정 유지(MD-QA #192 ②) — 운영자가 눌러야만 적용된다.
 * 판정과 같은 캐시를 턴다(명단·선택목록·소비자 명단).
 */
export function useV1CarryOverPlayerEligibility(registrationId?: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, sourcePlayerId }: { playerId: string; sourcePlayerId: string }) =>
      v1Post<V1TournamentPlayer>(`/admin/players/${playerId}/eligibility/carry-over`, { sourcePlayerId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === v1Keys.all[0] &&
            q.queryKey[1] === 'admin' &&
            q.queryKey[2] === 'tournaments' &&
            q.queryKey[4] === 'registrations',
        }),
        ...(registrationId ? [invalidateRosterViews(queryClient, null, registrationId)] : []),
      ]);
    },
  });
}

/** registrationId로 명단 캐시를 갱신해 자격 변경을 즉시 보여준다. */
export function useV1UpdatePlayerEligibility(registrationId?: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      playerId,
      ...body
    }: { playerId: string } & V1UpdatePlayerEligibilityPayload) =>
      v1Patch<V1TournamentPlayer>(`/admin/players/${playerId}/eligibility`, body),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === v1Keys.all[0] &&
            q.queryKey[1] === 'admin' &&
            q.queryKey[2] === 'tournaments' &&
            q.queryKey[4] === 'registrations',
        }),
        // 자격 상태도 명단·선택목록에 그대로 반영되는 값이라 add/remove 와 같은 헬퍼를 쓴다 —
        // 여기만 admin roster 키만 털면 eligible-players 와 소비자 명단 캐시가 낡는다.
        ...(registrationId ? [invalidateRosterViews(queryClient, null, registrationId)] : []),
      ]);
    },
  });
}

// ---------------------------------------------------------------------------
// Tournament — admin bracket hooks
// ---------------------------------------------------------------------------

export function useV1CreateGroup(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateGroupPayload) =>
      v1Post<V1AdminBracketGroup>(`/admin/tournaments/${tournamentId}/groups`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
    },
  });
}

export function useV1AssignGroupTeam(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateGroupTeamPayload) =>
      v1Post<V1AdminBracketGroupTeam>(`/admin/tournaments/${tournamentId}/group-teams`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
    },
  });
}

export function useV1CreateBracketBye(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: import('@/types/api').V1CreateBracketByePayload) =>
      v1Post<V1AdminBracketGroupTeam>(`/admin/tournaments/${tournamentId}/byes`, body),
    onSuccess: () => {
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) }),
        queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) }),
      ]);
    },
  });
}

export function useV1CreateFixture(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateFixturePayload) =>
      v1Post<V1CreateFixtureResponse>(`/admin/tournaments/${tournamentId}/fixtures`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

/**
 * 경기 일정·장소·대진 수정 (`PATCH /admin/fixtures/:id`) — 시작된 경기도 공식 결과가 없으면 `teamChangeReason` 과 함께
 * 팀을 바꾼다(옛 팀 기록이 지워진다). 공식 결과가 있으면 409 FIXTURE_RESULT_MUST_BE_VOIDED.
 *
 * `homeRegistrationId`/`awayRegistrationId`는 서버 계약상 `undefined`(필드 미전송) = 미변경,
 * `null` = 배정 해제(TBD로 되돌리기)로 갈린다(`UpdateFixtureDto`의 `@IsOptional()`은 null도
 * 통과시킨다). `V1UpdateFixturePayload`는 string만 허용해 "해제" 의도를 표현할 수 없으므로
 * 이 훅에서만 null을 얹어 확장한다.
 */
export function useV1UpdateFixture(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      fixtureId,
      ...body
    }: { fixtureId: string } & Omit<V1UpdateFixturePayload, 'homeRegistrationId' | 'awayRegistrationId'> & {
        homeRegistrationId?: string | null;
        awayRegistrationId?: string | null;
      }) => v1Patch<V1UpdateFixtureResult>(`/admin/fixtures/${fixtureId}`, body),
    onSuccess: (_result, variables) => {
      invalidateCompetitionFieldViews(queryClient, tournamentId);
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(variables.fixtureId) });
    },
  });
}

/** 경기 삭제 (`DELETE /admin/fixtures/:id`) — 결과 있으면 409 */
export function useV1DeleteFixture(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fixtureId: string) => v1Delete<{ deleted: boolean }>(`/admin/fixtures/${fixtureId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

/** 조 이름·진출 팀 수 수정 (`PATCH /admin/groups/:id`) */
export function useV1UpdateGroup(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, ...body }: { groupId: string; name?: string; advanceCount?: number }) =>
      v1Patch<V1AdminBracketGroup>(`/admin/groups/${groupId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: ['multi-finals', tournamentId] });
      queryClient.invalidateQueries({ queryKey: ['v1', 'public-game-records', 'schedule', tournamentId] });
      queryClient.invalidateQueries({ queryKey: ['v1', 'public-game-records', 'match', tournamentId] });
    },
  });
}

/** 조 삭제 (`DELETE /admin/groups/:id`) — 팀 배정·경기 있으면 409 */
export function useV1DeleteGroup(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (groupId: string) => v1Delete<{ deleted: boolean }>(`/admin/groups/${groupId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
    },
  });
}

/** 조 팀 배정 해제 (`DELETE /admin/group-teams/:id`) — 해당 순위 행도 정리 */
export function useV1RemoveGroupTeam(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (groupTeamId: string) => v1Delete<{ deleted: boolean }>(`/admin/group-teams/${groupTeamId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
    },
  });
}

export function useV1RecalculateStandings(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      v1Post<V1StandingsRecalculateResult>(
        `/admin/tournaments/${tournamentId}/standings/recalculate`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function fetchV1AdminBracket(tournamentId: string) {
  return v1Get<V1AdminTournamentBracket>(`/admin/tournaments/${tournamentId}/bracket`);
}

export function useV1AdminBracket(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentBracket(tournamentId),
    queryFn: () => v1Get<V1AdminTournamentBracket>(`/admin/tournaments/${tournamentId}/bracket`),
    enabled: !!tournamentId,
  });
}

// ---------------------------------------------------------------------------
// Tournament — admin announcement hooks
// ---------------------------------------------------------------------------

export function useV1AdminAnnouncements(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentAnnouncements(tournamentId),
    queryFn: () =>
      v1Get<V1AdminAnnouncementListResult>(
        `/admin/tournaments/${tournamentId}/announcements`,
      ),
    enabled: !!tournamentId,
  });
}

export function useV1CreateAnnouncement(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateAnnouncementPayload) =>
      v1Post<V1AdminTournamentAnnouncement>(
        `/admin/tournaments/${tournamentId}/announcements`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1UpdateAnnouncement(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      announcementId,
      body,
    }: {
      announcementId: string;
      body: V1UpdateAnnouncementPayload;
    }) =>
      v1Patch<V1AdminTournamentAnnouncement>(
        `/admin/announcements/${announcementId}`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1PublishAnnouncement(tournamentId?: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (announcementId: string) =>
      v1Patch<V1AdminTournamentAnnouncementWithIdempotent>(
        `/admin/announcements/${announcementId}/publish`,
      ),
    onSuccess: () => {
      if (tournamentId) {
        queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      }
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'tournaments'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'tournaments'] });
    },
  });
}

export function useV1AdminTournamentSponsors(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentSponsors(tournamentId),
    queryFn: () =>
      v1Get<V1AdminTournamentSponsorListResult>(
        `/admin/tournaments/${tournamentId}/sponsors`,
      ),
    enabled: !!tournamentId,
  });
}

export function useV1CreateTournamentSponsor(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateTournamentSponsorPayload) =>
      v1Post<V1AdminTournamentSponsor>(
        `/admin/tournaments/${tournamentId}/sponsors`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentSponsors(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1UpdateTournamentSponsor(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { sponsorId: string; body: V1UpdateTournamentSponsorPayload }) =>
      v1Patch<V1AdminTournamentSponsor>(
        `/admin/tournaments/${tournamentId}/sponsors/${input.sponsorId}`,
        input.body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentSponsors(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1DeactivateTournamentSponsor(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sponsorId: string) =>
      v1Post<V1AdminTournamentSponsor>(
        `/admin/tournaments/${tournamentId}/sponsors/${sponsorId}/deactivate`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentSponsors(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

// ── Team Invitations ──────────────────────────────────────────────────────────

/** POST /teams/:teamId/invitations — 이메일로 팀원 초대 발송 */
export function useV1DeleteAnnouncement(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (announcementId: string) =>
      v1Delete<V1DeleteAnnouncementResult>(
        `/admin/announcements/${announcementId}`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1SendTeamInvitation(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { invitedEmail: string; message?: string }) =>
      v1Post<V1SendInvitationResult>(`/teams/${teamId}/invitations`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamInvitations(teamId) });
    },
  });
}

/** GET /teams/:teamId/invitations — 팀이 보낸 pending 초대 목록 */
export function useV1TeamInvitations(teamId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.teamInvitations(teamId),
    queryFn: () => v1Get<V1TeamInvitationsPage>(`/teams/${teamId}/invitations`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
  });
}

/** POST /teams/:teamId/invitations/:invitationId/cancel — 보낸 초대 취소 */
export function useV1CancelTeamInvitation(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ invitationId }: { invitationId: string }) =>
      v1Post<V1InvitationActionResult>(`/teams/${teamId}/invitations/${invitationId}/cancel`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamInvitations(teamId) });
    },
  });
}

/** GET /me/invitations — 내가 받은 pending 초대 목록 */
export function useV1ReceivedInvitations() {
  return useQuery({
    queryKey: v1Keys.receivedInvitations(),
    queryFn: () => v1Get<V1ReceivedInvitationsPage>('/me/invitations'),
  });
}

/** POST /team-invitations/:invitationId/accept — 받은 초대 수락 */
export function useV1AcceptTeamInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ invitationId }: { invitationId: string }) =>
      v1Post<V1InvitationActionResult>(`/team-invitations/${invitationId}/accept`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.receivedInvitations() });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'teams'] });
      queryClient.invalidateQueries({ queryKey: v1Keys.teams() });
      // 서버가 그 초대의 도착 알림을 읽음 처리한다.
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
      // 홈 응답이 받은 초대 수(배너)·팀 소속·다음 경기를 싣는다.
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

/** POST /team-invitations/:invitationId/decline — 받은 초대 거절 */
export function useV1DeclineTeamInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ invitationId }: { invitationId: string }) =>
      v1Post<V1InvitationActionResult>(`/team-invitations/${invitationId}/decline`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.receivedInvitations() });
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

/** POST /teams/:teamId/invitations/batch — 이메일·닉네임 여러 명 한 번에(항목별 결과) */
export function useV1SendTeamInvitationsBatch(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { recipients: string[]; message?: string }) =>
      v1Post<V1TeamInvitationBatchResult>(`/teams/${teamId}/invitations/batch`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.teamInvitations(teamId) });
    },
  });
}

/** GET /teams/:teamId/invite-link — 지금 초대 링크(팀장·매니저) */
export function useV1TeamInviteLink(teamId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.teamInviteLink(teamId),
    queryFn: () => v1Get<V1TeamInviteLink>(`/teams/${teamId}/invite-link`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
  });
}

/** POST /teams/:teamId/invite-link(만들기 — 살아 있으면 그대로) · /reissue(이전 링크 무효) */
export function useV1WriteTeamInviteLink(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reissue, automatic }: { reissue: boolean; automatic?: boolean }) =>
      v1Post<V1TeamInviteLinkIssueResult>(`/teams/${teamId}/invite-link${reissue ? '/reissue' : ''}`, undefined, { automatic }),
    onSuccess: (link) => {
      queryClient.setQueryData<V1TeamInviteLink>(v1Keys.teamInviteLink(teamId), link);
    },
  });
}

/** GET /team-invite-links/:token — 링크 미리보기. 404·410 은 다시 물어도 같으니 재시도하지 않는다. */
export function useV1TeamInviteLinkPreview(token: string) {
  return useQuery({
    queryKey: v1Keys.teamInviteLinkPreview(token),
    queryFn: () => v1Get<V1TeamInviteLinkPreview>(`/team-invite-links/${encodeURIComponent(token)}`),
    enabled: Boolean(token),
    retry: false,
  });
}

/** POST /team-invite-links/:token/join-applications — 링크로 가입 신청(승인 대기) */
export function useV1JoinTeamByInviteLink(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      v1Post<V1TeamJoinApplicationResult>(`/team-invite-links/${encodeURIComponent(token)}/join-applications`),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: v1Keys.teamInviteLinkPreview(token) }),
        refetchTeamJoinState(queryClient, result.teamId),
      ]);
    },
  });
}

// ─── 팀원 모집 중 팀 목록 ─────────────────────────────────────────────────────

/** GET /teams/recruiting — /teams 가로 줄과 /teams/recruiting 목록. 빈 값은 쿼리에서 뺀다. */
export function useV1RecruitingTeams(query: V1RecruitingTeamsQuery, options?: QueryOptions) {
  const params = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== '')) as V1RecruitingTeamsQuery;
  return useInfiniteQuery({
    queryKey: v1Keys.teamsRecruiting(params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      v1Get<V1RecruitingTeamsPage>('/teams/recruiting', { ...params, ...(pageParam ? { cursor: pageParam } : {}) }),
    // 응답에 pageInfo 가 없으면(옛 응답·다른 목록 mock) 다음 페이지가 없는 것으로 읽는다.
    getNextPageParam: (lastPage) => (lastPage.pageInfo?.hasNext ? lastPage.pageInfo.nextCursor ?? undefined : undefined),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

// ─── 팀원 모집(운영진) ────────────────────────────────────────────────────────

/** GET /teams/:teamId/recruitment — 운영 메뉴 줄과 모집 설정 시트가 읽는 값(팀장·매니저). */
export function useV1TeamRecruitment(teamId: string, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.teamRecruitment(teamId),
    queryFn: () => v1Get<V1TeamRecruitmentManager>(`/teams/${teamId}/recruitment`),
    enabled: Boolean(teamId) && (options?.enabled ?? true),
  });
}

export type V1TeamRecruitmentAction =
  | { kind: 'start'; payload: V1SaveTeamRecruitmentPayload }
  | { kind: 'save'; payload: V1SaveTeamRecruitmentPayload }
  | { kind: 'close' };

/**
 * 모집 시작(POST)·저장(PATCH, 마감일 바꾸기 포함)·끝내기(/close). 세 가지 모두 설정 값을 그대로 돌려주므로 그 값으로
 * 시트를 바로 바꾸고, 팀 상세(모집 중 표시)와 팀 목록은 다시 읽게 한다.
 */
export function useV1TeamRecruitmentAction(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: V1TeamRecruitmentAction) => {
      const path = `/teams/${teamId}/recruitment`;
      switch (action.kind) {
        case 'start':
          return v1Post<V1TeamRecruitmentManager>(path, action.payload);
        case 'save':
          return v1Patch<V1TeamRecruitmentManager>(path, action.payload);
        case 'close':
          return v1Post<V1TeamRecruitmentManager>(`${path}/close`);
      }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(v1Keys.teamRecruitment(teamId), data);
      void queryClient.invalidateQueries({ queryKey: v1Keys.team(teamId), exact: true });
      void queryClient.invalidateQueries({ queryKey: v1Keys.teams() });
    },
    // 다른 운영진이 먼저 켜거나 끝냈으면(409) 시트가 옛 상태다 — 지금 값을 다시 읽는다.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.teamRecruitment(teamId) });
    },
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

/**
 * GET /public/integrations/kakao-maps-key — 인증 불필요. 카카오맵 JS SDK는 도메인 제한으로
 * 보호되므로 공개돼도 안전 — 지도 임베드 컴포넌트가 SDK 스크립트 로드 직전에 호출한다.
 */
export function useV1PublicKakaoMapsKey(options?: QueryOptions) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.publicKakaoMapsKey(),
    queryFn: () => v1Get<V1PublicKakaoMapsKeyResponse>('/public/integrations/kakao-maps-key'),
    staleTime: 5 * 60 * 1000,
    enabled: options?.enabled,
  });
}

/** 카카오 키워드 검색이 넘겨주는 마지막 쪽(10건씩 45쪽). 서버 DTO 의 `page` 상한과 같다. */
const PLACE_SEARCH_MAX_PAGE = 45;

/**
 * 카카오 장소 검색(서버 프록시). 입력이 비면 호출하지 않고, 입력이 바뀌는 동안은 직전 결과를
 * 유지해 목록이 깜빡이지 않게 한다. 503 PLACE_SEARCH_UNAVAILABLE(키 없음)은 재시도해도 같으므로
 * 재시도하지 않는다. 결과는 10건씩 쪽으로 받고 `fetchNextPage` 로 다음 쪽을 이어 붙인다.
 */
export function useV1PlaceSearch(query: string, options?: QueryOptions) {
  const { v1Get } = useV1DataSource();
  const trimmed = query.trim();
  return useInfiniteQuery({
    queryKey: v1Keys.placeSearch(trimmed),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      v1Get<V1PlaceSearchResponse>('/places/search', { query: trimmed, ...(pageParam > 1 ? { page: pageParam } : {}) }),
    getNextPageParam: (last, pages) => (last.hasMore && pages.length < PLACE_SEARCH_MAX_PAGE ? pages.length + 1 : undefined),
    enabled: (options?.enabled ?? true) && trimmed.length >= 1,
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
    retry: false,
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

// ─────────────────────────────────────────────────────────────────────────
// 대회 운영(tournament-ops) 셸/보드/스태프 (Task 19 — 백엔드는 Task 18)
// ─────────────────────────────────────────────────────────────────────────

/**
 * GET /tournament-ops/tournaments/:tournamentId/staff — 대회 전체 스태프 배정 목록.
 * `read` 액션은 platform_ops/tournament_director/support_readonly에게만 허용된다
 * (field_operator는 항상 field/fixture 스코프가 있어 대회 전역 리소스로는 403) — 이 응답이
 * 성공하면 셸 게이트가 여기서 내 역할을 함께 도출한다.
 */
export function useV1TournamentStaffAssignments(tournamentId: string, options?: QueryOptions) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.tournamentOperationsStaff(tournamentId),
    queryFn: () => v1Get<V1TournamentStaffListResponse>(`/tournament-ops/tournaments/${tournamentId}/staff`),
    enabled: Boolean(tournamentId) && (options?.enabled ?? true),
  });
}

/**
 * GET /tournament-ops/tournaments/:tournamentId/staff/user-search — 배정할 사람을 닉네임으로
 * 찾는다. 서버가 최소 2글자를 요구하므로(400) 그보다 짧으면 아예 호출하지 않는다. 호출
 * 빈도는 서버에서 60초 30회로 묶여 있어 호출자가 입력을 디바운스하는 것을 전제로 한다
 * (GrantStaffModal 이 250ms 디바운스). 검색 결과는 사용자 명부 일부라 캐시에 오래 남기지
 * 않는다.
 */
export function useV1TournamentStaffCandidateSearch(
  tournamentId: string,
  query: string,
  options?: QueryOptions,
) {
  const { v1Get } = useV1DataSource();
  const trimmed = query.trim();
  return useQuery({
    queryKey: v1Keys.tournamentOperationsStaffCandidates(tournamentId, trimmed),
    queryFn: () =>
      v1Get<V1TournamentStaffCandidateSearchResponse>(
        `/tournament-ops/tournaments/${tournamentId}/staff/user-search?q=${encodeURIComponent(trimmed)}`,
      ),
    enabled: Boolean(tournamentId) && trimmed.length >= 2 && (options?.enabled ?? true),
    staleTime: 30_000,
    gcTime: 60_000,
  });
}

/**
 * GET /me/tournament-staff — "내 담당 대회" (마이페이지 진입점). 서버가 이미 만료·해제된
 * 배정을 제외하고 대회 단위로 묶어서 돌려준다 — 여기서는 그대로 노출만 한다. 대부분의
 * 사용자는 스태프가 아니므로 마이홈 등 항상 렌더되는 화면에서는 `enabled`로 프로필 로딩
 * 이후에만 호출해 불필요한 401 재시도를 피한다(useV1MyTeams와 동일한 관례).
 */
export function useV1MyTournamentStaffAssignments(options?: QueryOptions) {
  const enabled = options?.enabled ?? true;
  const query = useQuery({
    queryKey: v1Keys.myTournamentStaffAssignments(),
    queryFn: () => v1Get<V1MyTournamentStaffResponse>('/me/tournament-staff'),
    enabled,
    // 관리자가 다른 세션에서 배정·해제해도 메뉴와 관리 게이트가 오래된 권한을 계속 쓰지 않는다.
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: OPERATIONS_BOARD_POLL_INTERVAL_MS,
    refetchIntervalInBackground: false,
  });
  useV1WindowFocusRefetch(query, enabled, 'always');
  return query;
}

/** GET /tournament-ops/tournaments/:tournamentId/fields — 필터 드롭다운용 필드/코트 목록. */
export function useV1TournamentFields(
  tournamentId: string,
  options?: QueryOptions & { refetchInterval?: number | false },
) {
  const { v1Get } = useV1DataSource();
  const enabled = Boolean(tournamentId) && (options?.enabled ?? true);
  const query = useQuery({
    queryKey: v1Keys.tournamentOperationsFields(tournamentId),
    queryFn: () => v1Get<V1TournamentFieldListResponse>(`/tournament-ops/tournaments/${tournamentId}/fields`),
    enabled,
    // 다른 탭에서 추가한 필드도 운영 보드의 15초 갱신 및 화면 복귀 때 함께 읽는다.
    refetchInterval: options?.refetchInterval ?? OPERATIONS_BOARD_POLL_INTERVAL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
  });
  useV1WindowFocusRefetch(query, enabled, 'always');
  return query;
}

/**
 * POST /tournament-ops/tournaments/:tournamentId/fields — 경기장(필드) 등록.
 *
 * 백엔드는 Task 18 때부터 있었지만 호출부가 없어 필드가 영원히 0건이었고, 그래서
 * 필드 담당자 배정을 끝낼 수 없었다(#373). 성공 시 목록 쿼리를 무효화해 같은 화면의
 * 선택지가 바로 채워지고 새로고침해도 서버 값이 그대로 남는다.
 *
 * 권한: 플랫폼 운영자만 통과한다(서버 authorizeFieldManagement → FIELD_MANAGEMENT_DENIED).
 * 호출하는 화면에서 역할을 먼저 가려 폼을 열 것.
 */
export function useV1CreateTournamentField(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1CreateTournamentFieldPayload) =>
      v1Post<V1TournamentField>(`/tournament-ops/tournaments/${tournamentId}/fields`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.tournamentOperationsFields(tournamentId) });
    },
  });
}

function invalidateCompetitionFieldViews(queryClient: QueryClient, competitionId: string) {
  for (const queryKey of [
    v1Keys.tournamentOperationsBoardAll(competitionId), v1Keys.tournamentOperationsFields(competitionId),
    v1Keys.adminTournamentBracket(competitionId), v1Keys.adminLeagueMatch(competitionId),
    v1Keys.tournament(competitionId), v1Keys.leagueMatch(competitionId), v1Keys.myTournamentStaffAssignments(),
    ['v1', 'public-game-records', 'schedule', competitionId],
    ['v1', 'public-game-records', 'match', competitionId],
    ['v1', 'public-game-records', 'league-fixture-record', competitionId],
  ]) void queryClient.invalidateQueries({ queryKey });
}

/** Correct a registered court's label and explicitly synchronize its assigned match names. */
export function useV1RenameTournamentField(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ fieldId, expectedVersion, name }: { fieldId: string; expectedVersion: number; name: string }) =>
      v1Patch<V1TournamentField>(`/tournament-ops/tournaments/${tournamentId}/fields/${fieldId}`,
        { expectedVersion, name, syncAssignedFixtures: true }, idempotencyInit()),
    onSuccess: () => { invalidateCompetitionFieldViews(queryClient, tournamentId); },
  });
}

/** Update a registered court's name or active status. */
export function useV1UpdateTournamentField(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      fieldId,
      expectedVersion,
      name,
      active,
      syncAssignedFixtures,
    }: {
      fieldId: string;
      expectedVersion: number;
      name?: string;
      active?: boolean;
      syncAssignedFixtures?: boolean;
    }) =>
      v1Patch<V1TournamentField>(
        `/tournament-ops/tournaments/${tournamentId}/fields/${fieldId}`,
        {
          expectedVersion,
          ...(name !== undefined ? { name } : {}),
          ...(active !== undefined ? { active } : {}),
          ...(syncAssignedFixtures !== undefined ? { syncAssignedFixtures } : {}),
        },
        idempotencyInit(),
      ),
    onSuccess: () => { invalidateCompetitionFieldViews(queryClient, tournamentId); },
  });
}

export function useV1ImportTournamentFieldPlaces(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<{ addedCount: number; existingCount: number; updatedCount: number }>(
      `/tournament-ops/tournaments/${tournamentId}/fields/import-places`, {}, idempotencyInit(),
    ),
    onSuccess: () => {
      invalidateCompetitionFieldViews(queryClient, tournamentId);
    },
  });
}

/**
 * 경기 ↔ 경기장(필드) 연결.
 *
 * 운영 콘솔·모바일 경기 시트에서 canonical TeamMatch의 필드와 장소를 함께 저장한다.
 * 관리자 경기 설정 PATCH도 같은 선택을 지원한다. 백엔드는 Task 18 때부터 있었는데 호출부가 없어서, 필드를 만들어 스태프에게
 * 배정해도 그 필드에 걸린 경기가 영원히 0건이었다 — 필드 담당자는 담당 경기를 가질 수
 * 없었고, `NO_FIELD_ASSIGNED`·`NO_STAFF_ASSIGNED` 경고는 끌 방법이 없어 운영 보드에서
 * 통째로 숨겨져 있었다(2026-08-13 alpha 실측: 픽스처 20건 전부 `fieldId=null`).
 * 필드 *생성* 호출부가 없어 같은 증상이 한 단계 위에서 났던 #373 과 같은 결함이다.
 *
 * 배정/해제는 별도 메서드다 — nullable 필드를 PATCH 하나로 다루면 "비우기"와 "안 건드림"이
 * 구분되지 않아서, 백엔드가 의도적으로 갈라 놓았다.
 *
 * 권한: 필드 *관리*(생성·수정)와 달리 플랫폼 운영자 전용이 아니다. 서버는
 * `tournament_admin` 권한으로 판정하므로 **플랫폼 운영자와 대회 디렉터**가 통과하고,
 * 필드 담당자·조회 전용은 거부된다. 호출 화면에서 역할을 먼저 가릴 것.
 *
 * 보드가 `fieldName` 을 직접 렌더하므로 성공 시 보드 쿼리도 함께 무효화한다.
 */
export function useV1AssignFixtureField(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ fixtureId, fieldId }: { fixtureId: string; fieldId: string }) =>
      v1Patch<V1TournamentFixtureFieldResult>(
        `/tournament-ops/tournaments/${tournamentId}/fixtures/${fixtureId}/field`,
        { fieldId },
        idempotencyInit(),
      ),
    onSuccess: (_result, variables) => {
      invalidateCompetitionFieldViews(queryClient, tournamentId);
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(variables.fixtureId) });
    },
  });
}

/** DELETE /tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/field — 배정 해제. */
export function useV1ClearFixtureField(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ fixtureId }: { fixtureId: string }) =>
      v1Delete<V1TournamentFixtureFieldResult>(
        `/tournament-ops/tournaments/${tournamentId}/fixtures/${fixtureId}/field`,
        undefined,
        idempotencyInit(),
      ),
    onSuccess: () => {
      invalidateCompetitionFieldViews(queryClient, tournamentId);
    },
  });
}

/** POST /tournament-ops/tournaments/:tournamentId/staff — 스태프 배정(관리자/대회 디렉터). */
export function useV1GrantTournamentStaff(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: V1GrantTournamentStaffPayload) =>
      v1Post<V1TournamentStaffAssignment>(`/tournament-ops/tournaments/${tournamentId}/staff`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.tournamentOperationsStaff(tournamentId) });
    },
  });
}

/** POST /tournament-ops/tournaments/:tournamentId/staff/:assignmentId/revoke — 스태프 배정 해제. */
export function useV1RevokeTournamentStaff(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      assignmentId,
      payload,
    }: {
      assignmentId: string;
      payload: V1RevokeTournamentStaffPayload;
    }) =>
      v1Post<V1TournamentStaffAssignment>(
        `/tournament-ops/tournaments/${tournamentId}/staff/${assignmentId}/revoke`,
        payload,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.tournamentOperationsStaff(tournamentId) });
    },
  });
}

import type {
  V1AddLeagueTeamPayload,
  V1AddLeagueTeamResult,
  V1AdminLeagueDetail,
  V1AdminLeagueListResponse,
  V1AdminLeagueStatusFilter,
  V1UpdateLeagueVisibilityResult,
  V1ChangeLeagueStatePayload,
  V1ChangeLeagueStateResult,
  V1AdminLeagueTeamsResponse,
  V1CancelLeagueFixturePayload,
  V1CancelLeagueFixtureResult,
  V1DeleteLeagueFixturePayload,
  V1DeleteLeagueFixtureResult,
  V1CreateLeaguePayload,
  V1CreateLeagueResult,
  V1GenerateLeagueFixturesPayload,
  V1GenerateLeagueFixturesResult,
  V1LeagueMatchesFilters,
  V1MyLeagueListResponse,
  V1PreviewLeagueFixturesResult,
  V1PublicLeagueDetail,
  V1PublicLeagueListResponse,
  V1LeaguePlayerRecordsResponse,
  V1LeagueStandingsResponse,
  V1RecordLeagueForfeitPayload,
  V1RecordLeagueForfeitResult,
  V1RegenerateLeagueFixturesPayload,
  V1RegenerateLeagueFixturesResult,
  V1RemoveLeagueTeamResult,
  V1UpdateLeagueFixturePayload,
  V1UpdateLeagueFixtureResult,
  V1OpenLeagueRegistrationPayload,
  V1OpenLeagueRegistrationResult,
  V1CloseLeagueRegistrationPayload,
  V1CloseLeagueRegistrationResult,
  V1UpdateLeagueEntryFeePayload,
  V1UpdateLeagueEntryFeeResult,
  V1UpdateLeagueCoverImagePayload,
  V1UpdateLeagueCoverImageResult,
  V1UpdateLeagueVenuePayload,
  V1UpdateLeagueVenueResult,

  V1CreateManualLeagueFixturePayload,
  V1CreateManualLeagueFixturesResult,
  V1AddPreviousSeasonTeamsResult,
  V1LinkNextSeasonResult,
  V1NextSeasonCandidates,
  V1UnlinkNextSeasonResult,

  V1LeagueFixture,
} from '@/types/league-match';
import type {
  V1CommitPromotionsPayload,
  V1CommitPromotionsResult,
  V1CreateLeagueSeriesPayload,
  V1LeagueSeries,
  V1LeagueSeriesDetail,
  V1LeagueSeriesListItem,
  V1PromotionPreviewResponse,
  V1SeedSeasonPayload,
  V1SeedSeasonResult,
  V1UpdateLeagueSeriesPayload,
} from '@/types/league-series';

// R5: 공개 리그 목록. team-matches의 useV1TeamMatches(filters)와 동일한 형태 --
// filters 객체 전체가 쿼리 키에 들어가 필터가 바뀌면 자동으로 새 쿼리로 취급된다.
// options?.enabled — 그룹 C(리그 발견성 감사): 홈 사이드바 위젯과 통합검색이 로그인
// 여부와 무관하게 이 훅을 쓰는데, 검색은 useV1Matches/useV1TeamMatches/useV1Teams와
// 같이 "제출된 검색어가 있을 때만" 호출해야 해서 다른 공개 목록 훅들(useV1Teams 등)과
// 동일하게 QueryOptions를 받게 확장한다.
export function useV1LeagueMatches(filters?: V1LeagueMatchesFilters, options?: QueryOptions) {
  return useQuery({
    queryKey: v1Keys.leagueMatches(filters as Record<string, unknown> | undefined),
    queryFn: () => v1Get<V1PublicLeagueListResponse>('/league-matches', filters),
    enabled: options?.enabled,
  });
}

// R4: 내 리그 — GET /league-matches/me. 로그인 전용이라 세션이 없으면 401 이 나므로
// 호출부가 enabled 로 게이팅한다(마이 화면은 이미 인증 뒤라 항상 true).
export function useV1MyLeagues(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: v1Keys.myLeagues(),
    queryFn: () => v1Get<V1MyLeagueListResponse>('/league-matches/me'),
    enabled: options?.enabled,
  });
}

/**
 * 어드민 리그 목록. q: 리그·체계 이름 부분 일치, status: 상태 칩, visibility: 공개 여부.
 * seriesId(체계 id 또는 'independent')는 API 가 계속 받지만 리그 허브 화면은 쓰지 않는다.
 */
export function useV1AdminLeagueMatchList(filters: {
  seriesId?: string;
  visibility?: 'public' | 'hidden';
  q?: string;
  status?: V1AdminLeagueStatusFilter;
  limit?: number;
} = {}) {
  const { seriesId, visibility, q, status, limit } = filters;
  return useQuery({
    queryKey: v1Keys.adminLeagueMatchList({ seriesId, visibility, q, status, limit }),
    queryFn: () =>
      v1Get<V1AdminLeagueListResponse>('/admin/league-matches', {
        ...(seriesId ? { seriesId } : {}),
        ...(visibility ? { visibility } : {}),
        ...(q ? { q } : {}),
        ...(status ? { status } : {}),
        ...(limit !== undefined ? { limit } : {}),
      }),
  });
}

export function useV1UpdateLeagueDiscipline(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // 보낸 키만 바뀐다(생략 = 유지). 출전정지 규정 두 칸은 경기가 시작되면 서버가 잠그지만 `teamFoulThreshold` 는
    // 잠기지 않는다 — 그래서 한 요청에 섞어 보내지 않고 각 카드가 자기 칸만 보낸다.
    mutationFn: (payload: { yellowAccumulationLimit?: number | null; redCardSuspensionMatches?: number | null; teamFoulThreshold?: number | null; showTeamFouls?: boolean }) =>
      v1Patch<{ leagueId: string; yellowAccumulationLimit: number | null; redCardSuspensionMatches: number | null; teamFoulThreshold: number | null; showTeamFouls: boolean }>(`/admin/league-matches/${leagueId}`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
    },
  });
}

export function useV1AdminLeagueMatch(leagueId: string) {
  return useQuery({
    queryKey: v1Keys.adminLeagueMatch(leagueId),
    queryFn: () => v1Get<V1AdminLeagueDetail>(`/admin/league-matches/${leagueId}`),
    enabled: Boolean(leagueId),
  });
}

/** 공개 여부 변경은 관리자 운영 데이터를 보존하고 공개 읽기 캐시만 다시 확인한다. */
export function useV1UpdateLeagueVisibility(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { isPublic: boolean }) =>
      v1Patch<V1UpdateLeagueVisibilityResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/visibility`,
        body,
      ),
    onSuccess: (result) => {
      const fixtureIds = queryClient
        .getQueryData<V1AdminLeagueDetail>(v1Keys.adminLeagueMatch(leagueId))
        ?.fixtures.map((fixture) => fixture.teamMatchId) ?? [];
      queryClient.setQueryData<V1AdminLeagueDetail>(v1Keys.adminLeagueMatch(leagueId), (current) =>
        current ? { ...current, isPublic: result.isPublic } : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
      queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatches() });
      queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatch(leagueId) });
      for (const fixtureId of fixtureIds) {
        queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(fixtureId) });
      }
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
      queryClient.invalidateQueries({ queryKey: ['tournament-reviews', leagueId] });
      queryClient.invalidateQueries({ queryKey: ['tournament-reviews-me', leagueId] });
      queryClient.invalidateQueries({ queryKey: v1Keys.myTournamentFixtures(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
    },
  });
}

/** 대회 공개 여부 변경 — 리그와 같은 규칙. 관리 데이터는 그대로, 공개 읽기 캐시만 다시 확인한다. */
export function useV1UpdateTournamentVisibility(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { isPublic: boolean }) =>
      v1Patch<{ tournamentId: string; isPublic: boolean }>(
        `/admin/tournaments/${encodeURIComponent(tournamentId)}/visibility`,
        body,
      ),
    onSuccess: (result) => {
      queryClient.setQueryData<V1Tournament>(v1Keys.adminTournament(tournamentId), (current) =>
        current ? { ...current, isPublic: result.isPublic } : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      // 어드민 목록은 공개 여부 필터·배지를 들고 있다 — 빈 객체 프리픽스가 모든 필터 변형을 잡는다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
      queryClient.invalidateQueries({ queryKey: ['tournament-reviews', tournamentId] });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}

export function useV1CreateLeagueMatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateLeaguePayload) => v1Post<V1CreateLeagueResult>('/admin/league-matches', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

export function useV1GenerateLeagueFixtures(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1GenerateLeagueFixturesPayload) =>
      v1Post<V1GenerateLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 리그 참가 신청을 연다 — 거울에 `status='open'` + 마감을 놓는다.
 *
 * BE 는 진작에 있었는데 **이 훅이 없어 부르는 화면이 하나도 없었다**(2026-09-04 실측:
 * `open-registration` FE 호출 0건). 그래서 리그는 신청을 열 방법이 API 직접 호출뿐이었다.
 */
export function useV1OpenLeagueRegistration(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1OpenLeagueRegistrationPayload) =>
      v1Post<V1OpenLeagueRegistrationResult>(`/admin/league-matches/${leagueId}/open-registration`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

/**
 * 리그 설정(신청 마감·참가비·대표 이미지) 변경이 비추는 화면 전부 — 어드민 상세·목록, 공개 상세(문자열 id 키는
 * `leagueMatches()` 의 빈 객체 부분일치에 안 잡혀 따로 필요), `/tournaments/:id`, 통합 목록 카드.
 */
function invalidateLeagueSurfaces(queryClient: QueryClient, leagueId: string) {
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatches() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
}

/** 리그 신청을 지금 마감한다(마감 시각을 지금으로). 다시 열기는 `useV1OpenLeagueRegistration`. */
export function useV1CloseLeagueRegistration(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CloseLeagueRegistrationPayload) =>
      v1Post<V1CloseLeagueRegistrationResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/close-registration`,
        body,
      ),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

export function useV1UpdateLeagueEntryFee(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueEntryFeePayload) =>
      v1Patch<V1UpdateLeagueEntryFeeResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/entry-fee`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

export function useV1UpdateLeagueCoverImage(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueCoverImagePayload) =>
      v1Patch<V1UpdateLeagueCoverImageResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/cover-image`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

export function useV1UpdateLeagueVenue(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueVenuePayload) =>
      v1Patch<V1UpdateLeagueVenueResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/venue`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

/**
 * 리그에 **한 경기만** 만든다(수동 대진).
 *
 * BE 는 `POST /admin/league-matches/:leagueId/fixtures/manual` 로 진작에 있었는데 **부르는
 * 화면이 없었다**(2026-09-04 실측: FE 호출 0건). 그래서 라운드로빈 일괄 생성 말고는 경기를
 * 추가할 방법이 없었다 — 우천 순연 재편성이나 대체 경기가 그래서 불가능했다.
 */
/** 경기 추가(주차 단위) — 여러 경기를 한 트랜잭션으로 만든다. 한 경기만 보내도 같은 경로다. */
export function useV1CreateManualLeagueFixtures(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: V1CreateManualLeagueFixturePayload[] | { fixtures: V1CreateManualLeagueFixturePayload[]; expectedFixtureCount: number }) =>
      v1Post<V1CreateManualLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures/manual/batch`, Array.isArray(input) ? { fixtures: input } : input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

export function useV1UpdateLeagueFixture(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1UpdateLeagueFixturePayload }) =>
      v1Patch<V1UpdateLeagueFixtureResult>(`/admin/league-matches/${leagueId}/fixtures/${teamMatchId}`, body),
    onSuccess: (_result, variables) => {
      invalidateCompetitionFieldViews(queryClient, leagueId);
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(variables.teamMatchId) });
    },
  });
}

// 경기 삭제 — 취소와 같은 후처리(리그 자동 종료 가능)라 목록 캐시까지 무효화한다.
export function useV1DeleteLeagueFixture(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1DeleteLeagueFixturePayload }) =>
      v1Post<V1DeleteLeagueFixtureResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/fixtures/${encodeURIComponent(teamMatchId)}/delete`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

// R11(C-6): 몰수패·부전승 결과 입력 — league-match-forfeit.controller.ts(레인 G 신규 파일).
export function useV1RecordLeagueForfeit(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1RecordLeagueForfeitPayload }) =>
      v1Post<V1RecordLeagueForfeitResult>(`/admin/league-matches/${leagueId}/fixtures/${teamMatchId}/forfeit`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
    },
  });
}

// R13: 참가팀 조회 — 재생성 확인 모달에서 "지금 이 팀들로 다시 만든다"를 보여주는 용도.
export function useV1AdminLeagueTeams(leagueId: string) {
  return useQuery({
    queryKey: v1Keys.adminLeagueTeams(leagueId),
    queryFn: () => v1Get<V1AdminLeagueTeamsResponse>(`/admin/league-matches/${leagueId}/teams`),
    enabled: Boolean(leagueId),
  });
}

// 그룹 B 감사 결함 1: 개설 후 참가팀 추가 — POST /admin/league-matches/:leagueId/teams.
// 로스터 화면(adminLeagueTeams)과 상세(팀 수 표시)를 함께 갱신한다.
export function useV1AddLeagueTeam(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AddLeagueTeamPayload) =>
      v1Post<V1AddLeagueTeamResult>(`/admin/league-matches/${leagueId}/teams`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueTeams(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      // 목록 화면이 "참가 팀" 수를 보여주므로 팀을 더한 뒤에도 목록을 무효화한다 —
      // 제거(useV1RemoveLeagueTeam)만 무효화하고 추가는 빼면 두 조작의 결과가 달라 보인다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/** 지난 시즌 팀 한 번에 넣기(독립 리그의 다음 시즌, 2026-11-03) — 팀 추가와 같은 화면들을 무효화한다. */
export function useV1AddPreviousSeasonTeams(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (teamIds: string[]) =>
      v1Post<V1AddPreviousSeasonTeamsResult>(`/admin/league-matches/${leagueId}/previous-season-teams`, { teamIds }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueTeams(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 이 리그(지난 리그)의 다음 시즌으로 이을 수 있는 리그 후보 — 같은 종목의 독립 리그 중 지난 시즌이 아직 없는 것(2026-11-19).
 * `enabled` 로 '기존 리그 잇기'를 열었을 때만 부른다.
 */
export function useV1NextSeasonCandidates(leagueId: string, enabled = true) {
  return useQuery({
    queryKey: v1Keys.adminLeagueNextSeasonCandidates(leagueId),
    queryFn: () => v1Get<V1NextSeasonCandidates>(`/admin/league-matches/${encodeURIComponent(leagueId)}/next-season/candidates`),
    enabled: Boolean(leagueId) && enabled,
  });
}

/** 이미 만든 리그를 이 리그의 다음 시즌으로 잇는다. 양쪽 리그의 상세·목록과 공개 안내를 다시 읽는다. */
export function useV1LinkNextSeason(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (nextLeagueId: string) =>
      v1Post<V1LinkNextSeasonResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/next-season/link`, { nextLeagueId }),
    onSuccess: (result) => {
      invalidateLeagueEverywhere(queryClient, leagueId);
      invalidateLeagueEverywhere(queryClient, result.nextSeason.leagueId);
    },
  });
}

/** 이어진 다음 시즌 연결을 푼다. 이미 옮겨 온 명단은 그대로 남는다. */
export function useV1UnlinkNextSeason(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Delete<V1UnlinkNextSeasonResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/next-season/link`),
    onSuccess: (result) => {
      invalidateLeagueEverywhere(queryClient, leagueId);
      invalidateLeagueEverywhere(queryClient, result.unlinkedLeagueId);
    },
  });
}

// 그룹 B 감사 결함 1: 개설 후 참가팀 제거 — DELETE /admin/league-matches/:leagueId/teams/:teamId.
// 이 팀이 낀 미확정 대진을 함께 취소하므로 대진 목록(adminLeagueMatch)도 무효화한다.
export function useV1RemoveLeagueTeam(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) =>
      v1Delete<V1RemoveLeagueTeamResult>(`/admin/league-matches/${leagueId}/teams/${teamId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueTeams(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

// 그룹 B 감사 결함 3: 최초 대진 생성 미리보기 — POST /admin/league-matches/:leagueId/fixtures/preview.
// DB를 바꾸지 않으므로 캐시 무효화가 필요 없다(팀 자동구성 previewTeams와 동일 관례).
export function useV1PreviewLeagueFixtures(leagueId: string) {
  return useMutation({
    mutationFn: (body: V1GenerateLeagueFixturesPayload) =>
      v1Post<V1PreviewLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures/preview`, body),
  });
}

// R12: 리그 대진 취소 — POST /admin/league-matches/:leagueId/fixtures/:teamMatchId/cancel.
export function useV1CancelLeagueFixture(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1CancelLeagueFixturePayload }) =>
      v1Post<V1CancelLeagueFixtureResult>(`/admin/league-matches/${leagueId}/fixtures/${teamMatchId}/cancel`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 리그 상태 변경(준비 중·진행 중·보류·종료) — 상태 변경 버튼 하나가 쓴다. 보류는 리그와 경기를 공개 화면에서 숨기고
 * 종료는 공개 상세·목록·홈의 상태 표시를 바꾸므로 공개 읽기 캐시까지 다시 확인한다.
 */
function invalidateLeagueEverywhere(queryClient: ReturnType<typeof useQueryClient>, leagueId: string) {
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatches() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.home() });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
}

export function useV1ChangeLeagueState(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1ChangeLeagueStatePayload) =>
      v1Post<V1ChangeLeagueStateResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/state`, body),
    onSuccess: () => invalidateLeagueEverywhere(queryClient, leagueId),
  });
}

// R13: 대진 재생성 — POST /admin/league-matches/:leagueId/fixtures/regenerate. 기존 대진 전부를
// 취소하고 새로 만들므로 fixtures 목록 캐시를 통째로 무효화한다(update-fixture와 동일하게).
export function useV1RegenerateLeagueFixtures(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1RegenerateLeagueFixturesPayload) =>
      v1Post<V1RegenerateLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures/regenerate`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}


export function useV1LeagueMatch(leagueId: string, options?: { seed?: V1PublicLeagueDetail | null }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: v1Keys.leagueMatch(leagueId),
    queryFn: () => v1Get<V1PublicLeagueDetail>(`/league-matches/${leagueId}`),
    enabled: Boolean(leagueId),
    // 리그 상세 page 가 서버에서 받은 공개 응답 — 순위표·일정이 서버 HTML 에 들어가게 첫 값으로 쓴다.
    placeholderData: options?.seed ?? undefined,
    // 진행 중·결과 대기 경기가 있거나 킥오프가 가까우면 폴링한다 — 열어 둔 화면도 종료·확정을 스스로 발견한다.
    refetchInterval: (current) => leagueFixturesPollDelay(current.state.data?.fixtures ?? []),
  });
  // 순위·개인 기록은 경기 상태를 몰라 스스로 폴링할 기준이 없다. 리그 상세가 실제로 바뀌면(확정 포함 —
  // 같은 응답이면 react-query 가 같은 참조를 돌려준다) 같이 다시 받는다.
  const fetched = query.isPlaceholderData ? undefined : query.data;
  const previous = useRef(fetched);
  useEffect(() => {
    const before = previous.current;
    previous.current = fetched;
    if (before === undefined || fetched === undefined || before === fetched) return;
    void queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatchStandings(leagueId) });
    void queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatchPlayerRecords(leagueId) });
  }, [fetched, leagueId, queryClient]);
  return query;
}

export function useV1LeagueMatchStandings(
  leagueId: string,
  options?: { seed?: V1LeagueStandingsResponse | null },
) {
  return useQuery({
    queryKey: v1Keys.leagueMatchStandings(leagueId),
    queryFn: () => v1Get<V1LeagueStandingsResponse>(`/league-matches/${leagueId}/standings`),
    enabled: Boolean(leagueId),
    placeholderData: options?.seed ?? undefined,
  });
}

export function useV1LeagueMatchPlayerRecords(leagueId: string) {
  return useQuery({
    queryKey: v1Keys.leagueMatchPlayerRecords(leagueId),
    queryFn: () => v1Get<V1LeaguePlayerRecordsResponse>(`/league-matches/${leagueId}/player-records`),
    enabled: Boolean(leagueId),
  });
}


// ── 리그 체계(시리즈) — 티어 + 시즌 + 승강 (Task 153) ────────────────────────

export function useV1AdminLeagueSeriesList() {
  return useQuery({
    queryKey: v1Keys.adminLeagueSeriesList(),
    queryFn: () => v1Get<{ items: V1LeagueSeriesListItem[] }>('/admin/league-series'),
  });
}

export function useV1AdminLeagueSeries(seriesId: string) {
  return useQuery({
    queryKey: v1Keys.adminLeagueSeries(seriesId),
    queryFn: () => v1Get<V1LeagueSeriesDetail>(`/admin/league-series/${seriesId}`),
    enabled: Boolean(seriesId),
  });
}

export function useV1CreateLeagueSeries() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateLeagueSeriesPayload) => v1Post<V1LeagueSeries>('/admin/league-series', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeriesList() });
    },
  });
}

export function useV1UpdateLeagueSeries(seriesId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueSeriesPayload) =>
      v1Patch<V1LeagueSeries>(`/admin/league-series/${seriesId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeries(seriesId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeriesList() });
    },
  });
}

/** 시즌 1 시딩 — 티어별 팀 배정은 어드민 수동이다. */
export function useV1SeedLeagueSeason(seriesId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SeedSeasonPayload) =>
      v1Post<V1SeedSeasonResult>(`/admin/league-series/${seriesId}/seasons/seed`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeries(seriesId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 승강 후보 계산 (dry-run). mutation 으로 두는 이유 — 어드민이 "계산하기"를 눌렀을 때만
 * 돌아야 하고, 화면을 열 때 자동으로 계산되면 안 된다(미확정 경기가 남아 있으면 409).
 */
export function useV1PreviewLeaguePromotions(seriesId: string) {
  return useMutation({
    mutationFn: (seasonNo: number) =>
      v1Post<V1PromotionPreviewResponse>(
        `/admin/league-series/${seriesId}/seasons/${seasonNo}/promotions/preview`,
        {},
      ),
  });
}

/** 최종 승인 — 이때 비로소 다음 시즌 리그와 참가 팀이 생긴다. */
export function useV1CommitLeaguePromotions(seriesId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ seasonNo, body }: { seasonNo: number; body: V1CommitPromotionsPayload }) =>
      v1Post<V1CommitPromotionsResult>(
        `/admin/league-series/${seriesId}/seasons/${seasonNo}/promotions/commit`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeries(seriesId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}
