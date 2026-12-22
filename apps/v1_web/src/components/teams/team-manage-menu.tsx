'use client';

import Link from 'next/link';
import { useState, type ComponentType, type ReactNode } from 'react';
import { CalendarCheck, Inbox, MoreHorizontal, SlidersHorizontal, SquarePen, Trophy, Users } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { TeamRecruitmentMenuRow, TeamRecruitmentSheetHost } from './team-recruitment-sheet';
import type { TeamManageMenuModel } from './teams.types';

/** 배지에 쓰는 숫자 — 두 자리를 넘으면 '99+'. */
export function manageBadgeText(count: number): string {
  return count > 99 ? '99+' : String(count);
}

type MenuIcon = ComponentType<{ size?: number; strokeWidth?: number }>;

/** 시트 줄의 안쪽 모양 — 대회·리그 관리 화면의 결장 기간 줄도 같은 모양을 쓴다. */
export function MenuRowBody({ Icon, label, sub, badge, badgeLabel }: { Icon: MenuIcon; label: string; sub: ReactNode; badge?: number; badgeLabel?: string }) {
  return (
    <>
      <span className="tm-team-ops-icon" aria-hidden="true">
        <Icon size={20} strokeWidth={2} />
      </span>
      <span className="tm-team-ops-text">
        <span className="tm-text-label">{label}</span>
        <span className="tm-text-caption tm-team-ops-sub">{sub}</span>
      </span>
      {badge ? (
        <span className="tm-badge tm-badge-blue" aria-label={badgeLabel ?? `${badge}건`}>{manageBadgeText(badge)}</span>
      ) : null}
      <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
    </>
  );
}

/**
 * 팀장·매니저의 ⋯ 팀 관리 메뉴(헤더 사진 오른쪽 위). 흩어져 있던 운영 기능의 입구를 한 시트에 모은다
 * (2026-12-21 사용자 확정). ⋯ 에는 처리할 일(가입 신청 + 받은 컨택) 숫자만 배지로 달고, 홈 본문에는 더하지 않는다.
 * 팀 일정 달력의 [만들기](훈련·이벤트·자체전·팀매치)와 역할을 나눈다 — 여기는 관리, 거기는 새로 만들기.
 */
export function TeamManageMenu({ menu }: { menu: TeamManageMenuModel }) {
  const [open, setOpen] = useState(false);
  const [recruitOpen, setRecruitOpen] = useState(false);
  const total = menu.pendingApplications + menu.pendingContacts;
  const close = () => setOpen(false);

  return (
    <>
      <button
        className="tm-btn tm-btn-icon tm-btn-ghost tm-team-profile-more tm-team-manage-trigger"
        type="button"
        aria-label={total > 0 ? `팀 관리 메뉴, 처리할 일 ${total}건` : '팀 관리 메뉴'}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <MoreHorizontal size={20} aria-hidden="true" />
        {total > 0 ? (
          <span className="tm-team-manage-badge" aria-hidden="true">{manageBadgeText(total)}</span>
        ) : null}
      </button>
      <BottomSheet open={open} onClose={close} title="팀 관리">
        <div className="tm-team-manage-menu">
          <div className="tm-text-caption tm-team-manage-group">사람</div>
          <div className="tm-team-ops-list">
            <Link className="tm-team-ops-row tm-pressable" href={menu.membersHref} data-sheet-exit onClick={close}>
              <MenuRowBody
                Icon={Users}
                label="멤버 관리"
                sub={`멤버 ${menu.memberCount}명 · 가입 신청·초대·역할`}
                badge={menu.pendingApplications}
                badgeLabel={`기다리는 가입 신청 ${menu.pendingApplications}건`}
              />
            </Link>
          </div>
          <div className="tm-text-caption tm-team-manage-group">팀</div>
          <div className="tm-team-ops-list">
            <Link className="tm-team-ops-row tm-pressable" href={menu.editHref} data-sheet-exit onClick={close}>
              <MenuRowBody Icon={SquarePen} label="팀 정보 수정" sub="소개·로고·가입 조건·공개 범위" />
            </Link>
            <TeamRecruitmentMenuRow
              operation={menu}
              onOpen={() => {
                setOpen(false);
                setRecruitOpen(true);
              }}
            />
          </div>
          <div className="tm-text-caption tm-team-manage-group">경기</div>
          <div className="tm-team-ops-list">
            <Link className="tm-team-ops-row tm-pressable" href={menu.competitionEntriesHref} data-sheet-exit onClick={close}>
              <MenuRowBody Icon={Trophy} label="대회·리그 관리" sub="신청 현황·참가 명단·경기별 출전" />
            </Link>
            <Link className="tm-team-ops-row tm-pressable" href={menu.matchManagementHref} data-sheet-exit onClick={close}>
              <MenuRowBody Icon={CalendarCheck} label="매치 관리" sub="친선 매치 신청·명단·결과" />
            </Link>
          </div>
          <div className="tm-text-caption tm-team-manage-group">컨택</div>
          <div className="tm-team-ops-list">
            <Link className="tm-team-ops-row tm-pressable" href={menu.contactInboxHref} data-sheet-exit onClick={close}>
              <MenuRowBody
                Icon={Inbox}
                label="받은 컨택"
                sub="다른 팀이 보낸 컨택을 확인하고 답해요"
                badge={menu.pendingContacts}
                badgeLabel={menu.pendingContacts > 0 ? `답장을 기다리는 컨택 ${menu.pendingContacts}건` : undefined}
              />
            </Link>
            <Link className="tm-team-ops-row tm-pressable" href={menu.contactSettingsHref} data-sheet-exit onClick={close}>
              <MenuRowBody Icon={SlidersHorizontal} label="컨택 설정" sub="받을 조건·차단 목록" />
            </Link>
          </div>
        </div>
      </BottomSheet>
      {/* 모집 설정 시트·저장 알림은 관리 시트가 닫혀도 남아야 해서 항상 그려 둔다. */}
      <TeamRecruitmentSheetHost operation={menu} open={recruitOpen} onClose={() => setRecruitOpen(false)} />
    </>
  );
}
