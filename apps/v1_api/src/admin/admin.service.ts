import { normalizeGenderRule } from '../common/gender-rule';
import { OUTBOX_AUDIT_REASON_PREFIX } from '../game-operations/game-result-projection-watermark.service';
import { authProviderWhere, phoneSearchDigits, signupFilterWhere, signupStage, userSearchWhere, USER_AUTH_PROVIDERS, USER_SIGNUP_FILTERS } from './admin-user-filters';
import { OPERATOR_ACTIONABLE_APPLICATION_WHERE } from './admin-team-match-pending';
import { completePersonalMatch } from '../matches/complete-personal-match';
import { cascadeCancelTeamMatchSchedulesInTx } from '../team-schedules/team-schedules.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Prisma, type V1ContentAsset } from '@prisma/client';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { KakaoUnlinkService } from '../auth/kakao-unlink.service';
import { V1AuthUser } from '../auth/v1-auth-user';
import { PLACE_SELECT } from '../places/place-select';
import { toPlaceView } from '../places/place-snapshot';
import { PrismaService } from '../prisma/prisma.service';
import { buildPageInfo, paginationArgs } from '../common/pagination/page-args';
import { NotificationsService } from '../notifications/notifications.service';
import { TeamDissolutionOutcome, dissolveTeamInTx, renameArchivedTeamInTx, restoreTeamInTx } from '../teams/team-dissolution-tx';
import { emitTeamDissolutionNotifications } from '../teams/team-dissolution.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { isSafePopupLink, isSafePopupTargetPath } from '../popups/popup-screen';
import { computeRevealedTeamTrustBatch } from '../reviews/team-trust-aggregation';
import { normalizeRichContent, withImageDimensions } from '../content/rich-content';
import { readUploadImageDimensions, UploadedFile, UploadsService } from '../uploads/uploads.service';
import { formatLevelRange } from '../sports/level-range';
import {
  assertNoTeamAuthority,
  detachUserFromActiveCommitments,
  finalizeAccountDeletion,
  lockUserRow,
} from '../users/final-account-deletion';
import { TOURNAMENT_SURFACE_KIND } from '../tournaments/tournament-surface';
import {
  AdminListQueryDto,
  AdminLogsQueryDto,
  AdminInquiryListQueryDto,
  AdminMatchListQueryDto,
  AdminOverviewQueryDto,
  AdminPopupListQueryDto,
  AdminReportedTeamListQueryDto,
  AdminGlobalSearchQueryDto,
  AdminTeamListQueryDto,
  AdminTeamMatchListQueryDto,
  type AdminTeamMatchSort,
  AdminNoticeListQueryDto,
  AdminUserListQueryDto,
  ChangeMatchStatusDto,
  ChangeInquiryStatusDto,
  ChangeMatchVisibilityDto,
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
} from './dto/admin.dto';
import { SetMatchOnlineDto } from './dto/set-match-online.dto';
import { maskPhoneTail } from '../verification/sms-event-log.service';

type ActiveAdmin = {
  id: string;
  userId: string;
  adminRole: 'owner' | 'ops' | 'support';
  status: 'active';
};

type CountGroup = { key: string; count: number };

function buildCountMap<K extends string>(keys: readonly K[], groups: readonly CountGroup[]): Record<K, number> {
  const counts = Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
  for (const group of groups) {
    if (group.key in counts) counts[group.key as K] = group.count;
  }
  return counts;
}

function buildListSummary<K extends string>(keys: readonly K[], groups: readonly CountGroup[]) {
  const byStatus = buildCountMap(keys, groups);
  return {
    total: Object.values(byStatus).reduce<number>((sum, count) => sum + Number(count), 0),
    byStatus,
  };
}

const USER_LIST_STATUSES = ['active', 'suspended', 'blocked', 'withdrawal_pending', 'deleted'] as const;
const MATCH_LIST_STATUSES = ['recruiting', 'closed', 'cancelled', 'completed', 'archived'] as const;
const MATCH_HIDE_ACTION = 'match.hide';
const MATCH_UNHIDE_ACTION = 'match.unhide';

/** 매치의 숨김·복원 감사 기록 중 가장 최근 것. 숨김이 어드민 조작인지 주최자 삭제인지 가르는 근거다. */
function latestMatchVisibilityLog(client: Prisma.TransactionClient | PrismaService, matchId: string) {
  return client.v1AdminActionLog.findFirst({
    where: { targetType: 'match', targetId: matchId, action: { in: [MATCH_HIDE_ACTION, MATCH_UNHIDE_ACTION] } },
    orderBy: { createdAt: 'desc' },
    select: {
      action: true,
      reason: true,
      adminUser: { select: { user: { select: { profile: { select: { nickname: true } } } } } },
    },
  });
}

/** 시작 전(모집 중·마감, 시작 시각 미래)인데 주최자 말고 확정 참가자나 대기·승인 신청이 있으면 숨길 수 없다. */
async function matchHideBlockedByParticipants(
  client: Prisma.TransactionClient | PrismaService,
  match: { id: string; status: string; startAt: Date },
) {
  const upcoming = ['recruiting', 'closed'].includes(match.status) && match.startAt > new Date();
  const [participantCount, applicationCount] = await Promise.all([
    client.v1MatchParticipant.count({ where: { matchId: match.id, role: 'participant', status: 'active' } }),
    client.v1MatchApplication.count({ where: { matchId: match.id, status: { in: ['requested', 'approved'] } } }),
  ]);
  return { blocked: upcoming && (participantCount > 0 || applicationCount > 0), participantCount, applicationCount };
}
const TEAM_LIST_STATUSES = ['active', 'suspended', 'archived'] as const;
/** Every sort ends on `id` so the cursor and page modes see one total order. */
function teamMatchOrderBy(sort: AdminTeamMatchSort): Prisma.V1TeamMatchOrderByWithRelationInput[] {
  if (sort === 'start_asc') return [{ startAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }];
  if (sort === 'start_desc') return [{ startAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }];
  return [{ createdAt: 'desc' }, { id: 'desc' }];
}

const TEAM_MATCH_LIST_STATUSES = ['recruiting', 'closed', 'matched', 'cancelled', 'completed', 'archived'] as const;
const NOTICE_LIST_STATUSES = ['published', 'draft', 'archived'] as const;
const NOTICE_AUDIENCES = ['public', 'users', 'admins'] as const;
const POPUP_LIST_STATUSES = ['published', 'archived', 'draft'] as const;
const INQUIRY_LIST_STATUSES = ['received', 'reviewing', 'answered', 'closed'] as const;
const INQUIRY_CATEGORIES = [
  'account',
  'match',
  'team',
  'tournament',
  'payment_refund',
  'report',
  'other',
  'tournament_hosting',
  'partnership',
] as const;
const INQUIRY_REPORT_REASONS = ['spam', 'harassment', 'impersonation', 'inappropriate', 'other'] as const;
const ADMIN_LIST_STATUSES = ['active', 'suspended', 'revoked'] as const;
// 신고 롤업 집계 윈도우 — 신고 상세 요약과 신고 누적 팀 목록의 "최근" 이 이 값을 공유한다.
const REPORT_ROLLUP_WINDOW_DAYS = 30;

