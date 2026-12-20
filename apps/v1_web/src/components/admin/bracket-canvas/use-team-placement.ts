'use client';

import { useRef } from 'react';
import { useV1UpdateFixture } from '@/hooks/admin/use-v1-admin-tournaments';
import { useV1AssignTournamentSlot, type AssignStageTeamsInput } from '@/hooks/use-v1-bracket-canvas';
import { describeBracketCanvasError } from '@/lib/bracket-canvas-errors';
import { isFixtureLocked, type SideKey } from '@/lib/bracket-canvas-layout';
import { TEAM_IN_OTHER_GROUP_MESSAGE, finalStageConflictMessage, registrationIdsBlockedForGroup } from '@/lib/bracket-group-enrollment';
import type { V1AdminTournamentBracket } from '@/types/api';
import type { StagePlanView } from '@/types/stage-plan';

export type StagePlacementOptions = {
  stageView?: StagePlanView;
  assignStage?: (
    input: AssignStageTeamsInput,
    callbacks: { onSuccess: () => void; onError: (err: unknown) => void },
  ) => void;
  stagePending?: boolean;
};

/** 팀을 자리(슬롯)나 경기에 넣는 두 경로 — 한 팀 한 조·결선 충돌을 요청 전에 막는다. 성공하면 `onPlaced`. */
export function useTeamPlacement(
  tournamentId: string,
  bracket: V1AdminTournamentBracket,
  showToast: (message: string, variant?: 'success' | 'error') => void,
  onPlaced?: () => void,
  stageOptions?: StagePlacementOptions,
) {
  const assignSlot = useV1AssignTournamentSlot(tournamentId, 'tournament');
  const updateFixture = useV1UpdateFixture(tournamentId);
  const inFlightTargetIds = useRef(new Set<string>());

  const runWithLocks = (
    targetIds: string[],
    execute: (callbacks: { onSuccess: () => void; onError: (err: unknown) => void }) => void,
  ) => {
    if (targetIds.some((id) => inFlightTargetIds.current.has(id))) return;
    for (const id of targetIds) inFlightTargetIds.current.add(id);
    const release = () => {
      for (const id of targetIds) inFlightTargetIds.current.delete(id);
    };
    execute({
      onSuccess: () => {
        release();
        onPlaced?.();
        showToast('팀을 넣었어요.', 'success');
      },
      onError: (err: unknown) => {
        release();
        showToast(describeBracketCanvasError(err, '팀을 넣지 못했어요.'), 'error');
      },
    });
  };

  const placeIntoSlot = (slotId: string, registrationId: string, sourceSlotIdOverride?: string) => {
    if (inFlightTargetIds.current.has(`slot:${slotId}`)) return;
    const targetSlot = bracket.slots.find((slot) => slot.id === slotId);
    const stageView = stageOptions?.stageView;
    const targetPoolView = stageView?.pools.find((pool) => pool.slots.some((slot) => slot.id === slotId));

    if (targetPoolView && stageView) {
      if (targetPoolView.started) {
        showToast('이미 시작한 편성은 참가팀을 바꿀 수 없어요.', 'error');
        return;
      }
      const isDirectPool = targetPoolView.stageIndex === 0 || targetPoolView.sources.some((source) => source.directEntry === true);
      if (!isDirectPool) {
        showToast('첫 단계(직접 배정) 자리만 캔버스에서 바로 넣을 수 있어요.', 'error');
        return;
      }
      const targetIdx = targetPoolView.slots.findIndex((slot) => slot.id === slotId);
      const sourceIdx = sourceSlotIdOverride
        ? targetPoolView.slots.findIndex((slot) => slot.id === sourceSlotIdOverride)
        : targetPoolView.slots.findIndex((slot) => slot.registrationId === registrationId);
      if (targetIdx === -1 || !stageOptions?.assignStage) return;
      if (sourceIdx === targetIdx) return;
      if (sourceSlotIdOverride && sourceIdx === -1) {
        showToast('같은 편성 안의 자리끼리만 바꿀 수 있어요.', 'error');
        return;
      }
      if (targetPoolView.stageIndex > 0 && targetPoolView.sources[targetIdx] && !targetPoolView.sources[targetIdx].directEntry) {
        showToast('직접 배정 자리만 캔버스에서 바로 넣을 수 있어요.', 'error');
        return;
      }
      const sourcePoolSlotId = sourceIdx !== -1 ? targetPoolView.slots[sourceIdx]?.id : undefined;
      const stageLocks = sourcePoolSlotId ? [`slot:${slotId}`, `slot:${sourcePoolSlotId}`] : [`slot:${slotId}`];
      if (stageLocks.some((id) => inFlightTargetIds.current.has(id))) return;
      if (sourceIdx === -1) {
        const duplicatePool = stageView.pools.find(
          (pool) => pool.stageKey === targetPoolView.stageKey && pool.key !== targetPoolView.key && pool.registrationIds.includes(registrationId),
        );
        if (duplicatePool) {
          showToast('같은 단계의 다른 조에 이미 배정된 팀이에요. 그 조에서 먼저 빼 주세요.', 'error');
          return;
        }
      }
      const nextRegistrationIds = targetPoolView.slots.map((slot) => slot.registrationId);
      if (sourceIdx !== -1) {
        nextRegistrationIds[sourceIdx] = nextRegistrationIds[targetIdx] ?? null;
      }
      nextRegistrationIds[targetIdx] = registrationId;
      const assignStage = stageOptions.assignStage;
      runWithLocks(stageLocks, (callbacks) =>
        assignStage(
          {
            expectedRevision: stageView.revision,
            poolKey: targetPoolView.key,
            registrationIds: nextRegistrationIds,
            sourceVersion: targetPoolView.sourceVersion,
            draft: true,
            reason: '캔버스 팀 배정',
          },
          callbacks,
        ),
      );
      return;
    }

    const sourceSlot = sourceSlotIdOverride
      ? bracket.slots.find((slot) => slot.id === sourceSlotIdOverride)
      : bracket.slots.find((slot) => slot.kind !== 'GROUP_RANK' && slot.registrationId === registrationId);
    if (sourceSlot && inFlightTargetIds.current.has(`slot:${sourceSlot.id}`)) return;

    const slotGroupId = targetSlot?.groupId ?? null;
    if (registrationIdsBlockedForGroup(bracket.groups, slotGroupId).has(registrationId)) {
      showToast(TEAM_IN_OTHER_GROUP_MESSAGE, 'error');
      return;
    }

    if (sourceSlot) {
      if (sourceSlot.id === slotId) return;
      const sourceLocked = bracket.fixtures.some(
        (fixture) =>
          fixture.status !== 'cancelled' &&
          isFixtureLocked(fixture) &&
          (fixture.homeSlotId === sourceSlot.id || fixture.awaySlotId === sourceSlot.id),
      );
      if (sourceLocked) {
        showToast('이미 시작했거나 결과가 있는 경기의 자리는 바꿀 수 없어요.', 'error');
        return;
      }
      if (
        targetSlot?.registrationId &&
        registrationIdsBlockedForGroup(bracket.groups, sourceSlot.groupId ?? null).has(targetSlot.registrationId)
      ) {
        showToast(TEAM_IN_OTHER_GROUP_MESSAGE, 'error');
        return;
      }
      runWithLocks([`slot:${slotId}`, `slot:${sourceSlot.id}`], (callbacks) =>
        assignSlot.mutate(
          {
            slotId,
            registrationId,
            swapSlotId: sourceSlot.id,
            expectedRegistrationId: targetSlot?.registrationId ?? null,
          },
          callbacks,
        ),
      );
      return;
    }

    runWithLocks([`slot:${slotId}`], (callbacks) =>
      assignSlot.mutate({ slotId, registrationId }, callbacks),
    );
  };

  const placeDirect = (fixtureId: string, side: SideKey, registrationId: string) => {
    const lockId = `fixture:${fixtureId}:${side}`;
    if (inFlightTargetIds.current.has(lockId)) return;
    const target = bracket.fixtures.find((fixture) => fixture.id === fixtureId);
    if (registrationIdsBlockedForGroup(bracket.groups, target?.groupId ?? null).has(registrationId)) {
      showToast(TEAM_IN_OTHER_GROUP_MESSAGE, 'error');
      return;
    }
    const finalStageConflict = finalStageConflictMessage(bracket.groups, bracket.fixtures, target, registrationId);
    if (finalStageConflict !== null) {
      showToast(finalStageConflict, 'error');
      return;
    }
    runWithLocks([lockId], (callbacks) =>
      updateFixture.mutate({ fixtureId, ...(side === 'HOME' ? { homeRegistrationId: registrationId } : { awayRegistrationId: registrationId }) }, callbacks),
    );
  };

  return { placeIntoSlot, placeDirect, pending: assignSlot.isPending || updateFixture.isPending || Boolean(stageOptions?.stagePending) };
}
