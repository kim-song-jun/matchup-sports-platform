/**
 * A message's unread number counts only people who would still receive the room's messages. The fake evaluates the
 * entitlement filter against memberships, so dropping the filter — or passing a room without its team ids — changes
 * the counts.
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
const sentAt = new Date('2026-12-01T09:00:00Z');
const enteredAt = new Date('2026-11-01T00:00:00Z');

describe('ChatService.messages — who is still counted as not having read', () => {
  const savedSecret = process.env.V1_SESSION_SECRET;
  beforeAll(() => { process.env.V1_SESSION_SECRET = 'x'.repeat(48); });
  afterAll(() => {
    if (savedSecret === undefined) delete process.env.V1_SESSION_SECRET;
    else process.env.V1_SESSION_SECRET = savedSecret;
  });

  async function contactWorld() {
    const memberships = [
      { userId: viewer.id, teamId: 'team-from', role: 'owner', status: 'active' },
      { userId: 'still-manager', teamId: 'team-to', role: 'manager', status: 'active' },
      { userId: 'demoted', teamId: 'team-to', role: 'member', status: 'active' },
    ];
    const participants = memberships.map((membership) => membership.userId);
    const room = {
      id: 'room-1', status: 'active', matchId: null, teamId: null, teamMatchId: null, teamContactId: 'contact-1',
      createdAt: enteredAt, teamMatch: null,
      participants: [{ id: 'p-viewer', userId: viewer.id, status: 'active', visibleFromAt: enteredAt }],
    };
    const mine = {
      id: 'm-1', chatRoomId: room.id, senderUserId: viewer.id, body: '안녕하세요', status: 'sent', messageType: 'text',
      systemEventType: null, sentAt, clientMessageId: null, shareCard: null, attachmentAsset: null,
      senderUser: { id: viewer.id, profile: null },
    };
    const theirs = { ...mine, id: 'm-2', senderUserId: 'still-manager', sentAt: new Date(sentAt.getTime() + 1000), senderUser: { id: 'still-manager', profile: null } };
    const findEntitled = jest.fn(async ({ where }: { where: Row }) => {
      const { some } = where.AND[0].user.teamMemberships;
      return participants
        .filter((userId) => memberships.some((m) => m.userId === userId && some.teamId.in.includes(m.teamId)
          && m.status === some.status && some.role.in.includes(m.role)))
        .map((userId) => ({ userId }));
    });
    const prisma: Row = {
      v1ChatRoom: { findFirst: jest.fn(async () => room) },
      v1TeamContact: { findFirst: jest.fn(async () => ({ fromTeamId: 'team-from', toTeamId: 'team-to' })) },
      v1TeamMembership: { findFirst: jest.fn(async () => ({ id: 'membership' })) },
      v1ChatUserBlock: { findMany: jest.fn(async () => []) },
      v1ChatMessage: {
        findMany: jest.fn(async ({ where }: { where: Row }) => {
          if (where.id?.in) return [mine, theirs].filter((message) => where.id.in.includes(message.id));
          return where.senderUserId ? [mine] : [theirs];
        }),
      },
      v1ChatRoomParticipant: { findMany: findEntitled },
      // chatMessageReaders: every active participant row, entitled or not. Nobody has read anything.
      $queryRaw: jest.fn(async () => participants.map((userId) => ({ userId, visibleFromAt: enteredAt, lastReadAt: null, blockedWith: [] }))),
    };
    const module = await Test.createTestingModule({
      providers: [
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: {} },
        { provide: getLoggerToken(ChatService.name), useValue: { warn: jest.fn() } },
      ],
    }).compile();
    return { service: module.get(ChatService), findEntitled };
  }

  it('drops a demoted manager from a message\'s count and keeps the manager who can still read it', async () => {
    const { service, findEntitled } = await contactWorld();

    const page = await service.messages(viewer, 'room-1', { limit: 30 });

    // still-manager sent it, so only the viewer is left; the demoted participant row is not a reader.
    expect(page.items.map((item) => [item.messageId, item.unreadCount])).toEqual([['m-2', 1]]);
    expect(findEntitled).toHaveBeenCalledTimes(1);
  });

  it('applies the same rule to receipts, reading the entitlement once for the whole request', async () => {
    const { service, findEntitled } = await contactWorld();

    const page = await service.messages(viewer, 'room-1', { direction: 'after', cursor: 'm-2', receiptsFrom: 'm-1', limit: 30 });

    expect(page.receipts).toEqual([{ messageId: 'm-1', unreadCount: 1 }]);
    expect(findEntitled).toHaveBeenCalledTimes(1);
  });
});
