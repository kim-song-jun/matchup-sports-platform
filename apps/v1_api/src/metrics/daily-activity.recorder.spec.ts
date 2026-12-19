import { Logger } from '@nestjs/common';
import { DailyActivityRecorder } from './daily-activity.recorder';

/** 진짜 DB 처럼 (activityDate, userId) 가 겹치면 건너뛴다. */
function fakeActivityTable() {
  const rows = new Map<string, { userId: string; activityDate: Date }>();
  const createMany = jest.fn(async ({ data }: { data: Array<{ userId: string; activityDate: Date }>; skipDuplicates: boolean }) => {
    let count = 0;
    for (const row of data) {
      const key = `${row.activityDate.toISOString()}|${row.userId}`;
      if (!rows.has(key)) {
        rows.set(key, row);
        count += 1;
      }
    }
    return { count };
  });
  return { prisma: { v1UserDailyActivity: { createMany } }, rows, createMany };
}

describe('DailyActivityRecorder', () => {
  it('writes once per member per KST day however many requests arrive', async () => {
    const { prisma, rows, createMany } = fakeActivityTable();
    const recorder = new DailyActivityRecorder(prisma as never);

    await recorder.record('user-a', new Date('2026-12-19T01:00:00.000Z'));
    await recorder.record('user-a', new Date('2026-12-19T05:00:00.000Z'));
    await recorder.record('user-a', new Date('2026-12-19T14:59:00.000Z'));
    await recorder.record('user-b', new Date('2026-12-19T05:00:00.000Z'));

    expect(createMany).toHaveBeenCalledTimes(2);
    expect([...rows.values()].map((row) => [row.userId, row.activityDate.toISOString()])).toEqual([
      ['user-a', '2026-12-19T00:00:00.000Z'],
      ['user-b', '2026-12-19T00:00:00.000Z'],
    ]);
  });

  it('files 00:05 KST under that day and 23:55 KST under the day before, not by the UTC date', async () => {
    const { prisma, rows } = fakeActivityTable();
    const recorder = new DailyActivityRecorder(prisma as never);

    await recorder.record('night-owl', new Date('2026-12-18T14:55:00.000Z')); // 12/18 23:55 KST
    await recorder.record('night-owl', new Date('2026-12-18T15:05:00.000Z')); // 12/19 00:05 KST

    expect([...rows.values()].map((row) => row.activityDate.toISOString())).toEqual([
      '2026-12-18T00:00:00.000Z',
      '2026-12-19T00:00:00.000Z',
    ]);
  });

  it('keeps one row when two servers record the same member on the same day', async () => {
    const { prisma, rows, createMany } = fakeActivityTable();
    const at = new Date('2026-12-19T03:00:00.000Z');

    await new DailyActivityRecorder(prisma as never).record('user-a', at);
    await new DailyActivityRecorder(prisma as never).record('user-a', at);

    expect(createMany).toHaveBeenCalledTimes(2);
    expect(createMany.mock.calls.every(([args]) => args.skipDuplicates === true)).toBe(true);
    expect(rows.size).toBe(1);
  });

  it('does not throw into the request when the write fails, logs it and retries on the next request', async () => {
    const { prisma, rows, createMany } = fakeActivityTable();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    createMany.mockRejectedValueOnce(new Error('connection reset'));
    const recorder = new DailyActivityRecorder(prisma as never);
    const at = new Date('2026-12-19T03:00:00.000Z');

    await expect(recorder.record('user-a', at)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection reset'));
    await recorder.record('user-a', at);

    expect(rows.size).toBe(1);
    warn.mockRestore();
  });
});
