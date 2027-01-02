import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AdminContextService } from '../common/admin-context.service';
import { RentalAdminService } from './rental-admin.service';
import { RentalBookingService } from './rental-booking.service';
import { RentalNearbyService } from './rental-nearby';
import { RentalOwnerService } from './rental-owner.service';

const adminUser = {
  id: 'ops-user-1',
  email: 'ops@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const activeOpsAdmin = {
  id: 'ops-admin-1',
  userId: 'ops-user-1',
  adminRole: 'ops' as const,
  status: 'active' as const,
};

function makeBookingRow(id: string, seq: number) {
  return {
    id,
    seq,
    status: 'confirmed',
    source: 'app',
    court: { id: 'ct-1', name: 'A코트', venue: { id: 'vn-1', name: '강남 풋살파크' } },
    booker: { id: 'u-1', profile: { nickname: '홍길동', displayName: '홍길동', realName: '홍길동', deletedAt: null } },
    guestName: null,
    guestPhone: null,
    memo: null,
    seriesId: null,
    team: null,
    startsAt: new Date('2027-01-10T10:00:00.000Z'),
    endsAt: new Date('2027-01-10T12:00:00.000Z'),
    baseAmountWon: 100000,
    discountPercent: 0,
    amountWon: 100000,
    paymentMethod: 'card',
    respondByAt: null,
    payByAt: null,
    overlapNotifiedAt: null,
    createdAt: new Date('2027-01-01T00:00:00.000Z'),
  };
}

describe('RentalAdminService & RentalOwnerService Wave 2 perf contracts', () => {
  let adminService: RentalAdminService;
  let ownerService: RentalOwnerService;
  let prisma: {
    v1VenueBooking: { findMany: jest.Mock };
    v1VenueCourt: { findFirst: jest.Mock; findMany: jest.Mock };
    v1Venue: { findFirst: jest.Mock };
    v1VenueOpenTime: { createManyAndReturn: jest.Mock; updateMany: jest.Mock; createMany: jest.Mock };
    v1AdminActionLog: { createMany: jest.Mock };
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      v1VenueBooking: { findMany: jest.fn().mockResolvedValue([]) },
      v1VenueCourt: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      v1Venue: { findFirst: jest.fn() },
      v1VenueOpenTime: {
        createManyAndReturn: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1AdminActionLog: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      $transaction: jest.fn((cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma)),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RentalAdminService,
        RentalOwnerService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: AdminContextService,
          useValue: {
            getActiveAdmin: jest.fn().mockResolvedValue(activeOpsAdmin),
            getMutationAdmin: jest.fn().mockResolvedValue(activeOpsAdmin),
            logAdminAction: jest.fn(),
          },
        },
        { provide: RentalBookingService, useValue: { notify: jest.fn(), notifyPromoted: jest.fn() } },
        { provide: RentalNearbyService, useValue: { around: jest.fn() } },
      ],
    }).compile();

    adminService = moduleRef.get(RentalAdminService);
    ownerService = moduleRef.get(RentalOwnerService);
  });

  it('listBookings supports server-side q (including TM-XXXX seq) and keyset cursor pagination', async () => {
    prisma.v1VenueBooking.findMany.mockResolvedValueOnce([
      makeBookingRow('b-1', 12),
      makeBookingRow('b-2', 11),
      makeBookingRow('b-3', 10),
    ]);

    const res = await adminService.listBookings(adminUser, {
      q: 'TM-1012',
      limit: 2,
      cursor: 'b-0',
    });

    expect(prisma.v1VenueBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 3,
        cursor: { id: 'b-0' },
        skip: 1,
        where: expect.objectContaining({
          deletedAt: null,
          OR: expect.arrayContaining([{ seq: 12 }]),
        }),
      }),
    );
    expect(res.items).toHaveLength(2);
    expect(res.pageInfo).toEqual({ nextCursor: 'b-2', hasNext: true });
  });

  it('createOpenTimesBatch validates and inserts all weekly open times in 1 bulk createManyAndReturn + 1 audit createMany', async () => {
    prisma.v1VenueCourt.findFirst.mockResolvedValueOnce({ id: 'ct-1', openTimes: [] });
    prisma.v1VenueOpenTime.createManyAndReturn.mockResolvedValueOnce([
      { id: 'ot-1', courtId: 'ct-1', kind: 'weekly', weekday: 1, date: null, startMinute: 1080, endMinute: 1320, validFrom: null, validUntil: null, priceWon: 120000 },
      { id: 'ot-2', courtId: 'ct-1', kind: 'weekly', weekday: 2, date: null, startMinute: 1080, endMinute: 1320, validFrom: null, validUntil: null, priceWon: 120000 },
    ]);

    const res = await adminService.createOpenTimesBatch(adminUser, 'ct-1', {
      items: [
        { kind: 'weekly', weekday: 1, startMinute: 1080, endMinute: 1320, priceWon: 120000 },
        { kind: 'weekly', weekday: 2, startMinute: 1080, endMinute: 1320, priceWon: 120000 },
      ],
    });

    expect(res.openTimes).toHaveLength(2);
    expect(prisma.v1VenueOpenTime.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.createMany).toHaveBeenCalledTimes(1);
  });

  it('RentalOwnerService.openRange batches multi-court, multi-weekday updates into 1 read + at most 1 updateMany + 1 createMany', async () => {
    prisma.v1VenueCourt.findFirst.mockResolvedValueOnce({ id: 'ct-1', venueId: 'vn-1', name: 'A코트', slotMinutes: 60, openTimes: [] });
    prisma.v1Venue.findFirst.mockResolvedValueOnce({
      id: 'vn-1',
      courts: [{ id: 'ct-1' }, { id: 'ct-2' }],
    });
    prisma.v1VenueCourt.findMany.mockResolvedValueOnce([
      {
        id: 'ct-1',
        name: 'A코트',
        slotMinutes: 60,
        openTimes: [
          { id: 'old-1', courtId: 'ct-1', kind: 'weekly', weekday: 1, date: null, startMinute: 1080, endMinute: 1320, validFrom: null, validUntil: null, priceWon: 80000 },
        ],
      },
      { id: 'ct-2', name: 'B코트', slotMinutes: 60, openTimes: [] },
    ]);

    const res = await ownerService.openRange(adminUser, 'ct-1', {
      weekdays: [1, 2],
      startMinute: 1080,
      endMinute: 1200,
      priceWon: 100000,
      allCourts: true,
    });

    expect(res).toEqual({ updated: true });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    expect(prisma.v1VenueCourt.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1VenueOpenTime.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1VenueOpenTime.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['old-1'] } },
      data: { deletedAt: expect.any(Date) },
    });
    expect(prisma.v1VenueOpenTime.createMany).toHaveBeenCalledTimes(1);
  });
});
