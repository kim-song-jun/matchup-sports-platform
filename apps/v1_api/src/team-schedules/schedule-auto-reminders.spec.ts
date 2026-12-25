import type { Prisma } from '@prisma/client';
import { enqueueAutoGuestRecruitmentCloseReminder, enqueueAutoRsvpReminder } from './schedule-auto-reminders';

const NOW = new Date('2026-11-20T03:00:00.000Z'); // 12:00 KST
const HOUR = 60 * 60 * 1_000;

function fakeTx() {
  const createMany = jest.fn().mockResolvedValue({ count: 1 });
  return { tx: { v1OutboxEvent: { createMany } } as unknown as Prisma.TransactionClient, createMany };
}

describe('자동 리마인더 예약', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it('마감 3시간 전이 낮이면 그 시각에, 마감 값을 담은 키·payload 로 예약한다', async () => {
    const { tx, createMany } = fakeTx();
    const closesAt = new Date('2026-11-21T06:00:00.000Z'); // 15:00 KST → 3시간 전 12:00 KST

    await enqueueAutoGuestRecruitmentCloseReminder(tx, 'sch-1', closesAt);

    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          businessKey: 'schedule:sch-1:reminder:guest_recruitment_close:2026-11-21T06:00:00.000Z',
          aggregateType: 'V1_TEAM_SCHEDULE',
          aggregateId: 'sch-1',
          type: 'SCHEDULE_GUEST_RECRUITMENT_CLOSE_REMINDER',
          payload: { scheduleId: 'sch-1', kind: 'guest_recruitment_close', expectedRecruitmentClosesAt: '2026-11-21T06:00:00.000Z' },
          availableAt: new Date('2026-11-21T03:00:00.000Z'),
        },
      ],
      skipDuplicates: true,
    });
  });

  it('3시간 전이 밤(21~09시 KST)이면 직전 저녁 20:30 KST 로 앞당긴다', async () => {
    const { tx, createMany } = fakeTx();
    await enqueueAutoRsvpReminder(tx, 'sch-1', new Date('2026-11-20T21:00:00.000Z')); // 06:00 KST → 3시간 전 03:00 KST

    expect(createMany.mock.calls[0][0].data[0].availableAt).toEqual(new Date('2026-11-20T11:30:00.000Z')); // 20:30 KST
  });

  it('앞당길 저녁도 이미 지났으면 3시간 전 시각 그대로 둔다', async () => {
    const { tx, createMany } = fakeTx();
    jest.setSystemTime(new Date('2026-11-20T13:00:00.000Z')); // 22:00 KST
    await enqueueAutoRsvpReminder(tx, 'sch-1', new Date('2026-11-20T21:00:00.000Z')); // 3시간 전 = 18:00Z = 03:00 KST

    expect(createMany.mock.calls[0][0].data[0].availableAt).toEqual(new Date('2026-11-20T18:00:00.000Z'));
  });

  it('마감이 3시간 안이거나 정확히 3시간 뒤면 예약하지 않는다', async () => {
    const { tx, createMany } = fakeTx();

    await enqueueAutoGuestRecruitmentCloseReminder(tx, 'sch-1', new Date(NOW.getTime() + 2 * HOUR));
    await enqueueAutoGuestRecruitmentCloseReminder(tx, 'sch-1', new Date(NOW.getTime() + 3 * HOUR));
    await enqueueAutoRsvpReminder(tx, 'sch-1', new Date(NOW.getTime() + 1 * HOUR));
    await enqueueAutoRsvpReminder(tx, 'sch-1', null);

    expect(createMany).not.toHaveBeenCalled();
  });

  it('응답 마감 예약은 마감 값을 키·payload 에 싣고, 다른 마감은 다른 행이 된다', async () => {
    const { tx, createMany } = fakeTx();
    await enqueueAutoRsvpReminder(tx, 'sch-1', new Date('2026-11-21T06:00:00.000Z'));
    await enqueueAutoRsvpReminder(tx, 'sch-1', new Date('2026-11-22T06:00:00.000Z'));

    const rows = createMany.mock.calls.map((call) => call[0].data[0]);
    expect(rows.map((row) => row.businessKey)).toEqual([
      'schedule:sch-1:reminder:rsvp_deadline:2026-11-21T06:00:00.000Z',
      'schedule:sch-1:reminder:rsvp_deadline:2026-11-22T06:00:00.000Z',
    ]);
    expect(rows[0]).toMatchObject({
      type: 'SCHEDULE_RSVP_DEADLINE_REMINDER',
      payload: { scheduleId: 'sch-1', kind: 'rsvp_deadline', expectedRsvpDeadlineAt: '2026-11-21T06:00:00.000Z' },
    });
  });
});
