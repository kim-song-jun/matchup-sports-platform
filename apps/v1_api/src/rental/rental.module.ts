import { Module } from '@nestjs/common';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { AdminContextModule } from '../common/admin-context.module';
import { NotificationsServiceModule } from '../notifications/notifications-service.module';
import { RentalAdminController } from './rental-admin.controller';
import { RentalAdminService } from './rental-admin.service';
import { RentalBookingService } from './rental-booking.service';
import { RentalOwnerController } from './rental-owner.controller';
import { RentalOwnerService } from './rental-owner.service';
import { RentalController, RentalEnabledGuard } from './rental.controller';

@Module({
  imports: [AdminContextModule, NotificationsServiceModule],
  controllers: [RentalAdminController, RentalController, RentalOwnerController],
  providers: [RentalAdminService, RentalBookingService, RentalOwnerService, RentalEnabledGuard, V1AuthGuard],
})
export class RentalModule {}
