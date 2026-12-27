'use client';

import { useEffect, useMemo, useRef } from 'react';
import {
  findCachedGameIdForFixture,
  useV1FixtureLineup,
  useV1Game,
  postV1GameCommand,
} from '@/hooks/use-v1-game-operations';
import { useV1GameResultRevisions } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { useV1GameOperationsConsole, gameOperationsErrorMessage, isRetryableGameOperationsErrorCode } from '@/hooks/use-v1-game-operations-console';
import { useQueryClient } from '@tanstack/react-query';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useTournamentOpsRole } from '@/components/tournament-ops/role-context';
import { AbnormalEndDialog, OperateConsoleCore, rosterForSide } from '@/shared/game-operations';
import { KickoffChecklist } from './kickoff-checklist';
import { ConsoleResultReview } from './console-result-review';
import { PenaltyShootoutPanel } from './penalty-shootout-panel';

/**
 * 토너먼트 진출·대진 수정 직후 콘솔을 먼저 열어 둔 기기가 비동기 명단 동기화 완료를
 * 놓치지 않도록 제한 횟수(3회)만큼만 다시 조회하는 간격. 실제 등록 선수가 0명인 팀에서
 * 무한 폴링이 돌지 않도록 3회 뒤에는 멈춘다.
 */
const EMPTY_ROSTER_RETRY_DELAYS_MS = [1_500, 3_000, 6_000] as const;

export interface OperateConsoleProps {
  readonly tournamentId: string;
  readonly fixtureId: string;
  readonly initialGameId?: string | null;
}

