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
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { UPLOAD_HARD_CAP_BYTES } from '../uploads/uploads.controller';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { Throttle } from '@nestjs/throttler';
import {
  AdminGlobalSearchQueryDto,
  AdminListQueryDto,
  AdminLogsQueryDto,
  AdminInquiryListQueryDto,
  AdminMatchListQueryDto,
  AdminOverviewQueryDto,
  AdminPopupListQueryDto,
  AdminReportedTeamListQueryDto,
  AdminTeamListQueryDto,
  AdminTeamMatchListQueryDto,
  AdminNoticeListQueryDto,
  AdminUserListQueryDto,
  ChangeMatchStatusDto,
  ChangeMatchVisibilityDto,
  ChangeInquiryStatusDto,
  ChangeTeamMatchStatusDto,
  ChangeTeamStatusDto,
  ChangeUserStatusDto,
  RenameArchivedTeamDto,
  CreateAdminNoticeDto,
  CreateAdminPopupDto,
  DeleteAdminUserDto,
  GrantAdminDto,
  ReleaseAdminUserPhoneDto,
  ReplyInquiryDto,
  UpdateAdminNoticeDto,
  UpdateAdminPopupDto,
  UpdateAdminDto,
  RemoveAdminFromRosterDto,
} from './dto/admin.dto';
import { SetMatchOnlineDto } from './dto/set-match-online.dto';
import { AdminService } from './admin.service';
import { UploadsService } from '../uploads/uploads.service';
import '../uploads/multer.types';

