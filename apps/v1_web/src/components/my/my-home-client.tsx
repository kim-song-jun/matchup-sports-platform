'use client';

import { ErrorState } from '@/components/v1-ui/primitives';
import {
  useV1MyTeams,
  useV1Notifications,
  useV1Profile,
  useV1ReceivedInvitations,
  useV1TeamContactSummary,
} from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { emailVerifyNudgeTarget } from './email-verify-nudge';
import { MyHomePageView } from './my-home-view';
import { useMyScheduleMonthPreload } from './my-schedule-calendar-card';
import { myHomeModel } from './my.view-model';

// Kept apart from my-api-clients.tsx: /my loads this module, and that file carries every /my/* settings screen.
export function MyHomePageClient() {
  // The calendar below mounts only after the profile arrives; its chunk can download meanwhile.
  useMyScheduleMonthPreload();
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

function notificationUnreadCount(data: unknown) {
  if (typeof data === 'object' && data && 'unreadCount' in data) {
    const count = (data as { unreadCount?: unknown }).unreadCount;
    return typeof count === 'number' ? count : 0;
  }
  return 0;
}
