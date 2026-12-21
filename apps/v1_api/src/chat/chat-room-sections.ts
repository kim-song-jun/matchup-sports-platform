import type { Prisma } from '@prisma/client';

/** The two groups of the room list: rooms still in play, and match rooms that are over and have gone quiet. */
export type ChatListSection = 'active' | 'ended';

/** A match room is "ended" only after nobody has written for this long, so post-game talk stays on top. */
export const ENDED_ROOM_QUIET_MS = 3 * 24 * 60 * 60 * 1000;

/** A cancelled personal match keeps its room listed; a cancelled team match does not (see `teamMatchChatEntitlementWhere`). */
const ENDED_PERSONAL_MATCH_STATUSES = ['completed', 'cancelled'] as const;

/**
 * Rooms for the list's collapsed "ended matches" group: a completed or cancelled personal match, or a completed team
 * match, with no message newer than {@link ENDED_ROOM_QUIET_MS} (a room that never had one counts from its creation),
 * and not pinned by this viewer.
 *
 * Every branch is true or false for every row, never NULL, so `NOT` of it in {@link chatListSectionWhere} is the exact
 * complement in SQL: a room is in exactly one section.
 */
function endedMatchRoomWhere(userId: string, now: Date): Prisma.V1ChatRoomWhereInput {
  const quietBefore = new Date(now.getTime() - ENDED_ROOM_QUIET_MS);
  return {
    AND: [
      {
        OR: [
          { matchId: { not: null }, match: { is: { status: { in: [...ENDED_PERSONAL_MATCH_STATUSES] } } } },
          { teamMatchId: { not: null }, teamMatch: { is: { status: 'completed' } } },
        ],
      },
      {
        OR: [
          { lastMessageAt: { not: null, lt: quietBefore } },
          { lastMessageAt: null, createdAt: { lt: quietBefore } },
        ],
      },
      // A pin is an explicit "keep this where I can see it": it outranks the automatic grouping.
      { participants: { none: { userId, pinnedAt: { not: null } } } },
    ],
  };
}

/** The rooms of one list section for this viewer; `now` must be the same instant for both sections of a request. */
export function chatListSectionWhere(section: ChatListSection, userId: string, now: Date): Prisma.V1ChatRoomWhereInput {
  const ended = endedMatchRoomWhere(userId, now);
  return section === 'ended' ? ended : { NOT: ended };
}
