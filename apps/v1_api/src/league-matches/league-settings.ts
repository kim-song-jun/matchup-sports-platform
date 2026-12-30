import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { AdminContextService } from '../common/admin-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { findTournamentOnSurface, LEAGUE_KINDS } from '../tournaments/tournament-surface-lookup';
import { UpdateLeagueSettingsDto } from './dto/league-settings.dto';
import { countCapacityReservations } from '../tournaments/registration-capacity';
import { normalizeScoreboardDisplayOptions } from '../tournaments/scoreboard-display-options';
import { normalizeCompetitionSportCode, validateCompetitionConfig } from '../tournaments/competition-config/competition-config';
import { parseLineupLimits } from '../tournaments/competition-config/competition-config.parse';
import { LineupSizeConfigResolver } from '../tournaments/competition-config/lineup-size-config-resolver';
import { TournamentCompetitionConfig } from '../tournaments/competition-config/tournament-competition-config';

/** 팀 명단 인원 범위. maxPlayers 가 null(제한 없음)이면 최소만 본다. */
export function assertLeagueRosterRange(minPlayers: number | undefined, maxPlayers: number | null | undefined): void {
  if (minPlayers !== undefined && maxPlayers !== undefined && maxPlayers !== null && minPlayers > maxPlayers) {
    throw new UnprocessableEntityException({
      code: 'LEAGUE_ROSTER_RANGE_INVALID',
      message: '최소 인원이 최대 인원보다 많아요.',
    });
  }
}

const select = {
  id: true, title: true, rulesText: true, regionId: true, scheduledAt: true, scheduledEndAt: true,
  registrationDeadlineAt: true, plannedFixtureCount: true, maxTeams: true, minPlayers: true, maxPlayers: true, genderCategory: true, scoreboardDisplayOptions: true, updatedAt: true, status: true,
  sport: { select: { name: true, code: true } }, competitionConfigVersionId: true, competitionConfig: { select: { lineup: true } },
} satisfies Prisma.V1TournamentSelect;

async function load(db: Prisma.TransactionClient | PrismaService, leagueId: string) {
  const row = await findTournamentOnSurface(db, LEAGUE_KINDS, { where: { id: leagueId, deletedAt: null }, select });
  if (!row) throw new NotFoundException({ code: 'LEAGUE_NOT_FOUND', message: '리그를 찾을 수 없어요.' });
  return row;
}
function view(row: Awaited<ReturnType<typeof load>>) {
  return { leagueId: row.id, title: row.title, rulesText: row.rulesText ?? '', regionId: row.regionId,
    startsOn: row.scheduledAt?.toISOString() ?? null, endsOn: row.scheduledEndAt?.toISOString() ?? null,
    registrationDeadlineAt: row.registrationDeadlineAt?.toISOString() ?? null,
    plannedFixtureCount: row.plannedFixtureCount,
    maxTeams: row.maxTeams,
    minPlayers: row.minPlayers,
    maxPlayers: row.maxPlayers,
    genderCategory: row.genderCategory,
    lineupMaxPlayers: parseLineupLimits(row.competitionConfig?.lineup ?? null).maxPlayers,
    substitutionMode: parseLineupLimits(row.competitionConfig?.lineup ?? null).substitutions,
    maxSubstitutions: parseLineupLimits(row.competitionConfig?.lineup ?? null).maxSubstitutions,
    scoreboardDisplayOptions: normalizeScoreboardDisplayOptions(row.scoreboardDisplayOptions),
    updatedAt: row.updatedAt.toISOString(), status: row.status, sportName: row.sport.name };
}
/** Fields frozen once a league is completed or cancelled; omitted optional fields mean "unchanged". */
function changedLockedFields(current: Awaited<ReturnType<typeof load>>, dto: UpdateLeagueSettingsDto) {
  const sameTime = (next: string | null, prev: Date | null) => (next === null ? null : new Date(next).getTime()) === (prev?.getTime() ?? null);
  const changed: string[] = [];
  if (!sameTime(dto.startsOn, current.scheduledAt)) changed.push('startsOn');
  if (!sameTime(dto.endsOn, current.scheduledEndAt)) changed.push('endsOn');
  if (!sameTime(dto.registrationDeadlineAt, current.registrationDeadlineAt)) changed.push('registrationDeadlineAt');
  if (dto.plannedFixtureCount !== undefined && dto.plannedFixtureCount !== current.plannedFixtureCount) changed.push('plannedFixtureCount');
  if (dto.maxTeams !== undefined && dto.maxTeams !== current.maxTeams) changed.push('maxTeams');
  if (dto.minPlayers !== undefined && dto.minPlayers !== current.minPlayers) changed.push('minPlayers');
  if (dto.maxPlayers !== undefined && dto.maxPlayers !== current.maxPlayers) changed.push('maxPlayers');
  if (dto.genderCategory !== undefined && dto.genderCategory !== current.genderCategory) changed.push('genderCategory');
  return changed;
}
export async function getLeagueSettings(prisma: PrismaService, admins: AdminContextService, user: V1AuthUser, id: string) {
  await admins.getActiveAdmin(user.id);
  return view(await load(prisma, id));
}
type LineupRules = { maxPlayers: number; substitutionMode?: 'limited' | 'rolling'; maxSubstitutions: number | null };

