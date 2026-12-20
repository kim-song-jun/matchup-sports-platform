import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, V1Match, V1MatchApplication, V1MatchParticipant } from '@prisma/client';
import { V1AuthUser } from '../auth/v1-auth-user';
import { ChatService } from '../chat/chat.service';
import { decodeReferenceTimeCursor, encodeReferenceTimeCursor } from '../common/pagination/reference-time-cursor';
import { kstParts } from '../common/quiet-hours';
import { recruitingNowWhere, startsTodayWhere, toSportFacets, totalFromSportFacets } from '../common/pagination/list-facets';
import { dropCursorRow, resumeAfterCursorArgs } from '../common/pagination/resume-after-cursor';
import { isResumableStatePriorityCursor, paginateIdsByStatePriority } from '../league-matches/league-lifecycle-rules';
import { baseListStatusGroup, groupIdsByListStatus, listGroupOrderBy, listStatusGroupsFor } from '../common/pagination/list-status-groups';
import { isInPreferredRegion, PREFERRED_REGION_SELECT } from '../common/region/preferred-region';
import {
  LIST_GROUP_PARTICIPANT_STATUSES,
  matchApiStatus,
  matchHostParticipates,
  matchListGroup,
  matchParticipantCount,
  tallyParticipantsByMatch,
} from './match-list-group';
import { NotificationsService } from '../notifications/notifications.service';
import { PlaceProvider, PlaceView, resolvePlaceSnapshot, toPlaceColumns, toPlaceView } from '../places/place-snapshot';
import { PrismaService } from '../prisma/prisma.service';
import { assertCreatorProfileComplete } from '../profile/creator-profile.guard';
import { formatLevelRange, levelCodeConstraints, parseLevelCodes, resolveSportLevelRange } from '../sports/level-range';
import {
  ApproveMatchApplicationDto,
  ChangeMatchParticipantDto,
  CreateMatchApplicationDto,
  ListMatchApplicationsQueryDto,
  RejectMatchApplicationDto,
  WithdrawMatchApplicationDto,
} from './dto/match-application.dto';
import { CompleteMatchDto } from './dto/complete-match.dto';
import { MatchesQueryDto, MyMatchesQueryDto } from './dto/matches-query.dto';
import { CancelMatchDto, CloseMatchDto, MutateMatchDto, ReopenMatchDto, UpdateMatchDto } from './dto/mutate-match.dto';

type MatchWithRelations = V1Match & {
  sport: { id: string; name: string };
  minSportLevel: { id: string; code: string; name: string; sortOrder: number; sportId: string } | null;
  maxSportLevel: { id: string; code: string; name: string; sortOrder: number; sportId: string } | null;
  region: { id: string; name: string } | null;
  participants: Array<
    V1MatchParticipant & {
      user: { profile: { nickname: string; displayName: string | null; profileImageUrl: string | null } | null };
    }
  >;
  applications: V1MatchApplication[];
  hostUser: {
    id: string;
    profile: { nickname: string; displayName: string | null; profileImageUrl: string | null } | null;
    reputationSummary: { trustState: 'verified' | 'estimated' | 'sample' | 'none' } | null;
  };
};

