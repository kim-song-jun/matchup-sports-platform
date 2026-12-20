'use client';
import { BracketStructureWorkbook } from '@/components/admin/bracket-canvas/bracket-structure-workbook';
import { FixtureAssignmentWorkspace } from '@/components/admin/bracket-canvas/fixture-assignment-workspace';
import { BracketEmptyState } from '@/components/admin/bracket-canvas/bracket-empty-state';
import { StagePlanVisualFlow } from '@/components/admin/stages/stage-plan-visual-flow';
import { BracketToolsBar } from '@/components/admin/bracket-canvas/bracket-tools-bar';
import { useBracketTools } from '@/components/admin/bracket-canvas/use-bracket-tools';
import { useBracketViewControls } from '@/components/admin/bracket-canvas/use-bracket-view-controls';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BracketCanvasMobileScreen } from '@/components/admin/bracket-canvas/bracket-canvas-mobile-screen';
import { BracketCanvasResponsive } from '@/components/admin/bracket-canvas/bracket-canvas-responsive';
import { BracketCanvasWorkspace } from '@/components/admin/bracket-canvas/bracket-canvas-workspace';
import type { RegistrationsLoadState } from '@/components/admin/bracket-canvas/bracket-team-tray';
import { BRACKET_CANVAS_WIDE_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useV1AdminTournament, useV1AdminTournamentRegistrations } from '@/hooks/admin/use-v1-admin-tournaments';
import { useStagePlanView } from '@/hooks/use-stage-plan';
import { StageTieNotice } from '@/components/admin/stages/stage-tie-notice';
import { pendingStageTieDecisions, unresolvedTiedTeamsByPool } from '@/lib/stage-ties';
import { GitBranch } from 'lucide-react';
import { AdminButton, useAdminPageActionItems } from '@/components/admin';
import { StagePlanManager } from '@/components/admin/stages/stage-plan-manager';
import { BracketTab } from '../bracket-tab';
import { tournamentInfoHref } from '../info-sections';
import { useTournamentAdmin } from '../tournament-admin-context';
import { TournamentFormatSwitchDialog } from '@/components/admin/tournaments/tournament-format-switch-dialog';
import { tournamentStructureLabel } from '@/lib/tournament-format-labels';

type BracketView = 'canvas' | 'list' | 'stages';

export default function AdminTournamentBracketPage() {
  return (
    <Suspense fallback={null}>
      <BracketPageBody />
    </Suspense>
  );
}