/** 지금 값과 다른 것이 있을 때만 바꿀 전체 값을 돌려준다. */
function changedLineupRules(current: ReturnType<typeof view>, dto: UpdateLeagueSettingsDto): LineupRules | null {
  const maxPlayers = dto.lineupMaxPlayers ?? current.lineupMaxPlayers;
  const substitutionMode = dto.substitutionMode ?? current.substitutionMode ?? undefined;
  const maxSubstitutions = substitutionMode === 'rolling'
    ? null
    : (dto.maxSubstitutions ?? current.maxSubstitutions);
  const same = maxPlayers === current.lineupMaxPlayers
    && substitutionMode === (current.substitutionMode ?? undefined)
    && maxSubstitutions === current.maxSubstitutions;
  return same || maxPlayers === null ? null : { maxPlayers, substitutionMode, maxSubstitutions };
}

/**
 * 출전 인원·교체만 바꾼 설정 버전을 리그에 고정한다. 경기 시간 등 나머지는 지금 버전을 잇고,
 * 시작한 리그·결과가 있는 리그는 대회와 같이 잠근다.
 */
async function changeLineupRules(
  tx: Prisma.TransactionClient, prisma: PrismaService, admins: AdminContextService, user: V1AuthUser,
  current: Awaited<ReturnType<typeof load>>, next: LineupRules,
) {
  const locked = () => new ConflictException({ code: 'LEAGUE_LINEUP_SIZE_LOCKED', message: '리그가 시작됐거나 기록된 결과가 있어 출전 인원·교체를 변경할 수 없어요.' });
  if (current.status === 'in_progress' || current.status === 'completed' || current.status === 'cancelled') throw locked();
  const pinned = current.competitionConfigVersionId
    ? await tx.v1CompetitionConfigVersion.findUnique({ where: { id: current.competitionConfigVersionId } })
    : null;
  const resolved = await new LineupSizeConfigResolver(prisma, admins).resolveVersionForLineupConfig(
    user,
    normalizeCompetitionSportCode(current.sport.code),
    {
      ...next,
      tournamentId: current.id,
      baseConfigName: pinned?.name,
      baseConfig: pinned ? validateCompetitionConfig({
        periods: pinned.periods, events: pinned.events, lineup: pinned.lineup,
        result: pinned.result, tieBreak: pinned.tieBreak, visibility: pinned.visibility,
      }, { preserveMissingCatalogKeys: true }) : undefined,
    },
  );
  if (resolved.id === current.competitionConfigVersionId) return;
  const change = await new TournamentCompetitionConfig(prisma, admins).changeForLeague(tx, user, current.id, {
    competitionConfigVersionId: resolved.id,
    expectedVersion: current.updatedAt.toISOString(),
  });
  if (change.confirmationRequired) throw locked();
}

