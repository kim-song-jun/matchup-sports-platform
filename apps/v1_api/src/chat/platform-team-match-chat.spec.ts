import type { Prisma } from '@prisma/client';
import { ensurePlatformTeamMatchChat } from './platform-team-match-chat';

type Row = Record<string, any>;

const PINNED = new Date('2026-10-12T00:00:00.000Z');
const MUTED = new Date('2999-01-01T00:00:00.000Z');

describe('ensurePlatformTeamMatchChat — operator seat', () => {
  let participants: Row[];
  let tx: Row;

  const row = (chatRoomId: string, userId: string) => participants.find((p) => p.chatRoomId === chatRoomId && p.userId === userId)!;

  beforeEach(() => {
    participants = [
      { chatRoomId: 'room-1', userId: 'operator', status: 'left', leftAt: PINNED, pinnedAt: PINNED, mutedUntil: MUTED },
      { chatRoomId: 'room-1', userId: 'left-manager', status: 'left', leftAt: PINNED, pinnedAt: PINNED, mutedUntil: MUTED },
      { chatRoomId: 'room-1', userId: 'active-manager', status: 'active', leftAt: null, pinnedAt: PINNED, mutedUntil: MUTED },
      { chatRoomId: 'room-2', userId: 'operator', status: 'left', leftAt: PINNED, pinnedAt: PINNED, mutedUntil: MUTED },
    ];
    tx = {
      v1TeamMatch: {
        findUniqueOrThrow: jest.fn(async () => ({ platformManaged: true, createdByUserId: 'operator', hostTeamId: 'team-1', approvedApplicantTeamId: null, deletedAt: null })),
      },
      v1ChatRoom: { upsert: jest.fn(async () => ({ id: 'room-1', createdAt: PINNED })) },
      v1TeamMembership: { findMany: jest.fn(async () => [{ userId: 'left-manager' }, { userId: 'active-manager' }]) },
      v1AdminUser: { findFirst: jest.fn(async () => ({ userId: 'operator' })) },
      v1ChatRoomParticipant: {
        createMany: jest.fn(async () => ({ count: 0 })),
        updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
          const hit = participants.filter((p) => p.chatRoomId === where.chatRoomId && p.userId === where.userId && p.status === where.status);
          hit.forEach((p) => Object.assign(p, data));
          return { count: hit.length };
        }),
      },
    };
  });

  it('seats the operator again on a left row without the pin and mute of the earlier stay; no other row changes', async () => {
    await ensurePlatformTeamMatchChat(tx as unknown as Prisma.TransactionClient, 'team-match-1');

    expect(row('room-1', 'operator')).toMatchObject({ status: 'active', leftAt: null, pinnedAt: null, mutedUntil: null });
    expect(row('room-1', 'left-manager')).toMatchObject({ status: 'left', pinnedAt: PINNED, mutedUntil: MUTED });
    expect(row('room-1', 'active-manager')).toMatchObject({ status: 'active', pinnedAt: PINNED, mutedUntil: MUTED });
    expect(row('room-2', 'operator')).toMatchObject({ status: 'left', pinnedAt: PINNED, mutedUntil: MUTED });
  });
});
