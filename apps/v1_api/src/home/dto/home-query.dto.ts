import { IsOptional, IsUUID } from 'class-validator';

export class HomeQueryDto {
  @IsOptional()
  @IsUUID()
  sportId?: string;

  @IsOptional()
  @IsUUID()
  regionId?: string;
}
