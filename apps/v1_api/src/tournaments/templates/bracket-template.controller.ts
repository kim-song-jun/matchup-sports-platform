import { StageLegacyMutationGuard } from '../stages/stage-legacy-mutation.guard';
import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../auth/current-user.decorator';
import { V1AuthGuard } from '../../auth/v1-auth.guard';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { BracketTemplateService } from './bracket-template.service';
import { WorkbookFixturesDto, WorkbookRanksDto } from './dto/workbook-fixtures.dto';
import { ApplyBracketTemplateDto } from './dto/bracket-template.dto';

/** 어드민 전용. 인증은 V1AuthGuard, 쓰기 권한(support 거부)은 서비스의 getMutationAdmin 이 다시 본다. */
@Controller()
@UseGuards(V1AuthGuard, StageLegacyMutationGuard)
export class BracketTemplateController {
  constructor(private readonly templates: BracketTemplateService) {}

  @Put('admin/tournaments/:tournamentId/bracket/workbook/group-ranks')
  ranks(@CurrentUser() user: V1AuthUser, @Param('tournamentId') id: string, @Body() dto: WorkbookRanksDto) {
    return this.templates.updateWorkbookRanks(user, id, dto);
  }

  @Post('admin/tournaments/:tournamentId/bracket/workbook')
  workbook(@CurrentUser() user: V1AuthUser, @Param('tournamentId') id: string, @Body() dto: WorkbookFixturesDto) {
    return this.templates.createFromWorkbook(user, id, dto);
  }

  @Get('admin/tournaments/:tournamentId/bracket/template/capabilities')
  capabilities(@CurrentUser() user: V1AuthUser, @Param('tournamentId') id: string) { return this.templates.capabilities(user, id); }

  @Post('admin/tournaments/:tournamentId/bracket/template/preview')
  preview(@CurrentUser() user: V1AuthUser, @Param('tournamentId') id: string, @Body() dto: ApplyBracketTemplateDto) {
    return this.templates.preview(user, id, dto);
  }

  @Get('admin/tournaments/:tournamentId/bracket/template/draft')
  draft(@CurrentUser() user: V1AuthUser, @Param('tournamentId') id: string) { return this.templates.draft(user, id); }

  @Put('admin/tournaments/:tournamentId/bracket/template/draft')
  saveDraft(@CurrentUser() user: V1AuthUser, @Param('tournamentId') id: string, @Body() dto: ApplyBracketTemplateDto) {
    return this.templates.saveDraft(user, id, dto);
  }

  @Get('admin/tournaments/:tournamentId/bracket/template/requests/:requestId')
  requestStatus(@CurrentUser() user: V1AuthUser, @Param('tournamentId') id: string, @Param('requestId') requestId: string) {
    return this.templates.requestStatus(user, id, requestId);
  }

  @Post('admin/tournaments/:tournamentId/bracket/template')
  apply(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: ApplyBracketTemplateDto,
  ) {
    return this.templates.apply(user, tournamentId, dto);
  }
}
