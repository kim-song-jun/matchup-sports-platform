'use client';

import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/v1-ui/toast';
import { useV1ChatRooms, useV1Home } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { useV1ChatListSocket } from '@/hooks/use-v1-realtime-socket';
import { hasMemberAccessHint, useMemberAccessExpected, useMemberAccessStatus } from '@/hooks/use-member-access';
import { v1Post } from '@/lib/api-client';
import { trackEvent } from '@/lib/analytics';
import { observeHomeNavigation } from '@/lib/home-analytics';
import { buildPhoneVerifyHref } from '@/components/auth/phone-verification/phone-verify-route';
import { buildActivityProfileHref } from '@/lib/activity-profile-required';
import type { V1ResolveLocationResponse } from '@/types/api';
import { HomePageView } from './home-page';
import { EMPTY_WEATHER, getIdleWeather, toHomeChatRooms, toHomeModel, withoutHomeContent } from './home-client-model';
import type { HomeViewModel } from './home.types';
import { getHomeViewModel } from './home.view-model';
import { useHomeHoldExpired } from './use-home-block-height';
import { useRecordConsentNudge } from './use-record-consent-nudge';
import { HOME_CHAT_ROW_LIMIT, refreshHomeBlockHeights, SESSION_ATTRIBUTE, writeHomeTopCardsMemory, type HomeTopCardsMemory } from '@/lib/home-layout-hint';
import { hasStoredV1Session } from '@/lib/session-storage';
import { writeTeamsMyTeamsMemory } from '@/lib/teams-my-teams-hint';
import { decideHomeBanners } from '@/lib/home-banner-policy';
import { usePendingReviewsSummary } from '@/components/tournaments/pending-review-card';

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
  useLayoutEffect(() => {
    if (hasStoredV1Session()) refreshHomeBlockHeights();
  }, []);
  // 로그인만 알면 되는 요청은 홈 응답을 기다리지 않고 세션 힌트로 바로 출발한다. 응답이 오면 응답이 이긴다.
  const signedIn = query.data ? isAuthenticated : sessionHint === true;
  const authPending = !query.data;
  const authMe = useV1AuthMe({ enabled: signedIn });
  const memberAccess = useMemberAccessStatus({ enabled: useMemberAccessExpected() });
  const [memberAccessHint, setMemberAccessHint] = useState(false);
  useEffect(() => { setMemberAccessHint(hasMemberAccessHint()); }, []);
  const chatRestricted = memberAccessHint || memberAccess.data?.active === true;
  // 힌트만 보고 먼저 부르므로 쿠키가 만료됐으면 401 이 온다 — 예상한 답이라 오류로 보고하지 않는다(힌트는 앱 셸 게이트가 지운다).
  // The unread badge sums these rows, so ask for the server's largest page instead of its default 20.
  const chatRooms = useV1ChatRooms({ enabled: signedIn && !chatRestricted, expectUnauthenticated: !query.data }, { limit: 50 });
  useV1ChatListSocket(isAuthenticated);
  const {
    weather,
    permission: weatherPermission,
    refreshing: weatherRefreshing,
    refresh: refreshWeather,
  } = useCurrentLocationWeather();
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
  // 후기 카드는 자기 데이터를 직접 가져와 0건이면 스스로 사라진다. 그 사실을 모르고
  // 자리를 내주면 그 방문엔 유도 배너가 하나도 안 보이므로, 같은 훅으로 총계를 먼저
  // 확인한다(React Query 가 dedupe 하므로 요청은 늘지 않는다).
  const pendingReviews = usePendingReviewsSummary();
  const pendingReviewsKnown = !pendingReviews.loading;
  const recordConsentKnown = !authMe.isPending && !recordConsent.pending;
  // 홈 응답 뒤에도 맨 위 카드를 정하는 답이 남아 있으면 자리표시를 두고 기다린다. 상한을 넘기면 온 답만으로 그린다.
  const topCardsUnknown = isAuthenticated && !(pendingReviewsKnown && recordConsentKnown);
  const holdExpired = useHomeHoldExpired(topCardsUnknown);
  const holdTopCards = topCardsUnknown && !holdExpired;
  const teamActivity = query.data?.teamActivity ?? null;
  const bannerDecision = decideHomeBanners({
    phoneVerify: phoneVerifyNudge !== undefined || activityProfileNudge !== undefined,
    teamInvitation: authPending ? 'unknown' : Boolean(teamActivity?.pendingInvitations),
    joinRequests: authPending ? 'unknown' : Boolean(teamActivity?.pendingJoinRequests),
    recordConsent: holdTopCards && !recordConsentKnown ? 'unknown' : recordConsent.nudge !== undefined,
    pendingReviews: holdTopCards && !pendingReviewsKnown ? 'unknown' : pendingReviews.total > 0,
  });

  const canRememberLayout = isAuthenticated && !topCardsUnknown;
  const topCards: HomeViewModel['topCards'] = authPending || holdTopCards ? 'pending' : canRememberLayout ? 'settled' : undefined;
  const shownNextGame = Boolean(teamActivity?.nextGame);
  const shownNudgeShape = nudgeSkeletonShape(bannerDecision.nudge, pendingReviews.eventRemaining > 0 && pendingReviews.tournamentItems.length > 0);
  useEffect(() => {
    if (canRememberLayout) writeHomeTopCardsMemory({ nextGame: shownNextGame, pendingReviews: shownNudgeShape });
  }, [canRememberLayout, shownNextGame, shownNudgeShape]);
  // 팀 목록의 「내 팀」 줄 자리도 여기서 기억한다 — 대개 홈을 먼저 열어서, 이 기기의 첫 팀 목록도 자리를 잡고 뜬다.
  // `teamActivity` 가 null 이면 팀이 없는 게 아니라 서버가 계산하지 못한 것이라 기억을 바꾸지 않는다.
  const hasTeam = isAuthenticated ? teamActivity?.hasTeam : undefined;
  useEffect(() => {
    if (hasTeam !== undefined) writeTeamsMyTeamsMemory(hasTeam);
  }, [hasTeam]);
  // 채팅 줄 수는 방 목록이 실제로 도착했을 때만 기억한다 — 조회가 실패하거나 제한된 계정은 「방이 0개」가 아니다.
  const shownChatRooms = chatRooms.data ? Math.min(chatRooms.data.items.length, HOME_CHAT_ROW_LIMIT) : null;
  useEffect(() => {
    if (isAuthenticated && !chatRestricted && shownChatRooms !== null) writeHomeTopCardsMemory({ chatRooms: shownChatRooms });
  }, [isAuthenticated, chatRestricted, shownChatRooms]);

  const chatStatus: HomeViewModel['chatStatus'] = chatRestricted ? 'restricted' : !(signedIn || authPending) ? 'ready' : chatRooms.isPending ? 'loading' : chatRooms.isError ? 'error' : 'ready';
  const chatRoomSummaries = !chatRestricted && chatRooms.data?.items ? toHomeChatRooms(chatRooms.data.items) : [];
  const nonDataFallback = withoutHomeContent(fallback);

  if (query.isError) {
    return (
      <>
        <HomePageView
          model={{
            ...nonDataFallback,
            // 홈 요약이 실패해도 채팅은 세션 힌트로 따로 온다 — 로그인한 사람에게 손님 안내를 띄우지 않는다.
            signedOut: !signedIn,
            network: true,
            hasNewNotification: false,
            chatUnreadCount,
            chatStatus,
            chatRooms: chatRoomSummaries,
            weather: weather ?? EMPTY_WEATHER,
            weatherPermission,
            weatherRefreshing,
            refreshWeather,
            retry: () => void query.refetch(),
            chatRetry: () => void chatRooms.refetch(),
            phoneVerifyNudge,
            activityProfileNudge,
          }}
        />
      </>
    );
  }

  return (
    <>
      <HomePageView
        model={
          query.data
            ? {
                ...toHomeModel(query.data, fallback, () => void query.refetch(), chatUnreadCount, weather),
                chatStatus,
                chatRooms: chatRoomSummaries,
                weatherPermission,
                weatherRefreshing,
                refreshWeather,
                recordConsentNudge: recordConsent.nudge,
                bannerDecision,
                topCards,
                phoneVerifyNudge,
                activityProfileNudge,
                chatRetry: () => void chatRooms.refetch(),
              }
            : { ...nonDataFallback, statsLoading: true, authPending, bannerDecision, topCards, chatUnreadCount, chatStatus, chatRooms: chatRoomSummaries, weather: weather ?? EMPTY_WEATHER, weatherPermission, weatherRefreshing, refreshWeather, phoneVerifyNudge, activityProfileNudge, chatRetry: () => void chatRooms.refetch() }
        }
      />
      {toast}
    </>
  );
}

