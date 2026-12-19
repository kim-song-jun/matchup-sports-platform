import { Prisma } from '@prisma/client';
import type { GameOperationClaim } from '../jobs/v1-game-operations-worker.service';
import type { WebPushService } from '../notifications/web-push.service';
import { captureFixtureScheduleAfter, deliverFixtureScheduleNoticesInTx } from '../tournaments/fixture-schedule-notice';
import type { OfficialRevisionRow, OfficialScore } from './game-result-official-projection.types';
import { projectCanonicalAdvancement } from './tournament-team-match-advancement';

export class GameResultBracketProjectionService {
  constructor(private readonly webPush?: WebPushService) {}

  /**
   * Advances the downstream fixtures and tells their teams. The notice announces the fixtures' current schedule rather
   * than this call's changes: an admin-confirmed result advances the bracket inline and again here, so the second pass
   * sees no change, and the notice key (fixture state digest) already makes a repeat of the same state a no-op.
   */
  async project(
    tx: Prisma.TransactionClient,
    revision: OfficialRevisionRow,
    score: OfficialScore,
    claim?: GameOperationClaim,
  ): Promise<void> {
    if (revision.sourceType !== 'TEAM_MATCH') {
      throw new Error('BRACKET_CANONICAL_SOURCE_REQUIRED');
    }
    // Friendly and regular-league TeamMatches have no bracket topology. A
    // non-league tournament owner without Details is malformed and must fail
    // closed rather than silently skipping advancement.
    if (revision.tournamentTeamMatchId === null) {
      if (revision.teamMatchTournamentId === null || revision.teamMatchTournamentId === revision.leagueId) return;
      throw new Error('BRACKET_CANONICAL_SOURCE_INVALID');
    }
    if (revision.tournamentTeamMatchId !== revision.teamMatchId || revision.tournamentId === null) {
      throw new Error('BRACKET_CANONICAL_SOURCE_INVALID');
    }
    const targetIds = await projectCanonicalAdvancement(tx, revision, score);
    if (targetIds.length === 0) return;
    await deliverFixtureScheduleNoticesInTx(
      tx,
      { competitionId: revision.tournamentId, after: await captureFixtureScheduleAfter(tx, targetIds) },
      { webPush: this.webPush, claim },
    );
  }
}
