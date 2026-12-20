'use client';

import { PreferredPositionPicker } from './preferred-position-picker';
import { ProfilePhotoCropper } from './profile-photo-cropper';
import { MyDissolvedTeamsSection } from './my-dissolved-teams-section';
import { ChangeEvent, FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { useBackOrigin } from '@/components/v1-ui/use-back-origin';
import { AlertTriangleIcon, ChevronLeftIcon, ChevronRightIcon, InfoCircleIcon } from '@/components/v1-ui/icons';
import { AlertBanner, Card, DatePickerTextInput, ListItem } from '@/components/v1-ui/primitives';
import { InfoDisclosure } from '@/components/v1-ui/info-disclosure';
import { onRadioGroupKeyDown, rovingTabIndexes } from '@/components/v1-ui/roving-focus';
import { useToast } from '@/components/v1-ui/toast';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useCreateCtaSpace } from '@/components/v1-ui/use-create-cta-space';
import { BellOff, Check, Lock } from 'lucide-react';
import { formatMissingProfileFields, getMissingRequiredProfileFields, hasBlockingMissingField } from '@/lib/profile-required-fields';
import { formatBirthDate, isValidBirthDateDigits, normalizeSeparatedDigits, normalizeSignupDisplayName } from '@/components/auth/signup-profile-validation';
import { PhoneVerificationCard } from '@/components/auth/phone-verification/phone-verification-card';
import { emailVerifyNudgeTarget } from './email-verify-nudge';
import { describeInvitationActionError } from './invitation-action-error';
import { useTheme } from '@/components/providers/theme-provider';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';
import { AppInstallGuideSheet } from './app-install-guide-sheet';
import { gaClick } from '@/lib/click-analytics';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { extractErrorMessage } from '@/lib/error-message';
import { reportClientError } from '@/lib/client-error-reporter';
import { clearAuthHandoffStorage } from '@/lib/auth-handoff-storage';
import { clearStoredV1Session, sanitizeRedirectPath } from '@/lib/session-storage';
import { clearV1IdentityCache } from '@/lib/query-keys';
import { emailChangePath, PROFILE_EDIT_PATH } from '@/lib/email-change-path';
import { disconnectV1Socket } from '@/lib/v1-socket';
import { isTeamOperatorRole } from '@/lib/team-role';
import type { ThemePreference } from '@/lib/theme';
import { myJoinApplicationStatusLabel, teamJoinApplicationStatusLabel, teamMemberStatusLabel, teamRoleLabel } from '@/lib/v1-status-labels';
import {
  useV1AcceptTeamInvitation,
  useV1ApproveTeamJoinApplication,
  useV1CheckNickname,
  useV1ChangeTeamMembershipRole,
  useV1DeclineTeamInvitation,
  useV1MyActivitySummary,
  useV1MyTeams,
  useV1MyTournamentStaffAssignments,
  useV1MasterRegions,
  useV1MasterSports,
  useV1MyJoinApplications,
  useV1Notifications,
  useV1Profile,
  useV1ReceivedInvitations,
  useV1RecordConsent,
  useV1RejectTeamJoinApplication,
  useV1RemoveTeamMembership,
  useV1ResolveLocation,
  useV1Reviews,
  useV1TeamJoinApplications,
  useV1TeamContactSummary,
  useV1TeamMembers,
  useV1Tournament,
  useV1PlayerCardHidden,
  useV1TournamentRealNameVisibility,
  useV1UploadImages,
  useV1UpdateMyPreferences,
  useV1UpdateMyRegion,
  useV1UpdateProfile,
  useV1UpdateRecordConsent,
  useV1UpdateMarketingConsent,
  useV1UpdatePlayerCardHidden,
  useV1PlayerCardShape,
  useV1UpdatePlayerCardShape,
  useV1UpdateTournamentRealNameVisibility,
  useV1WithdrawalRequest,
  useV1WithdrawMyJoinApplication,
} from '@/hooks/use-v1-api';
import {
  useV1AuthMe,
  useV1Settings,
  useV1UpdateSettings,
} from '@/hooks/use-v1-app-shell';
import { usePendingIds } from '@/hooks/use-pending-ids';
import { formatKstDotDate, formatKstKoreanDate, formatKstKoreanYearMonth, formatKstTime, formatMonthDay, formatTournamentDateTimeLong } from '@/lib/date-utils';
import { isV1NetworkError, v1Api, V1ApiError } from '@/lib/api-client';
import { toDistrictRegionOptions } from '@/lib/v1-regions';
import type { V1MyActivitySummary, V1MyJoinApplication, V1MyTeam, V1Profile, V1ReceivedInvitation, V1Region, V1Settings, V1Sport, V1TeamJoinApplication, V1TeamMember } from '@/types/api';
import {
  MyActivityPageView,
  MyHomePageView,
  MyPlayerCardPageView,
  MyInvitationsPageView,
  MyJoinApplicationsPageView,
  SettingsPageView,
  MyTeamsPageView,
} from './my-page';
import { ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import type { MyHomeViewModel, MyInvitationItem, MyJoinApplicationItem, MyJoinApplicationsViewModel, MyTeam, MyTeamsViewModel } from './my.types';
import { myActivitySections, myHomeModel, settingsModel } from './my.view-model';
import { RECORD_CONSENT_POLICY_HASH } from '@/lib/record-consent';
import { isNativePushAvailable, requestNativePush } from '@/lib/native-push';
import { displayInitials } from '@/lib/display-initials';
import { RecordConsentFirstAnswer } from './record-consent-first-answer';
import { ToggleStateLabel } from './toggle-state-label';
import { WithdrawalErrorCard } from './withdrawal-error-card';
import { WITHDRAWAL_GRACE_NOTICE } from './withdrawal-guidance';

type ProfileEditErrors = Partial<Record<'realName' | 'nickname' | 'phone' | 'birthDate' | 'gender' | 'profileImage' | 'form', string>>;
type DuplicateCheckState = {
  status: 'idle' | 'available' | 'taken' | 'error';
  value: string;
};

type SettingsRegionOption = {
  id: string;
  name: string;
  shortName: string;
  parentId: string;
};

type SettingsRegionGroup = {
  id: string;
  name: string;
  options: SettingsRegionOption[];
};

const SPORTS_SETTINGS_PATH = '/my/settings/sports';
const WITHDRAWAL_PUSH_CLEANUP_TIMEOUT_MS = 1_500;
const WITHDRAWAL_RECONCILIATION_TIMEOUT_MS = 1_500;

function requestWithAbortTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMessage: string,
): Promise<T> {
  const controller = new AbortController();

  return new Promise<T>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      controller.abort();
      reject(new Error(timeoutMessage));
    }, WITHDRAWAL_RECONCILIATION_TIMEOUT_MS);

    void Promise.resolve()
      .then(() => request(controller.signal))
      .then(
        (result) => {
          window.clearTimeout(timeoutId);
          resolve(result);
        },
        (error: unknown) => {
          window.clearTimeout(timeoutId);
          reject(error);
        },
      );
  });
}

function isConfirmedInactiveSession(error: unknown): boolean {
  return error instanceof V1ApiError
    && ((error.statusCode === 401 && error.code === 'UNAUTHENTICATED')
      || (error.statusCode === 403 && error.code === 'PERMISSION_DENIED'));
}

export function MyHomePageClient() {
  const profile = useV1Profile();
  const teams = useV1MyTeams();
  const notifications = useV1Notifications({ status: 'unread', limit: 1 });
  const invitations = useV1ReceivedInvitations();
  // 인증 여부는 /auth/me 가 단일 출처다(프로필 응답에는 없다). 이미 앱 전역에서 쓰는 쿼리라
  // 추가 요청이 발생하지 않는다.
  const authMe = useV1AuthMe();
  // "채팅" 바로가기 배지 — 내가 운영하는 팀들이 아직 답하지 않은 컨택 수.
  // 운영 팀이 하나도 없으면 대기 컨택이 있을 수 없다 — 요청 자체를 하지 않는다.
  const contactSummary = useV1TeamContactSummary({
    enabled: Boolean(profile.data) && (teams.data?.items ?? []).some((team) => team.role === 'owner' || team.role === 'manager'),
  });

  if (profile.isError) {
    return <ErrorState message="프로필 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void profile.refetch()} />;
  }

  // 프로필이 오기 전에는 빈 모델을 그대로 보인다.
  const me = profile.data;
  return (
    <MyHomePageView
      model={me ? {
        userId: me.userId,
        name: me.profile.nickname?.trim() || me.profile.displayName,
        profileImageUrl: me.profile.profileImageUrl ?? null,
        meta: [teams.data?.items[0]?.name, me.regionName ?? '지역 미정'].filter(Boolean).join(' · '),
        chatBadge: contactSummary.data?.pendingInbound ?? 0,
        invitationBadge: invitations.data?.items.length ?? 0,
        hasNewNotification: notificationUnreadCount(notifications.data) > 0,
        phoneVerified: authMe.data?.verification?.phoneVerified,
        emailVerifyNudgeUserId: emailVerifyNudgeTarget(authMe.data)?.userId,
      } : myHomeModel}
    />
  );
}

export function MyActivityPageClient() {
  const profile = useV1Profile();
  const summary = useV1MyActivitySummary();
  const invitations = useV1ReceivedInvitations();
  // 대부분의 사용자는 스태프가 아니다 — "대회 운영" 메뉴는 유효한 배정이 있을 때만 보인다.
  const staffAssignments = useV1MyTournamentStaffAssignments({ enabled: Boolean(profile.data) });

  if (profile.isError) {
    return <ErrorState message="프로필 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void profile.refetch()} />;
  }

  const data = summary.data;
  const manner = data?.totals.mannerScore ?? profile.data?.reputation.mannerScore;
  return (
    <MyActivityPageView
      model={{
        stats: [
          { label: '전체 활동', value: data?.totals.activityCount ?? '—', unit: data ? '회' : undefined },
          { label: '이번 달 경기', value: data?.monthly.matchCount ?? '—', unit: data ? '경기' : undefined },
          { label: '이번 달 승률', value: formatWinRate(data?.monthly.winRate) },
          // 만점을 함께 적는다 -- 선수 카드의 MAN 은 같은 후기를 100점으로 환산해 보여주므로,
          // 척도가 없으면 "94 인데 4.7" 두 숫자가 다른 사실처럼 읽힌다.
          { label: '매너 점수', value: formatScore(manner), unit: typeof manner === 'number' ? '/5' : undefined },
        ],
        sections: myActivitySections({
          userId: profile.data?.userId ?? null,
          invitationCount: invitations.data?.items.length ?? 0,
          staffTournamentCount: staffAssignments.data?.items.length ?? 0,
        }),
      }}
    />
  );
}

export function MyPlayerCardPageClient() {
  const profile = useV1Profile();

  if (profile.isError) {
    return <ErrorState message="프로필 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void profile.refetch()} />;
  }
  if (!profile.data) return <PageSkeleton variant="list" />;

  return (
    <MyPlayerCardPageView
      userId={profile.data.userId}
      name={profile.data.profile.nickname?.trim() || profile.data.profile.displayName}
      profileImageUrl={profile.data.profile.profileImageUrl ?? null}
      slot={profile.data.playerCardSlot}
    />
  );
}

export function MyTeamsPageClient() {
  const query = useV1MyTeams();

  // 로딩 중: 데이터가 아직 없는데 KPI 0/0/0 + "소속 팀이 없어요" 빈 상태를 그대로 그리면
  // 실제로 소속 팀이 없는 것처럼 보인다 — 스켈레톤으로 로딩 중임을 명시한다.
  if (query.isPending) {
    return <PageSkeleton variant="list" />;
  }

  // 에러 상태: mock 폴백 없이 에러를 명시적으로 표시한다.
  if (query.isError) {
    return <ErrorState message="팀 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} />;
  }

  const items = query.data?.items ?? [];
  const teams = items.map(toMyTeam);
  const model: MyTeamsViewModel = {
    teams,
    summary: buildTeamSummary(teams),
    dissolvedSection: <MyDissolvedTeamsSection />,
  };

  return <MyTeamsPageView model={model} />;
}

export function MyInvitationsPageClient() {
  const query = useV1ReceivedInvitations();
  const accept = useV1AcceptTeamInvitation();
  const decline = useV1DeclineTeamInvitation();
  const { confirm, ConfirmModal } = useConfirm();
  const router = useRouter();

  // 아이템별 pending — 전역 boolean이면 무관한 카드까지 잠기고, 단일 id면 두 건을
  // 연달아 처리할 때 뒤엣것이 앞엣것의 pending을 덮어쓴다(usePendingIds 주석 참조).
  const pendingInvitations = usePendingIds();
  // 실패 안내: 카드가 남는 오류는 그 카드 아래에, 이미 처리돼 카드가 사라질 오류는 목록 위 한 줄에 둔다.
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const startAction = (invitationId: string) => {
    setCardErrors(({ [invitationId]: _cleared, ...rest }) => rest);
    setNotice(null);
    pendingInvitations.start(invitationId);
  };

  const onActionError = (invitationId: string, action: 'accept' | 'decline', error: unknown) => {
    const described = describeInvitationActionError(error, action);
    if (!described) return;
    if (described.settled) {
      setNotice(described.message);
      void query.refetch();
    } else {
      setCardErrors((current) => ({ ...current, [invitationId]: described.message }));
    }
  };

  const onAccept = (invitationId: string) => {
    startAction(invitationId);
    accept.mutate({ invitationId }, {
      onSuccess: (result) => {
        if (result.teamId) {
          router.push(`/teams/${result.teamId}`);
        } else {
          void query.refetch();
        }
      },
      onError: (error) => onActionError(invitationId, 'accept', error),
      onSettled: () => pendingInvitations.finish(invitationId),
    });
  };

  const onDecline = (invitationId: string) => {
    const invitation = (query.data?.items ?? []).find((item) => item.invitationId === invitationId);
    const teamName = invitation?.team.name ?? '팀';
    confirm({
      title: '초대 거절',
      message: `${teamName}의 초대를 거절할까요?`,
      confirmLabel: '거절',
      tone: 'danger',
    }).then((ok) => {
      if (ok) {
        startAction(invitationId);
        decline.mutate({ invitationId }, {
          onError: (error) => onActionError(invitationId, 'decline', error),
          onSettled: () => pendingInvitations.finish(invitationId),
        });
      }
    });
  };

  const model = {
    invitations: (query.data?.items ?? []).map((item) => toMyInvitationItem(item, pendingInvitations.has(item.invitationId), cardErrors[item.invitationId] ?? null)),
    error: query.isError,
    notice,
    onAccept,
    onDecline,
    onRetry: () => void query.refetch(),
  };

  return (
    <>
      {ConfirmModal}
      <MyInvitationsPageView model={model} />
    </>
  );
}

