import { LIVE_COMPETITION_TEAM_MATCH_WHERE } from '../../common/competition/competition-visibility';
import { ScheduleReminderService } from './schedule-reminder.service';

/** `createManyAndReturn({ skipDuplicates })` 대역 — 이미 있는 businessKey 는 건너뛰고, 만든 행만 id 와 함께 돌려준다. */
function insertedRows(existingBusinessKeys: string[]) {
  const existing = new Set(existingBusinessKeys);
  return jest.fn().mockImplementation(({ data }: { data: Array<{ businessKey: string; recipientUserId: string }> }) =>
    Promise.resolve(data.filter((row) => !existing.has(row.businessKey)).map((row) => ({ id: `nid:${row.businessKey}`, ...row }))),
  );
}

describe('ScheduleReminderService', () => {
  // KST 12:00 — 낮. 푸시 가능 시간이 실제 시계에 좌우되지 않게 고정한다(밤 시험은 각자 시각을 바꾼다).
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-11-20T03:00:00.000Z') });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function fakeNotifications() {
    // Kept only because the constructor still accepts a NotificationsService for compatibility
    // with the un-owned main.ts call site — it is never invoked by the durable delivery path.
    return { emitNotificationToMany: jest.fn() };
  }

  function fakeWebPush() {
    return { sendToUser: jest.fn().mockResolvedValue({ subscriptions: 0, delivered: 0, failed: 0, disabled: true }) };
  }

  const claim = (scheduleId: string, id = 'outbox-1') => ({
    id,
    businessKey: 'schedule:s1:reminder:rsvp_deadline',
    aggregateType: 'V1_TEAM_SCHEDULE',
    aggregateId: scheduleId,
    revisionId: null,
    type: 'SCHEDULE_RSVP_DEADLINE_REMINDER',
    payload: { scheduleId, kind: 'rsvp_deadline' },
    attempts: 0,
    retryGeneration: 0,
    version: 0,
    leaseOwner: 'owner-1',
    leaseUntil: new Date(),
  });

  // T1 regression note: guestRecruitmentCloseReminderHandler ignores claim.type/payload.kind
  // entirely (it only ever reads claim.payload.scheduleId) — feeding it an RSVP-shaped `claim()`
  // fixture below therefore passed even before this helper existed, without proving the guest
  // handler was ever actually exercised with a real guest-recruitment-close event shape. Every
  // guestRecruitmentCloseReminderHandler call in this file uses this dedicated fixture instead.
  const guestClaim = (scheduleId: string, id = 'outbox-1') => ({
    id,
    businessKey: 'schedule:s1:reminder:guest_recruitment_close',
    aggregateType: 'V1_TEAM_SCHEDULE',
    aggregateId: scheduleId,
    revisionId: null,
    type: 'SCHEDULE_GUEST_RECRUITMENT_CLOSE_REMINDER',
    payload: { scheduleId, kind: 'guest_recruitment_close' },
    attempts: 0,
    retryGeneration: 0,
    version: 0,
    leaseOwner: 'owner-1',
    leaseUntil: new Date(),
  });

  const CLOSES_AT = new Date('2026-11-25T09:00:00.000Z');
  const recruitmentRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'r1',
    scheduleId: 's1',
    teamId: 't1',
    state: 'OPEN',
    closesAt: CLOSES_AT,
    scheduleState: 'SCHEDULED',
    scheduleStartAt: new Date('2026-11-28T10:00:00.000Z'),
    scheduleVisibility: 'TEAM',
    ...overrides,
  });

  function txWith(overrides: {
    lockRows?: unknown[];
    memberRows?: Array<{ userId: string }>;
    preferenceRows?: Array<{ userId: string; teamEnabled: boolean }>;
    createManyAndReturn?: jest.Mock;
    alreadyDeliveredBusinessKeys?: string[];
    /** 일정이 연결된 팀매치와 그 리그가 보류인지 — 기본은 리그 경기 아님. */
    teamMatchId?: string | null;
    heldLeague?: boolean;
  }) {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce(overrides.lockRows ?? [])
      .mockResolvedValueOnce(overrides.memberRows ?? []);
    return {
      $queryRaw: queryRaw,
      $executeRaw: jest.fn().mockResolvedValue(1),
      v1TeamSchedule: { findUnique: jest.fn().mockResolvedValue({ teamMatchId: overrides.teamMatchId ?? null }) },
      v1TeamMatch: { count: jest.fn().mockResolvedValue(overrides.heldLeague ? 1 : 0) },
      v1NotificationPreference: {
        findMany: jest.fn().mockResolvedValue(overrides.preferenceRows ?? []),
      },
      v1Notification: {
        // skipDuplicates 처럼 이미 있는 businessKey 는 만들지도 돌려주지도 않는다 — 그 사람은 다시 푸시받지 않는다.
        createManyAndReturn: overrides.createManyAndReturn ?? insertedRows(overrides.alreadyDeliveredBusinessKeys ?? []),
      },
    };
  }

  it('rsvpDeadlineReminderHandler is a no-op when the schedule belongs to a fixture of a deleted or held competition', async () => {
    const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
    const createManyAndReturn = jest.fn();
    const tx = txWith({
      lockRows: [{ id: 'schedule-1', teamId: 'team-1', state: 'SCHEDULED', rsvpDeadlineAt: null }],
      memberRows: [{ userId: 'u1' }],
      createManyAndReturn,
      teamMatchId: 'tm-1',
      heldLeague: true,
    });

    await service.rsvpDeadlineReminderHandler(claim('schedule-1') as never, tx as never);

    expect(tx.v1TeamMatch.count).toHaveBeenCalledWith({ where: { id: 'tm-1', NOT: LIVE_COMPETITION_TEAM_MATCH_WHERE } });
    expect(createManyAndReturn).not.toHaveBeenCalled();
  });

  it('rsvpDeadlineReminderHandler is a no-op once the schedule is no longer SCHEDULED (already cancelled)', async () => {
    const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
    // FG-1 fix: a non-empty memberRows fixture is required here — with the previous empty-array
    // default, `createMany` was never called regardless of the `schedule.state !== 'SCHEDULED'`
    // guard even existing, so removing that guard entirely would not have failed this test.
    const tx = txWith({
      lockRows: [{ id: 's1', teamId: 't1', state: 'CANCELLED' }],
      memberRows: [{ userId: 'u1' }],
    });

    await service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never);

    // The state guard must return before ever reading recipients/preferences, not merely before
    // createMany — assert the whole downstream chain never ran.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.v1NotificationPreference.findMany).not.toHaveBeenCalled();
    expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('rsvpDeadlineReminderHandler is a no-op when the schedule row no longer exists', async () => {
    const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
    const tx = txWith({ lockRows: [], memberRows: [{ userId: 'u1' }] });

    await service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never);

    expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('guestRecruitmentCloseReminderHandler is a no-op once the recruitment is already CLOSED', async () => {
    const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
    // FG-1 fix: see the rsvpDeadlineReminderHandler equivalent above for why a real recipient is
    // required to make this guard's removal provably fail the test.
    const tx = txWith({
      lockRows: [{ id: 'r1', scheduleId: 's1', teamId: 't1', state: 'CLOSED' }],
      memberRows: [{ userId: 'u3' }],
    });

    await service.guestRecruitmentCloseReminderHandler(guestClaim('s1') as never, tx as never);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.v1NotificationPreference.findMany).not.toHaveBeenCalled();
    expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('rejects a payload without a scheduleId', async () => {
    const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
    const tx = { $queryRaw: jest.fn() };
    const badClaim = { ...claim('s1'), payload: {} };

    await expect(service.rsvpDeadlineReminderHandler(badClaim as never, tx as never)).rejects.toThrow(
      'Schedule reminder payload requires a non-empty scheduleId',
    );
  });

  describe('durable delivery (W1 regression coverage)', () => {
    it('rsvpDeadlineReminderHandler persists exactly one V1Notification per active member through tx, keyed by outboxId:recipient', async () => {
      const webPush = fakeWebPush();
      const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }, { userId: 'u2' }],
      });

      await service.rsvpDeadlineReminderHandler(claim('s1', 'outbox-42') as never, tx as never);

      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            recipientUserId: 'u1',
            targetType: 'team',
            targetId: 't1:s1',
            deepLink: '/teams/t1/schedules/s1',
            businessKey: 'outbox-42:u1',
          }),
          expect.objectContaining({
            recipientUserId: 'u2',
            businessKey: 'outbox-42:u2',
          }),
        ],
        skipDuplicates: true,
        select: { id: true, recipientUserId: true },
      });
      // 각 푸시는 그 사람의 알림함 행 id 를 싣는다 — 열람이 그 행에 기록된다.
      const rows = (await (tx.v1Notification.createManyAndReturn as jest.Mock).mock.results[0].value) as Array<{ recipientUserId: string; id: string }>;
      const pushed = (webPush.sendToUser as jest.Mock).mock.calls.map(([userId, payload]: [string, { notificationId?: string }]) => [userId, payload.notificationId]);
      expect(pushed).toEqual(rows.map((row) => [row.recipientUserId, row.id]));
      expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    });

    it('rsvpDeadlineReminderHandler 는 이미 응답한 팀원을 빼고 아직 응답하지 않은 팀원만 조회한다', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }],
      });

      await service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never);

      // 응답 여부 조건은 중첩 Prisma.Sql 조각으로 들어간다(팀 id 뒤의 값 자리).
      const fragments = (tx.$queryRaw as jest.Mock).mock.calls[1].slice(1) as Array<{ sql?: string; values?: unknown[] }>;
      const unanswered = fragments.find((value) => typeof value?.sql === 'string' && value.sql.includes('NOT EXISTS'));
      expect(unanswered?.sql).toContain('v1_schedule_attendance');
      expect(unanswered?.values).toContain('s1');
    });

    it('guestRecruitmentCloseReminderHandler 는 응답 여부로 거르지 않는다(팀원 전체)', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({
        lockRows: [recruitmentRow()],
        memberRows: [{ userId: 'u3' }],
      });

      await service.guestRecruitmentCloseReminderHandler(guestClaim('s1') as never, tx as never);

      const fragments = (tx.$queryRaw as jest.Mock).mock.calls[1].slice(1) as Array<{ sql?: string }>;
      expect(fragments.some((value) => typeof value?.sql === 'string' && value.sql.includes('NOT EXISTS'))).toBe(false);
    });

    it('guestRecruitmentCloseReminderHandler 는 일정 행을 모집보다 먼저 잠근다(일정을 고치는 쪽과 같은 순서)', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({ lockRows: [recruitmentRow()], memberRows: [{ userId: 'u1' }] });

      await service.guestRecruitmentCloseReminderHandler(guestClaim('s1') as never, tx as never);

      const [scheduleLock] = (tx.$executeRaw as jest.Mock).mock.calls as Array<[TemplateStringsArray, string]>;
      expect(scheduleLock[0].join('?')).toContain('FROM v1_team_schedules WHERE id = ? FOR UPDATE');
      expect(scheduleLock[1]).toBe('s1');
      expect((tx.$executeRaw as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((tx.$queryRaw as jest.Mock).mock.invocationCallOrder[0]);
    });

    it('guestRecruitmentCloseReminderHandler 는 비공개 일정이면 팀장·매니저에게만 보낸다', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const privateTx = txWith({ lockRows: [recruitmentRow({ scheduleVisibility: 'PRIVATE' })], memberRows: [{ userId: 'manager' }] });
      const teamTx = txWith({ lockRows: [recruitmentRow({ scheduleVisibility: 'TEAM' })], memberRows: [{ userId: 'm1' }] });

      await service.guestRecruitmentCloseReminderHandler(guestClaim('s1') as never, privateTx as never);
      await service.guestRecruitmentCloseReminderHandler(guestClaim('s1') as never, teamTx as never);

      const restrictsToOperators = (tx: typeof privateTx) =>
        ((tx.$queryRaw as jest.Mock).mock.calls[1].slice(1) as Array<{ sql?: string }>).some(
          (value) => typeof value?.sql === 'string' && value.sql.includes("IN ('owner', 'manager')"),
        );
      expect(restrictsToOperators(privateTx)).toBe(true);
      expect(restrictsToOperators(teamTx)).toBe(false);
    });

    describe('리마인더의 야간 푸시', () => {
      const row = (startAt: string) => ({ id: 's1', teamId: 't1', state: 'SCHEDULED', rsvpDeadlineAt: null, startAt: new Date(startAt) });

      it('밤(한국 23시)에는 알림함에만 남기고 푸시는 보내지 않는다', async () => {
        jest.setSystemTime(new Date('2026-11-20T14:00:00.000Z')); // KST 23:00
        const webPush = fakeWebPush();
        const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
        const tx = txWith({ lockRows: [row('2026-11-25T01:00:00.000Z')], memberRows: [{ userId: 'u1' }] });

        await service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never);

        expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalled();
        expect(webPush.sendToUser).not.toHaveBeenCalled();
      });

      it('낮(한국 12시)에는 푸시도 보낸다', async () => {
        const webPush = fakeWebPush();
        const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
        const tx = txWith({ lockRows: [row('2026-11-25T01:00:00.000Z')], memberRows: [{ userId: 'u1' }] });

        await service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never);

        expect(webPush.sendToUser).toHaveBeenCalledWith('u1', expect.anything());
      });

      it('용병 모집 마감 알림도 밤에는 알림함에만 남기고, 그 밤이 끝나기 전에 시작하는 일정이면 푸시한다', async () => {
        jest.setSystemTime(new Date('2026-11-20T14:00:00.000Z')); // KST 23:00
        const later = fakeWebPush();
        const laterTx = txWith({ lockRows: [recruitmentRow()], memberRows: [{ userId: 'u1' }] });
        await new ScheduleReminderService(fakeNotifications() as never, later as never).guestRecruitmentCloseReminderHandler(
          guestClaim('s1') as never,
          laterTx as never,
        );
        expect(laterTx.v1Notification.createManyAndReturn).toHaveBeenCalled();
        expect(later.sendToUser).not.toHaveBeenCalled();

        const early = fakeWebPush();
        const earlyTx = txWith({
          lockRows: [recruitmentRow({ scheduleStartAt: new Date('2026-11-20T22:00:00.000Z') })], // 다음 날 07:00
          memberRows: [{ userId: 'u1' }],
        });
        await new ScheduleReminderService(fakeNotifications() as never, early as never).guestRecruitmentCloseReminderHandler(
          guestClaim('s1') as never,
          earlyTx as never,
        );
        expect(early.sendToUser).toHaveBeenCalledWith('u1', expect.anything());
      });
    });

    it('guestRecruitmentCloseReminderHandler persists through tx keyed by outboxId:recipient', async () => {
      const webPush = fakeWebPush();
      const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
      // P1-3 fix: lockRecruitment's row now also carries the parent schedule's own state
      // (`scheduleState`) — this fixture must supply it as 'SCHEDULED' for this positive-path test
      // to keep passing under the new guard.
      const tx = txWith({
        lockRows: [recruitmentRow()],
        memberRows: [{ userId: 'u3' }],
      });

      await service.guestRecruitmentCloseReminderHandler(guestClaim('s1', 'outbox-7') as never, tx as never);

      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            recipientUserId: 'u3',
            targetType: 'team',
            targetId: 't1:s1',
            deepLink: '/teams/t1/schedules/s1',
            businessKey: 'outbox-7:u3',
          }),
        ],
        skipDuplicates: true,
        select: { id: true, recipientUserId: true },
      });
    });

    it('excludes a recipient whose teamEnabled preference is explicitly false', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }, { userId: 'u2' }],
        preferenceRows: [{ userId: 'u2', teamEnabled: false }],
      });

      await service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never);

      const call = (tx.v1Notification.createManyAndReturn as jest.Mock).mock.calls[0][0];
      expect(call.data.map((d: { recipientUserId: string }) => d.recipientUserId)).toEqual(['u1']);
    });

    it('skips the durable write entirely (and never calls push) once every recipient has opted out', async () => {
      const webPush = fakeWebPush();
      const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }],
        preferenceRows: [{ userId: 'u1', teamEnabled: false }],
      });

      await service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never);

      expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
      expect(webPush.sendToUser).not.toHaveBeenCalled();
    });

    it('W1: a persistence failure propagates out of the handler instead of being swallowed, so the outbox job fails and can retry', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const persistenceError = new Error('connection terminated unexpectedly');
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }],
        createManyAndReturn: jest.fn().mockRejectedValue(persistenceError),
      });

      await expect(service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never)).rejects.toThrow(
        'connection terminated unexpectedly',
      );
    });

    it('a Web Push failure does not fail the job — the durable notification write already succeeded', async () => {
      const webPush = { sendToUser: jest.fn().mockRejectedValue(new Error('push service unreachable')) };
      const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }],
      });

      await expect(
        service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never),
      ).resolves.toBeUndefined();
      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalled();
      // FG-2 fix: the original test never asserted `sendToUser` was actually invoked, so deleting
      // every Web Push call site in this class (the `this.webPush?.sendToUser(...)` call and its
      // constructor plumbing) left this test green. It must actually observe the push attempt.
      expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
      expect(webPush.sendToUser).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ title: '참석 여부를 알려주세요' }),
      );
    });

    it(
      'P0-3 regression: a forced reprocess of the SAME outbox claim never re-pushes Web Push to a ' +
        'recipient who already has a durable notification row for this exact claim, even though ' +
        'createMany is still attempted (skipDuplicates no-ops it at the DB layer)',
      async () => {
        const webPush = fakeWebPush();
        const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
        const tx = txWith({
          lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
          memberRows: [{ userId: 'u1' }],
          // Simulates the exact Trigger-1 scenario from the review: outbox claim `outbox-1` was
          // already fully processed once for u1 (a durable V1Notification row with businessKey
          // `outbox-1:u1` already exists), and the same claim is now being reprocessed (e.g. an
          // operational forced replay, or a retry after the outbox-completion CAS failed post-commit).
          alreadyDeliveredBusinessKeys: ['outbox-1:u1'],
        });

        await service.rsvpDeadlineReminderHandler(claim('s1', 'outbox-1') as never, tx as never);

        expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalled();
        expect(webPush.sendToUser).not.toHaveBeenCalled();
      },
    );

    it(
      'P0-3: a genuinely new recipient on a reprocessed claim (mixed with an already-delivered ' +
        'one) still gets pushed exactly once',
      async () => {
        const webPush = fakeWebPush();
        const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
        const tx = txWith({
          lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
          memberRows: [{ userId: 'u1' }, { userId: 'u2' }],
          alreadyDeliveredBusinessKeys: ['outbox-1:u1'],
        });

        await service.rsvpDeadlineReminderHandler(claim('s1', 'outbox-1') as never, tx as never);

        expect(webPush.sendToUser).toHaveBeenCalledTimes(1);
        expect(webPush.sendToUser).toHaveBeenCalledWith('u2', expect.anything());
      },
    );

    // 2026-08-27 감사 41/44: 워커의 outbox 트랜잭션이 롤백되면 이미 나간 웹 푸시는
    // 되돌릴 수 없다 — claim.afterCommit이 있으면 deliverDurableReminder가 그 안에
    // push만 하고 커밋 전에는 절대 sendToUser를 직접 부르지 않아야 한다.
    it('claim.afterCommit이 주어지면 push를 즉시 보내지 않고 커밋 후 실행할 effect로만 담는다', async () => {
      const webPush = fakeWebPush();
      const service = new ScheduleReminderService(fakeNotifications() as never, webPush as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }],
      });
      const afterCommit: Array<() => void | Promise<void>> = [];
      const claimWithAfterCommit = { ...claim('s1', 'outbox-99'), afterCommit };

      await service.rsvpDeadlineReminderHandler(claimWithAfterCommit as never, tx as never);

      // 알림 row는 이미 durable하게 만들어졌지만, 아직 워커 트랜잭션이 커밋되지
      // 않았다고 가정하는 시점이라 푸시는 나가면 안 된다.
      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalled();
      expect(webPush.sendToUser).not.toHaveBeenCalled();
      expect(afterCommit).toHaveLength(1);

      // 워커가 커밋 확정 뒤 afterCommit을 실행하는 시점을 흉내낸다.
      await afterCommit[0]();
      expect(webPush.sendToUser).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ title: '참석 여부를 알려주세요' }),
      );
    });

    it('is safe to construct without a webPush dependency (main.ts backward compatibility) and still persists durably', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED' }],
        memberRows: [{ userId: 'u1' }],
      });

      await expect(service.rsvpDeadlineReminderHandler(claim('s1') as never, tx as never)).resolves.toBeUndefined();
      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalled();
    });
  });

  describe('P1-2 regression: stale reminder generation is a no-op', () => {
    it('rsvpDeadlineReminderHandler no-ops when expectedRsvpDeadlineAt no longer matches the schedule\'s current rsvpDeadlineAt', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED', rsvpDeadlineAt: new Date('2026-09-10T00:00:00.000Z') }],
        memberRows: [{ userId: 'u1' }],
      });
      const staleClaim = {
        ...claim('s1'),
        payload: { scheduleId: 's1', kind: 'rsvp_deadline', expectedRsvpDeadlineAt: '2026-01-01T00:00:00.000Z' },
      };

      await service.rsvpDeadlineReminderHandler(staleClaim as never, tx as never);

      expect(tx.v1NotificationPreference.findMany).not.toHaveBeenCalled();
      expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('rsvpDeadlineReminderHandler still fires when expectedRsvpDeadlineAt matches the schedule\'s current rsvpDeadlineAt', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({
        lockRows: [{ id: 's1', teamId: 't1', state: 'SCHEDULED', rsvpDeadlineAt: new Date('2026-09-10T00:00:00.000Z') }],
        memberRows: [{ userId: 'u1' }],
      });
      const currentClaim = {
        ...claim('s1'),
        payload: { scheduleId: 's1', kind: 'rsvp_deadline', expectedRsvpDeadlineAt: '2026-09-10T00:00:00.000Z' },
      };

      await service.rsvpDeadlineReminderHandler(currentClaim as never, tx as never);

      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalled();
    });

    it('guestRecruitmentCloseReminderHandler no-ops when expectedRecruitmentClosesAt no longer matches the recruitment\'s current closesAt', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({ lockRows: [recruitmentRow()], memberRows: [{ userId: 'u3' }] });
      const staleClaim = {
        ...guestClaim('s1'),
        payload: { scheduleId: 's1', kind: 'guest_recruitment_close', expectedRecruitmentClosesAt: '2026-11-24T09:00:00.000Z' },
      };

      await service.guestRecruitmentCloseReminderHandler(staleClaim as never, tx as never);

      expect(tx.v1NotificationPreference.findMany).not.toHaveBeenCalled();
      expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('guestRecruitmentCloseReminderHandler still fires when expectedRecruitmentClosesAt matches the recruitment\'s current closesAt', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txWith({ lockRows: [recruitmentRow()], memberRows: [{ userId: 'u3' }] });
      const currentClaim = {
        ...guestClaim('s1'),
        payload: { scheduleId: 's1', kind: 'guest_recruitment_close', expectedRecruitmentClosesAt: CLOSES_AT.toISOString() },
      };

      await service.guestRecruitmentCloseReminderHandler(currentClaim as never, tx as never);

      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalled();
    });
  });

  describe('P1-3 regression: guestRecruitmentCloseReminderHandler independently checks the parent schedule state', () => {
    it('no-ops when the recruitment is still OPEN but its parent schedule is no longer SCHEDULED', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      // A recruitment left OPEN on a schedule that has independently become COMPLETED/CANCELLED —
      // the exact drift team-schedules.service.ts's complete()/cancel() fixes now prevent going
      // forward, but this handler must not depend on that alone.
      const tx = txWith({
        lockRows: [recruitmentRow({ scheduleState: 'COMPLETED' })],
        memberRows: [{ userId: 'u3' }],
      });

      await service.guestRecruitmentCloseReminderHandler(guestClaim('s1') as never, tx as never);

      expect(tx.v1NotificationPreference.findMany).not.toHaveBeenCalled();
      expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
    });
  });

  describe('P1-4 regression: guestApplicationManagerNotificationHandler durably notifies managers', () => {
    function txForGuestApplication(overrides: {
      managerRows?: Array<{ userId: string }>;
      preferenceRows?: Array<{ userId: string; teamEnabled: boolean }>;
      scheduleStartAt?: Date;
    }) {
      return {
        $queryRaw: jest.fn().mockResolvedValueOnce(overrides.managerRows ?? []),
        v1TeamSchedule: {
          findUnique: jest.fn().mockResolvedValue({ startAt: overrides.scheduleStartAt ?? new Date('2026-06-20T10:00:00Z') }),
        },
        v1NotificationPreference: {
          findMany: jest.fn().mockResolvedValue(overrides.preferenceRows ?? []),
        },
        v1Notification: {
          createManyAndReturn: insertedRows([]),
        },
      };
    }

    const guestApplicationClaim = (id = 'outbox-app-1') => ({
      id,
      businessKey: 'guest-application:app-1:manager-notification',
      aggregateType: 'V1_SCHEDULE_GUEST_APPLICATION',
      aggregateId: 'app-1',
      revisionId: null,
      type: 'SCHEDULE_GUEST_APPLICATION_MANAGER_NOTIFICATION',
      payload: { teamId: 't1', scheduleId: 's1', displayName: 'Racer A' },
      attempts: 0,
      retryGeneration: 0,
      version: 0,
      leaseOwner: 'owner-1',
      leaseUntil: new Date(),
    });

    it('persists exactly one V1Notification per active manager/owner through tx, keyed by outboxId:recipient', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txForGuestApplication({ managerRows: [{ userId: 'owner-u1' }, { userId: 'manager-u2' }] });

      await service.guestApplicationManagerNotificationHandler(guestApplicationClaim('outbox-app-42') as never, tx as never);

      expect(tx.v1Notification.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            recipientUserId: 'owner-u1',
            targetType: 'team',
            targetId: 't1:s1',
            deepLink: '/teams/t1/schedules/s1',
            title: '용병 신청이 도착했어요',
            body: '"Racer A"님이 용병 모집에 신청했어요.',
            businessKey: 'outbox-app-42:owner-u1',
          }),
          expect.objectContaining({
            recipientUserId: 'manager-u2',
            businessKey: 'outbox-app-42:manager-u2',
          }),
        ],
        skipDuplicates: true,
        select: { id: true, recipientUserId: true },
      });
    });

    it('밤(KST 21~9시)에는 알림함 행만 남기고, 그 밤이 끝나기 전에 시작하는 일정일 때만 푸시한다(H1-night)', async () => {
      jest.useFakeTimers({ now: new Date('2026-06-14T14:00:00Z') }); // KST 23:00
      try {
        const later = fakeWebPush();
        const laterTx = txForGuestApplication({ managerRows: [{ userId: 'owner-u1' }], scheduleStartAt: new Date('2026-06-15T01:00:00Z') }); // 다음 날 10:00
        await new ScheduleReminderService(fakeNotifications() as never, later as never).guestApplicationManagerNotificationHandler(guestApplicationClaim() as never, laterTx as never);
        expect(laterTx.v1Notification.createManyAndReturn).toHaveBeenCalledTimes(1);
        expect(later.sendToUser).not.toHaveBeenCalled();

        const early = fakeWebPush();
        const earlyTx = txForGuestApplication({ managerRows: [{ userId: 'owner-u1' }], scheduleStartAt: new Date('2026-06-14T22:00:00Z') }); // 다음 날 07:00
        await new ScheduleReminderService(fakeNotifications() as never, early as never).guestApplicationManagerNotificationHandler(guestApplicationClaim() as never, earlyTx as never);
        expect(early.sendToUser).toHaveBeenCalledWith('owner-u1', expect.objectContaining({ url: '/teams/t1/schedules/s1' }));
      } finally {
        jest.useRealTimers();
      }
    });

    it('is a no-op when the team has no active owner/manager', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = txForGuestApplication({ managerRows: [] });

      await service.guestApplicationManagerNotificationHandler(guestApplicationClaim() as never, tx as never);

      expect(tx.v1NotificationPreference.findMany).not.toHaveBeenCalled();
      expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('rejects a payload missing displayName/teamId/scheduleId', async () => {
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      const tx = { $queryRaw: jest.fn() };
      const badClaim = { ...guestApplicationClaim(), payload: { teamId: 't1', scheduleId: 's1' } };

      await expect(service.guestApplicationManagerNotificationHandler(badClaim as never, tx as never)).rejects.toThrow(
        'Guest application notification payload requires teamId, scheduleId, and displayName',
      );
    });
  });

  describe('Task 180 H1: 일정 생성·취소 알림', () => {
    // KST 6/14 12:00 — 낮. 일정은 KST 6/16 (화) 19:00.
    const baseSchedule = {
      id: 's1',
      teamId: 't1',
      title: '화요일 정기 훈련',
      startAt: new Date('2026-06-16T10:00:00Z'),
      endAt: new Date('2026-06-16T12:00:00Z'),
      state: 'SCHEDULED',
      visibility: 'TEAM',
      cancelReason: null as string | null,
      rsvpDeadlineAt: null as Date | null,
      placeName: null as string | null,
    };

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-06-14T03:00:00Z') });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    function noticeTx(options: {
      schedule?: Partial<typeof baseSchedule>;
      members?: string[];
      notGoing?: string[];
      approvedGuests?: string[];
      activeAccounts?: string[];
      /** 아직 안 나간 시간 변경 알림 행(PENDING·RETRY). */
      unsentChanges?: Array<{ payload: unknown }>;
    }) {
      const activeAccounts = options.activeAccounts ?? options.approvedGuests ?? [];
      return {
        $queryRaw: jest.fn().mockResolvedValue((options.members ?? []).map((userId) => ({ userId }))),
        $executeRaw: jest.fn().mockResolvedValue(1),
        v1TeamSchedule: { findUnique: jest.fn().mockResolvedValue({ ...baseSchedule, ...options.schedule }) },
        v1Team: { findUnique: jest.fn().mockResolvedValue({ name: '마포 FC' }) },
        v1OutboxEvent: { findMany: jest.fn().mockResolvedValue(options.unsentChanges ?? []) },
        v1ScheduleAttendance: {
          findMany: jest.fn(({ where }: { where: { status: string } }) =>
            Promise.resolve(where.status === 'NOT_GOING' ? (options.notGoing ?? []).map((userId) => ({ userId })) : []),
          ),
        },
        v1ScheduleGuestApplication: {
          findMany: jest.fn().mockResolvedValue((options.approvedGuests ?? []).map((userId) => ({ userId }))),
        },
        v1User: {
          findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
            Promise.resolve(where.id.in.filter((id) => activeAccounts.includes(id)).map((id) => ({ id }))),
          ),
        },
        v1NotificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
        v1Notification: { createManyAndReturn: insertedRows([]) },
      };
    }

    const noticeClaim = (type: string, actorUserId = 'owner') => ({
      id: 'outbox-n1',
      businessKey: `schedule:s1:${type}`,
      aggregateType: 'V1_TEAM_SCHEDULE',
      aggregateId: 's1',
      revisionId: null,
      type,
      payload: { scheduleId: 's1', actorUserId },
      attempts: 0,
      retryGeneration: 0,
      version: 0,
      leaseOwner: 'owner-1',
      leaseUntil: new Date(),
    });

    const sentRows = (tx: ReturnType<typeof noticeTx>) =>
      tx.v1Notification.createManyAndReturn.mock.calls.flatMap(([arg]) => arg.data) as Array<Record<string, string>>;

    it('새 일정은 만든 사람을 뺀 활성 멤버 전원에게 "참석 여부를 알려 주세요"로 가고 일정 상세로 착지한다', async () => {
      const webPush = fakeWebPush();
      const tx = noticeTx({ members: ['owner', 'm1', 'm2'] });
      await new ScheduleReminderService(fakeNotifications() as never, webPush as never).scheduleCreatedNotificationHandler(
        noticeClaim('SCHEDULE_CREATED_NOTIFICATION') as never,
        tx as never,
      );

      expect(sentRows(tx).map((row) => row.recipientUserId)).toEqual(['m1', 'm2']);
      expect(sentRows(tx)[0]).toMatchObject({
        targetType: 'team',
        targetId: 't1:s1',
        title: '새 일정이 올라왔어요',
        body: '"마포 FC" · 화요일 정기 훈련 · 6/16 (화) 19:00. 참석 여부를 알려 주세요.',
        deepLink: '/teams/t1/schedules/s1',
      });
      expect(webPush.sendToUser).toHaveBeenCalledTimes(2);
    });

    it('워커가 받기 전에 취소된 일정이면 새 일정 알림을 보내지 않는다', async () => {
      const tx = noticeTx({ members: ['owner', 'm1'], schedule: { state: 'CANCELLED', cancelReason: '우천' } });
      await new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never).scheduleCreatedNotificationHandler(
        noticeClaim('SCHEDULE_CREATED_NOTIFICATION') as never,
        tx as never,
      );

      expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('밤에 만든 일정은 알림함에만 남기고, 그 밤이 끝나기 전에 시작하는 일정만 푸시한다', async () => {
      jest.setSystemTime(new Date('2026-06-14T14:00:00Z')); // KST 23:00
      const later = fakeWebPush();
      const laterTx = noticeTx({ members: ['owner', 'm1'] }); // 6/16 19:00
      await new ScheduleReminderService(fakeNotifications() as never, later as never).scheduleCreatedNotificationHandler(
        noticeClaim('SCHEDULE_CREATED_NOTIFICATION') as never,
        laterTx as never,
      );
      expect(sentRows(laterTx).map((row) => row.recipientUserId)).toEqual(['m1']);
      expect(later.sendToUser).not.toHaveBeenCalled();

      const early = fakeWebPush();
      const earlyTx = noticeTx({ members: ['owner', 'm1'], schedule: { startAt: new Date('2026-06-14T22:00:00Z') } }); // 다음 날 07:00
      await new ScheduleReminderService(fakeNotifications() as never, early as never).scheduleCreatedNotificationHandler(
        noticeClaim('SCHEDULE_CREATED_NOTIFICATION') as never,
        earlyTx as never,
      );
      expect(early.sendToUser).toHaveBeenCalledWith('m1', expect.objectContaining({ title: '새 일정이 올라왔어요' }));
    });

    it('취소는 "불참"이라고 답한 사람과 취소한 본인을 빼고, 응답하지 않은 사람에게도 사유를 그대로 싣는다', async () => {
      const tx = noticeTx({
        members: ['owner', 'going', 'no-answer', 'not-going'],
        notGoing: ['not-going'],
        schedule: { state: 'CANCELLED', cancelReason: '우천으로 취소해요.' },
      });
      await new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never).scheduleCancelledNotificationHandler(
        noticeClaim('SCHEDULE_CANCELLED_NOTIFICATION') as never,
        tx as never,
      );

      expect(sentRows(tx).map((row) => row.recipientUserId)).toEqual(['going', 'no-answer']);
      expect(sentRows(tx)[0]).toMatchObject({
        title: '일정이 취소됐어요',
        body: '"마포 FC" · 화요일 정기 훈련(6/16 (화) 19:00) · 우천으로 취소해요.',
        deepLink: '/teams/t1/schedules/s1',
      });
    });

    it('승인된 용병은 공개 일정일 때만 받는다 — 비공개 일정 상세는 비멤버에게 열리지 않는다', async () => {
      const cancelled = { state: 'CANCELLED', cancelReason: '구장 사정' };
      const publicTx = noticeTx({
        members: ['owner', 'm1'],
        approvedGuests: ['guest-active', 'guest-suspended'],
        activeAccounts: ['guest-active'],
        schedule: { ...cancelled, visibility: 'PUBLIC' },
      });
      const service = new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never);
      await service.scheduleCancelledNotificationHandler(noticeClaim('SCHEDULE_CANCELLED_NOTIFICATION') as never, publicTx as never);
      expect(sentRows(publicTx).map((row) => row.recipientUserId)).toEqual(['m1', 'guest-active']);

      const teamOnlyTx = noticeTx({ members: ['owner', 'm1'], approvedGuests: ['guest-active'], schedule: cancelled });
      await service.scheduleCancelledNotificationHandler(noticeClaim('SCHEDULE_CANCELLED_NOTIFICATION') as never, teamOnlyTx as never);
      expect(sentRows(teamOnlyTx).map((row) => row.recipientUserId)).toEqual(['m1']);
    });

    it('아직 취소되지 않은 일정이면 취소 알림을 보내지 않는다', async () => {
      const tx = noticeTx({ members: ['owner', 'm1'] });
      await new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never).scheduleCancelledNotificationHandler(
        noticeClaim('SCHEDULE_CANCELLED_NOTIFICATION') as never,
        tx as never,
      );

      expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('바로 짠 팀 내 경기는 참석을 묻지 않고 편성 화면으로 가는 알림을 보낸다', async () => {
      const tx = noticeTx({ members: ['owner', 'm1'] });
      const claim = noticeClaim('SCHEDULE_CREATED_NOTIFICATION');
      await new ScheduleReminderService(fakeNotifications() as never, fakeWebPush() as never).scheduleCreatedNotificationHandler(
        { ...claim, payload: { ...(claim.payload as object), internalMatchId: 'im-1' } } as never,
        tx as never,
      );

      expect(sentRows(tx)[0]).toMatchObject({
        title: '팀 내 경기 일정이 추가됐어요',
        body: '"마포 FC" · 6/16 (화) 19:00. 팀 편성을 확인해 주세요.',
        deepLink: '/teams/t1/internal-matches/im-1',
      });
    });

    describe('시간 변경 알림', () => {
      // 6/16 (화) 19:00 → 21:00 (KST)
      const NEW_TIMES = { startAt: '2026-06-16T12:00:00.000Z', endAt: '2026-06-16T14:00:00.000Z' };
      const changedClaim = (actorUserId = 'owner', payload: Record<string, unknown> = {}) => ({
        ...noticeClaim('SCHEDULE_CHANGED_NOTIFICATION', actorUserId),
        payload: {
          scheduleId: 's1',
          actorUserId,
          version: 2,
          previousStartAt: '2026-06-16T10:00:00.000Z',
          previousEndAt: '2026-06-16T12:00:00.000Z',
          ...NEW_TIMES,
          ...payload,
        },
      });
      /** 워커가 받는 시점의 일정은 이 알림의 새 시각과 같다(기본). */
      const changedTx = (options: Parameters<typeof noticeTx>[0]) =>
        noticeTx({ ...options, schedule: { startAt: new Date(NEW_TIMES.startAt), endAt: new Date(NEW_TIMES.endAt), ...options.schedule } });
      const handle = (tx: ReturnType<typeof noticeTx>, claim: ReturnType<typeof changedClaim> = changedClaim(), webPush = fakeWebPush()) =>
        new ScheduleReminderService(fakeNotifications() as never, webPush as never).scheduleChangedNotificationHandler(claim as never, tx as never);

      it('고친 본인과 "불참"이라고 답한 사람을 빼고, 참석·미정·응답 안 한 팀원에게 옛 시각 → 새 시각을 일정 상세 링크로 보낸다', async () => {
        const tx = changedTx({
          members: ['owner', 'going', 'no-answer', 'not-going'],
          notGoing: ['not-going'],
          schedule: { startAt: new Date('2026-06-16T12:00:00.000Z') },
        });
        await handle(tx);

        expect(sentRows(tx).map((row) => row.recipientUserId)).toEqual(['going', 'no-answer']);
        expect(sentRows(tx)[0]).toMatchObject({
          targetType: 'team',
          targetId: 't1:s1',
          title: '일정이 바뀌었어요',
          body: '"마포 FC" · 화요일 정기 훈련 · 6/16 (화) 19:00 → 21:00. 참석 여부를 다시 확인해 주세요.',
          deepLink: '/teams/t1/schedules/s1',
        });
      });

      it('응답이 마감된 일정이면 참석을 다시 확인해 달라는 문장을 붙이지 않는다', async () => {
        const tx = changedTx({ members: ['m1'], schedule: { rsvpDeadlineAt: new Date('2000-01-01T00:00:00.000Z') } });
        await handle(tx);

        expect(sentRows(tx)[0].body).toBe('"마포 FC" · 화요일 정기 훈련 · 6/16 (화) 19:00 → 21:00.');
      });

      it('팀 알림을 끈 팀원은 받지 않는다', async () => {
        const tx = changedTx({ members: ['owner', 'on', 'off'] });
        tx.v1NotificationPreference.findMany.mockResolvedValue([{ userId: 'off', teamEnabled: false }]);
        await handle(tx);

        expect(sentRows(tx).map((row) => row.recipientUserId)).toEqual(['on']);
      });

      it('비공개 일정은 팀장·매니저에게만, 공개 일정은 승인된 용병에게도 간다', async () => {
        const privateTx = changedTx({ members: ['manager'], schedule: { visibility: 'PRIVATE' } });
        await handle(privateTx);
        expect(sentRows(privateTx).map((row) => row.recipientUserId)).toEqual(['manager']);
        const operatorsOnly = (privateTx.$queryRaw as jest.Mock).mock.calls[0].slice(1) as Array<{ sql?: string }>;
        expect(operatorsOnly.some((value) => typeof value?.sql === 'string' && value.sql.includes("IN ('owner', 'manager')"))).toBe(true);

        const publicTx = changedTx({
          members: ['m1'],
          approvedGuests: ['guest-active'],
          schedule: { visibility: 'PUBLIC' },
        });
        await handle(publicTx);
        expect(sentRows(publicTx).map((row) => row.recipientUserId)).toEqual(['m1', 'guest-active']);
      });

      it('워커가 받기 전에 취소된 일정이면 보내지 않는다', async () => {
        const tx = changedTx({ members: ['m1'], schedule: { state: 'CANCELLED' } });
        await handle(tx);

        expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
      });

      it('삭제·보류된 대회·리그 경기의 일정이면 보내지 않는다', async () => {
        const tx = changedTx({ members: ['m1'] }) as ReturnType<typeof noticeTx> & { v1TeamMatch: { count: jest.Mock } };
        tx.v1TeamSchedule.findUnique.mockResolvedValue({ ...baseSchedule, teamMatchId: 'tm-1' });
        tx.v1TeamMatch = { count: jest.fn().mockResolvedValue(1) };
        await handle(tx);

        expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
      });

      it('밤에는 알림함에만 남기고, 새 시작 시각이 그 밤이 끝나기 전이면 푸시한다', async () => {
        jest.setSystemTime(new Date('2026-06-14T14:00:00Z')); // KST 23:00
        const held = fakeWebPush();
        await handle(changedTx({ members: ['m1'] }), changedClaim(), held);
        expect(held.sendToUser).not.toHaveBeenCalled();

        const sent = fakeWebPush();
        const early = { startAt: '2026-06-14T22:00:00.000Z', endAt: '2026-06-15T00:00:00.000Z' };
        await handle(
          changedTx({ members: ['m1'], schedule: { startAt: new Date(early.startAt), endAt: new Date(early.endAt) } }),
          changedClaim('owner', early),
          sent,
        );
        expect(sent.sendToUser).toHaveBeenCalledWith('m1', expect.objectContaining({ title: '일정이 바뀌었어요' }));
      });

      it('일정 행을 잠근 뒤에 읽는다 — 겹친 수정이 커밋된 뒤의 시각·알림 행으로 판단한다', async () => {
        const tx = changedTx({ members: ['m1'] });
        await handle(tx);

        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        expect((tx.$executeRaw as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(tx.v1TeamSchedule.findUnique.mock.invocationCallOrder[0]);
      });

      it('받기 전에 일정 시각이 다시 바뀌었으면(되돌림·추가 수정) 이 알림은 건너뛴다', async () => {
        const reverted = changedTx({ members: ['m1'], schedule: { startAt: new Date('2026-06-16T10:00:00.000Z'), endAt: new Date('2026-06-16T12:00:00.000Z') } });
        await handle(reverted);
        expect(reverted.v1Notification.createManyAndReturn).not.toHaveBeenCalled();

        const endMoved = changedTx({ members: ['m1'], schedule: { endAt: new Date('2026-06-16T15:00:00.000Z') } });
        await handle(endMoved);
        expect(endMoved.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
      });

      it('더 나중 수정의 알림이 아직 안 나갔으면 앞선 알림은 건너뛰고, 가장 마지막 알림만 보낸다', async () => {
        const superseded = changedTx({ members: ['m1'], unsentChanges: [{ payload: { version: 3 } }] });
        await handle(superseded);
        expect(superseded.v1OutboxEvent.findMany).toHaveBeenCalledWith({
          where: { aggregateId: 's1', type: 'SCHEDULE_CHANGED_NOTIFICATION', status: { in: ['PENDING', 'RETRY', 'PROCESSING'] } },
          select: { payload: true },
        });
        expect(superseded.v1Notification.createManyAndReturn).not.toHaveBeenCalled();

        // 자기 자신(version 2)과 더 앞선 행(version 1)은 막지 않는다.
        const latest = changedTx({ members: ['m1'], unsentChanges: [{ payload: { version: 2 } }, { payload: { version: 1 } }] });
        await handle(latest);
        expect(sentRows(latest).map((row) => row.recipientUserId)).toEqual(['m1']);
      });

      it('payload 에 시각이 없으면 조용히 넘기지 않고 실패시켜 재시도하게 한다', async () => {
        const tx = changedTx({ members: ['m1'] });
        await expect(handle(tx, noticeClaim('SCHEDULE_CHANGED_NOTIFICATION') as never)).rejects.toThrow('requires a valid previousStartAt');
      });
    });
  });
});

