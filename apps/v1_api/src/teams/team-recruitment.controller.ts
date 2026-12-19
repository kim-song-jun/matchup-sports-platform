import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { OptionalV1AuthGuard } from '../auth/optional-v1-auth.guard';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { RecruitingTeamsQueryDto, SaveTeamRecruitmentDto } from './dto/team-recruitment.dto';
import { TeamRecruitmentService } from './team-recruitment.service';

/**
 * 팀원 모집. teams.module.ts 의 controllers 에서 TeamsController 보다 앞에 둔다 — 'teams/recruiting' 이
 * 'teams/:teamId' 에 먼저 잡히지 않게.
 */
@Controller()
export class TeamRecruitmentController {
  constructor(private readonly recruitment: TeamRecruitmentService) {}

  @Get('teams/recruiting')
  @UseGuards(OptionalV1AuthGuard)
  list(@CurrentUser() user: V1AuthUser | undefined, @Query() query: RecruitingTeamsQueryDto) {
    return this.recruitment.listRecruiting(user ?? null, query);
  }

  @Get('teams/:teamId/recruitment')
  @UseGuards(V1AuthGuard)
  get(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string) {
    return this.recruitment.getForManager(user, teamId);
  }

  @Post('teams/:teamId/recruitment')
  @UseGuards(V1AuthGuard)
  start(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Body() dto: SaveTeamRecruitmentDto) {
    return this.recruitment.start(user, teamId, dto);
  }

  @Patch('teams/:teamId/recruitment')
  @UseGuards(V1AuthGuard)
  update(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Body() dto: SaveTeamRecruitmentDto) {
    return this.recruitment.update(user, teamId, dto);
  }

  @Post('teams/:teamId/recruitment/extend')
  @UseGuards(V1AuthGuard)
  extend(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string) {
    return this.recruitment.extend(user, teamId);
  }

  @Post('teams/:teamId/recruitment/close')
  @UseGuards(V1AuthGuard)
  close(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string) {
    return this.recruitment.close(user, teamId);
  }
}
