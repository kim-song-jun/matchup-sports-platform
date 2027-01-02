import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import {
  BatchOpenTimesInputDto,
  BookingListQueryDto,
  CourtInputDto,
  CreateBookingDto,
  CreatePhoneBookingDto,
  CreateVenueDto,
  OpenTimeInputDto,
  SlotsQueryDto,
  UpdateBookingDto,
  UpdateCourtDto,
  UpdateOpenTimeDto,
  UpdateVenueDto,
  VenueListQueryDto,
} from './dto/rental.dto';
import { AdActionDto, NearbyQueryDto } from './dto/rental-extras.dto';
import { RentalAdminService } from './rental-admin.service';

/**
 * 구장 대관 관리. 조회는 모든 관리자가, 저장·수정·삭제는 운영 등급 이상만 한다(광고 관리와 같다).
 * 서비스가 등급을 확인하고, 가드는 누가 부르는지만 정한다.
 */
@Controller('admin/rental')
@UseGuards(V1AuthGuard)
export class RentalAdminController {
  constructor(private readonly rental: RentalAdminService) {}

  @Get('venues') listVenues(@CurrentUser() u: V1AuthUser, @Query() q: VenueListQueryDto) { return this.rental.listVenues(u, q); }
  @Get('venues/:id') getVenue(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.getVenue(u, id); }
  @Post('venues') createVenue(@CurrentUser() u: V1AuthUser, @Body() dto: CreateVenueDto) { return this.rental.createVenue(u, dto); }
  @Patch('venues/:id') updateVenue(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVenueDto) { return this.rental.updateVenue(u, id, dto); }
  @Get('nearby') nearby(@CurrentUser() u: V1AuthUser, @Query() q: NearbyQueryDto) { return this.rental.nearby(u, q.lat, q.lng); }
  @Post('venues/:id/ad') @HttpCode(200) ad(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdActionDto) { return this.rental.adAction(u, id, dto); }
  @Delete('venues/:id') @HttpCode(200) deleteVenue(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.deleteVenue(u, id); }

  @Post('venues/:id/courts') createCourt(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CourtInputDto) { return this.rental.createCourt(u, id, dto); }
  @Patch('courts/:id') updateCourt(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCourtDto) { return this.rental.updateCourt(u, id, dto); }
  @Delete('courts/:id') @HttpCode(200) deleteCourt(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.deleteCourt(u, id); }

  @Post('courts/:id/open-times') createOpenTime(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OpenTimeInputDto) { return this.rental.createOpenTime(u, id, dto); }
  @Post('courts/:id/open-times/batch') createOpenTimesBatch(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BatchOpenTimesInputDto) { return this.rental.createOpenTimesBatch(u, id, dto); }
  @Patch('open-times/:id') updateOpenTime(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOpenTimeDto) { return this.rental.updateOpenTime(u, id, dto); }
  @Delete('open-times/:id') @HttpCode(200) deleteOpenTime(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.deleteOpenTime(u, id); }

  @Get('slots') listSlots(@CurrentUser() u: V1AuthUser, @Query() q: SlotsQueryDto) { return this.rental.listSlots(u, q); }

  @Get('bookings') listBookings(@CurrentUser() u: V1AuthUser, @Query() q: BookingListQueryDto) { return this.rental.listBookings(u, q); }
  @Get('bookings/:id') getBooking(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.getBooking(u, id); }
  @Post('bookings') createBooking(@CurrentUser() u: V1AuthUser, @Body() dto: CreateBookingDto) { return this.rental.createBooking(u, dto); }
  @Post('phone-bookings') createPhoneBooking(@CurrentUser() u: V1AuthUser, @Body() dto: CreatePhoneBookingDto) { return this.rental.createPhoneBooking(u, dto); }
  @Post('bookings/:id/cancel-series') @HttpCode(200) cancelSeries(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.cancelSeries(u, id); }
  @Patch('bookings/:id') updateBooking(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBookingDto) { return this.rental.updateBooking(u, id, dto); }
  @Delete('bookings/:id') @HttpCode(200) deleteBooking(@CurrentUser() u: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.rental.deleteBooking(u, id); }
}
