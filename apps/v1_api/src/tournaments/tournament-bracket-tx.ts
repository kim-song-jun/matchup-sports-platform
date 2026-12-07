import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, V1GameSourceType, type V1CompetitionKind, type V1TournamentGroup, type V1TournamentGroupPhase } from '@prisma/client';
import { writeAdminActionLog, writeAdminActionLogsBatch, type V1TournamentManager } from '../common/admin-context.service';
import { cascadeCancelTeamMatchSchedulesBatchInTx, cascadeCancelTeamMatchSchedulesInTx } from '../team-schedules/team-schedules.service';
import { lockCompetitionFixtureRows } from './competition-config/tournament-competition-config';
import { canonicalGameCommandPayloadHash, type GamesService } from '../games/games.service';
import {
  fairPlayByRegistrationFromGroups,
  recalculateAndUpsertGroupStandings,
} from './tournament-group-standings';
import { nextFixtureCreationCommandId } from './tournament-fixture-generation';
import { createTournamentMatchInTx } from './tournament-match-creation';
import { updateTournamentMatchInTx } from './tournament-match-update';
import { assertFixtureScheduleKeepsStageOrder } from './tournament-schedule-order';
import { recalculateAndUpsertOverallStandings } from './tournament-overall-standings';
import { competitionMatchLabel } from './tournament-round-label';
import type { PlaceSnapshot } from '../places/place-snapshot';
import { tournamentVenueSnapshot, type TournamentVenueRow } from '../places/tournament-venue';
import { loadCanonicalStandingsSource } from './tournament-standings-source';

type Tx = Prisma.TransactionClient;

/**
 * 대진 변경 `…InTx` 함수 모음. 서비스 메서드는 권한 확인·락·응답 직렬화만 하고 변경 본문은 여기 있어서,
 * 템플릿·자리 서비스가 여러 변경을 한 트랜잭션에 묶을 수 있다. 대회 대진 변경은 호출자가
 * `league-fixture-generation:{tournamentId}` advisory lock 을 먼저 잡았다고 가정한다.
 */

export async function createGroupInTx(
  tx: Tx,
  admin: V1TournamentManager,
  tournamentId: string,
  input: { stageKey?: string; poolKey?: string; name: string; phase: V1TournamentGroupPhase; sortOrder: number; advanceCount: number | null; bracketTrack?: string },
): Promise<V1TournamentGroup> {
  const group = await tx.v1TournamentGroup.create({
    data: {
      tournamentId,
      ...(input.stageKey !== undefined ? { stageKey: input.stageKey, poolKey: input.poolKey } : {}),
      name: input.name,
      phase: input.phase,
      sortOrder: input.sortOrder,
      advanceCount: input.advanceCount,
      bracketTrack: input.bracketTrack ?? 'overall',
    },
  });
  await writeAdminActionLog(tx, admin, {
    action: 'tournament.bracket.group.create',
    targetType: 'tournament_group',
    targetId: group.id,
    afterJson: { tournamentId, name: group.name, phase: group.phase, bracketTrack: group.bracketTrack },
  });
  return group;
}

/** 조별·통합 순위 전체 재계산. 호출자 tx 안에서 돌고 감사 로그는 호출자가 남긴다. */
export async function recalculateStandingsInTx(tx: Tx, tournamentId: string) {
  const source = await loadCanonicalStandingsSource(tx, tournamentId);
  if (source === null) {
    throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
  }
  const { groups, config, configVersionId: competitionConfigVersionId, recalculatedAt: now } = source;
  // 모든 조의 픽스처를 넘겨 한 번에 집계한 페어플레이 벌점 Map 을 그룹별·통합 upsert 양쪽에 넘긴다.
  const fairPlayByRegistration = fairPlayByRegistrationFromGroups(groups);
  for (const group of groups) {
    await recalculateAndUpsertGroupStandings(
      tx,
      { tournamentId, configVersionId: competitionConfigVersionId, config, group, fairPlayByRegistration },
      now,
    );
  }

  // 조별 upsert 를 부르는 경로는 같은 tx 에서 통합 upsert 도 불러야 조별 화면과 통합 화면이 어긋나지 않는다.
  await recalculateAndUpsertOverallStandings(
    tx,
    { tournamentId, configVersionId: competitionConfigVersionId, config, groups, fairPlayByRegistration },
    now,
  );
  return {
    groupCount: groups.length,
    recalculatedAt: now,
    competitionConfigVersionId,
    audit: { groupCount: groups.length, recalculatedAt: now.toISOString(), competitionConfigVersionId },
  };
}

export const TEAM_IN_OTHER_GROUP_MESSAGE = '다른 조에 있는 팀은 이 조에 넣을 수 없어요. 그 조에서 먼저 빼 주세요.';
export type GroupEnrollment = { groupId: string; registrationId: string };

/** 조별 단계(`phase = group`)는 한 팀이 한 조에만 있다 — 이 조에 없는 신청이 같은 대회의 다른 조별 조에 있으면 거절한다. */
export async function assertNotInOtherGroupInTx(
  tx: Tx,
  input: { tournamentId: string; groupId: string; registrationIds: readonly string[] },
): Promise<void> {
  if (input.registrationIds.length === 0) return;
  const ownGroup = await tx.v1TournamentGroup.findUnique({ where: { id: input.groupId }, select: { stageKey: true } });
  const elsewhere = await tx.v1TournamentGroupTeam.findFirst({
    where: {
      registrationId: { in: [...input.registrationIds] },
      groupId: { not: input.groupId },
      group: { tournamentId: input.tournamentId, phase: 'group', ...(ownGroup?.stageKey ? { stageKey: ownGroup.stageKey } : {}) },
    },
    select: { registrationId: true },
  });
  if (elsewhere !== null) {
    // Bulk paths (batch slot changes, random fill) can't tell which team collided without the ids.
    throw new ConflictException({
      code: 'TEAM_IN_OTHER_GROUP',
      message: TEAM_IN_OTHER_GROUP_MESSAGE,
      details: { registrationId: elsewhere.registrationId, groupId: input.groupId },
    });
  }
}

