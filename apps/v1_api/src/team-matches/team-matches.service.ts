import { excludeUnfilledSlotFixturesWhere } from '../common/competition/unfilled-slot-gate';
import { leagueTeamsVisibleMatchWhere, PUBLIC_COMPETITION_TEAM_MATCH_WHERE } from '../common/competition/competition-visibility';
import { genderRuleColumnFilter, normalizeGenderRule } from '../common/gender-rule';
import { teamMatchChatEntitlementWhere } from '../chat/chat-entitlement';
import { canConfirmTeamMatch, validateTeamMatchDates } from './team-match-dates';
import { assertOpponentCostWithinTotal } from './team-match-cost';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  V1GameSideKey,
  V1GameSourceType,
  V1TeamMatch,
  V1TeamMatchApplication,
} from '@prisma/client';
import { V1AuthUser } from '../auth/v1-auth-user';
import {
  canonicalGameCommandPayloadHash,
  GamesService,
} from '../games/games.service';
import type {
  GameCommandContext,
  GameSourceCreationInput,
} from '../games/games.types';
import { activeChatOperator } from '../chat/platform-team-match-chat';
import { NotificationsService, type NotificationEventType } from '../notifications/notifications.service';
import { formatKstMonthDayTime } from '../common/kst-datetime';
import { decodeReferenceTimeCursor, encodeReferenceTimeCursor } from '../common/pagination/reference-time-cursor';
import { recruitingNowWhere, startsTodayWhere, toSportFacets, totalFromSportFacets } from '../common/pagination/list-facets';
import { dropCursorRow, resumeAfterCursorArgs } from '../common/pagination/resume-after-cursor';
import { isResumableStatePriorityCursor, paginateIdsByStatePriority } from '../league-matches/league-lifecycle-rules';
import { baseListStatusGroup, groupIdsByListStatus, listGroupOrderBy, listStatusGroupsFor, placementByListId, type ListGroupPlacement } from '../common/pagination/list-status-groups';
import { isInPreferredRegion, PREFERRED_REGION_SELECT } from '../common/region/preferred-region';
import { teamMatchListGroup } from './team-match-list-group';
import { PlaceProvider, PlaceView, resolvePlaceSnapshot, toPlaceColumns, toPlaceView } from '../places/place-snapshot';
import { PrismaService } from '../prisma/prisma.service';
import {
  cascadeCancelTeamMatchSchedulesInTx,
  createTeamMatchScheduleInTx,
  syncTeamMatchScheduleInTx,
} from '../team-schedules/team-schedules.service';
import { readTeamMatchCompetitionConfig, readTeamMatchPeriods, readTeamMatchRuleDefaults, readTeamMatchTwoPeriodDefaults, resolveTeamMatchCompetitionConfig, resolveTeamMatchPeriodConfig } from './resolve-team-match-competition-config';
import { readTeamMatchRulesGame, repinTeamMatchRules, teamMatchRulesEditable } from './team-match-rule-repin';
import { hydrateApprovedTeamMatchAwaySnapshot } from './team-match-game-snapshot';
import { assertCreatorProfileComplete } from '../profile/creator-profile.guard';
import { computePublicTeamRatingBatch, computeRevealedTeamTrustBatch } from '../reviews/team-trust-aggregation';
import { formatLevelRange, levelCodeConstraints, parseLevelCodes, resolveSportLevelRange } from '../sports/level-range';
import {
  CancelTeamMatchDto,
  CloseTeamMatchDto,
  MutateTeamMatchDto,
  ReopenTeamMatchDto,
  UpdateTeamMatchDto,
} from './dto/mutate-team-match.dto';
import {
  ApproveTeamMatchApplicationDto,
  CreateTeamMatchApplicationDto,
  ListTeamMatchApplicationsQueryDto,
  RejectTeamMatchApplicationDto,
  WithdrawTeamMatchApplicationDto,
} from './dto/team-match-application.dto';
import { MyTeamMatchesQueryDto, TeamMatchEligibilityQueryDto, TeamMatchesQueryDto } from './dto/team-matches-query.dto';

type TeamMatchWithRelations = V1TeamMatch & {
  sport: { id: string; name: string };
  minSportLevel: { id: string; code: string; name: string; sortOrder: number; sportId: string } | null;
  maxSportLevel: { id: string; code: string; name: string; sortOrder: number; sportId: string } | null;
  region: { id: string; name: string } | null;
  hostTeam: {
    id: string;
    name: string;
    ownerUserId: string;
    status: string;
    sport: { id: string; name: string };
    profile: {
      logoUrl: string | null;
      skillNote: string | null;
      minSportLevel: { name: string } | null;
      maxSportLevel: { name: string } | null;
    } | null;
    trustScore: {
      trustState: 'verified' | 'estimated' | 'sample' | 'none';
      mannerScore: Prisma.Decimal | number | null;
    } | null;
    memberships: Array<{ id: string; userId: string; role: 'owner' | 'manager' | 'member'; status: string }>;
  } | null;
  approvedApplicantTeam: {
    id: string;
    name: string;
    sport: { id: string; name: string };
    profile: {
      logoUrl: string | null;
      skillNote: string | null;
      minSportLevel: { name: string } | null;
      maxSportLevel: { name: string } | null;
    } | null;
    trustScore: {
      trustState: 'verified' | 'estimated' | 'sample' | 'none';
      mannerScore: Prisma.Decimal | number | null;
    } | null;
    memberships: Array<{ userId: string; role: 'owner' | 'manager' | 'member'; status: string }>;
  } | null;
  applications: Array<V1TeamMatchApplication & { applicantTeam: { id: string; name: string } }>;
  game: { id: string } | null;
  field?: { name: string } | null;
  // teamMatchInclude() 와 짝을 이루는 **손으로 쓴** 타입이라, include 를 넓혀도 여기를
  // 함께 고치지 않으면 컴파일이 깨진다(실제로 CI 가 TS2551 로 잡았다).
  league: { id: string; title: string } | null;
};

