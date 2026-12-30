import { Prisma, V1CompetitionKind } from '@prisma/client';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { V1AuthUser } from '../../auth/v1-auth-user';
import { AdminContextService } from '../../common/admin-context.service';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizeCompetitionSportCode } from './competition-config';
import { ChangeTournamentCompetitionConfigDto } from './competition-config.dto';
import { LEAGUE_KINDS, ALL_COMPETITION_KINDS, findTournamentOnSurface, findTournamentOnSurfaceOrThrow, TOURNAMENT_KINDS } from '../tournament-surface-lookup';
import { computePeriodCount } from '../../games/games.service';
import { materializePeriodConfigVersion } from './materialize-period-config-version';
import type { StoredStagePlan } from '../stages/stage-view';
import { inPeriodScope, loadFixturePeriodRows, type PeriodScope } from './tournament-stage-period-config';

type ConfigCountClient = {
  v1TeamMatch: PrismaService['v1TeamMatch'];
  v1TournamentStanding: PrismaService['v1TournamentStanding'];
};

export function teamMatchOwnershipWhere(kind: V1CompetitionKind | null, tournamentId: string): Prisma.V1TeamMatchWhereInput {
  if (kind === V1CompetitionKind.regular_league) {
    return { tournamentId, leagueId: tournamentId, tournamentDetails: { is: null } };
  }
  return { tournamentId, leagueId: null, tournamentDetails: { isNot: null } };
}

/**
 * 경기 생성과 같은 대회 advisory 키를 잡고 대회 행을 잠근다. 잠금 순서(대회 → Game → TeamMatch)를 지켜야
 * 설정을 바꾸는 동안 경기 생성이 옛 설정으로 끼어들지 못한다.
 */