type FinalStage = 'final' | 'third_place';
const FINAL_STAGE_ROUND_NAMES: Readonly<Record<FinalStage, readonly string[]>> = {
  final: ['final', '결승'],
  third_place: ['third_place', '3·4위전'],
};
const OPPOSITE_FINAL_STAGE: Readonly<Record<FinalStage, { opposite: FinalStage; code: string; message: string }>> = {
  third_place: {
    opposite: 'final',
    code: 'FINALIST_IN_THIRD_PLACE',
    message: '결승에 올라간 팀은 3·4위전에 넣을 수 없어요. 3·4위전에는 4강에서 진 팀을 넣어 주세요.',
  },
  final: {
    opposite: 'third_place',
    code: 'THIRD_PLACE_TEAM_IN_FINAL',
    message: '3·4위전에 들어간 팀은 결승에 넣을 수 없어요. 그 경기에서 먼저 빼 주세요.',
  },
};

/** 조가 있으면 조 단계, 조 없는 경기는 공개 화면(시상대·결과)이 보는 라운드 이름으로 결승·3·4위전을 가른다. */
function finalStageOf(groupPhase: string | null, round: string | null | undefined): FinalStage | null {
  if (groupPhase !== null) return groupPhase === 'final' || groupPhase === 'third_place' ? groupPhase : null;
  const name = round?.trim();
  if (name === undefined || name === '') return null;
  return (Object.keys(FINAL_STAGE_ROUND_NAMES) as FinalStage[]).find((stage) => FINAL_STAGE_ROUND_NAMES[stage].includes(name)) ?? null;
}

/**
 * 한 팀이 결승과 3·4위전에 함께 있으면 최종 순위·시상대에 같은 팀이 두 번 나온다. 결승·3·4위전의 경기나 편성에 팀을 넣을 때
 * 반대쪽 경기·편성에 이미 있는 팀을 거절한다. 이 경기가 이미 갖고 있는 팀은 그대로 둔다(기존 데이터를 막지 않는다).
 * `groupPhase` 가 null 이면(조 없는 경기) `round`, 그것도 없으면 `fixtureId` 경기의 라운드로 단계를 정한다.
 */
export async function assertNotInOppositeFinalStageInTx(
  tx: Tx,
  input: { tournamentId: string; fixtureId: string | null; groupPhase: string | null; round?: string | null; registrationIds: ReadonlyArray<string | null | undefined> },
): Promise<void> {
  const ids = input.registrationIds.filter((id): id is string => typeof id === 'string');
  if (ids.length === 0) return;
  const own = input.fixtureId === null
    ? null
    : await tx.v1TournamentMatchDetails.findUnique({ where: { teamMatchId: input.fixtureId }, select: { round: true, homeRegistrationId: true, awayRegistrationId: true, group: { select: { poolKey: true } } } });
  const stage = finalStageOf(input.groupPhase, input.round ?? own?.round);
  if (stage === null) return;
  const rule = OPPOSITE_FINAL_STAGE[stage];
  const incoming = ids.filter((id) => id !== own?.homeRegistrationId && id !== own?.awayRegistrationId);
  if (incoming.length === 0) return;
  const clash = await tx.v1TournamentMatchDetails.findFirst({
    where: {
      tournamentId: input.tournamentId,
      ...(own?.group?.poolKey ? { group: { poolKey: own.group.poolKey } } : {}),
      teamMatch: { deletedAt: null },
      AND: [
        { OR: [{ group: { phase: rule.opposite } }, { groupId: null, round: { in: [...FINAL_STAGE_ROUND_NAMES[rule.opposite]] } }] },
        { OR: [{ homeRegistrationId: { in: incoming } }, { awayRegistrationId: { in: incoming } }] },
      ],
    },
    select: { homeRegistrationId: true, awayRegistrationId: true },
  });
  const enrolled = clash
    ? null
    : await tx.v1TournamentGroupTeam.findFirst({
      where: { registrationId: { in: incoming }, group: { tournamentId: input.tournamentId, phase: rule.opposite, ...(own?.group?.poolKey ? { poolKey: own.group.poolKey } : {}) } },
      select: { groupId: true, registrationId: true },
    });
  if (!clash && !enrolled) return;
  const registrationId = enrolled?.registrationId
    ?? incoming.find((id) => id === clash?.homeRegistrationId || id === clash?.awayRegistrationId);
  throw new ConflictException({ code: rule.code, message: rule.message, details: { registrationId } });
}

/**
 * 조별 순위는 조 편성(V1TournamentGroupTeam) 기준으로 계산·표시된다. 조별리그(`group`) 조 안의
 * 경기에 들어가는 팀이 편성에 없으면 순위표에서 빠지므로, 경기를 넣는 같은 트랜잭션에서 편성한다.
 * 결선 단계 조는 편성이 대진 자리(부전승·정원)를 뜻해서 건드리지 않는다.
 */
