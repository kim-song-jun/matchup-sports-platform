import { UpdateLeagueSettingsDto } from './dto/league-settings.dto';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import {
  AddLeagueTeamDto,
  AddPreviousSeasonTeamsDto,
  LinkNextSeasonDto,
  ApplyLeagueTemplateDto,
  PreviewLeagueTemplateDto,
  CancelLeagueFixtureDto,
  ChangeLeagueStateDto,
  CreateLeagueMatchDto,
  CreateManualLeagueFixtureDto,
  CreateManualLeagueFixturesBatchDto,
  DeleteLeagueFixtureDto,
  GenerateLeagueFixturesDto,
  OpenLeagueRegistrationDto,
  RegenerateLeagueFixturesDto,
  RevertLeagueCompletionDto,
  CompleteLeagueDto,
  HoldLeagueDto,
  ResumeLeagueDto,
  UpdateLeagueDisciplineDto,
  UpdateLeagueFixtureDto,
  UpdateLeagueVisibilityDto,
} from './dto/league-match.dto';
import { ADMIN_LIST_VISIBILITIES, type AdminListVisibility } from '../tournaments/dto/admin-tournament.dto';
import { LeagueMatchAdminService } from './league-match-admin.service';
import { LEAGUE_LIST_STATUS_FILTERS, type LeagueListStatusFilter } from './league-list-status';

// ParseUUIDPipe 기본 예외는 code 없는 영어 메시지라 AllExceptionsFilter 가 INTERNAL_ERROR 로
// 내보낸다 — 도메인 코드/해요체 계약(main.ts ValidationPipe 와 동일 컨벤션)으로 맞춘다.
const leagueIdPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new BadRequestException({ code: 'LEAGUE_ID_INVALID', message: '올바르지 않은 리그 ID예요.' }),
});
const teamMatchIdPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new BadRequestException({ code: 'TEAM_MATCH_ID_INVALID', message: '올바르지 않은 경기 ID예요.' }),
});
const teamIdPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new BadRequestException({ code: 'LEAGUE_TEAM_ID_INVALID', message: '올바르지 않은 팀 ID예요.' }),
});

