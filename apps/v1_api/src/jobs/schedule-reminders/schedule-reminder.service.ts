import { Prisma } from '@prisma/client';
import type { GameOperationClaim, GameOperationHandler } from '../v1-game-operations-worker.service';
import { formatKstMonthDayTime, KST_OFFSET_MS } from '../../common/kst-datetime';
import { nightPushAllowed } from '../../common/quiet-hours';
import { NotificationsService, notificationCopyFor, notificationPersonName, type NotificationEventType } from '../../notifications/notifications.service';
import { WebPushService } from '../../notifications/web-push.service';
import { isScheduleOutsideLiveCompetition } from '../../common/competition/competition-visibility';
import { SCHEDULE_CHANGE_UNSENT_STATUSES } from '../../team-schedules/team-schedules.service';
import { scheduleTimeChangeText, type ScheduleTimeChange } from './schedule-time-change';

type LockedSchedule = {
  id: string;
  teamId: string;
  state: string;
  // Compared against the outbox payload's `expectedRsvpDeadlineAt` so a row whose deadline the
  // schedule has since moved past is a no-op.
  rsvpDeadlineAt: Date | null;
  /** 리마인더가 밤에 푸시를 보낼지 가리는 데 쓴다. */
  startAt?: Date | null;
  /** 비공개(PRIVATE) 일정은 팀장·매니저에게만 알린다. */
  visibility?: string;
};

type LockedRecruitment = {
  id: string;
  scheduleId: string;
  teamId: string;
  state: string;
  /** 알림이 만들어진 뒤 마감이 바뀌었는지 payload 의 `expectedRecruitmentClosesAt` 과 견주는 데 쓴다. */
  closesAt: Date;
  // P1-3 fix: needed so guestRecruitmentCloseReminderHandler can independently confirm the parent
  // schedule is still SCHEDULED — see that handler's own P1-3 comment.
  scheduleState: string;
  /** 밤 푸시 판정(`nightPushAllowed`)에 쓴다. */
  scheduleStartAt: Date;
  /** 비공개(PRIVATE) 일정이면 팀장·매니저에게만 알린다. */
  scheduleVisibility: string;
};

type GuestApplicationNotificationPayload = {
  teamId: string;
  scheduleId: string;
  displayName: string;
};

/** 일정 생성·취소·시간 변경 알림(H1-schedule-*) outbox 행의 payload — team-schedules.service.ts 가 같은 트랜잭션에서 넣는다. */
type ScheduleNoticePayload = { scheduleId: string; actorUserId: string };

/** 비교용 — null 은 null 로, 시각은 밀리초로. */
const instantOrNull = (value: Date | null): number | null => (value === null ? null : value.getTime());
type ScheduleChangePayload = ScheduleNoticePayload & ScheduleTimeChange & { version: number };

type ScheduleForNotice = {
  id: string;
  teamId: string;
  teamName: string;
  title: string;
  startAt: Date;
  endAt: Date;
  state: string;
  visibility: string;
  cancelReason: string | null;
  rsvpDeadlineAt: Date | null;
  placeName: string | null;
};

type ReminderEvent = {
  /** Compound "${teamId}:${scheduleId}" — matches NotificationsService's own targetId shape for these events. */
  targetId: string;
  deepLink: string | null;
  title: string;
  body: string;
};

/** 결장 기간은 KST 날짜 단위이고 끝 시각은 마지막 날 다음 0시다. */
function absencePeriodText(startsAt: Date, endsAt: Date): string {
  const day = (at: number) => {
    const kst = new Date(at + KST_OFFSET_MS);
    return `${kst.getUTCMonth() + 1}/${kst.getUTCDate()}`;
  };
  const [first, last] = [day(startsAt.getTime()), day(endsAt.getTime() - 1)];
  return first === last ? first : `${first} ~ ${last}`;
}

/** 문구·딥링크는 NotificationsService 의 표(notificationCopyFor)가 단일 소스다 — 여기서 복사하지 않는다. */
function scheduleNotice(type: NotificationEventType, teamId: string, scheduleId: string, vars?: Parameters<typeof notificationCopyFor>[3]): ReminderEvent {
  const targetId = `${teamId}:${scheduleId}`;
  const copy = notificationCopyFor(type, 'team', targetId, vars);
  return { targetId, deepLink: copy.deepLink, title: copy.title, body: copy.defaultBody };
}

// P1-4 fix: title only — the body embeds the applicant's displayName, so it is built per-call
// (see guestApplicationManagerNotificationHandler below) rather than as a static constant.
const GUEST_APPLICATION_RECEIVED_TITLE = '용병 신청이 도착했어요';

