import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, V1CompetitionKind, V1TournamentPlayerEligibility } from '@prisma/client';
import { competitionTeamTargets, enqueueRosterResync } from '../games/roster/roster-resync-events';
import { competitionNounFor } from '../notifications/notifications.service';
import { capacityLimitOf, countCapacityReservations } from './registration-capacity';
import {
  findTeamGenderBlockerFromRule,
  TEAM_GENDER_INELIGIBLE_CODE,
  teamGenderBlockerMessage,
} from './team-gender-eligibility';
import { findTournamentOnSurface, TOURNAMENT_KINDS } from './tournament-surface-lookup';

export type AddedTeam = {
  registrationId: string;
  teamId: string;
  teamName: string;
  playerCount: number;
  rosterSource: 'previous' | 'members';
  /** 실명이 없거나 다른 팀 명단에 이미 있거나 정원을 넘어 명단에 못 넣은 팀원 수. */
  skippedPlayerCount: number;
};

export type AddTeamsResult = { added: AddedTeam[]; alreadyRegisteredTeamIds: string[] };

type RosterCandidate = {
  userId: string;
  realName: string;
  birthDateSnapshot: string | null;
  genderSnapshot: string | null;
  jerseyNumber: number | null;
  goalkeeper: boolean | null;
  eligibilityStatus: V1TournamentPlayerEligibility;
};

/**
 * 운영자가 신청 없이 팀을 참가 확정 상태로 넣는다(대회 전용 — 정규 리그는 리그 화면의 팀 추가를 쓴다).
 *
 * 명단은 `sourceTournamentId` 를 주면 그 대회의 같은 팀 명단을 이어 쓰고, 없으면 현재 팀원으로 채운다.
 * 어느 쪽이든 **지금도 팀에 있는 사람만** 넣는다 — 이미 나간 사람이 새 대회 명단에 실리면 안 된다.
 * 전부 성공하거나 전부 실패한다. 이미 신청한 팀은 건드리지 않고 `alreadyRegisteredTeamIds` 로 알린다.
 *
 * 집합 기반 일괄 읽기·쓰기(팀 수·선수 수와 무관하게 ~10~12회 상수 쿼리)로 처리한다.
 */
