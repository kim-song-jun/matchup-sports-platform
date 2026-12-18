'use client';

import Link from 'next/link';
import type { KeyboardEvent, ReactNode } from 'react';
import type { TouchEvent } from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { MessageCircle, MoreHorizontal } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ErrorState } from '@/components/v1-ui/primitives';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { extractErrorCode, extractErrorMessage } from '@/lib/error-message';
import { usePublicTeamRecords } from '@/components/public-game-records/use-public-game-records';
import { TeamRecordsContent } from '@/components/public-game-records/team-records-content';
import type { TeamRecordTypeFilter } from '@/components/public-game-records/types';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { TeamParticipationSkeleton } from './team-detail-profile';
import { TeamPlayerRecordsSection, type TeamPlayerSortKey } from './team-player-records';
import { TEAM_RECORDS_HIDDEN_CODE, TeamRecordsLocked } from './team-records-locked';

/**
 * 팀 상세의 탭 세 개 [홈 · 기록 · 정보](2026-12-18 사용자 확정). 팀원도 가입 전인 사람도 같은 탭을 보고 처음엔 모두 홈을 연다.
 * 고른 탭은 `?tab=` 으로 주소에 남겨, 경기 상세에 다녀와도 같은 탭으로 돌아온다. 예전 일정 탭 주소(`?tab=schedule`)는
 * 달력이 있는 홈으로, 회비 탭 주소(`?tab=fee`)는 가입 조건이 있는 정보로 읽는다.
 */
export const TEAM_DETAIL_TABS = [
  { key: 'home', label: '홈' },
  { key: 'records', label: '기록' },
  { key: 'info', label: '정보' },
] as const;

export type TeamDetailTabKey = (typeof TEAM_DETAIL_TABS)[number]['key'];

const DEFAULT_TAB: TeamDetailTabKey = 'home';

/** 없어진 탭 이름 → 그 내용이 옮겨 간 탭. */
const LEGACY_TAB_ALIASES: Readonly<Record<string, TeamDetailTabKey>> = { schedule: 'home', fee: 'info' };

export function tabFromQuery(value: string | null): TeamDetailTabKey {
  if (value !== null && value in LEGACY_TAB_ALIASES) return LEGACY_TAB_ALIASES[value];
  return TEAM_DETAIL_TABS.some((tab) => tab.key === value) ? (value as TeamDetailTabKey) : DEFAULT_TAB;
}

/** 지금 탭과 바꾸는 함수. 주소는 replace 로만 바꾼다 — 탭을 누를 때마다 뒤로가기 기록이 쌓이면 안 된다. */
export function useTeamDetailTab() {
  const searchParams = useSearchParams();
  const urlTab = tabFromQuery(searchParams.get('tab'));
  const [tab, setTab] = useState<TeamDetailTabKey>(urlTab);
  useEffect(() => setTab(urlTab), [urlTab]);
  const changeTab = useCallback((next: TeamDetailTabKey) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === DEFAULT_TAB) url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return [tab, changeTab] as const;
}

/** 탭이 쓰는 id 묶음 — 탭 버튼과 패널을 서로 가리키게 한다. 모바일·데스크톱이 각자 하나씩 만든다. */
export function useTeamDetailTabIds() {
  const baseId = useId();
  return {
    tab: (key: TeamDetailTabKey) => `${baseId}-tab-${key}`,
    panel: (key: TeamDetailTabKey) => `${baseId}-panel-${key}`,
  };
}

