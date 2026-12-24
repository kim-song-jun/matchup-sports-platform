import { Test, type TestingModule } from '@nestjs/testing';
import { ScheduleReminderService } from '../../src/jobs/schedule-reminders/schedule-reminder.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { GuestRecruitmentService } from '../../src/team-schedules/guest-recruitment.service';
import { TeamSchedulesService } from '../../src/team-schedules/team-schedules.service';

/**
 * 자동 리마인더: 응답 마감은 3시간 전에 예약되어 아직 응답하지 않은 팀원에게, 용병 모집 마감도 3시간 전에
 * 예약되어 팀원 전체에게 간다.
 */
const ids = {
  team: '6e000000-0000-4000-8000-000000000020',
  sport: '6e000000-0000-4000-8000-000000000010',
  region: '6e000000-0000-4000-8000-000000000011',
  owner: '6e000000-0000-4000-8000-000000000001',
  manager: '6e000000-0000-4000-8000-000000000002',
  memberGoing: '6e000000-0000-4000-8000-000000000003',
  memberNotGoing: '6e000000-0000-4000-8000-000000000004',
  memberSilent: '6e000000-0000-4000-8000-000000000005',
} as const;
const everyone = Object.values(ids).filter((id) => id !== ids.team && id !== ids.sport && id !== ids.region);

const prisma = new PrismaService();
const authUser = (id: string) => ({ id, email: `${id}@example.test`, accountStatus: 'active' as const, onboardingStatus: 'completed' as const });
const HOUR = 60 * 60 * 1_000;
const at = (hoursFromNow: number) => new Date(Date.now() + hoursFromNow * HOUR);

