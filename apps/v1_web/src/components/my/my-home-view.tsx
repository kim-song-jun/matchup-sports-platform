'use client';

import Link from 'next/link';
import { Award, BarChart3, MessageCircle, Settings, Users } from 'lucide-react';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { NotificationBellLink } from '@/components/v1-ui/notification-bell';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { gaClick } from '@/lib/click-analytics';
import { EmailVerifyBanner } from './email-verify-banner';
import { MyHomeMain, MyHomeMainSkeleton, MyProfileRowSkeleton } from './my-home-main';
import type { MyHomeViewModel } from './my.types';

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
            ) : <MyProfileRowSkeleton />}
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
            {model.userId !== null ? <MyHomeMain phoneVerified={model.phoneVerified} /> : <MyHomeMainSkeleton />}
          </div>
        </div>
      </div>
    </>
  );
}
