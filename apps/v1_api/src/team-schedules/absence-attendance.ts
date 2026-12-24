import { Prisma, V1AttendanceSource, V1ScheduleState } from '@prisma/client';
import { writeAttendance } from './attendance-write';

type Tx = Prisma.TransactionClient;

/** 한 번에 맞추는 응답 수. 남은 것은 1분마다 도는 스캔(jobs/absence-attendance)이 이어서 한다. */
const BATCH_SIZE = 100;

/** 그 시각에 걸린 결장 기간. 여러 개가 겹치면 경기 명단 계산처럼 먼저 시작한 기간이 앞선다. */
export function findCoveringAbsence(tx: Tx, teamId: string, userId: string, at: Date) {
  return tx.v1TeamMemberUnavailability.findFirst({
    where: { teamId, userId, revokedAt: null, startsAt: { lte: at }, endsAt: { gt: at } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
}

/**
 * 결장 기간과 일정 응답을 맞춘다(2026-12-24 사용자 확정). 아직 시작하지 않은 일정만 본다.
 * - 기간에 걸렸는데 아직 반영되지 않은 일정: 자동 불참으로 바꾸고 원래 응답을 남겨 둔다.
 * - 결장이 취소됐거나 일정이 기간 밖으로 옮겨진 응답: 자동 불참이면 원래 응답으로 되돌린다.
 *   결장 중에 본인이 직접 다시 답한 응답은 그대로 둔다.
 *
 * 일정이 만들어지고 옮겨지는 곳이 대회·리그·매치·훈련으로 흩어져 있어, 곳곳에 훅을 심지 않고 어긋난 행을
 * 찾아 고친다 — 몇 번을 돌려도 결과가 같다. 팀을 이미 짠 자체전은 편성이 곧 명단이라 건드리지 않는다.
 *
 * `goingChanged` 는 참석(대기 포함)에서 불참으로 바뀐 응답 수, `goingChangedByAbsence` 는 그것을 결장 기간별로 센 것이다.
 */
export async function syncAbsenceAttendance(
  tx: Tx,
  scope: { teamId?: string; userId?: string } = {},
  now: Date = new Date(),
): Promise<{ goingChanged: number; goingChangedByAbsence: Map<string, number> }> {
  const only = Prisma.sql`
    ${scope.teamId === undefined ? Prisma.empty : Prisma.sql`AND s.team_id = ${scope.teamId}`}
    ${scope.userId === undefined ? Prisma.empty : Prisma.sql`AND m.user_id = ${scope.userId}`}
  `;
  const open = Prisma.sql`
    s.state = 'SCHEDULED'::"V1ScheduleState" AND s.start_at > ${now}
    AND NOT EXISTS (SELECT 1 FROM v1_team_internal_matches im WHERE im.schedule_id = s.id AND im.formed_at IS NOT NULL)
  `;
  const unbound = Prisma.sql`
    NOT EXISTS (
      SELECT 1 FROM v1_team_member_unavailabilities b
      WHERE b.id = a.absence_id AND b.revoked_at IS NULL AND b.starts_at <= s.start_at AND b.ends_at > s.start_at
    )
  `;
  const due = await tx.$queryRaw<Array<{ scheduleId: string; userId: string }>>`
    SELECT d.schedule_id AS "scheduleId", d.user_id AS "userId"
    FROM (
      SELECT s.id AS schedule_id, m.user_id, s.start_at
      FROM v1_team_member_unavailabilities u
      INNER JOIN v1_team_memberships m ON m.team_id = u.team_id AND m.user_id = u.user_id AND m.status = 'active'
      INNER JOIN v1_team_schedules s ON s.team_id = u.team_id AND s.start_at >= u.starts_at AND s.start_at < u.ends_at
      LEFT JOIN v1_schedule_attendance a ON a.schedule_id = s.id AND a.user_id = u.user_id
      WHERE u.revoked_at IS NULL AND u.ends_at > ${now} AND ${open} AND ${unbound}
        AND (s.visibility <> 'PRIVATE'::"V1ScheduleVisibility" OR m.role IN ('owner', 'manager'))
        ${only}
      UNION
      SELECT s.id, m.user_id, s.start_at
      FROM v1_schedule_attendance a
      INNER JOIN v1_team_schedules s ON s.id = a.schedule_id
      INNER JOIN v1_team_memberships m ON m.team_id = s.team_id AND m.user_id = a.user_id AND m.status = 'active'
      WHERE a.absence_id IS NOT NULL AND ${open} AND ${unbound}
        ${only}
    ) d
    ORDER BY d.start_at, d.schedule_id, d.user_id
    LIMIT ${BATCH_SIZE}::int
  `;

  let goingChanged = 0;
  const goingChangedByAbsence = new Map<string, number>();
  // 일정 행은 늘 id 순으로 잠근다 — 등록 요청과 스캔이 겹쳐도 서로 기다리다 멈추지 않는다.
  due.sort((a, b) => (a.scheduleId < b.scheduleId ? -1 : a.scheduleId > b.scheduleId ? 1 : 0));
  for (const { scheduleId, userId } of due) {
    await tx.$queryRaw`SELECT id FROM v1_team_schedules WHERE id = ${scheduleId} FOR UPDATE`;
    const schedule = await tx.v1TeamSchedule.findUnique({
      where: { id: scheduleId },
      select: { id: true, teamId: true, startAt: true, state: true, capacity: true },
    });
    if (schedule === null || schedule.state !== V1ScheduleState.SCHEDULED) continue;
    const existing = await tx.v1ScheduleAttendance.findUnique({ where: { scheduleId_userId: { scheduleId, userId } } });
    const covering = await findCoveringAbsence(tx, schedule.teamId, userId, schedule.startAt);
    const target = { teamId: schedule.teamId, schedule, userId, existing };

    if (covering !== null && existing?.absenceId == null) {
      if (existing?.status === 'GOING' || existing?.status === 'WAITLISTED') {
        goingChanged += 1;
        goingChangedByAbsence.set(covering.id, (goingChangedByAbsence.get(covering.id) ?? 0) + 1);
      }
      await writeAttendance(tx, {
        ...target,
        status: 'NOT_GOING',
        source: V1AttendanceSource.ABSENCE,
        absence: { id: covering.id, before: existing === null ? null : { status: existing.status, source: existing.source } },
      });
    } else if (existing === null) {
      continue;
    } else if (covering === null && existing.source === V1AttendanceSource.ABSENCE) {
      const before = existing.beforeAbsenceStatus;
      await writeAttendance(tx, {
        ...target,
        status: before === 'GOING' || before === 'WAITLISTED' ? 'GOING' : before === 'NOT_GOING' ? 'NOT_GOING' : 'NO_RESPONSE',
        source: existing.beforeAbsenceSource ?? V1AttendanceSource.SELF,
      });
    } else if (existing.absenceId !== (covering?.id ?? null)) {
      // 다른 결장 기간이 아직 걸려 있거나, 결장 중에 본인이 답한 응답이다 — 응답은 두고 연결만 옮긴다.
      await tx.v1ScheduleAttendance.update({ where: { id: existing.id }, data: { absenceId: covering?.id ?? null } });
    }
  }
  return { goingChanged, goingChangedByAbsence };
}
