import { normalizeFinalColors, type FinalColorConfig } from './multi-finals/multi-finals-colors';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  V1CompetitionKind,
  V1GameSideKey,
  V1GameSourceType,
  V1TournamentGroup,
  V1TournamentGroupTeam,
  V1TournamentStanding,
} from '@prisma/client';
import { AdminContextService } from '../common/admin-context.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { V1AuthUser } from '../auth/v1-auth-user';
import {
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
import {
  ChangeTournamentCompetitionConfigDto,
  CompetitionConfigListQueryDto,
  CreateCompetitionConfigDto,
  CreateCompetitionConfigVersionDto,
  LineupSizeOptionsQueryDto,
} from './competition-config/competition-config.dto';
import {
  tryNormalizeCompetitionSportCode,
  validateCompetitionConfig,
} from './competition-config/competition-config';
import { CompetitionConfigRegistry } from './competition-config/competition-config-registry';
import { LineupSizeConfigResolver } from './competition-config/lineup-size-config-resolver';
import { canonicalCompetitionConfigForSport } from './competition-config/lineup-size';
import { TournamentCompetitionConfig } from './competition-config/tournament-competition-config';
import { canAdminViewParticipantIdentity, canonicalGameCommandPayloadHash, GamesService } from '../games/games.service';
import { loadRealNames } from '../games/roster/game-roster.service';
import {
  resolveTournamentFixtureOfficialResult,
  type TournamentFixtureOfficialGoal,
  type TournamentFixtureGameForResult,
} from './tournament-fixture-official-result';
import { findTournamentOnSurface, findTournamentOnSurfaceOrThrow, TOURNAMENT_KINDS } from './tournament-surface-lookup';
import { assertNewFixtureScheduleKeepsStageOrder } from './tournament-schedule-order';
import { assertNotInOppositeFinalStageInTx, assertNotInOtherGroupInTx, assertSidesNotSlotLinked, createGroupInTx, deleteTournamentGroupInTx, ensureGroupPhaseTeamsInTx, recalculateStandingsInTx, softDeleteTournamentFixtureInTx, updateTournamentFixtureInTx } from './tournament-bracket-tx';
import { planCompetitionStages, validateStagePlan } from './stages/stage-plan';
import type { StoredStagePlan } from './stages/stage-view';
import { participantDisplayName } from './participant-display-name';
import { readJerseyNumbers } from './tournament-player-jersey';
import {
  captureCompetitionScheduleAfter,
  captureCompetitionScheduleBefore,
  captureFixtureScheduleAfter,
  captureFixtureScheduleBefore,
  notifyFixtureSchedule,
  type FixtureScheduleBefore,
  type FixtureScheduleSnapshot,
} from './fixture-schedule-notice';
import { createTournamentMatchInTx } from './tournament-match-creation';
import { nextFixtureCreationCommandId } from './tournament-fixture-generation';
import { competitionTeamTargets, enqueueRosterResync } from '../games/roster/roster-resync-events';
import { findLinkedByeSlotInTx, slotLinkedBye } from './slots/bye-slot-sync';
import { assignSlotInTx } from './slots/tournament-slot.service';
import { adminBracketSlotInclude, serializeAdminBracketSlot } from './slots/admin-bracket-view';
import { tournamentTeamMatchBracketInclude, serializeTournamentTeamMatchBracket } from './tournament-team-match-bracket.query';
import { attachHydratedGameRecords, hydrateTournamentGameRecords } from './hydrate-tournament-game-records';
import { competitionMatchLabel } from './tournament-round-label';
import { updateFixtureDisplayLabelsInTx } from './fixture-display-label';
import { lockCompetitionForBracketMutationInTx } from './slots/competition-bracket-lock';
import { lockGameRows } from '../games/roster/game-row-lock';
import { updateTournamentMatchInTx } from './tournament-match-update';
import { acceptsBracketSource } from './tournament-bracket-phases';
import { assertBracketTrackRegistrationEligible } from './slots/bracket-track-eligibility';
import { PLACE_SELECT } from '../places/place-select';
import { rejectPartialPlaceUpdate, resolvePlaceSnapshot, toPlaceView, type PlaceView } from '../places/place-snapshot';
import { TOURNAMENT_VENUE_SELECT, tournamentVenueSnapshot } from '../places/tournament-venue';

type AdminBracketResult = {
  id: string;
  fixtureId: string;
  homeScore: number;
  awayScore: number;
  hasPenalty: boolean;
  homePenaltyScore: number | null;
  awayPenaltyScore: number | null;
  note: string | null;
  outcomeReason: string | null;
  recordedAt: string;
  createdAt: string;
  updatedAt: string;
  /** `playerRealName` 은 대회 운영진에게만, 득점자 계정 실명이 있을 때만 실린다(`getBracket`). */
  goals: (TournamentFixtureOfficialGoal & { playerRealName?: string })[];
} | null;

type AdminBracketFixture = ReturnType<typeof serializeTournamentTeamMatchBracket> & {
  result: AdminBracketResult;
  videos: Array<{ id: string; title: string | null; url: string; sortOrder: number }>;
};

/** 득점자 계정 실명을 붙인다. 실명이 없는(계정 없음·미입력) 득점은 키를 만들지 않는다. */
export function withScorerRealNames<G extends { playerUserId: string | null }>(
  goals: readonly G[],
  realNameByUserId: ReadonlyMap<string, string>,
): (G & { playerRealName?: string })[] {
  return goals.map((goal) => {
    const playerRealName = goal.playerUserId === null ? undefined : realNameByUserId.get(goal.playerUserId);
    return playerRealName === undefined ? goal : { ...goal, playerRealName };
  });
}

const FIXTURE_CLIENT_CREATE_ACTION = 'tournament_fixture_client_create';
// 전역 멱등 계약(docs/api/global-contract.md)의 보관 기간과 같다.
const FIXTURE_CLIENT_KEY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const FIXTURE_REPLAY_SELECT = {
  teamMatchId: true,
  tournamentId: true,
  groupId: true,
  round: true,
  fixtureNumber: true,
  legNumber: true,
  parentTeamMatchId: true,
  homeRegistrationId: true,
  awayRegistrationId: true,
  teamMatch: {
    select: {
      id: true,
      tournamentId: true,
      hostTeamId: true,
      approvedApplicantTeamId: true,
      competitionConfigVersionId: true,
      game: { select: { sourceType: true, teamMatchId: true, competitionConfigVersionId: true, sides: { select: { sideKey: true, teamId: true } } } },
      startAt: true,
      ...PLACE_SELECT,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  },
} satisfies Prisma.V1TournamentMatchDetailsSelect;

type FixtureReplayDetails = Prisma.V1TournamentMatchDetailsGetPayload<{ select: typeof FIXTURE_REPLAY_SELECT }>;
type FixtureReplayAggregate = NonNullable<FixtureReplayDetails['teamMatch']>;

/** 이미 만든 경기를 응답으로 돌려주기 전에, 경기·게임·양 팀 면이 온전히 이어져 있는지 확인한다. */
function assertReplayableFixture(aggregate: FixtureReplayAggregate, tournamentId: string): void {
  if (aggregate.tournamentId !== tournamentId || aggregate.game === null ||
    aggregate.game.sourceType !== V1GameSourceType.TEAM_MATCH ||
    aggregate.game.teamMatchId !== aggregate.id ||
    aggregate.game.competitionConfigVersionId !== aggregate.competitionConfigVersionId ||
    aggregate.game.sides.length !== 2 ||
    !aggregate.game.sides.some((side) => side.sideKey === V1GameSideKey.HOME && side.teamId === aggregate.hostTeamId) ||
    !aggregate.game.sides.some((side) => side.sideKey === V1GameSideKey.AWAY && side.teamId === aggregate.approvedApplicantTeamId)) {
    throw new ConflictException({ code: 'TEAM_MATCH_IDEMPOTENCY_INCOMPLETE', message: '기존 대진 생성 기록이 완전하지 않아요.' });
  }
}

/** 경기 생성 응답(serializeCanonicalFixture 결과). 키 기록에 그대로 저장돼 재전송 때 돌려준다. */
export interface SerializedCanonicalFixture {
  displayTitle?: string | null;
  id: string;
  tournamentId: string;
  groupId: string | null;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  parentFixtureId: string | null;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  scheduledAt: string | null;
  venue: string | null;
  fieldId?: string | null;
  place: PlaceView | null;
  status: 'completed' | 'cancelled' | 'scheduled';
  createdAt: string;
  updatedAt: string;
}

// upsert: 만료됐지만 지워지지 않은 같은 (경기, 키) 행이 있으면 유일 제약에 걸리므로 그 행을 새 기록으로 갱신한다.
async function recordClientFixtureKey(
  tx: Prisma.TransactionClient, userId: string, clientKey: string, payloadHash: string, response: SerializedCanonicalFixture,
): Promise<void> {
  const identity = {
    actorUserId: userId,
    action: FIXTURE_CLIENT_CREATE_ACTION,
    resourceType: V1GameSourceType.TEAM_MATCH,
    resourceId: response.id,
    idempotencyKey: clientKey,
  };
  const record = {
    payloadHash,
    responseStatus: 201,
    responseBody: response as unknown as Prisma.InputJsonObject,
    expiresAt: new Date(Date.now() + FIXTURE_CLIENT_KEY_RETENTION_MS),
  };
  await tx.v1IdempotencyRecord.upsert({
    where: { actorUserId_action_resourceType_resourceId_idempotencyKey: identity },
    create: { ...identity, ...record },
    update: record,
  });
}

function fixtureReplayResult(details: FixtureReplayDetails & { teamMatch: FixtureReplayAggregate }) {
  return {
    ...details.teamMatch,
    tournamentId: details.tournamentId,
    groupId: details.groupId,
    round: details.round,
    fixtureNumber: details.fixtureNumber,
    legNumber: details.legNumber,
    parentTeamMatchId: details.parentTeamMatchId,
    homeRegistrationId: details.homeRegistrationId,
    awayRegistrationId: details.awayRegistrationId,
  };
}

@Injectable()
export class TournamentBracketService {
  private readonly competitionConfigs: CompetitionConfigRegistry;
  private readonly tournamentCompetitionConfig: TournamentCompetitionConfig;
  private readonly lineupSizeConfigResolver: LineupSizeConfigResolver;
  private readonly logger = new Logger(TournamentBracketService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly games: GamesService,
    private readonly notifications: NotificationsService,
  ) {
    this.competitionConfigs = new CompetitionConfigRegistry(prisma, adminContext);
    this.tournamentCompetitionConfig = new TournamentCompetitionConfig(prisma, adminContext);
    this.lineupSizeConfigResolver = new LineupSizeConfigResolver(prisma, adminContext);
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  /**
   * Tells the teams on the touched fixtures about their schedule once the operator's transaction has committed
   * (fixture-schedule-notice.ts). `after`/`before` are what the transaction itself read around its writes.
   */
  private announceFixtureSchedule(
    tournamentId: string,
    after: readonly FixtureScheduleSnapshot[],
    before?: ReadonlyMap<string, FixtureScheduleBefore>,
  ): void {
    notifyFixtureSchedule(
      { prisma: this.prisma, notifications: this.notifications },
      { competitionId: tournamentId, after, before },
      this.logger,
    );
  }

  private async loadTournament(tournamentId: string) {
    const tournament = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
    });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    return tournament;
  }

  /**
   * 리그는 브래킷(토너먼트) 개념을 갖지 않는다.
   * 서버가 실제로 읽어 막지 않으면 관리자 화면에서 실수로 브래킷 액션을 눌렀을 때
   * 데이터가 조용히 뒤섞인다.
   *
   * ## `format` 만 보면 정규 리그 시즌에서 **항상 no-op 이었다**
   * 이 가드는 원래 `format !== 'league'` 하나만 봤다. 그런데 그것과
   * `kind === 'regular_league'` 는 **다른 질문**이다:
   * - `format` = 이 대회를 **어떻게 진행하는가**(리그 방식 / 조별+토너먼트)
   * - `kind`   = 이것이 **무엇인가**(단발 대회 / 정규 리그 시즌)
   *
   * 통합 백필(R3)이 만드는 리그 행은 `format` 을 **쓰지 않는다** — 그 값은 read-swap 이
   * 정할 것이라 비워 두기 때문이다. 그래서 스키마 기본값 `group_knockout` 이 들어가고,
   * 가드는 **리그 행에서 예외 없이 즉시 return** 했다(실측: 백필 create 는
   * id·sportId·title·kind·status·seriesId·tier·seasonNo·competitionConfigVersionId 9개만 쓴다).
   *
   * 데이터를 `format='league'` 로 채워 맞추지 않는다 — 그러면 **가드는 틀린 채로 우연히
   * 맞게 동작**하고, 두 개념이 갈리는 다음 지점에서 또 터진다. 질문을 둘 다 한다.
   *
   * **`kind: null`(R1 이전 행) 자체로는 리그로 판정하지 않는다.** 두 조건은 OR 이므로
   * `format === 'league'` 인 행은 `kind` 가 null 이어도 **여전히 리그로 취급된다** — 그건
   * 이 가드가 원래 하던 일이고 바뀌지 않는다. 이 수정이 더한 것은 `kind` 축 하나뿐이다.
   * null 을 리그 쪽에 묶었다면 `format` 이 리그가 아닌 옛 대회까지 리그 규칙에 걸려
   * **새 회귀**가 됐을 것이다.
   */
  private assertLeagueGroupShape(
    format: string,
    kind: V1CompetitionKind | null,
    phase: string,
    advanceCount?: number | null,
  ) {
    const isLeague = format === 'league' || kind === V1CompetitionKind.regular_league;
    if (!isLeague) return;
    // V1TournamentGroupPhase = 'group' | 'semi' | 'final' | 'third_place'.
    // 리그 대회는 조별리그만 갖고 브래킷(토너먼트) 단계를 갖지 않으므로 'group' 외
    // 나머지 phase(semi/final/third_place)는 전부 knockout 조로 간주해 막는다.
    if (phase !== 'group') {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_KNOCKOUT_GROUP_FORBIDDEN',
        message: '리그 대회에는 토너먼트 조를 만들 수 없어요.',
      });
    }
    if (advanceCount !== undefined && advanceCount !== null) {
      throw new UnprocessableEntityException({
        code: 'LEAGUE_ADVANCE_COUNT_FORBIDDEN',
        message: '리그 대회에는 진출 팀 수를 설정할 수 없어요.',
      });
    }
  }

  async listCompetitionConfigs(user: V1AuthUser, query: CompetitionConfigListQueryDto) {
    return this.competitionConfigs.list(user, query);
  }

  async listCompetitionConfigVersions(user: V1AuthUser, configId: string) {
    return this.competitionConfigs.listVersions(user, configId);
  }

  async createCompetitionConfig(user: V1AuthUser, dto: CreateCompetitionConfigDto) {
    return this.competitionConfigs.create(user, dto);
  }

  async createCompetitionConfigVersion(
    user: V1AuthUser,
    configId: string,
    dto: CreateCompetitionConfigVersionDto,
  ) {
    return this.competitionConfigs.createVersion(user, configId, dto);
  }

  async changeTournamentCompetitionConfig(
    user: V1AuthUser,
    tournamentId: string,
    dto: ChangeTournamentCompetitionConfigDto,
  ) {
    return this.tournamentCompetitionConfig.change(user, tournamentId, dto);
  }

  /**
   * 대회 생성/수정 화면의 "출전 인원"·"교체 방식/횟수" 선택지 조회. sportId가 아직 경기
   * 설정 카탈로그에 없는 종목(football/futsal 외)이면 `supported: false` + 빈
   * options/substitutionModes를 돌려준다 — 없는 대형·모드를 지어내지 않고, 프론트는 이
   * 값을 보고 선택지 UI 자체를 숨긴다.
   */
  async getLineupSizeOptions(user: V1AuthUser, query: LineupSizeOptionsQueryDto) {
    await this.adminContext.getTournamentCatalogReader(user.id);
    const sport = await this.prisma.v1Sport.findUnique({ where: { id: query.sportId } });
    if (!sport) {
      throw new NotFoundException({ code: 'SPORT_NOT_FOUND', message: '종목을 찾을 수 없어요.' });
    }
    const normalizedSportCode = tryNormalizeCompetitionSportCode(sport.code);
    if (normalizedSportCode === null) {
      return {
        sportId: query.sportId,
        supported: false,
        options: [],
        defaultMaxPlayers: null,
        substitutionModes: [],
        defaultSubstitutionMode: null,
        defaultMaxSubstitutions: null,
        defaultPeriods: [],
      };
    }
    const canonical = canonicalCompetitionConfigForSport(normalizedSportCode);
    return {
      sportId: query.sportId,
      supported: true,
      options: this.lineupSizeConfigResolver.selectableLineupSizesForSportCode(normalizedSportCode),
      defaultMaxPlayers: canonical.lineup.maxPlayers,
      substitutionModes: this.lineupSizeConfigResolver.selectableSubstitutionModes(),
      defaultSubstitutionMode: canonical.lineup.substitutions,
      defaultMaxSubstitutions: canonical.lineup.maxSubstitutions,
      // 대회 생성 화면의 "경기 시간"(피리어드별 길이 — 전·후반 또는 단판) 기본값 — 연장은 정규 시간이 아니라 뺀다.
      defaultPeriods: canonical.periods
        .filter((period) => !period.extraTime)
        .map((period) => ({ label: period.label, durationMinutes: period.durationMinutes })),
    };
  }

  // ─── group ────────────────────────────────────────────────────────────────

  async createGroup(user: V1AuthUser, tournamentId: string, dto: CreateGroupDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const tournament = await this.loadTournament(tournamentId);
    this.assertStandardBracket(tournament);
    const phase = dto.phase ?? 'group';
    const bracketTrack = dto.bracketTrack ?? 'overall';
    this.assertLeagueGroupShape(tournament.format, tournament.kind, phase, dto.advanceCount);
    if ((phase === 'group' && bracketTrack !== 'overall') || (bracketTrack !== 'overall' && tournament.kind !== 'regular_tournament')) {
      throw new UnprocessableEntityException({ code: 'BRACKET_TRACK_INVALID', message: '조별 단계는 전체 범위이며 분리 결선은 정규대회에서만 만들 수 있어요.' });
    }

    const created = await this.prisma.$transaction((tx) =>
      createGroupInTx(tx, admin, tournamentId, {
        name: dto.name,
        phase,
        sortOrder: dto.sortOrder ?? 0,
        advanceCount: dto.advanceCount ?? null,
        bracketTrack,
      }),
    );

    return this.serializeGroup(created);
  }

  private assertStandardBracket(tournament: { sixTeamBracket?: unknown; format?: string }) {
    if (tournament.format === 'league_knockouts') throw new ConflictException({ code: 'MULTI_FINAL_SELECTION_REQUIRED', message: '예선·토너먼트 설정에서 대진을 관리해 주세요.' });
    if (tournament.sixTeamBracket != null) throw new ConflictException({ code: 'SIX_TEAM_STRUCTURE_LOCKED', message: '6강 전용 대진은 5경기로 구성돼요. 진출팀은 6강 진출 관리에서 변경해 주세요.' });
  }

  // ─── group-team ───────────────────────────────────────────────────────────

  async createGroupTeam(user: V1AuthUser, tournamentId: string, dto: CreateGroupTeamDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    await this.loadTournament(tournamentId);

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${tournamentId}`}, 0))`;
      // 그룹이 해당 대회 소속인지 확인
      const group = await tx.v1TournamentGroup.findFirst({
        where: { id: dto.groupId, tournamentId },
      });
      if (!group) {
        throw new NotFoundException({
          code: 'GROUP_NOT_FOUND',
          message: '해당 대회의 조를 찾을 수 없어요.',
        });
      }

      if (group.phase !== 'group' && group.bracketTrack && !['overall', 'upper', 'lower'].includes(group.bracketTrack)) throw new ConflictException({ code: 'MULTI_FINAL_SELECTION_REQUIRED', message: '예선·토너먼트 설정에서 진출팀을 편집해 주세요.' });

      if (dto.isBye && group.phase !== 'round12') {
        throw new BadRequestException({ code: 'BYE_PHASE_INVALID', message: '부전승은 12강 단계에서만 지정할 수 있어요.' });
      }
      if (group.phase === 'round12') {
        const assigned = await tx.v1TournamentGroupTeam.findMany({ where: { groupId: group.id } });
        const emptyByeCount = await tx.v1TournamentByeSlot.count({ where: { groupId: group.id } });
        if (assigned.length + emptyByeCount >= 12 || (dto.isBye && assigned.filter((team) => team.isBye).length + emptyByeCount >= 4)) {
          throw new ConflictException({ code: 'ROUND12_CAPACITY', message: '12강은 최대 12팀, 부전승은 최대 4팀이에요.' });
        }
      }

      // 등록이 해당 대회 소속 + confirmed 상태인지 확인
      await tx.$queryRaw`SELECT id FROM v1_tournament_registrations WHERE id = ${dto.registrationId} FOR UPDATE`;
      const registration = await tx.v1TournamentRegistration.findFirst({
        where: { id: dto.registrationId, tournamentId },
      });
      if (!registration) {
        throw new NotFoundException({
          code: 'REGISTRATION_NOT_FOUND',
          message: '해당 대회의 신청을 찾을 수 없어요.',
        });
      }
      if (registration.status !== 'confirmed') {
        throw new ConflictException({
          code: 'REGISTRATION_NOT_CONFIRMED',
          message: '확정된 신청만 조에 배정할 수 있어요.',
        });
      }

      // 같은 group에 중복 배정 방지 (@@unique([groupId, registrationId]))
      const existing = await tx.v1TournamentGroupTeam.findUnique({
        where: { groupId_registrationId: { groupId: dto.groupId, registrationId: dto.registrationId } },
      });
      if (existing) {
        throw new ConflictException({
          code: 'TEAM_ALREADY_IN_GROUP',
          message: '이미 해당 조에 배정된 팀이에요.',
        });
      }

      if (group.phase !== 'group' && (group.bracketTrack === 'upper' || group.bracketTrack === 'lower')) {
        await assertBracketTrackRegistrationEligible(tx, {
          tournamentId,
          groupId: group.id,
          bracketTrack: group.bracketTrack,
          registrationId: dto.registrationId,
        });
      }

      if (group.phase === 'group') {
        await assertNotInOtherGroupInTx(tx, {
          tournamentId, groupId: group.id, registrationIds: [dto.registrationId],
        });
      }
      await assertNotInOppositeFinalStageInTx(tx, {
        tournamentId, fixtureId: null, groupPhase: group.phase, registrationIds: [dto.registrationId],
      });

      if (dto.isBye) {
        const booked = await tx.v1TournamentMatchDetails.findFirst({ where: {
          groupId: group.id,
          OR: [{ homeRegistrationId: dto.registrationId }, { awayRegistrationId: dto.registrationId }],
          teamMatch: { deletedAt: null },
        } });
        if (booked) throw new ConflictException({ code: 'BYE_TEAM_HAS_MATCH', message: '12강 경기에 배정된 팀은 부전승으로 지정할 수 없어요.' });
      }

      const groupTeam = await tx.v1TournamentGroupTeam.create({
        data: {
          groupId: dto.groupId,
          registrationId: dto.registrationId,
          isBye: dto.isBye ?? false,
          sortOrder: dto.sortOrder ?? 0,
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.bracket.group_team.create',
          targetType: 'tournament_group_team',
          targetId: groupTeam.id,
          afterJson: { groupId: dto.groupId, registrationId: dto.registrationId, isBye: dto.isBye ?? false },
        },
        tx,
      );
      return groupTeam;
    });

    return this.serializeGroupTeam(created);
  }

  // ─── fixture ──────────────────────────────────────────────────────────────

  /** 부전승은 결과가 있는 경기 대신 라운드의 단독 진출 항목으로 저장한다. */
  async createBye(user: V1AuthUser, tournamentId: string, dto: CreateBracketByeDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    await this.loadTournament(tournamentId);
    const { saved, scheduleBefore, scheduleAfter } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${tournamentId}`}, 0))`;
      const scheduleBefore = await captureCompetitionScheduleBefore(tx, tournamentId);
      const group = await tx.v1TournamentGroup.findFirst({ where: { id: dto.groupId, tournamentId } });
      if (!group) throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '해당 대회의 조를 찾을 수 없어요.' });
      if (group.bracketTrack && !['overall', 'upper', 'lower'].includes(group.bracketTrack)) throw new ConflictException({ code: 'MULTI_FINAL_SELECTION_REQUIRED', message: '예선·토너먼트 설정에서 부전승을 포함한 대진을 생성해 주세요.' });
      const limits: Record<string, { teams: number; byes: number }> = {
        round128: { teams: 128, byes: 64 }, round64: { teams: 64, byes: 32 }, round32: { teams: 32, byes: 16 },
        round16: { teams: 16, byes: 8 }, round12: { teams: 12, byes: 4 }, quarter: { teams: 8, byes: 4 }, semi: { teams: 4, byes: 2 },
      };
      const limit = limits[group.phase];
      if (!limit) throw new BadRequestException({ code: 'BYE_PHASE_INVALID', message: '부전승은 결승 이전의 토너먼트 단계에서 등록할 수 있어요.' });
      if (dto.sortOrder >= (group.phase === 'round12' ? 8 : limit.teams)) {
        throw new BadRequestException({ code: 'BYE_POSITION_INVALID', message: '해당 라운드의 대진표 위치 범위를 확인해 주세요.' });
      }
      const registrationId = dto.registrationId ?? null;
      const realAssigned = await tx.v1TournamentGroupTeam.findMany({ where: { groupId: group.id } });
      const emptySlots = await tx.v1TournamentByeSlot.findMany({ where: { groupId: group.id } });
      const assigned = [...realAssigned, ...emptySlots.map((slot) => ({ ...slot, registrationId: null, isBye: true }))];
      const existing = dto.byeId
        ? assigned.find((team) => team.id === dto.byeId && team.isBye)
        : registrationId ? assigned.find((team) => team.registrationId === registrationId) : undefined;
      if (dto.byeId && !existing) throw new NotFoundException({ code: 'BYE_NOT_FOUND', message: '해당 조의 부전승 자리를 찾을 수 없어요.' });
      if ((!existing && assigned.length >= limit.teams) || assigned.filter((team) => team.isBye && team.id !== existing?.id).length >= limit.byes) {
        throw new ConflictException({ code: 'BYE_CAPACITY', message: '해당 라운드의 팀 또는 부전승 정원을 초과했어요.' });
      }
      if (assigned.some((team) => team.isBye && team.id !== existing?.id && team.sortOrder === dto.sortOrder)) {
        throw new ConflictException({ code: 'BYE_POSITION_OCCUPIED', message: '이 위치에 이미 부전승 자리가 있어요.' });
      }
      if (registrationId) {
        await tx.$queryRaw`SELECT id FROM v1_tournament_registrations WHERE id = ${registrationId} FOR UPDATE`;
        const registration = await tx.v1TournamentRegistration.findFirst({ where: { id: registrationId, tournamentId } });
        if (!registration) throw new NotFoundException({ code: 'REGISTRATION_NOT_FOUND', message: '해당 대회의 신청을 찾을 수 없어요.' });
        if (registration.status !== 'confirmed') throw new ConflictException({ code: 'REGISTRATION_NOT_CONFIRMED', message: '확정된 신청만 부전승으로 등록할 수 있어요.' });
        if (group.phase !== 'group' && (group.bracketTrack === 'upper' || group.bracketTrack === 'lower')) {
          await assertBracketTrackRegistrationEligible(tx, {
            tournamentId,
            groupId: group.id,
            bracketTrack: group.bracketTrack,
            registrationId,
          });
        }
        const booked = await tx.v1TournamentMatchDetails.findFirst({ where: {
          tournamentId, group: { phase: group.phase },
          OR: [{ homeRegistrationId: registrationId }, { awayRegistrationId: registrationId }], teamMatch: { deletedAt: null },
        } });
        if (booked) throw new ConflictException({ code: 'BYE_TEAM_HAS_MATCH', message: '해당 라운드의 경기에 배정된 팀은 부전승으로 등록할 수 없어요.' });
        const duplicate = await tx.v1TournamentGroupTeam.findFirst({ where: {
          registrationId, group: { tournamentId, phase: group.phase }, NOT: { id: existing?.id ?? '' },
        } });
        if (duplicate) throw new ConflictException({ code: 'BYE_ALREADY_IN_ROUND', message: '이 팀은 해당 라운드에 이미 배정되어 있어요. 기존 배정을 먼저 해제해 주세요.' });
      }
      // 템플릿이 만든 BYE 자리는 자리 트랜잭션(assignSlotInTx)만 바꾼다 — 그래야 자리·부전승 행·8강 사이드가 함께 움직인다.
      // 팀으로 찾은 행은 부전승이 아닐 수 있다 — 부전승 행만 BYE 자리와 대응한다.
      const linked = existing?.isBye ? await findLinkedByeSlotInTx(tx, group, existing.sortOrder) : null;
      if (linked && existing) {
        if (dto.sortOrder !== existing.sortOrder) throw slotLinkedBye();
        await assignSlotInTx(tx, { admin, adminContext: this.adminContext, games: this.games }, linked.id, registrationId);
        const promoted = await tx.v1TournamentGroupTeam.findFirst({ where: { groupId: group.id, isBye: true, sortOrder: existing.sortOrder } });
        const empty = promoted ? null : await tx.v1TournamentByeSlot.findUniqueOrThrow({ where: { id: existing.id } });
        const synced = promoted ?? { ...empty!, registrationId: null, isBye: true };
        await this.adminContext.logAdminAction(admin, {
          action: 'tournament.bracket.bye.save', targetType: 'tournament_group_team', targetId: synced.id,
          beforeJson: { registrationId: existing.registrationId, isBye: existing.isBye, sortOrder: existing.sortOrder },
          afterJson: { tournamentId, groupId: group.id, phase: group.phase, registrationId, isBye: true, sortOrder: dto.sortOrder },
        }, tx);
        return { saved: synced, scheduleBefore, scheduleAfter: await captureCompetitionScheduleAfter(tx, tournamentId) };
      }
      if (dto.targetFixtureId && dto.targetSide) {
        const target = await tx.v1TournamentMatchDetails.findFirst({ where: { teamMatchId: dto.targetFixtureId, tournamentId,
          teamMatch: { deletedAt: null } }, include: { group: true, teamMatch: { include: { game: true } } } });
        const game = target?.teamMatch.game;
        if (!target?.group || !game || target.group.phase === 'third_place' || !acceptsBracketSource(target.group.phase, group.phase) ||
          (target.group.bracketTrack ?? 'overall') !== (group.bracketTrack ?? 'overall')) throw new ConflictException({ code: 'BYE_POSITION_INVALID', message: '같은 결선의 다음 라운드 경기를 선택해 주세요.' });
        await lockGameRows(tx, [game.id], false);
        const locked = await tx.v1Game.findUniqueOrThrow({ where: { id: game.id }, include: {
          _count: { select: { events: true } }, resultRevisions: { where: { state: { not: 'VOID' } }, select: { id: true } },
        } });
        if (locked.state !== 'SCHEDULED' || locked.currentOfficialRevisionId || locked._count.events || locked.resultRevisions.length || target.teamMatch.status === 'cancelled') throw new ConflictException({ code: 'SLOT_LOCKED', message: '경기가 시작됐거나 기록이 있어요.' });
        const home = dto.targetSide === 'HOME';
        const existingTeam = home ? target.homeRegistrationId : target.awayRegistrationId;
        const edge = await tx.v1TournamentMatchAdvancementEdge.findFirst({ where: { targetTeamMatchId: target.teamMatchId, targetSide: dto.targetSide } });
        if (edge || (home ? target.teamMatch.homeSlotId : target.teamMatch.awaySlotId) ||
          (existingTeam && existingTeam !== existing?.registrationId)) throw new ConflictException({ code: 'BYE_POSITION_OCCUPIED', message: '이미 팀 또는 진출 연결이 있는 자리예요.' });
        if (existing?.registrationId) {
          const prior = await tx.v1TournamentMatchDetails.findFirst({ where: { groupId: target.groupId, teamMatch: { deletedAt: null },
            OR: [{ homeRegistrationId: existing.registrationId }, { awayRegistrationId: existing.registrationId }] } });
          if (prior && (prior.teamMatchId !== target.teamMatchId || existingTeam !== existing.registrationId)) throw new ConflictException({ code: 'BYE_POSITION_OCCUPIED', message: '먼저 기존 직행 자리를 연결한 뒤 위치를 옮겨 주세요.' });
        }
        const slot = await tx.v1TournamentSlot.create({ data: { tournamentId, groupId: group.id, kind: 'BYE',
          entryScope: 'legacy', position: dto.sortOrder + 1, byeSortOrder: dto.sortOrder, registrationId } });
        await updateTournamentMatchInTx(tx, { teamMatchId: target.teamMatchId, [home ? 'homeRegistrationId' : 'awayRegistrationId']: registrationId });
        await tx.v1TeamMatch.update({ where: { id: target.teamMatchId }, data: { [home ? 'homeSlotId' : 'awaySlotId']: slot.id } });
      }
      let row: Parameters<TournamentBracketService['serializeGroupTeam']>[0];
      if (registrationId) {
        if (existing?.registrationId === null) {
          row = await tx.v1TournamentGroupTeam.create({ data: { id: existing.id, groupId: group.id, registrationId, isBye: true, sortOrder: dto.sortOrder, createdAt: existing.createdAt } });
          await tx.v1TournamentByeSlot.delete({ where: { id: existing.id } });
        } else {
          row = existing
            ? await tx.v1TournamentGroupTeam.update({ where: { id: existing.id }, data: { registrationId, isBye: true, sortOrder: dto.sortOrder } })
            : await tx.v1TournamentGroupTeam.create({ data: { groupId: group.id, registrationId, isBye: true, sortOrder: dto.sortOrder } });
        }
      } else {
        const slot = existing?.registrationId === null
          ? await tx.v1TournamentByeSlot.update({ where: { id: existing.id }, data: { sortOrder: dto.sortOrder } })
          : await tx.v1TournamentByeSlot.create({ data: { ...(existing ? { id: existing.id, createdAt: existing.createdAt } : {}), groupId: group.id, sortOrder: dto.sortOrder } });
        if (existing?.registrationId) {
          await tx.v1TournamentGroupTeam.delete({ where: { id: existing.id } });
          await tx.v1TournamentStanding.deleteMany({ where: { groupId: group.id, registrationId: existing.registrationId } });
        }
        row = { ...slot, registrationId: null, isBye: true };
      }
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.bracket.bye.save', targetType: 'tournament_group_team', targetId: row.id,
        beforeJson: existing ? { registrationId: existing.registrationId, isBye: existing.isBye, sortOrder: existing.sortOrder } : undefined,
        afterJson: { tournamentId, groupId: group.id, phase: group.phase, registrationId: dto.registrationId ?? null, isBye: true, sortOrder: dto.sortOrder },
      }, tx);
      return { saved: row, scheduleBefore, scheduleAfter: await captureCompetitionScheduleAfter(tx, tournamentId) };
    });
    this.announceFixtureSchedule(tournamentId, scheduleAfter, scheduleBefore);
    return this.serializeGroupTeam(saved);
  }

  /**
   * 같은 요청 고유 키로 처음 돌려준 응답을 그대로 재생한다(전역 멱등 계약). 기록이 없거나 보관 기간(30일)이 지났으면 null(새 요청).
   * 계약의 예외: 처음 만든 경기가 그 뒤 지워졌으면 지워진 경기의 옛 본문 대신 RESOURCE_GONE 이다.
   */
  private async replayClientFixture(
    db: Prisma.TransactionClient, userId: string, tournamentId: string, clientKey: string, payloadHash: string,
  ): Promise<SerializedCanonicalFixture | null> {
    const prior = await db.v1IdempotencyRecord.findFirst({
      where: {
        actorUserId: userId, action: FIXTURE_CLIENT_CREATE_ACTION, resourceType: V1GameSourceType.TEAM_MATCH,
        idempotencyKey: clientKey, expiresAt: { gt: new Date() },
      },
      select: { resourceId: true, payloadHash: true, responseBody: true },
    });
    if (!prior) return null;
    if (prior.payloadHash !== payloadHash) {
      throw new ConflictException({
        code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE',
        message: '같은 경기 생성 키를 다른 내용으로 다시 사용할 수 없어요.',
      });
    }
    const alive = await db.v1TournamentMatchDetails.findFirst({
      where: { teamMatchId: prior.resourceId, tournamentId, teamMatch: { deletedAt: null } },
      select: { teamMatchId: true },
    });
    if (!alive) {
      throw new ConflictException({
        code: 'COMMAND_IDEMPOTENCY_RESOURCE_GONE',
        message: '이 요청으로 만든 경기가 이미 지워졌어요. 다시 추가해 주세요.',
      });
    }
    return prior.responseBody as unknown as SerializedCanonicalFixture;
  }

  async createFixture(user: V1AuthUser, tournamentId: string, dto: CreateFixtureDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const tournament = await this.loadTournament(tournamentId);
    this.assertStandardBracket(tournament);

    const legNumber = dto.legNumber ?? 1;
    // 저장과 같은 정규화(resolvePlaceSnapshot)를 거친 값으로 해시를 만든다 — 안 맞추면 같은 번호 재시도가 해시 불일치 409 가 난다.
    const requestedPlace = this.fixturePlace(dto);
    const requestedVenue = requestedPlace?.name ?? null;
    const pinnedPlace = requestedPlace?.providerPlaceId ? requestedPlace : null;
    // 번호를 서버가 정하는 요청의 내용 해시 — 번호는 빼고(재시도마다 달라진다) 보낸 번호가 있으면 넣는다.
    // 요청에 실린 값만 넣는다: 대회 기본 장소·등록 상태처럼 재시도 사이에 바뀔 수 있는 서버 상태에 기대면 같은 요청이 409 가 된다.
    const clientKey = dto.clientCommandId ? `tournament-fixture-client:${tournamentId}:${dto.clientCommandId}` : null;
    const clientPayloadHash = canonicalGameCommandPayloadHash({
      tournamentId,
      groupId: dto.groupId ?? null,
      round: dto.round,
      legNumber,
      parentFixtureId: dto.parentFixtureId ?? null,
      homeRegistrationId: dto.homeRegistrationId ?? null,
      awayRegistrationId: dto.awayRegistrationId ?? null,
      scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt).toISOString() : null,
      venue: requestedVenue,
      place: requestedPlace,
      ...(dto.fixtureNumber !== undefined ? { fixtureNumber: dto.fixtureNumber } : {}),
    });
    // 재생은 바뀔 수 있는 상태(조·등록 확정 여부)를 검증하기 전에 한다 — 이미 만든 경기가 그 사이 등록 취소 때문에 재생 불가가 되면 안 된다.
    // 잠금 없는 조회라 동시 첫 요청은 못 막는다 — 그 직렬화는 아래 트랜잭션 안의 같은 조회가 맡는다.
    if (clientKey) {
      const replay = await this.replayClientFixture(this.prisma, user.id, tournamentId, clientKey, clientPayloadHash);
      if (replay) return replay;
    }

    // groupId가 주어지면 해당 대회 소속인지 확인
    if (dto.groupId) {
      const group = await this.prisma.v1TournamentGroup.findFirst({
        where: { id: dto.groupId, tournamentId },
      });
      if (!group) {
        throw new NotFoundException({
          code: 'GROUP_NOT_FOUND',
          message: '해당 대회의 조를 찾을 수 없어요.',
        });
      }
    }

    // AGF-3: homeRegistrationId / awayRegistrationId 유효성 검증
    if (dto.homeRegistrationId !== undefined && dto.homeRegistrationId !== null) {
      const homeReg = await this.prisma.v1TournamentRegistration.findFirst({
        where: { id: dto.homeRegistrationId, tournamentId, status: 'confirmed' },
      });
      if (!homeReg) {
        throw new BadRequestException({
          code: 'HOME_REGISTRATION_INVALID',
          message: '홈 팀 신청이 해당 대회에 존재하지 않거나 확정되지 않았어요.',
        });
      }
    }
    if (dto.awayRegistrationId !== undefined && dto.awayRegistrationId !== null) {
      const awayReg = await this.prisma.v1TournamentRegistration.findFirst({
        where: { id: dto.awayRegistrationId, tournamentId, status: 'confirmed' },
      });
      if (!awayReg) {
        throw new BadRequestException({
          code: 'AWAY_REGISTRATION_INVALID',
          message: '어웨이 팀 신청이 해당 대회에 존재하지 않거나 확정되지 않았어요.',
        });
      }
    }
    if (
      dto.homeRegistrationId &&
      dto.awayRegistrationId &&
      dto.homeRegistrationId === dto.awayRegistrationId
    ) {
      throw new BadRequestException({
        code: 'FIXTURE_SAME_TEAM',
        message: '같은 팀끼리 경기를 만들 수 없어요.',
      });
    }

    // A replayed request creates nothing, so it announces nothing.
    const created: { scheduleAfter: readonly FixtureScheduleSnapshot[] | null } = { scheduleAfter: null };
    const body = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${tournamentId}`}, 0))`;
      // 요청 고유 키 재전송: 번호를 정하기 전에 처음 만든 경기를 찾는다(번호가 달라져 좌표 멱등이 안 걸리는 재시도를 막는다).
      if (clientKey) {
        const replay = await this.replayClientFixture(tx, user.id, tournamentId, clientKey, clientPayloadHash);
        if (replay) return replay;
      }
      // Numbers are tournament-wide and archived fixtures keep theirs, so the allocation reads every row.
      const fixtureNumber =
        dto.fixtureNumber ??
        ((await tx.v1TournamentMatchDetails.aggregate({ where: { tournamentId }, _max: { fixtureNumber: true } }))._max.fixtureNumber ?? 0) + 1;
      const commandPayload = {
        tournamentId,
        groupId: dto.groupId ?? null,
        round: dto.round,
        fixtureNumber,
        legNumber,
        parentFixtureId: dto.parentFixtureId ?? null,
        homeRegistrationId: dto.homeRegistrationId ?? null,
        awayRegistrationId: dto.awayRegistrationId ?? null,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt).toISOString() : null,
        venue: requestedVenue ?? tournament.venue ?? null,
        // 핀 없는 요청의 해시는 예전과 같게 둔다(재시도 중인 명령이 불일치로 막히지 않게).
        ...(pinnedPlace ? pinnedPlaceFingerprint(pinnedPlace) : {}),
      };
      const durableCommandId = `tournament-fixture:${tournamentId}:${dto.round}:${fixtureNumber}:${legNumber}`;
      const payloadHash = canonicalGameCommandPayloadHash(commandPayload);
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', durableCommandId);
      const group = dto.groupId
        ? await tx.v1TournamentGroup.findFirst({ where: { id: dto.groupId, tournamentId }, select: { name: true, phase: true, bracketTrack: true } })
        : null;
      if (dto.groupId && group === null) {
        throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '해당 대회의 조를 찾을 수 없어요.' });
      }
      if (group && group.phase !== 'group' && (group.bracketTrack === 'upper' || group.bracketTrack === 'lower')) {
        for (const registrationId of [dto.homeRegistrationId, dto.awayRegistrationId]) {
          if (registrationId === undefined || registrationId === null) continue;
          await assertBracketTrackRegistrationEligible(tx, {
            tournamentId,
            groupId: dto.groupId!,
            bracketTrack: group.bracketTrack,
            registrationId,
          });
        }
      }
      if (dto.groupId && group && ['round128', 'round64', 'round32', 'round16', 'round12', 'quarter', 'semi'].includes(group.phase)) {
        const byeTeam = await tx.v1TournamentGroupTeam.findFirst({ where: {
          groupId: dto.groupId, isBye: true,
          registrationId: { in: [dto.homeRegistrationId, dto.awayRegistrationId].filter((id): id is string => typeof id === 'string') },
        } });
        if (byeTeam) throw new ConflictException({ code: 'BYE_TEAM_HAS_MATCH', message: '부전승팀은 해당 라운드의 경기에 넣을 수 없어요. 다음 라운드에 직접 배정해 주세요.' });
      }
      const pinnedTournament = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
        where: { id: tournamentId, deletedAt: null },
        select: {
          id: true,
          sportId: true,
          regionId: true,
          title: true,
          ...TOURNAMENT_VENUE_SELECT,
          competitionConfigVersionId: true,
        },
      });
      if (!pinnedTournament?.competitionConfigVersionId) {
        throw new ConflictException({
          code: 'COMPETITION_CONFIG_REQUIRED',
          message: '대회 경기에는 활성 경기 규칙 버전이 필요해요.',
        });
      }

      let parentTeamMatchId: string | null = null;
      if (dto.parentFixtureId) {
        const canonicalParent = await tx.v1TournamentMatchDetails.findFirst({
          where: {
            tournamentId,
            teamMatchId: dto.parentFixtureId,
            teamMatch: { deletedAt: null },
          },
          select: { teamMatchId: true },
        });
        if (canonicalParent === null) {
          throw new NotFoundException({
            code: 'PARENT_MATCH_NOT_FOUND',
            message: '상위 대진을 찾을 수 없어요.',
          });
        }
        parentTeamMatchId = canonicalParent.teamMatchId;
      }

      const existingDetails = await tx.v1TournamentMatchDetails.findFirst({
        where: { tournamentId, round: dto.round, fixtureNumber, legNumber },
        select: FIXTURE_REPLAY_SELECT,
      });
      if (existingDetails?.teamMatch) {
        assertReplayableFixture(existingDetails.teamMatch, tournamentId);
        const existingPayload = {
          tournamentId: existingDetails.tournamentId,
          groupId: existingDetails.groupId,
          round: existingDetails.round,
          fixtureNumber: existingDetails.fixtureNumber,
          legNumber: existingDetails.legNumber,
          parentFixtureId: existingDetails.parentTeamMatchId,
          homeRegistrationId: existingDetails.homeRegistrationId,
          awayRegistrationId: existingDetails.awayRegistrationId,
          scheduledAt: existingDetails.teamMatch.startAt?.toISOString() ?? null,
          venue: existingDetails.teamMatch.placeName,
          // 요청이 핀을 명시했을 때만 비교한다 — 핀 없는 요청은 대회 기본 장소의 핀을 물려받아 저장될 수 있다.
          ...(pinnedPlace
            ? pinnedPlaceFingerprint({
                address: existingDetails.teamMatch.placeAddress,
                latitude: existingDetails.teamMatch.placeLatitude,
                longitude: existingDetails.teamMatch.placeLongitude,
                provider: existingDetails.teamMatch.placeProvider,
                providerPlaceId: existingDetails.teamMatch.placeProviderId,
              })
            : {}),
        };
        if (canonicalGameCommandPayloadHash(existingPayload) !== payloadHash) {
          throw new ConflictException({
            code: 'COMMAND_IDEMPOTENCY_PAYLOAD_REUSE',
            message: '같은 경기 생성 키를 다른 내용으로 다시 사용할 수 없어요.',
          });
        }
        // 번호를 함께 보낸 키 요청이 좌표로 재생되면 키도 이 경기에 묶어 둔다 — 안 묶으면 그 뒤 경기가 옮겨지거나
        // 지워졌을 때 같은 키 재시도가 재생·RESOURCE_GONE 대신 새 경기를 만든다(위 키 조회에서 기록이 없었던 경우다).
        const replayed = fixtureReplayResult(existingDetails);
        const body = this.serializeCanonicalFixture(replayed, toPlaceView(replayed));
        if (clientKey) await recordClientFixtureKey(tx, user.id, clientKey, clientPayloadHash, body);
        return body;
      }

      const archived = await tx.v1TournamentMatchDetails.findMany({
        where: { tournamentId, round: { startsWith: dto.round + ':deleted:' }, fixtureNumber, legNumber, teamMatch: { deletedAt: { not: null } } },
        select: { teamMatchId: true },
      });
      const creationCommandId = await nextFixtureCreationCommandId(tx, durableCommandId, tournamentId, archived.length, user.id);
      const registrationIds = [dto.homeRegistrationId, dto.awayRegistrationId].filter(
        (registrationId): registrationId is string => registrationId !== null && registrationId !== undefined,
      );
      const registrations = await tx.v1TournamentRegistration.findMany({
        where: { id: { in: registrationIds }, tournamentId, status: 'confirmed' },
        include: {
          team: { select: { id: true, name: true } },
          players: {
            where: { removedAt: null },
            select: {
              id: true,
              userId: true,
              realName: true,
              registrationId: true,
              user: { select: { profile: { select: { nickname: true, displayName: true } } } },
            },
            orderBy: { id: 'asc' },
          },
        },
      });
      const registrationById = new Map(registrations.map((registration) => [registration.id, registration]));
      const home = dto.homeRegistrationId ? registrationById.get(dto.homeRegistrationId) : undefined;
      const away = dto.awayRegistrationId ? registrationById.get(dto.awayRegistrationId) : undefined;
      if (dto.homeRegistrationId && !home) {
        throw new BadRequestException({
          code: 'HOME_REGISTRATION_INVALID',
          message: '홈 팀 신청이 해당 대회에 존재하지 않거나 확정되지 않았어요.',
        });
      }
      if (dto.awayRegistrationId && !away) {
        throw new BadRequestException({
          code: 'AWAY_REGISTRATION_INVALID',
          message: '어웨이 팀 신청이 해당 대회에 존재하지 않거나 확정되지 않았어요.',
        });
      }

      await assertNotInOppositeFinalStageInTx(tx, {
        tournamentId, fixtureId: null, groupPhase: group?.phase ?? null, round: dto.round, registrationIds: [dto.homeRegistrationId, dto.awayRegistrationId],
      });
      if (dto.groupId && group) {
        await ensureGroupPhaseTeamsInTx(tx, admin, tournamentId, dto.groupId, group.phase, [dto.homeRegistrationId, dto.awayRegistrationId]);
      }

      await assertNewFixtureScheduleKeepsStageOrder(tx, {
        tournamentId, phase: group?.phase, round: dto.round, startAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
      });

      const [homeJerseys, awayJerseys] = await Promise.all([
        home ? readJerseyNumbers(tx, home.id) : Promise.resolve(new Map<string, number>()),
        away ? readJerseyNumbers(tx, away.id) : Promise.resolve(new Map<string, number>()),
      ]);
      const creation = await createTournamentMatchInTx(tx, this.games, {
        tournamentId,
        groupId: dto.groupId ?? null,
        round: dto.round,
        fixtureNumber,
        legNumber,
        parentTeamMatchId,
        homeRegistrationId: dto.homeRegistrationId ?? null,
        awayRegistrationId: dto.awayRegistrationId ?? null,
        sportId: pinnedTournament.sportId,
        regionId: pinnedTournament.regionId ?? null,
        title: `${pinnedTournament.title} · ${competitionMatchLabel({ groupName: group?.name, round: dto.round, legNumber })} ${fixtureNumber}`,
        place: requestedPlace ?? tournamentVenueSnapshot(pinnedTournament),
        startAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        createdByUserId: user.id,
        competitionConfigVersionId: pinnedTournament.competitionConfigVersionId,
        home: {
          id: home?.team.id ?? null,
          name: home?.team.name ?? '홈 팀 미정',
          participants: home?.players.map((player) => ({
            sourceParticipantId: player.id,
            userId: player.userId,
            sideKey: V1GameSideKey.HOME,
            displayNameSnapshot: participantDisplayName(player),
            jerseyNumber: homeJerseys.get(player.id),
          })),
        },
        away: {
          id: away?.team.id ?? null,
          name: away?.team.name ?? '어웨이 팀 미정',
          participants: away?.players.map((player) => ({
            sourceParticipantId: player.id,
            userId: player.userId,
            sideKey: V1GameSideKey.AWAY,
            displayNameSnapshot: participantDisplayName(player),
            jerseyNumber: awayJerseys.get(player.id),
          })),
        },
        actor: {
          actorType: 'USER',
          actorUserId: user.id,
          role: 'platform_ops',
          tournamentId,
        },
        durableCommandId: creationCommandId,
        payloadHash,
      });
      // 위 참가자 복사는 이 순간의 스냅샷이라, 신청 확정 타이밍이 어긋나거나 그 뒤로
      // 명단이 바뀌면 복사가 낡아진다. 양 팀의 명단 재계산 이벤트를 남겨 실제 신청 명단과
      // 다시 맞춘다 — 이미 같으면 no-op이다.
      await enqueueRosterResync(tx, competitionTeamTargets(tournamentId, [home?.team.id, away?.team.id]));
      const teamMatch = await tx.v1TeamMatch.findUniqueOrThrow({
        where: { id: creation.teamMatchId },
        select: {
          id: true,
          tournamentId: true,
          hostTeamId: true,
          approvedApplicantTeamId: true,
          startAt: true,
          ...PLACE_SELECT,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.bracket.fixture.create',
          targetType: 'team_match',
          targetId: teamMatch.id,
          afterJson: {
            tournamentId,
            round: dto.round,
            fixtureNumber,
            status: teamMatch.status,
          },
        },
        tx,
      );
      const createdRow = {
        ...teamMatch,
        tournamentId,
        groupId: dto.groupId ?? null,
        round: dto.round,
        fixtureNumber,
        legNumber,
        parentTeamMatchId,
        homeRegistrationId: dto.homeRegistrationId ?? null,
        awayRegistrationId: dto.awayRegistrationId ?? null,
      };
      const body = this.serializeCanonicalFixture(createdRow, toPlaceView(createdRow));
      if (clientKey) await recordClientFixtureKey(tx, user.id, clientKey, clientPayloadHash, body);
      created.scheduleAfter = await captureFixtureScheduleAfter(tx, [creation.teamMatchId]);
      return body;
    });
    if (created.scheduleAfter !== null) this.announceFixtureSchedule(tournamentId, created.scheduleAfter);
    return body;
  }

  /** Persist the next match's HOME/AWAY source (WINNER or LOSER DAG). Existing result projection owns promotion. */
  async updateBracketSources(user: V1AuthUser, fixtureId: string, dto: UpdateBracketSourcesDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { fixtureId });
    const initial = await this.prisma.v1TournamentMatchDetails.findUnique({ where: { teamMatchId: fixtureId }, select: { tournamentId: true } });
    if (!initial) throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    const initialTournament = await this.loadTournament(initial.tournamentId);
    if (!initialTournament.stagePlan) this.assertStandardBracket(initialTournament);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${initial.tournamentId}`}, 0))`;
      const stagedTournament = initialTournament.stagePlan ? await findTournamentOnSurfaceOrThrow(tx, TOURNAMENT_KINDS, { where: { id: initial.tournamentId }, select: { stagePlan: true, status: true } }) : null;
      if (stagedTournament?.stagePlan) {
        const current = await tx.v1TournamentMatchDetails.findUniqueOrThrow({ where: { teamMatchId: fixtureId }, select: { group: { select: { poolKey: true } } } });
        const plan = stagedTournament.stagePlan as unknown as StoredStagePlan;
        const pool = plan.stages.flatMap(stage => stage.pools).find(pool => pool.key === current.group?.poolKey);
        if (!pool || pool.format !== 'knockout' || !['draft', 'open', 'closed', 'in_progress'].includes(stagedTournament.status)) throw new ConflictException({ code: 'BRACKET_SOURCE_LOCKED', message: '종료 전 토너먼트 편성에서만 경기 연결을 수정할 수 있어요.' });
        if (pool.seeding === 'cross_group_top_three' || pool.sixTeamFinalBye) throw new ConflictException({ code: 'STAGE_SEEDING_LOCKED', message: '자동 진출 규칙의 연결을 유지해야 해요. 교차 시드 또는 6강 결승 직행 관리에서 변경해 주세요.' });
      }
      const allEdges = await tx.v1TournamentMatchAdvancementEdge.findMany({ where: { tournamentId: initial.tournamentId } });
      const old = allEdges.filter((edge) => edge.targetTeamMatchId === fixtureId);
      const rawDesired = (['HOME', 'AWAY'] as const).map((side) => {
        const dtoId = side === 'HOME' ? dto.homeSourceFixtureId : dto.awaySourceFixtureId;
        const dtoOutcome = side === 'HOME' ? dto.homeSourceOutcome : dto.awaySourceOutcome;
        const existingEdge = old.find((edge) => edge.targetSide === side);
        if (dtoId === undefined) {
          return {
            side,
            id: existingEdge?.sourceTeamMatchId ?? null,
            outcome: dtoOutcome ?? existingEdge?.sourceOutcome ?? null,
          };
        }
        return { side, id: dtoId ?? null, outcome: dtoOutcome ?? null };
      });
      const ids = [...new Set([fixtureId, ...old.map((edge) => edge.sourceTeamMatchId), ...rawDesired.flatMap((source) => source.id ? [source.id] : [])])].sort();
      const phases = await tx.v1TournamentMatchDetails.findMany({
        where: { tournamentId: initial.tournamentId, teamMatchId: { in: ids }, teamMatch: { deletedAt: null } },
        select: { teamMatchId: true, group: { select: { phase: true, bracketTrack: true } } },
      });
      if (phases.length !== ids.length) throw new BadRequestException({ code: 'BRACKET_SOURCE_INVALID', message: '같은 대회의 삭제되지 않은 경기만 연결할 수 있어요.' });
      const targetPhase = phases.find((match) => match.teamMatchId === fixtureId)?.group?.phase;
      const defaultOutcome: 'WINNER' | 'LOSER' = targetPhase === 'third_place' ? 'LOSER' : 'WINNER';
      const desired = rawDesired.map((entry) => ({
        side: entry.side,
        id: entry.id,
        outcome: entry.id === null ? null : (entry.outcome ?? defaultOutcome),
      }));
      // DAG cycle check before acquiring Game row locks.
      const outgoing = new Map<string, string[]>();
      for (const edge of allEdges) {
        if (edge.targetTeamMatchId === fixtureId) continue;
        const list = outgoing.get(edge.sourceTeamMatchId) ?? [];
        list.push(edge.targetTeamMatchId);
        outgoing.set(edge.sourceTeamMatchId, list);
      }
      const reachableFromTarget = new Set<string>([fixtureId]);
      const queue: string[] = [fixtureId];
      while (queue.length > 0) {
        const current = queue.shift()!;
        for (const nextId of outgoing.get(current) ?? []) {
          if (!reachableFromTarget.has(nextId)) {
            reachableFromTarget.add(nextId);
            queue.push(nextId);
          }
        }
      }
      const picked = desired.filter((source): source is { side: 'HOME' | 'AWAY'; id: string; outcome: 'WINNER' | 'LOSER' } => source.id !== null && source.outcome !== null);
      if (picked.some((source) => reachableFromTarget.has(source.id))) {
        throw new BadRequestException({ code: 'BRACKET_SOURCE_CYCLE', message: '순환 연결이 생기는 경기는 연결할 수 없어요.' });
      }
      if (picked.length === 2 && picked[0].id === picked[1].id) throw new BadRequestException({ code: 'BRACKET_SOURCE_INVALID', message: '양쪽 자리에 같은 경기를 연결할 수 없어요.' });
      const upstreamIds = ids.filter((id) => id !== fixtureId);
      if (upstreamIds.length) await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id IN (${Prisma.join(upstreamIds)}) ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${fixtureId} FOR UPDATE`;
      await tx.$queryRaw`SELECT team_match_id FROM v1_tournament_match_details WHERE tournament_id = ${initial.tournamentId} AND team_match_id IN (${Prisma.join(ids)}) ORDER BY team_match_id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
      const matches = await tx.v1TournamentMatchDetails.findMany({
        where: { tournamentId: initial.tournamentId, teamMatchId: { in: ids }, teamMatch: { deletedAt: null } },
        include: { group: { select: { phase: true } }, teamMatch: { select: { status: true, game: { select: { state: true, currentOfficialRevisionId: true } } } } },
      });
      if (matches.length !== ids.length) throw new BadRequestException({ code: 'BRACKET_SOURCE_INVALID', message: '같은 대회의 삭제되지 않은 경기만 연결할 수 있어요.' });
      if (matches.some((match) => match.legNumber !== 1 || match.parentTeamMatchId !== null || match.teamMatch.status !== 'matched' || match.teamMatch.game?.state !== 'SCHEDULED' || match.teamMatch.game.currentOfficialRevisionId !== null)) {
        throw new ConflictException({ code: 'BRACKET_SOURCE_LOCKED', message: '연결은 모든 대상 경기가 시작되기 전에 설정해 주세요. 홈·어웨이 2차전 연결은 지원하지 않아요.' });
      }
      const target = matches.find((match) => match.teamMatchId === fixtureId)!;
      for (const source of picked) {
        const registrationId = source.side === 'HOME' ? target.homeRegistrationId : target.awayRegistrationId;
        if (registrationId !== null) throw new ConflictException({ code: 'BRACKET_SOURCE_SLOT_ASSIGNED', message: '진출 경기를 연결할 자리는 팀을 미정으로 설정해 주세요.' });
        const occupied = await tx.v1TournamentMatchAdvancementEdge.findFirst({ where: { sourceTeamMatchId: source.id, sourceOutcome: source.outcome, targetTeamMatchId: { not: fixtureId } } });
        if (occupied) throw new ConflictException({ code: 'BRACKET_SOURCE_ALREADY_LINKED', message: '이미 다른 경기에 진출하도록 연결된 경기예요.' });
      }
      await tx.v1TournamentMatchAdvancementEdge.deleteMany({ where: { targetTeamMatchId: fixtureId } });
      for (const source of picked) await tx.v1TournamentMatchAdvancementEdge.create({ data: { tournamentId: initial.tournamentId, sourceTeamMatchId: source.id, sourceOutcome: source.outcome, targetTeamMatchId: fixtureId, targetSide: source.side } });
      const bracketSources = picked.map((source) => ({ fixtureId: source.id, side: source.side, outcome: source.outcome }));
      await this.adminContext.logAdminAction(admin, { action: 'tournament.bracket.sources.update', targetType: 'team_match', targetId: fixtureId, beforeJson: old, afterJson: bracketSources }, tx);
      if (stagedTournament?.stagePlan) await tx.v1Tournament.update({ where: { id: initial.tournamentId }, data: { stagePlanRevision: { increment: 1 } } });
      return { fixtureId, bracketSources };
    });
  }

  /** 시작 전 경기의 홈·원정 자리·팀·라벨·게임 사이드·진출 연결 방향을 원자적으로 맞바꾼다. */
  async swapFixtureSides(user: V1AuthUser, fixtureId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { fixtureId });
    const initial = await this.prisma.v1TournamentMatchDetails.findUnique({ where: { teamMatchId: fixtureId }, select: { tournamentId: true } });
    if (!initial) throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    const tournament = await this.loadTournament(initial.tournamentId);
    if (tournament.sixTeamBracket != null) {
      throw new ConflictException({ code: 'FIXTURE_SIDE_SWAP_UNSUPPORTED', message: '6강 결승 직행 대진에서는 홈·원정 맞바꾸기를 지원하지 않아요.' });
    }
    return this.prisma.$transaction(async (tx) => {
      await lockCompetitionForBracketMutationInTx(tx, tournament);
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${fixtureId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ${fixtureId} FOR UPDATE`;
      await tx.$queryRaw`SELECT team_match_id FROM v1_tournament_match_details WHERE tournament_id = ${initial.tournamentId} AND team_match_id = ${fixtureId} FOR UPDATE`;
      const detail = await tx.v1TournamentMatchDetails.findFirst({
        where: { tournamentId: initial.tournamentId, teamMatchId: fixtureId },
        include: {
          group: { select: { phase: true } },
          teamMatch: {
            include: {
              homeSlot: { include: { group: { select: { phase: true } } } },
              awaySlot: { include: { group: { select: { phase: true } } } },
              game: { include: { _count: { select: { events: true } }, sides: true } },
            },
          },
        },
      });
      if (!detail || detail.teamMatch.deletedAt !== null) {
        throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
      }
      if (!['matched', 'scheduled'].includes(detail.teamMatch.status)) {
        throw new ConflictException({ code: 'FIXTURE_NOT_SWAPPABLE', message: '취소됐거나 끝난 경기는 홈·원정을 바꿀 수 없어요.' });
      }
      const game = detail.teamMatch.game;
      if (!game || game.sourceType !== V1GameSourceType.TEAM_MATCH) {
        throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_MISSING', message: '대회 경기의 정본 TeamMatch 게임을 찾을 수 없어요.' });
      }
      if (game.currentOfficialRevisionId !== null) {
        throw new ConflictException({ code: 'FIXTURE_HAS_RESULT', message: '결과가 확정된 경기는 홈·원정을 바꿀 수 없어요.' });
      }
      if (game.state !== 'SCHEDULED' || (game._count?.events ?? 0) > 0) {
        throw new ConflictException({ code: 'FIXTURE_ALREADY_STARTED', message: '진행 중이거나 기록이 있는 경기는 홈·원정을 바꿀 수 없어요.' });
      }

      const incoming = await tx.v1TournamentMatchAdvancementEdge.findMany({ where: { targetTeamMatchId: fixtureId } });
      // Legacy round12 BYE slots encode target side in sortOrder parity.
      for (const [slot, newSide] of [
        [detail.teamMatch.homeSlot, 'AWAY'] as const,
        [detail.teamMatch.awaySlot, 'HOME'] as const,
      ]) {
        if (!slot || slot.kind !== 'BYE' || slot.byeSortOrder == null || slot.groupId === null || slot.group?.phase !== 'round12') continue;
        const nextSortOrder = Math.floor(slot.byeSortOrder / 2) * 2 + (newSide === 'AWAY' ? 1 : 0);
        if (nextSortOrder === slot.byeSortOrder) continue;
        const [occupied, occupiedEmpty] = await Promise.all([
          tx.v1TournamentGroupTeam.findFirst({ where: { groupId: slot.groupId, isBye: true, sortOrder: nextSortOrder } }),
          tx.v1TournamentByeSlot.findUnique({ where: { groupId_sortOrder: { groupId: slot.groupId, sortOrder: nextSortOrder } } }),
        ]);
        if (occupied || occupiedEmpty) {
          throw new ConflictException({ code: 'BYE_POSITION_OCCUPIED', message: '이 위치에 다른 부전승이 있어요.' });
        }
        await tx.v1TournamentGroupTeam.updateMany({ where: { groupId: slot.groupId, isBye: true, sortOrder: slot.byeSortOrder }, data: { sortOrder: nextSortOrder } });
        await tx.v1TournamentByeSlot.updateMany({ where: { groupId: slot.groupId, sortOrder: slot.byeSortOrder }, data: { sortOrder: nextSortOrder } });
        await tx.v1TournamentSlot.update({ where: { id: slot.id }, data: { byeSortOrder: nextSortOrder } });
      }

      if (incoming.length > 0) {
        await tx.v1TournamentMatchAdvancementEdge.deleteMany({ where: { targetTeamMatchId: fixtureId } });
        for (const edge of incoming) {
          await tx.v1TournamentMatchAdvancementEdge.create({
            data: {
              tournamentId: detail.tournamentId,
              sourceTeamMatchId: edge.sourceTeamMatchId,
              sourceOutcome: edge.sourceOutcome,
              targetTeamMatchId: edge.targetTeamMatchId,
              targetSide: edge.targetSide === 'HOME' ? 'AWAY' : 'HOME',
            },
          });
        }
      }

      await tx.v1TournamentMatchDetails.update({
        where: { teamMatchId: fixtureId },
        data: {
          homeRegistrationId: detail.awayRegistrationId,
          awayRegistrationId: detail.homeRegistrationId,
          homeDisplayLabel: detail.awayDisplayLabel,
          awayDisplayLabel: detail.homeDisplayLabel,
        },
      });
      await tx.v1TeamMatch.update({
        where: { id: fixtureId },
        data: {
          hostTeamId: detail.teamMatch.approvedApplicantTeamId,
          approvedApplicantTeamId: detail.teamMatch.hostTeamId,
          homeSlotId: detail.teamMatch.awaySlotId,
          awaySlotId: detail.teamMatch.homeSlotId,
        },
      });

      const txAny = tx as unknown as {
        v1GameSide?: { findMany?: Prisma.TransactionClient['v1GameSide']['findMany']; update: Prisma.TransactionClient['v1GameSide']['update'] };
        v1GameLineup?: { updateMany?: Prisma.TransactionClient['v1GameLineup']['updateMany'] };
        v1GameParticipant?: { updateMany?: Prisma.TransactionClient['v1GameParticipant']['updateMany'] };
        v1GameRosterAdjustment?: { findMany?: Prisma.TransactionClient['v1GameRosterAdjustment']['findMany']; update?: Prisma.TransactionClient['v1GameRosterAdjustment']['update'] };
        v1GameRosterRole?: { findMany?: Prisma.TransactionClient['v1GameRosterRole']['findMany']; update?: Prisma.TransactionClient['v1GameRosterRole']['update'] };
        v1TeamTacticsBoard?: { findMany?: Prisma.TransactionClient['v1TeamTacticsBoard']['findMany']; update?: Prisma.TransactionClient['v1TeamTacticsBoard']['update'] };
        v1TeamTacticsBoardEntry?: { findMany?: Prisma.TransactionClient['v1TeamTacticsBoardEntry']['findMany']; updateMany?: Prisma.TransactionClient['v1TeamTacticsBoardEntry']['updateMany'] };
      };
      const sides = txAny.v1GameSide?.findMany
        ? await txAny.v1GameSide.findMany({ where: { gameId: game.id }, select: { id: true, sideKey: true, teamId: true, displayNameSnapshot: true } })
        : game.sides;
      const homeSide = sides.find((side) => side.sideKey === V1GameSideKey.HOME);
      const awaySide = sides.find((side) => side.sideKey === V1GameSideKey.AWAY);
      if (homeSide && awaySide && txAny.v1GameSide?.update) {
        const prevHomeTeamId = homeSide.teamId;
        const prevAwayTeamId = awaySide.teamId;
        const homeSnapshot = (homeSide as { displayNameSnapshot?: string }).displayNameSnapshot;
        const awaySnapshot = (awaySide as { displayNameSnapshot?: string }).displayNameSnapshot;
        await txAny.v1GameSide.update({
          where: { id: homeSide.id },
          data: { teamId: prevAwayTeamId, displayNameSnapshot: prevAwayTeamId === null ? '홈 팀 미정' : (awaySnapshot ?? '어웨이 팀 미정') },
        });
        await txAny.v1GameSide.update({
          where: { id: awaySide.id },
          data: { teamId: prevHomeTeamId, displayNameSnapshot: prevHomeTeamId === null ? '어웨이 팀 미정' : (homeSnapshot ?? '홈 팀 미정') },
        });
        const tempSideId = `swap:${randomUUID()}`;
        if (txAny.v1GameLineup?.updateMany) {
          await txAny.v1GameLineup.updateMany({ where: { gameId: game.id, sideId: homeSide.id }, data: { sideId: tempSideId } });
          await txAny.v1GameLineup.updateMany({ where: { gameId: game.id, sideId: awaySide.id }, data: { sideId: homeSide.id } });
          await txAny.v1GameLineup.updateMany({ where: { gameId: game.id, sideId: tempSideId }, data: { sideId: awaySide.id } });
        }
        if (txAny.v1GameParticipant?.updateMany) {
          await txAny.v1GameParticipant.updateMany({ where: { gameId: game.id, sideId: homeSide.id }, data: { sideId: tempSideId } });
          await txAny.v1GameParticipant.updateMany({ where: { gameId: game.id, sideId: awaySide.id }, data: { sideId: homeSide.id } });
          await txAny.v1GameParticipant.updateMany({ where: { gameId: game.id, sideId: tempSideId }, data: { sideId: awaySide.id } });
        }
        if (txAny.v1GameRosterAdjustment?.findMany && txAny.v1GameRosterAdjustment.update) {
          const adjustments = await txAny.v1GameRosterAdjustment.findMany({ where: { gameId: game.id, sideId: { in: [homeSide.id, awaySide.id] } }, select: { id: true, sideId: true } });
          for (const adj of adjustments) {
            await txAny.v1GameRosterAdjustment.update({ where: { id: adj.id }, data: { sideId: adj.sideId === homeSide.id ? awaySide.id : homeSide.id } });
          }
        }
        if (txAny.v1GameRosterRole?.findMany && txAny.v1GameRosterRole.update) {
          const roles = await txAny.v1GameRosterRole.findMany({ where: { gameId: game.id, sideId: { in: [homeSide.id, awaySide.id] } }, select: { sideId: true, teamId: true, userId: true } });
          for (const role of roles) {
            await txAny.v1GameRosterRole.update({
              where: { gameId_sideId_teamId_userId: { gameId: game.id, sideId: role.sideId, teamId: role.teamId, userId: role.userId } },
              data: { sideId: role.sideId === homeSide.id ? awaySide.id : homeSide.id },
            });
          }
        }
        if (txAny.v1TeamTacticsBoard?.findMany && txAny.v1TeamTacticsBoard.update) {
          const boards = await txAny.v1TeamTacticsBoard.findMany({
            where: { gameId: game.id, sideId: { in: [homeSide.id, awaySide.id] } },
            select: { id: true, sideId: true, teamId: true, formation: true, updatedByUserId: true },
          });
          if (boards.length === 1) {
            await txAny.v1TeamTacticsBoard.update({ where: { id: boards[0].id }, data: { sideId: boards[0].sideId === homeSide.id ? awaySide.id : homeSide.id } });
          } else if (boards.length === 2 && txAny.v1TeamTacticsBoardEntry?.findMany && txAny.v1TeamTacticsBoardEntry.updateMany) {
            const [first, second] = boards;
            const [firstEntries, secondEntries] = await Promise.all([
              txAny.v1TeamTacticsBoardEntry.findMany({ where: { boardId: first.id }, select: { id: true } }),
              txAny.v1TeamTacticsBoardEntry.findMany({ where: { boardId: second.id }, select: { id: true } }),
            ]);
            await txAny.v1TeamTacticsBoard.update({ where: { id: first.id }, data: { teamId: second.teamId, formation: second.formation, updatedByUserId: second.updatedByUserId, version: { increment: 1 } } });
            await txAny.v1TeamTacticsBoard.update({ where: { id: second.id }, data: { teamId: first.teamId, formation: first.formation, updatedByUserId: first.updatedByUserId, version: { increment: 1 } } });
            if (firstEntries.length > 0) await txAny.v1TeamTacticsBoardEntry.updateMany({ where: { id: { in: firstEntries.map((e) => e.id) } }, data: { boardId: second.id } });
            if (secondEntries.length > 0) await txAny.v1TeamTacticsBoardEntry.updateMany({ where: { id: { in: secondEntries.map((e) => e.id) } }, data: { boardId: first.id } });
          }
        }
      }
      await tx.v1Game.update({ where: { id: game.id }, data: { version: { increment: 1 } } });
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.bracket.fixture.swap_sides',
        targetType: 'team_match',
        targetId: fixtureId,
        beforeJson: {
          homeRegistrationId: detail.homeRegistrationId,
          awayRegistrationId: detail.awayRegistrationId,
          homeSlotId: detail.teamMatch.homeSlotId,
          awaySlotId: detail.teamMatch.awaySlotId,
        },
        afterJson: {
          homeRegistrationId: detail.awayRegistrationId,
          awayRegistrationId: detail.homeRegistrationId,
          homeSlotId: detail.teamMatch.awaySlotId,
          awaySlotId: detail.teamMatch.homeSlotId,
        },
      }, tx);
      const updated = await tx.v1TournamentMatchDetails.findUniqueOrThrow({
        where: { teamMatchId: fixtureId },
        include: tournamentTeamMatchBracketInclude,
      });
      const updatedGame = updated.teamMatch.game;
      const hydratedByGameId = updatedGame ? await hydrateTournamentGameRecords(tx, [updatedGame]) : new Map();
      const hydratedGame = updatedGame ? attachHydratedGameRecords(updatedGame, hydratedByGameId) : null;
      return {
        ...serializeTournamentTeamMatchBracket(updated),
        result: hydratedGame ? this.serializeOfficialResult(fixtureId, hydratedGame) : null,
        videos: updated.teamMatch.videos,
      };
    });
  }

  /** 경기 일정·장소·대진(홈/어웨이) 수정. 시작된 경기도 결과가 없으면 사유와 함께 팀을 바꾼다(공식 결과가 있으면 409). */
  async swapGroupFixtureTeams(user: V1AuthUser, tournamentId: string, dto: GroupTeamSwapDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const tournament = await this.loadTournament(tournamentId);
    const { result, scheduleBefore, scheduleAfter } = await this.prisma.$transaction(async tx => {
      await lockCompetitionForBracketMutationInTx(tx, tournament);
      const ids = [dto.firstFixtureId, dto.secondFixtureId];
      const scheduleBefore = await captureFixtureScheduleBefore(tx, ids);
      const games = await tx.v1Game.findMany({ where: { teamMatchId: { in: ids }, teamMatch: { tournamentId } }, select: { id: true } });
      await lockGameRows(tx, games.map(game => game.id));
      const rows = await tx.v1TournamentMatchDetails.findMany({
        where: { tournamentId, teamMatchId: { in: ids }, group: { phase: 'group' }, teamMatch: { deletedAt: null } },
        include: { teamMatch: { include: { game: { select: { state: true, _count: { select: { events: true, resultRevisions: true } } } } } } },
      });
      const first = rows.find(row => row.teamMatchId === ids[0]);
      const second = rows.find(row => row.teamMatchId === ids[1]);
      if (rows.length !== 2 || !first || !second || first.groupId !== second.groupId) {
        throw new BadRequestException({ code: 'GROUP_TEAM_SWAP_INVALID', message: '같은 조의 서로 다른 두 경기를 선택해 주세요.' });
      }
      for (const [row, expected] of [[first, dto.firstAssignment], [second, dto.secondAssignment]] as const) {
        const game = row.teamMatch.game;
        if (game?.state !== 'SCHEDULED' || game._count.events || game._count.resultRevisions ||
            ['completed', 'archived', 'cancelled'].includes(row.teamMatch.status)) {
          throw new ConflictException({ code: 'FIXTURE_ALREADY_STARTED', message: '시작됐거나 기록이 있는 경기는 교환할 수 없어요.' });
        }
        const assignment = [row.homeRegistrationId, row.awayRegistrationId, row.teamMatch.homeSlotId, row.teamMatch.awaySlotId].join('|');
        if (assignment !== expected) {
          throw new ConflictException({ code: 'GROUP_TEAM_SWAP_STALE', message: '팀 배정이 변경됐어요. 최신 대진을 확인해 주세요.' });
        }
      }
      for (const [target, source] of [[first, second], [second, first]]) {
        await updateTournamentMatchInTx(tx, { teamMatchId: target.teamMatchId, preserveSchedule: true,
          homeRegistrationId: source.homeRegistrationId, awayRegistrationId: source.awayRegistrationId });
        await tx.v1TeamMatch.update({ where: { id: target.teamMatchId }, data: {
          homeSlotId: source.teamMatch.homeSlotId, awaySlotId: source.teamMatch.awaySlotId,
        } });
      }
      await this.adminContext.logAdminAction(admin, { action: 'tournament.fixture.groupTeamSwap', targetType: 'tournament',
        targetId: tournamentId, beforeJson: { fixtureIds: ids, assignments: [dto.firstAssignment, dto.secondAssignment] },
        afterJson: { fixtureIds: ids, assignments: [dto.secondAssignment, dto.firstAssignment] } }, tx);
      return { result: { fixtureIds: ids }, scheduleBefore, scheduleAfter: await captureFixtureScheduleAfter(tx, ids) };
    }, { timeout: 30_000 });
    this.announceFixtureSchedule(tournamentId, scheduleAfter, scheduleBefore);
    return result;
  }

  async updateFixture(user: V1AuthUser, fixtureId: string, dto: UpdateFixtureDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { fixtureId });
    rejectPartialPlaceUpdate(dto.venue, [dto.venueAddress, dto.venueLatitude, dto.venueLongitude, dto.venueProvider, dto.venueProviderId]);
    const canonical = await this.prisma.v1TournamentMatchDetails.findUnique({
      where: { teamMatchId: fixtureId },
      select: {
        tournament: { select: { sixTeamBracket: true } },
        tournamentId: true,
        groupId: true,
        homeRegistrationId: true,
        awayRegistrationId: true,
        teamMatch: {
          select: {
            deletedAt: true,
            homeSlotId: true,
            awaySlotId: true,
            game: { select: { id: true, sourceType: true, state: true, currentOfficialRevision: { select: { state: true } } } },
          },
        },
      },
    });
    if (canonical !== null) {
      if (canonical.tournament?.sixTeamBracket != null && (dto.homeRegistrationId !== undefined || dto.awayRegistrationId !== undefined)) this.assertStandardBracket(canonical.tournament);
      if (canonical.teamMatch.deletedAt !== null) {
        throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
      }
      if (canonical.teamMatch.game === null || canonical.teamMatch.game.sourceType !== V1GameSourceType.TEAM_MATCH) {
        throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_MISSING', message: '대회 경기의 정본 게임을 찾을 수 없어요.' });
      }
      const changesLabels = dto.displayTitle !== undefined || dto.homeDisplayLabel !== undefined || dto.awayDisplayLabel !== undefined;
      const labelsOnly = changesLabels && [dto.fixtureNumber, dto.scheduledAt, dto.fieldId, dto.venue, dto.homeRegistrationId, dto.awayRegistrationId].every(value => value === undefined);
      if (labelsOnly) return this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${canonical.tournamentId}`}, 0))`;
        const labels = await updateFixtureDisplayLabelsInTx(tx, this.adminContext, admin, fixtureId, dto);
        const fresh = await tx.v1TournamentMatchDetails.findUniqueOrThrow({ where: { teamMatchId: fixtureId }, include: { teamMatch: true } });
        return { ...this.serializeCanonicalFixture({ ...fresh.teamMatch, ...fresh, id: fixtureId }, toPlaceView(fresh.teamMatch)), ...labels, startedTeamChange: null };
      });
      assertSidesNotSlotLinked(
        {
          homeSlotId: canonical.teamMatch.homeSlotId,
          awaySlotId: canonical.teamMatch.awaySlotId,
          homeRegistrationId: canonical.homeRegistrationId,
          awayRegistrationId: canonical.awayRegistrationId,
        },
        { homeRegistrationId: dto.homeRegistrationId, awayRegistrationId: dto.awayRegistrationId },
      );
      const changesTeams = dto.homeRegistrationId !== undefined || dto.awayRegistrationId !== undefined;
      if (changesTeams && canonical.teamMatch.game.currentOfficialRevision?.state === 'OFFICIAL') {
        throw new ConflictException({
          code: 'FIXTURE_RESULT_MUST_BE_VOIDED',
          message: '공식 결과가 확정된 경기예요. 결과를 먼저 무효로 돌려 주세요.',
        });
      }
      const requestedRegistrationIds = [...new Set([dto.homeRegistrationId, dto.awayRegistrationId].filter(
        (registrationId): registrationId is string => registrationId !== undefined && registrationId !== null,
      ))];
      const needExistingHome = dto.homeRegistrationId === undefined && dto.awayRegistrationId !== undefined && dto.awayRegistrationId !== null && canonical.homeRegistrationId !== null;
      const needExistingAway = dto.awayRegistrationId === undefined && dto.homeRegistrationId !== undefined && dto.homeRegistrationId !== null && canonical.awayRegistrationId !== null;
      const [requestedRegistrations, existingHomeRegistration, existingAwayRegistration] = await Promise.all([
        requestedRegistrationIds.length > 0
          ? this.prisma.v1TournamentRegistration.findMany({
              where: { id: { in: requestedRegistrationIds }, tournamentId: canonical.tournamentId, status: 'confirmed' },
              select: { id: true, teamId: true },
            })
          : Promise.resolve([]),
        needExistingHome
          ? this.prisma.v1TournamentRegistration.findUnique({ where: { id: canonical.homeRegistrationId! }, select: { teamId: true } })
          : Promise.resolve(null),
        needExistingAway
          ? this.prisma.v1TournamentRegistration.findUnique({ where: { id: canonical.awayRegistrationId! }, select: { teamId: true } })
          : Promise.resolve(null),
      ]);
      const requestedTeamIds = new Map(requestedRegistrations.map((registration) => [registration.id, registration.teamId]));
      for (const [side, registrationId] of [['홈', dto.homeRegistrationId], ['어웨이', dto.awayRegistrationId]] as const) {
        if (registrationId !== undefined && registrationId !== null && !requestedTeamIds.has(registrationId)) {
          throw new BadRequestException({
            code: side === '홈' ? 'HOME_REGISTRATION_INVALID' : 'AWAY_REGISTRATION_INVALID',
            message: `${side} 팀 신청이 해당 대회에 존재하지 않거나 확정되지 않았어요.`,
          });
        }
      }
      const requestedHomeTeam = dto.homeRegistrationId === undefined || dto.homeRegistrationId === null ? null : requestedTeamIds.get(dto.homeRegistrationId);
      const requestedAwayTeam = dto.awayRegistrationId === undefined || dto.awayRegistrationId === null ? null : requestedTeamIds.get(dto.awayRegistrationId);
      const existingHomeTeam = existingHomeRegistration?.teamId ?? null;
      const existingAwayTeam = existingAwayRegistration?.teamId ?? null;
      if (
        (dto.homeRegistrationId !== undefined ? requestedHomeTeam : existingHomeTeam) !== null &&
        (dto.awayRegistrationId !== undefined ? requestedAwayTeam : existingAwayTeam) !== null &&
        (dto.homeRegistrationId !== undefined ? requestedHomeTeam : existingHomeTeam) ===
          (dto.awayRegistrationId !== undefined ? requestedAwayTeam : existingAwayTeam)
      ) {
        throw new BadRequestException({ code: 'FIXTURE_SAME_TEAM', message: '같은 팀끼리 경기를 만들 수 없어요.' });
      }
      const { updated, scheduleBefore, scheduleAfter } = await this.prisma.$transaction(async (tx) => {
        // Same lock as assignment/creation: a concurrent bye designation cannot
        // race between the participant check and the canonical match update.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${canonical.tournamentId}`}, 0))`;
        const scheduleBefore = await captureFixtureScheduleBefore(tx, [fixtureId]);
        if (canonical.groupId !== null) {
          const group = await tx.v1TournamentGroup.findFirst({
            where: { id: canonical.groupId },
            select: { phase: true, bracketTrack: true },
          });
          if (group && group.phase !== 'group' && group.bracketTrack && !['overall', 'upper', 'lower'].includes(group.bracketTrack) && (dto.homeRegistrationId !== undefined || dto.awayRegistrationId !== undefined)) throw new ConflictException({ code: 'MULTI_FINAL_SELECTION_REQUIRED', message: '예선·토너먼트 설정에서 진출팀을 편집해 주세요.' });
          if (group && group.phase !== 'group' && (group.bracketTrack === 'upper' || group.bracketTrack === 'lower')) {
            const requestedChanges = [
              ['home', dto.homeRegistrationId, canonical.homeRegistrationId],
              ['away', dto.awayRegistrationId, canonical.awayRegistrationId],
            ] as const;
            for (const [, registrationId, currentRegistrationId] of requestedChanges) {
              if (registrationId === undefined || registrationId === null || registrationId === currentRegistrationId) continue;
              await assertBracketTrackRegistrationEligible(tx, {
                tournamentId: canonical.tournamentId,
                groupId: canonical.groupId,
                bracketTrack: group.bracketTrack,
                registrationId,
              });
            }
          }
        }
        const row = await updateTournamentFixtureInTx(tx, admin, {
          fixtureId,
          tournamentId: canonical.tournamentId,
          groupId: canonical.groupId,
          fixtureNumber: dto.fixtureNumber,
          scheduledAt: dto.scheduledAt == null ? dto.scheduledAt : new Date(dto.scheduledAt),
          place: dto.venue === undefined ? undefined : this.fixturePlace(dto),
          fieldId: dto.fieldId,
          homeRegistrationId: dto.homeRegistrationId,
          awayRegistrationId: dto.awayRegistrationId,
          allowStartedTeamChange: true,
          teamChangeReason: dto.teamChangeReason,
        });
        const labels = changesLabels ? await updateFixtureDisplayLabelsInTx(tx, this.adminContext, admin, fixtureId, dto) : {};
        return { updated: { ...row, ...labels }, scheduleBefore, scheduleAfter: await captureFixtureScheduleAfter(tx, [fixtureId]) };
      });
      this.announceFixtureSchedule(canonical.tournamentId, scheduleAfter, scheduleBefore);
      const startedTeamChange = updated.startedTeamChange === null
        ? null
        : { removedEventCount: updated.startedTeamChange.removedEventCount, score: updated.startedTeamChange.scoreAfter };
      return { ...this.serializeCanonicalFixture(updated, updated.place), startedTeamChange };
    }
    throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
  }

  /** Hide an unstarted fixture while retaining its Game and append-only history. */
  async deleteFixture(user: V1AuthUser, fixtureId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { fixtureId });
    const initial = await this.prisma.v1TournamentMatchDetails.findUnique({ where: { teamMatchId: fixtureId } });
    if (!initial) throw new NotFoundException({ code: 'FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${initial.tournamentId}`}, 0))`;
      await tx.$queryRaw`SELECT id FROM v1_tournaments WHERE id = ${initial.tournamentId} FOR UPDATE`;
      const tournament = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, { where: { id: initial.tournamentId, deletedAt: null } });
      if (!tournament) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
      this.assertStandardBracket(tournament);
      await softDeleteTournamentFixtureInTx(tx, admin, fixtureId);
      return { deleted: true };
    });
  }

  async deleteFixtureResult(user: V1AuthUser, _fixtureId: string) {
    await this.adminContext.getTournamentMutationAdmin(user.id, { fixtureId: _fixtureId });
    throw new ConflictException({
      code: 'TOURNAMENT_RESULT_DERIVED_ONLY',
      message: '대회 결과는 삭제할 수 없고 Game 결과 리비전으로만 정정할 수 있어요.',
    });
  }

  /** 조 이름·진출 팀 수 수정. */
  async updateGroup(user: V1AuthUser, groupId: string, dto: UpdateGroupDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { groupId });
    const group = await this.prisma.v1TournamentGroup.findUnique({
      where: { id: groupId },
      include: { tournament: { select: { format: true, kind: true } } },
    });
    if (!group) {
      throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '조를 찾을 수 없어요.' });
    }
    this.assertLeagueGroupShape(group.tournament.format, group.tournament.kind, group.phase, dto.advanceCount);
    if (dto.name !== undefined && !dto.name.trim()) {
      throw new BadRequestException({ code: 'GROUP_NAME_REQUIRED', message: '조 이름을 입력해 주세요.' });
    }
    if (group.tournament.format === 'league_knockouts' && dto.advanceCount !== undefined) {
      throw new ConflictException({ code: 'MULTI_FINAL_SELECTION_REQUIRED', message: '진출 규칙은 토너먼트별 진출팀 배정에서 수정해 주세요.' });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${group.tournamentId}`}, 0))`;
      const previous = await tx.v1TournamentGroup.findUnique({ where: { id: groupId } });
      if (!previous) {
        throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '조를 찾을 수 없어요.' });
      }
      let savedName = dto.name?.trim();
      if (dto.advanceCount !== undefined && dto.advanceCount !== previous.advanceCount && previous.phase === 'group') {
        const trackedRankSlot = await tx.v1TournamentSlot.findFirst({
          where: {
            tournamentId: previous.tournamentId,
            sourceGroupId: previous.id,
            kind: 'GROUP_RANK',
            group: { phase: { not: 'group' }, bracketTrack: { in: ['upper', 'lower'] } },
          },
          select: { id: true },
        });
        if (trackedRankSlot !== null && dto.advanceCount !== 2) {
          throw new ConflictException({
            code: 'BRACKET_TRACK_ADVANCE_COUNT_LOCKED',
            message: '상·하위 결선에 연결된 조는 상위 2팀·하위 2팀 구성을 유지해야 해요.',
          });
        }
      }
      // Same advisory lock as multi-finals edits: preserve rules/teams and invalidate stale editors.
      if (group.tournament.format === 'league_knockouts' && dto.name !== undefined && dto.name.trim() !== previous.name) {
        const tournament = await findTournamentOnSurfaceOrThrow(tx, TOURNAMENT_KINDS, { where: { id: group.tournamentId, deletedAt: null }, select: { multiFinals: true, stagePlan: true, teamCount: true } });
        if (tournament.stagePlan) {
          const plan = tournament.stagePlan as unknown as StoredStagePlan;
          if (previous.phase === 'group') {
            const pool = plan.stages.flatMap(s => s.pools).find(p => p.key === previous.poolKey);
            if (!pool) throw new ConflictException({ code: 'STAGE_PLAN_INVALID', message: '편성을 찾을 수 없어요.' });
            pool.name = dto.name.trim(); validateStagePlan(plan, tournament.teamCount);
            savedName = planCompetitionStages(plan).groups.find(group => group.poolKey === previous.poolKey && group.phase === previous.phase)?.name ?? savedName;
          }
          await tx.v1Tournament.update({ where: { id: group.tournamentId }, data: { stagePlan: JSON.parse(JSON.stringify(plan)), stagePlanRevision: { increment: 1 } } });
        } else {
        const config = tournament.multiFinals;
        if (!config || typeof config !== 'object' || Array.isArray(config) || !Array.isArray(config.groups)) {
          throw new ConflictException({ code: 'MULTI_FINAL_CONFIG_REQUIRED', message: '예선·토너먼트 설정을 먼저 확인해 주세요.' });
        }
        const configured = config.groups.some(item => item !== null && typeof item === 'object' && !Array.isArray(item) && item.id === groupId);
        if (previous.phase === 'group' && !configured) {
          throw new ConflictException({ code: 'MULTI_FINAL_CONFIG_REQUIRED', message: '예선 조 설정이 일치하지 않아요. 새로고침해 주세요.' });
        }
        const groups = config.groups.map(item => previous.phase === 'group' && item !== null && typeof item === 'object' && !Array.isArray(item) && item.id === groupId ? { ...item, name: dto.name!.trim() } : item);
        await tx.v1Tournament.update({ where: { id: group.tournamentId }, data: {
          multiFinals: { ...config, groups } as Prisma.InputJsonObject,
          multiFinalsRevision: { increment: 1 },
        } });
        }
      }
      const row = await tx.v1TournamentGroup.update({
        where: { id: groupId },
        data: {
          ...(savedName !== undefined ? { name: savedName } : {}),
          ...(dto.advanceCount !== undefined ? { advanceCount: dto.advanceCount } : {}),
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.bracket.group.update',
          targetType: 'tournament_group',
          targetId: groupId,
          beforeJson: { name: previous.name, advanceCount: previous.advanceCount },
          afterJson: { name: row.name, advanceCount: row.advanceCount },
        },
        tx,
      );
      return row;
    });
    return this.serializeGroup(updated);
  }

  /** 조 삭제. 팀 배정·경기·자리가 남아 있으면 실수 방지를 위해 409로 막는다. */
  async deleteGroup(user: V1AuthUser, groupId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { groupId });
    const group = await this.prisma.v1TournamentGroup.findUnique({ where: { id: groupId }, select: { tournamentId: true } });
    if (!group) {
      throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '조를 찾을 수 없어요.' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${group.tournamentId}`}, 0))`;
      await deleteTournamentGroupInTx(tx, admin, groupId);
    });
    return { deleted: true };
  }

  /** 조 팀 배정 해제 — 해당 팀의 조 순위 행도 함께 정리한다. */
  async removeGroupTeam(user: V1AuthUser, groupTeamId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { groupTeamId });
    const assignedTeam = await this.prisma.v1TournamentGroupTeam.findUnique({
      where: { id: groupTeamId }, include: { group: { select: { tournamentId: true, phase: true, bracketTrack: true } } },
    });
    const emptySlot = assignedTeam ? null : await this.prisma.v1TournamentByeSlot.findUnique({
      where: { id: groupTeamId }, include: { group: { select: { tournamentId: true, phase: true, bracketTrack: true } } },
    });
    const groupTeam = assignedTeam ?? (emptySlot ? { ...emptySlot, registrationId: null } : null);
    if (!groupTeam) {
      throw new NotFoundException({ code: 'GROUP_TEAM_NOT_FOUND', message: '조 팀 배정을 찾을 수 없어요.' });
    }
    if (groupTeam.group.phase !== 'group' && groupTeam.group.bracketTrack && !['overall', 'upper', 'lower'].includes(groupTeam.group.bracketTrack)) throw new ConflictException({ code: 'MULTI_FINAL_SELECTION_REQUIRED', message: '예선·토너먼트 설정에서 진출팀을 편집해 주세요.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${groupTeam.group.tournamentId}`}, 0))`;
      const current = emptySlot
        ? await tx.v1TournamentByeSlot.findUnique({ where: { id: groupTeamId }, select: { id: true } })
        : await tx.v1TournamentGroupTeam.findUnique({ where: { id: groupTeamId }, select: { id: true } });
      if (!current) {
        throw new NotFoundException({ code: 'GROUP_TEAM_NOT_FOUND', message: '조 팀 배정을 찾을 수 없어요.' });
      }
      // 삭제는 위치 자체를 없애 자리↔위치 대응을 깨므로 위임 대신 거절한다 — 비우기는 부전승 수정(registrationId: null)이 맡는다.
      const isBye = emptySlot !== null || assignedTeam?.isBye === true;
      if (isBye && (await findLinkedByeSlotInTx(tx, { id: groupTeam.groupId, phase: groupTeam.group.phase }, groupTeam.sortOrder))) throw slotLinkedBye();
      if (groupTeam.registrationId && groupTeam.group.phase === 'group') {
        const booked = await tx.v1TournamentMatchDetails.count({
          where: {
            groupId: groupTeam.groupId,
            OR: [{ homeRegistrationId: groupTeam.registrationId }, { awayRegistrationId: groupTeam.registrationId }],
            teamMatch: { deletedAt: null },
          },
        });
        if (booked > 0) {
          throw new ConflictException({
            code: 'GROUP_TEAM_HAS_FIXTURES',
            message: '이 조에 경기가 남아 있는 팀은 조 편성에서 뺄 수 없어요. 경기를 먼저 삭제하거나 팀을 바꿔 주세요.',
          });
        }
      }
      if (emptySlot) await tx.v1TournamentByeSlot.delete({ where: { id: groupTeamId } });
      else await tx.v1TournamentGroupTeam.delete({ where: { id: groupTeamId } });
      if (groupTeam.registrationId) await tx.v1TournamentStanding.deleteMany({
        where: { groupId: groupTeam.groupId, registrationId: groupTeam.registrationId },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.bracket.group_team.remove',
          targetType: 'tournament_group_team',
          targetId: groupTeamId,
          beforeJson: { groupId: groupTeam.groupId, registrationId: groupTeam.registrationId },
        },
        tx,
      );
    });
    return { deleted: true };
  }

  // ─── result ───────────────────────────────────────────────────────────────

  async recordResult(user: V1AuthUser, _fixtureId: string, _dto: RecordResultDto) {
    await this.adminContext.getTournamentMutationAdmin(user.id, { fixtureId: _fixtureId });
    throw new ConflictException({
      code: 'TOURNAMENT_RESULT_DERIVED_ONLY',
      message: '대회 결과는 Game 종료 명령과 결과 리비전으로만 기록할 수 있어요.',
    });
  }
  async recalculateStandings(user: V1AuthUser, tournamentId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const recalculated = await this.prisma.$transaction(async (tx) => {
      const { audit, ...result } = await recalculateStandingsInTx(tx, tournamentId);
      await this.adminContext.logAdminAction(
        admin,
        { action: 'tournament.bracket.standings.recalculate', targetType: 'tournament', targetId: tournamentId, afterJson: audit },
        tx,
      );
      return result;
    });

    return {
      tournamentId,
      groupCount: recalculated.groupCount,
      competitionConfigVersionId: recalculated.competitionConfigVersionId,
      recalculatedAt: recalculated.recalculatedAt.toISOString(),
    };
  }

  // ─── bracket view ─────────────────────────────────────────────────────────

  async getBracket(user: V1AuthUser, tournamentId: string) {
    const admin = await this.adminContext.getTournamentAdmin(user.id, { tournamentId });
    const tournament = await this.loadTournament(tournamentId);

    const [groups, standings, canonicalMatches, canonicalTeamMatchCandidates, slots] = await Promise.all([
      this.prisma.v1TournamentGroup.findMany({
        where: { tournamentId },
        include: {
          byeSlots: true,
          groupTeams: {
            include: {
              registration: {
                include: { team: { select: { name: true } } },
              },
            },
          },
        },
        orderBy: [{ phase: 'asc' }, { sortOrder: 'asc' }],
      }),
      this.prisma.v1TournamentStanding.findMany({
        where: { group: { tournamentId } },
        include: {
          registration: {
            include: { team: { select: { name: true } } },
          },
        },
        orderBy: [{ groupId: 'asc' }, { position: 'asc' }],
      }),
      this.prisma.v1TournamentMatchDetails.findMany({
        where: { tournamentId, teamMatch: { deletedAt: null } },
        include: tournamentTeamMatchBracketInclude,
        orderBy: [{ round: 'asc' }, { fixtureNumber: 'asc' }, { legNumber: 'asc' }],
      }),
      (tournament.kind === 'regular_tournament' || tournament.kind === null)
        ? this.prisma.v1TeamMatch.findMany({
          where: { tournamentId, leagueId: null, deletedAt: null },
          select: { id: true },
        })
        : Promise.resolve([]),
      this.prisma.v1TournamentSlot.findMany({
        where: { tournamentId },
        include: adminBracketSlotInclude,
        orderBy: [{ kind: 'asc' }, { position: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const invalidCanonicalIds = canonicalMatches
      .filter((match) => {
        const game = match.teamMatch.game;
        return match.teamMatch.tournamentId !== tournamentId ||
          match.teamMatch.deletedAt !== null ||
          game === null ||
          game === undefined ||
          game.sourceType !== V1GameSourceType.TEAM_MATCH ||
          game.teamMatchId !== match.teamMatchId;
      })
      .map((match) => match.teamMatchId)
      .sort();
    if (invalidCanonicalIds.length > 0) {
      throw new ConflictException({
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        message: '대회 경기의 정본 TeamMatch 게임을 찾을 수 없어요.',
        details: { teamMatchIds: invalidCanonicalIds },
      });
    }

    const canonicalIds = new Set(canonicalMatches.map((match) => match.teamMatchId));
    const missingCanonicalDetailsIds = canonicalTeamMatchCandidates
      .map((teamMatch) => teamMatch.id)
      .filter((teamMatchId) => !canonicalIds.has(teamMatchId))
      .sort();
    if (missingCanonicalDetailsIds.length > 0) {
      throw new ConflictException({
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        message: '대회 경기의 정본 상세 정보를 찾을 수 없어요.',
        details: { teamMatchIds: missingCanonicalDetailsIds },
      });
    }
    const hydratedByGameId = await hydrateTournamentGameRecords(
      this.prisma,
      canonicalMatches.flatMap((match) => {
        const game = match.teamMatch.game;
        return game !== null && game.sourceType === V1GameSourceType.TEAM_MATCH ? [game] : [];
      }),
    );

    const fixtureRows = new Map<string, AdminBracketFixture>();
    for (const match of canonicalMatches) {
      const game = match.teamMatch.game;
      if (game === null || game.sourceType !== V1GameSourceType.TEAM_MATCH) {
        // Kept as a local guard for TypeScript and for future query changes; the
        // batch validation above is the user-facing error path.
        throw new ConflictException({
          code: 'TOURNAMENT_MATCH_GAME_MISSING',
          message: '대회 경기의 정본 TeamMatch 게임을 찾을 수 없어요.',
          details: { teamMatchIds: [match.teamMatchId] },
        });
      }
      const hydratedGame = attachHydratedGameRecords(game, hydratedByGameId);
      fixtureRows.set(match.teamMatchId, {
        ...serializeTournamentTeamMatchBracket(match),
        result: this.serializeOfficialResult(match.teamMatchId, hydratedGame),
        videos: match.teamMatch.videos,
      });
    }

    // 득점자 실명은 대회 운영진(플랫폼 운영자)에게만 싣는다 — support 어드민은 닉네임만(경기 명단·라인업과 같은 규칙).
    if (admin.adminRole === 'tournament_director' || canAdminViewParticipantIdentity(admin.adminRole)) {
      const realNames = await loadRealNames(
        this.prisma,
        [...fixtureRows.values()].flatMap((row) => (row.result?.goals ?? []).flatMap((goal) => (goal.playerUserId === null ? [] : [goal.playerUserId]))),
      );
      for (const [id, row] of fixtureRows) {
        if (row.result !== null) fixtureRows.set(id, { ...row, result: { ...row.result, goals: withScorerRealNames(row.result.goals, realNames) } });
      }
    }

    const phaseOrder: Record<string, number> = { group: 0, round128: 0.125, round64: 0.25, round32: 0.5, round16: 1, round12: 2, quarter: 3, semi: 4, third_place: 5, fifth_place: 5.5, final: 6 };
    const orderedGroups = [...groups].sort((a, b) => (phaseOrder[a.phase] ?? 99) - (phaseOrder[b.phase] ?? 99) || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
    const groupOrder = new Map(orderedGroups.map((group, index) => [group.id, index]));
    const finalConfig = tournament.multiFinals as unknown as FinalColorConfig | null;
    const finalColors = new Map((finalConfig?.finals ? normalizeFinalColors(finalConfig).finals : []).map(final => [final.name, final.colorIndex]));
    return {
      groups: orderedGroups.map((g) => ({
        ...this.serializeGroup(g),
        ...(g.phase !== 'group' && finalColors.has(g.bracketTrack) ? { bracketColorIndex: finalColors.get(g.bracketTrack) } : {}),
        groupTeams: [...g.groupTeams.map((gt) => ({
          ...this.serializeGroupTeam(gt),
          teamName: gt.registration.team.name,
        })), ...(g.byeSlots ?? []).map((slot) => ({ ...this.serializeGroupTeam({ ...slot, registrationId: null, isBye: true }), teamName: null }))]
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)),
      })),
      fixtures: [...fixtureRows.values()].sort((a, b) =>
        (groupOrder.get(a.groupId ?? '') ?? 999999) - (groupOrder.get(b.groupId ?? '') ?? 999999) || a.fixtureNumber - b.fixtureNumber || a.legNumber - b.legNumber || a.id.localeCompare(b.id)),
      standings: standings.map((s) => ({
        ...this.serializeStanding(s),
        teamName: s.registration.team.name,
      })),
      slots: slots.map(serializeAdminBracketSlot),
    };
  }

  // ─── serializers ──────────────────────────────────────────────────────────

  private serializeGroup(row: V1TournamentGroup) {
    return {
      id: row.id,
      tournamentId: row.tournamentId,
      name: row.name,
      phase: row.phase,
      bracketTrack: row.bracketTrack,
      sortOrder: row.sortOrder,
      advanceCount: row.advanceCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private serializeGroupTeam(row: Omit<V1TournamentGroupTeam, 'registrationId'> & { registrationId: string | null }) {
    return {
      id: row.id,
      groupId: row.groupId,
      registrationId: row.registrationId,
      isBye: row.isBye,
      sortOrder: row.sortOrder,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private fixturePlace(dto: Pick<CreateFixtureDto, 'venue' | 'venueAddress' | 'venueLatitude' | 'venueLongitude' | 'venueProvider' | 'venueProviderId'>) {
    return resolvePlaceSnapshot({
      name: dto.venue,
      address: dto.venueAddress,
      latitude: dto.venueLatitude,
      longitude: dto.venueLongitude,
      provider: dto.venueProvider,
      providerPlaceId: dto.venueProviderId,
    });
  }

  /**
   * Canonical bracket creation stores a TeamMatch + TournamentMatchDetails pair.
   * Keep the admin DTO stable while the canonical read path is authoritative.
   */
  private serializeCanonicalFixture(row: {
    displayTitle?: string | null;
    id: string;
    tournamentId: string;
    groupId: string | null;
    round: string;
    fixtureNumber: number;
    legNumber: number;
    parentTeamMatchId: string | null;
    homeRegistrationId: string | null;
    awayRegistrationId: string | null;
    startAt: Date | null;
    placeName: string | null;
    fieldId?: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }, place: PlaceView | null): SerializedCanonicalFixture {
    const status =
      row.status === 'completed'
        ? 'completed'
        : row.status === 'cancelled'
          ? 'cancelled'
          : 'scheduled';
    return {
      id: row.id,
      displayTitle: row.displayTitle ?? null,
      tournamentId: row.tournamentId,
      groupId: row.groupId,
      round: row.round,
      fixtureNumber: row.fixtureNumber,
      legNumber: row.legNumber,
      parentFixtureId: row.parentTeamMatchId,
      homeRegistrationId: row.homeRegistrationId,
      awayRegistrationId: row.awayRegistrationId,
      scheduledAt: row.startAt?.toISOString() ?? null,
      venue: row.placeName,
      fieldId: row.fieldId ?? null,
      place,
      status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /**
   * 어드민 대진표(getBracket) 응답의 픽스처별 result 블록. canonical
   * (`V1Game.currentOfficialRevision`) 결과를 기존 fixture-shaped DTO로 변환한다.
   * 응답 필드 형태(스코어/승부차기/골 목록/note)는 레거시 serializeResult()/serializeGoal()과
   * 동일하게 유지한다 — 프런트가 이미 이 모양을 소비하고 있다(apps/v1_web/src/types/api.ts).
   *
   * `note`는 canonical revision에 연결된 immutable lineage note가 있으면 그 값을
   * 반환하고, 없으면 null이다. 정정 revision은 이전 lineage note를 임의로 되붙이지 않는다.
   */
  private serializeOfficialResult(
    fixtureId: string,
    game: TournamentFixtureGameForResult,
  ) {
    const resolved = resolveTournamentFixtureOfficialResult(game);
    if (!resolved) return null;
    return {
      id: resolved.revisionId,
      fixtureId,
      homeScore: resolved.score.homeScore,
      awayScore: resolved.score.awayScore,
      hasPenalty: resolved.score.hasPenalty,
      homePenaltyScore: resolved.score.homePenaltyScore,
      awayPenaltyScore: resolved.score.awayPenaltyScore,
      note: resolved.note,
      outcomeReason: resolved.outcomeReason,
      recordedAt: (resolved.officialAt ?? resolved.createdAt).toISOString(),
      createdAt: resolved.createdAt.toISOString(),
      updatedAt: resolved.updatedAt.toISOString(),
      goals: resolved.goals,
    };
  }

  private serializeStanding(row: V1TournamentStanding) {
    return {
      id: row.id,
      groupId: row.groupId,
      registrationId: row.registrationId,
      points: row.points,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      goalsFor: row.goalsFor,
      goalsAgainst: row.goalsAgainst,
      goalDifference: row.goalsFor - row.goalsAgainst,
      position: row.position,
      recalculatedAt: row.recalculatedAt?.toISOString() ?? null,
    };
  }
}

/** 핀 있는 경기 생성의 멱등 해시용 장소 지문 — 요청 스냅샷과 저장 행을 같은 모양으로 맞춘다. */
function pinnedPlaceFingerprint(place: {
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  provider: string | null;
  providerPlaceId: string | null;
}) {
  return {
    venueProviderId: place.providerPlaceId,
    venueProvider: place.provider,
    venueAddress: place.address,
    venueLatitude: place.latitude,
    venueLongitude: place.longitude,
  };
}
