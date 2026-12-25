import { AbsenceAttendanceScanService } from '../../src/jobs/absence-attendance/absence-attendance-scan.service';
import { MemberUnavailabilityService } from '../../src/games/roster/member-unavailability.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { syncAbsenceAttendance } from '../../src/team-schedules/absence-attendance';
import { ABSENCE_REGISTERED_NOTIFICATION_TYPE } from '../../src/team-schedules/absence-notice';
import { ScheduleAttendanceService } from '../../src/team-schedules/attendance.service';

/** 결장 기간 자동 불참(2026-12-24): 등록·취소·나중에 생긴 일정·본인 재응답·정원. */
const ids = {
  team: '6f000000-0000-4000-8000-000000000020',
  sport: '6f000000-0000-4000-8000-000000000010',
  region: '6f000000-0000-4000-8000-000000000011',
  owner: '6f000000-0000-4000-8000-000000000001',
  player: '6f000000-0000-4000-8000-000000000002',
  other: '6f000000-0000-4000-8000-000000000003',
} as const;
const users = [ids.owner, ids.player, ids.other];
const DAY = 24 * 60 * 60 * 1_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
const prisma = new PrismaService();
const authUser = (id: string) => ({ id, email: `${id}@example.test`, accountStatus: 'active' as const, onboardingStatus: 'completed' as const });

