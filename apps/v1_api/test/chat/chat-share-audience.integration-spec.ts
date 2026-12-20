import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { createV1IntegrationApp } from '../integration/integration-app';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';

/**
 * 공개가 아닌 팀 일정 카드는 그 팀의 채팅방에서만 보인다 — 보낼 때(400)와, 이미 저장된 카드·공개였다가 바뀐 일정을 읽을 때(가림).
 * 방 네 종류(팀·매치·팀 매치·컨택)를 실제 PostgreSQL 의 입장 규칙으로 만들어 본다.
 */
describe('chat share card audience with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  const awayTeam = '9a190000-0000-4000-8000-0000000000b1';
  const teamSchedule = '9a190000-0000-4000-8000-0000000000b2';
  const privateSchedule = '9a190000-0000-4000-8000-0000000000b3';
  const publicSchedule = '9a190000-0000-4000-8000-0000000000b4';
  const phoneSchedule = '9a190000-0000-4000-8000-0000000000b5';
  const matchId = '9a190000-0000-4000-8000-0000000000b6';
  const matchRoom = '9a190000-0000-4000-8000-0000000000b7';
  const teamMatchId = '9a190000-0000-4000-8000-0000000000b8';
  const teamMatchRoom = '9a190000-0000-4000-8000-0000000000b9';
  const contactId = '9a190000-0000-4000-8000-0000000000ba';
  const contactRoom = '9a190000-0000-4000-8000-0000000000bb';
  const seen = new Date('2020-01-01');

  const http = () => request(app.getHttpServer());
  const messagesUrl = (roomId: string) => `/api/v1/chat/rooms/${roomId}/messages`;
  const send = (roomId: string, userId: string, targetId: string) =>
    http().post(messagesUrl(roomId)).set('x-v1-user-id', userId).send({ share: { kind: 'team_schedule', targetId } });
  const read = async (roomId: string, userId: string) =>
    (await http().get(messagesUrl(roomId)).set('x-v1-user-id', userId).expect(200)).body.data.items as Array<{
      content: string; shareCard: { targetId: string; title: string; startAt: string | null; place: string | null; route: string } | null;
    }>;

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    const startAt = new Date('2026-10-10T10:00:00Z');
    const endAt = new Date('2026-10-10T12:00:00Z');
    const schedule = (id: string, visibility: 'TEAM' | 'PRIVATE' | 'PUBLIC', title: string) =>
      prisma.v1TeamSchedule.create({ data: { id, teamId: ids.team, title, type: 'TRAINING', startAt, endAt, timezone: 'Asia/Seoul', visibility } });
    await schedule(teamSchedule, 'TEAM', '팀원용 훈련');
    await schedule(privateSchedule, 'PRIVATE', '운영진 회의');
    await schedule(publicSchedule, 'PUBLIC', '공개 연습');
    await schedule(phoneSchedule, 'TEAM', '문의 010-1234-5678');

    await prisma.v1Team.create({ data: { id: awayTeam, ownerUserId: ids.outsider, sportId: home.sportId, regionId: home.regionId, name: '상대 QA 팀', memberCount: 1, memberships: { create: [{ userId: ids.outsider, role: 'owner' }] } } });

    // 매치 방 — 호스트 a, 확정 참가자 b. 팀 일정의 팀원이 아닌 참가자도 읽는 방이다.
    await prisma.v1Match.create({ data: {
      id: matchId, hostUserId: ids.a, sportId: home.sportId, regionId: home.regionId, title: '공유 대상 매치', placeName: '성수 풋살파크', startAt, maxParticipants: 10,
      participants: { create: [{ userId: ids.b, role: 'participant' }] },
    } });
    await prisma.v1ChatRoom.create({ data: { id: matchRoom, matchId, participants: { create: [ids.a, ids.b].map((userId) => ({ userId, visibleFromAt: seen })) } } });

    // 팀 매치 방 — 두 팀의 운영진(홈 팀장 a, 상대 팀장 outsider).
    await prisma.v1TeamMatch.create({ data: {
      id: teamMatchId, title: '친선', sportId: home.sportId, regionId: home.regionId, placeName: '잠실', startAt, hostTeamId: ids.team,
      approvedApplicantTeamId: awayTeam, platformManaged: false, createdByUserId: ids.a, status: 'matched',
    } });
    await prisma.v1ChatRoom.create({ data: { id: teamMatchRoom, teamMatchId, participants: { create: [ids.a, ids.outsider].map((userId) => ({ userId, visibleFromAt: seen })) } } });

    // 컨택 방 — 수락된 컨택이라 보낼 수 있다.
    await prisma.v1TeamContact.create({ data: {
      id: contactId, fromTeamId: ids.team, toTeamId: awayTeam, requestedByUserId: ids.a, message: '연습경기 해요', status: 'accepted', expiresAt: new Date('2099-01-01'),
    } });
    await prisma.v1ChatRoom.create({ data: { id: contactRoom, teamContactId: contactId, participants: { create: [ids.a, ids.outsider].map((userId) => ({ userId, visibleFromAt: seen })) } } });
  });
  afterAll(async () => { await cleanup?.(); });

  it('팀 내 공개 일정은 매치·팀 매치·컨택 방에 보낼 수 없다 — 400, 메시지 없음', async () => {
    const before = await prisma.v1ChatMessage.count({ where: { messageType: 'share' } });
    for (const room of [matchRoom, teamMatchRoom, contactRoom]) {
      const res = await send(room, ids.a, teamSchedule).expect(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', message: '이 일정은 팀 채팅방에서만 공유할 수 있어요.', details: { field: 'share' } });
    }
    expect(await prisma.v1ChatMessage.count({ where: { messageType: 'share' } })).toBe(before);
  });

  it('비공개(팀장·매니저만) 일정은 팀장이어도 어느 방에도 보낼 수 없다 — 팀 방에도 일반 팀원이 있다', async () => {
    const before = await prisma.v1ChatMessage.count({ where: { messageType: 'share' } });
    for (const room of [ids.room, matchRoom, teamMatchRoom, contactRoom]) {
      const res = await send(room, ids.a, privateSchedule).expect(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', message: '공유할 일정을 찾을 수 없어요.', details: { field: 'share' } });
    }
    expect(await prisma.v1ChatMessage.count({ where: { messageType: 'share' } })).toBe(before);
  });

  it('같은 팀의 방에는 팀 내 공개 일정을 보낼 수 있다 · 공개 일정은 어느 방에나', async () => {
    await send(ids.room, ids.b, teamSchedule).expect(201);
    for (const room of [matchRoom, teamMatchRoom, contactRoom]) await send(room, ids.a, publicSchedule).expect(201);
  });

  it('이미 저장된 카드는 읽는 방이 그 팀의 방이 아니면 제목·일시·장소 없이 내린다 — 팀 방과 공개 카드는 그대로', async () => {
    // 규칙이 생기기 전에 매치 방으로 보낸 카드(스냅숏은 제목·일시·장소를 담고 있다).
    const stored = { kind: 'team_schedule', targetId: teamSchedule, title: '팀원용 훈련', startAt: '2026-10-10T10:00:00.000Z', place: '잠실 풋살장', sub: '심사 준비 QA 풋살팀', route: `/teams/${ids.team}/schedules/${teamSchedule}` };
    await prisma.v1ChatMessage.create({ data: { chatRoomId: matchRoom, senderUserId: ids.a, body: '[일정] 팀원용 훈련', messageType: 'share', shareCard: stored, sentAt: new Date('2026-12-01T00:00:00Z') } });

    const inMatchRoom = await read(matchRoom, ids.b);
    const hidden = inMatchRoom.find((item) => item.shareCard?.targetId === teamSchedule);
    expect(hidden).toMatchObject({ content: '[일정] 팀 일정', shareCard: { title: '팀 일정', startAt: null, place: null, route: stored.route } });
    expect(inMatchRoom.find((item) => item.shareCard?.targetId === publicSchedule)?.shareCard).toMatchObject({ title: '공개 연습' });

    // 팀 방에서는 같은 일정이 제목까지 보인다.
    const inTeamRoom = await read(ids.room, ids.c);
    expect(inTeamRoom.find((item) => item.shareCard?.targetId === teamSchedule)?.shareCard).toMatchObject({ title: '팀원용 훈련', startAt: '2026-10-10T10:00:00.000Z' });
  });

  it('이미 저장된 비공개 일정 카드는 팀 방에서도 팀장·매니저에게만 보인다 — 일반 팀원에게는 가린다', async () => {
    const stored = { kind: 'team_schedule', targetId: privateSchedule, title: '운영진 회의', startAt: '2026-10-10T10:00:00.000Z', place: null, sub: '심사 준비 QA 풋살팀', route: `/teams/${ids.team}/schedules/${privateSchedule}` };
    await prisma.v1ChatMessage.create({ data: { chatRoomId: ids.room, senderUserId: ids.a, body: '[일정] 운영진 회의', messageType: 'share', shareCard: stored, sentAt: new Date('2026-12-02T00:00:00Z') } });
    const card = (items: Awaited<ReturnType<typeof read>>) => items.find((item) => item.shareCard?.targetId === privateSchedule);

    expect(card(await read(ids.room, ids.a))).toMatchObject({ content: '[일정] 운영진 회의', shareCard: { title: '운영진 회의', startAt: '2026-10-10T10:00:00.000Z' } });
    expect(card(await read(ids.room, ids.c))).toMatchObject({ content: '[일정] 팀 일정', shareCard: { title: '팀 일정', startAt: null, place: null, route: stored.route } });
  });

  it('공개로 보낸 일정이 나중에 팀원용으로 바뀌면 다른 방의 카드는 읽을 때부터 가려진다 · 방 목록 미리보기도 같다', async () => {
    await prisma.v1ChatMessage.create({ data: { chatRoomId: teamMatchRoom, senderUserId: ids.a, body: '[일정] 마지막', messageType: 'share', sentAt: new Date('2027-01-01T00:00:00Z'),
      shareCard: { kind: 'team_schedule', targetId: publicSchedule, title: '공개 연습', startAt: null, place: null, sub: null, route: `/teams/${ids.team}/schedules/${publicSchedule}` } } });
    const preview = async () => {
      const rooms = await http().get('/api/v1/chat/rooms?roomType=team_match').set('x-v1-user-id', ids.outsider).expect(200);
      return rooms.body.data.items.find((room: { roomId: string }) => room.roomId === teamMatchRoom).lastMessage.contentPreview as string;
    };
    expect(await preview()).toBe('[일정] 공개 연습');

    await prisma.v1TeamSchedule.update({ where: { id: publicSchedule }, data: { visibility: 'TEAM' } });

    const items = (await read(teamMatchRoom, ids.outsider)).filter((item) => item.shareCard?.targetId === publicSchedule);
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.shareCard?.title)).toEqual(['팀 일정', '팀 일정']);
    expect(await preview()).toBe('[일정] 팀 일정');
  });

  it('일정 상세가 못 여는 일정(보관된 팀·취소된 팀 매치)은 공개 일정이어도 카드를 가리고 보낼 수도 없다 · 살아 있는 공개 일정은 그대로', async () => {
    const [closedTeam, closedSchedule, cancelledMatch, cancelledSchedule, liveSchedule] = ['c1', 'c2', 'c3', 'c4', 'c5'].map((suffix) => `9a190000-0000-4000-8000-0000000000${suffix}`);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    const startAt = new Date('2026-10-12T10:00:00Z');
    const endAt = new Date('2026-10-12T12:00:00Z');
    const publicSchedule = (id: string, teamId: string, teamMatchId: string | null = null) =>
      prisma.v1TeamSchedule.create({ data: { id, teamId, teamMatchId, title: `공개 ${id.slice(-2)}`, type: 'TRAINING', startAt, endAt, timezone: 'Asia/Seoul', visibility: 'PUBLIC' } });
    await prisma.v1Team.create({ data: { id: closedTeam, ownerUserId: ids.outsider, sportId: home.sportId, regionId: home.regionId, name: '보관된 QA 팀', status: 'archived', memberCount: 1, memberships: { create: [{ userId: ids.outsider, role: 'owner' }] } } });
    await prisma.v1TeamMatch.create({ data: {
      id: cancelledMatch, title: '취소된 친선', sportId: home.sportId, regionId: home.regionId, placeName: '잠실', startAt, hostTeamId: ids.team,
      approvedApplicantTeamId: awayTeam, platformManaged: false, createdByUserId: ids.a, status: 'cancelled',
    } });
    await publicSchedule(closedSchedule, closedTeam);
    await publicSchedule(cancelledSchedule, ids.team, cancelledMatch);
    await publicSchedule(liveSchedule, ids.team);

    // 보낼 때 — 일정 상세가 404 인 일정은 읽을 수 없는 일정과 같은 400 이다.
    for (const targetId of [closedSchedule, cancelledSchedule]) {
      const res = await send(matchRoom, ids.a, targetId).expect(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', message: '공유할 일정을 찾을 수 없어요.', details: { field: 'share' } });
    }

    // 읽을 때 — 이미 저장된 카드는 가린다.
    const storedCard = (targetId: string, title: string, teamId: string) => ({ kind: 'team_schedule', targetId, title, startAt: '2026-10-12T10:00:00.000Z', place: null, sub: null, route: `/teams/${teamId}/schedules/${targetId}` });
    for (const [index, [targetId, teamId]] of [[closedSchedule, closedTeam], [cancelledSchedule, ids.team], [liveSchedule, ids.team]].entries()) {
      await prisma.v1ChatMessage.create({ data: { chatRoomId: matchRoom, senderUserId: ids.a, body: `[일정] 공개 ${targetId.slice(-2)}`, messageType: 'share',
        shareCard: storedCard(targetId, `공개 ${targetId.slice(-2)}`, teamId), sentAt: new Date(`2027-02-0${index + 1}T00:00:00Z`) } });
    }
    const items = await read(matchRoom, ids.b);
    const cardOf = (targetId: string) => items.find((item) => item.shareCard?.targetId === targetId);
    expect(cardOf(closedSchedule)).toMatchObject({ content: '[일정] 팀 일정', shareCard: { title: '팀 일정', startAt: null, place: null } });
    expect(cardOf(cancelledSchedule)).toMatchObject({ content: '[일정] 팀 일정', shareCard: { title: '팀 일정', startAt: null, place: null } });
    expect(cardOf(liveSchedule)).toMatchObject({ shareCard: { title: '공개 c5', startAt: '2026-10-12T10:00:00.000Z' } });
  });

  it('카드 제목의 전화번호는 스냅숏·본문에 가려서 저장된다', async () => {
    const sent = await send(ids.room, ids.a, phoneSchedule).expect(201);
    expect(sent.body.data).toMatchObject({ content: '[일정] 문의 ***-****-****', shareCard: { title: '문의 ***-****-****' } });
    const row = await prisma.v1ChatMessage.findUniqueOrThrow({ where: { id: sent.body.data.messageId } });
    expect(row.body).toBe('[일정] 문의 ***-****-****');
    expect(row.shareCard).toMatchObject({ title: '문의 ***-****-****' });
  });
});
