import { Prisma, V1GameSideKey } from '@prisma/client';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createTeamMatchScheduleInTx, MATCH_SCHEDULE_DEFAULT_DURATION_MS } from '../team-schedules/team-match-schedule';
import { competitionTeamTargets, enqueueRosterResync, type RosterResyncTarget } from '../games/roster/roster-resync-events';
import { revokeReplacedSideTeamAdjustments } from '../games/roster/side-team-change';
import { competitionMatchLabel } from './tournament-round-label';
import { defaultFixtureEndAt } from './competition-config/fixture-end-at';
import { assertFixtureScheduleHasNoConflict, lockTournamentFixtureSchedule } from './tournament-schedule-conflict';
import { assertStartedTeamChangeAllowed, discardUnconfirmedResultRevisions, purgeReplacedSideEvents, type StartedTeamChangeSummary } from './tournament-started-team-change';

import { PLACE_SELECT } from '../places/place-select';
import { toPlaceColumns, toPlaceView, type PlaceSnapshot, type PlaceView } from '../places/place-snapshot';
import { assertFieldPlaceInput, registerCompetitionPlace, resolveCompetitionFieldPlace } from '../places/competition-field-place';

type Tx = Prisma.TransactionClient;

export type TournamentMatchUpdateInput = {
  teamMatchId: string;
  fixtureNumber?: number;
  scheduledAt?: Date | null;
  preserveSchedule?: boolean;
  /** 대진 생성기가 미리 짜인 일정을 그대로 옮기는 경로 전용 — 운영자가 시간을 고르는 경로가 아니라 시간·구장 겹침 검사를 건너뛴다(`tournament-schedule-conflict.ts`). */
  skipScheduleConflictCheck?: boolean;
  /** undefined 는 그대로 두고, null 은 장소를 비워요. 값이 오면 스냅샷 전체를 교체해요. */
  place?: PlaceSnapshot | null;
  fieldId?: string | null;
  homeRegistrationId?: string | null;
  awayRegistrationId?: string | null;
  /**
   * Only the admin fixture edit opts in. Without it a team change on a started game stays a 409
   * (`FIXTURE_HAS_RESULT`), so reconcilers never wipe a live game's records by accident.
   */
  allowStartedTeamChange?: boolean;
  teamChangeReason?: string | null;
  /** Recorded as the author of the VOID revision that replaces a discarded unconfirmed result. */
  actorUserId?: string;
};

/**
 * Updates the operational TeamMatch and bracket-only Details together. The
 * caller must have performed the admin/auth and official-result checks; this
 * helper owns the row-level mutation and the side/schedule consequences.
 *
 * 잠그는 경기는 자기 경기 하나다(Game → Details → TeamMatch). 명단 재계산은 후속 이벤트로 남긴다
 * (`roster-resync-events.ts`) — 여기서 관련 팀의 다른 경기를 잡으면 대진 수정끼리 교착한다.
 */
