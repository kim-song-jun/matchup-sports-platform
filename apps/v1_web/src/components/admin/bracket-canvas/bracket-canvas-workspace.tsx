'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { stageBracketView } from '@/lib/stage-bracket-view';
import type { StagePool } from '@/types/stage-plan';
import { AdminListSkeleton } from '@/components/admin/admin-skeleton';
import { AdminButton } from '@/components/admin';
import { STICKY_BELOW_ADMIN_TABS } from '@/components/admin/admin-tab-nav';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useV1AdminBracket } from '@/hooks/admin/use-v1-admin-tournaments';
import { useStagePlanView } from '@/hooks/use-stage-plan';
import { useV1AssignStageTeams } from '@/hooks/use-v1-bracket-canvas';
import {
  BRACKET_WORKSPACE_SIDE_COLUMN_MEDIA_QUERY,
  WIDE_TABLE_MEDIA_QUERY,
  useMediaQuery,
} from '@/hooks/use-media-query';
import { buildSideLabelContext, directPlacedRegistrationIds, fixtureSideLabel } from '@/lib/bracket-canvas-layout';
import { buildLeagueStandings } from '@/lib/bracket-league-standings-model';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1AdminTournamentRegistration, V1TournamentFormat, V1SixTeamBracket } from '@/types/api';
import { BracketCanvas, fixtureTitle } from './bracket-canvas';
import { BracketInspectorDrawer } from './bracket-inspector-drawer';
import { BracketLeagueGrid } from './bracket-league-grid';
import { BracketLeagueStandings } from './bracket-league-standings';
import { ManualByeEditor } from './manual-bye-editor';
import { ByeSlotEditor } from './bye-slot-editor';
import { BracketNodePanel } from './bracket-node-panel';
import { BracketTeamTray, type RegistrationsLoadState } from './bracket-team-tray';
import { focusFixtureOpener } from './fixture-opener-focus';
import { unplacedTeamCount } from './unplaced-team-count';
import type { BracketViewControls } from './use-bracket-view-controls';
import { useTeamPlacement } from './use-team-placement';

export type BracketCanvasWorkspaceProps = {
  pool?: StagePool;
  /** Teams in this pool still tied before an operator's reason (stage plans only). */
  tiedRegistrationIds?: ReadonlySet<string>;
  sixTeamState?: V1SixTeamBracket | null;
  tournamentId: string;
  format: V1TournamentFormat | undefined;
  registrations: V1AdminTournamentRegistration[];
  registrationsState: RegistrationsLoadState;
  canWrite: boolean;
  showToast: (message: string, variant?: 'success' | 'error') => void;
  controls: BracketViewControls;
};

