import {
  DAILY_METRICS_ROLLUP_SCAN_TYPE,
  nextDailyMetricsRollupSlot,
  scheduleNextDailyMetricsRollup,
} from './daily-metrics-rollup.service';

describe('daily metrics rollup schedule', () => {
  it('runs at 00:10 KST — later today before that time, tomorrow after it', () => {
    // 12/19 00:05 KST → 오늘 00:10 KST
    expect(nextDailyMetricsRollupSlot(new Date('2026-12-18T15:05:00.000Z')).toISOString()).toBe('2026-12-18T15:10:00.000Z');
    // 12/19 00:10 KST 정각(이번 슬롯이 도는 중) → 다음 날
    expect(nextDailyMetricsRollupSlot(new Date('2026-12-18T15:10:00.000Z')).toISOString()).toBe('2026-12-19T15:10:00.000Z');
    // 12/19 23:55 KST(UTC 로는 같은 날짜) → 12/20 00:10 KST
    expect(nextDailyMetricsRollupSlot(new Date('2026-12-19T14:55:00.000Z')).toISOString()).toBe('2026-12-19T15:10:00.000Z');
  });

  it('books one slot however many workers ask', async () => {
    const outbox: Array<{ businessKey: string; type: string; availableAt: Date }> = [];
    const tx = {
      v1OutboxEvent: {
        createMany: jest.fn(async ({ data }: { data: typeof outbox; skipDuplicates: boolean }) => {
          for (const row of data) if (!outbox.some((existing) => existing.businessKey === row.businessKey)) outbox.push(row);
        }),
      },
    };

    await scheduleNextDailyMetricsRollup(tx as never, new Date('2026-12-19T03:00:00.000Z'));
    await scheduleNextDailyMetricsRollup(tx as never, new Date('2026-12-19T09:00:00.000Z'));

    expect(outbox).toEqual([
      expect.objectContaining({
        type: DAILY_METRICS_ROLLUP_SCAN_TYPE,
        businessKey: 'daily-metrics-rollup:2026-12-19T15:10:00.000Z',
        availableAt: new Date('2026-12-19T15:10:00.000Z'),
      }),
    ]);
  });
});
