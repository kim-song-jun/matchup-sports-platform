import { ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { OperationAuditWriterService } from '../../common/audit/operation-audit-writer.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  TournamentStaffAccessService,
  type TournamentStaffPrincipal,
} from '../../tournaments/staff/tournament-staff-access.service';
import {
  TournamentOperationsFieldsService,
  type TournamentOperationsFieldAuditContext,
} from './tournament-operations-fields.service';
import { kindAwareFindFirst } from '../../../test/helpers/kind-aware-find-first';
import { NotificationsService } from '../../notifications/notifications.service';
import * as scheduleNotice from '../../tournaments/fixture-schedule-notice';
import { isScheduleCapture, scheduleCaptureRows, toldTeams } from '../../../test/helpers/fixture-schedule-store';

const tournamentId = '00000000-0000-4000-8000-000000000001';
const fixtureId = '00000000-0000-4000-8000-000000000002';
const fieldId = '00000000-0000-4000-8000-000000000003';
const actorUserId = 'actor-1';

const audit = (requestId: string): TournamentOperationsFieldAuditContext => ({
  requestId,
  sourceIp: null,
});

function platformOpsPrincipal(): TournamentStaffPrincipal {
  return {
    userId: actorUserId,
    role: 'platform_ops',
    tournamentId,
    fixtureId: null,
    fieldOrCourtId: null,
    authorizationSubject: `platform_ops:${actorUserId}@0`,
    assignmentId: null,
    assignmentVersion: null,
    expiresAt: null,
  };
}

type FakeTx = ReturnType<typeof createFakeTx>;

