import type { Prisma, V1TeamInviteLink } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { hashInviteLinkToken, isWellFormedInviteLinkToken } from './team-invite-link-token';

/**
 * 재발급으로 밀려난 링크와 시간이 지난 링크를 가른다 — 안내 문구가 다르다.
 * `expiresAt` 이 null 이면 만료 없는 링크다(지금 만드는 링크는 전부). 날짜가 든 행은 만료를 없애기 전의 옛 기록이라
 * 그 시점의 판정(만료 전에 밀려났으면 revoked, 지나서 밀려났거나 지났으면 expired)을 그대로 지킨다.
 */
export function inviteLinkStatus(link: Pick<V1TeamInviteLink, 'expiresAt' | 'revokedAt'>, now: Date) {
  if (link.revokedAt !== null) {
    return link.expiresAt !== null && link.revokedAt >= link.expiresAt ? ('expired' as const) : ('revoked' as const);
  }
  return link.expiresAt !== null && link.expiresAt <= now ? ('expired' as const) : ('active' as const);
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
