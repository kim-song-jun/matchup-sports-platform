import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../auth/current-user.decorator';
import { OptionalV1AuthGuard } from '../../auth/optional-v1-auth.guard';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { TeamRecordsQueryDto } from './dto/public-records-query.dto';
import { PublicTeamRecordsService } from './public-team-records.service';

/**
 * Task 24 -- `GET /teams/:id/records` (public, no consent gate needed at team level).
 *
 * 팀이 기록 공개를 껐으면(`recordsVisible=false`) 그 팀 활동 멤버만 본다. 로그인 여부는 서버 세션으로만
 * 판단하고(`OptionalV1AuthGuard` — 비로그인은 `viewer`가 `undefined`) 쿼리·헤더로는 받지 않는다.
 */
@Controller('teams')
@UseGuards(OptionalV1AuthGuard)
export class PublicTeamRecordsController {
  constructor(private readonly teamRecords: PublicTeamRecordsService) {}

  @Get(':teamId/records')
  getRecords(
    @CurrentUser() viewer: V1AuthUser | undefined,
    @Param('teamId') teamId: string,
    @Query() query: TeamRecordsQueryDto,
  ) {
    return this.teamRecords.getRecords(teamId, query, viewer?.id);
  }
}