@Injectable()
export class TeamMatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly games: GamesService,
  ) {}

  async list(user: V1AuthUser | null, query: TeamMatchesQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const now = new Date();
    // 구간 경계는 첫 페이지에서 정해 커서로 이어받는다. `now` 는 가시성 조건 전용이다.
    const { cursor, referenceTime: splitAt } = decodeReferenceTimeCursor(query.cursor, now);
    const where = this.listWhere(query, now, user?.id);
    // 묶음 순서(list-status-groups.ts): 진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기 → 일정 미정.
    // 묶음은 행마다 카드와 같은 기준으로 정하고(teamMatchListGroup), 묶음 안 순서만 DB 정렬로 읽는다.
    // 커서는 "<묶음>:<id>@<기준 시각>"이라 다음 페이지도 첫 페이지 시각으로 같은 묶음을 만든다.
    // 활동 지역 우선(preferRegionId)이면 각 묶음 앞에 "내 지역" 하위 묶음이 서서, 묶음 순서는 그대로 두고 묶음 안에서만 내 지역이 먼저다.
    // ponytail: 공개 범위 전체의 id·상태를 매 요청 읽는다 — 공개 목록이 수천 건을 넘으면 묶음을 컬럼으로 저장하는 쪽으로.
    const preferRegionId = query.preferRegionId || undefined;
    const statusGroups = listStatusGroupsFor(preferRegionId !== undefined);
    const [candidates, counts] = await Promise.all([
      this.prisma.v1TeamMatch.findMany({
        where,
        select: {
          id: true,
          status: true,
          startAt: true,
          endAt: true,
          deadlineAt: true,
          approvedApplicantTeamId: true,
          leagueId: true,
          tournamentId: true,
          game: { select: { state: true } },
          ...PREFERRED_REGION_SELECT,
        },
      }),
      query.includeFacets && !isResumableStatePriorityCursor(cursor, statusGroups) ? this.countListFacets(query, now, user?.id) : Promise.resolve(null),
    ]);
    const idsByGroup = groupIdsByListStatus(
      candidates,
      (row) => teamMatchListGroup(row, splitAt),
      preferRegionId === undefined ? undefined : (row) => isInPreferredRegion(row, preferRegionId),
    );
    const placements = placementByListId(idsByGroup);
    const { items: teamMatches, hasNext, nextCursor } = await paginateIdsByStatePriority({
      stateGroups: statusGroups,
      limit,
      cursor,
      fetchGroupIds: async (group, page) => {
        const ids = idsByGroup.get(group) ?? [];
        if (ids.length === 0) return [];
        const rows = await this.prisma.v1TeamMatch.findMany({
          where: { id: { in: ids } },
          orderBy: listGroupOrderBy(baseListStatusGroup(group), query.sort),
          ...resumeAfterCursorArgs(page.cursorId, page.take),
          select: { id: true },
        });
        return dropCursorRow(rows, page.cursorId, page.take).map((row) => row.id);
      },
      loadByIds: (ids) => this.prisma.v1TeamMatch.findMany({ where: { id: { in: ids } }, include: this.teamMatchInclude(user) }),
    });

    const pageItems = teamMatches.map((teamMatch) => {
      assertTeamMatchPublicInvariant(teamMatch);
      return teamMatch;
    });

    // 캐시(V1TeamTrustScore)는 72시간 경과만으로는 안 갱신될 수 있으므로 이 페이지에 등장하는
    // hostTeam들의 신뢰점수를 배치 1회 호출로 live 재계산해 덮어쓴다 (N+1 방지, computeRevealedTeamTrustBatch 참조).
    const hostTeamIds = [...new Set(pageItems.map((teamMatch) => teamMatch.hostTeamId).filter((teamId): teamId is string => teamId !== null))];
    const [trustByHostTeam, winsByHostTeam] = await Promise.all([
      computeRevealedTeamTrustBatch(this.prisma, hostTeamIds),
      this.loadOfficialWinCounts(hostTeamIds),
    ]);
    for (const teamMatch of pageItems) {
      if (!teamMatch.hostTeam || !teamMatch.hostTeamId) continue;
      const trust = trustByHostTeam.get(teamMatch.hostTeamId);
      teamMatch.hostTeam.trustScore = trust
        ? {
            trustState: trust.trustState,
            mannerScore: trust.mannerScore == null ? null : new Prisma.Decimal(trust.mannerScore),
          }
        : null;
    }

    return {
      items: pageItems.map((teamMatch) =>
        this.toListItem(teamMatch, user, teamMatch.hostTeamId ? winsByHostTeam.get(teamMatch.hostTeamId) ?? 0 : 0, placements.get(teamMatch.id)!),
      ),
      pageInfo: {
        nextCursor: encodeReferenceTimeCursor(nextCursor, splitAt),
        hasNext,
        // 건수는 요청(includeFacets)한 첫 페이지에만 싣는다. 해석되지 않는 커서는 첫 페이지로 읽는다.
        ...(counts ? { totalCount: counts.totalCount } : {}),
      },
      ...(counts ? { facets: counts.facets } : {}),
    };
  }

  /**
   * 첫 페이지 칩 건수. 종목 건수는 종목 필터만 뺀 where 로 센다. today/recruiting 은 나머지 필터는 그대로 두고
   * 해당 토글을 켠 건수라서, 토글이 꺼져 있어도 칩이 "켜면 몇 건인지"를 말한다.
   * 전체 건수는 종목 건수에서 얻어 쿼리는 세 번이다.
   */
  private async countListFacets(query: TeamMatchesQueryDto, now: Date, userId?: string) {
    const [sportRows, today, recruiting] = await Promise.all([
      this.prisma.v1TeamMatch.groupBy({
        by: ['sportId'],
        where: this.listWhere({ ...query, sportId: undefined }, now, userId),
        _count: { _all: true },
      }),
      this.prisma.v1TeamMatch.count({ where: this.listWhere({ ...query, today: true }, now, userId) }),
      this.prisma.v1TeamMatch.count({ where: this.listWhere({ ...query, recruitingOnly: true }, now, userId) }),
    ]);
    const sports = toSportFacets(sportRows);
    return { totalCount: totalFromSportFacets(sports, query.sportId), facets: { sports, today, recruiting } };
  }

  /**
   * 목록·건수가 함께 쓰는 단일 where. 첫 페이지의 totalCount/facets 는 이 함수에 필터를 하나씩 뺀
   * query 를 넣어 세므로, 가시성·삭제·공개 규칙이 목록과 어긋날 수 없다.
   */
  private listWhere(query: TeamMatchesQueryDto, now: Date, userId?: string): Prisma.V1TeamMatchWhereInput {
    const isDefaultDiscovery = query.status === undefined;
    const status = query.status ?? 'recruiting';
    const publicHistoryFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const constraints: Prisma.V1TeamMatchWhereInput[] = [
      ...(query.today ? [startsTodayWhere(now)] : []),
      ...(query.recruitingOnly
        ? [recruitingNowWhere(now), { OR: [{ deadlineAt: null }, { deadlineAt: { gt: now } }] } satisfies Prisma.V1TeamMatchWhereInput]
        : []),
      // 추천순의 모집 글에는 신청 마감을 적용한다. 확정 경기는 진행 중에도 찾을 수 있게 남긴다.
      ...(status === 'recruiting' && query.sort === 'recommended'
        ? [{ OR: [...(isDefaultDiscovery ? [{ status: 'matched' as const }] : []), { deadlineAt: null }, { deadlineAt: { gt: now } }] } satisfies Prisma.V1TeamMatchWhereInput]
        : []),
      ...(query.query
        ? [{
            OR: [
              { title: { contains: query.query, mode: 'insensitive' } },
              { description: { contains: query.query, mode: 'insensitive' } },
              { placeName: { contains: query.query, mode: 'insensitive' } },
              { hostTeam: { name: { contains: query.query, mode: 'insensitive' } } },
              { region: { name: { contains: query.query, mode: 'insensitive' } } },
            ],
          } satisfies Prisma.V1TeamMatchWhereInput]
        : []),
    ];
    if (!isDefaultDiscovery && status === 'closed') {
      constraints.push(deadlineAwareStatusWhere('closed', now));
    }
    if (!isDefaultDiscovery && status === 'recruiting') {
      constraints.push(deadlineAwareStatusWhere('recruiting', now));
    }
    return {
      deletedAt: null,
      OR: [{ tournamentId: null }, { leagueId: { not: null } }],
      AND: [
        PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
        excludeUnfilledSlotFixturesWhere(),
        ...constraints,
        ...(isDefaultDiscovery
          ? [query.sort === 'recommended'
              ? { OR: [{ startAt: { gte: now } }, { status: 'matched' as const }] }
              : {
                  OR: [
                    { status: { in: ['recruiting' as const, 'closed' as const] }, startAt: { gte: now } },
                    { status: 'matched' as const },
                    {
                      status: 'completed' as const,
                      OR: [
                        { completedAt: { gte: publicHistoryFrom } },
                        { completedAt: null, startAt: { gte: publicHistoryFrom } },
                      ],
                    },
                  ],
                }]
          : []),
        {
          OR: [
            { hostTeam: { status: 'active', deletedAt: null } },
            { hostTeamId: null, leagueId: null, tournamentId: null },
          ],
        },
        // 취소·보관된 모집은 status 필터를 직접 지정해도 공개 검색에 노출하지 않는다.
        { status: { notIn: ['cancelled', 'archived'] } },
        ...staleFriendlyTeamMatchWhere(now),
        ...levelCodeConstraints(parseLevelCodes(query.levelCodes)),
        leagueTeamsVisibleMatchWhere(userId),
      ],
      ...(status === 'expired'
        ? { startAt: { lt: now } }
        : isDefaultDiscovery
          ? query.sort === 'recommended'
            ? {
              // Matched games remain discoverable during play until the teams finalize them.
              status: {
                in: ['recruiting', 'matched'],
              },
            }
            : {}
          : status === 'recruiting'
          ? { status }
          : status === 'closed'
          ? {}
          : { status }),
      ...(query.sportId ? { sportId: query.sportId } : {}),
      ...(query.regionId ? { regionId: query.regionId } : {}),
      ...(query.teamId ? { hostTeamId: query.teamId } : {}),
      // 이 목록은 위 OR(tournamentId:null 이거나 leagueId 있음)에서 이미 tournamentId
      // 있는 행을 뺀다 — 그래서 여기서 구분해야 할 건 사실상 "일반(둘 다 null)" 대
      // "리그 경기(leagueId 있음)" 둘뿐이다.
      ...(query.kind === 'friendly'
        ? { leagueId: null }
        : query.kind === 'competition'
          ? { leagueId: { not: null } }
          : {}),
      ...(query.genderRule ? { genderRule: genderRuleColumnFilter(query.genderRule) } : {}),
      // 검색창 placeholder 가 "지역, 팀 이름, 경기조건"을 약속하므로 그 셋을 모두 훑는다.
      // hostTeam·region 이 빠져 있어서 팀 이름이나 지역명으로 검색하면 실제로 존재하는
      // 경기가 0건으로 나왔다.
    };
  }

  async detail(user: V1AuthUser | null, teamMatchId: string) {
    const now = new Date();
    const teamMatch = await this.getPublicTeamMatch(teamMatchId, user, { includeTrust: true, includeCancelledLeague: true });
    const participantTeamIds = [teamMatch.hostTeamId, teamMatch.approvedApplicantTeamId]
      .filter((teamId): teamId is string => teamId !== null);
    const [winsByTeam, ratingsByTeam] = await Promise.all([
      this.loadOfficialWinCounts(participantTeamIds),
      computePublicTeamRatingBatch(this.prisma, participantTeamIds),
    ]);
    const viewer = await this.getViewer(teamMatch, user);
    const periods = teamMatch.competitionConfigVersionId
      ? await readTeamMatchPeriods(this.prisma, teamMatch.competitionConfigVersionId)
      : null;
    // 참가팀을 감추는 리그의 대진은 두 팀의 팀원이 아니면 팀과 경기 기록 id 를 비운다. 404 로 막지 않는 이유:
    // 웹의 서버 렌더가 로그인 정보 없이 이 응답을 읽어, 404 면 팀원도 "없는 경기" 화면을 본다.
    const hideTeams = teamMatch.leagueId !== null && (await this.prisma.v1TeamMatch.count({
      where: { id: teamMatch.id, AND: [leagueTeamsVisibleMatchWhere(user?.id)] },
    })) === 0;
    const apiStatus = this.getApiStatus(teamMatch, now);
    const approvedApplication = teamMatch.applications.find(
      (item) => item.status === 'approved' && item.applicantTeamId === teamMatch.approvedApplicantTeamId,
    );

    return {
      teamMatchId: teamMatch.id,
      // Task 17: null only if a pre-Task-6 row somehow lacks a Game (creation
      // always provisions one in the same transaction), never a legitimate
      // steady-state value.
      gameId: hideTeams ? null : teamMatch.game?.id ?? null,
      title: teamMatch.title,
      description: teamMatch.description,
      imageUrl: teamMatch.imageUrl,
      listImageUrl: teamMatch.listImageUrl,
      sport: { sportId: teamMatch.sport.id, name: teamMatch.sport.name },
      region: { regionId: teamMatch.region.id, name: teamMatch.region.name },
      place: toPlaceView(teamMatch),
      startsAt: teamMatch.startAt,
      endsAt: teamMatch.endAt,
      deadlineAt: teamMatch.deadlineAt,
      status: apiStatus,
      displayState: this.getDisplayState(teamMatch, now),
      lifecycle: {
        canEdit: !teamMatch.leagueId && !teamMatch.tournamentId && ['recruiting', 'closed'].includes(teamMatch.status) && !teamMatch.approvedApplicantTeamId,
        canDelete: !teamMatch.leagueId && !teamMatch.tournamentId && Boolean(viewer.manageRoute) && !teamMatch.approvedApplicantTeamId && ['recruiting', 'closed', 'cancelled'].includes(teamMatch.status) && await this.prisma.v1TeamMatchApplication.count({ where: { teamMatchId } }) === 0,
        canCloseRecruitment: Boolean(viewer.manageRoute) && teamMatch.status === 'recruiting' && (teamMatch.startAt === null || teamMatch.startAt > now),
        canReopenRecruitment: Boolean(viewer.manageRoute) && teamMatch.status === 'closed' && teamMatch.startAt !== null && teamMatch.startAt > now && !(teamMatch.deadlineAt && teamMatch.deadlineAt <= now),
        onHoldReason: null,
      },
      isLive: teamMatch.status === 'matched' && !teamMatch.leagueId && !teamMatch.tournamentId && !!teamMatch.startAt && teamMatch.startAt <= new Date(),
      costNote: teamMatch.costNote,
      // null 이면 일반 팀 매치, 값이 있으면 리그전이다. 프론트는 이 값의 유무로 배지를 건다.
      // Task 166: 여기 함께 싣던 이의 제기 자격 세 필드
      // (disputeDeadline/disputeBlockedReason/openDisputeExists)를 뺐다 — 이의 경로가
      // 사라졌으므로(정본 §4) 그 값을 계산할 근거도, 화면에서 쓸 자리도 없다. 덕분에
      // 리그 대진 상세가 매번 내던 추가 쿼리 3개(공식 리비전·승강 확정·열린 이의)도
      // 함께 사라진다.
      league: teamMatch.league
        ? { leagueId: teamMatch.league.id, title: teamMatch.league.title }
        : null,
      levelLabel: formatLevelRange(teamMatch.minSportLevel, teamMatch.maxSportLevel, teamMatch.formatNote),
      minLevel: teamMatch.minSportLevel ? { code: teamMatch.minSportLevel.code, name: teamMatch.minSportLevel.name } : null,
      maxLevel: teamMatch.maxSportLevel ? { code: teamMatch.maxSportLevel.code, name: teamMatch.maxSportLevel.name } : null,
      rulesText: this.formatMatchConditionsRulesText(teamMatch),
      periods,
      genderRule: normalizeGenderRule(teamMatch.genderRule),
      matchFormat: teamMatch.matchFormat,
      matchStyle: teamMatch.matchStyle,
      uniformColor: teamMatch.uniformColor,
      paymentRequired: false,
      platformManaged: teamMatch.platformManaged,
      hostTeam: !hideTeams && teamMatch.hostTeam && teamMatch.hostTeamId
        ? {
            teamId: teamMatch.hostTeam.id,
            name: teamMatch.hostTeam.name,
            logoUrl: teamMatch.hostTeam.profile?.logoUrl ?? null,
            sportName: teamMatch.hostTeam.sport?.name ?? null,
            levelLabel: formatLevelRange(
              teamMatch.hostTeam.profile?.minSportLevel,
              teamMatch.hostTeam.profile?.maxSportLevel,
              teamMatch.hostTeam.profile?.skillNote,
            ),
            trustState: teamMatch.hostTeam.trustScore?.trustState ?? 'none',
            ratingScore: ratingsByTeam.get(teamMatch.hostTeam.id)?.ratingScore ?? null,
            ratingCount: ratingsByTeam.get(teamMatch.hostTeam.id)?.ratingCount ?? 0,
            mannerScore:
              teamMatch.hostTeam.trustScore?.mannerScore == null
                ? null
                : Number(teamMatch.hostTeam.trustScore.mannerScore),
            wins: winsByTeam.get(teamMatch.hostTeamId) ?? 0,
            ownerUserId: teamMatch.hostTeam.ownerUserId,
          }
        : null,
      approvedOpponentTeam:
        !hideTeams && approvedApplication && teamMatch.approvedApplicantTeam
          ? {
              teamId: teamMatch.approvedApplicantTeam.id,
              name: teamMatch.approvedApplicantTeam.name,
              logoUrl: teamMatch.approvedApplicantTeam.profile?.logoUrl ?? null,
              sportName: teamMatch.approvedApplicantTeam.sport?.name ?? null,
              levelLabel: formatLevelRange(
                teamMatch.approvedApplicantTeam.profile?.minSportLevel,
                teamMatch.approvedApplicantTeam.profile?.maxSportLevel,
                teamMatch.approvedApplicantTeam.profile?.skillNote,
              ),
              trustState: teamMatch.approvedApplicantTeam.trustScore?.trustState ?? 'none',
              ratingScore: ratingsByTeam.get(teamMatch.approvedApplicantTeam.id)?.ratingScore ?? null,
              ratingCount: ratingsByTeam.get(teamMatch.approvedApplicantTeam.id)?.ratingCount ?? 0,
              mannerScore:
                teamMatch.approvedApplicantTeam.trustScore?.mannerScore == null
                  ? null
                  : Number(teamMatch.approvedApplicantTeam.trustScore.mannerScore),
              wins: winsByTeam.get(teamMatch.approvedApplicantTeam.id) ?? 0,
              applicationId: approvedApplication.id,
            }
          : null,
      viewer,
    };
  }

  /**
   * #3 1단계: 새 Venue 테이블 없이, 이 팀이 호스트로 과거에 실제로 입력했던 장소를
   * 최근 것부터 최대 5개 돌려준다. 위저드의 장소 입력창 포커스 시 칩으로
   * 노출해 탭 한 번으로 채울 수 있게 한다. 팀 관리자만 조회할 수 있게
   * assertCanManageTeam로 게이팅(생성 권한과 동일한 기준).
   *
   * Prisma `distinct`는 Postgres `DISTINCT ON`으로 컴파일되는데, 이때
   * `orderBy`가 distinct 필드로 시작해야 한다 — `distinct: ['placeName']` +
   * `orderBy: { createdAt: 'desc' }` 조합은 "최근순 distinct 장소"라는 의도와
   * 어긋난다(league-match-admin.service.ts의 loadRecentVenues와 동일한
   * 이유로, 넉넉히 가져온 뒤 애플리케이션에서 dedup한다).
   */
  async recentVenues(user: V1AuthUser, teamId: string) {
    await this.assertCanManageTeam(user.id, teamId);
    const rows = await this.prisma.v1TeamMatch.findMany({
      where: {
        hostTeamId: teamId,
        deletedAt: null,
        // This picker belongs to friendly/regular-league team matches. A
        // canonical tournament match has its field/place managed by tournament
        // operations and must not leak into the generic team-match form.
        OR: [{ tournamentId: null }, { leagueId: { not: null } }],
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { placeName: true, placeAddress: true, placeLatitude: true, placeLongitude: true, placeProvider: true, placeProviderId: true },
    });
    // 레거시 행에 앞뒤 공백이 섞여 있을 수 있어 trim 후 dedup한다(league-match-admin
    // .service.ts의 loadRecentVenues와 동일한 방어) — 안 하면 공백만 다른 "중복" 장소가
    // 서로 다른 칩으로 뜨거나, 공백뿐인 값이 빈 칩으로 렌더될 수 있다.
    const seen = new Set<string>();
    const items: (Omit<PlaceView, 'name' | 'address'> & { placeName: string; addressText: string | null })[] = [];
    for (const row of rows) {
      if (row.placeName === null) continue;
      const placeName = row.placeName.trim();
      if (!placeName || seen.has(placeName)) continue;
      seen.add(placeName);
      items.push({
        placeName,
        addressText: row.placeAddress,
        latitude: row.placeLatitude,
        longitude: row.placeLongitude,
        provider: row.placeProvider as PlaceProvider | null,
        providerPlaceId: row.placeProviderId,
      });
      if (items.length >= 5) break;
    }
    return { items };
  }

  async ruleOptions(user: V1AuthUser, teamId: string) {
    this.assertActiveAccount(user);
    const membership = await this.assertCanManageTeam(user.id, teamId);
    const defaults = await readTeamMatchRuleDefaults(this.prisma, membership.team.sportId);
    if (!defaults.current) throw new ConflictException({ code: defaults.blockedReason, message: '이 종목에 단판·전후반으로 변경할 수 있는 활성 경기 설정이 필요해요.' });
    const current = defaults.current;
    return {
      hostTeamId: teamId, sportId: membership.team.sportId, competitionConfigVersionId: current.id,
      periods: current.config.periods, twoPeriodDefaults: await readTeamMatchTwoPeriodDefaults(this.prisma, current),
    };
  }

  async applicationEligibility(
    user: V1AuthUser,
    teamMatchId: string,
    query: TeamMatchEligibilityQueryDto,
  ) {
    const teamMatch = await this.getPublicTeamMatch(teamMatchId, user);
    const manageableTeams = await this.getUserManageableTeams(user.id, query.teamId);
    // 자격 판정은 createApplication 의 가드와 **같은 사실**(신청 원장)을 봐야 한다.
    // 종전엔 화면용 include(teamMatchInclude)의 applications 로 판정했는데 그 목록은
    // `OR:[{status:'approved'},{appliedByUserId: 나}]` 로 걸러져 있어, 같은 팀의 **다른
    // 매니저**가 낸 requested 신청서가 아예 안 보였다 → 그 팀이 eligible:true 로 내려가
    // 화면에 '{팀}으로 신청' 버튼이 떴고, 누르면 createApplication 의 가드가 409
    // ALREADY_REQUESTED 를 던졌다(그 전에는 unique 제약에 걸려 raw 500). 눌러야만 알 수
    // 있고 몇 번을 눌러도 결과가 같은 막다른 길이었다.
    // 같은 원장 + 같은 판정 함수(judgeApplicationAttempt)를 쓰면 두 곳이 갈릴 수 없다.
    // 대가는 이 엔드포인트의 쿼리 1개(teamMatchId 인덱스 조회) 추가다.
    const ledger = await readTeamMatchApplicationLedger(this.prisma, teamMatch.id);

    return {
      teamMatchId: teamMatch.id,
      requiresApproval: true,
      requiresPayment: false,
      teams: manageableTeams.map((team) => {
        const { reasonCode, teamApplication } = judgeApplicationAttempt(teamMatch, ledger, user.id, team.id, team.sportId);
        return {
          teamId: team.id,
          name: team.name,
          // 신청 팀 고르기 화면이 팀이 등록한 엠블럼을 그대로 그리도록 함께 내려준다 — 이게 없으면
          // 화면은 팀 id 로 만든 임시 무늬(identicon)만 그릴 수 있다. 엠블럼이 없는 팀은 null.
          logoUrl: team.profile?.logoUrl ?? null,
          role: team.memberships[0]?.role ?? 'member',
          eligible: reasonCode === 'OK',
          reasonCode,
          // 같은 팀의 신청서는 이 팀 매니저 누구나 철회할 수 있다(withdrawApplication 도
          // applicantTeamId 로 권한을 본다) — 그래서 동료가 낸 신청서의 id 를 그대로
          // 내려주는 것이 막다른 길의 출구다. 화면은 이 id 로 '신청 취소' CTA 를 만든다.
          applicationId: teamApplication?.id ?? null,
        };
      }),
    };
  }

  async myTeamMatches(user: V1AuthUser, query: MyTeamMatchesQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const memberships = await this.prisma.v1TeamMembership.findMany({
      where: { userId: user.id, status: 'active', ...(query.teamId ? { teamId: query.teamId } : {}) },
      select: { teamId: true, role: true },
    });
    const teamIds = memberships.map((membership) => membership.teamId);
    const manageableTeamIds = new Set(
      memberships
        .filter((membership) => membership.role === 'owner' || membership.role === 'manager')
        .map((membership) => membership.teamId),
    );
    // 직접 만든 이력은 이후 팀에서 탈퇴했더라도 남아야 한다. hosted/applied/all 은 현재
    // 소속 팀이 없으면 관계 자체가 없지만, created 는 V1TeamMatch.createdByUserId 로 조회한다.
    if (teamIds.length === 0 && query.scope !== 'created') {
      return { items: [], pageInfo: { nextCursor: null, hasNext: false } };
    }

    // status 는 두 계열이 섞여 있다: 매치 상태(recruiting~expired)는 teamMatch.status 로,
    // 신청 상태(requested~withdrawn)는 "내 신청"의 상태로 필터한다.
    const applicationStatusFilter =
      (['requested', 'approved', 'rejected', 'withdrawn'] as const).find((status) => status === query.status) ?? null;
    // 신청 상태를 제외한 나머지도 리터럴 배열로 좁힌다 — query.status 를 그대로 쓰면 타입이
    // 10개 값 union 이라 where.status(V1TeamMatchStatus)에 대입이 안 된다.
    const matchStatusFilter =
      (['recruiting', 'closed', 'matched', 'cancelled', 'completed', 'expired'] as const).find(
        (status) => status === query.status,
      ) ?? null;
    const now = new Date();
    if (query.scope === 'created' && applicationStatusFilter) {
      return { items: [], pageInfo: { nextCursor: null, hasNext: false } };
    }

    // 신청 상태는 호스트로 참여한 매치에는 성립하지 않으므로 hosted 분기를 제외한다
    // (scope=hosted + 신청 상태 조합은 OR: [] → 빈 결과).
    const includeHosted = (!query.scope || query.scope === 'all' || query.scope === 'hosted') && !applicationStatusFilter;
    const includeApplied = !query.scope || query.scope === 'all' || query.scope === 'applied';
    const includeCreated = query.scope === 'created' && !applicationStatusFilter;
    const teamMatches = await this.prisma.v1TeamMatch.findMany({
      where: {
        deletedAt: null,
        AND: [
          { status: { notIn: ['cancelled', 'archived'] } },
          { OR: [{ tournamentId: null }, { leagueId: { not: null } }] },
          PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
          excludeUnfilledSlotFixturesWhere(),
          ...(matchStatusFilter === 'closed' || matchStatusFilter === 'recruiting'
            ? [deadlineAwareStatusWhere(matchStatusFilter, now)]
            : []),
        ],
        // 'expired'는 계산 상태(getApiStatus)라 DB status 로 존재하지 않는다 — list()와
        // 동일하게 startAt 과거 조건으로 매핑한다.
        ...(matchStatusFilter && matchStatusFilter !== 'closed' && matchStatusFilter !== 'recruiting'
          ? matchStatusFilter === 'expired'
            ? { startAt: { lt: now } }
            : { status: matchStatusFilter }
          : {}),
        OR: [
          ...(includeCreated
            ? [{ createdByUserId: user.id, ...(query.teamId ? { hostTeamId: query.teamId } : {}) }]
            : []),
          ...(includeHosted ? [{ hostTeamId: { in: teamIds } }] : []),
          ...(includeApplied
            ? [
                {
                  applications: {
                    some: {
                      applicantTeamId: { in: teamIds },
                      ...(applicationStatusFilter ? { status: applicationStatusFilter } : {}),
                    },
                  },
                },
              ]
            : []),
        ],
      },
      include: {
        sport: { select: { name: true } },
        hostTeam: { select: { id: true, name: true } },
        // 내 경기 목록도 리그전 배지를 단다(사용자 결정 3). 이 목록은 공용 include 를
        // 쓰지 않고 자체 select 라, 여기에 따로 실지 않으면 배지가 이 화면에서만 빠진다.
        league: { select: { id: true, title: true } },
        applications: {
          // 신청 상태로 필터 중이면 노출하는 신청도 그 상태와 일치해야 한다 — 아니면
          // 필터에 걸린 매치에 다른 상태의 최신 신청이 표시될 수 있다.
          where: {
            applicantTeamId: { in: teamIds },
            ...(applicationStatusFilter ? { status: applicationStatusFilter } : {}),
          },
          include: { applicantTeam: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      // { id } tie-breaker: list() 와 같은 이유(리그 일괄 생성 행의 동률 정렬 결정성).
      orderBy: [{ startAt: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const pageItems = teamMatches.slice(0, limit).map((teamMatch) => {
      // 플랫폼 모집은 첫 팀 승인 전에도 생성·신청 이력이 있다. 공개 조회와 같은 읽기
      // 계약을 적용하고, 실제 팀이 필요한 쓰기 경로의 operational 가드는 유지한다.
      assertTeamMatchReadInvariant(teamMatch);
      return teamMatch;
    });
    const hasNext = teamMatches.length > limit;

    return {
      items: pageItems.map((teamMatch) => {
        const application = teamMatch.applications[0] ?? null;
        const createdByMe = query.scope === 'created' && teamMatch.createdByUserId === user.id;
        const hostTeamRelation = teamMatch.hostTeamId !== null && teamIds.includes(teamMatch.hostTeamId);
        const relation = createdByMe
          ? 'created_by_me'
          : hostTeamRelation
            ? 'host_team'
          : application?.status === 'approved'
            ? 'approved'
            : application?.status ?? 'requested';
        const teamId = createdByMe || hostTeamRelation ? teamMatch.hostTeamId : application?.applicantTeamId ?? null;
        return {
          teamMatchId: teamMatch.id,
          title: teamMatch.title,
          sportName: teamMatch.sport.name,
          startsAt: teamMatch.startAt,
          deadlineAt: teamMatch.deadlineAt,
          status: this.getApiStatus(teamMatch),
          // list()/detail() 과 같은 필드를 싣는다 — 여기만 status 만 내려보내던 탓에
          // "내 팀매치" 목록은 신청 마감이 지난 팀매치를 계속 '모집 중'으로 그렸고,
          // 같은 매치를 열어본 상세는 displayState='closed' 라 '신청 마감'이었다
          // (2026-09-07 제보: "밖에서는 모집중으로 뜨고 안에서는 신청 마감").
          displayState: this.getDisplayState(teamMatch),
          isLive: teamMatch.status === 'matched' && !teamMatch.leagueId && !teamMatch.tournamentId && !!teamMatch.startAt && teamMatch.startAt <= new Date(),
          relation,
          teamId,
          teamName: createdByMe || hostTeamRelation ? teamMatch.hostTeam?.name ?? null : application?.applicantTeam.name ?? null,
          applicationId: application?.id ?? null,
          league: teamMatch.league ? { leagueId: teamMatch.league.id, title: teamMatch.league.title } : null,
          // 호스트팀의 일반 멤버에게 관리 경로를 내려주면 눌렀을 때 서버 가드에서 막히는
          // dead-end CTA가 된다. 생성자여도 현재 owner/manager 권한이 없으면 이력 상세만 본다.
          manageRoute:
            (relation === 'host_team' || relation === 'created_by_me') && teamMatch.hostTeamId !== null && manageableTeamIds.has(teamMatch.hostTeamId)
              ? `/team-matches/${teamMatch.id}`
              : null,
          detailRoute: `/team-matches/${teamMatch.id}`,
        };
      }),
      pageInfo: { nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null, hasNext },
    };
  }

  // Copilot 리뷰 finding(PR #295): matchFormat/matchStyle/uniformColor를 dto 값 그대로
  // (trim 없이) 저장하면 공백뿐인 문자열이 DB에 남을 수 있다 — 그러면
  // hasStructuredConditions(team-matches-create-client.tsx) 판정이 "구조화 필드가 채워져
  // 있다"고 잘못 보고, 정작 표시할 값은 없는 채로 레거시 formatNote 폴백이 영구히 막힌다.
  // create/update 양쪽에서 같은 정규화를 쓰도록 한 곳에 모은다.
  private normalizeMatchConditionFields(dto: MutateTeamMatchDto) {
    const matchFormat = dto.matchFormat?.trim() || null;
    const matchStyle = (dto.matchStyle ?? []).map((item) => item.trim()).filter(Boolean);
    const uniformColor = dto.uniformColor?.trim() || null;
    return { matchFormat, matchStyle, uniformColor };
  }

  /** 이름이 요청에 있으면 스냅샷 전체를 교체한다 — 좌표가 안 오면 null 이라 새 이름에 옛 핀이 남지 않는다. */
  private resolvePlace(dto: MutateTeamMatchDto) {
    const snapshot = resolvePlaceSnapshot({
      name: dto.manualPlaceName,
      address: dto.addressText,
      latitude: dto.placeLatitude,
      longitude: dto.placeLongitude,
      provider: dto.placeProvider,
      providerPlaceId: dto.placeProviderId,
    });
    if (!snapshot) throw validationError('장소를 입력해 주세요', 'manualPlaceName');
    return { snapshot, columns: toPlaceColumns(snapshot) };
  }

  async create(
    user: V1AuthUser,
    dto: MutateTeamMatchDto,
    durableCommandId?: string,
  ) {
    this.assertActiveAccount(user);
    await assertCreatorProfileComplete(this.prisma, user.id);
    const hostMembership = await this.assertCanManageTeam(user.id, dto.hostTeamId);
    if (hostMembership.team.sportId !== dto.sportId) {
      throw validationError('sportId must match the host team sport', 'sportId');
    }
    const place = this.resolvePlace(dto);
    await this.validateMasterRefs(dto.sportId, dto.regionId);
    const dates = validateTeamMatchDates(dto);
    const payloadHash = canonicalGameCommandPayloadHash({
      actorUserId: user.id,
      dto,
    });
    const commandId = durableCommandId?.trim() || payloadHash;

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`team-match-create:${user.id}:${commandId}`}, 0))`;
      const existingCommand = await tx.v1IdempotencyRecord.findFirst({
        where: {
          actorUserId: user.id,
          action: 'source_create',
          resourceType: V1GameSourceType.TEAM_MATCH,
          idempotencyKey: commandId,
        },
        select: { resourceId: true },
      });
      if (existingCommand !== null) {
        const existingTeamMatch = await tx.v1TeamMatch.findUniqueOrThrow({
          where: { id: existingCommand.resourceId },
        });
        assertTeamMatchHasHostAndStart(existingTeamMatch);
        const actorRole = await this.resolveTeamGameActorRole(
          tx,
          existingTeamMatch.hostTeamId,
          user.id,
        );
        const input = await this.loadPersistedGameSourceInput(tx, existingTeamMatch.id);
        const game = await this.games.createFromSourceInTransaction(
          tx,
          input,
          this.teamMatchGameContext(user, actorRole, commandId, payloadHash),
        );
        return { teamMatch: existingTeamMatch, game };
      }

      // After the replay lookup: a request accepted before this rule existed must still replay.
      assertOpponentCostWithinTotal(dto.costNote);
      const source = await this.loadTeamMatchCreationSource(
        tx,
        dto.hostTeamId,
        dto.sportId,
        user.id,
      );
      if (dto.periods !== undefined) {
        const custom = await resolveTeamMatchPeriodConfig(tx, {
          sportId: dto.sportId, currentConfigVersionId: source.competitionConfigVersionId,
          periods: dto.periods, actorUserId: user.id,
        });
        source.competitionConfigVersionId = custom.id;
      }
      const levelRange = await resolveSportLevelRange(tx, dto.sportId, dto.minLevelCode, dto.maxLevelCode);
      const conditionFields = this.normalizeMatchConditionFields(dto);
      const created = await tx.v1TeamMatch.create({
        data: {
          hostTeamId: dto.hostTeamId,
          createdByUserId: user.id,
          sportId: dto.sportId,
          regionId: dto.regionId,
          title: dto.title,
          description: dto.description ?? null,
          imageUrl: dto.imageUrl ?? null,
          listImageUrl: dto.listImageUrl?.trim() || null,
          ...place.columns,
          startAt: dates.startsAt,
          endAt: dates.endsAt,
          deadlineAt: dates.deadlineAt,
          formatNote: dto.rulesText ?? null,
          matchFormat: conditionFields.matchFormat,
          matchStyle: conditionFields.matchStyle,
          uniformColor: conditionFields.uniformColor,
          minSportLevelId: levelRange.minSportLevelId,
          maxSportLevelId: levelRange.maxSportLevelId,
          genderRule: dto.genderRule ?? null,
          costNote: dto.costNote ?? null,
          teamFoulThreshold: dto.teamFoulThreshold ?? null,
          status: 'recruiting',
          competitionConfigVersionId: source.competitionConfigVersionId,
        },
      });
      const game = await this.games.createFromSourceInTransaction(
        tx,
        this.teamMatchGameSourceInput(created.id, source),
        this.teamMatchGameContext(user, source.actorRole, commandId, payloadHash),
      );
      // 매치 ↔ 팀일정 연동(레인 schedule): "매치가 곧 팀일정" — 호스트는 장소·시간을 이미 확보한
      // 상태이므로 상대팀 확정 여부와 무관하게 캘린더에 존재해야 한다. 같은 트랜잭션 안에서 호스트
      // 팀에 가확정(SCHEDULED, 상대팀 모집 중) 스케줄 1건을 만든다. idempotency replay 분기(위
      // existingCommand !== null 케이스)는 이 블록을 지나지 않으므로 재시도가 스케줄을 중복 생성하지
      // 않는다 — @@unique([teamId, teamMatchId])가 그래도 마지막 방어선이다.
      await createTeamMatchScheduleInTx(tx, dto.hostTeamId, created.id, dto.title, dates.startsAt, dates.endsAt);
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_match',
          targetId: created.id,
          fromStatus: null,
          toStatus: 'recruiting',
          actorType: 'user',
          actorUserId: user.id,
          reason: 'team_match_created',
        },
      });
      return { teamMatch: created, game };
    });

    return {
      teamMatchId: result.teamMatch.id,
      gameId: result.game.gameId,
      status: result.teamMatch.status,
      hostTeamId: result.teamMatch.hostTeamId,
      detailRoute: `/team-matches/${result.teamMatch.id}`,
      manageRoute: `/team-matches/${result.teamMatch.id}/manage`,
    };
  }

  async edit(user: V1AuthUser, teamMatchId: string) {
    const teamMatch = await this.getManageableTeamMatch(user, teamMatchId);
    const apiStatus = this.getApiStatus(teamMatch);
    const editable = ['recruiting', 'closed'].includes(teamMatch.status) && !teamMatch.approvedApplicantTeamId;
    const competitionConfig = teamMatch.competitionConfigVersionId
      ? await readTeamMatchCompetitionConfig(this.prisma, teamMatch.competitionConfigVersionId)
      : null;
    const game = await readTeamMatchRulesGame(this.prisma, teamMatch.id);
    const defaults = await readTeamMatchRuleDefaults(this.prisma, teamMatch.sportId);
    const rulesLockedReason = !competitionConfig || competitionConfig.status !== 'ACTIVE'
      ? 'COMPETITION_CONFIG_REQUIRED'
      : !teamMatchRulesEditable(teamMatch, game) ? 'TEAM_MATCH_RULES_LOCKED' : defaults.blockedReason;
    const rulesEditable = rulesLockedReason === null;
    return {
      teamMatchId: teamMatch.id,
      editable,
      lockedReason: editable ? null : 'terminal_or_matched_status',
      rulesEditable,
      rulesLockedReason,
      competitionConfigVersionId: teamMatch.competitionConfigVersionId,
      form: {
        hostTeamId: teamMatch.hostTeamId,
        sportId: teamMatch.sportId,
        regionId: teamMatch.regionId,
        title: teamMatch.title,
        description: teamMatch.description,
        imageUrl: teamMatch.imageUrl,
        listImageUrl: teamMatch.listImageUrl,
        startsAt: teamMatch.startAt,
        endsAt: teamMatch.endAt,
        deadlineAt: teamMatch.deadlineAt,
        manualPlaceName: teamMatch.placeName,
        addressText: teamMatch.placeAddress,
        placeLatitude: teamMatch.placeLatitude,
        placeLongitude: teamMatch.placeLongitude,
        placeProvider: teamMatch.placeProvider,
        placeProviderId: teamMatch.placeProviderId,
        costNote: teamMatch.costNote,
        rulesText: teamMatch.formatNote,
        minLevelCode: teamMatch.minSportLevel?.code ?? null,
        maxLevelCode: teamMatch.maxSportLevel?.code ?? null,
        genderRule: normalizeGenderRule(teamMatch.genderRule),
        matchFormat: teamMatch.matchFormat,
        matchStyle: teamMatch.matchStyle,
        uniformColor: teamMatch.uniformColor,
        periods: competitionConfig?.config.periods.map(({ durationMinutes }) => ({ durationMinutes })) ?? null,
        // null = 기본값(5개). 화면이 "기본 5개"와 직접 입력한 값을 구분해 보여 줄 수 있게 그대로 내린다.
        teamFoulThreshold: teamMatch.teamFoulThreshold,
      },
      status: apiStatus,
      version: teamMatch.updatedAt.toISOString(),
    };
  }

  async update(user: V1AuthUser, teamMatchId: string, dto: UpdateTeamMatchDto) {
    this.assertActiveAccount(user);
    const teamMatch = await this.getManageableTeamMatch(user, teamMatchId);
    if (teamMatch.updatedAt.toISOString() !== dto.version) throw stateConflict('Team match version is stale', 'VERSION_CONFLICT');
    if (!['recruiting', 'closed'].includes(teamMatch.status) || teamMatch.approvedApplicantTeamId) throw stateConflict('Team match cannot be updated in current status');
    if (dto.hostTeamId !== teamMatch.hostTeamId) throw stateConflict('Host team cannot be changed');
    if (dto.sportId !== teamMatch.hostTeam.sportId) {
      throw validationError('sportId must match the host team sport', 'sportId');
    }
    if (dto.sportId !== teamMatch.sportId) {
      throw stateConflict(
        'The sport cannot change after the Game competition config is pinned',
        'COMPETITION_CONFIG_IMMUTABLE',
      );
    }
    const place = this.resolvePlace(dto);
    await this.validateMasterRefs(dto.sportId, dto.regionId);
    const levelRange = await resolveSportLevelRange(this.prisma, dto.sportId, dto.minLevelCode, dto.maxLevelCode);
    const dates = validateTeamMatchDates(dto, teamMatch.deadlineAt);
    assertOpponentCostWithinTotal(dto.costNote);

    // 매치 ↔ 팀일정 연동(레인 schedule): 매치 제목/시간이 바뀌면 호스트 스케줄도 같은 트랜잭션 안에서
    // 동기화해야 캘린더가 실제와 어긋나지 않는다 — 이 메서드를 트랜잭션으로 승격한다(다른 4개
    // 메서드와 달리 여기만 단일 update() 호출이었다). 경기조건 구조화 필드(matchFormat/matchStyle/
    // uniformColor)는 이 트랜잭션 승격과 별개로 함께 저장해야 한다 — 둘 중 하나만 반영하면
    // 일정 동기화가 빠지거나 새 경기조건 저장이 무효화된다.
    const requiresReconfirmation = teamMatch.startAt.getTime() !== dates.startsAt.getTime()
      || (teamMatch.endAt?.getTime() ?? null) !== (dates.endsAt?.getTime() ?? null)
      || teamMatch.placeName !== place.snapshot.name || teamMatch.placeAddress !== place.snapshot.address
      || teamMatch.placeProviderId !== place.snapshot.providerPlaceId
      || teamMatch.placeLatitude !== place.snapshot.latitude || teamMatch.placeLongitude !== place.snapshot.longitude;
    const conditionFields = this.normalizeMatchConditionFields(dto);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${teamMatch.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ${teamMatch.id} FOR UPDATE`;
      const current = await tx.v1TeamMatch.findFirst({ where: { id: teamMatch.id, deletedAt: null } });
      if (!current || current.updatedAt.toISOString() !== dto.version || current.approvedApplicantTeamId || !['recruiting', 'closed'].includes(current.status)) throw stateConflict('Team match state changed', 'VERSION_CONFLICT');
      let competitionConfigVersionId: string | undefined;
      let gameId: string | null;
      if (dto.periods !== undefined) {
        assertTeamMatchHasHostAndStart(current);
        const membership = await this.assertCanManageTeam(user.id, current.hostTeamId, tx);
        if (current.hostTeamId !== dto.hostTeamId || current.sportId !== dto.sportId || membership.team.sportId !== current.sportId) {
          throw stateConflict('Team match host or sport changed', 'VERSION_CONFLICT');
        }
        const repinned = await repinTeamMatchRules(tx, { match: current, periods: dto.periods, actorUserId: user.id });
        competitionConfigVersionId = repinned.competitionConfigVersionId;
        gameId = repinned.gameId;
      } else gameId = (await tx.v1Game.findUnique({ where: { teamMatchId: current.id }, select: { id: true } }))?.id ?? null;
      const teamMatchUpdated = await tx.v1TeamMatch.update({
        where: { id: teamMatch.id },
        data: {
          status: requiresReconfirmation ? 'recruiting' : current.status,
          sportId: dto.sportId,
          regionId: dto.regionId,
          title: dto.title,
          description: dto.description ?? null,
          imageUrl: dto.imageUrl ?? null,
          listImageUrl: dto.listImageUrl === undefined ? undefined : dto.listImageUrl?.trim() || null,
          ...place.columns,
          startAt: dates.startsAt,
          endAt: dates.endsAt,
          deadlineAt: dates.deadlineAt,
          formatNote: dto.rulesText ?? null,
          matchFormat: conditionFields.matchFormat,
          matchStyle: conditionFields.matchStyle,
          uniformColor: conditionFields.uniformColor,
          minSportLevelId: levelRange.minSportLevelId,
          maxSportLevelId: levelRange.maxSportLevelId,
          genderRule: dto.genderRule ?? null,
          costNote: dto.costNote ?? null,
          // 팀 파울 경고 기준 — undefined = 유지, null = 기본값(5개)으로 되돌리기.
          teamFoulThreshold: dto.teamFoulThreshold,
          competitionConfigVersionId,
        },
      });
      if (requiresReconfirmation) await tx.v1TeamMatchApplication.updateMany({
        where: { teamMatchId: teamMatch.id, status: 'requested' },
        data: { status: 'expired', reviewedByUserId: user.id, reviewedAt: new Date() },
      });
      await tx.v1StatusChangeLog.create({ data: {
        targetType: 'team_match', targetId: teamMatch.id, fromStatus: current.status, toStatus: teamMatchUpdated.status,
        actorType: 'user', actorUserId: user.id, reason: requiresReconfirmation ? 'schedule_or_place_changed_reapply_required' : 'host_updated',
      } });
      await syncTeamMatchScheduleInTx(tx, teamMatch.id, dto.title, dates.startsAt, dates.endsAt);
      return { teamMatchUpdated, gameId };
    });

    if (requiresReconfirmation) this.emitTeamMatchNotificationToApplicantManagers(
      teamMatch.id, 'team_match_updated', `"${teamMatch.title}" 일정 또는 장소가 변경됐어요. 변경 내용을 확인하고 다시 신청해 주세요.`,
    );
    return {
      teamMatchId: updated.teamMatchUpdated.id,
      gameId: updated.gameId,
      status: updated.teamMatchUpdated.status,
      updatedAt: updated.teamMatchUpdated.updatedAt,
      version: updated.teamMatchUpdated.updatedAt.toISOString(),
      detailRoute: `/team-matches/${updated.teamMatchUpdated.id}`,
    };
  }

  async cancel(user: V1AuthUser, teamMatchId: string, dto: CancelTeamMatchDto) {
    this.assertActiveAccount(user);
    const teamMatch = await this.getManageableTeamMatch(user, teamMatchId);
    // 리그 대진(leagueId 有)은 어드민이 일정을 관리한다 — 호스트 팀의 일방 취소를 허용하면
    // 리그 순위표·잔여 라운드가 조용히 깨진다. 어드민 경로(POST /admin/team-matches/:id/status)만 유효.
    if (teamMatch.leagueId !== null) {
      throw stateConflict(
        '리그 경기는 팀에서 직접 취소할 수 없어요. 리그 운영자에게 문의해주세요.',
        'LEAGUE_FIXTURE_HOST_CANCEL_FORBIDDEN',
      );
    }
    if (teamMatch.status === 'cancelled') {
      throw new ConflictException({ code: 'ALREADY_PROCESSED', message: 'Team match is already cancelled' });
    }
    if (teamMatch.status === 'completed' || teamMatch.status === 'archived') {
      throw stateConflict('Team match cannot be cancelled in current status');
    }

    const hostReason = dto.reason?.trim() || null;

    const result = await this.prisma.$transaction(async (tx) => {
      // Share the Game -> TeamMatch lock order with result finalization.
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${teamMatch.id} FOR UPDATE`;
      const current = await tx.v1TeamMatch.findFirst({ where: { id: teamMatch.id, deletedAt: null } });
      if (!current || current.status === 'completed' || current.status === 'cancelled') {
        throw stateConflict('Team match state changed before cancellation');
      }

      await tx.v1TeamMatch.update({
        where: { id: teamMatch.id },
        data: { status: 'cancelled', cancelledAt: new Date() },
      });
      const applications = await tx.v1TeamMatchApplication.updateMany({
        where: { teamMatchId: teamMatch.id, status: 'requested' },
        data: { status: 'rejected', reviewedByUserId: user.id, reviewedAt: new Date() },
      });
      // 매치 ↔ 팀일정 연동(레인 schedule): teamMatchId로 연결된 SCHEDULED 스케줄(호스트/상대 최대
      // 2건)을 같은 트랜잭션 안에서 CANCELLED로 cascade한다 — row는 삭제하지 않는다.
      await cascadeCancelTeamMatchSchedulesInTx(tx, teamMatch.id, hostReason ?? 'host_cancelled');
      await tx.v1Game.updateMany({ where: { teamMatchId: teamMatch.id, state: 'SCHEDULED' }, data: { state: 'CANCELLED', version: { increment: 1 } } });
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_match',
          targetId: teamMatch.id,
          fromStatus: teamMatch.status,
          toStatus: 'cancelled',
          actorType: 'user',
          actorUserId: user.id,
          reason: hostReason ?? 'host_cancelled',
        },
      });
      return { applications, opponentTeamId: current.approvedApplicantTeamId };
    });

    // 알림: 승인된 상대팀 manager+에게 취소 안내 (fire-and-forget — 수신자 조회 실패도 본 요청을 깨지 않음)
    if (result.opponentTeamId) {
      const opponentTeamId = result.opponentTeamId;
      this.notifications.emitToManyDeferred(
        async () =>
          (
            await this.prisma.v1TeamMembership.findMany({
              where: { teamId: opponentTeamId, status: 'active', role: { in: ['owner', 'manager'] } },
              select: { userId: true },
            })
          ).map((m) => m.userId),
        'team_match_cancelled',
        teamMatch.id,
        `"${teamMatch.title}" 팀매치가 취소됐어요.${hostReason ? ` 사유: ${hostReason}` : ''}`,
      );
    }

    return {
      teamMatchId: teamMatch.id,
      status: 'cancelled',
      cancelledApplications: result.applications.count,
      detailRoute: `/team-matches/${teamMatch.id}`,
    };
  }

  async remove(user: V1AuthUser, teamMatchId: string) {
    this.assertActiveAccount(user);
    await this.getManageableTeamMatch(user, teamMatchId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${teamMatchId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ${teamMatchId} FOR UPDATE`;
      const match = await tx.v1TeamMatch.findFirst({ where: { id: teamMatchId, deletedAt: null } });
      if (!match || match.leagueId || match.tournamentId || match.approvedApplicantTeamId || !['recruiting', 'closed', 'cancelled'].includes(match.status)) throw stateConflict('Team match cannot be deleted');
      if (await tx.v1TeamMatchApplication.count({ where: { teamMatchId } })) throw stateConflict('신청 이력이 있어 삭제할 수 없어요. 팀매치 취소를 이용해 주세요.');
      await cascadeCancelTeamMatchSchedulesInTx(tx, teamMatchId, 'host_deleted');
      await tx.v1Game.updateMany({ where: { teamMatchId, state: 'SCHEDULED' }, data: { state: 'CANCELLED', version: { increment: 1 } } });
      await tx.v1TeamMatch.update({ where: { id: teamMatchId }, data: { status: 'archived', deletedAt: new Date() } });
      await tx.v1StatusChangeLog.create({ data: { targetType: 'team_match', targetId: teamMatchId, fromStatus: match.status, toStatus: 'archived', actorType: 'user', actorUserId: user.id, reason: 'host_deleted_without_application_history' } });
    });
    return { teamMatchId, deleted: true };
  }

  async close(user: V1AuthUser, teamMatchId: string, dto: CloseTeamMatchDto) {
    this.assertActiveAccount(user);
    const teamMatch = await this.getManageableTeamMatch(user, teamMatchId);
    if (teamMatch.status === 'closed') {
      throw new ConflictException({ code: 'ALREADY_PROCESSED', message: 'Team match is already closed' });
    }
    if (teamMatch.status !== 'recruiting' || (teamMatch.startAt !== null && teamMatch.startAt <= new Date())) {
      throw stateConflict('Only active recruiting team matches can be closed');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_team_matches" WHERE id = ${teamMatch.id} FOR UPDATE`;
      const currentTeamMatch = await tx.v1TeamMatch.findFirst({
        where: { id: teamMatch.id, deletedAt: null },
        select: {
          status: true,
          startAt: true,
          approvedApplicantTeamId: true,
        },
      });
      if (
        !currentTeamMatch ||
        currentTeamMatch.status !== 'recruiting' ||
        currentTeamMatch.approvedApplicantTeamId ||
        (currentTeamMatch.startAt !== null && currentTeamMatch.startAt <= new Date())
      ) {
        throw stateConflict('Only active recruiting team matches can be closed');
      }

      const updated = await tx.v1TeamMatch.update({
        where: { id: teamMatch.id },
        data: { status: 'closed' },
      });
      const applications = await tx.v1TeamMatchApplication.updateMany({
        where: { teamMatchId: teamMatch.id, status: 'requested' },
        data: { status: 'expired', reviewedByUserId: user.id, reviewedAt: new Date() },
      });
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_match',
          targetId: teamMatch.id,
          fromStatus: teamMatch.status,
          toStatus: 'closed',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'team_match_closed',
        },
      });
      return { updated, applications };
    });

    this.emitTeamMatchNotificationToApplicantManagers(
      teamMatch.id,
      'team_match_closed',
      `"${teamMatch.title}" 팀매치 모집이 마감되어 대기 중인 신청이 종료됐어요.`,
    );

    return {
      teamMatchId: result.updated.id,
      status: result.updated.status,
      expiredApplications: result.applications.count,
      detailRoute: `/team-matches/${teamMatch.id}`,
    };
  }

  async reopen(user: V1AuthUser, teamMatchId: string, dto: ReopenTeamMatchDto) {
    this.assertActiveAccount(user);
    const teamMatch = await this.getManageableTeamMatch(user, teamMatchId);
    if (teamMatch.status !== 'closed') {
      throw stateConflict('Only closed team matches can be reopened');
    }
    const now = new Date();
    if (teamMatch.startAt <= now) {
      throw stateConflict('Expired team matches cannot be reopened');
    }
    if (teamMatch.deadlineAt && teamMatch.deadlineAt <= now) {
      throw stateConflict('Expired application deadlines cannot be reopened; update the deadline first');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_team_matches" WHERE id = ${teamMatch.id} FOR UPDATE`;
      const currentTeamMatch = await tx.v1TeamMatch.findFirst({
        where: { id: teamMatch.id, deletedAt: null },
        select: { status: true, startAt: true, deadlineAt: true },
      });
      const transactionNow = new Date();
      if (!currentTeamMatch || currentTeamMatch.status !== 'closed') {
        throw stateConflict('Only closed team matches can be reopened');
      }
      if (currentTeamMatch.startAt && currentTeamMatch.startAt <= transactionNow) {
        throw stateConflict('Expired team matches cannot be reopened');
      }
      if (currentTeamMatch.deadlineAt && currentTeamMatch.deadlineAt <= transactionNow) {
        throw stateConflict('Expired application deadlines cannot be reopened; update the deadline first');
      }
      const nextTeamMatch = await tx.v1TeamMatch.update({
        where: { id: teamMatch.id },
        data: { status: 'recruiting' },
      });
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_match',
          targetId: teamMatch.id,
          fromStatus: currentTeamMatch.status,
          toStatus: 'recruiting',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'team_match_reopened',
        },
      });
      return nextTeamMatch;
    });

    return {
      teamMatchId: updated.id,
      status: updated.status,
      detailRoute: `/team-matches/${teamMatch.id}`,
    };
  }

  /**
   * Platform-run recruitments have no host team: tell the operator who created it, or every active
   * owner/ops when that person no longer holds the role. Runs after commit; the log id keys the
   * dedupe so a resubmission (new pending request) notifies again but a retry does not.
   */
  private notifyOperatorsOfApplication(
    applicantUserId: string,
    teamMatch: { id: string; title: string; createdByUserId: string | null },
    applicantTeamName: string,
    dedupeId: string,
  ): void {
    this.notifications.emitToManyDeferred(
      async () => {
        const creator = teamMatch.createdByUserId
          ? await this.prisma.v1AdminUser.findFirst({
              where: { userId: teamMatch.createdByUserId, ...activeChatOperator },
              select: { userId: true },
            })
          : null;
        const operators = creator
          ? [creator]
          : await this.prisma.v1AdminUser.findMany({ where: activeChatOperator, select: { userId: true } });
        return [...new Set(operators.map((operator) => operator.userId))].filter((id) => id !== applicantUserId);
      },
      'admin_team_match_application_received',
      teamMatch.id,
      undefined,
      { vars: { name: applicantTeamName, title: teamMatch.title }, businessKey: `tm-app-admin:${dedupeId}` },
    );
  }

  async createApplication(
    user: V1AuthUser,
    teamMatchId: string,
    dto: CreateTeamMatchApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const applicantMembership = await this.assertCanManageTeam(user.id, dto.applicantTeamId);
    const applicantTeamSportId = applicantMembership.team.sportId;
    const teamMatch = await this.getPublicTeamMatch(teamMatchId, user);
    // 중복 판정은 화면용 include(teamMatchInclude)가 아니라 신청 원장을 직접 읽는다 — 그
    // include 의 applications 는 `appliedByUserId = 나`로 걸러져 있어 같은 팀의 다른 매니저가
    // 낸 신청서가 아예 안 보인다. 그 필터된 목록으로 판정하면 아래 create()가
    // @@unique([teamMatchId, applicantTeamId])에 걸려 raw 500 이 된다(이 저장소엔 전역
    // P2002 필터가 없다 — 12곳 전부 서비스 로컬 처리).
    const reason = judgeApplicationAttempt(
      teamMatch,
      await readTeamMatchApplicationLedger(this.prisma, teamMatch.id),
      user.id,
      dto.applicantTeamId,
      applicantTeamSportId,
    ).reasonCode;
    if (reason !== 'OK') {
      throw stateConflict(getEligibilityReasonMessage(reason), reason);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // 조회 → 생성 사이의 경합 창을 닫는다. **사용자 단위 중복(한 사람이 두 팀으로 2건)은
      // DB 가 막아주지 못한다** — unique 제약이 팀 단위라서다. 그래서 같은 팀매치에 대한
      // 신청을 직렬화하는 것이 유일한 방어다. approveApplication 이 이미 잡는 것과 **같은
      // 행(v1_team_matches)을 같은 순서로** 잠그므로 두 경로가 교차 교착에 빠지지 않는다.
      await tx.$queryRaw`SELECT id FROM "v1_team_matches" WHERE id = ${teamMatch.id} FOR UPDATE`;
      const currentTeamMatch = await tx.v1TeamMatch.findFirst({
        where: { id: teamMatch.id, deletedAt: null },
        select: { hostTeamId: true, status: true, startAt: true, deadlineAt: true, sportId: true },
      });
      if (!currentTeamMatch) {
        throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: 'Team match was not found' });
      }
      // 잠금을 잡은 뒤 원장을 다시 읽어 같은 규칙으로 재판정한다 — 잠금 대기 중에 다른
      // 요청이 신청서를 만들거나 호스트가 승인을 끝냈을 수 있다.
      const judged = judgeApplicationAttempt(
        currentTeamMatch,
        await readTeamMatchApplicationLedger(tx, teamMatch.id),
        user.id,
        dto.applicantTeamId,
        applicantTeamSportId,
      );
      if (judged.reasonCode !== 'OK') {
        throw stateConflict(getEligibilityReasonMessage(judged.reasonCode), judged.reasonCode);
      }
      const application = judged.teamApplication;
      const nextApplication = application
        ? await (async () => {
            const transition = await tx.v1TeamMatchApplication.updateMany({
              where: { id: application.id, status: application.status },
              data: {
                status: 'requested',
                appliedByUserId: user.id,
                message: dto.message ?? null,
                reviewedByUserId: null,
                reviewedAt: null,
                withdrawnAt: null,
              },
            });
            if (transition.count !== 1) {
              throw stateConflict('Team match application state changed before it could be resubmitted');
            }
            return {
              ...application,
              status: 'requested' as const,
              appliedByUserId: user.id,
              message: dto.message ?? null,
            };
          })()
        : await tx.v1TeamMatchApplication.create({
            data: {
              teamMatchId: teamMatch.id,
              applicantTeamId: dto.applicantTeamId,
              appliedByUserId: user.id,
              status: 'requested',
              message: dto.message ?? null,
            },
          });

      const log = await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_match_application',
          targetId: nextApplication.id,
          fromStatus: application?.status ?? null,
          toStatus: 'requested',
          actorType: 'user',
          actorUserId: user.id,
          reason: application ? 'team_match_application_resubmitted' : 'team_match_application_created',
        },
        select: { id: true },
      });

      return { ...nextApplication, logId: log.id };
    },
    {
      // 이 트랜잭션은 위 FOR UPDATE 에서 **다른 요청이 끝날 때까지 기다릴 수 있다** — 종전엔
      // 없던 대기다(그 대신 유령 신청서가 생겼다). Prisma 의 기본 timeout 5초는 그 대기까지
      // 포함해 재는데, 이 행을 잡는 다른 경로(approveApplication: 쿼리 12개)도 같은 5초를
      // 쓰므로 최악의 정당한 점유가 5초다 → 기본값이면 정상적인 순서 대기가 그대로 실패로
      // 뒤집힌다. 최악 점유의 3배로 잡아 "기다리면 되는 것"이 실패하지 않게 한다.
      // 잠금 자체는 줄이지 않는다: 사용자 단위 중복(한 사람이 두 팀으로 2건)은 unique 제약이
      // 팀 단위라 DB 가 못 막고, 이 직렬화가 유일한 방어다. 잠금 구간은 이미 최소다
      // (조회 2 + 쓰기 2). 알림 발송은 이미 트랜잭션 밖이다.
      timeout: 15_000,
      // maxWait 는 일부러 기본값(2초)을 둔다 — 이건 **커넥션 풀에서 커넥션을 받는** 시간이지
      // 위 행 잠금 대기가 아니다. 풀이 포화된 상태에서 이 값을 늘리면 줄만 길어진다. 그때 나는
      // P2028 은 전역 필터(common/filters/http-exception.filter.ts)가 이미 503
      // SERVICE_TEMPORARILY_BUSY + 해요체 안내로 번역하므로 여기서 또 의미를 붙이지 않는다.
    });

    // 팀 주최 모집은 호스트 관리자에게 알리고, 플랫폼 모집은 관리자 상세의 신청 목록에서
    // 처리한다. hostTeamId=null 을 가짜 팀 알림 대상으로 만들지 않는다. 신청이 받아진 매치는
    // 시작 시각이 있다(없으면 NOT_RECRUITING). 제목에 신청 팀을 싣는다(H1-teammatch-applied).
    const hostTeamId = teamMatch.hostTeamId;
    if (hostTeamId !== null && teamMatch.hostTeam !== null && teamMatch.startAt !== null) {
      this.notifications.emitToManyDeferred(
        async () =>
          (
            await this.prisma.v1TeamMembership.findMany({
              where: { teamId: hostTeamId, status: 'active', role: { in: ['owner', 'manager'] } },
              select: { userId: true },
            })
          ).map((m) => m.userId),
        'team_match_application_received',
        teamMatch.id,
        undefined,
        { vars: { name: applicantMembership.team.name, team: teamMatch.hostTeam.name, when: formatKstMonthDayTime(teamMatch.startAt) } },
      );
    }

    if (teamMatch.platformManaged && !teamMatch.leagueId && !teamMatch.tournamentId) {
      this.notifyOperatorsOfApplication(user.id, teamMatch, applicantMembership.team.name, result.logId);
    }

    return {
      applicationId: result.id,
      teamMatchId: result.teamMatchId,
      applicantTeamId: result.applicantTeamId,
      status: result.status,
      requiresApproval: true,
      requiresPayment: false,
    };
  }

  async applications(
    user: V1AuthUser,
    teamMatchId: string,
    query: ListTeamMatchApplicationsQueryDto,
  ) {
    const teamMatch = await this.getManageableTeamMatch(user, teamMatchId);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const applications = await this.prisma.v1TeamMatchApplication.findMany({
      where: {
        teamMatchId: teamMatch.id,
        ...(query.status ? { status: query.status } : { status: 'requested' }),
      },
      include: {
        applicantTeam: {
          select: {
            id: true,
            name: true,
            sport: { select: { id: true, name: true } },
            profile: {
              select: {
                logoUrl: true,
                skillNote: true,
                minSportLevel: { select: { name: true } },
                maxSportLevel: { select: { name: true } },
              },
            },
            trustScore: { select: { matchCount: true } },
          },
        },
        appliedByUser: {
          select: {
            id: true,
            profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const pageItems = applications.slice(0, limit);
    const hasNext = applications.length > limit;

    // 캐시(V1TeamTrustScore)는 72시간 경과만으로는 안 갱신될 수 있으므로 이 페이지의 applicantTeam들의
    // 신뢰점수를 배치 1회 호출로 live 재계산한다. matchCount는 이번 스코프 밖(리뷰 reveal과 무관한 별개
    // 집계)이라 기존 캐시값을 그대로 쓴다.
    const applicantTeamIds = [...new Set(pageItems.map((application) => application.applicantTeamId))];
    const [trustByApplicantTeam, ratingsByApplicantTeam, winsByApplicantTeam] = await Promise.all([
      computeRevealedTeamTrustBatch(this.prisma, applicantTeamIds),
      computePublicTeamRatingBatch(this.prisma, applicantTeamIds),
      this.loadOfficialWinCounts(applicantTeamIds),
    ]);

    return {
      teamMatchId: teamMatch.id,
      items: pageItems.map((application) => {
        const trust = trustByApplicantTeam.get(application.applicantTeamId);
        const rating = ratingsByApplicantTeam.get(application.applicantTeamId);
        return {
          applicationId: application.id,
          status: application.status,
          message: application.message,
          createdAt: application.createdAt,
          reviewedAt: application.reviewedAt,
          applicantTeam: {
            teamId: application.applicantTeam.id,
            name: application.applicantTeam.name,
            logoUrl: application.applicantTeam.profile?.logoUrl ?? null,
            sportName: application.applicantTeam.sport.name,
            levelLabel: formatLevelRange(
              application.applicantTeam.profile?.minSportLevel,
              application.applicantTeam.profile?.maxSportLevel,
              application.applicantTeam.profile?.skillNote,
            ),
            trustState: trust?.trustState ?? 'none',
            ratingScore: rating?.ratingScore ?? null,
            ratingCount: rating?.ratingCount ?? 0,
            wins: winsByApplicantTeam.get(application.applicantTeamId) ?? 0,
            score: trust?.mannerScore ?? null,
            matchCount: application.applicantTeam.trustScore?.matchCount ?? 0,
          },
          appliedBy: {
            userId: application.appliedByUser.id,
            displayName:
              application.appliedByUser.profile?.nickname ?? application.appliedByUser.profile?.displayName ??
              '신청자',
            profileImageUrl: application.appliedByUser.profile?.profileImageUrl ?? null,
          },
          canApprove: application.status === 'requested' && canConfirmTeamMatch(teamMatch),
          canReject: application.status === 'requested',
        };
      }),
      pageInfo: { nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null, hasNext },
    };
  }

  async withdrawApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: WithdrawTeamMatchApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getApplicationWithTeamMatch(applicationId);
    await this.assertCanManageTeam(user.id, application.applicantTeamId);

    if (application.status !== 'requested') {
      throw new ConflictException({
        code: 'ALREADY_PROCESSED',
        message: 'Only requested team match applications can be withdrawn',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const transition = await tx.v1TeamMatchApplication.updateMany({
        where: { id: application.id, status: 'requested' },
        data: { status: 'withdrawn', withdrawnAt: new Date() },
      });
      if (transition.count !== 1) {
        throw new ConflictException({
          code: 'ALREADY_PROCESSED',
          message: 'Only requested team match applications can be withdrawn',
        });
      }
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_match_application',
          targetId: application.id,
          fromStatus: application.status,
          toStatus: 'withdrawn',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'applicant_team_withdrawn',
        },
      });
      return { ...application, status: 'withdrawn' as const };
    });

    this.emitNotificationToTeamManagers(
      [application.teamMatch.hostTeamId],
      'team_match_application_withdrawn',
      application.teamMatchId,
      `"${application.teamMatch.title}" 팀매치 상대팀 신청이 취소됐어요.`,
    );

    return {
      applicationId: updated.id,
      teamMatchId: updated.teamMatchId,
      applicantTeamId: updated.applicantTeamId,
      status: updated.status,
    };
  }

  async approveApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: ApproveTeamMatchApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getApplicationWithTeamMatch(applicationId);
    if (application.teamMatch.platformManaged) {
      throw new ForbiddenException({
        code: 'ADMIN_MANAGED_TEAM_MATCH',
        message: '플랫폼이 생성한 팀매치는 관리자만 관리할 수 있어요.',
      });
    }
    assertTeamMatchHasHostAndStart(application.teamMatch);
    await this.assertCanManageTeam(user.id, application.teamMatch.hostTeamId);

    if (application.status !== 'requested') {
      throw stateConflict('Only requested team match applications can be approved');
    }
    if (!canConfirmTeamMatch(application.teamMatch)) {
      throw stateConflict('Team match is not recruiting');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_team_matches" WHERE id = ${application.teamMatchId} FOR UPDATE`;
      const currentTeamMatch = await tx.v1TeamMatch.findFirst({
        where: { id: application.teamMatchId, deletedAt: null },
        select: { status: true, startAt: true, deadlineAt: true, approvedApplicantTeamId: true },
      });
      if (
        !currentTeamMatch ||
        !canConfirmTeamMatch(currentTeamMatch) ||
        currentTeamMatch.approvedApplicantTeamId
      ) {
        throw stateConflict('Team match is not recruiting');
      }

      const otherRequestedApplications = await tx.v1TeamMatchApplication.findMany({
        where: {
          teamMatchId: application.teamMatchId,
          status: 'requested',
          id: { not: application.id },
        },
        select: { id: true, applicantTeamId: true },
      });

      const transition = await tx.v1TeamMatchApplication.updateMany({
        where: { id: application.id, status: 'requested' },
        data: { status: 'approved', reviewedByUserId: user.id, reviewedAt: new Date() },
      });
      if (transition.count !== 1) {
        throw stateConflict('Only requested team match applications can be approved');
      }
      const updatedTeamMatch = await tx.v1TeamMatch.update({
        where: { id: application.teamMatchId },
        data: {
          status: 'matched',
          approvedApplicantTeamId: application.applicantTeamId,
        },
      });
      await hydrateApprovedTeamMatchAwaySnapshot(
        tx,
        application.teamMatchId,
        application.applicantTeamId,
      );
      // 매치 ↔ 팀일정 연동(레인 schedule): 승인된 상대팀에게도 같은 트랜잭션 안에서 스케줄을
      // 만든다 — approveApplication은 "승인된 팀은 정확히 1개"를 이미 보장하므로(바로 아래 나머지
      // requested 신청 자동 rejected 처리) 이 지점에서만 만들면 확정된 팀에게만 정확히 1건이
      // 자동으로 보장된다. 이 시점엔 이미 확정 상태라 상대팀은 '가확정' 단계를 볼 일이 없다.
      await createTeamMatchScheduleInTx(
        tx,
        application.applicantTeamId,
        application.teamMatchId,
        application.teamMatch.title,
        application.teamMatch.startAt!,
        application.teamMatch.endAt,
      );
      await tx.v1TeamMatchApplication.updateMany({
        where: {
          teamMatchId: application.teamMatchId,
          status: 'requested',
          id: { not: application.id },
        },
        data: { status: 'rejected', reviewedByUserId: user.id, reviewedAt: new Date() },
      });
      await tx.v1StatusChangeLog.createMany({
        data: [
          {
            targetType: 'team_match_application',
            targetId: application.id,
            fromStatus: application.status,
            toStatus: 'approved',
            actorType: 'user',
            actorUserId: user.id,
            reason: dto.note ?? 'team_match_application_approved',
          },
          {
            targetType: 'team_match',
            targetId: application.teamMatchId,
            fromStatus: application.teamMatch.status,
            toStatus: 'matched',
            actorType: 'user',
            actorUserId: user.id,
            reason: 'team_match_application_approved',
          },
          ...otherRequestedApplications.map((otherApplication) => ({
            targetType: 'team_match_application' as const,
            targetId: otherApplication.id,
            fromStatus: 'requested' as const,
            toStatus: 'rejected' as const,
            actorType: 'user' as const,
            actorUserId: user.id,
            reason: 'another_team_match_application_approved',
          })),
        ],
      });
      return {
        updatedApplication: {
          id: application.id,
          teamMatchId: application.teamMatchId,
          applicantTeamId: application.applicantTeamId,
          status: 'approved' as const,
        },
        updatedTeamMatch,
        autoRejectedApplicantTeamIds: otherRequestedApplications.map((item) => item.applicantTeamId),
      };
    });

    // 알림: 신청팀 owner/manager에게 승인 안내 (fire-and-forget)
    this.emitNotificationToTeamManagers(
      [application.applicantTeamId],
      'team_match_application_approved',
      application.teamMatchId,
      `"${application.teamMatch.title}" 팀매치 신청이 승인됐어요.`,
    );
    // 자동 종료는 거절이 아니라 마감이다 — 거절 제목으로 보내면 호스트가 거절한 것처럼 읽힌다.
    this.emitNotificationToTeamManagers(
      result.autoRejectedApplicantTeamIds,
      'team_match_closed',
      application.teamMatchId,
      `"${application.teamMatch.title}" 팀매치는 다른 팀으로 정해졌어요. 다른 팀매치를 둘러봐요.`,
    );

    return {
      applicationId: result.updatedApplication.id,
      teamMatchId: result.updatedApplication.teamMatchId,
      applicantTeamId: result.updatedApplication.applicantTeamId,
      status: result.updatedApplication.status,
      teamMatchStatus: result.updatedTeamMatch.status,
      approvedApplicantTeamId: result.updatedTeamMatch.approvedApplicantTeamId,
    };
  }

  async rejectApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: RejectTeamMatchApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getApplicationWithTeamMatch(applicationId);
    if (application.teamMatch.platformManaged) {
      throw new ForbiddenException({
        code: 'ADMIN_MANAGED_TEAM_MATCH',
        message: '플랫폼이 생성한 팀매치는 관리자만 관리할 수 있어요.',
      });
    }
    assertTeamMatchHasHostAndStart(application.teamMatch);
    await this.assertCanManageTeam(user.id, application.teamMatch.hostTeamId);

    if (application.status !== 'requested') {
      throw stateConflict('Only requested team match applications can be rejected');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const transition = await tx.v1TeamMatchApplication.updateMany({
        where: { id: application.id, status: 'requested' },
        data: { status: 'rejected', reviewedByUserId: user.id, reviewedAt: new Date() },
      });
      if (transition.count !== 1) {
        throw stateConflict('Only requested team match applications can be rejected');
      }
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'team_match_application',
          targetId: application.id,
          fromStatus: application.status,
          toStatus: 'rejected',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'team_match_application_rejected',
        },
      });
      return { ...application, status: 'rejected' as const };
    });

    // 알림: 신청팀 owner/manager에게 거절 안내 (fire-and-forget)
    this.emitNotificationToTeamManagers(
      [application.applicantTeamId],
      'team_match_application_rejected',
      application.teamMatchId,
      `"${application.teamMatch.title}" 팀매치 신청이 거절됐어요.`,
    );

    return {
      applicationId: updated.id,
      teamMatchId: updated.teamMatchId,
      applicantTeamId: updated.applicantTeamId,
      status: updated.status,
    };
  }

  private emitNotificationToTeamManagers(
    teamIds: Array<string | null | undefined>,
    type: NotificationEventType,
    targetId: string | null,
    body?: string,
  ) {
    const uniqueTeamIds = [...new Set(teamIds.filter((teamId): teamId is string => Boolean(teamId)))];
    if (uniqueTeamIds.length === 0) return;

    this.notifications.emitToManyDeferred(
      async () =>
        [
          ...new Set(
            (
              await this.prisma.v1TeamMembership.findMany({
                where: { teamId: { in: uniqueTeamIds }, status: 'active', role: { in: ['owner', 'manager'] } },
                select: { userId: true },
              })
            ).map((membership) => membership.userId),
          ),
        ],
      type,
      targetId,
      body,
    );
  }

  private emitTeamMatchNotificationToApplicantManagers(
    teamMatchId: string,
    type: NotificationEventType,
    body?: string,
  ) {
    this.notifications.emitToManyDeferred(
      async () =>
        [
          ...new Set(
            (
              await this.prisma.v1TeamMatchApplication.findMany({
                where: {
                  teamMatchId,
                  status: { in: ['requested', 'approved', 'expired'] },
                },
                select: {
                  applicantTeam: {
                    select: {
                      memberships: {
                        where: { status: 'active', role: { in: ['owner', 'manager'] } },
                        select: { userId: true },
                      },
                    },
                  },
                },
              })
            ).flatMap((application) => application.applicantTeam.memberships.map((membership) => membership.userId)),
          ),
        ],
      type,
      teamMatchId,
      body,
    );
  }

  private teamMatchInclude(user: V1AuthUser | null) {
    return {
      field: { select: { name: true } },
      sport: { select: { id: true, name: true } },
      minSportLevel: { select: { id: true, code: true, name: true, sortOrder: true, sportId: true } },
      maxSportLevel: { select: { id: true, code: true, name: true, sortOrder: true, sportId: true } },
      region: { select: { id: true, name: true } },
      hostTeam: {
        select: {
          id: true,
          name: true,
          ownerUserId: true,
          status: true,
          sport: { select: { id: true, name: true } },
          profile: {
            select: {
              logoUrl: true,
              skillNote: true,
              minSportLevel: { select: { name: true } },
              maxSportLevel: { select: { name: true } },
            },
          },
          trustScore: { select: { trustState: true, mannerScore: true } },
          memberships: user
            ? { where: { userId: user.id, status: 'active' }, select: { id: true, userId: true, role: true, status: true } }
            : false,
        },
      },
      approvedApplicantTeam: {
        select: {
          id: true,
          name: true,
          sport: { select: { id: true, name: true } },
          profile: {
            select: {
              logoUrl: true,
              skillNote: true,
              minSportLevel: { select: { name: true } },
              maxSportLevel: { select: { name: true } },
            },
          },
          trustScore: { select: { trustState: true, mannerScore: true } },
          // 후기 자격은 "참가팀의 active 멤버"다(reviews.service.ts resolveReviewerTeams) —
          // 역할을 안 가린다. hostTeam 과 똑같이 현재 유저의 멤버십만 실어서, 화면이 그
          // 자격을 서버와 같은 기준으로 판정할 수 있게 한다.
          memberships: user
            ? { where: { userId: user.id, status: 'active' }, select: { userId: true, role: true, status: true } }
            : false,
        },
      },
      applications: {
        where: user ? { OR: [{ status: 'approved' }, { appliedByUserId: user.id }] } : { status: 'approved' },
        include: { applicantTeam: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      },
      // Task 17: the result-entry/approval screens need the underlying Game id
      // to call `/api/v1/games/:gameId/result-revisions*` — detail() is the
      // only route the v1 web client already fetches for a team match, so we
      // surface the 1:1 Game relation here instead of adding a new endpoint.
      game: { select: { id: true } },
      // 리그전 표시(2026-08-18). 이 관계가 없으면 응답에 리그 소속이 실리지 않아
      // 화면에서 "이 경기가 리그전인지" 알 방법이 아예 없다 -- 배지의 유일한 근거다.
      // 확장 단계라 league(신규)만 읽는다. 구 series 관계는 롤링 배포 창을 위해
      // 스키마에 남아 있지만 새 코드는 읽지 않는다.
      league: { select: { id: true, title: true } },
    } satisfies Prisma.V1TeamMatchInclude;
  }

  private toListItem(teamMatch: TeamMatchWithRelations, user: V1AuthUser | null, wins: number, placement: ListGroupPlacement) {
    return {
      teamMatchId: teamMatch.id,
      ...placement,
      title: teamMatch.title,
      descriptionPreview: teamMatch.description ? teamMatch.description.slice(0, 120) : null,
      imageUrl: teamMatch.imageUrl,
      listImageUrl: teamMatch.listImageUrl,
      sport: { sportId: teamMatch.sport.id, name: teamMatch.sport.name },
      region: teamMatch.region ? { regionId: teamMatch.region.id, name: teamMatch.region.name } : null,
      place: toPlaceView(teamMatch),
      startsAt: teamMatch.startAt,
      deadlineAt: teamMatch.deadlineAt,
      // 사이트맵 lastmod = 결과 확정(완료) 시각 ?? 갱신 시각.
      completedAt: teamMatch.completedAt,
      updatedAt: teamMatch.updatedAt,
      status: this.getApiStatus(teamMatch),
      displayState: this.getDisplayState(teamMatch),
      isLive: teamMatch.status === 'matched' && !teamMatch.leagueId && !teamMatch.tournamentId && !!teamMatch.startAt && teamMatch.startAt <= new Date(),
      platformManaged: teamMatch.platformManaged,
      hostTeam: teamMatch.hostTeam
        ? {
            teamId: teamMatch.hostTeam.id,
            name: teamMatch.hostTeam.name,
            logoUrl: teamMatch.hostTeam.profile?.logoUrl ?? null,
            trustState: teamMatch.hostTeam.trustScore?.trustState ?? 'none',
            mannerScore:
              teamMatch.hostTeam.trustScore?.mannerScore == null
                ? null
                : Number(teamMatch.hostTeam.trustScore.mannerScore),
            wins,
          }
        : null,
      costNote: teamMatch.costNote,
      // **누구와 붙는지**. 목록 카드가 이 값이 없어서 상대팀 이름 자리에 신청 상태
      // ('승인 완료'·'신청 마감')를 그렸다 — 상세에서 2026-08-25 에 이미 고친 결함인데
      // (`teamMatchOpponentLabel` 주석) 목록만 남아 있었다. `teamMatchInclude` 가
      // `approvedApplicantTeam` 을 이미 싣고 있어 **추가 쿼리는 없다.**
      // 이 필드가 채워졌다는 것 자체가 "상대가 확정됐다" 는 뜻이다 —
      // `approvedApplicantTeamId` 는 신청 승인(또는 리그 대진 편성) 때만 설정된다.
      approvedOpponentTeam: teamMatch.approvedApplicantTeam
        ? { teamId: teamMatch.approvedApplicantTeam.id, name: teamMatch.approvedApplicantTeam.name }
        : null,
      league: teamMatch.league ? { leagueId: teamMatch.league.id, title: teamMatch.league.title } : null,
      levelLabel: formatLevelRange(teamMatch.minSportLevel, teamMatch.maxSportLevel, teamMatch.formatNote),
      minLevel: teamMatch.minSportLevel ? { code: teamMatch.minSportLevel.code, name: teamMatch.minSportLevel.name } : null,
      maxLevel: teamMatch.maxSportLevel ? { code: teamMatch.maxSportLevel.code, name: teamMatch.maxSportLevel.name } : null,
      rulesText: this.formatMatchConditionsRulesText(teamMatch),
      genderRule: normalizeGenderRule(teamMatch.genderRule),
      matchFormat: teamMatch.matchFormat,
      matchStyle: teamMatch.matchStyle,
      uniformColor: teamMatch.uniformColor,
      paymentRequired: false,
      viewerState: this.getViewerState(teamMatch, user),
    };
  }

  private async getPublicTeamMatch(
    teamMatchId: string,
    user: V1AuthUser | null,
    options: { includeTrust?: boolean; includeCancelledLeague?: boolean } = {},
  ) {
    const teamMatch = await this.prisma.v1TeamMatch.findFirst({
      where: {
        id: teamMatchId,
        deletedAt: null,
        status: { notIn: ['archived'] },
        OR: [{ tournamentId: null }, { leagueId: { not: null } }],
        AND: [{
          // 공개 일정에 남기는 취소 리그 경기는 상세에서도 읽는다. 모집 신청 등 다른
          // 읽기 경로와 일반 친선 모집은 기존 취소 차단을 유지한다.
          OR: [
            { status: { not: 'cancelled' } },
            ...(options.includeCancelledLeague ? [{ leagueId: { not: null } }] : []),
          ],
        }, PUBLIC_COMPETITION_TEAM_MATCH_WHERE, {
          OR: [
            { hostTeam: { status: 'active', deletedAt: null } },
            { hostTeamId: null, leagueId: null, tournamentId: null },
          ],
        }, excludeUnfilledSlotFixturesWhere()],
      },
      include: this.teamMatchInclude(user),
    });
    if (!teamMatch || teamMatch.status === 'archived' ||
      (teamMatch.status === 'cancelled' && (!options.includeCancelledLeague || !teamMatch.leagueId))) {
      throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: 'Team match was not found' });
    }
    assertTeamMatchPublicInvariant(teamMatch);

    // 양 팀 신뢰점수는 detail() 응답에만 노출된다. applicationEligibility()/createApplication()은
    // 이를 참조하지 않으므로 불필요한 live 재계산(추가 쿼리)을 건너뛴다.
    if (options.includeTrust) {
      const participantTeamIds = [teamMatch.hostTeamId, teamMatch.approvedApplicantTeamId]
        .filter((teamId): teamId is string => teamId !== null);
      const trustByTeam = await computeRevealedTeamTrustBatch(this.prisma, participantTeamIds);
      if (teamMatch.hostTeam && teamMatch.hostTeamId) {
        const trust = trustByTeam.get(teamMatch.hostTeamId);
        teamMatch.hostTeam.trustScore = trust
          ? {
              trustState: trust.trustState,
              mannerScore: trust.mannerScore == null ? null : new Prisma.Decimal(trust.mannerScore),
            }
          : null;
      }
      if (teamMatch.approvedApplicantTeam && teamMatch.approvedApplicantTeamId) {
        const trust = trustByTeam.get(teamMatch.approvedApplicantTeamId);
        teamMatch.approvedApplicantTeam.trustScore = trust
          ? {
              trustState: trust.trustState,
              mannerScore: trust.mannerScore == null ? null : new Prisma.Decimal(trust.mannerScore),
            }
          : null;
      }
    } else {
      if (teamMatch.hostTeam) teamMatch.hostTeam.trustScore = null;
      if (teamMatch.approvedApplicantTeam) teamMatch.approvedApplicantTeam.trustScore = null;
    }

    return teamMatch;
  }

  private async loadOfficialWinCounts(teamIds: string[]): Promise<Map<string, number>> {
    if (teamIds.length === 0) return new Map();

    const rows = await this.prisma.$queryRaw<Array<{ teamId: string; wins: bigint }>>(Prisma.sql`
      SELECT trf.team_id AS "teamId", COUNT(*)::bigint AS wins
      FROM v1_team_record_facts trf
      INNER JOIN v1_games game
        ON game.id = trf.game_id
       AND game.current_official_revision_id = trf.revision_id
      WHERE trf.team_id IN (${Prisma.join(teamIds)})
        AND trf.result = 'WON'
      GROUP BY trf.team_id
    `);

    return new Map((rows ?? []).map((row) => [row.teamId, Number(row.wins)]));
  }

  private async getViewer(teamMatch: TeamMatchWithRelations, user: V1AuthUser | null) {
    if (!user) {
      return {
        state: 'guest',
        manageableHostTeam: false,
        manageableOpponentTeam: false,
        participantMember: false,
        canChat: false,
        eligibleTeams: [],
        manageRoute: null,
      };
    }
    const hostMembership = teamMatch.hostTeam?.memberships[0];
    const manageableHostTeam = hostMembership?.role === 'owner' || hostMembership?.role === 'manager';
    // 결과 승인 게이트용 — "상대팀(승인된 신청팀)의 owner/manager 인가".
    // `state === 'approved'` 로는 이 판정을 할 수 없다: 그건 **신청서를 낸 사람 한 명**만
    // 통과하는데, 리그 대진의 신청서는 운영자가 자동 생성하면서 appliedByUserId 가
    // 운영자로 남는다(league-match-admin.service.ts) -- 그래서 리그에서는 상대팀의
    // 누구도 결과를 승인할 수 없었다(alpha 실측: 원정팀 owner 의 state 가 'none').
    // 서버의 실제 권한 판정(games.service.ts resolveActor 의 opponent_result_decide)은
    // 이미 팀 멤버십 기준이므로, 화면도 같은 기준을 쓰게 맞춘다.
    const opponentMembership = teamMatch.approvedApplicantTeam?.memberships?.[0];
    const manageableOpponentTeam =
      opponentMembership?.role === 'owner' || opponentMembership?.role === 'manager';
    // 후기 자격 판정용 — 역할을 가리지 않는 "참가팀 소속" 여부.
    // `state` 는 이 목적에 못 쓴다: 'host_team' 은 host 팀 owner/manager 만, 'approved' 는
    // 신청서를 낸 사람 한 명만 받는다. 그 둘로 화면을 게이팅하면 양 팀 일반 팀원은 물론
    // (매니저가 신청한 경우) 신청팀 owner 까지 후기 진입점을 잃는데, 서버
    // (reviews.service.ts resolveReviewerTeams)는 두 팀의 active 멤버 전원을 허용한다.
    // 상대가 확정되지 않았으면 후기 대상 자체가 없으므로 false 다.
    const participantMember =
      teamMatch.approvedApplicantTeamId !== null &&
      ((teamMatch.hostTeam?.memberships.length ?? 0) > 0 || (teamMatch.approvedApplicantTeam?.memberships.length ?? 0) > 0);
    const eligibleTeams = await this.getUserManageableTeams(user.id);
    // 상세 응답에도 같은 자격 목록이 실린다 — applicationEligibility 와 **같은 근거**로
    // 판정해야 한다. 한쪽만 원장을 보게 두면 같은 팀이 두 응답에서 다른 자격으로 내려가고,
    // 그 갈림이 다시 "누를 수 있는데 반드시 실패하는 버튼"이 된다.
    const ledger = await readTeamMatchApplicationLedger(this.prisma, teamMatch.id);
    const canChat = Boolean(await this.prisma.v1TeamMatch.findFirst({
      where: { id: teamMatch.id, ...teamMatchChatEntitlementWhere(user.id) }, select: { id: true },
    }));
    return {
      state: this.getViewerState(teamMatch, user),
      manageableHostTeam,
      manageableOpponentTeam,
      participantMember,
      canChat,
      eligibleTeams: eligibleTeams.map((team) => {
        const { reasonCode } = judgeApplicationAttempt(teamMatch, ledger, user.id, team.id, team.sportId);
        return { teamId: team.id, name: team.name, role: team.memberships[0]?.role ?? 'member', eligible: reasonCode === 'OK', reasonCode };
      }),
      manageRoute:
        manageableHostTeam && !teamMatch.platformManaged
          ? `/team-matches/${teamMatch.id}/manage`
          : null,
    };
  }

  private getViewerState(teamMatch: TeamMatchWithRelations, user: V1AuthUser | null) {
    if (!user) return 'none';
    // 플랫폼 모집의 hostTeamId는 두 참가팀 중 HOME 사이드를 가리킬 뿐, 모집 운영자를
    // 뜻하지 않는다. 여기서 host_team을 부여하면 목록/상세가 "내가 만든 팀매치"와
    // "매치 관리"를 노출해 첫 승인 팀이 플랫폼 모집의 운영권을 얻은 것처럼 보인다.
    if (
      !teamMatch.platformManaged &&
      teamMatch.hostTeam?.memberships.some(
        (membership) =>
          membership.userId === user.id &&
          (membership.role === 'owner' || membership.role === 'manager'),
      )
    ) {
      return 'host_team';
    }
    const application = teamMatch.applications.find((item) => item.appliedByUserId === user.id);
    if (application?.status === 'approved') return 'approved';
    if (application?.status) return application.status;
    return 'none';
  }

  private async getManageableTeamMatch(user: V1AuthUser, teamMatchId: string) {
    const teamMatch = await this.prisma.v1TeamMatch.findFirst({
      where: {
        id: teamMatchId,
        deletedAt: null,
        status: { notIn: ['cancelled', 'archived'] },
        OR: [{ tournamentId: null }, { leagueId: { not: null } }],
      },
      include: {
        minSportLevel: { select: { code: true } },
        maxSportLevel: { select: { code: true } },
        hostTeam: { select: { id: true, sportId: true } },
      },
    });
    if (!teamMatch) throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: 'Team match was not found' });
    if (teamMatch.platformManaged) {
      throw new ForbiddenException({
        code: 'ADMIN_MANAGED_TEAM_MATCH',
        message: '플랫폼이 생성한 팀매치는 관리자만 관리할 수 있어요.',
      });
    }
    assertTeamMatchHasHostAndStart(teamMatch);
    assertTeamMatchHasHostRelation(teamMatch);
    await this.assertCanManageTeam(user.id, teamMatch.hostTeamId);
    return teamMatch;
  }

  private async getApplicationWithTeamMatch(applicationId: string) {
    const application = await this.prisma.v1TeamMatchApplication.findFirst({
      where: {
        id: applicationId,
        teamMatch: {
          deletedAt: null,
          status: { notIn: ['cancelled', 'archived'] },
          OR: [{ tournamentId: null }, { leagueId: { not: null } }],
        },
      },
      include: { teamMatch: true },
    });

    if (!application) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Team match application was not found',
      });
    }

    return application;
  }

  private async getUserManageableTeams(userId: string, teamId?: string) {
    return this.prisma.v1Team.findMany({
      where: {
        status: 'active',
        deletedAt: null,
        ...(teamId ? { id: teamId } : {}),
        memberships: { some: { userId, status: 'active', role: { in: ['owner', 'manager'] } } },
      },
      include: {
        memberships: { where: { userId, status: 'active' }, select: { role: true } },
        profile: { select: { logoUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async assertCanManageTeam(userId: string, teamId: string, client: Prisma.TransactionClient = this.prisma) {
    const membership = await client.v1TeamMembership.findFirst({
      where: { teamId, userId, status: 'active', role: { in: ['owner', 'manager'] }, team: { status: 'active', deletedAt: null } },
      select: { id: true, team: { select: { sportId: true, name: true } } },
    });
    if (!membership) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only team owners or managers can manage team matches' });
    return membership;
  }

  private teamMatchGameContext(
    user: V1AuthUser,
    role: 'team_owner' | 'team_manager',
    durableCommandId: string,
    payloadHash: string,
  ): GameCommandContext {
    return {
      actor: {
        actorType: 'USER',
        actorUserId: user.id,
        role,
      },
      expectedVersion: 0,
      durableCommandId,
      payloadHash,
    };
  }

  private async loadTeamMatchCreationSource(
    tx: Prisma.TransactionClient,
    hostTeamId: string,
    sportId: string,
    actorUserId: string,
  ) {
    const [competitionConfig, hostTeam] = await Promise.all([
      resolveTeamMatchCompetitionConfig(tx, sportId),
      tx.v1Team.findFirst({
        where: { id: hostTeamId, status: 'active', deletedAt: null },
        select: {
          id: true,
          name: true,
          memberships: {
            where: { status: 'active' },
            orderBy: { id: 'asc' },
            select: {
              id: true,
              userId: true,
              role: true,
              user: {
                select: {
                  profile: { select: { nickname: true, displayName: true } },
                },
              },
            },
          },
        },
      }),
    ]);
    if (competitionConfig === null || hostTeam === null) {
      throw new ConflictException({
        code: 'COMPETITION_CONFIG_REQUIRED',
        message: 'Team match creation requires an active competition config preset',
      });
    }
    const actorMembership = hostTeam.memberships.find(
      (membership) => membership.userId === actorUserId,
    );
    if (
      actorMembership === undefined ||
      (actorMembership.role !== 'owner' && actorMembership.role !== 'manager')
    ) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only team owners or managers can create a team match game',
      });
    }
    return {
      hostTeam,
      competitionConfigVersionId: competitionConfig.id,
      actorRole:
        actorMembership.role === 'owner'
          ? ('team_owner' as const)
          : ('team_manager' as const),
    };
  }

  private async resolveTeamGameActorRole(
    tx: Prisma.TransactionClient,
    teamId: string,
    actorUserId: string,
  ): Promise<'team_owner' | 'team_manager'> {
    const membership = await tx.v1TeamMembership.findFirst({
      where: {
        teamId,
        userId: actorUserId,
        status: 'active',
        role: { in: ['owner', 'manager'] },
      },
      select: { role: true },
    });
    if (membership === null) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only team owners or managers can replay a team match command',
      });
    }
    return membership.role === 'owner' ? 'team_owner' : 'team_manager';
  }

  private teamMatchGameSourceInput(
    teamMatchId: string,
    source: Awaited<ReturnType<TeamMatchesService['loadTeamMatchCreationSource']>>,
  ): GameSourceCreationInput {
    return {
      sourceType: V1GameSourceType.TEAM_MATCH,
      sourceId: teamMatchId,
      competitionConfigVersionId: source.competitionConfigVersionId,
      sides: [
        {
          sideKey: V1GameSideKey.HOME,
          teamId: source.hostTeam.id,
          displayNameSnapshot: source.hostTeam.name,
        },
        {
          sideKey: V1GameSideKey.AWAY,
          teamId: null,
          displayNameSnapshot: '상대 팀 미정',
        },
      ],
      participants: source.hostTeam.memberships.map((membership) => ({
        sourceParticipantId: membership.id,
        // 호스트 팀원의 실제 계정 — 이게 빠지면 `createFromSourceInTransaction`이
        // 신원 연결(ROSTER_ASSERTED)을 만들 대상 자체를 모른다. 팀장이 라인업을
        // 따로 저장하지 않으면 이 초기 스냅샷이 그대로 최신 리비전으로 남는다.
        userId: membership.userId,
        sideKey: V1GameSideKey.HOME,
        displayNameSnapshot:
          membership.user.profile?.nickname ??
          membership.user.profile?.displayName ??
          '팀원',
      })),
    };
  }

  private async loadPersistedGameSourceInput(
    tx: Prisma.TransactionClient,
    teamMatchId: string,
  ): Promise<GameSourceCreationInput> {
    const game = await tx.v1Game.findUnique({
      where: { teamMatchId },
      include: {
        sides: { orderBy: { sideKey: 'asc' } },
        participants: true,
      },
    });
    if (game === null) {
      throw new ConflictException({
        code: 'TEAM_MATCH_GAME_REQUIRED',
        message: 'The durable TeamMatch command has no committed Game',
      });
    }
    const sideKeyById = new Map(game.sides.map((side) => [side.id, side.sideKey]));
    const participants = game.participants.map((participant) => {
      const sideKey = sideKeyById.get(participant.sideId);
      if (sideKey === undefined) {
        throw new ConflictException({
          code: 'TEAM_MATCH_GAME_REQUIRED',
          message: 'A persisted Game participant has no source side',
        });
      }
      return {
        sourceParticipantId: participant.id,
        sideKey,
        displayNameSnapshot: participant.displayNameSnapshot,
        ...(participant.userId === null ? {} : { userId: participant.userId }),
        ...(participant.jerseyNumber === null
          ? {}
          : { jerseyNumber: participant.jerseyNumber }),
        ...(participant.position === null ? {} : { position: participant.position }),
      };
    });
    return {
      sourceType: V1GameSourceType.TEAM_MATCH,
      sourceId: teamMatchId,
      competitionConfigVersionId: game.competitionConfigVersionId,
      sides: game.sides.map((side) => ({
        sideKey: side.sideKey,
        teamId: side.teamId,
        displayNameSnapshot: side.displayNameSnapshot,
      })),
      participants,
    };
  }

  private assertActiveAccount(user: V1AuthUser) {
    if (user.accountStatus !== 'active') throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Account cannot mutate team matches' });
  }

  private async validateMasterRefs(sportId: string, regionId: string) {
    const sport = await this.prisma.v1Sport.findFirst({ where: { id: sportId, isActive: true }, select: { id: true } });
    if (!sport) throw validationError('sportId is invalid or inactive', 'sportId');
    const region = await this.prisma.v1Region.findFirst({ where: { id: regionId, isActive: true, level: 2 }, select: { id: true } });
    if (!region) throw validationError('regionId must be an active district region', 'regionId');
  }

  /**
   * 표시용 rulesText 파생값. 구조화 필드(matchFormat/matchStyle/uniformColor)가 진실이고
   * rulesText는 그 값들을 이어붙인 표시 전용 문자열일 뿐, 다시 파싱되지 않는다.
   * formatNote로의 폴백은 구조화 컬럼 3종이 전부 비어 있는 미백필 row(백필 CLI 실행 전
   * 레거시 데이터)만을 위한 것 — 백필 완료 후에는 이 분기를 타지 않는다.
   */
  private formatMatchConditionsRulesText(teamMatch: {
    formatNote: string | null;
    matchFormat: string | null;
    matchStyle: string[];
    uniformColor: string | null;
    genderRule: string | null;
    minSportLevel: { name: string } | null;
    maxSportLevel: { name: string } | null;
  }) {
    const levelLabel = formatLevelRange(teamMatch.minSportLevel, teamMatch.maxSportLevel, null);
    const hasStructuredConditions =
      Boolean(teamMatch.matchFormat) || teamMatch.matchStyle.length > 0 || Boolean(teamMatch.uniformColor);
    const conditionText = hasStructuredConditions
      ? [teamMatch.matchFormat, teamMatch.matchStyle.join(' · ') || null, teamMatch.uniformColor].filter(Boolean).join(' · ') || null
      : teamMatch.formatNote;
    return [levelLabel, conditionText, normalizeGenderRule(teamMatch.genderRule)].filter(Boolean).join(' · ') || null;
  }

  private getApiStatus(teamMatch: V1TeamMatch, now = new Date()) {
    const isOrdinaryMatch = !teamMatch.leagueId && !teamMatch.tournamentId;
    const hasNoOpponent = !teamMatch.approvedApplicantTeamId;
    if (isOrdinaryMatch && hasNoOpponent && teamMatch.status === 'recruiting' && teamMatch.deadlineAt && teamMatch.deadlineAt <= now) return 'closed';
    if (isOrdinaryMatch && hasNoOpponent && ['recruiting', 'closed'].includes(teamMatch.status) && teamMatch.startAt !== null && teamMatch.startAt <= now) return 'closed';
    return teamMatch.status;
  }

  private getDisplayState(teamMatch: V1TeamMatch, now = new Date()) {
    const status = this.getApiStatus(teamMatch, now);
    if (status === 'recruiting' && teamMatch.deadlineAt && teamMatch.deadlineAt < now) return 'closed';
    return status;
  }
}

