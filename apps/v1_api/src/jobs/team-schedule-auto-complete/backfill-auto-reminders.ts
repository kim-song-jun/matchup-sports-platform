import type { Prisma } from '@prisma/client';
import {
  AUTO_REMINDER_LEAD_MS,
  enqueueAutoGuestRecruitmentCloseReminder,
  enqueueAutoRsvpReminder,
} from '../../team-schedules/schedule-auto-reminders';

/** 스캔 한 번에 예약하는 마감 종류별 최대 건수. 남은 건은 다음 스캔이 이어서 한다. */
const BACKFILL_BATCH_SIZE = 100;

/**
 * 자동 리마인더가 생기기 전에 만든 응답 마감·용병 모집 마감에는 예약 행이 없다 — 일정을 만들거나 고칠 때만 예약되기
 * 때문이다. 아직 3시간 전이 오지 않은 마감 중 예약 행이 없는 것을 찾아 예약한다.
 *
 * 예약 행의 business_key 는 마감 시각의 ISO 문자열(`to_char` 가 JS `toISOString()` 과 같은 모양으로 만든다)을 담아,
 * 그 키가 이미 있는 마감은 후보에서 빠진다 — 그래서 한 번 예약된 마감은 다시 뽑히지 않고 배치가 뒤로 밀리며 진행한다.
 * 3시간 안으로 가까워진 마감은 늦게 예약하면 오히려 헛걸음이라 후보가 아니다.
 */
export async function enqueueMissingAutoReminders(
  tx: Prisma.TransactionClient,
  batchSize: number = BACKFILL_BATCH_SIZE,
): Promise<{ rsvp: number; guest: number }> {
  const leadSeconds = AUTO_REMINDER_LEAD_MS / 1000;
  const rsvpRows = await tx.$queryRaw<Array<{ scheduleId: string; deadlineAt: Date }>>`
    SELECT schedule.id AS "scheduleId", schedule.rsvp_deadline_at AS "deadlineAt"
    FROM v1_team_schedules schedule
    WHERE schedule.state::text = 'SCHEDULED'
      AND schedule.rsvp_deadline_at > CURRENT_TIMESTAMP + (${leadSeconds}::int * INTERVAL '1 second')
      AND NOT EXISTS (
        SELECT 1 FROM v1_outbox_events reminder
        WHERE reminder.business_key = 'schedule:' || schedule.id || ':reminder:rsvp_deadline:'
          || to_char(schedule.rsvp_deadline_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
    ORDER BY schedule.rsvp_deadline_at, schedule.id
    LIMIT ${batchSize}::int
  `;
  for (const row of rsvpRows) await enqueueAutoRsvpReminder(tx, row.scheduleId, row.deadlineAt);

  const guestRows = await tx.$queryRaw<Array<{ scheduleId: string; closesAt: Date }>>`
    SELECT recruitment.schedule_id AS "scheduleId", recruitment.closes_at AS "closesAt"
    FROM v1_schedule_guest_recruitments recruitment
    INNER JOIN v1_team_schedules schedule ON schedule.id = recruitment.schedule_id
    WHERE recruitment.state::text = 'OPEN'
      AND schedule.state::text = 'SCHEDULED'
      AND recruitment.closes_at > CURRENT_TIMESTAMP + (${leadSeconds}::int * INTERVAL '1 second')
      AND NOT EXISTS (
        SELECT 1 FROM v1_outbox_events reminder
        WHERE reminder.business_key = 'schedule:' || recruitment.schedule_id || ':reminder:guest_recruitment_close:'
          || to_char(recruitment.closes_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
    ORDER BY recruitment.closes_at, recruitment.schedule_id
    LIMIT ${batchSize}::int
  `;
  for (const row of guestRows) await enqueueAutoGuestRecruitmentCloseReminder(tx, row.scheduleId, row.closesAt);

  return { rsvp: rsvpRows.length, guest: guestRows.length };
}
