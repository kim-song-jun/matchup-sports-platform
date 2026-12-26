import { V1NotificationTargetType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class NotificationsQueryDto {
  @IsOptional()
  @IsIn(['created', 'read', 'unread'])
  status?: 'created' | 'read' | 'unread';

  @IsOptional()
  @IsEnum(V1NotificationTargetType)
  type?: V1NotificationTargetType;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ReadAllNotificationsDto {
  @IsOptional()
  @IsEnum(V1NotificationTargetType)
  type?: V1NotificationTargetType | null;
}

export class UpdateNotificationPreferencesDto {
  @IsOptional()
  @IsBoolean()
  importantEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  activityEnabled?: boolean;
}