type TeamMatchOperationalFields = {
  hostTeamId: string | null;
  startAt: Date | null;
};

/**
 * 일반 팀매치(리그 대진은 제외)의 공개 목록에서 끝난 일정을 정리한다. 진행 중·일시중지·종료(결과 대기)
 * 경기와 완료 7일 노출은 그대로 둔다.
 * - 경기 기록이 취소된 매치 — 게임만 취소하는 경로(`POST /games/:id/cancel`)는 팀매치를 matched 로 남긴다.
 * - 상대 확정 뒤 끝날 시각(없으면 시작 시각)이 지나도록 아무도 시작하지 않은 매치(게임 SCHEDULED).
 *   기록을 하나라도 남기면 게임이 LIVE 로 바뀌므로 SCHEDULED 는 실제로 아무 일도 없었던 경기다.
 */
function staleFriendlyTeamMatchWhere(now: Date): Prisma.V1TeamMatchWhereInput[] {
  return [
    { OR: [{ leagueId: { not: null } }, { NOT: { game: { is: { state: 'CANCELLED' } } } }] },
    {
      OR: [
        { leagueId: { not: null } },
        { status: { not: 'matched' } },
        { game: { is: { state: { in: ['LIVE', 'PAUSED', 'ENDED'] } } } },
        { endAt: { gte: now } },
        { endAt: null, OR: [{ startAt: null }, { startAt: { gte: now } }] },
      ],
    },
  ];
}

