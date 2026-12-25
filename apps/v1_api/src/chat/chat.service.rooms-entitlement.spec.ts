import { Test } from '@nestjs/testing';
import type { Prisma, V1ChatRoomStatus, V1MatchStatus, V1TeamContact } from '@prisma/client';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ChatService } from './chat.service';
import { chatListSectionWhere } from './chat-room-sections';
import { ShareCardOverlay } from './share-cards/share-card.overlay';
import { ShareCardResolver } from './share-cards/share-card.resolve';
import { ChatRoomsQueryDto } from './dto/chat.dto';

type Row = Record<string, unknown>;
type RoomType = NonNullable<ChatRoomsQueryDto['roomType']>;
type Room = Row & {
  id: string; status: V1ChatRoomStatus; createdAt: Date; lastMessageAt: Date | null;
  participants: Row[]; messages: Row[];
  match: Row | null; team: Row | null; teamMatch: Row | null; teamContact: Row | null;
};
const viewer = { id: 'viewer', email: null, accountStatus: 'active', onboardingStatus: 'completed' } as const;
const createdAt = new Date('2026-10-01T00:00:00Z');
const sentAt = new Date('2026-10-02T00:00:00Z');
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

// Evaluate Prisma predicate semantics against changing rows, independently of the service's query shape.
// Unknown operators fail loudly rather than silently granting access.
function matches(value: unknown, condition: unknown): boolean {
  if (!isRow(condition)) return condition instanceof Date
    ? value instanceof Date && value.getTime() === condition.getTime() : value === condition;
  return Object.entries(condition).every(([key, expected]) => {
    switch (key) {
      case 'AND': return (Array.isArray(expected) ? expected : [expected]).every((part) => matches(value, part));
      case 'OR': return Array.isArray(expected) && expected.some((part) => matches(value, part));
      case 'NOT': return !(Array.isArray(expected) ? expected : [expected]).some((part) => matches(value, part));
      case 'is': return matches(value, expected);
      case 'some': return Array.isArray(value) && value.some((row) => matches(row, expected));
      case 'none': return Array.isArray(value) && !value.some((row) => matches(row, expected));
      case 'in': return Array.isArray(expected) && expected.includes(value);
      case 'notIn': return Array.isArray(expected) && !expected.includes(value);
      case 'not': return !matches(value, expected);
      case 'gte': return value instanceof Date && expected instanceof Date && value >= expected;
      case 'gt': return value instanceof Date && expected instanceof Date && value > expected;
      case 'lt': return (value instanceof Date && expected instanceof Date && value < expected)
        || (typeof value === 'string' && typeof expected === 'string' && value < expected);
      default:
        if (!isRow(value)) return false;
        if (!(key in value)) throw new Error(`Unsupported fake predicate field: ${key}`);
        return matches(value[key], expected);
    }
  });
}

