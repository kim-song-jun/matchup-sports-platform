import { Body, Controller, Put, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { UpdateMarketingConsentDto } from './dto/update-marketing-consent.dto';
import { MarketingConsentService } from './marketing-consent.service';

@Controller('me/marketing-consent')
export class MarketingConsentController {
  constructor(private readonly marketingConsent: MarketingConsentService) {}

  @Put()
  @UseGuards(V1AuthGuard)
  update(@CurrentUser() user: V1AuthUser, @Body() dto: UpdateMarketingConsentDto) {
    return this.marketingConsent.update(user, dto.enabled);
  }
}
