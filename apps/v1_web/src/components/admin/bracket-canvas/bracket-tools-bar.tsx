'use client';

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { ADMIN_DANGER_GROUP, AdminButton, useAdminPageActionItems } from '@/components/admin';
import { AlertBanner } from '@/components/v1-ui/primitives';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { BRACKET_CANVAS_WIDE_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { isBracketPublished } from '@/lib/bracket-visibility';
import type { V1Tournament } from '@/types/api';
import { BracketPublishControl } from './bracket-publish-control';
import type { BracketTools } from './use-bracket-tools';
import type { BracketViewControls } from './use-bracket-view-controls';

type BracketView = 'canvas' | 'list' | 'stages';

const VIEW_ITEMS = [
  { id: 'canvas', label: '그림' },
  { id: 'list', label: '목록' },
];

export function BracketToolsBar({ tools, tournament, tournamentId, canWrite, view, staged = false, onViewChange, controls, showToast, children }: {
  tools: BracketTools;
  tournament: V1Tournament | undefined;
  tournamentId: string;
  canWrite: boolean;
  view: BracketView;
  staged?: boolean;
  onViewChange: (view: BracketView) => void;
  controls: BracketViewControls;
  showToast: (message: string, variant?: 'success' | 'error') => void;
  /** 도구 줄 아래의 본문. */
  children?: ReactNode;
}) {
  const wide = useMediaQuery(BRACKET_CANVAS_WIDE_MEDIA_QUERY);
  const { teamFill, match, timeVenue } = tools.menus;
  const menus: Array<{ label: string; actions: ActionSheetAction[] }> = [
    { label: '팀 채우기', actions: teamFill },
    { label: '경기', actions: match },
    { label: '시간·구장', actions: timeVenue },
  ];
  const isStageView = view === 'stages';
  const showMenus = !isStageView && !tools.isEmpty && menus.every((menu) => menu.actions.length > 0);
  // 폰은 세 메뉴를 펼치지 않고 같은 항목을 「설정」 패널에 묶음별로 올린다. 대진 초기화는 위험 묶음 맨 아래로 간다.
  useAdminPageActionItems(
    'bracket-tools',
    !wide && showMenus
      ? menus.flatMap((menu) =>
          menu.actions.map((action) => (action.destructive ? { ...action, groupLabel: ADMIN_DANGER_GROUP } : { ...action, groupLabel: menu.label })),
        )
      : [],
  );
  // 대진이 없으면 도구 줄 대신 빈 상태가 길을 안내한다. 목록·단계 보기에서는 전환 탭을 남긴다.
  const emptyCanvas = tools.isEmpty && view === 'canvas';
  const showPublish = !isStageView && !tools.loading && !tools.isEmpty;
  const publishProps = {
    tournamentId,
    canWrite,
    bracketPublishedAt: tournament?.bracketPublishedAt,
    bracketPublishScheduledAt: tournament?.bracketPublishScheduledAt,
    registrationDeadlineAt: tournament?.registrationDeadlineAt,
    tournamentStatus: tournament?.status,
    hasGroups: tools.hasGroups,
    emptySlotCount: tools.emptySlotCount,
    unscheduledCount: tools.unscheduledCount,
    summary: tools.summary,
    showToast,
  };
  const published = isBracketPublished(tournament?.bracketPublishedAt, tournament?.bracketPublishScheduledAt);
  const showReadOnlyFilter = !isStageView && !canWrite && !tools.isEmpty && (tools.unscheduledCount > 0 || controls.unscheduledOnly);
  const viewItems = staged ? [...VIEW_ITEMS, { id: 'stages', label: '단계·편성' }] : VIEW_ITEMS;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* `dialogs` 의 자리가 `isEmpty` 에 따라 달라지면 진행 중인 창이 새로 마운트돼 처음 단계로 돌아간다. */}
      {emptyCanvas ? null : (
        <>
          <div
            role="toolbar"
            aria-label="대진 작업 도구"
            className={
              wide
                ? 'flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] px-3 py-2'
                : 'flex flex-wrap items-center gap-2'
            }
          >
            <SegmentedTabs
              ariaLabel="대진 보기 방식"
              role="tablist"
              items={viewItems}
              activeId={view}
              className={staged ? 'w-auto shrink-0' : 'w-36 shrink-0'}
              onSelect={(id) => onViewChange(id === 'list' ? 'list' : id === 'stages' && staged ? 'stages' : 'canvas')}
            />
            {showReadOnlyFilter ? (
              <AdminButton
                type="button"
                variant="secondary"
                size="sm"
                aria-pressed={controls.unscheduledOnly}
                onClick={() => controls.setUnscheduledOnly(!controls.unscheduledOnly)}
              >
                {controls.unscheduledOnly ? '모든 경기 보기' : `시간 미정 경기만 보기 (${tools.unscheduledCount})`}
              </AdminButton>
            ) : null}
            {wide && showMenus ? (
              <div className="flex flex-wrap items-center gap-1">
                {menus.map((menu) => (
                  <ActionMenu
                    key={menu.label}
                    label={menu.label}
                    actions={menu.actions}
                    trigger={(trigger) => (
                      <AdminButton variant="ghost" size="md" onClick={trigger.onToggle}
                        aria-expanded={trigger['aria-expanded']} aria-haspopup={trigger['aria-haspopup']}>
                        {menu.label}
                        <ChevronDown size={16} aria-hidden="true" />
                      </AdminButton>
                    )}
                  />
                ))}
              </div>
            ) : null}
            {showPublish ? (
              wide ? (
                <div className="ml-auto">
                  <BracketPublishControl {...publishProps} layout="inline" />
                </div>
              ) : (
                <BracketPublishControl {...publishProps} layout="chip" />
              )
            ) : null}
          </div>

          {controls.unscheduledOnly ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="tm-text-caption text-[var(--text-muted)]">시간 미정 {tools.unscheduledCount}경기만 보는 중 ·</span>
              <AdminButton type="button" variant="ghost" size="sm" onClick={() => controls.setUnscheduledOnly(false)}>모두 보기</AdminButton>
            </div>
          ) : null}
          {tools.resetError ? <p role="alert" className="tm-text-caption text-[var(--red700)]">{tools.resetError}</p> : null}
          {published && canWrite && !tools.isEmpty ? <AlertBanner tone="warning" message="이미 공개된 대진표예요. 바꾸는 즉시 참가팀에게 보여요." /> : null}
        </>
      )}

      {children}
      {tools.dialogs}
    </div>
  );
}