function createFakeTx(initialFixtureFieldId: string | null) {
  const idempotency = new Map<string, { payloadHash: string; responseBody: unknown; expiresAt: Date }>();
  const fixture = { id: fixtureId, tournamentId, fieldId: initialFixtureFieldId,
    placeName: 'Court A', placeAddress: null, placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null,
    startAt: new Date('2026-12-05T10:00:00Z'), hostTeamId: 'team-a', approvedApplicantTeamId: 'team-b' };
  const bystander = { id: 'bystander-fixture', tournamentId, fieldId: 'other-field', placeName: 'Court Z',
    startAt: new Date('2026-12-05T12:00:00Z'), hostTeamId: 'team-c', approvedApplicantTeamId: 'team-d' };
  const fieldStore: Array<{ id: string; name: string; scopeKey: string; sortOrder: number; active: boolean; version: number; placeSnapshot?: unknown }> = [];

  type IdempotencyKeyParts = {
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    idempotencyKey: string;
  };
  const idempotencyKey = (w: IdempotencyKeyParts) =>
    [w.actorUserId, w.action, w.resourceType, w.resourceId, w.idempotencyKey].join('::');

  return {
    idempotency,
    fixture,
    fieldStore,
    $executeRaw: jest.fn().mockResolvedValue(undefined),
    v1IdempotencyRecord: {
      findUnique: jest.fn(async ({ where }: { where: { actorUserId_action_resourceType_resourceId_idempotencyKey: IdempotencyKeyParts } }) => {
        const record = idempotency.get(idempotencyKey(where.actorUserId_action_resourceType_resourceId_idempotencyKey));
        return record ?? null;
      }),
      // `recordIdempotency()` calls upsert(), not create() -- a plain create()
      // races two concurrent first-attempts of the same key into a unique
      // violation. The stub mirrors real upsert semantics (update the existing
      // row when the key is already present, otherwise insert) so a service
      // that regressed back to create-only would fail here.
      upsert: jest.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { actorUserId_action_resourceType_resourceId_idempotencyKey: IdempotencyKeyParts };
          create: IdempotencyKeyParts & { payloadHash: string; responseBody: unknown; expiresAt: Date };
          update: { payloadHash: string; responseBody: unknown; expiresAt: Date };
        }) => {
          const key = idempotencyKey(where.actorUserId_action_resourceType_resourceId_idempotencyKey);
          const existing = idempotency.get(key);
          const next = existing
            ? {
                payloadHash: update.payloadHash,
                responseBody: update.responseBody,
                expiresAt: update.expiresAt,
              }
            : {
                payloadHash: create.payloadHash,
                responseBody: create.responseBody,
                expiresAt: create.expiresAt,
              };
          idempotency.set(key, next);
          return { id: 'idem-1' };
        },
      ),
    },
    v1TournamentField: {
      findMany: jest.fn(async () => fieldStore),
      // finding #76: create()가 이름 중복을 먼저 findFirst로 확인한다. 기본값은
      // "중복 없음"(null) -- 이름 중복 자체를 검증하는 케이스만 아래에서 override한다.
      findFirst: jest.fn(async (): Promise<{ id: string } | null> => null),
      create: jest.fn(async ({ data }: { data: { scopeKey: string; name: string; sortOrder: number; placeSnapshot?: unknown } }) => {
        const row = {
        id: `00000000-0000-4000-8000-${String(fieldStore.length + 10).padStart(12, '0')}`,
        tournamentId,
        scopeKey: data.scopeKey,
        name: data.name,
        sortOrder: data.sortOrder,
        active: true,
        version: 0,
        placeSnapshot: data.placeSnapshot,
        };
        fieldStore.push(row);
        return row;
      }),
      findUnique: jest.fn(async () => ({
        id: fieldId,
        tournamentId,
        scopeKey: 'court-a',
        name: 'Court A',
        sortOrder: 0,
        active: true,
        version: 0,
      })),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    $queryRaw: jest.fn(async (query: { sql: string } | TemplateStringsArray) => ('sql' in query ? query.sql : query.join(' ')).includes('FROM v1_team_matches')
      ? [{ fieldId: fixture.fieldId, deletedAt: null }]
      : [{ id: 'canonical-game' }]),
    v1TournamentMatchDetails: {
      findUnique: jest.fn(async () => ({
        tournamentId: fixture.tournamentId,
        teamMatch: { id: fixture.id, fieldId: fixture.fieldId, deletedAt: null, game: { id: 'canonical-game', sourceType: 'TEAM_MATCH' } },
      })),
    },
    v1TeamMatch: {
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        isScheduleCapture(where) ? scheduleCaptureRows([fixture, bystander], where) : [fixture]),
      findUniqueOrThrow: jest.fn(async () => fixture),
      findUnique: jest.fn(async () => ({
        ...fixture,
        id: fixture.id,
        tournamentId: fixture.tournamentId,
        leagueId: null,
        fieldId: fixture.fieldId,
        deletedAt: null,
        tournament: { kind: 'regular_tournament' },
        tournamentDetails: { tournamentId: fixture.tournamentId, teamMatchId: fixture.id },
        game: { id: 'canonical-game', sourceType: 'TEAM_MATCH' },
      })),
      updateMany: jest.fn(async ({ where, data }: { where: { fieldId: string | null }; data: { fieldId: string | null } }) => {
        if (where.fieldId !== fixture.fieldId) {
          return { count: 0 };
        }
        Object.assign(fixture, data);
        return { count: 1 };
      }),
    },
    v1OperationAudit: {
      create: jest.fn(async () => ({ id: 'audit-1' })),
    },
  };
}

async function buildHarness(options: {
  assertAccess: jest.Mock;
  fixtureFieldId?: string | null;
}) {
  const tx = createFakeTx(options.fixtureFieldId ?? null);
  const prisma = {
    $transaction: jest.fn(async (callback: (tx: FakeTx) => Promise<unknown>) => callback(tx)),
    v1Tournament: { findFirst: jest.fn().mockResolvedValue({ id: tournamentId }) },
  };

  const moduleRef = await Test.createTestingModule({
    providers: [
      TournamentOperationsFieldsService,
      { provide: PrismaService, useValue: prisma },
      { provide: TournamentStaffAccessService, useValue: { assertAccess: options.assertAccess } },
      { provide: NotificationsService, useValue: { emitToManyDeferred: jest.fn() } },
      OperationAuditWriterService,
    ],
  }).compile();

  return { service: moduleRef.get(TournamentOperationsFieldsService), moduleRef, prisma, tx };
}

