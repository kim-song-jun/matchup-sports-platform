import { INQUIRY_SLACK_NOTIFICATION_TYPE } from '../inquiries/inquiry-slack-notifier';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, V1ChatMessage, V1ChatRoomStatus, V1ChatSystemEventType } from '@prisma/client';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { V1AuthUser } from '../auth/v1-auth-user';
import { maskUrlSecrets } from '../common/logging/mask-url-secrets';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  currentChatEntitlementWhere, currentChatRecipientEntitlementWhere, MatchChatSendBlock, matchChatReadableWhere,
  matchChatSendBlock, matchChatHistoryParticipantWhere, teamMatchChatEntitlementWhere,
} from './chat-entitlement';
import { enrollTeamMatchChatMembers, TeamMatchChatSource } from './platform-team-match-chat';
import { moveReadMarker, readRoomChatNotifications, recordChatNotifications } from './chat-notification-delivery';
import { MEMBERSHIP_SETTINGS_CLEARED } from './chat-participant-settings';
import { chatMessageReaders, chatRoomLastMessages, ChatMessageReader, ChatRoomLastMessage } from './chat-room-reads';
import { chatListSectionWhere, ChatListSection } from './chat-room-sections';
import { chatSafetyVersion } from './chat-safety-version';
import { ENDED_CONTACT_STATUSES } from '../team-contacts/contact-room-archive';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver, ShareTargetRejected } from './share-cards/share-card.resolve';
import { linkShareNotificationText, parseShareCard, shareMessageBody, shareNotificationText, snapshotShareCardView, visibleMessageText } from './share-cards/share-card.snapshot';
import type { ChatShareCardView, StoredShareCard } from './share-cards/share-card.types';
import { configuredShareLinkOrigins, parseFirstTeameetLink } from './share-cards/share-link.parser';
import {
  ChatShareTargetDto,
  ReportChatMessageDto,
  ChatMessagesQueryDto,
  ChatRoomsQueryDto,
  LeaveChatRoomDto,
  ResolveChatRoomDto,
  SendChatMessageDto,
  UpdateMyChatRoomDto,
} from './dto/chat.dto';

/** 시스템 줄의 chat:message 페이로드 — 텍스트 메시지 페이로드에 종류 두 칸을 더한다. */
export type ChatSystemLine = {
  messageId: string;
  roomId: string;
  content: string;
  status: 'sent';
  sentAt: Date;
  senderUserId: string;
  messageType: 'system';
  systemEventType: V1ChatSystemEventType | null;
};

/** 입장·퇴장 줄은 event 로 본문을 만들고, 그 밖의 줄(컨택 응답 등)은 enum 을 늘리지 않고 event=null + 호출자 본문을 쓴다. */
export type ChatSystemLineInput = { chatRoomId: string; userId: string; at: Date; backdated?: boolean } & (
  | { event: V1ChatSystemEventType; displayName?: string }
  | { event: null; body: string }
);

type ChatRecipientRoom = Parameters<typeof currentChatRecipientEntitlementWhere>[0] & { id: string };

/** Pins the active list's first page carries on top of its `limit`; any further ones are paged like other rooms. */
const PINNED_ROOMS_LIMIT = 50;

/** Most own-message unread counts one `receiptsFrom` request returns (the largest message page). */
const CHAT_RECEIPTS_LIMIT = 100;

const RECIPIENT_ROOM_SELECT = {
  id: true,
  matchId: true,
  teamId: true,
  teamMatchId: true,
  teamMatch: { select: { hostTeamId: true, approvedApplicantTeamId: true, platformManaged: true, createdByUserId: true } },
  teamContactId: true,
  teamContact: { select: { fromTeamId: true, toTeamId: true } },
} satisfies Prisma.V1ChatRoomSelect;

const TEAM_MATCH_CHAT_SOURCE_SELECT = {
  hostTeamId: true, approvedApplicantTeamId: true, platformManaged: true, createdByUserId: true,
} satisfies Prisma.V1TeamMatchSelect;

const MY_PARTICIPANT_SELECT = {
  id: true, userId: true, status: true, visibleFromAt: true, lastReadMessageId: true, pinnedAt: true, mutedUntil: true,
} satisfies Prisma.V1ChatRoomParticipantSelect;

/** Enough of a room to check entitlement and entry: no titles, no other participants, no messages. */
function entryRoomSelect(userId: string) {
  return {
    id: true, status: true, matchId: true, teamId: true, teamMatchId: true, teamContactId: true, createdAt: true,
    teamMatch: { select: TEAM_MATCH_CHAT_SOURCE_SELECT },
    participants: { where: { userId }, select: MY_PARTICIPANT_SELECT },
  } satisfies Prisma.V1ChatRoomSelect;
}

/** Entry select plus the contact status, which decides whether the contact's room may be left. */
function leaveRoomSelect(userId: string) {
  return {
    ...entryRoomSelect(userId),
    teamContact: { select: { status: true, expiresAt: true } },
  } satisfies Prisma.V1ChatRoomSelect;
}

/** Titles, linked target and contact block — what a list row or the room header shows. */
function roomHeaderSelect(userId: string) {
  return {
    id: true, status: true, matchId: true, teamId: true, teamMatchId: true, teamContactId: true, createdAt: true,
    match: { select: { id: true, title: true, status: true } },
    team: { select: { id: true, name: true } },
    teamMatch: { select: { id: true, title: true, ...TEAM_MATCH_CHAT_SOURCE_SELECT } },
    teamContact: {
      select: {
        id: true,
        fromTeamId: true,
        toTeamId: true,
        status: true,
        expiresAt: true,
        declineReason: true,
        fromTeam: { select: { id: true, name: true } },
        // 호출자의 받는 팀 운영진 여부(mySide)를 방마다 따로 묻지 않고 같은 조회에 싣는다(목록 N+1 방지).
        toTeam: {
          select: {
            id: true,
            name: true,
            memberships: {
              where: { userId, status: 'active', role: { in: ['owner', 'manager'] } },
              select: { id: true },
            },
          },
        },
      },
    },
  } satisfies Prisma.V1ChatRoomSelect;
}

function roomListSelect(userId: string) {
  return {
    ...roomHeaderSelect(userId),
    lastMessageAt: true,
    participants: { where: { userId }, select: { visibleFromAt: true, lastReadMessageId: true, pinnedAt: true, mutedUntil: true } },
  } satisfies Prisma.V1ChatRoomSelect;
}

function fullRoomSelect(userId: string) {
  return {
    ...roomHeaderSelect(userId),
    participants: {
      where: { userId },
      select: {
        ...MY_PARTICIPANT_SELECT,
        user: { select: { id: true, profile: { select: { nickname: true, displayName: true, profileImageUrl: true } } } },
      },
    },
  } satisfies Prisma.V1ChatRoomSelect;
}

type RoomListRow = Prisma.V1ChatRoomGetPayload<{ select: ReturnType<typeof roomListSelect> }>;
type FullRoom = Prisma.V1ChatRoomGetPayload<{ select: ReturnType<typeof fullRoomSelect> }>;

type ParticipantDisplay = { user?: { profile: { nickname: string | null; displayName: string | null } | null } };

/** What every single-room path reads, whichever select loaded the room. */
type ParticipantRoom = Pick<FullRoom, 'id' | 'status' | 'matchId' | 'teamId' | 'teamMatchId' | 'teamContactId' | 'createdAt'> & {
  teamMatch: TeamMatchChatSource | null;
  participants: Array<Pick<FullRoom['participants'][number], 'id' | 'userId' | 'status' | 'visibleFromAt'> & ParticipantDisplay>;
};

type RoomFinder<R extends ParticipantRoom> = (userId: string, roomId: string) => Promise<R | null>;

