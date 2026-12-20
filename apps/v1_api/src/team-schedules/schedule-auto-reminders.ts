import type { Prisma } from '@prisma/client';
import { pullBackToDaytime } from '../common/quiet-hours';

type Tx = Prisma.TransactionClient;

const AGGREGATE_TYPE = 'V1_TEAM_SCHEDULE';

/** 마감 3시간 전에 가는 자동 리마인더. 웹의 안내 문구(`scheduleAutoReminderNotice`)가 같은 값을 말한다. */
export const AUTO_REMINDER_LEAD_MS = 3 * 60 * 60 * 1000;

/**
 * 마감 3시간 전이 아직 오지 않았을 때만 예약 시각을 돌려준다. 마감이 3시간 안으로 가까우면 null —
 * 방금 올린 일정이면 새 일정 알림이 이미 응답을 요청했고, 용병 모집은 알릴 시간이 남지 않았다.
 * 예약 시각이 밤(21~09시 KST)이면 푸시가 걸러져 한 번도 안 가므로 직전 저녁 20:30 으로 앞당긴다
 * (이미 지난 시각이면 그대로 두고 알림함에만 남는다).
 */
function autoReminderAvailableAt(deadline: Date): Date | null {
  const lead = new Date(deadline.getTime() - AUTO_REMINDER_LEAD_MS);
  if (lead.getTime() <= Date.now()) return null;
  const daytime = pullBackToDaytime(lead);
  return daytime.getTime() > Date.now() ? daytime : lead;
}

/**
 * 마감이 있는 일정을 만들거나 마감을 바꿀 때, 같은 트랜잭션에서 아직 응답하지 않은 팀원에게 갈 "마감 3시간 전"
 * 리마인더를 예약한다. 키에 마감 시각이 들어가 같은 마감은 한 번만 예약되고, 마감을 바꾸면 새 마감 값으로
 * 새 행이 생기며 옛 행은 워커가 마감 값 불일치로 건너뛴다.
 */
export async function enqueueAutoRsvpReminder(tx: Tx, scheduleId: string, rsvpDeadlineAt: Date | null): Promise<void> {
  if (rsvpDeadlineAt === null) return;
  const availableAt = autoReminderAvailableAt(rsvpDeadlineAt);
  if (availableAt === null) return;
  const deadlineIso = rsvpDeadlineAt.toISOString();
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `schedule:${scheduleId}:reminder:rsvp_deadline:${deadlineIso}`,
        aggregateType: AGGREGATE_TYPE,
        aggregateId: scheduleId,
        type: 'SCHEDULE_RSVP_DEADLINE_REMINDER',
        payload: { scheduleId, kind: 'rsvp_deadline', expectedRsvpDeadlineAt: deadlineIso },
        availableAt,
      },
    ],
    skipDuplicates: true,
  });
}

/**
 * 용병 모집을 만들거나 마감(closesAt)을 바꿀 때 같은 트랜잭션에서 팀원 전체에게 갈 "모집 마감 3시간 전"
 * 리마인더를 예약한다. 마감 시각이 키와 payload(`expectedRecruitmentClosesAt`)에 들어가는 점은 위와 같다 —
 * 모집을 닫거나 다 찼으면 워커가 상태를 보고 건너뛴다.
 */
export async function enqueueAutoGuestRecruitmentCloseReminder(
  tx: Tx,
  scheduleId: string,
  recruitmentClosesAt: Date,
): Promise<void> {
  const availableAt = autoReminderAvailableAt(recruitmentClosesAt);
  if (availableAt === null) return;
  const closesAtIso = recruitmentClosesAt.toISOString();
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `schedule:${scheduleId}:reminder:guest_recruitment_close:${closesAtIso}`,
        aggregateType: AGGREGATE_TYPE,
        aggregateId: scheduleId,
        type: 'SCHEDULE_GUEST_RECRUITMENT_CLOSE_REMINDER',
        payload: { scheduleId, kind: 'guest_recruitment_close', expectedRecruitmentClosesAt: closesAtIso },
        availableAt,
      },
    ],
    skipDuplicates: true,
  });
}
