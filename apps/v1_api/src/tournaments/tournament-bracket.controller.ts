import { StageLegacyMutationGuard } from './stages/stage-legacy-mutation.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { applyConditionalEtag, computeWeakEtag } from '../common/http/conditional-etag';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import {
  AssignFixtureLabelsDto,
  GroupTeamSwapDto,
  CreateFixtureDto,
  CreateGroupDto,
  CreateGroupTeamDto,
  CreateBracketByeDto,
  RecordResultDto,
  UpdateFixtureDto,
  UpdateBracketSourcesDto,
  UpdateGroupDto,
} from './dto/admin-bracket.dto';
import { TournamentBracketService } from './tournament-bracket.service';
import {
  ChangeTournamentCompetitionConfigDto,
  CompetitionConfigListQueryDto,
  CreateCompetitionConfigDto,
  CreateCompetitionConfigVersionDto,
  LineupSizeOptionsQueryDto,
} from './competition-config/competition-config.dto';
import { GenerateLeagueFixturesDto } from './dto/admin-league.dto';
import { LeagueFixtureGeneratorService } from './league-fixture-generator.service';

/**
 * 대진(조/픽스처/결과/순위) 어드민 컨트롤러.
 *
 * 모든 엔드포인트는 어드민 전용. 인증은 V1AuthGuard(JWT Bearer) + 서비스 계층의
 * AdminContextService.getMutationAdmin / getActiveAdmin 이중 게이트로 보호한다.
 */
@Controller()
@UseGuards(V1AuthGuard, StageLegacyMutationGuard)
export class TournamentBracketController {
  constructor(
    private readonly bracketService: TournamentBracketService,
    private readonly leagueFixtureGenerator: LeagueFixtureGeneratorService,
  ) {}

  @Post('admin/tournaments/:tournamentId/group-fixture-team-swap')
  swapGroupFixtureTeams(@CurrentUser() user: V1AuthUser, @Param('tournamentId') tournamentId: string, @Body() dto: GroupTeamSwapDto) {
    return this.bracketService.swapGroupFixtureTeams(user, tournamentId, dto);
  }

  @Post('admin/tournaments/:tournamentId/byes')
  createBye(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: CreateBracketByeDto,
  ) {
    return this.bracketService.createBye(user, tournamentId, dto);
  }

  @Get('admin/competition-configs')
  listCompetitionConfigs(
    @CurrentUser() user: V1AuthUser,
    @Query() query: CompetitionConfigListQueryDto,
  ) {
    return this.bracketService.listCompetitionConfigs(user, query);
  }

  /**
   * GET /admin/competition-configs/lineup-size-options?sportId=...
   * 대회 생성/수정 화면의 "출전 인원" 선택지. `admin/competition-configs/:configId/versions`와
   * 세그먼트 수가 달라(1개 vs 2개) 라우트 충돌이 없다.
   */
  @Get('admin/competition-configs/lineup-size-options')
  getLineupSizeOptions(
    @CurrentUser() user: V1AuthUser,
    @Query() query: LineupSizeOptionsQueryDto,
  ) {
    return this.bracketService.getLineupSizeOptions(user, query);
  }

  @Post('admin/competition-configs')
  createCompetitionConfig(
    @CurrentUser() user: V1AuthUser,
    @Body() dto: CreateCompetitionConfigDto,
  ) {
    return this.bracketService.createCompetitionConfig(user, dto);
  }

  @Get('admin/competition-configs/:configId/versions')
  listCompetitionConfigVersions(
    @CurrentUser() user: V1AuthUser,
    @Param('configId') configId: string,
  ) {
    return this.bracketService.listCompetitionConfigVersions(user, configId);
  }

  @Post('admin/competition-configs/:configId/versions')
  createCompetitionConfigVersion(
    @CurrentUser() user: V1AuthUser,
    @Param('configId') configId: string,
    @Body() dto: CreateCompetitionConfigVersionDto,
  ) {
    return this.bracketService.createCompetitionConfigVersion(user, configId, dto);
  }

  @Patch('admin/tournaments/:tournamentId/competition-config')
  changeTournamentCompetitionConfig(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: ChangeTournamentCompetitionConfigDto,
  ) {
    return this.bracketService.changeTournamentCompetitionConfig(user, tournamentId, dto);
  }

  /** POST /admin/tournaments/:tournamentId/groups — 조 생성 */
  @Post('admin/tournaments/:tournamentId/groups')
  createGroup(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: CreateGroupDto,
  ) {
    return this.bracketService.createGroup(user, tournamentId, dto);
  }

  /**
   * POST /admin/tournaments/:tournamentId/group-teams — 조 팀 배정
   * registrationId는 confirmed 상태 팀만 허용, 같은 group 내 중복 배정 금지.
   */
  @Post('admin/tournaments/:tournamentId/group-teams')
  createGroupTeam(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: CreateGroupTeamDto,
  ) {
    return this.bracketService.createGroupTeam(user, tournamentId, dto);
  }

  /**
   * POST /admin/tournaments/:tournamentId/fixtures — 픽스처 생성
   * home/awayRegistrationId, parentFixtureId는 미배정 가능(nullable).
   * 4강 합산 자동 계산은 미지원 — parentFixtureId 연결만 수행한다.
   */
  @Post('admin/tournaments/:tournamentId/fixtures')
  createFixture(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: CreateFixtureDto,
  ) {
    return this.bracketService.createFixture(user, tournamentId, dto);
  }

