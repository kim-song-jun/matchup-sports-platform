import { IsBoolean } from 'class-validator';

export class UpdateMarketingConsentDto {
  @IsBoolean()
  enabled!: boolean;
}
