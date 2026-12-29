import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  V1Team,
  V1TeamJoinApplication,
  V1TeamMembership,
  V1TeamMembershipRole,
} from '@prisma/client';
import { normalizeEmail } from '../auth/normalize-email';
import { V1AuthUser } from '../auth/v1-auth-user';
import { ChatService, type ChatSystemLine } from '../chat/chat.service';
import { MEMBERSHIP_SETTINGS_CLEARED } from '../chat/chat-participant-settings';
import { NotificationsService, notificationPersonName } from '../notifications/notifications.service';
import { toSportFacets, totalFromSportFacets } from '../common/pagination/list-facets';
import { isInPreferredRegion, PREFERRED_REGION_SELECT } from '../common/region/preferred-region';
import { PrismaService } from '../prisma/prisma.service';
import { contactRecruitingWhere } from '../team-matches/contact-recruiting';
import { assertCreatorProfileComplete } from '../profile/creator-profile.guard';
import { RevealedTeamTrust, computeRevealedTeamTrustBatch } from '../reviews/team-trust-aggregation';
import { SPORT_LEVEL_CODES, formatLevelRange, parseLevelCodes, resolveSportLevelRange } from '../sports/level-range';
import { enqueueRosterResync, teamMembersTargets } from '../games/roster/roster-resync-events';
import { removeUserFromActiveRosters } from '../tournaments/roster-cleanup';
import { releaseDepartedAttendance } from '../team-schedules/attendance-write';
import {
  ChangeTeamMembershipJerseyDto,
  ChangeTeamMembershipRoleDto,
  LeaveTeamDto,
  MutateTeamDto,
  RemoveTeamMembershipDto,
  TeamMembersQueryDto,
  UpdateTeamDto,
} from './dto/mutate-team.dto';
import { CreateTeamInvitationDto, CreateTeamInvitationsBatchDto } from './dto/create-team-invitation.dto';
import type { TeamNameAvailabilityQueryDto } from './dto/teams-query.dto';
import { assertTeamNameAvailable, hasTeamWithSameName, isSameTeamName } from './team-name';
import {
  ApproveTeamJoinApplicationDto,
  CreateTeamJoinApplicationDto,
  ListTeamJoinApplicationsQueryDto,
  RejectTeamJoinApplicationDto,
  WithdrawTeamJoinApplicationDto,
} from './dto/team-join-application.dto';
import { MyTeamsQueryDto, TeamsQueryDto } from './dto/teams-query.dto';
import { buildDissolutionInfo, loadTeamArchivedBy } from './team-dissolution';
import { recruitmentSummary } from './team-recruitment';
import { publicTeamWhere } from './team-public-where';
import { placeColumnsFromFields, toPlaceView } from '../places/place-snapshot';
import { countRecentPlayedByTeam, recentThreeMonthsSince } from '../games/public-records/team-record-public-sql';

/**
 * 정원 마감 안내 문구.
 * join-eligibility의 message는 프론트에서 CTA 버튼 라벨로 그대로 렌더되므로
 * 사용자 노출 문구는 반드시 한국어 해요체를 유지한다.
 */
const TEAM_FULL_MESSAGE = '정원이 다 찬 팀이에요.';

/**
 * 신청자 본인 가입 신청 목록의 **그룹(승인 대기 / 처리 완료)별** 상한.
 *
 * 두 그룹을 각각 이 값까지 조회해 합치므로 응답 items는 최대 2배가 될 수 있다.
 * 합쳐서 한 번 더 자르지 않는 이유: 승인 대기 건은 사용자가 "지금 기다리는 중"인
 * 항목이라 처리 완료 건에 밀려 잘리면 안 된다. 팀당 신청은 1건으로 유니크하므로
 * (`@@unique([teamId, applicantUserId])`) 실사용에서 상한에 닿는 경우는 드물다.
 */
const MY_JOIN_APPLICATIONS_GROUP_LIMIT = 20;

/** 초대 탭 '지난 초대' — 최근 30일에 끝난 초대만, 최대 50건. */
const PAST_INVITATION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const PAST_INVITATION_LIMIT = 50;

type TeamWithRelations = V1Team & {
  sport: { id: string; name: string; code: string };
  region: { id: string; name: string; parent: { name: string } | null } | null;
  profile: {
    logoUrl: string | null;
    coverImageUrl: string | null;
    description: string | null;
    activityNote: string | null;
    activityDays: string[];
    activityFrequency: string | null;
    activityTimeSlots: string[];
    activityTypes: string[];
    skillNote: string | null;
    minSportLevel: { id: string; code: string; name: string; sortOrder: number; sportId: string } | null;
    maxSportLevel: { id: string; code: string; name: string; sortOrder: number; sportId: string } | null;
    genderRule: string | null;
    placeName: string | null;
    placeAddress: string | null;
    placeLatitude: number | null;
    placeLongitude: number | null;
    placeProvider: string | null;
    placeProviderId: string | null;
    memberGoalCount: number | null;
  } | null;
  memberships: Array<
    V1TeamMembership & {
      user: { profile: { nickname: string; displayName: string | null; profileImageUrl: string | null } | null };
    }
  >;
  joinApplications: V1TeamJoinApplication[];
  trustScore: { trustState: 'verified' | 'estimated' | 'sample' | 'none'; mannerScore: Prisma.Decimal | null; matchCount: number } | null;
  ownerUser: {
    id: string;
    profile: { nickname: string; displayName: string | null; profileImageUrl: string | null } | null;
  };
  /** 팀원 모집 행. teamInclude 가 싣는다 — 다른 경로에서 만든 팀 객체에는 없을 수 있다. */
  recruitment?: { positions: string[]; ageGroups: string[]; gender: string | null; message: string | null; startedAt: Date; endsAt: Date; closedAt: Date | null } | null;
};

/** Team list rows: the viewer's own membership only (see teamListInclude). */
type TeamListRow = Omit<TeamWithRelations, 'memberships'> & {
  memberships?: Array<Pick<V1TeamMembership, 'id' | 'userId' | 'role' | 'status'>>;
};

/** What a team-chat leave leaves to do once its transaction commits. */
type TeamChatLeft = { line: ChatSystemLine; userId: string; readNotifications: number };

/** 여러 명 초대의 항목별 결과. 'ambiguous' 는 같은 닉네임이 여럿이라 고를 수 없을 때(이메일로 다시 적게 한다). */
export type TeamInvitationBatchResult = {
  recipient: string;
  status: 'invited' | 'already_invited' | 'already_member' | 'not_found' | 'ambiguous' | 'duplicate';
  invitationId: string | null;
};

type TeamCapacityLike = {
  memberCount: number;
  profile?: { memberGoalCount: number | null } | null;
};

@Injectable()
export class TeamsService {
  private readonly logger = new Logger(TeamsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly chat: ChatService,
  ) {}

  async list(user: V1AuthUser | null, query: TeamsQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const where = this.teamListWhere(query);
    const withFacets = query.includeFacets === true && !query.cursor;
    const [teams, sportRows] = await Promise.all([
      query.sort === 'activity'
        ? this.listByActivity(user, where, limit, query.cursor, query.preferRegionId)
        : this.prisma.v1Team.findMany({
            where,
            include: this.teamListInclude(user),
            orderBy: getTeamOrderBy(query.sort),
            take: limit + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
          }),
      // 건수는 includeFacets 를 요청한 첫 페이지에만 싣는다. 종목 건수는 종목 필터만 뺀 where 로 세고, 전체 건수는 거기서 얻는다.
      withFacets
        ? this.prisma.v1Team.groupBy({
            by: ['sportId'],
            where: this.teamListWhere({ ...query, sportId: undefined }),
            _count: { _all: true },
          })
        : Promise.resolve(null),
    ]);
    const sports = sportRows ? toSportFacets(sportRows) : null;

    const pageItems = teams.slice(0, limit);
    const hasNext = teams.length > limit;

    // 캐시(V1TeamTrustScore)는 리뷰 reveal 시점(상호제출 또는 72시간 경과)에 즉시 갱신되지 않을 수 있으므로,
    // 이 페이지에 담긴 팀들의 trustState/mannerScore만 배치 1회로 live 재계산해 덮어쓴다(N+1 방지).
    // matchCount는 이번 스코프 밖이라 기존 캐시값을 그대로 둔다.
    const pageTeamIds = pageItems.map((team) => team.id);
    // 카드의 '최근 3개월 N경기' — 팀 전적과 같은 공개·공식 경기 기준으로 이 페이지 팀들만 쿼리 1번에 센다.
    const [liveTrustByTeam, recentPlayedByTeam] = await Promise.all([
      computeRevealedTeamTrustBatch(this.prisma, pageTeamIds),
      countRecentPlayedByTeam(this.prisma, pageTeamIds, recentThreeMonthsSince(new Date())),
    ]);

    return {
      items: pageItems.map((team) => this.toListItem(team, user, liveTrustByTeam.get(team.id), recentPlayedByTeam.get(team.id) ?? 0)),
      pageInfo: {
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
        hasNext,
        ...(sports ? { totalCount: totalFromSportFacets(sports, query.sportId) } : {}),
      },
      ...(sports ? { facets: { sports } } : {}),
    };
  }

