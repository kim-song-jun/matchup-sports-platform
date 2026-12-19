import { Module } from '@nestjs/common';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { NotificationsServiceModule } from '../notifications/notifications-service.module';
import { MarketingConsentController } from './marketing-consent.controller';
import { MarketingConsentService } from './marketing-consent.service';

@Module({
  imports: [NotificationsServiceModule],
  controllers: [MarketingConsentController],
  providers: [MarketingConsentService, V1AuthGuard],
})
export class MarketingConsentModule {}