/**
 * Task 12 reminders lane — mirrors GameResultSubmittedEscalationService's shape (Task 9): each
 * handler locks the target row FOR UPDATE inside the worker's transaction, re-checks the current
 * state (no-op if the schedule was cancelled or the recruitment already closed since the reminder
 * was scheduled), then durably notifies every active team member (owner/manager/member).
 *
 * `new`'d in v1-game-operations-worker.main.ts after `app.get(NotificationsService)` resolves,
 * once WorkerNotificationsModule (the narrow, worker-only module declaring just
 * NotificationsService/WebPushService with a non-realtime REALTIME_NOTIFIER binding — see
 * worker-notifications.module.ts) is imported into V1GameOperationsWorkerModule.
 *
 * Fix (W1, durable-delivery defect — see review/git history): the constructor originally took
 * `NotificationsService` and each handler called `notifications.emitNotificationToMany(...)`, then
 * `await`ed it. But `emitNotificationToMany` is fire-and-forget BY DESIGN for the HTTP path — it
 * launches `createNotificationWithPrefCheck(...)` against `NotificationsService`'s own
 * `this.prisma` (a connection entirely separate from this worker's `tx`) without awaiting it, and
 * swallows every failure (its docblock: "Notification failures must NEVER propagate to the
 * caller's transaction or response"). Awaiting `emitNotificationToMany` therefore only awaited the
 * synchronous `for` loop that *kicks off* those detached promises, not their completion. The
 * result: the worker's transaction (and therefore the outbox row's COMPLETED transition) could
 * commit before any V1Notification row existed, or even if the detached create ultimately
 * rejected — silent data loss the outbox's retry mechanism could never see or correct.
 *
 * `deliverDurableReminder()` below fixes this by writing directly through `tx` — the SAME
 * transaction the worker uses to lock the source row and mark the outbox claim COMPLETED. If that
 * write throws, the error propagates out of the handler, the worker's `$transaction` rolls back
 * (no COMPLETED transition), and `V1GameOperationsWorkerService.fail()` puts the outbox row back
 * in RETRY. The `notifications: NotificationsService` constructor parameter is kept ONLY because
 * v1-game-operations-worker.main.ts (outside this lane's ownership) still constructs this class
 * with `new ScheduleReminderService(notifications)`; it is no longer used for persistence. The
 * `webPush` parameter is new and optional so that construction stays backward compatible until
 * main.ts is updated to also pass `app.get(WebPushService)` — see the deferred note this fix ships
 * with. Until that wiring lands, reminders are durably persisted and visible in-app but do not
 * additionally trigger a Web Push; that is a strictly better failure mode than before (no
 * notification silently lost) and never a regression relative to the last known-correct behavior.
 */
export class ScheduleReminderService {
  constructor(
    // Kept only for the un-owned main.ts call site's existing constructor arity — no longer used
    // for persistence; see class docblock.
    private readonly notifications: NotificationsService,
    private readonly webPush?: WebPushService,
  ) {}

  readonly rsvpDeadlineReminderHandler: GameOperationHandler = async (claim, tx) => {
    const scheduleId = this.scheduleId(claim.payload);
    const schedule = await this.lockSchedule(tx, scheduleId);
    if (schedule === null || schedule.state !== 'SCHEDULED') return;
    // 삭제·보류된 대회·리그 경기의 일정이면 응답 마감 알림을 보내지 않는다.
    if (await isScheduleOutsideLiveCompetition(tx, scheduleId)) return;

    // Each reminder row carries the deadline it was scheduled for (`expectedRsvpDeadlineAt`); a row
    // whose deadline the schedule has since moved past is stale and must not notify. `undefined`
    // (field absent) means no expectation was recorded, and the row is treated as current.
    const expectedRsvpDeadlineAt = this.expectedRsvpDeadlineAt(claim.payload);
    if (expectedRsvpDeadlineAt !== undefined) {
      const currentRsvpDeadlineAt = schedule.rsvpDeadlineAt === null ? null : schedule.rsvpDeadlineAt.toISOString();
      if (currentRsvpDeadlineAt !== expectedRsvpDeadlineAt) return;
    }

    // 이미 참석·미정·불참(대기 포함)으로 응답한 팀원은 뺀다 — 아직 응답하지 않은 사람에게만 간다.
    const recipients = await this.activeTeamMemberIds(tx, schedule.teamId, schedule.id, schedule.visibility === 'PRIVATE');
    if (recipients.length === 0) return;

    // 알림함에는 남기고 푸시만 낮 시간에 보낸다(밤에는 그 밤에 시작하는 일정일 때만).
    const push = nightPushAllowed(new Date(), schedule.startAt ?? null);
    await this.deliverDurableReminder(tx, claim, recipients, scheduleNotice('schedule_rsvp_deadline_reminder', schedule.teamId, schedule.id), push);
  };

