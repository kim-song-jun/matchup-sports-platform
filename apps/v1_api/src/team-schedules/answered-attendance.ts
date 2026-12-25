import { V1AttendanceStatus, type Prisma } from '@prisma/client';

/**
 * 참석 투표는 참석·불참만 받는다(2026-12-24 사용자 확정). 예전 「미정」(MAYBE) 행은 지우지 않고
 * 어디서나 "아직 답하지 않음"으로 읽는다 — 응답을 읽는 쿼리는 이 조건을 건다.
 */
export const ANSWERED_ATTENDANCE = {
  status: { not: V1AttendanceStatus.MAYBE },
} satisfies Prisma.V1ScheduleAttendanceWhereInput;

export type AnsweredAttendanceStatus = Exclude<V1AttendanceStatus, 'MAYBE'>;

export function answeredStatus(status: V1AttendanceStatus | null | undefined): AnsweredAttendanceStatus | null {
  return status === undefined || status === null || status === V1AttendanceStatus.MAYBE ? null : status;
}
