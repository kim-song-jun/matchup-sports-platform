import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { TeamScheduleAutoCompleteService } from './team-schedule-auto-complete.service';

const NOW = new Date('2026-11-20T03:00:00.000Z'); // 12:00 KST

describe('TeamScheduleAutoCompleteService.scanHandler', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const claim = { id: 'scan-1', type: 'TEAM_SCHEDULE_AUTO_COMPLETE_SCAN' } as never;

  /** `$transaction` 호출마다 새 트랜잭션 객체를 만든다 — 첫 번째는 다음 스캔 예약, 두 번째는 보충이다. */
  function setup(queryRaw: jest.Mock) {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const separateTx = { v1OutboxEvent: { createMany }, $queryRaw: queryRaw };
    const prisma = { $transaction: jest.fn((run: (tx: typeof separateTx) => Promise<unknown>) => run(separateTx)) };
    const scanTx = {
      v1TeamSchedule: {
        findMany: jest.fn().mockResolvedValue([{ id: 'ended-1' }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      v1ScheduleGuestRecruitment: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1OutboxEvent: { createMany: jest.fn() },
      $queryRaw: jest.fn(),
    };
    const service = new TeamScheduleAutoCompleteService(prisma as unknown as PrismaService);
    return { service, createMany, prisma, scanTx, run: () => service.scanHandler(claim, scanTx as unknown as Prisma.TransactionClient) };
  }

  it('다음 스캔을 예약하고, 예약 행이 빠진 마감의 자동 리마인더를 스캔 트랜잭션과 따로 채운다', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ scheduleId: 'sch-rsvp', deadlineAt: new Date('2026-11-21T06:00:00.000Z') }])
      .mockResolvedValueOnce([{ scheduleId: 'sch-guest', closesAt: new Date('2026-11-22T06:00:00.000Z') }]);
    const { createMany, prisma, scanTx, run } = setup(queryRaw);

    await run();

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(createMany.mock.calls.map(([arg]) => arg.data[0].businessKey)).toEqual([
      'team-schedule-auto-complete-scan:2026-11-20T03:10:00.000Z',
      'schedule:sch-rsvp:reminder:rsvp_deadline:2026-11-21T06:00:00.000Z',
      'schedule:sch-guest:reminder:guest_recruitment_close:2026-11-22T06:00:00.000Z',
    ]);
    expect(scanTx.$queryRaw).not.toHaveBeenCalled();
    expect(scanTx.v1TeamSchedule.updateMany).toHaveBeenCalled();
  });

  it('보충이 실패해도 자동 완료는 그대로 진행하고 실패를 기록한다', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { scanTx, run } = setup(jest.fn().mockRejectedValue(new Error('backfill sql failed')));

    await expect(run()).resolves.toBeUndefined();

    expect(scanTx.v1TeamSchedule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ended-1'] }, state: 'SCHEDULED' },
      data: { state: 'COMPLETED', version: { increment: 1 } },
    });
    expect(error).toHaveBeenCalledWith('Auto reminder backfill failed', expect.stringContaining('backfill sql failed'));
  });
});
