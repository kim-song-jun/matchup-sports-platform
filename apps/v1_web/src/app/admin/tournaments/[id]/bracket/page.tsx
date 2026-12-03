'use client';
import { FixtureAssignmentWorkspace } from '@/components/admin/bracket-canvas/fixture-assignment-workspace';
import { BracketEmptyState } from '@/components/admin/bracket-canvas/bracket-empty-state';
import { BracketToolsBar } from '@/components/admin/bracket-canvas/bracket-tools-bar';
import { useBracketTools } from '@/components/admin/bracket-canvas/use-bracket-tools';
import { useBracketViewControls } from '@/components/admin/bracket-canvas/use-bracket-view-controls';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BracketCanvasMobileScreen } from '@/components/admin/bracket-canvas/bracket-canvas-mobile-screen';
import { BracketCanvasResponsive } from '@/components/admin/bracket-canvas/bracket-canvas-responsive';
import { BracketCanvasWorkspace } from '@/components/admin/bracket-canvas/bracket-canvas-workspace';
import type { RegistrationsLoadState } from '@/components/admin/bracket-canvas/bracket-team-tray';
import { useV1AdminTournament, useV1AdminTournamentRegistrations } from '@/hooks/use-v1-api';
import { useStagePlanView } from '@/hooks/use-stage-plan';
import { StageTieNotice } from '@/components/admin/stages/stage-tie-notice';
import { pendingStageTieDecisions, unresolvedTiedTeamsByPool } from '@/lib/stage-ties';
import { BracketTab } from '../bracket-tab';
import { tournamentInfoHref } from '../info-sections';
import { useTournamentAdmin } from '../tournament-admin-context';

type BracketView = 'canvas' | 'list';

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
  const [assignmentMode, setAssignmentMode] = useState<'time' | 'court' | null>(null);
  const controls = useBracketViewControls();
  const stages = tournament?.stagePlan?.stages ?? [];
  const stage = stages.find(item => item.key === stageKey) ?? stages[0];
  const pool = stage?.pools.find(item => item.key === poolKey) ?? stage?.pools[0];
  // 확정 팀 목록은 대진 편성에 필요하다. 셸이 아니라 이 섹션에서만 구독한다.
  const { data: regData, isError: regIsError, error: regError, refetch: refetchRegistrations } = useV1AdminTournamentRegistrations(tournamentId);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const view: BracketView = searchParams.get('view') === 'list' ? 'list' : 'canvas';
  // 보기를 바꾸면 못 연 「경기 열기」 요청은 버린다 — 목록에서 만든 경기가 나중에 그림으로 돌아올 때 패널을 뜻밖에 열지 않게.
  const { clearFocusRequest } = controls;
  useEffect(() => { clearFocusRequest(); }, [view, clearFocusRequest]);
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
    tournamentId, tournament, registrations, registrationsState, canWrite, role, showToast, controls, view, onAssignmentModeChange: setAssignmentMode,
  });
  const stageView = useStagePlanView(tournamentId, { enabled: Boolean(tournament?.stagePlan) });
  const ties = useMemo(() => (stageView.data ? pendingStageTieDecisions(stageView.data) : []), [stageView.data]);
  const tiedByPool = useMemo(() => (stageView.data ? unresolvedTiedTeamsByPool(stageView.data) : new Map<string, Set<string>>()), [stageView.data]);
  const tiedInPool = pool ? tiedByPool.get(pool.key) : undefined;

  // `?tie=<pool>` from the overview or the operations board opens that pool's decision once, then leaves the address.
  const tiePoolKey = searchParams.get('tie');
  const handledTie = useRef<string | null>(null);
  const { openStagePool } = tools;
  const staged = Boolean(tournament?.stagePlan);
  useEffect(() => {
    if (!tiePoolKey || !staged || handledTie.current === tiePoolKey) return;
    handledTie.current = tiePoolKey;
    openStagePool(tiePoolKey);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('tie');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [tiePoolKey, staged, openStagePool, searchParams, router, pathname]);

  // 주소가 보기 방식의 정본이다 — 새로고침·뒤로가기에서도 유지되고, 다른 쿼리는 건드리지 않는다.
  const viewHref = (next: BracketView) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'list') params.set('view', 'list');
    else params.delete('view');
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const changeView = (next: BracketView) => router.replace(viewHref(next), { scroll: false });

  const body = view === 'canvas' && tools.isEmpty ? (
    <BracketEmptyState
      canWrite={canWrite}
      create={tools.create}
      onCreate={tools.openCreate}
      sixTeamNotice={tournament?.format === 'knockout' && tournament.teamCount === 6 && !tournament.sixTeamMode}
      infoHref={tournamentInfoHref(tournamentId, 'rules', basePath)}
      listHref={tournament?.format !== 'league_knockouts' ? viewHref('list') : undefined}
    />
  ) : (
    <div className="flex flex-col gap-4">
      {view === 'canvas' && stage && pool && (
        <div className="grid gap-3 sm:grid-cols-2">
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
      <StageTieNotice ties={ties} onDecide={openStagePool} />
      <BracketToolsBar tools={tools} tournament={tournament} tournamentId={tournamentId} canWrite={canWrite} view={view} onViewChange={changeView} controls={controls} showToast={showToast}>
        {body}
      </BracketToolsBar>
    </div>
  );
  return tournament ? <FixtureAssignmentWorkspace tournamentId={tournamentId} canWrite={canWrite}
    canManageFields={role === 'PLATFORM_OPS'} showToast={showToast} mode={assignmentMode} onModeChange={setAssignmentMode}>{content}</FixtureAssignmentWorkspace> : content;
}
