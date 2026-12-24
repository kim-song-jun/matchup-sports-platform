import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { createV1IntegrationApp } from '../integration/integration-app';

/** 팀 내 경기: 팀원만 읽고, 팀장·매니저만 쓰며, 공개 경기 기록에는 아무것도 남기지 않는다. */
describe('팀 내 경기 HTTP/DB 계약', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let db: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `${name}-${tag}`;
  const owner = id('owner');
  const manager = id('manager');
  const players = Array.from({ length: 6 }, (_, i) => id(`p${i}`));
  const outsider = id('outsider');
  const otherOwner = id('other-owner');
  const noTeam = id('no-team');
  const allUsers = [owner, manager, ...players, outsider, otherOwner, noTeam];
  let teamId: string;
  let otherTeamId: string;
  let sportId: string;
  let regionId: string;

  const as = (userId: string) => ({
    get: (url: string) => request(app.getHttpServer()).get(`/api/v1${url}`).set('x-v1-user-id', userId),
    post: (url: string) => request(app.getHttpServer()).post(`/api/v1${url}`).set('x-v1-user-id', userId),
    put: (url: string) => request(app.getHttpServer()).put(`/api/v1${url}`).set('x-v1-user-id', userId),
    patch: (url: string) => request(app.getHttpServer()).patch(`/api/v1${url}`).set('x-v1-user-id', userId),
    del: (url: string) => request(app.getHttpServer()).delete(`/api/v1${url}`).set('x-v1-user-id', userId),
  });
  const base = () => `/teams/${teamId}/internal-matches`;
  const sidesOf = (ids: string[], count: number) => Array.from({ length: count }, (_, i) => ({ userIds: ids.filter((_, j) => j % count === i) }));

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    db = app.get(PrismaService);
    await db.v1User.createMany({
      data: allUsers.map((userId) => ({
        id: userId, email: `${userId}@example.test`, accountStatus: 'active', onboardingStatus: 'completed',
        phoneVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
    });
    await db.v1UserProfile.createMany({ data: allUsers.map((userId) => ({ userId, nickname: `닉-${userId.slice(0, 6)}` })) });
    const terms = app.get(ManagedTermsRuntimeService);
    const required = (await terms.currentSignupTerms()).items.filter((item) => item.requirement === 'required').map((item) => item.documentId);
    await Promise.all(allUsers.map((userId) => terms.acceptSignupTerms(userId, required)));
    sportId = (await db.v1Sport.create({ data: { code: `internal-${tag}`, name: '풋살' } })).id;
    regionId = (await db.v1Region.create({ data: { code: `internal-${tag}`, name: '지역', level: 2 } })).id;
    teamId = (await db.v1Team.create({ data: { ownerUserId: owner, sportId, regionId, name: `내부팀-${tag}` } })).id;
    otherTeamId = (await db.v1Team.create({ data: { ownerUserId: otherOwner, sportId, regionId, name: `다른팀-${tag}` } })).id;
    await db.v1TeamMembership.createMany({
      data: [
        { teamId, userId: owner, role: 'owner', status: 'active' },
        { teamId, userId: manager, role: 'manager', status: 'active' },
        ...players.map((userId) => ({ teamId, userId, role: 'member' as const, status: 'active' as const })),
        { teamId: otherTeamId, userId: otherOwner, role: 'owner' as const, status: 'active' as const },
        { teamId: otherTeamId, userId: outsider, role: 'member' as const, status: 'active' as const },
      ],
    });
  });

  afterAll(async () => {
    await db.v1Team.deleteMany({ where: { id: { in: [teamId, otherTeamId] } } });
    await db.v1UserProfile.deleteMany({ where: { userId: { in: allUsers } } });
    await db.v1User.deleteMany({ where: { id: { in: allUsers } } });
    await db.v1Region.delete({ where: { id: regionId } });
    await db.v1Sport.delete({ where: { id: sportId } });
    await cleanup?.();
  });

  it('미리보기: 팀장은 선택한 팀원을 1팀·2팀으로 나눈 편성을 받고, 같은 seed 는 같은 결과다', async () => {
    const body = { userIds: players, teamCount: 2, seed: 3 };
    const first = await as(owner).post(`${base()}/preview`).send(body).expect(201);
    const again = await as(owner).post(`${base()}/preview`).send(body).expect(201);
    expect(first.body.data.sides.map((side: { name: string }) => side.name)).toEqual(['1팀', '2팀']);
    expect(first.body.data.sides.map((side: { players: unknown[] }) => side.players.length)).toEqual([3, 3]);
    expect(again.body.data.sides).toEqual(first.body.data.sides);
  });

  it('팀원이 아닌 사람을 고르면 400 이고, 일반 팀원은 만들 수 없다(403)', async () => {
    await as(owner).post(`${base()}/preview`).send({ userIds: [players[0], outsider], teamCount: 2 }).expect(400);
    await as(players[0]).post(base()).send({ playedAt: '2026-11-20T10:00:00.000Z', sides: sidesOf(players, 2) }).expect(403);
    await as(players[0]).post(`${base()}/preview`).send({ userIds: players, teamCount: 2 }).expect(403);
  });

  it('만들기 → 결과 기록 → 수정 → 삭제 전체 흐름(매니저), 공개 경기 기록은 늘지 않는다', async () => {
    const gamesBefore = await db.v1Game.count();
    const created = await as(manager).post(base()).send({ playedAt: '2026-11-20T10:00:00.000Z', sides: sidesOf(players, 2) }).expect(201);
    const match = created.body.data;
    expect(match.sides.map((side: { name: string; score: number | null }) => [side.name, side.score])).toEqual([['1팀', null], ['2팀', null]]);
    expect(match.canManage).toBe(true);
    const [scorer, assister] = match.sides[0].players.map((player: { userId: string }) => player.userId);

    const recorded = await as(owner).put(`${base()}/${match.id}/result`).send({
      scores: [2, 1], goals: [{ sideNumber: 1, scorerUserId: scorer, assistUserId: assister }],
    }).expect(200);
    expect(recorded.body.data.sides.map((side: { score: number }) => side.score)).toEqual([2, 1]);
    expect(recorded.body.data.goals).toHaveLength(1);
    expect(recorded.body.data.resultRecorded).toBe(true);

    const edited = await as(owner).put(`${base()}/${match.id}/result`).send({ scores: [3, 3], goals: [] }).expect(200);
    expect(edited.body.data.sides.map((side: { score: number }) => side.score)).toEqual([3, 3]);
    expect(edited.body.data.goals).toHaveLength(0);

    await as(owner).del(`${base()}/${match.id}`).expect(200);
    await as(owner).get(`${base()}/${match.id}`).expect(404);
    expect(await db.v1TeamInternalMatchPlayer.count({ where: { matchId: match.id } })).toBe(0);
    expect(await db.v1Game.count()).toBe(gamesBefore);
  });

  it('결과 검증: 점수보다 많은 득점 기록·다른 팀 선수·자기 어시스트는 422', async () => {
    const created = await as(owner).post(base()).send({ playedAt: '2026-11-21T10:00:00.000Z', sides: sidesOf(players, 2) }).expect(201);
    const match = created.body.data;
    const [a, b] = match.sides[0].players.map((player: { userId: string }) => player.userId);
    const other = match.sides[1].players[0].userId;
    const put = (payload: object) => as(owner).put(`${base()}/${match.id}/result`).send(payload);
    await put({ scores: [0, 0], goals: [{ sideNumber: 1, scorerUserId: a }] }).expect(422);
    await put({ scores: [1, 0], goals: [{ sideNumber: 1, scorerUserId: other }] }).expect(422);
    await put({ scores: [1, 0], goals: [{ sideNumber: 1, scorerUserId: a, assistUserId: a }] }).expect(422);
    await put({ scores: [1, 0], goals: [{ sideNumber: 1, scorerUserId: a, assistUserId: other }] }).expect(422);
    await put({ scores: [1], goals: [] }).expect(400);
    // 어시스트를 비우는 건 null 로 보내도 같다 — '그 팀 선수만' 오류가 아니라 정상 저장이다.
    await put({ scores: [1, 0], goals: [{ sideNumber: 1, scorerUserId: a, assistUserId: null }] }).expect(200);
    await put({ scores: [1, 0], goals: [{ sideNumber: 1, scorerUserId: a, assistUserId: b }] }).expect(200);
  });

  it('팀원은 목록·상세를 볼 수 있고, 다른 팀 사람·팀 없는 사용자는 403 이다', async () => {
    const list = await as(players[1]).get(base()).expect(200);
    expect(list.body.data.items.length).toBeGreaterThan(0);
    const first = list.body.data.items[0];
    expect(first.sides).toHaveLength(2);
    await as(players[1]).get(`${base()}/${first.id}`).expect(200);

    for (const who of [outsider, noTeam, otherOwner]) {
      await as(who).get(base()).expect(403);
      await as(who).get(`${base()}/${first.id}`).expect(403);
      await as(who).put(`${base()}/${first.id}/result`).send({ scores: [1, 0] }).expect(403);
      await as(who).del(`${base()}/${first.id}`).expect(403);
    }
    await request(app.getHttpServer()).get(`/api/v1${base()}`).expect(401);
  });

  describe('참석 투표', () => {
    const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    const respond = (userId: string, scheduleId: string, status: 'GOING' | 'NOT_GOING') =>
      as(userId)
        .put(`/teams/${teamId}/schedules/${scheduleId}/attendance/me`)
        .set('idempotency-key', randomUUID())
        .send({ status, expectedVersion: 0 });

    it('열기: 팀 일정이 함께 만들어지고, 일반 팀원은 열 수 없고, 마감이 시작보다 늦거나 지났으면 422', async () => {
      const body = { playedAt: inHours(48), rsvpDeadlineAt: inHours(24) };
      await as(players[0]).post(`${base()}/votes`).send(body).expect(403);
      await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(24), rsvpDeadlineAt: inHours(48) }).expect(422);
      await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(24), rsvpDeadlineAt: inHours(-1) }).expect(422);

      const opened = await as(manager).post(`${base()}/votes`).send(body).expect(201);
      expect(opened.body.data).toMatchObject({ status: 'voting', sides: [], resultRecorded: false });
      const schedule = await db.v1TeamSchedule.findUniqueOrThrow({ where: { id: opened.body.data.scheduleId } });
      expect(schedule).toMatchObject({ teamId, title: '팀 내 경기', type: 'EVENT', state: 'SCHEDULED', visibility: 'TEAM' });
      // 새 일정 알림 + 마감 3시간 전 자동 리마인더가 같은 트랜잭션에 예약된다.
      const outbox = await db.v1OutboxEvent.findMany({ where: { aggregateId: schedule.id } });
      expect(outbox.length).toBeGreaterThanOrEqual(2);
      await as(owner).del(`${base()}/${opened.body.data.id}`).expect(200);
    });

    it('응답 → 현황: 팀장·매니저만 명단(응답 시각 없음)을 보고, 일반 팀원은 숫자와 내 응답만 본다', async () => {
      const opened = (await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(48), rsvpDeadlineAt: inHours(24) }).expect(201)).body.data;
      await respond(players[0], opened.scheduleId, 'GOING').expect(200);
      await respond(players[1], opened.scheduleId, 'NOT_GOING').expect(200);

      const asManager = (await as(manager).get(`${base()}/${opened.id}`).expect(200)).body.data;
      expect(asManager.vote.counts).toEqual({ going: 1, notGoing: 1, noResponse: 6 });
      expect(asManager.vote.attendees).toHaveLength(8);
      expect(asManager.vote.attendees.find((row: { userId: string }) => row.userId === players[0]).status).toBe('GOING');
      expect(JSON.stringify(asManager.vote.attendees)).not.toMatch(/respondedAt|updatedAt|createdAt/);

      const asMember = (await as(players[0]).get(`${base()}/${opened.id}`).expect(200)).body.data;
      expect(asMember.vote.attendees).toBeNull();
      expect(asMember.vote.myStatus).toBe('GOING');
      expect(asMember.vote.counts).toEqual(asManager.vote.counts);
      await as(owner).del(`${base()}/${opened.id}`).expect(200);
    });

    it('투표 수정: 시작·마감을 고치면 응답은 남고 변경 알림 한 건이 가며, 검증·권한·확정 뒤 수정은 막힌다', async () => {
      const opened = (await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(72), rsvpDeadlineAt: inHours(48) }).expect(201)).body.data;
      await respond(players[0], opened.scheduleId, 'GOING').expect(200);
      const patch = (userId: string, payload: object) => as(userId).patch(`${base()}/${opened.id}/vote`).send(payload);
      const changedRows = () => db.v1OutboxEvent.findMany({ where: { aggregateId: opened.scheduleId, type: 'SCHEDULE_CHANGED_NOTIFICATION' } });

      await patch(players[0], { rsvpDeadlineAt: inHours(30) }).expect(403);
      await patch(owner, {}).expect(422);
      await patch(owner, { rsvpDeadlineAt: inHours(80) }).expect(422); // 마감이 시작보다 뒤
      await patch(owner, { rsvpDeadlineAt: inHours(-1) }).expect(422); // 이미 지난 마감
      await patch(owner, { playedAt: inHours(-1) }).expect(422); // 이미 지난 시작
      expect(await changedRows()).toHaveLength(0);

      // 마감만 앞당겨도 변경 알림이 한 건 예약된다. 낸 응답은 그대로다.
      const moved = (await patch(owner, { rsvpDeadlineAt: inHours(30) }).expect(200)).body.data;
      expect(new Date(moved.vote.rsvpDeadlineAt).getTime()).toBeGreaterThan(Date.now() + 29 * 3_600_000);
      expect(moved.vote.counts.going).toBe(1);
      const [row, ...rest] = await changedRows();
      expect(rest).toHaveLength(0);
      expect(row.payload).toMatchObject({ rsvpDeadlineAt: expect.any(String), previousRsvpDeadlineAt: expect.any(String) });

      // 시작과 마감을 함께 고치면 경기 시각·일정이 같이 바뀐다.
      const nextStart = inHours(96);
      const both = (await patch(owner, { playedAt: nextStart, rsvpDeadlineAt: inHours(60) }).expect(200)).body.data;
      expect(new Date(both.playedAt).toISOString()).toBe(nextStart);
      const schedule = await db.v1TeamSchedule.findUniqueOrThrow({ where: { id: opened.scheduleId } });
      expect(schedule.startAt.toISOString()).toBe(nextStart);

      // 같은 값을 다시 보내면 아무것도 바뀌지 않고, 팀을 짠 뒤에는 고칠 수 없다(409).
      const versionBefore = (await db.v1TeamSchedule.findUniqueOrThrow({ where: { id: opened.scheduleId } })).version;
      await patch(owner, { playedAt: nextStart }).expect(200);
      expect((await db.v1TeamSchedule.findUniqueOrThrow({ where: { id: opened.scheduleId } })).version).toBe(versionBefore);
      await as(owner).post(`${base()}/${opened.id}/formation`).send({ sides: sidesOf(players.slice(0, 4), 2) }).expect(201);
      const afterFormed = await patch(owner, { rsvpDeadlineAt: inHours(40) }).expect(409);
      expect(afterFormed.body.code).toBe('INTERNAL_MATCH_NOT_VOTING');
      await as(owner).del(`${base()}/${opened.id}`).expect(200);
    });

    it('장소만 고쳐도 변경 알림이 예약되고, 이어서 시각을 고친 알림이 장소 변경을 이어받는다. 편성 뒤에는 장소 API 로 고친다', async () => {
      const opened = (await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(72), rsvpDeadlineAt: inHours(48) }).expect(201)).body.data;
      const changedRows = () =>
        db.v1OutboxEvent.findMany({ where: { aggregateId: opened.scheduleId, type: 'SCHEDULE_CHANGED_NOTIFICATION' }, orderBy: { createdAt: 'asc' } });
      const place = (url: string, placeName: string | null) => as(owner).patch(`${base()}/${opened.id}/${url}`).send({ placeName });

      await place('place', '마포 풋살장').expect(409);
      await place('vote', '마포 풋살장').expect(200);
      await place('vote', '마포 풋살장').expect(200); // 같은 장소는 다시 알리지 않는다
      expect((await changedRows()).map((row) => row.payload)).toEqual([expect.objectContaining({ placeChanged: true })]);

      await as(owner).patch(`${base()}/${opened.id}/vote`).send({ playedAt: inHours(96) }).expect(200);
      expect((await changedRows())[1].payload).toMatchObject({ placeChanged: true });

      await as(owner).post(`${base()}/${opened.id}/formation`).send({ sides: sidesOf(players.slice(0, 4), 2) }).expect(201);
      const formed = (await place('place', '상암 풋살장').expect(200)).body.data;
      expect(formed.place.name).toBe('상암 풋살장');
      expect((await db.v1TeamSchedule.findUniqueOrThrow({ where: { id: opened.scheduleId } })).placeName).toBe('상암 풋살장');
      expect((await changedRows()).at(-1)?.payload).toMatchObject({ placeChanged: true });
      const rowsBefore = (await changedRows()).length;
      await place('place', '상암 풋살장').expect(200); // 같은 장소는 다시 알리지 않는다
      expect(await changedRows()).toHaveLength(rowsBefore);
      await as(owner).del(`${base()}/${opened.id}`).expect(200);
    });

    it('투표 중에는 결과를 기록할 수 없고(409), 일정 화면에서 바꾸거나 취소할 수도 없다(409)', async () => {
      const opened = (await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(48), rsvpDeadlineAt: inHours(24) }).expect(201)).body.data;
      const recorded = await as(owner).put(`${base()}/${opened.id}/result`).send({ scores: [1, 0] }).expect(409);
      expect(recorded.body.code).toBe('INTERNAL_MATCH_NOT_FORMED');
      const cancelled = await as(owner)
        .post(`/teams/${teamId}/schedules/${opened.scheduleId}/cancel`)
        .set('idempotency-key', randomUUID())
        .send({ expectedVersion: 0, cancelReason: '취소' })
        .expect(409);
      expect(cancelled.body.code).toBe('SCHEDULE_MANAGED_BY_INTERNAL_MATCH');
      await as(owner).del(`${base()}/${opened.id}`).expect(200);
    });

    it('마감하고 팀 짜기: 불참자는 422, 미응답자는 참석으로 기록되고, 투표가 닫히고, 한 번만 된다(409)', async () => {
      const opened = (await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(48), rsvpDeadlineAt: inHours(24) }).expect(201)).body.data;
      await respond(players[0], opened.scheduleId, 'GOING').expect(200);
      await respond(players[1], opened.scheduleId, 'NOT_GOING').expect(200);
      // '미정'을 없애기 전에 본인이 남긴 응답.
      await db.v1ScheduleAttendance.create({ data: { scheduleId: opened.scheduleId, userId: players[2], status: 'MAYBE', source: 'SELF' } });

      await as(players[0]).post(`${base()}/${opened.id}/formation`).send({ sides: sidesOf(players.slice(2, 6), 2) }).expect(403);
      const notGoing = await as(owner).post(`${base()}/${opened.id}/formation`).send({ sides: sidesOf(players.slice(0, 4), 2) }).expect(422);
      expect(notGoing.body.code).toBe('INTERNAL_MATCH_PLAYER_NOT_GOING');
      expect(await db.v1TeamInternalMatchPlayer.count({ where: { matchId: opened.id } })).toBe(0);

      const roster = [players[0], players[2], players[3], players[4]];
      const formed = await as(manager).post(`${base()}/${opened.id}/formation`).send({ sides: sidesOf(roster, 2) }).expect(201);
      expect(formed.body.data.status).toBe('formed');
      expect(formed.body.data.sides.map((side: { players: unknown[] }) => side.players.length)).toEqual([2, 2]);
      // 미응답이던 팀원은 참석으로 함께 기록된다.
      const rows = await db.v1ScheduleAttendance.findMany({ where: { scheduleId: opened.scheduleId, status: 'GOING' } });
      expect(rows.map((row) => row.userId).sort()).toEqual([...roster].sort());
      // 본인이 답한 사람만 SELF, 미응답과 예전 '미정'은 운영진이 대신 정한 응답이다.
      expect(Object.fromEntries(rows.map((row) => [row.userId, row.source]))).toEqual({
        [players[0]]: 'SELF', [players[2]]: 'MANAGER', [players[3]]: 'MANAGER', [players[4]]: 'MANAGER',
      });
      // 투표가 닫혀 더 이상 응답할 수 없다.
      const late = await respond(players[5], opened.scheduleId, 'GOING');
      expect(late.status).toBe(409);
      await as(owner).post(`${base()}/${opened.id}/formation`).send({ sides: sidesOf(roster, 2) }).expect(409);
      // 팀을 짠 뒤에는 결과를 기록할 수 있다.
      await as(owner).put(`${base()}/${opened.id}/result`).send({ scores: [2, 1] }).expect(200);
    });

    it('투표를 지우면 일정은 취소로 남고 팀원에게 취소 알림이 나간다', async () => {
      const opened = (await as(owner).post(`${base()}/votes`).send({ playedAt: inHours(48), rsvpDeadlineAt: inHours(24) }).expect(201)).body.data;
      await as(owner).del(`${base()}/${opened.id}`).expect(200);
      expect(await db.v1TeamSchedule.findUniqueOrThrow({ where: { id: opened.scheduleId } })).toMatchObject({ state: 'CANCELLED' });
      expect(await db.v1TeamInternalMatch.count({ where: { id: opened.id } })).toBe(0);
      const notices = await db.v1OutboxEvent.findMany({ where: { aggregateId: opened.scheduleId, type: 'SCHEDULE_CANCELLED_NOTIFICATION' } });
      expect(notices).toHaveLength(1);
    });

    it('투표 없이 바로 짠 경기는 처음부터 formed 이고, 팀 일정과 등록 알림이 함께 생기며 참석은 묻지 않는다', async () => {
      const created = (await as(owner).post(base()).send({ playedAt: inHours(48), sides: sidesOf(players, 2) }).expect(201)).body.data;
      expect(created).toMatchObject({ status: 'formed', scheduleId: expect.any(String), vote: null });
      expect(await db.v1ScheduleAttendance.count({ where: { scheduleId: created.scheduleId, status: 'GOING' } })).toBe(players.length);
      const notices = await db.v1OutboxEvent.findMany({ where: { aggregateId: created.scheduleId } });
      expect(notices.map((row) => row.payload)).toEqual([expect.objectContaining({ internalMatchId: created.id })]);
      await respond(players[0], created.scheduleId, 'NOT_GOING').expect(409);
      await as(owner).del(`${base()}/${created.id}`).expect(200);
    });
  });

  it('다른 팀의 경기 id 로는 읽거나 고칠 수 없다', async () => {
    const mine = (await as(owner).get(base()).expect(200)).body.data.items[0];
    await as(otherOwner).get(`/teams/${otherTeamId}/internal-matches/${mine.id}`).expect(404);
    await as(otherOwner).del(`/teams/${otherTeamId}/internal-matches/${mine.id}`).expect(404);
  });
});
