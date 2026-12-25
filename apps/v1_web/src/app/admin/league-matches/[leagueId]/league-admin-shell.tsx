'use client';

import { useState, type ComponentProps, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  AdminActionsHost,
  AdminButton,
  AdminLeagueStatePill,
  AdminLinkButton,
  AdminPageActions,
  AdminStatusChipMenu,
  AdminTableSkeleton,
  AdminToasts,
  leagueStatePillLabel,
  useAdminToast,
} from '@/components/admin';
import { AdminTabNav, splitTabGroups, type AdminTabNavGroup } from '@/components/admin/admin-tab-nav';
import { ScoreboardEntryButton, ScoreboardEntrySheet } from '@/components/scoreboard/scoreboard-entry';
import { LiveOpsButton, TournamentDetailHeader } from '@/app/admin/tournaments/[id]/tournament-detail-header';
import { useTournamentOpsAccess } from '@/app/admin/tournaments/[id]/tournament-ops-quick-links';
import { useAdminListReturnHref } from '@/app/admin/use-admin-url-list-query';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { MD_UP_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useV1AdminLeagueMatch, useV1UpdateLeagueVisibility } from '@/hooks/admin/use-v1-admin-leagues';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { LeagueAdminProvider } from './league-admin-context';
import { buildLeagueActionItems } from './league-admin-actions';
import { LeagueRegistrationActions } from './league-registration-actions';
import { LeagueStateModal } from './league-state-modal';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { ErrorState } from '@/components/v1-ui/primitives';

/** 탭 줄에 두는 섹션 수 — 넓은 데스크톱(1280+)에서는 사후 섹션까지 바로 펼친다. */
const LEAGUE_TAB_LIMIT = 6;
const LEAGUE_WIDE_TAB_LIMIT = 8;
const DESKTOP_WIDE_MEDIA_QUERY = '(min-width: 1280px)';

const HEADER_SECONDARY_BUTTON =
  'tm-admin-hit relative inline-flex h-[var(--admin-control-h,40px)] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3.5 text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-[var(--blue500)] focus-visible:outline-offset-2';

/**
 * 상태 칩 — 768px 이상은 누르면 상태 변경·참가자 공개가 열리고, 폰은 리그 상태와 공개 여부를 글자로만 보인다.
 * 보류 중에는 공개 여부를 말하지 않는다. `items` 는 설정 패널과 같은 배열(`buildLeagueActionItems`)에서 나온 칩 몫이다.
 */
function LeagueStatusMenu({ state, lifecycleStatus, isPublic, isOnHold, items }: {
  state: ComponentProps<typeof AdminLeagueStatePill>['state'];
  lifecycleStatus: string | undefined;
  isPublic: boolean;
  isOnHold: boolean;
  items: readonly ActionSheetAction[];
}) {
  return (
    <AdminStatusChipMenu
      label="리그 상태 · 공개 설정"
      pill={<AdminLeagueStatePill state={state} status={lifecycleStatus} />}
      statusLabel={leagueStatePillLabel(state, lifecycleStatus)}
      visibilityLabel={isOnHold ? null : isPublic ? '공개' : '비공개'}
      items={items}
    />
  );
}

/**
 * 리그 상세 섹션 구획 — 대회 상세(`TournamentAdminShell`)와 같은 틀이다.
 *
 * 예전에는 설정 카드 여섯 장과 일정·참가팀 관리가 한 화면에 세로로 쌓여 있어서, 경기 날 쓰는
 * 일정까지 한참 내려가야 했다. 쓰는 때가 다른 것끼리 묶고 섹션마다 주소를 둬서 딥링크·뒤로가기가
 * 동작하게 한다. 헤더·상태 변경·공개 설정은 여기서 한 번만 그린다.
 */