  readonly guestRecruitmentCloseReminderHandler: GameOperationHandler = async (claim, tx) => {
    const scheduleId = this.scheduleId(claim.payload);
    await this.lockScheduleRow(tx, scheduleId);
    const recruitment = await this.lockRecruitment(tx, scheduleId);
    if (recruitment === null || recruitment.state !== 'OPEN') return;

    // P1-3 fix: this previously only checked the recruitment's own state. TeamSchedulesService's
    // cancel() AND complete() both now close an attached OPEN recruitment in the same transaction
    // as the schedule's own terminal transition (see each method's own P1-3 comment) — so in
    // practice a terminal schedule's recruitment should already be unreachable here. This check is
    // defense-in-depth against exactly the class of drift that fix closes: any other terminal
    // transition (present or future) that forgets to also close the child recruitment must not
    // let this handler notify managers about a "closing soon" recruitment on a schedule that has
    // already ended.
    if (recruitment.scheduleState !== 'SCHEDULED') return;
    if (await isScheduleOutsideLiveCompetition(tx, scheduleId)) return;

    // Same generation check as rsvpDeadlineReminderHandler above, keyed on the recruitment's own
    // closing time: a row whose closesAt the recruitment has since moved past is stale.
    const expectedClosesAt = this.expectedRecruitmentClosesAt(claim.payload);
    if (expectedClosesAt !== undefined && recruitment.closesAt.toISOString() !== expectedClosesAt) return;

    const recipients = await this.activeTeamMemberIds(tx, recruitment.teamId, undefined, recruitment.scheduleVisibility === 'PRIVATE');
    if (recipients.length === 0) return;

    await this.deliverDurableReminder(
      tx,
      claim,
      recipients,
      scheduleNotice('schedule_guest_recruitment_close_reminder', recruitment.teamId, recruitment.scheduleId),
      nightPushAllowed(new Date(), recruitment.scheduleStartAt),
    );
  };

  /**
   * P1-4 fix: guest-recruitment.service.ts's createApplication() used to notify managers via a
   * fire-and-forget `NotificationsService.emitToManyDeferred(...)` call kicked off from inside its
   * own `$transaction` callback but never awaited by it, with the recipient lookup running through
   * `this.prisma` (a separate connection from that transaction's `tx`). The notification's own
   * durability was entirely decoupled from the application-creation transaction's commit/rollback:
   * a commit failure after that detached work had already run could notify managers about an
   * application that was never actually persisted, and a process crash between commit and that
   * detached promise's execution could lose the notification forever with no retry path.
   * createApplication() now records a durable outbox row, in the SAME transaction as the
   * application insert, with business key `guest-application:{applicationId}:manager-notification`
   * — this handler claims and delivers it exactly like the two reminder handlers above, reusing
   * the identical durable-notification-write pattern (`deliverDurableReminder`).
   */
  readonly guestApplicationManagerNotificationHandler: GameOperationHandler = async (claim, tx) => {
    const payload = this.guestApplicationPayload(claim.payload);
    const recipients = await this.activeManagerIds(tx, payload.teamId);
    if (recipients.length === 0) return;

    // 용병 신청도 팀 사건 알림이라 밤에는 그 밤에 시작하는 일정일 때만 푸시한다(H1-night).
    const schedule = await tx.v1TeamSchedule.findUnique({ where: { id: payload.scheduleId }, select: { startAt: true } });
    await this.deliverDurableReminder(
      tx,
      claim,
      recipients,
      {
        targetId: `${payload.teamId}:${payload.scheduleId}`,
        deepLink: `/teams/${payload.teamId}/schedules/${payload.scheduleId}`,
        title: GUEST_APPLICATION_RECEIVED_TITLE,
        body: `"${payload.displayName}"님이 용병 모집에 신청했어요.`,
      },
      nightPushAllowed(new Date(), schedule?.startAt ?? null),
    );
  };

  /** 새 일정(H1-schedule-created): 만든 사람을 뺀 활성 멤버 전원. 워커가 받기 전에 취소됐으면 보내지 않는다. */
  readonly scheduleCreatedNotificationHandler: GameOperationHandler = async (claim, tx) => {
    const { scheduleId, actorUserId } = this.scheduleNoticePayload(claim.payload);
    const schedule = await this.loadScheduleForNotice(tx, scheduleId);
    if (schedule === null || schedule.state !== 'SCHEDULED') return;

    const recipients = (await this.activeTeamMemberIds(tx, schedule.teamId, undefined, schedule.visibility === 'PRIVATE')).filter((userId) => userId !== actorUserId);
    const { internalMatchId } = claim.payload as { internalMatchId?: unknown };
    await this.deliverScheduleNotice(
      tx, claim, 'team_schedule_created', schedule, recipients, undefined,
      typeof internalMatchId === 'string' ? internalMatchId : undefined,
    );
  };

  /** 일정 취소(H1-schedule-cancelled): 받는 사람은 {@link scheduleAudience} 다. */
  readonly scheduleCancelledNotificationHandler: GameOperationHandler = async (claim, tx) => {
    const { scheduleId, actorUserId } = this.scheduleNoticePayload(claim.payload);
    const schedule = await this.loadScheduleForNotice(tx, scheduleId);
    if (schedule === null || schedule.state !== 'CANCELLED') return;

    const recipients = await this.scheduleAudience(tx, schedule, actorUserId);
    await this.deliverScheduleNotice(tx, claim, 'team_schedule_cancelled', schedule, recipients);
  };

