'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { useV1AdminBracket } from '@/hooks/admin/use-v1-admin-tournaments';
import { useV1RandomFillSlots } from '@/hooks/use-v1-bracket-canvas';
import { describeBracketCanvasError } from '@/lib/bracket-canvas-errors';
import { collectLockedSlotIds } from '@/lib/bracket-canvas-layout';
import { describeStandingsFill } from '@/lib/bracket-standings-fill-message';
import { listBracketNameSlots } from '@/lib/bracket-name-slots';
import type { V1AdminTournamentRegistration, V1Tournament } from '@/types/api';
import { summarizeBracket } from './bracket-publish-control';
import {
  bracketCreateAction,
  buildBracketToolMenus,
  hasGroupRankSlots,
  type BracketCreateKey,
  type BracketToolItem,
  type BracketToolKey,
} from './bracket-tool-menus';
import type { RegistrationsLoadState } from './bracket-team-tray';
import { unplacedTeamCount } from './unplaced-team-count';
import type { BracketViewControls } from './use-bracket-view-controls';
import { useBracketResetFlow } from './use-bracket-reset-flow';

const StagePlanDialog = dynamic(
  () => import('@/components/admin/stages/stage-plan-dialog').then((module) => module.StagePlanDialog),
  { ssr: false },
);
const BracketFixtureToolsDialog = dynamic(
  () => import('./bracket-fixture-tools-dialog').then((module) => module.BracketFixtureToolsDialog),
  { ssr: false },
);
const BracketStandingsFillDialog = dynamic(
  () => import('./bracket-standings-fill-dialog').then((module) => module.BracketStandingsFillDialog),
  { ssr: false },
);
const BracketNameTeamsDialog = dynamic(
  () => import('./bracket-name-teams-dialog').then((module) => module.BracketNameTeamsDialog),
  { ssr: false },
);
const BracketTemplateDialog = dynamic(
  () => import('./bracket-template-dialog').then((module) => module.BracketTemplateDialog),
  { ssr: false },
);
const FinalistAssignmentDialog = dynamic(
  () => import('./finalist-assignment-dialog').then((module) => module.FinalistAssignmentDialog),
  { ssr: false },
);
const MultiFinalsWizard = dynamic(
  () => import('./multi-finals-wizard').then((module) => module.MultiFinalsWizard),
  { ssr: false },
);

export interface UseBracketToolsInput {
  tournamentId: string;
  tournament: V1Tournament | undefined;
  registrations: V1AdminTournamentRegistration[];
  registrationsState: RegistrationsLoadState;
  canWrite: boolean;
  role: string;
  showToast: (message: string, variant?: 'success' | 'error') => void;
  controls: BracketViewControls;
  /** 지금 보는 방식 — 그림 보기에만 있는 도구(참가팀 목록)를 목록 보기에서 빼는 데 쓴다. */
  view: 'canvas' | 'list' | 'stages';
  onAssignmentModeChange: (mode: 'time' | 'court' | null) => void;
  /** 인라인 단계·편성 화면으로 전환하는 콜백. 주면 모달 대신 페이지 안으로 연다. */
  onOpenStagePool?: (poolKey: string) => void;
}

export interface BracketTools {
  loading: boolean;
  isEmpty: boolean;
  hasGroups: boolean;
  emptySlotCount: number;
  summary: string;
  unscheduledCount: number;
  menus: { teamFill: ActionSheetAction[]; match: ActionSheetAction[]; timeVenue: ActionSheetAction[] };
  create: { key: BracketCreateKey; label: string } | null;
  openCreate: () => void;
  /** Opens the stage manager on one pool (tie decision links). */
  openStagePool: (poolKey: string) => void;
  resetError: string | null;
  dialogs: ReactNode;
}

type OpenDialog = 'template' | 'stage' | 'stage-ranks' | 'standings' | 'finalists' | 'name-teams' | 'add' | 'link' | null;
type MultiFinalsMode = 'create' | 'rules' | 'assign';

const MULTI_TOAST = { create: '토너먼트 대진을 생성했어요.', rules: '토너먼트 배정 규칙을 저장했어요.', assign: '진출팀을 대진에 배정했어요.' } as const;