function fixture(kind: RoomType, id = 'room-1', platform = false): Room {
  const memberships = [{ id: 'membership', userId: viewer.id, status: 'active', role: 'owner' }];
  const team = { id: `team-${id}`, name: `Title ${id}`, status: 'active', deletedAt: null, memberships };
  const awayTeam = { id: 'away-team', name: 'Away', status: 'active', deletedAt: null, memberships: [] };
  return {
    id, status: 'active', createdAt, updatedAt: createdAt, lastMessageAt: sentAt,
    matchId: kind === 'match' ? `match-${id}` : null,
    teamId: kind === 'team' ? team.id : null,
    teamMatchId: kind === 'team_match' ? `team-match-${id}` : null,
    teamContactId: kind === 'team_contact' ? `contact-${id}` : null,
    match: kind === 'match' ? {
      id: `match-${id}`, title: `Title ${id}`, status: 'recruiting' satisfies V1MatchStatus, deletedAt: null, hostUserId: 'host',
      participants: [{ userId: viewer.id, role: 'participant', status: 'active' }],
    } : null,
    team: kind === 'team' ? team : null,
    teamMatch: kind === 'team_match' ? {
      id: `team-match-${id}`, title: `Title ${id}`, deletedAt: null, status: 'matched', platformManaged: platform,
      hostTeamId: platform ? null : team.id, approvedApplicantTeamId: platform ? null : awayTeam.id,
      hostTeam: platform ? null : team, approvedApplicantTeam: platform ? null : awayTeam,
      createdByUserId: platform ? viewer.id : 'operator',
      createdByUser: { adminUser: { status: 'active', revokedAt: null, adminRole: 'ops', user: { accountStatus: 'active' } } },
    } : null,
    teamContact: kind === 'team_contact' ? {
      ...({ id: `contact-${id}`, fromTeamId: team.id, toTeamId: awayTeam.id, status: 'accepted',
        expiresAt: new Date('2026-10-03T00:00:00Z'), declineReason: null,
      } satisfies Pick<V1TeamContact, 'id' | 'fromTeamId' | 'toTeamId' | 'status' | 'expiresAt' | 'declineReason'>),
      fromTeam: team, toTeam: awayTeam,
    } : null,
    participants: [{ userId: viewer.id, status: 'active', visibleFromAt: createdAt, lastReadMessageId: null, pinnedAt: null, mutedUntil: null }],
    messages: [{ id: `message-${id}`, chatRoomId: id, senderUserId: 'sender', status: 'sent', messageType: 'text',
      sentAt, body: `Preview ${id}`, senderUser: { chatBlocksMade: [], chatBlocksReceived: [] } }],
  };
}

function relation(row: Row, key: string): Row {
  const value = row[key];
  if (!isRow(value)) throw new Error(`Missing fixture relation: ${key}`);
  return value;
}
function firstRelation(row: Row, key: string): Row {
  const value = row[key];
  if (!Array.isArray(value) || !isRow(value[0])) throw new Error(`Missing fixture rows: ${key}`);
  return value[0];
}

type OrderSpec = 'asc' | 'desc' | { sort: 'asc' | 'desc'; nulls?: 'first' | 'last' };

/** Generic ORDER BY over fixture rows — the order itself is what the pagination tests check. */
function compareBy(orderBy: Array<Record<string, OrderSpec>>) {
  return (a: Row, b: Row) => {
    for (const entry of orderBy) {
      const [field, spec] = Object.entries(entry)[0];
      const sort = typeof spec === 'string' ? spec : spec.sort;
      const nullsLast = typeof spec === 'string' ? sort === 'asc' : spec.nulls === 'last';
      const [left, right] = [a[field], b[field]];
      if (left === right || (left instanceof Date && right instanceof Date && left.getTime() === right.getTime())) continue;
      if (left === null || right === null) return (left === null) === nullsLast ? 1 : -1;
      const ascending = (left as Date | string) < (right as Date | string) ? -1 : 1;
      return sort === 'asc' ? ascending : -ascending;
    }
    return 0;
  };
}

