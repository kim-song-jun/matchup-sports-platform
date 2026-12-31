import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { DateQueryDto } from './dto/rental.dto';
import { HomeVenueDto, VenueReviewDto } from './dto/rental-extras.dto';
import { RentalExtrasService } from './rental-extras.service';
import { RentalEnabledGuard } from './rental.controller';

/** 구장 상세에 덧붙는 이용자 경로. 대관을 연 환경에서만 있다. */
@Controller('rental')
export class RentalExtrasController {
  constructor(private readonly extras: RentalExtrasService) {}

  @Get('venues/:id/weather') @UseGuards(RentalEnabledGuard) weather(@Param('id', ParseUUIDPipe) id: string, @Query() q: DateQueryDto) { return this.extras.venueWeather(id, q.date); }
  @Get('venues/:id/team-matches') @UseGuards(RentalEnabledGuard) teamMatches(@Param('id', ParseUUIDPipe) id: string) { return this.extras.venueTeamMatches(id); }

  @Get('my-home-venues') @UseGuards(RentalEnabledGuard, V1AuthGuard) homes(@CurrentUser() u: V1AuthUser) { return this.extras.myHomeVenues(u); }
  @Put('teams/:teamId/home-venue') @UseGuards(RentalEnabledGuard, V1AuthGuard) setHome(@CurrentUser() u: V1AuthUser, @Param('teamId', ParseUUIDPipe) teamId: string, @Body() dto: HomeVenueDto) { return this.extras.setHomeVenue(u, teamId, dto.venueId); }

  @Post('bookings/:id/review') @HttpCode(200) @UseGuards(RentalEnabledGuard, V1AuthGuard) review(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VenueReviewDto) { return this.extras.review(u, id, dto.tags); }
}