export function useBracketTools(input: UseBracketToolsInput): BracketTools {
  const { tournamentId, tournament, registrations, registrationsState, canWrite, role, showToast, controls, view, onAssignmentModeChange, onOpenStagePool } = input;
  const { data: bracket, isPending, refetch } = useV1AdminBracket(tournamentId);
  const randomFill = useV1RandomFillSlots(tournamentId, 'tournament');
  const resetFlow = useBracketResetFlow(tournamentId, canWrite, showToast);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [stagePoolKey, setStagePoolKey] = useState<string | undefined>(undefined);
  // 경기 열기 요청은 그림 보기에서 낸 것만 남긴다 — 목록에서 낸 요청은 그림이 나중에 마운트되며 먼저 소비해 패널을 뜻밖에 연다.
  // 대진을 다시 읽는 동안 보기가 바뀔 수 있어 요청하는 순간의 보기를 ref 로 읽는다.
  const viewRef = useRef(view);
  viewRef.current = view;
  const requestFocus = (fixtureId: string) => { if (viewRef.current === 'canvas') controls.requestFocus(fixtureId); };
  // 닫히는 동안 내용이 바뀌지 않게 마지막 방식을 남겨 둔다.
  const [multiFinals, setMultiFinals] = useState<{ mode: MultiFinalsMode; open: boolean }>({ mode: 'create', open: false });
  const format = tournament?.format;
  const hasStagePlan = Boolean(tournament?.stagePlan);
  const groups = useMemo(() => bracket?.groups ?? [], [bracket]);
  const fixtures = useMemo(() => bracket?.fixtures ?? [], [bracket]);
  const slots = useMemo(() => bracket?.slots ?? [], [bracket]);
  const loaded = bracket !== undefined;
  const isEmpty = loaded && groups.length === 0 && fixtures.length === 0;
  const confirmedTeams = registrations.filter((registration) => registration.status === 'confirmed');
  const teamNames = useMemo(
    () => new Map(groups.flatMap((group) => group.groupTeams.flatMap((team) => (team.registrationId && team.teamName ? [[team.registrationId, team.teamName] as const] : [])))),
    [groups],
  );
  const templateFormat = format === 'knockout' || format === 'league' || format === 'group_knockout' ? format : null;
  const supportsRound12 = groups.filter((group) => group.phase === 'group').length === 5 && groups.some((group) => group.phase === 'round12');
  const nameSlots = listBracketNameSlots(fixtures, groups);
  const unscheduledCount = fixtures.filter((fixture) => fixture.scheduledAt === null).length;

  // 무작위 채우기는 자리만 채우므로 경기에 직접 들어간 팀은 미배정으로 센다.
  const lockedSlotIds = collectLockedSlotIds(fixtures);
  const groupPhaseIds = new Set(groups.filter((group) => group.phase === 'group').map((group) => group.id));
  const useGroupScope = (format === 'group_knockout' || format === 'league_knockouts') && groupPhaseIds.size > 0;
  const placedIds = new Set(slots.filter((slot) => slot.kind !== 'GROUP_RANK' && slot.registrationId !== null).map((slot) => slot.registrationId));
  const emptySlotCount = slots.filter((slot) => (useGroupScope ? slot.kind === 'ENTRY' && slot.groupId !== null && groupPhaseIds.has(slot.groupId) : slot.kind !== 'GROUP_RANK') && !lockedSlotIds.has(slot.id) && slot.registrationId === null).length;
  const slotUnplacedCount = confirmedTeams.filter((registration) => !placedIds.has(registration.id)).length;
  const randomFillBlockedReason =
    registrationsState.status === 'pending' ? '참가팀을 불러오는 중이에요.'
      : registrationsState.status === 'error' ? '참가팀을 불러오지 못했어요.'
        : emptySlotCount === 0 ? '비어 있는 자리가 없어요.'
          : slotUnplacedCount === 0 ? '배정할 수 있는 팀이 없어요.'
            : null;
  // 방식을 모르면 리그에도 토너먼트 폼이 열리므로, 알 때까지 경기 추가·연결을 막는다.
  const formatUnknownReason = format === undefined ? '대회 방식을 아직 확인하지 못해 경기를 추가하거나 연결할 수 없어요.' : null;

  const create = bracketCreateAction({ format, hasStagePlan, canWrite });
  const openStageOrDialog = (poolKey: string) => {
    if (onOpenStagePool) {
      onOpenStagePool(poolKey);
      return;
    }
    setStagePoolKey(poolKey || undefined);
    setDialog('stage');
  };
  const openCreate = (key: BracketCreateKey) => {
    if (key === 'template') setDialog('template');
    else if (key === 'stage') openStageOrDialog('');
    else setMultiFinals({ mode: 'create', open: true });
  };

  const handleRandomFill = () => {
    if (randomFill.isPending) return;
    randomFill.mutate(undefined, {
      onSuccess: (result) => showToast(result.assignments.length === 0 ? '채울 수 있는 자리가 없어요.' : `${result.assignments.length}개 자리를 채웠어요.`, 'success'),
      onError: (err) => showToast(describeBracketCanvasError(err, '자리를 채우지 못했어요.'), 'error'),
    });
  };
  const handlers: Record<BracketToolKey, () => void> = {
    'random-fill': handleRandomFill,
    'standings-fill': () => setDialog('standings'),
    finalists: () => setDialog('finalists'),
    'team-tray': () => controls.setTrayOpen(true),
    'stage-teams': () => openStageOrDialog(''),
    'stage-ranks': () => setDialog('stage-ranks'),
    'multi-finals-assign': () => setMultiFinals({ mode: 'assign', open: true }),
    'multi-finals-rules': () => setMultiFinals({ mode: 'rules', open: true }),
    'name-teams': () => setDialog('name-teams'),
    'add-fixture': () => setDialog('add'),
    'link-fixtures': () => setDialog('link'),
    template: () => setDialog('template'),
    'multi-finals-create': () => openCreate('multi-finals-create'),
    reset: resetFlow.start,
    'time-assign': () => onAssignmentModeChange('time'),
    'court-assign': () => onAssignmentModeChange('court'),
    'unscheduled-only': () => controls.setUnscheduledOnly(!controls.unscheduledOnly),
  };

  const model = buildBracketToolMenus({
    format, hasStagePlan, isEmpty, canWrite: canWrite && loaded, leagueGrid: format === 'league',
    hasGroupPhase: groups.some((group) => group.phase === 'group'), hasGroupRankSlots: hasGroupRankSlots(slots),
    randomFillBlockedReason, formatUnknownReason,
    unplacedTeamCount: bracket === undefined ? 0 : unplacedTeamCount(registrations, bracket),
    nameSlotCount: nameSlots.reduce((sum, name) => sum + name.count, 0),
    unscheduledCount, unscheduledOnly: controls.unscheduledOnly, canvasView: view === 'canvas',
    randomFillPending: randomFill.isPending, resetBusy: resetFlow.busy,
  });
  const toAction = (item: BracketToolItem): ActionSheetAction => ({
    key: item.key, label: item.label, description: item.description, destructive: item.destructive, groupLabel: item.groupLabel,
    disabled: Boolean(item.disabledReason), disabledReason: item.disabledReason, onSelect: handlers[item.key],
  });
  const menus = { teamFill: model.teamFill.map(toAction), match: model.match.map(toAction), timeVenue: model.timeVenue.map(toAction) };

  const close = () => setDialog(null);
  const dialogs = (
    <>
      {bracket !== undefined && format !== undefined && (dialog === 'add' || dialog === 'link') ? (
        <BracketFixtureToolsDialog
          key={`tools-${dialog}`}
          open
          mode={dialog === 'link' ? 'link' : 'add'}
          format={format}
          tournamentId={tournamentId}
          bracket={bracket}
          onFixtureCreated={requestFocus}
          onClose={close}
          showToast={showToast}
        />
      ) : null}
      {templateFormat !== null && dialog === 'template' ? (
        <BracketTemplateDialog
          open
          tournamentId={tournamentId}
          format={templateFormat}
          allowSplitBracket={tournament?.kind === 'regular_tournament'}
          plannedTeamCount={tournament?.teamCount}
          confirmedTeamCount={confirmedTeams.length}
          confirmedTeamCountStatus={registrationsState.status}
          hasExistingBracket={!isEmpty}
          onApplied={() => {
            void refetch().then(({ data }) => {
              const first = [...(data?.fixtures ?? [])].sort((a, b) => a.fixtureNumber - b.fixtureNumber)[0];
              if (first) requestFocus(first.id);
            });
          }}
          onClose={close}
          showToast={showToast}
        />
      ) : null}
      {dialog === 'standings' ? (
        <BracketStandingsFillDialog
          open
          tournamentId={tournamentId}
          teamNames={teamNames}
          onClose={close}
          onFilled={(result) => showToast(describeStandingsFill(result), 'success')}
          onError={(message) => showToast(message, 'error')}
        />
      ) : null}
      {dialog === 'name-teams' ? (
        <BracketNameTeamsDialog
          tournamentId={tournamentId}
          names={nameSlots}
          teams={confirmedTeams}
          placedIds={new Set(fixtures.flatMap((fixture) => [fixture.homeRegistrationId, fixture.awayRegistrationId]).filter((id): id is string => id !== null))}
          teamsStatus={registrationsState.status}
          onClose={close}
          showToast={showToast}
        />
      ) : null}
      {dialog === 'finalists' ? <FinalistAssignmentDialog tournamentId={tournamentId} supportsRound12={supportsRound12} onClose={close} showToast={showToast} /> : null}
      {tournament !== undefined && hasStagePlan && dialog === 'stage' ? (
        <StagePlanDialog open onClose={close} tournamentId={tournamentId} canWrite={canWrite} canOverride={role === 'PLATFORM_OPS'} tournamentStatus={tournament.status} initialPoolKey={stagePoolKey} />
      ) : null}
      {dialog === 'stage-ranks' ? <StagePlanDialog open onClose={close} tournamentId={tournamentId} canWrite={canWrite} canOverride={false} tournamentStatus={tournament?.status} mode="ranks" /> : null}
      {format === 'league_knockouts' && !hasStagePlan && multiFinals.open ? (
        <MultiFinalsWizard
          tournamentId={tournamentId}
          mode={multiFinals.mode}
          open
          onClose={() => setMultiFinals((previous) => ({ ...previous, open: false }))}
          onApplied={() => showToast(MULTI_TOAST[multiFinals.mode], 'success')}
        />
      ) : null}
      {resetFlow.ConfirmModal}
    </>
  );

  return {
    loading: isPending,
    isEmpty,
    hasGroups: groups.length > 0,
    emptySlotCount,
    summary: summarizeBracket(groups, fixtures),
    unscheduledCount,
    menus,
    create,
    openCreate: () => { if (create !== null) openCreate(create.key); },
    openStagePool: openStageOrDialog,
    resetError: resetFlow.error,
    dialogs,
  };
}
