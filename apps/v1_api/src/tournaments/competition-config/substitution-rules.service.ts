import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, V1CompetitionKind } from '@prisma/client';
import { V1AuthUser } from '../../auth/v1-auth-user';
import { AdminContextService } from '../../common/admin-context.service';
import { PrismaService } from '../../prisma/prisma.service';
import { competitionStagePhase } from '../tournament-stage-rank';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface } from '../tournament-surface-lookup';
import { UpdateSubstitutionRulesDto } from './substitution-rules.dto';
import { parseSubstitutionRules, resolveSubstitutionRule, substitutionRuleFromLineup, type SubstitutionRules } from './substitution-rules';
import {
  lockCompetitionFixtureRows, lockTournamentForConfigChange, teamMatchOwnershipWhere, untouchedGameWhere,
} from './tournament-competition-config';

const ROW_SELECT = {
  id: true, kind: true, updatedAt: true, substitutionRules: true,
  competitionConfig: { select: { lineup: true } },
} satisfies Prisma.V1TournamentSelect;
type Row = Prisma.V1TournamentGetPayload<{ select: typeof ROW_SELECT }>;

/**
 * 대회 중에도 바꿀 수 있는 교체 규칙(공통·조별리그·결선). 경기 설정 버전은 건드리지 않고 대회에 따로 저장한다.
 * 이미 시작한 경기는 바꾸기 직전 규칙을 경기에 고정해, 지난 기록을 고칠 때 새 규칙으로 거절되지 않게 한다.
 */
@Injectable()
export class SubstitutionRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
  ) {}

  async update(user: V1AuthUser, tournamentId: string, dto: UpdateSubstitutionRulesDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    return this.prisma.$transaction(async (tx) => {
      await lockTournamentForConfigChange(tx, tournamentId);
      const row = await this.readRow(tx, tournamentId);
      if (row.updatedAt.toISOString() !== dto.expectedVersion) throw this.versionConflict();
      if (row.kind === V1CompetitionKind.regular_league && dto.scope !== 'default') {
        throw new BadRequestException({ code: 'SUBSTITUTION_STAGE_UNSUPPORTED', message: '정규 리그는 단계별 교체 규칙이 없어요.' });
      }
      const config = row.competitionConfig?.lineup;
      if ((config as { substitutions?: unknown } | null | undefined)?.substitutions === 'rolling') {
        throw new BadRequestException({ code: 'SUBSTITUTION_RULES_NOT_LIMITED', message: '자유 교체 대회에는 교체 횟수를 정할 수 없어요.' });
      }

      const next: SubstitutionRules = { ...parseSubstitutionRules(row.substitutionRules) };
      if (dto.rule) {
        next[dto.scope] = {
          maxSubstitutions: dto.rule.maxSubstitutions,
          maxSubstitutionWindows: dto.rule.maxSubstitutionWindows ?? null,
          halftimeSubstitutionFree: dto.rule.maxSubstitutionWindows != null && dto.rule.halftimeSubstitutionFree,
        };
      } else {
        delete next[dto.scope];
      }

      // 콘솔의 시작·교체 기록과 같은 행을 잠근 뒤에 「이미 시작한 경기」를 고른다.
      await lockCompetitionFixtureRows(tx, row.kind, tournamentId);
      const frozen = await this.freezeStartedGames(tx, row);

      const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
      const saved = await tx.v1Tournament.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data: { substitutionRules: next as Prisma.InputJsonValue, updatedAt },
      });
      if (saved.count !== 1) throw this.versionConflict();
      await this.adminContext.logAdminAction(admin, {
        action: 'tournament.substitution_rules.change',
        targetType: 'tournament',
        targetId: row.id,
        beforeJson: { substitutionRules: parseSubstitutionRules(row.substitutionRules) as Prisma.InputJsonValue },
        afterJson: { substitutionRules: next as Prisma.InputJsonValue, scope: dto.scope, frozenGames: frozen },
      }, tx);
      return this.serialize({ ...row, substitutionRules: next as Prisma.JsonValue, updatedAt });
    });
  }

  private async freezeStartedGames(tx: Prisma.TransactionClient, row: Row) {
    const games = await tx.v1Game.findMany({
      where: {
        teamMatch: { is: teamMatchOwnershipWhere(row.kind, row.id) },
        substitutionRules: { equals: Prisma.DbNull },
        NOT: untouchedGameWhere(true),
      },
      select: {
        id: true,
        competitionConfig: { select: { lineup: true } },
        teamMatch: { select: { tournamentDetails: { select: { round: true, group: { select: { phase: true } } } } } },
      },
    });
    for (const game of games) {
      const details = game.teamMatch?.tournamentDetails;
      await tx.v1Game.update({
        where: { id: game.id },
        data: {
          substitutionRules: resolveSubstitutionRule({
            lineup: game.competitionConfig.lineup,
            gameRule: null,
            tournamentRules: row.substitutionRules,
            phase: details ? competitionStagePhase({ phase: details.group?.phase, round: details.round }) : null,
          }),
        },
      });
    }
    return games.length;
  }

  private async readRow(db: Prisma.TransactionClient, tournamentId: string): Promise<Row> {
    const row = await findTournamentOnSurface(db, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: ROW_SELECT,
    });
    if (!row) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    return row;
  }

  private versionConflict() {
    return new ConflictException({ code: 'TOURNAMENT_VERSION_CONFLICT', message: '대회 설정이 다른 요청에서 변경됐어요. 다시 확인해 주세요.' });
  }

  private serialize(row: Row) {
    const rules = parseSubstitutionRules(row.substitutionRules);
    return {
      tournamentId: row.id,
      expectedVersion: row.updatedAt.toISOString(),
      default: rules.default ?? substitutionRuleFromLineup(row.competitionConfig?.lineup),
      group: rules.group ?? null,
      knockout: rules.knockout ?? null,
    };
  }
}
