import { assertLeagueRosterRange, getLeagueSettings, updateLeagueSettings } from './league-settings';
import { linkNextSeason, listNextSeasonCandidates, unlinkNextSeason } from './league-season-link-admin';
import { UpdateLeagueSettingsDto } from './dto/league-settings.dto';
import { countPendingCapacityReservations } from '../tournaments/registration-capacity';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, V1GameSideKey, type V1TournamentStatus } from '@prisma/client';
import { AdminContextService, type V1ActiveAdmin } from '../common/admin-context.service';
import { GamesService } from '../games/games.service';
import { isUnfilledSlotFixture } from '../common/competition/unfilled-slot-gate';
import { promoteLeagueWhenSlotsFilledInTx } from './league-slot-status';
import { releaseSlotsForRegistrationInTx } from '../tournaments/slots/tournament-slot.service';
import { PrismaService } from '../prisma/prisma.service';
import { V1AuthUser } from '../auth/v1-auth-user';
import { NotificationsService } from '../notifications/notifications.service';
import { leagueCompetitionConfig } from './league-competition-config';
import {
  cascadeCancelTeamMatchSchedulesBatchInTx,
  cascadeCancelTeamMatchSchedulesInTx,
  syncTeamMatchScheduleInTx,
} from '../team-schedules/team-schedules.service';
import { upsertSchedule } from '../tournaments/tournament-match-update';
import { scheduleLeagueResultEntryReminder } from '../jobs/league-reminders/league-result-entry-reminder.service';
import { countLeagueActiveRegistrations, countLeagueConfirmedApplications } from './league-active-registration';
import { LeagueCompletionProjectionService } from './league-completion-projection.service';
import {
  STATUS_BY_LEAGUE_STATE,
  leagueMirrorCreateData,
  toMirrorSource,
} from '../tournaments/league-competition-mirror';
import { defaultFixtureEndAt, regulationMinutesForConfigVersion } from '../tournaments/competition-config/fixture-end-at';
import { buildOddTeamCountWarning, checkLeagueTeamRemovalAllowed } from './league-lifecycle-rules';
import {
  createLeagueRosterRegistration,
  findLeagueAdmissionBlocker,
  leagueAdmissionBlockerCode,
  leagueAdmissionBlockerMessage,
} from './league-team-admission';
import { TOURNAMENT_VENUE_SELECT, tournamentVenueSnapshot } from '../places/tournament-venue';
import { tierLabel } from './league-tier-label';
import { resolveResultStage } from './league-result-stage';
import { resolveIsForfeit } from './league-match-forfeit.service';
import { FixtureScheduleTemplate, FixtureTimingOptions, generateRoundRobinFixtures, matchdayCountOf, resolveFixtureStartAt, resolveFixtureTimeSlots, RoundRobinFixture } from './round-robin-schedule';
import { createLeagueMirrorWithRosterSchedule } from '../jobs/league-roster/league-roster-autoconfirm.service';
import {
  createLeagueFixture,
  LEAGUE_APPLICATION_MESSAGE,
  leagueFixtureTitle,
  leagueFixtureTitles,
  leagueFixtureWeeks,
  leagueTemplateTbdTitles,
  loadLeagueFixtureConfig,
  loadLeagueTeamRosters,
  nextOrderInCalendarWeek,
  syncLeagueFixtureWeekTitles,
  type LeagueFixtureTeam,
  type PreloadedLeagueFixtureConfig,
} from './league-fixture-creation';
import { resolveLeagueFixtureDates } from './league-fixture-dates';
import { resolveLeagueWeekNumbers } from './league-week-number';
import { assertNextSeasonSourceInTx, findNextSeasonLeague, readLeagueConversion } from './league-season-link';
import { copyPreviousSeasonRoster } from './league-roster-autofill';
import { loadFirstGamePlayerNotices } from './league-fixture-scheduled-notice';
import {
  AddLeagueTeamDto,
  AddPreviousSeasonTeamsDto,
  LinkNextSeasonDto,
  ApplyLeagueTemplateDto,
  PreviewLeagueTemplateDto,
  LeagueFixtureScheduleDto,
  CancelLeagueFixtureDto,
  ChangeLeagueStateDto,
  CreateLeagueMatchDto,
  CreateManualLeagueFixtureDto,
  DeleteLeagueFixtureDto,
  GenerateLeagueFixturesDto,
  RegenerateLeagueFixturesDto,
  OpenLeagueRegistrationDto,
  RevertLeagueCompletionDto,
  CompleteLeagueDto,
  HoldLeagueDto,
  ResumeLeagueDto,
  UpdateLeagueDisciplineDto,
  UpdateLeagueFixtureDto,
  UpdateLeagueVisibilityDto,
} from './dto/league-match.dto';
import { LEAGUE_TIE_BREAK_ORDER } from './league-tie-break';
import { PLACE_SELECT } from '../places/place-select';
import { rejectPartialPlaceUpdate, toPlaceColumns, toPlaceView, type PlaceSnapshot, type PlaceView } from '../places/place-snapshot';
import { DEFAULT_FIXTURE_PLACE_NAME, resolveLeagueFixturePlace, type LeagueFixturePlaceInput } from './league-fixture-place';
import { assertFieldPlaceInput, registerCompetitionPlace, resolveCompetitionFieldPlace } from '../places/competition-field-place';
import { findTournamentOnSurface } from '../tournaments/tournament-surface-lookup';
import {
  assertLeagueFixtureGenerationAllowedInTx,
  assertLeagueNotEndedInTx,
  assertLeagueNotEndedUnderShareLockInTx,
} from './league-fixture-generation-guard';
import { LEAGUE_STATE_BY_STATUS, isCompleteLeagueMirror } from '../tournaments/league-competition-mirror';
import { randomUUID } from 'node:crypto';
import { assignLeagueFixtureSideInTx } from './league-fixture-side-assignment';
import { lockCompetitionForBracketMutationInTx } from '../tournaments/slots/competition-bracket-lock';
import { buildLeagueTemplatePreview, type LeagueTemplatePreview } from './league-template-preview';
import {
  LEAGUE_TEMPLATE_MAX_FIXTURES,
  type LeagueTemplatePlan,
  type LeagueTemplateTiming,
  planLeagueTemplate,
  resolveTemplateSlots,
  templateMatchdayCount,
} from './league-template-plan';
import { LeagueStateValue } from './league-state';
import { LEAGUE_LIST_STATUS_FILTERS, leagueListStatusKey, type LeagueListStatusFilter } from './league-list-status';
import { isRegistrationWindowOpen } from '../tournaments/registration-window';
import { competitionTeamTargets, enqueueRosterResync } from '../games/roster/roster-resync-events';
import { adminBracketSlotInclude, serializeAdminBracketGame, serializeAdminBracketSlot } from '../tournaments/slots/admin-bracket-view';

// 그룹 B 감사 결함 1: 팀 제외로 인한 대진 취소는 운영자 개별 사유가 아니라 시스템이
// 판단한 부수효과다 — cancelFixture(운영자 사유 필수)와 구분되는 고정 사유 문자열.
const TEAM_REMOVAL_CANCEL_REASON = '리그 참가팀에서 제외돼 자동으로 취소했어요.';
const TEMPLATE_REPLACE_CANCEL_REASON = '대진 템플릿으로 다시 만들면서 취소했어요.';
const RESET_FIXTURES_CANCEL_REASON = '운영자가 리그 일정을 초기화하면서 취소했어요.';
/** '접수 시작하기'를 누를 수 있는 시작 전 상태 — 초안·접수 중(마감만 변경)·마감. */
const LEAGUE_REGISTRATION_OPENABLE_STATUSES: readonly V1TournamentStatus[] = ['draft', 'open', 'closed'];


/**
 * 매치데이 시작 시각을 감사 로그용 **KST 날짜·시각**으로 되돌린다.
 *
 * 이 파일은 이미 "감사 로그는 요청 원문이 아니라 실제 결과와 일치해야 한다" 를 지키고
 * 있다(`placeName`·`timing` 이 폴백·기본값까지 채운 값을 남긴다). `schedule` 만 `dto` 원문을
 * 그대로 남기고 있었다 — 중복 제거·정렬·필요 개수만 자르기를 거친 **실제로 쓰인 날짜**와
 * 다를 수 있다(Copilot 리뷰 지적). 운영자가 7개를 고르고 3개만 쓰였을 때 로그만 보면
 * 어느 3개인지 알 수 없다.
 */
function toKstScheduleLog(startAts: readonly Date[]): { dates: string[]; time: string } | null {
  if (startAts.length === 0) return null;
  const parts = (at: Date) =>
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Seoul',
      dateStyle: 'short',
      timeStyle: 'short',
    })
      .format(at)
      .split(' ');
  return { dates: startAts.map((at) => parts(at)[0]), time: parts(startAts[0])[1] };
}

/**
 * 날짜를 고르지 않은 리그의 **기본 매치데이 리듬**: 시작일부터 매주 한 매치데이.
 *
 * Task 164 BE-2 이전엔 `resolveFixtureTimeSlots` 가 이 기본값을 스스로 갖고 있었다.
 * 이제 그 함수는 받은 시각만 쓰므로, "timing 은 주고 날짜는 안 주는" 정상 입력에서
 * 호출자가 이 리듬을 만들어 넘긴다.
 */
function weeklyMatchdayStartAts(leagueStartsOn: Date, matchdayCount: number): Date[] {
  return Array.from({ length: matchdayCount }, (_, index) => resolveFixtureStartAt(leagueStartsOn, index + 1));
}

/** fixtureCount를 생략하면 전체 대진을 유지한다. Array#slice(0, undefined)는 빈 배열이다. */
function limitLeagueFixtures(fixtures: RoundRobinFixture[], fixtureCount: number | undefined): RoundRobinFixture[] {
  return fixtureCount === undefined ? fixtures : fixtures.slice(0, fixtureCount);
}

// 총 라운드 상한. timing 없던 시절의 사실상 상한(weeksCount
// Max 52)의 2배 — 대형 리그의 트랜잭션(팀 수 × 라운드 수만큼 팀매치·게임·참가자 행 생성,
// timeout 120초)이 감당 가능한 범위로 묶는다. 52주 × 2경기까지는 허용, 그 이상은 422.
const MAX_TOTAL_ROUNDS = 104;

@Injectable()
export class LeagueMatchAdminService {
  private readonly logger = new Logger(LeagueMatchAdminService.name);