export function OperateConsole({ tournamentId, fixtureId, initialGameId = null }: OperateConsoleProps) {
  const tournamentOpsRole = useTournamentOpsRole();
  const queryClient = useQueryClient();
  const fixtureLineup = useV1FixtureLineup(tournamentId, fixtureId);
  const cachedGameId = findCachedGameIdForFixture(queryClient, tournamentId, fixtureId);
  const normalizedInitialGameId = initialGameId?.trim() || null;
  const gameId = fixtureLineup.data?.gameId ?? normalizedInitialGameId ?? cachedGameId;
  const gameDetail = useV1Game(gameId);
  const authMe = useV1AuthMe();
  const { confirm, ConfirmModal } = useConfirm();
  const operations = useV1GameOperationsConsole({
    gameId,
    initialLastSequence: gameDetail.data?.lastSequence ?? 0,
    takeoverEnabled: tournamentOpsRole !== 'SUPPORT_READONLY',
    gameDetailGameId: gameDetail.data?.id ?? null,
    gameDetailStatus: gameDetail.status,
    realtimeAuthorization: gameDetail.data?.realtimeAuthorization ?? null,
    operationMode: 'tournament-leased',
    gameSourceType: gameDetail.data?.sourceType ?? null,
    gameActorRole: gameDetail.data?.actorRole ?? null,
  });
  const effectiveGameState = operations.gameSnapshot?.state ?? gameDetail.data?.state ?? null;
  const resultRevisions = useV1GameResultRevisions(gameId, { enabled: effectiveGameState === 'ENDED' });

  const refetchGameRef = useRef(gameDetail.refetch);
  refetchGameRef.current = gameDetail.refetch;
  const refetchLineupRef = useRef(fixtureLineup.refetch);
  refetchLineupRef.current = fixtureLineup.refetch;

  const assignedSidesSignature = useMemo(
    () => (gameDetail.data?.sides ?? []).map((side) => `${side.id}:${side.teamId ?? ''}`).join('|'),
    [gameDetail.data?.sides],
  );
  const hasUnassignedSide = useMemo(
    () => (gameDetail.data?.sides ?? []).some((side) => side.teamId === null),
    [gameDetail.data?.sides],
  );
  const hasEmptyAssignedSide = useMemo(() => {
    if (!fixtureLineup.isSuccess) return false;
    const sides = gameDetail.data?.sides ?? [];
    const lineups = fixtureLineup.data?.lineups ?? [];
    return sides.some((side) => side.teamId !== null && rosterForSide(lineups, side.id).length === 0);
  }, [fixtureLineup.isSuccess, fixtureLineup.data?.lineups, gameDetail.data?.sides]);

  // 대진 진출·팀 교체로 사이드 팀 배정이 바뀌면(예: 4강전 팀 확정) 명단을 다시 받는다.
  const previousSidesRef = useRef<{ gameId: string | null; signature: string }>({ gameId, signature: '' });
  useEffect(() => {
    const prev = previousSidesRef.current;
    previousSidesRef.current = { gameId, signature: assignedSidesSignature };
    if (prev.gameId !== gameId || prev.signature === '' || assignedSidesSignature === '') return;
    if (prev.signature !== assignedSidesSignature) {
      void refetchLineupRef.current();
    }
  }, [gameId, assignedSidesSignature]);

  // 다른 기기에서 경기를 시작해 상태가 LIVE 로 넘어온 경우에도 최신 명단을 다시 받는다.
  const previousStateRef = useRef<{ gameId: string | null; state: typeof effectiveGameState }>({
    gameId,
    state: null,
  });
  useEffect(() => {
    const prev = previousStateRef.current;
    previousStateRef.current = { gameId, state: effectiveGameState };
    if (prev.gameId !== gameId || prev.state === null) return;
    if (prev.state !== 'LIVE' && effectiveGameState === 'LIVE') {
      void refetchLineupRef.current();
    }
  }, [gameId, effectiveGameState]);

  // 시작 전(SCHEDULED)이거나 배정 팀 명단이 비어 있는 동안 소켓 스냅숏 버전이 올라가면(진출·팀 변경·시작 등)
  // 낡은 gameDetail.sides 캐시에 의존하지 않고 경기 상세(미배정 사이드 존재 시)와 명단을 즉시 다시 받는다.
  const snapshotVersion = operations.gameSnapshot?.version ?? null;
  const previousVersionRef = useRef<{ gameId: string | null; version: number | null }>({
    gameId,
    version: null,
  });
  useEffect(() => {
    const prev = previousVersionRef.current;
    previousVersionRef.current = { gameId, version: snapshotVersion };
    if (prev.gameId !== gameId || prev.version === null || snapshotVersion === null) return;
    if (snapshotVersion > prev.version && (hasEmptyAssignedSide || effectiveGameState === 'SCHEDULED')) {
      if (hasUnassignedSide) {
        void refetchGameRef.current();
      }
      void refetchLineupRef.current();
    }
  }, [gameId, snapshotVersion, hasEmptyAssignedSide, effectiveGameState, hasUnassignedSide]);

  // 진출 직후 비동기 명단 동기화가 진행 중인 상태에서 콘솔을 연 경우 최대 3회까지 짧게 재조회한다.
  const emptyRetryCountRef = useRef(0);
  useEffect(() => {
    emptyRetryCountRef.current = 0;
  }, [gameId, assignedSidesSignature]);

  useEffect(() => {
    if (!hasEmptyAssignedSide || fixtureLineup.isFetching) return undefined;
    if (effectiveGameState !== 'SCHEDULED' && effectiveGameState !== 'LIVE') return undefined;
    const attempt = emptyRetryCountRef.current;
    if (attempt >= EMPTY_ROSTER_RETRY_DELAYS_MS.length) return undefined;
    const delayMs = EMPTY_ROSTER_RETRY_DELAYS_MS[attempt];
    const timer = setTimeout(() => {
      emptyRetryCountRef.current = attempt + 1;
      void refetchLineupRef.current();
    }, delayMs);
    return () => clearTimeout(timer);
  }, [hasEmptyAssignedSide, fixtureLineup.isFetching, effectiveGameState, fixtureLineup.dataUpdatedAt]);

  return (
    <OperateConsoleCore
      gameId={gameId}
      runtime={{
        authUserId: authMe.data?.user.id,
        resultRevisions: resultRevisions.data,
        queryClient,
        confirm,
        confirmModal: ConfirmModal,
        postGameCommand: postV1GameCommand,
        gameOperationsErrorMessage,
        errorMessage: extractOperatorErrorMessage,
        isRetryableGameOperationsErrorCode,
        operations,
      }}
      gameDetail={gameDetail}
      lineupsQuery={{
        data: fixtureLineup.data?.lineups,
        isLoading: fixtureLineup.isLoading,
        isFetching: fixtureLineup.isFetching,
        isError: fixtureLineup.isError,
        error: fixtureLineup.error,
        refetch: () => fixtureLineup.refetch(),
      }}
      refreshLineupsAfterStart={async () => {
        await fixtureLineup.refetch({ throwOnError: true });
      }}
      leaseRequired
      takeoverEnabled={tournamentOpsRole !== 'SUPPORT_READONLY'}
      operatorScopeKey={tournamentOpsRole}
      operationContextKey={JSON.stringify([tournamentId, fixtureId])}
      headerTopClass="top-[var(--tournament-ops-mobile-header-offset,52px)]"
      allowPenaltyShootout={gameDetail.data?.isKnockoutFixture === true}
      resultReviewEnabled={Boolean(tournamentId && fixtureId)}
      renderResultReview={(resultGameId) => (
        <ConsoleResultReview key={`${fixtureId}:${resultGameId}`} gameId={resultGameId} tournamentId={tournamentId} fixtureId={fixtureId} />
      )}
      renderAbnormalEndDialog={(props) => <AbnormalEndDialog {...props} />}
      renderKickoffChecklist={(props) => <KickoffChecklist {...props} />}
      renderPenaltyShootoutPanel={(props) => <PenaltyShootoutPanel {...props} />}
    />
  );
}


export { COMMAND_RESPONSE_TIMEOUT_MS, teammatesForSide } from '@/shared/game-operations';