@Injectable()
export class MatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly chat: ChatService,
  ) {}

  async list(user: V1AuthUser | null, query: MatchesQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const now = new Date();
    // 구간 경계는 첫 페이지에서 정해 커서로 이어받는다. `now` 는 가시성 조건 전용이다.
    const { cursor, referenceTime: splitAt } = decodeReferenceTimeCursor(query.cursor, now);
    const fullMatchIds = query.recruitingOnly ? await this.findFullRecruitingMatchIds(now) : [];
    const where = this.listWhere(query, now, fullMatchIds);
    // 묶음 순서(list-status-groups.ts): 진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기.
    // 개인 매치 상태는 인원으로 정해져 DB 조건으로 가를 수 없다 — 행마다 카드와 같은 기준(matchListGroup)으로 묶고,
    // 묶음 안 순서만 DB 정렬로 읽는다. 커서는 "<묶음>:<id>@<기준 시각>"이다.
    // 활동 지역 우선(preferRegionId)이면 각 묶음 앞에 "내 지역" 하위 묶음이 서서, 묶음 순서는 그대로 두고 묶음 안에서만 내 지역이 먼저다.
    const preferRegionId = query.preferRegionId || undefined;
    const statusGroups = listStatusGroupsFor(preferRegionId !== undefined);
    // ponytail: 공개 범위 전체의 상태·참가 인원을 매 요청 읽는다 — 공개 목록이 수천 건을 넘으면 묶음을 컬럼으로 저장하는 쪽으로.
    const [candidates, participantGroups, counts] = await Promise.all([
      this.prisma.v1Match.findMany({
        where,
        select: {
          id: true,
          status: true,
          startAt: true,
          endAt: true,
          deadlineAt: true,
          maxParticipants: true,
          proceedConfirmedAt: true,
          ...PREFERRED_REGION_SELECT,
        },
      }),
      this.prisma.v1MatchParticipant.groupBy({
        by: ['matchId', 'status', 'role'],
        where: { status: { in: [...LIST_GROUP_PARTICIPANT_STATUSES] }, match: where },
        _count: { _all: true },
      }),
      query.includeFacets && !isResumableStatePriorityCursor(cursor, statusGroups)
        ? this.countListFacets(query, now, fullMatchIds)
        : Promise.resolve(null),
    ]);
    const tallies = tallyParticipantsByMatch(participantGroups);
    const idsByGroup = groupIdsByListStatus(
      candidates,
      (row) => matchListGroup(row, tallies.get(row.id), splitAt),
      preferRegionId === undefined ? undefined : (row) => isInPreferredRegion(row, preferRegionId),
    );
    const { items: pageItems, hasNext, nextCursor } = await paginateIdsByStatePriority({
      stateGroups: statusGroups,
      limit,
      cursor,
      fetchGroupIds: async (group, page) => {
        const ids = idsByGroup.get(group) ?? [];
        if (ids.length === 0) return [];
        const rows = await this.prisma.v1Match.findMany({
          where: { id: { in: ids } },
          orderBy: listGroupOrderBy(baseListStatusGroup(group), query.sort),
          ...resumeAfterCursorArgs(page.cursorId, page.take),
          select: { id: true },
        });
        return dropCursorRow(rows, page.cursorId, page.take).map((row) => row.id);
      },
      loadByIds: (ids) => this.prisma.v1Match.findMany({ where: { id: { in: ids } }, include: this.matchInclude(user) }),
    });

    return {
      items: pageItems.map((match) => this.toListItem(match, user)),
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
   * 전체 건수는 종목 건수에서 얻는다. 쿼리는 groupBy 1 + count 2 + 정원 찬 글 id raw SQL 1(recruitingOnly 면 생략)이다.
   */
  private async countListFacets(query: MatchesQueryDto, now: Date, listFullMatchIds: string[]) {
    // 모집 중 칩은 토글이 꺼져 있어도 "켜면 몇 건인지"를 세므로 정원 찬 글 목록이 항상 필요하다.
    const fullMatchIds = query.recruitingOnly ? listFullMatchIds : await this.findFullRecruitingMatchIds(now);
    const [sportRows, today, recruiting] = await Promise.all([
      this.prisma.v1Match.groupBy({
        by: ['sportId'],
        where: this.listWhere({ ...query, sportId: undefined }, now, fullMatchIds),
        _count: { _all: true },
      }),
      this.prisma.v1Match.count({ where: this.listWhere({ ...query, today: true }, now, fullMatchIds) }),
      this.prisma.v1Match.count({ where: this.listWhere({ ...query, recruitingOnly: true }, now, fullMatchIds) }),
    ]);
    const sports = toSportFacets(sportRows);
    return { totalCount: totalFromSportFacets(sports, query.sportId), facets: { sports, today, recruiting } };
  }

  /**
   * 정원이 찬 모집 중 글의 id. 참가자 수는 저장된 컬럼이 없고 Prisma where 가 관계 수와 컬럼을 비교하지
   * 못해 SQL 로 센다. 대상은 시작 전 'recruiting' 글뿐이라 범위가 작고, 참가자 수 정의는
   * getParticipantCount(active·completed, 호스트 포함)와 같다.
   */
  private async findFullRecruitingMatchIds(now: Date): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT m.id FROM v1_matches m
      WHERE m.deleted_at IS NULL AND m.status = 'recruiting' AND m.start_at >= ${now}
        AND (SELECT COUNT(*) FROM v1_match_participants p
             WHERE p.match_id = m.id AND p.status IN ('active', 'completed')) >= m.max_participants`;
    return rows.map((row) => row.id);
  }

  /**
   * 목록·건수가 함께 쓰는 단일 where. 첫 페이지의 totalCount/facets 는 이 함수에 필터를 하나씩 뺀
   * query 를 넣어 세므로, 가시성·삭제·공개 규칙이 목록과 어긋날 수 없다.
   */
  private listWhere(query: MatchesQueryDto, now: Date, fullMatchIds: string[] = []): Prisma.V1MatchWhereInput {
    const isDefaultDiscovery = query.status === undefined;
    const status = query.status ?? 'recruiting';
    const publicHistoryFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const constraints: Prisma.V1MatchWhereInput[] = [
      ...(query.today ? [startsTodayWhere(now)] : []),
      ...(query.recruitingOnly ? [recruitingNowWhere(now), { id: { notIn: fullMatchIds } } satisfies Prisma.V1MatchWhereInput] : []),
      // 일반 탐색은 마감 글도 경기 전까지 남기지만, 추천순은 즉시 신청할 수 있는
      // 모집 글만 보여줘야 하므로 추천에서만 신청 마감 조건을 적용한다.
      ...(status === 'recruiting' && query.sort === 'recommended'
        ? [{ OR: [{ deadlineAt: null }, { deadlineAt: { gte: now } }] } satisfies Prisma.V1MatchWhereInput]
        : []),
      ...(query.query
        ? [{
            OR: [
              { title: { contains: query.query, mode: 'insensitive' } },
              { description: { contains: query.query, mode: 'insensitive' } },
              { placeName: { contains: query.query, mode: 'insensitive' } },
              // 검색창 placeholder 가 "지역"을 약속한다 — 팀매치 검색과 같은 범위로 지역명도 훑는다.
              { region: { name: { contains: query.query, mode: 'insensitive' } } },
            ],
          } satisfies Prisma.V1MatchWhereInput]
        : []),
      ...levelCodeConstraints(parseLevelCodes(query.levelCodes)),
    ];
    return {
      deletedAt: null,
      // status='recruiting'인 raw DB 행에는 시작 시각이 이미 지난("만료") 매치도 섞여 있다 —
      // v1에는 만료를 자동으로 다른 status로 넘기는 cron이 없기 때문이다. 'recruiting' 조회는
      // 그 만료분을 제외해야 목록 정렬(startAt asc)이 가장 오래된 죽은 매치로 첫 페이지를
      // 채우지 않는다(2026-08-27 감사 M-A-personal-match-state). 'expired' 조회 분기와
      // completed/cancelled 등 나머지 status 조회는 과거 startAt을 의도적으로 포함해야 하므로
      // 그대로 둔다.
      ...(status === 'expired'
        ? { startAt: { lt: now } }
        : isDefaultDiscovery
          ? {
              // 일반 목록은 모집 전후의 흐름을 잇되, 추천순은 지금 신청 가능한 글만 유지한다.
              // 경기 중·종료 확인 중·최근 완료 글은 종료 기준 최대 7일 동안 공개한다.
              ...(query.sort === 'recommended'
                ? {
                    status: { in: ['recruiting'] },
                    startAt: { gte: now },
                  }
                : {
                    OR: [
                      {
                        status: { in: ['recruiting', 'closed'] },
                        OR: [
                          { startAt: { gte: now } },
                          { endAt: { gte: publicHistoryFrom } },
                          { endAt: null, startAt: { gte: publicHistoryFrom } },
                        ],
                      },
                      {
                        status: 'completed',
                        OR: [
                          { completedAt: { gte: publicHistoryFrom } },
                          { completedAt: null, startAt: { gte: publicHistoryFrom } },
                        ],
                      },
                    ],
                  }),
            }
          : status === 'recruiting'
          ? { status, startAt: { gte: now } }
          : { status }),
      ...(query.sportId ? { sportId: query.sportId } : {}),
      // regionId로 시/도(레벨1)를 고르면 그 하위 구/군(레벨2)도 함께 담는다 — 매치의
      // regionId는 실제로는 항상 구/군 단위라(validateMasterRefs level:2), 시/도 id로 단순
      // 동등비교하면 결과가 0건이 된다. 관계 필터라 별도 조회 없이 한 번의 JOIN으로 끝난다.
      ...(query.regionId
        ? { region: { OR: [{ id: query.regionId }, { parentId: query.regionId }] } }
        : {}),
      ...(query.genderRule ? { genderRule: getGenderRuleWhere(query.genderRule) } : {}),
      ...(constraints.length ? { AND: constraints } : {}),
    };
  }

  async myMatches(user: V1AuthUser, query: MyMatchesQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const relationWhere: Prisma.V1MatchWhereInput =
      query.mode === 'created'
        ? { hostUserId: user.id }
        : {
            OR: [
              {
                participants: {
                  some: {
                    userId: user.id,
                    role: 'participant',
                    status: { in: ['active', 'completed', 'no_show'] },
                  },
                },
              },
              {
                applications: {
                  some: {
                    applicantUserId: user.id,
                    status: { in: ['requested', 'approved'] },
                  },
                },
              },
              // 호스트가 승인을 취소한 매치. 매치 자체가 취소돼 접수 중 신청이 함께 닫힌 경우는 제외한다.
              ...(query.includeRemoved
                ? [{
                    status: { not: 'cancelled' as const },
                    applications: {
                      some: {
                        applicantUserId: user.id,
                        status: 'cancelled_by_host' as const,
                        reviewedAt: { gte: new Date(Date.now() - REMOVED_HISTORY_DAYS * 24 * 60 * 60 * 1000) },
                      },
                    },
                  }]
                : []),
            ],
          };
    const matches = await this.prisma.v1Match.findMany({
      where: {
        deletedAt: null,
        ...relationWhere,
      },
      orderBy: [{ startAt: 'desc' }, { createdAt: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      // 공개 목록·상세의 참가자 목록에는 불참자를 섞지 않되, 내 이력에서는 현재 사용자의
      // no_show 행을 함께 읽어 viewer.participantStatus로 구분한다.
      include: this.matchInclude(user, true),
    });
    const pageItems = matches.slice(0, limit);
    const hasNext = matches.length > limit;

    return {
      items: pageItems.map((match) => this.toListItem(match, user)),
      pageInfo: {
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
        hasNext,
      },
    };
  }

  async detail(user: V1AuthUser | null, matchId: string) {
    const match = await this.prisma.v1Match.findFirst({
      where: {
        id: matchId,
        deletedAt: null,
      },
      // 본인의 불참 행도 읽어야 viewer 가 신청 승인 상태로 떨어지지 않는다(myMatches 와 같은 규칙).
      include: this.matchInclude(user, true),
    });

    if (!match) {
      throw new NotFoundException({
        code: 'NOT_FOUND_OR_ARCHIVED',
        message: 'Match was not found',
      });
    }

    const viewer = this.getViewer(match, user);
    const participantsPreview = match.participants.filter((participant) => participant.role === 'host').slice(0, 1).map((participant) => ({
      participantId: participant.id,
      userId: participant.userId,
      displayName:
        participant.user.profile?.nickname ?? participant.user.profile?.displayName ?? '참가자',
      role: participant.role,
      status: participant.status === 'active' ? 'confirmed' : participant.status,
    }));

    return {
      matchId: match.id,
      title: match.title,
      description: match.description,
      imageUrl: match.imageUrl,
      sport: { sportId: match.sport.id, name: match.sport.name },
      region: match.region ? { regionId: match.region.id, name: match.region.name } : null,
      place: toPlaceView(match),
      isOnline: match.isOnline,
      startsAt: match.startAt,
      endsAt: match.endAt,
      deadlineAt: match.deadlineAt,
      capacity: match.maxParticipants,
      participantCount: this.getParticipantCount(match),
      hostParticipates: this.getHostParticipates(match),
      status: this.getApiStatus(match, this.getParticipantCount(match, true), this.getHostParticipates(match) ? 1 : 0),
      displayState: this.getDisplayState(match),
      lifecycle: {
        canEdit: ['recruiting', 'closed'].includes(match.status) && !['in_progress', 'completion_pending'].includes(this.getDisplayState(match)),
        canConfirmProceed: this.getDisplayState(match) === 'on_hold' && match.participants.some(p => p.role === 'participant' && p.status === 'active'),
        canDelete: user?.id === match.hostUserId && await this.prisma.v1MatchApplication.count({ where: { matchId: match.id } }) === 0 && await this.prisma.v1MatchParticipant.count({ where: { matchId: match.id, role: 'participant' } }) === 0 && ['recruiting', 'closed', 'cancelled'].includes(match.status),
        onHoldReason: this.getDisplayState(match) === 'on_hold' ? (!match.participants.some(p => p.role === 'participant' && p.status === 'active') ? 'NO_PARTICIPANTS' : 'UNDER_CAPACITY') : null,
      },
      levelLabel: formatLevelRange(match.minSportLevel, match.maxSportLevel, match.levelNote),
      minLevel: match.minSportLevel ? { code: match.minSportLevel.code, name: match.minSportLevel.name } : null,
      maxLevel: match.maxSportLevel ? { code: match.maxSportLevel.code, name: match.maxSportLevel.name } : null,
      // genderRule·costNote는 각각 성별 조건/참가비로 이미 구조화 필드가 있다 — 여기 합쳐
      // 보내면 상세 화면의 "규칙" 카드에 참가비·성별이 한 번 더 찍힌다(2026-09-22 리뷰).
      rulesText: match.levelNote,
      genderRule: match.genderRule,
      costNote: match.costNote,
      approvalRequired: true,
      paymentRequired: false,
      host: {
        userId: match.hostUser.id,
        displayName:
          match.hostUser.profile?.nickname ?? match.hostUser.profile?.displayName ?? '호스트',
        profileImageUrl: match.hostUser.profile?.profileImageUrl ?? null,
        trustState: match.hostUser.reputationSummary?.trustState ?? 'none',
      },
      participantsPreview,
      viewer: viewer.state === 'cancelled_by_host' && viewer.applicationId
        ? { ...viewer, endedReason: await this.findHostCancelReason(viewer.applicationId) }
        : viewer.state === 'rejected'
          ? { ...viewer, rejectedAt: match.applications[0]?.reviewedAt ?? null }
          : viewer,
      canComplete: viewer.state === 'host' && ['recruiting', 'closed'].includes(match.status)
        && this.getDisplayState(match) === 'completion_pending',
      canWithdraw: viewer.state === 'participant' && ['recruiting', 'closed'].includes(match.status)
        && match.startAt > new Date(),
      completedAt: match.completedAt,
    };
  }

  /**
   * #3 1단계: 새 Venue 테이블 없이, 이 사용자가 과거에 실제로 입력했던 장소를
   * 최근 것부터 최대 5개 돌려준다. 위저드의 장소 입력창 포커스 시 칩으로
   * 노출해 탭 한 번으로 채울 수 있게 한다.
   *
   * Prisma `distinct`는 Postgres `DISTINCT ON`으로 컴파일되는데, 이때
   * `orderBy`가 distinct 필드로 시작해야 한다 — `distinct: ['placeName']` +
   * `orderBy: { createdAt: 'desc' }` 조합은 "최근순 distinct 장소"라는 의도와
   * 어긋난다(league-match-admin.service.ts의 loadRecentVenues와 동일한
   * 이유로, 넉넉히 가져온 뒤 애플리케이션에서 dedup한다).
   */
  async recentVenues(user: V1AuthUser) {
    const rows = await this.prisma.v1Match.findMany({
      where: { hostUserId: user.id, deletedAt: null },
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

  async applicationEligibility(user: V1AuthUser, matchId: string) {
    const match = await this.prisma.v1Match.findFirst({
      where: { id: matchId, deletedAt: null },
      include: this.matchInclude(user),
    });

    if (!match) {
      throw new NotFoundException({
        code: 'NOT_FOUND_OR_ARCHIVED',
        message: 'Match was not found',
      });
    }

    const viewer = this.getViewer(match, user);
    const reasonCode = this.getEligibilityReason(match, viewer.state);

    return {
      matchId: match.id,
      eligible: reasonCode === 'OK',
      reasonCode,
      message: getReasonMessage(reasonCode),
      viewerState: viewer.state === 'guest' ? 'none' : viewer.state,
      applicationId: viewer.applicationId,
      participantId: viewer.participantId,
      requiresApproval: true,
      requiresPayment: false,
    };
  }

  /** 이름이 요청에 있으면 스냅샷 전체를 교체한다 — 좌표가 안 오면 null 이라 새 이름에 옛 핀이 남지 않는다. */
  private resolvePlace(dto: MutateMatchDto) {
    const snapshot = resolvePlaceSnapshot({
      name: dto.manualPlaceName,
      address: dto.addressText,
      latitude: dto.placeLatitude,
      longitude: dto.placeLongitude,
      provider: dto.placeProvider,
      providerPlaceId: dto.placeProviderId,
    });
    if (!snapshot) throw validationError('장소를 입력해 주세요', 'manualPlaceName');
    return { snapshot, columns: { ...toPlaceColumns(snapshot), placeName: snapshot.name } };
  }

  async create(user: V1AuthUser, dto: MutateMatchDto) {
    this.assertActiveAccount(user);
    await assertCreatorProfileComplete(this.prisma, user.id);
    const dates = this.validateMatchDates(dto);
    const place = this.resolvePlace(dto);
    await this.validateMasterRefs(dto.sportId, dto.regionId);

    // 주최자가 참가하면 정원엔 나 + 1명 이상 자리가 있어야 한다 — 안 그러면 아무도 못 받는 매치가 된다.
    if (dto.hostParticipates !== false && dto.capacity < 2) {
      throw validationError('주최자가 참가하면 정원은 2명 이상이어야 해요', 'capacity');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const levelRange = await resolveSportLevelRange(tx, dto.sportId, dto.minLevelCode, dto.maxLevelCode);
      const match = await tx.v1Match.create({
        data: {
          hostUserId: user.id,
          sportId: dto.sportId,
          regionId: dto.regionId,
          title: dto.title,
          description: dto.description ?? null,
          imageUrl: dto.imageUrl ?? null,
          ...place.columns,
          startAt: dates.startsAt,
          endAt: dates.endsAt,
          deadlineAt: dates.deadlineAt,
          maxParticipants: dto.capacity,
          levelNote: dto.rulesText ?? null,
          minSportLevelId: levelRange.minSportLevelId,
          maxSportLevelId: levelRange.maxSportLevelId,
          genderRule: dto.genderRule ?? null,
          costNote: dto.costNote ?? null,
          status: 'recruiting',
        },
      });

      const participant = dto.hostParticipates === false
        ? null
        : await tx.v1MatchParticipant.create({
            data: {
              matchId: match.id,
              userId: user.id,
              role: 'host',
              status: 'active',
              approvedAt: new Date(),
            },
          });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match',
          targetId: match.id,
          fromStatus: null,
          toStatus: 'recruiting',
          actorType: 'user',
          actorUserId: user.id,
          reason: 'match_created',
        },
      });

      return { match, participant };
    });

    return {
      matchId: result.match.id,
      status: result.match.status,
      hostParticipantId: result.participant?.id,
      detailRoute: `/matches/${result.match.id}`,
      manageRoute: `/matches/${result.match.id}/applications`,
    };
  }

  async complete(user: V1AuthUser, matchId: string, dto: CompleteMatchDto) {
    this.assertActiveAccount(user);
    const requestedStatuses = new Map(dto.participants.map((item) => [item.participantId, item.status]));
    if (requestedStatuses.size !== dto.participants.length) {
      throw validationError('participants must not contain duplicate participantId values', 'participants');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${matchId} FOR UPDATE`;
      const match = await tx.v1Match.findFirst({
        where: { id: matchId, deletedAt: null },
        include: {
          participants: {
            select: { id: true, userId: true, role: true, status: true },
            orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
          },
        },
      });
      if (!match) {
        throw new NotFoundException({ code: 'NOT_FOUND_OR_ARCHIVED', message: 'Match was not found' });
      }
      if (match.hostUserId !== user.id) {
        throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Only the match host can complete this match' });
      }
      if (match.status === 'completed') {
        if (!match.completedAt) {
          throw stateConflict('Completed match is missing its completion timestamp', 'MATCH_COMPLETION_INCONSISTENT');
        }
        const finalizedGuests = match.participants.filter((participant) =>
          participant.role === 'participant' &&
          (participant.status === 'completed' || participant.status === 'no_show'),
        );
        const finalizedById = new Map(finalizedGuests.map((participant) => [participant.id, participant.status]));
        if ([...requestedStatuses].some(([participantId, status]) => finalizedById.get(participantId) !== status)) {
          throw stateConflict('Match was already completed with different attendance', 'ALREADY_PROCESSED');
        }
        return {
          completedAt: match.completedAt,
          expiredApplications: 0,
          completedUserIds: [] as string[],
          noShowUserIds: [] as string[],
          expiredUserIds: [] as string[],
          completedParticipants: match.participants.filter((participant) => participant.status === 'completed').length,
          noShowParticipants: finalizedGuests.filter((participant) => participant.status === 'no_show').length,
          shouldNotify: false,
        };
      }
      if (match.status !== 'recruiting' && match.status !== 'closed') {
        throw stateConflict('Match cannot be completed in current status');
      }
      if (match.startAt > new Date()) {
        throw stateConflict('Match cannot be completed before it starts', 'MATCH_NOT_STARTED');
      }

      if (this.getApiStatus(match, this.getParticipantCount(match, true), this.getHostParticipates(match) ? 1 : 0) === 'on_hold') {
        throw stateConflict('보류 중인 매치는 진행을 확정한 뒤 완료할 수 있어요.');
      }

      const guests = match.participants.filter(
        (participant) => participant.role === 'participant' && participant.status === 'active',
      );
      const activeGuestIds = new Set(guests.map((participant) => participant.id));
      const alreadyNoShowGuestIds = new Set(
        match.participants
          .filter((participant) => participant.role === 'participant' && participant.status === 'no_show')
          .map((participant) => participant.id),
      );
      if (
        [...activeGuestIds].some((participantId) => !requestedStatuses.has(participantId)) ||
        [...requestedStatuses.keys()].some(
          (participantId) => !activeGuestIds.has(participantId) && !alreadyNoShowGuestIds.has(participantId),
        )
      ) {
        throw validationError('Every active participant must be marked completed or no_show', 'participants');
      }

      const completedAt = new Date();
      await tx.v1Match.update({
        where: { id: match.id },
        data: { status: 'completed', completedAt },
      });
      const host = match.participants.find(
        (participant) => participant.role === 'host' && participant.status === 'active',
      );
      if (host) {
        await tx.v1MatchParticipant.update({
          where: { id: host.id },
          data: { status: 'completed', completedAt },
        });
      }

      for (const participant of guests) {
        const nextStatus = requestedStatuses.get(participant.id)!;
        await tx.v1MatchParticipant.update({
          where: { id: participant.id },
          data: { status: nextStatus, completedAt: nextStatus === 'completed' ? completedAt : null },
        });
        await tx.v1StatusChangeLog.create({
          data: {
            targetType: 'match_participant',
            targetId: participant.id,
            fromStatus: 'active',
            toStatus: nextStatus,
            actorType: 'user',
            actorUserId: user.id,
            reason: dto.reason ?? 'match_attendance_confirmed',
          },
        });
      }

      const pending = await tx.v1MatchApplication.findMany({
        where: { matchId: match.id, status: 'requested' },
        select: { applicantUserId: true },
      });
      const expiredApplications = await tx.v1MatchApplication.updateMany({
        where: { matchId: match.id, status: 'requested' },
        data: { status: 'expired', reviewedByUserId: user.id, reviewedAt: completedAt },
      });
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match',
          targetId: match.id,
          fromStatus: match.status,
          toStatus: 'completed',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'match_completed',
        },
      });

      return {
        completedAt,
        expiredApplications: expiredApplications.count,
        completedUserIds: guests
          .filter((participant) => requestedStatuses.get(participant.id) === 'completed')
          .map((participant) => participant.userId),
        noShowUserIds: guests
          .filter((participant) => requestedStatuses.get(participant.id) === 'no_show')
          .map((participant) => participant.userId),
        expiredUserIds: pending.map((application) => application.applicantUserId),
        completedParticipants:
          (host ? 1 : 0) +
          guests.filter((participant) => requestedStatuses.get(participant.id) === 'completed').length,
        noShowParticipants:
          alreadyNoShowGuestIds.size +
          guests.filter((participant) => requestedStatuses.get(participant.id) === 'no_show').length,
        shouldNotify: true,
      };
    });

    if (result.shouldNotify) {
      void this.notifications.emitNotificationToMany(
        result.completedUserIds,
        'match_completed',
        matchId,
        '참여한 개인 매치가 완료됐어요. 함께한 참가자에게 후기를 남겨보세요.',
      );
      void this.notifications.emitNotificationToMany(
        result.noShowUserIds,
        'match_no_show',
        matchId,
        '호스트가 이번 매치를 불참으로 기록했어요. 사정이 있었다면 호스트에게 문의해 보세요.',
      );
      void this.notifications.emitNotificationToMany(
        result.expiredUserIds,
        'match_closed',
        matchId,
        '매치가 완료되어 대기 중이던 신청이 종료됐어요.',
      );
    }

    return {
      matchId,
      status: 'completed' as const,
      completedAt: result.completedAt,
      completedParticipants: result.completedParticipants,
      noShowParticipants: result.noShowParticipants,
      expiredApplications: result.expiredApplications,
      detailRoute: `/matches/${matchId}`,
    };
  }

  async edit(user: V1AuthUser, matchId: string) {
    const match = await this.getHostMatch(user, matchId);
    const [participantCount, activeHostParticipantCount] = await Promise.all([
      this.getActiveParticipantCount(match.id, this.prisma, true),
      this.getActiveHostParticipantCount(match.id, user.id),
    ]);
    const editable =
      (match.status === 'recruiting' || match.status === 'closed') && !['in_progress', 'completion_pending'].includes(this.getApiStatus(match, participantCount, activeHostParticipantCount));

    return {
      matchId: match.id,
      editable,
      // 값은 기존 'terminal_status' 하나로 통일한다 — 프론트 공용 라벨(lib/v1-status-labels.ts)의
      // 'terminal_status' 문구("완료·취소·종료된 매치는 수정할 수 없어요.")가 이미 도메인 중립적이라
      // 만료 케이스에도 그대로 맞고, 팀매치 전용 'expired' 키("...팀매치는...")를 재사용하면
      // 오문구가 된다.
      lockedReason: editable ? null : 'terminal_status',
      form: {
        sportId: match.sportId,
        regionId: match.regionId,
        title: match.title,
        description: match.description,
        imageUrl: match.imageUrl,
        startsAt: match.startAt,
        endsAt: match.endAt,
        deadlineAt: match.deadlineAt,
        capacity: match.maxParticipants,
        hostParticipates: activeHostParticipantCount > 0,
        manualPlaceName: match.placeName,
        addressText: match.placeAddress,
        placeLatitude: match.placeLatitude,
        placeLongitude: match.placeLongitude,
        placeProvider: match.placeProvider,
        placeProviderId: match.placeProviderId,
        rulesText: match.levelNote,
        minLevelCode: match.minSportLevel?.code ?? null,
        maxLevelCode: match.maxSportLevel?.code ?? null,
        genderRule: match.genderRule,
        costNote: match.costNote,
      },
      status: this.getApiStatus(match, participantCount, activeHostParticipantCount),
      participantCount,
      version: match.updatedAt.toISOString(),
    };
  }

  async update(user: V1AuthUser, matchId: string, dto: UpdateMatchDto) {
    this.assertActiveAccount(user);
    const match = await this.getHostMatch(user, matchId);

    if (!['recruiting', 'closed'].includes(match.status)) {
      throw stateConflict('Terminal match cannot be updated');
    }
    if (match.updatedAt.toISOString() !== dto.version) {
      throw stateConflict('Match version is stale', 'VERSION_CONFLICT');
    }

    const dates = this.validateMatchDates(dto);
    const place = this.resolvePlace(dto);
    await this.validateMasterRefs(dto.sportId, dto.regionId);
    const levelRange = await resolveSportLevelRange(this.prisma, dto.sportId, dto.minLevelCode, dto.maxLevelCode);
    const hostParticipates = dto.hostParticipates !== false;
    // create()와 같은 불변조건을 수정에도 적용한다. 이 검사가 없으면 웹 폼은 2명으로
    // 보정해도 API 직접 호출로 "주최자 포함 정원 1명" 상태를 다시 만들 수 있다.
    if (hostParticipates && dto.capacity < 2) {
      throw validationError('주최자가 참가하면 정원은 2명 이상이어야 해요', 'capacity');
    }
    const requiresReconfirmation = match.startAt.getTime() !== dates.startsAt.getTime() || (match.endAt?.getTime() ?? null) !== (dates.endsAt?.getTime() ?? null) || match.placeName !== place.snapshot.name || match.placeAddress !== place.snapshot.address || match.placeProviderId !== place.snapshot.providerPlaceId || match.placeLatitude !== place.snapshot.latitude || match.placeLongitude !== place.snapshot.longitude;
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${match.id} FOR UPDATE`;
      const current = await tx.v1Match.findFirst({ where: { id: match.id, deletedAt: null } });
      if (!current || current.hostUserId !== user.id || !['recruiting', 'closed'].includes(current.status)) {
        throw stateConflict('매치 상태가 바뀌었어요. 다시 확인해 주세요.');
      }
      if (current.updatedAt.toISOString() !== dto.version) throw stateConflict('Match version is stale', 'VERSION_CONFLICT');
      const [participantCount, activeHostParticipantCount] = await Promise.all([
        this.getActiveParticipantCount(match.id, tx),
        this.getActiveHostParticipantCount(match.id, user.id, tx),
      ]);
      const nextParticipantCount =
        participantCount - activeHostParticipantCount + (hostParticipates ? 1 : 0);
      if (['in_progress', 'completion_pending'].includes(this.getApiStatus(current, current.startAt <= new Date() ? await this.getActiveParticipantCount(match.id, tx, true) : participantCount, activeHostParticipantCount))) throw stateConflict('Match is already proceeding');
      if (dto.capacity < nextParticipantCount && !requiresReconfirmation) {
        throw stateConflict('Capacity cannot be lower than active participants');
      }
      const recipients = requiresReconfirmation ? await tx.v1MatchParticipant.findMany({ where: { matchId: match.id, status: 'active', role: 'participant' }, select: { userId: true } }) : [];
      if (requiresReconfirmation) {
        const pending = await tx.v1MatchApplication.findMany({ where: { matchId: match.id, status: 'requested' }, select: { applicantUserId: true } });
        recipients.push(...pending.map(a => ({ userId: a.applicantUserId })));
        await tx.v1MatchApplication.updateMany({ where: { matchId: match.id, status: 'requested' }, data: { status: 'expired', reviewedByUserId: user.id, reviewedAt: new Date() } });
        await tx.v1MatchApplication.updateMany({ where: { matchId: match.id, status: 'approved' }, data: { status: 'withdrawn', withdrawnAt: new Date() } });
        await tx.v1MatchParticipant.updateMany({ where: { matchId: match.id, status: 'active', role: 'participant' }, data: { status: 'cancelled', cancelledAt: new Date() } });
      }
      const updated = await tx.v1Match.update({
        where: { id: match.id },
        data: {
          status: requiresReconfirmation ? 'recruiting' : current.status,
          proceedConfirmedAt: requiresReconfirmation ? null : current.proceedConfirmedAt,
          sportId: dto.sportId,
          regionId: dto.regionId,
          title: dto.title,
          description: dto.description ?? null,
          imageUrl: dto.imageUrl ?? null,
          ...place.columns,
          startAt: dates.startsAt,
          endAt: dates.endsAt,
          deadlineAt: dates.deadlineAt,
          maxParticipants: dto.capacity,
          levelNote: dto.rulesText ?? null,
          minSportLevelId: levelRange.minSportLevelId,
          maxSportLevelId: levelRange.maxSportLevelId,
          genderRule: dto.genderRule ?? null,
          costNote: dto.costNote ?? null,
        },
      });

      const hostParticipant = hostParticipates
        ? await tx.v1MatchParticipant.upsert({
            where: { matchId_userId: { matchId: match.id, userId: user.id } },
            create: {
              matchId: match.id,
              userId: user.id,
              role: 'host',
              status: 'active',
              approvedAt: new Date(),
            },
            update: {
              role: 'host',
              status: 'active',
              approvedAt: new Date(),
              cancelledAt: null,
              completedAt: null,
            },
          })
        : null;

      if (!hostParticipates) {
        await tx.v1MatchParticipant.updateMany({
          where: {
            matchId: match.id,
            userId: user.id,
            role: 'host',
            status: 'active',
          },
          data: { status: 'cancelled', cancelledAt: new Date() },
        });
      }

      await tx.v1StatusChangeLog.create({ data: { targetType: 'match', targetId: match.id, fromStatus: current.status, toStatus: updated.status, actorType: 'user', actorUserId: user.id, reason: requiresReconfirmation ? 'schedule_or_place_changed_reapply_required' : 'host_updated' } });
      return { updated, hostParticipant, recipients };
    });
    const { updated, hostParticipant } = result;
    if (result.recipients.length) void this.notifications.emitNotificationToMany(
      result.recipients.map((p) => p.userId), 'match_updated', match.id,
      `"${match.title}" 일정 또는 장소가 변경됐어요. 변경 내용을 확인하고 다시 신청해 주세요.`,
    );

    return {
      matchId: updated.id,
      status: updated.status,
      updatedAt: updated.updatedAt,
      detailRoute: `/matches/${updated.id}`,
      version: updated.updatedAt.toISOString(),
      hostParticipantId: hostParticipant?.id,
    };
  }

  async cancel(user: V1AuthUser, matchId: string, dto: CancelMatchDto) {
    this.assertActiveAccount(user);
    const match = await this.getHostMatch(user, matchId);

    if (match.status === 'cancelled') {
      throw new ConflictException({
        code: 'ALREADY_PROCESSED',
        message: 'Match is already cancelled',
      });
    }
    if (match.status === 'completed' || match.status === 'archived') {
      throw stateConflict('Match cannot be cancelled in current status');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${match.id} FOR UPDATE`;
      const current = await tx.v1Match.findFirst({ where: { id: match.id, deletedAt: null } });
      if (!current || !['recruiting', 'closed'].includes(current.status)) throw stateConflict('매치 상태가 바뀌었어요. 다시 확인해 주세요.');
      const [participantCount, activeHostParticipantCount] = await Promise.all([
        this.getActiveParticipantCount(match.id, tx, true),
        this.getActiveHostParticipantCount(match.id, user.id, tx),
      ]);
      if (['in_progress', 'completion_pending'].includes(this.getApiStatus(current, participantCount, activeHostParticipantCount))) {
        throw stateConflict('진행 중이거나 종료 확인 중인 매치는 취소할 수 없어요.');
      }
      await tx.v1Match.update({
        where: { id: match.id },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
        },
      });

      const applications = await tx.v1MatchApplication.updateMany({
        where: { matchId: match.id, status: 'requested' },
        data: {
          status: 'cancelled_by_host',
          reviewedByUserId: user.id,
          reviewedAt: new Date(),
        },
      });

      // Capture active participants BEFORE the update so we notify exactly those
      // cancelled by this host-cancel (not participants already cancelled earlier).
      const activeParticipants = await tx.v1MatchParticipant.findMany({
        where: { matchId: match.id, status: 'active', role: 'participant' },
        select: { userId: true },
      });
      const participants = await tx.v1MatchParticipant.updateMany({
        where: { matchId: match.id, status: 'active', role: 'participant' },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
        },
      });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match',
          targetId: match.id,
          fromStatus: match.status,
          toStatus: 'cancelled',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'host_cancelled',
        },
      });

      return { applications, participants, notifyUserIds: activeParticipants.map((p) => p.userId) };
    });

    // 알림: 취소 시점에 active였던 참가자 전원에게 안내 (호스트 제외, fire-and-forget)
    void this.notifications.emitNotificationToMany(
      result.notifyUserIds,
      'match_cancelled',
      match.id,
      `"${match.title}" 매치가 취소됐어요.`,
    );

    return {
      matchId: match.id,
      status: 'cancelled',
      cancelledApplications: result.applications.count,
      cancelledParticipants: result.participants.count,
      detailRoute: `/matches/${match.id}`,
    };
  }

  async confirmProceed(user: V1AuthUser, matchId: string) {
    this.assertActiveAccount(user);
    await this.getHostMatch(user, matchId);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_matches WHERE id = ${matchId} FOR UPDATE`;
      const match = await tx.v1Match.findFirst({ where: { id: matchId, deletedAt: null } });
      if (!match || match.hostUserId !== user.id) throw stateConflict('Match is unavailable');
      const count = await this.getActiveParticipantCount(matchId, tx);
      const guestCount = await tx.v1MatchParticipant.count({ where: { matchId, role: 'participant', status: 'active' } });
      if (this.getApiStatus(match, count, count - guestCount) !== 'on_hold' || guestCount === 0) throw stateConflict('보류 중이고 주최자 외 확정 참가자가 있어야 진행할 수 있어요.');
      const updated = await tx.v1Match.update({ where: { id: matchId }, data: { proceedConfirmedAt: new Date(), status: 'closed' } });
      await tx.v1StatusChangeLog.create({ data: {
        targetType: 'match', targetId: matchId, fromStatus: 'on_hold', toStatus: this.getApiStatus(updated, count, count - guestCount),
        actorType: 'user', actorUserId: user.id, reason: 'host_confirmed_under_capacity',
      } });
      const participants = await tx.v1MatchParticipant.findMany({ where: { matchId, status: 'active', role: 'participant' }, select: { userId: true } });
      return { status: this.getApiStatus(updated, count, count - guestCount), participants };
    });
    void this.notifications.emitNotificationToMany(result.participants.map((p) => p.userId), 'match_proceed_confirmed', matchId, '주최자가 현재 인원으로 매치를 진행하기로 확정했어요.');
    return { matchId, status: result.status, detailRoute: `/matches/${matchId}` };
  }

  async remove(user: V1AuthUser, matchId: string) {
    this.assertActiveAccount(user);
    await this.getHostMatch(user, matchId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_matches WHERE id = ${matchId} FOR UPDATE`;
      const match = await tx.v1Match.findFirst({ where: { id: matchId, deletedAt: null } });
      if (!match || !['recruiting', 'closed', 'cancelled'].includes(match.status)) throw stateConflict('Match cannot be deleted');
      const history = await tx.v1MatchApplication.count({ where: { matchId } });
      const participants = await tx.v1MatchParticipant.count({ where: { matchId, role: 'participant' } });
      if (history || participants) throw stateConflict('신청·참가 이력이 있어 삭제할 수 없어요. 매치 취소를 이용해 주세요.');
      await tx.v1Match.update({ where: { id: matchId }, data: { deletedAt: new Date(), status: 'archived' } });
      await tx.v1StatusChangeLog.create({ data: { targetType: 'match', targetId: matchId, fromStatus: match.status, toStatus: 'archived', actorType: 'user', actorUserId: user.id, reason: 'host_deleted_without_participation_history' } });
    });
    return { matchId, deleted: true };
  }

  /**
   * 호스트가 직접 모집을 닫는다 — 팀매치 close() 와 같은 계약이다.
   *
   * 취소(cancel)와 다르다: 매치는 그대로 열려 있고 확정된 참가자도 유지된다. 닫히는 건
   * "새 신청을 더 받는 것"뿐이라 reopen() 으로 되돌릴 수 있다. 대기 중(requested)이던
   * 신청서만 expired 로 정리하는 것도 팀매치와 같다 — 닫힌 매치에 답을 기다리는
   * 신청서를 남겨두면 신청자 화면에 영원히 "승인 대기"가 뜬다.
   */
  async close(user: V1AuthUser, matchId: string, dto: CloseMatchDto) {
    this.assertActiveAccount(user);
    const match = await this.getHostMatch(user, matchId);

    if (match.status === 'closed') {
      throw new ConflictException({
        code: 'ALREADY_PROCESSED',
        message: 'Match is already closed',
      });
    }
    if (match.status !== 'recruiting' || this.getApiStatus(match, await this.getActiveParticipantCount(match.id)) === 'on_hold') {
      throw stateConflict('Only active recruiting matches can be closed');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${match.id} FOR UPDATE`;
      const current = await tx.v1Match.findFirst({ where: { id: match.id, deletedAt: null } });
      if (!current || current.status !== 'recruiting' || current.startAt <= new Date()) throw stateConflict('매치 상태가 바뀌었어요. 다시 확인해 주세요.');
      await tx.v1Match.update({
        where: { id: match.id },
        data: { status: 'closed' },
      });

      // updateMany 는 갱신된 행을 돌려주지 않는다 — 누구에게 알릴지는 갱신 "전"에 읽어야 한다.
      const pending = await tx.v1MatchApplication.findMany({
        where: { matchId: match.id, status: 'requested' },
        select: { applicantUserId: true },
      });
      const applications = await tx.v1MatchApplication.updateMany({
        where: { matchId: match.id, status: 'requested' },
        data: {
          status: 'expired',
          reviewedByUserId: user.id,
          reviewedAt: new Date(),
        },
      });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match',
          targetId: match.id,
          fromStatus: match.status,
          toStatus: 'closed',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'match_closed',
        },
      });

      return { applications, notifyUserIds: pending.map((row) => row.applicantUserId) };
    });

    void this.notifications.emitNotificationToMany(
      result.notifyUserIds,
      'match_closed',
      match.id,
      `"${match.title}" 매치 모집이 마감되어 대기 중인 신청이 종료됐어요.`,
    );

    return {
      matchId: match.id,
      status: 'closed',
      expiredApplications: result.applications.count,
      detailRoute: `/matches/${match.id}`,
    };
  }

  /**
   * 닫힌 모집을 다시 연다.
   *
   * 개인 매치의 "마감"은 두 갈래다 — ① 호스트가 close() 로 닫은 status='closed' ②
   * deadlineAt 이 지나 displayState 만 'closed' 인 recruiting. **둘 다 되돌린다.**
   * ②를 빼면 화면에는 똑같이 "신청 마감"으로 보이는데 다시 열기가 한쪽에서만 듣는다.
   *
   * 지난 마감 시각은 그대로 두면 안 된다 — status 를 recruiting 으로 돌려놔도
   * getDisplayState 가 곧바로 다시 'closed' 를 돌려주기 때문에 눌러도 아무 변화가 없는
   * 것처럼 보인다. 새 마감을 받았으면 그걸 쓰고, 없으면 마감을 지워 경기 시작 전까지
   * 받는다(마감 없음 = 시작 전까지, create/update 와 같은 규약).
   */
  async reopen(user: V1AuthUser, matchId: string, dto: ReopenMatchDto) {
    this.assertActiveAccount(user);
    const match = await this.getHostMatch(user, matchId);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${match.id} FOR UPDATE`;
      const current = await tx.v1Match.findFirst({ where: { id: match.id, deletedAt: null } });
      if (!current || current.hostUserId !== user.id) throw stateConflict('매치 상태가 바뀌었어요. 다시 확인해 주세요.');
      if (current.status !== 'closed' && current.status !== 'recruiting') {
        throw stateConflict('Only closed matches can be reopened');
      }
      const now = new Date();
      if (current.startAt <= now) {
        throw stateConflict('Expired matches cannot be reopened');
      }

      const deadlinePassed = Boolean(current.deadlineAt && current.deadlineAt <= now);
      if (current.status === 'recruiting' && !deadlinePassed) {
        throw new ConflictException({
          code: 'ALREADY_PROCESSED',
          message: 'Match is already recruiting',
        });
      }

      const deadlineAt = resolveReopenDeadline(
        { deadlineAt: current.deadlineAt, startAt: current.startAt },
        dto.deadlineAt,
        now,
      );

      const next = await tx.v1Match.update({
        where: { id: match.id },
        data: { status: 'recruiting', deadlineAt },
      });
      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match',
          targetId: match.id,
          fromStatus: current.status,
          toStatus: 'recruiting',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'match_reopened',
        },
      });
      return next;
    });

    return {
      matchId: updated.id,
      status: updated.status,
      deadlineAt: updated.deadlineAt,
      detailRoute: `/matches/${match.id}`,
    };
  }

  async createApplication(user: V1AuthUser, matchId: string, dto: CreateMatchApplicationDto) {
    this.assertActiveAccount(user);
    const match = await this.prisma.v1Match.findFirst({
      where: { id: matchId, deletedAt: null },
      include: this.matchInclude(user),
    });

    if (!match) {
      throw new NotFoundException({
        code: 'NOT_FOUND_OR_ARCHIVED',
        message: 'Match was not found',
      });
    }

    const viewer = this.getViewer(match, user);
    const reasonCode = this.getEligibilityReason(match, viewer.state);
    if (reasonCode !== 'OK') {
      throw stateConflict(getReasonMessage(reasonCode), reasonCode);
    }

    const { application, resubmitted } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${match.id} FOR UPDATE`;
      const current = await tx.v1Match.findFirst({
        where: { id: match.id, deletedAt: null },
        include: this.matchInclude(user),
      });
      if (!current || current.status !== 'recruiting' || current.startAt <= new Date() || (current.deadlineAt && current.deadlineAt <= new Date())) throw stateConflict('매치 상태가 바뀌었어요. 다시 확인해 주세요.');
      // Another request may have committed an application or participant while this request
      // waited for the match lock. Recheck the same eligibility contract against that state.
      const currentReason = this.getEligibilityReason(current, this.getViewer(current, user).state);
      if (currentReason !== 'OK') {
        throw stateConflict(getReasonMessage(currentReason), currentReason);
      }
      const existing = current.applications[0] ?? null;
      const nextApplication = existing
        ? await (async () => {
            const transition = await tx.v1MatchApplication.updateMany({
              where: { id: existing.id, status: existing.status },
              data: {
                status: 'requested',
                message: dto.message ?? null,
                reviewedByUserId: null,
                reviewedAt: null,
                withdrawnAt: null,
              },
            });
            if (transition.count !== 1) {
              throw stateConflict('Application state changed before it could be resubmitted');
            }
            return { ...existing, status: 'requested' as const, message: dto.message ?? null };
          })()
        : await tx.v1MatchApplication.create({
            data: {
              matchId: match.id,
              applicantUserId: user.id,
              status: 'requested',
              message: dto.message ?? null,
            },
          });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match_application',
          targetId: nextApplication.id,
          fromStatus: existing?.status ?? null,
          toStatus: 'requested',
          actorType: 'user',
          actorUserId: user.id,
          reason: existing ? 'match_application_resubmitted' : 'match_application_created',
        },
      });

      return { application: nextApplication, resubmitted: existing !== null };
    });

    // 알림: 호스트에게 신청 접수 안내 (fire-and-forget). 거절·취소 뒤 재신청은 같은 신청자·같은 매치당 하루(KST)
    // 한 번만 알린다 — 거절→재신청을 되풀이해도 호스트 알림이 쌓이지 않는다.
    void this.notifications.emitNotification(
      match.hostUserId,
      'match_application_received',
      match.id,
      `"${match.title}" 매치 신청을 확인해 주세요.`,
      resubmitted
        ? { businessKey: `match-application-resubmitted:${match.id}:${user.id}:${kstParts(new Date()).dateKey}` }
        : undefined,
    );

    return {
      applicationId: application.id,
      matchId: match.id,
      status: application.status,
      viewerState: 'requested',
      detailRoute: `/matches/${match.id}`,
    };
  }

  async listApplications(user: V1AuthUser, matchId: string, query: ListMatchApplicationsQueryDto) {
    const match = await this.getHostMatch(user, matchId);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const applications = await this.prisma.v1MatchApplication.findMany({
      where: {
        matchId: match.id,
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: [{ createdAt: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        participant: { select: { id: true, role: true, status: true, cancelledAt: true } },
        applicantUser: {
          select: {
            id: true,
            profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
            reputationSummary: { select: { trustState: true, mannerScore: true, reviewCount: true } },
          },
        },
      },
    });

    const pageItems = applications.slice(0, limit);
    const hasNext = applications.length > limit;

    return {
      matchId: match.id,
      items: pageItems.map((application) => ({
        applicationId: application.id,
        applicantUserId: application.applicantUserId,
        displayName:
          application.applicantUser.profile?.nickname ?? application.applicantUser.profile?.displayName ??
          '신청자',
        profileImageUrl: application.applicantUser.profile?.profileImageUrl ?? null,
        trustState: application.applicantUser.reputationSummary?.trustState ?? 'none',
        mannerScore: application.applicantUser.reputationSummary?.mannerScore
          ? Number(application.applicantUser.reputationSummary.mannerScore)
          : null,
        reviewCount: application.applicantUser.reputationSummary?.reviewCount ?? 0,
        status: application.status,
        participantId: application.participant?.id ?? null,
        participantStatus: application.participant?.status ?? null,
        canCancelApproval: application.status === 'approved' && application.participant?.role === 'participant'
          && application.participant.status === 'active' && ['recruiting', 'closed'].includes(match.status)
          && match.startAt > new Date(),
        canMarkCancelled: application.status === 'approved' && application.participant?.role === 'participant'
          && application.participant.status === 'active' && ['recruiting', 'closed'].includes(match.status)
          && match.startAt <= new Date(),
        message: application.message,
        createdAt: application.createdAt,
        reviewedAt: application.reviewedAt,
      })),
      pageInfo: {
        nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null,
        hasNext,
      },
    };
  }

  async changeParticipant(user: V1AuthUser, participantId: string, status: 'removed' | 'no_show', dto: ChangeMatchParticipantDto) {
    this.assertActiveAccount(user);
    const reason = dto.reason?.trim();
    if (!reason || reason.length > 500) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: '처리 사유를 1~500자로 입력해 주세요.' });
    }
    const target = await this.prisma.v1MatchParticipant.findUnique({ where: { id: participantId }, select: { matchId: true } });
    if (!target) throw new NotFoundException({ code: 'NOT_FOUND', message: '참가자를 찾을 수 없어요.' });

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${target.matchId} FOR UPDATE`;
      const match = await tx.v1Match.findFirst({ where: { id: target.matchId, deletedAt: null } });
      if (!match) throw new NotFoundException({ code: 'NOT_FOUND', message: '매치를 찾을 수 없어요.' });
      if (match.hostUserId !== user.id) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '호스트만 참가자를 관리할 수 있어요.' });
      const participant = await tx.v1MatchParticipant.findUnique({ where: { id: participantId } });
      if (!participant || participant.matchId !== match.id) throw stateConflict('참가 상태가 바뀌었어요. 다시 확인해 주세요.');
      if (participant.role === 'host' || participant.userId === match.hostUserId) throw stateConflict('호스트 자신의 참가는 변경할 수 없어요.');
      if (!['recruiting', 'closed'].includes(match.status) || participant.status !== 'active') throw stateConflict('확정된 활성 참가자만 처리할 수 있어요. 완료된 이력은 변경할 수 없어요.');
      const now = new Date();
      if (status === 'removed' && match.startAt <= now) throw stateConflict('승인 취소는 경기 시작 전에만 가능해요.');
      if (status === 'no_show' && match.startAt > now) throw stateConflict('불참 처리는 경기 시작 이후에 가능해요.');
      if (!participant.applicationId) throw stateConflict('연결된 신청 이력을 찾을 수 없어요.');
      const changed = await tx.v1MatchApplication.updateMany({
        where: { id: participant.applicationId, matchId: match.id, applicantUserId: participant.userId, status: 'approved' },
        data: { status: 'cancelled_by_host', reviewedByUserId: user.id, reviewedAt: now },
      });
      if (changed.count !== 1) throw stateConflict('신청 상태가 바뀌었어요. 다시 확인해 주세요.');
      await tx.v1MatchParticipant.update({ where: { id: participantId }, data: { status, cancelledAt: now } });
      await tx.v1StatusChangeLog.createMany({ data: [
        { targetType: 'match_participant', targetId: participantId, fromStatus: 'active', toStatus: status, actorType: 'user', actorUserId: user.id, reason },
        { targetType: 'match_application', targetId: participant.applicationId, fromStatus: 'approved', toStatus: 'cancelled_by_host', actorType: 'user', actorUserId: user.id, reason },
      ] });
      return {
        response: { matchId: match.id, participantId, applicationId: participant.applicationId, status, applicationStatus: 'cancelled_by_host' as const, detailRoute: `/matches/${match.id}` },
        recipientUserId: participant.userId,
        matchTitle: match.title,
      };
    });

    // 알림: 당사자에게 처리 결과와 호스트가 남긴 사유를 알린다 (fire-and-forget)
    void this.notifications.emitNotification(
      result.recipientUserId,
      status === 'removed' ? 'match_participant_removed' : 'match_no_show',
      result.response.matchId,
      `"${result.matchTitle}" 매치 ${status === 'removed' ? '참가 승인이 취소됐어요' : '불참으로 기록됐어요'}. 사유: ${reason}`,
    );

    return result.response;
  }

  async withdrawApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: WithdrawMatchApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getApplicationWithMatch(applicationId);

    if (application.applicantUserId !== user.id) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only the applicant can withdraw this application',
      });
    }
    if (application.status !== 'requested' && application.status !== 'approved') {
      throw stateConflict('대기 중이거나 승인된 신청만 취소할 수 있어요.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${application.matchId} FOR UPDATE`;
      const match = await tx.v1Match.findFirst({ where: { id: application.matchId, deletedAt: null } });
      if (!match) throw stateConflict('매치를 찾을 수 없어요.');
      if (application.status === 'approved' &&
          (!['recruiting', 'closed'].includes(match.status) || match.startAt <= new Date())) {
        throw stateConflict('참가 확정 후 취소는 경기 시작 전에만 가능해요.');
      }
      const transition = await tx.v1MatchApplication.updateMany({
        where: { id: application.id, applicantUserId: user.id, status: application.status },
        data: { status: 'withdrawn', withdrawnAt: new Date() },
      });
      if (transition.count !== 1) throw stateConflict('신청 상태가 바뀌었어요. 다시 확인해 주세요.');
      if (application.status === 'approved') {
        const cancelled = await tx.v1MatchParticipant.updateMany({
          where: { matchId: match.id, userId: user.id, applicationId: application.id, role: 'participant', status: 'active' },
          data: { status: 'cancelled', cancelledAt: new Date() },
        });
        if (cancelled.count !== 1) throw stateConflict('참가 상태가 바뀌었어요. 다시 확인해 주세요.');
      }
      await tx.v1StatusChangeLog.create({ data: {
        targetType: 'match_application', targetId: application.id,
        fromStatus: application.status, toStatus: 'withdrawn',
        actorType: 'user', actorUserId: user.id, reason: dto.reason ?? 'applicant_withdrawn',
      } });
      return { id: application.id, matchId: application.matchId, status: 'withdrawn' as const };
    });

    return {
      applicationId: updated.id,
      matchId: updated.matchId,
      status: updated.status,
      detailRoute: `/matches/${updated.matchId}`,
    };
  }

  async approveApplication(
    user: V1AuthUser,
    applicationId: string,
    dto: ApproveMatchApplicationDto,
  ) {
    this.assertActiveAccount(user);
    const application = await this.getApplicationWithMatch(applicationId);
    this.assertApplicationHost(user, application);

    if (application.status !== 'requested') {
      throw stateConflict('대기 중인 신청만 승인할 수 있어요.');
    }
    // 신청 마감(deadlineAt)은 새 신청만 막는다 — 마감 전에 들어온 대기 신청은 경기 시작 전까지 승인할 수 있다.
    if (application.match.status !== 'recruiting' || application.match.startAt < new Date()) {
      throw stateConflict(NOT_RECRUITING_APPROVAL_MESSAGE);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // 동시 승인 레이스 방지: match 행을 잠가 정원 체크~참가자 upsert 를 직렬화한다.
      await tx.$queryRaw`SELECT id FROM "v1_matches" WHERE id = ${application.matchId} FOR UPDATE`;

      const currentMatch = await tx.v1Match.findFirst({
        where: { id: application.matchId, deletedAt: null },
        select: { status: true, startAt: true, maxParticipants: true },
      });
      const now = new Date();
      if (!currentMatch || currentMatch.status !== 'recruiting' || currentMatch.startAt < now) {
        throw stateConflict(NOT_RECRUITING_APPROVAL_MESSAGE);
      }

      const activeParticipantCount = await this.getActiveParticipantCount(application.matchId, tx);
      if (activeParticipantCount >= currentMatch.maxParticipants) {
        throw stateConflict('정원이 모두 찼어요. 기존 참가자의 승인을 취소하면 승인할 수 있어요.', 'FULL');
      }

      const transition = await tx.v1MatchApplication.updateMany({
        where: { id: application.id, status: 'requested' },
        data: {
          status: 'approved',
          reviewedByUserId: user.id,
          reviewedAt: now,
        },
      });
      if (transition.count !== 1) {
        throw stateConflict('대기 중인 신청만 승인할 수 있어요.');
      }

      const participant = await tx.v1MatchParticipant.upsert({
        where: {
          matchId_userId: {
            matchId: application.matchId,
            userId: application.applicantUserId,
          },
        },
        update: {
          applicationId: application.id,
          role: 'participant',
          status: 'active',
          approvedAt: now,
          cancelledAt: null,
        },
        create: {
          matchId: application.matchId,
          userId: application.applicantUserId,
          applicationId: application.id,
          role: 'participant',
          status: 'active',
          approvedAt: now,
        },
      });

      // 승인 = 채팅 참여 — 방을 만들거나 찾아 승인 시각부터 보이게 등록한다(방을 늦게 열어도 메시지가 보인다).
      const joinedLine = await this.chat.joinMatchChatOnApproval(tx, {
        matchId: application.matchId,
        hostUserId: application.match.hostUserId,
        userId: application.applicantUserId,
        approvedAt: now,
      });

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match_application',
          targetId: application.id,
          fromStatus: application.status,
          toStatus: 'approved',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.note ?? 'host_approved',
        },
      });

      return {
        updated: { id: application.id, matchId: application.matchId, status: 'approved' as const },
        participant,
        joinedLine,
      };
    });
    if (result.joinedLine) void this.chat.deliverSystemLine(result.joinedLine);

    // 알림: 신청자에게 승인 안내 (fire-and-forget)
    void this.notifications.emitNotification(
      application.applicantUserId,
      'match_application_approved',
      application.matchId,
      `"${application.match.title}" 매치 참가가 확정됐어요.`,
    );

    return {
      applicationId: result.updated.id,
      matchId: result.updated.matchId,
      status: result.updated.status,
      participantId: result.participant.id,
      detailRoute: `/matches/${result.updated.matchId}`,
    };
  }

  async rejectApplication(user: V1AuthUser, applicationId: string, dto: RejectMatchApplicationDto) {
    this.assertActiveAccount(user);
    const application = await this.getApplicationWithMatch(applicationId);
    this.assertApplicationHost(user, application);

    if (application.status !== 'requested') {
      throw stateConflict('대기 중인 신청만 거절할 수 있어요.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const transition = await tx.v1MatchApplication.updateMany({
        where: { id: application.id, status: 'requested' },
        data: {
          status: 'rejected',
          reviewedByUserId: user.id,
          reviewedAt: new Date(),
        },
      });
      if (transition.count !== 1) {
        throw stateConflict('대기 중인 신청만 거절할 수 있어요.');
      }

      await tx.v1StatusChangeLog.create({
        data: {
          targetType: 'match_application',
          targetId: application.id,
          fromStatus: application.status,
          toStatus: 'rejected',
          actorType: 'user',
          actorUserId: user.id,
          reason: dto.reason ?? 'host_rejected',
        },
      });

      return { ...application, status: 'rejected' as const };
    });

    // 알림: 신청자에게 거절 안내 (fire-and-forget)
    void this.notifications.emitNotification(
      application.applicantUserId,
      'match_application_rejected',
      application.matchId,
      `"${application.match.title}" 매치 신청이 거절됐어요.`,
    );

    return {
      applicationId: updated.id,
      matchId: updated.matchId,
      status: updated.status,
      detailRoute: `/matches/${updated.matchId}`,
    };
  }

  private matchInclude(user: V1AuthUser | null, includeViewerNoShow = false) {
    return {
      sport: { select: { id: true, name: true } },
      minSportLevel: { select: { id: true, code: true, name: true, sortOrder: true, sportId: true } },
      maxSportLevel: { select: { id: true, code: true, name: true, sortOrder: true, sportId: true } },
      region: { select: { id: true, name: true } },
      participants: {
        where: includeViewerNoShow && user
          ? {
              OR: [
                { status: { in: ['active', 'completed'] } },
                { userId: user.id, status: 'no_show' },
              ],
            }
          : { status: { in: ['active', 'completed'] } },
        include: {
          user: {
            select: {
              profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
            },
          },
        },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      },
      applications: user
        ? {
            where: { applicantUserId: user.id },
            orderBy: { createdAt: 'desc' },
            take: 1,
          }
        : false,
      hostUser: {
        select: {
          id: true,
          profile: { select: { nickname: true, displayName: true, profileImageUrl: true } },
          reputationSummary: { select: { trustState: true } },
        },
      },
    } satisfies Prisma.V1MatchInclude;
  }

  private toListItem(match: MatchWithRelations, user: V1AuthUser | null) {
    const viewer = this.getViewer(match, user);
    return {
      matchId: match.id,
      title: match.title,
      descriptionPreview: match.description ? match.description.slice(0, 120) : null,
      imageUrl: match.imageUrl,
      sport: { sportId: match.sport.id, name: match.sport.name },
      region: match.region ? { regionId: match.region.id, name: match.region.name } : null,
      place: toPlaceView(match),
      startsAt: match.startAt,
      endsAt: match.endAt,
      deadlineAt: match.deadlineAt,
      // 사이트맵 lastmod = 완료 시각 ?? 갱신 시각.
      completedAt: match.completedAt,
      updatedAt: match.updatedAt,
      capacity: match.maxParticipants,
      participantCount: this.getParticipantCount(match),
      hostParticipates: this.getHostParticipates(match),
      status: this.getApiStatus(match, this.getParticipantCount(match, true), this.getHostParticipates(match) ? 1 : 0),
      displayState: this.getDisplayState(match),
      lifecycle: {
        canEdit: ['recruiting', 'closed'].includes(match.status) && !['in_progress', 'completion_pending'].includes(this.getDisplayState(match)),
        canConfirmProceed: this.getDisplayState(match) === 'on_hold' && match.participants.some(p => p.role === 'participant' && p.status === 'active'),
        canDelete: false,
        onHoldReason: this.getDisplayState(match) === 'on_hold' ? (!match.participants.some(p => p.role === 'participant' && p.status === 'active') ? 'NO_PARTICIPANTS' : 'UNDER_CAPACITY') : null,
      },
      levelLabel: formatLevelRange(match.minSportLevel, match.maxSportLevel, match.levelNote),
      minLevel: match.minSportLevel ? { code: match.minSportLevel.code, name: match.minSportLevel.name } : null,
      maxLevel: match.maxSportLevel ? { code: match.maxSportLevel.code, name: match.maxSportLevel.name } : null,
      // genderRule·costNote는 각각 성별 조건/참가비로 이미 구조화 필드가 있다 — 여기 합쳐
      // 보내면 상세 화면의 "규칙" 카드에 참가비·성별이 한 번 더 찍힌다(2026-09-22 리뷰).
      rulesText: match.levelNote,
      genderRule: match.genderRule,
      costNote: match.costNote,
      approvalRequired: true,
      paymentRequired: false,
      // detail()과 같은 hostUser include(matchInclude())를 이미 공유하므로 추가 쿼리 없이
      // 채울 수 있다 — 예전엔 이 필드가 빠져 있어 프론트가 항상 mock 호스트 이름으로
      // 폴백했다(실사고: 모든 카드가 '김정민'/'박서준' 등 목업 이름을 보여줌).
      host: {
        userId: match.hostUser.id,
        displayName:
          match.hostUser.profile?.nickname ?? match.hostUser.profile?.displayName ?? '호스트',
        profileImageUrl: match.hostUser.profile?.profileImageUrl ?? null,
        trustState: match.hostUser.reputationSummary?.trustState ?? 'none',
      },
      viewerState: viewer.state === 'guest' ? 'none' : viewer.state,
      // `/me/matches`를 활동 기록에서도 재사용하므로 참가 완료/불참을 구분할 수 있어야 한다.
      // viewerState만 내려주면 no_show 참가자도 단순 participant로 보여 실제 참여로 오인된다.
      viewer,
    };
  }

  /** 호스트가 승인을 취소하며 남긴 사유(없으면 null). 취소 당사자에게만 내려준다. */
  private async findHostCancelReason(applicationId: string): Promise<string | null> {
    const log = await this.prisma.v1StatusChangeLog.findFirst({
      where: { targetType: 'match_application', targetId: applicationId, toStatus: 'cancelled_by_host' },
      orderBy: { createdAt: 'desc' },
      select: { reason: true },
    });
    return log?.reason ?? null;
  }

  private getViewer(match: MatchWithRelations, user: V1AuthUser | null) {
    if (!user) {
      return {
        state: 'guest',
        applicationId: null,
        participantId: null,
        participantStatus: null,
        canApply: false,
        ctaLabel: '로그인 후 신청',
        disabledReason: 'LOGIN_REQUIRED',
        manageRoute: null,
      };
    }

    if (match.hostUserId === user.id) {
      const hostParticipant = match.participants.find(
        (item) => item.userId === user.id && item.role === 'host',
      );
      return {
        state: 'host',
        applicationId: null,
        participantId: hostParticipant?.id ?? null,
        participantStatus: hostParticipant?.status ?? null,
        canApply: false,
        ctaLabel: '신청자 관리',
        disabledReason: null,
        manageRoute: `/matches/${match.id}/applications`,
      };
    }

    const participant = match.participants.find((item) => item.userId === user.id);
    if (participant) {
      return {
        state: participant.role === 'host' ? 'host' : 'participant',
        applicationId: participant.applicationId,
        participantId: participant.id,
        participantStatus: participant.status,
        canApply: false,
        ctaLabel: '참여 확정',
        disabledReason: null,
        manageRoute: null,
      };
    }

    const application = match.applications[0];
    if (application) {
      return {
        state: application.status === 'approved' ? 'approved' : application.status,
        applicationId: application.id,
        participantId: null,
        participantStatus: null,
        canApply: false,
        ctaLabel: application.status === 'requested' ? '승인 대기' : '다시 신청',
        disabledReason: application.status === 'requested' ? 'ALREADY_REQUESTED' : null,
        manageRoute: null,
      };
    }

    const reasonCode = this.getEligibilityReason(match, 'none');
    return {
      state: 'none',
      applicationId: null,
      participantId: null,
      participantStatus: null,
      canApply: reasonCode === 'OK',
      ctaLabel: reasonCode === 'OK' ? '참가 신청' : getReasonMessage(reasonCode),
      disabledReason: reasonCode === 'OK' ? null : reasonCode,
      manageRoute: null,
    };
  }

  private getEligibilityReason(match: MatchWithRelations, viewerState: string) {
    if (viewerState === 'host') return 'HOST_CANNOT_APPLY';
    if (viewerState === 'requested') return 'ALREADY_REQUESTED';
    if (viewerState === 'approved' || viewerState === 'participant') return 'ALREADY_PARTICIPANT';
    if (this.getParticipantCount(match) >= match.maxParticipants) return 'FULL';
    if (match.deadlineAt && match.deadlineAt < new Date()) return 'DEADLINE_PASSED';
    // status='recruiting'인데 시작 시각이 지난 매치("만료")는 raw status만으로는 구분되지 않는다
    // — 이 서비스의 다른 모든 만료 판정(getApiStatus/getDisplayState, update/cancel의 가드)이 쓰는
    // 것과 같은 조건을 그대로 재사용해 여기서도 신청을 막는다(2026-08-27 감사
    // M-A-personal-match-state: 이 검사가 없어 시작 시각이 지난 매치에 신청이 그대로 접수되고,
    // approveApplication의 startAt 가드에 걸려 호스트가 영원히 승인할 수 없었다).
    if (match.status === 'recruiting' && match.startAt < new Date()) return 'EXPIRED';
    if (match.status !== 'recruiting') return 'NOT_RECRUITING';
    return 'OK';
  }

  private getParticipantCount(match: { participants: Array<Pick<MatchWithRelations['participants'][number], 'status' | 'role'>> }, includeNoShow = false) {
    return matchParticipantCount(match.participants, includeNoShow);
  }

  private getHostParticipates(match: { participants: Array<Pick<MatchWithRelations['participants'][number], 'status' | 'role'>> }) {
    return matchHostParticipates(match.participants);
  }

  private getApiStatus(match: V1Match, participantCount: number, hostParticipantCount = 0) {
    return matchApiStatus(match, participantCount, hostParticipantCount);
  }

  private getDisplayState(match: MatchWithRelations) {
    const status = this.getApiStatus(match, this.getParticipantCount(match, true), this.getHostParticipates(match) ? 1 : 0);
    if (status !== 'recruiting') return status;
    if (this.getParticipantCount(match) >= match.maxParticipants) return 'full';
    if (match.deadlineAt && match.deadlineAt <= new Date()) return 'closed';
    return match.status;
  }

  private assertActiveAccount(user: V1AuthUser) {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Account cannot mutate matches',
      });
    }
  }

  private validateMatchDates(dto: MutateMatchDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    const deadlineAt = dto.deadlineAt ? new Date(dto.deadlineAt) : null;

    if (Number.isNaN(startsAt.getTime()) || startsAt <= new Date()) {
      throw validationError('startsAt must be a future datetime', 'startsAt');
    }
    if (endsAt && endsAt <= startsAt) {
      throw validationError('endsAt must be after startsAt', 'endsAt');
    }
    if (deadlineAt && deadlineAt >= startsAt) {
      throw validationError('deadlineAt must be before startsAt', 'deadlineAt');
    }

    return { startsAt, endsAt, deadlineAt };
  }

  private async validateMasterRefs(sportId: string, regionId: string) {
    const sport = await this.prisma.v1Sport.findFirst({
      where: { id: sportId, isActive: true },
      select: { id: true },
    });
    if (!sport) {
      throw validationError('sportId is invalid or inactive', 'sportId');
    }

    const region = await this.prisma.v1Region.findFirst({
      where: { id: regionId, isActive: true, level: 2 },
      select: { id: true },
    });
    if (!region) {
      throw validationError('regionId must be an active district region', 'regionId');
    }
  }

  private async getHostMatch(user: V1AuthUser, matchId: string) {
    const match = await this.prisma.v1Match.findFirst({
      where: { id: matchId, deletedAt: null },
      include: {
        minSportLevel: { select: { code: true } },
        maxSportLevel: { select: { code: true } },
      },
    });

    if (!match) {
      throw new NotFoundException({
        code: 'NOT_FOUND_OR_ARCHIVED',
        message: 'Match was not found',
      });
    }
    if (match.hostUserId !== user.id) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only the match host can mutate this match',
      });
    }

    return match;
  }

  private async getApplicationWithMatch(applicationId: string) {
    const application = await this.prisma.v1MatchApplication.findFirst({
      where: {
        id: applicationId,
        match: { deletedAt: null },
      },
      include: {
        match: true,
      },
    });

    if (!application) {
      throw new NotFoundException({
        code: 'NOT_FOUND_OR_ARCHIVED',
        message: 'Match application was not found',
      });
    }

    return application;
  }

  private assertApplicationHost(
    user: V1AuthUser,
    application: V1MatchApplication & { match: V1Match },
  ) {
    if (application.match.hostUserId !== user.id) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only the match host can review this application',
      });
    }
  }

  private getActiveParticipantCount(
    matchId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    includeNoShow = false,
  ) {
    return client.v1MatchParticipant.count({
      where: { matchId, status: includeNoShow ? { in: ['active', 'no_show'] } : 'active' },
    });
  }

  private getActiveHostParticipantCount(
    matchId: string,
    userId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.v1MatchParticipant.count({
      where: { matchId, userId, role: 'host', status: 'active' },
    });
  }
}