function deadlineAwareStatusWhere(
  status: 'recruiting' | 'closed',
  now: Date,
): Prisma.V1TeamMatchWhereInput {
  if (status === 'closed') {
    return {
      OR: [
        {
          status: 'closed',
        },
        {
          status: 'recruiting',
          leagueId: null,
          tournamentId: null,
          approvedApplicantTeamId: null,
          OR: [{ deadlineAt: { lte: now } }, { startAt: { lte: now } }],
        },
      ],
    };
  }
  return {
    status: 'recruiting',
    OR: [
      { leagueId: { not: null } },
      { tournamentId: { not: null } },
      { approvedApplicantTeamId: { not: null } },
      {
        AND: [
          { OR: [{ startAt: null }, { startAt: { gt: now } }] },
          { OR: [{ deadlineAt: null }, { deadlineAt: { gt: now } }] },
        ],
      },
    ],
  };
}

type TeamMatchReadFields = TeamMatchOperationalFields & {
  hostTeam: { id: string } | null;
  platformManaged: boolean;
  leagueId: string | null;
  tournamentId: string | null;
};

type TeamMatchPublicFields = TeamMatchReadFields & {
  region: { id: string; name: string } | null;
};

type TeamMatchHostFields = {
  hostTeam: { id: string } | null;
};

