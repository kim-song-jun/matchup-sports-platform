'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/v1-ui/toast';
import { useV1ChatRooms, useV1Home } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { useV1ChatListSocket } from '@/hooks/use-v1-realtime-socket';
import { hasMemberAccessHint, useMemberAccessExpected, useMemberAccessStatus } from '@/hooks/use-member-access';
import { trackEvent } from '@/lib/analytics';
import { observeHomeNavigation } from '@/lib/home-analytics';
import { buildPhoneVerifyHref } from '@/components/auth/phone-verification/phone-verify-route';
import { buildActivityProfileHref } from '@/lib/activity-profile-required';
import { HomePageView } from './home-page';
import { toHomeModel, withoutHomeContent } from './home-client-model';
import type { HomeViewModel } from './home.types';
import { getHomeViewModel } from './home.view-model';
import { useRecordConsentNudge } from './use-record-consent-nudge';
import { SESSION_ATTRIBUTE } from '@/lib/home-layout-hint';
import { hasStoredV1Session } from '@/lib/session-storage';
import { writeTeamsMyTeamsMemory } from '@/lib/teams-my-teams-hint';
import { decideHomeBanners } from '@/lib/home-banner-policy';

export function HomePageClient() {
  const router = useRouter();

  useEffect(() => {
    trackEvent('home_view', {});
    return observeHomeNavigation();
  }, []);

  const query = useV1Home();
  const isAuthenticated = query.data?.viewer?.authenticated === true;
  const onboardingCompleted = query.data?.viewer?.onboardingStatus === 'completed';
  // 요청을 켤지는 마운트 뒤 읽은 세션 힌트로 정한다(서버 렌더에는 저장소가 없다). 화면 모양은 <html> 속성 CSS 가 정한다.
  const [sessionHint, setSessionHint] = useState<boolean | null>(null);
  useEffect(() => {
    const hint = hasStoredV1Session();
    setSessionHint(hint);
    // 첫 페인트 스크립트는 문서를 처음 열 때만 돈다 — 다른 탭에서 로그인·로그아웃한 뒤 이 탭에서 홈으로 넘어오면 속성이 낡아 있다.
    document.documentElement.setAttribute(SESSION_ATTRIBUTE, hint ? 'member' : 'guest');
  }, []);
  // 로그인만 알면 되는 요청은 홈 응답을 기다리지 않고 세션 힌트로 바로 출발한다. 응답이 오면 응답이 이긴다.
  const signedIn = query.data ? isAuthenticated : sessionHint === true;
  const authMe = useV1AuthMe({ enabled: signedIn });
  const memberAccess = useMemberAccessStatus({ enabled: useMemberAccessExpected() });
  const [memberAccessHint, setMemberAccessHint] = useState(false);
  useEffect(() => { setMemberAccessHint(hasMemberAccessHint()); }, []);
  const chatRestricted = memberAccessHint || memberAccess.data?.active === true;
  // 힌트만 보고 먼저 부르므로 쿠키가 만료됐으면 401 이 온다 — 예상한 답이라 오류로 보고하지 않는다(힌트는 앱 셸 게이트가 지운다).
  // The unread badge sums these rows, so ask for the server's largest page instead of its default 20.
  const chatRooms = useV1ChatRooms({ enabled: signedIn && !chatRestricted, expectUnauthenticated: !query.data }, { limit: 50 });
  useV1ChatListSocket(isAuthenticated);
  const { showToast, toast } = useToast();
  const recordConsent = useRecordConsentNudge({
    enabled: isAuthenticated && onboardingCompleted,
    userId: authMe.data?.user.id ?? null,
    onGranted: () => showToast('공개했어요 · 설정의 경기 기록 공개에서 언제든 끌 수 있어요'),
    onDeclined: () => showToast('공개하지 않기로 했어요. 설정에서 바꿀 수 있어요'),
  });

  // 인증을 마칠 때까지 계속 보이는 상시 배너 — 닫을 수 있게 두면 한 번 닫은 사용자는
  // 왜 신청·등록이 막히는지 알 방법이 없어진다(조회는 열려 있어 화면상 정상으로 보인다).
  const activityProfileDeferred =
    isAuthenticated && authMe.data?.user.onboardingStatus === 'social_profile_deferred';
  const activityProfileNudge = activityProfileDeferred
    ? { onEnter: () => router.push(buildActivityProfileHref('/home')) }
    : undefined;
  // 정보 입력을 미룬 계정은 입력 화면에서 휴대폰 인증까지 함께 받으므로 인증 배너를 겹쳐 띄우지 않는다.
  const phoneVerifyNudge =
    isAuthenticated && !activityProfileDeferred && authMe.data?.verification?.phoneVerified === false
      ? { onVerify: () => router.push(buildPhoneVerifyHref('/home')) }
      : undefined;
  const fallback = getHomeViewModel();
  const chatUnreadCount = chatRooms.data?.items.reduce((sum, room) => sum + room.unreadCount, 0) ?? 0;
  // ─── 홈 배너 표시 상한 (Task 154 P2-1) ──────────────────────────────────────
  //
  // 각 배너는 자기 조건만 보고 뜨므로, 조건이 겹치면 넷이 한꺼번에 쌓여 인사말·통계·
  // 추천이 전부 접힘 아래로 밀린다. 어느 것을 이번 방문에 보여줄지 여기서 한 번에
  // 정한다 -- 판정 자체는 순수 함수(lib/home-banner-policy.ts)라 테스트로 고정돼 있다.
  //
  const teamActivity = query.data?.teamActivity ?? null;
  const bannerDecision = decideHomeBanners({
    phoneVerify: phoneVerifyNudge !== undefined || activityProfileNudge !== undefined,
    teamInvitation: Boolean(teamActivity?.pendingInvitations),
    joinRequests: Boolean(teamActivity?.pendingJoinRequests),
    recordConsent: recordConsent.nudge !== undefined,
  });

  // 팀 목록의 「내 팀」 줄 자리도 여기서 기억한다 — 대개 홈을 먼저 열어서, 이 기기의 첫 팀 목록도 자리를 잡고 뜬다.
  // `teamActivity` 가 null 이면 팀이 없는 게 아니라 서버가 계산하지 못한 것이라 기억을 바꾸지 않는다.
  const hasTeam = isAuthenticated ? teamActivity?.hasTeam : undefined;
  useEffect(() => {
    if (hasTeam !== undefined) writeTeamsMyTeamsMemory(hasTeam);
  }, [hasTeam]);
  const nonDataFallback = withoutHomeContent(fallback);

  if (query.isError) {
    return (
      <HomePageView
        model={{
          ...nonDataFallback,
          // 홈 요약이 실패해도 채팅 배지는 세션 힌트로 따로 온다.
          signedOut: !signedIn,
          network: true,
          chatUnreadCount,
          phoneVerifyNudge,
          activityProfileNudge,
        }}
      />
    );
  }

  return (
    <>
      <HomePageView
        model={
          query.data
            ? {
                ...toHomeModel(query.data, fallback, chatUnreadCount),
                recordConsentNudge: recordConsent.nudge,
                bannerDecision,
                phoneVerifyNudge,
                activityProfileNudge,
              }
            : { ...nonDataFallback, bannerDecision, chatUnreadCount, phoneVerifyNudge, activityProfileNudge }
        }
      />
      {toast}
    </>
  );
}
