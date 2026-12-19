import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { AdminContextService } from '../common/admin-context.service';
import {
  PushCampaignApproveDto, PushCampaignAudienceDto, PushCampaignListQueryDto, PushCampaignRejectDto, PushCampaignUpdateDto,
  PushCampaignVersionDto, PushCampaignWriteDto,
} from './dto/push-campaign.dto';
import { PushCampaignsService } from './push-campaigns.service';

/**
 * 어드민 발송 캠페인(Task 20261219 P2-2). 읽기는 활성 어드민(support 포함), 쓰기는 owner·ops 만 통과시키고
 * 작성자·승인자·광고(owner 전용) 규칙은 서비스가 판정한다.
 */
@Controller('admin/push-campaigns')
@UseGuards(V1AuthGuard)
export class PushCampaignsController {
  constructor(
    private readonly campaigns: PushCampaignsService,
    private readonly adminContext: AdminContextService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@CurrentUser() user: V1AuthUser, @Query() query: PushCampaignListQueryDto) {
    return this.campaigns.list(query, await this.adminContext.getActiveAdmin(user.id));
  }

  @Get('summary')
  @Header('Cache-Control', 'private, no-store')
  async summary(@CurrentUser() user: V1AuthUser) {
    return this.campaigns.summary(await this.adminContext.getActiveAdmin(user.id));
  }

  /** 작성 중 예상 인원 — 읽기 전용이지만 조건이 배열이라 POST 로 받는다. */
  @Post('preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async preview(@CurrentUser() user: V1AuthUser, @Body() dto: PushCampaignAudienceDto) {
    return this.campaigns.preview(dto, await this.adminContext.getActiveAdmin(user.id));
  }

  /** 캠페인 이전 즉시 발송 이력의 상세(목록의 source=legacy 항목). */
  @Get('legacy/:id')
  @Header('Cache-Control', 'private, no-store')
  async legacy(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.adminContext.getActiveAdmin(user.id);
    return this.campaigns.legacyDetail(id);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  async detail(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.detail(id, await this.adminContext.getActiveAdmin(user.id));
  }

  @Get(':id/audience')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async audience(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.adminContext.getActiveAdmin(user.id);
    return this.campaigns.audienceFor(id);
  }

  @Post()
  async create(@CurrentUser() user: V1AuthUser, @Body() dto: PushCampaignWriteDto) {
    return this.campaigns.create(dto, await this.adminContext.getMutationAdmin(user.id));
  }

  @Patch(':id')
  async update(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PushCampaignUpdateDto) {
    return this.campaigns.update(id, dto, await this.adminContext.getMutationAdmin(user.id));
  }

  @Post(':id/submit')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async submit(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PushCampaignVersionDto) {
    return this.campaigns.submit(id, dto, await this.adminContext.getMutationAdmin(user.id));
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async approve(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PushCampaignApproveDto) {
    return this.campaigns.approve(id, dto, await this.adminContext.getMutationAdmin(user.id));
  }

  @Post(':id/reject')
  @HttpCode(200)
  async reject(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PushCampaignRejectDto) {
    return this.campaigns.reject(id, dto, await this.adminContext.getMutationAdmin(user.id));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PushCampaignVersionDto) {
    return this.campaigns.cancel(id, dto, await this.adminContext.getMutationAdmin(user.id));
  }

  @Post(':id/send-urgent')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async sendUrgent(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PushCampaignVersionDto) {
    return this.campaigns.sendUrgent(id, dto, await this.adminContext.getMutationAdmin(user.id));
  }

  @Post(':id/test-send')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async testSend(@CurrentUser() user: V1AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.testSend(id, await this.adminContext.getMutationAdmin(user.id));
  }
}
