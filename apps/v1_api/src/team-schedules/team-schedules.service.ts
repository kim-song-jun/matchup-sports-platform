import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, V1AttendanceSource, V1GuestRecruitmentState, V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { ANSWERED_ATTENDANCE } from './answered-attendance';
import { hiddenTeamMatchIds, operatorTeamIds, privateScheduleHiddenWhere } from './schedule-visibility';
import { canonicalGameCommandPayloadHash } from '../games/games.service';
import { PrismaService } from '../prisma/prisma.service';
import { placeColumnsFromFields, toPlaceView } from '../places/place-snapshot';
import { MyScheduleQueryDto } from './dto/my-schedule-query.dto';
import { CancelScheduleDto } from './dto/cancel-schedule.dto';
import { SetScheduleHiddenDto } from './dto/set-schedule-hidden.dto';
import { CompleteScheduleDto } from './dto/complete-schedule.dto';
import { CreateScheduleDto, ScheduleListQueryDto, UpdateScheduleDto } from './dto/team-schedule.dto';
import { enqueueAutoRsvpReminder } from './schedule-auto-reminders';
import { MATCH_SCHEDULE_DEFAULT_DURATION_MS } from './team-match-schedule';
export { createTeamMatchScheduleInTx } from './team-match-schedule';

const RESOURCE_TYPE = 'V1_TEAM_SCHEDULE';
const IDEMPOTENCY_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;

type Tx = Prisma.TransactionClient;

// 취소된 팀매치와 삭제·보류된 대회·리그 경기의 일정은 운영 이력으로만 남긴다. 일반 팀 일정의 취소 표시는 유지한다.
export async function visibleTeamMatchScheduleWhere(prisma: PrismaService, teamIds: string[]): Promise<Prisma.V1TeamScheduleWhereInput> {
  const hidden = await hiddenTeamMatchIds(prisma, teamIds);
  return hidden.length ? { OR: [{ teamMatchId: null }, { teamMatchId: { notIn: hidden } }] } : {};
}

/**
 * 내 일정 정렬 묶음. 「예정」은 둘로 나눈다 — 아직 안 끝난 일정은 가까운 순으로 먼저, 끝났는데 예정으로 남은 일정
 * (팀 매치·리그·대회 일정은 경기 결과가 상태를 정해 자동 완료되지 않는다)은 뒤로 보내 앞으로 올 일정을 밀어내지 않게 한다.
 * 완료·취소됨은 최근 순. `ended` 는 `endAt` 이 지났는지(없으면 가르지 않는다).
 */
const MY_SCHEDULE_GROUPS: ReadonlyArray<{ key: string; state: V1ScheduleState; order: 'asc' | 'desc'; ended?: boolean }> = [
  { key: 'SCHEDULED', state: V1ScheduleState.SCHEDULED, order: 'asc', ended: false },
  { key: 'SCHEDULED_PAST', state: V1ScheduleState.SCHEDULED, order: 'desc', ended: true },
  { key: 'COMPLETED', state: V1ScheduleState.COMPLETED, order: 'desc' },
  { key: 'CANCELLED', state: V1ScheduleState.CANCELLED, order: 'desc' },
];

/** `status` 필터가 읽는 묶음. 없으면 모든 묶음을 차례로 읽는다. `past` 는 끝났는데 아직 예정으로 남은 일정이다(경기는 결과 확정, 팀 직접 일정은 자동 완료를 기다린다). */
const MY_SCHEDULE_STATUS_GROUP: Record<NonNullable<MyScheduleQueryDto['status']>, string> = {
  scheduled: 'SCHEDULED',
  past: 'SCHEDULED_PAST',
  completed: 'COMPLETED',
  cancelled: 'CANCELLED',
};

/** 이 행이 속한 묶음. 쪽 사이에 시각이 흘러 경계의 행이 묶음을 옮기면 한 건이 다시 보일 수 있다(드물고 해가 없다). */
function myScheduleGroupKey(row: { state: V1ScheduleState; endAt: Date }, now: Date): string {
  if (row.state !== V1ScheduleState.SCHEDULED) return row.state;
  return row.endAt.getTime() > now.getTime() ? 'SCHEDULED' : 'SCHEDULED_PAST';
}

function myScheduleCursor(row: { id: string; state: V1ScheduleState; endAt: Date } | undefined, now: Date): string | null {
  return row === undefined ? null : `${myScheduleGroupKey(row, now)}:${row.id}`;
}

/** `<묶음>:<id>` → [묶음 키, id]. 묶음이 없는 옛 커서(`<id>`)는 첫 묶음의 id 로 본다. 모르는 묶음은 처음부터. */
function parseMyScheduleCursor(
  cursor: string | undefined,
  groups: ReadonlyArray<{ key: string }>,
): [string, string | null] {
  const first = groups[0]?.key ?? 'SCHEDULED';
  if (cursor === undefined || cursor === '') return [first, null];
  const colon = cursor.indexOf(':');
  if (colon < 0) return [first, cursor];
  const key = cursor.slice(0, colon);
  return groups.some((group) => group.key === key) ? [key, cursor.slice(colon + 1)] : [first, null];
}

/** 일정 생성·취소·시간 변경 알림(H1-schedule-*) outbox 종류 — 워커의 ScheduleReminderService 가 받아 팀원에게 쓴다. */
export const SCHEDULE_CREATED_NOTIFICATION_TYPE = 'SCHEDULE_CREATED_NOTIFICATION';
export const SCHEDULE_CANCELLED_NOTIFICATION_TYPE = 'SCHEDULE_CANCELLED_NOTIFICATION';
export const SCHEDULE_CHANGED_NOTIFICATION_TYPE = 'SCHEDULE_CHANGED_NOTIFICATION';

/** 같은 트랜잭션에 알림 outbox 행을 넣는다 — 일정이 롤백되면 알림도 없고, 커밋되면 워커가 반드시 보낸다. */
export async function enqueueScheduleNotice(
  tx: Tx,
  kind: 'created' | 'cancelled',
  scheduleId: string,
  actorUserId: string,
  extra: { internalMatchId?: string } = {},
): Promise<void> {
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `schedule:${scheduleId}:${kind}-notification`,
        aggregateType: RESOURCE_TYPE,
        aggregateId: scheduleId,
        type: kind === 'created' ? SCHEDULE_CREATED_NOTIFICATION_TYPE : SCHEDULE_CANCELLED_NOTIFICATION_TYPE,
        payload: { scheduleId, actorUserId, ...extra },
      },
    ],
    skipDuplicates: true,
  });
}

/** 연달아 고치는 동안 알림이 나가지 않게 늦춘다 — 마지막 수정만 알린다(앞선 행은 워커가 건너뛴다). */
const SCHEDULE_CHANGE_NOTICE_DELAY_MS = 60_000;

/** 장소 칸을 보냈고 이름이나 주소가 실제로 달라졌는지. */
export const isPlaceChanged = (
  previous: { placeName: string | null; placeAddress: string | null },
  next: { placeName: string | null; placeAddress: string | null } | undefined,
): boolean => next !== undefined && (next.placeName !== previous.placeName || next.placeAddress !== previous.placeAddress);

const sameInstant = (a: Date, b: Date): boolean => a.getTime() === b.getTime();

/** 워커가 이미 집었어도(PROCESSING) 알림이 아직 나갔다고 볼 수 없다 — 그 행을 건너뛰면 알린 적 없는 시각에서 출발하게 된다. */
export const SCHEDULE_CHANGE_UNSENT_STATUSES: Array<'PENDING' | 'RETRY' | 'PROCESSING'> = ['PENDING', 'RETRY', 'PROCESSING'];

/** 아직 안 나간 시간 변경 알림 행에 실린 「알리기 전 시각」. 형식이 맞지 않으면 null. */
function announcedPrevious(payload: unknown): { startAt: Date; endAt: Date; rsvpDeadlineAt?: Date | null } | null {
  const raw = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>;
  const startAt = typeof raw.previousStartAt === 'string' ? new Date(raw.previousStartAt) : null;
  const endAt = typeof raw.previousEndAt === 'string' ? new Date(raw.previousEndAt) : null;
  if (startAt === null || endAt === null || Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) return null;
  // 마감이 바뀐 행만 옛 마감을 싣는다(null = 마감 없음). 키가 없으면 그 행은 마감을 건드리지 않은 것이다.
  if (!('previousRsvpDeadlineAt' in raw)) return { startAt, endAt };
  if (raw.previousRsvpDeadlineAt === null) return { startAt, endAt, rsvpDeadlineAt: null };
  const deadline = typeof raw.previousRsvpDeadlineAt === 'string' ? new Date(raw.previousRsvpDeadlineAt) : null;
  if (deadline === null || Number.isNaN(deadline.getTime())) return null;
  return { startAt, endAt, rsvpDeadlineAt: deadline };
}

const sameNullableInstant = (a: Date | null, b: Date | null): boolean => (a === null || b === null ? a === b : sameInstant(a, b));

/**
 * 시작·종료 시각이나 응답 마감이 바뀐 수정만 알린다. 이미 끝난 일정으로 바뀌면 헛걸음이 생기지 않으니 보내지 않는다.
 * 키에 새 버전이 들어가 수정마다 한 건씩이고, 옛 시각은 워커가 일정 행에서 다시 읽을 수 없어 payload 에 싣는다.
 * 아직 안 나간 알림이 있으면 그 행의 옛 시각을 이어받아(A→B→C 는 A→C 한 건) 알리고, 처음 시각으로 되돌렸으면
 * 알릴 변화가 없어 행을 만들지 않는다. 앞선 행은 워커가 건너뛴다.
 */
