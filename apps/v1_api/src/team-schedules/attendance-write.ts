import { ConflictException } from '@nestjs/common';
import type { Prisma, V1AttendanceSource, V1AttendanceStatus, V1ScheduleAttendance } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export interface AttendanceWrite {
  readonly teamId: string;
  readonly schedule: { readonly id: string; readonly capacity: number | null };
  readonly userId: string;
  readonly existing: V1ScheduleAttendance | null;
  /** 미응답은 "행이 없음"이다. 정원이 찼으면 참석은 대기로 저장된다. */
  readonly status: 'GOING' | 'NOT_GOING' | 'NO_RESPONSE';
  readonly source: V1AttendanceSource;
  /** 이 응답이 걸린 결장 기간. 자동 불참이면 결장 전 응답도 함께 남긴다. */
  readonly absence?: {
    readonly id: string;
    readonly before?: { readonly status: V1AttendanceStatus; readonly source: V1AttendanceSource } | null;
  } | null;
}

export interface AttendanceWritten {
  readonly status: 'GOING' | 'NOT_GOING' | 'WAITLISTED' | 'NO_RESPONSE';
  readonly version: number;
  readonly waitlistPosition: number | null;
}

/**
 * 참석 행 하나를 쓰고 정원·대기 줄을 맞춘다. 본인·대리 응답과 결장 자동 불참이 모두 이 길로 쓴다.
 * **호출부가 일정 행을 FOR UPDATE 로 잠근 채 불러야 한다** — 아래 COUNT·MAX 는 그 잠금 덕에 경쟁이 없다.
 */