export function MyJoinApplicationsPageClient() {
  const query = useV1MyJoinApplications();
  const withdraw = useV1WithdrawMyJoinApplication();
  const { confirm, ConfirmModal } = useConfirm();

  // 아이템별 취소 pending (usePendingIds 주석에 단일 id 방식의 결함 설명)
  const pendingApplications = usePendingIds();

  const onWithdraw = (applicationId: string) => {
    const application = (query.data?.items ?? []).find((item) => item.applicationId === applicationId);
    if (!application) return;
    void confirm({
      title: '가입 신청 취소',
      message: `${application.team.name}에 보낸 가입 신청을 취소할까요?`,
      confirmLabel: '신청 취소',
      tone: 'danger',
    }).then((ok) => {
      if (!ok) return;
      pendingApplications.start(applicationId);
      withdraw.mutate(
        { applicationId, teamId: application.teamId, reason: 'team_join_withdrawn_from_v1_web_my_page' },
        { onSettled: () => pendingApplications.finish(applicationId) },
      );
    });
  };

  const model: MyJoinApplicationsViewModel = {
    applications: (query.data?.items ?? []).map((item) =>
      toMyJoinApplicationItem(item, pendingApplications.has(item.applicationId)),
    ),
    loading: query.isLoading,
    error: query.isError,
    onWithdraw,
    onRetry: () => void query.refetch(),
  };

  return (
    <>
      {ConfirmModal}
      <MyJoinApplicationsPageView model={model} />
    </>
  );
}



