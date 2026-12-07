import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { StartTeamDuesDto } from './dto/start-team-dues.dto';
import { TeamDuesService } from './team-dues.service';

@Controller()
export class TeamDuesController {
  constructor(private readonly teamDuesService: TeamDuesService) {}

  /** 회비 탭 요약 — 팀원만. 시작 전이면 `setting: null`. 시작 뒤에는 내 회비(me)와 팀장·총무용 현황(board)을 싣는다. */
  @Get('teams/:teamId/dues')
  @UseGuards(V1AuthGuard)
  overview(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string) {
    return this.teamDuesService.getOverview(user, teamId);
  }

  /** 「회비 관리 시작하기」 — 팀장만, 팀당 한 번. */
  @Post('teams/:teamId/dues/start')
  @UseGuards(V1AuthGuard)
  start(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Body() dto: StartTeamDuesDto) {
    return this.teamDuesService.start(user, teamId, dto);
  }

  /** 「이체했어요」 — 내 청구만, 미납 → 입금 확인 대기. */
  @Post('teams/:teamId/dues/bills/:billId/report')
  @UseGuards(V1AuthGuard)
  report(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('billId', ParseUUIDPipe) billId: string,
  ) {
    return this.teamDuesService.reportPayment(user, teamId, billId);
  }

  /** 「이체했어요」 취소 — 확인 전에만. */
  @Delete('teams/:teamId/dues/bills/:billId/report')
  @UseGuards(V1AuthGuard)
  cancelReport(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('billId', ParseUUIDPipe) billId: string,
  ) {
    return this.teamDuesService.cancelReport(user, teamId, billId);
  }

  /** 「입금 확인」 — 팀장·총무만, 미납·확인 대기 → 납부 완료. */
  @Post('teams/:teamId/dues/bills/:billId/confirm')
  @UseGuards(V1AuthGuard)
  confirm(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('billId', ParseUUIDPipe) billId: string,
  ) {
    return this.teamDuesService.confirmPayment(user, teamId, billId);
  }

  /** 입금 확인 되돌리기 — 팀장·총무만. */
  @Delete('teams/:teamId/dues/bills/:billId/confirm')
  @UseGuards(V1AuthGuard)
  undoConfirm(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('billId', ParseUUIDPipe) billId: string,
  ) {
    return this.teamDuesService.undoConfirm(user, teamId, billId);
  }
}
