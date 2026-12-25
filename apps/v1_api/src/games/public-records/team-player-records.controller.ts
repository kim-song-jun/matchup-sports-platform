import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../auth/current-user.decorator';
import { OptionalV1AuthGuard } from '../../auth/optional-v1-auth.guard';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { TeamPlayerRecordsQueryDto } from './dto/public-records-query.dto';
import { TeamPlayerRecordsService } from './team-player-records.service';

/**
 * 팀 상세 기록 탭의 선수 기록(명예의 전당·전체 순위). 팀이 기록을 공개하면 누구나, 끄면 그 팀 활동 멤버만
 * 본다 — 판정은 서비스가 한다. 로그인 여부는 서버 세션으로만 본다(`OptionalV1AuthGuard`, 비로그인은 `undefined`).
 */
@Controller('teams')
@UseGuards(OptionalV1AuthGuard)
export class TeamPlayerRecordsController {
  constructor(private readonly playerRecords: TeamPlayerRecordsService) {}

  @Get(':teamId/player-records')
  getPlayerRecords(
    @CurrentUser() viewer: V1AuthUser | undefined,
    @Param('teamId') teamId: string,
    @Query() query: TeamPlayerRecordsQueryDto,
  ) {
    return this.playerRecords.getPlayerRecords(viewer?.id, teamId, query);
  }
}
