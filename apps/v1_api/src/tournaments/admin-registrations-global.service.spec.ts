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
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1TournamentRegistration: { findMany: jest.Mock; groupBy: jest.Mock; count: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1TournamentRegistration: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminRegistrationsService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: { emitNotification: jest.fn() } },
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
      .mockResolvedValueOnce([{ tournamentId: 'tour-1', _count: { _all: 9 } }])
      .mockResolvedValueOnce([{ tournamentId: 'tour-1', _count: { _all: 15 } }]);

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
      .mockResolvedValueOnce([{ tournamentId: 'lg-1', _count: { _all: 5 } }])
      .mockResolvedValueOnce([{ tournamentId: 'lg-1', _count: { _all: 7 } }]);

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
});
