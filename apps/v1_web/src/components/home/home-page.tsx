import Link from 'next/link';
import { Eye, ShieldAlert, X } from 'lucide-react';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { PendingReviewsCard } from '@/components/tournaments/pending-review-card';
import { LineupTodoCard } from '@/components/lineup/lineup-todo-card';
import { HomeStarterCard } from './home-starter-card';
import { NextGameCard } from './next-game-card';
import { HomeBanner, HomeCompetitions } from './home-hero';
import { HomeMatchFeed } from './home-match-feed';
import { MatchTypeSegment } from '@/components/v1-ui/match-type-segment';
import { TeamRequestBanner } from './team-request-banner';
import { NextGameCardSkeleton, PendingReviewsSkeletonSlot } from './home-top-card-skeletons';
import { ChatIcon, ChevronRightIcon } from '@/components/v1-ui/icons';
import { AlertBanner, Card } from '@/components/v1-ui/primitives';
import { userRecordResultLabel } from '@/components/public-game-records/result-label';
import { resultChipStyle } from '@/components/public-game-records/result-emphasis';
import type { HomeViewModel } from './home.types';
import { gaClick } from '@/lib/click-analytics';
import { useHomeBlockHeight } from './use-home-block-height';

export function HomePageView({ model }: { model: HomeViewModel }) {
  const dash = model.signedOut || model.network;
  const topBlock = useHomeBlockHeight('top', model.topCards);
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
    <div className="tm-browse">
      <h1 className="sr-only">Teameet 홈</h1>
      <MatchTypeSegment active="all" />

      <div className="tm-home-hero">
        <div className="tm-home-hero-mine">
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
          <LineupTodoCard enabled={!model.signedOut} />
        </div>
        <HomeBanner />
        {model.notices[0] ? (
          <div className="tm-home-notice-line">
            <span className="tm-home-notice-label">공지</span>
            <Link className="tm-home-notice-title tm-text-label" href={`/notices/${model.notices[0].id}`}>{model.notices[0].title}</Link>
            <Link className="tm-btn tm-btn-sm tm-btn-ghost" href="/notices"><span className="tm-home-notice-more">전체 보기</span><ChevronRightIcon size={15} strokeWidth={2} aria-hidden="true" /></Link>
          </div>
        ) : null}
        <HomeCompetitions />
      </div>

      <HomeMatchFeed />
    </div>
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