export function BracketCanvasWorkspace({
  pool,
  tiedRegistrationIds,
  sixTeamState,
  tournamentId,
  format,
  registrations,
  registrationsState,
  canWrite,
  showToast,
  controls,
}: BracketCanvasWorkspaceProps) {
  const { data: bracket, isPending, isError, error, refetch } = useV1AdminBracket(tournamentId);
  const [manualId, setManualId] = useState<string | null>(null);
  const [selectedByeSlotId, setSelectedByeSlotId] = useState<string | null>(null);
  const [swapPending, setSwapPending] = useState(false);
  const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(null);
  const [pendingSelection, setPendingSelection] = useState<{ id: string; wasPlaced: boolean } | null>(null);
  const [standingsSheetOpen, setStandingsSheetOpen] = useState(false);
  // 열림 기본값은 참가팀이 처음 불러와졌을 때 한 번만 정한다 — 팀을 다 넣어도 저절로 접히지 않게.
  const [initialTrayOpen, setInitialTrayOpen] = useState<boolean | null>(null);
  const handledFocusNonce = useRef(0);
  const wideTray = useMediaQuery(WIDE_TABLE_MEDIA_QUERY, true);
  const sidePanel = useMediaQuery(BRACKET_WORKSPACE_SIDE_COLUMN_MEDIA_QUERY, true);
  const visible = useMemo(() => bracket && stageBracketView(bracket, pool), [bracket, pool]);
  const staged = Boolean(bracket?.groups.some(group => group.bracketTrack?.startsWith('stage:')));
  const stagePlanQuery = useStagePlanView(tournamentId, { enabled: staged, whenStaged: true });
  const assignStageTeams = useV1AssignStageTeams(tournamentId);
  const stageView = stagePlanQuery.data;
  const leagueGrid = pool ? pool.format === 'league' : format === 'league';
  const placement = useTeamPlacement(
    tournamentId,
    bracket ?? { groups: [], fixtures: [], standings: [], slots: [] },
    showToast,
    () => setPendingSelection(null),
    {
      stageView,
      assignStage: assignStageTeams.mutate,
      stagePending: assignStageTeams.isPending,
    },
  );
  // 넓은 화면에선 순위표가 옆 열에 있으니 열어 둔 시트를 닫아, 다시 좁혀도 저절로 뜨지 않게 한다.
  useEffect(() => {
    if (sidePanel) setStandingsSheetOpen(false);
  }, [sidePanel]);
  const labelContext = useMemo(
    () => (bracket === undefined ? null : buildSideLabelContext(bracket.groups, bracket.fixtures, bracket.slots)),
    [bracket],
  );
  const standingsGroups = useMemo(
    () => (visible === undefined ? [] : buildLeagueStandings({ groups: visible.groups, standings: visible.standings, undecidedTieIds: tiedRegistrationIds })),
    [visible, tiedRegistrationIds],
  );
  const filterMatchIds = useMemo(
    () => (controls.unscheduledOnly && visible ? new Set(visible.fixtures.filter((fixture) => fixture.scheduledAt === null).map((fixture) => fixture.id)) : undefined),
    [controls.unscheduledOnly, visible],
  );

  const confirmedTeams = useMemo(
    () => registrations.filter((registration) => registration.status === 'confirmed'),
    [registrations],
  );
  // 고른 팀이 다른 경로(무작위 채우기 등)로 배정 상태가 바뀌면 선택을 푼다.
  const placedIds = useMemo(
    () =>
      new Set(
        (bracket?.slots ?? [])
          .filter((slot) => slot.kind !== 'GROUP_RANK' && slot.registrationId !== null)
          .map((slot) => slot.registrationId),
      ),
    [bracket],
  );
  const groupsById = useMemo(
    () => new Map((bracket?.groups ?? []).map((group) => [group.id, group])),
    [bracket],
  );
  const directPlacedIds = useMemo(
    () => (bracket ? directPlacedRegistrationIds(bracket.fixtures, bracket.slots) : new Set<string>()),
    [bracket],
  );

  useEffect(() => {
    if (initialTrayOpen === null && bracket !== undefined && registrationsState.status !== 'pending') {
      setInitialTrayOpen(registrationsState.status === 'error' || unplacedTeamCount(registrations, bracket) > 0);
    }
  }, [initialTrayOpen, bracket, registrations, registrationsState.status]);

  // 도구 메뉴가 요청한 경기를 연다. 아직 대진에 없으면 요청을 남겨 두었다가 불러온 뒤에 연다.
  useEffect(() => {
    const request = controls.focusRequest;
    if (swapPending || request === null || request.nonce === handledFocusNonce.current) return;
    if (!bracket?.fixtures.some((fixture) => fixture.id === request.fixtureId)) return;
    handledFocusNonce.current = request.nonce;
    setSelectedByeSlotId(null);
    setSelectedFixtureId(request.fixtureId);
    controls.clearFocusRequest();
  }, [controls, bracket, swapPending]);

  if (isPending) {
    return (
      <div role="status" aria-busy="true" aria-label="대진을 불러오는 중이에요">
        <AdminListSkeleton rows={4} />
      </div>
    );
  }
  if (isError || visible === undefined || bracket === undefined || labelContext === null) {
    return (
      <ErrorState
        title="대진을 불러오지 못했어요"
        message={extractOperatorErrorMessage(error, '잠시 후 다시 시도해 주세요.')}
        onRetry={() => void refetch()}
      />
    );
  }

  const showStandings = leagueGrid && standingsGroups.length > 0;
  const isStage1OrDirectSelected = staged
    ? pool
      ? (() => {
          const poolView = stageView?.pools.find((candidate) => candidate.key === pool.key);
          if (poolView) {
            return !poolView.started && (poolView.stageIndex === 0 || poolView.sources.some((source) => source.directEntry === true));
          }
          return pool.sources.length === 0 || pool.sources.some((source) => source.directEntry === true);
        })()
      : Boolean(stageView?.pools.some((candidate) => !candidate.started && (candidate.stageIndex === 0 || candidate.sources.some((source) => source.directEntry === true))))
    : false;
  const canPlaceOnCanvas = canWrite && (!staged || isStage1OrDirectSelected);
  const activePendingId =
    pendingSelection === null
      ? null
      : pendingSelection.wasPlaced !== placedIds.has(pendingSelection.id)
        ? null
        : pendingSelection.id;
  const pickRegistration = (registrationId: string | null) => {
    setPendingSelection(registrationId === null ? null : { id: registrationId, wasPlaced: placedIds.has(registrationId) });
  };
  const trayCollapsible = leagueGrid || !wideTray;
  const trayColumnOpen = controls.trayOpen ?? initialTrayOpen ?? true;
  const selectedFixture = bracket.fixtures.find((fixture) => fixture.id === selectedFixtureId) ?? null;

  const selectedLabels =
    selectedFixture === null
      ? null
      : {
          HOME: fixtureSideLabel(selectedFixture, 'HOME', labelContext),
          AWAY: fixtureSideLabel(selectedFixture, 'AWAY', labelContext),
        };

  const manualGroup = visible.groups.find(group => group.groupTeams.some(row => row.id === manualId));
  const manualBye = manualGroup?.groupTeams.find(row => row.id === manualId);
  const selectedBye = bracket.slots.find(slot => slot.id === selectedByeSlotId && (slot.kind === 'BYE' || slot.byeSortOrder != null));
  const standingsColumn = showStandings && sidePanel ? (
    <aside aria-label="조별 순위">
      <BracketLeagueStandings groups={standingsGroups} />
    </aside>
  ) : null;
  const selectFixture = (id: string) => { if (swapPending) return; setSelectedByeSlotId(null); setSelectedFixtureId(id); };
  const selectBye = (slotId: string) => { if (swapPending) return; const fixture = bracket.fixtures.find(f => f.homeSlotId === slotId || f.awaySlotId === slotId); if (fixture) { setSelectedByeSlotId(slotId); setSelectedFixtureId(fixture.id); } };
  const panel = selectedBye && selectedFixture ? <ByeSlotEditor fixtures={bracket.fixtures} key={selectedBye.id} tournamentId={tournamentId} slot={selectedBye} fixture={selectedFixture} groups={bracket.groups} slots={bracket.slots} candidates={confirmedTeams.map(r => ({ registrationId: r.id, teamName: r.teamName ?? r.teamId }))} canWrite={canWrite && !staged} registrationsLoaded={registrationsState.status === 'success'} onClose={() => { setSelectedByeSlotId(null); setSelectedFixtureId(null); }} /> :
    selectedFixture !== null && selectedLabels !== null ? (
      <BracketNodePanel
        key={selectedFixture.id}
        tournamentId={tournamentId}
        fixture={selectedFixture}
        groups={bracket.groups}
        fixtures={bracket.fixtures}
        slots={bracket.slots}
        registrations={registrations}
        registrationsLoaded={registrationsState.status === 'success'}
        sideLabels={selectedLabels}
        canWrite={canWrite}
        showToast={showToast}
        sideColumn={sidePanel}
        swapPending={swapPending}
        onSwapPendingChange={setSwapPending}
        onClose={() => {
          if (sidePanel) focusFixtureOpener(selectedFixture.id);
          setSelectedFixtureId(null);
        }}
      >
        {standingsColumn}
      </BracketNodePanel>
    ) : null;
  const showPanelColumn = sidePanel && panel !== null;
  const scrollDetails = showPanelColumn && !selectedBye;

  const tray = (collapsible: boolean) => (
    <BracketTeamTray
      registrations={registrations}
      registrationsState={registrationsState}
      slots={bracket.slots}
      directPlacedIds={directPlacedIds}
      pendingRegistrationId={activePendingId}
      canWrite={canWrite}
      staged={staged}
      isStage1OrDirectSelected={isStage1OrDirectSelected}
      collapsible={collapsible}
      expanded={collapsible ? controls.trayOpen === true : undefined}
      onExpandedChange={collapsible ? controls.setTrayOpen : undefined}
      onClose={collapsible ? undefined : () => controls.setTrayOpen(false)}
      onPick={pickRegistration}
    />
  );
  const sharedViewProps = {
    selectedFixtureId: selectedFixture?.id ?? null,
    filterMatchIds,
    pendingRegistrationId: canPlaceOnCanvas && !swapPending ? activePendingId : null,
    canWrite: canPlaceOnCanvas && !swapPending,
    onSelectFixture: selectFixture,
    onAssignSlot: placement.placeIntoSlot,
    onAssignDirect: placement.placeDirect,
  };

  return (
    <div className="flex w-full min-w-0 max-w-full flex-col gap-4">
      {trayCollapsible ? tray(true) : null}
      {leagueGrid && showStandings && !sidePanel ? (
        <div className="flex justify-end">
          <AdminButton variant="secondary" size="md" onClick={() => setStandingsSheetOpen(true)}>
            순위표
          </AdminButton>
        </div>
      ) : null}
      <div className="flex min-w-0 items-start gap-4">
        {!trayCollapsible && trayColumnOpen && !(showPanelColumn && controls.trayOpen === null) ? (
          <div className="w-[240px] shrink-0">{tray(false)}</div>
        ) : null}
        <div data-testid="bracket-canvas-area" className="min-w-0 flex-1">
          {leagueGrid ? (
            <BracketLeagueGrid groups={visible.groups} fixtures={visible.fixtures} slots={visible.slots} {...sharedViewProps} />
          ) : (
            <BracketCanvas
              onSelectManualBye={(_, id) => setManualId(id)}
              scopedPool={Boolean(pool)}
              sixTeamState={sixTeamState}
              registrations={registrations}
              groups={visible.groups}
              fixtures={visible.fixtures}
              slots={visible.slots}
              onSelectBye={selectBye}
              {...sharedViewProps}
            />
          )}
        </div>
        {showPanelColumn || standingsColumn ? (
          <div className={`${STICKY_BELOW_ADMIN_TABS} flex shrink-0 flex-col gap-4 ${showPanelColumn ? 'w-[360px]' : 'w-[320px]'} ${scrollDetails ? '' : 'overflow-y-auto overscroll-contain'}`}>
            {showPanelColumn ? panel : null}
            {scrollDetails ? null : standingsColumn}
          </div>
        ) : null}
      </div>

      {manualGroup && manualBye && <BottomSheet open title="부전승 자리 편집" onClose={() => setManualId(null)}>
        <ManualByeEditor tournamentId={tournamentId} group={manualGroup} bye={manualBye} teams={confirmedTeams}
          fixtures={visible.fixtures} groups={visible.groups} canWrite={canWrite && !staged && registrationsState.status === 'success'} onSaved={() => setManualId(null)} />
      </BottomSheet>}
      {panel !== null && selectedFixture !== null && !sidePanel ? (
        <BracketInspectorDrawer
          open
          pending={swapPending}
          onClose={() => {
            setSelectedByeSlotId(null);
            setSelectedFixtureId(null);
          }}
          ariaLabel={selectedBye ? '부전승 자리 편집' : fixtureTitle(selectedFixture, groupsById)}
        >
          {panel}
        </BracketInspectorDrawer>
      ) : null}

      {showStandings && !sidePanel && standingsSheetOpen ? (
        <BottomSheet open onClose={() => setStandingsSheetOpen(false)} title="조별 순위">
          <BracketLeagueStandings groups={standingsGroups} />
        </BottomSheet>
      ) : null}
    </div>
  );
}
