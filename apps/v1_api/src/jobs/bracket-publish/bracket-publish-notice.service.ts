import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { captureCompetitionScheduleAfter, deliverFixtureScheduleNoticesInTx } from '../../tournaments/fixture-schedule-notice';
import { TOURNAMENT_KINDS, tournamentKindCondition } from '../../tournaments/tournament-surface-lookup';
import type { WebPushService } from '../../notifications/web-push.service';
import type { GameOperationHandler } from '../v1-game-operations-worker.service';

export const BRACKET_PUBLISH_NOTICE_TYPE = 'BRACKET_PUBLISH_NOTICE';

/**
 * Books the schedule notice for a bracket whose publication is scheduled. Publication itself needs no job — readers
 * compare `bracketPublishScheduledAt` with the clock (`isBracketPublished`) — so this row exists only to announce it
 * when the time arrives.
 *
 * The scheduled time is part of the business key and the payload. Rescheduling books a new row and leaves the old one
 * to find, when it fires, that the tournament no longer carries its time; cancelling (unpublish, format switch,
 * bracket reset) clears the time the same way. Booking the same time twice is one row.
 */
export async function scheduleBracketPublishNotice(
  tx: Prisma.TransactionClient,
  input: { tournamentId: string; scheduledAt: Date },
): Promise<void> {
  const generation = input.scheduledAt.toISOString();
  const payload = JSON.stringify({ tournamentId: input.tournamentId, scheduledAt: generation });
  await tx.$executeRaw`
    INSERT INTO v1_outbox_events (id, business_key, aggregate_type, aggregate_id, type, payload, available_at, status, attempts, retry_generation, version, created_at, updated_at)
    VALUES (${randomUUID()}, ${`bracket-publish-notice:${input.tournamentId}:${generation}`}, 'TOURNAMENT', ${input.tournamentId}, ${BRACKET_PUBLISH_NOTICE_TYPE}, ${payload}::jsonb, ${input.scheduledAt}, 'PENDING'::"V1OutboxStatus", 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT (business_key) DO NOTHING
  `;
}

/** Announces the whole bracket once its scheduled publication time has come and the schedule still stands. */
export class BracketPublishNoticeService {
  constructor(private readonly webPush?: WebPushService) {}

  readonly handler: GameOperationHandler = async (claim, tx) => {
    const { tournamentId, scheduledAt } = this.payload(claim.payload);
    // An immediate publish already announced the bracket and clears the schedule; a later reschedule or a cancel
    // leaves a different time (or none) behind. The same-value write takes the row lock, so publish, unpublish and
    // reset writers wait until this delivery commits, and the predicate is re-read after any of them committed first.
    const held = await tx.v1Tournament.updateMany({
      where: {
        AND: [
          tournamentKindCondition(TOURNAMENT_KINDS),
          { id: tournamentId, deletedAt: null, bracketPublishedAt: null, bracketPublishScheduledAt: new Date(scheduledAt) },
        ],
      },
      data: { bracketPublishScheduledAt: new Date(scheduledAt) },
    });
    if (held.count === 0) return;

    // The job is claimed against the database clock, which can sit a few milliseconds behind this process; the
    // bracket counts as published from the scheduled time on, whatever this clock reads.
    const now = new Date(Math.max(Date.now(), Date.parse(scheduledAt)));
    await deliverFixtureScheduleNoticesInTx(
      tx,
      { competitionId: tournamentId, after: await captureCompetitionScheduleAfter(tx, tournamentId), now },
      { webPush: this.webPush, claim },
    );
  };

  private payload(raw: unknown): { tournamentId: string; scheduledAt: string } {
    const value = raw as { tournamentId?: unknown; scheduledAt?: unknown } | null;
    if (typeof value?.tournamentId !== 'string' || typeof value?.scheduledAt !== 'string') {
      throw new Error('BRACKET_PUBLISH_NOTICE payload is malformed');
    }
    return { tournamentId: value.tournamentId, scheduledAt: value.scheduledAt };
  }
}
