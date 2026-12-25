import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { enqueueMissingAutoReminders } from '../../src/jobs/team-schedule-auto-complete/backfill-auto-reminders';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createV1IntegrationApp } from '../integration/integration-app';

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;

/**
 * 자동 리마인더가 생기기 전에 만든 마감에는 예약 행이 없다. 스캔은 3시간 전이 아직 안 온 마감 중 예약 행이 없는 것만
 * 골라 예약하고, 한 번 예약된 마감은 다시 뽑지 않는다.
 */
describe('자동 리마인더 예약 보충', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let db: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const ownerId = `bf-${tag}`;
  let teamId: string;
  let sportId: string;
  let regionId: string;

  const reminderKeys = async () =>
    (await db.v1OutboxEvent.findMany({ where: { businessKey: { contains: `:reminder:` }, aggregateId: { in: scheduleIds } } })).map((row) => row.businessKey).sort();
  const scheduleIds: string[] = [];
  const makeSchedule = async (state: 'SCHEDULED' | 'CANCELLED', rsvpDeadlineAt: Date | null) => {
    const startAt = new Date(Date.now() + 10 * DAY);
    const schedule = await db.v1TeamSchedule.create({
      data: { teamId, title: `bf-${tag}`, type: 'TRAINING', startAt, endAt: new Date(startAt.getTime() + 2 * HOUR), timezone: 'Asia/Seoul', state, rsvpDeadlineAt },
    });
    scheduleIds.push(schedule.id);
    return schedule;
  };
  const makeRecruitment = (scheduleId: string, closesAt: Date, state: 'OPEN' | 'CLOSED' = 'OPEN') =>
    db.v1ScheduleGuestRecruitment.create({ data: { scheduleId, slots: 2, closesAt, state } });
  const backfill = (batchSize?: number) => db.$transaction((tx) => enqueueMissingAutoReminders(tx, new Date(), batchSize));
  // 밀리초가 0 이 아닌 마감 — SQL 이 만드는 키가 JS 의 toISOString() 과 같아야 같은 마감으로 알아본다.
  const inDays = (days: number) => new Date(Math.floor(Date.now() / 1_000) * 1_000 + days * DAY + 123);

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    db = app.get(PrismaService);
    await db.v1User.create({
      data: { id: ownerId, email: `${ownerId}@example.test`, accountStatus: 'active', onboardingStatus: 'completed', phoneVerifiedAt: new Date('2026-01-01T00:00:00.000Z') },
    });
    sportId = (await db.v1Sport.upsert({ where: { code: 'futsal' }, update: {}, create: { code: 'futsal', name: '풋살' } })).id;
    regionId = (await db.v1Region.create({ data: { code: `bf-${tag}`, name: '지역', level: 2 } })).id;
    teamId = (await db.v1Team.create({ data: { ownerUserId: ownerId, sportId, regionId, name: `보충팀-${tag}` } })).id;
  });

  afterAll(async () => {
    await db.v1OutboxEvent.deleteMany({ where: { aggregateId: { in: scheduleIds } } });
    await db.v1TeamSchedule.deleteMany({ where: { teamId } });
    await db.v1Team.deleteMany({ where: { id: teamId } });
    await db.v1User.deleteMany({ where: { id: ownerId } });
    await db.v1Region.delete({ where: { id: regionId } });
    await cleanup?.();
  });

  it('예약 행이 없는 응답 마감·모집 마감만 예약하고, 다시 돌리면 아무것도 뽑지 않는다', async () => {
    const rsvpDeadline = inDays(2);
    const closesAt = inDays(3);
    const withRsvp = await makeSchedule('SCHEDULED', rsvpDeadline);
    const withRecruitment = await makeSchedule('SCHEDULED', null);
    await makeRecruitment(withRecruitment.id, closesAt);

    await expect(backfill()).resolves.toEqual({ rsvp: 1, guest: 1 });

    expect(await reminderKeys()).toEqual(
      [
        `schedule:${withRsvp.id}:reminder:rsvp_deadline:${rsvpDeadline.toISOString()}`,
        `schedule:${withRecruitment.id}:reminder:guest_recruitment_close:${closesAt.toISOString()}`,
      ].sort(),
    );
    const rsvpRow = await db.v1OutboxEvent.findFirstOrThrow({ where: { aggregateId: withRsvp.id } });
    expect(rsvpRow.type).toBe('SCHEDULE_RSVP_DEADLINE_REMINDER');
    expect(rsvpRow.availableAt.getTime()).toBeLessThanOrEqual(rsvpDeadline.getTime() - 3 * HOUR);

    // 같은 마감은 다시 뽑히지 않는다 — 키 모양이 어긋나면 여기서 1 이 나온다.
    await expect(backfill()).resolves.toEqual({ rsvp: 0, guest: 0 });
  });

  it('취소·닫힘·지난 마감·3시간 안으로 가까운 마감은 예약하지 않는다', async () => {
    const before = (await reminderKeys()).length;
    const cancelled = await makeSchedule('CANCELLED', inDays(2));
    await makeRecruitment(cancelled.id, inDays(2));
    const closed = await makeSchedule('SCHEDULED', null);
    await makeRecruitment(closed.id, inDays(2), 'CLOSED');
    await makeSchedule('SCHEDULED', new Date(Date.now() - 2 * HOUR));
    await makeSchedule('SCHEDULED', new Date(Date.now() + 2 * HOUR));
    const soonRecruitment = await makeSchedule('SCHEDULED', null);
    await makeRecruitment(soonRecruitment.id, new Date(Date.now() + 2 * HOUR));

    await expect(backfill()).resolves.toEqual({ rsvp: 0, guest: 0 });
    expect((await reminderKeys()).length).toBe(before);
  });

  it('한 번에 batchSize 만큼만 예약하되 이미 예약된 것은 건너뛰고 남은 것으로 넘어간다', async () => {
    const before = (await reminderKeys()).length;
    for (const days of [4, 5, 6]) await makeSchedule('SCHEDULED', inDays(days));

    await expect(backfill(2)).resolves.toEqual({ rsvp: 2, guest: 0 });
    await expect(backfill(2)).resolves.toEqual({ rsvp: 1, guest: 0 });
    await expect(backfill(2)).resolves.toEqual({ rsvp: 0, guest: 0 });
    expect((await reminderKeys()).length).toBe(before + 3);
  });
});