export function LeagueAdminShell({ leagueId, children }: { leagueId: string; children: ReactNode }) {
  const { data: series, isPending, isError, error, refetch } = useV1AdminLeagueMatch(leagueId);
  const canWrite = useAdminCanWrite();
  const wideTabs = useMediaQuery(DESKTOP_WIDE_MEDIA_QUERY);
  // 태블릿·데스크톱(768+)은 펼친 버튼 + ⋯, 폰은 주 버튼 + 「설정」이다.
  const expanded = useMediaQuery(MD_UP_MEDIA_QUERY);
  const { toasts, showToast } = useAdminToast();
  const updateVisibility = useV1UpdateLeagueVisibility(leagueId);
  const opsAccess = useTournamentOpsAccess({ tournamentId: leagueId });
  // 상태 변경 모달 — 상태 버튼이 상황마다 흩어져 있던 것(보류 카드·되돌리기·종료)을 하나로 모았다.
  const [stateModalOpen, setStateModalOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [scoreboardOpen, setScoreboardOpen] = useState(false);
  const pathname = usePathname();
  // 섹션을 옮겨도 목록의 검색·필터를 잃지 않게, 허브가 마지막으로 본 목록 주소를 돌려받는다.
  const returnHref = useAdminListReturnHref('/admin/league-matches');
  const basePath = `/admin/league-matches/${encodeURIComponent(leagueId)}`;

  if (isPending) {
    return (
      <div className="animate-pulse">
        <div className="mb-4 h-4 bg-[var(--surface-soft)] rounded-lg w-24" />
        <div className="h-7 bg-[var(--surface-soft)] rounded-lg w-64 mb-2" />
        <div className="h-4 bg-[var(--surface-soft)] rounded-lg w-48 mb-6" />
        <AdminTableSkeleton cols={4} />
      </div>
    );
  }

  if (isError || !series) {
    return (
      <ErrorState
        message={extractOperatorErrorMessage(error, '리그 정보를 불러오지 못했어요.')}
        onRetry={() => void refetch()}
      />
    );
  }

  const navGroups: AdminTabNavGroup[] = [
    {
      label: '운영',
      items: [
        { slug: 'overview', label: '개요' },
        { slug: 'schedule', label: '일정', count: series.fixtures.length },
        { slug: 'registrations', label: '신청 관리' },
        { slug: 'discipline', label: '징계 현황' },
      ],
    },
    {
      label: '설정',
      items: [
        // 경로는 예전 "리그 수정" 그대로 — 이미 걸려 있는 링크를 깨지 않는다.
        { slug: 'edit', label: '리그 정보' },
        { slug: 'rules', label: '경기 규칙' },
      ],
    },
    {
      label: '사후',
      items: [
        { slug: 'videos', label: '경기 영상' },
        { slug: 'reviews', label: '리뷰 관리' },
        // 끝난 독립 리그를 이어 가는 길은 둘이고 둘 중 하나만 한다(2026-11-03 사용자 선택): 다음 시즌을 이었으면 전환을,
        // 전환했으면 다음 시즌 메뉴를 숨긴다. 다음 시즌은 진행 중에도 미리 만들거나 이을 수 있다.
        // 메뉴 하나('다음 시즌 관리')에서 새로 만들기와 이미 만든 리그 잇기를 둘 다 한다(2026-11-19 사용자 요청) —
        // 이미 이었으면 같은 화면이 이어진 리그와 연결 해제를 보인다.
        ...(series.nextSeason
          || (canWrite && series.seriesId === null && series.convertedToSeries !== true
            && (series.state === 'active' || series.state === 'completed'))
          ? [{ slug: 'next-season', label: '다음 시즌 관리' }]
          : []),
        ...(canWrite && series.state === 'completed' && series.seriesId === null && !series.nextSeason
          ? [{ slug: 'series-conversion', label: '리그 체계로 전환' }]
          : []),
      ],
    },
  ];

  const nav = splitTabGroups(navGroups, wideTabs ? LEAGUE_WIDE_TAB_LIMIT : LEAGUE_TAB_LIMIT);
  const isOnHold = series.state === 'on_hold';

  const handleToggleVisibility = (nextPublic: boolean) => {
    updateVisibility.mutate(
      { isPublic: nextPublic },
      {
        onSuccess: () => showToast(nextPublic ? '리그를 공개했어요.' : '리그를 비공개로 바꿨어요.', 'success'),
        onError: (err) => showToast(extractOperatorErrorMessage(err, '공개 설정을 변경하지 못했어요.'), 'error'),
      },
    );
  };

  const showScoreboardButton = series.isPublic && series.fixtures.length > 0;
  const seriesHref = series.seriesId ? `/admin/league-series/${encodeURIComponent(series.seriesId)}` : null;
  const canStart = canWrite && series.state === 'draft';
  const { panel: panelItems, chip: chipItems } = buildLeagueActionItems({
    canWrite,
    isOnHold,
    isPublic: series.isPublic,
    visibilityPending: updateVisibility.isPending,
    canStart,
    expanded,
    scoreboard: showScoreboardButton,
    seriesHref,
    ops: opsAccess,
    onToggleVisibility: handleToggleVisibility,
    onChangeState: () => {
      setStarting(false);
      setStateModalOpen(true);
    },
    onStartLeague: () => {
      setStarting(true);
      setStateModalOpen(true);
    },
    onOpenScoreboard: () => setScoreboardOpen(true),
  });
  const liveOpsButton = <LiveOpsButton href={`${opsAccess.base}/operations`} label="운영 보드" reasonLabel={opsAccess.reasonLabel} />;

  return (
    <LeagueAdminProvider value={{ leagueId, basePath, canWrite, showToast }}>
      <AdminActionsHost>
        {/* 대회 상세(TournamentAdminShell)와 같은 1줄 통합 헤더 -> 탭 -> 본문 3계층 구조 */}
        <div className="tm-content-enter">
          <TournamentDetailHeader
            title={series.title}
            meta={`${series.teamIds.length}팀 참가 · 대진 ${series.fixtures.length}경기`}
            listHref={returnHref}
            listLabel="리그 목록으로"
            statusMenu={
              <LeagueStatusMenu
                state={series.state}
                lifecycleStatus={series.lifecycleStatus}
                isPublic={series.isPublic}
                isOnHold={isOnHold}
                items={chipItems}
              />
            }
            actions={
              <AdminPageActions
                items={panelItems}
                primary={liveOpsButton}
                expanded={
                  <>
                    {seriesHref !== null ? (
                      <AdminLinkButton href={seriesHref} variant={series.state === 'completed' ? 'primary' : 'accent'} size="md">
                        리그 체계 · 승강 관리
                      </AdminLinkButton>
                    ) : null}
                    {canWrite ? (
                      <LeagueRegistrationActions leagueId={leagueId} league={series} showToast={showToast} pairedWithPrimary={canStart} />
                    ) : null}
                    {showScoreboardButton ? (
                      <ScoreboardEntryButton tournamentId={leagueId} iconSize={16} className={HEADER_SECONDARY_BUTTON} />
                    ) : null}
                    {liveOpsButton}
                    {canStart ? (
                      <AdminButton
                        variant="primary"
                        onClick={() => {
                          setStarting(true);
                          setStateModalOpen(true);
                        }}
                      >
                        리그 시작하기
                      </AdminButton>
                    ) : null}
                  </>
                }
              />
            }
          />
          {canWrite && !expanded ? (
            <LeagueRegistrationActions leagueId={leagueId} league={series} showToast={showToast} trigger="panel" />
          ) : null}

          {stateModalOpen && (
            <LeagueStateModal leagueId={leagueId} startOnly={starting} series={series} onClose={() => setStateModalOpen(false)} showToast={showToast} />
          )}

          <AdminTabNav
            ariaLabel="리그 관리 섹션"
            tabs={nav.tabs}
            more={{ label: '더보기', groups: nav.more }}
            basePath={basePath}
            pathname={pathname}
          />

          <div className="mt-6 min-w-0">{children}</div>

          <AdminToasts toasts={toasts} />
          {scoreboardOpen ? <ScoreboardEntrySheet tournamentId={leagueId} onClose={() => setScoreboardOpen(false)} /> : null}
        </div>
      </AdminActionsHost>
    </LeagueAdminProvider>
  );
}
