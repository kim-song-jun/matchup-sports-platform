import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { V1GameEventType, V1GameSideKey } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminContextService } from '../../common/admin-context.service';
import { V1AuthUser } from '../../auth/v1-auth-user';
import { canonicalGameCommandPayloadHash, GamesService } from '../../games/games.service';
import type { GameCreationResult } from '../../games/games.types';
import { createTournamentMatchAdvancementEdgeInTx, createTournamentMatchInTx } from '../tournament-match-creation';
import { planKnockout } from '../templates/bracket-template-plan';
import { recalculateStandingsInTx } from '../tournament-bracket-tx';
import { TournamentResultReviewService } from '../../tournament-operations/results/tournament-result-review.service';
import { syncGameSideRoster } from '../../games/roster/game-roster-sync';
import { MultiFinalsService } from '../multi-finals/multi-finals.service';
import type { NamedFinalDto } from '../multi-finals/multi-finals.dto';
import { isMockSeedEnabled } from './mock-seed.config';
import { CreateMockTournamentDto, MOCK_SEED_MAX_TEAMS, MOCK_SEED_MAX_TEAMS_WITH_RESULTS, type MockSeedSport, type MockSeedStatus } from './mock-tournament-seed.dto';
import { participantDisplayName } from '../participant-display-name';
import { StagePlanService } from '../stages/stage-plan.service';
import { mockRankedLeaguePlan } from './mock-ranked-leagues';
import { mockStagePlan } from './mock-stage-plan';
import { LineupSizeConfigResolver } from '../competition-config/lineup-size-config-resolver';
import { normalizeCompetitionSportCode } from '../competition-config/competition-config';
import { resolveTeamMatchCompetitionConfig } from '../../team-matches/resolve-team-match-competition-config';

/**
 * 시드 계정 전용 도메인. 목업 대회에는 이 도메인만으로 이뤄진 팀만 넣는다 —
 * 실사용자 팀을 끌어들이면 그 사람들 마이페이지에 가짜 대회가 뜨고 후기 대상까지 된다.
 * 실제 가입자는 이 도메인의 이메일을 가질 수 없다.
 */
const TEST_ACCOUNT_DOMAIN = '@teameet.test';

/** 명단 동기화가 워커와 겹쳤을 때 다시 하는 횟수와 간격(회차마다 늘린다). 5회면 3초까지 기다린다. */
const SYNC_RETRY_ATTEMPTS = 5;
const SYNC_RETRY_BACKOFF_MS = 300;

/** 라인업 제출에 필요한 최소 선발 인원. config.lineup 은 Json 이라 안전하게 읽는다. */
export function readLineupMinPlayers(lineup: unknown): number {
  const value = (lineup as { minPlayers?: unknown } | null)?.minPlayers;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 3;
}

type SeedAccount = { userId: string; email: string; nickname: string; role: string };
type SeedTeam = { teamId: string; name: string; ownerUserId: string; memberUserIds: string[]; accounts: SeedAccount[] };
type SeedRegistration = {
  id: string;
  teamId: string;
  teamName: string;
  sortOrder: number;
  participants: Array<{ sourceParticipantId: string; userId: string; displayNameSnapshot: string; sideKey: V1GameSideKey }>;
};
/** stage 는 결과를 채우는 순서다 — 앞 단계가 확정돼야 승자가 다음 경기에 들어간다. */
type SeedFixture = { teamMatchId: string; game: GameCreationResult; homeScore: number; awayScore: number; stage: number };
type SeedResult = { gameId: string; homeScore: number; awayScore: number };

function readLineupMaxPlayers(lineup: unknown): number | null {
  const value = (lineup as { maxPlayers?: unknown } | null)?.maxPlayers;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : null;
}

/** 조를 4팀 안팎으로 고르게 나눈 각 조의 팀 수. 32팀 → 4팀 × 8조, 6팀 → 3팀 × 2조. */
export function mockGroupCapacities(teamCount: number): number[] {
  const groupCount = Math.max(1, Math.round(teamCount / 4));
  return Array.from({ length: groupCount }, (_, i) => Math.floor(teamCount / groupCount) + (i < teamCount % groupCount ? 1 : 0));
}

/**
 * 정규리그+N개 토너먼트 목업의 결선 — 각 조 윗순위 절반은 상위 토너먼트, 나머지는 하위 토너먼트.
 * 조가 하나고 3팀 이하면 하위가 1팀이 돼 결선을 못 만드니 전원을 한 토너먼트로 보낸다.
 * groupId 는 setup 이 받는 조 순번(문자열)이다.
 */
export function mockNamedFinals(capacities: readonly number[]): NamedFinalDto[] {
  const ranks = capacities.flatMap((capacity, group) => Array.from({ length: capacity }, (_, i) => ({ groupId: String(group), rank: i + 1, capacity })));
  if (capacities.length === 1 && capacities[0] < 4) {
    return [{ name: '본선 토너먼트', thirdPlace: false, rules: ranks.map(({ groupId, rank }) => ({ groupId, rank })) }];
  }
  const upper = (rank: number, capacity: number) => rank <= Math.floor(capacity / 2);
  return [
    { name: '상위 토너먼트', thirdPlace: false, rules: ranks.filter((r) => upper(r.rank, r.capacity)).map(({ groupId, rank }) => ({ groupId, rank })) },
    { name: '하위 토너먼트', thirdPlace: false, rules: ranks.filter((r) => !upper(r.rank, r.capacity)).map(({ groupId, rank }) => ({ groupId, rank })) },
  ];
}

/**
 * 검증용 목업 대회를 한 번에 만든다 — 대회 생성 → 팀 등록(확정) → 명단 채우기 → 조 편성 →
 * 대진 생성 → (옵션) 경기 결과까지.
 *
 * 왜 서비스가 Prisma 를 직접 쓰나: 이 체인을 HTTP 로 밟으려면 팀 신청(팀 매니저 세션) →
 * 어드민 승인 → 명단 등록(팀 세션) 처럼 **여러 사용자의 세션**이 필요하다. 시드는 한 명의
 * 어드민이 누르는 버튼이므로 각 단계를 서버에서 직접 구성한다.
 *
 * 라인업은 일부러 만들지 않는다 — 라인업 제출을 손으로 테스트하는 게 이 대회의 목적이다.
 */