export async function addTeamsByAdmin(
  tx: Prisma.TransactionClient,
  input: { tournamentId: string; teamIds: string[]; sourceTournamentId?: string; adminUserId: string },
): Promise<AddTeamsResult> {
  const { tournamentId, sourceTournamentId, adminUserId } = input;
  // 참가 확정과 같은 행을 잠가 마지막 자리를 직렬화한다.
  await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${tournamentId} FOR UPDATE`;
  const tournament = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
    where: { id: tournamentId, deletedAt: null },
    select: { status: true, sportId: true, teamCount: true, maxTeams: true, kind: true, genderCategory: true, maxPlayers: true },
  });
  if (!tournament) {
    throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
  }
  if (tournament.status === 'completed' || tournament.status === 'cancelled') {
    throw new ConflictException({ code: 'TOURNAMENT_REGISTRATION_CLOSED', message: '종료·취소된 대회에는 팀을 넣을 수 없어요.' });
  }

  const uniqueTeamIds = [...new Set(input.teamIds)];
  if (uniqueTeamIds.length === 0) {
    return { added: [], alreadyRegisteredTeamIds: [] };
  }

  const reserved = await countCapacityReservations(tx, tournamentId);
  const limit = capacityLimitOf(tournament);
  const noun = competitionNounFor(tournament.kind ?? V1CompetitionKind.regular_tournament);

  // 1) 대상 팀·기존 신청·팀 성별 규칙을 3회 벌크 조회로 확보한다.
  const [teams, existingRegs, teamProfiles] = await Promise.all([
    tx.v1Team.findMany({
      where: { id: { in: uniqueTeamIds }, status: 'active', deletedAt: null },
      select: { id: true, name: true, sportId: true, ownerUserId: true },
    }),
    tx.v1TournamentRegistration.findMany({
      where: { tournamentId, teamId: { in: uniqueTeamIds } },
      select: { id: true, teamId: true, status: true },
    }),
    tx.v1TeamProfile.findMany({
      where: { teamId: { in: uniqueTeamIds } },
      select: { teamId: true, genderRule: true },
    }),
  ]);

  const teamById = new Map(teams.map((row) => [row.id, row]));
  const existingByTeamId = new Map(existingRegs.map((row) => [row.teamId, row]));
  const genderRuleByTeamId = new Map(teamProfiles.map((row) => [row.teamId, row.genderRule]));

  const alreadyRegisteredTeamIds: string[] = [];
  const toAdd: Array<{
    team: (typeof teams)[number];
    existing: (typeof existingRegs)[number] | null;
  }> = [];

  // 2) 입력 순서대로 검증해 첫 번째 오류 코드·메시지와 스킵 목록 계약을 단건 루프와 동일하게 유지한다.
  for (const teamId of uniqueTeamIds) {
    const team = teamById.get(teamId);
    if (!team) {
      throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: '없거나 운영이 중단된 팀이 섞여 있어요.' });
    }
    if (team.sportId !== tournament.sportId) {
      throw new ConflictException({ code: 'TOURNAMENT_SPORT_MISMATCH', message: `"${team.name}" 팀은 이 ${noun}와 종목이 달라요.` });
    }
    const existing = existingByTeamId.get(teamId) ?? null;
    if (existing && existing.status !== 'cancelled' && existing.status !== 'draft') {
      alreadyRegisteredTeamIds.push(teamId);
      continue;
    }
    if (limit !== null && reserved + toAdd.length >= limit) {
      throw new ConflictException({ code: 'TOURNAMENT_CAPACITY_FULL', message: '정원이 모두 찼어요. 팀 수를 줄이거나 정원을 늘려 주세요.' });
    }
    const blocker = findTeamGenderBlockerFromRule(genderRuleByTeamId.get(teamId), tournament.genderCategory);
    if (blocker !== null) {
      throw new ConflictException({
        code: TEAM_GENDER_INELIGIBLE_CODE,
        message: teamGenderBlockerMessage(blocker, noun, '참가'),
      });
    }
    toAdd.push({ team, existing });
  }

  if (toAdd.length === 0) {
    return { added: [], alreadyRegisteredTeamIds };
  }

  // 3) 신청 행을 일괄 복구(updateMany) + 일괄 생성(createManyAndReturn)한다.
  const now = new Date();
  const toRevive = toAdd.filter((entry) => entry.existing !== null);
  const toCreate = toAdd.filter((entry) => entry.existing === null);
  const regIdByTeamId = new Map<string, string>();

  const reviveRegIds = toRevive.map((entry) => entry.existing!.id);
  if (toRevive.length > 0) {
    // 복구되는 신청은 팀별 ownerUserId가 다르므로 appliedByUserId까지 정확히 반영한다.
    if (toRevive.length === 1) {
      const only = toRevive[0];
      await tx.v1TournamentRegistration.updateMany({
        where: { id: only.existing!.id },
        data: {
          status: 'confirmed',
          entrySource: 'seeded',
          appliedByUserId: only.team.ownerUserId,
          confirmedAt: now,
          confirmedByAdminUserId: adminUserId,
          rosterAutoConfirmedAt: null,
          rosterLockedAt: null,
          rosterDeadlineOverrideAt: null,
          cancelRequestedAt: null,
          cancelPreviousStatus: null,
          cancelReason: null,
          adminCancelReason: null,
          cancelOutcome: null,
        },
      });
    } else {
      const reviveRows = toRevive.map((entry) => ({
        id: entry.existing!.id,
        owner_user_id: entry.team.ownerUserId,
      }));
      await tx.$executeRaw`
        UPDATE "v1_tournament_registrations" r
        SET
          status = 'confirmed'::"V1TournamentRegistrationStatus",
          entry_source = 'seeded'::"V1CompetitionEntrySource",
          applied_by_user_id = u.owner_user_id,
          confirmed_at = ${now},
          confirmed_by_admin_user_id = ${adminUserId},
          roster_auto_confirmed_at = NULL,
          roster_locked_at = NULL,
          roster_deadline_override_at = NULL,
          cancel_requested_at = NULL,
          cancel_previous_status = NULL,
          cancel_reason = NULL,
          admin_cancel_reason = NULL,
          cancel_outcome = NULL,
          updated_at = ${now}
        FROM jsonb_to_recordset(${JSON.stringify(reviveRows)}::jsonb) AS u(id text, owner_user_id text)
        WHERE r.id = u.id
      `;
    }
    await tx.v1TournamentPlayer.updateMany({
      where: { registrationId: { in: reviveRegIds }, removedAt: null },
      data: { removedAt: now },
    });
    for (const entry of toRevive) {
      regIdByTeamId.set(entry.team.id, entry.existing!.id);
    }
  }

  if (toCreate.length > 0) {
    const createdRegs = await tx.v1TournamentRegistration.createManyAndReturn({
      data: toCreate.map(({ team }) => ({
        tournamentId,
        teamId: team.id,
        status: 'confirmed' as const,
        entrySource: 'seeded' as const,
        appliedByUserId: team.ownerUserId,
        confirmedAt: now,
        confirmedByAdminUserId: adminUserId,
        rosterAutoConfirmedAt: null,
      })),
      select: { id: true, teamId: true },
    });
    for (const created of createdRegs) {
      regIdByTeamId.set(created.teamId, created.id);
    }
  }

  // 4) 대상 팀 전체의 활성 팀원·이전 대회 명단·기존 대회 등록 선수·복구 대상 기존 선수 행을 벌크 조회한다.
  const addTeamIds = toAdd.map((entry) => entry.team.id);
  const [allMembers, allPrevious, existingRevivedPlayers] = await Promise.all([
    tx.v1TeamMembership.findMany({
      where: { teamId: { in: addTeamIds }, status: 'active' },
      orderBy: [{ joinedAt: 'asc' }, { createdAt: 'asc' }],
      select: {
        teamId: true,
        userId: true,
        jerseyNumber: true,
        user: { select: { profile: { select: { realName: true, birthDate: true, gender: true } } } },
      },
    }),
    sourceTournamentId
      ? tx.v1TournamentPlayer.findMany({
          where: {
            removedAt: null,
            registration: { tournamentId: sourceTournamentId, teamId: { in: addTeamIds }, status: 'confirmed' },
          },
          orderBy: { addedAt: 'asc' },
          select: {
            userId: true,
            realName: true,
            birthDateSnapshot: true,
            genderSnapshot: true,
            jerseyNumber: true,
            goalkeeper: true,
            eligibilityStatus: true,
            registration: { select: { teamId: true } },
          },
        })
      : Promise.resolve([]),
    reviveRegIds.length > 0
      ? tx.v1TournamentPlayer.findMany({
          where: { registrationId: { in: reviveRegIds } },
          select: { id: true, registrationId: true, userId: true },
        })
      : Promise.resolve([]),
  ]);

  const membersByTeamId = new Map<string, typeof allMembers>();
  const allCandidateUserIds = new Set<string>();
  for (const member of allMembers) {
    const list = membersByTeamId.get(member.teamId);
    if (list) list.push(member);
    else membersByTeamId.set(member.teamId, [member]);
    allCandidateUserIds.add(member.userId);
  }

  const previousByTeamId = new Map<string, Array<(typeof allPrevious)[number]>>();
  for (const prev of allPrevious) {
    const tId = prev.registration.teamId;
    const list = previousByTeamId.get(tId);
    if (list) list.push(prev);
    else previousByTeamId.set(tId, [prev]);
    allCandidateUserIds.add(prev.userId);
  }

  const existingTournamentPlayers =
    allCandidateUserIds.size > 0
      ? await tx.v1TournamentPlayer.findMany({
          where: {
            removedAt: null,
            userId: { in: [...allCandidateUserIds] },
            registration: { tournamentId },
          },
          select: { userId: true, registration: { select: { teamId: true } } },
        })
      : [];

  // 현재 대회 다른 팀에 이미 등록된 선수 맵(userId -> Set<teamId>)
  const activeTeamsByUserId = new Map<string, Set<string>>();
  for (const row of existingTournamentPlayers) {
    const set = activeTeamsByUserId.get(row.userId);
    if (set) set.add(row.registration.teamId);
    else activeTeamsByUserId.set(row.userId, new Set([row.registration.teamId]));
  }

  const existingRevivedByKey = new Map<string, string>();
  for (const row of existingRevivedPlayers) {
    existingRevivedByKey.set(`${row.registrationId}:${row.userId}`, row.id);
  }

  // 5) 입력 팀 순서대로 명단을 구성한다 — 같은 배치의 앞 팀이 선점한 선수는 뒷 팀에서 제외한다.
  const batchClaimedUsers = new Set<string>();
  const playersToInsert: Prisma.V1TournamentPlayerCreateManyInput[] = [];
  const playersToReviveUpdate: Array<{ id: string } & RosterCandidate> = [];
  const added: AddedTeam[] = [];

  for (const { team } of toAdd) {
    const registrationId = regIdByTeamId.get(team.id)!;
    const members = membersByTeamId.get(team.id) ?? [];
    const previous = previousByTeamId.get(team.id) ?? [];
    const memberIds = new Set(members.map((m) => m.userId));

    const candidates: RosterCandidate[] =
      previous.length > 0
        ? previous
            .filter((player) => memberIds.has(player.userId))
            .map((player) => ({
              userId: player.userId,
              realName: player.realName,
              birthDateSnapshot: player.birthDateSnapshot,
              genderSnapshot: player.genderSnapshot,
              jerseyNumber: player.jerseyNumber,
              goalkeeper: player.goalkeeper,
              eligibilityStatus: player.eligibilityStatus,
            }))
        : members.flatMap((member) => {
            const realName = member.user.profile?.realName?.trim();
            if (!realName) return [];
            return [{
              userId: member.userId,
              realName,
              birthDateSnapshot: member.user.profile?.birthDate?.trim() || null,
              genderSnapshot: member.user.profile?.gender ?? null,
              jerseyNumber: member.jerseyNumber,
              goalkeeper: null,
              eligibilityStatus: 'needs_review' as const,
            }];
          });

    const selected = candidates
      .filter((player) => {
        if (batchClaimedUsers.has(player.userId)) return false;
        const otherTeams = activeTeamsByUserId.get(player.userId);
        if (otherTeams) {
          for (const otherTeamId of otherTeams) {
            if (otherTeamId !== team.id) return false;
          }
        }
        return true;
      })
      .slice(0, tournament.maxPlayers ?? undefined);

    for (const player of selected) {
      batchClaimedUsers.add(player.userId);
      const existingPlayerId = existingRevivedByKey.get(`${registrationId}:${player.userId}`);
      if (existingPlayerId !== undefined) {
        playersToReviveUpdate.push({ id: existingPlayerId, ...player });
      } else {
        playersToInsert.push({ registrationId, ...player });
      }
    }

    const totalBeforeFilter = previous.length > 0 ? previous.length : members.length;
    added.push({
      registrationId,
      teamId: team.id,
      teamName: team.name,
      playerCount: selected.length,
      rosterSource: previous.length > 0 ? 'previous' : 'members',
      skippedPlayerCount: totalBeforeFilter - selected.length,
    });
  }

  // 6) 선수 명단을 createMany + (복구 충돌 행만) 단일 jsonb_to_recordset UPDATE 로 일괄 저장한다.
  if (playersToInsert.length > 0) {
    await tx.v1TournamentPlayer.createMany({ data: playersToInsert });
  }
  if (playersToReviveUpdate.length > 0) {
    const revivePlayerRows = playersToReviveUpdate.map((p) => ({
      id: p.id,
      real_name: p.realName,
      birth_date_snapshot: p.birthDateSnapshot,
      gender_snapshot: p.genderSnapshot,
      jersey_number: p.jerseyNumber,
      goalkeeper: p.goalkeeper,
      eligibility_status: p.eligibilityStatus,
    }));
    await tx.$executeRaw`
      UPDATE "v1_tournament_players" p
      SET
        real_name = u.real_name,
        birth_date_snapshot = u.birth_date_snapshot,
        gender_snapshot = u.gender_snapshot,
        jersey_number = u.jersey_number,
        goalkeeper = u.goalkeeper,
        eligibility_status = u.eligibility_status::"V1TournamentPlayerEligibility",
        removed_at = NULL,
        updated_at = ${now}
      FROM jsonb_to_recordset(${JSON.stringify(revivePlayerRows)}::jsonb) AS u(
        id text,
        real_name text,
        birth_date_snapshot text,
        gender_snapshot text,
        jersey_number int,
        goalkeeper boolean,
        eligibility_status text
      )
      WHERE p.id = u.id
    `;
  }

  if (added.length > 0) {
    await enqueueRosterResync(tx, competitionTeamTargets(tournamentId, added.map((row) => row.teamId)));
  }
  return { added, alreadyRegisteredTeamIds };
}
