import { Test } from '@nestjs/testing';
import { V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@prisma/client';
import type { V1TeamSchedule } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { canonicalGameCommandPayloadHash } from '../games/games.service';
import { PrismaService } from '../prisma/prisma.service';
import { upsertSchedule } from '../tournaments/tournament-match-update';
import { type CreateScheduleDto, UpdateScheduleDto } from './dto/team-schedule.dto';
import { TeamSchedulesService } from './team-schedules.service';

const manager: V1AuthUser = {
  id: 'manager-1', email: null, accountStatus: 'active', onboardingStatus: 'completed',
};
const createDto: CreateScheduleDto = {
  title: 'Training', type: V1ScheduleType.TRAINING, timezone: 'Asia/Seoul',
  startAt: '2026-10-08T10:00:00+09:00', endAt: '2026-10-08T11:00:00+09:00',
};
const reversedPatch: UpdateScheduleDto = { expectedVersion: 0, endAt: '2026-10-08T09:00:00+09:00' };

async function setup(overrides: Partial<V1TeamSchedule> = {}) {
  const schedule: V1TeamSchedule = {
    id: 'schedule-1', teamId: 'team-1', teamMatchId: null, title: createDto.title,
    type: V1ScheduleType.TRAINING, startAt: new Date(createDto.startAt), endAt: new Date(createDto.endAt),
    timezone: createDto.timezone, capacity: null, rsvpDeadlineAt: null,
    visibility: V1ScheduleVisibility.TEAM, state: V1ScheduleState.SCHEDULED, version: 0,
    cancelReason: null, hiddenAt: null, createdAt: new Date('2026-10-01T00:00:00Z'), updatedAt: new Date('2026-10-01T00:00:00Z'),
    placeName: null, placeAddress: null, placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null,
    ...overrides,
  };
  const tx = {
    $queryRaw: jest.fn(async (_sql: TemplateStringsArray, ..._values: unknown[]) => [{ id: 'locked-row' }]),
    $executeRaw: jest.fn(async (_sql: TemplateStringsArray, ..._values: unknown[]) => 1),
    v1TeamSchedule: {
      create: jest.fn().mockResolvedValue(schedule),
      findUniqueOrThrow: jest.fn().mockResolvedValue(schedule),
    },
    // 팀 내 경기(자체전)가 쓰는 일정인지 보는 가드 — 이 스펙의 일정은 어느 자체전과도 묶여 있지 않다.
    v1TeamInternalMatch: { findUnique: jest.fn().mockResolvedValue(null) },
    v1OutboxEvent: { createMany: jest.fn().mockResolvedValue({ count: 1 }), findMany: jest.fn().mockResolvedValue([]) },
    v1IdempotencyRecord: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'record-1' }),
      delete: jest.fn().mockResolvedValue({ id: 'expired-record' }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (operation: (transaction: typeof tx) => Promise<unknown>) => operation(tx)),
  };
  const module = await Test.createTestingModule({
    providers: [TeamSchedulesService, { provide: PrismaService, useValue: prisma }],
  }).compile();
  return { service: module.get(TeamSchedulesService), tx, prisma, schedule };
}

function expectNoDataWrites(tx: Awaited<ReturnType<typeof setup>>['tx']) {
  expect(tx.v1TeamSchedule.create).not.toHaveBeenCalled();
  expect(tx.v1OutboxEvent.createMany).not.toHaveBeenCalled();
  expect(tx.v1IdempotencyRecord.create).not.toHaveBeenCalled();
  expect(tx.$executeRaw.mock.calls.filter(([sql]) => /\b(?:UPDATE|INSERT|DELETE)\b/i.test(sql.join('')))).toHaveLength(0);
}

