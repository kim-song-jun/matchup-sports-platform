/**
 * GET /chat/rooms unread counts are computed for the whole page at once.
 *
 * The fake evaluates the where clauses it receives (windows, OR, block filter), so a batched query that
 * drops a condition returns wrong counts here. Each room's expected count is also checked against the
 * previous per-room `count` where clause, evaluated by the same fake.
 */
import { Test } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { WebPushService } from '../notifications/web-push.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService, chatVisibleUserWhere } from './chat.service';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

type Row = Record<string, any>;

const me = { id: 'me', email: 'me@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const T0 = new Date('2026-12-01T00:00:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
// 'blocked' blocked me, so their messages are hidden from me.
const blocks = [{ blockerUserId: 'blocked', blockedUserId: 'me' }];

function senderVisible(senderUserId: string, condition: Row) {
  const made = condition.chatBlocksMade?.none?.blockedUserId;
  const received = condition.chatBlocksReceived?.none?.blockerUserId;
  if (made === undefined || received === undefined) throw new Error('fake prisma: unexpected senderUser filter');
  return !blocks.some((block) => (block.blockerUserId === senderUserId && block.blockedUserId === made)
    || (block.blockedUserId === senderUserId && block.blockerUserId === received));
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Row[]).some((branch) => matches(row, branch));
    if (key === 'senderUser') return senderVisible(row.senderUserId, condition as Row);
    const value = row[key];
    if (condition === null) return value === null;
    if (typeof condition === 'object' && !(condition instanceof Date)) {
      return Object.entries(condition as Row).every(([operator, argument]) => {
        if (operator === 'gte') return value >= argument;
        if (operator === 'gt') return value > argument;
        if (operator === 'not') return value !== argument;
        if (operator === 'in') return (argument as unknown[]).includes(value);
        throw new Error(`fake prisma: unsupported operator ${key}.${operator}`);
      });
    }
    return condition instanceof Date ? value?.getTime() === condition.getTime() : value === condition;
  });
}

type RoomSeed = { id: string; visibleFromAt: Date | null; lastReadMessageId?: string; messages: Array<[id: string, sender: string, minute: number, type?: string]> };

const SEEDS: Record<string, RoomSeed & { expected: number }> = {
  empty: { id: 'r-empty', visibleFromAt: T0, messages: [], expected: 0 },
  allRead: { id: 'r-all-read', visibleFromAt: T0, lastReadMessageId: 'a2', messages: [['a1', 'other', 1], ['a2', 'other', 2]], expected: 0 },
  someUnread: {
    id: 'r-some-unread', visibleFromAt: T0, lastReadMessageId: 's1',
    messages: [['s1', 'other', 1], ['s2', 'other', 2], ['s3', 'me', 3], ['s4', 'other', 4], ['s5', 'other', 5, 'system']],
    expected: 2,
  },
  ownOnly: { id: 'r-own-only', visibleFromAt: T0, messages: [['o1', 'me', 1], ['o2', 'me', 2]], expected: 0 },
  neverRead: { id: 'r-never-read', visibleFromAt: at(10), messages: [['n0', 'other', 5], ['n1', 'other', 11], ['n2', 'other', 12]], expected: 2 },
  blockedSender: { id: 'r-blocked', visibleFromAt: T0, messages: [['b1', 'blocked', 1], ['b2', 'other', 2]], expected: 1 },
  notVisible: { id: 'r-not-visible', visibleFromAt: null, messages: [['v1', 'other', 1]], expected: 0 },
  missingLastRead: { id: 'r-missing-read', visibleFromAt: T0, lastReadMessageId: 'gone', messages: [['g1', 'other', 1]], expected: 1 },
};

