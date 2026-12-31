import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, V1CompetitionKind } from '@prisma/client';
import { competitionTeamTargets, enqueueRosterResync } from '../games/roster/roster-resync-events';
import { competitionNounFor } from '../notifications/notifications.service';
import { capacityLimitOf, countCapacityReservations } from './registration-capacity';
import { assertTeamGenderEligible } from './team-gender-eligibility';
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

/**
 * 운영자가 신청 없이 팀을 참가 확정 상태로 넣는다(대회 전용 — 정규 리그는 리그 화면의 팀 추가를 쓴다).
 *
 * 명단은 `sourceTournamentId` 를 주면 그 대회의 같은 팀 명단을 이어 쓰고, 없으면 현재 팀원으로 채운다.
 * 어느 쪽이든 **지금도 팀에 있는 사람만** 넣는다 — 이미 나간 사람이 새 대회 명단에 실리면 안 된다.
 * 전부 성공하거나 전부 실패한다. 이미 신청한 팀은 건드리지 않고 `alreadyRegisteredTeamIds` 로 알린다.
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

  const result: AddTeamsResult = { added: [], alreadyRegisteredTeamIds: [] };
  let reserved = await countCapacityReservations(tx, tournamentId);
  const limit = capacityLimitOf(tournament);
  const noun = competitionNounFor(tournament.kind ?? V1CompetitionKind.regular_tournament);

  for (const teamId of [...new Set(input.teamIds)]) {
    const team = await tx.v1Team.findFirst({
      where: { id: teamId, status: 'active', deletedAt: null },
      select: { id: true, name: true, sportId: true, ownerUserId: true },
    });
    if (!team) {
      throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: '없거나 운영이 중단된 팀이 섞여 있어요.' });
    }
    if (team.sportId !== tournament.sportId) {
      throw new ConflictException({ code: 'TOURNAMENT_SPORT_MISMATCH', message: `"${team.name}" 팀은 이 ${noun}와 종목이 달라요.` });
    }
    const existing = await tx.v1TournamentRegistration.findUnique({
      where: { tournamentId_teamId: { tournamentId, teamId } },
      select: { id: true, status: true },
    });
    if (existing && existing.status !== 'cancelled' && existing.status !== 'draft') {
      result.alreadyRegisteredTeamIds.push(teamId);
      continue;
    }
    if (limit !== null && reserved >= limit) {
      throw new ConflictException({ code: 'TOURNAMENT_CAPACITY_FULL', message: '정원이 모두 찼어요. 팀 수를 줄이거나 정원을 늘려 주세요.' });
    }
    await assertTeamGenderEligible(tx, { teamId, genderCategory: tournament.genderCategory, noun, verb: '참가' });

    const confirmed = {
      status: 'confirmed' as const,
      entrySource: 'seeded' as const,
      appliedByUserId: team.ownerUserId,
      confirmedAt: new Date(),
      confirmedByAdminUserId: adminUserId,
      rosterAutoConfirmedAt: null,
    };
    const registration = existing
      ? await tx.v1TournamentRegistration.update({
          where: { id: existing.id },
          data: {
            ...confirmed,
            rosterLockedAt: null,
            rosterDeadlineOverrideAt: null,
            cancelRequestedAt: null,
            cancelPreviousStatus: null,
            cancelReason: null,
            adminCancelReason: null,
            cancelOutcome: null,
          },
        })
      : await tx.v1TournamentRegistration.create({ data: { tournamentId, teamId, ...confirmed } });
    if (existing) {
      await tx.v1TournamentPlayer.updateMany({ where: { registrationId: registration.id, removedAt: null }, data: { removedAt: new Date() } });
    }

    const roster = await buildRoster(tx, { tournamentId, teamId, sourceTournamentId, maxPlayers: tournament.maxPlayers });
    for (const player of roster.players) {
      await tx.v1TournamentPlayer.upsert({
        where: { registrationId_userId: { registrationId: registration.id, userId: player.userId } },
        create: { registrationId: registration.id, ...player },
        update: { ...player, removedAt: null },
      });
    }
    reserved += 1;
    result.added.push({
      registrationId: registration.id,
      teamId,
      teamName: team.name,
      playerCount: roster.players.length,
      rosterSource: roster.source,
      skippedPlayerCount: roster.skipped,
    });
  }

  if (result.added.length > 0) {
    await enqueueRosterResync(tx, competitionTeamTargets(tournamentId, result.added.map((row) => row.teamId)));
  }
  return result;
}

async function buildRoster(
  tx: Prisma.TransactionClient,
  input: { tournamentId: string; teamId: string; sourceTournamentId?: string; maxPlayers: number | null },
) {
  const { tournamentId, teamId, sourceTournamentId, maxPlayers } = input;
  const members = await tx.v1TeamMembership.findMany({
    where: { teamId, status: 'active' },
    orderBy: [{ joinedAt: 'asc' }, { createdAt: 'asc' }],
    select: {
      userId: true,
      jerseyNumber: true,
      user: { select: { profile: { select: { realName: true, birthDate: true, gender: true } } } },
    },
  });
  const onOtherTeam = new Set(
    (
      await tx.v1TournamentPlayer.findMany({
        where: { removedAt: null, userId: { in: members.map((m) => m.userId) }, registration: { tournamentId, teamId: { not: teamId } } },
        select: { userId: true },
      })
    ).map((row) => row.userId),
  );
  const previous = sourceTournamentId
    ? await tx.v1TournamentPlayer.findMany({
        where: { removedAt: null, registration: { tournamentId: sourceTournamentId, teamId, status: 'confirmed' } },
        orderBy: { addedAt: 'asc' },
        select: {
          userId: true,
          realName: true,
          birthDateSnapshot: true,
          genderSnapshot: true,
          jerseyNumber: true,
          goalkeeper: true,
          eligibilityStatus: true,
        },
      })
    : [];
  const memberIds = new Set(members.map((m) => m.userId));
  const candidates =
    previous.length > 0
      ? previous.filter((player) => memberIds.has(player.userId))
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
  const players = candidates.filter((player) => !onOtherTeam.has(player.userId)).slice(0, maxPlayers ?? undefined);
  return {
    players,
    source: previous.length > 0 ? ('previous' as const) : ('members' as const),
    skipped: (previous.length > 0 ? previous.length : members.length) - players.length,
  };
}