export async function lockTournamentForConfigChange(tx: Prisma.TransactionClient, tournamentId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`league-fixture-generation:${tournamentId}`}, 0))`;
  await tx.$queryRaw`SELECT id FROM v1_tournaments WHERE id = ${tournamentId} FOR UPDATE`;
}

/** 경기 생성(GamesService)과 같은 순서로 이 대회의 Game → TeamMatch 행을 잠근다. 대회 행은 `lockTournamentForConfigChange`로 먼저 잠근다. */
export async function lockCompetitionFixtureRows(tx: Prisma.TransactionClient, kind: V1CompetitionKind | null, tournamentId: string) {
  if (kind === V1CompetitionKind.regular_league) {
    await tx.$queryRaw`SELECT g.id FROM v1_games g JOIN v1_team_matches tm ON tm.id = g.team_match_id WHERE tm.tournament_id = ${tournamentId} AND tm.league_id = ${tournamentId} AND g.source_type = 'TEAM_MATCH' ORDER BY g.id FOR UPDATE OF g`;
    await tx.$queryRaw`SELECT tm.id FROM v1_team_matches tm WHERE tm.tournament_id = ${tournamentId} AND tm.league_id = ${tournamentId} AND NOT EXISTS (SELECT 1 FROM v1_tournament_match_details d WHERE d.team_match_id = tm.id) ORDER BY tm.id FOR UPDATE OF tm`;
  } else {
    await tx.$queryRaw`SELECT g.id FROM v1_games g JOIN v1_team_matches tm ON tm.id = g.team_match_id WHERE tm.tournament_id = ${tournamentId} AND tm.league_id IS NULL AND g.source_type = 'TEAM_MATCH' ORDER BY g.id FOR UPDATE OF g`;
    await tx.$queryRaw`SELECT tm.id FROM v1_team_matches tm WHERE tm.tournament_id = ${tournamentId} AND tm.league_id IS NULL AND EXISTS (SELECT 1 FROM v1_tournament_match_details d WHERE d.team_match_id = tm.id AND d.tournament_id = tm.tournament_id) ORDER BY tm.id FOR UPDATE OF tm`;
  }
}

const STARTED_PERIOD: Prisma.V1GamePeriodWhereInput = { OR: [{ state: { not: 'SCHEDULED' } }, { startedAt: { not: null } }, { endedAt: { not: null } }, { pausedAt: { not: null } }] };

/** 아직 손대지 않은 경기(시작·이벤트·결과 없음). 라인업까지 비었는지는 호출자가 고른다. */
export function untouchedGameWhere(allowSubmittedLineups = false): Prisma.V1GameWhereInput {
  return {
    sourceType: 'TEAM_MATCH', state: 'SCHEDULED',
    ...(allowSubmittedLineups ? {} : { lineups: { none: {} } }),
    events: { none: {} }, resultRevisions: { none: {} }, periods: { none: STARTED_PERIOD },
  };
}

/**
 * 끝나지 않았고 손대지 않은 경기를 새 설정 버전으로 옮기고 경기 피리어드 행 수를 맞춘다.
 * 시작했거나 기록이 있는 경기는 만든 때의 설정 그대로 둔다.
 * `fromVersionIds`를 주면 그 버전을 따르던 경기만 옮긴다.
 */
export async function repointUntouchedFixtures(
  tx: Prisma.TransactionClient,
  matchOwnership: Prisma.V1TeamMatchWhereInput,
  config: { id: string; periods: Prisma.JsonValue },
  scope: { fromVersionIds?: readonly string[]; allowSubmittedLineups?: boolean } = {},
) {
  const untouched = untouchedGameWhere(scope.allowSubmittedLineups);
  const fromPin = scope.fromVersionIds ? { competitionConfigVersionId: { in: [...scope.fromVersionIds] } } : {};
  const repointed = await tx.v1TeamMatch.updateMany({
    where: { ...matchOwnership, ...fromPin, status: { not: 'completed' }, OR: [{ game: null }, { game: { is: untouched } }] },
    data: { competitionConfigVersionId: config.id },
  });
  // TeamMatch 를 먼저 옮겼으므로 Game 은 자기 핀으로 거른다.
  await tx.v1Game.updateMany({
    where: { teamMatch: { is: { ...matchOwnership, status: { not: 'completed' } } }, ...untouched, ...fromPin },
    data: { competitionConfigVersionId: config.id },
  });
  const untouchedGames = await tx.v1Game.findMany({
    where: { teamMatch: { is: { ...matchOwnership, status: { not: 'completed' } } }, ...untouched, competitionConfigVersionId: config.id },
    select: { id: true, periods: { select: { id: true, number: true }, orderBy: { number: 'asc' } } },
  });
  const desiredPeriodCount = computePeriodCount(config.periods);
  for (const game of untouchedGames) {
    if (game.periods.length < desiredPeriodCount) {
      const existingNumbers = new Set(game.periods.map((period) => period.number));
      await tx.v1GamePeriod.createMany({
        data: Array.from({ length: desiredPeriodCount }, (_, index) => index + 1)
          .filter((number) => !existingNumbers.has(number))
          .map((number) => ({ gameId: game.id, number })),
      });
    } else if (game.periods.length > desiredPeriodCount) {
      await tx.v1GamePeriod.deleteMany({ where: { gameId: game.id, number: { gt: desiredPeriodCount } } });
    }
  }
  return repointed.count;
}

/** Rows the internal repair may move without crossing a history boundary. */
export function mutableTeamMatchRepointWhere(
  staleVersionIds: readonly string[],
): Prisma.V1TeamMatchWhereInput {
  const untouchedGame: Prisma.V1TeamMatchWhereInput = {
    OR: [
      { game: null },
      {
        game: {
          is: {
            sourceType: 'TEAM_MATCH',
            state: 'SCHEDULED',
            lineups: { none: {} },
            events: { none: {} },
            resultRevisions: { none: {} },
            periods: { none: { OR: [
              { state: { not: 'SCHEDULED' } },
              { startedAt: { not: null } },
              { endedAt: { not: null } },
              { pausedAt: { not: null } },
            ] } },
          },
        },
      },
    ],
  };
  return {
    competitionConfigVersionId: { in: [...staleVersionIds] },
    status: { not: 'completed' },
    AND: [
      {
        OR: [
          { tournamentId: null, leagueId: null, tournamentDetails: { is: null } },
          {
            tournamentId: { not: null },
            leagueId: null,
            tournamentDetails: { isNot: null },
            tournament: { is: { OR: [{ kind: V1CompetitionKind.regular_tournament }, { kind: null }] } },
          },
          {
            tournamentId: { not: null },
            leagueId: { not: null },
            tournamentDetails: { is: null },
            tournament: { is: { kind: V1CompetitionKind.regular_league } },
          },
        ],
      },
      untouchedGame,
    ],
  };
}

async function calculateImpact(
  db: ConfigCountClient,
  matchOwnership: Prisma.V1TeamMatchWhereInput,
) {
  const [fixtureCount, completedFixtureCount, standingCount, recordedStandingCount, legacyResultFixtureCount, startedGameCount] = await Promise.all([
    db.v1TeamMatch.count({ where: matchOwnership }),
    db.v1TeamMatch.count({ where: { ...matchOwnership, status: 'completed' } }),
    db.v1TournamentStanding.count({ where: { group: { tournamentId: matchOwnership.tournamentId as string } } }),
    db.v1TournamentStanding.count({
      where: {
        group: { tournamentId: matchOwnership.tournamentId as string },
        OR: [
          { points: { not: 0 } }, { wins: { not: 0 } }, { draws: { not: 0 } },
          { losses: { not: 0 } }, { goalsFor: { not: 0 } }, { goalsAgainst: { not: 0 } },
        ],
      },
    }),
    db.v1TeamMatch.count({
      where: { ...matchOwnership, game: { is: { sourceType: 'TEAM_MATCH', resultRevisions: { some: {} } } } },
    }),
    db.v1TeamMatch.count({
      where: {
        ...matchOwnership,
        game: { is: { sourceType: 'TEAM_MATCH', OR: [
          { state: { not: 'SCHEDULED' } }, { lineups: { some: {} } }, { events: { some: {} } },
          { resultRevisions: { some: {} } },
          { periods: { some: { OR: [{ state: { not: 'SCHEDULED' } }, { startedAt: { not: null } }, { endedAt: { not: null } }, { pausedAt: { not: null } }] } } },
        ] } },
      },
    }),
  ]);
  return {
    fixtureCount,
    completedFixtureCount,
    standingCount,
    requiresRecalculation: completedFixtureCount > 0 || recordedStandingCount > 0 || legacyResultFixtureCount > 0 || startedGameCount > 0,
  };
}

export class TournamentCompetitionConfig {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
  ) {}

  async change(
    user: V1AuthUser,
    tournamentId: string,
    dto: ChangeTournamentCompetitionConfigDto,
  ) {
    return this.changeWithKinds(user, tournamentId, dto, TOURNAMENT_KINDS);
  }

  /** Compose config repinning with other tournament mutations in one transaction. */
  async changeInTransaction(
    transaction: Prisma.TransactionClient,
    user: V1AuthUser,
    tournamentId: string,
    dto: ChangeTournamentCompetitionConfigDto,
  ) {
    return this.changeWithKinds(user, tournamentId, dto, TOURNAMENT_KINDS, transaction);
  }

  /** 리그 설정 화면의 출전 인원 변경. 공개 대회 PATCH 와 분리해 리그만 허용한다. */
  async changeForLeague(
    transaction: Prisma.TransactionClient,
    user: V1AuthUser,
    leagueId: string,
    dto: ChangeTournamentCompetitionConfigDto,
  ) {
    return this.changeWithKinds(user, leagueId, dto, LEAGUE_KINDS, transaction);
  }

  /**
   * The repair runner is an internal, all-competition-kind operation. Keep it
   * separate from the public tournament PATCH so regular leagues cannot gain
   * access to that endpoint by accident.
   */
  async changeForInternalRepoint(
    user: V1AuthUser,
    tournamentId: string,
    dto: ChangeTournamentCompetitionConfigDto,
  ) {
    return this.changeWithKinds(user, tournamentId, dto, ALL_COMPETITION_KINDS);
  }

  private async changeWithKinds(
    user: V1AuthUser,
    tournamentId: string,
    dto: ChangeTournamentCompetitionConfigDto,
    allowedKinds: readonly V1CompetitionKind[],
    transaction?: Prisma.TransactionClient,
  ) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const db = transaction ?? this.prisma;
    const tournament = await findTournamentOnSurface(db, allowedKinds, {
      where: { id: tournamentId, deletedAt: null },
      include: { sport: true },
    });
    if (!tournament) {
      throw new NotFoundException({
        code: 'TOURNAMENT_NOT_FOUND',
        message: '대회를 찾을 수 없어요.',
      });
    }
    if (tournament.updatedAt.toISOString() !== dto.expectedVersion) {
      throw new ConflictException({
        code: 'TOURNAMENT_VERSION_CONFLICT',
        message: '대회 설정이 다른 요청에서 변경됐어요. 다시 확인해 주세요.',
      });
    }
    const selected = await db.v1CompetitionConfigVersion.findUnique({
      where: { id: dto.competitionConfigVersionId },
    });
    if (!selected) {
      throw new NotFoundException({
        code: 'COMPETITION_CONFIG_NOT_FOUND',
        message: '경기 설정을 찾을 수 없어요.',
      });
    }
    if (selected.sportCode !== normalizeCompetitionSportCode(tournament.sport.code)) {
      throw new BadRequestException({
        code: 'COMPETITION_CONFIG_SPORT_MISMATCH',
        message: '대회 종목과 경기 설정 종목이 달라요.',
      });
    }

    const effectivePreviewHash = selected.contentHash;

    const applyChange = async (tx: Prisma.TransactionClient) => {
      // Match creators use the same tournament advisory key and then lock
      // canonical rows before reading their game state. Keep this lock order
      // stable (tournament -> Game id -> TeamMatch id) so a config change
      // cannot approve a stale preview while a creator is committing.
      await lockTournamentForConfigChange(tx, tournamentId);
      // GamesService locks Game before resolving/locking its TeamMatch. The
      // explicit OF clause prevents the join from taking an implicit TM lock.
      const lockedTournament = await findTournamentOnSurface(tx, allowedKinds, {
        where: { id: tournamentId, deletedAt: null },
        include: { sport: true, stagePeriodSettings: true },
      });
      if (!lockedTournament || lockedTournament.updatedAt.toISOString() !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'TOURNAMENT_VERSION_CONFLICT',
          message: '대회 설정이 다른 요청에서 변경됐어요. 다시 확인해 주세요.',
        });
      }
      const matchOwnership = teamMatchOwnershipWhere(lockedTournament.kind, tournamentId);
      await lockCompetitionFixtureRows(tx, lockedTournament.kind, tournamentId);
      const impact = await calculateImpact(tx, matchOwnership);
      if (impact.requiresRecalculation && (!dto.confirmRecalculation || dto.previewHash !== effectivePreviewHash)) {
        return { changed: false as const, currentCompetitionConfigVersionId: lockedTournament.competitionConfigVersionId, requestedCompetitionConfigVersionId: selected.id, expectedVersion: lockedTournament.updatedAt.toISOString(), previewHash: effectivePreviewHash, impact, confirmationRequired: true, teamMatchesRepointed: 0 };
      }
      if (lockedTournament.competitionConfigVersionId === selected.id) {
        return { changed: false as const, currentCompetitionConfigVersionId: selected.id, expectedVersion: lockedTournament.updatedAt.toISOString(), previewHash: effectivePreviewHash, impact, confirmationRequired: false, teamMatchesRepointed: 0 };
      }
      const changed = await tx.v1Tournament.updateMany({
        where: { id: lockedTournament.id, updatedAt: lockedTournament.updatedAt },
        data: { competitionConfigVersionId: selected.id },
      });
      if (changed.count !== 1) throw new ConflictException({ code: 'TOURNAMENT_VERSION_CONFLICT', message: '대회 설정이 다른 요청에서 변경됐어요. 다시 확인해 주세요.' });
      // Existing games, periods, lineups, events and revisions stay pinned.
      // Only untouched canonical TeamMatches/games follow the new pin. 단계·조 재정의는 자기 피리어드를 지킨 채
      // 새 규칙 위에 다시 만들고, 각 재정의를 따르는 경기만 그 버전으로 옮긴다. 경기별 재정의는 옮기지 않는다 —
      // 대회·리그 경기는 만들 때 명단 행이 함께 생겨 여기서 옮길 수 있는(명단 없는) 경기가 아니다.
      const stagePhases = new Set(lockedTournament.stagePeriodSettings.map((setting) => setting.phase));
      const fixtures = await loadFixturePeriodRows(tx, { tournamentId, kind: lockedTournament.kind, ownership: matchOwnership });
      const hasOverrides = stagePhases.size > 0 || fixtures.some((fixture) => fixture.groupOverridden || fixture.matchOverridden || fixture.stageOverridden || fixture.poolOverridden);
      const scopeOwnership = (scope: PeriodScope): Prisma.V1TeamMatchWhereInput => scope.kind === 'default' && !hasOverrides ? matchOwnership : {
        ...matchOwnership,
        id: { in: fixtures.filter((fixture) => inPeriodScope(fixture, scope, stagePhases)).map((fixture) => fixture.teamMatchId) },
      };
      const rebase = async (periods: Prisma.JsonValue, scope: Record<string, string>) => {
        const materialized = await materializePeriodConfigVersion(tx, { source: selected, periods, createdByUserId: user.id });
        if (materialized.created) {
          await this.adminContext.logAdminAction(admin, {
            action: 'competition_config.version.create',
            targetType: 'competition_config',
            targetId: materialized.version.id,
            beforeJson: { sourceVersionId: selected.id, sourceVersion: selected.version },
            afterJson: {
              version: materialized.version.version,
              contentHash: materialized.version.contentHash,
              tournamentId,
              ...scope,
              reason: 'stage_period_rebase',
            },
          }, tx);
        }
        return materialized.version;
      };
      let teamMatchesRepointed = await repointUntouchedFixtures(tx, scopeOwnership({ kind: 'default' }), selected);
      const plan = lockedTournament.stagePlan as unknown as StoredStagePlan | null;
      if (plan?.periodSettings) {
        for (const kind of ['stages', 'pools'] as const) for (const [key, setting] of Object.entries(plan.periodSettings[kind] ?? {})) {
          const version = await rebase(setting.periods as unknown as Prisma.JsonValue, { [kind === 'stages' ? 'stageKey' : 'poolKey']: key });
          setting.competitionConfigVersionId = version.id;
          teamMatchesRepointed += await repointUntouchedFixtures(tx, scopeOwnership(kind === 'stages' ? { kind: 'competition_stage', stageKey: key } : { kind: 'pool', poolKey: key }), version);
        }
        await tx.v1Tournament.update({ where: { id: tournamentId }, data: { stagePlan: JSON.parse(JSON.stringify(plan)), stagePlanRevision: { increment: 1 } } });
      }
      for (const setting of lockedTournament.stagePeriodSettings) {
        const version = await rebase(setting.periods, { phase: setting.phase });
        await tx.v1TournamentStagePeriodSetting.update({
          where: { id: setting.id },
          data: { competitionConfigVersionId: version.id },
        });
        teamMatchesRepointed += await repointUntouchedFixtures(tx, scopeOwnership({ kind: 'stage', phase: setting.phase }), version);
      }
      const overriddenGroups = lockedTournament.kind === V1CompetitionKind.regular_league ? [] : await tx.v1TournamentGroup.findMany({
        where: { tournamentId, competitionConfigVersionId: { not: null } },
        select: { id: true, periods: true },
      });
      for (const group of overriddenGroups) {
        if (group.periods === null) continue;
        const version = await rebase(group.periods, { groupId: group.id });
        await tx.v1TournamentGroup.update({ where: { id: group.id }, data: { competitionConfigVersionId: version.id } });
        teamMatchesRepointed += await repointUntouchedFixtures(tx, scopeOwnership({ kind: 'group', groupId: group.id }), version);
      }
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.competition_config.change',
          targetType: 'tournament',
          targetId: tournamentId,
          beforeJson: { competitionConfigVersionId: tournament.competitionConfigVersionId },
          afterJson: { competitionConfigVersionId: selected.id, impact },
        },
        tx,
      );
      // 이 재조회는 CAS 갱신 직후 최신 행을 읽는 것이라 종류 조건이 이미 위에서
      // 검증됐지만, **원시 호출을 남기지 않는다** — 남기면 다음 사람이 여기만 예외라고
      // 읽고 새 원시 호출을 붙일 여지가 생긴다.
      return {
        changed: true as const,
        updated: await findTournamentOnSurfaceOrThrow(tx, allowedKinds, { where: { id: tournamentId } }),
        impact,
        teamMatchesRepointed,
      };
    };
    const updated = transaction ? await applyChange(transaction) : await this.prisma.$transaction(applyChange);
    if (!updated.changed) return updated;
    return {
      changed: true,
      currentCompetitionConfigVersionId: selected.id,
      expectedVersion: updated.updated.updatedAt.toISOString(),
      previewHash: effectivePreviewHash,
      impact: updated.impact,
      confirmationRequired: false,
      teamMatchesRepointed: updated.teamMatchesRepointed,
    };
  }
}
