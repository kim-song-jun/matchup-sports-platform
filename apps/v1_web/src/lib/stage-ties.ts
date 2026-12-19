import type { StagePlanView, StagePoolView } from '@/types/stage-plan';

export type StageTieDecision = { poolKey: string; poolName: string; stageName: string };

/** A slot with several official candidates and no confirmed assignment yet: the server needs an operator's reason. */
export function poolNeedsTieDecision(pool: StagePoolView): boolean {
  return pool.stageIndex > 0 && pool.generated && !pool.assigned && !pool.started && pool.candidates.some(ids => ids.length > 1);
}

/**
 * Pools where automatic advancement stopped on a complete tie. The server only auto-fills a pool when every
 * slot has exactly one official candidate, so a slot with several candidates waits for an operator's reason.
 */
export function pendingStageTieDecisions(view: StagePlanView): StageTieDecision[] {
  if (!view.config.autoAdvance) return [];
  return view.pools
    .filter(poolNeedsTieDecision)
    .map(pool => ({ poolKey: pool.key, poolName: pool.name, stageName: pool.stageName }));
}

/**
 * Teams still tied on a direct source rank, keyed by the source pool whose standings list them. A tie stays
 * unresolved until every receiving pool is confirmed. Cross-pool (wildcard) comparisons are not in-pool ties.
 */
export function unresolvedTiedTeamsByPool(view: StagePlanView): Map<string, Set<string>> {
  const tied = new Map<string, Set<string>>();
  for (const pool of view.pools) {
    if (pool.assigned || pool.started) continue;
    pool.sources.forEach((source, index) => {
      const ids = pool.candidates[index] ?? [];
      if (source.comparisonPoolKeys || ids.length < 2) return;
      const teams = tied.get(source.poolKey) ?? new Set<string>();
      ids.forEach(id => teams.add(id));
      tied.set(source.poolKey, teams);
    });
  }
  return tied;
}
