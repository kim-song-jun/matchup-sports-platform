import { UnprocessableEntityException } from '@nestjs/common';
import type { StagePlanDto, StagePoolDto } from './stage-plan.dto';
import type { BracketTemplatePlan } from '../templates/bracket-template-plan';
import { planNamedFinals } from '../multi-finals/multi-finals-plan';
import { buildLeagueFixtureRows } from '../league-fixture-generator.service';
import { planSixTeamBracket } from '../six-team/six-team-plan';
import { resolveSixTeamDirectFinalOrder } from '../competition-config/tournament-tie-break-order';
export const stageInvalid = (message: string): never => { throw new UnprocessableEntityException({ code: 'STAGE_PLAN_INVALID', message }); };
export const stageScope = (key: string) => `stage:${key}`;
export function validateStagePlan(plan: StagePlanDto, teamCount: number) {
  if (plan.version !== 1 || !Array.isArray(plan.stages) || !plan.stages.length || plan.stages.length > 8) stageInvalid('단계는 1~8개로 설정해 주세요.');
  const stages = new Set<string>(), stageNames = new Set<string>(), pools = new Map<string, { index: number; pool: StagePoolDto }>();
  let fixtures = 0;
  let stage0Seats = 0;
  let cumulativeDirectSeats = 0;
  const overallRanks = new Set<number>();
  plan.stages.forEach((stage, index) => {
    if (!stage.name.trim() || stageNames.has(stage.name.trim()) || stages.has(stage.key) || !stage.pools.length || stage.pools.length > 16) stageInvalid('단계 이름과 편성을 중복 없이 설정해 주세요.');
    stages.add(stage.key); stageNames.add(stage.name.trim());
    const names = new Set<string>(), sources = new Set<string>(), reservedOrigins = new Map<string, string>();
    let seats = 0;
    let stageDirectSeats = 0;
    stage.pools.forEach(pool => {
      if (!pool.name.trim() || names.has(pool.name.trim()) || pools.has(pool.key) || !Number.isInteger(pool.capacity) || pool.capacity < 2 || pool.capacity > 128 || ![1, 2].includes(pool.legs) || !['league', 'knockout'].includes(pool.format)) stageInvalid('편성 이름·팀 수·경기 방식을 확인해 주세요.');
      if (pool.format === 'knockout' && pool.legs !== 1) stageInvalid('토너먼트는 단판으로 설정해 주세요.');
      if (pool.knockoutStopAt !== undefined) {
        const validHalf = pool.capacity % 2 === 0 && pool.knockoutStopAt === pool.capacity / 2;
        const validPower = Number.isInteger(Math.log2(pool.knockoutStopAt));
        if (pool.format !== 'knockout' || !Number.isInteger(pool.knockoutStopAt) || pool.knockoutStopAt < 2 || pool.knockoutStopAt >= pool.capacity || (!validHalf && !validPower)) {
          stageInvalid('중도 종료 진출 수는 2팀 이상·편성 정원 미만인 토너먼트(1라운드 절반 또는 2의 거듭제곱)에서 설정해 주세요.');
        }
        if (pool.thirdPlace || pool.sixTeamFinalBye) stageInvalid('중도 종료 토너먼트는 3·4위전·6강 결승 직행과 함께 사용할 수 없어요.');
      }
      if (pool.thirdPlace && (pool.format !== 'knockout' || pool.capacity < 4)) stageInvalid('3·4위전은 4팀 이상 토너먼트에서 설정해 주세요.');
      if (pool.sixTeamFinalBye && (pool.format !== 'knockout' || pool.capacity !== 6 || pool.thirdPlace)) stageInvalid('6강 결승 직행은 6팀 토너먼트·3위전 없음으로 설정해 주세요.');
      if (pool.sixTeamDirectFinalOrder) { if (!pool.sixTeamFinalBye) stageInvalid('6강 결승 직행 방식에서만 비교 순서를 설정해 주세요.'); resolveSixTeamDirectFinalOrder(pool.sixTeamDirectFinalOrder); }
      if (pool.overallRankStart !== undefined) {
        const count = pool.format === 'league' ? pool.capacity : pool.knockoutStopAt !== undefined ? pool.knockoutStopAt : pool.thirdPlace ? 4 : 2;
        if (index !== plan.stages.length - 1 || !Number.isInteger(pool.overallRankStart) || pool.overallRankStart < 1 || pool.overallRankStart + count - 1 > teamCount) stageInvalid('전체 순위 구간은 마지막 단계에서 참가팀 수 안으로 설정해 주세요.');
        for (let r = pool.overallRankStart; r < pool.overallRankStart + count; r++) { if (overallRanks.has(r)) stageInvalid('전체 순위 구간이 겹치지 않게 설정해 주세요.'); overallRanks.add(r); }
      }
      names.add(pool.name.trim()); seats += pool.capacity;
      if ((index === 0 && pool.sources.length !== 0) || (index > 0 && pool.sources.length !== pool.capacity)) stageInvalid('첫 단계는 직접 배정하고, 다음 단계는 모든 자리의 진출 출처를 설정해 주세요.');
      for (const source of pool.sources) {
        if (source.directEntry) {
          if (source.comparisonPoolKeys) stageInvalid('시드 직행 자리는 조간 비교를 설정할 수 없어요.');
          stageDirectSeats += 1;
          continue;
        }
        if (!source.poolKey || source.rank === undefined) { stageInvalid('이전 편성과 순위 출처를 설정해 주세요.'); throw new Error(); }
        const sourcePoolKey: string = source.poolKey;
        const sourceRank: number = source.rank;
        const origins = source.comparisonPoolKeys ?? [sourcePoolKey];
        const family = source.comparisonPoolKeys ? `wildcard:${[...origins].sort().join(',')}:${sourceRank}` : 'direct';
        if (source.comparisonPoolKeys && new Set(origins.map(key => pools.get(key)?.index)).size !== 1) stageInvalid('조간 비교는 같은 이전 단계의 풀리그끼리 설정해 주세요.');
        if (source.comparisonPoolKeys && (new Set(origins).size !== origins.length || !origins.includes(sourcePoolKey) || origins.length < 2 || !Number.isInteger(source.comparisonPosition) || source.comparisonPosition! < 1 || source.comparisonPosition! > origins.length)) stageInvalid('조간 비교 편성과 비교 순위를 확인해 주세요.');
        for (const originKey of origins) {
          const origin = pools.get(originKey);
          if (!origin || origin.index >= index || !Number.isInteger(sourceRank) || sourceRank < 1 || sourceRank > origin.pool.capacity || source.comparisonPoolKeys && origin.pool.format !== 'league') stageInvalid('이전 편성에서 확정 가능한 순위를 선택해 주세요. 조간 비교는 풀리그끼리 연결해 주세요.');
          const token = `${originKey}:${sourceRank}`, existing = reservedOrigins.get(token);
          if (existing && (family === 'direct' || existing !== family)) stageInvalid('직접 진출과 조간 비교 출처가 겹치지 않게 설정해 주세요.');
          reservedOrigins.set(token, family);
        }
        const key = source.comparisonPoolKeys ? `${family}:${source.comparisonPosition}` : `${sourcePoolKey}:${sourceRank}`;
        if (sources.has(key)) stageInvalid('같은 순위 출처를 같은 단계의 여러 자리에 연결할 수 없어요.');
        sources.add(key);
      }
      if (pool.seeding === 'cross_group_top_three') {
        const keys = [...new Set(pool.sources.map(s => s.poolKey).filter((k): k is string => Boolean(k)))];
        if (pool.format !== 'knockout' || pool.capacity !== 12 || keys.length !== 4 || pool.sources.some(s => s.comparisonPoolKeys || s.directEntry) || !keys.every(key => [1, 2, 3].every(rank => pool.sources.filter(s => s.poolKey === key && s.rank === rank).length === 1))) stageInvalid('교차 시드는 4개 조 1~3위가 진출하는 12팀 토너먼트에서 사용할 수 있어요.');
      }
      pools.set(pool.key, { index, pool });
      fixtures += pool.format === 'league'
        ? pool.capacity * (pool.capacity - 1) / 2 * pool.legs
        : pool.knockoutStopAt !== undefined
          ? pool.capacity - pool.knockoutStopAt
          : pool.capacity - 1 + (pool.thirdPlace ? 1 : 0);
    });
    if (index === 0) stage0Seats = seats;
    cumulativeDirectSeats += stageDirectSeats;
    if (seats > stage0Seats + cumulativeDirectSeats || seats > teamCount) stageInvalid('단계별 참가 자리 수가 모집 팀 수를 넘을 수 없어요.');
  });
  if (stage0Seats + cumulativeDirectSeats !== teamCount) stageInvalid('첫 단계 자리와 시드 직행 합계가 모집 팀 수와 같아야 해요.');
  if (fixtures > 300) stageInvalid('한 대회의 총 경기 수는 300경기 이하로 구성해 주세요.');
  return { fixtures, stages: plan.stages.length, pools: pools.size };
}
function planKnockoutStopAt(pool: StagePoolDto, offset: number): BracketTemplatePlan {
  const stopAt = pool.knockoutStopAt!;
  if (Number.isInteger(Math.log2(stopAt))) {
    const full = planNamedFinals([{ name: pool.name, capacity: pool.capacity, rules: [], thirdPlace: false }], offset);
    const keptGroups = full.groups.filter((g) => {
      const roundWidth = Number(g.key.split(':').at(-1));
      return Number.isFinite(roundWidth) && roundWidth > stopAt;
    });
    const keptGroupKeys = new Set(keptGroups.map((g) => g.key));
    let num = offset;
    const keptFixtures = full.fixtures.filter((f) => keptGroupKeys.has(f.groupKey)).map((f) => ({ ...f, fixtureNumber: ++num }));
    const keptFixtureKeys = new Set(keptFixtures.map((f) => f.key));
    return {
      groups: keptGroups,
      slots: full.slots,
      fixtures: keptFixtures,
      edges: full.edges.filter((e) => keptFixtureKeys.has(e.sourceFixtureKey) && keptFixtureKeys.has(e.targetFixtureKey)),
      byeSlots: full.byeSlots.filter((b) => keptGroupKeys.has(b.groupKey)),
    };
  }
  const width = 2 ** Math.ceil(Math.log2(pool.capacity));
  const phase = width >= 128 ? 'round128' : width === 64 ? 'round64' : width === 32 ? 'round32' : width === 16 ? 'round16' : width === 8 ? 'quarter' : 'semi';
  const groupKey = `final:0:${width}`;
  const round = `${pool.capacity}강`;
  const slots = Array.from({ length: pool.capacity }, (_, i) => ({
    key: `seed:0:${i}`, kind: 'GROUP_RANK' as const, groupKey, position: i + 1, sourceGroupKey: null,
  }));
  let num = offset;
  const fixtures = Array.from({ length: pool.capacity / 2 }, (_, pair) => ({
    key: `final-fixture:${++num}`,
    groupKey,
    round,
    fixtureNumber: num,
    legNumber: 1,
    homeSlotKey: slots[pair * 2].key,
    awaySlotKey: slots[pair * 2 + 1].key,
  }));
  return {
    groups: [{ key: groupKey, name: `${pool.name} · ${round}`, phase, sortOrder: 0, advanceCount: null, bracketTrack: pool.name.trim() }],
    slots,
    fixtures,
    edges: [],
    byeSlots: [],
  };
}
export function planCompetitionStages(config: StagePlanDto): BracketTemplatePlan {
  const plan: BracketTemplatePlan = { groups: [], slots: [], fixtures: [], edges: [], byeSlots: [] };
  config.stages.forEach((stage, stageIndex) => stage.pools.forEach((pool, poolIndex) => {
    const prefix = `${stage.key}:${pool.key}`;
    const track = `stage:${pool.key}`;
    if (pool.format === 'league') {
      const groupKey = `${prefix}:league`;
      plan.groups.push({ key: groupKey, name: `${stageIndex + 1}-${poolIndex + 1} · ${stage.name} · ${pool.name}`, phase: 'group', sortOrder: stageIndex * 1000 + poolIndex * 10, advanceCount: null, bracketTrack: track, stageKey: stage.key, poolKey: pool.key });
      const slots = Array.from({ length: pool.capacity }, (_, i) => ({ key: `${prefix}:entry:${i + 1}`, kind: 'ENTRY' as const, groupKey, position: i + 1, sourceGroupKey: null, entryScope: stageScope(stage.key) }));
      plan.slots.push(...slots);
      const rows = buildLeagueFixtureRows({ groupId: groupKey, registrationIds: slots.map(s => s.key), legs: pool.legs, balanceHome: true, schedule: null, fixtureNumberOffset: plan.fixtures.length });
      rows.forEach(row => plan.fixtures.push({ key: `${prefix}:fixture:${row.fixtureNumber}`, groupKey, round: row.round, fixtureNumber: row.fixtureNumber, legNumber: row.legNumber, homeSlotKey: row.homeRegistrationId, awaySlotKey: row.awayRegistrationId }));
    } else {
      const tree = pool.sixTeamFinalBye
        ? planSixTeamBracket({ kind: 'knockout', size: 6, participantCount: 6, schemaVersion: 2, thirdPlace: false }, plan.fixtures.length)
        : pool.knockoutStopAt !== undefined
          ? planKnockoutStopAt(pool, plan.fixtures.length)
          : planNamedFinals([{ name: pool.name, capacity: pool.capacity, rules: [], thirdPlace: pool.thirdPlace ?? false }], plan.fixtures.length);
      const key = (value: string) => `${prefix}:${value}`;
      tree.groups.forEach((g, i) => plan.groups.push({ ...g, key: key(g.key), name: `${stageIndex + 1}-${poolIndex + 1} · ${stage.name} · ${g.name}`, bracketTrack: track, sortOrder: stageIndex * 1000 + poolIndex * 10 + i, stageKey: stage.key, poolKey: pool.key }));
      tree.slots.forEach(s => plan.slots.push({ ...s, key: key(s.key), kind: 'ENTRY', entryScope: stageScope(stage.key), groupKey: s.groupKey ? key(s.groupKey) : null }));
      tree.fixtures.forEach(f => plan.fixtures.push({ ...f, key: key(f.key), groupKey: key(f.groupKey), homeSlotKey: f.homeSlotKey ? key(f.homeSlotKey) : null, awaySlotKey: f.awaySlotKey ? key(f.awaySlotKey) : null }));
      tree.edges.forEach(e => plan.edges.push({ ...e, sourceFixtureKey: key(e.sourceFixtureKey), targetFixtureKey: key(e.targetFixtureKey) }));
      tree.byeSlots.forEach(b => plan.byeSlots.push({ ...b, groupKey: key(b.groupKey) }));
    }
  }));
  return plan;
}