export function ProfileEditPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const origin = useBackOrigin();
  const returnTo = origin ?? sanitizeRedirectPath(searchParams.get('returnTo')) ?? '/my';
  const profile = useV1Profile();
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef, !profile.isPending && !profile.isError && Boolean(profile.data));
  const profileAuthMe = useV1AuthMe();
  const update = useV1UpdateProfile();
  const uploadImages = useV1UploadImages();
  const checkNickname = useV1CheckNickname();
  const { confirm, ConfirmModal } = useConfirm();
  const [realName, setRealName] = useState('');
  const [nickname, setNickname] = useState('');
  const [bio, setBio] = useState('');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [birthDateDigits, setBirthDateDigits] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | ''>('');
  const [profileImageUrl, setProfileImageUrl] = useState('');
  /** 방금 고른 원본 -- 크롭 모달이 열려 있는 동안만 값이 있다. 업로드는 크롭 확인 뒤에 한다. */
  const [cropSource, setCropSource] = useState<File | null>(null);
  const [profileImageName, setProfileImageName] = useState('');
  const [uploadingProfileImage, setUploadingProfileImage] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ProfileEditErrors>({});
  const [nicknameCheck, setNicknameCheck] = useState<DuplicateCheckState>({ status: 'idle', value: '' });
  /** 번호를 바꿨을 때만 채워지는 본인인증 증명. 번호를 다시 고치면 무효가 되므로 함께 비운다. */
  const [phoneProofToken, setPhoneProofToken] = useState<string | null>(null);
  /**
   * 미인증 계정이 이 화면에서 authed 모드로 인증을 끝낸 번호.
   * public 흐름은 proofToken 만 발급하고 계정 상태는 건드리지 않아 가입 도중에만 쓸 수 있다.
   * 이미 로그인한 계정은 authed 흐름이 서버에서 phone·phoneVerifiedAt 을 직접 갱신하므로,
   * 저장 시 증명 토큰을 다시 실어 보낼 필요가 없다.
   */
  const [inlineVerifiedPhone, setInlineVerifiedPhone] = useState<string | null>(null);

  useEffect(() => {
    if (!profile.data) return;
    setRealName(profile.data.profile.realName ?? '');
    setNickname(profile.data.profile.nickname ?? '');
    setBio(profile.data.profile.bio ?? '');
    setPhoneDigits(profile.data.phone ?? '');
    setBirthDateDigits(normalizeSeparatedDigits(profile.data.profile.birthDate ?? ''));
    setGender(profile.data.profile.gender ?? '');
    setProfileImageUrl(profile.data.profile.profileImageUrl ?? '');
    setProfileImageName('');
    setNicknameCheck({ status: 'idle', value: '' });
    setPhoneProofToken(null);
    // 서버에서 다시 읽어온 번호로 폼을 맞추므로, 직전 인라인 인증 표시도 함께 정리한다
    // (authed 인증이 끝났으면 authMe 의 phoneVerified 가 이미 true 라 카드가 다시 뜨지 않는다).
    setInlineVerifiedPhone(null);
  }, [profile.data]);

  // loading/error 상태에선 테이블 기본값(desktopHead:true)을 쓰고, success 분기만 자기
  // `.tm-desktop-page-head`를 직접 그려 제너릭 데스크톱 헤더를 꺼야 한다(§1.9 표 R3,
  // my-api-clients.tsx:613 참조). Hooks 규칙 때문에 이 호출 자체는 조건부 return보다 위,
  // 매 렌더 항상 실행한다 — 값만 success 여부로 갈린다(undefined면 테이블 기본값이 그대로
  // 살아남는다, team-schedules-page.tsx의 동일 패턴 참조).
  useShellOverride({ backHref: returnTo, desktopHead: profile.isPending || profile.isError || !profile.data ? undefined : false });

  if (profile.isPending) {
    return <PageSkeleton variant="detail" />;
  }

  if (profile.isError || !profile.data) {
    return (
      <div className="tm-my-shell">
        <ErrorState
          message="프로필 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
          onRetry={() => void profile.refetch()}
        />
      </div>
    );
  }

  const originalNickname = profile.data.profile.nickname ?? '';
  const accountEmail = profile.data.email ?? '';
  const originalPhone = profile.data.phone ?? '';
  const phoneChanged = phoneDigits !== originalPhone;
  /**
   * 계정이 미인증인 게 확인된 경우에만 다르게 취급한다 — authMe 가 아직 안 왔거나 실패했을 때
   * 미인증으로 단정하면 멀쩡한 사용자의 저장까지 막힌다(서버가 최종 게이트이므로 여기선 안내만).
   */
  const accountPhoneUnverified = profileAuthMe.data?.verification?.phoneVerified === false;
  /** authed 흐름으로 방금 인증한 번호 — 서버가 phone·phoneVerifiedAt 을 이미 갱신했다. */
  const phoneVerifiedInline = inlineVerifiedPhone !== null && inlineVerifiedPhone === phoneDigits;
  const phoneNeedsProof = phoneChanged && Boolean(phoneDigits) && !phoneVerifiedInline;
  const showPhoneVerification =
    phoneDigits.length === 11 && !phoneVerifiedInline && (phoneChanged || accountPhoneUnverified);
  const normalizedNickname = nickname.trim();
  const normalizedRealName = normalizeSignupDisplayName(realName);
  const nicknameChanged = normalizedNickname !== originalNickname;
  const nicknameVerified = !nicknameChanged || (nicknameCheck.status === 'available' && nicknameCheck.value === normalizedNickname);
  const isBlocked = update.isPending || uploadingProfileImage || checkNickname.isPending || !nicknameVerified || !gender || !normalizedRealName;
  // 이메일 변경·운동 정보 화면으로 가면 이 폼에서 고친 값은 저장되지 않고 사라진다 — 저장된 값과 다른 칸이 있을 때만 먼저 묻는다.
  const storedProfile = profile.data.profile;
  const formDirty = normalizedRealName !== normalizeSignupDisplayName(storedProfile.realName ?? '')
    || bio.trim() !== (storedProfile.bio ?? '')
    || nicknameChanged
    || phoneChanged
    || birthDateDigits !== normalizeSeparatedDigits(storedProfile.birthDate ?? '')
    || gender !== (storedProfile.gender ?? '')
    || profileImageUrl !== (storedProfile.profileImageUrl ?? '');

  const runNicknameCheck = () => {
    setFieldErrors((current) => ({ ...current, nickname: undefined, form: undefined }));
    if (!nicknameChanged) {
      setNicknameCheck({ status: 'available', value: normalizedNickname });
      return;
    }
    if (normalizedNickname.length < 2) {
      setFieldErrors((current) => ({ ...current, nickname: '닉네임은 2자 이상 입력해 주세요.' }));
      setNicknameCheck({ status: 'idle', value: '' });
      return;
    }

    checkNickname.mutate(normalizedNickname, {
      onSuccess: (result) => {
        setNicknameCheck({ status: result.available ? 'available' : 'taken', value: normalizedNickname });
        setFieldErrors((current) => ({ ...current, nickname: result.available ? undefined : '이미 사용 중인 닉네임이에요.' }));
      },
      onError: () => {
        setNicknameCheck({ status: 'error', value: normalizedNickname });
        setFieldErrors((current) => ({ ...current, nickname: '확인하지 못했어요. 다시 시도해 주세요.' }));
      },
    });
  };

  const confirmLeaveDirtyForm = async (message: string) => {
    if (!formDirty) return true;
    return confirm({ title: '저장하지 않은 변경이 있어요', message, confirmLabel: '계속하기' });
  };

  const startSportsSettings = async () => {
    if (!(await confirmLeaveDirtyForm('운동 정보를 바꾸러 가면 지금 고친 내용은 저장되지 않고 사라져요. 계속할까요?'))) return;
    router.push(SPORTS_SETTINGS_PATH);
  };

  const startEmailChange = async () => {
    if (!(await confirmLeaveDirtyForm('이메일을 바꾸러 가면 지금 고친 내용은 저장되지 않고 사라져요. 계속할까요?'))) return;
    // 돌아올 때 이 화면의 `?returnTo=` 같은 쿼리까지 되살리도록 지금 주소를 그대로 싣는다.
    const query = searchParams.toString();
    router.push(emailChangePath(query ? `${PROFILE_EDIT_PATH}?${query}` : PROFILE_EDIT_PATH));
  };

  const selectProfileImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setFieldErrors((current) => ({ ...current, profileImage: undefined, form: undefined }));
    // 같은 파일을 다시 고를 수 있게 비운다 -- 크롭을 취소했다가 같은 사진을 다시 고르면
    // change 이벤트가 안 나는 문제가 있다.
    event.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setFieldErrors((current) => ({ ...current, profileImage: '이미지 파일만 선택할 수 있어요.' }));
      return;
    }

    // 용량으로 거부하지 않는다(2026-08-25 사용자 확정). 바로 올리지 않고 **크롭 모달**을
    // 먼저 띄운다(사용자 선택 A안, 2026-09-02) -- 선수 카드가 사진의 얼굴 위치를 모르는
    // 문제는 입력을 얼굴 중심 정사각으로 정규화하는 것이 유일한 근본 해결이다.
    // 크롭 결과(768² WebP/JPEG)는 2MB 를 훨씬 밑돌아 업로드 훅의 재압축을 타지 않는다.
    setCropSource(file);
  };

  const uploadCroppedProfileImage = async (file: File) => {
    setUploadingProfileImage(true);
    try {
      const result = await uploadImages.mutateAsync([file]);
      const nextUrl = result.urls[0];
      if (!nextUrl) {
        throw new Error('업로드 응답에 이미지 URL이 없어요.');
      }
      setProfileImageUrl(nextUrl);
      setProfileImageName(cropSource?.name ?? file.name);
      setCropSource(null);
    } catch (err) {
      setCropSource(null);
      setFieldErrors((current) => ({
        ...current,
        profileImage: extractErrorMessage(err, '이미지를 업로드하지 못했어요. 다시 선택해 주세요.'),
      }));
    } finally {
      setUploadingProfileImage(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldErrors({});

    // 가입(온보딩)에서 필수로 받는 값이라 프로필 수정에서도 비울 수 없다.
    if (!normalizedRealName) {
      setFieldErrors({ realName: '이름을 입력해 주세요.' });
      return;
    }

    if (normalizedNickname.length < 2) {
      setFieldErrors({ nickname: '닉네임은 2자 이상 입력해 주세요.' });
      return;
    }

    if (!nicknameVerified) {
      setFieldErrors({ nickname: '닉네임 중복 확인이 필요해요.' });
      return;
    }

    if (phoneDigits && phoneDigits.length !== 11) {
      setFieldErrors({ phone: '휴대폰 번호는 숫자 11자리로 입력해 주세요.' });
      return;
    }

    // 번호를 바꿨다면 서버가 본인인증 증명을 요구한다(가입과 동일). 저장 버튼을 눌러서야
    // 알게 되면 입력을 다 마친 뒤 되돌아가야 하므로, 아래 필드에 인증 카드를 함께 띄운다.
    if (phoneNeedsProof && !phoneProofToken) {
      setFieldErrors({ phone: '변경한 번호로 본인인증을 완료해 주세요.' });
      return;
    }

    // 미인증이라는 이유만으로 저장을 막지 않는다. 인증 도입 이전에 가입한 레거시 계정도
    // 자기 프로필은 고칠 수 있어야 한다 — 서버의 쓰기 게이트도 /me 를 열어 두고 있다.
    // 번호를 바꾸는 경우만 위에서 증명을 요구하며, 그건 서버가 최종적으로 다시 강제한다.

    if (birthDateDigits && (birthDateDigits.length !== 8 || !isValidBirthDateDigits(birthDateDigits))) {
      setFieldErrors({ birthDate: '올바른 생년월일을 입력해 주세요. (예: 1995-01-15)' });
      return;
    }

    if (!gender) {
      setFieldErrors({ gender: '성별을 선택해 주세요.' });
      return;
    }

    try {
      await update.mutateAsync({
        realName: normalizedRealName,
        nickname: normalizedNickname,
        bio: bio.trim() || null,
        // 이메일은 보내지 않는다 — 서버가 지금 이메일을 그대로 두고, 바꾸려면 새 주소 인증이 필요한 별도 화면을 거친다.
        profileImageUrl: profileImageUrl || null,
        phone: phoneDigits || null,
        // authed 인증으로 서버 번호가 이미 바뀐 경우엔 서버 기준 phoneChanged 가 false 라 증명이 필요 없다.
        phoneProofToken: phoneNeedsProof ? phoneProofToken : null,
        birthDate: birthDateDigits || null,
        gender,
      });
      router.replace(returnTo);
    } catch (nextError) {
      if (nextError instanceof V1ApiError && nextError.statusCode === 409 && (nextError.code === 'NICKNAME_CONFLICT' || nextError.code === 'PHONE_CONFLICT')) {
        setFieldErrors({
          [nextError.code === 'NICKNAME_CONFLICT' ? 'nickname' : 'phone']: nextError.code === 'NICKNAME_CONFLICT'
            ? '이미 사용 중인 닉네임이에요.'
            : '이미 가입된 휴대폰 번호예요.',
          form: '이미 가입된 정보가 있어요. 다른 정보를 사용해 주세요.',
        });
        return;
      }
      setFieldErrors({ form: extractErrorMessage(nextError, '저장하지 못했어요. 다시 시도해 주세요.') });
    }
  };
  const genderStops = rovingTabIndexes([{ selected: gender === 'male' }, { selected: gender === 'female' }]);

  return (
    <>
      {ConfirmModal}
      <form className="tm-create-shell tm-profile-edit-shell tm-my-profile-edit-desktop tm-content-enter" id="v1-profile-edit-form" onSubmit={submit}>
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={returnTo}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">프로필 수정</h1>
        </div>
        <section className="tm-my-profile-head">
          <UserAvatar imageUrl={profileImageUrl} size={72} className="tm-auth-profile-preview" />
          <div>
            <div className="tm-text-body-lg">프로필 사진</div>
            <div className="tm-text-caption" style={{ marginTop: 4 }}>매치 목록과 신청서에 함께 보여요.</div>
            <div className="tm-auth-profile-upload-body" style={{ marginTop: 12 }}>
              <label className="tm-btn tm-btn-md tm-btn-neutral">
                {uploadingProfileImage ? '올리는 중' : profileImageUrl ? '사진 변경' : '사진 선택'}
                <input className="sr-only" type="file" accept="image/*" onChange={selectProfileImage} disabled={uploadingProfileImage} />
              </label>
              {profileImageUrl ? (
                <button className="tm-btn tm-btn-md tm-btn-ghost" type="button" disabled={uploadingProfileImage} onClick={() => { setProfileImageUrl(''); setProfileImageName(''); }}>
                  제거
                </button>
              ) : null}
              <span className="tm-text-caption">{profileImageName || '이미지 1장 — 얼굴 위치를 맞춘 뒤 올려요'}</span>
            </div>
            {fieldErrors.profileImage ? <div className="tm-text-caption tm-auth-field-helper-error" style={{ marginTop: 8 }}>{fieldErrors.profileImage}</div> : null}
          </div>
        </section>
        {cropSource ? (
          <ProfilePhotoCropper
            source={cropSource}
            pending={uploadingProfileImage}
            onCancel={() => setCropSource(null)}
            onCropped={uploadCroppedProfileImage}
          />
        ) : null}
        <label className="tm-create-field">
          <span className="tm-text-label">이름</span>
          <input
            autoComplete="name"
            className={`tm-input ${fieldErrors.realName ? 'tm-auth-input-error' : ''}`}
            value={realName}
            onChange={(event) => {
              setRealName(event.target.value);
              setFieldErrors((current) => ({ ...current, realName: undefined }));
            }}
            maxLength={40}
            required
            aria-required="true"
            aria-invalid={fieldErrors.realName ? true : undefined}
            aria-describedby={fieldErrors.realName ? 'profile-realName-error' : undefined}
          />
          {fieldErrors.realName ? <span id="profile-realName-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.realName}</span> : null}
        </label>
        {/* 한 줄 소개 (Task 154 P1) -- 컬럼은 오래전부터 있었지만 저장 경로가 없어
            프로덕션 245개 프로필 중 값이 들어간 게 1건뿐이었다. 300자 상한은 공개
            프로필에서 카드 한 장에 접힘 없이 들어가는 분량 기준. */}
        <div className="tm-create-field">
          <label className="tm-text-label" htmlFor="v1-profile-bio">한 줄 소개</label>
          <textarea
            id="v1-profile-bio"
            className="tm-input"
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            maxLength={300}
            rows={3}
            placeholder="어떤 선수인지 소개해 주세요"
            style={{ resize: 'vertical', minHeight: 76 }}
            aria-describedby="v1-profile-bio-counter"
          />
          <span id="v1-profile-bio-counter" className="tm-text-caption">
            공개 프로필에 표시돼요 · {bio.length}/300
          </span>
        </div>
        <div className="tm-create-field">
          <label className="tm-text-label" htmlFor="v1-profile-nickname">닉네임</label>
          <span className="tm-auth-field-with-action">
            <input
              id="v1-profile-nickname"
              className={`tm-input ${fieldErrors.nickname ? 'tm-auth-input-error' : nicknameVerified && nicknameChanged ? 'tm-auth-input-success' : ''}`}
              value={nickname}
              onChange={(event) => {
                setNickname(event.target.value);
                setNicknameCheck({ status: 'idle', value: '' });
                setFieldErrors((current) => ({ ...current, nickname: undefined }));
              }}
              autoComplete="nickname"
              maxLength={40}
              required
              aria-invalid={fieldErrors.nickname ? true : undefined}
              aria-describedby={fieldErrors.nickname || (nicknameVerified && nicknameChanged) ? 'v1-profile-nickname-helper' : undefined}
            />
            <button className="tm-btn tm-btn-md tm-btn-neutral" disabled={checkNickname.isPending || !nicknameChanged || normalizedNickname.length < 2} onClick={runNicknameCheck} type="button" aria-label="닉네임 중복 확인">
              {checkNickname.isPending ? '확인 중' : nicknameChanged ? '중복 확인' : '변경 없음'}
            </button>
          </span>
          {fieldErrors.nickname || (nicknameVerified && nicknameChanged) ? (
            <span
              id="v1-profile-nickname-helper"
              role={fieldErrors.nickname ? 'alert' : undefined}
              className={`tm-text-caption ${fieldErrors.nickname ? 'tm-auth-field-helper-error' : 'tm-auth-field-helper-success'}`}
            >
              {fieldErrors.nickname ?? '사용 가능한 닉네임이에요.'}
            </span>
          ) : null}
        </div>
        <div className="tm-create-field">
          <label className="tm-text-label" htmlFor="v1-profile-email">이메일</label>
          <span className="tm-auth-field-with-action">
            {/* 이메일은 이 폼에서 직접 고치지 않는다 — 새 주소로 인증번호를 받아야 바뀌는 별도 화면으로 간다. */}
            <input
              id="v1-profile-email"
              className="tm-input"
              value={accountEmail}
              placeholder="등록된 이메일이 없어요"
              type="email"
              readOnly
              aria-describedby="v1-profile-email-helper"
            />
            <button className="tm-btn tm-btn-md tm-btn-neutral" onClick={() => void startEmailChange()} type="button" aria-label={accountEmail ? '이메일 변경' : '이메일 등록'}>
              {accountEmail ? '변경' : '등록'}
            </button>
          </span>
          <span id="v1-profile-email-helper" className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
            이메일을 바꾸려면 새 주소로 인증이 필요해요.
          </span>
        </div>
        <label className="tm-create-field">
          <span className="tm-text-label">휴대폰 번호</span>
          <input
            autoComplete="tel-national"
            className={`tm-input ${fieldErrors.phone ? 'tm-auth-input-error' : ''}`}
            inputMode="numeric"
            maxLength={13}
            placeholder="010-0000-0000"
            type="tel"
            value={formatPhone(phoneDigits)}
            onChange={(event) => {
              setPhoneDigits(toDigits(event.target.value, 11));
              // 번호가 바뀌면 직전 번호로 받은 증명은 더 이상 유효하지 않다.
              setPhoneProofToken(null);
              setInlineVerifiedPhone(null);
              setFieldErrors((current) => ({ ...current, phone: undefined }));
            }}
            aria-invalid={fieldErrors.phone ? true : undefined}
            aria-describedby={fieldErrors.phone ? 'profile-phone-error' : undefined}
          />
          {fieldErrors.phone ? <span id="profile-phone-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.phone}</span> : null}
          {phoneVerifiedInline ? (
            <span className="tm-text-caption tm-auth-field-helper-success">
              본인인증이 완료됐어요. 저장을 눌러 프로필을 마저 저장해 주세요.
            </span>
          ) : phoneChanged && !phoneProofToken ? (
            <span className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              번호를 바꾸면 본인인증을 다시 해야 해요.
            </span>
          ) : accountPhoneUnverified ? (
            <span className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              아직 본인인증 전이에요. 프로필 저장은 그대로 되지만, 팀·대회·채팅을 이용하려면 인증이 필요해요.
            </span>
          ) : null}
        </label>

        {/*
          번호를 바꿨거나 계정이 아직 미인증이면 이 자리에서 인증을 끝낼 수 있게 카드를 띄운다.
          미인증 계정에는 authed 흐름을 쓴다 — public(proofToken) 흐름은 가입 중에만 쓸 수 있고,
          이미 로그인한 계정의 phone·phoneVerifiedAt 을 서버가 직접 갱신해 주는 쪽이 authed 다.
          저장을 막는 장치가 아니라 인증을 여기서 끝낼 수 있게 해 주는 안내다.
        */}
        {showPhoneVerification ? (
          <PhoneVerificationCard
            mode={accountPhoneUnverified ? 'authed' : 'public'}
            phone={phoneDigits}
            onVerified={(token) => {
              if (accountPhoneUnverified) setInlineVerifiedPhone(phoneDigits);
              else setPhoneProofToken(token ?? null);
              setFieldErrors((current) => ({ ...current, phone: undefined }));
            }}
          />
        ) : null}
        <label className="tm-create-field">
          <span className="tm-text-label">생년월일</span>
          <DatePickerTextInput
            dateValue={formatBirthDate(birthDateDigits)}
            inputClassName={fieldErrors.birthDate ? 'tm-auth-input-error' : ''}
            value={formatBirthDate(birthDateDigits)}
            onTextChange={(value) => {
              setBirthDateDigits(toDigits(value, 8));
              setFieldErrors((current) => ({ ...current, birthDate: undefined }));
            }}
            onDateChange={(value) => {
              setBirthDateDigits(toDigits(value, 8));
              setFieldErrors((current) => ({ ...current, birthDate: undefined }));
            }}
            placeholder="예: 1995-01-15"
            aria-invalid={fieldErrors.birthDate ? true : undefined}
            aria-describedby={fieldErrors.birthDate ? 'profile-birthDate-error' : undefined}
          />
          {fieldErrors.birthDate ? <span id="profile-birthDate-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.birthDate}</span> : null}
        </label>
        <div className="tm-create-field">
          <span className="tm-text-label">성별</span>
          <div
            className="tm-auth-segmented"
            role="radiogroup"
            aria-label="성별"
            aria-invalid={fieldErrors.gender ? true : undefined}
            aria-describedby={fieldErrors.gender ? 'profile-gender-error' : undefined}
            onKeyDown={onRadioGroupKeyDown}
          >
            <button className={`tm-auth-segment ${gender === 'male' ? 'tm-auth-segment-active' : ''}`} type="button" role="radio" aria-checked={gender === 'male'} tabIndex={genderStops[0]} onClick={() => {
              setGender('male');
              setFieldErrors((current) => ({ ...current, gender: undefined }));
            }}>
              남
            </button>
            <button className={`tm-auth-segment ${gender === 'female' ? 'tm-auth-segment-active' : ''}`} type="button" role="radio" aria-checked={gender === 'female'} tabIndex={genderStops[1]} onClick={() => {
              setGender('female');
              setFieldErrors((current) => ({ ...current, gender: undefined }));
            }}>
              여
            </button>
          </div>
          {fieldErrors.gender ? (
            <span id="profile-gender-error" role="alert" className="tm-text-caption tm-auth-field-helper-error">{fieldErrors.gender}</span>
          ) : null}
        </div>

        {/* 지면에 색을 까므로 그 위 보조 텍스트를 함께 올린다(globals.css .tm-on-tint).
            blue50 에서 4.11:1, red50 에서 4.02:1 로 둘 다 기준 아래였다. */}
        <Card pad={16} className="tm-on-tint" style={{ marginTop: 16, background: fieldErrors.form ? 'var(--red50)' : 'var(--blue50)' }}>
          <div className="tm-text-label">{fieldErrors.form ?? '프로필 정보만 저장돼요.'}</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>
            <Link
              className="tm-auth-inline-link"
              href={SPORTS_SETTINGS_PATH}
              style={{ display: 'inline-block', padding: '13px 0', margin: '-13px 0' }}
              onClick={(event) => {
                if (!formDirty) return;
                event.preventDefault();
                void startSportsSettings();
              }}
            >
              종목·지역은 '운동 정보'에서 바꿔요<span aria-hidden="true"> ›</span>
            </Link>
          </div>
        </Card>
      </form>
      {/*
        (1) 모바일: tm-fixed-cta가 생년월일 필드를 가리지 않도록 form shell에
            padding-bottom을 safe-area 포함 계산값으로 덮어씁니다. (globals.css 참조)
        (2) 데스크톱: position:static 으로 전환해 폼 흐름 맨 끝에 위치시킵니다.
            tm-my-profile-edit-cta 데스크톱 override는 desktop/my.css에서 처리합니다.
      */}
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-my-profile-edit-cta">
        <button className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" type="submit" form="v1-profile-edit-form" disabled={isBlocked}>
          {update.isPending ? '저장 중' : '프로필 저장'}
        </button>
        {!normalizedRealName ? (
          <div className="tm-text-micro tm-auth-fixed-reason">이름을 입력해 주세요.</div>
        ) : !gender ? (
          <div className="tm-text-micro tm-auth-fixed-reason">성별을 선택해 주세요.</div>
        ) : !nicknameVerified ? (
          <div className="tm-text-micro tm-auth-fixed-reason">변경한 닉네임은 중복 확인 후 저장할 수 있어요.</div>
        ) : null}
      </div>
    </>
  );
}

export function SportsSettingsPageClient() {
  const router = useRouter();
  const profile = useV1Profile();
  const sportsQuery = useV1MasterSports();
  const regionsQuery = useV1MasterRegions();
  const updatePreferences = useV1UpdateMyPreferences();
  const sports = sportsQuery.data ?? [];
  const regionGroups = useMemo(() => toSettingsRegionGroups(regionsQuery.data ?? []), [regionsQuery.data]);
  const [selectedSports, setSelectedSports] = useState<
    Array<{
      sportId: string;
      levelId: string | null;
      // [D14] 종목별 선호 포지션(주/부). 둘 다 null 이 정상 상태다 -- 강제하지 않는다.
      preferredPosition: string | null;
      secondaryPreferredPosition: string | null;
    }>
  >([]);
  const [selectedRegionIds, setSelectedRegionIds] = useState<[string, string]>(['', '']);
  const [selectedRegionGroupIds, setSelectedRegionGroupIds] = useState<[string, string]>(['', '']);
  const [hydratedUserId, setHydratedUserId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!profile.data || hydratedUserId === profile.data.userId) return;
    setSelectedSports(
      (profile.data.sports ?? []).map((sport) => ({
        sportId: sport.sportId,
        levelId: sport.levelId,
        preferredPosition: sport.preferredPosition ?? null,
        secondaryPreferredPosition: sport.secondaryPreferredPosition ?? null,
      })),
    );
    const profileRegions = profile.data.regions ?? [];
    const primaryRegion = profileRegions.find((region) => region.primary) ?? profileRegions[0];
    const secondaryRegion = profileRegions.find((region) => region.regionId !== primaryRegion?.regionId);
    setSelectedRegionIds([primaryRegion?.regionId ?? '', secondaryRegion?.regionId ?? '']);
    setSelectedRegionGroupIds([
      findSettingsRegionGroupId(regionGroups, primaryRegion?.regionId) ?? '',
      findSettingsRegionGroupId(regionGroups, secondaryRegion?.regionId) ?? '',
    ]);
    setHydratedUserId(profile.data.userId);
  }, [hydratedUserId, profile.data, regionGroups]);

  useEffect(() => {
    if (regionGroups.length === 0) return;
    setSelectedRegionGroupIds((current) => [
      current[0] || findSettingsRegionGroupId(regionGroups, selectedRegionIds[0]) || '',
      current[1] || findSettingsRegionGroupId(regionGroups, selectedRegionIds[1]) || '',
    ]);
  }, [regionGroups, selectedRegionIds]);

  const toggleSport = (sportId: string) => {
    setSelectedSports((current) => {
      const exists = current.some((sport) => sport.sportId === sportId);
      return exists
        ? current.filter((sport) => sport.sportId !== sportId)
        : [...current, { sportId, levelId: null, preferredPosition: null, secondaryPreferredPosition: null }];
    });
  };

  const setSportLevel = (sportId: string, levelId: string) => {
    setSelectedSports((current) => current.map((sport) => (sport.sportId === sportId ? { ...sport, levelId } : sport)));
  };

  const setSportPositions = (sportId: string, next: { primary: string | null; secondary: string | null }) => {
    setSelectedSports((current) =>
      current.map((sport) =>
        sport.sportId === sportId
          ? { ...sport, preferredPosition: next.primary, secondaryPreferredPosition: next.secondary }
          : sport,
      ),
    );
  };

  const missingLevels = selectedSports.some((sport) => !sport.levelId);
  const selectedRegionPayload = selectedRegionIds
    .filter((regionId, index, self) => regionId && self.indexOf(regionId) === index)
    .map((regionId, index) => ({ regionId, primary: index === 0 }));
  const setRegionGroup = (slot: 0 | 1, groupId: string) => {
    setSelectedRegionGroupIds((current) => {
      const next: [string, string] = [...current];
      next[slot] = groupId;
      return next;
    });
    setSelectedRegionIds((current) => {
      const next: [string, string] = [...current];
      next[slot] = '';
      return next;
    });
  };
  const setRegion = (slot: 0 | 1, regionId: string) => {
    setSelectedRegionIds((current) => {
      const next: [string, string] = [...current];
      next[slot] = regionId;
      return next;
    });
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    if (missingLevels) {
      setMessage('선택한 종목의 난이도를 모두 선택해 주세요.');
      return;
    }

    try {
      await updatePreferences.mutateAsync({
        sports: selectedSports,
        regions: selectedRegionPayload,
      });
      router.replace('/my');
    } catch (error) {
      setMessage(extractErrorMessage(error, '운동 정보 저장에 실패했어요.'));
    }
  };

  return (
    <>
      <form className="tm-create-shell tm-profile-edit-shell tm-my-sports-desktop tm-content-enter" id="v1-sports-settings-form" onSubmit={submit}>
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">운동 정보</h1>
        </div>
        <Card pad={16}>
          <div className="tm-text-body-lg">운동 종목</div>
          <div className="tm-auth-sport-grid" style={{ marginTop: 12 }}>
            {sports.map((sport) => {
              const selected = selectedSports.some((item) => item.sportId === sport.id);
              return (
                <button
                  className={`tm-card tm-auth-option-card ${selected ? 'tm-auth-option-selected' : ''}`}
                  key={sport.id}
                  onClick={() => toggleSport(sport.id)}
                  type="button"
                  aria-pressed={selected}
                >
                  <div className="tm-text-body-lg">{sport.name}</div>
                  <div className="tm-text-caption" aria-hidden="true">{selected ? '선택됨' : ''}</div>
                </button>
              );
            })}
          </div>
        </Card>

        {selectedSports.length > 0 ? (
          <Card pad={16}>
            <div className="tm-text-body-lg">난이도</div>
            <div className="tm-text-caption" style={{ marginTop: 4 }}>선택한 종목마다 현재 실력에 가까운 난이도를 선택해 주세요.</div>
            <div className="tm-auth-stack" style={{ marginTop: 16 }}>
              {selectedSports.map(({ sportId, levelId, preferredPosition, secondaryPreferredPosition }) => {
                const sport = sports.find((candidate) => candidate.id === sportId);
                if (!sport) return null;
                // [D14] 그 종목의 자리 목록은 **서버가 준다**(프리셋이 단일 출처).
                // 목록이 비면 포지션 개념이 없는 종목(러닝·수영)이라 피커가 스스로
                // 아무것도 렌더하지 않는다 -- 빈 코트를 보여주지 않는다.
                // [D14] **선택지는 마스터에서 읽는다.** 예전엔 저장된 프로필에서 읽었는데,
                // 방금 고른 종목은 아직 저장 전이라 목록이 비어 **포지션 UI 가 아예 안 떴다**
                // (alpha 실측에서 드러났다 -- 정적으로는 연결이 전부 맞아 보인다).
                //
                // 원칙: **"무엇을 고를 수 있는가"는 마스터 / "무엇을 골랐는가"는 프로필.**
                const positionOptions = sport.positionOptions ?? [];
                const positionFormations = sport.positionFormations ?? [];
                return (
                  <div key={sportId}>
                    <SportLevelPicker levelId={levelId} onSelect={(nextLevelId) => setSportLevel(sportId, nextLevelId)} sport={sport} />
                    {positionOptions.length > 0 ? (
                      <div style={{ marginTop: 20 }}>
                        {/* 이 종목 한정으로 등장하는 [D14] 위젯이 바로 위 "난이도" 섹션의 하위
                            요소처럼 보였다 — 자체 제목이 없어 사용자가 난이도 선택 UI의 일부로
                            오인했다(실사고). 이 선택이 실제로 무엇에 쓰이는지(전 대회·리그 자동
                            적용, 기록·선수 카드 반영)도 위젯 자체 캡션(조작법만 설명)엔 없어 여기서
                            보강한다. */}
                        <div className="tm-text-body-lg">선호 포지션</div>
                        <div className="tm-text-caption" style={{ marginTop: 4 }}>
                          선택하면 이 종목의 모든 대회·리그에 자동 적용돼요. 경기 기록과 선수 카드에도 반영돼요.
                        </div>
                        <div style={{ marginTop: 12 }}>
                          <PreferredPositionPicker
                            formations={positionFormations}
                            onChange={(next) => setSportPositions(sportId, next)}
                            options={positionOptions}
                            primary={preferredPosition}
                            secondary={secondaryPreferredPosition}
                            sportName={sport.name}
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>
        ) : null}

        <Card pad={16}>
          <div className="tm-text-body-lg">기본 활동 지역</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>최대 2개까지 골라요.</div>
          <SettingsRegionSlot
            groupId={selectedRegionGroupIds[0]}
            groups={regionGroups}
            label="기본 활동 지역 1"
            onGroupChange={(groupId) => setRegionGroup(0, groupId)}
            onRegionChange={(regionId) => setRegion(0, regionId)}
            regionId={selectedRegionIds[0]}
            unavailableRegionId={selectedRegionIds[1]}
          />
          <SettingsRegionSlot
            groupId={selectedRegionGroupIds[1]}
            groups={regionGroups}
            label="기본 활동 지역 2"
            onGroupChange={(groupId) => setRegionGroup(1, groupId)}
            onRegionChange={(regionId) => setRegion(1, regionId)}
            regionId={selectedRegionIds[1]}
            unavailableRegionId={selectedRegionIds[0]}
          />
        </Card>

        <Card pad={16} className="tm-on-tint" style={{ marginTop: 16, background: message?.includes('실패') || message?.includes('선택해') ? 'var(--red50)' : 'var(--blue50)' }}>
          <div className="tm-text-label">{message ?? '운동 정보만 별도로 저장돼요.'}</div>
        </Card>
      </form>
      <div className="tm-fixed-cta tm-my-sports-cta">
        <button className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" type="submit" form="v1-sports-settings-form" disabled={updatePreferences.isPending}>
          {updatePreferences.isPending ? '저장 중' : '운동 정보 저장'}
        </button>
      </div>
    </>
  );
}

function SportLevelPicker({
  levelId,
  onSelect,
  sport,
}: {
  levelId: string | null;
  onSelect: (levelId: string) => void;
  sport: V1Sport;
}) {
  return (
    <div className="tm-profile-level-panel">
      <div className="tm-text-label">{sport.name}</div>
      <div className="tm-auth-chip-wrap" style={{ marginTop: 12 }}>
        {sport.levels.map((level) => (
          <button className={`tm-chip ${levelId === level.id ? 'tm-chip-active' : ''}`} key={level.id} onClick={() => onSelect(level.id)} type="button" aria-pressed={levelId === level.id}>
            {level.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function SettingsRegionSlot({
  groupId,
  groups,
  label,
  onGroupChange,
  onRegionChange,
  regionId,
  unavailableRegionId,
}: {
  groupId: string;
  groups: SettingsRegionGroup[];
  label: string;
  onGroupChange: (groupId: string) => void;
  onRegionChange: (regionId: string) => void;
  regionId: string;
  unavailableRegionId: string;
}) {
  const selectedGroup = groups.find((group) => group.id === groupId) ?? null;

  return (
    <div className="tm-create-field" style={{ marginTop: 16 }}>
      <div className="tm-text-label">{label}</div>
      <div className="tm-create-two-col" style={{ marginTop: 8 }}>
        <label>
          <span className="sr-only">{label} 시/도</span>
          <select className="tm-input" value={groupId} onChange={(event) => onGroupChange(event.target.value)}>
            <option value="">시/도 선택</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>{group.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{label} 상세 지역</span>
          <select className="tm-input" value={regionId} onChange={(event) => onRegionChange(event.target.value)} disabled={!selectedGroup}>
            <option value="">상세 지역 선택</option>
            {(selectedGroup?.options ?? []).map((region) => (
              <option key={region.id} value={region.id} disabled={region.id === unavailableRegionId}>{region.shortName}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function toSettingsRegionGroups(regions: V1Region[]): SettingsRegionGroup[] {
  const parents = regions.filter((region) => region.level === 1 || !region.parentId);
  const childrenByParentId = new Map<string, V1Region[]>();

  regions.forEach((region) => {
    if (region.level !== 2 || !region.parentId) return;
    const current = childrenByParentId.get(region.parentId) ?? [];
    current.push(region);
    childrenByParentId.set(region.parentId, current);
  });

  return parents.map((parent) => ({
    id: parent.id,
    name: parent.name,
    options: [
      {
        id: parent.id,
        name: `${parent.name} 전체`,
        shortName: '전체',
        parentId: parent.id,
      },
      ...(childrenByParentId.get(parent.id) ?? []).map((child) => ({
        id: child.id,
        name: `${parent.name} ${child.name}`,
        shortName: child.name,
        parentId: parent.id,
      })),
    ],
  }));
}

function findSettingsRegionGroupId(groups: SettingsRegionGroup[], regionId: string | null | undefined) {
  if (!regionId) return null;
  return groups.find((group) => group.options.some((option) => option.id === regionId))?.id ?? null;
}

function formatLoginMethods(providers: string[]) {
  if (providers.length === 0) return '확인 안 됨';

  const labels = providers.map(formatLoginProvider);

  return labels.join(', ');
}

function formatLoginProvider(provider: string | null | undefined) {
  if (provider === 'kakao') return '카카오 로그인';
  if (provider === 'email') return '이메일 로그인';
  if (provider === 'naver') return '네이버 로그인';
  if (provider === 'apple') return 'Apple 로그인';
  return provider ?? null;
}

function formatAccountEmail(email: string | null, providers: string[]) {
  if (email) return email;
  if (providers.includes('kakao')) return '카카오 계정 이메일 미제공';
  if (providers.includes('apple')) return 'Apple 계정 이메일 미제공';
  return '등록 안 됨';
}

function formatPasswordAvailability(hasPassword: boolean | undefined, providers: string[]) {
  if (hasPassword) return '이메일 계정에서 관리';
  if (providers.includes('kakao')) return '카카오 계정으로 로그인 중';
  if (providers.includes('apple')) return 'Apple 계정으로 로그인 중';
  return '비밀번호 없음';
}

export function SettingsPageClient() {
  const settings = useV1Settings();
  // 계정 설정 응답에는 인증 여부가 없다 — 인증 상태의 단일 출처는 /auth/me 다.
  const authMe = useV1AuthMe();

  if (settings.isError) {
    return <ErrorState message="설정 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void settings.refetch()} />;
  }

  const account = settings.data
    ? {
        loginMethod: formatLoginMethods(settings.data.account.providers),
        email: formatAccountEmail(settings.data.account.email, settings.data.account.providers),
        phone: settings.data.account.phone ?? '등록 안 됨',
        phoneVerified: authMe.data?.verification?.phoneVerified,
        password: formatPasswordAvailability(settings.data.account.hasPassword, settings.data.account.providers),
        canRequestPasswordChange: Boolean(settings.data.account.hasPassword),
      }
    : undefined;

  return <SettingsPageView model={{ ...settingsModel, account }} />;
}

type LocationStatus = 'idle' | 'requesting' | 'matched' | 'denied' | 'unsupported' | 'unmatched' | 'saved';

export function LocationSettingsPageClient() {
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef);
  const profile = useV1Profile();
  const regionsQuery = useV1MasterRegions();
  const resolveLocation = useV1ResolveLocation();
  const updateRegion = useV1UpdateMyRegion();
  const regions = toDistrictRegionOptions(regionsQuery.data ?? []);
  const [selectedRegionId, setSelectedRegionId] = useState('');
  const [matchedLabel, setMatchedLabel] = useState<string | null>(null);
  const [status, setStatus] = useState<LocationStatus>('idle');
  const [message, setMessage] = useState('');

  const requestCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unsupported');
      setMessage('이 브라우저에서는 위치를 확인할 수 없어요. 아래에서 지역을 직접 선택해 주세요.');
      return;
    }

    setStatus('requesting');
    setMessage('현재 위치를 확인하고 있어요.');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolveLocation.mutate(
          {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            locationConsentAccepted: true,
          },
          {
            onSuccess: (result) => {
              if (!result.region?.id) {
                setStatus('unmatched');
                setMessage('현재 위치에 맞는 지역을 찾지 못했어요. 아래에서 직접 선택해 주세요.');
                return;
              }

              const label = result.region.parent?.name ? `${result.region.parent.name} ${result.region.name}` : result.region.name;
              setSelectedRegionId(result.region.id);
              setMatchedLabel(label);
              setStatus('matched');
              setMessage(`${label} 지역으로 확인됐어요. 저장하면 팀 목록의 '내 지역'과 팀 만들기 기본 지역으로 사용돼요.`);
            },
            onError: () => {
              setStatus('unmatched');
              setMessage('현재 위치로 지역을 찾지 못했어요. 아래에서 직접 선택해 주세요.');
            },
          },
        );
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          setStatus('denied');
          setMessage('위치 접근이 거부됐어요. 아래에서 지역을 직접 선택해 주세요.');
          return;
        }
        setStatus('unmatched');
        setMessage(
          error.code === error.TIMEOUT
            ? '위치 확인 시간이 초과됐어요. 다시 시도하거나 아래에서 지역을 직접 선택해 주세요.'
            : '현재 위치를 확인할 수 없어요. 아래에서 지역을 직접 선택해 주세요.',
        );
      },
      { enableHighAccuracy: false, maximumAge: 300000, timeout: 8000 },
    );
  };

  const save = () => {
    if (!selectedRegionId) return;
    updateRegion.mutate(
      { regionId: selectedRegionId },
      {
        onSuccess: (result) => {
          setStatus('saved');
          setMatchedLabel(result.region.name);
          setMessage(`${result.region.name} 지역을 추천 기준으로 저장했어요.`);
        },
        onError: (error) => {
          setStatus('unmatched');
          setMessage(extractErrorMessage(error, '활동 지역 저장에 실패했어요.'));
        },
      },
    );
  };

  return (
    <>
      <div className="tm-my-shell tm-my-fixed-cta-shell tm-content-enter">
        <div className="tm-my-location-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">위치 및 활동 지역</h1>
          </div>
          <Card pad={16}>
            <div className="tm-text-label">현재 활동 지역</div>
            <div className="tm-text-heading" style={{ marginTop: 8 }}>{profile.data?.regionName ?? '지역 미설정'}</div>
            <div className="tm-text-caption" style={{ marginTop: 8 }}>
              팀 찾기·만들기에 쓰여요.
            </div>
          </Card>

          <Card pad={16}>
            <div className="tm-text-body-lg">현재 위치로 찾기</div>
            <div className="tm-text-caption" style={{ marginTop: 4 }}>
              <InfoDisclosure lead="좌표는 한 번만 보내고 저장하지 않아요">
                버튼을 누르면 현재 좌표를 지역 확인 목적으로 팀밋 서버와 카카오에 1회 전송해요.
                좌표 자체는 저장하지 않아요.
              </InfoDisclosure>
            </div>
            <button className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" style={{ marginTop: 12 }} type="button" onClick={requestCurrentLocation} disabled={status === 'requesting' || resolveLocation.isPending}>
              {status === 'requesting' || resolveLocation.isPending ? '현재 위치 확인 중' : '현재 위치로 지역 찾기'}
            </button>
          </Card>

          <label className="tm-create-field">
            <span className="tm-text-label">활동 지역 직접 선택</span>
            <select className="tm-input" value={selectedRegionId} onChange={(event) => {
              setSelectedRegionId(event.target.value);
              setMatchedLabel(regions.find((region) => region.id === event.target.value)?.name ?? null);
              setStatus('idle');
              setMessage("선택한 지역을 저장하면 팀 목록의 '내 지역'과 팀 만들기 기본 지역으로 사용돼요.");
            }}>
              <option value="">시/군/구 선택</option>
              {regions.map((region) => (
                <option key={region.id} value={region.id}>{region.name}</option>
              ))}
            </select>
          </label>

          <Card pad={16} className="tm-on-tint" style={{ background: status === 'denied' || status === 'unsupported' || status === 'unmatched' ? 'var(--red50)' : 'var(--blue50)' }}>
            <div className="tm-text-label">{matchedLabel ?? '지역을 선택해 주세요'}</div>
            {message ? <div className="tm-text-caption" style={{ marginTop: 4 }}>{message}</div> : null}
          </Card>
        </div>
      </div>
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-my-location-cta">
        <button className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" type="button" disabled={!selectedRegionId || updateRegion.isPending} onClick={save}>
          {updateRegion.isPending ? '저장 중' : '활동 지역 저장'}
        </button>
      </div>
    </>
  );
}

export function NotificationSettingsPageClient() {
  const idBase = useId();
  const settings = useV1Settings();
  const update = useV1UpdateSettings();
  const updateMarketing = useV1UpdateMarketingConsent();
  const reconfirmNotice = useSearchParams().get('notice') === 'marketing-reconfirm';
  const { showToast, hideToast, toast } = useToast();
  const [marketingError, setMarketingError] = useState<string | null>(null);
  const pushRegistration = useV1PushRegistration();
  const [toggleError, setToggleError] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [recoveredNativeSubscription, setRecoveredNativeSubscription] = useState<boolean | null>(null);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  // The hook reports 'unsupported' until its mount effect has read the browser, so "this browser cannot
  // receive push" is only true once that effect has run. Both effects flush in one commit and batch.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const nativePushAvailable = isNativePushAvailable();

  // loading/error 상태에선 테이블 기본값(desktopHead:true)을 쓰고, success 분기만 자기
  // `.tm-desktop-page-head`를 직접 그려 제너릭 데스크톱 헤더를 꺼야 한다(§1.9 표 R3,
  // my-api-clients.tsx:1479 참조). Hooks 규칙 때문에 이 호출 자체는 조건부 return보다 위,
  // 매 렌더 항상 실행한다.
  useShellOverride({ desktopHead: settings.isError || settings.isLoading || !settings.data ? undefined : false });

  // #12: 설정 로드 실패 시 에러 상태를 명시적으로 표시한다.
  if (settings.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="알림 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void settings.refetch()} />
      </div>
    );
  }

  // (원래 이 자리에 동일 조건의 loading 분기가 중복 정의돼 있었다 — 첫 분기가 이미 처리하므로
  // 두 번째는 도달 불가능한 dead code였다. AppChrome 제거 작업으로 이 블록을 다시 쓰는
  // 김에 함께 정리한다, 전역 지침 1.)
  if (settings.isLoading || !settings.data) {
    return (
      <div className="tm-my-shell">
        <p className="sr-only" role="status">알림 설정을 불러오는 중이에요.</p>
        <PageSkeleton variant="list" />
      </div>
    );
  }

  const notifications = settings.data?.notifications;
  const deviceSubscribed = recoveredNativeSubscription ?? pushRegistration.isSubscribed;
  const pushBlocked = pushRegistration.permission === 'denied' && !deviceSubscribed;
  // The server says no push channel exists for the account; a device switched on in this session counts too.
  const alimtalk = settings.data.alimtalk;
  const alimtalkPhone = alimtalk.available && !alimtalk.hasPushDevice && !deviceSubscribed ? alimtalk.maskedPhone : null;

  // 켜는 중에는 토글을 미리 ON 위치로 옮긴다 — 권한 팝업·서비스워커 활성화·서버 저장까지 수 초가 걸려서,
  // 그동안 토글이 그대로면 눌리지 않은 줄 알고 다시 누르게 된다. 다만 '켜짐'이라고 단정하지는 않고
  // 라벨로 진행 중임을 밝힌다 — 실패하면 되돌아간다.
  const recovering = pushBlocked && nativePushAvailable;
  // 휴대폰 설정 화면을 열 수 없는 웹에서는 브라우저 사이트 설정이 유일한 해제 경로다.
  const pushUnblockable = pushBlocked && !nativePushAvailable;
  const showAsOn = deviceSubscribed || pushRegistration.isPending;
  const pushCaptionId = `${idBase}-push-caption`;
  const pushBlockedHintId = `${idBase}-push-blocked`;
  const pushSupported = pushRegistration.permission !== 'unsupported';
  const browserPushUnsupported = mounted && !nativePushAvailable && !pushSupported;
  const pendingKeys = new Set<string>(update.isPending ? Object.keys(update.variables?.notifications ?? {}) : []);

  const togglePush = async () => {
    setPushError(null);
    setRecoveredNativeSubscription(null);
    if (deviceSubscribed) {
      const unsubscribed = await pushRegistration.unsubscribe();
      if (!unsubscribed) {
        setPushError('푸시 알림 해제를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
      return;
    }
    const subscribed = await pushRegistration.subscribe();
    if (!subscribed) {
      // 권한은 방금 뜬 팝업의 결과라 클릭 시점 렌더의 pushRegistration.permission은 아직 옛 값이다.
      // 이 블록은 푸시 지원 환경에서만 도달하므로 Notification을 직접 읽는 편이 정확하다.
      const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied';
      setPushError(
        denied
          ? '기기 또는 브라우저에서 알림이 차단돼 있어요. 알림 설정에서 허용한 뒤 다시 시도해 주세요.'
          : '지금은 푸시 알림을 켤 수 없어요. 잠시 후 다시 시도해 주세요.',
      );
    }
  };
  const openNativeNotificationSettings = async () => {
    setPushError(null);
    try {
      const result = await requestNativePush('open-notification-settings');
      setRecoveredNativeSubscription(result.subscribed);
      if (!result.subscribed) {
        setPushError('휴대폰 설정에서 Teameet 알림을 허용한 뒤 다시 시도해 주세요.');
      }
    } catch {
      setPushError('기기 알림 설정을 열지 못했어요. 휴대폰 설정에서 Teameet 알림을 직접 허용해 주세요.');
    }
  };
  const items = [
    {
      key: 'games',
      keys: ['matchEnabled', 'teamMatchEnabled', 'activityEnabled'],
      label: '경기·대회',
      sub: '개인 경기, 팀매치, 대회 일정과 결과',
    },
    { key: 'teams', keys: ['teamEnabled'], label: '팀 활동', sub: '가입 신청과 팀 운영 소식' },
    { key: 'chat', keys: ['chatEnabled'], label: '채팅', sub: '참여 중인 경기와 팀의 새 메시지' },
    { key: 'notices', keys: ['noticeEnabled'], label: '서비스 공지', sub: '서비스 운영 공지와 필수 안내' },
  ] as const;

  const toggle = (keys: readonly (keyof V1Settings['notifications'])[]) => {
    if (!notifications) return;
    const enabled = keys.every((key) => notifications[key]);
    const nextNotifications = Object.fromEntries(keys.map((key) => [key, !enabled])) as Partial<
      V1Settings['notifications']
    >;
    setToggleError(false);
    update.mutate(
      { notifications: nextNotifications },
      {
        onError: () => {
          setToggleError(true);
          window.setTimeout(() => setToggleError(false), 3000);
        },
      },
    );
  };

  const marketing = settings.data.marketingConsent;
  // A flag without a consent record is not consent (senders skip it), so it shows as off.
  const marketingOn = marketing.marketingEnabled && marketing.consentedAt !== null;
  // Ad pushes only reach devices with push on; the consent record stays as the reader set it. The hook reports
  // "not subscribed" until the device answers, so the note waits for the real state instead of flashing.
  const deviceStateKnown = recoveredNativeSubscription !== null || pushRegistration.isSubscriptionKnown;
  const marketingPushOff = marketingOn && pushSupported && deviceStateKnown && !deviceSubscribed;
  const marketingNoteId = `${idBase}-marketing-note`;
  const consentDate = formatKstKoreanDate(marketing.consentedAt);
  const consentWhere = marketing.source === 'signup' ? '가입할 때' : '알림 설정에서';
  const showReconfirm = reconfirmNotice && marketingOn;
  const toggleMarketing = () => {
    setMarketingError(null);
    hideToast();
    updateMarketing.mutate(!marketingOn, {
      onSuccess: (result) => {
        const processed = `${formatKstDotDate(result.processedAt)} ${formatKstTime(result.processedAt)}`;
        showToast(`${result.marketingEnabled ? '광고 알림을 켰어요' : '광고 알림을 껐어요'} · 팀밋 · ${processed} 처리`);
      },
      onError: (error) => setMarketingError(extractErrorMessage(error, '광고성 정보 수신 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')),
    });
  };

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">알림 설정</h1>
          </div>
          {showReconfirm ? (
            <div className="tm-noti-reconfirm-banner">
              <h2 className="tm-text-body" style={{ fontWeight: 700, color: 'var(--text-strong)' }}>광고성 정보 수신 동의를 확인해 주세요</h2>
              <p className="tm-text-label" style={{ marginTop: 4, lineHeight: 1.6 }}>
                {consentDate} {consentWhere} 앱 푸시 광고 수신에 동의했어요(보낸 곳: 팀밋). 계속 받으려면 그대로 두면 돼요. 그만 받으려면 아래에서 끄세요.
              </p>
            </div>
          ) : null}
          {pushRegistration.permission !== 'unsupported' ? (
            <>
              <div className="tm-card" style={{ padding: 0, marginBottom: 8 }}>
                <button
                  className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                  onClick={() => void (recovering ? openNativeNotificationSettings() : togglePush())}
                  type="button"
                  role={recovering ? undefined : 'switch'}
                  aria-checked={recovering ? undefined : deviceSubscribed}
                  aria-busy={pushRegistration.isPending}
                  aria-label={recovering ? '휴대폰 알림 켜기' : '푸시 알림 받기'}
                  aria-describedby={pushUnblockable ? `${pushCaptionId} ${pushBlockedHintId}` : pushCaptionId}
                  disabled={pushUnblockable || pushRegistration.isPending}
                  style={{
                    width: '100%',
                    background: 'none',
                    border: 'none',
                    textAlign: 'left',
                    cursor: pushUnblockable ? 'not-allowed' : pushRegistration.isPending ? 'progress' : 'pointer',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="tm-text-body">푸시 알림 받기</div>
                    <div id={pushCaptionId} className="tm-text-caption" style={{ marginTop: 3 }} role="status">
                      {/* 상태별로 다른 문장을 쓴다 — 꺼져 있는데 "받아요"라고 하면 켜진 것으로 읽힌다.
                          푸시 등록은 기기 단위라 그 사실도 켜졌을 때 알려준다. */}
                      {pushRegistration.isPending
                        ? pushRegistration.isSubscribed
                          ? '끄는 중이에요…'
                          : '켜는 중이에요… 알림 권한을 물어보면 허용해 주세요'
                        : recovering
                          ? '눌러서 휴대폰 설정을 열고 Teameet 알림을 허용해 주세요'
                          : pushBlocked
                            ? '브라우저에서 알림이 차단돼 있어요'
                            : deviceSubscribed
                              ? '지금 이 기기에서 받고 있어요. 다른 기기에서는 따로 켜야 해요'
                              : '앱을 닫아도 알려 줘요'}
                    </div>
                  </div>
                  <ToggleStateLabel on={showAsOn} pending={pushRegistration.isPending} />
                  <span
                    className={`tm-toggle ${showAsOn ? 'tm-toggle-on' : ''}`}
                    style={pushUnblockable ? { opacity: 0.5 } : undefined}
                    aria-hidden="true"
                  />
                </button>
              </div>
              {/* 잠긴 줄 안에 넣으면 줄 전체에 걸린 흐림과 비활성 button 의 이름 덮어쓰기 때문에 읽히지도 들리지도 않는다. */}
              {pushUnblockable ? (
                <div id={pushBlockedHintId} style={{ marginBottom: 8 }}>
                  <AlertBanner
                    tone="info"
                    message="브라우저의 사이트 설정(주소창 왼쪽 자물쇠)에서 알림을 허용으로 바꾼 뒤, 이 화면을 새로고침해 주세요."
                  />
                </div>
              ) : null}
            </>
          ) : browserPushUnsupported ? (
            <div className="tm-card tm-noti-unsupported" style={{ marginBottom: 8 }}>
              <div className="tm-noti-unsupported-head">
                <div className="tm-noti-unsupported-icon" aria-hidden="true">
                  <BellOff size={18} strokeWidth={2} />
                </div>
                <div className="tm-noti-unsupported-body">
                  <h2 className="tm-text-body" style={{ fontWeight: 700, color: 'var(--text-strong)' }}>이 브라우저는 푸시를 받을 수 없어요</h2>
                  <p className="tm-text-caption">
                    {alimtalk.available
                      ? '이 브라우저로는 알림이 오지 않아요. 팀밋 앱을 설치하면 이 기기에서도 경기 일정·결과를 바로 받아요.'
                      : '지금은 알림함에서만 볼 수 있어요. 팀밋 앱을 설치하면 경기 일정·결과를 바로 받아요.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="tm-btn tm-btn-md tm-btn-primary tm-btn-block"
                aria-haspopup="dialog"
                onClick={() => setInstallGuideOpen(true)}
                {...gaClick('app_install_guide')}
              >
                앱 설치 안내 보기
              </button>
            </div>
          ) : null}
          {pushError ? (
            <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
              <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>푸시 알림을 켜지 못했어요</div>
              <div className="tm-text-caption" style={{ marginTop: 4 }} role="status">{pushError}</div>
            </Card>
          ) : null}
          {alimtalkPhone !== null ? (
            <div style={{ marginTop: 8 }}>
              <AlertBanner
                tone="info"
                message={`푸시를 받을 기기가 없을 때는 경기 전날 안내와 일정 변경을 인증한 번호(${alimtalkPhone})의 카카오톡 알림톡으로 대신 보내 드려요.`}
              />
            </div>
          ) : null}
          <section style={{ marginTop: 16 }}>
            <div className="tm-my-section-label">받을 알림</div>
            {toggleError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
              </Card>
            ) : null}
            {/* 저장 필드를 사용자가 이해하는 4개 발송 축으로 묶는다. */}
            <div className="tm-card" style={{ padding: 0 }}>
              {items.map((setting) => {
                const enabled = Boolean(notifications && setting.keys.every((key) => notifications[key]));
                const pending = setting.keys.some((key) => pendingKeys.has(key));
                const labelId = `${idBase}-${setting.key}-label`;
                const subId = `${idBase}-${setting.key}-sub`;
                return (
                  <button
                    key={setting.key}
                    className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                    onClick={() => toggle(setting.keys)}
                    type="button"
                    disabled={!notifications || update.isPending}
                    role="switch"
                    aria-checked={enabled}
                    aria-busy={pending}
                    aria-labelledby={labelId}
                    aria-describedby={subId}
                    style={{ width: '100%', background: 'none', border: 'none', cursor: pending ? 'progress' : 'pointer', textAlign: 'left' }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div id={labelId} className="tm-text-body">{setting.label}</div>
                      <div id={subId} className="tm-text-caption" style={{ marginTop: 3 }}>{setting.sub}</div>
                    </div>
                    <ToggleStateLabel on={enabled} pending={pending} />
                    <span className={`tm-toggle ${enabled ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
            {/* 꺼져 있을 때의 상태는 맨 위 푸시 스위치가 말한다. */}
            {deviceSubscribed ? (
              <div className="tm-text-caption tm-my-settings-footnote">
                여기서 끈 종류는 알림함과 푸시 알림 모두에서 빠져요.
              </div>
            ) : null}
            {/* 보류는 NotificationsService 를 거치는 팀 활동·팀매치 알림뿐이다. 경기 결과·출전정지·기록 연결은 webPush 를 직접 불러 밤에도 간다. */}
            <div className="tm-text-caption tm-my-settings-footnote">
              밤 9시~아침 9시에는 팀 활동·팀매치 신청·변경 푸시를 보내지 않고 알림함에만 쌓여요. 경기 결과·출전정지·기록 연결 알림과, 그 밤이 끝나기 전에 시작하는 일정·경기 알림은 밤에도 푸시로 보내요.
            </div>
            {alimtalkPhone !== null ? (
              <div className="tm-text-caption tm-my-settings-footnote">
                「경기·대회」를 끄면 카카오톡 알림톡도 오지 않아요.
              </div>
            ) : null}
          </section>
          <section style={{ marginTop: 16 }}>
            <div className="tm-my-section-label">광고성 정보</div>
            {marketingError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }} role="status">{marketingError}</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }}>
              <button
                className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                onClick={toggleMarketing}
                type="button"
                disabled={updateMarketing.isPending}
                role="switch"
                aria-checked={marketingOn}
                aria-busy={updateMarketing.isPending}
                aria-label="광고성 정보 받기"
                aria-describedby={marketingPushOff ? marketingNoteId : undefined}
                style={{ width: '100%', background: 'none', border: 'none', cursor: updateMarketing.isPending ? 'progress' : 'pointer', textAlign: 'left' }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-body">광고성 정보 받기</div>
                  <div className="tm-text-caption" style={{ marginTop: 3 }}>
                    {!marketingOn
                      ? '대회 접수·이벤트·제휴 혜택 광고를 앱 푸시로 보내요'
                      : showReconfirm && marketing.nextReconfirmDueAt
                        ? `${consentDate} 동의 · 다음 확인 ${formatKstKoreanYearMonth(marketing.nextReconfirmDueAt)}`
                        : `대회 접수·이벤트·제휴 혜택 광고 · ${consentDate} ${consentWhere} 동의했어요`}
                  </div>
                </div>
                <ToggleStateLabel on={marketingOn} pending={updateMarketing.isPending} />
                <span className={`tm-toggle ${marketingOn ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
              </button>
              {marketingPushOff ? (
                <div className="tm-noti-channel-note">
                  <span className="tm-noti-channel-note-icon" aria-hidden="true"><AlertTriangleIcon size={18} /></span>
                  <p id={marketingNoteId} className="tm-text-caption tm-noti-channel-note-text" role="status">
                    이 기기는 푸시가 꺼져 있어 광고 알림도 오지 않아요.
                  </p>
                  {pushUnblockable ? null : (
                    <button
                      type="button"
                      className="tm-btn tm-btn-sm tm-btn-ghost tm-noti-channel-note-action"
                      disabled={pushRegistration.isPending}
                      onClick={() => void (recovering ? openNativeNotificationSettings() : togglePush())}
                    >
                      {pushRegistration.isPending ? '켜는 중' : recovering ? '설정 열기' : '푸시 켜기'}
                    </button>
                  )}
                </div>
              ) : null}
            </div>
            <div className="tm-text-caption tm-my-settings-footnote">
              {showReconfirm
                ? '이 안내는 광고가 아니라 「(광고)」가 붙지 않아요. 2년이 되기 한 달 전에 푸시와 알림함으로 보내요. 철회 방법을 함께 알리므로 아무것도 하지 않으면 동의가 유지돼요.'
                : '광고 알림은 제목 앞에 항상 「(광고)」가 붙고, 밤 9시~아침 9시에는 보내지 않아요. 켜거나 끄면 처리 결과를 알림함으로 알려 드려요. 가입 때 동의하지 않았거나 기존 회원이면 여기서 켤 수 있어요.'}
            </div>
          </section>
        </div>
        {toast}
        {installGuideOpen ? <AppInstallGuideSheet onClose={() => setInstallGuideOpen(false)} /> : null}
      </div>
  );
}

// F2: 이 문자열이 바뀌면(정책 개정) 기존 GRANTED 동의는 재동의를 요구해야 한다는 뜻이지만,
// 지금은 v1 최초 버전이라 상수 하나로 고정한다 — 서버는 이 값을 그대로
// V1UserRecordConsent.policyHash에 저장할 뿐 검증하지 않는다(신뢰 경계는 프론트가 아니라
// "무엇에 동의했는지" 감사 로그 목적).
// 정책 해시는 홈 넛지 배너(Task 154 P0-3)와 공유한다 -- 두 곳이 다른 값을 보내면
// 같은 동의가 서로 다른 문구에 동의한 것으로 기록된다.

/**
 * 알림에서 온 사람에게만 뜨는 맥락 배너 (Task 154 P0-6, 사용자 선택 A안).
 *
 * 이 설정 화면은 원래 맥락 없는 토글이다. 대회 명단에 올라 알림을 받고 들어온 사람에게
 * "왜 지금 이걸 보고 있는지" 를 설명해 주지 않으면 그냥 나가버린다 -- 그래서 알림
 * 딥링크가 실어 보낸 대회를 여기서 이름으로 되돌려 준다.
 *
 * 설정 메뉴로 직접 들어온 사람에게는 아무것도 렌더하지 않는다(파라미터가 없다).
 * 대회 조회가 실패하거나 아직 로딩 중이면 이름 없이 "대회 명단" 으로만 말한다 --
 * 배너가 사라졌다 나타나면 그 아래 토글 위치가 흔들려 오탭을 유발한다.
 */
function RecordConsentTournamentContext() {
  const params = useSearchParams();
  const tournamentId = params.get('tournamentId') ?? '';
  const fromTournament = Boolean(tournamentId);
  const tournament = useV1Tournament(fromTournament ? tournamentId : '');
  if (!fromTournament) return null;
  const title = tournament.data?.title;
  return (
    <Card pad={16} style={{ marginBottom: 8, background: 'var(--blue-soft)' }}>
      <div className="tm-text-label" style={{ color: 'var(--blue700)' }}>
        {title ? `"${title}" 명단에 올랐어요` : '대회 명단에 올랐어요'}
      </div>
      <div className="tm-text-caption" style={{ marginTop: 4, color: 'var(--blue700)' }}>
        공개를 켜면 이 대회 기록이 프로필에 표시돼요. 켜지 않으면 나에게만 보여요.
      </div>
    </Card>
  );
}


export function RecordConsentSettingsPageClient() {
  const consent = useV1RecordConsent();
  const update = useV1UpdateRecordConsent();
  const [toggleError, setToggleError] = useState(false);

  // 성공 분기만 자기 `.tm-desktop-page-head` 를 그리므로 셸의 데스크톱 헤더를 끈다(알림 설정과 같은 R3 패턴).
  // 로딩·에러는 테이블 기본값(desktopHead:true)의 셸 헤더를 그대로 쓴다.
  useShellOverride({ desktopHead: consent.isError || consent.isLoading || !consent.data ? undefined : false });

  if (consent.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void consent.refetch()} />
      </div>
    );
  }

  // 응답이 오기 전에는 토글을 그리지 않는다 -- 처음 답하는 화면으로 바뀔 사람에게 OFF 토글이 먼저
  // 깜빡였다가 사라지게 된다.
  if (consent.isLoading) {
    return (
      <div className="tm-my-shell">
        <div className="tm-skeleton" style={{ height: 96, borderRadius: 'var(--radius-control)' }} />
      </div>
    );
  }

  const granted = Boolean(consent.data?.granted);
  const answer = (nextGranted: boolean) => {
    setToggleError(false);
    update.mutate(
      { granted: nextGranted, policyHash: RECORD_CONSENT_POLICY_HASH },
      { onError: () => setToggleError(true) },
    );
  };
  const toggle = () => answer(!granted);
  // 아직 한 번도 답하지 않았고 공개를 기다리는 기록이 있으면 토글 대신 "무엇이 공개되는지 보고 답하는"
  // 화면이다. 기록이 없으면 보여 줄 게 없으니 예전 토글 화면 그대로다.
  const pendingCount = consent.data?.pendingRecordCount ?? 0;
  const firstAnswer = consent.data?.hasResponded === false && pendingCount > 0;

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref="/my/settings">
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">경기 기록 공개</h1>
          </div>
          <RecordConsentTournamentContext />
          {firstAnswer ? (
            <RecordConsentFirstAnswer
              pendingCount={pendingCount}
              saving={update.isPending}
              error={toggleError}
              onAnswer={answer}
            />
          ) : (
            <>
              <section>
                <div className="tm-my-section-label">공개</div>
                {toggleError ? (
                  <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                    <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                    <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
                  </Card>
                ) : null}
                <div className="tm-card" style={{ padding: 0 }}>
                  <button
                    className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                    onClick={toggle}
                    type="button"
                    disabled={consent.isLoading || update.isPending}
                    role="switch"
                    aria-checked={granted}
                    aria-label="경기 기록 공개"
                    style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="tm-text-body">경기 기록 공개</div>
                      <div className="tm-text-caption" style={{ marginTop: 3 }}>
                        {update.isPending
                          ? '저장하는 중이에요…'
                          : granted
                            ? `공개 중${consent.data?.effectiveAt ? ` · ${formatTournamentDateTimeLong(consent.data.effectiveAt)}부터` : ''}`
                            : '지금은 비공개예요.'}
                      </div>
                    </div>
                    <span className={`tm-toggle ${granted ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
                  </button>
                </div>
                {/* 각주는 **무엇이** 공개되는지와 켜기·끄기의 영향을 말한다. 현재 상태는 스위치 행이,
                    "왜 지금 이 화면인지"는 대회 맥락 배너가 맡는다 — 같은 말을 반복하지 않는다. */}
                <div className="tm-text-caption tm-my-settings-footnote">
                  {/* 소급 공개("지난 경기도 함께")는 켜기 전에 반드시 알아야 하는 조건(사용자 명시 결정)이다. */}
                  출전·득점·도움·경고·퇴장·MVP가 프로필에 보여요.
                  내 계정이 라인업에 있는 경기만, 지난 경기도 함께예요. 끄면 바로 비공개예요.
                </div>
              </section>
            </>
          )}
        </div>
      </div>
  );
}

/**
 * 대회 경기 기록 실명 표시 토글 (2026-08-18 사용자 결정) -- `RecordConsentSettingsPageClient`
 * 바로 위와 같은 화면 구조를 재사용하되, "동의"가 아니라 표시 선호도 스위치라 policyHash가
 * 없고 소급 공개 경고 문구도 없다(대회 신청 때마다 다시 묻지 않고 언제든 여기서 끌 수 있다는
 * 점만 알리면 된다). 프로필에서 한 번 켜면 계속 적용된다는 게 이 정책의 핵심이라, 문구가 그
 * 사실을 분명히 전달해야 한다.
 *
 * 대회 신청 흐름과의 관계 (2026-08-18 업데이트 -- 위 문단이 예전 사실을 담고 있었다):
 * `tournament_privacy`(필수, 이름 등 수집·이용)와는 별개로, `tournament_record_disclosure`
 * (선택, 신설 정책)에 대회 신청 화면에서 동의하면 이 화면을 거치지 않고도 서버가 이 토글을
 * true로 켠다(`tournament-registrations.service.ts` submit() 참고, 이미 true거나 프로필
 * row가 없으면 조용히 no-op). 즉 "대회 신청 때마다 다시 묻지 않는다"는 이 화면의 스위치
 * 자체는 여전히 유효하지만, 신청 화면의 선택 동의 체크박스가 이 화면 밖에서 이 값을 켜는
 * 두 번째 진입점이 됐다 -- 이 화면은 "언제든 끌 수 있는" 유일한 진입점 역할은 그대로 유지.
 *
 */
export function TournamentRealNameVisibilitySettingsPageClient() {
  const visibility = useV1TournamentRealNameVisibility();
  const update = useV1UpdateTournamentRealNameVisibility();
  // 에러 분기는 셸 헤더가 유일한 헤더라 그대로 두고, 나머지는 자기 `.tm-desktop-page-head` 를 그리므로 셸 헤더를 끈다(알림 설정과 같은 R3 패턴).
  useShellOverride({ desktopHead: visibility.isError ? undefined : false });
  const [toggleError, setToggleError] = useState(false);

  if (visibility.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void visibility.refetch()} />
      </div>
    );
  }

  const visible = Boolean(visibility.data?.visible);
  const toggle = () => {
    setToggleError(false);
    update.mutate({ visible: !visible }, { onError: () => setToggleError(true) });
  };

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">대회 기록 실명 표시</h1>
          </div>
          <section>
            <div className="tm-my-section-label">공개</div>
            {toggleError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }}>
              <button
                className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                onClick={toggle}
                type="button"
                disabled={visibility.isLoading || update.isPending}
                role="switch"
                aria-checked={visible}
                aria-label="대회 기록 실명 표시"
                style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-body">대회 기록 실명 표시</div>
                  <div className="tm-text-caption" style={{ marginTop: 3 }}>
                    {update.isPending
                      ? '저장하는 중이에요…'
                      : visible
                        ? '끄면 닉네임으로 바뀌어요.'
                        : '지금은 닉네임으로 표시돼요. 켜면 실명으로 바뀌어요.'}
                  </div>
                </div>
                <ToggleStateLabel on={visible} />
                <span className={`tm-toggle ${visible ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
              </button>
            </div>
            {/* "끄면 닉네임으로 표시"는 위 토글 서브텍스트가 이미 상태로 말한다(alpha 감사,
                2026-09-26) -- 여기서는 범위(어디에 붙는 이름인지)와 제약(언제 다시 안 묻는지)만. */}
            <div className="tm-text-caption tm-my-settings-footnote">
              대회 라인업·득점자·MVP 이름이에요. 한 번 켜면 계속 적용돼요.
            </div>
          </section>
        </div>
      </div>
  );
}

/**
 * 선수 카드 숨김 설정 (Task 155).
 *
 * 카드는 게임화된 물건이라 거부감을 느끼는 사용자가 있다. 컬럼(`playerCardHidden`)은
 * 그 탈출구로 만들었는데 **쓰는 경로가 없어 켤 수가 없었다** -- 이 화면이 그것을 연다.
 *
 * 켜면 마이페이지·공개 프로필·공유 화면에서 카드가 모두 사라진다(서버가 `playerCard: null`).
 * 활동 기록과 프로필 자체는 그대로 남는다 -- 카드만 끄는 것이지 프로필을 숨기는 게 아니다.
 */
export function PlayerCardHiddenSettingsPageClient() {
  const state = useV1PlayerCardHidden();
  const update = useV1UpdatePlayerCardHidden();
  // 에러 분기는 셸 헤더가 유일한 헤더라 그대로 두고, 나머지는 자기 `.tm-desktop-page-head` 를 그리므로 셸 헤더를 끈다(알림 설정과 같은 R3 패턴).
  useShellOverride({ desktopHead: state.isError ? undefined : false });
  const [toggleError, setToggleError] = useState(false);

  if (state.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void state.refetch()} />
      </div>
    );
  }

  const hidden = Boolean(state.data?.hidden);
  const toggle = () => {
    setToggleError(false);
    update.mutate({ hidden: !hidden }, { onError: () => setToggleError(true) });
  };

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">선수 카드</h1>
          </div>
          <section>
            <div className="tm-my-section-label">공개</div>
            {toggleError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }}>
              <button
                className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                onClick={toggle}
                type="button"
                disabled={state.isLoading || update.isPending}
                role="switch"
                aria-checked={hidden}
                aria-label="선수 카드 숨기기"
                style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-body">선수 카드 숨기기</div>
                  <div className="tm-text-caption" style={{ marginTop: 3 }}>
                    {update.isPending
                      ? '저장하는 중이에요…'
                      : hidden
                        ? '지금은 카드가 보이지 않아요. 끄면 다시 보여요.'
                        : '켜면 어디에도 안 보여요.'}
                  </div>
                </div>
                <ToggleStateLabel on={hidden} />
                <span className={`tm-toggle ${hidden ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
              </button>
            </div>
            {/* "숨기면 안 보인다"는 위 토글 서브텍스트가 이미 상태로 말한다(alpha 감사,
                2026-09-26) -- 여기서는 그 범위(어디에 적용되는지)와 안심(뭐가 남는지)만 말한다. */}
            <div className="tm-text-caption tm-my-settings-footnote">
              마이·공개 프로필·공유 화면에서 함께 숨겨요. 기록은 그대로예요.
            </div>
          </section>

          <PlayerCardShapePicker />
          <PlayerCardPhotoAdjust />
        </div>
      </div>
  );
}

/**
 * 카드 사진 위치 맞추기 (사용자 선택 A안 후속, 2026-09-02).
 *
 * 크롭은 업로드 입구(프로필 수정)에서 하지만, **이미 올려 둔 사진**은 그 입구를 다시
 * 지나지 않는다 -- 그 사용자에게는 카드가 계속 엉뚱하게 잘린 채다. 여기서 같은 크롭
 * 모달을 기존 사진으로 열고, 잘라낸 파일을 올린 뒤 프로필의 사진 URL 만 바꾼다.
 * 프로필 수정 폼 전체를 다시 거치게 하지 않는 이유: 사진 하나 고치자고 닉네임 중복
 * 확인·성별 필수 같은 폼 게이트를 다시 통과시키면 "저장이 안 된다"로 읽힌다.
 */
function PlayerCardPhotoAdjust() {
  const profile = useV1Profile();
  const uploadImages = useV1UploadImages();
  const update = useV1UpdateProfile();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 이름·성별이 없는 기존 계정은 서버가 프로필 저장을 거절한다 -- 올리기 전에 막고, 비어 있는 필수 정보를 모두 알리며 프로필 수정으로 안내한다.
  const [missingFields, setMissingFields] = useState<ReturnType<typeof getMissingRequiredProfileFields>>([]);

  const current = profile.data?.profile.profileImageUrl ?? null;
  const pending = uploadImages.isPending || update.isPending;

  const save = async (file: File) => {
    const data = profile.data;
    if (!data) return;
    setError(null);
    const missing = getMissingRequiredProfileFields(data);
    setMissingFields(missing);
    // 서버 저장 API 는 이름·성별이 필수다. 아직 비어 있는(legacy) 계정에서 사진만 바꾸자고
    // 임의의 값을 채워 보내면 개인정보를 조용히 바꾸는 셈이다 -- 프로필 수정으로 안내하고 멈춘다.
    if (hasBlockingMissingField(missing) || (data.profile.gender !== 'male' && data.profile.gender !== 'female')) {
      setOpen(false);
      return;
    }
    setMissingFields([]);
    try {
      const uploaded = await uploadImages.mutateAsync([file]);
      const nextUrl = uploaded.urls[0];
      if (!nextUrl) throw new Error('업로드 응답에 이미지 URL이 없어요.');
      // PATCH /me/profile 은 보내지 않은 필드를 null 로 덮는다(서버 실측 2026-09-02) --
      // 사진만 바꾸더라도 나머지는 지금 값을 그대로 실어 보내야 한다. 이메일은 예외다: 서버가 지금 값을 유지하므로,
      // 캐시의 옛 주소를 실으면 다른 기기에서 바꾼 이메일을 "변경"으로 읽어 400 이 난다.
      await update.mutateAsync({
        realName: data.profile.realName ?? null,
        nickname: data.profile.nickname ?? '',
        bio: data.profile.bio ?? null,
        profileImageUrl: nextUrl,
        phone: data.phone ?? null,
        // 서버는 8자리 숫자만 받는다 -- 시드로 들어간 옛 계정은 '1995-01-01' 형태가 남아 있다.
        birthDate: data.profile.birthDate ? normalizeSeparatedDigits(data.profile.birthDate) || null : null,
        gender: data.profile.gender,
      });
      setOpen(false);
    } catch (err) {
      setError(extractErrorMessage(err, '사진을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'));
      setOpen(false);
    }
  };

  return (
    <section style={{ marginTop: 16 }}>
      <div className="tm-my-section-label">사진</div>
      {missingFields.length > 0 ? (
        <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
          <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>필수 정보를 먼저 입력해 주세요</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>비어 있는 정보: {formatMissingProfileFields(missingFields)}. 프로필에 필수 정보가 있어야 사진을 저장할 수 있어요.</div>
          <Link className="tm-btn tm-btn-md tm-btn-neutral" style={{ marginTop: 12 }} href="/my/profile/edit">
            프로필 수정으로 가기
          </Link>
        </Card>
      ) : null}
      {error ? (
        <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
          <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>{error}</div>
        </Card>
      ) : null}
      <div className="tm-card" style={{ padding: 0 }}>
        {current ? (
          <button
            className="tm-my-menu-row tm-pressable"
            type="button"
            disabled={profile.isLoading || pending}
            onClick={() => {
              setError(null);
              setMissingFields([]);
              setOpen(true);
            }}
            style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer' }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-body">사진 위치 맞추기</div>
              <div className="tm-text-caption" style={{ marginTop: 3 }}>
                {pending ? '저장하는 중이에요…' : '지금 사진에서 카드에 넣을 부분을 다시 골라요'}
              </div>
            </div>
            <ChevronRightIcon size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        ) : (
          <Link className="tm-my-menu-row tm-pressable" href="/my/profile/edit">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-body">사진 올리기</div>
              <div className="tm-text-caption" style={{ marginTop: 3 }}>프로필 수정에서 사진을 올리면 카드에 들어가요</div>
            </div>
            <ChevronRightIcon size={18} strokeWidth={2.2} aria-hidden="true" />
          </Link>
        )}
      </div>
      {open && current ? (
        <ProfilePhotoCropper
          source={current}
          title="카드 사진 위치 맞추기"
          pending={pending}
          onCancel={() => setOpen(false)}
          onCropped={save}
        />
      ) : null}
    </section>
  );
}

/**
 * 카드 모양 선택 (코스메틱 업적).
 *
 * 별도 화면을 만들지 않고 카드 설정 안에 둔다 -- 카드에 관한 설정이 두 곳으로 갈리면
 * 사용자가 "카드 숨기기"와 "카드 모양"을 다른 기능으로 오해한다.
 *
 * 잠긴 모양도 **목록에서 지우지 않고 자물쇠로 보여준다.** 안 보이면 존재를 모르고,
 * 존재를 몰라야 할 이유가 없다 -- 오히려 다음 목표가 되는 게 이 기능의 목적이다.
 */
function PlayerCardShapePicker() {
  const state = useV1PlayerCardShape();
  const update = useV1UpdatePlayerCardShape();
  const [saveError, setSaveError] = useState(false);

  const shape = state.data?.shape ?? 'rect';
  const unlocked = state.data?.unlocked ?? ['rect'];
  const reviewCount = state.data?.reviewCount ?? 0;
  const required = state.data?.requiredForShield ?? 10;

  const options: { key: 'rect' | 'shield'; label: string; sub: string }[] = [
    { key: 'rect', label: '네모', sub: '기본 카드예요' },
    {
      key: 'shield',
      label: '방패',
      sub: unlocked.includes('shield')
        ? '업적으로 열린 모양이에요'
        : `후기 ${required}개를 받으면 열려요 (지금 ${reviewCount}개)`,
    },
  ];

  return (
    <section style={{ marginTop: 16 }}>
      <div className="tm-my-section-label">모양</div>
      {saveError ? (
        <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
          <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
          <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
        </Card>
      ) : null}
      <div className="tm-card" style={{ padding: 0 }}>
        {options.map((opt) => {
          const locked = !unlocked.includes(opt.key);
          const selected = shape === opt.key;
          return (
            <button
              key={opt.key}
              className="tm-my-menu-row tm-pressable"
              type="button"
              disabled={locked || state.isLoading || update.isPending}
              aria-pressed={selected}
              aria-label={`카드 모양 ${opt.label}${locked ? ' (잠김)' : ''}`}
              onClick={() => {
                setSaveError(false);
                update.mutate({ shape: opt.key }, { onError: () => setSaveError(true) });
              }}
              style={{ width: '100%', background: 'none', border: 'none', textAlign: 'left', cursor: locked ? 'default' : 'pointer' }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="tm-text-body" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {/* 아이콘만으로 잠김을 전달하지 않는다 — 옆에 "잠김" 텍스트를 병행한다
                      (teams-page.tsx의 <Lock/>비공개 배지와 같은 관례). 버튼 aria-label에
                      이미 "(잠김)"이 있어 스크린리더에는 중복이지만 그쪽은 aria-hidden으로
                      가려 두 번 읽히지 않는다. */}
                  {locked ? <Lock size={13} aria-hidden="true" style={{ flexShrink: 0 }} /> : null}
                  {locked ? '잠김 · ' : ''}{opt.label}
                </div>
                <div className="tm-text-caption" style={{ marginTop: 3 }}>{opt.sub}</div>
              </div>
              <span
                className="tm-text-caption"
                style={{ minWidth: 24, textAlign: 'right', color: selected ? 'var(--blue700)' : 'var(--text-caption)' }}
                aria-hidden="true"
              >
                {selected ? '선택됨' : ''}
              </span>
            </button>
          );
        })}
      </div>
      <div className="tm-text-caption tm-my-settings-footnote">
        모양만 바뀌어요.
      </div>
    </section>
  );
}

const THEME_OPTIONS: { key: ThemePreference; label: string; sub: string }[] = [
  { key: 'light', label: '라이트', sub: '항상 밝은 화면으로 봐요' },
  { key: 'dark', label: '다크', sub: '항상 어두운 화면으로 봐요' },
  { key: 'system', label: '기기 설정', sub: '내 기기의 화면 모드를 따라가요' },
];

export function ThemeSettingsPageClient() {
  const { preference, setPreference, isSaving, saveError } = useTheme();
  const themeStops = rovingTabIndexes(THEME_OPTIONS.map((option) => ({ selected: preference === option.key })));

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">화면 테마</h1>
          </div>
          <section>
            <div className="tm-my-section-label">화면 밝기</div>
            {saveError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요. 이 화면에서는 그대로 적용돼요.</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }} role="radiogroup" aria-label="화면 테마 선택" onKeyDown={onRadioGroupKeyDown}>
              {THEME_OPTIONS.map((option, index) => {
                const selected = preference === option.key;
                return (
                  <button
                    key={option.key}
                    className="tm-my-menu-row tm-pressable"
                    onClick={() => {
                      if (!isSaving) setPreference(option.key);
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={themeStops[index]}
                    // 저장 중엔 다른 옵션도 함께 막는다 — 선택된 행만 막으면 저장 대기 중에
                    // 다른 옵션을 눌러 PATCH 두 개가 동시에 날아갈 수 있고, 응답이 뒤바뀌어
                    // 도착하면 서버에 최종 저장되는 값이 마지막 클릭과 달라질 수 있다.
                    // `disabled` 는 쓰지 않는다 — 방향키로 고른 직후 포커스 중인 버튼이 비활성이 되면 포커스가 body 로 떨어진다.
                    aria-disabled={isSaving || undefined}
                    style={{
                      width: '100%',
                      border: 'none',
                      cursor: isSaving ? 'default' : 'pointer',
                      textAlign: 'left',
                      background: selected ? 'var(--tint-blue)' : 'none',
                      opacity: isSaving && !selected ? 0.6 : 1,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="tm-text-body" style={{ color: selected ? 'var(--blue700)' : undefined }}>{option.label}</div>
                      <div className="tm-text-caption" style={{ marginTop: 3 }}>{option.sub}</div>
                    </div>
                    {/* 컬러만으로 선택 상태를 전달하지 않도록 체크 아이콘 + 배경색을 함께 사용 */}
                    {selected ? <Check size={18} strokeWidth={2.5} color="var(--blue500)" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
            <div className="tm-text-caption tm-my-settings-footnote">
              로그인하면 다른 기기에도 같이 적용돼요.
            </div>
          </section>
        </div>
      </div>
  );
}

export function WithdrawalPageClient() {
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef);
  const queryClient = useQueryClient();
  const pushRegistration = useV1PushRegistration();
  const [reason, setReason] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [isRequestLocked, setIsRequestLocked] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const requestLockRef = useRef(false);
  const finalizingRef = useRef(false);
  // #4: 비가역 작업이므로 confirm 모달로 이중 확인한다.
  const { confirm, ConfirmModal } = useConfirm();
  const completeWithdrawal = () => {
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    setIsFinalizing(true);

    let settled = false;
    let timeoutId: number | undefined;
    const finishWithdrawalNavigation = () => {
      if (settled) return;
      settled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      // A document navigation creates a fresh QueryClient and guest session probe.
      window.location.replace('/login');
    };

    // Arm the hard navigation deadline before storage or device APIs can fail or stall.
    timeoutId = window.setTimeout(() => {
      if (settled) return;
      try {
        reportClientError({
          message: '탈퇴 후 기기 알림 구독 해제가 제한 시간 안에 끝나지 않았어요.',
          level: 'warn',
          context: { flow: 'withdrawal-push-unsubscribe-timeout' },
        });
      } finally {
        finishWithdrawalNavigation();
      }
    }, WITHDRAWAL_PUSH_CLEANUP_TIMEOUT_MS);

    try {
      clearStoredV1Session();
    } catch (error) {
      reportClientError({
        message: extractErrorMessage(error, '탈퇴 후 저장된 로그인 정보를 정리하지 못했어요.'),
        level: 'warn',
        context: { flow: 'withdrawal-session-cleanup' },
      });
    }
    // 이 탭에서 이어 로그인하는 다른 계정이 연결·철회 토큰을 쓰지 않게 비운다.
    clearAuthHandoffStorage();
    try {
      disconnectV1Socket();
    } catch (error) {
      reportClientError({
        message: extractErrorMessage(error, '탈퇴 후 실시간 연결을 종료하지 못했어요.'),
        level: 'warn',
        context: { flow: 'withdrawal-socket-cleanup' },
      });
    }
    try {
      clearV1IdentityCache(queryClient);
    } catch (error) {
      reportClientError({
        message: extractErrorMessage(error, '탈퇴 후 계정 정보를 정리하지 못했어요.'),
        level: 'warn',
        context: { flow: 'withdrawal-cache-cleanup' },
      });
    }

    // Authenticated server cleanup cannot remove the registration after session termination;
    // revoke this device locally and let the server-side account/push lifecycle own its row.
    void pushRegistration.unsubscribe({ reason: 'sign-out', skipServerUnsubscribe: true }).then(
      () => finishWithdrawalNavigation(),
      (error) => {
        if (settled) return;
        try {
          reportClientError({
            message: extractErrorMessage(error, '탈퇴 후 기기 알림 구독을 해제하지 못했어요.'),
            level: 'warn',
            context: { flow: 'withdrawal-push-unsubscribe' },
          });
        } finally {
          finishWithdrawalNavigation();
        }
      },
    );
  };
  const releaseWithdrawalLock = () => {
    requestLockRef.current = false;
    setIsRequestLocked(false);
  };
  const reconcileAmbiguousWithdrawal = async (error: Error) => {
    const needsReconciliation = isV1NetworkError(error)
      || (error instanceof V1ApiError && (
        error.statusCode === 0
        || error.statusCode >= 500
        || (error.statusCode === 403 && error.code === 'PERMISSION_DENIED')
      ));
    if (!needsReconciliation) {
      releaseWithdrawalLock();
      return;
    }

    try {
      await requestWithAbortTimeout(
        (signal) => v1Api('/auth/me', { method: 'GET', signal }),
        'Withdrawal auth reconciliation timed out.',
      );
      // The cookie still authenticates. Keep the server outcome unknown and let the user retry.
      releaseWithdrawalLock();
    } catch (authError) {
      if (!isConfirmedInactiveSession(authError)) {
        reportClientError({
          message: extractErrorMessage(authError, '탈퇴 요청 결과와 로그인 상태를 확인하지 못했어요.'),
          level: 'warn',
          context: { flow: 'withdrawal-outcome-reconciliation' },
        });
        releaseWithdrawalLock();
        return;
      }

      try {
        await requestWithAbortTimeout(
          (signal) => v1Api<{ ok: boolean }>('/auth/logout', {
            method: 'POST',
            body: JSON.stringify({}),
            signal,
          }),
          'Withdrawal logout cleanup timed out.',
        );
      } catch (logoutError) {
        reportClientError({
          message: extractErrorMessage(logoutError, '확인되지 않은 탈퇴 요청 뒤 서버 로그인 쿠키를 정리하지 못했어요.'),
          level: 'warn',
          context: { flow: 'withdrawal-outcome-logout' },
        });
      }

      // Auth rejection confirms that this browser must become a guest, not that withdrawal
      // committed. Keep the request error visible while clearing this browser's identity.
      completeWithdrawal();
    }
  };
  const withdrawal = useV1WithdrawalRequest({
    onSuccess: completeWithdrawal,
    onError: reconcileAmbiguousWithdrawal,
  });
  const handleWithdraw = () => {
    if (requestLockRef.current || finalizingRef.current || withdrawal.isPending) return;
    requestLockRef.current = true;
    setIsRequestLocked(true);
    void confirm({
      title: '탈퇴 요청',
      message: '정말 탈퇴 요청할까요? 30일 안에는 다시 로그인해 취소할 수 있지만, 빠진 팀과 경기 명단은 돌아오지 않아요.',
      confirmLabel: '탈퇴 요청',
      tone: 'danger',
    }).then((ok) => {
      if (!ok) {
        releaseWithdrawalLock();
        return;
      }
      // The mutation-level success callback survives observer unmounting. The error callback
      // reconciles only ambiguous network/server failures; definitive errors stay in the card.
      withdrawal.mutate({ reason: reason || null });
    });
  };

  return (
    <>
      {ConfirmModal}
      <div className="tm-my-shell tm-my-fixed-cta-shell tm-content-enter">
        <div className="tm-my-withdrawal-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">회원 탈퇴</h1>
          </div>
          <section className="tm-danger-panel">
            <div className="tm-danger-panel-head">
              <span className="tm-danger-panel-icon" aria-hidden="true">
                <AlertTriangleIcon size={20} strokeWidth={2} />
              </span>
              <div className="tm-text-heading">탈퇴 전 확인해 주세요</div>
            </div>
            <p className="tm-text-body" style={{ margin: '12px 0 0', lineHeight: 1.6 }}>진행 중인 매치가 있거나 팀 운영 권한(팀장·매니저)을 갖고 있으면 탈퇴가 제한돼요.</p>
            <p className="tm-text-body" style={{ margin: '8px 0 0', lineHeight: 1.6 }}>{WITHDRAWAL_GRACE_NOTICE}</p>
          </section>
          <Card pad={16}>
            <button
              type="button"
              className="tm-withdrawal-info-toggle tm-pressable"
              aria-expanded={infoOpen}
              aria-controls="withdrawal-info-detail"
              onClick={() => setInfoOpen((current) => !current)}
            >
              <span className="tm-withdrawal-info-icon" aria-hidden="true">
                <InfoCircleIcon size={18} strokeWidth={2} />
              </span>
              <span className="tm-text-body" style={{ flex: 1, textAlign: 'left' }}>탈퇴 처리 안내</span>
              <span className="tm-withdrawal-info-arrow" aria-hidden="true">
                <ChevronRightIcon size={16} strokeWidth={2} />
              </span>
            </button>
            {infoOpen ? (
              <div className="tm-withdrawal-info-detail" id="withdrawal-info-detail">
                <div>
                  <div className="tm-text-label" style={{ color: 'var(--text-strong)' }}>요청 상태</div>
                  <div className="tm-text-caption">탈퇴 신청 후 계정 확인 절차가 진행돼요</div>
                </div>
                <div>
                  <div className="tm-text-label" style={{ color: 'var(--text-strong)' }}>알림 중지</div>
                  <div className="tm-text-caption">요청 접수와 동시에 이 계정의 푸시 등록을 해제해요</div>
                </div>
                <div>
                  <div className="tm-text-label" style={{ color: 'var(--text-strong)' }}>보관 데이터</div>
                  <div className="tm-text-caption">완료 경기·결제·분쟁 기록은 정해진 목적과 기간에 한해 보관돼요</div>
                </div>
              </div>
            ) : null}
          </Card>
          <label className="tm-create-field">
            <span className="tm-text-label">탈퇴 사유</span>
            <textarea className="tm-input tm-create-input-multiline" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="선택 입력" />
          </label>
          {withdrawal.isError ? <WithdrawalErrorCard error={withdrawal.error} /> : null}
        </div>
      </div>
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-my-withdrawal-cta">
        <button
          className="tm-btn tm-btn-lg tm-btn-danger tm-btn-block"
          type="button"
          disabled={withdrawal.isPending || isRequestLocked || isFinalizing}
          onClick={handleWithdraw}
        >
          {withdrawal.isPending ? '요청 중' : '탈퇴 요청'}
        </button>
      </div>
    </>
  );
}

function toMyTeam(item: V1MyTeam): MyTeam {
  return {
    id: item.teamId,
    name: item.name,
    logoUrl: item.logoUrl ?? null,
    coverImageUrl: item.coverImageUrl ?? null,
    sport: item.sport.name,
    region: item.region?.name ?? '지역 미정',
    role: item.role,
    roleLabel: teamRoleLabel(item.role) ?? '비회원',
    members: item.memberCount,
    manner: item.trust?.score != null && hasTrustValue(item.trust.trustState) ? String(item.trust.score) : '-',
    description: `${item.sport.name} 팀이에요.`,
  };
}

/**
 * confirmAction — useConfirm()의 confirm 함수를 받아 모달 확인 후 action을 실행한다.
 * window.confirm 대체 헬퍼.
 */
function confirmAction(
  confirm: (opts: import('@/components/v1-ui/confirm-modal').ConfirmOptions) => Promise<boolean>,
  opts: import('@/components/v1-ui/confirm-modal').ConfirmOptions,
  action: () => void,
): void {
  confirm(opts).then((ok) => {
    if (ok) action();
  });
}

function toMyInvitationItem(invitation: V1ReceivedInvitation, actionPending: boolean, actionError: string | null): MyInvitationItem {
  return {
    invitationId: invitation.invitationId,
    teamId: invitation.team.teamId,
    teamName: invitation.team.name,
    logoUrl: invitation.team.logoUrl ?? null,
    invitedByName: invitation.invitedBy.displayName,
    message: invitation.message,
    dateLabel: formatMonthDay(invitation.createdAt) ?? '',
    actionPending,
    actionError,
  };
}

/**
 * 상태별 "그래서 지금 어떻게 되는 건지"를 한 줄로 알려준다.
 * 상태 라벨만 있으면 승인됐다는 사실은 알아도 다음에 뭘 해야 할지 모른다.
 */
const JOIN_APPLICATION_HINTS: Record<string, string> = {
  requested: '팀장·매니저가 확인하고 있어요. 승인되면 알림으로 알려드릴게요.',
  approved: '가입이 승인됐어요. 이제 팀 활동에 참여할 수 있어요.',
  rejected: '이번에는 승인되지 않았어요. 다시 신청할 수 있어요.',
  withdrawn: '내가 취소한 신청이에요. 다시 신청할 수 있어요.',
  expired: '신청이 만료됐어요. 다시 신청할 수 있어요.',
};

function joinApplicationStatusTone(status: string): MyJoinApplicationItem['statusTone'] {
  if (status === 'requested') return 'pending';
  if (status === 'approved') return 'approved';
  if (status === 'rejected') return 'rejected';
  return 'neutral';
}

function toMyJoinApplicationItem(
  application: V1MyJoinApplication,
  actionPending: boolean,
): MyJoinApplicationItem {
  return {
    applicationId: application.applicationId,
    teamId: application.teamId,
    teamName: application.team.name,
    logoUrl: application.team.logoUrl ?? null,
    status: application.status,
    statusLabel: myJoinApplicationStatusLabel(application.status),
    statusTone: joinApplicationStatusTone(application.status),
    statusHint: JOIN_APPLICATION_HINTS[application.status] ?? '신청이 처리됐어요.',
    message: application.message,
    dateLabel: formatMonthDay(application.createdAt) ?? '',
    actionPending,
  };
}

function buildTeamSummary(teams: MyTeam[]) {
  return [
    { label: '소속 팀', value: teams.length, unit: '팀' },
    { label: '운영 중인 팀', value: teams.filter((team) => isTeamOperatorRole(team.role)).length, unit: '팀' },
    { label: '평균 매너', value: '-' },
  ];
}

function notificationUnreadCount(data: unknown) {
  if (typeof data === 'object' && data && 'unreadCount' in data) {
    const count = (data as { unreadCount?: unknown }).unreadCount;
    return typeof count === 'number' ? count : 0;
  }
  return 0;
}

function hasPendingReview(data: unknown) {
  if (typeof data === 'object' && data && 'items' in data) {
    const items = (data as { items?: unknown }).items;
    return Array.isArray(items) ? items.length > 0 : undefined;
  }
  return undefined;
}

function formatGender(gender: 'male' | 'female' | null | undefined) {
  if (gender === 'male') return '남';
  if (gender === 'female') return '여';
  return '성별 미등록';
}

function hasTrustValue(value: string) {
  return value === 'verified' || value === 'estimated';
}

function formatScore(value: number | null | undefined) {
  if (typeof value !== 'number') return '-';
  return Number.isInteger(value) ? value : value.toFixed(1);
}

function formatWinRate(value: number | null | undefined) {
  if (typeof value !== 'number') return '-';
  return `${Math.round(value)}%`;
}

function toDigits(value: string, maxLength: number) {
  return value.replace(/\D/g, '').slice(0, maxLength);
}

function formatPhone(value: string) {
  if (value.length <= 3) return value;
  if (value.length <= 7) return `${value.slice(0, 3)}-${value.slice(3)}`;
  return `${value.slice(0, 3)}-${value.slice(3, 7)}-${value.slice(7)}`;
}
