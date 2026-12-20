import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { TeamScheduleAutoCompleteService } from './team-schedule-auto-complete.service';

const NOW = new Date('2026-11-20T03:00:00.000Z'); // 12:00 KST

describe('TeamScheduleAutoCompleteService.scanHandler', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  const claim = { id: 'scan-1', type: 'TEAM_SCHEDULE_AUTO_COMPLETE_SCAN' } as never;

  it('다음 스캔을 예약한 뒤, 예약 행이 빠진 마감의 자동 리마인더를 채운다', async () => {
    const scheduleTx = { v1OutboxEvent: { createMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const prisma = { $transaction: jest.fn((run: (tx: typeof scheduleTx) => Promise<unknown>) => run(scheduleTx)) };
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      v1OutboxEvent: { createMany },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ scheduleId: 'sch-rsvp', deadlineAt: new Date('2026-11-21T06:00:00.000Z') }])
        .mockResolvedValueOnce([{ scheduleId: 'sch-guest', closesAt: new Date('2026-11-22T06:00:00.000Z') }]),
    };

    await new TeamScheduleAutoCompleteService(prisma as unknown as PrismaService).scanHandler(claim, tx as unknown as Prisma.TransactionClient);

    expect(scheduleTx.v1OutboxEvent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ businessKey: 'team-schedule-auto-complete-scan:2026-11-20T03:10:00.000Z' })] }),
    );
    expect(createMany.mock.calls.map(([arg]) => arg.data[0].businessKey)).toEqual([
      'schedule:sch-rsvp:reminder:rsvp_deadline:2026-11-21T06:00:00.000Z',
      'schedule:sch-guest:reminder:guest_recruitment_close:2026-11-22T06:00:00.000Z',
    ]);
  });
});
