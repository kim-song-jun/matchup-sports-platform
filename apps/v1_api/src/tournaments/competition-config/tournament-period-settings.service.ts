import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, V1CompetitionKind, V1TournamentGroupPhase, type V1CompetitionConfigVersion } from '@prisma/client';
import { V1AuthUser } from '../../auth/v1-auth-user';
import { AdminContextService, type V1TournamentManager } from '../../common/admin-context.service';
import { PrismaService } from '../../prisma/prisma.service';
import { readStoredPenalties } from '../../games/core/knockout-penalties';
import { competitionConfigContentHash, validateCompetitionConfig } from './competition-config';
import { parseDrawDecider, parseResultPolicy } from './competition-config.parse';
import { canonicalize } from './competition-config.validator';
import {
  isReusableCompetitionPeriodConfig, normalizeCompetitionPeriods as normalizeTournamentPeriods, withDeciderFrom, withMatchDecider,
} from './competition-config-periods';
import { UpdateTournamentPeriodSettingsDto } from './tournament-period-settings.dto';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface } from '../tournament-surface-lookup';
import {
  lockCompetitionFixtureRows, lockTournamentForConfigChange, repointUntouchedFixtures, teamMatchOwnershipWhere, untouchedGameWhere,
} from './tournament-competition-config';
import { materializePeriodConfigVersion } from './materialize-period-config-version';
import { inPeriodScope, loadFixturePeriodRows, resolveTournamentFixturePeriodSource, type PeriodScope } from './tournament-stage-period-config';
import type { StoredStagePlan } from '../stages/stage-view';

type StoredPeriod = { code: string; label: string; durationMinutes: number; extraTime: boolean };
type PeriodRead = { periods: StoredPeriod[] | null; legacyPeriodCount: number | null };
type ConfigContent = { periods: Prisma.JsonValue; events: Prisma.JsonValue; lineup: Prisma.JsonValue; result: Prisma.JsonValue; tieBreak: Prisma.JsonValue; visibility: Prisma.JsonValue };
const PERIOD_SETTINGS_INCLUDE = {
  competitionConfig: true,
  stagePeriodSettings: { include: { competitionConfig: true }, orderBy: { phase: 'asc' as const } },
  groups: {
    where: { competitionConfigVersionId: { not: null } },
    select: { id: true, name: true, periods: true, competitionConfigVersionId: true },
    orderBy: { sortOrder: 'asc' as const },
  },
} satisfies Prisma.V1TournamentInclude;
type PeriodSettingsTournament = Prisma.V1TournamentGetPayload<{ include: typeof PERIOD_SETTINGS_INCLUDE }>;

export { normalizeCompetitionPeriods as normalizeTournamentPeriods } from './competition-config-periods';

/** 화면의 경기 시간 입력은 정규 피리어드만 다룬다. 연장은 `decider` 로 따로 내려간다. */
function regularOnly(read: PeriodRead): PeriodRead {
  return { ...read, periods: read.periods?.filter((period) => !period.extraTime) ?? null };
}

function periodsEqual(left: readonly StoredPeriod[], right: readonly StoredPeriod[]) {
  return JSON.stringify(left) === JSON.stringify(right);
}