  /**
   * 팀원 모집 목록(TeamRecruitmentService)이 순서를 정한 팀 id 들을 팀 목록과 같은 항목 모양으로 돌려준다. 순서는 받은 대로다.
   * 그 사이 보관·삭제된 팀은 빠진다.
   */
  async listItemsInOrder(user: V1AuthUser | null, teamIds: readonly string[]) {
    if (teamIds.length === 0) return [];
    const rows = await this.prisma.v1Team.findMany({
      where: { id: { in: [...teamIds] }, status: 'active', deletedAt: null },
      include: this.teamListInclude(user),
    });
    const [liveTrustByTeam, recentPlayedByTeam] = await Promise.all([
      computeRevealedTeamTrustBatch(this.prisma, rows.map((row) => row.id)),
      countRecentPlayedByTeam(this.prisma, rows.map((row) => row.id), recentThreeMonthsSince(new Date())),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return teamIds.flatMap((id) => {
      const team = byId.get(id);
      return team ? [this.toListItem(team, user, liveTrustByTeam.get(id), recentPlayedByTeam.get(id) ?? 0)] : [];
    });
  }

  /** 팀별 활동량 — 취소·삭제되지 않은 팀 매치를 호스트로 올린 횟수. 모집 목록(team-recruitment.service)도 같은 기준을 쓴다. */
  async hostedMatchCounts(where: Prisma.V1TeamWhereInput): Promise<Map<string, number>> {
    const hosted = await this.prisma.v1TeamMatch.groupBy({
      by: ['hostTeamId'],
      where: { deletedAt: null, status: { not: 'cancelled' }, hostTeam: where },
      _count: { _all: true },
    });
    return new Map(hosted.flatMap((row) => (row.hostTeamId ? [[row.hostTeamId, row._count._all] as const] : [])));
  }

  /**
   * 활동 많은순 — 취소·삭제되지 않은 팀 매치를 호스트로 올린 횟수. Prisma 는 관계 개수 정렬에 조건을 걸 수 없어서
   * 조건에 맞는 팀의 순서를 먼저 정하고(내 지역 팀 먼저 → 횟수 → 최근 등록 → id, 커서가 흔들리지 않게 항상 같은 순서), 그 순서로 한 페이지만 읽는다.
   * `preferRegionId` 가 있으면 그 지역(시/도면 하위 구/군 포함)의 팀이 전체 활동 순위와 무관하게 앞 무리가 되고, 두 무리 안에서는 각각 활동순이다.
   * ponytail: 조건에 맞는 팀 전체의 id 를 메모리에서 정렬한다. 팀이 수만 개를 넘으면 SQL 집계 정렬로 바꾼다.
   */
  private async listByActivity(
    user: V1AuthUser | null,
    where: Prisma.V1TeamWhereInput,
    limit: number,
    cursor: string | undefined,
    preferRegionId?: string,
  ) {
    const [teams, counts] = await Promise.all([
      this.prisma.v1Team.findMany({ where, select: { id: true, createdAt: true, ...PREFERRED_REGION_SELECT } }),
      this.hostedMatchCounts(where),
    ]);
    // 팀의 지역은 실제로는 구/군 단위라, 시/도를 고르면 그 하위 구/군도 같은 지역이다(common/region/preferred-region.ts — 매치·대회 목록도 같은 판정).
    const ordered = teams
      .sort((a, b) =>
        Number(isInPreferredRegion(b, preferRegionId)) - Number(isInPreferredRegion(a, preferRegionId))
        || (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)
        || b.createdAt.getTime() - a.createdAt.getTime()
        || (a.id < b.id ? 1 : -1))
      .map((team) => team.id);
    const start = cursor ? ordered.indexOf(cursor) + 1 || ordered.length : 0;
    const pageIds = ordered.slice(start, start + limit + 1);
    const rows = await this.prisma.v1Team.findMany({ where: { id: { in: pageIds } }, include: this.teamListInclude(user) });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return pageIds.flatMap((id) => byId.get(id) ?? []);
  }

  async detail(user: V1AuthUser | null, teamId: string) {
    const team = await this.getPublicTeam(teamId, user, { includeDissolved: true });
    // 해체된 팀은 지난 경기의 팀 링크가 끊기지 않도록 읽기 전용으로 보여 준다. 누구에게나
    // 비회원 viewer 를 주어 기존 운영 화면(수정·멤버 관리·컨택)이 전부 닫히게 하고, 팀장에게만
    // 누가 보관했는지와 복구 가능 여부를 dissolution 으로 알린다.
    const dissolved = team.status === 'archived';
    const actualViewer = this.getViewer(team, user);
    const viewerIsOwner = actualViewer.role === 'owner';
    const viewer = dissolved ? dissolvedTeamViewer() : actualViewer;
    const archivedBy = dissolved && viewerIsOwner ? (await loadTeamArchivedBy(this.prisma, [team.id]))(team.id) : null;
    const canViewMembers = !dissolved && this.canViewMembers(team, viewer);
    // 팀 상세 상단의 '최근 3개월 N경기' — 목록 카드와 같은 함수·같은 기준(공개·공식 경기)으로 센다.
    const [canSendContact, recentPlayedByTeam] = await Promise.all([
      dissolved ? Promise.resolve(undefined) : this.canSendContactTo(user, team, viewer),
      countRecentPlayedByTeam(this.prisma, [team.id], recentThreeMonthsSince(new Date())),
    ]);
    // 팀원 모집 띠의 "N명 지원" — 이번 모집을 시작한 뒤 들어온 가입 신청(대기·승인)의 수. 숫자만 내려가고 신청자는 드러나지 않는다.
    const recruitment = recruitmentSummary(team.recruitment, team, new Date());
    const applicantCount = recruitment
      ? await this.prisma.v1TeamJoinApplication.count({
          where: { teamId: team.id, status: { in: ['requested', 'approved'] }, createdAt: { gte: new Date(recruitment.startedAt) } },
        })
      : 0;

    return {
      id: team.id,
      teamId: team.id,
      name: team.name,
      status: team.status,
      visibility: 'public',
      sportName: team.sport.name,
      sport: { sportId: team.sport.id, name: team.sport.name, code: team.sport.code },
      regionName: formatRegionDisplayName(team.region),
      region: team.region ? { regionId: team.region.id, name: team.region.name, parentName: team.region.parent?.name ?? null } : null,
      joinPolicy: team.joinPolicy,
      // 컨택 수신 정책. 팀 컨택 설정 화면이 "현재 정책이 선택된 상태로" 렌더하려면 현재 값을
      // 읽을 GET 경로가 필요한데, PATCH teams/:teamId/contact-policy 는 { id, contactPolicy }
      // 만 반환하고 팀 상세를 되돌려주지 않는다(team-contacts.service.ts 의 updateContactPolicy).
      //
      // **운영진에게만 노출한다.** 이 값을 공개하면 스펙 §8 의 핵심 성질이 깨진다 — 컨택 거절은
      // 차단당함 / closed / recruiting_only 세 사유가 발신자 입장에서 구분되지 않아야 하는데,
      // 상대 팀 정책이 'open' 인 것이 보이는 상태에서 TEAM_CONTACT_NOT_ACCEPTING 을 받으면
      // "우리가 차단당했다" 가 곧바로 역산된다. 설정 화면은 owner/manager 전용이므로
      // 운영진 한정 노출로 화면 요구사항은 그대로 충족된다.
      contactPolicy:
        viewer.role === 'owner' || viewer.role === 'manager' ? team.contactPolicy : undefined,
      // 컨택 보내기 버튼용 합산값 — 차단 / closed / 모집 중 아님을 한 값으로 합쳐 사유를 드러내지 않는다.
      canSendContact,
      trustState: team.trustScore?.trustState ?? 'none',
      version: team.updatedAt.toISOString(),
      profile: {
        logoUrl: team.profile?.logoUrl ?? null,
        coverImageUrl: team.profile?.coverImageUrl ?? null,
        introduction: team.profile?.description ?? null,
        activityAreaText: team.profile?.activityNote ?? null,
        activityDays: team.profile?.activityDays ?? [],
        activityFrequency: team.profile?.activityFrequency ?? null,
        activityTimeSlots: team.profile?.activityTimeSlots ?? [],
        activityTypes: team.profile?.activityTypes ?? [],
        activityMemo: team.profile?.activityNote ?? null,
        activitySummary: formatTeamActivitySummary(team.profile),
        skillLevelText: team.profile?.skillNote ?? null,
        levelLabel: formatLevelRange(team.profile?.minSportLevel, team.profile?.maxSportLevel, team.profile?.skillNote),
        minLevel: team.profile?.minSportLevel ? { code: team.profile.minSportLevel.code, name: team.profile.minSportLevel.name } : null,
        maxLevel: team.profile?.maxSportLevel ? { code: team.profile.maxSportLevel.code, name: team.profile.maxSportLevel.name } : null,
        // 저장값이 없으면 `null` 그대로 — 신청 자격 판정(`findTeamGenderBlocker`)은 원본 값을 읽어 비어 있으면 "미설정"으로 막는다.
        // 예전엔 여기서 '성별 무관'으로 꾸며 내려서 화면은 "무관"인데 서버는 "미설정"이라 신청이 거절됐다.
        genderRule: team.profile?.genderRule ?? null,
        joinPolicy: team.joinPolicy,
        memberGoalCount: team.profile?.memberGoalCount ?? null,
        membershipFee: team.profile?.membershipFee ?? null,
        homePlace: team.profile ? toPlaceView(team.profile) : null,
      },
      owner: {
        userId: team.ownerUser.id,
        displayName: team.ownerUser.profile?.nickname ?? team.ownerUser.profile?.displayName ?? '팀장',
        profileImageUrl: team.ownerUser.profile?.profileImageUrl ?? null,
      },
      membersVisibilityEnabled: team.membersVisible,
      recordsVisibilityEnabled: team.recordsVisible,
      canViewMembers,
      // teamInclude()의 memberships where절은 로그인 사용자의 viewer.role/joinState 계산을 위해
      // "status: active OR userId: 현재 사용자"로 본인의 비활성(탈퇴·추방) 멤버십도 함께 내려준다.
      // 그 행이 role asc/joinedAt asc 정렬에서 앞쪽에 오면 미리보기에 섞여 "이미 나간 멤버"가
      // 현재 멤버처럼 보이거나(프로필 프로필도 삭제돼 링크가 깨진 상태로) 노출될 수 있어
      // active 멤버십만 미리보기 후보로 남긴다.
      membersPreview: canViewMembers
        ? team.memberships
            .filter((membership) => membership.status === 'active')
            .slice(0, 8)
            .map((membership) => ({
              membershipId: membership.id,
              userId: membership.userId,
              displayName: membership.user.profile?.nickname ?? membership.user.profile?.displayName ?? '멤버',
              role: membership.role,
            }))
        : [],
      memberCount: team.memberCount,
      managerCount: team.managerCount,
      recentMatchCount: recentPlayedByTeam.get(team.id) ?? 0,
      // 팀 상세 상단 '신생팀' 배지 — 만든 지 3개월이 안 됐는지는 화면이 이 값으로 판단한다.
      createdAt: team.createdAt.toISOString(),
      // 팀원 모집 띠(방문자·팀원). 모집 중이 아니면 null — 해체된 팀은 늘 null 이다.
      recruitment: recruitment ? { ...recruitment, applicantCount } : null,
      trust: {
        trustState: team.trustScore?.trustState ?? 'none',
        score: team.trustScore?.mannerScore ? Number(team.trustScore.mannerScore) : null,
      },
      viewer,
      dissolution: dissolved ? buildDissolutionInfo(team.deletedAt, archivedBy, viewerIsOwner, new Date()) : null,
    };
  }

  async joinEligibility(user: V1AuthUser, teamId: string) {
    const team = await this.getPublicTeam(teamId, user);
    const viewer = this.getViewer(team, user);
    const reasonCode = getJoinReason(team, viewer, user);

    const application = team.joinApplications[0] ?? null;

    return {
      teamId: team.id,
      eligible: reasonCode === 'OK',
      reasonCode,
      message: getJoinReasonMessage(reasonCode),
      joinPolicy: team.joinPolicy,
      viewerRole: viewer.role,
      joinState: viewer.joinState,
      applicationId: application?.id ?? null,
      // 승인 대기 안내에 "언제 신청했는지"를 표시하기 위한 값.
      // joinApplications는 상태 무관 최신 1건이므로 실제 대기 중일 때만 내려준다.
      requestedAt: viewer.joinState === 'requested' ? (application?.createdAt ?? null) : null,
      requiresApproval: true,
      immediateJoinSupported: false,
    };
  }

  async create(user: V1AuthUser, dto: MutateTeamDto) {
    this.assertActiveAccount(user);
    await assertCreatorProfileComplete(this.prisma, user.id);
    await this.validateMasterRefs(dto.sportId, dto.regionId);

    const result = await this.prisma.$transaction(async (tx) => {
      await assertTeamNameAvailable(tx, { name: dto.name, sportId: dto.sportId, regionId: dto.regionId });
      const levelRange = await resolveSportLevelRange(tx, dto.sportId, dto.minLevelCode, dto.maxLevelCode);
      const team = await tx.v1Team.create({
        data: {
          ownerUserId: user.id,
          sportId: dto.sportId,
          regionId: dto.regionId,
          name: dto.name,
          status: 'active',
          joinPolicy: dto.joinPolicy,
          memberCount: 1,
          managerCount: 0,
          membersVisible: true,
          profile: {
            create: {
              logoUrl: dto.logoUrl ?? null,
              coverImageUrl: dto.coverImageUrl ?? null,
              description: dto.introduction ?? null,
              activityNote: dto.activityMemo ?? dto.activityAreaText ?? null,
              activityDays: dto.activityDays ?? [],
              activityFrequency: dto.activityFrequency ?? null,
              activityTimeSlots: dto.activityTimeSlots ?? [],
              activityTypes: dto.activityTypes ?? [],
              skillNote: dto.skillLevelText ?? null,
              minSportLevelId: levelRange.minSportLevelId,
              maxSportLevelId: levelRange.maxSportLevelId,
              genderRule: dto.genderRule ?? null,
              memberGoalCount: dto.memberGoalCount ?? null,
              membershipFee: dto.membershipFee ?? null,
              ...placeColumnsFromFields(dto),
            },
          },
        },
      });

      const membership = await tx.v1TeamMembership.create({
        data: {
          teamId: team.id,
          userId: user.id,
          role: 'owner',
          status: 'active',
          joinedAt: new Date(),
        },
      });

      await tx.v1StatusChangeLog.createMany({
        data: [
          {
            targetType: 'team',
            targetId: team.id,
            fromStatus: null,
            toStatus: 'active',
            actorType: 'user',
            actorUserId: user.id,
            reason: 'team_created',
          },
          {
            targetType: 'team_membership',
            targetId: membership.id,
            fromStatus: null,
            toStatus: 'owner',
            actorType: 'user',
            actorUserId: user.id,
            reason: 'owner_membership_created',
          },
        ],
      });
      const { joinedLine } = await this.ensureTeamChatParticipant(tx, team.id, user.id, user.id, true, 'team_created_owner_joined');

      return { team, membership, joinedLine };
    });
    if (result.joinedLine) void this.chat.deliverSystemLine(result.joinedLine);

    return {
      teamId: result.team.id,
      membershipId: result.membership.id,
      role: result.membership.role,
      status: result.team.status,
      detailRoute: `/teams/${result.team.id}`,
      manageRoute: `/teams/${result.team.id}/members`,
    };
  }

  async update(user: V1AuthUser, teamId: string, dto: UpdateTeamDto) {
    this.assertActiveAccount(user);
    const { team, membership } = await this.getManageableTeam(user, teamId);

    if (team.updatedAt.toISOString() !== dto.version) {
      throw stateConflict('다른 곳에서 팀 정보를 먼저 수정했어요. 새로고침한 뒤 다시 시도해 주세요.', 'VERSION_CONFLICT');
    }

    await this.validateMasterRefs(dto.sportId, dto.regionId);
    this.assertMemberGoalFitsCurrentMembers(dto.memberGoalCount, team.memberCount);
    // 칸을 안 보낸 저장(예전 클라이언트)은 undefined 라 홈구장을 그대로 둔다.
    const homePlace = placeColumnsFromFields(dto);
    const updated = await this.prisma.$transaction(async (tx) => {
      // 이름·종목·지역이 그대로면 묻지 않는다 — 규칙 전부터 있던 중복 팀도 다른 항목은 고칠 수 있어야 한다.
      const nameTarget = { name: dto.name, sportId: dto.sportId, regionId: dto.regionId, excludeTeamId: team.id };
      if (!isSameTeamName(team, nameTarget)) await assertTeamNameAvailable(tx, nameTarget);
      const levelRange = await resolveSportLevelRange(tx, dto.sportId, dto.minLevelCode, dto.maxLevelCode);
      const nextTeam = await tx.v1Team.update({
        where: { id: team.id },
        data: {
          sportId: dto.sportId,
          regionId: dto.regionId,
          name: dto.name,
          joinPolicy: dto.joinPolicy,
          membersVisible: dto.membersVisibilityEnabled ?? team.membersVisible,
          recordsVisible: dto.recordsVisibilityEnabled ?? team.recordsVisible,
        },
      });

      await tx.v1TeamProfile.upsert({
        where: { teamId: team.id },
        update: {
          logoUrl: dto.logoUrl ?? null,
          coverImageUrl: dto.coverImageUrl ?? null,
          description: dto.introduction ?? null,
          activityNote: dto.activityMemo ?? dto.activityAreaText ?? null,
          activityDays: dto.activityDays ?? [],
          activityFrequency: dto.activityFrequency ?? null,
          activityTimeSlots: dto.activityTimeSlots ?? [],
          activityTypes: dto.activityTypes ?? [],
          skillNote: dto.skillLevelText ?? null,
          minSportLevelId: levelRange.minSportLevelId,
          maxSportLevelId: levelRange.maxSportLevelId,
          genderRule: dto.genderRule ?? null,
          memberGoalCount: dto.memberGoalCount ?? null,
          // 예전 클라이언트가 이 칸을 모르고 저장해도 설정해 둔 회비를 지우지 않는다.
          membershipFee: dto.membershipFee,
          ...homePlace,
        },
        create: {
          teamId: team.id,
          logoUrl: dto.logoUrl ?? null,
          coverImageUrl: dto.coverImageUrl ?? null,
          description: dto.introduction ?? null,
          activityNote: dto.activityMemo ?? dto.activityAreaText ?? null,
          activityDays: dto.activityDays ?? [],
          activityFrequency: dto.activityFrequency ?? null,
          activityTimeSlots: dto.activityTimeSlots ?? [],
          activityTypes: dto.activityTypes ?? [],
          skillNote: dto.skillLevelText ?? null,
          minSportLevelId: levelRange.minSportLevelId,
          maxSportLevelId: levelRange.maxSportLevelId,
          genderRule: dto.genderRule ?? null,
          memberGoalCount: dto.memberGoalCount ?? null,
          membershipFee: dto.membershipFee ?? null,
          ...homePlace,
        },
      });

      // 종목이 바뀌면 구하던 포지션 코드가 새 종목에 없다 — 켜 둔 모집을 끝낸다(다시 켤 때 새 종목 포지션을 고른다).
      if (team.sportId !== dto.sportId) {
        await tx.v1TeamRecruitment.updateMany({
          where: { teamId: team.id, closedAt: null },
          data: { closedAt: new Date(), closedReason: 'sport_changed' },
        });
      }

      if (team.joinPolicy !== dto.joinPolicy) {
        await tx.v1StatusChangeLog.create({
          data: {
            targetType: 'team',
            targetId: team.id,
            fromStatus: team.joinPolicy,
            toStatus: dto.joinPolicy,
            actorType: 'user',
            actorUserId: user.id,
            reason: `join_policy_changed_by_${membership.role}`,
          },
        });
      }
      if (team.membersVisible !== (dto.membersVisibilityEnabled ?? team.membersVisible)) {
        await tx.v1StatusChangeLog.create({
          data: {
            targetType: 'team',
            targetId: team.id,
            fromStatus: team.membersVisible ? 'members_visible' : 'members_hidden',
            toStatus: dto.membersVisibilityEnabled ? 'members_visible' : 'members_hidden',
            actorType: 'user',
            actorUserId: user.id,
            reason: `members_visibility_changed_by_${membership.role}`,
          },
        });
      }

      if (team.recordsVisible !== (dto.recordsVisibilityEnabled ?? team.recordsVisible)) {
        await tx.v1StatusChangeLog.create({
          data: {
            targetType: 'team',
            targetId: team.id,
            fromStatus: team.recordsVisible ? 'records_visible' : 'records_hidden',
            toStatus: dto.recordsVisibilityEnabled ? 'records_visible' : 'records_hidden',
            actorType: 'user',
            actorUserId: user.id,
            reason: `records_visibility_changed_by_${membership.role}`,
          },
        });
      }

      return nextTeam;
    });

    return {
      teamId: updated.id,
      updatedAt: updated.updatedAt,
      version: updated.updatedAt.toISOString(),
      membersVisibilityEnabled: updated.membersVisible,
      recordsVisibilityEnabled: updated.recordsVisible,
      detailRoute: `/teams/${updated.id}`,
    };
  }

  /**
   * 입력 중 이름 확인 — 가능/불가만 알려 주고 겹치는 팀이 어디인지는 말하지 않는다. 답은 "저장하면 이름으로 막히나"와
   * 같아야 해서, 수정 중인 팀의 이름·종목·지역이 그대로면 update 처럼 묻지 않고 통과시킨다(이미 있던 중복 팀).
   */
  async nameAvailability(user: V1AuthUser, query: TeamNameAvailabilityQueryDto) {
    this.assertActiveAccount(user);
    if (query.excludeTeamId) {
      const current = await this.prisma.v1Team.findFirst({
        where: { id: query.excludeTeamId, deletedAt: null },
        select: { name: true, sportId: true, regionId: true },
      });
      if (current && isSameTeamName(current, query)) return { available: true };
    }
    return { available: !(await hasTeamWithSameName(this.prisma, query, new Date())) };
  }

  async members(user: V1AuthUser | null, teamId: string, query: TeamMembersQueryDto) {
    const team = await this.getPublicTeam(teamId, user);
    const viewer = this.getViewer(team, user);
    if (!this.canViewMembers(team, viewer)) {
      throw new ForbiddenException({
        code: 'MEMBERS_VISIBILITY_DISABLED',
        message: '팀 멤버만 멤버 목록을 볼 수 있어요.',
      });
    }

    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const status = query.status ?? 'active';
    // 공개 설정은 지금 팀원 목록에만 해당한다. 떠난·내보낸 사람의 기록은 팀 관리자만 본다.
    if (status !== 'active' && viewer.role !== 'owner' && viewer.role !== 'manager') {
      throw new ForbiddenException({
        code: 'TEAM_MEMBER_HISTORY_FORBIDDEN',
        message: '지난 팀원 목록은 팀장과 매니저만 볼 수 있어요.',
      });
    }
    const [memberships, ownerCount] = await Promise.all([
      this.prisma.v1TeamMembership.findMany({
        where: {
          teamId: team.id,
          status,
          ...(query.role ? { role: query.role } : {}),
        },
        orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        include: {
          user: {
            select: {
              phone: true,
              profile: { select: { nickname: true, displayName: true, realName: true, profileImageUrl: true, birthDate: true, gender: true } },
            },
          },
        },
      }),
      this.prisma.v1TeamMembership.count({
        where: { teamId: team.id, role: 'owner', status: 'active' },
      }),
    ]);

    const pageItems = memberships.slice(0, limit);
    const hasNext = memberships.length > limit;
    const viewerIsOwner = viewer.role === 'owner';
    const viewerIsManager = viewer.role === 'manager';
    const viewerCanAccessRosterPii = viewerIsOwner || viewerIsManager;

    return {
      items: pageItems.map((membership) => {
        // owner: 모든 비-owner 멤버 관리 / manager: member 만 관리 (CLAUDE.md 역할 계층)
        const isManageableTarget =
          membership.status === 'active' &&
          membership.role !== 'owner' &&
          (viewerIsOwner || (viewerIsManager && membership.role === 'member'));
        // Private profile fields are for current members only; left/removed rows stay masked for every viewer.
        const canAccessPrivateProfile =
          membership.status === 'active' && (viewerCanAccessRosterPii || membership.userId === user?.id);
        return {
          membershipId: membership.id,
          userId: membership.userId,
          displayName: membership.user.profile?.nickname ?? membership.user.profile?.displayName ?? '멤버',
          realName: canAccessPrivateProfile ? membership.user.profile?.realName ?? null : null,
          phone: canAccessPrivateProfile ? membership.user.phone ?? null : null,
          birthDate: canAccessPrivateProfile ? membership.user.profile?.birthDate ?? null : null,
          gender: canAccessPrivateProfile ? normalizeProfileGender(membership.user.profile?.gender) : null,
          profileImageUrl: membership.user.profile?.profileImageUrl ?? null,
          role: membership.role,
          status: membership.status,
          joinedAt: membership.joinedAt,
          // 팀 고정 등번호. PII가 아니라 팀 안에서 공개된 식별자이므로 멤버 목록을 볼 수
          // 있는 사람은 그대로 볼 수 있고, 바꾸는 것만 관리 권한으로 제한한다.
          jerseyNumber: membership.jerseyNumber,
          canChangeRole: isManageableTarget,
          canRemove: isManageableTarget,
          // 역할 변경과 달리 owner의 등번호도 관리자가 손볼 수 있어야 한다 — 등번호는
          // 권한 계층과 무관한 팀 살림이고, owner 본인만 자기 번호를 못 바꾸면
          // "주장이 7번을 달 수 없는" 이상한 제약이 된다.
          canEditJersey: membership.status === 'active' && (viewerIsOwner || viewerIsManager),
        };
      }),
      summary: {
        ownerCount,
        managerCount: team.managerCount,
        memberCount: team.memberCount,
      },
      viewerRole: viewer.role,
      membersVisibilityEnabled: team.membersVisible,
      pageInfo: {
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
        hasNext,
      },
    };
  }

  async myTeams(user: V1AuthUser, query: MyTeamsQueryDto) {
    const memberships = await this.prisma.v1TeamMembership.findMany({
      where: {
        userId: user.id,
        status: 'active',
        ...(query.permission === 'manage_team' || query.permission === 'create_team_match'
          ? { role: { in: ['owner', 'manager'] } }
          : {}),
      },
      orderBy: [{ role: 'asc' }, { joinedAt: 'desc' }],
      include: {
        team: {
          include: {
            sport: { select: { id: true, name: true } },
            region: { select: { id: true, name: true, parent: { select: { name: true } } } },
            profile: {
              select: {
                logoUrl: true,
                coverImageUrl: true,
                description: true,
                activityNote: true,
                activityDays: true,
                activityFrequency: true,
                activityTimeSlots: true,
                activityTypes: true,
                skillNote: true,
                genderRule: true,
                memberGoalCount: true,
              },
            },
            trustScore: { select: { trustState: true, mannerScore: true } },
          },
        },
      },
    });

    const activeMemberships = memberships.filter(
      (membership) => membership.team.status === 'active' && !membership.team.deletedAt,
    );
    // list()와 동일한 이유: 이 화면도 여러 팀을 한 번에 렌더링하는 목록형이라 팀 개수만큼 반복 조회하지 않도록
    // 배치 1회로 live 재계산한다.
    const liveTrustByTeam = await computeRevealedTeamTrustBatch(
      this.prisma,
      activeMemberships.map((membership) => membership.teamId),
    );

    return {
      items: activeMemberships
        .map((membership) => ({
          teamId: membership.teamId,
          membershipId: membership.id,
          name: membership.team.name,
          role: membership.role,
          status: membership.status,
          logoUrl: membership.team.profile?.logoUrl ?? null,
          coverImageUrl: membership.team.profile?.coverImageUrl ?? null,
          activityAreaText: membership.team.profile?.activityNote ?? null,
          activityDays: membership.team.profile?.activityDays ?? [],
          activityFrequency: membership.team.profile?.activityFrequency ?? null,
          activityTimeSlots: membership.team.profile?.activityTimeSlots ?? [],
          activityTypes: membership.team.profile?.activityTypes ?? [],
          activityMemo: membership.team.profile?.activityNote ?? null,
          activitySummary: formatTeamActivitySummary(membership.team.profile),
          memberGoalCount: membership.team.profile?.memberGoalCount ?? null,
          // Raw stored value (null = never set); competition apply screens decide eligibility from it.
          genderRule: membership.team.profile?.genderRule ?? null,
          sport: { sportId: membership.team.sport.id, name: membership.team.sport.name },
          region: membership.team.region
            ? {
                regionId: membership.team.region.id,
                name: membership.team.region.name,
                parentName: membership.team.region.parent?.name ?? null,
              }
            : null,
          trust: (() => {
            const liveTrust = liveTrustByTeam.get(membership.teamId);
            if (liveTrust) {
              return { trustState: liveTrust.trustState, score: liveTrust.mannerScore };
            }
            return {
              trustState: membership.team.trustScore?.trustState ?? 'none',
              score: membership.team.trustScore?.mannerScore != null ? Number(membership.team.trustScore.mannerScore) : null,
            };
          })(),
          memberCount: membership.team.memberCount,
          canManage: membership.role === 'owner' || membership.role === 'manager',
          canCreateTeamMatch: membership.role === 'owner' || membership.role === 'manager',
          detailRoute: `/teams/${membership.teamId}`,
          manageRoute:
            membership.role === 'owner' || membership.role === 'manager'
              ? `/teams/${membership.teamId}/members`
              : null,
        })),
    };
  }

  /**
   * 팀 고정 등번호 지정·해제. 역할 변경(changeMembershipRole)과 달리 **대상의 역할을
   * 따지지 않는다** — 등번호는 권한 계층이 아니라 팀 살림이라, 관리자는 owner의 번호도
   * 정할 수 있어야 한다. 관리 권한(owner/manager) 자체는 그대로 요구한다.
   *
   * 라인업 화면에서 고친 등번호는 여기로 조용히 흘러들어오지 않는다(설계 결정 D5): 한 경기의
   * 임시 번호가 팀 기본값을 덮어쓰면, 나중에 아무도 왜 번호가 바뀌었는지 모른다. 친선 참석명단의
   * 번호 시트에서 사용자가 "팀 번호도 함께"를 직접 고를 때만 화면이 이 API 를 따로 부른다(H5 D-5).
   * 대회·리그 참가 명단의 번호는 그 대회의 원본이라 여기서 바꿔도 따라가지 않는다.
   */
  async changeMembershipJersey(
    user: V1AuthUser,
    membershipId: string,
    dto: ChangeTeamMembershipJerseyDto,
  ) {
    this.assertActiveAccount(user);
    const target = await this.getMembershipWithTeam(membershipId);
    await this.getManageableTeam(user, target.teamId);

    if (target.status !== 'active') {
      throw stateConflict('팀에 속한 멤버에게만 등번호를 정할 수 있어요.');
    }
    if (target.jerseyNumber === dto.jerseyNumber) {
      return { membershipId: target.id, teamId: target.teamId, jerseyNumber: target.jerseyNumber };
    }

    try {
      const updated = await this.prisma.v1TeamMembership.update({
        where: { id: target.id },
        data: { jerseyNumber: dto.jerseyNumber },
      });
      return { membershipId: updated.id, teamId: updated.teamId, jerseyNumber: updated.jerseyNumber };
    } catch (error) {
      // 같은 팀에 이미 그 번호를 쓰는 사람이 있다 — DB 유니크 제약이 최종 방어선이고,
      // 사전 조회로 막으면 동시에 같은 번호를 지정하는 두 요청 사이에 틈이 생긴다.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'TEAM_JERSEY_NUMBER_TAKEN',
          message: '이미 같은 등번호를 쓰는 팀원이 있어요.',
        });
      }
      throw error;
    }
  }

  async changeMembershipRole(
    user: V1AuthUser,
    membershipId: string,
    dto: ChangeTeamMembershipRoleDto,
  ) {
    this.assertActiveAccount(user);
    const target = await this.getMembershipWithTeam(membershipId);
    const actorRole = await this.getManagementActor(user, target.teamId);

    if (target.status !== 'active') {
      throw stateConflict('팀에 속한 멤버만 역할을 바꿀 수 있어요.');
    }
    if (target.role === dto.role) {
      return {
        membershipId: target.id,
        teamId: target.teamId,
        role: target.role,
        managerCount: target.team.managerCount,
      };
    }
    if (dto.role === 'owner') {
      if (target.role !== 'manager') {
        throw stateConflict('팀장은 매니저에게만 넘길 수 있어요.', 'OWNER_DELEGATION_TARGET_MUST_BE_MANAGER');
      }
      const currentOwner = await this.prisma.v1TeamMembership.findFirst({
        where: { teamId: target.teamId, userId: user.id, role: 'owner', status: 'active' },
      });
      if (!currentOwner) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: '팀장만 팀장을 넘길 수 있어요.',
        });
      }

      const result = await this.prisma.$transaction(async (tx) => {
        // R15-003: re-verify caller is still owner inside the transaction to guard
        // against concurrent delegations that could otherwise create multiple owners.
        const ownerCheck = await tx.v1TeamMembership.updateMany({
          where: { id: currentOwner.id, teamId: target.teamId, role: 'owner', status: 'active' },
          data: { role: 'manager' },
        });
        if (ownerCheck.count !== 1) {
          throw stateConflict('이미 팀장이 바뀌었어요. 새로고침해서 확인해 주세요.', 'CONCURRENT_UPDATE');
        }
        const delegatedOwner = await tx.v1TeamMembership.update({
          where: { id: target.id },
          data: { role: 'owner' },
        });
        const team = await tx.v1Team.update({
          where: { id: target.teamId },
          data: { ownerUserId: target.userId },
        });

        await tx.v1StatusChangeLog.createMany({
          data: [
            {
              targetType: 'team_membership',
              targetId: target.id,
              fromStatus: target.role,
              toStatus: 'owner',
              actorType: 'user',
              actorUserId: user.id,
              reason: 'team_owner_delegated',
            },
            {
              targetType: 'team_membership',
              targetId: currentOwner.id,
              fromStatus: 'owner',
              toStatus: 'manager',
              actorType: 'user',
              actorUserId: user.id,
              reason: 'team_owner_delegated_previous_owner_demoted',
            },
            {
              targetType: 'team',
              targetId: target.teamId,
              fromStatus: currentOwner.userId,
              toStatus: target.userId,
              actorType: 'user',
              actorUserId: user.id,
              reason: 'team_owner_user_changed',
            },
          ],
        });

        return { delegatedOwner, team };
      });
      this.notifyOwnerDelegated(target.teamId, target.team.name, target.userId, user.id);

      return {
        membershipId: result.delegatedOwner.id,
        teamId: result.delegatedOwner.teamId,
        role: result.delegatedOwner.role,
        managerCount: result.team.managerCount,
      };
    }
    if (target.role === 'owner') {
      throw stateConflict('팀장의 역할은 바꿀 수 없어요.');
    }
    // manager 는 member 대상만 역할 변경 가능 (다른 manager·owner 변경은 owner 전용)
    if (actorRole === 'manager' && target.role !== 'member') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '매니저는 멤버의 역할만 바꿀 수 있어요.',
      });
    }
    if (dto.role === 'manager' && target.team.managerCount >= 5) {
      throw stateConflict('매니저는 최대 5명까지 둘 수 있어요.', 'MANAGER_LIMIT_EXCEEDED');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // R15-004: atomic cap check — uses conditional increment so concurrent promotions
      // cannot both pass the cap check and both increment past the limit.
      if (dto.role === 'manager') {
        const capGuard = await tx.v1Team.updateMany({
          where: { id: target.teamId, managerCount: { lt: 5 } },
          data: { managerCount: { increment: 1 } },
        });
        if (capGuard.count !== 1) {
          throw stateConflict('매니저는 최대 5명까지 둘 수 있어요.', 'MANAGER_LIMIT_EXCEEDED');
        }
      }
      const updated = await tx.v1TeamMembership.update({
        where: { id: target.id },
        data: { role: dto.role },
      });
      const managerDelta = dto.role === 'manager' ? 0 : -1; // +1 already applied above for 'manager'
      const team =
        dto.role === 'manager'
          ? await tx.v1Team.findUniqueOrThrow({ where: { id: target.teamId } })
          : await tx.v1Team.update({
              where: { id: target.teamId },
              data: { managerCount: { increment: managerDelta } },
            });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_membership',
          targetId: target.id,
          fromStatus: target.role,
          toStatus: dto.role,
          actorType: 'user',
          actorUserId: user.id,
          reason: 'team_membership_role_changed',
        },
      });

      return { updated, team };
    });
    void this.notifications.emitNotification(
      target.userId,
      dto.role === 'manager' ? 'team_manager_assigned' : 'team_manager_revoked',
      target.teamId,
      undefined,
      { vars: { team: target.team.name } },
    );

    return {
      membershipId: result.updated.id,
      teamId: result.updated.teamId,
      role: result.updated.role,
      managerCount: result.team.managerCount,
    };
  }

  /** 스스로 나간 멤버를 발송 시점의 팀장·매니저에게 알린다(나간 본인 제외) — 멤버 탭으로 착지. */
  private notifyMemberLeft(teamId: string, teamName: string, leftUserId: string, memberCount: number): void {
    void (async () => {
      const [managers, leftUser] = await Promise.all([
        this.prisma.v1TeamMembership.findMany({
          where: { teamId, status: 'active', role: { in: ['owner', 'manager'] } },
          select: { userId: true },
        }),
        this.prisma.v1User.findUnique({
          where: { id: leftUserId },
          select: { profile: { select: { nickname: true, displayName: true } } },
        }),
      ]);
      const recipients = managers.map((membership) => membership.userId).filter((userId) => userId !== leftUserId);
      await this.notifications.emitNotificationToMany(recipients, 'team_member_left', teamId, undefined, {
        vars: { team: teamName, name: notificationPersonName(leftUser?.profile), count: String(memberCount) },
      });
    })().catch((err: unknown) => this.logger.warn(`member left notification failed team=${teamId}: ${String(err)}`));
  }

  /**
   * 팀장 넘기기 뒤: 새 팀장에게 '팀장이 되었어요', 나머지 매니저에게 '팀장이 바뀌었어요'. 넘긴 사람은 방금
   * 매니저가 됐지만 자기가 한 일이라 받지 않는다. 수신자는 발송 시점의 매니저 명단이다.
   */
  private notifyOwnerDelegated(teamId: string, teamName: string, newOwnerUserId: string, previousOwnerUserId: string): void {
    void this.notifications.emitNotification(newOwnerUserId, 'team_owner_received', teamId, undefined, {
      vars: { team: teamName },
    });
    void (async () => {
      const [managers, newOwner] = await Promise.all([
        this.prisma.v1TeamMembership.findMany({
          where: { teamId, status: 'active', role: 'manager' },
          select: { userId: true },
        }),
        this.prisma.v1User.findUnique({
          where: { id: newOwnerUserId },
          select: { profile: { select: { nickname: true, displayName: true } } },
        }),
      ]);
      const recipients = managers
        .map((membership) => membership.userId)
        .filter((userId) => userId !== previousOwnerUserId && userId !== newOwnerUserId);
      await this.notifications.emitNotificationToMany(recipients, 'team_owner_changed', teamId, undefined, {
        vars: { team: teamName, name: notificationPersonName(newOwner?.profile) },
      });
    })().catch((err: unknown) => this.logger.warn(`owner delegation notification failed team=${teamId}: ${String(err)}`));
  }

  async removeMembership(
    user: V1AuthUser,
    membershipId: string,
    dto: RemoveTeamMembershipDto,
  ) {
    this.assertActiveAccount(user);
    const target = await this.getMembershipWithTeam(membershipId);
    const actorRole = await this.getManagementActor(user, target.teamId);

    if (target.role === 'owner') {
      throw stateConflict('팀장은 내보낼 수 없어요.');
    }
    // manager 는 member 대상만 추방 가능 (다른 manager·owner 추방은 owner 전용)
    if (actorRole === 'manager' && target.role !== 'member') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '매니저는 멤버만 내보낼 수 있어요.',
      });
    }
    if (target.status !== 'active') {
      throw new ConflictException({
        code: 'ALREADY_PROCESSED',
        message: '이미 팀에서 나간 멤버예요.',
      });
    }

    const removedAt = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.v1TeamMembership.update({
        where: { id: target.id },
        data: {
          status: 'removed',
          removedByUserId: user.id,
          leftAt: removedAt,
        },
      });
      const team = await tx.v1Team.update({
        where: { id: target.teamId },
        data: {
          memberCount: { decrement: 1 },
          ...(target.role === 'manager' ? { managerCount: { decrement: 1 } } : {}),
        },
      });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_membership',
          targetId: target.id,
          fromStatus: target.status,
          toStatus: 'removed',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'team_membership_removed',
        },
      });
      const leftChat = await this.leaveTeamChatParticipant(
        tx,
        target.teamId,
        target.userId,
        user.id,
        removedAt,
        dto.reason ?? 'team_membership_removed',
      );

      // 팀에서 빠진 사람은 그 팀의 대회 명단에도 남아 있으면 안 된다. 남겨 두면 정원만
      // 차지하고, 대회 당일 출전 자격 문제가 된다 — 2026-08-03 프로덕션에서 이 경로로
      // 실제 사고가 났다(추방된 멤버가 12명 정원 중 한 자리를 계속 점유).
      const removedRosterCount = await removeUserFromActiveRosters(tx, target.userId, {
        teamId: target.teamId,
        at: removedAt,
      });
      await releaseDepartedAttendance(tx, target.userId, { teamIds: [target.teamId], at: removedAt });
      await enqueueRosterResync(tx, teamMembersTargets([target.teamId]));

      return { updated, team, removedRosterCount, leftChat };
    });

    this.announceTeamChatLeft(result.leftChat);
    if (result.removedRosterCount > 0) {
      this.logger.log(
        `roster cleanup on member removal team=${target.teamId} user=${target.userId} rosters=${result.removedRosterCount}`,
      );
    }
    void this.notifications.emitNotification(target.userId, 'team_membership_removed', target.teamId, undefined, {
      vars: { team: target.team.name },
    });

    return {
      membershipId: result.updated.id,
      teamId: result.updated.teamId,
      status: result.updated.status,
      removedAt,
      memberCount: result.team.memberCount,
      managerCount: result.team.managerCount,
    };
  }

  // 본인이 스스로 팀을 나가는 self-service 경로.
  // removeMembership(owner/manager가 타인을 강제 추방)과 달리 getManagementActor를 거치지 않고
  // 호출자 본인의 active membership만 조회한다. 상태는 'removed'가 아닌 'left'로 구분한다.
  async leaveTeam(user: V1AuthUser, teamId: string, dto: LeaveTeamDto) {
    this.assertActiveAccount(user);
    const { team, membership } = await this.getActiveTeamMembership(user, teamId);

    const leftAt = new Date();
    const reason = dto.reason ?? 'team_membership_self_leave';
    const result = await this.prisma.$transaction(async (tx) => {
      if (membership.role === 'owner') {
        // R15-005: lock the team row so concurrent leaveTeam calls for owners of the
        // same team serialize — otherwise two owners leaving at once could each see
        // the other as "still active" and both pass the last-owner check, leaving
        // the team with zero owners.
        await tx.$queryRaw`SELECT id FROM v1_teams WHERE id = ${teamId} FOR UPDATE`;
        const otherActiveOwnerCount = await tx.v1TeamMembership.count({
          where: { teamId, role: 'owner', status: 'active', id: { not: membership.id } },
        });
        if (otherActiveOwnerCount === 0) {
          throw stateConflict(
            '마지막 소유자는 팀을 나갈 수 없어요. 소유권을 먼저 이전해주세요.',
            'LAST_OWNER_CANNOT_LEAVE',
          );
        }
      }

      const updateGuard = await tx.v1TeamMembership.updateMany({
        where: { id: membership.id, teamId, status: 'active' },
        data: { status: 'left', leftAt },
      });
      if (updateGuard.count !== 1) {
        throw stateConflict('그 사이 멤버 정보가 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.', 'CONCURRENT_UPDATE');
      }
      const updated = await tx.v1TeamMembership.findUniqueOrThrow({
        where: { id: membership.id },
      });
      // NOTE: 본인이 팀의 유일한 active 멤버였던 경우에도 팀을 자동 archive/delete 하지 않는다.
      // memberCount=0 상태로 그대로 남기며, 0명 팀에 대한 정리(archival) 정책은 후속 과제로 남긴다.
      // managerCount 감소는 tx 밖에서 읽은 membership.role이 아니라 updated.role(같은 tx 내
      // updateMany 직후 재조회)을 사용한다 — 동시에 역할 위임이 이 사용자를 건드렸다면
      // 바깥에서 읽은 role이 stale할 수 있어 managerCount가 어긋날 수 있다.
      const updatedTeam = await tx.v1Team.update({
        where: { id: teamId },
        data: {
          memberCount: { decrement: 1 },
          ...(updated.role === 'manager' ? { managerCount: { decrement: 1 } } : {}),
        },
      });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_membership',
          targetId: membership.id,
          fromStatus: 'active',
          toStatus: 'left',
          actorType: 'user',
          actorUserId: user.id,
          reason,
        },
      });
      const leftChat = await this.leaveTeamChatParticipant(tx, teamId, user.id, user.id, leftAt, reason);

      // 추방(removeMembership)과 같은 이유로 자진 이탈에서도 대회 명단을 비운다.
      const removedRosterCount = await removeUserFromActiveRosters(tx, user.id, {
        teamId,
        at: leftAt,
      });
      await releaseDepartedAttendance(tx, user.id, { teamIds: [teamId], at: leftAt });
      await enqueueRosterResync(tx, teamMembersTargets([teamId]));

      return { updated, team: updatedTeam, removedRosterCount, leftChat };
    });

    this.announceTeamChatLeft(result.leftChat);
    if (result.removedRosterCount > 0) {
      this.logger.log(
        `roster cleanup on self leave team=${teamId} user=${user.id} rosters=${result.removedRosterCount}`,
      );
    }
    this.notifyMemberLeft(teamId, team.name, user.id, result.team.memberCount);

    return {
      membershipId: result.updated.id,
      teamId: result.updated.teamId,
      status: result.updated.status,
      leftAt,
      memberCount: result.team.memberCount,
      managerCount: result.team.managerCount,
    };
  }

  async createJoinApplication(
    user: V1AuthUser,
    teamId: string,
    dto: CreateTeamJoinApplicationDto,
  ) {
    return this.submitJoinApplication(user, teamId, { message: dto.message ?? null, via: 'direct' });
  }

  /**
   * 가입 신청의 단일 경로. 초대 링크로 온 신청도 여기서 같은 규칙(가입 닫힘·정원·이미 멤버·대기 중)을 탄다 —
   * 링크는 신청을 여는 입구일 뿐 승인 권한(팀장·매니저)을 바꾸지 않는다.
   */
  async submitJoinApplication(
    user: V1AuthUser,
    teamId: string,
    input: { message: string | null; via: 'direct' | 'invite_link' },
  ) {
    this.assertActiveAccount(user);
    const team = await this.getPublicTeam(teamId, user);
    const viewer = this.getViewer(team, user);
    const reasonCode = getJoinReason(team, viewer, user);

    if (reasonCode !== 'OK') {
      throw stateConflict(getJoinReasonMessage(reasonCode), reasonCode);
    }

    const existing = team.joinApplications[0] ?? null;
    const application = await this.prisma.$transaction(async (tx) => {
      const nextApplication = existing
        ? await tx.v1TeamJoinApplication.update({
            where: { id: existing.id },
            data: {
              status: 'requested',
              message: input.message,
              reviewedByUserId: null,
              reviewedAt: null,
              withdrawnAt: null,
            },
          })
        : await tx.v1TeamJoinApplication.create({
            data: {
              teamId: team.id,
              applicantUserId: user.id,
              status: 'requested',
              message: input.message,
            },
          });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_join_application',
          targetId: nextApplication.id,
          fromStatus: existing?.status ?? null,
          toStatus: 'requested',
          actorType: 'user',
          actorUserId: user.id,
          reason: `${existing ? 'team_join_application_resubmitted' : 'team_join_application_created'}${input.via === 'invite_link' ? '_via_invite_link' : ''}`,
        },
      });

      return nextApplication;
    });

    // 팀장·매니저의 '가입 신청' 줄을 올린다(팀별 한 줄 — H1-join-burst). 실패해도 신청은 이미 끝났다.
    void this.notifications.refreshTeamJoinApplicationsLine(team.id, 'arrival');

    return {
      applicationId: application.id,
      teamId: application.teamId,
      status: application.status,
      joinState: 'requested',
      requiresApproval: true,
      immediateJoinSupported: false,
    };
  }

  async joinApplications(
    user: V1AuthUser,
    teamId: string,
    query: ListTeamJoinApplicationsQueryDto,
  ) {
    const { team, membership } = await this.getManageableTeam(user, teamId);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const applications = await this.prisma.v1TeamJoinApplication.findMany({
      where: {
        teamId: team.id,
        ...(query.status ? { status: query.status } : { status: 'requested' }),
      },
      orderBy: [{ createdAt: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        applicantUser: {
          select: {
            id: true,
            profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
            reputationSummary: { select: { trustState: true } },
          },
        },
      },
    });

    const pageItems = applications.slice(0, limit);
    const hasNext = applications.length > limit;

    return {
      teamId: team.id,
      reviewerRole: membership.role,
      items: pageItems.map((application) => ({
        applicationId: application.id,
        status: application.status,
        message: application.message,
        createdAt: application.createdAt,
        applicant: {
          userId: application.applicantUser.id,
          displayName:
            application.applicantUser.profile?.nickname ?? application.applicantUser.profile?.displayName ??
            '신청자',
          profileImageUrl: application.applicantUser.profile?.profileImageUrl ?? null,
          trustState: application.applicantUser.reputationSummary?.trustState ?? 'none',
        },
      })),
      pageInfo: {
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
        hasNext,
      },
    };
  }

  async withdrawJoinApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: WithdrawTeamJoinApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getJoinApplicationWithTeam(applicationId);

    if (application.applicantUserId !== user.id) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '신청한 본인만 가입 신청을 철회할 수 있어요.',
      });
    }
    if (application.status !== 'requested') {
      throw new ConflictException({
        code: 'ALREADY_PROCESSED',
        message: '이미 처리된 가입 신청이에요. 팀장·매니저가 먼저 승인하거나 거절했을 수 있어요.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextApplication = await tx.v1TeamJoinApplication.update({
        where: { id: application.id },
        data: {
          status: 'withdrawn',
          withdrawnAt: new Date(),
        },
      });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_join_application',
          targetId: application.id,
          fromStatus: application.status,
          toStatus: 'withdrawn',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'applicant_withdrawn',
        },
      });

      return nextApplication;
    });
    void this.notifications.refreshTeamJoinApplicationsLine(updated.teamId, 'recount');

    return {
      applicationId: updated.id,
      teamId: updated.teamId,
      status: updated.status,
      joinState: 'withdrawn',
    };
  }

  async approveJoinApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: ApproveTeamJoinApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getJoinApplicationWithTeam(applicationId);
    await this.assertManagerOrOwner(user, application.teamId);

    if (application.status !== 'requested') {
      throw stateConflict('이미 처리되거나 철회된 가입 신청이라 승인할 수 없어요. 새로고침해서 확인해 주세요.');
    }
    if (application.team.status !== 'active' || application.team.joinPolicy === 'closed') {
      throw stateConflict('지금은 가입 신청을 받지 않는 팀이에요.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedApplication = await tx.v1TeamJoinApplication.update({
        where: { id: application.id },
        data: {
          status: 'approved',
          reviewedByUserId: user.id,
          reviewedAt: new Date(),
        },
      });

      const existingMembership = await tx.v1TeamMembership.findUnique({
        where: {
          teamId_userId: {
            teamId: application.teamId,
            userId: application.applicantUserId,
          },
        },
      });
      const wasActive = existingMembership?.status === 'active';
      if (!wasActive) await this.assertSeatForNewMember(tx, application.teamId);
      const membership = await tx.v1TeamMembership.upsert({
        where: {
          teamId_userId: {
            teamId: application.teamId,
            userId: application.applicantUserId,
          },
        },
        update: {
          role: 'member',
          status: 'active',
          joinedAt: existingMembership?.joinedAt ?? new Date(),
          leftAt: null,
          removedByUserId: null,
        },
        create: {
          teamId: application.teamId,
          userId: application.applicantUserId,
          role: 'member',
          status: 'active',
          joinedAt: new Date(),
        },
      });

      const team = wasActive
        ? application.team
        : await tx.v1Team.update({
            where: { id: application.teamId },
            data: { memberCount: { increment: 1 } },
          });

      await tx.v1StatusChangeLog.createMany({
        data: [
          {
            targetType: 'team_join_application',
            targetId: application.id,
            fromStatus: application.status,
            toStatus: 'approved',
            actorType: 'user',
            actorUserId: user.id,
            reason: dto.note ?? 'team_join_approved',
          },
          {
            targetType: 'team_membership',
            targetId: membership.id,
            fromStatus: existingMembership?.status ?? null,
            toStatus: 'active',
            actorType: 'user',
            actorUserId: user.id,
            reason: 'team_join_application_approved',
          },
        ],
      });
      const { joinedLine } = await this.ensureTeamChatParticipant(
        tx,
        application.teamId,
        application.applicantUserId,
        user.id,
        !wasActive,
        'team_join_application_approved',
      );
      if (!wasActive) await enqueueRosterResync(tx, teamMembersTargets([application.teamId]));

      return { updatedApplication, membership, team, joinedLine };
    });
    if (result.joinedLine) void this.chat.deliverSystemLine(result.joinedLine);

    void this.notifications.refreshTeamJoinApplicationsLine(application.teamId, 'recount');
    // 알림: 신청자에게 수락 안내 (fire-and-forget)
    void this.notifications.emitNotification(
      application.applicantUserId,
      'team_join_application_accepted',
      application.teamId,
      `"${application.team.name}" 팀 가입이 승인됐어요.`,
    );

    return {
      applicationId: result.updatedApplication.id,
      teamId: result.updatedApplication.teamId,
      status: result.updatedApplication.status,
      joinState: 'member',
      membershipId: result.membership.id,
      memberCount: result.team.memberCount,
    };
  }

  async rejectJoinApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: RejectTeamJoinApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getJoinApplicationWithTeam(applicationId);
    await this.assertManagerOrOwner(user, application.teamId);

    if (application.status !== 'requested') {
      throw stateConflict('이미 처리되거나 철회된 가입 신청이라 거절할 수 없어요. 새로고침해서 확인해 주세요.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextApplication = await tx.v1TeamJoinApplication.update({
        where: { id: application.id },
        data: {
          status: 'rejected',
          reviewedByUserId: user.id,
          reviewedAt: new Date(),
        },
      });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_join_application',
          targetId: application.id,
          fromStatus: application.status,
          toStatus: 'rejected',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'team_join_rejected',
        },
      });

      return nextApplication;
    });

    void this.notifications.refreshTeamJoinApplicationsLine(application.teamId, 'recount');
    // 알림: 신청자에게 거절 안내 (fire-and-forget)
    void this.notifications.emitNotification(
      application.applicantUserId,
      'team_join_application_rejected',
      application.teamId,
      `"${application.team.name}" 팀 가입 신청이 거절됐어요.`,
    );

    return {
      applicationId: updated.id,
      teamId: updated.teamId,
      status: updated.status,
      joinState: 'rejected',
    };
  }

  // ── 팀 초대 (이메일 기반) ────────────────────────────────────────────

  async createInvitation(user: V1AuthUser, teamId: string, dto: CreateTeamInvitationDto) {
    const team = await this.assertCanInvite(user, teamId);

    // 저장된 이메일은 전부 normalizeEmail 표준형이라 조회도 같은 표준형이어야 한다.
    const invitedUser = await this.prisma.v1User.findUnique({
      where: { email: normalizeEmail(dto.invitedEmail) },
      select: { id: true },
    });
    if (!invitedUser) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', message: '이 이메일로 가입한 사용자를 찾지 못했어요.' });
    }

    const result = await this.inviteUser(user.id, team, invitedUser.id, dto.message ?? null);
    if (result.outcome === 'already_member') {
      throw new ConflictException({ code: 'ALREADY_MEMBER', message: '이미 이 팀의 멤버예요.' });
    }
    return {
      invitationId: result.invitationId,
      teamId,
      invitedUserId: invitedUser.id,
      status: 'pending' as const,
      alreadyInvited: result.outcome === 'already_invited',
    };
  }

  /**
   * 여러 명을 한 번에 초대한다(G12 F27). 받는 사람은 이메일(`@` 포함) 또는 닉네임을 **정확히** 적은 값이다 —
   * 일반 사용자에게 사용자 검색을 열지 않으려고 부분 일치는 하지 않는다. 결과는 적은 값마다 하나씩 돌려준다.
   */
  async createInvitationsBatch(user: V1AuthUser, teamId: string, dto: CreateTeamInvitationsBatchDto) {
    const team = await this.assertCanInvite(user, teamId);

    const entries = dto.recipients.map((raw) => {
      const recipient = raw.trim();
      return recipient.includes('@')
        ? { recipient, kind: 'email' as const, key: normalizeEmail(recipient) }
        : { recipient, kind: 'nickname' as const, key: recipient };
    });
    const emails = entries.filter((entry) => entry.kind === 'email').map((entry) => entry.key);
    const nicknames = entries.filter((entry) => entry.kind === 'nickname').map((entry) => entry.key);
    const users = await this.prisma.v1User.findMany({
      where: {
        deletedAt: null,
        OR: [{ email: { in: emails } }, { profile: { nickname: { in: nicknames }, deletedAt: null } }],
      },
      select: { id: true, email: true, profile: { select: { nickname: true } } },
    });

    const seenKeys = new Set<string>();
    const seenUserIds = new Set<string>();
    const results: TeamInvitationBatchResult[] = [];
    for (const entry of entries) {
      const dedupeKey = `${entry.kind}:${entry.key}`;
      if (seenKeys.has(dedupeKey)) {
        results.push({ recipient: entry.recipient, status: 'duplicate', invitationId: null });
        continue;
      }
      seenKeys.add(dedupeKey);
      const matches = users.filter((candidate) =>
        entry.kind === 'email' ? candidate.email === entry.key : candidate.profile?.nickname === entry.key,
      );
      if (matches.length !== 1) {
        results.push({ recipient: entry.recipient, status: matches.length === 0 ? 'not_found' : 'ambiguous', invitationId: null });
        continue;
      }
      const invitedUserId = matches[0].id;
      // 같은 사람을 이메일·닉네임으로 두 번 적어도 초대는 한 번이다.
      if (seenUserIds.has(invitedUserId)) {
        results.push({ recipient: entry.recipient, status: 'duplicate', invitationId: null });
        continue;
      }
      seenUserIds.add(invitedUserId);
      const result = await this.inviteUser(user.id, team, invitedUserId, dto.message ?? null);
      results.push({ recipient: entry.recipient, status: result.outcome, invitationId: result.invitationId });
    }

    return {
      teamId,
      invitedCount: results.filter((result) => result.status === 'invited').length,
      results,
    };
  }

  /** 초대(이메일·여러 명·링크)를 보낼 수 있는가 — 활성 계정의 팀장·매니저, 활성 팀, 정원 여유. */
  async assertCanInvite(user: V1AuthUser, teamId: string) {
    this.assertActiveAccount(user);
    await this.assertManagerOrOwner(user, teamId);
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        joinPolicy: true,
        memberCount: true,
        profile: { select: { memberGoalCount: true } },
      },
    });
    if (!team) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제됐거나 볼 수 없는 팀이에요. 목록에서 다시 찾아 주세요.' });
    }
    if (team.status !== 'active') {
      throw stateConflict('지금은 활동 중이 아닌 팀이에요.', 'STATE_CONFLICT');
    }
    this.assertTeamHasCapacity(team);
    return team;
  }

  /**
   * 한 사람에게 대기 중 초대를 하나 둔다. 이미 대기 중이면 그대로 두고, 아니면 새 행을 만든다 —
   * 끝난 초대(수락·거절·취소)는 되살리지 않고 "지난 초대" 기록으로 남긴다(W4-V8).
   */
  private async inviteUser(
    actorUserId: string,
    team: { id: string; name: string },
    invitedUserId: string,
    message: string | null,
  ): Promise<{ outcome: 'invited' | 'already_invited'; invitationId: string } | { outcome: 'already_member'; invitationId: null }> {
    const existingMembership = await this.prisma.v1TeamMembership.findUnique({
      where: { teamId_userId: { teamId: team.id, userId: invitedUserId } },
      select: { status: true },
    });
    if (existingMembership?.status === 'active') {
      return { outcome: 'already_member', invitationId: null };
    }

    const pendingWhere = { teamId: team.id, invitedUserId, status: 'pending' as const };
    const pending = await this.prisma.v1TeamInvitation.findFirst({ where: pendingWhere, select: { id: true } });
    if (pending) {
      return { outcome: 'already_invited', invitationId: pending.id };
    }

    let invitation: { id: string };
    try {
      invitation = await this.prisma.v1TeamInvitation.create({
        data: { teamId: team.id, invitedUserId, invitedByUserId: actorUserId, status: 'pending', message },
        select: { id: true },
      });
    } catch (error) {
      // 동시에 보낸 다른 초대가 먼저 들어갔다 — 대기 중 부분 unique(v1_team_invitations_pending_key)가 막은 것이다.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      const winner = await this.prisma.v1TeamInvitation.findFirst({ where: pendingWhere, select: { id: true } });
      if (!winner) throw error;
      return { outcome: 'already_invited', invitationId: winner.id };
    }

    // 알림: 초대받은 사용자에게 안내 (fire-and-forget)
    void this.notifications.emitNotification(
      invitedUserId,
      'team_invitation_received',
      team.id,
      `"${team.name}" 팀의 초대를 확인해 보세요.`,
    );

    return { outcome: 'invited', invitationId: invitation.id };
  }

  async listInvitations(user: V1AuthUser, teamId: string) {
    await this.assertManagerOrOwner(user, teamId);

    const include = {
      invitedUser: {
        select: {
          id: true,
          profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
        },
      },
    } as const;
    const [invitations, past] = await Promise.all([
      this.prisma.v1TeamInvitation.findMany({
        where: { teamId, status: 'pending' },
        orderBy: [{ createdAt: 'desc' }],
        include,
      }),
      // 지난 초대(H1-invite-declined): 수락·거절·취소로 끝난 초대를 최근 30일만. 끝난 시각은 updatedAt 이다 —
      // 취소는 respondedAt 을 남기지 않는다.
      this.prisma.v1TeamInvitation.findMany({
        where: { teamId, status: { in: ['accepted', 'declined', 'cancelled'] }, updatedAt: { gte: new Date(Date.now() - PAST_INVITATION_WINDOW_MS) } },
        orderBy: [{ updatedAt: 'desc' }],
        take: PAST_INVITATION_LIMIT,
        include,
      }),
    ]);
    const toItem = (inv: (typeof invitations)[number]) => ({
      invitationId: inv.id,
      teamId: inv.teamId,
      invitedUserId: inv.invitedUserId,
      status: inv.status,
      message: inv.message,
      createdAt: inv.createdAt,
      invitedUser: {
        userId: inv.invitedUser.id,
        displayName:
          inv.invitedUser.profile?.nickname ?? inv.invitedUser.profile?.displayName ??
          '초대된 사용자',
        profileImageUrl: inv.invitedUser.profile?.profileImageUrl ?? null,
      },
    });

    return {
      teamId,
      items: invitations.map(toItem),
      pastItems: past.map((inv) => ({ ...toItem(inv), closedAt: inv.updatedAt })),
    };
  }

  async cancelInvitation(user: V1AuthUser, teamId: string, invitationId: string) {
    await this.assertManagerOrOwner(user, teamId);

    const invitation = await this.prisma.v1TeamInvitation.findUnique({
      where: { id: invitationId },
      select: { id: true, teamId: true, invitedUserId: true, status: true, updatedAt: true, team: { select: { name: true } } },
    });
    if (!invitation) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: '삭제됐거나 볼 수 없는 초대예요.' });
    }
    if (invitation.teamId !== teamId) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: '이 팀에서 보낸 초대가 아니에요.' });
    }

    if (invitation.status === 'cancelled') {
      return { invitationId: invitation.id, status: 'cancelled' as const, alreadyCancelled: true };
    }
    if (invitation.status !== 'pending') {
      throw stateConflict(
        '이미 처리된 초대라 취소할 수 없어요.',
        'STATE_CONFLICT',
      );
    }

    const updated = await this.prisma.v1TeamInvitation.update({
      where: { id: invitationId },
      data: { status: 'cancelled' },
      select: { id: true, status: true },
    });
    // 대기 중인 초대 행의 updatedAt 은 보낸 시각이다(초대마다 새 행) — 그 뒤의 도착 알림만 이 초대의 것이다.
    void this.notifications.markTeamInvitationCancelled(invitation.invitedUserId, teamId, invitation.team.name, invitation.updatedAt);

    return { invitationId: updated.id, status: updated.status, alreadyCancelled: false };
  }

  async myInvitations(user: V1AuthUser) {
    const invitations = await this.prisma.v1TeamInvitation.findMany({
      where: { invitedUserId: user.id, status: 'pending' },
      orderBy: [{ createdAt: 'desc' }],
      include: {
        team: {
          select: {
            id: true,
            name: true,
            sportId: true,
            status: true,
            profile: { select: { logoUrl: true, description: true } },
          },
        },
        invitedByUser: {
          select: {
            id: true,
            profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
          },
        },
      },
    });

    return {
      items: invitations.map((inv) => ({
        invitationId: inv.id,
        teamId: inv.teamId,
        status: inv.status,
        message: inv.message,
        createdAt: inv.createdAt,
        team: {
          teamId: inv.team.id,
          name: inv.team.name,
          sportId: inv.team.sportId,
          logoUrl: inv.team.profile?.logoUrl ?? null,
          introductionPreview: inv.team.profile?.description
            ? inv.team.profile.description.slice(0, 120)
            : null,
        },
        invitedBy: {
          userId: inv.invitedByUser.id,
          displayName:
            inv.invitedByUser.profile?.nickname ?? inv.invitedByUser.profile?.displayName ??
            '팀 관계자',
          profileImageUrl: inv.invitedByUser.profile?.profileImageUrl ?? null,
        },
      })),
    };
  }

  /**
   * 신청자 본인이 보낸 가입 신청 목록.
   * 승인 대기(requested)는 사용자가 가장 먼저 확인해야 할 정보이므로 처리 완료 건보다 항상 앞에 온다.
   * 두 그룹을 각각 쿼리하는 이유: 단일 쿼리로 take를 걸면 처리 완료 건이 많을 때
   * 오래된 승인 대기 건이 잘려 나가 "내 신청이 사라진" 것처럼 보인다.
   */
  async myJoinApplications(user: V1AuthUser) {
    const include = {
      team: {
        select: {
          id: true,
          name: true,
          sportId: true,
          profile: { select: { logoUrl: true, description: true } },
        },
      },
    } as const;

    const [pending, processed] = await Promise.all([
      this.prisma.v1TeamJoinApplication.findMany({
        where: { applicantUserId: user.id, status: 'requested' },
        orderBy: [{ createdAt: 'desc' }],
        take: MY_JOIN_APPLICATIONS_GROUP_LIMIT,
        include,
      }),
      this.prisma.v1TeamJoinApplication.findMany({
        where: { applicantUserId: user.id, status: { not: 'requested' } },
        orderBy: [{ updatedAt: 'desc' }],
        take: MY_JOIN_APPLICATIONS_GROUP_LIMIT,
        include,
      }),
    ]);

    return {
      items: [...pending, ...processed].map((application) => ({
        applicationId: application.id,
        teamId: application.teamId,
        status: application.status,
        message: application.message,
        createdAt: application.createdAt,
        reviewedAt: application.reviewedAt,
        withdrawnAt: application.withdrawnAt,
        team: {
          teamId: application.team.id,
          name: application.team.name,
          sportId: application.team.sportId,
          logoUrl: application.team.profile?.logoUrl ?? null,
          introductionPreview: application.team.profile?.description
            ? application.team.profile.description.slice(0, 120)
            : null,
        },
      })),
    };
  }

  async acceptInvitation(user: V1AuthUser, invitationId: string) {
    this.assertActiveAccount(user);
    const invitation = await this.prisma.v1TeamInvitation.findUnique({
      where: { id: invitationId },
      select: {
        id: true,
        teamId: true,
        invitedUserId: true,
        invitedByUserId: true,
        status: true,
        updatedAt: true,
        team: {
          select: {
            id: true,
            name: true,
            status: true,
            memberCount: true,
            profile: { select: { memberGoalCount: true } },
          },
        },
      },
    });
    if (!invitation) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: '삭제됐거나 볼 수 없는 초대예요.' });
    }
    if (invitation.invitedUserId !== user.id) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '초대받은 본인만 수락할 수 있어요.' });
    }

    if (invitation.status === 'accepted') {
      const existingMembership = await this.prisma.v1TeamMembership.findUnique({
        where: { teamId_userId: { teamId: invitation.teamId, userId: user.id } },
        select: { id: true },
      });
      return {
        invitationId: invitation.id,
        teamId: invitation.teamId,
        membershipId: existingMembership?.id ?? null,
        status: 'accepted' as const,
        alreadyProcessed: true,
      };
    }
    if (invitation.status !== 'pending') {
      throw stateConflict(
        '이미 처리된 초대라 수락할 수 없어요.',
        'STATE_CONFLICT',
      );
    }
    if (invitation.team.status !== 'active') {
      throw stateConflict('지금은 활동 중이 아닌 팀이에요.', 'TEAM_NOT_ACTIVE');
    }
    this.assertTeamHasCapacity(invitation.team);

    const respondedAt = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      // R15-002: conditional update — rejects if another actor cancelled the invitation
      // between the outer read and transaction start.
      const acceptCount = await tx.v1TeamInvitation.updateMany({
        where: { id: invitation.id, status: 'pending' },
        data: { status: 'accepted', respondedAt },
      });
      if (acceptCount.count !== 1) {
        throw stateConflict(
          '수락하는 사이 초대가 취소됐거나 이미 처리됐어요. 새로고침해서 확인해 주세요.',
          'STATE_CONFLICT',
        );
      }
      const updatedInvitation = await tx.v1TeamInvitation.findUniqueOrThrow({
        where: { id: invitation.id },
      });

      const existingMembership = await tx.v1TeamMembership.findUnique({
        where: { teamId_userId: { teamId: invitation.teamId, userId: user.id } },
      });
      const wasActive = existingMembership?.status === 'active';
      if (!wasActive) await this.assertSeatForNewMember(tx, invitation.teamId);

      const membership = await tx.v1TeamMembership.upsert({
        where: { teamId_userId: { teamId: invitation.teamId, userId: user.id } },
        update: {
          role: 'member',
          status: 'active',
          joinedAt: existingMembership?.joinedAt ?? new Date(),
          leftAt: null,
          removedByUserId: null,
        },
        create: {
          teamId: invitation.teamId,
          userId: user.id,
          role: 'member',
          status: 'active',
          joinedAt: new Date(),
        },
      });

      const team = wasActive
        ? invitation.team
        : await tx.v1Team.update({
            where: { id: invitation.teamId },
            data: { memberCount: { increment: 1 } },
          });

      await tx.v1StatusChangeLog.createMany({
        data: [
          {
            targetType: 'team_membership',
            targetId: membership.id,
            fromStatus: existingMembership?.status ?? null,
            toStatus: 'active',
            actorType: 'user',
            actorUserId: user.id,
            reason: 'team_invitation_accepted',
          },
        ],
      });
      const { joinedLine } = await this.ensureTeamChatParticipant(
        tx,
        invitation.teamId,
        user.id,
        user.id,
        !wasActive,
        'team_invitation_accepted',
      );
      if (!wasActive) await enqueueRosterResync(tx, teamMembersTargets([invitation.teamId]));

      return { updatedInvitation, membership, team, joinedLine };
    });
    if (result.joinedLine) void this.chat.deliverSystemLine(result.joinedLine);

    await this.notifications.markTeamInvitationHandled({
      userId: user.id,
      teamId: invitation.teamId,
      teamName: invitation.team.name,
      sentAt: invitation.updatedAt,
      result: 'accepted',
    });
    // 초대한 사람의 '초대 수락' 줄에 더한다(안 읽은 동안은 한 줄 — H1-join-burst).
    void this.notifications.recordTeamInvitationAccepted({
      inviterUserId: invitation.invitedByUserId,
      teamId: invitation.teamId,
      invitationId: invitation.id,
      acceptedAt: respondedAt,
    });

    return {
      invitationId: result.updatedInvitation.id,
      teamId: invitation.teamId,
      membershipId: result.membership.id,
      status: result.updatedInvitation.status,
      alreadyProcessed: false,
    };
  }

  async declineInvitation(user: V1AuthUser, invitationId: string) {
    this.assertActiveAccount(user);
    const invitation = await this.prisma.v1TeamInvitation.findUnique({
      where: { id: invitationId },
      select: {
        id: true,
        teamId: true,
        invitedUserId: true,
        invitedByUserId: true,
        status: true,
        updatedAt: true,
        team: { select: { name: true } },
        invitedUser: { select: { profile: { select: { nickname: true, displayName: true } } } },
      },
    });
    if (!invitation) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: '삭제됐거나 볼 수 없는 초대예요.' });
    }
    if (invitation.invitedUserId !== user.id) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '초대받은 본인만 거절할 수 있어요.' });
    }

    if (invitation.status === 'declined') {
      return { invitationId: invitation.id, status: 'declined' as const, alreadyProcessed: true };
    }
    if (invitation.status !== 'pending') {
      throw stateConflict(
        '이미 처리된 초대라 거절할 수 없어요.',
        'STATE_CONFLICT',
      );
    }

    const updated = await this.prisma.v1TeamInvitation.update({
      where: { id: invitationId },
      data: { status: 'declined', respondedAt: new Date() },
      select: { id: true, status: true },
    });
    await this.notifications.markTeamInvitationHandled({
      userId: user.id,
      teamId: invitation.teamId,
      teamName: invitation.team.name,
      sentAt: invitation.updatedAt,
      result: 'declined',
    });
    void this.notifications.emitNotification(invitation.invitedByUserId, 'team_invitation_declined', invitation.teamId, undefined, {
      vars: { team: invitation.team.name, name: notificationPersonName(invitation.invitedUser.profile) },
    });

    return { invitationId: updated.id, status: updated.status, alreadyProcessed: false };
  }

  // ── 팀 초대 끝 ──────────────────────────────────────────────────────

  private async getPublicTeam(teamId: string, user: V1AuthUser | null, options?: { includeDissolved?: boolean }) {
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, ...publicTeamWhere(options) },
      include: this.teamInclude(user),
    });

    if (!team) {
      throw new NotFoundException({
        code: 'NOT_FOUND_OR_ARCHIVED',
        message: '삭제됐거나 볼 수 없는 팀이에요. 목록에서 다시 찾아 주세요.',
      });
    }

    // 단일 팀 조회라 N+1 걱정은 없지만, list()/myTeams()와 일관되게 trustState/mannerScore를 live로
    // 덮어쓴다(캐시가 reveal 시점에 즉시 갱신되지 않을 수 있음). matchCount는 기존 캐시값 유지(스코프 밖).
    const liveTrustByTeam = await computeRevealedTeamTrustBatch(this.prisma, [team.id]);
    const liveTrust = liveTrustByTeam.get(team.id);
    if (liveTrust) {
      team.trustScore = {
        trustState: liveTrust.trustState,
        mannerScore: liveTrust.mannerScore !== null ? new Prisma.Decimal(liveTrust.mannerScore) : null,
        matchCount: team.trustScore?.matchCount ?? 0,
      };
    }

    return team;
  }

  private async ensureTeamChatParticipant(
    tx: Prisma.TransactionClient,
    teamId: string,
    userId: string,
    actorUserId: string,
    announceJoin: boolean,
    reason: string,
  ) {
    const joinedChatAt = new Date();
    const room = await tx.v1ChatRoom.upsert({
      where: { teamId },
      update: { status: 'active' },
      create: { teamId, status: 'active' },
      select: { id: true },
    });
    const existingParticipant = await tx.v1ChatRoomParticipant.findUnique({
      where: { chatRoomId_userId: { chatRoomId: room.id, userId } },
      select: { id: true, status: true },
    });
    const participant = await tx.v1ChatRoomParticipant.upsert({
      where: { chatRoomId_userId: { chatRoomId: room.id, userId } },
      update: {
        status: 'active',
        leftAt: null,
        ...(existingParticipant?.status === 'left' ? { lastReadMessageId: null, visibleFromAt: null, ...MEMBERSHIP_SETTINGS_CLEARED } : {}),
      },
      create: { chatRoomId: room.id, userId, status: 'active', visibleFromAt: null },
      select: { id: true },
    });

    const activated = await tx.v1ChatRoomParticipant.updateMany({
      where: { id: participant.id, status: 'active', visibleFromAt: null },
      data: { visibleFromAt: joinedChatAt },
    });
    const joinedLine =
      activated.count > 0 && announceJoin
        ? await this.chat.recordSystemLine(tx, { chatRoomId: room.id, userId, event: 'joined', at: joinedChatAt })
        : null;

    if (!existingParticipant || existingParticipant.status !== 'active') {
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'chat_room_participant',
          targetId: participant.id,
          fromStatus: existingParticipant?.status ?? null,
          toStatus: 'active',
          actorType: 'user',
          actorUserId,
          reason,
        },
      });
    }

    return { room, participant, joinedLine };
  }

  /**
   * Takes the member out of the team chat and stores the '나갔어요' line. The row change itself (pin and mute cleared, the
   * room's unread chat notifications read, status log) is the chat's shared leave routine. After the commit, pass the
   * result to announceTeamChatLeft.
   */
  private async leaveTeamChatParticipant(
    tx: Prisma.TransactionClient,
    teamId: string,
    userId: string,
    actorUserId: string,
    leftAt: Date,
    reason: string,
  ): Promise<TeamChatLeft | null> {
    const room = await tx.v1ChatRoom.findUnique({ where: { teamId }, select: { id: true } });
    if (!room) return null;
    const left = await this.chat.leaveParticipant(tx, { chatRoomId: room.id, userId, leftAt, actorUserId, reason });
    if (!left) return null;
    const line = await this.chat.recordSystemLine(tx, { chatRoomId: room.id, userId, event: 'left', at: leftAt });
    return { line, userId, readNotifications: left.readNotifications };
  }

  private announceTeamChatLeft(left: TeamChatLeft | null) {
    if (!left) return;
    void this.chat.deliverSystemLine(left.line);
    this.chat.announceNotificationsRead(left.userId, left.line.roomId, left.readNotifications);
  }

  private async getActiveTeamMembership(user: V1AuthUser, teamId: string) {
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, status: 'active', deletedAt: null },
      include: {
        memberships: {
          where: { userId: user.id, status: 'active' },
          take: 1,
        },
      },
    });

    if (!team) {
      throw new NotFoundException({
        code: 'NOT_FOUND_OR_ARCHIVED',
        message: '삭제됐거나 볼 수 없는 팀이에요. 목록에서 다시 찾아 주세요.',
      });
    }

    const membership = team.memberships[0];
    if (!membership) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '팀 멤버만 볼 수 있는 화면이에요.',
      });
    }

    return { team, membership };
  }

  private async getManageableTeam(user: V1AuthUser, teamId: string) {
    const { team, membership } = await this.getActiveTeamMembership(user, teamId);
    if (membership.role !== 'owner' && membership.role !== 'manager') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '팀장·매니저만 팀을 관리할 수 있어요.',
      });
    }

    return { team, membership };
  }

  private async getMembershipWithTeam(membershipId: string) {
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: {
        id: membershipId,
        team: { deletedAt: null },
      },
      include: { team: { include: { profile: { select: { memberGoalCount: true } } } } },
    });

    if (!membership) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: '이 팀의 멤버를 찾지 못했어요.',
      });
    }

    return membership;
  }

  private async getJoinApplicationWithTeam(applicationId: string) {
    const application = await this.prisma.v1TeamJoinApplication.findFirst({
      where: {
        id: applicationId,
        team: { deletedAt: null },
      },
      include: { team: true },
    });

    if (!application) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: '삭제됐거나 볼 수 없는 가입 신청이에요. 새로고침해서 확인해 주세요.',
      });
    }

    return application;
  }

  /** owner·manager 가 아니면 PERMISSION_DENIED. 통과하면 그 역할을 돌려준다(감사 기록의 행위자 역할). */
  async assertManagerOrOwner(user: V1AuthUser, teamId: string) {
    return this.getManagementActor(user, teamId);
  }

  // owner/manager 멤버십 단일 조회 소스 — 권한 검증 + 행위자 role 반환
  private async getManagementActor(
    user: V1AuthUser,
    teamId: string,
  ): Promise<'owner' | 'manager'> {
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: { teamId, userId: user.id, role: { in: ['owner', 'manager'] }, status: 'active' },
      select: { role: true },
    });

    if (!membership) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '팀장·매니저만 할 수 있어요.',
      });
    }
    return membership.role as 'owner' | 'manager';
  }

  private assertActiveAccount(user: V1AuthUser) {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: '지금 계정 상태에서는 팀을 바꿀 수 없어요.',
      });
    }
  }

  private assertMemberGoalFitsCurrentMembers(memberGoalCount: number | null | undefined, memberCount: number) {
    if (memberGoalCount != null && memberGoalCount < memberCount) {
      throw validationError('정원은 지금 팀원 수보다 적게 정할 수 없어요.', 'memberGoalCount');
    }
  }

  private assertTeamHasCapacity(team: TeamCapacityLike) {
    if (isTeamFull(team)) {
      throw stateConflict(TEAM_FULL_MESSAGE, 'TEAM_FULL');
    }
  }

  /** 팀원을 늘리기 직전, 팀 행을 잠그고 다시 센다 — 승인·초대 수락이 동시에 들어와도 정원을 넘지 않는다. */
  private async assertSeatForNewMember(tx: Prisma.TransactionClient, teamId: string) {
    await tx.$queryRaw`SELECT id FROM v1_teams WHERE id = ${teamId} FOR UPDATE`;
    const team = await tx.v1Team.findUniqueOrThrow({
      where: { id: teamId },
      select: { memberCount: true, profile: { select: { memberGoalCount: true } } },
    });
    this.assertTeamHasCapacity(team);
  }

  private async validateMasterRefs(sportId: string, regionId: string | null) {
    const sport = await this.prisma.v1Sport.findFirst({
      where: { id: sportId, isActive: true },
      select: { id: true },
    });
    if (!sport) {
      throw validationError('선택한 종목을 사용할 수 없어요. 다른 종목을 골라 주세요.', 'sportId');
    }

    if (regionId) {
      const region = await this.prisma.v1Region.findFirst({
        where: { id: regionId, isActive: true, level: { in: [1, 2] } },
        select: { id: true },
      });
      if (!region) {
        throw validationError('선택한 지역을 사용할 수 없어요. 시·도 또는 시·군·구 단위 지역을 골라 주세요.', 'regionId');
      }
    }
  }

  private teamInclude(user: V1AuthUser | null) {
    return {
      // code 는 팀 상세 상단 배너의 종목 색(웹 v1-sport-accent)에 쓴다.
      sport: { select: { id: true, name: true, code: true } },
      region: { select: { id: true, name: true, parent: { select: { name: true } } } },
      profile: {
        select: {
          logoUrl: true,
          coverImageUrl: true,
          description: true,
          placeName: true,
          placeAddress: true,
          placeLatitude: true,
          placeLongitude: true,
          placeProvider: true,
          placeProviderId: true,
          activityNote: true,
          activityDays: true,
          activityFrequency: true,
          activityTimeSlots: true,
          activityTypes: true,
          skillNote: true,
          minSportLevel: { select: { id: true, code: true, name: true, sortOrder: true, sportId: true } },
          maxSportLevel: { select: { id: true, code: true, name: true, sortOrder: true, sportId: true } },
          genderRule: true,
          memberGoalCount: true,
          membershipFee: true,
        },
      },
      memberships: {
        where: user ? { OR: [{ status: 'active' }, { userId: user.id }] } : { status: 'active' },
        include: {
          user: {
            select: {
              profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
            },
          },
        },
        orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
      },
      joinApplications: user
        ? {
            where: { applicantUserId: user.id },
            orderBy: { createdAt: 'desc' },
            take: 1,
          }
        : false,
      trustScore: { select: { trustState: true, mannerScore: true, matchCount: true } },
      ownerUser: {
        select: {
          id: true,
          profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
        },
      },
      recruitment: { select: { positions: true, ageGroups: true, gender: true, message: true, startedAt: true, endsAt: true, closedAt: true } },
    } satisfies Prisma.V1TeamInclude;
  }

  /** List cards only read the viewer's own membership; the detail include keeps every active member. */
  private teamListInclude(user: V1AuthUser | null) {
    const { memberships: _detailMemberships, ...rest } = this.teamInclude(user);
    return {
      ...rest,
      memberships: user ? { where: { userId: user.id }, select: { id: true, userId: true, role: true, status: true } } : false,
    } satisfies Prisma.V1TeamInclude;
  }

  /** 팀 목록의 조건. 모집 중 목록(team-recruitment.service)도 같은 조건을 쓴다. */
  teamListWhere(query: Pick<TeamsQueryDto, 'sportId' | 'regionId' | 'genderRule' | 'levelCodes' | 'joinPolicy' | 'query'>): Prisma.V1TeamWhereInput {
    return {
      status: 'active',
      deletedAt: null,
      ...(query.sportId ? { sportId: query.sportId } : {}),
      // 시/도(레벨1) regionId를 고르면 하위 구/군(레벨2)도 함께 담는다 — matches.service.ts
      // list()와 동일한 이유(팀의 regionId도 실제로는 구/군 단위).
      ...(query.regionId
        ? { region: { OR: [{ id: query.regionId }, { parentId: query.regionId }] } }
        : {}),
      ...(query.genderRule ? { AND: [getTeamGenderRuleWhere(query.genderRule)] } : {}),
      ...teamLevelCodeWhere(parseLevelCodes(query.levelCodes)),
      ...(query.joinPolicy ? { joinPolicy: query.joinPolicy } : {}),
      ...(query.query
        ? {
            OR: [
              { name: { contains: query.query, mode: 'insensitive' } },
              { profile: { description: { contains: query.query, mode: 'insensitive' } } },
              { profile: { activityNote: { contains: query.query, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
  }

  private toListItem(team: TeamListRow, user: V1AuthUser | null, liveTrust: RevealedTeamTrust | undefined, recentMatchCount: number) {
    const viewer = this.getViewer(team, user);
    return {
      id: team.id,
      teamId: team.id,
      name: team.name,
      logoUrl: team.profile?.logoUrl ?? null,
      coverImageUrl: team.profile?.coverImageUrl ?? null,
      sportName: team.sport.name,
      sport: { sportId: team.sport.id, name: team.sport.name },
      regionName: formatRegionDisplayName(team.region),
      region: team.region ? { regionId: team.region.id, name: team.region.name, parentName: team.region.parent?.name ?? null } : null,
      introductionPreview: team.profile?.description ? team.profile.description.slice(0, 120) : null,
      activityAreaText: team.profile?.activityNote ?? null,
      activityDays: team.profile?.activityDays ?? [],
      activityFrequency: team.profile?.activityFrequency ?? null,
      activityTimeSlots: team.profile?.activityTimeSlots ?? [],
      activityTypes: team.profile?.activityTypes ?? [],
      activityMemo: team.profile?.activityNote ?? null,
      activitySummary: formatTeamActivitySummary(team.profile),
      skillLevelText: team.profile?.skillNote ?? null,
      levelLabel: formatLevelRange(team.profile?.minSportLevel, team.profile?.maxSportLevel, team.profile?.skillNote),
      minLevel: team.profile?.minSportLevel ? { code: team.profile.minSportLevel.code, name: team.profile.minSportLevel.name } : null,
      maxLevel: team.profile?.maxSportLevel ? { code: team.profile.maxSportLevel.code, name: team.profile.maxSportLevel.name } : null,
      genderRule: team.profile?.genderRule ?? null,
      memberGoalCount: team.profile?.memberGoalCount ?? null,
      joinPolicy: team.joinPolicy,
      memberCount: team.memberCount,
      // 최근 3개월 공개·공식 경기 수(팀 전적과 같은 기준). 경기가 없으면 0 — 카드가 '0경기'를 그대로 보여 준다.
      recentMatchCount,
      // 사이트맵 lastmod. 팀 수정은 이 행을 함께 갱신한다(수정 폼의 낙관적 락 버전과 같은 값).
      updatedAt: team.updatedAt.toISOString(),
      trustState: liveTrust?.trustState ?? team.trustScore?.trustState ?? 'none',
      viewerRole: viewer.role,
      viewerJoinState: viewer.joinState,
      // 팀원 모집 중이면 포지션·한 줄 소개·기간(카드의 '모집 중' 배지). 아니면 null.
      recruitment: recruitmentSummary(team.recruitment, team, new Date()),
      owner: {
        userId: team.ownerUser.id,
        displayName: team.ownerUser.profile?.nickname ?? team.ownerUser.profile?.displayName ?? '팀장',
        profileImageUrl: team.ownerUser.profile?.profileImageUrl ?? null,
      },
    };
  }

  private getViewer(team: TeamListRow, user: V1AuthUser | null) {
    if (!user) {
      return {
        role: 'none',
        membershipId: null,
        joinState: 'none',
        canRequestJoin: false,
        disabledReason: 'LOGIN_REQUIRED',
        manageRoute: null,
      };
    }

    const membership = team.memberships?.find(
      (item) => item.userId === user.id && item.status === 'active',
    );
    if (membership) {
      return {
        role: membership.role,
        membershipId: membership.id,
        joinState: 'member',
        canRequestJoin: false,
        disabledReason: 'ALREADY_MEMBER',
        manageRoute:
          membership.role === 'owner' || membership.role === 'manager'
            ? `/teams/${team.id}/members`
            : null,
      };
    }

    const application = team.joinApplications[0];
    if (application) {
      return {
        role: 'none',
        membershipId: null,
        joinState: application.status === 'approved' ? 'approved' : application.status,
        canRequestJoin: application.status !== 'requested',
        disabledReason: application.status === 'requested' ? 'ALREADY_REQUESTED' : null,
        manageRoute: null,
      };
    }

    const full = isTeamFull(team);
    return {
      role: 'none',
      membershipId: null,
      joinState: 'none',
      canRequestJoin: team.joinPolicy === 'approval_required' && !full,
      disabledReason: team.joinPolicy !== 'approval_required' ? 'JOIN_CLOSED' : full ? 'TEAM_FULL' : null,
      manageRoute: null,
    };
  }

  /**
   * 내 팀 중 하나라도 이 팀에 컨택을 보낼 수 있는가. 보낼 수 없는 사유 셋(차단·closed·모집 중 아님)을
   * 한 값으로 합치므로 발신자가 컨택 거절 뒤 알게 되는 것과 정보량이 같다(스펙 §8(b)) — 원시
   * contactPolicy 는 여전히 운영진에게만 내려간다. 조회는 사유와 무관하게 같은 횟수로 돌린다.
   * 보낼 팀이 없는 비로그인·팀원 viewer 에게는 undefined 라 버튼 자체가 없다.
   */
  private async canSendContactTo(
    user: V1AuthUser | null,
    team: TeamWithRelations,
    viewer: ReturnType<TeamsService['getViewer']>,
  ): Promise<boolean | undefined> {
    if (!user || viewer.role !== 'none') return undefined;
    const senders = await this.prisma.v1TeamMembership.findMany({
      where: {
        userId: user.id,
        status: 'active',
        role: { in: ['owner', 'manager'] },
        teamId: { not: team.id },
        team: { status: 'active', deletedAt: null },
      },
      select: { teamId: true },
    });
    if (senders.length === 0) return undefined;

    const senderIds = senders.map((sender) => sender.teamId);
    const [blocks, recruiting] = await Promise.all([
      this.prisma.v1TeamContactBlock.findMany({
        where: {
          OR: [
            { teamId: team.id, blockedTeamId: { in: senderIds } },
            { teamId: { in: senderIds }, blockedTeamId: team.id },
          ],
        },
        select: { teamId: true, blockedTeamId: true },
      }),
      this.prisma.v1TeamMatch.findFirst({
        where: contactRecruitingWhere(team.id),
        select: { id: true },
      }),
    ]);

    const policyAccepts =
      team.contactPolicy === 'open' || (team.contactPolicy === 'recruiting_only' && recruiting !== null);
    if (!policyAccepts) return false;
    const blockedSenders = new Set(blocks.flatMap((block) => [block.teamId, block.blockedTeamId]));
    return senderIds.some((senderId) => !blockedSenders.has(senderId));
  }

  private canViewMembers(
    team: TeamWithRelations,
    viewer: ReturnType<TeamsService['getViewer']>,
  ) {
    if (viewer.role === 'owner' || viewer.role === 'manager' || viewer.role === 'member') return true;
    return team.membersVisible;
  }
}

type ActivityProfileLike = {
  activityNote?: string | null;
  activityDays?: string[] | null;
  activityFrequency?: string | null;
  activityTimeSlots?: string[] | null;
  activityTypes?: string[] | null;
} | null | undefined;

const ACTIVITY_DAY_LABELS: Record<string, string> = {
  mon: '월',
  tue: '화',
  wed: '수',
  thu: '목',
  fri: '금',
  sat: '토',
  sun: '일',
};

const ACTIVITY_FREQUENCY_LABELS: Record<string, string> = {
  weekly_1: '주 1회',
  weekly_2: '주 2회',
  weekly_3: '주 3회',
  weekly_4_plus: '주 4회 이상',
  biweekly_1: '격주 1회',
  irregular: '비정기',
};

const ACTIVITY_TIME_SLOT_LABELS: Record<string, string> = {
  morning: '오전',
  lunch: '점심',
  afternoon: '오후',
  evening: '저녁',
  late_night: '심야',
};

const ACTIVITY_TYPE_LABELS: Record<string, string> = {
  regular_meetup: '정기 모임',
  friendly_match: '친선 경기',
  team_match: '팀매치',
  tournament_prep: '대회 준비',
  training: '훈련/레슨',
  free_participation: '자유 참여',
  beginner_friendly: '초보 환영',
  competitive: '실력 중심',
};

/**
 * 팀 카드 한 줄 요약 — 구조화된 활동 값(요일·시간대·빈도·유형) + 팀이 직접 쓴 메모.
 *
 * 메모가 구조화된 값을 다시 말하는 경우가 흔하다. alpha 실측(2026-09-07) 결과 활동 줄
 * 7개 중 4개가 그랬다:
 *
 *   요일 '수·일' + 시간대 '저녁' + 메모 '매주 수·일 저녁 · 서울 송파구'
 *   → "수·일 · 저녁 · 매주 수·일 저녁 · 서울 송파구"
 *
 * 같은 정보를 두 번 말하면서 카드 한 줄을 통째로 더 먹는다. 그래서 **메모가 이미 담고 있는
 * 구조화된 조각은 빼고** 메모 쪽을 남긴다 — 메모가 더 구체적이기 때문이다(위 예에서 '매주',
 * '서울 송파구'는 구조화된 값에 없다).
 *
 * 임의 문자열의 모양을 짐작하지 않는다는 점이 중요하다 — 비교 대상은 **우리가 만든 라벨**이고,
 * 그것이 메모 안에 그대로 들어 있는지만 본다.
 */
function formatTeamActivitySummary(profile: ActivityProfileLike) {
  if (!profile) return null;

  const note = profile.activityNote?.trim() || null;
  const structured = [
    formatActivityDays(profile.activityDays ?? []),
    formatActivityTimeSlots(profile.activityTimeSlots ?? []),
    profile.activityFrequency ? ACTIVITY_FREQUENCY_LABELS[profile.activityFrequency] : null,
    formatActivityTypes(profile.activityTypes ?? []),
  ].filter(Boolean) as string[];

  const parts = [...structured.filter((part) => !noteRepeats(note, part)), ...(note ? [note] : [])];

  if (parts.length > 0) return parts.join(' · ');
  return null;
}

/**
 * 메모가 이 라벨을 이미 말하고 있는가. 공백 차이는 무시한다('수·일 저녁' vs '수·일 · 저녁').
 *
 * **한 글자 라벨은 절대 제외하지 않는다.** 요일은 하루만 고르면 '금' 처럼 한 글자가 되는데,
 * `금액 협의` 같은 메모에 우연히 걸려 **진짜 요일 정보가 사라진다**(#1123 Copilot).
 * 한글은 단어 경계가 없어 정규식으로도 이 우연을 가르기 어려우므로, 그럴 땐 중복을
 * 그대로 두는 쪽을 택한다 — 중복은 보기 나쁠 뿐이지만 삭제는 정보를 잃는다.
 */
function noteRepeats(note: string | null, label: string) {
  if (!note) return false;
  const squash = (value: string) => value.replace(/\s+/g, '');
  const needle = squash(label);
  if (needle.length < 2) return false;
  return squash(note).includes(needle);
}

function formatActivityDays(days: string[]) {
  if (days.length === 0) return null;
  const normalized = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].filter((day) => days.includes(day));
  if (normalized.length === 7) return '매일';
  if (normalized.join(',') === 'mon,tue,wed,thu,fri') return '평일';
  if (normalized.join(',') === 'sat,sun') return '주말';
  return normalized.map((day) => ACTIVITY_DAY_LABELS[day]).filter(Boolean).join('·') || null;
}

function formatActivityTimeSlots(slots: string[]) {
  return slots.map((slot) => ACTIVITY_TIME_SLOT_LABELS[slot]).filter(Boolean).join('/') || null;
}

function formatActivityTypes(types: string[]) {
  return types.map((type) => ACTIVITY_TYPE_LABELS[type]).filter(Boolean).join('/') || null;
}

export function formatRegionDisplayName(region?: { name: string; parent?: { name: string } | null } | null) {
  if (!region) return null;
  return region.parent?.name ? `${region.parent.name} ${region.name}` : `${region.name} 전체`;
}

/**
 * 커서(`id`)로 이어 읽으므로 순서가 매번 같아야 한다. 생성 시각이 같은 팀(시드·일괄 생성)이 있으면 그 사이 순서가
 * 요청마다 달라져 "더 보기"에서 같은 팀이 두 번 나오거나 빠졌다(MD-QA #176) — 마지막에 `id` 로 순서를 정한다.
 */
function getTeamOrderBy(sort: TeamsQueryDto['sort']): Prisma.V1TeamOrderByWithRelationInput[] {
  if (sort === 'member_count') return [{ memberCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];
  return [{ createdAt: 'desc' }, { id: 'desc' }];
}

function getTeamGenderRuleWhere(genderRule: NonNullable<TeamsQueryDto['genderRule']>): Prisma.V1TeamWhereInput {
  if (genderRule === '무관' || genderRule === '성별 무관') {
    return {
      OR: [
        { profile: { genderRule: { in: ['성별 무관', '무관'] } } },
        { profile: { genderRule: null } },
      ],
    };
  }

  return { profile: { genderRule } };
}

function normalizeProfileGender(value: string | null | undefined): 'male' | 'female' | null {
  return value === 'male' || value === 'female' ? value : null;
}

function teamLevelCodeWhere(levelCodes: ReturnType<typeof parseLevelCodes>): Prisma.V1TeamWhereInput {
  if (levelCodes.length === 0) return {};

  return {
    profile: {
      OR: levelCodes.map((code) => {
        const order = SPORT_LEVEL_CODES.indexOf(code);
        return {
          minSportLevel: { is: { code: { in: SPORT_LEVEL_CODES.slice(0, order + 1) } } },
          maxSportLevel: { is: { code: { in: SPORT_LEVEL_CODES.slice(order) } } },
        };
      }),
    },
  };
}

function dissolvedTeamViewer() {
  return {
    role: 'none',
    membershipId: null,
    joinState: 'none',
    canRequestJoin: false,
    disabledReason: 'TEAM_DISSOLVED',
    manageRoute: null,
  };
}

function getJoinReason(
  team: V1Team & TeamCapacityLike,
  viewer: ReturnType<TeamsService['getViewer']>,
  user: V1AuthUser,
) {
  if (user.accountStatus !== 'active') return 'BLOCKED_USER';
  if (team.status !== 'active') return 'TEAM_NOT_ACTIVE';
  if (viewer.joinState === 'member') return 'ALREADY_MEMBER';
  if (viewer.joinState === 'requested') return 'ALREADY_REQUESTED';
  if (team.joinPolicy === 'closed') return 'JOIN_CLOSED';
  if (isTeamFull(team)) return 'TEAM_FULL';
  return 'OK';
}

function isTeamFull(team: TeamCapacityLike) {
  const memberGoalCount = team.profile?.memberGoalCount ?? null;
  return memberGoalCount != null && team.memberCount >= memberGoalCount;
}

function getJoinReasonMessage(reasonCode: string) {
  const messages: Record<string, string> = {
    OK: '가입 신청할 수 있어요.',
    ALREADY_MEMBER: '이미 팀 멤버예요.',
    ALREADY_REQUESTED: '이미 가입 신청해서 승인을 기다리고 있어요.',
    JOIN_CLOSED: '가입 신청이 마감된 팀이에요.',
    TEAM_FULL: TEAM_FULL_MESSAGE,
    TEAM_NOT_ACTIVE: '지금은 가입할 수 없는 팀이에요.',
    BLOCKED_USER: '신청할 수 없는 계정 상태예요.',
  };

  return messages[reasonCode] ?? '가입 신청할 수 없어요.';
}

function validationError(message: string, field: string) {
  return new BadRequestException({
    code: 'VALIDATION_FAILED',
    message,
    details: { field },
  });
}

function stateConflict(message: string, code = 'STATE_CONFLICT') {
  return new ConflictException({
    code,
    message,
  });
}
