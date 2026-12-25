import { randomUUID } from 'node:crypto';
import type { PrismaClient, V1TournamentStatus, V1VisibilityMode } from '@prisma/client';
import { deriveInviteLinkToken, hashInviteLinkToken, newInviteLinkSalt } from '../../src/teams/team-invite-link-token';
import { leagueCompetitionConfigId } from './league-on-tournament-axis.fixture';

/** The sport, region, users and teams every competition fixture below is built from. */
export type CompetitionAxis = { sportId: string; regionId: string; ownerUserId: string; homeTeamId: string; awayTeamId: string };

/** A single-elimination tournament whose two teams are confirmed. Defaults: public, in progress, bracket published. */
export async function seedCup(
  prisma: PrismaClient,
  axis: CompetitionAxis,
  input: { title: string; status?: V1TournamentStatus; isPublic?: boolean; bracketPublishedAt?: Date | null },
): Promise<string> {
  const cup = await prisma.v1Tournament.create({
    data: {
      sportId: axis.sportId, regionId: axis.regionId, title: input.title, kind: 'regular_tournament', status: input.status ?? 'in_progress',
      isPublic: input.isPublic ?? true, teamCount: 8, scheduledAt: new Date('2030-03-01T09:00:00Z'), venue: '잠실 보조구장',
      bracketPublishedAt: input.bracketPublishedAt === undefined ? new Date('2029-12-01T00:00:00Z') : input.bracketPublishedAt,
      competitionConfigVersionId: leagueCompetitionConfigId('futsal'),
    },
  });
  await prisma.v1TournamentRegistration.createMany({
    data: [axis.homeTeamId, axis.awayTeamId].map((teamId) => ({ tournamentId: cup.id, teamId, appliedByUserId: axis.ownerUserId, status: 'confirmed' as const })),
  });
  return cup.id;
}

/**
 * One fixture of a cup (with its tournament details) or of a league, with a game and a visibility policy.
 * `policy: null` leaves the game without a policy row, which the public pages treat as hidden.
 */
export async function seedFixture(
  prisma: PrismaClient,
  axis: CompetitionAxis,
  competition: { id: string; league: boolean },
  input: { title: string; number: number; policy?: V1VisibilityMode | null; deletedAt?: Date | null; displayTitle?: string },
): Promise<string> {
  const configId = leagueCompetitionConfigId('futsal');
  const startAt = new Date('2030-03-01T09:00:00Z');
  const teamMatch = await prisma.v1TeamMatch.create({
    data: {
      hostTeamId: axis.homeTeamId, approvedApplicantTeamId: axis.awayTeamId, createdByUserId: axis.ownerUserId, sportId: axis.sportId, regionId: axis.regionId,
      title: input.title, placeName: '잠실 보조구장', startAt, endAt: new Date(startAt.getTime() + 90 * 60_000), status: 'matched', deletedAt: input.deletedAt ?? null,
      competitionConfigVersionId: configId, leagueId: competition.league ? competition.id : null, tournamentId: competition.id,
    },
  });
  if (!competition.league) {
    const registrations = await prisma.v1TournamentRegistration.findMany({ where: { tournamentId: competition.id }, select: { id: true, teamId: true } });
    await prisma.v1TournamentMatchDetails.create({
      data: {
        teamMatchId: teamMatch.id, tournamentId: competition.id, round: 'group', fixtureNumber: input.number, legNumber: 1, displayTitle: input.displayTitle ?? null,
        homeRegistrationId: registrations.find((row) => row.teamId === axis.homeTeamId)!.id, awayRegistrationId: registrations.find((row) => row.teamId === axis.awayTeamId)!.id,
      },
    });
  }
  const game = await prisma.v1Game.create({ data: { teamMatchId: teamMatch.id, sourceType: 'TEAM_MATCH', competitionConfigVersionId: configId, state: 'SCHEDULED' } });
  await prisma.v1GameSide.create({ data: { gameId: game.id, sideKey: 'HOME', teamId: axis.homeTeamId, displayNameSnapshot: '홈' } });
  await prisma.v1GameSide.create({ data: { gameId: game.id, sideKey: 'AWAY', teamId: axis.awayTeamId, displayNameSnapshot: '원정' } });
  if (input.policy !== null) await prisma.v1GameVisibilityPolicy.create({ data: { gameId: game.id, mode: input.policy ?? 'OFFICIAL_ONLY' } });
  return teamMatch.id;
}

/** A team with one owner. Gives a test its own invite-link slot (see `seedInviteLink`). */
export async function seedTeam(
  prisma: PrismaClient,
  input: { sportId: string; regionId: string; ownerUserId: string; name: string; status?: 'active' | 'archived' },
): Promise<string> {
  const team = await prisma.v1Team.create({
    data: {
      sportId: input.sportId, regionId: input.regionId, ownerUserId: input.ownerUserId, memberCount: 1, name: input.name, status: input.status ?? 'active',
      memberships: { create: [{ userId: input.ownerUserId, role: 'owner' }] },
    },
  });
  return team.id;
}

/**
 * A team invite link and the token a member would paste. The unique index `v1_team_invite_links_active_team_key` allows
 * one row per team with `revokedAt` null, and an expired link still counts — reissuing revokes the old row first. So a
 * live or expired link needs a team of its own; only revoked rows can pile up on one team.
 */
export async function seedInviteLink(
  prisma: PrismaClient,
  input: { teamId: string; createdByUserId: string; expiresAt?: Date; revokedAt?: Date | null },
): Promise<{ id: string; token: string }> {
  const tokenSalt = newInviteLinkSalt();
  const token = deriveInviteLinkToken(tokenSalt);
  const link = await prisma.v1TeamInviteLink.create({
    data: {
      teamId: input.teamId, createdByUserId: input.createdByUserId, tokenSalt, tokenHash: hashInviteLinkToken(token),
      expiresAt: input.expiresAt ?? new Date(Date.now() + 7 * 86_400_000), revokedAt: input.revokedAt ?? null,
    },
  });
  return { id: link.id, token };
}

/** A user whose player card can be pasted. */
export async function seedPlayer(
  prisma: PrismaClient,
  input: { nickname: string; accountStatus?: 'active' | 'withdrawal_pending'; playerCardHidden?: boolean },
): Promise<string> {
  const user = await prisma.v1User.create({
    data: {
      id: randomUUID(), email: `${randomUUID()}@chat-share-link.invalid`, accountStatus: input.accountStatus ?? 'active', onboardingStatus: 'completed',
      profile: { create: { nickname: input.nickname, playerCardHidden: input.playerCardHidden ?? false } },
    },
  });
  return user.id;
}