describe('TeamSchedulesService date order', () => {
  it.each([
    ['reversed', '2026-10-08T09:00:00+09:00'],
    ['equal instant with a different offset', '2026-10-08T01:00:00Z'],
    ['unparseable', 'invalid-date'],
  ])('rejects a %s create end before schedule, notice or result writes', async (_case, endAt) => {
    // Given an active manager and a fresh idempotency key.
    const { service, tx } = await setup();
    // When the create's end does not follow its start.
    const operation = service.create(manager, 'team-1', { ...createDto, endAt }, 'create-key');
    // Then the domain error reaches the caller and no data is written.
    await expect(operation).rejects.toMatchObject({
      status: 422, response: { code: 'SCHEDULE_INVALID_TIME_RANGE' },
    });
    expectNoDataWrites(tx);
  });

  it.each([
    { startAt: '2026-10-08T10:00:00+09:00', endAt: '2026-10-08T09:00:00+09:00' },
    { startAt: '2026-10-08T10:00:00+09:00', endAt: '2026-10-08T01:00:00Z' },
    { endAt: '2026-10-08T09:00:00+09:00' },
    { endAt: '2026-10-08T10:00:00+09:00' },
    { startAt: '2026-10-08T12:00:00+09:00' },
    { startAt: '2026-10-08T11:00:00+09:00' },
    { startAt: 'invalid-date' },
  ])('rejects an invalid effective PATCH range %j without SQL mutations', async (patch) => {
    // Given the persisted 10:00–11:00 schedule and current version.
    const { service, tx } = await setup();
    // When supplied dates are combined with the persisted dates.
    const operation = service.update(manager, 'team-1', 'schedule-1', { expectedVersion: 0, ...patch }, 'patch-key');
    // Then no schedule, attendance, notice or idempotency result is written.
    await expect(operation).rejects.toMatchObject({
      status: 422, response: { code: 'SCHEDULE_INVALID_TIME_RANGE' },
    });
    expectNoDataWrites(tx);
  });

  it('creates a valid overnight schedule with the actual parsed dates', async () => {
    // Given a next-day end whose clock time is earlier than the start.
    const dto = { ...createDto, startAt: '2026-10-08T23:00:00+09:00', endAt: '2026-10-09T01:00:00+09:00' };
    const { service, tx } = await setup({ startAt: new Date(dto.startAt), endAt: new Date(dto.endAt) });
    // When the manager creates it.
    const response = await service.create(manager, 'team-1', dto, 'create-key');
    // Then the valid instants, notice and idempotency result are persisted.
    expect(response).toMatchObject({ startAt: new Date(dto.startAt), endAt: new Date(dto.endAt), replayed: false });
    expect(tx.v1TeamSchedule.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      startAt: new Date(dto.startAt), endAt: new Date(dto.endAt),
    }) });
    expect(tx.v1OutboxEvent.createMany).toHaveBeenCalledTimes(1);
    expect(tx.v1IdempotencyRecord.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    { patch: { endAt: '2026-10-09T01:00:00+09:00' }, startAt: createDto.startAt, endAt: '2026-10-09T01:00:00+09:00' },
    { patch: { startAt: '2026-10-07T23:00:00+09:00' }, startAt: '2026-10-07T23:00:00+09:00', endAt: createDto.endAt },
    { patch: { title: 'Renamed training' }, startAt: createDto.startAt, endAt: createDto.endAt },
    { patch: { startAt: '2026-10-08T23:00:00+09:00', endAt: '2026-10-09T01:00:00+09:00' },
      startAt: '2026-10-08T23:00:00+09:00', endAt: '2026-10-09T01:00:00+09:00' },
  ])('persists a valid effective PATCH range %j using bound SQL parameters', async ({ patch, startAt, endAt }) => {
    // Given a current schedule and valid complete, partial or date-omitting patch.
    const { service, tx, schedule } = await setup();
    tx.v1TeamSchedule.findUniqueOrThrow.mockResolvedValueOnce(schedule).mockResolvedValue({
      ...schedule, ...patch, startAt: new Date(startAt), endAt: new Date(endAt), version: 1,
    });
    // When the manager applies the patch.
    const response = await service.update(manager, 'team-1', 'schedule-1', { expectedVersion: 0, ...patch }, 'patch-key');
    // Then SQL binds the effective dates and the caller sees the updated entity.
    expect(response).toMatchObject({ startAt: new Date(startAt), endAt: new Date(endAt), version: 1, replayed: false });
    expect(tx.$executeRaw).toHaveBeenNthCalledWith(2, expect.anything(),
      patch.title ?? schedule.title, new Date(startAt), new Date(endAt), null, null, 'TEAM', 'TRAINING', 'schedule-1', 0);
    expect(tx.v1IdempotencyRecord.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    { version: 1, state: V1ScheduleState.SCHEDULED, code: 'VERSION_CONFLICT' },
    { version: 1, state: V1ScheduleState.CANCELLED, code: 'VERSION_CONFLICT' },
    { version: 0, state: V1ScheduleState.COMPLETED, code: 'SCHEDULE_TERMINAL' },
  ])('preserves version/state precedence over invalid dates %j', async ({ code, ...overrides }) => {
    // Given a stale or terminal schedule.
    const { service, tx } = await setup(overrides);
    // When the invalid date patch is attempted.
    const operation = service.update(manager, 'team-1', 'schedule-1', reversedPatch, 'patch-key');
    // Then the existing gate wins and prevents data writes.
    await expect(operation).rejects.toMatchObject({ status: 409, response: { code } });
    expectNoDataWrites(tx);
  });

  it('checks the active account before starting an invalid PATCH transaction', async () => {
    // Given a suspended account.
    const { service, tx, prisma } = await setup();
    // When it submits an invalid patch.
    const operation = service.update({ ...manager, accountStatus: 'suspended' }, 'team-1', 'schedule-1', reversedPatch, 'patch-key');
    // Then account denial precedes any transaction or date validation.
    await expect(operation).rejects.toMatchObject({ status: 403, response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expectNoDataWrites(tx);
  });

  it('checks management permission before validating an invalid PATCH range', async () => {
    // Given an active team but no owner/manager membership.
    const { service, tx } = await setup();
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'team-1' }]).mockResolvedValueOnce([]);
    // When the account submits an invalid patch.
    const operation = service.update(manager, 'team-1', 'schedule-1', reversedPatch, 'patch-key');
    // Then the existing permission denial wins with no writes.
    await expect(operation).rejects.toMatchObject({ status: 403, response: { code: 'PERMISSION_DENIED' } });
    expectNoDataWrites(tx);
  });

  it('replays a committed PATCH before validating its historical invalid range', async () => {
    // Given a committed pre-fix idempotency response for these same dates.
    const { service, tx } = await setup();
    tx.v1IdempotencyRecord.findUnique.mockResolvedValue({
      payloadHash: canonicalGameCommandPayloadHash({ dto: reversedPatch }),
      responseBody: { id: 'schedule-1', version: 1 }, expiresAt: new Date('2099-01-01T00:00:00Z'),
    });
    // When the same command is retried.
    const response = await service.update(manager, 'team-1', 'schedule-1', reversedPatch, 'patch-key');
    // Then replay stays authoritative without checking or mutating the schedule.
    expect(response).toEqual({ id: 'schedule-1', version: 1, replayed: true });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expectNoDataWrites(tx);
  });

  it('preserves idempotency payload conflict before invalid date validation', async () => {
    // Given the key was used with a different command.
    const { service, tx } = await setup();
    tx.v1IdempotencyRecord.findUnique.mockResolvedValue({
      payloadHash: 'different-payload', responseBody: {}, expiresAt: new Date('2099-01-01T00:00:00Z'),
    });
    // When a reversed-date patch uses that key.
    const operation = service.update(manager, 'team-1', 'schedule-1', reversedPatch, 'patch-key');
    // Then idempotency conflict wins with no mutation.
    await expect(operation).rejects.toMatchObject({ status: 409, response: { code: 'IDEMPOTENCY_PAYLOAD_CONFLICT' } });
    expectNoDataWrites(tx);
  });

  it('checks the active account before starting an invalid create transaction', async () => {
    // Given a suspended account and a reversed-date command.
    const { service, tx, prisma } = await setup();
    const dto = { ...createDto, endAt: reversedPatch.endAt ?? createDto.endAt };
    // When the account creates a schedule.
    const operation = service.create({ ...manager, accountStatus: 'suspended' }, 'team-1', dto, 'create-key');
    // Then account denial wins without a transaction or data writes.
    await expect(operation).rejects.toMatchObject({ status: 403, response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expectNoDataWrites(tx);
  });

  it('checks management permission before validating an invalid create range', async () => {
    // Given an active team but no owner/manager membership.
    const { service, tx } = await setup();
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'team-1' }]).mockResolvedValueOnce([]);
    // When the account creates a reversed-date schedule.
    const operation = service.create(manager, 'team-1', { ...createDto, endAt: '2026-10-08T09:00:00+09:00' }, 'create-key');
    // Then permission denial wins without any schedule or notice writes.
    await expect(operation).rejects.toMatchObject({ status: 403, response: { code: 'PERMISSION_DENIED' } });
    expectNoDataWrites(tx);
  });

  it('replays a committed create before validating its historical invalid range', async () => {
    // Given a committed pre-fix result for the same reversed-date command.
    const { service, tx } = await setup();
    const dto = { ...createDto, endAt: '2026-10-08T09:00:00+09:00' };
    tx.v1IdempotencyRecord.findUnique.mockResolvedValue({
      payloadHash: canonicalGameCommandPayloadHash({ actorUserId: manager.id, teamId: 'team-1', dto }),
      responseBody: { id: 'schedule-1', version: 0 }, expiresAt: new Date('2099-01-01T00:00:00Z'),
    });
    // When the create is retried with its original key.
    const response = await service.create(manager, 'team-1', dto, 'create-key');
    // Then replay remains authoritative without permission or data queries.
    expect(response).toEqual({ id: 'schedule-1', version: 0, replayed: true });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expectNoDataWrites(tx);
  });
});