export async function ensureGroupPhaseTeamsInTx(
  tx: Tx,
  admin: V1TournamentManager,
  tournamentId: string,
  groupId: string,
  groupPhase: string,
  registrationIds: ReadonlyArray<string | null | undefined>,
  options: { deferOtherGroupCheck?: boolean; deferStandings?: boolean; deferredStandingsGroupIds?: Set<string> } = {},
): Promise<GroupEnrollment[]> {
  if (groupPhase !== 'group') return [];
  const ids = [...new Set(registrationIds.filter((id): id is string => typeof id === 'string'))];
  if (ids.length === 0) return [];
  const assigned = await tx.v1TournamentGroupTeam.findMany({
    where: { groupId },
    select: { registrationId: true, sortOrder: true },
  });
  const assignedIds = new Set(assigned.map((team) => team.registrationId));
  const fresh = ids.filter((id) => !assignedIds.has(id));
  // 자리 경로는 맞바꾸는 동안 한 팀이 잠시 두 조에 걸친다 — 호출자가 이전 편성을 푼 뒤(트랜잭션 끝)에 새 편성만 검사한다.
  if (options.deferOtherGroupCheck !== true) await assertNotInOtherGroupInTx(tx, { tournamentId, groupId, registrationIds: fresh });
  let nextSortOrder = assigned.length === 0 ? 0 : Math.max(...assigned.map((team) => team.sortOrder)) + 1;
  // 순위 행이 하나라도 있는 조는 행만 보여 줘서, 새 편성 팀은 재계산 전까지 표에서 빠진다.
  const groupHasStandings = (await tx.v1TournamentStanding.count({ where: { groupId } })) > 0;
  const createdTeamIds: string[] = [];
  for (const registrationId of fresh) {
    const created = await tx.v1TournamentGroupTeam.create({
      data: { groupId, registrationId, isBye: false, sortOrder: nextSortOrder++ },
    });
    await writeAdminActionLog(tx, admin, {
      action: 'tournament.bracket.group_team.create',
      targetType: 'tournament_group_team',
      targetId: created.id,
      afterJson: { groupId, registrationId, isBye: false, auto: 'fixture', standingsRecalculated: groupHasStandings },
    });
    createdTeamIds.push(created.id);
  }
  if (createdTeamIds.length > 0 && groupHasStandings) {
    if (options.deferStandings === true) {
      options.deferredStandingsGroupIds?.add(groupId);
    } else {
      const recalculated = await recalculateStandingsInTx(tx, tournamentId);
      await writeAdminActionLog(tx, admin, {
        action: 'tournament.bracket.standings.recalculate_auto',
        targetType: 'tournament',
        targetId: tournamentId,
        afterJson: { trigger: 'fixture_group_team_enroll', groupId, ...recalculated.audit },
      });
    }
  }
  return fresh.map((registrationId) => ({ groupId, registrationId }));
}

/** `createEmptyTournamentFixtureInTx` 와 같은 자리에 쓰는 외부 의존. 사이드 배정은 이 중 아무것도 쓰지 않는다. */
export type BracketTxDeps = { games: GamesService };

export type TournamentFixtureUpdateInput = {
  fixtureId: string;
  tournamentId: string;
  groupId: string | null;
  fixtureNumber?: number;
  scheduledAt?: Date | null;
  place?: PlaceSnapshot | null;
  fieldId?: string | null;
  homeRegistrationId?: string | null;
  awayRegistrationId?: string | null;
  /** The admin fixture edit sets these; other callers keep the "started games keep their teams" rule. */
  allowStartedTeamChange?: boolean;
  teamChangeReason?: string | null;
  /** 주어지면 다른 조 검사를 미루고 새 편성을 여기에 쌓는다 — 자리 경로 전용(호출자가 끝 상태를 검사한다). */
  enrollmentSink?: GroupEnrollment[];
  deferStandings?: boolean;
  deferredStandingsGroupIds?: Set<string>;
};

/**
 * 일정·장소·번호·두 사이드를 한 번에 바꾼다(`PATCH /admin/fixtures/:id` 의 tx 본문). 팀을 바꾸는 요청이면
 * 부전승 팀을 거절하고 조별리그 조에 편성한 뒤, 사이드·팀 일정·명단 재계산 이벤트는 `updateTournamentMatchInTx` 가 맡는다.
 * undefined 인 필드는 건드리지 않고 null 은 "미정으로 비움" 이다.
 */
export async function updateTournamentFixtureInTx(tx: Tx, admin: V1TournamentManager, input: TournamentFixtureUpdateInput) {
  const changesTeams = input.homeRegistrationId !== undefined || input.awayRegistrationId !== undefined;
  if (changesTeams) {
    if (input.groupId) {
      const byeTeam = await tx.v1TournamentGroupTeam.findFirst({ where: {
        groupId: input.groupId, isBye: true,
        registrationId: { in: [input.homeRegistrationId, input.awayRegistrationId].filter((id): id is string => typeof id === 'string') },
      } });
      if (byeTeam) throw new ConflictException({ code: 'BYE_TEAM_HAS_MATCH', message: '부전승팀은 해당 라운드의 경기에 넣을 수 없어요. 다음 라운드에 직접 배정해 주세요.' });
    }
    const group = input.groupId ? await tx.v1TournamentGroup.findFirst({ where: { id: input.groupId }, select: { phase: true } }) : null;
    await assertNotInOppositeFinalStageInTx(tx, {
      tournamentId: input.tournamentId, fixtureId: input.fixtureId, groupPhase: group?.phase ?? null,
      registrationIds: [input.homeRegistrationId, input.awayRegistrationId],
    });
    if (group && input.groupId) {
      const enrolled = await ensureGroupPhaseTeamsInTx(tx, admin, input.tournamentId, input.groupId, group.phase,
        [input.homeRegistrationId, input.awayRegistrationId], {
          deferOtherGroupCheck: input.enrollmentSink !== undefined,
          deferStandings: input.deferStandings,
          deferredStandingsGroupIds: input.deferredStandingsGroupIds,
        });
      input.enrollmentSink?.push(...enrolled);
    }
  }
  if (input.scheduledAt) {
    await assertFixtureScheduleKeepsStageOrder(tx, { tournamentId: input.tournamentId, teamMatchId: input.fixtureId, startAt: input.scheduledAt });
  }
  const previousNumber = input.fixtureNumber === undefined ? undefined : (await tx.v1TournamentMatchDetails.findUniqueOrThrow({
    where: { teamMatchId: input.fixtureId }, select: { fixtureNumber: true },
  })).fixtureNumber;
  const row = await updateTournamentMatchInTx(tx, {
    teamMatchId: input.fixtureId,
    fixtureNumber: input.fixtureNumber,
    scheduledAt: input.scheduledAt,
    place: input.place,
    fieldId: input.fieldId,
    homeRegistrationId: input.homeRegistrationId,
    awayRegistrationId: input.awayRegistrationId,
    allowStartedTeamChange: input.allowStartedTeamChange,
    teamChangeReason: input.teamChangeReason,
    actorUserId: admin.userId,
  });
  if (row.startedTeamChange !== null) {
    await writeAdminActionLog(tx, admin, {
      action: 'tournament.bracket.fixture.started_team_change',
      targetType: 'team_match',
      targetId: input.fixtureId,
      reason: row.startedTeamChange.reason,
      beforeJson: { gameState: row.startedTeamChange.gameState, score: row.startedTeamChange.scoreBefore },
      afterJson: {
        homeRegistrationId: row.homeRegistrationId,
        awayRegistrationId: row.awayRegistrationId,
        sides: row.startedTeamChange.sides,
        removedEventCount: row.startedTeamChange.removedEventCount,
        discardedRevisions: row.startedTeamChange.discardedRevisions,
        score: row.startedTeamChange.scoreAfter,
      },
    });
  }
  await writeAdminActionLog(tx, admin, {
    action: 'tournament.bracket.fixture.update',
    targetType: 'team_match',
    targetId: input.fixtureId,
    ...(previousNumber === undefined ? {} : { beforeJson: { fixtureNumber: previousNumber } }),
    afterJson: {
      fixtureNumber: row.fixtureNumber,
      scheduledAt: row.startAt?.toISOString() ?? null,
      venue: row.placeName,
      homeRegistrationId: row.homeRegistrationId,
      awayRegistrationId: row.awayRegistrationId,
    },
  });
  return row;
}