/** 리그 목록 필터 — 체계 id(uuid) 또는 'independent'(무소속만). 없으면 전체. */
export class AdminLeagueListQueryDto {
  @IsOptional()
  @Matches(/^(independent|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i, {
    message: '올바르지 않은 체계 필터예요.',
  })
  seriesId?: string;

  @IsOptional()
  @IsIn(ADMIN_LIST_VISIBILITIES)
  visibility?: AdminListVisibility;

  /** 리그 이름 또는 소속 체계 이름(부분 일치, 대소문자 무시). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  /** 상태 칩 — 표의 상태 알약과 같은 단위(취소 행은 completed 로 묶인다). */
  @IsOptional()
  @IsIn(LEAGUE_LIST_STATUS_FILTERS)
  status?: LeagueListStatusFilter;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

@Controller('admin/league-matches')
@UseGuards(V1AuthGuard)
export class LeagueMatchAdminController {
  constructor(private readonly service: LeagueMatchAdminService) {}

  @Get()
  list(@CurrentUser() user: V1AuthUser, @Query() query: AdminLeagueListQueryDto) {
    return this.service.list(user, query.seriesId, query.visibility, { q: query.q, status: query.status, limit: query.limit });
  }

  @Get(':leagueId/settings')
  settings(@CurrentUser() user: V1AuthUser, @Param('leagueId', leagueIdPipe) id: string) {
    return this.service.settings(user, id);
  }

  @Patch(':leagueId/settings')
  updateSettings(@CurrentUser() user: V1AuthUser, @Param('leagueId', leagueIdPipe) id: string, @Body() dto: UpdateLeagueSettingsDto) {
    return this.service.updateSettings(user, id, dto);
  }

  @Get(':leagueId')
  detail(@CurrentUser() user: V1AuthUser, @Param('leagueId', leagueIdPipe) leagueId: string) {
    return this.service.detail(user, leagueId);
  }

  @Patch(':leagueId/visibility')
  updateVisibility(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: UpdateLeagueVisibilityDto,
  ) {
    return this.service.updateVisibility(user, leagueId, dto);
  }

  @Post()
  create(@CurrentUser() user: V1AuthUser, @Body() dto: CreateLeagueMatchDto) {
    return this.service.create(user, dto);
  }

  // R13: 참가팀 조회. 재생성 확인 모달에서 "지금 이 팀들로 다시 만든다"를 보여주는 용도.
  @Get(':leagueId/teams')
  listTeams(@CurrentUser() user: V1AuthUser, @Param('leagueId', leagueIdPipe) leagueId: string) {
    return this.service.listTeams(user, leagueId);
  }

  // 그룹 B 감사 결함 1: 개설 후 참가팀 추가. 로스터 변경 자체는 언제나 허용하고(대진에
  // 즉시 반영되지는 않는다 — 서비스 응답의 hasExistingFixtures 참고), create()와 동일한
  // "활성 + 리그 종목과 일치" 규칙을 재사용한다.
  @Post(':leagueId/teams')
  addTeam(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: AddLeagueTeamDto,
  ) {
    return this.service.addTeam(user, leagueId, dto);
  }

  /** 지난 시즌 확정 팀을 골라 한 번에 참가 확정으로 넣고 지난 명단을 이어받는다(독립 리그의 다음 시즌). */
  @Post(':leagueId/previous-season-teams')
  addPreviousSeasonTeams(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: AddPreviousSeasonTeamsDto,
  ) {
    return this.service.addPreviousSeasonTeams(user, leagueId, dto);
  }

  /** 이 리그의 다음 시즌으로 이을 수 있는 리그 후보 — 같은 종목의 독립 리그 중 지난 시즌이 아직 없는 것(2026-11-19). */
  @Get(':leagueId/next-season/candidates')
  nextSeasonCandidates(@CurrentUser() user: V1AuthUser, @Param('leagueId', leagueIdPipe) leagueId: string) {
    return this.service.nextSeasonCandidates(user, leagueId);
  }

  /** 이미 만든 리그를 이 리그의 다음 시즌으로 잇는다. 이미 들어온 팀·명단은 바꾸지 않는다. */
  @Post(':leagueId/next-season/link')
  linkNextSeason(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: LinkNextSeasonDto,
  ) {
    return this.service.linkNextSeason(user, leagueId, dto);
  }

  /** 이어진 다음 시즌 연결을 푼다. 이미 옮겨 온 명단은 그대로 남는다. */
  @Delete(':leagueId/next-season/link')
  unlinkNextSeason(@CurrentUser() user: V1AuthUser, @Param('leagueId', leagueIdPipe) leagueId: string) {
    return this.service.unlinkNextSeason(user, leagueId);
  }

  // 그룹 B 감사 결함 1: 개설 후 참가팀 제거. 이 팀이 낀 대진에 공식 결과가 확정돼 있으면
  // 서비스가 409로 거부한다(league-lifecycle-rules.checkLeagueTeamRemovalAllowed 참고 —
  // standings 계산이 로스터 기준으로 팀을 필터링해 데이터 손상으로 이어지기 때문).
  // 허용되면 이 팀이 낀 미확정 대진을 cancelFixture와 동일한 후처리로 함께 취소한다.
  @Delete(':leagueId/teams/:teamId')
  removeTeam(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Param('teamId', teamIdPipe) teamId: string,
  ) {
    return this.service.removeTeam(user, leagueId, teamId);
  }

  // 그룹 B 감사 결함 3: 최초 대진 생성 전 미리보기. DB를 바꾸지 않는다 — 팀 자동구성
  // preview(matches/:id/teams/preview)와 같은 dry-run 패턴. generateFixtures와 완전히
  // 같은 전제 검증(팀 2개 이상·활성 경기 설정·비활성/삭제 팀 없음)을 그대로 돌려서
  // "미리보기는 통과했는데 실제 생성은 실패"가 나지 않게 한다.
  @Post(':leagueId/fixtures/preview')
  previewFixtures(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: GenerateLeagueFixturesDto,
  ) {
    return this.service.previewFixtures(user, leagueId, dto);
  }

  @Post(':leagueId/fixtures')
  generateFixtures(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: GenerateLeagueFixturesDto,
  ) {
    return this.service.generateFixtures(user, leagueId, dto);
  }

  /**
   * 수동 대진 추가 (Task 164 BE-1) — 운영자가 한 경기씩 직접 넣는다.
   *
   * ⚠️ **`POST :leagueId/fixtures` 와 충돌하지 않는다** — 정적 세그먼트가 하나 더 붙어
   * 경로 세그먼트 수가 다르다(regenerate 와 같은 이유). 라우트 순서에 기대지 않는다.
   */
  @Post(':leagueId/fixtures/manual')
  createManualFixture(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: CreateManualLeagueFixtureDto,
  ) {
    return this.service.createManualFixture(user, leagueId, dto);
  }

  /** 수동 대진 여러 경기를 한 트랜잭션으로 만든다(주차 단위 추가). 세그먼트 수가 달라 `:teamMatchId/cancel` 과 겹치지 않는다. */
  @Post(':leagueId/fixtures/manual/batch')
  createManualFixtures(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: CreateManualLeagueFixturesBatchDto,
  ) {
    return this.service.createManualFixtures(user, leagueId, dto.fixtures, dto.expectedFixtureCount);
  }

  // 자리 기반 빈 대진 템플릿. 정적 세그먼트('template')라 `POST :leagueId/fixtures`·`/manual`·`/regenerate` 와 충돌하지 않는다.
  @Post(':leagueId/fixtures/template')
  applyTemplate(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: ApplyLeagueTemplateDto,
  ) {
    return this.service.applyTemplate(user, leagueId, dto);
  }

  // 템플릿 미리보기 — 쓰기 없음. 세그먼트 수(4)가 달라 위 라우트와 충돌하지 않는다.
  @Post(':leagueId/fixtures/template/preview')
  @HttpCode(200)
  previewTemplate(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: PreviewLeagueTemplateDto,
  ) {
    return this.service.previewTemplate(user, leagueId, dto);
  }

  // R13: 대진 재생성 — 기존 대진 전부를 취소하고 같은 팀 로스터로 새 라운드로빈 대진을 만든다.
  // 파괴적 조작이라 사유가 필수이고(RegenerateLeagueFixturesDto), 공식 결과가 확정된 대진이
  // 하나라도 있으면 서비스가 409 LEAGUE_FIXTURES_HAVE_OFFICIAL_RESULTS로 거부한다.
  // 정적 세그먼트('regenerate')를 :leagueId/fixtures 뒤에 붙이는 라우트라
  // POST :leagueId/fixtures(대진 생성)와 경로 세그먼트 수가 달라 충돌하지 않는다.
  @Post(':leagueId/fixtures/regenerate')
  regenerateFixtures(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: RegenerateLeagueFixturesDto,
  ) {
    return this.service.regenerateFixtures(user, leagueId, dto);
  }

  /** 시작 전 리그 대진·자리 초기화 — 시작했거나 결과가 있는 경기가 있으면 409 BRACKET_LOCKED. */
  @Post(':leagueId/fixtures/reset')
  @HttpCode(200)
  resetFixtures(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
  ) {
    return this.service.resetFixtures(user, leagueId);
  }

  @Patch(':leagueId/fixtures/:teamMatchId')
  updateFixture(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Param('teamMatchId', teamMatchIdPipe) teamMatchId: string,
    @Body() dto: UpdateLeagueFixtureDto,
  ) {
    return this.service.updateFixture(user, leagueId, teamMatchId, dto);
  }

  /** 홈 ↔ 원정(및 연결 슬롯·사이드) 맞바꾸기 — 시작 전·미확정 경기만 가능. */
  @Post(':leagueId/fixtures/:teamMatchId/swap-pair/:otherId')
  @HttpCode(200)
  swapFixturePair(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Param('teamMatchId', teamMatchIdPipe) first: string,
    @Param('otherId', teamMatchIdPipe) second: string,
  ) {
    return this.service.swapFixturePair(user, leagueId, first, second);
  }

  @Post(':leagueId/fixtures/:teamMatchId/swap-sides')
  @HttpCode(200)
  swapFixtureSides(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Param('teamMatchId', teamMatchIdPipe) teamMatchId: string,
  ) {
    return this.service.swapFixtureSides(user, leagueId, teamMatchId);
  }

  // R12: 리그 대진 전용 취소. idempotent — 이미 cancelled면 alreadyProcessed: true.
  // POST :id/cancel 컨벤션(matches/mercenary/marketplace orders 전역 패턴)을 그대로 따른다.
  @Post(':leagueId/fixtures/:teamMatchId/cancel')
  @HttpCode(200)
  cancelFixture(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Param('teamMatchId', teamMatchIdPipe) teamMatchId: string,
    @Body() dto: CancelLeagueFixtureDto,
  ) {
    return this.service.cancelFixture(user, leagueId, teamMatchId, dto);
  }

  /** 경기 삭제 — 취소하고 대진표에서 숨긴다. 시작했거나 결과가 있는 경기는 먼저 취소해야 한다. */
  @Post(':leagueId/fixtures/:teamMatchId/delete')
  @HttpCode(200)
  deleteFixture(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Param('teamMatchId', teamMatchIdPipe) teamMatchId: string,
    @Body() dto: DeleteLeagueFixtureDto,
  ) {
    return this.service.deleteFixture(user, leagueId, teamMatchId, dto);
  }

  /**
   * 출전정지 규정 수정. 리그 첫 경기가 시작되면 잠긴다 — 규정이 이미 치른 경기의 카드까지
   * 소급해서 세기 때문이다(서비스 쪽 주석 참고).
   */
  @Patch(':leagueId')
  updateDiscipline(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: UpdateLeagueDisciplineDto,
  ) {
    return this.service.updateDiscipline(user, leagueId, dto);
  }

  /** 리그 상태 변경 — 준비 중·진행 중·보류·종료 중 목표 상태 하나를 받는다. */
  @Post(':leagueId/state')
  @HttpCode(200)
  changeState(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: ChangeLeagueStateDto,
  ) {
    return this.service.changeState(user, leagueId, dto);
  }

  @Post(':leagueId/open-registration')
  @HttpCode(200)
  openRegistration(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: OpenLeagueRegistrationDto,
  ) {
    return this.service.openRegistration(user, leagueId, dto);
  }

  // R6: 전 대진 확정 시 자동으로 completed 전이한 리그를, 결과 정정 등을 위해
  // 운영자가 다시 active로 되돌리는 액션. idempotent — 이미 active면 alreadyProcessed: true.
  //
  // POST 다 — 이 저장소의 멱등 액션 컨벤션이 `POST :id/<action>` 이기 때문이다
  // (matches/mercenary/marketplace orders 전역 패턴, 이 파일의 cancelFixture 도 같다).
  // 이 라우트만 PATCH 였던 탓에 재감사 중 POST 로 호출했다가 404 INTERNAL_ERROR 를
  // 받았다 — 한 컨트롤러 안에서 같은 성격의 액션이 서로 다른 메서드를 쓰면 호출부가 매번
  // 파일을 열어봐야 한다. @HttpCode(200) 도 cancelFixture 와 맞춘다(생성이 아니라 상태 전이).
  /** 리그 보류 — 취소 대신 쓴다. 상태 on_hold + 리그·경기 비공개, 대진·결과는 그대로. 사유 필수. */
  @Post(':leagueId/hold')
  @HttpCode(200)
  holdLeague(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: HoldLeagueDto,
  ) {
    return this.service.holdLeague(user, leagueId, dto);
  }

  /** 보류 해제 — 보류 직전 상태·공개 여부로 되돌린다. */
  @Post(':leagueId/resume')
  @HttpCode(200)
  resumeLeague(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: ResumeLeagueDto,
  ) {
    return this.service.resumeLeague(user, leagueId, dto);
  }

  /** 리그 종료 — 진행 중이면서 남은 대진이 모두 확정·취소된 리그를 completed 로 닫는다. */
  @Post(':leagueId/complete')
  @HttpCode(200)
  completeLeague(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: CompleteLeagueDto,
  ) {
    return this.service.completeLeague(user, leagueId, dto);
  }

  @Post(':leagueId/revert-completion')
  @HttpCode(200)
  revertCompletion(
    @CurrentUser() user: V1AuthUser,
    @Param('leagueId', leagueIdPipe) leagueId: string,
    @Body() dto: RevertLeagueCompletionDto,
  ) {
    return this.service.revertCompletion(user, leagueId, dto);
  }
}