function assertTeamMatchHasHostAndStart<T extends TeamMatchOperationalFields>(
  teamMatch: T,
): asserts teamMatch is T & { hostTeamId: string; startAt: Date } {
  if (teamMatch.hostTeamId === null || teamMatch.startAt === null) {
    throw new ConflictException({
      code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID',
      message: '팀 매치의 호스트 팀 또는 경기 시작 시간이 없습니다.',
    });
  }
}

function assertTeamMatchHasHostRelation<T extends TeamMatchHostFields>(
  teamMatch: T,
): asserts teamMatch is T & { hostTeam: NonNullable<T['hostTeam']> } {
  if (teamMatch.hostTeam === null) {
    throw new ConflictException({
      code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID',
      message: '팀 매치의 호스트 팀 관계가 없습니다.',
    });
  }
}

function assertTeamMatchReadInvariant<T extends TeamMatchReadFields>(
  teamMatch: T,
): asserts teamMatch is T & { startAt: Date } {
  if (teamMatch.startAt === null) {
    throw new ConflictException({
      code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID',
      message: '팀 매치의 경기 시작 시간이 없습니다.',
    });
  }
  if (teamMatch.hostTeamId !== null && teamMatch.hostTeam?.id !== teamMatch.hostTeamId) {
    throw new ConflictException({
      code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID',
      message: '팀 매치의 호스트 팀 정보가 일치하지 않습니다.',
    });
  }
  if (teamMatch.hostTeamId === null && (!teamMatch.platformManaged || teamMatch.hostTeam !== null || teamMatch.leagueId !== null || teamMatch.tournamentId !== null)) {
    throw new ConflictException({
      code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID',
      message: '플랫폼 모집 팀매치의 팀 정보가 올바르지 않습니다.',
    });
  }
}

