/**
 * Opening a room whose first message page is empty for the viewer (every message comes from a sender they blocked, or sits
 * before their visibility boundary) has no message id to mark read, so the room's bell rows used to stay unread for good.
 * The notification table is stateful so the read is checked by who and what it touched: the viewer's rows for this room
 * go; the other member's rows and the viewer's rows for another room stay. The read happens under the room lock that
 * `sendMessage` takes and only if nothing became visible meanwhile, so a send in flight during the page read keeps its row.
 */
import { Test } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService } from './chat.service';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

type Row = Record<string, any>;

const viewer = { id: 'viewer', email: 'viewer@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const requester = 'requester';
const ROOM = 'contact-room';
const OTHER_ROOM = 'other-room';
const LONG_AGO = new Date('2026-01-01T00:00:00.000Z');
const committedDuringRead = { id: 'in-flight' };

describe('ChatService.messages — nothing visible to read', () => {
  const savedSecret = process.env.V1_SESSION_SECRET;
  beforeAll(() => { process.env.V1_SESSION_SECRET = 'x'.repeat(48); });
  afterAll(() => {
    if (savedSecret === undefined) delete process.env.V1_SESSION_SECRET;
    else process.env.V1_SESSION_SECRET = savedSecret;
  });

  let service: ChatService;
  let notifications: Row[];
  let visibleMessages: Row[];
  let visibleAfterLock: Row | null;
  let lockStatements: string[];
  const realtimeGateway = { emitToUser: jest.fn() };

  const bell = (recipientUserId: string, targetId: string, extra: Row = {}): Row => ({
    id: `n-${notifications.length + 1}`, recipientUserId, targetType: 'chat', targetId, readAt: null, createdAt: LONG_AGO, ...extra,
  });
  const unread = () => notifications.filter((row) => !row.readAt).map((row) => row.id).sort();

  beforeEach(async () => {
    notifications = [];
    visibleMessages = [];
    visibleAfterLock = null;
    lockStatements = [];
    realtimeGateway.emitToUser.mockClear();
    const room = {
      id: ROOM, status: 'active', matchId: null, teamId: null, teamMatchId: null, teamContactId: 'contact-1', createdAt: LONG_AGO,
      teamMatch: null,
      participants: [{ id: 'p-viewer', userId: viewer.id, status: 'active', visibleFromAt: LONG_AGO }],
    };
    const prisma: Row = {
      v1ChatRoom: { findFirst: jest.fn(async () => room) },
      v1TeamContact: { findFirst: jest.fn(async () => ({ fromTeamId: 'team-from', toTeamId: 'team-to' })) },
      v1TeamMembership: { findFirst: jest.fn(async () => ({ id: 'membership' })) },
      v1ChatUserBlock: { findMany: jest.fn(async () => []) },
      v1ChatRoomParticipant: { findMany: jest.fn(async () => [{ userId: viewer.id }]) },
      v1ChatMessage: { findMany: jest.fn(async () => visibleMessages), findFirst: jest.fn(async () => visibleAfterLock) },
      $queryRaw: jest.fn(async (strings: TemplateStringsArray) => { lockStatements.push(strings.join('?')); return []; }),
      $transaction: jest.fn(async (run: (tx: Row) => Promise<unknown>) => run(prisma)),
      v1Notification: {
        updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
          const rows = notifications.filter((row) => row.recipientUserId === where.recipientUserId && row.targetType === where.targetType
            && row.targetId === where.targetId && row.readAt === where.readAt);
          for (const row of rows) Object.assign(row, data);
          return { count: rows.length };
        }),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: realtimeGateway },
        { provide: getLoggerToken(ChatService.name), useValue: { warn: jest.fn() } },
      ],
    }).compile();
    service = module.get(ChatService);
  });

  it('reads the viewer\'s notifications for the room it opened under the room lock — not another member\'s or another room\'s', async () => {
    notifications.push(
      bell(viewer.id, ROOM, { id: 'viewer-contact-row' }),
      bell(viewer.id, ROOM, { id: 'viewer-old-chat-row' }),
      bell('someone-else', ROOM, { id: 'other-member-row' }),
      bell(viewer.id, OTHER_ROOM, { id: 'viewer-other-room-row' }),
    );

    const page = await service.messages(viewer, ROOM, { limit: 30 });

    expect(page.items).toEqual([]);
    expect(unread()).toEqual(['other-member-row', 'viewer-other-room-row']);
    expect(realtimeGateway.emitToUser).toHaveBeenCalledWith(viewer.id, 'notification:read', { targetType: 'chat', targetId: ROOM, count: 2 });
    expect(lockStatements).toEqual(['SELECT id FROM v1_chat_rooms WHERE id = ? FOR UPDATE']);
  });

  it('keeps the rows when a send that was in flight during the page read left a message visible once its lock released', async () => {
    visibleAfterLock = committedDuringRead;
    notifications.push(bell(viewer.id, ROOM, { id: 'viewer-contact-row' }));

    const page = await service.messages(viewer, ROOM, { limit: 30 });

    expect(page.items).toEqual([]);
    expect(unread()).toEqual(['viewer-contact-row']);
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
  });

  it('leaves the bell alone when the page shows messages — the read marker reads them then', async () => {
    visibleMessages = [{
      id: 'm-1', chatRoomId: ROOM, senderUserId: requester, body: '안녕하세요', status: 'sent', messageType: 'text', systemEventType: null,
      sentAt: LONG_AGO, clientMessageId: null, shareCard: null, attachmentAsset: null,
      senderUser: { id: requester, profile: { nickname: '요청자', displayName: null, profileImageUrl: null } },
    }];
    notifications.push(bell(viewer.id, ROOM, { id: 'viewer-contact-row' }));

    const page = await service.messages(viewer, ROOM, { limit: 30 });

    expect(page.items).toHaveLength(1);
    expect(unread()).toEqual(['viewer-contact-row']);
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
  });

  it('leaves the bell alone for an empty older page — only the first page of a room open counts as opening it', async () => {
    notifications.push(bell(viewer.id, ROOM, { id: 'viewer-contact-row' }));

    const page = await service.messages(viewer, ROOM, { limit: 30, cursor: 'm-0' });

    expect(page.items).toEqual([]);
    expect(unread()).toEqual(['viewer-contact-row']);
    expect(realtimeGateway.emitToUser).not.toHaveBeenCalled();
  });
});