  /**
   * 일정 시간 변경. 받는 사람은 취소 알림과 같다. 워커가 받기 전에 취소됐거나 삭제·보류된 대회·리그 경기의
   * 일정이면 보내지 않는다. 연달아 고친 앞선 행은 건너뛴다 — 지금 일정 시각이 이 행의 새 시각과 다르거나(되돌림·
   * 추가 수정), 더 나중 수정의 행이 아직 안 나갔으면 그 행이 옛 시각을 이어받아 알린다.
   */
  readonly scheduleChangedNotificationHandler: GameOperationHandler = async (claim, tx) => {
    const change = this.scheduleChangePayload(claim.payload);
    await this.lockScheduleRow(tx, change.scheduleId);
    const schedule = await this.loadScheduleForNotice(tx, change.scheduleId);
    if (schedule === null || schedule.state !== 'SCHEDULED') return;
    if (schedule.startAt.getTime() !== change.startAt.getTime() || schedule.endAt.getTime() !== change.endAt.getTime()) return;
    // 마감이 바뀐 행이면 지금 마감도 이 행의 새 마감이어야 한다 — 그 뒤에 또 고쳤거나 되돌렸으면 건너뛴다.
    if (change.rsvpDeadline !== undefined && instantOrNull(schedule.rsvpDeadlineAt) !== instantOrNull(change.rsvpDeadline.next)) return;
    if (await this.hasLaterUnsentChange(tx, claim.type, change)) return;
    if (await isScheduleOutsideLiveCompetition(tx, schedule.id)) return;

    const recipients = await this.scheduleAudience(tx, schedule, change.actorUserId);
    await this.deliverScheduleNotice(tx, claim, 'team_schedule_changed', schedule, recipients, scheduleTimeChangeText(change, schedule.placeName));
  };

  private async hasLaterUnsentChange(tx: Prisma.TransactionClient, type: string, change: ScheduleChangePayload): Promise<boolean> {
    const unsent = await tx.v1OutboxEvent.findMany({
      where: { aggregateId: change.scheduleId, type, status: { in: SCHEDULE_CHANGE_UNSENT_STATUSES } },
      select: { payload: true },
    });
    return unsent.some((row) => {
      const version = (row.payload as { version?: unknown } | null)?.version;
      return typeof version === 'number' && version > change.version;
    });
  }

  /**
   * 일정 취소·시간 변경을 알릴 사람: '불참'이라고 답한 사람과 일정을 고친 본인을 뺀 활성 멤버 + 승인된 용병.
   * 용병(비멤버)은 공개 일정일 때만 넣는다 — 비공개 일정 상세는 비멤버에게 404 라 알림이 막다른 길이 된다.
   */
  private async scheduleAudience(tx: Prisma.TransactionClient, schedule: ScheduleForNotice, actorUserId: string): Promise<string[]> {
    const members = await this.activeTeamMemberIds(tx, schedule.teamId, undefined, schedule.visibility === 'PRIVATE');
    const declined = await tx.v1ScheduleAttendance.findMany({
      where: { scheduleId: schedule.id, status: 'NOT_GOING' },
      select: { userId: true },
    });
    const guests =
      schedule.visibility === 'PUBLIC'
        ? await tx.v1ScheduleGuestApplication.findMany({
            where: { state: 'APPROVED', recruitment: { scheduleId: schedule.id } },
            select: { userId: true },
          })
        : [];
    const activeGuests = guests.length === 0 ? [] : await tx.v1User.findMany({
      where: { id: { in: guests.map((guest) => guest.userId) }, accountStatus: 'active' },
      select: { id: true },
    });
    const excluded = new Set([actorUserId, ...declined.map((row) => row.userId)]);
    return [...new Set([...members, ...activeGuests.map((guest) => guest.id)])].filter((userId) => !excluded.has(userId));
  }

