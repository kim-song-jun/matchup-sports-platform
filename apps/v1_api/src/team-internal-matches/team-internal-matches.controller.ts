import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import type { V1AuthUser } from '../auth/v1-auth-user';
import {
  CreateInternalMatchDto,
  FormInternalMatchDto,
  InternalMatchListQueryDto,
  InternalMatchPreviewDto,
  OpenInternalMatchVoteDto,
  RecordInternalMatchResultDto,
  UpdateInternalMatchVoteDto,
  UpdateInternalMatchPlaceDto,
} from './dto/team-internal-match.dto';
import { TeamInternalMatchesService } from './team-internal-matches.service';

/** 팀 내 경기(자체전). 전부 로그인 필수 — 읽기는 팀원, 쓰기는 팀장·매니저(서비스가 검증). */
@Controller('teams/:teamId/internal-matches')
@UseGuards(V1AuthGuard)
export class TeamInternalMatchesController {
  constructor(private readonly matches: TeamInternalMatchesService) {}

  @Get()
  list(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Query() query: InternalMatchListQueryDto) {
    return this.matches.list(user, teamId, query);
  }

  @Post('preview')
  preview(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Body() dto: InternalMatchPreviewDto) {
    return this.matches.preview(user, teamId, dto);
  }

  @Post()
  create(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Body() dto: CreateInternalMatchDto) {
    return this.matches.create(user, teamId, dto);
  }

  /** 참석 투표 열기 — 팀 일정에 올라가고 팀원에게 알림이 간다. 팀 수는 팀을 짤 때(formation) 정한다. */
  @Post('votes')
  openVote(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Body() dto: OpenInternalMatchVoteDto) {
    return this.matches.openVote(user, teamId, dto);
  }

  /** 투표 중인 경기의 시작 시각·응답 마감 고치기 — 팀원에게 바뀐 내용이 알림으로 간다. 이미 낸 응답은 그대로 남는다. */
  @Patch(':matchId/vote')
  updateVote(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('matchId') matchId: string,
    @Body() dto: UpdateInternalMatchVoteDto,
  ) {
    return this.matches.updateVote(user, teamId, matchId, dto);
  }

  /** 팀 편성이 끝난 경기의 장소 고치기. 투표 중에는 `vote` 로 고친다. */
  @Patch(':matchId/place')
  updatePlace(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('matchId') matchId: string,
    @Body() dto: UpdateInternalMatchPlaceDto,
  ) {
    return this.matches.updatePlace(user, teamId, matchId, dto);
  }

  /** 마감하고 팀 짜기 — 참석 투표 중인 경기의 편성을 확정하고 투표를 닫는다. */
  @Post(':matchId/formation')
  form(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('matchId') matchId: string,
    @Body() dto: FormInternalMatchDto,
  ) {
    return this.matches.form(user, teamId, matchId, dto);
  }

  @Get(':matchId')
  detail(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Param('matchId') matchId: string) {
    return this.matches.detail(user, teamId, matchId);
  }

  @Put(':matchId/result')
  recordResult(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Param('matchId') matchId: string,
    @Body() dto: RecordInternalMatchResultDto,
  ) {
    return this.matches.recordResult(user, teamId, matchId, dto);
  }

  @Delete(':matchId')
  remove(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string, @Param('matchId') matchId: string) {
    return this.matches.remove(user, teamId, matchId);
  }
}
