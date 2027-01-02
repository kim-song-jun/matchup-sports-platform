import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { V1CompetitionKind } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminContextService } from '../common/admin-context.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TournamentSlotService } from './slots/tournament-slot.service';
import { AdminRegistrationsService } from './admin-registrations.service';

const opsAuth = {
  id: 'ops-user-id',
  email: 'ops@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const supportAuth = {
  id: 'support-user-id',
  email: 'support@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const nonAdminAuth = {
  id: 'plain-user-id',
  email: 'user@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const opsAdminRecord = {
  id: 'ops-admin-id',
  userId: 'ops-user-id',
  adminRole: 'ops' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};
const supportAdminRecord = {
  id: 'support-admin-id',
  userId: 'support-user-id',
  adminRole: 'support' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};

function makeGlobalRow(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-31T08:00:00.000Z');
  return {
    id: 'reg-1',
    tournamentId: 'tour-1',
    teamId: 'team-1',
    appliedByUserId: 'user-1',
    status: 'awaiting_payment',
    depositorName: '홍길동',
    agreedRules: true,
    agreedPrivacy: true,
    agreedRefund: true,
    agreedMediaConsent: false,
    confirmedByAdminUserId: null,
    confirmedAt: null,
    rosterLockedAt: null,
    rosterDeadlineOverrideAt: null,
    cancelRequestedAt: null,
    cancelPreviousStatus: null,
    cancelReason: null,
    adminCancelReason: null,
    cancelOutcome: null,
    entrySource: 'applied',
    adjustmentNote: null,
    rosterAutoConfirmedAt: null,
    createdAt: now,
    updatedAt: now,
    payment: {
      id: 'pay-1',
      registrationId: 'reg-1',
      method: 'bank_transfer',
      status: 'ready',
      amount: 120000,
      paidAt: null,
      confirmedByAdminUserId: null,
    },
    team: { name: '성수FC' },
    tournament: {
      id: 'tour-1',
      title: '겨울 풋살컵',
      kind: V1CompetitionKind.regular_tournament,
      status: 'open',
      entryFee: 120000,
      teamCount: 16,
      maxTeams: null,
      minPlayers: 6,
      rosterDeadlineAt: new Date('2027-01-10T14:59:59.000Z'),
    },
    _count: { players: 5 },
    ...overrides,
  };
}