describe('TeamSchedulesService capacity guard', () => {
  it('rejects lowering capacity below the GOING count with a coded Korean message and the counts the web shows', async () => {
    // Given a capacity-8 schedule that already has 5 attending members.
    const { service, tx } = await setup({ capacity: 8 });
    tx.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
      [{ id: 'locked-row', count: sql.join('').includes('COUNT(*)') ? BigInt(5) : BigInt(0) }]);
    // When the manager lowers capacity to 3.
    const operation = service.update(manager, 'team-1', 'schedule-1', { expectedVersion: 0, capacity: 3 }, 'patch-key');
    // Then the 409 carries the domain code, details for the web copy, and a message that is not English.
    await expect(operation).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'SCHEDULE_CAPACITY_BELOW_GOING_COUNT',
        details: { capacity: 3, goingCount: 5 },
        message: expect.stringMatching(/[가-힣]/),
      },
    });
    expect(tx.$executeRaw.mock.calls.filter(([sql]) => /\bUPDATE\b/i.test(sql.join('')))).toHaveLength(0);
  });
});

describe('TeamSchedulesService time-change notice', () => {
  const FIXED_NOW = Date.parse('2026-10-01T00:00:00Z');
  const changedRows = (tx: Awaited<ReturnType<typeof setup>>['tx']) =>
    tx.v1OutboxEvent.createMany.mock.calls
      .flatMap(([args]) => args.data as Array<{ type: string; businessKey: string; payload: unknown }>)
      .filter((row) => row.type === 'SCHEDULE_CHANGED_NOTIFICATION');

  /** `unsent`: 이 일정에 아직 안 나간 시간 변경 알림 행의 payload(없으면 처음 고치는 것). */
  async function update(
    patch: Partial<UpdateScheduleDto>,
    next: { startAt?: string; endAt?: string } = {},
    unsent?: unknown,
    stored: Partial<V1TeamSchedule> = {},
  ) {
    const { service, tx, schedule } = await setup(stored);
    Object.assign(tx.v1TeamSchedule, { update: jest.fn() });
    tx.v1OutboxEvent.findMany.mockResolvedValue(unsent === undefined ? [] : [{ payload: unsent }]);
    tx.v1TeamSchedule.findUniqueOrThrow.mockResolvedValueOnce(schedule).mockResolvedValue({
      ...schedule, ...(next.startAt ? { startAt: new Date(next.startAt) } : {}), ...(next.endAt ? { endAt: new Date(next.endAt) } : {}), version: 1,
    });
    await service.update(manager, 'team-1', 'schedule-1', { expectedVersion: 0, ...patch }, 'patch-key');
    return { tx, schedule };
  }

  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW));
  afterEach(() => jest.restoreAllMocks());

  it('시작·종료 시각을 바꾸면 옛 시각과 새 시각을 담은 알림 행을 같은 트랜잭션에 남긴다', async () => {
    const patch = { startAt: '2026-10-08T12:00:00+09:00', endAt: '2026-10-08T13:00:00+09:00' };
    const { tx, schedule } = await update(patch, patch);

    expect(changedRows(tx)).toEqual([
      {
        businessKey: 'schedule:schedule-1:changed-notification:1',
        aggregateType: 'V1_TEAM_SCHEDULE',
        aggregateId: 'schedule-1',
        type: 'SCHEDULE_CHANGED_NOTIFICATION',
        payload: {
          scheduleId: 'schedule-1',
          actorUserId: 'manager-1',
          version: 1,
          previousStartAt: schedule.startAt.toISOString(),
          previousEndAt: schedule.endAt.toISOString(),
          startAt: new Date(patch.startAt).toISOString(),
          endAt: new Date(patch.endAt).toISOString(),
        },
        availableAt: new Date(FIXED_NOW + 60_000),
      },
    ]);
  });

  it('장소만 바꿔도 알림 행을 남긴다', async () => {
    const { tx } = await update({ placeName: '마포 풋살장' }, {});

    expect(changedRows(tx)).toHaveLength(1);
    expect(changedRows(tx)[0].payload).toMatchObject({ placeChanged: true });
  });

  it('아직 안 나간 알림이 있으면 그 행의 옛 시각을 이어받아 한 건으로 알린다(A→B→C 는 A→C)', async () => {
    const original = { previousStartAt: '2026-10-08T01:00:00.000Z', previousEndAt: '2026-10-08T02:00:00.000Z' };
    const patch = { startAt: '2026-10-09T12:00:00+09:00', endAt: '2026-10-09T13:00:00+09:00' };
    const b = { startAt: new Date('2026-10-08T05:00:00.000Z'), endAt: new Date('2026-10-08T06:00:00.000Z') };
    const { tx } = await update(patch, patch, { ...original, startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString() }, b);

    expect(tx.v1OutboxEvent.findMany).toHaveBeenCalledWith({
      where: { aggregateId: 'schedule-1', type: 'SCHEDULE_CHANGED_NOTIFICATION', status: { in: ['PENDING', 'RETRY', 'PROCESSING'] } },
      orderBy: { createdAt: 'asc' },
      select: { payload: true },
    });
    expect(changedRows(tx)).toHaveLength(1);
    expect(changedRows(tx)[0].payload).toMatchObject({ ...original, startAt: new Date(patch.startAt).toISOString() });
  });

  it('처음 시각으로 되돌린 수정(A→B→A)은 알릴 변화가 없어 알림 행을 만들지 않는다', async () => {
    const original = { previousStartAt: new Date(createDto.startAt).toISOString(), previousEndAt: new Date(createDto.endAt).toISOString() };
    const b = { startAt: new Date('2026-10-09T03:00:00.000Z'), endAt: new Date('2026-10-09T04:00:00.000Z') };
    const { tx } = await update(
      { startAt: createDto.startAt, endAt: createDto.endAt },
      {},
      { ...original, startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString() },
      b,
    );

    expect(changedRows(tx)).toHaveLength(0);
  });

  it('종료 시각만 바꿔도 알린다', async () => {
    const { tx } = await update({ endAt: '2026-10-08T12:00:00+09:00' });

    expect(changedRows(tx)).toHaveLength(1);
  });

  it('시각이 그대로인 수정(제목)과 같은 시각을 다시 보낸 수정은 알리지 않는다', async () => {
    const renamed = await update({ title: '이름만 바꿔요' });
    const same = await update({ startAt: createDto.startAt, endAt: createDto.endAt });

    expect(changedRows(renamed.tx)).toHaveLength(0);
    expect(changedRows(same.tx)).toHaveLength(0);
  });

  it('새 종료 시각이 이미 지난 수정은 알리지 않는다', async () => {
    const { tx } = await update({ startAt: '2026-09-20T10:00:00+09:00', endAt: '2026-09-20T11:00:00+09:00' });

    expect(changedRows(tx)).toHaveLength(0);
  });
});