/** 지금 뜬 유도 배너와 같은 높이의 뼈대. 기록 공개 카드는 더 길지만 윗부분이 `double` 과 같고, 모자란 높이는 재어 둔 값이 채운다. */
function nudgeSkeletonShape(nudge: HomeViewModel['bannerDecision']['nudge'], bothReviewKinds: boolean): HomeTopCardsMemory['pendingReviews'] {
  if (nudge === null || nudge === 'undecided') return null;
  return nudge === 'recordConsent' || (nudge === 'pendingReviews' && bothReviewKinds) ? 'double' : 'single';
}

function useCurrentLocationWeather() {
  const [weather, setWeather] = useState<HomeViewModel['weather'] | null>(null);
  const [permission, setPermission] = useState<NonNullable<HomeViewModel['weatherPermission']>>('checking');
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setPermission('unsupported');
      return;
    }

    if (!navigator.permissions?.query) {
      setPermission('prompt');
      return;
    }

    let active = true;
    let status: PermissionStatus | null = null;
    const syncPermission = () => {
      if (!active || !status) return;
      setPermission(status.state);
      if (status.state === 'denied') setWeather(null);
    };

    void navigator.permissions.query({ name: 'geolocation' }).then((nextStatus) => {
      if (!active) return;
      status = nextStatus;
      syncPermission();
      status.addEventListener('change', syncPermission);
    }).catch(() => {
      if (active) setPermission('prompt');
    });

    return () => {
      active = false;
      status?.removeEventListener('change', syncPermission);
    };
  }, []);

  const refresh = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setPermission('unsupported');
      return () => undefined;
    }

    let cancelled = false;

    setRefreshing(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        setPermission('granted');
        try {
          const { latitude, longitude } = position.coords;
          const params = new URLSearchParams({
            latitude: latitude.toFixed(2),
            longitude: longitude.toFixed(2),
            current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
            wind_speed_unit: 'ms',
            timezone: 'auto',
          });
          const [weatherResult, regionResult] = await Promise.allSettled([
            fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`),
            v1Post<V1ResolveLocationResponse>('/master/regions/resolve-location', {
              latitude,
              longitude,
              locationConsentAccepted: true,
            }),
          ]);
          if (weatherResult.status !== 'fulfilled' || !weatherResult.value.ok) {
            const status = weatherResult.status === 'fulfilled' ? weatherResult.value.status : 'unknown';
            throw new Error(`Weather request failed: ${status}`);
          }
          const body = (await weatherResult.value.json()) as OpenMeteoCurrentWeatherResponse;
          const current = body.current;
          if (!current) throw new Error('Weather response missing current conditions');
          const region = regionResult.status === 'fulfilled' ? formatWeatherRegionName(regionResult.value.region) : null;

          if (!cancelled) {
            setWeather({
              city: region ?? '현재 위치',
              temp: Math.round(current.temperature_2m),
              cond: weatherCodeLabel(current.weather_code),
              wind: roundOne(current.wind_speed_10m),
              feelsLike: Math.round(current.apparent_temperature),
              icon: weatherCodeIcon(current.weather_code),
              status: region ? '현재 위치 기준' : undefined,
            });
          }
        } catch {
          if (!cancelled) {
            setWeather((current) => current ?? { city: '현재 위치', temp: '-', cond: '날씨를 불러오지 못했어요', wind: '-' });
          }
        } finally {
          if (!cancelled) setRefreshing(false);
        }
      },
      (error) => {
        if (!cancelled) {
          if (error.code === error.PERMISSION_DENIED) {
            setPermission('denied');
            setWeather(null);
          }
          setRefreshing(false);
        }
      },
      { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000, timeout: 8000 },
    );

    return () => {
      cancelled = true;
    };
  }, []);

  return {
    weather: weather ?? getIdleWeather(permission),
    permission,
    refreshing,
    refresh: () => void refresh(),
  };
}

type OpenMeteoCurrentWeatherResponse = {
  current?: {
    temperature_2m: number;
    apparent_temperature: number;
    weather_code: number;
    wind_speed_10m: number;
  };
};

function formatWeatherRegionName(region: V1ResolveLocationResponse['region']) {
  if (!region) return null;
  const parent = region.parent?.name?.trim();
  const name = region.name?.trim();
  if (parent && name && parent !== name) return `${parent} ${name}`;
  return name || parent || null;
}

function roundOne(value: number) {
  return Math.round(value * 10) / 10;
}

function weatherCodeLabel(code: number) {
  if (code === 0) return '맑음';
  if ([1, 2].includes(code)) return '대체로 맑음';
  if (code === 3) return '흐림';
  if ([45, 48].includes(code)) return '안개';
  if ([51, 53, 55, 56, 57].includes(code)) return '이슬비';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return '비';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return '눈';
  if ([95, 96, 99].includes(code)) return '뇌우';
  return '날씨 정보 없음';
}

function weatherCodeIcon(code: number): NonNullable<HomeViewModel['weather']['icon']> {
  if (code === 0) return 'sun';
  if ([1, 2].includes(code)) return 'cloud-sun';
  if (code === 3) return 'cloud';
  if ([45, 48].includes(code)) return 'fog';
  if ([51, 53, 55, 56, 57].includes(code)) return 'drizzle';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rain';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if ([95, 96, 99].includes(code)) return 'thunderstorm';
  return 'cloud';
}
