import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { createV1IntegrationApp } from '../integration/integration-app';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';

/**
 * 팀 방의 일정 카드가 싣는 참석 응답(`shareCard.rsvp`)을 실제 PostgreSQL 로 본다. 카드가 준 `version` 을 그대로 출석 쓰기
 * (`PUT /teams/:teamId/schedules/:scheduleId/attendance/me`)의 `expectedVersion` 으로 보내 받아들여지는지까지가 이 계약이다.
 */
describe('chat share card RSVP with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  const id = (suffix: string) => `9a190000-0000-4000-8000-0000000000${suffix}`;
  const schedule = id('e1');
  const matchId = id('e2');
  const matchRoom = id('e3');
  const startAt = new Date('2099-01-01T10:00:00Z');
  const teamRoomPath = `/api/v1/chat/rooms/${ids.room}/messages`;

  const http = () => request(app.getHttpServer());
  type Rsvp = { teamId: string; open: boolean; response: { status: string; version: number; waitlistPosition: number | null } | null };
  type Card = { targetId: string; live: { state: string; collapsed: boolean } | null; rsvp: Rsvp | null };
  const cardIn = async (roomId: string, userId: string): Promise<Card> => {
    const items = (await http().get(`/api/v1/chat/rooms/${roomId}/messages`).set('x-v1-user-id', userId).expect(200)).body.data.items as Array<{ shareCard: Card | null }>;
    return items.find((item) => item.shareCard?.targetId === schedule)!.shareCard!;
  };
  const rsvpOf = async (userId: string) => (await cardIn(ids.room, userId)).rsvp;
  let key = 0;
  const answer = (userId: string, status: string, expectedVersion: number) =>
    http().put(`/api/v1/teams/${ids.team}/schedules/${schedule}/attendance/me`)
      .set('x-v1-user-id', userId).set('idempotency-key', `chat-rsvp-${key++}`).send({ status, expectedVersion });

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    await prisma.v1TeamSchedule.create({ data: {
      id: schedule, teamId: ids.team, title: '토요 훈련', type: 'TRAINING', startAt, endAt: new Date(startAt.getTime() + 7_200_000), timezone: 'Asia/Seoul', visibility: 'PUBLIC',
    } });
    await http().post(teamRoomPath).set('x-v1-user-id', ids.a).send({ share: { kind: 'team_schedule', targetId: schedule } }).expect(201);

    // 팀 일정이 공개라 매치 방에도 카드가 올라갈 수 있다 — 거기서는 응답 칸이 없어야 한다.
    await prisma.v1Match.create({ data: {
      id: matchId, hostUserId: ids.a, sportId: home.sportId, regionId: home.regionId, title: '공유 대상 매치', placeName: '성수 풋살파크', startAt, maxParticipants: 10,
      participants: { create: [{ userId: ids.b, role: 'participant' }] },
    } });
    await prisma.v1ChatRoom.create({ data: { id: matchRoom, matchId, participants: { create: [ids.a, ids.b].map((userId) => ({ userId, visibleFromAt: new Date('2020-01-01') })) } } });
    await prisma.v1ChatMessage.create({ data: {
      chatRoomId: matchRoom, senderUserId: ids.a, messageType: 'share', body: '[일정] 토요 훈련', sentAt: new Date('2099-01-02T00:00:00Z'),
      shareCard: { kind: 'team_schedule', targetId: schedule, title: '토요 훈련', startAt: null, place: null, sub: null, route: `/teams/${ids.team}/schedules/${schedule}` },
    } });
  });
  afterAll(async () => { await cleanup?.(); });

  it('같은 카드도 읽는 팀원마다 자기 답과 버전만 싣고, 카드가 준 버전으로 다시 답할 수 있다', async () => {
    expect(await rsvpOf(ids.b)).toEqual({ teamId: ids.team, open: true, response: null });

    await answer(ids.b, 'GOING', 0).expect(200);
    await answer(ids.c, 'NOT_GOING', 0).expect(200);

    expect((await rsvpOf(ids.b))?.response).toEqual({ status: 'GOING', version: 0, waitlistPosition: null });
    expect((await rsvpOf(ids.c))?.response).toEqual({ status: 'NOT_GOING', version: 0, waitlistPosition: null });
    expect((await rsvpOf(ids.a))?.response).toBeNull();

    const version = (await rsvpOf(ids.b))!.response!.version;
    await answer(ids.b, 'NOT_GOING', version).expect(200);
    expect((await rsvpOf(ids.b))?.response).toEqual({ status: 'NOT_GOING', version: version + 1, waitlistPosition: null });
    // 낡은 버전으로 다시 보내면 서버가 막는다 — 카드의 버전이 그 쓰기와 같은 값이라는 반증.
    expect((await answer(ids.b, 'GOING', version).expect(409)).body.code).toBe('VERSION_CONFLICT');
  });

  it('응답 마감이 지나면 open 이 꺼지고 내 답은 남으며, 서버 쓰기도 같은 이유로 거절한다', async () => {
    await prisma.v1TeamSchedule.update({ where: { id: schedule }, data: { rsvpDeadlineAt: new Date(Date.now() - 60_000) } });

    expect(await rsvpOf(ids.b)).toMatchObject({ open: false, response: { status: 'NOT_GOING' } });
    expect((await answer(ids.b, 'GOING', 1).expect(409)).body.code).toBe('RSVP_DEADLINE_PASSED');

    await prisma.v1TeamSchedule.update({ where: { id: schedule }, data: { rsvpDeadlineAt: null } });
    expect((await rsvpOf(ids.b))?.open).toBe(true);
  });

  it('취소·종료된 일정은 open 이 꺼진다', async () => {
    for (const state of ['CANCELLED', 'COMPLETED'] as const) {
      await prisma.v1TeamSchedule.update({ where: { id: schedule }, data: { state } });
      expect(await rsvpOf(ids.b)).toMatchObject({ open: false });
      expect((await answer(ids.b, 'GOING', 1).expect(409)).body.code).toBe('SCHEDULE_NOT_ACTIVE');
    }
    await prisma.v1TeamSchedule.update({ where: { id: schedule }, data: { state: 'SCHEDULED' } });
  });

  it('완료 처리되지 않았어도 종료 시각이 지난 일정의 카드는 종료이고 내 답은 남는다', async () => {
    const before = await cardIn(ids.room, ids.b);
    expect(before.live?.state).toBe('scheduled');

    await prisma.v1TeamSchedule.update({ where: { id: schedule }, data: { startAt: new Date('2020-01-01T10:00:00Z'), endAt: new Date('2020-01-01T12:00:00Z') } });
    const after = await cardIn(ids.room, ids.b);
    await prisma.v1TeamSchedule.update({ where: { id: schedule }, data: { startAt, endAt: new Date(startAt.getTime() + 7_200_000) } });

    expect(after.live).toMatchObject({ state: 'ended', collapsed: false });
    expect(before.rsvp?.response).not.toBeNull();
    expect(after.rsvp?.response).toEqual(before.rsvp?.response);
  });

  it('팀 방이 아닌 방에서는 그 팀의 팀원이어도 응답 칸이 없다', async () => {
    expect((await cardIn(matchRoom, ids.b)).rsvp).toBeNull();
    expect((await cardIn(matchRoom, ids.a)).rsvp).toBeNull();
    expect((await rsvpOf(ids.b))?.response).toMatchObject({ status: 'NOT_GOING' });
  });
});