export async function enqueueScheduleChangedNotice(
  tx: Tx,
  input: {
    scheduleId: string;
    actorUserId: string;
    version: number;
    previous: { startAt: Date; endAt: Date; rsvpDeadlineAt: Date | null };
    next: { startAt: Date; endAt: Date; rsvpDeadlineAt: Date | null };
    placeChanged?: boolean;
  },
): Promise<void> {
  const { previous, next } = input;
  if (
    !input.placeChanged &&
    sameInstant(previous.startAt, next.startAt) &&
    sameInstant(previous.endAt, next.endAt) &&
    sameNullableInstant(previous.rsvpDeadlineAt, next.rsvpDeadlineAt)
  ) {
    return;
  }
  if (next.endAt.getTime() <= Date.now()) return;
  const unsentRows = await tx.v1OutboxEvent.findMany({
    where: { aggregateId: input.scheduleId, type: SCHEDULE_CHANGED_NOTIFICATION_TYPE, status: { in: SCHEDULE_CHANGE_UNSENT_STATUSES } },
    orderBy: { createdAt: 'asc' },
    select: { payload: true },
  });
  const unsent = unsentRows[0] ?? null;
  // 앞선 행은 워커가 건너뛰니, 그중 하나라도 장소를 바꿨으면 이번 행이 이어받는다.
  const placeChanged = input.placeChanged === true || unsentRows.some((row) => (row.payload as { placeChanged?: unknown } | null)?.placeChanged === true);
  const unsentPrevious = unsent === null ? null : announcedPrevious(unsent.payload);
  // 앞선 행이 마감을 건드리지 않았으면 그 뒤로 마감은 그대로이니 지금 수정 전 마감이 곧 알리기 전 마감이다.
  const announced = {
    startAt: unsentPrevious?.startAt ?? previous.startAt,
    endAt: unsentPrevious?.endAt ?? previous.endAt,
    rsvpDeadlineAt: unsentPrevious === null || unsentPrevious.rsvpDeadlineAt === undefined ? previous.rsvpDeadlineAt : unsentPrevious.rsvpDeadlineAt,
  };
  const deadlineChanged = !sameNullableInstant(announced.rsvpDeadlineAt, next.rsvpDeadlineAt);
  if (!placeChanged && sameInstant(announced.startAt, next.startAt) && sameInstant(announced.endAt, next.endAt) && !deadlineChanged) return;
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `schedule:${input.scheduleId}:changed-notification:${input.version}`,
        aggregateType: RESOURCE_TYPE,
        aggregateId: input.scheduleId,
        type: SCHEDULE_CHANGED_NOTIFICATION_TYPE,
        payload: {
          scheduleId: input.scheduleId,
          actorUserId: input.actorUserId,
          version: input.version,
          previousStartAt: announced.startAt.toISOString(),
          previousEndAt: announced.endAt.toISOString(),
          startAt: next.startAt.toISOString(),
          endAt: next.endAt.toISOString(),
          ...(placeChanged ? { placeChanged } : {}),
          ...(deadlineChanged
            ? {
                previousRsvpDeadlineAt: announced.rsvpDeadlineAt === null ? null : announced.rsvpDeadlineAt.toISOString(),
                rsvpDeadlineAt: next.rsvpDeadlineAt === null ? null : next.rsvpDeadlineAt.toISOString(),
              }
            : {}),
        },
        availableAt: new Date(Date.now() + SCHEDULE_CHANGE_NOTICE_DELAY_MS),
      },
    ],
    skipDuplicates: true,
  });
}

/** 팀 내 경기가 만든 일정은 저장 종류가 EVENT 라, 「이벤트」에서는 빼고 「자체전」으로 고른다. */
/** 팀 내 경기를 지워 취소한 일정의 고정 사유. 경기 행이 사라진 뒤에도 자체전인지 이 값으로 가린다. */
export const INTERNAL_MATCH_CANCEL_REASON = '팀 내 경기가 취소됐어요';

// shortcut: 누가 이벤트를 취소하며 같은 문장을 직접 쓰면 자체전으로 본다. 문제가 되면 일정에 출처 컬럼을 둔다.
const orphanInternalWhere = {
  type: V1ScheduleType.EVENT,
  state: V1ScheduleState.CANCELLED,
  cancelReason: INTERNAL_MATCH_CANCEL_REASON,
} satisfies Prisma.V1TeamScheduleWhereInput;

function isInternalSchedule(row: { type: string; state: string; cancelReason?: string | null; internalMatch?: { id: string } | null }) {
  return Boolean(row.internalMatch) || (row.type === orphanInternalWhere.type && row.state === orphanInternalWhere.state && row.cancelReason === orphanInternalWhere.cancelReason);
}

function scheduleTypeWhere(type: V1ScheduleType | 'INTERNAL' | undefined): Prisma.V1TeamScheduleWhereInput {
  if (type === undefined) return {};
  if (type === 'INTERNAL') return { OR: [{ internalMatch: { isNot: null } }, orphanInternalWhere] };
  if (type !== V1ScheduleType.EVENT) return { type };
  // NOT 한 번으로 묶으면 cancelReason 이 null 인 취소 일정까지 빠진다(SQL NULL 비교).
  return {
    type,
    internalMatch: { is: null },
    OR: [{ state: { not: V1ScheduleState.CANCELLED } }, { cancelReason: null }, { cancelReason: { not: INTERNAL_MATCH_CANCEL_REASON } }],
  };
}

type LinkedMatch = { teamMatchId: string; tournamentId: string | null; leagueId: string | null };
type MatchProjection = { linkedMatch: LinkedMatch; confirmed: boolean };

/**
 * 매치 ↔ 팀일정 연동(레인 schedule). TeamMatchesService(create/approveApplication/cancel/update)와
 * GamesService(submitResultRevision의 결과확정 트랜잭션)가 같은 트랜잭션 안에서 호출하는 내부 전용
 * 진입점 — NestJS DI로 TeamSchedulesService를 주입받는 대신 games.service.ts가 이미 export하는
 * `canonicalGameCommandPayloadHash`와 동일하게 평범한 함수로 export한다. 이 파일의 클래스 메서드가
 * 갖는 상태(PrismaService 등)가 전혀 필요 없는 순수 tx 연산이라 DI가 불필요하고, GamesService를
 * `new GamesService(prisma, ...)`로 직접 생성하는 기존 통합테스트 26개·TeamMatchesService를 직접
 * 생성하는 테스트가 모두 이 함수 시그니처와 무관하게 그대로 컴파일된다(설계 문서는 모듈 DI wiring을
 * 제안했지만, 그 블라스트 반경을 확인한 뒤 이 파일 자체가 이미 쓰고 있는 평문 함수 컨벤션으로
 * 구현 방식만 바꿨다 — 동작·트랜잭션 경계·호출 시점은 설계 그대로).
 */

/**
 * TeamMatch 생성/신청 승인 시점에 "매치가 곧 팀일정"이라는 설계를 구현한다 — endAt이 없으면
 * (팀매치는 endAt이 optional) startAt+2시간을 기본값으로 쓴다(mock 4건 전부 정확히 2시간 창을
 * 쓰는 게 근거, team-matches.view-model.ts).
 */

/**
 * TeamMatch 수정(recruiting 단계에서만 허용)이 호스트 스케줄의 title/startAt/endAt을 같은
 * 트랜잭션 안에서 동기화한다. recruiting 단계에는 호스트 스케줄 1건만 존재하므로(상대팀 스케줄은
 * approveApplication에서만 생기고, 그 시점 이후 update()는 status!=='recruiting'로 막힌다)
 * `teamMatchId + state=SCHEDULED` 조건이 정확히 그 1건만 갱신한다.
 */
export async function syncTeamMatchScheduleInTx(
  tx: Tx,
  teamMatchId: string,
  title: string,
  startAt: Date,
  endAt: Date | null,
): Promise<void> {
  const resolvedEndAt = endAt ?? new Date(startAt.getTime() + MATCH_SCHEDULE_DEFAULT_DURATION_MS);
  await tx.v1TeamSchedule.updateMany({
    where: { teamMatchId, state: V1ScheduleState.SCHEDULED },
    data: { title, startAt, endAt: resolvedEndAt, version: { increment: 1 } },
  });
}

/**
 * syncLeagueFixtureWeekTitles 등 여러 경기의 팀 일정을 한 번에 맞춘다.
 * SCHEDULED 상태 일정만 일괄 조회한 뒤 `{ title, startAt, endAt }` 가 실제로 바뀐 행만
 * 동일 페이로드 묶음별로 updateMany 한다(N+1 조회·불필요한 version 증가 방지).
 */
export async function syncTeamMatchSchedulesBatchInTx(
  tx: Tx,
  entries: ReadonlyArray<{ teamMatchId: string; title: string; startAt: Date; endAt: Date | null }>,
): Promise<void> {
  if (entries.length === 0) return;
  const resolvedByMatchId = new Map(
    entries.map((entry) => [
      entry.teamMatchId,
      {
        title: entry.title,
        startAt: entry.startAt,
        endAt: entry.endAt ?? new Date(entry.startAt.getTime() + MATCH_SCHEDULE_DEFAULT_DURATION_MS),
      },
    ]),
  );
  const schedules = await tx.v1TeamSchedule.findMany({
    where: {
      teamMatchId: { in: [...resolvedByMatchId.keys()] },
      state: V1ScheduleState.SCHEDULED,
    },
    select: { id: true, teamMatchId: true, title: true, startAt: true, endAt: true },
  });
  if (schedules.length === 0) return;

  const groups = new Map<string, { title: string; startAt: Date; endAt: Date; scheduleIds: string[] }>();
  for (const schedule of schedules) {
    if (schedule.teamMatchId === null) continue;
    const target = resolvedByMatchId.get(schedule.teamMatchId);
    if (!target) continue;
    if (
      schedule.title === target.title &&
      schedule.startAt.getTime() === target.startAt.getTime() &&
      schedule.endAt.getTime() === target.endAt.getTime()
    ) {
      continue;
    }
    const key = `${target.startAt.getTime()}:${target.endAt.getTime()}:${target.title}`;
    const existingGroup = groups.get(key);
    if (existingGroup) {
      existingGroup.scheduleIds.push(schedule.id);
    } else {
      groups.set(key, {
        title: target.title,
        startAt: target.startAt,
        endAt: target.endAt,
        scheduleIds: [schedule.id],
      });
    }
  }

  for (const group of groups.values()) {
    await tx.v1TeamSchedule.updateMany({
      where: { id: { in: group.scheduleIds }, state: V1ScheduleState.SCHEDULED },
      data: {
        title: group.title,
        startAt: group.startAt,
        endAt: group.endAt,
        version: { increment: 1 },
      },
    });
  }
}