export async function updateLeagueSettings(prisma: PrismaService, admins: AdminContextService, user: V1AuthUser, id: string, dto: UpdateLeagueSettingsDto) {
  const admin = await admins.getMutationAdmin(user.id);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM v1_tournaments WHERE id = ${id} AND kind = 'regular_league' AND deleted_at IS NULL FOR UPDATE`;
    const current = await load(tx, id);
    if (current.updatedAt.toISOString() !== new Date(dto.expectedUpdatedAt).toISOString()) {
      throw new ConflictException({ code: 'LEAGUE_SETTINGS_STALE', message: '다른 운영 작업으로 리그 정보가 바뀌었어요. 최신 정보를 다시 불러와 주세요.' });
    }
    if (current.status === 'completed' || current.status === 'cancelled') {
      const lockedFields = changedLockedFields(current, dto);
      if (lockedFields.length > 0) {
        throw new ConflictException({ code: 'LEAGUE_ENDED_FIELD_LOCKED', message: '끝났거나 취소된 리그는 이름·설명·지역만 수정할 수 있어요. 기간·신청 마감·총 경기 수·참가팀 정원·명단 인원·성별은 순위와 정산 기록 때문에 바꿀 수 없어요.', details: { fields: lockedFields } });
      }
    }
    const effectiveMinPlayers = dto.minPlayers !== undefined ? dto.minPlayers : current.minPlayers;
    const effectiveMaxPlayers = dto.maxPlayers !== undefined ? dto.maxPlayers : current.maxPlayers;
    assertLeagueRosterRange(effectiveMinPlayers, effectiveMaxPlayers);
    if (dto.maxTeams !== undefined && dto.maxTeams !== null
      && dto.maxTeams < await countCapacityReservations(tx, id)) {
      throw new ConflictException({ code: 'LEAGUE_CAPACITY_BELOW_OCCUPANCY', message: '참가팀 정원은 확정·입금대기 팀 수보다 작게 설정할 수 없어요.' });
    }
    const startsOn = new Date(dto.startsOn), endsOn = new Date(dto.endsOn);
    if (endsOn < startsOn) throw new UnprocessableEntityException({ code: 'LEAGUE_PERIOD_INVALID', message: '종료일은 시작일보다 빠를 수 없어요.' });
    if (dto.regionId !== current.regionId && !(await tx.v1Region.findFirst({ where: { id: dto.regionId, isActive: true, level: 2 }, select: { id: true } }))) {
      throw new UnprocessableEntityException({ code: 'LEAGUE_REGION_INVALID', message: '활성화된 시·군·구 지역을 선택해 주세요.' });
    }
    const periodChanged = startsOn.getTime() !== current.scheduledAt?.getTime() || endsOn.getTime() !== current.scheduledEndAt?.getTime();
    if (periodChanged && await tx.v1TeamMatch.count({ where: { leagueId: id, deletedAt: null, status: { not: 'cancelled' }, OR: [
      { startAt: { lt: startsOn } }, { startAt: { gt: endsOn } }, { endAt: { gt: endsOn } },
    ] } })) {
      throw new ConflictException({ code: 'LEAGUE_FIXTURES_OUTSIDE_PERIOD', message: '변경한 기간 밖에 기존 경기가 있어요. 경기 일정을 먼저 확인해 주세요.' });
    }
    const deadline = dto.registrationDeadlineAt === null ? null : new Date(dto.registrationDeadlineAt);
    if (deadline?.getTime() !== current.registrationDeadlineAt?.getTime() && deadline !== null && deadline.getTime() <= Date.now()) {
      throw new UnprocessableEntityException({ code: 'LEAGUE_REGISTRATION_DEADLINE_PAST', message: '새 신청 마감은 현재보다 뒤여야 해요. 신청을 바로 닫으려면 리그 관리에서 「접수 마감하기」를 눌러 주세요.' });
    }
    const rules = changedLineupRules(view(current), dto);
    if (rules) await changeLineupRules(tx, prisma, admins, user, current, rules);
    const updated = await tx.v1Tournament.update({ where: { id }, data: {
      title: dto.title.trim(), rulesText: dto.rulesText.trim() || null, regionId: dto.regionId,
      scheduledAt: startsOn, scheduledEndAt: endsOn, registrationDeadlineAt: deadline,
      ...(dto.plannedFixtureCount !== undefined ? { plannedFixtureCount: dto.plannedFixtureCount } : {}),
      ...(dto.maxTeams !== undefined ? { maxTeams: dto.maxTeams } : {}),
      ...(dto.minPlayers !== undefined ? { minPlayers: dto.minPlayers } : {}),
      ...(dto.maxPlayers !== undefined ? { maxPlayers: dto.maxPlayers } : {}),
      ...(dto.genderCategory !== undefined ? { genderCategory: dto.genderCategory } : {}),
      ...(dto.scoreboardDisplayOptions !== undefined
        ? {
            scoreboardDisplayOptions:
              dto.scoreboardDisplayOptions === null
                ? Prisma.DbNull
                : (normalizeScoreboardDisplayOptions(dto.scoreboardDisplayOptions) ?? Prisma.DbNull),
          }
        : {}),
    }, select });
    await admins.logAdminAction(admin, { action: 'league_match.update_settings', targetType: 'league_match', targetId: id,
      beforeJson: view(current), afterJson: view(updated) }, tx);
    return view(updated);
  });
}