@Injectable()
export class AdminService implements OnModuleInit, OnModuleDestroy {
  private staleAssetCleanupTimer?: ReturnType<typeof setInterval>;
  private staleAssetCleanupRun?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly uploadsService?: UploadsService,
    // Optional: AdminModule always wires RealtimeModule in production (see
    // admin.module.ts), so these resolve normally there. They're marked
    // optional purely so unit-test modules for other AdminService methods
    // (which have no reason to know about realtime disconnection) don't have
    // to provide unrelated mocks just to compile — changeUserStatus() itself
    // treats a missing/failing gateway as non-fatal via optional chaining +
    // try/catch below, consistent with "realtime failures must never block a
    // status change."
    @Optional() private readonly realtimeGateway?: RealtimeGateway,
    @Optional() @InjectPinoLogger(AdminService.name) private readonly logger?: PinoLogger,
    // Optional for the same reason as realtimeGateway: AdminModule imports
    // NotificationsModule in production, so this always resolves there.
    @Optional() private readonly notifications?: NotificationsService,
    // Optional for the same reason: AdminModule imports KakaoUnlinkModule in production.
    @Optional() private readonly kakaoUnlink?: KakaoUnlinkService,
  ) {}

  onModuleInit() {
    this.staleAssetCleanupTimer = setInterval(() => {
      void this.runStaleTemporaryAssetCleanup();
    }, 60 * 60 * 1000);
    this.staleAssetCleanupTimer.unref?.();
    void this.runStaleTemporaryAssetCleanup();
  }

  onModuleDestroy() {
    if (this.staleAssetCleanupTimer) clearInterval(this.staleAssetCleanupTimer);
  }

  async me(user: V1AuthUser) {
    const admin = await this.prisma.v1AdminUser.findUnique({
      where: { userId: user.id },
      select: {
        id: true,
        userId: true,
        adminRole: true,
        status: true,
        user: {
          select: {
            accountStatus: true,
            email: true,
            profile: { select: { realName: true, nickname: true, displayName: true } },
          },
        },
      },
    });
    if (!admin || admin.status !== 'active' || admin.user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Active admin access is required' });
    }
    const profile = admin.user.profile;
    const displayName =
      profile?.realName?.trim() ||
      profile?.nickname?.trim() ||
      profile?.displayName?.trim() ||
      admin.user.email?.trim() ||
      null;
    return {
      userId: admin.userId,
      adminUserId: admin.id,
      adminRole: admin.adminRole,
      status: 'active' as const,
      capabilities: getCapabilities(admin.adminRole),
      lastActiveAt: null,
      displayName,
      email: admin.user.email ?? null,
    };
  }

  /**
   * 어드민 셸(사이드바·상단 알림 팝오버) 배지 4종을 단일 SQL 왕복으로 반환한다.
   * 기존 개별 pending-count·push-campaigns/summary 계약과 100% 동일한 필터를 유지한다.
   */
  async shellBadges(user: V1AuthUser) {
    const admin = await this.getActiveAdmin(user.id);
    const pushApprovalsSql =
      admin.adminRole === 'support'
        ? Prisma.sql`0::int`
        : admin.adminRole === 'owner'
          ? Prisma.sql`(SELECT COUNT(*)::int FROM v1_push_campaigns WHERE status = 'pending_approval' AND (created_by_admin_user_id <> ${admin.id} OR is_advertisement = false))`
          : Prisma.sql`(SELECT COUNT(*)::int FROM v1_push_campaigns WHERE status = 'pending_approval' AND created_by_admin_user_id <> ${admin.id} AND is_advertisement = false)`;

    const [row] = await this.prisma.$queryRaw<
      Array<{
        registrations: number;
        inquiries: number;
        teamMatchApplications: number;
        pushApprovals: number;
      }>
    >(Prisma.sql`
      SELECT
        (
          SELECT COUNT(*)::int
          FROM v1_tournament_registrations r
          INNER JOIN v1_tournaments t ON t.id = r.tournament_id
          WHERE t.deleted_at IS NULL
            AND r.status IN ('awaiting_payment', 'payment_checking', 'paid', 'cancel_requested')
        ) AS "registrations",
        (
          SELECT COUNT(*)::int
          FROM v1_inquiries
          WHERE status IN ('received', 'reviewing')
        ) AS "inquiries",
        (
          SELECT COUNT(*)::int
          FROM v1_team_match_applications a
          INNER JOIN v1_team_matches m ON m.id = a.team_match_id
          WHERE a.status = 'requested'
            AND m.platform_managed = true
            AND m.league_id IS NULL
            AND m.tournament_id IS NULL
            AND m.status = 'recruiting'
        ) AS "teamMatchApplications",
        ${pushApprovalsSql} AS "pushApprovals"
    `);

    return {
      registrations: Number(row?.registrations ?? 0),
      inquiries: Number(row?.inquiries ?? 0),
      teamMatchApplications: Number(row?.teamMatchApplications ?? 0),
      pushApprovals: Number(row?.pushApprovals ?? 0),
    };
  }

  async createContentAsset(user: V1AuthUser, files: UploadedFile[]) {
    const admin = await this.getMutationAdmin(user.id);
    if (!this.uploadsService) throw new ConflictException({ code: 'UPLOADS_UNAVAILABLE', message: '콘텐츠 이미지 저장소를 사용할 수 없어요.' });
    await this.runStaleTemporaryAssetCleanup();
    const stored = await this.uploadsService.storeFiles(files, user.id);
    const url = stored.urls[0];
    if (!url) throw new BadRequestException({ code: 'CONTENT_ASSET_REQUIRED', message: '이미지 파일을 선택해 주세요.' });
    let asset: V1ContentAsset;
    try {
      asset = await this.prisma.v1ContentAsset.create({
        data: {
          url,
          storagePath: url.slice(`${UploadsService.SERVE_PREFIX}/`.length),
          uploadedByAdminUserId: admin.id,
        },
      });
    } catch (error) {
      await this.uploadsService.removeStoredUrl(url);
      throw error;
    }
    // 편집기가 이 크기를 이미지 노드에 실어 저장한다. 읽지 못하면 null — 화면이 크기 없는 그림으로 그린다.
    const dimensions = await readUploadImageDimensions(asset.url);
    return {
      assetId: asset.id,
      url: asset.url,
      status: asset.status,
      width: dimensions?.width ?? null,
      height: dimensions?.height ?? null,
    };
  }

  async deleteContentAsset(user: V1AuthUser, assetId: string) {
    const admin = await this.getMutationAdmin(user.id);
    const asset = await this.prisma.v1ContentAsset.findUnique({ where: { id: assetId } });
    if (!asset) throw new NotFoundException({ code: 'NOT_FOUND', message: '콘텐츠 이미지를 찾을 수 없어요.' });
    if (asset.status !== 'temporary') throw new ConflictException({ code: 'CONTENT_ASSET_ATTACHED', message: '사용 중인 이미지는 직접 삭제할 수 없어요.' });
    if (asset.uploadedByAdminUserId !== admin.id && admin.adminRole !== 'owner') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '다른 운영자가 올린 임시 이미지는 삭제할 수 없어요.' });
    }
    await this.prisma.v1ContentAsset.delete({ where: { id: assetId } });
    await this.uploadsService?.removeStoredUrl(asset.url);
    return { assetId, deleted: true };
  }

  async overview(user: V1AuthUser, _query: AdminOverviewQueryDto) {
    await this.getActiveAdmin(user.id);
    const [userGroups, matchGroups, teamGroups, teamMatchGroups, recentActions] = await Promise.all([
      this.prisma.v1User.groupBy({
        by: ['accountStatus'],
        where: { accountStatus: { in: ['active', 'suspended', 'blocked', 'withdrawal_pending'] } },
        _count: { _all: true },
      }),
      this.prisma.v1Match.groupBy({
        by: ['status'],
        where: { deletedAt: null, status: { in: ['recruiting', 'cancelled', 'completed'] } },
        _count: { _all: true },
      }),
      this.prisma.v1Team.groupBy({
        by: ['status'],
        where: { status: { in: ['active', 'suspended', 'archived'] } },
        _count: { _all: true },
      }),
      this.prisma.v1TeamMatch.groupBy({
        by: ['status'],
        where: { status: { in: ['recruiting', 'matched', 'cancelled'] } },
        _count: { _all: true },
      }),
      this.prisma.v1AdminActionLog.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);

    const userCounts = buildCountMap(
      ['active', 'suspended', 'blocked', 'withdrawal_pending'] as const,
      userGroups.map((group) => ({ key: group.accountStatus, count: group._count._all })),
    );
    const matches = buildCountMap(
      ['recruiting', 'cancelled', 'completed'] as const,
      matchGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );
    const teams = buildCountMap(
      ['active', 'suspended', 'archived'] as const,
      teamGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );
    const teamMatches = buildCountMap(
      ['recruiting', 'matched', 'cancelled'] as const,
      teamMatchGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );

    return {
      users: {
        active: userCounts.active,
        suspended: userCounts.suspended,
        blocked: userCounts.blocked,
        withdrawalPending: userCounts.withdrawal_pending,
      },
      matches,
      teams,
      teamMatches,
      recentActions: recentActions.map((log) => ({
        actionLogId: log.id,
        actionType: log.action,
        targetType: log.targetType,
        createdAt: log.createdAt,
      })),
    };
  }

  async changeUserStatus(user: V1AuthUser, userId: string, dto: ChangeUserStatusDto) {
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockActiveOwnerRows(tx);
      const admin = await this.getTransactionMutationAdmin(tx, user.id);
      await lockUserRow(tx, userId);

      const target = await tx.v1User.findUnique({ where: { id: userId } });
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'User was not found' });

      // 탈퇴 처리(deleteUser)는 되돌릴 수 없다. 그 경로는 이메일·전화번호를 tombstone 값으로
      // 덮고 인증 시각을 지우며 프로필을 마스킹한다 — 그 계정을 다시 active 로 올리면 연락처가
      // 없고 인증도 안 된 채 살아 있는 계정이 된다. 로그인도, 인증번호 재발송도, 연락도 안
      // 되는데 목록에는 정상 회원으로 보인다.
      //
      // 다만 accountStatus === 'deleted' 만으로는 그 계정인지 알 수 없다. 이 상태를 만드는
      // 경로가 둘이고 성격이 정반대다:
      //   1) deleteUser()          — 스크럽 + deletedAt 기록. 되살리면 안 된다.
      //   2) changeUserStatus('deleted') — accountStatus 한 줄만 바꾼다. 스크럽도 없고
      //      deletedAt 도 null 이라 개인정보·인증이 그대로 남아 있다(어드민 회원 모달의
      //      '삭제' 선택지가 실제로 이 경로다).
      // deletedAt 을 쓰는 곳은 deleteUser() 뿐이므로 그것이 두 경로의 판별자다. 이걸 함께
      // 보지 않으면 모달 오클릭 한 번으로 만들어진 2)번 계정이 어떤 어드민 경로로도 복구
      // 불가가 되고(본인 로그인도 차단), 아래 409 문구("개인정보가 지워져")도 그 행에는
      // 거짓이 된다.
      if (target.accountStatus === 'deleted' && target.deletedAt !== null && dto.status !== 'deleted') {
        throw new ConflictException({
          code: 'USER_DELETED_IRREVERSIBLE',
          message: '이미 삭제된 계정이에요. 개인정보가 지워져 되살릴 수 없어요.',
        });
      }

      const targetAdminRecord = await tx.v1AdminUser.findUnique({ where: { userId } });
      if (targetAdminRecord?.status === 'active') {
        if (admin.userId === userId && dto.status !== 'active') {
          throw new ConflictException({
            code: 'SELF_LOCKOUT',
            message: 'Active admins cannot disable their own user account',
          });
        }
        if (admin.adminRole !== 'owner') {
          throw new ForbiddenException({
            code: 'PERMISSION_DENIED',
            message: '운영자 계정의 상태는 owner만 변경할 수 있어요.',
          });
        }
        if (dto.status !== 'active') {
          throw new ConflictException({
            code: 'ADMIN_ACCESS_ACTIVE',
            message: 'Revoke admin access before disabling the user account',
          });
        }
      }

      // 계정을 비활성화하는 전이는 본인 탈퇴와 같은 제약을 받아야 한다. 본인 탈퇴는
      // assertWithdrawable() 이 owner·manager 를 막는데(WITHDRAWAL_BLOCKED_TEAM_AUTHORITY)
      // 관리자 경로에는 그 가드가 없어서, 운영자가 팀 owner 를 비활성화하면 **주인 없는
      // 팀이 정상 운영 중인 것처럼 남는다**(V1Team.ownerUserId 는 그대로, 팀은 active).
      // 소유권을 먼저 넘기게 하고 여기서 멈춘다.
      if (dto.status !== 'active') {
        await assertNoTeamAuthority(tx, userId);
      }

      const updated = await tx.v1User.update({ where: { id: userId }, data: { accountStatus: dto.status } });

      // 비활성화 전이는 진행 중·예정 대회의 로스터와 팀 명단에서도 빼 준다. 남겨 두면
      // 정원만 차지하고 대회 당일 출전 자격 문제가 된다(2026-08-03 프로덕션 사고).
      if (dto.status !== 'active') {
        await detachUserFromActiveCommitments(tx, userId, { type: 'admin', admin }, { reason: dto.reason, logger: this.logger });
      }

      return this.writeAdminStatusLogs(
        admin,
        {
          action: 'user.status.update',
          targetType: 'user',
          targetId: userId,
          previousStatus: target.accountStatus,
          status: updated.accountStatus,
          reason: dto.reason,
          beforeState: { accountStatus: target.accountStatus },
          afterState: { accountStatus: updated.accountStatus },
          responseIdKey: 'userId',
        },
        tx,
      );
    });

    // Disable-class statuses must cut off any realtime channel the user already
    // holds — otherwise a socket connected before this change keeps receiving
    // notifications/chat until it happens to reconnect. This runs after the
    // transaction commits and must never roll back the status change itself if
    // the gateway throws, so it's isolated in its own try/catch (same
    // fire-and-forget isolation pattern as NotificationsService.emitToUser).
    if (dto.status === 'suspended' || dto.status === 'blocked' || dto.status === 'deleted') {
      try {
        this.realtimeGateway?.forceDisconnectUser(userId);
      } catch (err) {
        this.logger?.warn({ userId, status: dto.status, err }, '상태 변경 후 실시간 소켓 강제 종료 실패');
      }
    }

    return result;
  }

  async deleteUser(user: V1AuthUser, userId: string, dto: DeleteAdminUserDto) {
    const deletedAt = new Date();
    const { result, kakaoUnlinkTargets } = await this.prisma.$transaction(async (tx) => {
      await this.lockActiveOwnerRows(tx);
      const admin = await this.getTransactionMutationAdmin(tx, user.id);
      await lockUserRow(tx, userId);

      const target = await tx.v1User.findUnique({ where: { id: userId } });
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'User was not found' });

      const targetAdminRecord = await tx.v1AdminUser.findUnique({ where: { userId } });
      if (targetAdminRecord?.status === 'active') {
        if (admin.userId === userId) {
          throw new ConflictException({
            code: 'SELF_LOCKOUT',
            message: 'Active admins cannot delete their own user account',
          });
        }
        if (admin.adminRole !== 'owner') {
          throw new ForbiddenException({
            code: 'PERMISSION_DENIED',
            message: '운영자 계정은 owner만 삭제할 수 있어요.',
          });
        }
        throw new ConflictException({
          code: 'ADMIN_ACCESS_ACTIVE',
          message: 'Revoke admin access before deleting the user account',
        });
      }

      // changeUserStatus 와 같은 이유로 소유권을 먼저 넘기게 한다(finalizeAccountDeletion 이 막는다) — 삭제는
      // 되돌릴 수 없으므로 여기서 막는 것이 더 중요하다.
      const { kakaoUnlinkTargets, ...deletion } = await finalizeAccountDeletion(tx, {
        target,
        actor: { type: 'admin', admin },
        reason: dto.reason,
        deletedAt,
        logger: this.logger,
      });

      return { result: { ...deletion, deletedAt }, kakaoUnlinkTargets };
    });

    // The response goes to the operator, so the member numbers stay out of `result`. A Kakao failure is logged and
    // recorded by the service and never changes the deletion.
    void this.kakaoUnlink?.unlinkKeys(userId, kakaoUnlinkTargets, 'account_deleted');

    // Same isolation as changeUserStatus(): deletion also lands on the
    // disable-class accountStatus, so an already-connected socket must be
    // cut off here too — otherwise a deleted account keeps receiving
    // notifications/chat until it happens to reconnect.
    try {
      this.realtimeGateway?.forceDisconnectUser(userId);
    } catch (err) {
      this.logger?.warn({ userId, err }, '탈퇴 처리 후 실시간 소켓 강제 종료 실패');
    }

    return result;
  }

  /**
   * Frees a phone number so another person can register it (carriers reassign old numbers). Only the contact is
   * cleared; status, sessions and logins stay, and the phone gate asks the account to verify a number again.
   */
  async releaseUserPhone(user: V1AuthUser, userId: string, dto: ReleaseAdminUserPhoneDto) {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.lockActiveOwnerRows(tx);
      const admin = await this.getTransactionMutationAdmin(tx, user.id);
      await lockUserRow(tx, userId);

      const target = await tx.v1User.findUnique({
        where: { id: userId },
        select: { accountStatus: true, deletedAt: true, phone: true, phoneVerifiedAt: true },
      });
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'User was not found' });

      // A deleted account only holds a tombstone value, and its number was freed when it was deleted.
      if (target.accountStatus === 'deleted' && target.deletedAt !== null) {
        throw new ConflictException({
          code: 'USER_DELETED_IRREVERSIBLE',
          message: '이미 삭제된 계정이에요. 휴대폰 번호는 삭제할 때 이미 해제됐어요.',
        });
      }
      if (target.phone === null) {
        throw new ConflictException({ code: 'PHONE_NOT_SET', message: '해제할 휴대폰 번호가 없어요.' });
      }

      const targetAdminRecord = await tx.v1AdminUser.findUnique({ where: { userId } });
      if (targetAdminRecord?.status === 'active' && admin.adminRole !== 'owner') {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: '운영자 계정의 휴대폰 번호는 owner만 해제할 수 있어요.',
        });
      }

      await tx.v1User.update({ where: { id: userId }, data: { phone: null, phoneVerifiedAt: null } });

      const logged = await this.writeAdminStatusLogs(
        admin,
        {
          action: 'user.phone.release',
          targetType: 'user',
          statusLogTargetType: 'user_contact',
          targetId: userId,
          previousStatus: target.phoneVerifiedAt ? 'confirmed' : 'unverified',
          status: 'released',
          reason: dto.reason,
          beforeState: { phoneLast4: maskPhoneTail(target.phone), phoneVerified: target.phoneVerifiedAt ? 'true' : 'false' },
          afterState: { phoneLast4: null, phoneVerified: 'false' },
          responseIdKey: 'userId',
        },
        tx,
      );
      const notification =
        (await this.notifications?.createInTransaction(tx, userId, 'phone_released_by_operator', {
          businessKey: `phone-release:${logged.statusChangeLogId}`,
        })) ?? null;
      return { logged, notification };
    });

    if (outcome.notification) this.notifications?.deliverCreated(userId, 'phone_released_by_operator', outcome.notification);
    return outcome.logged;
  }

  async changeMatchStatus(user: V1AuthUser, matchId: string, dto: ChangeMatchStatusDto) {
    const admin = await this.getMutationAdmin(user.id);
    if (dto.status === 'completed') {
      throw new ConflictException({
        code: 'MATCH_COMPLETION_ADMIN_FORBIDDEN',
        message: '개인 매치 완료는 호스트의 참가 여부 확인 절차를 통해서만 처리할 수 있어요.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      // 로그의 "이전 상태"는 바꾸기 직전 값이어야 한다. 트랜잭션 밖에서 읽으면 그 사이에
      // 다른 조작이 커밋됐을 때 실제와 다른 값이 감사 로그에 남는다 — changeUserStatus 는
      // 이미 트랜잭션 안에서 행을 잠그고 읽는다. 같은 방식으로 맞춘다.
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${matchId} FOR UPDATE`;
      const target = await tx.v1Match.findUnique({ where: { id: matchId } });
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Match was not found' });
      if (target.deletedAt) {
        throw new ConflictException({
          code: 'MATCH_HIDDEN',
          message: '숨기거나 삭제한 매치는 상태를 바꿀 수 없어요. 숨김을 해제한 뒤 바꿔 주세요.',
        });
      }
      if (target.status === 'completed' && dto.status !== 'completed' && dto.status !== 'archived') {
        throw new ConflictException({ code: 'STATE_CONFLICT', message: '참여가 확정된 매치는 다시 모집하거나 취소할 수 없어요.' });
      }
      if (dto.status === 'completed') await completePersonalMatch(tx, target);
      const updated = dto.status === 'completed'
        ? { ...target, status: 'completed' as const }
        : await tx.v1Match.update({ where: { id: matchId }, data: { status: dto.status } });
      return this.writeAdminStatusLogs(
        admin,
        {
          action: 'match.status.update',
          targetType: 'match',
          targetId: matchId,
          previousStatus: target.status,
          status: updated.status,
          reason: dto.reason,
          beforeState: { status: target.status },
          afterState: { status: updated.status },
          responseIdKey: 'matchId',
        },
        tx,
      );
    });
  }

  /**
   * 개인 매치를 모든 사용자 화면에서 내린다(soft delete). 상태(status)는 건드리지 않아 복원이 deletedAt 비우기
   * 하나로 끝난다. 시작 전인데 신청자·확정 참가자가 있으면 막는다 — 먼저 매치를 취소해야 한다.
   */
  async hideMatch(user: V1AuthUser, matchId: string, dto: ChangeMatchVisibilityDto) {
    const admin = await this.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${matchId} FOR UPDATE`;
      const target = await tx.v1Match.findUnique({
        where: { id: matchId },
        select: { id: true, status: true, startAt: true, deletedAt: true },
      });
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Match was not found' });
      if (target.deletedAt) {
        throw new ConflictException({ code: 'MATCH_ALREADY_HIDDEN', message: '이미 숨겨진 매치예요.' });
      }

      const { blocked, participantCount, applicationCount } = await matchHideBlockedByParticipants(tx, target);
      if (blocked) {
        throw new ConflictException({
          code: 'MATCH_HIDE_HAS_PARTICIPANTS',
          message: '신청자나 확정 참가자가 있는 진행 예정 매치는 숨길 수 없어요. 먼저 매치를 취소해 주세요.',
        });
      }

      const hiddenAt = new Date();
      await tx.v1Match.update({ where: { id: matchId }, data: { deletedAt: hiddenAt } });
      const actionLog = await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: MATCH_HIDE_ACTION,
          targetType: 'match',
          targetId: matchId,
          reason: dto.reason,
          beforeJson: { status: target.status, deletedAt: null, participantCount, applicationCount },
          afterJson: { status: target.status, deletedAt: hiddenAt.toISOString() },
        },
      });
      return { matchId, hidden: true, hiddenAt, actionLogId: actionLog.id };
    });
  }

  /** 어드민이 숨긴 개인 매치를 다시 공개한다. 주최자가 직접 삭제한 매치는 되살리지 않는다. */
  async unhideMatch(user: V1AuthUser, matchId: string, dto: ChangeMatchVisibilityDto) {
    const admin = await this.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${matchId} FOR UPDATE`;
      const target = await tx.v1Match.findUnique({
        where: { id: matchId },
        select: { id: true, status: true, deletedAt: true },
      });
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Match was not found' });
      if (!target.deletedAt) {
        throw new ConflictException({ code: 'MATCH_NOT_HIDDEN', message: '숨겨진 매치가 아니에요.' });
      }
      const latest = await latestMatchVisibilityLog(tx, matchId);
      if (latest?.action !== MATCH_HIDE_ACTION) {
        throw new ConflictException({
          code: 'MATCH_DELETED_BY_HOST',
          message: '주최자가 직접 삭제한 매치는 다시 공개할 수 없어요.',
        });
      }

      await tx.v1Match.update({ where: { id: matchId }, data: { deletedAt: null } });
      const actionLog = await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: MATCH_UNHIDE_ACTION,
          targetType: 'match',
          targetId: matchId,
          reason: dto.reason,
          beforeJson: { status: target.status, deletedAt: target.deletedAt.toISOString() },
          afterJson: { status: target.status, deletedAt: null },
        },
      });
      return { matchId, hidden: false, hiddenAt: null, actionLogId: actionLog.id };
    });
  }

  async setMatchOnline(user: V1AuthUser, matchId: string, dto: SetMatchOnlineDto) {
    const admin = await this.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${matchId} FOR UPDATE`;
      const target = await tx.v1Match.findUnique({
        where: { id: matchId },
        select: { id: true, isOnline: true, deletedAt: true },
      });
      if (!target || target.deletedAt) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Match was not found' });
      if (target.isOnline === dto.isOnline) {
        return { matchId, isOnline: target.isOnline, changed: false };
      }

      const updated = await tx.v1Match.update({
        where: { id: matchId },
        data: { isOnline: dto.isOnline },
        select: { id: true, isOnline: true },
      });
      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'match.online.update',
          targetType: 'match',
          targetId: matchId,
          beforeJson: { isOnline: target.isOnline },
          afterJson: { isOnline: updated.isOnline },
        },
      });
      return { matchId, isOnline: updated.isOnline, changed: true };
    });
  }

  async changeTeamStatus(user: V1AuthUser, teamId: string, dto: ChangeTeamStatusDto) {
    const admin = await this.getMutationAdmin(user.id);
    const { response, dissolution } = await this.prisma.$transaction(async (tx) => {
      // 로그의 "이전 상태"는 바꾸기 직전 값이어야 한다. 트랜잭션 밖에서 읽으면 그 사이에
      // 다른 조작이 커밋됐을 때 실제와 다른 값이 감사 로그에 남는다 — changeUserStatus 는
      // 이미 트랜잭션 안에서 행을 잠그고 읽는다. 같은 방식으로 맞춘다.
      await tx.$queryRaw`SELECT id FROM "v1_teams" WHERE id = ${teamId} FOR UPDATE`;
      const target = await tx.v1Team.findUnique({ where: { id: teamId } });
      if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team was not found' });
      // 보관은 팀장의 해체와 같은 경로다 — 막는 조건을 보고, 예정 경기·신청·일정·채팅을 정리한다.
      // 보관을 푸는 쪽도 해체 시각을 지우고 채팅방을 다시 연다(취소된 것은 되살리지 않는다).
      let dissolution: TeamDissolutionOutcome | null = null;
      if (dto.status === 'archived' && target.status !== 'archived') {
        dissolution = await dissolveTeamInTx(tx, {
          teamId,
          actor: { type: 'admin', adminUserId: admin.id },
          reason: dto.reason,
          now: new Date(),
          logTeamTransition: false,
        });
      } else if (target.status === 'archived' && dto.status !== 'archived') {
        await restoreTeamInTx(tx, { teamId, toStatus: dto.status });
      }
      const updated = await tx.v1Team.update({ where: { id: teamId }, data: { status: dto.status } });
      const logged = await this.writeAdminStatusLogs(
        admin,
        {
          action: 'team.status.update',
          targetType: 'team',
          targetId: teamId,
          previousStatus: target.status,
          status: updated.status,
          reason: dto.reason,
          beforeState: { status: target.status },
          afterState: { status: updated.status },
          responseIdKey: 'teamId',
        },
        tx,
      );
      return { response: logged, dissolution };
    });
    if (dissolution && this.notifications) {
      emitTeamDissolutionNotifications(this.notifications, this.prisma, dissolution);
    }
    return response;
  }

  /** 보관된 팀의 이름 변경. 상태는 그대로라 상태 변경 기록은 남기지 않는다(보관 주체 판정이 그 기록을 읽는다). */
  async renameArchivedTeam(user: V1AuthUser, teamId: string, dto: RenameArchivedTeamDto) {
    const admin = await this.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      const renamed = await renameArchivedTeamInTx(tx, { teamId, name: dto.name });
      const actionLog = await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'team.rename',
          targetType: 'team',
          targetId: teamId,
          reason: dto.reason,
          beforeJson: { name: renamed.previousName },
          afterJson: { name: renamed.name },
        },
      });
      return { teamId, previousName: renamed.previousName, name: renamed.name, actionLogId: actionLog.id };
    });
  }

  async changeTeamMatchStatus(user: V1AuthUser, teamMatchId: string, dto: ChangeTeamMatchStatusDto) {
    const admin = await this.getMutationAdmin(user.id);
    // Task 25: `completed` now flows exclusively through the Game result-official
    // transaction (games.service.ts), which also writes the status-change log and
    // keeps the review/projection surface consistent. An admin-driven direct flip
    // to `completed` would bypass that transaction and produce a completed match
    // with no game, no official revision, and no projection — reject it here
    // rather than letting this route re-open the legacy write path.
    if (dto.status === 'completed') {
      throw new ConflictException({
        code: 'TEAM_MATCH_COMPLETION_ADMIN_FORBIDDEN',
        message: '팀 매칭 완료 처리는 관리자 화면이 아니라 경기 결과 확정 절차를 통해서만 가능해요.',
      });
    }
    const result = await this.prisma.$transaction(async (tx) => {
      // 경기 결과 처리와 같은 잠금 순서로 취소·재모집의 경합을 직렬화한다.
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${teamMatchId} FOR UPDATE`;
      // 로그의 "이전 상태"는 바꾸기 직전 값이어야 한다. 트랜잭션 밖에서 읽으면 그 사이에
      // 다른 조작이 커밋됐을 때 실제와 다른 값이 감사 로그에 남는다 — changeUserStatus 는
      // 이미 트랜잭션 안에서 행을 잠그고 읽는다. 같은 방식으로 맞춘다.
      await tx.$queryRaw`SELECT id FROM "v1_team_matches" WHERE id = ${teamMatchId} FOR UPDATE`;
      const target = await tx.v1TeamMatch.findUnique({ where: { id: teamMatchId } });
      if (!target || target.deletedAt) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team match was not found' });
      // Competition fixtures share TeamMatch storage, but their lifecycle belongs to
      // competition operations. A generic flip would leave Game/schedule state stale.
      if (target.leagueId || target.tournamentId) {
        throw new ConflictException({
          code: 'COMPETITION_TEAM_MATCH_STATUS_MANAGED',
          message: '대회·리그 경기의 상태는 해당 대회·리그 운영 화면에서 관리해 주세요.',
        });
      }
      const now = new Date();
      const game = await tx.v1Game.findUnique({ where: { teamMatchId }, select: { state: true, currentOfficialRevisionId: true } });
      if (dto.status !== target.status && (target.status === 'completed' || game?.currentOfficialRevisionId)) {
        throw new ConflictException({ code: 'TEAM_MATCH_RESULT_OFFICIAL', message: '결과가 확정된 매치는 상태를 직접 변경할 수 없어요.' });
      }
      if (dto.status === 'recruiting' && (!target.startAt || target.startAt <= now || target.approvedApplicantTeamId || target.status === 'cancelled' || target.cancelledAt || (game && game.state !== 'SCHEDULED'))) {
        throw new ConflictException({ code: 'TEAM_MATCH_REOPEN_FORBIDDEN', message: '경기 시작 전이고 상대팀이 미확정인 매치만 모집할 수 있어요. 취소된 매치는 다시 모집할 수 없어요.' });
      }
      if (dto.status === 'matched' && target.status !== 'matched') {
        throw new ConflictException({ code: 'TEAM_MATCH_ASSIGNMENT_REQUIRED', message: '매칭 확정은 참가팀 승인 절차로 진행해 주세요.' });
      }
      if (dto.status === 'closed' && (target.approvedApplicantTeamId || target.status === 'cancelled' || target.cancelledAt || (game && game.state !== 'SCHEDULED'))) {
        throw new ConflictException({ code: 'TEAM_MATCH_CLOSE_FORBIDDEN', message: '매칭되거나 취소된 매치는 모집 마감으로 변경할 수 없어요.' });
      }
      if ((dto.status === 'cancelled' || dto.status === 'archived') && ((game && !['SCHEDULED', 'CANCELLED'].includes(game.state)) || (target.status === 'matched' && target.approvedApplicantTeamId && target.startAt && target.startAt <= now))) {
        throw new ConflictException({ code: 'TEAM_MATCH_ALREADY_STARTED', message: '이미 시작된 경기는 경기 운영 절차로 처리해 주세요.' });
      }
      if (dto.status === 'archived' && target.status === 'matched') {
        throw new ConflictException({ code: 'TEAM_MATCH_CANCEL_FIRST', message: '매칭된 경기는 먼저 취소한 뒤 보관해 주세요.' });
      }
      // 모집 재개는 지난 마감 시각도 해제해야 사용자에게 실제로 신청 가능한 상태가 된다.
      const clearDeadline = dto.status === 'recruiting' && !!target.deadlineAt && target.deadlineAt <= now;
      const updated = await tx.v1TeamMatch.update({ where: { id: teamMatchId }, data: {
        status: dto.status,
        ...(clearDeadline ? { deadlineAt: null } : {}),
        ...(dto.status === 'cancelled' ? { cancelledAt: now } : {}),
      } });
      if (dto.status === 'cancelled' && target.status !== 'cancelled') {
        await tx.v1TeamMatchApplication.updateMany({
          where: { teamMatchId, status: 'requested' },
          data: { status: 'rejected', reviewedByUserId: user.id, reviewedAt: now },
        });
        await cascadeCancelTeamMatchSchedulesInTx(tx, teamMatchId, dto.reason);
        await tx.v1Game.updateMany({ where: { teamMatchId, state: 'SCHEDULED' }, data: { state: 'CANCELLED', version: { increment: 1 } } });
      }
      const logs = await this.writeAdminStatusLogs(
        admin,
        {
          action: 'team_match.status.update',
          targetType: 'team_match',
          targetId: teamMatchId,
          previousStatus: target.status,
          status: updated.status,
          reason: dto.reason,
          beforeState: { status: target.status, deadlineAt: target.deadlineAt?.toISOString() ?? null },
          afterState: { status: updated.status, deadlineAt: updated.deadlineAt?.toISOString() ?? null },
          responseIdKey: 'teamMatchId',
        },
        tx,
      );
      return { logs, target };
    });
    if (dto.status === 'cancelled' && result.target.status !== 'cancelled') {
      const teamIds = [result.target.hostTeamId, result.target.approvedApplicantTeamId].filter((id): id is string => !!id);
      this.notifications?.emitToManyDeferred(async () => (await this.prisma.v1TeamMembership.findMany({
        where: { teamId: { in: teamIds }, status: 'active', role: { in: ['owner', 'manager'] } }, select: { userId: true },
      })).map((member) => member.userId), 'team_match_cancelled', teamMatchId, `"${result.target.title}" 팀매치가 취소됐어요. 사유: ${dto.reason}`);
    }
    return result.logs;
  }

  private buildAuditCreatedAtFilter(from?: string, to?: string): Prisma.DateTimeFilter | undefined {
    const filter: Prisma.DateTimeFilter = {};
    if (from) {
      const fromDate = new Date(from);
      if (!Number.isNaN(fromDate.getTime())) filter.gte = fromDate;
    }
    if (to) {
      const toDate = new Date(to);
      if (!Number.isNaN(toDate.getTime())) filter.lte = toDate;
    }
    return Object.keys(filter).length > 0 ? filter : undefined;
  }

  async actionLogs(user: V1AuthUser, query: AdminLogsQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const createdAt = this.buildAuditCreatedAtFilter(query.from, query.to);
    const q = query.q?.trim();
    const where: Prisma.V1AdminActionLogWhereInput = {
      ...(query.adminUserId ? { adminUserId: query.adminUserId } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.targetId ? { targetId: query.targetId } : {}),
      ...(query.actionType ? { action: query.actionType } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(q
        ? {
            OR: [
              { targetId: { contains: q, mode: 'insensitive' } },
              { action: { contains: q, mode: 'insensitive' } },
              { reason: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    // 페이지 버튼을 그리려면 총 건수가 필요하다 — 목록과 함께 한 번에 집계한다.
    const [logs, total] = await Promise.all([
      this.prisma.v1AdminActionLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...paginationArgs(query, limit),
      }),
      this.prisma.v1AdminActionLog.count({ where }),
    ]);
    const pageItems = logs.slice(0, limit);
    const hasNext = logs.length > limit;
    return {
      items: pageItems.map((log) => ({
        actionLogId: log.id,
        adminUserId: log.adminUserId,
        actionType: log.action,
        targetType: log.targetType,
        targetId: log.targetId,
        reason: log.reason,
        beforeState: log.beforeJson,
        afterState: log.afterJson,
        createdAt: log.createdAt,
      })),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
    };
  }

  async gameStartReverts(user: V1AuthUser, query: AdminLogsQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const createdAt = this.buildAuditCreatedAtFilter(query.from, query.to);
    const q = query.q?.trim();
    const where: Prisma.V1OperationAuditWhereInput = {
      action: 'GAME_REVERT_START',
      resourceType: 'GAME',
      ...(createdAt ? { createdAt } : {}),
      ...(q
        ? {
            OR: [
              { resourceId: { contains: q, mode: 'insensitive' } },
              { reason: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.v1OperationAudit.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1, ...paginationArgs(query, limit),
        include: { teamMatch: { select: { title: true } } },
      }),
      this.prisma.v1OperationAudit.count({ where }),
    ]);
    const items = rows.slice(0, limit).map(row => ({
      actionLogId: row.id, adminUserId: null, actorUserId: row.actorUserId, actionType: row.action,
      targetType: 'game', targetId: row.resourceId, reason: row.reason, gameName: row.teamMatch?.title ?? null,
      beforeState: row.before, afterState: row.after, createdAt: row.createdAt,
    }));
    const hasNext = rows.length > limit;
    return { items, pageInfo: buildPageInfo({ page: query.page, limit, total, hasNext,
      nextCursor: hasNext ? items.at(-1)?.actionLogId ?? null : null }) };
  }

  async operationAudits(user: V1AuthUser, query: AdminLogsQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const createdAt = this.buildAuditCreatedAtFilter(query.from, query.to);
    const q = query.q?.trim();
    const where: Prisma.V1OperationAuditWhereInput = {
      ...(query.targetType
        ? {
            resourceType: {
              in: Array.from(
                new Set([query.targetType, query.targetType.toUpperCase(), query.targetType.toLowerCase()]),
              ),
            },
          }
        : {}),
      ...(query.targetId ? { resourceId: query.targetId } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(q
        ? {
            OR: [
              { resourceId: { contains: q, mode: 'insensitive' } },
              { action: { contains: q, mode: 'insensitive' } },
              { reason: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.v1OperationAudit.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...paginationArgs(query, limit),
        include: { teamMatch: { select: { title: true } } },
      }),
      this.prisma.v1OperationAudit.count({ where }),
    ]);
    const items = rows.slice(0, limit).map((row) => ({
      actionLogId: row.id,
      adminUserId: null,
      actorUserId: row.actorUserId,
      actionType: row.action,
      targetType: row.resourceType.toLowerCase(),
      targetId: row.resourceId,
      reason:
        row.action === 'GAME_PROJECTION_REPAIRED' && row.reason?.startsWith(OUTBOX_AUDIT_REASON_PREFIX)
          ? '자동 처리'
          : row.reason,
      gameName: row.teamMatch?.title ?? null,
      beforeState: row.before,
      afterState: row.after,
      createdAt: row.createdAt,
    }));
    const hasNext = rows.length > limit;
    return {
      items,
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total,
        hasNext,
        nextCursor: hasNext ? items.at(-1)?.actionLogId ?? null : null,
      }),
    };
  }

  async statusChangeLogs(user: V1AuthUser, query: AdminLogsQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const createdAt = this.buildAuditCreatedAtFilter(query.from, query.to);
    const q = query.q?.trim();
    const where: Prisma.V1StatusChangeLogWhereInput = {
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.targetId ? { targetId: query.targetId } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(q
        ? {
            OR: [
              { targetId: { contains: q, mode: 'insensitive' } },
              { reason: { contains: q, mode: 'insensitive' } },
              { fromStatus: { contains: q, mode: 'insensitive' } },
              { toStatus: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [logs, total] = await Promise.all([
      this.prisma.v1StatusChangeLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...paginationArgs(query, limit),
      }),
      this.prisma.v1StatusChangeLog.count({ where }),
    ]);
    const pageItems = logs.slice(0, limit);
    const hasNext = logs.length > limit;
    return {
      items: pageItems.map((log) => ({
        statusChangeLogId: log.id,
        targetType: log.targetType,
        targetId: log.targetId,
        fromStatus: log.fromStatus,
        toStatus: log.toStatus,
        actorUserId: log.actorUserId,
        adminUserId: log.adminUserId,
        reason: log.reason,
        createdAt: log.createdAt,
      })),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
    };
  }

  // ─── User list / detail ────────────────────────────────────────────────────

  async listUsers(user: V1AuthUser, query: AdminUserListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    const searchWhere = userSearchWhere(query.q);

    const accountWhere: Prisma.V1UserWhereInput = query.status ? { accountStatus: query.status } : {};
    const signupWhere = signupFilterWhere(query.signup);
    const providerWhere = authProviderWhere(query.providers);
    const where: Prisma.V1UserWhereInput = { AND: [searchWhere, accountWhere, signupWhere, providerWhere] };
    // Each facet excludes only its own selection so operators can add another OR option.
    const providerBase: Prisma.V1UserWhereInput = { AND: [searchWhere, accountWhere, signupWhere] };

    const qPattern = query.q ? `%${escapeSqlLike(query.q)}%` : null;
    const phoneDigits = query.q ? phoneSearchDigits(query.q) : null;
    const phonePattern = phoneDigits ? `%${escapeSqlLike(phoneDigits)}%` : null;
    const searchSql = qPattern
      ? Prisma.sql`(
          p.nickname ILIKE ${qPattern} ESCAPE '\\'
          OR p.real_name ILIKE ${qPattern} ESCAPE '\\'
          OR p.display_name ILIKE ${qPattern} ESCAPE '\\'
          OR u.email ILIKE ${qPattern} ESCAPE '\\'
          ${phonePattern ? Prisma.sql`OR u.phone LIKE ${phonePattern} ESCAPE '\\'` : Prisma.empty}
        )`
      : Prisma.sql`TRUE`;
    const statusMatchSql = query.status
      ? Prisma.sql`u.account_status::text = ${query.status}`
      : Prisma.sql`TRUE`;
    const providerMatchSql = query.providers?.length
      ? Prisma.sql`EXISTS (
          SELECT 1
          FROM v1_auth_identities ai
          WHERE ai.user_id = u.id
            AND ai.status = 'active'
            AND ai.provider::text = ANY(${query.providers}::text[])
        )`
      : Prisma.sql`TRUE`;
    const signupExprByKey: Record<(typeof USER_SIGNUP_FILTERS)[number], Prisma.Sql> = {
      required_complete: Prisma.sql`f.required_complete`,
      onboarding_complete: Prisma.sql`f.onboarding_complete`,
      incomplete: Prisma.sql`f.incomplete`,
      terms_required: Prisma.sql`f.terms_required`,
      profile_required: Prisma.sql`f.profile_required`,
      profile_deferred: Prisma.sql`f.profile_deferred`,
    };
    const signupMatchSql = query.signup?.length
      ? Prisma.sql`(${Prisma.join(query.signup.map((key) => signupExprByKey[key]), ' OR ')})`
      : Prisma.sql`TRUE`;

    const [rows, facetRows, providerGroups] = await Promise.all([
      this.prisma.v1User.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...paginationArgs(query, limit),
        select: {
          id: true,
          email: true,
          accountStatus: true,
          onboardingStatus: true,
          lastLoginAt: true,
          createdAt: true,
          deletedAt: true,
          profile: { select: { nickname: true, displayName: true, realName: true, gender: true } },
          termsConsents: { take: 1, select: { id: true } },
          authIdentities: {
            where: { status: 'active' },
            select: { provider: true },
          },
          adminUser: { select: { adminRole: true, status: true } },
          teamMemberships: {
            where: { status: 'active' },
            select: { role: true },
          },
          _count: {
            select: {
              hostedMatches: true,
              ownedTeams: true,
            },
          },
        },
      }),
      this.prisma.$queryRaw<
        Array<{
          total: number;
          status_active: number;
          status_suspended: number;
          status_blocked: number;
          status_withdrawal_pending: number;
          status_deleted: number;
          signup_total: number;
          signup_required_complete: number;
          signup_onboarding_complete: number;
          signup_incomplete: number;
          signup_terms_required: number;
          signup_profile_required: number;
          signup_profile_deferred: number;
          provider_total: number;
        }>
      >(Prisma.sql`
        WITH base AS (
          SELECT
            u.account_status::text AS account_status,
            (${statusMatchSql}) AS m_status,
            (${providerMatchSql}) AS m_provider,
            f.terms_required,
            f.profile_deferred,
            f.profile_required,
            f.incomplete,
            f.required_complete,
            f.onboarding_complete,
            (${signupMatchSql}) AS m_signup
          FROM v1_users u
          LEFT JOIN v1_user_profiles p ON p.user_id = u.id
          CROSS JOIN LATERAL (
            SELECT
              (u.onboarding_status = 'social_terms_required'
                OR (u.onboarding_status = 'not_started'
                  AND NOT EXISTS (SELECT 1 FROM v1_user_terms_consents tc WHERE tc.user_id = u.id))) AS terms_required,
              (u.onboarding_status = 'social_profile_deferred') AS profile_deferred
          ) s1
          CROSS JOIN LATERAL (
            SELECT
              s1.terms_required,
              s1.profile_deferred,
              (NOT s1.terms_required AND NOT s1.profile_deferred
                AND (u.onboarding_status IN ('terms_done', 'social_profile_required') OR COALESCE(p.nickname, '') = '')) AS profile_required
          ) s2
          CROSS JOIN LATERAL (
            SELECT
              s2.terms_required,
              s2.profile_deferred,
              s2.profile_required,
              (s2.terms_required OR s2.profile_deferred OR s2.profile_required) AS incomplete,
              NOT (s2.terms_required OR s2.profile_deferred OR s2.profile_required) AS required_complete,
              (NOT (s2.terms_required OR s2.profile_deferred OR s2.profile_required) AND u.onboarding_status = 'completed') AS onboarding_complete
          ) f
          WHERE ${searchSql}
        )
        SELECT
          COUNT(*) FILTER (WHERE m_status AND m_signup AND m_provider)::int AS total,
          COUNT(*) FILTER (WHERE account_status = 'active' AND m_signup AND m_provider)::int AS status_active,
          COUNT(*) FILTER (WHERE account_status = 'suspended' AND m_signup AND m_provider)::int AS status_suspended,
          COUNT(*) FILTER (WHERE account_status = 'blocked' AND m_signup AND m_provider)::int AS status_blocked,
          COUNT(*) FILTER (WHERE account_status = 'withdrawal_pending' AND m_signup AND m_provider)::int AS status_withdrawal_pending,
          COUNT(*) FILTER (WHERE account_status = 'deleted' AND m_signup AND m_provider)::int AS status_deleted,
          COUNT(*) FILTER (WHERE m_status AND m_provider)::int AS signup_total,
          COUNT(*) FILTER (WHERE m_status AND m_provider AND required_complete)::int AS signup_required_complete,
          COUNT(*) FILTER (WHERE m_status AND m_provider AND onboarding_complete)::int AS signup_onboarding_complete,
          COUNT(*) FILTER (WHERE m_status AND m_provider AND incomplete)::int AS signup_incomplete,
          COUNT(*) FILTER (WHERE m_status AND m_provider AND terms_required)::int AS signup_terms_required,
          COUNT(*) FILTER (WHERE m_status AND m_provider AND profile_required)::int AS signup_profile_required,
          COUNT(*) FILTER (WHERE m_status AND m_provider AND profile_deferred)::int AS signup_profile_deferred,
          COUNT(*) FILTER (WHERE m_status AND m_signup)::int AS provider_total
        FROM base
      `),
      this.prisma.v1AuthIdentity.groupBy({
        by: ['provider'],
        where: {
          status: 'active',
          provider: { in: [...USER_AUTH_PROVIDERS] },
          user: providerBase,
        },
        _count: { _all: true },
      }),
    ]);

    const facets = facetRows[0];
    const total = Number(facets?.total ?? 0);
    const signupTotal = Number(facets?.signup_total ?? 0);
    const providerTotal = Number(facets?.provider_total ?? 0);
    const byProvider = buildCountMap(
      USER_AUTH_PROVIDERS,
      providerGroups.map((group) => ({ key: group.provider, count: group._count._all })),
    );

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;

    const statusGroups: CountGroup[] = [
      { key: 'active', count: Number(facets?.status_active ?? 0) },
      { key: 'suspended', count: Number(facets?.status_suspended ?? 0) },
      { key: 'blocked', count: Number(facets?.status_blocked ?? 0) },
      { key: 'withdrawal_pending', count: Number(facets?.status_withdrawal_pending ?? 0) },
      { key: 'deleted', count: Number(facets?.status_deleted ?? 0) },
    ];
    const summary = buildListSummary(USER_LIST_STATUSES, statusGroups);
    const bySignup: Record<(typeof USER_SIGNUP_FILTERS)[number], number> = {
      required_complete: Number(facets?.signup_required_complete ?? 0),
      onboarding_complete: Number(facets?.signup_onboarding_complete ?? 0),
      incomplete: Number(facets?.signup_incomplete ?? 0),
      terms_required: Number(facets?.signup_terms_required ?? 0),
      profile_required: Number(facets?.signup_profile_required ?? 0),
      profile_deferred: Number(facets?.signup_profile_deferred ?? 0),
    };

    return {
      items: pageItems.map((row) => ({
        userId: row.id,
        gender: normalizeProfileGender(row.profile?.gender),
        nickname: row.profile?.nickname ?? null,
        displayName: row.profile?.realName ?? row.profile?.displayName ?? null,
        realName: row.profile?.realName?.trim() || null,
        email: row.email ?? null,
        authProviders: [...new Set(row.authIdentities.map((identity) => identity.provider))],
        accountStatus: row.accountStatus,
        onboardingStatus: row.onboardingStatus,
        signupStage: signupStage(row),
        lastLoginAt: row.lastLoginAt,
        deletedAt: row.deletedAt,
        createdAt: row.createdAt,
        hostedMatchCount: row._count.hostedMatches,
        ownedTeamCount: row._count.ownedTeams,
        membershipCount: row.teamMemberships.length,
        teamRoleCounts: {
          owner: row.teamMemberships.filter((membership) => membership.role === 'owner').length,
          manager: row.teamMemberships.filter((membership) => membership.role === 'manager').length,
          member: row.teamMemberships.filter((membership) => membership.role === 'member').length,
        },
        adminRole: row.adminUser?.adminRole ?? null,
        adminAccessStatus: row.adminUser?.status ?? null,
      })),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
      summary: {
        ...summary,
        signupTotal,
        providerTotal,
        bySignup,
        byProvider,
      },
    };
  }

  async getUser(user: V1AuthUser, targetUserId: string) {
    await this.getActiveAdmin(user.id);

    const row = await this.prisma.v1User.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        email: true,
        phone: true,
        emailVerifiedAt: true,
        phoneVerifiedAt: true,
        accountStatus: true,
        onboardingStatus: true,
        lastLoginAt: true,
        createdAt: true,
        deletedAt: true,
        profile: {
          select: {
            nickname: true,
            displayName: true,
            realName: true,
            gender: true,
            birthDate: true,
            displayRegion: true,
            bio: true,
          },
        },
        authIdentities: {
          where: { status: 'active' },
          select: { provider: true },
        },
        adminUser: { select: { adminRole: true, status: true } },
        reputationSummary: {
          select: { trustState: true, mannerScore: true, reviewCount: true, calculatedAt: true },
        },
        _count: {
          select: {
            hostedMatches: true,
            ownedTeams: true,
          },
        },
        hostedMatches: {
          take: 5,
          orderBy: { createdAt: 'desc' },
          select: { id: true, title: true, status: true, startAt: true },
        },
        ownedTeams: {
          take: 5,
          orderBy: { createdAt: 'desc' },
          select: { id: true, name: true, status: true, memberCount: true },
        },
        teamMemberships: {
          where: { status: 'active' },
          orderBy: { joinedAt: 'desc' },
          select: {
            id: true,
            role: true,
            status: true,
            joinedAt: true,
            team: {
              select: {
                id: true,
                name: true,
                status: true,
                memberCount: true,
              },
            },
          },
        },
        statusLogs: {
          where: {
            targetType: 'user',
            targetId: targetUserId,
            toStatus: 'withdrawal_pending',
            actorType: 'user',
          },
          take: 1,
          orderBy: { createdAt: 'desc' },
          select: { reason: true, createdAt: true },
        },
      },
    });

    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'User was not found' });

    return {
      userId: row.id,
      nickname: row.profile?.nickname ?? null,
      displayName: row.profile?.realName ?? row.profile?.displayName ?? null,
      email: row.email ?? null,
      phone: row.phone ?? null,
      emailVerifiedAt: row.emailVerifiedAt,
      phoneVerifiedAt: row.phoneVerifiedAt,
      authProviders: row.authIdentities.map((identity) => identity.provider),
      accountStatus: row.accountStatus,
      onboardingStatus: row.onboardingStatus,
      lastLoginAt: row.lastLoginAt,
      gender: normalizeProfileGender(row.profile?.gender),
      birthDate: row.profile?.birthDate ?? null,
      displayRegion: row.profile?.displayRegion ?? null,
      bio: row.profile?.bio ?? null,
      createdAt: row.createdAt,
      deletedAt: row.deletedAt,
      hostedMatchCount: row._count.hostedMatches,
      ownedTeamCount: row._count.ownedTeams,
      membershipCount: row.teamMemberships.length,
      teamRoleCounts: {
        owner: row.teamMemberships.filter((membership) => membership.role === 'owner').length,
        manager: row.teamMemberships.filter((membership) => membership.role === 'manager').length,
        member: row.teamMemberships.filter((membership) => membership.role === 'member').length,
      },
      adminRole: row.adminUser?.adminRole ?? null,
        adminAccessStatus: row.adminUser?.status ?? null,
      reputationSummary: row.reputationSummary
        ? {
            trustState: row.reputationSummary.trustState,
            mannerScore: row.reputationSummary.mannerScore,
            reviewCount: row.reputationSummary.reviewCount,
            calculatedAt: row.reputationSummary.calculatedAt,
          }
        : null,
      hostedMatches: row.hostedMatches.map((m) => ({
        matchId: m.id,
        title: m.title,
        status: m.status,
        startAt: m.startAt,
      })),
      ownedTeams: row.ownedTeams.map((t) => ({
        teamId: t.id,
        name: t.name,
        status: t.status,
        memberCount: t.memberCount,
      })),
      teamMemberships: row.teamMemberships.map((membership) => ({
        membershipId: membership.id,
        teamId: membership.team.id,
        name: membership.team.name,
        status: membership.team.status,
        memberCount: membership.team.memberCount,
        role: membership.role,
        joinedAt: membership.joinedAt,
      })),
      // A cancelled request must not keep showing on an account that is active again.
      withdrawalRequest: row.statusLogs[0] && (row.accountStatus === 'withdrawal_pending' || row.accountStatus === 'deleted')
        ? {
            reason: row.statusLogs[0].reason,
            requestedAt: row.statusLogs[0].createdAt,
          }
        : null,
    };
  }

  // ─── Match list / detail ───────────────────────────────────────────────────

  async listMatches(user: V1AuthUser, query: AdminMatchListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    const searchWhere = query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' as const } },
            { placeName: { contains: query.q, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const statusFacetWhere: Prisma.V1MatchWhereInput = {
      ...(query.sportId ? { sportId: query.sportId } : {}),
      ...(query.visibility === 'public' ? { deletedAt: null } : {}),
      ...(query.visibility === 'hidden' ? { deletedAt: { not: null } } : {}),
      ...searchWhere,
    };
    const [rows, statusGroups] = await Promise.all([this.prisma.v1Match.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...statusFacetWhere,
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...paginationArgs(query, limit),
      select: {
        id: true,
        title: true,
        placeName: true,
        startAt: true,
        status: true,
        deletedAt: true,
        maxParticipants: true,
        createdAt: true,
        hostUserId: true,
        sport: { select: { name: true, code: true } },
        hostUser: { select: { profile: { select: { nickname: true } } } },
        _count: { select: { participants: true } },
      },
    }), this.prisma.v1Match.groupBy({
      by: ['status'],
      where: statusFacetWhere,
      _count: { _all: true },
    })]);

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;

    const summary = buildListSummary(
      MATCH_LIST_STATUSES,
      statusGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );

    return {
      items: pageItems.map((row) => ({
        matchId: row.id,
        title: row.title,
        sportName: row.sport.name,
        sportCode: row.sport.code,
        hostUserId: row.hostUserId,
        hostName: row.hostUser.profile?.nickname ?? null,
        placeName: row.placeName,
        startAt: row.startAt,
        status: row.status,
        hiddenAt: row.deletedAt,
        participantCount: row._count.participants,
        maxParticipants: row.maxParticipants,
        createdAt: row.createdAt,
      })),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total: query.status ? summary.byStatus[query.status] ?? 0 : summary.total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
      summary,
    };
  }

  async getMatch(user: V1AuthUser, matchId: string) {
    await this.getActiveAdmin(user.id);

    const row = await this.prisma.v1Match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        title: true,
        description: true,
        placeName: true,
        startAt: true,
        deadlineAt: true,
        status: true,
        deletedAt: true,
        maxParticipants: true,
        createdAt: true,
        hostUserId: true,
        sport: { select: { name: true, code: true } },
        region: { select: { name: true } },
        hostUser: { select: { profile: { select: { nickname: true } } } },
        _count: { select: { participants: true, applications: true } },
      },
    });

    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Match was not found' });
    const hideLog = row.deletedAt ? await latestMatchVisibilityLog(this.prisma, matchId) : null;
    const hiddenByAdmin = hideLog?.action === MATCH_HIDE_ACTION;
    const hideBlocked = row.deletedAt ? false : (await matchHideBlockedByParticipants(this.prisma, { id: row.id, status: row.status, startAt: row.startAt })).blocked;

    return {
      matchId: row.id,
      title: row.title,
      description: row.description ?? null,
      sportName: row.sport.name,
      sportCode: row.sport.code,
      hostUserId: row.hostUserId,
      hostName: row.hostUser.profile?.nickname ?? null,
      regionName: row.region?.name ?? null,
      placeName: row.placeName,
      startAt: row.startAt,
      deadlineAt: row.deadlineAt ?? null,
      status: row.status,
      hiddenAt: row.deletedAt,
      hiddenBy: row.deletedAt ? (hiddenByAdmin ? ('admin' as const) : ('host' as const)) : null,
      hiddenReason: hiddenByAdmin ? hideLog?.reason ?? null : null,
      hiddenByName: hiddenByAdmin ? hideLog?.adminUser.user.profile?.nickname ?? null : null,
      canUnhide: hiddenByAdmin,
      hideBlocked,
      participantCount: row._count.participants,
      applicationCount: row._count.applications,
      maxParticipants: row.maxParticipants,
      createdAt: row.createdAt,
    };
  }

  /**
   * 팀매치 상세. getMatch 와 같은 모양이되 팀매치에만 있는 것들을 더한다:
   * 상대팀 신청 목록, 승인된 상대팀, 소속 리그, 경기 조건(형식·성별 규칙 등).
   *
   * 라이브 경기 상태는 넣지 않는다 — 그건 현장 콘솔(/admin/live/:tournamentId)의 일이고,
   * 여기서 다시 보여주면 같은 정보가 두 화면에 갈린다. 대신 연결된 게임이 있는지만 알린다.
   */
  async getTeamMatch(user: V1AuthUser, teamMatchId: string) {
    await this.getActiveAdmin(user.id);

    const row = await this.prisma.v1TeamMatch.findUnique({
      where: { id: teamMatchId },
      select: {
        id: true,
        title: true,
        description: true,
        imageUrl: true,
        listImageUrl: true,
        ...PLACE_SELECT,
        startAt: true,
        endAt: true,
        deadlineAt: true,
        status: true,
        platformManaged: true,
        matchFormat: true,
        formatNote: true,
        matchStyle: true,
        genderRule: true,
        uniformColor: true,
        costNote: true,
        createdAt: true,
        updatedAt: true,
        sportId: true,
        regionId: true,
        hostTeamId: true,
        hostTeam: { select: { name: true } },
        approvedApplicantTeamId: true,
        approvedApplicantTeam: { select: { name: true } },
        sport: { select: { name: true, code: true } },
        minSportLevel: { select: { name: true, code: true } },
        maxSportLevel: { select: { name: true, code: true } },
        region: { select: { name: true } },
        createdByUser: { select: { id: true, profile: { select: { nickname: true } } } },
        league: { select: { id: true, title: true } },
        tournament: { select: { id: true, title: true } },
        game: { select: { id: true } },
        applications: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true,
            status: true,
            message: true,
            createdAt: true,
            applicantTeamId: true,
            applicantTeam: { select: { name: true } },
          },
        },
        _count: { select: { applications: true } },
      },
    });

    if (!row) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team match was not found' });
    }

    const approvedApplication =
      row.platformManaged &&
      row.status === 'recruiting' &&
      !row.applications.some((application) => application.status === 'approved')
        ? await this.prisma.v1TeamMatchApplication.findFirst({
            where: { teamMatchId: row.id, status: 'approved' },
            orderBy: { reviewedAt: 'asc' },
            select: {
              id: true,
              status: true,
              message: true,
              createdAt: true,
              applicantTeamId: true,
              applicantTeam: { select: { name: true } },
            },
          })
        : null;
    const visibleApplications = approvedApplication
      ? [approvedApplication, ...row.applications.slice(0, 49)]
      : row.applications;

    return {
      teamMatchId: row.id,
      title: row.title,
      description: row.description ?? null,
      imageUrl: row.imageUrl ?? null,
      listImageUrl: row.listImageUrl ?? null,
      sportName: row.sport.name,
      sportCode: row.sport.code,
      sportId: row.sportId,
      regionId: row.regionId,
      minLevelCode: row.minSportLevel?.code ?? null,
      maxLevelCode: row.maxSportLevel?.code ?? null,
      levelLabel: formatLevelRange(row.minSportLevel, row.maxSportLevel, null),
      regionName: row.region?.name ?? null,
      placeName: row.placeName,
      placeAddress: row.placeAddress ?? null,
      // 수정 폼이 이 값으로 고른 장소를 복원한다 — 없으면 저장할 때 핀이 지워진다.
      place: toPlaceView(row),
      startAt: row.startAt,
      endAt: row.endAt ?? null,
      deadlineAt: row.deadlineAt ?? null,
      status: row.status,
      platformManaged: row.platformManaged,
      hostTeamId: row.hostTeamId,
      hostTeamName: row.hostTeam?.name ?? null,
      approvedApplicantTeamId: row.approvedApplicantTeamId ?? null,
      approvedApplicantTeamName: row.approvedApplicantTeam?.name ?? null,
      createdByUserId: row.createdByUser?.id ?? null,
      createdByName: row.createdByUser?.profile?.nickname ?? null,
      league: row.league ? { leagueId: row.league.id, title: row.league.title } : null,
      tournament: row.tournament ? { tournamentId: row.tournament.id, title: row.tournament.title } : null,
      // 게임이 붙어 있으면 현장 콘솔에서 다룰 수 있는 경기라는 뜻이다.
      hasGame: row.game !== null,
      matchFormat: row.matchFormat ?? null,
      formatNote: row.formatNote ?? null,
      matchStyle: row.matchStyle,
      genderRule: normalizeGenderRule(row.genderRule),
      uniformColor: row.uniformColor ?? null,
      costNote: row.costNote ?? null,
      version: row.updatedAt.toISOString(),
      applicationCount: row._count.applications,
      applications: visibleApplications.map((application) => ({
        applicationId: application.id,
        status: application.status,
        message: application.message ?? null,
        applicantTeamId: application.applicantTeamId,
        applicantTeamName: application.applicantTeam.name,
        createdAt: application.createdAt,
      })),
      createdAt: row.createdAt,
    };
  }

  // ─── Team list / detail ────────────────────────────────────────────────────

  /**
   * 전역 검색 (커맨드 팔레트용) — 회원/팀/대회/매치 4도메인을 도메인당 최대 5건으로 가볍게 조회한다.
   * 목록 API들과 동일한 검색 필드를 쓰되(list* 메서드의 q where 절과 동일 계약),
   * summary groupBy·상세 select 없이 팔레트에 필요한 최소 필드만 내려준다.
   */
  async globalSearch(user: V1AuthUser, query: AdminGlobalSearchQueryDto) {
    await this.getActiveAdmin(user.id);
    const q = query.q.trim();
    if (!q) {
      return {
        users: [],
        teams: [],
        tournaments: [],
        leagues: [],
        matches: [],
        teamMatches: [],
        venues: [],
        rentalBookings: [],
        inquiries: [],
      };
    }

    const pattern = `%${escapeSqlLike(q)}%`;
    const MAX_PG_INT4 = 2_147_483_647;
    const bookingSeqMatch = /^(?:tm-)?(\d{4,})$/i.exec(q);
    const bookingSeq = bookingSeqMatch ? Number(bookingSeqMatch[1]) - 1000 : null;
    const validBookingSeq =
      bookingSeq !== null && Number.isSafeInteger(bookingSeq) && bookingSeq > 0 && bookingSeq <= MAX_PG_INT4
        ? bookingSeq
        : null;

    // 9개 도메인을 단일 커넥션·단일 SQL UNION ALL 왕복으로 조회한다(커넥션 풀 9배 점유·v1_inquiries.body TOAST 풀스캔 제거).
    const rows = await this.prisma.$queryRaw<
      Array<{
        domain: string;
        id: string;
        label: string;
        sublabel: string | null;
        status: string;
        extra_int: number | null;
      }>
    >(Prisma.sql`
      (
        SELECT 'users'::text AS domain, u.id::text AS id,
               COALESCE(p.nickname, p.display_name, u.email, '프로필 없음')::text AS label,
               u.email::text AS sublabel,
               u.account_status::text AS status,
               NULL::int AS extra_int
        FROM v1_users u
        LEFT JOIN v1_user_profiles p ON p.user_id = u.id
        WHERE p.nickname ILIKE ${pattern} ESCAPE '\\'
           OR p.real_name ILIKE ${pattern} ESCAPE '\\'
           OR p.display_name ILIKE ${pattern} ESCAPE '\\'
           OR u.email ILIKE ${pattern} ESCAPE '\\'
        ORDER BY u.created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'teams'::text, id::text, name::text, NULL::text, status::text, NULL::int
        FROM v1_teams
        WHERE name ILIKE ${pattern} ESCAPE '\\'
        ORDER BY created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'tournaments'::text, id::text, title::text, venue::text, status::text, NULL::int
        FROM v1_tournaments
        WHERE (kind::text = 'regular_tournament' OR kind IS NULL)
          AND deleted_at IS NULL
          AND title ILIKE ${pattern} ESCAPE '\\'
        ORDER BY created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'leagues'::text, t.id::text, t.title::text, s.title::text, t.status::text, NULL::int
        FROM v1_tournaments t
        LEFT JOIN v1_league_series s ON s.id = t.series_id
        WHERE t.kind::text = 'regular_league'
          AND t.deleted_at IS NULL
          AND t.scheduled_at IS NOT NULL
          AND t.scheduled_end_at IS NOT NULL
          AND t.region_id IS NOT NULL
          AND (t.title ILIKE ${pattern} ESCAPE '\\' OR s.title ILIKE ${pattern} ESCAPE '\\')
        ORDER BY t.created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'matches'::text, id::text, title::text, place_name::text, status::text, NULL::int
        FROM v1_matches
        WHERE title ILIKE ${pattern} ESCAPE '\\' OR place_name ILIKE ${pattern} ESCAPE '\\'
        ORDER BY created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'teamMatches'::text, id::text, title::text, place_name::text, status::text, NULL::int
        FROM v1_team_matches
        WHERE tournament_id IS NULL
          AND deleted_at IS NULL
          AND (title ILIKE ${pattern} ESCAPE '\\' OR place_name ILIKE ${pattern} ESCAPE '\\')
        ORDER BY created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'venues'::text, id::text, name::text, address::text, status::text, NULL::int
        FROM v1_venues
        WHERE deleted_at IS NULL
          AND (name ILIKE ${pattern} ESCAPE '\\' OR address ILIKE ${pattern} ESCAPE '\\')
        ORDER BY created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'rentalBookings'::text, b.id::text,
               ('TM-' || (1000 + b.seq))::text,
               NULLIF(CONCAT_WS(' · ', NULLIF(v.name, ''), NULLIF(c.name, ''), NULLIF(b.guest_name, '')), '')::text,
               b.status::text,
               b.seq::int
        FROM v1_venue_bookings b
        INNER JOIN v1_venue_courts c ON c.id = b.court_id AND c.deleted_at IS NULL
        INNER JOIN v1_venues v ON v.id = c.venue_id AND v.deleted_at IS NULL
        WHERE b.deleted_at IS NULL
          AND (
            b.guest_name ILIKE ${pattern} ESCAPE '\\'
            OR v.name ILIKE ${pattern} ESCAPE '\\'
            OR (${validBookingSeq}::int IS NOT NULL AND b.seq = ${validBookingSeq}::int)
          )
        ORDER BY b.created_at DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 'inquiries'::text, id::text, title::text, category::text, status::text, NULL::int
        FROM v1_inquiries
        WHERE title ILIKE ${pattern} ESCAPE '\\'
        ORDER BY created_at DESC
        LIMIT 5
      )
    `);

    const users: Array<{ userId: string; label: string; sublabel: string | null; status: string }> = [];
    const teams: Array<{ teamId: string; label: string; status: string }> = [];
    const tournaments: Array<{ tournamentId: string; label: string; sublabel: string | null; status: string }> = [];
    const leagues: Array<{ leagueId: string; label: string; sublabel: string | null; status: string }> = [];
    const matches: Array<{ matchId: string; label: string; sublabel: string | null; status: string }> = [];
    const teamMatches: Array<{ teamMatchId: string; label: string; sublabel: string | null; status: string }> = [];
    const venues: Array<{ venueId: string; label: string; sublabel: string | null; status: string }> = [];
    const rentalBookings: Array<{ bookingId: string; bookingNo: string; label: string; sublabel: string | null; status: string }> = [];
    const inquiries: Array<{ inquiryId: string; label: string; sublabel: string | null; status: string }> = [];

    for (const row of rows) {
      switch (row.domain) {
        case 'users':
          users.push({ userId: row.id, label: row.label, sublabel: row.sublabel, status: row.status });
          break;
        case 'teams':
          teams.push({ teamId: row.id, label: row.label, status: row.status });
          break;
        case 'tournaments':
          tournaments.push({ tournamentId: row.id, label: row.label, sublabel: row.sublabel, status: row.status });
          break;
        case 'leagues':
          leagues.push({ leagueId: row.id, label: row.label, sublabel: row.sublabel, status: row.status });
          break;
        case 'matches':
          matches.push({ matchId: row.id, label: row.label, sublabel: row.sublabel, status: row.status });
          break;
        case 'teamMatches':
          teamMatches.push({ teamMatchId: row.id, label: row.label, sublabel: row.sublabel, status: row.status });
          break;
        case 'venues':
          venues.push({ venueId: row.id, label: row.label, sublabel: row.sublabel, status: row.status });
          break;
        case 'rentalBookings': {
          const bookingNo = row.extra_int !== null ? `TM-${1000 + Number(row.extra_int)}` : row.label;
          rentalBookings.push({
            bookingId: row.id,
            bookingNo,
            label: bookingNo,
            sublabel: row.sublabel,
            status: row.status,
          });
          break;
        }
        case 'inquiries':
          inquiries.push({ inquiryId: row.id, label: row.label, sublabel: row.sublabel, status: row.status });
          break;
      }
    }

    return {
      users,
      teams,
      tournaments,
      leagues,
      matches,
      teamMatches,
      venues,
      rentalBookings,
      inquiries,
    };
  }

  /**
   * 어드민 할 일 인박스 (M3) — 운영자 액션을 기다리는 항목의 요약 집계.
   * - pendingRegistrations: 처리 대기 대회 신청 (입금확인·확정/대기·취소요청 대기 상태)
   * - resultReviewPending: tournament-ops result-review 화면의 '검토 대기'와 동일 정의 —
   *   ENDED 게임 중 공식 리비전이 없거나 열린(PENDING/ACKNOWLEDGED) SLA 에스컬레이션이 있는 경기.
   *   (raw SQL 대신 관계 필터로 재현 — 운영 보드 서비스 로직과 드리프트를 만들지 않는다)
   * - pendingInquiries / tournamentsInProgress: 기존 집계와 동일 where 재사용
   */
  async hubInbox(user: V1AuthUser) {
    await this.getActiveAdmin(user.id);

    const REGISTRATION_ACTIONABLE = [
      'awaiting_payment',
      'payment_checking',
      'paid',
      'cancel_requested',
    ] as const;

    const [regGroups, rawReviewGroups, pendingInquiries, tournamentsInProgress] = await Promise.all([
      this.prisma.v1TournamentRegistration.groupBy({
        by: ['tournamentId'],
        where: {
          status: { in: [...REGISTRATION_ACTIONABLE] },
          tournament: { ...TOURNAMENT_SURFACE_KIND, deletedAt: null },
        },
        _count: { _all: true },
      }),
      this.prisma.v1TeamMatch.groupBy({
        by: ['tournamentId'],
        where: {
          // Canonical tournament matches are owned by tournamentId and have
          // no league mirror. Keep the public tournament surface gate so a
          // regular-league row sharing the same id cannot leak into this inbox.
          leagueId: null,
          tournament: { ...TOURNAMENT_SURFACE_KIND, deletedAt: null },
          tournamentDetails: { isNot: null },
          game: {
            is: {
              sourceType: 'TEAM_MATCH',
              state: 'ENDED',
              OR: [
                { currentOfficialRevisionId: null },
                {
                  resultRevisions: {
                    some: {
                      resultEscalations: {
                        some: { status: { in: ['PENDING', 'ACKNOWLEDGED'] } },
                      },
                    },
                  },
                },
              ],
            },
          },
        },
        _count: { _all: true },
      }),
      this.prisma.v1Inquiry.count({ where: { status: { in: ['received', 'reviewing'] } } }),
      // 대시보드 '진행 중 대회' KPI — 정규 리그 시즌은 세지 않는다(상수 주석 참고).
      this.prisma.v1Tournament.count({ where: { ...TOURNAMENT_SURFACE_KIND, status: 'in_progress', deletedAt: null } }),
    ]);
    const reviewGroups = rawReviewGroups.filter(
      (group): group is (typeof rawReviewGroups)[number] & { tournamentId: string } => group.tournamentId !== null,
    );

    const tournamentIds = [
      ...new Set([
        ...regGroups.map((group) => group.tournamentId),
        ...reviewGroups.map((group) => group.tournamentId),
      ]),
    ];
    const titles = tournamentIds.length
      ? await this.prisma.v1Tournament.findMany({
          where: { id: { in: tournamentIds } },
          select: { id: true, title: true },
        })
      : [];
    const titleById = new Map(titles.map((row) => [row.id, row.title]));

    return {
      pendingRegistrations: {
        total: regGroups.reduce((sum, group) => sum + group._count._all, 0),
        tournaments: regGroups
          .map((group) => ({
            tournamentId: group.tournamentId,
            title: titleById.get(group.tournamentId) ?? '',
            count: group._count._all,
          }))
          .sort((a, b) => b.count - a.count),
      },
      resultReviewPending: {
        total: reviewGroups.reduce((sum, group) => sum + group._count._all, 0),
        tournaments: reviewGroups
          .map((group) => ({
            tournamentId: group.tournamentId,
            title: titleById.get(group.tournamentId) ?? '',
            count: group._count._all,
          }))
          .sort((a, b) => b.count - a.count),
      },
      pendingInquiries,
      tournamentsInProgress,
    };
  }

  async listTeams(user: V1AuthUser, query: AdminTeamListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    const regionIds = query.regionId ? await this.resolveRegionFilterIds(query.regionId) : null;
    const contains = query.q?.trim() ? { contains: query.q.trim(), mode: 'insensitive' as const } : null;
    const statusFacetWhere: Prisma.V1TeamWhereInput = {
      ...(query.sportId ? { sportId: query.sportId } : {}),
      ...(regionIds ? { regionId: { in: regionIds } } : {}),
      ...(contains ? { OR: [
        { name: contains },
        { ownerUser: { profile: { nickname: contains } } },
        { ownerUser: { profile: { realName: contains } } },
        { ownerUser: { profile: { displayName: contains } } },
        { ownerUser: { email: contains } },
      ] } : {}),
    };
    const [rows, statusGroups] = await Promise.all([this.prisma.v1Team.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...statusFacetWhere,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...paginationArgs(query, limit),
      select: {
        id: true,
        name: true,
        status: true,
        memberCount: true,
        managerCount: true,
        createdAt: true,
        ownerUserId: true,
        sport: { select: { id: true, name: true } },
        region: { select: { id: true, name: true } },
        ownerUser: { select: { profile: { select: { nickname: true } } } },
      },
    }), this.prisma.v1Team.groupBy({
      by: ['status'],
      where: statusFacetWhere,
      _count: { _all: true },
    })]);

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;

    const summary = buildListSummary(
      TEAM_LIST_STATUSES,
      statusGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );

    return {
      items: pageItems.map((row) => ({
        teamId: row.id,
        name: row.name,
        sportId: row.sport.id,
        sportName: row.sport.name,
        regionId: row.region.id,
        regionName: row.region.name,
        ownerUserId: row.ownerUserId,
        ownerName: row.ownerUser.profile?.nickname ?? null,
        memberCount: row.memberCount,
        managerCount: row.managerCount,
        status: row.status,
        createdAt: row.createdAt,
      })),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total: query.status ? summary.byStatus[query.status] ?? 0 : summary.total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
      summary,
    };
  }

  async getTeam(user: V1AuthUser, teamId: string) {
    await this.getActiveAdmin(user.id);

    const row = await this.prisma.v1Team.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        name: true,
        status: true,
        memberCount: true,
        managerCount: true,
        createdAt: true,
        ownerUserId: true,
        sport: { select: { name: true } },
        region: { select: { name: true } },
        ownerUser: { select: { profile: { select: { nickname: true } } } },
        trustScore: {
          select: { matchCount: true, calculatedAt: true },
        },
        hostedTeamMatches: {
          take: 5,
          orderBy: { createdAt: 'desc' },
          select: { id: true, title: true, status: true, startAt: true },
        },
        memberships: {
          where: { status: 'active' },
          orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
          select: {
            id: true,
            role: true,
            joinedAt: true,
            user: {
              select: {
                id: true,
                email: true,
                phone: true,
                profile: { select: { nickname: true, realName: true, displayName: true } },
              },
            },
          },
        },
      },
    });

    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team was not found' });

    const revealedTrust = (await computeRevealedTeamTrustBatch(this.prisma, [row.id])).get(row.id) ?? null;

    return {
      teamId: row.id,
      name: row.name,
      sportName: row.sport.name,
      regionName: row.region.name,
      ownerUserId: row.ownerUserId,
      ownerName: row.ownerUser.profile?.nickname ?? null,
      memberCount: row.memberCount,
      managerCount: row.managerCount,
      status: row.status,
      createdAt: row.createdAt,
      trustScore: row.trustScore
        ? {
            trustState: revealedTrust?.trustState ?? 'sample',
            mannerScore: revealedTrust?.mannerScore ?? null,
            matchCount: row.trustScore.matchCount,
            calculatedAt: row.trustScore.calculatedAt,
          }
        : null,
      recentHostedTeamMatches: row.hostedTeamMatches.map((tm) => ({
        teamMatchId: tm.id,
        title: tm.title,
        status: tm.status,
        startAt: tm.startAt,
      })),
      members: row.memberships.map((membership) => ({
        membershipId: membership.id,
        userId: membership.user.id,
        name: membership.user.profile?.realName ?? membership.user.profile?.displayName ?? null,
        nickname: membership.user.profile?.nickname ?? null,
        email: membership.user.email ?? null,
        phone: membership.user.phone ?? null,
        role: membership.role,
        joinedAt: membership.joinedAt,
      })),
    };
  }

  // ─── Popup list / create ──────────────────────────────────────────────────

  async listPopups(user: V1AuthUser, query: AdminPopupListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const searchWhere = query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' as const } },
            { body: { contains: query.q, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [rows, statusGroups] = await Promise.all([this.prisma.v1Popup.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...searchWhere,
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: limit + 1,
      ...paginationArgs(query, limit),
    }), this.prisma.v1Popup.groupBy({
      by: ['status'],
      where: searchWhere,
      _count: { _all: true },
    })]);

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;
    const summary = buildListSummary(
      POPUP_LIST_STATUSES,
      statusGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );

    return {
      items: await Promise.all(pageItems.map((row) => this.toAdminPopupRow(row))),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total: query.status ? summary.byStatus[query.status] ?? 0 : summary.total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
      summary,
    };
  }

  async getPopup(user: V1AuthUser, popupId: string) {
    await this.getActiveAdmin(user.id);
    const row = await this.prisma.v1Popup.findUnique({ where: { id: popupId } });
    if (!row) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Popup was not found' });
    }
    return { popup: await this.toAdminPopupRow(row) };
  }

  async createPopup(user: V1AuthUser, dto: CreateAdminPopupDto) {
    const admin = await this.getMutationAdmin(user.id);
    const now = new Date();
    const publishedAt = dto.status === 'published' ? now : null;
    const archivedAt = dto.status === 'archived' ? now : null;
    const { displayStartAt, displayEndAt } = this.parsePopupDisplayWindow(dto);
    const { targetScreens, targetPaths, linkUrl, linkLabel } = this.parsePopupTargeting(dto);
    const content = normalizeRichContent(dto.content, dto.body);

    const row = await this.prisma.$transaction(async (tx) => {
      const popup = await tx.v1Popup.create({
        data: {
          audience: dto.audience,
          title: dto.title.trim(),
          body: content.plainText,
          contentJson: content.document as Prisma.InputJsonValue,
          contentVersion: 1,
          targetScreens,
          targetPaths,
          linkUrl,
          linkLabel,
          status: dto.status,
          publishedAt,
          archivedAt,
          displayStartAt,
          displayEndAt,
        },
      });

      await this.syncContentAssets(tx, admin.id, 'popup', popup.id, content.assets);

      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'popup.create',
          targetType: 'popup',
          targetId: popup.id,
          reason: dto.status === 'published' ? '팝업 작성 및 발행' : '팝업 초안 작성',
          beforeJson: Prisma.JsonNull,
          afterJson: {
            popupId: popup.id,
            audience: popup.audience,
            status: popup.status,
            targetScreens: popup.targetScreens,
            targetPaths: popup.targetPaths,
            linkUrl: popup.linkUrl,
            linkLabel: popup.linkLabel,
            displayStartAt: popup.displayStartAt?.toISOString() ?? null,
            displayEndAt: popup.displayEndAt?.toISOString() ?? null,
            contentVersion: popup.contentVersion,
            contentAssetCount: content.assets.length,
          } as Prisma.InputJsonValue,
        },
      });

      return popup;
    });

    return { popup: await this.toAdminPopupRow(row) };
  }

  async updatePopup(user: V1AuthUser, popupId: string, dto: UpdateAdminPopupDto) {
    const admin = await this.getMutationAdmin(user.id);
    const existing = await this.prisma.v1Popup.findUnique({ where: { id: popupId } });
    if (!existing) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Popup was not found' });
    }

    const now = new Date();
    const statusChanged = existing.status !== dto.status;
    const publishedAt = dto.status === 'published' ? existing.publishedAt ?? now : null;
    const archivedAt = dto.status === 'archived' ? existing.archivedAt ?? now : null;
    const { displayStartAt, displayEndAt } = this.parsePopupDisplayWindow(dto);
    const { targetScreens, targetPaths, linkUrl, linkLabel } = this.parsePopupTargeting(dto);
    const content = normalizeRichContent(dto.content, dto.body ?? existing.body);

    const result = await this.prisma.$transaction(async (tx) => {
      const popup = await tx.v1Popup.update({
        where: { id: popupId },
        data: {
          audience: dto.audience,
          title: dto.title.trim(),
          body: content.plainText,
          contentJson: content.document as Prisma.InputJsonValue,
          contentVersion: { increment: 1 },
          targetScreens,
          targetPaths,
          linkUrl,
          linkLabel,
          status: dto.status,
          publishedAt,
          archivedAt,
          displayStartAt,
          displayEndAt,
        },
      });

      const removedAssetUrls = await this.syncContentAssets(tx, admin.id, 'popup', popup.id, content.assets);

      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'popup.update',
          targetType: 'popup',
          targetId: popup.id,
          reason: statusChanged ? `팝업 수정 및 상태 변경: ${existing.status} -> ${dto.status}` : '팝업 수정',
          beforeJson: {
            popupId: existing.id,
            audience: existing.audience,
            status: existing.status,
            targetScreens: existing.targetScreens,
            targetPaths: existing.targetPaths,
            linkUrl: existing.linkUrl,
            linkLabel: existing.linkLabel,
            displayStartAt: existing.displayStartAt?.toISOString() ?? null,
            displayEndAt: existing.displayEndAt?.toISOString() ?? null,
          } as Prisma.InputJsonValue,
          afterJson: {
            popupId: popup.id,
            audience: popup.audience,
            status: popup.status,
            targetScreens: popup.targetScreens,
            targetPaths: popup.targetPaths,
            linkUrl: popup.linkUrl,
            linkLabel: popup.linkLabel,
            displayStartAt: popup.displayStartAt?.toISOString() ?? null,
            displayEndAt: popup.displayEndAt?.toISOString() ?? null,
            contentVersion: popup.contentVersion,
            contentAssetCount: content.assets.length,
          } as Prisma.InputJsonValue,
        },
      });

      return { popup, removedAssetUrls };
    });

    await this.removeAssetUrls(result.removedAssetUrls);
    return { popup: await this.toAdminPopupRow(result.popup) };
  }

  async deletePopup(user: V1AuthUser, popupId: string) {
    const admin = await this.getMutationAdmin(user.id);
    const existing = await this.prisma.v1Popup.findUnique({ where: { id: popupId } });
    if (!existing) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Popup was not found' });
    }
    const contentAssets = await this.prisma.v1ContentAsset.findMany({ where: { popupId }, select: { url: true } });

    await this.prisma.$transaction(async (tx) => {
      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'popup.delete',
          targetType: 'popup',
          targetId: existing.id,
          reason: '팝업 삭제',
          beforeJson: {
            popupId: existing.id,
            audience: existing.audience,
            status: existing.status,
            title: existing.title,
          } as Prisma.InputJsonValue,
          afterJson: Prisma.JsonNull,
        },
      });
      await tx.v1Popup.delete({ where: { id: popupId } });
    });

    await this.removeAssetUrls(contentAssets.map((asset) => asset.url));

    return { popupId, deleted: true };
  }

  // ─── Notice list / create ─────────────────────────────────────────────────

  async listNotices(user: V1AuthUser, query: AdminNoticeListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const searchWhere = query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' as const } },
            { body: { contains: query.q, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const statusFacetWhere: Prisma.V1NoticeWhereInput = {
      ...(query.audience ? { audience: query.audience } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...searchWhere,
    };
    const audienceFacetWhere: Prisma.V1NoticeWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...searchWhere,
    };
    const [rows, statusGroups, audienceGroups] = await Promise.all([this.prisma.v1Notice.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...statusFacetWhere,
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: limit + 1,
      ...paginationArgs(query, limit),
    }), this.prisma.v1Notice.groupBy({
      by: ['status'],
      where: statusFacetWhere,
      _count: { _all: true },
    }), this.prisma.v1Notice.groupBy({
      by: ['audience'],
      where: audienceFacetWhere,
      _count: { _all: true },
    })]);

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;
    const summary = buildListSummary(
      NOTICE_LIST_STATUSES,
      statusGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );
    // status 필터가 걸리면 그 상태의 건수가, 없으면 전체가 곧 이 목록의 총 건수다.
    // groupBy 는 status 를 제외한 같은 필터로 집계하므로 추가 쿼리 없이 정확하다.
    const total = query.status ? summary.byStatus[query.status] ?? 0 : summary.total;
    return {
      items: await Promise.all(pageItems.map((row) => this.toAdminNoticeRow(row))),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total,
        hasNext,
        nextCursor: hasNext ? (pageItems.at(-1)?.id ?? null) : null,
      }),
      summary: {
        ...summary,
        byAudience: buildCountMap(
          NOTICE_AUDIENCES,
          audienceGroups.map((group) => ({ key: group.audience, count: group._count._all })),
        ),
      },
    };
  }

  async getNotice(user: V1AuthUser, noticeId: string) {
    await this.getActiveAdmin(user.id);
    const row = await this.prisma.v1Notice.findUnique({ where: { id: noticeId } });
    if (!row) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Notice was not found' });
    }
    return { notice: await this.toAdminNoticeRow(row) };
  }

  async createNotice(user: V1AuthUser, dto: CreateAdminNoticeDto) {
    const admin = await this.getMutationAdmin(user.id);
    const now = new Date();
    const publishedAt = dto.status === 'published' ? now : null;
    const archivedAt = dto.status === 'archived' ? now : null;
    const content = normalizeRichContent(dto.content, dto.body);

    const row = await this.prisma.$transaction(async (tx) => {
      const notice = await tx.v1Notice.create({
        data: {
          audience: dto.audience,
          category: dto.category,
          title: dto.title.trim(),
          body: content.plainText,
          contentJson: content.document as Prisma.InputJsonValue,
          contentVersion: 1,
          status: dto.status,
          publishedAt,
          archivedAt,
        },
      });

      await this.syncContentAssets(tx, admin.id, 'notice', notice.id, content.assets);

      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'notice.create',
          targetType: 'notice',
          targetId: notice.id,
          reason: dto.status === 'published' ? '공지 작성 및 발행' : '공지 초안 작성',
          beforeJson: Prisma.JsonNull,
          afterJson: {
            noticeId: notice.id,
            audience: notice.audience,
            category: notice.category,
            status: notice.status,
            contentVersion: notice.contentVersion,
            contentAssetCount: content.assets.length,
          } as Prisma.InputJsonValue,
        },
      });

      return notice;
    });

    return { notice: await this.toAdminNoticeRow(row) };
  }

  async updateNotice(user: V1AuthUser, noticeId: string, dto: UpdateAdminNoticeDto) {
    const admin = await this.getMutationAdmin(user.id);
    const existing = await this.prisma.v1Notice.findUnique({ where: { id: noticeId } });
    if (!existing) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Notice was not found' });
    }

    const now = new Date();
    const statusChanged = existing.status !== dto.status;
    const publishedAt = dto.status === 'published' ? existing.publishedAt ?? now : null;
    const archivedAt = dto.status === 'archived' ? existing.archivedAt ?? now : null;
    const content = normalizeRichContent(dto.content, dto.body ?? existing.body);

    const result = await this.prisma.$transaction(async (tx) => {
      const notice = await tx.v1Notice.update({
        where: { id: noticeId },
        data: {
          audience: dto.audience,
          category: dto.category,
          title: dto.title.trim(),
          body: content.plainText,
          contentJson: content.document as Prisma.InputJsonValue,
          contentVersion: { increment: 1 },
          status: dto.status,
          publishedAt,
          archivedAt,
        },
      });

      const removedAssetUrls = await this.syncContentAssets(tx, admin.id, 'notice', notice.id, content.assets);

      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'notice.update',
          targetType: 'notice',
          targetId: notice.id,
          reason: statusChanged ? `공지 수정 및 상태 변경: ${existing.status} -> ${dto.status}` : '공지 수정',
          beforeJson: {
            noticeId: existing.id,
            audience: existing.audience,
            category: existing.category,
            status: existing.status,
          } as Prisma.InputJsonValue,
          afterJson: {
            noticeId: notice.id,
            audience: notice.audience,
            category: notice.category,
            status: notice.status,
            contentVersion: notice.contentVersion,
            contentAssetCount: content.assets.length,
          } as Prisma.InputJsonValue,
        },
      });

      return { notice, removedAssetUrls };
    });

    await this.removeAssetUrls(result.removedAssetUrls);
    return { notice: await this.toAdminNoticeRow(result.notice) };
  }

  async deleteNotice(user: V1AuthUser, noticeId: string) {
    const admin = await this.getMutationAdmin(user.id);
    const existing = await this.prisma.v1Notice.findUnique({ where: { id: noticeId } });
    if (!existing) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Notice was not found' });
    }
    const contentAssets = await this.prisma.v1ContentAsset.findMany({ where: { noticeId }, select: { url: true } });

    await this.prisma.$transaction(async (tx) => {
      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'notice.delete',
          targetType: 'notice',
          targetId: existing.id,
          reason: '공지 삭제',
          beforeJson: {
            noticeId: existing.id,
            audience: existing.audience,
            category: existing.category,
            status: existing.status,
            title: existing.title,
          } as Prisma.InputJsonValue,
          afterJson: Prisma.JsonNull,
        },
      });
      await tx.v1Notice.delete({ where: { id: noticeId } });
    });

    await this.removeAssetUrls(contentAssets.map((asset) => asset.url));

    return { noticeId, deleted: true };
  }
  // ─── Inquiry list / detail / replies ───────────────────────────────────────

  async listInquiries(user: V1AuthUser, query: AdminInquiryListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const searchWhere = query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' as const } },
            { body: { contains: query.q, mode: 'insensitive' as const } },
            { user: { email: { contains: query.q, mode: 'insensitive' as const } } },
            { user: { profile: { nickname: { contains: query.q, mode: 'insensitive' as const } } } },
            { guestEmail: { contains: query.q, mode: 'insensitive' as const } },
            { guestPhone: { contains: query.q, mode: 'insensitive' as const } },
          ],
        }
      : {};

    // 각 facet 은 "자기 자신을 뺀 나머지 필터" 로 집계한다 — 그래야 칩에 붙는 건수가
    // "이걸 고르면 몇 건이 되는지" 를 뜻한다. 새로 들어온 reportReason 도 같은 규칙을 따른다.
    const reportReasonWhere: Prisma.V1InquiryWhereInput = query.reportReason
      ? { reportReason: query.reportReason }
      : {};
    // reportedTeamId 는 칩이 없는 딥링크 필터라 "자기 facet" 이 없다 — 세 facet 모두에 건다.
    // 그래야 특정 팀 신고함으로 들어왔을 때 사유 칩 건수가 "이 팀 안에서" 의 숫자가 된다.
    const reportedTeamWhere: Prisma.V1InquiryWhereInput = query.reportedTeamId
      ? { reportedTeamId: query.reportedTeamId }
      : {};
    const statusFacetWhere: Prisma.V1InquiryWhereInput = {
      ...(query.category ? { category: query.category } : {}),
      ...reportReasonWhere,
      ...reportedTeamWhere,
      ...searchWhere,
    };
    const categoryFacetWhere: Prisma.V1InquiryWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...reportReasonWhere,
      ...reportedTeamWhere,
      ...searchWhere,
    };
    const reportReasonFacetWhere: Prisma.V1InquiryWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...reportedTeamWhere,
      ...searchWhere,
    };
    const [rows, statusGroups, categoryGroups, reportReasonGroups] = await Promise.all([this.prisma.v1Inquiry.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...statusFacetWhere,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...paginationArgs(query, limit),
      select: {
        id: true,
        category: true,
        title: true,
        status: true,
        relatedType: true,
        relatedId: true,
        reportReason: true,
        createdAt: true,
        updatedAt: true,
        closedAt: true,
        purgedAt: true,
        userId: true,
        guestEmail: true,
        guestPhone: true,
        user: { select: { email: true, profile: { select: { nickname: true, displayName: true } } } },
        _count: { select: { replies: true } },
      },
    }), this.prisma.v1Inquiry.groupBy({
      by: ['status'],
      where: statusFacetWhere,
      _count: { _all: true },
    }), this.prisma.v1Inquiry.groupBy({
      by: ['category'],
      where: categoryFacetWhere,
      _count: { _all: true },
    }), this.prisma.v1Inquiry.groupBy({
      by: ['reportReason'],
      where: reportReasonFacetWhere,
      _count: { _all: true },
    })]);

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;

    const summary = buildListSummary(
      INQUIRY_LIST_STATUSES,
      statusGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );
    // status 필터가 걸리면 그 상태의 건수가, 없으면 전체가 곧 이 목록의 총 건수다.
    // groupBy 는 status 를 제외한 같은 필터로 집계하므로 추가 쿼리 없이 정확하다.
    const total = query.status ? summary.byStatus[query.status] ?? 0 : summary.total;
    return {
      items: pageItems.map((row) => this.toAdminInquiryRow(row)),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total,
        hasNext,
        nextCursor: hasNext ? (pageItems.at(-1)?.id ?? null) : null,
      }),
      summary: {
        ...summary,
        byCategory: buildCountMap(
          INQUIRY_CATEGORIES,
          categoryGroups.map((group) => ({ key: group.category, count: group._count._all })),
        ),
        // reportReason 은 nullable 이라 groupBy 결과에 null 키(사유 미지정 신고·신고 아닌 문의)가 섞인다.
        // 사유 칩에는 실제 사유만 싣고, '전체 사유' 건수(reportReasonTotal)는 null 까지 합친다.
        byReportReason: buildCountMap(
          INQUIRY_REPORT_REASONS,
          reportReasonGroups
            .filter((group) => group.reportReason !== null)
            .map((group) => ({ key: group.reportReason as string, count: group._count._all })),
        ),
        reportReasonTotal: reportReasonGroups.reduce((sum, group) => sum + group._count._all, 0),
      },
    };
  }

  /** 사이드바 배지용 — 전체 목록을 가져오지 않고 미답변(received/reviewing) 건수만 count */
  async getPendingInquiryCount(user: V1AuthUser) {
    await this.getActiveAdmin(user.id);
    const count = await this.prisma.v1Inquiry.count({
      where: { status: { in: ['received', 'reviewing'] } },
    });
    return { count };
  }

  async getInquiry(user: V1AuthUser, inquiryId: string) {
    await this.getActiveAdmin(user.id);
    const row = await this.prisma.v1Inquiry.findUnique({
      where: { id: inquiryId },
      select: {
        id: true,
        userId: true,
        guestEmail: true,
        guestPhone: true,
        category: true,
        title: true,
        body: true,
        contact: true,
        relatedType: true,
        relatedId: true,
        reportReason: true,
        reportedTeamId: true,
        reportedTeam: { select: { id: true, name: true, status: true } },
        status: true,
        closedAt: true,
        purgedAt: true,
        createdAt: true,
        updatedAt: true,
        user: { select: { email: true, profile: { select: { nickname: true, displayName: true } } } },
        replies: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            body: true,
            adminUserId: true,
            createdAt: true,
            updatedAt: true,
            adminUser: {
              select: {
                adminRole: true,
                user: { select: { email: true, profile: { select: { nickname: true, displayName: true } } } },
              },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Inquiry was not found' });
    // 대상 팀이 없으면 집계 쿼리를 돌리지 않는다 — 신고가 아닌 문의 상세가 비용을 치를 이유가 없다.
    const reportedTeam = row.reportedTeam ? await this.buildReportedTeamSummary(row.reportedTeam) : null;
    const relatedReview = row.relatedType === 'review' && row.relatedId ? await this.buildRelatedReviewSummary(row.relatedId) : null;
    return this.toAdminInquiryDetail(row, reportedTeam, relatedReview);
  }

  /** Who wrote the reported review, so the detail can link to their admin pages. Null when the review no longer exists. */
  private async buildRelatedReviewSummary(reviewId: string) {
    const review = await this.prisma.v1PostEventReview.findUnique({
      where: { id: reviewId },
      select: {
        id: true,
        reviewerUserId: true,
        reviewerUser: { select: { email: true, profile: { select: { nickname: true, displayName: true } } } },
        reviewerTeamId: true,
        reviewerTeam: { select: { name: true } },
      },
    });
    if (!review) return null;
    return {
      reviewId: review.id,
      reviewerUser: {
        userId: review.reviewerUserId,
        name: review.reviewerUser.profile?.nickname ?? review.reviewerUser.profile?.displayName ?? review.reviewerUser.email ?? null,
      },
      reviewerTeam: review.reviewerTeamId && review.reviewerTeam ? { teamId: review.reviewerTeamId, name: review.reviewerTeam.name } : null,
    };
  }

  /**
   * 신고 누적 팀 랭킹 (GET /admin/reports/teams) — 반복 신고되는 팀을 운영자가 한눈에 보는 목록.
   * 전체 누적 건수로 순위를 매긴다. 최근 30일만으로 세우면 과거에 반복 신고된 팀이 목록에서
   * 사라진다 — 순위는 전체 누적, "최근" 컬럼만 30일 윈도우로 별도 표기한다.
   */
  async listReportedTeams(user: V1AuthUser, query: AdminReportedTeamListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const since = new Date(Date.now() - REPORT_ROLLUP_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const allGroups = await this.prisma.v1Inquiry.groupBy({
      by: ['reportedTeamId'],
      where: { category: 'report', reportedTeamId: { not: null } },
      _count: { _all: true },
      _max: { createdAt: true },
    });
    // 랭킹 정렬은 JS 에서 한다(hubInbox 와 같은 관용구) — groupBy 의 _count 기준 orderBy 는
    // 이 저장소 어디서도 쓰지 않아 안전성이 검증돼 있지 않다.
    const groups = [...allGroups].sort((a, b) => b._count._all - a._count._all).slice(0, limit);
    const teamIds = groups.map((group) => group.reportedTeamId as string);
    if (teamIds.length === 0) return { items: [], windowDays: REPORT_ROLLUP_WINDOW_DAYS };

    const [teams, recentGroups, reasonGroups] = await Promise.all([
      this.prisma.v1Team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true, status: true } }),
      this.prisma.v1Inquiry.groupBy({
        by: ['reportedTeamId'],
        where: { category: 'report', reportedTeamId: { in: teamIds }, createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.v1Inquiry.groupBy({
        by: ['reportedTeamId', 'reportReason'],
        where: { category: 'report', reportedTeamId: { in: teamIds } },
        _count: { _all: true },
      }),
    ]);

    const teamById = new Map(teams.map((team) => [team.id, team]));
    const recentById = new Map(recentGroups.map((group) => [group.reportedTeamId as string, group._count._all]));
    const topReasonById = new Map<string, string | null>();
    for (const teamId of teamIds) {
      const rows = reasonGroups
        .filter((group) => group.reportedTeamId === teamId && group.reportReason !== null)
        .sort((a, b) => b._count._all - a._count._all);
      topReasonById.set(teamId, (rows[0]?.reportReason as string | undefined) ?? null);
    }

    return {
      items: groups.map((group) => {
        const teamId = group.reportedTeamId as string;
        const team = teamById.get(teamId);
        return {
          teamId,
          name: team?.name ?? null,
          status: team?.status ?? null,
          totalCount: group._count._all,
          recentCount: recentById.get(teamId) ?? 0,
          topReason: topReasonById.get(teamId) ?? null,
          lastReportedAt: group._max.createdAt,
        };
      }),
      windowDays: REPORT_ROLLUP_WINDOW_DAYS,
    };
  }

  /**
   * 신고를 근거로 **신고자 팀 명의** 로 대상 팀을 차단한다.
   *
   * 이 조치는 운영자가 남의 팀 설정을 대신 바꾸는 것이다. 그래서 reason 에 근거를 남기고(팀
   * 설정 화면이 이 사유를 보여준다), 팀이 직접 해제할 수 있게 잠그지 않는다 — 신고한 것은 그
   * 팀이고 나중에 화해하면 풀 수 있어야 한다.
   */
  async blockReportedTeam(user: V1AuthUser, inquiryId: string) {
    const admin = await this.getMutationAdmin(user.id);

    const inquiry = await this.prisma.v1Inquiry.findUnique({
      where: { id: inquiryId },
      select: { id: true, category: true, relatedType: true, relatedId: true, reportedTeamId: true },
    });
    if (!inquiry) throw new NotFoundException({ code: 'NOT_FOUND', message: '문의를 찾을 수 없어요.' });
    if (inquiry.category !== 'report' || !inquiry.reportedTeamId) {
      throw new ConflictException({
        code: 'REPORT_TARGET_UNKNOWN',
        message: '신고 대상 팀을 알 수 없어 차단할 수 없어요.',
      });
    }

    const contact = inquiry.relatedId
      ? await this.prisma.v1TeamContact.findUnique({
          where: { id: inquiry.relatedId },
          select: { fromTeamId: true, toTeamId: true },
        })
      : null;
    if (!contact) {
      throw new ConflictException({
        code: 'REPORT_TARGET_UNKNOWN',
        message: '신고된 컨택을 찾을 수 없어 차단할 수 없어요.',
      });
    }

    // 신고자 팀 = 컨택의 두 팀 중 대상이 아닌 쪽.
    const reporterTeamId =
      contact.fromTeamId === inquiry.reportedTeamId ? contact.toTeamId : contact.fromTeamId;

    // 두 문자열을 나눈다 — **읽는 사람이 다르다.**
    // blockReason 은 차단당한 팀의 운영진이 자기 설정 화면에서 본다. 여기에 문의 UUID 를
    // 넣으면 아무 의미도 전달하지 못하면서 390 폭에서 두 줄로 접혀 해제 버튼까지 밀어낸다
    // (alpha 캡처에서 실제로 그랬다). auditReason 은 운영자가 보는 감사 로그용이라
    // 어떤 신고에서 비롯됐는지 추적할 수 있어야 한다.
    const blockReason = '운영자가 접수된 신고를 확인해 차단했어요.';
    const auditReason = `운영자 조치 (신고 ${inquiry.id})`;
    let alreadyBlocked = false;
    try {
      await this.prisma.v1TeamContactBlock.create({
        data: {
          teamId: reporterTeamId,
          blockedTeamId: inquiry.reportedTeamId,
          createdByUserId: user.id,
          reason: blockReason,
        },
      });
    } catch (error) {
      // @@unique([teamId, blockedTeamId]) — 두 번 눌러도 500 이 되면 안 된다.
      // 이 저장소엔 전역 P2002 필터가 없어 여기서 직접 잡는다.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        alreadyBlocked = true;
      } else {
        throw error;
      }
    }

    await this.writeAdminStatusLogs(admin, {
      action: 'inquiry.block_reported_team',
      targetType: 'inquiry',
      targetId: inquiry.id,
      previousStatus: alreadyBlocked ? 'blocked' : 'not_blocked',
      status: 'blocked',
      reason: auditReason,
      beforeState: { blocked: alreadyBlocked ? 'true' : 'false' },
      afterState: { blocked: 'true' },
      responseIdKey: 'inquiryId',
    });

    return { blocked: true, alreadyBlocked, teamId: reporterTeamId, blockedTeamId: inquiry.reportedTeamId };
  }

  async replyInquiry(user: V1AuthUser, inquiryId: string, dto: ReplyInquiryDto) {
    const admin = await this.getMutationAdmin(user.id);
    const body = dto.body.trim();
    if (!body) {
      throw new BadRequestException({ code: 'INVALID_INQUIRY_REPLY', message: 'Reply body is required' });
    }

    const asked = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.v1Inquiry.findUnique({ where: { id: inquiryId } });
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Inquiry was not found' });
      if (existing.purgedAt) throw inquiryPurgedError();

      await tx.v1InquiryReply.create({
        data: { inquiryId, adminUserId: admin.id, body },
      });

      // 조회 뒤에 커밋된 파기는 이 조건에서 0건이 되어 방금 쓴 답변까지 롤백된다.
      const { count } = await tx.v1Inquiry.updateMany({
        where: { id: inquiryId, purgedAt: null },
        data: { status: 'answered', closedAt: null },
      });
      if (count === 0) throw inquiryPurgedError();
      const updated = { status: 'answered' as const };

      await this.writeAdminStatusLogs(
        admin,
        {
          action: 'inquiry.reply',
          targetType: 'inquiry',
          targetId: inquiryId,
          previousStatus: existing.status,
          status: updated.status,
          reason: '문의 답변 작성',
          beforeState: { status: existing.status },
          afterState: { status: updated.status, replied: 'true' },
          responseIdKey: 'inquiryId',
        },
        tx,
      );

      return { userId: existing.userId, title: existing.title };
    });

    // 커밋 이후에만 알림을 보낸다 — 롤백된 답변으로 "답변 등록" 알림만 남는 상황을 막는다.
    // 게스트 문의(userId=null)는 계정이 없어 인앱/푸시 알림 대상이 아니다(연락처로만 회신).
    if (asked.userId) {
      void this.notifications?.emitNotification(
        asked.userId,
        'inquiry_answered',
        inquiryId,
        `"${asked.title}" 문의 답변: ${previewInquiryReply(body)}`,
      );
    }

    return this.getInquiry(user, inquiryId);
  }

  async updateInquiryReply(user: V1AuthUser, inquiryId: string, replyId: string, dto: ReplyInquiryDto) {
    const admin = await this.getMutationAdmin(user.id);
    const body = dto.body.trim();
    if (!body) {
      throw new BadRequestException({ code: 'INVALID_INQUIRY_REPLY', message: 'Reply body is required' });
    }

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.v1InquiryReply.findUnique({
        where: { id: replyId },
        include: { inquiry: { select: { purgedAt: true } } },
      });
      if (!existing || existing.inquiryId !== inquiryId) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Reply was not found' });
      }
      if (existing.inquiry.purgedAt) throw inquiryPurgedError();

      // updatedAt 조건: 조회 뒤에 파기(또는 다른 수정)가 답변을 덮었으면 0건이 되어 그 위에 되쓰지 않는다.
      const { count } = await tx.v1InquiryReply.updateMany({
        where: { id: replyId, updatedAt: existing.updatedAt },
        data: { body },
      });
      if (count === 0) {
        throw new ConflictException({ code: 'INQUIRY_REPLY_CHANGED', message: '답변이 그사이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }

      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: admin.id,
          action: 'inquiry.reply.update',
          targetType: 'inquiry_reply',
          targetId: replyId,
          reason: '문의 답변 수정',
          beforeJson: { inquiryId, replyId, bodyPreview: existing.body.slice(0, 60) } as Prisma.InputJsonValue,
          afterJson: { inquiryId, replyId, bodyPreview: body.slice(0, 60) } as Prisma.InputJsonValue,
        },
      });
    });

    return this.getInquiry(user, inquiryId);
  }

  async changeInquiryStatus(user: V1AuthUser, inquiryId: string, dto: ChangeInquiryStatusDto) {
    const admin = await this.getMutationAdmin(user.id);
    const existing = await this.prisma.v1Inquiry.findUnique({ where: { id: inquiryId } });
    if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Inquiry was not found' });
    if (existing.purgedAt) throw inquiryPurgedError();

    const result = await this.prisma.$transaction(async (tx) => {
      const row = await tx.v1Inquiry.update({
        where: { id: inquiryId },
        data: { status: dto.status, closedAt: dto.status === 'closed' ? new Date() : null },
      });

      const logs = await this.writeAdminStatusLogs(
        admin,
        {
          action: 'inquiry.status.update',
          targetType: 'inquiry',
          targetId: inquiryId,
          previousStatus: existing.status,
          status: row.status,
          reason: dto.reason?.trim() || '문의 상태 변경',
          beforeState: { status: existing.status },
          afterState: { status: row.status },
          responseIdKey: 'inquiryId',
        },
        tx,
      );

      return { row, logs };
    });

    return {
      inquiryId,
      previousStatus: existing.status,
      status: result.row.status,
      actionLogId: result.logs.actionLogId,
      statusChangeLogId: result.logs.statusChangeLogId,
    };
  }

  // ─── Team-match list ───────────────────────────────────────────────────────

  /** Sidebar badge — requested applications on matches the operator can still handle. */
  async getTeamMatchPendingApplicationCount(user: V1AuthUser) {
    await this.getActiveAdmin(user.id);
    const count = await this.prisma.v1TeamMatchApplication.count({
      where: OPERATOR_ACTIONABLE_APPLICATION_WHERE,
    });
    return { count };
  }

  async listTeamMatches(user: V1AuthUser, query: AdminTeamMatchListQueryDto) {
    await this.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    // 경기 제목이나 확정된 양 팀 이름으로 찾는다.
    // Regular leagues have both ownership relations; the category follows leagueId first.
    const kindWhere: Prisma.V1TeamMatchWhereInput = query.kind === 'league'
      ? { leagueId: { not: null } }
      : query.kind === 'tournament'
        ? { leagueId: null, tournamentId: { not: null } }
        : query.kind === 'friendly'
          ? { leagueId: null, tournamentId: null }
          : {};
    const regionIds = query.regionId ? await this.resolveRegionFilterIds(query.regionId) : null;
    const statusFacetWhere: Prisma.V1TeamMatchWhereInput = {
      ...kindWhere,
      ...(regionIds ? { regionId: { in: regionIds } } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' as const } },
              { hostTeam: { name: { contains: query.q, mode: 'insensitive' as const } } },
              { approvedApplicantTeam: { name: { contains: query.q, mode: 'insensitive' as const } } },
              {
                applications: {
                  some: {
                    status: 'approved',
                    applicantTeam: { name: { contains: query.q, mode: 'insensitive' as const } },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const sort = query.sort ?? 'created_desc';
    // The cursor is a bare row id, so the keyset position is rebuilt from that row. Prisma's own
    // cursor option cannot be used: it mis-compares rows when the sort column (startAt) is null.
    // Nested under AND because the q search already owns the top-level OR.
    // An explicit page (page 1 included) wins over a cursor sent with it, as in `paginationArgs`.
    const afterCursorWhere: Prisma.V1TeamMatchWhereInput = query.cursor && query.page === undefined
      ? { AND: [await this.teamMatchAfterCursorWhere(sort, query.cursor)] }
      : {};

    const [rows, statusGroups] = await Promise.all([this.prisma.v1TeamMatch.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...statusFacetWhere,
        ...afterCursorWhere,
      },
      orderBy: teamMatchOrderBy(sort),
      take: limit + 1,
      ...(query.page && query.page > 1 ? { skip: (query.page - 1) * limit } : {}),
      select: {
        id: true,
        title: true,
        startAt: true,
        region: { select: { id: true, name: true } },
        status: true,
        platformManaged: true,
        createdAt: true,
        hostTeamId: true,
        hostTeam: { select: { name: true } },
        approvedApplicantTeamId: true,
        approvedApplicantTeam: { select: { name: true } },
        applications: {
          where: { status: 'approved' },
          orderBy: { reviewedAt: 'asc' },
          take: 1,
          select: { applicantTeam: { select: { id: true, name: true } } },
        },
        sport: { select: { name: true } },
        // 리그전 표시(사용자 결정 3-C) -- 운영자도 목록에서 리그 경기를 바로 구분한다.
        league: { select: { id: true, title: true } },
        tournament: { select: { id: true, title: true } },
        _count: { select: { applications: { where: { status: 'requested' } } } },
      },
    }), this.prisma.v1TeamMatch.groupBy({
      by: ['status'],
      where: statusFacetWhere,
      _count: { _all: true },
    })]);

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;

    const summary = buildListSummary(
      TEAM_MATCH_LIST_STATUSES,
      statusGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );

    return {
      items: pageItems.map((row) => ({
        teamMatchId: row.id,
        title: row.title,
        hostTeamId: row.hostTeamId,
        hostTeamName: row.hostTeam?.name ?? null,
        approvedApplicantTeamId:
          row.approvedApplicantTeamId ?? row.applications[0]?.applicantTeam.id ?? null,
        approvedApplicantTeamName:
          row.approvedApplicantTeam?.name ?? row.applications[0]?.applicantTeam.name ?? null,
        league: row.league ? { leagueId: row.league.id, title: row.league.title } : null,
        tournament: row.tournament ? { tournamentId: row.tournament.id, title: row.tournament.title } : null,
        sportName: row.sport.name,
        region: row.region ? { regionId: row.region.id, name: row.region.name } : null,
        platformManaged: row.platformManaged,
        pendingApplicationCount: row._count.applications,
        startAt: row.startAt,
        status: row.status,
        createdAt: row.createdAt,
      })),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total: query.status ? summary.byStatus[query.status] ?? 0 : summary.total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
      summary,
    };
  }

  /** A selected parent region also covers its direct child regions. */
  private async resolveRegionFilterIds(regionId: string): Promise<string[]> {
    const regions = await this.prisma.v1Region.findMany({
      where: { OR: [{ id: regionId }, { parentId: regionId }] },
      select: { id: true },
    });
    return regions.map((region) => region.id);
  }

  private async teamMatchAfterCursorWhere(
    sort: AdminTeamMatchSort,
    cursorId: string,
  ): Promise<Prisma.V1TeamMatchWhereInput> {
    const anchor = await this.prisma.v1TeamMatch.findUnique({
      where: { id: cursorId },
      select: { id: true, createdAt: true, startAt: true },
    });
    if (!anchor) {
      throw new BadRequestException({ code: 'INVALID_CURSOR', message: '목록 위치를 찾을 수 없어요. 처음부터 다시 불러와 주세요.' });
    }
    if (sort === 'created_desc') {
      return {
        OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: anchor.id } },
        ],
      };
    }
    const asc = sort === 'start_asc';
    const idAfter = asc ? { gt: anchor.id } : { lt: anchor.id };
    // Rows without startAt sort last, so a null anchor only continues inside the null block.
    if (!anchor.startAt) return { startAt: null, id: idAfter };
    return {
      OR: [
        { startAt: asc ? { gt: anchor.startAt } : { lt: anchor.startAt } },
        { startAt: anchor.startAt, id: idAfter },
        { startAt: null },
      ],
    };
  }

  // ─── Admin management (owner-only) ────────────────────────────────────────

  async listAdmins(user: V1AuthUser, query: AdminListQueryDto) {
    await this.getOwnerAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

    const [rows, statusGroups] = await Promise.all([this.prisma.v1AdminUser.findMany({
      where: {
        rosterRemovedAt: null,
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: { grantedAt: 'desc' },
      take: limit + 1,
      ...paginationArgs(query, limit),
      include: {
        user: {
          select: {
            email: true,
            profile: { select: { nickname: true, displayName: true } },
          },
        },
      },
    }), this.prisma.v1AdminUser.groupBy({
      by: ['status'],
      where: { rosterRemovedAt: null },
      _count: { _all: true },
    })]);

    const pageItems = rows.slice(0, limit);
    const hasNext = rows.length > limit;

    const summary = buildListSummary(
      ADMIN_LIST_STATUSES,
      statusGroups.map((group) => ({ key: group.status, count: group._count._all })),
    );

    return {
      items: pageItems.map((row) => ({
        adminUserId: row.id,
        userId: row.userId,
        nickname: row.user.profile?.nickname ?? null,
        displayName: row.user.profile?.displayName ?? null,
        email: row.user.email ?? null,
        adminRole: row.adminRole,
        status: row.status,
        grantedByAdminUserId: row.grantedByAdminUserId ?? null,
        grantedAt: row.grantedAt,
        revokedAt: row.revokedAt ?? null,
      })),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total: query.status ? summary.byStatus[query.status] ?? 0 : summary.total,
        hasNext,
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
      }),
      summary,
    };
  }

  async grantAdmin(user: V1AuthUser, dto: GrantAdminDto) {
    const now = new Date();

    const withUser = await this.prisma.$transaction(async (tx) => {
      await this.lockActiveOwnerRows(tx);
      const actor = await this.getTransactionOwnerAdmin(tx, user.id);
      await lockUserRow(tx, dto.userId);

      const targetUser = await tx.v1User.findUnique({ where: { id: dto.userId } });
      if (!targetUser) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'User was not found' });
      }
      if (targetUser.accountStatus !== 'active') {
        throw new ConflictException({
          code: 'ADMIN_ACCOUNT_INACTIVE',
          message: 'Admin access can only be granted to an active user account',
        });
      }

      const existing = await tx.v1AdminUser.findUnique({ where: { userId: dto.userId } });
      if (existing && existing.status === 'active') {
        throw new ConflictException({ code: 'ALREADY_ADMIN', message: 'User is already an active admin' });
      }

      const row = existing
        ? await tx.v1AdminUser.update({
            where: { userId: dto.userId },
            data: {
              adminRole: dto.adminRole,
              status: 'active',
              revokedAt: null,
              rosterRemovedAt: null,
              grantedByAdminUserId: actor.userId,
              grantedAt: now,
            },
            include: {
              user: { select: { email: true, profile: { select: { nickname: true, displayName: true } } } },
            },
          })
        : await tx.v1AdminUser.create({
            data: {
              userId: dto.userId,
              adminRole: dto.adminRole,
              status: 'active',
              grantedByAdminUserId: actor.userId,
              grantedAt: now,
            },
            include: {
              user: { select: { email: true, profile: { select: { nickname: true, displayName: true } } } },
            },
          });

      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: actor.id,
          action: 'admin.grant',
          targetType: 'admin',
          targetId: dto.userId,
          reason: dto.reason,
          beforeJson: (existing
            ? { adminRole: existing.adminRole, status: existing.status }
            : null) as Prisma.InputJsonValue,
          afterJson: { adminRole: row.adminRole, status: row.status } as Prisma.InputJsonValue,
        },
      });

      return row;
    });

    return {
      adminUserId: withUser.id,
      userId: withUser.userId,
      nickname: withUser.user.profile?.nickname ?? null,
      displayName: withUser.user.profile?.displayName ?? null,
      email: withUser.user.email ?? null,
      adminRole: withUser.adminRole,
      status: withUser.status,
      grantedByAdminUserId: withUser.grantedByAdminUserId ?? null,
      grantedAt: withUser.grantedAt,
      revokedAt: withUser.revokedAt ?? null,
    };
  }

  async removeAdminFromRoster(user: V1AuthUser, targetUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockActiveOwnerRows(tx);
      const actor = await this.getTransactionOwnerAdmin(tx, user.id);
      await lockUserRow(tx, targetUserId);
      const target = await tx.v1AdminUser.findUnique({ where: { userId: targetUserId } });
      if (!target || target.rosterRemovedAt) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: '관리자 명단에서 찾을 수 없어요.' });
      }
      if (target.status !== 'revoked' || target.adminRole === 'owner') {
        throw new ConflictException({ code: 'ADMIN_ROSTER_REMOVE_DENIED', message: '권한이 회수된 운영자나 지원 담당자만 삭제할 수 있어요.' });
      }
      const removedAt = new Date();
      await tx.v1AdminUser.update({ where: { id: target.id }, data: { rosterRemovedAt: removedAt } });
      await tx.v1AdminActionLog.create({ data: {
        adminUserId: actor.id,
        action: 'admin.roster.remove',
        targetType: 'admin',
        targetId: targetUserId,
        beforeJson: { adminRole: target.adminRole, status: target.status },
        afterJson: { rosterRemovedAt: removedAt.toISOString() },
      } });
      return { userId: targetUserId };
    });
  }

  async updateAdmin(user: V1AuthUser, targetUserId: string, dto: UpdateAdminDto) {
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockActiveOwnerRows(tx);
      const actor = await this.getTransactionOwnerAdmin(tx, user.id);
      await lockUserRow(tx, targetUserId);

      if (actor.userId === targetUserId) {
        throw new ConflictException({ code: 'SELF_MODIFICATION', message: 'Cannot modify your own admin record' });
      }

      const existing = await tx.v1AdminUser.findUnique({ where: { userId: targetUserId } });
      if (!existing || existing.rosterRemovedAt) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Admin was not found' });
      }

      // The row lock above serializes every path that can remove owner access.
      const wouldLoseOwnerStatus =
        existing.adminRole === 'owner' &&
        existing.status === 'active' &&
        (dto.status === 'revoked' || (dto.adminRole !== undefined && dto.adminRole !== 'owner'));
      if (wouldLoseOwnerStatus) {
        await this.assertAnotherActiveOwner(tx, targetUserId);
      }

      if (dto.status === 'active') {
        const targetUser = await tx.v1User.findUnique({
          where: { id: targetUserId },
          select: { accountStatus: true },
        });
        if (!targetUser || targetUser.accountStatus !== 'active') {
          throw new ConflictException({
            code: 'ADMIN_ACCOUNT_INACTIVE',
            message: 'Admin access can only be activated for an active user account',
          });
        }
      }

      const updateData: Prisma.V1AdminUserUpdateInput = {};
      if (dto.adminRole !== undefined) updateData.adminRole = dto.adminRole;
      if (dto.status !== undefined) {
        updateData.status = dto.status;
        updateData.revokedAt = dto.status === 'revoked' ? now : null;
      }

      const row = await tx.v1AdminUser.update({
        where: { userId: targetUserId },
        data: updateData,
        include: {
          user: { select: { email: true, profile: { select: { nickname: true, displayName: true } } } },
        },
      });

      const action = dto.status === 'revoked' ? 'admin.revoke' : 'admin.update';
      await tx.v1AdminActionLog.create({
        data: {
          adminUserId: actor.id,
          action,
          targetType: 'admin',
          targetId: targetUserId,
          reason: dto.reason,
          beforeJson: { adminRole: existing.adminRole, status: existing.status } as Prisma.InputJsonValue,
          afterJson: { adminRole: row.adminRole, status: row.status } as Prisma.InputJsonValue,
        },
      });

      return row;
    });

    return {
      adminUserId: updated.id,
      userId: updated.userId,
      nickname: updated.user.profile?.nickname ?? null,
      displayName: updated.user.profile?.displayName ?? null,
      email: updated.user.email ?? null,
      adminRole: updated.adminRole,
      status: updated.status,
      grantedByAdminUserId: updated.grantedByAdminUserId ?? null,
      grantedAt: updated.grantedAt,
      revokedAt: updated.revokedAt ?? null,
    };
  }

  private async getOwnerAdmin(userId: string): Promise<ActiveAdmin> {
    const admin = await this.getActiveAdmin(userId);
    if (admin.adminRole !== 'owner') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Owner access is required' });
    }
    return admin;
  }

  private async getActiveAdmin(userId: string): Promise<ActiveAdmin> {
    const admin = await this.prisma.v1AdminUser.findUnique({
      where: { userId },
      select: {
        id: true,
        userId: true,
        adminRole: true,
        status: true,
        user: { select: { accountStatus: true } },
      },
    });
    if (!admin || admin.status !== 'active' || admin.user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Active admin access is required' });
    }
    return { id: admin.id, userId: admin.userId, adminRole: admin.adminRole, status: 'active' };
  }

  private async getMutationAdmin(userId: string) {
    const admin = await this.getActiveAdmin(userId);
    if (admin.adminRole === 'support') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Support admins cannot mutate status' });
    }
    return admin;
  }

  private async getTransactionMutationAdmin(tx: Prisma.TransactionClient, userId: string): Promise<ActiveAdmin> {
    const admin = await this.getTransactionActiveAdmin(tx, userId);
    if (admin.adminRole === 'support') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Support admins cannot mutate status' });
    }
    return admin;
  }

  private async getTransactionOwnerAdmin(tx: Prisma.TransactionClient, userId: string): Promise<ActiveAdmin> {
    const admin = await this.getTransactionActiveAdmin(tx, userId);
    if (admin.adminRole !== 'owner') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Owner access is required' });
    }
    return admin;
  }

  private async getTransactionActiveAdmin(tx: Prisma.TransactionClient, userId: string): Promise<ActiveAdmin> {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "v1_admin_users" WHERE "user_id" = ${userId} FOR UPDATE
    `;
    await lockUserRow(tx, userId);

    const admin = await tx.v1AdminUser.findUnique({
      where: { userId },
      select: {
        id: true,
        userId: true,
        adminRole: true,
        status: true,
        user: { select: { accountStatus: true } },
      },
    });
    if (!admin || admin.status !== 'active' || admin.user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Active admin access is required' });
    }
    return { id: admin.id, userId: admin.userId, adminRole: admin.adminRole, status: 'active' };
  }

  private async lockActiveOwnerRows(tx: Prisma.TransactionClient) {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM "v1_admin_users"
      WHERE "admin_role" = 'owner' AND "status" = 'active'
      ORDER BY id
      FOR UPDATE
    `;
  }

  private async assertAnotherActiveOwner(tx: Prisma.TransactionClient, targetUserId: string) {
    const remainingOwnerCount = await tx.v1AdminUser.count({
      where: {
        userId: { not: targetUserId },
        adminRole: 'owner',
        status: 'active',
        user: { accountStatus: 'active' },
      },
    });
    if (remainingOwnerCount === 0) {
      throw new ConflictException({
        code: 'LAST_OWNER',
        message: 'Cannot remove access from the last active owner',
      });
    }
  }

  private async writeAdminStatusLogs(
    admin: ActiveAdmin,
    input: {
      action: string;
      targetType: string;
      /** Target type of the status change row when it differs from the action log's. */
      statusLogTargetType?: string;
      targetId: string;
      previousStatus: string;
      status: string;
      reason: string;
      beforeState: Record<string, string | null>;
      afterState: Record<string, string | null>;
      responseIdKey: string;
    },
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const actionLog = await client.v1AdminActionLog.create({
      data: {
        adminUserId: admin.id,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        beforeJson: input.beforeState as Prisma.InputJsonValue,
        afterJson: input.afterState as Prisma.InputJsonValue,
      },
    });
    const statusChangeLog = await client.v1StatusChangeLog.create({
      data: {
        targetType: input.statusLogTargetType ?? input.targetType,
        targetId: input.targetId,
        fromStatus: input.previousStatus,
        toStatus: input.status,
        actorType: 'admin',
        adminUserId: admin.id,
        reason: input.reason,
      },
    });

    return {
      [input.responseIdKey]: input.targetId,
      previousStatus: input.previousStatus,
      status: input.status,
      actionLogId: actionLog.id,
      statusChangeLogId: statusChangeLog.id,
    };
  }

  private async syncContentAssets(
    tx: Prisma.TransactionClient,
    adminUserId: string,
    ownerType: 'notice' | 'popup',
    ownerId: string,
    assets: Array<{ assetId: string; url: string }>,
  ): Promise<string[]> {
    const assetIds = assets.map((asset) => asset.assetId);
    const referenced = assetIds.length
      ? await tx.v1ContentAsset.findMany({ where: { id: { in: assetIds } } })
      : [];
    if (referenced.length !== assetIds.length) {
      throw new BadRequestException({ code: 'CONTENT_ASSET_NOT_FOUND', message: '본문 이미지 중 업로드 정보를 찾을 수 없는 항목이 있어요.' });
    }

    for (const asset of referenced) {
      const requested = assets.find((candidate) => candidate.assetId === asset.id);
      const ownedByEntity = ownerType === 'notice' ? asset.noticeId === ownerId : asset.popupId === ownerId;
      const availableTemporary = asset.status === 'temporary' && !asset.noticeId && !asset.popupId && asset.uploadedByAdminUserId === adminUserId;
      if (!requested || requested.url !== asset.url) {
        throw new BadRequestException({ code: 'CONTENT_ASSET_URL_MISMATCH', message: '본문 이미지 URL이 업로드 정보와 일치하지 않아요.' });
      }
      if (!ownedByEntity && !availableTemporary) {
        throw new BadRequestException({ code: 'CONTENT_ASSET_UNAVAILABLE', message: '다른 콘텐츠가 사용 중인 이미지는 첨부할 수 없어요.' });
      }
    }

    const ownerWhere = ownerType === 'notice' ? { noticeId: ownerId } : { popupId: ownerId };
    const removed = await tx.v1ContentAsset.findMany({
      where: { ...ownerWhere, ...(assetIds.length ? { id: { notIn: assetIds } } : {}) },
      select: { id: true, url: true },
    });

    if (assetIds.length) {
      const attached = await tx.v1ContentAsset.updateMany({
        where: { id: { in: assetIds } },
        data: ownerType === 'notice'
          ? { status: 'attached', noticeId: ownerId, popupId: null, attachedAt: new Date() }
          : { status: 'attached', noticeId: null, popupId: ownerId, attachedAt: new Date() },
      });
      if (attached.count !== assetIds.length) {
        throw new BadRequestException({
          code: 'CONTENT_ASSET_UNAVAILABLE',
          message: '본문 이미지 상태가 변경됐어요. 이미지를 다시 올린 뒤 저장해 주세요.',
        });
      }
    }
    if (removed.length) {
      await tx.v1ContentAsset.deleteMany({ where: { id: { in: removed.map((asset) => asset.id) } } });
    }
    return removed.map((asset) => asset.url);
  }

  private runStaleTemporaryAssetCleanup() {
    if (this.staleAssetCleanupRun) return this.staleAssetCleanupRun;
    this.staleAssetCleanupRun = this.cleanupStaleTemporaryAssets()
      .catch((error) => {
        this.logger?.error({ err: error }, '임시 콘텐츠 이미지 정리 실패');
      })
      .finally(() => {
        this.staleAssetCleanupRun = undefined;
      });
    return this.staleAssetCleanupRun;
  }

  private async cleanupStaleTemporaryAssets() {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const candidates = await this.prisma.v1ContentAsset.findMany({
      where: { status: 'temporary', createdAt: { lt: cutoff } },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: { id: true, url: true },
    });
    if (!candidates.length) return;

    const claimedUrls: string[] = [];
    for (const candidate of candidates) {
      const deleted = await this.prisma.v1ContentAsset.deleteMany({
        where: {
          id: candidate.id,
          status: 'temporary',
          createdAt: { lt: cutoff },
          noticeId: null,
          popupId: null,
          adCampaignId: null,
        },
      });
      if (deleted.count === 1) claimedUrls.push(candidate.url);
    }
    await this.removeAssetUrls(claimedUrls);
  }

  private async removeAssetUrls(urls: string[]) {
    if (!this.uploadsService || !urls.length) return;
    const results = await Promise.allSettled(urls.map((url) => this.uploadsService!.removeStoredUrl(url)));
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        this.logger?.error({ url: urls[index], err: result.reason }, '콘텐츠 이미지 파일 정리 실패');
      }
    });
  }

  private parsePopupDisplayWindow(dto: CreateAdminPopupDto) {
    const displayStartAt = dto.displayStartAt ? new Date(dto.displayStartAt) : null;
    const displayEndAt = dto.displayEndAt ? new Date(dto.displayEndAt) : null;
    if (displayStartAt && displayEndAt && displayEndAt <= displayStartAt) {
      throw new BadRequestException({
        code: 'INVALID_DISPLAY_WINDOW',
        message: 'Popup display end must be later than display start',
      });
    }
    return { displayStartAt, displayEndAt };
  }

  private parsePopupTargeting(dto: CreateAdminPopupDto) {
    const targetScreens = [...new Set(dto.targetScreens)];
    const targetPaths = [...new Set((dto.targetPaths ?? []).map((path) => path.trim()))];
    if (targetScreens.length === 0 && targetPaths.length === 0) {
      throw new BadRequestException({
        code: 'POPUP_TARGET_REQUIRED',
        message: 'At least one popup target screen or exact path is required',
      });
    }
    if (targetPaths.some((path) => !isSafePopupTargetPath(path))) {
      throw new BadRequestException({
        code: 'INVALID_POPUP_TARGET_PATH',
        message: 'Popup target paths must be safe exact internal paths',
      });
    }

    const linkUrl = dto.linkUrl?.trim() || null;
    const linkLabel = dto.linkLabel?.trim() || null;
    if (linkUrl && !isSafePopupLink(linkUrl)) {
      throw new BadRequestException({
        code: 'INVALID_POPUP_LINK',
        message: 'Popup links must be root-relative paths or HTTPS URLs',
      });
    }
    if (linkLabel && !linkUrl) {
      throw new BadRequestException({
        code: 'INVALID_POPUP_LINK',
        message: 'Popup link label requires a link URL',
      });
    }

    return { targetScreens, targetPaths, linkUrl, linkLabel };
  }

  private async toAdminPopupRow(row: {
    id: string;
    audience: string;
    title: string;
    body: string;
    contentJson: Prisma.JsonValue | null;
    contentVersion: number;
    targetScreens: string[];
    targetPaths?: string[];
    linkUrl: string | null;
    linkLabel: string | null;
    status: string;
    publishedAt: Date | null;
    archivedAt: Date | null;
    displayStartAt: Date | null;
    displayEndAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      popupId: row.id,
      audience: row.audience,
      title: row.title,
      body: row.body,
      content: await withImageDimensions(row.contentJson, readUploadImageDimensions),
      contentVersion: row.contentVersion,
      targetScreens: row.targetScreens,
      targetPaths: row.targetPaths ?? [],
      linkUrl: row.linkUrl,
      linkLabel: row.linkLabel,
      status: row.status,
      publishedAt: row.publishedAt,
      archivedAt: row.archivedAt,
      displayStartAt: row.displayStartAt,
      displayEndAt: row.displayEndAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async toAdminNoticeRow(row: {
    id: string;
    audience: string;
    category: string;
    title: string;
    body: string;
    contentJson: Prisma.JsonValue | null;
    contentVersion: number;
    status: string;
    publishedAt: Date | null;
    archivedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      noticeId: row.id,
      audience: row.audience,
      category: row.category,
      title: row.title,
      body: row.body,
      content: await withImageDimensions(row.contentJson, readUploadImageDimensions),
      contentVersion: row.contentVersion,
      status: row.status,
      publishedAt: row.publishedAt,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
  private toAdminInquiryRow(row: {
    id: string;
    userId: string | null;
    guestEmail: string | null;
    guestPhone: string | null;
    category: string;
    title: string;
    status: string;
    relatedType: string | null;
    relatedId: string | null;
    reportReason: string | null;
    createdAt: Date;
    updatedAt: Date;
    closedAt: Date | null;
    purgedAt: Date | null;
    user: { email: string | null; profile: { nickname: string | null; displayName: string | null } | null } | null;
    _count: { replies: number };
  }) {
    return {
      inquiryId: row.id,
      userId: row.userId,
      isGuest: !row.userId,
      requesterName: row.user?.profile?.nickname ?? row.user?.profile?.displayName ?? null,
      requesterEmail: row.user?.email ?? row.guestEmail ?? null,
      guestEmail: row.guestEmail,
      guestPhone: row.guestPhone,
      category: row.category,
      title: row.title,
      status: row.status,
      relatedType: row.relatedType,
      relatedId: row.relatedId,
      reportReason: row.reportReason,
      replyCount: row._count.replies,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      closedAt: row.closedAt,
      purgedAt: row.purgedAt,
    };
  }

  private toAdminInquiryDetail(row: {
    id: string;
    userId: string | null;
    guestEmail: string | null;
    guestPhone: string | null;
    category: string;
    title: string;
    body: string;
    contact: string | null;
    relatedType: string | null;
    relatedId: string | null;
    reportReason: string | null;
    status: string;
    closedAt: Date | null;
    purgedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    user: { email: string | null; profile: { nickname: string | null; displayName: string | null } | null } | null;
    replies: Array<{
      id: string;
      body: string;
      adminUserId: string | null;
      createdAt: Date;
      updatedAt: Date;
      adminUser: {
        adminRole: string;
        user: { email: string | null; profile: { nickname: string | null; displayName: string | null } | null };
      } | null;
    }>;
  }, reportedTeam: {
    teamId: string;
    name: string;
    status: string;
    windowDays: number;
    recentReportCount: number;
    reasonBreakdown: Record<string, number>;
  } | null, relatedReview: {
    reviewId: string;
    reviewerUser: { userId: string; name: string | null };
    reviewerTeam: { teamId: string; name: string } | null;
  } | null) {
    return {
      ...this.toAdminInquiryRow({
        id: row.id,
        userId: row.userId,
        guestEmail: row.guestEmail,
        guestPhone: row.guestPhone,
        category: row.category,
        title: row.title,
        status: row.status,
        relatedType: row.relatedType,
        relatedId: row.relatedId,
        reportReason: row.reportReason,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        closedAt: row.closedAt,
        purgedAt: row.purgedAt,
        user: row.user,
        _count: { replies: row.replies.length },
      }),
      body: row.body,
      contact: row.contact,
      replies: row.replies.map((reply) => ({
        replyId: reply.id,
        adminUserId: reply.adminUserId,
        adminName:
          reply.adminUser?.user.profile?.nickname ??
          reply.adminUser?.user.profile?.displayName ??
          reply.adminUser?.user.email ??
          null,
        adminRole: reply.adminUser?.adminRole ?? null,
        body: reply.body,
        createdAt: reply.createdAt,
        updatedAt: reply.updatedAt,
      })),
      reportedTeam,
      relatedReview,
    };
  }

  /** 신고 대상 팀의 최근 30일 누적. 조치를 판단하는 자리(문의 상세)에 맥락을 놓는 것이 목적이다. */
  private async buildReportedTeamSummary(team: { id: string; name: string; status: string }) {
    const since = new Date(Date.now() - REPORT_ROLLUP_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const where: Prisma.V1InquiryWhereInput = {
      reportedTeamId: team.id,
      category: 'report',
      createdAt: { gte: since },
    };
    const [recentReportCount, reasonGroups] = await Promise.all([
      this.prisma.v1Inquiry.count({ where }),
      this.prisma.v1Inquiry.groupBy({ by: ['reportReason'], where, _count: { _all: true } }),
    ]);
    return {
      teamId: team.id,
      name: team.name,
      status: team.status,
      windowDays: REPORT_ROLLUP_WINDOW_DAYS,
      recentReportCount,
      reasonBreakdown: Object.fromEntries(
        reasonGroups
          .filter((group) => group.reportReason !== null)
          .map((group) => [group.reportReason as string, group._count._all]),
      ),
    };
  }
}

function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function normalizeProfileGender(value: string | null | undefined): 'male' | 'female' | null {
  return value === 'male' || value === 'female' ? value : null;
}

function getCapabilities(role: ActiveAdmin['adminRole']) {
  if (role === 'owner') return ['overview:read', 'status:write', 'logs:read', 'admin:owner'];
  if (role === 'ops') return ['overview:read', 'status:write', 'logs:read'];
  return ['overview:read', 'logs:read'];
}

/**
 * 문의 답변 알림 본문에 넣을 답변 미리보기. 알림 본문은 인앱 목록·상세 시트와
 * 웹 푸시 payload에 그대로 실리므로, 줄바꿈을 공백으로 접고 길이를 제한한다.
 */
/** 파기한 문의에 답변·상태를 새로 쓰면 그 내용은 다시 파기할 경로가 없다. */
function inquiryPurgedError() {
  return new ConflictException({ code: 'INQUIRY_PURGED', message: '개인정보를 파기한 문의라 답변이나 상태를 바꿀 수 없어요.' });
}

const INQUIRY_REPLY_PREVIEW_LIMIT = 160;

function previewInquiryReply(body: string): string {
  const flattened = body.replace(/\s+/g, ' ').trim();
  if (flattened.length <= INQUIRY_REPLY_PREVIEW_LIMIT) return flattened;
  return `${flattened.slice(0, INQUIRY_REPLY_PREVIEW_LIMIT)}…`;
}
