import { Controller, Get, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { applyConditionalEtag, computeWeakEtag } from '../common/http/conditional-etag';
import { CurrentUser } from '../auth/current-user.decorator';
import { OptionalV1AuthGuard } from '../auth/optional-v1-auth.guard';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { CompetitionMatchDatesQueryDto, CompetitionMatchDayQueryDto, TournamentListQueryDto } from './dto/tournament-read.dto';
import { TournamentsReadService } from './tournaments-read.service';

@Controller('tournaments')
@UseGuards(OptionalV1AuthGuard)
export class TournamentsReadController {
  constructor(private readonly tournamentsReadService: TournamentsReadService) {}

  @Get()
  list(@Query() query: TournamentListQueryDto) {
    return this.tournamentsReadService.list(query);
  }

  // 아래 두 경로는 `:tournamentId` 보다 먼저 선언해야 한다.
  @Get('match-day')
  matchDay(@Query() query: CompetitionMatchDayQueryDto) {
    return this.tournamentsReadService.matchDay(query.kind);
  }

  @Get('match-dates')
  matchDates(@Query() query: CompetitionMatchDatesQueryDto) {
    return this.tournamentsReadService.matchDates(query.month, query.kind);
  }

  @Get(':tournamentId')
  async get(
    @Param('tournamentId') tournamentId: string,
    @CurrentUser() user: V1AuthUser | undefined,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const payload = await this.tournamentsReadService.get(tournamentId, user);
    if (req && res && applyConditionalEtag(req, res, computeWeakEtag(payload))) {
      return undefined;
    }
    return payload;
  }

  @Get(':tournamentId/standings/overall')
  getOverallStandings(
    @Param('tournamentId') tournamentId: string,
    @CurrentUser() user: V1AuthUser | undefined,
  ) {
    return this.tournamentsReadService.getOverallStandings(tournamentId, user);
  }
}