/**
 * TeamMatch 취소가 연결된 SCHEDULED 스케줄(호스트/상대 최대 2건)을 CANCELLED로 cascade한다.
 * TeamSchedulesService.cancel()이 하는 3단계(state+cancelReason+version 증가, 연결된 OPEN
 * guest-recruitment를 CLOSED로 닫기)를 그대로 복제한다 — row는 절대 삭제하지 않는다("never
 * deletes", docs/api/global-contract.md:15). guest-recruitment를 안 닫으면 complete()의 P1-3
 * fix(이 파일 위쪽 주석 참고)와 같은 버그 클래스가 재발한다.
 */
export async function cascadeCancelTeamMatchSchedulesInTx(
  tx: Tx,
  teamMatchId: string,
  cancelReason: string,
): Promise<void> {
  const schedules = await tx.v1TeamSchedule.findMany({
    where: { teamMatchId, state: V1ScheduleState.SCHEDULED },
    select: { id: true },
  });
  for (const schedule of schedules) {
    await tx.$executeRaw`
      UPDATE v1_team_schedules
      SET state = 'CANCELLED'::"V1ScheduleState",
          cancel_reason = ${cancelReason},
          version = version + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${schedule.id} AND state = 'SCHEDULED'::"V1ScheduleState"
    `;
    await tx.$executeRaw`
      UPDATE v1_schedule_guest_recruitments
      SET state = 'CLOSED'::"V1GuestRecruitmentState", version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE schedule_id = ${schedule.id} AND state = 'OPEN'::"V1GuestRecruitmentState"
    `;
  }
}

/**
 * 여러 팀매치의 SCHEDULED 팀 일정과 연결된 OPEN 용병 모집을 Prisma 배치로 취소·마감한다.
 * row 는 절대 삭제하지 않으며, raw SQL 없이 version 증가·updatedAt 갱신을 유지한다.
 */
export async function cascadeCancelTeamMatchSchedulesBatchInTx(
  tx: Tx,
  teamMatchIds: readonly string[],
  cancelReason: string,
): Promise<void> {
  if (teamMatchIds.length === 0) return;
  const schedules = await tx.v1TeamSchedule.findMany({
    where: { teamMatchId: { in: [...teamMatchIds] }, state: V1ScheduleState.SCHEDULED },
    select: { id: true },
  });
  if (schedules.length === 0) return;
  const scheduleIds = schedules.map((schedule) => schedule.id);
  await tx.v1TeamSchedule.updateMany({
    where: { id: { in: scheduleIds }, state: V1ScheduleState.SCHEDULED },
    data: { state: V1ScheduleState.CANCELLED, cancelReason, version: { increment: 1 } },
  });
  await tx.v1ScheduleGuestRecruitment.updateMany({
    where: { scheduleId: { in: scheduleIds }, state: V1GuestRecruitmentState.OPEN },
    data: { state: V1GuestRecruitmentState.CLOSED, version: { increment: 1 } },
  });
}

/**
 * games.service.ts의 submitResultRevision()이 TeamMatch를 completed로 전이하는 같은 트랜잭션
 * 안에서 호출한다 — 결과 제출이 팀 매치의 실질적 종료 시점이라는 근거(Task 16)를 그대로 이어받아,
 * TeamSchedulesService.complete()의 수동 경로가 요구하는 endAt 경과 가드를 이 시스템 cascade는
 * 우회한다(결과가 실제로 제출됐다는 사실 자체가 더 강한 증거). 매니저가 직접 누르는 수동 complete()
 * 액션의 가드는 그대로 유지된다.
 */
export async function cascadeCompleteTeamMatchSchedulesInTx(tx: Tx, teamMatchId: string): Promise<void> {
  const schedules = await tx.v1TeamSchedule.findMany({
    where: { teamMatchId, state: V1ScheduleState.SCHEDULED },
    select: { id: true },
  });
  for (const schedule of schedules) {
    await tx.$executeRaw`
      UPDATE v1_team_schedules
      SET state = 'COMPLETED'::"V1ScheduleState",
          version = version + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${schedule.id} AND state = 'SCHEDULED'::"V1ScheduleState"
    `;
    await tx.$executeRaw`
      UPDATE v1_schedule_guest_recruitments
      SET state = 'CLOSED'::"V1GuestRecruitmentState", version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE schedule_id = ${schedule.id} AND state = 'OPEN'::"V1GuestRecruitmentState"
    `;
  }
}

/**
 * Owns exactly the "schedule CRUD / versioned mutate / cancel / complete / reminder-trigger /
 * my-schedule" lane of Task 12 (team schedules). Sibling lanes — self-only RSVP and guest-recruitment — are
 * owned by ScheduleAttendanceService and GuestRecruitmentService respectively (see
 * team-schedules.module.ts for wiring; each lane has its own standalone controller so they never
 * collide on the same file).
 *
 * Uses an optimistic-version CAS + idempotency pattern: advisory-lock the idempotency scope,
 * replay-check, then mutate under a row lock inside the same transaction.
 */