@Injectable()
export class TournamentPeriodSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
  ) {}

  async get(user: V1AuthUser, tournamentId: string) {
    await this.adminContext.getTournamentAdmin(user.id, { tournamentId });
    const row = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      include: PERIOD_SETTINGS_INCLUDE,
    });
    if (!row) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    this.assertSupportedKind(row.kind);
    if (!row.competitionConfig) {
      throw new UnprocessableEntityException({
        code: 'COMPETITION_PERIODS_UNAVAILABLE',
        message: '현재 대회에 연결된 경기 설정 버전이 없어요. 먼저 유효한 경기 설정 버전을 연결해 주세요.',
      });
    }
    const matchOverrideCount = await this.prisma.v1TeamMatch.count({
      where: { ...teamMatchOwnershipWhere(row.kind, row.id), deletedAt: null, periodOverride: true },
    });
    const settings = this.serialize(row);
    if (row.kind !== V1CompetitionKind.regular_league) return { ...settings, matchOverrideCount };
    const shootoutPointsLocked = await this.hasShootoutResult(this.prisma, row);
    return { ...settings, decider: { ...settings.decider, shootoutPointsLocked }, matchOverrideCount };
  }

  async update(user: V1AuthUser, tournamentId: string, dto: UpdateTournamentPeriodSettingsDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
      // 경기 생성·설정 변경과 같은 잠금 순서(대회 → Game → TeamMatch). 시작 전 경기를 옮기는 동안 새 경기가 옛 설정으로 생기지 않게 한다.
      await lockTournamentForConfigChange(tx, tournamentId);
      const row = await findTournamentOnSurface(tx, ALL_COMPETITION_KINDS, {
        where: { id: tournamentId, deletedAt: null },
        include: PERIOD_SETTINGS_INCLUDE,
      });
      if (!row) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
      this.assertSupportedKind(row.kind);
      if (row.updatedAt.toISOString() !== dto.expectedVersion) {
        throw new ConflictException({ code: 'TOURNAMENT_VERSION_CONFLICT', message: '대회 설정이 다른 요청에서 변경됐어요. 다시 확인해 주세요.' });
      }
      if (!row.competitionConfig) {
        throw new UnprocessableEntityException({
          code: 'COMPETITION_PERIODS_UNAVAILABLE',
          message: '현재 대회에 연결된 경기 설정 버전이 없어요. 먼저 유효한 경기 설정 버전을 연결해 주세요.',
        });
      }

      await lockCompetitionFixtureRows(tx, row.kind, row.id);

      if ([dto.phase, dto.groupId, dto.teamMatchId, dto.stageKey, dto.poolKey].filter((scope) => scope !== undefined).length > 1) {
        throw new BadRequestException({ code: 'TOURNAMENT_PERIOD_SCOPE_CONFLICT', message: '단계·조·경기 중 하나만 골라 저장해 주세요.' });
      }
      if (dto.stageKey !== undefined || dto.poolKey !== undefined) return this.updateCompositionScope(tx, user.id, admin, row, dto);
      if (dto.phase !== undefined) {
        return this.updateStage(tx, user.id, admin, row, { ...dto, phase: dto.phase });
      }
      if (dto.groupId !== undefined) {
        return this.updateGroup(tx, user.id, admin, row, { ...dto, groupId: dto.groupId });
      }
      if (dto.teamMatchId !== undefined) {
        return this.updateMatch(tx, user.id, admin, row, { ...dto, teamMatchId: dto.teamMatchId });
      }
      if (dto.inheritDefault === true) {
        throw new BadRequestException({
          code: 'TOURNAMENT_PERIOD_DEFAULT_REQUIRED',
          message: '대회 기본 경기 시간은 삭제할 수 없어요.',
        });
      }
      if (!dto.periods) {
        throw new BadRequestException({ code: 'TOURNAMENT_PERIODS_REQUIRED', message: '피리어드 시간을 입력해 주세요.' });
      }

      const currentRead = this.readPeriods(row.competitionConfig.periods);
      const currentPeriods = currentRead.periods ?? [];
      const nextPeriods = normalizeTournamentPeriods(currentPeriods, dto.periods, dto.decider?.extraTimeMinutes);
      if (dto.decider?.decideDraws !== undefined && row.kind !== V1CompetitionKind.regular_league) {
        throw new BadRequestException({ code: 'TOURNAMENT_DRAW_DECIDER_LEAGUE_ONLY', message: '승부 가리기는 정규 리그에서만 설정할 수 있어요.' });
      }
      const nextResult = dto.decider
        ? withMatchDecider(row.competitionConfig.result, dto.decider)
        : row.competitionConfig.result;
      const resultChanged = dto.decider !== undefined && canonicalize(nextResult) !== canonicalize(row.competitionConfig.result);
      if (
        parseDrawDecider(nextResult).shootoutWinPoints !== parseDrawDecider(row.competitionConfig.result).shootoutWinPoints &&
        await this.hasShootoutResult(tx, row)
      ) {
        throw new ConflictException({
          code: 'LEAGUE_SHOOTOUT_POINTS_LOCKED',
          message: '승부차기로 끝난 경기가 있어 승부차기 승점은 바꿀 수 없어요.',
        });
      }
      const extraChanged = !periodsEqual(
        currentPeriods.filter((period) => period.extraTime),
        nextPeriods.filter((period) => period.extraTime),
      );
      const defaultOwnership = await this.periodOwnership(tx, row, { kind: 'default' });
      if (currentRead.periods && !resultChanged && periodsEqual(currentPeriods, nextPeriods)) {
        // 같은 값을 다시 저장하면 예전 설정에 남은 시작 전 경기만 지금 설정으로 맞춘다.
        const fixturesRepointed = await this.followPeriods(tx, row, row.competitionConfig, nextPeriods, defaultOwnership);
        if (fixturesRepointed > 0) {
          await this.adminContext.logAdminAction(admin, {
            action: 'tournament.period_settings.apply_pending',
            targetType: 'tournament',
            targetId: row.id,
            afterJson: { competitionConfigVersionId: row.competitionConfigVersionId, fixturesRepointed },
          }, tx);
        }
        return { changed: false, fixturesRepointed, ...this.serialize(row) };
      }

      const config = validateCompetitionConfig({
        periods: nextPeriods,
        events: row.competitionConfig.events,
        lineup: row.competitionConfig.lineup,
        result: nextResult,
        tieBreak: row.competitionConfig.tieBreak,
        visibility: row.competitionConfig.visibility,
      }, { preserveMissingCatalogKeys: true });
      const contentHash = competitionConfigContentHash(config);
      const existingVersion = await tx.v1CompetitionConfigVersion.findUnique({ where: { contentHash } });
      if (existingVersion && !isReusableCompetitionPeriodConfig(existingVersion, row.competitionConfig.sportCode, config)) {
        throw new ConflictException({
          code: 'COMPETITION_CONFIG_CONTENT_HASH_COLLISION',
          message: '동일한 해시의 설정이 다른 종목·비활성 버전이거나 실제 내용이 달라 재사용할 수 없어요.',
        });
      }
      const version = existingVersion ?? await this.createVersion(tx, row.competitionConfig, config, user.id, admin, row.id);
      const updated = await tx.v1Tournament.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data: { competitionConfigVersionId: version.id },
      });
      if (updated.count !== 1) {
        throw new ConflictException({ code: 'TOURNAMENT_VERSION_CONFLICT', message: '대회 설정이 다른 요청에서 변경됐어요. 다시 확인해 주세요.' });
      }
      let fixturesRepointed = await this.followPeriods(tx, row, version, nextPeriods, defaultOwnership);
      // 연장·승부차기는 대회 하나에 설정 하나다 — 단계·조·경기 재정의도 새 값을 따른다.
      if (resultChanged || extraChanged) fixturesRepointed += await this.rebaseOverrides(tx, user.id, admin, row, version);
      const committedKinds = row.kind === V1CompetitionKind.regular_league
        ? [V1CompetitionKind.regular_league]
        : [V1CompetitionKind.regular_tournament];
      const committed = await findTournamentOnSurface(tx, committedKinds, {
        where: { id: row.id, deletedAt: null },
        select: { updatedAt: true },
      });
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.period_settings.change',
        targetType: 'tournament',
        targetId: row.id,
        beforeJson: { competitionConfigVersionId: row.competitionConfigVersionId, periods: row.competitionConfig.periods, result: row.competitionConfig.result },
        afterJson: { competitionConfigVersionId: version.id, periods: nextPeriods, result: config.result, fixturesRepointed },
      }, tx);
      return {
        changed: true,
        ...this.serialize({
          ...row,
          updatedAt: committed?.updatedAt ?? row.updatedAt,
          competitionConfigVersionId: version.id,
          competitionConfig: version,
        }),
        fixturesRepointed,
      };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        const retryable = error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2002' || error.code === 'P2034');
        if (retryable && attempt < 2) continue;
        if (retryable) {
          throw new ConflictException({
            code: 'TOURNAMENT_PERIOD_SETTINGS_RETRYABLE',
            message: '동시에 다른 대회 설정이 저장됐어요. 잠시 후 최신 설정으로 다시 시도해 주세요.',
          });
        }
        throw error;
      }
    }
    throw new ConflictException({ code: 'TOURNAMENT_PERIOD_SETTINGS_RETRYABLE', message: '대회 설정 저장을 다시 시도해 주세요.' });
  }

  /** 순위표는 리그의 지금 승점으로 지난 경기까지 다시 센다 — 승부차기 결과가 있으면 승점을 못 바꾼다. */
  private async hasShootoutResult(
    client: Pick<Prisma.TransactionClient, 'v1TeamMatch'>,
    row: Pick<PeriodSettingsTournament, 'id' | 'kind'>,
  ) {
    const revision = { state: true, score: true } as const;
    const matches = await client.v1TeamMatch.findMany({
      where: { ...teamMatchOwnershipWhere(row.kind, row.id), deletedAt: null, status: { not: 'cancelled' } },
      select: {
        game: { select: {
          currentOfficialRevision: { select: revision },
          // 확정 전 결과(경기 종료 직후)도 확정되면 순위에 들어간다.
          resultRevisions: { orderBy: { revision: 'desc' }, take: 1, select: revision },
        } },
      },
    });
    return matches.some(({ game }) =>
      game !== null && game.currentOfficialRevision?.state !== 'VOID' &&
      [game.currentOfficialRevision, game.resultRevisions[0]].some((found) => readStoredPenalties(found?.score) !== undefined));
  }

  private async rebaseOverrides(
    tx: Prisma.TransactionClient,
    userId: string,
    admin: V1TournamentManager,
    row: PeriodSettingsTournament,
    target: V1CompetitionConfigVersion,
  ) {
    const extra = (this.readPeriods(target.periods).periods ?? []).filter((period) => period.extraTime);
    const withExtra = (value: Prisma.JsonValue) =>
      [...(regularOnly(this.readPeriods(value)).periods ?? []), ...extra];
    let moved = 0;
    const rebase = async (periods: StoredPeriod[], scope: PeriodScope, label: Record<string, string>) => {
      const materialized = await materializePeriodConfigVersion(tx, { source: target, periods: periods as unknown as Prisma.JsonValue, createdByUserId: userId });
      await this.logVersionCreated(tx, admin, row.id, target, materialized, label);
      moved += await this.followPeriods(tx, row, materialized.version, periods, await this.periodOwnership(tx, row, scope));
      return materialized.version.id;
    };

    const plan = row.stagePlan as unknown as StoredStagePlan | null;
    if (plan?.periodSettings) {
      for (const kind of ['stages', 'pools'] as const) {
        for (const [key, setting] of Object.entries(plan.periodSettings[kind] ?? {})) {
          setting.periods = withExtra(setting.periods as unknown as Prisma.JsonValue);
          setting.competitionConfigVersionId = await rebase(
            setting.periods as unknown as StoredPeriod[],
            kind === 'stages' ? { kind: 'competition_stage', stageKey: key } : { kind: 'pool', poolKey: key },
            { [kind === 'stages' ? 'stageKey' : 'poolKey']: key },
          );
        }
      }
      await tx.v1Tournament.update({ where: { id: row.id }, data: { stagePlan: JSON.parse(JSON.stringify(plan)), stagePlanRevision: { increment: 1 } } });
    }
    for (const setting of row.stagePeriodSettings) {
      const periods = withExtra(setting.periods);
      const competitionConfigVersionId = await rebase(periods, { kind: 'stage', phase: setting.phase }, { phase: setting.phase });
      await tx.v1TournamentStagePeriodSetting.update({
        where: { id: setting.id },
        data: { periods: periods as unknown as Prisma.InputJsonValue, competitionConfigVersionId },
      });
      setting.competitionConfigVersionId = competitionConfigVersionId;
    }
    for (const group of row.groups) {
      if (group.periods === null) continue;
      const periods = withExtra(group.periods);
      const competitionConfigVersionId = await rebase(periods, { kind: 'group', groupId: group.id }, { groupId: group.id });
      await tx.v1TournamentGroup.update({
        where: { id: group.id },
        data: { periods: periods as unknown as Prisma.InputJsonValue, competitionConfigVersionId },
      });
      group.competitionConfigVersionId = competitionConfigVersionId;
    }
    // 경기별 재정의는 자기 라인업 규칙을 지킨 채 연장·승부차기만 바꾼다.
    const matches = await tx.v1TeamMatch.findMany({
      where: {
        ...teamMatchOwnershipWhere(row.kind, row.id), deletedAt: null, periodOverride: true,
        status: { not: 'completed' }, OR: [{ game: null }, { game: { is: untouchedGameWhere(true) } }],
      },
      select: { id: true, competitionConfig: true },
    });
    for (const match of matches) {
      if (!match.competitionConfig) continue;
      const materialized = await materializePeriodConfigVersion(tx, {
        source: { ...match.competitionConfig, result: withDeciderFrom(match.competitionConfig.result, target.result) },
        periods: withExtra(match.competitionConfig.periods) as unknown as Prisma.JsonValue,
        createdByUserId: userId,
      });
      await this.logVersionCreated(tx, admin, row.id, match.competitionConfig, materialized, { teamMatchId: match.id });
      moved += await repointUntouchedFixtures(
        tx, { ...teamMatchOwnershipWhere(row.kind, row.id), id: match.id }, materialized.version, { allowSubmittedLineups: true },
      );
    }
    return moved;
  }

  private async updateStage(
    tx: Prisma.TransactionClient,
    userId: string,
    admin: V1TournamentManager,
    row: PeriodSettingsTournament,
    dto: UpdateTournamentPeriodSettingsDto & { phase: V1TournamentGroupPhase },
  ) {
    if (row.kind === V1CompetitionKind.regular_league) {
      throw new BadRequestException({
        code: 'TOURNAMENT_STAGE_PERIODS_UNSUPPORTED',
        message: '단계별 경기 시간은 정규 대회에서만 설정할 수 있어요.',
      });
    }
    if (!row.competitionConfig) {
      throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '대회 기본 경기 설정이 없어요.' });
    }
    const existing = row.stagePeriodSettings.find((setting) => setting.phase === dto.phase);
    const ownership = await this.periodOwnership(tx, row, { kind: 'stage', phase: dto.phase });

    if (dto.inheritDefault === true) {
      if (!existing) return { changed: false, fixturesRepointed: 0, ...this.serialize(row) };
      await tx.v1TournamentStagePeriodSetting.delete({ where: { id: existing.id } });
      const bumped = await this.bumpTournamentVersion(tx, row);
      const defaultPeriods = this.readPeriods(row.competitionConfig.periods).periods;
      if (!defaultPeriods) throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '대회 기본 경기 시간을 읽을 수 없어요.' });
      const fixturesRepointed = await this.followPeriods(tx, row, row.competitionConfig, defaultPeriods, ownership);
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.stage_period_settings.inherit', targetType: 'tournament', targetId: row.id,
        beforeJson: { phase: dto.phase, competitionConfigVersionId: existing.competitionConfigVersionId, periods: existing.periods },
        afterJson: { phase: dto.phase, competitionConfigVersionId: row.competitionConfigVersionId, fixturesRepointed },
      }, tx);
      return {
        changed: true,
        ...this.serialize({ ...row, updatedAt: bumped, stagePeriodSettings: row.stagePeriodSettings.filter((setting) => setting.id !== existing.id) }),
        fixturesRepointed,
      };
    }
    if (!dto.periods) throw new BadRequestException({ code: 'TOURNAMENT_PERIODS_REQUIRED', message: '단계별 경기 시간을 입력해 주세요.' });

    const source = existing?.competitionConfig ?? row.competitionConfig;
    const currentRead = this.readPeriods(existing?.periods ?? source.periods);
    const currentPeriods = currentRead.periods ?? [];
    const nextPeriods = normalizeTournamentPeriods(currentPeriods, dto.periods);
    if (existing && currentRead.periods && periodsEqual(currentPeriods, nextPeriods)) {
      const fixturesRepointed = await this.followPeriods(tx, row, existing.competitionConfig, nextPeriods, ownership);
      return { changed: false, fixturesRepointed, ...this.serialize(row) };
    }

    // 단계 설정은 피리어드만 소유한다. 다른 규칙은 항상 현재 대회 기본 설정을 복제해 단계 설정이
    // 라인업·결과 정책을 과거 버전에 얼려 두지 않게 한다.
    const materialized = await materializePeriodConfigVersion(tx, {
      source: row.competitionConfig,
      periods: nextPeriods as unknown as Prisma.JsonValue,
      createdByUserId: userId,
    });
    const saved = await tx.v1TournamentStagePeriodSetting.upsert({
      where: { tournamentId_phase: { tournamentId: row.id, phase: dto.phase } },
      create: {
        tournamentId: row.id,
        phase: dto.phase,
        periods: nextPeriods as unknown as Prisma.InputJsonValue,
        competitionConfigVersionId: materialized.version.id,
      },
      update: {
        periods: nextPeriods as unknown as Prisma.InputJsonValue,
        competitionConfigVersionId: materialized.version.id,
      },
      include: { competitionConfig: true },
    });
    const bumped = await this.bumpTournamentVersion(tx, row);
    const fixturesRepointed = await this.followPeriods(tx, row, materialized.version, nextPeriods, ownership);
    await this.logVersionCreated(tx, admin, row.id, row.competitionConfig, materialized, { phase: dto.phase });
    await this.adminContext.logAdminAction(admin, {
      action: 'tournament.stage_period_settings.change', targetType: 'tournament', targetId: row.id,
      beforeJson: existing ? { phase: dto.phase, competitionConfigVersionId: existing.competitionConfigVersionId, periods: existing.periods } : undefined,
      afterJson: { phase: dto.phase, competitionConfigVersionId: materialized.version.id, periods: nextPeriods, fixturesRepointed },
    }, tx);
    const stagePeriodSettings = [...row.stagePeriodSettings.filter((setting) => setting.phase !== dto.phase), saved]
      .sort((left, right) => left.phase.localeCompare(right.phase));
    return {
      changed: true,
      ...this.serialize({ ...row, updatedAt: bumped, stagePeriodSettings }),
      fixturesRepointed,
    };
  }

  private async updateCompositionScope(tx: Prisma.TransactionClient, userId: string, admin: V1TournamentManager, row: PeriodSettingsTournament, dto: UpdateTournamentPeriodSettingsDto) {
    const plan = row.stagePlan as unknown as StoredStagePlan | null;
    if (!plan || !row.competitionConfig) throw new BadRequestException({ code: 'STAGE_PLAN_REQUIRED', message: '단계형 대회의 단계·편성을 선택해 주세요.' });
    const kind = dto.poolKey !== undefined ? 'pools' : 'stages', key = dto.poolKey ?? dto.stageKey!;
    const exists = kind === 'pools' ? plan.stages.some(s => s.pools.some(p => p.key === key)) : plan.stages.some(s => s.key === key);
    if (!exists) throw new NotFoundException({ code: 'STAGE_SCOPE_NOT_FOUND', message: '단계 또는 편성을 찾을 수 없어요.' });
    const scope: PeriodScope = kind === 'pools' ? { kind: 'pool', poolKey: key } : { kind: 'competition_stage', stageKey: key };
    const ownership = await this.periodOwnership(tx, row, scope);
    const previous = plan.periodSettings?.[kind]?.[key];
    plan.periodSettings ??= {}; plan.periodSettings[kind] ??= {};
    let fixturesRepointed = 0;
    if (dto.inheritDefault) {
      delete plan.periodSettings[kind]![key];
      // Read the post-removal source; each group may have a different inherited round/stage rule.
      await tx.v1Tournament.update({ where: { id: row.id }, data: { stagePlan: JSON.parse(JSON.stringify(plan)), updatedAt: row.updatedAt } });
      const groups = await tx.v1TournamentGroup.findMany({ where: { tournamentId: row.id, ...(dto.poolKey !== undefined ? { poolKey: key } : { stageKey: key }) }, select: { id: true, phase: true } });
      for (const group of groups) {
        const inherited = await resolveTournamentFixturePeriodSource(tx, { tournamentId: row.id, groupId: group.id, round: group.phase, defaultCompetitionConfigVersionId: row.competitionConfig.id });
        const config = await tx.v1CompetitionConfigVersion.findUniqueOrThrow({ where: { id: inherited.competitionConfigVersionId } });
        const periods = this.readPeriods(config.periods).periods;
        if (!periods) throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '상속할 경기 시간을 확인해 주세요.' });
        fixturesRepointed += await this.followPeriods(tx, row, config, periods, { ...ownership, tournamentDetails: { is: { groupId: group.id } } });
      }
    } else {
      if (!dto.periods) throw new BadRequestException({ code: 'TOURNAMENT_PERIODS_REQUIRED', message: '경기 시간을 입력해 주세요.' });
      const baseline = previous?.periods ?? this.readPeriods(row.competitionConfig.periods).periods ?? [];
      const periods = normalizeTournamentPeriods(baseline, dto.periods);
      const materialized = await materializePeriodConfigVersion(tx, { source: row.competitionConfig, periods: periods as unknown as Prisma.JsonValue, createdByUserId: userId });
      plan.periodSettings[kind]![key] = { competitionConfigVersionId: materialized.version.id, periods };
      fixturesRepointed = await this.followPeriods(tx, row, materialized.version, periods, ownership);
      await this.logVersionCreated(tx, admin, row.id, row.competitionConfig, materialized, { [kind === 'pools' ? 'poolKey' : 'stageKey']: key });
    }
    const bumped = await this.bumpTournamentVersion(tx, row);
    await tx.v1Tournament.update({ where: { id: row.id }, data: { stagePlan: JSON.parse(JSON.stringify(plan)), stagePlanRevision: { increment: 1 }, updatedAt: bumped } });
    await this.adminContext.logAdminAction(admin, { action: 'tournament.composition_period_settings.change', targetType: 'tournament', targetId: row.id, beforeJson: previous ? JSON.parse(JSON.stringify(previous)) : undefined, afterJson: { scope: kind, key, inherit: dto.inheritDefault === true, fixturesRepointed } }, tx);
    return { changed: true, fixturesRepointed, ...this.serialize({ ...row, stagePlan: JSON.parse(JSON.stringify(plan)), updatedAt: bumped }) };
  }

  /** Legacy group override, which takes precedence over composition stage/pool settings. */
  private async updateGroup(
    tx: Prisma.TransactionClient,
    userId: string,
    admin: V1TournamentManager,
    row: PeriodSettingsTournament,
    dto: UpdateTournamentPeriodSettingsDto & { groupId: string },
  ) {
    if (row.kind === V1CompetitionKind.regular_league) {
      throw new BadRequestException({ code: 'TOURNAMENT_GROUP_PERIODS_UNSUPPORTED', message: '조별 경기 시간은 정규 대회에서만 설정할 수 있어요.' });
    }
    if (!row.competitionConfig) {
      throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '대회 기본 경기 설정이 없어요.' });
    }
    const group = await tx.v1TournamentGroup.findFirst({
      where: { id: dto.groupId, tournamentId: row.id },
      include: { competitionConfig: true },
    });
    if (!group) throw new NotFoundException({ code: 'GROUP_NOT_FOUND', message: '조를 찾을 수 없어요.' });
    if (group.phase !== V1TournamentGroupPhase.group && !group.stageKey) {
      throw new BadRequestException({ code: 'TOURNAMENT_GROUP_PERIODS_UNSUPPORTED', message: '강 단계 경기 시간은 대회 정보의 단계별 경기 시간에서 바꿔 주세요.' });
    }
    const ownership = await this.periodOwnership(tx, row, { kind: 'group', groupId: group.id });
    const stage = row.stagePeriodSettings.find((setting) => setting.phase === V1TournamentGroupPhase.group);
    const overridden = group.periods !== null && group.competitionConfig !== null;

    if (dto.inheritDefault === true) {
      if (!overridden) return { changed: false, fixturesRepointed: 0, ...this.serialize(row) };
      await tx.v1TournamentGroup.update({ where: { id: group.id }, data: { periods: Prisma.DbNull, competitionConfigVersionId: null } });
      const bumped = await this.bumpTournamentVersion(tx, row);
      const source = await resolveTournamentFixturePeriodSource(tx, { tournamentId: row.id, groupId: group.id, round: group.phase, defaultCompetitionConfigVersionId: row.competitionConfig.id });
      const inherited = await tx.v1CompetitionConfigVersion.findUniqueOrThrow({ where: { id: source.competitionConfigVersionId } });
      const inheritedPeriods = this.readPeriods(inherited.periods).periods;
      if (!inheritedPeriods) throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '조별리그 경기 시간을 읽을 수 없어요.' });
      const fixturesRepointed = await this.followPeriods(tx, row, inherited, inheritedPeriods, ownership);
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.group_period_settings.inherit', targetType: 'tournament', targetId: row.id,
        beforeJson: { groupId: group.id, competitionConfigVersionId: group.competitionConfigVersionId, periods: group.periods },
        afterJson: { groupId: group.id, competitionConfigVersionId: inherited.id, fixturesRepointed },
      }, tx);
      return { changed: true, ...this.serialize({ ...row, updatedAt: bumped, groups: row.groups.filter((item) => item.id !== group.id) }), fixturesRepointed };
    }
    if (!dto.periods) throw new BadRequestException({ code: 'TOURNAMENT_PERIODS_REQUIRED', message: '조별 경기 시간을 입력해 주세요.' });

    const currentRead = this.readPeriods(overridden ? group.periods! : stage?.periods ?? row.competitionConfig.periods);
    const currentPeriods = currentRead.periods ?? [];
    const nextPeriods = normalizeTournamentPeriods(currentPeriods, dto.periods);
    if (overridden && currentRead.periods && periodsEqual(currentPeriods, nextPeriods)) {
      const fixturesRepointed = await this.followPeriods(tx, row, group.competitionConfig!, nextPeriods, ownership);
      return { changed: false, fixturesRepointed, ...this.serialize(row) };
    }
    // 단계 설정과 같다 — 피리어드만 소유하고 다른 규칙은 지금 대회 기본 설정을 복제한다.
    const materialized = await materializePeriodConfigVersion(tx, {
      source: row.competitionConfig,
      periods: nextPeriods as unknown as Prisma.JsonValue,
      createdByUserId: userId,
    });
    await tx.v1TournamentGroup.update({
      where: { id: group.id },
      data: { periods: nextPeriods as unknown as Prisma.InputJsonValue, competitionConfigVersionId: materialized.version.id },
    });
    const bumped = await this.bumpTournamentVersion(tx, row);
    const fixturesRepointed = await this.followPeriods(tx, row, materialized.version, nextPeriods, ownership);
    await this.logVersionCreated(tx, admin, row.id, row.competitionConfig, materialized, { groupId: group.id });
    await this.adminContext.logAdminAction(admin, {
      action: 'tournament.group_period_settings.change', targetType: 'tournament', targetId: row.id,
      beforeJson: overridden ? { groupId: group.id, competitionConfigVersionId: group.competitionConfigVersionId, periods: group.periods } : undefined,
      afterJson: { groupId: group.id, competitionConfigVersionId: materialized.version.id, periods: nextPeriods, fixturesRepointed },
    }, tx);
    const savedGroup = { id: group.id, name: group.name, periods: nextPeriods as unknown as Prisma.JsonValue, competitionConfigVersionId: materialized.version.id };
    const groups = row.groups.some((item) => item.id === group.id)
      ? row.groups.map((item) => item.id === group.id ? savedGroup : item)
      : [...row.groups, savedGroup];
    return { changed: true, ...this.serialize({ ...row, updatedAt: bumped, groups }), fixturesRepointed };
  }

  /**
   * 시작 전 경기 하나만 피리어드를 바꾼다. 이 경기 전용 버전은 경기가 지금 따르는 규칙에서 피리어드만 바꿔 만들고,
   * 조·단계·대회 설정은 건드리지 않는다. 대회 버전(expectedVersion)도 올리지 않는다 — 설정 화면이 보여 주는 값이
   * 그대로라 다른 경기를 이어서 고치는 운영자를 충돌로 막을 이유가 없다.
   */
  private async updateMatch(
    tx: Prisma.TransactionClient,
    userId: string,
    admin: V1TournamentManager,
    row: PeriodSettingsTournament,
    dto: UpdateTournamentPeriodSettingsDto & { teamMatchId: string },
  ) {
    const match = await this.readEditableMatch(tx, row, dto.teamMatchId);
    if (!match.editable) {
      throw new ConflictException({ code: 'TEAM_MATCH_PERIODS_LOCKED', message: '이미 시작했거나 끝난 경기는 경기 방식을 바꿀 수 없어요.' });
    }
    const ownership = { ...teamMatchOwnershipWhere(row.kind, row.id), id: match.id };

    if (dto.inheritDefault === true) {
      if (!match.periodOverride) return { changed: false, fixturesRepointed: 0, ...this.serialize(row) };
      const inherited = await this.inheritedSource(tx, row, match);
      const inheritedConfig = await tx.v1CompetitionConfigVersion.findUniqueOrThrow({ where: { id: inherited.competitionConfigVersionId } });
      const inheritedPeriods = this.readPeriods(inheritedConfig.periods).periods;
      if (!inheritedPeriods) {
        throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '이어받을 경기 시간을 읽을 수 없어요.' });
      }
      // "위 설정 따르기"는 경기 시간 재정의만 지운다. 이 경기가 다른 출전 인원·결과 규칙에
      // 고정돼 있다면 그 규칙까지 위 설정 버전으로 바꾸지 않고, 현재 규칙 위에 위 피리어드만 얹는다.
      const materialized = await materializePeriodConfigVersion(tx, {
        source: match.competitionConfig,
        periods: inheritedPeriods as unknown as Prisma.JsonValue,
        createdByUserId: userId,
      });
      await tx.v1TeamMatch.update({ where: { id: match.id }, data: { periodOverride: false } });
      const fixturesRepointed = await repointUntouchedFixtures(tx, ownership, materialized.version, { allowSubmittedLineups: true });
      await this.logVersionCreated(tx, admin, row.id, match.competitionConfig, materialized, { teamMatchId: match.id, reason: 'inherit_periods' });
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.match_period_settings.inherit', targetType: 'team_match', targetId: match.id,
        beforeJson: { tournamentId: row.id, competitionConfigVersionId: match.competitionConfig.id, periods: match.competitionConfig.periods },
        afterJson: {
          tournamentId: row.id,
          competitionConfigVersionId: materialized.version.id,
          inheritedCompetitionConfigVersionId: inheritedConfig.id,
          source: inherited.source,
        },
      }, tx);
      return { changed: true, fixturesRepointed, ...this.serialize(row) };
    }
    if (!dto.periods) throw new BadRequestException({ code: 'TOURNAMENT_PERIODS_REQUIRED', message: '경기 시간을 입력해 주세요.' });

    const currentRead = this.readPeriods(match.competitionConfig.periods);
    const nextPeriods = normalizeTournamentPeriods(currentRead.periods ?? [], dto.periods);
    if (match.periodOverride && currentRead.periods && periodsEqual(currentRead.periods, nextPeriods)) {
      return { changed: false, fixturesRepointed: 0, ...this.serialize(row) };
    }
    const materialized = await materializePeriodConfigVersion(tx, {
      source: match.competitionConfig,
      periods: nextPeriods as unknown as Prisma.JsonValue,
      createdByUserId: userId,
    });
    await tx.v1TeamMatch.update({ where: { id: match.id }, data: { periodOverride: true } });
    const fixturesRepointed = await repointUntouchedFixtures(tx, ownership, materialized.version, { allowSubmittedLineups: true });
    await this.logVersionCreated(tx, admin, row.id, match.competitionConfig, materialized, { teamMatchId: match.id });
    await this.adminContext.logAdminAction(admin, {
      action: 'tournament.match_period_settings.change', targetType: 'team_match', targetId: match.id,
      beforeJson: { tournamentId: row.id, competitionConfigVersionId: match.competitionConfig.id, periods: match.competitionConfig.periods },
      afterJson: { tournamentId: row.id, competitionConfigVersionId: materialized.version.id, periods: nextPeriods },
    }, tx);
    return { changed: true, fixturesRepointed, ...this.serialize(row) };
  }

  /** 경기 수정 화면용 — 이 경기의 지금 피리어드와, 따로 정하지 않았다면 이어받을 위 설정을 함께 준다. */
  async getMatch(user: V1AuthUser, tournamentId: string, teamMatchId: string) {
    await this.adminContext.getTournamentAdmin(user.id, { tournamentId });
    const row = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      include: PERIOD_SETTINGS_INCLUDE,
    });
    if (!row) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    this.assertSupportedKind(row.kind);
    const match = await this.readEditableMatch(this.prisma, row, teamMatchId);
    const inherited = await this.inheritedSource(this.prisma, row, match);
    const inheritedConfig = await this.prisma.v1CompetitionConfigVersion.findUniqueOrThrow({
      where: { id: inherited.competitionConfigVersionId },
      select: { periods: true },
    });
    return {
      tournamentId: row.id,
      teamMatchId: match.id,
      expectedVersion: row.updatedAt.toISOString(),
      overridden: match.periodOverride,
      editable: match.editable,
      ...regularOnly(this.readPeriods(match.competitionConfig.periods)),
      inherited: { source: inherited.source, phase: inherited.phase, groupName: inherited.groupName, ...regularOnly(this.readPeriods(inheritedConfig.periods)) },
    };
  }

  private async readEditableMatch(db: Prisma.TransactionClient, row: PeriodSettingsTournament, teamMatchId: string) {
    const ownership = teamMatchOwnershipWhere(row.kind, row.id);
    const match = await db.v1TeamMatch.findFirst({
      where: { ...ownership, id: teamMatchId, deletedAt: null },
      select: {
        id: true, periodOverride: true, competitionConfig: true,
        tournamentDetails: { select: { groupId: true, round: true } },
      },
    });
    if (!match) throw new NotFoundException({ code: 'TEAM_MATCH_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    if (!match.competitionConfig) {
      throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '이 경기에 연결된 경기 설정 버전이 없어요.' });
    }
    // 대회 설정이 시작 전 경기를 옮길 때와 같은 기준이다(repointUntouchedFixtures).
    const editable = await db.v1TeamMatch.count({
      where: { id: match.id, status: { not: 'completed' }, OR: [{ game: null }, { game: { is: untouchedGameWhere(true) } }] },
    }) === 1;
    return { ...match, competitionConfig: match.competitionConfig, editable };
  }

  private inheritedSource(
    db: Prisma.TransactionClient,
    row: PeriodSettingsTournament,
    match: { tournamentDetails: { groupId: string | null; round: string } | null },
  ) {
    if (!row.competitionConfigVersionId) {
      throw new UnprocessableEntityException({ code: 'COMPETITION_PERIODS_UNAVAILABLE', message: '대회 기본 경기 설정이 없어요.' });
    }
    if (row.kind === V1CompetitionKind.regular_league || !match.tournamentDetails) {
      return Promise.resolve({ source: 'default' as const, phase: null, groupName: null, competitionConfigVersionId: row.competitionConfigVersionId });
    }
    return resolveTournamentFixturePeriodSource(db, {
      tournamentId: row.id,
      groupId: match.tournamentDetails.groupId,
      round: match.tournamentDetails.round,
      defaultCompetitionConfigVersionId: row.competitionConfigVersionId,
    });
  }

  private async logVersionCreated(
    tx: Prisma.TransactionClient,
    admin: V1TournamentManager,
    tournamentId: string,
    source: { id: string; version: number },
    materialized: Awaited<ReturnType<typeof materializePeriodConfigVersion>>,
    scope: Record<string, string>,
  ) {
    if (!materialized.created) return;
    await this.adminContext.logAdminAction(admin, {
      action: 'competition_config.version.create', targetType: 'competition_config', targetId: materialized.version.id,
      beforeJson: { sourceVersionId: source.id, sourceVersion: source.version },
      afterJson: { version: materialized.version.version, contentHash: materialized.version.contentHash, tournamentId, ...scope },
    }, tx);
  }

  private async bumpTournamentVersion(tx: Prisma.TransactionClient, row: PeriodSettingsTournament) {
    // updatedAt이 CAS 토큰이라 같은 밀리초 안의 연속 저장도 반드시 새 버전을 받아야 한다.
    const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
    const result = await tx.v1Tournament.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data: { updatedAt } });
    if (result.count !== 1) {
      throw new ConflictException({ code: 'TOURNAMENT_VERSION_CONFLICT', message: '대회 설정이 다른 요청에서 변경됐어요. 다시 확인해 주세요.' });
    }
    return updatedAt;
  }

  /** 이 위 설정을 따르는 경기 범위. 더 좁은 설정(경기 > 조 > 단계)을 가진 경기는 빠진다. */
  private async periodOwnership(
    tx: Prisma.TransactionClient,
    row: Pick<PeriodSettingsTournament, 'id' | 'kind' | 'stagePeriodSettings'>,
    scope: PeriodScope,
  ): Promise<Prisma.V1TeamMatchWhereInput> {
    const base = teamMatchOwnershipWhere(row.kind, row.id);
    const rows = await loadFixturePeriodRows(tx, { tournamentId: row.id, kind: row.kind, ownership: base });
    const stagePhases = new Set(row.stagePeriodSettings.map((setting) => setting.phase));
    return { ...base, id: { in: rows.filter((fixture) => inPeriodScope(fixture, scope, stagePhases)).map((fixture) => fixture.teamMatchId) } };
  }

  /**
   * 시작 전 경기(라인업만 낸 경기 포함)를 새 피리어드 버전으로 옮긴다. 피리어드 말고는 지금 설정과 같은 버전을 따르던
   * 경기만 옮긴다 — 라인업·결과 규칙이 다른 버전으로 남겨 둔 경기를 피리어드 저장이 바꾸면 안 된다.
   * 예전에 피리어드만 바꿔 옛 버전에 남은 경기도 이 조건에 들어 함께 따라온다.
   */
  private async followPeriods(
    tx: Prisma.TransactionClient,
    row: { id: string; kind: V1CompetitionKind | null },
    target: { id: string; contentHash: string; periods: Prisma.JsonValue; result: Prisma.JsonValue },
    nextPeriods: StoredPeriod[],
    ownership = teamMatchOwnershipWhere(row.kind, row.id),
  ) {
    const pinned = await tx.v1TeamMatch.findMany({
      where: { ...ownership, status: { not: 'completed' }, competitionConfigVersionId: { not: target.id }, OR: [{ game: null }, { game: { is: untouchedGameWhere(true) } }] },
      select: { competitionConfigVersionId: true },
      distinct: ['competitionConfigVersionId'],
    });
    const pinnedIds = pinned.flatMap((match) => match.competitionConfigVersionId ?? []);
    const candidates: (ConfigContent & { id: string })[] = pinnedIds.length === 0 ? [] : await tx.v1CompetitionConfigVersion.findMany({
      where: { id: { in: pinnedIds } },
      select: { id: true, periods: true, events: true, lineup: true, result: true, tieBreak: true, visibility: true },
    });
    const fromVersionIds = candidates.filter((candidate) => this.sameExceptPeriods(candidate, nextPeriods, target)).map((candidate) => candidate.id);
    if (fromVersionIds.length === 0) return 0;
    return repointUntouchedFixtures(tx, ownership, target, { fromVersionIds, allowSubmittedLineups: true });
  }

  /** 피리어드와 승부 결정(승부차기 인원·승부 가리기) 말고는 `target` 과 같은가. */
  private sameExceptPeriods(candidate: ConfigContent, periods: StoredPeriod[], target: { contentHash: string; result: Prisma.JsonValue }) {
    try {
      const { events, lineup, tieBreak, visibility } = candidate;
      const result = withDeciderFrom(candidate.result, target.result);
      return competitionConfigContentHash(validateCompetitionConfig({ periods, events, lineup, result, tieBreak, visibility }, { preserveMissingCatalogKeys: true })) === target.contentHash;
    } catch {
      return false;
    }
  }

  private readPeriods(value: Prisma.JsonValue): PeriodRead {
    if (!Array.isArray(value)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const count = (value as Record<string, unknown>).count;
        if (Number.isInteger(count) && Number(count) > 0) return { periods: null, legacyPeriodCount: Number(count) };
      }
      throw new UnprocessableEntityException({
        code: 'COMPETITION_PERIODS_UNAVAILABLE',
        message: '현재 대회의 피리어드 설정이 손상됐어요. 먼저 유효한 경기 설정 버전을 연결해 주세요.',
      });
    }
    return { periods: value.map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new UnprocessableEntityException({
          code: 'COMPETITION_PERIODS_UNAVAILABLE',
          message: '현재 대회의 피리어드 설정을 읽을 수 없어요. 먼저 유효한 경기 설정 버전을 연결해 주세요.',
        });
      }
      const raw = item as Record<string, unknown>;
      if (typeof raw.code !== 'string' || typeof raw.label !== 'string' || typeof raw.durationMinutes !== 'number' || typeof raw.extraTime !== 'boolean') {
        throw new UnprocessableEntityException({
          code: 'COMPETITION_PERIODS_UNAVAILABLE',
          message: '현재 대회의 피리어드 설정을 읽을 수 없어요. 먼저 유효한 경기 설정 버전을 연결해 주세요.',
        });
      }
      if (raw.code.length === 0) {
        throw new UnprocessableEntityException({
          code: 'COMPETITION_PERIODS_UNAVAILABLE',
          message: '현재 대회의 피리어드 코드가 비어 있어요. 먼저 유효한 경기 설정 버전을 연결해 주세요.',
        });
      }
      return { code: raw.code, label: raw.label, durationMinutes: raw.durationMinutes, extraTime: raw.extraTime };
    }), legacyPeriodCount: null };
  }

  private assertSupportedKind(kind: string | null): asserts kind is 'regular_tournament' | 'regular_league' {
    if (kind !== null && kind !== 'regular_tournament' && kind !== 'regular_league') {
      throw new UnprocessableEntityException({
        code: 'TOURNAMENT_PERIOD_SETTINGS_KIND_UNSUPPORTED',
        message: '정규 대회 또는 정규 리그에서만 피리어드 설정을 바꿀 수 있어요.',
      });
    }
  }

  private async createVersion(
    tx: Prisma.TransactionClient,
    source: { id: string; sportCode: string; name: string; version: number },
    config: ReturnType<typeof validateCompetitionConfig>,
    userId: string,
    admin: V1TournamentManager,
    tournamentId: string,
  ) {
    const latest = await tx.v1CompetitionConfigVersion.findFirst({
      where: { sportCode: source.sportCode, name: source.name },
      orderBy: { version: 'desc' },
    });
    const row = await tx.v1CompetitionConfigVersion.create({
      data: {
        sportCode: source.sportCode,
        name: source.name,
        version: (latest?.version ?? source.version) + 1,
        createdByUserId: userId,
        periods: config.periods as Prisma.InputJsonValue,
        events: config.events as Prisma.InputJsonValue,
        lineup: config.lineup as Prisma.InputJsonValue,
        result: config.result as Prisma.InputJsonValue,
        tieBreak: config.tieBreak as Prisma.InputJsonValue,
        visibility: config.visibility as Prisma.InputJsonValue,
        contentHash: competitionConfigContentHash(config),
      },
    });
    await this.adminContext.logAdminAction(admin, {
        action: 'competition_config.version.create',
        targetType: 'competition_config',
        targetId: row.id,
        beforeJson: { sourceVersionId: source.id, sourceVersion: source.version },
        afterJson: { version: row.version, contentHash: row.contentHash, tournamentId },
    }, tx);
    return row;
  }

  private serializeDecider(row: Pick<PeriodSettingsTournament, 'kind' | 'competitionConfig'>) {
    const periods = row.competitionConfig && this.readPeriods(row.competitionConfig.periods).periods;
    const result = row.competitionConfig?.result ?? null;
    const draw = parseDrawDecider(result);
    return {
      extraTimeMinutes: periods ? periods.filter((period) => period.extraTime).map((period) => period.durationMinutes) : [],
      shootoutKicks: parseResultPolicy(result).initialKicks,
      ...(row.kind === V1CompetitionKind.regular_league
        ? { decideDraws: draw.enabled, shootoutWinPoints: draw.shootoutWinPoints }
        : {}),
    };
  }

  private serialize(row: Pick<PeriodSettingsTournament, 'id' | 'kind' | 'updatedAt' | 'stagePlan' | 'competitionConfigVersionId' | 'competitionConfig' | 'stagePeriodSettings' | 'groups'>) {
    return {
      tournamentId: row.id,
      kind: row.kind ?? V1CompetitionKind.regular_tournament,
      competitionConfigVersionId: row.competitionConfigVersionId,
      expectedVersion: row.updatedAt.toISOString(),
      compositionOverrides: (['stages', 'pools'] as const).flatMap(kind => Object.entries((row.stagePlan as unknown as StoredStagePlan | null)?.periodSettings?.[kind] ?? {}).map(([key, value]) => ({ scope: kind === 'stages' ? 'stage' as const : 'pool' as const, key, ...value, ...regularOnly(this.readPeriods(value.periods as unknown as Prisma.JsonValue)) }))),
      ...(row.competitionConfig ? regularOnly(this.readPeriods(row.competitionConfig.periods)) : { periods: null, legacyPeriodCount: null }),
      decider: this.serializeDecider(row),
      requiresDurationInput: row.competitionConfig ? this.readPeriods(row.competitionConfig.periods).periods === null : true,
      stageOverrides: row.stagePeriodSettings.map((setting) => ({
        phase: setting.phase,
        competitionConfigVersionId: setting.competitionConfigVersionId,
        ...regularOnly(this.readPeriods(setting.periods)),
      })),
      groupOverrides: row.groups.flatMap((group) => group.periods === null || group.competitionConfigVersionId === null ? [] : [{
        groupId: group.id,
        name: group.name,
        competitionConfigVersionId: group.competitionConfigVersionId,
        ...regularOnly(this.readPeriods(group.periods)),
      }]),
    };
  }
}
