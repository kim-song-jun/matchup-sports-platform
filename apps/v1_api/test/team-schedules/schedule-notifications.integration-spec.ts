import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { ScheduleReminderService } from '../../src/jobs/schedule-reminders/schedule-reminder.service';
import type { GameOperationClaim } from '../../src/jobs/v1-game-operations-worker.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  SCHEDULE_CANCELLED_NOTIFICATION_TYPE,
  SCHEDULE_CHANGED_NOTIFICATION_TYPE,
  SCHEDULE_CREATED_NOTIFICATION_TYPE,
  TeamSchedulesService,
} from '../../src/team-schedules/team-schedules.service';

/**
 * Task 180 H1-schedule-created·cancelled·changed — 일정 생성·취소·시간 변경이 같은 트랜잭션에 outbox 행을 남기고,
 * 워커 핸들러가 그 행으로 발송 시점의 팀원(만든·취소한·고친 본인, '불참' 응답자 제외)에게 알림을 쓰는지.
 */
const prisma = new PrismaService();
const service = new TeamSchedulesService(prisma);
const handlers = new ScheduleReminderService({} as never);

const ids = {
  team: randomUUID(),
  region: randomUUID(),
  owner: randomUUID(),
  manager: randomUUID(),
  going: randomUUID(),
  notGoing: randomUUID(),
};

const authUser = (id: string) => ({ id, email: `${id}@example.test`, accountStatus: 'active' as const, onboardingStatus: 'completed' as const });

async function runOutbox(businessKey: string, run: (claim: GameOperationClaim, tx: Prisma.TransactionClient) => Promise<void>) {
  const row = await prisma.v1OutboxEvent.findUniqueOrThrow({ where: { businessKey } });
  const claim: GameOperationClaim = { ...row, leaseOwner: 'spec', leaseUntil: new Date(), afterCommit: [] };
  await prisma.$transaction((tx) => run(claim, tx));
  return row;
}

async function noticesFor(scheduleId: string, title: string) {
  const rows = await prisma.v1Notification.findMany({ where: { targetId: `${ids.team}:${scheduleId}`, title }, select: { recipientUserId: true, body: true, deepLink: true } });
  return rows;
}