function assertTeamMatchPublicInvariant<T extends TeamMatchPublicFields>(
  teamMatch: T,
): asserts teamMatch is T & { startAt: Date; region: NonNullable<T['region']> } {
  assertTeamMatchReadInvariant(teamMatch);
  if (teamMatch.region === null) {
    throw new ConflictException({
      code: 'TEAM_MATCH_OPERATIONAL_DATA_INVALID',
      message: '팀 매치의 지역 정보가 없습니다.',
    });
  }
}

// 리그 일괄 생성 행은 startAt·createdAt이 전부 동일할 수 있어, 유일 tie-breaker(id)가
// 없으면 cursor 페이지네이션 경계에서 행이 누락/중복된다.
type TeamMatchApplicationLedgerRow = Pick<
  V1TeamMatchApplication,
  'id' | 'teamMatchId' | 'applicantTeamId' | 'appliedByUserId' | 'status'
>;

/** 이 팀매치의 신청서를 사용자 필터 없이 전부 읽는다 — 중복 판정의 유일한 근거다. */
function readTeamMatchApplicationLedger(
  client: PrismaService | Prisma.TransactionClient,
  teamMatchId: string,
): Promise<TeamMatchApplicationLedgerRow[]> {
  return client.v1TeamMatchApplication.findMany({
    where: { teamMatchId },
    select: { id: true, teamMatchId: true, applicantTeamId: true, appliedByUserId: true, status: true },
  });
}

