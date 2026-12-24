import type { Prisma } from '@prisma/client';

/** 결장 기간마다 한 번 — 등록한 직후, 또는 예전에 등록된 결장을 스캔이 처음 반영할 때. 워커(jobs/schedule-reminders)가 받아 본인과 팀장·매니저에게 알린다. */
export const ABSENCE_REGISTERED_NOTIFICATION_TYPE = 'TEAM_ABSENCE_REGISTERED_NOTIFICATION';

export async function enqueueAbsenceRegisteredNotice(tx: Prisma.TransactionClient, unavailabilityId: string, goingChanged: number): Promise<void> {
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `team-absence:${unavailabilityId}:registered-notification`,
        aggregateType: 'V1_TEAM_MEMBER_UNAVAILABILITY',
        aggregateId: unavailabilityId,
        type: ABSENCE_REGISTERED_NOTIFICATION_TYPE,
        payload: { unavailabilityId, goingChanged },
      },
    ],
    skipDuplicates: true,
  });
}
