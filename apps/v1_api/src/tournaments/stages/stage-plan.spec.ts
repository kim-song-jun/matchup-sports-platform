import { planCompetitionStages, validateStagePlan } from './stage-plan';
import type { StagePlanDto } from './stage-plan.dto';
function twenty(): StagePlanDto {
  const first = Array.from({ length: 5 }, (_, i) => ({ key: `pre${i}`, name: `${i + 1}조`, format: 'league' as const, capacity: 4, legs: 1 as const, sources: [] }));
  return { version: 1, stages: [{ key: 'pre', name: '예선', pools: first }, { key: 'main', name: '본선', pools: Array.from({ length: 4 }, (_, i) => ({ key: `main${i}`, name: `${i + 1}위 리그`, format: 'league' as const, capacity: 5, legs: 1 as const, sources: first.map(p => ({ poolKey: p.key, rank: i + 1 })) })) }] };
}
describe('stage composition planner', () => {
  it('creates a third-place match with loser edges and allows ranks three and four downstream', () => {
    const config: StagePlanDto = { version: 1, stages: [
      { key: 'pre', name: '예선', pools: [{ key: 'ko', name: '토너먼트', format: 'knockout', capacity: 4, legs: 1, thirdPlace: true, sources: [] }] },
      { key: 'main', name: '본선', pools: [{ key: 'league', name: '리그', format: 'league', capacity: 2, legs: 1, overallRankStart: 3, sources: [{ poolKey: 'ko', rank: 3 }, { poolKey: 'ko', rank: 4 }] }] },
    ] };
    expect(validateStagePlan(config, 4).fixtures).toBe(5);
    const generated = planCompetitionStages(config);
    expect(generated.groups.some(group => group.phase === 'third_place')).toBe(true);
    expect(generated.edges.filter(edge => edge.outcome === 'LOSER')).toHaveLength(2);
  });
  it('supports distinct cross-pool wildcard places and rejects overlapping direct qualification', () => {
    const config = twenty();
    config.stages[1].pools = [{ key: 'wild', name: '와일드카드', format: 'league', capacity: 2, legs: 1, sources: [1, 2].map(comparisonPosition => ({ poolKey: 'pre0', rank: 2, comparisonPoolKeys: ['pre0', 'pre1', 'pre2'], comparisonPosition })) }];
    expect(() => validateStagePlan(config, 20)).not.toThrow();
    config.stages[1].pools[0].sources[1] = { poolKey: 'pre0', rank: 2 };
    expect(() => validateStagePlan(config, 20)).toThrow();
  });
  it('rejects overlapping final rank ranges', () => {
    const config = twenty(); config.stages[1].pools[0].overallRankStart = 1; config.stages[1].pools[1].overallRankStart = 5;
    expect(() => validateStagePlan(config, 20)).toThrow();
  });
  it('20팀의 예선30/본선40경기를 만들고 각 팀 자리를 단계 범위로 분리한다', () => {
    const config = twenty(); expect(validateStagePlan(config, 20)).toMatchObject({ fixtures: 70, stages: 2 });
    const plan = planCompetitionStages(config);
    expect(plan.fixtures).toHaveLength(70); expect(plan.slots).toHaveLength(40);
    expect(plan.groups).toHaveLength(9);
    for (const stage of config.stages) for (const pool of stage.pools) {
      const groups = new Set(plan.groups.filter(g => g.poolKey === pool.key).map(g => g.key));
      const fixtures = plan.fixtures.filter(f => groups.has(f.groupKey));
      const entries = plan.slots.filter(s => s.groupKey && groups.has(s.groupKey));
      const pairs = fixtures.map(f => [f.homeSlotKey, f.awaySlotKey].sort().join('|'));
      expect(new Set(pairs).size).toBe(fixtures.length);
      for (const entry of entries) expect(fixtures.filter(f => f.homeSlotKey === entry.key || f.awaySlotKey === entry.key)).toHaveLength(pool.capacity - 1);
      expect(entries.every(e => e.entryScope === `stage:${stage.key}`)).toBe(true);
    }
  });
  it.each(['league', 'knockout'] as const)('예선 없이 본선 %s만 만들 수 있다', format => {
    const plan: StagePlanDto = { version: 1, stages: [{ key: 'main', name: '본선', pools: [{ key: 'main1', name: '본선', format, capacity: 5, legs: 1, sources: [] }] }] };
    expect(validateStagePlan(plan, 5).fixtures).toBe(format === 'league' ? 10 : 4);
    const generated = planCompetitionStages(plan); expect(generated.fixtures).toHaveLength(format === 'league' ? 10 : 4);
    expect(generated.slots).toHaveLength(5);
    if (format === 'knockout') expect(generated.byeSlots).toHaveLength(3);
  });
  it('3단계에서 풀리그와 토너먼트를 함께 편성한다', () => {
    const config = twenty(); config.stages[1].pools[0].format = 'knockout';
    config.stages.push({ key: 'final', name: '최종전', pools: [{ key: 'final1', name: '최종 리그', format: 'league', capacity: 2, legs: 2, sources: [{ poolKey: 'main0', rank: 1 }, { poolKey: 'main1', rank: 1 }] }] });
    expect(validateStagePlan(config, 20).stages).toBe(3); expect(planCompetitionStages(config).fixtures).toHaveLength(66);
  });
  it.each(['future', 'duplicate', 'capacity', 'unresolved'] as const)('잘못된 %s 출처는 저장 전에 거부한다', kind => {
    const config = twenty();
    if (kind === 'future') config.stages[1].pools[0].sources[0].poolKey = 'main1';
    if (kind === 'duplicate') config.stages[1].pools[0].sources[1] = config.stages[1].pools[0].sources[0];
    if (kind === 'capacity') config.stages[1].pools[0].sources[0].rank = 5;
    if (kind === 'unresolved') config.stages[1].pools[0].sources.pop();
    expect(() => validateStagePlan(config, 20)).toThrow();
  });
  it('대회 경기 수 상한을 넘기는 풀리그는 거부한다', () => {
    const config = twenty(); config.stages = [config.stages[0]]; config.stages[0].pools = [{ key: 'big', name: '리그', capacity: 64, format: 'league', legs: 1, sources: [] }];
    expect(() => validateStagePlan(config, 64)).toThrow();
  });

  it('128팀 토너먼트(round128)를 생성하고 최대 300경기를 허용한다', () => {
    const config: StagePlanDto = { version: 1, stages: [{ key: 'main', name: '본선', pools: [{ key: 'ko128', name: '128강', format: 'knockout', capacity: 128, legs: 1, sources: [] }] }] };
    expect(validateStagePlan(config, 128).fixtures).toBe(127);
    const generated = planCompetitionStages(config);
    expect(generated.groups.some(g => g.phase === 'round128')).toBe(true);
    expect(generated.fixtures).toHaveLength(127);
  });

  it('knockoutStopAt 은 지정한 진출 수까지만 라운드를 만들고 승자·패자 순위를 다음 단계로 연결한다', () => {
    const sixToThree: StagePlanDto = { version: 1, stages: [
      { key: 'pre', name: '1회전', pools: [{ key: 'ko6', name: '6강전', format: 'knockout', capacity: 6, knockoutStopAt: 3, legs: 1, sources: [] }] },
      { key: 'main', name: '순위전', pools: [
        { key: 'win', name: '상위 리그', format: 'league', capacity: 3, legs: 1, sources: [1, 2, 3].map(rank => ({ poolKey: 'ko6', rank })) },
        { key: 'lose', name: '하위 리그', format: 'league', capacity: 3, legs: 1, sources: [4, 5, 6].map(rank => ({ poolKey: 'ko6', rank })) },
      ] },
    ] };
    expect(validateStagePlan(sixToThree, 6).fixtures).toBe(9);
    const plan6 = planCompetitionStages(sixToThree);
    expect(plan6.fixtures.filter(f => f.groupKey.startsWith('pre:ko6'))).toHaveLength(3);
    expect(plan6.edges.filter(e => e.sourceFixtureKey.startsWith('pre:ko6'))).toHaveLength(0);

    const eightToFour: StagePlanDto = { version: 1, stages: [{ key: 'pre', name: '예선', pools: [{ key: 'ko8', name: '8강전', format: 'knockout', capacity: 8, knockoutStopAt: 4, legs: 1, sources: [] }] }] };
    expect(validateStagePlan(eightToFour, 8).fixtures).toBe(4);
    expect(planCompetitionStages(eightToFour).fixtures).toHaveLength(4);

    const twelveToFour: StagePlanDto = { version: 1, stages: [{ key: 'pre', name: '예선', pools: [{ key: 'ko12', name: '12강전', format: 'knockout', capacity: 12, knockoutStopAt: 4, legs: 1, sources: [] }] }] };
    expect(validateStagePlan(twelveToFour, 12).fixtures).toBe(8);
    expect(planCompetitionStages(twelveToFour).fixtures).toHaveLength(8);
  });

  it('완전 토너먼트의 탈락 순위(예: 8강 탈락 5~8위)를 다음 단계로 연결할 수 있다', () => {
    const config: StagePlanDto = { version: 1, stages: [
      { key: 's1', name: '토너먼트', pools: [{ key: 'ko', name: '8강', format: 'knockout', capacity: 8, legs: 1, sources: [] }] },
      { key: 's2', name: '5~8위전', pools: [{ key: 'losers', name: '5~8위 리그', format: 'league', capacity: 4, legs: 1, sources: [5, 6, 7, 8].map(rank => ({ poolKey: 'ko', rank })) }] },
    ] };
    expect(validateStagePlan(config, 8).fixtures).toBe(13);
  });

  it('directEntry 시드 직행 자리를 검증할 때 첫 단계 + 직행 합계가 모집 팀 수와 같아야 한다', () => {
    const config: StagePlanDto = { version: 1, stages: [
      { key: 'pre', name: '예선', pools: [{ key: 'preA', name: 'A조', format: 'league', capacity: 4, legs: 1, sources: [] }] },
      { key: 'main', name: '본선', pools: [{ key: 'finalKo', name: '본선 6강', format: 'knockout', capacity: 4, legs: 1, sources: [
        { poolKey: 'preA', rank: 1 },
        { poolKey: 'preA', rank: 2 },
        { directEntry: true },
        { directEntry: true },
      ] }] },
    ] };
    expect(validateStagePlan(config, 6)).toMatchObject({ fixtures: 9, stages: 2 });
    expect(() => validateStagePlan(config, 4)).toThrow();
    expect(() => validateStagePlan(config, 7)).toThrow();
  });
});
