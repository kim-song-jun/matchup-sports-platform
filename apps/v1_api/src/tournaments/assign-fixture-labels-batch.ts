import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  V1GameSideKey,
  V1ScheduleState,
  V1ScheduleType,
  V1ScheduleVisibility,
} from '@prisma/client';
import {
  writeAdminActionLogsBatch,
  type AdminActionLogInput,
  type V1TournamentManager,
} from '../common/admin-context.service';
import {
  competitionTeamTargets,
  enqueueRosterResync,
  type RosterResyncTarget,
} from '../games/roster/roster-resync-events';
import { SYSTEM_REVOKER_ROLE } from '../games/roster/side-team-change';
import { MATCH_SCHEDULE_DEFAULT_DURATION_MS } from '../team-schedules/team-match-schedule';
import { regulationMinutes } from './competition-config/competition-config.parse';
import { TEAM_IN_OTHER_GROUP_MESSAGE } from './tournament-bracket-tx';

type Tx = Prisma.TransactionClient;

export type AssignFixtureLabelTarget = {
  fixtureId: string;
  groupId: string | null;
  homeRegistrationId?: string;
  awayRegistrationId?: string;
};

/**
 * 조별·리그 임시 이름 일괄 팀 배정(`assignTeamsByLabel`)의 집합 기반(set-based) 트랜잭션 본문.
 *
 * 호출자는 대회 락(`lockCompetitionForBracketMutationInTx`)과 게임 락(`lockGameRows`)을
 * 이미 잡고 있어야 한다. 기존 단건 `updateTournamentFixtureInTx` 루프(경기당 ~20쿼리, 200경기 기준
 * ~4,000쿼리 + 45초 타임아웃)를 상수 ~15~20회 벌크 쿼리로 치환하되 부전승/다른 조/진출 슬롯/게임 상태/
 * 라인업 무효화/전술판 삭제/조정 회수/팀 일정/명단 재계산/감사 로그 계약을 100% 동일하게 유지한다.
 */
