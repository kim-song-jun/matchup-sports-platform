import { ConflictException } from '@nestjs/common';
import { V1GameSideKey, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

/**
 * 한 게임의 홈 ↔ 원정. `v1_game_sides` 는 `(game_id, side_key)` 가 non-deferrable 유니크 인덱스라 `side_key` 를
 * 직접 맞바꾸면 23505 가 난다. 사이드 행의 팀·표시명을 맞바꾸고 `sideId` 에 매달린 행도 팀을 따라 옮긴다.
 * 이벤트를 빠뜨리면 「경기 시작 취소」로 남은 이력이 상대 팀의 것으로 읽힌다.
 */
export async function swapGameSidesInTx(tx: Prisma.TransactionClient, gameId: string): Promise<void> {
  const sides = await tx.v1GameSide.findMany({
    where: { gameId },
    select: { id: true, sideKey: true, teamId: true, displayNameSnapshot: true },
  });
  const homeSide = sides.find((side) => side.sideKey === V1GameSideKey.HOME);
  const awaySide = sides.find((side) => side.sideKey === V1GameSideKey.AWAY);
  if (homeSide === undefined || awaySide === undefined) {
    throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_SIDE_MISSING', message: '경기의 게임 사이드를 찾을 수 없어요.' });
  }

  await tx.v1GameSide.update({
    where: { id: homeSide.id },
    data: { teamId: awaySide.teamId, displayNameSnapshot: awaySide.teamId === null ? '홈 팀 미정' : awaySide.displayNameSnapshot },
  });
  await tx.v1GameSide.update({
    where: { id: awaySide.id },
    data: { teamId: homeSide.teamId, displayNameSnapshot: homeSide.teamId === null ? '어웨이 팀 미정' : homeSide.displayNameSnapshot },
  });

  const tempSideId = `swap:${randomUUID()}`;
  for (const [from, to] of [[homeSide.id, tempSideId], [awaySide.id, homeSide.id], [tempSideId, awaySide.id]]) {
    const args = { where: { gameId, sideId: from }, data: { sideId: to } };
    await tx.v1GameLineup.updateMany(args);
    await tx.v1GameParticipant.updateMany(args);
    await tx.v1GameEvent.updateMany(args);
  }

  const adjustments = await tx.v1GameRosterAdjustment.findMany({
    where: { gameId, sideId: { in: [homeSide.id, awaySide.id] } },
    select: { id: true, sideId: true },
  });
  for (const adjustment of adjustments) {
    await tx.v1GameRosterAdjustment.update({
      where: { id: adjustment.id },
      data: { sideId: adjustment.sideId === homeSide.id ? awaySide.id : homeSide.id },
    });
  }

  const roles = await tx.v1GameRosterRole.findMany({
    where: { gameId, sideId: { in: [homeSide.id, awaySide.id] } },
    select: { sideId: true, teamId: true, userId: true },
  });
  for (const role of roles) {
    await tx.v1GameRosterRole.update({
      where: { gameId_sideId_teamId_userId: { gameId, sideId: role.sideId, teamId: role.teamId, userId: role.userId } },
      data: { sideId: role.sideId === homeSide.id ? awaySide.id : homeSide.id },
    });
  }

  const boards = await tx.v1TeamTacticsBoard.findMany({
    where: { gameId, sideId: { in: [homeSide.id, awaySide.id] } },
    select: { id: true, sideId: true, teamId: true, formation: true, updatedByUserId: true },
  });
  if (boards.length === 1) {
    const board = boards[0];
    await tx.v1TeamTacticsBoard.update({
      where: { id: board.id },
      data: { sideId: board.sideId === homeSide.id ? awaySide.id : homeSide.id },
    });
  } else if (boards.length === 2) {
    const [first, second] = boards;
    const [firstEntries, secondEntries] = await Promise.all([
      tx.v1TeamTacticsBoardEntry.findMany({ where: { boardId: first.id }, select: { id: true } }),
      tx.v1TeamTacticsBoardEntry.findMany({ where: { boardId: second.id }, select: { id: true } }),
    ]);
    await tx.v1TeamTacticsBoard.update({
      where: { id: first.id },
      data: { teamId: second.teamId, formation: second.formation, updatedByUserId: second.updatedByUserId, version: { increment: 1 } },
    });
    await tx.v1TeamTacticsBoard.update({
      where: { id: second.id },
      data: { teamId: first.teamId, formation: first.formation, updatedByUserId: first.updatedByUserId, version: { increment: 1 } },
    });
    if (firstEntries.length > 0) {
      await tx.v1TeamTacticsBoardEntry.updateMany({ where: { id: { in: firstEntries.map((entry) => entry.id) } }, data: { boardId: second.id } });
    }
    if (secondEntries.length > 0) {
      await tx.v1TeamTacticsBoardEntry.updateMany({ where: { id: { in: secondEntries.map((entry) => entry.id) } }, data: { boardId: first.id } });
    }
  }

  await tx.v1Game.update({ where: { id: gameId }, data: { version: { increment: 1 } } });
}
