import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { AdminContextService } from '../common/admin-context.service';
import { AdminOpsService } from './admin-ops.service';

const toOptionalBool = ({ value }: { value: unknown }) =>
  value === undefined ? undefined : value === true || value === 'true' || value === '1';

class RecentPushFailuresQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Transform(toOptionalBool)
  @IsBoolean()
  unackedOnly?: boolean;
}

class AckPushFailuresDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ids!: string[];
}

class RecentSmsFailuresQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Transform(toOptionalBool)
  @IsBoolean()
  unackedOnly?: boolean;
}

class AckSmsFailuresDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ids!: string[];
}

@Controller('admin/ops')
@UseGuards(V1AuthGuard)
export class AdminOpsController {
  constructor(
    private readonly adminOpsService: AdminOpsService,
    private readonly adminContext: AdminContextService,
  ) {}

  @Get('recent-push-failures')
  async recentPushFailures(@CurrentUser() user: V1AuthUser, @Query() query: RecentPushFailuresQueryDto) {
    await this.adminContext.getActiveAdmin(user.id);
    return this.adminOpsService.recentPushFailures(query.limit ?? 20, query.unackedOnly ?? false);
  }

  @Post('push-failures/ack')
  async ackPushFailures(@CurrentUser() user: V1AuthUser, @Body() dto: AckPushFailuresDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.adminOpsService.acknowledgeFailures(dto.ids, admin);
  }

  /** 미확인 웹 푸시 실패 전체를 단일 트랜잭션으로 일괄 확인한다(100건 초과 영구 잠김 해소). */
  @Post('push-failures/ack-all')
  @HttpCode(200)
  async ackAllPushFailures(@CurrentUser() user: V1AuthUser) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.adminOpsService.ackAllPushFailures(admin);
  }

  @Get('recent-sms-failures')
  async recentSmsFailures(@CurrentUser() user: V1AuthUser, @Query() query: RecentSmsFailuresQueryDto) {
    await this.adminContext.getActiveAdmin(user.id);
    return this.adminOpsService.recentSmsFailures(query.limit ?? 20, query.unackedOnly ?? false);
  }

  /** 운영 대시보드 KPI(최근 5분 웹 푸시 / SMS·인증 실패 건수). */
  @Get('summary')
  async summary(@CurrentUser() user: V1AuthUser) {
    await this.adminContext.getActiveAdmin(user.id);
    return this.adminOpsService.opsSummary();
  }

  /**
   * 대회·리그 현장 운영 런처 — 모든 활성 대회와 완전한 정규 리그 거울을 단일 SQL(EXISTS)로 반환해
   * 기존 20~176회 HTTP 워터폴과 오늘 후보 8곳 상한을 제거한다.
   */
  @Get('launcher')
  async launcher(@CurrentUser() user: V1AuthUser) {
    await this.adminContext.getActiveAdmin(user.id);
    return this.adminOpsService.launcher();
  }

  @Post('sms-failures/ack')
  async ackSmsFailures(@CurrentUser() user: V1AuthUser, @Body() dto: AckSmsFailuresDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.adminOpsService.ackSmsFailures(dto.ids, admin);
  }

  /** 미확인 SMS/인증 실패 전체를 단일 트랜잭션으로 일괄 확인한다(100건 초과 영구 잠김 해소). */
  @Post('sms-failures/ack-all')
  @HttpCode(200)
  async ackAllSmsFailures(@CurrentUser() user: V1AuthUser) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.adminOpsService.ackAllSmsFailures(admin);
  }
}
