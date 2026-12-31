import { loadStageView, stagePlanDefinition, type StoredStagePlan } from './stages/stage-view';
import { validateStagePlan } from './stages/stage-plan';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, V1GameSourceType, V1GameState, V1Tournament } from '@prisma/client';
import { AdminContextService } from '../common/admin-context.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildPageInfo, paginationArgs } from '../common/pagination/page-args';
import { V1AuthUser } from '../auth/v1-auth-user';
import { rejectPartialPlaceUpdate, resolvePlaceSnapshot } from '../places/place-snapshot';
import { competitionTeamTargets, enqueueRosterResync } from '../games/roster/roster-resync-events';
import { scheduleBracketPublishNotice } from '../jobs/bracket-publish/bracket-publish-notice.service';
import { captureCompetitionScheduleAfter, notifyFixtureSchedule } from './fixture-schedule-notice';
import { isBracketPublished } from './tournament-detail.presenter';
import { TOURNAMENT_SURFACE_KIND } from './tournament-surface';
import { findTournamentOnSurface, TOURNAMENT_KINDS } from './tournament-surface-lookup';
import {
  AdminTournamentListQueryDto,
  ChangeTournamentStatusDto,
  UpdateTournamentVisibilityDto,
  CreateTournamentDto,
  SwitchTournamentFormatDto,
  TournamentGenderCategory,
  TournamentStatus,
  UpdateTournamentDto,
} from './dto/admin-tournament.dto';
import type { StagePlanDto, StagePoolDto } from './stages/stage-plan.dto';
import { captureBracketResetState } from './bracket-reset/bracket-reset-state';
import { orderFixturesForTeardown } from './templates/bracket-teardown-order';
import { deleteTournamentGroupInTx, softDeleteTournamentFixtureInTx } from './tournament-bracket-tx';
import { untouchedGameWhere } from './competition-config/tournament-competition-config';
import { normalizeCompetitionSportCode, tryNormalizeCompetitionSportCode, validateCompetitionConfig } from './competition-config/competition-config';
import { parseLineupLimits } from './competition-config/competition-config.parse';
import { LineupSizeConfigResolver } from './competition-config/lineup-size-config-resolver';
import { parseSubstitutionRules } from './competition-config/substitution-rules';
import { lockCompetitionFixtureRows, lockTournamentForConfigChange, TournamentCompetitionConfig } from './competition-config/tournament-competition-config';
import { normalizeSixTeamDirectFinalOrderForStorage, normalizeTieBreakOrderForStorage, resolveSixTeamDirectFinalOrder, resolveTieBreakOrder, sameTieBreakOrder } from './competition-config/tournament-tie-break-order';
import { loadStageTieBreakView } from './stages/stage-tie-break';
import { parseSixTeamState } from './six-team/six-team-state';
import { normalizeScoreboardDisplayOptions } from './scoreboard-display-options';

/**
 * 대회 status 전이 규칙. 운영 실수 회복을 위해 closed↔open 재오픈, completed→in_progress
 * (완료 되돌리기), cancelled→draft(초안 복구)를 허용한다. in_progress→closed 는
 * 실제 시작·기록·결과가 없는 경우에만 허용하며 in_progress→open 은 계속 막는다.
 */
const TOURNAMENT_TRANSITIONS: Record<TournamentStatus, TournamentStatus[]> = {
  draft: ['open', 'cancelled'],
  open: ['closed', 'cancelled'],
  closed: ['open', 'in_progress', 'cancelled'],
  in_progress: ['closed', 'completed', 'cancelled'],
  completed: ['in_progress'],
  cancelled: ['draft'],
};

/** Reverse transitions undo an operator decision, so the audit trail must say why. */
const REASON_REQUIRED_TRANSITIONS: ReadonlyArray<readonly [TournamentStatus, TournamentStatus]> = [
  ['completed', 'in_progress'],
  ['cancelled', 'draft'],
  ['in_progress', 'closed'],
];

/** 신청 팀 수에서 빼는 상태 — 미제출 초안과 취소(운영자 거부 포함)된 신청은 참가 후보가 아니다. */
const ACTIVE_REGISTRATION_COUNT = {
  where: { status: { notIn: ['draft', 'cancelled'] } },
} satisfies Prisma.V1Tournament$registrationsArgs;

const TOURNAMENT_LIST_STATUSES = ['draft', 'open', 'closed', 'in_progress', 'completed', 'cancelled'] as const;

function nullableText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * 잠금 메시지 끝에 붙이는 **해결 경로** 안내.
 *
 * 이 잠금은 영구 불가가 아니다 — `PATCH /admin/tournaments/:id/competition-config` 는
 * 소급 영향(impact)을 먼저 돌려주고, 운영자가 `confirmRecalculation` + `previewHash` 로
 * 확인 의사를 밝히면 그때 바꿔 준다(`TournamentCompetitionConfig.change`). 이 update 폼은
 * 그 확인을 넘길 방법이 없어서 막는 것이지, 규칙이 바꿀 수 없다고 말하는 게 아니다.
 *
 * 안내를 붙이는 이유: 문구가 "변경할 수 없어요"로 끝나면 운영자는 영구 불가로 읽고
 * 엉뚱한 우회를 시도한다 — alpha 실측에서 실제로 **경기 결과를 void 해도 풀리지 않는다**
 * (게이트가 보는 `startedGameCount` 는 결과뿐 아니라 라인업·이벤트·경기 상태까지 세므로
 * void 로는 구조적으로 0이 되지 않는다). 되돌릴 방법이 있는데 없다고 믿게 두면 안 된다.
 */
const LINEUP_LOCK_ESCAPE_HINT =
  '이미 경기가 시작되었거나 결과가 기록되어 이 화면에서는 바꿀 수 없어요.';

/**
 * 출전 인원·교체 설정 잠금 메시지에 쓸 라벨. 두 필드군은 같은 competition config 버전에
 * 함께 pin 되어 하나의 게이트를 공유하지만, **거부 메시지는 운영자가 실제로 바꾸려던 것**을
 * 말해야 한다. 늘 "출전 인원"이라고 하면 교체 방식만 건드린 운영자는 자기가 손대지도 않은
 * 필드를 고치려 들고, 반대로 늘 둘 다 나열하면 무엇이 막혔는지가 흐려진다.
 */
export function lineupLockedFieldLabel(dto: {
  lineupMaxPlayers?: unknown;
  substitutionMode?: unknown;
  maxSubstitutions?: unknown;
  maxSubstitutionWindows?: unknown;
  halftimeSubstitutionFree?: unknown;
}): string {
  const sizeRequested = dto.lineupMaxPlayers !== undefined;
  const substitutionRequested = dto.substitutionMode !== undefined || dto.maxSubstitutions !== undefined
    || dto.maxSubstitutionWindows !== undefined || dto.halftimeSubstitutionFree !== undefined;
  if (sizeRequested && substitutionRequested) return '출전 인원·교체 설정';
  if (substitutionRequested) return '교체 설정';
  return '출전 인원';
}

/**
 * Admin list 'public' means actually shown to the public: published and not cancelled. Must match the
 * web row badge (`tournamentVisibilityHiddenReason` in tournament-visibility-control.tsx).
 */
export function adminTournamentVisibilityWhere(visibility: 'public' | 'hidden'): Prisma.V1TournamentWhereInput {
  return visibility === 'public'
    ? { isPublic: true, status: { not: 'cancelled' } }
    : { OR: [{ isPublic: false }, { status: 'cancelled' }] };
}

