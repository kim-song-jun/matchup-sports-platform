import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { StartTeamDuesDto } from './dto/start-team-dues.dto';
import { TeamDuesService } from './team-dues.service';

@Controller()
export class TeamDuesController {
  constructor(private readonly teamDuesService: TeamDuesService) {}

  /** 회비 탭 요약 — 팀원만. 시작 전이면 `setting: null`. */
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
}