describe('자동 리마인더', () => {
  let service: TeamSchedulesService;
  let recruitments: GuestRecruitmentService;
  let moduleRef: TestingModule | undefined;
  let keySeq = 0;

  const create = (over: Record<string, unknown> = {}) =>
    service.create(
      authUser(ids.owner),
      ids.team,
      { title: '자동 리마인더', type: 'TRAINING' as const, startAt: at(72).toISOString(), endAt: at(74).toISOString(), timezone: 'Asia/Seoul', ...over },
      `auto-reminder-${(keySeq += 1)}-${Date.now()}`,
    ) as Promise<{ id: string; version: number }>;
  const reminderRows = (scheduleId: string) =>
    prisma.v1OutboxEvent.findMany({ where: { aggregateId: scheduleId, type: 'SCHEDULE_RSVP_DEADLINE_REMINDER' }, orderBy: { createdAt: 'asc' } });
  const recruitmentRows = (scheduleId: string) =>
    prisma.v1OutboxEvent.findMany({ where: { aggregateId: scheduleId, type: 'SCHEDULE_GUEST_RECRUITMENT_CLOSE_REMINDER' }, orderBy: { createdAt: 'asc' } });
  const openRecruitment = (scheduleId: string, closesAt: Date) =>
    recruitments.createRecruitment(authUser(ids.owner), ids.team, scheduleId, { slots: 2, closesAt: closesAt.toISOString() }, `auto-recruitment-${(keySeq += 1)}-${Date.now()}`);
  const claimOf = (row: { id: string; businessKey: string; aggregateType: string; aggregateId: string; type: string; payload: unknown }) => ({
    id: row.id, businessKey: row.businessKey, aggregateType: row.aggregateType, aggregateId: row.aggregateId, revisionId: null,
    type: row.type, payload: row.payload, attempts: 0, retryGeneration: 0, version: 0, leaseOwner: 'test', leaseUntil: new Date(),
  });
  const recipientsOf = async (outboxId: string) =>
    (await prisma.v1Notification.findMany({ where: { businessKey: { startsWith: `${outboxId}:` } } })).map((n) => n.recipientUserId).sort();

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.v1User.createMany({
      data: everyone.map((id) => ({ id, email: `${id}@example.test`, phone: `010${id.slice(-8)}`, accountStatus: 'active', onboardingStatus: 'completed' })),
    });
    const sport = await prisma.v1Sport.upsert({ where: { code: 'football' }, update: {}, create: { id: ids.sport, code: 'football', name: '자동 리마인더 풋볼' }, select: { id: true } });
    await prisma.v1Region.create({ data: { id: ids.region, code: 'AUTO_REMINDER_REGION', name: '자동 리마인더 지역', level: 2 } });
    await prisma.v1Team.create({ data: { id: ids.team, ownerUserId: ids.owner, sportId: sport.id, regionId: ids.region, name: '자동 리마인더 팀' } });
    await prisma.v1TeamMembership.createMany({
      data: [
        { teamId: ids.team, userId: ids.owner, role: 'owner', status: 'active' },
        { teamId: ids.team, userId: ids.manager, role: 'manager', status: 'active' },
        { teamId: ids.team, userId: ids.memberGoing, role: 'member', status: 'active' },
        { teamId: ids.team, userId: ids.memberNotGoing, role: 'member', status: 'active' },
        { teamId: ids.team, userId: ids.memberSilent, role: 'member', status: 'active' },
      ],
    });
    moduleRef = await Test.createTestingModule({ providers: [TeamSchedulesService, GuestRecruitmentService, { provide: PrismaService, useValue: prisma }] }).compile();
    service = moduleRef.get(TeamSchedulesService);
    recruitments = moduleRef.get(GuestRecruitmentService);
  });

  afterAll(async () => {
    await moduleRef?.close();
    await prisma.$disconnect();
  });

  it('마감 3시간 전이 낮이면 그 시각에 그대로 예약된다', async () => {
    // 마감 = 현재 기준 1~2일 뒤의 15:00 KST(= 06:00Z). 3시간 전은 12:00 KST 라 낮이다.
    // 예전엔 `at(24)`(지금 + 24시간)를 써서, 00~12시 KST 에 돌면 3시간 전이 밤(21~09시)에 걸려
    // 20:30 KST 로 앞당겨지고 이 단언이 깨졌다(CI 실측: 00:57 KST 실행에서 87분 차이).
    const base = new Date(Date.now() + 48 * HOUR);
    const deadline = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), 6, 0));
    const { id } = await create({ rsvpDeadlineAt: deadline.toISOString() });
    const [row] = await reminderRows(id);

    expect(row).toBeDefined();
    expect(Math.abs(row.availableAt.getTime() - (deadline.getTime() - 3 * HOUR))).toBeLessThan(1_000);
    expect(row.payload).toEqual({ scheduleId: id, kind: 'rsvp_deadline', expectedRsvpDeadlineAt: deadline.toISOString() });
  });

  it('마감 3시간 전이 밤(21~09시 KST)이면 직전 저녁 20:30 KST 로 앞당겨 예약한다', async () => {
    // 마감 = 현재 기준 1~2일 뒤의 06:00 KST(= 전날 21:00Z). 3시간 전은 03:00 KST 라 밤이다.
    const base = new Date(Date.now() + 48 * HOUR);
    const deadline = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), 21, 0));
    const { id } = await create({ rsvpDeadlineAt: deadline.toISOString() });
    const [row] = await reminderRows(id);

    const expected = new Date(Date.UTC(deadline.getUTCFullYear(), deadline.getUTCMonth(), deadline.getUTCDate(), 11, 30)); // 20:30 KST
    expect(row.availableAt.toISOString()).toBe(expected.toISOString());
  });

  it('마감이 없거나 3시간 안으로 가까우면 예약하지 않는다', async () => {
    const none = await create();
    const soon = await create({ rsvpDeadlineAt: at(2).toISOString() });

    expect(await reminderRows(none.id)).toHaveLength(0);
    expect(await reminderRows(soon.id)).toHaveLength(0);
  });

  it('마감을 바꾸면 새 마감으로 새로 예약하고, 옛 예약은 워커가 건너뛴다', async () => {
    const first = at(24);
    const created = await create({ rsvpDeadlineAt: first.toISOString() });
    const second = at(48);
    await service.update(authUser(ids.owner), ids.team, created.id, { expectedVersion: created.version, rsvpDeadlineAt: second.toISOString() }, `auto-reminder-update-${Date.now()}`);

    const rows = await reminderRows(created.id);
    expect(rows.map((row) => (row.payload as { expectedRsvpDeadlineAt: string }).expectedRsvpDeadlineAt)).toEqual([first.toISOString(), second.toISOString()]);

    const worker = new ScheduleReminderService({} as never);
    const stale = rows[0];
    await prisma.$transaction((tx) => worker.rsvpDeadlineReminderHandler(claimOf(stale) as never, tx));
    expect(await recipientsOf(stale.id)).toEqual([]);
  });

  it('이미 참석·불참으로 응답한 팀원은 빼고 아직 응답하지 않은 팀원에게만 알림이 간다', async () => {
    const created = await create({ rsvpDeadlineAt: at(24).toISOString() });
    await prisma.v1ScheduleAttendance.createMany({
      data: [
        { scheduleId: created.id, userId: ids.memberGoing, status: 'GOING' },
        { scheduleId: created.id, userId: ids.memberNotGoing, status: 'NOT_GOING' },
      ],
    });
    const [row] = await reminderRows(created.id);

    const worker = new ScheduleReminderService({} as never);
    await prisma.$transaction((tx) => worker.rsvpDeadlineReminderHandler(claimOf(row) as never, tx));

    expect(await recipientsOf(row.id)).toEqual([ids.owner, ids.manager, ids.memberSilent].sort());
  });

  it('마감을 그대로 두고 다른 항목만 고쳐도 같은 마감의 예약이 늘어나지 않는다', async () => {
    const created = await create({ rsvpDeadlineAt: at(24).toISOString() });
    await service.update(authUser(ids.owner), ids.team, created.id, { expectedVersion: created.version, title: '이름만 바꿔요' }, `auto-reminder-title-${Date.now()}`);

    expect(await reminderRows(created.id)).toHaveLength(1);
  });

  it('예전 「미정」 응답은 미응답이라 알림을 받는다', async () => {
    const created = await create({ rsvpDeadlineAt: at(24).toISOString() });
    await prisma.v1ScheduleAttendance.createMany({
      data: everyone.map((userId) => ({ scheduleId: created.id, userId, status: 'MAYBE' as const })),
    });
    const [row] = await reminderRows(created.id);

    const worker = new ScheduleReminderService({} as never);
    await prisma.$transaction((tx) => worker.rsvpDeadlineReminderHandler(claimOf(row) as never, tx));

    expect(await recipientsOf(row.id)).toEqual([...everyone].sort());
  });

  it('전원이 응답했으면 아무에게도 보내지 않는다', async () => {
    const created = await create({ rsvpDeadlineAt: at(24).toISOString() });
    await prisma.v1ScheduleAttendance.createMany({
      data: everyone.map((userId) => ({ scheduleId: created.id, userId, status: 'NOT_GOING' as const })),
    });
    const [row] = await reminderRows(created.id);

    const worker = new ScheduleReminderService({} as never);
    await prisma.$transaction((tx) => worker.rsvpDeadlineReminderHandler(claimOf(row) as never, tx));

    expect(await recipientsOf(row.id)).toEqual([]);
  });

  describe('용병 모집 마감', () => {
    // 모집 마감 = 현재 기준 1~2일 뒤의 15:00 KST. 3시간 전은 12:00 KST 라 낮이다.
    const daytimeClose = () => {
      const base = new Date(Date.now() + 48 * HOUR);
      return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), 6, 0));
    };

    it('모집을 만들면 마감 3시간 전에 팀원 전체에게 갈 리마인더가 예약된다', async () => {
      const { id } = await create();
      const closesAt = daytimeClose();
      await openRecruitment(id, closesAt);
      const [row] = await recruitmentRows(id);

      expect(row).toBeDefined();
      expect(Math.abs(row.availableAt.getTime() - (closesAt.getTime() - 3 * HOUR))).toBeLessThan(1_000);
      expect(row.payload).toEqual({ scheduleId: id, kind: 'guest_recruitment_close', expectedRecruitmentClosesAt: closesAt.toISOString() });
    });

    it('마감이 3시간 안으로 가까우면 예약하지 않는다', async () => {
      const { id } = await create();
      await openRecruitment(id, at(2));

      expect(await recruitmentRows(id)).toHaveLength(0);
    });

    it('마감을 바꾸면 새 마감으로 새로 예약하고, 옛 예약은 워커가 건너뛴다', async () => {
      const { id } = await create();
      const first = daytimeClose();
      await openRecruitment(id, first);
      const second = new Date(first.getTime() + 24 * HOUR);
      await recruitments.updateRecruitment(authUser(ids.owner), ids.team, id, { expectedVersion: 0, closesAt: second.toISOString() }, `auto-recruitment-update-${Date.now()}`);

      const rows = await recruitmentRows(id);
      expect(rows.map((row) => (row.payload as { expectedRecruitmentClosesAt: string }).expectedRecruitmentClosesAt)).toEqual([first.toISOString(), second.toISOString()]);

      const worker = new ScheduleReminderService({} as never);
      await prisma.$transaction((tx) => worker.guestRecruitmentCloseReminderHandler(claimOf(rows[0]) as never, tx));
      expect(await recipientsOf(rows[0].id)).toEqual([]);

      await prisma.$transaction((tx) => worker.guestRecruitmentCloseReminderHandler(claimOf(rows[1]) as never, tx));
      expect(await recipientsOf(rows[1].id)).toEqual([...everyone].sort());
    });

    it('모집을 닫으면 예약이 남아 있어도 워커가 아무에게도 보내지 않는다', async () => {
      const { id } = await create();
      await openRecruitment(id, daytimeClose());
      await recruitments.updateRecruitment(authUser(ids.owner), ids.team, id, { expectedVersion: 0, state: 'closed' }, `auto-recruitment-close-${Date.now()}`);
      const [row] = await recruitmentRows(id);

      const worker = new ScheduleReminderService({} as never);
      await prisma.$transaction((tx) => worker.guestRecruitmentCloseReminderHandler(claimOf(row) as never, tx));

      expect(await recipientsOf(row.id)).toEqual([]);
    });
  });
});
