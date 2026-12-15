import { Module } from '@nestjs/common';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { AdminContextModule } from '../common/admin-context.module';
import { RentalAdminController } from './rental-admin.controller';
import { RentalAdminService } from './rental-admin.service';

@Module({
  imports: [AdminContextModule],
  controllers: [RentalAdminController],
  providers: [RentalAdminService, V1AuthGuard],
})
export class RentalModule {}