function BracketPageBody() {
  const { tournamentId, basePath, role, canWrite, showToast } = useTournamentAdmin();
  const { data: tournament } = useV1AdminTournament(tournamentId);
  const [stageKey, setStageKey] = useState('');
  const [poolKey, setPoolKey] = useState('');
  const [stagePoolRequest, setStagePoolRequest] = useState<{ key?: string; id: number }>({ id: 0 });
  const requestStagePool = (key: string | undefined) => setStagePoolRequest(prev => ({ key, id: prev.id + 1 }));
  const [assignmentMode, setAssignmentMode] = useState<'time' | 'court' | null>(null);
  const [formatSwitchOpen, setFormatSwitchOpen] = useState(false);
  const controls = useBracketViewControls();
  const staged = Boolean(tournament?.stagePlan);
  const stages = tournament?.stagePlan?.stages ?? [];
  const stage = stages.find(item => item.key === stageKey) ?? stages[0];
  const pool = stage?.pools.find(item => item.key === poolKey) ?? stage?.pools[0];
  // 확정 팀 목록은 대진 편성에 필요하다. 셸이 아니라 이 섹션에서만 구독한다.
  const { data: regData, isError: regIsError, error: regError, refetch: refetchRegistrations } = useV1AdminTournamentRegistrations(tournamentId);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const viewParam = searchParams.get('view');
  const view: BracketView = viewParam === 'list' ? 'list' : viewParam === 'stages' && staged ? 'stages' : 'canvas';
  // 보기를 바꾸면 못 연 「경기 열기」 요청은 버린다 — 목록에서 만든 경기가 나중에 그림으로 돌아올 때 패널을 뜻밖에 열지 않게.
  const { clearFocusRequest } = controls;
  useEffect(() => { clearFocusRequest(); }, [view, clearFocusRequest]);
  // 주소가 보기 방식의 정본이다 — 새로고침·뒤로가기에서도 유지되고, 다른 쿼리는 건드리지 않는다.
  const viewHref = (next: BracketView) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'list') params.set('view', 'list');
    else if (next === 'stages') params.set('view', 'stages');
    else params.delete('view');
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const changeView = (next: BracketView) => router.replace(viewHref(next), { scroll: false });
  const openInlineStagePool = (nextPoolKey: string) => {
    requestStagePool(nextPoolKey || undefined);
    changeView('stages');
  };
  const registrations = regData?.items ?? [];
  // 캐시된 목록은 재조회가 실패해도 쓰되, 실패는 refetchFailed 로 드러낸다.
  const registrationsState: RegistrationsLoadState = {
    status: regData !== undefined ? 'success' : regIsError ? 'error' : 'pending',
    truncated: regData?.truncated ?? false,
    refetchFailed: regIsError && regData !== undefined,
    error: regError,
    onRetry: () => void refetchRegistrations(),
  };
  const tools = useBracketTools({
    tournamentId,
    tournament,
    registrations,
    registrationsState,
    canWrite,
    role,
    showToast,
    controls,
    view,
    onAssignmentModeChange: setAssignmentMode,
    onOpenStagePool: staged ? openInlineStagePool : undefined,
  });
  const stageView = useStagePlanView(tournamentId, { enabled: staged });
  const ties = useMemo(() => (stageView.data ? pendingStageTieDecisions(stageView.data) : []), [stageView.data]);
  const tiedByPool = useMemo(() => (stageView.data ? unresolvedTiedTeamsByPool(stageView.data) : new Map<string, Set<string>>()), [stageView.data]);
  const tiedInPool = pool ? tiedByPool.get(pool.key) : undefined;

  // `?tie=<pool>` from the overview or the operations board opens that pool's decision once, then leaves the address.
  const tiePoolKey = searchParams.get('tie');
  const handledTie = useRef<string | null>(null);
  const { openStagePool } = tools;
  const canSwitchFormat =
    canWrite && tournament !== undefined && !['in_progress', 'completed', 'cancelled'].includes(tournament.status);
  const wide = useMediaQuery(BRACKET_CANVAS_WIDE_MEDIA_QUERY);
  const formatSwitchVisible = canSwitchFormat && !(view === 'canvas' && tools.isEmpty);
  // 폰에서는 방식·팀 수 변경이 구조 띠의 버튼 대신 「설정」 패널 항목이다.
  useAdminPageActionItems(
    'bracket-format',
    !wide && formatSwitchVisible
      ? [{ key: 'format-switch', label: '방식·팀 수 변경', description: '대회 방식과 팀 수를 바꿔요.', groupLabel: '대진 구성', onSelect: () => setFormatSwitchOpen(true) }]
      : [],
    20,
  );
  const switchParam = searchParams.get('switch') === '1';
  const handledSwitch = useRef(false);
  useEffect(() => {
    if (!switchParam || !canSwitchFormat || handledSwitch.current) return;
    handledSwitch.current = true;
    setFormatSwitchOpen(true);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('switch');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [switchParam, canSwitchFormat, searchParams, router, pathname]);
  useEffect(() => {
    if (!tiePoolKey || !staged || handledTie.current === tiePoolKey) return;
    handledTie.current = tiePoolKey;
    // One replace: a second navigation built from the pre-render params would drop `view=stages`.
    requestStagePool(tiePoolKey);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('tie');
    params.set('view', 'stages');
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }, [tiePoolKey, staged, searchParams, router, pathname]);

  const body = view === 'stages' && tournament?.stagePlan ? (
    <div className="rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-5 md:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
        <h2 className="tm-text-subhead font-bold text-[var(--text-strong)]">단계·편성 관리</h2>
        <AdminButton size="sm" variant="secondary" onClick={() => changeView('canvas')}>
          대진표로 돌아가기
        </AdminButton>
      </div>
      <StagePlanManager
        tournamentId={tournamentId}
        tournamentStatus={tournament.status}
        canWrite={canWrite}
        canOverride={role === 'PLATFORM_OPS'}
        compactNavigation
        settingsPanel
        initialPoolKey={stagePoolRequest.key}
        initialPoolRequestId={stagePoolRequest.id}
        onNotify={showToast}
      />
    </div>
  ) : view === 'canvas' && tools.isEmpty ? (
    <div className="flex flex-col gap-3">
      {tournament?.stagePlan ? (
        <StagePlanVisualFlow
          plan={tournament.stagePlan}
          mode="navigate"
          selectedPoolKey={pool?.key}
          onSelectPool={(_stageKey, nextPoolKey) => openStagePool(nextPoolKey)}
        />
      ) : null}
      <BracketEmptyState
        canWrite={canWrite}
        create={tools.create}
        onCreate={tools.openCreate}
        sixTeamNotice={tournament?.format === 'knockout' && tournament.teamCount === 6 && !tournament.sixTeamMode}
        infoHref={tournamentInfoHref(tournamentId, 'rules', basePath)}
        listHref={tournament?.format !== 'league_knockouts' ? viewHref('list') : undefined}
        format={tournament?.format}
        hasStagePlan={staged}
        teamCount={tournament?.teamCount}
        onOpenFormatSwitch={canSwitchFormat ? () => setFormatSwitchOpen(true) : undefined}
      />
    </div>
  ) : (
    <div className="flex flex-col gap-4">
      {view === 'canvas' && stage && pool && (
        <div className="flex flex-col gap-3">
          {tournament?.stagePlan ? (
            <StagePlanVisualFlow
              plan={tournament.stagePlan}
              mode="navigate"
              selectedPoolKey={pool.key}
              onSelectPool={(nextStageKey, nextPoolKey) => {
                setStageKey(nextStageKey);
                setPoolKey(nextPoolKey);
              }}
            />
          ) : null}
          <div className={tournament?.stagePlan ? 'grid gap-3 sm:hidden' : 'grid gap-3 sm:grid-cols-2'}>
            <label className="grid gap-1 tm-text-label">단계
              <select className="tm-input" value={stage.key} onChange={event => { setStageKey(event.target.value); setPoolKey(''); }}>
                {stages.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 tm-text-label">편성
              <select className="tm-input" value={pool.key} onChange={event => setPoolKey(event.target.value)}>
                {stage.pools.map(item => <option key={item.key} value={item.key}>{item.name} · {item.format === 'league' ? '풀리그' : '토너먼트'}</option>)}
              </select>
            </label>
          </div>
        </div>
      )}
      {view === 'canvas' ? (
        <BracketCanvasResponsive key={pool?.key}
          wide={
            <BracketCanvasWorkspace pool={pool} tiedRegistrationIds={tiedInPool}
              tournamentId={tournamentId}
              format={tournament?.format}
              sixTeamState={tournament?.sixTeamBracket}
              registrations={registrations}
              registrationsState={registrationsState}
              canWrite={canWrite}
              showToast={showToast}
              controls={controls}
            />
          }
          narrow={
            <BracketCanvasMobileScreen pool={pool} tiedRegistrationIds={tiedInPool}
              tournamentId={tournamentId}
              registrations={registrations}
              registrationsState={registrationsState}
              canWrite={canWrite}
              format={tournament?.format}
              sixTeamState={tournament?.sixTeamBracket}
              showToast={showToast}
              controls={controls}
            />
          }
        />
      ) : (
        <BracketTab
          tournamentFormat={tournament?.format}
          hasStagePlan={Boolean(tournament?.stagePlan)}
          tournamentId={tournamentId}
          showToast={showToast}
          registrations={registrations}
          canWrite={canWrite}
          unscheduledOnly={controls.unscheduledOnly}
        />
      )}
    </div>
  );
  const content = (
    <div className="flex min-w-0 flex-col gap-3">
      {tournament && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)]">
              대회 방식·구조
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tint-blue)] px-2.5 py-0.5 text-[length:var(--font-size-caption)] font-bold text-[var(--blue700)]">
              <GitBranch size={12} aria-hidden="true" />
              {tournamentStructureLabel(tournament.format, staged)}
            </span>
            <span className="text-[length:var(--font-size-caption)] font-semibold tabular-nums text-[var(--text-strong)]">
              모집 {tournament.teamCount}팀
            </span>
            {!tools.isEmpty && tools.summary ? (
              <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                · {tools.summary}
              </span>
            ) : null}
          </div>
          {canSwitchFormat && (staged || (wide && formatSwitchVisible)) && (
            <div className="flex items-center gap-2 shrink-0">
              {staged && (
                <AdminButton
                  size="sm"
                  variant="secondary"
                  onClick={() => (view === 'stages' ? changeView('canvas') : openStagePool(''))}
                >
                  {view === 'stages' ? '대진표로 돌아가기' : '단계·편성 편집'}
                </AdminButton>
              )}
              {wide && formatSwitchVisible && (
                <AdminButton size="sm" variant="accent" onClick={() => setFormatSwitchOpen(true)}>
                  방식·팀 수 변경
                </AdminButton>
              )}
            </div>
          )}
        </div>
      )}
      <StageTieNotice ties={ties} onDecide={openStagePool} />
      <BracketToolsBar tools={tools} tournament={tournament} tournamentId={tournamentId} canWrite={canWrite} view={view} staged={staged} onViewChange={changeView} controls={controls} showToast={showToast}>
        {body}
      </BracketToolsBar>
      {tournament && (
        <TournamentFormatSwitchDialog
          open={formatSwitchOpen}
          onClose={() => setFormatSwitchOpen(false)}
          tournament={tournament}
          hasExistingBracket={tools.hasGroups}
          onSwitched={(updated) => {
            showToast(`${tournamentStructureLabel(updated.format, Boolean(updated.stagePlan))} (${updated.teamCount}팀) 구성으로 변경했어요.`, 'success');
          }}
        />
      )}
    </div>
  );
  return tournament ? <FixtureAssignmentWorkspace classicRanks={!staged && tournament.format === 'group_knockout'} tournamentId={tournamentId} canWrite={canWrite}
    canManageFields={role === 'PLATFORM_OPS'} showToast={showToast} mode={assignmentMode} onModeChange={setAssignmentMode}>
    {(staged ? Boolean(stageView.data) : tools.isEmpty && !tournament.sixTeamMode && ['league', 'group_knockout', 'knockout'].includes(tournament.format)) && <BracketStructureWorkbook key={tournamentId} id={tournamentId} stage={staged ? stageView.data : undefined} format={tournament.format} canWrite={canWrite} />}
    {content}</FixtureAssignmentWorkspace> : content;
}
