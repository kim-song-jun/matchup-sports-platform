import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../auth/current-user.decorator';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { V1AuthGuard } from '../../auth/v1-auth.guard';
import { TeamPlayerRecordsQueryDto } from './dto/public-records-query.dto';
import { TeamPlayerRecordsService } from './team-player-records.service';

/** 팀 상세 기록 탭의 선수 기록 — 팀 활동 멤버만(권한 판정은 서비스가 한다). */
@Controller('teams')
@UseGuards(V1AuthGuard)
export class TeamPlayerRecordsController {
  constructor(private readonly playerRecords: TeamPlayerRecordsService) {}

  @Get(':teamId/player-records')
  getPlayerRecords(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Query() query: TeamPlayerRecordsQueryDto,
  ) {
    return this.playerRecords.getPlayerRecords(user, teamId, query);
  }
}