describe('TournamentOperationsFieldsService', () => {
  let notify: jest.SpyInstance;
  beforeEach(() => { notify = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined); });
  afterEach(() => notify.mockRestore());

  it('requires a name for explicit assigned-name synchronization before opening a transaction', async () => {
    const { service, moduleRef, prisma } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()) });
    try {
      await expect(service.update(actorUserId, tournamentId, fieldId, { expectedVersion: 0, syncAssignedFixtures: true }, audit('name-required')))
        .rejects.toMatchObject({ response: { code: 'FIELD_NAME_REQUIRED' } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    } finally { await moduleRef.close(); }
  });
  it('explicit rename synchronizes assigned names, preserving location/time and idempotent replay', async () => {
    const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: fieldId });
    const before = { id: fieldId, tournamentId, scopeKey: 'court-a', name: 'Court A', sortOrder: 0, active: true, version: 0 };
    tx.v1TournamentField.findUnique.mockResolvedValueOnce(before).mockResolvedValueOnce({ ...before, name: '새 구장', version: 1 });
    tx.v1TournamentField.updateMany.mockResolvedValue({ count: 1 });
    const match = Object.assign(tx.fixture, { placeName: 'Court A', placeAddress: '보존할 주소', placeLatitude: 37.5, placeLongitude: 127, startAt: new Date('2026-11-21T01:00:00Z') });
    const input = { expectedVersion: 0, name: ' 새 구장 ', syncAssignedFixtures: true };
    try {
      const first = await service.update(actorUserId, tournamentId, fieldId, input, audit('rename-assigned'));
      const replay = await service.update(actorUserId, tournamentId, fieldId, input, audit('rename-assigned'));
      expect(replay).toEqual(first);
      expect(first).toMatchObject({ id: fieldId, name: '새 구장', version: 1 });
      expect(match).toMatchObject({ fieldId, placeName: '새 구장', placeAddress: '보존할 주소', placeLatitude: 37.5, placeLongitude: 127, startAt: new Date('2026-11-21T01:00:00Z') });
      expect(tx.v1TeamMatch.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.v1TeamMatch.updateMany).toHaveBeenCalledWith({ where: { tournamentId, fieldId, deletedAt: null }, data: { placeName: '새 구장' } });
    } finally { await moduleRef.close(); }
  });
  describe('경기 일정 알림', () => {
    const fieldBefore = { id: fieldId, tournamentId, scopeKey: 'court-a', name: 'Court A', sortOrder: 0, active: true, version: 0 };

    it('필드 배정으로 경기 장소가 바뀌면 그 경기의 두 팀에게 한 번 알리고, 같은 요청 재실행과 장소가 그대로인 재배정은 알리지 않는다', async () => {
      const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()) });
      tx.fixture.placeName = '이전 구장';
      try {
        await service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('notice-assign'));
        expect(notify).toHaveBeenCalledTimes(1);
        const [, input] = notify.mock.calls[0];
        expect(input.competitionId).toBe(tournamentId);
        expect(toldTeams(input)).toEqual(['team-a', 'team-b']);
        await service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('notice-assign'));
        await service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('notice-assign-again'));
        expect(notify).toHaveBeenCalledTimes(1);
      } finally { await moduleRef.close(); }
    });

    it('충돌로 거절된 배정은 알리지 않는다', async () => {
      const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: null });
      tx.v1TeamMatch.updateMany.mockResolvedValueOnce({ count: 0 });
      try {
        await expect(service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('notice-conflict'))).rejects.toBeInstanceOf(ConflictException);
        expect(notify).not.toHaveBeenCalled();
      } finally { await moduleRef.close(); }
    });

    it('이름 바꾸기에 배정된 경기의 장소 이름 동기화를 켜면 그 필드의 경기 두 팀만 알리고, 끄면 알리지 않는다', async () => {
      const synced = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: fieldId });
      synced.tx.v1TournamentField.findUnique.mockResolvedValueOnce(fieldBefore).mockResolvedValueOnce({ ...fieldBefore, name: '새 구장', version: 1 });
      synced.tx.v1TournamentField.updateMany.mockResolvedValue({ count: 1 });
      try {
        await synced.service.update(actorUserId, tournamentId, fieldId, { expectedVersion: 0, name: '새 구장', syncAssignedFixtures: true }, audit('notice-rename-sync'));
        expect(notify).toHaveBeenCalledTimes(1);
        expect(toldTeams(notify.mock.calls[0][1])).toEqual(['team-a', 'team-b']);
      } finally { await synced.moduleRef.close(); }

      notify.mockClear();
      const plain = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: fieldId });
      plain.tx.v1TournamentField.findUnique.mockResolvedValueOnce(fieldBefore).mockResolvedValueOnce({ ...fieldBefore, name: '새 구장', version: 1 });
      plain.tx.v1TournamentField.updateMany.mockResolvedValue({ count: 1 });
      try {
        await plain.service.update(actorUserId, tournamentId, fieldId, { expectedVersion: 0, name: '새 구장' }, audit('notice-rename-plain'));
        expect(notify).not.toHaveBeenCalled();
      } finally { await plain.moduleRef.close(); }
    });

    it('배정된 경기가 없는 필드의 이름을 동기화해도 알릴 경기가 없다', async () => {
      const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: null });
      tx.v1TournamentField.findUnique.mockResolvedValueOnce(fieldBefore).mockResolvedValueOnce({ ...fieldBefore, name: '새 구장', version: 1 });
      tx.v1TournamentField.updateMany.mockResolvedValue({ count: 1 });
      tx.v1TeamMatch.findMany.mockResolvedValueOnce([]);
      try {
        await service.update(actorUserId, tournamentId, fieldId, { expectedVersion: 0, name: '새 구장', syncAssignedFixtures: true }, audit('notice-rename-empty'));
        expect(notify).not.toHaveBeenCalled();
      } finally { await moduleRef.close(); }
    });

    it('경기 장소 가져오기는 경기 일정을 바꾸지 않으므로 알리지 않는다', async () => {
      const { service, moduleRef } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()) });
      try {
        await service.importFixturePlaces(actorUserId, tournamentId, audit('notice-import'));
        expect(notify).not.toHaveBeenCalled();
      } finally { await moduleRef.close(); }
    });
  });

  it('경기 장소를 이름별로 가져오며 재실행·다른 주소·미정 장소·기존 배정을 보존한다', async () => {
    const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: fieldId });
    tx.v1TeamMatch.findMany.mockResolvedValue([
      { ...tx.fixture, placeName: ' A구장 ' }, { ...tx.fixture, placeName: 'A구장' },
      { ...tx.fixture, placeName: 'B구장', placeAddress: '주소1' },
      { ...tx.fixture, placeName: 'B구장', placeAddress: '주소2' },
      { ...tx.fixture, placeName: '장소 미정' },
    ] as never);
    try {
      await expect(service.importFixturePlaces(actorUserId, tournamentId, audit('import-1'))).resolves.toEqual({ addedCount: 2, existingCount: 0, updatedCount: 0 });
      expect(tx.fieldStore.map((field) => field.name)).toEqual(['A구장', 'B구장']);
      expect(tx.fieldStore[0].placeSnapshot).toMatchObject({ name: 'A구장' });
      expect(tx.fieldStore[1].placeSnapshot).toBeUndefined();
      expect(tx.fixture.fieldId).toBe(fieldId);
      expect(tx.fixture.placeName).toBe('Court A');
      await expect(service.importFixturePlaces(actorUserId, tournamentId, audit('import-2'))).resolves.toEqual({ addedCount: 0, existingCount: 2, updatedCount: 0 });
      expect(tx.fieldStore).toHaveLength(2);
      await expect(service.importFixturePlaces(actorUserId, tournamentId, audit('import-1'))).resolves.toEqual({ addedCount: 2, existingCount: 0, updatedCount: 0 });
      expect(tx.fieldStore).toHaveLength(2);
    } finally { await moduleRef.close(); }
  });

  it('같은 이름의 다른 주소가 추가되면 공용 장소만 해제하고 경기와 배정은 보존한다', async () => {
    const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: fieldId });
    const place = { name: 'Court A', address: '주소1', latitude: null, longitude: null, provider: null, providerPlaceId: null };
    tx.fieldStore.push({ id: fieldId, name: 'Court A', scopeKey: 'court-a', sortOrder: 0, active: true, version: 0, placeSnapshot: place });
    const original = { ...tx.fixture };
    tx.v1TeamMatch.findMany.mockResolvedValue([
      { ...tx.fixture, placeAddress: '주소1' }, { ...tx.fixture, placeAddress: '주소2' },
    ] as never);
    tx.v1TournamentField.updateMany.mockImplementation(async (...args: unknown[]) => {
      const { where, data } = args[0] as { where: { id: string; version: number }; data: { placeSnapshot: unknown } };
      const row = tx.fieldStore.find((field) => field.id === where.id && field.version === where.version);
      if (!row) return { count: 0 };
      row.placeSnapshot = data.placeSnapshot === Prisma.DbNull ? null : data.placeSnapshot;
      row.version++;
      return { count: 1 };
    });
    try {
      await expect(service.importFixturePlaces(actorUserId, tournamentId, audit('conflicting-addresses'))).resolves.toEqual({ addedCount: 0, existingCount: 1, updatedCount: 1 });
      expect(tx.fieldStore[0]).toMatchObject({ id: fieldId, placeSnapshot: null, version: 1 });
      expect(tx.fixture).toEqual(original);
      expect(tx.v1TeamMatch.updateMany).not.toHaveBeenCalled();
      await expect(service.importFixturePlaces(actorUserId, tournamentId, audit('conflicting-addresses-again'))).resolves.toEqual({ addedCount: 0, existingCount: 1, updatedCount: 0 });
      expect(tx.v1TournamentField.updateMany).toHaveBeenCalledTimes(1);
    } finally { await moduleRef.close(); }
  });

  it('미배정 경기를 이름으로 연결하며 실제 주소·좌표는 변경하지 않는다', async () => {
    const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()) });
    const before = { ...tx.fixture };
    try {
      await service.importFixturePlaces(actorUserId, tournamentId, audit('link-unassigned'));
      expect(tx.fixture).toEqual({ ...before, fieldId: tx.fieldStore[0].id });
      await service.importFixturePlaces(actorUserId, tournamentId, audit('link-unassigned-again'));
      expect(tx.v1TeamMatch.updateMany).toHaveBeenCalledTimes(1);
    } finally { await moduleRef.close(); }
  });

  it('장소가 있는 경기의 필드만 따로 해제하지 않고 주소·배정을 보존한다', async () => {
    const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()), fixtureFieldId: fieldId });
    const before = { ...tx.fixture };
    try {
      await expect(service.clearFixtureField(actorUserId, tournamentId, fixtureId, audit('clear-linked-place'))).rejects.toMatchObject({ response: { code: 'FIELD_PLACE_LINK_REQUIRED' } });
      expect(tx.fixture).toEqual(before);
      expect(tx.v1TeamMatch.updateMany).not.toHaveBeenCalled();
    } finally { await moduleRef.close(); }
  });

  it('디렉터에게 경기 장소 가져오기 권한을 새로 부여하지 않는다', async () => {
    const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue({ ...platformOpsPrincipal(), role: 'tournament_director' }) });
    try {
      await expect(service.importFixturePlaces(actorUserId, tournamentId, audit('import-director'))).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.fieldStore).toHaveLength(0);
    } finally { await moduleRef.close(); }
  });

  it('필드 배정은 장소도 함께 저장하고 동일한 요청 재실행은 추가 쓰기를 하지 않는다', async () => {
    const { service, moduleRef, tx } = await buildHarness({ assertAccess: jest.fn().mockResolvedValue(platformOpsPrincipal()) });
    tx.fixture.placeName = '이전 구장';
    try {
      await service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('assign-place'));
      expect(tx.fixture).toMatchObject({ fieldId, placeName: 'Court A', placeLatitude: null, placeLongitude: null });
      await service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('assign-place'));
      expect(tx.v1TeamMatch.updateMany).toHaveBeenCalledTimes(1);
    } finally { await moduleRef.close(); }
  });

  // Finding #8 -- authorization TOCTOU: a revoke that has already committed
  // must be visible to the recheck performed as the FIRST STATEMENT INSIDE
  // the write transaction (not a pre-check that gates whether the
  // transaction is even opened), and no fixture row may be touched.
  //
  // A prior version of this test mocked `assertAccess` with
  // `mockRejectedValue` (always rejects) and asserted only that the promise
  // rejected and that canonical TeamMatch/Details persistence methods were
  // never called. That passes identically whether the recheck runs BEFORE
  // `this.prisma.$transaction(...)` is even called (the pre-fix arrangement)
  // or, as shipped, AFTER `$transaction` has already opened: either way, an
  // unconditionally-rejecting `assertAccess` throws before any `tx` method
  // runs, so the old assertions cannot tell the two arrangements apart.
  //
  // This version additionally tracks call ORDER between `prisma.$transaction`
  // opening and `assertAccess` rejecting, plus asserts `prisma.$transaction`
  // WAS invoked despite the ultimate rejection. If `assignFixtureField` ever
  // reverts to checking access BEFORE `return this.prisma.$transaction(...)`
  // (moving the `assertAccess` call back above that line), the rejection
  // would happen first and `this.prisma.$transaction` would never be called
  // at all -- `order` would be only `['access-recheck']` and
  // `prisma.$transaction` would have 0 calls, failing both new assertions
  // below even though the old assertions would still pass.
  it('assignFixtureField opens the transaction BEFORE rechecking access -- a revoke that lands before the recheck aborts the write instead of a pre-transaction check masking whether the recheck runs inside it', async () => {
    const order: string[] = [];
    const assertAccess = jest.fn(async () => {
      order.push('access-recheck');
      throw new ForbiddenException({ code: 'ASSIGNMENT_REVOKED', message: 'revoked' });
    });
    const { service, moduleRef, tx, prisma } = await buildHarness({ assertAccess, fixtureFieldId: null });
    prisma.$transaction.mockImplementation(async (callback: (tx: FakeTx) => Promise<unknown>) => {
      order.push('transaction-opened');
      return callback(tx);
    });

    try {
      await expect(
        service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('req-1')),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // The transaction must already be open by the time the recheck runs and rejects --
      // proving the recheck executes as the first statement INSIDE assignFixtureField's
      // `$transaction` callback, not as a gate deciding whether `$transaction` is even called.
      expect(order).toEqual(['transaction-opened', 'access-recheck']);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(assertAccess).toHaveBeenCalledTimes(1);
      expect(tx.v1TeamMatch.updateMany).not.toHaveBeenCalled();
      expect(tx.v1TournamentMatchDetails.findUnique).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  // Public league operations use the same field surface as tournament operations.
  it('리그 id 에도 필드를 만들 수 있다 — 모든 competition kind 가 같은 운영 필드 surface 를 쓴다', async () => {
    const assertAccess = jest.fn().mockResolvedValue(platformOpsPrincipal());
    const { service, moduleRef, prisma, tx } = await buildHarness({ assertAccess, fixtureFieldId: null });
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: tournamentId, kind: 'regular_league' }),
    );

    await expect(service.create(
      actorUserId,
      tournamentId,
      { scopeKey: 'A', name: 'A구장', sortOrder: 1 },
      audit('req-league'),
    )).resolves.toMatchObject({ tournamentId, scopeKey: 'A', name: 'A구장' });

    expect(tx.v1TournamentField.create).toHaveBeenCalledTimes(1);
    expect(tx.v1OperationAudit.create).toHaveBeenCalledTimes(1);
    await moduleRef.close();
  });

  // Finding #8 -- lost update: two operators who both observed fieldId=null
  // must not both succeed. The CAS predicate losing (count !== 1) must
  // surface as a conflict, not a silently accepted overwrite or audit event.
  it('assignFixtureField returns 409 when the CAS predicate no longer matches (lost-update race)', async () => {
    const assertAccess = jest.fn().mockResolvedValue(platformOpsPrincipal());
    const { service, moduleRef, tx } = await buildHarness({ assertAccess, fixtureFieldId: null });
    // Force the CAS to lose regardless of the observed value, simulating a
    // concurrent winner that already moved the row.
    tx.v1TeamMatch.updateMany.mockResolvedValueOnce({ count: 0 });

    try {
      const promise = service.assignFixtureField(actorUserId, tournamentId, fixtureId, { fieldId }, audit('req-2'));
      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toMatchObject({
        response: { code: 'FIXTURE_FIELD_ASSIGNMENT_CONFLICT' },
      });
      expect(tx.v1OperationAudit.create).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  // Finding #9 -- Idempotency-Key must be real idempotency: replaying the
  // same key and the same body must return the original result without
  // re-applying the mutation (the underlying create() must run only once).
  it('create() replays the original response for a repeated Idempotency-Key with the same body', async () => {
    const assertAccess = jest.fn().mockResolvedValue(platformOpsPrincipal());
    const { service, moduleRef, tx } = await buildHarness({ assertAccess });
    const dto = { scopeKey: 'court-a', name: 'Court A', sortOrder: 0 };

    try {
      const first = await service.create(actorUserId, tournamentId, dto, audit('same-key'));
      const second = await service.create(actorUserId, tournamentId, dto, audit('same-key'));

      expect(second).toEqual(first);
      expect(tx.v1TournamentField.create).toHaveBeenCalledTimes(1);
    } finally {
      await moduleRef.close();
    }
  });

  // Finding #9 -- reusing the same key with a materially different body must
  // be rejected, not silently treated as a fresh mutation or a valid replay.
  it('create() rejects a repeated Idempotency-Key when the request body changed', async () => {
    const assertAccess = jest.fn().mockResolvedValue(platformOpsPrincipal());
    const { service, moduleRef, tx } = await buildHarness({ assertAccess });

    try {
      await service.create(
        actorUserId,
        tournamentId,
        { scopeKey: 'court-a', name: 'Court A', sortOrder: 0 },
        audit('reused-key'),
      );

      await expect(
        service.create(
          actorUserId,
          tournamentId,
          { scopeKey: 'court-b', name: 'Court B', sortOrder: 1 },
          audit('reused-key'),
        ),
      ).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_PAYLOAD_CONFLICT' } });

      expect(tx.v1TournamentField.create).toHaveBeenCalledTimes(1);
    } finally {
      await moduleRef.close();
    }
  });

  // finding #76 -- 이름에는 DB unique 제약이 없어 클라이언트 가드를 우회하면(직접 API
  // 호출, 오래된 목록을 들고 있는 두 번째 기기 등) 동명 필드가 그대로 생겼다. 서버가
  // 대소문자 무시 비교로 한 번 더 막아야 한다.
  it('create() rejects a name that already exists in this tournament (case-insensitive)', async () => {
    const assertAccess = jest.fn().mockResolvedValue(platformOpsPrincipal());
    const { service, moduleRef, tx } = await buildHarness({ assertAccess });
    tx.v1TournamentField.findFirst = jest.fn(async () => ({ id: 'existing-field' }));

    try {
      await expect(
        service.create(
          actorUserId,
          tournamentId,
          { scopeKey: 'court-b', name: '  court a  ', sortOrder: 1 },
          audit('dup-name-key'),
        ),
      ).rejects.toMatchObject({ response: { code: 'FIELD_NAME_DUPLICATE' } });

      expect(tx.v1TournamentField.create).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  // Finding #16.1 -- an empty patch must not fabricate a new version/audit
  // row; the request is rejected before any write is attempted.
  it('update() rejects an empty patch body without touching the database', async () => {
    const assertAccess = jest.fn().mockResolvedValue(platformOpsPrincipal());
    const { service, moduleRef, prisma, tx } = await buildHarness({ assertAccess });

    try {
      await expect(
        service.update(actorUserId, tournamentId, fieldId, { expectedVersion: 0 }, audit('req-3')),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.v1TournamentField.updateMany).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  // Finding #16.2 -- field-list ordering must be total: `id` is the final
  // tie-breaker after sortOrder/createdAt so two fields with identical
  // sortOrder and createdAt still resolve to one deterministic order.
  it('list() orders by id as the final tie-breaker', async () => {
    const assertAccess = jest.fn().mockResolvedValue(platformOpsPrincipal());
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      v1TournamentField: { findMany },
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ id: tournamentId }) },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        TournamentOperationsFieldsService,
        { provide: PrismaService, useValue: prisma },
        { provide: TournamentStaffAccessService, useValue: { assertAccess } },
        { provide: NotificationsService, useValue: { emitToManyDeferred: jest.fn() } },
        OperationAuditWriterService,
      ],
    }).compile();

    try {
      await moduleRef.get(TournamentOperationsFieldsService).list(actorUserId, tournamentId);
      const call = findMany.mock.calls[0][0] as { orderBy: readonly Record<string, string>[] };
      expect(call.orderBy.at(-1)).toEqual({ id: 'asc' });
    } finally {
      await moduleRef.close();
    }
  });
});