describe('TeamSchedulesService hide cancelled schedule', () => {
  const updates = (tx: Awaited<ReturnType<typeof setup>>['tx']) =>
    tx.$executeRaw.mock.calls.filter(([sql]) => sql.join('').includes('UPDATE v1_team_schedules'));

  it.each([[true, true], [undefined, false]])('cancel 에 hide=%s 를 주면 숨김 시각을 %s 로 남긴다', async (hide, hidden) => {
    const { service, tx } = await setup();
    await service.cancel(manager, 'team-1', 'schedule-1', { expectedVersion: 0, cancelReason: '비', hide }, 'cancel-key');
    const [[sql, ...values]] = updates(tx);
    expect(sql.join('?')).toContain('hidden_at = CASE WHEN ? THEN CURRENT_TIMESTAMP END');
    expect(values).toContain(hidden);
  });

  it('취소된 일정은 숨기고 다시 표시할 수 있고, 취소 시각의 근거인 updated_at 은 건드리지 않는다', async () => {
    const { service, tx } = await setup({ state: V1ScheduleState.CANCELLED });
    await expect(service.setHidden(manager, 'team-1', 'schedule-1', { hidden: true })).resolves.toEqual({ hidden: true });
    await expect(service.setHidden(manager, 'team-1', 'schedule-1', { hidden: false })).resolves.toEqual({ hidden: false });
    expect(updates(tx)).toHaveLength(2);
    expect(updates(tx).every(([sql]) => !sql.join('').includes('updated_at'))).toBe(true);
  });

  it('대진이 다시 정해져 되살아나는 경기 일정은 숨김도 함께 푼다', async () => {
    const update = jest.fn();
    const tx = { v1TeamSchedule: { findUnique: jest.fn().mockResolvedValue({ id: 'schedule-1' }), update } };
    await upsertSchedule(tx as never, 'team-1', 'team-match-1', '8강', new Date('2026-10-08T01:00:00Z'), null);
    expect(update.mock.calls[0][0].data).toMatchObject({ state: 'SCHEDULED', hiddenAt: null });
  });

  it('취소하지 않은 일정은 숨길 수 없다', async () => {
    const { service, tx } = await setup();
    await expect(service.setHidden(manager, 'team-1', 'schedule-1', { hidden: true }))
      .rejects.toMatchObject({ status: 409, response: { code: 'SCHEDULE_NOT_CANCELLED' } });
    expect(updates(tx)).toHaveLength(0);
  });

  it('팀장·매니저가 아니면 숨길 수 없다', async () => {
    const { service, tx } = await setup({ state: V1ScheduleState.CANCELLED });
    tx.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
      (sql.join('').includes('v1_team_memberships') ? [] : [{ id: 'locked-row' }]));
    await expect(service.setHidden(manager, 'team-1', 'schedule-1', { hidden: true }))
      .rejects.toMatchObject({ status: 403, response: { code: 'PERMISSION_DENIED' } });
    expect(updates(tx)).toHaveLength(0);
  });
});

