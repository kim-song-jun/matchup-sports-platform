import { Controller, Get, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../auth/current-user.decorator';
import { OptionalV1AuthGuard } from '../../auth/optional-v1-auth.guard';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { applyConditionalEtag, computeWeakEtag } from '../../common/http/conditional-etag';
import { PublicTournamentScheduleQueryDto, TournamentRecordScopeQueryDto } from './dto/public-records-query.dto';
import { PublicTournamentRecordsService } from './public-tournament-records.service';

interface ScheduleClockShape {
  readonly periodNumber: number;
  readonly elapsedMs: number;
  readonly isPaused: boolean;
}

interface ScheduleEntryShape {
  readonly clock: ScheduleClockShape | null;
  readonly [key: string]: unknown;
}

export interface ScheduleEtagPayload {
  readonly serverNowMs?: number;
  readonly items: readonly ScheduleEntryShape[];
  readonly unscheduled: readonly ScheduleEntryShape[];
  readonly [key: string]: unknown;
}

/**
 * Normalize running clocks (`!isPaused`) to `effectiveAnchorMs = serverNowMs - elapsedMs` and strip `serverNowMs`
 * so 2-second polls during a live match yield identical weak ETags (`304 Not Modified`) until an actual event,
 * pause toggle, or clock adjustment occurs.
 */
export function computeScheduleWeakEtag(payload: ScheduleEtagPayload): string {
  const { serverNowMs, items, unscheduled, ...rest } = payload;
  const normalizeEntry = (entry: ScheduleEntryShape) => {
    const { clock } = entry;
    if (clock === null || clock.isPaused || typeof serverNowMs !== 'number') {
      return entry;
    }
    return {
      ...entry,
      clock: {
        periodNumber: clock.periodNumber,
        isPaused: false,
        effectiveAnchorMs: serverNowMs - clock.elapsedMs,
      },
    };
  };
  return computeWeakEtag({
    ...rest,
    items: items.map(normalizeEntry),
    unscheduled: unscheduled.map(normalizeEntry),
  });
}

/**
 * Task 24 -- `GET /tournaments/:id/schedule` and
 * `GET /tournaments/:id/matches/:fixtureId` (public, no auth required),
 * plus retro STATS-1's `GET /tournaments/:id/player-records`.
 * Registered as a sibling `@Controller('tournaments')` alongside
 * `TournamentsModule`'s own controllers (different route suffixes, so
 * there is no path collision) rather than folded into that module's file,
 * to keep this lane's public-records surface self-contained in its own
 * ownership directory.
 */
@Controller('tournaments')
@UseGuards(OptionalV1AuthGuard)
export class PublicTournamentRecordsController {
  constructor(private readonly tournamentRecords: PublicTournamentRecordsService) {}

  @Get(':tournamentId/schedule')
  async getSchedule(
    @Param('tournamentId') tournamentId: string,
    @Query() query: PublicTournamentScheduleQueryDto,
    @CurrentUser() user: V1AuthUser | undefined,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const payload = await this.tournamentRecords.getSchedule(tournamentId, query, user);
    if (req && res && applyConditionalEtag(req, res, computeScheduleWeakEtag(payload))) {
      return undefined;
    }
    return payload;
  }

  /**
   * 회고 STATS-1 -- 대회 단위 개인 득점·도움 랭킹(공개, 동의 게이팅).
   * 리그의 `GET /league-matches/:leagueId/player-records`와 같은 계약.
   */
  @Get(':tournamentId/player-records')
  getPlayerRecords(@Param('tournamentId') tournamentId: string, @Query() scope: TournamentRecordScopeQueryDto = {}) {
    return this.tournamentRecords.getPlayerRecords(tournamentId, scope);
  }

  @Get(':tournamentId/matches/:fixtureId')
  getMatch(
    @Param('tournamentId') tournamentId: string,
    @Param('fixtureId') fixtureId: string,
    @CurrentUser() user: V1AuthUser | undefined,
  ) {
    return this.tournamentRecords.getMatch(tournamentId, fixtureId, user);
  }
}
