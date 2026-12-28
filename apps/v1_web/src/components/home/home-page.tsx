import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, ShieldAlert, X } from 'lucide-react';
import { HomeAdBanner } from '@/components/ads/home-ad-banner';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { PendingReviewsCard } from '@/components/tournaments/pending-review-card';
import { LineupTodoCard } from '@/components/lineup/lineup-todo-card';
import { HomeStarterCard } from './home-starter-card';
import { NextGameCard } from './next-game-card';
import { HomeMatchFeed } from './home-match-feed';
import { MatchTypeSegment } from '@/components/v1-ui/match-type-segment';
import { TeamRequestBanner } from './team-request-banner';
import { GreetingSkeleton, HomeChatSkeleton, NextGameCardSkeleton, PendingReviewsSkeletonSlot } from './home-top-card-skeletons';
import {
  ChatIcon,
  ChevronRightIcon,
  MatchIcon,
  MyIcon,
  RefreshIcon,
  TeamMatchIcon,
  TeamsIcon,
  TrophyIcon,
} from '@/components/v1-ui/icons';
import { AlertBanner, Card, EmptyState, ErrorState, KPIStat, ListItem, NumberDisplay, SectionTitle, WeatherStrip } from '@/components/v1-ui/primitives';
import { optimizedCssUrl } from '@/lib/assets';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';
import { formatTournamentDateRangeShort } from '@/lib/date-utils';
import { competitionDetailHref } from '@/lib/fixture-detail-route';
import { userRecordResultLabel } from '@/components/public-game-records/result-label';
import { resultChipStyle } from '@/components/public-game-records/result-emphasis';
import { useV1AllTournaments, useV1LeagueMatches, useV1TeamMatches, useV1Tournaments } from '@/hooks/use-v1-api';
import type { V1TournamentListItem } from '@/types/api';
import type { V1PublicLeagueListItem } from '@/types/league-match';
import { FEATURED_MEDIA_PX, isRecruitingNow, TournamentHeroCard } from './tournament-hero-card';
import { toFeaturedLeague, toFeaturedTeamMatch } from './home-client-model';
import { FeaturedSlotSkeleton } from './featured-slot-skeleton';
import type { HomeChatRoom, HomeMatchCard, HomeQuickAction, HomeViewModel } from './home.types';
import { homeCapacity } from './home-capacity';
import { gaClick } from '@/lib/click-analytics';
import { HOME_MATCH_ATTRIBUTE, writeHomeTopCardsMemory } from '@/lib/home-layout-hint';
import { useHomeBlockHeight, useHomeHoldExpired, type HomeBlockPhase } from './use-home-block-height';

/** `.tm-match-card-media` 가 가장 넓어지는 폭 — 데스크톱 2열 그리드 한 칸(주 컬럼 688px). 모바일 레일은 220px. */
const HOME_MATCH_CARD_MEDIA_PX = 336;
const SIDEBAR_TOURNAMENT_COUNT = 4;
type SidebarBlock = ReturnType<typeof useHomeBlockHeight>;

