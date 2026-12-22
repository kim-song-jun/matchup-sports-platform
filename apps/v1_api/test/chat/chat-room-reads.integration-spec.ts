import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { getLoggerToken } from 'nestjs-pino';
import { ChatService } from '../../src/chat/chat.service';
import { ShareCardOverlay } from '../../src/chat/share-cards/share-card.overlay';
import { ShareCardResolver } from '../../src/chat/share-cards/share-card.resolve';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RealtimeGateway } from '../../src/realtime/realtime.gateway';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';
import { seedCup, seedFixture, seedInviteLink, seedPlayer } from '../fixtures/chat-share-link';

const as = (id: string) => ({ id, email: null, accountStatus: 'active' as const, onboardingStatus: 'completed' as const });
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 9, minute));

describe('chat list summaries, read counts and per-request query budget with PostgreSQL', () => {
  let prisma: PrismaClient<{ log: [{ emit: 'event'; level: 'query' }] }>;
  let service: ChatService;
  let statements: string[] = [];
  let sportId: string;
  let regionId: string;

  const previousSecret = process.env.V1_SESSION_SECRET;

  beforeAll(async () => {
    process.env.V1_SESSION_SECRET = 'integration-chat-room-reads-secret-0123456789';
    prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
    prisma.$on('query', (event) => { statements.push(event.query); });
    await createChatSafetyFixture(prisma);
    const moduleRef = await Test.createTestingModule({ providers: [
      ChatService,
      ShareCardResolver,
      ShareCardOverlay,
      { provide: PrismaService, useValue: prisma },
      { provide: RealtimeGateway, useValue: { emitToUser: jest.fn() } },
      { provide: getLoggerToken(ChatService.name), useValue: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } },
    ] }).compile();
    service = moduleRef.get(ChatService);
    const fixtureTeam = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    if (!fixtureTeam.regionId) throw new Error('chat safety fixture team needs a region');
    sportId = fixtureTeam.sportId;
    regionId = fixtureTeam.regionId;
  });
  afterAll(async () => {
    await prisma.$disconnect();
    if (previousSecret === undefined) delete process.env.V1_SESSION_SECRET;
    else process.env.V1_SESSION_SECRET = previousSecret;
  });

  const statementsOf = async (run: () => Promise<unknown>) => { statements = []; await run(); return statements; };
  const statementsFor = async (run: () => Promise<unknown>) => (await statementsOf(run)).length;

  async function teamRoom(name: string, memberIds: string[], lastMessageAt: Date | null = null) {
    const team = await prisma.v1Team.create({ data: {
      ownerUserId: memberIds[0], sportId, regionId, name,
      memberships: { create: memberIds.map((userId, index) => ({ userId, role: index === 0 ? 'owner' : 'member' })) },
    } });
    return prisma.v1ChatRoom.create({ data: {
      teamId: team.id, lastMessageAt,
      participants: { create: memberIds.map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
    } });
  }
  const say = (chatRoomId: string, senderUserId: string, body: string, sentAt: Date) =>
    prisma.v1ChatMessage.create({ data: { chatRoomId, senderUserId, body, sentAt } });
  const rowFor = async (viewer: string, roomId: string) =>
    (await service.rooms(as(viewer), { roomType: 'team', limit: 50 })).items.find((item) => item.roomId === roomId);

  it('previews the newest message the viewer may see and counts unread past blocks in both directions', async () => {
    // Viewer blocked the newest sender.
    const viewerBlocked = await teamRoom('Reads viewer blocks', [ids.a, ids.b, ids.c], at(2));
    await say(viewerBlocked.id, ids.c, 'c early', at(1));
    await say(viewerBlocked.id, ids.b, 'b late', at(2));
    // The newest sender blocked the viewer.
    const senderBlocked = await teamRoom('Reads sender blocks', [ids.a, ids.outsider, ids.c], at(4));
    await say(senderBlocked.id, ids.c, 'c2 early', at(3));
    await say(senderBlocked.id, ids.outsider, 'outsider late', at(4));
    await prisma.v1ChatUserBlock.createMany({ data: [
      { blockerUserId: ids.a, blockedUserId: ids.b },
      { blockerUserId: ids.outsider, blockedUserId: ids.a },
    ] });

    expect(await rowFor(ids.a, viewerBlocked.id)).toMatchObject({ lastMessage: { contentPreview: 'c early' }, unreadCount: 1 });
    expect(await rowFor(ids.a, senderBlocked.id)).toMatchObject({ lastMessage: { contentPreview: 'c2 early' }, unreadCount: 1 });
    // Members outside the block pairs still see the blocked sender's newer message.
    expect(await rowFor(ids.c, viewerBlocked.id)).toMatchObject({ lastMessage: { contentPreview: 'b late' }, unreadCount: 1 });
    expect(await rowFor(ids.c, senderBlocked.id)).toMatchObject({ lastMessage: { contentPreview: 'outsider late' }, unreadCount: 1 });

    // Per-message unread: b's message waits only on c (a and b are blocked); c's waits on a and b.
    const history = await service.messages(as(ids.c), viewerBlocked.id, { limit: 50 });
    expect(history.items.map((item) => [item.content, item.unreadCount])).toEqual([['b late', 1], ['c early', 2]]);

    // Reading clears exactly the read part and stays bounded by the visibility start.
    const early = history.items.find((item) => item.content === 'c early')!;
    await service.updateMe(as(ids.a), viewerBlocked.id, { lastReadMessageId: early.messageId });
    expect(await rowFor(ids.a, viewerBlocked.id)).toMatchObject({ unreadCount: 0 });
    await prisma.v1ChatRoomParticipant.update({
      where: { chatRoomId_userId: { chatRoomId: senderBlocked.id, userId: ids.a } }, data: { visibleFromAt: at(5) },
    });
    expect(await rowFor(ids.a, senderBlocked.id)).toMatchObject({ lastMessage: null, unreadCount: 0 });
  });

  it('orders messages by (sent_at, id) so a cursor inside one millisecond neither skips nor repeats', async () => {
    // c and b are outside every block pair the previous test created.
    const room = await teamRoom('Reads same instant', [ids.c, ids.b], at(10));
    for (const body of ['one', 'two', 'three', 'four']) await say(room.id, ids.b, body, at(10));
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 6; guard++) {
      const page = await service.messages(as(ids.c), room.id, { limit: 1, cursor });
      seen.push(...page.items.map((item) => item.messageId));
      if (!page.pageInfo.hasNext) break;
      cursor = page.pageInfo.nextCursor ?? undefined;
    }
    const expected = (await prisma.v1ChatMessage.findMany({ where: { chatRoomId: room.id }, select: { id: true } }))
      .map((message) => message.id).sort().reverse();
    expect(seen).toEqual(expected);
  });

  it('catching up with direction=after returns the unread counts of the viewer\'s own messages from receiptsFrom through the cursor', async () => {
    const room = await teamRoom('Reads catch-up receipts', [ids.c, ids.b], at(44));
    const first = await say(room.id, ids.c, 'c first', at(40));
    await say(room.id, ids.b, 'b reply', at(41));
    const read = await say(room.id, ids.c, 'c read', at(42));
    const unread = await say(room.id, ids.c, 'c unread', at(43));
    const arrived = await say(room.id, ids.b, 'b new', at(44));
    await service.updateMe(as(ids.b), room.id, { lastReadMessageId: read.id });
    const other = await teamRoom('Reads catch-up other room', [ids.c, ids.b], at(45));
    const foreign = await say(other.id, ids.c, 'elsewhere', at(45));

    const page = await service.messages(as(ids.c), room.id, { direction: 'after', cursor: unread.id, receiptsFrom: first.id, limit: 50 });
    expect(page.items.map((item) => item.messageId)).toEqual([arrived.id]);
    // b's message in the window is not the viewer's; the cursor itself is included.
    expect(page.receipts).toEqual([
      { messageId: unread.id, unreadCount: 1 },
      { messageId: read.id, unreadCount: 0 },
      { messageId: first.id, unreadCount: 0 },
    ]);

    // Only a catch-up that asks gets receipts; a bound outside the room yields none.
    expect(await service.messages(as(ids.c), room.id, { direction: 'after', cursor: unread.id, limit: 50 })).not.toHaveProperty('receipts');
    expect(await service.messages(as(ids.c), room.id, { cursor: unread.id, receiptsFrom: first.id, limit: 50 })).not.toHaveProperty('receipts');
    expect((await service.messages(as(ids.c), room.id, { direction: 'after', cursor: unread.id, receiptsFrom: foreign.id, limit: 50 })).receipts).toEqual([]);

    // Query budget (a newest page is 11, see below): the bounds and the viewer's messages add 2, and the read-count query
    // runs once more for the viewer when none of the page's messages is theirs.
    expect(await statementsFor(() => service.messages(as(ids.c), room.id, { direction: 'after', cursor: read.id, receiptsFrom: first.id, limit: 50 }))).toBeLessThanOrEqual(11 + 2);
    expect(await statementsFor(() => service.messages(as(ids.c), room.id, { direction: 'after', cursor: unread.id, receiptsFrom: first.id, limit: 50 }))).toBeLessThanOrEqual(11 + 3);
  });

  it('receiptsFrom may reach back over many pages: the newest 100 own messages come back, at the cost of a short span', async () => {
    const room = await teamRoom('Reads receipts far back', [ids.c, ids.b], at(55));
    const base = Date.UTC(2026, 11, 2);
    await prisma.v1ChatMessage.createMany({ data: Array.from({ length: 130 }, (_, n) => (
      { chatRoomId: room.id, senderUserId: ids.c, body: `c ${n}`, sentAt: new Date(base + n * 1000) }
    )) });
    const sent = await prisma.v1ChatMessage.findMany({ where: { chatRoomId: room.id }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], select: { id: true } });
    const oldest = sent[0].id;
    const newest = sent[129].id;
    const near = sent[127].id;

    const far = await service.messages(as(ids.c), room.id, { direction: 'after', cursor: newest, receiptsFrom: oldest, limit: 50 });
    expect(far.receipts?.map((receipt) => receipt.messageId)).toEqual(sent.slice(30).map((message) => message.id).reverse());
    const short = await service.messages(as(ids.c), room.id, { direction: 'after', cursor: newest, receiptsFrom: near, limit: 50 });
    expect(short.receipts).toHaveLength(3);

    // Reaching back costs rows, not statements: the same two lookups as the short span.
    const farCost = await statementsFor(() => service.messages(as(ids.c), room.id, { direction: 'after', cursor: newest, receiptsFrom: oldest, limit: 50 }));
    const shortCost = await statementsFor(() => service.messages(as(ids.c), room.id, { direction: 'after', cursor: newest, receiptsFrom: near, limit: 50 }));
    expect(farCost).toBe(shortCost);
  });

  it('a newest or catch-up page carries a block version that changes on every block or unblock involving the viewer', async () => {
    const room = await teamRoom('Reads safety version', [ids.c, ids.b], at(46));
    const said = await say(room.id, ids.b, 'b says', at(46));
    const version = async () => (await service.messages(as(ids.c), room.id, { limit: 50 })).safetyVersion;
    const before = await version();
    expect(before).toEqual(expect.any(String));
    expect((await service.messages(as(ids.c), room.id, { direction: 'after', cursor: said.id, limit: 50 })).safetyVersion).toBe(before);
    // An older page carries it too.
    expect((await service.messages(as(ids.c), room.id, { cursor: said.id, limit: 50 })).safetyVersion).toBe(before);

    // Someone else's block leaves it alone; a block on the viewer changes it; removing that block changes it again.
    await prisma.v1ChatUserBlock.create({ data: { blockerUserId: ids.outsider, blockedUserId: ids.b } });
    expect(await version()).toBe(before);
    await prisma.v1ChatUserBlock.create({ data: { blockerUserId: ids.b, blockedUserId: ids.c } });
    const blocked = await version();
    expect(blocked).not.toBe(before);
    await prisma.v1ChatUserBlock.delete({ where: { blockerUserId_blockedUserId: { blockerUserId: ids.b, blockedUserId: ids.c } } });
    const unblocked = await version();
    expect(unblocked).not.toBe(blocked);
    await prisma.v1ChatUserBlock.delete({ where: { blockerUserId_blockedUserId: { blockerUserId: ids.outsider, blockedUserId: ids.b } } });
  });

  it('previews a share card as its card text with contact numbers masked, not the stored body', async () => {
    const room = await teamRoom('Reads share preview', [ids.c, ids.b], at(12));
    // The preview reads the live target, so the card needs a real match.
    const match = await prisma.v1Match.create({ data: {
      hostUserId: ids.b, sportId, regionId, title: '연락 010-1234-5678 주세요', placeName: 'Court', startAt: new Date('2030-01-01T12:00:00Z'), maxParticipants: 10,
    } });
    await prisma.v1ChatMessage.create({ data: {
      chatRoomId: room.id, senderUserId: ids.b, messageType: 'share', sentAt: at(12),
      body: '[매치] 연락 010-1234-5678 주세요',
      shareCard: { kind: 'match', targetId: match.id, title: '연락 010-1234-5678 주세요', startAt: null, place: null, sub: null, route: `/matches/${match.id}` },
    } });
    expect(await rowFor(ids.c, room.id)).toMatchObject({ lastMessage: { contentPreview: '[매치] 연락 ***-****-**** 주세요' } });
  });

  it('adds a fixed number of statements for share cards however many are on the page', async () => {
    const startAt = new Date('2030-01-01T12:00:00Z');
    // `last` decides which kind the room list previews, so the kinds on the list page are the same however many rooms there are.
    type CardKind = 'match' | 'team_match' | 'team' | 'team_schedule' | 'tournament' | 'fixture' | 'team_invite' | 'player_card';
    const cardRoom = async (name: string, count: number, minute: number, last: CardKind) => {
      const room = await teamRoom(name, [ids.c, ids.b], at(minute));
      for (let index = 0; index < count; index++) {
        const label = `${name} ${index}`;
        const match = await prisma.v1Match.create({ data: { hostUserId: ids.b, sportId, regionId, title: label, placeName: 'Court', startAt, maxParticipants: 10 } });
        const teamMatch = await prisma.v1TeamMatch.create({ data: { title: label, sportId, regionId, placeName: 'Court', startAt, hostTeamId: ids.team, createdByUserId: ids.b, platformManaged: false } });
        const target = await prisma.v1Team.create({ data: { ownerUserId: ids.b, sportId, regionId, name: label } });
        // A PRIVATE schedule linked to a team match, read by the room team's owner: the schedule lookup runs every optional batch.
        const schedule = await prisma.v1TeamSchedule.create({ data: {
          teamId: room.teamId!, teamMatchId: teamMatch.id, title: label, type: 'MATCH', startAt, endAt: new Date(startAt.getTime() + 3_600_000), timezone: 'Asia/Seoul', visibility: 'PRIVATE',
        } });
        // A public cup with a published fixture, an invite link to the target team and a player: the pasted-address kinds.
        const axis = { sportId, regionId, ownerUserId: ids.b, homeTeamId: room.teamId!, awayTeamId: target.id };
        const cup = await seedCup(prisma, axis, { title: label });
        const fixture = await seedFixture(prisma, axis, { id: cup, league: false }, { title: label, number: 1 });
        const invite = await seedInviteLink(prisma, { teamId: target.id, createdByUserId: ids.b });
        const player = await seedPlayer(prisma, { nickname: label });
        const cards: Array<[CardKind, string, string]> = [
          ['match', match.id, `/matches/${match.id}`], ['team_match', teamMatch.id, `/team-matches/${teamMatch.id}`], ['team', target.id, `/teams/${target.id}`],
          ['team_schedule', schedule.id, `/teams/${room.teamId}/schedules/${schedule.id}`],
          ['tournament', cup, `/tournaments/${cup}`], ['fixture', fixture, `/tournaments/${cup}/matches/${fixture}`],
          ['team_invite', invite.id, `/invite/${invite.token}`], ['player_card', player, `/users/${player}/card`],
        ];
        for (const [kind, targetId, route] of cards) {
          const pasted = ['tournament', 'fixture', 'team_invite', 'player_card'].includes(kind);
          await prisma.v1ChatMessage.create({ data: {
            chatRoomId: room.id, senderUserId: ids.b, ...(pasted ? {} : { messageType: 'share' }), sentAt: new Date(at(minute).getTime() + (kind === last ? 1000 : 0)), body: `[${kind}] ${label}`,
            shareCard: {
              v: 2, kind, targetId, route, title: label, startAt: null, place: null, sub: null, sportCode: 'futsal', imageUrl: null, avatar: false, source: pasted ? 'link' : 'pick',
              ...(kind === 'player_card' ? { extra: { overall: 60, appearances: 3, tier: 'bronze' } } : {}),
            },
          } });
        }
      }
      return room;
    };
    // Statements per page are decided by the kinds present, not by how many cards there are.
    const small = await cardRoom('Share small', 2, 40, 'match');
    const large = await cardRoom('Share large', 6, 41, 'team_match');
    await cardRoom('Share third', 1, 42, 'team');
    await cardRoom('Share fourth', 1, 44, 'team_schedule');
    for (const [index, kind] of (['tournament', 'fixture', 'team_invite', 'player_card'] as const).entries()) await cardRoom(`Share pasted ${kind}`, 1, 45 + index, kind);
    const smallPage = await service.messages(as(ids.c), small.id, { limit: 50 });
    const largePage = await service.messages(as(ids.c), large.id, { limit: 50 });
    expect(smallPage.items).toHaveLength(16);
    expect(largePage.items).toHaveLength(48);
    // A cup in progress is live, its fixture has not started, and the PRIVATE schedule reads as scheduled.
    const stateOf: Record<string, string> = { team_schedule: 'scheduled', tournament: 'live', fixture: 'scheduled' };
    expect(largePage.items.map((item) => [item.shareCard?.kind, item.shareCard?.live?.state]).every(([kind, state]) => state === (stateOf[kind as string] ?? 'open'))).toBe(true);

    // Prisma runs each selected relation as its own statement, so the page's own reads (11, as in the budget test below) plus the
    // most the overlay can add when every optional batch runs: matches 5 (rows, sport, the viewer's participation and
    // application, participant tally), team matches 3 (rows, sport, game), teams 5 (rows, sport, region, profile, recruitment),
    // team roles 1, schedules 6 (rows, guest recruitment, the viewer's attendance, live teams, hidden team matches, the viewer's roles in the schedule teams), tournaments 3 (rows, sport,
    // confirmed team count), fixtures 8 (rows, host team, opponent, tournament details, tournament, game, visibility policy, official
    // result), invites 4 (rows, team, team profile, team region), players 2 (rows, profile).
    const smallStatements = await statementsFor(() => service.messages(as(ids.c), small.id, { limit: 50 }));
    expect(smallStatements).toBeLessThanOrEqual(11 + 5 + 3 + 5 + 1 + 6 + 3 + 8 + 4 + 2);
    expect(await statementsFor(() => service.messages(as(ids.c), large.id, { limit: 50 }))).toBe(smallStatements);

    // The room list previews each room's last card with the lightweight overlay: one more batch per kind, never per room.
    const listWithFew = await statementsFor(() => service.rooms(as(ids.c), { roomType: 'team', limit: 50 }));
    await cardRoom('Share more', 3, 43, 'match');
    expect(await statementsFor(() => service.rooms(as(ids.c), { roomType: 'team', limit: 50 }))).toBe(listWithFew);
  });

  it('lists an overdue contact room as archived at read time without writing', async () => {
    const away = await prisma.v1Team.create({ data: {
      ownerUserId: ids.outsider, sportId, regionId, name: 'Reads contact away', memberships: { create: [{ userId: ids.outsider, role: 'owner' }] },
    } });
    const contactRoom = async (expiresAt: Date) => {
      const contact = await prisma.v1TeamContact.create({ data: {
        fromTeamId: ids.team, toTeamId: away.id, requestedByUserId: ids.a, message: 'hello', status: 'requested', expiresAt,
      } });
      const room = await prisma.v1ChatRoom.create({ data: {
        teamContactId: contact.id, participants: { create: [{ userId: ids.a, visibleFromAt: new Date('2020-01-01') }] },
      } });
      return { contactId: contact.id, roomId: room.id };
    };
    const expired = await contactRoom(new Date('2026-01-01T00:00:00Z'));
    const live = await contactRoom(new Date('2099-01-01T00:00:00Z'));

    const statements = await statementsOf(async () => {
      const active = await service.rooms(as(ids.a), { roomType: 'team_contact', limit: 50 });
      const archived = await service.rooms(as(ids.a), { roomType: 'team_contact', status: 'archived', limit: 50 });
      expect(active.items.map((item) => [item.roomId, item.status])).toEqual([[live.roomId, 'active']]);
      expect(archived.items.map((item) => [item.roomId, item.status])).toEqual([[expired.roomId, 'archived']]);
    });
    expect(statements.filter((statement) => /^\s*(UPDATE|INSERT|DELETE)\b/i.test(statement))).toEqual([]);
    expect(await prisma.v1TeamContact.findUniqueOrThrow({ where: { id: expired.contactId } })).toMatchObject({ status: 'requested' });
    expect(await prisma.v1ChatRoom.findUniqueOrThrow({ where: { id: expired.roomId } })).toMatchObject({ status: 'active' });
  });

  it('stays within the per-request statement budget for a full list page, a message page and a read marker', async () => {
    for (let index = 0; index < 55; index++) {
      const room = await teamRoom(`Reads budget ${index}`, [ids.a, ids.b], at(20 + (index % 30)));
      await say(room.id, ids.b, `budget ${index}`, at(20 + (index % 30)));
    }
    // One room of every other kind on the first page, so each relation of the list select is loaded.
    const startAt = new Date('2030-01-01T12:00:00Z');
    const awayTeam = await prisma.v1Team.create({ data: {
      ownerUserId: ids.outsider, sportId, regionId, name: 'Reads away', memberships: { create: [{ userId: ids.outsider, role: 'owner' }] },
    } });
    const match = await prisma.v1Match.create({ data: {
      hostUserId: ids.b, sportId, regionId, title: 'Reads match', placeName: 'Court', startAt, maxParticipants: 10,
      participants: { create: [{ userId: ids.a, role: 'participant' }] },
    } });
    const teamMatch = await prisma.v1TeamMatch.create({ data: {
      title: 'Reads team match', sportId, regionId, placeName: 'Court', startAt, hostTeamId: ids.team,
      approvedApplicantTeamId: awayTeam.id, status: 'matched', platformManaged: false, createdByUserId: ids.a,
    } });
    const contact = await prisma.v1TeamContact.create({ data: {
      fromTeamId: ids.team, toTeamId: awayTeam.id, requestedByUserId: ids.a, message: 'hello', status: 'accepted', expiresAt: startAt,
    } });
    for (const link of [{ matchId: match.id }, { teamMatchId: teamMatch.id }, { teamContactId: contact.id }]) {
      const room = await prisma.v1ChatRoom.create({ data: {
        ...link, lastMessageAt: at(59), participants: { create: [{ userId: ids.a, visibleFromAt: new Date('2020-01-01') }] },
      } });
      await say(room.id, ids.a, 'other kind', at(59));
    }
    const first = await service.rooms(as(ids.a), { limit: 50 });
    expect(first.items).toHaveLength(50);
    expect(new Set(first.items.map((item) => item.roomType))).toEqual(new Set(['match', 'team', 'team_match', 'team_contact']));

    expect(await statementsFor(() => service.rooms(as(ids.a), { limit: 50 }))).toBeLessThanOrEqual(15);
    expect(await statementsFor(() => service.rooms(as(ids.a), { limit: 50, cursor: first.pageInfo.nextCursor ?? undefined }))).toBeLessThanOrEqual(15);
    // c is not in any block pair, so the page has messages and the read-count query runs.
    const page = await service.messages(as(ids.c), ids.room, { limit: 50 });
    expect(page.items.length).toBeGreaterThan(0);
    // The newest page also reads the viewer's blocks before and after its messages (two statements), and who is still
    // entitled to the room for the read counts (one).
    expect(await statementsFor(() => service.messages(as(ids.c), ids.room, { limit: 50 }))).toBeLessThanOrEqual(11);
    // Entry room (Prisma may load its participant relation separately), membership, the read message, then one
    // statement that moves the marker and reads the room's chat notifications — no transaction round trips.
    expect(await statementsFor(() => service.updateMe(as(ids.c), ids.room, { lastReadMessageId: ids.message }))).toBeLessThanOrEqual(5);
    expect(await statementsFor(() => service.updateMe(as(ids.c), ids.room, { pinned: false }))).toBeLessThanOrEqual(5);

    // The active list's first page with pins of several kinds, plus the ended count: still within the list budget.
    const pinned = first.items.filter((item) => item.roomType !== 'team').map((item) => item.roomId);
    await prisma.v1ChatRoomParticipant.updateMany({ where: { userId: ids.a, chatRoomId: { in: pinned } }, data: { pinnedAt: new Date() } });
    expect(await statementsFor(() => service.rooms(as(ids.a), { limit: 50, section: 'active' }))).toBeLessThanOrEqual(15);
  });

  it('a read marker sent with pin or mute changes stores exactly those, and keeps the ones not sent', async () => {
    const row = () => prisma.v1ChatRoomParticipant.findUniqueOrThrow({ where: { chatRoomId_userId: { chatRoomId: ids.room, userId: ids.c } } });
    await service.updateMe(as(ids.c), ids.room, { pinned: false, mutedUntil: null });
    const mutedUntil = '2030-01-01T00:00:00.000Z';

    const muted = await service.updateMe(as(ids.c), ids.room, { lastReadMessageId: ids.message, mutedUntil });
    expect(muted).toEqual({ roomId: ids.room, pinned: false, mutedUntil: new Date(mutedUntil), lastReadMessageId: ids.message, status: 'active' });
    expect(await row()).toMatchObject({ pinnedAt: null, mutedUntil: new Date(mutedUntil), lastReadMessageId: ids.message });

    const before = Date.now();
    const pinned = await service.updateMe(as(ids.c), ids.room, { lastReadMessageId: ids.message, pinned: true });
    const after = Date.now();
    expect(pinned).toEqual({ roomId: ids.room, pinned: true, mutedUntil: new Date(mutedUntil), lastReadMessageId: ids.message, status: 'active' });
    const pinnedRow = await row();
    expect(pinnedRow.mutedUntil).toEqual(new Date(mutedUntil));
    expect(pinnedRow.pinnedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(pinnedRow.pinnedAt!.getTime()).toBeLessThanOrEqual(after);

    const cleared = await service.updateMe(as(ids.c), ids.room, { lastReadMessageId: ids.message, pinned: false, mutedUntil: null });
    expect(cleared).toEqual({ roomId: ids.room, pinned: false, mutedUntil: null, lastReadMessageId: ids.message, status: 'active' });
    expect(await row()).toMatchObject({ pinnedAt: null, mutedUntil: null, lastReadMessageId: ids.message });

    // Without a read marker the same fields go through the ordinary update and agree.
    await service.updateMe(as(ids.c), ids.room, { pinned: true, mutedUntil });
    const plain = await service.updateMe(as(ids.c), ids.room, { pinned: false, mutedUntil: null });
    expect(plain).toEqual({ roomId: ids.room, pinned: false, mutedUntil: null, lastReadMessageId: ids.message, status: 'active' });
    expect(await row()).toMatchObject({ pinnedAt: null, mutedUntil: null });
  });

  it('leaves a hidden message out of the list preview for every member', async () => {
    // Later than b's other rooms, which already fill more than one list page.
    const room = await teamRoom('Reads hidden preview', [ids.c, ids.b], at(58));
    await say(room.id, ids.b, 'still visible', at(57));
    await prisma.v1ChatMessage.create({ data: { chatRoomId: room.id, senderUserId: ids.b, body: 'taken down', sentAt: at(58), status: 'hidden' } });

    for (const viewer of [ids.b, ids.c]) {
      expect(await rowFor(viewer, room.id)).toMatchObject({ lastMessage: { contentPreview: 'still visible' } });
    }
  });

  it('counts as unread only the people who can still read the room', async () => {
    // A block also takes a reader out of the count, so the pairs the first test left behind would hide the difference.
    await prisma.v1ChatUserBlock.deleteMany({ where: { OR: [
      { blockerUserId: ids.a, blockedUserId: ids.b },
      { blockerUserId: ids.outsider, blockedUserId: ids.a },
    ] } });
    const startAt = new Date('2030-01-01T12:00:00Z');
    /** `b` hosts; `a` and `c` hold participant rows in the chat whatever became of their place in the match. */
    const matchRoomWith = async (status: 'recruiting' | 'cancelled', a: 'active' | 'cancelled', c: 'withdrawn') => {
      const match = await prisma.v1Match.create({ data: {
        hostUserId: ids.b, sportId, regionId, title: `Reads entitlement ${status}`, placeName: 'Court', startAt, maxParticipants: 10, status,
      } });
      for (const [userId, participantStatus, applicationStatus] of [[ids.a, a, 'approved'], [ids.c, 'cancelled', c]] as const) {
        const application = await prisma.v1MatchApplication.create({ data: { matchId: match.id, applicantUserId: userId, status: applicationStatus } });
        await prisma.v1MatchParticipant.create({ data: { matchId: match.id, userId, applicationId: application.id, status: participantStatus } });
      }
      return prisma.v1ChatRoom.create({ data: {
        matchId: match.id, participants: { create: [ids.a, ids.b, ids.c].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
      } });
    };
    const unreadOf = async (roomId: string, sender: string) => {
      const message = await say(roomId, sender, 'anyone there?', at(30));
      const page = await service.messages(as(sender), roomId, { limit: 50 });
      return page.items.find((item) => item.messageId === message.id)?.unreadCount;
    };

    // a still plays; c withdrew.
    expect(await unreadOf((await matchRoomWith('recruiting', 'active', 'withdrawn')).id, ids.b)).toBe(1);
    // The match was cancelled: the approved guest a can still read and is still counted, the earlier withdrawal is not.
    expect(await unreadOf((await matchRoomWith('cancelled', 'cancelled', 'withdrawn')).id, ids.b)).toBe(1);

    // A contact room: a manages the sending team, b is only a member of it now.
    const away = await prisma.v1Team.create({ data: {
      ownerUserId: ids.outsider, sportId, regionId, name: 'Reads entitlement away', memberships: { create: [{ userId: ids.outsider, role: 'owner' }] },
    } });
    const contact = await prisma.v1TeamContact.create({ data: {
      fromTeamId: ids.team, toTeamId: away.id, requestedByUserId: ids.a, message: 'hello', status: 'accepted', expiresAt: startAt,
    } });
    const contactRoom = await prisma.v1ChatRoom.create({ data: {
      teamContactId: contact.id, participants: { create: [ids.a, ids.b, ids.outsider].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
    } });
    expect(await unreadOf(contactRoom.id, ids.outsider)).toBe(1);
  });
});
