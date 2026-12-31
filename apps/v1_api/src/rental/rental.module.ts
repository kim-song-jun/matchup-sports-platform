import { Module } from '@nestjs/common';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { AdminContextModule } from '../common/admin-context.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NotificationsServiceModule } from '../notifications/notifications-service.module';
import { RentalAdminController } from './rental-admin.controller';
import { RentalAdminService } from './rental-admin.service';
import { RentalBookingService } from './rental-booking.service';
import { RentalExtrasController } from './rental-extras.controller';
import { RentalExtrasService } from './rental-extras.service';
import { RentalNearbyService } from './rental-nearby';
import { RentalWeatherService } from './rental-weather';
import { RentalOwnerController } from './rental-owner.controller';
import { RentalOwnerService } from './rental-owner.service';
import { RentalController, RentalEnabledGuard } from './rental.controller';

@Module({
  imports: [AdminContextModule, IntegrationsModule, NotificationsServiceModule],
  controllers: [RentalAdminController, RentalController, RentalExtrasController, RentalOwnerController],
  providers: [RentalAdminService, RentalBookingService, RentalExtrasService, RentalNearbyService, RentalOwnerService, RentalWeatherService, RentalEnabledGuard, V1AuthGuard],
})
export class RentalModule {}
