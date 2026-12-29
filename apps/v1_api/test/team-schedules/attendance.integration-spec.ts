import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ScheduleAttendanceService } from '../../src/team-schedules/attendance.service';
import { releaseDepartedAttendance } from '../../src/team-schedules/attendance-write';
import { PrismaService } from '../../src/prisma/prisma.service';
import { holdRowLock, isStillPending } from './helpers/lock-barrier';

const ids = {
  team: '6c000000-0000-4000-8000-000000000020',
  sport: '6c000000-0000-4000-8000-000000000010',
  region: '6c000000-0000-4000-8000-000000000011',
  owner: '6c000000-0000-4000-8000-000000000001',
  userA: '6c000000-0000-4000-8000-000000000002',
  userB: '6c000000-0000-4000-8000-000000000003',
  userC: '6c000000-0000-4000-8000-000000000004',
  nonMember: '6c000000-0000-4000-8000-000000000005',
} as const;

const prisma = new PrismaService();

const authUser = (id: string) => ({
  id,
  email: `${id}@example.test`,
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
});

async function captureFailure(operation: () => Promise<unknown>) {
  try {
    await operation();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to fail');
}

function expectHttpCode(error: unknown, status: number, code: string) {
  expect(error).toBeInstanceOf(HttpException);
  const exception = error as HttpException;
  expect(exception.getStatus()).toBe(status);
  expect(exception.getResponse()).toEqual(expect.objectContaining({ code }));
}

/**
 * `id` 를 넘기지 않으면 헬퍼가 매번 새로 만든다. 이 스위트는 테스트마다 정리하지 않아
 * 스케줄 행이 계속 쌓이는데, 예전에는 호출부가 UUID 끝자리를 손으로 매겼다 --
 * 다른 브랜치가 같은 번호를 고르면 `Unique constraint failed on the fields: (id)` 로
 * CI 에서만 터진다(실제로 이 PR 에서 한 번 났다). 리터럴 id 를 단언에 쓰는 곳은 없으니
 * 새 테스트는 id 를 넘기지 않는 쪽이 기본이다.
 */
async function createSchedule(overrides: {
  id?: string;
  capacity?: number | null;
  rsvpDeadlineAt?: Date | null;
  state?: 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
} = {}) {
  return prisma.v1TeamSchedule.create({
    data: {
      id: overrides.id ?? randomUUID(),
      teamId: ids.team,
      title: 'Task 12 attendance fixture',
      type: 'TRAINING',
      startAt: new Date('2026-09-10T10:00:00.000Z'),
      endAt: new Date('2026-09-10T12:00:00.000Z'),
      timezone: 'Asia/Seoul',
      capacity: overrides.capacity ?? null,
      rsvpDeadlineAt: overrides.rsvpDeadlineAt ?? null,
      state: overrides.state ?? 'SCHEDULED',
    },
  });
}

describe('Task 12 attendance lane — ScheduleAttendanceService', () => {
  let service: ScheduleAttendanceService;
  let moduleRef: TestingModule | undefined;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required for Task 12 attendance lane integration verification');
    }
    await prisma.$connect();
    await prisma.v1User.createMany({
      data: [ids.owner, ids.userA, ids.userB, ids.userC, ids.nonMember].map((id) => ({
        id,
        email: `${id}@example.test`,
        phone: `010${id.slice(-8)}`,
        accountStatus: 'active',
        onboardingStatus: 'completed',
      })),
    });
    const sport = await prisma.v1Sport.upsert({
      where: { code: 'task12-attendance-football' },
      update: {},
      create: { id: ids.sport, code: 'task12-attendance-football', name: 'Task 12 Attendance Football' },
      select: { id: true },
    });
    await prisma.v1Region.create({
      data: { id: ids.region, code: 'TASK12_ATTENDANCE_REGION', name: 'Task 12 Attendance Region', level: 2 },
    });
    await prisma.v1Team.create({
      data: {
        id: ids.team,
        ownerUserId: ids.owner,
        sportId: sport.id,
        regionId: ids.region,
        name: 'Task 12 Attendance Team',
      },
    });
    await prisma.v1TeamMembership.createMany({
      data: [
        { teamId: ids.team, userId: ids.owner, role: 'owner', status: 'active' },
        { teamId: ids.team, userId: ids.userA, role: 'member', status: 'active' },
        { teamId: ids.team, userId: ids.userB, role: 'member', status: 'active' },
        { teamId: ids.team, userId: ids.userC, role: 'member', status: 'active' },
      ],
    });

    moduleRef = await Test.createTestingModule({
      providers: [ScheduleAttendanceService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(ScheduleAttendanceService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await prisma.$disconnect();
  });

  it('rejects RSVP after the deadline has passed and creates no row', async () => {
    const schedule = await createSchedule({
      id: '6c000000-0000-4000-8000-000000000100',
      rsvpDeadlineAt: new Date(Date.now() - 60_000),
    });
    const error = await captureFailure(() =>
      service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'deadline-key'),
    );
    expectHttpCode(error, 409, 'RSVP_DEADLINE_PASSED');
    expect(await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id } })).toBe(0);
  });

  it('rejects attendance changes on a non-SCHEDULED schedule', async () => {
    const schedule = await createSchedule({
      id: '6c000000-0000-4000-8000-000000000101',
      state: 'CANCELLED',
    });
    const error = await captureFailure(() =>
      service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'terminal-key'),
    );
    expectHttpCode(error, 409, 'SCHEDULE_NOT_ACTIVE');
  });

  it('rejects a non-member and creates no row', async () => {
    const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000102' });
    const error = await captureFailure(() =>
      service.setMyAttendance(authUser(ids.nonMember), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'nonmember-key'),
    );
    expectHttpCode(error, 403, 'PERMISSION_DENIED');
    expect(await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id } })).toBe(0);
  });

  // 대리 출석 응답 — 리그 대진은 운영자가 일방 배정하는 의무 경기라, 선수 한 명이 앱을
  // 안 열면 팀장이 라인업을 못 짠다(team-match-lineup.service.ts 의 출석 게이트).
  // 사용자 확정: 게이트는 유지하되 팀장이 대신 표시할 수 있게 한다. 정원 규칙은 동일.
  it('팀장은 팀원의 참석을 대신 표시할 수 있고, 출석 행은 그 팀원 것으로 생긴다', async () => {
    const schedule = await createSchedule();

    const result = await service.setAttendanceOnBehalf(
      authUser(ids.owner),
      ids.userA,
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'proxy-owner-key',
    );

    expect(result.status).toBe('GOING');
    // 행위자(팀장)가 아니라 **대상자**의 행이어야 한다 — 둘을 섞으면 팀장이 자기
    // 참석을 눌러버린 것이 된다.
    const rows = await prisma.v1ScheduleAttendance.findMany({ where: { scheduleId: schedule.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(ids.userA);
  });

  it('일반 팀원은 남의 참석을 대신 표시할 수 없고 행도 생기지 않는다', async () => {
    const schedule = await createSchedule();

    const error = await captureFailure(() =>
      service.setAttendanceOnBehalf(
        authUser(ids.userB),
        ids.userA,
        ids.team,
        schedule.id,
        { status: 'GOING', expectedVersion: 0 },
        'proxy-member-key',
      ),
    );

    expectHttpCode(error, 403, 'PERMISSION_DENIED');
    expect(await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id } })).toBe(0);
  });

  it('대리 응답도 정원이 차면 본인 응답과 똑같이 대기자가 된다', async () => {
    // 사용자 확정: 팀장에게 정원을 넘길 권한을 주지 않는다 — 먼저 응답해 대기자가 된
    // 사람과의 형평성이 깨지기 때문이다.
    const schedule = await createSchedule({ capacity: 1 });
    await service.setMyAttendance(
      authUser(ids.userB),
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'proxy-cap-first',
    );

    const proxied = await service.setAttendanceOnBehalf(
      authUser(ids.owner),
      ids.userA,
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'proxy-cap-second',
    );

    expect(proxied.status).toBe('WAITLISTED');
  });

  it('이미 답한 팀원의 의사는 팀장이 대리로 덮어쓸 수 없다', async () => {
    // 화면은 미응답 줄에만 버튼을 내지만, 화면만으로 지키면 반쪽이다 -- 출석은 라인업
    // 자격을 결정하므로(라인업 저장의 출석 게이트) 서버가 직접 막아야 한다. 특히 첫
    // 응답의 version 은 0 이라, expectedVersion=0 으로 부르면 그대로 통과했었다.
    const schedule = await createSchedule();
    await service.setMyAttendance(
      authUser(ids.userA),
      ids.team,
      schedule.id,
      { status: 'NOT_GOING', expectedVersion: 0 },
      'answered-self-key',
    );

    const error = await captureFailure(() =>
      service.setAttendanceOnBehalf(
        authUser(ids.owner),
        ids.userA,
        ids.team,
        schedule.id,
        { status: 'GOING', expectedVersion: 0 },
        'proxy-overwrite-key',
      ),
    );

    expectHttpCode(error, 409, 'PROXY_ATTENDANCE_ALREADY_ANSWERED');
    const row = await prisma.v1ScheduleAttendance.findUniqueOrThrow({
      where: { scheduleId_userId: { scheduleId: schedule.id, userId: ids.userA } },
    });
    expect(row.status).toBe('NOT_GOING');
  });

  it('팀장이 대신 정한 응답은 불참으로도, 미응답으로도 다시 바꿀 수 있다', async () => {
    const schedule = await createSchedule();
    const proxy = (status: 'GOING' | 'NOT_GOING' | 'NO_RESPONSE', expectedVersion: number) =>
      service.setAttendanceOnBehalf(authUser(ids.owner), ids.userA, ids.team, schedule.id, { status, expectedVersion }, randomUUID());

    expect(await proxy('GOING', 0)).toMatchObject({ status: 'GOING', version: 0 });
    expect(await proxy('NOT_GOING', 0)).toMatchObject({ status: 'NOT_GOING', version: 1 });
    const row = await prisma.v1ScheduleAttendance.findUniqueOrThrow({
      where: { scheduleId_userId: { scheduleId: schedule.id, userId: ids.userA } },
    });
    expect(row.source).toBe('MANAGER');

    expect(await proxy('NO_RESPONSE', 1)).toMatchObject({ status: 'NO_RESPONSE', version: 0, counts: { going: 0, notGoing: 0 } });
    expect(await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id } })).toBe(0);
  });

  it('대신 정해 둔 응답을 본인이 다시 답하면 그때부터 팀장은 못 바꾼다', async () => {
    const schedule = await createSchedule();
    await service.setAttendanceOnBehalf(authUser(ids.owner), ids.userA, ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, randomUUID());
    await service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'NOT_GOING', expectedVersion: 0 }, randomUUID());

    const error = await captureFailure(() =>
      service.setAttendanceOnBehalf(authUser(ids.owner), ids.userA, ids.team, schedule.id, { status: 'NO_RESPONSE', expectedVersion: 1 }, randomUUID()),
    );
    expectHttpCode(error, 409, 'PROXY_ATTENDANCE_ALREADY_ANSWERED');
  });

  it('대신 참석을 미응답으로 되돌리면 대기 1번이 그 자리에 올라간다', async () => {
    const schedule = await createSchedule({ capacity: 1 });
    await service.setAttendanceOnBehalf(authUser(ids.owner), ids.userA, ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, randomUUID());
    await service.setMyAttendance(authUser(ids.userB), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, randomUUID());
    await service.setAttendanceOnBehalf(authUser(ids.owner), ids.userA, ids.team, schedule.id, { status: 'NO_RESPONSE', expectedVersion: 0 }, randomUUID());

    const rows = await prisma.v1ScheduleAttendance.findMany({ where: { scheduleId: schedule.id } });
    expect(rows).toEqual([expect.objectContaining({ userId: ids.userB, status: 'GOING', waitlistPosition: null })]);
  });

  it('팀장·매니저도 자기 참석을 미응답으로 되돌릴 수는 없다', async () => {
    const schedule = await createSchedule();
    const error = await captureFailure(() =>
      service.setAttendanceOnBehalf(authUser(ids.owner), ids.owner, ids.team, schedule.id, { status: 'NO_RESPONSE', expectedVersion: 0 }, randomUUID()),
    );
    expectHttpCode(error, 409, 'ATTENDANCE_STATUS_NOT_ALLOWED');
  });

  it('예전 「미정」 행은 미응답이다 — 버전 0 으로 본인도 팀장도 답할 수 있다', async () => {
    const schedule = await createSchedule();
    await prisma.v1ScheduleAttendance.createMany({
      data: [ids.userA, ids.userB].map((userId) => ({ scheduleId: schedule.id, userId, status: 'MAYBE' as const, version: 3 })),
    });
    const own = await service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, randomUUID());
    const proxied = await service.setAttendanceOnBehalf(authUser(ids.owner), ids.userB, ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, randomUUID());
    expect([own, proxied]).toEqual([expect.objectContaining({ status: 'GOING', version: 4 }), expect.objectContaining({ status: 'GOING', version: 4 })]);
  });

  it('같은 키를 다른 대상자에게 재사용하면 조용히 replay 되지 않고 충돌로 드러난다', async () => {
    // idempotency identity 는 (actor, action, schedule, key) 라 대상자를 구분하지 않는다.
    // 대상자를 payloadHash 에 넣지 않으면 두 번째 대상자의 출석이 기록되지 않은 채
    // 첫 번째 응답이 그대로 돌아와, 호출부는 성공으로 읽는다 -- 팀장이 B 를 참석으로
    // 표시했다고 믿는데 실제로는 A 만 표시된 상태가 된다.
    const schedule = await createSchedule();

    await service.setAttendanceOnBehalf(
      authUser(ids.owner),
      ids.userA,
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'proxy-reused-key',
    );

    const error = await captureFailure(() =>
      service.setAttendanceOnBehalf(
        authUser(ids.owner),
        ids.userB,
        ids.team,
        schedule.id,
        { status: 'GOING', expectedVersion: 0 },
        'proxy-reused-key',
      ),
    );

    expectHttpCode(error, 409, 'IDEMPOTENCY_PAYLOAD_CONFLICT');
    // 조용한 replay 였다면 userB 행이 없는 채로 성공했을 것이다.
    const rows = await prisma.v1ScheduleAttendance.findMany({ where: { scheduleId: schedule.id } });
    expect(rows.map((row) => row.userId)).toEqual([ids.userA]);
  });

  it('같은 키로 같은 대상자를 다시 부르면 그대로 replay 된다', async () => {
    // 위 분기가 대상자별로 해시를 갈랐다고 해서 원래의 재시도 흡수까지 깨지면 안 된다.
    const schedule = await createSchedule();

    const first = await service.setAttendanceOnBehalf(
      authUser(ids.owner),
      ids.userA,
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'proxy-retry-key',
    );
    const second = await service.setAttendanceOnBehalf(
      authUser(ids.owner),
      ids.userA,
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'proxy-retry-key',
    );

    // 재시도 흡수는 "같은 결과를 돌려주되 재생임을 밝힌다" 가 계약이다 -- 첫 응답은
    // replayed: false, 재시도는 그 응답 그대로에 replayed: true 만 얹혀 돌아온다.
    expect(second).toEqual({ ...first, replayed: true });
    expect(first.replayed).toBe(false);
    expect(await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id } })).toBe(1);
  });

  it('팀 소속이 아닌 사람을 대상으로는 대리 표시할 수 없다', async () => {
    const schedule = await createSchedule();

    const error = await captureFailure(() =>
      service.setAttendanceOnBehalf(
        authUser(ids.owner),
        ids.nonMember,
        ids.team,
        schedule.id,
        { status: 'GOING', expectedVersion: 0 },
        'proxy-nonmember-key',
      ),
    );

    expectHttpCode(error, 403, 'PERMISSION_DENIED');
    expect(await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id } })).toBe(0);
  });

  it('waitlists a GOING request once capacity is full, and duplicate Idempotency-Key replays the same result', async () => {
    const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000103', capacity: 1 });
    const first = await service.setMyAttendance(
      authUser(ids.userA),
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'cap-a-key',
    );
    expect(first).toMatchObject({ status: 'GOING', waitlistPosition: null, replayed: false });

    const second = await service.setMyAttendance(
      authUser(ids.userB),
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'cap-b-key',
    );
    expect(second).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1, replayed: false });
    expect(second.counts).toEqual({ going: 1, notGoing: 0, waitlisted: 1 });

    const replay = await service.setMyAttendance(
      authUser(ids.userB),
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'cap-b-key',
    );
    expect(replay).toEqual({ ...second, replayed: true });
    expect(await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id, userId: ids.userB } })).toBe(1);
  });

  it('never lets two concurrent GOING writers both take the last slot', async () => {
    const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000104', capacity: 1 });
    const [resultA, resultB] = await Promise.all([
      service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'race-a-key'),
      service.setMyAttendance(authUser(ids.userB), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'race-b-key'),
    ]);
    const statuses = [resultA.status, resultB.status].sort();
    expect(statuses).toEqual(['GOING', 'WAITLISTED']);
    const goingCount = await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id, status: 'GOING' } });
    expect(goingCount).toBe(1);
    const waitlisted = [resultA, resultB].find((r) => r.status === 'WAITLISTED');
    expect(waitlisted?.waitlistPosition).toBe(1);
  });

  it(
    'T3 regression: the schedule row lock genuinely serializes two concurrent last-slot GOING ' +
      'writers — proven with a deterministic barrier, not a lucky Promise.all() overlap',
    async () => {
      const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000108', capacity: 1 });

      // Hold a lock on the exact same schedule row setMyAttendance() itself locks. Any concurrent
      // setMyAttendance() call for this schedule cannot even reach its capacity COUNT() until
      // this external holder releases.
      //
      // FG-5 fix: this previously took `FOR UPDATE`, the same lock mode an attendance INSERT's
      // own FK-implied reference to the parent schedule row takes automatically (Postgres takes a
      // `FOR KEY SHARE`-equivalent lock on a referenced row for any INSERT into a table with an FK
      // to it) — so even with production's explicit `SELECT ... FOR UPDATE` schedule lock deleted
      // entirely, the attendance row INSERT's own FK check would still contend with a `FOR UPDATE`
      // holder, and this test would keep "passing" for the wrong reason. `FOR KEY SHARE` is the
      // weakest mode that still conflicts with an explicit `FOR UPDATE` (what the production lock
      // takes) while NOT conflicting with another `FOR KEY SHARE` (what the FK-implied lock takes)
      // — so if the production lock is ever removed, this holder no longer blocks the INSERT and
      // the "still pending" assertions below correctly flip to false.
      const holder = await holdRowLock(
        prisma,
        (tx) => tx.$queryRaw`SELECT id FROM v1_team_schedules WHERE id = ${schedule.id} FOR KEY SHARE`,
      );

      const callA = service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'barrier-a-key');
      const callB = service.setMyAttendance(authUser(ids.userB), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'barrier-b-key');

      // The actual proof of contention: with the lock genuinely held, BOTH calls must still be
      // pending. If the production code ever drops its explicit schedule lock, these calls would
      // race past the (now-unlocked) holder's transaction immediately and this assertion would
      // flip to false, catching the regression directly instead of relying on lucky scheduling.
      const [aPending, bPending] = await Promise.all([isStillPending(callA, 250), isStillPending(callB, 250)]);
      expect(aPending).toBe(true);
      expect(bPending).toBe(true);

      await holder.release();

      const [resultA, resultB] = await Promise.all([callA, callB]);
      const statuses = [resultA.status, resultB.status].sort();
      expect(statuses).toEqual(['GOING', 'WAITLISTED']);
      const goingCount = await prisma.v1ScheduleAttendance.count({ where: { scheduleId: schedule.id, status: 'GOING' } });
      expect(goingCount).toBe(1);
    },
  );

  // L1 fix: the ORIGINAL version of this test asserted that a SECOND expectedVersion:0 call
  // (fresh idempotency key) after a row-creating first call must be a STALE version and reject
  // with 409. That is logically incompatible with the implementation: a freshly-created row's
  // persisted `version` really is 0 (see attendance.service.ts's create branch — `newVersion = 0`,
  // never incremented on creation), and the pre-existing, still-passing "promotes the lowest-
  // position WAITLISTED user..." test below relies on that exact same pattern (create at v0, then
  // a second write also at expectedVersion:0) SUCCEEDING. Two tests in the same suite cannot both
  // be correct against one deterministic implementation if they assert opposite outcomes for the
  // identical input shape — the still-passing promotion test proves version:0 after creation is
  // genuinely current, not stale, so the ORIGINAL "stale version" test was asserting the wrong
  // thing about a correct implementation (a CI-red-for-the-wrong-reason bug, not a production
  // defect). Rewritten below to construct genuine staleness: create (v0) -> a real successful
  // update (v0 -> v1) -> THEN reuse the now-stale v0 token and expect the conflict.
  it('rejects a genuinely stale expectedVersion with VERSION_CONFLICT once the row has actually advanced past it', async () => {
    const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000109' });

    // First call creates the row. Per the implementation, a freshly-created row's persisted
    // version is 0 — it has not yet been mutated, so 0 is not yet stale.
    const created = await service.setMyAttendance(
      authUser(ids.userA),
      ids.team,
      schedule.id,
      { status: 'NOT_GOING', expectedVersion: 0 },
      'genuine-stale-key-1',
    );
    expect(created).toMatchObject({ status: 'NOT_GOING', version: 0 });

    // Second call legitimately succeeds: expectedVersion:0 still matches the row's real, current
    // version. This is the write the ORIGINAL (buggy) test wrongly expected to fail with 409.
    const updated = await service.setMyAttendance(
      authUser(ids.userA),
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'genuine-stale-key-2',
    );
    expect(updated).toMatchObject({ status: 'GOING', version: 1 });

    // Third call reuses expectedVersion:0 again (fresh idempotency key) — NOW it is genuinely
    // stale, since the persisted version has moved to 1. This is the real regression guard: a
    // change that stops advancing the version on a real update (or that lets a truly-stale caller
    // through) fails here.
    const error = await captureFailure(() =>
      service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'NOT_GOING', expectedVersion: 0 }, 'genuine-stale-key-3'),
    );
    expectHttpCode(error, 409, 'VERSION_CONFLICT');

    const row = await prisma.v1ScheduleAttendance.findUniqueOrThrow({
      where: { scheduleId_userId: { scheduleId: schedule.id, userId: ids.userA } },
    });
    expect(row.status).toBe('GOING');
    expect(row.version).toBe(1);
  });

  it('promotes the lowest-position WAITLISTED user to GOING when a GOING slot frees up, and compacts the remaining waitlist with a version bump', async () => {
    const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000106', capacity: 1 });
    await service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'promo-a-key');
    const waitlistedB = await service.setMyAttendance(
      authUser(ids.userB),
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'promo-b-key',
    );
    expect(waitlistedB).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1 });
    // A second waitlister behind B — this row is the one the promotion-path compaction below must
    // shift down, and whose version must bump as part of that shift (P1-1).
    const waitlistedC = await service.setMyAttendance(
      authUser(ids.userC),
      ids.team,
      schedule.id,
      { status: 'GOING', expectedVersion: 0 },
      'promo-c-key',
    );
    expect(waitlistedC).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 2 });

    await service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'NOT_GOING', expectedVersion: 0 }, 'promo-a-vacate-key');

    const promoted = await prisma.v1ScheduleAttendance.findUniqueOrThrow({
      where: { scheduleId_userId: { scheduleId: schedule.id, userId: ids.userB } },
    });
    expect(promoted.status).toBe('GOING');
    expect(promoted.waitlistPosition).toBeNull();

    // P1-1 regression: C never made a request of its own here — its row is only ever touched by
    // the promotion-path compaction UPDATE (attendance.service.ts, second waitlist-compaction
    // block). Before the fix, that UPDATE rewrote waitlist_position without touching version/
    // updated_at, so C's version stayed 0 even though its persisted state genuinely changed
    // (position 2 -> 1). If that fix is reverted, this assertion fails back to version: 0.
    const compacted = await prisma.v1ScheduleAttendance.findUniqueOrThrow({
      where: { scheduleId_userId: { scheduleId: schedule.id, userId: ids.userC } },
    });
    expect(compacted).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1, version: 1 });

    // A stale client holding C's pre-compaction snapshot (version 0, position 2) must now
    // genuinely 409 — its expectedVersion no longer matches the row's real, bumped version. Before
    // the fix this would have succeeded, since compaction never advanced the version.
    const staleError = await captureFailure(() =>
      service.setMyAttendance(authUser(ids.userC), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'promo-c-stale-key'),
    );
    expectHttpCode(staleError, 409, 'VERSION_CONFLICT');
  });

  // W6 regression: drives the reviewer's exact deterministic corruption scenario (A going, B
  // waitlisted 1, C waitlisted 2, B withdraws, D joins) and asserts the previously-possible
  // collision (C and D both landing on position 2) can no longer happen, plus that a repeat
  // GOING request from an already-waitlisted user never recomputes/moves their position. If the
  // fix is reverted to the old COUNT()-based tail assignment with no departure compaction, this
  // test fails on the "C === 1, D === 2" assertion (both would instead be 2).
  it(
    'W6 regression: compacts waitlist positions when a WAITLISTED user withdraws, keeps positions ' +
      'unique and contiguous for new joiners, and preserves position on a repeat GOING request',
    async () => {
      const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000107', capacity: 1 });

      await service.setMyAttendance(authUser(ids.owner), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'w6-a-going');
      const bJoin = await service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'w6-b-wait');
      expect(bJoin).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1 });
      const cJoin = await service.setMyAttendance(authUser(ids.userB), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'w6-c-wait');
      expect(cJoin).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 2 });

      // B withdraws from the waitlist entirely (not a GOING-vacancy promotion path — B was never
      // GOING). C must compact down to position 1.
      await service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'NOT_GOING', expectedVersion: 0 }, 'w6-b-withdraw');
      const cAfterWithdrawal = await prisma.v1ScheduleAttendance.findUniqueOrThrow({
        where: { scheduleId_userId: { scheduleId: schedule.id, userId: ids.userB } },
      });
      expect(cAfterWithdrawal).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1 });

      // D joins next — the new tail must be 2 (immediately after C's compacted position), never
      // colliding with C's position via a stale COUNT()-based computation.
      const dJoin = await service.setMyAttendance(authUser(ids.userC), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'w6-d-wait');
      expect(dJoin).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 2 });

      const waitlistRows = await prisma.v1ScheduleAttendance.findMany({
        where: { scheduleId: schedule.id, status: 'WAITLISTED' },
        orderBy: { waitlistPosition: 'asc' },
        select: { userId: true, waitlistPosition: true },
      });
      expect(waitlistRows.map((r) => r.waitlistPosition)).toEqual([1, 2]);
      expect(new Set(waitlistRows.map((r) => r.waitlistPosition)).size).toBe(waitlistRows.length);
      expect(waitlistRows.map((r) => r.userId)).toEqual([ids.userB, ids.userC]);

      // P1-1 regression: before the fix, the departure-compaction UPDATE above (which shifted C's
      // row from position 2 down to 1) rewrote waitlist_position WITHOUT touching C's own
      // `version` column — C's row stayed at whatever its single prior write (w6-c-wait) had left
      // it at (0), even though its persisted state genuinely changed. C's row was never mutated by
      // C's own request here; this version bump is entirely a side effect of B's withdrawal, which
      // is exactly the P1-1 defect (another user's write silently changing this row's state without
      // advancing its optimistic-concurrency token).
      const cRow = await prisma.v1ScheduleAttendance.findUniqueOrThrow({
        where: { scheduleId_userId: { scheduleId: schedule.id, userId: ids.userB } },
      });
      expect(cRow).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1, version: 1 });

      // A repeat GOING request from C reusing its PRE-compaction version (0, a fresh idempotency
      // key so this is not a replay) must now genuinely 409 — that version token no longer matches
      // the row's real, compacted state. Before the fix this would have wrongly succeeded, since
      // compaction never advanced the version and 0 was still "current".
      const staleRepeatError = await captureFailure(() =>
        service.setMyAttendance(authUser(ids.userB), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'w6-c-repeat-stale'),
      );
      expectHttpCode(staleRepeatError, 409, 'VERSION_CONFLICT');

      // Retrying with C's actual current version (1, still WAITLISTED, schedule still full) must
      // preserve C's existing position (1), never recompute/move it.
      const cRepeat = await service.setMyAttendance(authUser(ids.userB), ids.team, schedule.id, { status: 'GOING', expectedVersion: 1 }, 'w6-c-repeat');
      expect(cRepeat).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1, version: 2 });
    },
  );

  // M-F-team-schedule-attendance-orphan-cleanup regression: V1ScheduleAttendance has no FK to
  // V1TeamMembership, so a member's GOING row survives every departure path (leaveTeam,
  // removeMembership, self-withdrawal, admin deactivation — all of which only flip the
  // membership row's status). Before this fix, setMyAttendance's capacity check counted that
  // orphaned GOING row forever, permanently stranding one real slot behind a person who is no
  // longer on the team. This test flips a membership to 'left' directly (the common effect of
  // all four departure paths) rather than depending on teams.service.ts's specific transaction
  // shape, so it proves the read-side (attendance.service.ts) fix independent of which departure
  // path produced the orphan.
  it(
    'excludes a departed member\'s GOING row from both the capacity check and the returned ' +
      'counts, so a real member is never waitlisted behind a vacated slot',
    async () => {
      const schedule = await createSchedule({ id: '6c000000-0000-4000-8000-000000000110', capacity: 2 });

      await service.setMyAttendance(authUser(ids.userA), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'orphan-a-key');
      await service.setMyAttendance(authUser(ids.userB), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, 'orphan-b-key');

      // userB's membership flips without releasing the attendance row (started schedules, and rows
      // left from before releaseDepartedAttendance, stay like this), so the read side must ignore it.
      await prisma.v1TeamMembership.updateMany({
        where: { teamId: ids.team, userId: ids.userB },
        data: { status: 'left', leftAt: new Date() },
      });

      try {
        // Raw table state: 2 GOING rows (userA, ghost userB) against capacity 2 — a definition
        // that ignores membership would waitlist userC here. The fix must not.
        const rawGoingCount = await prisma.v1ScheduleAttendance.count({
          where: { scheduleId: schedule.id, status: 'GOING' },
        });
        expect(rawGoingCount).toBe(2);

        const userC = await service.setMyAttendance(
          authUser(ids.userC),
          ids.team,
          schedule.id,
          { status: 'GOING', expectedVersion: 0 },
          'orphan-c-key',
        );
        expect(userC).toMatchObject({ status: 'GOING', waitlistPosition: null });
        // The response's own counts must also exclude the ghost row, matching the definition
        // capacity uses — a caller reading `counts.going` must never see a number the capacity
        // check itself disagrees with.
        expect(userC.counts).toEqual({ going: 2, notGoing: 0, waitlisted: 0 });
      } finally {
        // Restore fixture state for any later test relying on userB's membership.
        await prisma.v1TeamMembership.updateMany({
          where: { teamId: ids.team, userId: ids.userB },
          data: { status: 'active', leftAt: null },
        });
      }
    },
  );

  it('팀을 떠난 사람의 앞으로의 참석은 지워지고 대기 1번이 올라간다. 지난 일정은 그대로다', async () => {
    const schedule = await createSchedule({ capacity: 2 });
    for (const userId of [ids.userA, ids.userB, ids.userC]) {
      await service.setMyAttendance(authUser(userId), ids.team, schedule.id, { status: 'GOING', expectedVersion: 0 }, randomUUID());
    }
    // 정원 없는 일정의 응답도 지운다 — 나중에 정원을 정하면 되살아나기 때문이다.
    const uncapped = await createSchedule();
    await service.setMyAttendance(authUser(ids.userB), ids.team, uncapped.id, { status: 'GOING', expectedVersion: 0 }, randomUUID());
    const uncappedCount = () => prisma.v1ScheduleAttendance.count({ where: { scheduleId: uncapped.id } });
    const rows = () =>
      prisma.v1ScheduleAttendance.findMany({
        where: { scheduleId: schedule.id },
        orderBy: { userId: 'asc' },
        select: { userId: true, status: true, waitlistPosition: true },
      });
    await prisma.v1TeamMembership.updateMany({
      where: { teamId: ids.team, userId: ids.userB },
      data: { status: 'left', leftAt: new Date() },
    });

    try {
      const release = (at: string) =>
        prisma.$transaction((tx) => releaseDepartedAttendance(tx, ids.userB, { teamIds: [ids.team], at: new Date(at) }));

      // 일정(2026-09-10)이 이미 지난 시점이면 기록이라 건드리지 않는다.
      await release('2026-09-11T00:00:00.000Z');
      expect(await rows()).toHaveLength(3);
      expect(await uncappedCount()).toBe(1);

      await release('2026-09-01T00:00:00.000Z');
      expect(await rows()).toEqual([
        { userId: ids.userA, status: 'GOING', waitlistPosition: null },
        { userId: ids.userC, status: 'GOING', waitlistPosition: null },
      ]);
      expect(await uncappedCount()).toBe(0);
    } finally {
      await prisma.v1TeamMembership.updateMany({
        where: { teamId: ids.team, userId: ids.userB },
        data: { status: 'active', leftAt: null },
      });
    }
  });
});
