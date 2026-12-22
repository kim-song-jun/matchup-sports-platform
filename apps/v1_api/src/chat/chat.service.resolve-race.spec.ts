/**
 * The page-entry resolve and the chat button can run at once on a room that does not exist yet. The fake enforces the
 * unique keys like PostgreSQL does and yields between every read and write, so a read-then-create loses the race.
 */
import { Test } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService } from './chat.service';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

type Row = Record<string, any>;

const viewer = { id: 'viewer', email: null, accountStatus: 'active' as const, onboardingStatus: 'completed' as const };

function table(keys: (row: Row) => string) {
  const rows: Row[] = [];
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const insert = (data: Row) => {
    if (rows.some((row) => keys(row) === keys(data))) return false;
    rows.push({ id: `row-${rows.length + 1}`, createdAt: new Date(), ...data });
    return true;
  };
  return {
    rows,
    model: (find: (where: Row) => (row: Row) => boolean) => ({
      findUnique: jest.fn(async ({ where }: { where: Row }) => { const found = rows.find(find(where)); await tick(); return found ?? null; }),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: Row }) => rows.find(find(where))!),
      create: jest.fn(async ({ data }: { data: Row }) => {
        await tick();
        if (!insert(data)) throw new Error('Unique constraint failed');
        return rows[rows.length - 1];
      }),
      createMany: jest.fn(async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) => {
        await tick();
        let count = 0;
        for (const row of data) {
          if (insert(row)) count += 1;
          else if (!skipDuplicates) throw new Error('Unique constraint failed');
        }
        return { count };
      }),
      updateMany: jest.fn(async () => ({ count: 0 })),
      update: jest.fn(),
    }),
  };
}

describe('ChatService.resolve — two first opens at once', () => {
  it.each(['match', 'team', 'team_match', 'team_contact'] as const)('both succeed with one %s room and one participant row', async (targetType) => {
    const rooms = table((row) => `${row.matchId}|${row.teamId}|${row.teamMatchId}|${row.teamContactId}`);
    const participants = table((row) => `${row.chatRoomId}|${row.userId}`);
    const prisma: Row = {
      v1ChatRoom: rooms.model((where) => (row) => Object.entries(where).every(([key, value]) => row[key] === value)),
      v1ChatRoomParticipant: participants.model((where) => (row) =>
        row.chatRoomId === where.chatRoomId_userId.chatRoomId && row.userId === where.chatRoomId_userId.userId),
      v1Match: { findFirst: jest.fn(async () => ({ status: 'recruiting', hostUserId: 'host', participants: [{ userId: viewer.id, role: 'participant', status: 'active' }] })) },
      v1TeamMembership: { findFirst: jest.fn(async () => ({ id: 'membership' })), findMany: jest.fn(async () => [{ userId: viewer.id }]) },
      v1TeamMatch: { findFirst: jest.fn(async () => ({ hostTeamId: 'team-h', approvedApplicantTeamId: 'team-a', platformManaged: false, createdByUserId: null })) },
      v1TeamContact: { findFirst: jest.fn(async () => ({ fromTeamId: 'team-h', toTeamId: 'team-a' })) },
    };
    const module = await Test.createTestingModule({
      providers: [
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: {} },
        { provide: getLoggerToken(ChatService.name), useValue: {} },
      ],
    }).compile();
    const service = module.get(ChatService);

    const opened = await Promise.all([1, 2].map(() => service.resolve(viewer, { targetType, targetId: 'target-1' })));

    expect(rooms.rows).toHaveLength(1);
    expect(opened.map((result) => result.roomId)).toEqual([rooms.rows[0].id, rooms.rows[0].id]);
    // Only the call that inserted the room reports having created it.
    expect(opened.map((result) => result.created).sort()).toEqual([false, true]);
    expect(participants.rows).toEqual([expect.objectContaining({ chatRoomId: rooms.rows[0].id, userId: viewer.id, status: 'active' })]);
  });
});