function getGenderRuleWhere(genderRule: NonNullable<MatchesQueryDto['genderRule']>) {
  return genderRule === '무관' || genderRule === '성별 무관'
    ? { in: ['성별 무관', '무관'] }
    : genderRule;
}

function getReasonMessage(reasonCode: string) {
  const messages: Record<string, string> = {
    OK: '신청할 수 있어요.',
    LOGIN_REQUIRED: '로그인이 필요해요.',
    HOST_CANNOT_APPLY: '내가 만든 매치에는 신청할 수 없어요.',
    ALREADY_REQUESTED: '이미 신청해서 승인을 기다리고 있어요.',
    ALREADY_PARTICIPANT: '이미 참여가 확정된 매치예요.',
    FULL: '정원이 모두 찼어요.',
    DEADLINE_PASSED: '신청 가능 시간이 지났어요.',
    EXPIRED: '경기 시작 시간이 지나 신청할 수 없어요.',
    NOT_RECRUITING: '지금은 모집 중인 매치가 아니에요.',
    BLOCKED_USER: '신청할 수 없는 계정 상태예요.',
  };

  return messages[reasonCode] ?? '신청할 수 없어요.';
}

function validationError(message: string, field: string) {
  return new BadRequestException({
    code: 'VALIDATION_FAILED',
    message,
    details: { field },
  });
}