  /**
   * 결장 등록 알림. 참석으로 답한 일정이 불참으로 바뀌었으면 본인에게 한 번, 그 기간의 매치에 이미 낸 참석명단에
   * 그 선수가 있으면 팀장·매니저에게 한 번 — 낸 명단은 자동으로 고치지 않는다(2026-12-24 사용자 확정).
   */
  readonly absenceRegisteredNotificationHandler: GameOperationHandler = async (claim, tx) => {
    const { unavailabilityId, goingChanged } = claim.payload as { unavailabilityId: string; goingChanged: number };
    const absence = await tx.v1TeamMemberUnavailability.findUnique({
      where: { id: unavailabilityId },
      select: {
        teamId: true, userId: true, startsAt: true, endsAt: true, revokedAt: true,
        team: { select: { name: true } },
        user: { select: { profile: { select: { nickname: true, displayName: true } } } },
      },
    });
    if (absence === null || absence.revokedAt !== null) return;
    const { teamId, userId } = absence;
    const vars = { team: absence.team.name, when: absencePeriodText(absence.startsAt, absence.endsAt) };
    const now = new Date();
    const push = nightPushAllowed(now, absence.startsAt);

    if (goingChanged > 0) {
      const copy = notificationCopyFor('team_absence_attendance_changed', 'team', teamId, { ...vars, count: String(goingChanged) });
      await this.deliverDurableReminder(
        tx, claim, [userId],
        { targetId: teamId, deepLink: `/teams/${teamId}/schedules`, title: copy.title, body: copy.defaultBody },
        push,
      );
    }

    const matches = await tx.v1TeamMatch.findMany({
      where: {
        OR: [{ hostTeamId: teamId }, { approvedApplicantTeamId: teamId }],
        status: 'matched', deletedAt: null, leagueId: null, tournamentId: null,
        startAt: { gte: absence.startsAt > now ? absence.startsAt : now, lt: absence.endsAt },
      },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        game: { select: { sides: { where: { teamId }, select: { id: true } }, lineups: { where: { invalidatedAt: null }, orderBy: { revision: 'desc' }, select: { id: true, sideId: true, state: true } } } },
      },
    });
    const submitted = matches.flatMap((match) => {
      const side = match.game?.sides[0];
      const lineup = match.game?.lineups.find((row) => row.sideId === side?.id);
      return lineup === undefined || lineup.state === 'DRAFT' ? [] : [{ matchId: match.id, lineupId: lineup.id }];
    });
    if (submitted.length === 0) return;
    const listed = await tx.v1GameParticipant.findMany({
      where: { userId, lineupId: { in: submitted.map((row) => row.lineupId) } },
      select: { lineupId: true },
    });
    const listedIds = new Set(listed.map((row) => row.lineupId));
    const affected = submitted.filter((row) => listedIds.has(row.lineupId));
    if (affected.length === 0) return;
    const managers = (await this.activeManagerIds(tx, teamId)).filter((id) => id !== userId);
    if (managers.length === 0) return;
    const copy = notificationCopyFor('team_absence_lineup_notice', 'team', teamId, {
      ...vars, name: notificationPersonName(absence.user.profile), count: String(affected.length),
    });
    await this.deliverDurableReminder(
      tx, claim, managers,
      { targetId: teamId, deepLink: `/team-matches/${affected[0].matchId}/lineup`, title: copy.title, body: copy.defaultBody },
      push,
    );
  };

  private async deliverScheduleNotice(
    tx: Prisma.TransactionClient,
    claim: GameOperationClaim,
    type: 'team_schedule_created' | 'team_schedule_cancelled' | 'team_schedule_changed',
    schedule: ScheduleForNotice,
    recipients: string[],
    /** `team_schedule_changed` 의 `{when}`(옛 → 새 시각). 나머지는 일정 시작 시각을 쓴다. */
    changeText?: string,
    /** 투표 없이 바로 짠 팀 내 경기의 등록 알림 — 참석을 묻지 않고 편성 화면으로 보낸다. */
    directMatchId?: string,
  ): Promise<void> {
    if (recipients.length === 0) return;
    const when = changeText ?? formatKstMonthDayTime(schedule.startAt);
    const vars = type === 'team_schedule_cancelled'
      ? { team: schedule.teamName, title: schedule.title, when, reason: schedule.cancelReason ?? undefined }
      : { team: schedule.teamName, title: schedule.title, when };
    const event = scheduleNotice(type, schedule.teamId, schedule.id, vars);
    if (directMatchId !== undefined) {
      event.title = '팀 내 경기 일정이 추가됐어요';
      event.body = `"${schedule.teamName}" · ${when}. 팀 편성을 확인해 주세요.`;
      event.deepLink = `/teams/${schedule.teamId}/internal-matches/${directMatchId}`;
    }
    // 응답이 마감된 일정(팀을 짠 팀 내 경기 포함)에는 참석을 다시 확인해 달라고 하지 않는다.
    if (type === 'team_schedule_changed' && schedule.rsvpDeadlineAt !== null && schedule.rsvpDeadlineAt.getTime() <= Date.now()) {
      event.body = event.body.replace(' 참석 여부를 다시 확인해 주세요.', '');
    }
    await this.deliverDurableReminder(tx, claim, recipients, event, nightPushAllowed(new Date(), schedule.startAt));
  }

  private async loadScheduleForNotice(tx: Prisma.TransactionClient, scheduleId: string): Promise<ScheduleForNotice | null> {
    const schedule = await tx.v1TeamSchedule.findUnique({
      where: { id: scheduleId },
      select: { id: true, teamId: true, title: true, startAt: true, endAt: true, state: true, visibility: true, cancelReason: true, rsvpDeadlineAt: true, placeName: true },
    });
    if (schedule === null) return null;
    const team = await tx.v1Team.findUnique({ where: { id: schedule.teamId }, select: { name: true } });
    return team === null ? null : { ...schedule, teamName: team.name };
  }

  /**
   * Durable delivery for a reminder claim. Everything up to and including the
   * `tx.v1Notification.createManyAndReturn` call happens inside the caller's transaction (`tx`):
   *
   *   1. Read each recipient's `teamEnabled` preference through `tx` (defaulting to enabled when
   *      no preference row exists — mirrors NotificationsService.createNotificationWithPrefCheck).
   *   2. Create one V1Notification row per enabled recipient through `tx`, with `businessKey`
   *      `${outboxId}:${recipientUserId}` so re-processing the SAME outbox claim (crash + retry,
   *      or any future re-delivery bug) can never produce more than one row per recipient —
   *      `skipDuplicates` absorbs only that exact collision; every other failure (connection loss,
   *      constraint violation, etc.) still throws and propagates.
   *
   * Only once that create has been awaited successfully (i.e. the notification is durable within
   * this transaction) does step 3 best-effort a Web Push per recipient — caught locally so a push
   * failure can never fail the job or roll back the already-durable notification row, and
   * structurally incapable of running before step 2 succeeds.
   *
   * P0-3 fix: Web Push is, and remains, a best-effort/at-least-once channel by design — matching
   * `NotificationsService.createNotificationWithPrefCheck`'s identical fire-and-forget
   * `sendToUser(...).catch(...)` call for the HTTP path, and `WebPushService`'s own documented
   * policy (a push failure must never fail the notification flow; failures land in
   * `V1WebPushFailureLog` for ops visibility instead of an automatic retry — see Task 76's ops
   * dashboard). That is an accepted, system-wide tradeoff, not a defect on its own. The genuine,
   * fixable-without-a-schema-change defect the review found is narrower: because the OUTBOX
   * WORKER (unlike the single-shot HTTP path) retries a claim whose transaction failed to commit
   * fully, a forced reprocess of the SAME outbox claim previously re-sent a Web Push to every
   * recipient every single retry, even though `skipDuplicates` correctly kept the durable
   * `V1Notification` row to exactly one per recipient — the DB row was exactly-once, the push was
   * not even "at-least-once" in the intended sense, it was "once per retry". Pushing only to the
   * rows `createManyAndReturn` reports as inserted by *this* invocation closes that gap: a forced
   * re-delivery (or a concurrent worker that inserted first) never re-pushes. A true delivery
   * ledger with per-recipient retry (the review's suggested `(outboxId, recipientUserId, channel)
   * UNIQUE` table) would still be needed to make an individual failed push retryable — that
   * requires a migration and is out of scope here (HARD CONSTRAINTS forbid schema changes); see
   * the Task 12 review response for that residual, explicitly-scoped gap.
   *
   * **afterCommit boundary (2026-08-27 audit 41/44):** step 3's Web Push used to fire directly
   * inside `tx`'s scope, same as the other three notification sites this audit flagged. That is
   * exactly the "genuinely fixable" bug the P0-3 note above already diagnoses — a *duplicate*
   * push on retry — but it has a second, sharper failure mode: if anything AFTER this call
   * throws (the caller handler keeps running after `deliverDurableReminder` returns, and the
   * worker's own `completeWith` CAS can still fail), the whole `$transaction` this call is
   * nested in rolls back — the just-created V1Notification rows disappear, but the push already
   * left the process and cannot be recalled. The fix moves the send into `claim.afterCommit`
   * (the pattern `identity-link-expiry.service.ts` established) so it only actually fires once
   * the worker's transaction has durably committed. `claim` replaces the old bare `outboxId`
   * string parameter — `businessKeyFor` below reads `claim.id`, which is the same value
   * `outboxId` always was.
   */
  private async deliverDurableReminder(
    tx: Prisma.TransactionClient,
    claim: GameOperationClaim,
    recipients: string[],
    event: ReminderEvent,
    push: boolean,
  ): Promise<void> {
    const preferences = await tx.v1NotificationPreference.findMany({
      where: { userId: { in: recipients } },
      select: { userId: true, teamEnabled: true },
    });
    const teamEnabledByUser = new Map(preferences.map((p) => [p.userId, p.teamEnabled] as const));
    const enabledRecipients = recipients.filter((userId) => teamEnabledByUser.get(userId) !== false);
    if (enabledRecipients.length === 0) return;

    const businessKeyFor = (userId: string): string => `${claim.id}:${userId}`;
    // Only rows this insert actually created are pushed: a key that already exists (a retry, or a
    // concurrent worker) is skipped, and the push link names the stored row (`nid`).
    const inserted = await tx.v1Notification.createManyAndReturn({
      data: enabledRecipients.map((userId) => ({
        recipientUserId: userId,
        targetType: 'team',
        targetId: event.targetId,
        title: event.title,
        body: event.body,
        deepLink: event.deepLink,
        businessKey: businessKeyFor(userId),
      })),
      skipDuplicates: true,
      select: { id: true, recipientUserId: true },
    });

    // 밤에 보류한 푸시(push=false)도 알림함 행은 위에서 이미 남겼다(H1-night).
    const newlyDelivered = push ? inserted : [];

    for (const { id: notificationId, recipientUserId: userId } of newlyDelivered) {
      const send = () =>
        void this.webPush
          ?.sendToUser(userId, { notificationId, title: event.title, body: event.body, url: event.deepLink ?? undefined })
          .catch(() => {
            // Best-effort only, and structurally unreachable before the createMany above has
            // resolved — a push failure must never undo or retry the already-durable notification.
          });
      // Only fires once the worker's transaction actually commits (see docblock above). Handlers
      // that call this directly with a hand-built claim missing `afterCommit` (unit specs) fall
      // back to sending immediately, preserving those specs' existing assertions.
      if (claim.afterCommit === undefined) {
        send();
      } else {
        claim.afterCommit.push(send);
      }
    }
  }

  private scheduleId(payload: unknown): string {
    if (
      typeof payload !== 'object' ||
      payload === null ||
      !('scheduleId' in payload) ||
      typeof (payload as { scheduleId?: unknown }).scheduleId !== 'string' ||
      (payload as { scheduleId: string }).scheduleId.trim().length === 0
    ) {
      throw new Error('Schedule reminder payload requires a non-empty scheduleId');
    }
    return (payload as { scheduleId: string }).scheduleId.trim();
  }

  // `undefined` means the field is absent entirely — callers treat that as "no expectation recorded"
  // and proceed. `null` is a real, valid expected value (no rsvp deadline).
  private expectedRsvpDeadlineAt(payload: unknown): string | null | undefined {
    if (typeof payload !== 'object' || payload === null || !('expectedRsvpDeadlineAt' in payload)) {
      return undefined;
    }
    const value = (payload as { expectedRsvpDeadlineAt: unknown }).expectedRsvpDeadlineAt;
    if (value === null || typeof value === 'string') return value;
    throw new Error('Schedule reminder payload has an invalid expectedRsvpDeadlineAt');
  }

  private expectedRecruitmentClosesAt(payload: unknown): string | undefined {
    if (typeof payload !== 'object' || payload === null || !('expectedRecruitmentClosesAt' in payload)) {
      return undefined;
    }
    const value = (payload as { expectedRecruitmentClosesAt: unknown }).expectedRecruitmentClosesAt;
    if (typeof value !== 'string') {
      throw new Error('Schedule reminder payload has an invalid expectedRecruitmentClosesAt');
    }
    return value;
  }

  private scheduleNoticePayload(payload: unknown): ScheduleNoticePayload {
    const { scheduleId, actorUserId } = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>;
    if (typeof scheduleId !== 'string' || scheduleId.length === 0 || typeof actorUserId !== 'string' || actorUserId.length === 0) {
      throw new Error('Schedule notice payload requires scheduleId and actorUserId');
    }
    return { scheduleId, actorUserId };
  }

  private scheduleChangePayload(payload: unknown): ScheduleChangePayload {
    const base = this.scheduleNoticePayload(payload);
    const raw = payload as Record<string, unknown>;
    const instant = (key: string): Date => {
      const value = raw[key];
      const parsed = typeof value === 'string' ? new Date(value) : null;
      if (parsed === null || Number.isNaN(parsed.getTime())) {
        throw new Error(`Schedule change payload requires a valid ${key}`);
      }
      return parsed;
    };
    const times = {
      previousStartAt: instant('previousStartAt'),
      previousEndAt: instant('previousEndAt'),
      startAt: instant('startAt'),
      endAt: instant('endAt'),
    };
    const version = raw.version;
    if (typeof version !== 'number' || !Number.isInteger(version)) {
      throw new Error('Schedule change payload requires an integer version');
    }
    const placeChanged = raw.placeChanged === true;
    // 응답 마감이 바뀐 수정만 이 두 키를 싣는다(null = 마감 없음). 옛 행에는 없다.
    if (!('rsvpDeadlineAt' in raw) || !('previousRsvpDeadlineAt' in raw)) return { ...base, ...times, version, placeChanged };
    const deadline = (key: string): Date | null => {
      const value = raw[key];
      if (value === null) return null;
      const parsed = typeof value === 'string' ? new Date(value) : null;
      if (parsed === null || Number.isNaN(parsed.getTime())) {
        throw new Error(`Schedule change payload requires a valid ${key}`);
      }
      return parsed;
    };
    return { ...base, ...times, version, placeChanged, rsvpDeadline: { previous: deadline('previousRsvpDeadlineAt'), next: deadline('rsvpDeadlineAt') } };
  }

  private guestApplicationPayload(payload: unknown): GuestApplicationNotificationPayload {
    if (
      typeof payload !== 'object' ||
      payload === null ||
      typeof (payload as { teamId?: unknown }).teamId !== 'string' ||
      (payload as { teamId: string }).teamId.trim().length === 0 ||
      typeof (payload as { scheduleId?: unknown }).scheduleId !== 'string' ||
      (payload as { scheduleId: string }).scheduleId.trim().length === 0 ||
      typeof (payload as { displayName?: unknown }).displayName !== 'string' ||
      (payload as { displayName: string }).displayName.trim().length === 0
    ) {
      throw new Error('Guest application notification payload requires teamId, scheduleId, and displayName');
    }
    return payload as GuestApplicationNotificationPayload;
  }

  private async lockSchedule(tx: Prisma.TransactionClient, scheduleId: string): Promise<LockedSchedule | null> {
    const rows = await tx.$queryRaw<LockedSchedule[]>`
      SELECT id, team_id AS "teamId", state::text AS state, rsvp_deadline_at AS "rsvpDeadlineAt", start_at AS "startAt",
             visibility::text AS visibility
      FROM v1_team_schedules
      WHERE id = ${scheduleId}
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  /**
   * 일정 → 용병 모집 순서로 잠근다(일정을 고치거나 취소하는 쪽과 같은 순서). 잠근 뒤에 읽으므로 그 사이에 커밋된
   * 수정·취소를 보고, 이 알림과 겹친 수정은 이 트랜잭션이 끝난 뒤에 이어진다.
   */
  private async lockScheduleRow(tx: Prisma.TransactionClient, scheduleId: string): Promise<void> {
    await tx.$executeRaw`SELECT id FROM v1_team_schedules WHERE id = ${scheduleId} FOR UPDATE`;
  }

  private async lockRecruitment(
    tx: Prisma.TransactionClient,
    scheduleId: string,
  ): Promise<LockedRecruitment | null> {
    const rows = await tx.$queryRaw<LockedRecruitment[]>`
      SELECT recruitment.id, recruitment.schedule_id AS "scheduleId", recruitment.state::text AS state,
             recruitment.closes_at AS "closesAt", schedule.team_id AS "teamId",
             schedule.state::text AS "scheduleState", schedule.start_at AS "scheduleStartAt",
             schedule.visibility::text AS "scheduleVisibility"
      FROM v1_schedule_guest_recruitments recruitment
      INNER JOIN v1_team_schedules schedule ON schedule.id = recruitment.schedule_id
      WHERE recruitment.schedule_id = ${scheduleId}
      FOR UPDATE OF recruitment
    `;
    return rows[0] ?? null;
  }

  // No role filter: "every active team member (owner/manager/member)" per the reminder design —
  // all three roles are included, so the role column is not restricted here.
  /** `unansweredScheduleId` 를 주면 그 일정에 답하지 않은 팀원(예전 「미정」 포함)만 돌려준다(단일 쿼리라 호출 순서가 그대로다). */
  private async activeTeamMemberIds(
    tx: Prisma.TransactionClient,
    teamId: string,
    unansweredScheduleId?: string,
    operatorsOnly = false,
  ): Promise<string[]> {
    // 비공개(PRIVATE) 일정은 팀장·매니저만 볼 수 있어 알림도 그들에게만 간다.
    const roleFilter = operatorsOnly ? Prisma.sql`AND membership.role IN ('owner', 'manager')` : Prisma.empty;
    const unanswered = unansweredScheduleId === undefined
      ? Prisma.empty
      : Prisma.sql`AND NOT EXISTS (
          SELECT 1 FROM v1_schedule_attendance a
          WHERE a.schedule_id = ${unansweredScheduleId} AND a.user_id = membership.user_id
            AND a.status <> 'MAYBE'::"V1AttendanceStatus"
        )`;
    const rows = await tx.$queryRaw<Array<{ userId: string }>>`
      SELECT membership.user_id AS "userId"
      FROM v1_team_memberships membership
      INNER JOIN v1_users u ON u.id = membership.user_id
      WHERE membership.team_id = ${teamId}
        AND membership.status = 'active'
        AND u.account_status = 'active'
        ${roleFilter}
        ${unanswered}
    `;
    return rows.map((r) => r.userId);
  }

  // P1-4 fix: owner/manager only — mirrors the recipient set guest-recruitment.service.ts's
  // createApplication() previously resolved inline via `this.prisma.v1TeamMembership.findMany`.
  private async activeManagerIds(tx: Prisma.TransactionClient, teamId: string): Promise<string[]> {
    const rows = await tx.$queryRaw<Array<{ userId: string }>>`
      SELECT membership.user_id AS "userId"
      FROM v1_team_memberships membership
      INNER JOIN v1_users u ON u.id = membership.user_id
      WHERE membership.team_id = ${teamId}
        AND membership.status = 'active'
        AND membership.role IN ('owner', 'manager')
        AND u.account_status = 'active'
    `;
    return rows.map((r) => r.userId);
  }
}
