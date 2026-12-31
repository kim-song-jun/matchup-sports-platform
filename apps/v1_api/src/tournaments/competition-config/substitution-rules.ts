import type { Prisma, V1TournamentGroupPhase } from '@prisma/client';
import { competitionStagePhase } from '../tournament-stage-rank';

/** 제한 교체의 규칙 한 벌. `null` 은 그 항목에 제한이 없다는 뜻이다. */
export type SubstitutionRule = {
  maxSubstitutions: number | null;
  maxSubstitutionWindows: number | null;
  halftimeSubstitutionFree: boolean;
};

export const SUBSTITUTION_RULE_SCOPES = ['default', 'group', 'knockout'] as const;
export type SubstitutionRuleScope = (typeof SUBSTITUTION_RULE_SCOPES)[number];
export type SubstitutionRules = Partial<Record<SubstitutionRuleScope, SubstitutionRule>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 경기 설정 버전의 `lineup` 에 담긴 교체 규칙. */
export function substitutionRuleFromLineup(lineup: unknown): SubstitutionRule {
  const raw = isRecord(lineup) ? lineup : {};
  return {
    maxSubstitutions: typeof raw.maxSubstitutions === 'number' ? raw.maxSubstitutions : null,
    maxSubstitutionWindows: typeof raw.maxSubstitutionWindows === 'number' ? raw.maxSubstitutionWindows : null,
    halftimeSubstitutionFree: raw.halftimeSubstitutionFree === true,
  };
}

export function parseSubstitutionRules(value: unknown): SubstitutionRules {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    SUBSTITUTION_RULE_SCOPES.filter((scope) => isRecord(value[scope])).map((scope) => [scope, substitutionRuleFromLineup(value[scope])]),
  );
}

/** 경기에 고정한 규칙 → 그 단계의 대회 규칙 → 대회 공통 규칙 → 경기 설정 버전 순서다. */
export function resolveSubstitutionRule(input: {
  lineup: unknown;
  gameRule: unknown;
  tournamentRules: unknown;
  phase: V1TournamentGroupPhase | null;
}): SubstitutionRule {
  if (isRecord(input.gameRule)) return substitutionRuleFromLineup(input.gameRule);
  const rules = parseSubstitutionRules(input.tournamentRules);
  const staged = input.phase === null ? undefined : input.phase === 'group' ? rules.group : rules.knockout;
  return staged ?? rules.default ?? substitutionRuleFromLineup(input.lineup);
}

/** 콘솔 표시와 교체 저장 검사가 함께 쓰는 「이 경기에 지금 적용되는 교체 규칙」. */
export async function readGameSubstitutionRule(
  tx: Prisma.TransactionClient,
  input: { gameId: string; teamMatchId: string | null; lineup: unknown },
): Promise<SubstitutionRule> {
  const game = await tx.v1Game.findUnique({ where: { id: input.gameId }, select: { substitutionRules: true } });
  const match = input.teamMatchId === null
    ? null
    : await tx.v1TeamMatch.findUnique({
        where: { id: input.teamMatchId },
        select: {
          tournament: { select: { substitutionRules: true } },
          tournamentDetails: { select: { round: true, group: { select: { phase: true } } } },
        },
      });
  const details = match?.tournamentDetails;
  return resolveSubstitutionRule({
    lineup: input.lineup,
    gameRule: game?.substitutionRules,
    tournamentRules: match?.tournament?.substitutionRules,
    phase: details ? competitionStagePhase({ phase: details.group?.phase, round: details.round }) : null,
  });
}