async function world(rooms: Room[], schedules: Row[] = []) {
  const findMany = jest.fn(async (args: Prisma.V1ChatRoomFindManyArgs) => rooms
    .filter((room) => matches(room, args.where ?? {}))
    .sort(compareBy(args.orderBy as Array<Record<string, OrderSpec>>))
    .slice(0, args.take));
  const findFirst = jest.fn(async (args: Prisma.V1ChatRoomFindFirstArgs) => rooms.find((room) => matches(room, args.where ?? {})) ?? null);
  // The last-message SQL is covered against PostgreSQL in test/chat; here it echoes the fixture's
  // newest message so the row mapping is observable.
  const $queryRaw = jest.fn(async (_sql: TemplateStringsArray, _viewer: string, roomIds: string[]) => rooms
    .filter((room) => roomIds.includes(room.id) && room.messages[0])
    .map((room) => ({
      chatRoomId: room.id, id: room.messages[0].id, body: room.messages[0].body, sentAt: room.messages[0].sentAt,
      messageType: room.messages[0].messageType, shareCard: room.messages[0].shareCard ?? null,
    })));
  // Unread counts evaluate the real groupBy predicate over the fixture messages.
  const groupBy = jest.fn(async (args: { where: Prisma.V1ChatMessageWhereInput }) => {
    const counts = new Map<string, number>();
    for (const message of rooms.flatMap((room) => room.messages)) {
      const roomId = String(message.chatRoomId);
      if (matches(message, args.where)) counts.set(roomId, (counts.get(roomId) ?? 0) + 1);
    }
    return [...counts].map(([chatRoomId, count]) => ({ chatRoomId, _count: { _all: count } }));
  });
  const findSchedules = jest.fn(async () => schedules);
  const prisma = {
    v1ChatRoom: {
      findMany, findFirst, updateMany: jest.fn(async () => ({ count: 0 })),
      count: jest.fn(async (args: Prisma.V1ChatRoomCountArgs) => rooms.filter((room) => matches(room, args.where ?? {})).length),
    },
    v1TeamSchedule: { findMany: findSchedules },
    v1Team: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))) },
    v1TeamContact: { updateMany: jest.fn(async () => ({ count: 0 })) },
    v1ChatMessage: { groupBy, findMany: jest.fn(async () => []) },
    $queryRaw,
  };
  const module = await Test.createTestingModule({ providers: [ChatService, ShareCardResolver, ShareCardOverlay,
    { provide: PrismaService, useValue: prisma }, { provide: RealtimeGateway, useValue: {} },
    { provide: getLoggerToken(ChatService.name), useValue: {} },
  ] }).compile();
  return { service: module.get(ChatService), findMany, findSchedules, $queryRaw, prisma };
}