@Injectable()
export class MockTournamentSeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly games: GamesService,
    private readonly resultReview: TournamentResultReviewService,
    private readonly multiFinals: MultiFinalsService,
    private readonly stages: StagePlanService,
  ) {}

  async createTournament(user: V1AuthUser, dto: CreateMockTournamentDto) {
    // 환경 잠금 — alpha compose 오버레이에만 켠다. NODE_ENV 로는 alpha 와 프로덕션을 구분할 수
    // 없어서(둘 다 production) 전용 플래그를 쓴다.
    if (!isMockSeedEnabled()) {
      throw new NotFoundException({ code: 'MOCK_SEED_DISABLED', message: '이 환경에서는 사용할 수 없어요.' });
    }
    const admin = await this.adminContext.getMutationAdmin(user.id);

    const format = dto.format ?? 'group_knockout';
    const teamCount = dto.teamIds?.length ?? dto.teamCount ?? (format === 'league' ? 4 : 4);
    const status: MockSeedStatus = dto.status ?? 'in_progress';
    // 후기를 쓰려면 공식 결과가 있어야 한다 — reviewReady 는 종료+결과를 함께 요구한다.
    const reviewReady = dto.reviewReady ?? false;
    const withLineups = dto.withLineups ?? false;
    const withResults = dto.withResults || reviewReady || status === 'completed';
    const ranked = format === 'ranked_leagues';
    const staged = format === 'staged';
    const rankedPlan = ranked ? mockRankedLeaguePlan(teamCount) : staged ? mockStagePlan(teamCount) : null;
    if (staged && withResults) {
      throw new BadRequestException({ code: 'MOCK_SEED_STATUS_UNSUPPORTED', message: '단계별 대회는 세부 설정을 나중에 바꿀 수 있도록 결과 없이 모집중·진행중으로 만들어 주세요.' });
    }
    if (ranked && withResults && teamCount > 20) {
      throw new BadRequestException({ code: 'MOCK_SEED_TOO_MANY_RESULTS', message: '순위별 결선 리그는 결과까지 채우면 20팀까지 만들 수 있어요.' });
    }
    // 정규리그+N개 토너먼트는 결선을 예선 순위로 만든 뒤 운영자가 진행하는 구조라 결선 결과까지 채우지 않는다.
    // 결선이 비어 있는 '종료' 대회는 실제로 생길 수 없는 모양이라 막는다.
    if (format === 'league_knockouts' && status === 'completed') {
      throw new BadRequestException({ code: 'MOCK_SEED_STATUS_UNSUPPORTED', message: '정규리그+N개 토너먼트 목업은 모집중·진행중으로만 만들 수 있어요.' });
    }
    // 모집중(시작 전) 대회에 경기 결과를 채우면 조별리그는 끝났는데 시상은 '시작 전'으로 나오는 모순된 대회가 생긴다.
    if (status === 'open' && withResults) {
      throw new BadRequestException({ code: 'MOCK_SEED_STATUS_UNSUPPORTED', message: '모집중 목업은 경기 결과나 후기 작성 가능 상태로 만들 수 없어요. 상태를 진행중이나 종료로 바꿔 주세요.' });
    }
    if (ranked && reviewReady && status !== 'completed') {
      throw new BadRequestException({ code: 'MOCK_SEED_STATUS_UNSUPPORTED', message: '후기 작성 가능으로 만들려면 상태를 종료로 바꿔 주세요.' });
    }
    if (withResults && (format === 'league' || format === 'group_knockout') && teamCount > MOCK_SEED_MAX_TEAMS_WITH_RESULTS) {
      throw new BadRequestException({
        code: 'MOCK_SEED_TOO_MANY_RESULTS',
        message: `리그·조별리그+토너먼트는 결과까지 채우면 ${MOCK_SEED_MAX_TEAMS_WITH_RESULTS}팀까지만 만들 수 있어요. 팀 수를 줄이거나 결과 없이 만들어 주세요.`,
      });
    }

    if (ranked && dto.sport === 'soccer') {
      throw new BadRequestException({ code: 'MOCK_SEED_SPORT_UNSUPPORTED', message: '순위별 결선 리그 목업은 풋살만 만들 수 있어요.' });
    }

    const sport = await this.pickSport(dto.sport);
    if (!sport) throw new BadRequestException({ code: 'NO_SPORT', message: '종목 데이터가 없어요.' });

    // canonical TeamMatch/Game 을 만들 때 config pin 을 바로 박는다.
    // 종목 기본 규칙을 쓴다 — 최신 ACTIVE 를 집으면 다른 대회가 바꿔 둔 인원·시간이 섞여 들어온다.
    let competitionConfig = await this.baseConfig(sport.id);
    if (!competitionConfig) {
      throw new BadRequestException({
        code: 'NO_COMPETITION_CONFIG',
        message: `${sport.code} 종목의 ACTIVE 대회 설정(config)이 없어요. competition-config 백필을 먼저 돌려주세요.`,
      });
    }

    // 라인업 제출 최소 인원 — 이 인원을 못 채우는 팀을 넣으면 "포지션 자리가 비어 있어요"로
    // 제출 자체가 막혀 라인업 테스트가 불가능하다(alpha 실측: 멤버 4명 팀이 뽑혀 제출 불가).
    const minPlayers = ranked ? 7 : readLineupMinPlayers(competitionConfig.lineup);
    const defaultSize = readLineupMaxPlayers(competitionConfig.lineup);
    const lineupSize = ranked ? 6 : (dto.lineupMaxPlayers ?? defaultSize ?? minPlayers);

    const teams = await this.pickTeams(sport.id, teamCount, minPlayers, dto.teamIds);
    if (ranked || (dto.lineupMaxPlayers !== undefined && dto.lineupMaxPlayers !== defaultSize)) {
      const config = await new LineupSizeConfigResolver(this.prisma, this.adminContext).resolveVersionForLineupConfig(
        user,
        normalizeCompetitionSportCode(sport.code),
        { maxPlayers: lineupSize, ...(ranked ? { substitutionMode: 'rolling' as const } : {}) },
      );
      competitionConfig = { ...competitionConfig, id: config.id };
    }
    const competitionConfigId = competitionConfig.id;
    const now = new Date();
    const label = dto.titleSuffix?.trim()
      || `${dto.sport === 'soccer' ? `축구 ${lineupSize}인 ` : ''}${this.autoLabel(format, teamCount, status, reviewReady)}`;
    const title = dto.exactTitle?.trim() || `(목업) ${this.stamp(now)} ${label}`;
    const venue = dto.venue?.trim() || '목업 테스트 경기장';

    // 32팀 한 조 라운드로빈은 496경기다(로컬 10초). 앱 상한을 alpha 프록시 60초 아래(최악 55초)에 둬서
    // 화면이 타임아웃을 받으면 곧 롤백이 되게 한다(deploy/nginx.alpha.conf 의 대진 생성 설명과 같은 이유).
    const created = await this.prisma.$transaction(async (tx) => {
      const tournament = await tx.v1Tournament.create({
        data: {
          sportId: sport.id,
          title,
          format: staged ? 'league_knockouts' : ranked ? 'league' : format,
          ...(rankedPlan ? { stagePlan: JSON.parse(JSON.stringify(rankedPlan)) } : {}),
          teamCount,
          // 대회 참가 명단 하한도 라인업 하한과 맞춘다 — 어긋나면 명단은 통과했는데
          // 라인업 제출이 막히는 상태가 만들어진다.
          minPlayers,
          maxPlayers: ranked ? 7 : Math.max(minPlayers + 5, 12, lineupSize + 5),
          venue,
          scheduledAt: now,
          scheduledEndAt: now,
          registrationDeadlineAt: now,
          entryFee: 0,
          status: ranked && status === 'completed' ? 'in_progress' : status,
          /* 대진표 공개 — 모집중이 아닌 목업은 반드시 공개 상태로 만든다.
             `tournament-detail.presenter.ts` 는 `bracketPublishedAt` 이 비어 있으면 공개
             조회에서 groups/fixtures 를 **빈 배열로 감춘다**. 그래서 이 값을 안 채우면
             경기를 30개 만들어 놓고도 "진행중" 대회의 대진표·일정이 관중·참가팀에게
             통째로 빈 화면으로 보인다(2026-08-18 alpha 실측: 목업 2건 모두
             bracketPublishedAt=null → 공개 fixtures 0 · /schedule 0건).
             모집중(open)은 아직 대진이 나오기 전이 정상이라 그대로 둔다. */
          bracketPublishedAt: status === 'open' ? null : now,
          competitionConfigVersionId: competitionConfigId,
          createdByAdminUserId: admin.id,
        },
      });

      const registrations = [];
      for (const [index, team] of teams.entries()) {
        const registration = await tx.v1TournamentRegistration.create({
          data: {
            tournamentId: tournament.id,
            teamId: team.teamId,
            appliedByUserId: team.ownerUserId,
            status: 'confirmed',
            agreedRules: true,
            agreedPrivacy: true,
            agreedRefund: true,
            agreedMediaConsent: true,
          },
        });
        // 명단은 항상 채운다. 실제 userId 를 넣어야 후기 대상(상대 선수)이 생긴다.
        await tx.v1TournamentPlayer.createMany({
          data: team.memberUserIds.slice(0, ranked ? 7 : Math.max(minPlayers + 2, 8, lineupSize)).map((userId, playerIndex) => ({
            registrationId: registration.id,
            userId,
            realName: `${team.name} 선수${playerIndex + 1}`,
            // 실 시드(seed-alpha-tournament-qa.ts)와 같은 값. default 인 needs_review 로 두면
            // 명단이 '검토 대기'로 남아서 "명단까지 채워진 대회"가 되지 않는다.
            eligibilityStatus: 'non_pro' as const,
          })),
          skipDuplicates: true,
        });
        const players = await tx.v1TournamentPlayer.findMany({
          where: { registrationId: registration.id, removedAt: null },
          select: {
            id: true,
            userId: true,
            user: { select: { profile: { select: { nickname: true, displayName: true } } } },
          },
          orderBy: { createdAt: 'asc' },
        });
        registrations.push({
          id: registration.id,
          teamId: team.teamId,
          sortOrder: index,
          teamName: team.name,
          participants: players
            .filter((player): player is typeof player & { userId: string } => player.userId !== null)
            .map((player) => ({
              sourceParticipantId: player.id,
              userId: player.userId,
              displayNameSnapshot: participantDisplayName(player),
              sideKey: V1GameSideKey.HOME,
            })),
        });
      }

      // 정규리그+N개 토너먼트는 아래에서 실제 예선 편성 경로(MultiFinalsService.setup)로 만든다.
      const fixtures = format === 'league_knockouts' || ranked || staged ? [] : await this.buildFixtures(
        tx,
        tournament.id,
        format,
        registrations,
        now,
        competitionConfigId,
        sport.id,
        user.id,
        venue,
      );
      return { tournament, registrationIds: registrations.map((registration) => registration.id), fixtures };
    }, { timeout: 50_000, maxWait: 5_000 });

    let fixtureCount = created.fixtures.length;
    let lineupsSubmitted = 0;
    let gamesCreated = 0;
    if (staged) {
      let view = await this.stages.get(user, created.tournament.id);
      view = await this.stages.generate(user, created.tournament.id, { expectedRevision: view.revision });
      await this.stages.randomize(user, created.tournament.id, { expectedRevision: view.revision });
      await this.syncSeatedRosters(created.tournament.id);
      fixtureCount = await this.prisma.v1TournamentMatchDetails.count({ where: { tournamentId: created.tournament.id, teamMatch: { deletedAt: null } } });
      gamesCreated = fixtureCount;
      lineupsSubmitted = (await this.prisma.v1GameLineup.findMany({ where: { state: 'SUBMITTED', invalidatedAt: null, game: { teamMatch: { tournamentId: created.tournament.id, deletedAt: null } } }, distinct: ['sideId'], select: { sideId: true } })).length;
    } else if (ranked) {
      ({ fixtureCount, lineupsSubmitted, gamesCreated } = await this.seedRankedLeagues(user, created.tournament.id, created.registrationIds, withResults));
      if (status === 'completed') await this.prisma.v1Tournament.update({ where: { id: created.tournament.id }, data: { status: 'completed' } });
    } else if (format === 'league_knockouts') {
      ({ fixtureCount, lineupsSubmitted, gamesCreated } = await this.seedLeagueKnockouts(
        user, created.tournament.id, created.tournament.multiFinalsRevision, created.registrationIds, withResults, dto.liveCount ?? 0, dto.venue?.trim() || undefined,
      ));
    } else {
      lineupsSubmitted = withLineups ? await this.submitLineups(created.tournament.id, minPlayers) : 0;
      if (withResults) await this.materializeByStage(user, created.tournament.id, created.fixtures);
      gamesCreated = created.fixtures.length;
    }

    await this.adminContext.logAdminAction(admin, {
      action: 'tournament.mock_seed',
      targetType: 'tournament',
      targetId: created.tournament.id,
      reason: `목업 대회 생성 (${format}/${teamCount}팀/${status}${reviewReady ? '/후기가능' : ''})`,
      afterJson: { title, sport: sport.code, lineupSize, format, teamCount, status, withResults, reviewReady, withLineups },
    });

    return {
      tournamentId: created.tournament.id,
      title,
      format,
      teamCount: created.registrationIds.length,
      fixtureCount,
      status: ranked ? status : created.tournament.status,
      reviewReady,
      route: `/tournaments/${created.tournament.id}`,
      gamesCreated,
      lineupsSubmitted,
      // 로그인해서 확인하려면 어떤 계정이 이 대회에 들어가 있는지 알아야 한다.
      // 비밀번호는 응답에 담지 않는다 — 이 저장소는 public 이고 시드 계정은 공통 비밀번호를 쓴다.
      teams: teams.map((team) => ({
        teamId: team.teamId,
        teamName: team.name,
        accounts: team.accounts.slice(0, ranked ? 7 : Math.max(8, lineupSize)).map((account) => ({
          email: account.email,
          nickname: account.nickname,
          role: account.role,
        })),
      })),
    };
  }

  /** 목업 대회의 종목. availability 와 생성이 같은 종목을 봐야 라인업 하한 안내가 실제와 맞는다. */
  private async pickSport(code: MockSeedSport = 'futsal') {
    const sport = await this.prisma.v1Sport.findFirst({ where: { code }, select: { id: true, code: true } });
    // 풋살만 다른 종목으로 넘어간다 — 축구를 골랐는데 다른 종목 대회가 만들어지면 안 된다.
    if (sport || code !== 'futsal') return sport;
    return this.prisma.v1Sport.findFirst({ select: { id: true, code: true } });
  }

  private async baseConfig(sportId: string) {
    const pin = await resolveTeamMatchCompetitionConfig(this.prisma, sportId);
    if (!pin) return null;
    return this.prisma.v1CompetitionConfigVersion.findUnique({ where: { id: pin.id }, select: { id: true, lineup: true } });
  }

  /**
   * 지금 쓸 수 있는 테스트 팀 수 — 화면이 "몇 팀까지 되는지"를 미리 알려주려면 필요하다.
   * 눌러 보고 나서야 400 으로 알게 되면 사용자가 조건을 스스로 좁힐 수 없다.
   */
  async availability(sportCode?: MockSeedSport) {
    if (!isMockSeedEnabled()) {
      return { enabled: false, usableTeamCount: 0, maxTeamCount: 0, minPlayersPerTeam: 0 };
    }
    const sport = await this.pickSport(sportCode);
    const config = sport ? await this.baseConfig(sport.id) : null;
    // 종목이나 그 종목의 ACTIVE config 가 없으면 createTournament 는 NO_SPORT/NO_COMPETITION_CONFIG
    // 로 막힌다. 그 상태에서 하한을 기본값(3)으로 지어내 안내하면 화면만 정상처럼 보이고 결국
    // 눌러 보고 나서야 400 을 만난다 — 만들 수 있는 팀 수를 0 으로 닫아 버튼까지 잠근다.
    // enabled 는 그대로 true 다: 이 값은 "이 환경에 기능이 있는가"(V1_ENABLE_MOCK_SEED)를 뜻하고,
    // false 로 내리면 패널이 통째로 사라져 운영자가 플래그가 꺼진 것으로 오해한다.
    if (!sport || !config) {
      return { enabled: true, usableTeamCount: 0, maxTeamCount: 0, minPlayersPerTeam: 0 };
    }
    const minPlayers = readLineupMinPlayers(config.lineup);
    const usable = await this.findUsableTeams(sport.id, minPlayers);
    const rankedUsable = minPlayers === 7 ? usable : await this.findUsableTeams(sport.id, 7);
    return {
      enabled: true,
      usableTeamCount: usable.length,
      maxTeamCount: Math.min(usable.length, MOCK_SEED_MAX_TEAMS),
      minPlayersPerTeam: minPlayers,
      rankedLeagueUsableTeamCount: rankedUsable.length,
      rankedLeagueMaxTeamCount: Math.min(rankedUsable.length, MOCK_SEED_MAX_TEAMS),
    };
  }

  /**
   * 이 대회 경기들의 라인업을 제출 상태로 올린다.
   *
   * 백필이 이미 등록 명단으로 participant 를 만들어 뒀으므로 새로 만들지 않는다 — 1명을
   * 골키퍼로 표시하고 라인업을 SUBMITTED 로 올린다. 명단이 minPlayers 에 못 미치는 경기는
   * 건드리지 않는다(반쪽 제출은 화면에서 "자리가 비어 있어요"로 보여 오히려 혼란스럽다).
   *
   * ⚠️ **선발/후보를 나누지 않는다**(정본 §3: 명단 = 출전자). 예전엔 여기서 앞의
   * minPlayers 명만 `started: true` 로 두고 나머지를 `false` 로 눌러 후보를 만들었는데,
   * 그건 이제 **앱의 어떤 저장 경로도 만들지 않는 상태**다 — 시드가 그런 데이터를 심으면
   * 화면·통계가 실제로는 생기지 않는 모양을 보고 있게 된다.
   * "골키퍼 정확히 1명" 검증도 없어졌으므로(Task 163 BE-1) GK 지정은 제출 조건이 아니라
   * **데모 데이터의 사실감**을 위한 것이다.
   */
  private async submitLineups(tournamentId: string, minPlayers: number): Promise<number> {
    const games = await this.prisma.v1Game.findMany({
      where: { teamMatch: { tournamentId, deletedAt: null } },
      select: {
        id: true,
        lineups: { where: { state: 'DRAFT' }, select: { id: true, sideId: true, version: true } },
        participants: { select: { id: true, lineupId: true }, orderBy: { createdAt: 'asc' } },
      },
    });

    let submitted = 0;
    for (const game of games) {
      for (const lineup of game.lineups) {
        const roster = game.participants.filter((participant) => participant.lineupId === lineup.id);
        if (roster.length < minPlayers) continue;

        await this.prisma.$transaction(async (tx) => {
          // 명단은 그대로 둔다 — 전원이 출전자다(정본 §3). GK 만 한 명 표시한다.
          await tx.v1GameParticipant.update({ where: { id: roster[0].id }, data: { position: 'GK' } });
          await tx.v1GameLineup.update({
            where: { id: lineup.id },
            data: { state: 'SUBMITTED', submittedAt: new Date(), version: { increment: 1 } },
          });
        });
        submitted += 1;
      }
    }
    return submitted;
  }

  /**
   * 정규리그+N개 토너먼트 — 운영자가 누르는 것과 같은 경로로 예선 조 편성(4팀 안팎씩)과 상위·하위
   * 토너먼트 규칙을 저장한다. 결과를 채우면 예선을 앞 순번 팀이 늘 이기게 끝내(동률 없이 순위가 정해진다)
   * 결선 대진까지 생성한다. 결선 경기 결과는 채우지 않는다.
   * 자리 배정 뒤 명단 동기화가 라인업을 명단 그대로 제출본으로 올리므로 `submitLineups` 는 부르지 않는다
   * (부르면 남은 DRAFT 가 없어 늘 0건이다). 제출된 사이드 수를 그대로 센다.
   */
  private async seedLeagueKnockouts(
    user: V1AuthUser,
    tournamentId: string,
    revision: number,
    registrationIds: readonly string[],
    withResults: boolean,
    liveCount = 0,
    venue?: string,
  ) {
    const capacities = mockGroupCapacities(registrationIds.length);
    let offset = 0;
    await this.multiFinals.setup(user, tournamentId, {
      expectedRevision: revision,
      groups: capacities.map((capacity, index) => ({
        name: `${String.fromCharCode(65 + index)}조`,
        capacity,
        legs: 1,
        registrationIds: registrationIds.slice(offset, (offset += capacity)),
      })),
      finals: mockNamedFinals(capacities),
    });
    await this.syncSeatedRosters(tournamentId);
    if (withResults) {
      const preliminaries = await this.prisma.v1TournamentMatchDetails.findMany({
        where: { tournamentId, teamMatch: { deletedAt: null } },
        select: { fixtureNumber: true, homeRegistrationId: true, awayRegistrationId: true, teamMatch: { select: { game: { select: { id: true } } } } },
        orderBy: { fixtureNumber: 'asc' },
      });
      await this.materializeResults(user, preliminaries.map((fixture, index) => {
        const gameId = fixture.teamMatch.game?.id;
        if (!gameId) throw new ConflictException({ code: 'MOCK_GAME_NOT_FOUND', message: '목업 경기를 찾을 수 없어요.' });
        const homeWins = registrationIds.indexOf(fixture.homeRegistrationId ?? '') < registrationIds.indexOf(fixture.awayRegistrationId ?? '');
        const winner = (index % 3) + 1;
        return { gameId, homeScore: homeWins ? winner : 0, awayScore: homeWins ? 0 : winner };
      }));
      // 순위 재계산도 결과 확정 뒤 워커가 한다 — 기다리지 않고 지금 계산해야 결선 진출팀이 정해진다.
      await this.prisma.$transaction((tx) => recalculateStandingsInTx(tx, tournamentId));
      const preview = await this.multiFinals.preview(user, tournamentId);
      await this.multiFinals.generate(user, tournamentId, { expectedRevision: preview.revision, previewHash: preview.previewHash, requestId: randomUUID() });
      // Generation creates the empty graph; each final must explicitly confirm its seeds.
      let view = await this.multiFinals.get(user, tournamentId);
      for (const final of view.finals) {
        const assignment = await this.multiFinals.assignmentPreview(user, tournamentId, {
          expectedRevision: view.revision, finalName: final.name, assignmentPolicy: 'rank_order',
        });
        const seeds = assignment.registrationIds.filter((id): id is string => id !== null);
        if (seeds.length !== assignment.registrationIds.length) {
          throw new ConflictException({ code: 'MOCK_RANK_TIED', message: '목업 순위에 동률이 있어 결선 진출팀을 정할 수 없어요.' });
        }
        view = await this.multiFinals.assign(user, tournamentId, {
          expectedRevision: assignment.revision, finalName: final.name,
          registrationIds: seeds, assignmentPolicy: assignment.assignmentPolicy,
          sourceVersion: assignment.sourceVersion,
        });
      }
      await this.syncSeatedRosters(tournamentId);
      if (liveCount > 0) await this.startLiveFinals(user, tournamentId, new Set(preliminaries.map((fixture) => fixture.fixtureNumber)), liveCount);
    }
    if (venue !== undefined) await this.applyVenue(tournamentId, venue);
    const fixtureCount = await this.prisma.v1TournamentMatchDetails.count({ where: { tournamentId, teamMatch: { deletedAt: null } } });
    const lineupsSubmitted = (await this.prisma.v1GameLineup.findMany({
      where: { state: 'SUBMITTED', invalidatedAt: null, game: { teamMatch: { tournamentId, deletedAt: null } } },
      distinct: ['sideId'],
      select: { sideId: true },
    })).length;
    return { fixtureCount, lineupsSubmitted, gamesCreated: fixtureCount };
  }

  private async seedRankedLeagues(user: V1AuthUser, tournamentId: string, registrationIds: readonly string[], withResults: boolean) {
    let view = await this.stages.get(user, tournamentId);
    view = await this.stages.generate(user, tournamentId, { expectedRevision: view.revision });
    for (const [index, pool] of view.pools.filter(pool => pool.stageIndex === 0).entries()) {
      view = await this.stages.assign(user, tournamentId, { expectedRevision: view.revision, poolKey: pool.key, sourceVersion: pool.sourceVersion, registrationIds: registrationIds.slice(index * 4, index * 4 + 4) });
    }
    await this.syncSeatedRosters(tournamentId);
    const seedStageResults = async (stageKey: string) => {
      const fixtures = await this.prisma.v1TournamentMatchDetails.findMany({
        where: { tournamentId, group: { stageKey }, teamMatch: { deletedAt: null } },
        select: { homeRegistrationId: true, awayRegistrationId: true, teamMatch: { select: { game: { select: { id: true } } } } }, orderBy: { fixtureNumber: 'asc' },
      });
      await this.materializeResults(user, fixtures.map(fixture => {
        if (!fixture.teamMatch.game || !fixture.homeRegistrationId || !fixture.awayRegistrationId) throw new ConflictException({ code: 'MOCK_GAME_NOT_FOUND', message: '순위별 리그의 팀 또는 경기를 찾을 수 없어요.' });
        const homeWins = registrationIds.indexOf(fixture.homeRegistrationId) < registrationIds.indexOf(fixture.awayRegistrationId);
        return { gameId: fixture.teamMatch.game.id, homeScore: homeWins ? 1 : 0, awayScore: homeWins ? 0 : 1 };
      }));
      await this.prisma.$transaction(tx => recalculateStandingsInTx(tx, tournamentId));
    };
    if (withResults) {
      await seedStageResults('preliminary');
      view = await this.stages.get(user, tournamentId);
      for (const pool of view.pools.filter(pool => pool.stageIndex === 1)) {
        const candidates = pool.candidates.map(ids => ids.length === 1 ? ids[0] : null);
        if (candidates.some(id => id === null)) throw new ConflictException({ code: 'MOCK_RANK_TIED', message: '목업 공식 순위가 확정되지 않아 결선 참가팀을 정할 수 없어요.' });
        view = await this.stages.assign(user, tournamentId, { expectedRevision: view.revision, poolKey: pool.key, sourceVersion: pool.sourceVersion, registrationIds: candidates });
      }
      await this.syncSeatedRosters(tournamentId);
      await seedStageResults('main');
    }
    // Seed serially, then restore the same automatic advancement option as the UI template.
    view = await this.stages.get(user, tournamentId);
    await this.stages.setAutomation(user, tournamentId, { expectedRevision: view.revision, enabled: true });
    const fixtureCount = await this.prisma.v1TournamentMatchDetails.count({ where: { tournamentId, teamMatch: { deletedAt: null } } });
    const lineupsSubmitted = (await this.prisma.v1GameLineup.findMany({ where: { state: 'SUBMITTED', invalidatedAt: null, game: { teamMatch: { tournamentId, deletedAt: null } } }, distinct: ['sideId'], select: { sideId: true } })).length;
    return { fixtureCount, gamesCreated: fixtureCount, lineupsSubmitted };
  }

  /**
   * 자리 배정은 경기 명단 채우기를 워커(outbox)에 맡긴다. 목업은 곧바로 라인업·결과를 넣으므로
   * 워커를 기다리지 않고 같은 동기화 함수로 지금 맞춘다(워커가 나중에 다시 돌아도 바뀐 게 없어 그대로다).
   * 워커가 같은 경기를 맞추는 중이면 경기 잠금(NOWAIT)이 409 로 돌아온다 — 워커가 끝날 때까지 잠깐 기다려 다시 한다.
   */
  private async syncSeatedRosters(tournamentId: string) {
    const sides = await this.prisma.v1GameSide.findMany({
      where: { teamId: { not: null }, game: { state: 'SCHEDULED', teamMatch: { tournamentId, deletedAt: null } } },
      select: { id: true, gameId: true },
      orderBy: { id: 'asc' },
    });
    for (const side of sides) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await this.prisma.$transaction((tx) => syncGameSideRoster(tx, { gameId: side.gameId, sideId: side.id }));
          break;
        } catch (error) {
          const busy = error instanceof ConflictException &&
            (error.getResponse() as { code?: unknown }).code === 'COMMAND_CONCURRENCY_CONFLICT';
          if (!busy || attempt >= SYNC_RETRY_ATTEMPTS) throw error;
          await new Promise((resolve) => setTimeout(resolve, SYNC_RETRY_BACKOFF_MS * attempt));
        }
      }
    }
  }

  /**
   * 완료 목업도 실제 운영 경로를 통과시킨다. 직접 revision/result 행을 심거나
   * 별도 seed 결과 행을 직접 심으면 운영 콘솔에서 만든 경기와 상태·감사·
   * idempotency 계약이 달라진다.
   */
  /** 시연용 — 결선 경기 중 양 팀이 정해진 앞쪽 몇 개를 시작해 득점·파울·카드를 남기고 끝내지 않는다(전광판에 LIVE 로 보인다). */
  private async startLiveFinals(user: V1AuthUser, tournamentId: string, preliminaryNumbers: ReadonlySet<number>, count: number): Promise<void> {
    const finals = await this.prisma.v1TournamentMatchDetails.findMany({
      where: { tournamentId, teamMatch: { deletedAt: null }, homeRegistrationId: { not: null }, awayRegistrationId: { not: null } },
      select: { fixtureNumber: true, teamMatch: { select: { game: { select: { id: true } } } } },
      orderBy: { fixtureNumber: 'asc' },
    });
    const targets = finals.filter((fixture) => !preliminaryNumbers.has(fixture.fixtureNumber) && fixture.teamMatch.game !== null).slice(0, count);
    for (const [index, fixture] of targets.entries()) await this.leaveGameLive(user, fixture.teamMatch.game!.id, index);
  }

  private async leaveGameLive(user: V1AuthUser, gameId: string, seed: number): Promise<void> {
    const snapshot = await this.prisma.v1Game.findUnique({
      where: { id: gameId },
      select: {
        lastSequence: true,
        sides: { select: { id: true, sideKey: true } },
        participants: { select: { id: true, sideId: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (snapshot === null) throw new NotFoundException({ code: 'MOCK_GAME_NOT_FOUND', message: '목업 경기를 찾을 수 없어요.' });
    const takeover = await this.games.requestTakeover(user, gameId, { clientInstanceId: `mock-seed-${gameId}`, lastSequence: snapshot.lastSequence });
    let expectedVersion = takeover.version;
    const startId = randomUUID();
    expectedVersion = (await this.games.executeCommand(user, gameId, 'start', startId, {
      expectedVersion, clientCommandId: startId, takeoverToken: takeover.takeoverToken, occurredAt: new Date().toISOString(), payload: {},
    })).version;
    const home = snapshot.sides.find((side) => side.sideKey === V1GameSideKey.HOME);
    const away = snapshot.sides.find((side) => side.sideKey === V1GameSideKey.AWAY);
    if (home === undefined || away === undefined) throw new ConflictException({ code: 'MOCK_GAME_SIDES_MISSING', message: '목업 경기 팀 정보를 찾을 수 없어요.' });
    const homeParticipants = snapshot.participants.filter((row) => row.sideId === home.id);
    const awayParticipants = snapshot.participants.filter((row) => row.sideId === away.id);
    // 한쪽은 파울 3·옐로 1, 다른 쪽은 파울 2·레드 1 — 전광판에 숫자가 채워져 보이게. 득점은 홈 2 : 원정 1(경기마다 한 골씩 흔들어 둔다).
    const plan: Array<{ side: typeof home; who: typeof homeParticipants; type: V1GameEventType; payload: Record<string, unknown> }> = [
      { side: home, who: homeParticipants, type: V1GameEventType.GOAL, payload: {} },
      { side: away, who: awayParticipants, type: V1GameEventType.GOAL, payload: {} },
      { side: home, who: homeParticipants, type: V1GameEventType.FOUL, payload: {} },
      { side: home, who: homeParticipants, type: V1GameEventType.FOUL, payload: {} },
      { side: away, who: awayParticipants, type: V1GameEventType.FOUL, payload: {} },
      { side: home, who: homeParticipants, type: V1GameEventType.CARD, payload: { card: 'YELLOW' } },
      { side: away, who: awayParticipants, type: V1GameEventType.CARD, payload: { card: 'RED' } },
      { side: home, who: homeParticipants, type: V1GameEventType.GOAL, payload: {} },
    ];
    for (const [step, entry] of plan.entries()) {
      const participant = entry.who[(seed + step) % Math.max(1, entry.who.length)];
      if (participant === undefined) continue;
      const eventId = randomUUID();
      try {
        expectedVersion = (await this.games.appendEvent(user, gameId, eventId, {
          expectedVersion, clientEventId: eventId, takeoverToken: takeover.takeoverToken, type: entry.type, sideId: entry.side.id,
          participantId: participant.id, period: 1, clockMs: (step + 1) * 90_000, occurredAt: new Date().toISOString(), payload: entry.payload,
        })).version;
      } catch (error) {
        // 득점은 반드시 들어가야 하지만, 파울·카드는 장식이라 대회 설정에 따라 거절돼도 시연 대회 자체는 살린다.
        if (entry.type === V1GameEventType.GOAL) throw error;
      }
    }
  }

  private async applyVenue(tournamentId: string, venue: string): Promise<void> {
    await this.prisma.v1TeamMatch.updateMany({ where: { tournamentId, deletedAt: null }, data: { placeName: venue } });
  }

  private async materializeResults(user: V1AuthUser, fixtures: readonly SeedResult[]): Promise<number> {
    for (const fixture of fixtures) {
      const gameId = fixture.gameId;
      const snapshot = await this.prisma.v1Game.findUnique({
        where: { id: gameId },
        select: {
          version: true,
          lastSequence: true,
          sides: { select: { id: true, sideKey: true } },
          participants: { select: { id: true, sideId: true }, orderBy: { createdAt: 'asc' } },
        },
      });
      if (snapshot === null) throw new NotFoundException({ code: 'MOCK_GAME_NOT_FOUND', message: '목업 경기를 찾을 수 없어요.' });
      const takeover = await this.games.requestTakeover(user, gameId, {
        clientInstanceId: `mock-seed-${gameId}`,
        lastSequence: snapshot.lastSequence,
      });
      let expectedVersion = takeover.version;
      const startCommandId = randomUUID();
      const started = await this.games.executeCommand(user, gameId, 'start', startCommandId, {
        expectedVersion,
        clientCommandId: startCommandId,
        takeoverToken: takeover.takeoverToken,
        occurredAt: new Date().toISOString(),
        payload: {},
      });
      expectedVersion = started.version;
      const homeSide = snapshot.sides.find((side) => side.sideKey === V1GameSideKey.HOME);
      const awaySide = snapshot.sides.find((side) => side.sideKey === V1GameSideKey.AWAY);
      if (homeSide === undefined || awaySide === undefined) {
        throw new ConflictException({ code: 'MOCK_GAME_SIDES_MISSING', message: '목업 경기 팀 정보를 찾을 수 없어요.' });
      }
      for (const [sideId, score] of [[homeSide.id, fixture.homeScore], [awaySide.id, fixture.awayScore]] as const) {
        const participant = snapshot.participants.find((row) => row.sideId === sideId);
        if (score > 0 && participant === undefined) {
          throw new ConflictException({ code: 'MOCK_GAME_PARTICIPANTS_MISSING', message: '목업 결과의 득점 선수를 찾을 수 없어요.' });
        }
        for (let goal = 0; goal < score; goal += 1) {
          const eventId = randomUUID();
          const appended = await this.games.appendEvent(user, gameId, eventId, {
            expectedVersion,
            clientEventId: eventId,
            takeoverToken: takeover.takeoverToken,
            type: V1GameEventType.GOAL,
            sideId,
            participantId: participant!.id,
            period: 1,
            clockMs: (goal + 1) * 60_000,
            occurredAt: new Date().toISOString(),
            payload: {},
          });
          expectedVersion = appended.version;
        }
      }
      const endCommandId = randomUUID();
      const ended = await this.games.executeCommand(user, gameId, 'end', endCommandId, {
        expectedVersion,
        clientCommandId: endCommandId,
        takeoverToken: takeover.takeoverToken,
        occurredAt: new Date().toISOString(),
        payload: {},
      });
      if (!('revisionId' in ended) || ended.revisionId === undefined) {
        throw new ConflictException({ code: 'MOCK_RESULT_NOT_CREATED', message: '목업 경기 결과를 만들지 못했어요.' });
      }
      const revision = await this.prisma.v1GameResultRevision.findUnique({
        where: { id: ended.revisionId },
        select: { score: true, goalEvents: true, eventsHash: true, mvpParticipantId: true },
      });
      if (revision === null) throw new NotFoundException({ code: 'MOCK_REVISION_NOT_FOUND', message: '목업 결과를 찾을 수 없어요.' });
      const officializeCommandId = randomUUID();
      await this.resultReview.officializeResultRevision(user, gameId, ended.revisionId, officializeCommandId, {
        expectedVersion: ended.version,
        clientCommandId: officializeCommandId,
        projectionPreviewHash: canonicalGameCommandPayloadHash({
          score: revision.score,
          goalEvents: revision.goalEvents,
          eventsHash: revision.eventsHash,
          mvpParticipantId: revision.mvpParticipantId,
        }),
      });
    }
    return fixtures.length;
  }

  /** 대회 이름에 조건이 드러나야 목록에서 어떤 테스트용인지 바로 읽힌다. */
  private autoLabel(format: string, teamCount: number, status: MockSeedStatus, reviewReady: boolean) {
    const formatLabel = format === 'league' ? '리그'
      : format === 'knockout' ? '토너먼트'
      : format === 'league_knockouts' ? '정규리그+N개 토너먼트'
      : format === 'ranked_leagues' ? '예선+순위별 결선 리그'
      : format === 'staged' ? '단계별 대회'
      : '조별리그+토너먼트';
    const statusLabel = status === 'open' ? '모집중' : status === 'in_progress' ? '진행중' : '종료';
    return `${formatLabel} ${teamCount}팀 ${statusLabel}${reviewReady ? ' 후기가능' : ''}`;
  }

  private stamp(date: Date) {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  }

  /**
   * 명단을 채울 수 있는 팀만 고른다 — active 멤버가 최소 3명 있어야 선수 후기 대상이 생긴다.
   * 팀이 모자라면 조용히 적게 만들지 않고 실패시킨다(반쪽짜리 대회는 검증에 쓸모가 없다).
   */
  private async pickTeams(sportId: string, teamCount: number, minPlayers: number, teamIds?: readonly string[]): Promise<SeedTeam[]> {
    const usable = await this.findUsableTeams(sportId, minPlayers, teamIds);
    if (teamIds !== undefined) {
      // 지정한 팀은 순서를 지키고, 하나라도 못 쓰면 조용히 다른 팀으로 채우지 않고 실패시킨다.
      const byId = new Map(usable.map((team) => [team.teamId, team] as const));
      const missing = teamIds.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        throw new BadRequestException({ code: 'MOCK_TEAMS_UNUSABLE', message: `지정한 팀 ${missing.length}개를 쓸 수 없어요(없거나, 명단이 모자라거나, 테스트 계정이 아닌 멤버가 있어요).` });
      }
      return teamIds.map((id) => byId.get(id)!);
    }
    if (usable.length < teamCount) {
      throw new BadRequestException({
        code: 'NOT_ENOUGH_TEAMS',
        message: `명단을 채울 수 있는 테스트 팀이 부족해요. 필요 ${teamCount}팀, 사용 가능 ${usable.length}팀 (라인업 제출 최소 인원 ${minPlayers}명 이상 + 팀장 보유 + 전원 테스트 계정).`,
      });
    }
    return usable.slice(0, teamCount);
  }

  private async findUsableTeams(sportId: string, minPlayers: number, teamIds?: readonly string[]): Promise<SeedTeam[]> {
    const candidates = await this.prisma.v1Team.findMany({
      where: {
        ...(teamIds === undefined ? {} : { id: { in: [...teamIds] } }),
        status: 'active',
        deletedAt: null,
        // 다른 종목 팀이 섞이면 그 팀 화면에 엉뚱한 종목 대회가 뜬다.
        sportId,
        // 라인업을 제출하려면 선발 최소 인원을 채워야 한다 — 그 아래 팀은 애초에 후보가 아니다.
        memberCount: { gte: minPlayers },
        memberships: {
          some: { status: 'active', role: 'owner' },
          // 테스트 팀만 DB 에서 걸러온다. 메모리에서만 걸러내면 take 범위(오래된 팀 순)가
          // 실사용자 팀으로 차서 정작 QA 스쿼드가 후보에 들지 못한다 — 실제로 alpha 에서
          // "사용 가능 1팀" 으로 전부 실패했다.
          every: { user: { email: { endsWith: TEST_ACCOUNT_DOMAIN } } },
        },
      },
      select: {
        id: true,
        name: true,
        memberships: {
          where: { status: 'active' },
          // 테스트하려면 어떤 계정으로 로그인해야 하는지가 결과에 같이 나와야 한다.
          // 닉네임은 V1User 가 아니라 V1UserProfile 에 있다.
          select: { userId: true, role: true, user: { select: { email: true, profile: { select: { nickname: true } } } } },
        },
      },
      orderBy: { createdAt: 'asc' },
      // 창을 teamCount 에 비례시키면 조건을 못 채우는 소규모 테스트 팀들이 창을 차지해
      // 정작 쓸 수 있는 팀이 밀려난다(alpha 실측: 4팀 요청은 창 16이라 실패, 8팀 요청은 창 32라 성공).
      // 후보 판정은 아래 필터가 하고, 조회는 넉넉히 가져온다.
      take: 200,
    });
    const usable = candidates
      .filter(
        (team) =>
          team.memberships.length >= minPlayers &&
          team.memberships.some((m) => m.role === 'owner') &&
          // 한 명이라도 실사용자가 섞여 있으면 통째로 제외한다.
          team.memberships.every((m) => m.user?.email?.endsWith(TEST_ACCOUNT_DOMAIN) === true),
      )
      .map((team) => ({
        teamId: team.id,
        name: team.name,
        ownerUserId: team.memberships.find((m) => m.role === 'owner')!.userId,
        memberUserIds: team.memberships.map((m) => m.userId),
        accounts: team.memberships.map((m) => ({
          userId: m.userId,
          email: m.user?.email ?? '',
          nickname: m.user?.profile?.nickname ?? '',
          role: m.role,
        })),
      }));
    return usable;
  }

  /** 결선은 한 단계씩 확정해야 다음 경기에 팀이 정해진다. */
  private async materializeByStage(user: V1AuthUser, tournamentId: string, fixtures: readonly SeedFixture[]): Promise<void> {
    const stages = [...new Set(fixtures.map((fixture) => fixture.stage))].sort((left, right) => left - right);
    for (const stage of stages) {
      if (stage > 0) await this.syncSeatedRosters(tournamentId);
      await this.materializeResults(user, fixtures
        .filter((fixture) => fixture.stage === stage)
        .map((fixture) => ({ gameId: fixture.game.gameId, homeScore: fixture.homeScore, awayScore: fixture.awayScore })));
    }
  }

  /** 형식별 대진 생성. 리그·조별리그는 라운드로빈, 토너먼트는 단판 브래킷. */
  private async buildFixtures(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    tournamentId: string,
    format: string,
    registrations: SeedRegistration[],
    now: Date,
    competitionConfigVersionId: string,
    sportId: string,
    createdByUserId: string,
    venue = '목업 테스트 경기장',
  ): Promise<SeedFixture[]> {
    type Pair = { home: string | null; away: string | null; round: string; groupId: string | null; stage: number; key?: string };
    const pairs: Pair[] = [];
    // 4강 이상 결선은 대진 템플릿과 같은 틀(결승·3·4위전 + 승자 연결)로 만든다.
    const bracketSize = format === 'group_knockout' && registrations.length >= 4 ? 4
      : format === 'knockout' && [4, 8, 16].includes(registrations.length) ? registrations.length
        : null;
    const plan = bracketSize === null ? null : planKnockout({ kind: 'knockout', size: bracketSize, thirdPlace: true }, 0);

    if (format === 'knockout') {
      if (plan === null) {
        const width = 2 ** Math.ceil(Math.log2(registrations.length));
        const round = width === 2 ? '결승' : `${width}강`;
        for (let i = 0; i + 1 < registrations.length; i += 2) {
          pairs.push({ home: registrations[i].id, away: registrations[i + 1].id, round, groupId: null, stage: 0 });
        }
      }
    } else {
      // league / group_knockout — 한 조에 몰아넣고 라운드로빈. 조별리그+토너먼트도 조별 라운드는 같다.
      const group = await tx.v1TournamentGroup.create({
        data: { tournamentId, name: 'A조', sortOrder: 0 },
      });
      await tx.v1TournamentGroupTeam.createMany({
        data: registrations.map((registration) => ({
          groupId: group.id,
          registrationId: registration.id,
          sortOrder: registration.sortOrder,
        })),
      });
      for (let i = 0; i < registrations.length; i += 1) {
        for (let j = i + 1; j < registrations.length; j += 1) {
          pairs.push({ home: registrations[i].id, away: registrations[j].id, round: '조별 리그', groupId: group.id, stage: 0 });
        }
      }
    }

    if (plan !== null) {
      const groupIds = new Map<string, string>();
      for (const planned of plan.groups) {
        const created = await tx.v1TournamentGroup.create({
          data: { tournamentId, name: planned.name, phase: planned.phase, sortOrder: planned.sortOrder + 1 },
        });
        groupIds.set(planned.key, created.id);
      }
      const phases = plan.groups.map((planned) => planned.key);
      let seat = 0;
      for (const fixture of plan.fixtures) {
        const seated = fixture.homeSlotKey !== null;
        pairs.push({
          home: seated ? registrations[seat++].id : null,
          away: seated ? registrations[seat++].id : null,
          round: fixture.round,
          groupId: groupIds.get(fixture.groupKey)!,
          // 3·4위전은 결승과 같은 단계다(둘 다 4강 결과를 받는다).
          stage: Math.min(phases.indexOf(fixture.groupKey), phases.indexOf('final')),
          key: fixture.key,
        });
      }
    }

    const fixtures: SeedFixture[] = [];
    const matchIds = new Map<string, string>();
    for (const [index, pair] of pairs.entries()) {
      const home = registrations.find((registration) => registration.id === pair.home) ?? null;
      const away = registrations.find((registration) => registration.id === pair.away) ?? null;
      if ((pair.home !== null && home === null) || (pair.away !== null && away === null)) {
        throw new ConflictException({ code: 'MOCK_REGISTRATION_NOT_FOUND', message: '목업 대진 등록을 찾을 수 없어요.' });
      }
      const homeParticipants = home?.participants.map((participant) => ({ ...participant, sideKey: V1GameSideKey.HOME }));
      const awayParticipants = away?.participants.map((participant) => ({ ...participant, sideKey: V1GameSideKey.AWAY }));
      const durableCommandId = randomUUID();
      const payload = { tournamentId, groupId: pair.groupId, round: pair.round, fixtureNumber: index + 1, home: pair.home, away: pair.away };
      const creation = await createTournamentMatchInTx(tx, this.games, {
        id: randomUUID(),
        tournamentId,
        groupId: pair.groupId,
        round: pair.round,
        fixtureNumber: index + 1,
        legNumber: 1,
        parentTeamMatchId: null,
        homeRegistrationId: pair.home,
        awayRegistrationId: pair.away,
        sportId,
        regionId: null,
        title: home && away ? `${home.teamName} vs ${away.teamName}` : pair.round,
        place: { name: venue, address: null, latitude: null, longitude: null, provider: null, providerPlaceId: null },
        startAt: now,
        endAt: now,
        fieldId: null,
        createdByUserId,
        competitionConfigVersionId,
        home: home ? { id: home.teamId, name: home.teamName, participants: homeParticipants } : { id: null, name: '홈 팀 미정' },
        away: away ? { id: away.teamId, name: away.teamName, participants: awayParticipants } : { id: null, name: '어웨이 팀 미정' },
        actor: {
          actorType: 'USER',
          actorUserId: createdByUserId,
          role: 'platform_ops',
          tournamentId,
        },
        durableCommandId,
        payloadHash: canonicalGameCommandPayloadHash(payload),
      });
      const homeScore = (index % 3) + 1;
      const regulationAwayScore = index % 2;
      const isEliminationRound = pair.round !== '조별 리그';
      const awayScore = isEliminationRound && homeScore === regulationAwayScore
        ? regulationAwayScore + 1
        : regulationAwayScore;
      fixtures.push({
        teamMatchId: creation.teamMatchId,
        game: creation.game,
        homeScore,
        awayScore,
        stage: pair.stage,
      });
      if (pair.key !== undefined) matchIds.set(pair.key, creation.teamMatchId);
    }
    for (const edge of plan?.edges ?? []) {
      await createTournamentMatchAdvancementEdgeInTx(tx, {
        tournamentId,
        sourceTeamMatchId: matchIds.get(edge.sourceFixtureKey)!,
        sourceOutcome: edge.outcome,
        targetTeamMatchId: matchIds.get(edge.targetFixtureKey)!,
        targetSide: edge.targetSide,
        createdAt: now,
      });
    }
    return fixtures;
  }
}