/**
 * 한 경기의 한쪽 사이드에 팀을 넣거나(null 이면 비운다) 반대쪽은 그대로 둔다. 자리 서비스(PR-1b)가 자리에 연결된
 * 경기마다 부른다. 호출자가 대회 advisory lock 을 잡고 있어야 한다. `deps` 는 계약 시그니처를 맞추는 자리로,
 * 사이드 배정 자체는 `GamesService` 를 쓰지 않는다.
 */
export async function assignTournamentFixtureSideInTx(
  tx: Tx,
  _deps: BracketTxDeps,
  admin: V1TournamentManager,
  input: {
    fixtureId: string;
    side: 'HOME' | 'AWAY';
    registrationId: string | null;
    enrollmentSink: GroupEnrollment[];
    deferStandings?: boolean;
    deferredStandingsGroupIds?: Set<string>;
  },
): Promise<void> {
  const details = await tx.v1TournamentMatchDetails.findUnique({
    where: { teamMatchId: input.fixtureId },
    select: { tournamentId: true, groupId: true },
  });
  if (details === null) throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
  await updateTournamentFixtureInTx(tx, admin, {
    fixtureId: input.fixtureId,
    tournamentId: details.tournamentId,
    groupId: details.groupId,
    ...(input.side === 'HOME' ? { homeRegistrationId: input.registrationId } : { awayRegistrationId: input.registrationId }),
    enrollmentSink: input.enrollmentSink,
    deferStandings: input.deferStandings,
    deferredStandingsGroupIds: input.deferredStandingsGroupIds,
  });
}

/**
 * 자리(slot)에 연결된 사이드의 팀은 자리 서비스만 바꾼다. 경기 수정 API 가 직접 바꾸면 자리와 경기가 어긋난다.
 * 현재 값과 같은 값이거나 보내지 않은 쪽은 허용한다(일정·장소만 고치는 요청이 막히면 안 된다).
 */
export function assertSidesNotSlotLinked(
  current: { homeSlotId: string | null; awaySlotId: string | null; homeRegistrationId: string | null; awayRegistrationId: string | null },
  change: { homeRegistrationId?: string | null; awayRegistrationId?: string | null },
): void {
  const homeChanged = change.homeRegistrationId !== undefined && change.homeRegistrationId !== current.homeRegistrationId;
  const awayChanged = change.awayRegistrationId !== undefined && change.awayRegistrationId !== current.awayRegistrationId;
  if ((current.homeSlotId !== null && homeChanged) || (current.awaySlotId !== null && awayChanged)) {
    throw new ConflictException({
      code: 'SLOT_LINKED',
      message: '대진 자리에 연결된 팀은 경기에서 직접 바꿀 수 없어요. 자리에서 팀을 바꿔 주세요.',
    });
  }
}

/**
 * 시작 전 경기를 숨긴다(Game·감사 이력은 지우지 않는다). 자리 연결(`homeSlotId`·`awaySlotId`)도 같은 update 로 푼다.
 * 경기 한 건의 Game→TeamMatch 행만 잠그며 대회 행·advisory lock 은 호출자가 잡는다.
 */