/** Rooms in list order; null last-message rooms sort after every room with a message. */
const ROOM_LIST_ORDER = [
  { lastMessageAt: { sort: 'desc', nulls: 'last' } },
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.V1ChatRoomOrderByWithRelationInput[];

/** Rooms strictly after `cursor` in {@link ROOM_LIST_ORDER}. */
function afterRoomCursor(cursor: { id: string; lastMessageAt: Date | null; createdAt: Date }): Prisma.V1ChatRoomWhereInput {
  const sameLastMessageAt = { lastMessageAt: cursor.lastMessageAt };
  return {
    OR: [
      ...(cursor.lastMessageAt ? [{ lastMessageAt: { lt: cursor.lastMessageAt } }, { lastMessageAt: null }] : []),
      { ...sameLastMessageAt, createdAt: { lt: cursor.createdAt } },
      { ...sameLastMessageAt, createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ],
  };
}

/** The cursor after a page read as `limit + 1` rows: its last shown row, or null when nothing follows. */
function nextRoomCursor(rows: ReadonlyArray<{ id: string }>, limit: number): string | null {
  return rows.length > limit ? rows[limit - 1].id : null;
}

/** undefined when the room was loaded without profiles — recordSystemLine then looks the name up itself. */
function participantDisplayName(participant: ParticipantDisplay): string | undefined {
  if (!participant.user) return undefined;
  return participant.user.profile?.nickname ?? participant.user.profile?.displayName ?? '참여자';
}

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeGateway: RealtimeGateway,
    @InjectPinoLogger(ChatService.name) private readonly logger: PinoLogger,
    private readonly shareCardResolver: ShareCardResolver,
    private readonly shareCardOverlay: ShareCardOverlay,
  ) {}

  private emitSafetyChanged(userId: string) {
    try { this.realtimeGateway.emitToUser(userId, 'chat:safety-changed', {}); }
    catch (err) { this.logger.warn({ err }, '차단 설정은 저장됐지만 실시간 갱신을 전달하지 못했습니다'); }
  }

  async blockedUsers(user: V1AuthUser) {
    const rows = await this.prisma.v1ChatUserBlock.findMany({
      where: { blockerUserId: user.id },
      orderBy: { createdAt: 'desc' },
      include: { blocked: { select: { profile: { select: { nickname: true, displayName: true } } } } },
    });
    return { items: rows.map((row) => ({ userId: row.blockedUserId, displayName: row.blocked.profile?.nickname ?? row.blocked.profile?.displayName ?? '사용자' })) };
  }

  async unblockUser(user: V1AuthUser, blockedUserId: string) {
    const removed = await this.prisma.v1ChatUserBlock.deleteMany({ where: { blockerUserId: user.id, blockedUserId } });
    this.emitSafetyChanged(user.id);
    if (removed.count > 0) this.emitSafetyChanged(blockedUserId);
    return { blocked: false };
  }

  private async safetyMessage(user: V1AuthUser, roomId: string, messageId: string) {
    const room = await this.getActiveParticipantRoom(user.id, roomId, this.findEntryRoom);
    const visibleFromAt = room.participants[0]?.visibleFromAt;
    if (!visibleFromAt) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '먼저 채팅방에 입장해 주세요.' });
    const message = await this.prisma.v1ChatMessage.findFirst({
      // 사진 메시지도 신고·차단 대상이다 — 사람이 보낸 것 중 입장·퇴장 같은 system 만 뺀다.
      where: { id: messageId, chatRoomId: roomId, messageType: { not: 'system' }, status: 'sent', sentAt: { gte: visibleFromAt }, senderUser: chatVisibleUserWhere(user.id) },
      include: { attachmentAsset: { select: { url: true, originalName: true, kind: true } } },
    });
    if (!message) throw new NotFoundException({ code: 'NOT_FOUND', message: '신고할 메시지를 찾을 수 없어요.' });
    if (message.senderUserId === user.id) throw new BadRequestException({ code: 'INVALID_TARGET', message: '본인의 메시지는 신고하거나 차단할 수 없어요.' });
    return { message, roomTeamId: room.teamId };
  }

  async blockMessageSender(user: V1AuthUser, roomId: string, messageId: string) {
    const { message } = await this.safetyMessage(user, roomId, messageId);
    await this.prisma.v1ChatUserBlock.upsert({
      where: { blockerUserId_blockedUserId: { blockerUserId: user.id, blockedUserId: message.senderUserId } },
      create: { blockerUserId: user.id, blockedUserId: message.senderUserId },
      update: {},
    });
    for (const id of [user.id, message.senderUserId]) this.emitSafetyChanged(id);
    return { blocked: true };
  }

  async reportMessage(user: V1AuthUser, roomId: string, messageId: string, dto: ReportChatMessageDto) {
    const { message, roomTeamId } = await this.safetyMessage(user, roomId, messageId);
    // 공유 카드는 신고자가 이 방에서 본 모습으로 담는다 — 저장된 원문 본문을 그대로 옮기면 가려진 제목이 문의 조회로 새 나간다.
    const card = parseShareCard(message.shareCard);
    const [shown] = await this.shareCardOverlay.present([{ card, roomTeamId }], { viewerId: user.id, now: new Date(), lite: true });
    // A pasted invite link would otherwise hand the live token to whoever reads the inquiry.
    const content = maskUrlSecrets(visibleMessageText(message.messageType, shown, message.body));
    const cardEvidence = card ? `\n카드: ${card.kind} ${card.targetId}` : '';
    const inquiry = await this.prisma.$transaction(async (tx) => {
      const created = await tx.v1Inquiry.create({ data: {
        userId: user.id, category: 'report', title: '채팅 메시지 신고',
        // Keep the server-owned message snapshot so later edits cannot rewrite the evidence.
        body: `채팅방: ${roomId}\n메시지: ${message.id}\n사유: ${dto.reason}\n내용: ${content}${message.attachmentAsset ? ` (${message.attachmentAsset.kind === 'file' ? `파일 ${message.attachmentAsset.originalName ?? ''} · ${message.attachmentAsset.url}` : message.attachmentAsset.url})` : ''}${cardEvidence}\n추가 설명: ${dto.detail?.trim() ?? ''}`,
        relatedType: 'user', relatedId: message.senderUserId, reportReason: dto.reason,
      } });
      await tx.v1OutboxEvent.create({ data: {
        businessKey: `inquiry:${created.id}:slack-created`, aggregateType: 'INQUIRY', aggregateId: created.id,
        type: INQUIRY_SLACK_NOTIFICATION_TYPE,
        payload: { inquiryId: created.id, category: created.category, title: created.title, relatedType: created.relatedType, relatedId: created.relatedId, createdAt: created.createdAt.toISOString() },
      } });
      return created;
    });
    return { inquiryId: inquiry.id };
  }

  async rooms(user: V1AuthUser, query: ChatRoomsQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    // GET stays read-only: contact rooms are archived lazily (expiry has no cron), so an ended or
    // expired-but-unflipped contact counts as archived here and in toRoomListItem/detail.
    const now = new Date();
    if (query.section && query.status === 'archived') {
      throw validationError('끝난 매치로 나누는 건 진행 중인 채팅방 목록에서만 쓸 수 있어요.', 'section');
    }
    const listWhere = (section?: ChatListSection): Prisma.V1ChatRoomWhereInput => ({
      ...(query.roomType === 'match' ? { matchId: { not: null } } : {}),
      ...(query.roomType === 'team' ? { teamId: { not: null } } : {}),
      ...(query.roomType === 'team_match' ? { teamMatchId: { not: null } } : {}),
      ...(query.roomType === 'team_contact' ? { teamContactId: { not: null } } : {}),
      participants: { some: { userId: user.id, status: 'active' } },
      AND: [
        effectiveRoomStatusWhere(query.status ?? 'active', now),
        currentChatEntitlementWhere(user.id),
        // 팀밋 주관 팀매치 방은 모집 생성 시 만들어지지만 실제 대화(시스템 줄 제외)가 생길 때까지 목록에서 숨긴다.
        // 매치 상세의 resolve·방 진입 경로는 이 필터와 무관하다.
        {
          OR: [
            { teamMatch: { is: null } },
            { teamMatch: { platformManaged: false } },
            { messages: { some: { status: 'sent', messageType: { not: 'system' } } } },
          ],
        },
        ...(section ? [chatListSectionWhere(section, user.id, now)] : []),
      ],
    });
    const listed = listWhere(query.section);
    // Sizes the collapsed "ended" group under the active list without loading its rooms; every active page carries it.
    const endedCount = async () => (query.section === 'active' ? { endedCount: await this.prisma.v1ChatRoom.count({ where: listWhere('ended') }) } : {});
    // Prisma 의 id 커서는 null 정렬 키 경계에서 행을 빠뜨릴 수 있어, 커서 방의 정렬 키로 keyset 조건을 직접 만든다.
    // The cursor room is looked up without the section: one that moved to the other section meanwhile still marks its place.
    const [cursor, pinnedIds] = await Promise.all([
      query.cursor
        ? this.prisma.v1ChatRoom.findFirst({ where: { AND: [listWhere(), { id: query.cursor }] }, select: { id: true, lastMessageAt: true, createdAt: true } })
        : null,
      query.section === 'active' ? this.firstPagePins(user.id, listed) : [],
    ]);
    // 목록에서 사라진 커서(숨김·퇴장)는 처음부터 다시 돌지 않고 끝으로 취급한다.
    if (query.cursor && !cursor) return { items: [], pageInfo: { nextCursor: null, hasNext: false }, ...(await endedCount()) };
    const paged: Prisma.V1ChatRoomWhereInput = {
      AND: [listed, { id: { notIn: pinnedIds } }, ...(cursor ? [afterRoomCursor(cursor)] : [])],
    };
    const [page, ended] = await Promise.all([
      cursor || pinnedIds.length === 0 ? this.roomPage(user.id, paged, limit) : this.roomPageWithPins(user.id, listed, paged, pinnedIds, limit),
      endedCount(),
    ]);

    return {
      items: await this.toRoomListItems(page.rooms, user.id, now),
      pageInfo: { nextCursor: page.nextCursor, hasNext: page.nextCursor !== null },
      ...ended,
    };
  }

  /** The viewer's pinned rooms of a list that its first page carries whatever their age. */
  private async firstPagePins(userId: string, listed: Prisma.V1ChatRoomWhereInput): Promise<string[]> {
    const pins = await this.prisma.v1ChatRoom.findMany({
      where: { AND: [listed, { participants: { some: { userId, pinnedAt: { not: null } } } }] },
      orderBy: ROOM_LIST_ORDER,
      take: PINNED_ROOMS_LIMIT,
      select: { id: true },
    });
    return pins.map((room) => room.id);
  }

  private async roomPage(userId: string, paged: Prisma.V1ChatRoomWhereInput, limit: number): Promise<{ rooms: RoomListRow[]; nextCursor: string | null }> {
    const rooms = await this.prisma.v1ChatRoom.findMany({ where: paged, orderBy: ROOM_LIST_ORDER, take: limit + 1, select: roomListSelect(userId) });
    return { rooms: rooms.slice(0, limit), nextCursor: nextRoomCursor(rooms, limit) };
  }

  /** Picks the page by id first: reading pins and page as two full lists would run every relation query twice. */
  private async roomPageWithPins(
    userId: string,
    listed: Prisma.V1ChatRoomWhereInput,
    paged: Prisma.V1ChatRoomWhereInput,
    pinnedIds: string[],
    limit: number,
  ): Promise<{ rooms: RoomListRow[]; nextCursor: string | null }> {
    const picked = await this.prisma.v1ChatRoom.findMany({ where: paged, orderBy: ROOM_LIST_ORDER, take: limit + 1, select: { id: true } });
    const rooms = await this.prisma.v1ChatRoom.findMany({
      where: { AND: [listed, { id: { in: [...pinnedIds, ...picked.slice(0, limit).map((room) => room.id)] } }] },
      orderBy: ROOM_LIST_ORDER,
      select: roomListSelect(userId),
    });
    return { rooms, nextCursor: nextRoomCursor(picked, limit) };
  }

  async resolve(user: V1AuthUser, dto: ResolveChatRoomDto) {
    // A page-entry (automatic) resolve must not bring back a room the user left; only an explicit open does.
    const keepLeft = dto.keepLeft === true;
    if (dto.targetType === 'match') {
      // Creating a room is stricter than opening one: a blocked match (cancelled, or no confirmed participant yet)
      // never gets a new room. An existing room still opens read-only.
      const block = await this.assertCanUseMatchChat(user.id, dto.targetId);
      if (block && !(await this.prisma.v1ChatRoom.findUnique({ where: { matchId: dto.targetId }, select: { id: true } }))) {
        this.assertMatchChatSendable(block);
      }
      return this.resolveMatchRoom(user.id, dto.targetId, keepLeft);
    }
    if (dto.targetType === 'team') {
      await this.assertCanUseTeamChat(user.id, dto.targetId);
      return this.resolveTeamRoom(user.id, dto.targetId, keepLeft);
    }
    if (dto.targetType === 'team_match') {
      const match = await this.assertCanUseTeamMatchChat(user.id, dto.targetId);
      return this.resolveTeamMatchRoom(user.id, dto.targetId, match, keepLeft);
    }
    if (dto.targetType === 'team_contact') {
      await this.assertCanUseTeamContactChat(user.id, dto.targetId);
      return this.resolveTeamContactRoom(user.id, dto.targetId, keepLeft);
    }
    // DTO 의 @IsIn 이 targetType 을 네 값으로 제한하므로 여기 도달할 일은 없다.
    // 도달했다면 새 방 종류가 이 분기 없이 추가된 것이다 — 조용히 마지막 분기로
    // 새느니 크게 실패한다. assertCurrentRoomEntitlement 와 같은 규약이다.
    throw validationError('지원하지 않는 채팅 대상이에요.', 'targetType');
  }

  async detail(user: V1AuthUser, roomId: string) {
    const room = await this.ensureEntered(user.id, await this.getActiveParticipantRoom(user.id, roomId, this.findFullRoom));
    const teamContact = this.toTeamContactBlock(room);
    const now = new Date();
    const leaveBlock = leaveBlockCode(room, user.id, now);
    return {
      roomId: room.id,
      roomType: getRoomType(room),
      status: effectiveRoomStatus(room, now),
      title: getRoomTitle(room),
      linkedTarget: getLinkedTarget(room, counterpartTeamId(teamContact)),
      teamContact,
      me: this.toMe(room, user.id),
      composer: { canSend: room.sendBlock === null, blockedReason: room.sendBlock },
      canLeave: leaveBlock === null,
      leaveBlockedReason: leaveBlock,
    };
  }

  async messages(user: V1AuthUser, roomId: string, query: ChatMessagesQueryDto) {
    const room = await this.ensureEntered(user.id, await this.getActiveParticipantRoom(user.id, roomId, this.findEntryRoom));
    const me = room.participants[0];
    const visibleFromAt = me.visibleFromAt ?? new Date(0);
    const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
    const direction = query.direction ?? 'before';
    const order = direction === 'after' ? 'asc' : 'desc';
    const visibleWhere: Prisma.V1ChatMessageWhereInput = { chatRoomId: roomId, sentAt: { gte: visibleFromAt }, senderUser: chatVisibleUserWhere(user.id) };
    const readPage = () => this.prisma.v1ChatMessage.findMany({
      where: visibleWhere,
      include: {
        attachmentAsset: { select: { url: true, originalName: true, byteSize: true, mimeType: true } },
        senderUser: {
          select: {
            id: true,
            profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
          },
        },
      },
      // id breaks sent_at ties so the cursor boundary is stable (index (chat_room_id, sent_at, id)).
      orderBy: [{ sentAt: order }, { id: order }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    // Every page tells the client whether blocks changed since its cached pages (an event it missed).
    // The version is read before and after the messages; a block landing in between makes them differ, and the page is
    // read once more. Still unsettled, no page is returned: its items might belong to neither version.
    let safetyVersion = await this.readChatSafetyVersion(user.id);
    let messages = await readPage();
    for (let attempt = 1; ; attempt += 1) {
      const after = await this.readChatSafetyVersion(user.id);
      if (after === safetyVersion) break;
      if (attempt === 2) {
        throw new ServiceUnavailableException({ code: 'CHAT_SAFETY_CHANGING', message: '차단 설정이 바뀌는 중이에요. 잠시 뒤 다시 불러와 주세요.' });
      }
      safetyVersion = after;
      messages = await readPage();
    }
    const pageItems = messages.slice(0, limit);
    const hasNext = messages.length > limit;
    // Nothing visible means no message id for a read marker, so the room's bell rows (a contact room whose only message
    // is from a blocked sender) would never be read. Opening the room is what tapping them does. The room lock waits for
    // a send that was in flight during the page read, and the read happens only if that send left nothing visible.
    if (pageItems.length === 0 && !query.cursor) {
      const count = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM v1_chat_rooms WHERE id = ${roomId} FOR UPDATE`;
        if (await tx.v1ChatMessage.findFirst({ where: visibleWhere, select: { id: true } })) return 0;
        return readRoomChatNotifications(tx, { roomId, userId: user.id, now: new Date() });
      });
      this.announceNotificationsRead(user.id, roomId, count);
    }
    const senderUserIds = [...new Set(pageItems.filter((message) => message.messageType !== 'system').map((message) => message.senderUserId))];
    const readersFor = this.roomReaders({ ...room, teamContact: room.contactTeams });
    const readers = senderUserIds.length > 0 ? await readersFor(senderUserIds) : [];
    const receipts = direction === 'after' && query.cursor && query.receiptsFrom
      ? await this.ownMessageReceipts(user.id, roomId, visibleFromAt, query.receiptsFrom, query.cursor, senderUserIds.includes(user.id) ? readers : null, readersFor)
      : null;
    const shareCards = await this.shareCardOverlay.present(
      pageItems.map((message) => ({ card: message.status === 'sent' ? parseShareCard(message.shareCard) : null, roomTeamId: room.teamId })),
      { viewerId: user.id, now: new Date() },
    );

    return {
      items: pageItems.map((message, index) => ({
        messageId: message.id,
        sender: {
          userId: message.senderUser.id,
          displayName: message.senderUser.profile?.nickname ?? message.senderUser.profile?.displayName ?? '사용자',
          profileImageUrl: message.senderUser.profile?.profileImageUrl ?? null,
        },
        messageType: message.messageType,
        systemEventType: message.systemEventType ?? null,
        content: message.status !== 'sent' ? null : visibleMessageText(message.messageType, shareCards[index], message.body),
        // 숨김·삭제 메시지는 본문처럼 사진도 내리지 않는다.
        // 사진 메시지만 공개 URL 을 싣는다 — 파일 업로드의 저장 경로는 응답에 내보내지 않는다.
        imageUrl: message.status === 'sent' && message.messageType === 'image' ? message.attachmentAsset?.url ?? null : null,
        // 파일은 이름·크기만. 받기는 GET /chat/rooms/:roomId/messages/:messageId/file(참여자 인증).
        file:
          message.status === 'sent' && message.messageType === 'file' && message.attachmentAsset
            ? {
                name: message.attachmentAsset.originalName ?? '파일',
                size: Number(message.attachmentAsset.byteSize),
                mimeType: message.attachmentAsset.mimeType,
              }
            : null,
        shareCard: shareCards[index],
        status: message.status,
        sentAt: message.sentAt,
        mine: message.senderUserId === user.id,
        // Only the sender's own id: it pairs the sender's pending bubble with this row; others have no use for it.
        clientMessageId: message.senderUserId === user.id ? message.clientMessageId : null,
        unreadCount: this.unreadCountForMessage(message, readers),
      })),
      pageInfo: { nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null, hasNext },
      ...(receipts ? { receipts } : {}),
      safetyVersion,
    };
  }

  private async readChatSafetyVersion(userId: string): Promise<string> {
    // A viewer's blocks plus blocks against them: small, and one indexed lookup per side.
    const blocks = await this.prisma.v1ChatUserBlock.findMany({
      where: { OR: [{ blockerUserId: userId }, { blockedUserId: userId }] },
      select: { blockerUserId: true, blockedUserId: true, createdAt: true },
    });
    return chatSafetyVersion(userId, blocks);
  }

  /**
   * The participants whose read position counts, for one request: only those who would still receive the room's
   * messages. A participant row outlives the entitlement (a withdrawn guest, a demoted manager), and such a person can
   * never read, so counting them would leave the unread number up forever. The entitlement is read once per request.
   */
  private roomReaders(room: ChatRecipientRoom) {
    let entitled: Promise<Set<string>> | undefined;
    return async (senderUserIds: string[]): Promise<ChatMessageReader[]> => {
      entitled ??= this.prisma.v1ChatRoomParticipant
        .findMany({
          where: { chatRoomId: room.id, status: 'active', AND: [currentChatRecipientEntitlementWhere(room)] },
          select: { userId: true },
        })
        .then((rows) => new Set(rows.map((row) => row.userId)));
      const [userIds, readers] = await Promise.all([entitled, chatMessageReaders(this.prisma, room.id, senderUserIds)]);
      return readers.filter((reader) => userIds.has(reader.userId));
    };
  }

  /**
   * Unread counts of the viewer's own messages from `fromId` through `throughId` in (sentAt, id) order, newest first
   * and at most {@link CHAT_RECEIPTS_LIMIT}. Empty when either bound is not a message of this room.
   */
  private async ownMessageReceipts(
    userId: string,
    roomId: string,
    visibleFromAt: Date,
    fromId: string,
    throughId: string,
    pageReaders: ChatMessageReader[] | null,
    readersFor: (senderUserIds: string[]) => Promise<ChatMessageReader[]>,
  ): Promise<Array<{ messageId: string; unreadCount: number }>> {
    const bounds = await this.prisma.v1ChatMessage.findMany({
      where: { id: { in: [fromId, throughId] }, chatRoomId: roomId },
      select: { id: true, sentAt: true },
    });
    const from = bounds.find((message) => message.id === fromId);
    const through = bounds.find((message) => message.id === throughId);
    if (!from || !through) return [];
    const mine = await this.prisma.v1ChatMessage.findMany({
      where: {
        chatRoomId: roomId,
        senderUserId: userId,
        messageType: { not: 'system' },
        sentAt: { gte: visibleFromAt },
        AND: [
          { OR: [{ sentAt: { gt: from.sentAt } }, { sentAt: from.sentAt, id: { gte: from.id } }] },
          { OR: [{ sentAt: { lt: through.sentAt } }, { sentAt: through.sentAt, id: { lte: through.id } }] },
        ],
      },
      select: { id: true, senderUserId: true, sentAt: true, messageType: true },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      take: CHAT_RECEIPTS_LIMIT,
    });
    if (mine.length === 0) return [];
    // The page's readers already carry blocks against the viewer when the viewer sent a message on the page.
    const readers = pageReaders ?? await readersFor([userId]);
    return mine.map((message) => ({ messageId: message.id, unreadCount: this.unreadCountForMessage(message, readers) }));
  }

  /**
   * 글에서 첫 번째로 우리 주소로 읽히는 것 하나를 카드로 만든다. 열 수 없는 대상은 `null`(글만 남는다) — 주소·토큰·대상 id 는
   * 로그에 쓰지 않는다. 그 밖의 오류(DB 장애 등)는 삼키지 않고 던진다.
   */
  private async resolveLinkCard(userId: string, content: string, room: { id: string; teamId: string | null }): Promise<StoredShareCard | null> {
    const target = parseFirstTeameetLink(content, configuredShareLinkOrigins());
    if (target === null) return null;
    try {
      return await this.shareCardResolver.resolveLink(userId, target, room);
    } catch (err) {
      if (!(err instanceof ShareTargetRejected)) throw err;
      this.logger.debug({ roomId: room.id, kind: target.kind, reason: err.userMessage }, '붙여넣은 주소를 카드로 만들지 않았어요');
      return null;
    }
  }

  /** 보내는 사람·방 기준으로 공유 대상을 스냅숏한다. 못 보면 존재를 드러내지 않는 400(field `share`). */
  private async resolveShareCard(userId: string, target: ChatShareTargetDto, room: { teamId: string | null }) {
    try {
      return await this.shareCardResolver.resolve(userId, target, room);
    } catch (err) {
      if (err instanceof ShareTargetRejected) throw validationError(err.userMessage, 'share');
      throw err;
    }
  }

  /**
   * 파일 메시지의 저장 위치·이름을 돌려준다(Task 181 ③) — 메시지 목록과 **같은 열람 규칙**(입장한 활성 참여자 ·
   * 보이기 시작한 뒤의 메시지 · 차단 관계 제외 · 숨김/삭제 아님)을 통과해야 한다. 못 보면 404.
   */
  async messageFile(user: V1AuthUser, roomId: string, messageId: string) {
    const room = await this.ensureEntered(user.id, await this.getActiveParticipantRoom(user.id, roomId, this.findEntryRoom));
    const visibleFromAt = room.participants[0].visibleFromAt ?? new Date(0);
    const message = await this.prisma.v1ChatMessage.findFirst({
      where: { id: messageId, chatRoomId: roomId, messageType: 'file', status: 'sent', sentAt: { gte: visibleFromAt }, senderUser: chatVisibleUserWhere(user.id) },
      select: { attachmentAsset: { select: { kind: true, storagePath: true, originalName: true, mimeType: true } } },
    });
    const asset = message?.attachmentAsset;
    if (!asset || asset.kind !== 'file') throw new NotFoundException({ code: 'NOT_FOUND', message: '파일을 찾을 수 없어요.' });
    return { storagePath: asset.storagePath, name: asset.originalName ?? 'file', mimeType: asset.mimeType };
  }

  async sendMessage(user: V1AuthUser, roomId: string, dto: SendChatMessageDto, clientMessageId: string | null = null) {
    const content = dto.content?.trim() ?? '';
    const imageUrl = dto.imageUrl?.trim() ?? '';
    const sentKinds = [content, imageUrl, dto.share, dto.fileId].filter(Boolean).length;
    if (sentKinds > 1) {
      throw validationError('글, 사진, 공유 카드, 파일 중 하나만 보낼 수 있어요.', dto.fileId ? 'fileId' : dto.share ? 'share' : 'imageUrl');
    }
    if (sentKinds === 0) throw validationError('보낼 내용을 입력해 주세요.', 'content');
    const room = await this.getActiveParticipantRoom(user.id, roomId, this.findFullRoom);
    // fullRoomSelect loaded only the sender's own participant row, profile included.
    const senderProfile = room.participants[0].user.profile;
    const sender = {
      userId: user.id,
      displayName: senderProfile?.nickname ?? senderProfile?.displayName ?? '사용자',
      profileImageUrl: senderProfile?.profileImageUrl ?? null,
    };
    // A resend of a stored attempt returns that message, before the send-state checks: it was accepted when it was sent.
    if (clientMessageId !== null) {
      const stored = await this.replayClientMessage(user.id, room.id, clientMessageId, sender);
      if (stored) return stored;
    }
    this.assertMatchChatSendable(room.sendBlock);
    if (room.teamContact) {
      const status = contactDisplayStatus(room.teamContact.status, room.teamContact.expiresAt);
      if (status !== 'accepted') throw stateConflict('수락한 뒤에 대화할 수 있어요.', 'TEAM_CONTACT_NOT_ACCEPTED');
    }
    if (room.status !== 'active') throw stateConflict('보관된 채팅방이라 메시지를 보낼 수 없어요.');

    // 사진은 **보내는 사람이 올린 이미지 업로드**만 싣는다 — 남의 업로드나 임의 URL 을 채팅에 붙이지 못하게.
    const image = imageUrl
      ? await this.prisma.v1UploadAsset.findFirst({
          where: { url: imageUrl, ownerUserId: user.id, kind: 'image' },
          select: { id: true, url: true },
        })
      : null;
    if (imageUrl && !image) throw validationError('사진을 찾을 수 없어요. 다시 올려 주세요.', 'imageUrl');
    // 파일은 **보내는 사람이 올린 file 업로드**만 — 남의 파일을 채팅에 붙이지 못하게.
    const file = dto.fileId
      ? await this.prisma.v1UploadAsset.findFirst({
          where: { id: dto.fileId, ownerUserId: user.id, kind: 'file' },
          select: { id: true, originalName: true, byteSize: true, mimeType: true },
        })
      : null;
    if (dto.fileId && !file) throw validationError('파일을 찾을 수 없어요. 다시 올려 주세요.', 'fileId');
    const fileName = file?.originalName ?? '파일';
    // 공유 카드는 보내는 사람이 볼 수 있는 대상만 — 못 보는 걸 카드로 퍼 나르지 못하게. 보낼 때 스냅숏한다.
    // 글에 우리 주소가 있으면 같은 규칙으로 카드가 된다. 열 수 없는 주소는 카드 없이 글로만 남는다.
    const shareCard = dto.share
      ? await this.resolveShareCard(user.id, dto.share, room)
      : content ? await this.resolveLinkCard(user.id, content, room) : null;
    // 사진·고른 공유 메시지의 body 는 읽을 수 있는 대체 문구 — 목록 미리보기·신고 스냅샷·body 만 읽는 옛 경로가 그대로 읽힌다.
    // 주소로 만든 카드는 글 그대로 둔다(옛 웹 번들은 글을 그리고 카드는 무시한다).
    const body = image ? '사진' : file ? `[파일] ${fileName}` : shareCard?.source === 'pick' ? shareMessageBody(shareCard) : content;
    // 알림·푸시는 알림함에 저장돼 나가므로 주소의 초대 토큰을 싣지 않는다.
    const notificationText = image
      ? '사진을 보냈어요'
      : file
        ? `파일을 보냈어요 · ${fileName}`.slice(0, 120)
        : shareCard
        ? shareCard.source === 'link' ? linkShareNotificationText(shareCard) : shareNotificationText(shareCard)
        : maskUrlSecrets(content).slice(0, 120);

    const roomTitle = getRoomTitle(room);
    const base = { chatRoomId: room.id, senderUserId: user.id, body, status: 'sent' as const, clientMessageId };
    let sent: { message: V1ChatMessage; recipientUserIds: string[]; notified: Awaited<ReturnType<typeof recordChatNotifications>> };
    try {
      sent = await this.prisma.$transaction(async (tx) => {
        // Room row lock first, then the send time: a room's sends commit in strictly increasing sentAt order (never two
        // in one millisecond), which recordChatNotifications and the read marker's notification cut-off rely on.
        const [locked] = await tx.$queryRaw<Array<{ lastMessageAt: Date | null }>>`
          SELECT last_message_at AS "lastMessageAt" FROM v1_chat_rooms WHERE id = ${room.id} FOR UPDATE
        `;
        // Eligibility was read before the lock: a leave or removal that committed while this send waited ends it.
        const stillActive = await tx.v1ChatRoomParticipant.findFirst({
          where: { chatRoomId: room.id, userId: user.id, status: 'active' },
          select: { id: true },
        });
        if (!stillActive) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '지금은 이 채팅방에 참여 중이 아니에요.' });
        const sentAt = new Date(Math.max(Date.now(), (locked?.lastMessageAt?.getTime() ?? 0) + 1));
        const created = await tx.v1ChatMessage.create({
          data: image
            ? { ...base, sentAt, messageType: 'image', attachmentAssetId: image.id }
            : file
              ? { ...base, sentAt, messageType: 'file', attachmentAssetId: file.id }
              : shareCard
              ? shareCard.source === 'pick' ? { ...base, sentAt, messageType: 'share', shareCard } : { ...base, sentAt, shareCard }
              : { ...base, sentAt },
        });
        await tx.v1ChatRoom.update({
          where: { id: room.id },
          data: { lastMessageAt: created.sentAt },
        });
        // 방을 한쪽만 열어 둔 채 쌓인 기존 방도 첫 메시지부터 상대 팀 운영진에게 알림이 가도록 보낼 때 등록한다.
        if (room.teamMatch) await enrollTeamMatchChatMembers(tx, room, room.teamMatch);
        const recipients = await this.messageRecipients(tx, room, user.id);
        const notified = await recordChatNotifications(tx, {
          roomId: room.id,
          messageId: created.id,
          sentAt: created.sentAt,
          recipientUserIds: await this.chatNotificationEnabledRecipientIds(tx, recipients.notifiable),
          title: roomTitle,
          body: notificationText,
        });
        return { message: created, recipientUserIds: recipients.live, notified };
      });
    } catch (err) {
      // A concurrent request with the same id inserted first: answer with its row, not a 500.
      if (clientMessageId !== null && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const stored = await this.replayClientMessage(user.id, room.id, clientMessageId, sender);
        if (stored) return stored;
      }
      throw err;
    }
    const { message, recipientUserIds, notified } = sent;

    const chatMessagePayload = {
      messageId: message.id,
      roomId: room.id,
      messageType: message.messageType,
      content: message.body,
      imageUrl: image?.url ?? null,
      shareCard: shareCard ? snapshotShareCardView(shareCard) : null,
      file: file ? { name: fileName, size: Number(file.byteSize), mimeType: file.mimeType } : null,
      status: message.status,
      sentAt: message.sentAt,
      senderUserId: user.id,
      // Echoed so the sending client pairs this event with its own request; recipients get null (see below).
      clientMessageId,
      // Same shape as `messages()` items, so a recipient renders the bubble without reading the room again.
      sender,
    };
    // 같은 계정의 다른 탭도 저장된 메시지를 갱신해야 한다. 알림 배지는 이번에 새로 생긴 알림 행에만 알린다 —
    // 안 읽은 행에 합쳐진 메시지는 안 읽은 알림 수를 바꾸지 않고 그 줄의 문구만 바꾼다(notification:updated).
    // 푸시는 워커가 보낸다(chat-notification-delivery.ts).
    // The id is the sender's own, as in the message list: other participants get the event without it.
    const recipientPayload = { ...chatMessagePayload, clientMessageId: null };
    for (const recipientUserId of [user.id, ...recipientUserIds]) {
      try {
        this.realtimeGateway.emitToUser(recipientUserId, 'chat:message', recipientUserId === user.id ? chatMessagePayload : recipientPayload);
        if (notified.created.has(recipientUserId)) {
          this.realtimeGateway.emitToUser(recipientUserId, 'notification:new', { targetType: 'chat', targetId: room.id });
        } else if (notified.merged.has(recipientUserId)) {
          this.realtimeGateway.emitToUser(recipientUserId, 'notification:updated', { targetType: 'chat', targetId: room.id });
        }
      } catch (err) {
        this.logger.warn({ recipientUserId, roomId: room.id, err }, '실시간 채팅 알림 전송 실패');
      }
    }

    return chatMessagePayload;
  }

  /**
   * The sender's stored message for this clientMessageId, in the send response shape, or null when none exists.
   * Re-emits `chat:message` to the sender only — recipients, notifications and push already had it.
   * The same id from another room is a 409: the sender reused an id, and answering with another room's message would be wrong.
   */
  private async replayClientMessage(
    senderUserId: string,
    roomId: string,
    clientMessageId: string,
    sender: { userId: string; displayName: string; profileImageUrl: string | null },
  ) {
    const stored = await this.prisma.v1ChatMessage.findUnique({
      where: { senderUserId_clientMessageId: { senderUserId, clientMessageId } },
      include: { attachmentAsset: { select: { url: true, originalName: true, byteSize: true, mimeType: true } } },
    });
    if (!stored) return null;
    if (stored.chatRoomId !== roomId) {
      throw stateConflict('이 전송 id 는 다른 채팅방에서 이미 썼어요.', 'CHAT_CLIENT_MESSAGE_ID_CONFLICT');
    }
    const visible = stored.status === 'sent';
    const asset = visible ? stored.attachmentAsset : null;
    const payload = {
      messageId: stored.id,
      roomId,
      messageType: stored.messageType,
      content: visible ? stored.body : null,
      imageUrl: stored.messageType === 'image' ? asset?.url ?? null : null,
      // The same view the first response carried: the stored snapshot, not the live overlay the list adds.
      shareCard: visible ? storedShareCardView(stored.shareCard) : null,
      file:
        stored.messageType === 'file' && asset
          ? { name: asset.originalName ?? '파일', size: Number(asset.byteSize), mimeType: asset.mimeType }
          : null,
      status: stored.status,
      sentAt: stored.sentAt,
      senderUserId,
      clientMessageId,
      sender,
    };
    try {
      this.realtimeGateway.emitToUser(senderUserId, 'chat:message', payload);
    } catch (err) {
      this.logger.warn({ roomId, err }, '실시간 채팅 재전송 응답 전송 실패');
    }
    return payload;
  }

  /**
   * `live` gets the message in realtime — text messages and system lines share this rule, and a muted room still
   * updates its list and open thread. `notifiable` is the subset that has not muted the room: the only ones who get a
   * notification row and push.
   */
  private async messageRecipients(
    db: Prisma.TransactionClient,
    room: ChatRecipientRoom,
    senderUserId: string,
  ): Promise<{ live: string[]; notifiable: string[] }> {
    const now = new Date();
    const recipients = await db.v1ChatRoomParticipant.findMany({
      where: {
        chatRoomId: room.id,
        status: 'active',
        userId: { not: senderUserId },
        AND: [currentChatRecipientEntitlementWhere(room)],
        user: chatVisibleUserWhere(senderUserId),
      },
      select: { userId: true, mutedUntil: true },
    });
    return {
      live: recipients.map((participant) => participant.userId),
      notifiable: recipients.filter((participant) => !participant.mutedUntil || participant.mutedUntil <= now).map((participant) => participant.userId),
    };
  }

  /**
   * 시스템 줄을 호출자 트랜잭션 안에서 저장한다 — 멤버십·컨택 상태 변경과 함께 커밋되거나 함께 롤백된다.
   * 커밋 뒤 반환값을 deliverSystemLine 에 넘겨야 방에 실시간으로 뜬다. 내보내기도 'left'(나갔어요)로 쓴다:
   * 팀 채팅은 팀원 모두가 보므로 누가 내보냈는지를 드러내지 않는다(Task 180 H1-left).
   */
  async recordSystemLine(tx: Prisma.TransactionClient, input: ChatSystemLineInput): Promise<ChatSystemLine> {
    let body: string;
    if (input.event === null) {
      body = input.body;
    } else {
      const displayName = input.displayName ?? (await systemLineDisplayName(tx, input.userId));
      body = input.event === 'joined' ? `${displayName}님이 들어왔어요` : `${displayName}님이 나갔어요`;
    }
    // Same room lock and time rule as sendMessage, so a line never shares a millisecond with the room's last message
    // or moves last_message_at back. A backdated line keeps its past time (it belongs earlier in the history).
    const [locked] = await tx.$queryRaw<Array<{ lastMessageAt: Date | null }>>`
      SELECT last_message_at AS "lastMessageAt" FROM v1_chat_rooms WHERE id = ${input.chatRoomId} FOR UPDATE
    `;
    const sentAt = input.backdated
      ? input.at
      : new Date(Math.max(input.at.getTime(), (locked?.lastMessageAt?.getTime() ?? 0) + 1));
    const message = await tx.v1ChatMessage.create({
      data: {
        chatRoomId: input.chatRoomId,
        senderUserId: input.userId,
        body,
        status: 'sent',
        messageType: 'system',
        systemEventType: input.event,
        sentAt,
      },
      select: { id: true, body: true, sentAt: true },
    });
    await tx.v1ChatRoom.updateMany({
      where: { id: input.chatRoomId, OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: message.sentAt } }] },
      data: { lastMessageAt: message.sentAt },
    });
    return {
      messageId: message.id,
      roomId: input.chatRoomId,
      content: message.body,
      status: 'sent',
      sentAt: message.sentAt,
      senderUserId: input.userId,
      messageType: 'system',
      systemEventType: input.event,
    };
  }

  /**
   * 개인매치 참가 승인 — 매치 채팅방을 만들거나 찾아, 승인된 참가자를 **승인 시각부터** 보이게 등록한다.
   * 주최자도 방 생성 시각부터 보이게 함께 등록한다(처음 승인될 때 방이 생긴다). 그래서 둘 다 방을 늦게
   * 열어도 그 사이 메시지가 보이고, 채팅 목록·알림도 승인 순간부터 받는다. 호출자 트랜잭션 안에서 돌고,
   * 커밋 뒤 반환된 '들어왔어요' 줄을 deliverSystemLine 으로 알린다.
   */
  async joinMatchChatOnApproval(
    tx: Prisma.TransactionClient,
    input: { matchId: string; hostUserId: string; userId: string; approvedAt: Date },
  ): Promise<ChatSystemLine> {
    const room = await tx.v1ChatRoom.upsert({
      where: { matchId: input.matchId },
      update: {},
      // 방 생성 시각 = 승인 시각 — 주최자(방 생성 시각부터)가 첫 참가자의 '들어왔어요'(승인 시각)를 몇 ms 차이로 놓치지 않게.
      create: { matchId: input.matchId, status: 'active', createdAt: input.approvedAt },
      select: { id: true, createdAt: true },
    });
    await this.pullMatchChatHost(tx, room.id, input.hostUserId, room.createdAt);
    // 승인은 늘 새 참여다(참가 중엔 다시 신청할 수 없다). 예전 참여의 행이 남아 있어도 이번 승인 시각부터
    // 다시 본다 — 취소돼 있던 동안의 대화가 재승인 뒤에 보이면 안 된다(#1427 리뷰).
    await tx.v1ChatRoomParticipant.upsert({
      where: { chatRoomId_userId: { chatRoomId: room.id, userId: input.userId } },
      update: { status: 'active', leftAt: null, lastReadMessageId: null, visibleFromAt: input.approvedAt, ...MEMBERSHIP_SETTINGS_CLEARED },
      create: { chatRoomId: room.id, userId: input.userId, status: 'active', visibleFromAt: input.approvedAt },
    });
    return this.recordSystemLine(tx, { chatRoomId: room.id, userId: input.userId, event: 'joined', at: input.approvedAt });
  }

  /** 주최자를 방 생성 시각부터 보이게 둔다(이미 더 이르면 그대로). 스스로 나간 방엔 다시 넣지 않는다 — 매치 상세에서 다시 열면 돌아온다. */
  private async pullMatchChatHost(tx: Prisma.TransactionClient, chatRoomId: string, userId: string, from: Date) {
    // The host may be opening the room at this very moment: a failed insert would abort the whole approval.
    await tx.v1ChatRoomParticipant.createMany({ data: [{ chatRoomId, userId, status: 'active', visibleFromAt: from }], skipDuplicates: true });
    await tx.v1ChatRoomParticipant.updateMany({
      where: { chatRoomId, userId, status: 'active', OR: [{ visibleFromAt: null }, { visibleFromAt: { gt: from } }] },
      data: { visibleFromAt: from },
    });
  }

  /** 커밋된 시스템 줄을 방 참여자에게 chat:message 로 알린다. 알림함·푸시는 없고, 실패해도 던지지 않는다. */
  async deliverSystemLine(line: ChatSystemLine): Promise<void> {
    try {
      const room = await this.prisma.v1ChatRoom.findUnique({ where: { id: line.roomId }, select: RECIPIENT_ROOM_SELECT });
      if (!room) return;
      for (const recipientUserId of (await this.messageRecipients(this.prisma, room, line.senderUserId)).live) {
        this.realtimeGateway.emitToUser(recipientUserId, 'chat:message', line);
      }
    } catch (err) {
      this.logger.warn({ roomId: line.roomId, messageId: line.messageId, err }, '채팅 시스템 줄 실시간 전달 실패');
    }
  }

  /**
   * Recipients with chatEnabled=false are excluded from both the notification inbox
   * and push. The chat message realtime event still reaches them while the room is open.
   * No preference row means enabled, matching NotificationsService.
   */
  private async chatNotificationEnabledRecipientIds(db: Prisma.TransactionClient, recipientUserIds: string[]): Promise<string[]> {
    if (recipientUserIds.length === 0) return [];
    const preferences = await db.v1NotificationPreference.findMany({
      where: { userId: { in: recipientUserIds } },
      select: { userId: true, chatEnabled: true },
    });
    const disabledUserIds = new Set(
      preferences.filter((preference) => !preference.chatEnabled).map((preference) => preference.userId),
    );
    return recipientUserIds.filter((userId) => !disabledUserIds.has(userId));
  }

  async updateMe(user: V1AuthUser, roomId: string, dto: UpdateMyChatRoomDto) {
    const room = await this.ensureEntered(user.id, await this.getActiveParticipantRoom(user.id, roomId, this.findEntryRoom));
    let read: { messageId: string; sentAt: Date } | null = null;
    if (dto.lastReadMessageId) {
      const visibleFromAt = room.participants[0].visibleFromAt ?? new Date(0);
      const readMessage = await this.prisma.v1ChatMessage.findUnique({
        where: { id: dto.lastReadMessageId },
        select: { id: true, chatRoomId: true, sentAt: true },
      });
      if (!readMessage || readMessage.chatRoomId !== roomId || readMessage.sentAt < visibleFromAt) {
        throw validationError('읽은 메시지를 이 채팅방에서 찾을 수 없어요.', 'lastReadMessageId');
      }
      read = { messageId: readMessage.id, sentAt: readMessage.sentAt };
    }
    const pinnedAt = dto.pinned === undefined ? undefined : dto.pinned ? new Date() : null;
    const mutedUntil = dto.mutedUntil === undefined ? undefined : dto.mutedUntil ? new Date(dto.mutedUntil) : null;
    // 읽음 표시는 그 방의 채팅 알림 읽음과 한 문장으로 쓴다 — 한쪽만 남으면 방은 읽었는데 종이 계속 남는다.
    const moved = read
      ? await moveReadMarker(this.prisma, {
        roomId, userId: user.id, lastReadMessageId: read.messageId, readUpTo: read.sentAt, now: new Date(), pinnedAt, mutedUntil,
      })
      : null;
    if (read && !moved) throw participantNotFound();
    // Only an active row is written: a member who left meanwhile keeps the pin and mute that leaving cleared.
    const updated = moved ?? await this.prisma.v1ChatRoomParticipant.update({
      where: { chatRoomId_userId: { chatRoomId: roomId, userId: user.id }, status: 'active' },
      data: {
        ...(pinnedAt === undefined ? {} : { pinnedAt }),
        ...(dto.lastReadMessageId === undefined ? {} : { lastReadMessageId: dto.lastReadMessageId }),
        ...(mutedUntil === undefined ? {} : { mutedUntil }),
      },
    }).catch((err: unknown) => {
      throw err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025' ? participantNotFound() : err;
    });
    this.announceNotificationsRead(user.id, roomId, moved?.readNotifications ?? 0);

    return {
      roomId,
      pinned: Boolean(updated.pinnedAt),
      mutedUntil: updated.mutedUntil,
      lastReadMessageId: updated.lastReadMessageId,
      status: updated.status,
    };
  }

  /**
   * The one way a participant row goes active → left — the room menu, leaving a team and being removed from one all end
   * here. Clears the pin and mute, reads the member's unread chat notifications for the room and writes the status log.
   * Returns null when the row was not active. The room lock is the one `sendMessage` takes: a send either committed its
   * notification rows before this reads them, or starts after the commit and no longer sees this member as a recipient.
   * Call `announceNotificationsRead` after the transaction commits.
   */
  async leaveParticipant(
    tx: Prisma.TransactionClient,
    input: { chatRoomId: string; userId: string; leftAt: Date; actorUserId: string; reason: string },
  ): Promise<{ readNotifications: number } | null> {
    await tx.$queryRaw`SELECT id FROM v1_chat_rooms WHERE id = ${input.chatRoomId} FOR UPDATE`;
    const participant = await tx.v1ChatRoomParticipant.findUnique({
      where: { chatRoomId_userId: { chatRoomId: input.chatRoomId, userId: input.userId } },
      select: { id: true, status: true },
    });
    if (participant?.status !== 'active') return null;
    const { count } = await tx.v1ChatRoomParticipant.updateMany({
      where: { id: participant.id, status: 'active' },
      data: { status: 'left', leftAt: input.leftAt, ...MEMBERSHIP_SETTINGS_CLEARED },
    });
    if (count === 0) return null;
    const readNotifications = await readRoomChatNotifications(tx, { roomId: input.chatRoomId, userId: input.userId, now: input.leftAt });
    await tx.v1StatusChangeLog.create({
      data: {
        targetType: 'chat_room_participant',
        targetId: participant.id,
        fromStatus: 'active',
        toStatus: 'left',
        actorType: 'user',
        actorUserId: input.actorUserId,
        reason: input.reason,
      },
    });
    return { readNotifications };
  }

  /** Tells the member's open clients how many bell rows of the room turned read, so they can lower the count. */
  announceNotificationsRead(userId: string, roomId: string, count: number): void {
    if (count <= 0) return;
    try {
      this.realtimeGateway.emitToUser(userId, 'notification:read', { targetType: 'chat', targetId: roomId, count });
    } catch (err) {
      this.logger.warn({ userId, roomId, err }, '채팅 알림 읽음 실시간 전송 실패');
    }
  }

  async leave(user: V1AuthUser, roomId: string, dto: LeaveChatRoomDto) {
    const room = await this.getRoomParticipant(user.id, roomId, this.findLeaveRoom);
    const blocked = leaveBlockCode(room, user.id, new Date());
    if (blocked === 'PLATFORM_OPERATOR_REQUIRED') {
      throw new ForbiddenException({ code: blocked, message: LEAVE_BLOCK_MESSAGES[blocked] });
    }
    if (blocked) throw stateConflict(LEAVE_BLOCK_MESSAGES[blocked], blocked);
    const leftAt = new Date();
    const left = await this.prisma.$transaction((tx) => this.leaveParticipant(tx, {
      chatRoomId: roomId, userId: user.id, leftAt, actorUserId: user.id, reason: dto.reason ?? 'chat_room_left',
    }));
    if (!left) throw new ConflictException({ code: 'ALREADY_PROCESSED', message: '이미 나간 채팅방이에요.' });
    this.announceNotificationsRead(user.id, roomId, left.readNotifications);
    return { roomId, status: 'left' as const, leftAt };
  }

  /** Two first opens can race: the loser's insert is skipped (never an error) and it reads the winner's room. */
  private async findOrCreateRoom(target: { matchId: string } | { teamId: string } | { teamMatchId: string } | { teamContactId: string }) {
    const where = target as Prisma.V1ChatRoomWhereUniqueInput;
    const existing = await this.prisma.v1ChatRoom.findUnique({ where });
    if (existing) return { room: existing, created: false };
    const { count } = await this.prisma.v1ChatRoom.createMany({ data: [{ ...target, status: 'active' }], skipDuplicates: true });
    return { room: await this.prisma.v1ChatRoom.findUniqueOrThrow({ where }), created: count > 0 };
  }

  private async resolveMatchRoom(userId: string, matchId: string, keepLeft: boolean) {
    const { room, created } = await this.findOrCreateRoom({ matchId });
    await this.ensureResolvedParticipant(room.id, userId, keepLeft);
    return { roomId: room.id, roomType: 'match', created, route: chatRoomRoute(room.id) };
  }

  private async resolveTeamRoom(userId: string, teamId: string, keepLeft: boolean) {
    const { room, created } = await this.findOrCreateRoom({ teamId });
    await this.ensureResolvedParticipant(room.id, userId, keepLeft);
    return { roomId: room.id, roomType: 'team', created, route: chatRoomRoute(room.id) };
  }

  private async resolveTeamMatchRoom(userId: string, teamMatchId: string, match: TeamMatchChatSource, keepLeft: boolean) {
    const { room, created } = await this.findOrCreateRoom({ teamMatchId });
    // 상대 팀 운영진이 채팅을 직접 열기 전에도 첫 메시지부터 알림·안 읽음 수를 받도록 함께 등록한다.
    // Enrol first: the opener then gets the same history boundary as everyone else instead of an empty one.
    await enrollTeamMatchChatMembers(this.prisma, room, match);
    await this.ensureResolvedParticipant(room.id, userId, keepLeft);
    return { roomId: room.id, roomType: 'team_match', created, route: chatRoomRoute(room.id) };
  }

  private async resolveTeamContactRoom(userId: string, teamContactId: string, keepLeft: boolean) {
    const { room, created } = await this.findOrCreateRoom({ teamContactId });
    // ensureResolvedParticipant 대신 컨택 전용 분기를 둔다: 나중에 운영진이 된 사람이
    // 들어와도 요청 메시지부터 전부 보여야 한다(§3.3). ensureResolvedParticipant 는
    // visibleFromAt: null(입장 시점부터만 표시)을 쓰는 다른 방 종류에 그대로 남긴다.
    const participant = await this.prisma.v1ChatRoomParticipant.findUnique({
      where: { chatRoomId_userId: { chatRoomId: room.id, userId } },
    });
    if (!participant) {
      await this.prisma.v1ChatRoomParticipant.createMany({
        data: [{ chatRoomId: room.id, userId, status: 'active', visibleFromAt: room.createdAt }],
        skipDuplicates: true,
      });
    } else if (participant.status === 'left') {
      if (!keepLeft) {
        await this.prisma.v1ChatRoomParticipant.update({
          where: { id: participant.id },
          data: { status: 'active', leftAt: null, visibleFromAt: room.createdAt, ...MEMBERSHIP_SETTINGS_CLEARED },
        });
      }
    } else if (!participant.visibleFromAt || participant.visibleFromAt > room.createdAt) {
      // 이미 active 인데 열람 경계가 비어 있거나(옛 ensureResolvedParticipant 경로) 방 생성
      // 시각보다 늦으면 같은 불변식으로 당긴다 — 백필 뒤엔 거의 없지만, 있으면 요청 메시지가
      // 안 보이고 미읽음이 0 으로 잡히는 조용한 결함이 된다(PR #977 Copilot 지적).
      await this.prisma.v1ChatRoomParticipant.update({
        where: { id: participant.id },
        data: { visibleFromAt: room.createdAt },
      });
    }
    return { roomId: room.id, roomType: 'team_contact', created, route: chatRoomRoute(room.id) };
  }

  /** Read access to a personal-match room; resolves to why the viewer cannot write, or null. */
  private async assertCanUseMatchChat(userId: string, matchId: string): Promise<MatchChatSendBlock | null> {
    const match = await this.prisma.v1Match.findFirst({
      where: { id: matchId, ...matchChatReadableWhere(userId) },
      select: {
        status: true,
        hostUserId: true,
        participants: {
          where: { status: { in: ['active', 'completed'] } },
          select: { userId: true, role: true, status: true },
        },
      },
    });
    if (match) return matchChatSendBlock(match, userId);

    const exists = await this.prisma.v1Match.findFirst({ where: { id: matchId, deletedAt: null }, select: { id: true } });
    if (!exists) throw new NotFoundException({ code: 'NOT_FOUND', message: '매치를 찾을 수 없어요.' });
    throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '참가가 확정된 사람만 매치 채팅을 쓸 수 있어요.' });
  }

  private assertMatchChatSendable(block: MatchChatSendBlock | null) {
    if (block === 'MATCH_CANCELLED') {
      throw stateConflict('취소된 매치라 대화를 보낼 수 없어요.', 'MATCH_CHAT_CLOSED');
    }
    if (block === 'PARTICIPANTS_NOT_CONFIRMED') {
      throw stateConflict('아직 참여자가 없어 채팅을 시작할 수 없어요. 신청자를 승인한 뒤 이용해 주세요.', 'MATCH_CHAT_PARTICIPANTS_REQUIRED');
    }
  }

  private async assertCanUseTeamChat(userId: string, teamId: string) {
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: {
        teamId,
        userId,
        status: 'active',
        team: { status: 'active', deletedAt: null },
      },
      select: { id: true },
    });
    if (!membership) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '팀 멤버만 팀 채팅을 쓸 수 있어요.' });
  }

  private findEntitledTeamMatch(userId: string, teamMatchId: string): Promise<TeamMatchChatSource | null> {
    return this.prisma.v1TeamMatch.findFirst({
      where: { id: teamMatchId, ...teamMatchChatEntitlementWhere(userId) },
      select: { hostTeamId: true, approvedApplicantTeamId: true, platformManaged: true, createdByUserId: true },
    });
  }

  private async assertCanUseTeamMatchChat(userId: string, teamMatchId: string): Promise<TeamMatchChatSource> {
    const entitled = await this.findEntitledTeamMatch(userId, teamMatchId);
    if (!entitled) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '경기에 배정된 팀의 팀장·매니저나 운영자만 팀 매치 채팅을 쓸 수 있어요.' });
    return entitled;
  }

  private async assertCanUseTeamContactChat(userId: string, teamContactId: string) {
    // status 로 좁히지 않는다 — 요청 중·거절·철회·만료된 컨택 방도 양 팀 운영진은
    // 열람할 수 있어야 한다("팀 컨택의 채팅 흡수" §3.6). 전송 가능 여부는
    // sendMessage 의 TEAM_CONTACT_NOT_ACCEPTED 게이트가 따로 맡는다.
    const contact = await this.prisma.v1TeamContact.findFirst({
      where: { id: teamContactId },
      select: { fromTeamId: true, toTeamId: true },
    });
    if (!contact) throw new NotFoundException({ code: 'TEAM_CONTACT_NOT_FOUND', message: '컨택을 찾을 수 없어요.' });
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: {
        userId, status: 'active',
        role: { in: ['owner', 'manager'] },
        teamId: { in: [contact.fromTeamId, contact.toTeamId] },
      },
      select: { id: true },
    });
    if (!membership) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '팀장·매니저만 컨택 대화에 참여할 수 있어요.',
      });
    }
    return contact;
  }

  private async getActiveParticipantRoom<R extends ParticipantRoom>(userId: string, roomId: string, find: RoomFinder<R>) {
    const room = await this.getRoomParticipant(userId, roomId, find);
    if (room.participants[0].status !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '지금은 이 채팅방에 참여 중이 아니에요.' });
    }
    return { ...room, ...(await this.assertCurrentRoomEntitlement(userId, room)) };
  }

  private async assertCurrentRoomEntitlement(
    userId: string,
    room: {
      matchId: string | null;
      teamId: string | null;
      teamMatchId: string | null;
      teamContactId: string | null;
    },
  ): Promise<{ sendBlock: MatchChatSendBlock | null; contactTeams: { fromTeamId: string; toTeamId: string } | null }> {
    let sendBlock: MatchChatSendBlock | null = null;
    let contactTeams: { fromTeamId: string; toTeamId: string } | null = null;
    if (room.matchId) sendBlock = await this.assertCanUseMatchChat(userId, room.matchId);
    else if (room.teamId) await this.assertCanUseTeamChat(userId, room.teamId);
    else if (room.teamMatchId) await this.assertCanUseTeamMatchChat(userId, room.teamMatchId);
    else if (room.teamContactId) contactTeams = await this.assertCanUseTeamContactChat(userId, room.teamContactId);
    else throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '연결된 대상이 없어 이 채팅방을 쓸 수 없어요.' });
    return { sendBlock, contactTeams };
  }

  /** Messages, read marker, file and leave paths: entitlement and entry only. */
  private readonly findEntryRoom = (userId: string, roomId: string) =>
    this.prisma.v1ChatRoom.findFirst({ where: { id: roomId }, select: entryRoomSelect(userId) });

  private readonly findLeaveRoom = (userId: string, roomId: string) =>
    this.prisma.v1ChatRoom.findFirst({ where: { id: roomId }, select: leaveRoomSelect(userId) });

  /** Room header and send paths, which also need titles and the contact block. */
  private readonly findFullRoom = (userId: string, roomId: string) =>
    this.prisma.v1ChatRoom.findFirst({ where: { id: roomId }, select: fullRoomSelect(userId) });

  private async getRoomParticipant<R extends ParticipantRoom>(userId: string, roomId: string, find: RoomFinder<R>): Promise<R> {
    let room = await find(userId, roomId);
    if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: '채팅방을 찾을 수 없어요.' });
    if (room.participants.length === 0 && room.teamMatchId && await this.findEntitledTeamMatch(userId, room.teamMatchId)) {
      // 팀매치 방은 자격 있는 운영진이면 직접 주소로 들어와도 열린다(상대 팀이 먼저 열어 둔 방).
      await enrollTeamMatchChatMembers(this.prisma, room, room.teamMatch!);
      room = await find(userId, roomId);
      if (!room) throw new NotFoundException({ code: 'NOT_FOUND', message: '채팅방을 찾을 수 없어요.' });
    }
    if (room.participants.length === 0) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '이 채팅방에는 들어갈 수 없어요.' });
    }
    return room;
  }

  private async ensureResolvedParticipant(roomId: string, userId: string, keepLeft: boolean) {
    const existing = await this.prisma.v1ChatRoomParticipant.findUnique({
      where: { chatRoomId_userId: { chatRoomId: roomId, userId } },
    });
    if (!existing) {
      await this.prisma.v1ChatRoomParticipant.createMany({
        data: [{ chatRoomId: roomId, userId, status: 'active', visibleFromAt: null }],
        skipDuplicates: true,
      });
      return;
    }
    if (existing.status === 'left' && !keepLeft) {
      // The read position stays: where the room shares its history, visibleFromAt returns to the shared boundary and a
      // reset position would count every message the member already read as unread again.
      await this.prisma.v1ChatRoomParticipant.update({
        where: { id: existing.id },
        data: { status: 'active', leftAt: null, visibleFromAt: null, ...MEMBERSHIP_SETTINGS_CLEARED },
      });
    }
  }

  private async ensureEntered<R extends ParticipantRoom>(userId: string, room: R) {
    const participant = room.participants[0];
    // 팀매치 방은 참가자 전원이 방 생성 시각부터 본다(팀 컨택 방과 같은 불변식) — 상대 팀장이 먼저
    // 보낸 메시지를 나중에 들어온 사람이 못 보면 안 된다. 개인매치 방은 참가 승인 시각부터(주최자는
    // 방 생성 시각부터) 본다 — 승인 뒤 방을 늦게 열어도 그 사이 메시지가 보여야 한다. 다른 방은 입장
    // 시점부터만 보인다.
    const matchHistory = room.matchId ? await this.matchChatHistory(room.matchId, room.createdAt, userId) : null;
    const sharedHistoryFrom = room.teamMatchId ? room.createdAt : (matchHistory?.from ?? null);
    if (participant.visibleFromAt) {
      if (sharedHistoryFrom && participant.visibleFromAt > sharedHistoryFrom) {
        // 이 규칙 이전에 입장 시각으로 잡힌 참가자 — 백필 없이 접근 시점에 당긴다.
        await this.prisma.v1ChatRoomParticipant.updateMany({
          where: { id: participant.id, visibleFromAt: { gt: sharedHistoryFrom } },
          data: { visibleFromAt: sharedHistoryFrom },
        });
        participant.visibleFromAt = sharedHistoryFrom;
      }
      // 상대 팀이 먼저 열어 미리 등록된 운영진은 경계가 이미 있어 아래 첫 입장 경로를 타지 않는다.
      if (room.teamMatchId && !room.teamMatch?.platformManaged) await this.recordTeamMatchFirstEntry(room.id, participant);
      return room;
    }

    const enteredAt = new Date();
    const visibleFromAt = sharedHistoryFrom ?? enteredAt;
    // 개인매치의 '들어왔어요'는 방을 처음 연 때가 아니라 참가 승인 순간이다. 승인 때 등록되기 전(#1427 이전)에 승인된
    // 참가자도 승인 시각(방이 그보다 늦게 생겼으면 방 생성 시각)에 남긴다. 주최자는 승인이 없어 남기지 않는다.
    const joinedAt = room.matchId ? (matchHistory?.joinedAt ?? null) : enteredAt;
    const displayName = participantDisplayName(participant);
    const joinedLine = await this.prisma.$transaction(async (tx) => {
      const entered = await tx.v1ChatRoomParticipant.updateMany({
        where: { id: participant.id, visibleFromAt: null },
        data: { visibleFromAt },
      });
      if (entered.count === 0 || !joinedAt) return null;
      // 이미 '들어왔어요'가 있으면(방을 나갔다 다시 연 경우) 승인 시각에 또 남기지 않고 지금 남긴다.
      const at = joinedAt === enteredAt
        || (await tx.v1ChatMessage.count({ where: { chatRoomId: room.id, senderUserId: userId, systemEventType: 'joined' } })) === 0
        ? joinedAt
        : enteredAt;
      const backdated = at !== enteredAt;
      const line = await this.recordSystemLine(tx, { chatRoomId: room.id, userId, event: 'joined', at, displayName, backdated });
      return { line, backdated };
    });
    // 지난 시각에 남긴 줄은 실시간으로 밀어 넣지 않는다 — 열려 있는 방의 맨 아래에 붙어 순서가 어긋난다.
    if (joinedLine && !joinedLine.backdated) void this.deliverSystemLine(joinedLine.line);

    const current = await this.prisma.v1ChatRoomParticipant.findUnique({
      where: { id: participant.id },
      select: { visibleFromAt: true },
    });
    participant.visibleFromAt = current?.visibleFromAt ?? visibleFromAt;
    return room;
  }

  /** 사전 등록된 팀매치 참여자가 처음 방을 열 때 '들어왔어요' 한 줄을 남긴다. 동시에 연 요청은 참여자 행 잠금으로 줄세운다. */
  private async recordTeamMatchFirstEntry(roomId: string, participant: { id: string; userId: string } & ParticipantDisplay) {
    const joinedWhere = { chatRoomId: roomId, senderUserId: participant.userId, systemEventType: 'joined' as const };
    if (await this.prisma.v1ChatMessage.findFirst({ where: joinedWhere, select: { id: true } })) return;
    const at = new Date();
    const displayName = participantDisplayName(participant);
    const line = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_chat_room_participants WHERE id = ${participant.id} FOR UPDATE`;
      if (await tx.v1ChatMessage.findFirst({ where: joinedWhere, select: { id: true } })) return null;
      return this.recordSystemLine(tx, { chatRoomId: roomId, userId: participant.userId, event: 'joined', at, displayName, backdated: false });
    });
    if (line) void this.deliverSystemLine(line);
  }

  /**
   * 개인매치 방의 열람 시작(from)과 '들어왔어요' 시각(joinedAt) — 주최자는 방 생성 시각부터 보고 입장 줄은 없다.
   * 확정 참가자는 참가 승인 시각부터 보고, 입장 줄도 승인 시각(방이 더 늦게 생겼으면 방 생성 시각)이다. 승인 때
   * 등록되기 전(이 규칙 이전)에 승인된 참가자도 열람 경계가 비었거나 입장 시각으로 늦게 잡혀 있을 수 있어 여기서 당긴다.
   */
  private async matchChatHistory(
    matchId: string,
    roomCreatedAt: Date,
    userId: string,
  ): Promise<{ from: Date | null; joinedAt: Date | null }> {
    const match = await this.prisma.v1Match.findUnique({
      where: { id: matchId },
      select: {
        hostUserId: true,
        participants: { where: matchChatHistoryParticipantWhere(userId), select: { approvedAt: true } },
      },
    });
    if (!match) return { from: null, joinedAt: null };
    if (match.hostUserId === userId) return { from: roomCreatedAt, joinedAt: null };
    const approvedAt = match.participants[0]?.approvedAt ?? null;
    return { from: approvedAt, joinedAt: approvedAt && (approvedAt > roomCreatedAt ? approvedAt : roomCreatedAt) };
  }

  private unreadCountForMessage(
    message: {
      senderUserId: string;
      sentAt: Date;
      messageType: string;
    },
    readers: ChatMessageReader[],
  ) {
    // 입장·퇴장 같은 system 만 뺀다 — 사진도 읽어야 할 메시지다.
    if (message.messageType === 'system') return 0;
    return readers.filter((reader) => {
      if (reader.userId === message.senderUserId) return false;
      if (reader.blockedWith.includes(message.senderUserId)) return false;
      if (reader.visibleFromAt > message.sentAt) return false;
      return !reader.lastReadAt || reader.lastReadAt < message.sentAt;
    }).length;
  }

  /** Last visible message (one raw query) and unread counts (last-read times + one groupBy) for a page. */
  private async toRoomListItems(rooms: RoomListRow[], userId: string, now: Date) {
    const mine = rooms.map((room) => ({ room, me: room.participants[0] }));
    const lastReadIds = [...new Set(mine.flatMap(({ me }) => (me?.lastReadMessageId ? [me.lastReadMessageId] : [])))];
    const [lastMessages, lastReadRows] = await Promise.all([
      chatRoomLastMessages(this.prisma, userId, rooms.map((room) => room.id)),
      lastReadIds.length
        ? this.prisma.v1ChatMessage.findMany({ where: { id: { in: lastReadIds } }, select: { id: true, sentAt: true } })
        : Promise.resolve([]),
    ]);
    const lastReadAt = new Map(lastReadRows.map((message) => [message.id, message.sentAt] as const));
    // A room without visibleFromAt has nothing readable, so it gets no window and counts 0.
    const windows = mine.flatMap(({ room, me }) => {
      if (!me?.visibleFromAt) return [];
      const readAt = me.lastReadMessageId ? lastReadAt.get(me.lastReadMessageId) : undefined;
      return [{ chatRoomId: room.id, sentAt: { gte: me.visibleFromAt, ...(readAt ? { gt: readAt } : {}) } }];
    });
    const unread = new Map(
      windows.length
        ? (await this.prisma.v1ChatMessage.groupBy({
            by: ['chatRoomId'],
            where: {
              status: 'sent',
              messageType: { not: 'system' },
              senderUserId: { not: userId },
              senderUser: chatVisibleUserWhere(userId),
              OR: windows,
            },
            _count: { _all: true },
          })).map((group) => [group.chatRoomId, group._count._all] as const)
        : [],
    );
    // A last message that is a share card previews the card as this room's reader may see it. The overlay is asked
    // once per page, not once per room: it groups the cards by kind and the cards' room audiences differ per row.
    const lastCards = rooms.map((room) => ({ card: parseShareCard(lastMessages.get(room.id)?.shareCard ?? null), roomTeamId: room.teamId }));
    const shownCards = await this.shareCardOverlay.present(lastCards, { viewerId: userId, now, lite: true });
    return mine.map(({ room, me }, index) =>
      this.toRoomListItem(room, me, lastMessages.get(room.id) ?? null, unread.get(room.id) ?? 0, now, shownCards[index], userId),
    );
  }

  private toRoomListItem(
    room: RoomListRow,
    me: RoomListRow['participants'][number] | undefined,
    lastMessage: ChatRoomLastMessage | null,
    unreadCount: number,
    now: Date,
    lastShareCard: ChatShareCardView | null,
    userId: string,
  ) {
    const teamContact = this.toTeamContactBlock(room);
    return {
      roomId: room.id,
      roomType: getRoomType(room),
      title: getRoomTitle(room),
      status: effectiveRoomStatus(room, now),
      linkedTarget: getLinkedTarget(room, counterpartTeamId(teamContact)),
      linkedTargetCancelled: room.match?.status === 'cancelled',
      teamContact,
      // The list's sort keys: the preview below is the viewer's last visible message and can lag `lastMessageAt`.
      lastMessageAt: room.lastMessageAt,
      createdAt: room.createdAt,
      lastMessage: lastMessage
        ? { messageId: lastMessage.id, contentPreview: maskUrlSecrets(visibleMessageText(lastMessage.messageType, lastShareCard, lastMessage.body)).slice(0, 80), sentAt: lastMessage.sentAt }
        : null,
      unreadCount,
      pinned: Boolean(me?.pinnedAt),
      muted: Boolean(me?.mutedUntil && me.mutedUntil.getTime() > Date.now()),
      // Same rule as the room detail and `leave`, so a row's leave action never offers what the endpoint refuses.
      canLeave: leaveBlockCode(room, userId, now) === null,
    };
  }

  /**
   * 컨택 방의 상태 블록("팀 컨택의 채팅 흡수" §5). 컨택 방이 아니면 null.
   * mySide 는 받는 팀 운영진이면 'to' — 양쪽 다 운영하는 경우 받는 쪽 액션(수락/거절)이
   * 더 중요하므로 'to' 를 우선한다.
   */
  private toTeamContactBlock(room: Pick<RoomListRow, 'teamContact'>) {
    const contact = room.teamContact;
    if (!contact) return null;
    // roomHeaderSelect 가 호출자 기준으로 좁혀 실어 준 받는 팀 운영진 멤버십(0 또는 1건).
    const toMembership = contact.toTeam.memberships.length > 0;
    return {
      contactId: contact.id,
      status: contactDisplayStatus(contact.status, contact.expiresAt),
      expiresAt: contact.expiresAt,
      declineReason: contact.declineReason,
      mySide: toMembership ? ('to' as const) : ('from' as const),
      fromTeam: contact.fromTeam,
      toTeam: { id: contact.toTeam.id, name: contact.toTeam.name },
    };
  }

  private toMe(room: FullRoom, userId: string) {
    const me = room.participants.find((participant) => participant.userId === userId);
    return {
      participantId: me?.id ?? null,
      status: me?.status ?? 'left',
      pinned: Boolean(me?.pinnedAt),
      mutedUntil: me?.mutedUntil ?? null,
      lastReadMessageId: me?.lastReadMessageId ?? null,
      visibleFromAt: me?.visibleFromAt ?? null,
    };
  }
}

export function getRoomType(room: {
  matchId: string | null;
  teamId: string | null;
  teamMatchId: string | null;
  teamContactId: string | null;
}) {
  if (room.matchId) return 'match';
  if (room.teamId) return 'team';
  if (room.teamContactId) return 'team_contact';
  return 'team_match';
}

export function getRoomTitle(room: {
  match: { title: string } | null;
  team: { name: string } | null;
  teamMatch: { title: string } | null;
  teamContact: { fromTeam: { name: string }; toTeam: { name: string } } | null;
}) {
  const contactTitle = room.teamContact
    ? `${room.teamContact.fromTeam.name} ↔ ${room.teamContact.toTeam.name}`
    : null;
  return room.match?.title ?? room.team?.name ?? room.teamMatch?.title ?? contactTitle ?? '채팅';
}

/**
 * 컨택 방의 링크는 **상대 팀** 으로 간다(컨택 상세 화면은 채팅방으로 흡수돼 없어졌다).
 * counterpartTeamId 는 호출자의 mySide 로 정해지므로 호출자 문맥이 있는 쪽이 넘긴다;
 * 없으면 받는 팀(toTeam)을 상대로 본다.
 */
export function getLinkedTarget(
  room: {
    matchId: string | null;
    teamId: string | null;
    teamMatchId: string | null;
    teamContactId: string | null;
    match: { id: string; title: string } | null;
    team: { id: string; name: string } | null;
    teamMatch: { id: string; title: string } | null;
    teamContact: { id: string; fromTeam: { id: string; name: string }; toTeam: { id: string; name: string } } | null;
  },
  counterpartTeamId?: string | null,
) {
  if (room.match) return { type: 'match', id: room.match.id, title: room.match.title, route: `/matches/${room.match.id}` };
  if (room.team) return { type: 'team', id: room.team.id, title: room.team.name, route: `/teams/${room.team.id}` };
  if (room.teamMatch) return { type: 'team_match', id: room.teamMatch.id, title: room.teamMatch.title, route: `/team-matches/${room.teamMatch.id}` };
  if (room.teamContact) {
    const counterpart =
      counterpartTeamId === room.teamContact.fromTeam.id ? room.teamContact.fromTeam : room.teamContact.toTeam;
    return {
      type: 'team_contact',
      id: room.teamContact.id,
      title: counterpart.name,
      route: `/teams/${counterpart.id}`,
    };
  }
  return { type: null, id: null, title: '채팅', route: null };
}

function endedContactWhere(now: Date): Prisma.V1TeamContactWhereInput {
  return { OR: [{ status: { in: [...ENDED_CONTACT_STATUSES] } }, { status: 'requested', expiresAt: { lt: now } }] };
}

/** Room status filter that treats an active room of an ended contact as archived (see effectiveRoomStatus). */
function effectiveRoomStatusWhere(status: 'active' | 'archived', now: Date): Prisma.V1ChatRoomWhereInput {
  // Spell out the null branch: a negated to-one filter would also drop rooms without a contact.
  if (status === 'active') {
    return { status: 'active', OR: [{ teamContactId: null }, { teamContact: { is: { NOT: endedContactWhere(now) } } }] };
  }
  return { OR: [{ status: 'archived' }, { status: 'active', teamContact: { is: endedContactWhere(now) } }] };
}

/** Same rule as archiveEndedContactRooms, applied on read so GET needs no write. */
export function effectiveRoomStatus(
  room: { status: V1ChatRoomStatus; teamContact: { status: string; expiresAt: Date } | null },
  now: Date,
): V1ChatRoomStatus {
  const contact = room.teamContact;
  if (room.status !== 'active' || !contact) return room.status;
  return isContactEnded(contact, now) ? 'archived' : 'active';
}

/** A contact that was declined, withdrawn or expired, or is still `requested` past its expiry (the DB flips lazily). */
function isContactEnded(contact: { status: string; expiresAt: Date }, now: Date) {
  return (ENDED_CONTACT_STATUSES as readonly string[]).includes(contact.status)
    || (contact.status === 'requested' && contact.expiresAt < now);
}

type LeaveBlockCode = 'PLATFORM_OPERATOR_REQUIRED' | 'TEAM_CHAT_LEAVE_NOT_ALLOWED' | 'TEAM_CONTACT_ACTIVE';

const LEAVE_BLOCK_MESSAGES: Record<LeaveBlockCode, string> = {
  PLATFORM_OPERATOR_REQUIRED: '플랫폼 주관 운영자는 해당 채팅방에서 나갈 수 없어요.',
  // Team chat membership follows team membership: joining re-enrols, leaving the team writes the 'left' line.
  TEAM_CHAT_LEAVE_NOT_ALLOWED: '팀 채팅은 팀에서 나갈 때 함께 나가져요. 알림만 끌 수 있어요.',
  // Accepting or declining the contact happens only in this room, so leaving would strand it.
  TEAM_CONTACT_ACTIVE: '진행 중인 팀 컨택 대화는 나갈 수 없어요. 컨택이 끝나면 나갈 수 있고, 그동안은 알림만 끌 수 있어요.',
};

/** Why `leave` refuses this room for this member, or null when leaving is allowed. Room detail and `leave` share it. */
function leaveBlockCode(
  room: {
    teamId: string | null;
    teamMatch: { platformManaged: boolean; createdByUserId: string | null } | null;
    teamContact: { status: string; expiresAt: Date } | null;
  },
  userId: string,
  now: Date,
): LeaveBlockCode | null {
  if (room.teamMatch?.platformManaged && room.teamMatch.createdByUserId === userId) return 'PLATFORM_OPERATOR_REQUIRED';
  if (room.teamId) return 'TEAM_CHAT_LEAVE_NOT_ALLOWED';
  if (room.teamContact && !isContactEnded(room.teamContact, now)) return 'TEAM_CONTACT_ACTIVE';
  return null;
}

/** 컨택 표시 상태 — requested 인데 만료 시각이 지났으면 expired 로 본다(DB 는 lazy-flip). */
export function contactDisplayStatus(status: string, expiresAt: Date) {
  return status === 'requested' && expiresAt <= new Date() ? 'expired' : status;
}

/** mySide 기준 상대 팀 id. 컨택 방이 아니면 null. */
function counterpartTeamId(block: { mySide: 'from' | 'to'; fromTeam: { id: string }; toTeam: { id: string } } | null) {
  if (!block) return null;
  return block.mySide === 'to' ? block.fromTeam.id : block.toTeam.id;
}

function storedShareCardView(value: Prisma.JsonValue | null) {
  const card = parseShareCard(value);
  return card ? snapshotShareCardView(card) : null;
}

function validationError(message: string, field: string) {
  return new BadRequestException({ code: 'VALIDATION_FAILED', message, details: { field } });
}

function participantNotFound() {
  return new NotFoundException({ code: 'NOT_FOUND', message: '채팅방 참여자를 찾을 수 없어요.' });
}

function stateConflict(message: string, code = 'STATE_CONFLICT') {
  return new ConflictException({ code, message });
}

function chatRoomRoute(roomId: string) {
  return `/chat/${roomId}`;
}

async function systemLineDisplayName(tx: Prisma.TransactionClient, userId: string): Promise<string> {
  const user = await tx.v1User.findUnique({
    where: { id: userId },
    select: { profile: { select: { nickname: true, displayName: true } } },
  });
  return user?.profile?.nickname ?? user?.profile?.displayName ?? '참여자';
}

/** A block is bilateral within chat, including list previews and delivery recipients. */
export function chatVisibleUserWhere(userId: string): Prisma.V1UserWhereInput {
  return {
    chatBlocksMade: { none: { blockedUserId: userId } },
    chatBlocksReceived: { none: { blockerUserId: userId } },
  };
}