describe('AdminRegistrationsService.listGlobal', () => {
  let service: AdminRegistrationsService;
  let notifications: { emitNotification: jest.Mock };
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1TournamentRegistration: { findMany: jest.Mock; groupBy: jest.Mock; count: jest.Mock; updateMany: jest.Mock };
    v1TournamentPayment: { updateMany: jest.Mock };
    v1AdminActionLog: { createMany: jest.Mock };
    v1StatusChangeLog: { createMany: jest.Mock };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    notifications = { emitNotification: jest.fn() };
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1TournamentRegistration: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1TournamentPayment: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1AdminActionLog: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1StatusChangeLog: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminRegistrationsService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: TournamentSlotService, useValue: { releaseForRegistrationInTx: jest.fn() } },
      ],
    }).compile();

    service = module.get(AdminRegistrationsService);
  });

  it('rejects non-admin callers with 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.listGlobal(nonAdminAuth, {})).rejects.toThrow(ForbiddenException);
  });

  it('allows support admins to read and defaults to actionable statuses excluding deleted competitions', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([makeGlobalRow()]);
    prisma.v1TournamentRegistration.groupBy
      .mockResolvedValueOnce([
        { status: 'awaiting_payment', _count: { _all: 3 } },
        { status: 'payment_checking', _count: { _all: 2 } },
        { status: 'paid', _count: { _all: 1 } },
        { status: 'cancel_requested', _count: { _all: 4 } },
        { status: 'confirmed', _count: { _all: 9 } },
        { status: 'waitlisted', _count: { _all: 1 } },
      ])
      .mockResolvedValueOnce([
        { tournamentId: 'tour-1', status: 'confirmed', _count: { _all: 9 } },
        { tournamentId: 'tour-1', status: 'awaiting_payment', _count: { _all: 3 } },
        { tournamentId: 'tour-1', status: 'payment_checking', _count: { _all: 2 } },
        { tournamentId: 'tour-1', status: 'paid', _count: { _all: 1 } },
      ]);

    const res = await service.listGlobal(supportAuth, {});

    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tournament: { deletedAt: null },
          status: { in: ['awaiting_payment', 'payment_checking', 'paid', 'cancel_requested'] },
        }),
        take: 31,
      }),
    );
    expect(res.summary).toEqual({
      total: 20,
      actionableTotal: 10,
      awaitingPayment: 3,
      paymentChecking: 2,
      paid: 1,
      cancelRequested: 4,
      confirmed: 9,
      waitlisted: 1,
    });
    expect(res.items[0]).toMatchObject({
      id: 'reg-1',
      teamName: '성수FC',
      tournamentTitle: '겨울 풋살컵',
      tournamentStatus: 'open',
      competitionKind: 'tournament',
      tournamentEntryFee: 120000,
      tournamentTeamCount: 16,
      tournamentConfirmedCount: 9,
      tournamentReservedCount: 15,
      tournamentMinPlayers: 6,
      playerCount: 5,
    });
    expect(res.pageInfo).toEqual({ nextCursor: null, hasNext: false });
  });

  it('filters kind=league, maps capacity via maxTeams, keeps minPlayers, applies q search, and supports cursor pagination', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    const leagueRow1 = makeGlobalRow({
      id: 'reg-l1',
      tournamentId: 'lg-1',
      status: 'payment_checking',
      tournament: {
        id: 'lg-1',
        title: 'TWL 1부 리그',
        kind: V1CompetitionKind.regular_league,
        status: 'in_progress',
        entryFee: 0,
        teamCount: 8,
        maxTeams: 12,
        minPlayers: 6,
        rosterDeadlineAt: null,
      },
    });
    const leagueRow2 = makeGlobalRow({ id: 'reg-l2', tournamentId: 'lg-1' });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([leagueRow1, leagueRow2]);
    prisma.v1TournamentRegistration.groupBy
      .mockResolvedValueOnce([{ status: 'payment_checking', _count: { _all: 2 } }])
      .mockResolvedValueOnce([
        { tournamentId: 'lg-1', status: 'confirmed', _count: { _all: 5 } },
        { tournamentId: 'lg-1', status: 'payment_checking', _count: { _all: 2 } },
      ]);

    const res = await service.listGlobal(opsAuth, {
      kind: 'league',
      scope: 'all',
      q: 'TWL',
      limit: 1,
      cursor: 'prev-cursor',
    });

    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tournament: { deletedAt: null, kind: V1CompetitionKind.regular_league },
          status: { not: 'draft' },
          OR: [
            { team: { name: { contains: 'TWL', mode: 'insensitive' } } },
            { depositorName: { contains: 'TWL', mode: 'insensitive' } },
            { tournament: { title: { contains: 'TWL', mode: 'insensitive' } } },
          ],
        }),
        take: 2,
        cursor: { id: 'prev-cursor' },
        skip: 1,
      }),
    );
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      id: 'reg-l1',
      competitionKind: 'league',
      tournamentStatus: 'in_progress',
      tournamentTeamCount: 12,
      tournamentConfirmedCount: 5,
      tournamentReservedCount: 7,
      tournamentMinPlayers: 6,
      tournamentRosterDeadlineAt: null,
    });
    expect(res.pageInfo).toEqual({ nextCursor: 'reg-l1', hasNext: true });
  });

  it('pendingCount returns unified actionable count across both tournaments and leagues', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    prisma.v1TournamentRegistration.count.mockResolvedValue(7);

    const res = await service.pendingCount(supportAuth);

    expect(prisma.v1TournamentRegistration.count).toHaveBeenCalledWith({
      where: {
        tournament: { deletedAt: null },
        status: { in: ['awaiting_payment', 'payment_checking', 'paid', 'cancel_requested'] },
      },
    });
    expect(res).toEqual({ count: 7 });
  });

  it('confirmPaymentsBulk rejects support admins with 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    await expect(service.confirmPaymentsBulk(supportAuth, { registrationIds: ['reg-1'] })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('confirmPaymentsBulk locks distinct tournaments in sorted order, atomically transitions eligible rows, logs audits, notifies, and reports per-row failures', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findMany
      .mockResolvedValueOnce([
        { id: 'reg-1', tournamentId: 'tour-b' },
        { id: 'reg-2', tournamentId: 'tour-a' },
        { id: 'reg-3', tournamentId: 'tour-a' },
      ])
      .mockResolvedValueOnce([
        makeGlobalRow({ id: 'reg-1', tournamentId: 'tour-b', status: 'awaiting_payment', appliedByUserId: 'u-1' }),
        makeGlobalRow({
          id: 'reg-2',
          tournamentId: 'tour-a',
          status: 'confirmed',
          appliedByUserId: 'u-2',
        }),
        makeGlobalRow({
          id: 'reg-3',
          tournamentId: 'tour-a',
          status: 'awaiting_payment',
          appliedByUserId: 'u-3',
          payment: { id: 'pay-3', registrationId: 'reg-3', status: 'paid' },
        }),
      ]);
    prisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'reg-1' }]);
    prisma.v1TournamentPayment.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await service.confirmPaymentsBulk(opsAuth, {
      registrationIds: ['reg-1', 'reg-2', 'reg-3', 'reg-missing', 'reg-1'],
      note: '일괄 입금 확인',
    });

    expect(res.confirmedIds).toEqual(['reg-1']);
    expect(res.failed).toEqual([
      { registrationId: 'reg-2', code: 'REGISTRATION_STATUS_INVALID', message: '현재 상태에서는 입금 확인을 할 수 없어요.' },
      { registrationId: 'reg-3', code: 'PAYMENT_STATUS_INVALID', message: '이미 처리된 결제예요.' },
      { registrationId: 'reg-missing', code: 'REGISTRATION_NOT_FOUND', message: '신청 내역을 찾을 수 없어요.' },
    ]);
    // 1) Sorted tournament IDs locked deterministically, 2) Atomic UPDATE ... RETURNING id
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prisma.$queryRaw.mock.calls[0][1]).toEqual(['tour-a', 'tour-b']);
    expect(prisma.$queryRaw.mock.calls[1][2]).toEqual(['reg-1']);
    expect(prisma.v1AdminUser.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.v1TournamentPayment.updateMany).toHaveBeenCalledWith({
      where: { registrationId: { in: ['reg-1'] }, status: 'ready' },
      data: { status: 'paid', paidAt: expect.any(Date), confirmedByAdminUserId: 'ops-admin-id' },
    });
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1StatusChangeLog.createMany).toHaveBeenCalledTimes(1);
    expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
  });

  it('confirmPaymentsBulk avoids split-brain payment/audit corruption when a concurrent cancel changes status before UPDATE RETURNING', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findMany
      .mockResolvedValueOnce([{ id: 'reg-race', tournamentId: 'tour-1' }])
      .mockResolvedValueOnce([
        makeGlobalRow({ id: 'reg-race', tournamentId: 'tour-1', status: 'awaiting_payment', appliedByUserId: 'u-1' }),
      ]);
    prisma.$queryRaw
      .mockResolvedValueOnce([]) // FOR UPDATE
      .mockResolvedValueOnce([]); // UPDATE ... RETURNING id matched 0 rows (concurrent requestCancel)

    const res = await service.confirmPaymentsBulk(opsAuth, {
      registrationIds: ['reg-race'],
    });

    expect(res.confirmedIds).toEqual([]);
    expect(res.failed).toEqual([
      {
        registrationId: 'reg-race',
        code: 'REGISTRATION_STATUS_INVALID',
        message: '현재 상태에서는 입금 확인을 할 수 없어요.',
      },
    ]);
    expect(prisma.v1TournamentPayment.updateMany).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.createMany).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.createMany).not.toHaveBeenCalled();
    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });
});