@Injectable()
export class TournamentsAdminService {
  private readonly logger = new Logger(TournamentsAdminService.name);
  private readonly lineupSizeConfigResolver: LineupSizeConfigResolver;
  private readonly tournamentCompetitionConfig: TournamentCompetitionConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly notifications: NotificationsService,
  ) {
    this.lineupSizeConfigResolver = new LineupSizeConfigResolver(prisma, adminContext);
    this.tournamentCompetitionConfig = new TournamentCompetitionConfig(prisma, adminContext);
  }

  async list(user: V1AuthUser, query: AdminTournamentListQueryDto) {
    const managementWhere = await this.adminContext.tournamentManagementWhere(user.id);
    const limit = query.limit ?? 20;

    const statusFacetWhere: Prisma.V1TournamentWhereInput = {
      // 목록과 상태 탭 카운트가 **같은 조건**을 봐야 한다 — 한쪽만 거르면 탭 숫자가
      // 목록 행 수와 어긋난다. 아래 `where` 가 이 객체를 spread 하므로 둘 다 적용된다.
      ...TOURNAMENT_SURFACE_KIND,
      ...managementWhere,
      deletedAt: null,
      ...(query.visibility ? { AND: [adminTournamentVisibilityWhere(query.visibility)] } : {}),
      ...(query.sportId ? { sportId: query.sportId } : {}),
      ...(query.q ? { title: { contains: query.q, mode: 'insensitive' } } : {}),
    };

    const where: Prisma.V1TournamentWhereInput = {
      ...statusFacetWhere,
      ...(query.status ? { status: query.status } : {}),
    };

    const [rows, statusGroups] = await Promise.all([this.prisma.v1Tournament.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...paginationArgs(query, limit),
      include: { _count: { select: { registrations: ACTIVE_REGISTRATION_COUNT } } },
    }), this.prisma.v1Tournament.groupBy({
      by: ['status'],
      where: statusFacetWhere,
      _count: { _all: true },
    })]);

    const hasNext = rows.length > limit;
    const pageItems = hasNext ? rows.slice(0, limit) : rows;

    const byStatus = Object.fromEntries(TOURNAMENT_LIST_STATUSES.map((status) => [status, 0])) as Record<
      (typeof TOURNAMENT_LIST_STATUSES)[number],
      number
    >;
    // 대회 목록이 다루지 않는 상태(리그 보류 on_hold)는 집계에 넣지 않는다 — 이 목록은 대회만 본다.
    for (const group of statusGroups) {
      if (group.status in byStatus) byStatus[group.status as keyof typeof byStatus] = group._count._all;
    }

    // status 필터가 걸리면 그 상태의 건수가, 없으면 전체가 곧 이 목록의 총 건수다.
    // groupBy 는 status 를 제외한 같은 필터로 집계하므로 추가 쿼리 없이 정확하다.
    const total = query.status
      ? byStatus[query.status] ?? 0
      : Object.values(byStatus).reduce((sum, count) => sum + count, 0);

    return {
      items: pageItems.map((row) => this.serialize(row, row._count.registrations)),
      pageInfo: buildPageInfo({
        page: query.page,
        limit,
        total,
        hasNext,
        nextCursor: hasNext ? (pageItems.at(-1)?.id ?? null) : null,
      }),
      summary: {
        total: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
        byStatus,
      },
    };
  }

  async get(user: V1AuthUser, tournamentId: string) {
    await this.adminContext.getTournamentAdmin(user.id, { tournamentId });
    const row = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      include: {
        _count: { select: { registrations: ACTIVE_REGISTRATION_COUNT, announcements: true } },
        sport: { select: { code: true } },
      },
    });
    if (!row) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    const needsStructureCheck = row.status !== 'in_progress' && row.status !== 'completed';
    const [
      fixtureCount,
      lineup,
      activeFixtureCount,
      groupCount,
      tieBreakOrderBlockedReason,
      sixTeamDirectFinalOrderBlockedReason,
      stageTieBreak,
      hasStartedFixture,
    ] = await Promise.all([
      this.prisma.v1TournamentMatchDetails.count({
        where: {
          tournamentId,
          teamMatch: {
            deletedAt: null,
            tournamentId,
            game: { sourceType: V1GameSourceType.TEAM_MATCH },
          },
        },
      }),
      // row.sport는 스키마상 항상 존재해야 하는 필수 relation(V1Tournament.sportId가
      // required)이지만, 옵셔널 체이닝으로 방어해 둔다 — 이 relation을 모르는(추가 전부터
      // 있던) 다른 테스트의 얕은 목이 undefined를 줘도 loadLineupInfo가 "종목 정보 없음"으로
      // 안전하게 degrade하지, 여기서 크래시하지 않는다.
      this.loadLineupInfo(row.sport?.code, row.competitionConfigVersionId),
      needsStructureCheck
        ? this.prisma.v1TournamentMatchDetails.count({ where: { tournamentId, teamMatch: { deletedAt: null } } })
        : Promise.resolve(0),
      needsStructureCheck
        ? this.prisma.v1TournamentGroup.count({ where: { tournamentId } })
        : Promise.resolve(0),
      this.getTieBreakOrderBlockedReason(this.prisma, tournamentId),
      this.getSixTeamOrderBlockedReason(this.prisma, tournamentId, row.sixTeamBracket),
      row.stagePlan ? loadStageTieBreakView(this.prisma, row) : Promise.resolve(undefined),
      row.status === 'in_progress' ? this.hasStartedTournamentFixture(this.prisma, tournamentId) : Promise.resolve(false),
    ]);
    const formatChangeBlockedReason = this.formatBlockedMessageFromCounts(row.status, activeFixtureCount, groupCount);
    const sportChangeBlockedReason = this.sportBlockedMessageFromCount(row.status, activeFixtureCount);
    return {
      formatChangeBlockedReason,
      sportChangeBlockedReason,
      tieBreakOrderBlockedReason,
      sixTeamDirectFinalOrderBlockedReason,
      ...(stageTieBreak !== undefined ? { stageTieBreak } : {}),
      canRevertStart: row.status === 'in_progress' && !hasStartedFixture,
      ...this.serialize(
        row,
        row._count.registrations,
        {
          registrations: row._count.registrations,
          fixtures: fixtureCount,
          announcements: row._count.announcements,
        },
        lineup,
      ),
    };
  }

  /**
   * 대회 상세(`get()`)와 생성(`create()`) 응답에서 "출전 인원"·"교체 방식/횟수"
   * 선택지와 현재 pin된 값을 함께 보여주는 데 쓴다. `sportCode`가 경기 설정 카탈로그에 없는 종목이면
   * `sizeOptions`는 빈 배열이고(선택지를 지어내지 않는다), `competitionConfigVersionId`가
   * 아직 null이면 `pinned`도 null이다(아직 어떤 값도 pin되지 않음 — 미지원 종목이거나
   * 레거시 대회).
   */
  private async loadLineupInfo(
    sportCode: string | null | undefined,
    competitionConfigVersionId: string | null,
  ): Promise<{
    pinned: {
      maxPlayers: number;
      minPlayers: number;
      substitutionMode: 'limited' | 'rolling';
      maxSubstitutions: number | null;
      maxSubstitutionWindows?: number;
      halftimeSubstitutionFree?: true;
    } | null;
    sizeOptions: number[];
    substitutionModes: ReadonlyArray<'limited' | 'rolling'>;
    sportCode?: string | null;
  }> {
    const normalizedSportCode = tryNormalizeCompetitionSportCode(sportCode);
    const sizeOptions = normalizedSportCode
      ? this.lineupSizeConfigResolver.selectableLineupSizesForSportCode(normalizedSportCode)
      : [];
    // 교체 방식은 종목 카탈로그가 없어도(sizeOptions가 빈 배열이어도) 항상 같은 두 값이다
    // (substitution-policy.ts 참고) — 그래도 미지원 종목엔 pin된 값 자체가 없을 것이므로
    // 여기서는 그냥 상수를 그대로 내려준다.
    const substitutionModes = this.lineupSizeConfigResolver.selectableSubstitutionModes();
    if (!competitionConfigVersionId) {
      return { pinned: null, sizeOptions, substitutionModes, sportCode };
    }
    const config = await this.prisma.v1CompetitionConfigVersion.findUnique({
      where: { id: competitionConfigVersionId },
      select: { lineup: true },
    });
    if (!config) {
      return { pinned: null, sizeOptions, substitutionModes, sportCode };
    }
    const limits = parseLineupLimits(config.lineup);
    return {
      pinned: {
        maxPlayers: limits.maxPlayers,
        minPlayers: limits.minPlayers,
        substitutionMode: limits.substitutions,
        maxSubstitutions: limits.maxSubstitutions,
        maxSubstitutionWindows: limits.maxSubstitutionWindows,
        halftimeSubstitutionFree: limits.halftimeSubstitutionFree,
      },
      sizeOptions,
      substitutionModes,
      sportCode,
    };
  }

  async create(user: V1AuthUser, dto: CreateTournamentDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    if (dto.stagePlan === null) throw new BadRequestException({ code: 'STAGE_PLAN_INVALID', message: '단계 구성을 입력해 주세요.' });
    if (dto.stagePlan) {
      validateStagePlan(dto.stagePlan, dto.teamCount ?? 0);
      if (dto.format !== 'league_knockouts' || dto.sixTeamMode) throw new BadRequestException({ code: 'STAGE_PLAN_INVALID', message: '단계형 대회는 전용 생성 화면에서 만들어 주세요.' });
    }
    if (dto.teamCount === undefined) {
      throw new BadRequestException({
        code: 'TOURNAMENT_TEAM_COUNT_REQUIRED',
        message: '참가 팀 수를 입력해 주세요.',
      });
    }
    if (dto.format !== 'league_knockouts' && (dto.teamCount ?? 0) > 128) throw new BadRequestException({ code: 'TOURNAMENT_TEAM_COUNT_INVALID', message: '이 진행 방식은 최대 128팀까지 설정할 수 있어요.' });
    if (dto.sixTeamMode && (dto.teamCount !== 6 || dto.format !== 'knockout')) throw new BadRequestException({ code: 'SIX_TEAM_FORMAT_INVALID', message: '6강 결승 직행 방식은 모집 정원 6팀의 토너먼트에서 선택해 주세요.' });
    this.assertPlayerRange(dto.minPlayers, dto.maxPlayers);
    this.assertSubstitutionPolicyPair(dto.substitutionMode, dto.maxSubstitutions);
    this.assertScheduleRange(
      dto.scheduledAt ? new Date(dto.scheduledAt) : null,
      dto.scheduledEndAt ? new Date(dto.scheduledEndAt) : null,
    );
    this.assertRosterDeadlineOrder(
      dto.registrationDeadlineAt ? new Date(dto.registrationDeadlineAt) : null,
      dto.rosterDeadlineAt ? new Date(dto.rosterDeadlineAt) : null,
    );
    this.assertPaidTournamentPaymentInstructions({
      entryFee: dto.entryFee ?? 0,
      bankName: dto.bankName,
      bankAccount: dto.bankAccount,
      bankHolder: dto.bankHolder,
    });
    const genderQuota = this.normalizeGenderQuota({
      genderCategory: dto.genderCategory,
      genderMinMale: dto.genderMinMale,
      genderMaxMale: dto.genderMaxMale,
      genderMinFemale: dto.genderMinFemale,
      genderMaxFemale: dto.genderMaxFemale,
      maxPlayers: dto.maxPlayers ?? 10,
    });
    const tieBreakOrder = normalizeTieBreakOrderForStorage(dto.tieBreakOrder ?? null);

    const sport = await this.prisma.v1Sport.findUnique({ where: { id: dto.sportId } });
    if (!sport) {
      throw new BadRequestException({ code: 'SPORT_NOT_FOUND', message: '종목을 찾을 수 없어요.' });
    }

    const venueSnapshot = this.resolveVenueSnapshot(dto);

    // "출전 인원"(V1CompetitionConfigVersion.lineup.maxPlayers) 을 위 minPlayers/maxPlayers
    // (대회 "등록" 로스터 크기)와 절대 섞지 않는다 — resolveLineupConfigVersionId()가
    // find-or-create로 별도 버전 행을 만들어 tournament.competitionConfigVersionId에만 연결한다.
    // "교체 방식/횟수"도 같은 경로로 함께 pin한다 — 생성 시점엔 기존 pin이 없으므로 생략한
    // 필드는 그대로 canonical 기본값을 쓴다(resolveVersionForLineupConfig 계약). 필드
    // 조합 자체의 유효성(assertSubstitutionPolicyPair)은 위에서 이미 검증했다.
    const competitionConfigVersionId = await this.resolveLineupConfigVersionId(user, sport.code, {
      maxPlayers: dto.lineupMaxPlayers,
      substitutionMode: dto.substitutionMode,
      maxSubstitutions: dto.maxSubstitutions,
      maxSubstitutionWindows: dto.maxSubstitutionWindows,
      halftimeSubstitutionFree: dto.halftimeSubstitutionFree,
    });
    // Read the immutable config before the write transaction. A read failure must not return an
    // error after the tournament and audit row have already committed.
    const lineup = await this.loadLineupInfo(sport.code, competitionConfigVersionId);

    const created = await this.prisma.$transaction(async (tx) => {
      const tournament = await tx.v1Tournament.create({
        data: {
          ...(dto.stagePlan ? { stagePlan: JSON.parse(JSON.stringify({ ...dto.stagePlan, ...(dto.stagePlan.autoAdvance ? { automation: { configuredByUserId: user.id } } : {}) })), stagePlanRevision: 1 } : {}),
          sportId: dto.sportId,
          title: dto.title,
          competitionConfigVersionId,
          format: dto.format ?? 'group_knockout',
          sixTeamMode: dto.sixTeamMode ?? false,
          ...(tieBreakOrder !== null && { tieBreakOrder }),
          minMatchesPerTeam: dto.minMatchesPerTeam ?? null,
          registrationDeadlineAt: dto.registrationDeadlineAt ? new Date(dto.registrationDeadlineAt) : null,
          rosterDeadlineAt: dto.rosterDeadlineAt ? new Date(dto.rosterDeadlineAt) : null,
          scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
          scheduledEndAt: dto.scheduledEndAt ? new Date(dto.scheduledEndAt) : null,
          ...this.venueColumns(venueSnapshot),
          coverImageUrl: dto.coverImageUrl ?? null,
          listImageUrl: nullableText(dto.listImageUrl) ?? null,
          showDetailImage: dto.showDetailImage ?? true,
          teamCount: dto.teamCount,
          minPlayers: dto.minPlayers ?? 6,
          maxPlayers: dto.maxPlayers ?? 10,
          genderCategory: dto.genderCategory ?? null,
          ...genderQuota,
          entryFee: dto.entryFee ?? 0,
          bankName: dto.bankName ?? null,
          bankAccount: dto.bankAccount ?? null,
          bankHolder: dto.bankHolder ?? null,
          // 카드 정지 규정 — 생략하면 null(미적용)이 그대로 저장된다. 기본값을
          // 넣지 않는 것이 소급 적용 사고를 막는 안전장치다.
          yellowAccumulationLimit: dto.yellowAccumulationLimit ?? null,
          redCardSuspensionMatches: dto.redCardSuspensionMatches ?? null,
          // 팀 파울 경고 기준 — 생략하면 null(기본값 5개)이 저장된다.
          teamFoulThreshold: dto.teamFoulThreshold ?? null,
          // 관전 화면 팀 파울 표시 — 생략하면 컬럼 기본값(켜짐)이 쓰인다.
          ...(dto.showTeamFouls !== undefined ? { showTeamFouls: dto.showTeamFouls } : {}),
          ...(dto.scoreboardDisplayOptions !== undefined
            ? {
                scoreboardDisplayOptions:
                  dto.scoreboardDisplayOptions === null
                    ? Prisma.DbNull
                    : (normalizeScoreboardDisplayOptions(dto.scoreboardDisplayOptions) ?? Prisma.DbNull),
              }
            : {}),
          rulesText: dto.rulesText ?? null,
          refundPolicyText: dto.refundPolicyText ?? null,
          prizePool: dto.prizePool ?? null,
          prizeSummary: dto.prizeSummary ?? null,
          finalRankingLimit: dto.finalRankingLimit ?? null,
          prizeBreakdown: dto.prizeBreakdown ?? null,
          promoHomeEnabled: dto.promoHomeEnabled ?? false,
          promoHomeTitle: nullableText(dto.promoHomeTitle) ?? null,
          promoHomeSubtitle: nullableText(dto.promoHomeSubtitle) ?? null,
          promoHomeImageUrl: nullableText(dto.promoHomeImageUrl) ?? null,
          promoHomeBadgeText: nullableText(dto.promoHomeBadgeText) ?? null,
          promoHomeDateText: nullableText(dto.promoHomeDateText) ?? null,
          promoHomeTeamsText: nullableText(dto.promoHomeTeamsText) ?? null,
          promoHomeLocationText: nullableText(dto.promoHomeLocationText) ?? null,
          promoHomePrizeText: nullableText(dto.promoHomePrizeText) ?? null,
          promoHomePriority: dto.promoHomePriority ?? 0,
          promoListEnabled: dto.promoListEnabled ?? false,
          promoListTitle: nullableText(dto.promoListTitle) ?? null,
          promoListSubtitle: nullableText(dto.promoListSubtitle) ?? null,
          promoListImageUrl: nullableText(dto.promoListImageUrl) ?? null,
          promoListBadgeText: nullableText(dto.promoListBadgeText) ?? null,
          promoListDateText: nullableText(dto.promoListDateText) ?? null,
          promoListTeamsText: nullableText(dto.promoListTeamsText) ?? null,
          promoListLocationText: nullableText(dto.promoListLocationText) ?? null,
          promoListPrizeText: nullableText(dto.promoListPrizeText) ?? null,
          promoListPriority: dto.promoListPriority ?? 0,
          createdByAdminUserId: admin.id,
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.create',
          targetType: 'tournament',
          targetId: tournament.id,
          afterJson: { title: tournament.title, status: tournament.status },
          toStatus: tournament.status,
        },
        tx,
      );
      return tournament;
    });

    return this.serialize(created, 0, undefined, lineup);
  }

  async update(user: V1AuthUser, tournamentId: string, dto: UpdateTournamentDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const existing = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    // 동시 편집 CAS — 빠른 실패. 실제 방어는 아래 트랜잭션의 updateMany where절이 원자적으로
    // 한다(이 사이 다른 요청이 끼어들 수 있으므로); 여기서는 흔한 경우를 조기에 걸러낸다.
    // 같은 관례는 tournament-competition-config.ts:162, tournament-period-settings.service.ts:85.
    if (existing.updatedAt.toISOString() !== dto.expectedVersion) {
      throw new ConflictException({
        code: 'TOURNAMENT_VERSION_CONFLICT',
        message: '대회 정보가 다른 곳에서 이미 수정됐어요. 새로고침 후 다시 시도해 주세요.',
      });
    }

    if (existing.sixTeamBracket != null && ((dto.teamCount !== undefined && dto.teamCount !== 6) || (dto.format !== undefined && dto.format !== 'knockout') || dto.sixTeamMode === false)) {
      throw new ConflictException({ code: 'SIX_TEAM_SETTINGS_LOCKED', message: '6강 대진을 만든 뒤에는 모집 정원과 진행 방식을 바꿀 수 없어요.' });
    }
    if ((dto.format ?? existing.format) !== 'league_knockouts' && (dto.teamCount ?? existing.teamCount) > 128) throw new BadRequestException({ code: 'TOURNAMENT_TEAM_COUNT_INVALID', message: '이 진행 방식은 최대 128팀까지 설정할 수 있어요.' });
    const sixTeamMode = dto.sixTeamMode ?? (existing.sixTeamMode && (dto.teamCount ?? existing.teamCount) === 6 && (dto.format ?? existing.format) === 'knockout');
    if (sixTeamMode && ((dto.teamCount ?? existing.teamCount) !== 6 || (dto.format ?? existing.format) !== 'knockout')) throw new BadRequestException({ code: 'SIX_TEAM_FORMAT_INVALID', message: '6강 방식은 모집 정원 6팀의 토너먼트에서만 선택할 수 있어요.' });
    if (dto.stagePlan === null) throw new BadRequestException({ code: 'STAGE_PLAN_INVALID', message: '단계 구성을 제거할 수 없어요.' });
    const existingPlan = existing.stagePlan as unknown as StoredStagePlan | null;
    if (existingPlan && (dto.format && dto.format !== existing.format || dto.sixTeamMode)) throw new ConflictException({ code: 'STAGE_PLAN_INVALID', message: '단계형 대회의 생성 방식은 변경할 수 없어요.' });
    if (dto.stagePlan && !existingPlan) throw new ConflictException({ code: 'STAGE_PLAN_INVALID', message: '기존 대회는 단계형으로 자동 변환하지 않아요.' });
    const stagePlanChanged = dto.stagePlan !== undefined && JSON.stringify(dto.stagePlan) !== JSON.stringify(stagePlanDefinition(existingPlan));
    if (dto.stagePlan) validateStagePlan(dto.stagePlan, dto.teamCount ?? existing.teamCount);
    if (existingPlan && dto.teamCount !== undefined) validateStagePlan(dto.stagePlan ?? existingPlan, dto.teamCount);
    if (stagePlanChanged && await this.prisma.v1TournamentGroup.count({ where: { tournamentId } })) throw new ConflictException({ code: 'BRACKET_LOCKED', message: '대진 생성 후에는 단계 구성을 바꿀 수 없어요. 기존 경기와 일정을 유지해요.' });
    const formatChanged = dto.format !== undefined && dto.format !== existing.format;
    if (formatChanged) await this.assertFormatChangeAllowed(this.prisma, tournamentId, existing.status);
    // Resending the current order (or the default for an untouched tournament) is not a change, so it never trips the lock.
    const nextTieBreakOrder = dto.tieBreakOrder === undefined ? undefined : normalizeTieBreakOrderForStorage(dto.tieBreakOrder);
    const tieBreakOrderChanged = nextTieBreakOrder !== undefined
      && resolveTieBreakOrder(nextTieBreakOrder).join() !== resolveTieBreakOrder(existing.tieBreakOrder).join();
    if (tieBreakOrderChanged) await this.assertTieBreakOrderEditable(this.prisma, tournamentId);
    const nextSixTeamDirectFinalOrder = dto.sixTeamDirectFinalOrder === undefined ? undefined : normalizeSixTeamDirectFinalOrderForStorage(dto.sixTeamDirectFinalOrder);
    const sixTeamDirectFinalOrderChanged = nextSixTeamDirectFinalOrder !== undefined
      && !sameTieBreakOrder(resolveSixTeamDirectFinalOrder(nextSixTeamDirectFinalOrder), resolveSixTeamDirectFinalOrder(existing.sixTeamDirectFinalOrder));
    if (sixTeamDirectFinalOrderChanged && !sixTeamMode) {
      throw new BadRequestException({ code: 'SIX_TEAM_ORDER_INVALID', message: '결승 직행팀 고르는 순서는 6강 방식 대회에서만 정할 수 있어요.' });
    }
    if (sixTeamDirectFinalOrderChanged) await this.assertSixTeamOrderEditable(this.prisma, tournamentId, existing.sixTeamBracket);

    // "출전 인원"과 "교체 방식/횟수"는 같은 V1CompetitionConfigVersion.lineup에 함께
    // pin되는 설정이라 변경 정책도 동일해야 한다(오너 지시 #4) — 아래 게이트를 두
    // 필드군 모두에 공통으로 적용한다.
    const lineupConfigChangeRequested =
      dto.lineupMaxPlayers !== undefined ||
      dto.substitutionMode !== undefined ||
      dto.maxSubstitutions !== undefined ||
      dto.maxSubstitutionWindows !== undefined ||
      dto.halftimeSubstitutionFree !== undefined;
    // 잠금 메시지는 **운영자가 실제로 바꾸려던 것**을 말해야 한다. 출전 인원과 교체 설정은
    // 같은 config 버전에 함께 pin 되어 한 게이트를 공유하는데, 메시지가 늘 "출전 인원"이라고
    // 하면 교체 방식만 건드린 운영자는 자기가 손대지도 않은 필드 얘기를 듣는다
    // (alpha 실측: 교체 방식만 보낸 PATCH 가 "출전 인원을 변경할 수 없어요"로 거부됐다).
    const lockedFieldLabel = lineupLockedFieldLabel(dto);
    this.assertSubstitutionPolicyPair(dto.substitutionMode, dto.maxSubstitutions);
    if (lineupConfigChangeRequested) {
      // 종목과 출전 인원/교체 정책을 한 번에 바꾸면 어느 종목 기준으로 후보를 검증해야
      // 할지(변경 전/후 종목 모두 CAS 창 안에서 유효한 후보 세트가 다르다) 모호해진다 —
      // 두 단계로 나눠 받는다: 종목을 먼저 바꾸고, 그 다음 요청에서 이 설정들을 정한다.
      if (dto.sportId !== undefined && dto.sportId !== existing.sportId) {
        throw new BadRequestException({
          code: 'TOURNAMENT_LINEUP_SIZE_SPORT_CHANGE_CONFLICT',
          message: '종목과 출전 인원·교체 설정은 한 번에 함께 변경할 수 없어요. 종목을 먼저 변경한 뒤 설정해 주세요.',
        });
      }
      // "이미 시작/완료된 대회의 설정 변경은 막는다"(권장안) — 진행 중/종료된 대회의 출전
      // 인원이나 교체 정책을 바꾸면 이미 뛴 경기와 앞으로 뛸 경기가 서로 다른 규칙을 갖게
      // 될 위험이 크다. TournamentCompetitionConfig.change()가 미완료 픽스처만
      // 리포인트하고 완료된 경기는 그대로 두는 것과 같은 원칙을, 여기서는 아예 진입
      // 자체를 막는 더 안전한 쪽으로 적용한다.
      if (existing.status === 'in_progress' || existing.status === 'completed') {
        throw new ConflictException({
          code: 'TOURNAMENT_LINEUP_SIZE_LOCKED',
          message: `대회가 시작된 이후에는 ${lockedFieldLabel}을 변경할 수 없어요. ${LINEUP_LOCK_ESCAPE_HINT}`,
        });
      }
    }

    // 변경 후 최종 min/max 기준으로 검증(둘 중 하나만 들어와도 일관성 보장).
    const nextMin = dto.minPlayers ?? existing.minPlayers;
    // 대회는 생성 때 항상 정원을 채운다(null = 제한 없음은 리그 전용) — 생성 기본값과 같은 10 으로 받친다.
    const nextMax = dto.maxPlayers ?? existing.maxPlayers ?? 10;
    this.assertPlayerRange(nextMin, nextMax);
    const nextGenderCategory =
      dto.genderCategory !== undefined
        ? dto.genderCategory
        : (existing.genderCategory as TournamentGenderCategory | null);
    const genderConfigChanged =
      dto.maxPlayers !== undefined ||
      dto.genderCategory !== undefined ||
      dto.genderMinMale !== undefined ||
      dto.genderMaxMale !== undefined ||
      dto.genderMinFemale !== undefined ||
      dto.genderMaxFemale !== undefined;
    const genderQuota = genderConfigChanged
      ? this.normalizeGenderQuota({
          genderCategory: nextGenderCategory,
          genderMinMale:
            dto.genderMinMale !== undefined ? dto.genderMinMale : existing.genderMinMale,
          genderMaxMale:
            dto.genderMaxMale !== undefined ? dto.genderMaxMale : existing.genderMaxMale,
          genderMinFemale:
            dto.genderMinFemale !== undefined ? dto.genderMinFemale : existing.genderMinFemale,
          genderMaxFemale:
            dto.genderMaxFemale !== undefined ? dto.genderMaxFemale : existing.genderMaxFemale,
          maxPlayers: nextMax,
        })
      : null;
    const nextScheduledAt =
      dto.scheduledAt !== undefined
        ? dto.scheduledAt
          ? new Date(dto.scheduledAt)
          : null
        : existing.scheduledAt;
    const nextScheduledEndAt =
      dto.scheduledEndAt !== undefined
        ? dto.scheduledEndAt
          ? new Date(dto.scheduledEndAt)
          : null
        : existing.scheduledEndAt;
    this.assertScheduleRange(nextScheduledAt, nextScheduledEndAt);
    // 둘 중 하나를 바꿀 때만 본다 — 순서가 어긋난 채 만들어진 기존 대회의 다른 필드 수정까지 막지 않는다.
    if (dto.registrationDeadlineAt !== undefined || dto.rosterDeadlineAt !== undefined) {
      this.assertRosterDeadlineOrder(
        dto.registrationDeadlineAt !== undefined
          ? dto.registrationDeadlineAt
            ? new Date(dto.registrationDeadlineAt)
            : null
          : existing.registrationDeadlineAt,
        dto.rosterDeadlineAt !== undefined
          ? dto.rosterDeadlineAt
            ? new Date(dto.rosterDeadlineAt)
            : null
          : existing.rosterDeadlineAt,
      );
    }
    if (
      dto.entryFee !== undefined ||
      dto.bankName !== undefined ||
      dto.bankAccount !== undefined ||
      dto.bankHolder !== undefined
    ) {
      this.assertPaidTournamentPaymentInstructions({
        entryFee: dto.entryFee ?? existing.entryFee,
        bankName: dto.bankName !== undefined ? dto.bankName : existing.bankName,
        bankAccount: dto.bankAccount !== undefined ? dto.bankAccount : existing.bankAccount,
        bankHolder: dto.bankHolder !== undefined ? dto.bankHolder : existing.bankHolder,
      });
    }

    // 종목 변경: 종목 FK 와 경기 규정 pin 은 항상 함께 움직여야 한다(이전 종목 pin 이 남으면
    // 새 종목 경기가 이전 종목 규칙을 쓴다). pin 은 생성과 같은 경로로 새 종목 기본 버전을 고르고,
    // 아래 CAS 쓰기에 같이 실린다. 버전 행 find-or-create 는 부수효과가 있으니 잠금 검사를 먼저 한다.
    const sportChanged = dto.sportId !== undefined && dto.sportId !== existing.sportId;
    let sportChangeConfigVersionId: string | null = null;
    if (sportChanged) {
      const sport = await this.prisma.v1Sport.findUnique({ where: { id: dto.sportId as string } });
      if (!sport) {
        throw new NotFoundException({ code: 'SPORT_NOT_FOUND', message: '종목을 찾을 수 없어요.' });
      }
      await this.assertSportChangeAllowed(this.prisma, tournamentId, existing.status);
      sportChangeConfigVersionId = await this.resolveLineupConfigVersionId(user, sport.code, {});
    }

    // venue 키가 오면 스냅샷 전체를 교체한다 — 이름만 바뀌면 옛 핀(좌표·출처)을 남기지 않는다.
    rejectPartialPlaceUpdate(dto.venue, [dto.venueAddress, dto.venueLatitude, dto.venueLongitude, dto.venueProvider, dto.venueProviderId]);
    const venueSnapshot = dto.venue !== undefined ? this.resolveVenueSnapshot(dto) : undefined;

    const data: Prisma.V1TournamentUncheckedUpdateManyInput = {};
    if (stagePlanChanged) { data.stagePlan = JSON.parse(JSON.stringify({ ...dto.stagePlan, ...(dto.stagePlan?.autoAdvance ? { automation: { configuredByUserId: user.id } } : {}) })); data.stagePlanRevision = { increment: 1 }; }
    if (dto.sportId !== undefined) data.sportId = dto.sportId;
    if (sportChanged) data.competitionConfigVersionId = sportChangeConfigVersionId;
    if (dto.title !== undefined) data.title = dto.title;
    data.sixTeamMode = sixTeamMode;
    if (dto.format !== undefined) data.format = dto.format;
    if (tieBreakOrderChanged) data.tieBreakOrder = nextTieBreakOrder ?? Prisma.DbNull;
    if (sixTeamDirectFinalOrderChanged) data.sixTeamDirectFinalOrder = nextSixTeamDirectFinalOrder ?? Prisma.DbNull;
    if (dto.minMatchesPerTeam !== undefined) data.minMatchesPerTeam = dto.minMatchesPerTeam ?? null;
    if (dto.registrationDeadlineAt !== undefined) {
      data.registrationDeadlineAt = dto.registrationDeadlineAt ? new Date(dto.registrationDeadlineAt) : null;
    }
    if (dto.rosterDeadlineAt !== undefined) {
      data.rosterDeadlineAt = dto.rosterDeadlineAt ? new Date(dto.rosterDeadlineAt) : null;
    }
    if (dto.scheduledAt !== undefined) data.scheduledAt = dto.scheduledAt ? new Date(dto.scheduledAt) : null;
    if (dto.scheduledEndAt !== undefined) data.scheduledEndAt = dto.scheduledEndAt ? new Date(dto.scheduledEndAt) : null;
    if (venueSnapshot !== undefined) Object.assign(data, this.venueColumns(venueSnapshot));
    if (dto.parkingInfo !== undefined) data.parkingInfo = nullableText(dto.parkingInfo);
    if (dto.coverImageUrl !== undefined) data.coverImageUrl = dto.coverImageUrl;
    if (dto.listImageUrl !== undefined) data.listImageUrl = nullableText(dto.listImageUrl);
    if (dto.showDetailImage !== undefined && dto.showDetailImage !== null) data.showDetailImage = dto.showDetailImage;
    if (dto.teamCount !== undefined) data.teamCount = dto.teamCount;
    if (dto.minPlayers !== undefined) data.minPlayers = dto.minPlayers;
    if (dto.maxPlayers !== undefined) data.maxPlayers = dto.maxPlayers;
    if (dto.genderCategory !== undefined) data.genderCategory = dto.genderCategory;
    if (genderQuota) {
      data.genderMinMale = genderQuota.genderMinMale;
      data.genderMaxMale = genderQuota.genderMaxMale;
      data.genderMinFemale = genderQuota.genderMinFemale;
      data.genderMaxFemale = genderQuota.genderMaxFemale;
    }
    if (dto.entryFee !== undefined) data.entryFee = dto.entryFee;
    if (dto.bankName !== undefined) data.bankName = dto.bankName;
    if (dto.bankAccount !== undefined) data.bankAccount = dto.bankAccount;
    if (dto.bankHolder !== undefined) data.bankHolder = dto.bankHolder;
    // undefined = 안 보냄(유지), null = 명시적으로 규정 끄기. 둘을 구분해야
    // "한 번 켜면 못 끄는" 상태가 안 된다.
    if (dto.yellowAccumulationLimit !== undefined) {
      data.yellowAccumulationLimit = dto.yellowAccumulationLimit;
    }
    if (dto.redCardSuspensionMatches !== undefined) {
      data.redCardSuspensionMatches = dto.redCardSuspensionMatches;
    }
    const suspensionRulesChanged =
      (data.yellowAccumulationLimit !== undefined && data.yellowAccumulationLimit !== existing.yellowAccumulationLimit)
      || (data.redCardSuspensionMatches !== undefined && data.redCardSuspensionMatches !== existing.redCardSuspensionMatches);
    // 팀 파울 경고 기준 — undefined = 유지, null = 기본값(5개)으로 되돌리기. 화면 안내 기준일 뿐이라
    // 출전정지 규정과 달리 경기가 시작된 뒤에도 바꿀 수 있다(대회·리그 중간 수정 요구).
    if (dto.teamFoulThreshold !== undefined) data.teamFoulThreshold = dto.teamFoulThreshold;
    // 관전 화면 팀 파울 표시 — 마찬가지로 경기가 시작된 뒤에도 바꿀 수 있다(기록·판정과 무관).
    if (dto.showTeamFouls !== undefined) data.showTeamFouls = dto.showTeamFouls;
    const currentScoreboardDisplayOptions = normalizeScoreboardDisplayOptions(existing.scoreboardDisplayOptions);
    const nextScoreboardDisplayOptions =
      dto.scoreboardDisplayOptions === undefined
        ? undefined
        : dto.scoreboardDisplayOptions === null
          ? null
          : normalizeScoreboardDisplayOptions(dto.scoreboardDisplayOptions);
    const scoreboardDisplayOptionsChanged =
      nextScoreboardDisplayOptions !== undefined &&
      JSON.stringify(nextScoreboardDisplayOptions) !== JSON.stringify(currentScoreboardDisplayOptions);
    if (nextScoreboardDisplayOptions !== undefined) {
      data.scoreboardDisplayOptions = nextScoreboardDisplayOptions ?? Prisma.DbNull;
    }
    if (dto.rulesText !== undefined) data.rulesText = dto.rulesText;
    if (dto.refundPolicyText !== undefined) data.refundPolicyText = dto.refundPolicyText;
    if (dto.prizePool !== undefined) data.prizePool = dto.prizePool;
    if (dto.prizeSummary !== undefined) data.prizeSummary = dto.prizeSummary;
    if (dto.finalRankingLimit !== undefined) data.finalRankingLimit = dto.finalRankingLimit;
    if (dto.prizeBreakdown !== undefined) data.prizeBreakdown = dto.prizeBreakdown;
    if (dto.promoHomeEnabled !== undefined) data.promoHomeEnabled = dto.promoHomeEnabled;
    if (dto.promoHomeTitle !== undefined) data.promoHomeTitle = nullableText(dto.promoHomeTitle);
    if (dto.promoHomeSubtitle !== undefined) data.promoHomeSubtitle = nullableText(dto.promoHomeSubtitle);
    if (dto.promoHomeImageUrl !== undefined) data.promoHomeImageUrl = nullableText(dto.promoHomeImageUrl);
    if (dto.promoHomeBadgeText !== undefined) data.promoHomeBadgeText = nullableText(dto.promoHomeBadgeText);
    if (dto.promoHomeDateText !== undefined) data.promoHomeDateText = nullableText(dto.promoHomeDateText);
    if (dto.promoHomeTeamsText !== undefined) data.promoHomeTeamsText = nullableText(dto.promoHomeTeamsText);
    if (dto.promoHomeLocationText !== undefined) data.promoHomeLocationText = nullableText(dto.promoHomeLocationText);
    if (dto.promoHomePrizeText !== undefined) data.promoHomePrizeText = nullableText(dto.promoHomePrizeText);
    if (dto.promoHomePriority !== undefined) data.promoHomePriority = dto.promoHomePriority;
    if (dto.promoListEnabled !== undefined) data.promoListEnabled = dto.promoListEnabled;
    if (dto.promoListTitle !== undefined) data.promoListTitle = nullableText(dto.promoListTitle);
    if (dto.promoListSubtitle !== undefined) data.promoListSubtitle = nullableText(dto.promoListSubtitle);
    if (dto.promoListImageUrl !== undefined) data.promoListImageUrl = nullableText(dto.promoListImageUrl);
    if (dto.promoListBadgeText !== undefined) data.promoListBadgeText = nullableText(dto.promoListBadgeText);
    if (dto.promoListDateText !== undefined) data.promoListDateText = nullableText(dto.promoListDateText);
    if (dto.promoListTeamsText !== undefined) data.promoListTeamsText = nullableText(dto.promoListTeamsText);
    if (dto.promoListLocationText !== undefined) data.promoListLocationText = nullableText(dto.promoListLocationText);
    if (dto.promoListPrizeText !== undefined) data.promoListPrizeText = nullableText(dto.promoListPrizeText);
    if (dto.promoListPriority !== undefined) data.promoListPriority = dto.promoListPriority;

    await this.prisma.$transaction(async (tx) => {
      // 설정 핀과 일반 필드를 같은 트랜잭션에 둔다. 구조 검사나 CAS가 거부되면
      // 설정 리포인트와 감사 기록까지 함께 롤백되어야 한다.
      if (formatChanged || lineupConfigChangeRequested || tieBreakOrderChanged || sixTeamDirectFinalOrderChanged || stagePlanChanged) await lockTournamentForConfigChange(tx, tournamentId);
      if (stagePlanChanged && await tx.v1TournamentGroup.count({ where: { tournamentId } })) throw new ConflictException({ code: 'BRACKET_LOCKED', message: '대진 생성 후에는 단계 구성을 변경할 수 없어요.' });
      if (formatChanged) await this.assertFormatChangeAllowed(tx, tournamentId, existing.status);
      if (tieBreakOrderChanged || sixTeamDirectFinalOrderChanged) {
        // Result confirmation holds its Game row until the OFFICIAL revision commits; wait for it so the check sees that result.
        await lockCompetitionFixtureRows(tx, existing.kind, tournamentId);
        if (tieBreakOrderChanged) await this.assertTieBreakOrderEditable(tx, tournamentId);
        if (sixTeamDirectFinalOrderChanged) await this.assertSixTeamOrderEditable(tx, tournamentId, existing.sixTeamBracket);
      }
      if (sportChanged) await this.assertSportChangeAllowed(tx, tournamentId, existing.status);
      let casBaseline = existing.updatedAt;
      // 이 길로 교체 설정을 다시 정하면 대회에 따로 둔 공통 규칙은 지운다 — 남아 있으면 새 값이 가려진다.
      const { default: overriddenDefault, ...stageSubstitutionRules } = parseSubstitutionRules(existing.substitutionRules);
      const substitutionChangeRequested = dto.substitutionMode !== undefined || dto.maxSubstitutions !== undefined
        || dto.maxSubstitutionWindows !== undefined || dto.halftimeSubstitutionFree !== undefined;
      // 종목을 바꾸거나 자유 교체로 바꾸면 단계별 규칙까지 뜻이 없어진다 — 되돌렸을 때 옛 값이 살아나지 않게 지운다.
      if (existing.substitutionRules && (sportChanged || dto.substitutionMode === 'rolling')) {
        data.substitutionRules = {};
      } else if (substitutionChangeRequested && overriddenDefault) {
        data.substitutionRules = stageSubstitutionRules as Prisma.InputJsonValue;
      }
      if (lineupConfigChangeRequested) {
        const sport = await tx.v1Sport.findUnique({ where: { id: existing.sportId } });
        if (!sport) throw new NotFoundException({ code: 'SPORT_NOT_FOUND', message: '종목을 찾을 수 없어요.' });
        // 기존 설정의 다른 섹션과 이름을 보존하고 라인업 필드만 바꾼다.
        const pinnedVersion = existing.competitionConfigVersionId
          ? await tx.v1CompetitionConfigVersion.findUnique({
              where: { id: existing.competitionConfigVersionId },
              select: { name: true, periods: true, events: true, lineup: true, result: true, tieBreak: true, visibility: true },
            })
          : null;
        const pinnedLineup = pinnedVersion ? parseLineupLimits(pinnedVersion.lineup) : null;
        const pinnedConfig = pinnedVersion ? validateCompetitionConfig({
          periods: pinnedVersion.periods, events: pinnedVersion.events, lineup: pinnedVersion.lineup,
          result: pinnedVersion.result, tieBreak: pinnedVersion.tieBreak, visibility: pinnedVersion.visibility,
        }, { preserveMissingCatalogKeys: true }) : undefined;
        const resolved = await this.lineupSizeConfigResolver.resolveVersionForLineupConfig(
          user,
          normalizeCompetitionSportCode(sport.code),
          {
            baseConfig: pinnedConfig,
            tournamentId,
            baseConfigName: pinnedVersion?.name,
            maxPlayers: dto.lineupMaxPlayers ?? pinnedLineup?.maxPlayers,
            substitutionMode: dto.substitutionMode ?? pinnedLineup?.substitutions,
            maxSubstitutions: dto.maxSubstitutions !== undefined ? dto.maxSubstitutions : (overriddenDefault ?? pinnedLineup)?.maxSubstitutions,
            maxSubstitutionWindows: dto.maxSubstitutionWindows !== undefined || !substitutionChangeRequested
              ? dto.maxSubstitutionWindows
              : overriddenDefault?.maxSubstitutionWindows,
            halftimeSubstitutionFree: dto.halftimeSubstitutionFree ?? (substitutionChangeRequested ? overriddenDefault?.halftimeSubstitutionFree : undefined),
          },
        );
        if (resolved.id !== existing.competitionConfigVersionId) {
          const changeResult = await this.tournamentCompetitionConfig.changeInTransaction(tx, user, tournamentId, {
            competitionConfigVersionId: resolved.id,
            expectedVersion: existing.updatedAt.toISOString(),
          });
          if (changeResult.confirmationRequired) {
            throw new ConflictException({
              code: 'TOURNAMENT_LINEUP_SIZE_LOCKED',
              message: `이미 진행된 경기나 기록된 결과가 있어 ${lockedFieldLabel}을 변경할 수 없어요. ${LINEUP_LOCK_ESCAPE_HINT}`,
            });
          }
          // 같은 트랜잭션의 핀 변경이 갱신한 버전을 후속 CAS에 사용한다.
          casBaseline = new Date(changeResult.expectedVersion);
        }
      }
      // lineup만 저장하면 일반 필드 data가 비어 Prisma updateMany가 SQL 없이 count=0을
      // 반환한다. 이 경우에도 실제 CAS 쓰기를 수행하고 기존 버전보다 새 버전을 발행한다.
      if (Object.keys(data).length === 0) {
        data.updatedAt = new Date(Math.max(Date.now(), casBaseline.getTime() + 1));
      }
      // 원자적 CAS 시행부 — where절의 updatedAt이 그 사이 이미 바뀌었으면 count가 0이라
      // "쓴 줄 없음"으로 걸린다. 이게 X03(관리자 두 명 동시 편집 시 나중 저장이 CAS 충돌
      // 경고 없이 앞선 저장을 조용히 덮어쓰던 결함)의 근본 수정이다. updateMany는 갱신된
      // 행을 돌려주지 않으므로, 감사 로그의 afterJson.title은 이번에 보낸 값(data.title)이
      // 있으면 그 값을, 없으면(제목을 안 바꿨으면) 기존 값을 그대로 쓴다 — 재조회 불필요.
      const changed = await tx.v1Tournament.updateMany({
        where: { id: tournamentId, updatedAt: casBaseline },
        data,
      });
      if (changed.count !== 1) {
        throw new ConflictException({
          code: 'TOURNAMENT_VERSION_CONFLICT',
          message: '대회 정보가 다른 곳에서 이미 수정됐어요. 새로고침 후 다시 시도해 주세요.',
        });
      }
      // 출전정지는 경기 명단에서 빠지는 이유다. 결과가 나올 때만 다시 계산하면 규정을 바꾼 뒤에도 옛 규정으로 만든
      // 명단으로 다음 경기가 시작된다. 시작한 경기의 명단은 워커가 건드리지 않는다.
      if (suspensionRulesChanged) {
        const sides = await tx.v1GameSide.findMany({
          where: { teamId: { not: null }, game: { state: V1GameState.SCHEDULED, teamMatch: { tournamentId, deletedAt: null } } },
          distinct: ['teamId'],
          select: { teamId: true },
        });
        await enqueueRosterResync(tx, competitionTeamTargets(tournamentId, sides.map((side) => side.teamId)));
      }
      // 단계·조별 경기 시간은 이전 종목의 규칙 버전을 가리키므로 종목과 함께 지운다. 종목은 대진이 없을 때만
      // 바뀌어 옮길 경기(경기별 재정의)도 없다 — 단계·조 설정은 새 종목 기본값 위에서 다시 정한다.
      const periodOverridesCleared = sportChanged
        ? (await tx.v1TournamentStagePeriodSetting.deleteMany({ where: { tournamentId } })).count
          + (await tx.v1TournamentGroup.updateMany({
            where: { tournamentId, competitionConfigVersionId: { not: null } },
            data: { periods: Prisma.DbNull, competitionConfigVersionId: null },
          })).count
        : 0;
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.update',
          targetType: 'tournament',
          targetId: tournamentId,
          beforeJson: {
            title: existing.title,
            ...(tieBreakOrderChanged && { tieBreakOrder: resolveTieBreakOrder(existing.tieBreakOrder) }),
            ...(sixTeamDirectFinalOrderChanged && { sixTeamDirectFinalOrder: resolveSixTeamDirectFinalOrder(existing.sixTeamDirectFinalOrder) }),
            ...(formatChanged && { format: existing.format }),
            ...(scoreboardDisplayOptionsChanged && { scoreboardDisplayOptions: currentScoreboardDisplayOptions }),
            ...(sportChanged && {
              sportId: existing.sportId,
              competitionConfigVersionId: existing.competitionConfigVersionId,
            }),
          },
          afterJson: {
            title: data.title ?? existing.title,
            ...(tieBreakOrderChanged && { tieBreakOrder: resolveTieBreakOrder(nextTieBreakOrder) }),
            ...(sixTeamDirectFinalOrderChanged && { sixTeamDirectFinalOrder: resolveSixTeamDirectFinalOrder(nextSixTeamDirectFinalOrder) }),
            ...(formatChanged && { format: dto.format }),
            ...(scoreboardDisplayOptionsChanged && { scoreboardDisplayOptions: nextScoreboardDisplayOptions }),
            ...(sportChanged && {
              sportId: dto.sportId,
              competitionConfigVersionId: sportChangeConfigVersionId,
              periodOverridesCleared,
            }),
          },
        },
        tx,
      );
    });

    return this.get(user, tournamentId);
  }

  /**
   * 공개 여부 전환. 진행 상태·참가·대진·결과는 그대로 두고 공개 조회에서만 숨긴다(리그의
   * updateVisibility 와 같은 규칙). 같은 값이면 아무것도 바꾸지 않고 감사 기록도 남기지 않는다.
   * 동시에 반대로 바꾸는 요청이 있으면 나중 요청을 409 로 돌려 감사 기록의 이전 값이 틀리지 않게 한다.
   */
  async updateVisibility(user: V1AuthUser, tournamentId: string, dto: UpdateTournamentVisibilityDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    return this.prisma.$transaction(async (tx) => {
      const existing = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
        where: { id: tournamentId, deletedAt: null },
        select: { id: true, isPublic: true },
      });
      if (!existing) {
        throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
      }
      if (existing.isPublic === dto.isPublic) return { tournamentId, isPublic: existing.isPublic };

      const updated = await tx.v1Tournament.updateMany({
        where: { id: tournamentId, isPublic: existing.isPublic },
        data: { isPublic: dto.isPublic },
      });
      if (updated.count !== 1) {
        throw new ConflictException({ code: 'TOURNAMENT_VERSION_CONFLICT', message: '다른 요청이 먼저 공개 설정을 바꿨어요. 다시 확인해 주세요.' });
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.visibility',
          targetType: 'tournament',
          targetId: tournamentId,
          beforeJson: { isPublic: existing.isPublic },
          afterJson: { isPublic: dto.isPublic },
        },
        tx,
      );
      return { tournamentId, isPublic: dto.isPublic };
    });
  }

  /** 대진/자동 명단만 있는 경기는 허용한다. 실제 운영 흔적·결과가 있으면 이력을 보존한다. */
  private async hasStartedTournamentFixture(
    db: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails'>,
    tournamentId: string,
  ): Promise<boolean> {
    const started = await db.v1TournamentMatchDetails.findFirst({
      where: {
        tournamentId,
        teamMatch: {
          tournamentId,
          OR: [
            { status: 'completed' },
            { game: { is: { OR: [
              { state: { in: ['LIVE', 'PAUSED', 'ENDED'] } },
              { events: { some: {} } },
              { resultRevisions: { some: {} } },
              { periods: { some: { OR: [
                { state: { not: 'SCHEDULED' } }, { startedAt: { not: null } },
                { endedAt: { not: null } }, { pausedAt: { not: null } },
              ] } } },
            ] } } },
          ],
        },
      },
      select: { teamMatchId: true },
    });
    return started !== null;
  }

  async changeStatus(user: V1AuthUser, tournamentId: string, dto: ChangeTournamentStatusDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const result = await this.prisma.$transaction(async (tx) => {
      // 관리자 상태 변경은 같은 대회 행에서 직렬화된다. 판정은 잠금 이후 DB 상태로 한다.
      await lockTournamentForConfigChange(tx, tournamentId);
      const existing = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
        where: { id: tournamentId, deletedAt: null },
      });
      if (!existing) {
        throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
      }
      const from = existing.status as TournamentStatus;
      const to = dto.status;
      if (to === 'open' && existing.registrationDeadlineAt && existing.registrationDeadlineAt.getTime() < Date.now()) {
        throw new ConflictException({ code: 'REGISTRATION_DEADLINE_PASSED', message: '신청 마감이 지났어요. 마감 일시를 변경한 뒤 접수를 시작해 주세요.' });
      }
      if (from === to) {
        return { tournamentId, previousStatus: from, status: to, alreadyInStatus: true, requestReviews: false };
      }
      if (!TOURNAMENT_TRANSITIONS[from].includes(to)) {
        throw new ConflictException({
          code: 'TOURNAMENT_STATUS_TRANSITION_INVALID',
          message: `${from} 상태에서 ${to}(으)로 변경할 수 없어요.`,
        });
      }
      const reason = dto.reason?.trim() || undefined;
      if (!reason && (to === 'cancelled' || REASON_REQUIRED_TRANSITIONS.some(([f, t]) => f === from && t === to))) {
        throw new BadRequestException({ code: 'TOURNAMENT_STATUS_REASON_REQUIRED', message: to === 'cancelled' ? '대회 취소 사유를 입력해 주세요.' : '되돌리는 사유를 입력해 주세요.' });
      }
      if (from === 'in_progress' && to === 'closed') {
        // 경기 시작 커맨드도 Game 행을 잠근다. 먼저 시작된 요청을 기다린 뒤 이력을 다시 확인한다.
        await lockCompetitionFixtureRows(tx, existing.kind, tournamentId);
        if (await this.hasStartedTournamentFixture(tx, tournamentId)) {
          throw new ConflictException({
            code: 'TOURNAMENT_ALREADY_STARTED',
            message: '이미 시작했거나 기록·결과가 있는 경기가 있어 접수 마감으로 되돌릴 수 없어요.',
          });
        }
      }
      if (existing.stagePlan && to === 'completed') {
        await lockCompetitionFixtureRows(tx, existing.kind, tournamentId);
        const stages = await loadStageView(tx, tournamentId, existing.stagePlan as unknown as StoredStagePlan);
        if (!stages.pools.length || stages.pools.some(pool => !pool.complete || pool.stale)) throw new ConflictException({ code: 'STAGE_RESULTS_INCOMPLETE', message: '모든 단계의 경기 결과와 참가팀 배정을 확인한 뒤 대회를 종료해 주세요.' });
      }
      if (to === 'open') this.assertPaidTournamentPaymentInstructions(existing);
      const alreadyCompletedBefore = to === 'completed' && (await tx.v1StatusChangeLog.count({
        where: { targetType: 'tournament', targetId: tournamentId, toStatus: 'completed' },
      })) > 0;
      await tx.v1Tournament.update({ where: { id: tournamentId }, data: { status: to } });
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.status', targetType: 'tournament', targetId: tournamentId,
        reason: reason ?? null, fromStatus: from, toStatus: to,
      }, tx);
      return { tournamentId, previousStatus: from, status: to, alreadyInStatus: false,
        requestReviews: to === 'completed' && !alreadyCompletedBefore };
    });
    if (result.requestReviews) {
      // 알림 실패가 이미 커밋된 상태 전이를 실패 응답으로 바꾸면 안 된다.
      try {
        await this.requestTournamentReviews(tournamentId);
      } catch (error) {
        this.logger.error(`대회 ${tournamentId} 완료 후기 요청 알림에 실패했지만 completed 전이는 유지한다`,
          error instanceof Error ? error.stack : String(error));
      }
    }
    const { requestReviews: _requestReviews, ...response } = result;
    return response;
  }

  /**
   * 대회가 종료되는 순간, 후기를 쓸 수 있는 사람에게 후기 요청 알림을 보낸다.
   *
   * 수신자는 참가 확정(confirmed) 팀의 **활성 멤버 전원**이다 — 대회 후기 권한
   * (`eligibleTeamWhere`, owner/manager)보다 넓지만 그게 맞다. 후기는 세 종류이고
   * 팀원(member)도 **상대 선수 후기**를 쓸 수 있어서, 역할로 좁히면 정작 쓸 사람이
   * 못 받는다. 역할별 경계는 아래 인라인 주석의 표를 참고.
   *
   * "열어봐야 쓸 수 없는 알림"은 수신자를 좁혀서가 아니라 **도착지**로 푼다 — 이 알림이
   * 보내는 `/tournaments/:id/awards` 에 팀원용 진입점(`PendingReviewsCard`)이 함께 붙어
   * 있다. 그게 빠지면 팀원에게 막다른 길이 된다(2026-08-20 그 상태를 고쳤다).
   *
   * 발송 실패가 상태 전이를 되돌리면 안 되므로 트랜잭션 밖에서 **best-effort** 로 호출한다
   * (호출부에서 await + try/catch — 실패는 삼키되 응답 전에 끝낸다). 진짜 fire-and-forget
   * 으로 떼어내지 않는 이유는, 요청 수명이 끝난 뒤 알림이 조용히 유실되는 것보다 관리자
   * 응답을 쿼리 한 번만큼 늦추는 편이 낫기 때문이다.
   */
  private async requestTournamentReviews(tournamentId: string) {
    const registrations = await this.prisma.v1TournamentRegistration.findMany({
      where: {
        tournamentId,
        status: 'confirmed',
        // 확정된 참가 팀의 **활성 멤버 전원**에게 보낸다 — 역할로 좁히지 않는 것이 맞다.
        //
        // 후기는 세 종류이고 역할별로 쓸 수 있는 것이 다르다(2026-08-20 오너 확인):
        //   팀원(member)         상대 선수 후기
        //   팀장·운영진(owner/manager)  상대 선수 + 상대 팀 + 대회 후기
        //
        // 즉 **팀원에게도 쓸 것이 있으므로** 알림 대상에서 빼면 안 된다. 대회 후기가
        // `eligibleTeamWhere` 로 팀장·운영진에 한정되는 것은 격차가 아니라 설계다
        // (`tournament-fixture-reviews.service.ts` 의 `canReviewOpponentTeam` 이 같은
        //  경계를 상대 팀 후기에 적용한다).
        //
        // 다만 이 알림이 보내는 `/tournaments/:id/awards` 는 **대회 후기** 화면이라,
        // 팀원이 자기가 쓸 수 있는 상대 선수 후기로 가는 길이 그 화면에 없었다. 그래서
        // 같은 변경에서 그 화면에 `PendingReviewsCard` 진입점을 붙였다 — 알림이 막다른
        // 길로 끝나지 않게 하는 쪽이 수신자를 좁히는 것보다 맞다.
        team: {
          status: 'active',
          deletedAt: null,
          memberships: { some: { status: 'active' } },
        },
      },
      select: {
        tournament: { select: { title: true } },
        team: {
          select: {
            memberships: {
              where: { status: 'active' },
              select: { userId: true },
            },
          },
        },
      },
    });
    const userIds = [
      ...new Set(registrations.flatMap((registration) => registration.team.memberships.map((m) => m.userId))),
    ];
    if (userIds.length === 0) return;
    await this.notifications.emitNotificationToMany(userIds, 'tournament_completed_review_request', tournamentId, undefined, {
      vars: { title: registrations[0].tournament.title },
    });
  }

  /**
   * Task 109 Track 6 — 대진표(조/픽스처) 일괄 공개.
   * 접수마감(registrationDeadlineAt) 이후에만 강제하지는 않는다(운영자 재량으로 조기 공개 허용) —
   * 마감 전 공개 여부 경고는 프론트 확인 모달에서 처리한다. idempotent: 이미 공개된 경우
   * 트랜잭션/로그 없이 alreadyPublished:true 반환.
   *
   * scheduledAt 을 주면 즉시 공개하지 않고 예약만 기록한다. 공개 판정은 스케줄러가 아니라
   * 조회 시점에 `isBracketPublished()` 가 하므로, 예약 시각이 지나는 순간 별도 작업 없이
   * 공개로 전환된다. 이미 지난 시각은 받지 않는다(즉시 공개와 구분되지 않아 혼란스럽다).
   *
   * 두 팀에게 경기 일정을 알리는 것은 즉시 공개가 실제로 일어난 때(fixture-schedule-notice.ts)와, 예약 공개 시각이
   * 지난 때(워커 `BRACKET_PUBLISH_NOTICE` 잡)다. 예약을 거는 이 트랜잭션이 그 잡을 함께 예약한다.
   */
  async publishBracket(user: V1AuthUser, tournamentId: string, scheduledAt?: Date) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const existing = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    // "이미 공개됨"은 조회 시점 판정과 같은 규칙으로 봐야 한다. bracketPublishedAt 만 보면
    // 예약 시각이 지나 이미 공개 중인 대진표에 다시 미래 예약을 걸어 재비공개시키거나,
    // 불필요한 즉시 공개로 공개 시각을 실제보다 늦게 기록하게 된다.
    if (isBracketPublished(existing.bracketPublishedAt, existing.bracketPublishScheduledAt)) {
      return {
        tournamentId,
        bracketPublishedAt: existing.bracketPublishedAt?.toISOString() ?? null,
        bracketPublishScheduledAt: existing.bracketPublishScheduledAt?.toISOString() ?? null,
        alreadyPublished: true,
      };
    }

    if (scheduledAt) {
      return this.scheduleBracketPublish(admin, tournamentId, scheduledAt);
    }

    const { result, scheduleAfter } = await this.prisma.$transaction(async (tx) => {
      const publishedAt = new Date();
      const transition = await tx.v1Tournament.updateMany({
        where: { id: tournamentId, deletedAt: null, bracketPublishedAt: null },
        data: { bracketPublishedAt: publishedAt, bracketPublishScheduledAt: null },
      });

      if (transition.count === 0) {
        const current = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
          where: { id: tournamentId },
          select: { bracketPublishedAt: true, deletedAt: true },
        });
        if (!current || current.deletedAt) {
          throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
        }
        if (!current.bracketPublishedAt) {
          throw new ConflictException({
            code: 'TOURNAMENT_BRACKET_PUBLISH_CONFLICT',
            message: '대진표 공개 상태가 변경되었어요. 다시 시도해 주세요.',
          });
        }
        return {
          result: {
            tournamentId,
            bracketPublishedAt: current.bracketPublishedAt.toISOString(),
            bracketPublishScheduledAt: null,
            alreadyPublished: true,
          },
          scheduleAfter: null,
        };
      }

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.bracket_publish',
          targetType: 'tournament',
          targetId: tournamentId,
          afterJson: { bracketPublishedAt: publishedAt.toISOString() },
        },
        tx,
      );

      return {
        result: {
          tournamentId,
          bracketPublishedAt: publishedAt.toISOString(),
          bracketPublishScheduledAt: null,
          alreadyPublished: false,
        },
        scheduleAfter: await captureCompetitionScheduleAfter(tx, tournamentId),
      };
    });

    if (scheduleAfter !== null) {
      notifyFixtureSchedule({ prisma: this.prisma, notifications: this.notifications }, { competitionId: tournamentId, after: scheduleAfter }, this.logger);
    }
    return result;
  }

  /**
   * 예약 공개 기록. 공개 여부 판정은 조회 시점(`isBracketPublished`)이 하므로 여기서는
   * 시각만 저장한다. 같은 엔드포인트를 다시 호출하면 예약 시각이 덮어써진다(변경 = 재예약).
   */
  private async scheduleBracketPublish(
    admin: Awaited<ReturnType<AdminContextService['getTournamentMutationAdmin']>>,
    tournamentId: string,
    scheduledAt: Date,
  ) {
    if (scheduledAt.getTime() <= Date.now()) {
      throw new BadRequestException({
        code: 'TOURNAMENT_BRACKET_PUBLISH_SCHEDULE_PAST',
        message: '공개 예약 시각은 현재 시각 이후여야 해요.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const transition = await tx.v1Tournament.updateMany({
        // 아직 공개 전일 때만 예약을 쓴다. bracketPublishedAt 만 검사하면, 예약 시각이
        // 막 지나 공개로 간주되는 순간에 레이스로 예약을 미래로 덮어써서 공개된 대진표가
        // 다시 감춰진다. "예약이 없거나 아직 오지 않았을 때"까지 조건에 넣는다.
        where: {
          id: tournamentId,
          deletedAt: null,
          bracketPublishedAt: null,
          OR: [{ bracketPublishScheduledAt: null }, { bracketPublishScheduledAt: { gt: now } }],
        },
        data: { bracketPublishScheduledAt: scheduledAt },
      });

      if (transition.count === 0) {
        // 예약을 거는 사이 다른 관리자가 즉시 공개했거나, 기존 예약 시각이 지나 공개된 상태.
        const current = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
          where: { id: tournamentId },
          select: { bracketPublishedAt: true, deletedAt: true },
        });
        if (!current || current.deletedAt) {
          throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
        }
        throw new ConflictException({
          code: 'TOURNAMENT_BRACKET_ALREADY_PUBLISHED',
          message: '이미 공개된 대진표예요. 예약할 수 없어요.',
        });
      }

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.bracket_publish_schedule',
          targetType: 'tournament',
          targetId: tournamentId,
          afterJson: { bracketPublishScheduledAt: scheduledAt.toISOString() },
        },
        tx,
      );
      await scheduleBracketPublishNotice(tx, { tournamentId, scheduledAt });

      return {
        tournamentId,
        bracketPublishedAt: null,
        bracketPublishScheduledAt: scheduledAt.toISOString(),
        alreadyPublished: false,
      };
    });
  }

  /**
   * 대진표 공개 취소 — 즉시 공개분과 예약분을 모두 되돌린다. 이미 대진표를 본 참가자에게서
   * 기억을 되돌릴 수는 없으므로, 되돌릴 수 없다는 경고는 프론트 확인 모달이 담당한다.
   * idempotent: 이미 비공개면 트랜잭션/로그 없이 alreadyUnpublished:true 반환.
   */
  async unpublishBracket(user: V1AuthUser, tournamentId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const existing = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { bracketPublishedAt: true, bracketPublishScheduledAt: true },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    if (!existing.bracketPublishedAt && !existing.bracketPublishScheduledAt) {
      return { tournamentId, bracketPublishedAt: null, bracketPublishScheduledAt: null, alreadyUnpublished: true };
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.v1Tournament.updateMany({
        where: { id: tournamentId, deletedAt: null },
        data: { bracketPublishedAt: null, bracketPublishScheduledAt: null },
      });

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.bracket_unpublish',
          targetType: 'tournament',
          targetId: tournamentId,
          beforeJson: {
            bracketPublishedAt: existing.bracketPublishedAt?.toISOString() ?? null,
            bracketPublishScheduledAt: existing.bracketPublishScheduledAt?.toISOString() ?? null,
          },
          afterJson: { bracketPublishedAt: null, bracketPublishScheduledAt: null },
        },
        tx,
      );

      return { tournamentId, bracketPublishedAt: null, bracketPublishScheduledAt: null, alreadyUnpublished: false };
    });
  }

  private resolveVenueSnapshot(dto: {
    venue?: string | null;
    venueAddress?: string | null;
    venueLatitude?: number | null;
    venueLongitude?: number | null;
    venueProvider?: string | null;
    venueProviderId?: string | null;
  }) {
    return resolvePlaceSnapshot({
      name: dto.venue,
      address: dto.venueAddress,
      latitude: dto.venueLatitude,
      longitude: dto.venueLongitude,
      provider: dto.venueProvider,
      providerPlaceId: dto.venueProviderId,
    });
  }

  private venueColumns(snapshot: ReturnType<typeof resolvePlaceSnapshot>) {
    return {
      venue: snapshot?.name ?? null,
      venueAddress: snapshot?.address ?? null,
      latitude: snapshot?.latitude ?? null,
      longitude: snapshot?.longitude ?? null,
      venueProvider: snapshot?.provider ?? null,
      venueProviderId: snapshot?.providerPlaceId ?? null,
    };
  }

  private formatBlockedMessageFromCounts(status: string, fixtures: number, groups: number): string | null {
    if (status === 'in_progress' || status === 'completed') {
      return '대회가 시작된 뒤에는 대회 형식을 변경할 수 없어요.';
    }
    return fixtures > 0 || groups > 0
      ? '조나 대진이 만들어져 있어 대회 형식을 변경할 수 없어요. 대진표에서 경기와 조를 모두 삭제한 뒤 변경해 주세요.'
      : null;
  }

  /** 화면 안내와 직접 API 변경 검증이 같은 잠금 정책을 사용한다. */
  private async getFormatChangeBlockedReason(
    client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails' | 'v1TournamentGroup'>,
    tournamentId: string,
    status: string,
  ): Promise<string | null> {
    if (status === 'in_progress' || status === 'completed') {
      return '대회가 시작된 뒤에는 대회 형식을 변경할 수 없어요.';
    }
    const [fixtures, groups] = await Promise.all([
      client.v1TournamentMatchDetails.count({ where: { tournamentId, teamMatch: { deletedAt: null } } }),
      client.v1TournamentGroup.count({ where: { tournamentId } }),
    ]);
    return this.formatBlockedMessageFromCounts(status, fixtures, groups);
  }

  private defaultStagePlanForTeamCount(teamCount: number): StagePlanDto {
    const poolCount = Math.ceil(teamCount / 8);
    const baseSize = Math.floor(teamCount / poolCount);
    const largerPools = teamCount % poolCount;
    const pools: StagePoolDto[] = Array.from({ length: poolCount }, (_, index) => ({
      key: `preliminary-${index + 1}`,
      name: poolCount === 1 ? '예선 리그' : `${String.fromCharCode(65 + index)}조`,
      format: 'league',
      capacity: baseSize + (index < largerPools ? 1 : 0),
      legs: 1,
      sources: [],
    }));
    return { version: 1, stages: [{ key: 'preliminary', name: '예선', pools }] };
  }

  async switchFormat(user: V1AuthUser, tournamentId: string, dto: SwitchTournamentFormatDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    await this.prisma.$transaction(
      async (tx) => {
        const existing = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
          where: { id: tournamentId, deletedAt: null },
        });
        if (!existing) {
          throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
        }

        await lockTournamentForConfigChange(tx, tournamentId);
        await lockCompetitionFixtureRows(tx, existing.kind, tournamentId);

        if (['in_progress', 'completed', 'cancelled'].includes(existing.status)) {
          throw new ConflictException({
            code: 'TOURNAMENT_FORMAT_LOCKED',
            message: '진행 중이거나 종료·취소된 대회의 방식은 변경할 수 없어요.',
          });
        }

        const unsafe = await tx.v1TeamMatch.findFirst({
          where: {
            tournamentId,
            deletedAt: null,
            tournamentDetails: { isNot: null },
            OR: [
              { status: { not: 'matched' } },
              { game: { is: null } },
              { game: { isNot: untouchedGameWhere(true) } },
            ],
          },
          select: { id: true },
        });
        if (unsafe) {
          throw new ConflictException({
            code: 'TOURNAMENT_FORMAT_LOCKED',
            message: '이미 시작했거나 기록·결과가 있는 경기가 있어 대회 방식을 변경할 수 없어요.',
          });
        }

        const nextTeamCount = dto.teamCount ?? existing.teamCount;
        if (dto.mode !== 'league_knockouts' && dto.mode !== 'staged' && nextTeamCount > 128) {
          throw new BadRequestException({
            code: 'TOURNAMENT_TEAM_COUNT_INVALID',
            message: '이 진행 방식은 최대 128팀까지 설정할 수 있어요.',
          });
        }

        const approvedRegistrations = await tx.v1TournamentRegistration.count({
          where: { tournamentId, status: { notIn: ['draft', 'cancelled'] } },
        });
        if (nextTeamCount < approvedRegistrations) {
          throw new ConflictException({
            code: 'TOURNAMENT_TEAM_COUNT_BELOW_REGISTRATIONS',
            message: `이미 신청한 팀이 ${approvedRegistrations}팀 있어서 모집 팀 수를 그보다 줄일 수 없어요.`,
          });
        }

        const nextFormat = dto.mode === 'staged' ? 'league_knockouts' : dto.mode;
        const nextStagePlan =
          dto.mode === 'staged' ? (dto.stagePlan ?? this.defaultStagePlanForTeamCount(nextTeamCount)) : null;
        if (nextStagePlan) {
          validateStagePlan(nextStagePlan, nextTeamCount);
        }

        const [groupCount, fixtureCount] = await Promise.all([
          tx.v1TournamentGroup.count({ where: { tournamentId } }),
          tx.v1TournamentMatchDetails.count({ where: { tournamentId, teamMatch: { deletedAt: null } } }),
        ]);
        if (groupCount + fixtureCount > 0 && !dto.clearExistingBracket) {
          throw new ConflictException({
            code: 'BRACKET_RESET_REQUIRED',
            message: '만들어진 조나 대진이 있어요. 기존 대진을 지우고 방식을 변경할까요?',
            details: { groupCount, fixtureCount },
          });
        }

        let clearedFixtureCount = 0;
        let clearedGroupCount = 0;
        if (groupCount + fixtureCount > 0 && dto.clearExistingBracket) {
          const snapshot = await captureBracketResetState(tx, tournamentId);
          const dependencies = [
            ...snapshot.edges,
            ...snapshot.fixtures.flatMap((fixture) =>
              fixture.parentTeamMatchId
                ? [{ sourceTeamMatchId: fixture.parentTeamMatchId, targetTeamMatchId: fixture.teamMatchId }]
                : [],
            ),
          ];
          for (const fixtureId of orderFixturesForTeardown(
            snapshot.fixtures.map((fixture) => fixture.teamMatchId),
            dependencies,
          )) {
            await softDeleteTournamentFixtureInTx(tx, admin, fixtureId);
          }
          await tx.v1TournamentSlot.deleteMany({ where: { tournamentId } });
          await tx.v1TournamentStanding.deleteMany({ where: { group: { tournamentId } } });
          await tx.v1TournamentByeSlot.deleteMany({ where: { group: { tournamentId } } });
          if (snapshot.groups.length > 0) {
            await tx.v1TournamentGroupTeam.deleteMany({
              where: { groupId: { in: snapshot.groups.map((group) => group.id) } },
            });
            for (const group of snapshot.groups) {
              await deleteTournamentGroupInTx(tx, admin, group.id);
            }
          }
          await tx.v1TournamentOverallStanding.deleteMany({ where: { tournamentId } });
          clearedFixtureCount = snapshot.fixtures.length;
          clearedGroupCount = snapshot.groups.length;
        }

        if (existing.stagePlan !== null && nextStagePlan === null) {
          await tx.v1TournamentStageTieBreakSetting.deleteMany({ where: { tournamentId } });
          await tx.v1TournamentStagePeriodSetting.deleteMany({ where: { tournamentId } });
        }

        await tx.v1Tournament.update({
          where: { id: tournamentId },
          data: {
            format: nextFormat,
            teamCount: nextTeamCount,
            stagePlan: nextStagePlan ? JSON.parse(JSON.stringify(nextStagePlan)) : Prisma.DbNull,
            stagePlanRevision: { increment: 1 },
            multiFinals: Prisma.DbNull,
            multiFinalsRevision: 0,
            sixTeamBracket: Prisma.DbNull,
            sixTeamMode: false,
            bracketPublishedAt: null,
            bracketPublishScheduledAt: null,
            bracketDraftRevision: { increment: 1 },
          },
        });

        await this.adminContext.logAdminAction(
          admin,
          {
            action: 'tournament.format.switched',
            targetType: 'tournament',
            targetId: tournamentId,
            beforeJson: {
              format: existing.format,
              staged: existing.stagePlan !== null,
              teamCount: existing.teamCount,
            },
            afterJson: {
              mode: dto.mode,
              format: nextFormat,
              staged: nextStagePlan !== null,
              teamCount: nextTeamCount,
              clearedFixtureCount,
              clearedGroupCount,
            },
          },
          tx,
        );
      },
      { timeout: 45_000, maxWait: 5_000 },
    );

    return this.get(user, tournamentId);
  }

  private async assertFormatChangeAllowed(
    client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails' | 'v1TournamentGroup'>,
    tournamentId: string,
    status: string,
  ) {
    const message = await this.getFormatChangeBlockedReason(client, tournamentId, status);
    if (message) throw new ConflictException({ code: 'TOURNAMENT_FORMAT_LOCKED', message });
  }

  /**
   * 대회 설정을 따르는 조별 경기(phase=group)에 공식 결과가 있으면 순서를 바꿀 수 없는 사유를 돌려준다.
   * MD-QA #186: 단계 설정(`V1TournamentStageTieBreakSetting`)이 있는 단계의 조는 대회 설정을 따르지 않으므로 잠금에서 뺀다.
   */
  private async getTieBreakOrderBlockedReason(
    client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails' | 'v1TournamentStageTieBreakSetting'>,
    tournamentId: string,
  ): Promise<string | null> {
    const ownStageKeys = (await client.v1TournamentStageTieBreakSetting.findMany({ where: { tournamentId }, select: { stageKey: true } }))
      .map((row) => row.stageKey);
    const official = await client.v1TournamentMatchDetails.findFirst({
      where: {
        tournamentId,
        group: { is: { phase: 'group', ...(ownStageKeys.length > 0 && { OR: [{ stageKey: null }, { stageKey: { notIn: ownStageKeys } }] }) } },
        teamMatch: { is: { deletedAt: null, game: { is: { currentOfficialRevision: { is: { state: 'OFFICIAL' } } } } } },
      },
      select: { teamMatchId: true },
    });
    if (official === null) return null;
    return ownStageKeys.length > 0
      ? '대회 설정을 따르는 단계의 경기 결과가 확정된 뒤에는 동점일 때 순서를 바꿀 수 없어요. 아직 결과가 없는 단계는 단계별 동점 순서에서 따로 정해 주세요.'
      : '예선 경기 결과가 확정된 뒤에는 동점일 때 순서를 바꿀 수 없어요. 결과를 확정하기 전에 정해 주세요.';
  }

  private async assertTieBreakOrderEditable(client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails' | 'v1TournamentStageTieBreakSetting'>, tournamentId: string) {
    const message = await this.getTieBreakOrderBlockedReason(client, tournamentId);
    if (message) throw new ConflictException({ code: 'TIE_BREAK_ORDER_LOCKED', message });
  }

  /** 6강 첫 세 경기(직행 판정의 근거) 중 하나라도 공식 결과가 있으면 직행 비교 순서를 바꿀 수 없다. */
  private async getSixTeamOrderBlockedReason(
    client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails'>,
    tournamentId: string,
    sixTeamBracket: Prisma.JsonValue | null,
  ): Promise<string | null> {
    const state = parseSixTeamState(sixTeamBracket);
    if (state === null) return null;
    const official = await client.v1TournamentMatchDetails.findFirst({
      where: {
        tournamentId,
        teamMatchId: { in: state.rounds.slice(0, 3) },
        teamMatch: { is: { deletedAt: null, game: { is: { currentOfficialRevision: { is: { state: 'OFFICIAL' } } } } } },
      },
      select: { teamMatchId: true },
    });
    return official === null ? null : '6강 경기 결과가 확정된 뒤에는 결승 직행팀 고르는 순서를 바꿀 수 없어요.';
  }

  private async assertSixTeamOrderEditable(client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails'>, tournamentId: string, sixTeamBracket: Prisma.JsonValue | null) {
    const message = await this.getSixTeamOrderBlockedReason(client, tournamentId, sixTeamBracket);
    if (message) throw new ConflictException({ code: 'SIX_TEAM_ORDER_LOCKED', message });
  }

  private sportBlockedMessageFromCount(status: string, fixtureCount: number): string | null {
    if (status === 'in_progress' || status === 'completed') {
      return '대회가 시작된 뒤에는 종목을 바꿀 수 없어요.';
    }
    return fixtureCount > 0 ? '대진이 만들어진 뒤에는 종목을 바꿀 수 없어요.' : null;
  }

  /** 대진이 만들어졌거나 대회가 시작된 뒤에는 종목을 바꿀 수 없는 이유를 돌려준다(변경 가능하면 null). */
  private async getSportChangeBlockedReason(
    client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails'>,
    tournamentId: string,
    status: string,
  ): Promise<string | null> {
    if (status === 'in_progress' || status === 'completed') {
      return '대회가 시작된 뒤에는 종목을 바꿀 수 없어요.';
    }
    const fixtureCount = await client.v1TournamentMatchDetails.count({
      where: { tournamentId, teamMatch: { deletedAt: null } },
    });
    return this.sportBlockedMessageFromCount(status, fixtureCount);
  }

  /** 대진이 만들어졌거나 대회가 시작된 뒤에는 종목을 바꿀 수 없다. */
  private async assertSportChangeAllowed(
    client: Pick<Prisma.TransactionClient, 'v1TournamentMatchDetails'>,
    tournamentId: string,
    status: string,
  ) {
    const message = await this.getSportChangeBlockedReason(client, tournamentId, status);
    if (message) {
      throw new ConflictException({
        code: 'TOURNAMENT_SPORT_LOCKED',
        message,
      });
    }
  }

  /**
   * 대회 생성 시 "출전 인원"의 V1CompetitionConfigVersion을 find-or-create로 정한다.
   *
   * - `lineupMaxPlayers`를 명시했는데 그 종목이 아직 경기 설정 카탈로그에 없으면(football/
   *   futsal 둘뿐, `normalizeCompetitionSportCode` 참고) 진짜 사용자 오류이므로 그대로
   *   던진다 — 관리자가 지원 안 되는 종목에 출전 인원을 지정하려 한 것.
   * - 생략했고 그 종목도 카탈로그에 없으면 조용히 null을 돌려준다 — 오늘 이 배포 이전과
   *   동일한 동작(그 종목은 애초에 competitionConfigVersionId를 전혀 안 쓴다)을 그대로
   *   유지하는 의도적 분기다(`tryNormalizeCompetitionSportCode`의 non-throwing 결과를
   *   직접 분기하는 것이라 예상 못 한 에러를 삼키는 catch가 아니다).
   * - 생략했지만 카탈로그에 있는 종목이면 canonical 기본값(football 11명/futsal 6명)으로
   *   자동 설정한다 — 이렇게 해야 새 대회가 대진(픽스처) 생성 단계에서
   *   COMPETITION_CONFIG_REQUIRED로 막히는 기존 운영 공백이 사라진다
   *   (tournament-bracket.service.ts#createFixture 참고).
   */
  private async resolveLineupConfigVersionId(
    user: V1AuthUser,
    sportCode: string | null | undefined,
    overrides: {
      maxPlayers?: number;
      substitutionMode?: 'limited' | 'rolling';
      maxSubstitutions?: number | null;
      maxSubstitutionWindows?: number | null;
      halftimeSubstitutionFree?: boolean;
    },
  ): Promise<string | null> {
    const normalizedSportCode = tryNormalizeCompetitionSportCode(sportCode);
    const anyOverrideGiven =
      overrides.maxPlayers !== undefined ||
      overrides.substitutionMode !== undefined ||
      overrides.maxSubstitutions !== undefined ||
      overrides.maxSubstitutionWindows !== undefined ||
      overrides.halftimeSubstitutionFree !== undefined;
    if (normalizedSportCode === null) {
      // 관리자가 명시적으로 출전 인원/교체 정책을 지정했는데 종목이 카탈로그에 없다면
      // 진짜 오류다 — normalizeCompetitionSportCode()의 표준 에러
      // (MISSING_SPORT/UNSUPPORTED_SPORT)를 그대로 던져서 관리자에게 이유를 보여준다.
      // 아무것도 안 줬을 때만 null로 조용히 넘어간다.
      if (anyOverrideGiven) normalizeCompetitionSportCode(sportCode);
      return null;
    }
    const resolved = await this.lineupSizeConfigResolver.resolveVersionForLineupConfig(
      user,
      normalizedSportCode,
      overrides,
    );
    return resolved.id;
  }

  /**
   * `substitutionMode`/`maxSubstitutions`를 하나만 주는 조합을 여기서 먼저 막는다 —
   * 특히 "무제한으로 바꾸면서 개수도 같이 남기는" 입력을 조용히 무시하지 않고 명시적으로
   * 거절한다(개수는 'limited'일 때만 의미가 있다). 'limited' + 개수 누락은
   * LineupSizeConfigResolver가 canonical 기본값으로 채워줄 수 있는 경우(생성 시)와
   * 못 채우는 경우(수정 시, canonical이 rolling인 종목)가 갈려서 여기서는 막지 않는다 —
   * resolveVersionForLineupConfig의 SUBSTITUTION_LIMIT_REQUIRED가 그 판단을 맡는다.
   */
  private assertSubstitutionPolicyPair(
    substitutionMode: 'limited' | 'rolling' | undefined,
    maxSubstitutions: number | null | undefined,
  ) {
    if (substitutionMode === 'rolling' && maxSubstitutions !== undefined && maxSubstitutions !== null) {
      throw new BadRequestException({
        code: 'TOURNAMENT_SUBSTITUTION_POLICY_INVALID',
        message: '무제한 교체는 허용 횟수를 함께 지정할 수 없어요.',
      });
    }
    // 'limited' + 명시적 null 은 여기서 막는다. 리졸버까지 내려가면 그 계층은 이 입력을
    // "이미 pin된 레거시 설정(개수 없는 limited)을 그대로 이어받는 중"과 구분할 수 없어
    // 통과시키고, 결과적으로 "제한형인데 상한 없음"(= 사실상 무제한)이 저장돼 관리자가
    // 건 교체 횟수 제한이 조용히 무력화된다. 의도를 아는 곳은 dto 를 보는 여기뿐이다.
    // (개수를 아예 생략한 undefined 는 그대로 리졸버로 흘린다 — 생성 시 canonical
    // 기본값으로 채워지는 정상 경로이고, 못 채우면 SUBSTITUTION_LIMIT_REQUIRED 가 난다.)
    if (substitutionMode === 'limited' && maxSubstitutions === null) {
      throw new BadRequestException({
        code: 'TOURNAMENT_SUBSTITUTION_POLICY_INVALID',
        message: '교체 횟수를 제한하려면 허용 횟수를 함께 입력해 주세요.',
      });
    }
  }

  private assertPlayerRange(min: number | undefined, max: number | undefined) {
    if (min !== undefined && max !== undefined && min > max) {
      throw new BadRequestException({
        code: 'TOURNAMENT_PLAYER_RANGE_INVALID',
        message: '최소 선수 수는 최대 선수 수보다 클 수 없어요.',
      });
    }
  }

  private assertPaidTournamentPaymentInstructions(input: {
    entryFee: number;
    bankName?: string | null;
    bankAccount?: string | null;
    bankHolder?: string | null;
  }) {
    if (input.entryFee <= 0) return;
    if (
      !input.bankName?.trim() ||
      !input.bankAccount?.trim() ||
      !input.bankHolder?.trim()
    ) {
      throw new BadRequestException({
        code: 'TOURNAMENT_PAYMENT_INSTRUCTIONS_REQUIRED',
        message: '유료 대회는 은행명, 계좌번호, 예금주를 모두 입력해야 해요.',
      });
    }
  }

  private normalizeGenderQuota(input: {
    genderCategory?: TournamentGenderCategory | null;
    genderMinMale?: number | null;
    genderMaxMale?: number | null;
    genderMinFemale?: number | null;
    genderMaxFemale?: number | null;
    maxPlayers: number;
  }) {
    if (input.genderCategory !== 'mixed') {
      return {
        genderMinMale: null,
        genderMaxMale: null,
        genderMinFemale: null,
        genderMaxFemale: null,
      };
    }

    const quota = {
      genderMinMale: input.genderMinMale ?? null,
      genderMaxMale: input.genderMaxMale ?? null,
      genderMinFemale: input.genderMinFemale ?? null,
      genderMaxFemale: input.genderMaxFemale ?? null,
    };
    const invalidRange =
      (quota.genderMinMale !== null &&
        quota.genderMaxMale !== null &&
        quota.genderMinMale > quota.genderMaxMale) ||
      (quota.genderMinFemale !== null &&
        quota.genderMaxFemale !== null &&
        quota.genderMinFemale > quota.genderMaxFemale);
    const minimumTotal = (quota.genderMinMale ?? 0) + (quota.genderMinFemale ?? 0);
    const maximumExceedsRoster =
      (quota.genderMaxMale !== null && quota.genderMaxMale > input.maxPlayers) ||
      (quota.genderMaxFemale !== null && quota.genderMaxFemale > input.maxPlayers);

    if (invalidRange || minimumTotal > input.maxPlayers || maximumExceedsRoster) {
      throw new BadRequestException({
        code: 'TOURNAMENT_GENDER_QUOTA_CONFIG_INVALID',
        message: invalidRange
          ? '성별 최소 인원은 최대 인원보다 클 수 없어요.'
          : maximumExceedsRoster
            ? '성별 최대 인원은 대회 최대 선수 수를 넘을 수 없어요.'
            : '성별 최소 인원 합이 대회 최대 선수 수를 넘을 수 없어요.',
      });
    }

    return quota;
  }

  /**
   * 명단 제출 마감은 신청 마감보다 앞설 수 없다 — 앞서면 신청을 받는 중에 명단이 먼저 닫혀
   * 늦게 확정된 팀은 명단을 한 번도 못 낸다. 둘 중 하나가 비면 보지 않는다(명단 마감 없음 = 마감 없이 수정).
   */
  private assertRosterDeadlineOrder(registrationDeadline: Date | null, rosterDeadline: Date | null) {
    if (!registrationDeadline || !rosterDeadline) return;
    if (rosterDeadline.getTime() < registrationDeadline.getTime()) {
      throw new BadRequestException({
        code: 'ROSTER_DEADLINE_BEFORE_REGISTRATION_DEADLINE',
        message: '명단 제출 마감은 신청 마감과 같거나 그 뒤여야 해요.',
      });
    }
  }

  private assertScheduleRange(start: Date | null, end: Date | null) {
    if (!end) return;
    if (!start || end.getTime() < start.getTime()) {
      throw new BadRequestException({
        code: 'TOURNAMENT_SCHEDULE_RANGE_INVALID',
        message: '대회 종료 일시는 시작 일시 이후여야 해요.',
      });
    }
  }

  private serialize(
    row: V1Tournament,
    registrationCount: number,
    operationCounts?: { registrations: number; fixtures: number; announcements: number },
    lineup?: {
      pinned: {
        maxPlayers: number;
        minPlayers: number;
        substitutionMode: 'limited' | 'rolling';
        maxSubstitutions: number | null;
        maxSubstitutionWindows?: number;
        halftimeSubstitutionFree?: true;
      } | null;
      sizeOptions: number[];
      substitutionModes: ReadonlyArray<'limited' | 'rolling'>;
      sportCode?: string | null;
    },
  ) {
    return {
      id: row.id,
      kind: row.kind,
      sportId: row.sportId,
      title: row.title,
      status: row.status,
      format: row.format,
      ...(row.stagePlan ? { stagePlan: stagePlanDefinition(row.stagePlan as unknown as StoredStagePlan), stagePlanRevision: row.stagePlanRevision } : {}),
      sixTeamBracket: row.sixTeamBracket,
      sixTeamMode: row.sixTeamMode,
      tieBreakOrder: resolveTieBreakOrder(row.tieBreakOrder),
      sixTeamDirectFinalOrder: resolveSixTeamDirectFinalOrder(row.sixTeamDirectFinalOrder),
      registrationDeadlineAt: row.registrationDeadlineAt?.toISOString() ?? null,
      rosterDeadlineAt: row.rosterDeadlineAt?.toISOString() ?? null,
      bracketPublishedAt: row.bracketPublishedAt?.toISOString() ?? null,
      bracketPublishScheduledAt: row.bracketPublishScheduledAt?.toISOString() ?? null,
      scheduledAt: row.scheduledAt?.toISOString() ?? null,
      scheduledEndAt: row.scheduledEndAt?.toISOString() ?? null,
      venue: row.venue,
      venueAddress: row.venueAddress,
      venueProvider: row.venueProvider,
      venueProviderId: row.venueProviderId,
      parkingInfo: row.parkingInfo,
      latitude: row.latitude,
      longitude: row.longitude,
      coverImageUrl: row.coverImageUrl,
      listImageUrl: row.listImageUrl,
      showDetailImage: row.showDetailImage,
      teamCount: row.teamCount,
      minPlayers: row.minPlayers,
      maxPlayers: row.maxPlayers,
      minMatchesPerTeam: row.minMatchesPerTeam,
      // "출전 인원"(라인업 상한) — 위 minPlayers/maxPlayers("등록" 로스터 크기)와는 다른
      // 값이다. competitionConfigVersionId는 목록/생성 응답에도 항상 있는 스칼라라 비용
      // 없이 노출한다. lineupMaxPlayers/lineupMinPlayers와 교체 설정은 pinned config 조인이
      // 필요해 상세 및 생성 응답에서만 채우고, 그 외 응답은 null/[]로 둔다.
      competitionConfigVersionId: row.competitionConfigVersionId,
      // 상세·생성 응답에서만 채운다 — 축구는 팀 파울 설정을 숨긴다.
      sportCode: lineup?.sportCode ?? null,
      // 공개 여부 — false 면 일반 사용자 화면에서 숨겨져 있다(관리 화면의 공개 설정이 읽는다).
      isPublic: row.isPublic,
      lineupMaxPlayers: lineup?.pinned?.maxPlayers ?? null,
      lineupMinPlayers: lineup?.pinned?.minPlayers ?? null,
      lineupSizeOptions: lineup?.sizeOptions ?? [],
      // "교체 방식/횟수" — 위 lineupMaxPlayers와 같은 V1CompetitionConfigVersion.lineup에
      // 함께 저장되지만 다른 관심사(경기 중 후보→주전 교체를 몇 번까지 허용할지)다.
      // pin된 값이 없으면(미지원 종목/레거시 대회) 둘 다 null.
      substitutionMode: lineup?.pinned?.substitutionMode ?? null,
      // 대회 중에 바꾼 공통 규칙이 있으면 경기 설정 버전의 값보다 앞선다.
      ...(parseSubstitutionRules(row.substitutionRules).default ?? {
        maxSubstitutions: lineup?.pinned?.maxSubstitutions ?? null,
        maxSubstitutionWindows: lineup?.pinned?.maxSubstitutionWindows ?? null,
        halftimeSubstitutionFree: lineup?.pinned?.halftimeSubstitutionFree ?? false,
      }),
      substitutionStageRules: {
        group: parseSubstitutionRules(row.substitutionRules).group ?? null,
        knockout: parseSubstitutionRules(row.substitutionRules).knockout ?? null,
      },
      substitutionModeOptions: lineup?.substitutionModes ?? [],
      genderCategory: row.genderCategory,
      genderMinMale: row.genderMinMale,
      genderMaxMale: row.genderMaxMale,
      genderMinFemale: row.genderMinFemale,
      genderMaxFemale: row.genderMaxFemale,
      entryFee: row.entryFee,
      bankName: row.bankName,
      bankAccount: row.bankAccount,
      bankHolder: row.bankHolder,
      yellowAccumulationLimit: row.yellowAccumulationLimit,
      redCardSuspensionMatches: row.redCardSuspensionMatches,
      // null = 기본값(5개). 화면이 "기본 5개"와 직접 입력한 값을 구분해 보여 줄 수 있게 그대로 내린다.
      teamFoulThreshold: row.teamFoulThreshold,
      showTeamFouls: row.showTeamFouls,
      scoreboardDisplayOptions: normalizeScoreboardDisplayOptions(row.scoreboardDisplayOptions),
      rulesText: row.rulesText,
      refundPolicyText: row.refundPolicyText,
      prizePool: row.prizePool,
      prizeSummary: row.prizeSummary,
      finalRankingLimit: row.finalRankingLimit,
      prizeBreakdown: row.prizeBreakdown,
      promoHomeEnabled: row.promoHomeEnabled,
      promoHomeTitle: row.promoHomeTitle,
      promoHomeSubtitle: row.promoHomeSubtitle,
      promoHomeImageUrl: row.promoHomeImageUrl,
      promoHomeBadgeText: row.promoHomeBadgeText,
      promoHomeDateText: row.promoHomeDateText,
      promoHomeTeamsText: row.promoHomeTeamsText,
      promoHomeLocationText: row.promoHomeLocationText,
      promoHomePrizeText: row.promoHomePrizeText,
      promoHomePriority: row.promoHomePriority,
      promoListEnabled: row.promoListEnabled,
      promoListTitle: row.promoListTitle,
      promoListSubtitle: row.promoListSubtitle,
      promoListImageUrl: row.promoListImageUrl,
      promoListBadgeText: row.promoListBadgeText,
      promoListDateText: row.promoListDateText,
      promoListTeamsText: row.promoListTeamsText,
      promoListLocationText: row.promoListLocationText,
      promoListPrizeText: row.promoListPrizeText,
      promoListPriority: row.promoListPriority,
      registrationCount,
      ...(operationCounts ? { operationCounts } : {}),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