export function HomePageView({ model }: { model: HomeViewModel }) {
  const [, refreshClock] = useState(0);
  const dash = model.signedOut || model.network;
  // 홈 홍보를 켠 대회만 서버가 거른다 — 열린 대회 전체를 쪽마다 받지 않는다. 옆 위젯은 목록 앞 4개면 된다.
  const tournaments = useV1AllTournaments({ status: 'open', promo: 'home' });
  const tournamentItems = tournaments.data ?? [];
  const sidebarTournaments = useV1Tournaments({ status: 'in_progress', limit: SIDEBAR_TOURNAMENT_COUNT });
  // 그룹 C 리그 발견성 감사(Task 153 Wave 3): 홈에는 관리자가 홍보를 켠 대회만 노출되고
  // 리그는 동급 프로모션이 전혀 없었다. 대회의 "오늘의 추천"은 V1Tournament의
  // promoHomeEnabled/promoHomeTitle 등 관리자 토글 필드(V1Tournament 모델)를 그대로
  // 따르는데, V1League 모델에는 그런 홍보 필드가 없다(schema.prisma 확인) — 새로 추가하려면
  // 백엔드 스키마 + 마이그레이션 + 어드민 편집 UI까지 필요해 이 프론트엔드 전용 감사
  // 수정의 범위를 벗어난다. 그래서 관리자 토글 대신 "진행 중(active)" 상태를 자동 홍보
  // 신호로 쓴다 — 어차피 진행 중 리그는 시즌 중 발견될수록 가치가 있고, 사이드바 위젯
  // 하나만 추가해 대회 히어로 카드처럼 메인 컬럼 밀도(오늘의 추천)는 건드리지 않는다.
  const leagues = useV1LeagueMatches({ state: 'active', limit: 4 });
  const leagueItems = leagues.data?.items ?? [];
  // "오늘의 추천"은 개인매치·대회·리그·팀매치를 모두 담는다 — 넷 다 **지금 신청할 수 있는 것**(모집 중,
  // 시작·마감 전)만. 개인매치는 홈 응답이 이미 그렇게 고르고, 대회는 관리자 홈 홍보 중
  // isRecruitingNow 인 것, 리그·팀매치는 홍보 토글이 없어 가장 가까운 한 건씩 자동으로 고른다.
  const now = Date.now();
  // TournamentHeroCard owns the promoHomeEnabled filter + sort — this only needs
  // to know whether *any* eligible item exists, to decide the section's visibility.
  const hasHomePromo = tournamentItems.some((item) => item.promoHomeEnabled && isRecruitingNow(item, now));
  // 신청 가능한 정규 리그 중 마감이 가장 가까운 것. 공개 목록이 비공개·보류 리그를 이미 뺀다.
  const openLeagues = useV1Tournaments({ kind: 'league', status: 'open', limit: 50 });
  const featuredLeagueItem = (openLeagues.data?.items ?? [])
    .filter((item) => isRecruitingNow(item, now))
    .sort((a, b) => (a.registrationDeadlineAt ?? '').localeCompare(b.registrationDeadlineAt ?? ''))[0];
  const featuredLeague = featuredLeagueItem ? toFeaturedLeague(featuredLeagueItem) : null;
  // 상대 팀을 구하는 일반 팀매치(리그 대진 제외) 중 시작이 가장 가까운 것. 서버가 모집 중·시작 전·마감 전만 준다.
  const teamMatches = useV1TeamMatches({ status: 'recruiting', kind: 'friendly', sort: 'recommended', limit: 1 });
  const featuredTeamMatchItem = teamMatches.data?.items[0];
  const featuredTeamMatch = featuredTeamMatchItem
    && featuredTeamMatchItem.startsAt !== null
    && Date.parse(featuredTeamMatchItem.startsAt) > now
    && (!featuredTeamMatchItem.deadlineAt || Date.parse(featuredTeamMatchItem.deadlineAt) > now)
    ? toFeaturedTeamMatch(featuredTeamMatchItem) : null;
  const hasUpcomingRecommendation = hasHomePromo || Boolean(featuredLeague) || Boolean(featuredTeamMatch);
  useEffect(() => {
    if (!hasUpcomingRecommendation) return;
    const timer = window.setInterval(() => refreshClock((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [hasUpcomingRecommendation]);
  // `isLoading`(= isPending && isFetching) 이 아니라 `isPending`(= 아직 데이터가 없다)을 본다.
  // 서버 렌더에서는 쿼리가 돌지 않아 isFetching 이 false → isLoading 도 false 라, 이 조건이
  // **"아직 모름"을 "없음"으로** 읽고 섹션을 통째로 빼 버렸다. 그래서 서버 HTML 에 슬롯이
  // 아예 없다가 하이드레이션(느린 기기에서 10초)이 끝나는 순간 통째로 나타나 아래를 밀었다
  // (alpha 실측: CLS 0.549 중 0.319 가 이 한 번의 등장이다).
  // isPending 은 서버에서도 true 이므로 슬롯이 첫 HTML 부터 자리를 잡는다.
  // model.statsLoading(= 홈 응답 미도착)도 "아직 모름"이다. 이게 빠지면, 로컬 캐시 복원으로
  // tournaments.isPending 이 이미 false 인 재방문에서 홍보 대회가 하나도 없으면 섹션 자체가
  // 사라졌다가 홈 응답이 도착하며 통째로 삽입된다 — 슬롯 안에서 자리를 잡아 봐야 소용없다.
  // 리그·팀매치도 같다: 홍보 대회·추천 매치가 없는 계정은 이 둘이 유일한 추천이라, 늦게 도착하면
  // 섹션이 접혔다가 다시 끼어든다.
  const featuredPending =
    tournaments.isPending || model.statsLoading || openLeagues.isPending || teamMatches.isPending;
  const hasFeaturedMatch = Boolean(model.featuredMatch);
  const hasFeaturedContent =
    model.network ||
    hasFeaturedMatch ||
    tournaments.isError ||
    hasHomePromo ||
    Boolean(featuredLeague) ||
    Boolean(featuredTeamMatch);
  const showFeaturedBlock = hasFeaturedContent || featuredPending;
  // 조회 오류는 "추천이 없었다"가 아니고, 손님·로그아웃 직후의 응답은 이 기기의 다음 로그인 사용자 몫의 기억이 아니다.
  const featuredSettled =
    !featuredPending && !model.network && !tournaments.isError && !openLeagues.isError && !teamMatches.isError && !model.signedOut;
  useEffect(() => {
    if (featuredSettled) writeHomeTopCardsMemory({ featured: hasFeaturedContent, featuredMatch: hasFeaturedMatch });
  }, [featuredSettled, hasFeaturedContent, hasFeaturedMatch]);
  // 첫 페인트는 CSS 가 같은 속성으로 첫 칸을 감춘다. 뜬 뒤에는 요소째 빼야 뒤 카드가 `:only-child` 폭을 처음부터 받는다.
  const [matchSlotExpected, setMatchSlotExpected] = useState(true);
  useEffect(() => setMatchSlotExpected(document.documentElement.getAttribute(HOME_MATCH_ATTRIBUTE) !== '0'), []);
  const showMatchSlotSkeleton = model.statsLoading && matchSlotExpected;
  // 카드도 다른 자리표시도 없이 답만 기다리는 동안 — 잡아 둔 블록이 제목만 남지 않게 한 칸 높이의 자리표시를 그린다.
  const showTailSlotSkeleton = !hasFeaturedContent && !showMatchSlotSkeleton && !tournaments.isPending && featuredPending;
  // 추천이 있을지 아직 모른다 — 기억이 없는 첫 방문이면 그 아래(채팅·추천 매치·모바일 사이드바)를 이 동안 보이지 않게 둔다(home.css).
  // 처음 문서를 받을 때의 상한은 인라인 스크립트가 따로 건다 — 이 타이머는 앱 안에서 넘어와 홈이 새로 그려질 때의 상한이다.
  const featuredUndecided = !hasFeaturedContent && featuredPending;
  const holdExpired = useHomeHoldExpired(featuredUndecided);
  const featuredHold = featuredUndecided && !holdExpired ? 'true' : undefined;
  const listPhase = (list: { isPending: boolean; isError: boolean }): HomeBlockPhase =>
    list.isPending ? 'pending' : dash || list.isError ? undefined : 'settled';
  const topBlock = useHomeBlockHeight('top', model.topCards);
  const featuredBlock = useHomeBlockHeight('featured', featuredPending ? 'pending' : featuredSettled && hasFeaturedContent ? 'settled' : undefined);
  const noticesBlock = useHomeBlockHeight('notices', model.statsLoading ? 'pending' : dash ? undefined : 'settled');
  const tournamentsBlock = useHomeBlockHeight('tournaments', listPhase(sidebarTournaments));
  const leaguesBlock = useHomeBlockHeight('leagues', listPhase(leagues));
  const hasRecommendedMatches = model.network || model.recommendedMatches.length > 0;
  const weatherPermission = model.weatherPermission ?? 'prompt';
  const weatherPermissionCopy = getWeatherPermissionCopy(weatherPermission);
  const weatherLocationNotice = getWeatherLocationNotice(weatherPermission);
  const showStarter = !dash && model.teamActivity?.hasTeam === false;
  const invitationBanner =
    model.bannerDecision.nudge === 'teamInvitation' && model.teamActivity?.pendingInvitations ? (
      <TeamRequestBanner kind="teamInvitation" invitations={model.teamActivity.pendingInvitations} />
    ) : null;

  // 셸 승격(U25): title/activeTab/showSearch는 route-chrome/fragments/home.ts의 정적 테이블로
  // 옮겼다. hasNewNotification·floatingSlot은 model(런타임 상태) 의존이라 여기서 override로
  // 밀어넣는다.
  useShellOverride({
    hasNewNotification: model.hasNewNotification && !model.network,
    floatingSlot: <HomeChatFloatingButton model={model} />,
  });

  return (
    <>
      <h1 className="sr-only">Teameet 홈</h1>
      {/*
       * .tm-home-desktop: display:contents on mobile → transparent to layout.
       * display:grid on desktop → 2-column dashboard (main | sidebar).
       * .tm-home-main / .tm-home-sidebar: display:contents on mobile so their
       * children flow in DOM order; on desktop they become flex columns that
       * slot into grid-column 1 and 2 respectively.
       */}
      <div className="tm-home-desktop">

        {/* ── LEFT: main content column ─────────────────────────────────── */}
        <div className="tm-home-main">

          <MatchTypeSegment active="all" />

          {/* 광고 배너 — 추천 콘텐츠 유무와 무관하다. 광고가 없으면 아무것도 그리지 않아 자리도 남지 않는다. */}
          <HomeAdBanner />

          {/* 홈은 좌우 여백을 섹션마다 각자 준다(.tm-section-title 등 20px). 배너들은 그게 없어
              카드가 화면 끝에서 끝까지 늘어나 아래 콘텐츠의 여백선과 어긋났다(390 실측: 배너
              0~390 vs 다른 카드 20~370). 배너 슬롯이 그 여백을 책임진다. */}
          <div className="tm-home-banner-slot" {...topBlock}>
            {/* 다음 경기는 유도 배너 예산 밖이다 -- 배너가 아니라 오늘의 정보라 조건이 맞으면 항상 맨 위에
                온다. 팀이 없는 새 가입자에게는 같은 자리가 "먼저 해 볼 일"이 된다. */}
            {/* 데이터 전에는 지난 방문에 있던 카드 자리만 같은 높이로 잡는다 — 늦게 끼어들어 아래를 미는 것을 막는다(D6). */}
            {model.teamActivity?.nextGame ? (
              <NextGameCard game={model.teamActivity.nextGame} />
            ) : model.authPending ? (
              <div className="tm-home-when-member">
                <NextGameCardSkeleton />
              </div>
            ) : null}
            {/* 팀이 없는데 초대가 와 있으면 새 팀을 만들기보다 초대에 답하는 게 먼저다(W3-V7). */}
            {showStarter ? invitationBanner : null}
            {showStarter ? <HomeStarterCard /> : null}
            {/* Task 154 P2-1: 조건이 맞아도 이번 방문에 선택된 유도 배너 하나만 렌더한다.
                차단성인 휴대폰 인증은 이 예산 밖이라 조건만 맞으면 항상 보인다 --
                밀려서 안 보이면 사용자는 신청이 왜 거부되는지 알 길이 없다.
                판정은 model.bannerDecision(lib/home-banner-policy.ts) 하나로 모았다. */}
            {model.phoneVerifyNudge ? (
              <BlockingNudgeBanner
                title="휴대폰 본인인증이 필요해요"
                description="인증해야 대회 신청·팀 활동을 할 수 있어요."
                actionLabel="인증하기"
                onAction={model.phoneVerifyNudge.onVerify}
              />
            ) : null}
            {model.activityProfileNudge ? (
              <BlockingNudgeBanner
                title="활동 정보를 입력해 주세요"
                description="이름·생년월일·휴대폰 인증이 필요해요."
                actionLabel="입력하기"
                onAction={model.activityProfileNudge.onEnter}
              />
            ) : null}
            {showStarter ? null : invitationBanner}
            {model.bannerDecision.nudge === 'joinRequests' && model.teamActivity?.pendingJoinRequests ? (
              <TeamRequestBanner kind="joinRequests" joinRequests={model.teamActivity.pendingJoinRequests} />
            ) : null}
            {model.bannerDecision.nudge === 'recordConsent' && model.recordConsentNudge ? (
              <RecordConsentNudgeBanner recordConsentNudge={model.recordConsentNudge} />
            ) : null}
          {/* 남은 후기 유도 — 홈에는 대회 후기 전용 바텀시트 모달만 있어서 경기 후기는
              마이 메뉴 서브텍스트 한 줄 말고 알릴 길이 없었다. 마이페이지와 같은 컴포넌트를
              써서 두 화면의 숫자가 갈리지 않게 한다(남은 게 없으면 스스로 null). */}
            {model.bannerDecision.nudge === 'pendingReviews' ? (
              <PendingReviewsCard layout="row" />
            ) : model.bannerDecision.nudge === 'undecided' ? (
              <div className={model.authPending ? 'tm-home-when-member' : undefined}>
                <PendingReviewsSkeletonSlot />
              </div>
            ) : null}
          </div>

          {model.notices[0] ? (
            <div className="tm-home-notice-line">
              <Link href={`/notices/${model.notices[0].id}`} style={{ display: 'contents' }}>
                <span className="tm-text-caption">{model.notices[0].title}</span>
              </Link>
              <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/notices">전체 보기</Link>
            </div>
          ) : null}

          {(sidebarTournaments.data?.items.length ?? 0) + leagueItems.length > 0 ? (
            <nav className="tm-home-live-strip" aria-label="진행 중인 대회와 리그">
              {(sidebarTournaments.data?.items ?? []).map((t) => (
                <Link key={t.id} className="tm-chip" href={competitionDetailHref({ isRegularLeague: t.kind === 'regular_league', competitionId: t.id })}>{t.title}</Link>
              ))}
              {leagueItems.map((l) => (
                <Link key={l.leagueId} className="tm-chip" href={`/tournaments/${l.leagueId}`}>{l.title}</Link>
              ))}
            </nav>
          ) : null}

          <HomeMatchFeed />

          {/* Greeting + activity stats */}
          <div className="tm-home-greeting-block" aria-busy={model.authPending || undefined}>
            {model.authPending ? <GreetingSkeleton className="tm-home-when-member" /> : null}
            <div className={`tm-text-label ${model.authPending ? 'tm-home-when-guest' : ''}`.trim()} style={{ color: 'var(--text-muted)' }}>
              {dash ? '안녕하세요' : `안녕하세요, ${model.viewerName}님`}
            </div>
            {/*
             * [taste-A] 통계 위계 후퇴: NumberDisplay 36→24 + 한 줄 컴팩트 스트립.
             * 통계가 인사말보다 시각 무게를 과점하던 위계 역전을 교정한다.
             * 두 항목을 gap 24px 수평 스트립으로 압축하고, 숫자 크기를 heading 레벨
             * (24px, --font-size-heading)로 낮춰 제목 레벨 아이덴티티를 유지하면서도
             * 히어로 카드·섹션 타이틀이 시각 우선순위를 되찾게 한다.
             */}
            <div className="tm-home-stats">
              <div>
                <div className="tm-text-micro" style={{ color: 'var(--text-muted)' }}>이번 달 경기</div>
                {/* 로딩 중엔 '-'(값이 없다는 뜻)와 구분되게 스켈레톤을 그린다 — 레이블은
                    그대로 둬서 데이터가 도착해도 줄 높이가 바뀌지 않는다. */}
                {model.statsLoading ? (
                  <StatValueSkeleton />
                ) : (
                  <NumberDisplay
                    value={dash ? '-' : model.stats.monthlyActivity}
                    unit={dash ? '' : '경기'}
                    size={24}
                    sub={
                      dash ? undefined : model.pendingApplicationsHref ? (
                        <Link className="tm-home-pending-link" href={model.pendingApplicationsHref}>
                          {model.stats.monthlyActivitySub}
                          <ChevronRightIcon size={12} strokeWidth={2} aria-hidden="true" />
                        </Link>
                      ) : (
                        model.stats.monthlyActivitySub
                      )
                    }
                  />
                )}
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="tm-text-micro" style={{ color: 'var(--text-muted)' }}>매너 점수</div>
                {model.statsLoading ? (
                  <StatValueSkeleton align="right" />
                ) : (
                  <NumberDisplay
                    value={dash ? '-' : model.stats.mannerScore}
                    /* 점수 없을 때(빈 sentinel '-')는 '점' 단위 숨김 → "- 점" 어색함 방지 */
                    unit={dash || model.stats.mannerScore === '-' ? '' : '점'}
                    size={24}
                    sub={
                      /* '-' 단독 문자는 의미 없으므로 리뷰 누적 안내로 대체. */
                      dash || model.stats.mannerScoreSub === '-'
                        ? '경기 후 리뷰가 쌓이면 보여요'
                        : model.stats.mannerScoreSub
                    }
                  />
                )}
              </div>
            </div>
          </div>

          {/* Featured recommendation hero — 가로 캐러셀(스와이프) */}
          {/* aria-busy: 두 슬롯 중 **하나라도** 자리표시를 그리고 있으면 로딩이다.
              tournaments 만 보면, 대회 목록은 캐시돼 있고 홈 응답만 늦은 경우(추천 매치
              자리표시가 떠 있는데 aria-busy 는 꺼진 상태)를 놓친다. */}
          {/* 추천이 아직 하나도 없는 동안(= 자리표시뿐)은 지난 방문에 이 블록이 있었을 때만 보인다 —
              추천이 없는 계정이 약 300px 를 잡았다 접으며 아래(최근 채팅)를 끌어올리는 것을 막는다.
              진짜 추천이 도착하면 같은 요소가 그대로 보인다(lib/home-layout-hint.ts). */}
          {showFeaturedBlock ? (
          <div
            className={hasFeaturedContent ? 'tm-home-featured-block' : 'tm-home-featured-block tm-home-reserve-featured'}
            aria-busy={tournaments.isPending || model.statsLoading || undefined}
            {...featuredBlock}
          >
            {/* 같은 화면의 "추천 매치"·"최근 채팅" 과 같은 역할인데 인라인 tm-text-label(13px)
                이라 4px 작았다(2026-09-07 alpha 실측: 홈의 섹션 제목 역할 요소 28개 중 26개가
                13px). 공유 SectionTitle 로 옮겨 17px/700 로 통일한다 — DESIGN.md §2.1. */}
            <SectionTitle title="오늘의 추천" />
            <div className="tm-home-featured-carousel">
              {/* 추천 매치 슬롯도 **자리를 먼저 잡는다**. 이 카드는 /api/v1/home 응답으로 나타나는데
                  캐러셀의 0번 자리라, 늦게 끼어들면 이미 자리 잡은 대회 슬롯을 통째로 오른쪽으로
                  밀어낸다 — alpha 실측에서 남아 있던 CLS 0.1286 이 전부 이것이었다(10.7초에
                  자식 1개 → 2개로 바뀌는 중간 프레임을 포착했다).
                  model.statsLoading 은 "홈 응답이 아직 안 왔다"는 뜻으로 모델이 이미 쓰는
                  신호다(no-data fallback 경로에서만 true 로 설정된다).
                  지난 방문에 이 카드가 없었으면 잡지 않는다 — 빈 칸이 빠질 때 뒤 카드가 한 칸 옆으로 밀려 온다.
                  대가: 추천 매치가 생기거나 없어진 첫 방문은 한 번 어긋난다. */}
              {model.featuredMatch ? (
                <FeaturedMatchCard match={model.featuredMatch} network={model.network} signedOut={model.signedOut} onRetry={model.retry} />
              ) : showMatchSlotSkeleton ? (
                <FeaturedSlotSkeleton className="tm-home-reserve-match" eyebrow="오늘의 매치" title="추천 매치를 가져오고 있어요" />
              ) : null}
              {tournaments.isError ? (
                <Card pad={16}>
                  <ErrorState
                    title="대회 추천을 불러오지 못했어요"
                    message="잠시 후 다시 시도해 주세요."
                    onRetry={() => void tournaments.refetch()}
                    retryLabel="다시 불러오기"
                  />
                </Card>
              ) : (
                <TournamentHeroCard items={tournamentItems} loading={tournaments.isPending} />
              )}
              {/* 리그·팀매치는 늦게 와도 **뒤에 붙는다** — 앞 칸에 끼어들면 이미 자리 잡은 카드를
                  밀어낸다(위 추천 매치 슬롯의 CLS 사고와 같은 이유). */}
              {featuredLeague ? (
                <FeaturedMatchCard
                  match={featuredLeague}
                  network={false}
                  signedOut={model.signedOut}
                  eyebrow="정규 리그 · 모집 중"
                  href={`/tournaments/${featuredLeague.id}`}
                />
              ) : null}
              {featuredTeamMatch ? (
                <FeaturedMatchCard
                  match={featuredTeamMatch}
                  network={false}
                  signedOut={model.signedOut}
                  eyebrow="팀매치 · 상대 팀 모집 중"
                  href={`/team-matches/${featuredTeamMatch.id}`}
                />
              ) : null}
              {showTailSlotSkeleton ? <FeaturedSlotSkeleton eyebrow="모집 중" title="추천을 가져오고 있어요" /> : null}
            </div>
          </div>
          ) : null}

          <div className="tm-home-below-featured" data-featured-hold={featuredHold}>
          {/* 라인업을 아직 넣지 않은 경기가 있으면 가장 먼저 보여준다 — 놓치면 경기 당일에
              발을 구르게 되는 일이라, 추천 매치나 채팅보다 위에 온다. 할 일이 없으면
              컴포넌트가 스스로 아무것도 그리지 않으므로 빈 자리가 생기지 않는다. */}
          <LineupTodoCard enabled={!model.signedOut} />


          <HomeChatSummary model={model} />

          {/* Recommended matches — horizontal rail on mobile, wrapped grid on desktop */}
          {hasRecommendedMatches ? (
          <div className="tm-home-matches-block">
            <SectionTitle title="추천 매치" sub={model.network ? '다시 불러올게요' : '내 실력에 맞는 매치 추천'} action="전체보기" actionHref="/matches" />
            {model.network ? (
              <div className="tm-home-matches-error-wrap">
                {/* [P2 UX 라이팅] 능동형 + 해요체. role="alert"는 ErrorState 자체 루트에 이미
                    있어(primitives.tsx) 여기서 다시 걸면 중첩 live region이 된다 — 추가 안 함. */}
                <ErrorState title="목록을 불러오지 못했어요" message="아래 버튼으로 다시 불러올 수 있어요." onRetry={model.retry} retryLabel="다시 불러오기" />
              </div>
            ) : (
              <RecommendedMatchRail matches={model.recommendedMatches} />
            )}
          </div>
          ) : null}
          </div>{/* /tm-home-below-featured */}

        </div>{/* /tm-home-main */}

        {/* ── RIGHT: sticky sidebar ─────────────────────────────────────── */}
        <div className="tm-home-sidebar" data-featured-hold={featuredHold}>

          {/* Quick-action shortcuts: 매치 / 팀매치 / 팀 / 나의팀 */}
          <div className="tm-home-sidebar-quickgrid-wrap">
            <div className="tm-quick-grid">
              {model.quickActions.map((item) => (
                <QuickAction key={item.label} item={item} />
              ))}
            </div>
          </div>

          {/* Weather strip */}
          <div className="tm-home-sidebar-weather-wrap">
            {/* 인라인 style 제거 → home.css .tm-home-weather-head 규칙으로 이전 */}
            <div className="tm-home-weather-head">
              <div>
                <div className="tm-text-label">내 위치 날씨</div>
                {weatherPermissionCopy ? (
                  <div className="tm-text-caption" style={{ marginTop: 2 }}>
                    {weatherPermissionCopy}
                  </div>
                ) : null}
              </div>
              <button
                className="tm-btn tm-btn-icon tm-btn-neutral"
                type="button"
                onClick={model.refreshWeather}
                disabled={!model.refreshWeather || model.weatherRefreshing || weatherPermission === 'unsupported'}
                aria-label={model.weatherRefreshing ? '날씨 확인 중' : weatherPermission === 'granted' ? '현재 위치 날씨 다시 확인' : '위치 권한을 확인하고 날씨 보기'}
                title={model.weatherRefreshing ? '확인 중' : weatherPermission === 'granted' ? '날씨 다시 확인' : '위치로 날씨 보기'}
                {...gaClick('home_weather_refresh')}
              >
                <RefreshIcon size={18} strokeWidth={2.1} />
              </button>
            </div>
            <WeatherStrip {...model.weather} notice={weatherLocationNotice} />
          </div>

          {/* Notices */}
          <div>
            {/* .tm-home-sidebar-notices gives the panel a card surface on desktop.
                The inner div retains the original mobile inline padding. */}
            <div className="tm-home-sidebar-notices" {...noticesBlock}>
              <div className="tm-notice-head">
                <div className="tm-text-body-lg">공지사항</div>
                <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/notices" style={{ alignSelf: 'flex-end', padding: '0 4px' }}>
                  전체보기
                </Link>
              </div>
              {model.notices.length > 0 ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  {model.notices.map((notice) => (
                    <ListItem key={notice.id} title={notice.title} trailing={notice.trailing} href={`/notices/${notice.id}`} chev />
                  ))}
                </div>
              ) : (
                <SidebarNote subject="공지사항을" empty="새 공지사항이 없어요." loading={model.statsLoading} failed={model.network} />
              )}
            </div>
          </div>

          {/* 모바일은 본문의 대회·리그 줄이 대신한다. */}
          <div className="tm-home-desktop-only">
          {/* Upcoming tournaments — fills remaining sidebar height, avoids ~830px gap */}
          <SidebarTournamentsWidget items={sidebarTournaments.data?.items ?? []} loading={sidebarTournaments.isPending} failed={sidebarTournaments.isError} block={tournamentsBlock} />

          {/* 진행 중인 정규 리그 — 대회 위젯 바로 아래에 붙는다. 두 위젯이 인접해 보이는 이
              자리가 감사 C-3("리그"가 두 제품을 가리킴)의 핵심 지점이라, 여기서는 반드시
              "정규 리그"로 불러 대회(리그 방식 대회)와 구분한다. 위 주석 참조: promoHomeEnabled 같은
              관리자 토글이 리그엔 없어 자동으로 active 리그를 보여준다. */}
          <SidebarLeaguesWidget items={leagueItems} loading={leagues.isPending} failed={leagues.isError} block={leaguesBlock} />
          </div>

        </div>{/* /tm-home-sidebar */}

      </div>{/* /tm-home-desktop */}
    </>
  );
}

/**
 * 홈 통계 값 자리의 로딩 스켈레톤. NumberDisplay(size 24 + sub 한 줄)와 같은 세로 공간을
 * 차지해, 값이 도착해도 인사말 블록의 높이가 바뀌지 않는다.
 */
function StatValueSkeleton({ align = 'left' }: { align?: 'left' | 'right' }) {
  return (
    <div
      aria-hidden="true"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: align === 'right' ? 'flex-end' : 'flex-start',
        gap: 8,
        marginTop: 4,
      }}
    >
      <div className="tm-skeleton" style={{ width: 64, height: 24, borderRadius: 'var(--radius-chip)' }} />
      <div className="tm-skeleton" style={{ width: 92, height: 12, borderRadius: 'var(--radius-tight)' }} />
    </div>
  );
}

/** 날씨 제목 아래에 따로 말해야 하는 상태만 문구를 준다. 나머지는 띠가 말한다. */
function getWeatherPermissionCopy(permission: NonNullable<HomeViewModel['weatherPermission']>) {
  if (permission === 'checking') return '브라우저의 위치 허용 상태를 확인하고 있어요.';
  if (permission === 'denied') return '브라우저 설정에서 위치를 허용한 뒤 다시 확인해 주세요.';
  if (permission === 'unsupported') return '이 브라우저에서는 위치 기반 날씨를 사용할 수 없어요.';
  return null;
}

/** 버튼을 누르면 좌표가 Teameet와 외부 제공처로 나간다는 고지. 띠의 ⓘ 를 누르면 보인다. */
function getWeatherLocationNotice(permission: NonNullable<HomeViewModel['weatherPermission']>) {
  if (permission === 'granted') return '버튼을 누를 때만 Teameet와 날씨·지역 확인 제공처에 좌표를 1회 전송해요.';
  if (permission === 'prompt' || permission === 'checking') return '버튼을 누르면 권한을 요청하고 Teameet와 날씨·지역 확인 제공처에 좌표를 1회 전송해요.';
  return undefined;
}

function HomeChatSummary({ model }: { model: HomeViewModel }) {
  const router = useRouter();
  const unreadLabel = model.chatStatus === 'restricted' ? '회원 조회 중 접근 제한' : model.chatUnreadCount > 0 ? `읽지 않은 메시지 ${model.chatUnreadCount}개` : '새 메시지 없음';
  const guestPrompt = (
    <Card pad={16} className="tm-home-chat-empty">
      <div className="tm-text-body-lg">로그인하면 매치와 팀 채팅을 이어볼 수 있어요.</div>
      <Link className="tm-btn tm-btn-sm tm-btn-primary" href="/login" style={{ marginTop: 12 }}>
        로그인하기
      </Link>
    </Card>
  );
  const memberBody = (() => {
    if (model.chatStatus === 'restricted') return (
      <Card pad={16} className="tm-home-chat-empty">
        <div className="tm-text-body-lg">회원 조회 중에는 채팅을 볼 수 없어요</div>
        <p className="tm-text-caption">조회를 마치려면 상단의 관리자 복귀를 눌러 주세요.</p>
      </Card>
    );
    if (model.signedOut && !model.authPending) return guestPrompt;

    // 지난 방문에 본 줄 수만큼 자리를 잡는다 — 짧은 카드로 있다가 방 목록이 들어오며 아래를 미는 것을 막는다(D6).
    if (model.chatStatus === 'loading') return <HomeChatSkeleton />;

    if (model.chatStatus === 'error') {
      return (
        <Card pad={16} className="tm-home-chat-empty">
          <ErrorState title="채팅방을 불러오지 못했어요" message="다시 불러오거나 채팅 목록으로 이동해 보세요." onRetry={model.chatRetry} retryLabel="다시 불러오기" />
        </Card>
      );
    }

    if (model.chatRooms.length === 0) {
      // 빈 상태 = 그래픽(대화는 경기에서 시작된다) → 무슨 상태 → 다음 행동. 예전엔 테두리 카드 + 문구 2줄뿐이었다.
      return (
        <EmptyState
          illustration={{ name: 'chat-empty' }}
          title="아직 열려 있는 채팅방이 없어요"
          sub="매치에 참가하거나 팀에 가입하면 채팅방이 생겨요."
          cta="매치 둘러보기"
          onCta={() => router.push('/matches')}
        />
      );
    }

    return (
      <div className="tm-home-chat-list">
        {model.chatRooms.map((room) => (
          <HomeChatRoomRow key={room.id} room={room} />
        ))}
      </div>
    );
  })();

  // 홈 요약 전에는 로그인 여부를 서버 렌더에서 모른다 — 두 모양을 다 두고 <html> 속성 CSS 가 하나만 보인다.
  const body = model.authPending && model.chatStatus !== 'restricted' ? (
    <>
      <div className="tm-home-when-member">{memberBody}</div>
      <div className="tm-home-when-guest">{guestPrompt}</div>
    </>
  ) : memberBody;

  return (
    <section className="tm-home-chat-block" aria-labelledby="home-chat-title">
      <SectionTitle id="home-chat-title" title="최근 채팅" sub={unreadLabel} action="전체보기" actionHref={model.chatHref} />
      {body}
    </section>
  );
}

function HomeChatRoomRow({ room }: { room: HomeChatRoom }) {
  return (
    <Link className={`tm-pressable tm-home-chat-row ${room.unreadCount > 0 ? 'tm-home-chat-row-unread' : ''}`} href={room.href}>
      <div className="tm-home-chat-icon" aria-hidden="true">
        <ChatIcon size={18} strokeWidth={2.1} />
      </div>
      <div className="tm-home-chat-copy">
        <div className="tm-home-chat-title-line">
          {/* 행 제목이 바로 아래 마지막 메시지(tm-text-caption 12px)와 1px 차이였다 —
              홈 레일 카드 제목과 같은 역할이므로 같은 클래스를 쓴다(DESIGN.md §2.1). */}
          <span className="tm-text-card-title line-clamp-1">{room.title}</span>
          <span className="tm-badge tm-badge-grey tm-badge-sm">{room.typeLabel}</span>
        </div>
        <div className={`tm-text-caption line-clamp-1 ${room.unreadCount > 0 ? 'tm-home-chat-last-unread' : ''}`}>
          {room.lastMessage}
        </div>
      </div>
      <div className="tm-home-chat-meta">
        {room.time ? <span className="tm-text-micro">{room.time}</span> : null}
        {room.unreadCount > 0 ? (
          <span className="tm-home-chat-row-count tab-num" aria-label={`읽지 않은 메시지 ${room.unreadCount}개`}>
            {room.unreadCount}
          </span>
        ) : null}
      </div>
    </Link>
  );
}

function HomeChatFloatingButton({ model }: { model: HomeViewModel }) {
  return (
    <Link
      className="tm-floating-fab tm-home-chat-fab"
      href={model.chatHref}
      aria-label="채팅"
    >
      <ChatIcon size={22} strokeWidth={2.2} />
      {model.chatUnreadCount > 0 ? (
        <span className="tm-floating-count tab-num" aria-hidden="true">{model.chatUnreadCount}</span>
      ) : null}
    </Link>
  );
}

/**
 * 경기 기록 공개 동의 유도 배너 (Task 154 P0-3).
 *
 * 형태는 `PushNudgeBanner` 를 그대로 따른다 -- 아이콘 + 문구 2줄 + 닫기, 그리고 CTA 는
 * 아래 줄로 분리. 390px 에서 한 줄에 다 넣으면 문구 자리가 남지 않는다는 그쪽 주석의
 * 판단이 여기서도 그대로 적용된다.
 *
 * 다른 점은 **문구가 아니라 숫자와 실제 기록으로 이유를 준다**는 것이다. "공개할까요?" 만으로는
 * 왜 지금 나에게 뜨는지 알 수 없고, 켜고 나서 뭐가 달라지는지도 모른다. 서버가 계산한
 * `pendingCount`(지금 켜면 즉시 공개될 경기 수)와 가장 최근 대기 기록 한 줄을 앞세워 그 둘을
 * 한 번에 답한다 -- 이 숫자가 0 인 사용자에겐 배너 자체가 뜨지 않으므로 "0경기" 는 렌더되지 않는다.
 * X 는 "지금 대기 중인 경기만 넘김"이라 새 경기가 생기면 다시 뜬다. 영영 뜨지 않게 하는 거절은
 * 맨 아래 글자 버튼 「공개하지 않을래요」 -- 공개하기보다 눈에 덜 띄게 두어 공개하려는 흐름을 가리지 않는다.
 */
function RecordConsentNudgeBanner({
  recordConsentNudge,
}: {
  recordConsentNudge: NonNullable<HomeViewModel['recordConsentNudge']>;
}) {
  return (
    <Card pad={16} style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span
          aria-hidden="true"
          style={{
            flexShrink: 0,
            width: 36,
            height: 36,
            borderRadius: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--blue-soft)',
            color: 'var(--blue700)',
          }}
        >
          <Eye size={18} strokeWidth={2} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="tm-text-label">
            {recordConsentNudge.pendingCount}경기가 공개를 기다려요
          </div>
          <div className="tm-text-caption" style={{ marginTop: 2 }}>
            {recordConsentNudge.mentionsRanking
              ? '공개하면 프로필과 득점·도움 순위에 내 이름이 나와요.'
              : '공개하면 프로필에 내 기록이 나와요.'}
          </div>
        </div>
        <button
          type="button"
          aria-label="경기 기록 공개 안내 닫기"
          className="tm-pressable"
          style={{ flexShrink: 0, padding: 8, minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={recordConsentNudge.onDismiss}
          {...gaClick('home_record_consent', { option: 'dismiss' })}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {recordConsentNudge.latestRecord ? (
        <div
          className="tm-on-tint"
          style={{
            marginTop: 12,
            padding: 12,
            borderRadius: 'var(--radius-control)',
            background: 'var(--surface-soft)',
          }}
        >
          <div style={{ fontSize: 'var(--font-size-caption)', color: 'var(--text-body)' }}>
            {recordConsentNudge.latestRecord.caption}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
            {recordConsentNudge.latestRecord.result ? (
              <span style={resultChipStyle(recordConsentNudge.latestRecord.result)}>
                {userRecordResultLabel(recordConsentNudge.latestRecord.result)}
              </span>
            ) : null}
            <span style={{ fontSize: 'var(--font-size-body-sm)', fontWeight: 600, color: 'var(--text-strong)' }}>
              {recordConsentNudge.latestRecord.matchup}
            </span>
          </div>
          <div style={{ fontSize: 'var(--font-size-caption)', color: 'var(--text-body)', marginTop: 4, fontWeight: 600 }}>
            {recordConsentNudge.latestRecord.stats}
          </div>
        </div>
      ) : null}
      {recordConsentNudge.errorMessage ? (
        <div style={{ marginTop: 12 }}>
          <AlertBanner tone="error" message={recordConsentNudge.errorMessage} />
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        {/* 무엇이 공개되는지 확인할 경로를 항상 함께 둔다 -- 개인정보 공개를 "보지 않고
            버튼 한 번"으로 켜게 만들지 않기 위한 것이다. */}
        <Link
          href="/my/settings/record-consent"
          className="tm-btn tm-btn-sm tm-btn-neutral"
          style={{ flex: 1, minHeight: 44 }}
          {...gaClick('home_record_consent', { option: 'learn' })}
        >
          어떤 기록인지 보기
        </Link>
        <button
          type="button"
          className="tm-btn tm-btn-sm tm-btn-primary"
          style={{ flex: 1, minHeight: 44 }}
          disabled={recordConsentNudge.saving}
          onClick={recordConsentNudge.onGrant}
          {...gaClick('home_record_consent', { option: 'open' })}
        >
          {recordConsentNudge.granting ? '적용 중' : '공개하기'}
        </button>
      </div>
      <button
        type="button"
        className="tm-btn tm-btn-sm tm-btn-ghost tm-btn-block"
        style={{ marginTop: 4, minHeight: 44 }}
        disabled={recordConsentNudge.saving}
        onClick={recordConsentNudge.onDecline}
        {...gaClick('home_record_consent', { option: 'decline' })}
      >
        공개하지 않을래요
      </button>
    </Card>
  );
}

function BlockingNudgeBanner({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}) {
  // 슬롯의 다른 카드처럼 아래 여백을 스스로 가진다 — 유도 배너와 함께 뜨면(별개 예산) 둘이 붙지 않게.
  return (
    <Card pad={16} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
      <span
        aria-hidden="true"
        style={{
          flexShrink: 0,
          width: 36,
          height: 36,
          borderRadius: 10,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--orange-soft)',
          color: 'var(--orange700)',
        }}
      >
        <ShieldAlert size={18} strokeWidth={2} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="tm-text-label">{title}</div>
        <div className="tm-text-caption" style={{ marginTop: 2 }}>{description}</div>
      </div>
      <button
        type="button"
        className="tm-btn tm-btn-sm tm-btn-primary"
        style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        onClick={onAction}
      >
        {actionLabel}
      </button>
    </Card>
  );
}

/** 진입점별 SVG 아이콘 — label 첫 글자 텍스트 대체 금지(a11y: 컬러만으로 정보 전달 방지). */
function QuickActionIcon({ item }: { item: HomeQuickAction }) {
  const iconProps = { size: 20, strokeWidth: 2, 'aria-hidden': true } as const;
  switch (item.key) {
    case 'matches':
      return <MatchIcon {...iconProps} />;
    case 'team_matches':
      return <TeamMatchIcon {...iconProps} />;
    case 'teams':
      return <TeamsIcon {...iconProps} />;
    case 'my_team':
      return <MyIcon {...iconProps} />;
    default:
      // key 미지정 항목은 MatchIcon을 기본값으로 사용(라벨 텍스트 아이콘 금지).
      return <MatchIcon {...iconProps} />;
  }
}

function QuickAction({ item }: { item: HomeQuickAction }) {
  const content = (
    <>
      {/*
       * [taste-A] 퀵액션 아이콘 색 강조 낮춤 — 아이콘만 컬러, 배경은 중립.
       * 기존: orange·green·blue 배경이 동시에 노출 → 다중 강조색 충돌(R-C1 위반 경계).
       * 변경: 배경은 통일 var(--grey100), 아이콘 컬러만 item.color로 종목/기능 식별.
       * 아이콘+라벨 텍스트 병행으로 컬러만으로 정보 전달하지 않는다(R-C3 준수).
       * grey100 사용 이유: 부모 .tm-quick-grid가 --grey50이라 동일 토큰을 재참조하면
       * 44px 타일 경계가 사라진다 — 이 도메인의 기존 중립 아이콘칩 패턴
       * (.tm-weather-icon-cloud/.tm-weather-icon-fog, globals.css)과 동일하게 한 단계
       * 진한 grey100으로 타일 경계를 확보한다.
       * 배경색은 .tm-quick-icon(globals.css)이 담당 — 다크에서는 --grey100(#1c1e24)이
       * 그리드 배경과의 명도차가 거의 없어 :root.dark 오버라이드로 --grey150(#20222a)을 쓴다.
       */}
      <div className="tm-quick-icon" style={{ color: item.color }}>
        <QuickActionIcon item={item} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
        <span className="tm-text-label" style={{ color: 'var(--text-strong)', textAlign: 'center', lineHeight: 1.2 }}>
          {item.label}
        </span>
        {item.sub ? (
          <span className="tm-text-micro" style={{ color: 'var(--text-muted)', textAlign: 'center', lineHeight: 1.2 }}>
            {item.sub}
          </span>
        ) : null}
      </div>
    </>
  );

  if (item.disabled || !item.href) {
    return (
      <button className="tm-pressable tm-quick-action" disabled type="button" aria-label={`${item.label} - 현재 이용할 수 없어요`}>
        {content}
      </button>
    );
  }

  return (
    <Link className="tm-pressable tm-quick-action" href={item.href} aria-label={item.label}>
      {content}
    </Link>
  );
}

function FeaturedMatchCard({
  match,
  network,
  signedOut,
  onRetry,
  eyebrow,
  href,
}: {
  match: HomeMatchCard;
  network: boolean;
  signedOut: boolean;
  onRetry?: () => void;
  /** 개인매치가 아닌 카드(리그·팀매치)의 머리말. 없으면 개인매치 추천 문구. */
  eyebrow?: string;
  /** 개인매치가 아닌 카드의 상세 경로. 없으면 개인매치 상세. */
  href?: string;
}) {
  const capacity = homeCapacity(match.currentParticipants, match.maxParticipants);
  const eyebrowText = eyebrow ?? (signedOut ? '랜덤 추천 매치' : match.reason ?? '관심 종목 기반 추천');
  const card = (
    <Card pad={0} className="tm-featured-card" style={{ overflow: 'hidden' }}>
      {/* 사진이 없으면 목업 사진을 깔지 않고 종목 그래픽을 그린다 — 예전엔 모든 추천 카드가
          같은 스톡 사진 한 장이라 서로 다른 실제 매치가 구분되지 않았다(웨이브 8). */}
      {/* 미디어 밴드는 사진이 있든 없든 같은 비율(2:1)이다. 그래픽 카드만 밴드가 커지면
          같은 그리드 행의 사진 카드가 텍스트만 위에 뜬 채 아래가 비어 보인다
          (alpha 실측 2026-09-07: 그래픽 308px vs 사진 152px). */}
      <div
        className={`tm-featured-media${!network && !match.imageUrl ? ' tm-home-featured-stack' : ''}`}
        style={network ? { background: 'var(--grey100)' } : match.imageUrl ? { background: `${optimizedCssUrl(match.imageUrl, FEATURED_MEDIA_PX)} center/cover` } : undefined}
      >
        {!network && !match.imageUrl ? (
          <div className="tm-match-hero-graphic">
            <SportIllustration sizes="(min-width: 1024px) 128px, 112px" sport={match.sportLabel} />
          </div>
        ) : null}
        {!network && match.imageUrl ? (
          <div className="tm-featured-overlay">
            <div className="tm-featured-text">
              <div className="tm-text-micro tm-featured-eyebrow">
                {eyebrowText}
              </div>
              <div className="tm-text-subhead tm-featured-headline" style={{ marginTop: 4 }}>
                {match.title}
              </div>
            </div>
          </div>
        ) : null}
      </div>
      {/* 사진이 없으면 흰 글씨 오버레이를 쓸 수 없어 카피를 밴드 아래로 내린다. */}
      {!network && !match.imageUrl ? (
        <div className="tm-featured-stack-copy">
          <div className="tm-text-micro tm-featured-eyebrow">
            {eyebrowText}
          </div>
          <div className="tm-text-subhead tm-featured-headline" style={{ marginTop: 4 }}>
            {match.title}
          </div>
        </div>
      ) : null}
      <div className={network ? 'tm-featured-content' : 'tm-featured-content tm-featured-content-with-cta'}>
        {network ? (
          <ErrorState title="목록을 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={onRetry} retryLabel="다시 불러오기" />
        ) : (
          <>
            <div className="tm-featured-copy">
              <div className="tm-text-body-lg">{match.venue}</div>
              <div
                className="tm-text-caption tm-featured-meta"
                style={{ marginTop: 8, display: 'flex', alignItems: 'center', columnGap: 8, rowGap: 4, flexWrap: 'wrap' }}
              >
                <span style={{ color: 'var(--text-strong)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                  {match.date} {match.time}
                </span>
                {capacity ? (
                  <>
                    <span style={{ fontVariantNumeric: 'tabular-nums', display: 'inline-flex', alignItems: 'baseline', gap: 2 }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-strong)' }}>{capacity.current}/{capacity.max}</span>
                      <span className="tm-text-micro" style={{ color: 'var(--text-muted)' }}>명</span>
                    </span>
                    {capacity.almostFull ? <span className="tm-badge tm-badge-orange">마감 임박</span> : null}
                  </>
                ) : null}
              </div>
            </div>
            {/* 카드 CTA 는 secondary(outline) 다. 홈은 추천 매치·추천 대회 카드가 여러 장
                이어서, 카드마다 solid 파란 버튼을 두면 한 화면에 primary 가 5개까지 생긴다
                (alpha 실측 2026-09-07). solid 는 화면 최상위 행동(알림 받기·인증하기 같은
                nudge) 하나에만 남긴다 — DESIGN.md 의 시각 절제·위계 기준.
                카드 전체가 이미 상세로 가는 링크라 이 버튼은 행동의 반복이기도 하다. */}
            <span
              className="tm-btn tm-btn-outline tm-btn-sm tm-featured-cta"
              aria-hidden="true"
            >
              {match.actionLabel ?? '신청하기'}
            </span>
          </>
        )}
      </div>
    </Card>
  );

  return network ? card : (
    <Link className="tm-featured-link tm-pressable" href={href ?? `/matches/${match.id}`}>
      {card}
    </Link>
  );
}

/** 사이드바 목록에 실을 것이 없을 때의 한 줄. 아직 모르거나 실패한 것을 「없어요」라고 말하지 않는다. */
function SidebarNote({ subject, empty, loading, failed }: { subject: string; empty: string; loading?: boolean; failed: boolean }) {
  return (
    <div
      className="tm-text-caption"
      style={{ color: 'var(--text-muted)', paddingTop: 8 }}
      aria-busy={loading || undefined}
      role={loading || failed ? 'status' : undefined}
    >
      {loading ? `${subject} 가져오고 있어요…` : failed ? `${subject} 불러오지 못했어요.` : empty}
    </div>
  );
}

/**
 * 사이드바 대회 위젯 — 지금 진행 중(in_progress)인 대회 목록(최대 4개). 제목의 "진행 중"과 상태 이름이 같은 말이어야 한다.
 * 우측 사이드바 하단의 빈 공간(~830px)을 채워 레이아웃 균형을 맞춘다.
 * 모바일(<1024px)에서는 display:contents인 .tm-home-sidebar 덕분에 DOM 순서상 notices 아래에 자연스럽게 흐른다.
 */
function SidebarTournamentsWidget({ items, loading, failed, block }: { items: V1TournamentListItem[]; loading: boolean; failed: boolean; block: SidebarBlock }) {
  const visibleItems = items.slice(0, SIDEBAR_TOURNAMENT_COUNT);

  return (
    <div className="tm-home-sidebar-notices" {...block}>
      <div className="tm-notice-head">
        <div className="tm-text-body-lg">진행 중인 대회</div>
        <Link
          className="tm-btn tm-btn-sm tm-btn-ghost"
          href="/tournaments"
          style={{ alignSelf: 'flex-end', padding: '0 4px' }}
        >
          전체보기
        </Link>
      </div>

      {visibleItems.length === 0 ? (
        <SidebarNote subject="대회 목록을" empty="지금 진행 중인 대회가 없어요." loading={loading} failed={failed} />
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {visibleItems.map((t) => {
            const dateLabel = formatTournamentDateRangeShort(t.scheduledAt, t.scheduledEndAt);
            return (
              <Link
                key={t.id}
                href={competitionDetailHref({ isRegularLeague: t.kind === 'regular_league', competitionId: t.id })}
                className="tm-pressable"
                aria-label={`대회 상세 보기 — ${t.title}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 12px',
                  borderRadius: 10,
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  minHeight: 44,
                }}
              >
                <span
                  // 2026-08-11: 순수 내비게이션 카드 아이콘 — 무채색 통일(마이허브 메뉴와 동일 근거)
                  // 2026-08-12: [인라인 style 우선순위 fix] 배경을 인라인으로 두면 다크모드
                  // 전용 클래스 오버라이드(.tm-tournament-widget-icon, globals.css)가 절대
                  // 못 이겨서 배지가 여전히 카드에 녹아 사라졌다 — 배경은 CSS 클래스로만 관리.
                  className="tm-tournament-widget-icon"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    width: 32,
                    height: 32,
                    borderRadius: 'var(--radius-chip)',
                    color: 'var(--text-strong)',
                  }}
                  aria-hidden="true"
                >
                  <TrophyIcon size={16} strokeWidth={2} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-card-title line-clamp-1">
                    {t.title}
                  </div>
                  <div
                    className="tm-text-micro"
                    style={{ color: 'var(--text-muted)', marginTop: 2, display: 'flex', alignItems: 'baseline', gap: 2, flexWrap: 'wrap' }}
                  >
                    {t.sport.name}
                    {dateLabel ? ` · ${dateLabel}` : ''}
                    {' · '}
                    {/* [P1 숫자:단위 2:1 + tabular-nums] 팀 수.
                        [R-T2] 단위(9px)가 하한(12px)에 3px 미달 — 알파 실측
                        최다 위반. 숫자:단위 크기비로 위계를 주던 것을 굵기
                        위계(숫자 600, 단위 기본)로 옮기고 둘 다 12px로 맞춘다
                        (R-T3 "강조는 weight로"와도 합치). 부모 div가
                        flexWrap:wrap이라 폭이 늘어도 줄바꿈으로 흡수된다. */}
                    <span style={{ fontVariantNumeric: 'tabular-nums', display: 'inline-flex', alignItems: 'baseline', gap: 1 }}>
                      <span style={{ fontWeight: 600 }}>{t.confirmedCount}/{t.teamCount}</span>
                      <span style={{ fontSize: 12 }}>팀</span>
                    </span>
                  </div>
                </div>
                <ChevronRightIcon size={14} strokeWidth={2} style={{ flexShrink: 0, color: 'var(--text-muted)' }} aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

// 대회 위젯(SidebarTournamentsWidget)과 같은 카드 관례 — 컴포넌트 파일 상단 주석 참조:
// V1League엔 promoHomeEnabled 같은 관리자 토글이 없어 "진행 중(active)" 상태를 그대로
// 홍보 신호로 쓴다. 아이콘도 같은 TrophyIcon을 재사용한다 — 대회와 리그는 같은 "대회
// 유형" 축이라(둘 다 경쟁 컨테이너) 리그 전용 아이콘을 새로 만드는 대신 그 관례를
// 그대로 따른다.
function SidebarLeaguesWidget({ items, loading, failed, block }: { items: V1PublicLeagueListItem[]; loading: boolean; failed: boolean; block: SidebarBlock }) {
  const visibleItems = items.slice(0, 4);

  return (
    <div className="tm-home-sidebar-notices" {...block}>
      <div className="tm-notice-head">
        <div className="tm-text-body-lg">진행 중인 정규 리그</div>
        <Link
          className="tm-btn tm-btn-sm tm-btn-ghost"
          /* 리그 목록은 통합 목록으로 넘어갔다(2026-09-01) — 리다이렉트를 한 번 더 타지
             않도록 **직접** 보낸다. 개별 리그 링크(아래)는 그대로다. */
          href="/tournaments?kind=league"
          style={{ alignSelf: 'flex-end', padding: '0 4px' }}
        >
          전체보기
        </Link>
      </div>

      {visibleItems.length === 0 ? (
        <SidebarNote subject="정규 리그 목록을" empty="현재 진행 중인 정규 리그가 없어요." loading={loading} failed={failed} />
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {visibleItems.map((l) => {
            const dateLabel = formatTournamentDateRangeShort(l.startsOn, l.endsOn);
            return (
              <Link
                key={l.leagueId}
                href={`/tournaments/${l.leagueId}`}
                className="tm-pressable"
                aria-label={`정규 리그 상세 보기 — ${l.title}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 12px',
                  borderRadius: 10,
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  minHeight: 44,
                }}
              >
                <span
                  className="tm-tournament-widget-icon"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    width: 32,
                    height: 32,
                    borderRadius: 'var(--radius-chip)',
                    color: 'var(--text-strong)',
                  }}
                  aria-hidden="true"
                >
                  <TrophyIcon size={16} strokeWidth={2} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-card-title line-clamp-1">
                    {l.title}
                  </div>
                  <div
                    className="tm-text-micro"
                    style={{ color: 'var(--text-muted)', marginTop: 2, display: 'flex', alignItems: 'baseline', gap: 2, flexWrap: 'wrap' }}
                  >
                    {l.sport.name}
                    {dateLabel ? ` · ${dateLabel}` : ''}
                    {' · '}
                    <span style={{ fontVariantNumeric: 'tabular-nums', display: 'inline-flex', alignItems: 'baseline', gap: 1 }}>
                      <span style={{ fontWeight: 600 }}>{l.teamCount}</span>
                      <span style={{ fontSize: 12 }}>팀 참가</span>
                    </span>
                  </div>
                </div>
                <ChevronRightIcon size={14} strokeWidth={2} style={{ flexShrink: 0, color: 'var(--text-muted)' }} aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RecommendedMatchRail({ matches }: { matches: HomeMatchCard[] }) {
  return (
    <div className="tm-match-rail">
      {matches.map((match) => {
        const capacity = homeCapacity(match.currentParticipants, match.maxParticipants);

        return (
        <Link key={match.id} className="tm-pressable tm-match-card" href={`/matches/${match.id}`}>
          <div
            className={`tm-match-card-media${match.imageUrl ? '' : ' tm-match-media-sport'}`}
            style={match.imageUrl ? { background: `${optimizedCssUrl(match.imageUrl, HOME_MATCH_CARD_MEDIA_PX)} center/cover` } : undefined}
          >
            {match.imageUrl ? null : <SportIllustration sizes="132px" sport={match.sportLabel} />}
          </div>
          <div style={{ padding: 16 }}>
            <div className="tm-text-micro" style={{ color: 'var(--blue700)' }}>{match.sportLabel}</div>
            {/* minHeight 36 → 40: 2줄 예약 높이라 line-height(18→20)와 함께 올린다.
                줄이지 않으면 제목 2줄일 때 카드 높이가 다시 흔들린다. */}
            <div className="tm-text-card-title line-clamp-2" style={{ marginTop: 4, minHeight: 40 }}>
              {match.title}
            </div>
            <div className="tm-match-card-footer">
              {/* #8: 잔여 자리 ≤3일 때 인원 수치를 orange로 + 텍스트 강조 */}
              {/* [P1 숫자:단위 2:1 + tabular-nums] 인원수 조판: 숫자 font-weight 700, 단위는
                  굵기(600)로만 recede — [R-T2] 단위가 9px(하한 3px 미달)였던 것을
                  ambient tm-text-micro(12px, globals.css)와 맞춰 12로 올림. */}
              {capacity?.almostFull ? (
                <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 2, fontVariantNumeric: 'tabular-nums' }}>
                  <span className="tm-text-micro" style={{ color: 'var(--orange700)', fontWeight: 700 }}>
                    {capacity.current}/{capacity.max}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--orange700)', fontWeight: 600 }}>명</span>
                  <span className="tm-badge tm-badge-orange" style={{ marginLeft: 2 }}>마감 임박</span>
                </span>
              ) : capacity ? (
                <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 1, fontVariantNumeric: 'tabular-nums' }}>
                  <span className="tm-text-micro" style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
                    {capacity.current}/{capacity.max}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>명</span>
                </span>
              ) : (
                /* 인원을 모르면 숫자를 지어내지 않는다. 액션 라벨이 오른쪽 끝에 그대로 남도록
                   빈 자리만 유지한다(footer 가 space-between 이라 자리가 없으면 라벨이 왼쪽으로 붙는다). */
                <span aria-hidden="true" />
              )}
              <span className="tm-text-label tab-num" style={{ color: 'var(--text-strong)' }}>
                {match.actionLabel}
              </span>
            </div>
          </div>
        </Link>
        );
      })}
    </div>
  );
}
