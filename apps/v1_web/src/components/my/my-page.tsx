import Link from 'next/link';
import { CalendarDays, Award,
  BarChart3,
  Bell,
  ClipboardList,
  Crown,
  Dumbbell,
  FileText,
  KeyRound,
  LucideProps,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Moon,
  Pencil,
  Plus,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Star,
  UserCheck,
  Users,
  ListOrdered,
} from 'lucide-react';
import { LogoutButton } from '@/components/auth/logout-button';
import { buildPhoneVerifyHref } from '@/components/auth/phone-verification/phone-verify-route';
import { EmailVerifyBanner } from './email-verify-banner';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/v1-ui/icons';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AlertBanner, Card, EmptyState, ErrorState, KPIStat, ListItem } from '@/components/v1-ui/primitives';
import { MyPlayerCardSection, useMyPlayerCardAbsent } from './my-player-card-section';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { NotificationBellLink } from '@/components/v1-ui/notification-bell';
import { MyTodoSection } from './my-todo-section';
import { useV1PublicProfile } from '@/hooks/use-v1-api';
import { MyScheduleCalendarCard } from './my-schedule-calendar-card';
import type {
  MyActivityViewModel,
  MyHomeViewModel,
  MyInvitationsViewModel,
  MyJoinApplicationItem,
  MyJoinApplicationsViewModel,
  MyMatch,
  MyMatchesViewModel,
  MyMenuItem,
  MyMenuSection,
  MyTeam,
  MyTeamsViewModel,
  NotificationSettingsViewModel,
  ProfileEditViewModel,
  SettingsViewModel,
} from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { gaClick } from '@/lib/click-analytics';

/** Lucide 아이콘 이름 → 컴포넌트 매핑. view-model의 icon 문자열을 참조함. */
const MENU_ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  MessageCircle,
  CalendarDays,
  Award,
  ListOrdered,
  ClipboardList,
  Plus,
  Users,
  Star,
  Dumbbell,
  Settings,
  MapPin,
  Bell,
  Moon,
  FileText,
  KeyRound,
  LogOut,
  Mail,
  Pencil,
  Send,
  ShieldCheck,
  UserCheck,
  Smartphone,
};

