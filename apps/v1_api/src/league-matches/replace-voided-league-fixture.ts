import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { GameResultVoidProjectionService } from '../game-operations/game-result-void-projection.service';
import type { GamesService } from '../games/games.service';
import { carryTeamRosterChoices } from '../games/roster/carry-roster-choices';
import { toPlaceView } from '../places/place-snapshot';
import { cascadeCancelTeamMatchSchedulesInTx } from '../team-schedules/team-schedules.service';
import { createLeagueFixture, readLeagueTeamRosters } from './league-fixture-creation';
import { assertLeagueNotEndedUnderShareLockInTx } from './league-fixture-generation-guard';

// 결과 명령이 잠근 원본 경기는 기록 보존용으로 남기고 새 경기만 편집 대상으로 노출한다.
export async function replaceVoidedLeagueFixture(
  tx: Prisma.TransactionClient, games: GamesService, leagueId: string, id: string, adminUserId: string, revisionId: string,
) {
  await assertLeagueNotEndedUnderShareLockInTx(tx, leagueId);
  const match = await tx.v1TeamMatch.findFirst({
    where: { id, leagueId, deletedAt: null, status: { not: 'cancelled' },
      game: { currentOfficialRevisionId: revisionId, currentOfficialRevision: { state: 'VOID' } } },
    include: { field: true },
  });
  const place = match && toPlaceView(match);
  if (!match?.competitionConfigVersionId || !match.regionId || !match.hostTeamId || !match.approvedApplicantTeamId || !place) {
    throw new ConflictException({ code: 'FIXTURE_RESET_NOT_ALLOWED', message: '경기의 팀·장소·규칙을 확인해 주세요.' });
  }
  const teams = await readLeagueTeamRosters(tx, leagueId, [match.hostTeamId, match.approvedApplicantTeamId]);
  const home = teams.get(match.hostTeamId), away = teams.get(match.approvedApplicantTeamId);
  if (!home || !away) throw new ConflictException({ code: 'LEAGUE_TEAM_INVALID', message: '참가팀을 확인해 주세요.' });
  await cascadeCancelTeamMatchSchedulesInTx(tx, id, 'LEAGUE_RESULT_VOID');
  const fixtureId = await createLeagueFixture(tx, games, {
    leagueId, adminUserId, sportId: match.sportId, regionId: match.regionId,
    competitionConfigId: match.competitionConfigVersionId, title: match.title,
    startAt: match.startAt, endAt: match.endAt, place, home, away,
    homeSlotId: match.homeSlotId, awaySlotId: match.awaySlotId,
  });
  // 완료 판정에는 새 경기가, 공개 기록 취소에는 삭제 전 원본이 필요하다.
  await new GameResultVoidProjectionService().projectInTransaction(tx, revisionId);
  await tx.v1TeamMatch.update({ where: { id }, data: { deletedAt: new Date(), status: 'cancelled', homeSlotId: null, awaySlotId: null } });
  const game = await tx.v1Game.findUniqueOrThrow({ where: { teamMatchId: fixtureId }, select: { id: true } });
  const voided = await tx.v1Game.findUniqueOrThrow({ where: { teamMatchId: id }, select: { id: true } });
  await carryTeamRosterChoices(tx, voided.id, game.id);
  return { fixtureId, gameId: game.id };
}
