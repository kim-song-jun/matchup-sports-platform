import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { RentalBookingService } from '../../rental/rental-booking.service';
import { rentalEnabled } from '../../rental/rental-shared';
import type { GameOperationHandler } from '../v1-game-operations-worker.service';

export const RENTAL_EXPIRY_SCAN_TYPE = 'RENTAL_EXPIRY_SCAN';

/** 답·결제 기한이 10~15분이라 1분 간격으로 본다. */
const SCAN_INTERVAL_MS = 60_000;

/** 대관 신청의 기한 만료. 상대 없는 팀매치 스캔과 같은 자기 예약 방식이다. 대관을 열지 않은 환경에서는 아무것도 하지 않는다. */
export class RentalExpiryScanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rental: RentalBookingService,
  ) {}

  readonly scanHandler: GameOperationHandler = async () => {
    const now = new Date();
    await this.prisma.$transaction((tx) => scheduleNextRentalExpiryScan(tx, now));
    if (rentalEnabled()) await this.rental.expireDue(now);
  };
}

export async function scheduleNextRentalExpiryScan(tx: Prisma.TransactionClient, now: Date): Promise<void> {
  const nextSlot = new Date(Math.floor(now.getTime() / SCAN_INTERVAL_MS) * SCAN_INTERVAL_MS + SCAN_INTERVAL_MS);
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `rental-expiry-scan:${nextSlot.toISOString()}`,
        aggregateType: 'VENUE_BOOKING',
        aggregateId: 'rental-expiry-scan',
        type: RENTAL_EXPIRY_SCAN_TYPE,
        payload: { scheduledFor: nextSlot.toISOString() },
        availableAt: nextSlot,
      },
    ],
    skipDuplicates: true,
  });
}