/** 밑줄 탭 막대. 스크롤하면 상단바 바로 아래에 붙는다. 좌우 화살표로도 옮긴다. */
export function TeamDetailTabBar({
  active,
  onChange,
  ids,
}: {
  active: TeamDetailTabKey;
  onChange: (tab: TeamDetailTabKey) => void;
  ids: ReturnType<typeof useTeamDetailTabIds>;
}) {
  const refs = useRef(new Map<TeamDetailTabKey, HTMLButtonElement>());
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const index = TEAM_DETAIL_TABS.findIndex((tab) => tab.key === active);
    const step = event.key === 'ArrowRight' ? 1 : TEAM_DETAIL_TABS.length - 1;
    const next = TEAM_DETAIL_TABS[(index + step) % TEAM_DETAIL_TABS.length].key;
    onChange(next);
    refs.current.get(next)?.focus();
  };
  return (
    <div className="tm-team-detail-tabs" role="tablist" aria-label="팀 메뉴">
      {TEAM_DETAIL_TABS.map((tab) => {
        const selected = tab.key === active;
        return (
          <button
            key={tab.key}
            ref={(node) => {
              if (node) refs.current.set(tab.key, node);
              else refs.current.delete(tab.key);
            }}
            id={ids.tab(tab.key)}
            type="button"
            role="tab"
            className="tm-team-detail-tab"
            aria-selected={selected}
            aria-controls={ids.panel(tab.key)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.key)}
            onKeyDown={onKeyDown}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/** 이만큼(px) 넘게 가로로 밀어야 탭이 옮겨진다. */
const SWIPE_MIN_DISTANCE_PX = 50;
/** 가로 이동이 세로 이동의 이 배수 이상이어야 한다 — 위아래로 스크롤하다 비스듬히 밀린 것은 탭 이동이 아니다. */
const SWIPE_HORIZONTAL_RATIO = 1.5;

/** 손가락이 닿은 곳이 옆으로 밀리는 칸(가로 스크롤 목록 등) 안인지 — 그 안의 밀기는 그 칸의 몫이다. */
function startsInHorizontalScroller(target: EventTarget | null, boundary: HTMLElement): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    if (node.dataset.noTabSwipe !== undefined) return true;
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflowX = window.getComputedStyle(node).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * 탭 본문. 모바일에서는 본문을 좌우로 밀어 옆 탭으로 넘어간다(2026-12-18 사용자 확정) — 가로로 50px 넘게, 세로의 1.5배 이상 밀 때만.
 * 가로 스크롤 목록 위에서 시작한 밀기는 탭을 옮기지 않는다.
 */
export function TeamDetailTabPanel({
  tab,
  ids,
  onChange,
  children,
}: {
  tab: TeamDetailTabKey;
  ids: ReturnType<typeof useTeamDetailTabIds>;
  onChange?: (next: TeamDetailTabKey) => void;
  children: ReactNode;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    start.current =
      event.touches.length === 1 && touch && !startsInHorizontalScroller(event.target, event.currentTarget)
        ? { x: touch.clientX, y: touch.clientY }
        : null;
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const from = start.current;
    start.current = null;
    const touch = event.changedTouches[0];
    if (!from || !touch || !onChange) return;
    const dx = touch.clientX - from.x;
    const dy = touch.clientY - from.y;
    if (Math.abs(dx) < SWIPE_MIN_DISTANCE_PX || Math.abs(dx) < Math.abs(dy) * SWIPE_HORIZONTAL_RATIO) return;
    const index = TEAM_DETAIL_TABS.findIndex((item) => item.key === tab);
    const next = TEAM_DETAIL_TABS[index + (dx < 0 ? 1 : -1)];
    if (next) onChange(next.key);
  };
  return (
    <div
      key={tab}
      id={ids.panel(tab)}
      role="tabpanel"
      aria-labelledby={ids.tab(tab)}
      className="tm-team-detail-tab-panel"
      onTouchStart={onChange ? onTouchStart : undefined}
      onTouchEnd={onChange ? onTouchEnd : undefined}
      onTouchCancel={() => {
        start.current = null;
      }}
    >
      {children}
    </div>
  );
}

/** 기록 탭에서 바로 보이는 경기 수. 나머지는 '전체 보기'로 팀 전적 화면에서 본다. */
export const TEAM_RECORDS_TAB_PREVIEW_LIMIT = 5;

/** 팀 전적 화면 주소 — 기록 탭에서 고른 종류·시즌을 그대로 넘긴다(전적 화면의 `type`·`season` 쿼리와 같은 이름). */
function teamRecordsHref(teamId: string, type: TeamRecordTypeFilter, season: string | undefined) {
  const params = new URLSearchParams();
  if (type !== 'all') params.set('type', type);
  if (season) params.set('season', season);
  const query = params.toString();
  return `/teams/${encodeURIComponent(teamId)}/records${query ? `?${query}` : ''}`;
}

/**
 * 기록 탭 — [팀 기록 | 선수 기록] 전환(2026-12-05 A안). 팀 기록은 팀 전적 화면(/teams/:id/records)과 같은 내용을 경기 5개까지만 미리 보여 준다. 종류·시즌 고르기는
 * 이 탭 안에서만 바꾸고 팀 상세 주소에는 남기지 않는다(주소에는 탭만 둔다). 나머지는 '전체 보기'로 전적 화면에서 본다.
 */
export function TeamRecordsTab({ teamId, locked = false }: { teamId: string; locked?: boolean }) {
  // 팀이 기록 공개를 껐고 보는 사람이 팀원이 아니면 조회 자체를 하지 않는다(서버도 같은 이유로 막는다).
  if (locked) return <TeamRecordsLocked />;
  return <TeamRecordsTabBody teamId={teamId} />;
}

function TeamRecordsTabBody({ teamId }: { teamId: string }) {
  const [view, setView] = useState<'team' | 'players'>('team');
  const [type, setType] = useState<TeamRecordTypeFilter>('all');
  const [season, setSeason] = useState<string | undefined>(undefined);
  // 선수 기록의 정렬은 여기서 들고 있는다 — 선수 기록 부분이 다시 그려져도(필터 변경 등) 고른 순서가 남는다.
  const [playerSort, setPlayerSort] = useState<TeamPlayerSortKey>('goals');
  const { data, isPending, isError, error, refetch, hasNextPage } =
    usePublicTeamRecords(teamId, season, type === 'all' ? undefined : type);
  const firstPage = data?.pages[0];
  // 시즌 선택지는 팀 전적 응답에서 오는데 필터를 바꾸면 그 조회가 새로 시작된다. 마지막으로 받은 목록을 들고 있어
  // 다시 불러오는 동안에도(또는 실패해도) 선수 기록의 시즌 고르기가 비지 않게 한다. 목록은 필터와 무관한 팀 전체 기준이다.
  const [availableSeasons, setAvailableSeasons] = useState<readonly string[]>([]);
  const latestSeasons = firstPage?.availableSeasons;
  useEffect(() => {
    if (latestSeasons) setAvailableSeasons(latestSeasons);
  }, [latestSeasons]);

  // 화면은 팀원이 아니라고 봤는데 서버가 막은 경우(세션 만료·늦은 갱신)에도 같은 안내를 보인다.
  if (isError && extractErrorCode(error) === TEAM_RECORDS_HIDDEN_CODE) return <TeamRecordsLocked />;

  let teamView: ReactNode;
  if (isPending) teamView = <TeamParticipationSkeleton label="팀 기록 불러오는 중" />;
  else if (isError || !firstPage) {
    teamView = <ErrorState message={extractErrorMessage(error, '팀 기록을 불러오지 못했어요.')} onRetry={() => void refetch()} />;
  } else {
    teamView = (
      <TeamRecordsContent
        data={{ ...firstPage, items: data.pages.flatMap((page) => page.items) }}
        hasNextPage={hasNextPage}
        previewLimit={TEAM_RECORDS_TAB_PREVIEW_LIMIT}
        viewAllHref={teamRecordsHref(teamId, type, season)}
        activeType={type}
        onChangeType={setType}
        activeSeason={season}
        onChangeSeason={setSeason}
      />
    );
  }

  return (
    <div className="tm-team-detail-records">
      {/* 팀 기록·선수 기록 전환(2026-12-05 A안). 구분·시즌은 두 화면이 함께 쓴다 — 오가도 고른 값이 그대로다.
          팀 전적 조회의 로딩·오류는 팀 기록 쪽에만 보인다 — 선수 기록은 자기 조회로 따로 그린다. */}
      <div className="tm-team-records-view">
        <SegmentedTabs
          items={[{ id: 'team', label: '팀 기록' }, { id: 'players', label: '선수 기록' }]}
          activeId={view}
          onSelect={(id) => setView(id === 'players' ? 'players' : 'team')}
          ariaLabel="기록 보기"
          role="tablist"
        />
      </div>
      {view === 'players' ? (
        <TeamPlayerRecordsSection
          teamId={teamId}
          type={type}
          onChangeType={setType}
          season={season}
          onChangeSeason={setSeason}
          availableSeasons={availableSeasons}
          sort={playerSort}
          onChangeSort={setPlayerSort}
        />
      ) : (
        teamView
      )}
    </div>
  );
}

/**
 * 운영진 메뉴 — 헤더에서 뺀 멤버 관리·팀 정보 수정을 ⋯ 버튼에서도 연다. 공유 버튼과 나란히 두면 390 폭에서
 * 팀 이름이 두 줄로 밀려, 운영진에게는 공유를 이 메뉴 첫 줄로 옮기고 ⋯ 하나만 둔다.
 */
export function TeamManageMoreButton({ membersHref, editHref, onShare }: { membersHref: string; editHref: string; onShare: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="tm-btn tm-btn-icon tm-btn-ghost tm-team-profile-more" type="button" aria-label="팀 관리 메뉴" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <MoreHorizontal size={20} aria-hidden="true" />
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title="팀 관리">
        <div className="tm-team-more-menu">
          <button
            className="tm-list-row tm-pressable tm-team-more-menu-button"
            type="button"
            onClick={() => {
              setOpen(false);
              onShare();
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-label">가입 신청 공유하기</div>
              <div className="tm-text-caption">팀 링크를 보내 가입 신청을 받아요</div>
            </div>
          </button>
          <Link className="tm-list-row tm-pressable" href={membersHref} data-sheet-exit onClick={() => setOpen(false)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-label">멤버 관리</div>
              <div className="tm-text-caption">초대·가입 신청·역할</div>
            </div>
            <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
          </Link>
          <Link className="tm-list-row tm-pressable" href={editHref} data-sheet-exit onClick={() => setOpen(false)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-label">팀 정보 수정</div>
              <div className="tm-text-caption">소개·로고·공개 범위</div>
            </div>
            <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>
      </BottomSheet>
    </>
  );
}

/** 팀 채팅 — 회원 화면의 하단 긴 버튼 대신 오른쪽 아래 동그란 버튼(2026-11-27 사용자 확정). */
export function TeamChatFab({ onClick, pending, disabled }: { onClick: () => void; pending?: boolean; disabled?: boolean }) {
  return (
    <button
      className="tm-floating-fab tm-team-chat-fab tm-hide-desktop"
      type="button"
      aria-label={pending ? '팀 채팅 여는 중' : '팀 채팅'}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      onClick={onClick}
    >
      <MessageCircle size={26} strokeWidth={2.2} aria-hidden="true" />
    </button>
  );
}
