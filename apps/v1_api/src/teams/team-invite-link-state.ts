import type { Prisma, V1TeamInviteLink } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { hashInviteLinkToken, isWellFormedInviteLinkToken } from './team-invite-link-token';

/** 재발급으로 밀려난 링크(만료 전에 revokedAt)와 시간이 지난 링크를 가른다 — 안내 문구가 다르다. */
export function inviteLinkStatus(link: Pick<V1TeamInviteLink, 'expiresAt' | 'revokedAt'>, now: Date) {
  if (link.revokedAt !== null && link.revokedAt < link.expiresAt) return 'revoked' as const;
  return link.expiresAt <= now ? ('expired' as const) : ('active' as const);
}

export type InviteLinkState = 'active' | 'expired' | 'revoked' | 'team_inactive';

/** 해체된 팀이 먼저다 — 해체가 링크도 무효로 만들지만 "새 링크가 만들어졌다"는 안내는 틀린 말이다. */
export function inviteLinkState(
  link: Pick<V1TeamInviteLink, 'expiresAt' | 'revokedAt'> & { team: { status: string; deletedAt: Date | null } },
  now: Date,
): InviteLinkState {
  if (link.team.status !== 'active' || link.team.deletedAt !== null) return 'team_inactive';
  return inviteLinkStatus(link, now);
}

const INVITE_LINK_INCLUDE = {
  team: {
    select: {
      id: true,
      name: true,
      status: true,
      deletedAt: true,
      sport: { select: { name: true, code: true } },
      region: { select: { name: true, parent: { select: { name: true } } } },
      profile: { select: { logoUrl: true } },
    },
  },
} satisfies Prisma.V1TeamInviteLinkInclude;

export type InviteLinkWithTeam = Prisma.V1TeamInviteLinkGetPayload<{ include: typeof INVITE_LINK_INCLUDE }>;

/** The link behind a pasted token, with its team. A token of the wrong shape never reaches the database. */
export async function findInviteLinkByToken(db: Pick<PrismaService, 'v1TeamInviteLink'>, token: string): Promise<InviteLinkWithTeam | null> {
  if (!isWellFormedInviteLinkToken(token)) return null;
  return db.v1TeamInviteLink.findUnique({ where: { tokenHash: hashInviteLinkToken(token) }, include: INVITE_LINK_INCLUDE });
}
