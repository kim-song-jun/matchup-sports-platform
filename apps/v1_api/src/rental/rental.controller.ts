import { Body, CanActivate, Controller, Get, HttpCode, Injectable, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { DateQueryDto, UserCreateBookingDto } from './dto/rental.dto';
import { RentalBookingService } from './rental-booking.service';
import { notFound, rentalEnabled } from './rental-shared';

/** 대관을 연 환경(V1_RENTAL_ENABLED)에서만 이용자·구장주 경로가 있다. */
@Injectable()
export class RentalEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (!rentalEnabled()) throw notFound('RENTAL_DISABLED', '대관은 아직 열리지 않았어요.');
    return true;
  }
}

@Controller('rental')
export class RentalController {
  constructor(private readonly rental: RentalBookingService) {}

  @Get('status') status() { return { enabled: rentalEnabled() }; }

  @Get('slots') @UseGuards(RentalEnabledGuard) freeSlots(@Query() q: DateQueryDto) { return this.rental.freeSlots(q.date); }
  @Get('venues/:id') @UseGuards(RentalEnabledGuard) venue(@Param('id', ParseUUIDPipe) id: string) { return this.rental.venue(id); }
  @Get('venues/:id/slots') @UseGuards(RentalEnabledGuard) venueSlots(@Param('id', ParseUUIDPipe) id: string, @Query() q: DateQueryDto) { return this.rental.venueSlots(id, q.date); }

  @Get('bookings') @UseGuards(RentalEnabledGuard, V1AuthGuard) list(@CurrentUser() u: V1AuthUser) { return this.rental.list(u); }
  @Get('bookings/:id') @UseGuards(RentalEnabledGuard, V1AuthGuard) get(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.get(u, id); }
  @Post('bookings') @UseGuards(RentalEnabledGuard, V1AuthGuard) create(@CurrentUser() u: V1AuthUser, @Body() dto: UserCreateBookingDto) { return this.rental.create(u, dto); }
  @Post('bookings/:id/pay') @HttpCode(200) @UseGuards(RentalEnabledGuard, V1AuthGuard) pay(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.pay(u, id); }
  @Post('bookings/:id/cancel') @HttpCode(200) @UseGuards(RentalEnabledGuard, V1AuthGuard) cancel(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.cancel(u, id); }
}
