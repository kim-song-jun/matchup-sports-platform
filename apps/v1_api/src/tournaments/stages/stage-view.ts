import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { StagePlanDto } from './stage-plan.dto';
import { loadGroupRankSources } from '../slots/load-group-rank-preview';
import { drawnTieGroups, resolveStoredGroupRank } from '../slots/group-rank-preview';
import { resolveTournamentFixtureOfficialScore } from '../tournament-fixture-official-result';
import { wildcardRankCandidates } from './stage-wildcard';
import { crossGroupTopThree } from '../multi-finals/multi-finals-seeding';
import { stageSixTeamView, type StageSixSelection } from './stage-six-team';
import { competitionStageRank } from '../tournament-stage-rank';

export type StagePeriodOverride = { competitionConfigVersionId: string; periods: Array<{ code: string; label: string; durationMinutes: number; extraTime: boolean }> };
export type RemovedStageFixture = { poolKey: string; groupId: string; round: string; fixtureNumber: number; legNumber: number; homeSlotId: string | null; awaySlotId: string | null; homeRegistrationId: string | null; awayRegistrationId: string | null; reason: string; replacementId?: string; edges: Array<{ sourceTeamMatchId: string; targetTeamMatchId: string; sourceOutcome: 'WINNER' | 'LOSER'; targetSide: 'HOME' | 'AWAY' }> };
export type StoredStagePlan = StagePlanDto & {
  sixTeamSelections?: Record<string, StageSixSelection>;
  removedFixtures?: Record<string, RemovedStageFixture>;
  extraFixtureIds?: Record<string, string[]>;
  excludedStandingsFixtureIds?: string[];
  periodSettings?: { stages?: Record<string, StagePeriodOverride>; pools?: Record<string, StagePeriodOverride> };
  automation?: { configuredByUserId: string };
  assignments?: Record<string, { sourceVersion: string; registrationIds: Array<string | null>; reason: string; at: string; draft?: boolean; overrideCandidates?: boolean }>;
  rankDecisions?: Record<string, { rankVersion: string; registrationIds: string[]; reason: string }>;
};
export const stageHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function stagePlanDefinition(plan: StoredStagePlan | null | undefined): StagePlanDto | null {
  return plan ? { version: plan.version, stages: plan.stages, ...(plan.autoAdvance !== undefined ? { autoAdvance: plan.autoAdvance } : {}) } : null;
}
export async function loadStageViewSnapshot(tx: Prisma.TransactionClient, tournamentId: string, config: StoredStagePlan) {
  const [groups, slots, fixtures, registrations] = await Promise.all([
    tx.v1TournamentGroup.findMany({ where: { tournamentId, stageKey: { not: null } }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
    tx.v1TournamentSlot.findMany({ where: { tournamentId, entryScope: { startsWith: 'stage:' } }, orderBy: [{ position: 'asc' }, { id: 'asc' }], include: { group: { select: { poolKey: true } } } }),
    tx.v1TournamentMatchDetails.findMany({ where: { tournamentId, group: { stageKey: { not: null } }, teamMatch: { deletedAt: null } }, orderBy: { teamMatchId: 'asc' }, include: {
      group: { select: { poolKey: true, phase: true } }, teamMatch: { select: { status: true, game: { select: { state: true, currentOfficialRevisionId: true, currentOfficialRevision: { select: { state: true, score: true } }, _count: { select: { events: true } } } } } },
    } }),
    tx.v1TournamentRegistration.findMany({ where: { tournamentId, status: 'confirmed' }, select: { id: true, team: { select: { name: true } } }, orderBy: { id: 'asc' } }),
  ]);
  const excludedFixtureIds = new Set(config.excludedStandingsFixtureIds ?? []);
  const groupIds = groups.map(g => g.id);
  const [sources, standings] = await Promise.all([
    loadGroupRankSources(tx, tournamentId, groups.filter(g => g.phase === 'group').map(g => g.id), { excludedFixtureIds }),
    groupIds.length === 0
      ? Promise.resolve([])
      : tx.v1TournamentStanding.findMany({ where: { groupId: { in: groupIds } }, orderBy: [{ position: 'asc' }, { registrationId: 'asc' }] }),
  ]);
  return { groups, slots, fixtures, registrations, sources, standings };
}

export type StageViewSnapshot = Awaited<ReturnType<typeof loadStageViewSnapshot>>;

export function computeStageView(snapshot: StageViewSnapshot, config: StoredStagePlan) {
  const { groups, slots, fixtures, registrations, sources, standings } = snapshot;
  const confirmed = new Set(registrations.map(r => r.id));
  const poolStageIndex = new Map(config.stages.flatMap((stage, idx) => stage.pools.map(pool => [pool.key, idx] as const)));
  const result = new Map<string, { fingerprint: string; complete: boolean; ranks: string[][]; stale: boolean }>();
  const pools = config.stages.flatMap((stage, stageIndex) => stage.pools.map(pool => {
    const ownSlots = slots.filter(s => s.group?.poolKey === pool.key);
    const own = fixtures.filter(f => f.group?.poolKey === pool.key);
    const extraSet = new Set(config.extraFixtureIds?.[pool.key] ?? []);
    const plannedOwn = own.filter(f => !extraSet.has(f.teamMatchId));
    const members = ownSlots.map(s => s.registrationId);
    const earlierAssigned = new Set(slots.filter(s => s.group?.poolKey && (poolStageIndex.get(s.group.poolKey) ?? Infinity) < stageIndex && s.registrationId).map(s => s.registrationId!));
    const directCandidates = registrations.map(r => r.id).filter(id => !earlierAssigned.has(id));
    let candidates = pool.sources.map(source => {
      if (source.directEntry) return directCandidates;
      if (source.comparisonPoolKeys) {
        const origins = source.comparisonPoolKeys.map(key => result.get(key));
        if (origins.some(origin => !origin?.complete || origin.stale)) return [];
        const eligible = origins.map(origin => origin!.ranks[source.rank! - 1] ?? []);
        // An unresolved source-group tie must be decided before comparing its representative.
        if (eligible.some(ids => ids.length !== 1)) return [];
        const rows = eligible.map(ids => standings.find(row => row.registrationId === ids[0] && groups.some(group => group.id === row.groupId && source.comparisonPoolKeys!.includes(group.poolKey!))));
        if (rows.some(row => !row)) return [];
        return wildcardRankCandidates(rows.filter((row): row is NonNullable<typeof row> => Boolean(row)), source.comparisonPosition!);
      }
      const upstream = source.poolKey ? result.get(source.poolKey) : undefined;
      return upstream?.complete && !upstream.stale && source.rank !== undefined ? upstream.ranks[source.rank - 1] ?? [] : [];
    });
    if (pool.seeding === 'cross_group_top_three') {
      const keys = [...new Set(pool.sources.map(source => source.poolKey).filter((k): k is string => Boolean(k)))];
      const ready = keys.every(key => result.get(key)?.complete && !result.get(key)?.stale && result.get(key)!.ranks.slice(0, 3).length === 3 && result.get(key)!.ranks.slice(0, 3).every(ids => ids.length === 1));
      candidates = ready ? crossGroupTopThree(keys.map(key => ({ id: key, ranks: result.get(key)!.ranks.slice(0, 3).map(ids => ids[0]) })), () => 0).map(id => [id]) : Array.from({ length: pool.capacity }, () => []);
    }
    const sourceVersion = pool.seeding === 'cross_group_top_three' || pool.sources.some(source => source.comparisonPoolKeys || source.directEntry)
      ? stageHash({ seeding: pool.seeding ?? 'fixed', sources: pool.sources.map(source => source.directEntry ? ['direct'] : [source, (source.comparisonPoolKeys ?? (source.poolKey ? [source.poolKey] : [])).map(key => result.get(key)?.fingerprint)]) })
      : stageHash(pool.sources.map(source => [source.poolKey, source.rank, source.poolKey ? result.get(source.poolKey)?.fingerprint : undefined]));
    const saved = config.assignments?.[pool.key];
    const assigned = !saved?.draft && ownSlots.length === pool.capacity && members.every(id => id !== null && confirmed.has(id));
    const stale = Boolean(saved && !saved.draft && (saved.sourceVersion !== sourceVersion || !assigned || members.some((id, i) => saved.registrationIds[i] !== id)));
    const removedCount = Object.values(config.removedFixtures ?? {}).filter(f => f.poolKey === pool.key && !f.replacementId).length;
    const plannedExpected = pool.format === 'league'
      ? pool.capacity * (pool.capacity - 1) / 2 * pool.legs
      : pool.knockoutStopAt !== undefined
        ? pool.capacity - pool.knockoutStopAt
        : pool.capacity - 1 + (pool.thirdPlace ? 1 : 0);
    const expectedFixtures = Math.max(0, plannedExpected - removedCount);
    const sixRows = pool.sixTeamFinalBye ? [...plannedOwn.filter(f => f.group?.phase === 'quarter').sort((a, b) => a.fixtureNumber - b.fixtureNumber), ...plannedOwn.filter(f => f.group?.phase === 'semi'), ...plannedOwn.filter(f => f.group?.phase === 'final')] : [];
    const sixTeam = pool.sixTeamFinalBye && sixRows.length === 5 ? stageSixTeamView(sixRows.map(f => ({ id: f.teamMatchId, homeRegistrationId: f.homeRegistrationId, awayRegistrationId: f.awayRegistrationId, revisionId: f.teamMatch.game?.currentOfficialRevision?.state === 'OFFICIAL' ? f.teamMatch.game.currentOfficialRevisionId : null, score: f.teamMatch.game?.currentOfficialRevision?.state === 'OFFICIAL' ? f.teamMatch.game.currentOfficialRevision.score : null })), config.sixTeamSelections?.[pool.key], pool.sixTeamDirectFinalOrder) : undefined;
    const complete = assigned && !stale && !sixTeam?.needsReview && (!pool.sixTeamFinalBye || sixTeam?.finalReady === true) && plannedOwn.length === expectedFixtures && own.every(f => f.teamMatch.status === 'completed' && resolveTournamentFixtureOfficialScore(f.teamMatch.game) !== null);
    let ranks: string[][] = [];
    if (pool.format === 'league') {
      const group = groups.find(g => g.poolKey === pool.key && g.phase === 'group');
      const source = group ? sources.get(group.id) : undefined;
      ranks = Array.from({ length: pool.capacity }, (_, i) => {
        if (!complete || !source) return [];
        const rank = resolveStoredGroupRank(source, i + 1, drawnTieGroups(source));
        return rank.state === 'ready' ? [rank.registrationId] : rank.state === 'tied' ? rank.tiedRegistrationIds : [];
      });
    } else if (complete) {
      const outcomeOf = (f: (typeof plannedOwn)[number]): { winner: string; loser: string } | null => {
        const score = resolveTournamentFixtureOfficialScore(f.teamMatch.game);
        if (!score || !f.homeRegistrationId || !f.awayRegistrationId) return null;
        const decisive = score.homeScore !== score.awayScore || (score.hasPenalty && score.homePenaltyScore !== score.awayPenaltyScore);
        if (!decisive) return null;
        const homeWon = score.homeScore === score.awayScore
          ? (score.homePenaltyScore ?? 0) > (score.awayPenaltyScore ?? 0)
          : score.homeScore > score.awayScore;
        return homeWon ? { winner: f.homeRegistrationId, loser: f.awayRegistrationId } : { winner: f.awayRegistrationId, loser: f.homeRegistrationId };
      };
      const byPhaseRankDesc = (list: typeof plannedOwn) => {
        const grouped = new Map<number, typeof plannedOwn>();
        for (const f of list) {
          const rankKey = competitionStageRank({ phase: f.group?.phase, round: f.round }) ?? 0;
          const bucket = grouped.get(rankKey) ?? [];
          bucket.push(f);
          grouped.set(rankKey, bucket);
        }
        return [...grouped.entries()].sort((a, b) => b[0] - a[0]).map(([, rows]) => rows);
      };
      if (pool.knockoutStopAt !== undefined) {
        const eliminatedBuckets = byPhaseRankDesc(plannedOwn)
          .map(rows => rows.map(outcomeOf).filter((o): o is NonNullable<typeof o> => Boolean(o)).map(o => o.loser))
          .filter(bucket => bucket.length > 0);
        const eliminatedSet = new Set(eliminatedBuckets.flat());
        const survivors = [...new Set(members.filter((id): id is string => id !== null && !eliminatedSet.has(id)))];
        for (let i = 0; i < survivors.length; i++) ranks.push(survivors);
        for (const bucket of eliminatedBuckets) {
          for (let i = 0; i < bucket.length; i++) ranks.push(bucket);
        }
      } else {
        const placed = new Set<string>();
        const final = plannedOwn.find(f => f.group?.phase === 'final');
        const finalOutcome = final ? outcomeOf(final) : null;
        if (finalOutcome) {
          ranks.push([finalOutcome.winner], [finalOutcome.loser]);
          placed.add(finalOutcome.winner);
          placed.add(finalOutcome.loser);
        }
        if (pool.thirdPlace) {
          const third = plannedOwn.find(f => f.group?.phase === 'third_place');
          const thirdOutcome = third ? outcomeOf(third) : null;
          if (thirdOutcome) {
            ranks.push([thirdOutcome.winner], [thirdOutcome.loser]);
            placed.add(thirdOutcome.winner);
            placed.add(thirdOutcome.loser);
          }
        }
        const earlier = plannedOwn.filter(f => f.group?.phase !== 'final' && f.group?.phase !== 'third_place');
        for (const rows of byPhaseRankDesc(earlier)) {
          const bucket = rows.map(outcomeOf).filter((o): o is NonNullable<typeof o> => Boolean(o)).map(o => o.loser).filter(id => !placed.has(id));
          if (!bucket.length) continue;
          bucket.forEach(id => placed.add(id));
          for (let i = 0; i < bucket.length; i++) ranks.push(bucket);
        }
      }
    }
    const resultsFingerprint = stageHash({ sourceVersion, members, fixtures: own.map(f => [f.teamMatchId, f.homeRegistrationId, f.awayRegistrationId, f.teamMatch.status, f.teamMatch.game?.currentOfficialRevisionId]) });
    const rankCandidates = ranks;
    const rankVersion = stageHash({ resultsFingerprint, rankCandidates });
    const decision = config.rankDecisions?.[pool.key];
    const confirmedRankRegistrationIds = pool.format === 'league' && complete && decision?.rankVersion === rankVersion
      ? decision.registrationIds : undefined;
    if (confirmedRankRegistrationIds) ranks = confirmedRankRegistrationIds.map(id => [id]);
    const fingerprint = confirmedRankRegistrationIds ? stageHash({ resultsFingerprint, confirmedRankRegistrationIds }) : resultsFingerprint;
    result.set(pool.key, { fingerprint, complete, ranks, stale });
    return { ...pool, sixTeam, stageKey: stage.key, stageName: stage.name, stageIndex, generated: own.length > 0 || ownSlots.length > 0 || groups.some(group => group.poolKey === pool.key),
      removedFixtures: Object.entries(config.removedFixtures ?? {}).filter(([, fixture]) => fixture.poolKey === pool.key && !fixture.replacementId).map(([id, fixture]) => ({ id, round: fixture.round, fixtureNumber: fixture.fixtureNumber })),
      slots: ownSlots.map(s => ({ id: s.id, position: s.position, registrationId: s.registrationId })), registrationIds: members,
      candidates, sourceVersion, stale, assigned, complete, ranks: complete ? ranks : [],
      rankCandidates, rankVersion, confirmedRankRegistrationIds,
      started: own.some(f => f.teamMatch.status !== 'matched' || f.teamMatch.game?.state !== 'SCHEDULED' || f.teamMatch.game.currentOfficialRevisionId !== null || (f.teamMatch.game?._count.events ?? 0) > 0),
      standings: standings.filter(s => groups.some(g => g.id === s.groupId && g.poolKey === pool.key)),
      fixtureIds: own.map(f => f.teamMatchId),
    };
  }));
  return { config: stagePlanDefinition(config), pools, registrations };
}

export async function loadStageView(tx: Prisma.TransactionClient, tournamentId: string, config: StoredStagePlan) {
  return computeStageView(await loadStageViewSnapshot(tx, tournamentId, config), config);
}