describe('결장 기간 자동 불참', () => {
  const absences = new MemberUnavailabilityService(prisma);
  const attendance = new ScheduleAttendanceService(prisma);
  let keySeq = 0;

  const schedule = (over: Record<string, unknown> = {}) =>
    prisma.v1TeamSchedule.create({
      data: { teamId: ids.team, title: '결장 시험', type: 'TRAINING', startAt: inDays(2), endAt: inDays(2.1), timezone: 'Asia/Seoul', ...over },
    });
  const answer = (userId: string, scheduleId: string, status: 'GOING' | 'NOT_GOING', expectedVersion = 0) =>
    attendance.setMyAttendance(authUser(userId), ids.team, scheduleId, { status, expectedVersion }, `absence-${(keySeq += 1)}-${Date.now()}`);
  const row = (scheduleId: string, userId: string = ids.player) =>
    prisma.v1ScheduleAttendance.findUnique({ where: { scheduleId_userId: { scheduleId, userId } } });
  const register = async (from = 0, to = 5) =>
    (await absences.create(authUser(ids.owner), ids.team, ids.player, { startsAt: inDays(from).toISOString(), endsAt: inDays(to).toISOString() })).unavailability.id;
  const revoke = (id: string) => absences.revoke(authUser(ids.owner), ids.team, ids.player, id);
  const codeOf = async (run: Promise<unknown>) => run.then(() => null, (error) => error.getResponse().code as string);

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.v1User.createMany({
      data: users.map((id) => ({ id, email: `${id}@example.test`, phone: `011${id.slice(-8)}`, accountStatus: 'active', onboardingStatus: 'completed' })),
    });
    const sport = await prisma.v1Sport.upsert({ where: { code: 'football' }, update: {}, create: { id: ids.sport, code: 'football', name: '결장 풋볼' }, select: { id: true } });
    await prisma.v1Region.create({ data: { id: ids.region, code: 'ABSENCE_REGION', name: '결장 지역', level: 2 } });
    await prisma.v1Team.create({ data: { id: ids.team, ownerUserId: ids.owner, sportId: sport.id, regionId: ids.region, name: '결장 시험팀' } });
    await prisma.v1TeamMembership.createMany({
      data: users.map((userId) => ({ teamId: ids.team, userId, role: userId === ids.owner ? ('owner' as const) : ('member' as const), status: 'active' as const })),
    });
  });
  afterEach(async () => {
    await prisma.v1TeamSchedule.deleteMany({ where: { teamId: ids.team } });
    await prisma.v1TeamMemberUnavailability.deleteMany({ where: { teamId: ids.team } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('등록하면 기간 안 일정만 불참이 되고, 취소하면 원래 응답으로 돌아간다', async () => {
    const going = await schedule();
    const silent = await schedule();
    const outside = await schedule({ startAt: inDays(9), endAt: inDays(9.1) });
    await answer(ids.player, going.id, 'GOING');
    await answer(ids.player, outside.id, 'GOING');

    const id = await register();
    expect(await row(going.id)).toMatchObject({ status: 'NOT_GOING', source: 'ABSENCE', absenceId: id, beforeAbsenceStatus: 'GOING' });
    expect(await row(silent.id)).toMatchObject({ status: 'NOT_GOING', source: 'ABSENCE', beforeAbsenceStatus: null });
    expect(await row(outside.id)).toMatchObject({ status: 'GOING', absenceId: null });
    expect(await prisma.v1OutboxEvent.findUnique({ where: { businessKey: `team-absence:${id}:registered-notification` } })).toMatchObject({
      payload: { unavailabilityId: id, goingChanged: 1 },
    });

    await revoke(id);
    expect(await row(going.id)).toMatchObject({ status: 'GOING', source: 'SELF', absenceId: null, beforeAbsenceStatus: null });
    expect(await row(silent.id)).toBeNull();
  });

  it('본인이 참석으로 바꾼 일정은 다시 맞춰도, 결장을 취소해도 그대로 참석이다', async () => {
    const training = await schedule();
    const id = await register();
    const auto = await row(training.id);
    await answer(ids.player, training.id, 'GOING', auto!.version);

    await prisma.$transaction((tx) => syncAbsenceAttendance(tx, { teamId: ids.team }));
    expect(await row(training.id)).toMatchObject({ status: 'GOING', source: 'SELF', absenceId: id });
    await revoke(id);
    expect(await row(training.id)).toMatchObject({ status: 'GOING', source: 'SELF', absenceId: null });
  });

  it('경기 일정은 본인도 참석으로 못 바꾸고, 대신 바꾸는 것도 막는다', async () => {
    const match = await schedule({ type: 'MATCH' });
    const training = await schedule();
    await register();
    expect(await codeOf(answer(ids.player, match.id, 'GOING', (await row(match.id))!.version))).toBe('ATTENDANCE_ABSENT_MATCH');
    expect(
      await codeOf(
        attendance.setAttendanceOnBehalf(authUser(ids.owner), ids.player, ids.team, training.id, { status: 'GOING', expectedVersion: 0 }, `absence-proxy-${Date.now()}`),
      ),
    ).toBe('PROXY_ATTENDANCE_ABSENT');
  });

  it('등록한 뒤에 생기거나 기간 밖으로 옮긴 일정은 스캔이 맞춘다', async () => {
    const id = await register();
    const later = await schedule();
    const scan = new AbsenceAttendanceScanService(prisma);
    const run = () => prisma.$transaction((tx) => scan.scanHandler({} as never, tx));

    await run();
    expect(await row(later.id)).toMatchObject({ status: 'NOT_GOING', source: 'ABSENCE', absenceId: id });
    await prisma.v1TeamSchedule.update({ where: { id: later.id }, data: { startAt: inDays(8), endAt: inDays(8.1) } });
    await run();
    expect(await row(later.id)).toBeNull();
  });

  it('예전에 등록된 결장이 참석을 불참으로 바꾸면 스캔이 한 번만 알린다', async () => {
    const training = await schedule();
    await answer(ids.player, training.id, 'GOING');
    // 등록 API 를 거치지 않아 알림도 응답 반영도 없던 결장.
    const { id } = await prisma.v1TeamMemberUnavailability.create({
      data: { teamId: ids.team, userId: ids.player, startsAt: inDays(0), endsAt: inDays(5), actorUserId: ids.owner, actorRole: 'TEAM_MANAGER' },
    });
    const scan = new AbsenceAttendanceScanService(prisma);
    const run = () => prisma.$transaction((tx) => scan.scanHandler({} as never, tx));
    const notices = () => prisma.v1OutboxEvent.findMany({ where: { aggregateId: id, type: ABSENCE_REGISTERED_NOTIFICATION_TYPE } });

    await run();
    expect(await row(training.id)).toMatchObject({ status: 'NOT_GOING', source: 'ABSENCE', absenceId: id });
    expect((await notices()).map((notice) => notice.payload)).toEqual([{ unavailabilityId: id, goingChanged: 1 }]);

    const moved = await schedule({ startAt: inDays(8), endAt: inDays(8.1) });
    await answer(ids.player, moved.id, 'GOING');
    await prisma.v1TeamSchedule.update({ where: { id: moved.id }, data: { startAt: inDays(3), endAt: inDays(3.1) } });
    await run();
    expect(await row(moved.id)).toMatchObject({ status: 'NOT_GOING', absenceId: id });
    expect(await notices()).toHaveLength(1);
  });

  it('겹친 결장 중 하나를 취소해도 남은 기간이 덮으면 계속 불참이고, 원래 응답을 잃지 않는다', async () => {
    const training = await schedule();
    await answer(ids.player, training.id, 'GOING');
    const first = await register();
    const second = await register(1, 4);
    await revoke(first);
    expect(await row(training.id)).toMatchObject({ status: 'NOT_GOING', source: 'ABSENCE', absenceId: second, beforeAbsenceStatus: 'GOING' });
    await revoke(second);
    expect(await row(training.id)).toMatchObject({ status: 'GOING', absenceId: null });
  });

  it('빠진 자리는 대기자가 채우고, 돌아올 때 정원이 찼으면 대기로 돌아온다', async () => {
    const full = await schedule({ capacity: 1 });
    await answer(ids.player, full.id, 'GOING');
    await answer(ids.other, full.id, 'GOING');
    expect(await row(full.id, ids.other)).toMatchObject({ status: 'WAITLISTED' });

    const id = await register();
    expect(await row(full.id, ids.other)).toMatchObject({ status: 'GOING', waitlistPosition: null });
    await revoke(id);
    expect(await row(full.id)).toMatchObject({ status: 'WAITLISTED', waitlistPosition: 1 });
  });

  it('비공개 일정에는 일반 팀원의 응답을 만들지 않는다', async () => {
    const secret = await schedule({ visibility: 'PRIVATE' });
    await register();
    expect(await row(secret.id)).toBeNull();
  });
});