export async function assignFixtureLabelsBatchInTx(
  tx: Tx,
  admin: V1TournamentManager,
  input: {
    tournamentId: string;
    targets: readonly AssignFixtureLabelTarget[];
  },
): Promise<{ deferredStandingsGroupIds: Set<string> }> {
  const { tournamentId, targets } = input;
  const deferredStandingsGroupIds = new Set<string>();
  if (targets.length === 0) {
    return { deferredStandingsGroupIds };
  }

  const fixtureIds = targets.map((t) => t.fixtureId);
  const sortedFixtureIds = [...fixtureIds].sort();

  // 1) 기존 단건 경로와 같은 잠금 순서(Game → Details → TeamMatch)로 모든 대상 행을 정렬 잠금한다.
  await tx.$queryRaw`
    SELECT team_match_id
    FROM "v1_tournament_match_details"
    WHERE team_match_id = ANY(${sortedFixtureIds}::text[])
    ORDER BY team_match_id ASC
    FOR UPDATE
  `;
  const lockedTeamMatches = await tx.$queryRaw<Array<{ id: string; deletedAt: Date | null }>>`
    SELECT id, deleted_at AS "deletedAt"
    FROM "v1_team_matches"
    WHERE id = ANY(${sortedFixtureIds}::text[])
    ORDER BY id ASC
    FOR UPDATE
  `;
  if (lockedTeamMatches.length !== sortedFixtureIds.length || lockedTeamMatches.some((row) => row.deletedAt !== null)) {
    throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
  }

  // 2) 잠금 후 게임 상태·경기 상세·진출 연결을 일괄 조회한다.
  const [lockedGames, details, incomingEdges] = await Promise.all([
    tx.$queryRaw<
      Array<{
        id: string;
        teamMatchId: string;
        state: string;
        sourceType: string;
        currentOfficialRevisionId: string | null;
      }>
    >`
      SELECT
        id,
        team_match_id AS "teamMatchId",
        state::text AS state,
        source_type::text AS "sourceType",
        current_official_revision_id AS "currentOfficialRevisionId"
      FROM "v1_games"
      WHERE team_match_id = ANY(${sortedFixtureIds}::text[])
    `,
    tx.v1TournamentMatchDetails.findMany({
      where: { teamMatchId: { in: sortedFixtureIds } },
      select: {
        teamMatchId: true,
        tournamentId: true,
        groupId: true,
        round: true,
        fixtureNumber: true,
        legNumber: true,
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
            placeName: true,
            competitionConfigVersionId: true,
            game: {
              select: {
                id: true,
                sides: { select: { id: true, sideKey: true, teamId: true } },
              },
            },
          },
        },
      },
    }),
    tx.v1TournamentMatchAdvancementEdge.findMany({
      where: { targetTeamMatchId: { in: sortedFixtureIds } },
      select: { targetTeamMatchId: true, targetSide: true },
    }),
  ]);

  const gameByFixtureId = new Map(lockedGames.map((g) => [g.teamMatchId, g]));
  const detailByFixtureId = new Map(details.map((d) => [d.teamMatchId, d]));

  const officialRevisionIds = lockedGames
    .map((g) => g.currentOfficialRevisionId)
    .filter((id): id is string => id !== null);
  const officialRevisions =
    officialRevisionIds.length > 0
      ? await tx.v1GameResultRevision.findMany({
          where: { id: { in: officialRevisionIds } },
          select: { id: true, state: true },
        })
      : [];
  const officialRevisionStateById = new Map(officialRevisions.map((r) => [r.id, r.state]));

  const incomingEdgesByFixtureId = new Map<string, Array<{ targetSide: string }>>();
  for (const edge of incomingEdges) {
    const list = incomingEdgesByFixtureId.get(edge.targetTeamMatchId);
    if (list) list.push(edge);
    else incomingEdgesByFixtureId.set(edge.targetTeamMatchId, [edge]);
  }

  // 3) 진출 연결·게임 상태·등록 유효성·동일 팀 매칭을 전수 검증한다.
  const allNeededRegIds = new Set<string>();
  const resolvedTargets: Array<{
    target: AssignFixtureLabelTarget;
    detail: (typeof details)[number];
    gameRow: (typeof lockedGames)[number];
    nextHomeRegId: string | null;
    nextAwayRegId: string | null;
  }> = [];

  for (const target of targets) {
    const detail = detailByFixtureId.get(target.fixtureId);
    if (!detail) {
      throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    }
    const gameRow = gameByFixtureId.get(target.fixtureId);
    const game = detail.teamMatch.game;
    if (!gameRow || !game || gameRow.id !== game.id || gameRow.sourceType !== 'TEAM_MATCH') {
      throw new ConflictException({
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        message: '대회 경기의 정본 게임을 찾을 수 없어요.',
      });
    }

    const edges = incomingEdgesByFixtureId.get(target.fixtureId) ?? [];
    if (
      edges.some((edge) =>
        edge.targetSide === 'HOME'
          ? target.homeRegistrationId !== undefined && target.homeRegistrationId !== detail.homeRegistrationId
          : target.awayRegistrationId !== undefined && target.awayRegistrationId !== detail.awayRegistrationId,
      )
    ) {
      throw new ConflictException({
        code: 'BRACKET_SOURCE_SLOT_LINKED',
        message: '진출 경기가 연결된 자리는 직접 팀을 변경할 수 없어요. 먼저 진출 연결을 해제해 주세요.',
      });
    }

    const nextHomeRegId = target.homeRegistrationId !== undefined ? target.homeRegistrationId : detail.homeRegistrationId;
    const nextAwayRegId = target.awayRegistrationId !== undefined ? target.awayRegistrationId : detail.awayRegistrationId;
    if (nextHomeRegId !== null && nextAwayRegId !== null && nextHomeRegId === nextAwayRegId) {
      throw new BadRequestException({ code: 'FIXTURE_SAME_TEAM', message: '같은 팀끼리 경기를 만들 수 없어요.' });
    }
    if (nextHomeRegId !== null) allNeededRegIds.add(nextHomeRegId);
    if (nextAwayRegId !== null) allNeededRegIds.add(nextAwayRegId);

    resolvedTargets.push({ target, detail, gameRow, nextHomeRegId, nextAwayRegId });
  }

  const confirmedRegs =
    allNeededRegIds.size > 0
      ? await tx.v1TournamentRegistration.findMany({
          where: { id: { in: [...allNeededRegIds] }, tournamentId, status: 'confirmed' },
          select: { id: true, teamId: true, team: { select: { name: true } } },
        })
      : [];
  const regById = new Map(confirmedRegs.map((row) => [row.id, row]));
  if (regById.size !== allNeededRegIds.size) {
    throw new BadRequestException({
      code: 'REGISTRATION_INVALID',
      message: '대진 등록이 해당 대회에 없거나 확정되지 않았어요.',
    });
  }

  // 4) 조별리그 부전승 충돌·타 조 중복 편성 검증 및 누락 조 편성 일괄 생성
  const distinctGroupIds = [
    ...new Set(resolvedTargets.map((r) => r.detail.groupId).filter((id): id is string => id !== null)),
  ];
  const groupTeamAuditLogs: AdminActionLogInput[] = [];
  if (distinctGroupIds.length > 0) {
    const [groups, allTournamentGroupTeams] = await Promise.all([
      tx.v1TournamentGroup.findMany({
        where: { id: { in: distinctGroupIds } },
        select: { id: true, phase: true, stageKey: true },
      }),
      tx.v1TournamentGroupTeam.findMany({
        where: { group: { tournamentId, phase: 'group' } },
        select: {
          groupId: true,
          registrationId: true,
          isBye: true,
          sortOrder: true,
          group: { select: { stageKey: true } },
        },
      }),
    ]);

    const groupById = new Map(groups.map((g) => [g.id, g]));
    // 부전승 팀 여부 (groupId -> Set<regId>) 및 조별 기존 편성·최대 sortOrder
    const byeByGroupId = new Map<string, Set<string>>();
    const assignedByGroupId = new Map<string, Set<string>>();
    const maxSortOrderByGroupId = new Map<string, number>();
    // assertNotInOtherGroupInTx 와 동일 계약:
    // stageKey 가 truthy 면 같은 stageKey 내 타 조만 충돌, falsy 면 대회 내 모든 phase='group' 타 조와 충돌.
    const groupIdsByReg = new Map<string, Set<string>>();
    const groupIdsByStageAndReg = new Map<string, Set<string>>();
    const recordGroupMembership = (stageKey: string | null | undefined, registrationId: string, groupId: string) => {
      const allSet = groupIdsByReg.get(registrationId) ?? new Set<string>();
      allSet.add(groupId);
      groupIdsByReg.set(registrationId, allSet);
      if (stageKey) {
        const key = `${stageKey}:${registrationId}`;
        const stageSet = groupIdsByStageAndReg.get(key) ?? new Set<string>();
        stageSet.add(groupId);
        groupIdsByStageAndReg.set(key, stageSet);
      }
    };

    for (const gt of allTournamentGroupTeams) {
      if (gt.isBye) {
        const s = byeByGroupId.get(gt.groupId) ?? new Set<string>();
        s.add(gt.registrationId);
        byeByGroupId.set(gt.groupId, s);
      }
      const assigned = assignedByGroupId.get(gt.groupId) ?? new Set<string>();
      assigned.add(gt.registrationId);
      assignedByGroupId.set(gt.groupId, assigned);

      const prevMax = maxSortOrderByGroupId.get(gt.groupId) ?? -1;
      if (gt.sortOrder > prevMax) maxSortOrderByGroupId.set(gt.groupId, gt.sortOrder);

      recordGroupMembership(gt.group.stageKey, gt.registrationId, gt.groupId);
    }

    const toEnroll: Array<{ groupId: string; registrationId: string; sortOrder: number }> = [];
    for (const { target, detail } of resolvedTargets) {
      const groupId = detail.groupId;
      if (!groupId) continue;
      const incoming = [target.homeRegistrationId, target.awayRegistrationId].filter(
        (id): id is string => typeof id === 'string',
      );
      if (incoming.length === 0) continue;

      const byeSet = byeByGroupId.get(groupId);
      if (byeSet && incoming.some((id) => byeSet.has(id))) {
        throw new ConflictException({
          code: 'BYE_TEAM_HAS_MATCH',
          message: '부전승팀은 해당 라운드의 경기에 넣을 수 없어요. 다음 라운드에 직접 배정해 주세요.',
        });
      }

      const group = groupById.get(groupId);
      if (!group || group.phase !== 'group') continue;

      const assigned = assignedByGroupId.get(groupId) ?? new Set<string>();
      assignedByGroupId.set(groupId, assigned);

      for (const registrationId of incoming) {
        if (assigned.has(registrationId)) continue;
        const candidateGroups = group.stageKey
          ? groupIdsByStageAndReg.get(`${group.stageKey}:${registrationId}`)
          : groupIdsByReg.get(registrationId);
        let hasOtherGroup = false;
        if (candidateGroups) {
          for (const existingGroupId of candidateGroups) {
            if (existingGroupId !== groupId) {
              hasOtherGroup = true;
              break;
            }
          }
        }
        if (hasOtherGroup) {
          throw new ConflictException({
            code: 'TEAM_IN_OTHER_GROUP',
            message: TEAM_IN_OTHER_GROUP_MESSAGE,
            details: { registrationId, groupId },
          });
        }
        const nextSortOrder = (maxSortOrderByGroupId.get(groupId) ?? -1) + 1;
        maxSortOrderByGroupId.set(groupId, nextSortOrder);
        assigned.add(registrationId);
        recordGroupMembership(group.stageKey, registrationId, groupId);
        toEnroll.push({ groupId, registrationId, sortOrder: nextSortOrder });
      }
    }

    if (toEnroll.length > 0) {
      const enrolledGroupIds = [...new Set(toEnroll.map((e) => e.groupId))];
      const [standingsGroups, createdGroupTeams] = await Promise.all([
        tx.v1TournamentStanding.groupBy({
          by: ['groupId'],
          where: { groupId: { in: enrolledGroupIds } },
          _count: { _all: true },
        }),
        tx.v1TournamentGroupTeam.createManyAndReturn({
          data: toEnroll.map((entry) => ({
            groupId: entry.groupId,
            registrationId: entry.registrationId,
            isBye: false,
            sortOrder: entry.sortOrder,
          })),
          select: { id: true, groupId: true, registrationId: true },
        }),
      ]);
      const groupsWithStandings = new Set(
        standingsGroups.filter((g) => g._count._all > 0).map((g) => g.groupId),
      );
      for (const gId of groupsWithStandings) {
        deferredStandingsGroupIds.add(gId);
      }
      for (const created of createdGroupTeams) {
        groupTeamAuditLogs.push({
          action: 'tournament.bracket.group_team.create',
          targetType: 'tournament_group_team',
          targetId: created.id,
          afterJson: {
            groupId: created.groupId,
            registrationId: created.registrationId,
            isBye: false,
            auto: 'fixture',
            standingsRecalculated: groupsWithStandings.has(created.groupId),
          },
        });
      }
    }
  }

  // 5) 종료 시각이 비어 있는 예정 경기의 기본 종료 시각 계산(경기 설정 버전별 1회 조회)
  const missingEndConfigIds = [
    ...new Set(
      resolvedTargets
        .filter((r) => r.detail.teamMatch.startAt !== null && r.detail.teamMatch.endAt === null)
        .map((r) => r.detail.teamMatch.competitionConfigVersionId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const regMinutesByConfigId = new Map<string, number | null>();
  if (missingEndConfigIds.length > 0) {
    const configs = await tx.v1CompetitionConfigVersion.findMany({
      where: { id: { in: missingEndConfigIds } },
      select: { id: true, periods: true },
    });
    for (const cfg of configs) {
      regMinutesByConfigId.set(cfg.id, regulationMinutes(cfg.periods));
    }
  }

  // 6) 경기별 변경 사항과 게임 사이드·팀 일정 변경 목록을 한 번에 계산한다.
  type ChangedSidePlan = {
    sideId: string;
    gameId: string;
    teamId: string | null;
    displayName: string;
  };
  type SchedulePlan = {
    teamId: string;
    teamMatchId: string;
    title: string;
    startAt: Date;
    endAt: Date | null;
  };

  const now = new Date();
  const detailUpdateRows: Array<{
    tm_id: string;
    home_reg_id: string | null;
    away_reg_id: string | null;
  }> = [];
  const matchUpdateRows: Array<{
    tm_id: string;
    home_team_id: string | null;
    away_team_id: string | null;
    end_at: string | null;
  }> = [];

  const changedSides: ChangedSidePlan[] = [];
  const changedGameIds = new Set<string>();
  const schedulesToUpsert: SchedulePlan[] = [];
  const unscheduledCancelPairs: Array<{ teamId: string; teamMatchId: string }> = [];
  const affectedTeamIds: Array<string | null> = [];
  const fixtureAuditLogs: AdminActionLogInput[] = [];

  for (const { detail, gameRow, nextHomeRegId, nextAwayRegId } of resolvedTargets) {
    const homeReg = nextHomeRegId === null ? null : regById.get(nextHomeRegId)!;
    const awayReg = nextAwayRegId === null ? null : regById.get(nextAwayRegId)!;
    const nextHomeTeamId = homeReg?.teamId ?? null;
    const nextAwayTeamId = awayReg?.teamId ?? null;
    const homeChanged = detail.teamMatch.hostTeamId !== nextHomeTeamId;
    const awayChanged = detail.teamMatch.approvedApplicantTeamId !== nextAwayTeamId;
    const teamsChanged = homeChanged || awayChanged;

    const officialState =
      gameRow.currentOfficialRevisionId === null
        ? null
        : officialRevisionStateById.get(gameRow.currentOfficialRevisionId) ?? null;
    if (teamsChanged && (gameRow.state !== 'SCHEDULED' || officialState === 'OFFICIAL')) {
      throw new ConflictException({
        code: 'FIXTURE_HAS_RESULT',
        message: '진행 중이거나 결과가 확정된 경기는 팀을 바꿀 수 없어요. 결과를 먼저 처리해 주세요.',
      });
    }

    const startAt = detail.teamMatch.startAt;
    let nextEndAt = detail.teamMatch.endAt;
    if (startAt !== null && nextEndAt === null && detail.teamMatch.competitionConfigVersionId !== null) {
      const minutes = regMinutesByConfigId.get(detail.teamMatch.competitionConfigVersionId) ?? null;
      if (minutes !== null) {
        nextEndAt = new Date(startAt.getTime() + minutes * 60_000);
      }
    }
    const endChanged = (detail.teamMatch.endAt?.getTime() ?? null) !== (nextEndAt?.getTime() ?? null);

    detailUpdateRows.push({
      tm_id: detail.teamMatchId,
      home_reg_id: nextHomeRegId,
      away_reg_id: nextAwayRegId,
    });
    matchUpdateRows.push({
      tm_id: detail.teamMatchId,
      home_team_id: nextHomeTeamId,
      away_team_id: nextAwayTeamId,
      end_at: nextEndAt ? nextEndAt.toISOString() : null,
    });

    const game = detail.teamMatch.game!;
    const sideSpecs = [
      {
        key: V1GameSideKey.HOME,
        nextTeamId: nextHomeTeamId,
        name: homeReg?.team.name ?? '홈 팀 미정',
        changed: homeChanged,
      },
      {
        key: V1GameSideKey.AWAY,
        nextTeamId: nextAwayTeamId,
        name: awayReg?.team.name ?? '어웨이 팀 미정',
        changed: awayChanged,
      },
    ];

    for (const spec of sideSpecs) {
      const side = game.sides.find((s) => s.sideKey === spec.key);
      if (side === undefined) {
        throw new ConflictException({
          code: 'TOURNAMENT_MATCH_GAME_SIDE_MISSING',
          message: '대회 경기의 게임 사이드를 찾을 수 없어요.',
        });
      }
      if (spec.changed) {
        changedSides.push({
          sideId: side.id,
          gameId: game.id,
          teamId: spec.nextTeamId,
          displayName: spec.name,
        });
      }
      if ((teamsChanged || endChanged) && spec.nextTeamId !== null && startAt !== null) {
        schedulesToUpsert.push({
          teamId: spec.nextTeamId,
          teamMatchId: detail.teamMatchId,
          title: detail.teamMatch.title,
          startAt,
          endAt: nextEndAt,
        });
      } else if ((teamsChanged || endChanged) && startAt === null && spec.nextTeamId !== null) {
        unscheduledCancelPairs.push({ teamId: spec.nextTeamId, teamMatchId: detail.teamMatchId });
      }
    }

    if (teamsChanged) {
      changedGameIds.add(game.id);
      affectedTeamIds.push(
        detail.teamMatch.hostTeamId,
        detail.teamMatch.approvedApplicantTeamId,
        nextHomeTeamId,
        nextAwayTeamId,
      );
    }

    fixtureAuditLogs.push({
      action: 'tournament.bracket.fixture.update',
      targetType: 'team_match',
      targetId: detail.teamMatchId,
      afterJson: {
        fixtureNumber: detail.fixtureNumber,
        scheduledAt: startAt?.toISOString() ?? null,
        venue: detail.teamMatch.placeName,
        homeRegistrationId: nextHomeRegId,
        awayRegistrationId: nextAwayRegId,
      },
    });
  }

  // 7) 집합 기반 벌크 UPDATE (Details · TeamMatch · GameSide · Game version)
  // Prisma 6.x all-null array 추론 버그(#26545)를 피하기 위해 단일 jsonb_to_recordset 파라미터로 전달한다.
  await tx.$executeRaw`
    UPDATE "v1_tournament_match_details" d
    SET
      home_registration_id = u.home_reg_id,
      away_registration_id = u.away_reg_id,
      updated_at = ${now}
    FROM jsonb_to_recordset(${JSON.stringify(detailUpdateRows)}::jsonb) AS u(
      tm_id text,
      home_reg_id text,
      away_reg_id text
    )
    WHERE d.team_match_id = u.tm_id
  `;

  await tx.$executeRaw`
    UPDATE "v1_team_matches" tm
    SET
      host_team_id = u.home_team_id,
      approved_applicant_team_id = u.away_team_id,
      end_at = (u.end_at AT TIME ZONE 'UTC'),
      updated_at = ${now}
    FROM jsonb_to_recordset(${JSON.stringify(matchUpdateRows)}::jsonb) AS u(
      tm_id text,
      home_team_id text,
      away_team_id text,
      end_at timestamptz
    )
    WHERE tm.id = u.tm_id
  `;

  const resyncTargets: RosterResyncTarget[] = [];
  const changedGameIdList = [...changedGameIds];
  if (changedSides.length > 0) {
    const changedSideIds = changedSides.map((s) => s.sideId);
    // v1_game_lineups·v1_game_roster_adjustments 의 선두 인덱스 키인 game_id 를 함께 걸어 Seq Scan 을 방지한다.
    const existingLineups = await tx.v1GameLineup.findMany({
      where: { gameId: { in: changedGameIdList }, sideId: { in: changedSideIds } },
      orderBy: { revision: 'desc' },
      select: { id: true, gameId: true, sideId: true, revision: true },
    });
    const latestLineupBySideId = new Map<string, { id: string; gameId: string; revision: number }>();
    for (const lu of existingLineups) {
      if (!latestLineupBySideId.has(lu.sideId)) {
        latestLineupBySideId.set(lu.sideId, { id: lu.id, gameId: lu.gameId, revision: lu.revision });
      }
    }

    await tx.v1GameLineup.updateMany({
      where: { gameId: { in: changedGameIdList }, sideId: { in: changedSideIds }, invalidatedAt: null },
      data: { invalidatedAt: now, invalidationReason: 'SIDE_TEAM_CHANGED' },
    });

    const replacementLineups: Prisma.V1GameLineupCreateManyInput[] = [];
    for (const side of changedSides) {
      const latest = latestLineupBySideId.get(side.sideId);
      if (latest !== undefined) {
        replacementLineups.push({
          gameId: side.gameId,
          sideId: side.sideId,
          revision: latest.revision + 1,
          state: 'DRAFT',
          supersedesId: latest.id,
        });
        if (side.teamId !== null) {
          resyncTargets.push({ scope: 'game', gameId: side.gameId });
        }
      }
    }
    if (replacementLineups.length > 0) {
      await tx.v1GameLineup.createMany({ data: replacementLineups });
    }

    await tx.v1TeamTacticsBoard.deleteMany({
      where: { sideId: { in: changedSideIds } },
    });

    const sideUpdateRows = changedSides.map((s) => ({
      side_id: s.sideId,
      team_id: s.teamId,
      display_name: s.displayName,
    }));
    await tx.$executeRaw`
      UPDATE "v1_game_sides" gs
      SET
        team_id = u.team_id,
        display_name_snapshot = u.display_name,
        updated_at = ${now}
      FROM jsonb_to_recordset(${JSON.stringify(sideUpdateRows)}::jsonb) AS u(
        side_id text,
        team_id text,
        display_name text
      )
      WHERE gs.id = u.side_id
    `;

    await tx.v1GameRosterAdjustment.updateMany({
      where: { gameId: { in: changedGameIdList }, sideId: { in: changedSideIds }, revokedAt: null },
      data: { revokedAt: now, revokedByUserId: null, revokedByRole: SYSTEM_REVOKER_ROLE },
    });
  }

  if (changedGameIdList.length > 0) {
    await tx.v1Game.updateMany({
      where: { id: { in: changedGameIdList } },
      data: { version: { increment: 1 } },
    });
  }

  // 8) 팀 일정 일괄 업서트 / 미정 경기 취소
  if (schedulesToUpsert.length > 0) {
    const dedupScheduleByKey = new Map<string, SchedulePlan>();
    for (const plan of schedulesToUpsert) {
      dedupScheduleByKey.set(`${plan.teamId}:${plan.teamMatchId}`, plan);
    }
    const uniquePlans = [...dedupScheduleByKey.values()];
    const existingSchedules = await tx.v1TeamSchedule.findMany({
      where: {
        OR: uniquePlans.map((p) => ({ teamId: p.teamId, teamMatchId: p.teamMatchId })),
      },
      select: { id: true, teamId: true, teamMatchId: true },
    });
    const existingScheduleIdByKey = new Map<string, string>();
    for (const row of existingSchedules) {
      if (row.teamMatchId !== null) {
        existingScheduleIdByKey.set(`${row.teamId}:${row.teamMatchId}`, row.id);
      }
    }

    const toCreateSchedules: Prisma.V1TeamScheduleCreateManyInput[] = [];
    const toUpdateSchedules: Array<{ id: string; title: string; start_at: string; end_at: string }> = [];
    for (const plan of uniquePlans) {
      const effectiveEndAt = plan.endAt ?? new Date(plan.startAt.getTime() + MATCH_SCHEDULE_DEFAULT_DURATION_MS);
      const existingId = existingScheduleIdByKey.get(`${plan.teamId}:${plan.teamMatchId}`);
      if (existingId !== undefined) {
        toUpdateSchedules.push({
          id: existingId,
          title: plan.title,
          start_at: plan.startAt.toISOString(),
          end_at: effectiveEndAt.toISOString(),
        });
      } else {
        toCreateSchedules.push({
          teamId: plan.teamId,
          teamMatchId: plan.teamMatchId,
          title: plan.title,
          type: V1ScheduleType.MATCH,
          startAt: plan.startAt,
          endAt: effectiveEndAt,
          timezone: 'Asia/Seoul',
          visibility: V1ScheduleVisibility.TEAM,
          state: V1ScheduleState.SCHEDULED,
          version: 0,
        });
      }
    }

    if (toCreateSchedules.length > 0) {
      await tx.v1TeamSchedule.createMany({ data: toCreateSchedules });
    }
    if (toUpdateSchedules.length > 0) {
      await tx.$executeRaw`
        UPDATE "v1_team_schedules" s
        SET
          title = u.title,
          start_at = (u.start_at AT TIME ZONE 'UTC'),
          end_at = (u.end_at AT TIME ZONE 'UTC'),
          state = 'SCHEDULED'::"V1ScheduleState",
          cancel_reason = NULL,
          hidden_at = NULL,
          version = s.version + 1,
          updated_at = ${now}
        FROM jsonb_to_recordset(${JSON.stringify(toUpdateSchedules)}::jsonb) AS u(
          id text,
          title text,
          start_at timestamptz,
          end_at timestamptz
        )
        WHERE s.id = u.id
      `;
    }
  }

  if (unscheduledCancelPairs.length > 0) {
    await tx.v1TeamSchedule.updateMany({
      where: {
        state: 'SCHEDULED',
        OR: unscheduledCancelPairs.map((p) => ({ teamId: p.teamId, teamMatchId: p.teamMatchId })),
      },
      data: {
        state: 'CANCELLED',
        cancelReason: 'BRACKET_SCHEDULE_REMOVED',
        version: { increment: 1 },
      },
    });
  }

  // 9) 명단 재계산 아웃박스 + 조 편성·경기 수정 감사 로그를 일괄 기록한다.
  resyncTargets.push(...competitionTeamTargets(tournamentId, affectedTeamIds));
  await enqueueRosterResync(tx, resyncTargets);

  if (groupTeamAuditLogs.length > 0) {
    await writeAdminActionLogsBatch(tx, admin, groupTeamAuditLogs);
  }
  await writeAdminActionLogsBatch(tx, admin, fixtureAuditLogs);

  return { deferredStandingsGroupIds };
}