describe('Task 180 H1 — 일정 생성·취소·시간 변경 알림(outbox → 워커 핸들러)', () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for schedule notification integration verification');
    await prisma.$connect();
    const users = [ids.owner, ids.manager, ids.going, ids.notGoing];
    await prisma.v1User.createMany({
      data: users.map((id) => ({ id, email: `${id}@example.test`, phone: `010${id.replace(/-/g, '').slice(0, 8)}`, accountStatus: 'active', onboardingStatus: 'completed' })),
    });
    await prisma.v1UserProfile.createMany({ data: users.map((userId, index) => ({ userId, nickname: `알림${index}` })) });
    const sport = await prisma.v1Sport.upsert({ where: { code: 'football' }, update: {}, create: { code: 'football', name: 'H1 Football' }, select: { id: true } });
    await prisma.v1Region.create({ data: { id: ids.region, code: `H1_SCHEDULE_NOTICE_${ids.region.slice(0, 8)}`, name: 'H1 Region', level: 2 } });
    await prisma.v1Team.create({ data: { id: ids.team, ownerUserId: ids.owner, sportId: sport.id, regionId: ids.region, name: '마포 FC' } });
    await prisma.v1TeamMembership.createMany({
      data: [
        { teamId: ids.team, userId: ids.owner, role: 'owner', status: 'active' },
        { teamId: ids.team, userId: ids.manager, role: 'manager', status: 'active' },
        { teamId: ids.team, userId: ids.going, role: 'member', status: 'active' },
        { teamId: ids.team, userId: ids.notGoing, role: 'member', status: 'active' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('만든 사람을 뺀 팀원에게 새 일정 알림, 취소한 사람·불참 응답자를 뺀 팀원에게 취소 알림을 쓴다', async () => {
    const startAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000);
    const created = (await service.create(
      authUser(ids.owner),
      ids.team,
      { title: '화요일 정기 훈련', type: 'TRAINING', startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 2 * 60 * 60 * 1_000).toISOString(), timezone: 'Asia/Seoul' },
      `h1-created-${randomUUID()}`,
    )) as { id: string };

    const createdRow = await runOutbox(`schedule:${created.id}:created-notification`, (claim, tx) => handlers.scheduleCreatedNotificationHandler(claim, tx));
    expect(createdRow).toMatchObject({ type: SCHEDULE_CREATED_NOTIFICATION_TYPE, payload: { scheduleId: created.id, actorUserId: ids.owner } });
    const createdNotices = await noticesFor(created.id, '새 일정이 올라왔어요');
    expect(createdNotices.map((row) => row.recipientUserId).sort()).toEqual([ids.manager, ids.going, ids.notGoing].sort());
    expect(createdNotices[0].deepLink).toBe(`/teams/${ids.team}/schedules/${created.id}`);

    await prisma.v1ScheduleAttendance.create({ data: { scheduleId: created.id, userId: ids.notGoing, status: 'NOT_GOING' } });
    await service.cancel(authUser(ids.manager), ids.team, created.id, { expectedVersion: 0, cancelReason: '우천으로 취소해요.' }, `h1-cancel-${randomUUID()}`);

    const cancelKey = `schedule:${created.id}:cancelled-notification`;
    const cancelledRow = await runOutbox(cancelKey, (claim, tx) => handlers.scheduleCancelledNotificationHandler(claim, tx));
    expect(cancelledRow).toMatchObject({ type: SCHEDULE_CANCELLED_NOTIFICATION_TYPE, payload: { scheduleId: created.id, actorUserId: ids.manager } });
    const cancelled = await noticesFor(created.id, '일정이 취소됐어요');
    expect(cancelled.map((row) => row.recipientUserId).sort()).toEqual([ids.owner, ids.going].sort());
    expect(cancelled[0].body).toContain('· 우천으로 취소해요.');

    // 같은 outbox 행을 다시 처리해도(재시도) 알림이 늘지 않는다.
    await runOutbox(cancelKey, (claim, tx) => handlers.scheduleCancelledNotificationHandler(claim, tx));
    expect(await noticesFor(created.id, '일정이 취소됐어요')).toHaveLength(2);
  });

  it('시작·종료 시각을 바꾼 수정만 시간 변경 알림을 남기고, 고친 본인과 불참 응답자를 뺀 팀원에게 간다', async () => {
    const DAY = 24 * 60 * 60 * 1_000;
    const HOUR = 60 * 60 * 1_000;
    const startAt = new Date(Date.now() + 7 * DAY);
    const endAt = new Date(startAt.getTime() + 2 * HOUR);
    const created = (await service.create(
      authUser(ids.owner),
      ids.team,
      { title: '목요 연습', type: 'TRAINING', startAt: startAt.toISOString(), endAt: endAt.toISOString(), timezone: 'Asia/Seoul' },
      `h1-change-create-${randomUUID()}`,
    )) as { id: string };
    await prisma.v1ScheduleAttendance.create({ data: { scheduleId: created.id, userId: ids.notGoing, status: 'NOT_GOING' } });
    const changedRows = () => prisma.v1OutboxEvent.findMany({ where: { aggregateId: created.id, type: SCHEDULE_CHANGED_NOTIFICATION_TYPE } });
    const edit = (expectedVersion: number, patch: Record<string, string>) =>
      service.update(authUser(ids.owner), ids.team, created.id, { expectedVersion, ...patch }, `h1-change-${randomUUID()}`);

    // 제목만 바꾸면 헛걸음이 생기지 않으니 알리지 않는다.
    await edit(0, { title: '목요 풋살 연습' });
    expect(await changedRows()).toHaveLength(0);

    const nextStart = new Date(startAt.getTime() + 2 * HOUR);
    const nextEnd = new Date(endAt.getTime() + 2 * HOUR);
    await edit(1, { startAt: nextStart.toISOString(), endAt: nextEnd.toISOString() });
    const [row, ...rest] = await changedRows();
    expect(rest).toHaveLength(0);
    expect(row).toMatchObject({
      businessKey: `schedule:${created.id}:changed-notification:2`,
      payload: {
        scheduleId: created.id,
        actorUserId: ids.owner,
        previousStartAt: startAt.toISOString(),
        previousEndAt: endAt.toISOString(),
        startAt: nextStart.toISOString(),
        endAt: nextEnd.toISOString(),
      },
    });
    // 연달아 고치는 동안 나가지 않게 잠깐 늦춰서 예약한다.
    expect(row.availableAt.getTime()).toBeGreaterThan(Date.now() + 30_000);

    await runOutbox(row.businessKey, (claim, tx) => handlers.scheduleChangedNotificationHandler(claim, tx));
    const notices = await noticesFor(created.id, '일정 시간이 바뀌었어요');
    expect(notices.map((notice) => notice.recipientUserId).sort()).toEqual([ids.manager, ids.going].sort());
    expect(notices[0].body).toContain('"마포 FC" · 목요 풋살 연습 · ');
    expect(notices[0].body).toContain(' → ');
    expect(notices[0].deepLink).toBe(`/teams/${ids.team}/schedules/${created.id}`);

    // 같은 outbox 행을 다시 처리해도(재시도) 알림이 늘지 않는다.
    await runOutbox(row.businessKey, (claim, tx) => handlers.scheduleChangedNotificationHandler(claim, tx));
    expect(await noticesFor(created.id, '일정 시간이 바뀌었어요')).toHaveLength(2);

    // 이미 끝난 시각으로 바꾸면 알리지 않는다.
    const pastStart = new Date(Date.now() - 2 * DAY);
    await edit(2, { startAt: pastStart.toISOString(), endAt: new Date(pastStart.getTime() + HOUR).toISOString() });
    expect(await changedRows()).toHaveLength(1);
  });

  it('응답 마감만 바꿔도 변경 알림이 나가고, 시각과 함께 바꾸면 한 건에 둘 다 실린다', async () => {
    const DAY = 24 * 60 * 60 * 1_000;
    const HOUR = 60 * 60 * 1_000;
    const startAt = new Date(Date.now() + 7 * DAY);
    const endAt = new Date(startAt.getTime() + 2 * HOUR);
    const deadline = new Date(startAt.getTime() - 24 * HOUR);
    const created = (await service.create(
      authUser(ids.owner),
      ids.team,
      {
        title: '수요 연습', type: 'TRAINING', startAt: startAt.toISOString(), endAt: endAt.toISOString(), timezone: 'Asia/Seoul',
        rsvpDeadlineAt: deadline.toISOString(),
      },
      `h1-deadline-create-${randomUUID()}`,
    )) as { id: string };
    const changedRows = () => prisma.v1OutboxEvent.findMany({ where: { aggregateId: created.id, type: SCHEDULE_CHANGED_NOTIFICATION_TYPE } });
    const edit = (expectedVersion: number, patch: Record<string, string>) =>
      service.update(authUser(ids.owner), ids.team, created.id, { expectedVersion, ...patch }, `h1-deadline-${randomUUID()}`);

    // 마감만 앞당겨도 팀원은 모르고 지나치면 안 되니 알린다.
    const nextDeadline = new Date(deadline.getTime() - 6 * HOUR);
    await edit(0, { rsvpDeadlineAt: nextDeadline.toISOString() });
    const [row, ...rest] = await changedRows();
    expect(rest).toHaveLength(0);
    expect(row.payload).toMatchObject({
      previousRsvpDeadlineAt: deadline.toISOString(),
      rsvpDeadlineAt: nextDeadline.toISOString(),
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
    });
    await runOutbox(row.businessKey, (claim, tx) => handlers.scheduleChangedNotificationHandler(claim, tx));
    const notices = await noticesFor(created.id, '일정 시간이 바뀌었어요');
    expect(notices.length).toBeGreaterThan(0);
    expect(notices[0].body).toContain('응답 마감 ');
    expect(notices[0].body).not.toContain('종료 ');

    // 같은 마감으로 다시 저장하면 바뀐 게 없어 새 행이 생기지 않는다.
    await edit(1, { rsvpDeadlineAt: nextDeadline.toISOString() });
    expect(await changedRows()).toHaveLength(1);

    // 시각과 마감을 함께 바꾸면 한 건에 둘 다 싣는다. 앞선 알림이 아직 안 나갔으면 그 알림의 옛 마감을 이어받는다.
    // (마감을 처음 값으로 되돌리면 알릴 변화가 없어 마감은 싣지 않는다 — 시각 변경과 같은 합치기 규칙이다.)
    const nextStart = new Date(startAt.getTime() + HOUR);
    const lastDeadline = new Date(deadline.getTime() - 12 * HOUR);
    await edit(2, { startAt: nextStart.toISOString(), endAt: new Date(endAt.getTime() + HOUR).toISOString(), rsvpDeadlineAt: lastDeadline.toISOString() });
    const latest = (await changedRows()).find((r) => r.businessKey.endsWith(':3'));
    expect(latest?.payload).toMatchObject({
      startAt: nextStart.toISOString(),
      previousRsvpDeadlineAt: deadline.toISOString(),
      rsvpDeadlineAt: lastDeadline.toISOString(),
    });
  });

  it('연달아 고치면 한 건으로 합쳐 처음 시각 → 마지막 시각을 알리고, 처음 시각으로 되돌리면 알리지 않는다', async () => {
    const DAY = 24 * 60 * 60 * 1_000;
    const HOUR = 60 * 60 * 1_000;
    const make = async (title: string) => {
      const startAt = new Date(Date.now() + 8 * DAY);
      const endAt = new Date(startAt.getTime() + 2 * HOUR);
      const created = (await service.create(
        authUser(ids.owner),
        ids.team,
        { title, type: 'TRAINING', startAt: startAt.toISOString(), endAt: endAt.toISOString(), timezone: 'Asia/Seoul' },
        `h1-chain-create-${randomUUID()}`,
      )) as { id: string };
      return { id: created.id, startAt, endAt };
    };
    const move = (scheduleId: string, expectedVersion: number, startAt: Date) =>
      service.update(
        authUser(ids.owner),
        ids.team,
        scheduleId,
        { expectedVersion, startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 2 * HOUR).toISOString() },
        `h1-chain-${randomUUID()}`,
      );
    const changedKeys = async (scheduleId: string) =>
      (await prisma.v1OutboxEvent.findMany({ where: { aggregateId: scheduleId, type: SCHEDULE_CHANGED_NOTIFICATION_TYPE }, orderBy: { businessKey: 'asc' } })).map((row) => row.businessKey);
    const deliver = (businessKey: string) => runOutbox(businessKey, (claim, tx) => handlers.scheduleChangedNotificationHandler(claim, tx));

    // A→B→C: 앞선 행은 건너뛰고 마지막 행이 A→C 를 한 번 알린다.
    const chain = await make('연속 수정');
    await move(chain.id, 0, new Date(chain.startAt.getTime() + HOUR));
    await move(chain.id, 1, new Date(chain.startAt.getTime() + 2 * HOUR));
    const [first, last] = await changedKeys(chain.id);
    expect(first).toBe(`schedule:${chain.id}:changed-notification:1`);
    expect(last).toBe(`schedule:${chain.id}:changed-notification:2`);
    expect((await prisma.v1OutboxEvent.findUniqueOrThrow({ where: { businessKey: last } })).payload).toMatchObject({
      previousStartAt: chain.startAt.toISOString(),
      startAt: new Date(chain.startAt.getTime() + 2 * HOUR).toISOString(),
    });
    await deliver(first);
    expect(await noticesFor(chain.id, '일정 시간이 바뀌었어요')).toHaveLength(0);
    await deliver(last);
    // 고친 본인(owner)만 빠지고 팀원 셋이 한 건씩 받는다.
    expect((await noticesFor(chain.id, '일정 시간이 바뀌었어요')).map((notice) => notice.recipientUserId).sort()).toEqual([ids.manager, ids.going, ids.notGoing].sort());

    // A→B→A: 되돌린 수정은 행을 만들지 않고, 앞선 행은 일정이 이미 처음 시각이라 건너뛴다.
    const reverted = await make('되돌린 수정');
    await move(reverted.id, 0, new Date(reverted.startAt.getTime() + HOUR));
    await move(reverted.id, 1, reverted.startAt);
    const keys = await changedKeys(reverted.id);
    expect(keys).toHaveLength(1);
    await deliver(keys[0]);
    expect(await noticesFor(reverted.id, '일정 시간이 바뀌었어요')).toHaveLength(0);
  });

  it('워커가 이미 집은(PROCESSING) 행도 아직 안 나간 것으로 보고 옛 시각을 이어받는다', async () => {
    const HOUR = 60 * 60 * 1_000;
    const make = async (title: string) => {
      const startAt = new Date(Date.now() + 9 * 24 * HOUR);
      const created = (await service.create(
        authUser(ids.owner),
        ids.team,
        { title, type: 'TRAINING', startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 2 * HOUR).toISOString(), timezone: 'Asia/Seoul' },
        `h1-claimed-create-${randomUUID()}`,
      )) as { id: string };
      return { id: created.id, startAt };
    };
    const move = (scheduleId: string, expectedVersion: number, startAt: Date) =>
      service.update(
        authUser(ids.owner),
        ids.team,
        scheduleId,
        { expectedVersion, startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 2 * HOUR).toISOString() },
        `h1-claimed-${randomUUID()}`,
      );
    const claim = (scheduleId: string, version: number) =>
      // v1_outbox_version_cas 트리거가 UPDATE 마다 version + 1 을 요구한다(어기면 40001).
      prisma.v1OutboxEvent.update({
        where: { businessKey: `schedule:${scheduleId}:changed-notification:${version}` },
        data: { status: 'PROCESSING', version: { increment: 1 } },
      });
    const changedKeys = async (scheduleId: string) =>
      (await prisma.v1OutboxEvent.findMany({ where: { aggregateId: scheduleId, type: SCHEDULE_CHANGED_NOTIFICATION_TYPE } })).map((row) => row.businessKey).sort();

    // A→B 알림을 워커가 집은 뒤 B→C: 알린 적 없는 B 가 아니라 A 에서 출발한다.
    const moved = await make('집은 뒤 다시 수정');
    await move(moved.id, 0, new Date(moved.startAt.getTime() + HOUR));
    await claim(moved.id, 1);
    await move(moved.id, 1, new Date(moved.startAt.getTime() + 2 * HOUR));
    expect((await prisma.v1OutboxEvent.findUniqueOrThrow({ where: { businessKey: `schedule:${moved.id}:changed-notification:2` } })).payload).toMatchObject({
      previousStartAt: moved.startAt.toISOString(),
    });

    // 집은 뒤 B→A: 알릴 변화가 없어 새 행을 만들지 않는다.
    const reverted = await make('집은 뒤 되돌림');
    await move(reverted.id, 0, new Date(reverted.startAt.getTime() + HOUR));
    await claim(reverted.id, 1);
    await move(reverted.id, 1, reverted.startAt);
    expect(await changedKeys(reverted.id)).toEqual([`schedule:${reverted.id}:changed-notification:1`]);
  });
});