export function MyHomePageView({ model }: { model: MyHomeViewModel }) {
  // 셸 승격(U36): title/activeTab은 route-chrome/fragments/my-home.ts의 정적 테이블에 있다.
  // 알림 점과 상단 버튼(알림·설정)만 여기서 override로 밀어넣는다(§0.4-3).
  useShellOverride({
    hasNewNotification: model.hasNewNotification,
    topbarActions: (
      <>
        <NotificationBellLink className="tm-btn tm-btn-icon tm-btn-ghost" forceUnread={model.hasNewNotification} prefetch={false} />
        <Link className="tm-btn tm-btn-icon tm-btn-ghost" href="/my/settings" aria-label="설정">
          <Settings size={21} strokeWidth={2} aria-hidden="true" />
        </Link>
      </>
    ),
  });
  const shortcuts = [
    { option: 'chat', label: '채팅', href: '/chat', Icon: MessageCircle, badge: model.chatBadge, badgeLabel: `답장을 기다리는 컨택 ${model.chatBadge}건` },
    { option: 'teams', label: '내 팀', href: '/my/teams', Icon: Users, badge: 0 },
    { option: 'activity', label: '내 활동', href: '/my/activity', Icon: BarChart3, badge: model.invitationBadge, badgeLabel: `받은 초대 ${model.invitationBadge}건` },
    { option: 'player_card', label: '선수 카드', href: '/my/player-card', Icon: Award, badge: 0 },
  ];

  return (
    <>
      <h1 className="sr-only">마이페이지</h1>
      <div className="tm-my-shell tm-my-home-shell tm-content-enter">
        {model.emailVerifyNudgeUserId ? (
          <EmailVerifyBanner userId={model.emailVerifyNudgeUserId} className="tm-my-top-notice" />
        ) : null}
        <div className="tm-my-desktop-layout">
          <div className="tm-my-desktop-sidebar">
            {model.userId !== null ? (
              <Link className="tm-my-profile-row tm-pressable" href={`/users/${encodeURIComponent(model.userId)}`}>
                <UserAvatar imageUrl={model.profileImageUrl} size={48} />
                <span className="tm-my-row-body">
                  <span className="tm-text-body-lg">{model.name}</span>
                  <span className="tm-text-caption">{model.meta}</span>
                </span>
                <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
              </Link>
            ) : null}
            <nav className="tm-my-shortcuts" aria-label="바로가기">
              {shortcuts.map(({ option, label, href, Icon, badge, badgeLabel }) => (
                <Link key={href} className="tm-my-shortcut tm-pressable" href={href} {...gaClick('my_shortcut', { option })}>
                  <span className="tm-my-shortcut-icon" aria-hidden="true"><Icon size={20} strokeWidth={1.75} /></span>
                  <span>{label}</span>
                  {badge ? <span className="tm-my-shortcut-badge tab-num" aria-label={badgeLabel}>{badge}</span> : null}
                </Link>
              ))}
            </nav>
            {/* 데스크톱에는 모바일 상단 바가 없어 설정 버튼을 여기 둔다. */}
            <div className="tm-show-desktop">
              <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href="/my/settings">설정</Link>
            </div>
          </div>
          <div className="tm-my-desktop-main">
            {model.userId !== null ? (
              <>
                <MyTodoSection phoneVerified={model.phoneVerified} />
                <MyScheduleCalendarCard />
              </>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}

export function MyActivityPageView({ model }: { model: MyActivityViewModel }) {
  const [inbox, ...rest] = model.sections;
  return (
    <div className="tm-my-shell tm-content-enter">
      <div className="tm-my-settings-desktop">
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref="/my">
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">내 활동</h1>
        </div>
        {inbox ? <MenuSection section={inbox} /> : null}
        <Card pad={16}>
          <div className="tm-my-activity-stats">{model.stats.map((stat) => <KPIStat key={stat.label} {...stat} />)}</div>
        </Card>
        {rest.map((section) => <MenuSection key={section.title} section={section} />)}
      </div>
    </div>
  );
}

export function MyPlayerCardPageView({ userId, name, profileImageUrl, slot }: {
  userId: string;
  name: string;
  profileImageUrl: string | null;
  slot?: { hidden: boolean; shape: 'rect' | 'shield' };
}) {
  const absent = useMyPlayerCardAbsent(userId, slot);
  // 조회 실패는 숨김과 다르다 — 같은 쿼리라 요청은 하나다.
  const publicProfile = useV1PublicProfile(userId);
  const failed = publicProfile.isError && !publicProfile.data;
  return (
    <div className="tm-my-shell tm-content-enter">
      <div className="tm-my-settings-desktop">
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref="/my">
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">선수 카드</h1>
        </div>
        {failed ? (
          <ErrorState message="선수 카드를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void publicProfile.refetch()} />
        ) : absent ? (
          <EmptyState
            title="선수 카드가 보이지 않아요"
            sub="카드를 숨겼다면 설정에서 다시 켤 수 있어요."
            cta="선수 카드 설정"
            ctaHref="/my/settings/player-card"
          />
        ) : (
          <MyPlayerCardSection userId={userId} displayName={name} profileImageUrl={profileImageUrl} slot={slot} />
        )}
      </div>
    </div>
  );
}

export function MyMatchesPageView({ model }: { model: MyMatchesViewModel }) {
  const joined = model.mode === 'joined';
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로
  // 옮겼다(정적).
  return (
      <div className="tm-my-shell tm-my-matches-desktop tm-content-enter">
        {/* Desktop page head — hidden on mobile via tm-show-desktop */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">내 매치</h1>
        </div>
        {/* 선택 상태를 primary 로 칠하면 "이 화면의 주요 행동"으로 읽힌다(§14) — 칩으로 표현한다. */}
        <div className="tm-segment-row">
          <Link className={`tm-chip ${joined ? 'tm-chip-active' : ''}`} href={`/my/matches/joined${model.typeFilter === 'all' ? '' : `?type=${model.typeFilter}`}`} aria-current={joined ? 'page' : undefined}>신청·참여 매치</Link>
          <Link className={`tm-chip ${!joined ? 'tm-chip-active' : ''}`} href={`/my/matches/created${model.typeFilter === 'all' ? '' : `?type=${model.typeFilter}`}`} aria-current={!joined ? 'page' : undefined}>생성한 매치</Link>
        </div>
        <div className="tm-team-form-chip-row" role="group" aria-label="매치 유형" style={{ marginTop: 12 }}>
          {model.filters.map((filter) => (
            <Link
              key={filter.key}
              className={`tm-chip ${model.typeFilter === filter.key ? 'tm-chip-active' : ''}`}
              href={filter.href}
              aria-current={model.typeFilter === filter.key ? 'page' : undefined}
            >
              {filter.label}
            </Link>
          ))}
        </div>
        {model.loading ? <PageSkeleton variant="list" /> : null}
        {model.error ? (
          <ErrorState
            title="매치 목록을 불러오지 못했어요"
            message="잠시 후 다시 시도해 주세요."
            onRetry={model.onRetry}
            retryLabel="다시 불러오기"
          />
        ) : null}
        {model.partialError ? (
          <Card pad={16} className="tm-auth-soft-card-warning">
            <div className="tm-text-body">{model.partialError.message}</div>
            <button className="tm-btn tm-btn-sm tm-btn-neutral" style={{ marginTop: 10 }} type="button" onClick={model.partialError.onRetry}>다시 불러오기</button>
          </Card>
        ) : null}
        <div className="tm-my-list-stack">
          {/* 일부 소스라도 조회에 실패했다면 전체가 비었다고 확정하지 않는다. */}
          {!model.loading && !model.error && !model.partialError && model.matches.length === 0 ? (
            <EmptyState
              fill
              illustration={{ name: 'matches-empty' }}
              title={model.emptyState.title}
              sub={model.emptyState.sub}
              cta={model.emptyState.cta}
              ctaHref={model.emptyState.ctaHref}
              ctaTracking={model.emptyState.ctaTracking}
            />
          ) : (
            model.matches.map((match) => <MyMatchCard key={`${match.kind}:${match.id}`} match={match} manage={model.mode === 'created'} />)
          )}
        </div>
        {model.loadMoreError ? <p role="alert" className="tm-text-caption">이전 참여 이력을 불러오지 못했어요. 다시 시도해 주세요.</p> : null}
        {model.hasNext ? <button type="button" className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" style={{ marginTop: 16 }} disabled={model.loadMorePending} onClick={model.onLoadMore} {...gaClick('load_more')}>{model.loadMorePending ? '불러오는 중' : model.loadMoreError ? '다시 불러오기' : '더 보기'}</button> : null}
      </div>
  );
}

export function MyTeamsPageView({ model }: { model: MyTeamsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell tm-my-teams-desktop tm-content-enter">
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">내 팀</h1>
        </div>
        <div className="tm-my-stat-grid">
          {model.summary.map((stat) => <Card key={stat.label} pad={16}><KPIStat {...stat} /></Card>)}
        </div>
        <div className="tm-my-list-stack">
          {/* #14: 소속 팀이 없을 때 빈 상태 안내 */}
          {model.teams.length === 0
            ? <EmptyState illustration={{ name: 'auth-welcome' }} title="소속 팀이 없어요" sub="팀을 만들거나 가입 신청해서 함께 뛰어 보세요." cta="팀 찾기" onCta={() => { window.location.href = '/teams'; }} />
            : model.teams.map((team) => <MyTeamCard key={team.id} team={team} />)}
        </div>
        {model.dissolvedSection}
      </div>
  );
}

export function MyInvitationsPageView({ model }: { model: MyInvitationsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell">
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">받은 초대</h1>
        </div>
        {model.notice ? <div style={{ marginBottom: 12 }}><AlertBanner message={model.notice} tone="warning" /></div> : null}
        {/* 오류는 EmptyState 가 아니라 ErrorState 로 — 회색 인박스 아이콘은 "없음"으로 읽힌다(2026-09-04 감사). */}
        {model.error ? (
          <ErrorState
            title="초대 목록을 불러오지 못했어요"
            message="잠시 후 다시 시도해 주세요."
            onRetry={model.onRetry}
            retryLabel="다시 불러오기"
          />
        ) : model.invitations.length === 0 ? (
          <EmptyState
            fill
            illustration={{ name: 'auth-welcome' }}
            title="받은 초대가 없어요"
            sub="초대를 받으면 여기에 떠요."
            cta="팀 둘러보기"
            ctaHref="/teams"
          />
        ) : (
          <div className="tm-my-list-stack">
            {model.invitations.map((invitation) => (
              <div key={invitation.invitationId} className="tm-invitation-card">
                <div className="tm-invitation-card-head">
                  <TeamAvatar teamId={invitation.teamId} name={invitation.teamName} logoUrl={invitation.logoUrl} size="lg" />
                  <div className="tm-invitation-meta">
                    <div className="tm-invitation-meta-name">{invitation.teamName}</div>
                    <div className="tm-invitation-meta-sub">{invitation.invitedByName}님이 초대했어요</div>
                    <div className="tm-invitation-meta-date">{invitation.dateLabel}</div>
                  </div>
                </div>
                {invitation.message ? (
                  <div className="tm-invitation-message">{invitation.message}</div>
                ) : null}
                <div className="tm-invitation-actions">
                  <button
                    /* 카드마다 primary 가 하나씩 생겨 화면에 주요 CTA 가 N개였다(§14) — outline 으로 낮춘다. */
                    className="tm-btn tm-btn-sm tm-btn-outline"
                    type="button"
                    disabled={invitation.actionPending}
                    onClick={() => model.onAccept(invitation.invitationId)}
                    aria-label={`${invitation.teamName} 초대 수락`}
                  >
                    수락
                  </button>
                  <button
                    className="tm-btn tm-btn-sm tm-btn-ghost"
                    type="button"
                    disabled={invitation.actionPending}
                    onClick={() => model.onDecline(invitation.invitationId)}
                    aria-label={`${invitation.teamName} 초대 거절`}
                  >
                    거절
                  </button>
                </div>
                {invitation.actionPending ? (
                  <div className="tm-text-caption" role="status" aria-live="polite" style={{ marginTop: 8 }}>
                    처리 중…
                  </div>
                ) : null}
                {invitation.actionError ? (
                  <div style={{ marginTop: 8 }}><AlertBanner message={invitation.actionError} /></div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
  );
}

/** 상태 뱃지 톤 → 뱃지 클래스. 색만으로 구분하지 않도록 라벨 텍스트를 항상 함께 렌더한다. */
const JOIN_APPLICATION_BADGE_CLASS: Record<MyJoinApplicationItem['statusTone'], string> = {
  pending: 'tm-badge-orange',
  approved: 'tm-badge-green',
  rejected: 'tm-badge-red',
  neutral: 'tm-badge-grey',
};

export function MyJoinApplicationsPageView({ model }: { model: MyJoinApplicationsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell">
        {/* Desktop page head */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">보낸 가입 신청</h1>
        </div>
        {model.error ? (
          <ErrorState
            title="가입 신청 목록을 불러오지 못했어요"
            message="잠시 후 다시 시도해 주세요."
            onRetry={model.onRetry}
            retryLabel="다시 불러오기"
          />
        ) : model.loading ? (
          <PageSkeleton variant="list" />
        ) : model.applications.length === 0 ? (
          <EmptyState
            fill
            illustration={{ name: 'auth-welcome' }}
            title="보낸 가입 신청이 없어요"
            sub="신청하면 여기서 진행을 봐요."
            cta="팀 둘러보기"
            ctaHref="/teams"
          />
        ) : (
          <div className="tm-my-list-stack">
            {model.applications.map((application) => (
              <div key={application.applicationId} className="tm-invitation-card tm-join-application-card">
                <div className="tm-invitation-card-head">
                  <TeamAvatar teamId={application.teamId} name={application.teamName} logoUrl={application.logoUrl} size="lg" />
                  <div className="tm-invitation-meta">
                    <Link className="tm-invitation-meta-name tm-join-application-team-link" href={`/teams/${application.teamId}`}>
                      {application.teamName}
                    </Link>
                    <div className="tm-invitation-meta-date">{application.dateLabel} 신청</div>
                  </div>
                  <span className={`tm-badge ${JOIN_APPLICATION_BADGE_CLASS[application.statusTone]}`}>
                    {application.statusLabel}
                  </span>
                </div>
                <p className="tm-join-application-hint">{application.statusHint}</p>
                {application.message ? (
                  <div className="tm-invitation-message">{application.message}</div>
                ) : null}
                {application.status === 'requested' ? (
                  <div className="tm-invitation-actions">
                    <button
                      className="tm-btn tm-btn-sm tm-btn-ghost"
                      type="button"
                      disabled={application.actionPending}
                      onClick={() => model.onWithdraw(application.applicationId)}
                      aria-label={`${application.teamName} 가입 신청 취소`}
                    >
                      신청 취소
                    </button>
                  </div>
                ) : null}
                {application.actionPending ? (
                  <div className="tm-text-caption" role="status" aria-live="polite">
                    처리 중…
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
  );
}



export function SettingsPageView({ model }: { model: SettingsViewModel }) {
  // 셸 승격(U36): title은 model.title로 넘어오지만 유일한 호출부(my-api-clients.tsx의
  // SettingsPageClient)가 항상 settingsModel.title='설정' 상수를 그대로 spread하므로
  // 사실상 정적이다 — route-chrome/fragments/my-home.ts에 title:'설정'로 등록했다.
  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          {/* Desktop page head */}
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">{model.title}</h1>
          </div>
          {model.account ? (
            <section>
              <div className="tm-my-section-label">계정 정보</div>
              <Card pad={16}>
                <InfoRow label="로그인 방식" value={model.account.loginMethod} />
                <InfoRow label="이메일" value={model.account.email} />
                <PhoneInfoRow value={model.account.phone} verified={model.account.phoneVerified} />
                {model.account.canRequestPasswordChange ? (
                  <InfoRow
                    label="비밀번호"
                    value="비밀번호 변경"
                    href="/auth/find-account?mode=reset-password"
                  />
                ) : (
                  <InfoRow label="비밀번호" value={model.account.password} />
                )}
              </Card>
            </section>
          ) : null}
          {model.groups.map((section) => <MenuSection key={section.title} section={section} />)}
          {/* 로그아웃의 유일한 진입점. 파괴 액션이 최강 CTA가 되지 않도록 ghost 텍스트 링크 수준으로 축소 */}
          <div className="tm-my-logout-row">
            <Card pad={16} className="tm-my-logout-card">
              <LogoutButton />
            </Card>
          </div>
        </div>
      </div>
  );
}


// model prop is intentionally unused — LegalPageView renders static legal content only.
// The prop is kept for backward compatibility with the existing page.tsx caller.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function LegalPageView({ model: _model }: { model: SettingsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">약관 및 정책</h1>
          </div>
          <Card pad={16}>
            <ListItem title="이용약관" trailing="2026.05" href="/terms?document=terms" chev />
            <ListItem title="개인정보 처리방침" trailing="2026.05" href="/terms?document=privacy" chev />
            {/* chevron 만 있고 href 가 없어 눌러도 아무 데도 가지 않았다(2026-09-04 감사). */}
            <ListItem title="위치기반 서비스 약관" trailing="선택" href="/terms?document=location" chev />
          </Card>
        </div>
      </div>
  );
}


function MenuSection({ section }: { section: MyMenuSection }) {
  return (
    <section>
      <h2 className="tm-my-section-label">{section.title}</h2>
      <Card pad={0}>
        {section.items.map((item) => {
          const IconComponent = MENU_ICON_MAP[item.icon];
          return (
            <Link key={item.label} className={item.sub ? 'tm-my-menu-row' : 'tm-my-menu-row tm-my-menu-row-single'} href={item.href}>
              {/* Lucide 아이콘: 단일 글자 모노그램 대체. 의미 있는 시각 단서 제공.
                  2026-08-11: 배경(.tm-my-menu-icon = --grey150, 무채색)은 이미 통일돼
                  있었는데 아이콘 색만 --blue500라 타일마다 "파랑+회색이 섞인" 것처럼
                  보였다(사용자 라이브 지적) — 진짜 경고가 아닌 순수 내비게이션 메뉴라
                  아이콘도 배경과 같은 무채색 계열로 통일한다. */}
              <span className="tm-my-menu-icon" aria-hidden="true">
                {IconComponent ? (
                  <IconComponent size={18} strokeWidth={1.75} color="var(--text-strong)" />
                ) : item.icon}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="tm-text-body" style={{ color: 'var(--text-strong)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {item.label}
                  {item.badge ? (
                    <span className="tm-badge tm-badge-blue" aria-label={item.badgeLabel ?? `${item.badge}건`}>{item.badge}</span>
                  ) : null}
                </span>
                {item.sub ? <span className="tm-text-caption" style={{ marginTop: 2, display: 'block' }}>{item.sub}</span> : null}
              </span>
              <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} />
            </Link>
          );
        })}
      </Card>
    </section>
  );
}

function MyMatchCard({ match, manage }: { match: MyMatch; manage?: boolean }) {
  const canReview = Boolean(match.reviewHref);
  return (
    <Card pad={16}>
      <div className="tm-my-card-context">
        <span className="tm-badge tm-badge-grey">{match.kindLabel}</span>
        {match.contextLabel ? <span className="tm-text-caption tm-my-card-context-label">{match.contextLabel}</span> : null}
      </div>
      <div className="tm-my-card-head">
        <div className="tm-my-card-copy">
          <div className="tm-text-body-lg tm-my-card-title">{match.title}</div>
          <div className="tm-text-caption tm-my-card-meta">{match.meta}</div>
        </div>
        <span className={`tm-badge tm-my-card-status ${match.status === 'pending' ? 'tm-badge-orange' : match.status === 'ended' ? 'tm-badge-grey' : 'tm-badge-blue'}`}>{match.statusLabel}</span>
      </div>
      {match.note ? <p className="tm-text-caption tm-my-card-note">{match.note}</p> : null}
      <div className="tm-my-card-actions">
        <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={match.href}>상세</Link>
        {manage && match.manageHref ? <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={match.manageHref}>{match.manageLabel ?? '참가 관리'}</Link> : !manage && canReview ? <Link className="tm-btn tm-btn-sm tm-btn-primary" href={match.reviewHref ?? '/my/reviews'}>리뷰</Link> : !manage ? <button className="tm-btn tm-btn-sm tm-btn-neutral" type="button" disabled>{match.status === 'ended' ? '리뷰 불가' : '리뷰 대기'}</button> : null}
      </div>
    </Card>
  );
}

function MyTeamCard({ team }: { team: MyTeam }) {
  const isOwner = team.role === 'owner';
  const isManager = team.role === 'manager' || team.role === 'admin';
  const badgeClass = isOwner || isManager ? 'tm-badge tm-badge-blue' : 'tm-badge tm-badge-grey';
  return (
    <Link className="tm-my-team-card tm-pressable" href={`/teams/${team.id}`}>
      <TeamAvatar teamId={team.id} name={team.name} logoUrl={team.logoUrl} size="lg" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="tm-my-card-head">
          <div className="tm-text-body-lg">{team.name}</div>
          <span className={badgeClass}>
            {isOwner && <Crown size={11} strokeWidth={2} style={{ marginRight: 3 }} aria-hidden="true" />}
            {team.roleLabel}
          </span>
        </div>
        <div className="tm-text-caption" style={{ marginTop: 4 }}>
          {team.sport} · {team.region} ·{' '}
          {/* P1 숫자:단위 2:1 tabular-nums — 멤버 수 */}
          <span className="tab-num" style={{ fontVariantNumeric: 'tabular-nums' }}>{team.members}</span>명
        </div>
      </div>
      <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} />
    </Link>
  );
}


/**
 * 계정 설정의 휴대폰 행. 번호만 보여주면 미인증 계정도 정상으로 보이는데, 실제로는 그 상태에서
 * 신청·등록이 전부 막힌다. 상태와 인증 진입점을 같은 자리에 둔다.
 */
function PhoneInfoRow({ value, verified }: { value: string; verified?: boolean }) {
  return (
    <div className="tm-info-row">
      <div className="tm-text-caption">휴대폰</div>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        <span className="tm-text-label" style={{ textAlign: 'right' }}>{value}</span>
        {verified === true ? (
          <span className="tm-badge tm-badge-grey" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ShieldCheck size={12} strokeWidth={2.5} aria-hidden="true" />
            인증 완료
          </span>
        ) : null}
        {verified === false ? (
          <Link className="tm-btn tm-btn-sm tm-btn-primary" href={buildPhoneVerifyHref('/my/settings')}>
            인증하기
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function InfoRow({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="tm-info-row">
      <div className="tm-text-caption">{label}</div>
      {href ? (
        <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={href}>
          {value}
        </Link>
      ) : (
        <div className="tm-text-label" style={{ textAlign: 'right', flex: 1 }}>{value}</div>
      )}
    </div>
  );
}

function CreateField({ label, value, multiline }: { label: string; value: string; multiline?: boolean }) {
  return <div className="tm-create-field"><div className="tm-text-label">{label}</div><div className={`tm-create-input ${multiline ? 'tm-create-input-multiline' : ''}`}><span className="tm-text-body" style={{ color: 'var(--text-strong)' }}>{value}</span></div></div>;
}