/** "살아 있는" 신청서 — 철회·거절·만료는 아무 자리도 차지하지 않으므로 재신청을 막지 않는다. */
function isLiveApplication(status: V1TeamMatchApplication['status']) {
  return status === 'requested' || status === 'approved';
}

/**
 * 팀매치 신청 중복 판정.
 *
 * **신청 주체는 팀이다.** DB 제약(@@unique([teamMatchId, applicantTeamId]))도, 신청·철회
 * 권한(assertCanManageTeam)도 팀 단위이고, 승인은 나머지 requested 를 전부 자동 거절해
 * 상대팀을 정확히 하나로 만든다. 그래서 판정도 두 층이다:
 *
 *  ① **같은 팀**에 살아 있는 신청서가 있으면 그건 새 신청이 아니라 "그 팀의 신청서"다.
 *     같은 팀의 다른 매니저가 눌렀어도 마찬가지다 — 그 매니저는 이미 같은 신청서를 철회할
 *     수 있다(withdrawApplication 도 applicantTeamId 로 권한을 본다). 그래서 기존 어휘인
 *     ALREADY_REQUESTED / ALREADY_APPROVED 로 수렴시킨다(화면이 이미 처리하는 코드다).
 *     종전엔 이 조합이 사용자 필터 때문에 안 보여 create() 가 unique 제약에 걸렸다.
 *  ② **같은 사용자**가 다른 팀으로 살아 있는 신청서를 갖고 있으면 새 신청을 막는다. unique
 *     가 팀 단위라 DB 로는 못 막는 조합이고, C2 결함이 만들던 유령 신청서(한 사람이 한
 *     팀매치에 2건)가 정확히 이 모양이다 — 호스트가 유령 쪽을 승인하면 approveApplication
 *     이 나머지 requested 를 자동 거절해 **신청한 적 없는 팀이 상대팀으로 확정**된다.
 *     다른 사람이 자기 팀으로 내는 신청은 정상 경쟁이므로 막지 않는다.
 */