  // game-result-official-projection.service.ts와 동일한 관례 — 이 프로젝터는 DI 상태가
  // 없고 tx만 받으므로 provider로 등록하지 않고 직접 인스턴스화한다.
  private readonly leagueCompletion = new LeagueCompletionProjectionService();

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly games: GamesService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(user: V1AuthUser, dto: CreateLeagueMatchDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const startsOn = new Date(dto.startsOn);
    const endsOn = new Date(dto.endsOn);
    if (endsOn.getTime() < startsOn.getTime()) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_PERIOD_INVALID',
        message: '종료일은 시작일보다 빠를 수 없어요.',
      });
    }
    assertLeagueRosterRange(dto.minPlayers, dto.maxPlayers);
    // 팀은 비워 두고 참가 신청으로만 모아도 된다(2026-10-27). 대진은 2팀 이상일 때 대진 생성이 만든다.
    const uniqueTeamIds = [...new Set(dto.teamIds)];
    const registrationDeadlineAt = dto.registrationDeadlineAt ? new Date(dto.registrationDeadlineAt) : null;
    if (registrationDeadlineAt !== null && registrationDeadlineAt.getTime() <= Date.now()) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_REGISTRATION_DEADLINE_PAST',
        message: '신청 마감은 지금보다 뒤여야 해요.',
      });
    }
    if (dto.entryFee !== undefined && dto.entryFee > 0 && (!dto.bankName || !dto.bankAccount || !dto.bankHolder)) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_PAYMENT_INSTRUCTIONS_REQUIRED',
        message: '유료 리그는 은행명, 계좌번호, 예금주를 모두 입력해야 해요.',
      });
    }
    if (dto.maxTeams != null && dto.maxTeams < uniqueTeamIds.length) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_CAPACITY_BELOW_TEAM_COUNT',
        message: `참가팀 정원은 선택한 팀 수(${uniqueTeamIds.length}팀) 이상이어야 해요.`,
      });
    }
    const teams = await this.prisma.v1Team.findMany({
      where: { id: { in: uniqueTeamIds }, status: 'active', deletedAt: null },
      select: { id: true, sportId: true },
    });
    if (teams.length !== uniqueTeamIds.length || teams.some((team) => team.sportId !== dto.sportId)) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_TEAM_INVALID',
        message: '리그 종목과 일치하는 활성 팀만 등록할 수 있어요.',
      });
    }
    // 팀매치 생성과 같은 조건(활성 + level 2 시·군·구)으로 regionId를 사전 검증한다 —
    // 검증 없이 진행하면 FK 위반(P2003)이 500으로 새어 나간다.
    const region = await this.prisma.v1Region.findFirst({
      where: { id: dto.regionId, isActive: true, level: 2 },
      select: { id: true },
    });
    if (region === null) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_REGION_INVALID',
        message: '활성화된 시·군·구 지역만 선택할 수 있어요.',
      });
    }

    const league = await this.prisma.$transaction(async (tx) => {
      // 다음 시즌 잇기 — 지난 리그를 먼저 잠그고 판정한다(리그 체계 전환과 둘 중 하나만, `league-season-link.ts`).
      if (dto.previousLeagueId !== undefined) {
        await assertNextSeasonSourceInTx(tx, { previousLeagueId: dto.previousLeagueId, sportId: dto.sportId });
      }
      // BE-5 drop: 통합 축이 **정본**이다. 예전에는 `V1League` 를 만들고 거울을 함께 썼는데
      // (dual-write), 그 테이블이 사라지면서 여기가 곧 리그 생성 자체가 됐다. 매핑은 여전히
      // `leagueMirrorCreateData` 한 곳만 안다 — 값 만드는 규칙을 두 벌로 두지 않는다.
      const sport = await tx.v1Sport.findUniqueOrThrow({
        where: { id: dto.sportId },
        select: { code: true },
      });
      const leagueId = randomUUID();
      const createdAt = new Date();
      const created = {
        id: leagueId,
        title: dto.title,
        sportId: dto.sportId,
        regionId: dto.regionId,
        state: LeagueStateValue.draft,
        startsOn,
        endsOn,
        seriesId: null,
        tier: null,
        seasonNo: null,
        sportCode: sport.code,
        createdAt,
      };
      // 생성과 **D10 예약을 한 진입점**에서 한다(#1003). 예약을 호출부마다 흩어 두면 새
      // 경로가 생길 때마다 빠뜨린다 — 실제로 시즌 쪽 두 곳이 빠져 있었다.
      await createLeagueMirrorWithRosterSchedule(
        tx,
        {
          ...leagueMirrorCreateData(created),
          createdByAdminUserId: admin.id,
          // 생략한 값은 leagueMirrorCreateData 의 리그 기본값(제한 없음)을 따른다.
          ...(dto.minPlayers !== undefined ? { minPlayers: dto.minPlayers } : {}),
          ...(dto.maxPlayers !== undefined ? { maxPlayers: dto.maxPlayers } : {}),
          ...(dto.maxTeams !== undefined ? { maxTeams: dto.maxTeams } : {}),
          ...(dto.plannedFixtureCount !== undefined ? { plannedFixtureCount: dto.plannedFixtureCount } : {}),
          ...(dto.genderCategory !== undefined ? { genderCategory: dto.genderCategory } : {}),
          // 팀 파울 경고 기준 — 생략·null 이면 컬럼을 비워 둔다(= 기본값 5개).
          ...(dto.teamFoulThreshold != null ? { teamFoulThreshold: dto.teamFoulThreshold } : {}),
          ...(dto.showTeamFouls !== undefined ? { showTeamFouls: dto.showTeamFouls } : {}),
          ...(dto.previousLeagueId !== undefined ? { previousLeagueId: dto.previousLeagueId } : {}),
          registrationDeadlineAt,
          // 참가비를 보냈으면 확정한 것이다(0원 = 무료 확정). 안 보냈으면 미설정으로 남겨 신청 관리가 확인을 받는다.
          ...(dto.entryFee !== undefined
            ? {
                entryFee: dto.entryFee,
                entryFeeConfiguredAt: createdAt,
                ...(dto.entryFee > 0 ? { bankName: dto.bankName, bankAccount: dto.bankAccount, bankHolder: dto.bankHolder } : {}),
              }
            : {}),
        },
        { leagueId: created.id, startsOn },
      );
      // 로스터와 짝이 되는 confirmed 등록 — **거울 create 뒤여야 한다**(등록의
      // tournamentId 가 거울 행을 가리킨다). 리그를 만들 때 함께 넣은 팀도 로스터에
      // 들어가므로 여기가 다섯 번째 경로다(addTeam·시드·승계·신청 확정과 같은 불변식).
      for (const teamId of uniqueTeamIds) {
        await createLeagueRosterRegistration(tx, { leagueId: created.id, teamId, entrySource: 'seeded' });
      }
      // D10(Task 164 BE-4b): 시즌 시작 24h 전 리마인더 + 시작 시각 자동 확정을 **여기서**
      // 예약한다. v1 스택엔 cron 데코레이터가 없고 아웃박스에 미래 시각으로 넣는 것이
      // 관용구다(`league-result-entry-reminder` 선례). "대진 생성 전에 돌아야 한다" 는
      // 제약은 잡이 "대진이 이미 있으면 skip" 을 스스로 판정해 지킨다.
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.create',
          targetType: 'league_match',
          targetId: created.id,
          afterJson: {
            title: created.title,
            teamIds: uniqueTeamIds,
            registrationDeadlineAt: registrationDeadlineAt?.toISOString() ?? null,
            ...(dto.entryFee !== undefined ? { entryFee: dto.entryFee } : {}),
            ...(dto.genderCategory !== undefined ? { genderCategory: dto.genderCategory } : {}),
            ...(dto.previousLeagueId !== undefined ? { previousLeagueId: dto.previousLeagueId } : {}),
          },
        },
        tx,
      );
      return created;
    }).catch((error: unknown) => {
      // 같은 지난 리그에 다음 시즌을 동시에 둘 만들면 유니크 인덱스가 늦은 쪽을 막는다 — 500 대신 판정과 같은 409.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
        && JSON.stringify(error.meta?.target ?? '').includes('previous_league')) {
        throw new ConflictException({ code: 'LEAGUE_NEXT_SEASON_EXISTS', message: '이미 다음 시즌이 이어진 리그예요.' });
      }
      throw error;
    });
    return { leagueId: league.id, title: league.title, state: league.state };
  }

  /**
   * seriesId: 체계 id 로 소속 리그만, 'independent' 로 무소속(단발) 리그만 필터한다.
   * 리그 허브(B안, 2026-08-25)의 체계 칩 필터가 쓰는 파라미터 — 없으면 전체.
   */
  async list(
    user: V1AuthUser,
    seriesId?: string,
    visibility?: 'public' | 'hidden',
    filters: { q?: string; status?: LeagueListStatusFilter; limit?: number } = {},
  ) {
    await this.adminContext.getActiveAdmin(user.id);
    const q = filters.q?.trim();
    // DTO 검증이 /i 라 'INDEPENDENT'·대문자 uuid 도 통과한다 — 소문자로 정규화해야
    // 리터럴 비교와 (소문자로 저장되는) uuid 매칭이 어긋나지 않는다.
    const normalized = seriesId?.toLowerCase();
    const seriesFilter =
      normalized === 'independent' ? { seriesId: null } : normalized ? { seriesId: normalized } : {};
    const rows = await this.prisma.v1Tournament.findMany({
      where: {
        kind: 'regular_league',
        deletedAt: null,
        ...seriesFilter,
        ...(visibility ? { isPublic: visibility === 'public' } : {}),
        // 리그 이름 또는 소속 체계 이름. 상태는 칩 숫자를 위해 DB 가 아니라 아래에서 메모리로 거른다.
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: 'insensitive' as const } },
                { series: { title: { contains: q, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        isPublic: true,
        status: true,
        registrationDeadlineAt: true,
        scheduledAt: true,
        scheduledEndAt: true,
        // 목록에 싣지는 않지만 `isCompleteLeagueMirror` 가 본다 — 지역이 빈 거울은 깨진 것이다.
        regionId: true,
        seriesId: true,
        tier: true,
        seasonNo: true,
        // 로스터 = confirmed 등록. 신청만 들어온 팀은 참가팀 수에 넣지 않는다 — 예전
        // `_count.teams` 가 세던 `V1LeagueTeam` 이 정확히 그 집합이다.
        _count: { select: { registrations: { where: { status: 'confirmed' } } } },
        series: { select: { title: true } },
      },
    });
    // 깨진 거울(일정·지역이 빈 행)은 **끊지 않고 제외한다** — 목록 하나 때문에 전체가 500 이
    // 되면 운영자가 다른 리그도 못 본다. 대신 몇 건을 뺐는지 로그로 남긴다(조용히 사라지면
    // 아무도 모른다). 단건 조회는 그대로 `LEAGUE_MIRROR_MISSING` 으로 끊는다.
    const listable = rows.filter(isCompleteLeagueMirror);
    if (listable.length !== rows.length) {
      this.logger.warn(
        `league list: 통합 축 일정·지역이 빈 리그 ${rows.length - listable.length}건을 목록에서 제외했다 ` +
          `(ids: ${rows.filter((row) => !isCompleteLeagueMirror(row)).map((row) => row.id).join(', ')})`,
      );
    }
    // 상태 칩 숫자: 검색어·공개 여부·체계 조건은 적용하고 상태 선택만 뺀 집계(회원·대회 목록과 같다).
    // 목록은 페이지로 나누지 않으므로 같은 행 집합에서 메모리로 센다 — 깨진 거울을 뺀 `listable` 기준이라
    // 칩 숫자와 표 행 수가 어긋나지 않는다.
    const byStatus = Object.fromEntries(LEAGUE_LIST_STATUS_FILTERS.map((key) => [key, 0])) as Record<LeagueListStatusFilter, number>;
    for (const row of listable) byStatus[leagueListStatusKey(row.status)] += 1;
    const visible = filters.status
      ? listable.filter((row) => leagueListStatusKey(row.status) === filters.status)
      : listable;
    const limited = filters.limit !== undefined ? visible.slice(0, filters.limit) : visible;
    // 대진 수는 따로 센다. `V1TeamMatch.leagueId` 는 아직 레거시 테이블을 가리켜
    // (`V1Tournament` 쪽 relation 이 없다) `_count` 로 함께 셀 수 없다 — 그 FK 재타깃은
    // BE-5 ④ drop 의 몫이다. id 는 두 축이 같으므로 leagueId 로 그대로 묶인다.
    const fixtureCounts = limited.length > 0
      ? await this.prisma.v1TeamMatch.groupBy({
          by: ['leagueId'],
          where: { leagueId: { in: limited.map((row) => row.id) }, deletedAt: null },
          _count: { _all: true },
        })
      : [];
    const fixtureCountByLeagueId = new Map(
      fixtureCounts.map((row) => [row.leagueId, row._count._all]),
    );
    return {
      summary: { total: listable.length, byStatus },
      items: limited.map((row) => ({
        leagueId: row.id,
        title: row.title,
        isPublic: row.isPublic,
        state: LEAGUE_STATE_BY_STATUS[row.status],
        lifecycleStatus: row.status,
        registrationOpen: isRegistrationWindowOpen(row.status, row.registrationDeadlineAt),
        teamCount: row._count.registrations,
        fixtureCount: fixtureCountByLeagueId.get(row.id) ?? 0,
        startsOn: row.scheduledAt,
        endsOn: row.scheduledEndAt,
        seriesId: row.seriesId,
        seriesTitle: row.series?.title ?? null,
        // 단발 리그는 tier 가 null — "1부" 뱃지가 잘못 붙지 않도록 라벨도 null 로 내린다.
        tierLabel: row.tier === null ? null : tierLabel(row.tier),
        seasonNo: row.seasonNo,
      })),
    };
  }

  settings(user: V1AuthUser, id: string) {
    return getLeagueSettings(this.prisma, this.adminContext, user, id);
  }
  updateSettings(user: V1AuthUser, id: string, dto: UpdateLeagueSettingsDto) {
    return updateLeagueSettings(this.prisma, this.adminContext, user, id, dto);
  }

  /** 이 리그의 다음 시즌으로 이을 수 있는 리그 후보(2026-11-19). */
  nextSeasonCandidates(user: V1AuthUser, leagueId: string) {
    return listNextSeasonCandidates(this.prisma, this.adminContext, user, leagueId);
  }
  linkNextSeason(user: V1AuthUser, leagueId: string, dto: LinkNextSeasonDto) {
    return linkNextSeason(this.prisma, this.adminContext, user, leagueId, dto);
  }
  unlinkNextSeason(user: V1AuthUser, leagueId: string) {
    return unlinkNextSeason(this.prisma, this.adminContext, user, leagueId);
  }

  async detail(user: V1AuthUser, leagueId: string) {
    await this.adminContext.getActiveAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    const teamIds = league.teams.map((entry) => entry.teamId);
    const [
      fixtureBundle,
      slotRows,
      previousSeason,
      nextSeason,
      conversion,
      pendingPaymentCount,
      activeRegistrationCount,
      confirmedRegistrationCount,
    ] = await Promise.all([
      this.prisma.v1TeamMatch.findMany({
        where: { leagueId, deletedAt: null },
        orderBy: { startAt: 'asc' },
        select: {
          id: true,
          title: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          startAt: true,
          ...PLACE_SELECT,
          fieldId: true,
          field: { select: { name: true } },
          status: true,
          homeSlotId: true,
          awaySlotId: true,
          // 결과 진행 단계(2026-08-24). 대진 표가 지금까지 팀매치 status(matched/cancelled)만
          // 보여줘서, 운영자는 "어느 경기가 아직 결과가 없는지 / 상대팀 승인을 기다리는지"를
          // 화면에서 알 방법이 없었다. 결과 단계는 팀매치가 아니라 경기(Game) 쪽에 있다:
          // 확정본은 currentOfficialRevisionId, 진행 중인 것은 최신 리비전의 state 다.
          // 최신 1건만 가져오면 되므로 take:1 로 N+1 없이 붙인다.
          game: {
            select: {
              id: true,
              // 진행 중 여부 — 어드민 "지금 할 일" 카드가 결과 단계(resultStage)와 별개로
              // 경기가 뛰는 중인지를 알아야 한다. 결과 단계만으로는 진행 중과 시작 전이 같은 not_entered 다.
              state: true,
              version: true,
              currentOfficialRevisionId: true,
              _count: { select: { events: true } },
              currentOfficialRevision: { select: { state: true } },
              resultRevisions: {
                select: { id: true, state: true, score: true, reason: true, supersedesId: true },
                orderBy: { revision: 'desc' },
                take: 1,
              },
            },
          },
        },
      }).then(async (fixtures) => {
        // 확정 스코어는 public 쪽(league-match-public.service.ts detail)과 같은 패턴으로
        // 확정 리비전 id 를 모아 단일 IN 조회로 가져온다 — 대진 수만큼 반복 조회하지 않는다.
        const officialRevisionIds = fixtures
          .map((fixture) => fixture.game?.currentOfficialRevisionId ?? null)
          .filter((id): id is string => id !== null);
        // 대진을 아직 안 만든 리그에서만 필요하다(일괄 생성 폼의 "기본 장소" 추천용) —
        // 이미 대진이 있으면 관리자는 개별 행을 고치므로 이 쿼리를 건너뛴다.
        const [facts, recentVenues] = await Promise.all([
          officialRevisionIds.length === 0
            ? Promise.resolve([])
            : this.prisma.v1GameOfficialFact.findMany({
                where: { revisionId: { in: officialRevisionIds } },
                // 감사 L-E finding 4(2단계) — 운영자 정정 모달이 "현재 이 대진이 몰수로
                // 확정돼 있는지"를 알아야 몰수 의도를 표현하는 UI(기본값 승계)를 그릴 수
                // 있다. reason/outcomeReason은 여기서만 boolean 으로 환산하고(resolveIsForfeit),
                // 원문 reason은 응답에 절대 싣지 않는다(운영자가 쓴 자유 텍스트라도 다른
                // 대진의 몰수 사유가 이 화면에 노출되는 건 별개 문제).
                select: {
                  gameId: true,
                  homeScore: true,
                  awayScore: true,
                  resultRevision: { select: { reason: true, outcomeReason: true } },
                },
              }),
          fixtures.length === 0 ? this.loadRecentVenues(teamIds) : Promise.resolve([]),
        ]);
        return { fixtures, facts, recentVenues };
      }),
      this.prisma.v1TournamentSlot.findMany({
        where: { tournamentId: leagueId },
        orderBy: [{ position: 'asc' }],
        include: adminBracketSlotInclude,
      }),
      // 독립 리그 이어가기(2026-11-03) — 사후 메뉴가 '다음 시즌 만들기'와 '리그 체계로 전환' 중 하나만 보이고,
      // 참가팀 관리가 지난 시즌 팀을 불러온다.
      league.previousLeagueId === null
        ? Promise.resolve(null)
        : findTournamentOnSurface(this.prisma, ['regular_league'], {
            where: { id: league.previousLeagueId, deletedAt: null },
            select: { id: true, title: true },
          }),
      findNextSeasonLeague(this.prisma, leagueId),
      readLeagueConversion(this.prisma, leagueId),
      countPendingCapacityReservations(this.prisma, leagueId),
      countLeagueActiveRegistrations(this.prisma, leagueId),
      countLeagueConfirmedApplications(this.prisma, leagueId),
    ]);
    const { fixtures, facts, recentVenues } = fixtureBundle;
    const factByGameId = new Map(facts.map((fact) => [fact.gameId, fact]));
    return {
      leagueId: league.id,
      title: league.title,
      isPublic: league.isPublic,
      seriesId: league.seriesId,
      previousSeason: previousSeason === null ? null : { leagueId: previousSeason.id, title: previousSeason.title },
      nextSeason: nextSeason === null ? null : { leagueId: nextSeason.id, title: nextSeason.title },
      convertedToSeries: conversion !== undefined,
      state: league.state,
      lifecycleStatus: league.lifecycleStatus,
      // **대진 일정 폼이 요일을 날짜로 전개하는 기준일이다.** BE-2 이후 서버는 요일을 모르고
      // `schedule.dates` 를 받으므로, 화면이 "리그 시작일 이후 매주 그 요일" 을 직접 펼쳐야
      // 한다 — 그 기준일이 응답에 없어서 화면은 계산할 수가 없었다(요일을 고르면 옛 형태를
      // 그대로 보내 400 이 났다). 공개 상세가 이미 같은 값을 내려주고 있었다.
      startsOn: league.startsOn,
      heldFromState: league.heldFromState,
      minPlayers: league.minPlayers,
      maxPlayers: league.maxPlayers,
      maxTeams: league.maxTeams,
      confirmedCount: league.teams.length,
      pendingPaymentCount,
      plannedFixtureCount: league.plannedFixtureCount,
      // 참가 신청 상태 — 어드민이 "지금 신청을 받는가 / 마감이 언제인가" 를 보고 신청을
      // 열 수 있어야 한다. 공개 상세와 **같은 판정 함수**를 쓴다(두 화면이 갈리면 어드민은
      // 열었다고 보는데 사용자 화면엔 입구가 없다).
      registrationDeadlineAt: league.registrationDeadlineAt?.toISOString() ?? null,
      registrationOpen: league.registrationOpen,
      // 그룹 B 감사 결함 1: 참가팀 추가 화면이 "이 리그 종목과 같은 팀만" 검색을 좁히려면
      // 종목ID가 필요하다 — 지금까지는 대진 표에서 쓸 일이 없어 응답에 없었다.
      sportId: league.sportId,
      // 징계 규정 현재 값. null = 미적용(옵트인) — 화면이 "설정 안 함" 과 "0" 을 구분해야
      // 하므로 0 으로 뭉개지 않고 그대로 내린다.
      yellowAccumulationLimit: league.yellowAccumulationLimit,
      redCardSuspensionMatches: league.redCardSuspensionMatches,
      // null = 기본값(5개). 화면이 "기본 5개"와 직접 입력한 값을 구분해 보여 줄 수 있게 그대로 내린다.
      teamFoulThreshold: league.teamFoulThreshold,
      showTeamFouls: league.showTeamFouls,
      sportCode: league.sportCode,
      coverImageUrl: league.coverImageUrl,
      listImageUrl: league.listImageUrl,
      defaultPlace: tournamentVenueSnapshot(league),
      entryFee: league.entryFee,
      entryFeeConfiguredAt: league.entryFeeConfiguredAt,
      bankName: league.bankName,
      bankAccount: league.bankAccount,
      bankHolder: league.bankHolder,
      // 화면 힌트 — 사유 필수의 최종 판정은 참가비 저장 트랜잭션의 쓰기 후 카운트가 한다.
      activeRegistrationCount,
      confirmedRegistrationCount,
      teamIds,
      recentVenues,
      slots: slotRows.map(serializeAdminBracketSlot),
      fixtures: fixtures.map((fixture) => {
        const fact = fixture.game === null ? undefined : factByGameId.get(fixture.game.id);
        return {
          teamMatchId: fixture.id,
          title: fixture.title,
          homeTeamId: fixture.hostTeamId,
          awayTeamId: fixture.approvedApplicantTeamId,
          homeSlotId: fixture.homeSlotId,
          awaySlotId: fixture.awaySlotId,
          game: fixture.game === null ? null : serializeAdminBracketGame(fixture.game),
          startAt: fixture.startAt,
          placeName: fixture.field?.name ?? fixture.placeName,
          fieldId: fixture.fieldId,
          placeAddress: fixture.placeAddress,
          place: toPlaceView(fixture),
          status: fixture.status,
          resultStage: resolveResultStage(fixture.game),
          gameState: fixture.game?.state ?? null,
          homeScore: fact?.homeScore ?? null,
          awayScore: fact?.awayScore ?? null,
          isForfeit: fact === undefined ? false : resolveIsForfeit(fact.resultRevision),
        };
      }),
    };
  }

  async updateVisibility(user: V1AuthUser, leagueId: string, dto: UpdateLeagueVisibilityDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; isPublic: boolean; status: string }>>`
        SELECT "id", "is_public" AS "isPublic", "status"::text AS "status"
        FROM "v1_tournaments"
        WHERE "id" = ${leagueId}
          AND "kind" = 'regular_league'
          AND "deleted_at" IS NULL
        FOR UPDATE
      `;
      const current = locked[0];
      if (current === undefined) {
        throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
      }

      if (current.isPublic === dto.isPublic) return { leagueId, isPublic: current.isPublic };
      // 보류 중인 리그는 숨겨 두는 게 보류의 일부다 — 공개하려면 보류부터 해제한다(해제가 공개도 되돌린다).
      if (current.status === 'on_hold' && dto.isPublic) {
        throw new ConflictException({ code: 'LEAGUE_ON_HOLD', message: '보류 중인 리그는 공개할 수 없어요. 먼저 보류를 해제해 주세요.' });
      }

      await tx.v1Tournament.update({ where: { id: leagueId }, data: { isPublic: dto.isPublic } });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.visibility',
          targetType: 'league_match',
          targetId: leagueId,
          beforeJson: { isPublic: current.isPublic },
          afterJson: { isPublic: dto.isPublic },
        },
        tx,
      );
      return { leagueId, isPublic: dto.isPublic };
    });
  }

  // generateFixtures/previewFixtures/regenerateFixtures 공용: timing DTO를 기본값 채운
  // 계산 옵션으로 정규화하고, 총 라운드 수를 확정한다.
  // 상한 검증은 형식이 아니라 도메인 규칙이므로 DTO가 아니라 여기서 소유한다.
  // 경기 시간(gameDurationMinutes)을 비우면 경기 설정의 정규 시간(연장 제외 피리어드 합계)을 쓴다 — 그것도
  // 모르면(레거시 설정) 지어내지 않고 입력을 요구한다.
  private resolveFixturePlan(
    dto: GenerateLeagueFixturesDto,
    defaultGameMinutes: number | null,
  ): { totalRounds: number; timing?: FixtureTimingOptions } {
    const gameDurationMinutes = dto.timing ? dto.timing.gameDurationMinutes ?? defaultGameMinutes : null;
    if (dto.timing && gameDurationMinutes === null) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_FIXTURE_DURATION_REQUIRED',
        message: '이 리그의 기본 경기 시간을 알 수 없어요. 경기 시간(분)을 입력해 주세요.',
      });
    }
    const timing: FixtureTimingOptions | undefined = dto.timing
      ? {
          gameDurationMinutes: gameDurationMinutes!,
          breakMinutes: dto.timing.breakMinutes ?? 0,
          gamesPerDay: dto.timing.gamesPerDay ?? undefined,
        }
      : undefined;
    const totalRounds = Math.min(dto.weeksCount, dto.roundsCount ?? Infinity);
    if (totalRounds > MAX_TOTAL_ROUNDS) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_FIXTURE_LIMIT_EXCEEDED',
        message: `라운드가 너무 많아요. 총 라운드가 ${MAX_TOTAL_ROUNDS}를 넘지 않게 줄여주세요.`,
      });
    }
    return { totalRounds, timing };
  }

  /**
   * 날짜 목록을 **매치데이 시작 시각**으로 푼다. generate·preview·regenerate 가 공유한다.
   *
   * ⚠️ 필요한 날짜 수는 **라운드 수가 아니라 매치데이 수**(`matchdayCountOf`)다. 하루 경기 수를
   * 넣으면 하루에 여러 라운드가 들어가거나 한 라운드가 이틀로 나뉜다. 라운드 수로 요구하면 멀쩡한 입력을 거부한다.
   */
  private resolveScheduleStartAts(dto: { schedule: LeagueFixtureScheduleDto }, matchdayCount: number): Date[];
  private resolveScheduleStartAts(dto: Pick<GenerateLeagueFixturesDto, 'schedule'>, matchdayCount: number): Date[] | undefined;
  private resolveScheduleStartAts(dto: Pick<GenerateLeagueFixturesDto, 'schedule'>, matchdayCount: number): Date[] | undefined {
    if (dto.schedule === undefined) {
      // 날짜를 안 고르면 **옛 기본 리듬**을 그대로 쓴다: 시작일부터 매주 한 매치데이.
      // timing 만 주고 날짜를 안 주는 것도 정상 입력이라(하루 안의 간격만 바꾸는 경우)
      // 여기서 매치데이 시작을 만들어 줘야 슬롯 계산이 계속 동작한다.
      return undefined;
    }
    const resolved = resolveLeagueFixtureDates(dto.schedule, matchdayCount, new Date());
    if (resolved.ok) return resolved.startAts;
    if (resolved.error.kind === 'invalid') {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_SCHEDULE_DATE_INVALID',
        message: '달력에 없는 날짜가 있어요.',
        details: { dates: resolved.error.dates },
      });
    }
    if (resolved.error.kind === 'past') {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_SCHEDULE_DATE_PAST',
        message: '이미 지난 날짜가 있어요.',
        details: { dates: resolved.error.dates },
      });
    }
    throw new UnprocessableEntityException({
      code: 'LEAGUE_SCHEDULE_SLOTS_INSUFFICIENT',
      message: `경기 날짜가 모자라요. ${resolved.error.required}개가 필요한데 ${resolved.error.provided}개예요.`,
      details: { required: resolved.error.required, provided: resolved.error.provided },
    });
  }

  async generateFixtures(user: V1AuthUser, leagueId: string, dto: GenerateLeagueFixturesDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    if (league.teams.length < 2) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_TEAM_INVALID',
        message: '리그에 등록된 팀이 2개 미만이에요.',
      });
    }
    const config = leagueCompetitionConfig(league);
    const teamIds = league.teams.map((entry) => entry.teamId);
    const regulation = await regulationMinutesForConfigVersion(this.prisma, config.id);
    const { totalRounds, timing } = this.resolveFixturePlan(dto, regulation);
    const schedule = limitLeagueFixtures(generateRoundRobinFixtures(teamIds, totalRounds), dto.fixtureCount);
    // 날짜 검증은 **트랜잭션 밖**에서 한다 — 도메인 거부가 락을 잡을 이유가 없다.
    const matchdayStartAts = this.resolveScheduleStartAts(dto, matchdayCountOf(schedule, timing?.gamesPerDay));

    const createdIds = await this.prisma.$transaction(async (tx) => {
      // 락은 리그의 **정본 행**(`v1_tournaments`)에 건다. 문자열 안의 테이블명은 타입 시스템이
      // 못 보므로, 저장 축을 옮길 때마다 이 raw SQL 을 함께 옮기지 않으면 두 겹으로 위험하다:
      // ① 없는 행을 겨냥하면 `SELECT ... FOR UPDATE` 가 0행이라 아무것도 잠그지 않아 동시성
      // 보호가 **조용히** 사라지고, ② 그 테이블이 사라지는 릴리스에서 relation does not exist
      // 로 깨진다. BE-5 drop 이 정확히 ②를 일으켰다 — 통합 스펙이 500 으로 잡았다.
      await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${leagueId} FOR UPDATE`;
      await assertLeagueFixtureGenerationAllowedInTx(tx, leagueId);
      const existingCount = await tx.v1TeamMatch.count({ where: { leagueId, deletedAt: null } });
      if (existingCount > 0) {
        throw new ConflictException({ code: 'LEAGUE_FIXTURES_EXIST', message: '이미 대진이 생성된 리그예요.' });
      }
      const teamsById = await loadLeagueTeamRosters(tx,league.id, teamIds);
      const { ids, place } = await this.createFixturesInTx(tx, {
        leagueId: league.id,
        leagueTitle: league.title,
        leagueStartsOn: league.startsOn,
        sportId: league.sportId,
        regionId: league.regionId,
        adminUserId: admin.userId,
        competitionConfigId: config.id,
        teamsById,
        schedule,
        matchdayStartAts,
        placeInput: dto,
        timing,
      });
      if (ids.length > 0) {
        // BE-5 drop: 통합 축이 정본이라 이 update 하나가 상태 전이 전부다(예전엔 레거시
        // 테이블을 먼저 고치고 거울을 따라 고쳤다). `updateMany` + `kind` 가드인 이유:
        //   · `upsert` 는 `where` 에 unique 필드만 받아 `kind` 를 못 건다 — 같은 id 의 **진짜
        //     대회**가 있으면 덮어쓴다. 그 위험을 지우려면 이 형태여야 한다.
        await tx.v1Tournament.updateMany({
          where: { id: league.id, kind: 'regular_league', requiresExplicitStart: false, status: { in: ['draft', 'open', 'closed'] } },
          data: { status: STATUS_BY_LEAGUE_STATE.active },
        });
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.generate_fixtures',
          targetType: 'league_match',
          targetId: leagueId,
          afterJson: {
            teamMatchIds: ids,
            weeksCount: dto.weeksCount,
            schedule: toKstScheduleLog(matchdayStartAts ?? []),
            // dto.placeName이 아니라 trim+기본값 폴백을 거쳐 실제로 저장된 placeName을 남긴다 —
            // 감사 로그가 요청 원문이 아니라 실제 결과와 일치해야 디버깅 시 혼선이 없다.
            placeName: place.name,
            // 같은 이유로 timing도 기본값(휴식 0분·팀당 1경기)까지 채워 실제 계산에 쓰인 값을
            // 남긴다. 스프레드는 Prisma InputJsonValue가 명명된 interface를 못 받아서다.
            timing: timing ? { ...timing } : null,
          },
        },
        tx,
      );
      return ids;
    }, {
      // 팀 수 × 주차 수만큼 팀매치·게임·참가자 행을 한 트랜잭션에서 만들어, 대형 리그는
      // Prisma 기본 timeout(5초)을 쉽게 넘긴다.
      // **앞단 CloudFront 오리진 응답 대기(60초)보다 낮아야 한다.** 예전 값 120초로는 운영자가 60초에
      // 504 를 받아 "실패했다"고 믿는 동안 백엔드가 계속 돌아 **그대로 커밋**했다 —
      // 그 다음 클릭은 "이미 존재" 로 막히고 조가 잠긴다(대회 레인이 같은 이유로 이미
      // 45+5 로 내렸다: tournaments/league-fixture-generator.service.ts 의
      // TRANSACTION_TIMEOUT_MS 주석, docs/ops/origin-response-timeout.md).
      // 45초 + maxWait 5초 = 최악 50초라 60초 안에서 끝나고, 만료되면 열려 있던 쓰기는
      // 전부 롤백돼 운영자가 받는 실패가 실제 실패와 일치한다.
      timeout: 45_000,
      maxWait: 5_000,
    });

    // 리그 감사 그룹 A / R2: 대진 배정 알림 — 트랜잭션 커밋 후, 대진(수십 건)이 아니라
    // 팀 단위로 한 번씩만 보낸다. 근거는 notifyFixturesScheduled의 doc comment 참고.
    if (createdIds.length > 0) this.notifyFixturesScheduled(leagueId, league.title, schedule, createdIds);

    // 그룹 B 감사 결함 2: 홀수 팀이면 매주 한 팀이 조용히 bye였다 — teamIds는 이 라운드로빈
    // 계산에 실제로 쓰인 팀 수라 여기서 판정한다(league.teams.length와 항상 같다).
    return { leagueId, createdCount: createdIds.length, teamMatchIds: createdIds, warnings: buildOddTeamCountWarning(teamIds.length) };
  }

  // R13: 참가팀 조회 — 리그 상세(detail())의 teamIds(원시 id 배열)만으로는 운영자가 팀을
  // 식별할 수 없다. 재생성 전에 "지금 이 팀들로 다시 만든다"를 확인할 수 있도록 이름·상태·
  // 로고를 붙여 돌려준다. 등록 후 비활성화/소프트삭제된 팀도 (재생성 가드 판단에 필요하므로)
  // 숨기지 않고 status로 드러낸다.
  async listTeams(user: V1AuthUser, leagueId: string) {
    await this.adminContext.getActiveAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    const teamIds = league.teams.map((entry) => entry.teamId);
    const teams = await this.prisma.v1Team.findMany({
      where: { id: { in: teamIds } },
      select: { id: true, name: true, status: true, memberCount: true, profile: { select: { logoUrl: true } } },
    });
    const teamById = new Map(teams.map((team) => [team.id, team]));
    return {
      leagueId: league.id,
      teams: league.teams.map((entry) => {
        const team = teamById.get(entry.teamId);
        return {
          teamId: entry.teamId,
          registrationId: entry.id,
          // 팀이 그 사이 소프트삭제됐으면 findMany 결과에 없다 — 운영자에게 원인을 숨기지 않는다.
          name: team?.name ?? '(삭제된 팀)',
          status: team?.status ?? null,
          memberCount: team?.memberCount ?? 0,
          logoUrl: team?.profile?.logoUrl ?? null,
        };
      }),
    };
  }

  // 그룹 B 감사 결함 1: 개설 후 참가팀 추가. create()가 강제하는 "활성 + 리그 종목 일치"
  // 규칙을 checkLeagueTeamAddAllowed()로 재사용한다. 대진이 이미 있어도 막지 않는다 —
  // V1LeagueTeam은 V1TeamMatch와 FK로 엮여 있지 않아(schema.prisma) 추가 자체는 안전하고,
  // 새 팀은 다음 regenerateFixtures 호출 때 대진에 반영된다(그때까지는 로스터에만 존재).
  // hasExistingFixtures로 그 사실을 응답에 실어 화면이 "재생성이 필요하다"를 안내하게 한다.
  async addTeam(user: V1AuthUser, leagueId: string, dto: AddLeagueTeamDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    // 판정은 `findLeagueAdmissionBlocker` 하나를 지난다 — D7 의 참가 신청 확정 훅이 같은
    // 함수를 부르기 때문이다. 여기만 따로 검사하면 확정 경로가 이 불변식들을 우회한다.
    const blocker = await findLeagueAdmissionBlocker(this.prisma, { leagueId, teamId: dto.teamId });
    if (blocker !== null) {
      throw new UnprocessableEntityException({
        code: leagueAdmissionBlockerCode(blocker),
        message: leagueAdmissionBlockerMessage(blocker),
      });
    }

    const existingFixtureCount = await this.prisma.v1TeamMatch.count({ where: { leagueId, deletedAt: null } });
    await this.prisma.$transaction(async (tx) => {
      // BE-5 drop: 로스터 = confirmed 등록 하나다. 예전엔 레거시 로스터 행을 만들고 짝이
      // 되는 등록을 함께 만들었는데, 그 테이블이 사라져 이 한 줄이 참가 그 자체가 됐다.
      await createLeagueRosterRegistration(tx, { leagueId, teamId: dto.teamId, entrySource: 'seeded' });
      await this.adminContext.logAdminAction(
        admin,
        { action: 'league_match.add_team', targetType: 'league_match', targetId: leagueId, afterJson: { teamId: dto.teamId } },
        tx,
      );
    });

    return {
      leagueId,
      teamId: dto.teamId,
      teamCount: league.teams.length + 1,
      hasExistingFixtures: existingFixtureCount > 0,
    };
  }

  /**
   * 지난 시즌 팀 한 번에 넣기(2026-11-03 사용자 선택 — 독립 리그의 다음 시즌). 이어진 지난 시즌에서 확정됐던 팀만 받는다.
   * 팀마다 `addTeam` 과 같은 판정(`findLeagueAdmissionBlocker`)과 같은 등록(`createLeagueRosterRegistration` — 정원은
   * 리그 행을 잠그고 그 안에서 본다)을 지나고, 지난 시즌 명단을 이어받는다(`copyPreviousSeasonRoster`).
   * 한 트랜잭션이라 한 팀이라도 막히면 아무 팀도 들어가지 않는다 — 어느 팀까지 들어갔는지 운영자가 맞혀 볼 일이 없다.
   */
  async addPreviousSeasonTeams(user: V1AuthUser, leagueId: string, dto: AddPreviousSeasonTeamsDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    const previousLeagueId = league.previousLeagueId;
    if (previousLeagueId === null) {
      throw new UnprocessableEntityException({ code: 'LEAGUE_PREVIOUS_SEASON_MISSING', message: '지난 시즌이 이어진 리그가 아니에요.' });
    }
    const teamIds = [...new Set(dto.teamIds)];
    const previousTeams = await this.prisma.v1TournamentRegistration.findMany({
      where: { tournamentId: previousLeagueId, status: 'confirmed', teamId: { in: teamIds } },
      select: { teamId: true, team: { select: { name: true } } },
    });
    if (previousTeams.length !== teamIds.length) {
      throw new UnprocessableEntityException({ code: 'LEAGUE_TEAM_INVALID', message: '지난 시즌에 참가하지 않은 팀이 섞여 있어요.' });
    }
    const nameByTeamId = new Map(previousTeams.map((row) => [row.teamId, row.team.name]));
    const existingFixtureCount = await this.prisma.v1TeamMatch.count({ where: { leagueId, deletedAt: null } });
    const carriedPlayerCount = await this.prisma.$transaction(async (tx) => {
      let carried = 0;
      for (const teamId of teamIds) {
        const blocker = await findLeagueAdmissionBlocker(tx, { leagueId, teamId });
        if (blocker !== null) {
          throw new UnprocessableEntityException({
            code: leagueAdmissionBlockerCode(blocker),
            message: `${nameByTeamId.get(teamId) ?? '팀'}: ${leagueAdmissionBlockerMessage(blocker)}`,
          });
        }
        await createLeagueRosterRegistration(tx, { leagueId, teamId, entrySource: 'seeded' });
        const registration = await tx.v1TournamentRegistration.findUniqueOrThrow({
          where: { tournamentId_teamId: { tournamentId: leagueId, teamId } },
          select: { id: true },
        });
        carried += (await copyPreviousSeasonRoster(tx, leagueId, { id: registration.id, teamId })).added;
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.add_previous_season_teams',
          targetType: 'league_match',
          targetId: leagueId,
          afterJson: { previousLeagueId, teamIds, carriedPlayerCount: carried },
        },
        tx,
      );
      return carried;
    }, {
      // 팀마다 리그 행 잠금 안에서 등록·명단을 쓴다 — 일괄 생성 레인과 같은 45초 + maxWait 5초(앞단 60초 안).
      timeout: 45_000,
      maxWait: 5_000,
    });
    return { leagueId, teamIds, carriedPlayerCount, hasExistingFixtures: existingFixtureCount > 0 };
  }

  // 그룹 B 감사 결함 1: 개설 후 참가팀 제거. checkLeagueTeamRemovalAllowed()의 두 게이트
  // (카디널리티, 공식 결과 존재)를 통과해야만 실행된다 — 근거는 그 함수의 doc comment 참고.
  // 통과하면 이 팀이 낀 미확정 대진을 cascadeCancelFixtureInTx로 함께 취소한다: V1LeagueTeam
  // 삭제만 하고 대진을 그대로 두면 취소되지 않은 예정 경기가 로스터 밖 팀을 상대로 남아
  // 어드민 화면에 "참가 안 하는 팀과의 예정 경기"라는 유령 데이터가 생긴다.
  async removeTeam(user: V1AuthUser, leagueId: string, teamId: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    if (!league.teams.some((entry) => entry.teamId === teamId)) {
      throw new NotFoundException({ code: 'LEAGUE_TEAM_NOT_FOUND', message: '이 리그에 참가 중인 팀이 아니에요.' });
    }
    const teamFixtures = await this.prisma.v1TeamMatch.findMany({
      where: { leagueId, deletedAt: null, OR: [{ hostTeamId: teamId }, { approvedApplicantTeamId: teamId }] },
      select: { id: true, status: true, game: { select: { currentOfficialRevisionId: true } } },
    });
    const hasOfficialResultForTeam = teamFixtures.some((fixture) => fixture.game?.currentOfficialRevisionId != null);
    const blocked = checkLeagueTeamRemovalAllowed({
      remainingTeamCount: league.teams.length - 1,
      hasOfficialResultForTeam,
    });
    if (blocked === 'TEAM_COUNT_BELOW_MINIMUM') {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_TEAM_INVALID',
        message: '리그는 서로 다른 팀 2개 이상이 필요해요.',
      });
    }
    if (blocked === 'HAS_OFFICIAL_RESULT') {
      throw new ConflictException({
        code: 'LEAGUE_TEAM_HAS_OFFICIAL_RESULTS',
        message: '이 팀은 이미 확정된 경기 결과가 있어 제외할 수 없어요.',
      });
    }

    const { cancelledFixtureCount, leagueCompleted, cancelledFixtures } = await this.prisma.$transaction(async (tx) => {
      // 위의 "2팀 이상" 판정은 트랜잭션 밖 스냅샷이라 그대로 두면 TOCTOU 다 — 3팀 리그에서
      // 두 제거 요청이 동시에 들어오면 둘 다 "빼도 2팀 남는다"를 보고 통과해, 결과적으로
      // 1팀만 남는 리그가 만들어진다. 1팀 리그는 대진 생성이 영구히 거부돼 시작도 종료도
      // 못 하는 죽은 리그가 되고, 승강 확정도 같은 이유로 422 로 막힌다.
      // 이 파일의 다른 파괴적 경로(:197 대진 생성, :523 재생성)와 동일하게 리그 행을 잠가
      // 동시 요청을 직렬화하고, 잠근 뒤의 **커밋된** 로스터로 다시 판정한다.
      await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${leagueId} FOR UPDATE`;
      // BE-5: 로스터 판정은 통합 축의 confirmed 등록으로 본다. 잠금은 위 대회 행
      // 그대로다 — 두 축을 같은 트랜잭션에서 함께 쓰므로 직렬화 대상은 바뀌지 않는다
      // (그 raw SQL 의 테이블 교체는 ④ drop 의 몫이다).
      const remainingAfterRemoval = await tx.v1TournamentRegistration.count({
        where: { tournamentId: leagueId, teamId: { not: teamId }, status: 'confirmed' },
      });
      const stillPresent = await tx.v1TournamentRegistration.count({
        where: { tournamentId: leagueId, teamId, status: 'confirmed' },
      });
      if (stillPresent === 0) {
        // 먼저 들어온 동시 요청이 이미 뺐다 — 같은 결과를 두 번 만들지 않는다.
        throw new NotFoundException({ code: 'LEAGUE_TEAM_NOT_FOUND', message: '이 리그에 참가 중인 팀이 아니에요.' });
      }
      // 감사 결함(index 84): 위의 "2팀 이상" 재검사와 똑같은 이유로, "공식 결과 존재" 게이트와
      // 취소 대상 대진 목록도 잠금 밖 스냅샷(teamFixtures/hasOfficialResultForTeam)을 그대로
      // 쓰면 TOCTOU다 — (a) 결과 확정 요청과 이 제거 요청이 동시에 들어오면 확정된 경기가
      // 게이트를 피해 취소되고, 그 경기가 순위표(cancelled 전부 제외)에서 사라져 상대팀이
      // 실제로 거둔 승리 기록까지 함께 지워진다. (b) 대진 대량 생성(같은 리그 행을 잠그고
      // 도는 트랜잭션, :197)이 이 요청보다 늦게 커밋되면, 잠금 밖에서 읽은 teamFixtures엔
      // 아직 없던 새 대진이 하나도 취소되지 않은 채 팀만 로스터에서 빠져 유령 대진이 남는다.
      // 잠금을 얻은 뒤 tx로 다시 읽어 두 값 다 커밋된 상태 기준으로 재검증한다.
      const freshTeamFixtures = await tx.v1TeamMatch.findMany({
        where: { leagueId, deletedAt: null, OR: [{ hostTeamId: teamId }, { approvedApplicantTeamId: teamId }] },
        select: {
          id: true,
          status: true,
          title: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          game: { select: { currentOfficialRevisionId: true } },
        },
      });
      const freshHasOfficialResultForTeam = freshTeamFixtures.some(
        (fixture) => fixture.game?.currentOfficialRevisionId != null,
      );
      const reChecked = checkLeagueTeamRemovalAllowed({
        remainingTeamCount: remainingAfterRemoval,
        hasOfficialResultForTeam: freshHasOfficialResultForTeam,
      });
      if (reChecked === 'TEAM_COUNT_BELOW_MINIMUM') {
        throw new UnprocessableEntityException({
          code: 'LEAGUE_TEAM_INVALID',
          message: '리그는 서로 다른 팀 2개 이상이 필요해요.',
        });
      }
      if (reChecked === 'HAS_OFFICIAL_RESULT') {
        throw new ConflictException({
          code: 'LEAGUE_TEAM_HAS_OFFICIAL_RESULTS',
          message: '이 팀은 이미 확정된 경기 결과가 있어 제외할 수 없어요.',
        });
      }

      await this.assertFixtureGamesNotInProgress(
        tx,
        freshTeamFixtures.filter((fixture) => fixture.status !== 'cancelled').map((fixture) => fixture.id),
        "이 팀의 경기가 진행 중이에요. 운영 콘솔의 '몰수·중단으로 종료'로 먼저 끝낸 뒤 제외해 주세요.",
      );

      // 이 팀이 자리에 들어 있으면: 그 자리를 쓰는 경기가 전부 시작 전일 때 경기를 취소하지 않고 자리만 비운다.
      // 시작된 경기가 있으면 헬퍼가 자리를 그대로 두고, 그 경기는 아래 루프가 기존처럼 접는다.
      const registration = await tx.v1TournamentRegistration.findFirst({
        where: { tournamentId: leagueId, teamId, status: 'confirmed' },
        select: { id: true },
      });
      if (registration !== null) {
        await releaseSlotsForRegistrationInTx(
          tx,
          { admin, adminContext: this.adminContext, games: this.games },
          registration.id,
        );
      }
      // 비운 뒤 다시 읽는다 — 비워진 경기는 더 이상 이 팀의 경기가 아니다.
      const teamFixturesToCancel = await tx.v1TeamMatch.findMany({
        where: {
          leagueId,
          status: { not: 'cancelled' },
          OR: [{ hostTeamId: teamId }, { approvedApplicantTeamId: teamId }],
        },
        select: { id: true, status: true, title: true, hostTeamId: true, approvedApplicantTeamId: true, homeSlotId: true, awaySlotId: true },
      });

      let cancelled = 0;
      // 그룹 B 감사 결함 4: 취소되는 대진마다 상대 팀(들)에게 알려야 하므로, 취소 후처리
      // (cascadeCancelFixtureInTx)와 별개로 알림 발송에 필요한 최소 필드를 tx 밖으로
      // 들고 나간다 — emitToManyDeferred는 커밋 후에 불러야 한다(notifyFixturesScheduled와
      // 동일한 관례, 이 파일 하단 주석 참고).
      const cancelledFixtures: Array<{ id: string; title: string; hostTeamId: string | null; approvedApplicantTeamId: string | null }> = [];
      for (const fixture of teamFixturesToCancel) {
        await this.cancelLeagueFixtureRowInTx(tx, fixture.id, TEAM_REMOVAL_CANCEL_REASON);
        // 자리에 연결됐는데 팀이 비어 있던 경기는 공개된 적이 없다 — 알림 대상이 아니다.
        if (!isUnfilledSlotFixture({ ...fixture, leagueId })) {
          cancelledFixtures.push({
            id: fixture.id,
            title: fixture.title,
            hostTeamId: fixture.hostTeamId,
            approvedApplicantTeamId: fixture.approvedApplicantTeamId,
          });
        }
        cancelled += 1;
      }
      // BE-5 drop: 로스터에서 뺀다 = confirmed 등록을 취소로 옮긴다. **행을 지우지 않는다**
      // — 등록에는 신청 이력(누가 언제 넣었나)이 있고, 지우면 "이 팀이 있었다는 사실" 까지
      // 사라져 취소된 대진의 근거를 설명할 수 없다. 로스터 판정은 어디서나
      // `status: 'confirmed'` 로 하므로 취소된 행은 자동으로 빠진다.
      await tx.v1TournamentRegistration.updateMany({
        where: { tournamentId: leagueId, teamId, status: 'confirmed' },
        data: { status: 'cancelled', cancelPreviousStatus: 'confirmed' },
      });
      // cancelFixture의 D-3 보강과 동일한 이유 — 이 제거로 마지막 미확정 대진이 사라지면
      // 리그가 자동 완료 조건을 충족할 수 있다.
      const completed = await this.leagueCompletion.settle(tx, leagueId, 'remaining_fixture_cancelled');
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.remove_team',
          targetType: 'league_match',
          targetId: leagueId,
          afterJson: { teamId, cancelledFixtureCount: cancelled },
        },
        tx,
      );
      return { cancelledFixtureCount: cancelled, leagueCompleted: completed, cancelledFixtures };
    });

    // 그룹 B 감사 결함 4: 제외된 팀 본인 + 상대로 배정돼 있던 팀(들) 모두에게 알린다 —
    // 이전에는 이 경로에 알림이 전혀 없어, 상대 팀은 자기 경기가 취소된 사실을 리그
    // 상세를 직접 열어보지 않는 한 알 수 없었다.
    this.notifyFixturesCancelled(leagueId, cancelledFixtures, TEAM_REMOVAL_CANCEL_REASON);

    return { leagueId, teamId, cancelledFixtureCount, leagueCompleted };
  }

  // 그룹 B 감사 결함 3: 최초 대진 생성 미리보기. DB를 바꾸지 않는다 — generateFixtures와
  // 완전히 같은 전제 검증을 돌려서(팀 2개 이상·활성 경기 설정·비활성/삭제 팀 없음) 미리보기가
  // 통과했는데 실제 생성이 실패하는 불일치가 없게 한다. regenerateFixtures 미리보기로도
  // 그대로 재사용된다(같은 스케줄 계산·같은 DTO).
  async previewFixtures(user: V1AuthUser, leagueId: string, dto: GenerateLeagueFixturesDto) {
    await this.adminContext.getActiveAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    if (league.teams.length < 2) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_TEAM_INVALID',
        message: '리그에 등록된 팀이 2개 미만이에요.',
      });
    }
    const config = leagueCompetitionConfig(league);
    const teamIds = league.teams.map((entry) => entry.teamId);
    const activeTeamCount = await this.prisma.v1Team.count({ where: { id: { in: teamIds }, status: 'active', deletedAt: null } });
    if (activeTeamCount !== teamIds.length) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_TEAM_INVALID',
        message: '비활성화되었거나 삭제된 팀이 포함돼 있어요.',
      });
    }
    // 그룹 B 감사 결함 2: 이 엔드포인트는 최초 생성 미리보기와 재생성 미리보기를 겸한다
    // (컨트롤러 주석: "미리보기가 통과했는데 실제 생성은 실패"가 없어야 한다는 불변식).
    // 그런데 regenerateFixtures가 던지는 LEAGUE_FIXTURES_HAVE_OFFICIAL_RESULTS 게이트가
    // 여기엔 없어서, 공식 결과가 확정된 대진이 있는 리그의 재생성 미리보기는 새 대진표를
    // "성공적으로" 보여준 뒤 실제 재생성 시점에야 409로 거부됐다 — 그 불변식이 이 경로에서
    // 깨져 있었다. 최초 생성(대진 0건)에서는 이 조건이 항상 거짓이라 기존 동작에 영향이 없다.
    const existingFixturesWithResult = await this.prisma.v1TeamMatch.findMany({
      where: { leagueId, deletedAt: null },
      select: { game: { select: { currentOfficialRevisionId: true } } },
    });
    if (existingFixturesWithResult.some((fixture) => fixture.game?.currentOfficialRevisionId != null)) {
      throw new ConflictException({
        code: 'LEAGUE_FIXTURES_HAVE_OFFICIAL_RESULTS',
        message: '공식 결과가 확정된 대진이 있어 대진을 다시 만들 수 없어요.',
      });
    }
    const regulation = await regulationMinutesForConfigVersion(this.prisma, config.id);
    const { totalRounds, timing } = this.resolveFixturePlan(dto, regulation);
    const schedule = limitLeagueFixtures(generateRoundRobinFixtures(teamIds, totalRounds), dto.fixtureCount);
    const matchdayCount = matchdayCountOf(schedule, timing?.gamesPerDay);
    const matchdayStartAts = this.resolveScheduleStartAts(dto, matchdayCount);
    const slots = timing
      ? resolveFixtureTimeSlots(schedule, matchdayStartAts ?? weeklyMatchdayStartAts(league.startsOn, matchdayCount), timing)
      : undefined;
    const place = await resolveLeagueFixturePlace(this.prisma, leagueId, dto);
    const startAts = schedule.map((fixture, index) =>
      slots !== undefined
        ? slots[index].startAt
        : (matchdayStartAts?.[fixture.round - 1] ?? resolveFixtureStartAt(league.startsOn, fixture.round)),
    );
    // Same function as the titles of the fixtures this preview becomes (createFixturesInTx).
    const weeks = leagueFixtureWeeks(startAts);

    return {
      leagueId,
      rounds: schedule.length === 0 ? 0 : new Set(schedule.map((fixture) => fixture.round)).size,
      // 하루 경기 수가 있으면 rounds(라운드 수)와 달라진다 — 화면의 "N주" 요약은 이 값을 써야 한다.
      matchdayCount,
      fixtureCount: schedule.length,
      placeName: place.name,
      place,
      fixtures: schedule.map((fixture, index) => {
        const startAt = startAts[index];
        return {
          round: fixture.round,
          matchday: slots !== undefined ? slots[index].matchday : fixture.round,
          week: weeks[index],
          orderInDay: slots !== undefined ? slots[index].orderInDay : null,
          homeTeamId: fixture.homeTeamId,
          awayTeamId: fixture.awayTeamId,
          startAt,
          // 실제 생성(createLeagueFixture)과 같은 기본값 — 경기 시간을 비우면 시작 + 정규 시간.
          endAt: slots !== undefined
            ? slots[index].endAt
            : regulation === null ? null : new Date(startAt.getTime() + regulation * 60_000),
        };
      }),
      warnings: buildOddTeamCountWarning(teamIds.length),
    };
  }

  // R12: 리그 대진 전용 취소. team-matches.service.ts의 cancel()이 호스트 자가취소 경로에서
  // 하는 동일한 후처리(상태 전이 + 신청 반려 + 일정 cascade + 감사 로그)를 어드민 액터로
  // 반복한다 — 그 경로는 leagueId 有 대진을 명시적으로 거부하므로(LEAGUE_FIXTURE_HOST_CANCEL_
  // FORBIDDEN) 재호출이 아니라 같은 후처리 함수(cascadeCancelTeamMatchSchedulesInTx)만 공유한다.
  // C-4/R8 배경: 공식 결과가 확정된 대진도 취소할 수 있어야 오심·오입력 정정이 가능하므로
  // status와 무관하게 허용한다 — league-match-public.service.ts의 standings()가 status==
  // 'cancelled'를 결과 존재 여부와 무관하게 전부 제외하도록 이미 뒤집혀 있다(Wave 1).
  // 예외는 경기가 진행 중일 때 하나다(assertFixtureGamesNotInProgress).
  async cancelFixture(user: V1AuthUser, leagueId: string, teamMatchId: string, dto: CancelLeagueFixtureDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const teamMatch = await this.prisma.v1TeamMatch.findFirst({ where: { id: teamMatchId, leagueId, deletedAt: null } });
    if (teamMatch === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '이 리그의 대진이 아니에요.' });
    }
    if (teamMatch.status === 'cancelled') {
      // Task 69/73의 accept/reject, revertCompletion과 동일한 alreadyProcessed 계약.
      return {
        teamMatchId: teamMatch.id,
        status: 'cancelled' as const,
        cancelledApplications: 0,
        leagueCompleted: false,
        alreadyProcessed: true,
      };
    }

    const { cancelledApplications, leagueCompleted } = await this.prisma.$transaction(async (tx) => {
      await this.assertFixtureGamesNotInProgress(
        tx,
        [teamMatchId],
        "경기가 진행 중이에요. 운영 콘솔의 '몰수·중단으로 종료'로 먼저 끝낸 뒤 취소해 주세요.",
      );
      const rejected = await this.cancelLeagueFixtureRowInTx(tx, teamMatchId, dto.reason);
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.cancel_fixture',
          targetType: 'team_match',
          targetId: teamMatchId,
          reason: dto.reason,
          fromStatus: teamMatch.status,
          toStatus: 'cancelled',
        },
        tx,
      );
      // D-3 구멍 메우기: 취소는 "남은 대진"을 줄이는 조작이라, 이 취소로 인해 취소되지
      // 않은 대진이 전부 확정 상태가 됐을 수 있다. 결과 확정 경로와 정확히 같은 판정을
      // 같은 트랜잭션에서 다시 돌린다 -- 안 하면 마지막 미확정 대진을 취소로 끝낸 리그가
      // 완료 조건을 충족하면서도 영원히 active로 남는다(alpha 실측 재현).
      // 남은 빈 경기를 취소하면 자리를 쓰는 경기가 모두 찬 상태가 될 수 있다.
      await promoteLeagueWhenSlotsFilledInTx(tx, leagueId);
      const completed = await this.leagueCompletion.settle(tx, leagueId, 'remaining_fixture_cancelled');
      return { cancelledApplications: rejected, leagueCompleted: completed };
    });

    // 그룹 B 감사 결함 4: 단건 취소는 운영상 가장 자주 쓰이는 취소 경로인데도 이전에는
    // 상대 팀에게 알림이 전혀 없었다 — team-matches.service.ts의 자가취소(team_match_cancelled)는
    // leagueId가 있는 대진을 하드 거부해 절대 이 알림에 도달하지 못한다(그 경로의 599-604행).
    if (!isUnfilledSlotFixture(teamMatch)) {
      this.notifyFixturesCancelled(
        leagueId,
        [
          {
            id: teamMatch.id,
            title: teamMatch.title,
            hostTeamId: teamMatch.hostTeamId,
            approvedApplicantTeamId: teamMatch.approvedApplicantTeamId,
          },
        ],
        dto.reason,
      );
    }

    return {
      teamMatchId: teamMatch.id,
      status: 'cancelled' as const,
      cancelledApplications,
      leagueCompleted,
      alreadyProcessed: false,
    };
  }

  // R13: 대진 재생성. generateFixtures()가 만든 팀매치는 생성 즉시 V1Game이 붙고
  // (V1Game.teamMatchId onDelete: Restrict) 이 저장소는 게임/결과 기록을 절대 하드
  // 삭제하지 않으므로, tournaments/league-fixture-generator.service.ts처럼 기존 행을
  // deleteMany로 지우고 다시 만드는 방식은 여기서 원천적으로 불가능하다(FK 위반).
  // 대신: 기존 대진을 전부 cancelFixture()와 동일한 후처리로 취소한 뒤, generateFixtures()와
  // 완전히 같은 생성 로직(createFixturesInTx)으로 새 팀매치를 만든다 — "재생성"은 곧
  // "일괄 취소 + 재생성"이다. 팀 로스터는 이 시점의 league.teams를 그대로 쓴다 — addTeam()/
  // removeTeam()(그룹 B 감사 결함 1)으로 로스터를 먼저 바꾼 뒤 이 메서드를 호출하면 새
  // 로스터가 반영된다. 즉 "시즌 중 팀 교체"의 실제 운영 흐름은 addTeam/removeTeam으로
  // 로스터를 고치고 → regenerateFixtures로 대진표를 새 로스터에 맞게 다시 만드는 두 단계다.
  // 자리가 있는 리그는 409 LEAGUE_SLOT_FIXTURES_USE_TEMPLATE — 템플릿 교체(replaceExisting)로 단일화한다.
  async regenerateFixtures(user: V1AuthUser, leagueId: string, dto: RegenerateLeagueFixturesDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    if (league.teams.length < 2) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_TEAM_INVALID',
        message: '리그에 등록된 팀이 2개 미만이에요.',
      });
    }
    const config = leagueCompetitionConfig(league);
    const teamIds = league.teams.map((entry) => entry.teamId);
    const regulation = await regulationMinutesForConfigVersion(this.prisma, config.id);
    const { totalRounds, timing } = this.resolveFixturePlan(dto, regulation);
    const schedule = limitLeagueFixtures(generateRoundRobinFixtures(teamIds, totalRounds), dto.fixtureCount);
    const matchdayStartAts = this.resolveScheduleStartAts(dto, matchdayCountOf(schedule, timing?.gamesPerDay));

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${leagueId} FOR UPDATE`;
      await assertLeagueFixtureGenerationAllowedInTx(tx, leagueId);
      // 자리로 만든 대진은 템플릿 교체로만 다시 만든다 — 팀 목록 기반 재생성이 자리 대진 위에 섞이지 않게.
      if ((await tx.v1TournamentSlot.count({ where: { tournamentId: leagueId } })) > 0) {
        throw new ConflictException({
          code: 'LEAGUE_SLOT_FIXTURES_USE_TEMPLATE',
          message: '자리로 만든 대진은 다시 만들 수 없어요. 대진 템플릿으로 바꿔 주세요.',
        });
      }
      const existingFixtures = await tx.v1TeamMatch.findMany({
        where: { leagueId, deletedAt: null },
        select: {
          id: true,
          status: true,
          title: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          homeSlotId: true,
          awaySlotId: true,
          game: { select: { currentOfficialRevisionId: true } },
        },
      });
      // ①: 공식 결과가 한 번이라도 확정된 대진이 있으면(취소돼 순위표에서는 빠졌더라도,
      // 게임/결과 리비전 자체는 영구 보존되는 기록이므로) 전체 재생성을 거부한다. 부분
      // 재생성(확정 안 된 것만 골라 다시 만들기)은 라운드로빈 대진 번호·상대 배정이 통째로
      // 흔들려 이 태스크 범위에서 다루지 않는다.
      const hasOfficialResult = existingFixtures.some((fixture) => fixture.game?.currentOfficialRevisionId != null);
      if (hasOfficialResult) {
        throw new ConflictException({
          code: 'LEAGUE_FIXTURES_HAVE_OFFICIAL_RESULTS',
          message: '공식 결과가 확정된 대진이 있어 대진을 다시 만들 수 없어요.',
        });
      }

      await this.assertFixtureGamesNotInProgress(
        tx,
        existingFixtures.filter((fixture) => fixture.status !== 'cancelled').map((fixture) => fixture.id),
        "진행 중인 경기가 있어요. 운영 콘솔의 '몰수·중단으로 종료'로 먼저 끝낸 뒤 대진을 다시 만들어 주세요.",
      );

      let cancelledCount = 0;
      // 그룹 B 감사 결함 4: 재생성으로 취소되는 옛 대진도 알림 대상이다 — 아래 notifyFixturesScheduled는
      // "새 대진이 배정됐다"만 알리지 "옛 대진이 취소됐다"는 알리지 않는다(별개 사실).
      const cancelledFixtures: Array<{ id: string; title: string; hostTeamId: string | null; approvedApplicantTeamId: string | null }> = [];
      for (const fixture of existingFixtures) {
        if (fixture.status === 'cancelled') continue;
        await this.cancelLeagueFixtureRowInTx(tx, fixture.id, dto.reason);
        if (!isUnfilledSlotFixture({ ...fixture, leagueId })) {
          cancelledFixtures.push({
            id: fixture.id,
            title: fixture.title,
            hostTeamId: fixture.hostTeamId,
            approvedApplicantTeamId: fixture.approvedApplicantTeamId,
          });
        }
        cancelledCount += 1;
      }

      // 재생성으로 교체한 기록은 보존하고 현재 목록에서 숨긴다.
      await tx.v1TeamMatch.updateMany({
        where: { id: { in: existingFixtures.map((fixture) => fixture.id) }, deletedAt: null },
        data: { deletedAt: new Date() },
      });

      const teamsById = await loadLeagueTeamRosters(tx,league.id, teamIds);
      const { ids, place } = await this.createFixturesInTx(tx, {
        leagueId: league.id,
        leagueTitle: league.title,
        leagueStartsOn: league.startsOn,
        sportId: league.sportId,
        regionId: league.regionId,
        adminUserId: admin.userId,
        competitionConfigId: config.id,
        teamsById,
        schedule,
        matchdayStartAts,
        placeInput: dto,
        timing,
      });
      if (ids.length > 0) {
        // 기존 모드의 draft/open/closed 리그만 첫 대진에서 active가 된다. 신규 리그는 명시적 시작을 기다린다. completed·cancelled 는 위 가드(LEAGUE_ENDED)가
        // 먼저 거부하므로 여기까지 오지 않는다.
        // BE-5 drop: 통합 축이 정본이라 이 update 하나가 상태 전이 전부다(예전엔 레거시
        // 테이블을 먼저 고치고 거울을 따라 고쳤다). `updateMany` + `kind` 가드인 이유:
        //   · `upsert` 는 `where` 에 unique 필드만 받아 `kind` 를 못 건다 — 같은 id 의 **진짜
        //     대회**가 있으면 덮어쓴다. 그 위험을 지우려면 이 형태여야 한다.
        await tx.v1Tournament.updateMany({
          where: { id: league.id, kind: 'regular_league', requiresExplicitStart: false, status: { in: ['draft', 'open', 'closed'] } },
          data: { status: STATUS_BY_LEAGUE_STATE.active },
        });
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.regenerate_fixtures',
          targetType: 'league_match',
          targetId: leagueId,
          reason: dto.reason,
          afterJson: { cancelledCount, teamMatchIds: ids, weeksCount: dto.weeksCount, placeName: place.name, timing: timing ? { ...timing } : null },
        },
        tx,
      );
      return { cancelledCount, ids, cancelledFixtures };
    }, {
      // **앞단 CloudFront 오리진 응답 대기(60초)보다 낮아야 한다.** 예전 값 120초로는 운영자가 60초에
      // 504 를 받아 "실패했다"고 믿는 동안 백엔드가 계속 돌아 **그대로 커밋**했다 —
      // 그 다음 클릭은 "이미 존재" 로 막히고 조가 잠긴다(대회 레인이 같은 이유로 이미
      // 45+5 로 내렸다: tournaments/league-fixture-generator.service.ts 의
      // TRANSACTION_TIMEOUT_MS 주석, docs/ops/origin-response-timeout.md).
      // 45초 + maxWait 5초 = 최악 50초라 60초 안에서 끝나고, 만료되면 열려 있던 쓰기는
      // 전부 롤백돼 운영자가 받는 실패가 실제 실패와 일치한다.
      timeout: 45_000,
      maxWait: 5_000,
    });

    // 리그 감사 그룹 A / R2: 재생성도 새 대진 배정이므로 동일하게 알린다.
    if (result.ids.length > 0) this.notifyFixturesScheduled(leagueId, league.title, schedule, result.ids);
    // 그룹 B 감사 결함 4: 옛 주석은 "cancelFixture 경로가 이미 team_match_cancelled를
    // 담당한다"고 적혀 있었지만 사실이 아니었다 — 리그 대진은 leagueId가 있어
    // team-matches.service.ts의 자가취소가 하드 거부하므로(599-604행) 그 알림에 절대
    // 도달할 수 없었다. 위 notifyFixturesScheduled는 "새 대진이 생겼다"만 알리므로,
    // 옛 대진이 취소됐다는 사실은 별도로 알린다.
    if (result.cancelledFixtures.length > 0) this.notifyFixturesCancelled(leagueId, result.cancelledFixtures, dto.reason);

    return {
      leagueId,
      cancelledCount: result.cancelledCount,
      createdCount: result.ids.length,
      teamMatchIds: result.ids,
      warnings: buildOddTeamCountWarning(teamIds.length),
    };
  }

  /**
   * 템플릿으로 대진 뼈대를 만든다 — 자리(ENTRY) N개와 라운드로빈 빈 경기. 팀은 이후 자리 배정으로 들어온다.
   *
   * 잠금은 일괄 생성과 같다: 리그 행 `FOR UPDATE` → 상태 가드 → "경기가 이미 있으면 409". 두 요청이 동시에
   * 들어와도 먼저 잠근 쪽만 만들고 다른 쪽은 `LEAGUE_FIXTURES_EXIST` 를 받는다. 리그 `status` 는 바꾸지 않는다 —
   * 자리가 모두 차는 순간 `promoteLeagueWhenSlotsFilledInTx` 가 올린다.
   */
  async applyTemplate(user: V1AuthUser, leagueId: string, dto: ApplyLeagueTemplateDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    const config = leagueCompetitionConfig(league);
    const plan = this.planTemplate(dto);
    const requestedRegistrations = dto.registrationIds ?? [];
    if (requestedRegistrations.length > dto.teamCount) {
      throw new UnprocessableEntityException({
        code: 'BRACKET_ASSIGNMENT_INVALID',
        message: '배정한 자리 수가 팀 수보다 많아요.',
      });
    }
    const nonNullRegistrationIds = requestedRegistrations.filter((id): id is string => id !== null);
    if (new Set(nonNullRegistrationIds).size !== nonNullRegistrationIds.length) {
      throw new UnprocessableEntityException({
        code: 'BRACKET_ASSIGNMENT_INVALID',
        message: '배정한 자리에는 서로 다른 확정 참가팀만 넣을 수 있어요.',
      });
    }
    const hasSchedule = dto.schedule != null;
    // 날짜 검증은 트랜잭션 밖 — 도메인 거부가 락을 잡을 이유가 없다.
    const timing = await this.resolveTemplateTiming(dto, config.id, hasSchedule);
    const dayStartAts = hasSchedule
      ? this.resolveScheduleStartAts({ schedule: dto.schedule! }, templateMatchdayCount(plan, timing?.gamesPerDay))
      : null;
    const timings = resolveTemplateSlots(plan, dayStartAts, timing);
    const scheduledStartAts = timings.flatMap((slot) => (slot.startAt === null ? [] : [slot.startAt]));

    const result = await this.prisma.$transaction(async (tx) => {
      // 리그 레인 = 행 FOR UPDATE + 보류 가드(PR-1b). raw SQL 을 이 파일에 새로 넣지 않는다 —
      // `tournament-raw-sql-baseline.json` 의 이 파일 허용치가 이미 꽉 차 있다.
      await lockCompetitionForBracketMutationInTx(tx, { id: leagueId, kind: 'regular_league' });
      const existing = await tx.v1TeamMatch.findMany({
        where: { leagueId, deletedAt: null },
        select: {
          id: true,
          status: true,
          title: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          homeSlotId: true,
          awaySlotId: true,
        },
      });
      let replaced: Array<{ id: string; title: string; hostTeamId: string | null; approvedApplicantTeamId: string | null }> = [];
      if (existing.length > 0) {
        if (dto.replaceExisting !== true) {
          throw new ConflictException({ code: 'LEAGUE_FIXTURES_EXIST', message: '이미 대진이 생성된 리그예요.' });
        }
        replaced = await this.replaceLeagueFixturesInTx(tx, leagueId, existing);
      }

      const teamIdByRegistrationId = new Map<string, string>();
      let assignedTeamIds: string[] = [];
      let teamsById = new Map<string, LeagueFixtureTeam>();
      if (nonNullRegistrationIds.length > 0) {
        const confirmedRegistrations = await tx.v1TournamentRegistration.findMany({
          where: { tournamentId: leagueId, status: 'confirmed', id: { in: nonNullRegistrationIds } },
          select: { id: true, teamId: true },
        });
        if (confirmedRegistrations.length !== nonNullRegistrationIds.length) {
          throw new UnprocessableEntityException({
            code: 'BRACKET_ASSIGNMENT_INVALID',
            message: '배정한 자리에는 서로 다른 확정 참가팀만 넣을 수 있어요.',
          });
        }
        for (const row of confirmedRegistrations) {
          teamIdByRegistrationId.set(row.id, row.teamId);
        }
        assignedTeamIds = [...new Set(confirmedRegistrations.map((row) => row.teamId))];
        teamsById = await loadLeagueTeamRosters(tx, leagueId, assignedTeamIds);
        if (teamsById.size !== assignedTeamIds.length) {
          throw new UnprocessableEntityException({
            code: 'LEAGUE_TEAM_INVALID',
            message: '비활성화되었거나 삭제된 팀이 포함돼 있어요.',
          });
        }
      }

      const place = await resolveLeagueFixturePlace(tx, leagueId, dto);
      const slotIds = plan.slotPositions.map(() => randomUUID());
      const slotRegistrationIds = plan.slotPositions.map((_, index) => requestedRegistrations[index] ?? null);
      await tx.v1TournamentSlot.createMany({
        data: plan.slotPositions.map((position, index) => ({
          id: slotIds[index],
          tournamentId: leagueId,
          kind: 'ENTRY' as const,
          groupId: null,
          position,
          registrationId: slotRegistrationIds[index],
        })),
      });
      const titles = hasSchedule
        ? leagueFixtureTitles(league.title, scheduledStartAts)
        : leagueTemplateTbdTitles(league.title, plan.fixtures);
      const preloadedConfig = plan.fixtures.length > 0 ? await loadLeagueFixtureConfig(tx, config.id) : undefined;
      for (const [index, fixture] of plan.fixtures.entries()) {
        const homeRegistrationId = slotRegistrationIds[fixture.homePosition - 1];
        const awayRegistrationId = slotRegistrationIds[fixture.awayPosition - 1];
        const homeTeamId = homeRegistrationId === null ? null : (teamIdByRegistrationId.get(homeRegistrationId) ?? null);
        const awayTeamId = awayRegistrationId === null ? null : (teamIdByRegistrationId.get(awayRegistrationId) ?? null);
        await createLeagueFixture(tx, this.games, {
          leagueId: league.id,
          adminUserId: admin.userId,
          sportId: league.sportId,
          regionId: league.regionId,
          competitionConfigId: config.id,
          preloadedConfig,
          title: titles[index],
          place,
          startAt: timings[index].startAt,
          endAt: timings[index].endAt,
          home: homeTeamId === null ? null : (teamsById.get(homeTeamId) ?? null),
          away: awayTeamId === null ? null : (teamsById.get(awayTeamId) ?? null),
          homeSlotId: slotIds[fixture.homePosition - 1],
          awaySlotId: slotIds[fixture.awayPosition - 1],
        });
      }
      if (assignedTeamIds.length > 0) {
        await enqueueRosterResync(tx, competitionTeamTargets(league.id, assignedTeamIds));
        await promoteLeagueWhenSlotsFilledInTx(tx, leagueId);
      }
      // Re-derive "N주차" against the whole league, not just this batch.
      await syncLeagueFixtureWeekTitles(tx, leagueId);
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.apply_template',
          targetType: 'league_match',
          targetId: leagueId,
          afterJson: {
            teamCount: dto.teamCount,
            legs: dto.legs,
            slotCount: slotIds.length,
            fixtureCount: plan.fixtures.length,
            registrationIds: dto.registrationIds ?? null,
            gamesPerDay: dto.gamesPerDay ?? null,
            schedule: toKstScheduleLog(scheduledStartAts),
            placeName: place.name,
            replacedCount: replaced.length,
          },
        },
        tx,
      );
      return { slots: slotIds.length, fixtures: plan.fixtures.length, replaced };
    }, {
      // 일괄 생성과 같은 이유 — 앞단 오리진 응답 대기(60초)보다 낮아야 실패가 실제 실패와 일치한다.
      timeout: 45_000,
      maxWait: 5_000,
    });
    if (result.replaced.length > 0) this.notifyFixturesCancelled(leagueId, result.replaced, TEMPLATE_REPLACE_CANCEL_REASON);
    return { slots: result.slots, fixtures: result.fixtures };
  }

  private planTemplate(dto: Pick<ApplyLeagueTemplateDto, 'teamCount' | 'legs' | 'fixtureCount'>): LeagueTemplatePlan {
    const fullCount = dto.teamCount * (dto.teamCount - 1) / 2 * dto.legs;
    if (Math.min(fullCount, dto.fixtureCount ?? fullCount) > LEAGUE_TEMPLATE_MAX_FIXTURES) {
      throw new UnprocessableEntityException({
        code: 'BRACKET_TEMPLATE_TOO_LARGE',
        message: `경기가 ${LEAGUE_TEMPLATE_MAX_FIXTURES}개를 넘어요. 팀 수나 회전 수를 줄여 주세요.`,
      });
    }
    return planLeagueTemplate(dto);
  }

  /**
   * 하루 경기 수가 없으면 `null` — 옛 동작 그대로 하루 한 라운드, 그 라운드 경기는 같은 시각, 종료 시각 없음.
   * 있으면 일괄 생성과 같은 "한 구장 순차 진행" 배치(`resolveFixtureTimeSlots`)에 쓸 값이다 —
   * 하루 N경기가 `경기 시간 + 휴식` 간격으로 이어진다.
   */
  private async resolveTemplateTiming(
    dto: Pick<ApplyLeagueTemplateDto, 'gamesPerDay' | 'gameDurationMinutes' | 'breakMinutes'>,
    configId: string,
    hasSchedule = true,
  ): Promise<LeagueTemplateTiming | null> {
    const gamesPerDay = dto.gamesPerDay;
    if (gamesPerDay == null) return null;
    const gameDurationMinutes = dto.gameDurationMinutes ?? (await regulationMinutesForConfigVersion(this.prisma, configId));
    if (gameDurationMinutes == null) {
      if (!hasSchedule) {
        return { gameDurationMinutes: 0, breakMinutes: dto.breakMinutes ?? 0, gamesPerDay };
      }
      throw new UnprocessableEntityException({
        code: 'LEAGUE_FIXTURE_DURATION_REQUIRED',
        message: '이 리그의 기본 경기 시간을 알 수 없어요. 경기 시간(분)을 입력해 주세요.',
      });
    }
    return { gameDurationMinutes, breakMinutes: dto.breakMinutes ?? 0, gamesPerDay };
  }

  /**
   * 템플릿 만들기 전 미리보기(쓰기 없음). 생성과 같은 `planTemplate`·`resolveTemplateTiming`·`resolveTemplateSlots` 를
   * 지나므로 보이는 시각·순서가 곧 만들어지는 경기다. 날짜는 시각표에 영향이 없어 받지 않는다 —
   * 내일부터 이어지는 가상의 날짜에 같은 시작 시각을 붙여 푼다. 시각도 없으면 날짜 미정(`null`) 시간표를 돌려준다.
   */
  async previewTemplate(user: V1AuthUser, leagueId: string, dto: PreviewLeagueTemplateDto): Promise<LeagueTemplatePreview> {
    await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    const config = leagueCompetitionConfig(league);
    const plan = this.planTemplate(dto);
    const effectiveTime = dto.time ?? dto.schedule?.time ?? null;
    const hasSchedule = effectiveTime !== null;
    const timing = await this.resolveTemplateTiming(dto, config.id, hasSchedule);
    if (!hasSchedule) {
      const slots = resolveTemplateSlots(plan, null, timing);
      return buildLeagueTemplatePreview({ teamCount: dto.teamCount, legs: dto.legs, gamesPerDay: timing?.gamesPerDay ?? null }, plan, slots);
    }
    const now = new Date();
    const dates = Array.from({ length: templateMatchdayCount(plan, timing?.gamesPerDay) }, (_, index) =>
      new Date(now.getTime() + (index + 1) * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10),
    );
    const resolved = resolveLeagueFixtureDates({ dates, time: effectiveTime }, dates.length, now);
    if (!resolved.ok) throw new Error('template preview anchor dates must always resolve');
    const slots = resolveTemplateSlots(plan, resolved.startAts, timing);
    return buildLeagueTemplatePreview({ teamCount: dto.teamCount, legs: dto.legs, gamesPerDay: timing?.gamesPerDay ?? null }, plan, slots);
  }

  /**
   * 운영자가 **한 경기씩** 직접 넣는다 (Task 164 BE-1).
   *
   * 일괄 생성과 **같은 함수**(`createLeagueFixture`)로 만든다 — 두 경로가 각자 팀매치를
   * 만들면 한쪽에만 부수효과가 빠지는데, 실제로 그 사고가 있었다(리그 대진이 팀 일정을
   * 안 만들어 참가 팀 캘린더에 한 건도 안 떴다).
   *
   * 일괄 생성과 다른 점은 **입구 조건뿐**이다:
   *   · 일괄은 "대진이 하나도 없을 때만"(LEAGUE_FIXTURES_EXIST) — 수동은 언제든 더한다
   *   · 일괄은 라운드로빈이 짝을 정한다 — 수동은 운영자가 두 팀을 고른다
   * 그래서 **두 팀이 이 리그 소속인지**를 여기서 검증한다. 일괄 경로에는 그 검증이 없는데,
   * 짝이 `league.teams` 에서 나오므로 소속이 자명하기 때문이다.
   *
   * 그 검증은 **트랜잭션 안, 리그 행을 잠근 뒤**에 한다 — 잠금 밖 스냅샷으로 판정하면
   * 그 사이 `removeTeam` 이 커밋됐을 때 이미 빠진 팀으로 대진이 생긴다.
   */
  async createManualFixture(user: V1AuthUser, leagueId: string, dto: CreateManualLeagueFixtureDto) {
    const [teamMatchId] = await this.createManualFixturesInOneTransaction(user, leagueId, [dto]);
    return { leagueId, teamMatchId };
  }

  /**
   * 주차 단위 추가(2026-11-03 사용자 확정) — 여러 경기를 **한 트랜잭션**으로 만든다. 하나라도 거부되면
   * 아무 경기도 남지 않는다. 한 경기 추가와 같은 경로라 검증·잠금·부수효과가 갈리지 않는다.
   */
  async createManualFixtures(user: V1AuthUser, leagueId: string, dtos: readonly CreateManualLeagueFixtureDto[], expectedFixtureCount?: number) {
    const teamMatchIds = await this.createManualFixturesInOneTransaction(user, leagueId, dtos, expectedFixtureCount);
    return { leagueId, teamMatchIds };
  }

  private async createManualFixturesInOneTransaction(
    user: V1AuthUser,
    leagueId: string,
    dtos: readonly CreateManualLeagueFixtureDto[],
    expectedFixtureCount?: number,
  ): Promise<string[]> {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await this.loadLeague(leagueId);
    if (
      dtos.some((dto) => {
        const homeId = dto.homeTeamId ?? null;
        const awayId = dto.awayTeamId ?? null;
        return homeId !== null && homeId === awayId;
      })
    ) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_TEAM_INVALID',
        message: '같은 팀끼리 경기를 만들 수 없어요.',
      });
    }
    const config = leagueCompetitionConfig(league);
    const teamIds = [
      ...new Set(
        dtos
          .flatMap((dto) => [dto.homeTeamId ?? null, dto.awayTeamId ?? null])
          .filter((id): id is string => id !== null),
      ),
    ];

    return this.prisma.$transaction(async (tx) => {
      // 일괄 생성과 같은 락. 같은 리그에 동시에 손대는 두 요청이 서로의 주차 계산을
      // 어긋나게 만들지 않는다 — 아래 형제 목록 조회가 이 락 안에서 일어나야 한다.
      await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${leagueId} FOR UPDATE`;
      // 끝남·취소만 막는다 — 보류 중 수동 추가는 허용이라 일괄 생성 가드(on_hold 도 막음)를 쓰지 않는다.
      await assertLeagueNotEndedInTx(tx, leagueId);
      if (expectedFixtureCount != null && await tx.v1TeamMatch.count({ where: { leagueId, deletedAt: null } }) !== expectedFixtureCount) {
        throw new ConflictException({ code: 'LEAGUE_FIXTURES_STALE', message: '리그 경기 수가 변경됐어요. 최신 양식을 확인해 주세요.' });
      }
      // **잠근 뒤에** 로스터를 다시 읽는다. 잠금 밖에서 읽은 `league.teams` 로 판정하면
      // TOCTOU 다 — 그 사이 `removeTeam` 이 커밋되면 **리그에서 이미 빠진 팀으로 대진이
      // 생기고**, 그 대진은 로스터에 없는 팀을 가리킨 채 남는다(제거 경로가 취소할 대상
      // 목록을 읽을 때는 아직 없던 대진이다).
      //
      // 락 순서는 `removeTeam`·`generateFixtures`·`regenerateFixtures`와
      // 같다 — **리그 행 먼저**. 순서가 같으므로 서로 데드락하지 않는다.
      let teamsById = new Map<string, LeagueFixtureTeam>();
      if (teamIds.length > 0) {
        const registeredNow = await tx.v1TournamentRegistration.findMany({
          where: { tournamentId: leagueId, teamId: { in: teamIds }, status: 'confirmed' },
          select: { teamId: true },
        });
        const registeredIds = new Set(registeredNow.map((row) => row.teamId));
        if (teamIds.some((teamId) => !registeredIds.has(teamId))) {
          throw new UnprocessableEntityException({
            code: 'LEAGUE_TEAM_INVALID',
            message: '이 리그에 등록되지 않은 팀이에요.',
          });
        }
        teamsById = await loadLeagueTeamRosters(tx, leagueId, teamIds);
      }
      const created: string[] = [];
      let preloadedConfig: PreloadedLeagueFixtureConfig | undefined;
      for (const dto of dtos) {
        const homeId = dto.homeTeamId ?? null;
        const awayId = dto.awayTeamId ?? null;
        const home = homeId === null ? null : teamsById.get(homeId);
        const away = awayId === null ? null : teamsById.get(awayId);
        if ((homeId !== null && home === undefined) || (awayId !== null && away === undefined)) {
          // league.teams 에는 남아 있어도 그 사이 비활성/소프트삭제된 팀은 여기 없다
          // (loadTeamsWithMembers 의 active 필터) — 일괄 생성과 같은 도메인 오류로 거부한다.
          throw new UnprocessableEntityException({
            code: 'LEAGUE_TEAM_INVALID',
            message: '비활성화되었거나 삭제된 팀이 포함돼 있어요.',
          });
        }
        preloadedConfig ??= await loadLeagueFixtureConfig(tx, config.id);
        const startAt = dto.startsAt == null ? null : new Date(dto.startsAt);
        const trimmedTitle = dto.title?.trim();
        created.push(await createLeagueFixture(tx, this.games, {
          leagueId: league.id,
          adminUserId: admin.userId,
          sportId: league.sportId,
          regionId: league.regionId,
          competitionConfigId: config.id,
          preloadedConfig,
          title: trimmedTitle ? trimmedTitle : await this.defaultManualFixtureTitle(tx, league.id, league.title, startAt),
          place: await resolveLeagueFixturePlace(tx, leagueId, dto),
          startAt,
          // `== null` 로 **null 도 미지정**으로 본다. `@IsOptional()` 은 null 을 통과시키고
          // `@Type(() => Number)` 도 null 을 숫자로 바꾸지 않아서(실측), `=== undefined` 만
          // 보면 `null * 60_000 === 0` 이 되어 **종료 = 시작인 0분 경기**가 저장된다.
          endAt: startAt === null || dto.durationMinutes == null ? null : new Date(startAt.getTime() + dto.durationMinutes * 60_000),
          home: home ?? null,
          away: away ?? null,
        }));
      }
      // 끼어든 경기로 팀 경기 순서(출전정지)가 바뀐다 — 대회 대진 생성과 같이 관련 팀을 다시 계산한다.
      if (teamIds.length > 0) {
        await enqueueRosterResync(tx, competitionTeamTargets(league.id, teamIds));
      }
      // 끼어든 경기 때문에 뒤 주차가 밀렸으면 저장된 제목도 따라간다.
      await syncLeagueFixtureWeekTitles(tx, league.id);
      return created;
    }, {
      // 리그 행 락을 기다린다 — 템플릿·재생성이 그 락을 45초까지 쥘 수 있어 Prisma 기본 5초면 정상 대기도 만료된다.
      // 그 리그 레인과 같은 45초 + maxWait 5초(앞단 60초 안, 위 generateFixtures 주석).
      timeout: 45_000,
      maxWait: 5_000,
    });
  }

  /**
   * 수동 대진의 기본 제목. 주차는 **화면과 같은 규칙**으로 파생한다
   * (`league-week-number.ts` — 그 리그에서 경기가 있는 KST 달력 주를 세어 몇 번째 주인지).
   *
   * 저장된 제목을 흉내 내지 않는 이유가 그 모듈 docblock 에 있다: 재일정(`updateFixture`)은
   * `startAt` 만 바꾸고 `title` 은 그대로 둬서 저장된 주차가 **낡는다**. 그래서 세 화면이
   * 이미 `startAt` 에서 파생하고 있고, 여기서 다른 규칙을 쓰면 새로 넣은 경기만 화면과
   * 다른 주차로 불린다.
   *
   * 새로 넣을 경기의 시각도 형제 목록에 포함해서 센다 — 아직 저장 전이라 조회에 안 잡힌다.
   * 날짜 미정(`startAt === null`) 대진은 기존 비삭제 경기 수를 세어 `<리그명> N경기` 로 짓는다.
   */
  private async defaultManualFixtureTitle(
    tx: Prisma.TransactionClient,
    leagueId: string,
    leagueTitle: string,
    startAt: Date | null,
  ): Promise<string> {
    const siblings = await tx.v1TeamMatch.findMany({
      // 취소된 대진도 센다 — 위 세 화면이 쓰는 조건(deletedAt: null 만)과 같아야 주차가
      // 어긋나지 않는다(league-week-number.ts 의 siblingStartAtsByLeagueId 주석).
      where: { leagueId, deletedAt: null },
      select: { startAt: true, title: true },
    });
    if (startAt === null) {
      return `${leagueTitle} ${siblings.length + 1}경기`;
    }
    const siblingRows = siblings.flatMap((row) =>
      row.startAt === null ? [] : [{ title: row.title, startAt: row.startAt }],
    );
    const targetId = 'manual-fixture-being-created';
    const week = resolveLeagueWeekNumbers(
      new Map([[leagueId, [...siblingRows.map((row) => row.startAt), startAt]]]),
      [{ id: targetId, leagueId, startAt }],
    ).get(targetId);
    return leagueFixtureTitle({
      leagueTitle,
      week: week ?? 1,
      orderInWeek: nextOrderInCalendarWeek(siblingRows, startAt),
    });
  }

  async updateFixture(user: V1AuthUser, leagueId: string, teamMatchId: string, dto: UpdateLeagueFixtureDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    assertFieldPlaceInput(dto.fieldId, dto.placeName !== undefined);
    rejectPartialPlaceUpdate(dto.placeName, [dto.placeAddress, dto.placeLatitude, dto.placeLongitude, dto.placeProvider, dto.placeProviderId]);
    const teamMatch = await this.prisma.v1TeamMatch.findFirst({ where: { id: teamMatchId, leagueId, deletedAt: null } });
    if (teamMatch === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '이 리그의 대진이 아니에요.' });
    }
    // 감사 결함(index 9): timing으로 생성된 대진은 startAt·endAt이 한 슬롯의 시작·끝이다.
    // startAt만 바꾸고 endAt을 그대로 두면 "종료가 시작보다 이전"인 옛 값이 남는다 — 원래
    // duration(endAt-startAt, generateFixtures가 resolveFixtureTimeSlots로 채운 값)을 새
    // startAt에 그대로 적용해 유지한다. 종료 시각이 없던(이 규칙 이전에 만든) 대진은 새 시작 +
    // 경기 설정의 정규 시간(연장 제외 피리어드 합계)으로 채운다 — 생성 경로와 같은 기준이다.
    const durationMs = teamMatch.endAt !== null && teamMatch.startAt !== null
      ? teamMatch.endAt.getTime() - teamMatch.startAt.getTime()
      : null;
    const nextStartAt = dto.startsAt === undefined ? undefined : dto.startsAt === null ? null : new Date(dto.startsAt);
    const updated = await this.prisma.$transaction(async (tx) => {
      // 끝남·취소만 막고 보류 중 수정은 허용한다. 여기 읽기는 빠른 거절용이고, 최종 판정은 쓰기 뒤 공유 잠금 아래에서 한다.
      await assertLeagueNotEndedInTx(tx, leagueId);
      // 팀을 먼저 바꾼다 — 사이드 배정이 Game → TeamMatch 순서로 행을 잠그므로 아래 TeamMatch 쓰기보다 앞서야 한다.
      const teamsChanged = await this.changeFixtureTeamsInTx(tx, admin, teamMatch, dto);
      const nextEndAt = nextStartAt === undefined
        ? undefined
        : nextStartAt === null
          ? null
          : durationMs !== null
            ? new Date(nextStartAt.getTime() + durationMs)
            : (await defaultFixtureEndAt(tx, teamMatch.competitionConfigVersionId, nextStartAt)) ?? undefined;
      // 이름이 오면 스냅샷 전체를 교체한다(새 이름에 옛 좌표가 남지 않게). 빈 이름은 생성과 같이 리그 기본 장소로 되돌린다.
      const changingPlace = dto.fieldId !== undefined || dto.placeName !== undefined;
      if (changingPlace) {
        await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${teamMatchId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ${teamMatchId} FOR UPDATE`;
      }
      const currentPlaceRow = changingPlace
        ? await tx.v1TeamMatch.findUniqueOrThrow({ where: { id: teamMatchId }, select: { ...PLACE_SELECT, fieldId: true } }) : teamMatch;
      const nextPlace = dto.fieldId != null
        ? await resolveCompetitionFieldPlace(tx, leagueId, dto.fieldId, toPlaceView(currentPlaceRow), currentPlaceRow.fieldId)
        : dto.placeName === undefined ? undefined : await resolveLeagueFixturePlace(tx, leagueId, dto);
      const nextFieldId = dto.fieldId == null && (nextPlace !== undefined || dto.fieldId === null)
        ? await registerCompetitionPlace(tx, leagueId, nextPlace === undefined ? toPlaceView(currentPlaceRow) : nextPlace) : dto.fieldId;
      const result = await tx.v1TeamMatch.update({
        where: { id: teamMatchId },
        data: {
          ...(nextStartAt === undefined ? {} : { startAt: nextStartAt }),
          ...(nextEndAt === undefined ? {} : { endAt: nextEndAt }),
          ...(nextPlace === undefined ? {} : toPlaceColumns(nextPlace)),
          ...(nextFieldId === undefined ? {} : { fieldId: nextFieldId }),
          ...(dto.title === undefined ? {} : { title: dto.title.trim() }),
        },
      });
      // 리그 행은 쓰기 뒤에 기다리지 않고 잡는다(FOR SHARE NOWAIT) — 순서·이유는 그 가드의 docblock.
      await assertLeagueNotEndedUnderShareLockInTx(tx, leagueId);
      // 사용자 확정: 시작 시각이 바뀌면 결과 미입력 리마인더도 새 시각을 따라간다 —
      // 새 세대(startAt)로 다시 스케줄할 뿐 옛 행은 건드리지 않는다(발화 시점에
      // expectedStartAt 불일치로 스스로 no-op — league-result-entry-reminder.service.ts 참고).
      if (dto.title !== undefined && dto.startsAt === undefined && result.startAt !== null) {
        // 팀 일정에 경기 이름이 그대로 실려 있다 — 이름만 바꿔도 캘린더가 따라가게 한다.
        await syncTeamMatchScheduleInTx(tx, teamMatchId, result.title, result.startAt, result.endAt);
      }
      if (dto.startsAt !== undefined) {
        if (result.startAt !== null) {
          await scheduleLeagueResultEntryReminder(tx, { teamMatchId, startAt: result.startAt });
          if (teamMatch.startAt === null && result.hostTeamId !== null && result.approvedApplicantTeamId !== null) {
            await upsertSchedule(tx, result.hostTeamId, teamMatchId, result.title, result.startAt, result.endAt);
            await upsertSchedule(tx, result.approvedApplicantTeamId, teamMatchId, result.title, result.startAt, result.endAt);
          } else {
            // 그룹 B 감사 결함 5 후속: createFixturesInTx가 이제 양 팀 스케줄을 만들어 두므로,
            // 여기서 시작 시각만 바꾸고 스케줄을 그대로 두면 캘린더 시각이 대진 시각과 어긋난다
            // (team-matches.service.ts:593의 동일 패턴). syncTeamMatchScheduleInTx는 teamMatchId
            // 기준으로 SCHEDULED 상태인 스케줄을 전부(호스트+원정 최대 2건) 갱신한다.
            await syncTeamMatchScheduleInTx(tx, teamMatchId, result.title, result.startAt, result.endAt);
          }
        } else {
          await cascadeCancelTeamMatchSchedulesInTx(tx, teamMatchId, 'LEAGUE_FIXTURE_SCHEDULE_REMOVED');
        }
        // 시각이 바뀌면 결장 기간·팀 경기 순서가 달라진다 — 양 팀 명단 재계산 이벤트를 남긴다.
        await enqueueRosterResync(
          tx,
          competitionTeamTargets(leagueId, [result.hostTeamId, result.approvedApplicantTeamId]),
        );
        // 옮긴 경기 때문에 이 경기와 다른 경기들의 주차가 바뀌었을 수 있다 — 저장된 제목을 다시 맞춘다.
        await syncLeagueFixtureWeekTitles(tx, leagueId);
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.update_fixture',
          targetType: 'team_match',
          targetId: teamMatchId,
          afterJson: {
            startAt: result.startAt?.toISOString() ?? null,
            endAt: result.endAt !== null ? result.endAt.toISOString() : null,
            placeName: result.placeName,
            fieldId: result.fieldId,
            title: result.title,
            ...(teamsChanged ? { homeTeamId: result.hostTeamId, awayTeamId: result.approvedApplicantTeamId } : {}),
          },
        },
        tx,
      );
      return result;
    }, {
      timeout: 45_000, // 템플릿·재생성이 같은 경기 행을 45초까지 쥘 수 있다 — 그 대기 한도(리그 행은 기다리지 않는다)
      maxWait: 5_000,
    });
    return {
      teamMatchId: updated.id,
      title: updated.title,
      homeTeamId: updated.hostTeamId,
      awayTeamId: updated.approvedApplicantTeamId,
      startAt: updated.startAt,
      endAt: updated.endAt,
      placeName: updated.placeName,
      fieldId: updated.fieldId,
      placeAddress: updated.placeAddress,
      place: toPlaceView(updated),
    };
  }

  /**
   * 경기 팀 바꾸기. 자리(템플릿) 방식이 아닌 경기도 운영자가 홈·원정을 고치거나 `null` 로 비울 수 있다 —
   * 실제 변경은 자리 배정과 같은 `assignLeagueFixtureSideInTx`(사이드·팀 일정·신청서·명단 정리,
   * 시작 전·결과 없는 경기만)가 한다. 홈·원정을 맞바꾸면 원정을 먼저 비워야 "같은 팀끼리" 검사에 걸리지 않는다.
   * 바뀐 게 있으면 true.
   */
  private async changeFixtureTeamsInTx(
    tx: Prisma.TransactionClient,
    admin: V1ActiveAdmin,
    teamMatch: { id: string; hostTeamId: string | null; approvedApplicantTeamId: string | null; homeSlotId: string | null; awaySlotId: string | null; leagueId: string | null },
    dto: Pick<UpdateLeagueFixtureDto, 'homeTeamId' | 'awayTeamId'>,
  ): Promise<boolean> {
    const nextHome = dto.homeTeamId === undefined ? teamMatch.hostTeamId : dto.homeTeamId;
    const nextAway = dto.awayTeamId === undefined ? teamMatch.approvedApplicantTeamId : dto.awayTeamId;
    if (nextHome === teamMatch.hostTeamId && nextAway === teamMatch.approvedApplicantTeamId) return false;
    if (nextHome !== null && nextHome === nextAway) {
      throw new BadRequestException({ code: 'FIXTURE_SAME_TEAM', message: '같은 팀끼리 경기를 만들 수 없어요.' });
    }
    if ((teamMatch.homeSlotId !== null && nextHome !== teamMatch.hostTeamId) || (teamMatch.awaySlotId !== null && nextAway !== teamMatch.approvedApplicantTeamId)) {
      throw new ConflictException({ code: 'SLOT_LINKED', message: '자리 방식으로 만든 경기는 일정 보드의 자리에서 팀을 바꿔 주세요.' });
    }
    const teamIds = [nextHome, nextAway].filter((id): id is string => id !== null);
    const registrations = teamIds.length === 0
      ? []
      : await tx.v1TournamentRegistration.findMany({
          where: { tournamentId: teamMatch.leagueId!, status: 'confirmed', teamId: { in: teamIds } },
          select: { id: true, teamId: true },
        });
    const registrationOf = (teamId: string) => {
      const registration = registrations.find((row) => row.teamId === teamId);
      if (registration === undefined) {
        throw new BadRequestException({ code: 'LEAGUE_TEAM_INVALID', message: '이 리그에 참가 확정된 팀만 고를 수 있어요.' });
      }
      return registration.id;
    };
    const deps = { games: this.games };
    const assign = (side: 'HOME' | 'AWAY', registrationId: string | null) =>
      assignLeagueFixtureSideInTx(tx, deps, admin, { teamMatchId: teamMatch.id, side, registrationId });
    let awayCleared = false;
    if (nextHome !== teamMatch.hostTeamId && nextHome !== null && nextHome === teamMatch.approvedApplicantTeamId) {
      await assign('AWAY', null);
      awayCleared = true;
    }
    if (nextHome !== teamMatch.hostTeamId) {
      await assign('HOME', nextHome === null ? null : registrationOf(nextHome));
    }
    const awayAlreadyMatches = awayCleared ? nextAway === null : nextAway === teamMatch.approvedApplicantTeamId;
    if (!awayAlreadyMatches) {
      await assign('AWAY', nextAway === null ? null : registrationOf(nextAway));
    }
    return true;
  }

  async swapFixturePair(user: V1AuthUser, leagueId: string, first: string, second: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    if (first === second) throw new BadRequestException({ code: 'SAME_FIXTURE', message: '서로 다른 두 경기를 골라 주세요.' });
    const ids = [first, second].sort();
    return this.prisma.$transaction(async (tx) => {
      await assertLeagueNotEndedUnderShareLockInTx(tx, leagueId);
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
      const rows = await tx.v1TeamMatch.findMany({
        where: { leagueId, id: { in: ids }, deletedAt: null },
        orderBy: { id: 'asc' },
        select: {
          id: true, leagueId: true, status: true, hostTeamId: true, approvedApplicantTeamId: true,
          homeSlotId: true, awaySlotId: true,
          game: { select: { state: true, currentOfficialRevisionId: true, resultRevisions: { take: 1, select: { id: true } } } },
        },
      });
      if (rows.length !== 2 || rows.some(row => row.status !== 'matched' || row.game?.state !== 'SCHEDULED' ||
        row.game.currentOfficialRevisionId || row.game.resultRevisions.length)) {
        throw new ConflictException({ code: 'FIXTURE_NOT_SWAPPABLE', message: '같은 리그에서 시작 전이고 결과가 없는 두 경기만 교환할 수 있어요.' });
      }
      for (const [index, row] of rows.entries()) {
        const other = rows[1 - index];
        // 두 경기의 자리 연결도 함께 이동한다. 다른 경기에서 같은 자리를 쓰는 팀은 그대로 둔다.
        await tx.v1TeamMatch.update({ where: { id: row.id }, data: {
          homeSlotId: other.homeSlotId, awaySlotId: other.awaySlotId,
        } });
        await this.changeFixtureTeamsInTx(tx, admin, { ...row, homeSlotId: null, awaySlotId: null },
          { homeTeamId: other.hostTeamId, awayTeamId: other.approvedApplicantTeamId });
      }
      const pairs = rows.map(({ id, hostTeamId, approvedApplicantTeamId, homeSlotId, awaySlotId }) =>
        ({ id, hostTeamId, approvedApplicantTeamId, homeSlotId, awaySlotId }));
      await this.adminContext.logAdminAction(admin, {
        action: 'league_match.swap_fixture_pair', targetType: 'team_match', targetId: first,
        beforeJson: { pairs }, afterJson: { pairs: pairs.map(({ id }, i) => ({ ...pairs[1 - i], id })) },
      }, tx);
      return { teamMatchIds: ids };
    }, { timeout: 20000 });
  }

  /**
   * 한 경기의 홈 ↔ 원정을 원자적으로 맞바꾼다 — 자리 연결(슬롯) 경기와 수동 경기 모두 지원한다.
   * 시작 전(SCHEDULED)·공식 결과 없음·미취소/미완료 경기에서만 허용한다.
   */
  async swapFixtureSides(user: V1AuthUser, leagueId: string, teamMatchId: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const existing = await this.prisma.v1TeamMatch.findFirst({
      where: { id: teamMatchId, leagueId, deletedAt: null },
      select: { id: true },
    });
    if (existing === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '이 리그의 대진이 아니에요.' });
    }

    return this.prisma.$transaction(async (tx) => {
      await assertLeagueNotEndedInTx(tx, leagueId);
      const gameRows = await tx.$queryRaw<Array<{ id: string; state: string; currentOfficialRevisionId: string | null }>>`
        SELECT id, state::text AS state, current_official_revision_id AS "currentOfficialRevisionId"
        FROM v1_games WHERE team_match_id = ${teamMatchId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ${teamMatchId} FOR UPDATE`;

      const teamMatch = await tx.v1TeamMatch.findFirst({
        where: { id: teamMatchId, leagueId, deletedAt: null },
        select: {
          id: true,
          status: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          homeSlotId: true,
          awaySlotId: true,
        },
      });
      if (teamMatch === null || gameRows.length !== 1) {
        throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '리그 경기를 찾을 수 없어요.' });
      }
      const game = gameRows[0];
      if (teamMatch.status === 'cancelled' || teamMatch.status === 'completed') {
        throw new ConflictException({
          code: 'FIXTURE_NOT_SWAPPABLE',
          message: '취소됐거나 끝난 경기는 홈·원정을 바꿀 수 없어요.',
        });
      }
      if (game.state !== 'SCHEDULED' || game.currentOfficialRevisionId !== null) {
        throw new ConflictException({
          code: 'FIXTURE_HAS_RESULT',
          message: '진행 중이거나 결과가 확정된 경기는 홈·원정을 바꿀 수 없어요.',
        });
      }

      const nextHostTeamId = teamMatch.approvedApplicantTeamId;
      const nextAwayTeamId = teamMatch.hostTeamId;
      const nextHomeSlotId = teamMatch.awaySlotId;
      const nextAwaySlotId = teamMatch.homeSlotId;

      await tx.v1TeamMatch.update({
        where: { id: teamMatchId },
        data: {
          hostTeamId: nextHostTeamId,
          approvedApplicantTeamId: nextAwayTeamId,
          homeSlotId: nextHomeSlotId,
          awaySlotId: nextAwaySlotId,
        },
      });

      const details = await tx.v1TournamentMatchDetails.findUnique({
        where: { teamMatchId },
        select: {
          homeRegistrationId: true,
          awayRegistrationId: true,
          homeDisplayLabel: true,
          awayDisplayLabel: true,
        },
      });
      if (details !== null) {
        await tx.v1TournamentMatchDetails.update({
          where: { teamMatchId },
          data: {
            homeRegistrationId: details.awayRegistrationId,
            awayRegistrationId: details.homeRegistrationId,
            homeDisplayLabel: details.awayDisplayLabel,
            awayDisplayLabel: details.homeDisplayLabel,
          },
        });
      }

      await this.swapGameSidesInTx(tx, game.id);

      // 승인 신청서는 원정(`approvedApplicantTeamId`)에 연결된다 — 이전 원정을 철회하고 새 원정을 승인 상태로 맞춘다.
      if (teamMatch.approvedApplicantTeamId !== null) {
        await tx.v1TeamMatchApplication.updateMany({
          where: { teamMatchId, applicantTeamId: teamMatch.approvedApplicantTeamId, status: 'approved' },
          data: { status: 'withdrawn', withdrawnAt: new Date() },
        });
      }
      if (nextAwayTeamId !== null) {
        const now = new Date();
        await tx.v1TeamMatchApplication.upsert({
          where: { teamMatchId_applicantTeamId: { teamMatchId, applicantTeamId: nextAwayTeamId } },
          create: {
            teamMatchId,
            applicantTeamId: nextAwayTeamId,
            appliedByUserId: admin.userId,
            status: 'approved',
            reviewedByUserId: admin.userId,
            reviewedAt: now,
            message: LEAGUE_APPLICATION_MESSAGE,
          },
          update: { status: 'approved', reviewedByUserId: admin.userId, reviewedAt: now, withdrawnAt: null },
        });
      }

      await assertLeagueNotEndedUnderShareLockInTx(tx, leagueId);
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.swap_fixture_sides',
          targetType: 'team_match',
          targetId: teamMatchId,
          beforeJson: {
            homeTeamId: teamMatch.hostTeamId,
            awayTeamId: teamMatch.approvedApplicantTeamId,
            homeSlotId: teamMatch.homeSlotId,
            awaySlotId: teamMatch.awaySlotId,
          },
          afterJson: {
            homeTeamId: nextHostTeamId,
            awayTeamId: nextAwayTeamId,
            homeSlotId: nextHomeSlotId,
            awaySlotId: nextAwaySlotId,
          },
        },
        tx,
      );

      return {
        leagueId,
        teamMatchId,
        homeTeamId: nextHostTeamId,
        awayTeamId: nextAwayTeamId,
        homeSlotId: nextHomeSlotId,
        awaySlotId: nextAwaySlotId,
      };
    }, { timeout: 45_000, maxWait: 5_000 });
  }

  /**
   * `v1_game_sides` 는 `(game_id, side_key)` 가 non-deferrable 유니크 인덱스라 `side_key` 를 직접 맞바꾸면
   * 23505 가 난다. 두 사이드 행의 `teamId`·표시명과 `sideId` 에 매달린 라인업·참가자·조정·GK·전술보드를 함께 맞바꾼다.
   */
  private async swapGameSidesInTx(tx: Prisma.TransactionClient, gameId: string): Promise<void> {
    const sides = await tx.v1GameSide.findMany({
      where: { gameId },
      select: { id: true, sideKey: true, teamId: true, displayNameSnapshot: true },
    });
    const homeSide = sides.find((side) => side.sideKey === V1GameSideKey.HOME);
    const awaySide = sides.find((side) => side.sideKey === V1GameSideKey.AWAY);
    if (homeSide === undefined || awaySide === undefined) {
      throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_SIDE_MISSING', message: '경기의 게임 사이드를 찾을 수 없어요.' });
    }

    const prevHomeTeamId = homeSide.teamId;
    const prevAwayTeamId = awaySide.teamId;
    const nextHomeDisplay = prevAwayTeamId === null ? '홈 팀 미정' : awaySide.displayNameSnapshot;
    const nextAwayDisplay = prevHomeTeamId === null ? '어웨이 팀 미정' : homeSide.displayNameSnapshot;

    await tx.v1GameSide.update({
      where: { id: homeSide.id },
      data: { teamId: prevAwayTeamId, displayNameSnapshot: nextHomeDisplay },
    });
    await tx.v1GameSide.update({
      where: { id: awaySide.id },
      data: { teamId: prevHomeTeamId, displayNameSnapshot: nextAwayDisplay },
    });

    const tempSideId = `swap:${randomUUID()}`;
    await tx.v1GameLineup.updateMany({ where: { gameId, sideId: homeSide.id }, data: { sideId: tempSideId } });
    await tx.v1GameLineup.updateMany({ where: { gameId, sideId: awaySide.id }, data: { sideId: homeSide.id } });
    await tx.v1GameLineup.updateMany({ where: { gameId, sideId: tempSideId }, data: { sideId: awaySide.id } });

    await tx.v1GameParticipant.updateMany({ where: { gameId, sideId: homeSide.id }, data: { sideId: tempSideId } });
    await tx.v1GameParticipant.updateMany({ where: { gameId, sideId: awaySide.id }, data: { sideId: homeSide.id } });
    await tx.v1GameParticipant.updateMany({ where: { gameId, sideId: tempSideId }, data: { sideId: awaySide.id } });

    const adjustments = await tx.v1GameRosterAdjustment.findMany({
      where: { gameId, sideId: { in: [homeSide.id, awaySide.id] } },
      select: { id: true, sideId: true },
    });
    for (const adjustment of adjustments) {
      await tx.v1GameRosterAdjustment.update({
        where: { id: adjustment.id },
        data: { sideId: adjustment.sideId === homeSide.id ? awaySide.id : homeSide.id },
      });
    }

    const roles = await tx.v1GameRosterRole.findMany({
      where: { gameId, sideId: { in: [homeSide.id, awaySide.id] } },
      select: { sideId: true, teamId: true, userId: true },
    });
    for (const role of roles) {
      await tx.v1GameRosterRole.update({
        where: { gameId_sideId_teamId_userId: { gameId, sideId: role.sideId, teamId: role.teamId, userId: role.userId } },
        data: { sideId: role.sideId === homeSide.id ? awaySide.id : homeSide.id },
      });
    }

    const boards = await tx.v1TeamTacticsBoard.findMany({
      where: { gameId, sideId: { in: [homeSide.id, awaySide.id] } },
      select: { id: true, sideId: true, teamId: true, formation: true, updatedByUserId: true },
    });
    if (boards.length === 1) {
      const board = boards[0];
      await tx.v1TeamTacticsBoard.update({
        where: { id: board.id },
        data: { sideId: board.sideId === homeSide.id ? awaySide.id : homeSide.id },
      });
    } else if (boards.length === 2) {
      const [first, second] = boards;
      const [firstEntries, secondEntries] = await Promise.all([
        tx.v1TeamTacticsBoardEntry.findMany({ where: { boardId: first.id }, select: { id: true } }),
        tx.v1TeamTacticsBoardEntry.findMany({ where: { boardId: second.id }, select: { id: true } }),
      ]);
      await tx.v1TeamTacticsBoard.update({
        where: { id: first.id },
        data: { teamId: second.teamId, formation: second.formation, updatedByUserId: second.updatedByUserId, version: { increment: 1 } },
      });
      await tx.v1TeamTacticsBoard.update({
        where: { id: second.id },
        data: { teamId: first.teamId, formation: first.formation, updatedByUserId: first.updatedByUserId, version: { increment: 1 } },
      });
      if (firstEntries.length > 0) {
        await tx.v1TeamTacticsBoardEntry.updateMany({ where: { id: { in: firstEntries.map((entry) => entry.id) } }, data: { boardId: second.id } });
      }
      if (secondEntries.length > 0) {
        await tx.v1TeamTacticsBoardEntry.updateMany({ where: { id: { in: secondEntries.map((entry) => entry.id) } }, data: { boardId: first.id } });
      }
    }

    await tx.v1Game.update({ where: { id: gameId }, data: { version: { increment: 1 } } });
  }

  /**
   * 정규 리그 대진 전체 초기화 — 시작 전·결과 없는 경기만 취소+소프트삭제하고 자리·조를 비워 0경기로 되돌린다.
   * 시작했거나 결과(공식 또는 초안)가 있는 경기가 하나라도 있으면 409 BRACKET_LOCKED 로 막는다.
   */
  async resetFixtures(user: V1AuthUser, leagueId: string) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const result = await this.prisma.$transaction(async (tx) => {
      await lockCompetitionForBracketMutationInTx(tx, { id: leagueId, kind: 'regular_league' });
      const existing = await tx.v1TeamMatch.findMany({
        where: { leagueId, deletedAt: null },
        select: {
          id: true,
          status: true,
          title: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          homeSlotId: true,
          awaySlotId: true,
        },
        orderBy: { id: 'asc' },
      });
      if (existing.length > 0) {
        const games = await tx.$queryRaw<Array<{ state: string; currentOfficialRevisionId: string | null; revisionCount: number }>>`
          SELECT game.state::text AS state,
                 game.current_official_revision_id AS "currentOfficialRevisionId",
                 (SELECT COUNT(*)::int FROM v1_game_result_revisions revision WHERE revision.game_id = game.id) AS "revisionCount"
          FROM v1_games game
          WHERE game.team_match_id = ANY(${existing.map((fixture) => fixture.id)}::text[])
          ORDER BY game.id
          FOR UPDATE OF game`;
        if (games.some((game) => game.state !== 'SCHEDULED' || game.currentOfficialRevisionId !== null || game.revisionCount > 0)) {
          throw new ConflictException({
            code: 'BRACKET_LOCKED',
            message: '이미 시작했거나 결과가 있는 경기가 있어 대진 일정을 초기화할 수 없어요.',
          });
        }
      }

      const uncancelled = existing.filter((fixture) => fixture.status !== 'cancelled');
      const uncancelledIds = uncancelled.map((fixture) => fixture.id);
      const notices = uncancelled
        .filter((fixture) => !isUnfilledSlotFixture({ ...fixture, leagueId }))
        .map((fixture) => ({
          id: fixture.id,
          title: fixture.title,
          hostTeamId: fixture.hostTeamId,
          approvedApplicantTeamId: fixture.approvedApplicantTeamId,
        }));
      await this.cancelLeagueFixtureRowsBatchInTx(tx, uncancelledIds, RESET_FIXTURES_CANCEL_REASON);
      if (existing.length > 0) {
        await tx.v1TeamMatch.updateMany({
          where: { id: { in: existing.map((fixture) => fixture.id) }, deletedAt: null },
          data: { deletedAt: new Date(), homeSlotId: null, awaySlotId: null },
        });
      }

      const deletedSlots = await tx.v1TournamentSlot.deleteMany({ where: { tournamentId: leagueId } });
      const groups = await tx.v1TournamentGroup.findMany({
        where: { tournamentId: leagueId },
        select: { id: true },
      });
      let deletedGroups = 0;
      if (groups.length > 0) {
        const groupIds = groups.map((group) => group.id);
        await tx.v1TournamentMatchAdvancementEdge.deleteMany({ where: { tournamentId: leagueId } });
        await tx.v1TournamentMatchDetails.updateMany({
          where: { tournamentId: leagueId },
          data: { groupId: null, parentTeamMatchId: null },
        });
        await tx.v1TournamentStanding.deleteMany({ where: { groupId: { in: groupIds } } });
        await tx.v1TournamentGroupTeam.deleteMany({ where: { groupId: { in: groupIds } } });
        await tx.v1TournamentByeSlot.deleteMany({ where: { groupId: { in: groupIds } } });
        deletedGroups = (await tx.v1TournamentGroup.deleteMany({ where: { id: { in: groupIds } } })).count;
      }

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.reset_fixtures',
          targetType: 'league_match',
          targetId: leagueId,
          afterJson: {
            deletedFixtures: existing.length,
            deletedSlots: deletedSlots.count,
            deletedGroups,
          },
        },
        tx,
      );

      return {
        deletedFixtures: existing.length,
        deletedSlots: deletedSlots.count,
        deletedGroups,
        notices,
      };
    }, { timeout: 45_000, maxWait: 5_000 });

    if (result.notices.length > 0) {
      this.notifyFixturesCancelled(leagueId, result.notices, RESET_FIXTURES_CANCEL_REASON);
    }
    return {
      leagueId,
      deletedCount: result.deletedFixtures,
      deletedFixtures: result.deletedFixtures,
      deletedSlots: result.deletedSlots,
      deletedGroups: result.deletedGroups,
    };
  }

  /**
   * 경기 삭제 — 취소하고 대진표에서 숨긴다(`deletedAt`). Game·결과·감사 이력은 지우지 않는다(FK·기록 보존).
   * 순위·자동 종료·개인 기록은 이미 취소 경기를 빼고 세므로 "취소 + 숨김"이면 집계가 그대로 맞는다.
   * 시작했거나 결과가 있는 경기는 먼저 취소해야 한다 — 기록이 있는 경기를 한 번에 지우지 않게 하는 두 단계다.
   */
  async deleteFixture(user: V1AuthUser, leagueId: string, teamMatchId: string, dto: DeleteLeagueFixtureDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const teamMatch = await this.prisma.v1TeamMatch.findFirst({ where: { id: teamMatchId, leagueId, deletedAt: null } });
    if (teamMatch === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '이 리그의 대진이 아니에요.' });
    }
    const wasCancelled = teamMatch.status === 'cancelled';
    const leagueCompleted = await this.prisma.$transaction(async (tx) => {
      if (!wasCancelled) {
        // 콘솔 명령과 같은 게임 행 락을 잡은 뒤 판정한다 — 밖에서 읽고 지나가면 그 사이 시작·결과 확정된 경기를 숨긴다.
        const games = await tx.$queryRaw<Array<{ state: string; currentOfficialRevisionId: string | null; revisionCount: number }>>`
          SELECT game.state::text AS state,
                 game.current_official_revision_id AS "currentOfficialRevisionId",
                 (SELECT COUNT(*)::int FROM v1_game_result_revisions revision WHERE revision.game_id = game.id) AS "revisionCount"
          FROM v1_games game
          WHERE game.team_match_id = ${teamMatchId}
          FOR UPDATE OF game`;
        if (games.some((game) => game.state !== 'SCHEDULED' || game.currentOfficialRevisionId !== null || game.revisionCount > 0)) {
          throw new ConflictException({
            code: 'LEAGUE_FIXTURE_NOT_DELETABLE',
            message: '시작했거나 결과가 있는 경기는 바로 삭제할 수 없어요. 먼저 경기를 취소한 뒤 삭제해 주세요.',
          });
        }
        await this.cancelLeagueFixtureRowInTx(tx, teamMatchId, dto.reason);
      }
      const hidden = await tx.v1TeamMatch.updateMany({ where: { id: teamMatchId, deletedAt: null }, data: { deletedAt: new Date() } });
      if (hidden.count !== 1) {
        throw new ConflictException({ code: 'LEAGUE_FIXTURE_CHANGED', message: '경기가 방금 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }
      // 지운 경기만 있던 주가 사라지면 뒤 주차가 당겨진다 — 저장된 제목을 다시 맞춘다.
      await syncLeagueFixtureWeekTitles(tx, leagueId);
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.delete_fixture',
          targetType: 'team_match',
          targetId: teamMatchId,
          reason: dto.reason,
          fromStatus: teamMatch.status,
          toStatus: 'cancelled',
          beforeJson: {
            title: teamMatch.title,
            startAt: teamMatch.startAt?.toISOString() ?? null,
            homeTeamId: teamMatch.hostTeamId,
            awayTeamId: teamMatch.approvedApplicantTeamId,
          },
          afterJson: { deleted: true },
        },
        tx,
      );
      if (wasCancelled) return false;
      // 취소와 같은 후처리 — 남은 빈 경기·미확정 경기가 사라져 자리가 다 차거나 리그가 끝날 수 있다.
      await promoteLeagueWhenSlotsFilledInTx(tx, leagueId);
      return this.leagueCompletion.settle(tx, leagueId, 'remaining_fixture_cancelled');
    });
    if (!wasCancelled && !isUnfilledSlotFixture(teamMatch)) {
      this.notifyFixturesCancelled(
        leagueId,
        [{ id: teamMatch.id, title: teamMatch.title, hostTeamId: teamMatch.hostTeamId, approvedApplicantTeamId: teamMatch.approvedApplicantTeamId }],
        dto.reason,
      );
    }
    return { teamMatchId, deleted: true as const, leagueCompleted };
  }

  // R6/D-3: 전 대진이 확정되면 리그는 자동으로 completed 전이한다(LeagueCompletionProjectionService).
  // 이 메서드는 그 결과를 정정해야 할 때(오심 정정 등)를 위한 운영자 역전이다.
  /**
   * '접수 시작하기' — 대회와 같이 status 를 `open`(접수 중)으로 바꾼다(2026-10-27 사용자 확정).
   *
   * 신청·제출·확정은 대회 서비스를 그대로 지나고, 그 서비스들이 보는 것은 `status === 'open'` 과
   * 마감 시각이다(`registration-window.ts`). 그래서 여는 것은 곧 그 두 값을 놓는 것이다.
   *
   * - 시작 전(초안·마감)에서만 연다. 이미 접수 중이면 마감만 바꾼다.
   * - 시작한 리그는 열지 않는다 — 리그 시작이 곧 신청 마감이다. 시즌 중 합류는 운영자가 직접 넣는다.
   * - 보류 중에는 열지 않는다. 보류를 풀면 보류 전 상태(접수 중이었다면 접수 중)로 돌아간다.
   * - 마감은 생략하면 그대로 두고, null 이면 마감 없이 '접수 마감하기'까지 받는다. 이미 지난 마감으로는
   *   열지 않는다 — 열자마자 `REGISTRATION_DEADLINE_PASSED` 로 막혀 "열었는데 아무도 못 신청" 이 된다.
   */
  async openRegistration(user: V1AuthUser, leagueId: string, dto: OpenLeagueRegistrationDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const opened = await this.prisma.$transaction(async (tx) => {
      // `deletedAt` 을 필터가 아니라 값으로 읽는다 — 삭제된 리그와 없는 리그는 운영자에게 다른 사건이다.
      const league = await findTournamentOnSurface(tx, ['regular_league'], {
        where: { id: leagueId },
        select: { id: true, title: true, status: true, deletedAt: true, registrationDeadlineAt: true, previousLeagueId: true },
      });
      if (league === null) {
        throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
      }
      if (league.deletedAt !== null) {
        throw new ConflictException({
          code: 'LEAGUE_MIRROR_MISSING',
          message: '이 리그는 아직 통합 대회 축에 올라오지 않아 신청을 열 수 없어요.',
        });
      }
      if (league.status === 'on_hold') {
        throw new ConflictException({
          code: 'LEAGUE_ON_HOLD',
          message: '보류 중인 리그는 신청을 열 수 없어요. 보류를 먼저 풀어 주세요.',
        });
      }
      if (!LEAGUE_REGISTRATION_OPENABLE_STATUSES.includes(league.status)) {
        throw new ConflictException({
          code: 'LEAGUE_REGISTRATION_NOT_ALLOWED',
          message: league.status === 'in_progress'
            ? '시작한 리그는 참가 신청을 열 수 없어요. 팀은 참가팀 관리에서 직접 넣어 주세요.'
            : '끝났거나 취소된 리그는 참가 신청을 열 수 없어요.',
        });
      }

      const deadline = dto.registrationDeadlineAt === undefined
        ? league.registrationDeadlineAt
        : dto.registrationDeadlineAt === null ? null : new Date(dto.registrationDeadlineAt);
      if (deadline !== null && deadline.getTime() <= Date.now()) {
        throw new UnprocessableEntityException({
          code: 'LEAGUE_REGISTRATION_DEADLINE_PAST',
          message: dto.registrationDeadlineAt === undefined
            ? '신청 마감이 이미 지났어요. 새 마감을 정하거나 마감 없이 열어 주세요.'
            : '신청 마감은 지금보다 뒤여야 해요.',
        });
      }

      // 읽은 status 를 조건에 건다 — 그 사이 시작·보류가 끼어들면 열지 않는다.
      const opened = await tx.v1Tournament.updateMany({
        where: { id: leagueId, kind: 'regular_league', deletedAt: null, status: league.status },
        data: { status: 'open', registrationDeadlineAt: deadline },
      });
      if (opened.count !== 1) {
        throw new ConflictException({ code: 'LEAGUE_STATE_CHANGED', message: '리그 상태가 방금 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }

      await this.adminContext.logAdminAction(admin, {
        action: 'league_match.open_registration',
        targetType: 'league_match',
        targetId: leagueId,
        reason: null,
        // 이미 접수 중이면 마감만 바뀐 것이라 상태 전이 기록을 남기지 않는다.
        ...(league.status === 'open' ? {} : { fromStatus: league.status, toStatus: 'open' }),
        beforeJson: { registrationDeadlineAt: league.registrationDeadlineAt?.toISOString() ?? null },
        afterJson: { registrationDeadlineAt: deadline?.toISOString() ?? null },
      }, tx);

      return {
        response: {
          leagueId,
          lifecycleStatus: 'open' as const,
          registrationOpen: true as const,
          registrationDeadlineAt: deadline?.toISOString() ?? null,
        },
        // 마감만 바꾼 재호출(이미 접수 중)은 '신청이 열렸다'가 아니다 — 처음 열릴 때만 지난 시즌 팀에 알린다.
        justOpened: league.status !== 'open',
        title: league.title,
        previousLeagueId: league.previousLeagueId,
      };
    });
    if (opened.justOpened && opened.previousLeagueId !== null) {
      this.notifyNextSeasonRegistrationOpened(leagueId, opened.title, opened.previousLeagueId);
    }
    return opened.response;
  }

  /**
   * 독립 리그의 다음 시즌 접수 시작 알림(2026-11-03 사용자 선택). 지난 시즌 확정 팀 중 이 리그에 아직 살아 있는 신청이
   * 없는 팀의 팀장·매니저에게 보낸다. 받는 사람마다 한 번뿐이다(businessKey) — 접수를 닫았다 다시 열어도 또 보내지 않는다.
   * 커밋 뒤에 부른다(다른 리그 알림과 같다 — emitToManyDeferred 는 트랜잭션과 무관한 fire-and-forget).
   */
  private notifyNextSeasonRegistrationOpened(leagueId: string, leagueTitle: string, previousLeagueId: string): void {
    this.notifications.emitToManyDeferred(
      async () => {
        const [previousTeams, applied] = await Promise.all([
          this.prisma.v1TournamentRegistration.findMany({
            where: { tournamentId: previousLeagueId, status: 'confirmed' },
            select: { teamId: true },
          }),
          this.prisma.v1TournamentRegistration.findMany({
            where: { tournamentId: leagueId, status: { not: 'cancelled' } },
            select: { teamId: true },
          }),
        ]);
        const appliedTeamIds = new Set(applied.map((row) => row.teamId));
        const teamIds = previousTeams.map((row) => row.teamId).filter((teamId) => !appliedTeamIds.has(teamId));
        if (teamIds.length === 0) return [];
        const managers = await this.prisma.v1TeamMembership.findMany({
          where: { teamId: { in: teamIds }, status: 'active', role: { in: ['owner', 'manager'] } },
          select: { userId: true },
        });
        return [...new Set(managers.map((member) => member.userId))];
      },
      'league_next_season_registration_opened',
      leagueId,
      `"${leagueTitle}" 다음 시즌 신청이 열렸어요. 지난 시즌에 함께한 팀이라면 바로 재참가 신청할 수 있어요.`,
      { businessKey: `league-next-season-open:${leagueId}` },
    );
  }

  /**
   * 리그 징계(출전정지) 규정을 켜고 끈다. **옵트인이고, 경기가 시작되면 잠긴다.**
   *
   * 왜 잠그는가: 규정은 **이미 치른 경기의 카드까지 소급해서** 센다
   * (`readSuspensionVerdicts` 는 리그 전체 경기를 순서대로 훑는다). 리그가 굴러가는
   * 도중에 값을 바꾸면 어제까지 멀쩡히 뛴 선수가 오늘 갑자기 정지되거나, 반대로 정지
   * 중이던 선수가 풀린다 — 참가팀이 납득할 수 없는 변경이라 시작 전에만 허용한다.
   *
   * 취소된 경기는 잠금 사유가 아니다 — 치르지 않았으므로 카드가 없고, 소급의 대상도
   * 아니다. `LIVE`·`PAUSED`·`ENDED` 만 "시작했다"로 센다.
   */
  async updateDiscipline(user: V1AuthUser, leagueId: string, dto: UpdateLeagueDisciplineDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await findTournamentOnSurface(this.prisma, ['regular_league'], {
      where: { id: leagueId, deletedAt: null },
      select: { id: true, yellowAccumulationLimit: true, redCardSuspensionMatches: true, teamFoulThreshold: true, showTeamFouls: true },
    });
    if (league === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
    }

    // 잠금은 **출전정지 규정을 바꾸는 요청에만** 건다. 팀 파울 경고 기준은 화면 안내일 뿐 이미 치른 경기를
    // 소급해서 바꾸지 않으므로, 리그가 굴러가는 도중에도 바꿀 수 있어야 한다(중간 수정 요구).
    const touchesSuspensionRules = dto.yellowAccumulationLimit !== undefined || dto.redCardSuspensionMatches !== undefined;
    const startedGames = touchesSuspensionRules
      ? await this.prisma.v1Game.count({
          where: {
            teamMatch: { leagueId, deletedAt: null },
            state: { in: ['LIVE', 'PAUSED', 'ENDED'] },
          },
        })
      : 0;
    if (startedGames > 0) {
      throw new ConflictException({
        code: 'LEAGUE_DISCIPLINE_LOCKED',
        message: '이미 시작한 경기가 있어 출전정지 규정을 바꿀 수 없어요. 규정은 리그 첫 경기 전에만 정할 수 있어요.',
      });
    }

    // `undefined`(필드 미전송)와 `null`(규정 끄기)을 **구분한다** — 한쪽 값만 바꾸려는
    // 요청이 다른 쪽을 조용히 지우면 안 된다.
    const data: {
      yellowAccumulationLimit?: number | null;
      redCardSuspensionMatches?: number | null;
      teamFoulThreshold?: number | null;
      showTeamFouls?: boolean;
    } = {};
    if (dto.yellowAccumulationLimit !== undefined) data.yellowAccumulationLimit = dto.yellowAccumulationLimit;
    if (dto.redCardSuspensionMatches !== undefined) data.redCardSuspensionMatches = dto.redCardSuspensionMatches;
    if (dto.teamFoulThreshold !== undefined) data.teamFoulThreshold = dto.teamFoulThreshold;
    if (dto.showTeamFouls !== undefined) data.showTeamFouls = dto.showTeamFouls;

    if (Object.keys(data).length > 0) {
      // `updateMany` + `kind` 가드인 이유는 이 파일의 다른 dual-write 와 같다 — `update` 는
      // `where` 에 unique 필드만 받아 `kind` 를 못 걸어서, 같은 id 의 **진짜 대회**가 있으면
      // 덮어쓴다.
      await this.prisma.v1Tournament.updateMany({
        where: { id: leagueId, kind: 'regular_league', deletedAt: null },
        data,
      });
      await this.adminContext.logAdminAction(admin, {
        action: 'league_match.update_discipline',
        targetType: 'league_match',
        targetId: leagueId,
        reason: null,
        fromStatus: undefined,
        toStatus: undefined,
      });
    }

    // **`??` 로 폴백하면 안 된다.** 요청에서 `undefined`(미전송)와 `null`(규정 끄기)을
    // 갈라 놓고 응답에서 합치면, 클라이언트가 규정을 끄려고 `null` 을 보내도 **응답은
    // 기존 값**으로 돌아온다 — 화면이 응답을 정본으로 쓰면 껐는데 안 꺼진 것으로 보인다.
    // 보낸 키는 보낸 값 그대로, 안 보낸 키만 기존 값을 돌려준다.
    return {
      leagueId,
      yellowAccumulationLimit:
        dto.yellowAccumulationLimit !== undefined
          ? (dto.yellowAccumulationLimit ?? null)
          : league.yellowAccumulationLimit,
      redCardSuspensionMatches:
        dto.redCardSuspensionMatches !== undefined
          ? (dto.redCardSuspensionMatches ?? null)
          : league.redCardSuspensionMatches,
      teamFoulThreshold:
        dto.teamFoulThreshold !== undefined ? (dto.teamFoulThreshold ?? null) : league.teamFoulThreshold,
      showTeamFouls: dto.showTeamFouls !== undefined ? dto.showTeamFouls : league.showTeamFouls,
    };
  }

  /**
   * 리그 상태 변경 — 화면의 '상태 변경' 버튼 하나가 고른 목표 상태를 보낸다. 전이마다 이미 있는 규칙을 그대로 쓴다:
   * 보류(사유 필수)·보류 해제(보류 전 상태로만)·종료(취소 제외 전 경기 확정)·종료 되돌리기. 시작 취소는 모집 마감으로 돌아간다.
   */
  async changeState(user: V1AuthUser, leagueId: string, dto: ChangeLeagueStateDto) {
    // 위임하는 각 전이도 다시 확인하지만, 멱등 응답·409 로 먼저 끝나는 경로가 권한 확인 없이 상태를 알려 주지 않게 여기서 막는다.
    await this.adminContext.getMutationAdmin(user.id);
    const reason = dto.reason?.trim() || undefined;
    const league = await findTournamentOnSurface(this.prisma, ['regular_league'], {
      where: { id: leagueId, deletedAt: null },
      select: { status: true, heldFromStatus: true },
    });
    if (league === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
    }
    const current = LEAGUE_STATE_BY_STATUS[league.status];
    if (current === dto.state) {
      return { leagueId, state: current, alreadyProcessed: true };
    }
    if (current === 'on_hold') {
      const restoring = LEAGUE_STATE_BY_STATUS[league.heldFromStatus ?? 'draft'];
      if (dto.state !== restoring) {
        throw new ConflictException({
          code: 'LEAGUE_ON_HOLD',
          message: '보류 중인 리그는 보류 전 상태로만 되돌릴 수 있어요. 보류를 해제한 뒤 다시 바꿔 주세요.',
        });
      }
      return this.resumeLeague(user, leagueId, { reason });
    }
    switch (dto.state) {
      case 'on_hold':
        if (reason === undefined) {
          throw new UnprocessableEntityException({ code: 'LEAGUE_REASON_REQUIRED', message: '보류 사유를 입력해 주세요.' });
        }
        return this.holdLeague(user, leagueId, { reason });
      case 'completed':
        return this.completeLeague(user, leagueId, { reason });
      case 'active':
        return current === 'completed'
          ? this.revertCompletion(user, leagueId, { reason })
          : this.moveBetweenDraftAndActive(user, leagueId, 'active', reason);
      case 'draft':
        if (current === 'completed') {
          throw new ConflictException({
            code: 'LEAGUE_NOT_ACTIVE',
            message: '종료된 리그는 먼저 진행 중으로 되돌린 뒤 시작 전으로 바꿀 수 있어요.',
          });
        }
        return this.moveBetweenDraftAndActive(user, leagueId, 'draft', reason);
    }
  }

  /**
   * 시작 전 ↔ 진행 중. 호환 API의 draft 요청은 모집 마감(closed)으로 복귀한다.
   * 아직 시작한 경기가 없을 때만 되돌린다 — 이미 치른 경기가 있으면 보류를 사용한다.
   */
  private async moveBetweenDraftAndActive(user: V1AuthUser, leagueId: string, target: 'draft' | 'active', reason: string | undefined) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      if (target === 'draft') {
        const startedGames = await tx.v1Game.count({
          where: { teamMatch: { leagueId, deletedAt: null }, state: { in: ['LIVE', 'PAUSED', 'ENDED'] } },
        });
        if (startedGames > 0) {
          throw new ConflictException({
            code: 'LEAGUE_HAS_STARTED_GAMES',
            message: '이미 시작한 경기가 있어 시작을 취소할 수 없어요. 리그를 멈추려면 보류를 써 주세요.',
          });
        }
      }
      const fromStatuses: Prisma.V1TournamentWhereInput['status'] =
        target === 'active' ? { in: ['draft', 'open', 'closed'] } : 'in_progress';
      const moved = await tx.v1Tournament.updateMany({
        where: { id: leagueId, kind: 'regular_league', deletedAt: null, status: fromStatuses },
        // 시작을 되돌리면 신규 리그와 같은 모집 마감 단계로 복귀한다. draft는 호환용 API 상태다.
        data: { status: target === 'draft' ? 'closed' : STATUS_BY_LEAGUE_STATE[target] },
      });
      if (moved.count !== 1) {
        throw new ConflictException({ code: 'LEAGUE_STATE_CHANGED', message: '리그 상태가 방금 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: target === 'active' ? 'league_match.start' : 'league_match.revert_to_draft',
          targetType: 'league_match',
          targetId: leagueId,
          reason: reason ?? null,
          fromStatus: target === 'active' ? 'draft' : 'active',
          toStatus: target,
        },
        tx,
      );
      return { leagueId, state: target, alreadyProcessed: false };
    });
  }

  /**
   * 리그 보류 — 리그 "취소" 대신 쓴다(2026-10-07 사용자 확정). 상태를 on_hold 로 바꾸고 리그와
   * 그 경기를 공개 화면에서 숨긴다(isPublic=false — 공개 목록·상세·기록이 모두 이 값을 본다).
   * 대진·결과·참가는 그대로 두고, 보류 직전 상태·공개 여부를 기억해 resumeLeague 가 되돌린다.
   * 끝난(완료·취소) 리그는 보류할 수 없다. 이미 보류면 멱등하게 alreadyProcessed 다.
   */
  async holdLeague(user: V1AuthUser, leagueId: string, dto: HoldLeagueDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      const league = await findTournamentOnSurface(tx, ['regular_league'], {
        where: { id: leagueId, deletedAt: null },
        select: { id: true, status: true, isPublic: true },
      });
      if (league === null) {
        throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
      }
      if (league.status === 'on_hold') {
        return { leagueId, state: LeagueStateValue.on_hold, isPublic: league.isPublic, alreadyProcessed: true };
      }
      if (league.status === 'completed' || league.status === 'cancelled') {
        throw new ConflictException({ code: 'LEAGUE_NOT_HOLDABLE', message: '끝난 리그는 보류할 수 없어요.' });
      }
      // 조건부 UPDATE 가 승자 판정이다 — 그 사이 상태가 바뀌었으면 0행이라 덮어쓰지 않는다.
      const held = await tx.v1Tournament.updateMany({
        where: { id: leagueId, kind: 'regular_league', deletedAt: null, status: league.status, isPublic: league.isPublic },
        data: { status: 'on_hold', heldFromStatus: league.status, heldFromPublic: league.isPublic, isPublic: false },
      });
      if (held.count !== 1) {
        throw new ConflictException({ code: 'LEAGUE_STATE_CHANGED', message: '리그 상태가 방금 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.hold',
          targetType: 'league_match',
          targetId: leagueId,
          reason: dto.reason,
          fromStatus: LEAGUE_STATE_BY_STATUS[league.status],
          toStatus: LeagueStateValue.on_hold,
          beforeJson: { status: league.status, isPublic: league.isPublic },
          afterJson: { status: 'on_hold', isPublic: false },
        },
        tx,
      );
      return { leagueId, state: LeagueStateValue.on_hold, isPublic: false, alreadyProcessed: false };
    });
  }

  /** 보류 해제 — 보류 직전 상태·공개 여부로 되돌린다. 보류 중이 아니면 멱등하게 alreadyProcessed 다. */
  async resumeLeague(user: V1AuthUser, leagueId: string, dto: ResumeLeagueDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      const league = await findTournamentOnSurface(tx, ['regular_league'], {
        where: { id: leagueId, deletedAt: null },
        select: { id: true, status: true, isPublic: true, heldFromStatus: true, heldFromPublic: true },
      });
      if (league === null) {
        throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
      }
      if (league.status !== 'on_hold') {
        return { leagueId, state: LEAGUE_STATE_BY_STATUS[league.status], isPublic: league.isPublic, alreadyProcessed: true };
      }
      // 기억한 값이 없으면(직접 DB 로 보류한 행 등) 준비 중·공개로 되돌린다 — 끝난 상태로 되살리지 않는다.
      const restoreStatus = league.heldFromStatus ?? 'draft';
      const restorePublic = league.heldFromPublic ?? true;
      const resumed = await tx.v1Tournament.updateMany({
        where: { id: leagueId, kind: 'regular_league', status: 'on_hold' },
        data: { status: restoreStatus, isPublic: restorePublic, heldFromStatus: null, heldFromPublic: null },
      });
      if (resumed.count !== 1) {
        throw new ConflictException({ code: 'LEAGUE_STATE_CHANGED', message: '리그 상태가 방금 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.' });
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.resume',
          targetType: 'league_match',
          targetId: leagueId,
          reason: dto.reason ?? null,
          fromStatus: LeagueStateValue.on_hold,
          toStatus: LEAGUE_STATE_BY_STATUS[restoreStatus],
          beforeJson: { status: 'on_hold', isPublic: league.isPublic },
          afterJson: { status: restoreStatus, isPublic: restorePublic },
        },
        tx,
      );
      // 보류 중에 남은 대진이 모두 확정·취소됐다면 진행 중으로 돌아가는 즉시 다시 판정한다 —
      // 안 그러면 결과 확정 훅이 다시 불릴 일이 없어 리그가 영원히 진행 중으로 남는다(MD-QA #93).
      const completed =
        LEAGUE_STATE_BY_STATUS[restoreStatus] === 'active' &&
        (await this.leagueCompletion.settle(tx, leagueId, 'hold_released'));
      return {
        leagueId,
        state: completed ? ('completed' as const) : LEAGUE_STATE_BY_STATUS[restoreStatus],
        isPublic: restorePublic,
        alreadyProcessed: false,
      };
    });
  }

  /**
   * 리그 종료(수동). 자동 종료는 결과 확정·대진 취소 때만 판정되므로, '진행 중으로 되돌리기' 뒤
   * 대진을 바꾸지 않으면 남은 대진이 없어도 리그가 진행 중으로 남는다(MD-QA #93). 판정은 자동
   * 종료와 같은 `settle`을 그대로 써서 "취소 제외 전 대진 확정" 조건을 우회하지 않는다.
   */
  async completeLeague(user: V1AuthUser, leagueId: string, dto: CompleteLeagueDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      const league = await findTournamentOnSurface(tx, ['regular_league'], {
        where: { id: leagueId, deletedAt: null },
        select: { id: true, status: true },
      });
      if (league === null) {
        throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
      }
      const state = LEAGUE_STATE_BY_STATUS[league.status];
      if (state === 'completed') {
        return { leagueId, state: 'completed' as const, alreadyProcessed: true };
      }
      if (state !== 'active') {
        throw new ConflictException({ code: 'LEAGUE_NOT_ACTIVE', message: '진행 중인 리그만 종료할 수 있어요.' });
      }
      const completed = await this.leagueCompletion.settle(tx, leagueId, 'admin_completed');
      if (!completed) {
        // 동시에 다른 관리자(또는 자동 종료)가 먼저 종료했으면 settle 은 0행 갱신으로 false 를 돌려준다 —
        // 그 경우는 남은 경기 때문이 아니므로 다시 읽어 멱등 응답으로 돌려준다.
        const latest = await findTournamentOnSurface(tx, ['regular_league'], {
          where: { id: leagueId, deletedAt: null },
          select: { status: true },
        });
        if (latest !== null && LEAGUE_STATE_BY_STATUS[latest.status] === 'completed') {
          return { leagueId, state: 'completed' as const, alreadyProcessed: true };
        }
        throw new ConflictException({
          code: 'LEAGUE_FIXTURES_PENDING',
          message: '아직 결과가 확정되지 않은 경기가 있어요. 모든 경기를 확정하거나 취소한 뒤 종료해 주세요.',
        });
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'league_match.complete',
          targetType: 'league_match',
          targetId: leagueId,
          reason: dto.reason ?? null,
          fromStatus: 'active',
          toStatus: 'completed',
        },
        tx,
      );
      return { leagueId, state: 'completed' as const, alreadyProcessed: false };
    });
  }

  async revertCompletion(user: V1AuthUser, leagueId: string, dto: RevertLeagueCompletionDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    const league = await findTournamentOnSurface(this.prisma, ['regular_league'], {
      where: { id: leagueId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (league === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
    }
    if (league.status === STATUS_BY_LEAGUE_STATE.active) {
      // 이미 active면 멱등 처리 — Task 69/73의 accept/reject alreadyProcessed 계약과 동일.
      return { leagueId: league.id, state: 'active' as const, alreadyProcessed: true };
    }
    if (league.status !== STATUS_BY_LEAGUE_STATE.completed) {
      // draft(대진조차 없는 리그)는 되돌릴 completed 상태 자체가 없다.
      throw new ConflictException({
        code: 'LEAGUE_NOT_COMPLETED',
        message: '완료된 리그만 진행중으로 되돌릴 수 있어요.',
      });
    }

    const alreadyProcessed = await this.prisma.$transaction((tx) =>
      this.revertCompletionInTx(tx, admin, leagueId, dto.reason ?? null),
    );

    return { leagueId, state: 'active' as const, alreadyProcessed };
  }

  /**
   * `revertCompletion`의 tx-aware 핵심 로직(completed -> active 조건부 updateMany +
   * 감사로그) — 호출자가 이미 시작한 트랜잭션 안에서 다른 작업과 원자적으로 묶기
   * 위해 공개한다. (예전 D2 의 결과 이의 수락 흐름이 이 메서드를 재사용했는데, Task 166
   * 이 그 흐름을 없앴다 — 남은 호출부는 `revertCompletion` 공개 엔드포인트 하나다.)
   *
   * `revertCompletion`(공개 엔드포인트)과 달리 `league.state`가 active/draft 인 경우를
   * 미리 구분해 던지지 않는다 — completed 가 아니면 updateMany 가 그냥 0행 매치로
   * no-op 하고 `true`(alreadyProcessed)를 돌려준다. 호출자가 "완료된 리그일 수도,
   * 아닐 수도 있는" 상황에서 실패 없이 안전하게 부를 수 있어야 하기 때문이다
   * (이의 수락 시점의 리그가 completed 인지는 그 흐름의 관심사가 아니라 부수 조건이다).
   */
  async revertCompletionInTx(
    tx: Prisma.TransactionClient,
    admin: V1ActiveAdmin,
    leagueId: string,
    reason: string | null,
  ): Promise<boolean> {
    // 동시 요청 대비 조건부 UPDATE — 이미 다른 요청이 되돌렸다면(또는 자동 전이 로직이
    // 마침 다시 completed로 돌려놨다면) 0행 매치로 조용히 no-op한다.
    // BE-5 drop: 조건부 update 가 **승자 판정 그 자체**다 — `where` 에 현재 상태를 걸어 한
    // 요청만 1행을 잡는다. 예전엔 레거시 테이블에 그 조건을 걸고 거울을 따라 고쳤는데, 이제
    // 통합 축이 정본이므로 조건도 여기 건다(`kind` 가드로 같은 id 의 진짜 대회를 제외).
    const reverted = await tx.v1Tournament.updateMany({
      where: { id: leagueId, kind: 'regular_league', status: STATUS_BY_LEAGUE_STATE.completed },
      data: { status: STATUS_BY_LEAGUE_STATE.active },
    });
    if (reverted.count === 0) return true;

    await this.adminContext.logAdminAction(
      admin,
      {
        action: 'league_match.revert_completion',
        targetType: 'league_match',
        targetId: leagueId,
        reason,
        fromStatus: 'completed',
        toStatus: 'active',
      },
      tx,
    );
    return false;
  }

  private async loadLeague(leagueId: string) {
    const league = await findTournamentOnSurface(this.prisma, ['regular_league'], {
      where: { id: leagueId, deletedAt: null },
      // DB 반환 순서는 정렬을 보장하지 않는다(league-fixture-generator의 F1과 같은 문제).
      // 라운드로빈 커널의 홈 균형 tie-break가 입력 순서에 의존하므로 등록순(createdAt,
      // createMany 동시 등록 동률이면 teamId)으로 명시 정렬해 대진이 실행마다 흔들리지 않게 한다.
      //
      // BE-5: 로스터의 정렬 기준이 그대로 보존된다 — 등록 행을 만드는 두 경로가 모두 로스터
      // 행과 **같은 createdAt** 을 쓴다(`createLeagueRosterRegistration` 의 createdAt 인자,
      // 그리고 백필이 옮긴 원본 시각). 그래서 이 정렬은 예전과 같은 순서를 낸다.
      select: {
        id: true,
        title: true,
        isPublic: true,
        status: true,
        registrationDeadlineAt: true,
        sportId: true,
        seriesId: true,
        previousLeagueId: true,
        competitionConfigVersionId: true,
        regionId: true,
        // 징계(출전정지) 규정 — 어드민 화면이 **현재 값**을 보여줘야 옵트인 여부를 알 수
        // 있다. 둘 다 null 이면 이 리그에는 규정이 적용되지 않는다.
        yellowAccumulationLimit: true,
        redCardSuspensionMatches: true,
        teamFoulThreshold: true,
        showTeamFouls: true,
        // 대표 이미지·참가비 카드용(어드민 응답 전용 — 계좌는 공개 서비스에서 절대 select 하지 않는다).
        coverImageUrl: true,
        listImageUrl: true,
        ...TOURNAMENT_VENUE_SELECT,
        entryFee: true,
        entryFeeConfiguredAt: true,
        bankName: true,
        bankAccount: true,
        bankHolder: true,
        sport: { select: { code: true } },
        // 거울이 `startsOn` 을 여기 담는다(leagueMirrorCreateData).
        scheduledAt: true,
        heldFromStatus: true,
        // 팀 명단 인원(null = 제한 없음)·총 경기 수 계획 — 대진 생성 폼의 기본값과 화면 표시용.
        minPlayers: true,
        maxPlayers: true,
        maxTeams: true,
        plannedFixtureCount: true,
        registrations: {
          // 로스터 = confirmed 등록. 신청만 들어온 팀은 대진 대상이 아니다.
          where: { status: 'confirmed' },
          select: { id: true, teamId: true },
          orderBy: [{ createdAt: 'asc' }, { teamId: 'asc' }],
        },
      },
    });
    if (league === null) {
      throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
    }
    // `scheduledAt`·`regionId` 는 V1Tournament 에서 nullable 이지만 리그 거울은 둘 다 항상
    // 채운다(`leagueMirrorCreateData`, 원본 V1League 에서 둘 다 non-null). 도달했다면 거울이
    // 깨진 것이고, 날짜·지역 없이 대진을 생성하면 조용히 잘못된 데이터가 남는다.
    if (league.scheduledAt === null || league.regionId === null) {
      throw new ConflictException({
        code: 'LEAGUE_MIRROR_MISSING',
        message: '이 리그는 통합 대회 축의 일정·지역 정보가 비어 있어요.',
      });
    }
    // 호출부는 `league.teams`·`league.state`·`league.startsOn` 을 그대로 쓴다 — 이름과
    // 값만 맞춰 돌려주고 응답 계약은 건드리지 않는다(BE-5 는 저장소 축만 옮긴다).
    const { registrations, scheduledAt, heldFromStatus, status, regionId, sport, entryFeeConfiguredAt, ...rest } = league;
    return {
      ...rest,
      regionId,
      // 보류 해제가 돌아갈 상태 — 상태 변경 모달이 보류 중에 고를 수 있는 단 하나의 목표다.
      heldFromState: status === 'on_hold' ? LEAGUE_STATE_BY_STATUS[heldFromStatus ?? 'draft'] : null,
      sportCode: sport.code,
      entryFeeConfiguredAt: entryFeeConfiguredAt?.toISOString() ?? null,
      state: LEAGUE_STATE_BY_STATUS[status],
      lifecycleStatus: status,
      startsOn: scheduledAt,
      teams: registrations,
      // `state`(draft/active/completed)로는 신청 여부를 알 수 없다 — 거울의 원시 `status`
      // 가 `'open'` 인지를 봐야 하고, 그 값은 여기서 destructure 되어 밖으로 안 나간다.
      // 그래서 판정을 **여기서** 해 결과만 올려보낸다(공개 상세와 같은 함수).
      registrationOpen: isRegistrationWindowOpen(status, league.registrationDeadlineAt),
    };
  }

  // 참가 팀들이 (이 리그든 다른 리그든, 일반 팀매치든) 과거에 실제로 썼던 장소를
  // 최신순으로 모아 이름별 최신 스냅샷 5개까지 돌려준다 — 일괄 생성 폼의 "기본 장소" 추천 칩용.
  // v1_team_match는 리그 대진과 일반 팀매치가 같은 테이블이라 별도 이력 저장소가 필요 없다.
  private async loadRecentVenues(teamIds: string[]): Promise<PlaceView[]> {
    if (teamIds.length === 0) return [];
    const rows = await this.prisma.v1TeamMatch.findMany({
      where: {
        OR: [{ hostTeamId: { in: teamIds } }, { approvedApplicantTeamId: { in: teamIds } }],
        placeName: { notIn: ['', DEFAULT_FIXTURE_PLACE_NAME] },
      },
      orderBy: { startAt: 'desc' },
      select: PLACE_SELECT,
      take: 30,
    });
    // 레거시 행에 앞뒤 공백이 섞여 있을 수 있어 읽기 시점에도 trim한다. DB 필터는 trim 전 원문
    // 기준이라 '장소 미정 '처럼 trim하면 기본값과 같아지는 값도 여기서 한 번 더 거른다.
    const distinct: PlaceView[] = [];
    for (const row of rows) {
      const view = toPlaceView(row);
      const name = view?.name.trim();
      if (view && name && name !== DEFAULT_FIXTURE_PLACE_NAME && !distinct.some((place) => place.name === name)) {
        distinct.push({ ...view, name });
      }
      if (distinct.length >= 5) break;
    }
    return distinct;
  }

  // generateFixtures()·regenerateFixtures() 공용 생성 루프. 팀매치 + Game + 자동승인
  // 신청서를 라운드로빈 페어링마다 만든다 — 두 호출부가 이 순서·필드를 어긋나지 않게 공유해야
  // "재생성한 대진"과 "처음 생성한 대진"이 동일한 계약(같은 status='matched', 같은 자동승인
  // 신청서, 같은 Game sides/participants 구성)을 갖는다.
  private async createFixturesInTx(
    tx: Prisma.TransactionClient,
    input: {
      leagueId: string;
      leagueTitle: string;
      leagueStartsOn: Date;
      sportId: string;
      regionId: string;
      adminUserId: string;
      competitionConfigId: string;
      teamsById: Map<string, LeagueFixtureTeam>;
      schedule: RoundRobinFixture[];
      /** 매치데이 1..N 의 시작 시각(운영자가 고른 날짜 목록에서 푼 것). 미지정이면 주간 폴백. */
      matchdayStartAts?: readonly Date[];
      placeInput: LeagueFixturePlaceInput;
      timing?: FixtureTimingOptions;
    },
  ): Promise<{ ids: string[]; place: PlaceSnapshot }> {
    // league.teams에는 남아 있어도 그 사이 비활성/소프트삭제된 팀은 teamsById 조회의 active
    // 필터에 걸려 여기 없다 — 그대로 진행하면 undefined 참조로 500이 나므로, 행을 만들기 전에
    // 도메인 오류로 거부한다(create()의 422 패턴과 동일).
    const pairings = input.schedule.map((fixture) => {
      const home = input.teamsById.get(fixture.homeTeamId);
      const away = input.teamsById.get(fixture.awayTeamId);
      if (home === undefined || away === undefined) {
        throw new UnprocessableEntityException({
          code: 'LEAGUE_TEAM_INVALID',
          message: '비활성화되었거나 삭제된 팀이 포함돼 있어요.',
        });
      }
      return { round: fixture.round, home, away };
    });
    const place = await resolveLeagueFixturePlace(tx, input.leagueId, input.placeInput);
    // timing이 있으면 "한 구장 순차 진행" 슬롯(경기별 시각·endAt·매치데이 순번)을 대진 순서
    // 그대로 미리 계산한다 — preview(previewFixtures)와 같은 함수를 쓰므로 미리보기에서 본
    // 시각이 그대로 저장된다.
    const slots = input.timing
      ? resolveFixtureTimeSlots(
          input.schedule,
          input.matchdayStartAts ??
            weeklyMatchdayStartAts(input.leagueStartsOn, matchdayCountOf(input.schedule, input.timing.gamesPerDay)),
          input.timing,
        )
      : undefined;
    // 날짜 목록이 있으면 라운드 순서대로 그 날짜를 쓰고, 없으면 옛 주간 폴백
    // (schedule 미지정 = "시작일부터 매주" — 그 동작은 그대로 둔다).
    const startAts = pairings.map(({ round }, index) =>
      slots !== undefined
        ? slots[index].startAt
        : (input.matchdayStartAts?.[round - 1] ?? resolveFixtureStartAt(input.leagueStartsOn, round)),
    );
    const titles = leagueFixtureTitles(input.leagueTitle, startAts);
    const preloadedConfig = pairings.length > 0 ? await loadLeagueFixtureConfig(tx, input.competitionConfigId) : undefined;
    const ids: string[] = [];
    for (const [index, { home, away }] of pairings.entries()) {
      const slot = slots?.[index];
      ids.push(
        await createLeagueFixture(tx, this.games, {
          leagueId: input.leagueId,
          adminUserId: input.adminUserId,
          sportId: input.sportId,
          regionId: input.regionId,
          competitionConfigId: input.competitionConfigId,
          preloadedConfig,
          title: titles[index],
          place,
          startAt: startAts[index],
          endAt: slot !== undefined ? slot.endAt : null,
          home,
          away,
        }),
      );
    }
    // 생성 스냅샷은 기준 명단 원본이라 결장 기간·출전정지가 빠져 있다 — 단건 생성처럼 후속 이벤트가 맞춘다.
    await enqueueRosterResync(
      tx,
      competitionTeamTargets(
        input.leagueId,
        pairings.flatMap(({ home, away }) => [home.id, away.id]),
      ),
    );
    // Fixtures replaced by regeneration are soft-deleted before this runs, so they are not counted in
    // week numbers; re-derive "N주차" league-wide to match every other write path.
    await syncLeagueFixtureWeekTitles(tx, input.leagueId);
    return { ids, place };
  }

  /**
   * 진행 중(LIVE·PAUSED)인 경기의 대진은 취소하지 않는다 — 단건 취소·팀 제외·재생성 셋 다. 대진 취소는
   * 게임을 건드리지 않아 뛰던 경기가 진행 중으로 남는다(W4-V14). 진행 중 경기는 콘솔의 몰수·중단 종료로
   * 먼저 끝낸다. 끝난 경기는 정정용 취소(C-4/R8)를 위해 그대로 열어 둔다. 콘솔 명령과 같은 게임 행 락을
   * 잡아, 먼저 들어온 시작이 커밋되기 전에 취소가 "시작 전" 으로 읽고 지나가지 않게 한다.
   */
  private async assertFixtureGamesNotInProgress(
    tx: Prisma.TransactionClient,
    teamMatchIds: readonly string[],
    message: string,
  ): Promise<void> {
    if (teamMatchIds.length === 0) return;
    const games = await tx.$queryRaw<Array<{ state: string }>>`
      SELECT state::text AS state FROM v1_games WHERE team_match_id = ANY(${teamMatchIds}::text[]) FOR UPDATE`;
    if (games.some((game) => game.state === 'LIVE' || game.state === 'PAUSED')) {
      throw new ConflictException({ code: 'LEAGUE_FIXTURE_GAME_IN_PROGRESS', message });
    }
  }

  /**
   * 템플릿 교체 — 취소 안 된 경기가 **전부** 시작 전·결과 없음일 때만 접는다. 게임 행을 먼저 id 순으로
   * 잠근 뒤 판정해서, 판정과 취소 사이에 콘솔이 경기를 시작하지 못하게 한다. 취소는 자리 연결도 풀기 때문에
   * 옛 자리를 지울 수 있고, 접은 경기는 대진 재생성과 같이 deletedAt 으로 현재 목록에서 숨긴다(기록은 남는다).
   */
  private async replaceLeagueFixturesInTx(
    tx: Prisma.TransactionClient,
    leagueId: string,
    existing: ReadonlyArray<{
      id: string;
      status: string;
      title: string;
      hostTeamId: string | null;
      approvedApplicantTeamId: string | null;
      homeSlotId: string | null;
      awaySlotId: string | null;
    }>,
  ) {
    const live = existing.filter((fixture) => fixture.status !== 'cancelled').sort((a, b) => (a.id < b.id ? -1 : 1));
    if (live.length > 0) {
      const games = await tx.$queryRaw<Array<{ state: string; currentOfficialRevisionId: string | null; revisionCount: number }>>`
        SELECT game.state::text AS state,
               game.current_official_revision_id AS "currentOfficialRevisionId",
               (SELECT COUNT(*)::int FROM v1_game_result_revisions revision WHERE revision.game_id = game.id) AS "revisionCount"
        FROM v1_games game
        WHERE game.team_match_id = ANY(${live.map((fixture) => fixture.id)}::text[])
        ORDER BY game.id
        FOR UPDATE OF game`;
      if (games.some((game) => game.state !== 'SCHEDULED' || game.currentOfficialRevisionId !== null || game.revisionCount > 0)) {
        throw new ConflictException({
          code: 'BRACKET_LOCKED',
          message: '이미 시작했거나 결과가 있는 경기가 있어 대진 템플릿으로 바꿀 수 없어요.',
        });
      }
    }
    const notices: Array<{ id: string; title: string; hostTeamId: string | null; approvedApplicantTeamId: string | null }> = [];
    for (const fixture of live) {
      await this.cancelLeagueFixtureRowInTx(tx, fixture.id, TEMPLATE_REPLACE_CANCEL_REASON);
      if (!isUnfilledSlotFixture({ ...fixture, leagueId })) {
        notices.push({ id: fixture.id, title: fixture.title, hostTeamId: fixture.hostTeamId, approvedApplicantTeamId: fixture.approvedApplicantTeamId });
      }
    }
    // 숨기지 않으면 어드민 경기 수·보드 라운드·공개 상세 주차가 옛 경기 날짜까지 센다.
    await tx.v1TeamMatch.updateMany({
      where: { id: { in: existing.map((fixture) => fixture.id) }, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await tx.v1TournamentSlot.deleteMany({ where: { tournamentId: leagueId } });
    return notices;
  }

  /**
   * 대진 한 건을 취소 상태로 접는 단일 경로. 자리 연결도 같이 푼다 — 취소된 경기가 자리를 붙들고 있으면
   * 템플릿 교체의 자리 삭제가 FK(Restrict)로 막히고, 자리를 쓰는 경기 판정에 취소 경기가 섞인다.
   */
  private async cancelLeagueFixtureRowInTx(tx: Prisma.TransactionClient, teamMatchId: string, reason: string): Promise<number> {
    // 원정 자리가 비어 있던 경기는 공개된 적이 없다 - 홈 팀도 비워야 공개 게이트의 취소 절이 계속 가린다.
    // 아래 update 가 awaySlotId 를 지우므로 반드시 먼저 실행한다.
    await tx.v1TeamMatch.updateMany({
      where: { id: teamMatchId, awaySlotId: { not: null }, approvedApplicantTeamId: null },
      data: { hostTeamId: null },
    });
    await tx.v1TeamMatch.update({
      where: { id: teamMatchId },
      data: { status: 'cancelled', cancelledAt: new Date(), homeSlotId: null, awaySlotId: null },
    });
    return this.cascadeCancelFixtureInTx(tx, teamMatchId, reason);
  }

  /** resetFixtures 등 다건 대진 취소를 한 번의 updateMany 묶음으로 처리한다. */
  private async cancelLeagueFixtureRowsBatchInTx(
    tx: Prisma.TransactionClient,
    teamMatchIds: readonly string[],
    reason: string,
  ): Promise<number> {
    if (teamMatchIds.length === 0) return 0;
    const ids = [...teamMatchIds];
    const now = new Date();
    // 원정 자리가 비어 있던 경기는 공개된 적이 없다 - 홈 팀도 비워야 공개 게이트의 취소 절이 계속 가린다.
    // 아래 updateMany 가 awaySlotId 를 지우므로 반드시 먼저 실행한다.
    await tx.v1TeamMatch.updateMany({
      where: { id: { in: ids }, awaySlotId: { not: null }, approvedApplicantTeamId: null },
      data: { hostTeamId: null },
    });
    await tx.v1TeamMatch.updateMany({
      where: { id: { in: ids } },
      data: { status: 'cancelled', cancelledAt: now, homeSlotId: null, awaySlotId: null },
    });
    const rejected = await tx.v1TeamMatchApplication.updateMany({
      where: { teamMatchId: { in: ids }, status: 'requested' },
      data: { status: 'rejected', reviewedAt: now },
    });
    await cascadeCancelTeamMatchSchedulesBatchInTx(tx, ids, reason);
    return rejected.count;
  }

  // cancelFixture()·regenerateFixtures() 공용 취소 후처리. team-matches.service.ts의
  // cancel()이 호스트 자가취소에서 하는 것과 동일하게: 대기 중(requested) 신청을 반려하고
  // 연결된 SCHEDULED 팀일정을 cascade 취소한다(cascadeCancelTeamMatchSchedulesInTx, row는
  // 삭제하지 않는다). V1TeamMatch.status 자체의 갱신은 호출부 책임이다(단건 취소는 update
  // 하나, 재생성은 findMany로 이미 읽은 여러 행을 순회하며 update하므로 호출 지점이 다르다).
  private async cascadeCancelFixtureInTx(
    tx: Prisma.TransactionClient,
    teamMatchId: string,
    reason: string,
  ): Promise<number> {
    const rejected = await tx.v1TeamMatchApplication.updateMany({
      where: { teamMatchId, status: 'requested' },
      data: { status: 'rejected', reviewedAt: new Date() },
    });
    await cascadeCancelTeamMatchSchedulesInTx(tx, teamMatchId, reason);
    return rejected.count;
  }

  /**
   * 리그 감사 그룹 A / R2: 대진 생성 트랜잭션 커밋 후, 참가팀 각각의 owner/manager에게
   * "리그 대진이 배정됐어요" 알림을 **팀당 정확히 한 번씩만** 보낸다.
   *
   * 라운드로빈 한 번(`generateFixtures`/`regenerateFixtures`)이 만드는 대진은 팀 수 ×
   * 주차 수만큼(수십 건)이라, 대진 하나마다 알림을 쏘면 팀장 알림함이 같은 리그로 도배된다.
   * 대신 `schedule`(대진 자체 목록, DB 재조회 없이 이미 계산돼 있는 값)에서 팀별 참가
   * 횟수만 세어 요약 한 건으로 묶는다 — team-matches.service.ts의
   * `emitNotificationToTeamManagers`가 팀매치 승인/거절/취소마다 쓰는 "팀 단위로 묶어
   * owner/manager에게 emitToManyDeferred" 패턴을 그대로 재사용한 것이고, NotificationsService
   * 쪽의 프로덕션 관례(선호도 필터·realtime emit·web push는 emitToManyDeferred 내부가
   * 전담)도 새로 만들지 않고 그대로 탄다.
   *
   * 트랜잭션 밖(커밋 후)에서 호출해야 한다 — emitToManyDeferred 자체가 detached
   * fire-and-forget이라 트랜잭션 콜백 안에서 불러도 커밋 전에 실행이 끝난다는 보장이
   * 없고, 이 서비스의 다른 알림들(cancelFixture 없음, team-matches.service.ts의 기존
   * 호출부들)도 전부 트랜잭션이 resolve된 뒤에 부른다.
   */
  private notifyFixturesScheduled(
    leagueId: string,
    leagueTitle: string,
    schedule: RoundRobinFixture[],
    fixtureIds: readonly string[],
  ): void {
    const fixtureCountByTeamId = new Map<string, number>();
    for (const fixture of schedule) {
      fixtureCountByTeamId.set(fixture.homeTeamId, (fixtureCountByTeamId.get(fixture.homeTeamId) ?? 0) + 1);
      fixtureCountByTeamId.set(fixture.awayTeamId, (fixtureCountByTeamId.get(fixture.awayTeamId) ?? 0) + 1);
    }
    for (const [teamId, fixtureCount] of fixtureCountByTeamId) {
      this.notifications.emitToManyDeferred(
        async () =>
          (
            await this.prisma.v1TeamMembership.findMany({
              where: { teamId, status: 'active', role: { in: ['owner', 'manager'] } },
              select: { userId: true },
            })
          ).map((m) => m.userId),
        'league_fixture_scheduled',
        leagueId,
        `"${leagueTitle}" 리그 대진이 확정됐어요. 이번 시즌 ${fixtureCount}경기가 배정됐어요.`,
      );
    }
    this.notifyFirstGameToPlayers(leagueId, leagueTitle, fixtureIds);
  }

  /**
   * 시즌 참가 명단 선수에게는 팀장·매니저용 "N경기 배정" 대신 자기 팀의 첫 경기 일정을 알린다.
   * 팀장·매니저는 위 알림으로 이미 받으므로 대상에서 빠진다(한 사람에게 한 건).
   * 명단·일정 조회가 실패해도 대진 생성 응답에는 영향이 없다.
   */
  private notifyFirstGameToPlayers(leagueId: string, leagueTitle: string, fixtureIds: readonly string[]): void {
    void loadFirstGamePlayerNotices(this.prisma, { leagueId, leagueTitle, fixtureIds })
      .then((notices) => {
        for (const notice of notices) {
          this.notifications.emitToManyDeferred(
            async () => notice.userIds,
            'league_fixture_scheduled',
            leagueId,
            notice.body,
          );
        }
      })
      .catch((error: unknown) => {
        this.logger.warn(`리그 첫 경기 알림 준비 실패 (league=${leagueId}): ${String(error)}`);
      });
  }

  /**
   * 그룹 B 감사 결함 4: removeTeam·cancelFixture·regenerateFixtures 셋이 대진을 취소할
   * 때마다 관련 팀(들)의 owner/manager에게 알린다. 이전에는 이 셋 모두 알림이 전혀
   * 없었다 — 일반 팀매치 취소(team_match_cancelled)와 달리 리그 대진은 leagueId가
   * 있으면 team-matches.service.ts의 cancel()이 하드 거부해(LEAGUE_FIXTURE_HOST_CANCEL_
   * FORBIDDEN, 599-604행) 그 알림 코드에 절대 도달할 수 없었다.
   *
   * notifyFixturesScheduled와 같은 이유로 팀 단위로 묶는다 — removeTeam이 한 번에 여러
   * 대진을 취소할 수 있는데, 대진마다 알림을 쏘면 상대 팀장 알림함이 도배된다. 대진
   * 하나뿐인 cancelFixture 호출도 같은 함수를 그대로 쓴다(배열 원소 1개).
   *
   * 트랜잭션 커밋 후(호출부가 이미 그렇게 부른다)에 불러야 한다 — notifyFixturesScheduled
   * doc comment와 동일한 이유.
   */
  private notifyFixturesCancelled(
    leagueId: string,
    fixtures: Array<{ id: string; title: string; hostTeamId: string | null; approvedApplicantTeamId: string | null }>,
    reason: string,
  ): void {
    if (fixtures.length === 0) return;
    const fixtureCountByTeamId = new Map<string, number>();
    for (const fixture of fixtures) {
      for (const teamId of [fixture.hostTeamId, fixture.approvedApplicantTeamId]) {
        if (teamId !== null) fixtureCountByTeamId.set(teamId, (fixtureCountByTeamId.get(teamId) ?? 0) + 1);
      }
    }
    if (fixtureCountByTeamId.size === 0) return;
    const emit = (body: string) => {
      for (const [teamId] of fixtureCountByTeamId) {
        this.notifications.emitToManyDeferred(
          async () => (
            await this.prisma.v1TeamMembership.findMany({
              where: { teamId, status: 'active', role: { in: ['owner', 'manager'] } },
              select: { userId: true },
            })
          ).map((member) => member.userId),
          'league_fixture_cancelled', leagueId, body,
        );
      }
    };
    if (fixtures.length > 1) {
      emit(`리그 대진 ${fixtures.length}경기가 취소됐어요. 사유: ${reason}`);
      return;
    }
    const fixture = fixtures[0];
    void this.prisma.v1Team.findMany({
      where: { id: { in: [...fixtureCountByTeamId.keys()] } },
      select: { id: true, name: true },
    }).then((teams) => {
      const names = new Map(teams.map((team) => [team.id, team.name]));
      const home = fixture.hostTeamId === null ? '홈팀 미정' : names.get(fixture.hostTeamId) ?? '홈팀';
      const away = fixture.approvedApplicantTeamId === null ? '원정팀 미정' : names.get(fixture.approvedApplicantTeamId) ?? '원정팀';
      emit(`"${fixture.title} · ${home} vs ${away}" 대진이 취소됐어요. 사유: ${reason}`);
    }).catch((error: unknown) => {
      this.logger.warn(`리그 취소 알림 준비 실패 (league=${leagueId}): ${String(error)}`);
    });
  }
}