@Controller('admin')
@UseGuards(V1AuthGuard)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('me')
  me(@CurrentUser() user: V1AuthUser) {
    return this.adminService.me(user);
  }

  /** 사이드바·상단 운영 알림 4대 큐 배지 건수를 1회 왕복으로 집계한다. */
  @Get('shell-badges')
  shellBadges(@CurrentUser() user: V1AuthUser) {
    return this.adminService.shellBadges(user);
  }

  @Post('content-assets')
  // UploadsService.storeFiles() is the single content validator (mimetype + precise
  // 5MB) and returns clear 400s — see uploads.controller.ts's uploadFiles() for the
  // full rationale. The multer fileSize limit here is only a hard DoS backstop
  // (above the 5MB service limit), matching that same endpoint's cap.
  @UseInterceptors(FilesInterceptor('files', 1, {
    dest: UploadsService.UPLOAD_BASE,
    limits: { fileSize: UPLOAD_HARD_CAP_BYTES, files: 1 },
  }))
  createContentAsset(
    @CurrentUser() user: V1AuthUser,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    return this.adminService.createContentAsset(user, files ?? []);
  }

  @Delete('content-assets/:assetId')
  deleteContentAsset(@CurrentUser() user: V1AuthUser, @Param('assetId') assetId: string) {
    return this.adminService.deleteContentAsset(user, assetId);
  }

  @Get('overview')
  overview(@CurrentUser() user: V1AuthUser, @Query() query: AdminOverviewQueryDto) {
    return this.adminService.overview(user, query);
  }

  @Post('users/:userId/status')
  changeUserStatus(
    @CurrentUser() user: V1AuthUser,
    @Param('userId') userId: string,
    @Body() dto: ChangeUserStatusDto,
  ) {
    return this.adminService.changeUserStatus(user, userId, dto);
  }

  @Post('users/:userId/phone/release')
  releaseUserPhone(
    @CurrentUser() user: V1AuthUser,
    @Param('userId') userId: string,
    @Body() dto: ReleaseAdminUserPhoneDto,
  ) {
    return this.adminService.releaseUserPhone(user, userId, dto);
  }

  @Post('matches/:matchId/status')
  changeMatchStatus(
    @CurrentUser() user: V1AuthUser,
    @Param('matchId') matchId: string,
    @Body() dto: ChangeMatchStatusDto,
  ) {
    return this.adminService.changeMatchStatus(user, matchId, dto);
  }

  @Post('matches/:matchId/hide')
  hideMatch(
    @CurrentUser() user: V1AuthUser,
    @Param('matchId') matchId: string,
    @Body() dto: ChangeMatchVisibilityDto,
  ) {
    return this.adminService.hideMatch(user, matchId, dto);
  }

  @Post('matches/:matchId/unhide')
  unhideMatch(
    @CurrentUser() user: V1AuthUser,
    @Param('matchId') matchId: string,
    @Body() dto: ChangeMatchVisibilityDto,
  ) {
    return this.adminService.unhideMatch(user, matchId, dto);
  }

  @Patch('matches/:matchId/online')
  setMatchOnline(
    @CurrentUser() user: V1AuthUser,
    @Param('matchId') matchId: string,
    @Body() dto: SetMatchOnlineDto,
  ) {
    return this.adminService.setMatchOnline(user, matchId, dto);
  }

  @Post('teams/:teamId/status')
  changeTeamStatus(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Body() dto: ChangeTeamStatusDto,
  ) {
    return this.adminService.changeTeamStatus(user, teamId, dto);
  }

  @Post('teams/:teamId/name')
  renameArchivedTeam(
    @CurrentUser() user: V1AuthUser,
    @Param('teamId') teamId: string,
    @Body() dto: RenameArchivedTeamDto,
  ) {
    return this.adminService.renameArchivedTeam(user, teamId, dto);
  }

  @Post('team-matches/:teamMatchId/status')
  changeTeamMatchStatus(
    @CurrentUser() user: V1AuthUser,
    @Param('teamMatchId') teamMatchId: string,
    @Body() dto: ChangeTeamMatchStatusDto,
  ) {
    return this.adminService.changeTeamMatchStatus(user, teamMatchId, dto);
  }

  /** 전역 검색 — 커맨드 팔레트(⌘K). 클라이언트 300ms debounce 전제, 남용 방지로 60회/분 제한 */
  @Get('search')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  globalSearch(@CurrentUser() user: V1AuthUser, @Query() query: AdminGlobalSearchQueryDto) {
    return this.adminService.globalSearch(user, query);
  }

  /** 할 일 인박스 — 운영자 액션 대기 항목 요약 (M3 허브) */
  @Get('hub/inbox')
  hubInbox(@CurrentUser() user: V1AuthUser) {
    return this.adminService.hubInbox(user);
  }

  @Get('action-logs')
  actionLogs(@CurrentUser() user: V1AuthUser, @Query() query: AdminLogsQueryDto): ReturnType<AdminService['actionLogs']> {
    return this.adminService.actionLogs(user, query);
  }

  @Get('game-start-reverts')
  gameStartReverts(@CurrentUser() user: V1AuthUser, @Query() query: AdminLogsQueryDto) {
    return this.adminService.gameStartReverts(user, query);
  }

  @Get('operation-audits')
  operationAudits(@CurrentUser() user: V1AuthUser, @Query() query: AdminLogsQueryDto) {
    return this.adminService.operationAudits(user, query);
  }

  @Get('status-change-logs')
  statusChangeLogs(@CurrentUser() user: V1AuthUser, @Query() query: AdminLogsQueryDto) {
    return this.adminService.statusChangeLogs(user, query);
  }

  // ─── Users ────────────────────────────────────────────────────────────────

  @Get('users')
  listUsers(@CurrentUser() user: V1AuthUser, @Query() query: AdminUserListQueryDto) {
    return this.adminService.listUsers(user, query);
  }

  @Get('users/:userId')
  getUser(@CurrentUser() user: V1AuthUser, @Param('userId') userId: string): ReturnType<AdminService['getUser']> {
    return this.adminService.getUser(user, userId);
  }

  @Delete('users/:userId')
  deleteUser(
    @CurrentUser() user: V1AuthUser,
    @Param('userId') userId: string,
    @Body() dto: DeleteAdminUserDto,
  ) {
    return this.adminService.deleteUser(user, userId, dto);
  }

  // ─── Matches ──────────────────────────────────────────────────────────────

  @Get('matches')
  listMatches(@CurrentUser() user: V1AuthUser, @Query() query: AdminMatchListQueryDto) {
    return this.adminService.listMatches(user, query);
  }

  @Get('matches/:matchId')
  getMatch(@CurrentUser() user: V1AuthUser, @Param('matchId') matchId: string) {
    return this.adminService.getMatch(user, matchId);
  }

  // ─── Teams ────────────────────────────────────────────────────────────────

  @Get('teams')
  listTeams(@CurrentUser() user: V1AuthUser, @Query() query: AdminTeamListQueryDto) {
    return this.adminService.listTeams(user, query);
  }

  @Get('teams/:teamId')
  getTeam(@CurrentUser() user: V1AuthUser, @Param('teamId') teamId: string) {
    return this.adminService.getTeam(user, teamId);
  }

  // ─── Popups ───────────────────────────────────────────────────────────────

  @Get('popups')
  listPopups(@CurrentUser() user: V1AuthUser, @Query() query: AdminPopupListQueryDto): ReturnType<AdminService['listPopups']> {
    return this.adminService.listPopups(user, query);
  }

  @Get('popups/:popupId')
  getPopup(@CurrentUser() user: V1AuthUser, @Param('popupId') popupId: string): ReturnType<AdminService['getPopup']> {
    return this.adminService.getPopup(user, popupId);
  }

  @Post('popups')
  createPopup(@CurrentUser() user: V1AuthUser, @Body() dto: CreateAdminPopupDto): ReturnType<AdminService['createPopup']> {
    return this.adminService.createPopup(user, dto);
  }

  @Patch('popups/:popupId')
  updatePopup(
    @CurrentUser() user: V1AuthUser,
    @Param('popupId') popupId: string,
    @Body() dto: UpdateAdminPopupDto,
  ): ReturnType<AdminService['updatePopup']> {
    return this.adminService.updatePopup(user, popupId, dto);
  }

  @Delete('popups/:popupId')
  deletePopup(@CurrentUser() user: V1AuthUser, @Param('popupId') popupId: string) {
    return this.adminService.deletePopup(user, popupId);
  }
  // ─── Notices ──────────────────────────────────────────────────────────────

  @Get('notices')
  listNotices(@CurrentUser() user: V1AuthUser, @Query() query: AdminNoticeListQueryDto): ReturnType<AdminService['listNotices']> {
    return this.adminService.listNotices(user, query);
  }

  @Get('notices/:noticeId')
  getNotice(@CurrentUser() user: V1AuthUser, @Param('noticeId') noticeId: string): ReturnType<AdminService['getNotice']> {
    return this.adminService.getNotice(user, noticeId);
  }

  @Post('notices')
  createNotice(@CurrentUser() user: V1AuthUser, @Body() dto: CreateAdminNoticeDto): ReturnType<AdminService['createNotice']> {
    return this.adminService.createNotice(user, dto);
  }

  @Patch('notices/:noticeId')
  updateNotice(
    @CurrentUser() user: V1AuthUser,
    @Param('noticeId') noticeId: string,
    @Body() dto: UpdateAdminNoticeDto,
  ): ReturnType<AdminService['updateNotice']> {
    return this.adminService.updateNotice(user, noticeId, dto);
  }

  @Delete('notices/:noticeId')
  deleteNotice(@CurrentUser() user: V1AuthUser, @Param('noticeId') noticeId: string) {
    return this.adminService.deleteNotice(user, noticeId);
  }

  // ─── Inquiries ─────────────────────────────────────────────────────────────

  @Get('inquiries')
  listInquiries(@CurrentUser() user: V1AuthUser, @Query() query: AdminInquiryListQueryDto) {
    return this.adminService.listInquiries(user, query);
  }

  /** 사이드바 배지용 — received/reviewing(미답변) 문의 건수만 가볍게 반환 */
  @Get('inquiries/pending-count')
  getPendingInquiryCount(@CurrentUser() user: V1AuthUser) {
    return this.adminService.getPendingInquiryCount(user);
  }

  @Get('inquiries/:inquiryId')
  getInquiry(@CurrentUser() user: V1AuthUser, @Param('inquiryId') inquiryId: string) {
    return this.adminService.getInquiry(user, inquiryId);
  }

  @Post('inquiries/:inquiryId/replies')
  replyInquiry(
    @CurrentUser() user: V1AuthUser,
    @Param('inquiryId') inquiryId: string,
    @Body() dto: ReplyInquiryDto,
  ) {
    return this.adminService.replyInquiry(user, inquiryId, dto);
  }

  @Patch('inquiries/:inquiryId/replies/:replyId')
  updateInquiryReply(
    @CurrentUser() user: V1AuthUser,
    @Param('inquiryId') inquiryId: string,
    @Param('replyId') replyId: string,
    @Body() dto: ReplyInquiryDto,
  ) {
    return this.adminService.updateInquiryReply(user, inquiryId, replyId, dto);
  }

  @Post('inquiries/:inquiryId/status')
  changeInquiryStatus(
    @CurrentUser() user: V1AuthUser,
    @Param('inquiryId') inquiryId: string,
    @Body() dto: ChangeInquiryStatusDto,
  ) {
    return this.adminService.changeInquiryStatus(user, inquiryId, dto);
  }

  // ─── Reports (신고 롤업 / 대리 차단) ───────────────────────────────────────

  @Get('reports/teams')
  listReportedTeams(@CurrentUser() user: V1AuthUser, @Query() query: AdminReportedTeamListQueryDto) {
    return this.adminService.listReportedTeams(user, query);
  }

  // 아무것도 생성하지 않는 멱등 통과(이미 차단됨)가 있어 @HttpCode(200) 없이는 NestJS 가
  // POST 기본값인 201 을 준다 — 아무것도 만들지 않았는데 "생성됨" 이라고 답하는 셈이 된다.
  @Post('inquiries/:inquiryId/block-reported-team')
  @HttpCode(200)
  blockReportedTeam(@CurrentUser() user: V1AuthUser, @Param('inquiryId') inquiryId: string) {
    return this.adminService.blockReportedTeam(user, inquiryId);
  }

  // ─── Team Matches ─────────────────────────────────────────────────────────

  /** Sidebar badge — pending applications the operator can still act on */
  @Get('team-matches/pending-application-count')
  getTeamMatchPendingApplicationCount(@CurrentUser() user: V1AuthUser) {
    return this.adminService.getTeamMatchPendingApplicationCount(user);
  }

  @Get('team-matches')
  listTeamMatches(@CurrentUser() user: V1AuthUser, @Query() query: AdminTeamMatchListQueryDto) {
    return this.adminService.listTeamMatches(user, query);
  }

  @Get('team-matches/:teamMatchId')
  getTeamMatch(@CurrentUser() user: V1AuthUser, @Param('teamMatchId') teamMatchId: string) {
    return this.adminService.getTeamMatch(user, teamMatchId);
  }

  // ─── Admin management (owner-only) ────────────────────────────────────────

  @Get('admins')
  listAdmins(@CurrentUser() user: V1AuthUser, @Query() query: AdminListQueryDto) {
    return this.adminService.listAdmins(user, query);
  }

  @Post('admins')
  grantAdmin(@CurrentUser() user: V1AuthUser, @Body() dto: GrantAdminDto) {
    return this.adminService.grantAdmin(user, dto);
  }

  @Post('admins/:userId/remove')
  removeAdminFromRoster(
    @CurrentUser() user: V1AuthUser,
    @Param('userId') userId: string,
    @Body() _dto: RemoveAdminFromRosterDto,
  ) {
    return this.adminService.removeAdminFromRoster(user, userId);
  }

  @Patch('admins/:userId')
  updateAdmin(
    @CurrentUser() user: V1AuthUser,
    @Param('userId') userId: string,
    @Body() dto: UpdateAdminDto,
  ) {
    return this.adminService.updateAdmin(user, userId, dto);
  }
}