describe('ScheduleReminderService.absenceRegisteredNotificationHandler', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-11-20T03:00:00.000Z') }));
  afterEach(() => jest.useRealTimers());

  const match = (id: string, lineupState: string) => ({
    id,
    game: { sides: [{ id: `${id}-side` }], lineups: [{ id: `${id}-lineup`, sideId: `${id}-side`, state: lineupState }] },
  });

  async function run(goingChanged: number, options: { matches?: unknown[]; listed?: string[]; revokedAt?: Date } = {}) {
    const createManyAndReturn = insertedRows([]);
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ userId: 'owner' }, { userId: 'player' }]),
      v1TeamMemberUnavailability: {
        findUnique: jest.fn().mockResolvedValue({
          teamId: 't1', userId: 'player', startsAt: new Date('2026-12-19T15:00:00Z'), endsAt: new Date('2027-01-05T15:00:00Z'),
          revokedAt: options.revokedAt ?? null, team: { name: '성수' }, user: { profile: { nickname: '재민', displayName: null } },
        }),
      },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue(options.matches ?? []) },
      v1GameParticipant: { findMany: jest.fn().mockResolvedValue((options.listed ?? []).map((lineupId) => ({ lineupId }))) },
      v1NotificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
      v1Notification: { createManyAndReturn },
    };
    const service = new ScheduleReminderService({} as never, { sendToUser: jest.fn().mockResolvedValue({}) } as never);
    await service.absenceRegisteredNotificationHandler({ id: 'o1', payload: { unavailabilityId: 'u1', goingChanged } } as never, tx as never);
    return createManyAndReturn.mock.calls.flatMap(([arg]) => arg.data as Array<{ recipientUserId: string; body: string; deepLink: string }>);
  }

  it('참석이 불참으로 바뀐 일정이 있으면 본인에게만 한 번 알린다', async () => {
    const rows = await run(2);
    expect(rows.map((row) => row.recipientUserId)).toEqual(['player']);
    expect(rows[0].body).toBe('"성수" · 결장 기간 12/20 ~ 1/5에 참석으로 답한 일정 2개가 불참으로 바뀌었어요.');
  });

  it('이미 낸 매치 명단에 있으면 팀장·매니저에게 알리고(결장자 제외), 초안이나 명단에 없는 매치는 세지 않는다', async () => {
    const rows = await run(0, { matches: [match('m1', 'DRAFT'), match('m2', 'SUBMITTED'), match('m3', 'LOCKED')], listed: ['m2-lineup'] });
    expect(rows).toEqual([
      expect.objectContaining({ recipientUserId: 'owner', deepLink: '/team-matches/m2/lineup', body: expect.stringContaining('재민님의 결장 기간 12/20 ~ 1/5에 이미 낸 매치 명단이 1개') }),
    ]);
  });

  it('바뀐 것이 없거나 그사이 취소됐으면 아무에게도 알리지 않는다', async () => {
    expect(await run(0)).toEqual([]);
    expect(await run(2, { revokedAt: new Date() })).toEqual([]);
  });
});
