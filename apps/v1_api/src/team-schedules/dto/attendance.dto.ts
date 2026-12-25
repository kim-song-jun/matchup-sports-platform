import { Type } from 'class-transformer';
import { IsIn, IsInt, Min } from 'class-validator';

// Decision #1 (frozen contract deviation, documented per user instruction): the shipped
// Prisma enum V1AttendanceStatus is canonical, not the contract's
// attending|not_attending|undecided prose. WAITLISTED is deliberately excluded here — it is
// server-derived only (see ScheduleAttendanceService) — and so is the retired MAYBE.
const CLIENT_SETTABLE_ATTENDANCE_STATUSES = ['GOING', 'NOT_GOING'] as const;
/** 대신 응답은 미응답으로 되돌릴 수도 있다. */
const PROXY_SETTABLE_ATTENDANCE_STATUSES = [...CLIENT_SETTABLE_ATTENDANCE_STATUSES, 'NO_RESPONSE'] as const;

export type ClientSettableAttendanceStatus = (typeof CLIENT_SETTABLE_ATTENDANCE_STATUSES)[number];
export type ProxySettableAttendanceStatus = (typeof PROXY_SETTABLE_ATTENDANCE_STATUSES)[number];

export class SetAttendanceDto {
  @IsIn(CLIENT_SETTABLE_ATTENDANCE_STATUSES)
  status!: ClientSettableAttendanceStatus;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;
}

export class SetProxyAttendanceDto {
  @IsIn(PROXY_SETTABLE_ATTENDANCE_STATUSES)
  status!: ProxySettableAttendanceStatus;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;
}
