import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { createV1IntegrationApp } from '../integration/integration-app';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';

describe('chat room list ordering and visibility with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  let sportId: string;
  let regionId: string | null;
  let awayTeamId: string;

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    sportId = home.sportId;
    regionId = home.regionId;
    awayTeamId = (await prisma.v1Team.create({ data: {
      ownerUserId: ids.b, sportId, regionId, name: 'List QA Away',
      memberships: { create: [{ userId: ids.b, role: 'owner' }] },
    } })).id;
  });
  afterAll(async () => { await cleanup?.(); });

  const http = () => request(app.getHttpServer());
  const list = async (query: string) => (await http().get(`/api/v1/chat/rooms?${query}`).set('x-v1-user-id', ids.a).expect(200)).body.data;
  const listIds = async (query: string) => (await list(query)).items.map((item: { roomId: string }) => item.roomId);

  /** ids.a 가 참여자로 들어가 있는 개인매치 방. */
  async function personalMatchRoom(title: string, opts: { status?: 'recruiting' | 'cancelled'; lastMessageAt?: Date | null; createdAt: Date }) {
    const match = await prisma.v1Match.create({ data: {
      hostUserId: ids.b, sportId, regionId, title, placeName: 'List QA Court', startAt: new Date('2030-01-01T12:00:00Z'),
      maxParticipants: 10, status: opts.status ?? 'recruiting',
      participants: { create: [{ userId: ids.a, role: 'participant' }] },
    } });
    const room = await prisma.v1ChatRoom.create({ data: {
      matchId: match.id, lastMessageAt: opts.lastMessageAt ?? null, createdAt: opts.createdAt,
      participants: { create: [{ userId: ids.a, visibleFromAt: new Date('2020-01-01') }] },
    } });
    return room.id;
  }

  async function teamMatchRoom(title: string, opts: { platformManaged: boolean }) {
    const teamMatch = await prisma.v1TeamMatch.create({ data: {
      title, sportId, regionId, placeName: 'List QA Court', startAt: new Date('2030-01-01T12:00:00Z'),
      hostTeamId: ids.team, platformManaged: opts.platformManaged, createdByUserId: ids.a,
      ...(opts.platformManaged ? {} : { approvedApplicantTeamId: awayTeamId, status: 'matched' as const }),
    } });
    const room = await prisma.v1ChatRoom.create({ data: {
      teamMatchId: teamMatch.id,
      participants: { create: [{ userId: ids.a, visibleFromAt: new Date('2020-01-01') }] },
    } });
    return { teamMatchId: teamMatch.id, roomId: room.id };
  }

  const addMessage = (chatRoomId: string, kind: 'system' | 'text') => prisma.v1ChatMessage.create({ data: kind === 'system'
    ? { chatRoomId, senderUserId: ids.a, body: 'joined', messageType: 'system', systemEventType: 'joined' }
    : { chatRoomId, senderUserId: ids.a, body: 'hello' } });

  it('lists rooms with messages first and empty rooms last, with no gap or repeat across page boundaries', async () => {
    const day = (n: number) => new Date(`2026-03-0${n}T00:00:00Z`);
    // 빈 방 두 개를 일부러 가장 최근에 만든다 — createdAt 만 보면 맨 위로 올라오는 배치다.
    const talkedOld = await personalMatchRoom('order-talked-old', { lastMessageAt: day(2), createdAt: day(1) });
    const talkedNew = await personalMatchRoom('order-talked-new', { lastMessageAt: day(4), createdAt: day(1) });
    const emptyOld = await personalMatchRoom('order-empty-old', { createdAt: day(5) });
    const emptyNew = await personalMatchRoom('order-empty-new', { createdAt: day(6) });
    const expected = [talkedNew, talkedOld, emptyNew, emptyOld];

    expect(await listIds('roomType=match&limit=20')).toEqual(expected);
    // Each row carries the keys a client needs to place a room the way this order does.
    const listed: Array<{ createdAt: string; lastMessageAt: string | null }> = (await list('roomType=match&limit=20')).items;
    expect(listed.map((item) => item.createdAt)).toEqual([day(1), day(1), day(6), day(5)].map((at) => at.toISOString()));
    expect(listed.map((item) => item.lastMessageAt)).toEqual([day(4).toISOString(), day(2).toISOString(), null, null]);

    for (const limit of [1, 2]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 10; guard++) {
        const page: { items: Array<{ roomId: string }>; pageInfo: { nextCursor: string | null; hasNext: boolean } } =
          await list(`roomType=match&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`);
        seen.push(...page.items.map((item) => item.roomId));
        if (!page.pageInfo.hasNext) break;
        cursor = page.pageInfo.nextCursor;
      }
      expect(seen).toEqual(expected);
    }
  });

  it('hides platform team-match rooms until a real message exists, but keeps resolve and detail working; ordinary rooms stay listed', async () => {
    const platform = await teamMatchRoom('visibility-platform', { platformManaged: true });
    const ordinary = await teamMatchRoom('visibility-ordinary', { platformManaged: false });
    await addMessage(platform.roomId, 'system');

    const before = await listIds('roomType=team_match&limit=20');
    expect(before).not.toContain(platform.roomId);
    expect(before).toContain(ordinary.roomId);

    const resolved = await http().post('/api/v1/chat/rooms/resolve').set('x-v1-user-id', ids.a)
      .send({ targetType: 'team_match', targetId: platform.teamMatchId });
    expect([200, 201]).toContain(resolved.status);
    expect(resolved.body.data.roomId).toBe(platform.roomId);
    await http().get(`/api/v1/chat/rooms/${platform.roomId}`).set('x-v1-user-id', ids.a).expect(200);

    await addMessage(platform.roomId, 'text');
    expect(await listIds('roomType=team_match&limit=20')).toContain(platform.roomId);
  });

  it('keeps a cancelled personal match room listed and flags only that one as cancelled', async () => {
    const cancelled = await personalMatchRoom('flag-cancelled', { status: 'cancelled', createdAt: new Date('2026-04-01T00:00:00Z') });
    const live = await personalMatchRoom('flag-live', { status: 'recruiting', createdAt: new Date('2026-04-02T00:00:00Z') });
    const items: Array<{ roomId: string; linkedTargetCancelled: boolean }> = (await list('roomType=match&limit=50')).items;

    expect(items.find((item) => item.roomId === cancelled)?.linkedTargetCancelled).toBe(true);
    expect(items.find((item) => item.roomId === live)?.linkedTargetCancelled).toBe(false);
    const teamRoom: Array<{ roomId: string; linkedTargetCancelled: boolean }> = (await list('roomType=team&limit=50')).items;
    expect(teamRoom.length).toBeGreaterThan(0);
    expect(teamRoom.every((item) => item.linkedTargetCancelled === false)).toBe(true);
  });

  it('gives each row the same canLeave as the room detail, and the leave endpoint refuses exactly the rows that say false', async () => {
    const personal = await personalMatchRoom('leave-flag-personal', { createdAt: new Date('2026-05-01T00:00:00Z') });
    const platform = await teamMatchRoom('leave-flag-platform', { platformManaged: true });
    await addMessage(platform.roomId, 'text');

    const items: Array<{ roomId: string; canLeave: boolean }> = (await list('limit=50')).items;
    const flag = (roomId: string) => items.find((item) => item.roomId === roomId)?.canLeave;
    expect(flag(personal)).toBe(true);
    expect(flag(platform.roomId)).toBe(false);
    expect(flag(ids.room)).toBe(false);

    for (const roomId of [personal, platform.roomId, ids.room]) {
      const detail = (await http().get(`/api/v1/chat/rooms/${roomId}`).set('x-v1-user-id', ids.a).expect(200)).body.data;
      expect({ roomId, canLeave: flag(roomId) }).toEqual({ roomId, canLeave: detail.canLeave });
    }
    await http().post(`/api/v1/chat/rooms/${platform.roomId}/leave`).set('x-v1-user-id', ids.a).send({}).expect(403);
    await http().post(`/api/v1/chat/rooms/${ids.room}/leave`).set('x-v1-user-id', ids.a).send({}).expect(409);
  });

  it('gives the first opener of a team-match room the preview and unread count of messages sent before they enter it', async () => {
    const teamMatch = await prisma.v1TeamMatch.create({ data: {
      title: 'first-opener', sportId, regionId, placeName: 'List QA Court', startAt: new Date('2030-01-01T12:00:00Z'),
      hostTeamId: ids.team, approvedApplicantTeamId: awayTeamId, status: 'matched', platformManaged: false, createdByUserId: ids.a,
    } });
    const open = async () => (await http().post('/api/v1/chat/rooms/resolve').set('x-v1-user-id', ids.a)
      .send({ targetType: 'team_match', targetId: teamMatch.id }).expect((res) => expect([200, 201]).toContain(res.status))).body.data.roomId;
    const mine = async (roomId: string) => (await list('roomType=team_match&limit=50')).items.find((item: { roomId: string }) => item.roomId === roomId);
    const send = (roomId: string, content: string) => http().post(`/api/v1/chat/rooms/${roomId}/messages`).set('x-v1-user-id', ids.b)
      .send({ content }).expect(201);

    const roomId = await open();
    await send(roomId, 'see you there');
    expect(await mine(roomId)).toMatchObject({ lastMessage: { contentPreview: 'see you there' }, unreadCount: 1 });

    // A row already stored without a boundary is repaired the next time the room is used.
    await prisma.v1ChatRoomParticipant.update({ where: { chatRoomId_userId: { chatRoomId: roomId, userId: ids.a } }, data: { visibleFromAt: null } });
    await send(roomId, 'still there?');
    expect(await mine(roomId)).toMatchObject({ lastMessage: { contentPreview: 'still there?' }, unreadCount: 2 });
  });

  it('opens a room for every one of several simultaneous first opens, of every room kind', async () => {
    const startAt = new Date('2030-01-01T12:00:00Z');
    const match = await prisma.v1Match.create({ data: {
      hostUserId: ids.b, sportId, regionId, title: 'race-match', placeName: 'List QA Court', startAt, maxParticipants: 10,
      participants: { create: [{ userId: ids.a, role: 'participant' }] },
    } });
    const team = await prisma.v1Team.create({ data: {
      ownerUserId: ids.a, sportId, regionId: regionId!, name: 'Race team', memberships: { create: [{ userId: ids.a, role: 'owner' }] },
    } });
    const teamMatch = await prisma.v1TeamMatch.create({ data: {
      title: 'race-team-match', sportId, regionId, placeName: 'List QA Court', startAt,
      hostTeamId: ids.team, approvedApplicantTeamId: awayTeamId, status: 'matched', platformManaged: false, createdByUserId: ids.a,
    } });
    const contact = await prisma.v1TeamContact.create({ data: {
      fromTeamId: ids.team, toTeamId: awayTeamId, requestedByUserId: ids.a, message: 'hello', status: 'accepted', expiresAt: startAt,
    } });

    for (const [targetType, targetId] of [['match', match.id], ['team', team.id], ['team_match', teamMatch.id], ['team_contact', contact.id]]) {
      const answers = await Promise.all([1, 2, 3, 4].map(() => http().post('/api/v1/chat/rooms/resolve')
        .set('x-v1-user-id', ids.a).send({ targetType, targetId })));
      expect(answers.map((answer) => [200, 201].includes(answer.status))).toEqual([true, true, true, true]);
      expect(new Set(answers.map((answer) => answer.body.data.roomId)).size).toBe(1);
      expect(answers.filter((answer) => answer.body.data.created)).toHaveLength(1);
    }
  });

  it('carries the pinned rooms on the first active page and pages only the others', async () => {
    const day = (n: number) => new Date(`2026-02-0${n}T00:00:00Z`);
    const rooms: string[] = [];
    for (let n = 1; n <= 4; n++) {
      const match = await prisma.v1Match.create({ data: {
        hostUserId: ids.b, sportId, regionId, title: `pin-${n}`, placeName: 'List QA Court', startAt: new Date('2030-01-01T12:00:00Z'),
        maxParticipants: 10, participants: { create: [{ userId: ids.c, role: 'participant' }] },
      } });
      rooms.push((await prisma.v1ChatRoom.create({ data: {
        matchId: match.id, lastMessageAt: day(n), createdAt: day(1),
        // Only the oldest is pinned: list order alone would put it on the last page.
        participants: { create: [{ userId: ids.c, visibleFromAt: new Date('2020-01-01'), pinnedAt: n === 1 ? new Date() : null }] },
      } })).id);
    }
    const [pinned, older, newer, newest] = rooms;
    const read = async (query: string) => (await http().get(`/api/v1/chat/rooms?roomType=match&${query}`).set('x-v1-user-id', ids.c).expect(200)).body.data;
    const idsIn = (page: { items: Array<{ roomId: string }> }) => page.items.map((item) => item.roomId);

    const first = await read('section=active&limit=2');
    expect(idsIn(first)).toEqual([newest, newer, pinned]);
    expect(first.pageInfo).toEqual({ hasNext: true, nextCursor: newer });
    const second = await read(`section=active&limit=2&cursor=${newer}`);
    expect(idsIn(second)).toEqual([older]);
    expect(second.pageInfo).toEqual({ hasNext: false, nextCursor: null });
    expect(idsIn(await read('limit=2'))).toEqual([newest, newer]);
  });

  // The list's "ended" group: a match that is over, quiet for three days and not pinned by this viewer. Two users see the
  // same rooms differently because a pin belongs to one participant, and every room lands in exactly one section.
  it('splits the list into active and ended match rooms for each viewer, and a new message brings an ended room back', async () => {
    const DAY = 86_400_000;
    const ago = (days: number) => new Date(Date.now() - days * DAY);
    const read = async (userId: string, query: string) => (await http().get(`/api/v1/chat/rooms?${query}`).set('x-v1-user-id', userId).expect(200)).body.data;
    const roomIds = async (userId: string, query: string) => (await read(userId, query)).items.map((item: { roomId: string }) => item.roomId);

    async function matchRoomBoth(title: string, opts: { status: 'recruiting' | 'completed' | 'cancelled'; lastMessageAt: Date | null; createdAt: Date; pinnedByA?: boolean }) {
      const match = await prisma.v1Match.create({ data: {
        hostUserId: ids.b, sportId, regionId, title, placeName: 'List QA Court', startAt: new Date('2030-01-01T12:00:00Z'),
        maxParticipants: 10, status: opts.status, participants: { create: [{ userId: ids.a, role: 'participant' }] },
      } });
      const room = await prisma.v1ChatRoom.create({ data: {
        matchId: match.id, lastMessageAt: opts.lastMessageAt, createdAt: opts.createdAt,
        participants: { create: [
          { userId: ids.a, visibleFromAt: new Date('2020-01-01'), ...(opts.pinnedByA ? { pinnedAt: new Date() } : {}) },
          { userId: ids.b, visibleFromAt: new Date('2020-01-01') },
        ] },
      } });
      return room.id;
    }

    const quietDone = await matchRoomBoth('section-quiet-done', { status: 'completed', lastMessageAt: ago(4), createdAt: ago(60) });
    const freshDone = await matchRoomBoth('section-fresh-done', { status: 'completed', lastMessageAt: ago(2), createdAt: ago(60) });
    const quietLive = await matchRoomBoth('section-quiet-live', { status: 'recruiting', lastMessageAt: ago(10), createdAt: ago(60) });
    const silentOld = await matchRoomBoth('section-silent-old', { status: 'cancelled', lastMessageAt: null, createdAt: ago(5) });
    const silentNew = await matchRoomBoth('section-silent-new', { status: 'cancelled', lastMessageAt: null, createdAt: ago(1) });
    const pinnedByA = await matchRoomBoth('section-pinned-by-a', { status: 'completed', lastMessageAt: ago(6), createdAt: ago(60), pinnedByA: true });
    const teamMatch = await prisma.v1TeamMatch.create({ data: {
      title: 'section-team-match-done', sportId, regionId, placeName: 'List QA Court', startAt: new Date('2030-01-01T12:00:00Z'),
      hostTeamId: ids.team, approvedApplicantTeamId: awayTeamId, platformManaged: false, createdByUserId: ids.a, status: 'completed',
    } });
    const teamMatchDone = (await prisma.v1ChatRoom.create({ data: {
      teamMatchId: teamMatch.id, lastMessageAt: ago(5), createdAt: ago(60),
      participants: { create: [ids.a, ids.b].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) },
    } })).id;

    // Viewer a pinned one of them: that room stays in a's active list and is ended for b.
    const endedForA = [quietDone, silentOld, teamMatchDone];
    const activeForA = [freshDone, quietLive, silentNew, pinnedByA, ids.room];
    const endedForB = [...endedForA, pinnedByA];
    const activeForB = [freshDone, quietLive, silentNew, ids.room];
    for (const [userId, ended, active] of [[ids.a, endedForA, activeForA], [ids.b, endedForB, activeForB]] as const) {
      const endedIds = await roomIds(userId, 'section=ended&limit=50');
      const activeIds = await roomIds(userId, 'section=active&limit=50');
      expect(endedIds).toEqual(expect.arrayContaining([...ended]));
      expect(activeIds).toEqual(expect.arrayContaining([...active]));
      for (const roomId of active) expect(endedIds).not.toContain(roomId);
      for (const roomId of ended) expect(activeIds).not.toContain(roomId);
      // Whatever else the database holds, no room is in both sections or in neither.
      const all = await roomIds(userId, 'limit=50');
      expect([...endedIds, ...activeIds].sort()).toEqual([...all].sort());
      expect((await read(userId, 'section=active&limit=50')).endedCount).toBe(endedIds.length);
    }

    // A message in an ended room starts a new quiet period: both viewers get the room back in the active list.
    await http().post(`/api/v1/chat/rooms/${quietDone}/messages`).set('x-v1-user-id', ids.a).send({ content: '후기 올렸어요' }).expect((res) => {
      if (![200, 201].includes(res.status)) throw new Error(`send answered ${res.status}`);
    });
    for (const userId of [ids.a, ids.b]) {
      expect(await roomIds(userId, 'section=ended&limit=50')).not.toContain(quietDone);
      expect((await roomIds(userId, 'section=active&limit=50'))[0]).toBe(quietDone);
    }
    await http().get('/api/v1/chat/rooms?section=ended&status=archived').set('x-v1-user-id', ids.a).expect(400);
  });
});