export async function writeAttendance(tx: Tx, write: AttendanceWrite): Promise<AttendanceWritten> {
  const { teamId, schedule, userId: targetUserId, existing, source } = write;
  const scheduleId = schedule.id;
  const absenceId = write.absence?.id ?? null;
  const beforeStatus = write.absence?.before?.status ?? null;
  const beforeSource = write.absence?.before?.source ?? null;
  const previousStatus = existing?.status ?? null;
  const previousWaitlistPosition = existing?.waitlistPosition ?? null;
  let nextStatus: AttendanceWritten['status'] = write.status;
  // Default to the row's current position; the branches below only ever narrow this
  // to `null` (leaving the waitlist) or a freshly computed tail position (newly
  // joining it) — see the WAITLISTED handling immediately after the capacity check.
  let waitlistPosition: number | null = previousWaitlistPosition;

  if (write.status === 'GOING' && schedule.capacity !== null) {
    // 정원 산정 일원화 (M-F-team-schedule-attendance-orphan-cleanup fix): 팀을 나가거나
    // 추방된 멤버의 GOING 행은 v1_schedule_attendance에서 지워지지 않는다 — 이탈 경로가
    // teams.service.ts(leaveTeam/removeMembership)·profile.service.ts(회원탈퇴)·
    // admin.service.ts(관리자 비활성화) 4곳으로 흩어져 있어 매 경로마다 정리 훅을 심으면
    // 새 경로가 생길 때마다 또 빠뜨리기 쉽다. 대신 "누가 정원을 차지하는가"를 active
    // 멤버십으로 정의해 원시 행은 그대로 두고(백필 불필요) 판정 시점에만 걸러낸다 — 이
    // 팀의 attendees 목록(team-schedules.service.ts detail())이 이미 쓰는 것과 동일한
    // 조건이라, 화면에 뜨는 참석자 수와 정원 판정이 항상 같은 정의를 쓰게 된다.
    const goingCountRows = await tx.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM v1_schedule_attendance a
      INNER JOIN v1_team_memberships m ON m.team_id = ${teamId} AND m.user_id = a.user_id AND m.status = 'active'
      INNER JOIN v1_users u ON u.id = a.user_id AND u.account_status = 'active'
      WHERE a.schedule_id = ${scheduleId} AND a.status = 'GOING'::"V1AttendanceStatus" AND a.user_id != ${targetUserId}
    `;
    const goingCount = Number(goingCountRows[0]?.count ?? 0);
    if (goingCount >= schedule.capacity) {
      nextStatus = 'WAITLISTED';
    }
  }

  if (nextStatus === 'WAITLISTED') {
    if (previousStatus !== 'WAITLISTED') {
      // Newly joining the waitlist. Assign the true tail position via
      // MAX(waitlist_position), never a COUNT() over rows (Task 12 review W6): a prior
      // waitlister who left without a still-pending compaction reaching them leaves a gap,
      // and a COUNT-based position collides with a later row's already-assigned position
      // (duplicate + out-of-order positions). This MAX() read is race-safe for the same
      // reason the capacity COUNT() above is: the schedule row is locked FOR UPDATE at the
      // top of this transaction, serializing every concurrent writer for this schedule.
      const tail = await tx.$queryRaw<{ maxPosition: number | null }[]>`
        SELECT MAX(waitlist_position) AS "maxPosition"
        FROM v1_schedule_attendance
        WHERE schedule_id = ${scheduleId} AND status = 'WAITLISTED'::"V1AttendanceStatus"
      `;
      waitlistPosition = Number(tail[0]?.maxPosition ?? 0) + 1;
    }
    // else: already WAITLISTED and still WAITLISTED (e.g. a repeat GOING request while the
    // schedule is still full) — preserve the existing position (already the default above)
    // instead of recomputing and potentially colliding with another row's position.
  } else {
    waitlistPosition = null;
  }

  let newVersion: number;
  if (nextStatus === 'NO_RESPONSE') {
    // 미응답은 "행이 없음"이다 — 마감 알림·집계가 모두 그렇게 읽는다. 위 일정 행 잠금이 다른 응답을 막고 있다.
    if (existing) await tx.v1ScheduleAttendance.delete({ where: { id: existing.id } });
    newVersion = 0;
  } else if (existing) {
    const updated = await tx.$executeRaw`
      UPDATE v1_schedule_attendance
      SET status = ${nextStatus}::"V1AttendanceStatus",
          waitlist_position = ${waitlistPosition},
          source = ${source}::"V1AttendanceSource",
          absence_id = ${absenceId},
          before_absence_status = ${beforeStatus}::"V1AttendanceStatus",
          before_absence_source = ${beforeSource}::"V1AttendanceSource",
          version = version + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${existing.id} AND version = ${existing.version}
    `;
    if (updated !== 1) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: '처리하는 사이 참석 여부가 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.',
      });
    }
    newVersion = existing.version + 1;
  } else {
    await tx.v1ScheduleAttendance.create({
      data: {
        scheduleId,
        userId: targetUserId,
        status: nextStatus,
        waitlistPosition,
        source,
        absenceId,
        beforeAbsenceStatus: beforeStatus,
        beforeAbsenceSource: beforeSource,
        version: 0,
      },
    });
    newVersion = 0;
  }

  // Waitlist compaction on departure (Task 12 review W6): whenever the caller's own row
  // LEAVES the waitlist — for any reason: switching to NOT_GOING/NO_RESPONSE while still
  // waitlisted, or taking an already-open GOING slot directly — every remaining WAITLISTED
  // row behind the departed position must shift down by one so positions stay contiguous
  // and unique. Without this, a later join computed a tail position from MAX() (or the old
  // COUNT()) against a queue with a hole in it and could collide with a position that was
  // never vacated. This is unconditional on capacity because a row can only be WAITLISTED
  // in the first place on a capacity-bounded schedule.
  if (previousStatus === 'WAITLISTED' && nextStatus !== 'WAITLISTED' && previousWaitlistPosition !== null) {
    // P1-1 fix: this UPDATE mutates OTHER users' rows (every WAITLISTED row behind the
    // departed position) without bumping their own `version`/`updated_at` — so two genuinely
    // different persisted states (pre- and post-compaction) shared the identical version
    // number. A client holding a stale, pre-compaction snapshot of its own row (same version,
    // different waitlistPosition) could submit that stale `expectedVersion` and have it
    // silently accepted as current, defeating the whole point of the optimistic-concurrency
    // token. Bumping version/updated_at here — exactly like every other mutation of this table
    // already does — makes a compacted row's version genuinely reflect that its persisted
    // state changed, so a caller's now-stale expectedVersion correctly 409s VERSION_CONFLICT.
    await tx.$executeRaw`
      UPDATE v1_schedule_attendance
      SET waitlist_position = waitlist_position - 1,
          version = version + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE schedule_id = ${scheduleId}
        AND status = 'WAITLISTED'::"V1AttendanceStatus"
        AND waitlist_position > ${previousWaitlistPosition}
    `;
  }

  // Waitlist promotion on vacancy (design extension beyond the literal frozen contract —
  // documented per user instruction #3, "pick the sensible option and document it"):
  // when the caller's own prior status transitions AWAY from GOING (to NOT_GOING/NO_RESPONSE) on
  // a capacity-bounded schedule, promote the lowest-waitlistPosition WAITLISTED row to
  // GOING and compact the remaining WAITLISTED positions down by one, so a freed slot is
  // never permanently stranded behind a waitlisted user.
  if (previousStatus === 'GOING' && nextStatus !== 'GOING' && schedule.capacity !== null) {
    // 승격 대상도 정원 산정과 **같은 정의**를 써야 한다: 위 goingCount 는 active
    // 멤버십으로 자리를 세는데, 승격만 맨 findFirst 로 고르면 이미 팀을 나갔거나
    // 추방된 사람(대기 행은 남아 있다)이 GOING 으로 올라와 자리를 차지한다 —
    // 그 사람은 정원 계산에서는 안 세어지므로 정원이 조용히 한 자리 새는 셈이고,
    // 정작 대기 중인 활성 멤버는 계속 밀린다. 이 배치가 고치려던 바로 그 결함이다.
    const nextInLineRows = await tx.$queryRaw<Array<{ id: string; waitlistPosition: number | null }>>`
      SELECT a.id, a.waitlist_position AS "waitlistPosition"
      FROM v1_schedule_attendance a
      INNER JOIN v1_team_memberships m ON m.team_id = ${teamId} AND m.user_id = a.user_id AND m.status = 'active'
      INNER JOIN v1_users u ON u.id = a.user_id AND u.account_status = 'active'
      WHERE a.schedule_id = ${scheduleId} AND a.status = 'WAITLISTED'::"V1AttendanceStatus"
      ORDER BY a.waitlist_position ASC
      LIMIT 1
    `;
    const nextInLine = nextInLineRows[0] ?? null;
    if (nextInLine) {
      await tx.v1ScheduleAttendance.update({
        where: { id: nextInLine.id },
        data: { status: 'GOING', waitlistPosition: null, version: { increment: 1 } },
      });
      // P1-1 fix: same defect as the departure-compaction UPDATE above, same fix — every
      // remaining WAITLISTED row shifted down by this promotion must also have its own
      // version/updated_at bumped, not just have its waitlist_position silently rewritten
      // underneath an unchanged version.
      await tx.$executeRaw`
        UPDATE v1_schedule_attendance
        SET waitlist_position = waitlist_position - 1,
            version = version + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE schedule_id = ${scheduleId}
          AND status = 'WAITLISTED'::"V1AttendanceStatus"
          AND waitlist_position > ${nextInLine.waitlistPosition}
      `;
    }
  }

  return { status: nextStatus, version: newVersion, waitlistPosition };
}
