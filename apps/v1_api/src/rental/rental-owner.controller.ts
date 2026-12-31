import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { CreatePhoneBookingDto, OpenRangeDto, OwnerCourtDto, OwnerDiscountDto, RulePriceDto, ToggleSlotDto, WeekQueryDto } from './dto/rental.dto';
import { AdRequestDto } from './dto/rental-extras.dto';
import { RentalOwnerService } from './rental-owner.service';
import { RentalEnabledGuard } from './rental.controller';

@Controller('rental/owner')
@UseGuards(RentalEnabledGuard, V1AuthGuard)
export class RentalOwnerController {
  constructor(private readonly owner: RentalOwnerService) {}

  @Get('venues') venues(@CurrentUser() u: V1AuthUser) { return this.owner.venues(u); }
  @Get('venues/:id/bookings') bookings(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.bookings(u, id); }
  @Patch('venues/:id/discount') discount(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OwnerDiscountDto) { return this.owner.updateDiscount(u, id, dto); }

  @Post('venues/:id/ad') @HttpCode(200) requestAd(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdRequestDto) { return this.owner.requestAd(u, id, dto.days); }
  @Delete('venues/:id/ad') @HttpCode(200) stopAd(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.stopAd(u, id); }

  @Patch('courts/:id') court(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OwnerCourtDto) { return this.owner.updateCourt(u, id, dto); }
  @Get('courts/:id/week') week(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: WeekQueryDto) { return this.owner.week(u, id, q.from); }
  @Post('courts/:id/toggle-slot') @HttpCode(200) toggle(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ToggleSlotDto) { return this.owner.toggleSlot(u, id, dto); }
  @Post('courts/:id/open-range') @HttpCode(200) openRange(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OpenRangeDto) { return this.owner.openRange(u, id, dto); }
  @Post('courts/:id/copy-prices') @HttpCode(200) copy(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.copyPrices(u, id); }
  @Patch('price-rules') rulePrice(@CurrentUser() u: V1AuthUser, @Body() dto: RulePriceDto) { return this.owner.updateRulePrice(u, dto); }

  @Post('phone-bookings') phone(@CurrentUser() u: V1AuthUser, @Body() dto: CreatePhoneBookingDto) { return this.owner.createPhoneBooking(u, dto); }
  @Post('bookings/:id/approve') @HttpCode(200) approve(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.approve(u, id); }
  @Post('bookings/:id/reject') @HttpCode(200) reject(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.reject(u, id); }
  @Post('bookings/:id/overlap') @HttpCode(200) overlap(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.notifyOverlap(u, id); }
  @Post('bookings/:id/cancel') @HttpCode(200) cancel(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.cancelPhoneBooking(u, id, false); }
  @Post('bookings/:id/cancel-series') @HttpCode(200) cancelSeries(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.owner.cancelPhoneBooking(u, id, true); }
}