describe('TeamSchedulesService type change', () => {
  const updateCall = (tx: Awaited<ReturnType<typeof setup>>['tx']) =>
    tx.$executeRaw.mock.calls.find(([sql]) => sql.join('').includes('UPDATE v1_team_schedules'));

  it('훈련을 이벤트로 바꿔 저장하고, 종류만 바꾼 수정은 알리지 않는다', async () => {
    const { service, tx } = await setup();
    await service.update(manager, 'team-1', 'schedule-1', { expectedVersion: 0, type: 'EVENT' }, 'type-key');

    expect(updateCall(tx)).toContain('EVENT');
    expect(tx.v1OutboxEvent.createMany).not.toHaveBeenCalled();
  });

  it('팀매치가 만든 일정의 종류는 422 로 거절하고 아무것도 쓰지 않는다', async () => {
    const { service, tx } = await setup({ type: V1ScheduleType.MATCH, teamMatchId: 'team-match-1' });
    const operation = service.update(manager, 'team-1', 'schedule-1', { expectedVersion: 0, type: 'TRAINING' }, 'type-key');

    await expect(operation).rejects.toMatchObject({ status: 422, response: { code: 'SCHEDULE_MATCH_TYPE_SYSTEM_ONLY' } });
    expectNoDataWrites(tx);
  });

  it.each([['TRAINING', 0], ['EVENT', 0], ['MATCH', 1]])('수정 요청의 종류 %s 검증 오류는 %i건이다', async (type, errors) => {
    expect(await validate(plainToInstance(UpdateScheduleDto, { expectedVersion: 0, type }))).toHaveLength(errors);
  });
});