function judgeApplicationAttempt(
  teamMatch: Pick<V1TeamMatch, 'hostTeamId' | 'status' | 'startAt' | 'deadlineAt' | 'sportId'>,
  ledger: TeamMatchApplicationLedgerRow[],
  userId: string,
  applicantTeamId: string,
  applicantTeamSportId: string,
): { reasonCode: string; teamApplication?: TeamMatchApplicationLedgerRow } {
  const teamApplication = ledger.find((row) => row.applicantTeamId === applicantTeamId);
  const reasonCode = getEligibilityReason(teamMatch, applicantTeamId, applicantTeamSportId, teamApplication);
  if (reasonCode !== 'OK') return { reasonCode, teamApplication };
  const liveOnAnotherTeam = ledger.some(
    (row) =>
      row.appliedByUserId === userId &&
      row.applicantTeamId !== applicantTeamId &&
      isLiveApplication(row.status),
  );
  if (liveOnAnotherTeam) return { reasonCode: 'ALREADY_REQUESTED_WITH_ANOTHER_TEAM', teamApplication };
  return { reasonCode: 'OK', teamApplication };
}

function getEligibilityReason(
  teamMatch: Pick<V1TeamMatch, 'hostTeamId' | 'status' | 'startAt' | 'deadlineAt' | 'sportId'>,
  applicantTeamId: string,
  applicantTeamSportId: string,
  application?: Pick<V1TeamMatchApplication, 'status'>,
) {
  if (teamMatch.hostTeamId === applicantTeamId) return 'HOST_TEAM_CANNOT_APPLY';
  // create()/update() 는 호스트 팀의 종목이 팀매치 종목과 같아야 한다는 불변식을 이미
  // 강제한다(this.create:390, this.update:538) — 신청 쪽에도 같은 불변식을 지켜야
  // approveApplication 이 다른 종목 팀을 AWAY 로 확정하는(hydrateApprovedAwaySnapshot)
  // 되돌릴 수 없는 사고를 막는다. 기존 신청 상태보다 먼저 검사해, 종목이 다르면
  // ALREADY_REQUESTED 같은 오해의 소지가 있는 사유로 가려지지 않게 한다.
  if (teamMatch.sportId !== applicantTeamSportId) return 'SPORT_MISMATCH';
  if (application?.status === 'requested') return 'ALREADY_REQUESTED';
  if (application?.status === 'approved') return 'ALREADY_APPROVED';
  if (teamMatch.status === 'matched') return 'MATCHED_ALREADY';
  if (
    teamMatch.status !== 'recruiting' ||
    teamMatch.startAt === null ||
    teamMatch.startAt < new Date() ||
    (teamMatch.deadlineAt && teamMatch.deadlineAt <= new Date())
  ) return 'NOT_RECRUITING';
  return 'OK';
}

function getEligibilityReasonMessage(reasonCode: string) {
  const messages: Record<string, string> = {
    OK: '신청할 수 있어요.',
    HOST_TEAM_CANNOT_APPLY: '호스트 팀은 자기 팀매치에 신청할 수 없어요.',
    SPORT_MISMATCH: '팀매치 종목과 같은 종목의 팀만 신청할 수 있어요.',
    ALREADY_REQUESTED: '이미 신청해서 승인을 기다리고 있어요.',
    ALREADY_REQUESTED_WITH_ANOTHER_TEAM: '이미 다른 팀으로 신청 중이에요. 그 신청을 먼저 취소해주세요.',
    ALREADY_APPROVED: '이미 승인된 신청이에요.',
    MATCHED_ALREADY: '이미 매칭이 완료됐어요.',
    NOT_RECRUITING: '지금은 모집 중인 팀매치가 아니에요.',
  };

  return messages[reasonCode] ?? '신청할 수 없어요.';
}

function validationError(message: string, field: string) {
  return new BadRequestException({ code: 'VALIDATION_FAILED', message, details: { field } });
}

function stateConflict(message: string, code = 'STATE_CONFLICT') {
  return new ConflictException({ code, message });
}
