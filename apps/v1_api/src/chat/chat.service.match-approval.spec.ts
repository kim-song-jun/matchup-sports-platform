/**
 * Approving a personal-match participant is always a new stay in the room. A participant who cancelled and is approved again
 * still has their old chat row (cancelling never touches it), so the approval itself must start the row clean. The participant
 * table is stateful so the result is read from the rows: the re-approved member's pin, mute and read marker go, while another
 * member of the same room and the same member's row in another room keep theirs.
 */
import { Test } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService } from './chat.service';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';

type Row = Record<string, any>;

const ROOM_CREATED_AT = new Date('2026-10-11T00:00:00.000Z');
const PINNED = new Date('2026-10-12T00:00:00.000Z');
const MUTED = new Date('2999-01-01T00:00:00.000Z');
const APPROVED_AT = new Date('2026-10-20T00:00:00.000Z');

describe('ChatService.joinMatchChatOnApproval — re-approval', () => {
  let service: ChatService;
  let participants: Row[];
  let tx: Row;

  const settings = () => ({ pinnedAt: PINNED, mutedUntil: MUTED, lastReadMessageId: 'old-read', visibleFromAt: ROOM_CREATED_AT, status: 'active', leftAt: null });
  const row = (chatRoomId: string, userId: string) => participants.find((p) => p.chatRoomId === chatRoomId && p.userId === userId)!;

  beforeEach(async () => {
    participants = [
      { id: 'p-host', chatRoomId: 'room-1', userId: 'host', ...settings() },
      { id: 'p-member', chatRoomId: 'room-1', userId: 'member', ...settings() },
      { id: 'p-other-member', chatRoomId: 'room-1', userId: 'other-member', ...settings() },
      { id: 'p-member-elsewhere', chatRoomId: 'room-2', userId: 'member', ...settings() },
    ];
    tx = {
      v1ChatRoom: {
        upsert: jest.fn(async () => ({ id: 'room-1', createdAt: ROOM_CREATED_AT })),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      v1ChatRoomParticipant: {
        findUnique: jest.fn(async ({ where }: { where: Row }) => participants.find(
          (p) => p.chatRoomId === where.chatRoomId_userId.chatRoomId && p.userId === where.chatRoomId_userId.userId,
        ) ?? null),
        update: jest.fn(async () => ({})),
        create: jest.fn(async () => ({})),
        upsert: jest.fn(async ({ where, update, create }: { where: Row; update: Row; create: Row }) => {
          const target = participants.find((p) => p.chatRoomId === where.chatRoomId_userId.chatRoomId && p.userId === where.chatRoomId_userId.userId);
          if (target) Object.assign(target, update);
          else participants.push({ id: `p-${participants.length}`, pinnedAt: null, mutedUntil: null, ...create });
          return target;
        }),
      },
      v1User: { findUnique: jest.fn(async () => ({ profile: { nickname: '참가자', displayName: null } })) },
      v1ChatMessage: { create: jest.fn(async ({ data }: { data: Row }) => ({ id: 'joined-line', body: data.body, sentAt: data.sentAt })) },
      $queryRaw: jest.fn(async () => [{ lastMessageAt: null }]),
    };
    const module = await Test.createTestingModule({
      providers: [
        ChatService,
        ShareCardResolver,
        ShareCardOverlay,
        { provide: PrismaService, useValue: tx },
        { provide: RealtimeGateway, useValue: { emitToUser: jest.fn() } },
        { provide: getLoggerToken(ChatService.name), useValue: { warn: jest.fn() } },
      ],
    }).compile();
    service = module.get(ChatService);
  });

  const approve = (userId: string) => service.joinMatchChatOnApproval(
    tx as Parameters<ChatService['joinMatchChatOnApproval']>[0],
    { matchId: 'match-1', hostUserId: 'host', userId, approvedAt: APPROVED_AT },
  );

  it('starts the re-approved member\'s row clean; the host, another member and the member\'s other room are untouched', async () => {
    await approve('member');

    expect(row('room-1', 'member')).toMatchObject({
      status: 'active', pinnedAt: null, mutedUntil: null, lastReadMessageId: null, visibleFromAt: APPROVED_AT,
    });
    for (const untouched of [row('room-1', 'host'), row('room-1', 'other-member'), row('room-2', 'member')]) {
      expect(untouched).toMatchObject({ pinnedAt: PINNED, mutedUntil: MUTED, lastReadMessageId: 'old-read' });
    }
  });

  it('a first approval creates a row without a pin or mute', async () => {
    await approve('newcomer');

    expect(row('room-1', 'newcomer')).toMatchObject({ status: 'active', pinnedAt: null, mutedUntil: null, visibleFromAt: APPROVED_AT });
  });
});