function chatWorld(seeds: Array<RoomSeed>) {
  const messages: Row[] = seeds.flatMap((seed) => seed.messages.map(([id, sender, minute, type]) => ({
    id, chatRoomId: seed.id, senderUserId: sender, body: `body ${id}`, status: 'sent', messageType: type ?? 'text', sentAt: at(minute),
  })));
  const rooms = seeds.map((seed, index) => {
    const mine = messages.filter((message) => message.chatRoomId === seed.id);
    return {
      id: seed.id, status: 'active', matchId: null, teamId: `team-${seed.id}`, teamMatchId: null, teamContactId: null,
      createdAt: at(-index), lastMessageAt: mine.length ? mine[mine.length - 1].sentAt : null,
      match: null, team: { id: `team-${seed.id}`, name: seed.id }, teamMatch: null, teamContact: null,
      participants: [{
        id: `p-${seed.id}`, chatRoomId: seed.id, userId: me.id, status: 'active', pinnedAt: null, mutedUntil: null,
        lastReadMessageId: seed.lastReadMessageId ?? null, visibleFromAt: seed.visibleFromAt, user: { id: me.id, profile: null },
      }],
    };
  });
  const prisma: Row = {
    v1ChatRoom: {
      // One keyset page read; ordering and cursors are covered in chat.service.rooms-entitlement.spec.ts.
      findMany: jest.fn(async (args: Row) => rooms.slice(0, args.take)),
      updateMany: jest.fn(),
    },
    v1TeamContact: { updateMany: jest.fn() },
    // Last-message SQL (tested against PostgreSQL in test/chat): newest message since visibleFromAt from a visible sender.
    $queryRaw: jest.fn(async (_sql: TemplateStringsArray, viewerUserId: string, roomIds: string[]) => seeds
      .filter((seed) => roomIds.includes(seed.id) && seed.visibleFromAt)
      .flatMap((seed) => {
        const last = messages
          .filter((message) => message.chatRoomId === seed.id && message.sentAt >= seed.visibleFromAt!
            && !blocks.some((block) => [block.blockerUserId, block.blockedUserId].sort().join() === [message.senderUserId, viewerUserId].sort().join()))
          .sort((a, b) => b.sentAt - a.sentAt)[0];
        return last ? [{ chatRoomId: seed.id, id: last.id, body: last.body, sentAt: last.sentAt }] : [];
      })),
    v1ChatMessage: {
      findMany: jest.fn(async ({ where }: { where: Row }) => messages.filter((row) => matches(row, where))),
      findUnique: jest.fn(async ({ where }: { where: Row }) => messages.find((row) => row.id === where.id) ?? null),
      count: jest.fn(async ({ where }: { where: Row }) => messages.filter((row) => matches(row, where)).length),
      groupBy: jest.fn(async ({ by, where }: { by: string[]; where: Row }) => {
        expect(by).toEqual(['chatRoomId']);
        const counts = new Map<string, number>();
        for (const row of messages.filter((message) => matches(message, where))) counts.set(row.chatRoomId, (counts.get(row.chatRoomId) ?? 0) + 1);
        return [...counts].map(([chatRoomId, all]) => ({ chatRoomId, _count: { _all: all } }));
      }),
    },
  };
  return { prisma, messages, rooms };
}

/** The where clause the list used per room before batching, evaluated by the same fake. */
function previousPerRoomUnread(messages: Row[], seed: RoomSeed) {
  const lastRead = seed.lastReadMessageId ? messages.find((message) => message.id === seed.lastReadMessageId) : undefined;
  const where = {
    chatRoomId: seed.id,
    status: 'sent',
    messageType: { not: 'system' },
    senderUserId: { not: me.id },
    senderUser: chatVisibleUserWhere(me.id),
    ...(seed.visibleFromAt ? { sentAt: { gte: seed.visibleFromAt, ...(lastRead ? { gt: lastRead.sentAt } : {}) } } : { id: '__never__' }),
  };
  return messages.filter((message) => matches(message, where)).length;
}

function prismaCalls(prisma: Row) {
  return Object.values(prisma).flatMap((model) => (typeof model === 'function' ? [model] : Object.values(model as Row)))
    .reduce((sum, fn) => sum + (fn as jest.Mock).mock.calls.length, 0);
}

async function serviceFor(prisma: Row) {
  const module = await Test.createTestingModule({
    providers: [
      ChatService,
      ShareCardResolver,
      ShareCardOverlay,
      { provide: PrismaService, useValue: prisma },
      { provide: RealtimeGateway, useValue: {} },
      { provide: WebPushService, useValue: {} },
      { provide: getLoggerToken(ChatService.name), useValue: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } },
    ],
  }).compile();
  return module.get(ChatService);
}

describe('ChatService.rooms — batched unread counts', () => {
  it('returns the same unread count per room as the previous per-room count query', async () => {
    const seeds = Object.values(SEEDS);
    const { prisma, messages } = chatWorld(seeds);
    const service = await serviceFor(prisma);

    const result = await service.rooms(me, { limit: 50 });

    const unread = Object.fromEntries(result.items.map((item) => [item.roomId, item.unreadCount]));
    for (const seed of seeds) {
      expect({ room: seed.id, unread: unread[seed.id] }).toEqual({ room: seed.id, unread: seed.expected });
      expect(previousPerRoomUnread(messages, seed)).toBe(seed.expected);
    }
    expect(result.items.find((item) => item.roomId === SEEDS.someUnread.id)?.lastMessage).toMatchObject({ messageId: 's5' });
    expect(result.items.find((item) => item.roomId === SEEDS.notVisible.id)?.lastMessage).toBeNull();
    // GET is read-only.
    expect(prisma.v1ChatRoom.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1TeamContact.updateMany).not.toHaveBeenCalled();
  });

  it('runs the same number of queries for one room as for a full page', async () => {
    const one = chatWorld([SEEDS.someUnread]);
    await (await serviceFor(one.prisma)).rooms(me, { limit: 50 });
    const many = chatWorld(Object.values(SEEDS));
    await (await serviceFor(many.prisma)).rooms(me, { limit: 50 });

    expect(prismaCalls(many.prisma)).toBe(prismaCalls(one.prisma));
    expect(many.prisma.v1ChatMessage.groupBy).toHaveBeenCalledTimes(1);
    expect(many.prisma.v1ChatMessage.count).not.toHaveBeenCalled();
    expect(many.prisma.v1ChatMessage.findUnique).not.toHaveBeenCalled();
  });
});