export async function softDeleteTournamentFixtureInTx(tx: Tx, admin: V1TournamentManager, fixtureId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${fixtureId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ${fixtureId} FOR UPDATE`;
  const canonical = await tx.v1TournamentMatchDetails.findUnique({ where: { teamMatchId: fixtureId },
    include: { tournament: true, teamMatch: { include: { game: true } } } });
  if (!canonical || canonical.teamMatch.deletedAt !== null) throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
  const game = canonical.teamMatch.game;
  if (!game || game.sourceType !== V1GameSourceType.TEAM_MATCH) throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_MISSING', message: '대회 경기의 정본 TeamMatch 게임을 찾을 수 없어요.' });
  if (game.currentOfficialRevisionId !== null) throw new ConflictException({ code: 'FIXTURE_HAS_RESULT', message: '결과가 기록된 경기는 삭제할 수 없어요.' });
  if (!['draft', 'open', 'closed', 'in_progress'].includes(canonical.tournament.status) || game.state !== 'SCHEDULED' || canonical.teamMatch.status !== 'matched') {
    throw new ConflictException({ code: 'FIXTURE_ALREADY_STARTED', message: '종료·취소되지 않은 대회의 아직 시작하지 않은 경기만 삭제할 수 있어요.' });
  }
  await tx.$queryRaw`SELECT g.id FROM v1_games g JOIN v1_tournament_match_advancement_edges e ON g.team_match_id = e.target_team_match_id WHERE e.source_team_match_id = ${fixtureId} ORDER BY g.id FOR UPDATE OF g`;
  const linked = await tx.v1TournamentMatchAdvancementEdge.findMany({ where: { sourceTeamMatchId: fixtureId }, include: { target: { include: { teamMatch: { include: { game: true } } } } } });
  if (linked.some((edge) => edge.target.homeRegistrationId !== null || edge.target.awayRegistrationId !== null || edge.target.teamMatch.game?.state !== 'SCHEDULED' || edge.target.teamMatch.game.currentOfficialRevisionId !== null)) {
    throw new ConflictException({ code: 'FIXTURE_DOWNSTREAM_ASSIGNED', message: '연결된 다음 경기의 팀 배정을 먼저 해제해 주세요. 시작된 다음 경기가 있으면 삭제할 수 없어요.' });
  }
  const children = await tx.v1TournamentMatchDetails.findMany({ where: { parentTeamMatchId: fixtureId, teamMatch: { deletedAt: null } }, select: { teamMatchId: true } });
  if (children.length) throw new ConflictException({ code: 'FIXTURE_HAS_CHILDREN', message: '연결된 하위 경기를 먼저 삭제해 주세요.' });
  await cascadeCancelTeamMatchSchedulesInTx(tx, fixtureId, 'admin_bracket_deleted_before_start');
  await tx.v1Game.update({ where: { id: game.id }, data: { state: 'CANCELLED', version: { increment: 1 } } });
  await tx.v1GameVisibilityPolicy.update({ where: { gameId: game.id }, data: { mode: 'STATUS_ONLY', lineupAt: null, version: { increment: 1 } } });
  await tx.v1TeamMatch.update({ where: { id: fixtureId }, data: { status: 'archived', deletedAt: new Date(), homeSlotId: null, awaySlotId: null } });
  await tx.v1TournamentMatchAdvancementEdge.deleteMany({ where: { OR: [{ sourceTeamMatchId: fixtureId }, { targetTeamMatchId: fixtureId }] } });
  // Free the original round/number unique key; the original identity is retained in the audit below.
  await tx.v1TournamentMatchDetails.update({ where: { teamMatchId: fixtureId }, data: { groupId: null, parentTeamMatchId: null, round: canonical.round + ':deleted:' + fixtureId } });
  await tx.v1StatusChangeLog.create({ data: { targetType: 'team_match', targetId: fixtureId, fromStatus: canonical.teamMatch.status, toStatus: 'archived', actorType: admin.id === null ? 'user' : 'admin', actorUserId: admin.userId, reason: 'admin_bracket_deleted_before_start' } });
  await writeAdminActionLog(tx, admin, { action: 'tournament.bracket.fixture.delete', targetType: 'team_match', targetId: fixtureId,
    beforeJson: { tournamentId: canonical.tournamentId, groupId: canonical.groupId, round: canonical.round, fixtureNumber: canonical.fixtureNumber, legNumber: canonical.legNumber },
    afterJson: { deleted: true, gameId: game.id, state: 'CANCELLED' } });
}

/**
 * 시작 전 경기들을 배치로 소프트 삭제한다(Game·감사 이력 보존, 자리 연결 해제, round 키 해제).
 * 호출자가 이미 `orderFixturesForTeardown` 으로 하류 → 상류 순서와 비순환을 검증한 뒤 넘긴다.
 */
export async function softDeleteTournamentFixturesBatchInTx(
  tx: Tx,
  admin: V1TournamentManager,
  tournamentId: string,
  tournamentKind: V1CompetitionKind | null,
  orderedFixtureIds: readonly string[],
): Promise<void> {
  if (orderedFixtureIds.length === 0) return;
  await lockCompetitionFixtureRows(tx, tournamentKind, tournamentId);
  const canonicals = await tx.v1TournamentMatchDetails.findMany({
    where: { teamMatchId: { in: [...orderedFixtureIds] } },
    include: { tournament: true, teamMatch: { include: { game: true } } },
  });
  const byId = new Map(canonicals.map((row) => [row.teamMatchId, row]));
  for (const fixtureId of orderedFixtureIds) {
    const canonical = byId.get(fixtureId);
    if (!canonical || canonical.teamMatch.deletedAt !== null) {
      throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    }
    const game = canonical.teamMatch.game;
    if (!game || game.sourceType !== V1GameSourceType.TEAM_MATCH) {
      throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_MISSING', message: '대회 경기의 정본 TeamMatch 게임을 찾을 수 없어요.' });
    }
    if (game.currentOfficialRevisionId !== null) {
      throw new ConflictException({ code: 'FIXTURE_HAS_RESULT', message: '결과가 기록된 경기는 삭제할 수 없어요.' });
    }
    if (
      !['draft', 'open', 'closed', 'in_progress'].includes(canonical.tournament.status) ||
      game.state !== 'SCHEDULED' ||
      canonical.teamMatch.status !== 'matched'
    ) {
      throw new ConflictException({
        code: 'FIXTURE_ALREADY_STARTED',
        message: '종료·취소되지 않은 대회의 아직 시작하지 않은 경기만 삭제할 수 있어요.',
      });
    }
  }
  const externalLinked = await tx.v1TournamentMatchAdvancementEdge.findMany({
    where: { sourceTeamMatchId: { in: [...orderedFixtureIds] }, targetTeamMatchId: { notIn: [...orderedFixtureIds] } },
    include: { target: { include: { teamMatch: { include: { game: true } } } } },
  });
  if (
    externalLinked.some(
      (edge) =>
        edge.target.homeRegistrationId !== null ||
        edge.target.awayRegistrationId !== null ||
        edge.target.teamMatch.game?.state !== 'SCHEDULED' ||
        edge.target.teamMatch.game.currentOfficialRevisionId !== null,
    )
  ) {
    throw new ConflictException({
      code: 'FIXTURE_DOWNSTREAM_ASSIGNED',
      message: '연결된 다음 경기의 팀 배정을 먼저 해제해 주세요. 시작된 다음 경기가 있으면 삭제할 수 없어요.',
    });
  }
  const externalChildren = await tx.v1TournamentMatchDetails.findMany({
    where: {
      parentTeamMatchId: { in: [...orderedFixtureIds] },
      teamMatchId: { notIn: [...orderedFixtureIds] },
      teamMatch: { deletedAt: null },
    },
    select: { teamMatchId: true },
  });
  if (externalChildren.length > 0) {
    throw new ConflictException({ code: 'FIXTURE_HAS_CHILDREN', message: '연결된 하위 경기를 먼저 삭제해 주세요.' });
  }

  const gameIds = orderedFixtureIds.map((fixtureId) => byId.get(fixtureId)!.teamMatch.game!.id);
  const deletedAt = new Date();
  const teardownToken = randomUUID();
  await cascadeCancelTeamMatchSchedulesBatchInTx(tx, orderedFixtureIds, 'admin_bracket_deleted_before_start');
  await tx.v1Game.updateMany({ where: { id: { in: gameIds } }, data: { state: 'CANCELLED', version: { increment: 1 } } });
  await tx.v1GameVisibilityPolicy.updateMany({
    where: { gameId: { in: gameIds } },
    data: { mode: 'STATUS_ONLY', lineupAt: null, version: { increment: 1 } },
  });
  await tx.v1TeamMatch.updateMany({
    where: { id: { in: [...orderedFixtureIds] } },
    data: { status: 'archived', deletedAt, homeSlotId: null, awaySlotId: null },
  });
  await tx.v1TournamentMatchAdvancementEdge.deleteMany({
    where: { OR: [{ sourceTeamMatchId: { in: [...orderedFixtureIds] } }, { targetTeamMatchId: { in: [...orderedFixtureIds] } }] },
  });
  // 라운드별로 묶어 round/number/leg 유니크 키를 해제한다(teardown 내 원래 조합은 서로 다르므로 같은 접미사를 써도 유일하다).
  const idsByRound = new Map<string, string[]>();
  for (const fixtureId of orderedFixtureIds) {
    const round = byId.get(fixtureId)!.round;
    const bucket = idsByRound.get(round);
    if (bucket) bucket.push(fixtureId);
    else idsByRound.set(round, [fixtureId]);
  }
  for (const [round, ids] of idsByRound) {
    await tx.v1TournamentMatchDetails.updateMany({
      where: { teamMatchId: { in: ids } },
      data: { groupId: null, parentTeamMatchId: null, round: `${round}:deleted:${teardownToken}` },
    });
  }
  await tx.v1StatusChangeLog.createMany({
    data: orderedFixtureIds.map((fixtureId) => ({
      targetType: 'team_match',
      targetId: fixtureId,
      fromStatus: byId.get(fixtureId)!.teamMatch.status,
      toStatus: 'archived',
      actorType: admin.id === null ? 'user' : 'admin',
      actorUserId: admin.userId,
      reason: 'admin_bracket_deleted_before_start',
    })),
  });
  await writeAdminActionLogsBatch(
    tx,
    admin,
    orderedFixtureIds.map((fixtureId) => {
      const canonical = byId.get(fixtureId)!;
      return {
        action: 'tournament.bracket.fixture.delete',
        targetType: 'team_match',
        targetId: fixtureId,
        beforeJson: {
          tournamentId: canonical.tournamentId,
          groupId: canonical.groupId,
          round: canonical.round,
          fixtureNumber: canonical.fixtureNumber,
          legNumber: canonical.legNumber,
        },
        afterJson: { deleted: true, gameId: canonical.teamMatch.game!.id, state: 'CANCELLED' },
      };
    }),
  );
}

/**
 * 조 삭제. 실제 팀 배정·경기·참조된 자리는 보호하고, 비어 있는 미사용 템플릿 자리와 고아 편성만 정리한다.
 * 호출자가 대회 advisory lock 을 잡는다.
 */
export async function deleteTournamentGroupInTx(tx: Tx, admin: V1TournamentManager, groupId: string): Promise<void> {
  const group = await tx.v1TournamentGroup.findUnique({
    where: { id: groupId },
    include: { _count: { select: { groupTeams: true, byeSlots: true, tournamentMatchDetails: true, slots: true, rankSlots: true } } },
  });
  if (!group) throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '조를 찾을 수 없어요.' });
  const hasSlots = group._count.slots > 0 || group._count.rankSlots > 0;
  const slots = hasSlots ? await tx.v1TournamentSlot.findMany({
    where: { tournamentId: group.tournamentId, OR: [{ groupId }, { sourceGroupId: groupId }] },
    select: { id: true, groupId: true, kind: true, registrationId: true },
  }) : [];
  const emptySlots = slots.length > 0 && slots.every((slot) => slot.registrationId === null);
  // 취소/보관 경기라도 참조가 남아 있으면 기록을 임의로 바꾸지 않는다.
  const unusedSlots = emptySlots && group._count.tournamentMatchDetails === 0 && group._count.byeSlots === 0
    && await tx.v1TeamMatch.findFirst({ where: { OR: [
      { homeSlotId: { in: slots.map((slot) => slot.id) } }, { awaySlotId: { in: slots.map((slot) => slot.id) } },
    ] }, select: { id: true } }) === null;
  const orphanEnrollment = unusedSlots && group.phase === 'group'
    && slots.some((slot) => slot.groupId === groupId && slot.kind === 'ENTRY');
  if ((group._count.groupTeams > 0 && !orphanEnrollment) || group._count.byeSlots > 0
    || slots.some((slot) => slot.groupId === groupId && slot.kind === 'ENTRY' && slot.registrationId !== null)) {
    throw new ConflictException({ code: 'GROUP_HAS_TEAMS', message: '조에 배정된 팀이 있어요. 팀 배정을 먼저 해제해 주세요.' });
  }
  if (group._count.tournamentMatchDetails > 0) {
    throw new ConflictException({ code: 'GROUP_HAS_FIXTURES', message: '조에 연결된 경기가 있어요. 경기를 먼저 삭제해 주세요.' });
  }
  if (hasSlots && !unusedSlots) {
    throw new ConflictException({ code: 'GROUP_HAS_SLOTS', message: '조에 대진 자리가 남아 있어요. 대진 템플릿을 교체하거나 자리를 먼저 지워 주세요.' });
  }
  if (unusedSlots) {
    if (orphanEnrollment && group._count.groupTeams > 0) {
      await tx.v1TournamentGroupTeam.deleteMany({ where: { groupId, isBye: false } });
      await tx.v1TournamentStanding.deleteMany({ where: { groupId } });
    }
    await tx.v1TournamentSlot.deleteMany({ where: { id: { in: slots.map((slot) => slot.id) } } });
  }
  await tx.v1TournamentGroup.delete({ where: { id: groupId } });
  if (orphanEnrollment && group._count.groupTeams > 0) await recalculateStandingsInTx(tx, group.tournamentId);
  await writeAdminActionLog(tx, admin, {
    action: 'tournament.bracket.group.delete',
    targetType: 'tournament_group',
    targetId: groupId,
    beforeJson: { name: group.name, phase: group.phase },
    ...(unusedSlots ? { afterJson: { removedUnusedSlotIds: slots.map((slot) => slot.id), removedOrphanGroupTeamCount: orphanEnrollment ? group._count.groupTeams : 0 } } : {}),
  });
}

/**
 * 이미 자리·경기·팀 편성·순위·부전승이 정리된 조들을 한 번에 삭제하고 그룹 삭제 감사 로그를 일괄 기록한다.
 */
export async function deleteTournamentGroupsBatchInTx(
  tx: Tx,
  admin: V1TournamentManager,
  groupIds: readonly string[],
): Promise<void> {
  if (groupIds.length === 0) return;
  const groups = await tx.v1TournamentGroup.findMany({
    where: { id: { in: [...groupIds] } },
    include: { _count: { select: { groupTeams: true, byeSlots: true, tournamentMatchDetails: true, slots: true, rankSlots: true } } },
    orderBy: { id: 'asc' },
  });
  if (groups.length !== groupIds.length) {
    throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '조를 찾을 수 없어요.' });
  }
  for (const group of groups) {
    if (group._count.groupTeams > 0 || group._count.byeSlots > 0) {
      throw new ConflictException({ code: 'GROUP_HAS_TEAMS', message: '조에 배정된 팀이 있어요. 팀 배정을 먼저 해제해 주세요.' });
    }
    if (group._count.tournamentMatchDetails > 0) {
      throw new ConflictException({ code: 'GROUP_HAS_FIXTURES', message: '조에 연결된 경기가 있어요. 경기를 먼저 삭제해 주세요.' });
    }
    if (group._count.slots > 0 || group._count.rankSlots > 0) {
      throw new ConflictException({ code: 'GROUP_HAS_SLOTS', message: '조에 대진 자리가 남아 있어요. 대진 템플릿을 교체하거나 자리를 먼저 지워 주세요.' });
    }
  }
  await tx.v1TournamentGroup.deleteMany({
    where: { id: { in: groups.map((group) => group.id) } },
  });
  await writeAdminActionLogsBatch(
    tx,
    admin,
    groups.map((group) => ({
      action: 'tournament.bracket.group.delete',
      targetType: 'tournament_group',
      targetId: group.id,
      beforeJson: { name: group.name, phase: group.phase },
    })),
  );
}

/**
 * 팀 없는 경기 하나를 만든다(템플릿용). 멱등 키는 `createFixture` 와 같은 규칙이라, 같은 좌표(라운드·번호·차수)를
 * 소프트 삭제했다 다시 만들어도 옛 경기의 기록과 충돌하지 않는다. 자리 id 는 멱등 payload 에 넣지 않는다 —
 * 자리는 템플릿을 적용할 때마다 새로 만들어지므로 키의 정체성이 아니다.
 */
export async function createEmptyTournamentFixtureInTx(
  tx: Tx,
  deps: BracketTxDeps,
  admin: V1TournamentManager,
  input: {
    tournament: { id: string; sportId: string; regionId: string | null; competitionConfigVersionId: string; title: string } & TournamentVenueRow;
    groupId: string;
    round: string;
    fixtureNumber: number;
    legNumber: number;
    homeSlotId: string | null;
    awaySlotId: string | null;
    /** Optional hoisted metadata for batch template materialization. */
    groupName?: string;
    resolvedCompetitionConfigVersionId?: string;
  },
): Promise<{ id: string }> {
  const { tournament } = input;
  let groupName = input.groupName;
  if (groupName === undefined) {
    const group = await tx.v1TournamentGroup.findFirst({ where: { id: input.groupId, tournamentId: tournament.id }, select: { name: true } });
    if (!group) throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '해당 대회의 조를 찾을 수 없어요.' });
    groupName = group.name;
  }
  const taken = await tx.v1TournamentMatchDetails.findFirst({
    where: { tournamentId: tournament.id, round: input.round, fixtureNumber: input.fixtureNumber, legNumber: input.legNumber },
    select: { teamMatchId: true },
  });
  if (taken) throw new ConflictException({ code: 'FIXTURE_NUMBER_CONFLICT', message: '같은 라운드·차수에서 이미 사용 중인 대진 번호예요.' });

  const baseCommandId = `tournament-fixture:${tournament.id}:${input.round}:${input.fixtureNumber}:${input.legNumber}`;
  const archived = await tx.v1TournamentMatchDetails.findMany({
    where: {
      tournamentId: tournament.id, round: { startsWith: input.round + ':deleted:' },
      fixtureNumber: input.fixtureNumber, legNumber: input.legNumber, teamMatch: { deletedAt: { not: null } },
    },
    select: { teamMatchId: true },
  });
  const durableCommandId = await nextFixtureCreationCommandId(tx, baseCommandId, tournament.id, archived.length, admin.userId);
  const commandPayload = {
    tournamentId: tournament.id, groupId: input.groupId, round: input.round, fixtureNumber: input.fixtureNumber, legNumber: input.legNumber,
    parentFixtureId: null, homeRegistrationId: null, awayRegistrationId: null, scheduledAt: null, venue: tournament.venue,
  };
  const place = tournamentVenueSnapshot(tournament);
  const creation = await createTournamentMatchInTx(tx, deps.games, {
    tournamentId: tournament.id,
    groupId: input.groupId,
    round: input.round,
    fixtureNumber: input.fixtureNumber,
    legNumber: input.legNumber,
    parentTeamMatchId: null,
    homeRegistrationId: null,
    awayRegistrationId: null,
    homeSlotId: input.homeSlotId,
    awaySlotId: input.awaySlotId,
    sportId: tournament.sportId,
    regionId: tournament.regionId,
    title: `${tournament.title} · ${competitionMatchLabel({ groupName, round: input.round, legNumber: input.legNumber })} ${input.fixtureNumber}`,
    place,
    startAt: null,
    createdByUserId: admin.userId,
    competitionConfigVersionId: tournament.competitionConfigVersionId,
    ...(input.resolvedCompetitionConfigVersionId !== undefined
      ? { resolvedCompetitionConfigVersionId: input.resolvedCompetitionConfigVersionId }
      : {}),
    home: { id: null, name: '홈 팀 미정' },
    away: { id: null, name: '어웨이 팀 미정' },
    actor: { actorType: 'USER', actorUserId: admin.userId, role: admin.id === null ? 'tournament_director' : 'platform_ops', tournamentId: tournament.id },
    durableCommandId,
    payloadHash: canonicalGameCommandPayloadHash(commandPayload),
  });
  await writeAdminActionLog(tx, admin, {
    action: 'tournament.bracket.fixture.create',
    targetType: 'team_match',
    targetId: creation.teamMatchId,
    afterJson: { tournamentId: tournament.id, round: input.round, fixtureNumber: input.fixtureNumber, status: 'matched' },
  });
  return { id: creation.teamMatchId };
}

/**
 * 자리 교체·비우기로 조에서 빠진 팀의 편성을 정리한다. 후보가 그 조의 비삭제·비취소 경기 어디에도 없을 때만
 * 지우고(수동으로 만든 다른 경기가 있으면 유지), 순위 행이 있던 조는 같은 트랜잭션에서 순위를 다시 계산한다.
 * 모든 자리 변경이 끝난 뒤 한 번 부른다 — 맞바꾸기처럼 같은 조 안에서 팀이 옮겨 다니는 경우 중간 상태로 지우지 않게.
 */
export async function releaseUnusedGroupTeamsInTx(
  tx: Tx,
  admin: V1TournamentManager,
  tournamentId: string,
  groupId: string,
  registrationIds: readonly string[],
  options: { deferStandings?: boolean } = {},
): Promise<{ standingsRecalculationNeeded: boolean }> {
  let recalculate = false;
  for (const registrationId of new Set(registrationIds)) {
    const stillPlaying = await tx.v1TournamentMatchDetails.count({
      where: {
        groupId,
        OR: [{ homeRegistrationId: registrationId }, { awayRegistrationId: registrationId }],
        teamMatch: { deletedAt: null, status: { not: 'cancelled' } },
      },
    });
    if (stillPlaying > 0) continue;
    // 경기 없는 조의 자리 맞바꾸기에서도 최종 ENTRY에 남은 팀은 편성을 유지한다.
    if (await tx.v1TournamentSlot.findFirst({ where: { groupId, kind: 'ENTRY', registrationId }, select: { id: true } })) continue;
    const groupTeam = await tx.v1TournamentGroupTeam.findFirst({ where: { groupId, registrationId, isBye: false }, select: { id: true } });
    if (groupTeam === null) continue;
    const hadStandings = (await tx.v1TournamentStanding.count({ where: { groupId } })) > 0;
    await tx.v1TournamentGroupTeam.delete({ where: { id: groupTeam.id } });
    await tx.v1TournamentStanding.deleteMany({ where: { groupId, registrationId } });
    await writeAdminActionLog(tx, admin, {
      action: 'tournament.bracket.group_team.remove',
      targetType: 'tournament_group_team',
      targetId: groupTeam.id,
      beforeJson: { groupId, registrationId },
      afterJson: { auto: 'slot', standingsRecalculated: hadStandings },
    });
    if (hadStandings) recalculate = true;
  }
  if (recalculate) {
    if (options.deferStandings === true) {
      return { standingsRecalculationNeeded: true };
    }
    const recalculated = await recalculateStandingsInTx(tx, tournamentId);
    await writeAdminActionLog(tx, admin, {
      action: 'tournament.bracket.standings.recalculate_auto',
      targetType: 'tournament',
      targetId: tournamentId,
      afterJson: { trigger: 'slot_group_team_release', groupId, ...recalculated.audit },
    });
  }
  return { standingsRecalculationNeeded: false };
}
