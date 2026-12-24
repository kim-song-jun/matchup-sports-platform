import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { syncAbsenceAttendance } from '../../team-schedules/absence-attendance';
import { enqueueAbsenceRegisteredNotice } from '../../team-schedules/absence-notice';
import type { GameOperationHandler } from '../v1-game-operations-worker.service';

export const ABSENCE_ATTENDANCE_SCAN_TYPE = 'ABSENCE_ATTENDANCE_SCAN';

const SCAN_INTERVAL_MS = 60 * 1000;

/**
 * 결장을 등록한 뒤에 생기거나 시각이 옮겨진 일정에도 자동 불참을 반영한다. 등록·취소 자체는 요청 안에서
 * 바로 반영하므로({@link syncAbsenceAttendance}) 이 스캔은 대부분 할 일이 없다. 다른 스캔과 같은 자기 예약 방식이다.
 */
export class AbsenceAttendanceScanService {
  constructor(private readonly prisma: PrismaService) {}

  /** 다음 스캔 예약을 먼저 따로 커밋한다 — 스캔이 실패해도 체인이 끊기지 않는다. */
  readonly scanHandler: GameOperationHandler = async (_claim, tx) => {
    const now = new Date();
    await this.prisma.$transaction((scheduleTx) => scheduleNextAbsenceAttendanceScan(scheduleTx, now));
    const { goingChangedByAbsence } = await syncAbsenceAttendance(tx, {}, now);
    // 매치·팀 활동까지 적용하기 전에 등록된 결장은 등록 알림이 없었다. 알림은 결장마다 하나라 이미 보낸 결장은 다시 안 간다.
    for (const [absenceId, count] of goingChangedByAbsence) await enqueueAbsenceRegisteredNotice(tx, absenceId, count);
  };
}

/** 슬롯 키가 같으면 행이 하나만 생겨 재시도·워커 다중화에도 안전하다. */
export async function scheduleNextAbsenceAttendanceScan(tx: Prisma.TransactionClient, now: Date): Promise<void> {
  const nextSlot = new Date(Math.floor(now.getTime() / SCAN_INTERVAL_MS) * SCAN_INTERVAL_MS + SCAN_INTERVAL_MS);
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `absence-attendance-scan:${nextSlot.toISOString()}`,
        aggregateType: 'V1_TEAM_SCHEDULE',
        aggregateId: 'absence-attendance-scan',
        type: ABSENCE_ATTENDANCE_SCAN_TYPE,
        payload: { scheduledFor: nextSlot.toISOString() },
        availableAt: nextSlot,
      },
    ],
    skipDuplicates: true,
  });
}
