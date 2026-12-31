import type { Prisma } from '@prisma/client';
import { selectLineupParticipantsWithDraftFallback } from '../core/latest-lineup-participants';
import { enqueueRosterResync } from './roster-resync-events';

/**
 * 결과 무효로 경기를 새로 만들 때, 팀이 원래 경기에 정해 둔 값(출전 제외·골키퍼·선발)을 새 경기로 옮기고
 * 새 경기 명단을 다시 계산하도록 남긴다. 원래 경기의 행은 기록으로 그대로 둔다.
 */
export async function carryTeamRosterChoices(tx: Prisma.TransactionClient, fromGameId: string, toGameId: string): Promise<void> {
  const [fromSides, toSides] = await Promise.all(
    [fromGameId, toGameId].map((gameId) => tx.v1GameSide.findMany({ where: { gameId }, select: { id: true, sideKey: true } })),
  );
  const sideIdMap = new Map(fromSides.flatMap((from) => {
    const to = toSides.find((side) => side.sideKey === from.sideKey);
    return to ? [[from.id, to.id] as const] : [];
  }));

  const adjustments = await tx.v1GameRosterAdjustment.findMany({ where: { gameId: fromGameId, revokedAt: null } });
  await tx.v1GameRosterAdjustment.createMany({
    data: adjustments.flatMap(({ sideId, teamId, userId, action, reason, actorUserId, actorRole, createdAt }) => {
      const toSideId = sideIdMap.get(sideId);
      return toSideId ? [{ gameId: toGameId, sideId: toSideId, teamId, userId, action, reason, actorUserId, actorRole, createdAt }] : [];
    }),
  });
  const roles = await tx.v1GameRosterRole.findMany({ where: { gameId: fromGameId } });
  await tx.v1GameRosterRole.createMany({
    data: roles.flatMap(({ sideId, teamId, userId, goalkeeper }) => {
      const toSideId = sideIdMap.get(sideId);
      return toSideId ? [{ gameId: toGameId, sideId: toSideId, teamId, userId, goalkeeper }] : [];
    }),
  });

  // 선발·후보는 조정 행이 아니라 참가자 행(started)에 있다. 명단 재계산은 새 경기의 참가자 행에서 이어받는다.
  const [lineups, participants, toLineups, toParticipants] = await Promise.all([
    tx.v1GameLineup.findMany({ where: { gameId: fromGameId, invalidatedAt: null }, select: { id: true, sideId: true, revision: true, state: true } }),
    tx.v1GameParticipant.findMany({
      where: { gameId: fromGameId },
      select: { id: true, sideId: true, lineupId: true, userId: true, displayNameSnapshot: true, jerseyNumber: true, position: true, started: true },
    }),
    tx.v1GameLineup.findMany({ where: { gameId: toGameId }, select: { id: true, sideId: true } }),
    tx.v1GameParticipant.findMany({ where: { gameId: toGameId }, select: { id: true, sideId: true, userId: true, displayNameSnapshot: true } }),
  ]);
  const shown = selectLineupParticipantsWithDraftFallback(participants, lineups);
  for (const [fromSideId, toSideId] of sideIdMap) {
    const rows = shown.filter((row) => row.sideId === fromSideId);
    if (!rows.some((row) => !row.started)) continue;
    const seeded = toParticipants.filter((row) => row.sideId === toSideId);
    const lineupId = toLineups.find((lineup) => lineup.sideId === toSideId)?.id;
    if (seeded.length === 0 && lineupId) {
      await tx.v1GameParticipant.createMany({
        data: rows.map(({ userId, displayNameSnapshot, jerseyNumber, position, started }) => ({
          gameId: toGameId, sideId: toSideId, lineupId, userId, displayNameSnapshot, jerseyNumber, position, started,
        })),
      });
      continue;
    }
    const bench = seeded.filter((row) => rows.some((old) => !old.started &&
      (row.userId ? old.userId === row.userId : old.userId === null && old.displayNameSnapshot === row.displayNameSnapshot)));
    await tx.v1GameParticipant.updateMany({ where: { id: { in: bench.map((row) => row.id) } }, data: { started: false } });
  }

  await enqueueRosterResync(tx, [{ scope: 'game', gameId: toGameId }]);
}