export async function updateTournamentMatchInTx(
  tx: Tx,
  input: TournamentMatchUpdateInput,
): Promise<{
  id: string;
  tournamentId: string;
  groupId: string | null;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  parentTeamMatchId: string | null;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  startAt: Date | null;
  placeName: string | null;
  place: PlaceView | null;
  fieldId: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  /** Set when the team change happened on an already started game. */
  startedTeamChange: StartedTeamChangeSummary | null;
}> {
  // 시간·구장을 바꾸는 호출이면 대회의 일정 줄을 가장 먼저 잡는다(경기 잠금보다 앞 — `lockTournamentFixtureSchedule` 설명).
  if (input.skipScheduleConflictCheck !== true && (input.scheduledAt !== undefined || input.fieldId !== undefined)) {
    const owner = await tx.v1TeamMatch.findUnique({ where: { id: input.teamMatchId }, select: { tournamentId: true } });
    if (owner?.tournamentId) await lockTournamentFixtureSchedule(tx, owner.tournamentId);
  }
  // Lock Game first. Result review and advancement use the same order.
  const gameRows = await tx.$queryRaw<Array<{ id: string; state: string; sourceType: string; currentOfficialRevisionId: string | null }>>`
    SELECT id, state::text AS state, source_type::text AS "sourceType",
           current_official_revision_id AS "currentOfficialRevisionId"
    FROM v1_games
    WHERE team_match_id = ${input.teamMatchId}
    FOR UPDATE
  `;
  await tx.$queryRaw`SELECT team_match_id FROM v1_tournament_match_details WHERE team_match_id = ${input.teamMatchId} FOR UPDATE`;
  const teamMatchRows = await tx.$queryRaw<Array<{ id: string; deletedAt: Date | null }>>`
    SELECT id, deleted_at AS "deletedAt"
    FROM v1_team_matches
    WHERE id = ${input.teamMatchId}
    FOR UPDATE
  `;
  if (teamMatchRows.length !== 1 || teamMatchRows[0].deletedAt !== null) {
    throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
  }

  const detail = await tx.v1TournamentMatchDetails.findUniqueOrThrow({
    where: { teamMatchId: input.teamMatchId },
    select: {
      teamMatchId: true,
      tournamentId: true,
      groupId: true,
      round: true,
      fixtureNumber: true,
      legNumber: true,
      tournament: { select: { title: true } },
      group: { select: { name: true } },
      parentTeamMatchId: true,
      homeRegistrationId: true,
      awayRegistrationId: true,
      teamMatch: {
        select: {
          id: true,
          title: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          startAt: true,
          endAt: true,
          competitionConfigVersionId: true,
          ...PLACE_SELECT,
          fieldId: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          game: { select: { id: true, sides: { select: { id: true, sideKey: true, teamId: true } } } },
        },
      },
    },
  });
  const game = detail.teamMatch.game;
  if (gameRows.length !== 1 || game === null || gameRows[0].id !== game.id || gameRows[0].sourceType !== 'TEAM_MATCH') {
    throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_MISSING', message: '대회 경기의 정본 게임을 찾을 수 없어요.' });
  }
  const officialRevision = gameRows[0].currentOfficialRevisionId === null
    ? null
    : await tx.v1GameResultRevision.findUnique({ where: { id: gameRows[0].currentOfficialRevisionId }, select: { state: true } });

  // Compare with the latest assignment while Game/Details are locked. A
  // winner may have been projected after the caller's initial read.
  if (input.homeRegistrationId !== undefined || input.awayRegistrationId !== undefined) {
    const incoming = await tx.v1TournamentMatchAdvancementEdge.findMany({ where: { targetTeamMatchId: input.teamMatchId } });
    if (incoming.some((edge) => edge.targetSide === 'HOME'
      ? input.homeRegistrationId !== undefined && input.homeRegistrationId !== detail.homeRegistrationId
      : input.awayRegistrationId !== undefined && input.awayRegistrationId !== detail.awayRegistrationId)) {
      throw new ConflictException({ code: 'BRACKET_SOURCE_SLOT_LINKED', message: '진출 경기가 연결된 자리는 직접 팀을 변경할 수 없어요. 먼저 진출 연결을 해제해 주세요.' });
    }
  }
  const nextNumber = input.fixtureNumber === undefined ? detail.fixtureNumber : input.fixtureNumber;
  if (!Number.isInteger(nextNumber) || nextNumber < 1 || nextNumber > 2147483647) {
    throw new BadRequestException({ code: 'FIXTURE_NUMBER_INVALID', message: '대진 번호는 1부터 2147483647까지의 정수로 입력해 주세요.' });
  }
  const numberChanged = nextNumber !== detail.fixtureNumber;
  if (numberChanged && await tx.v1TournamentMatchDetails.findFirst({
    where: { tournamentId: detail.tournamentId, round: detail.round, fixtureNumber: nextNumber, legNumber: detail.legNumber, teamMatchId: { not: input.teamMatchId } },
    select: { teamMatchId: true },
  })) throw fixtureNumberConflict();
  const nextTitle = numberChanged
    ? `${detail.tournament.title} · ${competitionMatchLabel({ groupName: detail.group?.name, round: detail.round, legNumber: detail.legNumber })} ${nextNumber}`
    : detail.teamMatch.title;

  const nextHome = input.homeRegistrationId !== undefined ? input.homeRegistrationId : detail.homeRegistrationId;
  const nextAway = input.awayRegistrationId !== undefined ? input.awayRegistrationId : detail.awayRegistrationId;
  if (nextHome !== null && nextAway !== null && nextHome === nextAway) {
    throw new BadRequestException({ code: 'FIXTURE_SAME_TEAM', message: '같은 팀끼리 경기를 만들 수 없어요.' });
  }
  const registrationIds = [nextHome, nextAway].filter((id): id is string => id !== null);
  const registrations = await tx.v1TournamentRegistration.findMany({
    where: { id: { in: registrationIds }, tournamentId: detail.tournamentId, status: 'confirmed' },
    select: {
      id: true,
      teamId: true,
      team: { select: { name: true } },
    },
  });
  if (registrations.length !== registrationIds.length) throw new BadRequestException({ code: 'REGISTRATION_INVALID', message: '대진 등록이 해당 대회에 없거나 확정되지 않았어요.' });
  const registrationById = new Map(registrations.map((row) => [row.id, row]));
  const home = nextHome === null ? null : registrationById.get(nextHome)!;
  const away = nextAway === null ? null : registrationById.get(nextAway)!;
  const nextHomeTeamId = home?.teamId ?? null;
  const nextAwayTeamId = away?.teamId ?? null;
  const homeChanged = detail.teamMatch.hostTeamId !== nextHomeTeamId;
  const awayChanged = detail.teamMatch.approvedApplicantTeamId !== nextAwayTeamId;
  const teamsChanged = homeChanged || awayChanged;
  const nextStartAt = input.scheduledAt !== undefined ? input.scheduledAt : detail.teamMatch.startAt;
  const timeChanged = (detail.teamMatch.startAt?.getTime() ?? null) !== (nextStartAt?.getTime() ?? null);
  const gameStarted = gameRows[0].state !== 'SCHEDULED';
  if (teamsChanged && (gameStarted || officialRevision?.state === 'OFFICIAL') && input.allowStartedTeamChange !== true) {
    throw new ConflictException({
      code: 'FIXTURE_HAS_RESULT',
      message: '진행 중이거나 결과가 확정된 경기는 팀을 바꿀 수 없어요. 결과를 먼저 처리해 주세요.',
    });
  }
  const startedTeamChangeReason = teamsChanged && (gameStarted || officialRevision?.state === 'OFFICIAL')
    ? await assertStartedTeamChangeAllowed(tx, {
      gameState: gameRows[0].state,
      officialRevisionState: officialRevision?.state ?? null,
      reason: input.teamChangeReason,
    })
    : null;
  assertFieldPlaceInput(input.fieldId, input.place !== undefined);
  const selectedPlace = input.fieldId == null ? input.place : await resolveCompetitionFieldPlace(
    tx, detail.tournamentId, input.fieldId, toPlaceView(detail.teamMatch), detail.teamMatch.fieldId,
  );
  const nextPlaceColumns = selectedPlace !== undefined ? toPlaceColumns(selectedPlace) : null;
  const nextFieldId = input.fieldId == null && (selectedPlace !== undefined || input.fieldId === null)
    ? await registerCompetitionPlace(tx, detail.tournamentId, selectedPlace === undefined ? toPlaceView(detail.teamMatch) : selectedPlace)
    : input.fieldId;
  // 길이를 아는 경기는 그 길이를 새 시작에 그대로 옮기고, 종료 시각이 없던 경기는 새 시작 +
  // 경기 설정의 정규 시간(연장 제외 피리어드 합계)으로 채운다 — 대진 생성과 같은 기준이다.
  const nextEndAt = input.preserveSchedule ? detail.teamMatch.endAt : nextStartAt === null
    ? null
    : detail.teamMatch.startAt !== null && detail.teamMatch.endAt !== null
      ? new Date(nextStartAt.getTime() + (detail.teamMatch.endAt.getTime() - detail.teamMatch.startAt.getTime()))
      : detail.teamMatch.endAt ?? await defaultFixtureEndAt(tx, detail.teamMatch.competitionConfigVersionId, nextStartAt);
  const endChanged = (detail.teamMatch.endAt?.getTime() ?? null) !== (nextEndAt?.getTime() ?? null);
  // 시간이나 구장을 바꾸는 요청만 겹침을 본다 — 팀만 바뀌는 경로(진출·부전승·팀 교체)와 이미 겹쳐 저장된 일정을 그대로 두는 수정은 막지 않는다.
  // 팀 겹침은 시간이 바뀔 때만 본다(구장만 바꾸는데 옛 팀 겹침이 걸리면 안 된다).
  const fieldChanged = nextFieldId !== undefined && nextFieldId !== detail.teamMatch.fieldId;
  if (input.skipScheduleConflictCheck !== true && nextStartAt !== null && (timeChanged || fieldChanged)) {
    await assertFixtureScheduleHasNoConflict(tx, {
      tournamentId: detail.tournamentId,
      teamMatchId: input.teamMatchId,
      startAt: nextStartAt,
      endAt: nextEndAt,
      fieldId: nextFieldId === undefined ? detail.teamMatch.fieldId : nextFieldId,
      registrationIds: timeChanged ? registrationIds : [],
    });
  }

  try {
    await tx.v1TournamentMatchDetails.update({
      where: { teamMatchId: input.teamMatchId },
      data: { homeRegistrationId: nextHome, awayRegistrationId: nextAway, ...(numberChanged ? { fixtureNumber: nextNumber } : {}) },
    });
  } catch (error) {
    if (numberChanged && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw fixtureNumberConflict();
    throw error;
  }
  const updated = await tx.v1TeamMatch.update({
    where: { id: input.teamMatchId },
    data: {
      ...(numberChanged ? { title: nextTitle } : {}),
      hostTeamId: nextHomeTeamId,
      approvedApplicantTeamId: nextAwayTeamId,
      startAt: nextStartAt,
      endAt: nextEndAt,
      ...(nextPlaceColumns ?? {}),
      ...(nextFieldId === undefined ? {} : { fieldId: nextFieldId }),
    },
    select: {
      id: true,
      tournamentId: true,
      title: true,
      startAt: true,
      ...PLACE_SELECT,
      fieldId: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (numberChanged) await tx.v1TeamSchedule.updateMany({
    where: { teamMatchId: input.teamMatchId },
    data: { title: nextTitle, version: { increment: 1 } },
  });

  const sideChanges = [
    { key: V1GameSideKey.HOME, oldTeamId: detail.teamMatch.hostTeamId, nextTeamId: nextHomeTeamId, name: home?.team.name ?? '홈 팀 미정', changed: homeChanged },
    { key: V1GameSideKey.AWAY, oldTeamId: detail.teamMatch.approvedApplicantTeamId, nextTeamId: nextAwayTeamId, name: away?.team.name ?? '어웨이 팀 미정', changed: awayChanged },
  ];
  const resync: RosterResyncTarget[] = [];
  if (startedTeamChangeReason !== null && input.actorUserId === undefined) {
    throw new Error('actorUserId is required to change teams on a started fixture');
  }
  const discardedRevisions = startedTeamChangeReason === null || input.actorUserId === undefined
    ? []
    : await discardUnconfirmedResultRevisions(tx, { gameId: game.id, actorUserId: input.actorUserId, reason: startedTeamChangeReason });
  const startedPurge = startedTeamChangeReason === null
    ? null
    : await purgeReplacedSideEvents(tx, {
      gameId: game.id,
      sides: sideChanges.flatMap((sideChange) => {
        const side = game.sides.find((candidate) => candidate.sideKey === sideChange.key);
        return sideChange.changed && side !== undefined ? [{ id: side.id, sideKey: sideChange.key }] : [];
      }),
    });
  for (const sideChange of sideChanges) {
    const side = game.sides.find((candidate) => candidate.sideKey === sideChange.key);
    if (side === undefined) throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_SIDE_MISSING', message: '대회 경기의 게임 사이드를 찾을 수 없어요.' });
    if (sideChange.changed) {
      const newLineupId = await invalidateLineupAndTactics(tx, game.id, side.id);
      await tx.v1GameSide.update({ where: { id: side.id }, data: { teamId: sideChange.nextTeamId, displayNameSnapshot: sideChange.name } });
      await revokeReplacedSideTeamAdjustments(tx, { gameId: game.id, sideId: side.id });
      // 새 팀의 명단은 방금 만든 빈 리비전 위에 후속 이벤트가 채운다. 시각이 지난 경기도 SCHEDULED 면
      // 채워야 하므로 팀 단위가 아니라 이 경기를 대상으로 남긴다.
      if (newLineupId !== null && sideChange.nextTeamId !== null) {
        resync.push(startedPurge === null
          ? { scope: 'game', gameId: game.id }
          : { scope: 'startedGameSide', gameId: game.id, sideId: side.id });
      }
    }
    if (teamsChanged && sideChange.oldTeamId !== sideChange.nextTeamId) {
      // Schedules belong to a team/match pair, not a side. A team moving to
      // the opposite side must keep its schedule, including during a swap.
      if (sideChange.oldTeamId !== null && ![nextHomeTeamId, nextAwayTeamId].includes(sideChange.oldTeamId)) {
        await tx.v1TeamSchedule.updateMany({
          where: { teamMatchId: input.teamMatchId, teamId: sideChange.oldTeamId, state: 'SCHEDULED' },
          data: { state: 'CANCELLED', cancelReason: 'BRACKET_TEAM_CHANGED', version: { increment: 1 } },
        });
      }
    }
    if ((teamsChanged || timeChanged || endChanged) && sideChange.nextTeamId !== null && nextStartAt !== null) {
      await upsertSchedule(tx, sideChange.nextTeamId, input.teamMatchId, updated.title, nextStartAt, nextEndAt);
    } else if ((teamsChanged || timeChanged || endChanged) && nextStartAt === null && sideChange.nextTeamId !== null) {
      await tx.v1TeamSchedule.updateMany({
        where: { teamMatchId: input.teamMatchId, teamId: sideChange.nextTeamId, state: 'SCHEDULED' },
        data: { state: 'CANCELLED', cancelReason: 'BRACKET_SCHEDULE_REMOVED', version: { increment: 1 } },
      });
    }
  }
  if (teamsChanged) await tx.v1Game.update({ where: { id: game.id }, data: { version: { increment: 1 } } });
  // 팀 경기 순서(출전정지)와 경기 시각(결장 기간)이 바뀌었으니 관련 팀의 시작 전 경기를 다시 계산한다.
  if (teamsChanged || timeChanged || numberChanged) {
    resync.push(
      ...competitionTeamTargets(detail.tournamentId, [
        detail.teamMatch.hostTeamId,
        detail.teamMatch.approvedApplicantTeamId,
        nextHomeTeamId,
        nextAwayTeamId,
      ]),
    );
  }
  await enqueueRosterResync(tx, resync);

  return {
    id: updated.id,
    tournamentId: detail.tournamentId,
    groupId: detail.groupId,
    round: detail.round,
    fixtureNumber: nextNumber,
    legNumber: detail.legNumber,
    parentTeamMatchId: detail.parentTeamMatchId,
    homeRegistrationId: nextHome,
    awayRegistrationId: nextAway,
    startAt: updated.startAt,
    placeName: updated.placeName,
    place: toPlaceView(updated),
    fieldId: updated.fieldId,
    status: updated.status,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    startedTeamChange: startedPurge === null || startedTeamChangeReason === null
      ? null
      : { gameState: gameRows[0].state, reason: startedTeamChangeReason, discardedRevisions, ...startedPurge },
  };
}

function fixtureNumberConflict() {
  return new ConflictException({ code: 'FIXTURE_NUMBER_CONFLICT', message: '같은 라운드·차수에서 이미 사용 중인 대진 번호예요.' });
}

/** 새로 만든 대체 리비전의 id를 돌려준다 — 팀이 갓 배정된 것이면 후속 이벤트가 그 위에 명단을 채운다. */
export async function invalidateLineupAndTactics(tx: Tx, gameId: string, sideId: string): Promise<string | null> {
  const latest = await tx.v1GameLineup.findFirst({ where: { gameId, sideId }, orderBy: { revision: 'desc' }, select: { id: true, revision: true } });
  await tx.v1GameLineup.updateMany({ where: { gameId, sideId, invalidatedAt: null }, data: { invalidatedAt: new Date(), invalidationReason: 'SIDE_TEAM_CHANGED' } });
  let newLineupId: string | null = null;
  if (latest !== null) {
    const created = await tx.v1GameLineup.create({ data: { gameId, sideId, revision: latest.revision + 1, state: 'DRAFT', supersedesId: latest.id } });
    newLineupId = created.id;
  }
  await tx.v1TeamTacticsBoard.deleteMany({ where: { gameId, sideId } });
  return newLineupId;
}

export async function upsertSchedule(
  tx: Tx,
  teamId: string,
  teamMatchId: string,
  title: string,
  startAt: Date,
  endAt: Date | null,
): Promise<void> {
  const schedule = await tx.v1TeamSchedule.findUnique({ where: { teamId_teamMatchId: { teamId, teamMatchId } }, select: { id: true } });
  const effectiveEndAt = endAt ?? new Date(startAt.getTime() + MATCH_SCHEDULE_DEFAULT_DURATION_MS);
  if (schedule === null) {
    await createTeamMatchScheduleInTx(tx, teamId, teamMatchId, title, startAt, endAt);
    return;
  }
  await tx.v1TeamSchedule.update({ where: { id: schedule.id }, data: { title, startAt, endAt: effectiveEndAt, state: 'SCHEDULED', cancelReason: null, hiddenAt: null, version: { increment: 1 } } });
}