describe('ChatService.rooms current content access', () => {
  it.each<RoomType>(['match', 'team', 'team_match', 'team_contact'])('returns the real title and preview for an entitled %s user', async (kind) => {
    const { service } = await world([fixture(kind)]);
    const result = await service.rooms(viewer, { roomType: kind });
    expect(result.items).toMatchObject([{ roomId: 'room-1', title: kind === 'team_contact' ? 'Title room-1 ↔ Away' : 'Title room-1', createdAt, lastMessageAt: sentAt, lastMessage: { contentPreview: 'Preview room-1' }, unreadCount: 1 }]);
    expect(result.pageInfo).toEqual({ hasNext: false, nextCursor: null });
  });

  it.each<RoomType>(['match', 'team', 'team_match', 'team_contact'])('omits the room once %s entitlement is revoked', async (kind) => {
    const room = fixture(kind);
    switch (kind) {
      case 'match': firstRelation(relation(room, 'match'), 'participants').status = 'cancelled'; break;
      case 'team': firstRelation(relation(room, 'team'), 'memberships').status = 'left'; break;
      case 'team_match': firstRelation(relation(relation(room, 'teamMatch'), 'hostTeam'), 'memberships').role = 'member'; break;
      case 'team_contact': firstRelation(relation(relation(room, 'teamContact'), 'fromTeam'), 'memberships').role = 'member'; break;
    }
    const { service, $queryRaw } = await world([room]);
    expect(await service.rooms(viewer, { roomType: kind })).toEqual({ items: [], pageInfo: { hasNext: false, nextCursor: null } });
    // No preview is read for a room the viewer may not list.
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it.each(['revocation', 'support role'])('omits the platform operator room after admin %s', async (change) => {
    const room = fixture('team_match', 'platform', true);
    const admin = relation(relation(relation(room, 'teamMatch'), 'createdByUser'), 'adminUser');
    if (change === 'revocation') admin.revokedAt = sentAt; else admin.adminRole = 'support';
    const { service } = await world([room]);
    expect((await service.rooms(viewer, { roomType: 'team_match' })).items).toEqual([]);
  });

  it.each(['participant exit', 'archive', 'platform messages hidden'])('omits the room after %s', async (change) => {
    const room = fixture('team_match', 'platform', true);
    if (change === 'participant exit') room.participants[0].status = 'left';
    else if (change === 'archive') room.status = 'archived';
    else room.messages[0].status = 'hidden';
    const { service } = await world([room]);
    expect((await service.rooms(viewer, { roomType: 'team_match' })).items).toEqual([]);
  });

  it('pages in last-message order without gaps, skipping rooms the viewer lost', async () => {
    const at = (day: number) => new Date(`2026-10-0${day}T00:00:00Z`);
    const rooms = [fixture('team', 'a'), fixture('team', 'b'), fixture('team', 'c'), fixture('team', 'd')];
    rooms.forEach((room, index) => { room.lastMessageAt = at(index + 1); });
    // Same last-message time and creation time as c: id breaks the tie (d before c).
    rooms[3].lastMessageAt = at(3);
    firstRelation(relation(rooms[1], 'team'), 'memberships').status = 'left';
    const { service } = await world(rooms);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 5; guard++) {
      const page = await service.rooms(viewer, { roomType: 'team', limit: 1, cursor });
      seen.push(...page.items.map((item) => item.roomId));
      if (!page.pageInfo.hasNext) break;
      cursor = page.pageInfo.nextCursor ?? undefined;
    }
    expect(seen).toEqual(['d', 'c', 'a']);
  });

  it('keeps real-message rooms before null-message rooms across the cursor', async () => {
    const empty = fixture('team', 'new-empty'); empty.lastMessageAt = null; empty.messages = [];
    empty.createdAt = new Date('2026-10-03T00:00:00Z');
    const { service } = await world([empty, fixture('team', 'talked')]);
    const first = await service.rooms(viewer, { roomType: 'team', limit: 1 });
    expect(first.items.map((item) => item.roomId)).toEqual(['talked']);
    expect(first.pageInfo).toEqual({ hasNext: true, nextCursor: 'talked' });
    const second = await service.rooms(viewer, { roomType: 'team', limit: 1, cursor: 'talked' });
    expect(second.items).toMatchObject([{ roomId: 'new-empty', createdAt: empty.createdAt, lastMessageAt: null, lastMessage: null }]);
    expect(second.pageInfo).toEqual({ hasNext: false, nextCursor: null });
  });

  it('reports the room\'s own last message time as the sort key, apart from the preview the viewer may see', async () => {
    // The newest message came from someone the viewer cannot see, so the preview is an older one.
    const room = fixture('team', 'hidden-newest');
    room.lastMessageAt = new Date('2026-10-05T00:00:00Z');
    const { service } = await world([room]);
    const { items } = await service.rooms(viewer, { roomType: 'team' });
    expect(items).toMatchObject([{ roomId: 'hidden-newest', lastMessageAt: room.lastMessageAt, lastMessage: { sentAt } }]);
  });

  it('keeps disappeared cursors at the end instead of restarting the list', async () => {
    const lost = fixture('team', 'lost');
    firstRelation(relation(lost, 'team'), 'memberships').status = 'left';
    // The left room is the newest one, so a cursor that still resolved to it would continue into the visible room.
    const visible = fixture('team');
    visible.lastMessageAt = new Date(Date.now() - 3_600_000);
    lost.lastMessageAt = new Date();
    const { service } = await world([visible, lost]);
    expect(await service.rooms(viewer, { roomType: 'team', cursor: 'missing' })).toEqual({ items: [], pageInfo: { hasNext: false, nextCursor: null } });
    expect(await service.rooms(viewer, { roomType: 'team', cursor: 'lost' })).toEqual({ items: [], pageInfo: { hasNext: false, nextCursor: null } });
  });

  it('공유 카드가 마지막 메시지인 방의 미리보기는 읽는 방 기준으로 낸다 — 공개가 아닌 팀 일정 제목은 그 팀의 방에서만', async () => {
    const card = { kind: 'team_schedule', targetId: 'sch-1', title: '비공개 훈련 010-1234-5678', startAt: null, place: null, sub: null, route: '/teams/team-a/schedules/sch-1' };
    const withShare = (room: Room) => {
      room.messages = [{ ...room.messages[0], messageType: 'share', body: `[일정] ${card.title}`, shareCard: card }];
      return room;
    };
    const own = withShare(fixture('team', 'a'));
    const foreign = withShare(fixture('match', 'm'));
    const { service, findSchedules } = await world([own, foreign], [{ id: 'sch-1', teamId: 'team-a', teamMatchId: null, visibility: 'TEAM' }]);

    const result = await service.rooms(viewer, {});

    const previews = Object.fromEntries(result.items.map((item) => [item.roomId, item.lastMessage?.contentPreview]));
    expect(previews).toEqual({ a: '[일정] 비공개 훈련 ***-****-****', m: '[일정] 팀 일정' });
    expect(findSchedules).toHaveBeenCalledTimes(1);
  });

  it('스냅숏이 손상된 공유 메시지가 마지막이면 미리보기는 저장된 원문 본문 대신 일반 문구다', async () => {
    const room = fixture('match', 'm');
    room.messages = [{ ...room.messages[0], messageType: 'share', body: '[일정] 비공개 훈련 010-1234-5678', shareCard: { kind: 'team_schedule' } }];
    const { service } = await world([room]);

    const result = await service.rooms(viewer, {});

    expect(result.items[0].lastMessage?.contentPreview).toBe('[공유] 볼 수 없는 항목이에요');
  });

  it('마지막 메시지가 초대 링크를 담은 글이면 미리보기는 토큰을 가리고, 같은 글의 앞부분은 그대로 보인다', async () => {
    const room = fixture('match', 'm');
    const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    room.messages = [{ ...room.messages[0], messageType: 'text', body: `우리 팀 와요 https://teameet.co.kr/invite/${token}`, shareCard: null }];
    const { service } = await world([room]);

    const result = await service.rooms(viewer, {});

    expect(result.items[0].lastMessage?.contentPreview).toBe('우리 팀 와요 https://teameet.co.kr/invite/[redacted]');
  });

  it.each(['room list', 'summary'])('propagates a failure from the %s query', async (query) => {
    const { service, findMany, $queryRaw } = await world([fixture('team')]);
    (query === 'room list' ? findMany : $queryRaw).mockRejectedValueOnce(new Error('Database unavailable'));
    await expect(service.rooms(viewer, { roomType: 'team' })).rejects.toThrow('Database unavailable');
  });

  // Contact expiry has no cron and GET /chat/rooms does not write, so an ended contact whose room row is
  // still active must already read as archived.
  it.each([
    ['declined', '2026-10-03T00:00:00Z', 'archived'],
    ['withdrawn', '2026-10-03T00:00:00Z', 'archived'],
    ['expired', '2026-10-03T00:00:00Z', 'archived'],
    ['requested', '2000-01-01T00:00:00Z', 'archived'],
    ['requested', '2999-01-01T00:00:00Z', 'active'],
    ['accepted', '2000-01-01T00:00:00Z', 'active'],
  ])('lists an active-row room of a %s contact (expires %s) under %s, without writing', async (contactStatus, expiresAt, listedUnder) => {
    const room = fixture('team_contact');
    Object.assign(relation(room, 'teamContact'), { status: contactStatus, expiresAt: new Date(expiresAt) });
    const { service, prisma } = await world([room, fixture('team', 'plain')]);

    const active = await service.rooms(viewer, {});
    const archived = await service.rooms(viewer, { status: 'archived' });

    const listed = listedUnder === 'active' ? active : archived;
    const other = listedUnder === 'active' ? archived : active;
    expect(listed.items.find((item) => item.roomId === room.id)).toMatchObject({ status: listedUnder });
    expect(other.items.map((item) => item.roomId)).not.toContain(room.id);
    // Rooms without a contact are unaffected by the contact branch.
    expect(active.items.map((item) => item.roomId)).toContain('plain');
    expect(archived.items.map((item) => item.roomId)).not.toContain('plain');
    expect(prisma.v1ChatRoom.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1TeamContact.updateMany).not.toHaveBeenCalled();
  });
});

// A row's `canLeave` is the room detail's rule (`leaveBlockCode`): the swipe action must never offer a leave that the
// endpoint refuses, and must not hide one it allows. Every room kind and both sides of each rule sit in one list.
describe('ChatService.rooms canLeave', () => {
  const canLeaveByRoom = (items: Array<{ roomId: string; canLeave: boolean }>) => Object.fromEntries(items.map((item) => [item.roomId, item.canLeave]));

  it('answers each row with the leave rule of its own room, in one page', async () => {
    const endedContact = fixture('team_contact', 'ended-contact');
    Object.assign(relation(endedContact, 'teamContact'), { status: 'declined' });
    const expiredRequest = fixture('team_contact', 'expired-request');
    Object.assign(relation(expiredRequest, 'teamContact'), { status: 'requested', expiresAt: new Date('2000-01-01T00:00:00Z') });
    const { service } = await world([
      fixture('team', 'team'),
      fixture('match', 'personal'),
      fixture('team_match', 'platform-mine', true),
      fixture('team_match', 'plain-team-match'),
      fixture('team_contact', 'open-contact'),
      endedContact,
      expiredRequest,
    ]);

    const active = await service.rooms(viewer, {});
    const archived = await service.rooms(viewer, { status: 'archived' });

    expect(canLeaveByRoom(active.items)).toEqual({
      team: false,
      personal: true,
      'platform-mine': false,
      'plain-team-match': true,
      'open-contact': false,
    });
    // A contact that ended (declined, or a request past its expiry) can be left even though its room row is still active.
    expect(canLeaveByRoom(archived.items)).toEqual({ 'ended-contact': true, 'expired-request': true });
  });
});

// The list splits into "active" and a collapsed "ended" group of match rooms that are over and quiet. Each room sits
// in exactly one of them, at the three-day boundary and for every kind of room.
describe('ChatService.rooms ended-match section', () => {
  const HOUR = 3_600_000;
  const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
  const idsOf = (items: Array<{ roomId: string }>) => items.map((item) => item.roomId);

  function matchRoom(id: string, matchStatus: V1MatchStatus, lastMessageAt: Date | null, createdAt: Date = ago(24 * 60)): Room {
    const room = fixture('match', id);
    Object.assign(relation(room, 'match'), { status: matchStatus });
    Object.assign(room, { lastMessageAt, createdAt });
    return room;
  }

  function sectionRooms(): Room[] {
    const completedQuiet = matchRoom('completed-quiet', 'completed', ago(72 + 1));
    const completedFresh = matchRoom('completed-fresh', 'completed', ago(72 - 1));
    const cancelledNeverTalkedOld = matchRoom('cancelled-never-talked-old', 'cancelled', null, ago(96));
    const cancelledNeverTalkedNew = matchRoom('cancelled-never-talked-new', 'cancelled', null, ago(1));
    const openQuiet = matchRoom('open-quiet', 'recruiting', ago(24 * 30));
    const pinned = matchRoom('completed-quiet-pinned', 'completed', ago(96));
    pinned.participants[0].pinnedAt = ago(5);
    const teamQuiet = fixture('team', 'team-quiet');
    teamQuiet.lastMessageAt = ago(24 * 30);
    const teamMatchQuiet = fixture('team_match', 'team-match-completed-quiet');
    Object.assign(relation(teamMatchQuiet, 'teamMatch'), { status: 'completed' });
    teamMatchQuiet.lastMessageAt = ago(24 * 10);
    return [completedQuiet, completedFresh, cancelledNeverTalkedOld, cancelledNeverTalkedNew, openQuiet, pinned, teamQuiet, teamMatchQuiet];
  }

  it('puts a room in exactly one section: ended only when its match is over, quiet for three days and not pinned', async () => {
    const { service } = await world(sectionRooms());

    const all = idsOf((await service.rooms(viewer, {})).items);
    const ended = await service.rooms(viewer, { section: 'ended' });
    const active = await service.rooms(viewer, { section: 'active' });

    expect(idsOf(ended.items)).toEqual(['completed-quiet', 'team-match-completed-quiet', 'cancelled-never-talked-old']);
    expect(idsOf(active.items)).toEqual(expect.arrayContaining([
      'completed-fresh', 'cancelled-never-talked-new', 'open-quiet', 'completed-quiet-pinned', 'team-quiet',
    ]));
    expect(active.items).toHaveLength(5);
    expect([...idsOf(ended.items), ...idsOf(active.items)].sort()).toEqual([...all].sort());
  });

  it('sizes the ended group on the active list only, and keeps the unsectioned list as it was', async () => {
    const { service } = await world(sectionRooms());

    const active = await service.rooms(viewer, { section: 'active' });
    const ended = await service.rooms(viewer, { section: 'ended' });
    const unsectioned = await service.rooms(viewer, {});

    expect(active.endedCount).toBe(3);
    expect('endedCount' in ended).toBe(false);
    expect('endedCount' in unsectioned).toBe(false);
    expect(unsectioned.items).toHaveLength(8);
  });

  it('keeps sizing the ended group on an active page whose cursor room has left the list', async () => {
    const { service } = await world(sectionRooms());

    const page = await service.rooms(viewer, { section: 'active', cursor: 'missing' });

    expect(page).toEqual({ items: [], pageInfo: { hasNext: false, nextCursor: null }, endedCount: 3 });
  });

  it('brings an ended room back to the active list as soon as a new message arrives', async () => {
    const rooms = sectionRooms();
    const { service } = await world(rooms);
    expect(idsOf((await service.rooms(viewer, { section: 'ended' })).items)).toContain('completed-quiet');

    rooms[0].lastMessageAt = new Date();

    expect(idsOf((await service.rooms(viewer, { section: 'ended' })).items)).not.toContain('completed-quiet');
    const active = await service.rooms(viewer, { section: 'active' });
    expect(idsOf(active.items)[0]).toBe('completed-quiet');
    expect(active.endedCount).toBe(2);
  });

  it('applies the room type filter to both the group and its count, and never groups a team room', async () => {
    const { service } = await world(sectionRooms());

    const teamEnded = await service.rooms(viewer, { roomType: 'team', section: 'ended' });
    const teamActive = await service.rooms(viewer, { roomType: 'team', section: 'active' });
    const teamMatchActive = await service.rooms(viewer, { roomType: 'team_match', section: 'active' });

    expect(teamEnded.items).toEqual([]);
    expect(idsOf(teamActive.items)).toEqual(['team-quiet']);
    expect(teamActive.endedCount).toBe(0);
    expect(teamMatchActive.items).toEqual([]);
    expect(teamMatchActive.endedCount).toBe(1);
  });

  describe('pinned rooms on the active list', () => {
    const teamRoom = (id: string, hoursAgo: number, pinned: boolean) => {
      const room = fixture('team', id);
      room.lastMessageAt = ago(hoursAgo);
      if (pinned) room.participants[0].pinnedAt = ago(1);
      return room;
    };
    // Both pins are older than every other room, so list order alone would leave them on the last pages.
    const rooms = () => [
      teamRoom('new-1', 1, false), teamRoom('new-2', 2, false), teamRoom('new-3', 3, false), teamRoom('new-4', 4, false),
      teamRoom('new-5', 5, false), teamRoom('pin-newer', 100, true), teamRoom('pin-older', 200, true),
    ];

    it('carries every pin on the first page on top of the limit, then pages only the other rooms', async () => {
      const { service } = await world(rooms());

      const first = await service.rooms(viewer, { section: 'active', limit: 2 });
      expect(idsOf(first.items)).toEqual(['new-1', 'new-2', 'pin-newer', 'pin-older']);
      expect(first.pageInfo).toEqual({ hasNext: true, nextCursor: 'new-2' });

      const second = await service.rooms(viewer, { section: 'active', limit: 2, cursor: 'new-2' });
      expect(idsOf(second.items)).toEqual(['new-3', 'new-4']);
      const third = await service.rooms(viewer, { section: 'active', limit: 2, cursor: 'new-4' });
      expect(idsOf(third.items)).toEqual(['new-5']);
      expect(third.pageInfo).toEqual({ hasNext: false, nextCursor: null });
    });

    it('has no next page when only the pins exceed the limit', async () => {
      const { service } = await world([teamRoom('new-1', 1, false), teamRoom('pin-a', 2, true), teamRoom('pin-b', 3, true)]);

      const page = await service.rooms(viewer, { section: 'active', limit: 1 });

      expect(idsOf(page.items)).toEqual(['new-1', 'pin-a', 'pin-b']);
      expect(page.pageInfo).toEqual({ hasNext: false, nextCursor: null });
    });

    it('pages the pins beyond 50 like any other room, so none is missing or repeated', async () => {
      const pins = Array.from({ length: 53 }, (_, index) => teamRoom(`pin-${index}`, index + 1, true));
      const { service } = await world([...pins, teamRoom('plain', 100, false)]);

      const first = await service.rooms(viewer, { section: 'active', limit: 2 });
      expect(idsOf(first.items)).toEqual(pins.slice(0, 52).map((room) => room.id));
      expect(first.pageInfo).toEqual({ hasNext: true, nextCursor: 'pin-51' });

      const second = await service.rooms(viewer, { section: 'active', limit: 2, cursor: 'pin-51' });
      expect(idsOf(second.items)).toEqual(['pin-52', 'plain']);
      expect(second.pageInfo).toEqual({ hasNext: false, nextCursor: null });
    });

    it('leaves the unsectioned list in plain list order', async () => {
      const { service } = await world(rooms());

      expect(idsOf((await service.rooms(viewer, { limit: 2 })).items)).toEqual(['new-1', 'new-2']);
    });
  });

  it('pages the ended group with its own cursor, with no gap or repeat', async () => {
    const rooms = [96, 120, 144, 168, 192].map((hours, index) => matchRoom(`ended-${index}`, 'completed', ago(hours)));
    const { service } = await world([...rooms, matchRoom('live', 'recruiting', ago(1))]);

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 6; guard++) {
      const page = await service.rooms(viewer, { section: 'ended', limit: 2, cursor });
      seen.push(...idsOf(page.items));
      if (!page.pageInfo.hasNext) break;
      cursor = page.pageInfo.nextCursor ?? undefined;
    }

    expect(seen).toEqual(['ended-0', 'ended-1', 'ended-2', 'ended-3', 'ended-4']);
  });

  it('keeps paging the ended group when the cursor room has moved to the active list, and ends it when the room is gone', async () => {
    const rooms = [96, 120, 144, 168, 192].map((hours, index) => matchRoom(`ended-${index}`, 'completed', ago(hours)));
    const { service } = await world(rooms);
    const first = await service.rooms(viewer, { section: 'ended', limit: 2 });
    expect(idsOf(first.items)).toEqual(['ended-0', 'ended-1']);

    // A new message on the last room of page one takes it out of the group.
    rooms[1].lastMessageAt = new Date();
    const seen: string[] = [];
    let cursor = first.pageInfo.nextCursor ?? undefined;
    for (let guard = 0; guard < 6 && cursor; guard++) {
      const page = await service.rooms(viewer, { section: 'ended', limit: 2, cursor });
      seen.push(...idsOf(page.items));
      cursor = page.pageInfo.hasNext ? page.pageInfo.nextCursor ?? undefined : undefined;
    }

    // The rooms after it are all reached. The moved room now sits at the front of the list, so the page it opened
    // starts with a room already delivered (clients drop it by roomId).
    expect(seen).toEqual(['ended-0', 'ended-2', 'ended-3', 'ended-4']);
    expect(idsOf((await service.rooms(viewer, { section: 'active' })).items)).toContain('ended-1');
    expect(await service.rooms(viewer, { section: 'ended', cursor: 'missing' })).toEqual({ items: [], pageInfo: { hasNext: false, nextCursor: null } });
  });

  // A cancelled team match never reaches the section filter: entitlement lists team-match rooms only from `matched` on.
  it.each([
    ['completed', true], ['matched', false], ['recruiting', false], ['cancelled', false],
  ])('puts a quiet team match room in the ended group only when the match is completed (%s: %s)', (status, ended) => {
    const room = fixture('team_match', `team-match-${status}`);
    Object.assign(relation(room, 'teamMatch'), { status });
    room.lastMessageAt = ago(24 * 10);

    expect(matches(room, chatListSectionWhere('ended', viewer.id, new Date()))).toBe(ended);
    expect(matches(room, chatListSectionWhere('active', viewer.id, new Date()))).toBe(!ended);
  });

  it('rejects a section on the archived list', async () => {
    const { service } = await world([fixture('team')]);
    await expect(service.rooms(viewer, { section: 'ended', status: 'archived' })).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
  });
});