@Injectable()
export class TeamSchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------------------------------
  // List / detail / my-schedule
  // ---------------------------------------------------------------------------------------

  async list(user: V1AuthUser | null, teamId: string, query: ScheduleListQueryDto) {
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, status: 'active', deletedAt: null },
      select: { id: true },
    });
    if (!team) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 팀이에요. 목록에서 다시 찾아 주세요.' });
    }

    const isMember = user ? await this.isActiveMember(teamId, user.id) : false;
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);

    const where: Prisma.V1TeamScheduleWhereInput = {
      AND: [
        await visibleTeamMatchScheduleWhere(this.prisma, [teamId]),
        // 비공개(PRIVATE) 일정은 팀장·매니저에게만 — 팀 밖은 아래에서 PUBLIC 만 남긴다.
        await privateScheduleHiddenWhere(this.prisma, isMember ? user?.id : null, [teamId]),
        scheduleTypeWhere(query.type),
      ],
      teamId,
      visibility: isMember ? undefined : V1ScheduleVisibility.PUBLIC,
      ...(query.state ? { state: query.state } : {}),
      ...(query.from || query.to
        ? {
            startAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    // `sections`: 첫 쪽은 안 끝난 예정 전부(가까운 순) 뒤에 지난 일정(최근 순), 커서는 지난 일정만 넘긴다.
    const sections = query.sort === 'sections';
    const now = new Date();
    const include = { attendance: { where: ANSWERED_ATTENDANCE, select: { status: true, userId: true } }, internalMatch: { select: { id: true } } } as const;
    // shortcut: 안 끝난 예정은 100건까지. 그보다 많이 잡는 팀이 생기면 이 묶음에도 커서를 둔다.
    const openRows = sections && !query.cursor
      ? await this.prisma.v1TeamSchedule.findMany({
          where: { AND: [where, { state: V1ScheduleState.SCHEDULED, endAt: { gt: now } }] },
          include,
          orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
          take: 100,
        })
      : [];
    const order = sections ? 'desc' : 'asc';
    const rows = await this.prisma.v1TeamSchedule.findMany({
      where: sections ? { AND: [where, { OR: [{ state: { not: V1ScheduleState.SCHEDULED } }, { endAt: { lte: now } }] }] } : where,
      include,
      orderBy: [{ startAt: order }, { id: order }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const pageRows = rows.slice(0, limit);
    const pageItems = [...openRows, ...pageRows];
    const hasNext = rows.length > limit;
    const matchProjectionByTeamMatchId = await this.loadMatchConfirmationMap(pageItems);
    const activeMemberUserIds = await this.activeMemberUserIds(teamId);

    // 팀 상세 일정 탭이 줄에서 바로 참석/불참을 받으려면 각 일정에 "내 응답"이 필요하다. 출석 행은 위 include 로
    // 이미 읽었으니 추가 조회 없이 본인 행만 고른다. `/me/schedules` 의 myAttendanceStatus 와 같은 정의이고,
    // 활성 팀원이 아니면(로그아웃·비회원의 공개 일정 조회) 항상 null 이다.
    const viewerId = isMember && user ? user.id : null;
    return {
      items: pageItems.map((row) => ({
        ...this.toSummary(row, matchProjectionByTeamMatchId, activeMemberUserIds),
        myAttendanceStatus: viewerId ? (row.attendance.find((a) => a.userId === viewerId)?.status ?? null) : null,
      })),
      nextCursor: hasNext ? pageRows.at(-1)?.id ?? null : null,
    };
  }

  async detail(user: V1AuthUser | null, teamId: string, scheduleId: string) {
    // P1-7 fix: this method previously queried the schedule with no team-active check at all
    // (unlike list(), just above, which already filters `status:'active', deletedAt:null`) — an
    // archived or soft-deleted team's schedule stayed readable (even anonymously, for a PUBLIC
    // one) through this endpoint. Mirror list()'s own gate, and the same NOT_FOUND_OR_ARCHIVED
    // code/message it already uses for an archived team, for consistency across both read paths.
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, status: 'active', deletedAt: null },
      select: { id: true },
    });
    if (!team) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 팀이에요. 목록에서 다시 찾아 주세요.' });
    }

    const schedule = await this.prisma.v1TeamSchedule.findFirst({
      where: { id: scheduleId, teamId, AND: [await visibleTeamMatchScheduleWhere(this.prisma, [teamId])] },
      include: {
        attendance: { where: ANSWERED_ATTENDANCE, include: { absence: { select: { startsAt: true, endsAt: true } } } },
        internalMatch: { select: { id: true } },
        guestRecruitment: { include: { applications: { select: { state: true } } } },
      },
    });
    if (!schedule) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 일정이에요. 목록에서 다시 찾아 주세요.' });
    }

    const isMember = user ? await this.isActiveMember(teamId, user.id) : false;
    if (schedule.visibility !== V1ScheduleVisibility.PUBLIC && !isMember) {
      // Existence-hiding: never 403 for a private schedule seen by a non-member/anonymous caller.
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 일정이에요. 목록에서 다시 찾아 주세요.' });
    }
    // 비공개(PRIVATE) 일정은 팀장·매니저만 — 일반 팀원에게도 있는지 드러내지 않는다.
    const isOperator = isMember && (await operatorTeamIds(this.prisma, user?.id, [teamId])).length > 0;
    if (schedule.visibility === V1ScheduleVisibility.PRIVATE && !isOperator) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 일정이에요. 목록에서 다시 찾아 주세요.' });
    }

    const myAttendance = user ? schedule.attendance.find((row) => row.userId === user.id) ?? null : null;

    // 원본 목업(preview.html "02 · 일정 상세와 참석 현황")은 매니저가 참석/미응답 명단을
    // 탭으로 필터링해 한 명씩 보는 화면으로 설계됐지만, 그동안 이 응답은 goingCount 등
    // 집계 숫자와 본인 행(myAttendance)만 내려줘 "누가 왔는지" 자체를 볼 방법이 없었다.
    // 비멤버/공개 열람자에게 팀원 실명 성격의 닉네임 목록을 노출하지 않도록
    // guestRecruitment의 MEMBERS 가시성 게이트와 동일하게 isMember로만 제한한다.
    // 정원 산정 일원화: 이 멤버십 조회를 isMember일 때만 하면 goingCount(아래 toSummary)가
    // active 멤버십으로 걸러지지 않는다 — 비멤버/공개 열람자에게도 goingCount는 여전히
    // 내려가므로(attendees만 null) 이 조회는 isMember 여부와 무관하게 항상 실행한다.
    const activeMembers = await this.prisma.v1TeamMembership.findMany({
      where: { teamId, status: 'active', user: { accountStatus: 'active' } },
      select: {
        userId: true,
        user: { select: { profile: { select: { nickname: true, profileImageUrl: true } } } },
      },
    });
    const activeMemberUserIds = new Set(activeMembers.map((m) => m.userId));

    const attendees = isMember
      ? (() => {
          const attendanceByUser = new Map(schedule.attendance.map((row) => [row.userId, row]));
          return activeMembers.map((membership) => {
            const row = attendanceByUser.get(membership.userId);
            return {
              userId: membership.userId,
              nickname: membership.user.profile?.nickname ?? '알 수 없음',
              profileImageUrl: membership.user.profile?.profileImageUrl ?? null,
              status: row?.status ?? ('NO_RESPONSE' as const),
              waitlistPosition: row?.waitlistPosition ?? null,
              // 결장 기간이라 자동으로 불참이 된 사람.
              absent: row?.source === V1AttendanceSource.ABSENCE,
              // 팀장·매니저가 대신 정한 응답과 그 버전 — 다시 바꿀 수 있는 사람에게만 알린다.
              ...(isOperator ? { proxied: row?.source === V1AttendanceSource.MANAGER, version: row?.version ?? 0 } : {}),
            };
          });
        })()
      : null;

    const recruitment = schedule.guestRecruitment;
    // W8-A fix: schedule detail must not leak a MEMBERS-only recruitment to a caller who could
    // not read it through the dedicated guest-recruitment endpoint (GuestRecruitmentService's own
    // rule: MEMBERS visibility requires active membership). Passing the parent schedule's
    // visibility check (above) is not sufficient — a PUBLIC schedule can still carry a MEMBERS
    // recruitment, so the child's own visibility must be re-checked here independently.
    const canSeeRecruitment = recruitment !== null && (isMember || recruitment.visibility === 'PUBLIC');
    const matchProjectionByTeamMatchId = await this.loadMatchConfirmationMap([schedule]);

    return {
      ...this.toSummary(schedule, matchProjectionByTeamMatchId, activeMemberUserIds),
      cancelledAt: schedule.state === V1ScheduleState.CANCELLED ? schedule.updatedAt : null,
      guestRecruitment:
        recruitment && canSeeRecruitment
          ? {
              id: recruitment.id,
              scheduleId: recruitment.scheduleId,
              slots: recruitment.slots,
              closesAt: recruitment.closesAt,
              note: recruitment.note,
              visibility: recruitment.visibility,
              state: recruitment.state,
              version: recruitment.version,
              applicantCount: recruitment.applications.filter((a) => a.state !== 'WITHDRAWN').length,
              approvedCount: recruitment.applications.filter((a) => a.state === 'APPROVED').length,
            }
          : null,
      myAttendance: myAttendance
        ? {
            status: myAttendance.status,
            version: myAttendance.version,
            waitlistPosition: myAttendance.waitlistPosition,
            // 자동 불참이거나, 결장 중인데 이 일정만 참석으로 바꿨을 때만 — 스스로 불참한 응답에는 붙이지 않는다.
            absence: myAttendance.source === V1AttendanceSource.ABSENCE || myAttendance.status !== 'NOT_GOING' ? myAttendance.absence : null,
          }
        : null,
      attendees,
    };
  }

  async mySchedule(user: V1AuthUser, query: MyScheduleQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    // P1-7 fix: previously filtered only on the membership row's own status, with no check on
    // the team itself — an archived/soft-deleted team's schedules stayed included in `/me/
    // schedule` for anyone whose (now-stale) membership row was still `active`. Scope to teams
    // that are themselves still active/non-deleted, same predicate list()/detail() use.
    const memberships = await this.prisma.v1TeamMembership.findMany({
      where: { userId: user.id, status: 'active', team: { status: 'active', deletedAt: null } },
      select: { teamId: true, role: true, team: { select: { name: true } } },
    });
    if (memberships.length === 0) {
      return { items: [], nextCursor: null };
    }
    const infoByTeam = new Map(memberships.map((m) => [m.teamId, { role: m.role, teamName: m.team.name }]));

    const where: Prisma.V1TeamScheduleWhereInput = {
      AND: [
        await visibleTeamMatchScheduleWhere(this.prisma, [...infoByTeam.keys()]),
        await privateScheduleHiddenWhere(this.prisma, user.id, [...infoByTeam.keys()]),
      ],
      teamId: { in: [...infoByTeam.keys()] },
      // 내 일정에는 다시 펼쳐 보는 자리가 없어 숨긴 일정을 아예 읽지 않는다.
      hiddenAt: null,
      ...(query.from || query.to
        ? {
            startAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    // 예정(안 끝난 것, 가까운 순) → 예정인데 끝난 것(최근 순) → 완료(최근 순) → 취소됨(최근 순). `status` 는 그중 한 묶음만 읽는다.
    // 한 줄 orderBy 로는 묶음을 못 만들어, 묶음마다 따로 읽어 limit 까지 채운다.
    // 커서는 `<묶음>:<id>` — 어느 묶음의 어디까지 읽었는지를 담는다(옛 커서 `<id>` 도 받는다).
    const now = new Date();
    const statusGroup = query.status === undefined ? undefined : MY_SCHEDULE_STATUS_GROUP[query.status];
    const groups = MY_SCHEDULE_GROUPS.filter((group) => statusGroup === undefined || group.key === statusGroup);
    const [cursorKey, cursorId] = parseMyScheduleCursor(query.cursor, groups);
    const firstGroup = Math.max(0, groups.findIndex((group) => group.key === cursorKey));
    const rows: Array<Prisma.V1TeamScheduleGetPayload<{ include: { attendance: { select: { userId: true; status: true } } } }>> = [];
    for (const group of groups.slice(firstGroup)) {
      const remaining = limit + 1 - rows.length;
      if (remaining <= 0) break;
      rows.push(
        ...(await this.prisma.v1TeamSchedule.findMany({
          where: { ...where, state: group.state, ...(group.ended === undefined ? {} : { endAt: group.ended ? { lte: now } : { gt: now } }) },
          // Full attendance list (not filtered to the caller) — toSummary()'s goingCount/
          // waitlistedCount must reflect the schedule's real totals, not just the caller's own row.
          include: { attendance: { where: ANSWERED_ATTENDANCE, select: { userId: true, status: true } }, internalMatch: { select: { id: true } } },
          orderBy: [{ startAt: group.order }, { id: group.order }],
          take: remaining,
          ...(cursorId !== null && group.key === cursorKey ? { cursor: { id: cursorId }, skip: 1 } : {}),
        })),
      );
    }
    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;
    const matchProjectionByTeamMatchId = await this.loadMatchConfirmationMap(pageItems);

    // 정원 산정 일원화: /me/schedule은 여러 팀에 걸쳐 있으므로 팀별 active 멤버십 집합을
    // 한 번에 모아 두고(N+1 방지), 각 스케줄이 속한 팀의 집합으로 goingCount를 걸러낸다.
    const teamIds = [...infoByTeam.keys()];
    const activeMembershipRows = await this.prisma.v1TeamMembership.findMany({
      where: { teamId: { in: teamIds }, status: 'active', user: { accountStatus: 'active' } },
      select: { teamId: true, userId: true },
    });
    const activeMemberUserIdsByTeam = new Map<string, Set<string>>();
    for (const m of activeMembershipRows) {
      const set = activeMemberUserIdsByTeam.get(m.teamId) ?? new Set<string>();
      set.add(m.userId);
      activeMemberUserIdsByTeam.set(m.teamId, set);
    }

    return {
      items: pageItems.map((row) => {
        const info = infoByTeam.get(row.teamId);
        const mine = row.attendance.find((a) => a.userId === user.id) ?? null;
        return {
          ...this.toSummary(row, matchProjectionByTeamMatchId, activeMemberUserIdsByTeam.get(row.teamId) ?? new Set()),
          teamId: row.teamId,
          teamName: info?.teamName ?? null,
          myRole: info?.role ?? null,
          myAttendanceStatus: mine?.status ?? null,
        };
      }),
      nextCursor: hasNext ? myScheduleCursor(pageItems.at(-1), now) : null,
    };
  }

  // ---------------------------------------------------------------------------------------
  // Create / update / cancel
  // ---------------------------------------------------------------------------------------

  async create(user: V1AuthUser, teamId: string, dto: CreateScheduleDto, idempotencyKey: string) {
    this.assertActiveAccount(user);
    // 매치 ↔ 팀일정 연동(레인 schedule): MATCH 타입 스케줄은 TeamMatchesService가 트랜잭션 안에서
    // createTeamMatchScheduleInTx()로만 만든다(생명주기: TeamMatch 생성/신청 승인 시점). 이 공개
    // API로 사용자가 MATCH 타입을 직접 만들 길을 열어두면 매니저가 실수로 두 번째 매치 스케줄을
    // 손으로 또 만들 수 있어 명시적으로 거부한다 — 프론트는 이미 생성 폼에서 MATCH를 뺐다
    // (team-schedules.view-model.ts 주석), 백엔드도 동일하게 조인다. 이전에 여기 있던
    // teamMatchId 소유권 검증(W7 fix)은 CreateScheduleDto에서 teamMatchId 필드 자체를 제거하며
    // 함께 정리했다 — 이제 이 필드로 도달할 수 있는 코드 경로가 아예 없다.
    if (dto.type === V1ScheduleType.MATCH) {
      throw new UnprocessableEntityException({
        code: 'SCHEDULE_MATCH_TYPE_SYSTEM_ONLY',
        message: '경기 일정은 팀매치에서 자동으로 만들어져서 직접 만들 수 없어요.',
      });
    }

    const payloadHash = canonicalGameCommandPayloadHash({ actorUserId: user.id, teamId, dto });

    return this.prisma.$transaction(async (tx) => {
      // P1-6 fix: this transaction previously used THREE mismatched scopes for what is supposed to
      // be one identity — the advisory lock passed the RESOURCE_TYPE constant string
      // ('V1_TEAM_SCHEDULE') as its resourceId (so the lock was identical for every team the same
      // actor+key ever created a schedule under — a global cross-team collision), the replay
      // lookup below used to drop resourceId from its where-clause entirely (an unordered
      // findFirst() across ALL of that actor's schedule creates, not just this team's, needing a
      // CP2 `createdAt`/`resourceId` tiebreak to pick a winner among however many such rows had
      // accumulated), and only the FINAL stored record used a real, but freshly-generated-every-
      // attempt, resourceId (the new schedule's own id) — so the DB's own composite unique index
      // could never actually deduplicate two creates sharing the same (actor, key): each attempt
      // wrote a brand-new row with a brand-new resourceId. Scoping this identity to `teamId` — a
      // value known before creation and stable across every attempt for the "same" logical create,
      // exactly like guest-recruitment.service.ts's createRecruitment() already scopes on
      // `scheduleId` — fixes all three at once: the lock now genuinely guards this exact (actor,
      // team, key) identity, the lookup can reuse the same generic checkReplay()/
      // storeIdempotency() helpers every other action in this file already uses (a single
      // findUnique against the composite unique index, which can only ever match zero or one row —
      // no tiebreak is needed or possible anymore), and the previously-possible cross-team
      // collision ("동일 actor/key가 모든 팀 create에서 전역 충돌") is gone: two different teams created
      // by the same actor under the same Idempotency-Key can never again replay or
      // payload-conflict against each other. The created schedule's own id is still returned to
      // the caller inside the response body — it simply no longer doubles as this record's
      // resourceId.
      await this.lockIdempotencyScope(tx, user.id, 'SCHEDULE_CREATE', teamId, idempotencyKey);
      const replay = await this.checkReplay(tx, user.id, 'SCHEDULE_CREATE', teamId, idempotencyKey, payloadHash);
      if (replay) return replay;

      await this.assertManageableTeam(tx, user, teamId);

      const startAt = new Date(dto.startAt);
      const endAt = new Date(dto.endAt);
      this.assertScheduleTimeRange(startAt, endAt);

      const created = await tx.v1TeamSchedule.create({
        data: {
          teamId,
          title: dto.title,
          type: dto.type,
          startAt,
          endAt,
          timezone: dto.timezone,
          capacity: dto.capacity ?? null,
          rsvpDeadlineAt: dto.rsvpDeadlineAt ? new Date(dto.rsvpDeadlineAt) : null,
          visibility: dto.visibility ?? V1ScheduleVisibility.TEAM,
          state: V1ScheduleState.SCHEDULED,
          version: 0,
          ...placeColumnsFromFields(dto),
        },
      });

      await enqueueScheduleNotice(tx, 'created', created.id, user.id);
      await enqueueAutoRsvpReminder(tx, created.id, created.rsvpDeadlineAt);

      const response = { ...this.toDetailJson(created), replayed: false };
      // P1-6 fix: resourceId is `teamId` (matching the lock/lookup above), not `created.id` — see
      // this method's own P1-6 comment above for why the created schedule's id must not double as
      // this record's identity scope.
      await this.storeIdempotency(tx, user.id, 'SCHEDULE_CREATE', teamId, idempotencyKey, payloadHash, 201, response);
      return response;
    });
  }

  async update(user: V1AuthUser, teamId: string, scheduleId: string, dto: UpdateScheduleDto, idempotencyKey: string) {
    this.assertActiveAccount(user);
    const payloadHash = canonicalGameCommandPayloadHash({ dto });

    return this.prisma.$transaction(async (tx) => {
      await this.lockIdempotencyScope(tx, user.id, 'SCHEDULE_UPDATE', scheduleId, idempotencyKey);
      const replay = await this.checkReplay(tx, user.id, 'SCHEDULE_UPDATE', scheduleId, idempotencyKey, payloadHash);
      if (replay) return replay;

      await this.assertManageableTeam(tx, user, teamId);
      const schedule = await this.lockSchedule(tx, teamId, scheduleId);
      await this.assertNotInternalMatchSchedule(tx, scheduleId);

      // P1-9 fix: version must be checked BEFORE the terminal-state check. Previously
      // SCHEDULE_TERMINAL was thrown first, so a stale expectedVersion against an
      // already-cancelled/completed schedule returned SCHEDULE_TERMINAL instead of
      // VERSION_CONFLICT — violating the CAS contract that a stale version is always
      // VERSION_CONFLICT regardless of what else has changed underneath it.
      if (schedule.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: '다른 곳에서 먼저 일정이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.',
          details: { expectedVersion: dto.expectedVersion, currentVersion: schedule.version },
        });
      }
      if (schedule.state !== V1ScheduleState.SCHEDULED) {
        throw new ConflictException({ code: 'SCHEDULE_TERMINAL', message: '이미 종료된 일정이에요. 새로고침한 뒤 확인해 주세요.' });
      }
      // 팀매치가 만든 일정은 종류가 경기와 묶여 있어 바꿀 수 없다.
      if (dto.type && schedule.type === V1ScheduleType.MATCH) {
        throw new UnprocessableEntityException({ code: 'SCHEDULE_MATCH_TYPE_SYSTEM_ONLY', message: '경기 일정은 종류를 바꿀 수 없어요.' });
      }

      const nextStartAt = dto.startAt ? new Date(dto.startAt) : schedule.startAt;
      const nextEndAt = dto.endAt ? new Date(dto.endAt) : schedule.endAt;
      this.assertScheduleTimeRange(nextStartAt, nextEndAt);

      // CP1 fix: dto.rsvpDeadlineAt has three meaningful states — `undefined` (field omitted,
      // preserve the existing value), `null` (explicitly cleared, must persist as SQL NULL, NOT
      // `new Date(null)` which silently corrupts the row to 1970-01-01), and a real date string
      // (parse it). The previous two-way `=== undefined` check conflated `null` with "a date
      // string", passing `null` straight into `new Date(...)`.
      const nextRsvpDeadlineAt =
        dto.rsvpDeadlineAt === undefined
          ? schedule.rsvpDeadlineAt
          : dto.rsvpDeadlineAt === null
            ? null
            : new Date(dto.rsvpDeadlineAt);

      const nextCapacity = dto.capacity === undefined ? schedule.capacity : dto.capacity;

      // P1-10 fix: this PATCH previously wrote a new `capacity` straight through with no regard
      // for the derived GOING/WAITLISTED queue it governs. Decreasing capacity below the current
      // GOING count left `goingCount > capacity` permanently — the exact invariant
      // attendance.service.ts's setMyAttendance enforces on every single RSVP write, silently
      // violated here instead. Increasing it (or removing the cap entirely) left newly-freed slots
      // stranded behind whoever was already WAITLISTED, who would sit there forever unless they
      // happened to resubmit an RSVP of their own. `goingCount` is read under the SAME schedule row
      // lock (lockSchedule, above) that attendance.service.ts's setMyAttendance relies on for its
      // own capacity/waitlist race-safety, so this can never race a concurrent RSVP write, and the
      // reject-check below runs BEFORE the schedule UPDATE so a would-be-invalid decrease never
      // partially mutates anything.
      let goingCountForCapacityChange: number | null = null;
      if (nextCapacity !== schedule.capacity) {
        // 정원 산정 일원화: 여기서 세는 GOING 수도 팀을 나가거나 추방된 멤버의 유령 행을
        // 제외해야 한다 — 안 그러면 매니저가 정원을 실제 참석 가능 인원(active 멤버십
        // 기준)에 맞게 줄이려 해도 유령 행 때문에 409로 거부된다. attendance.service.ts의
        // capacity 판정·toSummary()의 goingCount와 동일한 정의.
        const goingCountRows = await tx.$queryRaw<Array<{ count: bigint }>>`
          SELECT COUNT(*)::bigint AS count
          FROM v1_schedule_attendance a
          INNER JOIN v1_team_memberships m ON m.team_id = ${teamId} AND m.user_id = a.user_id AND m.status = 'active'
          INNER JOIN v1_users u ON u.id = a.user_id AND u.account_status = 'active'
          WHERE a.schedule_id = ${scheduleId} AND a.status = 'GOING'::"V1AttendanceStatus"
        `;
        goingCountForCapacityChange = Number(goingCountRows[0]?.count ?? 0);
        if (nextCapacity !== null && nextCapacity < goingCountForCapacityChange) {
          throw new ConflictException({
            code: 'SCHEDULE_CAPACITY_BELOW_GOING_COUNT',
            message: '이미 참석을 확정한 인원보다 정원을 적게 줄일 수 없어요.',
            details: { capacity: nextCapacity, goingCount: goingCountForCapacityChange },
          });
        }
      }

      const updated = await tx.$executeRaw`
        UPDATE v1_team_schedules
        SET title = ${dto.title ?? schedule.title},
            start_at = ${nextStartAt},
            end_at = ${nextEndAt},
            capacity = ${nextCapacity},
            rsvp_deadline_at = ${nextRsvpDeadlineAt},
            visibility = ${(dto.visibility ?? schedule.visibility)}::"V1ScheduleVisibility",
            type = ${(dto.type ?? schedule.type)}::"V1ScheduleType",
            version = version + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${scheduleId} AND version = ${dto.expectedVersion}
      `;
      if (updated !== 1) {
        throw new ConflictException({ code: 'VERSION_CONFLICT', message: '처리하는 사이 일정이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }
      const place = placeColumnsFromFields(dto);
      // 위 CAS UPDATE 가 행을 잠갔으니 같은 트랜잭션에서 장소 칸만 이어 쓴다.
      if (place) await tx.v1TeamSchedule.update({ where: { id: scheduleId }, data: place });
      await enqueueAutoRsvpReminder(tx, scheduleId, nextRsvpDeadlineAt);
      await enqueueScheduleChangedNotice(tx, {
        scheduleId,
        actorUserId: user.id,
        version: dto.expectedVersion + 1,
        previous: { startAt: schedule.startAt, endAt: schedule.endAt, rsvpDeadlineAt: schedule.rsvpDeadlineAt },
        next: { startAt: nextStartAt, endAt: nextEndAt, rsvpDeadlineAt: nextRsvpDeadlineAt },
        placeChanged: isPlaceChanged(schedule, place),
      });

      // P1-10 fix (continued): capacity genuinely changed and already passed the reject-check
      // above. Two sub-cases actually free slots and require promoting from the front of the
      // waitlist; a decrease that still fits every current GOING attendee frees nothing and leaves
      // the waitlist untouched (its relative order is still valid).
      if (goingCountForCapacityChange !== null) {
        if (nextCapacity === null) {
          // Design decision (undocumented in the frozen contract, per the review — "capacity를
          // 무제한으로 변경할 경우 waitlist 처리 정책 명시"): removing the cap entirely means nobody
          // should be left WAITLISTED on what is now an uncapped schedule, so every waitlisted row
          // is promoted.
          await tx.$executeRaw`
            UPDATE v1_schedule_attendance
            SET status = 'GOING'::"V1AttendanceStatus",
                waitlist_position = NULL,
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE schedule_id = ${scheduleId} AND status = 'WAITLISTED'::"V1AttendanceStatus"
          `;
        } else if (nextCapacity > goingCountForCapacityChange) {
          const freedSlots = nextCapacity - goingCountForCapacityChange;
          // Promote the front `freedSlots` WAITLISTED rows (lowest waitlistPosition first) to
          // GOING — mirrors attendance.service.ts's single-slot vacancy-promotion, generalized to
          // however many slots this capacity increase actually freed.
          await tx.$executeRaw`
            WITH promoted AS (
              SELECT id FROM v1_schedule_attendance
              WHERE schedule_id = ${scheduleId} AND status = 'WAITLISTED'::"V1AttendanceStatus"
              ORDER BY waitlist_position ASC
              LIMIT ${freedSlots}
            )
            UPDATE v1_schedule_attendance a
            SET status = 'GOING'::"V1AttendanceStatus",
                waitlist_position = NULL,
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP
            FROM promoted
            WHERE a.id = promoted.id
          `;
          // Compact the remaining WAITLISTED rows (whatever wasn't promoted above) down by exactly
          // `freedSlots`, keeping positions contiguous starting at 1 — same invariant
          // attendance.service.ts's own departure-compaction maintains.
          await tx.$executeRaw`
            UPDATE v1_schedule_attendance
            SET waitlist_position = waitlist_position - ${freedSlots},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE schedule_id = ${scheduleId} AND status = 'WAITLISTED'::"V1AttendanceStatus"
          `;
        }
      }

      const after = await tx.v1TeamSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
      // 매치 ↔ 팀일정 연동(레인 schedule): 이 PATCH가 MATCH 타입 스케줄(capacity/visibility 등)을
      // 건드릴 수도 있으므로, 응답의 matchConfirmed도 최신 상태로 계산해 돌려준다.
      const matchConfirmed =
        after.type === V1ScheduleType.MATCH && after.teamMatchId
          ? (
              await tx.v1TeamMatch.findUnique({
                where: { id: after.teamMatchId },
                select: { approvedApplicantTeamId: true },
              })
            )?.approvedApplicantTeamId != null
          : null;
      const response = { ...this.toDetailJson(after, matchConfirmed), replayed: false };
      await this.storeIdempotency(tx, user.id, 'SCHEDULE_UPDATE', scheduleId, idempotencyKey, payloadHash, 200, response);
      return response;
    });
  }

  async cancel(user: V1AuthUser, teamId: string, scheduleId: string, dto: CancelScheduleDto, idempotencyKey: string) {
    this.assertActiveAccount(user);
    const payloadHash = canonicalGameCommandPayloadHash({ dto });

    return this.prisma.$transaction(async (tx) => {
      await this.lockIdempotencyScope(tx, user.id, 'SCHEDULE_CANCEL', scheduleId, idempotencyKey);
      const replay = await this.checkReplay(tx, user.id, 'SCHEDULE_CANCEL', scheduleId, idempotencyKey, payloadHash);
      if (replay) return replay;

      await this.assertManageableTeam(tx, user, teamId);
      const schedule = await this.lockSchedule(tx, teamId, scheduleId);
      await this.assertNotInternalMatchSchedule(tx, scheduleId);

      // P1-9 fix: see update()'s identical fix above — version must be checked before terminal
      // state, so a stale expectedVersion against an already-terminal schedule still reports
      // VERSION_CONFLICT, never SCHEDULE_TERMINAL.
      if (schedule.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: '다른 곳에서 먼저 일정이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.',
          details: { expectedVersion: dto.expectedVersion, currentVersion: schedule.version },
        });
      }
      if (schedule.state !== V1ScheduleState.SCHEDULED) {
        throw new ConflictException({ code: 'SCHEDULE_TERMINAL', message: '이미 종료된 일정이에요. 새로고침한 뒤 확인해 주세요.' });
      }

      const updated = await tx.$executeRaw`
        UPDATE v1_team_schedules
        SET state = 'CANCELLED'::"V1ScheduleState",
            cancel_reason = ${dto.cancelReason},
            hidden_at = CASE WHEN ${dto.hide === true} THEN CURRENT_TIMESTAMP END,
            version = version + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${scheduleId} AND version = ${dto.expectedVersion}
      `;
      if (updated !== 1) {
        throw new ConflictException({ code: 'VERSION_CONFLICT', message: '처리하는 사이 일정이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }

      // Same transaction: close any attached OPEN guest-recruitment. Applications are never
      // mutated/deleted (see GuestRecruitmentService.updateRecruitment's identical note); reminder
      // outbox rows re-check schedule state on fire and no-op if already cancelled (see
      // ScheduleReminderService).
      await tx.$executeRaw`
        UPDATE v1_schedule_guest_recruitments
        SET state = 'CLOSED'::"V1GuestRecruitmentState", version = version + 1, updated_at = CURRENT_TIMESTAMP
        WHERE schedule_id = ${scheduleId} AND state = 'OPEN'::"V1GuestRecruitmentState"
      `;
      await enqueueScheduleNotice(tx, 'cancelled', scheduleId, user.id);

      const after = await tx.v1TeamSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
      const response = {
        state: 'cancelled' as const,
        version: after.version,
        cancelledAt: after.updatedAt,
        replayed: false,
      };
      await this.storeIdempotency(tx, user.id, 'SCHEDULE_CANCEL', scheduleId, idempotencyKey, payloadHash, 200, response);
      return response;
    });
  }

  /**
   * 취소된 일정을 팀 목록에서 숨기거나 다시 표시한다. 값을 그 상태로 맞추는 요청이라 다시 보내도 결과가 같아
   * 버전·멱등 키를 두지 않는다. `cancelledAt` 이 `updated_at` 에서 나오므로 그 값은 건드리지 않는다.
   */
  async setHidden(user: V1AuthUser, teamId: string, scheduleId: string, dto: SetScheduleHiddenDto) {
    this.assertActiveAccount(user);
    return this.prisma.$transaction(async (tx) => {
      await this.assertManageableTeam(tx, user, teamId);
      const schedule = await this.lockSchedule(tx, teamId, scheduleId);
      if (schedule.state !== V1ScheduleState.CANCELLED) {
        throw new ConflictException({ code: 'SCHEDULE_NOT_CANCELLED', message: '취소된 일정만 숨길 수 있어요.' });
      }
      await tx.$executeRaw`
        UPDATE v1_team_schedules
        SET hidden_at = CASE WHEN ${dto.hidden} THEN COALESCE(hidden_at, CURRENT_TIMESTAMP) END
        WHERE id = ${scheduleId}
      `;
      return { hidden: dto.hidden };
    });
  }

  /**
   * W10 fix: chosen resolution is "implement the transition" (not "make the state machine
   * honest" by dropping COMPLETED from the query filter), because the frozen contract
   * (docs/api/global-contract.md:59) literally lists `scheduled -> cancelled|completed` as the
   * only permitted transitions — completion is a contractual requirement, not an optional
   * extension. An explicit, versioned, idempotent mutation (mirroring cancel()'s CAS pattern)
   * was chosen over a persisted background worker because a worker would require new files
   * outside this lane's ownership (a cron/job composition root, per the separate
   * jobs/schedule-reminders lane) that cannot be wired up or verified from here. Team
   * owner/manager explicitly marks a schedule complete once its endAt has passed; this makes
   * COMPLETED reachable and terminal without requiring schema/migration changes, since
   * attendance.service.ts's existing `schedule.state !== 'SCHEDULED'` terminal check already
   * rejects mutations once this transition lands.
   */
  async complete(
    user: V1AuthUser,
    teamId: string,
    scheduleId: string,
    dto: CompleteScheduleDto,
    idempotencyKey: string,
  ) {
    this.assertActiveAccount(user);
    const payloadHash = canonicalGameCommandPayloadHash({ dto });

    return this.prisma.$transaction(async (tx) => {
      await this.lockIdempotencyScope(tx, user.id, 'SCHEDULE_COMPLETE', scheduleId, idempotencyKey);
      const replay = await this.checkReplay(tx, user.id, 'SCHEDULE_COMPLETE', scheduleId, idempotencyKey, payloadHash);
      if (replay) return replay;

      await this.assertManageableTeam(tx, user, teamId);
      const schedule = await this.lockSchedule(tx, teamId, scheduleId);

      // P1-9 fix: version must be checked before EITHER the terminal-state check or the
      // not-yet-ended time check. Previously both of those ran first, so a stale expectedVersion
      // against a schedule that either hadn't ended yet or was already terminal returned
      // SCHEDULE_NOT_YET_ENDED/SCHEDULE_TERMINAL instead of VERSION_CONFLICT.
      if (schedule.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: '다른 곳에서 먼저 일정이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.',
          details: { expectedVersion: dto.expectedVersion, currentVersion: schedule.version },
        });
      }
      if (schedule.state !== V1ScheduleState.SCHEDULED) {
        throw new ConflictException({ code: 'SCHEDULE_TERMINAL', message: '이미 종료된 일정이에요. 새로고침한 뒤 확인해 주세요.' });
      }
      if (schedule.endAt.getTime() > Date.now()) {
        throw new ConflictException({
          code: 'SCHEDULE_NOT_YET_ENDED',
          message: '종료 시각이 지난 뒤에 일정을 완료 처리할 수 있어요.',
        });
      }

      const updated = await tx.$executeRaw`
        UPDATE v1_team_schedules
        SET state = 'COMPLETED'::"V1ScheduleState",
            version = version + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ${scheduleId} AND version = ${dto.expectedVersion}
      `;
      if (updated !== 1) {
        throw new ConflictException({ code: 'VERSION_CONFLICT', message: '처리하는 사이 일정이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }

      // P1-3 fix: cancel() (above) closes any attached OPEN guest-recruitment in the same
      // transaction as the cancellation; complete() never had the equivalent statement, so a
      // schedule could reach COMPLETED while its recruitment stayed OPEN forever — new
      // applications were rejected (the parent's own terminal check), but GET still displayed an
      // OPEN recruitment, and a still-pending guest_recruitment_close outbox reminder had no
      // signal that its parent had ended (see the matching fix in schedule-reminder.service.ts's
      // guestRecruitmentCloseReminderHandler, which now also independently guards against this).
      await tx.$executeRaw`
        UPDATE v1_schedule_guest_recruitments
        SET state = 'CLOSED'::"V1GuestRecruitmentState", version = version + 1, updated_at = CURRENT_TIMESTAMP
        WHERE schedule_id = ${scheduleId} AND state = 'OPEN'::"V1GuestRecruitmentState"
      `;

      const after = await tx.v1TeamSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
      const response = {
        state: 'completed' as const,
        version: after.version,
        completedAt: after.updatedAt,
        replayed: false,
      };
      await this.storeIdempotency(tx, user.id, 'SCHEDULE_COMPLETE', scheduleId, idempotencyKey, payloadHash, 200, response);
      return response;
    });
  }

  // ---------------------------------------------------------------------------------------
  // Shared helpers
  // ---------------------------------------------------------------------------------------

  private toSummary(
    row: {
      id: string;
      title: string;
      type: string;
      startAt: Date;
      endAt: Date;
      timezone: string;
      capacity: number | null;
      rsvpDeadlineAt: Date | null;
      visibility: string;
      state: string;
      version: number;
      teamMatchId: string | null;
      placeName: string | null;
      placeAddress: string | null;
      placeLatitude: number | null;
      placeLongitude: number | null;
      placeProvider: string | null;
      placeProviderId: string | null;
      attendance?: Array<{ status: string; userId: string }>;
      cancelReason?: string | null;
      hiddenAt?: Date | null;
      internalMatch?: { id: string } | null;
    },
    matchProjectionByTeamMatchId: Map<string, MatchProjection> = new Map(),
    // 정원 산정 일원화 (M-F-team-schedule-attendance-orphan-cleanup fix): 팀을 나가거나
    // 추방된 멤버의 GOING/WAITLISTED 행은 v1_schedule_attendance에서 지워지지 않는다(이탈
    // 경로가 teams.service.ts·profile.service.ts·admin.service.ts 4곳으로 흩어져 있어 각
    // 경로에 정리 훅을 심으면 새 경로가 생길 때마다 또 빠뜨리기 쉽다). 대신 이 원시 행을
    // active 멤버십으로 걸러 셈으로써 detail()의 attendees 목록과 항상 같은 숫자를
    // 가리키게 한다 — 파라미터를 필수로 둬 새 호출부가 이 필터링을 빠뜨리면 컴파일이
    // 깨지게 한다.
    activeMemberUserIds: Set<string>,
  ) {
    const attendance = (row.attendance ?? []).filter((a) => activeMemberUserIds.has(a.userId));
    return {
      id: row.id,
      title: row.title,
      type: row.type,
      startAt: row.startAt,
      endAt: row.endAt,
      timezone: row.timezone,
      capacity: row.capacity,
      rsvpDeadlineAt: row.rsvpDeadlineAt,
      visibility: row.visibility,
      state: row.state,
      // 목록에서 빼는 일은 화면이 한다 — 「숨긴 취소 일정 보기」가 같은 응답을 쓴다.
      hidden: row.hiddenAt != null,
      version: row.version,
      teamMatchId: row.teamMatchId,
      internalMatchId: row.internalMatch?.id ?? null,
      isInternalMatch: isInternalSchedule(row),
      place: toPlaceView(row),
      linkedMatch:
        row.type === V1ScheduleType.MATCH && row.teamMatchId
          ? matchProjectionByTeamMatchId.get(row.teamMatchId)?.linkedMatch ?? null
          : null,
      // 매치 ↔ 팀일정 연동(레인 schedule): "가확정(상대팀 모집 중) vs 확정(상대팀 확정)"은 순수
      // 파생값이다 — V1ScheduleState는 건드리지 않고, type===MATCH일 때만 연결된 TeamMatch의
      // approvedApplicantTeamId 유무로 매 조회 시점마다 새로 계산한다(levelLabel이 FK에서 파생
      // 계산되는 것과 같은 원칙). MATCH가 아닌 스케줄은 이 개념 자체가 없으므로 항상 null.
      matchConfirmed:
        row.type === V1ScheduleType.MATCH && row.teamMatchId
          ? matchProjectionByTeamMatchId.get(row.teamMatchId)?.confirmed ?? null
          : null,
      goingCount: attendance.filter((a) => a.status === 'GOING').length,
      waitlistedCount: attendance.filter((a) => a.status === 'WAITLISTED').length,
      // 목록 줄도 취소 사유를 보인다. 상세를 볼 수 있는 사람과 목록에 이 행이 보이는 사람은 같다.
      cancelReason: row.cancelReason ?? null,
    };
  }

  private toDetailJson(
    row: {
      id: string;
      teamId: string;
      title: string;
      type: string;
      startAt: Date;
      endAt: Date;
      timezone: string;
      capacity: number | null;
      rsvpDeadlineAt: Date | null;
      visibility: string;
      state: string;
      version: number;
      teamMatchId: string | null;
      placeName: string | null;
      placeAddress: string | null;
      placeLatitude: number | null;
      placeLongitude: number | null;
      placeProvider: string | null;
      placeProviderId: string | null;
      cancelReason?: string | null;
      internalMatch?: { id: string } | null;
    },
    matchConfirmed: boolean | null = null,
  ) {
    return {
      id: row.id,
      teamId: row.teamId,
      title: row.title,
      type: row.type,
      startAt: row.startAt,
      endAt: row.endAt,
      timezone: row.timezone,
      capacity: row.capacity,
      rsvpDeadlineAt: row.rsvpDeadlineAt,
      visibility: row.visibility,
      state: row.state,
      version: row.version,
      teamMatchId: row.teamMatchId,
      internalMatchId: row.internalMatch?.id ?? null,
      isInternalMatch: isInternalSchedule(row),
      place: toPlaceView(row),
      matchConfirmed: row.type === V1ScheduleType.MATCH && row.teamMatchId ? matchConfirmed : null,
    };
  }

  /**
   * 매치 ↔ 팀일정 연동(레인 schedule): list()/detail()/mySchedule()이 페이지에 등장하는 MATCH 타입
   * 스케줄들의 teamMatchId를 배치 1회 조회해 확정 여부 맵을 만든다(N+1 방지 — computeRevealedTeamTrustBatch
   * 가 team-matches.service.ts에서 이미 쓰는 것과 같은 배치 패턴).
   */
  private async loadMatchConfirmationMap(
    rows: Array<{ type: string; teamMatchId: string | null }>,
  ): Promise<Map<string, MatchProjection>> {
    const teamMatchIds = [
      ...new Set(
        rows
          .filter((row): row is { type: string; teamMatchId: string } => row.type === V1ScheduleType.MATCH && row.teamMatchId !== null)
          .map((row) => row.teamMatchId),
      ),
    ];
    if (teamMatchIds.length === 0) return new Map();
    const matches = await this.prisma.v1TeamMatch.findMany({
      where: { id: { in: teamMatchIds }, deletedAt: null },
      select: {
        id: true,
        tournamentId: true,
        leagueId: true,
        approvedApplicantTeamId: true,
        tournamentDetails: { select: { tournamentId: true } },
        tournament: { select: { kind: true, deletedAt: true } },
        league: { select: { kind: true, deletedAt: true } },
        game: { select: { sourceType: true, teamMatchId: true } },
      },
    });
    const projection = new Map<string, MatchProjection>();
    for (const match of matches) {
      if (match.game?.sourceType !== 'TEAM_MATCH' || match.game.teamMatchId !== match.id) continue;
      const friendlyValid = match.tournamentId === null && match.leagueId === null && match.tournamentDetails === null;
      const tournamentValid =
        match.tournamentId !== null &&
        match.leagueId === null &&
        match.tournament?.deletedAt === null &&
        (match.tournament.kind === null || match.tournament.kind === 'regular_tournament') &&
        match.tournamentDetails?.tournamentId === match.tournamentId;
      const leagueValid =
        match.leagueId !== null &&
        match.tournamentId === match.leagueId &&
        match.league?.deletedAt === null &&
        match.league.kind === 'regular_league' &&
        match.tournamentDetails === null;
      if (!friendlyValid && !tournamentValid && !leagueValid) continue;
      const linkedMatch = {
        teamMatchId: match.id,
        tournamentId: match.tournamentId,
        leagueId: match.leagueId,
      };
      projection.set(match.id, {
        linkedMatch,
        confirmed: match.approvedApplicantTeamId !== null,
      });
    }
    return projection;
  }

  private async isActiveMember(teamId: string, userId: string): Promise<boolean> {
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: { teamId, userId, status: 'active' },
      select: { id: true },
    });
    return membership !== null;
  }

  // 정원 산정 일원화: toSummary()의 goingCount/waitlistedCount가 attendees 목록(위 detail())과
  // 같은 정의(active 멤버십 + 계정 active)를 쓰게 만드는 단일 소스.
  private async activeMemberUserIds(teamId: string): Promise<Set<string>> {
    const rows = await this.prisma.v1TeamMembership.findMany({
      where: { teamId, status: 'active', user: { accountStatus: 'active' } },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }

  /**
   * Visibility scope (decision #2, documented per user instruction): TEAM and MEMBERS both
   * resolve to "requires an active V1TeamMembership row on :teamId" today — this schema has no
   * broader team-follower concept, so the two levels collapse to the same check. The two-level
   * enum is preserved in the schema for future granularity.
   */
  /**
   * P1-8 fix: both reads here used to be plain (unlocked) Prisma queries. A plain SELECT takes no
   * row lock, so a *concurrent, already-committed* transaction revoking or demoting this exact
   * membership row could commit in the gap between this check returning and the schedule row
   * lock taken immediately afterward (lockSchedule, called right after this method returns from
   * every call site) — an already-permission-revoked actor's mutation could still land. Locking
   * both rows FOR SHARE — team first, then membership, matching the same order
   * GuestRecruitmentService.assertActiveManagerLocked uses — forces a concurrent revoke/demotion
   * to serialize against this read via Postgres's own MVCC lock wait, so the two can never
   * interleave. (The team `status`/`deletedAt` filter itself was already correct — P1-7's
   * archived-team gap was in detail()/mySchedule()/GuestRecruitmentService, not here.)
   */
  private async assertManageableTeam(tx: Tx, user: V1AuthUser, teamId: string): Promise<void> {
    const teamRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM v1_teams WHERE id = ${teamId} AND status = 'active' AND deleted_at IS NULL FOR SHARE
    `;
    if (teamRows.length === 0) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 팀이에요. 목록에서 다시 찾아 주세요.' });
    }
    const membershipRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM v1_team_memberships
      WHERE team_id = ${teamId} AND user_id = ${user.id} AND status = 'active' AND role IN ('owner', 'manager')
      FOR SHARE
    `;
    if (membershipRows.length === 0) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '팀장·매니저만 일정을 관리할 수 있어요.' });
    }
  }

  /**
   * 팀 내 경기(자체전) 참석 투표로 만든 일정은 자체전이 주인이다 — 여기서 시간을 바꾸거나 취소하면 자체전과 어긋난다.
   * 시각·마감은 팀 내 경기 화면에서 고치고, 없애려면 그 화면에서 투표를 지운다(일정은 취소로 바뀌고 알림이 간다).
   */
  private async assertNotInternalMatchSchedule(tx: Tx, scheduleId: string): Promise<void> {
    const linked = await tx.v1TeamInternalMatch.findUnique({ where: { scheduleId }, select: { id: true } });
    if (linked !== null) {
      throw new ConflictException({
        code: 'SCHEDULE_MANAGED_BY_INTERNAL_MATCH',
        message: '팀 내 경기에서 만든 일정이라 여기서는 바꿀 수 없어요. 팀 내 경기 화면에서 시간·응답 마감을 고치거나 투표를 지워 주세요.',
      });
    }
  }

  private async lockSchedule(tx: Tx, teamId: string, scheduleId: string) {
    const lock = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM v1_team_schedules WHERE id = ${scheduleId} AND team_id = ${teamId} FOR UPDATE
    `;
    if (lock.length === 0) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 일정이에요. 목록에서 다시 찾아 주세요.' });
    }
    return tx.v1TeamSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
  }

  private async lockIdempotencyScope(
    tx: Tx,
    userId: string,
    action: string,
    resourceId: string,
    idempotencyKey: string,
  ): Promise<void> {
    const scope = JSON.stringify([userId, action, RESOURCE_TYPE, resourceId, idempotencyKey]);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
  }

  private async checkReplay(
    tx: Tx,
    userId: string,
    action: string,
    resourceId: string,
    idempotencyKey: string,
    payloadHash: string,
  ): Promise<Record<string, unknown> | null> {
    const identity = {
      actorUserId: userId,
      action,
      resourceType: RESOURCE_TYPE,
      resourceId,
      idempotencyKey,
    };
    const existing = await tx.v1IdempotencyRecord.findUnique({
      where: { actorUserId_action_resourceType_resourceId_idempotencyKey: identity },
      select: { payloadHash: true, responseBody: true, expiresAt: true },
    });
    if (existing === null) {
      return null;
    }
    if (existing.expiresAt <= new Date()) {
      // W9 fix: an expired record was previously treated as "absent" here but never removed, so
      // storeIdempotency()'s later create() on this same composite unique key hit a P2002
      // constraint violation and rolled back the whole mutation. We hold the exact-scope
      // advisory lock (lockIdempotencyScope, called before this) for the remainder of this
      // transaction, so deleting the stale row here is race-safe: no concurrent caller can
      // recreate it before we do.
      await tx.v1IdempotencyRecord.delete({
        where: { actorUserId_action_resourceType_resourceId_idempotencyKey: identity },
      });
      return null;
    }
    if (existing.payloadHash !== payloadHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_PAYLOAD_CONFLICT',
        message: '같은 요청 키로 다른 내용을 이미 보냈어요. 새로고침한 뒤 다시 시도해 주세요.',
      });
    }
    return { ...(existing.responseBody as Prisma.JsonObject), replayed: true };
  }

  private async storeIdempotency(
    tx: Tx,
    userId: string,
    action: string,
    resourceId: string,
    idempotencyKey: string,
    payloadHash: string,
    responseStatus: number,
    response: unknown,
  ): Promise<void> {
    await tx.v1IdempotencyRecord.create({
      data: {
        actorUserId: userId,
        action,
        resourceType: RESOURCE_TYPE,
        resourceId,
        idempotencyKey,
        payloadHash,
        responseStatus,
        responseBody: JSON.parse(JSON.stringify(response)) as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + IDEMPOTENCY_RETENTION_MS),
      },
    });
  }

  private assertScheduleTimeRange(startAt: Date, endAt: Date): void {
    if (!(endAt.getTime() > startAt.getTime())) {
      throw new UnprocessableEntityException({
        code: 'SCHEDULE_INVALID_TIME_RANGE',
        message: '종료 시각은 시작 시각보다 늦어야 해요.',
      });
    }
  }

  private assertActiveAccount(user: V1AuthUser): void {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '지금 계정 상태에서는 일정을 바꿀 수 없어요.' });
    }
  }
}