/**
 * reopen() 이 저장할 신청 마감 시각을 정한다.
 *  - 호출자가 새 마감을 줬으면 그 값을 쓴다(지금 이후 · 경기 시작 이전이어야 한다 — update() 의
 *    validateMatchDates 와 같은 불변식).
 *  - 안 줬는데 기존 마감이 이미 지났으면 지운다(null = 경기 시작 전까지 받는다).
 *  - 안 줬고 기존 마감이 아직 남았으면 건드리지 않는다.
 */
function resolveReopenDeadline(
  match: { deadlineAt: Date | null; startAt: Date },
  requested: string | null | undefined,
  now: Date,
): Date | null {
  if (requested == null) {
    return match.deadlineAt && match.deadlineAt < now ? null : match.deadlineAt;
  }
  const parsed = new Date(requested);
  if (Number.isNaN(parsed.getTime())) throw validationError('deadlineAt must be a valid date', 'deadlineAt');
  if (parsed <= now) throw validationError('deadlineAt must be in the future', 'deadlineAt');
  if (parsed >= match.startAt) throw validationError('deadlineAt must be before startsAt', 'deadlineAt');
  return parsed;
}

/** 호스트가 승인을 취소한 매치를 내 매치 이력에 남겨 두는 기간. */
const REMOVED_HISTORY_DAYS = 30;

const NOT_RECRUITING_APPROVAL_MESSAGE = '모집 중인 매치만 승인할 수 있어요. 직접 마감했거나 시작 시간이 지났어요.';

function stateConflict(message: string, code = 'STATE_CONFLICT') {
  return new ConflictException({
    code,
    message,
  });
}