  /** 임시 이름만 적힌 빈 칸에 팀을 한 번에 넣는다. */
  @Post('admin/tournaments/:tournamentId/fixtures/assign-labels')
  @HttpCode(200)
  assignTeamsByLabel(@CurrentUser() user: V1AuthUser, @Param('tournamentId') tournamentId: string, @Body() dto: AssignFixtureLabelsDto) {
    return this.bracketService.assignTeamsByLabel(user, tournamentId, dto);
  }

  /**
   * POST /admin/tournaments/:tournamentId/league/fixtures/generate — 리그 대진 자동 생성
   * 리그(format=league) 대회의 조별 라운드로빈 대진을 일괄 생성한다.
   */
  @Post('admin/tournaments/:tournamentId/league/fixtures/generate')
  generateLeagueFixtures(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Body() dto: GenerateLeagueFixturesDto,
  ) {
    return this.leagueFixtureGenerator.generate(user, tournamentId, dto);
  }

  /** PATCH /admin/fixtures/:fixtureId — 경기 일정·장소·대진 수정 (결과 있으면 팀 변경 409) */
  @Patch('admin/fixtures/:fixtureId')
  updateFixture(
    @CurrentUser() user: V1AuthUser,
    @Param('fixtureId') fixtureId: string,
    @Body() dto: UpdateFixtureDto,
  ) {
    return this.bracketService.updateFixture(user, fixtureId, dto);
  }

  @Patch('admin/fixtures/:fixtureId/bracket-sources')
  updateBracketSources(@CurrentUser() user: V1AuthUser, @Param('fixtureId') fixtureId: string, @Body() dto: UpdateBracketSourcesDto) {
    return this.bracketService.updateBracketSources(user, fixtureId, dto);
  }

  /** POST /admin/fixtures/:fixtureId/swap-sides — 시작 전 경기의 홈·원정 자리를 서로 바꾼다. */
  @Post('admin/fixtures/:fixtureId/swap-sides')
  @HttpCode(200)
  swapFixtureSides(@CurrentUser() user: V1AuthUser, @Param('fixtureId') fixtureId: string) {
    return this.bracketService.swapFixtureSides(user, fixtureId);
  }

  /** DELETE /admin/fixtures/:fixtureId — 시작 전 경기 삭제 (Game·감사 보존, 시작/결과/진출 배정 있으면 409) */
  @Delete('admin/fixtures/:fixtureId')
  deleteFixture(@CurrentUser() user: V1AuthUser, @Param('fixtureId') fixtureId: string) {
    return this.bracketService.deleteFixture(user, fixtureId);
  }

  @Delete('admin/fixtures/:fixtureId/result')
  deleteFixtureResult(@CurrentUser() user: V1AuthUser, @Param('fixtureId') fixtureId: string) {
    return this.bracketService.deleteFixtureResult(user, fixtureId);
  }

  /** PATCH /admin/groups/:groupId — 조 이름·진출 팀 수 수정 */
  @Patch('admin/groups/:groupId')
  updateGroup(
    @CurrentUser() user: V1AuthUser,
    @Param('groupId') groupId: string,
    @Body() dto: UpdateGroupDto,
  ) {
    return this.bracketService.updateGroup(user, groupId, dto);
  }

  /** DELETE /admin/groups/:groupId — 조 삭제 (팀 배정·경기 있으면 409) */
  @Delete('admin/groups/:groupId')
  deleteGroup(@CurrentUser() user: V1AuthUser, @Param('groupId') groupId: string) {
    return this.bracketService.deleteGroup(user, groupId);
  }

  /** DELETE /admin/group-teams/:groupTeamId — 조 팀 배정 해제 (해당 순위 행 정리) */
  @Delete('admin/group-teams/:groupTeamId')
  removeGroupTeam(@CurrentUser() user: V1AuthUser, @Param('groupTeamId') groupTeamId: string) {
    return this.bracketService.removeGroupTeam(user, groupTeamId);
  }

  @Post('admin/fixtures/:fixtureId/result')
  recordResult(
    @CurrentUser() user: V1AuthUser,
    @Param('fixtureId') fixtureId: string,
    @Body() dto: RecordResultDto,
  ) {
    return this.bracketService.recordResult(user, fixtureId, dto);
  }

  /**
   * POST /admin/tournaments/:tournamentId/standings/recalculate
   * phase='group' 그룹의 completed 픽스처를 집계해 V1TournamentStanding upsert.
   * 승부차기(hasPenalty) 경기는 정규 스코어 기준으로 집계(조별리그 무승부 처리).
   */
  @Post('admin/tournaments/:tournamentId/standings/recalculate')
  recalculateStandings(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
  ) {
    return this.bracketService.recalculateStandings(user, tournamentId);
  }

  /**
   * GET /admin/tournaments/:tournamentId/bracket
   * 조/픽스처/순위 전체 조회 (어드민 운영 화면용).
   * groups[]+fixtures[]+standings[] 반환.
   */
  @Get('admin/tournaments/:tournamentId/bracket')
  async getBracket(
    @CurrentUser() user: V1AuthUser,
    @Param('tournamentId') tournamentId: string,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const payload = await this.bracketService.getBracket(user, tournamentId);
    if (req && res && applyConditionalEtag(req, res, computeWeakEtag(payload))) {
      return undefined;
    }
    return payload;
  }
}
